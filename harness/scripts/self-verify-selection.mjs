#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { GOVERNANCE_VERIFICATION_TERMINAL_SCHEMA } from "../../plugins/pipeline-core/lib/governance-verification-action.mjs";
import { planVerifySelection } from "../../plugins/pipeline-core/lib/verify-selection.mjs";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { loadAndApplyVerifyCaseCompletionAugmentationsToSources } from "./verify-case-completion-augmentation.mjs";
import { duplicateSuiteIds, loadDeclarativeVerifySuites } from "./check-verify-suite-registration.mjs";
import { UNREPLACED_MANUAL_CHECK_PLACEHOLDER, computeManualVerifyStep } from "./manual-check-logic.mjs";
import { NOVA_APPROVAL_PENDING_BINDING, NOVA_APPROVAL_PENDING_STATUS } from "../../plugins/pipeline-core/lib/nova-candidate-freeze.mjs";
import { resolveAuthorityArtifactPath } from "../../plugins/pipeline-core/lib/project-authority.mjs";
import { validateScopedVerifyRegistration } from "../../plugins/pipeline-core/lib/scoped-verify-registration.mjs";
import { validateWindowsAssuranceVerifyRegistration } from "../../plugins/pipeline-core/lib/windows-assurance-verify-registration.mjs";
import { createPublicVerifyRunEvidence } from "../../plugins/pipeline-core/lib/verify-resume.mjs";
import { buildGovernanceVerificationAction, buildGovernanceVerificationRetry, writeGovernanceVerificationAction } from "../../plugins/pipeline-core/lib/governance-verification-action.mjs";
import { runVerifyJournal } from "../../plugins/pipeline-core/scripts/verify-journal.mjs";
import { repairAddressRootQuietly } from "../../plugins/pipeline-core/lib/session-power-address-repair.mjs";

const MODES = new Set(["work", "critic", "push", "candidate", "release"]);

export function parseVerifyInvocation(argv = [], environment = {}) {
  let mode = environment.PIPELINE_VERIFY_MODE ?? "work";
  let base = environment.PIPELINE_VERIFY_BASE || null;
  let eventOutPath = environment.PIPELINE_VERIFY_EVENT_OUT || null;
  let reuseReceipts = true;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--mode") mode = argv[++index];
    else if (argument?.startsWith("--mode=")) mode = argument.slice(7);
    else if (argument === "--base") base = argv[++index];
    else if (argument?.startsWith("--base=")) base = argument.slice(7);
    else if (argument === "--event-out") eventOutPath = argv[++index];
    else if (argument?.startsWith("--event-out=")) eventOutPath = argument.slice(12);
    else if (argument === "--no-reuse") reuseReceipts = false;
    else throw new Error(`VERIFY-ARGUMENT: unsupported argument ${JSON.stringify(argument)}`);
  }
  if (!MODES.has(mode)
    || (base !== null && (typeof base !== "string" || base === ""))
    || (eventOutPath !== null && (typeof eventOutPath !== "string" || eventOutPath === ""))) throw new Error("VERIFY-ARGUMENT");
  return Object.freeze({ mode, base, eventOutPath, reuseReceipts });
}

export function renderVerifyCommand(invocation) {
  return `node harness/scripts/verify.mjs --mode ${invocation.mode}${invocation.base === null ? "" : ` --base ${invocation.base}`}${invocation.eventOutPath == null ? "" : ` --event-out ${invocation.eventOutPath}`}${invocation.reuseReceipts === false ? " --no-reuse" : ""}`;
}

export function buildSelfVerifyGovernanceSource({ evidence, startedCandidate, finishedCandidate, overallExitCode }) {
  const stableExactCandidate = new Set(["clean", "approval-pending"]).has(startedCandidate?.status)
    && finishedCandidate?.status === startedCandidate.status
    && typeof startedCandidate.commit === "string" && typeof startedCandidate.tree === "string"
    && finishedCandidate.commit === startedCandidate.commit && finishedCandidate.tree === startedCandidate.tree;
  if (!stableExactCandidate || !Number.isSafeInteger(overallExitCode)) return null;
  const terminalBytes = `${JSON.stringify(evidence, null, 2)}\n`;
  return Object.freeze({
    schema: GOVERNANCE_VERIFICATION_TERMINAL_SCHEMA,
    terminalEvidenceSha256: createHash("sha256").update(terminalBytes).digest("hex"),
    outcome: overallExitCode === 0 ? "passed" : "failed",
    candidate: Object.freeze({ commit: startedCandidate.commit, tree: startedCandidate.tree }),
    featureId: Object.freeze({ state: "not-applicable" }),
    sessionId: Object.freeze({ state: "not-applicable" }),
  });
}

