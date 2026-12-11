// SPDX-License-Identifier: SUL-1.0
// Guard module "native-goldfish-host-state-part-1" (layer 0), split out of native-goldfish-host-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { nativeManagedDigest, nativeManagedFault, nativeManagedRepository, readNativeManagedInventory, nativeManagedRegistryPresent, nativeManagedAssociation } from "./native-managed-authority-support.mjs";
import { setAdmissionDeadline, clearAdmissionDeadline } from "./admission-deadline.mjs";
import { admissionProgress } from "./admission-progress.mjs";
import { listNativeGoldfishReleasePending, releasePendingIsFinishable } from "./native-goldfish-stop-outcome.mjs";
import { withSessionAuthorityBoundary, withSessionAuthorityReadScope, readSessionAuthorityGeneration, advanceSessionAuthorityMember, recoverSessionAuthorityMember, inspectSourceOwnedSessionAuthorityProducerRecord, inspectSourceOwnedSessionAuthorityMemberRecords, inspectSourceOwnedNativeDispatchPendingRecord, inspectSessionAuthorityLock } from "./session-authority-registry.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { inspectNativeGoldfishAuthorityTerminal } from "./native-goldfish-host-finalizer.mjs";
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { constants, closeSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";
import { observeGovernanceScope } from "./governance-scope.mjs";
import { resolveProjectAuthorityPaths } from "./project-authority.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { agyHostGitEnvironment } from "./agy-host-commit-admission.mjs";
import { scopesTouch } from "./running-goldfish-scope.mjs";
import { resolveGitCommonDir } from "./po-key-directory.mjs";
import { resolveV3DutyRoute } from "./critic-route-v3.mjs";
import { createModelFamilyRuntimeHost } from "./model-family-runtime-host.mjs";
import { isMaintenanceDelivery } from "./native-goldfish-host-return.mjs";
import { maintenanceCheckSha256 } from "./maintenance-delivery.mjs";
import { sliceQueueLocation, readSliceQueueSource } from "./slice-queue-location.mjs";
import { ITEM_QUEUE_SCHEMA, SLICE_QUEUE_MAX_BYTES, CANCEL_CLASSES, CANCEL_CLASS_HELP, validateSliceQueue, normalizeScope, scopesOverlap } from "./slice-queue.mjs";
import { fileURLToPath } from "node:url";

/** ADR-0097: what an item delivery is bound to -- its criterion locator, or its maintenance binding with the identity of the one red check (two maintenance deliveries of different checks never compare equal). Every comparator reads it through here. */
export const deliveryBinding=delivery=>isMaintenanceDelivery(delivery)?{maintenance:delivery.maintenance,checkSha256:maintenanceCheckSha256(delivery.checks?.[0])}:delivery?.criterionLocator;

// Repairs name the absolute script, so a plain terminal can run them as printed (Critic F9).
export const SLICE_QUEUE_SCRIPT = fileURLToPath(new URL("../scripts/slice-queue.mjs", import.meta.url));

const ROUTINE_REPAIR_SCRIPT = fileURLToPath(new URL("../scripts/routine-repair.mjs", import.meta.url));

export const MAINTENANCE_RED_CHECK_SCRIPT = fileURLToPath(new URL("../scripts/maintenance-red-check.mjs", import.meta.url));

const CODEX_PREPARE_SCRIPT = fileURLToPath(new URL("../scripts/codex-native-dispatch-prepare.mjs", import.meta.url));

/** A cancel names a slice the queue has no row for while a native dispatch state still names it (the queue file was restored or replaced
 * after the dispatch started): a cancel cannot release that reservation, so the refusal names the repair that can. */
export function orphanReservationRepair(sliceId) {
  return `a native dispatch state still names slice ${sliceId} although the queue has no row for it (the queue file was restored or replaced after the dispatch started), so a plain cancel has nothing to change. If its Goldfish no longer runs: node ${SLICE_QUEUE_SCRIPT} cancel ${sliceId} --started --reason "<why>" ${cancelClassArg()} (${cancelClassTeaching()}). With --started you assert that no Goldfish runs for it; the missing queue row is then re-created as cancelled from the dispatch state, its reservation stops blocking and its write scope is no longer protected`;
}

// D75: every cancel names why the slice ends. The argument and the one-line teaching of each class are shared by all cancel repairs.
// Lazy on purpose: slice-queue.mjs and this module import each other, so the vocabulary is read at call time, never at load time.
export const cancelClassArg = () => `--class <${CANCEL_CLASSES.join('|')}>`;

export const cancelClassTeaching = () => `Pick the class that says why it ends: ${CANCEL_CLASSES.map(name => `${name} = ${CANCEL_CLASS_HELP[name]}`).join('; ')}`;

export const NATIVE_GOLDFISH_HOST_STATE_SCHEMA = "pipeline.native-goldfish-host-state.v1";

export const NATIVE_GOLDFISH_ITEM_HOST_STATE_SCHEMA = "pipeline.native-goldfish-host-state.v2";

export const NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA="pipeline.native-goldfish-host-state.v3";

export const nativeStateSchema = value => [NATIVE_GOLDFISH_HOST_STATE_SCHEMA, NATIVE_GOLDFISH_ITEM_HOST_STATE_SCHEMA,NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA].includes(value);

export const NATIVE_GOLDFISH_CODEX_START_BINDING_TTL_MS = 120_000;

// G20-63: a Codex dispatch prepared by scripts/codex-native-dispatch-prepare.mjs (its tool_use_id is the prepared-dispatch token) waits for
// the Elephant to re-emit the whole briefing in spawn_agent, which takes a model turn, not a hook round trip: its bind window is longer.
// The state of a hook-admitted PreToolUse keeps the window above.
export const NATIVE_GOLDFISH_CODEX_PREPARED_START_BINDING_TTL_MS = 300_000;

const PREPARED_CODEX_TOKEN = /^prepared-codex-[a-f0-9]{64}$/u;

export const codexBindWindowMs = (toolUseId) => (PREPARED_CODEX_TOKEN.test(toolUseId ?? "") ? NATIVE_GOLDFISH_CODEX_PREPARED_START_BINDING_TTL_MS : NATIVE_GOLDFISH_CODEX_START_BINDING_TTL_MS);

const RUNNERS = new Set(["claude", "codex"]);

export const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export const SHA = /^[a-f0-9]{64}$/u;

export const OID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;

const MAX_BYTES = 128 * 1024;

const SUBDIRS = ["agent-pipeline", "run", "native-goldfish-host-commit"];

export function fail(code) { return { ok: false, code }; }

// PF-85 1a: a package may name the stopped slice it continues. Only a slice cancelled for a budget stop or a
// wrong premise can be continued; anything else is refused before the queue is written.
export function continuationPredecessorRefusal(continuationOf, sliceId, slices) {
  const predecessor = continuationOf === sliceId ? undefined : (slices ?? []).find(row => row.id === continuationOf);
  const cancelClass = predecessor?.cancelClass ?? predecessor?.cancelled?.class;
  if (predecessor && predecessor.state === 'cancelled' && (cancelClass === 'budget' || cancelClass === 'wrong-premise')) return null;
  const reason = continuationOf === sliceId ? `${continuationOf} cannot continue itself`
    : !predecessor ? `${continuationOf} is absent from the slice queue`
    : predecessor.state !== 'cancelled' ? `${continuationOf} is still ${predecessor.state}, not cancelled`
    : `${continuationOf} was cancelled with class ${cancelClass}, not budget or wrong-premise`;
  return { status: 'refused', code: 'NGHS-ITEM-CONTINUATION-PREDECESSOR-INVALID', reason: `${reason}; the queue was not written`,
    repair: `cancel the predecessor first: node ${SLICE_QUEUE_SCRIPT} cancel <slice id> --class budget (or --class wrong-premise), then regenerate the binding naming it as continuationOf` };
}

export function heldDependencyReason(held, slices) {
  const why = id => {
    const row = slices.find(entry => entry.id === id);
    if (!row) return `${id} (not in the queue)`;
    if (row.state === "cancelled") return `${id} (cancelled; a dependency on a cancelled slice keeps holding)`;
    if (row.tier === "critic") return `${id} (critic slice)`;
    if (!/^[0-9a-f]{40}$/u.test(row.delivery?.baseCommit ?? "")) return `${id} (no delivery base; not deliverable by commit evidence)`;
    if (row.state !== "ready") return `${id} (state ${row.state})`;
    return `${id} (no "Dispatch: ${id} (goldfish)" commit after its base touches its write scope)`;
  };
  return `held on ${held.slice(0, 3).map(why).join("; ")}${held.length > 3 ? `; and ${held.length - 3} more` : ""}`;
}

// PF-42: a refusal names the exact line shape the briefing needs, so the caller does not have to guess it.
export function itemNotReadyReason(named, item) {
  if (named.sliceId === null) return "the briefing names no single slice: field 6 (dispatch metadata) needs exactly one line `- Slice: <slice id>` and one line `- Write scope: <path>, <path>` matching the queue row";
  if (!item) return `slice ${named.sliceId} is not in the governed queue; name an existing queue row in the \`- Slice: <slice id>\` line`;
  return `slice ${item.id} is in state ${item.state}, not ready`;
}

export function digest(value) { return createHash("sha256").update(value).digest("hex"); }

export function exact(value, keys) { return value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).sort().join(",") === [...keys].sort().join(","); }

export function safeRunner(value) { return RUNNERS.has(value); }

export function safeCorrelation(value) { return typeof value === "string" && value.length > 0 && value.length <= 512; }

export function key(kind, runner, value) { return `${kind}-${runner}-${digest(value)}.json`; }

function privateDirectory(commonDir, create, subdirs = SUBDIRS) {
  if (typeof commonDir !== "string" || !isAbsolute(commonDir)) throw new Error("NGHS-ROOT");
  let path = resolve(commonDir);
  const root = lstatSync(path);
  if (!root.isDirectory() || root.isSymbolicLink() || realpathSync(path) !== path) throw new Error("NGHS-ROOT");
  for (const component of subdirs) {
    path = join(path, component);
    if (create) {
      try { mkdirSync(path, { mode: 0o700 }); }
      catch (error) { if (error?.code !== "EEXIST") throw error; }
    }
    const entry = lstatSync(path);
    if (!entry.isDirectory() || entry.isSymbolicLink() || realpathSync(path) !== path) throw new Error("NGHS-DIRECTORY");
  }
  return path;
}

