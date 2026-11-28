// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-9" (layer 8), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateContinuityState } from "../lib/continuity-state.mjs";
import { PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER, PRD_ACKNOWLEDGEMENT_MARKER, validatePoGateProfileForRepository } from "../lib/po-gate-authority.mjs";
import { readAuthoritySeal } from "../lib/authority-seal-reader.mjs";
import { SEAL_PLAN_PATH, checkSealPlanForApply, readSealDocuments, sealPaths } from "../lib/authority-seal-plan.mjs";
import { reopenPlanDesign, sha256CanonicalJson, validCurrentPlanApproval, validPreviousCurrentPlanApproval, validPlanSubmission } from "../lib/plan-spec-state-v2.mjs";
import { SCHEMA_ID, isBlank } from "../lib/pipeline-state-core.mjs";
import { physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { SHA256_RE, readPhysicalScratchJson, stateRelativePath } from "../lib/pipeline-state-plan-approval-core.mjs";
import { syncDirectory } from "../lib/pipeline-state-authority-lock-core.mjs";
import { ACTIVE_FEATURE_PHASES, exactObjectKeys, writeRebindFile } from "./pipeline-state-c34-1.mjs";
import { sameJson } from "./pipeline-state-c34-2.mjs";
import { DRAFT_PLAN_PROFILES, canonicalIso, rebindMarker, validProfileChangeReason } from "./pipeline-state-c34-5.mjs";
import { isDraftAuthority } from "./pipeline-state-c34-6.mjs";
import { PO_DECISION_PLAN_SCHEMA, PO_DECISION_SELECTION_SCHEMA, PO_LANGUAGE_MARKER_RE, PO_REBIND_PLAN_SCHEMA, PO_REBIND_RUNNERS, PO_REBIND_TXN_SCHEMA, continuityRefusal, rebindTransactionPath, replaceRebindMarker, validCurrentPoProfile } from "./pipeline-state-c34-8.mjs";

function validRebindApproval(state, prd, spec, profile) {
  const approval = state?.planApproval;
  const authority = approval?.poGateAuthority;
  const approvalKeys = ["schema", "approvedBy", "approvedAt", "specBoundBy", "specBoundAt", "poGateAuthority"];
  const authorityKeys = ["schema", "humanFacing", "sourceSha256", "runtimeSha256", "receiptSha256", "repositoryFingerprint", "planPath", "planSha256", "specPath", "specSha256"];
  if (!exactObjectKeys(authority, authorityKeys)
    || authority.schema !== "pipeline.po-gate-authority.v2" || authority.planPath !== state.activeFeature?.planPath
    || authority.planSha256 !== prd.sha256 || authority.specPath !== spec.path
    || !SHA256_RE.test(authority.specSha256) || !profile?.ok) return null;
  const profileValue = profile.value;
  if (!profileValue || authority.humanFacing !== profileValue.humanFacing
    || authority.sourceSha256 !== profileValue.sourceSha256 || authority.runtimeSha256 !== profileValue.runtimeSha256
    || authority.receiptSha256 !== profileValue.receiptSha256 || authority.repositoryFingerprint !== profileValue.repositoryFingerprint) return null;
  if (exactObjectKeys(approval, approvalKeys) && approval.schema === "pipeline.plan-approval.v2"
    && !isBlank(approval.approvedBy) && !isBlank(approval.specBoundBy)
    && canonicalIso(approval.approvedAt) && canonicalIso(approval.specBoundAt)) return authority;
  // v4-schema fallback (mirrors validPriorAuthority's dual-handling, ~line 4786):
  // the v4 planApproval carries no specBoundBy/specBoundAt of its own -- its
  // authority binding is validated via the submission it was approved against.
  const submission = state?.planSubmission;
  if (!(validCurrentPlanApproval(approval) || validPreviousCurrentPlanApproval(approval)) || !validPlanSubmission(submission)
    || approval.submissionSha256 !== sha256CanonicalJson(submission)
    || approval.profileSha256 !== submission.profileSha256
    || submission.featureId !== state.activeFeature?.id
    || submission.planPath !== authority.planPath || submission.planSha256 !== authority.planSha256
    || submission.specPath !== authority.specPath || submission.specSha256 !== authority.specSha256) return null;
  return authority;
}

function validCurrentDecisionDocuments(state, prd, spec, prdText, profile) {
  if (state.activeFeature?.planPath !== prd.path
    || !/^prd_[^/\\]+\.md$/u.test(basename(prd.path))
    || spec.path !== `${dirname(prd.path).split(sep).join("/")}/spec.md`) return false;
  let prds;
  try {
    prds = readdirSync(dirname(prd.absolute), { withFileTypes: true })
      .filter(({ name }) => /^prd_[^/\\]+\.md$/u.test(name));
  } catch {
    return false;
  }
  if (prds.length !== 1 || prds[0].name !== basename(prd.path)
    || !prds[0].isFile() || prds[0].isSymbolicLink()) return false;
  const languages = [...prdText.matchAll(PO_LANGUAGE_MARKER_RE)].map((match) => match[1]);
  return languages.length === 1 && languages[0] === (state.continuity?.runtime?.documentLanguage ?? profile.humanFacing);
}

function validPriorAuthority(state, prd, spec) {
  const approval = state?.planApproval;
  const authority = approval?.poGateAuthority;
  const approvalKeys = ["schema", "approvedBy", "approvedAt", "specBoundBy", "specBoundAt", "poGateAuthority"];
  const authorityKeys = ["schema","humanFacing","sourceSha256","runtimeSha256","receiptSha256","repositoryFingerprint","planPath","planSha256","specPath","specSha256"];
  if (!exactObjectKeys(authority, authorityKeys)
    || authority.schema !== "pipeline.po-gate-authority.v2"
    || authority.planPath !== prd.path || authority.specPath !== spec.path
    || !SHA256_RE.test(authority.planSha256) || !SHA256_RE.test(authority.specSha256)
    || !new Set(["de", "en"]).has(authority.humanFacing)
    || !SHA256_RE.test(authority.sourceSha256)
    || !SHA256_RE.test(authority.runtimeSha256)
    || !SHA256_RE.test(authority.receiptSha256)
    || !SHA256_RE.test(authority.repositoryFingerprint)) return null;
  if (exactObjectKeys(approval, approvalKeys)
    && approval.schema === "pipeline.plan-approval.v2"
    && !isBlank(approval.approvedBy) && !isBlank(approval.specBoundBy)
    && canonicalIso(approval.approvedAt) && canonicalIso(approval.specBoundAt)) return authority;
  const submission = state?.planSubmission;
  if (!(validCurrentPlanApproval(approval) || validPreviousCurrentPlanApproval(approval)) || !validPlanSubmission(submission)
    || approval.submissionSha256 !== sha256CanonicalJson(submission)
    || approval.profileSha256 !== submission.profileSha256
    || submission.featureId !== state.activeFeature?.id
    || submission.planPath !== authority.planPath || submission.planSha256 !== authority.planSha256
    || submission.specPath !== authority.specPath || submission.specSha256 !== authority.specSha256) return null;
  return authority;
}

// Late binding step 4 (docs/adr/draft-late-binding-of-prd-and-spec-at-the-approval.md): the prepared seal plan. `prepare-seal` writes
// only the plan file (never State); `present-plan` puts its digest into the design approval binding the PO signs; `approve-plan`
// re-reads the bytes under the State writer lock and seals in the same transaction.
export function printSealRefusal(prefix, refusal) {
  const exits = refusal.exits.length > 0 ? refusal.exits.join(", ") : "none (nothing to do)";
  console.error(`Error: ${prefix} refused (${refusal.code}): ${refusal.reason}. Repair: ${refusal.repair}. Exits: ${exits}.`);
}

export function currentSealDocuments(dir, seal) {
  return readSealDocuments(sealPaths(seal.paths), (path) => physicalRebindFile(dir, path)?.bytes ?? null);
}

function readSealPlanFile(dir) {
  try { return readPhysicalScratchJson(dir, SEAL_PLAN_PATH); } catch { return null; }
}

export function writeSealPlanFile(dir, plan) {
  try {
    const root = realpathSync(resolve(dir));
    const scratch = join(root, "scratch");
    if (!existsSync(scratch)) mkdirSync(scratch, { mode: 0o700 });
    const directory = lstatSync(scratch);
    if (!directory.isDirectory() || directory.isSymbolicLink() || realpathSync(scratch) !== scratch) return { ok: false, code: "PSP-PLAN-WRITE", message: "scratch/ is not a plain directory" };
    const target = join(scratch, "seal-plan.json");
    const bytes = Buffer.from(`${JSON.stringify(plan, null, 2)}\n`, "utf8");
    let existing = null;
    try { existing = lstatSync(target); } catch { /* no plan file yet */ }
    if (existing !== null) {
      if (existing.isDirectory()) return { ok: false, code: "PSP-PLAN-WRITE", message: "scratch/seal-plan.json is a directory; move that directory away and run prepare-seal again" };
      if (existing.isFile() && existing.nlink === 1 && readFileSync(target).equals(bytes)) return { ok: true, replay: true };
    }
    // Replace atomically: a crash leaves either the old plan or the new one, never a torn file (the plan is also digest-checked on read).
    // The rename replaces a link or an unreadable leftover by name and never writes through it, so a damaged plan file is always repaired here.
    const temporary = join(scratch, `.seal-plan.${process.pid}.tmp`);
    writeFileSync(temporary, bytes, { mode: 0o600, flag: "w" });
    renameSync(temporary, target);
    if (!readFileSync(target).equals(bytes)) return { ok: false, code: "PSP-PLAN-WRITE", message: "readback of scratch/seal-plan.json differs" };
    return { ok: true, replay: false };
  } catch (error) { return { ok: false, code: "PSP-PLAN-WRITE", message: String(error?.message ?? error) }; }
}

/** `{ draft: false }` for a sealed or unmarked package (the old path); for a draft either `{ draft: true, plan }` or `{ draft: true, refusal }`. */
export function checkPreparedSealPlan(dir, state) {
  const seal = readAuthoritySeal(state?.continuity?.authority);
  if (seal.status !== "draft") return { draft: false };
  const docs = currentSealDocuments(dir, seal);
  if (!docs.ok) return { draft: true, refusal: docs };
  const plan = readSealPlanFile(dir);
  const checked = checkSealPlanForApply({ plan, authority: state.continuity.authority, featureId: state.continuity.featureId, revision: state.continuity.revision, documents: docs.documents });
  return checked.ok ? { draft: true, plan } : { draft: true, refusal: checked };
}

export function removeSealPlanFile(dir) {
  try {
    const target = join(realpathSync(resolve(dir)), "scratch", "seal-plan.json");
    if (sealPlanFileExists(dir)) { unlinkSync(target); return true; }
  } catch { /* a plan that cannot be removed is retired by the next prepare-seal */ }
  return false;
}

/** True for any entry at the plan path, a dangling link included (existsSync follows links and would miss it). */
function sealPlanFileExists(dir) {
  try { lstatSync(join(realpathSync(resolve(dir)), "scratch", "seal-plan.json")); return true; } catch { return false; }
}

function sealCommand(verb, args = []) {
  return { verb, command: ["node", fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), verb, ...args].join(" ") };
}

