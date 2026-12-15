#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { registerTestCaseCompletion } from "../../plugins/pipeline-core/lib/test-case-completion.mjs";
import { parseVerifyCaseCompletion, verifyCaseCompletionPolicySha256 } from "../../plugins/pipeline-core/lib/verify-case-completion-receipt.mjs";

import {
  DEFAULT_REGISTRY,
  DEFAULT_SCHEMA,
  checkVerifyCaseCompletion,
  classifyVulnerableSuite,
} from "./check-verify-case-completion.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const schemaSource = () => readFileSync(join(REPO_ROOT, DEFAULT_SCHEMA), "utf8");
const REASON = "backlog/items/2026-09-04-an-uncaught-assertion-silently-truncates-a-test-file-so-later-cases-never-run.md";
const LEGACY = `import assert from "node:assert/strict";
function check(name, fn) { fn(); console.log(name); }
check("one", () => assert.equal(1, 1));
check("two", () => assert.equal(2, 2));
`;
const TOP_LEVEL = `import assert from "node:assert/strict";
assert.equal(1, 1);
assert.equal(2, 2);
`;
const IMPORT_KEYWORD = "import";
const REQUIRED = `${IMPORT_KEYWORD} assert from "node:assert/strict";
${IMPORT_KEYWORD} { registerTestCaseCompletion } from "./test-case-completion.mjs";
registerTestCaseCompletion({
  cases: [{ id: "case-one", name: "runs a real case", run: () => { assert.equal(1, 1); } }],
  fd: 3,
  maxBytes: 4096,
});
`;
const FALSE_REQUIRED = `import assert from "node:assert/strict";
import test from "node:test";
test("one", () => assert.equal(1, 1));
test("two", () => assert.equal(2, 2));
`;

const cases = [];
function check(id, name, run) {
  cases.push({ id, name, run });
}

function write(root, relPath, content) {
  const target = join(root, relPath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function requireLegacyVerifyPolicy(root) {
  const verifyPath = "harness/scripts/verify.mjs";
  const source = readFileSync(join(root, verifyPath), "utf8");
  const from = '  { name: "legacy", file: join(libDir, "legacy.test.mjs") },';
  const to = '  { name: "legacy", file: join(libDir, "legacy.test.mjs"), caseCompletion: { schema: "pipeline.verify-case-completion-policy.v1", caseIds: ["case-one"], maxBytes: 4096 } },';
  assert.equal(source.split(from).length, 2);
  write(root, verifyPath, source.replace(from, to));
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "verify-case-completion-"));
  write(root, "harness/scripts/verify.mjs", `
const SCOPED_VERIFY_SUITES = Object.freeze([
  Object.freeze({ name: "scoped-legacy", file: "plugins/pipeline-core/lib/scoped.test.mjs" }),
]);
const WINDOWS_ASSURANCE_VERIFY_SUITES = Object.freeze([
  Object.freeze({ name: "windows-legacy", file: "plugins/pipeline-core/lib/windows.test.mjs" }),
]);
const TEST_SUITES = [
  { name: "legacy", file: join(libDir, "legacy.test.mjs") },
  { name: "required", file: join(libDir, "required.test.mjs"), caseCompletion: { schema: "pipeline.verify-case-completion-policy.v1", caseIds: ["case-one"], maxBytes: 4096 } },
];
`);
  write(root, "plugins/pipeline-core/lib/legacy.test.mjs", LEGACY);
  write(root, "plugins/pipeline-core/lib/required.test.mjs", REQUIRED);
  write(root, "plugins/pipeline-core/lib/scoped.test.mjs", TOP_LEVEL);
  write(root, "plugins/pipeline-core/lib/windows.test.mjs", LEGACY);
  write(root, REASON, "# tracked migration reason\n");
  write(root, DEFAULT_SCHEMA, schemaSource());
  const registry = {
    schema: "pipeline.verify-case-completion-registry.v1",
    entries: [
      { name: "legacy", path: "plugins/pipeline-core/lib/legacy.test.mjs", disposition: "legacy-process-only", reason: REASON },
      { name: "required", path: "plugins/pipeline-core/lib/required.test.mjs", disposition: "required" },
      { name: "scoped-legacy", path: "plugins/pipeline-core/lib/scoped.test.mjs", disposition: "legacy-process-only", reason: REASON },
      { name: "windows-legacy", path: "plugins/pipeline-core/lib/windows.test.mjs", disposition: "legacy-process-only", reason: REASON },
    ],
  };
  write(root, DEFAULT_REGISTRY, `${JSON.stringify(registry, null, 2)}\n`);
  return { root, registry };
}

