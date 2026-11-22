#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/** Translate provider-neutral guard exits into Antigravity PreToolUse decisions. */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, read, readFileSync, realpathSync, rmSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { readTargetProtectedRootsAdvice, readToolScopeVerdict } from "../lib/guard/read-scope.mjs";
import { READ_TARGET_CODE, READ_TARGET_EXACT_FILE_ADVICE, nativeReadCredentialTargetDenialText } from "../lib/guard/grammar-denials.mjs";
import { isAllowedPassiveReadTarget, isCredentialReadTarget } from "../lib/passive-read-policy.mjs";
import { isSanctionedLifecycleCommand } from "./guard-lifecycle-ready.mjs";
import {
  consumeHumanGuardOverride,
  classifyNonLiftableGuardDenials,
  humanGuardOverrideInternals,
  recordHumanGuardDenial,
} from "../lib/human-guard-override.mjs";
import { USER_SOURCE_PATH, readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { loadRuntimeProjectionV3OwnedKeys } from "../lib/runtime-projection-v3.mjs";
// NVA-CF-BL19-COPYSAFEADOPT: sourced from the shared renderer module rather
// than project-onboarding-v3.mjs directly -- boundedOpaqueCopyCommand is the
// same function (re-exported there, unchanged), so this file's bounded-
// rendering output stays byte-identical. boundedCopySafeCommand/placeholder
// build the ceremony command lines below, replacing the hand-assembled
// `${process.execPath} ${JSON.stringify(script)} ...` templates the backlog
// item measured as one of the inconsistent emitters, mirroring the identical
// adoption already landed in guard-lifecycle-ready.mjs, guard-testpath.mjs
// and guard-gate-strength.mjs (NVA-W12-COPYSAFE).
import { boundedCopySafeCommand, boundedOpaqueCopyCommand, placeholder, renderHumanCopySafeCommand } from "../lib/copy-safe-command.mjs";
import {
  nativeHookSessionId,
  rememberedNativeHookFailure,
  rememberNativeHookFailure,
} from "../lib/native-hook-failure-memory.mjs";
import { WHO_ACTS_NEXT_AUTHOR_REPAIR, WHO_ACTS_NEXT_EXTERNAL_OPERATOR } from "../lib/guard/po-commands.mjs";
import { parseGuardCommand } from "./guard-command-grammar.mjs";
import { commandIsGitPush } from "../lib/git-cmd.mjs";
import { classifyGhCommand } from "../lib/gh-cmd.mjs";
import { verifyAntigravityNativeDispatch } from "../lib/antigravity-native-dispatch-coordinator.mjs";
import {
  bareNativeType, decodeNativeInvokeArgs, evaluateNativeChildCall, evaluateNativeGoldfishParentCall, isNativeCodeWriterType, nativeBrainWriteRefusal,
  nativeChildWriteRefusal, projectNativeChildInput, resolveNativeChildGovernance,
} from "../lib/agy-native-goldfish.mjs";
import { issueCriticSourceReturnFromMessage } from "../lib/critic-source-return.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { isShippedPipelineAgentType } from "../lib/dispatch-policy.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { nativeHookGovernanceAdmission } from "./hook-governance-admission.mjs";
import { evaluateSlicingGuard } from "./guard-slicing.mjs";
import {
  antigravityArtifactHostContext, antigravityArtifactLayoutIsValid, crossRepositoryDenialReason,
  sweepAntigravityHostHandoffs, writeAntigravityHostHandoff,
} from "../lib/current-session-artifact-export.mjs";
import { isAntigravityCloseCommand, recordAntigravityCloseSession } from "../lib/antigravity-close-session.mjs";
import { TRANSCRIPT_RECOVERY_SCRIPT } from "../lib/guard/constants.mjs";
import { resolveSanctionedScriptInvocation, sanctionedTranscriptRecoveryArgs } from "../lib/guard/sanctioned-args-scripts.mjs";
import { isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
const { commandDisclosureFields } = humanGuardOverrideInternals;

const DEBUG_PREFIX = "[pipeline.agy-pretool.v1]";
const PLUGIN_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PIPELINE_START_SKILL = join(PLUGIN_ROOT, "skills", "pipeline-start", "SKILL.md");
const LIFECYCLE_GUARD = join(PLUGIN_ROOT, "hooks", "guard-lifecycle-ready.mjs");
const AGY_NATIVE_DISPATCH_PREPARE = join(PLUGIN_ROOT, "scripts", "antigravity-native-dispatch-prepare.mjs");
const HOOK_STARTED_AT = Date.now();
// 17 (runner neutrality): the Antigravity manifest (hooks.json at the plugin root) gives this hook 30 s, so the adapter's own budget has to sit
// below that: with the old 42 s the host would have killed the hook before it could return its typed fail-closed denial. The shares are
// derived from the budget the way the Codex adapter derives its own (a cold lifecycle readback legitimately takes about ten seconds; it used to
// get 4 s here and ended in ETIMEDOUT, which the guard turns into a denial of an innocent call), and the push guard gets the larger share it needs.
const HOOK_BUDGET_MS = 28_000;
const LIFECYCLE_GUARD_BUDGET = Object.freeze({
  capMs: Math.floor(HOOK_BUDGET_MS / 2),
  reserveMs: Math.floor(HOOK_BUDGET_MS / 6),
});
const STDIN_TIMEOUT_MS = 1_000;
const STDIN_MAX_BYTES = 1024 * 1024;
const NESTED_GUARD_BUDGETS = Object.freeze({
  "guard-lifecycle-ready.mjs": LIFECYCLE_GUARD_BUDGET, "guard-dispatch.mjs": { capMs: 22_000, reserveMs: 4_000 },
  "guard-push.mjs": { capMs: 16_000, reserveMs: 6_000 }, default: { capMs: 8_000, reserveMs: 5_000 },
});
let completed = false;

function diagnostic(code, fields = {}) {
  const tokens = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${key}=${JSON.stringify(String(value).slice(0, 160))}`);
  process.stderr.write(`${DEBUG_PREFIX} code=${code}${tokens.length === 0 ? "" : ` ${tokens.join(" ")}`}\n`);
}

function humanOverrideFailureFields(error) {
  const git = String(error?.message ?? "").match(/\(operation=([A-Za-z0-9._=-]+), outcome=([A-Za-z0-9._=-]+)\)/u);
  return {
    name: error?.name,
    code: error?.code,
    ...(git ? { operation: git[1], outcome: git[2] } : {}),
  };
}

function nativeDispatchPreparationGuidance(projectRoot, code) {
  if (code === "AGY-NATIVE-ARTIFACT-EXISTS") return "A prepared artifact for this exact call is still valid: issue the same invoke_subagent call now instead of preparing again.";
  if (code !== "AGY-NATIVE-ARTIFACT-MISSING") return "The failure is distinct; inspect its code before preparing a replacement.";
  const action = renderHumanCopySafeCommand({
    label: "prepare native Antigravity dispatch",
    executable: process.execPath,
    argv: [
      AGY_NATIVE_DISPATCH_PREPARE,
      "prepare",
      "--root",
      projectRoot,
      "--request",
      placeholder("<native-dispatch-request.json>"),
    ],
  });
  return [
    "If no invoke_subagent call has launched, create the closed request containing packets and this call's own TypeName, Role and Prompt (plus Workspace or Model only when the call passes them), then prepare it with the loaded entrypoint. A request with a Subagents array prepares a shape this host never issues.",
    `Structured executable (tool/API, not a shell command): ${action.executable}`,
    `Structured argv (tool/API, not a shell command): ${JSON.stringify(action.argv)}`,
    "Copy one matching shell form:",
    action.text,
    "After prepared status and exit 0, pass the fields of the returned invocation unchanged as the invoke_subagent arguments. Do not retry a launched job.",
  ].join("\n");
}

export function allow() {
  if (completed) return;
  completed = true;
  process.stdout.write(`${JSON.stringify({ decision: "allow" })}\n`);
  process.exit(0);
}

export function deny(reason, debug = undefined) {
  if (completed) return;
  completed = true;
  if (debug) diagnostic(debug.code, debug.fields);
  process.stderr.write(`BLOCKED: ${reason}\n`);
  process.stdout.write(`${JSON.stringify({ decision: "deny", reason })}\n`);
  process.exit(2);
}

function remainingBudgetMs(reserveMs = 0) {
  return HOOK_BUDGET_MS - (Date.now() - HOOK_STARTED_AT) - reserveMs;
}

function timedOutSpawnResult() {
  const error = new Error("Antigravity PreToolUse hook budget is exhausted");
  error.code = "ETIMEDOUT";
  return { status: null, signal: "SIGTERM", error, stdout: "", stderr: "" };
}

function boundedSpawn(executable, args, options, { capMs, reserveMs }) {
  const available = remainingBudgetMs(reserveMs);
  if (available <= 0) return timedOutSpawnResult();
  return spawnSync(executable, args, {
    ...options,
    timeout: Math.max(1, Math.min(capMs, available)),
  });
}

function readStdinBounded(timeoutMs = STDIN_TIMEOUT_MS) {
  return new Promise((resolveInput, rejectInput) => {
    const chunks = [];
    let bytesRead = 0;
    let settled = false;
    const finish = (callback, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback(result);
    };
    const timer = setTimeout(() => {
      const error = new Error("Antigravity PreToolUse input did not close in time");
      error.code = "HOOK-STDIN-TIMEOUT";
      finish(rejectInput, error);
    }, timeoutMs);
    const readNext = () => {
      if (settled) return;
      const buffer = Buffer.allocUnsafe(64 * 1024);
      read(0, buffer, 0, buffer.length, null, (error, count) => {
        if (settled) return;
        if (error) {
          finish(rejectInput, error);
          return;
        }
        if (count === 0) {
          finish(resolveInput, Buffer.concat(chunks, bytesRead).toString("utf8"));
          return;
        }
        bytesRead += count;
        if (bytesRead > STDIN_MAX_BYTES) {
          const oversized = new Error("Antigravity PreToolUse input exceeds its byte limit");
          oversized.code = "HOOK-STDIN-OVERSIZED";
          finish(rejectInput, oversized);
          return;
        }
        chunks.push(buffer.subarray(0, count));
        const value = Buffer.concat(chunks, bytesRead).toString("utf8");
        try {
          JSON.parse(value);
          finish(resolveInput, value);
        } catch {
          readNext();
        }
      });
    };
    readNext();
  });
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

/** Normalize Antigravity / Cortex tool envelope into canonical tool_name & tool_input */
export function normalizeAntigravityToolInput(rawEnvelope) {
  if (!rawEnvelope || typeof rawEnvelope !== "object") {
    return { toolName: "", toolInput: {}, filePath: null, command: "", isReadOnly: false };
  }

  // Case 1: Antigravity toolCall envelope
  if (rawEnvelope.toolCall) {
    const name = String(rawEnvelope.toolCall.name ?? "");
    // M1: the measured invoke_subagent args may arrive JSON-string-encoded (Model as the string "flash" with its quotes).
    const args = name === "invoke_subagent" ? decodeNativeInvokeArgs(rawEnvelope.toolCall.args ?? {}) : (rawEnvelope.toolCall.args ?? {});
    if (name === "run_command") {
      const command = String(args.CommandLine ?? args.command ?? "");
      return {
        toolName: "Bash",
        toolInput: { command, cwd: args.Cwd },
        filePath: null,
        command,
        isReadOnly: false,
      };
    }
    if (name === "write_to_file" || name === "write_file") {
      const filePath = String((name === "write_file" ? args.Path : args.TargetFile) ?? args.file_path ?? "");
      return {
        toolName: "Write",
        toolInput: {
          file_path: filePath,
          content: (name === "write_file" ? args.Content : args.CodeContent) ?? args.content ?? "",
        },
        filePath,
        command: "",
        isReadOnly: false,
      };
    }
    if (name === "replace_file_content" || name === "edit_file") {
      const filePath = String((name === "edit_file" ? args.Path : args.TargetFile) ?? args.file_path ?? "");
      return {
        toolName: "Edit",
        toolInput: {
          file_path: filePath,
          old_string: (name === "edit_file" ? args.Target : args.TargetContent) ?? args.old_string ?? "",
          new_string: (name === "edit_file" ? args.Replacement : args.ReplacementContent) ?? args.new_string ?? "",
        },
        filePath,
        command: "",
        isReadOnly: false,
      };
    }
    if (name === "read_file") {
      return {
        toolName: "Read",
        toolInput: { file_path: args.Path },
        filePath: null,
        command: "",
        isReadOnly: true,
      };
    }
    if (name === "invoke_subagent") {
      const nativeEntryKeys = ["TypeName", "Role", "Prompt", "Model", "Workspace"];
      const hasBatch = Object.hasOwn(args, "Subagents");
      const hasFlat = nativeEntryKeys.some((key) => Object.hasOwn(args, key));
      const mixedNativeShape = hasBatch && hasFlat;
      const callShape = hasBatch ? "batch" : "flat";
      const allowedTopLevelKeys = hasBatch ? new Set(["Subagents", "model"]) : new Set(nativeEntryKeys);
      const unknownTopLevelKey = Object.keys(args).some((key) => !allowedTopLevelKeys.has(key));
      const flatEntry = hasBatch ? null : Object.fromEntries(nativeEntryKeys
        .filter((key) => Object.hasOwn(args, key)).map((key) => [key, args[key]]));
      const subagentsRaw = hasBatch
        ? (Array.isArray(args.Subagents) ? args.Subagents : [])
        : (Object.keys(flatEntry).length > 0 ? [flatEntry] : []);
      // D3 fix: carry every entry's type+prompt, not only index 0, so the Contamination Rule
      // check below can reach a Critic subagent sitting anywhere in a multi-subagent envelope.
      // Additive: kept OFF toolInput so canonicalPayload (built from toolInput, forwarded to
      // guard-dispatch.mjs) stays byte-identical to the existing single-subagent shape.
      const subagents = subagentsRaw.map((entry) => ({
        subagent_type: entry?.TypeName ?? entry?.Role ?? "",
        prompt: entry?.Prompt ?? "",
        model: entry?.Model,
        workspace: entry?.Workspace,
        role: entry?.Role,
      }));
      const firstSubagent = subagentsRaw.length > 0 ? subagentsRaw[0] : null;
      return {
        toolName: "Task",
        toolInput: firstSubagent ? {
          subagent_type: firstSubagent.TypeName ?? firstSubagent.Role ?? "",
          prompt: firstSubagent.Prompt ?? "",
          ...(hasBatch ? args : { ...args, Subagents: subagentsRaw }),
          ...(firstSubagent?.Model === undefined ? {} : { model: firstSubagent.Model }),
          ...(firstSubagent?.Workspace === undefined ? {} : { workspace: firstSubagent.Workspace }),
        } : args,
        filePath: null,
        command: "",
        isReadOnly: false,
        subagents,
        nativeSubagents: subagentsRaw,
        nativeCallShape: callShape,
        nativeShapeError: mixedNativeShape ? "AGY-NATIVE-SHAPE-MIXED"
          : unknownTopLevelKey ? "AGY-NATIVE-SHAPE-INVALID" : null,
      };
    }
    // Read-only or unmanaged tool calls in Antigravity
    const readOnlyTools = new Set([
      "view_file", "list_dir", "find_by_name", "grep_search", "read_url_content",
      "ask_question", "schedule", "manage_task", "send_message", "define_subagent",
      "manage_subagents", "generate_image",
    ]);
    return {
      toolName: name,
      toolInput: args,
      filePath: null,
      command: "",
      isReadOnly: readOnlyTools.has(name),
    };
  }

  // Case 2: Canonical tool_name / tool_input envelope
  const toolName = String(rawEnvelope.tool_name ?? "");
  const toolInput = rawEnvelope.tool_input ?? {};
  const filePath = typeof toolInput.file_path === "string" ? toolInput.file_path : null;
  const command = typeof toolInput.command === "string" ? toolInput.command : "";
  const isReadOnly = !["Bash", "apply_patch", "Edit", "Write", "Task", "Agent"].includes(toolName);
  return { toolName, toolInput, filePath, command, isReadOnly };
}

export function antigravityGuardPayload(input, normalized, projectRoot) {
  return {
    tool_name: normalized.toolName,
    tool_input: normalized.toolInput,
    cwd: projectRoot,
    tool_use_id: input?.tool_use_id ?? input?.toolUseId,
    // G20-49: the host's conversation id, the hook-observed owner of a governed native Goldfish dispatch (guard-dispatch).
    ...(typeof input?.conversationId === "string" ? { antigravity_conversation_id: input.conversationId } : {}),
    // C23: only the projection of a governed child sets this; the entry point strips a host-supplied value on every other call.
    ...(typeof input?.nativeChildCwd === "string" ? { native_child_cwd: input.nativeChildCwd } : {}),
    antigravity_artifact_host: antigravityArtifactHostContext(input),
  };
}

/**
 * AC-175C. Runs only for a shell call this hook is about to ADMIT. (1) Clears handoffs older than their lifetime, so no
 * handoff outlives its use: this hook sees every admitted shell call, which makes it the mandatory path for the routine.
 * (2) For the one command that needs it -- the sanctioned `runner-transcript-recovery.mjs export` of runner antigravity, whose
 * `--session-id` and `--exclude-session` both name the conversation THIS envelope belongs to -- writes the host context this
 * envelope carries into a single-use handoff bound to that conversation, project root and exact argv. Every other command,
 * runner, conversation or form writes nothing. A failure to write is a diagnostic, never a denial: the CLI then answers
 * `antigravity-host-context-unavailable`, exactly as before this handoff existed.
 */
function handOffAntigravityHostContext({ input, command, projectRoot, toolName }) {
  if (toolName !== "Bash") return;
  try {
    sweepAntigravityHostHandoffs({ root: projectRoot });
    const host = antigravityArtifactHostContext(input);
    if (host === undefined) return;
    const invocation = resolveSanctionedScriptInvocation(command, projectRoot);
    if (invocation === null || invocation.script !== TRANSCRIPT_RECOVERY_SCRIPT) return;
    const { args } = invocation;
    if (args[0] !== "export" || !sanctionedTranscriptRecoveryArgs(args, projectRoot)) return;
    const value = (flag) => args[args.indexOf(flag) + 1];
    if (value("--runner") !== "antigravity" || value("--session-id") !== host.conversationId
      || value("--exclude-session") !== host.conversationId || !antigravityArtifactLayoutIsValid(host, projectRoot)) return;
    const written = writeAntigravityHostHandoff({ root: projectRoot, host, args });
    if (written.status !== "written") diagnostic("antigravity-host-handoff-not-written", { reason: written.reason });
  } catch (error) {
    diagnostic("antigravity-host-handoff-failed", { name: error?.name, code: error?.code });
  }
}

/**
 * C21E. A close command's own process cannot learn its Antigravity conversation; this hook can. Runs only for a shell call about to be admitted and
 * only for a close command, so the cleanup producer can exclude the closing session's own descriptor. A failure is a diagnostic, never a denial.
 */
export function recordAntigravityCloseConversation({ input, command, projectRoot, toolName }) {
  if (toolName !== "Bash" || typeof input?.conversationId !== "string" || !isAntigravityCloseCommand(command)) return;
  try {
    const commonDir = resolveGitCommonDir(projectRoot);
    if (commonDir !== null) recordAntigravityCloseSession({ commonDir, conversationId: input.conversationId });
  } catch (error) {
    diagnostic("antigravity-close-session-not-recorded", { name: error?.name, code: error?.code });
  }
}

/**
 * AC-175D. The CLI consumes the handoff named by the export's `--session-id`, so an Antigravity export that names
 * another conversation could be served that conversation's unconsumed handoff. This refuses it while the envelope still
 * says which conversation is asking. Other runners and the own conversation are untouched; without a host context
 * there is nothing to compare, and the CLI answers `antigravity-host-context-unavailable` as before.
 */
export function foreignAntigravityExportReason({ input, command, projectRoot, toolName }) {
  if (toolName !== "Bash") return null;
  const host = antigravityArtifactHostContext(input);
  if (host === undefined) return null;
  const invocation = resolveSanctionedScriptInvocation(command, projectRoot);
  if (invocation === null || invocation.script !== TRANSCRIPT_RECOVERY_SCRIPT) return null;
  const { args } = invocation;
  if (args[0] !== "export") return null;
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  if (value("--runner") !== "antigravity") return null;
  if (value("--session-id") === host.conversationId && value("--exclude-session") === host.conversationId) return null;
  return `AGY-EXPORT-FOREIGN-CONVERSATION: an Antigravity transcript export may name only this conversation; pass --session-id ${host.conversationId} and --exclude-session ${host.conversationId}.`;
}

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

/** Path operands of one native read-only tool call. kind: "file" (contents of one file), "content"
 * (a search that reads file contents), "listing" (entry names only). A present-but-unusable operand,
 * or a file tool without one, is returned as { kind, malformed: true } and denied (fail closed). */
export function nativeReadTargets(toolName, toolInput) {
  const args = toolInput !== null && typeof toolInput === "object" ? toolInput : {};
  const operand = (kind, keys, { defaultsToRoot = false } = {}) => {
    const key = keys.find((name) => Object.hasOwn(args, name));
    if (key === undefined) return [defaultsToRoot ? { kind, value: "." } : { kind, malformed: true }];
    const value = args[key];
    return [typeof value === "string" && value.trim() !== "" && !value.includes("\0")
      ? { kind, value } : { kind, malformed: true }];
  };
  switch (toolName) {
    case "view_file": return operand("file", ["AbsolutePath", "file_path"]);
    case "Read": return operand("file", ["file_path", "AbsolutePath"]);
    case "list_dir": return operand("listing", ["DirectoryPath", "path"], { defaultsToRoot: true });
    case "find_by_name": return operand("listing", ["SearchDirectory", "path"], { defaultsToRoot: true });
    case "Glob": return operand("listing", ["path"], { defaultsToRoot: true });
    case "grep_search": return operand("content", ["SearchPath", "path"], { defaultsToRoot: true });
    case "Grep": return operand("content", ["path"], { defaultsToRoot: true });
    case "read_url_content": {
      const key = ["Url", "url", "URL"].find((name) => Object.hasOwn(args, name));
      const url = key === undefined ? undefined : args[key];
      if (typeof url !== "string" || !/^\s*file:/iu.test(url)) return [];
      try { return [{ kind: "file", value: fileURLToPath(url.trim()) }]; }
      catch { return [{ kind: "file", malformed: true }]; }
    }
    default: return [];
  }
}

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


export function isBootstrapReadCommand(value, {
  pipelineStartSkill = PIPELINE_START_SKILL,
  platform = process.platform,
} = {}) {
  if (typeof value !== "string" || value.trim() === "") return false;
  const command = value.trim();
  if (/^pwd(?:\s+-P)?$/u.test(command)) return true;
  const parsed = parseGuardCommand(command, process.cwd(), { platform });
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return false;
  const { executable, argv } = parsed.segments[0];
  let target = null;
  if (executable === "sed" && argv.length === 3 && argv[0] === "-n"
    && /^\d+(?:,\d+)?p$/u.test(argv[1])) target = argv[2];
  if (executable === "cat" && (argv.length === 1 || (argv.length === 2 && argv[0] === "--"))) {
    target = argv.at(-1);
  }
  if (/^Get-Content$/iu.test(executable)
    && (argv.length === 2 || argv.length === 3)
    && /^-LiteralPath$/iu.test(argv[0])
    && (argv.length === 2 || /^-Raw$/iu.test(argv[2]))) target = argv[1];
  if (platform === "win32" && /^type$/iu.test(executable) && argv.length === 1) target = argv[0];
  if (!target) return false;
  try { return resolve(target) === resolve(pipelineStartSkill); }
  catch { return false; }
}

/** True when a native read names the pipeline-start skill of the plugin copy this hook belongs to (same file the shell spellings read). */
export function isBootstrapSkillReadTarget(value, { pipelineStartSkill = PIPELINE_START_SKILL } = {}) {
  if (typeof value !== "string" || value.trim() === "") return false;
  try { return resolve(value) === resolve(pipelineStartSkill); } catch { return false; }
}

/** The one command the session bootstrap barrier admits, spelled so that
 * `isBootstrapReadCommand` accepts it: a `cat` of the quoted pipeline-start
 * SKILL path, with forward slashes on Windows. Returns null when no copy-safe
 * spelling exists, so a denial never advertises a command the barrier would
 * itself refuse. Authority is unchanged: this only names the admitted read. */
export function bootstrapBarrierConsumeCommand({
  pipelineStartSkill = PIPELINE_START_SKILL,
  platform = process.platform,
} = {}) {
  const path = platform === "win32" ? pipelineStartSkill.replaceAll("\\", "/") : pipelineStartSkill;
  const quote = !/["$`\\\r\n\0]/u.test(path) ? "\"" : (!/['\r\n\0]/u.test(path) ? "'" : null);
  if (quote === null) return null;
  const command = `cat ${quote}${path}${quote}`;
  return isBootstrapReadCommand(command, { pipelineStartSkill, platform }) ? command : null;
}

/** Denial text for a Bash/Edit/Write call while the session bootstrap barrier
 * is pending. The `Mandatory Session Bootstrap` prefix is matched by callers
 * and tests; the admitted command is appended so a denied session has a stated
 * way out. */
export function bootstrapBarrierDenialReason(options = {}) {
  const reason = "BLOCKED (Hardening Layer): Mandatory Session Bootstrap. You must execute 'pipeline-start' before performing any implementation work in this session.";
  const command = bootstrapBarrierConsumeCommand(options);
  if (command === null) return reason;
  return `${reason} Every Bash, Edit and Write call is refused until the barrier is consumed. The only admitted command is this read of the pipeline-start skill; run it as its own Bash call: ${command}`;
}

/** Inspect a scratch shell script before its contents can bypass the literal
 * `git` command selector below. A script containing any Git invocation is
 * routed through the user's next direct Git command, where the lifecycle and
 * destructive-operation guards receive the real argv. */
export function inspectScratchShellScript(command, projectRoot, {
  readFileSyncFn = readFileSync,
  realpathSyncFn = realpathSync,
} = {}) {
  if (typeof command !== "string" || typeof projectRoot !== "string") return { status: "not-scratch-script" };
  const parsed = parseGuardCommand(command, projectRoot);
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1 || parsed.operators.length !== 0) {
    return { status: "not-scratch-script" };
  }
  const { executable, argv } = parsed.segments[0];
  const shell = executable.split(/[\\/]/u).at(-1)?.toLowerCase();
  if (!new Set(["sh", "bash", "zsh", "dash"]).has(shell)) return { status: "not-scratch-script" };
  const scriptArg = argv.find((value) => typeof value === "string"
    && /(?:^|[\\/])scratch[\\/](?:[^\\/]+[\\/])*[^\\/]+\.(?:sh|bash)$/iu.test(value));
  if (!scriptArg) return { status: "not-scratch-script" };
  const scratchRoot = resolve(projectRoot, "scratch");
  const candidate = resolve(projectRoot, scriptArg);
  const rel = relative(scratchRoot, candidate);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return { status: "outside-scratch" };
  try {
    const physicalScratch = realpathSyncFn(scratchRoot);
    const physicalScript = realpathSyncFn(candidate);
    const physicalRel = relative(physicalScratch, physicalScript);
    if (physicalRel === ".." || physicalRel.startsWith(`..${sep}`) || isAbsolute(physicalRel)) {
      return { status: "outside-scratch" };
    }
    const source = readFileSyncFn(physicalScript, "utf8");
    return /\bgit(?:\.exe)?\b/iu.test(source)
      ? { status: "contains-git" }
      : { status: "safe-script" };
  } catch (error) {
    return error?.code === "ENOENT" ? { status: "missing-script" } : { status: "unreadable-script" };
  }
}

const isCriticName = (value) => typeof value === "string" && bareNativeType(value).trim().toLowerCase() === "critic";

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
    if (typeof args?.Recipient !== "string" || args.Recipient !== attributed.parentConversationId || typeof args.Message !== "string") return { status: "not-applicable" };
    if (typeof input.artifactDirectoryPath !== "string" || basename(input.artifactDirectoryPath) !== attributed.childConversationId) return { status: "not-applicable" };
    // The packet lives in the repository's common git directory; every workspace of the child (its worktree, then the main repository) resolves to the same one.
    const workspaces = (Array.isArray(input.workspacePaths) ? input.workspacePaths : []).filter((value) => typeof value === "string" && value.trim() !== "");
    let commonDir = null;
    for (const workspace of workspaces) { commonDir = resolveGitCommonDir(workspace); if (commonDir !== null) break; }
    if (commonDir === null) return { status: "unavailable" };
    return issueCriticSourceReturnFromMessage({ commonDir, runner: "antigravity", text: args.Message, nowMs, child: attributed.childConversationId, stepIdx: input.stepIdx });
  } catch { return { status: "unavailable" }; }
}