/**
 * Late binding step 5: the read-only verdict on where a package stands in the seal and the command that moves it. Three situations
 * (plus "none" outside the scope): `draft` (the PRD and Spec are not bound yet), `bound-unapproved` (digests bound at onboarding, the
 * plan not approved yet: the project stays locked until its approval) and `sealed`. It writes nothing and migrates nothing.
 * `reopen-design` is an exit of every situation, so no state is a dead end. `plan.status` describes scratch/seal-plan.json.
 */
export function inspectSealSituation(dir, base) {
  const SCHEMA = "pipeline.seal-situation.v1";
  const reopen = { ...sealCommand("reopen-design", ["--by", "<name>"]) };
  const authority = base.continuity?.authority;
  if (authority === null || typeof authority !== "object" || Array.isArray(authority)) {
    return { schema: SCHEMA, situation: "none", plan: { status: "none" }, next: null, exits: [], reason: "the State carries no continuity authority, so there is nothing to seal" };
  }
  const seal = readAuthoritySeal(authority);
  const fileExists = sealPlanFileExists(dir);
  if (seal.status === "sealed") {
    const approved = base.planApproved === true;
    return {
      schema: SCHEMA,
      situation: approved ? "sealed" : "bound-unapproved",
      plan: fileExists ? { status: "orphaned", reason: "scratch/seal-plan.json exists on a package that is already sealed; it is inert" } : { status: "none" },
      next: fileExists ? sealCommand("prepare-seal") : null,
      exits: [reopen],
      reason: approved
        ? "the PRD and the Spec are sealed by the plan approval; reopen-design, the PO's own step, is the only way to change them (a Spec correction during implementation goes through a Spec addendum)"
        : "the PRD and the Spec were bound at onboarding and the plan is not approved yet: the project stays locked until its approval; reopen-design, the PO's own step, unlocks it",
    };
  }
  if (seal.status !== "draft") {
    return { schema: SCHEMA, situation: "invalid", plan: { status: fileExists ? "orphaned" : "none" }, next: null, exits: [reopen], reason: seal.reason };
  }
  const exits = [sealCommand("prepare-seal"), reopen];
  const gate = checkPreparedSealPlan(dir, base);
  let plan;
  if (gate.refusal !== undefined && gate.refusal.code === "PSP-DOCUMENT-MISSING") {
    plan = { status: "documents-missing", reason: gate.refusal.reason };
  } else if (gate.plan !== undefined) {
    const presented = base.planPresentation?.designApprovalBinding?.sealPlanSha256 === gate.plan.planSha256;
    plan = { status: presented ? "presented" : "current", planSha256: gate.plan.planSha256 };
  } else if (!fileExists) {
    plan = { status: "none" };
  } else {
    const code = gate.refusal?.code;
    plan = { status: code === "PSP-PLAN-STALE" ? "stale" : code === "PSP-APPLY-DRIFT" ? "drifted" : "unreadable", reason: gate.refusal?.reason ?? "scratch/seal-plan.json is not a readable seal plan" };
  }
  let next;
  if (plan.status === "documents-missing") next = null;
  else if (base.planSubmission === undefined || base.planSubmission === null) next = sealCommand("submit-plan", ["--by", "<name>", "--profile", "<epic|feature>"]);
  else if (plan.status === "current") next = sealCommand("present-plan", ["--by", "<name>", "--review-receipt", "<review-receipt-path>"]);
  else if (plan.status === "presented") next = sealCommand("approve-plan");
  else next = sealCommand("prepare-seal");
  return {
    schema: SCHEMA, situation: "draft", plan, next, exits,
    reason: "the PRD and the Spec are an unsealed draft: review the package, prepare-seal, present the plan; the one signature of the approval seals them",
  };
}