function git(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

check("VCR01", "the repository registry covers all arrays and pins the observed required-descriptor counts", () => {
  const result = checkVerifyCaseCompletion({ root: REPO_ROOT });
  assert.equal(result.ok, true, result.findings.join("\n"));
  // Immutable R8 baseline: 266 classified identities, registry 273. The
  // complete set diff adds the 17 declarative suites below plus existing CMI,
  // whose real-callback adapter removes its multi-node:test exclusion. No
  // parent classified identity is removed. Windows remains counted (delta 0).
  // The exact baseline identity digest prevents an offsetting removal/addition
  // from satisfying the count; exact delta decisions pin the unchanged classifier.
  const baselineVulnerableCount = 266;
  // Restated 2026-10-22 (QG-04, own commit; ALF-K23): git-null-device-sites-tests, human-guard-override-disjoint-tests,
  // pin-denial-names-a-diagnosis-it-refuses-tests and pin-windows-authority-ancestors-above-repository-are-human-controlled-tests
  // adopted the full completion protocol (each is asserted `required` below). The classifier reads the converted sources: the
  // first two no longer import node:test, so they count as top-level-assertions (same assertion sites); the Windows pin keeps
  // only the root before/after hooks from node:test and no longer registers a test( call, so it is no longer classified
  // vulnerable and leaves this list. No identity is removed from the pinned sets and no other row changes.
  // Added 2026-10-23 (QG-04, own hunk; K102-DESIGN-TRAILER-PIN-REGISTRATION): pin-installed-design-trailer-example-is-rejected-by-git-guard-tests
  // is a Verify registration that was never given a completion-registry row; the conservative classifier reports it
  // `node-test-single` (a regex literal containing a backtick hides its node:test calls from the mask), so it is registered
  // `legacy-process-only` and counted here (+1 classified, registry 357). It is also excluded from the R5 set below (registered after R5).
  // No existing row, assertion or digest is removed or weakened.
  // Added 2026-10-23 (QG-04, own hunk; K118-SUITE-REGISTRATION-STEP): commit-message-policy-administrative-refusal-tests,
  // gitleaks-scratch-clones-exclusion-tests, onboarding-init-machine-plane-reason-tests and
  // pipeline-state-approve-push-chat-catalogue-repair-tests are Verify registrations of the decision round (K98, K103) that were never
  // given a completion-registry row; the conservative classifier reports each `node-test-single`, so each is registered
  // `legacy-process-only` and counted here (+4 classified, registry 361), and excluded from the R5 set below (registered after R5).
  // No existing row, assertion or digest is removed or weakened.
  // Restated 2026-10-23 (QG-04, own hunk; K141-FULL-VERIFY-RED-CLASSIFY, PO decision batch 12 "Four stale VCR01 sites counts and the
  // registration fixture: restate after the sitting"): the sitting added top-level assertions to four converted suites, so the measured
  // `sites` of git-null-device-sites-tests 14 -> 17, session-authority-repair-tests 123 -> 144, slice-queue-cli-tests 109 -> 125 and
  // slice-queue-tests 310 -> 330. Only these four numbers change; names, paths, classifications, the identity digests and the counts
  // 266 / 347 / 361 stay as pinned, and no assertion is weakened.
  // Restated 2026-10-28 (QG-04, own hunk; Toolbox D60 Verify registration): (1) critic-packet-release-tests is a Verify registration with the full
  // completion protocol and a measured top-level sites count of 17; (2) 18 suites registered after the last restatement (architecture-close-disposition-tests
  // ... windows-authority-readiness-tests) were never counted here, so each is added with its measured classification and sites (+18, newlyCounted 82 -> 100
  // incl. the release test) and excluded from the R5 set below; (3) 12 sites counts were outgrown by their suites (the classifier sources are unchanged since
  // 2026-10-16): audit-pack 33->51, critic-course-admission 60->146, critic-dispatch-preflight 158->169, critic-generic-batch 18->66, design-authoring 12->36,
  // devplan-shell-sanctioned-recovery 23->40, guard-dispatch-budget-checkpoint 140->143, guard-dispatch-model 9->19,
  // phoenix-authority-revision-installed-package 10->21, pin-devplan-lane-admits-the-producer-materialize-step 9->16, session-authority-repair 144->229,
  // stop-fanout 89->94; (4) antigravity-topology-refresh-host-tests no longer classifies vulnerable (it adopted the completion protocol), so it is re-added
  // to the retained R8 identity set from its registry row as convertedSinceR8, leaving the pinned 266 and its digest unchanged and not weakened.
  // Arithmetic: 266 retained + 100 newlyCounted - 1 converted = 365 classified; registry 362 -> 386 (361 + 25 rows added since, incl. the release row).
  // Restated 2026-10-31 (QG-04, own hunk; candidate 13): six sites counts were outgrown by their suites, measured on the candidate with the
  // unchanged classifier: agy-item-delivery 33->36, critic-course-admission 259->329, critic-dispatch-preflight 246->314 (N33b adds 18),
  // critic-generic-batch 79->115, guard-dispatch-budget-checkpoint 143->154, slice-queue-cli 125->132. Only these six numbers change;
  // names, paths, classifications, the identity digest and the counts stay as pinned, and no assertion is weakened.
  // Restated 2026-10-31 (candidate 15, own hunk): two sites counts moved with the D223 slices and the Toolbox fixes, measured on the stacked candidate with
  // the unchanged classifier: critic-course-admission 329->334, critic-dispatch-preflight 352->382 (the
  // stack was already at 373 before slice 3, which adds 5, and the N43 follow-up text assertions add 4). Only these two numbers change.
  // Restated 2026-11-01 (candidate 15c, N38): critic-course-admission 334->337 (the delta candidate case adds 3 assertions). Only this number changes.
  // Restated 2026-11-01 (candidate 15c, N44): critic-course-admission 337->343 (the newest-delta-request case adds 6 assertions). Only this number changes.
  // Restated 2026-11-02 (candidate 17, QG-04, own hunk): three sites counts were outgrown by their suites, measured on the applied candidate-17 chain with the
  // unchanged classifier: critic-course-admission 343->349 and critic-dispatch-preflight 382->389 (both already outgrown on the base before the chain),
  // guard-dispatch-budget-checkpoint 154->157 (the budget-grant refusal text cases of w67). Only these three numbers change; names, paths, classifications
  // and the other counts stay as pinned, and no assertion is weakened.
  // Restated 2026-11-02 (candidate 18, QG-04, own hunk): four sites counts were outgrown by their suites, measured on the applied candidate-18 chain with the
  // unchanged classifier: claude-intake-prompt-capture 48->69, critic-dispatch-preflight 389->406, g23-read-help 20->36, po-human-approval-signing-handoff 17->23.
  // Only these four numbers change; names, paths, classifications and the other counts stay as pinned, and no assertion is weakened.
  // Restated 2026-11-04 (candidate 19, QG-04, own hunk; w160): analysis-run-command-admission-tests (w148) registers its ARA001 to ARA003 cases
  // with the completion protocol but never had a completion-registry row or a verify-suites caseCompletion policy, so the real checker reported it
  // VULNERABLE-UNREGISTERED. It now has a `required` row and a policy, is counted here (+1 classified, measured top-level-assertions, 14 sites,
  // registry 388 -> 389) and is excluded from the R5 set below (registered after R5). The sites count of devplan-shell-lane-recovery-tests moves
  // 13 -> 14 (the guard trailer refusal change adds one assertion). Only these numbers change; no assertion is weakened.
  // Restated 2026-11-08 (candidate 20e, QG-04, extension only): four sites counts were outgrown by their suites, measured on the candidate 20e chain with the
  // unchanged classifier: close-path-e2e 89->98, critic-dispatch-preflight 409->488, g23-quoted-pipeline-reads 18->19, guard-dispatch-budget-checkpoint 157->169.
  // Only these four numbers change; names, paths, classifications and the other counts stay as pinned, and no assertion is weakened.
  // Restated 2026-11-08 (split without a module plan, then delivery records, QG-04, extension only): critic-dispatch-preflight 488->508->520, measured with the unchanged classifier; only this number changes.
  // Restated 2026-11-09 (candidate 22, QG-04, extension only): three sites counts were outgrown by their suites, measured on the candidate 22 chain with the unchanged classifier:
  // critic-dispatch-preflight 527->544, critic-generic-batch 119->157, guard-dispatch-budget-checkpoint 169->178. Only these three numbers change and close-path-e2e-tests leaves the list (see its comment).
  // Restated 2026-11-10 (candidate 28, QG-04, extension only): six sites counts were outgrown by their suites, measured on the candidate 28 chain with the unchanged classifier:
  // critic-course-admission 349->353, critic-dispatch-preflight 544->563, devplan-shell-sanctioned-recovery 40->46, g23-read-help 36->51, native-goldfish-host-stop-pair 66->71,
  // windows-authority-readiness 69->76. Only these six numbers change; names, paths, classifications and the other counts stay as pinned, and no assertion is weakened.
  // Restated 2026-11-14 (candidate 29d, QG-04, extension only): five sites counts were outgrown by their suites, measured on the rehearsed candidate 29d chain
  // with the unchanged classifier (three were already stale on the applied 29c chain): critic-dispatch-preflight 587->616 (29c K-30 and 29d cases),
  // devplan-shell-sanctioned-recovery 46->47, pin-denial-names-a-diagnosis-it-refuses 46->47, guard-dispatch-budget-checkpoint 199->200,
  // native-goldfish-host-stop-pair 99->111 (NGSP9E/NGSP9F). Only these five numbers change; names, paths, classifications and the other counts stay as pinned.
  const newlyCounted = [
    ["administrative-commit-policy-tests","plugins/pipeline-core/lib/administrative-commit-policy.test.mjs","top-level-assertions",45],
    ["agy-item-delivery-tests","plugins/pipeline-core/lib/agy-item-delivery.test.mjs","top-level-assertions",36],
    ["analysis-run-command-admission-tests","plugins/pipeline-core/lib/guard/analysis-run-command-admission.test.mjs","top-level-assertions",14],
    ["architecture-close-disposition-tests","plugins/pipeline-core/lib/architecture-close-disposition.test.mjs","top-level-assertions",25], // C72b R1 (QG-04: extension only, measured with the unchanged classifier): 16->25, outgrown by C72
    ["architecture-entry-required-source-tests","harness/scripts/architecture-entry-required-source.test.mjs","top-level-assertions",13],
    ["architecture-prospective-companion-tests","plugins/pipeline-core/lib/architecture-prospective-companion.test.mjs","top-level-assertions",22], // C72b R1 (QG-04: extension only, measured with the unchanged classifier): 21->22
    ["architecture-prospective-materialization-tests","plugins/pipeline-core/lib/architecture-prospective-materialization.test.mjs","top-level-assertions",128], // C76 FV-A (QG-04: extension only, measured with the unchanged classifier on the C75 Full Verify): 87->128, the cases C75 added to this file; before: C72b R1 (QG-04: extension only, measured with the unchanged classifier): 69->87 // cand. 28 (QG-04: extension only, measured): 60->62, the cases the plan gates and the reopen route added; C31b: 62->69, the three-round review chain case (APM020) and its fixture setup
    ["audit-pack-command-admission-tests","plugins/pipeline-core/lib/guard/audit-pack-command-admission.test.mjs","top-level-assertions",30],
    ["audit-pack-tests","plugins/pipeline-core/scripts/audit-pack.test.mjs","top-level-assertions",66], // cand. 60 (QG-04: extension only, measured with the unchanged classifier): 51->66, SBOM close-record cases AUDPK006/AUDPK007
    ["bootstrap-acknowledgement-mode-tests","plugins/pipeline-core/scripts/bootstrap-acknowledgement-mode.test.mjs","top-level-assertions",27], // C81B-W1 (QG-04: extension only, measured with the unchanged classifier): 15->27
    ["bound-design-line-endings-tests","plugins/pipeline-core/lib/bound-design-line-endings.test.mjs","top-level-assertions",22],
    ["c73-guard-follow-ups-tests","plugins/pipeline-core/lib/guard/c73-guard-follow-ups.test.mjs","top-level-assertions",128], // C106 (QG-04: extension only, measured with the unchanged classifier): 118->128; before: C102 (QG-04: extension only, measured with the unchanged classifier): 116->118; before: C79 W1-2 (QG-04: extension only): 112->116, 4 assertions for resume-hint discard and commit-pipeline-owned guard admission; before: C76 FV-A (QG-04: extension only): 67->112; before: C73 G7 (QG-04: extension only): new suite
    ["claude-intake-prompt-capture-tests","plugins/pipeline-core/lib/claude-intake-prompt-capture.test.mjs","top-level-assertions",70], // C72b R1 (QG-04: extension only, measured with the unchanged classifier): 69->70
    ["claude-intake-prompt-hook-tests","plugins/pipeline-core/hooks/claude-intake-prompt-capture.test.mjs","top-level-assertions",25],
    ["claude-intake-reference-admission-tests","plugins/pipeline-core/hooks/claude-intake-reference-admission.test.mjs","top-level-assertions",6],
    ["claude-native-capture-entry-tests","plugins/pipeline-core/hooks/claude-native-capture-entry.test.mjs","top-level-assertions",9],
    ["claude-task-output-read-scope-tests","plugins/pipeline-core/lib/claude-task-output-read-scope.test.mjs","node-test-single",25], // C109 (QG-04: extension only, measured with the unchanged classifier): top-level-assertions 20->node-test-single 25 (C108 3fdd75e60 UID scope test)
    ["claude-task-output-scope-posttool-tests","plugins/pipeline-core/hooks/claude-task-output-scope-posttool.test.mjs","top-level-assertions",29], // C67C S2 (QG-04: extension only, measured with the unchanged classifier): 9->29, outgrown in C66/C67
    ["clone-hook-readiness-rollback-tests","plugins/pipeline-core/scripts/clone-hook-readiness.rollback.test.mjs","top-level-assertions",86],
    // cand. 22 (QG-04, restated): close-path-e2e-tests gained the close-flow walk (two node:test cases), so the classifier no longer reports it `node-test-single`.
    ["codex-critic-actual-baseline-tests","plugins/pipeline-core/scripts/codex-critic-actual-baseline.test.mjs","top-level-assertions",31],
    ["codex-critic-baseline-tests","plugins/pipeline-core/scripts/codex-critic-baseline.test.mjs","top-level-assertions",4],
    ["commit-message-policy-administrative-refusal-tests","plugins/pipeline-core/lib/commit-message-policy-administrative-refusal.test.mjs","node-test-single",3],
    ["critic-course-admission-tests","plugins/pipeline-core/lib/critic-course-admission.test.mjs","top-level-assertions",511], // C102 (QG-04: extension only, measured with the unchanged classifier): 502->511; before: C72b R1 (QG-04: extension only, measured with the unchanged classifier): 494->502; before: C68B (QG-04: extension only, measured with the unchanged classifier): 482->494, outgrown by the C68 integration base 2ee49fdcc and bac2c7c5a (R1 intake, D4/D5/D6 cases); before: cand. 31 (QG-04: extension only, measured with the unchanged classifier): 455->482, the delta-round preparation and registered-invariant cases; before: cand. 30k (QG-04: extension only, measured with the unchanged classifier): 353->455, outgrown since cand. 28
    ["critic-dispatch-preflight-tests","plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs","top-level-assertions",905], // C109 (QG-04: extension only, measured with the unchanged classifier): 894->905 (C107 6839f0388 + C109 80f9f2a3b); before: C102 (QG-04: extension only, measured with the unchanged classifier): 807->894; before: C78 W5b (QG-04: extension only, measured with the unchanged classifier): 802->807 (C78 W5-2); before: C73 (QG-04: extension only, measured with the unchanged classifier): 787->802; before: C72b R1 (QG-04: extension only, measured with the unchanged classifier): 735->787; before: C68B (QG-04: extension only, measured with the unchanged classifier): 732->735, outgrown by the C68 integration base bac2c7c5a (D4/D5/D6); before: C67C S3 (QG-04: extension only, measured): 718->732 (CCI 2f dispatch records and pipeline state excluded); before: C67C S2 (QG-04: extension only, measured): 662->718, outgrown in C66/C67; before: cand. 60 (QG-04: extension only, measured): 656->662 (CDPF127 V4 neutral manifest); before: cand. 31: 654->656; cand. 30k: 616->654; cand. 28: 563->587
    ["critic-generic-batch-tests","plugins/pipeline-core/lib/critic-generic-batch.test.mjs","top-level-assertions",174], // C73 (QG-04: extension only, measured): 171->174; before: C67C S2 (QG-04: extension only, measured): 163->171; before: cand. 30k (QG-04: extension only, measured with the unchanged classifier): 157->163; before: cand. 20 w252 (QG-04: extension only), measured
    // C67C S2 (QG-04): critic-packet-release-tests left this list, not a lost case: C66 CD1 (8f21027a3) added node:test cases to it, so the
    // classifier no longer reports it vulnerable (its 21 pinned sites row is removed; the registry row and the suite stay).
    ["critic-packet-release-tests","plugins/pipeline-core/lib/critic-packet-release.test.mjs","node-test-single",34], // C76 FV-A (QG-04: extension only, measured with the unchanged classifier on the C75 Full Verify): 31->34, the cases C75 added to this file; before: C70 Y1B (2026-11-29, QG-04: measured with the corrected classifier): null -> node-test-single 31. The suite imports `test as nodeTest` and registers its cases through registerTestCaseCompletion; its regex /["':]\/[a-z]|.../u opened a string state in the unflagged mask and hid the one nodeTest call. The registry row stays `required` (it already uses the completion protocol).
    ["current-session-artifact-cross-runner-tests","plugins/pipeline-core/lib/current-session-artifact-cross-runner.test.mjs","top-level-assertions",11],
    ["current-session-artifact-export-tests","plugins/pipeline-core/lib/current-session-artifact-export.test.mjs","top-level-assertions",20],
    ["darwin-native-process-observer-tests","plugins/pipeline-core/lib/darwin-native-process-observer.test.mjs","top-level-assertions",24],
    ["darwin-requester-integration-tests","plugins/pipeline-core/lib/darwin-requester-integration.test.mjs","top-level-assertions",13],
    ["design-approval-command-admission-tests","plugins/pipeline-core/hooks/design-approval-command-admission.test.mjs","top-level-assertions",5],
    ["design-approval-route-tests","plugins/pipeline-core/lib/design-approval-route.test.mjs","top-level-assertions",66],
    ["design-authoring-tests","plugins/pipeline-core/lib/design-authoring.test.mjs","top-level-assertions",81], // C81B-W1 (QG-04: extension only, measured with the unchanged classifier): 67->81; before: cand. 33 (QG-04: extension only, measured with the unchanged classifier): 51->67, the cut-rule and size-fact guidance assertions inside DAU001 and DAU002
    ["design-course-command-admission-tests","plugins/pipeline-core/hooks/design-course-command-admission.test.mjs","top-level-assertions",44],
    ["design-course-coordinator-tests","plugins/pipeline-core/scripts/design-course-coordinator.test.mjs","top-level-assertions",27], // C78 W5b (QG-04: extension only, measured with the unchanged classifier): 12->27 (C78 W3-2); before: C76 FV-A (QG-04: extension only, measured with the unchanged classifier on the C75 Full Verify): 10->12, the cases C75 added to this file; before: C67C S2 (QG-04: extension only, measured): 6->10
    ["design-course-session-tests","plugins/pipeline-core/scripts/design-course-session.test.mjs","top-level-assertions",82], // C76 FV-A (QG-04: extension only, measured with the unchanged classifier on the C75 Full Verify): 66->82, the cases C75 added to this file
    ["design-workflow-candidate-binding-codex-tests","plugins/pipeline-core/lib/design-workflow-candidate-binding-codex.test.mjs","top-level-assertions",16],
    ["design-workflow-candidate-binding-tests","plugins/pipeline-core/lib/design-workflow-candidate-binding.test.mjs","top-level-assertions",13],
    ["design-workflow-package-builder-tests","plugins/pipeline-core/lib/design-workflow-package-builder.test.mjs","top-level-assertions",28],
    ["devplan-shell-lane-recovery-tests","plugins/pipeline-core/lib/guard/devplan-shell-lane-recovery.test.mjs","top-level-assertions",16], // C68B (QG-04: extension only, measured with the unchanged classifier): 14->16, outgrown by the C68 integration base 5f60cec15 (D1/D2/D3)
    ["devplan-shell-sanctioned-recovery-tests","plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs","top-level-assertions",94], // C78 W5b (QG-04: extension only, measured with the unchanged classifier): 78->94 (C78 W2-1/W3-1); before: C73 (QG-04: extension only, measured): 51->78; before: cand. 60 (QG-04: extension only, measured): 47->51
    ["doc-reader-course-budget-tests","harness/scripts/doc-reader-course-budget.test.mjs","top-level-assertions",14], // cand. 60 (QG-04: extension only, measured): 8->14
    ["fanout-governor-tests","plugins/pipeline-core/lib/fanout-governor.test.mjs","top-level-assertions",274], // cand. 60 (QG-04: extension only, measured): 273->274
    ["fanout-ledger-tests","plugins/pipeline-core/lib/fanout-ledger.test.mjs","top-level-assertions",62],
    ["g17-publication-observation-tests","plugins/pipeline-core/lib/g17-publication-observation.test.mjs","top-level-assertions",31],
    ["g23-quoted-pipeline-reads-tests","plugins/pipeline-core/lib/guard/g23-quoted-pipeline-reads.test.mjs","top-level-assertions",33], // C76 FV-A (QG-04: extension only, measured with the unchanged classifier on the C75 Full Verify): 30->33, the cases C75 added to this file; before: cand. 28 (QG-04: extension only, measured): 19->30
    ["g23-read-help-tests","plugins/pipeline-core/lib/guard/g23-read-help.test.mjs","top-level-assertions",109], // C78 W5b (QG-04: extension only, measured with the unchanged classifier): 103->109 (C78 W5-1); before: C76 FV-A (QG-04: extension only, measured with the unchanged classifier on the C75 Full Verify): 96->103, the cases C75 added to this file; before: C73 (QG-04: extension only, measured): 90->96; before: C72b R1 (QG-04: extension only, measured with the unchanged classifier): 51->90
    ["g29-public-handover-admission-tests","plugins/pipeline-core/lib/guard/g29-public-handover-admission.test.mjs","top-level-assertions",3],
    ["g6-aggregate-native-boundaries-tests","plugins/pipeline-core/hooks/g6-aggregate-native-boundaries.test.mjs","top-level-assertions",6],
    ["git-hook-runtime-snapshot-fast-verify-tests","plugins/pipeline-core/lib/git-hook-runtime-snapshot-fast-verify.test.mjs","top-level-assertions",57],
    ["git-null-device-sites-tests","plugins/pipeline-core/lib/git-null-device-sites.test.mjs","top-level-assertions",17],
    ["git-stash-readonly-tests","plugins/pipeline-core/lib/guard/git-stash-readonly.test.mjs","top-level-assertions",7],
    ["gitleaks-repair-ignore-cli-tests","plugins/pipeline-core/scripts/gitleaks-repair-ignore.cli.test.mjs","top-level-assertions",15], // C109 (QG-04: extension only, measured with the unchanged classifier): 13->15 (CL-11 --help/-h in 547340550); before: C68B (QG-04: extension only, measured with the unchanged classifier): 2->13, outgrown by the C68 integration base bac2c7c5a (D4/D5/D6)
    ["gitleaks-scratch-clones-exclusion-tests","plugins/pipeline-core/scripts/security-adapters/gitleaks-scratch-clones-exclusion.test.mjs","node-test-single",5],
    ["governance-scope-win32-acl-tests","plugins/pipeline-core/lib/governance-scope-win32-acl.test.mjs","top-level-assertions",7],
    ["guard-devplan-design-approval-v7-tests","plugins/pipeline-core/hooks/guard-devplan-design-approval-v7.test.mjs","top-level-assertions",18],
    ["guard-dispatch-budget-checkpoint-tests","plugins/pipeline-core/hooks/guard-dispatch-budget-checkpoint.test.mjs","top-level-assertions",275], // cand. 84 (C84-W3B): 271->275; before: cand. 36 (QG-04: extension only, measured with the unchanged classifier): 260->271; before: cand. 33 (QG-04: extension only, measured with the unchanged classifier, C33-FV-RED-B1): 200->260; before: cand. 28 (QG-04: extension only, measured): 178->199, GDBC18 and GDBC19 and the grant text cases
    ["guard-dispatch-model-tests","plugins/pipeline-core/hooks/guard-dispatch-model.test.mjs","top-level-assertions",80],
    ["guard-push-gh-read-search-tests","plugins/pipeline-core/hooks/guard-push-gh-read-search.test.mjs","top-level-assertions",37], // C105 (QG-04: extension only, measured with the unchanged classifier): 34->37 (+GPRS09); before: C103 new suite // C72b R1 (QG-04: extension only, measured with the unchanged classifier): 71->80; before: C68B (QG-04: extension only, measured with the unchanged classifier): 57->71, outgrown by the C67 T35 web-fetch carrier cases (596efc2a6) and the C68 integration base ec6ca4754; before: C67C S2 (QG-04: extension only, measured): 42->57, outgrown in C66/C67; before: cand. 30k (QG-04: extension only, measured with the unchanged classifier): 25->42; before: W7-R7 (QG-04): 19->25, the restated GDM04/GDM05 (dc8204a28) carry more assertion sites; classifier unchanged
    // cand. 21 (QG-04, restated): guard-grep-max-count-read-tests gained the C21 context-flag case (two node:test cases), so the classifier no longer reports it `node-test-single`.
    ["hardened-private-directory-install-tests","plugins/pipeline-core/lib/hardened-private-directory.install.test.mjs","top-level-assertions",6],
    ["human-guard-override-disjoint-tests","plugins/pipeline-core/lib/human-guard-override-disjoint.test.mjs","top-level-assertions",58], // W7-R7 (QG-04): 57->58, the restated HGOD005/HGOD011 (c206f3370) assert the denial-drift code; classifier unchanged
    ["install-agy-inline-candidate-tests","plugins/pipeline-core/install-agy.inline-candidate.test.mjs","top-level-assertions",54],
    ["install-snapshot-progress-tests","plugins/pipeline-core/scripts/install-snapshot-progress.test.mjs","top-level-assertions",17],
    ["installed-bootstrap-import-closure-tests","plugins/pipeline-core/scripts/installed-bootstrap-import-closure.test.mjs","top-level-assertions",17],
    ["installed-plugin-attestation-inline-action-tests","plugins/pipeline-core/scripts/installed-plugin-attestation-inline-action.test.mjs","top-level-assertions",28],
    ["mid-session-hook-refresh-tests","plugins/pipeline-core/scripts/mid-session-hook-refresh.test.mjs","top-level-assertions",30], // cand. 30j/30k (QG-04: extension only, measured with the unchanged classifier): 21->30, MSH003 (which tree the refresh rebinds to) and the pre-existing growth
    ["model-family-approval-request-tests","plugins/pipeline-core/scripts/model-family-approval-request.test.mjs","top-level-assertions",49],
    ["native-goldfish-host-parallel-admission-tests","plugins/pipeline-core/lib/native-goldfish-host-parallel-admission.test.mjs","top-level-assertions",29], // cand. 19i w236/w240 (QG-04: extension only): new suite, measured with the unchanged classifier
    ["native-goldfish-host-parallel-stops-tests","plugins/pipeline-core/lib/native-goldfish-host-parallel-stops.test.mjs","top-level-assertions",77], // C74 W9 (QG-04: extension only): 61 -> 77, the two new cases NGPS1C and NGPS1D (early-phase release marker); C74 W2 (QG-04: extension only): 58 -> 61, the new NGPS6 case; C73b N1: 54 -> 58, the new NGPS5 case; before: C73 G12a new suite, measured with the unchanged classifier
    ["native-goldfish-host-state-fanout-tests","plugins/pipeline-core/lib/native-goldfish-host-state-fanout.test.mjs","top-level-assertions",115], // C76 FV-A (QG-04: extension only, measured with the unchanged classifier on the C75 Full Verify): 97->115, the cases C75 added to this file; before: C72b R1 (QG-04: extension only, measured with the unchanged classifier): 89->97; before: C67C S2 (QG-04: extension only, measured): 82->89; before: cand. 21 (QG-04: extension only): NGFO01 gained the bounded Windows race retry; cand. 20 w252 G20-4 release retry cases (QG-04: extension only), measured; cand. 19l w250 (QG-04: extension only): NGFO01 gained the binding-change retry and terminal-round cases, measured with the unchanged classifier
    ["native-goldfish-host-stop-pair-tests","plugins/pipeline-core/lib/native-goldfish-host-stop-pair.test.mjs","top-level-assertions",166], // C73 (QG-04: extension only, measured): 163->166; before: C72b R1 (QG-04: extension only, measured with the unchanged classifier): 115->163, outgrown by C72 and the C72b F1 cases; before: cand. 30k (QG-04: extension only, measured with the unchanged classifier): 111->115, NGSPK14A (an unsettled sibling keeps refusing by name); before: cand. 28 (QG-04: extension only, measured): 71->99, NGSP2R and NGSP9C2-NGSP9C4 (the recovery route and the mixed history); before: cand. 19j w242/w244, 19k w245/w246 (QG-04: extension only): new suite, measured with the unchanged classifier; 19k added NGSP6-NGSP9D
    ["native-goldfish-host-stop-read-scope-tests","plugins/pipeline-core/lib/native-goldfish-host-stop-read-scope.test.mjs","top-level-assertions",46], // cand. 19i w237/w240 (QG-04: extension only): new suite, measured with the unchanged classifier
    ["native-platform-process-observer-tests","plugins/pipeline-core/lib/native-platform-process-observer.test.mjs","top-level-assertions",20],
    ["onboarding-greenfield-walk-tests","plugins/pipeline-core/lib/onboarding-greenfield-walk.test.mjs","top-level-assertions",16],
    ["onboarding-init-machine-plane-reason-tests","plugins/pipeline-core/scripts/onboarding-init-machine-plane-reason.test.mjs","node-test-single",4],
    ["passive-read-credential-follow-tests","plugins/pipeline-core/lib/passive-read-credential-follow.test.mjs","top-level-assertions",25], // C102 (QG-04: extension only, measured with the unchanged classifier): 23->25
    ["phoenix-authority-revision-installed-package-tests","plugins/pipeline-core/scripts/phoenix-authority-revision-installed-package.test.mjs","top-level-assertions",21],
    ["pin-denial-names-a-diagnosis-it-refuses-tests","plugins/pipeline-core/lib/pins/denial-names-a-diagnosis-it-refuses.test.mjs","top-level-assertions",50], // C67C S2 (QG-04: extension only, measured): 47->50 (the three assertions of DND015); before: cand. 20 G20-20 DND014 (QG-04: extension only), measured
    ["pin-devplan-lane-admits-the-producer-materialize-step-tests","plugins/pipeline-core/lib/pins/devplan-lane-admits-the-producer-materialize-step.test.mjs","top-level-assertions",16],
    // C70 Y1B (2026-11-29, QG-04: measured with the corrected classifier): pin-installed-design-trailer-example-is-rejected-by-git-guard-tests left this list
    // (node-test-single 60 -> null). Its regex literals with an apostrophe or backtick hid all but one node:test call from the unflagged mask; with regex literals masked it
    // shows two or more node:test calls and is not classified vulnerable. The registry row stays legacy-process-only (the suite has not adopted the completion protocol) and the suite is
    // already excluded from the R5 set (registered after R5), so no identity pin moves for it.
    ["pipeline-state-approve-push-chat-catalogue-repair-tests","plugins/pipeline-core/scripts/pipeline-state-approve-push-chat-catalogue-repair.test.mjs","node-test-single",13],
    ["pipeline-state-calibration-recovery-tests","plugins/pipeline-core/scripts/pipeline-state-calibration-recovery.test.mjs","top-level-assertions",69],
    ["plan-reopen-current-action-tests","harness/scripts/plan-reopen-current-action.test.mjs","top-level-assertions",27],
    ["po-human-approval-signing-handoff-tests","plugins/pipeline-core/scripts/po-human-approval.signing-handoff.test.mjs","top-level-assertions",27],
    ["pr-merge-core-tests","plugins/pipeline-core/lib/pr-merge-core.test.mjs","top-level-assertions",131], // C103 (QG-04: extension only, measured with the unchanged classifier): new suite
    ["pr-merge-executor-tests","plugins/pipeline-core/scripts/pr-merge-executor.test.mjs","top-level-assertions",109], // C105-S5 (QG-04: extension only, measured with the unchanged classifier): 99->109 (C104-S1); before: C103: new suite
    ["project-onboarding-foreign-residue-tests","plugins/pipeline-core/lib/project-onboarding-foreign-residue.test.mjs","top-level-assertions",13],
    ["project-onboarding-foreign-residue-unit-tests","plugins/pipeline-core/lib/project-onboarding-foreign-residue-unit.test.mjs","top-level-assertions",15],
    ["project-onboarding-temp-root-tests","plugins/pipeline-core/lib/project-onboarding-temp-root.test.mjs","top-level-assertions",20],
    ["public-handover-duty-tests","plugins/pipeline-core/lib/public-handover-duty.test.mjs","top-level-assertions",72],
    ["publication-guard-candidate-tests","plugins/pipeline-core/scripts/publication-guard-candidate.test.mjs","top-level-assertions",21],
    ["publication-review-requirement-tests","plugins/pipeline-core/lib/publication-review-requirement.test.mjs","top-level-assertions",91], // C102 (QG-04: extension only, measured with the unchanged classifier): 67->91; before: C92-FV (QG-04: extension only, measured with the unchanged classifier): 56->67 (cases added in C91); before: C84-W4-MINI-REPORT-ONLY-RIGOR: 52->56; C83-W2D: 31->52; C82-W2: 19->31; C81B-W1: 11->19
    ["runtime-handover-projection-tests","plugins/pipeline-core/lib/runtime-handover-projection.test.mjs","top-level-assertions",8],
    ["runtime-handover-projection-win-path-tests","plugins/pipeline-core/lib/runtime-handover-projection.win-path.test.mjs","top-level-assertions",2],
    ["runtime-handover-writer-tests","plugins/pipeline-core/scripts/runtime-handover-writer.test.mjs","top-level-assertions",14],
    ["schema-lite-alternatives-tests","plugins/pipeline-core/lib/schema-lite-alternatives.test.mjs","top-level-assertions",49],
    ["scratch-package-staging-tests","plugins/pipeline-core/lib/scratch-package-staging.test.mjs","top-level-assertions",42],
    ["security-scan-large-inventory-tests","plugins/pipeline-core/scripts/security-scan-large-inventory.test.mjs","node-test-single",4],
    // C72b R1 (QG-04: measured with the unchanged classifier): session-authority-repair-tests now registers its cases with the completion protocol and no longer classifies vulnerable, so it leaves this list (its registry row is `required`, asserted at the end). Former row, history: C67C S2 (QG-04: extension only, measured): 375->415; before: cand. 33 (QG-04: extension only, measured with the unchanged classifier, C33-FV-RED-B1): 345->375; before: cand. 30k (QG-04: extension only, measured with the unchanged classifier): 329->345, outgrown since cand. 28; before: cand. 28 (QG-04: extension only, measured): 326->329; before: cand. 21 (QG-04: restated, measured): 324->326, two cases added in 20j; cand. 19g (QG-04: extension only): 295->319, the four cross-process memo cases SAS21-SAS24; cand. 19h w235: 319->324, SAS25 (byte-less observations persisted)
    ["shared-pool-bounds-tests","plugins/pipeline-core/lib/shared-pool-bounds.test.mjs","top-level-assertions",4],
    ["shared-pool-occupancy-tests","plugins/pipeline-core/lib/shared-pool-occupancy.test.mjs","top-level-assertions",19],
    ["shell-grammar-capability-placement-tests","harness/scripts/shell-grammar-capability-placement.test.mjs","top-level-assertions",22], // cand. 33 (QG-04: extension only, measured with the unchanged classifier, C33-FV-RED-B1): 21->22
    ["signed-quality-package-single-link-tests","plugins/pipeline-core/lib/signed-quality-package-single-link.test.mjs","top-level-assertions",28],
    ["signed-spec-descriptor-tests","plugins/pipeline-core/lib/signed-spec-descriptor.test.mjs","top-level-assertions",28], // C72b R1 (QG-04: extension only, measured with the unchanged classifier): 26->28
    ["slice-queue-cli-tests","plugins/pipeline-core/scripts/slice-queue.test.mjs","top-level-assertions",373], // C92-FV (QG-04: extension only, measured with the unchanged classifier): 349->373 (cases added in C89-C91); before: C81B-W1: 358->349; C76 FV-A: 332->358; C74 W4b: 329->332; C72b R1: 270->329; C70 V: 250->270; C69 I1: 241->250; C68B: 207->241; C67C S2: 197->207; cand. 33: 132->197
    ["slice-queue-tests","plugins/pipeline-core/lib/slice-queue.test.mjs","top-level-assertions",385], // C81B-W1 (QG-04: extension only, measured with the unchanged classifier): 384->385; before: C76 FV-A (QG-04: extension only, measured with the unchanged classifier on the C75 Full Verify): 380->384, the cases C75 added to this file; before: C72b R1 (QG-04: extension only, measured with the unchanged classifier): 356->380; before: C68B (QG-04: extension only, measured with the unchanged classifier): 330->356, outgrown by the C68 integration base c20789b27 (D17/D18)
    ["stop-fanout-tests","plugins/pipeline-core/hooks/stop-fanout.test.mjs","top-level-assertions",96], // cand. 60 (QG-04: extension only, measured): 94->96
    ["verify-case-completion-augmentation-policy-tests","harness/scripts/check-verify-case-completion-augmentation-policy.test.mjs","top-level-assertions",8],
    ["verify-run-record-tests","plugins/pipeline-core/lib/verify-run-record.test.mjs","top-level-assertions",24],
    ["windows-authority-readiness-tests","plugins/pipeline-core/lib/windows-authority-readiness.test.mjs","top-level-assertions",88], // C68B (QG-04: extension only, measured with the unchanged classifier): 76->88, outgrown by the C68 integration base 5f60cec15 (D1/D2/D3)
  ];
  const registry = JSON.parse(readFileSync(join(REPO_ROOT, DEFAULT_REGISTRY), "utf8"));
  const classified = registry.entries.flatMap((entry) => {
    const decision = classifyVulnerableSuite(readFileSync(join(REPO_ROOT, entry.path), "utf8"));
    return decision === null ? [] : [[entry.name, entry.path, decision.classification, decision.sites]];
  }).sort((left, right) => left[0].localeCompare(right[0]));
  const addedNames = new Set(newlyCounted.map((entry) => entry[0]));
  assert.deepEqual(classified.filter((entry) => addedNames.has(entry[0])), newlyCounted);
  // cand. 20 w252 (QG-04, extension only): pipeline-state-approve-announce-tests gained the G20-32 cases (three node:test cases), so the
  // classifier no longer reports it `node-test-single`; it is re-added to the retained R8 identity set from its registry row exactly like
  // antigravity-topology-refresh-host-tests, leaving the pinned 266 and its digest unchanged.
  // cand. 20e (QG-04, extension only): onboarding-consent-mark-tests gained the G20-45 case (two node:test cases), so the classifier no longer reports it `node-test-single`
  // (measured: re-adding exactly this row restores the pinned digest); re-added the same way, 266 and the digest stay pinned.
  // C70 Y1B (2026-11-29, QG-04: measured with the corrected classifier): codex-isolated-critic-contract-tests no longer classifies vulnerable (node-test-single 92 -> null):
  // an apostrophe inside a regex literal opened a string state in the unflagged mask and hid its node:test calls, so it showed one call; with regex literals masked it shows
  // two or more. It is re-added from its registry row (legacy-process-only, unchanged) exactly like the three before it, so the pinned 266 and its digest stay unchanged.
  // Counts: 266 retained + newlyCounted (the pin-installed row leaves and the critic-packet-release row enters, so the length was unchanged; C72b R1: the session-authority-repair row leaves) - 4 converted = 365 classified.
  // C79 W1-1 (QG-04, extension only): model-role-bootstrap-tests gained the MAC18-5 node:test cases, so the classifier no longer reports it `node-test-single`; re-added from its registry row so the pinned 266 and its digest stay unchanged.
  const convertedSinceR8 = ["antigravity-topology-refresh-host-tests", "pipeline-state-approve-announce-tests", "onboarding-consent-mark-tests", "codex-isolated-critic-contract-tests", "model-role-bootstrap-tests"];
  const retainedIdentities = [
    ...classified.filter((entry) => !addedNames.has(entry[0])).map(([name, path]) => [name, path]),
    ...convertedSinceR8.map((name) => [name, registry.entries.find((entry) => entry.name === name).path]),
  ].sort((left, right) => left[0].localeCompare(right[0]));
  assert.equal(retainedIdentities.length, baselineVulnerableCount);
  assert.equal(createHash("sha256").update(JSON.stringify(retainedIdentities)).digest("hex"),
    "e7fa11eb9b8a508827f777ca5263573bc68c48675817a9f55aac67fd6b3a68d7",
    "the complete R8 classified identity set must remain present");
  assert.equal(result.vulnerableCount, baselineVulnerableCount + newlyCounted.length - convertedSinceR8.length);
  assert.equal(classified.length, result.vulnerableCount,
    "all classified Verify registrations must have a completion-registry row");
  assert.equal(result.registryCount, 400); // C103 (QG-04: extension only): 397 -> 400 (+3 new required rows: guard-push-gh-read-search-tests, pr-merge-core-tests, pr-merge-executor-tests); // C74 W8 (QG-04: extension only): 395 -> 397, the legacy-process-only row critical-action-authorization-tests is replaced by the three topic rows critical-action-authorization-{push,deploy-residual,closed-feature}-tests (83 cases kept exactly once); before: C73 FB (QG-04: extension only): 393 -> 395, the required rows c73-guard-follow-ups-tests and native-goldfish-host-parallel-stops-tests; before: cand. 19i w240 (QG-04: extension only): 389 -> 391, the two new required rows of w236 and w237; cand. 19j w244: 391 -> 392, the new required row of w242; cand. 20b: 392 -> 393, the legacy-process-only row close-path-e2e-tests of candidate 20 step 54
  // Restated 2026-10-22 (QG-04, own commit): the R5 identity set (284, digest below) is unchanged. Suites registered
  // after R5 are excluded by name, and the R5 members that have since adopted the full completion protocol (no longer
  // classified vulnerable; each is asserted `required` below) are re-added from their registry rows, so the digest
  // still covers every original R5 identity and nothing was removed from the pin.
  const addedAfterR5 = new Set([
    "administrative-commit-policy-tests",
    "agy-item-delivery-tests",
    "analysis-run-command-admission-tests",
    "architecture-entry-required-source-tests",
    "architecture-prospective-companion-tests",
    "architecture-prospective-materialization-tests",
    "bootstrap-acknowledgement-mode-tests",
    "c73-guard-follow-ups-tests", // C73: new required row
    "clone-hook-readiness-rollback-tests",
    "close-path-e2e-tests", // cand. 20b: registered in candidate 20 step 54
    "commit-message-policy-administrative-refusal-tests",
    "critic-course-admission-tests",
    "critic-dispatch-preflight-tests",
    "critic-generic-batch-tests",
    "critic-packet-release-tests",
    "darwin-native-process-observer-tests",
    "darwin-requester-integration-tests",
    "design-approval-command-admission-tests",
    "design-approval-route-tests",
    "design-workflow-candidate-binding-codex-tests",
    "design-workflow-candidate-binding-tests",
    "devplan-shell-lane-recovery-tests",
    "devplan-shell-sanctioned-recovery-tests",
    "doc-reader-course-budget-tests",
    "fanout-governor-tests",
    "fanout-ledger-tests",
    "git-hook-runtime-snapshot-fast-verify-tests",
    "git-null-device-sites-tests",
    "git-stash-readonly-tests",
    "gitleaks-repair-ignore-cli-tests",
    "gitleaks-scratch-clones-exclusion-tests",
    "governance-scope-win32-acl-tests",
    "guard-devplan-design-approval-v7-tests",
    "guard-dispatch-budget-checkpoint-tests",
    "guard-dispatch-model-tests",
    "hardened-private-directory-install-tests",
    "human-guard-override-disjoint-tests",
    "install-agy-inline-candidate-tests",
    "installed-bootstrap-import-closure-tests",
    "installed-plugin-attestation-inline-action-tests",
    "native-goldfish-host-parallel-admission-tests",
    "native-goldfish-host-parallel-stops-tests", // C73: new required row
    "native-goldfish-host-state-fanout-tests",
    "native-goldfish-host-stop-pair-tests",
    "native-goldfish-host-stop-read-scope-tests",
    "native-platform-process-observer-tests",
    "onboarding-greenfield-walk-tests",
    "onboarding-init-machine-plane-reason-tests",
    "passive-read-credential-follow-tests",
    "phoenix-authority-revision-installed-package-tests",
    "pin-denial-names-a-diagnosis-it-refuses-tests",
    "pin-devplan-lane-admits-the-producer-materialize-step-tests",
    "pin-installed-design-trailer-example-is-rejected-by-git-guard-tests",
    "pin-windows-authority-ancestors-above-repository-are-human-controlled-tests",
    "pipeline-state-approve-push-chat-catalogue-repair-tests",
    "plan-reopen-current-action-tests",
    "project-onboarding-foreign-residue-tests",
    "project-onboarding-foreign-residue-unit-tests",
    "project-onboarding-temp-root-tests",
    "runtime-handover-projection-win-path-tests",
    "schema-lite-alternatives-tests",
    "scratch-package-staging-tests",
    "session-authority-repair-tests",
    "shared-pool-bounds-tests",
    "shared-pool-occupancy-tests",
    "shell-grammar-capability-placement-tests",
    "signed-quality-package-single-link-tests",
    "signed-spec-descriptor-tests",
    "slice-queue-cli-tests",
    "slice-queue-tests",
    "stop-fanout-tests",
    "architecture-close-disposition-tests",
    "audit-pack-command-admission-tests",
    "codex-critic-actual-baseline-tests",
    "codex-critic-baseline-tests",
    "current-session-artifact-cross-runner-tests",
    "current-session-artifact-export-tests",
    "g17-publication-observation-tests",
    "g23-quoted-pipeline-reads-tests",
    "g23-read-help-tests",
    "g29-public-handover-admission-tests",
    "g6-aggregate-native-boundaries-tests",
    "guard-grep-max-count-read-tests",
    "security-scan-large-inventory-tests",
    "mid-session-hook-refresh-tests",
    "pipeline-state-calibration-recovery-tests",
    "po-human-approval-signing-handoff-tests",
    "public-handover-duty-tests",
    "publication-guard-candidate-tests",
    "publication-review-requirement-tests",
    "windows-authority-readiness-tests",
    "verify-case-completion-augmentation-policy-tests",
    "verify-run-record-tests",
    "guard-push-gh-read-search-tests",
    "pr-merge-core-tests",
    "pr-merge-executor-tests"
  ]);
  // Restated 2026-10-28 (QG-04): antigravity-topology-refresh-host-tests adopted the completion protocol and no longer classifies vulnerable;
  // re-added from its registry row like the two before it, so the R5 set (284) and its digest stay unchanged.
  // cand. 20 w252 (QG-04, extension only): pipeline-state-approve-announce-tests converted by the G20-32 cases, re-added like the others.
  // cand. 20e (QG-04, extension only): onboarding-consent-mark-tests converted by the G20-45 cases (a second node:test case), re-added like the others.
  // C70 Y1B (2026-11-29, QG-04): codex-isolated-critic-contract-tests (an R5 member) no longer classifies vulnerable (see convertedSinceR8), re-added from its registry row.
  // C79 W1-1 (QG-04, extension only): model-role-bootstrap-tests converted by the MAC18-5 node:test cases (see convertedSinceR8), re-added from its registry row.
  const convertedSinceR5 = ["antigravity-topology-refresh-host-tests","clone-hook-readiness-tests","codex-isolated-critic-contract-tests","commit-msg-hook-install-tests","model-role-bootstrap-tests","onboarding-consent-mark-tests","pipeline-state-approve-announce-tests"];
  const retainedR5Identities = [
    ...classified.filter((entry) => entry[0] !== "design-course-command-admission-tests" && !addedAfterR5.has(entry[0])).map(([suite, path]) => [suite, path]),
    ...convertedSinceR5.map((name) => [name, registry.entries.find((entry) => entry.name === name).path]),
  ].sort((left, right) => left[0].localeCompare(right[0]));
  assert.equal(retainedR5Identities.length, 284);
  assert.equal(createHash("sha256").update(JSON.stringify(retainedR5Identities)).digest("hex"),
    "6c3831697a81eaf09de71bec3f4c682757415800029cf5589f8c4fc04232389b", "the complete R5 classified identity set must remain present");
  for (const name of [
    "commit-msg-hook-install-tests",
    "claude-task-output-read-scope-tests",
    "claude-task-output-scope-posttool-tests",
    "audit-pack-tests",
    "clone-hook-readiness-tests",
    "design-authoring-tests",
    "install-snapshot-progress-tests",
    "model-family-approval-request-tests",
    "claude-intake-prompt-capture-tests",
    "claude-intake-prompt-hook-tests",
    "bound-design-line-endings-tests",
    "claude-native-capture-entry-tests",
    "runtime-handover-projection-tests",
    "runtime-handover-writer-tests",
    "claude-intake-reference-admission-tests",
    "design-workflow-package-builder-tests",
    "design-course-command-admission-tests",
    "design-course-coordinator-tests",
    "design-course-session-tests",
    "git-null-device-sites-tests",
    "human-guard-override-disjoint-tests",
    "pin-denial-names-a-diagnosis-it-refuses-tests",
    "pin-windows-authority-ancestors-above-repository-are-human-controlled-tests",
    "session-authority-repair-tests", // C72b R1: converted to the completion protocol
    "guard-push-gh-read-search-tests",
    "pr-merge-core-tests",
    "pr-merge-executor-tests",
  ]) assert.equal(registry.entries.find((entry) => entry.name === name)?.disposition, "required", name);
});

check("VCR02", "the closed classifier distinguishes vulnerable and separately registered cases", () => {
  assert.equal(classifyVulnerableSuite(LEGACY)?.classification, "throwing-check-wrapper");
  assert.equal(classifyVulnerableSuite(TOP_LEVEL)?.classification, "top-level-assertions");
  assert.equal(classifyVulnerableSuite(REQUIRED), null);
  const regexFixture = fixture();
  try {
    const requiredWithRegexBrace = REQUIRED.replace(
      "registerTestCaseCompletion({",
      'assert.match("POST_COMPACT_REGROUND {", /^POST_COMPACT_REGROUND \\{/);\nregisterTestCaseCompletion({',
    );
    write(regexFixture.root, "plugins/pipeline-core/lib/required.test.mjs", requiredWithRegexBrace);
    const result = checkVerifyCaseCompletion({ root: regexFixture.root });
    assert.equal(result.ok, true, result.findings.join("\n"));
    assert.equal(
      result.findings.some((finding) => finding.includes("REQUIRED-PROTOCOL required")),
      false,
      "a regex brace before a genuine top-level registration must not hide its protocol",
    );
    // C70 Y1B (AC-264): an apostrophe inside a regex literal in a registered case must not swallow the registration envelope.
    const requiredWithRegexApostrophe = REQUIRED.replace(
      "assert.equal(1, 1);",
      "assert.match(\"it's\", /it's/u);",
    );
    assert.notEqual(requiredWithRegexApostrophe, REQUIRED);
    write(regexFixture.root, "plugins/pipeline-core/lib/required.test.mjs", requiredWithRegexApostrophe);
    const apostropheResult = checkVerifyCaseCompletion({ root: regexFixture.root });
    assert.equal(apostropheResult.ok, true, apostropheResult.findings.join("\n"));
  } finally {
    rmSync(regexFixture.root, { recursive: true, force: true });
  }
  const mixed = `import { test as roundLTest } from "node:test";
import assert from "node:assert/strict";
roundLTest("native one", () => assert.equal(1, 1));
roundLTest("native two", () => assert.equal(2, 2));
function check(name, fn) { fn(); }
check("legacy one", () => assert.equal(1, 1));
check("legacy two", () => assert.equal(2, 2));
`;
  assert.equal(classifyVulnerableSuite(mixed)?.classification, "throwing-check-wrapper");
  const runWrapper = mixed.replace(/function check/g, "function run").replace(/^check\(/gmu, "run(");
  assert.equal(classifyVulnerableSuite(runWrapper)?.classification, "throwing-check-wrapper");
  const methods = `import { test as roundLTest } from "node:test";
import assert from "node:assert/strict";
roundLTest("native one", () => assert.equal(1, 1));
roundLTest("native two", () => assert.equal(2, 2));
registry.test("method one");
registry.test("method two");
`;
  assert.equal(classifyVulnerableSuite(methods), null, "method .test calls are not node:test registrations");
  // C70 Y1B (AC-264): an apostrophe inside a regex literal must not open a string state that swallows the second test( call.
  const regexApostrophe = `import { test } from "node:test";
import assert from "node:assert/strict";
test("one", () => assert.match("must name the project's own test command", /must name the project's own test command/u));
test("two", () => assert.equal(2, 2));
`;
  assert.equal(classifyVulnerableSuite(regexApostrophe), null, "a regex literal with an apostrophe must not hide the second node:test call");
  // C73 (AC-264): a pin that wraps its node:test import with gatedTestFunction registers its cases through the wrapper binding.
  const gatedPin = `import rawTest from "node:test";
import assert from "node:assert/strict";
const test = gatedTestFunction(sourceCheckoutGate(root, ["roles/goldfish.md"]), rawTest);
test("one", () => assert.equal(1, 1));
test("two", () => assert.equal(2, 2));
rawTest("ungated mirror", () => { assert.equal(3, 3); assert.equal(4, 4); });
`;
  assert.equal(classifyVulnerableSuite(gatedPin), null, "cases registered through a gatedTestFunction binding count as node:test calls");
  assert.equal(
    classifyVulnerableSuite(readFileSync(join(REPO_ROOT, "harness/scripts/print-verify-failures.test.mjs"), "utf8"))?.classification,
    "throwing-check-wrapper",
    "the mixed reporter suite that exposed this gap remains in the inventory",
  );
  const context = fixture();
  const result = checkVerifyCaseCompletion({ root: context.root });
  assert.equal(result.ok, true, result.findings.join("\n"));
  assert.equal(result.registeredCount, 4);
  assert.equal(result.vulnerableCount, 3, "scoped and Windows arrays must be scanned too");
});

check("VCR03", "missing, new, duplicate, and stale registry entries fail closed", () => {
  const context = fixture();
  context.registry.entries = context.registry.entries.filter((entry) => entry.name !== "scoped-legacy");
  context.registry.entries.push({ name: "legacy", path: "plugins/pipeline-core/lib/legacy.test.mjs", disposition: "legacy-process-only", reason: REASON });
  context.registry.entries.push({ name: "gone", path: "plugins/pipeline-core/lib/gone.test.mjs", disposition: "required" });
  write(context.root, DEFAULT_REGISTRY, `${JSON.stringify(context.registry)}\n`);
  const result = checkVerifyCaseCompletion({ root: context.root });
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((finding) => finding.startsWith("VULNERABLE-UNREGISTERED scoped-legacy")));
  assert.ok(result.findings.some((finding) => finding.startsWith("REGISTRY-DUPLICATE legacy")));
  assert.ok(result.findings.some((finding) => finding.startsWith("REGISTRY-STALE gone")));
});

check("VCR04", "unknown fields and missing backlog reasons cannot widen the registry", () => {
  const context = fixture();
  context.registry.entries[0].extra = true;
  context.registry.entries[0].reason = "docs/not-a-backlog-item.md";
  write(context.root, DEFAULT_REGISTRY, `${JSON.stringify(context.registry)}\n`);
  const result = checkVerifyCaseCompletion({ root: context.root });
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((finding) => finding.startsWith("REGISTRY-SHAPE registry entry 0")));
  assert.ok(result.findings.some((finding) => finding.startsWith("REGISTRY-REASON registry entry 0")));
});

