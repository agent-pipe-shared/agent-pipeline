// SPDX-License-Identifier: SUL-1.0
// Guard module "powershell-dialect" (layer 5), split out of guard-lifecycle-ready.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, win32 } from "node:path";
import { pathInside } from "./path-containment.mjs";
import { classifyPowerShellCmdlets, parseGuardCommand, powerShellPathWord } from "../guard-command-grammar-core.mjs";
// C72 W4-G3: the cmdlet classifier moved down to guard-command-grammar-core.mjs, a layer every lane that needs it may import (devplan-shell-lane, protected-test-paths).
import { isReadOnlyDiagnosticCommand, isSafeExactPassiveFile, isSafeNamesOnlyDirectory } from "./shell-grammar.mjs";
import { isFirstDenialThisScope } from "./denial-telemetry.mjs";
import { exactReadyReceipt, verdict } from "./verdict.mjs";
import * as constants from "./constants.mjs";
import { PIPELINE_STATE_SCRIPT } from "./constants.mjs";
import { resolveSanctionedScriptInvocation } from "./sanctioned-args-scripts.mjs";
import { POWERSHELL_GRAMMAR_EXAMPLES, READ_SCOPE_DENIAL_CODE, READ_TARGET_CODE } from "./grammar-denials.mjs";
import { blocked } from "./denial-route.mjs";
import { isHalfMovedRepairArgv, isPhysicalIntakeScratchPath } from "./write-scope.mjs";
import { ProjectOnboardingReadyError, requireProjectOnboardingReady } from "../project-onboarding-ready-gate.mjs";

// W7 Slice B parity: the lifecycle gate is never reached for PowerShell (evaluate.mjs returns powerShellScopeVerdict first), so the
// dialect observes readiness itself, and only after the argv already passed the operand validator. Admitted solely for a
// session-intent PORG-INVALID-OBSERVATION; a ready, partial, drifted or bootstrap-intent observation admits nothing.
function invalidSessionObservation(root, dependencies) {
  try {
    (dependencies?.requireProjectOnboardingReadyFn ?? requireProjectOnboardingReady)({ rootDir: root, intent: "session", runner: dependencies?.runner });
    return false;
  } catch (error) {
    return error instanceof ProjectOnboardingReadyError && error.code === "PORG-INVALID-OBSERVATION" && error.intent === "session";
  }
}
import { containedLiteralReadPath, readTargetProtectedRootsAdvice, sessionReadScopeRoots } from "./read-scope.mjs";
import { isSanctionedLifecycleCommand } from "./command-catalogue.mjs";

function powerShellNamedArgs(argv, valueFlags, bareFlags = []) {
  const values = new Map();
  const bare = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index].toLowerCase();
    if (values.has(flag) || bare.has(flag)) return null;
    if (valueFlags.includes(flag)) {
      const value = argv[++index];
      if (typeof value !== "string" || value === "" || value.startsWith("-")) return null;
      values.set(flag, value);
    } else if (bareFlags.includes(flag)) bare.add(flag);
    else return null;
  }
  return { values, bare };
}

