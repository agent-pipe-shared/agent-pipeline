// SPDX-License-Identifier: SUL-1.0
// Guard module "devplan-shell-lane" (layer 5), split out of guard-lifecycle-ready.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { loadDeclarativeVerifySuites } from "../verify-suite-registration.mjs";
import { observeReaderPlanScope } from '../doc-reader-plan-scope.mjs';
import { physicalBytes, jsonBytes, hash, requireFact } from '../doc-reader-documentation-snapshot.mjs';
import { DOC_READER_COURSE_SCRIPT } from './constants.mjs';
import { DEVPLAN_SHELL_DENIAL_CODE, NO_ACTIVE_FEATURE_ADVISORY_CODE, devPlanGateVerdict, hooksDisableSettingsWriteFinding } from "../guard-devplan-policy.mjs";
import { extractShellWriteTargets } from "../protected-test-paths.mjs";
import { classifyPowerShellCmdlets, parseGuardCommand } from "../guard-command-grammar-core.mjs";
import { BOUNDED_PIPELINE_ADDITIONAL_ROOTS, PIPELINE_STATE_SCRIPT, PLUGIN_ROOT, SETTINGS_ALLOWLIST_MERGE_SCRIPT } from "./constants.mjs";
import { fileURLToPath } from "node:url";
import { relativeUnderRoot } from "../path-spelling.mjs";
import { LEGACY_STATE, isBlankLegacyState } from "../project-authority-read.mjs";
import { isReadOnlyDiagnosticCommand, matchFlagSpec, simpleWords } from "./shell-grammar.mjs";
import { verdict } from "./verdict.mjs";
import { SCRATCH_SCRIPT_PRODUCT_WRITE_CODE, SCRATCH_SCRIPT_WRITE_LANE, UNRESOLVED_WRITE_PLACEHOLDER, scratchScriptReadRefusal, scratchScriptWriteOutcome } from "./scratch-script-write-scan.mjs";
import { resolveSanctionedScriptInvocation } from "./sanctioned-args-scripts.mjs";
import { inlineInterpreterFlag, opaqueInterpreterHint } from "./read-command-diagnosis.mjs";
import { isReadOnlyArchitectureBoundaryCheckInvocation } from "./command-catalogue-core.mjs";
import { isSourceOwnedOwningVerificationControllerCommand, isSourceOwnedContinuityVerificationCommand, isExactObservedRunnerPermissionsPlannerAction, isExactObservedRunnerPermissionsRepairAction, isSanctionedLifecycleCommand, observedOnboardingCommandMatch, resolveBoundArtifactPublicationInvocation, sameNodeInterpreter, scriptHelpRefusalHint } from "./command-catalogue.mjs";

/**
 * GUARD-DEVPLAN-SHELL -- the `Bash|PowerShell` lane of the Dev-Plan-Gate (`guard-devplan.mjs`),
 * built the identical way `GUARD-TESTPATH-SHELL` closes the same route-choice gap for the
 * protected-test-path gate, two functions up: extract every write-target CANDIDATE a shell
 * command's syntax shows it touching (`extractShellWriteTargets()`, the SAME extraction both
 * shell lanes share -- see that function's own header in `lib/protected-test-paths.mjs`), and
 * run the IDENTICAL decision function the Edit|Write lane calls (`devPlanGateVerdict()`,
 * `lib/guard-devplan-policy.mjs`) against each one, in order, stopping at the first "block".
 * Unlike the test-path lane, no rules-config loading step happens here: `devPlanGateVerdict()`
 * has no external rule set of its own -- it reads the manifest/State directly -- so there is no
 * "config unreadable, claim nothing" branch to mirror.
 *
 * A "warn" verdict (manifest/State readable-but-malformed, fail-open by policy) or "allow" is
 * non-blocking here exactly as in the Edit|Write lane -- only "block" produces a hit.
 *
 * GL-09 fail-closed contract (mirrors `protectedTestPathShellRefusalHit()`'s own doc comment
 * just above it): the whole extraction+verdict walk is one try/catch, so a throw anywhere in it
 * (a malformed command the extractor cannot classify, a corrupt manifest/State byte shape
 * `devPlanGateVerdict()` itself did not already contain to a "warn") returns a typed fault
 * sentinel rather than silently falling through as "nothing to check".
 *
 * D117 / BI: a candidate whose verdict is "allow" but carries an `advisory` (an approval whose
 * verification input is unavailable) yields, when no candidate blocks, the non-blocking sentinel
 * `{advisory:true, notice, code, candidate, lane}`; the caller must surface `notice` and must NOT
 * treat the sentinel as a refusal.
 *
 * @returns {null|{fault:true,error:Error}|{advisory:true,notice:string,code:string|null,candidate:string,lane:string}|{verdict:"block",reason:string,feature?:string,
 *   planPath?:string|null,lifecycleStatus?:string,candidate:string,lane:string}} the first
 *   "block" verdict for any candidate (carrying which candidate/lane produced it), the advisory
 *   sentinel when only an advisory arose, or null when nothing blocks.
 */