export function writeExclusive(commonDir, name, value, subdirs = SUBDIRS) {
  const path = privateDirectory(commonDir, true, subdirs);
  const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
  if (bytes.length > MAX_BYTES) throw new Error("NGHS-SIZE");
  const temp = `.${name}.${randomBytes(16).toString("hex")}.tmp`;
  let tempFd; let targetFd;
  try {
    tempFd = openSync(join(path, temp), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
      | (constants.O_NOFOLLOW ?? 0), 0o600);
    let offset = 0;
    while (offset < bytes.length) {
      const written = writeSync(tempFd, bytes, offset, bytes.length - offset, offset);
      if (!Number.isSafeInteger(written) || written <= 0) throw new Error("NGHS-WRITE");
      offset += written;
    }
    fsyncSync(tempFd);
    const source = fstatSync(tempFd);
    linkSync(join(path, temp), join(path, name));
    // The final file keeps a second directory entry only for this instant: a parallel reader's private-ownership check (nlink 1) must not see the temporary during the readback.
    unlinkSync(join(path, temp));
    targetFd = openSync(join(path, name), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const published = fstatSync(targetFd);
    if (source.dev !== published.dev || source.ino !== published.ino || published.size !== bytes.length) throw new Error("NGHS-PUBLISH");
    const readback = readFileSync(targetFd);
    const after = fstatSync(targetFd);
    const target = lstatSync(join(path, name));
    if (after.dev !== published.dev || after.ino !== published.ino || after.size !== published.size
      || after.mtimeMs !== published.mtimeMs || target.isSymbolicLink()
      || target.dev !== published.dev || target.ino !== published.ino || !readback.equals(bytes)) throw new Error("NGHS-READBACK");
    return { ok: true, code: "NGHS-STORED", sha256: digest(bytes), path: join(...subdirs, name) };
  } finally {
    if (tempFd !== undefined) closeSync(tempFd);
    if (targetFd !== undefined) closeSync(targetFd);
    try { unlinkSync(join(path, temp)); } catch {}
  }
}

export function readPrivate(commonDir, name, subdirs = SUBDIRS) {
  const path = privateDirectory(commonDir, false, subdirs);
  const target = join(path, name);
  const before = lstatSync(target);
  if (!before.isFile() || before.isSymbolicLink() || before.size < 1 || before.size > MAX_BYTES) throw new Error("NGHS-TARGET");
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) throw new Error("NGHS-RACE");
    const bytes = readFileSync(fd);
    const after = fstatSync(fd);
    if (after.dev !== opened.dev || after.ino !== opened.ino || after.size !== opened.size
      || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs || bytes.length !== opened.size) throw new Error("NGHS-RACE");
    const value = parseStrictJson(bytes);
    return { value, bytes, sha256: digest(bytes) };
  } finally { closeSync(fd); }
}

export function git(root, args) {
  const run = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8", shell: false, timeout: 10_000, maxBuffer: 1024 * 1024,
    env: agyHostGitEnvironment(),
  });
  return run.error || run.status !== 0 ? null : run.stdout.trim();
}

/** C71 O: whether the advance of HEAD since `from` (a dispatch's candidate commit) touches one of `paths` (its scope). The same reading as `headAdvance.touchesScope` of
 * scripts/goldfish-host-commit-recover.mjs (the changed names of `from..HEAD` against the scope entries by `scopesTouch`; a lib never imports a script). Any answer git cannot
 * give, a `from` that is not an ancestor of HEAD and a malformed `from` read as "touches": the safe direction, the caller refuses as before. */
export function headAdvanceTouchesScope({ root, from, paths }) {
  const head = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(from ?? "") || !head) return true;
  if (head === from) return false;
  if (git(root, ["merge-base", "--is-ancestor", from, head]) === null) return true;
  const names = git(root, ["diff", "--name-only", "-z", from, head]);
  return names === null || names.split("\0").filter(Boolean).some((file) => paths.some((entry) => scopesTouch(entry, file)));
}

export function toolFields(runner, input) {
  const tool = input?.tool_input ?? {};
  if (runner === "claude") {
    if (!["Agent", "Task"].includes(input?.tool_name)) return null;
    const role = tool.subagent_type ?? tool.subagentType ?? "";
    const prompt = tool.prompt;
    return { correlation: input.tool_use_id, sessionId: input.session_id, role, prompt,
      runInBackground: tool.run_in_background };
  }
  if (input?.tool_name !== "spawn_agent") return null;
  const role = tool.agent_type ?? tool.agentType ?? "default";
  const prompt = tool.message ?? tool.prompt;
  return { correlation: input.tool_use_id, sessionId: input.session_id, role, prompt };
}

/** Capture a closed pre-launch binding; unmarked dispatches are intentionally untouched. */
export const NATIVE_GOLDFISH_SUBAGENT_STOP_COMPLETION_ROUTE = "subagent-stop";

// The rollback of a refused admission enters the registry boundary like any other writer, which on a slow host is a whole registry cycle. The
// preparation therefore stops EARLIER than the hook's budget, and the rollback runs under the full budget as a second, later deadline. A
// measured Windows run (2026-11-05) let the preparation overrun, cleared the deadline in the `finally` above and then ran the rollback
// without any: a full cycle of about a hundred native process starts, and the host ended the hook before it could print the refusal.
const ROLLBACK_RESERVE_MS = 50_000;

/** The preparation window (the budget less the rollback reserve) and the rollback window (the whole budget), both from the same start. */
export function admissionDeadlineWindows({ startMs, budgetMs } = {}) {
  const reserve = Number.isFinite(budgetMs) && budgetMs > 2 * ROLLBACK_RESERVE_MS ? ROLLBACK_RESERVE_MS : 0;
  return { preparation: { startMs, budgetMs: budgetMs - reserve }, rollback: { startMs, budgetMs } };
}

export const QUEUE_ROW_RETAINED_NOTICE = "the queue row it wrote could not be restored and stays; cancel the slice (slice-queue.mjs cancel), or run the routine heal, to release it";

/** Restores every queue row a refused admission wrote, newest first, under the rollback window; returns how many rows stay unrestored. */
export function restoreWrittenQueueRows(written, windows, rollbackFn) {
  if (written.length === 0) return 0;
  let retained = 0;
  try {
    if (windows) setAdmissionDeadline(windows.rollback);
    for (const row of written.reverse()) {
      const outcome = rollbackFn(row, windows?.rollback ?? null);
      // C19J-W242: every outcome that leaves the row behind is counted and named, not only the one that ran out of time (a lock that stayed held for the
      // whole window, a row somebody changed since, a queue that no longer validates without it).
      if (outcome?.status === "refused" || outcome?.code === "SQ-ROLLBACK-CHANGED" || outcome?.code === "SQ-ROLLBACK-INVALID") retained += 1;
    }
  } finally { if (windows) clearAdmissionDeadline(); }
  return retained;
}

// Preparation-failure sidecar (PF-26B). A marked dispatch whose preparation failed but which still continued leaves NO
// pending state, so its PostToolUse could only say "no pending state". The guard records the typed preparation code here,
// keyed by runner, session and tool_use_id, in a directory SIBLING to native-goldfish-host-commit (so the authority
// inventory of that directory never sees it); the PostToolUse hook names the code. Best effort and diagnostic only: it
// confers no authority, a failed write never changes the dispatch outcome, and the first record for a launch wins.
export const NATIVE_GOLDFISH_PREPARE_FAILURE_SCHEMA = "pipeline.native-goldfish-host-prepare-failure.v1";

const PREPARE_FAILURE_SUBDIRS = ["agent-pipeline", "run", "native-goldfish-host-prepare-failure"];

const PREPARE_FAILURE_CODE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u;

export function recordNativeGoldfishPrepareFailure({ root, runner, input, code } = {}, dependencies = {}) {
  try {
    if (!safeRunner(runner) || typeof code !== "string" || !PREPARE_FAILURE_CODE.test(code)) return fail("NGHS-PREPARE-FAILURE-INPUT");
    const fields = toolFields(runner, input);
    if (!fields || !safeCorrelation(fields.correlation) || !ID.test(fields.sessionId ?? "")) return fail("NGHS-PREPARE-FAILURE-INPUT");
    const physicalRoot = realpathSync(resolve(root ?? input.cwd ?? process.cwd()));
    const commonDir = (dependencies.resolveCommonDir ?? resolveGitCommonDir)(physicalRoot);
    if (typeof commonDir !== "string") return fail("NGHS-COMMON-DIR");
    return writeExclusive(commonDir, key("prepare-failure", runner, `${fields.sessionId}\0${fields.correlation}`), {
      schema: NATIVE_GOLDFISH_PREPARE_FAILURE_SCHEMA, runner, sessionId: fields.sessionId, toolUseId: fields.correlation, code,
    }, PREPARE_FAILURE_SUBDIRS);
  } catch { return fail("NGHS-PREPARE-FAILURE-WRITE"); }
}

/** The recorded preparation code of one launch, or null when none was recorded or the record is not exactly this launch's. */
export function readNativeGoldfishPrepareFailure({ commonDir, runner, sessionId, correlationId } = {}) {
  try {
    if (!safeRunner(runner) || !ID.test(sessionId ?? "") || !safeCorrelation(correlationId)) return null;
    const { value } = readPrivate(commonDir, key("prepare-failure", runner, `${sessionId}\0${correlationId}`), PREPARE_FAILURE_SUBDIRS);
    return exact(value, ["schema", "runner", "sessionId", "toolUseId", "code"]) && value.schema === NATIVE_GOLDFISH_PREPARE_FAILURE_SCHEMA
      && value.runner === runner && value.sessionId === sessionId && value.toolUseId === correlationId
      && typeof value.code === "string" && PREPARE_FAILURE_CODE.test(value.code) ? value.code : null;
  } catch { return null; }
}

/** The pending files a started Codex agent of this session has already claimed (their write-once agent associations). */
function claimedCodexPendingFiles(commonDir, dir, sessionId) {
  const claimed = new Set();
  for (const filename of readdirSync(dir)) {
    if (!filename.startsWith("agent-codex-") || !filename.endsWith(".json")) continue;
    try {
      const { value } = readPrivate(commonDir, filename);
      if (exact(value, ["schema", "runner", "sessionId", "agentId", "pendingFile", "pendingSha256", "agentType", "createdAtMs"])
        && value.schema === "pipeline.native-goldfish-host-agent-binding.v1"
        && value.runner === "codex" && value.sessionId === sessionId
        && ID.test(value.agentId ?? "") && SHA.test(value.pendingSha256 ?? "")
        && typeof value.pendingFile === "string" && value.pendingFile.startsWith("pending-codex-")
        && value.pendingFile.endsWith(".json")) claimed.add(value.pendingFile);
    } catch { /* unreadable private association cannot claim a pending dispatch */ }
  }
  return claimed;
}