check("VCR05", "a touched legacy suite must migrate in the same candidate", () => {
  const context = fixture();
  const red = checkVerifyCaseCompletion({ root: context.root, changedPaths: ["plugins/pipeline-core/lib/legacy.test.mjs"] });
  assert.equal(red.ok, false);
  assert.ok(red.findings.includes("LEGACY-TOUCHED legacy must migrate to required in the same candidate"));
  context.registry.entries[0] = { name: "legacy", path: "plugins/pipeline-core/lib/legacy.test.mjs", disposition: "required" };
  write(context.root, "plugins/pipeline-core/lib/legacy.test.mjs", REQUIRED);
  requireLegacyVerifyPolicy(context.root);
  write(context.root, DEFAULT_REGISTRY, `${JSON.stringify(context.registry)}\n`);
  const green = checkVerifyCaseCompletion({ root: context.root, changedPaths: ["plugins/pipeline-core/lib/legacy.test.mjs"] });
  assert.equal(green.ok, true, green.findings.join("\n"));
});

check("VCR06", "base/candidate mode reads the candidate registry and enforces same-candidate migration", () => {
  const context = fixture();
  git(context.root, ["init", "-q"]);
  git(context.root, ["config", "user.email", "fixture@example.invalid"]);
  git(context.root, ["config", "user.name", "Fixture"]);
  git(context.root, ["add", "."]);
  git(context.root, ["commit", "-qm", "base"]);
  const base = git(context.root, ["rev-parse", "HEAD"]);
  write(context.root, "plugins/pipeline-core/lib/legacy.test.mjs", `${LEGACY}\n// touched\n`);
  git(context.root, ["add", "."]);
  git(context.root, ["commit", "-qm", "touch legacy"]);
  const legacyCandidate = git(context.root, ["rev-parse", "HEAD"]);
  const red = checkVerifyCaseCompletion({ root: context.root, base, candidate: legacyCandidate });
  assert.equal(red.ok, false);
  assert.ok(red.findings.some((finding) => finding.startsWith("LEGACY-TOUCHED legacy")));

  context.registry.entries[0] = { name: "legacy", path: "plugins/pipeline-core/lib/legacy.test.mjs", disposition: "required" };
  write(context.root, "plugins/pipeline-core/lib/legacy.test.mjs", REQUIRED);
  requireLegacyVerifyPolicy(context.root);
  write(context.root, DEFAULT_REGISTRY, `${JSON.stringify(context.registry)}\n`);
  git(context.root, ["add", "."]);
  git(context.root, ["commit", "-qm", "migrate registry"]);
  const requiredCandidate = git(context.root, ["rev-parse", "HEAD"]);
  const green = checkVerifyCaseCompletion({ root: context.root, base, candidate: requiredCandidate });
  assert.equal(green.ok, true, green.findings.join("\n"));
});

