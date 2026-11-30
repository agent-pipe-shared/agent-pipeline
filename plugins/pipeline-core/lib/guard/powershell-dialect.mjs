// SPDX-License-Identifier: SUL-1.0
// Guard module "powershell-dialect" (layer 5), split out of guard-lifecycle-ready.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve, win32 } from "node:path";
import { pathInside } from "./path-containment.mjs";
import { parseGuardCommand } from "../guard-command-grammar-core.mjs";
import { isReadOnlyDiagnosticCommand, isSafeNamesOnlyDirectory } from "./shell-grammar.mjs";
import { exactReadyReceipt, verdict } from "./verdict.mjs";
import * as constants from "./constants.mjs";
import { PIPELINE_STATE_SCRIPT } from "./constants.mjs";
import { resolveSanctionedScriptInvocation } from "./sanctioned-args-scripts.mjs";
import { POWERSHELL_ADMITTED_SHAPES, POWERSHELL_GRAMMAR_EXAMPLES, READ_SCOPE_DENIAL_CODE, READ_TARGET_CODE } from "./grammar-denials.mjs";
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
export function sanctionedPowerShellNodeCall(command, root) {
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
  return isSanctionedLifecycleCommand(body, root, { platform: "win32", processExecPath: process.execPath });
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
    + "The complete admitted PowerShell forms, with exact spellings:\n"
    + POWERSHELL_ADMITTED_SHAPES.map((entry) => `- ${render(entry.spelling)}\n  e.g. ${render(entry.example)}\n`).join("")
    + powerShellRetryEnvelope(render(retry));
}