/**
 * G20-63: the pending Codex state of this session and dispatch that no started agent has claimed yet, or null-like `{ok:false}`.
 * `binding` (optional) must equal the stored binding byte for byte, so a changed briefing of the same dispatch id is not "the same".
 * Used by the Codex prepare command's readback and by the idempotent preparation below; it only reads private files.
 * C66 WP-6 (the serial launch handshake): with `exceptDispatchId` instead of `dispatchId` it answers the other question, "does ANOTHER dispatch of this
 * session still wait for its child?": the newest unclaimed state of a different dispatch whose bind window (`nowEpochMs`, default now) has not passed.
 * The bind rule itself is untouched: it still refuses two unclaimed states of one session and type as ambiguous.
 */
export function findUnclaimedCodexPending({ commonDir, sessionId, dispatchId, binding, exceptDispatchId, nowEpochMs } = {}) {
  try {
    const others = exceptDispatchId !== undefined;
    if (!ID.test(sessionId ?? "") || (others ? dispatchId !== undefined || !ID.test(exceptDispatchId ?? "") : !ID.test(dispatchId ?? ""))) return fail("NGHS-CODEX-PENDING-INPUT");
    const now = Number.isSafeInteger(nowEpochMs) ? nowEpochMs : Date.now();
    const dir = privateDirectory(commonDir, false);
    const claimed = claimedCodexPendingFiles(commonDir, dir, sessionId);
    const found = [];
    for (const filename of readdirSync(dir)) {
      if (!filename.startsWith("pending-codex-") || !filename.endsWith(".json") || claimed.has(filename)) continue;
      try {
        const { value, sha256 } = readPrivate(commonDir, filename);
        if (nativeStateSchema(value.schema) && value.runner === "codex" && value.sessionId === sessionId && value.agentId === null
          && (others ? ID.test(value.binding?.dispatchId ?? "") && value.binding.dispatchId !== exceptDispatchId : value.binding?.dispatchId === dispatchId)
          && Number.isSafeInteger(value.createdAtMs) && (!others || now - value.createdAtMs <= codexBindWindowMs(value.toolUseId))
          && (binding === undefined || JSON.stringify(value.binding) === JSON.stringify(binding))) {
          found.push({ ok: true, code: "NGHS-CODEX-PENDING-FOUND", filename, sha256, createdAtMs: value.createdAtMs, toolUseId: value.toolUseId, dispatchId: value.binding.dispatchId });
        }
      } catch { /* corrupt private evidence is never a match */ }
    }
    // The newest wins: an older unclaimed state of the same dispatch (its bind window passed) is never the one a start can bind.
    return found.sort((a, b) => b.createdAtMs - a.createdAtMs)[0] ?? fail("NGHS-CODEX-PENDING-ABSENT");
  } catch { return fail("NGHS-CODEX-PENDING-ABSENT"); }
}

/** Codex's SubagentStart lacks tool_use_id: permit only one exact waiting native dispatch. */
export function bindNativeCodexStart({ commonDir, input, nowEpochMs = Date.now(), publish = publishNativeCodexAuthorityAssociation, lockWait = null } = {}) {
  if (!ID.test(input?.session_id ?? "") || !ID.test(input?.agent_id ?? "")
    || input?.hook_event_name !== "SubagentStart" || !Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) return fail("NGHS-CODEX-START-INPUT");
  // G20-63: no private directory yet means no dispatch was ever prepared in this repository: that is "unbound", not a hook exception.
  let dir;
  try { dir = privateDirectory(commonDir, false); } catch { return fail("NGHS-CODEX-START-UNBOUND"); }
  const observedAgentType = typeof input.agent_type === "string" ? input.agent_type : "";
  const expectedRole = observedAgentType.replace(/^pipeline-core:/u, "");
  const expectedModel = typeof input.model === "string" ? input.model : "";
  const claimedPendingFiles = claimedCodexPendingFiles(commonDir, dir, input.session_id);
  const candidates = [];
  // C71c (Codex WSL greenfield): a prepared dispatch that did not bind said nothing about WHICH field differed, so the field run could not tell a missing
  // hook from a mismatch. Each unclaimed waiting dispatch now names the fields that kept it from binding (never a session id; agent type and model only
  // when they are short identifiers); the binding rule itself is unchanged.
  const nearMisses = [];
  const shown = (value) => (typeof value === "string" && ID.test(value) && value.length <= 64 ? value : typeof value === "string" ? "<unprintable>" : "<absent>");
  for (const filename of readdirSync(dir)) {
    if (!filename.startsWith("pending-codex-") || !filename.endsWith(".json")) continue;
    if (claimedPendingFiles.has(filename)) continue;
    try {
      const { value } = readPrivate(commonDir, filename);
      if (!nativeStateSchema(value.schema) || value.runner !== "codex" || value.agentId !== null) continue;
      const expectedType = value.binding?.adapterVersion === 2 ? value.binding.nativeAgentType : value.binding?.agentType;
      const observedType = value.binding?.adapterVersion === 2 ? observedAgentType : expectedRole;
      const ageMs = Number.isSafeInteger(value.createdAtMs) ? nowEpochMs - value.createdAtMs : null;
      const windowMs = codexBindWindowMs(value.toolUseId);
      const mismatches = [
        ...(value.sessionId === input.session_id ? [] : ["session: the worker started under another parent session than the one that prepared the dispatch"]),
        ...(expectedType === observedType ? [] : [`agent type: prepared ${shown(expectedType)}, the start reported ${shown(observedType)}`]),
        ...(value.binding?.model === expectedModel ? [] : [`model: prepared ${shown(value.binding?.model)}, the start reported ${shown(expectedModel)}`]),
        ...(ageMs !== null && ageMs >= 0 && ageMs <= windowMs ? [] : [`time window: the start came ${ageMs === null ? "at an unknown time" : `${Math.round(ageMs / 1000)} s`} after the prepare, the window is ${Math.round(windowMs / 1000)} s`]),
      ];
      if (mismatches.length === 0) candidates.push({ filename, value });
      else if (nearMisses.length < 3) nearMisses.push({ dispatchId: shown(value.binding?.dispatchId), mismatches });
    } catch { /* corrupt private evidence is never a match */ }
  }
  if (candidates.length === 0) return { ...fail("NGHS-CODEX-START-UNBOUND"), ...(nearMisses.length > 0 ? { nearMisses } : {}) };
  if (candidates.length > 1) {
    // C92-E1 (TabletApp_codex P0 #1): when every waiting candidate was explicitly queued for a disjoint-scope
    // Codex parallel wave (`prepared-codex-wave-<seq>-<hex>`), claim deterministically in FIFO queue order.
    // Non-wave or overlapping-scope ambiguity stays strictly refused as NGHS-CODEX-START-AMBIGUOUS.
    const waveSeq = (entry) => /^prepared-codex-wave-([0-9]{2,4})-/u.exec(entry.value.toolUseId ?? "");
    const allWave = candidates.every((entry) => waveSeq(entry) !== null);
    const disjoint = allWave && candidates.every((a, i) => candidates.slice(i + 1).every((b) =>
      Array.isArray(a.value.binding?.allowedPaths) && Array.isArray(b.value.binding?.allowedPaths)
      && a.value.binding.allowedPaths.length > 0 && b.value.binding.allowedPaths.length > 0
      && !scopesOverlap(a.value.binding.allowedPaths, b.value.binding.allowedPaths)));
    if (!disjoint) return fail("NGHS-CODEX-START-AMBIGUOUS");
    candidates.sort((a, b) => Number(waveSeq(a)[1]) - Number(waveSeq(b)[1]) || a.value.createdAtMs - b.value.createdAtMs);
  }
  return publishCodexAssociation({ commonDir, input, pending: candidates[0], observedAgentType, nowEpochMs, publish, lockWait });
}

// C75 M1 (R-17): the write-once agent association. The publish enters the registry boundary, which a sibling's start or stop may hold for a whole cycle (the Claude stop's read
// and the launch publish already wait for it); a lock refusal raised before the boundary opened is waited for within the per-wait budget, any other fault is the one typed code.
function publishCodexAssociation({ commonDir, input, pending, observedAgentType, nowEpochMs, publish, lockWait }) {
  const association = { schema: "pipeline.native-goldfish-host-agent-binding.v1", runner: "codex",
    sessionId: input.session_id, agentId: input.agent_id,
    pendingFile: pending.filename, pendingSha256: digest(Buffer.from(`${JSON.stringify(pending.value, null, 2)}\n`, "utf8")),
    agentType: pending.value.binding?.adapterVersion === 2 ? observedAgentType : observedAgentType.replace(/^pipeline-core:/u, ""), createdAtMs: nowEpochMs };
  try {
    return retryWhileSessionAuthorityLockHeld((entered) => publish(commonDir, key("agent", "codex", `${input.session_id}\0${input.agent_id}`), association, entered),
      { budgetMs: nativeStopWaitBudgetMs(), ...(lockWait ?? {}), retryBindingChange: true });
  } catch { return fail("NGHS-CODEX-ASSOCIATION-WRITE"); }
}

/** C75 M1 (R-17): the resume of a Codex stop whose child has no agent association (its start met a lock past the budget, or never ran). It is the start rule minus the bind window
 * (the stop comes after it), plus the child's own return contract: the stop must carry an agent type and a model, equal to the prepared binding; `dispatchId` and `candidateCommit`
 * are the two the child's contract names and must be the binding's; the pending state must be the unclaimed state of THIS session and dispatch. Anything the stop does not carry
 * is NOT assumed: the bind does not happen and the typed refusal stands. The association it writes records only what the stop observed. */
