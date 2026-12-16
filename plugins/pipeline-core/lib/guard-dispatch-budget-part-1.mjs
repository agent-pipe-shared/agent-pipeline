// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-dispatch-budget-part-1" (layer 0), split out of guard-dispatch-budget.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { constants, closeSync, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { hostname, uptime } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { normalizeDispatchRecordPath } from "./dispatch-record.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { writeTargetPath } from "./tool-write-target.mjs";
import { grantNoticeText, grantStateSentence, nativeHostBlockedContinuation } from "./dispatch-budget-notice.mjs";
import { CLOSING_ALLOWANCE, DENIAL_CODE, INVALID_INPUT_CODE, SAFETY_MARGIN, describeGrantRecord, isValidGrantAgentId } from "./dispatch-budget-core.mjs";
import { launchCanonical, launchExact, launchHash, launchRead, normalizedAgentType, resolveGitCommonDir, resolveParentDispatchToolUseId } from "./guard-dispatch-budget-core.mjs";

export const WRITE_TOOLS = ["Edit", "Write", "NotebookEdit"];

/** The hook's own refusal code for a bounded counter-lock wait that timed out (contention, not invalid budget state). */
export const COUNTER_LOCK_TIMEOUT_CODE = "DISPATCH-BUDGET-COUNTER-LOCK-TIMEOUT";

export const DISPATCH_RECORD_PATTERN = /^evidence\/dispatch-record-.*\.json$/u;

// TR-G-F4 (Ruling 150, Finding 3): the verb is followed by whitespace or the end of the command. `\b` also matched
// before a hyphen, so `git commit-graph write` and `git commit-tree HEAD` were taken for a closing `git commit`.
const GIT_CLOSING_VERB_PATTERN = /^git\s+(add|commit)(\s|$)/u;

export function verdict(exitCode, stderr = "") {
  return { exitCode, stderr };
}

// ALF-G2B2: the optional `commitMode` of a budget binding row (same literal as COMMIT_MODE_NATIVE_HOST in
// lib/dispatch-budget-binding.mjs, the owner). Under it the Goldfish must NOT commit or write a dispatch record: the
// host commits for it, so both texts below say to leave changes uncommitted and return the host-return JSON instead.
// Text only -- no cap, turn limit or admission decision reads this. A Critic never takes the mode.
export const NATIVE_HOST_COMMIT_MODE = "native-host";

export function isNativeHostMode(agentType, commitMode) {
  return commitMode === NATIVE_HOST_COMMIT_MODE && !isCriticAgentType(agentType);
}

export function blocked(args) {
  const refused = blockedBase(args);
  return verdict(refused.exitCode, refused.stderr + grantStateSentence(args.grant ?? null));
}

function blockedBase({ agentId, agentType, maxTurns, baseCalls, workingCap, count, smallRole = false, producerPath = null, commitMode = null }) {
  const remainingClosingCalls = Math.max(0, workingCap + CLOSING_ALLOWANCE - count);
  const continuation = isNativeHostMode(agentType, commitMode) ? nativeHostBlockedContinuation(remainingClosingCalls) : remainingClosingCalls > 0
    ? `The working budget is exhausted; ${remainingClosingCalls} closing-call ${remainingClosingCalls === 1 ? "slot remains" : "slots remain"}.\n`
      + `Within that remaining allowance, only these acts are permitted: (1) write/update evidence/dispatch-record-*.json, (2) \`git add\` your own paths, (3) \`git commit\` your own paths${closingNotesClause(agentType)}, plus the read-only commit-flow producer \`goldfish-commit-command-flow.mjs\` from the plugin scripts directory (it is counted like any closing call).\n`
      // TR-G-F4 (Ruling 150, Finding 1): a refusal that only says "from the plugin scripts directory" leaves the agent to guess
      // the spelling; the one admitted absolute path is named, and a relative spelling (a different program) is said to stay refused.
      + (producerPath === null ? "" : `The only admitted spelling of the producer is \`node "${producerPath}" <args>\` -- exactly this absolute path below the plugin root this guard resolves. A relative spelling names a different program and stays refused; on win32 a bare (unquoted) token containing a backslash is refused too, so quote the path or write it with forward slashes.\n`)
      + (producerPath === null || isCriticAgentType(agentType) ? "" : `A validated terminal record can instead use the sanctioned public writer: \`node "${join(dirname(producerPath), DISPATCH_RECORD_WRITER_SCRIPT)}" --repo-root "<absolute current physical repository>" --request "<literal repository-relative JSON>"\`. This one plain invocation uses the same counted closing allowance; it cannot update an existing record or grant host authorship. Checkpoint/internal host routes have no added CLI flags here.\n`)
      + "Stop working and emit the closing report when finished.\n"
    : `The closing allowance of ${CLOSING_ALLOWANCE} tool calls is exhausted. No further tool calls are permitted for this dispatch.\n`
      + "Emit the closing report without another tool call.\n";
  return verdict(
    2,
    "BLOCKED (guard-dispatch-budget, plugin pipeline-core): "
      + `${DENIAL_CODE}: this dispatch (${agentType}, agent ${agentId}) has counted ${count} tool-call attempts against a working cap of ${workingCap} `
      + (smallRole
        ? `(small-role lane: baseCalls=${baseCalls} is maxTurns=${maxTurns} minus the fixed ${CLOSING_ALLOWANCE}-closing reserve, no ${SAFETY_MARGIN}-safety reserve).\n`
        : `(effective cap min(baseCalls=${baseCalls}, maxTurns=${maxTurns} minus the fixed ${CLOSING_ALLOWANCE}-closing + ${SAFETY_MARGIN}-safety reserve)).\n`)
      + continuation,
  );
}

const PENDING_BINDING_MISSING_CODE = "DBB-PENDING-BINDING-MISSING";

/**
 * TR-G-F (toil row T37): a first-call binding miss is not corrupt counter state. No counter exists for this child
 * (the binding lookup runs only while the counter file is absent, and the consume-race path removes the counter it
 * just created), so there is nothing to repair; the one action that works is to re-dispatch the task as its own
 * Dispatch call so that its launch records a binding for it.
 */
function pendingBindingMissingBlocked({ agentId, agentType }) {
  return verdict(
    2,
    "BLOCKED (guard-dispatch-budget, plugin pipeline-core): "
      + `${INVALID_INPUT_CODE}: this dispatch (${agentType}, agent ${agentId}) has invalid budget state (${PENDING_BINDING_MISSING_CODE}).\n`
      + "No budget was bound to this child: its launch recorded no pending binding for this role, or a sibling child of the same role under the same parent Dispatch call already consumed it. "
      + "No budget counter was written for this child, so every further call it makes is refused the same way and there is nothing to repair.\n"
      + "Stop and report this to the dispatcher. The action is to re-dispatch this task as its own Dispatch call (one child per role per Dispatch call), so that the launch records a fresh budget binding for it.\n",
  );
}

export function invalidBudgetInputBlocked({ agentId, agentType, reason }) {
  if (reason === PENDING_BINDING_MISSING_CODE) return pendingBindingMissingBlocked({ agentId, agentType });
  return verdict(
    2,
    "BLOCKED (guard-dispatch-budget, plugin pipeline-core): "
      + `${INVALID_INPUT_CODE}: this dispatch (${agentType}, agent ${agentId}) has invalid budget state (${reason}).\n`
      + "The persisted counter was left unchanged; repair or remove it through the trusted host path before continuing.\n",
  );
}

