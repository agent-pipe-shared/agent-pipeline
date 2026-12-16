// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/pre-commit-hook-install.mjs (candidate 33, slice C33-L3PCH1); the script re-exports it so that every export name keeps its home.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pruneSupersededGitHookRuntimeSnapshots, publishGitHookRuntimeSnapshot, verifyGitHookRuntimeSnapshot } from "./git-hook-runtime-snapshot.mjs";
import { renderGitHookSnapshotAdmission } from "./git-hook-snapshot-admission.mjs";
import { ensureHardenedPrivateDirectory } from "./hardened-private-directory.mjs";
import { assessHookCurrentness, renderSnapshotStaleCheck } from "./hook-currentness.mjs";
import { PRE_COMMIT_HOOK_IMPL_STATIC_HELPERS } from "./pre-commit-hook-install-template-core.mjs";

function decorateInstalledImpl(content, pluginLibDir, deadline) {
  const matched = String(pluginLibDir).replaceAll("\\", "/").match(/^(.*\/agent-pipeline\/pre-commit-hook\/runtime-([a-f0-9]{64}))\/lib$/);
  if (!matched) return content;
  const runtimeSnapshot = {root:matched[1],manifestSha256:matched[2]};
  verifyGitHookRuntimeSnapshot({snapshotRoot:runtimeSnapshot.root,manifestSha256:runtimeSnapshot.manifestSha256,deadline});
  if (content.split("  const paths = stagedPaths(projectRoot);").length !== 2) throw Error("GHA-RENDER-ANCHOR");
  // The stale-snapshot refusal runs AFTER scope admission (mirrors commit-msg): a repository outside governance scope stays inert.
  const staleFirst = "  if (await snapshotIsStale()) return;\n";
  if (content.split(staleFirst).length !== 2) throw Error("GHA-RENDER-ANCHOR");
  return content.replace(staleFirst, "").replace("  const paths = stagedPaths(projectRoot);", "  if (!await admitPipelineScope(projectRoot)) return;\n  if (await snapshotIsStale()) return;\n  const paths = stagedPaths(projectRoot);") +renderGitHookSnapshotAdmission(runtimeSnapshot);
}

export const INSTALLER_VERSION = "2";
export const MARKER_SCHEMA = "pipeline.pre-commit-hook-install.v1";
// Mirrors pre-push-hook-install.mjs's own decline marker exactly: its own schema, never folded
// into MARKER_SCHEMA's install marker, so an install and a decline can never be confused for
// one another and a later install never has to first erase a decline record to proceed.
export const DECLINE_MARKER_SCHEMA = "pipeline.pre-commit-hook-decline.v1";

// This installer's own plugin root — same self-location idiom every sibling guard/installer in
// this plugin already uses (`resolve(dirname(fileURLToPath(import.meta.url)), "..")`).
const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));
const DEFAULT_PLUGIN_LIB_DIR = join(PLUGIN_ROOT, "lib");
const DEFAULT_PLUGIN_HOOKS_DIR = join(PLUGIN_ROOT, "hooks");
const DEFAULT_PLUGIN_SCRIPTS_DIR = join(PLUGIN_ROOT, "scripts");

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Resolves the repository's own git-common-dir and hook path FROM THE REPOSITORY, never from a
 * session environment variable or an assumed cwd — the same fail-closed contract
 * pre-push-hook-install.mjs's own `resolveGitPaths` follows. `git rev-parse` is asked for the
 * answer directly; if it cannot answer, installation/removal both refuse rather than guess.
 */
