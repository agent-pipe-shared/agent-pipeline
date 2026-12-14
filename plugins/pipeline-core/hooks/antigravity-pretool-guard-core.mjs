// SPDX-License-Identifier: SUL-1.0
// Guard module "antigravity-pretool-guard-core" (layer 0), split out of antigravity-pretool-guard.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, read, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGuardCommand } from "./guard-command-grammar.mjs";
import { decodeNativeInvokeArgs } from "../lib/agy-native-goldfish.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { antigravityArtifactHostContext, antigravityArtifactLayoutIsValid, sweepAntigravityHostHandoffs, writeAntigravityHostHandoff } from "../lib/current-session-artifact-export.mjs";
import { isAntigravityCloseCommand, recordAntigravityCloseSession } from "../lib/antigravity-close-session.mjs";
import { READ_TARGET_CODE, READ_TARGET_EXACT_FILE_ADVICE, nativeReadCredentialTargetDenialText } from "../lib/guard/grammar-denials.mjs";
import { isAllowedPassiveReadTarget, isCredentialReadTarget } from "../lib/passive-read-policy.mjs";

const DEBUG_PREFIX = "[pipeline.agy-pretool.v1]";

export const PLUGIN_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const PIPELINE_START_SKILL = join(PLUGIN_ROOT, "skills", "pipeline-start", "SKILL.md");

const AGY_NATIVE_DISPATCH_PREPARE = join(PLUGIN_ROOT, "scripts", "antigravity-native-dispatch-prepare.mjs");

export const HOOK_STARTED_AT = Date.now();

const STDIN_TIMEOUT_MS = 1_000;

const STDIN_MAX_BYTES = 1024 * 1024;

let completed = false;

