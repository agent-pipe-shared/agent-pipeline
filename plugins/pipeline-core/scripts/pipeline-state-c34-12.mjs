// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-12" (layer 11), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { inspectSpecCriterionRows } from "../lib/critic-accepted-contract.mjs";
import { basename, dirname, join, resolve, sep, parse } from "node:path";
import { spawnSync } from "node:child_process";
import { DESIGN_REVIEW_POLICY_ROUNDS, DESIGN_REVIEW_OBSERVATION_RUNNERS, isHostObservedDesignReview, parseDesignReviewReceipt, summarizeDesignReviewReceipt } from "../lib/design-review-receipt.mjs";
import { inspectDesignApprovalPreconditions, inspectDesignDecisionBindingsDraft } from "../lib/design-decision-bindings.mjs";
import { entryGateRepair, runImplementationEntryGate } from "../lib/implementation-entry-gate.mjs";
import { awaitSignatureFields } from "../lib/signed-proof-wait.mjs";
import { fileURLToPath } from "node:url";
import { closedEvidenceRepairCommands } from "../lib/closed-evidence-repair.mjs";
import { isCriticalProofConsumedPrivately, resolveCriticalApprovalCommonDir, writeCriticalApproval } from "../lib/critical-action-authorization.mjs";
import { CRITIC_ACKNOWLEDGEMENT_KIND, criticAcknowledgementSubject } from "../lib/critic-acknowledgement.mjs";
import { SPEC_ADDENDUM_KIND, buildSpecAddendumSubject, specAddendumApprovalBytes, specAddendumApprovalPath } from "../lib/spec-addendum.mjs";
import { buildGateChangeAcknowledgementSubject } from "../lib/gate-definition-changes.mjs";
import { GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, criticalActionSubjectSha256 } from "../lib/critical-action-approval-request.mjs";
import { MAINTENANCE_ACK_LABEL, buildMaintenanceAcknowledgementSubjectAtHead, describeMaintenanceCheck } from "../lib/maintenance-delivery.mjs";
import { resolveOnboardingIntakeScope } from "../lib/codex-onboarding-runtime.mjs";
import { validateRetirementArchive, validateRetirementJournal, retirementValueSha256 } from "../lib/enrollment-retirement-coordinator.mjs";
import { inspectArchitectureEntryReadiness } from "../lib/architecture-entry-readiness.mjs";
import { inspectAdrDraftBindings, inspectArchitectureDecisionAuthoringSources } from "../lib/architecture-effective-decisions.mjs";
import { inspectArchitectureDesign, inspectArchitectureDesignDraft } from "../lib/architecture-design.mjs";
import { derivePlanLifecycle, sha256CanonicalJson, validCurrentPlanApproval, validPlanSubmission } from "../lib/plan-spec-state-v2.mjs";
import { featurePackageArtifactPath } from "../lib/feature-package-topology.mjs";
import { parseStrictJson } from "../lib/governance-event.mjs";
import { criticalProofWaiverFor, readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { chatAttributionRecord } from "../lib/chat-gate-ceremony.mjs";
import { authorizeCriticalActionCommand, criticalScratchArtifactPaths } from "./po-human-approval.mjs";
import { readConsumedCandidateReceipt, readConsumedCandidateResult } from "./critic-packet-preflight.mjs";
import { observeBootstrapBindAcknowledgement } from "../lib/onboarding-continuity.mjs";
import { isBlank, parseExactFlags, projectDir, readState } from "../lib/pipeline-state-core.mjs";
import { acceptedCandidateAt, acceptedCandidateFile, acceptedContractBlob, checkPoGateAuthority, physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { SHA256_RE, designWorkflowGitCandidate, hasExactBriefingKeys, readDesignApprovalInputs } from "../lib/pipeline-state-plan-approval-core.mjs";
import { acquireContinuityLock, replaceFdContents, syncDirectory } from "../lib/pipeline-state-authority-lock-core.mjs";
import { SUBMIT_PLAN_BROWNFIELD_ARCHITECTURE_CODES, defaultGitCommonDir, psFacadeOps, readStateRaw, writeRebindFile } from "./pipeline-state-c34-1.mjs";
import { stateWriteSucceeded } from "./pipeline-state-c34-2.mjs";
import { verifyCriticalHumanProof } from "./pipeline-state-c34-4.mjs";
import { committedGlobalChatHumanApproval, inspectSelectedPlanProfile, securityScannerEntryCheck } from "./pipeline-state-c34-5.mjs";
import { PO_ACK_APPLY_CONFIRMATION_TOKEN } from "./pipeline-state-c34-8.mjs";
import { PLAN_APPROVAL_BRIEFING_CHANGE_KEYS, PLAN_APPROVAL_BRIEFING_KEYS, PLAN_APPROVAL_BRIEFING_SCOPE_KEYS, checkPreparedSealPlan } from "./pipeline-state-c34-9.mjs";
import { PLAN_APPROVAL_BRIEFING_CHANGE_KINDS, approvalRecordedUnderProof, approverLabel, criticalProofRefusalHint, expiredMirrorNote, flagNamesWithOptionalBy } from "./pipeline-state-c34-11.mjs";

export function runApproveCriticAcknowledgement({ dir, rest, base, now, deps }) {
  const kind = CRITIC_ACKNOWLEDGEMENT_KIND;
  const refuse = (code, detail = "", cause = undefined) => { console.error(`Error: approve-critic-acknowledgement refused (${code}).${detail ? ` ${detail}` : ""}${criticalProofRefusalHint(code, " When its window has passed, run this command again without the proof flags to get a fresh one.", null, cause)}`); return 2; };
  const configured = criticalProofWaiverFor(dir, kind);
  if (configured.code !== null && configured.code !== undefined) return refuse(configured.code);
  const waived = configured.waived === true;
  // C21B: leaving all three proof flags out asks for the signing command, the same answer blank values get below; a partial set stays an error.
  const proofOmitted = !["--proof-request", "--proof-authority", "--proof"].some((flag) => rest.includes(flag));
  const parsed = parseExactFlags(rest, new Set(flagNamesWithOptionalBy(waived || proofOmitted ? ["by", "critic-packet"] : ["by", "critic-packet", "proof-request", "proof-authority", "proof"], rest)));
  const flags = parsed.value ?? {};
  const by = approverLabel(flags.by, deps); // C68 D1 (X2)
  if (!parsed.ok || by === null || isBlank(flags["critic-packet"])) {
    console.error("Error: approve-critic-acknowledgement requires --by and --critic-packet and, when critical proof is enabled, exactly --proof-request/--proof-authority/--proof.");
    return 2;
  }
  const common = resolveCriticalApprovalCommonDir(dir);
  if (common === null) return refuse("CRITICAL-APPROVAL-STORE-UNAVAILABLE");
  const packetId = flags["critic-packet"];
  let receipt;
  try { receipt = (deps.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt)({ controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId }).receipt; }
  catch (error) { return refuse(typeof error?.code === "string" ? error.code : "CRITIC-PACKET-UNREADABLE"); }
  if (typeof receipt?.candidate?.commit !== "string" || typeof receipt.candidate.tree !== "string") return refuse("CRITIC-PACKET-UNREADABLE");
  // Nothing to acknowledge unless the consumed verdict really carries the caller-authored label; a Source-issued verdict needs no bridge.
  if (receipt.independence !== "caller-authored-fallback") return refuse("CRITIC-ACK-NOT-CALLER-AUTHORED");
  // The acknowledgement is bound to the candidate the Critic reviewed, never to the checkout's current HEAD.
  const candidate = { commit: receipt.candidate.commit, tree: receipt.candidate.tree };
  const subject = criticAcknowledgementSubject({ packetId, receipt });
  console.error([`PO ACKNOWLEDGEMENT OF A CALLER-AUTHORED CRITIC -- the verdict of this packet was authored by the calling agent, not issued by a Critic subagent's stop:`,
    `  packet: ${packetId}`, `  candidate: ${candidate.commit}`, `  critic receipt: ${subject.criticReceiptSha256}`,
    "  this acknowledgement covers exactly this packet and candidate; the close record keeps the label caller-authored-fallback next to it."].join("\n"));
  const approvedAt = now();
  if (!waived && (isBlank(flags["proof-request"]) || isBlank(flags["proof-authority"]) || isBlank(flags.proof))) {
    // Signature mode without a proof is not a dead end: the signing command for exactly this subject is rendered (never run), and the PO's own terminal signs it.
    try {
      const root = realpathSync(resolve(dir));
      const subjectSha256 = criticalActionSubjectSha256({ kind, candidate, subject });
      const expiresAt = new Date((Date.parse(approvedAt) || Date.now()) + 3 * 3_600_000).toISOString();
      const rendered = authorizeCriticalActionCommand({ kind, repoRoot: root, featureId: base.activeFeature?.id, plan: base.activeFeature?.planPath, spec: base.continuity?.authority?.spec?.path, subjectSha256, expiresAt, criticPacket: packetId });
      // C21C: the signing step mirrors its public artifacts to these exact scratch names, so the agent waits for the proof itself and the PO reports nothing back.
      const mirrorCommon = defaultGitCommonDir(dir);
      const mirror = mirrorCommon.ok ? criticalScratchArtifactPaths(dir, mirrorCommon.path, kind) : null;
      const waiting = mirror === null ? null : awaitSignatureFields({ root, proofPath: `scratch/${basename(mirror.proof)}`, subjectSha256, signCommand: rendered, expiresAt, actionKind: "signature" });
      console.log(JSON.stringify({ schema: "pipeline.critic-acknowledgement-signing.v1", status: "signature-required", code: "CRITICAL-PROOF-FLAGS-PROOF-REQUIRED",
        signatureCommand: { ...rendered, kind, subjectSha256, subject, candidate, expiresAt, requiresPoApproval: true, executionBoundary: "attended-external-terminal", executed: false },
        ...(waiting === null ? {} : { ...waiting, afterSigning: `${waiting.afterSigning.replace("then read the next step from the same inspect readback", "then run acknowledgeCommand unchanged and the identical close command again")}` }),
        acknowledgeCommand: { executable: process.execPath, argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "approve-critic-acknowledgement", "--by", by, "--critic-packet", packetId, "--proof-request", mirror?.request ?? "<proof-request>", "--proof-authority", mirror?.authority ?? "<proof-authority>", "--proof", mirror?.proof ?? "<proof>"],
          note: mirror === null ? "run after the PO signed; the three proof paths are printed by the signing step" : "run unchanged once the proof is there; the three paths are the repository mirror the signing step writes" } }));
    } catch { /* the refusal below still names the missing flags */ }
    return refuse("CRITICAL-PROOF-FLAGS-PROOF-REQUIRED");
  }
  const verified = verifyCriticalHumanProof({ dir, state: base, kind, candidate, subject, flags, now: approvedAt, required: true });
  if (!verified.ok) return refuse(verified.code, expiredMirrorNote({ dir, kind, code: verified.code }), verified.cause);
  const priorConsumption = base.criticalProofConsumption;
  if (priorConsumption !== undefined && (!Array.isArray(priorConsumption) || priorConsumption.some((entry) => !entry || typeof entry !== "object" || typeof entry.proofSha256 !== "string"))) return refuse("CRITICAL-PROOF-CONSUMPTION-INVALID");
  if (verified.proof !== null && ((Array.isArray(priorConsumption) ? priorConsumption : []).some((entry) => entry.proofSha256 === verified.proof.proofSha256)
    || isCriticalProofConsumedPrivately(common, verified.proof.proofSha256))) {
    // C68 D1 (X4): the same proof for the identical request is the approval already recorded: say so, exit 0, change nothing. A burned proof (consumed without a record) or any other request stays a replay refusal.
    const already = approvalRecordedUnderProof({ common, kind, proof: verified.proof });
    if (already === null) return refuse("CRITICAL-PROOF-REPLAY");
    console.log(`${kind}: already recorded (approved by "${already.approval?.approvedBy ?? "unknown"}" at ${already.approvedAt ?? already.approval?.approvedAt ?? "an earlier time"} under this very proof for this identical request); nothing was changed.`);
    return 0;
  }
  const approval = { approvedBy: by, approvedAt, forCommit: candidate.commit, forTree: candidate.tree, packetId, criticReceiptSha256: subject.criticReceiptSha256,
    independence: subject.independence, criticalProof: verified.proof };
  if (waived) {
    // Chat mode is always an attributed, unattested approval carrying the live waiver source (mirrors the reconcile and residual records).
    approval.criticalProofWaiver = { ...(verified.waived ?? {}), kind, mode: "chat-attributed-unattested" };
    approval.humanApproval = chatAttributionRecord({ kind, by });
  } else if (verified.waived !== undefined) approval.criticalProofWaiver = verified.waived;
  const stored = writeCriticalApproval({ gitCommonDir: common, kind, approval, consumedAt: approvedAt });
  if (!stored.ok) return refuse(stored.code);
  console.log(`Caller-authored Critic acknowledged by "${by}" for packet ${packetId} and commit ${candidate.commit} (critic receipt ${subject.criticReceiptSha256}); run the identical close command again.`);
  return 0;
}

/**
 * ADR-0095: the PO's approval of one Spec addendum, in the `gates.human_approval` mode (signature proof, or a chat-attributed record
 * with the label the PO gave). The subject is derived from HEAD by the one builder the signing terminal uses too; the committed approval
 * record goes to specs/<feature>/evidence/ and is registered with the addendum by `register-feature-package.mjs --add-spec-addendum`.
 */
export function runApproveSpecAddendum({ dir, rest, base, now, deps }) {
  const kind = SPEC_ADDENDUM_KIND;
  const refuse = (code, detail = "", cause = undefined) => { console.error(`Error: approve-spec-addendum refused (${code}).${detail ? ` ${detail}` : ""}${criticalProofRefusalHint(code, " When its window has passed, run this command again without the proof flags to get a fresh one.", null, cause)}`); return 2; };
  const configured = criticalProofWaiverFor(dir, kind);
  if (configured.code !== null && configured.code !== undefined) return refuse(configured.code);
  const waived = configured.waived === true;
  // C72 W1-E2 (C18): a partial proof set is parsed with the flags actually given, so it reaches its own SPEC-ADDENDUM-PROOF-INCOMPLETE refusal instead of the generic usage line.
  const proofGiven = ["proof-request", "proof-authority", "proof"].filter((name) => rest.includes(`--${name}`));
  const parsed = parseExactFlags(rest, new Set(flagNamesWithOptionalBy(waived ? ["by", "addendum"] : ["by", "addendum", ...proofGiven], rest)));
  const flags = parsed.value ?? {};
  const by = approverLabel(flags.by, deps); // C68 D1 (X2)
  if (!parsed.ok || by === null || isBlank(flags.addendum)) {
    console.error("Error: approve-spec-addendum requires --by (the label the PO gave for this command) and --addendum specs/<feature>/spec-addendum-<NN>.md and, when critical proof is enabled, exactly --proof-request/--proof-authority/--proof.");
    return 2;
  }
  const featureId = base.activeFeature?.id;
  if (typeof featureId !== "string" || featureId === "") return refuse("SPEC-ADDENDUM-NO-FEATURE", "an addendum corrects the Spec of the active feature; there is none");
  const common = resolveCriticalApprovalCommonDir(dir);
  if (common === null) return refuse("CRITICAL-APPROVAL-STORE-UNAVAILABLE");
  let root;
  try { root = realpathSync(resolve(dir)); } catch { return refuse("SPEC-ADDENDUM-REPOSITORY"); }
  const built = buildSpecAddendumSubject({ root, featureId, addendumPath: flags.addendum, controlRoot: join(common, "agent-pipeline", "critic-packets"),
    readReceipt: deps.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt, readResult: deps.readConsumedCandidateResultFn ?? readConsumedCandidateResult });
  if (!built.ok) return refuse(built.code, built.detail);
  const { subject, candidate } = built;
  const subjectSha256 = criticalActionSubjectSha256({ kind, candidate, subject });
  // C72 W1-E2 (C18): the summary prints once per call, after the checks -- never again as the opening of a refusal that is only about the proof.
  const summary = () => console.error(["PO APPROVAL OF A SPEC ADDENDUM -- the approved Spec stays byte-identical; this addendum corrects it inside its existing criteria:",
    `  addendum: ${subject.addendumPath} (sha256 ${subject.addendumSha256})`, `  base Spec: ${subject.specPath} (sha256 ${subject.specSha256})`,
    `  Critic packet: ${subject.packetId}`, `  findings: ${subject.findingIds.join(", ")}`, `  commit: ${candidate.commit}`,
    "  the next Critic round reviews this correction as a delta round; the design approval is not reopened."].join("\n"));
  const approvedAt = now();
  const proofFlagsGiven = ["proof-request", "proof-authority", "proof"].filter((name) => !isBlank(flags[name]));
  if (!waived && proofFlagsGiven.length > 0 && proofFlagsGiven.length < 3) {
    return refuse("SPEC-ADDENDUM-PROOF-INCOMPLETE", `Given: ${proofFlagsGiven.map((name) => `--${name}`).join(", ")}; still missing: ${["proof-request", "proof-authority", "proof"].filter((name) => !proofFlagsGiven.includes(name)).map((name) => `--${name}`).join(", ")}.`);
  }
  if (!waived && proofFlagsGiven.length === 0) {
    summary();
    // Signature mode without a proof: the signing command for exactly this subject is rendered (never run); the PO's terminal signs it.
    try {
      const expiresAt = new Date((Date.parse(approvedAt) || Date.now()) + 3 * 3_600_000).toISOString();
      const rendered = authorizeCriticalActionCommand({ kind, repoRoot: root, featureId, plan: base.activeFeature?.planPath, spec: base.continuity?.authority?.spec?.path ?? subject.specPath, subjectSha256, expiresAt, addendum: subject.addendumPath });
      const mirrorCommon = defaultGitCommonDir(dir);
      const mirror = mirrorCommon.ok ? criticalScratchArtifactPaths(dir, mirrorCommon.path, kind) : null;
      const waiting = mirror === null ? null : awaitSignatureFields({ root, proofPath: `scratch/${basename(mirror.proof)}`, subjectSha256, signCommand: rendered, expiresAt, actionKind: "signature" });
      console.log(JSON.stringify({ schema: "pipeline.spec-addendum-signing.v1", status: "signature-required", code: "CRITICAL-PROOF-FLAGS-PROOF-REQUIRED",
        signatureCommand: { ...rendered, kind, subjectSha256, subject, candidate, expiresAt, requiresPoApproval: true, executionBoundary: "attended-external-terminal", executed: false },
        ...(waiting === null ? {} : { ...waiting, afterSigning: `${waiting.afterSigning.replace("then read the next step from the same inspect readback", "then run recordCommand unchanged")}` }),
        recordCommand: { executable: process.execPath, argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "approve-spec-addendum", "--by", by, "--addendum", subject.addendumPath, "--proof-request", mirror?.request ?? "<proof-request>", "--proof-authority", mirror?.authority ?? "<proof-authority>", "--proof", mirror?.proof ?? "<proof>"],
          note: mirror === null ? "run after the PO signed; the three proof paths are printed by the signing step" : "run unchanged once the proof is there; the three paths are the repository mirror the signing step writes" } }));
    } catch { /* the refusal below still names the missing flags */ }
    return refuse("CRITICAL-PROOF-FLAGS-PROOF-REQUIRED");
  }
  const verified = verifyCriticalHumanProof({ dir, state: base, kind, candidate, subject, flags, now: approvedAt, required: true });
  // C72 W1-E2 (C18): the mirror files the signing step writes are absent or unreadable -> its own code, not the pre-signature banner.
  if (!verified.ok && verified.code === "CRITICAL-PROOF-SCRATCH-FILE") return refuse("SPEC-ADDENDUM-PROOF-MISSING", "The request, authority and proof files the signing step writes were not found or could not be read.");
  if (!verified.ok) return refuse(verified.code, expiredMirrorNote({ dir, kind, code: verified.code }), verified.cause);
  summary();
  const priorConsumption = base.criticalProofConsumption;
  if (priorConsumption !== undefined && (!Array.isArray(priorConsumption) || priorConsumption.some((entry) => !entry || typeof entry !== "object" || typeof entry.proofSha256 !== "string"))) return refuse("CRITICAL-PROOF-CONSUMPTION-INVALID");
  if (verified.proof !== null && ((Array.isArray(priorConsumption) ? priorConsumption : []).some((entry) => entry.proofSha256 === verified.proof.proofSha256)
    || isCriticalProofConsumedPrivately(common, verified.proof.proofSha256))) {
    // C68 D1 (X4): the same proof for the identical request is the approval already recorded: say so, exit 0, change nothing. A burned proof (consumed without a record) or any other request stays a replay refusal.
    const already = approvalRecordedUnderProof({ common, kind, proof: verified.proof });
    if (already === null) return refuse("CRITICAL-PROOF-REPLAY");
    console.log(`${kind}: already recorded (approved by "${already.approval?.approvedBy ?? "unknown"}" at ${already.approvedAt ?? already.approval?.approvedAt ?? "an earlier time"} under this very proof for this identical request); nothing was changed.`);
    return 0;
  }
  const mode = verified.proof === null ? "chat-attributed-unattested" : "signature";
  const approval = { approvedBy: by, approvedAt, forCommit: candidate.commit, forTree: candidate.tree, ...subject, subjectSha256, criticalProof: verified.proof };
  if (waived) {
    approval.criticalProofWaiver = { ...(verified.waived ?? {}), kind, mode: "chat-attributed-unattested" };
    approval.humanApproval = chatAttributionRecord({ kind, by });
  } else if (verified.waived !== undefined) approval.criticalProofWaiver = verified.waived;
  const bytes = specAddendumApprovalBytes({ subject, candidate, subjectSha256, approvedBy: by, approvedAt, mode, proofSha256: verified.proof?.proofSha256 ?? null });
  const recordPath = specAddendumApprovalPath(featureId, bytes);
  try { mkdirSync(join(root, dirname(recordPath)), { recursive: true }); writeFileSync(join(root, recordPath), bytes, { flag: "wx", mode: 0o644 }); }
  catch (error) { return refuse("SPEC-ADDENDUM-RECORD-WRITE", `${recordPath} could not be created (${error?.code ?? "error"})`); }
  const stored = writeCriticalApproval({ gitCommonDir: common, kind, approval, consumedAt: approvedAt });
  if (!stored.ok) { try { unlinkSync(join(root, recordPath)); } catch { /* created above */ } return refuse(stored.code); }
  console.log(`Spec addendum ${subject.addendumPath} approved by "${by}" (${mode}) at commit ${candidate.commit}. `
    + `Next: node ${join(dirname(fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url))), "./register-feature-package.mjs")} --root ${root} --add-spec-addendum ${recordPath}, `
    + "commit the record, the addendum entry and the manifest together, then hand the correction to the Goldfish with the addendum in its context; the next Critic round is a delta round.");
  return 0;
}