function eligibleRebindContinuity(state, prd, spec, oldAuthority) {
  const continuity = state?.continuity;
  if (!continuity || isDraftAuthority(continuity) || !validateContinuityState(continuity, state.activeFeature?.id).ok
    || continuity.authority.prd.path !== prd.path || continuity.authority.spec.path !== spec.path
    || continuity.authority.prd.sha256 !== oldAuthority.planSha256
    || continuity.authority.spec.sha256 !== oldAuthority.specSha256
    || continuity.queueHead?.dispatch !== null || continuity.blocker !== null
    || continuity.decisionTxn !== null || continuity.closeTransition != null
    || continuity.revision === Number.MAX_SAFE_INTEGER) return null;
  return continuity;
}

function eligibleDecisionContinuity(state, prd, spec) {
  const continuity = state?.continuity;
  if (!continuity || isDraftAuthority(continuity) || !validateContinuityState(continuity, state.activeFeature?.id).ok
    || continuity.authority.prd.path !== prd.path
    || continuity.authority.spec.path !== spec.path
    || continuity.queueHead?.dispatch !== null || continuity.blocker !== null
    || continuity.decisionTxn !== null || continuity.closeTransition != null
    || continuity.revision === Number.MAX_SAFE_INTEGER) return null;
  return continuity;
}

export function buildPoAuthorityRebindPlan(dir, deps, existing, plannedAt = deps.now?.() ?? new Date().toISOString()) {
  if (existing.status !== "ok" || !existing.state) return { ok: false, code: "PO-REBIND-STATE" };
  const state = existing.state;
  if (state.schema !== SCHEMA_ID || state.planApproved !== true || !state.activeFeature
    || state.activeFeature.phase !== "implementation" || typeof state.activeFeature.planPath !== "string") return { ok: false, code: "PO-REBIND-STATE" };
  const prd = physicalRebindFile(dir, state.activeFeature.planPath);
  if (prd === null) return { ok: false, code: "PO-REBIND-PRD-IDENTITY" };
  const stateFile = physicalRebindFile(dir, stateRelativePath(dir));
  if (stateFile === null || stateFile.sha256 !== sha256Bytes(existing.raw)) return { ok: false, code: "PO-REBIND-STATE-IDENTITY" };
  const specPath = `${dirname(state.activeFeature.planPath).split(sep).join("/")}/spec.md`;
  const spec = physicalRebindFile(dir, specPath);
  if (spec === null) return { ok: false, code: "PO-REBIND-SPEC-IDENTITY" };
  let prdText;
  try { prdText = new TextDecoder("utf-8", { fatal: true }).decode(prd.bytes); } catch { return { ok: false, code: "PO-REBIND-PRD-MARKER" }; }
  const marker = rebindMarker(prdText);
  if (marker === null || marker.digest === spec.sha256) return { ok: false, code: "PO-REBIND-NOT-STALE" };
  const profile = (deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)))({ repoRoot: dir });
  const oldAuthority = validRebindApproval(state, prd, spec, profile);
  if (oldAuthority === null || oldAuthority.specSha256 !== marker.digest || oldAuthority.specSha256 === spec.sha256) return { ok: false, code: "PO-REBIND-APPROVAL" };
  const continuity = eligibleRebindContinuity(state, prd, spec, oldAuthority);
  if (continuity === null) return continuityRefusal("PO-REBIND-CONTINUITY", state);
  const nextPrdBytes = replaceRebindMarker(prd.bytes, marker, spec.sha256);
  if (nextPrdBytes === null) return { ok: false, code: "PO-REBIND-PRD-MARKER" };
  const nextPrdSha256 = sha256Bytes(nextPrdBytes);
  const nextAuthority = {
    schema: "pipeline.po-gate-authority.v2",
    humanFacing: profile.value.humanFacing,
    sourceSha256: profile.value.sourceSha256,
    runtimeSha256: profile.value.runtimeSha256,
    receiptSha256: profile.value.receiptSha256,
    repositoryFingerprint: profile.value.repositoryFingerprint,
    planPath: prd.path,
    planSha256: nextPrdSha256,
    specPath: spec.path,
    specSha256: spec.sha256,
  };
  if (!canonicalIso(plannedAt)) return { ok: false, code: "PO-REBIND-TIMESTAMP" };
  const nextContinuity = structuredClone(continuity);
  nextContinuity.revision += 1;
  nextContinuity.authority.prd.sha256 = nextPrdSha256;
  nextContinuity.authority.spec.sha256 = spec.sha256;
  if (!validateContinuityState(nextContinuity, state.activeFeature.id).ok) return { ok: false, code: "PO-REBIND-CONTINUITY" };
  const v4Approval = state.planApproval?.schema === "pipeline.plan-approval.v4";
  const reopened = v4Approval
    ? reopenPlanDesign({ state, expectedStateSha256: sha256CanonicalJson(state), by: "PO", at: plannedAt })
    : null;
  if (v4Approval && (!reopened?.ok || reopened.replay)) return { ok: false, code: "PO-DECISION-PRIOR-AUTHORITY" };
  const nextState = v4Approval ? structuredClone(reopened.state) : structuredClone(state);
  nextState.activeFeature.phase = "design";
  if (!v4Approval) {
    nextState.planApproval.specBoundAt = plannedAt;
    nextState.planApproval.poGateAuthority = nextAuthority;
  }
  nextState.continuity = nextContinuity;
  nextState.updatedAt = plannedAt;
  if (nextState.gateEstimate !== undefined) return { ok: false, code: "PO-REBIND-STATE" };
  const payload = {
    schema: PO_REBIND_PLAN_SCHEMA,
    root: realpathSync(resolve(dir)),
    plannedAt,
    preimage: {
      state: { sha256: sha256Bytes(existing.raw), identity: stateFile.identity, updatedAt: state.updatedAt ?? null, continuityRevision: continuity.revision },
      prd: { path: prd.path, sha256: prd.sha256, identity: prd.identity, technicalSpecSha256: marker.digest },
      spec: { path: spec.path, sha256: spec.sha256, identity: spec.identity },
      planApproval: state.planApproval,
      continuityAuthority: continuity.authority,
    },
    postimage: {
      prd: { path: prd.path, sha256: nextPrdSha256, technicalSpecSha256: spec.sha256 },
      state: { sha256: sha256Bytes(JSON.stringify(nextState, null, 2) + "\n"), updatedAt: nextState.updatedAt, continuityRevision: nextContinuity.revision, phase: "design" },
      poGateAuthority: nextAuthority,
      continuityAuthority: nextContinuity.authority,
    },
    assurance: { regularFilesOnly: true, linksRejected: true, privatePoProfile: true, windowsDacl: "required-by-po-profile" },
  };
  return { ok: true, payload, planSha256: sha256CanonicalJson(payload), nextPrdBytes, nextState };
}