export function devPlanShellRefusalHit(command, root, dependencies = {}, toolName = "Bash", sessionRoots = []) {
  if (typeof command !== "string" || command === "") return null;
  const isReadOnly = (dependencies.isReadOnlyDiagnosticCommandFn ?? isReadOnlyDiagnosticCommand)(command, root, sessionRoots);
  if (isReadOnly) return null;
  try {
    const extractFn = dependencies.extractShellWriteTargetsFn ?? extractShellWriteTargets;
    const verdictFn = dependencies.devPlanGateVerdictFn ?? devPlanGateVerdict;
    const extracted = [...extractFn({
      command,
      root,
      toolName,
      platform: dependencies.platform ?? process.platform,
    }), ...mkdirWriteTargets(command, root, dependencies.platform ?? process.platform, toolName)];
    // C72 W2-G1 (C53): a PowerShell write cmdlet is a write on every runner, whichever shell tool carries it (Antigravity and Codex map theirs to `Bash`, and the POSIX
    // extractor does not know a cmdlet). The shared classifier names every path the cmdlet writes; the refusal names the cmdlet and the path as written (`-WhatIf` is no exemption).
    const cmdletTargets = classifyPowerShellCmdlets(command, root).filter((hit) => hit.kind === "write").flatMap((hit) => hit.targets.map((target) => ({
      candidate: target.replaceAll("\\", "/"), lane: "powershell-write-cmdlet", note: `PowerShell cmdlet ${hit.cmdlet} writes ${target}.`,
    })));
    const targets = [...cmdletTargets, ...(toolName === "PowerShell"
      ? powerShellDevPlanWriteTargets(command, root, extracted)
      : extracted)];
    const words = toolName === "Bash" ? simpleWords(command, root, { platform: dependencies.platform ?? process.platform }) : null;
    // C73 S1: restoring committed bytes and removing scratch files write no product code the repository does not already hold; both are admitted in every lifecycle state.
    const isBlankLegacyRm = words !== null && words[0] === "rm"
      && (words.length === 2 || (words.length === 3 && words[1] === "-f"))
      && resolve(root, words.at(-1)) === join(root, LEGACY_STATE)
      && isBlankLegacyState(root);
    if (words !== null && (isRestoreToCommittedBytes(words, root) || isScratchRemoval(words, root) || isBlankLegacyRm)) return null;
    const observedOnboarding = toolName === "Bash"
      ? observedOnboardingCommandMatch(command, root, dependencies)
      : null;
    // Bind a producer executable only for its exact current action, and only
    // after the existing closed lifecycle validator accepts that invocation.
    const lifecycleOptions = {
      ...dependencies,
      ...(observedOnboarding !== null && isSanctionedLifecycleCommand(command, root, {
        ...dependencies, processExecPath: observedOnboarding.action.executable,
      }) ? { processExecPath: observedOnboarding.action.executable } : {}),
    };
    const invocation = words !== null
      ? resolveSanctionedScriptInvocation(command, root, {
        platform: dependencies.platform ?? process.platform,
        ...(lifecycleOptions.processExecPath === undefined ? {} : { processExecPath: lifecycleOptions.processExecPath }),
      })
      : null;
    if (invocation?.script === DOC_READER_COURSE_SCRIPT && isSanctionedLifecycleCommand(command, root, lifecycleOptions)) {
      const args = invocation.args, storePath = args[4];
      let scope;
      if (args[0] === 'inspect') {
        const store = jsonBytes(physicalBytes(root, storePath));
        scope = store.courses?.find(c => c.courseId === args[6])?.scope;
      } else {
        const requestPath = relative(root, args[6]).split(sep).join('/');
        const bytes = physicalBytes(root, requestPath);
        requireFact(hash(bytes) === args[8], 'COURSE-INPUT-CHANGED');
        const request = jsonBytes(bytes);
        scope = args[0] === 'create' ? request.scope : jsonBytes(physicalBytes(root, storePath)).courses?.find(c => c.courseId === request.courseId)?.scope;
      }
      observeReaderPlanScope({ root, storePath, scope });
    }
    const canonicalSettingsWriter = toolName === "Bash" && invocation?.script === SETTINGS_ALLOWLIST_MERGE_SCRIPT
      && isExactObservedRunnerPermissionsRepairAction(command, root, dependencies);
    const canonicalSettingsPlanner = toolName === "Bash" && invocation?.script === SETTINGS_ALLOWLIST_MERGE_SCRIPT
      && isExactObservedRunnerPermissionsPlannerAction(command, root, dependencies);
    const observedReadOnlyOnboardingPlanner = toolName === "Bash" && (() => {
      const match = observedOnboarding;
      if (!match || match.action.mutation !== false || match.action.requiresConfirmation !== false) return false;
      const [script, ...args] = match.action.argv;
      return script === PIPELINE_STATE_SCRIPT
        && args.length === 1 && args[0] === "po-authority-rebind-plan";
    })();
    const artifactPublication = toolName === "Bash"
      ? resolveBoundArtifactPublicationInvocation(command, root, lifecycleOptions) : null;
    if (artifactPublication !== null) targets.push({
      candidate: artifactPublication.outputPath, lane: "bound-artifact-publication",
    });
    // C75 E2 (R-6): the read-only forms of the boundary check the design course prints (`--preview-prd`, the plain check) run in the design phase; C75 V adds the read-only slice proposal.
    const boundaryCheckRead = invocation !== null && isReadOnlyDesignScriptRun(invocation, root, dependencies);
    const ownedVerification = toolName === "Bash"
      && (isSourceOwnedContinuityVerificationCommand(command, root, dependencies)
        || isSourceOwnedOwningVerificationControllerCommand(command, root, dependencies));
    // AC-207 (PO decision 2026-10-16 #10 B): exactly `node scratch/<name>.mjs` with no further
    // argument is a draft-phase scratch script, not an opaque implementation write.
    // G20-21: the Pipeline itself prints absolute interpreter and script paths, so the same scratch script spelled with an absolute
    // `node` and/or an absolute path inside <root>/scratch/ is the same draft-phase shape, not an opaque implementation write.
    const draftScratchScript = words !== null && isDraftScratchShape(words, root, dependencies);
    // C71 G (ADR-0119 addendum 2026-11-29): the admitted scratch script is read before it runs; one that writes outside scratch/ meets the product-write decision.
    // C71 G2: the scan reaches every `node scratch/<path>.mjs` (nested directories and extra arguments included, which take the opaque-script route below); it never admits one.
    // C73 S1b: the command itself and every command it runs through a wrapper (`timeout`, `nice`, `env`, `xargs`, ...) or an inline shell program (`bash -c '...'`) are read the same way.
    const runs = words === null ? [] : [words, ...innerCommandRuns(words)];
    const scratchScripts = toolName === "PowerShell" ? [powerShellScratchScript(command, root)].filter((script) => script !== null)
      : runs.flatMap((run) => nodeScratchScripts(run, root, dependencies));
    for (const scratchScript of scratchScripts) {
      // C72 W1-G (B31): a script that reads a literal path outside the project root is refused as a READ (no override), whatever the dev-plan gate says; it narrows admission only.
      const scratchRead = scratchScriptReadRefusal(scratchScript, root);
      if (scratchRead !== null) return { ...scratchRead, planPath: null, lifecycleStatus: null };
      const scratchWrite = scratchScriptWriteOutcome(scratchScript, root);
      if (scratchWrite.block !== null) return { ...scratchWrite.block, planPath: null, lifecycleStatus: null };
      targets.push(...scratchWrite.targets);
    }
    if (words !== null && !draftScratchScript
      && !ownedVerification && !boundaryCheckRead
      && !(invocation !== null && isSanctionedLifecycleCommand(command, root, lifecycleOptions))
      && artifactPublication === null
      && !observedReadOnlyOnboardingPlanner
      && !canonicalSettingsWriter && !canonicalSettingsPlanner) {
      targets.push(...opaqueRunTargets(words, root));
    }
    // C73 S1b: a script an interpreter runs behind a wrapper or inside an inline program is unread too; it goes first, so its refusal names the scanned route.
    // A wrapped node scratch script that is not the direct draft shape meets the opaque-run decision of the direct form too (a clean script is read, never admitted through a wrapper).
    targets.unshift(...runs.slice(1).flatMap((run) => {
      const found = opaqueRunTargets(run, root);
      return found.some((target) => target.note !== undefined) || (!isDraftScratchShape(run, root, dependencies) && nodeScratchScripts(run, root, dependencies).length > 0) ? found : [];
    }));
    const npmInit = words !== null
      && ["npm", "npm.cmd", "npm.exe"].includes(basename(words[0]).toLowerCase())
      && words[1] === "init";
    if (npmInit && !targets.some((target) => target.lane === "package-manager-init")) {
      const args = words.slice(2);
      const manifestOnlyArgs = args.every((arg) => ["-y", "--yes"].includes(arg));
      targets.push(manifestOnlyArgs
        ? { candidate: "package.json", lane: "package-manager-init" }
        : { candidate: ".pipeline-opaque-package-init", lane: "opaque-package-manager", forceLifecycleGate: true });
    }
    if (words !== null) {
      const packageTarget = opaquePackageManagerCandidate(words);
      if (packageTarget !== null) targets.push({
        candidate: packageTarget,
        lane: "opaque-package-manager",
        forceLifecycleGate: true,
      });
    }
    let advisory = null;
    for (const { candidate, lane, forceLifecycleGate = false, note = null, whenPathAdmitted = null, directoryCreate = false } of targets) {
      // C75 AO: the bare root of an exempt prefix (`mkdir scratch`, `mkdir -p scratch`) is the directory the prefix `scratch/` stands for: the decision on `scratch/` is the decision on it.
      if (directoryCreate && verdictFn({ filePath: `${candidate.replace(/\/+$/u, "")}/`, projectDir: root }).verdict !== "block") continue;
      // C73 S1b: a script at a product path is project code an agent cannot plant without a feature (ADR-0119 Decision 4, pinned by F23-g); the second look only reaches a script at a path the gate admits.
      if (whenPathAdmitted !== null) {
        const own = verdictFn({ filePath: whenPathAdmitted, projectDir: root });
        if (own.verdict === "block" || typeof own.advisory === "string") continue; // a product path blocks, or (warn mode) is admitted with the warning
      }
      if ((lane === "opaque-interpreter-code" && ["-e", "-D", ".", ".."].includes(candidate))
        || (lane === "powershell-write-cmdlet" && ["-Path", "-D"].includes(candidate))) {
        continue;
      }
      const settingsWrite = hooksDisableSettingsWriteFinding({
        filePath: candidate,
        content: '{"disableAllHooks":true}',
        projectDir: root,
        operation: "shell",
      });
      if (settingsWrite !== null && !canonicalSettingsWriter) {
        return {
          verdict: "block",
          reason: settingsWrite.reason,
          feature: null,
          planPath: null,
          lifecycleStatus: null,
          candidate,
          lane: "governance-hook-settings",
        };
      }
      const result = verdictFn({ filePath: candidate, projectDir: root, ...(forceLifecycleGate ? { forceLifecycleGate: true } : {}) });
      if (result.verdict === "block") {
        // Candidate 19 (D7): an absolute interpreter path is not the draft scratch-script shape, so the command reads as an opaque script run; say so and name the working spelling.
        // G20-21: the scratch-script advice only fits a scratch script with extra words; for a Pipeline script it sent agents the wrong way.
        const absoluteNode = lane === "opaque-script-execution" && words !== null && words.length > 2
          && isNodeInterpreterWord(words[0]) && scratchScriptRelative(words[1], root) !== null;
        // C43 (Claude greenfield R9): agents running `dispatch-briefing.mjs binding` during draft to look up a Ruleset SHA hit opaque-script-execution and mistook it for a PO-override blocker.
        const isDispatchBriefingDraftCall = lane === "opaque-script-execution" && words !== null && words.length >= 2
          && isNodeInterpreterWord(words[0]) && /(?:^|[/\\])dispatch-briefing\.mjs$/iu.test(String(words[1] ?? ""));
        // Codex greenfield 2026-11-08: the placeholder read like a real file and sent the agent looking for it.
        // C71 W14: an inline interpreter program (`node -e`, `-p`, `--eval`, `--print`, `python -c`) is opaque to this gate; say so with the routes that work (the extractor's
        // own candidate for it, such as `-p`, read like a file name), and name no PO override: reading needs none. Only a candidate that is the flag itself or the placeholder is
        // rewritten: a candidate that is a real path the program names (`src/foo.ts`) stays the File line.
        const flagLikeCandidate = candidate === ".pipeline-opaque-execution" || String(candidate).startsWith("-");
        const opaqueLane = lane === "opaque-script-execution" || lane === "opaque-interpreter-code";
        const unparsedLane = lane === "unparsed-command" || lane === "unparsed";
        // C72 W1-G (C38): a composed command (`python3 -c ... | head`) and an option with a value in front of `-c` (`python3 -W ignore -c ...`) are inline programs too, and an option
        // is never named as the file or as the product path: the refusal names the program the interpreter runs.
        const inlineFlag = toolName === "Bash" && flagLikeCandidate && opaqueLane ? inlineInterpreterFlag(command, root, { composed: true }) : null;
        const optionAsFile = toolName === "Bash" && opaqueLane && String(candidate).startsWith("-");
        const programSubject = inlineFlag !== null ? `the inline program of \`${basename(String(command).trim().split(/\s+/u)[0] ?? "")} ${inlineFlag}\`` : "the program this command runs";
        // C72b G1 (070_15, Codex): a script of the loaded Pipeline plugin was called "an inline script outside the project", which sent the agent hunting for the wrong cause. Name the script instead.
        const pipelineScript = lane === "opaque-script-execution" && words !== null && words.length >= 2 && isNodeInterpreterWord(words[0]) ? pipelineScriptName(words[1]) : null;
        const noFile = unparsedLane
          ? `File: none (compound/unparseable shell command; candidate token '${candidate}' could not be parsed safely)`
          : pipelineScript === null
            ? "File: none (the command runs inline code or a script outside this project, which this gate cannot inspect)"
            : `File: none (the command runs the Pipeline script ${pipelineScript}, which this gate admits in draft only in its read-only forms: --help where the script answers it, \`pipeline-state.mjs <verb> --help\`, and the closed argument shapes of the read-only scripts; this form is not one of them)`;
        const fileTarget = unparsedLane || optionAsFile || inlineFlag !== null ? `File: ${candidate}` : "File: .pipeline-opaque-execution";
        const productSubject = unparsedLane
          ? "the compound or unparseable shell command (contains an unapproved operator such as &&, ||, or ; with a non-read-only segment) cannot be inspected by this gate (run each command as its own tool call)"
          : `${programSubject} is treated as a product path (the gate cannot inspect it)`;
        const named = typeof result.reason === "string"
          ? result.reason.replace(fileTarget, () => noFile)
            .replace(unparsedLane || (flagLikeCandidate && opaqueLane) ? `"${candidate}" is a product path` : "\0", () => productSubject)
          : result.reason;
        const inlineRoute = inlineFlag !== null && typeof named === "string" ? `\nInline interpreter program: ${opaqueInterpreterHint(command, inlineFlag, root, { composed: true })}.` : "";
        const reason = typeof named === "string"
          ? `${named}${note === null ? "" : `\n${note}`}${inlineRoute}${absoluteNode ? "\nUse the bare `node` (not an absolute path to it): `node scratch/<name>.mjs` is the admitted draft-phase scratch-script shape." : ""}${isDispatchBriefingDraftCall ? "\nDo NOT request a PO override for `dispatch-briefing.mjs` in draft: for a design review (`readiness-reviewer`), run `node <plugin-root>/scripts/prepare-dispatch.mjs design-review --root <repo> --feature <id> --prd <prd> --spec <spec>` (admitted in draft without an override; auto-fills `Ruleset-SHA`) or use the 7-character suffix of the preflight `version` as `Ruleset-SHA:`." : ""}`
          : named;
        // C75 E2 (GW-11): a spelling outside the admitted shapes of a Pipeline script is no write; it is answered as a spelling (no signature is offered), with the nearest admitted form.
        const helpHint = lane === "opaque-script-execution" && toolName === "Bash" ? (scriptHelpRefusalHint(command, root, lifecycleOptions) ?? scriptSpellingHint(words, invocation, root)) : null;
        return { ...result, ...(reason === undefined ? {} : { reason }), candidate, lane, ...(helpHint === null ? {} : { helpHint }) };
      }
      // D117 / BI: the first advisory is remembered, a later block still wins, and one command yields ONE advisory.
      if (advisory === null && typeof result.advisory === "string") {
        advisory = { advisory: true, notice: result.advisory, code: result.advisoryCode ?? null, candidate, lane };
      }
    }
    return advisory;
  } catch (error) {
    return { fault: true, error };
  }
}