/**
 * A bounded counter-lock wait that timed out is contention, not corrupt state: its own typed code,
 * no path, no host-path repair, and the one repair that works -- retry the same call. The holder
 * age is named only when the wait actually saw one.
 */
export function counterLockTimeoutBlocked({ agentId, agentType, reason }) {
  return verdict(
    2,
    "BLOCKED (guard-dispatch-budget, plugin pipeline-core): "
      + `${COUNTER_LOCK_TIMEOUT_CODE}: this dispatch (${agentType}, agent ${agentId}) could not take its budget counter lock within the bounded wait (${reason}).\n`
      + "This call was not counted and the persisted counter was left unchanged; retry the same call (the lock is released when the holder's own call completes).\n",
  );
}

/**
 * The exact permitted-after-cap shape set (DoD): a write/update of
 * `evidence/dispatch-record-*.json`, a Bash call whose command begins
 * with `git add` / `git commit` AND is one simple git command (TR-G-F3, Ruling 138 F2; see `isSingleGitClosingCommand`:
 * a chain, a redirect, a pipe or a substitution after the cap is never a closing act), or the one read-only
 * commit-flow producer call (TR-G-F, toil row T49; see `isCommitFlowProducerCommand`). Ownership of the exact paths inside a
 * `git add`/`git commit` call is not something a PreToolUse payload lets
 * this guard verify; the other guards in the union (guard-git.mjs,
 * guard-testpath.mjs) already own that narrower question.
 */
// ALFRED-BUDGET-20261005: the dispatching Critic hands back through its own
// `scratch/dispatch/critic-<id>/critic-notes.md` (critic-review.md CR-06-D; the fresh per-dispatch directory
// agents/critic.md tells it to create). Exact shape only: one safe subdirectory segment that starts with `critic-`
// (never `.`/`..`, no separators) and that one file name, admitted for the Critic agent type alone. The prefix is the
// CRITIC-CKPT-T2 (d4) pin: `scratch/dispatch/other/critic-notes.md` is not the Critic's own scratchpad.
const CRITIC_NOTES_PATTERN = /^scratch\/dispatch\/critic-[A-Za-z0-9][A-Za-z0-9._-]{0,120}\/critic-notes\.md$/u;

export const GRANT_REFUSAL_CODE = "DISPATCH-BUDGET-GRANT-ORCHESTRATOR-ONLY";

export const CRITIC_WRITE_CONFINED_CODE = "DISPATCH-BUDGET-CRITIC-WRITE-CONFINED";

// C71 F3 (ADR-0024 addendum 2026-11-29): both Critic roles are Critic agent types: the normal Critic and the high-risk Critic (Opus, selected only by a zone of the signed Spec) share the
// write confinement, the notes directory, the notes notice, the checkpoint text and the grant lookup. Exact names only: a prefix or a lookalike (`critic-x`) is no Critic.
const CRITIC_AGENT_TYPES = new Set(["critic", "critic-high-risk"]);

export function isCriticAgentType(agentType) {
  return CRITIC_AGENT_TYPES.has(normalizedAgentType(agentType));
}

function closingNotesClause(agentType) {
  if (isCriticAgentType(agentType)) return ", (4) write your own scratch/dispatch/critic-<id>/critic-notes.md (that exact file name only)";
  if (isBrowserVerifierAgentType(agentType)) return ", (4) write your briefed browser-verifier Report path";
  return "";
}

/**
 * CRITIC-CKPT-F2 (Rulings 157/159/161): the refusal for a dispatched Critic whose Write/Edit/NotebookEdit targets anything
 * but its own notes file. A `tools` frontmatter list cannot confine a path, so the confinement is this guard's. Its text
 * names neither the budget's exhaustion code nor its exhausted-allowance sentence: the cap is not what refused the call.
 */
export function criticWriteConfined({ agentId, agentType }) {
  return verdict(
    2,
    "BLOCKED (guard-dispatch-budget, plugin pipeline-core): "
      + `${CRITIC_WRITE_CONFINED_CODE}: this dispatch (${agentType}, agent ${agentId}) tried to write a file other than its own notes file. `
      + "A Critic is read-only toward the repository; its one writable file is scratch/dispatch/critic-<id>/critic-notes.md (Write or Edit, that exact file name only). "
      + `Source-owned notes target: ${ownedCriticNotesPath({ agentId, agentType }) ?? "unavailable"}. Use that target only when its creation route is admitted; otherwise return your report as text. `
      + "The one other path a Critic may Write (Write only, never Edit) is the verdictPath of the request of its own claimed round.\n",
  );
}

/** Does this Write/Edit/NotebookEdit call aim anywhere but the Critic's own notes file? An empty target path is outside it. */
function ownedCriticNotesPath(identity) {
  // Called only after the existing source-owned native dispatch counter binding.
  // A caller path or directory name never chooses the owning dispatch.
  const id = identity?.agentId;
  if (!isCriticAgentType(identity?.agentType) || !isValidGrantAgentId(id)) return null;
  const path = `scratch/dispatch/critic-${id}/critic-notes.md`;
  return CRITIC_NOTES_PATTERN.test(path) ? path : null;
}

/** P3-2: the notice a Critic gets on its first two counted calls, naming its one writable file; null for every other call or role. */
export function criticNotesNotice(identity, count) {
  if (!Number.isInteger(count) || count < 1 || count > 2) return null;
  const notesPath = ownedCriticNotesPath(identity);
  if (notesPath === null) return null;
  return `CRITIC-NOTES-PATH: your one writable file is ${notesPath} (Write or Edit, that exact path; its directory is created on the first write). `
    + "Every other path is read-only for you, and no other notes directory exists. Notes are optional: you may return the report as text.";
}

export function isOwnedCriticNotesTarget(input, rootDir, identity, dependencies = {}) {
  const expected = ownedCriticNotesPath(identity);
  return expected !== null && isOwnedWriteTarget(input, rootDir, expected, dependencies);
}

// C72 W3-K3 (B17, criterion AC-264 closest accepted): the Critic writes its own verdict. Besides its notes file, a Critic may Write EXACTLY the `verdictPath` named by the request of the round that owns the ONE
// claimed Claude Critic packet (the same single-open-packet reading the SubagentStop verdict check uses: zero or several claimed packets, or a round or request that disagrees, admit nothing). Lean on purpose:
// this guard runs on every Critic tool call, so it reads the packet and round files directly instead of importing the packet layer (a measured ~45 ms of module load).
const CRITIC_PACKET_NAME = /^[a-f0-9]{32}$/u;
const CRITIC_ROUND_FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
// A verdict file: .json, under scratch/ or an evidence/ folder, plain segments (no leading dot, so no `..` and no `.git`); a dispatch record is never one.
const CRITIC_VERDICT_PATH_PATTERN = /^(?:scratch|evidence|specs\/[A-Za-z0-9_][A-Za-z0-9._-]*\/evidence)\/(?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)*[A-Za-z0-9_][A-Za-z0-9._-]*\.json$/u;
// The round's own binding is never a verdict file: a Critic that could rewrite round.json or the request could re-point its own admission.
const CRITIC_ROUND_STATE_PATH = /^scratch\/critic-briefing\/[^/]+\/round\.json$/u;

