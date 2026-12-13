#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { readTargetProtectedRootsAdvice, readToolScopeVerdict } from "../lib/guard/read-scope.mjs";
import { READ_TARGET_CODE, READ_TARGET_EXACT_FILE_ADVICE, nativeReadCredentialTargetDenialText } from "../lib/guard/grammar-denials.mjs";
import { isAllowedPassiveReadTarget, isCredentialReadTarget } from "../lib/passive-read-policy.mjs";
import { isSanctionedLifecycleCommand } from "./guard-lifecycle-ready.mjs";
import { consumeHumanGuardOverride, classifyNonLiftableGuardDenials, recordHumanGuardDenial } from "../lib/human-guard-override.mjs";
import { denialsDeclareNoOverride } from "../lib/human-guard-override-denial-footer.mjs";
import { USER_SOURCE_PATH, readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { boundedCopySafeCommand, placeholder } from "../lib/copy-safe-command.mjs";
import { nativeHookSessionId, rememberedNativeHookFailure, rememberNativeHookFailure } from "../lib/native-hook-failure-memory.mjs";
import { WHO_ACTS_NEXT_AUTHOR_REPAIR, WHO_ACTS_NEXT_EXTERNAL_OPERATOR } from "../lib/guard/po-commands.mjs";
import { commandIsGitPush } from "../lib/git-cmd.mjs";
import { classifyGhCommand } from "../lib/gh-cmd.mjs";
import { antigravityNativeDispatchInternals, verifyAntigravityNativeDispatch } from "../lib/antigravity-native-dispatch-coordinator.mjs";
import { bareNativeType, decodeNativeInvokeArgs, evaluateNativeChildCall, evaluateNativeGoldfishParentCall, isNativeCodeWriterType, nativeBrainWriteRefusal, nativeBrowserVerifierWriteRefusal, nativeChildWriteRefusal, projectNativeChildInput, recordNativeChildWorktree, resolveNativeChildGovernance } from "../lib/agy-native-goldfish.mjs";
import { extractCriticVerdict, issueCriticSourceReturnFromMessage, observeAntigravityChildModels, recordCriticObservedModel } from "../lib/critic-source-return.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { evaluateParallelWaveGate, recordSplitWaveLaunches } from "../lib/parallel-wave-gate.mjs";
import { isShippedPipelineAgentType } from "../lib/dispatch-policy.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { nativeHookGovernanceAdmission } from "./hook-governance-admission.mjs";
import { evaluateSlicingGuard } from "./guard-slicing.mjs";
import { runAdapterGuard } from "../lib/adapter-guard-evaluate.mjs";
import { crossRepositoryDenialReason } from "../lib/current-session-artifact-export.mjs";
import { normalizeWin32DriveLetter } from "../lib/path-spelling.mjs";
import { HOOK_STARTED_AT, PLUGIN_ROOT, allow, antigravityGuardPayload, bootstrapBarrierDenialReason, commandDisclosureFields, deny, diagnostic, foreignAntigravityExportReason, handOffAntigravityHostContext, humanOverrideFailureFields, inspectScratchShellScript, isBootstrapReadCommand, isBootstrapSkillReadTarget, nativeDispatchPreparationGuidance, nativeReadTargets, normalizeAntigravityToolInput, readStdinBounded, recordAntigravityCloseConversation, recordHookChildWriteWitness, timedOutSpawnResult, withChildRecordLock } from "./antigravity-pretool-guard-core.mjs";

export { allow, antigravityGuardPayload, bootstrapBarrierConsumeCommand, bootstrapBarrierDenialReason, deny, foreignAntigravityExportReason, inspectScratchShellScript, isBootstrapReadCommand, isBootstrapSkillReadTarget, nativeReadTargets, normalizeAntigravityToolInput, recordAntigravityCloseConversation } from "./antigravity-pretool-guard-core.mjs";

// 17 / C45 (systemic Windows timeout headroom): the Antigravity manifest (hooks.json at the plugin root) gives this hook 120 s
// so Windows invoke_subagent -> guard-dispatch.mjs (snapshotPhysicalPluginRoot + registry lock) never hits ETIMEDOUT and leaves a dead lock;
// HOOK_BUDGET_MS sits at 110 s, LIFECYCLE_GUARD_BUDGET.capMs = Math.floor(HOOK_BUDGET_MS / 2) = 55 s, guard-dispatch = 90 s, guard-push = 30 s.
const HOOK_BUDGET_MS = 110_000;

const LIFECYCLE_GUARD_BUDGET = Object.freeze({
  capMs: Math.floor(HOOK_BUDGET_MS / 2),
  reserveMs: 6_000,
});

const NESTED_GUARD_BUDGETS = Object.freeze({
  "guard-lifecycle-ready.mjs": LIFECYCLE_GUARD_BUDGET, "guard-dispatch.mjs": { capMs: 90_000, reserveMs: 6_000 },
  "guard-push.mjs": { capMs: 30_000, reserveMs: 6_000 },
  "guard-gate-strength.mjs": { capMs: 30_000, reserveMs: 6_000 },
  default: { capMs: 15_000, reserveMs: 5_000 },
});

function remainingBudgetMs(reserveMs = 0) {
  return HOOK_BUDGET_MS - (Date.now() - HOOK_STARTED_AT) - reserveMs;
}

function boundedSpawn(executable, args, options, { capMs, reserveMs }) {
  const available = remainingBudgetMs(reserveMs);
  if (available <= 0) return timedOutSpawnResult();
  return spawnSync(executable, args, {
    ...options,
    timeout: Math.max(1, Math.min(capMs, available)),
  });
}

/**
 * One guard through the shared helper (ADR-0127 addendum, item 1): in this process when the guard exposes an evaluator, otherwise through
 * boundedSpawn exactly as before. Same budget either way; the result has the shape boundedSpawn returns.
 */
async function runBoundedGuard(guardName, extraArgs, { root, env, input, runner = null }, budget) {
  const available = remainingBudgetMs(budget.reserveMs);
  if (available <= 0) return timedOutSpawnResult();
  return runAdapterGuard({
    guardFile: guardName, raw: input, projectRoot: root, env, runner, timeoutMs: Math.max(1, Math.min(budget.capMs, available)),
    spawnGuard: () => boundedSpawn(process.execPath, [fileURLToPath(new URL(`./${guardName}`, import.meta.url)), ...extraArgs], {
      cwd: root, env, encoding: "utf8", input,
    }, budget),
  });
}

/**
 * C66 WP-12 (S4 change C, Antigravity half). Read-only, bounded and advisory: when a call is refused AGY-NATIVE-ARTIFACT-MISSING, find the ONE
 * prepared, unexpired artifact of this repository whose entries equal the call's except for the Prompt and say which digest it expected, which
 * it received and where the two first differ. Never consumes or renames an artifact, never prints prompt text, and any failure returns "" so
 * the refusal keeps today's text.
 */
function nativePromptMismatchHint(root, nativeSubagents, callShape) {
  try {
    const physicalRoot = realpathSync(resolve(root));
    const commonDir = resolveGitCommonDir(physicalRoot);
    if (commonDir === null) return "";
    const { artifactDirectory, sha256 } = antigravityNativeDispatchInternals;
    const directory = artifactDirectory(commonDir);
    const prefix = `${sha256(physicalRoot)}-`;
    const withoutPrompt = ({ Prompt, ...rest }) => JSON.stringify(rest);
    const matches = [];
    for (const name of readdirSync(directory).filter((entry) => entry.startsWith(prefix) && entry.endsWith(".json")).slice(0, 64)) {
      const path = join(directory, name);
      if (statSync(path).size > 1024 * 1024) continue;
      const { artifactSha256, ...body } = JSON.parse(readFileSync(path, "utf8"));
      const prepared = body.nativeSubagents;
      if (sha256(JSON.stringify(body)) !== artifactSha256 || body.callShape !== callShape || !(body.expiresAtEpochMs >= Date.now())
        || !Array.isArray(prepared) || prepared.length !== nativeSubagents.length
        || !prepared.every((entry, index) => withoutPrompt(entry) === withoutPrompt(nativeSubagents[index]))) continue;
      const differing = prepared.map((entry, index) => ({ entry, index })).filter(({ entry, index }) => entry.Prompt !== nativeSubagents[index].Prompt);
      if (differing.length > 0) matches.push(differing);
    }
    if (matches.length !== 1) return "";
    return matches[0].slice(0, 5).map(({ entry, index }) => {
      const expected = String(entry.Prompt);
      const received = String(nativeSubagents[index].Prompt);
      let offset = 0;
      while (offset < expected.length && offset < received.length && expected[offset] === received[offset]) offset += 1;
      return `Prompt check, entry ${index} (${entry.TypeName}): the prepared Prompt is ${expected.length} characters, sha256 ${sha256(expected)}; the Prompt received is ${received.length} characters, sha256 ${sha256(received)}; they first differ at character ${offset}. Pass the prepared Prompt byte for byte (the invocation of the prepared answer). To retype nothing, prepare with a request that names promptFile: the prepare step then reads the Prompt from that file.`;
    }).join("\n");
  } catch { return ""; }
}

process.on("uncaughtException", (error) => {
  deny("Antigravity PreToolUse guard failed internally; pipeline guards fail closed.", {
    code: "adapter-uncaught",
    fields: { name: error?.name, code: error?.code },
  });
});

process.on("unhandledRejection", (reason) => {
  deny("Antigravity PreToolUse guard failed internally; pipeline guards fail closed.", {
    code: "adapter-unhandled-rejection",
    fields: { name: reason?.name, code: reason?.code },
  });
});

// PO decision D87 (kept) and D96 (2026-10-22: reading outside the repository is allowed except for credentials): the
// credential-root decision is NOT restated here, and neither is any outside-the-project rule. It is the one the Claude native
// Read lane and the shell-read grammar already use -- readToolScopeVerdict (lib/guard/read-scope.mjs)
// for a file, and isAllowedPassiveReadTarget (lib/passive-read-policy.mjs, the same function that
// verdict bottoms out in, with its single PASSIVE_READ_CREDENTIAL_ROOTS list) for directory and search
// operands. Both resolve a relative operand against the project root and check the lexical AND the
// physical (symlink-resolved) identity.
// C19C-W169 (W5): the same alternative and protected-roots statement the Claude native lane prints (read-scope.mjs), on the first line's code unchanged.
const NATIVE_READ_TARGET_DENIAL = `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${READ_TARGET_CODE}: use an exact passive path outside protected credential roots.\n`
  + `${READ_TARGET_EXACT_FILE_ADVICE}\n${readTargetProtectedRootsAdvice()}`;

/** null when the target is admitted, otherwise the agent-visible denial text. */
export function nativeReadTargetRefusal(target, projectRoot, workspaceRoots = []) {
  if (target.malformed) return NATIVE_READ_TARGET_DENIAL;
  // K96 (PO decision 2026-10-23, rows 6/16, M5, with M7): a credential TARGET is refused with the typed GUARD-READ-CREDENTIAL-TARGET code
  // and its repair, the same code and classification (passive-read-policy's isCredentialReadTarget) the shell lane uses. Every other
  // refusal below keeps its own code.
  if (isCredentialReadTarget(target.value, {
    rootDir: projectRoot, recursive: target.kind === "content", directoryListing: target.kind === "listing",
  })) return nativeReadCredentialTargetDenialText().trimEnd();
  if (target.kind === "file") {
    const verdict = readToolScopeVerdict({ tool_name: "Read", tool_input: { file_path: target.value } }, projectRoot, {});
    return verdict.exitCode === 0 ? null : (String(verdict.stderr).trim() || NATIVE_READ_TARGET_DENIAL);
  }
  const allowed = isAllowedPassiveReadTarget(target.value, {
    rootDir: projectRoot,
    ...(target.kind === "content" ? { recursive: true } : { directoryListing: true }),
    additionalRecursiveRoots: workspaceRoots,
  });
  return allowed ? null : NATIVE_READ_TARGET_DENIAL;
}

const CRITIC_NAMES = new Set(["critic", "critic-high-risk"]);
const isCriticName = (value) => typeof value === "string" && CRITIC_NAMES.has(bareNativeType(value).trim().toLowerCase());

/**
 * G20-41 (AC-108): the Critic CHILD's final `send_message` to its parent issues the Source return record. The child is recognised only through facts the
 * runner wrote: its own conversationId in the payload (and an artifact directory of that same name), the host's descriptor under the PARENT's brain
 * directory (`attributed`, from evaluateNativeChildCall) naming the Critic by type or role, and a Recipient equal to the parent the DESCRIPTOR names --
 * never a value the Message supplies beyond the verdict itself. Anything else is `not-applicable` (a silent no-op). Never throws;
 * the hook fires twice per call (child worktree cwd, main repository cwd) and the record is created exclusively, so the second firing is `already-issued`.
 * @returns {{ status: string, packetId?: string }}
 */
export function issueAntigravityCriticReturn(input, attributed, { nowMs = Date.now() } = {}) {
  try {
    if (input?.toolCall?.name !== "send_message" || attributed === null || typeof attributed !== "object") return { status: "not-applicable" };
    if (!isCriticName(attributed.typeName) && !isCriticName(attributed.role)) return { status: "not-applicable" };
    const args = decodeNativeInvokeArgs(input.toolCall.args ?? {});
    if (typeof args?.Message !== "string") return { status: "not-applicable" };
    if (typeof input.artifactDirectoryPath !== "string" || basename(input.artifactDirectoryPath) !== attributed.childConversationId) return { status: "not-applicable" };
    if (args.Recipient !== attributed.parentConversationId) {
      // C68 D1 (A7): the child is bound by the parent id the HOST observed (its descriptor under the parent's brain directory), never by an id it types. A verdict sent to another Recipient (or none) is refused here with the
      // observed id, so the child retries with the right one; before, the send went through unrecorded and the round finalized as caller-authored-fallback. Stateless: both firings of the hook for one call agree.
      return typeof attributed.parentConversationId === "string" && attributed.parentConversationId !== "" && extractCriticVerdict(args.Message) !== null
        ? { status: "recipient-mismatch", refuse: true, observedParent: attributed.parentConversationId, sentRecipient: typeof args.Recipient === "string" ? args.Recipient : null }
        : { status: "not-applicable" };
    }
    // The packet lives in the repository's common git directory; every workspace of the child (its worktree, then the main repository) resolves to the same one.
    const workspaces = (Array.isArray(input.workspacePaths) ? input.workspacePaths : []).filter((value) => typeof value === "string" && value.trim() !== "");
    let commonDir = null;
    for (const workspace of workspaces) { commonDir = resolveGitCommonDir(workspace); if (commonDir !== null) break; }
    if (commonDir === null) return { status: "unavailable" };
    const result = issueCriticSourceReturnFromMessage({ commonDir, runner: "antigravity", text: args.Message, nowMs, child: attributed.childConversationId, stepIdx: input.stepIdx });
    if (result.status === "issued" || result.status === "already-issued") {
      const models = observeAntigravityChildModels(input.artifactDirectoryPath);
      if (models.length > 0) recordCriticObservedModel({ commonDir, packetId: result.packetId, models, nowMs, entryId: result.entryId ?? null });
    }
    return result;
  } catch { return { status: "unavailable" }; }
}

/** C68 D1 (A7): the refusal a Critic child gets when its verdict goes to a Recipient other than the parent the host observed; it names the observed id so the retry binds the round to the real parent. */
export const criticReturnRecipientDenial = ({ observedParent, sentRecipient }) => `BLOCKED (Antigravity Critic return): CRITIC-RETURN-RECIPIENT-MISMATCH: your verdict was addressed to ${sentRecipient === null ? "no Recipient" : `the conversation ${sentRecipient}`}, but the host observed your parent conversation as ${observedParent}. Send the same message again with Recipient set to exactly ${observedParent}: a verdict sent anywhere else cannot be bound to its review packet, so the round would be recorded as authored by the calling agent. Nothing was recorded for this send.`;

/** C21B: the one refusal a Critic child gets when its message to the parent carries no verdict while its packet waits for one. */
export const CRITIC_VERDICT_REQUIRED_DENIAL = "BLOCKED (Antigravity Critic return): CRITIC-VERDICT-JSON-REQUIRED: this message to your parent carries no machine-readable verdict that holds together (pass may be true only when no finding is blocker or major, briefing_violations is empty and trajectory_verdict is consistent), so the review cannot be bound to its packet and the feature close would need a PO signature. Send the same report again and end it with one fenced json block holding exactly the keys findings, deliberately_not_flagged, trajectory_verdict, trajectory_evidence, briefing_violations and pass (each finding: gap, risk, severity blocker|major|minor, evidence, spec_ref; trajectory_verdict: consistent|inconsistent|not verifiable). If you cannot state a verdict, send your message unchanged: this refusal happens once.";

// The Contamination Rule's trigger words for a Critic dispatch prompt (Hardening Layer below). Exported so the generators of Critic
// prompt lines (critic-dispatch-preflight.mjs) can be tested against the same rule: an Antigravity greenfield run on 2026-11-10 was
// refused after pasting the generated lines, because one of them said "security review".
export const CRITIC_DISPATCH_PROSE = /(?<![\w-])(you are|please|examine|look at|review)\b/i;

// In a Git worktree `.git` is a pointer file: the private state lives under the Git common directory (C68 S1).
function privateGitDir(root) {
  const dotGit = join(root, ".git");
  return lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() ? (resolveGitCommonDir(root) ?? dotGit) : dotGit;
}

export async function runAntigravityPreToolGuard(rawInput) {
  // M4b: a native child in a branch worktree names the worktree FIRST in workspacePaths. The worktree is outside the project and carries no
  // governance marker, so every check below would see an ungoverned directory and allow the call (measured: even `git push origin main`).
  // A registered worktree is governed as its parent repository: confined to its own worktree first, then judged with every worktree path
  // mapped to the same relative path in the repository. A worktree-shaped directory that is NOT registered there is refused, never trusted.
  let parsedEarly = null;
  try { parsedEarly = JSON.parse(rawInput); } catch { parsedEarly = null; }
  // C41 (Windows drive-letter normalization): Antigravity on Windows may supply lowercase drive letters
  // in workspacePaths/cwd (`d:\...`) while Git and realpathSync return uppercase (`D:\...`). Normalize the
  // leading drive letter on win32 so downstream governance-scope and HGO root checks agree on the same root.
  if (process.platform === "win32" && parsedEarly !== null && typeof parsedEarly === "object") {
    let normalizedDrive = false;
    if (Array.isArray(parsedEarly.workspacePaths)) {
      const nextPaths = parsedEarly.workspacePaths.map((p) => normalizeWin32DriveLetter(p));
      if (nextPaths.some((p, i) => p !== parsedEarly.workspacePaths[i])) {
        parsedEarly.workspacePaths = nextPaths;
        normalizedDrive = true;
      }
    }
    if (typeof parsedEarly.cwd === "string") {
      const nextCwd = normalizeWin32DriveLetter(parsedEarly.cwd);
      if (nextCwd !== parsedEarly.cwd) { parsedEarly.cwd = nextCwd; normalizedDrive = true; }
    }
    if (normalizedDrive) rawInput = JSON.stringify(parsedEarly);
  }
  const childWorktree = parsedEarly !== null && typeof parsedEarly === "object" ? resolveNativeChildGovernance(parsedEarly) : { status: "not-worktree" };
  if (childWorktree.status === "unregistered") {
    deny(`BLOCKED (Antigravity native child): AGY-NATIVE-WORKTREE-UNREGISTERED: the workspace ${childWorktree.worktreeRoot} looks like a git worktree but ${childWorktree.reason}, so it cannot be governed as part of the project and borrows no authority from it. Repair: stop this child with manage_subagents (kill) and dispatch it again from the parent with Workspace: "branch"; the host then creates a worktree the project repository lists (git worktree list).`);
  }
  if (childWorktree.status === "governed") {
    const original = normalizeAntigravityToolInput(parsedEarly);
    const confinement = ["Edit", "Write", "Bash"].includes(original.toolName)
      ? nativeChildWriteRefusal(childWorktree, { filePath: original.filePath, cwd: original.toolName === "Bash" ? original.toolInput?.cwd : null }) : null;
    if (confinement !== null) deny(`BLOCKED (Antigravity native child): ${confinement}`);
    rawInput = JSON.stringify(projectNativeChildInput(parsedEarly, childWorktree));
  }
  const scopeAdmission = nativeHookGovernanceAdmission({ runner: "antigravity", rawInput });
  if (!scopeAdmission.requiresEnforcement) {
    if (scopeAdmission.destructiveDenial) deny(scopeAdmission.destructiveDenial);
    allow(); return;
  }
  let input;
  try { input = JSON.parse(rawInput); }
  catch { deny("Antigravity PreToolUse input is not valid JSON; pipeline guards fail closed."); }
  if (childWorktree.status !== "governed" && input !== null && typeof input === "object") delete input.nativeChildCwd;

  const normalized = normalizeAntigravityToolInput(input);
  if (input?.toolCall?.name === "invoke_subagent" && normalized.nativeShapeError) {
    deny(`BLOCKED (Antigravity dispatch preflight): ${normalized.nativeShapeError}: use only the declared TypeName/Role/Prompt/Model/Workspace flat fields or the Subagents batch field.`);
  }
  // G20-8 B: a hook call from a native CHILD is bound to its parent through the descriptor the host wrote and its resolved model is
  // checked (lib/agy-native-goldfish.mjs); every other check below still governs the child's call unchanged (M2/M7/M9).
  const nativeChild = evaluateNativeChildCall(input);
  if (!nativeChild.ok) deny(`BLOCKED (Antigravity native child): ${nativeChild.reason}`);
  // C68 D13 (F2 a): a governed code-writing child's worktree is recorded against the one armed dispatch of its parent, then offered to the Windows hardening predicate. Observation only: never a refusal.
  if (childWorktree.status === "governed" && nativeChild.attributed) {
    try {
      const recorded = await withChildRecordLock({ commonDir: dirname(dirname(childWorktree.adminDir)), childId: nativeChild.attributed.childConversationId,
        fn: () => recordNativeChildWorktree({ attributed: nativeChild.attributed, governed: childWorktree, modelCheck: nativeChild.modelCheck }) });
      if (!["not-applicable", "already-recorded", "record-in-progress"].includes(recorded.status)) diagnostic("agy-child-worktree", { status: recorded.status, reason: recorded.reason, operationIds: recorded.operationIds, hardening: recorded.hardening?.status, failed: recorded.hardening?.failed, effect: "evidence only, this refuses nothing" });
    } catch (error) { diagnostic("agy-child-worktree-failed", { name: error?.name, code: error?.code, effect: "evidence only, this refuses nothing" }); }
  }
  // G20-43: a resolved model that differs from the registry cell is recorded in the verdict and noticed here (one stderr line), never denied.
  if (nativeChild.notice) diagnostic("agy-native-child-model-mismatch", { child: nativeChild.attributed.typeName, resolved: nativeChild.modelCheck.resolved, expected: nativeChild.modelCheck.expected.value, duty: nativeChild.modelCheck.expected.duty, effect: "notice only, this refuses nothing; a refusal of this call has its own BLOCKED line" });
  // G20-41: the Critic child's final send_message to its parent issues the Source return record, and one diagnostic line says what became of it when it was applicable.
  // C21B: the only call this decides is a verdict-less message while its packet waits for a verdict, and that one is refused once per child.
  if (input?.toolCall?.name === "send_message") {
    const criticReturn = issueAntigravityCriticReturn(input, nativeChild.attributed);
    if (criticReturn.status !== "not-applicable") diagnostic("critic-source-return", { status: criticReturn.status, packetId: criticReturn.packetId });
    if (criticReturn.status === "recipient-mismatch") deny(criticReturnRecipientDenial(criticReturn));
    if (criticReturn.refuse === true) {
      const detail = typeof criticReturn.problem === "string" && criticReturn.problem !== ""
        ? ` Schema/validation detail: ${criticReturn.problem}.`
        : "";
      deny(`${CRITIC_VERDICT_REQUIRED_DENIAL}${detail}`);
    }
  }
  // The host owns its brain and config directories; an agent write there would forge a child's identity or message.
  const brainRefusal = ["Edit", "Write", "Bash"].includes(normalized.toolName)
    ? nativeBrainWriteRefusal({ filePath: normalized.filePath, command: normalized.command }) : null;
  if (brainRefusal !== null) deny(`BLOCKED (Antigravity native child): ${brainRefusal}`);
  // C68 D13 (A5): a browser-verifier child writes only the Report path of its Prompt, the Claude route's per-call confinement keyed on the descriptor's typeName.
  const verifierRefusal = nativeBrowserVerifierWriteRefusal(input, nativeChild.attributed, {
    toolName: normalized.toolName, filePath: normalized.filePath,
    root: Array.isArray(input?.workspacePaths) && typeof input.workspacePaths[0] === "string" ? input.workspacePaths[0] : (typeof input?.cwd === "string" ? input.cwd : null),
  });
  if (verifierRefusal !== null) deny(`BLOCKED (Antigravity native child): ${verifierRefusal}`);
  if (input?.toolCall?.name === "invoke_subagent"
    && normalized.nativeSubagents?.some((entry) => isNativeCodeWriterType(entry?.TypeName))) {
    // A native Goldfish is admitted like a Claude Agent call: guard-dispatch judges the generated briefing, the selected model and the
    // write-capable carrier below, with NO per-dispatch PO consent. What is left here is the isolation rule (M4b): Workspace "branch", from a
    // committed HEAD.
    const parentCall = evaluateNativeGoldfishParentCall(input, normalized.nativeSubagents);
    if (!parentCall.ok) deny(`BLOCKED (Antigravity dispatch preflight): ${parentCall.reason}`);
  }

  // --- Antigravity Hardening Layer: Enforced Read-Only Critic ---
  // define_subagent is classified as a read-only tool call below (it defines
  // an agent, it does not itself act), so this check must run BEFORE that
  // isReadOnly short-circuit -- otherwise a critic subagent defined with write
  // tools enabled would never reach anything that could refuse it, defeating
  // ADR-0014's machine-enforced read-only Critic contract.
  if (normalized.toolName === "define_subagent") {
    const subagentInput = normalized.toolInput ?? {};
    const rawName = subagentInput.Name ?? subagentInput.name ?? "";
    const enableWriteTools = Object.hasOwn(subagentInput, "EnableWriteTools")
      ? subagentInput.EnableWriteTools
      : subagentInput.enable_write_tools;
    if (String(rawName).toLowerCase().includes("critic")
      && enableWriteTools !== false) {
      deny("BLOCKED (Hardening Layer): Critic subagent must be defined with EnableWriteTools: false (enable_write_tools: false) to guarantee read-only isolation (ADR-0014).");
    }
  }

  // C37-ENFORCE-PARALLEL-FULL-SPLIT: block `manage_task` status/list polling when an open split Critic wave has unlaunched shards.
  if (normalized.toolName === "manage_task" && nativeChild.attributed === null) {
    const action = String(normalized.toolInput?.Action ?? "");
    if (action === "status" || action === "list") {
      const pollRoot = (Array.isArray(input?.workspacePaths) && typeof input.workspacePaths[0] === "string" && input.workspacePaths[0].trim() !== "")
        ? input.workspacePaths[0]
        : (typeof input?.cwd === "string" && input.cwd.trim() !== "" ? input.cwd : process.cwd());
      const commonDir = resolveGitCommonDir(pollRoot);
      const waveVerdict = evaluateParallelWaveGate({ commonDir });
      if (!waveVerdict.ok) deny(`BLOCKED (Antigravity parallel wave policy): ${waveVerdict.reason}`);
    }
  }

  if (normalized.isReadOnly) {
    // PO decision D87: a native read of a credential root is refused here exactly as the Claude
    // native Read and the shell-read grammar refuse it. Tools with no path operand stay allowed.
    const readTargets = nativeReadTargets(normalized.toolName, normalized.toolInput);
    if (readTargets.length > 0) {
      let readRoot;
      let workspaceRoots = [];
      try {
        const rawCwd = (Array.isArray(input?.workspacePaths) && typeof input.workspacePaths[0] === "string"
          && input.workspacePaths[0].trim() !== "")
          ? input.workspacePaths[0]
          : (typeof input?.cwd === "string" && input.cwd.trim() !== "" ? input.cwd : process.cwd());
        readRoot = realpathSync(resolve(rawCwd));
        workspaceRoots = (Array.isArray(input?.workspacePaths) ? input.workspacePaths : [])
          .filter((value) => typeof value === "string" && value.trim() !== "")
          .map((value) => { try { return realpathSync(resolve(value)); } catch { return null; } })
          .filter((value) => value !== null && value !== readRoot);
      } catch (error) {
        deny("Antigravity PreToolUse project root is unavailable; pipeline guards fail closed.", {
          code: "project-root-unavailable",
          fields: { name: error?.name, code: error?.code },
        });
      }
      for (const target of readTargets) {
        const refusal = nativeReadTargetRefusal(target, readRoot, workspaceRoots);
        // Candidate 19 (D5): the diagnostic header carries the guard code the refusal text itself names (GUARD-READ-TARGET-MISSING for a plain
        // missing project file) instead of a fixed credential-root label that read as a credential block for every refused native read.
        const innerCode = /\bGUARD-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/u.exec(refusal)?.[0];
        if (refusal !== null) deny(refusal, { code: innerCode ?? "native-read-refused", fields: { tool: normalized.toolName, kind: target.kind } });
      }
      // Candidate 30e (first Antigravity greenfield report): the session bootstrap barrier is consumed by the read of the pipeline-start
      // skill. The shell spelling (`cat`, `sed -n`) always consumed it; the host's own native read of the same file did not, so a Critic
      // or Goldfish that read the skill natively was denied on its first shell call. The same read, the same file, the same authority.
      if (normalized.toolName === "Read" && readTargets.some((target) => isBootstrapSkillReadTarget(target.value))) {
        const marker = join(privateGitDir(readRoot), "agent-pipeline", "run", `session-${nativeHookSessionId(input, {})}`, "requires-bootstrap.pending");
        try { rmSync(marker, { force: true }); } catch { /* an absent marker is the normal case */ }
      }
    }
    allow();
    return;
  }

  const { toolName, toolInput, filePath, command } = normalized;
  const supportedTools = new Set(["Bash", "Edit", "Write", "Task", "Agent"]);
  if (!supportedTools.has(toolName)) {
    deny(`Unsupported or missing Antigravity tool_name ${JSON.stringify(toolName)}; pipeline guards fail closed.`);
  }
  if (toolName === "Bash" && command.trim() === "") {
    deny("Bash input has no unambiguous command; pipeline command guards fail closed.");
  }
  if (["Edit", "Write"].includes(toolName) && (typeof filePath !== "string" || filePath.trim() === "")) {
    deny(`${toolName} input has no unambiguous file_path; pipeline write guards fail closed.`);
  }

  const toolInputSha256 = createHash("sha256")
    .update(JSON.stringify(toolInput ?? {}))
    .digest("hex");

  let projectRoot;
  try {
    const nativeArgs = input?.toolCall?.name === "run_command" ? input.toolCall.args : null;
    const hasRequestedCwd = nativeArgs && Object.hasOwn(nativeArgs, "Cwd");
    if (hasRequestedCwd && (typeof toolInput?.cwd !== "string" || toolInput.cwd.trim() === "")) {
      throw new TypeError("run_command Cwd must be a non-empty string");
    }
    const requestedCwd = hasRequestedCwd ? toolInput.cwd : null;
    const rawCwd = requestedCwd
      ?? ((Array.isArray(input?.workspacePaths) && input.workspacePaths.length > 0)
      ? input.workspacePaths[0]
      : (typeof input?.cwd === "string" && input.cwd.trim() !== "" ? input.cwd : process.cwd()));
    projectRoot = realpathSync(resolve(rawCwd));  } catch (error) {
    deny("Antigravity PreToolUse project root is unavailable; pipeline guards fail closed.", {
      code: "project-root-unavailable",
      fields: { name: error?.name, code: error?.code },
    });
  }

  const lifecycleGoverned = observeGovernanceScope({ rootDir: projectRoot }).requiresEnforcement;

  if (toolName === "Bash") {
    const script = inspectScratchShellScript(command, projectRoot);
    if (["contains-git", "outside-scratch", "unreadable-script"].includes(script.status)) {
      deny("BLOCKED (Hardening Layer): Scratch shell scripts that contain or conceal Git operations cannot bypass the direct Git guards. Run the Git command directly so lifecycle and destructive-operation policy can inspect its argv.");
    }
  }

  // --- Antigravity Hardening Layer: critic dispatch contamination + inline exec containment ---
  if (toolName === "Task") {
    // D3 fix: inspect EVERY subagent entry in the raw envelope, not only index 0 -- a
    // multi-subagent invoke_subagent call can carry the Critic at any position. Fall back to
    // the single-subagent toolInput shape (subagent_type/prompt) when the envelope never
    // populated `subagents` (e.g. the canonical tool_name/tool_input envelope), preserving the
    // existing single-subagent behaviour exactly.
    const subagentEntries = Array.isArray(normalized.subagents) && normalized.subagents.length > 0
      ? normalized.subagents
      : [{ subagent_type: toolInput.subagent_type, prompt: toolInput.prompt }];
    for (const entry of subagentEntries) {
      if (!String(entry?.subagent_type ?? "").toLowerCase().includes("critic")) continue;
      const prompt = entry?.prompt || "";
      // Disallow prose instructions (Paths Only Contamination Rule): a Critic
      // dispatch built from the template carries paths/refs, never conversational
      // steering -- roles/critic.md, templates/prompts/critic-review.md §2.
      // D2 fix: the trigger word must not be preceded by a hyphen, so a prompt naming
      // templates/prompts/critic-review.md is not denied purely because "review" sits between
      // "-" and ".".
      // F1 fix: D2's first attempt (`(?:^|\s)` instead of `\b`) over-corrected -- it also
      // stopped matching a trigger word preceded by markdown emphasis, a quote, or a bracket
      // (`- **review** the tests`, `"Review the diff."`). A negative lookbehind that excludes
      // only word-characters and the hyphen keeps the D2 fix (a hyphen still is not a boundary)
      // while restoring detection for every other non-word character that can precede a
      // trigger word in ordinary prose.
      if (CRITIC_DISPATCH_PROSE.test(prompt)) {
        deny("BLOCKED (Hardening Layer): Critic dispatch prompt contains prose. Only paths and refs are allowed (Contamination Rule).");
      }
    }
  }

  if (toolName === "Bash") {
    const trimCmd = command.trim();
    // Layer 1: OS-level / interpreter inline code execution containment.
    // D6 fix: also cover sh -c / bash -c, and node's --eval/-p/-pe forms (longer
    // alternatives first so -p does not shadow -pe before backtracking).
    // F6 fix: D6's `sh|bash` alternative matched a bare `-c` only, missing combined
    // single-dash flag clusters that still end in `c` (`bash -lc`, `sh -ec`, `sh -exc`) and
    // two more shell names entirely (`zsh -c`, `dash -c`). Match any `-`-flag cluster of the
    // named shells that ends in `c` instead of requiring `-c` verbatim; a bare `bash
    // script.sh` (no `-`-flag at all) still does not match.
    // delta-4 Critic F4 fix: F6's fix still required the `-*c` cluster immediately after the
    // shell name, so a long-form/unrelated flag first (`bash --login -c`, `bash -o pipefail
    // -c`) bypassed it. Allow any run of whitespace-separated tokens between the shell name
    // and the `-*c` cluster, not just direct adjacency; a bare `bash script.sh` (no `-`-flag
    // token anywhere) still does not match, since no token in that command matches `-[a-zA-Z]*c\b`.
    // 17: the text of a quoted argument (a commit message, an echoed note) is data, so `git commit -m "... node -e ..."` is not inline execution.
    // A quoted segment is replaced by a placeholder unless it IS a flag-shaped word (`node '-e' 'code'` still runs inline code), so the
    // evasion by quoting the flag itself stays closed while prose that merely mentions the command no longer trips the containment.
    const unquoted = trimCmd.replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'/gu, (_match, double, single) => {
      const content = double ?? single ?? "";
      return content.startsWith("-") ? content : "Q";
    });
    // C42: `node -c <file>` is syntax-check only (--check, zero execution), not inline code execution;
    // keep `-c` blocked for python/ruby/perl/php while keeping `node --eval/-e/-p/-pe` blocked.
    if (
      /\bnode\s+(?:--eval\b|-(?:pe|p|e)\b)/.test(unquoted)
      || /\b(?:python3?|ruby|perl|php)\s+(?:--eval\b|-(?:pe|p|e|c)\b)/.test(unquoted)
      || /\b(?:sh|bash|zsh|dash)\b(?:\s+\S+)*?\s+-[a-zA-Z]*c\b/.test(unquoted)
    ) {
      deny("BLOCKED (Hardening Layer): Inline code execution (e.g. node -e, python -c) is blocked. Write code to a scratch file in the workspace first to respect filesystem containment guards.");
    }
  }
  // -----------------------------------------------------------------------

  const isLifecycleTool = toolName === "Bash" && isSanctionedLifecycleCommand(command, projectRoot);

  // Agy's hook payload, not an inherited Codex environment variable, owns
  // the identity of the bootstrap lock written at PreInvocation.
  const hookSessionId = nativeHookSessionId(input, {});

  // Methodological Enforcement (Hard Block):
  const sessionBootstrapMarker = join(privateGitDir(projectRoot), "agent-pipeline", "run", `session-${hookSessionId}`, "requires-bootstrap.pending");
  const isBootstrap = isBootstrapReadCommand(command);
  if (existsSync(sessionBootstrapMarker)) {
    if (toolName === "Bash" && isBootstrap) {
      try { rmSync(sessionBootstrapMarker, { force: true }); } catch (e) {}
    } else if (["Bash", "Edit", "Write"].includes(toolName)) {
      deny(bootstrapBarrierDenialReason());
    }
  }

  // PO Gate Hardening: agent self-approval is prohibited in the default and
  // legacy postures.  ADR-0076's explicit, committed *global* chat selection
  // is the narrow exception: the PO's chat answer is deliberately recorded by
  // the agent as `chat-attributed-unattested`, with no terminal ceremony or
  // detached proof.  Do not widen this to an action-local legacy chat key --
  // that older route still requires its human-operated record.
  let globalChatAttribution = false;
  try {
    const approval = readHumanApprovalMode(projectRoot, { legacyKind: "push" });
    globalChatAttribution = approval?.mode === "chat"
      && approval?.scope === "global"
      && approval?.source === USER_SOURCE_PATH;
  } catch {
    // A malformed/unreadable policy is never a reason to relax the PO gate.
  }
  if (toolName === "Bash" && /(?:^|\s|\/)(?:pipeline-state(?:\.mjs)?)["']?\s+approve-plan\b/u.test(command)) {
    // K153 / G9 (a): the proof-bearing route is the shared lifecycle admission's decision, not a copy of it. The PO's
    // detached signature over the approval intent sits behind `--design-approval-request <scratch request>`;
    // `isSanctionedLifecycleCommand` (the same catalogue Claude's guard consults) admits that closed argv only for the
    // plugin's own pipeline-state script and a physically contained request file, and pipeline-state.mjs itself verifies
    // the proof, its commit/tree/intent binding and the policy before writing. Every other spelling (a bare `--by`, a
    // missing, foreign or spliced request) stays refused here exactly as before.
    // 17: the catalogue admits three proof-bearing transports (the design approval request, the design-workflow approval request and the
    // bootstrap acknowledgement receipt), each only as a closed argv naming a physically contained request file the PO's proof sits behind.
    // The adapter used to know the first one, so the other two were refused as "self-approval" although the shared admission let them through.
    // A bare `--by <name>` carries none of them and stays refused here.
    const proofBearingRoute = isLifecycleTool
      && /(?:^|\s)--(?:design-approval-request|design-workflow-approval-request|bootstrap-acknowledgement-receipt|mini-plan-approval-request)\s+\S/u.test(command);
    // C66 WP-12 / F37b: a request, receipt or proof flag on an argv the closed check refused (an invented `--design-approval-proof`, a repeated
    // flag, a foreign script, a `=` spelling) is the agent using the proof route wrongly, not a self-approval attempt: name the cause and the repair.
    const proofShapedFlag = /(?:^|\s)--[A-Za-z0-9-]*(?:approval|proof|receipt)[A-Za-z0-9-]*(?:=|\s|$)/u.test(command);
    if (!globalChatAttribution && !proofBearingRoute && proofShapedFlag) {
      deny("BLOCKED (PO Gate): approve-plan refused: its argv is not the closed proof-bearing form the lifecycle admission accepts (extra or unknown flag; run exactly the nextAction argv that `pipeline-state.mjs inspect` prints, adding or changing nothing). 'approve-plan' is an explicit Human/PO decision; the PO signs the request out of band and inspect offers the exact command to run afterwards.");
    }
    if (!globalChatAttribution && !proofBearingRoute) {
      deny("BLOCKED (PO Gate): Agent self-approval prohibited. 'approve-plan' is an explicit Human/PO decision. You must present the PRD and Technical Specification to the user in chat and request approval. The user must approve the plan by running: pipeline-state approve-plan --by <name> (or, once the PO has signed the design-approval request, run the exact `approve-plan --design-approval-request <request>` command that inspect offers)");
    }
  }
  if (toolName === "Bash" && /(?:^|\s|\/)(?:pipeline-state(?:\.mjs)?)\s+approve-push\b/u.test(command)) {
    if (!globalChatAttribution && !/(?:^|\s)--proof(?:\s+|=|$)/u.test(command)) {
      deny("BLOCKED (PO Gate): Agent self-approval prohibited. 'approve-push' is an explicit Human/PO decision. You must present the candidate commit and git status to the user in chat and request approval. The human operator must approve the push by running: pipeline-state approve-push --by <name> --remote <remote> --destination <destination> [--challenge <challenge>]");
    }
  }

  const guardNames = toolName === "Bash"
    ? [
      ...( /\bgit(?:\.exe)?\b/iu.test(command) ? ["guard-git.mjs"] : []),
      ...((commandIsGitPush(command) || classifyGhCommand(command).kind === "refused") ? ["guard-push.mjs"] : []),
    ]
    : ["Edit", "Write"].includes(toolName)
      ? ["guard-testpath.mjs", "guard-devplan.mjs", "guard-gate-strength.mjs", "guard-handover-size.mjs", "guard-el01-tripwire.mjs"]
      : toolName === "Task" || toolName === "Agent"
        ? ["guard-dispatch.mjs"]
        : [];

  const canonicalPayload = JSON.stringify(antigravityGuardPayload(input, normalized, projectRoot));

  const denials = [];
  const warnings = [];

  // F2 fix: guard-dispatch.mjs previously only ever saw `canonicalPayload`, which is built
  // from `toolInput` alone -- and `toolInput.subagent_type`/`prompt` always derive from
  // Subagents[0] (see normalizeAntigravityToolInput above). With the Critic at index >= 1 of
  // a multi-subagent envelope, guard-dispatch.mjs never inspected that entry, even though the
  // local Contamination Rule check above (D3) already loops every entry. Run guard-dispatch.mjs
  // once per subagent entry when there is more than one, each with its own entry-shaped
  // payload; when there is only one entry (or no `subagents` array at all -- the canonical
  // tool_name/tool_input envelope shape), keep the exact single-invocation behaviour, same
  // payload, unchanged.
  const multiSubagentDispatch = (toolName === "Task" || toolName === "Agent")
    && Array.isArray(normalized.subagents) && normalized.subagents.length > 1;

  async function runNestedGuard(guardName, payload, memoryToolInput) {
    const memoryInput = {
      rootDir: projectRoot, sessionId: hookSessionId, toolName,
      toolInput: memoryToolInput ?? {}, guard: guardName,
    };
    const remembered = rememberedNativeHookFailure(memoryInput);
    if (remembered) {
      denials.push({ guard: guardName, reason: remembered.reason });
      diagnostic("native-hook-failure-suppressed", { guard: guardName, code: remembered.code });
      return;
    }
    const result = await runBoundedGuard(guardName, [], {
      root: projectRoot,
      env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot, PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE: "1",
        PIPELINE_SUBAGENT_CALL: (childWorktree.status === "governed" || Boolean(nativeChild?.attributed)) ? "1" : "0" },
      input: payload,
    }, NESTED_GUARD_BUDGETS[guardName] ?? NESTED_GUARD_BUDGETS.default);
    const detail = String(result.stderr ?? "").trim();
    if (result.status === 2) denials.push({
      guard: guardName,
      reason: detail || `${guardName} denied the tool call.`,
    });
    else if (result.status === 1) warnings.push(detail || `${guardName} returned a warning.`);
    else if (result.status !== 0) {
      const failure = result.error?.code ?? result.error?.name ?? result.signal ?? `exit-${String(result.status)}`;
      diagnostic("nested-guard-failed", { guard: guardName, failure });
      const reason = `${guardName} failed unexpectedly (${failure}); pipeline guards fail closed.`;
      rememberNativeHookFailure(memoryInput, { code: failure, reason });
      denials.push({
        guard: guardName,
        reason,
      });
    }
  }

  for (const guardName of guardNames) {
    if (guardName === "guard-dispatch.mjs" && multiSubagentDispatch) {
      for (const entry of normalized.subagents) {
        const entryToolInput = {
          ...toolInput,
          subagent_type: entry?.subagent_type,
          prompt: entry?.prompt,
          ...(entry?.model === undefined ? {} : { model: entry.model }),
          ...(entry?.workspace === undefined ? {} : { workspace: entry.workspace }),
        };
        const entryPayload = JSON.stringify({
          tool_name: toolName,
          tool_input: entryToolInput,
          cwd: projectRoot,
          tool_use_id: input?.tool_use_id ?? input?.toolUseId,
        });
        await runNestedGuard(guardName, entryPayload, entryToolInput);
      }
      continue;
    }
    await runNestedGuard(guardName, canonicalPayload, toolInput);
  }
  if ((toolName === "Task" || toolName === "Agent") && denials.length === 0 && childWorktree.status !== "governed" && !nativeChild?.attributed) {
    const slicing = evaluateSlicingGuard({ tool_name: input?.toolCall?.name === "invoke_subagent" ? "invoke_subagent" : toolName,
      tool_input: { ...toolInput, ...(Array.isArray(normalized.nativeSubagents) ? { Subagents: normalized.nativeSubagents } : {}) },
      session_id: hookSessionId, transcript_path: typeof input?.artifactDirectoryPath === "string" ? join(input.artifactDirectoryPath, ".system_generated", "logs", "transcript.jsonl") : undefined }, { rootDir: projectRoot });
    if (slicing.stdout) { try { const adv = JSON.parse(slicing.stdout)?.hookSpecificOutput?.additionalContext; if (adv) warnings.push(adv); } catch {} }
  }

  // The active Antigravity parent calls its built-in invoke_subagent tool. Pipeline never
  // starts another `agy` process. Once the ordinary role-policy checks pass, require the whole
  // native array to match one batch prepared against this exact checkout. A policy denial
  // keeps its more useful diagnosis; a structurally valid but unprepared launch fails here.
  const nativeContainsPipelineRole = input?.toolCall?.name === "invoke_subagent"
    && Array.isArray(normalized.nativeSubagents)
    // A code-writing Goldfish is admitted by the generated-briefing route above (guard-dispatch), not by a prepared one-shot artifact.
    && normalized.nativeSubagents.some((entry) => isShippedPipelineAgentType(entry?.TypeName) && !isNativeCodeWriterType(entry?.TypeName));
  if (denials.length === 0 && nativeContainsPipelineRole) {
    const nativeVerdict = verifyAntigravityNativeDispatch({
      root: projectRoot,
      nativeSubagents: normalized.nativeSubagents,
      callShape: normalized.nativeCallShape,
    });
    if (nativeVerdict.status !== "prepared") {
      deny(`BLOCKED (Antigravity dispatch preflight): ${nativeVerdict.code}: the complete invoke_subagent batch must be prepared and candidate-bound before launch.\n${nativeDispatchPreparationGuidance(projectRoot, nativeVerdict.code)}${nativeVerdict.code === "AGY-NATIVE-ARTIFACT-MISSING" ? `\n${nativePromptMismatchHint(projectRoot, normalized.nativeSubagents, normalized.nativeCallShape)}`.trimEnd() : ""}`);
    }
  }

  const lifecycleShouldRun = lifecycleGoverned
    && !isLifecycleTool
    && !isBootstrapReadCommand(command)
    && ["Bash", "Edit", "Write"].includes(toolName);

  if (lifecycleShouldRun) {
    const lifecycleGuard = "guard-lifecycle-ready.mjs";
    const lifecycleMemoryInput = {
      rootDir: projectRoot, sessionId: hookSessionId, toolName,
      toolInput: toolInput ?? {}, guard: lifecycleGuard,
    };
    const remembered = rememberedNativeHookFailure(lifecycleMemoryInput);
    if (remembered) {
      denials.push({ guard: lifecycleGuard, reason: remembered.reason });
      diagnostic("native-hook-failure-suppressed", { guard: lifecycleGuard, code: remembered.code });
    } else {
      const lifecycle = await runBoundedGuard("guard-lifecycle-ready.mjs", ["--runner", "antigravity"], {
        root: projectRoot,
        env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot },
        runner: "antigravity",
        // C70 Z: the lifecycle guard reads the brain transcript (the same fixed path the slicing guard above uses) to require the test list of the merged acceptance before its proof wait.
        input: typeof input?.artifactDirectoryPath === "string" ? JSON.stringify({ ...JSON.parse(canonicalPayload), transcript_path: join(input.artifactDirectoryPath, ".system_generated", "logs", "transcript.jsonl") }) : canonicalPayload,
      }, LIFECYCLE_GUARD_BUDGET);
      const detail = String(lifecycle.stderr ?? "").trim();
      if (lifecycle.status === 2) denials.push({
        guard: lifecycleGuard,
        reason: detail || "guard-lifecycle-ready denied the tool call.",
      });
      else if (lifecycle.status === 1) warnings.push(detail || "guard-lifecycle-ready returned a warning.");
      else if (lifecycle.status !== 0) {
        const failure = lifecycle.error?.code ?? lifecycle.error?.name
          ?? lifecycle.signal ?? `exit-${String(lifecycle.status)}`;
        diagnostic("lifecycle-guard-failed", { failure });
        const reason = `${lifecycleGuard} failed within the hook budget (${failure}); pipeline guards fail closed.`;
        rememberNativeHookFailure(lifecycleMemoryInput, { code: failure, reason });
        denials.push({
          guard: lifecycleGuard,
          reason,
        });
      }
    }
  }

  // C72 W3-G2 (C6): the parse refusal is GUARD-PARSE-UNSUPPORTED; this list named only the former -UNAPPROVED spelling, so a parse error was planned a second, competing route here.
  const GRAMMAR_DENIAL = /\bGUARD-(?:PARSE-UNSUPPORTED|(?:PARSE|OPERATOR|REDIRECT)-UNAPPROVED)\b/u;
  const grammarOnlyDenial = denials.length > 0
    && denials.every((entry) => entry.guard === "guard-lifecycle-ready.mjs"
      && GRAMMAR_DENIAL.test(entry.reason));
  const crossRepositoryOnlyDenial = denials.length > 0
    && denials.every((entry) => entry.guard === "guard-lifecycle-ready.mjs"
      && /\bGUARD-CROSS-REPO-MUTATION\b/u.test(entry.reason));

  if (denials.length > 0) {
    if (grammarOnlyDenial) {
      deny(denials.map((entry) => entry.reason).join("\n"));
    }
    if (crossRepositoryOnlyDenial) {
      deny(crossRepositoryDenialReason(denials, antigravityGuardPayload(input, normalized, projectRoot)));
    }

    const pureRecovery = classifyNonLiftableGuardDenials(denials);
    if (pureRecovery !== null) {
      deny([pureRecovery.cause, pureRecovery.nextAction.reason].join("\n"));
    }
    const overrideSpawn = (executable, args, options) => boundedSpawn(
      executable,
      args,
      options,
      { capMs: 4_500, reserveMs: 750 },
    );

    let consumed;
    try {
      consumed = consumeHumanGuardOverride({
        rootDir: projectRoot,
        pluginRoot: PLUGIN_ROOT,
        provider: "antigravity",
        toolName,
        toolInput: toolInput ?? {},
        denials,
        spawn: overrideSpawn,
      });
    } catch (error) {
      diagnostic("human-override-consume-failed", humanOverrideFailureFields(error));
      consumed = { status: "invalid", code: "HGO-ADAPTER-FAILURE" };
    }
    if (consumed.status === "consumed") {
      recordHookChildWriteWitness({ input, childWorktree, nativeChild, projectRoot, toolName, filePath, commonDir: childWorktree.status === "governed" ? dirname(dirname(childWorktree.adminDir)) : resolveGitCommonDir(projectRoot) });
      process.stderr.write(
        `[pipeline-human-override] exact one-time capability consumed; plan=${consumed.planSha256}.\n`,
      );
      allow();
      return;
    }
    if (consumed.status === "non-liftable-recovery-required") {
      deny([consumed.cause, ...(consumed.recoveryGuidance ?? []), consumed.coDenialSummary, consumed.nextAction.reason].filter(Boolean).join("\n"));
    }

    let overrideGuidance = "";
    if ((consumed.status === "absent" || consumed.status === "replan") && !denialsDeclareNoOverride(denials)) { // C68 D13 (A11): a denial that declares no override offers no ceremony footer
      try {
        const planned = recordHumanGuardDenial({
          rootDir: projectRoot,
          pluginRoot: PLUGIN_ROOT,
          provider: "antigravity",
          toolName,
          toolInput: toolInput ?? {},
          denials,
          spawn: overrideSpawn,
        });
        const overrideRepo = typeof planned.root === "string" && planned.root !== ""
          ? planned.root
          : projectRoot;
        if (planned.status === "planned") {
          const script = join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs");
          let approval = { mode: "signature", scope: "default", source: "default" };
          try { approval = readHumanApprovalMode(projectRoot, { legacyKind: "push", spawn: overrideSpawn }) ?? approval; }
          catch { /* fail closed */ }
          const approvalMode = approval.mode;
          const globalChat = approvalMode === "chat" && approval.scope === "global" && approval.source === USER_SOURCE_PATH;
          // NVA-CF-BL19-COPYSAFEADOPT: every ceremony command line built through the
          // shared renderer instead of a hand-assembled `${JSON.stringify(...)}`
          // template. A human fill-in slot like "<plan-sha256>" passes through
          // placeholder() verbatim -- never shellWord()-quoted like a literal
          // value. script/overrideRepo are ALSO passed through placeholder() here,
          // pre-rendered with JSON.stringify(); request-sha256 is the one real
          // value that goes through ordinary shellWord() quoting. Mirrors
          // guard-testpath.mjs's own ceremonyCommand() exactly.
          const ceremonyCommand = (subcommand, ...extraArgv) =>
            boundedCopySafeCommand({
              executable: process.execPath,
              argv: [
                placeholder(JSON.stringify(script)), subcommand, "--repo", placeholder(JSON.stringify(overrideRepo)),
                "--request-sha256", planned.requestSha256, ...extraArgv,
              ],
            }).command;
          const continuation = approvalMode === "chat"
            ? [
              globalChat
                ? "Then (the committed global human approval is chat-attributed-unattested; no terminal ceremony, key, or proof is required):"
                : "Then (the human confirms in-session; this is attribution, not proof -- legacy gates.push_approval is \"chat\"): ",
              ceremonyCommand(
                "prepare-authorization", "--plan-sha256", placeholder("<plan-sha256-from-plan>"), "--reason", placeholder('"<human-reason>"'),
              ),
              ceremonyCommand(
                "authorize", "--plan-sha256", placeholder("<plan-sha256>"), "--selection-sha256", placeholder("<selection-sha256>"),
                "--reason", placeholder('"<human-reason>"'), "--reason-sha256", placeholder("<reason-sha256>"), "--activate",
              ),
            ].join("\n")
            : [
              `Then, in this session, the agent runs prepare-for-signature (it needs no external key, ADR-0059 Decision 1; gates.human_approval is "${approvalMode}"); the person then receives exactly one sign-intent command, and the agent imports the proof with authorize-by-signature by the full path that command writes:`,
              ceremonyCommand("prepare-for-signature"),
            ].join("\n");
          overrideGuidance = [
            "",
            "Human override available for this exact action (one use; audited; explicit confirmation required):",
            ceremonyCommand("plan"),
            continuation,
          ].join("\n");
        } else if (planned.status === "author-repair-required") {
          const script = join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs");
          const authorRepairCommand = boundedCopySafeCommand({
            executable: process.execPath,
            argv: [
              placeholder(JSON.stringify(script)), "plan", "--repo", placeholder(JSON.stringify(overrideRepo)),
              "--request-sha256", planned.requestSha256, "--author-source-root", placeholder(JSON.stringify(planned.candidateSourceRoot)),
            ],
          }).command;
          overrideGuidance = [
            "",
            "Pipeline Author Repair is available for this exact source action (one use; audited; explicit confirmation required):",
            authorRepairCommand,
            WHO_ACTS_NEXT_AUTHOR_REPAIR,
          ].join("\n");
        } else if (new Set(["narrower-recovery-required", "external-operator-required"]).has(planned.status)) {
          overrideGuidance = [
            "",
            ...(planned.status === "external-operator-required" ? [WHO_ACTS_NEXT_EXTERNAL_OPERATOR] : []),
            "Guard recovery route:",
            JSON.stringify(planned),
          ].join("\n");
        } else {
          overrideGuidance = [
            "",
            "Guard recovery route:",
            JSON.stringify({
              status: "effect-reconciliation-required",
              code: planned.code ?? "HGO-UNCLASSIFIED",
              nextAction: {
                kind: "typed-recovery",
                action: {
                  executable: process.execPath,
                  argv: [join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs"), "verify-audit", "--repo", projectRoot],
                  mutation: false,
                  requiresConfirmation: false,
                  executionBoundary: "local-process",
                  expected: { schema: "pipeline.human-guard-override-audit-verification.v1", status: "valid" },
                },
                after: "retry the identical original action to obtain a fresh bound plan",
              },
            }),
          ].join("\n");
        }
      } catch (error) {
        diagnostic("human-override-plan-failed", humanOverrideFailureFields(error));
        const hostBoundary = error?.code === "HGO-GIT" || error?.code === "HGO-ROOT"
          || error?.code === "HGO-COMMON-DIR";
        let hostBoundaryAction = { toolName, toolInputSha256, repositoryRoot: projectRoot };
        if (hostBoundary) {
          hostBoundaryAction = {
            toolName,
            toolInputSha256,
            repositoryRoot: projectRoot,
            ...commandDisclosureFields(projectRoot, toolName, toolInput, command),
          };
        }
        overrideGuidance = [
          "",
          ...(hostBoundary ? [WHO_ACTS_NEXT_EXTERNAL_OPERATOR] : []),
          "Guard recovery route:",
          JSON.stringify(hostBoundary
            ? {
              status: "external-operator-required",
              code: "HGO-EXTERNAL-REPOSITORY-OBSERVATION",
              nextAction: {
                kind: "external-operator",
                executionBoundary: "attended-host-terminal",
                invocation: "user-copy-only",
                action: hostBoundaryAction,
                reason: "the host repository preimage cannot be attested inside this guard process",
              },
            }
            : {
              status: "effect-reconciliation-required",
              code: "HGO-DECISION-RECORD-UNAVAILABLE",
              nextAction: {
                kind: "typed-recovery",
                action: {
                  executable: process.execPath,
                  argv: [join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs"), "verify-audit", "--repo", projectRoot],
                  mutation: false,
                  requiresConfirmation: false,
                  executionBoundary: "local-process",
                  expected: { schema: "pipeline.human-guard-override-audit-verification.v1", status: "valid" },
                },
                after: "retry the identical original action to obtain a fresh bound plan",
              },
            }),
        ].join("\n");
      }
    } else if (consumed.status !== "absent" && consumed.status !== "replan") {
      // C72 W3-G2 (C6): printed only for a capability that was really presented and rejected; a denial that declares no override (a read refusal) never had one.
      overrideGuidance = [
        "",
        "Human override rejected; override admission is not operation success.",
        "Guard recovery route:",
        JSON.stringify({
          status: "effect-reconciliation-required",
          code: consumed.code ?? "HGO-CAPABILITY-INVALID",
          nextAction: {
            kind: "typed-recovery",
            action: {
              executable: process.execPath,
              argv: [join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs"), "verify-audit", "--repo", projectRoot],
              mutation: false,
              requiresConfirmation: false,
              executionBoundary: "local-process",
              expected: { schema: "pipeline.human-guard-override-audit-verification.v1", status: "valid" },
            },
            after: "retry the identical original action to obtain a fresh bound plan",
          },
        }),
      ].join("\n");
    }
    const stripChildOverrideFooter = (reason) => String(reason ?? "").replace(/\n+(?:Human override available|Pipeline Author Repair is available)[\s\S]*$/u, "").trimEnd();
    deny(`${denials.map((entry) => (overrideGuidance !== "" ? stripChildOverrideFooter(entry.reason) : entry.reason)).join("\n")}${overrideGuidance}`);
  }

  if (warnings.length > 0) process.stderr.write(`${warnings.join("\n")}\n`);
  const foreignExport = foreignAntigravityExportReason({ input, command, projectRoot, toolName });
  if (foreignExport !== null) deny(foreignExport);
  handOffAntigravityHostContext({ input, command, projectRoot, toolName });
  recordAntigravityCloseConversation({ input, command, projectRoot, toolName });
  recordHookChildWriteWitness({ input, childWorktree, nativeChild, projectRoot, toolName, filePath, commonDir: childWorktree.status === "governed" ? dirname(dirname(childWorktree.adminDir)) : resolveGitCommonDir(projectRoot) });
  allow();
}

if (isDirectInvocation(import.meta.url)) {
  let rawInput;
  let chainStarted = performance.now(); // moved to after the stdin read below: the chain is the guards only
  // C74 W7b (B13): the opt-in latency line of the dispatcher (PIPELINE_HOOK_LATENCY_FILE, case LAT-2), written by the same exported writer with runner antigravity. Only with the variable is the dispatcher module loaded and only then
  // is anything written; the line is appended when the process ends, whatever the verdict (allow() and deny() exit the process), and never changes a verdict.
  const latencyFile = process.env.PIPELINE_HOOK_LATENCY_FILE;
  if (typeof latencyFile === "string" && latencyFile !== "") {
    let reportLatency = null;
    try { ({ reportLatency } = await import("./pretool-dispatch.mjs")); } catch { /* an opt-in diagnostic never decides a verdict: without the writer nothing is measured */ }
    if (reportLatency !== null) process.on("exit", (exitCode) => {
      let tool = null;
      try { const parsed = JSON.parse(rawInput); tool = typeof parsed?.toolCall?.name === "string" ? parsed.toolCall.name : (typeof parsed?.tool_name === "string" ? parsed.tool_name : null); } catch { /* an unparsable payload has no tool */ }
      reportLatency(process.env, { hook: "antigravity-pretool-guard", runner: "antigravity", tool, exitCode, totalMs: performance.now(), chainMs: performance.now() - chainStarted });
    });
  }
  try { rawInput = await readStdinBounded(); }
  catch (error) {
    // A transport failure has no parsed workspace or tool action. It cannot
    // grant Pipeline authority to an inactive/declined fallback workspace.
    if(!observeGovernanceScope({rootDir:process.cwd()}).requiresEnforcement)allow();
    deny("Antigravity PreToolUse input was unavailable within the hook budget; pipeline guards fail closed.", {
      code: "stdin-read-failed",
      fields: { name: error?.name, code: error?.code },
    });
  }

  chainStarted = performance.now();
  await runAntigravityPreToolGuard(rawInput);
}