export function bindNativeCodexLate({ commonDir, input, dispatchId, candidateCommit, nowEpochMs = Date.now(), publish = publishNativeCodexAuthorityAssociation, lockWait = null } = {}) {
  if (input?.hook_event_name !== "SubagentStop" || !ID.test(input?.session_id ?? "") || !ID.test(input?.agent_id ?? "") || !ID.test(dispatchId ?? "") || !OID.test(candidateCommit ?? "")) return fail("NGHS-CODEX-LATE-INPUT");
  if (typeof input.agent_type !== "string" || input.agent_type === "" || typeof input.model !== "string" || input.model === "") return fail("NGHS-CODEX-LATE-FACTS");
  const found = findUnclaimedCodexPending({ commonDir, sessionId: input.session_id, dispatchId });
  if (!found.ok) return fail("NGHS-CODEX-LATE-NONE");
  let pending;
  try { pending = { filename: found.filename, value: readPrivate(commonDir, found.filename).value }; } catch { return fail("NGHS-CODEX-LATE-NONE"); }
  const second = pending.value.binding?.adapterVersion === 2;
  const expectedType = second ? pending.value.binding.nativeAgentType : pending.value.binding?.agentType;
  if (expectedType !== (second ? input.agent_type : input.agent_type.replace(/^pipeline-core:/u, "")) || pending.value.binding?.model !== input.model
    || pending.value.binding?.candidateCommit !== candidateCommit) return fail("NGHS-CODEX-LATE-MISMATCH");
  return publishCodexAssociation({ commonDir, input, pending, observedAgentType: input.agent_type, nowEpochMs, publish, lockWait });
}

/** Read the pending Claude or Codex dispatch selected by the exact stop event. */
// A stop reads its pending state through the registry, whose lock a sibling hook of the same dispatch (the launching hook, a guard, another stop)
// may still hold: one lock cycle takes 60 to 100 s on Windows. Answering "the pending state is missing" at the first held lock (live on Windows
// with 19f: NGHF-PENDING-UNAVAILABLE, reason registry-lock-held) lost a Goldfish's delivery although the pending state existed. The read waits for
// the lock, bounded well inside the stop hook budget; only a lock still held after that is reported, with the same reason as before.
//
// C66 TM2 (toil T34c): the time a stop has is the timeout its hook declares, read from the hook registration itself (hooks.json / codex-hooks.json), never copied
// into a second number. Defined here (this module has no dependency on the finalizer) and re-exported by it. HOST_STOP_RESERVE_MS is kept back at the end for the
// stop's own failure record and message. The per-wait bound is a share of the declared timeout (30 %: 90 s of 300 s, the bound the stop has always used per wait);
// the ceiling all the waits of one stop share is what is left of the timeout after the reserve. A stop without a usable declaration has no ceiling and keeps the
// per-wait bound of the registered SubagentStop hook; only when that registration cannot be read either, one wait is as short as retryWhileSessionAuthorityLockHeld's default.
export const HOST_STOP_RESERVE_MS = 60_000;
const STOP_LOCK_WAIT_PERCENT = 30;
const UNDECLARED_STOP_LOCK_WAIT_MS = 10_000;
const HOOK_FILE_OF_RUNNER = Object.freeze({ claude: "hooks.json", codex: "codex-hooks.json" });

/** The timeout in ms the native host hook is registered with for `event` under `runner`, or null when it declares none or cannot be read. */
export function declaredStopTimeoutMs(runner, event, { hooksDirectory = new URL("../hooks/", import.meta.url) } = {}) {
  const file = HOOK_FILE_OF_RUNNER[runner];
  if (!file || typeof event !== "string") return null;
  try {
    const config = JSON.parse(readFileSync(new URL(file, hooksDirectory), "utf8"));
    const seconds = (Array.isArray(config?.hooks?.[event]) ? config.hooks[event] : []).flatMap((group) => (Array.isArray(group?.hooks) ? group.hooks : []))
      .filter((hook) => String(hook?.command).includes("native-goldfish-host.mjs")).map((hook) => hook.timeout).filter((value) => Number.isSafeInteger(value) && value > 0);
    return seconds.length > 0 ? Math.min(...seconds) * 1000 : null;
  } catch { return null; }
}

const usableStopTimeout = (timeoutMs) => Number.isSafeInteger(timeoutMs) && timeoutMs > HOST_STOP_RESERVE_MS;
/** The ceiling the waits of one stop share (declared timeout minus the reserve), or null without a usable declaration. */
export const nativeStopCeilingMs = (timeoutMs) => (usableStopTimeout(timeoutMs) ? timeoutMs - HOST_STOP_RESERVE_MS : null);
const shareOfStopTimeout = (timeoutMs) => (usableStopTimeout(timeoutMs) ? Math.floor(timeoutMs * STOP_LOCK_WAIT_PERCENT / 100) : null);
const REGISTERED_STOP_TIMEOUT_MS = declaredStopTimeoutMs("claude", "SubagentStop");
export const NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS = shareOfStopTimeout(REGISTERED_STOP_TIMEOUT_MS) ?? UNDECLARED_STOP_LOCK_WAIT_MS;
/** The bound of one lock wait of a stop with this declared timeout; a stop without a usable one keeps the bound of the registered SubagentStop hook. */
export const nativeStopLockWaitMs = (timeoutMs) => shareOfStopTimeout(timeoutMs) ?? NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS;

/**
 * E5 (19g Windows measurement): the registry lock a stop met, as bounded facts that carry no path. `error.lock` (set by the registry's own
 * lock refusal: owner status, pid, acquiredAt, age) is preferred; a lock refusal without it (the closure walk outside a boundary) is observed
 * read-only through `inspectSessionAuthorityLock` when a root is known. `waitedMs` is the caller's own measure of the whole wait.
 * Any other error is not a lock and answers null. Diagnostic only; it never changes an admission.
 */
export function sessionAuthorityLockFacts(error, { waitedMs = null, root = null } = {}) {
  const held = error?.code === "SDC-LOCK-HELD" || (error?.code === "SDC-AUTHORITY-UNAVAILABLE" && error?.reason === "state-push-owner-unavailable");
  if (!held) return null;
  let observed = error.lock !== null && typeof error.lock === "object" ? error.lock : null;
  if (!observed && typeof root === "string") {
    try { const seen = inspectSessionAuthorityLock({ repository: inspectSignedDescriptorCustodyRepository(root) }); if (seen.status === "held") observed = seen; }
    catch { /* the holder stays unnamed */ }
  }
  const whole = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  const slug = (value) => (typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/u.test(value) ? value : null);
  const at = typeof observed?.acquiredAt === "string" && Number.isFinite(Date.parse(observed.acquiredAt)) && observed.acquiredAt.length <= 40 ? observed.acquiredAt : null;
  return { errorCode: slug(error.code), reason: slug(error.reason), waitedMs: whole(waitedMs), holderPid: whole(observed?.pid), acquiredAt: at,
    owner: ["live", "dead", "unknown"].includes(observed?.owner) ? observed.owner : null, ageSeconds: whole(observed?.ageSeconds) };
}

export const nativeGoldfishHostStateInternals = Object.freeze({ key, privateDirectory, readPrivate, writeExclusive, toolFields, git, headAdvanceTouchesScope });

// AUTH-I06: tokens are local to this owning module; wire records cannot mint them.
export const nativeAuthorityPorts = new WeakMap(), nativeAuthorityOperations = new WeakMap(), nativeItemTerminals=new WeakMap();

const nativeAuthorityOwners = new Map();

export function nativeAuthorityOwner(repository) {
  const repo = nativeManagedRepository(repository), identity = nativeManagedDigest({primaryRoot:repo.primaryRoot,commonDir:repo.commonDir});
  let owner = nativeAuthorityOwners.get(identity);
  if (!owner) { owner = {repository:repo,operations:new Map(),assurance:'physical-readback'}; nativeAuthorityOwners.set(identity,owner); }
  owner.repository=repo;
  return owner;
}

/** The registry binding digest of one pending state: the retained owner record's, else derived from the pending state. One home, shared by the scan and the repair inspection (C30J-J4). */
export function nativePendingBindingSha256({repository,state,retainedOwner=null}){
  return retainedOwner?.bindingSha256??nativeManagedDigest({repository:{primaryRoot:repository.primaryRoot,commonDir:repository.commonDir},runner:state.runner,sessionId:state.sessionId,correlation:state.toolUseId,dispatchId:state.binding.dispatchId,candidate:state.binding.candidateCommit});
}