/**
 * ADR-0096 (D248): the PO's acknowledgement of the gate-definition changes of the active feature's range that carry no other proof,
 * in the `gates.human_approval` mode (signature proof, or a chat-attributed record with the label the PO gave). The list is derived
 * from the range at the clean HEAD by the one builder the signing terminal uses too; the private approval store keeps it and the
 * close walk reads it, labelled "acknowledged after the fact".
 */
export function runApproveGateChangeAcknowledgement({ dir, rest, base, now, deps }) {
  const kind = GATE_CHANGE_ACKNOWLEDGEMENT_KIND;
  const refuse = (code, detail = "", cause = undefined) => { console.error(`Error: approve-gate-change-acknowledgement refused (${code}).${detail ? ` ${detail}` : ""}${criticalProofRefusalHint(code, " When its window has passed, run this command again without the proof flags to get a fresh one.", null, cause)}`); return 2; };
  const configured = criticalProofWaiverFor(dir, kind);
  if (configured.code !== null && configured.code !== undefined) return refuse(configured.code);
  const waived = configured.waived === true;
  const proofOmitted = !["--proof-request", "--proof-authority", "--proof"].some((flag) => rest.includes(flag));
  const parsed = parseExactFlags(rest, new Set(flagNamesWithOptionalBy(waived || proofOmitted ? ["by"] : ["by", "proof-request", "proof-authority", "proof"], rest)));
  const flags = parsed.value ?? {};
  const by = approverLabel(flags.by, deps); // C68 D1 (X2): the name the PO recorded once for this machine stands in for --by; never invented (EL-36)
  if (!parsed.ok || by === null) {
    console.error("Error: approve-gate-change-acknowledgement requires --by (the label the PO gave for this command) and, when critical proof is enabled, exactly --proof-request/--proof-authority/--proof.");
    return 2;
  }
  const featureId = base.activeFeature?.id;
  if (typeof featureId !== "string" || featureId === "") return refuse("GCA-NO-FEATURE", "the acknowledgement covers the range of the active feature; there is none");
  const common = resolveCriticalApprovalCommonDir(dir);
  if (common === null) return refuse("CRITICAL-APPROVAL-STORE-UNAVAILABLE");
  let root;
  try { root = realpathSync(resolve(dir)); } catch { return refuse("GCA-REPOSITORY"); }
  const built = (deps.buildGateChangeAcknowledgementSubjectFn ?? buildGateChangeAcknowledgementSubject)({ root, featureId, commonDir: common });
  if (!built.ok) return refuse(built.code, built.detail);
  const { subject, candidate } = built;
  const subjectSha256 = criticalActionSubjectSha256({ kind, candidate, subject });
  console.error(["PO ACKNOWLEDGEMENT OF GATE-DEFINITION CHANGES -- these changes of how strong a gate is carry no other proof:",
    ...subject.changes.slice(0, 40).map((change) => `  ${change.path} ${change.change === "D" ? "deleted" : change.change === "A" ? "added" : "changed"} in ${change.commit.slice(0, 12)}`),
    ...(subject.changes.length > 40 ? [`  and ${subject.changes.length - 40} more`] : []),
    `  candidate: ${candidate.commit}`, "  the record says acknowledged after the fact; the Critic still reviews the content, and a later change needs a new acknowledgement."].join("\n"));
  const approvedAt = now();
  if (!waived && (isBlank(flags["proof-request"]) || isBlank(flags["proof-authority"]) || isBlank(flags.proof))) {
    try {
      const expiresAt = new Date((Date.parse(approvedAt) || Date.now()) + 3 * 3_600_000).toISOString();
      const rendered = authorizeCriticalActionCommand({ kind, repoRoot: root, featureId, plan: base.activeFeature?.planPath, spec: base.continuity?.authority?.spec?.path, subjectSha256, expiresAt });
      const mirrorCommon = defaultGitCommonDir(dir);
      const mirror = mirrorCommon.ok ? criticalScratchArtifactPaths(dir, mirrorCommon.path, kind) : null;
      const waiting = mirror === null ? null : awaitSignatureFields({ root, proofPath: `scratch/${basename(mirror.proof)}`, subjectSha256, signCommand: rendered, expiresAt, actionKind: "signature" });
      console.log(JSON.stringify({ schema: "pipeline.gate-change-acknowledgement-signing.v1", status: "signature-required", code: "CRITICAL-PROOF-FLAGS-PROOF-REQUIRED",
        signatureCommand: { ...rendered, kind, subjectSha256, subject, candidate, expiresAt, requiresPoApproval: true, executionBoundary: "attended-external-terminal", executed: false },
        ...(waiting === null ? {} : { ...waiting, afterSigning: `${waiting.afterSigning.replace("then read the next step from the same inspect readback", "then run recordCommand unchanged and the identical close command again")}` }),
        recordCommand: { executable: process.execPath, argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "approve-gate-change-acknowledgement", "--by", by, "--proof-request", mirror?.request ?? "<proof-request>", "--proof-authority", mirror?.authority ?? "<proof-authority>", "--proof", mirror?.proof ?? "<proof>"],
          note: mirror === null ? "run after the PO signed; the three proof paths are printed by the signing step" : "run unchanged once the proof is there; the three paths are the repository mirror the signing step writes" } }));
    } catch { /* the refusal below still names the missing flags */ }
    return refuse("CRITICAL-PROOF-FLAGS-PROOF-REQUIRED");
  }
  const verified = verifyCriticalHumanProof({ dir, state: base, kind, candidate, subject, flags, now: approvedAt, required: true });
  if (!verified.ok) return refuse(verified.code, expiredMirrorNote({ dir, kind, code: verified.code }), verified.cause);
  const priorConsumption = base.criticalProofConsumption;
  if (priorConsumption !== undefined && (!Array.isArray(priorConsumption) || priorConsumption.some((entry) => !entry || typeof entry !== "object" || typeof entry.proofSha256 !== "string"))) return refuse("CRITICAL-PROOF-CONSUMPTION-INVALID");
  if (verified.proof !== null && ((Array.isArray(priorConsumption) ? priorConsumption : []).some((entry) => entry.proofSha256 === verified.proof.proofSha256)
    || isCriticalProofConsumedPrivately(common, verified.proof.proofSha256))) {
    // C68 D1 (X4): the same proof for the identical request is the approval already recorded: say so, exit 0, change nothing. A burned proof (consumed without a record) or any other request stays a replay refusal.
    const already = approvalRecordedUnderProof({ common, kind, proof: verified.proof });
    if (already === null) return refuse("CRITICAL-PROOF-REPLAY");
    console.log(`${kind}: already recorded (approved by "${already.approval?.approvedBy ?? "unknown"}" at ${already.approvedAt ?? already.approval?.approvedAt ?? "an earlier time"} under this very proof for this identical request); nothing was changed.`);
    return 0;
  }
  const approval = { approvedBy: by, approvedAt, forCommit: candidate.commit, forTree: candidate.tree, featureId, rangeBase: subject.rangeBase,
    changesSha256: subject.changesSha256, changes: subject.changes, subjectSha256, label: "acknowledged after the fact", criticalProof: verified.proof };
  if (waived) {
    approval.criticalProofWaiver = { ...(verified.waived ?? {}), kind, mode: "chat-attributed-unattested" };
    approval.humanApproval = chatAttributionRecord({ kind, by });
  } else if (verified.waived !== undefined) approval.criticalProofWaiver = verified.waived;
  const stored = writeCriticalApproval({ gitCommonDir: common, kind, approval, consumedAt: approvedAt });
  if (!stored.ok) return refuse(stored.code);
  console.log(`Gate-definition changes acknowledged by "${by}" (${verified.proof === null ? "chat-attributed-unattested" : "signature"}) for ${subject.changes.length} change(s) of feature ${featureId} up to commit ${candidate.commit}; run the identical close command again.`);
  return 0;
}