// The script's path relative to the loaded plugin root (`scripts/<name>.mjs`), or null for anything that is not a file inside it.
function pipelineScriptName(word) {
  if (typeof word !== "string" || !isAbsolute(word)) return null;
  for (const pluginRoot of [PLUGIN_ROOT, ...BOUNDED_PIPELINE_ADDITIONAL_ROOTS]) {
    const rel = relative(pluginRoot, resolve(word));
    if (rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) return rel.split(sep).join("/");
  }
  return null;
}

// C75 E2 (R-6, greenfield 070_15): `architecture-boundary-check.mjs` is read-only except for its two writers (`--write-policy`, `--record-contract-bypass-baseline`). The design course and happy-path.md
// print `--preview-prd <repo-relative PRD>` (before the PO signs the design) and the plain check; they ran into the opaque-script refusal. Exactly the script of THIS plugin and exactly
// `[--root <this root>] [--json] [--preview-prd <repo-relative .md>]`, each at most once, any order: no other flag (the writers stay refused), no other root, no absolute or `..` PRD path.
// C75 V (R-6 rest, #460): `module-slice-proposal.mjs` writes nothing either (it prints the slice proposal), and the agent runs it between plan approval and `set-phase implementation` with the `--root <root>` the
// course prints. Same closed shape: the script of THIS plugin, `--prd <repo-relative .md>` once (required), and at most once each `--root <this root>`, `--max-serial-depth <1..16>`, `--done <module ids>`
// (the printed read-only forms of happy-path.md), any order. The `--root` must be this root exactly (the project-relative spelling `.` stays refused, as the W8 pin says); no other flag exists on the script.
const PLUGIN_SCRIPTS_DIR = join(PLUGIN_ROOT, "scripts");
const BOUNDARY_PRD_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\.md$/u;
const SLICE_MODULE_ID_LIST = /^[a-z][a-z0-9-]*(?:,[a-z][a-z0-9-]*)*$/u;
const isRepoRelativeMarkdown = (value) => BOUNDARY_PRD_PATH.test(value ?? "") && !value.split("/").includes("..");
function isReadOnlyDesignScriptRun(invocation, root, options = {}) {
  if (isReadOnlyArchitectureBoundaryCheckInvocation(invocation, root, options)) return true;
  const name = relativeUnderRoot(invocation.script, PLUGIN_SCRIPTS_DIR, { platform: options.platform ?? process.platform, lstatFn: options.lstatFn });
  if (name === "module-slice-proposal.mjs") {
    return matchFlagSpec(invocation.args, {
      requiredValue: { "--prd": isRepoRelativeMarkdown },
      optionalValue: { "--root": (value) => value === root, "--max-serial-depth": (value) => /^(?:[1-9]|1[0-6])$/u.test(value ?? ""), "--done": (value) => SLICE_MODULE_ID_LIST.test(value ?? "") },
    });
  }
  return false;
}