check("VCR07", "required needs both the suite protocol and the Verify-side completion policy", () => {
  const context = fixture();
  write(context.root, "plugins/pipeline-core/lib/required.test.mjs", FALSE_REQUIRED);
  const result = checkVerifyCaseCompletion({ root: context.root });
  assert.equal(result.ok, false);
  assert.ok(result.findings.includes("REQUIRED-PROTOCOL required does not import and invoke registerTestCaseCompletion"));

  write(context.root, "plugins/pipeline-core/lib/required.test.mjs", REQUIRED);
  const verifyPath = "harness/scripts/verify.mjs";
  const verify = readFileSync(join(context.root, verifyPath), "utf8");
  const withoutPolicy = verify.replace(', caseCompletion: { schema: "pipeline.verify-case-completion-policy.v1", caseIds: ["case-one"], maxBytes: 4096 }', "");
  assert.notEqual(withoutPolicy, verify);
  write(context.root, verifyPath, withoutPolicy);
  const missingPolicy = checkVerifyCaseCompletion({ root: context.root });
  assert.equal(missingPolicy.ok, false);
  assert.ok(missingPolicy.findings.includes("REQUIRED-VERIFY-POLICY required has no Verify caseCompletion policy"));

  for (const nullish of ["null", "undefined", "(null)", "(undefined)", "null ?? {}", "{ ...runtimePolicy }", "{ ...undefined }"]){
    write(context.root, verifyPath, verify.replace(/caseCompletion:\s*\{[^}]+\}/u, `caseCompletion: ${nullish}`));
    const nullishPolicy = checkVerifyCaseCompletion({ root: context.root });
    assert.equal(nullishPolicy.ok, false, nullish);
    assert.ok(nullishPolicy.findings.includes("REQUIRED-VERIFY-POLICY required has no Verify caseCompletion policy"), nullish);
  }
});