export function powerShellScopeVerdict(input, root, dependencies) {
  const original = input.tool_input.command ?? input.tool_input.CommandLine;
  const folded = typeof original === "string" && /^\s*\$env:/iu.test(original) ? foldPluginRootAssignment(original) : null;
  const command = folded ?? original;
  if (folded === null && typeof original === "string" && /^\s*\$env:/iu.test(original)) {
    return verdict(2, powerShellRefusal("an $env: assignment is admitted only as one literal PIPELINE_PLUGIN_ROOT assignment naming this plugin's root, followed by `;` and one literal command.", "literal",
      "$env:PIPELINE_PLUGIN_ROOT = \"<plugin-root>\"; node \"$env:PIPELINE_PLUGIN_ROOT/scripts/pipeline-start-preflight.mjs\"",
      "node \"<plugin-root>/scripts/pipeline-state.mjs\" inspect"));
  }
  if (sanctionedPowerShellNodeCall(command, root)) return verdict(0);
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
  if (name === "new-item") {
    const named = powerShellNamedArgs(argv, ["-path", "-itemtype"], ["-force"]);
    const target = named?.values.get("-path");
    const itemType = named?.values.get("-itemtype")?.toLowerCase();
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
    const namesOnly = name === "get-childitem"
      && argv.filter((arg) => arg.toLowerCase() === "-name").length === 1;
    const readArgv = namesOnly ? argv.filter((arg) => arg.toLowerCase() !== "-name") : argv;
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
  if (["node", "node.exe"].includes(name)
    && (isSanctionedLifecycleCommand(command, root) || isReadyReadOnlyScriptRoute(command, root, dependencies))) return verdict(0);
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

// C72 W2-G1 (C53): ONE PowerShell cmdlet classifier for both lanes. PowerShell syntax reaches the POSIX lanes whenever a runner's shell tool is
// mapped to `Bash` (Antigravity `run_command`, Codex `Bash`, Claude `Bash` on Windows), and there a cmdlet was neither a write nor a read outside the
// root. The dev-plan shell lane takes its write targets from classifyPowerShellCmdlets() (kind "write"); the Bash read-scope check takes its
// outside-root reads from powerShellCmdletReadOutsideRoot() (kind "read"). Both parse as the win32 dialect whatever the host, so `..\x` and
// `C:\x` mean what PowerShell means. Only an accepted parse is classified: a command the tokenizer refuses (`;`, `&&`, a sub-expression) stays
// with the grammar refusal that already catches it. `slots` are the positional parameters in order; `targets` are the slots that name a path.
// The common parameters, with their documented aliases (`-ea`, `-ev`, `-wi`, ...): a parameter this table cannot place is never assumed to be a switch (see cmdletOperands).
const CMDLET_COMMON_VALUED = ["erroraction", "ea", "errorvariable", "ev", "warningaction", "wa", "warningvariable", "informationaction", "ia", "informationvariable", "iv", "outvariable", "ov", "outbuffer", "ob", "pipelinevariable", "pv"];
const CMDLET_COMMON_SWITCHES = ["verbose", "vb", "debug", "db", "whatif", "wi", "confirm", "cf"];
const CMDLET_SPECS = {
  "set-content": { kind: "write", slots: ["path", "value"], targets: ["path"], valued: ["value", "encoding", "stream", "filter", "include", "exclude"], switches: ["force", "nonewline", "passthru"] },
  "add-content": { kind: "write", alias: "set-content" },
  "clear-content": { kind: "write", slots: ["path"], targets: ["path"], valued: ["stream", "filter", "include", "exclude"], switches: ["force"] },
  "out-file": { kind: "write", slots: ["path", "encoding"], targets: ["path"], valued: ["encoding", "width", "inputobject"], switches: ["append", "force", "noclobber", "nonewline"] },
  "tee-object": { kind: "write", slots: ["path"], targets: ["path"], valued: ["variable", "inputobject"], switches: ["append"] },
  "export-csv": { kind: "write", slots: ["path"], targets: ["path"], valued: ["delimiter", "encoding", "inputobject"], switches: ["append", "force", "noclobber", "notypeinformation"] },
  "export-clixml": { kind: "write", slots: ["path"], targets: ["path"], valued: ["depth", "encoding", "inputobject"], switches: ["force", "noclobber"] },
  "new-item": { kind: "write", slots: ["path", "name"], targets: ["path", "name"], valued: ["name", "itemtype", "type", "value"], switches: ["force"], joinName: true },
  "copy-item": { kind: "write", slots: ["path", "destination"], targets: ["destination"], valued: ["destination", "filter", "include", "exclude", "container"], switches: ["force", "recurse", "passthru"] },
  "move-item": { kind: "write", slots: ["path", "destination"], targets: ["path", "destination"], valued: ["destination", "filter", "include", "exclude"], switches: ["force", "passthru"] },
  "remove-item": { kind: "write", slots: ["path"], targets: ["path"], valued: ["filter", "include", "exclude", "stream"], switches: ["force", "recurse"] },
  "rename-item": { kind: "write", slots: ["path", "newname"], targets: ["path", "newname"], valued: ["newname"], switches: ["force", "passthru"], siblingName: "newname" },
  "get-content": { kind: "read", slots: ["path"], targets: ["path"], valued: ["totalcount", "tail", "head", "first", "last", "readcount", "delimiter", "encoding", "stream", "filter", "include", "exclude"], switches: ["raw", "wait", "force", "asbytestream"] },
  "get-childitem": { kind: "read", slots: ["path", "filter"], targets: ["path"], valued: ["filter", "include", "exclude", "depth", "attributes"], switches: ["recurse", "force", "name", "directory", "file", "hidden", "readonly", "system"] },
  "get-item": { kind: "read", slots: ["path"], targets: ["path"], valued: ["filter", "include", "exclude", "stream"], switches: ["force"] },
  "test-path": { kind: "read", slots: ["path"], targets: ["path"], valued: ["pathtype", "filter", "include", "exclude", "newerthan", "olderthan"], switches: ["isvalid"] },
  "select-string": { kind: "read", slots: ["pattern", "path"], targets: ["path"], valued: ["pattern", "include", "exclude", "encoding", "context", "culture", "inputobject"], switches: ["simplematch", "casesensitive", "list", "quiet", "allmatches", "notmatch", "raw"] },
  "get-filehash": { kind: "read", slots: ["path"], targets: ["path"], valued: ["algorithm", "inputstream"], switches: [] },
  "import-csv": { kind: "read", slots: ["path"], targets: ["path"], valued: ["delimiter", "header", "encoding"], switches: [] },
  "import-clixml": { kind: "read", slots: ["path"], targets: ["path"], valued: ["encoding"], switches: [] },
  "resolve-path": { kind: "read", slots: ["path"], targets: ["path"], valued: ["relativebasepath"], switches: ["relative"] },
  "get-acl": { kind: "read", slots: ["path"], targets: ["path"], valued: ["filter", "include", "exclude"], switches: ["audit"] },
};
const CMDLET_ALIASES = {
  sc: "set-content", ac: "add-content", ni: "new-item", cpi: "copy-item", copy: "copy-item", mi: "move-item", move: "move-item", ri: "remove-item", del: "remove-item", erase: "remove-item", rd: "remove-item",
  rni: "rename-item", ren: "rename-item", clc: "clear-content", gc: "get-content", type: "get-content", gci: "get-childitem", dir: "get-childitem",
  gi: "get-item", sls: "select-string",
};
// Parameter names that mean the "path" slot, whatever the spelling.
const PATH_PARAMETER_NAMES = new Set(["path", "literalpath", "filepath", "pspath", "lp"]);

function cmdletSpec(executable) {
  const bare = String(executable).split(/[\\/]/u).pop().toLowerCase();
  const name = CMDLET_ALIASES[bare] ?? bare;
  const spec = CMDLET_SPECS[name];
  if (spec === undefined) return null;
  return { name: bare, canonical: spec.alias ?? name, spec: CMDLET_SPECS[spec.alias ?? name], kind: spec.kind };
}

// PowerShell accepts any unique prefix of a parameter name (`-Pa`, `-Lit`) and `-Name:value`; both are resolved here, never guessed from the next token.
function resolveCmdletParameter(token, spec) {
  const colon = token.indexOf(":");
  const bare = (colon > 0 ? token.slice(1, colon) : token.slice(1)).toLowerCase();
  const attached = colon > 0 ? token.slice(colon + 1) : null;
  if (bare === "") return null;
  const valued = [...spec.valued, ...CMDLET_COMMON_VALUED, ...PATH_PARAMETER_NAMES, ...spec.slots];
  const switches = [...spec.switches, ...CMDLET_COMMON_SWITCHES];
  let kind = null, full = null;
  if (valued.includes(bare)) { kind = "valued"; full = bare; }
  else if (switches.includes(bare)) { kind = "switch"; full = bare; }
  else {
    // A unique prefix names the parameter; an unknown or ambiguous one stays "unknown" (it consumes nothing, so its would-be value is read as a path word).
    const matches = [...new Set([...valued.filter((p) => p.startsWith(bare)).map((p) => `valued ${p}`), ...switches.filter((p) => p.startsWith(bare)).map((p) => `switch ${p}`)])];
    if (matches.length === 1) [kind, full] = matches[0].split(" ");
  }
  return { kind: kind ?? "unknown", name: PATH_PARAMETER_NAMES.has(full) ? "path" : (full ?? bare), attached };
}

// An array operand written `a, b` reaches the parser as the words `a,` and `b`: a word ending in a comma continues with the next word.
function takeListWord(argv, index) {
  let value = String(argv[index]);
  while (value.endsWith(",") && index + 1 < argv.length) { index += 1; value += String(argv[index]); }
  return { value, index };
}

function cmdletOperands(argv, spec) {
  const named = new Map();
  const positional = [];
  let unknownParameter = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (typeof token !== "string") continue;
    if (token.length > 1 && token.startsWith("-") && /^-[A-Za-z]/u.test(token)) {
      const parameter = resolveCmdletParameter(token, spec);
      if (parameter.kind === "unknown") unknownParameter = true;
      let value = parameter.attached;
      if (value === null && parameter.kind === "valued" && index + 1 < argv.length) {
        const taken = takeListWord(argv, index + 1);
        value = taken.value;
        index = taken.index;
      }
      if (value !== null && value !== undefined && value !== "") named.set(parameter.name, [...(named.get(parameter.name) ?? []), value]);
      continue;
    }
    const taken = takeListWord(argv, index);
    positional.push(taken.value);
    index = taken.index;
  }
  // Positional parameters fill the slots no named parameter already took, in order. A word no slot takes is never dropped: it is read as one more path (`*extra`),
  // so `Remove-Item scratch/old.txt, app/a.txt` or a path behind an unknown parameter is still seen.
  // With a parameter this table cannot place, no word can be assigned to a slot with confidence: every positional word is then read as a path.
  let next = 0;
  for (const slot of unknownParameter ? [] : spec.slots) {
    if (named.has(slot)) continue;
    if (next < positional.length) named.set(slot, [positional[next++]]);
  }
  if (next < positional.length) named.set("*extra", positional.slice(next));
  return named;
}

const splitCmdletList = (values) => values.flatMap((value) => String(value).split(",")).map((value) => value.trim()).filter((value) => value !== "");

/**
 * Every cmdlet segment of a command, in order: `{ cmdlet, kind: "write"|"read", targets: [path words as written] }`. An empty list for a command that
 * names no cmdlet of the table, or whose parse the tokenizer does not accept.
 */
export function classifyPowerShellCmdlets(command, root) {
  if (typeof command !== "string" || command.trim() === "") return [];
  let parsed;
  try { parsed = parseGuardCommand(command.replace(/^\s*&\s+/u, ""), root, { platform: "win32" }); } catch { return []; }
  if (parsed.parseStatus !== "accepted") return [];
  const found = [];
  for (const { executable, argv } of parsed.segments) {
    const cmdlet = cmdletSpec(executable);
    if (cmdlet === null) continue;
    const operands = cmdletOperands(argv, cmdlet.spec);
    const targets = [];
    for (const slot of cmdlet.spec.targets) {
      if (cmdlet.spec.joinName && slot === "path" && operands.has("name")) continue; // the joined child below names the directory too
      const values = splitCmdletList(operands.get(slot) ?? []);
      if (cmdlet.spec.joinName && slot === "name") {
        // New-Item -Path <dir> -Name <child> creates <dir>/<child>: both the directory and the child are named, so a product directory cannot be reached by a scratch-looking name.
        const parents = splitCmdletList(operands.get("path") ?? []);
        for (const value of values) for (const parent of parents) targets.push(`${parent.replace(/[\\/]+$/u, "")}/${value}`);
        if (parents.length === 0) targets.push(...values);
        continue;
      }
      if (cmdlet.spec.siblingName === slot) {
        const sources = splitCmdletList(operands.get("path") ?? []);
        for (const value of values) for (const source of sources) targets.push(`${source.replace(/[^\\/]*$/u, "")}${value}`);
        continue;
      }
      targets.push(...values);
    }
    targets.push(...splitCmdletList(operands.get("*extra") ?? []));
    found.push({ cmdlet: String(executable).split(/[\\/]/u).pop(), kind: cmdlet.kind, targets });
  }
  return found;
}

// A PowerShell path word as the host would resolve it: `\` is a separator, a drive or UNC root is absolute, and `~` or a `$` variable cannot be resolved here (null = unresolvable).
export function powerShellPathWord(word, root) {
  if (typeof word !== "string" || word === "" || word.includes("\0")) return null;
  if (word.startsWith("~") || /[$`]/u.test(word)) return null;
  if (process.platform === "win32") return resolve(root, word);
  if (/^(?:[A-Za-z]:|[\\/]{2})/u.test(word)) return null;
  return resolve(root, word.replaceAll("\\", "/"));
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