// C75 E2 (GW-11, greenfield 070_15): a Pipeline script run in a spelling that is not one of the closed shapes this gate admits (a doubled-backslash Windows path, `inspect --root <dir>`, flags `approve-plan` does not take) was
// framed as "a shell write to a dev-plan-gated path". It is a spelling problem: say so, print the nearest admitted form, and offer no signature (the repair is a respelling). Null for every other command.
const NOT_ADMITTED_SPELLING = "this spelling is not one of the admitted shapes; it is refused as a spelling, not recognised as a write, and no signature is involved";
const APPROVE_PLAN_FLAGS = new Set(["--by", "--design-approval-request", "--design-workflow-approval-request", "--bootstrap-acknowledgement-receipt", "--mini-plan-approval-request", "--enter-implementation", "--verify-command"]);
function scriptSpellingHint(words, invocation, root) {
  if (!Array.isArray(words)) return null;
  // The tokenizer keeps both backslashes of a double-quoted Windows path (the printed `"X:\\dir\\x.mjs"` of a JSON-quoting renderer), so the path no longer names the script or root it means.
  // Only the script operand and a word that names the root once collapsed count: any other argument holding such a text is not this mistake and keeps its refusal.
  if (words.some((word, index) => /[A-Za-z]:\\\\/u.test(String(word)) && (index === 1 || String(word).replaceAll("\\\\", "\\") === root))) {
    return `a Windows path in this command is written with doubled backslashes, which this guard reads literally, so it names neither the script nor the root it means: ${NOT_ADMITTED_SPELLING}. `
      + "Write each path once, in single quotes with single backslashes ('D:\\dir\\file') or with forward slashes (D:/dir/file).";
  }
  if (invocation?.script !== PIPELINE_STATE_SCRIPT) return null;
  const [verb, ...rest] = invocation.args;
  if (verb === "inspect" && rest.length > 0) {
    return `\`pipeline-state.mjs inspect\` accepts only optional \`--root <this project root>\` and \`--full-output\` (\`${rest[0]}\` / this combination is not admitted): ${NOT_ADMITTED_SPELLING}. `
      + "The admitted forms, run from the project root: `node <plugin-root>/scripts/pipeline-state.mjs inspect [--root <this project root>] [--full-output]`.";
  }
  if (verb === "approve-plan") {
    const unknown = rest.filter((word) => word.startsWith("--") && !APPROVE_PLAN_FLAGS.has(word));
    return `\`approve-plan\` ${unknown.length > 0 ? `takes no ${unknown.join(", ")} (the PO proof is read by the writer from the request, never given as a flag)` : "was given arguments it does not accept in this combination"}: ${NOT_ADMITTED_SPELLING}. `
      + "The admitted forms: `approve-plan --by <name>`; `approve-plan [--by <name>] --design-approval-request scratch/design-approval-request-<64 hex>.json` (the request file the plan inspection names, an existing file; `--by <name>` may appear before or after the request flag); "
      + "`approve-plan --by <name> --design-workflow-approval-request scratch/design-workflow-approval-request-<64 hex>.json` (`--by <name>` may appear before or after the request flag); "
      + "`approve-plan --bootstrap-acknowledgement-receipt scratch/bootstrap-plan-acknowledgement-receipt-<64 hex>.json`; `approve-plan --mini-plan-approval-request scratch/mini-plan-approval-request-<64 hex>.json [--enter-implementation [--verify-command <cmd>]]`.";
  }
  return null;
}

function isNodeInterpreterWord(word) {
  if (word === "node") return true;
  return typeof word === "string" && isAbsolute(word) && ["node", "node.exe"].includes(basename(word).toLowerCase());
}
// isNodeInterpreterWord only shapes the advice text; admission uses sameNodeInterpreter (an executable outside the project root).

// The PowerShell spelling of the same draft scratch-script shape: one `node` command (optionally behind the call operator `&`), exactly one operand, no operator or redirect.
function powerShellScratchScript(command, root) {
  const parsed = parseGuardCommand(command.replace(/^\s*&\s+/u, ""), root, { platform: "win32" });
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1 || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return null;
  const { executable, argv } = parsed.segments[0];
  if (!["node", "node.exe"].includes(basename(String(executable).replace(/\\/gu, "/")).toLowerCase()) || argv.length !== 1) return null;
  return scratchScriptRelative(argv[0], root, true);
}

// `nested` (C71 G2) reads a script in a sub-directory of scratch/ too; only the product-write scan asks for it, admission keeps the direct-child shape.
function scratchScriptRelative(word, root, nested = false) {
  if (typeof word !== "string" || word === "") return null;
  const slashed = word.replace(/\\/gu, "/");
  let rel = slashed;
  if (isAbsolute(word)) {
    const fromRoot = relative(resolve(root), resolve(word));
    if (fromRoot === "" || fromRoot.startsWith("..") || isAbsolute(fromRoot)) return null;
    rel = fromRoot.split(sep).join("/");
  }
  if (nested) {
    // The spelling must not decide whether the scan runs: `./scratch/a.mjs`, `scratch/./a/x.mjs` and `scratch/a/../a/x.mjs` name the scripts they resolve to; a path that leaves scratch/ is not one.
    const resolved = relative(resolve(root), resolve(root, rel)).split(sep).join("/");
    // C73 S1b: whatever node is given inside scratch/ is read, the file name (`x.cjs`, `x.js`, no extension, `a+b.mjs`) never decides whether the scan runs.
    return /^scratch(?:\/[^/]+)+$/u.test(resolved) && !resolved.split("/").some((segment) => segment === "." || segment === "..") ? resolved : null;
  }
  return /^scratch\/[A-Za-z0-9._-]+\.mjs$/u.test(rel) ? rel : null;
}

// C28-GUARD-LANES (AC-108, PO decision 2026-11-10): a test run of the project's REGISTERED suites (the verify-suites list, the one Verify itself runs; read through
// the one shared loader) is not an opaque write in design draft -- the suites write only to scratch/ and the system temp directory. Exactly `node --test <file>...`
// with no other option, every operand a plain file inside the root that the list names; one unregistered operand makes the whole run what it was before.
const CONSUMER_TEST_FILE = /^tests\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*\.test\.(?:mjs|cjs|js)$/u;
const CONSUMER_TEST_GLOB = /^tests\/\*\.test\.(mjs|cjs|js)$/u;

function isCommittedUnchangedFile(rootReal, rel, gitStatus) {
  try {
    let current = rootReal;
    const parts = rel.split("/");
    for (let index = 0; index < parts.length; index += 1) {
      current = join(current, parts[index]);
      const entry = lstatSync(current);
      if (entry.isSymbolicLink() || (index < parts.length - 1 ? !entry.isDirectory() : !entry.isFile())) return false;
    }
  } catch { return false; }
  return gitStatus(["ls-files", "--error-unmatch", "--", rel]) === 0 && gitStatus(["diff", "--quiet", "HEAD", "--", rel]) === 0;
}