check("VCR08", "required cannot claim an unreachable helper call as normal suite setup", () => {
  for (const unreachable of [
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
function dormant() { registerTestCaseCompletion({ cases: [], fd: 3, maxBytes: 4096 }); }
`,
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
if (false) { registerTestCaseCompletion({ cases: [], fd: 3, maxBytes: 4096 }); }
`,
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
if (false)
registerTestCaseCompletion({ cases: [], fd: 3, maxBytes: 4096 });
`,
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
process.exit(0);
registerTestCaseCompletion({ cases: [], fd: 3, maxBytes: 4096 });
`,
  ]) {
    const context = fixture();
    write(context.root, "plugins/pipeline-core/lib/required.test.mjs", unreachable);
    const result = checkVerifyCaseCompletion({ root: context.root });
    assert.equal(result.ok, false);
    assert.ok(result.findings.includes("REQUIRED-PROTOCOL required does not import and invoke registerTestCaseCompletion"));
  }
  const registrationStart = REQUIRED.indexOf("\nregisterTestCaseCompletion(") + 1;
  assert.ok(registrationStart > 0);
  const direct = REQUIRED.slice(0, registrationStart)
    + `${IMPORT_KEYWORD} { isDirectInvocation } from "./entrypoint.mjs";\n`
    + "if (isDirectInvocation(import.meta.url)) {\n"
    + REQUIRED.slice(registrationStart) + "}\n";
  const context = fixture();
  const suitePath = "plugins/pipeline-core/lib/required.test.mjs";
  write(context.root, suitePath, direct);
  const admitted = checkVerifyCaseCompletion({ root: context.root });
  assert.equal(admitted.ok, true, admitted.findings.join("\n"));
  write(context.root, "plugins/pipeline-core/lib/entrypoint.mjs", readFileSync(join(REPO_ROOT, "plugins/pipeline-core/lib/entrypoint.mjs"), "utf8"));
  write(context.root, "plugins/pipeline-core/lib/test-case-completion.mjs", readFileSync(join(REPO_ROOT, "plugins/pipeline-core/lib/test-case-completion.mjs"), "utf8"));
  const actual = spawnSync(process.execPath, [join(context.root, suitePath)], {
    cwd: context.root, stdio: ["ignore", "pipe", "pipe", "pipe"], timeout: 10000,
    env: { ...process.env, PIPELINE_VERIFY_CASE_COMPLETION_FD: "3" },
  });
  assert.equal(actual.status, 0, actual.stderr?.toString());
  const receipt = parseVerifyCaseCompletion(actual.output[3], { schema: "pipeline.verify-case-completion-policy.v1", caseIds: ["case-one"], maxBytes: 4096 });
  assert.deepEqual(receipt.counts, { pass: 1, fail: 0, skip: 0, todo: 0 });
  write(context.root, "import-only.mjs", `await ${IMPORT_KEYWORD}(new URL("./${suitePath}", import.meta.url));\n`);
  const imported = spawnSync(process.execPath, [join(context.root, "import-only.mjs")], {
    cwd: context.root, stdio: ["ignore", "pipe", "pipe", "pipe"], timeout: 10000,
    env: { ...process.env, PIPELINE_VERIFY_CASE_COMPLETION_FD: "3" },
  });
  assert.equal(imported.status, 0, imported.stderr?.toString());
  assert.equal(imported.output[3].length, 0, "importing a trusted guarded suite registers zero callbacks");
  assert.equal(imported.stdout.length, 0, "importing a guarded suite runs no node:test callbacks");
  const mutations = [
    ["foreign entrypoint", source => source.replace('from "./entrypoint.mjs"', 'from "./fixtures/entrypoint.mjs"')],
    ["helper alias", source => source.replace("{ isDirectInvocation }", "{ isDirectInvocation as direct }").replace("if (isDirectInvocation(", "if (direct(")],
    ["same-name alias", source => source.replace("{ isDirectInvocation }", "{ isDirectInvocation as isDirectInvocation }")],
    ["additional helper binding", source => source.replace("{ isDirectInvocation }", "{ isDirectInvocation, unrelated }")],
    ["duplicate helper import", source => source.replace("if (isDirectInvocation(", `${IMPORT_KEYWORD} { isDirectInvocation } from "./entrypoint.mjs";\nif (isDirectInvocation(`)],
    ["shadow declaration", source => source.replace("if (isDirectInvocation(", "const isDirectInvocation = () => true;\nif (isDirectInvocation(")],
    ["shadow parameter", source => source.replace("if (isDirectInvocation(", "function dormant(isDirectInvocation) {}\nif (isDirectInvocation(")],
    ["helper reassignment", source => source.replace("if (isDirectInvocation(", "isDirectInvocation = () => true;\nif (isDirectInvocation(")],
    ["false guard", source => source.replace("if (isDirectInvocation(import.meta.url))", "if (false)")],
    ["constant true guard", source => source.replace("if (isDirectInvocation(import.meta.url))", "if (true)")],
    ["arbitrary condition", source => source.replace("if (isDirectInvocation(import.meta.url))", "if (runtimeChoice)")],
    ["dynamic cached guard", source => source.replace("if (isDirectInvocation(import.meta.url))", "const direct = isDirectInvocation(import.meta.url);\nif (direct)")],
    ["extra boolean condition", source => source.replace("if (isDirectInvocation(import.meta.url))", "if (isDirectInvocation(import.meta.url) && false)")],
    ["false outer guard", source => source.replace("if (isDirectInvocation(import.meta.url))", "if (false)\nif (isDirectInvocation(import.meta.url))")],
    ["multiline false outer guard", source => source.replace("if (isDirectInvocation(import.meta.url))", "if (\n false\n)\nif (isDirectInvocation(import.meta.url))")],
    ["multiline dynamic outer guard", source => source.replace("if (isDirectInvocation(import.meta.url))", "if (\n runtimeChoice\n)\nif (isDirectInvocation(import.meta.url))")],
    ["multiline loop guard", source => source.replace("if (isDirectInvocation(import.meta.url))", "while (\n false\n)\nif (isDirectInvocation(import.meta.url))")],
    ["dormant nested block", source => source.replace("if (isDirectInvocation(import.meta.url))", "function dormant() {\nif (isDirectInvocation(import.meta.url))") + "}\n"],
    ["different URL argument", source => source.replace("isDirectInvocation(import.meta.url)", 'isDirectInvocation("file:///unrelated.mjs")')],
    ["explicit argv override", source => source.replace("isDirectInvocation(import.meta.url)", "isDirectInvocation(import.meta.url, process.argv[1])")],
    ["earlier exit", source => source.replace("if (isDirectInvocation(", "process.exit(0);\nif (isDirectInvocation(")],
    ["earlier spaced exit", source => source.replace("if (isDirectInvocation(", "const value = 1; process . exit (0);\nif (isDirectInvocation(")],
    ["earlier computed exit", source => source.replace("if (isDirectInvocation(", 'process["exit"](0);\nif (isDirectInvocation(')],
    ["earlier throw", source => source.replace("if (isDirectInvocation(", 'throw new Error("stop");\nif (isDirectInvocation(')],
    ["exit inside block", source => source.replace("registerTestCaseCompletion({", "process.exit(0);\nregisterTestCaseCompletion({")],
    ["duplicate registration", source => source.replace("}\n", "registerTestCaseCompletion({ cases: [], fd: 3, maxBytes: 4096 });\n}\n")],
    ["nested registration", source => source.replace("registerTestCaseCompletion({", "if (runtimeChoice) { registerTestCaseCompletion({").replace("});\n}\n", "}); }\n}\n")],
    ["statement after registration", source => source.replace("});\n}\n", "});\nprocess.exit(0);\n}\n")],
    ["else branch", source => source + "else { process.exit(0); }\n"],
    ["open object", source => source.replace("maxBytes: 4096,", "maxBytes: 4096, extra: true,")],
    ["duplicate key", source => source.replace("maxBytes: 4096,", "maxBytes: 4096, fd: 3,")],
    ["configuration spread", source => source.replace("maxBytes: 4096,", "maxBytes: 4096, ...configuration,")],
  ];
  for (const [name, mutate] of mutations) {
    const impostor = mutate(direct);
    assert.notEqual(impostor, direct, name);
    write(context.root, suitePath, impostor);
    const result = checkVerifyCaseCompletion({ root: context.root });
    assert.equal(result.ok, false, name);
    assert.ok(result.findings.includes("REQUIRED-PROTOCOL required does not import and invoke registerTestCaseCompletion"), name);
  }
});

