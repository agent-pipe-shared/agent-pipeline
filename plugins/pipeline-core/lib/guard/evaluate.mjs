// SPDX-License-Identifier: SUL-1.0
// Guard module "evaluate" (layer 6), split out of guard-lifecycle-ready.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { lstatSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, join, relative, resolve } from "node:path";
import { inspectProjectOnboardingV3 } from "../project-onboarding-v3.mjs";
import { findResidualHostPath } from "../capture-evidence-core.mjs";
import { isBootstrapAcknowledgementMarkerMutation } from "../onboarding-staging-authoring.mjs";
import { DEVPLAN_SHELL_DENIAL_CODE, hooksDisableSettingsWriteFinding, rebaseAuthorityAdmissionNotice, rebaseAuthorityDisclosure } from "../guard-devplan-policy.mjs";
import { rebaseAuthorityPermitsCommand, rebaseAuthorityPermitsPath } from "../rebase-authority.mjs";
import { TESTPATH_SHELL_DENIAL_CODE } from "../protected-test-paths.mjs";
import { writeTargetPath } from "../tool-write-target.mjs";
import { parseGuardCommand } from "../guard-command-grammar-core.mjs";
import { observeGovernanceScope } from "../governance-scope.mjs";
import { CLAUDE_BASH_SHELL_DIALECT_PLATFORM, PIPELINE_STATE_SCRIPT, PROJECT_UNINSTALL_SCRIPT, READ_TOOLS, SHELL_TOOLS, WRITE_TOOLS } from "./constants.mjs";
import { GRAMMAR_DENIAL_GUIDANCE, READ_COMMAND_UNSUPPORTED_CODE, READ_CREDENTIAL_TARGET_CODE, READ_SCOPE_DENIAL_CODE, READ_SCOPE_DENIAL_GUIDANCE } from "./grammar-denials.mjs";
import { EXTERNAL_DIRECTORY_FILTER_HINT, filterRefusedOnExternalDirectory, firstUnadmittedFlag, firstUnadmittedGlobValue, flagSpellingHint, GLOB_FORM_HINT, literalGlobReplacementHint, clusterSpellingHint, lsListingHint, recursiveGrepHint, refusedReadDiagnosis, repeatedFlagHint } from "./read-command-diagnosis.mjs";
import { isProjectWritePath } from "./path-containment.mjs";
import { grammarRemediation, isReaderOnlyPipeline, isReaderOnlyRejectedChain, outsideReadTargetCause, isReadOnlyDiagnosticCommand, isRejectedReadFamilyCommand, qp4OperandIsCredentialTarget, qp4OperandResolvesOutsideRoot, rejectedGrammarElement, retryActionsForDeniedCommand, separatedPartsRemediation, win32QuotedDrivePathCommand } from "./shell-grammar.mjs";
import { stateShellWriteHit } from "./state-path-shell-write.mjs";
import { controlPlaneScriptBlocked, controlPlaneScriptHit, controlPlaneShellWriteBlocked, controlPlaneShellWriteHit, gitHooksOrControlPlaneWriteRefusal } from "./control-plane-script-scan.mjs";
import { CROSS_REPO_DENIAL_CODE, CROSS_REPO_DENIAL_GUIDANCE, bootstrapAcknowledgementMarkerBlocked, crossRepositoryMutationBlocked, verdict, withLifts } from "./verdict.mjs";
import { evaluateBootstrapReceiptGate, recordBootstrapPreflightReceipt } from "./bootstrap-receipt.mjs";
import { blocked, boundAuthorityDocumentPath, humanOverrideRoute, protectedAuthorityDocumentWriteOnly, protectedStateWriterOnly } from "./denial-route.mjs";
import { isNarrowRepositoryRecoveryCommand, isSanctionedStartPreflightInvocation, isSanctionedGovernanceScopeDiagnosticInvocation, resolveSanctionedScriptInvocation } from "./sanctioned-args-scripts.mjs";
import { isClaudeSessionMemoryWritePath, isIntakeLifecycleScratchWrite, isMachinePlaneWritePath } from "./write-scope.mjs";
import { DISPATCH_RECORD_COLLISION_DENIAL_CODE, EVIDENCE_HOST_PATH_DENIAL_CODE, blockedDispatchRecordCollision, blockedEvidenceHostPath, checkDispatchRecordCollision, claimDispatchRecordOwnership, extractWritePayload, isEvidenceArtifactPath } from "./dispatch-record-lane.mjs";
import { gateStrengthShellRefusal, protectedTestPathShellBlocked, protectedTestPathShellFaultBlocked, protectedTestPathShellRefusalHit } from "./gate-strength-lane.mjs";
import { exactClaudeTaskOutputBashRead, exactClaudeTaskOutputPowerShellRead, isMissingSingleReadTarget, missingPluginFileShellDenialText, missingProjectTargetDenialText, missingReadOperandIsOnlyFault, missingSingleReadTargetOperand, pluginCopyOfMissingProjectPath, isOutsideRootBoundedDiagnosticRead, isOutsideRootReadOnlyAndChain, isOutsideRootSingleCommandRead, readToolScopeVerdict, sessionReadScopeRoots } from "./read-scope.mjs";
import { claudeProofWaitVisibilityRefusal, externalPoSigningOnly, isForbiddenCrossRepositoryMutation, isHostOnlyClaudeCaptureInvocation, isHumanPoProfileChangeCommand, isHumanPoSigningCommand } from "./po-commands.mjs";
import { activeRebaseAuthority, lifecycleRebaseAdmissionNotice, rebaseAuthorityShapeBlocked, rebaseAuthorityShapeRefusal } from "./rebase-lane.mjs";
import { denialFirstOccurrences, isFirstDenialThisScope, withLifecycleReturnedActionTelemetry } from "./denial-telemetry.mjs";
import { devPlanShellBlocked, devPlanShellFaultBlocked, devPlanShellRefusalHit } from "./devplan-shell-lane.mjs";
import { isSourceOwnedContinuityVerificationCommand, isFixedOwningVerificationControllerCandidate, acquireSourceOwnedOwningControllerCommandAdmission, releaseSourceOwnedOwningControllerCommandAdmission } from "./command-catalogue.mjs";
import { evaluateAfterGrammarAdmission } from "./lifecycle-gate.mjs";
import { powerShellCmdletReadRefusal, powerShellCmdletWriteOutsideRoot, powerShellScopeVerdict, sanctionedPowerShellNodeCall } from "./powershell-dialect.mjs";
import { envDumpClassifierErrorRefusal, envDumpShellRefusal } from "./env-dump-lane.mjs";