function readJsonFileOrNull(path) {
  try { const parsed = JSON.parse(readFileSync(path, "utf8")); return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null; } catch { return null; }
}

/** The repository-relative verdictPath of the request of the one claimed Claude packet's round, or null (fail closed on anything unreadable, ambiguous or unsafe). */
function ownedCriticVerdictPath(rootDir, identity, dependencies) {
  if (!isCriticAgentType(identity?.agentType) || !isValidGrantAgentId(identity?.agentId)) return null;
  try {
    const root = resolve(rootDir);
    const commonDir = (dependencies.resolveGitCommonDirFn ?? resolveGitCommonDir)(rootDir, dependencies);
    if (typeof commonDir !== "string" || commonDir === "") return null;
    const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
    const open = readdirSync(controlRoot).filter((name) => {
      if (!CRITIC_PACKET_NAME.test(name)) return false;
      const packet = readJsonFileOrNull(join(controlRoot, name, "packet.json"));
      const state = readJsonFileOrNull(join(controlRoot, name, "state.json"));
      return packet !== null && state !== null && packet.packetId === name && state.packetId === name && state.phase === "claimed"
        && packet.route?.runner === "claude" && packet.request?.sessionBinding !== undefined;
    });
    if (open.length !== 1) return null;
    const rounds = readdirSync(join(root, "scratch", "critic-briefing")).filter((name) => CRITIC_ROUND_FOLDER_NAME.test(name)).map((folder) => readJsonFileOrNull(join(root, "scratch", "critic-briefing", folder, "round.json")))
      .filter((round) => round !== null && round.schema === "pipeline.critic-round.v1" && round.packetId === open[0] && round.runner === "claude" && typeof round.requestPath === "string");
    if (rounds.length !== 1) return null;
    const requestRel = relative(root, resolve(root, rounds[0].requestPath));
    if (requestRel === "" || requestRel.startsWith("..") || isAbsolute(requestRel)) return null;
    const request = readJsonFileOrNull(resolve(root, requestRel));
    if (request === null || request.packetId !== open[0] || typeof request.verdictPath !== "string") return null;
    const verdictPath = request.verdictPath;
    const requestPosix = requestRel.replaceAll("\\", "/");
    return CRITIC_VERDICT_PATH_PATTERN.test(verdictPath) && !DISPATCH_RECORD_PATTERN.test(verdictPath)
      && verdictPath !== requestPosix && !CRITIC_ROUND_STATE_PATH.test(verdictPath) ? verdictPath : null;
  } catch { return null; }
}

/** A Write (never Edit or NotebookEdit) that names exactly the Critic's own verdictPath and reaches it through no link, no non-directory parent and no multiply linked file. */
export function isOwnedCriticVerdictTarget(input, rootDir, identity, dependencies = {}) {
  if (String(input?.tool_name ?? "") !== "Write") return false;
  const expected = ownedCriticVerdictPath(rootDir, identity, dependencies);
  return expected !== null && isOwnedWriteTarget(input, rootDir, expected, dependencies);
}

/** Write or Edit that names exactly `expected` (repository-relative) and reaches it through no link, no non-directory parent and no multiply linked file. */
function isOwnedWriteTarget(input, rootDir, expected, dependencies) {
  const toolName = String(input?.tool_name ?? "");
  if (toolName !== "Write" && toolName !== "Edit") return false;
  const filePath = String(writeTargetPath(input?.tool_input, toolName) ?? "");
  const rel = (isAbsolute(filePath) ? relative(rootDir, filePath) : filePath).replaceAll("\\", "/");
  if (rel !== expected) return false;
  const inspect = dependencies.lstatSyncFn ?? lstatSync;
  const root = resolve(rootDir);
  // Existing aliases cannot redirect a notes preflight into a sibling or outside root.
  // Missing parents do not certify a host's directory-creation behavior.
  const segments = expected.split("/");
  let selected = root;
  for (let index = 0; index < segments.length; index++) {
    selected = join(selected, segments[index]);
    try {
      const info = inspect(selected);
      if (info.isSymbolicLink()) return false;
      if (index < segments.length - 1 ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) return false;
    } catch (error) {
      if (error?.code === "ENOENT") return true;
      return false;
    }
  }
  return true;
}

const CRITIC_NOTES_DIRECTORY_SCHEMA = "pipeline.critic-notes-directory.v1";

export function prepareOwnedCriticNotesDirectory({ path, counter, identity, input, rootDir, dependencies }) {
  // No public issuer: only advanceCounter calls this after its real counter binding
  // and counted admission, while its existing counter lock is held.
  // C72 W3-K3: a call that was admitted as the Critic's own verdict write (not its notes file) prepares nothing: the notes directory is neither created nor consulted for it.
  if (!isOwnedCriticNotesTarget(input, rootDir, identity, dependencies)) return { ok: true, notesPath: null };
  const notesPath = ownedCriticNotesPath(identity);
  if (notesPath === null) return { ok: false, code: "critic-notes-identity" };
  const native = resolveParentDispatchToolUseId(input, identity, dependencies);
  if (native.status !== "prepared") return { ok: false, code: "critic-notes-native-binding" };
  let meta;
  try { meta = launchRead(native.metaPath); } catch { return { ok: false, code: "critic-notes-native-binding" }; }
  if (meta === null) return { ok: false, code: "critic-notes-native-binding" };
  const binding = { agentId: identity.agentId, agentType: identity.agentType,
    toolUseId: native.toolUseId, metaSha256: launchHash(meta.bytes), rootDir: resolve(rootDir),
    counterPath: path, maxTurns: counter.maxTurns, baseCalls: counter.baseCalls,
    workingCap: counter.workingCap, notesPath };
  const receiptPath = path + ".notes-directory.json";
  const directory = join(resolve(rootDir), dirname(notesPath));
  const image = info => ({ dev: String(info.dev), ino: String(info.ino), mode: info.mode & 0o7777 });
  // Windows reports synthetic POSIX mode bits (0o777 / 0o666): the bits carry no ownership information there,
  // so the mode comparisons are applied on every other platform only. dev/ino identity checks stay everywhere.
  // The platform is the injected one (same seam as the counter-lock owner), so off-Windows checks are testable here.
  const hostPlatform = dependencies?.platform ?? process.platform;
  const modeIs = (info, expected) => hostPlatform === "win32" || (info.mode & 0o7777) === expected;
  let created = false;
  try {
    // Only fixed shared ancestors may exist without a notes ownership receipt.
    for (const parent of [join(resolve(rootDir), "scratch"), join(resolve(rootDir), "scratch", "dispatch")]) {
      try { mkdirSync(parent, { mode: 0o700 }); } catch (error) { if (error?.code !== "EEXIST") throw error; }
      const info = lstatSync(parent);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("critic-notes-parent");
    }
    const retained = launchRead(receiptPath);
    if (retained !== null) {
      const receipt = JSON.parse(retained.bytes.toString("utf8"));
      if (!modeIs(retained.identity, 0o600) || !launchExact(receipt, ["schema", "binding", "directoryIdentity"])
        || receipt.schema !== CRITIC_NOTES_DIRECTORY_SCHEMA
        || launchCanonical(receipt.binding) !== launchCanonical(binding)) throw new Error("critic-notes-receipt");
      const info = lstatSync(directory);
      if (!info.isDirectory() || info.isSymbolicLink() || !modeIs(info, 0o700)
        || launchCanonical(image(info)) !== launchCanonical(receipt.directoryIdentity)) throw new Error("critic-notes-directory-drift");
      return { ok: true, notesPath };
    }
    // Bare exclusive mkdir: never adopt a foreign or interrupted directory.
    mkdirSync(directory, { mode: 0o700 }); created = true;
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || !modeIs(info, 0o700)) throw new Error("critic-notes-directory");
    const receipt = { schema: CRITIC_NOTES_DIRECTORY_SCHEMA, binding, directoryIdentity: image(info) };
    const bytes = Buffer.from(launchCanonical(receipt) + "\n", "utf8");
    let fd = null;
    try {
      fd = openSync(receiptPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.nlink !== 1 || !modeIs(opened, 0o600)) throw new Error("critic-notes-receipt");
      writeFileSync(fd, bytes); fsyncSync(fd);
    } finally { if (fd !== null) closeSync(fd); }
    const observed = launchRead(receiptPath), fresh = lstatSync(directory);
    if (observed === null || !observed.bytes.equals(bytes) || launchCanonical(image(fresh)) !== launchCanonical(image(info))) throw new Error("critic-notes-publication");
    return { ok: true, notesPath };
  } catch (error) {
    return { ok: false, code: created ? "critic-notes-partial-held" : error?.code === "EEXIST" ? "critic-notes-directory-owned-elsewhere" : "critic-notes-binding-unavailable" };
  }
}