/**
 * ADR-0097 (D249, K-28): the PO's acknowledgement that the red maintenance checks observed at the clean HEAD were red before the
 * feature, in the `gates.human_approval` mode. The list is built from the private red observations by the one builder the signing
 * terminal uses too; checks with a pre-approval red Verify receipt are not listed. The item admission reads the record per check.
 */
export function runApproveMaintenanceRedCheck({ dir, rest, base, now, deps }) {
  const kind = MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND;
  const refuse = (code, detail = "", cause = undefined) => { console.error(`Error: approve-maintenance-red-check refused (${code}).${detail ? ` ${detail}` : ""}${criticalProofRefusalHint(code, " When its window has passed, run this command again without the proof flags to get a fresh one.", null, cause)}`); return 2; };
  const configured = criticalProofWaiverFor(dir, kind);
  if (configured.code !== null && configured.code !== undefined) return refuse(configured.code);
  const waived = configured.waived === true;
  const proofOmitted = !["--proof-request", "--proof-authority", "--proof"].some((flag) => rest.includes(flag));
  const parsed = parseExactFlags(rest, new Set(flagNamesWithOptionalBy(waived || proofOmitted ? ["by"] : ["by", "proof-request", "proof-authority", "proof"], rest)));
  const flags = parsed.value ?? {};
  const by = approverLabel(flags.by, deps); // C68 D1 (X2): the name the PO recorded once for this machine stands in for --by; never invented (EL-36)
  if (!parsed.ok || by === null) {
    console.error("Error: approve-maintenance-red-check requires --by (the label the PO gave for this command) and, when critical proof is enabled, exactly --proof-request/--proof-authority/--proof.");
    return 2;
  }
  const common = resolveCriticalApprovalCommonDir(dir);
  if (common === null) return refuse("CRITICAL-APPROVAL-STORE-UNAVAILABLE");
  let root;
  try { root = realpathSync(resolve(dir)); } catch { return refuse("MRA-REPOSITORY"); }
  const built = (deps.buildMaintenanceAcknowledgementSubjectFn ?? buildMaintenanceAcknowledgementSubjectAtHead)({ root, commonDir: common });
  if (!built.ok) return refuse(built.code, built.detail);
  const { subject, candidate, featureId } = built;
  const subjectSha256 = criticalActionSubjectSha256({ kind, candidate, subject });
  console.error(["PO ACKNOWLEDGEMENT OF PRE-EXISTING RED CHECKS -- these checks are red and no Spec criterion covers them:",
    ...subject.checks.map((entry) => `  ${describeMaintenanceCheck(entry.check)} (exit ${entry.observedExitCode ?? "signal"} at ${candidate.commit.slice(0, 12)})`),
    "  you state that each was already red before the feature; a maintenance dispatch then repairs it in test or tooling paths only, and the Critic reviews the fix."].join("\n"));
  const approvedAt = now();
  if (!waived && (isBlank(flags["proof-request"]) || isBlank(flags["proof-authority"]) || isBlank(flags.proof))) {
    try {
      const expiresAt = new Date((Date.parse(approvedAt) || Date.now()) + 3 * 3_600_000).toISOString();
      const rendered = authorizeCriticalActionCommand({ kind, repoRoot: root, featureId, plan: base.activeFeature?.planPath, spec: base.continuity?.authority?.spec?.path, subjectSha256, expiresAt });
      const mirrorCommon = defaultGitCommonDir(dir);
      const mirror = mirrorCommon.ok ? criticalScratchArtifactPaths(dir, mirrorCommon.path, kind) : null;
      const waiting = mirror === null ? null : awaitSignatureFields({ root, proofPath: `scratch/${basename(mirror.proof)}`, subjectSha256, signCommand: rendered, expiresAt, actionKind: "signature" });
      console.log(JSON.stringify({ schema: "pipeline.maintenance-red-check-signing.v1", status: "signature-required", code: "CRITICAL-PROOF-FLAGS-PROOF-REQUIRED",
        signatureCommand: { ...rendered, kind, subjectSha256, subject, candidate, expiresAt, requiresPoApproval: true, executionBoundary: "attended-external-terminal", executed: false },
        ...(waiting === null ? {} : { ...waiting, afterSigning: `${waiting.afterSigning.replace("then read the next step from the same inspect readback", "then run recordCommand unchanged and generate the maintenance binding again")}` }),
        recordCommand: { executable: process.execPath, argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "approve-maintenance-red-check", "--by", by, "--proof-request", mirror?.request ?? "<proof-request>", "--proof-authority", mirror?.authority ?? "<proof-authority>", "--proof", mirror?.proof ?? "<proof>"],
          note: mirror === null ? "run after the PO signed; the three proof paths are printed by the signing step" : "run unchanged once the proof is there; the three paths are the repository mirror the signing step writes" } }));
    } catch { /* the refusal below still names the missing flags */ }
    return refuse("CRITICAL-PROOF-FLAGS-PROOF-REQUIRED");
  }
  const verified = verifyCriticalHumanProof({ dir, state: base, kind, candidate, subject, flags, now: approvedAt, required: true });
  if (!verified.ok) return refuse(verified.code, expiredMirrorNote({ dir, kind, code: verified.code }), verified.cause);
  const priorConsumption = base.criticalProofConsumption;
  if (priorConsumption !== undefined && (!Array.isArray(priorConsumption) || priorConsumption.some((entry) => !entry || typeof entry !== "object" || typeof entry.proofSha256 !== "string"))) return refuse("CRITICAL-PROOF-CONSUMPTION-INVALID");
  if (verified.proof !== null && ((Array.isArray(priorConsumption) ? priorConsumption : []).some((entry) => entry.proofSha256 === verified.proof.proofSha256)
    || isCriticalProofConsumedPrivately(common, verified.proof.proofSha256))) {
    // C68 D1 (X4): the same proof for the identical request is the approval already recorded: say so, exit 0, change nothing. A burned proof (consumed without a record) or any other request stays a replay refusal.
    const already = approvalRecordedUnderProof({ common, kind, proof: verified.proof });
    if (already === null) return refuse("CRITICAL-PROOF-REPLAY");
    console.log(`${kind}: already recorded (approved by "${already.approval?.approvedBy ?? "unknown"}" at ${already.approvedAt ?? already.approval?.approvedAt ?? "an earlier time"} under this very proof for this identical request); nothing was changed.`);
    return 0;
  }
  const approval = { approvedBy: by, approvedAt, forCommit: candidate.commit, forTree: candidate.tree, featureId, approvalSha256: subject.approvalSha256,
    checksSha256: subject.checksSha256, checks: subject.checks, subjectSha256, label: MAINTENANCE_ACK_LABEL, criticalProof: verified.proof };
  if (waived) {
    approval.criticalProofWaiver = { ...(verified.waived ?? {}), kind, mode: "chat-attributed-unattested" };
    approval.humanApproval = chatAttributionRecord({ kind, by });
  } else if (verified.waived !== undefined) approval.criticalProofWaiver = verified.waived;
  const stored = writeCriticalApproval({ gitCommonDir: common, kind, approval, consumedAt: approvedAt });
  if (!stored.ok) return refuse(stored.code);
  console.log(`Red maintenance check(s) acknowledged by "${by}" (${verified.proof === null ? "chat-attributed-unattested" : "signature"}) for ${subject.checks.length} check(s) of feature ${featureId} at commit ${candidate.commit}; generate the maintenance binding again.`);
  return 0;
}