export function nativeAuthorityScan(owner) {
  // C73 G12a / C74 N1: a sibling stop's exclusive-create publication is visible to a scan for a moment (temp file, then a second link); readNativeManagedInventory reads again, bounded, before it refuses.
  const [read]=readNativeManagedInventory(owner.repository,'native-goldfish');
  const byName = new Map(read.entries.map(entry=>[entry.relativePath,entry]));
  const pending = read.entries.filter(entry=>entry.relativePath.startsWith('pending-'));
  for (const entry of pending) {
    const state=entry.value;
    if((state.schema===NATIVE_GOLDFISH_ITEM_HOST_STATE_SCHEMA||state.delivery)&&(!exact(state.delivery,['itemId','sliceId','queuePath','queueSha256','writeScope'])
      ||!ID.test(state.delivery.itemId??'')||!ID.test(state.delivery.sliceId??'')||!SHA.test(state.delivery.queueSha256??'')
      ||!Array.isArray(state.delivery.writeScope)||state.delivery.writeScope.some(scope=>!normalizeScope(scope).ok)))throw nativeManagedFault('native-item-delivery-shape');
    if (!safeRunner(state.runner)||!ID.test(state.sessionId??'')||!safeCorrelation(state.toolUseId)
      ||state.root!==owner.repository.primaryRoot||state.commonDir!==owner.repository.commonDir
      ||!state.binding||!OID.test(state.binding.candidateCommit??'')
      ||entry.relativePath!==key('pending',state.runner,`${state.sessionId}\0${state.toolUseId}`)) throw nativeManagedFault('native-authority-pending-binding');
    const isTerminal = byName.has(`authority-terminal-${entry.sourceFact.sha256}.json`);
    const isExpiredUnclaimedCodex = state.runner === 'codex' && state.agentId === null
      && !read.entries.some(e => e.relativePath.startsWith('agent-') && e.value?.pendingFile === entry.relativePath)
      && Number.isSafeInteger(state.createdAtMs) && Date.now() - state.createdAtMs > codexBindWindowMs(state.toolUseId);
    if(state.schema===NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA&&!isTerminal&&!isExpiredUnclaimedCodex)recheckConfiguredNativeRoute(state);
    let operation=owner.operations.get(entry.relativePath);
    const retainedOwner=byName.get(`authority-owner-${entry.sourceFact.sha256}.json`);
    if(retainedOwner&&(!exact(retainedOwner.value,['schema','pendingSha256','association','bindingSha256'])||retainedOwner.value.pendingSha256!==entry.sourceFact.sha256
      ||!SHA.test(retainedOwner.value.bindingSha256)))throw nativeManagedFault('native-authority-owner-binding');
    if (!operation) {
      const handle=Object.freeze({});
      operation={handle,name:entry.relativePath,association:retainedOwner?nativeManagedAssociation(retainedOwner.value.association):{state:'unbound',target:null},
        bindingSha256:nativePendingBindingSha256({repository:owner.repository,state,retainedOwner:retainedOwner?.value}),
        phase:'armed',pendingSha256:entry.sourceFact.sha256};
      nativeAuthorityOperations.set(handle,{owner,operation});owner.operations.set(entry.relativePath,operation);
    }
    if (operation.pendingSha256 && operation.pendingSha256!==entry.sourceFact.sha256) throw nativeManagedFault('native-authority-pending-drift');
  }
  // C19K-W245: every pending state owns its operation before any state is checked against another one. The receipt lineage below looks up the
  // sibling pending state a receipt names; created in file-name order inside one loop, that sibling's operation did not exist yet whenever its
  // name sorted after the receipt-bearing state, and a process with no operation from an earlier scan refused the whole registry as unowned.
  for (const entry of pending) {
    const state=entry.value,operation=owner.operations.get(entry.relativePath),retainedOwner=byName.get(`authority-owner-${entry.sourceFact.sha256}.json`);
    const scopes=nativeScopeAmendments(read,entry,operation);
    const terminal=byName.get(`authority-terminal-${entry.sourceFact.sha256}.json`);
    if(terminal){
      const value=terminal.value;
      if(value.noOp===true){
        if(!exact(value,['schema','pendingSha256','bindingSha256','recordSha256','noOp'])
          ||value.pendingSha256!==entry.sourceFact.sha256||value.bindingSha256!==operation.bindingSha256
          ||!SHA.test(value.recordSha256))throw nativeManagedFault('native-authority-terminal-binding');
      }else{
      if(!exact(value,['schema','pendingSha256','bindingSha256','terminalAssociationSha256','observationSha256','recordSha256'])
        ||value.pendingSha256!==entry.sourceFact.sha256||value.bindingSha256!==operation.bindingSha256
        ||![value.terminalAssociationSha256,value.observationSha256,value.recordSha256].every(v=>SHA.test(v)))throw nativeManagedFault('native-authority-terminal-binding');
      const receipt=read.entries.find(e=>e.relativePath.startsWith('observation-')&&e.sourceFact.sha256===value.observationSha256);
      if(!receipt||receipt.value.runner!==state.runner||receipt.value.dispatchId!==state.binding.dispatchId
        ||receipt.value.sessionId!==state.sessionId||receipt.value.toolUseId!==state.toolUseId
        ||receipt.value.candidateCommit!==state.binding.candidateCommit||receipt.value.recordSha256!==value.recordSha256)throw nativeManagedFault('native-authority-terminal-observation');
      if(receipt.value.schema==='pipeline.native-goldfish-host-observation.v3'){
        let parent=state.binding.candidateCommit;
        for(const proof of receipt.value.foreignCommits){
          const foreign=read.entries.find(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256===proof.pendingSha256),terminal=byName.get(`authority-terminal-${proof.pendingSha256}.json`),observed=read.entries.find(row=>row.sourceFact.sha256===proof.observationSha256);
          if(!foreign?.value.binding.itemDelivery||proof.pendingSha256===entry.sourceFact.sha256||!terminal||terminal.value.observationSha256!==proof.observationSha256||!observed||observed.value.commit!==proof.commit||observed.value.parent!==parent||git(owner.repository.primaryRoot,['rev-list','--parents','-n','1',proof.commit])!==`${proof.commit} ${parent}`||scopesOverlap(effectiveNativePendingState(read,foreign).binding.allowedPaths,state.binding.allowedPaths))throw nativeManagedFault('native-concurrent-receipt-lineage');
          parent=proof.commit;
        }
        if(parent!==receipt.value.parent)throw nativeManagedFault('native-concurrent-receipt-parent');
      }
      }
      operation.phase='terminal-observed';
    }
    if(retainedOwner&&(JSON.stringify(retainedOwner.value.association)!==JSON.stringify(operation.association)||retainedOwner.value.bindingSha256!==operation.bindingSha256))throw nativeManagedFault('native-authority-owner-drift');
    const check=byName.get(`authority-check-${entry.sourceFact.sha256}.json`);
    if(check&&(!terminal||!exact(check.value,['schema','pendingSha256','bindingSha256','evidence'])||check.value.pendingSha256!==entry.sourceFact.sha256
      ||check.value.bindingSha256!==operation.bindingSha256||check.value.evidence?.schema!=='pipeline.item-targeted-checks.v1'))throw nativeManagedFault('native-item-check-binding');
    const rechecks=read.entries.filter(row=>row.relativePath.startsWith(`authority-recheck-${entry.sourceFact.sha256}-`)).sort((a,b)=>a.value.revision-b.value.revision);
    let qualified=check;
    for(const [index,row] of rechecks.entries()) {
      const value=row.value,briefing=state.binding.itemDelivery;
      if(!qualified||!briefing||!exact(value,['schema','pendingSha256','bindingSha256','revision','previousCheckSha256','changedPaths','impactedCheckIds','evidence'])
        ||value.pendingSha256!==entry.sourceFact.sha256||value.bindingSha256!==operation.bindingSha256||value.revision!==index+1||value.revision>64
        ||value.previousCheckSha256!==qualified.sourceFact.sha256||!exact(value.evidence,['schema','candidate','contractSha256','files','results','verdict'])
        ||value.evidence.schema!=='pipeline.item-targeted-checks.v1'||value.evidence.contractSha256!==check.value.evidence.contractSha256)throw nativeManagedFault('native-item-recheck-binding');
      const changed=changedItemDependencies(qualified.value.evidence,value.evidence);
      const impacted=briefing.checks.filter(check=>check.dependencies.some(path=>changed.includes(path))).map(check=>check.id);
      if(!impacted.length||briefing.checks.some(check=>changed.includes(check.path))||nativeManagedDigest(changed)!==nativeManagedDigest(value.changedPaths)
        ||nativeManagedDigest(impacted)!==nativeManagedDigest(value.impactedCheckIds)||value.evidence.results.length!==briefing.checks.length)throw nativeManagedFault('native-item-recheck-impact');
      for(const [i,result] of value.evidence.results.entries()) {
        const checkContract=briefing.checks[i],previous=qualified.value.evidence.results.find(result=>result.id===checkContract.id);
        if(!previous||result.id!==checkContract.id||result.path!==checkContract.path)throw nativeManagedFault('native-item-recheck-result-binding');
        if(impacted.includes(result.id)) {
          if(result.reusedFromSha256!==null||nativeManagedDigest(result.executionCandidate)!==nativeManagedDigest(value.evidence.candidate))throw nativeManagedFault('native-item-recheck-execution-binding');
        } else {
          const expected={...previous,executionCandidate:previous.executionCandidate??qualified.value.evidence.candidate,reusedFromSha256:qualified.sourceFact.sha256};
          if(nativeManagedDigest(result)!==nativeManagedDigest(expected))throw nativeManagedFault('native-item-recheck-reuse-binding');
        }
      }
      if(value.evidence.verdict!==(value.evidence.results.every(result=>result.status===0&&!result.signal&&!result.error)?'passed':'failed'))throw nativeManagedFault('native-item-recheck-verdict');
      qualified=row;
    }
    const integrated=byName.get(`authority-integration-${entry.sourceFact.sha256}.json`);
    if(integrated&&(!check||!exact(integrated.value,['schema','pendingSha256','bindingSha256','kind','itemId','sliceId','mainCandidate','checkSha256','recordSha256','files'])
      ||integrated.value.pendingSha256!==entry.sourceFact.sha256||integrated.value.bindingSha256!==operation.bindingSha256||integrated.value.kind!=='integrated'
      ||integrated.value.itemId!==state.delivery?.itemId||integrated.value.sliceId!==state.delivery?.sliceId||integrated.value.checkSha256!==qualified.sourceFact.sha256
      ||integrated.value.recordSha256!==terminal?.value.recordSha256))throw nativeManagedFault('native-item-integration-binding');
    const checkpoints=read.entries.filter(row=>row.relativePath.startsWith(`authority-checkpoint-${entry.sourceFact.sha256}-`)).sort((a,b)=>a.value.revision-b.value.revision);
    for(const [index,row] of checkpoints.entries())if(!exact(row.value,['schema','pendingSha256','bindingSha256','revision','checkpoint'])
      ||row.value.pendingSha256!==entry.sourceFact.sha256||row.value.bindingSha256!==operation.bindingSha256||row.value.revision!==index+1
      ||!validItemCheckpoint(row.value.checkpoint))throw nativeManagedFault('native-item-checkpoint-binding');
    operation.sourceFacts=[entry.sourceFact,...scopes.map(row=>row.sourceFact),...(retainedOwner?[retainedOwner.sourceFact]:[]),...(terminal?[terminal.sourceFact]:[]),...(check?[check.sourceFact]:[]),...rechecks.map(row=>row.sourceFact),...(integrated?[integrated.sourceFact]:[]),...checkpoints.map(row=>row.sourceFact)];
  }
  for(const entry of read.entries.filter(e=>e.relativePath.startsWith('agent-'))){
    const association=entry.value,selected=byName.get(association.pendingFile);
    if(!selected||association.pendingSha256!==selected.sourceFact.sha256||association.runner!=='codex'
      ||association.sessionId!==selected.value.sessionId||!ID.test(association.agentId??''))throw nativeManagedFault('native-authority-agent-unresolved');
    owner.operations.get(association.pendingFile).sourceFacts.push(entry.sourceFact);
    if(owner.operations.get(association.pendingFile).phase!=='terminal-observed')owner.operations.get(association.pendingFile).phase='running';
  }
  // C30J-J4: an operation this process (or a sibling stop of it) scanned before the integration step retired its pending state is dropped only when the
  // retained aside proves that step retired it, read from the retained files; every other missing pending state keeps the fault.
  for(const operation of [...owner.operations.values()])if(operation.pendingSha256&&!byName.has(operation.name)){
    if(retainedIntegratedAside({repository:owner.repository,pendingSha256:operation.pendingSha256})!==null){owner.operations.delete(operation.name);continue;}
    throw nativeManagedFault('native-authority-missing-pending');
  }
  const pendingHashes=new Set(pending.map(entry=>entry.sourceFact.sha256));
  for(const entry of read.entries.filter(e=>e.relativePath.startsWith('authority-')))if(!pendingHashes.has(entry.value.pendingSha256))throw nativeManagedFault('native-authority-orphan-prefix');
  return read;
}