check("VCR09", "required cannot alias a recorder or use an open registration configuration", () => {
  for (const impostor of [
    `import { createTestCaseCompletionRecorder as registerTestCaseCompletion } from "./test-case-completion.mjs";
registerTestCaseCompletion({ cases: [], fd: 3, maxBytes: 4096 });
`,
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
registerTestCaseCompletion({ cases: [], fd: 3, maxBytes: 4096, extra: true });
`,
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
const configuration = { cases: [], fd: 3, maxBytes: 4096 };
registerTestCaseCompletion(configuration);
`,
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
const configuration = { cases: [], fd: 3, maxBytes: 4096 };
registerTestCaseCompletion({ ...configuration });
`,
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
const configuration = {};
registerTestCaseCompletion({ cases: [], fd: 3, maxBytes: 4096, ...configuration });
`,
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
registerTestCaseCompletion({ cases: [], cases: [], fd: 3, maxBytes: 4096 });
`,
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
registerTestCaseCompletion({ ["cases"]: [], fd: 3, maxBytes: 4096 });
`,
    `import { registerTestCaseCompletion } from "./test-case-completion.mjs";
registerTestCaseCompletion({ cases() {}, fd: 3, maxBytes: 4096 });
`,
  ]) {
    const context = fixture();
    write(context.root, "plugins/pipeline-core/lib/required.test.mjs", impostor);
    const result = checkVerifyCaseCompletion({ root: context.root });
    assert.equal(result.ok, false);
    assert.ok(result.findings.includes("REQUIRED-PROTOCOL required does not import and invoke registerTestCaseCompletion"));
  }
  const context = fixture();
  const nestedSpread = REQUIRED.replace(
    "run: () => { assert.equal(1, 1); }",
    "run: () => { const original = { stable: true }; const copy = { ...original }; assert.deepEqual(copy, original); }",
  );
  assert.notEqual(nestedSpread, REQUIRED, "the regression must exercise an actual spread inside the case body");
  write(context.root, "plugins/pipeline-core/lib/required.test.mjs", nestedSpread);
  const accepted = checkVerifyCaseCompletion({ root: context.root });
  assert.equal(accepted.ok, true, accepted.findings.join("\n"));
  const onboardingPath = "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs";
  const actualSource = readFileSync(join(REPO_ROOT, onboardingPath), "utf8");
  function onboardingFixture(source, path = onboardingPath) {
    const context = fixture();
    const verifyPath = "harness/scripts/verify.mjs";
    write(context.root, verifyPath, readFileSync(join(context.root, verifyPath), "utf8").replace(
      'join(libDir, "required.test.mjs")', `join(libDir, "${path.split("/").at(-1)}")`,
    ));
    context.registry.entries.find((entry) => entry.name === "required").path = path;
    write(context.root, DEFAULT_REGISTRY, JSON.stringify(context.registry));
    write(context.root, path, source);
    return context;
  }
  const actual = onboardingFixture(actualSource);
  const positive = checkVerifyCaseCompletion({ root: actual.root });
  assert.equal(positive.ok, true, positive.findings.join("\n"));
  const mutations = [
    ["wrong suite path", (source) => source, "plugins/pipeline-core/lib/required.test.mjs"],
    ["helper alias", (source) => source.replace("{ createTestCaseCompletionRecorder }", "{ registerTestCaseCompletion as createTestCaseCompletionRecorder }")],
    ["foreign helper path", (source) => source.replace('from "./test-case-completion.mjs"', 'from "./fixtures/test-case-completion.mjs"')],
    ["disabled orchestration", (source) => source.replace("const ORCHESTRATING_SHARDS = DIRECT_INVOCATION && shard === null;", "const ORCHESTRATING_SHARDS = false;")],
    ["disabled direct invocation", (source) => source.replace("const DIRECT_INVOCATION = isDirectInvocation(import.meta.url);", "const DIRECT_INVOCATION = false;")],
    ["false branch", (source) => source.replace("if (ORCHESTRATING_SHARDS) {", "if (false) {")],
    ["unconditional exit before orchestration", (source) => source.replace("if (ORCHESTRATING_SHARDS) {", "process.exit(0);\nif (ORCHESTRATING_SHARDS) {")],
    ["unbraced false before orchestration", (source) => source.replace("if (ORCHESTRATING_SHARDS) {", "if (false)\nif (ORCHESTRATING_SHARDS) {")],
    ["dormant recorder", (source) => source.replace("const recorder = createTestCaseCompletionRecorder({", "function dormant() { const recorder = createTestCaseCompletionRecorder({").replace("  assertShardControllerContract();", "  }\n  assertShardControllerContract();")],
    ["exit before recorder", (source) => source.replace("  const recorder = createTestCaseCompletionRecorder({", "  process.exit(0);\n  const recorder = createTestCaseCompletionRecorder({")],
    ["open recorder object", (source) => source.replace("caseIds: ONBOARDING_CASE_IDS, fd: completionFd,", "caseIds: ONBOARDING_CASE_IDS, fd: completionFd, extra: true,")],
    ["spread recorder object", (source) => source.replace("caseIds: ONBOARDING_CASE_IDS, fd: completionFd,", "...configuration, caseIds: ONBOARDING_CASE_IDS, fd: completionFd,")],
    ["duplicate recorder key", (source) => source.replace("caseIds: ONBOARDING_CASE_IDS, fd: completionFd,", "caseIds: ONBOARDING_CASE_IDS, fd: completionFd, fd: completionFd,")],
    ["foreign case set", (source) => source.replace("caseIds: ONBOARDING_CASE_IDS, fd: completionFd,", "caseIds: unrelatedIds, fd: completionFd,")],
    ["discarded completion fd", (source) => source.replace("caseIds: ONBOARDING_CASE_IDS, fd: completionFd,", "caseIds: ONBOARDING_CASE_IDS, fd: 3,")],
    ["unawaited shards", (source) => source.replace("const results = await runShards(recorder);", "const results = runShards(recorder);")],
    ["exit before shards", (source) => source.replace("const results = await runShards(recorder);", "process.exit(0);\n  const results = await runShards(recorder);")],
    ["foreign recorder argument", (source) => source.replace("const results = await runShards(recorder);", "const results = await runShards(other);")],
    ["absent close validation", (source) => source.replace("const receipt = receiver.close(code, signal);", "const receipt = receiver.receipt;")],
    ["fabricated pass disposition", (source) => source.replace("collectedDispositions.set(result.id, result.disposition)", 'collectedDispositions.set(result.id, "pass")')],
    ["fabricated pass at replay", (source) => source.replace("recorder.dispose(id, collectedDispositions.get(id))", 'recorder.dispose(id, "pass")')],
    ["arrival-order disposal", (source) => source.replace("collectedDispositions.set(result.id, result.disposition);", "recorder.dispose(result.id, result.disposition);")],
    ["noncanonical declaration", (source) => source.replace("ONBOARDING_TEST_CASES.map((entry) => entry.id).sort()", "unrelatedIds")],
  ];
  for (const [name, mutate, path] of mutations) {
    const impostor = mutate(actualSource);
    if (path === undefined) assert.notEqual(impostor, actualSource, name);
    const context = onboardingFixture(impostor, path);
    const result = checkVerifyCaseCompletion({ root: context.root });
    assert.equal(result.ok, false, name);
    assert.ok(result.findings.includes("REQUIRED-PROTOCOL required does not import and invoke registerTestCaseCompletion"), name);
  }
});