/**
 * PHX-WP-HUMANLEGIBLE-APPROVAL: a closed, bounded vocabulary for the
 * human-legible briefing presented and persisted at the plan-approval gate
 * (backlog/items/2026-08-06-human-legible-approval-record.md, PO decision
 * 2026-08-18: structured/bounded, kept portable -- not free prose, not
 * confined to the restricted profile). Every field is a repository-relative
 * path, a sha256 digest, or a value drawn from one of the small fixed enums
 * below -- never free text -- so the record stays safe under H-AC-13's
 * portable-ledger prohibition on free-form rationale while still answering,
 * in words, the three things H-AC-11's gap named: the scope being released,
 * what changed since the last approved binding, and what this approval does
 * and does not authorize.
 *
 * Persisted as `state.planApprovalBriefing`, a sibling of `planSubmission`/
 * `planApproval` (not nested inside either): `plan-spec-state-v2.mjs` owns
 * the closed key sets of those two records and is out of this task's scope,
 * so the briefing travels alongside them in the same State envelope instead
 * of inside them. `derivePlanLifecycle`'s structural checks only ever look
 * at the specific keys they name, so an additional top-level sibling field
 * changes nothing about its own validation, and `validatePortablePipelineState`
 * (project-authority.mjs) accepts any top-level field that is not the
 * machine-local `sessionCleanup` binding.
 */
