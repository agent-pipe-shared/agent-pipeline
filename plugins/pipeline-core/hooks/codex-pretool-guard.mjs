#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/** Translate provider-neutral guard exits into Codex PreToolUse denials. */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, read, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  isForbiddenCrossRepositoryMutation,
  isReadOnlyDiagnosticCommand,
  isSanctionedLifecycleCommand,
  isSanctionedStartPreflightInvocation,
} from "./guard-lifecycle-ready.mjs";
import {
  consumeHumanGuardOverride,
  classifyNonLiftableGuardDenials,
  humanGuardOverrideInternals,
  recordHumanGuardDenial,
} from "../lib/human-guard-override.mjs";
import { denialsDeclareNoOverride } from "../lib/human-guard-override-denial-footer.mjs";
import { USER_SOURCE_PATH, readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { loadRuntimeProjectionV3OwnedKeys } from "../lib/runtime-projection-v3.mjs";
import {
  boundedCopySafeCommand,
  boundedOpaqueCopyCommand,
  forcedQuote,
  placeholder,
} from "../lib/copy-safe-command.mjs";
import {
  nativeHookSessionId,
  rememberedNativeHookFailure,
  rememberNativeHookFailure,
} from "../lib/native-hook-failure-memory.mjs";
import { WHO_ACTS_NEXT_AUTHOR_REPAIR, WHO_ACTS_NEXT_EXTERNAL_OPERATOR } from "../lib/guard/po-commands.mjs";
import { parseGuardCommand } from "./guard-command-grammar.mjs";
import { commandIsGitPush } from "../lib/git-cmd.mjs";
import { classifyGhCommand } from "../lib/gh-cmd.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { nativeHookGovernanceAdmission } from "./hook-governance-admission.mjs";
import { isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { hostCommitWaitCommand, readNativeGoldfishStopOutcome } from "../lib/native-goldfish-stop-outcome.mjs";
import { countActiveCodexWorkers, evaluateCodexWaitTimeout, evaluateGoldfishWaveGate, evaluateParallelWaveGate } from "../lib/parallel-wave-gate.mjs";
import { runAdapterGuard } from "../lib/adapter-guard-evaluate.mjs";
// Repository admission precedes hook input hardening and all governed effects.



// Same pure, no-I/O reuse pattern as scripts/repair-map.mjs: the secret-eligibility
// screen lives once in eligibility() and is never reimplemented here (GF-060, F2).
const { commandDisclosureFields } = humanGuardOverrideInternals;

const DEBUG_PREFIX = "[pipeline.codex-pretool.v1]";
const PLUGIN_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PIPELINE_START_SKILL = join(PLUGIN_ROOT, "skills", "pipeline-start", "SKILL.md");
const HOOK_STARTED_AT = Date.now();
// `apply_patch` delegates its path checks to two sequential legacy guards for
// every touched file.  The provider timeout therefore needs room for the
// complete bounded chain plus a final typed-recovery window; a 9s adapter
// budget made a multi-file patch impossible even when every guard was healthy.
const HOOK_BUDGET_MS = 42_000;
// Cold lifecycle readback legitimately takes about ten seconds in a source
// checkout.  Derive its bounded share and recovery reserve from the outer
// provider budget so the adapter leaves time to return a typed fail-closed
// denial instead of timing out before the guard can report one.
const LIFECYCLE_GUARD_BUDGET = Object.freeze({
  capMs: Math.floor(HOOK_BUDGET_MS / 2),
  reserveMs: Math.floor(HOOK_BUDGET_MS / 6),
});
const STDIN_TIMEOUT_MS = 1_000;
const STDIN_MAX_BYTES = 1024 * 1024;
const NESTED_GUARD_BUDGETS = Object.freeze({
  // A recorded production push-guard run needed 14,090ms. Give this
  // proof-heavy guard a bounded 24s share while preserving 8s for the
  // adapter's typed fail-closed recovery inside the unchanged 42s ceiling.
  "guard-push.mjs": { capMs: 24_000, reserveMs: 8_000 },
  "guard-apply-patch.mjs": { capMs: 36_000, reserveMs: 5_000 },
  default: { capMs: 8_000, reserveMs: 5_000 },
});
let completed = false;
let unboundCodexDiag = "";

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

/**
 * NVA-CF-FORCEDQUOTE: the ONE renderer for an override/repair-ceremony
 * command line -- never a hand-assembled template-literal string. `script`
 * (the guard-human-override.mjs invocation path) and a designated `--repo`/
 * `--author-source-root` argv value are forced double-quoted via
 * forcedQuote() to stay byte-identical to this file's own pinned guidance
 * text (codex-pretool-guard.test.mjs); every other real value renders
 * through boundedCopySafeCommand()'s ordinary shellWord() path, and every
 * `<...>`/`"<...>"` human fill-in hint stays a placeholder() passthrough.
 */
function renderOverrideCommand(script, argv) {
  return boundedCopySafeCommand({ executable: process.execPath, argv: [forcedQuote(script), ...argv] }).command;
}

function deny(reason, debug = undefined) {
  if (completed) return;
  completed = true;
  if (debug) diagnostic(debug.code, debug.fields);
  process.stdout.write(`${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: `${reason}${unboundCodexDiag}`,
    },
  })}\n`);
  process.exit(0);
}

function remainingBudgetMs(reserveMs = 0) {
  return HOOK_BUDGET_MS - (Date.now() - HOOK_STARTED_AT) - reserveMs;
}

function timedOutSpawnResult() {
  const error = new Error("Codex PreToolUse hook budget is exhausted");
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
      const error = new Error("Codex PreToolUse input did not close in time");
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
          const oversized = new Error("Codex PreToolUse input exceeds its byte limit");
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

// Codex reports a bare "hook exited with code 1" when an uncaught adapter
// exception escapes. Convert those into the normal, fail-closed hook response
// and leave a sanitized diagnostic for the next attended invocation.
process.on("uncaughtException", (error) => {
  deny("Codex PreToolUse guard failed internally; pipeline guards fail closed.", {
    code: "adapter-uncaught",
    fields: { name: error?.name, code: error?.code },
  });
});
process.on("unhandledRejection", (reason) => {
  deny("Codex PreToolUse guard failed internally; pipeline guards fail closed.", {
    code: "adapter-unhandled-rejection",
    fields: { name: reason?.name, code: reason?.code },
  });
});

let rawInput;
try { rawInput = await readStdinBounded(); }
catch (error) {
  if (!observeGovernanceScope({ rootDir: process.cwd() }).requiresEnforcement) process.exit(0);
  deny("Codex PreToolUse input was unavailable within the hook budget; pipeline guards fail closed.", {
    code: "stdin-read-failed",
    fields: { name: error?.name, code: error?.code },
  });
}

const scopeAdmission = nativeHookGovernanceAdmission({ runner: "codex", rawInput });
if (!scopeAdmission.requiresEnforcement) {
  if (scopeAdmission.destructiveDenial) deny(scopeAdmission.destructiveDenial);
  process.exit(0);
}
let input;
try { input = JSON.parse(rawInput); }
catch { deny("Codex PreToolUse input is not valid JSON; pipeline guards fail closed."); }

const toolName = String(input?.tool_name ?? "");
const filePath = input?.tool_input?.file_path;
const command = String(input?.tool_input?.command ?? "");
const toolInputSha256 = createHash("sha256")
  .update(JSON.stringify(input?.tool_input ?? {}))
  .digest("hex");
// Codex supplies the session working directory in the native hook envelope and
// also launches the hook from that directory. CLAUDE_PROJECT_DIR belongs to
// the Claude compatibility surface and may be inherited from another process;
// using it here can make the guard inspect a different repository than the
// tool call it is deciding.
let projectRoot;
try {
  const nativeCwd = typeof input?.cwd === "string" && input.cwd.trim() !== ""
    ? input.cwd
    : process.cwd();
  projectRoot = realpathSync(resolve(nativeCwd));
} catch (error) {
  deny("Codex PreToolUse project root is unavailable; pipeline guards fail closed.", {
    code: "project-root-unavailable",
    fields: { name: error?.name, code: error?.code },
  });
}
// Same pure, no-I/O secret screen `eligibility()` already provides
// (lib/human-guard-override.mjs), shared by every external-operator guidance
// site in this file that discloses the literal command: never reimplement
// the secret detection, and never let the two sites drift on when disclosure
// is safe (GF-059/GF-064; backlog:
// cross-repository-boundary-guidance-still-omits-the-literal-command).
// Fails closed (`command`/`copyCommand` both null) on anything unexpected
// from the probe itself, matching every sibling external-operator route.
// Two caveats that apply at every call site, not just one:
// - eligibility()'s secret screen is pattern-based, not exhaustive: it matches
//   known credential shapes (gh*_ tokens, github_pat_, AKIA-style keys, PEM
//   private-key headers, token/password/secret=<value> assignments) but does
//   NOT catch every credential shape -- e.g. a bare `Authorization: Bearer
//   <JWT>`-style value is NOT flagged (`eligible: true`) and would be emitted
//   verbatim (Critic F2, GF-064). Closing that gap means widening the shared
//   regex, which is a separate change from this helper's job.
// - `tool === "Bash"` is a real, load-bearing restriction, not a formality:
//   Codex passes the full patch body in `tool_input.command` for an
//   apply_patch call (the same field eligibility() reads), so `rawCommand`
//   holds the ENTIRE patch body for apply_patch, not "". This gate is what
//   actually stops that body from being emitted verbatim here (Critic F3,
//   GF-064).
// `copyCommand` is a bounded, pre-quoted rendering of the same exact command
// (GF-094) so a relaying agent can copy it verbatim instead of re-quoting it;
// it is never an additional disclosure path -- gated by the exact same
// `commandIsSafe` conjunct as `command`, never independently.
const lifecycleGoverned = observeGovernanceScope({ rootDir: projectRoot }).requiresEnforcement;
const isLifecycleTool = toolName === "Bash" && isSanctionedLifecycleCommand(command, projectRoot);
// The prescribed bootstrap preflight is a sanctioned lifecycle command, but it
// is also the lifecycle guard's only receipt-writing entry point. Route this
// exact invocation through the guard so a dispatched Codex agent can satisfy
// its first-write obligation; every other sanctioned lifecycle command stays
// on the existing fast path.
const isPrescribedBootstrapPreflight = toolName === "Bash"
  && isSanctionedStartPreflightInvocation(command, projectRoot);

/** Permit only the bootstrap's own immutable identity/read step. */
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

/** Fast-path pure read-only in-root diagnostic commands to avoid heavyweight lifecycle scans. */
export function isReadOnlyDiagnostic(toolName, command, projectRoot) {
  return toolName === "Bash"
    && !isForbiddenCrossRepositoryMutation(command, projectRoot)
    && isReadOnlyDiagnosticCommand(command, projectRoot);
}

/** Check if an active, cryptographically bound session descriptor or bootstrap receipt exists. */
export function hasActiveSessionAttestation(projectRoot, sessionId, agentId = null) {
  if (!sessionId && !agentId) return false;
  const commonGitDir = resolveGitCommonDir(projectRoot) ?? join(projectRoot, ".git");
  if (sessionId) {
    const descriptorPath = join(commonGitDir, "agent-pipeline", "session-descriptors", "active", `${sessionId}.json`);
    try {
      if (existsSync(descriptorPath)) {
        const descriptor = JSON.parse(readFileSync(descriptorPath, "utf8"));
        if (descriptor && descriptor.sessionId === sessionId) return true;
      }
    } catch { /* fail closed */ }
  }
  const effectiveAgentId = agentId ?? sessionId;
  if (effectiveAgentId) {
    const receiptPath = join(commonGitDir, "agent-pipeline", "bootstrap-receipt", `${effectiveAgentId}.json`);
    try {
      if (existsSync(receiptPath)) {
        const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
        if (receipt && (receipt.agentId === effectiveAgentId || receipt.sessionId === effectiveAgentId)) return true;
      }
    } catch { /* fail closed */ }
  }
  return false;
}

/**
 * Check whether Codex PreToolUse carries an active SubagentStart-bound Native Host-Commit worker
 * (`agent_id` present on the child thread, never on the parent orchestrator thread).
 */
export function hasActiveCodexNativeWorkerBinding(projectRoot, sessionId, agentId) {
  if (typeof sessionId !== "string" || sessionId === "" || typeof agentId !== "string" || agentId === "") return false;
  if (agentId === sessionId) return false;
  try {
    const commonGitDir = resolveGitCommonDir(projectRoot) ?? join(projectRoot, ".git");
    const nativeDir = join(commonGitDir, "agent-pipeline", "run", "native-goldfish-host-commit");
    const assocHash = createHash("sha256").update(`${sessionId}\0${agentId}`).digest("hex");
    const assocPath = join(nativeDir, `agent-codex-${assocHash}.json`);
    if (!existsSync(assocPath)) return false;
    const assoc = JSON.parse(readFileSync(assocPath, "utf8"));
    if (!assoc || assoc.schema !== "pipeline.native-goldfish-host-agent-binding.v1"
      || assoc.runner !== "codex" || assoc.sessionId !== sessionId || assoc.agentId !== agentId
      || typeof assoc.pendingFile !== "string" || !assoc.pendingFile.startsWith("pending-codex-")
      || !assoc.pendingFile.endsWith(".json") || assoc.pendingFile.includes("/") || assoc.pendingFile.includes("\\")
      || typeof assoc.pendingSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(assoc.pendingSha256)) {
      return false;
    }
    if (existsSync(join(nativeDir, `authority-terminal-${assoc.pendingSha256}.json`))) return false;
    const pendingPath = join(nativeDir, assoc.pendingFile);
    if (!existsSync(pendingPath)) return false;
    const pendingBytes = readFileSync(pendingPath);
    return createHash("sha256").update(pendingBytes).digest("hex") === assoc.pendingSha256;
  } catch {
    return false;
  }
}

const ORCHESTRATOR_BUSY_POLL_MAX_PROBES = 2;
const PASSIVE_POLL_COMMAND_RE = /^(?:git\s+(?:status|diff|log)\b|ls\b|cat\b|sed\b|head\b|tail\b|rg\b|grep\b|find\b)/u;

/**
 * C41: While a bound Codex Native Host-Commit worker is actively running, limit passive
 * working-tree inspection probes by the parent Orchestrator (no `agent_id`) to 2 calls.
 * Breaks the 15-40s `wait_agent` -> `git status`/`cat`/`rg` busy-poll loop mechanically
 * without blocking the worker itself or any `node` Pipeline dispatch/repair command.
 */
function childStopEnded(commonGitDir, dispatchId, createdAtMs) {
  try {
    if (readNativeGoldfishStopOutcome({ commonDir: commonGitDir, dispatchId, after: new Date(createdAtMs).toISOString() }) !== null) return true;
    const diagnostics = join(commonGitDir, "agent-pipeline", "run", "native-goldfish-host-diagnostics");
    for (const name of readdirSync(diagnostics)) {
      if (!/^stop-failure-.+\.json$/u.test(name)) continue;
      try { if (JSON.parse(readFileSync(join(diagnostics, name), "utf8"))?.dispatchId === dispatchId) return true; } catch { /* unreadable record: not a signal */ }
    }
  } catch { /* no diagnostics directory or no outcome: the child has not ended */ }
  return false;
}

// C73 G2 (CX12): a read of the Pipeline's own reference material (the plugin's skills/templates/docs and the project's docs/; a project templates/ is product source and is not included) shows nothing about a running worker, so it is no working-tree probe and spends none of the budget.
// Only a plain read command whose every path operand resolves inside those directories is exempt: a product file, a mixed operand, a `..` traversal, a chain, a substitution or a command without a path operand still counts.
const REFERENCE_READ_COMMAND_RE = /^(?:cat|sed|head|tail|rg|grep|ls|find)\b/u;
// Fail closed: only the flags listed per command are read; any other flag (an attached pattern or script such as --regexp=x, -ex, --expression=x, a mutating -i) makes the read count. The pattern or script positional is skipped, every other positional is a path.
// A path that a bound worker may write (its allowedPaths, or a directory holding one) is never exempt, whichever directory it sits in.
const REFERENCE_READ_SHAPES = {
  cat: { clusters: "nbsETvA", values: [], long: [] },
  head: { clusters: "qv", values: ["-n", "-c"], long: [], numeric: true },
  tail: { clusters: "qv", values: ["-n", "-c"], long: [], numeric: true },
  ls: { clusters: "lahRA1FdtSr", values: [], long: [] },
  sed: { clusters: "nErsuz", values: [], long: [], pattern: true },
  rg: { clusters: "nilcwvsHhNISFxuaU", values: ["-A", "-B", "-C", "-m", "-g"], long: ["--files", "--no-heading", "--line-number", "--ignore-case", "--files-with-matches", "--count", "--fixed-strings"], pattern: true },
  grep: { clusters: "nilcwvsHhrEFxaI", values: ["-A", "-B", "-C", "-m"], long: [], pattern: true },
  find: { clusters: "", values: [], long: [] },
};
const physicalPath = (path) => {
  try { return realpathSync(path); } catch { /* not there: resolve its directory instead */ }
  try { return join(realpathSync(dirname(path)), basename(path)); } catch { return path; }
};
function isReferenceRead(command, projectRoot, boundPaths = []) {
  if (/[`$\n\r]/u.test(command) || /[;&|<>()\\]/u.test(command.replace(/"[^"]*"|'[^']*'/gu, ""))) return false;
  const tokens = (command.match(/"[^"]*"|'[^']*'|\S+/gu) ?? []).map((token) => (/^(["']).*\1$/u.test(token) ? token.slice(1, -1) : token));
  const name = tokens.shift(), shape = REFERENCE_READ_SHAPES[name];
  if (!Object.hasOwn(REFERENCE_READ_SHAPES, name)) return false;
  let operands = [], listing = false;
  if (name === "find") {
    const at = tokens.findIndex((token) => token.startsWith("-"));
    const predicates = at < 0 ? [] : tokens.slice(at);
    for (let index = 0; index < predicates.length; index += 1) {
      if (["-name", "-iname", "-type", "-maxdepth", "-mindepth", "-path", "-ipath"].includes(predicates[index])) index += 1;
      else if (predicates[index] !== "-print") return false;
    }
    operands = at < 0 ? tokens : tokens.slice(0, at);
  } else {
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (token.startsWith("--")) { if (!shape.long.includes(token)) return false; if (token === "--files") listing = true; continue; }
      if (token.length > 1 && token.startsWith("-")) {
        if (shape.values.includes(token)) { index += 1; if (index >= tokens.length) return false; continue; }
        if (shape.numeric === true && /^-\d+$/u.test(token)) continue;
        if (shape.clusters !== "" && new RegExp(`^-[${shape.clusters}]+$`, "u").test(token)) continue;
        return false;
      }
      operands.push(token);
    }
    if (shape.pattern === true && !listing) operands = operands.slice(1);
  }
  if (operands.length === 0) return false;
  const roots = [join(PLUGIN_ROOT, "skills"), join(PLUGIN_ROOT, "templates"), join(PLUGIN_ROOT, "docs"), join(PLUGIN_ROOT, "scripts"), join(PLUGIN_ROOT, "lib"), join(projectRoot, "docs")].map(physicalPath);
  const bound = boundPaths.filter((path) => typeof path === "string" && path !== "").map((path) => physicalPath(resolve(projectRoot, path)));
  return operands.every((operand) => {
    if (operand.startsWith("~")) return false;
    const absolute = physicalPath(resolve(projectRoot, operand));
    const within = (outer, inner) => inner === outer || inner.startsWith(`${outer}${sep}`);
    return roots.some((root) => within(root, absolute)) && !bound.some((path) => within(path, absolute) || within(absolute, path));
  });
}

function evaluateOrchestratorBusyPoll(projectRoot, sessionId, agentId, toolName, command) {
  if (toolName !== "Bash" || (typeof agentId === "string" && agentId !== "")) return null;
  if (typeof sessionId !== "string" || sessionId === "") return null;
  const trimmed = String(command ?? "").trim();
  if (!PASSIVE_POLL_COMMAND_RE.test(trimmed)) return null;
  try {
    const commonGitDir = resolveGitCommonDir(projectRoot) ?? join(projectRoot, ".git");
    const nativeDir = join(commonGitDir, "agent-pipeline", "run", "native-goldfish-host-commit");
    if (!existsSync(nativeDir)) return null;
    // C42: clean up any legacy orchestrator-poll-*.json left in native-goldfish-host-commit/ by C41;
    // that directory is strictly audited by the session authority registry (SDC-AUTHORITY-UNAVAILABLE).
    for (const stale of readdirSync(nativeDir)) {
      if (stale.startsWith("orchestrator-poll-") && stale.endsWith(".json")) {
        try { rmSync(join(nativeDir, stale), { force: true }); } catch { /* best-effort self-heal */ }
      }
    }
    const live = [];
    for (const name of readdirSync(nativeDir)) {
      if (!name.startsWith("agent-codex-") || !name.endsWith(".json")) continue;
      try {
        const assoc = JSON.parse(readFileSync(join(nativeDir, name), "utf8"));
        if (!assoc || assoc.schema !== "pipeline.native-goldfish-host-agent-binding.v1"
          || assoc.runner !== "codex" || assoc.sessionId !== sessionId
          || typeof assoc.pendingFile !== "string" || typeof assoc.pendingSha256 !== "string"
          || !/^[a-f0-9]{64}$/u.test(assoc.pendingSha256)) continue;
        if (existsSync(join(nativeDir, `authority-terminal-${assoc.pendingSha256}.json`))) continue;
        const pendingPath = join(nativeDir, assoc.pendingFile);
        if (!existsSync(pendingPath)) continue;
        const pendingBytes = readFileSync(pendingPath);
        if (createHash("sha256").update(pendingBytes).digest("hex") !== assoc.pendingSha256) continue;
        let dispatchId = assoc.agentId ?? "worker";
        let boundCandidate = null, createdAtMs = 0, allowedPaths = [], declaredId = false;
        try {
          const parsedPending = JSON.parse(pendingBytes.toString("utf8"));
          if (Array.isArray(parsedPending?.binding?.allowedPaths)) allowedPaths = parsedPending.binding.allowedPaths.filter((path) => typeof path === "string");
          if (typeof parsedPending?.binding?.dispatchId === "string") { dispatchId = parsedPending.binding.dispatchId; declaredId = true; }
          if (typeof parsedPending?.binding?.candidateCommit === "string") boundCandidate = parsedPending.binding.candidateCommit;
          if (Number.isSafeInteger(parsedPending?.createdAtMs) && parsedPending.createdAtMs > 0) createdAtMs = parsedPending.createdAtMs;
        } catch { /* fallback to agentId */ }
        // C42: a slice whose dispatch record already landed in evidence/ is settled, never live.
        if (typeof dispatchId === "string" && existsSync(join(projectRoot, "evidence", `dispatch-record-${dispatchId}.json`))) continue;
        // C68 D5 (X9): a child whose stop already ended (a recorded stop outcome, a checkpoint included, or a stop-failure record) executes nothing: it is not busy,
        // whether or not the terminal marker or the dispatch record exists yet.
        if (childStopEnded(commonGitDir, dispatchId, createdAtMs)) continue;
        live.push({ pendingSha256: assoc.pendingSha256, dispatchId, boundCandidate, allowedPaths, agentId: assoc.agentId, after: declaredId && createdAtMs > 0 ? new Date(createdAtMs).toISOString() : null });
      } catch { /* ignore unreadable entry */ }
    }
    if (live.length === 0) return null;
    // C42: a binding whose candidateCommit no longer matches HEAD has already been landed or superseded (e.g. after restart / host-commit-recover).
    let currentHead = null;
    try {
      const headRes = spawnSync("git", ["-C", projectRoot, "rev-parse", "--verify", "HEAD"], { encoding: "utf8", shell: false, timeout: 2_000 });
      if (headRes.status === 0) currentHead = String(headRes.stdout ?? "").trim();
    } catch { currentHead = null; }
    const activeLive = currentHead === null
      ? live
      : live.filter((entry) => entry.boundCandidate === null || entry.boundCandidate === currentHead);
    if (activeLive.length === 0) return null;
    // C73 G2 (CX12): a read of the Pipeline's own reference material is no probe and spends none of the budget; a path a live worker may write is never reference material.
    if (REFERENCE_READ_COMMAND_RE.test(trimmed) && isReferenceRead(trimmed, projectRoot, activeLive.flatMap((entry) => entry.allowedPaths))) return null;
    activeLive.sort((a, b) => a.pendingSha256.localeCompare(b.pendingSha256));
    const fingerprint = createHash("sha256").update(activeLive.map((x) => x.pendingSha256).join("\0")).digest("hex").slice(0, 24);
    // C42: store poll counter outside native-goldfish-host-commit/ so the session authority registry never sees an unknown file.
    const pollDir = join(commonGitDir, "agent-pipeline", "run", "codex-orchestrator-poll");
    mkdirSync(pollDir, { recursive: true, mode: 0o700 });
    const counterPath = join(pollDir, `orchestrator-poll-${fingerprint}.json`);
    let count = 0;
    try {
      if (existsSync(counterPath)) {
        const prev = JSON.parse(readFileSync(counterPath, "utf8"));
        if (Number.isSafeInteger(prev?.count) && prev.count >= 0) count = prev.count;
      }
    } catch { count = 0; }
    count += 1;
    try {
      writeFileSync(counterPath, `${JSON.stringify({ schema: "pipeline.codex-orchestrator-poll.v1", count, updatedAtMs: Date.now() })}\n`, { mode: 0o600 });
    } catch { /* non-fatal */ }
    if (count <= ORCHESTRATOR_BUSY_POLL_MAX_PROBES) return null;
    const names = [...new Set(activeLive.map((x) => x.dispatchId))].join(", ");
    // C75 Y: the refusal carries its one bounded wait as the typed retry action the other guards carry: the prepared dispatch's wait-host-commit command (the shape of the prepare answer's hostCommitWaitAction) for one live worker whose command is known, else wait_agent with the floor and the live workers' agent ids.
    const [only] = activeLive, known = activeLive.length === 1 && only.after !== null && hostCommitWaitCommand({ root: projectRoot, dispatchId: only.dispatchId, after: only.after }) !== null;
    const wait = known ? { executable: "node", argv: [join(PLUGIN_ROOT, "scripts", "wait-host-commit.mjs"), "--root", projectRoot, "--dispatch", only.dispatchId, "--after", only.after] } : { tool: "wait_agent", toolInput: { timeout_ms: 240000 }, workers: [...new Set(activeLive.map((x) => x.dispatchId))] };
    const retry = JSON.stringify({ schema: "pipeline.guard-retry-actions.v1", retryActions: [{ ...wait, mutation: false, requiresConfirmation: false, executionBoundary: "separate-tool-call" }] });
    return `BLOCKED (codex-pretool-guard, plugin pipeline-core): GUARD-ORCHESTRATOR-BUSY-POLL: Bound Goldfish worker(s) actively running (${names}). Stop polling the working tree between short waits (${count} passive probes while live); call wait_agent with timeout_ms >= 240000 (4 minutes) and wait for the worker to finish or return a checkpoint. A wait_agent that returns at that cap with the worker still running is normal: call wait_agent again; a probe of the working tree shows nothing the worker's hand-back will not.${known ? " The retry action is the exact bounded wait for this dispatch (wait-host-commit.mjs, which waits for its host commit)." : " The retry action is that wait_agent call."}\n${retry}`;
  } catch {
    return null;
  }
}

const isReadOnlyDiagnosticCall = isReadOnlyDiagnostic(toolName, command, projectRoot);

const lifecycleShouldRun = lifecycleGoverned
  && (!isLifecycleTool || isPrescribedBootstrapPreflight)
  && !isBootstrapReadCommand(command)
  && !isReadOnlyDiagnosticCall
  && ["Bash", "Edit", "Write"].includes(toolName);
const supportedTools = new Set(["Bash", "apply_patch", "Edit", "Write", "wait_agent"]);
if (!supportedTools.has(toolName)) {
  deny(`Unsupported or missing Codex tool_name ${JSON.stringify(toolName)}; pipeline guards fail closed.`);
}
if (toolName === "wait_agent") {
  const commonDir = resolveGitCommonDir(projectRoot);
  const activeLiveWorkers = countActiveCodexWorkers({ projectRoot, commonDir });
  const timeoutVerdict = evaluateCodexWaitTimeout(input?.tool_input ?? {}, { requireExplicit: activeLiveWorkers > 0, activeWorkers: activeLiveWorkers });
  if (!timeoutVerdict.ok) deny(`BLOCKED (Codex parallel wave policy): ${timeoutVerdict.reason}`);
  const waveVerdict = evaluateParallelWaveGate({ commonDir });
  if (!waveVerdict.ok) deny(`BLOCKED (Codex parallel wave policy): ${waveVerdict.reason}`);
  const goldfishWaveVerdict = evaluateGoldfishWaveGate({ projectRoot, commonDir });
  if (!goldfishWaveVerdict.ok) deny(`BLOCKED (Codex parallel wave policy): ${goldfishWaveVerdict.reason}`);
  completed = true;
  process.exit(0);
}
if (toolName === "Bash" && (typeof input?.tool_input?.command !== "string" || input.tool_input.command.trim() === "")) {
  deny("Bash input has no unambiguous command; pipeline command guards fail closed.");
}
const busyPollDenial = evaluateOrchestratorBusyPoll(projectRoot, input?.session_id ?? null, input?.agent_id ?? null, toolName, command);
if (busyPollDenial) deny(busyPollDenial);
if (["Edit", "Write"].includes(toolName) && (typeof filePath !== "string" || filePath.trim() === "")) {
  deny(`${toolName} input has no unambiguous file_path; pipeline write guards fail closed.`);
}
const hookSessionId = nativeHookSessionId(input);
const hasAgentId = typeof input?.agent_id === "string" && input.agent_id !== "";
const isSubagentBound = hasAgentId
  && (hasActiveSessionAttestation(projectRoot, null, input.agent_id)
    || hasActiveCodexNativeWorkerBinding(projectRoot, input?.session_id ?? null, input.agent_id));
if (["Edit", "Write", "apply_patch"].includes(toolName) && hasAgentId && input.agent_id !== input?.session_id && !isSubagentBound) {
  unboundCodexDiag = "\nCODEX-SUBAGENT-UNBOUND: This Codex subagent has no active SubagentStart binding or session attestation (PIPELINE_SUBAGENT_CALL=0), so orchestrator EL-01/lifecycle bounds apply. Do not retry or bypass; checkpoint immediately with this root cause. Parent fix: run `node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repo> --briefing scratch/<briefing>.md` serially per child before each `spawn_agent` call.";
}

// Share the SAME push-detection decision guard-push.mjs itself uses
// (`commandIsGitPush` in lib/git-cmd.mjs) instead of a second, independently
// hand-maintained partial reimplementation that can drift from it (Critic F-1,
// NVA-A7FIX-1): a prior version here tested only the whole-string branch and silently
// lost detection for shapes like `git.exe -C repo push`, `sh -c "git push"`,
// `bash -c 'git push'`, and `ssh host "git push"` — all three of guard-push.mjs's own
// branches (whole-string, `directPush`, `shellWrapperPush`) are now covered identically
// by both callers (NVA-A7FIX-2).
const guardNames = toolName === "Bash"
  ? [
    ...( /\bgit(?:\.exe)?\b/iu.test(command) ? ["guard-git.mjs"] : []),
    ...((commandIsGitPush(command) || classifyGhCommand(command).kind === "refused") ? ["guard-push.mjs"] : []),
    // The lifecycle tool validates its own typed arguments and plan digest.  Do
    // not make a bootstrap command depend on a second heavyweight hook process:
    // on Codex's nested sandbox that process can exhaust the hook's outer budget.
    // Lifecycle readiness is evaluated in this adapter process below.  Spawning
    // it recursively makes Codex's nested hook sandbox hit the outer timeout.
  ]
  : toolName === "apply_patch"
    ? ["guard-apply-patch.mjs"]
    : ["Edit", "Write"].includes(toolName)
      ? ["guard-testpath.mjs", "guard-devplan.mjs", "guard-gate-strength.mjs", "guard-el01-tripwire.mjs"]
      : [];

const denials = [];
const warnings = [];
for (const guardName of guardNames) {
  const memoryInput = {
    rootDir: projectRoot, sessionId: hookSessionId, toolName,
    toolInput: input?.tool_input ?? {}, guard: guardName,
  };
  const remembered = rememberedNativeHookFailure(memoryInput);
  if (remembered) {
    denials.push({ guard: guardName, reason: remembered.reason });
    diagnostic("native-hook-failure-suppressed", { guard: guardName, code: remembered.code });
    continue;
  }
  const result = await runBoundedGuard(guardName, [], {
    root: projectRoot,
    // Existing provider-neutral guards still consume CLAUDE_PROJECT_DIR.
    // Bind that compatibility variable to Codex's native, physical cwd rather
    // than forwarding a possibly stale inherited value.
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: projectRoot,
      PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE: "1",
      PIPELINE_SUBAGENT_CALL: isSubagentBound ? "1" : "0",
    },
    input: rawInput,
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
if (lifecycleShouldRun) {
  const lifecycleGuard = "guard-lifecycle-ready.mjs";
  const lifecycleMemoryInput = {
    rootDir: projectRoot, sessionId: hookSessionId, toolName,
    toolInput: input?.tool_input ?? {}, guard: lifecycleGuard,
  };
  const remembered = rememberedNativeHookFailure(lifecycleMemoryInput);
  if (remembered) {
    denials.push({ guard: lifecycleGuard, reason: remembered.reason });
    diagnostic("native-hook-failure-suppressed", { guard: lifecycleGuard, code: remembered.code });
  } else {
  // Authoritative, not inferred (ADR-0051): guard-lifecycle-ready.mjs has
  // exactly two production callers -- this boundedSpawn and
  // guard-apply-patch.mjs's GUARDS spawn list -- both reachable only from
  // Codex-only entry points (guard-apply-patch.mjs is itself spawned only
  // from here). It appears in no hook configuration of either runner
  // (codex-hooks.json registers only codex-session-start-hint.mjs and
  // codex-pretool-guard.mjs), which is why `codex` is authoritative here
  // rather than inferred. A stray CLAUDECODE=1 inherited from the
  // propagated environment below must not silently reassign the runner the
  // spawned guard admits under.
  const lifecycle = await runBoundedGuard("guard-lifecycle-ready.mjs", ["--runner", "codex"], {
    root: projectRoot,
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot },
    input: rawInput,
    runner: "codex",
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
// apply_patch supplies the same lifecycle result through its translating
// adapter as well as through the outer lifecycle call, so do not require the
// entry to bear one particular guard filename here.  The typed denial itself
// is authoritative and is never liftable.
const bootstrapAcknowledgementWriterOnlyDenial = denials.some((entry) =>
  /\bGUARD-BOOTSTRAP-ACKNOWLEDGEMENT-WRITER-ONLY\b/u.test(entry.reason));
if (denials.length > 0) {
  // Closed shell-grammar refusals have no side effect to reconcile and are
  // not authority decisions. Routing them through the one-time Human-override
  // ledger creates a misleading verify-audit/retry loop.
  if (grammarOnlyDenial) {
    deny(denials.map((entry) => entry.reason).join("\n"));
  }
  // guard-lifecycle-ready owns the cross-repository HGO consume/plan path.
  // Its denial already contains the one exact human-gated ceremony; planning
  // it again here would create a second competing authorization.  The outer
  // adapter only transports that authoritative refusal to Codex.
  if (crossRepositoryOnlyDenial) {
    deny(denials.map((entry) => entry.reason).join("\n"));
  }
  // A PO acknowledgement marker is authority state, not a recoverable
  // workspace edit.  The dedicated acknowledgement writer owns its exact
  // proof/chat ceremony; an HGO here would turn a generic patch capability
  // into an alternate authority writer and could bypass signature mode.
  if (bootstrapAcknowledgementWriterOnlyDenial) {
    deny(denials.map((entry) => entry.reason).join("\n"));
  }
  const pureRecovery = classifyNonLiftableGuardDenials(denials);
  if (pureRecovery !== null) {
    deny([pureRecovery.cause, pureRecovery.nextAction.reason].join("\n"));
  }
  const overrideSpawn = (executable, args, options) => boundedSpawn(
    executable,
    args,
    options,
    // Repository identity needs several independent Git observations.  A
    // 300ms per-child cap made the audited escape hatch unavailable in large
    // or cold repositories even though the same Git operations succeeded
    // directly.  The global hook budget still bounds the complete adapter.
    { capMs: 4_500, reserveMs: 750 },
  );
  let consumed;
  try {
    consumed = consumeHumanGuardOverride({
      rootDir: projectRoot,
      pluginRoot: PLUGIN_ROOT,
      toolName,
      toolInput: input?.tool_input ?? {},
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
    completed = true;
    process.exit(0);
  }
  if (consumed.status === "non-liftable-recovery-required") {
    deny([consumed.cause, ...(consumed.recoveryGuidance ?? []), consumed.coDenialSummary, consumed.nextAction.reason].filter(Boolean).join("\n"));
  }
  if (consumed.status === "replan" && consumed.code === "HGO-INPUT-MISMATCH" && consumed.inputMismatch) {
    deny(`${denials.map((entry) => entry.reason).join("\n")}\nHGO-INPUT-MISMATCH: differing digest inputs: toolInputSha256\n${JSON.stringify(consumed.inputMismatch)}`);
  }
  let overrideGuidance = "";
  // C68 D2 (A11): a denial that declares no override (a read refusal, GG-17 to GG-20) is not followed by an override footer.
  if ((consumed.status === "absent" || consumed.status === "replan") && !denialsDeclareNoOverride(denials)) {
    try {
      const planned = recordHumanGuardDenial({
        rootDir: projectRoot,
        pluginRoot: PLUGIN_ROOT,
        toolName,
        toolInput: input?.tool_input ?? {},
        denials,
        spawn: overrideSpawn,
      });
      // NVA-CROSSREPOGUIDANCE-1: name the repository the denial's ledger was actually
      // bound to, which recordHumanGuardDenial() now returns as `planned.root`. For a
      // "cross-repository-target" command that root is the TARGET repository, not this
      // coordinating session's `projectRoot`; the request only exists under that root, so
      // guidance naming `projectRoot` sends the human to a repository where
      // `guard-human-override.mjs plan` cannot find the request at all. Falls back to
      // `projectRoot` (the previous behaviour, and the correct value for every ordinary
      // in-root denial) if the field is ever missing.
      const overrideRepo = typeof planned.root === "string" && planned.root !== ""
        ? planned.root
        : projectRoot;
      if (planned.status === "planned") {
        const script = join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs");
        // ADR-0059 Decision 4: name the exact next command for the CURRENTLY CONFIGURED
        // mode, not just the mode-common `plan` step -- otherwise the agent has a
        // digest but no route to actually clear the gate, and (in `signature` mode
        // especially) no signal that a human, not the agent, must act next. Fails
        // closed to `signature`'s continuation on any read error, exactly like
        // guard-testpath.mjs's own `readPushApprovalMode` usage.
        let approval = { mode: "signature", scope: "default", source: "default" };
        try { approval = readHumanApprovalMode(projectRoot, { legacyKind: "push", spawn: overrideSpawn }) ?? approval; }
        catch { /* fail closed */ }
        const approvalMode = approval.mode;
        const globalChat = approvalMode === "chat" && approval.scope === "global" && approval.source === USER_SOURCE_PATH;
        const continuation = approvalMode === "chat"
          ? [
            globalChat
              ? "Then (the committed global human approval is chat-attributed-unattested; no terminal ceremony, key, or proof is required):"
              : "Then (the human confirms in-session; this is attribution, not proof -- legacy gates.push_approval is \"chat\"): ",
            renderOverrideCommand(script, [
              "prepare-authorization", "--repo", forcedQuote(overrideRepo), "--request-sha256", planned.requestSha256,
              "--plan-sha256", placeholder("<plan-sha256-from-plan>"), "--reason", placeholder('"<human-reason>"'),
            ]),
            renderOverrideCommand(script, [
              "authorize", "--repo", forcedQuote(overrideRepo), "--request-sha256", planned.requestSha256,
              "--plan-sha256", placeholder("<plan-sha256>"), "--selection-sha256", placeholder("<selection-sha256>"),
              "--reason", placeholder('"<human-reason>"'), "--reason-sha256", placeholder("<reason-sha256>"), "--activate",
            ]),
          ].join("\n")
          : [
            `Then, in this session, the agent runs prepare-for-signature (it needs no external key, ADR-0059 Decision 1; gates.human_approval is "${approvalMode}"); the person then receives exactly one sign-intent command, and the agent imports the proof with authorize-by-signature by the full path that command writes:`,
            renderOverrideCommand(script, [
              "prepare-for-signature", "--repo", forcedQuote(overrideRepo), "--request-sha256", planned.requestSha256,
            ]),
          ].join("\n");
        overrideGuidance = [
          "",
          "Human override available for this exact action (one use; audited; explicit confirmation required):",
          renderOverrideCommand(script, ["plan", "--repo", forcedQuote(overrideRepo), "--request-sha256", planned.requestSha256]),
          continuation,
        ].join("\n");
      } else if (planned.status === "author-repair-required") {
        const script = join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs");
        overrideGuidance = [
          "",
          "Pipeline Author Repair is available for this exact source action (one use; audited; explicit confirmation required):",
          renderOverrideCommand(script, [
            "plan", "--repo", forcedQuote(overrideRepo), "--request-sha256", planned.requestSha256,
            "--author-source-root", forcedQuote(planned.candidateSourceRoot),
          ]),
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
      // recordHumanGuardDenial() already runs eligibility() once, before the
      // topology() call that produced this exact error (lib/human-guard-override.mjs:
      // physicalRoot -> eligibility -> topology) -- but that result never reaches this
      // catch; the function throws before returning anything (Critic F2, GF-059). Re-run
      // the SAME pure, no-I/O secret screen rather than duplicate its detection regex
      // here (scripts/repair-map.mjs already reuses it identically). Fail closed to the
      // hash-only, safe state on any unexpected error from the probe itself -- exactly
      // the state every sibling external-operator route in this file already uses.
      let hostBoundaryAction = { toolName, toolInputSha256, repositoryRoot: projectRoot };
      if (hostBoundary) {
        // Shared with the HGO-EXTERNAL-PLUGIN-CACHE-BOUNDARY route above (line
        // ~423): commandDisclosureFields() (line ~209) is this file's single
        // secret screen + Bash-only gate for external-operator command
        // disclosure -- never a second, independently-maintained copy here
        // (Critic F1, NVA-A7CRITICFIX-1). Its doc comment carries the same
        // eligibility()-is-not-exhaustive caveat (Critic F2, GF-064) and the
        // same reasoning for why the Bash-only gate is load-bearing against a
        // full apply_patch body (Critic F3, GF-064), plus the copyCommand
        // rationale (GF-094) -- all still true for this call site, now stated
        // once instead of twice.
        hostBoundaryAction = {
          toolName,
          toolInputSha256,
          repositoryRoot: projectRoot,
          ...commandDisclosureFields(projectRoot, toolName, input?.tool_input, command),
        };
      }
      const namespaceFull = error?.code === "HGO-REQUEST-NAMESPACE-FULL";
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
            code: namespaceFull ? "HGO-REQUEST-NAMESPACE-FULL" : "HGO-DECISION-RECORD-UNAVAILABLE",
            nextAction: {
              kind: "typed-recovery",
              action: {
                executable: process.execPath,
                argv: namespaceFull
                  ? [join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs"), "sweep-requests", "--repo", projectRoot, "--all"]
                  : [join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs"), "verify-audit", "--repo", projectRoot],
                mutation: namespaceFull,
                requiresConfirmation: false,
                executionBoundary: "local-process",
                expected: namespaceFull ? { status: "swept" } : { schema: "pipeline.human-guard-override-audit-verification.v1", status: "valid" },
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
  deny(`${denials.map((entry) => entry.reason).join("\n")}${overrideGuidance}`);
}
if (warnings.length > 0) process.stderr.write(`${warnings.join("\n")}\n`);
completed = true;