export function nativeScopeAmendments(read,entry,operation) {
  const rows=read.entries.filter(row=>row.relativePath.startsWith(`authority-scope-${entry.sourceFact.sha256}-`)).sort((a,b)=>a.value.revision-b.value.revision);
  let paths=entry.value.binding.allowedPaths,scope=entry.value.delivery?.writeScope,previous=entry.sourceFact.sha256;
  for(const [index,row] of rows.entries()) {
    const value=row.value,checks=entry.value.binding.itemDelivery?.checks;
    if(!checks||!exact(value,['schema','pendingSha256','bindingSha256','revision','previousScopeSha256','allowedPaths','writeScope','queuePreimageSha256','queuePostimageSha256'])
      ||value.pendingSha256!==entry.sourceFact.sha256||value.bindingSha256!==operation.bindingSha256||value.revision!==index+1||value.revision>64
      ||value.previousScopeSha256!==previous||![value.queuePreimageSha256,value.queuePostimageSha256].every(hash=>SHA.test(hash))
      ||!Array.isArray(value.allowedPaths)||!Array.isArray(value.writeScope)||value.allowedPaths.length>64||value.writeScope.length>64
      ||paths.some(path=>!value.allowedPaths.includes(path))||scope.some(path=>!value.writeScope.includes(path))
      ||value.allowedPaths.length!==new Set(value.allowedPaths).size||value.writeScope.length!==new Set(value.writeScope).size
      ||value.allowedPaths.some(path=>!normalizeScope(path).ok||!checks.some(check=>check.dependencies.includes(path)))
      ||value.writeScope.some(path=>!value.allowedPaths.includes(path))||value.allowedPaths.some(path=>!value.writeScope.includes(path)))throw nativeManagedFault('native-item-scope-amendment-binding');
    paths=value.allowedPaths;scope=value.writeScope;previous=row.sourceFact.sha256;
  }
  return rows;
}

export function effectiveNativePendingState(read,entry) {
  const operation=[...nativeAuthorityOwners.get(nativeManagedDigest({primaryRoot:entry.value.root,commonDir:entry.value.commonDir})).operations.values()].find(row=>row.pendingSha256===entry.sourceFact.sha256);
  if(!operation)throw nativeManagedFault('native-item-scope-operation-unowned');
  const latest=nativeScopeAmendments(read,entry,operation).at(-1);
  return latest?{...entry.value,binding:{...entry.value.binding,allowedPaths:latest.value.allowedPaths},delivery:{...entry.value.delivery,writeScope:latest.value.writeScope}}:entry.value;
}

// w237: the authentication of an item-delivery pending state has two halves. The registry half (owner, native inventory scan, the Source member join,
// the scope amendments) needs a registry token: the exclusive boundary or, for a read, the read scope. The queue half (the governed queue rows and the
// plan approval, plain files) needs none, is always read fresh, and runs on the registry half's answer.
export function nativePendingRegistryState(stored,repository,boundary) {
  const owner=nativeAuthorityOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository});
  const read=nativeAuthorityScan(owner),entry=read.entries.find(row=>row.sourceFact.sha256===stored.sha256&&row.relativePath.startsWith('pending-'));
  if(!entry)throw nativeManagedFault('native-item-scope-pending-unowned');
  const selected=[...owner.operations.values()].find(row=>row.pendingSha256===entry.sourceFact.sha256);
  inspectSourceOwnedNativeDispatchPendingRecord({boundary,producerPort:port,operationHandle:selected.handle});
  return effectiveNativePendingState(read,entry);
}

// w237 (O10): the stop-side registry read. withSessionAuthorityReadScope refuses a scan whose catalogue generation moved (SDC-AUTHORITY-CAS /
// read-generation-drift); that one refusal is repeated within the budget, any other error ends the attempt so the caller can fall back to the
// exclusive boundary (which also heals a catalogue the read scope must not migrate).
export function withStopReadScope({repository,generationOf=null,lockWait=null},callback) {
  const now=typeof lockWait?.now==='function'?lockWait.now:()=>Date.now(),sleep=typeof lockWait?.sleep==='function'?lockWait.sleep:ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
  const deadline=now()+(Number.isSafeInteger(lockWait?.budgetMs)?lockWait.budgetMs:nativeStopWaitBudgetMs());let delay=25;
  for(;;){
    try{return withSessionAuthorityReadScope({repository,generationOf},callback);}
    catch(error){
      const drift=error?.code==='SDC-AUTHORITY-CAS'&&error?.reason==='read-generation-drift';
      if(!drift||now()+delay>deadline)throw error;
      sleep(delay);delay=Math.min(delay*2,1000);
    }
  }
}

// w237: within ONE stop the registry half of an authentication is not repeated for the same pending bytes while the catalogue generation (the digest of
// the catalogue record reference, republished by every producer or member change, this process's own advance and release included) is unchanged.
// Armed only by the SubagentStop finalizer for the duration of one stop; outside it nothing is kept. The queue half is never reused.
let stopReadMemo=null;

// w237: the waits of one stop (the read, the terminal prepare, the commit, both completion writes) each used to get their own 90 s; with the reads no
// longer waiting there are more of them after the read phase. They now share one ceiling inside the SubagentStop hook budget, counted from the
// start of the stop, so a stop that cannot complete still has time to report the holder and write its stop-failure record before the host ends it.
// C66 TM2: the ceiling and the per-wait bound derive from the declared timeout (above); a stop may be handed its own (`timeoutMs`, null = none declared).
export const NATIVE_GOLDFISH_STOP_WAIT_CEILING_MS = nativeStopCeilingMs(REGISTERED_STOP_TIMEOUT_MS);

let stopWaitDeadlineMs=null,stopLockWaitMs=null;

/** The budget one wait of the stop may use: the per-wait `requested` budget, cut to what is left of the stop's ceiling. Outside a stop it is `requested`. */
export function nativeStopWaitBudgetMs(requested=stopLockWaitMs??NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS) {
  return stopWaitDeadlineMs===null?requested:Math.max(0,Math.min(requested,stopWaitDeadlineMs-Date.now()));
}

export function withNativeStopReadMemo(callback,{timeoutMs=REGISTERED_STOP_TIMEOUT_MS}={}) {
  if(stopReadMemo!==null)return callback();
  const ceiling=nativeStopCeilingMs(timeoutMs);
  stopReadMemo=new Map();stopWaitDeadlineMs=ceiling===null?null:Date.now()+ceiling;stopLockWaitMs=nativeStopLockWaitMs(timeoutMs);
  try{return callback();}finally{stopReadMemo=null;stopWaitDeadlineMs=null;stopLockWaitMs=null;}
}

/** C66 TM2: the typed refusal of a write that finds the hook's time spent. It is raised inside the registry boundary before anything is written, so the boundary releases the lock in its normal path. */
export function nativeStopTimeBudgetFault() {
  return Object.assign(new Error('NGHS-STOP-TIME-BUDGET: the stop hook has no time left for this write; the host commit exists, the recovery plan writes only the lost record'),{code:'NGHS-STOP-TIME-BUDGET',reason:'stop-time-budget-exhausted'});
}

/** The registry half under the read scope, or null when the read scope could not answer (the caller then takes the exclusive boundary). */
export function nativePendingStateUnderReadScope(stored,repository,{generationOf=null,lockWait=null}={}) {
  const memoKey=`${repository.commonDir}\0${stored.sha256}`,look=generationOf??(()=>readSessionAuthorityGeneration({repository}));
  try{
    const memo=stopReadMemo?.get(memoKey);
    if(memo&&look()===memo.generation)return structuredClone(memo.state);
    admissionProgress("pending-auth");
    const {result,generation}=withStopReadScope({repository,generationOf,lockWait},boundary=>nativePendingRegistryState(stored,repository,boundary));
    stopReadMemo?.set(memoKey,{generation,state:structuredClone(result)});
    return result;
  }catch{return null;}
}

export const nativeConcurrentAuthorities=new WeakMap();

/** C19L-W251: the refusals a sibling stop's own post-commit writes and release raise against this stop's terminal boundary. */
export const NATIVE_TERMINAL_SIBLING_RACES=Object.freeze(['domain-membership-race','domain-native-membership-race','native-authority-member-drift','reference-preimage-changed','native-managed-unknown-native-entry']);

function nativeAuthorityObserve(owner,handle){
  const entry=nativeAuthorityOperations.get(handle);
  if(!entry||entry.owner!==owner)throw nativeManagedFault('native-authority-operation-unowned');
  nativeAuthorityScan(owner);const operation=entry.operation;
  return {association:operation.association,kinds:['dispatch'],phase:operation.phase,bindingSha256:operation.bindingSha256,sourceFacts:operation.sourceFacts??[]};
}