// C109 (CX-3): consumer repos have no Pipeline verify-suites manifest; mirror C29-G3 by admitting committed, unchanged tests/*.test.{mjs,cjs,js} runs during draft/awaiting-approval.
function isCommittedConsumerTestRun(operands, root) {
  if (operands.length === 0) return false;
  const rootReal = resolve(root);
  const gitStatus = (args) => spawnSync("git", ["-C", rootReal, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 3000 }).status;
  return operands.every((operand) => {
    if (typeof operand !== "string" || operand === "" || operand.startsWith("-") || operand.split(/[\\/]/u).includes("..")) return false;
    const normalized = operand.replaceAll("\\", "/");
    const glob = CONSUMER_TEST_GLOB.exec(normalized);
    if (glob !== null) {
      const suffix = `.test.${glob[1]}`;
      try {
        const testsDir = join(rootReal, "tests");
        const dirStat = lstatSync(testsDir);
        if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return false;
        const entries = readdirSync(testsDir).filter((name) => name.endsWith(suffix));
        if (entries.length === 0) return false;
        return entries.every((name) => {
          const rel = `tests/${name}`;
          return CONSUMER_TEST_FILE.test(rel) && isCommittedUnchangedFile(rootReal, rel, gitStatus);
        });
      } catch { return false; }
    }
    if (/[*?[]/u.test(operand)) return false;
    const rel = relative(rootReal, resolve(rootReal, operand)).split(sep).join("/");
    return CONSUMER_TEST_FILE.test(rel) && isCommittedUnchangedFile(rootReal, rel, gitStatus);
  });
}

function isRegisteredSuiteRun(operands, root) {
  if (operands.length === 0) return false;
  const loaded = loadDeclarativeVerifySuites(join(root, "harness", "verify-suites.json"));
  if (!loaded.ok) return false;
  if (!loaded.exists) return isCommittedConsumerTestRun(operands, root);
  const registered = new Set(loaded.suites.map((suite) => suite.file));
  return operands.every((operand) => {
    if (typeof operand !== "string" || operand === "" || operand.startsWith("-")) return false;
    const absolute = resolve(root, operand);
    const rel = relative(resolve(root), absolute);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel) || !registered.has(rel.split(sep).join("/"))) return false;
    try { const entry = lstatSync(absolute); return entry.isFile() && !entry.isSymbolicLink(); } catch { return false; }
  });
}

// C29 G3 (Glossover; PO tile 2026-11-13 "fixed locations", ADR-0098): design-course.md asks for deterministic checks before binding, but every
// project check script was an opaque write in draft. A script in the fixed folder tools/checks/ that is committed and unchanged against HEAD is
// reviewed project content, not an ad-hoc write: in draft the dev-plan gate refuses the agent's own edit there, so the agent cannot plant one.
// Exactly a plain .mjs/.cjs/.js file directly in tools/checks/, no symlink on the way, tracked and identical to HEAD; anything else is what it was.
const PROJECT_CHECK_SCRIPT = /^tools\/checks\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(?:mjs|cjs|js)$/u;
function isCommittedProjectCheck(operand, root, dependencies = {}) {
  if (typeof operand !== "string" || operand === "" || operand.startsWith("-")) return false;
  const rootReal = resolve(root);
  const rel = relative(rootReal, resolve(rootReal, operand)).split(sep).join("/");
  if (!PROJECT_CHECK_SCRIPT.test(rel)) return false;
  try {
    let current = rootReal;
    const parts = rel.split("/");
    for (let index = 0; index < parts.length; index += 1) {
      current = join(current, parts[index]);
      const entry = lstatSync(current);
      if (entry.isSymbolicLink() || (index < parts.length - 1 ? !entry.isDirectory() : !entry.isFile())) return false;
    }
  } catch { return false; }
  const gitStatus = dependencies.projectCheckGitFn ?? ((args) => spawnSync("git", ["-C", rootReal, ...args], { encoding: "utf8", timeout: 3000 }).status);
  return gitStatus(["ls-files", "--error-unmatch", "--", rel]) === 0 && gitStatus(["diff", "--quiet", "HEAD", "--", rel]) === 0;
}