/** C21B: the one refusal a Critic child gets when its message to the parent carries no verdict while its packet waits for one. */
export const CRITIC_VERDICT_REQUIRED_DENIAL = "BLOCKED (Antigravity Critic return): CRITIC-VERDICT-JSON-REQUIRED: this message to your parent carries no machine-readable verdict that holds together (pass may be true only when no finding is blocker or major, briefing_violations is empty and trajectory_verdict is consistent), so the review cannot be bound to its packet and the feature close would need a PO signature. Send the same report again and end it with one fenced json block holding exactly the keys findings, deliberately_not_flagged, trajectory_verdict, trajectory_evidence, briefing_violations and pass (each finding: gap, risk, severity blocker|major|minor, evidence, spec_ref; trajectory_verdict: consistent|inconsistent|not verifiable). If you cannot state a verdict, send your message unchanged: this refusal happens once.";

// The Contamination Rule's trigger words for a Critic dispatch prompt (Hardening Layer below). Exported so the generators of Critic
// prompt lines (critic-dispatch-preflight.mjs) can be tested against the same rule: an Antigravity greenfield run on 2026-11-10 was
// refused after pasting the generated lines, because one of them said "security review".
export const CRITIC_DISPATCH_PROSE = /(?<![\w-])(you are|please|examine|look at|review)\b/i;

