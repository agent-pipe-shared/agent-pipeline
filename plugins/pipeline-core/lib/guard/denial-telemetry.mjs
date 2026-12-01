// SPDX-License-Identifier: SUL-1.0
// Guard module "denial-telemetry" (layer 5), split out of guard-lifecycle-ready.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderProjectOnboardingAction } from "../project-onboarding-v3.mjs";
import { observeReturnedActionDenial, resetLifecycleDenial } from "../lifecycle-denial-loop.mjs";
import { createRequire } from "node:module";
import { resolveGitCommonDir } from "../guard-dispatch-budget-core.mjs";
import { ensureAgentPipelineRoot, ensureHardenedPrivateDirectory } from "../hardened-private-directory.mjs";
import { REPAIR_MAP_SCRIPT } from "./constants.mjs";
import { GRAMMAR_DENIAL_GUIDANCE, READ_COMMAND_UNSUPPORTED_CODE } from "./grammar-denials.mjs";
import { verdict } from "./verdict.mjs";
import { lifecycleSubagentIdentity } from "./bootstrap-receipt.mjs";
import { observedOnboardingCommandMatch } from "./command-catalogue.mjs";

/**
 * NVA-B-DENIALTRIM / NVA-B-TRIMKEY: the private, per-denial-class "have we already printed
 * the full grammar listing once for this reader" record, under the same
 * `<git-common-dir>/agent-pipeline/` tree bootstrapReceiptDir() above uses -- never under
 * `scratch/` or the working tree (that private tree is already agent-write-refused as
 * pipeline-owned state, the identical reasoning bootstrapReceiptDir()'s own header states).
 *
 * NOT keyed purely on `session_id`, and deliberately NOT full parity with
 * bootstrapReceiptPath()'s pure per-agentId keying either -- see denialClassesScopeKey()
 * immediately below for what it actually is: per-agent when a dispatched subagent is
 * resolvable, per-session_id for everything else (the orchestrator itself, and any
 * unresolved/invalid identity).
 */
function guardDenialClassesDir(commonDir) {
  return join(commonDir, "agent-pipeline", "guard-denial-classes");
}

/**
 * WIN-AP-S4 (Ruling 141): the only place this module creates the private tree. The root
 * `<common>/agent-pipeline` goes through the one hardened entry point and the `guard-denial-classes` child
 * is created owner-private beneath it, instead of by a recursive mkdir that handed each new segment the
 * parent's permissions (a world-readable root on POSIX, an inherited foreign-ACE DACL on native Windows).
 * The `mkdirSyncFn` seam is passed through; a refusal lands in the caller's existing fail-open `catch`.
 */
function ensureGuardDenialClassesDir(commonDir, mkdirSyncFn) {
  const { path: privateRoot } = ensureAgentPipelineRoot(commonDir, { mkdir: mkdirSyncFn });
  ensureHardenedPrivateDirectory(privateRoot, guardDenialClassesDir(commonDir), { mkdir: mkdirSyncFn });
}

function guardDenialClassesPath(commonDir, scopeKey) {
  return join(guardDenialClassesDir(commonDir), `${scopeKey}.json`);
}