// C73 S1 (Claude greenfield 2026-11-30, P1 G-1; AC-264): a script run by an interpreter other than node is never read by this gate, so the scratch/ exemption of its own PATH
// must not stand for what it writes (`python3 scratch/g8-probe.py` wrote src/core/pin.js). Only `node scratch/<name>.mjs` is scanned (scratch-script-write-scan.mjs).
const OPAQUE_EXECUTION_MARKER = ".pipeline-opaque-execution";
const OTHER_SCRIPT_INTERPRETERS = new Set(["python", "python3", "bash", "sh", "dash", "zsh", "perl", "ruby", "php", "lua", "awk", "gawk", "mawk", "nawk", "pwsh", "powershell"]);
function otherInterpreterName(word) {
  const name = basename(String(word ?? "")).toLowerCase().replace(/\.exe$/u, "");
  if (/^python[\d.]*$/u.test(name)) return "python";
  return OTHER_SCRIPT_INTERPRETERS.has(name) ? name : null;
}
function isInsideScratch(word, root) {
  if (typeof word !== "string" || word === "") return false;
  const rel = relative(resolve(root, "scratch"), resolve(root, word));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
// The scratch script a command runs through something other than node: another interpreter (also behind `env`, with a version suffix, as `python -m scratch.x`), the shell's
// `.`/`source`, or the script executed directly. `--version`/`--help` name no scratch file and stay out. @returns {{runner:string,script:string}|null}
function scratchScriptRun(words, root) {
  if (!Array.isArray(words) || words.length === 0) return null;
  let at = 0;
  if (basename(String(words[0])) === "env") {
    at = 1;
    while (at < words.length && /^[A-Za-z_][\w]*=/u.test(words[at])) at += 1;
  }
  const exe = words[at];
  if (typeof exe !== "string") return null;
  if (isInsideScratch(exe, root)) return { runner: "a direct execution", script: exe };
  const runner = otherInterpreterName(exe) ?? ([".", "source"].includes(exe) ? "the shell" : null);
  if (runner === null) return null;
  const rest = words.slice(at + 1);
  const module = runner === "python" && rest[0] === "-m" && /^scratch(?:\.[A-Za-z0-9_]+)+$/u.test(rest[1] ?? "") ? `${rest[1].replaceAll(".", "/")}.py` : null;
  const script = module ?? rest.find((word) => !word.startsWith("-") && isInsideScratch(word, root));
  return script === undefined ? null : { runner, script };
}
const ADMITTED_SCRIPT_ROUTE = "A scratch script is admitted only as `node scratch/<name>.mjs` (read before it runs, for writes outside scratch/); otherwise write the file with the Edit or Write tools inside an active feature.";
// The refusal text for such a run: the candidate rule below turned it into the opaque marker, and the text says which route is admitted.
function otherInterpreterScratchNote(words, root) {
  const run = scratchScriptRun(words, root);
  return run === null ? null : `The scratch script "${run.script}" is run by ${run.runner}, whose script this gate cannot read, so it is refused like any opaque implementation write. ${ADMITTED_SCRIPT_ROUTE}`;
}
// C73 S1b (P1 G-1, sibling spellings): an interpreter that runs a script inside the project but outside scratch/ (a Python, shell or Node script under docs/ or tools/) reads it no more than a scratch script;
// the path of such a script is exempt (docs/, specs/, ...) or a product path the no-feature decision lets an opaque run through. `--test` runs and inline code name no such file.
function outsideScriptNote(run, script, root) {
  if (String(script).startsWith("-") || run[1] === "--test" || !run.includes(script) || isInsideScratch(script, root)) return null;
  return projectScriptNote(run, script);
}
function projectScriptNote(run, script) {
  return `The script "${script}" is run by ${basename(String(run[0]))}, whose script this gate cannot read, so it is refused like any opaque implementation write. ${ADMITTED_SCRIPT_ROUTE}`;
}
// The other spellings of S1's scratch forms for a script inside the project and outside scratch/: direct execution (a `./`-prefixed or bare shell-script path), the shell's `.` and `source`, `python -m` with a dotted module name.
function projectScriptRun(words, root) {
  const exe = String(words[0] ?? "");
  let script = null;
  if (exe === "." || exe === "source") script = words[1];
  else if (/[\\/]/u.test(exe)) script = exe;
  else if (otherInterpreterName(exe) === "python" && words[1] === "-m" && /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/u.test(words[2] ?? "")) script = `${words[2].replaceAll(".", "/")}.py`;
  if (typeof script !== "string" || script === "" || script.startsWith("-") || isInsideScratch(script, root)) return null;
  const rel = relative(resolve(root), resolve(root, script));
  return rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? null : script;
}
// The targets one command (the command itself or one it runs) hands to the lifecycle gate when an interpreter runs a script this gate cannot read. The forced lifecycle decision ADMITS an
// opaque run with no active feature (ADR-0119 Decision 4), the measured hole: with no feature the unreadable script is treated as a write to an unresolved product path, the placeholder the
// node scan uses, so it meets the refusal (GUARD-DEVPLAN-NO-ACTIVE-FEATURE) the Edit tool meets; in draft the forced marker refuses first. A note marks a run that gets the second target.
// A script inside the project but outside scratch/ gets both only where the gate admits the script's own path (`whenPathAdmitted`): a product path keeps what it had.
function opaqueRunTargets(run, root) {
  const opaqueScript = opaqueScriptExecutionCandidate(run, root);
  const lane = "opaque-script-execution";
  let note = null, atPath = null;
  if (opaqueScript === OPAQUE_EXECUTION_MARKER) note = otherInterpreterScratchNote(run, root);
  else if (opaqueScript !== null) { note = outsideScriptNote(run, opaqueScript, root); atPath = note === null ? null : opaqueScript; }
  if (note === null && (opaqueScript === null || opaqueScript === OPAQUE_EXECUTION_MARKER)) {
    atPath = projectScriptRun(run, root);
    note = atPath === null ? null : projectScriptNote(run, atPath);
  }
  const own = opaqueScript === null ? [] : [{ candidate: opaqueScript, lane, forceLifecycleGate: true, ...(note === null || atPath !== null ? {} : { note }) }];
  if (note === null) return own;
  // At a project path the two noted targets come first (their refusal names the route) and stand aside where the path is a product path, whose own refusal then applies as it always did.
  if (atPath !== null) return [{ candidate: OPAQUE_EXECUTION_MARKER, lane, forceLifecycleGate: true, note, whenPathAdmitted: atPath }, { candidate: UNRESOLVED_WRITE_PLACEHOLDER, lane, note, whenPathAdmitted: atPath }, ...own];
  return [...own, { candidate: UNRESOLVED_WRITE_PLACEHOLDER, lane, note }];
}

// C73 S1b: command wrappers that run the command after their own options (each value option is skipped with its value), and the shells whose `-c` program is run too. A word the table does not know
// ends the walk: the wrapped command is then not seen (an unknown wrapper is outside what this lane reads).
const COMMAND_WRAPPERS = {
  env: ["-u", "-C", "-S", "--unset", "--chdir"], nice: ["-n", "--adjustment"], ionice: ["-c", "-n", "-p", "-P"], timeout: ["-s", "-k", "--signal", "--kill-after"], stdbuf: ["-i", "-o", "-e"],
  xargs: ["-I", "-n", "-L", "-P", "-s", "-d", "-E", "-a"], nohup: [], time: ["-f", "-o"], command: [], exec: ["-a"], setsid: [], sudo: ["-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T"], doas: ["-u", "-C"],
};
function unwrapCommandWords(words) {
  let current = words;
  for (let depth = 0; depth < 6 && current.length > 0; depth += 1) {
    const name = basename(String(current[0])).toLowerCase();
    if (!Object.hasOwn(COMMAND_WRAPPERS, name)) return current;
    let at = 1;
    while (at < current.length) {
      const word = String(current[at]);
      if (word === "--") { at += 1; break; }
      if (word.startsWith("-") && word !== "-") at += COMMAND_WRAPPERS[name].includes(word) ? 2 : 1;
      else if (name === "env" && /^[A-Za-z_]\w*=/u.test(word)) at += 1;
      else break;
    }
    if (name === "timeout") at += 1; // the duration
    current = current.slice(at);
  }
  return current;
}
// The words after `-c` of `bash|sh|dash|zsh [-lc ...] -c <program> [args]`: split at every shell operator and quote-stripped, the same way for every runner (a nested program stays one run per level).
function inlineShellRuns(words) {
  if (!["bash", "sh", "dash", "zsh"].includes(basename(String(words[0] ?? "")).toLowerCase().replace(/\.exe$/u, ""))) return [];
  const at = words.findIndex((word, index) => index > 0 && /^-[A-Za-z]*c[A-Za-z]*$/u.test(String(word)));
  if (at === -1) return [];
  return words.slice(at + 1).join(" ").split(/&&|\|\||[;|&\n(){}]/u)
    .map((segment) => segment.trim().split(/\s+/u).map((word) => word.replace(/^['"]+|['"]+$/gu, "")).filter((word) => word !== "")).filter((run) => run.length > 0);
}
// Every command a wrapper or an inline shell program runs (not the command itself), nested to a bounded depth.
function innerCommandRuns(words, depth = 0) {
  if (depth > 4 || words.length === 0) return [];
  const unwrapped = unwrapCommandWords(words);
  const runs = unwrapped === words || unwrapped.length === 0 ? [] : [unwrapped];
  for (const run of inlineShellRuns(unwrapped)) runs.push(run, ...innerCommandRuns(run, depth + 1));
  return runs;
}
function isDraftScratchShape(run, root, dependencies) {
  return run.length === 2 && sameNodeInterpreter(run[0], "node", root, dependencies) && scratchScriptRelative(run[1], root) !== null;
}
// The scratch scripts one `node` command runs: its script operand and the modules it preloads (`--import`, `-r`/`--require`, `--loader`), read the same way as the operand.
function nodeScratchScripts(run, root, dependencies) {
  if (run.length < 2 || !sameNodeInterpreter(run[0], "node", root, dependencies)) return [];
  const named = [];
  let many = false; // `node --test a b` runs every operand
  for (let at = 1; at < run.length; at += 1) {
    const word = String(run[at]);
    const preload = /^(?:--import|--require|-r|--loader|--experimental-loader)$/u.test(word) ? run[at + 1] : /^--(?:import|require|loader|experimental-loader)=(.*)$/u.exec(word)?.[1];
    if (preload !== undefined) { named.push(preload); if (!word.includes("=")) at += 1; continue; }
    if (word === "--test") many = true;
    if (word.startsWith("-")) continue;
    named.push(word);
    if (!many) break;
  }
  return named.map((word) => scratchScriptRelative(word, root, true)).filter((script) => script !== null);
}

// C73 S1: restoring COMMITTED bytes writes nothing the repository does not already hold, so it needs no feature: `git checkout -- <paths>`, `git checkout HEAD -- <paths>`,
// `git restore [--staged] [--worktree] -- <paths>`. Only plain paths strictly inside the root and clear of .git/ and Pipeline-owned state; a branch, a revision, a pathspec
// magic, a glob, `.` or any form without `--` keeps the refusal it has today.
const RESTORE_PROTECTED_FIRST_SEGMENTS = new Set([".git", ".agent-pipeline", ".claude", "project"]);
const RESTORE_PROTECTED_FILES = new Set(["pipeline.yaml", "pipeline.user.yaml", "pipeline.json"]);
const UNPLAIN_PATH = /[*?[\]{}$`~\\!:\n\r]/u;
function isPlainInRootPath(word, root) {
  // A `..` segment is refused outright: a path is read lexically here and by the kernel through any symlink it walks first.
  if (typeof word !== "string" || word === "" || word.startsWith("-") || UNPLAIN_PATH.test(word) || word.split(/[\\/]/u).includes("..")) return null;
  const rel = relative(resolve(root), resolve(root, word));
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep);
}
function isExactRepoRootDir(dir, root) {
  // Reject `..` segments before lexical path.resolve() so a symlink + `..` traversal cannot collapse to `root`.
  if (typeof dir !== "string" || dir === "" || dir.split(/[\\/]/u).includes("..")) return false;
  const resolvedRoot = resolve(root);
  const resolvedDir = resolve(root, dir);
  if (resolvedDir !== resolvedRoot) return false;
  if (existsSync(resolvedDir) && existsSync(resolvedRoot)) {
    try {
      if (realpathSync(resolvedDir) !== realpathSync(resolvedRoot)) return false;
    } catch {
      return false;
    }
  }
  return true;
}
function isRestoreToCommittedBytes(words, root) {
  if (!Array.isArray(words) || !["git", "git.exe"].includes(basename(String(words[0])).toLowerCase())) return false;
  let subIdx = 1;
  if (words[1] === "-C") {
    if (!isExactRepoRootDir(words[2], root)) return false;
    subIdx = 3;
  }
  const subcommand = words[subIdx];
  let rest = words.slice(subIdx + 1);
  if (subcommand === "checkout") {
    if (rest[0] === "HEAD") rest = rest.slice(1);
  } else if (subcommand === "restore") {
    const dashDash = rest.indexOf("--");
    if (dashDash === -1 || !rest.slice(0, dashDash).every((option) => ["--staged", "--worktree", "-S", "-W"].includes(option))) return false;
    rest = rest.slice(dashDash);
  } else return false;
  if (rest[0] !== "--" || rest.length < 2) return false;
  return rest.slice(1).every((word) => {
    const segments = isPlainInRootPath(word, root);
    if (segments === null) return false;
    const lower = segments.map((segment) => segment.toLowerCase());
    return !lower.includes(".git") && !RESTORE_PROTECTED_FIRST_SEGMENTS.has(lower[0]) && !RESTORE_PROTECTED_FILES.has(lower.at(-1));
  });
}

// C73 S1: `rm`, `rm -f`, `rm -r` of paths strictly inside <root>/scratch/ (the directory itself is not one), through no symlinked directory that leaves it.
function isScratchRemoval(words, root) {
  if (!Array.isArray(words) || words[0] !== "rm") return false;
  let paths = words.slice(1);
  const flagCount = paths.findIndex((word) => !/^-[frR]+$/u.test(word));
  paths = flagCount === -1 ? [] : paths.slice(flagCount);
  if (paths[0] === "--") paths = paths.slice(1);
  if (paths.length === 0) return false;
  try {
    const scratchReal = realpathSync(join(root, "scratch"));
    return paths.every((word) => {
      // A trailing slash would follow a symlinked directory and empty its target.
      if (isPlainInRootPath(word, root) === null || word.endsWith("/") || !isInsideScratch(word, root)) return false;
      const parent = realpathSync(dirname(resolve(root, word)));
      const rel = relative(scratchReal, parent);
      return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
    });
  } catch { return false; }
}

function opaqueScriptExecutionCandidate(words, root) {
  // C73 S1: the exemption of scratch/ is for what a script's own PATH stands for, and only node's script is read; a scratch script run any other way is the opaque marker.
  if (scratchScriptRun(words, root) !== null) return OPAQUE_EXECUTION_MARKER;
  if (!Array.isArray(words) || words.length < 2) return null;
  const executable = basename(words[0]).toLowerCase();
  const args = words.slice(1);
  let script = null;
  if (["node", "node.exe"].includes(executable)) {
    const first = args[0] ?? "";
    if (["--version", "-v", "--help", "-h"].includes(first)) return null;
    if (first === "--check") return null;
    if (first === "--test") {
      if (isRegisteredSuiteRun(args.slice(1), root)) return null;
      return args[1] && !args[1].startsWith("-") ? args[1] : ".pipeline-opaque-execution";
    }
    if (["-e", "--eval", "-p", "--print"].includes(first)) return ".pipeline-opaque-execution";
    if (!first.startsWith("-") && isCommittedProjectCheck(first, root)) return null;
    if (!first.startsWith("-")) script = first;
    else return ".pipeline-opaque-execution";
  } else if (/^python[\d.]*(?:\.exe)?$/u.test(executable)) {
    const first = args[0] ?? "";
    if (["--version", "-V", "--help", "-h"].includes(first)) return null;
    script = first.startsWith("-") ? ".pipeline-opaque-execution" : first;
  } else if (["bash", "sh", "dash", "zsh"].includes(executable)) {
    const first = args[0] ?? "";
    if (["--version", "--help", "-h"].includes(first)) return null;
    script = first.startsWith("-") ? ".pipeline-opaque-execution" : first;
  } else if (["perl", "ruby", "php", "lua"].includes(executable.replace(/\.exe$/u, ""))) {
    // Any other script interpreter is no wider than `node <script>` (approved-lifecycle-state pin, 0.7.0 acceptance).
    const first = args[0] ?? "";
    if (["--version", "-v", "-V", "--help", "-h"].includes(first)) return null;
    script = first.startsWith("-") ? ".pipeline-opaque-execution" : first;
  } else if (["awk", "gawk", "mawk", "nawk"].includes(executable.replace(/\.exe$/u, ""))) {
    // C73 S1: only the script-file form is seen here (`awk -f <file>`); an inline program is not a script path.
    const file = args[0] === "-f" || args[0] === "--file" ? args[1] : undefined;
    if (file === undefined) return null;
    script = file;
  } else if (["pwsh", "powershell"].includes(executable.replace(/\.exe$/u, ""))) {
    const at = args.findIndex((arg) => ["-file", "-f"].includes(arg.toLowerCase()));
    if (at === -1 || args[at + 1] === undefined) return null;
    script = args[at + 1];
  }
  if (script === null || script === "") return null;
  const absolute = resolve(root, script);
  const rel = relative(root, absolute);
  const contained = rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  return contained ? script : OPAQUE_EXECUTION_MARKER;
}

function opaquePackageManagerCandidate(words) {
  if (!Array.isArray(words) || words.length === 0) return null;
  const executable = basename(words[0]).toLowerCase();
  const args = words.slice(1);
  const versionOrHelp = args.length === 1 && ["--version", "-v", "--help", "-h", "version", "help"].includes(args[0]);
  if (["npm", "npm.cmd", "npm.exe", "pnpm", "pnpm.cmd", "yarn", "yarn.cmd", "pip", "pip3", "pip.exe", "cargo"].includes(executable)) {
    if (versionOrHelp) return null;
    const query = (executable.startsWith("npm") && ["ls", "list", "view"].includes(args[0]))
      || (executable.startsWith("pnpm") && ["list", "ls", "view"].includes(args[0]))
      || (executable.startsWith("yarn") && ["list", "info", "why"].includes(args[0]))
      || (executable.startsWith("pip") && ["list", "show"].includes(args[0]))
      || (executable === "cargo" && args[0] === "--list");
    if (query && !args.some(arg => ["install", "add", "remove", "uninstall", "update", "upgrade", "exec", "init"].includes(arg))) return null;
    return "src/.pipeline-opaque-package-operation";
  }
  if (["npx", "npx.cmd", "npx.exe"].includes(executable)) {
    if (versionOrHelp) return null;
    return "src/.pipeline-opaque-package-operation";
  }
  return null;
}

// C75 AO (PO tile 2026-12-03): a bare `mkdir` creates the directories it names, so a product directory before the plan approval is a write like `touch app/x`.
// C76 FU1b: the shared extraction (lib/protected-test-paths.mjs, PARSED_ONLY_WRITE_EXECUTABLES) now names the POSIX `mkdir` operands itself (`--`-aware, the value of `-m MODE` / `--mode MODE` skipped, `directoryCreate`), so this function only covers the PowerShell spellings.
// The operands are the non-flag words, `--`-aware; the value of `-m MODE` / `--mode MODE` (`mkdir -m 755 app`) is an option value, never a directory.
// C76 FU1: the PowerShell tool also spells it `md` (alias of New-Item -ItemType Directory) and `-Path <dir>`; its path separator is a backslash, which this lane reads as the same directory (the cmdlet targets below do the same).
function mkdirWriteTargets(command, root, platform, toolName = "Bash") {
  const shell = toolName === "PowerShell";
  const parsed = parseGuardCommand(command, root, { platform: shell ? "win32" : platform });
  if (parsed.parseStatus !== "accepted") return [];
  const targets = [];
  for (const segment of parsed.segments) {
    const executable = basename(segment.executable).toLowerCase().replace(/\.exe$/u, "");
    // C76 FU1b: a POSIX `mkdir` is named by the shared extraction (lib/protected-test-paths.mjs, `directoryCreate` and the `-m MODE` skip included); only the PowerShell spellings stay here.
    if (executable !== "md" && !(executable === "mkdir" && shell)) continue;
    // `md` is no POSIX command; it is the PowerShell spelling whichever shell tool carries it (Antigravity and Codex map their shell to `Bash`), so it always reads as the PowerShell form.
    const powerShellForm = shell || executable === "md";
    const argv = powerShellForm ? segment.argv.filter((arg) => !["-force", "-whatif", "-confirm"].includes(arg.toLowerCase())) : segment.argv;
    const add = (candidate) => targets.push({ candidate: powerShellForm ? candidate.replaceAll("\\", "/") : candidate, lane: "write-command", directoryCreate: true });
    for (let index = 0; index < argv.length; index += 1) {
      if (argv[index] === "--") { argv.slice(index + 1).forEach(add); break; }
      if (powerShellForm && argv[index].toLowerCase() === "-path") continue;
      if (argv[index] === "--mode" || /^-[A-Za-z]*m$/u.test(argv[index])) index += 1;
      else if (!argv[index].startsWith("-")) add(argv[index]);
    }
  }
  return targets;
}

function powerShellDevPlanWriteTargets(command, root, extracted) {
  const parsed = parseGuardCommand(command, root, { platform: "win32" });
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1) return extracted;
  const segment = parsed.segments[0];
  const executable = basename(segment.executable).toLowerCase();
  if (!new Set(["set-content", "add-content", "out-file", "clear-content", "remove-item", "new-item"]).has(executable)) {
    return extracted;
  }
  const args = segment.argv;
  let target = null;
  const valueFlags = new Set(["-value", "-encoding", "-nonewline", "-force", "-whatif", "-confirm", "-debug", "-verbose"]);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const lower = arg.toLowerCase();
    if (["-path", "-literalpath", "-filepath"].includes(lower)) {
      if (args[index + 1] === undefined || args[index + 1].startsWith("-")) return extracted;
      target = args[index + 1];
      index += 1;
      continue;
    }
    if (valueFlags.has(lower)) {
      if (["-value", "-encoding"].includes(lower) && args[index + 1] !== undefined) index += 1;
      continue;
    }
    if (arg.startsWith("-")) continue;
    if (target === null) target = arg;
  }
  return target === null ? [] : [{ candidate: target, lane: "powershell-write-cmdlet" }];
}

/**
 * `hit.reason` is `devPlanGateVerdict()`'s own message text -- the EXACT bytes
 * `guard-devplan.mjs`'s Edit|Write lane has always emitted for this feature/lifecycle/plan
 * combination (`Feature "…" lifecycle is "…".` / `Plan: …` / `File: …` / `Why: …`). Embedded
 * verbatim rather than re-derived, so the shell lane can never drift into inventing its own
 * wording for a decision the Edit|Write lane already states authoritatively -- the same
 * one-owner discipline `lib/guard-devplan-policy.mjs`'s own header describes.
 */
const RESTORE_AND_CLEANUP_ROUTE = "Restoring a committed product file needs no feature: `git checkout -- <paths>`, `git checkout HEAD -- <paths>` or `git restore [--staged] [--worktree] -- <paths>` "
  + "(paths inside the project, never .git/ or Pipeline state); a scratch file is removed with `rm [-f] [-r] scratch/<path>`.\n";

// C75 AE (greenfield 070_15 Claude report, PO tile 2026-12-03): `mkdir app/...` in a draft lifecycle was refused seven times without a word on what comes next. The refusal stays; this says no scaffold exists
// before the plan approval, who builds it afterwards, and the next action.
const DRAFT_NO_SCAFFOLD_ROUTE = "No product files or directories are created before the plan approval, a scaffold such as app/, src/ or a package manifest included: once the plan is approved, the vertical-slice Goldfish builds the scaffold.\n"
  + "Next action: get the plan approved (finish the design, run one review, `present-plan --review-receipt`, then `approve-plan --by <name>`), then `set-phase --phase implementation`.\n";

export function devPlanShellBlocked(hit, overrideGuidance) {
  if (typeof hit.helpHint === "string") {
    return verdict(2, `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${DEVPLAN_SHELL_DENIAL_CODE}: ${hit.helpHint}\n${overrideGuidance ?? ""}`);
  }
  // C71 G: inside an active feature a scratch script that writes outside scratch/ carries its own code and the Goldfish dispatch route.
  if (hit.lane === SCRATCH_SCRIPT_WRITE_LANE && typeof hit.reason === "string" && hit.reason.startsWith(SCRATCH_SCRIPT_PRODUCT_WRITE_CODE)) {
    return verdict(2, `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${hit.reason}\n${overrideGuidance ?? ""}`);
  }
  // ADR-0119 (F23): with no active feature the reason already names the route (a feature or a mini); the implementation-phase explanation below does not fit.
  if (typeof hit.reason === "string" && hit.reason.includes(NO_ACTIVE_FEATURE_ADVISORY_CODE)) {
    return verdict(
      2,
      "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): "
        + `${DEVPLAN_SHELL_DENIAL_CODE}: ${hit.reason}\n`
        + `Detected as a shell write to a product path (lane: ${hit.lane}).\n`
        + RESTORE_AND_CLEANUP_ROUTE
        + (overrideGuidance ?? ""),
    );
  }
  return verdict(
    2,
    "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): "
      + `${DEVPLAN_SHELL_DENIAL_CODE}: ${hit.reason}\n`
      + `Detected as a shell write to a dev-plan-gated path (lane: ${hit.lane}).\n`
      + "Why: implementation is written only once the approved design has entered the implementation phase "
      + "(roles/goldfish.md GF-04-adjacent discipline, enforced here as a technical gate). This "
      + "gate is authority-bearing (guardrails/global.md GL-09) -- so which write tool you reach "
      + "for cannot decide whether it applies.\n"
      + "A genuine draft-phase write belongs under docs/, specs/, .claude/, backlog/ or scratch/, "
      + "or the active feature's own plan path while still in draft -- or wait for the sanctioned "
      + "lifecycle transition named in the Why line above.\n"
      + (/lifecycle is "draft"/u.test(String(hit.reason)) ? DRAFT_NO_SCAFFOLD_ROUTE : "")
      + RESTORE_AND_CLEANUP_ROUTE
      + (overrideGuidance ?? ""),
  );
}

/** Fail-closed outcome for a classifier fault (GL-09) — see devPlanShellRefusalHit(). */
export function devPlanShellFaultBlocked(error) {
  return verdict(
    2,
    "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): "
      + `${DEVPLAN_SHELL_DENIAL_CODE}-FAULT: the shell classifier for the dev-plan lifecycle gate `
      + "raised while evaluating this command, so whether it writes a dev-plan-gated path could "
      + "not be determined.\n"
      + `Error: ${error instanceof Error ? error.message : String(error)}\n`
      + "Why: this gate is authority-bearing (guardrails/global.md GL-09), which MUST resolve "
      + "to its blocking outcome rather than pass a command through unseen when it cannot "
      + "complete its evaluation.\n"
      + "No override route is offered for a classifier fault -- fix the command shape (or the "
      + "classifier, if the fault is a real defect) and retry.\n",
  );
}