export function createNativeGoldfishAuthorityProducerPort({repository}={}){
  const owner=nativeAuthorityOwner(repository);
  if(owner.port)return owner.port;
  const port=Object.freeze({
    readBaseline(){const read=nativeAuthorityScan(owner);return {memberships:[read.membership],legacyOperations:[...owner.operations.values()].filter(o=>o.phase!=='terminal-observed').map(o=>o.handle)};},
    observeOperation:handle=>nativeAuthorityObserve(owner,handle),
    observeTerminal(handle){
      const item=nativeItemTerminals.get(handle);
      if(item){
        if(item.owner!==owner)throw nativeManagedFault('native-item-terminal-owner');
        const read=nativeAuthorityScan(owner),record=read.entries.find(row=>row.relativePath===`authority-integration-${item.pendingSha256}.json`);
        if(!record||record.sourceFact.sha256!==item.integrationSha256)throw nativeManagedFault('native-item-terminal-cas');
        const operation=[...owner.operations.values()].find(row=>row.pendingSha256===item.pendingSha256);
        return {terminal:'completed',sourceFacts:nativeAuthorityObserve(owner,operation.handle).sourceFacts};
      }
      const terminal=inspectNativeGoldfishAuthorityTerminal({repository:owner.repository,terminalHandle:handle});
      const operation=[...owner.operations.values()].find(o=>o.pendingSha256===terminal.pendingSha256);
      if(!operation||operation.phase!=='terminal-observed')throw nativeManagedFault('native-authority-terminal-unobserved');
      const observed=nativeAuthorityObserve(owner,operation.handle);return {terminal:'completed',sourceFacts:observed.sourceFacts};},
    reconcile({memberRecords}){const read=nativeAuthorityScan(owner);
      for(const operation of owner.operations.values()){
        const records=memberRecords.filter(m=>m.bindingSha256===operation.bindingSha256);
        if(records.length===0&&operation.phase==='reserved'&&!operation.pendingSha256)continue;
        if(records.length===0&&operation.phase==='terminal-observed')continue;
        if(records.length!==1)throw nativeManagedFault('native-authority-member-coverage');
        const member=records[0],observed=nativeAuthorityObserve(owner,operation.handle);
        if(nativeManagedDigest(member.association)!==nativeManagedDigest(observed.association)
          ||member.phase!=='released'&&member.phase!==observed.phase
          ||member.phase==='released'&&observed.phase!=='terminal-observed'
          ||nativeManagedDigest(member.sourceFacts)!==nativeManagedDigest(observed.sourceFacts))throw nativeManagedFault('native-authority-member-drift');
      }return [read.membership];},
    readAssurance:()=>owner.assurance,
    // C73 G12a (2): the registry's drift heal asks whether a namespace that grew is explained ONLY by the post-commit files of dispatches whose host commit has landed (see nativeDriftSettledOnly).
    driftExplainedBySettledDispatches:({baseline,current})=>nativeDriftSettledOnly(owner,baseline,current),
  });nativeAuthorityPorts.set(port,owner);owner.port=port;return port;
}

/** True when a host commit of exactly this dispatch (the whole `Dispatch: <id> (goldfish)` trailer line, and `commit` when given) is on HEAD's first-parent history. Read-only; any fault reads as false. */
export function hostCommitLanded(root,dispatchId,commit=null){
  try{
    if(typeof dispatchId!=='string'||dispatchId==='')return false;
    const wanted=`Dispatch: ${dispatchId} (goldfish)`;
    // Git narrows the log to the commits that carry the line (a plain substring match), so a long history never overflows the bounded read; the exact-line match below decides.
    const log=git(root,['log','HEAD','--first-parent','--fixed-strings',`--grep=${wanted}`,'--max-count=50','--format=%H%x1f%B%x1e']);
    if(typeof log!=='string')return false;
    return log.split('\x1e').some(record=>{const [hash,...body]=record.replace(/^\s+/u,'').split('\x1f');return OID.test(hash??'')&&(commit===null||hash===commit)&&body.join('\x1f').split('\n').some(line=>line.trimEnd()===wanted);});
  }catch{return false;}
}

/** C73 G12a (2): the drift of a producer namespace is explained by settled dispatches only when nothing left it and every entry that joined it is the post-commit receipt (or terminal) of a
 * dispatch whose host commit has landed. Any doubt (a removed entry, an entry of another kind, a dispatch without its commit, a scan that refuses) is false: the strict refusal stays. */
function nativeDriftSettledOnly(owner,baseline,current){
  try{
    const facts=list=>new Map((Array.isArray(list)?list:[]).flatMap(row=>Array.isArray(row?.sourceFacts)?row.sourceFacts:[]).map(fact=>[`${fact.pathSha256}:${fact.sha256}`,fact]));
    const before=facts(baseline),after=facts(current);
    if([...before.keys()].some(id=>!after.has(id)))return false;
    const added=[...after.keys()].filter(id=>!before.has(id));
    if(!added.length)return false;
    const read=nativeAuthorityScan(owner),root=owner.repository.primaryRoot;
    // A healthy sibling between its host commit and its release also has a landed commit and a new receipt; only a stop that LOST its release (a finishable marker) explains a drift.
    const markers=listNativeGoldfishReleasePending({commonDir:owner.repository.commonDir}).filter(marker=>releasePendingIsFinishable(marker));
    return added.every(id=>{
      const entry=read.entries.find(row=>`${row.sourceFact.pathSha256}:${row.sourceFact.sha256}`===id);
      if(!entry)return false;
      if(entry.relativePath.startsWith('observation-')){const marker=markers.find(row=>row.observationSha256===entry.sourceFact.sha256&&row.dispatchId===entry.value.dispatchId);return marker!==undefined&&hostCommitLanded(root,marker.dispatchId,marker.commit);}
      if(entry.relativePath.startsWith('authority-terminal-')){const marker=markers.find(row=>row.pendingSha256===entry.value.pendingSha256);return marker!==undefined&&hostCommitLanded(root,marker.dispatchId,marker.commit);}
      return false;
    });
  }catch{return false;}
}

export function configuredNativeCodexRoute(state) {
  const duties={"pipeline-core:goldfish-implementor":"implement","pipeline-core:goldfish-deep":"deep","pipeline-core:goldfish-mechanic":"mechanic"};
  const dutyId=duties[state.binding.role];
  if(state.runner!=="codex"||!dutyId)throw nativeManagedFault("native-configured-role-unavailable");
  const activation=createModelFamilyRuntimeHost({cwd:state.root,resolveCommonDir:()=>state.commonDir}).observeActivation();
  if(!activation.ok||activation.status!=="inactive")throw nativeManagedFault(activation.status==="active"?"native-configured-family-port-required":"native-configured-family-uncertain");
  const route=resolveV3DutyRoute({rootDir:state.root,dutyId,runner:"codex",candidateCommit:state.binding.candidateCommit});
  const current=resolveV3DutyRoute({rootDir:state.root,dutyId,runner:"codex"});
  const sourcePath=join(state.root,"pipeline.user.yaml"),before=lstatSync(sourcePath),bytes=readFileSync(sourcePath),after=lstatSync(sourcePath);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>1024*1024||realpathSync(sourcePath)!==sourcePath||before.ino!==after.ino||before.dev!==after.dev||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||digest(bytes)!==route.sourceSha256||current.sourceSha256!==route.sourceSha256)throw nativeManagedFault("native-configured-source-drift");
  const reference=git(state.root,["symbolic-ref","-q","HEAD"]);
  if(!reference||route.state!=="default"||route.model!==state.binding.model||route.effort!==state.binding.effort)throw nativeManagedFault("native-configured-route-mismatch");
  return {schema:"pipeline.native-goldfish-configured-route.v1",root:state.root,commonDir:state.commonDir,runner:"codex",role:state.binding.role,dutyId,candidateCommit:state.binding.candidateCommit,candidateTree:state.binding.candidateTree,reference,model:route.model,effort:route.effort,sourceSha256:route.sourceSha256};
}

export function recheckConfiguredNativeRoute(state) {
  if(state.schema!==NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA||!exact(state.configuredRoute,["schema","root","commonDir","runner","role","dutyId","candidateCommit","candidateTree","reference","model","effort","sourceSha256"]))throw nativeManagedFault("native-configured-route-required");
  const actual=configuredNativeCodexRoute(state);
  if(nativeManagedDigest(actual)!==nativeManagedDigest(state.configuredRoute))throw nativeManagedFault("native-configured-route-stale");
  return Object.freeze(actual);
}

function publishNativeCodexAuthorityAssociation(commonDir,name,association,entered={value:false}){
  const pending=readPrivate(commonDir,association.pendingFile),repository=inspectSignedDescriptorCustodyRepository(pending.value.root);
  if(!nativeManagedRegistryPresent(repository))return writeExclusive(commonDir,name,association);
  const owner=nativeAuthorityOwner(repository);nativeAuthorityScan(owner);const operation=owner.operations.get(association.pendingFile);
  if(!operation||operation.pendingSha256!==association.pendingSha256)throw nativeManagedFault('native-start-recovery-required');
  const port=createNativeGoldfishAuthorityProducerPort({repository});
  return withSessionAuthorityBoundary({repository},boundary=>{
    entered.value=true;
    recoverNativeAuthorityOperation({repository,owner,operation,port,boundary});
    const stored=writeExclusive(commonDir,name,association);operation.phase='running';
    const advanced=advanceSessionAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:operation.handle});operation.memberRef=advanced.memberRef;return stored;
  });
}

export function recoverNativeAuthorityOperation({repository,owner,operation,port,boundary}){
  if(operation.memberHandle)return;
  const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
  // w237: one stateRead for all members (D182's batched form, the same rows and the same refusal for a ref that is not current) instead of one per member.
  const matches=inspectSourceOwnedSessionAuthorityMemberRecords({boundary,producerPort:port,memberRefs:producer.record.members.map(row=>row.memberRef)})
    .filter(row=>row.record.bindingSha256===operation.bindingSha256&&row.record.phase!=='released');
  if(matches.length!==1)throw nativeManagedFault('native-authority-recovery-member');
  const recovered=recoverSessionAuthorityMember({boundary,producerPort:port,operationHandle:operation.handle,expectedMemberRef:matches[0].memberRef});
  operation.memberHandle=recovered.memberHandle;operation.memberRef=recovered.memberRef;
}

