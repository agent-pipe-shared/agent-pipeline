#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { existsSync, lstatSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { planFeatureCloseAudit } from "../lib/feature-close-audit-preflight.mjs";
import { closeRunFacts, executeFeatureCloseAudit } from "../lib/feature-close-audit-executor.mjs";
import { auditRunnerTranscripts } from "./runner-transcript-recovery.mjs";
import { auditApprovalGaps, collectAuditProofs } from "../lib/audit-proof-collection.mjs";
import { assessMiniCloseCriticEligibility, requiresPublicationReview, resolvePublicationReviewRequirement } from "../lib/publication-review-requirement.mjs";
import { SLICE_QUEUE_MAX_BYTES, validateSliceQueue } from "../lib/slice-queue.mjs";
import { readSliceQueueSource, sliceQueueLocation } from "../lib/slice-queue-location.mjs";
import { criticAddendumBindingFinding, evaluateRepositoryCriticSkipCoverage, walkDispatchRecords } from "./check-critic-skip-coverage.mjs";
import { writeCriticDispositionAddendumObject } from "./dispatch-record-write.mjs";
import { preferOwnRangeCover } from "../lib/review-admission-read.mjs";
import { CRITIC_EVIDENCE_SCHEMA } from "../lib/critic-skip-decision.mjs";
import { CRITIC_DISPOSITION_ADDENDUM_SCHEMA, criticDispositionAddendumPath } from "../lib/critic-disposition-addendum.mjs";
import { readConsumedCandidateReceipt, readConsumedCandidateResult } from "../lib/critic-packet-preflight-read.mjs";
import { CRITIC_PO_EXCEPTION_KIND, criticPoExceptionReportLines, requireCriticPoException } from "../lib/critic-po-exception.mjs";
import { readPrivateApprovals } from "../lib/critical-action-authorization.mjs";
import { classifyCourseAuthorship } from "../lib/close-authorship-record.mjs";
import { featurePackageDigestRoute, validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { criticCarryAdvisory } from "../lib/critic-course-admission.mjs";
import { describeLapsedFinding, lapsedFindingsRepair, readLapsedCriticFindings } from "../lib/critic-lapsed-findings.mjs";
import { describeGateDefinitionChange, gateChangeAcknowledgementRepair, gateChangeWayOutText, gateDefinitionChangeReadback, specDirectoryOf } from "../lib/gate-definition-changes.mjs";
import { specAddendumCloseFindings } from "../lib/spec-addendum-coverage.mjs";
import { maintenanceSlicesLackingGreenVerify } from "../lib/maintenance-delivery.mjs";
import { CLOSE_SECURITY_COVERAGE } from "../lib/security-close-status.mjs";
import { describeCloseActions, describeCloseChain, missingCloseInputs, CLOSE_STEP_REQUIREMENTS } from "../lib/close-chain-guide.mjs";
import { attachRunbookLink } from "../lib/runbook-link.mjs";
import { pushThreatModelRefusalText, pushThreatModelVerdict } from "../lib/push-threat-model-gate.mjs";
import { advanceCloseCoordinator, coordinatorCompletion, coordinatorNextPhases, COORDINATOR_PHASES, lifecycleDigest, publicationClosePaths, readCloseCoordinator, storeCloseCoordinator } from "./publication-close-journal.mjs";
import { PUBLICATION_EXECUTOR_RESULT_SCHEMA, validatePublicationExecutorResult } from "./publication-executor.mjs";
import { ADDENDA_COMMIT_SUBJECT, ARCHITECTURE_IMPACTS, CLI_HELP, CLOSE_INTENTS, EMPTY_SHA256, ID, SHA256, action, activeFeature, applyStart, assertCriticIndependenceForClose, auditLifecycleReadback, auditPackageIndex, auditRequest, authorityFromState, canonical, closeAuditIndex, consumedCriticReceipts, continuityCloseRequest, criticDispositionEvidencePath, criticDispositionEvidenceText, emit, evidence, checkedArgs, fail, featureCloseAction, git, gitCandidate, gitCommonDir, hasTerminalRecord, physicalRoot, planDigest, preparedAuditReadback, readJsonFile, readPushThreatModelState, readQualityRows, sha256, startPlan, stateSnapshot, verifyBundleInFreshClone, approvalRequestPathsOf, writeCleanupReceipt, cleanupStopText } from "./close-coordinator-support.mjs";

/**
 * D223 (slice 2): for each uncovered record, write the byte-bound addendum when EXACTLY ONE consumed receipt binds it. The deciding rule is
 * the existing one, not a copy: a draft addendum naming the receipt is asked of criticAddendumBindingFinding (the function the sanctioned
 * `dispatch-record-write --critic-addendum` verb verifies with), which applies the receipt of the record's own task id, the receipt whose
 * reviewed range contains the record's commit, the registered course chain named by its last round, and the rule that a failed receipt
 * binds only through a recorded PO residual acceptance (the coordinator never creates or infers one). Zero covers, two or more covers, an
 * addendum already present, or any read that fails: nothing is written for that record and the refusal stays today's. The writer is the
 * exported one of the verb (writeCriticDispositionAddendumObject, verifying the binding again before its exclusive publication).
 * Nothing is staged or committed. A write failure removes every file this call created and refuses with its typed code.
 */
function deriveCriticAddenda(root, uncoveredIds) {
  const plans = [];
  try {
    const receipts = consumedCriticReceipts(root);
    if (receipts.length === 0) return { written: [], commitPaths: [] };
    const entries = walkDispatchRecords(root).records;
    for (const taskId of [...uncoveredIds].sort()) {
      try {
        const recordPath = `evidence/dispatch-record-${taskId}.json`;
        const entry = entries.find(({ path }) => path === recordPath);
        const addendumPath = criticDispositionAddendumPath(taskId);
        if (entry === undefined || entry.record?.taskId !== taskId) continue;
        // CFC-3: every id here is uncovered, so an addendum that exists no longer binds (a later Critic round moved the course on). It used to end the derivation, and the exclusive writer left a human moving the files by hand.
        // Replaced only when exactly one receipt covers the record (checked below); the old bytes stay in the repository history.
        const stale = existsSync(join(root, addendumPath));
        const draft = (receipt, path, digest) => ({ schema: CRITIC_DISPOSITION_ADDENDUM_SCHEMA, recordPath, recordSha256: entry.sha256, taskId,
          candidateCommit: entry.record.candidateCommit, reviewCandidateCommit: receipt.reviewCandidateCommit, criticPacketId: receipt.packetId,
          criticReceiptSha256: receipt.criticReceiptSha256,
          criticEvidence: { schema: CRITIC_EVIDENCE_SCHEMA, taskId, candidateCommit: entry.record.candidateCommit, path, sha256: digest } });
        // The probe's evidence reference is the record itself (an existing file under evidence/): the binding finding never depends on it.
        const covers = receipts.filter((receipt) => {
          try { return criticAddendumBindingFinding({ root, addendum: draft(receipt, recordPath, entry.sha256), record: entry.record, recordBytes: entry.bytes }) === null; }
          catch { return false; }
        });
        // C72 W4-K4 (B22): a slice of a passed split round is covered by that round's own range AND by the last round of its course; the receipt whose own range holds the commit decides (two such stay ambiguous).
        const cover = preferOwnRangeCover(covers, (receipt) => criticAddendumBindingFinding({ root, addendum: draft(receipt, recordPath, entry.sha256), record: entry.record, recordBytes: entry.bytes, options: { readCourseHistory: () => null } }) === null);
        if (cover === null) continue;
        const evidencePath = criticDispositionEvidencePath(taskId);
        const evidenceBytes = Buffer.from(criticDispositionEvidenceText({ taskId, recordPath, recordSha256: entry.sha256, candidateCommit: entry.record.candidateCommit,
          criticPacketId: cover.packetId, reviewCandidateCommit: cover.reviewCandidateCommit, criticReceiptSha256: cover.criticReceiptSha256 }), "utf8");
        if (!stale && existsSync(join(root, evidencePath)) && !readFileSync(join(root, evidencePath)).equals(evidenceBytes)) continue;
        plans.push({ taskId, addendumPath, evidencePath, evidenceBytes, cover, stale, addendum: draft(cover, evidencePath, sha256(evidenceBytes)) });
      } catch { /* this record is not derivable */ }
    }
  } catch { return { written: [], commitPaths: [] }; }
  const created = [];
  const written = [];
  const replaced = [];
  let current = null;
  try {
    for (const plan of plans) {
      current = plan.taskId;
      if (plan.stale) {
        for (const target of [join(root, plan.addendumPath), join(root, plan.evidencePath)]) {
          if (existsSync(target)) { replaced.push({ target, bytes: readFileSync(target) }); unlinkSync(target); }
        }
      }
      if (!existsSync(join(root, plan.evidencePath))) {
        writeFileSync(join(root, plan.evidencePath), plan.evidenceBytes, { flag: "wx" });
        created.push(join(root, plan.evidencePath));
      }
      const receipt = writeCriticDispositionAddendumObject({ repoRoot: root, addendum: plan.addendum }, { verifyBinding: criticAddendumBindingFinding });
      created.push(join(root, receipt.target));
      written.push({ taskId: plan.taskId, addendumPath: plan.addendumPath, evidencePath: plan.evidencePath, addendumSha256: receipt.sha256,
        criticPacketId: plan.cover.packetId, reviewCandidateCommit: plan.cover.reviewCandidateCommit, criticReceiptSha256: plan.cover.criticReceiptSha256 });
    }
  } catch (error) {
    for (const path of created.reverse()) { try { unlinkSync(path); } catch { /* already gone */ } }
    for (const { target, bytes } of replaced) { try { writeFileSync(target, bytes); } catch { /* the repository history still holds it */ } }
    fail("CLOSE-CRITIC-ADDENDA-WRITE-FAILED", `feature close preparation could not write the Critic addendum for ${current} (${error?.code ?? "write-failed"}); every file this attempt created was removed again and nothing was staged or committed; repair: remove what blocks the path or write the addendum by hand with node <plugin-root>/scripts/dispatch-record-write.mjs --repo-root <repo-root> --critic-addendum <request.json>, then plan the transition again`);
  }
  return { written, commitPaths: written.flatMap((entry) => [entry.addendumPath, entry.evidencePath]).sort() };
}

/** C72 W2-K1 (B22): the refusal names the receipt the addendum binds to (the digest used to be dug out of the lineage files by hand). Empty when no consumed receipt can be read. */
function receiptDigestNote(root) {
  try {
    const receipts = consumedCriticReceipts(root);
    if (receipts.length === 0) return "";
    return `. Consumed Critic receipts an addendum can bind to (criticPacketId, reviewCandidateCommit, criticReceiptSha256): ${receipts.slice(0, 8).map((receipt) => `${receipt.packetId} ${receipt.reviewCandidateCommit} ${receipt.criticReceiptSha256}`).join("; ")}${receipts.length > 8 ? `; and ${receipts.length - 8} more` : ""}`;
  } catch { return ""; }
}

function assertCourseCriticEvidence(root, feature, { audited, deriveAddenda = false }) {
  const directory = dirname(feature.planPath);
  // AC-108: the course is read through the shared reader (working copy under the Git common directory, else the tracked handover copy).
  let courseBytes;
  try { courseBytes = readSliceQueueSource(sliceQueueLocation({ root, planDir: directory }), { maxBytes: SLICE_QUEUE_MAX_BYTES }).bytes; }
  catch (error) {
    if (error?.code === "ENOENT") return;
    fail("CLOSE-DELIVERY-COURSE-INVALID", "the feature's delivery course is unreadable; the Critic evidence gate fails closed");
  }
  let ids, slices, legacyCourse = false;
  try {
    const course = JSON.parse(courseBytes.toString("utf8"));
    if (!validateSliceQueue(course).ok || course.feature !== feature.id) throw new Error("delivery course is invalid or belongs to another feature");
    slices = course.slices;
    legacyCourse = course.schema === "pipeline.slice-queue.v1";
    ids = slices.map((slice) => slice.id);
  } catch {
    fail("CLOSE-DELIVERY-COURSE-INVALID", "the feature's delivery course is invalid, oversized or belongs to another feature; the Critic evidence gate fails closed");
  }
  let coverage;
  try { coverage = evaluateRepositoryCriticSkipCoverage({ root, taskIds: ids }); }
  catch { fail("CLOSE-CRITIC-EVIDENCE-UNAVAILABLE", "Critic evidence coverage for the feature's delivery course could not be evaluated"); }
  if (coverage.requiredTaskIds.length > 0) {
    // D212 (N33): name WHY an addendum that exists does not bind (only findings about the uncovered ids), the route that writes the
    // addendum, and the current rule. The round cap this text used to state was removed by D190/D199.
    const missingMessage = (ids) => {
      const reasons = coverage.readFindings.filter((finding) => ids.some((id) => finding.includes(id))).slice(0, 3)
        .map((finding) => (finding.length > 300 ? `${finding.slice(0, 300)}...` : finding));
      const why = reasons.length > 0 ? ` (${reasons.join("; ")})` : "";
      return (`feature close preparation is blocked: ${ids.join(", ")} require a Critic and carry no matching Critic evidence${why}; repair: if a passed, consumed Critic receipt already covers the record (its own task id, or a feature-wide Critic course whose reviewed range contains the record's commit), write the byte-bound addendum with node <plugin-root>/scripts/dispatch-record-write.mjs --repo-root <repo-root> --critic-addendum <request.json> once for EACH uncovered record (one addendum file per record; the request file is the pipeline.critic-disposition-addendum.v1 object; see the close-feature skill), then plan the transition again; a failed receipt never binds without a PO residual acceptance of its minor findings (the PO's own attended step: node <plugin-root>/scripts/pipeline-state.mjs approve-residual-acceptance --by <name> --critic-packet <packet-id>), and a course closed by a residual acceptance covers the records of all its registered rounds when the addendum names the course's last round (its criticPacketId and reviewCandidateCommit are that round's); otherwise run the Critic dispatch for each of them, then write the addendum the same way; follow-up = correction-diff Critic only, over the previously reviewed commit to the new candidate; no round cap since D190/D199; a further correction-diff Critic round is always allowed; the hand-written route above is the exception, not the default: the close writes the addendum itself for every record that exactly one consumed Critic receipt covers (it tries that when the transition is planned, so the ids named here are ones it could not derive: no consumed receipt covers them, several do, or a read failed), so write one by hand only for a record the close left in this list${receiptDigestNote(root)}`);
    };
    // D223 (slice 2): only plan-transition derives; apply-transition re-runs this check and must stay a pure check.
    const derived = deriveAddenda ? deriveCriticAddenda(root, coverage.requiredTaskIds) : { written: [], commitPaths: [] };
    if (derived.written.length > 0) {
      const remaining = coverage.requiredTaskIds.filter((id) => !derived.written.some((entry) => entry.taskId === id));
      // C30K-K20: derive (never store) which written paths the project's ignore rules hide from git status; the force flag only when one is.
      // A failing check-ignore must not hide this stop: every path is then treated as possibly ignored (forced staging is always safe).
      let ignoredPaths;
      try { ignoredPaths = new Set(derived.commitPaths.length > 0 ? git(root, ["check-ignore", "--", ...derived.commitPaths], { accept: [0, 1] }).split("\n").map((line) => line.trim()).filter(Boolean) : []); }
      catch { ignoredPaths = new Set(derived.commitPaths); }
      const visibility = derived.commitPaths.map((path) => `${path} (${ignoredPaths.has(path) ? "ignored: git status does not show it" : "not ignored: git status shows it"})`).join("; ");
      const stageCommand = `git add ${ignoredPaths.size > 0 ? "-f " : ""}-- ${derived.commitPaths.join(" ")}`;
      const commitInstruction = `The Critic disposition addenda and their evidence files were written into the working tree and nothing was staged or committed. Written paths: ${visibility}. Commit exactly these paths in one evidence-only commit: ${stageCommand}; then git commit (suggested subject: ${ADDENDA_COMMIT_SUBJECT}), and plan this transition again after that commit.`;
      const covered = derived.written.map((entry) => `${entry.taskId} (Critic packet ${entry.criticPacketId})`).join(", ");
      fail("CLOSE-CRITIC-ADDENDA-WRITTEN", `feature close preparation wrote the byte-bound Critic addendum for ${covered}, because exactly one passed, consumed Critic receipt (or one registered Critic course) covers each of these records and no other does. ${commitInstruction}${remaining.length > 0 ? ` Still uncovered after that commit: ${missingMessage(remaining)}` : ""}`,
        { criticAddenda: { schema: "pipeline.close-critic-addenda-written.v1", written: derived.written, commitPaths: derived.commitPaths, commitInstruction, planAgain: true } });
    }
    fail("CLOSE-CRITIC-EVIDENCE-MISSING", missingMessage(coverage.requiredTaskIds));
  }
  // D52: a Critic slice of THIS course that is still scheduled (ready, no terminal dispatch record) means the
  // independent review has not happened; the close must not reach feature-close-prepared past it. Legacy v1
  // courses only: an item-owned course takes its done state from integration readiness, not from records.
  if (legacyCourse) {
    const scheduled = slices.filter((slice) => slice.tier === "critic" && slice.state === "ready" && !hasTerminalRecord(root, slice.id)).map((slice) => slice.id);
    if (scheduled.length > 0) {
      fail("CLOSE-CRITIC-SLICE-SCHEDULED", `feature close preparation is blocked: Critic slice ${scheduled.join(", ")} of the delivery course is still scheduled (no terminal dispatch record); repair: run the Critic review and record its evidence in the slice's dispatch record, or cancel the Critic slice through the sanctioned slice-queue route, then plan the transition again`);
    }
  }
  // ADR-0097 (K-28): the host could not run a maintenance delivery's configured verify at finalize (it recorded the row
  // deferredTo close-verify), so the close requires it green: a sealed green configured-verify receipt after the slice's red base,
  // inside this candidate. A pure read of the Verify receipts, on the audited and the plain route alike.
  const lackingGreen = maintenanceSlicesLackingGreenVerify({ commonDir: gitCommonDir(root), root, slices, candidateCommit: git(root, ["rev-parse", "HEAD"]) });
  if (lackingGreen.length > 0) {
    fail("CLOSE-MAINTENANCE-VERIFY-NOT-GREEN", `feature close preparation is blocked: maintenance slice ${lackingGreen.join(", ")} repairs the configured verify command, and no sealed green configured-verify receipt exists at a commit after its red base commit and inside this candidate (ADR-0097); repair: make the project verify green, then run a Verify in which the configured-verify suite runs (node <plugin-root>/scripts/verify-evidence-producer.mjs --root <repo-root> --mode candidate when the calibration registers no verifyImpact areas; otherwise --mode release --out scratch/maintenance-configured-verify.json, which keeps the candidate evidence in place), then plan the transition again`);
  }
  let authorship;
  try { authorship = classifyCourseAuthorship({ root, slices, candidateCommit: git(root, ["rev-parse", "HEAD"]) }); }
  catch { fail("CLOSE-AUTHORSHIP-UNAVAILABLE", "the authorship record of the feature's delivery course could not be read"); }
  if (authorship.orchestratorCommit.length > 0 && !audited) {
    fail("CLOSE-AUTHORSHIP-COMMIT-ONLY", `feature close preparation is blocked: ${authorship.orchestratorCommit.join(", ")} carry no dispatch record, only their \`Dispatch: <slice> (goldfish)\` commit (D27); repair: record the candidate's passing Verify and its Critic review as a Critic/Verify lifecycle, then plan the transition again with --audit-request <path> --critic-verify-lifecycle <id>, which binds them to this exact candidate`);
  }
  return authorship;
}

async function transitionPlan(values, { deriveCriticAddenda = false } = {}) {
  const root = physicalRoot(values.root);
  if (!ID.test(values.lifecycle ?? "") || !COORDINATOR_PHASES.includes(values.phase)
    || typeof values.actor !== "string" || values.actor.trim() === "") fail("CLOSE-ARGS", "transition identity is invalid");
  if (values.phase === "feature-close-prepared" && !ARCHITECTURE_IMPACTS.has(values.architectureImpact)) {
    fail("CLOSE-ARCHITECTURE-IMPACT", "feature close preparation requires one typed architecture impact");
  }
  if (values.phase !== "feature-close-prepared" && values.architectureImpact !== undefined) {
    fail("CLOSE-ARCHITECTURE-IMPACT", "architecture impact is accepted only for feature-close-prepared");
  }
  if (values.phase !== "feature-close-prepared" && values.auditRequest !== undefined) {
    fail("CLOSE-AUDIT-ARGS", "--audit-request is accepted only for feature-close-prepared");
  }
  if (values.phase !== "feature-close-prepared" && values.criticVerifyLifecycle !== undefined) {
    fail("CLOSE-CRITIC-VERIFY-ARGS", "--critic-verify-lifecycle is accepted only for feature-close-prepared");
  }
  // D4a (candidate 19): with an active push approval the push threat model must be usable before the Critic/audit step starts; a refusal reads nothing else and changes nothing.
  if (values.phase === "feature-close-prepared") {
    const threatModel = pushThreatModelVerdict(root);
    if (threatModel.active && !threatModel.ok) fail(threatModel.code, pushThreatModelRefusalText(threatModel, "feature close"));
  }
  const common = gitCommonDir(root);
  const stored = readCloseCoordinator(common, values.lifecycle);
  if (!coordinatorNextPhases(stored.coordinator.phase).includes(values.phase)
    && !(stored.coordinator.phase === "cleanup-complete" && values.phase === "cleanup-complete")
    && !(stored.coordinator.phase === "candidate-frozen" && values.phase === "candidate-frozen")) {
    fail("CLOSE-ORDER", "transition is not reachable");
  }
  if (["closed-local", "delivered", "release-eligible", "promoted"].includes(values.phase)
    && stored.coordinator.cleanup.status !== "complete") {
    fail("CLOSE-CLEANUP", cleanupStopText({ root, lifecycle: values.lifecycle, status: stored.coordinator.cleanup.status }));
  }
  if (values.phase === "delivered"
    && !SHA256.test(stored.coordinator.publication?.readbackReceiptDigest ?? "")) {
    fail("CLOSE-PUBLICATION", "delivery requires exact publication readback");
  }
  const advance = {
    expectedRevision: stored.coordinator.revision,
    expectedStateSha256: lifecycleDigest(stored.coordinator),
    phase: values.phase,
    inputDigest: null,
    observedDigest: null,
  };
  const snapshot = stateSnapshot(root);
  if (stored.coordinator.candidateOid !== null
    && values.phase !== "candidate-frozen") {
    const candidate = gitCandidate(root);
    if (candidate.oid !== stored.coordinator.candidateOid
      || candidate.tree !== stored.coordinator.candidateTree) {
      fail("CLOSE-CANDIDATE-DRIFT", "the frozen candidate changed before the requested transition");
    }
  }
  let boundEvidenceSha256 = null;
  let audit = null;
  let courseAuthorship = null;
  let criticCarryNotice = null;
  let criticStatus = null;
  if (values.phase === "checkpointed") {
    const feature = activeFeature(snapshot.state);
    if (feature.id !== stored.coordinator.featureId) fail("CLOSE-FEATURE", "checkpoint feature drifted");
    advance.inputDigest = snapshot.sha256;
    advance.observedDigest = snapshot.sha256;
  } else if (values.phase === "feature-close-prepared") {
    const observed = authorityFromState(root, snapshot, { requireResult: true });
    const closeRequest = continuityCloseRequest(root, snapshot, values.continuityCloseRequest);
    if (canonical(observed.feature) !== canonical(stored.coordinator.activeFeature)) fail("CLOSE-FEATURE", "feature-close identity drifted");
    const registeredManifest = `${dirname(observed.feature.planPath).split(sep).join("/")}/lifecycle.json`;
    let hasRegisteredManifest = false;
    try { lstatSync(join(root, registeredManifest)); hasRegisteredManifest = true; }
    catch (error) { if (error?.code !== "ENOENT") fail("CLOSE-PACKAGE", "registered feature package path is unreadable"); }
    if (hasRegisteredManifest) {
      const checked = validateFeaturePackage(root, registeredManifest);
      if (!checked.ok) {
        const digestOnly = checked.findings.every((finding) => /: digest does not bind file bytes$/u.test(finding));
        // C30I-S7 (AC-110): the refusal names the entry, both digests and the sanctioned route (never a hand edit of the manifest).
        const digestRoute = digestOnly ? featurePackageDigestRoute(root, registeredManifest) : null;
        fail("CLOSE-PACKAGE", `registered feature package is inconsistent: ${checked.findings.join("; ")}${digestOnly ? `; the package only lags its bytes: apply the feature-package-reconcile plan for ${registeredManifest} (the Result bootstrap completion names its --plan-sha256 and whether the agent runs it or the PO signs it), then plan this transition again on the same lifecycle` : ""}${digestRoute === null ? "" : `. ${digestRoute}`}`);
      }
      const packageValue = readJsonFile(root, registeredManifest, "feature package").value;
      for (const [kind, path, digest] of [
        ["prd", observed.feature.planPath, observed.authority.prdSha256],
        ["spec", snapshot.state.planApproval?.poGateAuthority?.specPath, observed.authority.specSha256],
        ["result", snapshot.state.continuity?.authority?.result?.path, observed.authority.implementationResultSha256],
      ]) {
        // Result is a required package artifact even when its metadata marks it
        // non-authoritative; Continuity State still binds its exact current bytes.
        const entries = packageValue.artifacts?.filter((item) => item?.class === kind
          && (kind === "result" || item.authority === true)) ?? [];
        if (entries.length !== 1 || entries[0].path !== path || entries[0].sha256 !== digest) fail("CLOSE-PACKAGE-AUTHORITY", `registered package ${kind} does not bind current State authority`);
      }
    }
    courseAuthorship = assertCourseCriticEvidence(root, observed.feature, { audited: values.auditRequest !== undefined, deriveAddenda: deriveCriticAddenda });
    // ADR-0095: every approved Spec addendum of an active package is covered by a registered Critic round, and no addendum file at the
    // candidate is unapproved or unregistered.
    const addendumGate = specAddendumCloseFindings({ root, candidateCommit: git(root, ["rev-parse", "HEAD"]) });
    if (!addendumGate.ok) fail("CLOSE-SPEC-ADDENDUM-UNCOVERED", `feature close preparation is blocked by the Spec addenda: ${addendumGate.findings.slice(0, 5).join("; ")}${addendumGate.findings.length > 5 ? `; and ${addendumGate.findings.length - 5} more` : ""}`);
    // C29 (Claude greenfield run 3, L1): an earlier blocker/major that a later round marked fixed with no reviewed code change since stays open for the close.
    const lapsed = readLapsedCriticFindings({ repoRoot: root, featureId: observed.feature.id, candidateCommit: git(root, ["rev-parse", "HEAD"]), gitCommonDir: common, projectDir: root });
    // ADR-0096 (D248, Claude test run 3 L4): every gate-definition change of the range carries a proof; no cut-off (PO tile).
    const gateChanges = gateDefinitionChangeReadback({ rootDir: root, featureId: observed.feature.id, commonDir: common,
      specDirectory: specDirectoryOf(snapshot.state.planApproval?.poGateAuthority?.specPath ?? snapshot.state.continuity?.authority?.spec?.path) });
    if (gateChanges.status === "unproven") fail("CLOSE-GATE-CHANGE-UNPROVEN", `feature close preparation is blocked: ${gateChanges.unproven.length} change(s) of a gate-definition file in this feature's range carry no proof: ${gateChanges.unproven.slice(0, 5).map(describeGateDefinitionChange).join("; ")}${gateChanges.unproven.length > 5 ? `; and ${gateChanges.unproven.length - 5} more` : ""}. Repair: ${gateChangeAcknowledgementRepair()}. ${gateChangeWayOutText()}`);
    if (gateChanges.status === "unavailable") fail("CLOSE-GATE-CHANGE-UNREADABLE", `feature close preparation is blocked: the gate-definition changes of this feature's range could not be read (${gateChanges.reason}); a close never passes an unread range`);
    if (lapsed.status === "open") fail("CLOSE-CRITIC-EARLIER-FINDINGS-OPEN", `feature close preparation is blocked: ${lapsed.open.length} blocker/major finding(s) of an earlier Critic round were never corrected in a reviewed round: ${lapsed.open.slice(0, 5).map(describeLapsedFinding).join("; ")}${lapsed.open.length > 5 ? `; and ${lapsed.open.length - 5} more` : ""}. Repair: ${lapsedFindingsRepair({ open: lapsed.open, pendingTerminalAcceptance: lapsed.pendingTerminalAcceptance ?? [], latestPacketId: lapsed.latestPacketId ?? null })}`);
    // A missing slice queue says nothing about whether the whole candidate
    // received independent review. Resolve the State and package contracts.
    // The audit route below reads the consumed Critic packet and exact Verify
    // lifecycle; a self-authored design receipt cannot stand in for either.
    if (values.auditRequest === undefined) {
      const miniEligibility = assessMiniCloseCriticEligibility({ rootDir: root, state: snapshot.state, featureId: observed.feature.id });
      const reviewReq = miniEligibility.mini ? miniEligibility.reviewRequirement : resolvePublicationReviewRequirement(snapshot.state, { rootDir: root });
      if (reviewReq.required) {
        const detail = reviewReq.code === "REVIEW-MINI-CRITICAL-SURFACE-REQUIRED"
          ? `mini feature close touched critical surface (${miniEligibility.skipDecision.triggers?.join(", ") || miniEligibility.skipDecision.reason}); independent Critic and audit route are strictly mandatory`
          : "rigor >= 1 feature close requires the candidate-bound Critic/Verify audit route";
        fail("CLOSE-QUALIFICATION-REQUIRED", `${detail}: record the candidate's passing Verify and its Critic review as a Critic/Verify lifecycle, then plan this transition again with --audit-request <path> --critic-verify-lifecycle <id> (the request file has schema pipeline.feature-close-audit-request.v1 and names the same lifecycle id)`);
      }
      if (miniEligibility.skipDecision?.skip) criticStatus = miniEligibility.skipDecision.criticStatus;
    }
    if (values.auditRequest !== undefined) {
      const request = auditRequest(root, values.auditRequest);
      if (!SHA256.test(values.criticVerifyLifecycle ?? "") || values.criticVerifyLifecycle !== request.value.criticVerifyLifecycleId) {
        fail("CLOSE-CRITIC-VERIFY-ARGS", "coordinator request and audit request must name the same exact Critic/Verify lifecycle ID");
      }
      const options = {
        repositoryRoot: root,
        featureId: observed.feature.id,
        candidate: { commit: git(root, ["rev-parse", "HEAD"]), tree: git(root, ["rev-parse", "HEAD^{tree}"]) },
        manifestPath: request.value.manifestPath,
        coreVersion: request.value.coreVersion,
        packs: request.value.packs,
        ...(request.value.evidence !== undefined ? { evidence: request.value.evidence } : {}),
      };
      // P3: the signed approval proofs that authorized this candidate travel in the bundle's proofs/ directory (public proof objects only).
      const collectedProofs = collectAuditProofs({ common, candidate: options.candidate, state: snapshot.state });
      if (collectedProofs.proofs.length > 0) options.proofs = collectedProofs.proofs;
      // C72b C1 (B28): the raw design-approval request and the push request travel in the bundle beside the proofs they were signed over.
      const approvalRequestPaths = approvalRequestPathsOf(root, snapshot.state);
      if (approvalRequestPaths.length > 0) options.evidence = { ...(options.evidence ?? {}), approvalRequestPaths };
      // C30K-K15: the gaps the collector computed (a chat plan approval, an override that retains no proof, a proof that is not carriable) are named in the manifest as typed gap items; nothing blocks.
      const approvalGaps = auditApprovalGaps(collectedProofs);
      if (approvalGaps.length > 0) options.evidence = { ...(options.evidence ?? {}), approvalGaps };
      const packageValue = readJsonFile(root, options.manifestPath, "audit package").value;
      // C54: dated-spec-folder Result split — when Continuity binds result.md beside the dated PRD while
      // specs/<featureId>/lifecycle.json still carries its generated non-authoritative stub, bind the
      // authoritative dated-folder Result into the audit plan and bundle without rewriting HEAD.
      const continuityResult = snapshot.state.continuity?.authority?.result ?? null;
      const prdDir = typeof observed.feature.planPath === "string" && observed.feature.planPath.includes("/")
        ? observed.feature.planPath.slice(0, observed.feature.planPath.lastIndexOf("/")) : null;
      const packageResults = packageValue.artifacts?.filter((item) => item?.class === "result") ?? [];
      if (continuityResult !== null && prdDir !== null && prdDir !== `specs/${observed.feature.id}`
        && continuityResult.path === `${prdDir}/result.md`
        && continuityResult.sha256 === observed.authority.implementationResultSha256
        && packageResults.length === 1 && packageResults[0].path === `specs/${observed.feature.id}/result.md`
        && packageResults[0].authority === false && packageResults[0].mutability === "immutable") {
        options.authoritativeResult = { path: continuityResult.path, sha256: observed.authority.implementationResultSha256 };
      }
      let auditPlan = await planFeatureCloseAudit(options);
      if (auditPlan.status === "blocked") fail(auditPlan.code, auditPlan.remedy ?? "feature-close audit preflight refused");
      if (auditPlan.result.sha256 !== observed.authority.implementationResultSha256) fail("CLOSE-AUDIT-RESULT", "audit Result differs from active feature authority");
      const specPath = snapshot.state.planApproval?.poGateAuthority?.specPath;
      for (const [kind, path, digest] of [["prd", observed.feature.planPath, observed.authority.prdSha256], ["spec", specPath, observed.authority.specSha256]]) {
        const artifact = packageValue.artifacts?.find((item) => item?.class === kind);
        if (artifact?.path !== path || artifact?.sha256 !== digest) fail("CLOSE-AUDIT-AUTHORITY", "audit package must bind the exact approved PRD and Spec");
      }
      const lifecycle = auditLifecycleReadback({ root, common, request, auditPlan });
      // C21E: the signed PO acknowledgement of a caller-authored Critic is part of what authorized this close, so it travels with the other proofs.
      const acknowledgement = lifecycle.criticIndependence.acknowledgement;
      if (acknowledgement?.mode === "signature") {
        const withAcknowledgement = collectAuditProofs({ common, candidate: options.candidate, state: snapshot.state, criticPacketId: acknowledgement.packetId });
        const acknowledgementGaps = auditApprovalGaps(withAcknowledgement); // C30K-K15: a proof of this call that is not carriable is named too
        const gapsGrew = acknowledgementGaps.length > approvalGaps.length;
        if (gapsGrew) options.evidence = { ...(options.evidence ?? {}), approvalGaps: acknowledgementGaps };
        if (withAcknowledgement.proofs.length > (options.proofs?.length ?? 0) || gapsGrew) {
          if (withAcknowledgement.proofs.length > (options.proofs?.length ?? 0)) options.proofs = withAcknowledgement.proofs;
          auditPlan = await planFeatureCloseAudit(options);
          if (auditPlan.status === "blocked") fail(auditPlan.code, auditPlan.remedy ?? "feature-close audit preflight refused");
        }
      }
      audit = {
        options,
        planSha256: auditPlan.planSha256,
        requestSha256: request.sha256,
        criticVerifyLifecycleId: request.value.criticVerifyLifecycleId,
        criticVerifyLifecycleReceiptSha256: lifecycle.lifecycle.receiptSha256,
        verifyEvidencePath: auditPlan.qualification.path,
        verifyEvidenceSha256: auditPlan.qualification.sha256,
      };
      advance.featureCloseAudit = {
        auditPlanSha256: audit.planSha256,
        auditReceiptSha256: lifecycle.lifecycle.receiptSha256,
        criticVerifyLifecycleId: audit.criticVerifyLifecycleId,
        criticVerifyLifecycleReceiptSha256: audit.criticVerifyLifecycleReceiptSha256,
        outputPath: auditPlan.qualification.path,
      };
      advance.inputDigest = sha256(canonical({
        pipelineStateSha256: snapshot.sha256,
        continuityCloseRequestSha256: closeRequest?.sha256 ?? null,
        auditPlanSha256: audit.planSha256,
        criticVerifyLifecycleId: audit.criticVerifyLifecycleId,
        criticVerifyLifecycleReceiptSha256: audit.criticVerifyLifecycleReceiptSha256,
        verifyEvidenceSha256: audit.verifyEvidenceSha256,
      }));
    } else {
      advance.featureCloseAudit = null;
      advance.inputDigest = sha256(canonical({
        pipelineStateSha256: snapshot.sha256,
        continuityCloseRequestSha256: closeRequest?.sha256 ?? null,
      }));
    }
    advance.authority = observed.authority;
    advance.architectureImpact = values.architectureImpact;
    advance.observedDigest = observed.authority.implementationResultSha256;
  } else if (values.phase === "tracked-close-finalized") {
    const tracked = evidence(root, common, values.lifecycle, values.evidence, "pipeline.close-tracked-effects.v1", [
      "schema", "resultSha256", "backlogSha256", "handoverSha256", "historySha256",
      "telemetrySha256", "retrospectiveSha256", "pipelineStateSha256",
    ], { optionalKeys: ["emptyInputs"] });
    for (const [key, value] of Object.entries(tracked.value)) if (key !== "schema" && key !== "emptyInputs" && !SHA256.test(value ?? "")) fail("CLOSE-EVIDENCE", "tracked effect digest is invalid");
    // PO rule 2026-11-01: an empty input is marked, never passed off as a hash of something. The label is optional for evidence written before it existed; a label that is present must be true.
    const emptyLabels = tracked.value.emptyInputs;
    if (emptyLabels !== undefined && (!Array.isArray(emptyLabels) || emptyLabels.some((key) => key === "schema" || key === "emptyInputs" || tracked.value[key] !== EMPTY_SHA256))) fail("CLOSE-EVIDENCE", "tracked effect emptyInputs names a digest that is not the empty digest");
    const closed = snapshot.state.closedFeatures?.at(-1);
    if (snapshot.state.activeFeature !== undefined
      || closed?.id !== stored.coordinator.featureId
      || closed?.coordinatorClose?.lifecycleId !== stored.coordinator.lifecycleId
      || closed?.coordinatorClose?.stateSha256 !== lifecycleDigest(stored.coordinator)
      || tracked.value.pipelineStateSha256 !== snapshot.sha256
      || tracked.value.resultSha256 !== stored.coordinator.authority.implementationResultSha256) {
      fail("CLOSE-TRACKED", "tracked close postimage is incomplete or drifted");
    }
    boundEvidenceSha256 = tracked.sha256;
    advance.inputDigest = tracked.sha256;
    advance.observedDigest = snapshot.sha256;
  } else if (values.phase === "candidate-frozen") {
    const candidate = gitCandidate(root);
    advance.candidateOid = candidate.oid;
    advance.candidateTree = candidate.tree;
    advance.inputDigest = snapshot.sha256;
    advance.observedDigest = sha256(canonical(candidate));
    // C72b C1 (B28): the close commit must hold the audit bundle as built: verified in a fresh clone of the candidate, removed again, or the typed CLOSE-AUDIT-FRESH-CHECKOUT.
    const bundleDir = stored.coordinator.featureCloseAudit?.outputPath;
    if (typeof bundleDir === "string") verifyBundleInFreshClone({ root, common, commit: candidate.oid, bundleDir });
    // Candidate 17: reported beside the plan, outside its digest (like courseAuthorship); never a refusal here.
    criticCarryNotice = criticCarryAdvisory({ repoRoot: root, featureId: stored.coordinator.featureId, candidateCommit: candidate.oid });
    if (stored.coordinator.phase === "candidate-frozen") {
      // Candidate 16a: renew the freeze to a successor commit (security fixes found after the freeze). The close artefacts the earlier
      // phases bound must be unchanged, and the new candidate must descend from the frozen one; the changed paths enter the digest.
      const frozen = stored.coordinator.candidateOid;
      if (candidate.oid === frozen) fail("CLOSE-REFREEZE", "HEAD is already the frozen candidate; commit the change first, then plan the re-freeze again");
      let descends = true;
      try { git(root, ["merge-base", "--is-ancestor", frozen, candidate.oid]); } catch { descends = false; }
      if (!descends) fail("CLOSE-REFREEZE", "the new candidate does not descend from the frozen candidate; a re-freeze moves forward only");
      const changed = git(root, ["diff", "--name-only", frozen, candidate.oid, "--"]).split("\n").filter(Boolean);
      const featureId = stored.coordinator.featureId;
      const protectedPaths = changed.filter((path) => path === snapshot.path || path.startsWith(`audit-bundles/${featureId}/`)
        || path.startsWith(`specs/${featureId}/`));
      if (protectedPaths.length > 0) fail("CLOSE-REFREEZE", `the successor commit changes close artefacts that earlier phases bound (${protectedPaths.slice(0, 5).join(", ")}); a re-freeze only admits changes elsewhere`);
      advance.observedDigest = sha256(canonical({ ...candidate, renewedFrom: frozen, changedPaths: changed }));
    }
  } else if (values.phase === "final-verify-green") {
    const verified = evidence(root, common, values.lifecycle, values.evidence, "pipeline.close-final-verification.v1", [
      "schema", "candidateOid", "candidateTree", "verifyStatus", "verifySha256",
      "securityStatus", "securitySha256",
    ], { privateOnly: true, optionalKeys: ["securityCoverage", "criticStatus"] }); // C29e T4: coverage label, absent on records of earlier closes
    if (verified.value.candidateOid !== stored.coordinator.candidateOid
      || verified.value.candidateTree !== stored.coordinator.candidateTree
      || verified.value.verifyStatus !== "green" || !SHA256.test(verified.value.verifySha256 ?? "")
      || verified.value.securityStatus !== "green" || !SHA256.test(verified.value.securitySha256 ?? "")
      || (Object.hasOwn(verified.value, "securityCoverage") && !CLOSE_SECURITY_COVERAGE.includes(verified.value.securityCoverage))) {
      fail("CLOSE-VERIFY", "final Verify/Security evidence is not green for the frozen candidate");
    }
    const candidate = gitCandidate(root);
    if (candidate.oid !== stored.coordinator.candidateOid || candidate.tree !== stored.coordinator.candidateTree) fail("CLOSE-CANDIDATE-DRIFT", "candidate changed after freeze");
    boundEvidenceSha256 = verified.sha256;
    advance.candidateOid = candidate.oid;
    advance.candidateTree = candidate.tree;
    advance.inputDigest = verified.sha256;
    advance.observedDigest = sha256(canonical(verified.value));
  } else if (values.phase === "publication-authorized") {
    if (!values.authorized) fail("CLOSE-AUTHORIZATION", "publication requires separate authorization");
    const authorization = evidence(root, common, values.lifecycle, values.evidence, "pipeline.close-publication-authorization.v1", [
      "schema", "candidateOid", "candidateTree", "channel", "destinationDigest", "authorizedBy", "authorizedAt",
    ], { privateOnly: true });
    if (authorization.value.candidateOid !== stored.coordinator.candidateOid
      || authorization.value.candidateTree !== stored.coordinator.candidateTree
      || !["private", "neutral-public"].includes(authorization.value.channel)
      || !SHA256.test(authorization.value.destinationDigest ?? "")
      || typeof authorization.value.authorizedBy !== "string" || authorization.value.authorizedBy === ""
      || typeof authorization.value.authorizedAt !== "string" || authorization.value.authorizedAt === "") {
      fail("CLOSE-AUTHORIZATION", "publication authorization is invalid");
    }
    boundEvidenceSha256 = authorization.sha256;
    advance.authorization = true;
    advance.publicationAuthorization = {
      channel: authorization.value.channel,
      destinationDigest: authorization.value.destinationDigest,
      evidenceSha256: authorization.sha256,
    };
    advance.inputDigest = authorization.sha256;
    advance.observedDigest = sha256(canonical(authorization.value));
  } else if (values.phase === "published" || values.phase === "readback-confirmed") {
    const keys = [
      "schema", "status", "code", "channel", "transactionId", "destinationDigest",
      "destinationRef", "candidateOid", "candidateTree", "authorityRawSha256",
      "publicationReceiptDigest", "executorSha256", "pushAttempted", "readback",
      "receiptSha256",
    ];
    const publication = evidence(root, common, values.lifecycle, values.publication, PUBLICATION_EXECUTOR_RESULT_SCHEMA, keys, { privateOnly: true });
    try { validatePublicationExecutorResult(publication.value); } catch {
      fail("CLOSE-PUBLICATION", "fixed publication executor receipt is invalid");
    }
    if (publication.value.status !== "closed"
      || publication.value.candidateOid !== stored.coordinator.candidateOid
      || publication.value.candidateTree !== stored.coordinator.candidateTree) {
      fail("CLOSE-PUBLICATION", "fixed publication executor did not close the frozen candidate");
    }
    if (values.phase === "published"
      && (publication.value.channel !== stored.coordinator.publicationAuthorization?.channel
        || publication.value.destinationDigest
          !== stored.coordinator.publicationAuthorization?.destinationDigest)) {
      fail("CLOSE-PUBLICATION", "publication does not match the durable authorization");
    }
    if (values.phase === "readback-confirmed"
      && (publication.value.channel !== stored.coordinator.publication?.channel
        || publication.value.destinationDigest !== stored.coordinator.publication?.destinationDigest
        || publication.value.destinationRef !== stored.coordinator.publication?.ref
        || publication.value.publicationReceiptDigest
          !== stored.coordinator.publication?.publicationReceiptDigest)) {
      fail("CLOSE-PUBLICATION", "readback does not match the durable publication");
    }
    advance.publication = {
      channel: publication.value.channel,
      destinationDigest: publication.value.destinationDigest,
      ref: publication.value.destinationRef,
      oid: publication.value.candidateOid,
      tree: publication.value.candidateTree,
      publicationReceiptDigest: publication.value.publicationReceiptDigest,
      readbackReceiptDigest: values.phase === "readback-confirmed" ? publication.value.receiptSha256 : null,
    };
    boundEvidenceSha256 = publication.sha256;
    advance.inputDigest = publication.sha256;
    advance.observedDigest = sha256(canonical(publication.value));
  } else if (values.phase === "cleanup-complete") {
    const cleanup = evidence(root, common, values.lifecycle, values.evidence, "pipeline.close-cleanup-receipt.v1", [
      "schema", "status", "evidenceDigest", "candidateOid", "candidateTree",
    ], { privateOnly: true });
    if (!["complete", "uncertain"].includes(cleanup.value.status)
      || !SHA256.test(cleanup.value.evidenceDigest ?? "")
      || cleanup.value.candidateOid !== stored.coordinator.candidateOid
      || cleanup.value.candidateTree !== stored.coordinator.candidateTree) fail("CLOSE-CLEANUP", "cleanup evidence is invalid");
    boundEvidenceSha256 = cleanup.sha256;
    advance.cleanupStatus = cleanup.value.status;
    advance.cleanupEvidenceDigest = cleanup.value.evidenceDigest;
    advance.inputDigest = cleanup.sha256;
    advance.observedDigest = cleanup.value.evidenceDigest;
  } else if (["release-eligible", "promoted"].includes(values.phase)) {
    if (!values.authorized) fail("CLOSE-AUTHORIZATION", `${values.phase} requires a separate authorization`);
    const gate = evidence(root, common, values.lifecycle, values.evidence, `pipeline.close-${values.phase}-authorization.v1`, [
      "schema", "candidateOid", "candidateTree", "authorizedBy", "authorizedAt", "authorizationDigest",
    ], { privateOnly: true });
    if (gate.value.candidateOid !== stored.coordinator.candidateOid || gate.value.candidateTree !== stored.coordinator.candidateTree
      || !SHA256.test(gate.value.authorizationDigest ?? "")) fail("CLOSE-AUTHORIZATION", `${values.phase} authorization is invalid`);
    boundEvidenceSha256 = gate.sha256;
    advance.authorization = true;
    advance.inputDigest = gate.sha256;
    advance.observedDigest = gate.value.authorizationDigest;
  } else {
    advance.inputDigest = lifecycleDigest(stored.coordinator);
    advance.observedDigest = snapshot.sha256;
  }
  if (!SHA256.test(advance.inputDigest ?? "") || !SHA256.test(advance.observedDigest ?? "")) fail("CLOSE-DIGEST", "transition digests are invalid");
  const payload = {
    schema: "pipeline.close-coordinator.transition-plan.v1",
    root,
    lifecycleId: values.lifecycle,
    actor: values.actor.trim(),
    expectedRevision: stored.coordinator.revision,
    expectedStateSha256: lifecycleDigest(stored.coordinator),
    expectedRawSha256: stored.rawDigest,
    phase: values.phase,
    architectureImpact: values.architectureImpact ?? null,
    evidenceSha256: boundEvidenceSha256,
    audit,
    advance,
  };
  const digest = planDigest(payload);
  // D55 Q1: the course's authorship classification is reported beside the plan, outside its digest. It names the
  // `unrecorded` slices the gate does not refuse, so the close states them instead of passing them silently.
  return { ...payload, planSha256: digest, ...(courseAuthorship ? { courseAuthorship } : {}),
    ...(criticCarryNotice ? { criticCarryAdvisory: criticCarryNotice } : {}),
    ...(criticStatus ? { criticStatus } : {}),
    nextAction: action("apply-transition", { ...values, root }, digest) };
}

async function applyTransition(values, suppliedDigest) {
  const root = physicalRoot(values.root);
  const common = gitCommonDir(root);
  const prior = readCloseCoordinator(common, values.lifecycle);
  const priorEffect = prior.coordinator.effects.at(-1);
  if (prior.coordinator.phase === values.phase) {
    if (priorEffect?.operationSha256 === suppliedDigest) {
      const completion = coordinatorCompletion(prior.coordinator.phase);
      const result = {
        schema: "pipeline.close-coordinator.apply.v1",
        status: "replayed",
        phase: prior.coordinator.phase,
        completion,
        identity: { lifecycleId: prior.coordinator.lifecycleId, featureId: prior.coordinator.featureId },
        integrity: { coordinatorStateSha256: lifecycleDigest(prior.coordinator), persistedRecordSha256: prior.rawDigest },
        stateSha256: lifecycleDigest(prior.coordinator),
        rawSha256: prior.rawDigest,
      };
      if (prior.coordinator.phase === "feature-close-prepared") {
        const request = continuityCloseRequest(root, stateSnapshot(root), values.continuityCloseRequest);
        preparedAuditReadback(root, common, prior.coordinator, request);
        result.nextAction = featureCloseAction(values, prior.coordinator);
        result.auditIndex = closeAuditIndex(root, common, prior.coordinator, { replay: true });
      }
      return result;
    }
    if (!(values.phase === "cleanup-complete"
      && prior.coordinator.cleanup.status === "uncertain")
      && values.phase !== "candidate-frozen") {
      fail("CLOSE-REPLAY", "transition conflicts with the durable phase");
    }
  }
  const plan = await transitionPlan(values);
  if (plan.planSha256 !== suppliedDigest) fail("CLOSE-PLAN", "transition plan digest drifted");
  const stored = readCloseCoordinator(common, plan.lifecycleId);
  if (stored.rawDigest !== plan.expectedRawSha256 || lifecycleDigest(stored.coordinator) !== plan.expectedStateSha256) fail("CLOSE-CAS", "coordinator changed after planning");
  let auditBinding;
  if (plan.audit !== null) {
    const executed = await executeFeatureCloseAudit({ options: plan.audit.options, lifecycleId: plan.lifecycleId,
      expectedPlanSha256: plan.audit.planSha256, activate: true, readRunFacts: (dir) => closeRunFacts(dir, { audit: auditRunnerTranscripts }) });
    if (!new Set(["verified-pending-close", "replayed"]).has(executed.status)) fail(executed.code ?? "CLOSE-AUDIT-FAILED", `audit bundle did not verify; feature remains open${typeof executed.detail === "string" ? ` (${executed.detail})` : ""}`);
    const lifecycle = auditLifecycleReadback({ root, common, request: { value: { criticVerifyLifecycleId: plan.audit.criticVerifyLifecycleId } }, auditPlan: executed.receipt ? { ...((JSON.parse(readFileSync(executed.receiptPath, "utf8"))).plan) } : null });
    if (lifecycle.lifecycle.receiptSha256 !== plan.audit.criticVerifyLifecycleReceiptSha256) fail("CLOSE-CRITIC-VERIFY-DRIFT", "Critic/Verify lifecycle changed while audit bundle was built");
    if (readCloseCoordinator(common, plan.lifecycleId).rawDigest !== stored.rawDigest || stateSnapshot(root).sha256 !== plan.advance.authority.pipelineStateSha256) fail("CLOSE-CAS", "State changed while audit bundle was built; bundle is preserved for reconciliation");
    auditBinding = {
      auditPlanSha256: plan.audit.planSha256,
      auditReceiptSha256: executed.receiptSha256,
      criticVerifyLifecycleId: plan.audit.criticVerifyLifecycleId,
      criticVerifyLifecycleReceiptSha256: plan.audit.criticVerifyLifecycleReceiptSha256,
      outputPath: executed.receipt.outputPath,
    };
  }
  const next = advanceCloseCoordinator(stored.coordinator, {
    ...plan.advance,
    ...(auditBinding === undefined ? {} : { featureCloseAudit: auditBinding }),
    operationSha256: suppliedDigest,
  });
  const saved = storeCloseCoordinator({ gitCommonDir: common, coordinator: next, expectedRawSha256: stored.rawDigest });
  const result = {
    schema: "pipeline.close-coordinator.apply.v1",
    status: saved.written ? "applied" : "replayed",
    phase: next.phase,
    completion: coordinatorCompletion(next.phase),
    identity: { lifecycleId: next.lifecycleId, featureId: next.featureId },
    integrity: { coordinatorStateSha256: lifecycleDigest(next), persistedRecordSha256: saved.rawDigest },
    stateSha256: lifecycleDigest(next),
    rawSha256: saved.rawDigest,
  };
  if (next.phase === "feature-close-prepared") {
    result.nextAction = featureCloseAction(values, next);
    result.auditIndex = closeAuditIndex(root, common, next);
    if (plan.criticStatus) result.criticStatus = plan.criticStatus;
  }
  return result;
}

// The close driver: one helper step over the existing plan/apply pairs, in the spirit of the onboarding driver. It never invents an input,
// never applies a human-gate phase, and applies at most one transition per call; every refusal of transitionPlan/applyTransition passes through.
// The runbook link of a drive call (C19-G5): the close-runbook step the call is about, set as soon as the drive knows it, and the root the
// once-per-session marker lives under. Module state only because the refusal path of this script's catch block needs both.
let driveStep = "checkpointed";

let driveRoot = null;

const driveRunbook = (result, refused) => attachRunbookLink(result, { pathId: "close", step: driveStep, refused, rootDir: driveRoot });

async function driveClose(values, { apply, dryRun = false }) {
  const root = physicalRoot(values.root);
  if (!ID.test(values.lifecycle ?? "") || typeof values.actor !== "string" || values.actor.trim() === "") fail("CLOSE-ARGS", "drive identity is invalid");
  const common = gitCommonDir(root);
  const stored = readCloseCoordinator(common, values.lifecycle);
  const phase = stored.coordinator.phase;
  if (Object.hasOwn(CLOSE_STEP_REQUIREMENTS, phase)) driveStep = phase;
  const chain = describeCloseChain(phase, { root, lifecycle: values.lifecycle });
  const options = coordinatorNextPhases(phase);
  const qualityReadback = readQualityRows(root, stored.coordinator);
  const actions = describeCloseActions(phase, { root, lifecycle: values.lifecycle, pushThreatModel: readPushThreatModelState(root), qualityReadback });
  const base = { schema: "pipeline.close-coordinator.drive.v1", lifecycleId: values.lifecycle, phase, chain, actions, qualityReadback };
  if (options.length === 0) {
    return { ...base, status: "terminal",
      message: `lifecycle ${values.lifecycle} is already closed (phase ${phase}); there is nothing further to drive, and re-running drive changes nothing. Answer the human's next request as a new turn instead of repeating the close` };
  }
  const target = values.phase ?? options[0];
  const renewal = target === phase && (phase === "candidate-frozen" || phase === "cleanup-complete");
  if (!options.includes(target) && !renewal) {
    fail("CLOSE-ORDER", `from ${phase} the reachable phases are ${options.join(", ")}; --phase ${target} is not one of them`);
  }
  const need = CLOSE_STEP_REQUIREMENTS[target];
  driveStep = target;
  const step = { phase: target, needs: need.flags, evidenceSchema: need.evidenceSchema, producer: need.producer };
  if (dryRun) {
    // Read-only feasibility of the NEXT step: no receipt, no apply. transitionPlan is the existing read-only plan; its typed refusal is reported, not hidden.
    const feasibility = { step: target };
    if (need.humanGate) Object.assign(feasibility, { state: "po-only", message: `${target} needs the human's authorization evidence` });
    else if (target === "cleanup-complete" && values.evidence === undefined) Object.assign(feasibility, { state: "ready", message: "a real drive would write the cleanup receipt, then apply cleanup-complete" });
    else {
      const missing = missingCloseInputs(target, { ...values, phase: target });
      if (missing.length > 0) Object.assign(feasibility, { state: "blocked", code: "CLOSE-INPUTS-MISSING", missing });
      else {
        try {
          await transitionPlan({ ...values, phase: target }, { deriveCriticAddenda: true });
          Object.assign(feasibility, { state: "ready" });
        } catch (error) {
          Object.assign(feasibility, { state: "blocked", code: error?.code ?? "CLOSE-FAILED", message: error instanceof Error ? error.message : "plan refused" });
        }
      }
    }
    return { ...base, status: "dry-run", step, feasibility, message: "dry run: nothing was written, locked or reserved; steps after the next one are not checked because they depend on it" };
  }
  if (need.humanGate) {
    return { ...base, status: "human-gate", step, nextHumanGate: actions.nextHumanGate, resumeCommand: actions.resumeCommand,
      message: `${target} is a human gate: the human's authorization evidence is required first, and this driver never applies it; use plan-transition with --authorized and then apply-transition` };
  }
  const transition = { ...values, phase: target };
  let cleanup = null;
  if (target === "cleanup-complete" && transition.evidence === undefined) {
    if (!apply) return { ...base, status: "would-write-cleanup-receipt", step, message: "run again with --apply: the driver writes the cleanup receipt (the producer) and then applies cleanup-complete" };
    cleanup = writeCleanupReceipt({ root, lifecycle: values.lifecycle });
    transition.evidence = cleanup.receiptPath;
  }
  const missing = missingCloseInputs(target, transition);
  if (missing.length > 0) return { ...base, status: "inputs-missing", step, missing, message: `${target} still needs: ${missing.join(", ")}` };
  const plan = await transitionPlan(transition, { deriveCriticAddenda: true });
  if (!apply) return { ...base, status: "planned", step, planSha256: plan.planSha256, nextAction: plan.nextAction, message: "planned only; run again with --apply to apply exactly this plan" };
  const applied = await applyTransition(transition, plan.planSha256);
  const after = readCloseCoordinator(common, values.lifecycle).coordinator.phase;
  return { ...base, status: "applied", step, planSha256: plan.planSha256, applied, ...(cleanup === null ? {} : { cleanupReceipt: cleanup }),
    phaseAfter: after, chainAfter: describeCloseChain(after, { root, lifecycle: values.lifecycle }) };
}

// C71-P (W-T10, AC-264): the flag table of the subcommands; a refusal names every missing or invalid flag at once (checkedArgs) and ends in the usage line of the called subcommand.
const ROOT_ROW = { flag: "--root", form: "<repository-root>" };
const LIFECYCLE_ROW = { flag: "--lifecycle", form: "<id>" };
const LIFECYCLE_ID_ROW = { ...LIFECYCLE_ROW, form: "<id: 1-100 letters, digits, . _ ->", valid: (value) => ID.test(value) };
const ACTOR_ROW = { flag: "--actor", form: "<name>" };
const PACKET_ROW = { flag: "--packet", form: "<32-hex packet id>", valid: (value) => /^[a-f0-9]{32}$/u.test(value) };
const START_ROWS = [ROOT_ROW, LIFECYCLE_ROW, ACTOR_ROW, { flag: "--close-intent", form: "<durable-stop|runtime-transfer>", valid: (value) => CLOSE_INTENTS.has(value) }];
const TRANSITION_VALUES = new Set(["root", "lifecycle", "actor", "phase", "evidence", "publication", "continuity-close-request", "architecture-impact", "audit-request", "critic-verify-lifecycle"]);

async function runCloseCoordinatorCli() {
const [command, ...argv] = process.argv.slice(2);
try {
  if (command === "--help" && argv.length === 0) {
    process.stdout.write(`${CLI_HELP}\n`);
  } else if (command === "next" && argv.length === 1 && COORDINATOR_PHASES.includes(argv[0])) {
    const completion = coordinatorCompletion(argv[0]);
    emit({
      schema: "pipeline.close-coordinator.next.v2",
      phase: argv[0],
      next: completion.next,
      terminal: completion.workflowTerminal,
      completion,
    });
  } else if (command === "inspect") {
    const parsed = checkedArgs("inspect", argv, new Set(["root", "lifecycle"]), new Set(), [ROOT_ROW, LIFECYCLE_ID_ROW]);
    const root = physicalRoot(parsed.values.root);
    const common = gitCommonDir(root);
    const stored = readCloseCoordinator(common, parsed.values.lifecycle);
    emit({
      schema: "pipeline.close-coordinator.inspect.v1",
      coordinator: stored.coordinator,
      completion: coordinatorCompletion(stored.coordinator.phase),
      identity: { lifecycleId: stored.coordinator.lifecycleId, featureId: stored.coordinator.featureId },
      integrity: { coordinatorStateSha256: lifecycleDigest(stored.coordinator), persistedRecordSha256: stored.rawDigest },
      stateSha256: lifecycleDigest(stored.coordinator),
      rawSha256: stored.rawDigest,
      evidenceDirectory: join(publicationClosePaths(common, parsed.values.lifecycle).directory, "evidence"),
      next: coordinatorNextPhases(stored.coordinator.phase),
    });
  } else if (command === "critic-independence") {
    // C21C: read-only, so the one-shot close can name a missing PO acknowledgement BEFORE it spends a Verify and moves the package. The close keeps its own check.
    const parsed = checkedArgs("critic-independence", argv, new Set(["root", "packet"]), new Set(), [ROOT_ROW, PACKET_ROW]);
    const root = physicalRoot(parsed.values.root);
    try {
      assertCriticIndependenceForClose({ root, common: gitCommonDir(root), lifecycle: { receipt: { critic: { packetId: parsed.values.packet } } } });
      emit({ schema: "pipeline.close-critic-independence.v1", status: "satisfied" });
    } catch (error) {
      if (error?.code === "CLOSE-CRITIC-CALLER-AUTHORED" && /authored by the calling agent/u.test(error.message)) emit({ schema: "pipeline.close-critic-independence.v1", status: "acknowledgement-required", code: error.code, message: error.message });
      else emit({ schema: "pipeline.close-critic-independence.v1", status: "unknown" });
    }
  } else if (command === "critic-standing") {
    // C24 (Claude greenfield): read-only, so the one-shot close can say BEFORE anything is written that this round did not pass. The close keeps its own check.
    const parsed = checkedArgs("critic-standing", argv, new Set(["root", "packet"]), new Set(), [ROOT_ROW, PACKET_ROW]);
    const standingRoot = physicalRoot(parsed.values.root);
    const standingCommon = gitCommonDir(standingRoot);
    const controlRoot = join(standingCommon, "agent-pipeline", "critic-packets");
    try {
      const { receipt } = readConsumedCandidateReceipt({ controlRoot, packetId: parsed.values.packet });
      // C29 (L1): a blocker/major of an earlier round that no reviewed round corrected stays open, whatever the bound round's own verdict.
      let lapsed = null;
      try { lapsed = readLapsedCriticFindings({ repoRoot: standingRoot, featureId: activeFeature(stateSnapshot(standingRoot).state).id, candidateCommit: git(standingRoot, ["rev-parse", "HEAD"]), gitCommonDir: standingCommon, projectDir: standingRoot, boundPacketId: parsed.values.packet }); } catch { lapsed = null; }
      const earlier = lapsed?.status === "open" ? { earlierOpen: lapsed.open, earlierRepair: lapsedFindingsRepair({ open: lapsed.open, pendingTerminalAcceptance: lapsed.pendingTerminalAcceptance ?? [], latestPacketId: lapsed.latestPacketId ?? null }) } : {};
      const settled = lapsed?.settled?.length > 0 ? { settled: lapsed.settled } : {};
      if (receipt?.poException !== undefined) {
        // C33A: the Critic was skipped by a PO exception: its own status and report line, never "passed"; an approval that does not verify is named, not hidden.
        try { requireCriticPoException({ receipt, packetId: parsed.values.packet, envelopes: readPrivateApprovals(standingCommon, CRITIC_PO_EXCEPTION_KIND) }); emit({ schema: "pipeline.close-critic-standing.v1", status: "po-exception", report: criticPoExceptionReportLines(receipt.poException), ...settled }); }
        catch (error) { emit({ schema: "pipeline.close-critic-standing.v1", status: "po-exception-refused", code: typeof error?.code === "string" ? error.code : "CVL-CPE-APPROVAL-ALTERED" }); }
      } else if (receipt?.reviewPass === true) {
        if (lapsed?.status === "open") emit({ schema: "pipeline.close-critic-standing.v1", status: "earlier-findings-open", open: lapsed.open, ...settled, repair: earlier.earlierRepair });
        else emit({ schema: "pipeline.close-critic-standing.v1", status: "passed", ...settled });
      } else {
        const { findings } = readConsumedCandidateResult({ controlRoot, packetId: parsed.values.packet }).result.verdict;
        const count = (severity) => findings.filter((finding) => finding?.severity === severity).length;
        emit({ schema: "pipeline.close-critic-standing.v1", status: "failed", blockers: count("blocker"), majors: count("major"), minors: count("minor"), ...earlier, ...settled });
      }
    } catch { emit({ schema: "pipeline.close-critic-standing.v1", status: "unknown" }); }
  } else if (command === "gate-changes") {
    // ADR-0096: read-only, so the one-shot close names an unproven gate-definition change and the acknowledgement BEFORE it spends a Verify. The close keeps its own check.
    const parsed = checkedArgs("gate-changes", argv, new Set(["root"]), new Set(), [ROOT_ROW]);
    const gateRoot = physicalRoot(parsed.values.root);
    try {
      const state = stateSnapshot(gateRoot).state;
      const readback = gateDefinitionChangeReadback({ rootDir: gateRoot, featureId: activeFeature(state).id, commonDir: gitCommonDir(gateRoot),
        specDirectory: specDirectoryOf(state.planApproval?.poGateAuthority?.specPath ?? state.continuity?.authority?.spec?.path) });
      if (readback.status === "unproven") emit({ schema: "pipeline.close-gate-changes.v1", status: "unproven", unproven: readback.unproven.map(describeGateDefinitionChange), repair: gateChangeAcknowledgementRepair() });
      // A proven list carries the record itself: the one-shot close writes it into the feature's evidence, and the bundle carries it (ADR-0096 Decision 6).
      else emit({ schema: "pipeline.close-gate-changes.v1", status: readback.status, ...(readback.status === "unavailable" ? { reason: readback.reason } : { changes: readback.changes.length, record: readback }) });
    } catch { emit({ schema: "pipeline.close-gate-changes.v1", status: "unknown" }); }
  } else if (command === "critic-addenda") {
    // C21E: the Critic addenda a close derives anyway, written BEFORE the one-shot close spends a Verify: their commit moves HEAD, so writing them inside the close made the candidate stale.
    const parsed = checkedArgs("critic-addenda", argv, new Set(["root"]), new Set(), [ROOT_ROW]);
    const root = physicalRoot(parsed.values.root);
    try {
      assertCourseCriticEvidence(root, activeFeature(stateSnapshot(root).state), { audited: true, deriveAddenda: true });
      emit({ schema: "pipeline.close-critic-addenda.v1", status: "none" });
    } catch (error) {
      if (error?.code === "CLOSE-CRITIC-ADDENDA-WRITTEN" && Array.isArray(error.criticAddenda?.commitPaths)) emit({ schema: "pipeline.close-critic-addenda.v1", status: "written", commitPaths: error.criticAddenda.commitPaths, subject: ADDENDA_COMMIT_SUBJECT, message: error.message });
      else emit({ schema: "pipeline.close-critic-addenda.v1", status: "unknown" }); // the close keeps its own check and its typed refusal
    }
  } else if (command === "drive") {
    const parsed = checkedArgs("drive", argv, TRANSITION_VALUES, new Set(["apply", "dry-run"]), [ROOT_ROW, LIFECYCLE_ROW, ACTOR_ROW]);
    if (parsed.booleans["dry-run"] === true && parsed.booleans.apply === true) fail("CLOSE-ARGS", "drive --dry-run is read-only and cannot be combined with --apply");
    if (parsed.values.phase !== undefined && !COORDINATOR_PHASES.includes(parsed.values.phase)) fail("CLOSE-ARGS", "drive --phase is not a coordinator phase");
    driveRoot = parsed.values.root;
    const driven = await driveClose({
      root: parsed.values.root,
      lifecycle: parsed.values.lifecycle,
      actor: parsed.values.actor,
      phase: parsed.values.phase,
      architectureImpact: parsed.values["architecture-impact"],
      evidence: parsed.values.evidence,
      publication: parsed.values.publication,
      continuityCloseRequest: parsed.values["continuity-close-request"],
      auditRequest: parsed.values["audit-request"],
      criticVerifyLifecycle: parsed.values["critic-verify-lifecycle"],
    }, { apply: parsed.booleans.apply === true, dryRun: parsed.booleans["dry-run"] === true });
    emit(driveRunbook(driven, driven.status === "inputs-missing" || driven.status === "human-gate"));
  } else if (command === "audit-index") {
    const parsed = checkedArgs("audit-index", argv, new Set(["root", "lifecycle"]), new Set(), [ROOT_ROW, LIFECYCLE_ID_ROW]);
    const root = physicalRoot(parsed.values.root);
    const stored = readCloseCoordinator(gitCommonDir(root), parsed.values.lifecycle);
    emit({ lifecycleId: parsed.values.lifecycle, ...auditPackageIndex(root, stored.coordinator) });
  } else if (command === "write-cleanup-receipt") {
    const parsed = checkedArgs("write-cleanup-receipt", argv, new Set(["root", "lifecycle"]), new Set(), [ROOT_ROW, LIFECYCLE_ID_ROW]);
    emit(writeCleanupReceipt(parsed.values));
  } else if (command === "plan-start" || command === "apply-start") {
    const parsed = checkedArgs(command, argv, new Set(["root", "lifecycle", "actor", "close-intent", "plan-sha256"]), new Set(["activate"]), START_ROWS, "CLOSE-INTENT");
    const values = { root: parsed.values.root, lifecycle: parsed.values.lifecycle, actor: parsed.values.actor, closeIntent: parsed.values["close-intent"] };
    if (command === "plan-start") {
      if (parsed.values["plan-sha256"] || parsed.booleans.activate) fail("CLOSE-ARGS", "plan-start is read-only");
      emit(startPlan(values));
    } else {
      if (!parsed.booleans.activate || !SHA256.test(parsed.values["plan-sha256"] ?? "")) fail("CLOSE-ACTIVATE", "apply-start requires exact digest and activation");
      emit(applyStart(values, parsed.values["plan-sha256"]));
    }
  } else if (command === "plan-transition" || command === "apply-transition") {
    const parsed = checkedArgs(command, argv, new Set([...TRANSITION_VALUES, "plan-sha256"]), new Set(["activate", "authorized"]), [ROOT_ROW, LIFECYCLE_ROW, ACTOR_ROW, { flag: "--phase", form: "<phase>" }]);
    const values = {
      root: parsed.values.root,
      lifecycle: parsed.values.lifecycle,
      actor: parsed.values.actor,
      phase: parsed.values.phase,
      architectureImpact: parsed.values["architecture-impact"],
      evidence: parsed.values.evidence,
      publication: parsed.values.publication,
      continuityCloseRequest: parsed.values["continuity-close-request"],
      auditRequest: parsed.values["audit-request"],
      criticVerifyLifecycle: parsed.values["critic-verify-lifecycle"],
      authorized: parsed.booleans.authorized === true,
    };
    if (command === "plan-transition") {
      if (parsed.values["plan-sha256"] || parsed.booleans.activate) fail("CLOSE-ARGS", "plan-transition is read-only");
      emit(await transitionPlan(values, { deriveCriticAddenda: true }));
    } else {
      if (!parsed.booleans.activate || !SHA256.test(parsed.values["plan-sha256"] ?? "")) fail("CLOSE-ACTIVATE", "apply-transition requires exact digest and activation");
      emit(await applyTransition(values, parsed.values["plan-sha256"]));
    }
  } else {
    fail("CLOSE-COMMAND", "unsupported close-coordinator command");
  }
} catch (error) {
  const refusal = {
    schema: "pipeline.close-coordinator.error.v1",
    status: "refused",
    code: error?.code ?? "CLOSE-FAILED",
    message: error instanceof Error ? error.message : "close coordinator failed",
    ...(error?.criticAddenda === undefined ? {} : { criticAddenda: error.criticAddenda }),
  };
  emit(command === "drive" ? driveRunbook(refusal, true) : refusal, 2);
}

}

if (true) { await runCloseCoordinatorCli(); }