check("VCR10", "required must resolve the import to the shipped completion helper", () => {
  const context = fixture();
  write(context.root, "plugins/pipeline-core/lib/required.test.mjs", REQUIRED.replace(
    'from "./test-case-completion.mjs"',
    'from "./fixtures/test-case-completion.mjs"',
  ));
  write(context.root, "plugins/pipeline-core/lib/fixtures/test-case-completion.mjs", "export function registerTestCaseCompletion() {}\n");
  const result = checkVerifyCaseCompletion({ root: context.root });
  assert.equal(result.ok, false);
  assert.ok(result.findings.includes("REQUIRED-PROTOCOL required does not import and invoke registerTestCaseCompletion"));
});

check("VCR11", "every Verify array entry must use the closed literal registration grammar", () => {
  for (const mutation of [
    (source) => source.replace(
      "const TEST_SUITES = [",
      'const HIDDEN = "hidden";\nconst TEST_SUITES = [\n  { name: HIDDEN, file: join(libDir, "hidden.test.mjs") },',
    ),
    (source) => source.replace(
      "const SCOPED_VERIFY_SUITES = Object.freeze([",
      "const SCOPED_VERIFY_SUITES = Object.freeze([\n  ...hiddenSuites,",
    ),
    (source) => source.replace(
      "const WINDOWS_ASSURANCE_VERIFY_SUITES = Object.freeze([",
      'const WINDOWS_ASSURANCE_VERIFY_SUITES = Object.freeze([\n  Object.freeze({ name: WINDOWS_NAME, file: "plugins/pipeline-core/lib/hidden.test.mjs" }),',
    ),
  ]) {
    const context = fixture();
    const verifyPath = join(context.root, "harness/scripts/verify.mjs");
    writeFileSync(verifyPath, mutation(readFileSync(verifyPath, "utf8")));
    const result = checkVerifyCaseCompletion({ root: context.root });
    assert.equal(result.ok, false);
    assert.ok(result.findings.some((finding) => finding.includes("outside the closed literal registration grammar")), result.findings.join("\n"));
  }
});

check("VCR12", "the candidate schema is loaded and enforced in worktree and Git blob modes", () => {
  const context = fixture();
  git(context.root, ["init", "-q"]);
  git(context.root, ["config", "user.email", "fixture@example.invalid"]);
  git(context.root, ["config", "user.name", "Fixture"]);
  git(context.root, ["add", "."]);
  git(context.root, ["commit", "-qm", "base"]);
  const base = git(context.root, ["rev-parse", "HEAD"]);

  const schema = JSON.parse(schemaSource());
  schema.required.push("candidateMarker");
  schema.properties.candidateMarker = { type: "string" };
  write(context.root, DEFAULT_SCHEMA, `${JSON.stringify(schema, null, 2)}\n`);
  const worktree = checkVerifyCaseCompletion({ root: context.root });
  assert.equal(worktree.ok, false);
  assert.ok(worktree.findings.some((finding) => finding.includes('missing required property "candidateMarker"')));

  git(context.root, ["add", "."]);
  git(context.root, ["commit", "-qm", "change candidate schema"]);
  const candidate = git(context.root, ["rev-parse", "HEAD"]);
  const blob = checkVerifyCaseCompletion({ root: context.root, base, candidate });
  assert.equal(blob.ok, false);
  assert.ok(blob.findings.some((finding) => finding.includes('missing required property "candidateMarker"')));
});

check("VCR13", "a newly registered existing suite cannot enter as legacy", () => {
  const context = fixture();
  write(context.root, "plugins/pipeline-core/lib/dormant.test.mjs", LEGACY);
  git(context.root, ["init", "-q"]);
  git(context.root, ["config", "user.email", "fixture@example.invalid"]);
  git(context.root, ["config", "user.name", "Fixture"]);
  git(context.root, ["add", "."]);
  git(context.root, ["commit", "-qm", "base"]);
  const base = git(context.root, ["rev-parse", "HEAD"]);
  const verifyPath = join(context.root, "harness/scripts/verify.mjs");
  writeFileSync(verifyPath, readFileSync(verifyPath, "utf8").replace(
    "const TEST_SUITES = [",
    "const TEST_SUITES = [\n  { name: \"dormant\", file: join(libDir, \"dormant.test.mjs\") },",
  ));
  context.registry.entries.push({
    name: "dormant",
    path: "plugins/pipeline-core/lib/dormant.test.mjs",
    disposition: "legacy-process-only",
    reason: REASON,
  });
  context.registry.entries.sort((left, right) => left.name.localeCompare(right.name));
  write(context.root, DEFAULT_REGISTRY, `${JSON.stringify(context.registry)}\n`);
  git(context.root, ["add", "."]);
  git(context.root, ["commit", "-qm", "register dormant"]);
  const candidate = git(context.root, ["rev-parse", "HEAD"]);
  const result = checkVerifyCaseCompletion({ root: context.root, base, candidate });
  assert.equal(result.ok, false);
  assert.ok(result.findings.includes("LEGACY-NEW dormant is a new Verify registration and must start as required"));
});

check("VCR14", "the CLI rejects unpaired refs and unknown arguments", () => {
  const script = fileURLToPath(new URL("./check-verify-case-completion.mjs", import.meta.url));
  for (const args of [["--base", "HEAD"], ["--wat"]]) {
    const result = spawnSync(process.execPath, [script, ...args], { cwd: REPO_ROOT, encoding: "utf8", shell: false });
    assert.equal(result.status, 2);
  }
});


const DECLARATIVE = "harness/verify-suites.json";
const declarativePolicy = () => ({ schema: "pipeline.verify-case-completion-policy.v1", caseIds: ["case-one"], maxBytes: 4096 });
function declarativeFixture() {
  const context = fixture();
  const suite = { name: "declarative-required", file: "plugins/pipeline-core/lib/declarative.test.mjs",
    caseCompletion: declarativePolicy(), invariantPinned: "actual completion contract", nonOverlapNote: "declarative reader admission" };
  write(context.root, suite.file, REQUIRED);
  context.registry.entries.push({ name: suite.name, path: suite.file, disposition: "required" });
  context.registry.entries.sort((a,b) => a.name.localeCompare(b.name));
  write(context.root, DEFAULT_REGISTRY, JSON.stringify(context.registry));
  const document = { schema: "pipeline.verify-suites.v1", suites: [suite] };
  write(context.root, DECLARATIVE, JSON.stringify(document));
  return { ...context, suite, document };
}
function saveDeclarative(f) { write(f.root, DECLARATIVE, JSON.stringify(f.document)); }
function initializeCandidate(f) {
  git(f.root, ["init", "-q"]); git(f.root, ["config", "user.email", "fixture@example.invalid"]);
  git(f.root, ["config", "user.name", "Fixture"]); git(f.root, ["add", "."]);
  git(f.root, ["commit", "-qm", "candidate fixture"]); return git(f.root, ["rev-parse", "HEAD"]);
}
function hasFinding(f, prefix, options = {}) {
  const result = checkVerifyCaseCompletion({ root: f.root, ...options });
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.ok(result.findings.some(x => x.startsWith(prefix)), result.findings.join("\n"));
  return result;
}

check("VCR15", "required declarative suite is admitted from canonical closed JSON with real protocol", () => {
  const f = declarativeFixture(), result = checkVerifyCaseCompletion({ root: f.root });
  assert.equal(result.ok, true, result.findings.join("\n"));
  assert.equal(result.registeredCount, 5); assert.equal(result.registryCount, 5);
});

check("VCR16", "required declarative registration still needs an explicit completion policy", () => {
  const f = declarativeFixture(); delete f.suite.caseCompletion; saveDeclarative(f);
  hasFinding(f, "REQUIRED-VERIFY-POLICY declarative-required");
});

check("VCR17", "required declarative registration still needs actual reachable shipped protocol", () => {
  const f = declarativeFixture(); write(f.root, f.suite.file, FALSE_REQUIRED);
  hasFinding(f, "REQUIRED-PROTOCOL declarative-required");
});

check("VCR18", "canonical declarative schema and unknown fields fail closed", () => {
  for (const mutate of [d => { d.schema = "other"; }, d => { d.extra = true; },
    d => { d.suites[0].extra = true; }, d => { d.suites = {}; }]) {
    const f = declarativeFixture(); mutate(f.document); saveDeclarative(f); hasFinding(f, "DECLARATIVE-SCHEMA");
  }
  const f = declarativeFixture(); write(f.root, DECLARATIVE, "{broken"); hasFinding(f, "DECLARATIVE-READ");
});

check("VCR19", "declarative path and full runtime completion policy constraints are enforced", () => {
  for (const file of ["../escape.test.mjs", "/tmp/escape.test.mjs", "plugins//bad.test.mjs", "plugins/../bad.test.mjs", "plugins\\bad.test.mjs"]) {
    const f = declarativeFixture(); f.suite.file = file; saveDeclarative(f); hasFinding(f, "DECLARATIVE-PATH");
  }
  for (const ids of [[], ["duplicate", "duplicate"], ["z", "a"], ["1invalid"], ["a".repeat(65)]]) {
    const f = declarativeFixture(); f.suite.caseCompletion.caseIds = ids; saveDeclarative(f); hasFinding(f, "DECLARATIVE-POLICY");
  }
  const f = declarativeFixture(); f.suite.caseCompletion.maxBytes = 1048577; saveDeclarative(f); hasFinding(f, "DECLARATIVE-POLICY");
});

check("VCR20", "duplicate suite IDs and missing files fail while distinct IDs may share a canonical file", () => {
  const f = declarativeFixture(); f.document.suites.push({ ...f.suite }); saveDeclarative(f);
  hasFinding(f, "VERIFY-DUPLICATE declarative-required");
  const g = declarativeFixture(); g.document.suites.push({ ...g.suite, name: "other-name" }); saveDeclarative(g);
  g.registry.entries.push({ name: "other-name", path: g.suite.file, disposition: "required" });
  g.registry.entries.sort((a,b) => a.name.localeCompare(b.name)); write(g.root, DEFAULT_REGISTRY, JSON.stringify(g.registry));
  const sharedPath = checkVerifyCaseCompletion({ root: g.root });
  assert.equal(sharedPath.ok, true, sharedPath.findings.join("\n"));
  assert.equal(sharedPath.registeredCount, 6, "canonical Verify journals distinct suite IDs even when files match");
  const h = declarativeFixture(); rmSync(join(h.root, h.suite.file)); hasFinding(h, "VERIFY-MISSING declarative-required");
  const i = declarativeFixture(); i.document.suites.push({ ...i.suite, name: "required", file: "plugins/pipeline-core/lib/other.test.mjs" });
  saveDeclarative(i); hasFinding(i, "VERIFY-DUPLICATE required");
});