const PLAN_APPROVAL_BRIEFING_SCHEMA = "pipeline.plan-approval-briefing.v1";

// Fixed, closed content: what a Plan approval ever authorizes and never
// authorizes in this system does not vary per submission, so these two lists
// are constants rather than being derived per-record.
const PLAN_APPROVAL_BRIEFING_AUTHORIZES = Object.freeze(["design-to-implementation-transition"]);

const PLAN_APPROVAL_BRIEFING_EXCLUDES = Object.freeze([
  "push", "deploy", "publication", "scope-beyond-bound-plan-and-spec",
]);

const PROFILES_ENUM = new Set(["epic", "feature", "mini"]);

export function validPlanApprovalBriefing(value) {
  return hasExactBriefingKeys(value, PLAN_APPROVAL_BRIEFING_KEYS)
    && value.schema === PLAN_APPROVAL_BRIEFING_SCHEMA
    && hasExactBriefingKeys(value.scope, PLAN_APPROVAL_BRIEFING_SCOPE_KEYS)
    && typeof value.scope.featureId === "string" && value.scope.featureId.length > 0
    && typeof value.scope.planPath === "string" && value.scope.planPath.length > 0
    && SHA256_RE.test(value.scope.planSha256)
    && typeof value.scope.specPath === "string" && value.scope.specPath.length > 0
    && SHA256_RE.test(value.scope.specSha256)
    && PROFILES_ENUM.has(value.scope.profile)
    && hasExactBriefingKeys(value.change, PLAN_APPROVAL_BRIEFING_CHANGE_KEYS)
    && PLAN_APPROVAL_BRIEFING_CHANGE_KINDS.has(value.change.kind)
    && (value.change.previousApprovalSha256 === null || SHA256_RE.test(value.change.previousApprovalSha256))
    && Array.isArray(value.authorizes) && value.authorizes.length > 0
    && value.authorizes.every((entry) => PLAN_APPROVAL_BRIEFING_AUTHORIZES.includes(entry))
    && Array.isArray(value.excludes) && value.excludes.length > 0
    && value.excludes.every((entry) => PLAN_APPROVAL_BRIEFING_EXCLUDES.includes(entry));
}

/**
 * The implementation entry gate, in front of the PO's signature. Each check is the reader the same condition meets after the signature;
 * every one runs, so the PO is asked to sign only when nothing behind the signature can still refuse, and the agent reads all open points at once.
 */