/**
 * NVA-B-TRIMKEY (backlog/items/2026-09-01-the-denial-trim-state-is-keyed-per-session-not-per-
 * agent-as-its-comment-claims.md): the scope key isFirstDenialThisScope() persists state
 * under.
 *
 * Measured live, this dispatch, against this repository's own running harness (method:
 * dispatched as a subagent, then cross-checked THREE already-live, session_id/agentId-keyed
 * state trees this file and its siblings already write to on every real call --
 * `.claude/.stop-suggest-<session_id>.json` (stop-suggest.mjs), the bootstrap-receipt gate,
 * and guard-dispatch-budget.mjs's per-agent counter file -- rather than reading source and
 * assuming; see that backlog item's own resolution note for the full method and observation):
 * a dispatched subagent's PreToolUse (and Stop-hook) payloads carry the orchestrating
 * session's OWN `session_id`, unchanged -- a subagent is never assigned one of its own.
 * `.claude/.stop-suggest-<session_id>.json` exists ONLY for top-level orchestrating sessions,
 * never for any of the dozens of subagent dispatches observed under them, and the
 * orchestrator's own marker file was freshly rewritten DURING this very dispatch's turns.
 *
 * Keying purely on `session_id` therefore let a freshly dispatched subagent's FIRST denial of
 * a class render TRIMMED whenever its orchestrator (or a sibling subagent dispatched earlier
 * in the same session) had already triggered that class -- defeating the trim's own
 * requirement that the first denial of a class renders in full, for exactly the reader who
 * most needs it: a fresh-context subagent has no prior denial of its own to remember.
 *
 * The fix scopes state per DISPATCHED AGENT when subagentIdentity() resolves one -- the same
 * agentId bootstrapReceiptPath() already keys on (NVA-BOOTRECEIPT-1) -- falling back to
 * `session_id` for every shape that is not a resolved subagent:
 *  - the orchestrator itself has no agentId of its own, and legitimately keeps ONE
 *    session-wide trim scope across its own repeated denials -- this is unchanged behaviour,
 *    not a new gap;
 *  - an unresolved or invalid identity has no reliable per-agent key either; `session_id`
 *    stays the best available scope, and the worst case, exactly as before, is only ever
 *    extra full-text output, never a wrongly-trimmed denial.
 */
function denialClassesScopeKey(input, dependencies) {
  const identity = lifecycleSubagentIdentity(input, dependencies);
  if (identity.kind === "subagent" && typeof identity.agentId === "string" && identity.agentId !== "") {
    return `agent-${identity.agentId}`;
  }
  if (typeof input?.session_id === "string" && input.session_id !== "") return input.session_id;
  // Candidate 31 (B1): the Antigravity adapter payload carries the host's conversation id and no session_id, so without this
  // fallback the trim never fired there. The id passes the same check as resetDenialClassesForSession(). A governed native
  // child may share its parent's conversation id (NOT established), so it keeps no key: full text every time, never a wrong trim.
  return conversationScopeKey(input);
}

function conversationScopeKey(input) {
  const conversation = input?.antigravity_conversation_id;
  if (typeof input?.native_child_cwd === "string" || !isPlainScopeId(conversation)) return null;
  return conversation;
}

// C31c (cloud review of candidate 31): no Antigravity hook reports a compaction or a resume (all five were read: start hint, bootstrap lock, pretool guard, stop hook, slicing hint), so a conversation-keyed
// scope cannot be reset when its context window is cut. A heuristic bounds it instead: the grammar listing printed to an Antigravity conversation is presumed gone from its context after this long and
// the next listing refusal prints it in full again. The clock is the time of the last FULL listing (`listingAtMs` in the scope's state file), never the file's mtime, which moves whenever a new class
// is recorded. It only ever adds output (fail-open); the session-keyed Claude scope is reset by its compaction hook and is untouched.
const ANTIGRAVITY_LISTING_WINDOW_MS = 30 * 60 * 1000;

function isPlainScopeId(value) {
  return typeof value === "string" && /^[A-Za-z0-9._-]{1,128}$/u.test(value) && !value.startsWith("agent-");
}

// Candidate 31 (B1): the four codes that print the complete grammar listing share ONE class. Once any of them printed it in a
// scope, the others render the short form. The stored value stays the raw code (no new key shape); READ_SCOPE and credential
// refusals are not in this set and keep their own behaviour.
const GRAMMAR_LISTING_CODES = [READ_COMMAND_UNSUPPORTED_CODE, ...Object.keys(GRAMMAR_DENIAL_GUIDANCE)];