check("VCR21", "physical declarative directory and outside-repository alias cannot become absence", () => {
  const f = declarativeFixture(); rmSync(join(f.root, DECLARATIVE)); mkdirSync(join(f.root, DECLARATIVE)); hasFinding(f, "DECLARATIVE-READ");
  const g = declarativeFixture(), outside = mkdtempSync(join(tmpdir(), "declarative-outside-")), file = join(outside, "manifest.json");
  writeFileSync(file, JSON.stringify(g.document)); rmSync(join(g.root, DECLARATIVE)); symlinkSync(file, join(g.root, DECLARATIVE));
  hasFinding(g, "DECLARATIVE-READ");
});

check("VCR22", "candidate JSON, policy and suite bytes cannot borrow matching working-tree bytes", () => {
  const f = declarativeFixture(), base = initializeCandidate(f);
  assert.equal(checkVerifyCaseCompletion({ root: f.root, base, candidate: base }).ok, true);
  delete f.suite.caseCompletion; saveDeclarative(f); git(f.root, ["add", "."]); git(f.root, ["commit", "-qm", "missing candidate policy"]);
  const candidate = git(f.root, ["rev-parse", "HEAD"]); f.suite.caseCompletion = declarativePolicy(); saveDeclarative(f);
  assert.equal(checkVerifyCaseCompletion({ root: f.root }).ok, true);
  hasFinding(f, "REQUIRED-VERIFY-POLICY declarative-required", { base, candidate });
  saveDeclarative(f); write(f.root, f.suite.file, FALSE_REQUIRED); git(f.root, ["add", "."]); git(f.root, ["commit", "-qm", "invalid candidate protocol"]);
  const invalid = git(f.root, ["rev-parse", "HEAD"]); write(f.root, f.suite.file, REQUIRED);
  hasFinding(f, "REQUIRED-PROTOCOL declarative-required", { base, candidate: invalid });
});

check("VCR23", "candidate declarative symlink and wildcard suite paths cannot borrow regular blobs", () => {
  const f = declarativeFixture(), base = initializeCandidate(f);
  write(f.root, "valid-manifest.json", JSON.stringify(f.document)); rmSync(join(f.root, DECLARATIVE));
  symlinkSync("../../valid-manifest.json", join(f.root, DECLARATIVE));
  git(f.root, ["add", "."]); git(f.root, ["commit", "-qm", "candidate symlink"]);
  const candidate = git(f.root, ["rev-parse", "HEAD"]); rmSync(join(f.root, DECLARATIVE)); saveDeclarative(f);
  hasFinding(f, "DECLARATIVE-READ", { base, candidate });
  const g = declarativeFixture(); g.suite.file = "plugins/pipeline-core/lib/*.test.mjs";
  g.registry.entries.find(x => x.name === g.suite.name).path = g.suite.file;
  saveDeclarative(g); write(g.root, DEFAULT_REGISTRY, JSON.stringify(g.registry));
  const globCandidate = initializeCandidate(g);
  hasFinding(g, "VERIFY-MISSING declarative-required", { base: globCandidate, candidate: globCandidate });
});

check("VCR24", "new declarative registration cannot give an existing suite a legacy exemption", () => {
  const f = fixture(); write(f.root, "plugins/pipeline-core/lib/dormant.test.mjs", LEGACY);
  const base = initializeCandidate(f);
  write(f.root, DECLARATIVE, JSON.stringify({ schema: "pipeline.verify-suites.v1", suites: [
    { name: "dormant", file: "plugins/pipeline-core/lib/dormant.test.mjs" }] }));
  f.registry.entries.push({ name: "dormant", path: "plugins/pipeline-core/lib/dormant.test.mjs", disposition: "legacy-process-only", reason: REASON });
  f.registry.entries.sort((a,b) => a.name.localeCompare(b.name)); write(f.root, DEFAULT_REGISTRY, JSON.stringify(f.registry));
  git(f.root, ["add", "."]); git(f.root, ["commit", "-qm", "new declarative legacy"]); const candidate = git(f.root, ["rev-parse", "HEAD"]);
  hasFinding(f, "LEGACY-NEW dormant", { base, candidate });
});

check("VCR25", "base declarative registrations remain present in same-candidate migration inventory", () => {
  const f = declarativeFixture(); delete f.suite.caseCompletion; saveDeclarative(f); write(f.root, f.suite.file, LEGACY);
  const entry = f.registry.entries.find(x => x.name === f.suite.name); entry.disposition = "legacy-process-only"; entry.reason = REASON;
  write(f.root, DEFAULT_REGISTRY, JSON.stringify(f.registry)); const base = initializeCandidate(f);
  write(f.root, "README", "unrelated candidate"); git(f.root, ["add", "."]); git(f.root, ["commit", "-qm", "unrelated"]);
  const candidate = git(f.root, ["rev-parse", "HEAD"]), result = checkVerifyCaseCompletion({ root: f.root, base, candidate });
  assert.equal(result.ok, true, result.findings.join("\n"));
});

check("VCR26", "closed shorthand registration is admitted and produces an actual inherited-FD terminal receipt", () => {
  const f = declarativeFixture();
  const shorthand = `${IMPORT_KEYWORD} assert from "node:assert/strict";
${IMPORT_KEYWORD} { registerTestCaseCompletion } from "./test-case-completion.mjs";
const cases = [{ id: "case-one", name: "actual shorthand case", run: () => assert.equal(1, 1) }];
const fd = Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
const maxBytes = 4096;
registerTestCaseCompletion({ cases, fd, maxBytes });
`;
  write(f.root, f.suite.file, shorthand);
  const admitted = checkVerifyCaseCompletion({ root: f.root });
  assert.equal(admitted.ok, true, admitted.findings.join("\n"));
  write(f.root, "plugins/pipeline-core/lib/test-case-completion.mjs", readFileSync(join(REPO_ROOT, "plugins/pipeline-core/lib/test-case-completion.mjs"), "utf8"));
  const actual = spawnSync(process.execPath, [join(f.root, f.suite.file)], {
    cwd: f.root, stdio: ["ignore", "pipe", "pipe", "pipe"], timeout: 10000,
    env: { ...process.env, PIPELINE_VERIFY_CASE_COMPLETION_FD: "3", PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES: "4096" },
  });
  assert.equal(actual.status, 0, actual.stderr?.toString());
  const receipt = parseVerifyCaseCompletion(actual.output[3], declarativePolicy());
  assert.equal(receipt.declaredCount, 1); assert.equal(receipt.disposedCount, 1);
  assert.deepEqual(receipt.counts, { pass: 1, fail: 0, skip: 0, todo: 0 });
  for (const properties of ["cases, fd, maxBytes, extra: true", "cases, cases, fd, maxBytes", "...configuration", "cases() {}, fd, maxBytes"]) {
    write(f.root, f.suite.file, shorthand.replace("{ cases, fd, maxBytes }", `{ ${properties} }`));
    hasFinding(f, "REQUIRED-PROTOCOL declarative-required");
  }
});

const AUGMENTATION_FILE = "harness/config/verify-case-completion-augmentations.v1.json";
function supplementary(f) { return { schema: "pipeline.verify-case-completion-augmentations.v1", augmentations: [
  { name: f.suite.name, file: f.suite.file, caseCompletion: declarativePolicy() }] }; }
check("VCR27", "supplementary policy admits required completion without mutating an existing declarative row", () => {
  const f = declarativeFixture(); delete f.suite.caseCompletion; saveDeclarative(f);
  const before = readFileSync(join(f.root, DECLARATIVE));
  write(f.root, AUGMENTATION_FILE, JSON.stringify(supplementary(f)));
  const actual = checkVerifyCaseCompletion({ root: f.root }); assert.equal(actual.ok, true, actual.findings.join("\n"));
  assert.equal(actual.registeredCount, 5); assert.equal(actual.registryCount, 5);
  assert.deepEqual(readFileSync(join(f.root, DECLARATIVE)), before, "augmentation consumes policy without rewriting the append-only row");
});
check("VCR28", "unknown, duplicate, malformed and conflicting supplementary policies fail the canonical gate", () => {
  for (const mutate of [d=>d.augmentations[0].name="unknown",d=>d.augmentations[0].file="../outside.test.mjs",d=>d.augmentations.push(structuredClone(d.augmentations[0])),d=>d.extra=true]) {
    const f = declarativeFixture(); delete f.suite.caseCompletion; saveDeclarative(f); const data = supplementary(f); mutate(data);
    write(f.root, AUGMENTATION_FILE, JSON.stringify(data)); hasFinding(f, "VERIFY-AUGMENTATION");
  }
  const f = declarativeFixture(); write(f.root, AUGMENTATION_FILE, JSON.stringify(supplementary(f))); hasFinding(f, "VERIFY-AUGMENTATION AUG-CONFLICT");
});
check("VCR29", "candidate-bound supplementary JSON cannot borrow worktree policy or hide required historical absence", () => {
  const f = declarativeFixture(); delete f.suite.caseCompletion; saveDeclarative(f); const base = initializeCandidate(f);
  write(f.root, AUGMENTATION_FILE, JSON.stringify(supplementary(f)));
  assert.equal(checkVerifyCaseCompletion({ root: f.root }).ok, true);
  hasFinding(f, "REQUIRED-VERIFY-POLICY declarative-required", { base, candidate: base });
  git(f.root, ["add", "."]); git(f.root, ["commit", "-qm", "supplementary required policy"]); const candidate = git(f.root, ["rev-parse", "HEAD"]);
  write(f.root, AUGMENTATION_FILE, "{broken"); const bound = checkVerifyCaseCompletion({ root: f.root, base, candidate });
  assert.equal(bound.ok, true, bound.findings.join("\n")); hasFinding(f, "VERIFY-AUGMENTATION AUG-READ");
});
check("VCR30", "published supplementary policy cannot be ignored when no matching declarative rows exist", () => {
  const f = fixture(); write(f.root, AUGMENTATION_FILE, JSON.stringify({ schema: "pipeline.verify-case-completion-augmentations.v1", augmentations: [
    { name: "unconsumed", file: "plugins/pipeline-core/lib/required.test.mjs", caseCompletion: declarativePolicy() }] }));
  hasFinding(f, "VERIFY-AUGMENTATION AUG-TARGET");
});

check("VCR31", "strict declarative monotone extension passes the full exact prior policy object to the augmentation loader", () => {
  const f = declarativeFixture();
  const previous = declarativePolicy();
  const next = { ...previous, caseIds: ["case-one", "case-two"] };
  write(f.root, AUGMENTATION_FILE, JSON.stringify({ schema: "pipeline.verify-case-completion-augmentations.v1", augmentations: [
    { name: f.suite.name, file: f.suite.file, previousPolicySha256: verifyCaseCompletionPolicySha256(previous), caseCompletion: next },
  ] }));
  const result = checkVerifyCaseCompletion({ root: f.root });
  assert.equal(result.ok, true, result.findings.join("\n"));
  assert.equal(result.registeredCount, 5); assert.equal(result.registryCount, 5);
  assert.deepEqual(JSON.parse(readFileSync(join(f.root, DECLARATIVE), "utf8")).suites[0].caseCompletion, previous,
    "augmentation uses candidate reader data without rewriting the declarative preimage");
});

check("VCR32", "static boolean case-presence markers cannot authorize a monotone policy extension", () => {
  const f = fixture();
  const verifyPath = "harness/scripts/verify.mjs";
  const verifySource = readFileSync(join(f.root, verifyPath), "utf8");
  const booleanSource = verifySource.replace('caseCompletion: { schema: "pipeline.verify-case-completion-policy.v1", caseIds: ["case-one"], maxBytes: 4096 }', "caseCompletion: true");
  assert.notEqual(booleanSource, verifySource, "the negative fixture must actually carry a boolean instead of an exact policy");
  write(f.root, verifyPath, booleanSource);
  const previous = declarativePolicy();
  const next = { ...previous, caseIds: ["case-one", "case-two"] };
  write(f.root, AUGMENTATION_FILE, JSON.stringify({ schema: "pipeline.verify-case-completion-augmentations.v1", augmentations: [
    { name: "required", file: "plugins/pipeline-core/lib/required.test.mjs", previousPolicySha256: verifyCaseCompletionPolicySha256(previous), caseCompletion: next },
  ] }));
  hasFinding(f, "VERIFY-AUGMENTATION AUG-PREIMAGE");
});

assert.equal(cases.length, 32, "the complete Verify case-completion registry corpus must be registered before execution begins");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({
  cases: cases,
  fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536"),
});