export function beforeSignatureEntryGate(dir, state, submitted, reviewPaths, deps, { handoffRefusal, submissionSha256 }) {
  const approvalMode = (deps.readHumanApprovalMode ?? readHumanApprovalMode)(dir, { spawn: deps.spawn });
  const signature = approvalMode?.mode === "signature";
  const poGate = deps.poGateAuthority ?? ((request) => checkPoGateAuthority(request, deps));
  let inputs = null, sealGate = null, designDraft = null, decisionDraft = null;
  const sources = () => (inputs?.ok ? inputs.currentSources : inputs?.draftSources ?? null);
  // C75 GW-13 (greenfield 070_15): a chain entry with neither value printed "expected null, found null", which names no cause. Without a value the
  // message says what the entry means instead (the receipt does not continue the chain before it); with values it is unchanged.
  const dccMessage = (entry) => (entry.expected === undefined ? null
    : entry.code === "DCC-REVIEW-DELTA-CHAIN" && entry.expected === null && entry.observed === null
      ? "this receipt does not continue the review chain: each later receipt must be a delta whose round is its position, whose previous path and digest name the receipt before it, and that changes the sources or withdraws findings"
      : `expected ${entry.expected}, found ${entry.observed}`);
  const dcc = (entry) => ({ code: entry.code, path: entry.path, message: dccMessage(entry), repair: entryGateRepair(entry.code)?.replaceAll("<SUBMISSION_SHA256>", submissionSha256) ?? null });
  const result = runImplementationEntryGate({ stage: "before-signature", checks: [
    { id: "security-scanners", run: () => securityScannerEntryCheck(dir, deps) },
    { id: "profile", run: () => {
      const selection = inspectSelectedPlanProfile(dir, state);
      return selection.ok ? null : { code: selection.code, message: "the persisted profile sources must agree" };
    } },
    // D64: every criterion row the Spec states must be one the dispatch parser locates; an unreadable Spec is typed by the package check below.
    { id: "spec-criteria", run: () => {
      const specFile = physicalRebindFile(dir, submitted.specPath);
      let specText = null;
      try { specText = specFile ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(specFile.bytes) : null; } catch { specText = null; }
      const criteria = specText === null ? { ok: true } : inspectSpecCriterionRows(specText);
      return criteria.ok ? null : { code: criteria.code, path: submitted.specPath, message: criteria.message };
    } },
    { id: "delivery-handoff", run: () => (handoffRefusal ? { code: "PLAN-HANDOFF-NOT-READY", text: handoffRefusal } : null) },
    { id: "design-package", run: () => {
      inputs = readDesignApprovalInputs(dir, submitted, reviewPaths);
      if (inputs.ok) return null;
      if (Array.isArray(inputs.inconsistencies)) return inputs.inconsistencies.map(dcc);
      return { code: inputs.code, message: inputs.message ?? null, repair: entryGateRepair(inputs.code) };
    } },
    // L3 (Claude run 3, PO decision 2026-11-13): a design is presented for signature only over a passing readiness review. This is a
    // presentation gate, never a binding rule: an approval already signed over open findings keeps verifying (the binding is unchanged).
    { id: "design-review-open", run: () => {
      if (!inputs?.ok || !Array.isArray(inputs.receipts) || inputs.receipts.length === 0) return null;
      const latest = summarizeDesignReviewReceipt(inputs.receipts.at(-1));
      if (!latest.ok || latest.summary.verdict !== "open-findings") return null;
      // C30-6 (PO 2026-11-16): one full round and two delta rounds. After the last allowed round nothing more can be reviewed, so the
      // open findings are not a refusal but a knowing decision: the binding carries verdict and ids, and the signing text names them.
      if (latest.summary.round >= DESIGN_REVIEW_POLICY_ROUNDS) return null;
      return { code: "PLAN-DESIGN-REVIEW-OPEN", path: latest.summary.path,
        message: `round ${latest.summary.round} of the readiness review leaves ${latest.summary.openFindingIds.length} finding(s) open: ${latest.summary.openFindingIds.join(", ")}`,
        repair: entryGateRepair("PLAN-DESIGN-REVIEW-OPEN") };
    } },
    // D247 (L3 part 3, PO tiles 2026-11-13): on a runner with a built observation route (Claude) every review round of the chain is
    // presented only with the host's observation of its reviewer. A typed fallback receipt names its own route and is passed; a
    // runner without a route (Codex, Antigravity) passes with its receipt's visible `unobserved` label. Presentation gate only.
    { id: "design-review-unobserved", run: () => {
      if (!inputs?.ok || !Array.isArray(inputs.receipts)) return null;
      const unobserved = [];
      for (const entry of inputs.receipts) {
        const parsed = parseDesignReviewReceipt(entry.bytes);
        if (!parsed.ok) continue;
        const receipt = parsed.receipt;
        if (!DESIGN_REVIEW_OBSERVATION_RUNNERS.includes(receipt.reviewer.runner) || Object.hasOwn(receipt, "fallback") || isHostObservedDesignReview(receipt)) continue;
        unobserved.push(`${entry.path} (round ${receipt.round}, ${Object.hasOwn(receipt, "reviewerObservation") ? receipt.reviewerObservation.assurance : "made before reviewer observation"})`);
      }
      if (unobserved.length === 0) return null;
      return { code: "PLAN-DESIGN-REVIEW-UNOBSERVED", path: inputs.receipts.at(-1).path,
        message: `the reviewer model of ${unobserved.length} review round(s) was not observed by the host: ${unobserved.join("; ")}`,
        repair: entryGateRepair("PLAN-DESIGN-REVIEW-UNOBSERVED") };
    } },
    // C28e (Codex test run): approve-plan later reads the approval policy, the PRD, the Spec, the companions and the review receipts
    // from the commit the request binds. A file that exists only in the working tree surfaced only after the signature
    // (CAC-SOURCE-UNAVAILABLE) and cost a second one; each such file is named here, before a request exists.
    { id: "candidate-sources", run: () => {
      const candidate = designWorkflowGitCandidate(dir, deps);
      if (!candidate || !(deps.gitCandidateAt ?? acceptedCandidateAt)({ dir, candidate })?.ok) return null;
      const policyPath = approvalMode?.mode === "chat" ? "pipeline.user.yaml" : "project/critical-human-proof.json";
      const current = sources();
      const paths = [policyPath, ...(current ? [current.prd.path, current.spec.path, ...current.companions.map((entry) => entry.path)] : []), ...reviewPaths];
      return designCandidateSourceGaps(dir, candidate, [...new Set(paths)], deps);
    } },
    // C28e (Glossover G7): after the signature the package registration carries the approved PRD and Spec at their paths. A path the
    // package topology refuses (outside specs/, or inside another feature's package) blocked the registration and every dispatch after
    // an approval; it is named here, before a request exists.
    { id: "package-paths", run: () => {
      const featureId = submitted.featureId ?? state.activeFeature?.id ?? null;
      const gaps = [["prd", submitted.planPath], ["spec", submitted.specPath]]
        .filter(([kind, path]) => typeof path === "string" && !featurePackageArtifactPath(dir, featureId, kind, path))
        .map(([kind, path]) => ({ code: "DAB-PACKAGE-PATH", path,
          message: `the ${kind === "prd" ? "PRD" : "Spec"} at ${path} cannot be carried by the feature package of ${featureId}: it must lie in specs/${featureId}/ or in another specs/ folder that is no feature package`,
          repair: `Move it into specs/${featureId}/ (git mv), commit, then run submit-plan and present-plan again.` }));
      return gaps.length > 0 ? gaps : null;
    } },
    { id: "decision-bindings", run: () => {
      if (sources() === null) return null;
      decisionDraft = inspectDesignDecisionBindingsDraft({ rootDir: dir, sources: sources() });
      if (decisionDraft.ok) {
        if (decisionDraft.required === false) {
          const featureDirs = [...new Set([submitted.planPath, submitted.specPath]
            .filter((value) => typeof value === "string" && value !== "")
            .map((value) => dirname(value.replace(/\\/gu, "/"))))];
          const bound = (deps.adrDraftBindings ?? inspectAdrDraftBindings)({ rootDir: dir, featureDirs })
            .filter((entry) => entry.state === "bound");
          if (bound.length > 0) {
            return {
              code: "DDB-BOUND-ADR-NOT-IN-SOURCES",
              path: bound[0].path,
              message: `bound ADR draft(s) exist on disk (${bound.map((entry) => entry.path).join(", ")}) but are not in the design review receipt's bound sources`,
              repair: "Include the bound design.md, prospective-architecture.json, prospective-chat-selection-*.json, and docs/adr/draft-* companions in design-review-receipt.mjs create (or omit --companion to auto-attach), commit, and re-run present-plan.",
            };
          }
        }
        return null;
      }
      return { code: decisionDraft.code, path: decisionDraft.path ?? null, repair: entryGateRepair(decisionDraft.code) ?? "repair the signed design decision subjects." };
    } },
    { id: "signature-verifiability", run: () => {
      if (!decisionDraft?.ok || decisionDraft.required !== true) return null;
      if (!signature && approvalMode?.mode !== "chat") return { code: "DAB-APPROVAL-MODE-UNAVAILABLE", repair: "Set gates.human_approval to signature or chat in pipeline.user.yaml and commit." };
      const precondition = inspectDesignApprovalPreconditions({ rootDir: dir, sources: sources(), candidate: designWorkflowGitCandidate(dir, deps), signature });
      return precondition.ok ? null : { code: precondition.code, repair: entryGateRepair(precondition.code) };
    } },
    // A draft package is presented only with a current, prepared seal plan: its digest becomes part of the binding the PO signs.
    { id: "seal-plan", run: () => {
      sealGate = checkPreparedSealPlan(dir, state);
      if (!sealGate.draft || !sealGate.refusal) return null;
      const exits = sealGate.refusal.exits?.length > 0 ? ` Exits: ${sealGate.refusal.exits.join(", ")}.` : "";
      return { code: sealGate.refusal.code, message: sealGate.refusal.reason, repair: `${sealGate.refusal.repair}.${exits}` };
    } },
    // The same reader the materialization and set-phase call after the approval. Only the marker a signature replaces is assumed, and only in signature mode.
    { id: "po-gate", run: () => {
      const gate = poGate({ repoRoot: dir, expectedPlanSha256: submitted.planSha256, expectedSpecSha256: submitted.specSha256, assumeSignedDesignApproval: signature });
      return gate?.ok ? null : { code: gate?.code ?? "PO-GATE-AUTHORITY-INVALID", path: submitted.planPath, message: gate?.reason ?? null, repair: gate?.repair ?? null };
    } },
    { id: "architecture-design", run: () => {
      designDraft = (deps.architectureDesignDraft ?? inspectArchitectureDesignDraft)({ rootDir: dir, planPath: submitted.planPath, expectedPlanSha256: submitted.planSha256, profile: submitted.profile });
      if (designDraft.ok) return null;
      const field = typeof designDraft.field === "string" ? `field ${designDraft.field}: ${designDraft.expected}${typeof designDraft.rejectedValue === "string" ? `; rejected value ${designDraft.rejectedValue}` : ""}` : null;
      return { code: designDraft.code, path: designDraft.prdPath ?? submitted.planPath, message: field, repair: "Correct the architecture design block in the PRD, commit it, and run submit-plan again." };
    } },
    { id: "adr-sidecars", run: () => {
      const decisions = (deps.architectureDecisionAuthoringSources ?? inspectArchitectureDecisionAuthoringSources)({ rootDir: dir, area: "project", now: new Date((deps.now ?? (() => new Date().toISOString()))()).toISOString() });
      if (decisions.status !== "blocked") return null;
      const named = (decisions.findings ?? []).map((item) => ({ code: item.code ?? decisions.code, path: item.path ?? null, repair: "Fix this ADR sidecar (node <plugin-root>/scripts/architecture-baseline.mjs --validate docs/adr/<name>.json validates one)." }));
      return named.length > 0 ? named : { code: decisions.code };
    } },
    { id: "architecture-entry", run: () => {
      if (designDraft?.ok && designDraft.required === true) return null;
      const entry = (deps.architectureEntryReadiness ?? inspectArchitectureEntryReadiness)({ rootDir: dir, taskScope: submitted.planPath, now: new Date((deps.now ?? (() => new Date().toISOString()))()),
        deps: { inspectArchitectureDesign: (root, scope) => inspectArchitectureDesign(root, scope, { gitCandidate: deps.gitCandidate, trustedAdvisorExecutablePath: deps.trustedAdvisorExecutablePath, verifyReadinessExecution: deps.verifyDesignReadinessHostExecution }) } });
      return entry.status !== "ready" && SUBMIT_PLAN_BROWNFIELD_ARCHITECTURE_CODES.has(entry.code)
        ? { code: entry.code, message: entry.message, repair: typeof entry.nextAction?.guidance === "string" ? entry.nextAction.guidance : `Next action: ${JSON.stringify(entry.nextAction)}` } : null;
    } },
  ] });
  return { result, inputs, sealGate, decisionDraft };
}