export function buildPoAuthorityDecisionPlan(dir, deps, existing, plannedAt = deps.now?.() ?? new Date().toISOString()) {
  if (existing.status !== "ok" || !existing.state) return { ok: false, code: "PO-DECISION-STATE" };
  const state = existing.state;
  if (state.schema !== SCHEMA_ID || state.planApproved !== true || !state.activeFeature
    || !ACTIVE_FEATURE_PHASES.has(state.activeFeature.phase)
    || typeof state.activeFeature.planPath !== "string") return { ok: false, code: "PO-DECISION-STATE" };
  const prd = physicalRebindFile(dir, state.activeFeature.planPath);
  const stateFile = physicalRebindFile(dir, stateRelativePath(dir));
  if (prd === null) return { ok: false, code: "PO-DECISION-PRD-IDENTITY" };
  if (stateFile === null || stateFile.sha256 !== sha256Bytes(existing.raw)) return { ok: false, code: "PO-DECISION-STATE-IDENTITY" };
  const stateSha256 = sha256Bytes(existing.raw);
  const specPath = `${dirname(state.activeFeature.planPath).split(sep).join("/")}/spec.md`;
  const spec = physicalRebindFile(dir, specPath);
  if (spec === null) return { ok: false, code: "PO-DECISION-SPEC-IDENTITY" };
  let prdText;
  try { prdText = new TextDecoder("utf-8", { fatal: true }).decode(prd.bytes); }
  catch { return { ok: false, code: "PO-DECISION-PRD-MARKER" }; }
  const marker = rebindMarker(prdText);
  if (marker === null) return { ok: false, code: "PO-DECISION-PRD-MARKER" };
  const profile = (deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)))({ repoRoot: dir });
  const currentProfile = validCurrentPoProfile(profile);
  if (currentProfile === null || !validCurrentDecisionDocuments(state, prd, spec, prdText, currentProfile)) {
    return { ok: false, code: "PO-DECISION-CURRENT-AUTHORITY" };
  }
  const priorAuthority = validPriorAuthority(state, prd, spec);
  if (priorAuthority === null) {
    return { ok: false, code: "PO-DECISION-PRIOR-AUTHORITY" };
  }
  const continuity = eligibleDecisionContinuity(state, prd, spec);
  if (continuity === null) return continuityRefusal("PO-DECISION-CONTINUITY", state);
  const documentDrift = marker.digest !== spec.sha256;
  const bindingDrift = priorAuthority.planSha256 !== prd.sha256
    || priorAuthority.specSha256 !== spec.sha256
    || continuity.authority.prd.sha256 !== prd.sha256
    || continuity.authority.spec.sha256 !== spec.sha256;
  if (!documentDrift && !bindingDrift) return { ok: false, code: "PO-DECISION-NOT-DRIFTED" };
  if (!canonicalIso(plannedAt)) return { ok: false, code: "PO-DECISION-TIMESTAMP" };
  const nextPrdBytes = documentDrift
    ? replaceRebindMarker(prd.bytes, marker, spec.sha256)
    : prd.bytes;
  if (nextPrdBytes === null) return { ok: false, code: "PO-DECISION-PRD-MARKER" };
  const nextPrdSha256 = sha256Bytes(nextPrdBytes);
  const nextAuthority = {
    schema: "pipeline.po-gate-authority.v2",
    humanFacing: currentProfile.humanFacing,
    sourceSha256: currentProfile.sourceSha256,
    runtimeSha256: currentProfile.runtimeSha256,
    receiptSha256: currentProfile.receiptSha256,
    repositoryFingerprint: currentProfile.repositoryFingerprint,
    planPath: prd.path,
    planSha256: nextPrdSha256,
    specPath: spec.path,
    specSha256: spec.sha256,
  };
  const nextContinuity = structuredClone(continuity);
  nextContinuity.revision += 1;
  nextContinuity.authority.prd.sha256 = nextPrdSha256;
  nextContinuity.authority.spec.sha256 = spec.sha256;
  if (!validateContinuityState(nextContinuity, state.activeFeature.id).ok) return { ok: false, code: "PO-DECISION-CONTINUITY" };
  const v4Approval = state.planApproval?.schema === "pipeline.plan-approval.v4";
  const reopened = v4Approval
    ? reopenPlanDesign({ state, expectedStateSha256: sha256CanonicalJson(state), by: "PO", at: plannedAt })
    : null;
  if (v4Approval && (!reopened?.ok || reopened.replay)) return { ok: false, code: "PO-DECISION-PRIOR-AUTHORITY" };
  const nextState = v4Approval ? structuredClone(reopened.state) : structuredClone(state);
  nextState.activeFeature.phase = "design";
  if (!v4Approval) {
    nextState.planApproval.specBoundAt = plannedAt;
    nextState.planApproval.poGateAuthority = nextAuthority;
  }
  nextState.continuity = nextContinuity;
  nextState.updatedAt = plannedAt;
  if (nextState.gateEstimate !== undefined) return { ok: false, code: "PO-DECISION-STATE" };
  const basePayload = {
    schema: PO_DECISION_PLAN_SCHEMA,
    status: "planned",
    root: realpathSync(resolve(dir)),
    plannedAt,
    preimage: {
      state: { sha256: stateSha256, identity: stateFile.identity, updatedAt: state.updatedAt ?? null, continuityRevision: continuity.revision },
      planApproval: state.planApproval,
      continuityAuthority: continuity.authority,
      currentPoProfile: currentProfile,
      currentPrdMarker: { path: prd.path, technicalSpecSha256: marker.digest },
    },
    authoritySurfaces: {
      currentDocuments: {
        prd: { path: prd.path, sha256: prd.sha256, technicalSpecSha256: marker.digest },
        spec: { path: spec.path, sha256: spec.sha256 },
      },
      persistedPoGateAuthority: priorAuthority,
      continuityAuthority: continuity.authority,
      profileProvenance: {
        historical: {
          humanFacing: priorAuthority.humanFacing,
          sourceSha256: priorAuthority.sourceSha256,
          runtimeSha256: priorAuthority.runtimeSha256,
          receiptSha256: priorAuthority.receiptSha256,
          repositoryFingerprint: priorAuthority.repositoryFingerprint,
        },
        current: currentProfile,
      },
    },
    transition: {
      kind: "po-authority-design-review",
      fromPhase: state.activeFeature.phase,
      toPhase: "design",
      documentMutationRequired: documentDrift,
      bindingMutationRequired: bindingDrift,
    },
    candidates: [
      {
        id: "prd",
        role: "product-requirements",
        path: prd.path,
        provenance: "current-physical-worktree",
        sha256: prd.sha256,
        identity: prd.identity,
        technicalSpecSha256: marker.digest,
        referencedBinding: { planApprovalSha256: priorAuthority.planSha256, continuitySha256: continuity.authority.prd.sha256 },
        selection: { status: "unavailable", code: "PO-DECISION-REFERENCED-SPEC-BYTES-UNAVAILABLE" },
      },
      {
        id: "spec",
        role: "technical-specification",
        path: spec.path,
        provenance: "current-physical-worktree",
        sha256: spec.sha256,
        identity: spec.identity,
        referencedBinding: { planApprovalSha256: priorAuthority.specSha256, continuitySha256: continuity.authority.spec.sha256 },
        selection: { status: "available" },
      },
    ],
    assurance: { regularFilesOnly: true, linksRejected: true, privatePoProfile: true, windowsDacl: "required-by-po-profile" },
  };
  const planSha256 = sha256CanonicalJson(basePayload);
  const selectionPayload = {
    schema: PO_DECISION_SELECTION_SCHEMA,
    planSha256,
    selectedCandidate: "spec",
    preimage: {
      stateSha256,
      continuityRevision: continuity.revision,
      prdSha256: prd.sha256,
      specSha256: spec.sha256,
    },
    postimage: {
      prdSha256: nextPrdSha256,
      stateSha256: sha256Bytes(JSON.stringify(nextState, null, 2) + "\n"),
      continuityRevision: nextContinuity.revision,
      phase: "design",
      authority: nextAuthority,
    },
  };
  const selectionDigest = sha256CanonicalJson(selectionPayload);
  return {
    ok: true,
    payload: { ...basePayload, planSha256 },
    planSha256,
    selectionPayload,
    selectionDigest,
    nextPrdBytes,
    nextState,
    postimage: selectionPayload.postimage,
  };
}