/**
 * NVA-B-DENIALTRIM / NVA-B-TRIMKEY: true on the first denial of `classKey` (a grammar-denial
 * `code`) within one scope (see denialClassesScopeKey() above -- per resolved subagent, or
 * per session_id, or per Antigravity conversation id, when no subagent identity resolves); false once that same class has already
 * been recorded seen for that same scope. Candidate 31 (B1): the four codes that print the complete grammar listing
 * (GRAMMAR_LISTING_CODES) are ONE class for this answer -- false once any of them was recorded in the scope. Consulted ONLY on an actual denial (never on an
 * admitted/lifted command) by the two grammar-denial call sites in
 * evaluateLifecycleReadyGuard() below, and only within their `if (!route.admitted)` branch.
 *
 * This is a token-cost trim, never a correctness gate -- every failure mode below fails open
 * to `true` (the full-length rendering), so a broken or unresolvable state store can only ever
 * cost extra output, never silently drop an actionable denial down to the short form:
 *  - no resolvable scope key at all (neither a resolved subagent's agentId, nor a usable
 *    `session_id` -- a non-string or empty `session_id` is treated as
 *    absent, as everywhere else in this guard);
 *  - no resolvable `<git-common-dir>` (mirrors evaluateBootstrapReceiptGate()'s own
 *    fail-open-on-null-commonDir semantics);
 *  - any read, parse, mkdir, or write error against the per-scope state file.
 */
export function isFirstDenialThisScope(input, root, classKey, dependencies) {
  return denialFirstOccurrences(input, root, classKey, dependencies).listing;
}

/**
 * The same single read-and-record as isFirstDenialThisScope(), with BOTH answers (C31c, cloud review of candidate 31): `listing` is the shared-class answer (true only while no code of the
 * grammar-listing class has printed in this scope: it picks the full or the short grammar listing) and `own` answers the human-override text: true until that text has actually been
 * printed once in this scope (`overrideShown` in the store, set when a call passes `overrideOffered`, i.e. the route carries override text), whatever the code. The two differ after a
 * read-spelling refusal, which prints the listing but offers no override: the later redirect or operator refusal gets the short listing and still the FULL signing instructions. A refusal that
 * offers no override (a typed retry action instead) does not count as having shown it either. One call, because the first call records and a second call would read it back as seen.
 */
