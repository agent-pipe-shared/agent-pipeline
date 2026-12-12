// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-plan-approval-core" (layer 2), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, writeFileSync } from "node:fs";
import { verifyAgainstTrustAnchors as verifyAcceptedTrustAnchors, readCriticalHumanProofPolicy, readHumanApprovalMode } from "./critical-human-proof-policy.mjs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { checkDesignConsistency, registerFromRequirementTraceability } from "./design-consistency-check.mjs";
import { DESIGN_REVIEW_MAX_ROUNDS, summarizeDesignReviewReceipt } from "./design-review-receipt.mjs";
import { verifyDesignApprovalRequest, validateDesignApprovalBinding } from "./design-approval-binding.mjs";
import { inspectDesignDecisionBindingsDraft } from "./design-decision-bindings.mjs";
import { canonical as canonicalDesignApproval, verifyPoApprovalProof } from "./po-approval-proof.mjs";
import { evaluateRequirementTraceability, requirementMapPath } from "./requirement-traceability.mjs";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { PRD_LANGUAGE_MARKER, TECHNICAL_SPEC_MARKER, validatePoGateProfileForRepository } from "./po-gate-authority.mjs";
import { derivePlanLifecycle, sha256CanonicalJson, validCurrentPlanApproval, validPlanSubmission } from "./plan-spec-state-v2.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { observeOnboardingBootstrapPlanApproval } from "./onboarding-continuity.mjs";
import { assessWindowsPrivatePath } from "./windows-private-state.mjs";
import { inspectWindowsOwnedAuthorityPath } from "./windows-owned-authority-backend.mjs";
import { windowsAuthorityCause } from "./windows-authority-readiness.mjs";
import { statePath } from "./pipeline-state-core.mjs";
import { checkPoGateAuthority, physicalRebindFile, readAcceptedDeliveryContract, sha256Bytes } from "./pipeline-state-accepted-contract-core.mjs";

export const SHA256_RE = /^[a-f0-9]{64}$/;

export function stateRelativePath(dir) {
  return relative(resolve(dir), statePath(dir)).split(sep).join("/");
}

/**
 * The late route is narrower than merely having `phase: implementation`: the
 * shared lifecycle projection must confirm a current, authorized approval.
 * Keeping this predicate exported lets every caller which advertises or admits
 * the route use the writer's exact authority boundary.
 */
export function isLateVerifyRecoveryLifecycle(lifecycle) {
  return lifecycle?.ok === true
    && lifecycle.status === "implementing"
    && lifecycle.code === "PLAN-LIFECYCLE-CURRENT"
    && lifecycle.approvalCurrent === true;
}

/** Default `git rev-parse HEAD` runner; injectable for tests. Never throws. */
export function defaultGitHead(dir) {
  const res = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" });
  if (!isSuccessfulSpawn(res)) {
    return { ok: false, error: res.error?.message ?? (res.stderr || `git rev-parse HEAD exited ${res.status}`).trim() };
  }
  if (!res.stdout || res.stdout.trim() === "") {
    return { ok: false, error: (res.stderr || "git rev-parse HEAD returned no output").trim() };
  }
  return { ok: true, commit: res.stdout.trim() };
}

export function defaultGitCandidate(dir) {
  const commit = defaultGitHead(dir);
  if (!commit.ok) return commit;
  const tree = spawnSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: dir, encoding: "utf8" });
  if (!isSuccessfulSpawn(tree) || !/^[0-9a-f]{40,64}$/u.test(tree.stdout?.trim() ?? "")) {
    return { ok: false, error: tree.error?.message ?? (tree.stderr || "git rev-parse HEAD^{tree} failed").trim() };
  }
  return { ok: true, commit: commit.commit, tree: tree.stdout.trim() };
}

function isPlainRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function hasExactBriefingKeys(value, keys) {
  return isPlainRecord(value)
    && Object.keys(value).length === keys.length
    && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

/**
 * NVA-R22-PLANSHOWN: closes the gap named in
 * backlog/items/2026-08-29-plan-approval-is-recorded-without-a-check-that-the-design-was-shown.md
 * -- `approve-plan` previously checked WHO approved (`--by`) and WHICH plan
 * (lifecycle-match) but never WHETHER the plan/design content was actually
 * rendered to the human first. `present-plan` is the new, separate CLI step
 * (mirroring EL-19's "present readably + wait for 'approved'") that records
 * this fact; it must run after `submit-plan` and before `approve-plan`.
 *
 * Bound to `submissionSha256` (the same digest `derivePlanLifecycle` already
 * computes from `state.planSubmission`, and the same one `approve-plan`
 * already requires to be current) rather than to raw plan/spec digests
 * directly: this ties the presentation record to the EXACT submission (plan
 * + spec + profile, as bound at submit time) that is later approved, so a
 * resubmission (new plan, new spec, or even just a new profile) invalidates
 * any prior presentation and forces a fresh `present-plan` call -- exactly
 * the "was THIS content shown" question, not "was something once shown".
 *
 * Deliberately a top-level sibling of `planApproval`/`planSubmission`
 * (mirrors `planApprovalBriefing` immediately above) rather than a field
 * inside either: `plan-spec-state-v2.mjs` owns the closed key sets of those
 * two records and stays untouched by this change.
 *
 * Deliberately a session-side ATTESTATION (an explicit "I rendered this"
 * claim by the caller, like `--by` is an explicit "I am this person" claim)
 * rather than a hash of literally-rendered bytes or a passive flag some
 * other step sets as a side effect: this CLI has no channel to observe what
 * actually appeared on a human's screen, so the strongest available
 * mechanism is the same one `--by` already relies on -- a caller-supplied,
 * non-blank, exactly-bound claim, refused unattributed exactly like every
 * other `--by`-taking mutation in this file.
 */
export const PLAN_PRESENTATION_SCHEMA = "pipeline.plan-presentation.v1";

export const PLAN_PRESENTATION_DWP_SCHEMA = "pipeline.plan-presentation.v2";

export const PLAN_PRESENTATION_DESIGN_SCHEMA = "pipeline.plan-presentation.v3";

const PLAN_PRESENTATION_DESIGN_KEYS = ["schema", "submissionSha256", "presentedBy", "presentedAt", "designApprovalBinding", "designApprovalRequestPath"];

const PLAN_PRESENTATION_KEYS = ["schema", "submissionSha256", "presentedBy", "presentedAt"];

const PLAN_PRESENTATION_DWP_KEYS = [...PLAN_PRESENTATION_KEYS, "designWorkflowPackagePath", "designWorkflowPackageSha256", "designWorkflowApprovalRequestPath"];

export const DESIGN_WORKFLOW_PACKAGE_PATH_RE = /^(?!\/)(?!.*\\)(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9._/@:-]+$/u;

export function validPlanPresentation(value) {
  const legacy = hasExactBriefingKeys(value, PLAN_PRESENTATION_KEYS) && value.schema === PLAN_PRESENTATION_SCHEMA;
  const workflow = hasExactBriefingKeys(value, PLAN_PRESENTATION_DWP_KEYS) && value.schema === PLAN_PRESENTATION_DWP_SCHEMA
    && DESIGN_WORKFLOW_PACKAGE_PATH_RE.test(value.designWorkflowPackagePath ?? "")
    && SHA256_RE.test(value.designWorkflowPackageSha256 ?? "")
    && value.designWorkflowApprovalRequestPath === `scratch/design-workflow-approval-request-${value.designWorkflowPackageSha256}.json`;
  const design = hasExactBriefingKeys(value, PLAN_PRESENTATION_DESIGN_KEYS)
    && value.schema === PLAN_PRESENTATION_DESIGN_SCHEMA
    && validateDesignApprovalBinding(value.designApprovalBinding).ok
    && value.designApprovalRequestPath === `scratch/design-approval-request-${sha256Bytes(canonicalDesignApproval(value.designApprovalBinding))}.json`;
  return (legacy || workflow || design)
    && SHA256_RE.test(value.submissionSha256)
    && typeof value.presentedBy === "string" && value.presentedBy.length > 0
    && typeof value.presentedAt === "string" && value.presentedAt.length > 0;
}

// ADR-0085: observe physical, tracked, clean sources and the explicit receipt chain.
export function readDesignApprovalInputs(dir, submission, paths) {
  try {
    if (!Array.isArray(paths) || paths.length < 1 || new Set(paths).size !== paths.length) return { ok: false, code: "DCC-REVIEW-RECEIPT-MISSING" };
    // L3: every receipt of the chain is passed (initial first); above the structural bound the chain check names DCC-REVIEW-ROUND-EXCEEDED.
    if (paths.length > DESIGN_REVIEW_MAX_ROUNDS) return { ok: false, code: "DCC-REVIEW-ROUND-EXCEEDED" };
    const receipts = paths.map(path => ({ path, bytes: physicalRebindFile(dir, path)?.bytes }));
    const summaries = receipts.map(entry => summarizeDesignReviewReceipt(entry));
    const refused = summaries.find(entry => !entry.ok);
    if (refused) return refused;
    const latest = summaries.at(-1).summary;
    // Folder rebind: when the submission's feature directory differs from the latest receipt's, a path under the old directory is
    // observed at the same relative position under the new one if it exists there; otherwise the receipt's own path is kept.
    const fromDir = dirname(latest.sources.prd.path).replaceAll("\\", "/"), toDir = dirname(submission.planPath).replaceAll("\\", "/");
    const moved = path => {
      if (fromDir === toDir || !path.startsWith(`${fromDir}/`)) return path;
      const candidate = `${toDir}/${path.slice(fromDir.length + 1)}`;
      return physicalRebindFile(dir, candidate) !== null ? candidate : path;
    };
    const companions = latest.sources.companions.map(entry => moved(entry.path));
    const bound = [...new Set([submission.planPath, submission.specPath, ...companions, ...paths, ...summaries.map(entry => moved(entry.summary.report.path))])];
    const git = (...args) => { const out = spawnSync("git", args, { cwd: dir, encoding: "utf8" }); if (out.status !== 0 && out.status !== 1) throw Error("git observation unavailable"); return out; };
    const pathStates = bound.map(path => {
      const file = physicalRebindFile(dir, path);
      const tracked = git("ls-files", "--error-unmatch", "--", path).status === 0;
      return { path, tracked, modified: tracked && git("status", "--porcelain", "--", path).stdout.length > 0,
        ignored: !tracked && git("check-ignore", "--quiet", "--", path).status === 0,
        regular: file !== null, sha256: file?.sha256 ?? null };
    });
    const prd = physicalRebindFile(dir, submission.planPath), spec = physicalRebindFile(dir, submission.specPath);
    if (!prd || !spec) return { ok: false, code: "DCC-PATH-UNSAFE" };
    const candidate = designWorkflowGitCandidate(dir);
    // One ls-tree for the whole HEAD tree instead of one spawn per path (Windows: minutes).
    const tree = spawnSync("git", ["ls-tree", "-r", "--full-tree", "HEAD"], { cwd: dir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    if (tree.status !== 0) throw Error("git observation unavailable");
    const inventory = new Map(tree.stdout.split("\n").filter(Boolean).map(line => { const tab = line.indexOf("\t"); return [line.slice(tab + 1), { readable: line.startsWith("100") }]; }));
    let traceabilityResult;
    try { traceabilityResult = evaluateRequirementTraceability({ specPath: submission.specPath, candidate, candidateFiles: inventory,
      readCandidateFile: path => { const out = spawnSync("git", ["show", `HEAD:${path}`], { cwd: dir }); if (out.status !== 0) throw Error("candidate read unavailable"); return out.stdout; } }); }
    catch (error) { traceabilityResult = error; }
    const tracePath = `${dirname(submission.specPath).replaceAll("\\", "/")}/traceability.md`;
    const trace = physicalRebindFile(dir, tracePath);
    const checked = checkDesignConsistency({ submission: { featureId: submission.featureId, planPath: submission.planPath, planSha256: submission.planSha256, specPath: submission.specPath, specSha256: submission.specSha256 }, prdBytes: prd.bytes, specBytes: spec.bytes, companions,
      traceability: trace ? { path: tracePath, bytes: trace.bytes } : null,
      register: registerFromRequirementTraceability(traceabilityResult, requirementMapPath(submission.specPath)),
      pathStates, reviewReceipts: summaries.map(entry => entry.summary) });
    if (!checked.ok) {
      // The entry gate still runs the checks that need the source set, so one dirty file does not hide a second fault.
      const digestOf = new Map(pathStates.map(entry => [entry.path, entry.sha256]));
      const draftSources = [submission.planPath, submission.specPath, ...companions].every(path => typeof digestOf.get(path) === "string")
        ? { prd: { path: submission.planPath, sha256: digestOf.get(submission.planPath) }, spec: { path: submission.specPath, sha256: digestOf.get(submission.specPath) },
          companions: [...new Set(companions)].sort().map(path => ({ path, sha256: digestOf.get(path) })) } : null;
      return { ok: false, code: checked.inconsistencies[0].code, inconsistencies: checked.inconsistencies, draftSources };
    }
    return { ok: true, receipts, currentSources: checked.sources };
  } catch { return { ok: false, code: "DCC-INPUT" }; }
}

export function observeDesignApprovalRequest({ dir, presentation, submission, deps = {}, signature = false }) {
  const requestPath = presentation?.designApprovalRequestPath;
  const request = readPhysicalScratchJson(dir, requestPath);
  if (!request || !validPlanPresentation(presentation) || presentation.schema !== PLAN_PRESENTATION_DESIGN_SCHEMA) return { ok: false, code: "DAB-REQUEST-UNAVAILABLE" };
  const inputs = readDesignApprovalInputs(dir, submission, request.binding?.reviewReceipts?.map(entry => entry.path));
  if (!inputs.ok) return inputs;
  const decisionDraft = inspectDesignDecisionBindingsDraft({rootDir:dir,sources:inputs.currentSources});
  if (!decisionDraft.ok) return {ok:false,code:decisionDraft.code};
  // The seal plan digest of a draft package travels inside the binding the PO signs; a package without one verifies exactly as before.
  const presentedSealPlan = presentation.designApprovalBinding?.sealPlanSha256;
  const checked = verifyDesignApprovalRequest({ request, featureId: submission.featureId, receipts: inputs.receipts, currentSources: inputs.currentSources,
    ...(presentedSealPlan === undefined ? {} : { sealPlanSha256: presentedSealPlan }),
    // C67 TF2W: the acknowledgement the presentation bound travels inside the binding the PO signs; a binding without one verifies as before.
    ...(presentation.designApprovalBinding?.criticFallbackAck === undefined ? {} : { criticFallbackAck: presentation.designApprovalBinding.criticFallbackAck }) });
  if (!checked.ok) return checked;
  if (canonicalDesignApproval(request.binding) !== canonicalDesignApproval(presentation.designApprovalBinding)
    || canonicalDesignApproval(checked.candidate) !== canonicalDesignApproval(designWorkflowGitCandidate(dir, deps))) return { ok: false, code: "DAB-CANDIDATE-DRIFT" };
  if (!signature) return { ...checked, request, decisionBindingsRequired:decisionDraft.required, decisionBindingsDisclosure:decisionDraft.disclosure ?? null };
  const proof = readPhysicalScratchJson(dir, requestPath.replace("request-", "proof-"));
  const policy = (deps.readCriticalHumanProofPolicy ?? readCriticalHumanProofPolicy)(dir);
  if (!policy?.ok) return { ok: false, code: policy?.code ?? "DAB-TRUST-POLICY" };
  const anchors = policy.trustAnchors ?? (policy.trustAnchor ? [policy.trustAnchor] : []);
  const verified = Array.isArray(policy.trustAnchors)
    ? verifyAcceptedTrustAnchors({ intent: request.approvalIntent, anchors: policy.trustAnchors, proof })
    : anchors.map(trustPolicy => verifyPoApprovalProof({ intent: request.approvalIntent, trustPolicy, proof })).find(value => value.verified);
  if (!verified?.verified) return { ok: false, code: "DAB-APPROVAL-PROOF-INVALID" };
  return { ...checked, request, proof, proofSha256: verified.proofSha256, signer: { keyReference: proof.keyReference }, decisionBindingsRequired:decisionDraft.required, decisionBindingsDisclosure:decisionDraft.disclosure ?? null };
}

export function designWorkflowGitCandidate(dir, deps = {}) {
  const candidate = (deps.gitCandidate ?? defaultGitCandidate)(dir);
  return candidate?.ok === true ? { commit: candidate.commit, tree: candidate.tree } : null;
}

export const MINI_PLAN_APPROVAL_REQUEST_SCHEMA = "pipeline.mini-plan-approval-request.v1";

export function buildMiniPlanApprovalRequest({ dir, submission }) {
  if (!validPlanSubmission(submission) || submission.profile !== "mini") return { ok: false, code: "MINI-PLAN-SUBMISSION-INVALID" };
  let root;
  try { root = realpathSync(resolve(dir)); } catch { return { ok: false, code: "MINI-PLAN-ROOT-UNAVAILABLE" }; }
  const submissionSha256 = sha256CanonicalJson(submission);
  const action = {
    kind: "mini-plan-approval",
    decision: "approve-mini-plan",
    root,
    featureId: submission.featureId,
    submissionSha256,
    prd: { path: submission.planPath, sha256: submission.planSha256 },
    spec: { path: submission.specPath, sha256: submission.specSha256 },
  };
  const intentSha256 = sha256Bytes(Buffer.from(canonicalDesignApproval(action), "utf8"));
  const requestPath = `scratch/mini-plan-approval-request-${intentSha256}.json`;
  const proofPath = `scratch/mini-plan-approval-proof-${intentSha256}.json`;
  return {
    ok: true,
    request: { schema: MINI_PLAN_APPROVAL_REQUEST_SCHEMA, intentSha256, action },
    intentSha256,
    requestPath,
    proofPath,
  };
}

export function writeMiniPlanApprovalRequest(dir, built) {
  if (!built?.ok) return { ok: false, code: built?.code ?? "MINI-PLAN-REQUEST-INVALID" };
  try {
    const root = realpathSync(resolve(dir));
    const scratch = join(root, "scratch");
    if (!existsSync(scratch)) mkdirSync(scratch, { recursive: true });
    const scratchStat = lstatSync(scratch);
    if (!scratchStat.isDirectory() || scratchStat.isSymbolicLink() || realpathSync(scratch) !== scratch) {
      return { ok: false, code: "MINI-PLAN-SCRATCH-UNSAFE" };
    }
    const target = resolve(root, built.requestPath);
    if (dirname(target) !== scratch) return { ok: false, code: "MINI-PLAN-SCRATCH-UNSAFE" };
    if (existsSync(target)) {
      const existing = lstatSync(target);
      if (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1) return { ok: false, code: "MINI-PLAN-REQUEST-UNSAFE" };
    }
    writeFileSync(target, `${JSON.stringify(built.request, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    return { ok: true, path: built.requestPath, intentSha256: built.intentSha256, proofPath: built.proofPath };
  } catch (error) {
    return { ok: false, code: "MINI-PLAN-REQUEST-WRITE-FAILED", message: error.message };
  }
}

export function observeMiniPlanApproval({ dir, submission, authority = null, requestPath = null, deps = {}, signature = true }) {
  const built = buildMiniPlanApprovalRequest({ dir, submission });
  if (!built.ok) return { status: "unavailable", code: built.code };
  if (authority !== null && (authority.planPath !== submission.planPath || authority.planSha256 !== submission.planSha256
    || authority.specPath !== submission.specPath || authority.specSha256 !== submission.specSha256)) {
    return { status: "authority-drift", requestPath: built.requestPath, proofPath: built.proofPath, intentSha256: built.intentSha256 };
  }
  if (requestPath !== null && requestPath !== built.requestPath) {
    return { status: "request-mismatch", requestPath: built.requestPath, proofPath: built.proofPath, intentSha256: built.intentSha256 };
  }
  const request = readPhysicalScratchJson(dir, built.requestPath);
  if (request === null) return { status: "request-missing", requestPath: built.requestPath, proofPath: built.proofPath, intentSha256: built.intentSha256 };
  if (canonicalDesignApproval(request) !== canonicalDesignApproval(built.request)) {
    return { status: "request-invalid", requestPath: built.requestPath, proofPath: built.proofPath, intentSha256: built.intentSha256 };
  }
  if (!signature) return { status: "request-ready", requestPath: built.requestPath, proofPath: built.proofPath, intentSha256: built.intentSha256 };
  const proof = readPhysicalScratchJson(dir, built.proofPath);
  if (proof === null) return { status: "proof-missing", requestPath: built.requestPath, proofPath: built.proofPath, intentSha256: built.intentSha256 };
  const policy = (deps.readCriticalHumanProofPolicy ?? readCriticalHumanProofPolicy)(dir);
  if (!policy?.ok) return { status: "proof-invalid", requestPath: built.requestPath, proofPath: built.proofPath, intentSha256: built.intentSha256 };
  const anchors = policy.trustAnchors ?? (policy.trustAnchor === null ? [] : [policy.trustAnchor]);
  const verified = (deps.verifyAgainstTrustAnchors ?? verifyAcceptedTrustAnchors)({ intent: { sha256: built.intentSha256 }, anchors, proof });
  if (!verified?.verified) return { status: "proof-invalid", requestPath: built.requestPath, proofPath: built.proofPath, intentSha256: built.intentSha256 };
  return {
    status: "verified",
    requestPath: built.requestPath,
    proofPath: built.proofPath,
    intentSha256: built.intentSha256,
    proofSha256: verified.proofSha256,
    signer: verified.signer,
    proof: { ...proof },
  };
}

export function buildMiniPlanApprovalRecord({ mini, by, approvedAt }) {
  return {
    schema: "pipeline.mini-plan-approval.v1",
    mode: "signature",
    approvedBy: by,
    approvedAt,
    requestPath: mini.requestPath,
    intentSha256: mini.intentSha256,
    proofSha256: mini.proofSha256,
    proof: mini.proof,
  };
}

const MINI_DDB_BLOCK_LINE_RE = /^```pipeline-design-decision-bindings\r?$/mu;
const MINI_ADR_DRAFT_REF_RE = /^(?:\.\/)?docs\/adr\/draft-([a-z0-9][a-z0-9-]{0,63})\.md$/u;

export function miniSubmitPlanAdrBindingRefusal({ dir, planPath, specPath, design = null, readFile = readFileSync } = {}) {
  const offenders = new Set();
  const safeRead = (rel) => { try { return String(readFile(join(dir, rel), "utf8")); } catch { return ""; } };
  const dirs = [...new Set([planPath, specPath].filter((p) => typeof p === "string" && p.trim() !== "")
    .map((p) => dirname(p.replace(/\\/gu, "/"))))];
  for (const rel of [planPath, specPath]) {
    if (typeof rel === "string" && rel !== "" && MINI_DDB_BLOCK_LINE_RE.test(safeRead(rel))) offenders.add(`${rel} (pipeline-design-decision-bindings block)`);
  }
  for (const featureDir of dirs) {
    if (!featureDir || featureDir === ".") continue;
    let names = [];
    try { names = readdirSync(join(dir, featureDir)); } catch { names = []; }
    for (const name of names) {
      const rel = `${featureDir}/${name}`;
      if (name === "prospective-architecture.json" || /^prospective-chat-selection-.+\.json$/u.test(name)) offenders.add(rel);
      else if (name.endsWith(".md") && rel !== planPath && rel !== specPath && MINI_DDB_BLOCK_LINE_RE.test(safeRead(rel))) offenders.add(`${rel} (pipeline-design-decision-bindings block)`);
    }
  }
  const draftCitations = [];
  for (const mod of Array.isArray(design?.modules) ? design.modules : []) {
    for (const ref of Array.isArray(mod?.adrReferences) ? mod.adrReferences : []) {
      if (typeof ref === "string" && MINI_ADR_DRAFT_REF_RE.test(ref.trim())) draftCitations.push(`${mod.id}: ${ref.trim()}`);
    }
  }
  if (offenders.size === 0 && draftCitations.length === 0) return null;
  const details = [...[...offenders].sort(), ...(draftCitations.length > 0 ? [`draft adrReferences (${draftCitations.join(", ")})`] : [])].join("; ");
  return `submit-plan blocked by MINI-ADR-BINDING-FORBIDDEN (${details}); the mini profile creates no feature/epic designApprovalBinding, so a pipeline-design-decision-bindings block or prospective ADR binding would fail materialize-architecture after PO signature with DDB-CURRENT-APPROVAL-REQUIRED. Remove the pipeline-design-decision-bindings block and prospective-*.json files, discard any unused docs/adr/draft-*.md via create-adr.mjs --discard, set adrReferences: [] in the PRD, commit, and re-run submit-plan --profile mini — or submit under --profile feature if formal ADR materialization is wanted. No submission or signature request was recorded.`;
}

export function reopenDesignManifestHint(dir, featureId) {
  if (typeof dir !== "string" || typeof featureId !== "string" || !featureId || /[/\\]|\.\./u.test(featureId)) return null;
  const manifestPath = `specs/${featureId}/lifecycle.json`;
  if (!existsSync(join(dir, manifestPath))) return null;
  return `Next (agent): if you edit the PRD or Spec, run \`pipeline-state.mjs feature-package-rebind-mutable --manifest ${manifestPath}\` before \`submit-plan\`.`;
}

export function readPhysicalScratchJson(dir, relativePath) {
  if (typeof relativePath !== "string" || !/^scratch\/[A-Za-z0-9._-]+\.json$/u.test(relativePath)) return null;
  const root = realpathSync(resolve(dir));
  const scratch = join(root, "scratch");
  const target = resolve(root, relativePath);
  try {
    const directory = lstatSync(scratch);
    const file = lstatSync(target);
    if (!directory.isDirectory() || directory.isSymbolicLink() || realpathSync(scratch) !== scratch
      || !file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || file.size > 1024 * 1024
      || dirname(realpathSync(target)) !== scratch || realpathSync(target) !== target) return null;
    return parseStrictJson(readFileSync(target));
  } catch { return null; }
}

// P16: factual source approval observation for the narrow normal calibration
// commit route. No caller observations, injected proof readers or native grant.
export function calibrationApprovalFile(root, path, {privateState = false} = {}) {
  if (typeof path !== "string" || !path || path.length > 240 || isAbsolute(path)
    || path.includes("\\") || path.includes("\0") || path.split("/").some(part => !part || part === "." || part === "..")) throw Error("CVCT-PATH");
  let target = root;
  for (const part of path.split("/")) {
    target = join(target, part);
    const info = lstatSync(target);
    if (info.isSymbolicLink() || realpathSync(target) !== target) throw Error("CVCT-PATH");
  }
  const before = lstatSync(target);
  if (!before.isFile() || before.nlink !== 1 || before.size < 1 || before.size > 1048576
    || (typeof process.getuid === "function" && before.uid !== process.getuid())
    || (privateState && process.platform !== "win32" && (before.mode & 0o077) !== 0)) throw Error("CVCT-FILE");
  if (privateState && process.platform === "win32" && assessWindowsPrivatePath(target).status !== "secure") {
    const error = Error("CVCT-FILE");
    try { inspectWindowsOwnedAuthorityPath({ path: target, directory: false }); }
    catch (nativeError) { error.windowsAuthorityCause = windowsAuthorityCause(nativeError); }
    throw error;
  }
  const same = info => info.isFile() && info.dev === before.dev && info.ino === before.ino
    && info.mode === before.mode && info.nlink === 1 && info.size === before.size;
  const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  let bytes;
  try {
    if (!same(fstatSync(fd))) throw Error("CVCT-CAS");
    const first = Buffer.alloc(before.size + 1), second = Buffer.alloc(before.size + 1);
    const one = readSync(fd, first, 0, first.length, 0), two = readSync(fd, second, 0, second.length, 0);
    if (one !== before.size || two !== before.size || !first.equals(second) || !same(fstatSync(fd)) || !same(lstatSync(target))) throw Error("CVCT-CAS");
    bytes = first.subarray(0, one);
  } finally { closeSync(fd); }
  return {bytes,ref:Object.freeze({path,sha256:sha256Bytes(bytes),size:bytes.length})};
}

export function observeCurrentPlanApprovalForCalibration({rootDir, phaseEntry = false} = {}) {
  const unavailable = (code, windowsAuthorityCause = null, detail = null) => Object.freeze({status:"unavailable",code,reason:"Current original approval evidence or its physical source binding is unavailable.",
    ...(windowsAuthorityCause ? {windowsAuthorityCause} : {}), ...(typeof detail === "string" && detail !== "" ? {detail} : {})});
  try {
    const root = resolve(rootDir);
    if (realpathSync(root) !== root || !lstatSync(root).isDirectory()) return unavailable("CVCT-ROOT");
    const repository = discoverRepository(root, {timeout:5000});
    if (!repository?.primaryRoot || !repository?.commonDir) return unavailable("CVCT-ROOT");
    const selected = stateRelativePath(root);
    const physical = calibrationApprovalFile(root, selected, {privateState:true});
    const state = JSON.parse(physical.bytes.toString("utf8"));
    const lifecycle = derivePlanLifecycle(state);
    const eligibleLifecycle = phaseEntry === true
      ? lifecycle.ok && lifecycle.status === "approved" && state.activeFeature?.phase === "design"
      : isLateVerifyRecoveryLifecycle(lifecycle);
    if (!eligibleLifecycle || !validCurrentPlanApproval(state.planApproval)
      || !validPlanSubmission(state.planSubmission)) return unavailable("CVCT-APPROVAL-UNAVAILABLE");
    const authority = checkPoGateAuthority({repoRoot:root});
    if (!authority?.ok || authority.divergences?.length !== 0
      || !authority.prdCardinality?.head?.ok || !authority.prdCardinality?.worktree?.ok
      || canonicalDesignApproval(authority.value) !== canonicalDesignApproval(state.planApproval.poGateAuthority)) return unavailable("CVCT-AUTHORITY-STALE");
    const candidate = defaultGitCandidate(root);
    if (!candidate.ok || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(candidate.commit)
      || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(candidate.tree)) return unavailable("CVCT-HEAD-UNAVAILABLE");
    const profile = validatePoGateProfileForRepository({repoRoot:root});
    if (!profile?.ok || sha256CanonicalJson(profile.value) !== state.planSubmission.profileSha256) return unavailable("CVCT-PROFILE-STALE");
    const mode = readHumanApprovalMode(root);
    if (!mode || !["signature","chat"].includes(mode.mode)) return unavailable("CVCT-MODE-UNAVAILABLE");
    const refs = [physical.ref];
    // C75 AI: a signed ADR draft that materialize-architecture moved to docs/adr/materialized is retained (and re-read by the CAS below) at its moved path; only an ABSENT draft path falls back, the signed digest is checked by the readers above.
    const sourcePath = path => path.startsWith("docs/adr/draft-") && !existsSync(join(root,path)) ? path.replace(/^docs\/adr\/draft-/u,"docs/adr/materialized/draft-") : path;
    const retain = path => { const read = calibrationApprovalFile(root,sourcePath(path)); refs.push(read.ref); return read; };
    retain(state.planSubmission.planPath); retain(state.planSubmission.specPath);
    if (existsSync(join(root,"pipeline.user.yaml"))) retain("pipeline.user.yaml");
    let approvalBasis;
    if (state.planApproval.schema === "pipeline.plan-approval.v9") {
      const observed = readAcceptedDeliveryContract({dir:root,envelopePath:state.planApproval.acceptedContract.path});
      if (!observed.ok || observed.authorityBasis !== (mode.mode === "signature" ? "signature" : "chat-attributed-unattested")) return unavailable(observed.code ?? "CVCT-APPROVAL-UNAVAILABLE", null, observed.detail);
      retain(state.planApproval.acceptedContract.path);
      const envelope = JSON.parse(calibrationApprovalFile(root,state.planApproval.acceptedContract.path).bytes.toString("utf8"));
      retain(envelope.policyBinding.path);
      for (const entry of envelope.request.binding.reviewReceipts) retain(entry.path);
      for (const entry of envelope.request.binding.sources.companions) retain(entry.path);
      approvalBasis = observed.authorityBasis;
    } else if (["epic","feature"].includes(state.planSubmission.profile)) {
      const observed = observeDesignApprovalRequest({dir:root,presentation:state.planPresentation,submission:state.planSubmission,signature:mode.mode === "signature"});
      if (!observed.ok) return unavailable(/^(?:CVCT|DAB)-[A-Z0-9-]+$/u.test(observed.code ?? "") ? observed.code : "CVCT-DESIGN-REQUEST-UNAVAILABLE"); const stored = state.planApproval.designApproval;
      if (!observed.ok || !stored || stored.mode !== mode.mode
        || stored.bindingSha256 !== observed.bindingSha256 || stored.intentSha256 !== observed.intentSha256
        || canonicalDesignApproval(state.planApproval.designApprovalBinding) !== canonicalDesignApproval(observed.request.binding)
        || (mode.mode === "signature" && (stored.proofSha256 !== observed.proofSha256
          || canonicalDesignApproval(stored.proof) !== canonicalDesignApproval(observed.proof)
          || stored.approvedBy !== `verified:${observed.signer.keyReference}`))
        || (mode.mode === "chat" && (mode.scope !== "global" || mode.source !== "pipeline.user.yaml"
          || stored.proof !== null || stored.proofSha256 !== null))) return unavailable("CVCT-DESIGN-APPROVAL-MISMATCH");
      retain(state.planPresentation.designApprovalRequestPath);
      if (mode.mode === "signature") retain(state.planPresentation.designApprovalRequestPath.replace("request-","proof-"));
      for (const entry of observed.request.binding.reviewReceipts) retain(entry.path);
      for (const entry of observed.request.binding.sources.companions) retain(entry.path);
      retain(mode.mode === "chat" ? "pipeline.user.yaml" : "project/critical-human-proof.json");
      approvalBasis = mode.mode === "signature" ? "signature" : "chat-attributed-unattested";
    } else if (state.planSubmission.profile === "mini") {
      const observed = observeOnboardingBootstrapPlanApproval({rootDir:root,authority:{planPath:authority.value.planPath,specPath:authority.value.specPath}});
      const miniSigned = mode.mode === "signature" && observed.status !== "verified"
        ? observeMiniPlanApproval({dir:root,submission:state.planSubmission,authority:authority.value,signature:true})
        : null;
      if (miniSigned?.status === "verified" && state.planApproval.approvedBy === `verified:${miniSigned.signer?.keyReference}`) {
        retain(miniSigned.requestPath);
        retain(miniSigned.proofPath);
        retain("project/critical-human-proof.json");
        approvalBasis = "signature";
      } else if (state.planApproval.schema !== "pipeline.plan-approval.v9" && typeof state.planApproval.approvedBy === "string" && state.planApproval.approvedBy.trim() !== ""
        && canonicalDesignApproval(state.planApprovalAttribution) === canonicalDesignApproval({ mode: "chat-attributed-unattested", kind: "plan", by: state.planApproval.approvedBy })) {
        // C68 D8 F4 & C80/C81-6 PO M3-A decision: the mini chat route (chat mode or chat start in signature mode, with or without a chat bootstrap receipt).
        if (observed.status === "chat" && typeof observed.receiptPath === "string") retain(observed.receiptPath);
        if (existsSync(join(root,"pipeline.user.yaml"))) retain("pipeline.user.yaml");
        approvalBasis = "chat-attributed-unattested";
      } else {
        if ((mode.mode === "signature" && (observed.status !== "verified" || state.planApproval.approvedBy !== `verified:${observed.signer?.keyReference}`))
          || (mode.mode === "chat" && (mode.scope !== "global" || mode.source !== "pipeline.user.yaml" || observed.status !== "chat"))) return unavailable("CVCT-ORIGINAL-APPROVAL-UNAVAILABLE");
        retain(observed.receiptPath);
        if (mode.mode === "signature") { retain(observed.proofPath); retain("project/critical-human-proof.json"); }
        else retain("pipeline.user.yaml");
        approvalBasis = mode.mode === "signature" ? "signature" : "chat-attributed-unattested";
      }
    } else return unavailable("CVCT-ORIGINAL-APPROVAL-UNAVAILABLE");
    const after = calibrationApprovalFile(root,selected,{privateState:true});
    const finalCandidate = defaultGitCandidate(root);
    if (after.ref.sha256 !== physical.ref.sha256 || !finalCandidate.ok
      || finalCandidate.commit !== candidate.commit || finalCandidate.tree !== candidate.tree) return unavailable("CVCT-APPROVAL-CAS");
    for (const ref of refs) {
      const current = calibrationApprovalFile(root,ref.path,{privateState:ref.path === selected});
      if (current.ref.sha256 !== ref.sha256 || current.ref.size !== ref.size) return unavailable("CVCT-APPROVAL-CAS");
    }
    return Object.freeze({status:"eligible",rootDir:root,statePath:selected,stateSha256:physical.ref.sha256,
      stateRevision:Number.isSafeInteger(state.continuity?.revision) ? state.continuity.revision : null,
      candidate:Object.freeze({commit:candidate.commit,tree:candidate.tree}),
      submissionSha256:sha256CanonicalJson(state.planSubmission),approvalSha256:sha256CanonicalJson(state.planApproval),
      authoritySha256:sha256CanonicalJson(authority.value),approvalBasis,
      sourceRefs:Object.freeze([...new Map(refs.map(ref=>[ref.path,ref])).values()].sort((a,b)=>a.path.localeCompare(b.path)))});
  } catch (error) { return unavailable(/^CVCT-[A-Z0-9-]+$/u.test(error?.message ?? "") ? error.message : error?.code === "ENOENT" ? "CVCT-SOURCE-MISSING" : "CVCT-APPROVAL-UNAVAILABLE", error?.windowsAuthorityCause); } // AC-140: keep the typed source failure
}

/** Parses mini-only `--enter-implementation` and `--verify-command <cmd>` flags from approve-plan argv. */
export function parseApprovePlanEnterFlags(approvalArgv) {
  let enterImplementation = false;
  let verifyCommand = null;
  const restArgv = [];
  for (let i = 0; i < approvalArgv.length; i += 1) {
    const tok = approvalArgv[i];
    if (tok === "--enter-implementation") {
      if (enterImplementation) return { ok: false, code: "APPROVE-PLAN-DUPLICATE-FLAG", message: "--enter-implementation may only be passed once." };
      enterImplementation = true;
    } else if (tok === "--verify-command") {
      const val = approvalArgv[i + 1];
      if (verifyCommand !== null || typeof val !== "string" || val.trim() === "" || val.startsWith("--")) {
        return { ok: false, code: "APPROVE-PLAN-INVALID-VERIFY-FLAG", message: "--verify-command requires one non-empty command value." };
      }
      verifyCommand = val;
      i += 1;
    } else {
      restArgv.push(tok);
    }
  }
  return { ok: true, enterImplementation, verifyCommand, restArgv };
}

/** Validates mini-only `--enter-implementation` / `--verify-command` preconditions before any State write. */
export function validateApprovePlanEnterPolicy(enterParsed, profile) {
  if (!enterParsed?.ok) return enterParsed?.message ?? "invalid enter-implementation flags";
  if ((enterParsed.enterImplementation || enterParsed.verifyCommand !== null) && profile !== "mini") {
    return "APPROVE-PLAN-ENTER-MINI-ONLY: --enter-implementation and --verify-command are only admitted for mini profile.";
  }
  if (enterParsed.verifyCommand !== null && !enterParsed.enterImplementation) {
    return "APPROVE-PLAN-VERIFY-REQUIRES-ENTER: --verify-command requires --enter-implementation.";
  }
  return null;
}

/** C72 W2-P C5 / C101-A: rewrites (or inserts when allowInsert=true) the one technical-spec-sha256 marker of a draft PRD to match spec.md. */
export function sealSpecDigestIntoPrd(dir, planPath, { allowInsert = false } = {}) {
  try {
    const root = realpathSync(dir), prdFile = join(root, planPath), specFile = join(dirname(prdFile), "spec.md");
    for (const file of [prdFile, specFile]) if (!lstatSync(file).isFile() || realpathSync(file) !== file) return { ok: false };
    const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(prdFile));
    const markers = [...text.matchAll(TECHNICAL_SPEC_MARKER)];
    const specSha256 = sha256Bytes(readFileSync(specFile));
    if (markers.length === 1) {
      if (markers[0][1] === specSha256) return { ok: false };
      const [marker] = markers;
      writeFileSync(prdFile, `${text.slice(0, marker.index)}<!-- technical-spec-sha256: ${specSha256} -->${text.slice(marker.index + marker[0].length)}`);
      return { ok: true, path: planPath, specSha256 };
    }
    if (allowInsert === true && markers.length === 0) {
      const eol = text.includes("\r\n") ? "\r\n" : "\n";
      writeFileSync(prdFile, `${text}${eol}<!-- technical-spec-sha256: ${specSha256} -->${eol}`);
      return { ok: true, path: planPath, specSha256, inserted: true };
    }
    return { ok: false };
  } catch { return { ok: false }; }
}

const SAFE_BCP47_TAG = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/u;

/** C101-G: prepends missing `<!-- po-language: <expected> -->` to an unapproved draft PRD ONLY when 0 markers exist. */
export function sealLanguageMarkerIntoPrd(dir, planPath, expectedLanguage) {
  try {
    if (typeof expectedLanguage !== "string" || !SAFE_BCP47_TAG.test(expectedLanguage)) return { ok: false };
    if (typeof planPath !== "string" || planPath === "" || isAbsolute(planPath)) return { ok: false };
    const root = realpathSync(dir), prdFile = resolve(root, planPath);
    const rel = relative(root, prdFile);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return { ok: false };
    const info = lstatSync(prdFile);
    if (!info.isFile() || info.isSymbolicLink() || realpathSync(prdFile) !== prdFile) return { ok: false };
    const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(prdFile));
    const markers = [...text.matchAll(PRD_LANGUAGE_MARKER)];
    if (markers.length !== 0) return { ok: false };
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    writeFileSync(prdFile, `<!-- po-language: ${expectedLanguage} -->${eol}${text}`);
    return { ok: true, path: planPath, language: expectedLanguage };
  } catch { return { ok: false }; }
}