/**
 * `--runner claude|codex|antigravity` is optional and, unlike planSha256/plannedAt, is
 * never part of the CAS/transaction digest tuple: it only tells this apply
 * which lifecycle the in-transaction V4 readback observes (ADR-0051 class),
 * never what the recovery writes. Absent, the caller falls back to its own
 * CLI-entry-boundary environment read (mirrors worktree-create.mjs); present,
 * an invalid value fails closed here rather than silently defaulting.
 */
export function parsePoRebindApply(argv) {
  if (argv.length !== 5 && argv.length !== 7) return null;
  if (argv[0] !== "--plan-sha256" || !SHA256_RE.test(argv[1])
    || argv[2] !== "--updated-at" || !canonicalIso(argv[3]) || argv[4] !== "--activate") return null;
  if (argv.length === 5) return { planSha256: argv[1], plannedAt: argv[3] };
  if (argv[5] !== "--runner" || !PO_REBIND_RUNNERS.has(argv[6])) return null;
  return { planSha256: argv[1], plannedAt: argv[3], runner: argv[6] };
}

// Dedicated to po-authority-acknowledge-apply (Critic finding F1, 2026-08-19):
// parsePoRebindApply() above is shared with rebind-apply/decision-apply,
// neither of which take --by; adding it there would loosen those two
// unrelated commands. --by must match exactly what po-authority-acknowledge-
// plan recorded -- enforced structurally, not by a separate comparison: `by`
// is part of the hashed plan payload (see buildPoAuthorityAcknowledgePlan),
// so a mismatched --by here makes the recomputed planSha256 disagree with
// the caller-supplied one, and the existing stale-plan refusal in
// runPoAuthorityRebindApply() catches it -- the same mechanism every other
// preimage/postimage field already relies on.
export function parsePoAcknowledgeFlags(argv, { apply }) {
  const valueFlags = apply
    ? new Set(["plan-sha256", "updated-at", "by", "runner", "root", "profile", "reason"])
    : new Set(["by", "runner", "root", "profile", "reason"]);
  const values = {};
  let activate = false;
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index];
    if (raw === "--activate" && apply) {
      if (activate) return { ok: false, error: "duplicate --activate" };
      activate = true;
      continue;
    }
    if (typeof raw !== "string" || !raw.startsWith("--")) {
      return { ok: false, error: `unexpected positional argument ${JSON.stringify(raw)}` };
    }
    const name = raw.slice(2);
    if (!valueFlags.has(name)) return { ok: false, error: `unsupported argument --${name}` };
    if (Object.prototype.hasOwnProperty.call(values, name)) return { ok: false, error: `duplicate --${name}` };
    const value = argv[index + 1];
    if (value === undefined || (typeof value === "string" && value.startsWith("--")) || isBlank(value)) {
      return { ok: false, error: `--${name} requires a non-empty value` };
    }
    values[name] = value;
    index += 1;
  }
  if (isBlank(values.by)) return { ok: false, error: "missing --by <name>" };
  const profileChange = values.profile !== undefined || values.reason !== undefined;
  if (profileChange && (!DRAFT_PLAN_PROFILES.has(values.profile) || !validProfileChangeReason(values.reason))) {
    return { ok: false, error: "--profile <epic|feature|mini> and --reason <nonblank single-line text, at most 2048 UTF-8 bytes> are an indivisible pair" };
  }
  const change = profileChange ? { profile: values.profile, reason: values.reason } : {};
  if (!apply) {
    if (!PO_REBIND_RUNNERS.has(values.runner)) {
      return { ok: false, error: "--runner requires claude, codex, or antigravity" };
    }
    return { ok: true, value: { by: values.by, runner: values.runner, ...change, ...(values.root === undefined ? {} : { root: values.root }) } };
  }
  if (!SHA256_RE.test(values["plan-sha256"] ?? "")) return { ok: false, error: "--plan-sha256 requires one lowercase sha256" };
  if (!canonicalIso(values["updated-at"])) return { ok: false, error: "--updated-at requires a canonical ISO-8601 timestamp" };
  if (!activate) return { ok: false, error: "missing --activate" };
  if (values.runner !== undefined && !PO_REBIND_RUNNERS.has(values.runner)) {
    return { ok: false, error: "--runner requires claude, codex, or antigravity" };
  }
  return {
    ok: true,
    value: {
      planSha256: values["plan-sha256"],
      plannedAt: values["updated-at"],
      by: values.by,
      ...change,
      ...(values.runner === undefined ? {} : { runner: values.runner }),
      ...(values.root === undefined ? {} : { root: values.root }),
    },
  };
}