export function diagnostic(code, fields = {}) {
  const tokens = Object.entries(fields)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${key}=${JSON.stringify(String(value).slice(0, 160))}`);
  process.stderr.write(`${DEBUG_PREFIX} code=${code}${tokens.length === 0 ? "" : ` ${tokens.join(" ")}`}\n`);
}

export function humanOverrideFailureFields(error) {
  const git = String(error?.message ?? "").match(/\(operation=([A-Za-z0-9._=-]+), outcome=([A-Za-z0-9._=-]+)\)/u);
  return {
    name: error?.name,
    code: error?.code,
    ...(git ? { operation: git[1], outcome: git[2] } : {}),
  };
}

export async function nativeDispatchPreparationGuidance(projectRoot, code) {
  if (code === "AGY-NATIVE-ARTIFACT-EXISTS") return "A prepared artifact for this exact call is still valid: issue the same invoke_subagent call now instead of preparing again.";
  if (code !== "AGY-NATIVE-ARTIFACT-MISSING") return "The failure is distinct; inspect its code before preparing a replacement.";
  const { placeholder, renderHumanCopySafeCommand } = await import("../lib/copy-safe-command.mjs");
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
  // AGY-1525-2 (2026-12-05, ADR-0128): Antigravity CLI 1.5.25 treats non-zero exit codes from
  // user/workspace PreToolUse hooks as execution errors and fails OPEN. Blocking a tool call
  // requires exit 0 with {"decision": "deny", "reason": "..."} on stdout (hooks.md Error Handling).
  process.exit(0);
}

export function timedOutSpawnResult() {
  const error = new Error("Antigravity PreToolUse hook budget is exhausted");
  error.code = "ETIMEDOUT";
  return { status: null, signal: "SIGTERM", error, stdout: "", stderr: "" };
}

/**
 * C73 G12b (AC-264 closest, Antigravity report 5.2 item 3): the first calls of ONE governed child run in parallel hook processes, and each of them reaches the worktree recording
 * (evidence only). Without this the losers of the race failed with AGY-CHILD-WORKTREE-OPERATION-BOUND and repeated the heavy binding path. Exactly one process records; a call that finds the
 * recording in progress returns `record-in-progress` at once (observation never waits, never refuses), and the next call finds the finished record. A lock older than `staleMs` is taken over.
 */
export async function withChildRecordLock({ commonDir, childId, fn, staleMs = 30_000, fs = { openSync, closeSync, rmSync, statSync, mkdirSync } } = {}) {
  if (typeof childId !== "string" || !/^[A-Za-z0-9_.-]{1,160}$/u.test(childId)) return fn();
  const dir = join(commonDir, "agent-pipeline", "run", "agy-child-record-locks");
  const lock = join(dir, `${childId}.lock`);
  if (existsSync(join(commonDir, "agent-pipeline", "run", "agy-child-worktrees", `${childId}.json`))) return fn();
  const take = () => { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.closeSync(fs.openSync(lock, "wx", 0o600)); };
  try { take(); }
  catch (error) {
    if (error?.code !== "EEXIST") return fn();
    let age = 0;
    try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch { age = 0; }
    if (age <= staleMs) return { status: "record-in-progress" };
    try { fs.rmSync(lock, { force: true }); take(); } catch { return { status: "record-in-progress" }; }
  }
  try { return await fn(); } finally { try { fs.rmSync(lock, { force: true }); } catch { /* a lock that is already gone is released */ } }
}

export function readStdinBounded(timeoutMs = STDIN_TIMEOUT_MS) {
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
export async function handOffAntigravityHostContext({ input, command, projectRoot, toolName }) {
  if (toolName !== "Bash") return;
  try {
    sweepAntigravityHostHandoffs({ root: projectRoot });
    const host = antigravityArtifactHostContext(input);
    if (host === undefined) return;
    const [{ TRANSCRIPT_RECOVERY_SCRIPT }, { resolveSanctionedScriptInvocation, sanctionedTranscriptRecoveryArgs }] = await Promise.all([
      import("../lib/guard/constants.mjs"),
      import("../lib/guard/sanctioned-args-scripts.mjs"),
    ]);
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
export async function foreignAntigravityExportReason({ input, command, projectRoot, toolName }) {
  if (toolName !== "Bash") return null;
  const host = antigravityArtifactHostContext(input);
  if (host === undefined) return null;
  const [{ TRANSCRIPT_RECOVERY_SCRIPT }, { resolveSanctionedScriptInvocation }] = await Promise.all([
    import("../lib/guard/constants.mjs"),
    import("../lib/guard/sanctioned-args-scripts.mjs"),
  ]);
  const invocation = resolveSanctionedScriptInvocation(command, projectRoot);
  if (invocation === null || invocation.script !== TRANSCRIPT_RECOVERY_SCRIPT) return null;
  const { args } = invocation;
  if (args[0] !== "export") return null;
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  if (value("--runner") !== "antigravity") return null;
  if (value("--session-id") === host.conversationId && value("--exclude-session") === host.conversationId) return null;
  return `AGY-EXPORT-FOREIGN-CONVERSATION: an Antigravity transcript export may name only this conversation; pass --session-id ${host.conversationId} and --exclude-session ${host.conversationId}.`;
}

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

const WITNESS_SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/u, WITNESS_HOME_RE = /(?:^|\/)(?:home|Users)\/[^/]+|^[A-Za-z]:[\\/]/iu;
/** GF16-18: Append PII-safe JSONL witness record for an admitted Antigravity child Edit/Write (fail-open). */
export function recordAntigravityChildWriteWitness({ commonDir, childId, tool, repoRelativePath, outcome = "admitted" } = {}) {
  try {
    if (typeof commonDir !== "string" || !commonDir.trim() || commonDir.includes("\0") || typeof childId !== "string" || !WITNESS_SAFE_ID.test(childId) || (tool !== "Edit" && tool !== "Write") || typeof repoRelativePath !== "string" || !repoRelativePath.trim() || repoRelativePath.includes("\0")) return { ok: false };
    const rel = repoRelativePath.replaceAll("\\", "/").replace(/^\.\//u, ""), dir = join(commonDir, "agent-pipeline", "agy-child-writes"), filePath = join(dir, `${childId}.jsonl`);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith("../") || WITNESS_HOME_RE.test(rel)) return { ok: false };
    mkdirSync(dir, { recursive: true, mode: 0o700 }); appendFileSync(filePath, `${JSON.stringify({ ts: new Date().toISOString(), childId, tool, repoRelativePath: rel, outcome })}\n`, { encoding: "utf8", mode: 0o600 });
    return { ok: true, path: filePath };
  } catch { return { ok: false }; }
}
/** GF16-18: Resolve child id & relative path from hook context and append admitted Edit/Write witness. */
export function recordHookChildWriteWitness({ input, childWorktree, nativeChild, projectRoot, toolName, filePath, commonDir }) {
  if ((childWorktree.status === "governed" || nativeChild?.attributed) && (toolName === "Edit" || toolName === "Write")) recordAntigravityChildWriteWitness({ commonDir, childId: nativeChild?.attributed?.childConversationId ?? (typeof input?.conversationId === "string" && input.conversationId ? input.conversationId : (childWorktree.status === "governed" ? childWorktree.worktreeRoot.split(/[/\\]/u).pop().replace(/[^A-Za-z0-9._-]/gu, "_").slice(0, 128) : null)), tool: toolName, repoRelativePath: relative(projectRoot, resolve(projectRoot, filePath)).split(sep).join("/"), outcome: "admitted" });
}

function isPathInsideRoot(candidate, root) {
  const norm = (value) => (process.platform === "win32" ? value.toLowerCase() : value);
  const rel = relative(norm(root), norm(candidate));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

async function nativeReadTargetDenial() {
  const { readTargetProtectedRootsAdvice } = await import("../lib/guard/read-scope.mjs");
  return `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${READ_TARGET_CODE}: use an exact passive path outside protected credential roots.\n`
    + `${READ_TARGET_EXACT_FILE_ADVICE}\n${readTargetProtectedRootsAdvice()}`;
}

/** null when the target is admitted, otherwise the agent-visible denial text. */
export async function nativeReadTargetRefusal(target, projectRoot, workspaceRoots = []) {
  if (target.malformed) return nativeReadTargetDenial();
  if (isCredentialReadTarget(target.value, {
    rootDir: projectRoot, recursive: target.kind === "content", directoryListing: target.kind === "listing",
  })) return nativeReadCredentialTargetDenialText().trimEnd();
  if (target.kind === "file") {
    // C108 fast path: when an existing regular file lies outside PLUGIN_ROOT and isAllowedPassiveReadTarget admits it,
    // readToolScopeVerdict is guaranteed to return verdict(0) (pluginPath === null, scoped === true). Defer loading
    // read-scope.mjs (~440 transitive modules) to plugin reads, missing files, WSL UNC paths, and denials.
    if (typeof target.value === "string" && target.value.trim() !== "" && !target.value.includes("\0") && !target.value.startsWith("~")) {
      try {
        const lexical = resolve(projectRoot, target.value);
        const physical = realpathSync(lexical);
        let realPluginRoot = PLUGIN_ROOT;
        try { realPluginRoot = realpathSync(PLUGIN_ROOT); } catch {}
        const touchesPlugin = isPathInsideRoot(lexical, PLUGIN_ROOT) || isPathInsideRoot(physical, PLUGIN_ROOT)
          || isPathInsideRoot(lexical, realPluginRoot) || isPathInsideRoot(physical, realPluginRoot);
        if (!touchesPlugin && isAllowedPassiveReadTarget(target.value, { rootDir: projectRoot, recursive: true })) return null;
      } catch { /* missing file or unresolvable path: fall through to full readToolScopeVerdict */ }
    }
    const { readToolScopeVerdict } = await import("../lib/guard/read-scope.mjs");
    const verdict = readToolScopeVerdict({ tool_name: "Read", tool_input: { file_path: target.value } }, projectRoot, {});
    return verdict.exitCode === 0 ? null : (String(verdict.stderr).trim() || await nativeReadTargetDenial());
  }
  const allowed = isAllowedPassiveReadTarget(target.value, {
    rootDir: projectRoot,
    ...(target.kind === "content" ? { recursive: true } : { directoryListing: true }),
    additionalRecursiveRoots: workspaceRoots,
  });
  return allowed ? null : nativeReadTargetDenial();
}