function gitText(repoRoot, args, spawn) {
  const result = spawn("git", args, { encoding: "utf8", cwd: repoRoot, shell: false });
  return result.status === 0 && result.stdout.trim() !== "" ? result.stdout.trim() : null;
}

export function resolveSelfVerifySelection({ repoRoot, candidateCommit, registeredSuites, invocation, spawn = spawnSync }) {
  const ids = registeredSuites.map((suite) => suite.name);
  let baseCommit = invocation.base === null ? null : gitText(repoRoot, ["rev-parse", "--verify", `${invocation.base}^{commit}`], spawn);
  if (baseCommit === null && invocation.mode === "work") baseCommit = gitText(repoRoot, ["rev-parse", "--verify", "HEAD^1"], spawn);
  let changedPaths = null;
  let forceFullReason = null;
  if (baseCommit !== null && candidateCommit !== null) {
    const ancestor = baseCommit !== candidateCommit
      && spawn("git", ["merge-base", "--is-ancestor", baseCommit, candidateCommit], { encoding: "utf8", cwd: repoRoot, shell: false }).status === 0;
    if (!ancestor) forceFullReason = "invalid-base";
    else {
      const diff = spawn("git", ["diff", "--name-only", "-z", baseCommit, candidateCommit, "--"], { encoding: "utf8", cwd: repoRoot, shell: false });
      if (diff.status === 0) changedPaths = diff.stdout.split("\0").filter(Boolean);
    }
  }
  const baseline = ids.filter((id) => /(?:verify-selection|verify-suite-registration|doc-contract|artifact-lifecycle|backlog-state|validate-manifest|security-scan)/u.test(id));
  const documentation = ids.filter((id) => /(?:doc|adr|backlog|artifact|spec|reader|markdown|link|inventory|state|handover|release|verify-selection|verify-suite-registration|validate-manifest|security-scan)/u.test(id));
  // Every registered suite owns its test file and its conventional sibling
  // implementation file.  The old `plugins/** -> ids` catch-all made the
  // normal work mode indistinguishable from a release run for any plugin
  // change.  Keeping this mapping generated from the registry makes new
  // unpaired files fail closed to a full run, while an established component
  // gets its bounded, directly-associated suite plus the baseline.
  const suiteLocalAreas = registeredSuites.map((suite) => {
    const normalizedFile = suite.file.replaceAll("\\", "/");
    const normalizedRoot = repoRoot.replaceAll("\\", "/").replace(/\/$/u, "");
    const testPath = normalizedFile.startsWith(`${normalizedRoot}/`)
      ? normalizedFile.slice(normalizedRoot.length + 1)
      : normalizedFile.replace(/^\.\//u, "");
    const sourcePath = testPath.endsWith(".test.mjs") ? testPath.slice(0, -".test.mjs".length) + ".mjs" : null;
    return {
      id: `suite:${suite.name}`,
      paths: sourcePath === null ? [testPath] : [testPath, sourcePath],
      suites: [suite.name],
    };
  });
  const selection = planVerifySelection({
    mode: invocation.mode, baseCommit, candidateCommit, changedPaths, registeredSuiteIds: ids, forceFullReason,
    policy: {
      schema: "pipeline.verify-selection.v1",
      baseline,
      areas: [
        { id: "documentation", paths: ["README.md", "PIPELINE_FLOW.md", "SETUP.md", "docs/**", "specs/**", "backlog/**"], suites: documentation },
        {
          id: "lifecycle-recovery",
          paths: [
            "plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs",
            "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
            "plugins/pipeline-core/hooks/guard-lifecycle-recovery-contract.test.mjs",
            "plugins/pipeline-core/lib/project-onboarding-ready-gate.mjs",
            "plugins/pipeline-core/lib/project-onboarding-ready-gate.test.mjs",
            "plugins/pipeline-core/lib/project-onboarding-v3.mjs",
            "plugins/pipeline-core/lib/project-onboarding-v3-c34-1.mjs",
            "plugins/pipeline-core/lib/project-onboarding-v3-c34-2.mjs",
            "plugins/pipeline-core/lib/project-onboarding-v3-c34-3.mjs",
            "plugins/pipeline-core/lib/project-onboarding-v3-c34-4.mjs",
            "plugins/pipeline-core/lib/project-onboarding-v3-c34-5.mjs",
            "plugins/pipeline-core/lib/project-onboarding-v3-c34-6.mjs",
            "plugins/pipeline-core/lib/project-onboarding-v3-c34-7.mjs",
            "plugins/pipeline-core/lib/project-onboarding-v3-c34-8.mjs",
            "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
            "plugins/pipeline-core/scripts/installed-plugin-attestation-host.mjs",
            "plugins/pipeline-core/scripts/installed-plugin-attestation-host.test.mjs",
            "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
            "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
            "plugins/pipeline-core/scripts/settings-allowlist-merge.mjs",
            "plugins/pipeline-core/scripts/settings-allowlist-merge.test.mjs",
          ],
          suites: [
            "guard-lifecycle-ready-tests",
            "lifecycle-recovery-contract-tests",
            "installed-plugin-attestation-host-tests",
            "lifecycle-gate-satisfiability-tests",
            "lifecycle-ready-enforcement-tests",
            "pipeline-start-preflight-tests",
            "project-onboarding-ready-gate-tests",
            "project-onboarding-v3-tests",
            "settings-allowlist-merge-tests",
          ],
        },
        ...suiteLocalAreas,
      ],
    },
  });
  const selected = new Set(selection.selectedSuiteIds);
  return Object.freeze({ selection, suites: Object.freeze(registeredSuites.filter((suite) => selected.has(suite.name))) });
}

export async function executeSelfVerifyRun({ repoRoot, scriptDir, pluginScriptsDir, primaryRoot, startedCandidate, candidateIdentity, gitCommonDirectory, invocation, command, runId, evidencePath, runEvidencePath, verifyStartedAt, verificationActionPlan, writeEvidence, phase26Result, phase3Result, harnessFilePath, TEST_SUITES, SCOPED_VERIFY_SUITES, SCOPED_VERIFY_REGISTRATION, WINDOWS_ASSURANCE_VERIFY_SUITES, WINDOWS_ASSURANCE_VERIFY_REGISTRATION }) {
const declarativeSuitesPath = join(repoRoot, "harness", "verify-suites.json");
const declarativeSuitesResult = loadDeclarativeVerifySuites(declarativeSuitesPath);
const augmentationRegistrationSources = declarativeSuitesResult.ok
  ? [...declarativeSuitesResult.suites, ...WINDOWS_ASSURANCE_VERIFY_SUITES]
  : [];
const augmentedDeclarativeSuitesResult = declarativeSuitesResult.ok
  ? loadAndApplyVerifyCaseCompletionAugmentationsToSources({ rootDir: repoRoot, hardCodedSuites: TEST_SUITES, suites: augmentationRegistrationSources })
  : declarativeSuitesResult;
if (augmentedDeclarativeSuitesResult.ok && augmentedDeclarativeSuitesResult.hardCodedSuites) TEST_SUITES.splice(0, TEST_SUITES.length, ...augmentedDeclarativeSuitesResult.hardCodedSuites);
let declarativeSuitesStep = null;
if (!augmentedDeclarativeSuitesResult.ok) {
  console.error(`VERIFY-DECLARATIVE-SUITES: ${augmentedDeclarativeSuitesResult.error}`);
  declarativeSuitesStep = { name: "declarative-verify-suites-registration", exitCode: 1 };
} else if (declarativeSuitesResult.exists) {
  for (const suite of augmentedDeclarativeSuitesResult.suites) {
    if (!declarativeSuitesResult.suites.some((declared) => declared.name === suite.name)) continue;
    const entry = { name: suite.name, file: join(repoRoot, suite.file) };
    if (suite.caseCompletion) entry.caseCompletion = suite.caseCompletion;
    TEST_SUITES.push(entry);
  }
}


// Manifest-gated phase steps: see header — only projects that carry a manifest at
// their resolved authority tier (ADR-0054: `project/pipeline.yaml` or the legacy
// `.claude/pipeline.yaml`) get these two entries; everyone else keeps the
// suites-only step list.
const manifestPath = resolveAuthorityArtifactPath("manifest", { rootDir: repoRoot }).path;
// Distinguish confirmed absence from unreadable presence. Confirmed ENOENT preserves the
// suites-only evidence shape; any other read failure still runs validation and therefore
// fails closed instead of being misclassified as opt-out. Security remains present-only.
let manifestPresence = "present";
try {
  readFileSync(manifestPath, "utf8");
} catch (error) {
  manifestPresence = error && typeof error === "object" && error.code === "ENOENT" ? "absent" : "unreadable";
}
const PHASE_STEPS =
  manifestPresence === "absent"
    ? []
    : [
        { name: "validate-manifest", file: join(scriptDir, "validate-manifest.mjs") },
        ...(manifestPresence === "present" ? [{ name: "security-scan", file: join(pluginScriptsDir, "security-scan.mjs") }] : []),
      ];

// pipeline.verify-manual-check-placeholder-detection / pipeline.reject-unreplaced-manual-check-placeholder
// (NVA-R26-VERIFYPREP, backlog 2026-08-29-mandatory-verify-gate-has-no-path-for-a-project-with-no-tests-yet.md
// and 2026-08-29-verify-placeholder-manual-check-required-accepted-by-gate.md; pure logic
// extracted to ./manual-check-logic.mjs by NVA-CF-ITEM25EXTRACT so it is independently unit-
// testable -- this file has no isDirectInvocation guard, so importing verify.mjs itself for its
// exports would trigger the entire suite run as a side effect): a project's calibration
// (`project/pipeline.json`, or legacy `.claude/pipeline.json` -- ADR-0054) may declare an
// optional `verifyManualStatus` string field distinguishing three cases that would otherwise
// collapse into one indistinguishable "nothing to report" result: genuinely nothing configured
// yet (honestly declared, never a silent pass and never an indefinite block), a real filled-in
// manual-check note, or an unfilled scaffold placeholder that was never replaced (rejected as a
// FAILURE, never accepted as a pass). Absent field: no step is added and behavior is unchanged --
// this repo's own calibration carries no such field.
let manualVerifyCalibration = null;
try {
  const manualVerifyCalibrationPath = resolveAuthorityArtifactPath("calibration", { rootDir: repoRoot }).path;
  manualVerifyCalibration = JSON.parse(readFileSync(manualVerifyCalibrationPath, "utf8"));
} catch {
  // absent/unreadable calibration: no manual-verify field to read, no step added.
}
const manualVerifyResult = computeManualVerifyStep(manualVerifyCalibration);
if (manualVerifyResult.step && manualVerifyResult.step.name === "verify-manual-check-placeholder-rejected") {
  console.error(`VERIFY-MANUAL-CHECK-PLACEHOLDER: verifyManualStatus is the unreplaced scaffold placeholder ${JSON.stringify(UNREPLACED_MANUAL_CHECK_PLACEHOLDER)} -- replace it with a real result before Verify can pass.`);
}

const steps = [];
let verifyRun = null;
let verifyRunEvidence = null;
let execution = null;
let verifySelection = null;
// A known dirty candidate cannot produce delivery evidence.  Fail before any
// expensive or externally-dependent suite so this is an actionable preflight,
// not a misleading red full run.  Non-Git fixtures retain the historic
// portability behavior and report an unavailable (never exact) binding.
if (startedCandidate.status === "dirty") {
  console.error("VERIFY-CANDIDATE-PREFLIGHT: Commit or stash tracked changes before Verify; no suite was started.");
  steps.push({ name: "candidate-preflight", exitCode: 1 });
} else {
  const windowsAssuranceRegistration = validateWindowsAssuranceVerifyRegistration(WINDOWS_ASSURANCE_VERIFY_REGISTRATION);
  if (!windowsAssuranceRegistration.ok) {
    console.error(`Invalid Windows-assurance Verify registration: ${windowsAssuranceRegistration.code}`);
    steps.push({ name: "windows-assurance-verify-registration", exitCode: 1 });
  } else {
    const scopedRegistration = validateScopedVerifyRegistration(SCOPED_VERIFY_REGISTRATION);
    if (!scopedRegistration.ok) {
      console.error(`Invalid scoped Verify registration: ${scopedRegistration.code}`);
      steps.push({ name: "scoped-verify-registration", exitCode: 1 });
    } else if (declarativeSuitesStep !== null) {
      steps.push(declarativeSuitesStep);
    } else {
      const scopedTests = SCOPED_VERIFY_SUITES.map((suite) => ({ name: suite.name, file: join(repoRoot, suite.file) }));
      const windowsAssuranceTests = WINDOWS_ASSURANCE_VERIFY_SUITES.map((suite) => {
        const registered = augmentedDeclarativeSuitesResult.suites.find((entry) => entry.name === suite.name && entry.file === suite.file);
        return { name: suite.name, file: join(repoRoot, suite.file), ...(registered?.caseCompletion ? { caseCompletion: registered.caseCompletion } : {}) };
      });
      const phaseSteps = PHASE_STEPS.map((suite, index) => ({ ...suite, dependsOn: index === 0 ? [] : [PHASE_STEPS[index - 1].name] }));
      const registeredSuites = [...TEST_SUITES, ...scopedTests, ...windowsAssuranceTests, ...phaseSteps];
      // AC-P3/R1.4: report a duplicate registration as a step rather than letting
      // planVerifyResume throw before any suite runs. Without this the registration check
      // below never executes for the defect class it was written to catch, because the
      // throw aborts the whole journal.
      const registrationDuplicates = duplicateSuiteIds(registeredSuites);
      if (registrationDuplicates.length > 0) {
        for (const duplicate of registrationDuplicates) {
          console.error(`VERIFY-REGISTRATION-DUPLICATE: suite id ${JSON.stringify(duplicate.id)} is registered ${duplicate.count} times`);
        }
        steps.push({ name: "verify-suite-registration-duplicates", exitCode: 1 });
      } else {
        try {
          const resolvedSelection = resolveSelfVerifySelection({ repoRoot, candidateCommit: startedCandidate.commit, registeredSuites, invocation });
          verifySelection = resolvedSelection.selection;
          const verifyCancellation = new AbortController();
          let parentSignal = null;
          const onParentSignal = (signalName) => {
            if (parentSignal !== null) return;
            parentSignal = signalName;
            verifyCancellation.abort(signalName);
          };
          const onSigint = () => onParentSignal("SIGINT");
          const onSigterm = () => onParentSignal("SIGTERM");
          process.once("SIGINT", onSigint);
          process.once("SIGTERM", onSigterm);
          try {
          console.error(`VERIFY-ADDRESS-REPAIR-BEFORE: ${JSON.stringify(repairAddressRootQuietly({ home: userInfo().homedir }))}`);
          verifyRun = await runVerifyJournal({
            gitCommonDir: gitCommonDirectory(),
            runId,
            repoRoot,
            candidate: { commit: startedCandidate.commit, tree: startedCandidate.tree },
            suites: resolvedSelection.suites,
            policyInputs: {
              command,
              harnessSha256: createHash("sha256").update(readFileSync(harnessFilePath)).digest("hex"),
              phase26Result,
              phase3Result,
              selectionSha256: verifySelection.selectionSha256,
            },
            allowCrossCandidateReuse: verifySelection.execution === "impacted",
            reuseReceipts: invocation.reuseReceipts,
            signal: verifyCancellation.signal,
          });
          console.error(`VERIFY-ADDRESS-REPAIR-AFTER: ${JSON.stringify(repairAddressRootQuietly({ home: userInfo().homedir }))}`);
          } finally {
            process.removeListener("SIGINT", onSigint);
            process.removeListener("SIGTERM", onSigterm);
            if (parentSignal !== null) process.kill(process.pid, parentSignal);
          }
          if (verifyRun?.status === "interrupted") await new Promise(() => {});
          steps.push(...verifyRun.steps.map(({ name, exitCode, durationMs, reused }) => ({ name, exitCode, durationMs, reused })));
          execution = verifyRun.execution;
          verifyRunEvidence = createPublicVerifyRunEvidence({
            runId: verifyRun.runId,
            policySha256: verifyRun.policySha256,
            resumePlanSha256: verifyRun.plan.planSha256,
            terminalSha256: verifyRun.terminal.terminalSha256,
            registeredSuiteCount: resolvedSelection.suites.length,
            terminalReceiptCount: verifyRun.terminal.receipts.length,
            terminalStatus: verifyRun.terminal.status,
            receiptReuse: invocation.reuseReceipts ? "allowed" : "disabled",
          });
          if (verifyRunEvidence.status !== "passed" && steps.every((step) => step.exitCode === 0)) {
            steps.push({ name: "verify-terminal-coverage", exitCode: 1 });
          }
        } catch (error) {
          const diagnostic = error instanceof Error ? error.message.slice(0, 256) : "VERIFY-JOURNAL-UNAVAILABLE";
          console.error(`VERIFY-JOURNAL-FAILED: ${diagnostic}`);
          steps.push({ name: "verify-journal", exitCode: 1 });
        }
      }
    }
  }
}

if (manualVerifyResult.step) steps.push(manualVerifyResult.step);

const finishedCandidate = candidateIdentity();
// An `approval-pending` candidate earns the same stability obligation as a clean one: the
// tolerated dirt is a fixed, already-classified record, so any further movement while the
// suites ran is drift exactly as it would be on a pristine tree.
if (startedCandidate.status === "clean" || startedCandidate.status === NOVA_APPROVAL_PENDING_STATUS) {
  const stable = finishedCandidate.status === startedCandidate.status
    && startedCandidate.commit === finishedCandidate.commit
    && startedCandidate.tree === finishedCandidate.tree;
  if (!stable) {
    console.error("VERIFY-CANDIDATE-DRIFT: Verify requires one clean, unchanged Git candidate from start through evidence write.");
    steps.push({ name: "candidate-binding", exitCode: 1 });
  }
}
const overallExitCode = steps.find((s) => s.exitCode !== 0)?.exitCode ?? 0;
const commit = startedCandidate.commit ?? "unknown";

const evidence = {
  schema: "pipeline.verify-evidence.v0",
  execution,
  project: "agent-pipeline",
  command,
  commit,
  tree: startedCandidate.tree ?? "unknown",
  candidate: {
    start: startedCandidate,
    finish: finishedCandidate,
    // `approval-pending` is deliberately NOT `exact`: a run under an armed push approval must
    // never be readable as a run on a pristine tree (ADR-0061 Change 3).
    binding: startedCandidate.status === "unavailable" ? "unavailable" : startedCandidate.status === "dirty" ? "preflight-rejected" : steps.some((step) => step.name === "candidate-binding") ? "drift" : startedCandidate.status === NOVA_APPROVAL_PENDING_STATUS ? NOVA_APPROVAL_PENDING_BINDING : "exact",
  },
  startedAt: verifyStartedAt,
  finishedAt: new Date().toISOString(),
  steps,
  verifyRun: verifyRunEvidence,
  selection: verifySelection,
  coverage: "repository-calibrated",
  verifyManualStatus: manualVerifyResult.evidence,
  exitCode: overallExitCode,
};

const verificationActionSource = verificationActionPlan === null ? null : buildSelfVerifyGovernanceSource({
  evidence, startedCandidate, finishedCandidate, overallExitCode,
});
const verificationActionEvent = verificationActionSource === null ? null : buildGovernanceVerificationAction(verificationActionSource);
const verificationActionSourceStatus = verificationActionSource?.outcome ?? "unavailable";

writeEvidence(evidence, "terminal");

let verificationActionResult = null;
if (verificationActionPlan !== null) {
  if (verificationActionEvent === null) {
    verificationActionResult = { status: "source-unavailable", sourceStatus: "unavailable", eventOutPath: verificationActionPlan.eventOutPath };
  } else {
    let sourceReadback = null;
    try { sourceReadback = JSON.parse(readFileSync(runEvidencePath, "utf8")); } catch { sourceReadback = null; }
    if (JSON.stringify(sourceReadback) !== JSON.stringify(evidence)) {
      verificationActionResult = { status: "source-complete/event-unavailable", sourceStatus: verificationActionSourceStatus, code: "VERIFY-ACTION-SOURCE-READBACK", eventOutPath: verificationActionPlan.eventOutPath };
    } else {
      try {
        const written = writeGovernanceVerificationAction({ rootDir: primaryRoot, eventOutPath: verificationActionPlan.eventOutPath, event: verificationActionEvent });
        verificationActionResult = { status: "event-written", sourceStatus: verificationActionSourceStatus, eventOutPath: verificationActionPlan.eventOutPath, eventId: written.event.eventId };
      } catch {
        verificationActionResult = {
          status: "source-complete/event-unavailable",
          sourceStatus: verificationActionSourceStatus,
          eventOutPath: verificationActionPlan.eventOutPath,
          eventRetry: buildGovernanceVerificationRetry({ eventOutPath: verificationActionPlan.eventOutPath, event: verificationActionEvent }),
        };
      }
    }
  }
  console.log(JSON.stringify({ schema: "pipeline.verify-governance-action-result.v1", ...verificationActionResult }));
}

  return { steps, overallExitCode, manualVerifyCalibration, verificationActionResult };
}