export function denialFirstOccurrences(input, root, classKey, dependencies, { overrideOffered = false } = {}) {
  const full = { listing: true, own: true };
  const scopeKey = denialClassesScopeKey(input, dependencies);
  if (!scopeKey) return full;
  const commonDir = (dependencies.resolveGitCommonDirFn ?? resolveGitCommonDir)(root, dependencies);
  if (commonDir === null) return full; // nowhere safe to persist -- fail open, full text every time
  const existsSyncFn = dependencies.existsSyncFn ?? existsSync;
  const readFileSyncFn = dependencies.readFileSyncFn ?? readFileSync;
  const writeFileSyncFn = dependencies.writeFileSyncFn ?? writeFileSync;
  const mkdirSyncFn = dependencies.mkdirSyncFn ?? mkdirSync;
  const statePath = guardDenialClassesPath(commonDir, scopeKey);
  try {
    const nowMs = (dependencies.nowMsFn ?? Date.now)();
    const conversationScoped = scopeKey === conversationScopeKey(input);
    let seenClasses = [];
    let listingAtMs = null;
    let overrideShown = false;
    if (existsSyncFn(statePath)) {
      const parsed = JSON.parse(readFileSyncFn(statePath, "utf8"));
      if (Array.isArray(parsed?.seenClasses)) seenClasses = parsed.seenClasses;
      if (Number.isFinite(parsed?.listingAtMs)) listingAtMs = parsed.listingAtMs;
      overrideShown = parsed?.overrideShown === true;
    }
    // A conversation-keyed scope whose last full listing is older than the window, from the future, or of unknown age (a file written before the clock existed) forgets what it has seen.
    if (conversationScoped && seenClasses.length > 0
      && !(listingAtMs !== null && nowMs >= listingAtMs && nowMs - listingAtMs <= ANTIGRAVITY_LISTING_WINDOW_MS)) {
      seenClasses = [];
      listingAtMs = null;
      overrideShown = false;
    }
    const listingClass = GRAMMAR_LISTING_CODES.includes(classKey);
    const classIsNew = !seenClasses.includes(classKey);
    const listing = listingClass ? !seenClasses.some((seen) => GRAMMAR_LISTING_CODES.includes(seen)) : classIsNew;
    const own = !overrideShown;
    const nowShown = overrideShown || (overrideOffered && own);
    if (!classIsNew && nowShown === overrideShown) return { listing, own };
    ensureGuardDenialClassesDir(commonDir, mkdirSyncFn);
    const updated = {
      schema: "pipeline.guard-denial-classes-seen.v1",
      seenClasses: classIsNew ? [...seenClasses, classKey] : seenClasses,
      ...(conversationScoped ? { listingAtMs: listing && listingClass ? nowMs : listingAtMs } : {}),
      ...(nowShown ? { overrideShown: true } : {}),
    };
    writeFileSyncFn(statePath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
    return { listing, own };
  } catch {
    return full; // never let a state-store failure trim an actionable denial -- fail open
  }
}

/**
 * Candidate 28c (PO tile 2026-11-11, context baseline): the full grammar listing is printed once per
 * CONTEXT WINDOW, not once per session. A compaction drops the earlier full listing from the model's
 * context, so the post-compact re-ground hook calls this to forget which classes the orchestrating
 * session has seen; the next grammar denial in the new window prints the full listing again. Only the
 * session-keyed file of that session is removed (a dispatched subagent keeps its own agent-keyed file).
 * Never throws: a missing file, an unusable session id or an unresolvable common dir is a no-op.
 */
export function resetDenialClassesForSession(sessionId, root, dependencies = {}) {
  if (!isPlainScopeId(sessionId)) return "skipped";
  try {
    const commonDir = (dependencies.resolveGitCommonDirFn ?? resolveGitCommonDir)(root, dependencies);
    if (commonDir === null) return "skipped";
    const statePath = guardDenialClassesPath(commonDir, sessionId);
    if (!(dependencies.existsSyncFn ?? existsSync)(statePath)) return "absent";
    (dependencies.rmSyncFn ?? rmSync)(statePath, { force: true });
    return "reset";
  } catch {
    return "skipped";
  }
}

/**
 * ADR-0059 Decision 5 / NOVA-LCR-HGO-2: everything below -- the LAUNCH_SCRIPT
 * external-restart refusal and the onboarding-readiness gate (denial code
 * GUARD-LIFECYCLE-NOT-READY) -- stays outside HGO's authority no matter how the
 * shell-grammar objection above was resolved. This function is the exact tail of
 * evaluateLifecycleReadyGuard() that used to be unreachable once a grammar capability
 * was consumed (verdict(0) returned immediately at the grammar check itself); it is now
 * called unconditionally so a lifted command is admitted only if these checks also
 * admit it. Its own logic is otherwise unchanged.
 */
// Telemetry never changes an admission/refusal. Only exact currently offered
// commands reach the counter; answer placeholders and unrelated attempts do not.
function lifecycleLoopScope(input, dependencies) {
  const identity = lifecycleSubagentIdentity(input, dependencies);
  if (!["orchestrator", "subagent"].includes(identity.kind)) return null;
  return {sessionId: input.session_id, agentId: identity.kind === "subagent" ? identity.agentId : null};
}

// C74 W5: onboarding-continuity.mjs (a large import graph) is read at the first denial that needs it, not by every hook call (same synchronous pattern as lib/governance-scope.mjs).
let lazyReadOnboardingIntakeCheckpoint = null;
const readOnboardingIntakeCheckpoint = (options) => {
  if (lazyReadOnboardingIntakeCheckpoint === null) lazyReadOnboardingIntakeCheckpoint = createRequire(import.meta.url)("../onboarding-continuity.mjs").readOnboardingIntakeCheckpoint;
  return lazyReadOnboardingIntakeCheckpoint(options);
};

function lifecycleLoopState(observed, root, dependencies) {
  const checkpoint = (dependencies.readOnboardingIntakeCheckpointFn ?? readOnboardingIntakeCheckpoint)({
    rootDir: root, repositoryCapability: observed.repository?.mode ?? "local"});
  if (!["absent", "present"].includes(checkpoint.status)) throw new Error("intake observation unavailable");
  const index = observed.nextAction.argv.indexOf("--plan-sha256");
  return {
    sourceSha256: observed.runtime?.sourceSha256 ?? null,
    targetsSha256: observed.runtime?.targetsSha256 ?? null,
    barrierSha256: observed.runtime?.barrierSha256 ?? null,
    readbackSha256: observed.runtime?.readbackSha256 ?? null,
    stateSha256: observed.continuity?.stateSha256 ?? null,
    handoverSha256: observed.continuity?.handoverSha256 ?? null,
    historySha256: observed.continuity?.historySha256 ?? null,
    checkpointSha256: checkpoint.status === "present" ? checkpoint.sha256 : null,
    planSha256: index >= 0 ? observed.nextAction.argv[index + 1] : null,
  };
}

export function withLifecycleReturnedActionTelemetry(result, input, root, toolName, dependencies) {
  if (dependencies.runner !== "codex") return result;
  try {
    const scope = lifecycleLoopScope(input, dependencies);
    if (!scope) return result;
    const commonDir = (dependencies.resolveGitCommonDirFn ?? resolveGitCommonDir)(root, dependencies);
    if (!commonDir) return result;
    if (result.exitCode === 0) {
      (dependencies.resetLifecycleDenialFn ?? resetLifecycleDenial)({commonDir, scope});
      return result;
    }
    if (result.exitCode !== 2 || toolName !== "Bash" || !dependencies.lifecycleReturnedDenial
      || !result.stderr.startsWith("BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-LIFECYCLE-NOT-READY:")) return result;
    const match = observedOnboardingCommandMatch((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies);
    if (!match || match.observed.runner !== "codex" || match.observed.status !== dependencies.lifecycleReturnedDenial.status) {
      (dependencies.resetLifecycleDenialFn ?? resetLifecycleDenial)({commonDir, scope});
      return result;
    }
    const recorded = (dependencies.observeReturnedActionDenialFn ?? observeReturnedActionDenial)({
      commonDir, scope, offeredActionMatches: true, state: lifecycleLoopState(match.observed, root, dependencies),
      reason: dependencies.lifecycleReturnedDenial.reason, status: match.observed.status,
      action: {kind: match.action.kind, executable: match.action.executable, argv: match.action.argv},
    });
    if (recorded?.code !== "GUARD-LIFECYCLE-RETURNED-ACTION-LOOP" || recorded.count !== 2) return result;
    const diagnostic = {schema: "pipeline.lifecycle-returned-action-loop.v1", code: recorded.code, count: 2,
      actionFingerprint: recorded.actionFingerprint, stateFingerprint: recorded.stateFingerprint,
      mutation: false, nextAction: {kind: "command", executable: process.execPath, argv: [REPAIR_MAP_SCRIPT], mutation: false, requiresConfirmation: false}};
    const recovery = renderProjectOnboardingAction(diagnostic.nextAction);
    return verdict(2, "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-LIFECYCLE-NOT-READY: "
      + `Pipeline session readiness remains ${match.observed.status}. The exact returned action was refused twice against the same observed bindings.\n`
      + "Stop retrying this mutation until the observed bindings change; run the read-only diagnosis and report this bounded loop to the PO.\n"
      + "Read-only diagnosis: " + recovery + "\n" + JSON.stringify(diagnostic) + "\n");
  } catch {
    return result; // missing identities, storage faults and invalid records never create a loop claim
  }
}