/** Budget-independent path custody check; current guard still owns budget/order. */
export function writesOutsideCriticNotes(input, rootDir, identity, dependencies) {
  if (!WRITE_TOOLS.includes(String(input?.tool_name ?? ""))) return false;
  return !isOwnedCriticNotesTarget(input, rootDir, identity, dependencies) && !isOwnedCriticVerdictTarget(input, rootDir, identity, dependencies);
}

// C68 D13 (A5, per-call half): the browser-verifier writes only the `Report path:` its briefing names, read at call time from the first user row of its own transcript (the path
// is not derivable from the agent id). The two patterns restate lib/dispatch-policy.mjs (not exported there). Anything but exactly one valid path: no write is admitted.
export const BROWSER_VERIFIER_WRITE_CONFINED_CODE = "DISPATCH-BUDGET-BROWSER-VERIFIER-WRITE-CONFINED";
const BROWSER_VERIFIER_REPORT_LINE = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?Report path:(?:\*\*)?[ \t]*(.*?)[ \t]*\r?$/gmu;
const BROWSER_VERIFIER_REPORT_PATH = /^(?:specs\/[A-Za-z0-9._-]+\/)?evidence\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;
const BROWSER_VERIFIER_TRANSCRIPT_PREFIX = 1024 * 1024;

export function isBrowserVerifierAgentType(agentType) {
  return normalizedAgentType(agentType) === "browser-verifier";
}