function resolveGitPaths(rootDir) {
  const run = (args) => execFileSync("git", args, { cwd: rootDir, encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  let commonDir;
  let hookPath;
  try {
    commonDir = run(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    hookPath = run(["rev-parse", "--path-format=absolute", "--git-path", "hooks/pre-commit"]);
  } catch {
    return null;
  }
  return { commonDir, hookPath };
}

function markerPath(commonDir) {
  return join(commonDir, "agent-pipeline", "pre-commit-hook", "install-marker.json");
}
function implPath(commonDir) {
  return join(commonDir, "agent-pipeline", "pre-commit-hook", "impl.mjs");
}
function declineMarkerPath(commonDir) {
  return join(commonDir, "agent-pipeline", "pre-commit-hook", "decline-marker.json");
}

function readMarker(commonDir) {
  try {
    const parsed = JSON.parse(readFileSync(markerPath(commonDir), "utf8"));
    if (parsed?.schema !== MARKER_SCHEMA) return null;
    return parsed;
  } catch {
    return null;
  }
}

function readDeclineMarker(commonDir) {
  try {
    const parsed = JSON.parse(readFileSync(declineMarkerPath(commonDir), "utf8"));
    if (parsed?.schema !== DECLINE_MARKER_SCHEMA) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** The `/bin/sh` shim installed at the actual hook path. Byte-identical shape to
 * pre-push-hook-install.mjs's own `renderShim`. `implAbsPath` is DATA baked in at install time
 * (this exact repository's resolved impl.mjs location), not a guess. */
export function renderShim(implAbsPath) {
  return [
    "#!/bin/sh",
    "# GENERATED by plugins/pipeline-core/scripts/pre-commit-hook-install.mjs -- do not hand-edit.",
    "# Re-run the installer to update; use its --remove verb to uninstall cleanly.",
    `exec node ${JSON.stringify(implAbsPath)} "$@"`,
    "",
  ].join("\n");
}

/** The real ESM evaluation logic. `pluginLibDir`/`pluginHooksDir`/`pluginScriptsDir` are baked
 * in as absolute paths fixed at install time — see this function's own generated header for the
 * full scope/fail-closed contract. Kept as one exported render function (never copied inline at
 * each call site) so the installed hook's content stays byte-identical to whatever
 * `pre-commit-hook-install.test.mjs` exercises. */
export function renderImpl({ pluginLibDir, pluginHooksDir, pluginScriptsDir, sourcePluginLibDir, rootDir }) {
  const lib = JSON.stringify(pluginLibDir);
  const staleCheck = renderSnapshotStaleCheck({ sourcePluginLibDir, installerName: "pre-commit-hook-install.mjs", rootDir });
  const hooksDir = JSON.stringify(pluginHooksDir);
  const scriptsDir = JSON.stringify(pluginScriptsDir);
  return `#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * pre-commit (agent-pipeline generated, installer v${INSTALLER_VERSION}) — git-level backstop
 * enforcing the same protected-path rules guard-testpath.mjs / guard-gate-strength.mjs already
 * know about, at the one boundary a spawned process cannot walk around: the commit itself.
 *
 * GENERATED FILE. Installed by plugins/pipeline-core/scripts/pre-commit-hook-install.mjs.
 * Do not hand-edit -- re-run the installer to update, or use its --remove verb.
 *
 * See that installer's own file header for the full WHY / SOURCE-OF-TRUTH / SCOPE / DISCLOSED
 * DEVIATIONS reasoning -- not repeated here to keep the installed file itself short.
 *
 * FAIL-CLOSED: an unresolved repository root, an un-enumerable staged diff, or any other
 * unexpected exception all BLOCK the commit -- this hook exists precisely for the moment
 * PreToolUse supervision is gone, so "cannot tell" must not mean "allow".
 *
 * INSTALL-TIME BINDING: PLUGIN_LIB_DIR / PLUGIN_HOOKS_DIR / PLUGIN_SCRIPTS_DIR below are fixed
 * by the installer at install time -- DATA, not a repo-relative guess. If that plugin copy later
 * moves or is removed, every commit blocks (fail-closed, per above) with a diagnostic naming the
 * failure, until the hook is reinstalled or removed.
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { resolve } from "node:path";

const PLUGIN_LIB_DIR = ${lib};
const PLUGIN_HOOKS_DIR = ${hooksDir};
const PLUGIN_SCRIPTS_DIR = ${scriptsDir};
const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
let derivePlanLifecycle = null;
let isLateVerifyRecoveryLifecycle = null;

${PRE_COMMIT_HOOK_IMPL_STATIC_HELPERS}
/**
 * C22B (AC-108 closest criterion), CGR-19 (PO decision): the ONE calibration change admitted without a signature is repositoryMode local-only ->
 * remote-tracked as written by plugins/pipeline-core/scripts/repository-mode-promote.mjs. This is a stateless byte comparison of the staged
 * content against HEAD (no journal, no capability, no store): every staged path is a calibration twin, every existing twin is staged (so the pair
 * cannot drift, PA-CALIBRATION-DRIFT), a remote is configured, and each staged twin equals the writer's own byte rule applied to its HEAD content
 * with an unchanged file mode. Anything else -- another field, whitespace, the reverse direction, host-managed, one twin, no remote -- returns an
 * empty set and the ordinary GS-10/GS-11 refusal stands. Fail closed: an unreadable input or an unloadable rule module admits nothing.
 */
async function repositoryModePromotionPaths(projectRoot, paths) {
  if (paths.length === 0 || !paths.every((path) => VERIFY_CALIBRATION_PATHS.includes(path))) return new Set();
  let promoteBytes;
  try {
    ({ promoteRepositoryModeBytes: promoteBytes } = await import(pathToFileURL(resolve(PLUGIN_SCRIPTS_DIR, "repository-mode-promote.mjs")).href));
  } catch { return new Set(); }
  if (typeof promoteBytes !== "function") return new Set();
  const fs = await import("node:fs");
  const existing = VERIFY_CALIBRATION_PATHS.filter((path) => fs.existsSync(resolve(projectRoot, path)) || git(["cat-file", "-e", "HEAD:" + path], projectRoot).status === 0);
  if (existing.length !== paths.length || !existing.every((path) => paths.includes(path))) return new Set();
  const remotes = git(["remote"], projectRoot);
  if (remotes.status !== 0 || (remotes.stdout ?? "").trim() === "") return new Set();
  for (const path of paths) {
    const headBytes = gitBlob(projectRoot, "HEAD:" + path);
    const stagedBytes = gitBlob(projectRoot, ":" + path);
    const headMode = gitEntryMode(projectRoot, path, false);
    if (headBytes === null || stagedBytes === null || headMode === null || headMode !== gitEntryMode(projectRoot, path, true)) return new Set();
    const promoted = promoteBytes(headBytes);
    if (!promoted || promoted.ok !== true || !Buffer.isBuffer(promoted.bytes) || !promoted.bytes.equals(stagedBytes)) return new Set();
  }
  return new Set(paths);
}

/**
 * HANDOVER-SIZE COMPANION CHECK (NVA-B-HANDOVERPATH, 2026-09-01, backlog/items/
 * 2026-09-01-the-handover-size-guard-only-sees-one-of-two-write-paths.md; buffer/encoding fix
 * NVA-B-HANDOVERPATH-FIX, 2026-09-01, scratch/findings-registry-round-G.md F-1). Establishes a
 * git object's exact byte count by REV-SPEC (\`HEAD:<path>\` for the last commit, \`:<path>\` for
 * the staged index) WITHOUT ever reading its content: \`git cat-file -s <revspec>\` asks git
 * for the object's own recorded size and prints only that decimal number, never the object's
 * bytes -- so there is no content to decode, no encoding transform, and (since the printed
 * number is always a handful of bytes regardless of how large the object itself is) no way for
 * spawnSync's default 1 MiB stdout buffer to ever come into play. This replaces an earlier
 * version of this function that ran \`git show <revspec>\` and measured the returned STRING with
 * \`Buffer.byteLength\`: that both re-encoded non-UTF-8 content (an invalid byte sequence decodes
 * to U+FFFD and re-encodes at 3 bytes, inflating the measured size) and, for any object whose
 * content exceeded spawnSync's 1 MiB default buffer, failed outright -- HEAD is checked first by
 * \`handoverSizeFinding()\` below, so a handover file that had ever grown past 1 MiB before this
 * hook was installed made EVERY subsequent commit unmeasurable, including a shrink to one byte,
 * because the decrease check was never reached (confirmed via a corrected test in
 * pre-commit-hook-install.test.mjs; the buffer ceiling was proven with a direct probe: a
 * corrupted-but-present blob still fails \`cat-file -s\`, so the fail-closed branch below stays
 * reachable through a genuine unreadability, never through this file's own former buffer limit).
 * The object is simply ABSENT at that revspec (never committed yet, or staged for deletion) is
 * reported distinctly and callers treat it as zero bytes, never as a measurement failure.
 * \`present: true, ok: false\` is the one case that must fail the caller CLOSED: the object is
 * known to exist yet its size could not be established (a corrupted object store, for example),
 * exercised directly by a test that flips bytes in a loose object file so \`cat-file -e\` still
 * reports the object present while \`cat-file -s\` fails to inflate it.
 */
export function gitObjectBytes(projectRoot, revSpec) {
  const exists = git(["cat-file", "-e", revSpec], projectRoot);
  if (exists.status !== 0) return { present: false, ok: true, bytes: 0 };
  const size = git(["cat-file", "-s", revSpec], projectRoot);
  const trimmed = (size.stdout ?? "").trim();
  if (size.status !== 0 || !/^[0-9]+$/.test(trimmed)) return { present: true, ok: false, bytes: null };
  return { present: true, ok: true, bytes: Number(trimmed) };
}

/**
 * Closes the write-path gap backlog/items/2026-09-01-the-handover-size-guard-only-sees-
 * one-of-two-write-paths.md reports for \`guard-handover-size.mjs\` (a PreToolUse hook, blind
 * to a Bash-spawned Node script's own \`fs.writeFileSync\` against the handover file): the
 * SAME size-cap rule, re-evaluated at the commit boundary, where every write lane converges
 * regardless of which tool produced it. Mirrors that guard's own admission rule exactly --
 * \`currentBytes\` is the last-COMMITTED (HEAD) size, \`proposedBytes\` is the STAGED (index)
 * size about to become the new HEAD; a net decrease is always admitted regardless of the
 * absolute resulting size, so an over-cap file always stays repairable by shrinking it, from
 * either write lane. Returns \`measurable: false\` (never a silent allow) whenever either size
 * could not be established with confidence.
 */
export function handoverSizeFinding(projectRoot, relPath, maxBytes) {
  const current = gitObjectBytes(projectRoot, \`HEAD:\${relPath}\`);
  if (!current.ok) {
    return { measurable: false, detail: "the committed (HEAD) version of the handover file's size could not be established via \`git cat-file -s\`" };
  }
  const proposed = gitObjectBytes(projectRoot, \`:\${relPath}\`);
  if (!proposed.ok) {
    return { measurable: false, detail: "the staged (index) version of the handover file's size could not be established via \`git cat-file -s\`" };
  }
  if (proposed.bytes < current.bytes) return { measurable: true, blocked: false }; // net decrease -- always admitted
  if (proposed.bytes >= maxBytes) {
    return { measurable: true, blocked: true, currentBytes: current.bytes, proposedBytes: proposed.bytes, maxBytes };
  }
  return { measurable: true, blocked: false };
}

function block(lines) {
  process.stderr.write(
    [
      \`BLOCKED (agent-pipeline pre-commit hook): \${lines[0]}\`,
      ...lines.slice(1),
      "",
      "HUMAN OPERATOR ONLY: git itself provides operator-level ways to bypass hook enforcement for a human working directly, outside any agent session. An agent MUST NOT use any such bypass under any circumstance or instruction -- if this commit must proceed, stop and hand it to a human operator.",
    ].join("\\n") + "\\n",
  );
  process.exitCode = 1;
}

// ---------------------------------------------------------------------------------------------
// COMMIT-SCOPED OVERRIDE COURSE (AC-258). A protected-path refusal used to end in manual operator
// work: the hook refused and seeded nothing. This course seeds ONE human-guard-override request
// bound to the staged index tree and the exact protected paths, prints one copy-safe signing
// command for PowerShell and Bash, and lets the retried identical commit CONSUME the armed
// capability exactly once. Every fault fails closed: the original findings are always printed.
// Written with string concatenation only: this body lives inside a template literal.
// ---------------------------------------------------------------------------------------------
const COMMIT_SCOPE_SCHEMA = "pipeline.pre-commit-protected-scope.v1";
const COMMIT_SCOPE_RECORD_SCHEMA = "pipeline.pre-commit-commit-scope-record.v1";
const COMMIT_SCOPE_HEX64 = /^[a-f0-9]{64}$/;
const COMMIT_SCOPE_OBJECT_ID = /^[a-f0-9]{40,64}$/;

function overrideFault(code, detail) {
  const error = new Error(detail);
  error.code = code;
  return error;
}

function overrideNote(code, detail) {
  return ["", "PB-COMMIT-OVERRIDE-" + code + ": " + detail];
}

/** Returns { admit, lines }. admit === true only when an armed capability bound to exactly this
 * scope was consumed (once); otherwise lines are APPENDED to the base refusal. */
async function commitOverrideCourse(projectRoot, commonDir, findings) {
  const NL = String.fromCharCode(10);
  const startedAt = Date.now();
  let phase = "load";
  try {
    const fs = await import("node:fs");
    const { createHash } = await import("node:crypto");
    const protectedPaths = [...new Set(findings.map((finding) => finding.path))].sort();
    const ruleIds = [...new Set(findings.map((finding) => finding.id))].sort();
    // Cheap fail-fast (no HGO import, no PowerShell): a repository whose HEAD carries no human-proof
    // trust anchor has nobody who can sign, so a seeded request could never be honoured. Measured
    // on win32 the full seed costs minutes, so it is never spent on an unsignable repository.
    if (git(["cat-file", "-e", "HEAD:" + CRITICAL_HUMAN_PROOF_POLICY_PATH], projectRoot).status !== 0) {
      return { admit: false, lines: overrideNote("UNAVAILABLE", "no committed human-proof trust anchor (" + CRITICAL_HUMAN_PROOF_POLICY_PATH + " at HEAD): nothing could be signed for this repository, so no request was seeded.") };
    }
    // The runtime snapshot carries no plugin manifest, so the HGO module and CLI come from the
    // SOURCE plugin (fallback: the snapshot root) and that root is the pluginRoot.
    const libDir = typeof SOURCE_PLUGIN_LIB_DIR === "string" && fs.existsSync(SOURCE_PLUGIN_LIB_DIR) ? SOURCE_PLUGIN_LIB_DIR : PLUGIN_LIB_DIR;
    const pluginRoot = resolve(libDir, "..");
    const root = resolve(projectRoot);
    const hgo = await import(pathToFileURL(resolve(pluginRoot, "lib", "human-guard-override.mjs")).href);
    const cli = await import(pathToFileURL(resolve(pluginRoot, "scripts", "guard-human-override.mjs")).href);
    const { ensureHardenedPrivateDirectory } = await import(pathToFileURL(resolve(pluginRoot, "lib", "hardened-private-directory.mjs")).href);

    phase = "eligibility";
    const eligibilityFailures = [];
    for (const relPath of protectedPaths) {
      let result;
      try { result = hgo.humanGuardOverrideInternals.eligibility(root, "Write", { file_path: resolve(root, relPath) }); }
      catch { result = { eligible: false, code: "HGO-ELIGIBILITY-UNAVAILABLE" }; }
      if (result?.eligible !== true) eligibilityFailures.push({ path: relPath, code: String(result?.code || "HGO-ELIGIBILITY-UNAVAILABLE"), authorCandidate: result?.authorCandidate === true });
    }
    if (eligibilityFailures.length > 0) {
      const authorRootRequired = eligibilityFailures.filter((failure) => failure.code === "HGO-AUTHOR-ROOT-REQUIRED" && failure.authorCandidate);
      const hardRefusals = eligibilityFailures.filter((failure) => failure.code.startsWith("HGO-NONOVERRIDABLE-"));
      const unclassified = eligibilityFailures.filter((failure) => !authorRootRequired.includes(failure) && !hardRefusals.includes(failure));
      const details = [];
      if (authorRootRequired.length > 0) details.push(
        "HGO-AUTHOR-ROOT-REQUIRED (authorCandidate) for " + authorRootRequired.map((failure) => failure.path).join(", ") + ": this commit-scope adapter does not select a Source author root. The existing author-repair signature flow applies to a Source action with its selected root; this adapter has no such selection, so it did not seed a request."
      );
      if (hardRefusals.length > 0) details.push(
        "hard HGO refusal for " + hardRefusals.map((failure) => failure.path + " (" + failure.code + ")").join(", ") + "; nothing was seeded."
      );
      if (unclassified.length > 0) details.push(
        "HGO eligibility could not establish an override route for " + unclassified.map((failure) => failure.path + " (" + failure.code + ")").join(", ") + "; this does not establish that the path itself is prohibited, and nothing was seeded."
      );
      const code = hardRefusals.length > 0 ? "NONOVERRIDABLE" : authorRootRequired.length > 0 ? "AUTHOR-ROOT-REQUIRED" : "ELIGIBILITY-UNAVAILABLE";
      return { admit: false, lines: overrideNote(code, details.join(" ")) };
    }

    phase = "scope";
    const headResult = git(["rev-parse", "--verify", "-q", "HEAD"], projectRoot);
    const head = headResult.status === 0 ? String(headResult.stdout || "").trim() : "";
    if (!COMMIT_SCOPE_OBJECT_ID.test(head)) {
      return { admit: false, lines: overrideNote("UNAVAILABLE", "no commit exists yet (unborn HEAD); the commit-scoped override does not cover a first commit, nothing was seeded.") };
    }
    const treeResult = git(["write-tree"], projectRoot);
    const indexTree = treeResult.status === 0 ? String(treeResult.stdout || "").trim() : "";
    if (!COMMIT_SCOPE_OBJECT_ID.test(indexTree)) throw overrideFault("WRITE-TREE", "the staged index tree could not be computed");
    const scope = { schema: COMMIT_SCOPE_SCHEMA, head, indexTree, protectedPaths };
    const scopeSha256 = createHash("sha256").update(JSON.stringify(scope)).digest("hex");
    const toolName = "Bash";
    const toolInput = { command: "git commit", pipelineCommitScope: scope };
    // The reason binds head, index tree, exact paths and rule ids. The commit message is NOT bound.
    const denials = [{ guard: "pre-commit-hook", reason: "PB-GUARD-HOOKS: protected path(s) staged for commit; head " + head + "; index tree " + indexTree + "; paths " + protectedPaths.join(", ") + "; rules " + ruleIds.join(", ") + "; scope " + scopeSha256 }];

    const scopeDir = resolve(commonDir, "agent-pipeline", "pre-commit-hook", "commit-scope");
    const recordPath = resolve(scopeDir, scopeSha256 + ".json");
    const readRecord = (path) => {
      try {
        const value = JSON.parse(fs.readFileSync(path, "utf8"));
        return value && value.schema === COMMIT_SCOPE_RECORD_SCHEMA && typeof value.expiresAt === "string" ? value : null;
      } catch { return null; }
    };
    const writeRecord = (value) => {
      const temporary = recordPath + "." + process.pid + ".tmp";
      fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + NL, { encoding: "utf8", mode: 0o600 });
      fs.renameSync(temporary, recordPath);
    };

    // The retried identical commit consumes first: an armed capability bound to exactly this
    // scope admits it once. (Consumption happens here, before commit-msg: a later commit-msg
    // failure therefore burns the capability and the next attempt reports ALREADY-CONSUMED.)
    phase = "consume";
    const proofDirectory = typeof cli.observeProofDirectory === "function"
      ? await cli.observeProofDirectory(["--repo", root])
      : null;
    // Nothing armed means nothing to consume: skip the (slow on win32) store walk when the
    // capability directory is absent or holds no capability file.
    let anyCapability = false;
    try { anyCapability = fs.readdirSync(resolve(commonDir, "agent-pipeline", "human-guard-overrides", "capabilities")).some((name) => name.endsWith(".json")); } catch { anyCapability = false; }
    let consumption = anyCapability ? hgo.consumeHumanGuardOverride({ rootDir: root, pluginRoot, toolName, toolInput, denials }) : { status: "absent" };
    // C47: when the PO signed the pending commit-scope intent in the resolved external key directory
    // and the identical commit is retried directly, verify and import that exact proof through the
    // sanctioned authorize-by-signature path (committed trust anchor, outside-repo & symlink checks,
    // audit ledger) and consume the resulting one-shot capability. Invalid/tampered proofs fail closed.
    if ((!consumption || consumption.status === "absent") && typeof proofDirectory === "string" && proofDirectory !== "") {
      const pending = readRecord(recordPath);
      if (pending && pending.status === "live" && Date.parse(pending.expiresAt) > Date.now()
        && COMMIT_SCOPE_HEX64.test(String(pending.requestSha256))
        && COMMIT_SCOPE_HEX64.test(String(pending.planSha256))
        && COMMIT_SCOPE_HEX64.test(String(pending.intentSha256))) {
        const candidateProof = resolve(proofDirectory, "proof-" + pending.intentSha256 + ".json");
        if (fs.existsSync(candidateProof)) {
          const authExit = cli.main(
            ["authorize-by-signature", "--repo", root, "--request-sha256", pending.requestSha256, "--plan-sha256", pending.planSha256, "--proof", candidateProof],
            { write: () => true, writeError: () => true },
          );
          if (authExit === 0) {
            consumption = hgo.consumeHumanGuardOverride({ rootDir: root, pluginRoot, toolName, toolInput, denials });
          }
        }
      }
    }
    if (consumption && consumption.status === "consumed") {
      try {
        const prior = readRecord(recordPath);
        if (prior) writeRecord({ ...prior, status: "consumed", consumedAt: new Date().toISOString() });
      } catch { /* the capability is spent: a bookkeeping fault must not strand the authorized commit */ }
      return { admit: true, lines: [] };
    }
    const consumptionStatus = String(consumption && consumption.status);
    const consumptionCode = String(consumption && consumption.code);
    const driftSeen = consumptionStatus === "replan" && consumptionCode === "HGO-DRIFT";
    const capabilityExpired = consumptionStatus === "replan" && consumptionCode === "HGO-EXPIRED";
    const otherScopeCapability = consumptionStatus === "replan" && consumptionCode === "HGO-INPUT-MISMATCH";
    if (consumptionStatus !== "absent" && !driftSeen && !capabilityExpired && !otherScopeCapability) {
      throw overrideFault(consumptionCode !== "undefined" ? consumptionCode : consumptionStatus, "the override store did not answer with a usable verdict");
    }

    phase = "state";
    ensureHardenedPrivateDirectory(commonDir, scopeDir);
    const nowMs = Date.now();
    const existing = readRecord(recordPath);
    const isLive = (record) => Boolean(record) && record.status === "live" && Date.parse(record.expiresAt) > nowMs;
    let state;
    if (existing && existing.status === "consumed") state = "ALREADY-CONSUMED";
    else if (existing && !isLive(existing)) state = "EXPIRED";
    else if (existing) state = driftSeen ? "DRIFT" : "PENDING";
    else if (capabilityExpired) state = "EXPIRED";
    else {
      let otherLive = false;
      for (const name of fs.readdirSync(scopeDir)) {
        if (!name.endsWith(".json") || name === scopeSha256 + ".json") continue;
        if (isLive(readRecord(resolve(scopeDir, name)))) otherLive = true;
      }
      state = otherLive ? "SCOPE-DRIFT" : "SEEDED";
    }

    if (state === "DRIFT") {
      return { admit: false, lines: overrideNote("DRIFT", "a signed override exists for this exact scope but the repository drifted after signing, so it cannot be consumed. Nothing is re-seeded while the signed request is live (until " + existing.expiresAt + "). Run a plain git commit of the same staged index and touch nothing after signing: no edits, no new files, no stash, and keep the proof file outside this repository.") };
    }

    let requestSha256;
    if (state === "PENDING") {
      requestSha256 = existing.requestSha256;
      if (!COMMIT_SCOPE_HEX64.test(String(requestSha256))) throw overrideFault("RECORD", "the pending scope record carries no usable request identity");
    } else {
      phase = "seed";
      const recorded = hgo.recordHumanGuardDenial({ rootDir: root, pluginRoot, toolName, toolInput, denials });
      if (!recorded || recorded.status !== "planned" || !COMMIT_SCOPE_HEX64.test(String(recorded.requestSha256))) {
        throw overrideFault(String((recorded && (recorded.code || recorded.status)) || "none"), "the denial could not be recorded as a plannable override request");
      }
      requestSha256 = recorded.requestSha256;
    }

    phase = "prepare";
    const sink = { out: "", err: "" };
    const exitCode = cli.main(["prepare-for-signature", "--repo", root, "--request-sha256", requestSha256], {
      write: (chunk) => { sink.out += chunk; return true; },
      writeError: (chunk) => { sink.err += chunk; return true; },
    }, proofDirectory === null ? {} : { proofDirectory });
    if (exitCode !== 0) throw overrideFault("PREPARE", "prepare-for-signature exited " + exitCode);
    const prepared = JSON.parse(sink.out);
    if (!prepared || prepared.status !== "prepared" || !COMMIT_SCOPE_HEX64.test(String(prepared.planSha256)) || !COMMIT_SCOPE_HEX64.test(String(prepared.intentSha256)) || !(Date.parse(prepared.expiresAt) > nowMs)) {
      throw overrideFault("PREPARE", "prepare-for-signature returned no signable preparation");
    }

    phase = "record";
    writeRecord({
      schema: COMMIT_SCOPE_RECORD_SCHEMA,
      status: "live",
      scopeSha256,
      scope,
      requestSha256,
      planSha256: prepared.planSha256,
      intentSha256: prepared.intentSha256,
      expiresAt: prepared.expiresAt,
      seededAt: state === "PENDING" && typeof existing.seededAt === "string" ? existing.seededAt : new Date().toISOString(),
      preparedAt: new Date().toISOString(),
    });

    const summary = {
      "SEEDED": "a commit-scoped override request was seeded for this exact staged scope",
      "PENDING": "the commit-scoped override request seeded earlier is still pending; no second request was created",
      "SCOPE-DRIFT": "the staged scope differs from an earlier still-pending request, which no longer matches; a fresh request was seeded",
      "ALREADY-CONSUMED": "the earlier signature for this exact scope was already consumed (it admits one commit only); a fresh request was seeded",
      "EXPIRED": "the earlier request or capability for this scope expired; a fresh request was seeded",
    }[state];
    // C47: surface the machine preparation fields (requestSha256, planSha256, intentSha256, proofPath)
    // and ready-to-run agent wait/import commands instead of swallowing sink.out, so the agent can wait
    // on the proof and run authorize-by-signature without ever reading protected .git/agent-pipeline state.
    const quoteArg = (word) => {
      if (typeof word !== "string" || word.length === 0) return '""';
      if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word)) return word;
      if (process.platform === "win32" && !word.includes('"') && !word.includes("$") && !word.includes(NL)) return '"' + word + '"';
      return JSON.stringify(word);
    };
    const renderCmd = (cmd) => {
      if (!cmd || typeof cmd.executable !== "string" || !Array.isArray(cmd.argv)) return null;
      const rendered = [cmd.executable, ...cmd.argv].map(quoteArg).join(" ");
      return process.platform === "win32" && rendered.startsWith('"') ? "& " + rendered : rendered;
    };
    const agentLines = [
      "Agent override preparation: " + JSON.stringify({
        requestSha256,
        planSha256: prepared.planSha256,
        intentSha256: prepared.intentSha256,
        proofPath: prepared.proofPath ?? null,
        expiresAt: prepared.expiresAt,
      }),
    ];
    const waitCmd = renderCmd(prepared.waitAction);
    if (waitCmd) agentLines.push("Agent wait command: " + waitCmd);
    const importCmd = renderCmd(prepared.authorizeBySignatureCommand);
    if (importCmd) {
      agentLines.push("Agent import command: " + importCmd);
    } else {
      const fallbackImport = renderCmd({
        executable: process.execPath,
        argv: [resolve(pluginRoot, "scripts", "guard-human-override.mjs"), "authorize-by-signature", "--repo", root, "--request-sha256", requestSha256, "--plan-sha256", prepared.planSha256, "--proof", "<external-proof-path>"],
      });
      if (fallbackImport) agentLines.push("Agent import command (supply --proof <external-proof-path>): " + fallbackImport);
    }
    return {
      admit: false,
      lines: [
        "",
        "PB-COMMIT-OVERRIDE-" + state + ": " + summary + " (" + (Date.now() - startedAt) + " ms).",
        "Scope: head " + head + ", index tree " + indexTree + ", " + protectedPaths.length + " protected path(s), rules " + ruleIds.join(", ") + ". The commit message is not bound. Valid until " + prepared.expiresAt + ".",
        "Human operator: run the one sign-intent step below in an attended terminal (the proof file lands outside this repository). The agent then imports the signed proof via the Agent import command below (or retries the identical commit once) and touches nothing in between.",
        ...sink.err.split(NL),
        ...agentLines,
      ],
    };
  } catch (error) {
    const code = error && error.code ? error.code : (error && error.name ? error.name : "fault");
    return { admit: false, lines: overrideNote("UNAVAILABLE", "the commit-scoped override could not be prepared (" + code + " during " + phase + "); failing closed, the findings above stand.") };
  }
}

${staleCheck}
async function main() {
  if (await snapshotIsStale()) return;
  const projectRoot = resolveProjectRoot();
  const commonDir = resolveGitCommonDir();
  if (!projectRoot || !commonDir) {
    block(["this repository's own root/common-dir could not be resolved via \`git rev-parse\` -- cannot evaluate protected-path enforcement."]);
    return;
  }

  const paths = stagedPaths(projectRoot);
  if (paths === null) {
    block(["the staged diff could not be enumerated via \`git diff --cached\` -- cannot evaluate protected-path enforcement."]);
    return;
  }
  if (paths.length === 0) return; // nothing staged (e.g. an --allow-empty commit) -- nothing to check

  // Check the exact staged addition set before any commit can publish local
  // operator identifiers. The scanner emits categories and scrubbed paths only.
  try {
    const privacyModule = await import(pathToFileURL(resolve(PLUGIN_SCRIPTS_DIR, "check-private-identifiers.mjs")).href);
    const privacy = privacyModule.scanChangedContent(projectRoot, { scopes: ["staged"] });
    if (!privacy.ok) {
      block(["staged content contains private local identifiers (category/count only): " + JSON.stringify(privacy.findings)]);
      return;
    }
  } catch {
    block(["private-identifier inspection is unavailable; the staged commit cannot be admitted."]);
    return;
  }

  // Observation documentation is classified against the exact staged inventory
  // and staged policy. Working-tree edits cannot authorize a different index.
  try {
    const { checkStagedObservationDocumentation } = await import(pathToFileURL(resolve(PLUGIN_LIB_DIR, "staged-observation-doc-classification.mjs")).href);
    const classification = checkStagedObservationDocumentation(projectRoot);
    if (!classification.ok) {
      block(["staged observation/document governance refused: " + classification.codes.join(", ")]);
      return;
    }
  } catch {
    block(["staged observation/document governance inspection is unavailable; the staged commit cannot be admitted."]);
    return;
  }

  let gateStrengthRuleFor;
  let loadProtectedTestPathRules;
  let protectedTestPathRuleFor;
  let stagedClosedContinuityMatchesBinding;
  let writerCommitAdmission;
  let writerCommitConsume;
  let defaultHasConsumedCapabilityForPath;
  let verifyQualityPackageCommitAuthorization;
  let resolveHandoverConfig;
  let isNeverLiftableKernelPath;
  let windowCoversRule;
  try {
    ({ gateStrengthRuleFor } = await import(pathToFileURL(resolve(PLUGIN_HOOKS_DIR, "guard-gate-strength.mjs")).href));
    ({ loadProtectedTestPathRules, protectedTestPathRuleFor, stagedClosedContinuityMatchesBinding, writerCommitAdmission, writerCommitConsume } = await import(pathToFileURL(resolve(PLUGIN_LIB_DIR, "protected-test-paths.mjs")).href));
    ({ defaultHasConsumedCapabilityForPath } = await import(pathToFileURL(resolve(PLUGIN_SCRIPTS_DIR, "check-protected-path-integrity.mjs")).href));
    ({ verifyQualityPackageCommitAuthorization } = await import(pathToFileURL(resolve(PLUGIN_LIB_DIR, "signed-quality-package.mjs")).href));
    ({ resolveHandoverConfig } = await import(pathToFileURL(resolve(PLUGIN_LIB_DIR, "handover-rotation.mjs")).href));
    ({ isNeverLiftableKernelPath, windowCoversRule } = await import(pathToFileURL(resolve(PLUGIN_LIB_DIR, "guard-maintenance-window.mjs")).href));
    ({ derivePlanLifecycle } = await import(pathToFileURL(resolve(PLUGIN_LIB_DIR, "plan-spec-state-v2.mjs")).href));
    ({ isLateVerifyRecoveryLifecycle } = await import(pathToFileURL(resolve(PLUGIN_LIB_DIR, "pipeline-state-plan-approval-core.mjs")).href));
  } catch (error) {
    block([\`the pipeline's own protected-path rule modules could not be loaded from the installed plugin copy (\${error?.name ?? "Error"}) -- cannot evaluate protected-path enforcement.\`]);
    return;
  }

  let handoverConfig;
  try {
    handoverConfig = resolveHandoverConfig({ rootDir: projectRoot });
  } catch (error) {
    block([\`the handover-file configuration could not be resolved (\${error?.name ?? "Error"}) -- cannot evaluate the handover size cap, failing closed.\`]);
    return;
  }
  // AC-6 (NVA-B-HANDOVERPATH-FIX, F-2): matched by RESOLVED absolute path, mirroring
  // guard-handover-size.mjs's own \`resolve(root, filePath) === resolve(root, config.path)\`
  // comparison exactly -- not by raw string equality against handoverConfig.path, which
  // resolveHandoverConfig() never normalizes. \`paths\` entries are already git's own canonical,
  // repo-relative spelling (from \`git diff --cached --name-only -z\`), so resolving each against
  // projectRoot and comparing against the resolved calibration path catches a non-canonical but
  // still-valid calibration spelling (\`./docs/state.md\`, \`docs//state.md\`) the guard already
  // tolerates via its own \`resolve()\` call.
  const handoverAbs = resolve(projectRoot, handoverConfig.path);
  const matchedHandoverPath = paths.find((relPath) => resolve(projectRoot, relPath) === handoverAbs);
  if (matchedHandoverPath) {
    const handoverFinding = handoverSizeFinding(projectRoot, matchedHandoverPath, handoverConfig.maxBytes);
    if (!handoverFinding.measurable) {
      block([\`the handover file at \${handoverConfig.path} could not have its size measured at the commit boundary (\${handoverFinding.detail}) -- cannot evaluate the handover size cap, failing closed.\`]);
      return;
    }
    if (handoverFinding.blocked) {
      block([
        \`the handover file at \${handoverConfig.path} would be committed at or over its hard size cap and this commit is not a net decrease.\`,
        \`Current (HEAD) size: \${handoverFinding.currentBytes} bytes. Cap: \${handoverFinding.maxBytes} bytes. Staged size: \${handoverFinding.proposedBytes} bytes.\`,
        "Rotate closed content out of the handover file first (see handover-rotate.mjs), or commit a version that is itself smaller than the current HEAD version -- a net decrease is always admitted regardless of the resulting size.",
      ]);
      return;
    }
  }

  let testPathRules = [];
  try {
    ({ rules: testPathRules } = loadProtectedTestPathRules({ rootDir: projectRoot }));
  } catch { testPathRules = []; }

  let sanctionedVerifyPaths;
  try {
    sanctionedVerifyPaths = new Set([
      ...sanctionedVerifyTransitionPaths(projectRoot, paths),
      ...sanctionedLateVerifyRecoveryPaths(projectRoot, paths),
    ]);
  } catch { sanctionedVerifyPaths = new Set(); }

  // P16: normal onboarding intentionally keeps lifecycle State private and
  // untracked. Preserve the old tracked-State predicates above; this separate
  // route reopens real current approval and the exact committed tier transition.
  // No marker is authority, and unavailable proof grants no protected path.
  if (paths.length >= 1 && paths.length <= VERIFY_CALIBRATION_PATHS.length
    && paths.includes(VERIFY_CALIBRATION_PATHS[0])
    && paths.every((path) => VERIFY_CALIBRATION_PATHS.includes(path))) {
    try {
      const { inspectCalibrationVerifyCommitTransition } = await import(pathToFileURL(resolve(PLUGIN_LIB_DIR, "calibration-verify-commit-transition.mjs")).href);
      const observed = inspectCalibrationVerifyCommitTransition({ rootDir: projectRoot, stagedPaths: paths });
      if (observed?.ok === true && observed.code === "CVCT-COMMIT-READY"
        && Array.isArray(observed.paths) && observed.paths.length === paths.length
        && observed.paths.every((path) => paths.includes(path))) {
        for (const path of observed.paths) sanctionedVerifyPaths.add(path);
      }
    } catch { /* ordinary GS-10/GS-11 refusal remains */ }
  }

  // C22B CGR-19: the one-token repositoryMode promotion (local-only -> remote-tracked), compared statelessly against HEAD. Nothing else is admitted here.
  try {
    for (const path of await repositoryModePromotionPaths(projectRoot, paths)) sanctionedVerifyPaths.add(path);
  } catch { /* ordinary GS-10/GS-11 refusal remains */ }

  // A quality package is not a per-file exemption. The verifier only returns
  // true after rechecking the detached proof, unchanged committed trust policy,
  // base HEAD, and every staged path/blob of one whole package.
  let qualityPackageAuthorized = false;
  try { qualityPackageAuthorized = verifyQualityPackageCommitAuthorization({ repoRoot: projectRoot }).ok === true; } catch { qualityPackageAuthorized = false; }

  const findings = [];
  // G20-66: staged protected paths a sanctioned writer armed with exactly these bytes (consumed only when the commit goes through).
  const writerAdmitted = [];
  const writerNotes = [];
  for (const relPath of paths) {
    let rule = null;
    try { rule = gateStrengthRuleFor(relPath, projectRoot); } catch { rule = null; }
    const gateRuleId = rule ? rule.id : null; // ADR-0096: a writer commit admits a gate-strength path only for its mapped writer
    if (!rule) {
      try { rule = protectedTestPathRuleFor(testPathRules, relPath); } catch { rule = null; }
    }
    if (!rule) continue;
    if (qualityPackageAuthorized) continue;
    // C20b G20-55: the close commit publishes exactly the bytes the close bound (result.md, close evidence); not a change to them.
    let closedEvidenceAsBound = false;
    try { closedEvidenceAsBound = typeof stagedClosedContinuityMatchesBinding === "function" && stagedClosedContinuityMatchesBinding(projectRoot, rule, relPath) === true; } catch { closedEvidenceAsBound = false; }
    if (closedEvidenceAsBound) continue;
    // G20-66: the commit publishes exactly the bytes a sanctioned writer (approve-plan, close-feature, finish-feature) wrote and armed;
    // an extra protected path, one changed byte or an already-spent capability is not admitted and stays a finding.
    let writerVerdict = null;
    try { writerVerdict = typeof writerCommitAdmission === "function" ? writerCommitAdmission(projectRoot, relPath, { gateRuleId }) : null; } catch { writerVerdict = null; }
    if (writerVerdict && writerVerdict.admitted === true) { writerAdmitted.push(writerVerdict); continue; }
    if (writerVerdict && writerVerdict.stale) {
      writerNotes.push({ path: relPath, text: "PB-WRITER-COMMIT-STALE: " + relPath + " no longer holds the bytes " + writerVerdict.stale.writer + " armed for commit (it changed after the writer wrote it); repair: rerun the writer: " + writerVerdict.stale.rerun });
    } else if (writerVerdict && writerVerdict.spent) {
      writerNotes.push({ path: relPath, text: "PB-WRITER-COMMIT-STALE: the commit capability " + writerVerdict.writer + " armed for " + relPath + " was already used by a commit; repair: rerun the writer: " + writerVerdict.rerun });
    }
    if (sanctionedVerifyPaths.has(relPath) && (rule.id === "GS-10" || rule.id === "GS-11")) continue;
    let kernelPath = true;
    try { kernelPath = isNeverLiftableKernelPath(relPath, { rootDir: projectRoot, livePluginRoot: resolve(PLUGIN_LIB_DIR, "..") }); } catch { kernelPath = true; }
    if (!kernelPath) {
      let covered = false;
      try { ({ covered } = windowCoversRule({ rootDir: projectRoot, ruleId: rule.id })); } catch { covered = false; }
      if (covered) continue;
    }
    let consumed = false;
    try { consumed = defaultHasConsumedCapabilityForPath(projectRoot, relPath); } catch { consumed = false; }
    if (consumed) continue;
    let alreadyTracked = true;
    try { alreadyTracked = pathAlreadyTrackedInHistory(projectRoot, relPath); } catch { alreadyTracked = true; }
    if (!alreadyTracked) continue; // first appearance in git history -- exempt (PO decision, candidate (b))
    let bootstrapExempt = false;
    try { bootstrapExempt = isTrustAnchorBootstrapUpgrade(projectRoot, relPath); } catch { bootstrapExempt = false; }
    if (bootstrapExempt) continue; // trust-anchor-only v1/v2/v3(no-anchor) -> v3(one-anchor) upgrade (PO decision, Option A)
    // C41 (Windows+Agy brownfield first-commit deadlock): when a repository has no committed trust anchor yet
    // (project/critical-human-proof.json absent at HEAD) and stages it for the first time together with the
    // byte-equal calibration pair (.claude/pipeline.json === project/pipeline.json), no override could ever be
    // signed against HEAD. Admit only that exact byte-equal first-onboarding pair; fail closed on any mismatch.
    if (relPath === ".claude/pipeline.json"
      && paths.includes(CRITICAL_HUMAN_PROOF_POLICY_PATH)
      && paths.includes("project/pipeline.json")
      && git(["cat-file", "-e", "HEAD:" + CRITICAL_HUMAN_PROOF_POLICY_PATH], projectRoot).status !== 0) {
      const stagedLegacy = gitBlob(projectRoot, ":.claude/pipeline.json");
      const stagedProject = gitBlob(projectRoot, ":project/pipeline.json");
      if (stagedLegacy !== null && stagedProject !== null && stagedLegacy.equals(stagedProject)) continue;
    }
    findings.push({ path: relPath, id: rule.id, reason: rule.reason });
  }

  if (findings.length === 0) {
    if (writerAdmitted.length > 0) { try { writerCommitConsume(projectRoot, writerAdmitted); } catch { /* the capability stays unspent */ } }
    return;
  }

  // C20 G20-46: the calibration tiers of a ready set-phase/configure-verify transition are admitted only as their own commit
  // (the exact-set rule above stays). When they are the ONLY protected findings, other paths are staged with them and that
  // transition is ready, the repair is to commit them alone -- never a human override signature (a live run spent one).
  const calibrationOnly = findings.every((finding) => VERIFY_CALIBRATION_PATHS.includes(finding.path)
    && (finding.id === "GS-10" || finding.id === "GS-11"));
  const otherStaged = paths.filter((path) => !VERIFY_CALIBRATION_PATHS.includes(path));
  if (calibrationOnly && otherStaged.length > 0) {
    let readyPaths = null;
    try {
      const fs = await import("node:fs");
      const calibration = JSON.parse(fs.readFileSync(resolve(projectRoot, VERIFY_CALIBRATION_PATHS[0]), "utf8"));
      const { inspectCurrentCalibrationVerifyReady } = await import(pathToFileURL(resolve(PLUGIN_LIB_DIR, "calibration-verify-commit-transition.mjs")).href);
      const ready = inspectCurrentCalibrationVerifyReady({ rootDir: projectRoot, verifyCommand: calibration?.verify });
      if (ready?.ok === true && Array.isArray(ready.paths) && findings.every((finding) => ready.paths.includes(finding.path))) readyPaths = ready.paths;
    } catch { readyPaths = null; }
    if (readyPaths !== null) {
      // Not block(): its footer hands the commit to a human operator, and this refusal has an agent repair.
      process.stderr.write([
        "BLOCKED (agent-pipeline pre-commit hook): the verification tiers " + readyPaths.join(", ") + " are admitted without any human step, but only as their own commit; " + otherStaged.length + " other path(s) are staged with them.",
        "Repair (agent, no PO step): git restore --staged -- " + otherStaged.join(" "),
        "then commit with git commit -F and a message file under scratch/: subject chore: configure project verification (chore: replace project verification command when configure-verify --replace wrote them), a blank line, then the trailer lines AI-Assisted: true and Dispatch: stage-0 (elephant)   (exactly " + readyPaths.join(" ") + " staged)",
        "then stage and commit the other path(s) in a separate commit. No human-guard-override signature is needed for this.",
      ].join("\\n") + "\\n");
      process.exitCode = 1;
      return;
    }
  }

  // AC-258: before refusing, consume an armed commit-scoped capability (admit once) or seed /
  // re-print the signing course. Any fault inside degrades to the plain refusal below.
  let override = { admit: false, lines: [] };
  try { override = await commitOverrideCourse(projectRoot, commonDir, findings); } catch { override = { admit: false, lines: [] }; }
  if (override.admit === true) {
    if (writerAdmitted.length > 0) { try { writerCommitConsume(projectRoot, writerAdmitted); } catch { /* the capability stays unspent */ } }
    return;
  }

  block([
    \`\${findings.length} staged path(s) are protected and carry no matching consumed human-guard-override capability:\`,
    ...findings.map((finding) => \`  - \${finding.id} \${finding.path}: \${finding.reason}\`),
    "Why: this is the git-level backstop for guard-testpath.mjs / guard-gate-strength.mjs -- it exists because a spawned process (a different interpreter, a shelled-out redirect) can write these paths without ever crossing a PreToolUse hook boundary; this commit boundary is the one such a process cannot walk around.",
    ...writerNotes.filter((note) => findings.some((finding) => finding.path === note.path)).map((note) => note.text),
    ...override.lines,
  ]);
}

// Guarded like plugins/pipeline-core/lib/entrypoint.mjs's isDirectInvocation() (not imported
// here so this generated file stays standalone/self-contained): only runs main() when this
// exact file is the process entry point, so a test harness can \`import()\` it to reach its pure
// exported helpers without a live side effect of import alone.
function isDirectlyInvoked() {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return fileURLToPath(import.meta.url) === resolve(argv1);
  } catch {
    return false;
  }
}
if (isDirectlyInvoked()) {
  main().catch((error) => {
    block([\`this hook's own evaluation faulted before producing a verdict (\${error?.name ?? "Error"}).\`]);
  });
}
`;
}

/** Read-only: what an install would do, without writing anything. A hook actually present on
 * disk always wins over a decline record (checked first, below) -- a stale decline marker left
 * over from before an install, or from before a foreign hook was placed, must never suppress
 * reporting what is really there now. Byte-for-byte the same shape as pre-push-hook-install.mjs's
 * own `planInstall`. */
export function planInstall({ rootDir, pluginLibDir = DEFAULT_PLUGIN_LIB_DIR, pluginHooksDir = DEFAULT_PLUGIN_HOOKS_DIR, pluginScriptsDir = DEFAULT_PLUGIN_SCRIPTS_DIR, inspectSource } = {}) {
  const paths = resolveGitPaths(rootDir);
  if (!paths) return { status: "repository-unresolved" };
  const { commonDir, hookPath } = paths;
  const marker = readMarker(commonDir);
  if (existsSync(hookPath) && !marker) {
    return { status: "foreign-hook-present", hookPath };
  }
  if (existsSync(hookPath) && marker) {
    let current;
    try {
      current = readFileSync(hookPath, "utf8");
    } catch {
      return { status: "foreign-hook-present", hookPath };
    }
    if (sha256(current) !== marker.hookSha256) {
      return { status: "foreign-hook-present", hookPath, detail: "existing hook was modified after this installer wrote it" };
    }
    // HOOKREFRESH-S1: same currentness reading as pre-push (lib/hook-currentness.mjs). Detection
    // only: `current` / `updateRequired` are reported, nothing is written and the marker is unchanged.
    // `inspectSource` is optional (HOOKREFRESH-S1c): a caller planning several hooks passes one shared inspector.
    const currentness = assessHookCurrentness({ recordedPluginLibDir: marker.pluginLibDir, pluginLibDir, inspectSource });
    return { status: "ready-to-upgrade", hookPath, commonDir, pluginLibDir, pluginHooksDir, pluginScriptsDir, ...currentness };
  }
  const decline = readDeclineMarker(commonDir);
  if (decline) {
    return { status: "declined", hookPath, commonDir, pluginLibDir, pluginHooksDir, pluginScriptsDir, declinedAt: decline.declinedAt };
  }
  return { status: "ready", hookPath, commonDir, pluginLibDir, pluginHooksDir, pluginScriptsDir };
}

/** Writes the hook, its impl file, and the install marker. Refuses (never overwrites) a hook
 * this installer did not write -- see `planInstall` above for the exact check. */
export function applyInstall({ rootDir, pluginLibDir = DEFAULT_PLUGIN_LIB_DIR, pluginHooksDir = DEFAULT_PLUGIN_HOOKS_DIR, pluginScriptsDir = DEFAULT_PLUGIN_SCRIPTS_DIR, onProgress, timeBudgetMs } = {}) {
  const plan = planInstall({ rootDir, pluginLibDir, pluginHooksDir, pluginScriptsDir });
  if (plan.status === "repository-unresolved") return { status: "repository-unresolved" };
  if (plan.status === "foreign-hook-present") return { status: "refused-foreign-hook", hookPath: plan.hookPath, detail: plan.detail };

  const { hookPath, commonDir } = plan;
  const snapshotState = join(commonDir, "agent-pipeline", "pre-commit-hook");
  ensureHardenedPrivateDirectory(commonDir, snapshotState);
  const runtimeSnapshot = publishGitHookRuntimeSnapshot({ pluginLibDir, stateDir: snapshotState, onProgress, timeBudgetMs });
  const sourcePluginLibDir = pluginLibDir;
  pluginLibDir = join(runtimeSnapshot.root, "lib");
  pluginHooksDir = join(runtimeSnapshot.root, "hooks");
  pluginScriptsDir = join(runtimeSnapshot.root, "scripts");
  const impl = implPath(commonDir);
  const implContent = decorateInstalledImpl(renderImpl({ pluginLibDir, pluginHooksDir, pluginScriptsDir, sourcePluginLibDir, rootDir }), pluginLibDir, runtimeSnapshot.deadline);
  const shimContent = renderShim(impl);

  ensureHardenedPrivateDirectory(commonDir, snapshotState);
  writeFileSync(impl, implContent, { encoding: "utf8", mode: 0o600 });
  writeFileSync(hookPath, shimContent, { encoding: "utf8", mode: 0o700 });
  chmodSync(hookPath, 0o755);

  const marker = {
    schema: MARKER_SCHEMA,
    installerVersion: INSTALLER_VERSION,
    installedAt: new Date().toISOString(),
    hookPath,
    implPath: impl,
    pluginLibDir,
    pluginHooksDir,
    pluginScriptsDir,
    hookSha256: sha256(shimContent),
    implSha256: sha256(implContent),
  };
  writeFileSync(markerPath(commonDir), `${JSON.stringify(marker, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  try { pruneSupersededGitHookRuntimeSnapshots({ stateDir: snapshotState, keepManifestSha256: runtimeSnapshot.manifestSha256 }); } catch { /* best-effort; active install already succeeded */ }

  return { status: "installed", hookPath, implPath: impl, markerPath: markerPath(commonDir) };
}

// Read by the script's own plan/apply decline and removal verbs, which stay in scripts/pre-commit-hook-install.mjs.
export { sha256, resolveGitPaths, markerPath, implPath, declineMarkerPath, readMarker };