export function parsePoDecisionSelection(argv) {
  if (argv.length !== 6 && argv.length !== 8) return null;
  if (argv[0] !== "--plan-sha256" || !SHA256_RE.test(argv[1])
    || argv[2] !== "--planned-at" || !canonicalIso(argv[3])
    || argv[4] !== "--selection" || !new Set(["prd", "spec"]).has(argv[5])) return null;
  if (argv.length === 6) return { planSha256: argv[1], plannedAt: argv[3], selection: argv[5] };
  if (argv[6] !== "--runner" || !PO_REBIND_RUNNERS.has(argv[7])) return null;
  return { planSha256: argv[1], plannedAt: argv[3], selection: argv[5], runner: argv[7] };
}

export function parsePoDecisionApply(argv) {
  if (argv.length !== 9 && argv.length !== 11) return null;
  if (argv[0] !== "--plan-sha256" || !SHA256_RE.test(argv[1])
    || argv[2] !== "--selection-digest" || !SHA256_RE.test(argv[3])
    || argv[4] !== "--planned-at" || !canonicalIso(argv[5])
    || argv[6] !== "--selection" || argv[7] !== "spec" || argv[8] !== "--activate") return null;
  if (argv.length === 9) return { planSha256: argv[1], selectionDigest: argv[3], plannedAt: argv[5], selection: argv[7] };
  if (argv[9] !== "--runner" || !PO_REBIND_RUNNERS.has(argv[10])) return null;
  return { planSha256: argv[1], selectionDigest: argv[3], plannedAt: argv[5], selection: argv[7], runner: argv[10] };
}

export function restoreRebindFile(target, bytes, mode, nonce, deps) {
  const result = writeRebindFile(target, bytes, mode, `${nonce}.rollback`, deps.replace, deps.rename, deps.sync);
  if (!result.ok) return false;
  try { return Buffer.compare(readFileSync(target), bytes) === 0; } catch { return false; }
}

function parseRebindTransaction(raw) {
  let value;
  try { value = JSON.parse(raw); } catch { return null; }
  const fileKeys = ["path", "sha256", "postSha256", "bytesBase64", "mode", "identity"];
  const identityKeys = ["dev", "ino", "mode", "size", "mtimeMs"];
  if (!exactObjectKeys(value, ["schema", "planSha256", "prd", "state"])
    || value.schema !== PO_REBIND_TXN_SCHEMA || !SHA256_RE.test(value.planSha256)
    || !exactObjectKeys(value.prd, fileKeys) || !exactObjectKeys(value.state, fileKeys)) return null;
  for (const file of [value.prd, value.state]) {
    if (typeof file.path !== "string" || !SHA256_RE.test(file.sha256) || !SHA256_RE.test(file.postSha256) || typeof file.bytesBase64 !== "string"
      || !Number.isSafeInteger(file.mode) || file.mode < 0 || file.mode > 0o777
      || !exactObjectKeys(file.identity, identityKeys)
      || identityKeys.some((key) => typeof file.identity[key] !== "string")
      || !Number.isSafeInteger(Number(file.identity.mode))
      || (Number(file.identity.mode) & 0o777) !== file.mode) return null;
    let bytes; try { bytes = Buffer.from(file.bytesBase64, "base64"); } catch { return null; }
    if (sha256Bytes(bytes) !== file.sha256 || bytes.toString("base64") !== file.bytesBase64) return null;
  }
  return value;
}

export function publishRebindTransaction(dir, transaction, nonce) {
  const target = rebindTransactionPath(dir);
  if (existsSync(target)) return { ok: false, code: "PO-REBIND-RECOVERY-PENDING" };
  const bytes = Buffer.from(JSON.stringify(transaction) + "\n", "utf8");
  const replace = (fd, content) => { ftruncateSync(fd, 0); let offset = 0; while (offset < content.length) offset += writeSync(fd, content, offset, content.length - offset, offset); fsyncSync(fd); };
  const result = writeRebindFile(target, bytes, 0o600, `${nonce}.txn`, replace, renameSync, syncDirectory);
  return result.ok ? { ok: true, path: target } : { ok: false, code: result.code };
}