/** Shipped productive-course default. Environment config cannot disable it. */
export function resolveGovernedItemQueue({ root } = {}) {
  const refused = code => ({ status: "refused", code,
    repair: "Restore the approved feature's valid v2 slice-queue.json through the governed course writer; legacy delivery evidence requires explicit migration." });
  try {
    const physical = realpathSync(resolve(root));
    if (!observeGovernanceScope({ rootDir: physical }).requiresEnforcement) return { status: "not-applicable", code: "SQ-NO-GOVERNANCE" };
    const authority = resolveProjectAuthorityPaths({ rootDir: physical });
    if (authority.status !== "ready") return refused("SQ-AUTHORITY-UNAVAILABLE");
    const readBounded = path => {
      const info = lstatSync(path);
      if (info.isFile() && !info.isSymbolicLink() && info.size > SLICE_QUEUE_MAX_BYTES)
        throw Object.assign(new Error("too large"), { code: "SQ-DELIVERY-QUEUE-TOO-LARGE" });
      if (!info.isFile() || info.isSymbolicLink() || realpathSync(path) !== path) throw new Error("unsafe");
      const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
      try {
        const opened=fstatSync(fd),bytes=readFileSync(fd),after=fstatSync(fd),current=lstatSync(path);
        for(const key of ['dev','ino','mode','nlink','size','mtimeMs','ctimeMs'])
          if(opened[key]!==info[key]||after[key]!==opened[key]||current[key]!==opened[key])throw new Error("drift");
        if(bytes.length!==opened.size)throw new Error("size");
        return bytes.toString('utf8');
      }finally{closeSync(fd);}
    };
    const state = parseStrictJson(readBounded(join(physical, authority.state)));
    if (state.schema !== "pipeline.state.v0") return refused("SQ-STATE-INVALID");
    if (!state.activeFeature) return { status: "not-applicable", code: "SQ-NO-APPROVED-COURSE" };
    if(typeof state.planApproved!=='boolean')return refused('SQ-STATE-INVALID');
    if(state.planApproved!==true)return {status:'not-applicable',code:'SQ-NO-APPROVED-COURSE'};
    const plan = state.activeFeature.planPath;
    if (typeof plan !== "string" || !normalizeScope(plan).ok || plan.startsWith("/")) return refused("SQ-PLAN-PATH-INVALID");
    const location = sliceQueueLocation({ root: physical, planDir: dirname(plan) }), path = location.handoverAbs;
    if (relative(physical, path).startsWith("..")) return refused("SQ-PLAN-PATH-INVALID");
    let bytes, source;
    // AC-108: the working copy under the Git common directory, else the handover copy byte-identical; a read never writes.
    try { source = readSliceQueueSource(location, { maxBytes: SLICE_QUEUE_MAX_BYTES }); bytes = source.bytes; }
    catch (error) {
      // Only a missing file is an absent course. An unsafe, drifting or unreadable file keeps failing closed below.
      if (error?.code === "ENOENT") return { status: "refused", code: "SQ-DELIVERY-COURSE-ABSENT",
        // G20-62: the repair named the internal writer function; a Codex session imported it into a scratch script, which the
        // writer refuses outside a dispatch admission (SDC-AUTHORITY-UNAVAILABLE), and stayed stuck for hours.
        repair: "The approved feature has no delivery course (slice-queue.json) yet. The dispatch admission writes it from the first item: build that item's briefing with dispatch-briefing.mjs build (its binding carries the item delivery: criterion locator and check paths) and dispatch it through the runner's native route (Claude Agent; Antigravity prepare then invoke_subagent; Codex prepare then spawn_agent). On Codex no hook admits spawn_agent (Codex runs no PreToolUse hook for it), so the admission is run by hand before it: write the briefing with dispatch-briefing.mjs build --out scratch/<briefing>.md, then node " + CODEX_PREPARE_SCRIPT + " prepare --root <repository-root> --briefing scratch/<briefing>.md (it writes the course, the route record and the pending state, or refuses with the guard's code and repair), then spawn_agent with exactly the arguments it prints. The course writer runs only inside that admission; never call it from a script." };
      throw error;
    }
    const queue = parseStrictJson(bytes.toString("utf8"));
    if (queue.schema !== ITEM_QUEUE_SCHEMA) return refused("SQ-DELIVERY-MIGRATION-REQUIRED");
    const validated = validateSliceQueue(queue);
    if (!validated.ok || queue.feature !== state.activeFeature.id) return refused("SQ-DELIVERY-QUEUE-INVALID");
    return { status: "required", code: "SQ-DELIVERY-REQUIRED", path: relative(physical, path).replaceAll("\\", "/"), workingPath: location.workingPath,
      source: source.source, handoverConflict: source.handoverConflict,
      sha256: source.sha256, queue, normalized: validated.queue };
  } catch (error) {
    if (error?.code === "SQ-DELIVERY-QUEUE-TOO-LARGE") return { status: "refused", code: error.code,
      repair: "The delivery course or State file exceeds the slice-queue size bound; it is not truncated or edited by hand. Report it to the PO for a governed compaction." };
    return refused("SQ-DELIVERY-STATE-UNAVAILABLE");
  }
}

/** Bounded retry for a transiently held Session Authority lock (SDC-LOCK-HELD is thrown, not returned).
 * Only a refusal raised before the callback ran is retried; the same code is rethrown when the budget ends. */
const WINDOWS_AUTHORITY_RACE_RETRIES=4;

export function retryWhileSessionAuthorityLockHeld(attempt,{budgetMs=10000,sleep=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms),now=()=>Date.now(),onWait=null,retryBindingChange=false,random=Math.random}={}) {
  const deadline=now()+budgetMs;let delay=25,windowsRaces=0;
  for(;;){
    const entered={value:false};
    try{return attempt(entered);}
    catch(error){
      // C18-1C: a sibling stop holding the registry also surfaces as SDC-AUTHORITY-UNAVAILABLE / state-push-owner-unavailable.
      // C19L-W250: a sibling's host commit that moves HEAD between this attempt's repository inspection and its boundary entry makes the registry
      // refuse SDC-ROOT repository-binding-changed before the boundary opened. Opted in by the stop's pending read only: every attempt inspects the
      // repository afresh, so the retry binds the moved HEAD; a refusal after the boundary opened (`entered`) is still reported, not repeated.
      // C71 O: `retryBindingChange` is `true` (always) or a function of the error that decides per refusal (the host stop retries only while the HEAD advance touches none of the
      // dispatch's scope, see headAdvanceTouchesScope); a function that throws or answers anything but `true` does not retry.
      const retriesBinding=()=>{if(retryBindingChange===true)return true;if(typeof retryBindingChange!=='function')return false;try{return retryBindingChange(error)===true;}catch{return false;}};
      const transient=error?.code==='SDC-LOCK-HELD'||(error?.code==='SDC-AUTHORITY-UNAVAILABLE'&&error?.reason==='state-push-owner-unavailable')
        ||(error?.code==='SDC-ROOT'&&error?.reason==='repository-binding-changed'&&retriesBinding());
      // Live 2026-11-08 (native Windows, five starts in one reply): two launches were refused WIN-AUTH-CAS / WIN-AUTH-OPEN before their boundary opened, while a
      // sibling rewrote the registry. Seen from outside the lock that is a concurrent replace, so a few retries bind the new file; a lasting cause still surfaces.
      const windowsRace=error?.code==='SDC-AUTHORITY-UNAVAILABLE'&&(error?.reason==='WIN-AUTH-CAS'||error?.reason==='WIN-AUTH-OPEN')&&windowsRaces<WINDOWS_AUTHORITY_RACE_RETRIES;
      // C75 AH (Claude 070_15 V7): five parallel launches retried WIN-AUTH-OPEN / WIN-AUTH-CAS together at 25 to 200 ms, a window shorter than the PowerShell start that holds the path.
      // A Windows race now waits a widened, jittered 100 ms x 2^n (0.5x to 1.5x, so parallel launches drift apart), still only while the wait fits the budget; the retry count (four) is unchanged
      // and the final refusal carries how many retries it spent (`windowsRetries`), so the next Windows run can tell contention from a lasting cause.
      const wait=transient?delay:Math.round(100*2**windowsRaces*(0.5+Math.min(Math.max(Number(random())||0,0),0.999999)));
      if(!(transient||windowsRace)||entered.value||now()+wait>deadline){if(windowsRaces>0){try{error.windowsRetries=windowsRaces;}catch{/* a frozen error keeps its text */}}throw error;}
      if(!transient)windowsRaces+=1;
      if(typeof onWait==='function'){try{onWait(error,wait);}catch{/* a diagnostic never changes the wait */}}
      sleep(wait);delay=Math.min(delay*2,1000);
    }
  }
}

export function changedItemDependencies(before,after) {
  const previous=new Map(before.files.map(row=>[row.path,row]));
  if(previous.size!==after.files.length||after.files.some(row=>!previous.has(row.path)))throw nativeManagedFault('native-item-check-manifest-amendment-required');
  return after.files.filter(row=>nativeManagedDigest(row)!==nativeManagedDigest(previous.get(row.path))).map(row=>row.path).sort();
}

// C30J-J4 (SM-9, AC-112): the step that writes the integration record also retires the pending state it settles. Only `integrated` has such a step;
// `integrated-by-commit` and `cancelled` stay derived on read and retired by heal. The retirement is derived, never stored: it runs only while every
// fact it needs is read from the files in this boundary, and any doubt leaves the pending state where it is (heal retires it later, as before).
export const INTEGRATED_ASIDE_SUFFIX='-integrated-pending';

export const integratedAsideDirectory=repository=>join(repository.commonDir,'agent-pipeline/session-authority-abandoned');

/** The retained aside of a pending state this step retired, found from the retained files themselves (never from a stored status): the answer of a replay. */
export function retainedIntegratedAside({repository,pendingSha256}){
  const base=integratedAsideDirectory(repository);
  let names;try{names=readdirSync(base);}catch{return null;}
  for(const name of names.filter(row=>row.endsWith(`-${pendingSha256.slice(0,12)}${INTEGRATED_ASIDE_SUFFIX}`))){
    try{
      const files=readdirSync(join(base,name));
      if(files.includes(`authority-integration-${pendingSha256}.json`)&&files.some(file=>file.startsWith('pending-')&&digest(readFileSync(join(base,name,file)))===pendingSha256))return name;
    }catch{/* an unreadable aside proves nothing */}
  }
  return null;
}

// D177: one computation per (boundary, governed queue sha256, candidate commit, shape) within ONE admission. The memo lives on a
// WeakMap keyed by the boundary object, so it dies with the admission and is never module-global state that survives one.
export const admissionMemos=new WeakMap();

export function validItemCheckpoint(value) {
  return exact(value,['schema','declaredPhase','contextPaths','remainingClauses','summary'])&&value.schema==='pipeline.item-owned-checkpoint.v1'
    &&['analysis','design','implementation','targeted-checks','integration-pending','blocked'].includes(value.declaredPhase)
    &&Array.isArray(value.contextPaths)&&value.contextPaths.length<=64&&value.contextPaths.every(path=>normalizeScope(path).ok)
    &&Array.isArray(value.remainingClauses)&&value.remainingClauses.length<=64&&value.remainingClauses.every(id=>ID.test(id))
    &&typeof value.summary==='string'&&Buffer.byteLength(value.summary)<=4096&&!value.summary.includes('\0');
}