function powerShellScratchPath(target, root, dependencies, allowScratchRoot = false) {
  return typeof target === "string" && target !== "" && !/[\0$`*?\[\]{}]/u.test(target)
    && !target.startsWith("~") && (process.platform === "win32" || !win32.isAbsolute(target))
    && isPhysicalIntakeScratchPath(target, root, dependencies, { allowScratchRoot });
}

// PowerShell requires the call operator for executable paths containing spaces. Admit only
// that one prefix when the remainder parses as a single literal Node invocation that the
// existing closed lifecycle argv validator already recognizes. This does not admit PowerShell
// composition, variables, splatting, or a general-purpose call operator.
// The bare `node <script> ...` spelling gets the same check, so a literal email in an answer flag does not depend on which spelling the agent chose (live
// Windows run: the bare form was refused for its `@`, the same argv passed in Bash). PowerShell evaluates an unquoted (...) argument, so one is refused outright.
export function sanctionedPowerShellNodeCall(command, root, dependencies = null) {
  if (typeof command !== "string") return false;
  const body = command.replace(/^\s*&\s+/u, "");
  if (/[\r\n;$`|<>]/u.test(body)) return false;
  if (/[()]/u.test(body.replace(/'[^']*'|"[^"]*"/gu, ""))) return false;
  const parsed = parseGuardCommand(body, root, { platform: "win32" });
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return false;
  const { executable, argv } = parsed.segments[0];
  if (!new Set(["node", "node.exe"]).has(basename(executable).toLowerCase()) || argv.length < 1) return false;
  // The parser returns dequoted argv. Reject PowerShell expansion and wildcard forms while
  // allowing ordinary literal values such as ops@example.test.
  if (argv.some((arg) => typeof arg !== "string" || arg === "" || /[\0$`*?\[\]{}]/u.test(arg) || arg.startsWith("@"))) return false;
  return sanctionedForSession(body, root, dependencies, { platform: "win32", processExecPath: process.execPath });
}

// C73 G7e: `prepare-dispatch wave` and `critic-round prepare --delta` write under the repository, so the PowerShell lane offers them in a READY session only, as the Bash lane does
// (lifecycle-gate.mjs passes `notReady: true`). Every other shape keeps exactly the admission it had; readiness is observed only for a shape the not-ready list refuses.
// A caller that passes no dependencies (evaluate.mjs' early dev-plan skip, which only decides whether the dev-plan lane is consulted; admission is decided by powerShellScopeVerdict below,
// which passes them) keeps the unnarrowed list.
function sanctionedForSession(command, root, dependencies, options = {}) {
  if (dependencies === null) return isSanctionedLifecycleCommand(command, root, options);
  if (isSanctionedLifecycleCommand(command, root, { ...options, notReady: true })) return true;
  return isSanctionedLifecycleCommand(command, root, options) && sessionIsReady(root, dependencies);
}

// C19C-W169 (E7 PowerShell part): the pieces of the Bash grammar the dialect shares instead of re-listing.
const PLUGIN_ROOT = dirname(dirname(PIPELINE_STATE_SCRIPT));
const DISPATCH_BRIEFING_SCRIPT = join(PLUGIN_ROOT, "scripts", "dispatch-briefing.mjs");
const FOLDABLE_ENV_NAME = "PIPELINE_PLUGIN_ROOT";
// A literal `$env:NAME = "literal"` followed by `;` and ONE command. Value: no expansion, no composition character, no control character.
const ENV_ASSIGNMENT = /^\s*\$env:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"([^"$`;|&<>\r\n]*)"|'([^'$`;|&<>\r\n]*)')\s*;\s*([^\r\n]*?)\s*$/u;
// Read-only verbs of the sanctioned scripts (they print or plan, they do not apply); the apply/approve/configure verbs of the same scripts are not here.
const READY_READ_ONLY_VERBS = new Map([
  [PIPELINE_STATE_SCRIPT, ["continuity-authority-revision-plan", "continuity-result-bootstrap-plan"]],
  [DISPATCH_BRIEFING_SCRIPT, ["binding", "probe"]],
]);

const samePhysicalPath = (left, right) => {
  try {
    const a = realpathSync(left);
    const b = realpathSync(right);
    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch { return false; }
};

// `$env:PIPELINE_PLUGIN_ROOT = "<this plugin's root>"; <one command>` -> the one command with the variable replaced by that literal. Anything else
// that starts with `$env:` is not folded (null) and meets the composition refusal below.
function foldPluginRootAssignment(command) {
  const match = ENV_ASSIGNMENT.exec(command);
  if (match === null || match[1].toUpperCase() !== FOLDABLE_ENV_NAME) return null;
  const value = match[2] ?? match[3];
  if (value === "" || !samePhysicalPath(value, PLUGIN_ROOT)) return null;
  const folded = match[4].replace(/\$env:PIPELINE_PLUGIN_ROOT\b/giu, () => value);
  return /[$`]/u.test(folded) || folded === "" ? null : folded;
}

// Every sanctioned script constant of the Bash grammar (constants.mjs, `*_SCRIPT`) plus dispatch-briefing, matched by physical identity.
const SANCTIONED_SCRIPTS = [...Object.entries(constants).filter(([name, value]) => name.endsWith("_SCRIPT") && typeof value === "string").map(([, value]) => value), DISPATCH_BRIEFING_SCRIPT];

function scriptIsSanctioned(script) {
  return SANCTIONED_SCRIPTS.some((candidate) => candidate === script || samePhysicalPath(candidate, script));
}

function sessionIsReady(root, dependencies) {
  try {
    return exactReadyReceipt((dependencies?.requireProjectOnboardingReadyFn ?? requireProjectOnboardingReady)({ rootDir: root, intent: "session", runner: dependencies?.runner }));
  } catch { return false; }
}

const POWERSHELL_READY_EXCLUDED_PLUGIN_SCRIPTS = new Set([
  "po-human-approval.mjs",
  "project-uninstall.mjs",
  "guard-human-override.mjs",
  "claude-task-output-scope-posttool.mjs",
  "claude-intake-prompt-capture.mjs",
]);
function isReadyPluginScriptCall(command, root, dependencies) {
  const resolved = resolveSanctionedScriptInvocation(command, root, {});
  if (resolved === null || scriptIsSanctioned(resolved.script)) return false;
  const { script, args } = resolved;
  if (args.some((arg) => typeof arg !== "string" || arg === "" || /[\0$`*?\[\]{}]/u.test(arg) || arg.startsWith("@"))) return false;
  const scriptsDir = join(PLUGIN_ROOT, "scripts");
  let physicalScript;
  let physicalDir;
  try {
    physicalScript = realpathSync(script);
    physicalDir = realpathSync(scriptsDir);
  } catch { return false; }
  if (dirname(physicalScript) !== physicalDir || !physicalScript.endsWith(".mjs")) return false;
  if (POWERSHELL_READY_EXCLUDED_PLUGIN_SCRIPTS.has(basename(physicalScript).toLowerCase())) return false;
  return sessionIsReady(root, dependencies);
}

// `--help` of a sanctioned script, and its read-only plan/inspect/binding verbs, in a READY session. The Bash lane reaches the same commands through
// the ready lifecycle tail; a not-ready session keeps exactly the shapes isSanctionedLifecycleCommand lists.
function isReadyReadOnlyScriptRoute(command, root, dependencies) {
  const resolved = resolveSanctionedScriptInvocation(command, root, {});
  if (resolved === null || !scriptIsSanctioned(resolved.script)) return false;
  const { script, args } = resolved;
  if (args.some((arg) => typeof arg !== "string" || arg === "" || /[\0$`*?\[\]{}]/u.test(arg) || arg.startsWith("@"))) return false;
  const helpOnly = args.length === 1 && ["--help", "-h"].includes(args[0]);
  const verbs = [...READY_READ_ONLY_VERBS].find(([path]) => path === script || samePhysicalPath(path, script))?.[1] ?? [];
  return (helpOnly || verbs.includes(args[0])) && sessionIsReady(root, dependencies);
}

// The refusal for a shape the dialect does not admit: the sentence, the alternative for THAT shape, and the whole admitted table.
// C71 K (W-T11): the working example also rides in the typed retryActions envelope every Bash grammar refusal prints, as ONE action (words dequoted; a write form says `mutation: true`).
// `retry` is the single command the action carries; it differs from the printed example only where that example is a two-command `;` form.
function powerShellRetryEnvelope(command) {
  const [executable, ...argv] = [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/gu)].map((word) => word[1] ?? word[2] ?? word[3]);
  const mutation = /^(?:new-item|set-content|add-content)$/iu.test(executable);
  return `${JSON.stringify({ schema: "pipeline.guard-retry-actions.v1", retryActions: [{ executable, argv, mutation, requiresConfirmation: false, executionBoundary: "separate-tool-call", expected: { exitCodes: [0] } }] })}\n`;
}

function powerShellRefusal(sentence, shape, alternative = POWERSHELL_GRAMMAR_EXAMPLES[shape], retry = alternative) {
  const render = (text) => text.replaceAll("<plugin-root>", PLUGIN_ROOT);
  return `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-POWERSHELL-GRAMMAR: ${sentence}\n`
    + `Working example: ${render(alternative)}\n`
    + "Repair: send one literal PowerShell command (Get-Content, Get-ChildItem, Select-String, New-Item/Set-Content in scratch/, or read-only git/rg); full grammar: templates/prompts/agent-obligations.md §1.\n"
    + powerShellRetryEnvelope(render(retry));
}

// ADR-0128 D3 (GF16-10) + C72b G2: compact first refusal + shorter repeat pointer in one scope.
const POWERSHELL_TABLE_HEADER = "Repair: send one literal PowerShell command";
const RETRY_ENVELOPE_START = "{\"schema\":\"pipeline.guard-retry-actions.v1\"";

function powerShellRepeatTrim(result, input, root, dependencies) {
  if (result.exitCode !== 2 || typeof result.stderr !== "string" || !result.stderr.includes("GUARD-POWERSHELL-GRAMMAR:")) return result;
  const start = result.stderr.indexOf(POWERSHELL_TABLE_HEADER);
  const end = start === -1 ? -1 : result.stderr.indexOf(RETRY_ENVELOPE_START, start);
  if (end === -1) return result;
  let first = true;
  try { first = isFirstDenialThisScope(input, root, "GUARD-POWERSHELL-GRAMMAR", dependencies ?? {}); } catch { first = true; }
  if (first) return result;
  return verdict(2, `${result.stderr.slice(0, start)}Pointer was already printed on an earlier grammar refusal in this context window; see Working example above.\n${result.stderr.slice(end)}`);
}

// C75 E2 (GW-9, greenfield 070_15, Claude on Windows; PO tile "hard stop"). Claude Code offers only the PowerShell tool when it does not detect Git Bash; that lane admits read-only git and a few read-only
// Pipeline verbs, so design work done there ends at the first commit (30 minutes in, in the measured run). The start preflight cannot see which tools a session has; this lane sees the tool name, so the stop
// lives here: a Claude PowerShell call on win32 BEFORE the start is ready is refused with the exact repair. Never a dead end: the text names the Bash route for a session that has the tool, and the one setting
// plus the new session for one that has not. `CLAUDE_CODE_GIT_BASH_PATH` naming an existing file means Claude Code has Bash, so the ordinary lane judges the call.
export const CLAUDE_BASH_TOOL_MISSING_CODE = "GUARD-CLAUDE-BASH-TOOL-MISSING";
const CLAUDE_BASH_SETTING = "CLAUDE_CODE_GIT_BASH_PATH";
function claudeBashCandidates(env, exists) {
  const candidates = [];
  for (const directory of String(env.PATH ?? env.Path ?? "").split(win32.delimiter).filter((entry) => entry !== "")) {
    if (!exists(win32.join(directory, "git.exe"))) continue;
    candidates.push(win32.join(win32.dirname(directory), "bin", "bash.exe"), win32.join(win32.dirname(win32.dirname(directory)), "bin", "bash.exe"));
  }
  for (const base of [env.ProgramFiles, env.ProgramW6432, env["ProgramFiles(x86)"], "C:\\Program Files"]) if (typeof base === "string" && base !== "") candidates.push(win32.join(base, "Git", "bin", "bash.exe"));
  if (typeof env.LOCALAPPDATA === "string" && env.LOCALAPPDATA !== "") candidates.push(win32.join(env.LOCALAPPDATA, "Programs", "Git", "bin", "bash.exe"));
  return candidates.filter((candidate, index) => candidates.indexOf(candidate) === index && exists(candidate));
}

function claudeWithoutBashStop(root, dependencies) {
  if (dependencies?.runner !== "claude" || (dependencies?.platform ?? process.platform) !== "win32") return null;
  const env = dependencies?.env ?? process.env;
  const exists = dependencies?.existsFn ?? existsSync;
  const safely = (probe) => { try { return probe(); } catch { return false; } };
  const configured = env[CLAUDE_BASH_SETTING];
  if (typeof configured === "string" && configured !== "" && safely(() => exists(configured))) return null;
  if (sessionIsReady(root, dependencies)) return null;
  const [found] = safely(() => claudeBashCandidates(env, exists)) || [];
  const path = found ?? "<path of bash.exe of your Git for Windows installation>";
  return verdict(2, `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${CLAUDE_BASH_TOOL_MISSING_CODE}: this Claude session on Windows works through the PowerShell tool before the Pipeline start is ready. `
    + "A Pipeline session runs through the Bash tool (Git Bash): the PowerShell lane admits only read-only git and a few read-only Pipeline verbs, so design work started here ends at the first commit.\n"
    + "If this session has a Bash tool, send this same command through it. If it has none, Claude Code did not detect Git Bash; stop here and repair it once, before any design work:\n"
    + `1. Add this to the Claude settings (user settings.json, or the project's .claude/settings.local.json)${found === undefined ? ", with the path of the bash.exe of your Git for Windows installation (usually <git root>\\bin\\bash.exe)" : ` (bash.exe found on this machine: ${found})`}${typeof configured === "string" && configured !== "" ? `; ${CLAUDE_BASH_SETTING} is set to ${configured}, which does not exist` : ""}:\n`
    + `   "env": { "${CLAUDE_BASH_SETTING}": ${JSON.stringify(path)} }\n`
    + "2. Start a new Claude session (or resume this one), then run /pipeline-core:pipeline-start again.\n");
}

export function powerShellScopeVerdict(input, root, dependencies) {
  const stop = claudeWithoutBashStop(root, dependencies);
  if (stop !== null) return stop;
  return powerShellRepeatTrim(powerShellScopeVerdictFull(input, root, dependencies), input, root, dependencies);
}

function powerShellScopeVerdictFull(input, root, dependencies) {
  const original = input.tool_input.command ?? input.tool_input.CommandLine;
  const folded = typeof original === "string" && /^\s*\$env:/iu.test(original) ? foldPluginRootAssignment(original) : null;
  const command = folded ?? original;
  if (folded === null && typeof original === "string" && /^\s*\$env:/iu.test(original)) {
    return verdict(2, powerShellRefusal("an $env: assignment is admitted only as one literal PIPELINE_PLUGIN_ROOT assignment naming this plugin's root, followed by `;` and one literal command.", "literal",
      "$env:PIPELINE_PLUGIN_ROOT = \"<plugin-root>\"; node \"$env:PIPELINE_PLUGIN_ROOT/scripts/pipeline-start-preflight.mjs\"",
      "node \"<plugin-root>/scripts/pipeline-state.mjs\" inspect"));
  }
  if (sanctionedPowerShellNodeCall(command, root, dependencies)) return verdict(0);
  // PowerShell interpolation and composition must never be interpreted as a literal path.
  if (/[\r\n;$`@|&<>]/u.test(command)) {
    // C72 W3-G2 (C10): `&&` is bash; Windows PowerShell 5 has no such operator, so the refusal names the spelling PowerShell has.
    if (command.includes("&&")) {
      return verdict(2, powerShellGrammarDenial("`&&` is not a statement separator in Windows PowerShell 5; separate statements with `;` (or `-and` inside a condition), and this tool admits one literal command per call, so send each command as its own call.", "literal"));
    }
    return verdict(2, powerShellGrammarDenial("use one literal command.", "literal"));
  }
  const parsed = parseGuardCommand(command, root, { platform: "win32" });
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) {
    return verdict(2, powerShellGrammarDenial("use one literal command.", "literal"));
  }
  const { executable, argv } = parsed.segments[0];
  const name = basename(executable).toLowerCase();
  // E7 (candidate 19, PO decision 2026-11-04): the Bash tool admits the version probes of node and git; the PowerShell tool refused them (measured on a
  // native Windows consumer). Exactly these three spellings, for the literal bare executable only (never a path); no other flag, no other argument.
  if ((["node", "node.exe"].includes(executable.toLowerCase()) && argv.length === 1 && (argv[0] === "--version" || argv[0] === "-v"))
    || (["git", "git.exe"].includes(executable.toLowerCase()) && argv.length === 1 && argv[0] === "--version")) return verdict(0);
  // C76 FU1 (C75 AO follow-up): `md` and `mkdir` are the PowerShell aliases of New-Item -ItemType Directory, so they are that one form, judged by the same physically-contained scratch rule and refused with the same text:
  // `md <path> [-Force]`, `md -Path <path> [-Force]`; no other parameter and no second path.
  // The bare word only (never a path such as `./md`: that runs a file of that name, not the alias).
  const directoryAlias = ["md", "mkdir"].includes(executable.toLowerCase());
  if (name === "new-item" || directoryAlias) {
    const lead = directoryAlias && typeof argv[0] === "string" && !argv[0].startsWith("-");
    const named = powerShellNamedArgs(lead ? argv.slice(1) : argv, directoryAlias ? ["-path"] : ["-path", "-itemtype"], ["-force"]);
    const target = named === null ? undefined : lead ? (named.values.has("-path") ? undefined : argv[0]) : named.values.get("-path");
    const itemType = directoryAlias ? "directory" : named?.values.get("-itemtype")?.toLowerCase();
    if (target && ["directory", "file"].includes(itemType)
      && powerShellScratchPath(target, root, dependencies, itemType === "directory")) {
      return verdict(0);
    }
    return verdict(2, powerShellGrammarDenial("New-Item is limited to physically contained scratch files and directories.", "newItem"));
  }
  if (name === "set-content" || name === "add-content") {
    const named = powerShellNamedArgs(argv, ["-path", "-literalpath", "-value", "-encoding"], ["-nonewline"]);
    const target = named?.values.get("-literalpath") ?? named?.values.get("-path");
    const value = named?.values.get("-value");
    const encoding = named?.values.get("-encoding");
    if (named && !(named.values.has("-literalpath") && named.values.has("-path"))
      && target && value !== undefined && (encoding === undefined || encoding.toLowerCase() === "utf8")
      && powerShellScratchPath(target, root, dependencies)) return verdict(0);
    return verdict(2, powerShellGrammarDenial("content writes are limited to physically contained scratch files.", "contentWrite"));
  }
  if (["get-content", "get-childitem", "get-item", "test-path"].includes(name)) {
    const given = (flag) => argv.filter((arg) => arg.toLowerCase() === flag).length;
    const namesOnly = name === "get-childitem" && given("-name") === 1;
    // C72b G2 (C10): `-Force` is the PowerShell spelling of `ls -a`/`ls -la` (hidden entries); it changes what is listed, never what is read, and the same contained-path rules judge the target.
    const forced = name === "get-childitem" && given("-force") === 1;
    const readArgv = argv.filter((arg) => !(namesOnly && arg.toLowerCase() === "-name") && !(forced && arg.toLowerCase() === "-force"));
    let target;
    if (readArgv.length === 0 && name === "get-childitem") target = ".";
    else if (readArgv.length === 1) target = readArgv[0];
    else if (readArgv.length === 2 && ["-literalpath", "-path"].includes(readArgv[0].toLowerCase())) target = readArgv[1];
    else return verdict(2, powerShellGrammarDenial("unsupported read arguments.", "read"));
    // Deliberately unchanged (C72 W2-G1): the PowerShell tool keeps admitting an exact host-visible path the passive-read policy admits (pinned by "greenfield passive PowerShell and
    // native reads accept host-visible paths" in guard-lifecycle-ready.test.mjs); only the Bash lane's cmdlet reads are held to the project root (evaluate.mjs).
    return (containedLiteralReadPath(target, root, dependencies, sessionReadScopeRoots(input, dependencies))
      || (namesOnly && isSafeNamesOnlyDirectory(target, root, sessionReadScopeRoots(input, dependencies))))
      ? verdict(0)
      : verdict(2, `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${READ_TARGET_CODE}: use an exact passive path outside protected credential roots.\n`
        + `Name one exact file or directory path without a wildcard, for example "${POWERSHELL_GRAMMAR_EXAMPLES.read}".\n`
        + `${readTargetProtectedRootsAdvice()}\n${powerShellRetryEnvelope(POWERSHELL_GRAMMAR_EXAMPLES.read)}`);
  }
  // C72b G2 (C10): `rg` is not on the PATH of every Windows machine, so a search has a PowerShell spelling of its own: ONE literal file (the same D96 read rule as Get-Content: an ordinary file outside the root is admitted, credentials are not) (Select-String of a directory or a
  // wildcard is an error in PowerShell as well) and one pattern, with the two switches that keep the meaning of `grep -F` and a case-sensitive `grep`. The pattern is data (no
  // quote-sensitive character survives the checks above); no other parameter is admitted.
  if (name === "select-string") {
    const named = powerShellNamedArgs(argv, ["-path", "-literalpath", "-pattern"], ["-simplematch", "-casesensitive"]);
    const target = named?.values.get("-literalpath") ?? named?.values.get("-path");
    if (named !== null && !(named.values.has("-literalpath") && named.values.has("-path")) && typeof target === "string"
      && typeof named.values.get("-pattern") === "string" && !argv.some((arg) => /[(){},]/u.test(arg))
      && isSafeExactPassiveFile(target, root, sessionReadScopeRoots(input, dependencies))) return verdict(0);
    return verdict(2, powerShellRefusal("Select-String is admitted for ONE literal, contained file and one pattern (-Path or -LiteralPath, -Pattern, optionally -SimpleMatch and -CaseSensitive).",
      "search", "Select-String -Path docs/a.md -Pattern needle"));
  }
  if (["ls", "dir", "gci"].includes(name.replace(/\.exe$/u, ""))) {
    return verdict(2, powerShellRefusal("`ls`, `dir` and `gci` are aliases of Get-ChildItem here, and `-la`, `-l` or `-R` are shell flags it does not take; list with Get-ChildItem (`-Force` for hidden entries, `-Name` for names only).",
      "list", "Get-ChildItem -Force docs"));
  }
  if (["node", "node.exe"].includes(name)
    && (sanctionedForSession(command, root, dependencies) || isReadyReadOnlyScriptRoute(command, root, dependencies) || isReadyPluginScriptCall(command, root, dependencies))) return verdict(0);
  const bareExecutable = executable.toLowerCase();
  // Only the literal executable `git` / `git.exe` (never a path). A read-only observation gets the verdict the Bash grammar gives the same words
  // (isReadOnlyDiagnosticCommand is the table; the dialect keeps no list of its own). Characters PowerShell reads as syntax inside an argument
  // (a comma makes an array, parentheses a sub-expression, braces a script block) are refused before the words are handed to the POSIX reader.
  if (["git", "git.exe"].includes(bareExecutable)
    && !argv.some((arg) => /[(){},]/u.test(arg))
    && isReadOnlyDiagnosticCommand(["git", ...argv].map(posixWord).join(" "), root, sessionReadScopeRoots(input, dependencies))) return verdict(0);
  // E7 (candidate 19, PO decision 2026-11-04): `rg` is the same native program in both shells, so a read-only search gets the verdict the Bash grammar gives
  // the same words, with the same refusal of characters PowerShell reads as syntax. Builtins and aliases (`cat`, `ls`, `find`, `sed`) mean something else
  // in PowerShell than the Bash grammar validated and stay refused.
  if (["rg", "rg.exe"].includes(bareExecutable)
    && !argv.some((arg) => /[(){},]/u.test(arg))
    && isReadOnlyDiagnosticCommand(["rg", ...argv].map(posixWord).join(" "), root, sessionReadScopeRoots(input, dependencies))) return verdict(0);
  // Only the literal executable `git` / `git.exe` (never a path), argv exactly `mv A B` or `restore P`.
  if (["git", "git.exe"].includes(bareExecutable)
    && isHalfMovedRepairArgv(argv, root, dependencies, { windows: true })
    && invalidSessionObservation(root, dependencies)) return verdict(0);
  if (["git", "git.exe"].includes(bareExecutable)) {
    return verdict(2, powerShellRefusal("git is admitted from PowerShell for read-only observations only (the same read-only subcommands the Bash grammar admits); this command is not one.", "literal", "git status --short"));
  }
  if (["node", "node.exe"].includes(name) && argv.length > 0) {
    const script = argv[0];
    const own = typeof script === "string" && scriptIsSanctioned(script);
    return verdict(2, powerShellRefusal("node is admitted for a sanctioned Pipeline script exactly as the bootstrap or `pipeline-state.mjs inspect` prints it, and for the read-only plan, inspect and binding verbs of a sanctioned script in a ready session; this invocation is neither. If this runner also has a Bash tool, submit the same command there: the Bash lane admits the Pipeline's own scripts in a ready session.",
      "literal", own ? `node "${script}" --help` : "node \"<plugin-root>/scripts/pipeline-state.mjs\" inspect"));
  }
  return verdict(2, powerShellGrammarDenial("use a sanctioned Pipeline action or a contained literal read.", "literal"));
}

/**
 * The first cmdlet read whose path resolves outside the project root (and outside the additional read roots the POSIX read lanes admit), or null.
 * `{ cmdlet, target }`: the refusal names both. An unresolvable word (`~`, a `$` variable) counts as outside: nothing here can say it is inside.
 */
export function powerShellCmdletReadOutsideRoot(command, root, extraRoots = []) {
  for (const hit of classifyPowerShellCmdlets(command, root)) {
    if (hit.kind !== "read") continue;
    for (const target of hit.targets) {
      const resolved = powerShellPathWord(target, root);
      if (resolved !== null && [root, ...constants.BOUNDED_PIPELINE_ADDITIONAL_ROOTS, ...extraRoots].some((allowed) => pathInside(allowed, resolved))) continue;
      return { cmdlet: hit.cmdlet, target };
    }
  }
  return null;
}

/**
 * C72 W3-G2 (W2-G1 follow-up): true when a PowerShell WRITE cmdlet run through the shell tool names a path outside the project root (`Set-Content -Path ../x`). Used by the
 * cross-repository mutation check of the Bash lane (evaluate.mjs), which sits above this layer, so po-commands.mjs does not import it. A word that cannot be resolved here
 * (`~`, a `$` variable) counts as outside: nothing can say it is inside.
 */
export function powerShellCmdletWriteOutsideRoot(command, root) {
  return classifyPowerShellCmdlets(command, root).some((hit) => hit.kind === "write"
    && hit.targets.some((target) => { const resolved = powerShellPathWord(target, root); return resolved === null || !pathInside(root, resolved); }));
}

/** The READ_SCOPE_DENIAL_CODE refusal (no override is offered for a read) for a cmdlet read outside the root, naming the cmdlet and the path; null when there is none. Shared by the Bash and PowerShell lanes. */
export function powerShellCmdletReadRefusal(command, root, extraRoots = []) {
  const hit = powerShellCmdletReadOutsideRoot(command, root, extraRoots);
  if (hit === null) return null;
  return blocked(READ_SCOPE_DENIAL_CODE, null, [], "", `the PowerShell cmdlet ${hit.cmdlet} reads "${hit.target}", which resolves outside the project root`);
}

const posixWord = (word) => `'${String(word).replaceAll("'", "'\\''")}'`;

// C18-8 (AC-239): every GUARD-POWERSHELL-GRAMMAR refusal ends with one working example for the shape it refused (examples pinned as admitted
// by g23-read-help.test.mjs); the code and its first sentence are unchanged. C19C-W169: it also prints the table of admitted forms.
function powerShellGrammarDenial(sentence, shape) {
  return powerShellRefusal(sentence, shape);
}