/** The one repository-relative report path a briefing names, or null (none, several, or one outside evidence/ or with a `.`/`..` segment). */
export function briefedReportPathFromPrompt(prompt) {
  if (typeof prompt !== "string") return null;
  const named = [...prompt.matchAll(BROWSER_VERIFIER_REPORT_LINE)].map((match) => match[1].trim().replace(/^[`"']+|[`"']+$/gu, "").trim());
  const [path] = named;
  return named.length === 1 && BROWSER_VERIFIER_REPORT_PATH.test(path) && !path.split("/").some((segment) => segment === "." || segment === "..") ? path : null;
}

/**
 * The complete rows of the first 1 MiB of a child's transcript, or null. The briefing is the FIRST user row, so only a prefix is read (the report is the role's last act, when the
 * transcript is largest). A symlink or non-regular file is refused; a last row cut by the bound is dropped. `readFileSyncFn` (tests) replaces the disk read.
 */
export function readTranscriptPrefixRows(file, readFileSyncFn) {
  let text;
  let cut;
  if (readFileSyncFn === undefined) {
    let fd = null;
    try {
      const named = lstatSync(file);
      if (named.isSymbolicLink() || !named.isFile()) return null;
      fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const info = fstatSync(fd);
      if (!info.isFile()) return null;
      const length = Math.min(info.size, BROWSER_VERIFIER_TRANSCRIPT_PREFIX), buffer = Buffer.alloc(length);
      let offset = 0;
      while (offset < length) { const read = readSync(fd, buffer, offset, length - offset, offset); if (read <= 0) break; offset += read; }
      text = buffer.subarray(0, offset).toString("utf8");
      cut = info.size > length;
    } catch { return null; } finally { if (fd !== null) closeSync(fd); }
  } else {
    try { text = String(readFileSyncFn(file, "utf8")); } catch { return null; }
    cut = text.length > BROWSER_VERIFIER_TRANSCRIPT_PREFIX;
    text = text.slice(0, BROWSER_VERIFIER_TRANSCRIPT_PREFIX);
  }
  const rows = text.split("\n");
  if (cut) rows.pop();
  return rows;
}

/** The briefing of a Claude child: the first user row of <transcript_path without .jsonl>/subagents/agent-<id>.jsonl. Null when it cannot be read. */
function readClaudeChildBriefing(input, identity, dependencies) {
  const transcriptPath = input?.transcript_path;
  const agentId = identity?.agentId;
  if (typeof transcriptPath !== "string" || !isAbsolute(transcriptPath) || !transcriptPath.endsWith(".jsonl")) return null;
  if (typeof agentId !== "string" || agentId.trim() === "" || agentId.includes("/") || agentId.includes("\\")) return null;
  const rows = readTranscriptPrefixRows(join(transcriptPath.slice(0, -".jsonl".length), "subagents", `agent-${agentId}.jsonl`), dependencies.readFileSyncFn);
  if (rows === null) return null;
  for (const line of rows) {
    if (line.trim() === "") continue;
    let row;
    try { row = JSON.parse(line); } catch { return null; }
    if (row?.type !== "user" && row?.message?.role !== "user") continue;
    const content = row?.message?.content;
    if (typeof content === "string") return content;
    return Array.isArray(content) ? content.filter((block) => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n") : null;
  }
  return null;
}

/** Budget-independent: does this Write/Edit/NotebookEdit aim anywhere but the briefed report path (or is that path unresolvable)? */
export function writesOutsideBrowserVerifierReport(input, rootDir, identity, dependencies = {}) {
  if (!WRITE_TOOLS.includes(String(input?.tool_name ?? ""))) return false;
  const report = briefedReportPathFromPrompt(readClaudeChildBriefing(input, identity, dependencies));
  return report === null || !isOwnedWriteTarget(input, rootDir, report, dependencies);
}

export function browserVerifierWriteConfined({ agentId, agentType }) {
  return verdict(
    2,
    "BLOCKED (guard-dispatch-budget, plugin pipeline-core): "
      + `${BROWSER_VERIFIER_WRITE_CONFINED_CODE}: this dispatch (${agentType}, agent ${agentId}) tried to write a file other than the Report path its briefing names, or its briefing names none the guard can read. `
      + "A browser-verifier is write-free toward the repository; its one writable file is that report (Write or Edit, that exact path only). Return the report as text if its path is unavailable.\n",
  );
}

/**
 * Does this call write to, or run the script that writes, the orchestrator's
 * budget-grant store? Only the orchestrator may; a dispatched agent granting
 * itself budget would turn the cap into a suggestion.
 */
export function touchesGrantStore(input) {
  const toolName = String(input?.tool_name ?? "");
  let text = "";
  if (WRITE_TOOLS.includes(toolName)) {
    text = String(writeTargetPath(input?.tool_input, toolName) ?? "");
  } else if (toolName === "Bash") {
    const command = input?.tool_input?.command ?? input?.tool_input?.CommandLine;
    text = typeof command === "string" ? command : "";
  }
  const normalized = text.replaceAll("\\", "/").toLowerCase();
  return /dispatch-budget-grant\.mjs(?![a-z0-9._-])/u.test(normalized) || normalized.includes("dispatch-budget/grants");
}

export const MODEL_EXCEPTION_REFUSAL_CODE = "DISPATCH-MODEL-EXCEPTION-ORCHESTRATOR-ONLY";

/**
 * C30G-M16: does this call run the PO model-exception script or touch its store (any tool: a read of the store is refused too)? Only the
 * orchestrator may; a dispatched agent that could record an exception would choose its own model. The script pattern is anchored on `scripts/`
 * (or a bare word), so `lib/dispatch-model-exception.mjs` and the script's test file stay reachable to a Goldfish that works on them.
 */
export function touchesModelExceptionStore(input) {
  const toolInput = input?.tool_input;
  if (toolInput === null || typeof toolInput !== "object") return false;
  // The notebook target is read through the shared write-target reader (NB08), exactly as the NotebookEdit tool names it.
  const text = [...["command", "CommandLine", "file_path", "path", "pattern"].map((key) => (typeof toolInput[key] === "string" ? toolInput[key] : "")), writeTargetPath(toolInput, "NotebookEdit"), typeof toolInput.glob === "string" ? toolInput.glob : ""].join("\n");
  const normalized = text.replaceAll("\\", "/").toLowerCase();
  return /(?:^|[\s"'=]|scripts\/)dispatch-model-exception\.mjs(?![a-z0-9._-])/mu.test(normalized) || /dispatch-model-exception(?:\/|$|[\s"'])/mu.test(normalized);
}

export function modelExceptionRefused({ agentId, agentType }) {
  return verdict(
    2,
    "BLOCKED (guard-dispatch-budget, plugin pipeline-core): "
      + `${MODEL_EXCEPTION_REFUSAL_CODE}: this dispatch (${agentType}, agent ${agentId}) touched the PO model-exception store or its script. `
      + "Only the orchestrating session may record or read a model exception; a dispatched agent never chooses its own model. End your turn with your interim report and let the dispatcher decide.\n",
  );
}

export function grantRefused({ agentId, agentType }) {
  return verdict(
    2,
    "BLOCKED (guard-dispatch-budget, plugin pipeline-core): "
      + `${GRANT_REFUSAL_CODE}: this dispatch (${agentType}, agent ${agentId}) touched the dispatch-budget grant store or its grant script. `
      + "Only the orchestrating session may grant budget; end your turn with your interim report and let the dispatcher decide.\n",
  );
}

export function grantPath(counterFilePath, agentId) {
  return join(dirname(counterFilePath), "grants", `${agentId}.json`);
}

const MAX_GRANT_FILE_BYTES = 32768;

/**
 * The grant the orchestrator recorded for this exact agent id: `calls` (the extra calls it adds, 0 when none) and
 * `summary` (the verified display summary from `describeGrantRecord`, null when none). Any unreadable, oversized,
 * malformed or non-verifying record grants nothing (the safe direction).
 */
export function readGrantedCalls(counterFilePath, agentId, dependencies) {
  const none = { calls: 0, repairCalls: 0, summary: null };
  if (!isValidGrantAgentId(agentId)) return none;
  const existsSyncFn = dependencies.existsSyncFn ?? existsSync;
  const readFileSyncFn = dependencies.readFileSyncFn ?? readFileSync;
  try {
    const path = grantPath(counterFilePath, agentId);
    if (!existsSyncFn(path)) return none;
    const text = readFileSyncFn(path, "utf8");
    if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_GRANT_FILE_BYTES) return none;
    const described = describeGrantRecord(JSON.parse(text), agentId);
    return described.ok ? { calls: described.totalExtra, repairCalls: described.repairExtra ?? 0, summary: described } : none;
  } catch {
    return none;
  }
}

/**
 * D75 B / PF-64 cause 2: the DISPATCH-BUDGET-GRANT notice for a verified grant, or null. Claude Code drops a PreToolUse allow
 * context when another hook denies the same call, so one announcement may never reach the child. The `.announced` marker
 * therefore holds `${digest} ${firstCount}` (firstCount = the counted call that first carried the notice) and the notice rides
 * every budget-allowed call while the marker is absent, unreadable, holds another digest, or holds this digest with
 * count < firstCount + 3 (at most three consecutive counted calls). The marker is written only when the digest is new or the
 * marker is absent/unreadable; repeats never move firstCount. A legacy marker holding only this digest (no count) stays
 * silent. Persists under the counter lock the caller holds; the text comes from lib/dispatch-budget-notice.mjs.
 */
export function grantNoticeContext({ counterFilePath, agentId, grant, count, workingCap, baseWorkingCap, nativeHost = false, dependencies }) {
  const summary = grant.summary;
  if (summary === null) return null;
  const marker = join(dirname(counterFilePath), "grants", `${agentId}.announced`);
  let write = true;
  try {
    if ((dependencies.existsSyncFn ?? existsSync)(marker)) {
      const [markerDigest, firstCountText] = String((dependencies.readFileSyncFn ?? readFileSync)(marker, "utf8")).trim().split(/\s+/u);
      if (markerDigest === summary.digest) {
        if (firstCountText === undefined) return null;
        const firstCount = Number(firstCountText);
        if (Number.isInteger(firstCount)) {
          if (count >= firstCount + 3) return null;
          write = false;
        }
      }
    }
  } catch { /* an unreadable marker means "not announced yet" */ }
  if (write) {
    try { (dependencies.writeFileSyncFn ?? writeFileSync)(marker, `${summary.digest} ${count}\n`, { mode: 0o600 }); } catch { /* announcing again is the safe direction */ }
  }
  return grantNoticeText({ agentId, summary, count, workingCap, baseWorkingCap, nativeHost });
}

export const COMMIT_FLOW_PRODUCER_SCRIPT = "goldfish-commit-command-flow.mjs";

// `node` or `node.exe`, then the script as the very next token: double-quoted, single-quoted or bare.
const PRODUCER_COMMAND_PATTERN = /^node(?:\.exe)?\s+(?:"([^"]+)"|'([^']+)'|([^\s"']+))(?:\s|$)/u;

// Any shell control or substitution character in the arguments means the call is not ONE plain `node <script> <args>`.
const PRODUCER_ARGS_CONTROL_PATTERN = /[;&|<>`$()\r\n]/u;

/**
 * The form two script paths are compared in. TR-G-F3 (Ruling 138, F1): the backslash is a path separator on win32
 * ONLY, so it is mapped to "/" there and nowhere else, exactly as lower-casing is win32-only. On a POSIX host a
 * backslash is an ordinary file-name character: `<plugin root>/scripts\goldfish-commit-command-flow.mjs` is a
 * different path from `<plugin root>/scripts/goldfish-commit-command-flow.mjs` and must not compare equal. Trailing
 * slashes (after the win32 conversion) are dropped on every platform.
 */
export function comparableScriptPath(value) {
  const win32 = process.platform === "win32";
  const slashed = (win32 ? String(value).replaceAll("\\", "/") : String(value)).replace(/\/+$/u, "");
  return win32 ? slashed.toLowerCase() : slashed;
}

/**
 * TR-G-F (toil row T49): is this Bash command exactly one plain call of the read-only commit-flow producer shipped
 * in THIS guard's plugin (the root `resolveAgentPluginRoot` answers, the same one the maxTurns read uses)? The script
 * path must equal `<plugin root>/scripts/goldfish-commit-command-flow.mjs` once separators are normalised (win32
 * only, see `comparableScriptPath`; a copy of
 * the script elsewhere is a different program), and the arguments may carry no shell control character, so a chained
 * second command, a redirect or a substitution is never admitted through this lane. Whether the call is admitted at
 * all is still the shared core's decision: it counts the attempt and ends the allowance after five.
 */
export function isCommitFlowProducerCommand(command, pluginRoot) {
  if (typeof command !== "string" || typeof pluginRoot !== "string" || pluginRoot === "") return false;
  const match = PRODUCER_COMMAND_PATTERN.exec(command);
  if (match === null) return false;
  if (PRODUCER_ARGS_CONTROL_PATTERN.test(command.slice(match[0].length))) return false;
  // TR-G-F4 (Ruling 150, Finding 2): a shell reads a backslash in an unquoted token as an escape, so a bare
  // `...\scripts\goldfish-commit-command-flow.mjs` does not run the file whose path the guard compared. Only a quoted
  // token gets the win32 backslash mapping; a bare token containing one is no closing act on win32. On a POSIX host a
  // backslash is an ordinary file-name character and the comparison below already keeps such a path distinct.
  if (match[3] !== undefined && process.platform === "win32" && match[3].includes("\\")) return false;
  const scriptPath = match[1] ?? match[2] ?? match[3];
  return comparableScriptPath(scriptPath) === comparableScriptPath(join(pluginRoot, "scripts", COMMIT_FLOW_PRODUCER_SCRIPT));
}

/**
 * TR-G-F3 (Ruling 138, F2): is this Bash command ONE simple `git add` / `git commit`? The verb pattern tests only the
 * start of the command, so on its own `git add -- x && <other>` or `git commit -F f -- p | <other>` would be admitted
 * after the working cap. The same control-character refusal the producer lane applies (`;`, `&`, `|`, `<`, `>`,
 * backtick, `$`, parentheses, CR, LF) is applied to the WHOLE git command, so a chain, a redirect, a pipe or a
 * substitution is never a closing act. This only narrows what was admitted: plain `git add -- <p>` and
 * `git commit -F <f> -- <p>` are unchanged. A path or message that itself contains one of those characters (a
 * parenthesised directory, `git commit -m "feat(x): y"`) is refused too, the safe direction; use `-F <file>`.
 */
export function isSingleGitClosingCommand(command) {
  return typeof command === "string" && GIT_CLOSING_VERB_PATTERN.test(command) && !PRODUCER_ARGS_CONTROL_PATTERN.test(command);
}

export const DISPATCH_RECORD_WRITER_SCRIPT = "dispatch-record-write.mjs";

const CLOSING_WRITER_MAX_COMMAND_CHARS = 16384;

const CLOSING_WRITER_MAX_REQUEST_BYTES = 2 * 1024 * 1024;

const CLOSING_WRITER_SHELL_CONTROL = /[\0\r\n;&|<>`$()*?{}[\]~!]/u;

/** A deliberately small literal shell grammar, not a general shell parser. */
export function parseClosingWriterCommand(command) {
  if (typeof command !== "string" || command.length === 0
    || command.length > CLOSING_WRITER_MAX_COMMAND_CHARS || CLOSING_WRITER_SHELL_CONTROL.test(command)) return null;
  const tokens = [];
  let at = 0;
  while (at < command.length) {
    while (/[ \t]/u.test(command[at] ?? "")) at += 1;
    if (at === command.length) break;
    const quote = ["'", '"'].includes(command[at]) ? command[at++] : null;
    let token = "";
    if (quote !== null) {
      while (at < command.length && command[at] !== quote) {
        const char = command[at++];
        // Quoted native win32 separators only. Never interpret shell escapes.
        if (char === "\\" && (process.platform !== "win32" || command[at] === quote)) return null;
        token += char;
      }
      if (at === command.length || command[at++] !== quote) return null;
      if (at < command.length && !/[ \t]/u.test(command[at])) return null;
    } else {
      while (at < command.length && !/[ \t]/u.test(command[at])) {
        const char = command[at++];
        if (["'", '"', "\\"].includes(char)) return null;
        token += char;
      }
    }
    if (token === "") return null;
    tokens.push(token);
    if (tokens.length > 6) return null;
  }
  if (tokens.length !== 6 || !(tokens[0] === "node" || (process.platform === "win32" && tokens[0] === "node.exe"))) return null;
  const values = {};
  for (let index = 2; index < tokens.length; index += 2) {
    const key = tokens[index];
    if (!["--repo-root", "--request"].includes(key) || Object.hasOwn(values, key)) return null;
    values[key] = tokens[index + 1];
  }
  if (!Object.hasOwn(values, "--repo-root") || !Object.hasOwn(values, "--request")) return null;
  return { scriptPath: tokens[1], repoRoot: values["--repo-root"], requestPath: values["--request"] };
}

function closingWriterSnapshotEqual(left, right) {
  return ["dev", "ino", "mode", "nlink", "size", "mtimeMs", "ctimeMs"].every((key) => left[key] === right[key]);
}

export function physicalClosingWriterDirectory(path, dependencies) {
  const info = (dependencies.lstatSyncFn ?? lstatSync)(path);
  if (!info.isDirectory() || info.isSymbolicLink()
    || comparableScriptPath((dependencies.realpathSyncFn ?? realpathSync)(path)) !== comparableScriptPath(path)) return null;
  return info;
}

export function readClosingWriterRequest(root, requestPath, dependencies) {
  const normalized = normalizeDispatchRecordPath(requestPath, "closing writer request path");
  if (isAbsolute(normalized) || !normalized.endsWith(".json")
    || normalized.split("/").some((part) => part.toLowerCase() === ".git")) return null;
  const absolute = resolve(root, normalized);
  const rel = relative(root, absolute);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  let parent = root;
  for (const component of normalized.split("/").slice(0, -1)) {
    parent = join(parent, component);
    if (physicalClosingWriterDirectory(parent, dependencies) === null) return null;
  }
  const lstat = dependencies.lstatSyncFn ?? lstatSync;
  const initial = lstat(absolute);
  if (!initial.isFile() || initial.isSymbolicLink() || initial.nlink !== 1
    || initial.size < 1 || initial.size > CLOSING_WRITER_MAX_REQUEST_BYTES) return null;
  if (comparableScriptPath((dependencies.realpathSyncFn ?? realpathSync)(absolute)) !== comparableScriptPath(absolute)) return null;
  let fd;
  try {
    fd = (dependencies.openSyncFn ?? openSync)(absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const fstat = dependencies.fstatSyncFn ?? fstatSync;
    const before = fstat(fd);
    if (!before.isFile() || !closingWriterSnapshotEqual(initial, before)) return null;
    const bytes = (dependencies.readFileSyncFn ?? readFileSync)(fd);
    const after = fstat(fd);
    const final = lstat(absolute);
    if (!Buffer.isBuffer(bytes) || bytes.length !== before.size
      || !closingWriterSnapshotEqual(before, after) || !closingWriterSnapshotEqual(after, final)) return null;
    return parseStrictJson(bytes);
  } finally {
    if (fd !== undefined) (dependencies.closeSyncFn ?? closeSync)(fd);
  }
}

export function counterPath(commonDir, agentId) {
  return join(commonDir, "agent-pipeline", "dispatch-budget", `${agentId}.json`);
}

export function loadCounter(path, seed, dependencies) {
  const existsSyncFn = dependencies.existsSyncFn ?? existsSync;
  const readFileSyncFn = dependencies.readFileSyncFn ?? readFileSync;
  if (existsSyncFn(path)) {
    try {
      const parsed = JSON.parse(readFileSyncFn(path, "utf8"));
      if (Number.isSafeInteger(parsed?.count) && parsed.count >= 0) return parsed;
      return { schema: "pipeline.dispatch-budget-counter.v1", ...seed, count: parsed?.count };
    } catch {
      // Preserve an invalid sentinel so policy denies instead of silently
      // resetting a corrupt persisted count and granting a fresh budget.
      return { schema: "pipeline.dispatch-budget-counter.v1", ...seed, count: undefined };
    }
  }
  return { schema: "pipeline.dispatch-budget-counter.v1", ...seed, count: 0 };
}

export function saveCounter(path, counter, dependencies) {
  const mkdirSyncFn = dependencies.mkdirSyncFn ?? mkdirSync;
  const writeFileSyncFn = dependencies.writeFileSyncFn ?? writeFileSync;
  mkdirSyncFn(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSyncFn(path, `${JSON.stringify(counter, null, 2)}\n`, "utf8");
}

const COUNTER_LOCK_SCHEMA = "pipeline.dispatch-budget-counter-lock.v1";

function processStart(pid, dependencies = {}) {
  const readFileSyncFn = dependencies.readFileSyncFn ?? readFileSync;
  const text = readFileSyncFn(`/proc/${pid}/stat`, "utf8");
  const close = text.lastIndexOf(")");
  if (close < 0) throw new Error("invalid proc stat");
  const fields = text.slice(close + 2).trim().split(/\s+/u);
  if (fields.length < 20 || !/^[0-9]+$/u.test(fields[19])) throw new Error("invalid proc start");
  return fields[19];
}

// Native Windows has no /proc. Boot and process-start identities are epochs
// in whole seconds derived from wall clock minus uptime; they are compared
// with tolerances because both derivations jitter by rounding and clock skew.
const WIN32_BOOT_TOLERANCE_SECONDS = 300;

const WIN32_PROCESS_START_TOLERANCE_SECONDS = 2;

const WIN32_BOOT_ID_PATTERN = /^w32boot-([0-9]{1,15})$/u;

/** Wall clock in seconds; `epochNowFn` returns milliseconds since the Unix epoch (Date.now shape). */
function win32EpochSeconds(dependencies = {}) {
  const epochNowFn = dependencies.epochNowFn ?? (() => Date.now());
  const value = Number(epochNowFn()) / 1000;
  if (!Number.isFinite(value) || value <= 0) throw new Error("counter-lock-owner-ambiguous");
  return value;
}

function win32BootSeconds(dependencies = {}) {
  const uptimeFn = dependencies.uptimeFn ?? uptime;
  const seconds = Number(uptimeFn());
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error("counter-lock-owner-ambiguous");
  return Math.round(win32EpochSeconds(dependencies) - seconds);
}

function win32ProcessStartSeconds(dependencies = {}) {
  const processUptimeFn = dependencies.processUptimeFn ?? (() => process.uptime());
  const seconds = Number(processUptimeFn());
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error("counter-lock-owner-ambiguous");
  return Math.round(win32EpochSeconds(dependencies) - seconds);
}

function win32CounterLockOwner(dependencies = {}) {
  const hostnameFn = dependencies.hostnameFn ?? hostname;
  const pid = dependencies.pid ?? process.pid;
  const hostId = String(hostnameFn()).toLowerCase();
  const bootId = `w32boot-${win32BootSeconds(dependencies)}`;
  const processStartValue = String(win32ProcessStartSeconds(dependencies));
  if (!/^[A-Za-z0-9._-]{1,120}$/u.test(hostId)
    || !WIN32_BOOT_ID_PATTERN.test(bootId)
    || !/^[0-9]+$/u.test(processStartValue)
    || !Number.isSafeInteger(pid) || pid < 1) throw new Error("counter-lock-owner-ambiguous");
  return { platform: "win32", hostId, bootId, pid, processStart: processStartValue, nonce: randomUUID().replaceAll("-", "") };
}

function win32CounterLockOwnerState(record, dependencies = {}) {
  let hostId;
  let bootSeconds;
  try {
    hostId = String((dependencies.hostnameFn ?? hostname)()).toLowerCase();
    bootSeconds = win32BootSeconds(dependencies);
  } catch { return "ambiguous"; }
  if (record.owner.hostId !== hostId) return "ambiguous";
  const ownerBoot = WIN32_BOOT_ID_PATTERN.exec(record.owner.bootId);
  if (!ownerBoot) return "ambiguous";
  if (Math.abs(Number(ownerBoot[1]) - bootSeconds) > WIN32_BOOT_TOLERANCE_SECONDS) return "dead";
  if (record.owner.pid === (dependencies.pid ?? process.pid)) {
    let ownStart;
    try { ownStart = win32ProcessStartSeconds(dependencies); } catch { return "ambiguous"; }
    return Math.abs(Number(record.owner.processStart) - ownStart) <= WIN32_PROCESS_START_TOLERANCE_SECONDS ? "live" : "dead";
  }
  const killFn = dependencies.killFn ?? ((pid, signal) => process.kill(pid, signal));
  try {
    killFn(record.owner.pid, 0);
    return "live";
  } catch (error) {
    if (error?.code === "ESRCH") return "dead";
    if (error?.code === "EPERM") return "live";
    return "ambiguous";
  }
}

function localCounterLockOwner(dependencies = {}) {
  const platform = dependencies.platform ?? process.platform;
  const hostnameFn = dependencies.hostnameFn ?? hostname;
  const readFileSyncFn = dependencies.readFileSyncFn ?? readFileSync;
  const pid = dependencies.pid ?? process.pid;
  if (platform === "win32") return win32CounterLockOwner(dependencies);
  if (platform !== "linux") throw new Error("counter-lock-owner-ambiguous");
  const hostId = hostnameFn().toLowerCase();
  const bootId = readFileSyncFn("/proc/sys/kernel/random/boot_id", "utf8").trim().toLowerCase();
  const processStartValue = processStart(pid, dependencies);
  if (!/^[A-Za-z0-9._-]{1,120}$/u.test(hostId)
    || !/^[A-Za-z0-9._-]{1,120}$/u.test(bootId)
    || !/^[0-9]+$/u.test(processStartValue)) throw new Error("counter-lock-owner-ambiguous");
  return { platform, hostId, bootId, pid, processStart: processStartValue, nonce: randomUUID().replaceAll("-", "") };
}

function counterLockBytes(owner) {
  return Buffer.from(`${JSON.stringify({ schema: COUNTER_LOCK_SCHEMA, owner })}\n`, "utf8");
}

function counterLockIdentity(path, dependencies = {}, expectedBytes = null) {
  const lstatSyncFn = dependencies.lstatSyncFn ?? lstatSync;
  const readFileSyncFn = dependencies.readFileSyncFn ?? readFileSync;
  const info = lstatSyncFn(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("counter-lock-unsafe");
  // publishCounterLock() first hard-links the complete private inode into the
  // public name and then removes the private name. A competing process may be
  // scheduled in that bounded interval and observe nlink=2. That is contention,
  // not malformed persisted state. Keep every other link count fail-closed as
  // unsafe: only the publisher's exact two-name transition is retryable.
  if (info.nlink === 2) throw new Error("counter-lock-publishing");
  if (info.nlink !== 1) throw new Error("counter-lock-unsafe");
  const bytes = Buffer.from(readFileSyncFn(path));
  if (bytes.length === 0 || bytes.length > 4096 || (expectedBytes !== null && !bytes.equals(expectedBytes))) {
    throw new Error("counter-lock-malformed");
  }
  return { dev: String(info.dev), ino: String(info.ino), bytes };
}

export function sameCounterLockIdentity(path, identity, dependencies = {}) {
  try {
    const current = counterLockIdentity(path, dependencies, identity.bytes);
    return current.dev === identity.dev && current.ino === identity.ino;
  } catch { return false; }
}

function readCounterLock(path, dependencies = {}) {
  const identity = counterLockIdentity(path, dependencies);
  let value;
  try { value = JSON.parse(identity.bytes.toString("utf8")); } catch { throw new Error("counter-lock-malformed"); }
  const owner = value?.owner;
  if (!identity.bytes.equals(counterLockBytes(owner))
    || value?.schema !== COUNTER_LOCK_SCHEMA
    || Object.keys(value).sort().join(",") !== "owner,schema"
    || owner === null || typeof owner !== "object" || Array.isArray(owner)
    || Object.keys(owner).sort().join(",") !== "bootId,hostId,nonce,pid,platform,processStart"
    || (owner.platform !== "linux" && owner.platform !== "win32")
    || !/^[A-Za-z0-9._-]{1,120}$/u.test(owner.hostId ?? "")
    || !/^[A-Za-z0-9._-]{1,120}$/u.test(owner.bootId ?? "")
    || !Number.isSafeInteger(owner.pid) || owner.pid < 1
    || !/^[0-9]+$/u.test(owner.processStart ?? "")
    || !/^[a-f0-9]{32}$/u.test(owner.nonce ?? "")) throw new Error("counter-lock-malformed");
  return { owner, identity };
}

export function readStableCounterLock(path, dependencies = {}) {
  let lastError;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try { return readCounterLock(path, dependencies); }
    catch (error) {
      lastError = error;
      // Atomic hard-link publication has one bounded transitional instant with
      // nlink=2 before the private temporary name is removed. Wait only for
      // that publisher; persistent malformed state remains fail-closed.
      if (attempt < 7) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
    }
  }
  throw lastError;
}

export function counterLockOwnerState(record, dependencies = {}) {
  const platform = dependencies.platform ?? process.platform;
  if (platform === "win32" && record.owner.platform === "win32") return win32CounterLockOwnerState(record, dependencies);
  if (platform !== "linux" || record.owner.platform !== "linux") return "ambiguous";
  let hostId;
  let bootId;
  try {
    hostId = (dependencies.hostnameFn ?? hostname)().toLowerCase();
    bootId = (dependencies.readFileSyncFn ?? readFileSync)("/proc/sys/kernel/random/boot_id", "utf8").trim().toLowerCase();
  } catch { return "ambiguous"; }
  if (record.owner.hostId !== hostId) return "ambiguous";
  if (record.owner.bootId !== bootId) return "dead";
  try { return processStart(record.owner.pid, dependencies) === record.owner.processStart ? "live" : "dead"; }
  catch (error) { return error?.code === "ENOENT" ? "dead" : "ambiguous"; }
}

export function publishCounterLock(path, dependencies = {}) {
  const writeFileSyncFn = dependencies.writeFileSyncFn ?? writeFileSync;
  const linkSyncFn = dependencies.linkSyncFn ?? linkSync;
  const unlinkSyncFn = dependencies.unlinkSyncFn ?? unlinkSync;
  let temporary = `${path}.${process.pid}-${randomUUID()}.tmp`;
  const bytes = counterLockBytes(localCounterLockOwner(dependencies));
  try {
    writeFileSyncFn(temporary, bytes, { flag: "wx", mode: 0o600 });
    linkSyncFn(temporary, path);
    unlinkSyncFn(temporary);
    temporary = null;
    return { path, identity: counterLockIdentity(path, dependencies, bytes) };
  } finally {
    if (temporary !== null) try { unlinkSyncFn(temporary); } catch { /* best effort */ }
  }
}

export function releaseDispatchBudgetCounterLock(lock, dependencies = {}) {
  if (!lock || !sameCounterLockIdentity(lock.path, lock.identity, dependencies)) return false;
  const renameSyncFn = dependencies.renameSyncFn ?? renameSync;
  const unlinkSyncFn = dependencies.unlinkSyncFn ?? unlinkSync;
  const quarantine = `${lock.path}.release.${process.pid}-${randomUUID()}`;
  renameSyncFn(lock.path, quarantine);
  if (!sameCounterLockIdentity(quarantine, lock.identity, dependencies)) return false;
  unlinkSyncFn(quarantine);
  return true;
}

/**
 * Classifies an exception thrown during dead-owner recovery (Spec 22.11 R7-11d). ENOENT or EEXIST
 * means another caller got there first -- a benign race the wait retries as
 * `counter-lock-recovery-raced`. Anything else (EACCES, EPERM, EIO, ...) is a genuine failure:
 * `counter-lock-recovery-failed`, never retried, and never the raw fs message as the reason code.
 */
export function counterLockRecoveryErrorResult(error) {
  const benign = error?.code === "ENOENT" || error?.code === "EEXIST";
  return { status: "rejected", code: benign ? "counter-lock-recovery-raced" : "counter-lock-recovery-failed" };
}