// C23-SHELL-READ-TOIL (AC-108): GUARD-READ-SCOPE-OUTSIDE-ROOT is printed only for a read-only command (the three isOutsideRoot* classifiers). A read
// needs no human ceremony, so that refusal asks the override planner for nothing: it names what is admitted instead (READ_SCOPE_DENIAL_REMEDY) and
// offers no plan command. Every other code of this file, a mutation among them, keeps its route.
// C72 W3-G2 (C67): a read of a runner's own session transcript lies outside the project root and stays refused (no read authority is added); the refusal names the Pipeline's own routes for that data.
const RUNNER_TRANSCRIPT_PATH = /(?:^|[\s"'=/])\.(?:claude\/(?:projects|sessions)|codex\/sessions|gemini\/(?:tmp|antigravity)|antigravity)\//u;
const RUNNER_TRANSCRIPT_HINT = "a runner session transcript lies outside the project root, and a shell read of it stays refused; the Pipeline reads that data for you: "
  + "`node <plugin-root>/scripts/runner-transcript-recovery.mjs` (the transcript-recovery route) and `node <plugin-root>/scripts/usage-ledger.mjs` (the usage-ledger route)";
export function sameProtectedStatePath(requested, expected) {
  if (typeof requested !== "string" || typeof expected !== "string") return false;
  const winDrive = /^[A-Za-z]:[\\/]/u;
  const norm = (value) => value.replace(/\\/gu, "/").replace(/\/+$/u, "");
  const fold = (value) => (process.platform === "win32" || (winDrive.test(requested) && winDrive.test(expected)) ? value.toLowerCase() : value);
  if (fold(norm(requested)) === fold(norm(expected))) return true;
  try {
    return fold(norm(realpathSync(requested))) === fold(norm(realpathSync(expected)));
  } catch {
    return false;
  }
}

const NO_OVERRIDE_FOR_A_READ = Object.freeze({ admitted: null, overrideGuidance: "", repeatOverrideGuidance: "" });
function overrideRouteUnlessRead(code, reason, root, toolName, toolInput, dependencies) {
  return code === READ_SCOPE_DENIAL_CODE
    ? NO_OVERRIDE_FOR_A_READ
    : humanOverrideRoute(code, reason, "command", root, toolName, toolInput, dependencies);
}
// C102 (Codex G4): single unparseable pure read-only command (e.g. unquoted git log --format=%H %(trailers)) is a spelling error,
// never a write requiring HGO/user-copy-only PO escalation. Compound commands and redirects keep their existing HGO reachability.
const SINGLE_PARSE_READ_EXES = new Set(["rg", "grep", "cat", "head", "tail", "wc", "stat", "file", "ls", "nl", "sha256sum", "shasum"]);
const SINGLE_PARSE_READ_GIT_VERBS = new Set(["log", "show", "diff", "status", "rev-parse", "ls-files", "ls-tree", "for-each-ref", "describe", "cat-file", "blame", "grep", "diff-tree", "rev-list", "merge-base", "show-ref", "shortlog", "branch", "tag", "hash-object"]);
function isSingleUnparseableReadOnlyCommand(command) {
  if (typeof command !== "string" || /[\0\r\n`<>;&|]/u.test(command) || /\$\s*\(/u.test(command)) return false;
  const tokens = command.trim().split(/\s+/u);
  if (tokens.length === 0 || tokens[0] === "") return false;
  const exe = basename(tokens[0].replaceAll("\\", "/")).toLowerCase().replace(/\.exe$/u, "");
  if (SINGLE_PARSE_READ_EXES.has(exe)) return true;
  if (exe !== "git") return false;
  let i = 1;
  while (i < tokens.length && ["--no-pager", "-p", "--literal-pathspecs"].includes(tokens[i])) i += 1;
  const verb = tokens[i];
  return SINGLE_PARSE_READ_GIT_VERBS.has(verb) && (verb !== "hash-object" || !tokens.slice(i + 1).some((arg) => arg === "-w" || arg === "--write"));
}
import { isCurrentSessionArtifactExport } from "../current-session-artifact-export.mjs";

// G2 / EL-36: READY permits agent work, but cannot authorize the human's
// decision to abandon a feature. Match the actual script and verb, never text
// mentioning them. The existing parser leaves compound commands to grammar.
function isHumanOnlyDiscard(command, root) { return isHumanOnlyStateVerb(command, root, (args) => args[0] === "discard-feature"); }
// C28e (Claude test run, PO decision 2026-11-13): reopening an approved design voids the PO's signature and costs a new design round;
// the agent started it at once although the PO had said "only if unavoidable". The void is the PO's step now, like discard-feature;
// `reopen-design --by <x> --dry-run` stays an agent read (it prints what the void would cost and writes nothing).
// Only the exact preview shape `reopen-design --by <label> --dry-run` is agent work; any other argv naming the verb is the PO's step.
const REOPEN_PREVIEW = (args) => args.length === 4 && args[1] === "--by" && args[2] !== "--dry-run" && args[3] === "--dry-run";
function isHumanOnlyReopen(command, root) { return isHumanOnlyStateVerb(command, root, (args) => args[0] === "reopen-design" && !REOPEN_PREVIEW(args)); }
const UNINSTALL_PREVIEW = (args, root) => args.length === 3 && args[0] === "plan" && args[1] === "--root"
  && typeof args[2] === "string" && resolve(root, args[2]) === resolve(root);
function isHumanOnlyUninstall(command, root, toolName = "Bash") {
  if (typeof command !== "string" || command.trim() === "") return false;
  const body = toolName === "PowerShell" ? command.replace(/^\s*&\s+/u, "") : command;
  const parsed = parseGuardCommand(body, root, toolName === "PowerShell" ? { platform: "win32" } : { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1 || parsed.operators.length !== 0) return false;
  const { executable, argv } = parsed.segments[0];
  const exe = basename(String(executable ?? "").replaceAll("\\", "/")).toLowerCase();
  if (["node", "node.exe"].includes(exe) && argv.length >= 1) {
    let script = argv[0];
    if (script.startsWith("file:")) { try { script = fileURLToPath(script); } catch { script = argv[0]; } }
    let matchesUninstallScript = false;
    try { matchesUninstallScript = realpathSync(resolve(root, script)) === realpathSync(PROJECT_UNINSTALL_SCRIPT); }
    catch { matchesUninstallScript = basename(String(script).replaceAll("\\", "/")) === "project-uninstall.mjs"; }
    if (matchesUninstallScript) return !UNINSTALL_PREVIEW(argv.slice(1), root);
  }
  if (/^(?:claude|codex|agy)(?:\.exe|\.cmd)?$/iu.test(exe)) {
    const pluginIdx = argv.indexOf("plugin");
    if (pluginIdx >= 0) {
      const sub = String(argv[pluginIdx + 1] ?? "").toLowerCase();
      const rest = argv.slice(pluginIdx + 2).join(" ").toLowerCase();
      const namesPipeline = rest === "" || /pipeline-core|agent-pipeline|--all/u.test(rest);
      if (["uninstall", "remove", "disable"].includes(sub) && namesPipeline) return true;
      if (sub === "marketplace" && ["remove", "uninstall"].includes(String(argv[pluginIdx + 2] ?? "").toLowerCase())) {
        const mpRest = argv.slice(pluginIdx + 3).join(" ").toLowerCase();
        if (mpRest === "" || /agent-pipeline/u.test(mpRest)) return true;
      }
    }
  }
  if (["git", "git.exe"].includes(exe)) {
    let idx = 0;
    while (idx < argv.length && argv[idx].startsWith("-")) {
      idx += ["-C", "-c", "--git-dir", "--work-tree", "--namespace"].includes(argv[idx]) ? 2 : 1;
    }
    if (argv[idx] === "config") {
      const rest = argv.slice(idx + 1);
      const joined = rest.join(" ");
      if (/agent-pipeline\.activation-|agent-pipeline\s+"activation-/iu.test(joined)
        && !rest.some((flag) => ["--get", "--get-all", "--get-regexp", "--list", "-l"].includes(flag))) {
        return true;
      }
    }
  }
  return false;
}
function isHumanOnlyStateVerb(command, root, matches) {
  const invocation = resolveSanctionedScriptInvocation(command, root);
  if (!Array.isArray(invocation?.args) || !matches(invocation.args)) return false;
  let script = invocation.script;
  if (script.startsWith("file:")) {
    try { script = fileURLToPath(script); } catch { return false; }
  }
  // Refusal follows physical identity even when an argv alias (including a
  // root-relative .. spelling) is deliberately outside lifecycle admission.
  // This adds no admission and never matches a different script by basename.
  try { return realpathSync(resolve(root, script)) === realpathSync(PIPELINE_STATE_SCRIPT); }
  catch { return false; }
}

function isPhysicalPublicInventoryTarget(root) {
  const docs = join(root, "docs");
  const inventory = join(docs, "product-capability-inventory.json");
  try {
    const parent = lstatSync(docs);
    if (!parent.isDirectory() || parent.isSymbolicLink() || realpathSync(docs) !== docs) return false;
  } catch (error) {
    // The original IR-4 guard fixture has no inventory file. Admission of a
    // missing file does not create a read; execution receives ordinary ENOENT.
    return error?.code === "ENOENT";
  }
  try {
    const file = lstatSync(inventory);
    return file.isFile() && !file.isSymbolicLink() && file.nlink === 1
      && realpathSync(inventory) === inventory;
  } catch (error) {
    return error?.code === "ENOENT";
  }
}

// AC239 / TPSHELL-OPAQUEMENTION / IR-4: two closed, literal inline-script
// forms have independently classifiable targets. Arbitrary interpreter code
// (including a computed target, extra statement, or credential read) is not
// granted by this predicate. The earlier protected-test, gate-strength and
// cross-repository lanes still decide their own paths before it is consulted.
function isLiteralReadyNodeInlineCommand(command, root, dependencies) {
  const parsed = parseGuardCommand(command, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return false;
  const { executable, argv } = parsed.segments[0];
  if (!["node", "node.exe"].includes(basename(executable).toLowerCase())
    || argv.length !== 2 || argv[0] !== "-e") return false;
  const script = argv[1];
  // One literal scratch note write, with no escape syntax or further JS. A
  // physical containment check also excludes a pre-existing symlink escape.
  const note = /^require\(['"](?:node:)?fs['"]\)\.writeFileSync\(['"](scratch\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.txt)['"],['"]([A-Za-z0-9 ._/-]+)['"]\)$/u.exec(script);
  if (note) {
    if (!isProjectWritePath(note[1], root, dependencies)) return false;
    // Only a fresh file is admitted. Existing links (including hard links)
    // could alias a protected path even when the typed spelling is benign.
    let current = root;
    const parts = note[1].split("/");
    for (let i = 0; i < parts.length; i += 1) {
      current = join(current, parts[i]);
      try {
        const entry = lstatSync(current);
        if (entry.isSymbolicLink() || i === parts.length - 1 || !entry.isDirectory()) return false;
      } catch (error) {
        if (error?.code !== "ENOENT") return false;
      }
    }
    return true;
  }
  // The incident's read-only inventory probe: the sole read is a fixed public
  // inventory file; the suite name is inert data for indexOf/console.log.
  return /^const inventory=JSON\.parse\(require\(['"](?:node:)?fs['"]\)\.readFileSync\(['"]docs\/product-capability-inventory\.json['"],['"]utf8['"]\)\); console\.log\(inventory\.suites\.indexOf\(['"][A-Za-z0-9._/-]+['"]\)\)$/u.test(script)
    && isPhysicalPublicInventoryTarget(root);
}

function isNodeInlineCommand(command, root) {
  const parsed = parseGuardCommand(command, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1) return false;
  const { executable, argv } = parsed.segments[0];
  return ["node", "node.exe"].includes(basename(executable).toLowerCase())
    && ["-e", "--eval", "-p", "--print"].includes(argv[0]);
}

// C75 E1 T-PY (PO tile 2026-12-02): an inline interpreter program (`python -c`, `perl -e`, `ruby -e`, `node` with an eval flag after other options, PowerShell `-Command` running one of them) is opaque to
// every lane here, so a READY session refuses it on every runner and names the admitted route (a file under scratch/, which the scratch-script scan reads). The check runs AFTER the lifecycle tail
// has admitted the command, so the protected-test, gate-strength, dev-plan and not-ready refusals keep deciding first. `node` with the eval flag FIRST is refused earlier (read-family rejection) and
// keeps its code; its text gets the same route sentence. The two closed literal IR-4 node forms stay admitted.
const INLINE_PROGRAM_CODE = "GUARD-INLINE-PROGRAM-OPAQUE";
const INLINE_PROGRAM_ROUTE = "Write the program to a file under scratch/ with the Write tool and run that file (`node scratch/<name>.mjs`, `python3 scratch/<name>.py`): the scratch-script scan then checks what the file does.";
const INLINE_FLAG = { python: /^-[A-Za-z]*c$/u, perl: /^-[A-Za-z]*[eE]$/u, ruby: /^-[A-Za-z]*e$/u, node: /^(?:-e|-p|-pe|--eval|--print)$/u };
const INLINE_VALUE_OPTIONS = { python: new Set(["-W", "-X"]), perl: new Set(["-I"]), ruby: new Set(["-I", "-r"]), node: new Set(["-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions"]) };
// The text form (a PowerShell `-Command` payload) reads the same per-interpreter flags as INLINE_FLAG: `-c` only for python, `-e`/`-E` for perl and ruby, `-e`/`-p`/`--eval`/`--print` for node (a `node -c` / `perl -c` syntax check is no program).
const INLINE_IN_TEXT_RE = /(?:^|[\s;&|({"'`])(?:(?:python[0-9.]*|py)(?:\.exe)?(?:\s+-{1,2}[A-Za-z0-9=._-]+)*?\s+-[A-Za-z]*c|(?:perl|ruby)(?:\.exe)?(?:\s+-{1,2}[A-Za-z0-9=._-]+)*?\s+-[A-Za-z]*[eE]|node(?:js)?(?:\.exe)?(?:\s+-{1,2}[A-Za-z0-9=._-]+)*?\s+(?:-[ep]|-pe|--eval|--print))(?=\s|$)/iu;

/** The refusal with the scratch-file route sentence placed BEFORE the typed retry-actions JSON line that `blocked()` ends on. */
function withInlineRoute(refusal) {
  const stderr = String(refusal.stderr ?? "");
  const at = stderr.indexOf('{"schema":"pipeline.guard-retry-actions.v1"');
  return { ...refusal, stderr: at === -1 ? `${stderr}${INLINE_PROGRAM_ROUTE}\n` : `${stderr.slice(0, at)}${INLINE_PROGRAM_ROUTE}\n${stderr.slice(at)}` };
}

function interpreterKind(executable) {
  const name = basename(String(executable)).toLowerCase().replace(/\.exe$/u, "");
  if (/^python(?:\d+(?:\.\d+)*)?$/u.test(name) || name === "py") return "python";
  if (/^perl(?:\d+(?:\.\d+)*)?$/u.test(name)) return "perl";
  if (/^ruby(?:\d+(?:\.\d+)*)?$/u.test(name)) return "ruby";
  if (name === "node" || name === "nodejs") return "node";
  if (name === "pwsh" || name === "powershell") return "powershell";
  return name === "env" ? "env" : null;
}

/** The `<interpreter> <flag>` spelling of an inline program in one parsed segment, or null. */
function inlineProgramOf(executable, argv, depth = 0) {
  const kind = interpreterKind(executable);
  if (kind === null || depth > 3) return null;
  if (kind === "env") {
    let at = 0;
    while (at < argv.length && (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(argv[at]) || argv[at].startsWith("-"))) at += 1;
    return at < argv.length ? inlineProgramOf(argv[at], argv.slice(at + 1), depth + 1) : null;
  }
  if (kind === "powershell") {
    const flag = argv.findIndex((arg, index) => index < argv.length - 1 && /^-c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/iu.test(arg));
    return flag !== -1 && INLINE_IN_TEXT_RE.test(argv.slice(flag + 1).join(" ")) ? `${basename(String(executable))} ${argv[flag]} <program that runs an interpreter>` : null;
  }
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (!arg.startsWith("-") || arg === "--" || (kind === "python" && /^-[A-Za-z]*m$/u.test(arg))) return null;
    if (INLINE_FLAG[kind].test(arg)) return `${basename(String(executable))} ${arg}`;
    if (INLINE_VALUE_OPTIONS[kind].has(arg)) at += 1;
  }
  return null;
}

function inlineProgramInCommand(command, root) {
  const parsed = parseGuardCommand(command, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  if (parsed.parseStatus !== "accepted") return null;
  for (const { executable, argv } of parsed.segments) {
    const found = inlineProgramOf(executable, argv);
    if (found !== null) return found;
  }
  return null;
}

function inlineProgramDenial(found) {
  return verdict(2, `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${INLINE_PROGRAM_CODE}: this command runs an inline interpreter program (${found}), which the guard cannot read, so a ready session refuses it on every runner. ${INLINE_PROGRAM_ROUTE} This needs no human override and none is offered.\n`);
}

/**
 * NVA-B-REBWIRE-1 / Requirement 5, the half that is not a relief: EVERY refusal this guard
 * emits while an authorized rebase is in progress names the route forward.
 *
 * Attached at the single exit rather than at each of the ~20 refusal sites, for the reason the
 * item was filed: the live failure was not a wrong verdict, it was a correct verdict that named
 * no route, and a per-site opt-in would reintroduce that the first time a new denial is added.
 * "An empty `retryActions` array during an active rebase is itself a defect" is therefore a
 * property of the exit, not of any one caller.
 *
 * It cannot change a verdict: only `exitCode === 2` is touched, and only by appending. Every
 * failure mode of the resolution collapses to "append nothing", so a refusal is never softened,
 * and a session with no rebase in progress sees byte-identical output to before.
 */
function withRebaseAuthorityDisclosure(result, dependencies, memo) {
  if (result.exitCode !== 2) return result;
  try {
    const requestedRoot = dependencies.projectDir ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
    const root = (dependencies.realpathSyncFn ?? realpathSync)(resolve(requestedRoot));
    const active = activeRebaseAuthority(root, { ...dependencies, rebaseAuthorityMemo: memo });
    if (active === null) return result;
    return verdict(result.exitCode, `${result.stderr ?? ""}${rebaseAuthorityDisclosure(active)}`);
  } catch {
    return result;
  }
}

export function evaluateLifecycleReadyGuard(input, dependencies = {}) {
  if (!(dependencies.observeGovernanceScopeFn ?? observeGovernanceScope)({ rootDir: dependencies.projectDir ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd() }).requiresEnforcement) return verdict(0);
  const memo = { resolved: false, value: null };
  const scoped = { ...dependencies, rebaseAuthorityMemo: memo, sourceOwnedOwningControllerCommandAdmissionHandle: undefined };
  try { return withRebaseAuthorityDisclosure(evaluateLifecycleReadyGuardCore(input, scoped), dependencies, memo); }
  finally { releaseSourceOwnedOwningControllerCommandAdmission(scoped.sourceOwnedOwningControllerCommandAdmissionHandle); }
}

function evaluateLifecycleReadyGuardCore(input, dependencies = {}) {
  const toolName = String(input?.tool_name ?? "");
  // PowerShell is wired into the same PreToolUse matcher as Bash and was nevertheless
  // absent from this list, so every PowerShell call returned verdict(0) -- allow -- for
  // bootstrap admission, cross-repo mutation, the closed grammar and gate strength alike.
  // On the native-Windows platform ADR-0051 makes a hard requirement, `Set-Content
  // project/guard-config.json` was exactly the shell bypass efe452c set out to close.
  if (![...SHELL_TOOLS, ...WRITE_TOOLS, ...READ_TOOLS].includes(toolName)) return verdict(0);
  if (WRITE_TOOLS.includes(toolName)) {
    const filePath = writeTargetPath(input?.tool_input, toolName);
    if (filePath.trim() === "" || filePath.includes("\0")) return blocked();
  } else if (SHELL_TOOLS.includes(toolName)) {
    const command = (input?.tool_input?.command ?? input?.tool_input?.CommandLine);
    if (typeof command !== "string" || command.trim() === "" || command.includes("\0")) return blocked();
    // ENVDUMP-F: decided on the raw command text BEFORE every other Bash/PowerShell admission or denial (bootstrap, grammar,
    // operator, read-scope, parse), so a command that prints the process environment can neither be admitted nor be mislabelled
    // by a different refusal. No override route and no retry action: the code is deliberately outside the override lanes.
    // Fail closed (ruling 51): a classifier that throws cannot say the command is safe, and an uncaught exception here would
    // end the hook without a verdict, which does not block. Any exception is therefore the same GUARD-ENV-DUMP refusal.
    let envDump;
    try {
      envDump = envDumpShellRefusal(command, toolName);
    } catch {
      envDump = envDumpClassifierErrorRefusal();
    }
    if (envDump !== null) return envDump;
  }

  let root;
  try {
    const requestedRoot = dependencies.projectDir ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
    root = (dependencies.realpathSyncFn ?? realpathSync)(resolve(requestedRoot));
  } catch {
    return blocked();
  }

  // Only this synchronous evaluation creates its private readonly Controller observation.
  if (toolName === "Bash" && isFixedOwningVerificationControllerCandidate(input.tool_input.command ?? input.tool_input.CommandLine, root)) {
    const handle = acquireSourceOwnedOwningControllerCommandAdmission(input.tool_input.command ?? input.tool_input.CommandLine, root);
    if (handle === null) return verdict(2, "OSV-CONTROLLER-INVOCATION-INVALID: fixed approved Controller inputs are unavailable.\n");
    dependencies.sourceOwnedOwningControllerCommandAdmissionHandle = handle;
  }

  // Only the genuine requester consumer can issue this process-local brand.
  // No supplied boolean, input field or copied exchange substitutes for it.
  if (dependencies.sourceOwnedVerificationGuardContextHandle !== undefined
    && (toolName !== "Bash" || !isSourceOwnedContinuityVerificationCommand(
      input.tool_input.command ?? input.tool_input.CommandLine, root, dependencies,
    ))) return verdict(2, "OSV-GUARD-CONTEXT-INVALID: owning verification context is unavailable or does not match the fixed command.\n");

  // Dedicated passive endpoint after environment/root checks, before receipts or telemetry.
  if (toolName === "Bash" && isSanctionedGovernanceScopeDiagnosticInvocation(
    input.tool_input.command ?? input.tool_input.CommandLine, root, dependencies,
  )) return verdict(0);

  // These event observers receive native host input. A ready lifecycle does
  // not allow an agent to invoke them with self-authored event JSON.
  if (SHELL_TOOLS.includes(toolName) && isHostOnlyClaudeCaptureInvocation(
    input.tool_input.command ?? input.tool_input.CommandLine, root, toolName,
  )) return verdict(2, "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-NATIVE-CAPTURE-HOST-ONLY: capture observers run only as native host hooks.\n");
  if (READ_TOOLS.includes(toolName)) return readToolScopeVerdict(input, root, dependencies);
  // A quoted marker in inert physical scratch is evidence, not PO authority.
  // Existing scratch identity rejects aliases and active plugin roots; every
  // later bootstrap, path and lifecycle check still applies.
  if (WRITE_TOOLS.includes(toolName) && isBootstrapAcknowledgementMarkerMutation(input)
    && !isIntakeLifecycleScratchWrite(input, root, dependencies)) {
    return bootstrapAcknowledgementMarkerBlocked();
  }
  // NVA-BOOTRECEIPT-1: a pure side effect, never a verdict of its own -- the sanctioned
  // preflight command is already admitted or refused by the unmodified logic below. This
  // only additionally records that it ran, for a resolved dispatched subagent, when the
  // command is EXACTLY the sanctioned invocation (never a looser match).
  if (toolName === "Bash"
    && isSanctionedStartPreflightInvocation((input.tool_input.command ?? input.tool_input.CommandLine), root)) {
    recordBootstrapPreflightReceipt(input, root, dependencies);
  }
  // The bootstrap-obligation gate itself: a dispatched subagent's first Edit/Write/
  // NotebookEdit is refused while no receipt exists for its agentId. Orthogonal to every
  // other WRITE_TOOLS check below (destination, cross-repo, protected State) -- deciding
  // it first, and returning outright on a denial, keeps this file's existing WRITE_TOOLS
  // branch entirely unmodified for every call this gate does not refuse.
  if (WRITE_TOOLS.includes(toolName)) {
    const receiptDenial = evaluateBootstrapReceiptGate(input, root, toolName, dependencies);
    if (receiptDenial !== null) return receiptDenial;
  }
  if (toolName === "Bash" && isHumanPoSigningCommand((input.tool_input.command ?? input.tool_input.CommandLine), root)) {
    return externalPoSigningOnly();
  }
  if (toolName === "Bash" && isHumanOnlyDiscard(input.tool_input.command ?? input.tool_input.CommandLine, root)) {
    // Never enter HGO: neither a capability nor a signed plan delegates discard.
    return verdict(2, "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): PO-DISCARD-HUMAN-ONLY: discard-feature is a human-terminal action; the agent cannot discard a feature to escape an implementation block or supply --by.\n"
      + "PO recovery: in the project directory, run node plugins/pipeline-core/scripts/pipeline-state.mjs discard-feature --by \"<your name>\" --reason \"<why this feature is being abandoned>\" in your own terminal, using your own name and reason.\n");
  }
  if (toolName === "Bash" && isHumanOnlyReopen(input.tool_input.command ?? input.tool_input.CommandLine, root)) {
    return verdict(2, "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): PO-REOPEN-HUMAN-ONLY: reopen-design voids the PO's design approval and starts a new design round with a new signature; only the PO starts it.\n"
      + "Agent route: run the same command with --dry-run (it writes nothing and prints what the void would cost), then put that cost and the alternative to the PO: a Spec correction inside implementation goes through the Spec addendum, which keeps the phase and needs one signature over the delta.\n"
      + "PO route: in the project directory, run node plugins/pipeline-core/scripts/pipeline-state.mjs reopen-design --by \"<your name>\" in your own terminal.\n");
  }
  if (SHELL_TOOLS.includes(toolName) && isHumanOnlyUninstall(input.tool_input.command ?? input.tool_input.CommandLine, root, toolName)) {
    return verdict(2, "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): PO-UNINSTALL-HUMAN-ONLY: releasing a repository from Pipeline governance or uninstalling/disabling the Pipeline plugin is a human-terminal action; the agent cannot disarm its own governance.\n"
      + `Agent route: run only the read-only preview node "${PROJECT_UNINSTALL_SCRIPT}" plan --root "${root}" and present the planSha256 and conflict report to the PO.\n`
      + `PO route: in your own terminal outside agent tools, run node "${PROJECT_UNINSTALL_SCRIPT}" apply --root "${root}" --plan-sha256 <planSha256> --activate (or run the runner's plugin uninstall command yourself).\n`);
  }
  if (SHELL_TOOLS.includes(toolName) && isHumanPoProfileChangeCommand(
    input.tool_input.command ?? input.tool_input.CommandLine, root,
  )) return verdict(2, "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): PO-PROFILE-CHANGE-HUMAN-ONLY: profile acknowledgement changes require the existing attended human confirmation outside agent tools.\n");
  if (SHELL_TOOLS.includes(toolName)) {
    const proofWaitRefusal = claudeProofWaitVisibilityRefusal({
      input,
      command: input.tool_input.command ?? input.tool_input.CommandLine,
      root,
      toolName,
      runner: dependencies.runner,
    });
    if (proofWaitRefusal !== null) return proofWaitRefusal;
  }
  // Consumed-capability notices raised by the shell-lane test-path check below, carried onto
  // whatever verdict the remaining checks produce. Declared here rather than folded into
  // `lifts` further down because that array is created after the PowerShell early return, and
  // the test-path shell lane covers PowerShell too.
  const sessionRoots = toolName === "Bash" ? sessionReadScopeRoots(input, dependencies) : [];
  const shellLifts = [];
  // One onboarding observation per guard call. The memoizing wrapper is built BEFORE the shell lanes so the
  // dev-plan shell lane (observedOnboardingCommandMatch) and the later gate share a single inspection instead
  // of each reading the project separately. Every consumer asks with the same options (rootDir, intent
  // "session", runner), so the memo returns the observation each would have read for itself.
  const inspect = dependencies.inspectProjectOnboardingV3Fn ?? inspectProjectOnboardingV3;
  let inspected = false, observed, inspectionError;
  const consistent = {...dependencies, inspectProjectOnboardingV3Fn(options) {
    if (!inspected) { inspected = true; try { observed = inspect(options); } catch (error) { inspectionError = error; } }
    if (inspectionError) throw inspectionError;
    return observed;
  }};
  if (toolName === "PowerShell"
    && exactClaudeTaskOutputPowerShellRead((input.tool_input.command ?? input.tool_input.CommandLine), root, input, dependencies)) {
    return verdict(0);
  }
  if (SHELL_TOOLS.includes(toolName)) {
    const controlPlaneHit = controlPlaneScriptHit((input.tool_input.command ?? input.tool_input.CommandLine), root);
    if (controlPlaneHit !== null) return controlPlaneScriptBlocked(controlPlaneHit);
    const controlPlaneWrite = controlPlaneShellWriteHit((input.tool_input.command ?? input.tool_input.CommandLine), root);
    if (controlPlaneWrite !== null) return controlPlaneShellWriteBlocked(controlPlaneWrite);
    // C75 AA (AC-264): a shell write to a lifecycle State path is refused like the write tool's, in every lifecycle, with the sanctioned writer named. The resolved rebase authority's own
    // narrow command surface keeps the relief the write tool gets (NVA-REBDEAD-1), and only that.
    const stateWrite = stateShellWriteHit(input.tool_input.command ?? input.tool_input.CommandLine, root, toolName);
    if (stateWrite !== null) {
      const rebase = activeRebaseAuthority(root, dependencies);
      if (rebase === null || !rebaseAuthorityPermitsCommand(rebase, (input.tool_input.command ?? input.tool_input.CommandLine))) return protectedStateWriterOnly(stateWrite);
      shellLifts.push(verdict(0, `${lifecycleRebaseAdmissionNotice(rebase, "the protected-State writer-only refusal", "command")}\n`));
    }
    const gateStrength =gateStrengthShellRefusal((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies);
    if (gateStrength !== null) return gateStrength;
    // Second, and only when gate strength had nothing to say: the test-path authority gate's
    // shell lane. Ordered after its stricter sibling deliberately -- a command that weakens
    // the gate-strength config is refused on that ground with no lift, and must not be able
    // to reach a lane that offers one.
    const testPathHit = protectedTestPathShellRefusalHit((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies, toolName);
    if (testPathHit !== null && testPathHit.fault === true) {
      return protectedTestPathShellFaultBlocked(testPathHit.error);
    }
    if (testPathHit !== null) {
      const reason = `${TESTPATH_SHELL_DENIAL_CODE}: ${testPathHit.rule.id}: ${testPathHit.rule.reason}`;
      const route = humanOverrideRoute(
        TESTPATH_SHELL_DENIAL_CODE, reason, "command", root, toolName, input.tool_input, dependencies,
      );
      if (!route.admitted) return protectedTestPathShellBlocked(testPathHit, route.overrideGuidance);
      shellLifts.push(route.admitted);
    }
    // Third, and only when the two stricter siblings above had nothing to say: the dev-plan
    // lifecycle gate's shell lane (GUARD-DEVPLAN-SHELL). Same ordering discipline -- a command
    // already refused on a stricter sibling's ground must not also reach a lane that offers its
    // own lift.
    const shellCommand = (input.tool_input.command ?? input.tool_input.CommandLine);
    const sanctionedPowerShellLifecycleCall = toolName === "PowerShell"
      && sanctionedPowerShellNodeCall(shellCommand, root, dependencies);
    const devPlanOutcome = sanctionedPowerShellLifecycleCall
      ? null
      : devPlanShellRefusalHit(shellCommand, root, consistent, toolName, sessionRoots);
    // D117 / BI: an approval whose verification input is unavailable is an advisory, never a refusal. It rides the
    // same notice channel as the rebase-admission notice (exit 0 + stderr text carried onto the final verdict).
    if (devPlanOutcome?.advisory === true) shellLifts.push(verdict(0, `${devPlanOutcome.notice}\n`));
    const devPlanHit = devPlanOutcome?.advisory === true ? null : devPlanOutcome;
    if (devPlanHit !== null && devPlanHit.fault === true) {
      return devPlanShellFaultBlocked(devPlanHit.error);
    }
    if (devPlanHit?.lane === "governance-hook-settings") {
      return verdict(
        2,
        "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): "
          + "PIPELINE-HOOKS-SETTINGS-REQUIRES-CANONICAL-WRITER: a governed shell command cannot write the project hook settings file; "
          + "use only the exact observed settings allowlist merge action for approved runner permission changes.\n",
      );
    }
    if (devPlanHit !== null) {
      // NVA-B-REBWIRE-1: the ONE relief, consulted only once this lane has already decided to
      // refuse -- so it can turn a block into an allow and can never turn an allow into
      // anything. A lift rather than a return: every later check still runs.
      const rebase = activeRebaseAuthority(root, dependencies);
      const permitted = rebase !== null
        && rebaseAuthorityPermitsCommand(rebase, (input.tool_input.command ?? input.tool_input.CommandLine));
      if (permitted) {
        shellLifts.push(verdict(0, `${rebaseAuthorityAdmissionNotice(rebase, "command")}\n`));
      } else {
        const reason = `${DEVPLAN_SHELL_DENIAL_CODE}: ${devPlanHit.reason}`;
        // C28-GUARD-LANES (AC-108): a help-flag refusal (helpHint) is about a flag on a read, not about a write: it names the admitted spelling, never a signature.
        const route = humanOverrideRoute(
          DEVPLAN_SHELL_DENIAL_CODE, reason, "command", root, toolName, input.tool_input, dependencies,
          { offer: typeof devPlanHit.helpHint !== "string" },
        );
        if (!route.admitted) return devPlanShellBlocked(devPlanHit, route.overrideGuidance);
        shellLifts.push(route.admitted);
      }
    }
    // Fourth: Requirement 4's own refusals, and only while an authority is actually resolved.
    // Ordered last in this block so a command already refused by a stricter sibling is never
    // re-described by this narrower one.
    if (toolName === "Bash") {
      const shape = rebaseAuthorityShapeRefusal(
        (input.tool_input.command ?? input.tool_input.CommandLine), root, activeRebaseAuthority(root, dependencies),
      );
      if (shape !== null) return withLifts(shellLifts, rebaseAuthorityShapeBlocked(shape));
    }
  }
  // PowerShell (the PowerShell tool) reaches the gate-strength, test-path and dev-plan shell checks above (the dev-plan lane reads its write cmdlets from the
  // shared cmdlet classifier of powershell-dialect.mjs, as it does for a `Bash` call carrying PowerShell syntax) and then powerShellScopeVerdict, deliberately
  // and nothing else. Every decision below parses a POSIX command grammar; applying it to PowerShell would
  // mis-read ordinary Windows syntax and refuse work rather than protect it, and the
  // recovery lanes it gates are Bash-only, so a non-ready Windows operator would be left
  // with no returned action. The bootstrap-admission asymmetry for PowerShell is
  // pre-existing, is NOT closed here, and is recorded in docs/state.md.
  //
  // Consequence stated rather than hidden: `isReadOnlyDiagnosticCommand` is also a POSIX
  // parser, so a PowerShell command naming one of the five paths is refused even when it
  // only reads. That over-refuses on exactly five filenames and fails closed; a
  // PowerShell-aware read-only classifier is the proper fix.
  if (toolName === "PowerShell") return withLifts(shellLifts, powerShellScopeVerdict(input, root, dependencies));
  // ADR-0059 Decision 6: a consumed cross-repository capability clears ONLY the
  // cross-repository objection. Every later check still runs against the lifted action --
  // the writer-owned State refusal, the closed shell grammar, the LAUNCH_SCRIPT external
  // restart and the readiness gate above all -- exactly as NOVA-LCR-HGO-2 established for
  // the grammar lift. `lifts` carries the consumption notices so a capability spent on an
  // action a later check refuses is surfaced rather than silently swallowed; it is already
  // irreversibly consumed on disk by then, and there is no "un-consume" available here.
  const lifts = [...shellLifts];
  // Only AGY's original native host envelope can select this exact image-copy
  // lane. It clears the cross-root objection only; grammar and READY still run.
  const artifactExport = isCurrentSessionArtifactExport(input, root, dependencies);
  const crossRepoReason = `${CROSS_REPO_DENIAL_CODE}: ${CROSS_REPO_DENIAL_GUIDANCE}`;
  if (WRITE_TOOLS.includes(toolName)) {
    const target = writeTargetPath(input.tool_input, toolName);
    // MEMPATH-1: the CLI's own derived memory directory is admitted outright, never through
    // the human-override route -- it is not a lifted cross-repository exception, it is not a
    // cross-repository mutation in the first place. Falls through to the readiness gate
    // below exactly like any other admitted write; only the cross-repository objection and
    // the writer-owned-State check (meaningless for a target this far outside root) are
    // skipped.
    const memoryWrite = isClaudeSessionMemoryWritePath(target, input, dependencies);
    // MACHPATH-1: the second, narrower carve-out (specs/sprint-nova-epic/plans/
    // nova-setup-bootstrap.md SS6a) -- exactly one file, never a directory or a prefix. Same
    // treatment as memoryWrite immediately above: admitted outright, never through the
    // human-override route, and it skips the identical two checks for the identical reason.
    const machineWrite = !memoryWrite && isMachinePlaneWritePath(target, dependencies);
    if (!memoryWrite && !machineWrite && !isProjectWritePath(target, root, dependencies)) {
      const route = humanOverrideRoute(
        CROSS_REPO_DENIAL_CODE, crossRepoReason, "write", root, toolName, input.tool_input, dependencies,
      );
      if (!route.admitted) return crossRepositoryMutationBlocked(route.overrideGuidance);
      lifts.push(route.admitted);
    }
    if (!memoryWrite && !machineWrite) {
      const requested = resolve(root, target);
      if (sameProtectedStatePath(requested, join(root, ".claude", "pipeline-state.json"))
        || sameProtectedStatePath(requested, join(root, "project", "pipeline-state.json"))) {
        // NVA-REBDEAD-1 (backlog/items/2026-09-02-the-rebase-authority-is-resolved-and-advertised-but-not-executable.md, decision 1): the ONE relief, keyed
        // on `conflictPaths` membership -- never on "a rebase is active". A rebase conflicting
        // on the OTHER lifecycle state file must not make THIS one writable, so the resolved
        // authority's own predicate decides, not a fixed-path carve-out like memoryWrite/
        // machineWrite above. A lift rather than a return: the cross-repository check already
        // ran, and every later check -- the readiness kernel included -- still runs against
        // the lifted write exactly as the pre-existing dev-plan-shell relief does.
        const rebase = activeRebaseAuthority(root, dependencies);
        if (rebase === null || !rebaseAuthorityPermitsPath(rebase, requested)) {
          return withLifts(lifts, protectedStateWriterOnly());
        }
        lifts.push(verdict(0, `${lifecycleRebaseAdmissionNotice(rebase, "the protected-State writer-only refusal", "write")}\n`));
      }
      const boundAuthority = boundAuthorityDocumentPath(root, requested);
      if (boundAuthority !== null) {
        return withLifts(lifts, protectedAuthorityDocumentWriteOnly(boundAuthority, root));
      }
      const hooksDisableFinding = hooksDisableSettingsWriteFinding({
        filePath: requested,
        content: extractWritePayload(input.tool_input, toolName),
        projectDir: root,
        operation: toolName === "Edit" ? "edit" : "write",
      });
      if (hooksDisableFinding !== null) {
        return withLifts(lifts, verdict(
          2,
          "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): "
            + `${hooksDisableFinding.code}: ${hooksDisableFinding.reason}. `
            + "Use the exact observed settings allowlist merge action for approved runner permission changes.\n",
        ));
      }
      const gitControlPlaneWrite = gitHooksOrControlPlaneWriteRefusal(requested, root);
      if (gitControlPlaneWrite !== null) {
        return withLifts(lifts, gitControlPlaneWrite);
      }
      const relPath = relative(root, requested).replace(/\\/g, "/");
      if (isEvidenceArtifactPath(relPath)) {
        const payload = extractWritePayload(input.tool_input, toolName);
        const hit = findResidualHostPath(payload);
        if (hit !== null) {
          const reason = `${EVIDENCE_HOST_PATH_DENIAL_CODE}: Evidence artifact write into ${relPath} contains an absolute host path (${hit.name} at character offset ${hit.offset}).`;
          const route = humanOverrideRoute(
            EVIDENCE_HOST_PATH_DENIAL_CODE, reason, "write", root, toolName, input.tool_input, dependencies,
          );
          if (!route.admitted) {
            return withLifts(lifts, blockedEvidenceHostPath(relPath, hit, route.overrideGuidance));
          }
          lifts.push(route.admitted);
        }
        const collision = checkDispatchRecordCollision({
          relPath,
          requested,
          payload,
          root,
          input,
          dependencies,
        });
        if (collision !== null) {
          const reason = `${DISPATCH_RECORD_COLLISION_DENIAL_CODE}: ${collision.reason}`;
          const route = humanOverrideRoute(
            DISPATCH_RECORD_COLLISION_DENIAL_CODE, reason, "write", root, toolName, input.tool_input, dependencies,
          );
          if (!route.admitted) {
            return withLifts(lifts, blockedDispatchRecordCollision(relPath, collision, route.overrideGuidance));
          }
          lifts.push(route.admitted);
        }
        // ALFRED-RECCOL: the dispatched subagent that creates the record becomes its owner (a side effect only; the verdict is already decided).
        claimDispatchRecordOwnership({ relPath, requested, root, input, dependencies });
      }
    }
  }
  // NVA-B-READCONTAIN-2: computed once, Bash-only (avoids the extra realpath/stat work for
  // every Edit/Write/NotebookEdit call), and reused at every isReadOnlyDiagnosticCommand /
  // retryActionsForDeniedCommand call site below that has `input` in scope. Never a module-
  // level constant, unlike BOUNDED_PIPELINE_ADDITIONAL_ROOTS: both roots vary per invocation.
  if (toolName === "Bash"
    && !artifactExport
    && (isForbiddenCrossRepositoryMutation((input.tool_input.command ?? input.tool_input.CommandLine), root, dependencies)
      || powerShellCmdletWriteOutsideRoot(input.tool_input.command ?? input.tool_input.CommandLine, root))) {
    const route = humanOverrideRoute(
      CROSS_REPO_DENIAL_CODE, crossRepoReason, "command", root, toolName, input.tool_input, dependencies,
    );
    if (!route.admitted) return crossRepositoryMutationBlocked(route.overrideGuidance);
    lifts.push(route.admitted);
  }
  if (toolName === "Bash"
    && (isReadOnlyDiagnosticCommand((input.tool_input.command ?? input.tool_input.CommandLine), root, sessionRoots)
      || exactClaudeTaskOutputBashRead((input.tool_input.command ?? input.tool_input.CommandLine), root, input, dependencies))) {
    return withLifts(lifts, verdict(0));
  }
  if (toolName === "Bash"
    && isRejectedReadFamilyCommand((input.tool_input.command ?? input.tool_input.CommandLine), root)) {
    const command = input.tool_input.command ?? input.tool_input.CommandLine;
    if (isNodeInlineCommand(command, root)) {
      // First ask the normal lifecycle tail. In a non-ready state it supplies
      // the original lifecycle refusal; in READY it cannot itself authorize an
      // arbitrary inline script, which still falls into the unsupported row.
      const phase = evaluateAfterGrammarAdmission(input, root, toolName, consistent);
      if (phase.exitCode !== 0) return withLifts(lifts, phase);
      if (isLiteralReadyNodeInlineCommand(command, root, dependencies)) {
        return withLifts(lifts, withLifecycleReturnedActionTelemetry(phase, input, root, toolName, consistent));
      }
    }
    // ALFRED-QP4: label selection ONLY (both refuse, nothing is admitted here). The scope code requires a target that really resolves outside
    // the project root; every other rejected single read-family command is an unsupported command.
    let outsideRoot = false;
    let outsideCause = null; // C75 AE (V12): why the TARGET is refused, when every read tool refuses it
    let credentialTarget = false;
    try {
      const rejected = parseGuardCommand(
        win32QuotedDrivePathCommand(input.tool_input.command ?? input.tool_input.CommandLine), root,
        { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM },
      );
      outsideRoot = isOutsideRootSingleCommandRead(rejected, root) || qp4OperandResolvesOutsideRoot(rejected, root);
      if (outsideRoot) outsideCause = outsideReadTargetCause(rejected, root);
      if (outsideRoot) {
        const missingPluginFile = missingPluginFileShellDenialText(rejected, root);
        if (missingPluginFile !== null) return withLifts(lifts, verdict(2, missingPluginFile));
      }
      // K96 (PO decision 2026-10-23, rows 6/16, M7): an in-root read whose target is a credential location is refused for the PATH, so it
      // gets its own typed code (checked only when the target is inside the root: an outside-root credential read keeps the scope code, QP4-1).
      credentialTarget = !outsideRoot && qp4OperandIsCredentialTarget(rejected, root);
      if (!outsideRoot && !credentialTarget && isMissingSingleReadTarget(rejected, root)) {
        const missingOperand = missingSingleReadTargetOperand(rejected) ?? "";
        // G20-67: an existence probe whose only fault is the missing in-root operand is admitted; it reads nothing and the shell reports the
        // missing file. A canon pointer the plugin ships keeps the refusal, which names the plugin copy (C20 w252, G20-9).
        if (missingReadOperandIsOnlyFault(rejected, root) && pluginCopyOfMissingProjectPath(missingOperand, root) === null) {
          return withLifts(lifts, verdict(0));
        }
        return withLifts(lifts, verdict(2, missingProjectTargetDenialText(missingOperand, root)));
      }
    } catch { outsideRoot = false; credentialTarget = false; }
    if (credentialTarget) {
      // C28 (PO decision 2026-11-11, replaces the K96 override route): a read never gets a signature, so a credential target offers NO human
      // override at all, not even a planned one; the typed refusal states the copy repair and that none is offered. No override request is seeded.
      return withLifts(lifts, blocked(READ_CREDENTIAL_TARGET_CODE, null, [], ""));
    } else {
      // Name the one flag the grammar objects to when a single flag is the whole reason (null otherwise; nothing is granted).
      let flag = null;
      let glob = null;
      let globReplacement = null;
      let listing = null;
      let recursiveSearch = null;
      let externalFilter = null;
      let readDiagnosis = null; // C71 K: the tree, missing-path or pipeline-depth cause and the one admitted form of the same read
      if (!outsideRoot) {
        const readCommand = input.tool_input.command ?? input.tool_input.CommandLine;
        try { externalFilter = filterRefusedOnExternalDirectory(readCommand, root); } catch { externalFilter = null; }
        // F9: a rejected rg glob value is named first, with the forms that are admitted (the value, not the -g flag, is the fault).
        try { glob = firstUnadmittedGlobValue(readCommand, root); } catch { glob = null; }
        if (glob !== null) { try { globReplacement = literalGlobReplacementHint(readCommand, glob, root); } catch { globReplacement = null; } }
        if (glob === null) {
          try { flag = firstUnadmittedFlag(readCommand, root); } catch { flag = null; }
          // C22B: a recursive grep that the tree screen refuses has no single faulty flag; name one spelling of the same search the grammar admits.
          if (flag === null) { try { recursiveSearch = recursiveGrepHint(readCommand, root); } catch { recursiveSearch = null; } }
          if (flag === null && recursiveSearch === null && externalFilter === null) { try { readDiagnosis = refusedReadDiagnosis(readCommand, root, sessionRoots); } catch { readDiagnosis = null; } }
          // Q2: a rejected `ls` flag on a protected directory says which listing spellings are admitted.
          if (flag !== null) {
            try { listing = clusterSpellingHint(readCommand, flag, root) ?? lsListingHint(readCommand, flag, root) ?? repeatedFlagHint(readCommand, flag, root); } catch { listing = null; }
          }
        }
      }
      const spelling = flag === null ? null : (flagSpellingHint(flag) ?? listing);
      const rejected = outsideRoot && RUNNER_TRANSCRIPT_PATH.test(String(input.tool_input.command ?? input.tool_input.CommandLine)) ? RUNNER_TRANSCRIPT_HINT
        : glob !== null ? `the glob value "${glob}" (${GLOB_FORM_HINT}${globReplacement === null ? "" : `; admitted equivalent here: \`${globReplacement}\``})`
        : externalFilter !== null ? `the filter "${externalFilter}" (${EXTERNAL_DIRECTORY_FILTER_HINT})`
        : flag === null ? (recursiveSearch === null ? (readDiagnosis?.cause ?? null) : `the tree this recursive search reads (an admitted spelling of the same search: \`${recursiveSearch}\`)`)
          : `the flag "${flag}"${spelling === null ? "" : ` (${spelling})`}`;
      const readCode = outsideRoot ? READ_SCOPE_DENIAL_CODE : READ_COMMAND_UNSUPPORTED_CODE;
      // Candidate 28c (context baseline): only the read-spelling code trims; the read-scope code keeps its own full remedy.
      const firstRead = readCode === READ_COMMAND_UNSUPPORTED_CODE ? isFirstDenialThisScope(input, root, readCode, dependencies) : true;
      const readRemediation = readCode === READ_COMMAND_UNSUPPORTED_CODE && !isNodeInlineCommand(command, root) ? grammarRemediation(command) : null;
      const readRefusal = blocked(readCode, null, readDiagnosis?.actions ?? [], "", rejected, readRemediation, null, false, firstRead, null, outsideCause);
      // C75 E1 T-PY: `node -e` / `--eval` / `-p` with the flag first keeps this code and now also names the admitted route.
      return withLifts(lifts, isNodeInlineCommand(command, root) ? withInlineRoute(readRefusal) : readRefusal);
    }
  }
  if (toolName === "Bash" && isNarrowRepositoryRecoveryCommand((input.tool_input.command ?? input.tool_input.CommandLine), root)) {
    return withLifts(lifts, verdict(0));
  }
  // A consumed grammar capability clears ONLY the shell-grammar objection captured in
  // `grammarLift` below -- the LAUNCH_SCRIPT and readiness checks in
  // evaluateAfterGrammarAdmission() stay outside HGO's authority (ADR-0059 Decision 5) and
  // are always evaluated next, whether or not a capability was just consumed here; a lifted
  // command is admitted only if that tail also admits it. consumeHumanGuardOverride()
  // (lib/human-guard-override.mjs, read-only to this dispatch) already marks the capability
  // irreversibly "consumed" on disk, with its own audit entry, the moment it matched, before
  // grammarOverrideRoute() even returns here -- there is no "un-consume" available to this
  // file. A capability spent on a command later refused downstream stays spent; its
  // consumption is surfaced in the denial below rather than left to vanish silently.
  if (toolName === "Bash") {
    const parsed = parseGuardCommand((input.tool_input.command ?? input.tool_input.CommandLine), root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
    if (parsed.parseStatus !== "accepted") {
      // NVA-B-DENIALCODE-1 (backlog: 2026-09-06-suppressed-and-chained-outside-root-reads-
      // land-on-the-wrong-denial-code.md): the shared tokenizer denies a top-level `&&`
      // outright (guard-command-grammar.mjs's CONTROL set), so an `&&`-chained outside-root
      // read never reaches an "accepted" parse and would otherwise always print the generic
      // GUARD-PARSE-UNSUPPORTED code -- true of the SHAPE, false of the REASON when every
      // segment would already be admitted by isBoundedReadOnlyAndChain() except that one
      // segment's own read target resolves outside the project root.
      // isOutsideRootReadOnlyAndChain() answers exactly that question on the raw command
      // string (the only representation an `&&`-chain has here -- `parsed` itself carries no
      // segments/operators/redirects to classify for a denied parse) and returns false for
      // every other denied-parse shape (`;`-joined, an unbalanced quote, a raw control
      // character, or an `&&`-chain that fails for an unrelated reason), leaving this branch's
      // pre-existing behavior for all of those untouched.
      const andChainReadScope = isOutsideRootReadOnlyAndChain(
        (input.tool_input.command ?? input.tool_input.CommandLine), root,
      );
      const code = andChainReadScope ? READ_SCOPE_DENIAL_CODE : "GUARD-PARSE-UNSUPPORTED";
      const reason = andChainReadScope
        ? `${code}: ${READ_SCOPE_DENIAL_GUIDANCE}`
        : `${code}: ${GRAMMAR_DENIAL_GUIDANCE[code]}`;
      // C28-GUARD-LANES (AC-108): retryActions are non-empty only when EVERY `;`/newline-separated part is itself an admitted read-only command (all or nothing,
      // retryActionsForDeniedCommand), so the refusal is about composing reads: the typed actions are the admitted form and no signature is offered for it.
      const rawCommand = input.tool_input.command ?? input.tool_input.CommandLine;
      const retryActions = retryActionsForDeniedCommand(rawCommand, root, sessionRoots);
      const readerOnlyChain = retryActions.length === 0 && !andChainReadScope
        && (isReaderOnlyRejectedChain(rawCommand, root) || isSingleUnparseableReadOnlyCommand(rawCommand));
      const route = (retryActions.length > 0 || readerOnlyChain) && !andChainReadScope
        ? humanOverrideRoute(code, reason, "command", root, toolName, input.tool_input, dependencies, { offer: false })
        : overrideRouteUnlessRead(
          code, reason, root, toolName, input.tool_input, dependencies,
        );
      if (!route.admitted) {
        // NVA-B-DENIALTRIM: consulted (and marked seen) ONLY on an actual denial, never on
        // an admitted/lifted command -- computed here, inside this branch, not earlier.
        // C31c: the grammar listing trims on the shared class (`listing`), the human-override text on whether it has been printed in this scope yet (`own`).
        const first = denialFirstOccurrences(input, root, code, dependencies, { overrideOffered: route.overrideGuidance !== "" });
        return withLifts(lifts, blocked(
          code,
          null,
          retryActions,
          first.own ? route.overrideGuidance : (route.repeatOverrideGuidance || route.overrideGuidance),
          rejectedGrammarElement(code, (input.tool_input.command ?? input.tool_input.CommandLine), parsed, root),
          // P2-2: when no typed action could be built, a `;`/newline list still gets a per-part verdict as message text.
          grammarRemediation((input.tool_input.command ?? input.tool_input.CommandLine))
            ?? (retryActions.length === 0 && !andChainReadScope
              ? separatedPartsRemediation((input.tool_input.command ?? input.tool_input.CommandLine), root, sessionRoots)
              : null),
          null,
          false,
          first.listing,
        ));
      }
      lifts.push(route.admitted);
    } else if (parsed.operators.length > 0 || parsed.redirects.length > 0) {
      // NVA-BL-76 (restored by NVA-B-READCONTAIN-1): the read-scope refusal is decided
      // FIRST, because for this one shape the operator/redirect codes state a reason that is
      // demonstrably not the reason.
      // NVA-B-DENIALCODE-1: isOutsideRootSingleCommandRead() is unioned in here too -- a
      // single, un-piped command carrying its one admitted trailing `2>/dev/null` redirect
      // reaches THIS branch (redirects.length > 0), never the isOutsideRootSingleCommandRead()
      // branch below (which requires redirects.length === 0), so without this union that
      // shape's own read-scope classifier would never run at all. No overlap risk with the
      // piped sibling: isOutsideRootSingleCommandRead() returns false unconditionally whenever
      // parsed.segments.length !== 1, which every command reaching this branch via operators
      // (a `|`-joined pipeline) always is.
      const readScope = isOutsideRootBoundedDiagnosticRead(parsed, root)
        || isOutsideRootSingleCommandRead(parsed, root);
      // C71 K: a pipeline of readers refused for its TREE operand, a missing path or a third stage is not refused for its `|`; it names that cause and carries the admitted form in retryActions.
      if (!readScope) {
        let readDiagnosis = null;
        try { readDiagnosis = refusedReadDiagnosis((input.tool_input.command ?? input.tool_input.CommandLine), root, sessionRoots); } catch { readDiagnosis = null; }
        if (readDiagnosis !== null) {
          const firstRead = isFirstDenialThisScope(input, root, READ_COMMAND_UNSUPPORTED_CODE, dependencies);
          return withLifts(lifts, blocked(READ_COMMAND_UNSUPPORTED_CODE, null, readDiagnosis.actions, "", readDiagnosis.cause, null, null, false, firstRead));
        }
      }
      // CGF-10 (PO tile 2026-11-09): a pipeline of readers that is not an admitted shape is a spelling question, so no signed override is offered.
      if (!readScope && isReaderOnlyPipeline(parsed, root)) {
        const firstRead = isFirstDenialThisScope(input, root, READ_COMMAND_UNSUPPORTED_CODE, dependencies);
        const seg0 = parsed.segments[0];
        const seg0Command = [seg0.executable, ...seg0.argv].map((w) => (/^[A-Za-z0-9_@%+=:,./-]+$/u.test(w) ? w : `'${w.replaceAll("'", "'\\''")}'`)).join(" ");
        const seg0Actions = isReadOnlyDiagnosticCommand(seg0Command, root, sessionRoots)
          ? [{ executable: seg0.executable, argv: [...seg0.argv], mutation: false, requiresConfirmation: false, executionBoundary: "separate-tool-call", expected: { exitCodes: [0, 1] } }]
          : [];
        return withLifts(lifts, blocked(READ_COMMAND_UNSUPPORTED_CODE, null, seg0Actions, "", rejectedGrammarElement("GUARD-OPERATOR-UNAPPROVED", (input.tool_input.command ?? input.tool_input.CommandLine), parsed), null, null, false, firstRead));
      }
      const code = readScope
        ? READ_SCOPE_DENIAL_CODE
        : parsed.redirects.length > 0 ? "GUARD-REDIRECT-UNAPPROVED" : "GUARD-OPERATOR-UNAPPROVED";
      const reason = readScope
        ? `${code}: ${READ_SCOPE_DENIAL_GUIDANCE}`
        : `${code}: ${GRAMMAR_DENIAL_GUIDANCE[code]}`;
      const route = overrideRouteUnlessRead(
        code, reason, root, toolName, input.tool_input, dependencies,
      );
      if (!route.admitted) {
        // Intentional `[]`, not the GUARD-PARSE-UNSUPPORTED omission (backlog:
        // grammar-refusal-does-not-say-which-part-failed): every command reaching this
        // branch is `parsed.parseStatus === "accepted"` with an operator or redirect
        // present, so it contains at least one of `|&<>()` -- and
        // retryActionsForDeniedCommand() returns [] unconditionally on the first such
        // character it scans (its per-part policy only ever recovers `;`/newline-joined
        // segments). Measured empirically across `&&`, `|`, `>`, `2>&1`, `| tee`: [] in
        // every case. Calling it here would be dead code, not a fix.
        const first = denialFirstOccurrences(input, root, code, dependencies, { overrideOffered: route.overrideGuidance !== "" });
        return withLifts(lifts, blocked(
          code, null, [], first.own ? route.overrideGuidance : (route.repeatOverrideGuidance || route.overrideGuidance), rejectedGrammarElement(code, (input.tool_input.command ?? input.tool_input.CommandLine), parsed),
          grammarRemediation((input.tool_input.command ?? input.tool_input.CommandLine)), null, false, first.listing, null, readScope ? outsideReadTargetCause(parsed, root) : null,
        ));
      }
      lifts.push(route.admitted);
    } else if (isOutsideRootSingleCommandRead(parsed, root)) {
      // pipeline.read-scope-single-command-root-check (restored by NVA-B-READCONTAIN-1): the
      // single-command sibling of the NVA-BL-76 branch just above -- a single, un-piped read
      // whose target resolves outside the project root is refused under the identical code
      // the piped shape already uses. An in-root single read still short-circuits at the
      // isReadOnlyDiagnosticCommand() fast path above and never reaches this branch.
      const code = READ_SCOPE_DENIAL_CODE;
      const reason = `${code}: ${READ_SCOPE_DENIAL_GUIDANCE}`;
      const route = overrideRouteUnlessRead(code, reason, root, toolName, input.tool_input, dependencies);
      if (!route.admitted) {
        const firstOccurrence = isFirstDenialThisScope(input, root, code, dependencies);
        return withLifts(lifts, blocked(code, null, [], route.overrideGuidance, null, null, null, false, firstOccurrence, null, outsideReadTargetCause(parsed, root)));
      }
      lifts.push(route.admitted);
    } else {
      // C72 W2-G1 (C53): PowerShell syntax reaches this lane whenever a runner's shell tool is mapped to `Bash` (Antigravity, Codex, Claude on Windows). A single cmdlet read
      // whose path resolves outside the project root is the same read-scope refusal as its POSIX form; one inside the scope keeps the verdict it had.
      const cmdletRead = powerShellCmdletReadRefusal((input.tool_input.command ?? input.tool_input.CommandLine), root, sessionRoots);
      if (cmdletRead !== null) return withLifts(lifts, cmdletRead);
    }
  }
  const result = evaluateAfterGrammarAdmission(input, root, toolName, consistent);
  if (toolName === "Bash" && result.exitCode === 0) {
    const inline = inlineProgramInCommand(input.tool_input.command ?? input.tool_input.CommandLine, root);
    if (inline !== null) return withLifts(lifts, inlineProgramDenial(inline));
  }
  return withLifts(lifts, withLifecycleReturnedActionTelemetry(result, input, root, toolName, consistent));
}