export function clearRebindTransaction(dir) {
  const target = rebindTransactionPath(dir);
  try {
    if (existsSync(target)) unlinkSync(target);
    return syncDirectory(dirname(target)).ok;
  } catch { return false; }
}

export function recoverRebindTransaction(dir, planSha256, nonce, io, stateIo) {
  const target = rebindTransactionPath(dir);
  if (!existsSync(target)) return { ok: true, kind: "none" };
  const journal = physicalRebindFile(dir, `${stateRelativePath(dir)}.po-authority-rebind.v1`);
  const transaction = journal === null ? null : parseRebindTransaction(journal.bytes.toString("utf8"));
  if (transaction === null || transaction.planSha256 !== planSha256) return { ok: false, code: "PO-REBIND-RECOVERY-PENDING" };
  const prd = physicalRebindFile(dir, transaction.prd.path);
  const state = physicalRebindFile(dir, transaction.state.path);
  if (prd === null || state === null) return { ok: false, code: "PO-REBIND-RECOVERY-IDENTITY" };
  const prdPre = Buffer.from(transaction.prd.bytesBase64, "base64");
  const statePre = Buffer.from(transaction.state.bytesBase64, "base64");
  const prdAtPreimage = prd.sha256 === transaction.prd.sha256;
  const stateAtPreimage = state.sha256 === transaction.state.sha256;
  const prdAtPostimage = prd.sha256 === transaction.prd.postSha256;
  const stateAtPostimage = state.sha256 === transaction.state.postSha256;
  if ((!prdAtPreimage && !prdAtPostimage) || (!stateAtPreimage && !stateAtPostimage)) {
    return { ok: false, code: "PO-REBIND-RECOVERY-DRIFT" };
  }
  if ((prdAtPreimage && !sameJson(prd.identity, transaction.prd.identity))
    || (stateAtPreimage && !sameJson(state.identity, transaction.state.identity))) {
    return { ok: false, code: "PO-REBIND-RECOVERY-IDENTITY" };
  }
  // The prepared record is not success. Clear it durably, then let the same
  // confirmed action revalidate, republish, and perform the transition.
  if (prdAtPreimage && stateAtPreimage) {
    return clearRebindTransaction(dir)
      ? { ok: true, kind: "prepared" }
      : { ok: false, code: "PO-REBIND-RECOVERY-ROLLBACK" };
  }
  // No interrupted postimage is accepted as a committed replay. The journal
  // binds only the preimage identities: after a crash, an attacker or another
  // process can replace either pathname with a different inode containing the
  // same postimage bytes. Byte equality therefore cannot prove that the
  // writer-owned objects survived. Restore both bound preimage byte/mode
  // surfaces, retire the journal durably, and require a freshly observed plan.
  const stateBack = stateAtPreimage || restoreRebindFile(state.absolute, statePre, transaction.state.mode, nonce, stateIo);
  const prdBack = prdAtPreimage || restoreRebindFile(prd.absolute, prdPre, transaction.prd.mode, nonce, io);
  if (!stateBack || !prdBack || !clearRebindTransaction(dir)) return { ok: false, code: "PO-REBIND-RECOVERY-ROLLBACK" };
  return { ok: true, kind: "rolled-back" };
}

// ---- NVA-W4-2B: atomic PO-plan-acknowledgement without PRD mutation ----
//
// A kickoff promotion binds the PRD's bytes (continuity.authority.prd) before
// submit-plan is ever reached; guard-lifecycle-ready.mjs's
// protectedAuthorityDocumentWriteOnly() then refuses any direct edit to that
// bound file. If the PRD never carried PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER
// before it was bound (onboarding-continuity.mjs's promotionArtifacts() now
// refuses a NEW promotion in that state, but a PRD promoted before that check
// existed, or bound by any other route, has no way back), the PO plan gate's
// requireAcknowledgement precondition can never be satisfied and the feature
// is stuck. This gives that PRD the same shape of sanctioned, transactional,
// lock-and-journal-protected route the Spec-drift rebind above already has --
// deliberately built ON that machinery (physicalRebindFile, writeRebindFile,
// publishRebindTransaction/recoverRebindTransaction/clearRebindTransaction,
// PO_REBIND_LOCK_TOKEN, rebindTransactionPath, runPoAuthorityRebindApply), never
// a second copy of it. The marker itself carries no computed value (ADR-0061
// Decision 3), so unlike the Spec digest there is nothing to REPLACE -- this
// only ever INSERTS the one sanctioned literal line, once. Deliberately does
// NOT merge with approve-plan or touch activeFeature.phase/planApproval: this
// stays a narrow, additive fix for exactly the acknowledgement marker, mirroring
// the rebind/decision family's own "one concern per route" shape.
//
// CORRECTED 2026-08-19 (Critic finding F1, dispatch W4-CRITIC-2B): unlike
// rebind-apply/decision-apply, this route DOES insert the marker itself --
// it runs exactly when the marker is NOT already present (see the refusal at
// PO-ACK-ALREADY-ACKNOWLEDGED below) and writes it on the caller's behalf.
// The marker text is therefore no longer sufficient proof of PO authorship by
// itself; this route REQUIRES an explicit `--by <name>` at plan time,
// recorded in the plan payload and covered by planSha256's digest (so the
// apply step cannot silently apply a plan attributed to someone else). This
// is not a cryptographic proof -- it is the same attribution discipline
// close-feature/approve-push already use -- and an agent must still only
// call this route after the PO has actually reviewed the content and named
// themself; the attribution field exists so that instruction is recorded,
// not merely trusted.
// C68 D12 (F4 rest): `profileChangeOnInvalidation` is passed only by a profile change on a State whose recorded `planInvalidation` binds the retained
// submission and approval (c34-10's `reopenedApprovedDraft`). Only then is a draft authority (a late-binding package after `reopen-design` binds no digest)
// admitted; every other condition below still applies.
export function eligibleAcknowledgeContinuity(state, prd, spec, reopenedApprovedDraft = false, profileChangeOnInvalidation = false) {
  const continuity = state?.continuity;
  const draft = isDraftAuthority(continuity);
  if (draft && !profileChangeOnInvalidation) return null;
  const currentBinding = continuity?.authority?.prd?.sha256 === prd.sha256
    && continuity?.authority?.spec?.sha256 === spec.sha256;
  const invalidatedBinding = reopenedApprovedDraft
    && continuity?.authority?.prd?.sha256 === state.planSubmission.planSha256
    && continuity?.authority?.spec?.sha256 === state.planSubmission.specSha256;
  if (!continuity || !validateContinuityState(continuity, state.activeFeature?.id).ok
    || continuity.authority.prd.path !== prd.path || continuity.authority.spec.path !== spec.path
    || (!draft && !currentBinding && !invalidatedBinding)
    || continuity.queueHead?.dispatch !== null || continuity.blocker !== null
    || continuity.decisionTxn !== null || continuity.closeTransition != null
    || continuity.revision === Number.MAX_SAFE_INTEGER) return null;
  return continuity;
}