/** The PRD or Spec with changes git has not recorded: exactly the files the commit guard refuses once the plan is submitted. Unreadable git status reports nothing: the package check names it later. */
export function uncommittedSubmissionSources(dir, planPath, specPath) {
  // A PRD git has never recorded is a package that was not adopted into history at all; present-plan names each of its files, with the cancel route.
  if (spawnSync("git", ["ls-files", "--error-unmatch", "--", planPath], { cwd: dir, encoding: "utf8" }).status !== 0) return [];
  const status = spawnSync("git", ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", planPath, specPath], { cwd: dir, encoding: "utf8", maxBuffer: 1024 * 1024 });
  if (status.status !== 0 || status.error) return [];
  return status.stdout.split("\0").filter(Boolean).map((entry) => entry.slice(3)).sort();
}

/**
 * The files the accepted delivery contract later reads from the request's commit, checked before the request exists: each one
 * must be in that commit and byte-equal to the working tree. Returns null when all are, otherwise one entry per file
 * (DAB-CANDIDATE-FILE-MISSING: in the working tree but not in the commit; DAB-CANDIDATE-FILE-DRIFT: committed bytes differ
 * from the working tree). A file in neither place is skipped.
 */
function designCandidateSourceGaps(dir, candidate, paths, deps = {}) {
  const readCommitted = deps.readCandidateFile ?? acceptedCandidateFile;
  const gaps = [];
  for (const path of paths) {
    let committed = null;
    try { committed = Buffer.from(readCommitted({ dir, candidate, path })); } catch { committed = null; }
    const physical = physicalRebindFile(dir, path);
    // A file absent from the commit AND from the working tree is not an uncommitted file: whether the route needs it at all
    // is the existing checks' and approve-plan's own question (a project without a proof policy predates this gate).
    if (committed === null && !physical) continue;
    if (committed === null) {
      gaps.push({ code: "DAB-CANDIDATE-FILE-MISSING", path, message: `${path} is not in the commit the approval request binds (${candidate.commit.slice(0, 12)}); approve-plan reads it from there`,
        repair: `Commit ${path} (git add -- ${path}, then git commit), then run present-plan again: the request binds HEAD.` });
    } else if (!physical || !Buffer.from(physical.bytes).equals(committed)) {
      gaps.push({ code: "DAB-CANDIDATE-FILE-DRIFT", path, message: `${path} in the working tree differs from the committed bytes approve-plan will read`,
        repair: `Commit the current ${path} or restore the committed one, then run present-plan again.` });
    }
  }
  return gaps.length > 0 ? gaps : null;
}

export function acceptedContractPolicyBinding(dir,request,mode) {
  const path = mode === "chat" ? "pipeline.user.yaml" : "project/critical-human-proof.json";
  const candidate = request.approvalIntent.value.candidate;
  let bytes;
  try { bytes = acceptedCandidateFile({dir,candidate,path}); }
  catch { throw Object.assign(Error(`${path} is not in the signed candidate commit ${String(candidate?.commit).slice(0,12)}`),{candidatePath:path}); }
  const physical = physicalRebindFile(dir,path);
  if (!physical || !Buffer.from(physical.bytes).equals(Buffer.from(bytes))) throw Object.assign(Error(`${path} in the working tree differs from the signed candidate commit`),{candidatePath:path});
  return {path,blobOid:acceptedContractBlob(bytes,candidate.commit.length),sha256:sha256Bytes(bytes),mode};
}

export function approveDesignSubmittedPlan({ state, expectedSubmissionSha256, profileSha256, authority, by, at, binding, approval }) {
  const lifecycle = derivePlanLifecycle(state);
  const submission = state.planSubmission;
  if (!lifecycle.ok || lifecycle.status !== "awaiting-approval" || lifecycle.submissionSha256 !== expectedSubmissionSha256
    || submission.profileSha256 !== profileSha256 || submission.planPath !== authority.planPath || submission.planSha256 !== authority.planSha256
    || submission.specPath !== authority.specPath || submission.specSha256 !== authority.specSha256
    || (submission.profile === "mini") !== (binding === null && approval === null)) return { ok: false, code: "PLAN-APPROVE-AUTHORITY-STALE" };
  const record = { schema: "pipeline.plan-approval.v8", approvedBy: by, approvedAt: at, submissionSha256: expectedSubmissionSha256,
    profileSha256, poGateAuthority: authority, priorInvalidationSha256: state.planInvalidation === undefined ? null : sha256CanonicalJson(state.planInvalidation),
    designApprovalBinding: binding, designApproval: approval };
  if (!validCurrentPlanApproval(record)) return { ok: false, code: "PLAN-APPROVE-V8-INVALID" };
  const next = { ...state, planApproved: true, planApproval: record };
  delete next.planRevocation;
  return { ok: true, replay: false, state: next, approval: record };
}

// Submission binds physical authoring sources before taking the State writer
// lock, and repeats the same observation at its commit boundary. Review receipt
// provenance remains the separate present-plan admission.
export function inspectSubmissionSources(dir, authority, deps) {
  const candidate = designWorkflowGitCandidate(dir, deps);
  if (!candidate || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(candidate.commit ?? "")
    || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(candidate.tree ?? "")) return { ok: false, code: "PLAN-SUBMIT-HEAD-UNAVAILABLE" };
  const prd = physicalRebindFile(dir, authority.planPath);
  const spec = physicalRebindFile(dir, authority.specPath);
  if (!prd || !spec || prd.sha256 !== authority.planSha256 || spec.sha256 !== authority.specSha256) {
    return { ok: false, code: "PLAN-SUBMIT-SOURCE-DRIFT" };
  }
  let source;
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(prd.bytes);
    source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(spec.bytes);
  } catch { return { ok: false, code: "PLAN-SUBMIT-SOURCE-ENCODING" }; }
  const criteria = inspectSpecCriterionRows(source);
  if (!criteria.ok) return criteria;
  return { ok: true, candidate, sources: [{ path: authority.planPath, sha256: prd.sha256 }, { path: authority.specPath, sha256: spec.sha256 }] };
}

/**
 * C32 F18 (Codex greenfield 2026-11-19): the scratch copy is named by the binding digest, but its content also binds the commit the request was presented at, so a commit between two
 * present-plan runs of the same design leaves a copy with the same name and other bytes. True when `earlierBytes` is exactly that: a request of the same schema and binding whose intent
 * differs. Read-only and fail-closed (anything unparsable is false); it only chooses the wording of the refusal, never whether the file is overwritten.
 */
export function designApprovalRequestIsSuperseded(earlierBytes, request) {
  try {
    const earlier = JSON.parse(Buffer.from(earlierBytes).toString("utf8"));
    return earlier?.schema === request?.schema && earlier.bindingSha256 === request.bindingSha256
      && typeof earlier.approvalIntent?.sha256 === "string" && earlier.approvalIntent.sha256 !== request.approvalIntent?.sha256;
  } catch { return false; }
}

/**
 * The prior approved binding this submission's briefing diffs against, read
 * from whatever valid current (v4) approval the state still carries at
 * submit time -- the last binding a PO actually approved, not merely the
 * last thing submitted. An approval in an older schema shape (no
 * `profileSha256`) or no approval at all reads as "no prior binding": the
 * change is then always reported as `initial-submission`, a deliberately
 * conservative simplification rather than guessing at an unrecorded profile.
 */
function priorApprovedBriefingBinding(state) {
  const approval = state?.planApproval;
  if (!validCurrentPlanApproval(approval)) return null;
  return {
    planSha256: approval.poGateAuthority.planSha256,
    specSha256: approval.poGateAuthority.specSha256,
    profileSha256: approval.profileSha256,
    approvalSha256: sha256CanonicalJson(approval),
  };
}

function classifyPlanApprovalBriefingChange(prior, { planSha256, specSha256, profileSha256 }) {
  if (prior === null) return "initial-submission";
  const planChanged = prior.planSha256 !== planSha256;
  const specChanged = prior.specSha256 !== specSha256;
  const profileChanged = prior.profileSha256 !== profileSha256;
  if (!planChanged && !specChanged && !profileChanged) return "identical-binding";
  if (planChanged && specChanged && profileChanged) return "plan-spec-and-profile-changed";
  if (planChanged && specChanged) return "plan-and-spec-changed";
  if (planChanged && profileChanged) return "plan-and-profile-changed";
  if (specChanged && profileChanged) return "spec-and-profile-changed";
  if (planChanged) return "plan-changed";
  if (specChanged) return "spec-changed";
  return "profile-changed";
}

/** Pure derivation from bound artifacts only -- never from caller/approver-typed text. */
export function derivePlanApprovalBriefing({ state, featureId, planPath, planSha256, specPath, specSha256, profile, profileSha256 }) {
  const prior = priorApprovedBriefingBinding(state);
  return {
    schema: PLAN_APPROVAL_BRIEFING_SCHEMA,
    scope: { featureId, planPath, planSha256, specPath, specSha256, profile },
    change: {
      kind: classifyPlanApprovalBriefingChange(prior, { planSha256, specSha256, profileSha256 }),
      previousApprovalSha256: prior === null ? null : prior.approvalSha256,
    },
    authorizes: [...PLAN_APPROVAL_BRIEFING_AUTHORIZES],
    excludes: [...PLAN_APPROVAL_BRIEFING_EXCLUDES],
  };
}

export function summarizePlanApprovalBriefing(briefing) {
  return `scope=${briefing.scope.planPath}(${briefing.scope.planSha256.slice(0, 12)}...)+${briefing.scope.specPath}(${briefing.scope.specSha256.slice(0, 12)}...) profile=${briefing.scope.profile} change=${briefing.change.kind} authorizes=${briefing.authorizes.join(",")} excludes=${briefing.excludes.join(",")}`;
}

/**
 * H-AC-11 reviewer reconstruction: exposes the persisted briefing alongside
 * the existing digests it must match. Recomputes the closed `scope` (plus
 * the fixed `authorizes`/`excludes`) from the current bound artifacts
 * (`planApproval.poGateAuthority` + the matching `planSubmission.profile`)
 * and fails, rather than trusting the stored bytes, when a persisted
 * briefing does not match what the bound artifacts actually say. The
 * point-in-time `change` comparison is not independently recomputable after
 * the fact (its "prior" state no longer exists once superseded) and is
 * exposed as recorded, not re-verified here.
 */
export function reconstructPlanApprovalBriefing(state) {
  const approval = state?.planApproval;
  const submission = state?.planSubmission;
  const briefing = state?.planApprovalBriefing;
  if (!validCurrentPlanApproval(approval)) return { ok: false, code: "PLAN-APPROVAL-BRIEFING-NO-APPROVAL" };
  if (!validPlanSubmission(submission) || approval.submissionSha256 !== sha256CanonicalJson(submission)) {
    return { ok: false, code: "PLAN-APPROVAL-BRIEFING-SUBMISSION-STALE" };
  }
  if (!validPlanApprovalBriefing(briefing)) return { ok: false, code: "PLAN-APPROVAL-BRIEFING-INVALID" };
  const expectedScope = {
    featureId: submission.featureId,
    planPath: approval.poGateAuthority.planPath,
    planSha256: approval.poGateAuthority.planSha256,
    specPath: approval.poGateAuthority.specPath,
    specSha256: approval.poGateAuthority.specSha256,
    profile: submission.profile,
  };
  if (JSON.stringify(briefing.scope) !== JSON.stringify(expectedScope)
    || JSON.stringify(briefing.authorizes) !== JSON.stringify(PLAN_APPROVAL_BRIEFING_AUTHORIZES)
    || JSON.stringify(briefing.excludes) !== JSON.stringify(PLAN_APPROVAL_BRIEFING_EXCLUDES)) {
    return { ok: false, code: "PLAN-APPROVAL-BRIEFING-MISMATCH" };
  }
  return {
    ok: true,
    briefing,
    submissionSha256: approval.submissionSha256,
    approvalSha256: sha256CanonicalJson(approval),
    planSha256: approval.poGateAuthority.planSha256,
    specSha256: approval.poGateAuthority.specSha256,
  };
}