export async function runAntigravityPreToolGuard(rawInput) {
  // M4b: a native child in a branch worktree names the worktree FIRST in workspacePaths. The worktree is outside the project and carries no
  // governance marker, so every check below would see an ungoverned directory and allow the call (measured: even `git push origin main`).
  // A registered worktree is governed as its parent repository: confined to its own worktree first, then judged with every worktree path
  // mapped to the same relative path in the repository. A worktree-shaped directory that is NOT registered there is refused, never trusted.
  let parsedEarly = null;
  try { parsedEarly = JSON.parse(rawInput); } catch { parsedEarly = null; }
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
  // G20-43: a resolved model that differs from the registry cell is recorded in the verdict and noticed here (one stderr line), never denied.
  if (nativeChild.notice) diagnostic("agy-native-child-model-mismatch", { child: nativeChild.attributed.typeName, resolved: nativeChild.modelCheck.resolved, expected: nativeChild.modelCheck.expected.value, duty: nativeChild.modelCheck.expected.duty, effect: "notice only, this refuses nothing; a refusal of this call has its own BLOCKED line" });
  // G20-41: the Critic child's final send_message to its parent issues the Source return record, and one diagnostic line says what became of it when it was applicable.
  // C21B: the only call this decides is a verdict-less message while its packet waits for a verdict, and that one is refused once per child.
  if (input?.toolCall?.name === "send_message") {
    const criticReturn = issueAntigravityCriticReturn(input, nativeChild.attributed);
    if (criticReturn.status !== "not-applicable") diagnostic("critic-source-return", { status: criticReturn.status, packetId: criticReturn.packetId });
    if (criticReturn.refuse === true) deny(CRITIC_VERDICT_REQUIRED_DENIAL);
  }
  // The host owns its brain and config directories; an agent write there would forge a child's identity or message.
  const brainRefusal = ["Edit", "Write", "Bash"].includes(normalized.toolName)
    ? nativeBrainWriteRefusal({ filePath: normalized.filePath, command: normalized.command }) : null;
  if (brainRefusal !== null) deny(`BLOCKED (Antigravity native child): ${brainRefusal}`);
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
    if (String(subagentInput.name ?? "").toLowerCase().includes("critic")
      && subagentInput.enable_write_tools !== false) {
      deny("BLOCKED (Hardening Layer): Critic subagent must be defined with enable_write_tools: false to guarantee read-only isolation (ADR-0014).");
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
        const marker = join(readRoot, ".git", "agent-pipeline", "run", `session-${nativeHookSessionId(input, {})}`, "requires-bootstrap.pending");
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
    projectRoot = realpathSync(resolve(rawCwd));
  } catch (error) {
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
    if (
      /\b(?:node|python3?|ruby|perl|php)\s+(?:--eval\b|-(?:pe|p|e|c)\b)/.test(unquoted)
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
  const sessionBootstrapMarker = join(projectRoot, ".git", "agent-pipeline", "run", `session-${hookSessionId}`, "requires-bootstrap.pending");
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
      && /(?:^|\s)--(?:design-approval-request|design-workflow-approval-request|bootstrap-acknowledgement-receipt)\s+\S/u.test(command);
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

  function runNestedGuard(guardName, payload, memoryToolInput) {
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
    const guard = fileURLToPath(new URL(`./${guardName}`, import.meta.url));
    const result = boundedSpawn(process.execPath, [guard], {
      cwd: projectRoot,
      env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot, PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE: "1",
        PIPELINE_SUBAGENT_CALL: (childWorktree.status === "governed" || Boolean(nativeChild?.attributed)) ? "1" : "0" },
      encoding: "utf8",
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
        runNestedGuard(guardName, entryPayload, entryToolInput);
      }
      continue;
    }
    runNestedGuard(guardName, canonicalPayload, toolInput);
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
      deny(`BLOCKED (Antigravity dispatch preflight): ${nativeVerdict.code}: the complete invoke_subagent batch must be prepared and candidate-bound before launch.\n${nativeDispatchPreparationGuidance(projectRoot, nativeVerdict.code)}`);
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
      const lifecycle = boundedSpawn(process.execPath, [LIFECYCLE_GUARD, "--runner", "antigravity"], {
        cwd: projectRoot,
        env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot },
        encoding: "utf8",
        input: canonicalPayload,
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

  const GRAMMAR_DENIAL = /\bGUARD-(?:PARSE|OPERATOR|REDIRECT)-UNAPPROVED\b/u;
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
      { capMs: 2_000, reserveMs: 750 },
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
      process.stderr.write(
        `[pipeline-human-override] exact one-time capability consumed; plan=${consumed.planSha256}.\n`,
      );
      allow();
      return;
    }
    if (consumed.status === "non-liftable-recovery-required") {
      deny([consumed.cause, consumed.coDenialSummary, consumed.nextAction.reason].filter(Boolean).join("\n"));
    }

    let overrideGuidance = "";
    if (consumed.status === "absent" || consumed.status === "replan") {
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
    } else {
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
    deny(`${denials.map((entry) => entry.reason).join("\n")}${overrideGuidance}`);
  }

  if (warnings.length > 0) process.stderr.write(`${warnings.join("\n")}\n`);
  const foreignExport = foreignAntigravityExportReason({ input, command, projectRoot, toolName });
  if (foreignExport !== null) deny(foreignExport);
  handOffAntigravityHostContext({ input, command, projectRoot, toolName });
  recordAntigravityCloseConversation({ input, command, projectRoot, toolName });
  allow();
}

if (isDirectInvocation(import.meta.url)) {
  let rawInput;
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

  await runAntigravityPreToolGuard(rawInput);
}