/**
 * Appends PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER as its own trailing line. Returns
 * null on non-UTF-8 bytes or when the marker is already present -- the caller
 * must already have refused that case, but insertion stays defensive rather
 * than ever risking a silent duplicate.
 */
export function appendAcknowledgementMarker(prdBytes) {
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(prdBytes); } catch { return null; }
  if ([...text.matchAll(PRD_ACKNOWLEDGEMENT_MARKER)].length !== 0) return null;
  const trimmed = text.replace(/\n+$/u, "");
  const separator = trimmed.length === 0 ? "" : "\n\n";
  const nextBytes = Buffer.from(`${trimmed}${separator}${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n`, "utf8");
  let confirm;
  try { confirm = new TextDecoder("utf-8", { fatal: true }).decode(nextBytes); } catch { return null; }
  return [...confirm.matchAll(PRD_ACKNOWLEDGEMENT_MARKER)].length === 1 ? nextBytes : null;
}

// Renders the failing predicate(s) from a
// pipeline.po-authority-postimage-readback.v1 evidence object for a stderr
// diagnostic. Only predicate names, sha256 digests, status codes and short
// fixed labels are emitted here -- never file contents, never absolute host
// paths (backlog/items/2026-08-28-a-fail-closed-rollback-names-no-predicate-
// so-a-consumer-cannot-fix-it.md), and never the readback's own diagnostic
// codes: PS53j (harness/scripts/pipeline-state.test.mjs, standing since
// 2026-08-01) forbids the readback payload from reaching the log. The
// diagnostic codes remain available in the structured evidence object
// (observeRebindPostimageEvidence) for machine consumers -- only this
// human-facing stderr rendering omits them.
export function describeFailedPostimagePredicates(postimageEvidence) {
  const predicates = postimageEvidence?.predicates ?? {};
  const failures = [];
  if (predicates.prdDigest && predicates.prdDigest.ok !== true) {
    failures.push(`prdDigest (expected=${predicates.prdDigest.expected ?? "unknown"} observed=${predicates.prdDigest.observed ?? "unknown"})`);
  }
  if (predicates.stateFile && predicates.stateFile.ok !== true) {
    failures.push(`stateFile (expected=regular observed=${predicates.stateFile.observed ?? "unknown"})`);
  }
  if (predicates.stateValue && predicates.stateValue.ok !== true) {
    failures.push(`stateValue (expected=ok observed=${predicates.stateValue.observed ?? "unknown"})`);
  }
  if (predicates.poAuthority && predicates.poAuthority.ok !== true) {
    failures.push(`poAuthority (expected=ready observed=${predicates.poAuthority.observed ?? "unknown"})`);
  }
  for (const readback of predicates.v4Intents ?? []) {
    if (readback?.ok !== true) {
      failures.push(`v4Intents.${readback?.intent ?? "unknown"} (expected=ready observed=${readback?.status ?? "unknown"})`);
    }
  }
  return failures.length > 0 ? failures.join("; ") : "no failing predicate identified";
}

// ---- PHX-0 slice A: the READ-ONLY half of the #22 lifecycle writer family -----------------
/**
 * `feature-package-inspect|status|plan` (P-AC-08).
 *
 * These three open no file for writing, take no lock, touch neither the state file nor
 * any manifest, and are routed BEFORE `readState()` on purpose: a read-only report must
 * not depend on -- or be refused by -- the operator's local state file.
 *
 * Every verdict below comes from the accepted topology validator/transition planner in
 * `../lib/feature-package-topology.mjs`. This layer parses arguments, refuses fail-closed
 * naming the argument at fault, and serialises what that planner returned; it re-derives
 * no package rule of its own, and `feature-package-plan` prints the planner's preview
 * object verbatim as its whole document rather than a rewrite of it.
 *
 * The transactional half (`feature-package-apply` / `feature-package-recover`) is
 * deliberately ABSENT rather than stubbed -- a stub is precisely the thing a caller
 * mistakes for a gate.
 */
export const FEATURE_PACKAGE_READ_SUBCOMMANDS = new Set([
  "feature-package-inspect",
  "feature-package-status",
  "feature-package-plan",
]);

export const FEATURE_PACKAGE_STATUS_SCHEMA = "pipeline.feature-package-status.v1";

export const FEATURE_PACKAGE_READ_FLAGS = new Map([
  ["feature-package-inspect", new Set(["root"])],
  ["feature-package-status", new Set(["root", "manifest"])],
  ["feature-package-plan", new Set(["root", "manifest", "next-state", "proposal"])],
]);

export function featurePackageReadArtifactView(artifact) {
  if (artifact === null || typeof artifact !== "object" || Array.isArray(artifact)) {
    return { class: null, path: null, sha256: null, authority: null, mutability: null, retention: null };
  }
  return {
    class: artifact.class ?? null,
    path: artifact.path ?? null,
    sha256: artifact.sha256 ?? null,
    authority: artifact.authority ?? null,
    mutability: artifact.mutability ?? null,
    retention: artifact.retention ?? null,
  };
}

export const FEATURE_PACKAGE_REBIND_MUTABLE_SCHEMA = "pipeline.feature-package-rebind-mutable.v1";

export const FEATURE_PACKAGE_REBIND_MUTABLE_FLAGS = new Set(["root", "manifest"]);

export const FEATURE_PACKAGE_RECONCILE_SCHEMA = "pipeline.feature-package-reconcile.v1";

export const FEATURE_PACKAGE_RECONCILE_APPROVAL_SCHEMA = "pipeline.feature-package-reconcile-approval.v1";

export const FEATURE_PACKAGE_RECOVER_SCHEMA = "pipeline.feature-package-recover.v1";

export const PLAN_APPROVAL_BRIEFING_KEYS = ["schema", "scope", "change", "authorizes", "excludes"];

export const PLAN_APPROVAL_BRIEFING_SCOPE_KEYS = ["featureId", "planPath", "planSha256", "specPath", "specSha256", "profile"];

export const PLAN_APPROVAL_BRIEFING_CHANGE_KEYS = ["kind", "previousApprovalSha256"];