/**
 * `inspect`'s ONE reader of `state.phoenixEpicHistory` (RW2-STATEKEY): the field
 * itself is opaque, preserved-verbatim historical data (see the SCHEMA doc above),
 * never interpreted as active state by any writer subcommand. This projects a
 * compact, read-only presence/identity summary so the block stays visible to every
 * session that runs `inspect` rather than being silently forgotten -- it derives
 * nothing that feeds a state transition. Returns `null` when the field is absent.
 */
export function summarizePhoenixEpicHistory(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return {
    present: true,
    featureId: typeof value.activeFeature?.id === "string" ? value.activeFeature.id : null,
    continuityRevision: Number.isSafeInteger(value.continuity?.revision) ? value.continuity.revision : null,
    note: typeof value.note === "string" ? value.note : null,
  };
}

// pipeline.prd-framing-precondition-check (backlog:
// 2026-08-29-prd-framing-precondition-is-prose-not-a-check.md): the generated
// PRD template (templates/prd.md) itself carries prose telling the author
// that a section's framing "must be authored and reviewed before the plan is
// submitted" -- but nothing previously read that document back and enforced
// it. A generated PRD may still contain this verbatim precondition prose, or
// one of the template's own unmodified bracket placeholders, after a human
// approves it without noticing the section was never actually written. This
// list is intentionally an exact-phrase match, not a keyword/substring match
// on words like "framing" or "reviewed": genuinely authored prose that happens
// to reuse some of that vocabulary (e.g. "the framing here was reviewed
// before this rewrite") must NOT trip a false refusal -- only the literal,
// unedited placeholder text does.
export const PLAN_AUTHORITY_PRD_FRAMING_CODE = "PRD-FRAMING-NOT-AUTHORED";

const PRD_FRAMING_PLACEHOLDER_MARKERS = Object.freeze([
  "framing must be authored and reviewed before the plan is submitted",
  "<One paragraph: what is being built/changed",
  "<Problem/benefit/trigger; how success is measured.>",
]);

/**
 * Returns the first unmodified placeholder marker still present verbatim in
 * `prdText`, or null if none is found. Deliberately exact-substring, not
 * fuzzy/keyword: see the comment above PRD_FRAMING_PLACEHOLDER_MARKERS.
 */
export function findPrdFramingPlaceholder(prdText) {
  if (typeof prdText !== "string" || prdText.length === 0) return null;
  for (const marker of PRD_FRAMING_PLACEHOLDER_MARKERS) {
    if (prdText.includes(marker)) return marker;
  }
  return null;
}

/**
 * Reads the PRD document at `planPath` (repository-relative, resolved against
 * `dir`) and checks it for an unmodified framing placeholder. A PRD that
 * cannot be read (missing, unreadable) is not refused here -- this is a
 * content check on a document that exists, not an existence check; a missing
 * plan file is caught elsewhere in the submit-plan path. Returns
 * `{ ok: true }` or `{ ok: false, code, marker, planPath }`.
 */
export function checkPrdFramingPrecondition({ dir, planPath, readFileFn = readFileSync }) {
  if (typeof planPath !== "string" || planPath.length === 0) return { ok: true };
  let prdText;
  try {
    prdText = readFileFn(join(dir, planPath), "utf8");
  } catch {
    return { ok: true };
  }
  const marker = findPrdFramingPlaceholder(prdText);
  if (marker === null) return { ok: true };
  return { ok: false, code: PLAN_AUTHORITY_PRD_FRAMING_CODE, marker, planPath };
}

function exactGeneratorAcknowledgementExemption({ dir, authority, deps }) {
  try {
    const observed = (deps.observeBootstrapBindAcknowledgement ?? observeBootstrapBindAcknowledgement)({
      rootDir: dir,
      repositoryCapability: "local",
      spawn: deps.spawn,
    });
    return observed?.exempt === true
      && observed?.acknowledged === false
      && observed?.prd?.path === authority.planPath
      && observed.prd.sha256 === authority.planSha256
      && observed?.spec?.path === authority.specPath
      && observed.spec.sha256 === authority.specSha256;
  } catch {
    return false;
  }
}

/**
 * Runs the CLI logic. Never calls process.exit itself (testable); returns the exit
 * code. `deps` allows tests to inject `dir`, `now`, `gitHead`, and `env` without
 * touching the real filesystem/clock/git/environment.
 */

// C29e T9: the closed-evidence restore/repin verbs live in lib/closed-evidence-repair.mjs (pure move); these two wrappers
// pass the state-writer primitives that stay here. Bound lazily, because some of them are declared further down.
let closedEvidenceRepairBound = null;

const closedEvidenceRepair = () => (closedEvidenceRepairBound ??= closedEvidenceRepairCommands({ projectDir, readState, readStateRaw, writeState: psFacadeOps.writeState, stateWriteSucceeded, acquireContinuityLock, releaseContinuityLock: psFacadeOps.releaseContinuityLock, committedGlobalChatHumanApproval, sha256Bytes, SHA256_RE, PO_ACK_APPLY_CONFIRMATION_TOKEN, writerPath: fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)) }));

export function runClosedEvidenceRestoreCommand(sub, rest, deps) { return closedEvidenceRepair().runClosedEvidenceRestoreCommand(sub, rest, deps); }

export function runClosedEvidenceRepinCommand(sub, rest, deps) { return closedEvidenceRepair().runClosedEvidenceRepinCommand(sub, rest, deps); }

// Canonical enrollment commands: configuration lock -> State lock -> intake/consent owner locks.
// This code belongs only to pipeline-state.mjs; it is never an alternate State writer.
function retirementPhysicalAbsent(path) {
 let cursor=parse(path).root;
 for(const name of path.slice(cursor.length).split(sep).filter(Boolean)){
  cursor=join(cursor,name);let st;try{st=lstatSync(cursor);}catch(e){if(e.code==='ENOENT')return true;throw e;}
  if(st.isSymbolicLink()||realpathSync(cursor)!==cursor)throw Error('ER-ALIAS');
 }
 return false;
}

export function retirementReadFile(path,max=4194304){
 if(retirementPhysicalAbsent(path))return null;
 const before=lstatSync(path);if(!before.isFile()||before.nlink!==1||before.size>max)throw Error('ER-FILE');
 const bytes=readFileSync(path),after=lstatSync(path);
 if(before.dev!==after.dev||before.ino!==after.ino||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||bytes.length!==after.size)throw Error('ER-READ-DRIFT');
 return bytes;
}

export function enrollmentTransactionPaths(root,create=false){
 const selected=resolveOnboardingIntakeScope(root,'local',{create}),paths={directory:selected.directory};
 return {directory:paths.directory,journal:join(paths.directory,'enrollment-retirement.json'),archiveDirectory:join(paths.directory,'enrollment-retirement-archives')};
}

export function enrollmentJournal(root){
 const paths=enrollmentTransactionPaths(root),raw=retirementReadFile(paths.journal);
 if(raw===null)return {paths,raw:null,value:null};
 const value=parseStrictJson(raw.toString('utf8'));if(!validateRetirementJournal(value)||value.root!==root)throw Error('ER-JOURNAL');
 return {paths,raw,value};
}

export function enrollmentPublishJournal(root,prior,value,nonce){
 const paths=enrollmentTransactionPaths(root,true),current=retirementReadFile(paths.journal);
 if((current===null?null:sha256Bytes(current))!==(prior===null?null:sha256Bytes(prior)))throw Error('ER-JOURNAL-CAS');
 if(!validateRetirementJournal(value))throw Error('ER-JOURNAL-INVALID');
 const bytes=Buffer.from(JSON.stringify(value)+'\n');
 const written=writeRebindFile(paths.journal,bytes,0o600,nonce,(fd,b)=>replaceFdContents(fd,b),renameSync,syncDirectory);
 if(!written.ok||!retirementReadFile(paths.journal).equals(bytes))throw Error('ER-JOURNAL-READBACK');
 return bytes;
}

export function enrollmentPublishArchive(paths,archive,nonce){
 if(!validateRetirementArchive(archive))throw Error('ER-ARCHIVE');
 if(retirementPhysicalAbsent(paths.archiveDirectory)){mkdirSync(paths.archiveDirectory,{mode:0o700});if(!syncDirectory(paths.directory).ok)throw Error('ER-ARCHIVE-DURABILITY');}
 const entries=readdirSync(paths.archiveDirectory);if(entries.length>=64&&!entries.includes(archive.generationSha256+'.json'))throw Error('ER-ARCHIVE-LIMIT');
 const target=join(paths.archiveDirectory,archive.generationSha256+'.json'),bytes=Buffer.from(JSON.stringify(archive)+'\n'),prior=retirementReadFile(target);
 if(prior!==null){if(!prior.equals(bytes))throw Error('ER-ARCHIVE-COLLISION');return;}
 const temporary=target+'.'+nonce+'.tmp',fd=openSync(temporary,'wx',0o600);
 try{replaceFdContents(fd,bytes);}finally{closeSync(fd);}
 try{linkSync(temporary,target);}catch(e){const held=retirementReadFile(target);if(held===null||!held.equals(bytes))throw e;}finally{unlinkSync(temporary);}
 if(!syncDirectory(paths.archiveDirectory).ok||!retirementReadFile(target).equals(bytes))throw Error('ER-ARCHIVE-READBACK');
}

export function enrollmentReadArchive(paths,journal){
 const raw=retirementReadFile(join(paths.archiveDirectory,journal.generationSha256+'.json'));
 if(raw===null)throw Error('ER-ARCHIVE-MISSING');const archive=parseStrictJson(raw.toString('utf8'));
 if(!validateRetirementArchive(archive)||retirementValueSha256(archive)!==journal.archiveSha256||archive.generationSha256!==journal.generationSha256||archive.barrierSha256!==journal.barrierSha256)throw Error('ER-ARCHIVE-BINDING');
 return archive;
}
