// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-1" (layer 0), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, existsSync, fchmodSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { DESIGN_REVIEW_RECEIPT_MAX_BYTES, assessSubmissionDesignReview } from "../lib/design-review-receipt.mjs";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { fileURLToPath } from "node:url";
import { canonicalJson as canonicalPhxJson, sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { planFeaturePackageBootstrap, planFeaturePackageTransition, validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "../lib/windows-private-state.mjs";
import { repairOwnedWindowsPrivateDirectory } from "../lib/hardened-private-directory.mjs";
import { SCHEMA_ID, statePath } from "../lib/pipeline-state-core.mjs";
import { physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { SHA256_RE, defaultGitCandidate } from "../lib/pipeline-state-plan-approval-core.mjs";
import { acquireContinuityLock, syncDirectory } from "../lib/pipeline-state-authority-lock-core.mjs";

/** C30J-J1: the one list of the two phases an active feature can be in. */
export const ACTIVE_FEATURE_PHASES = new Set(["design", "implementation"]);

export const ARCHITECTURE_IMPACT_VALUES = Object.freeze([
  "architecture-conforms",
  "architecture-decision-added",
  "architecture-decision-superseded",
  "architecture-summary-updated",
  "no-architecture-impact",
]);

// Restored verbatim from 5f8bf1d:harness/scripts/pipeline-state.mjs (the pre-merge
// home of this module), dropped by merge 75b8361 when the second-parent side of
// the file won. Only the closure the decision contract itself needs is restored;
// the Phoenix transaction adapter referenced by the block comment below is not
// part of this restoration.
/**
 * Closed Recovery Bridge decision contract. The sole executable consumer is
 * the Phoenix-only adapter below. Every new issuance is bound to the existing
 * repository-scoped PO gate; a local caller can never create PO authority by
 * choosing an attribution string. Legacy terminal records remain inspectable
 * solely for recovery/readback compatibility.
 */
export const RECOVERY_BRIDGE_DECISION_SCHEMA = "pipeline.recovery-bridge-decision.v1";

export const RECOVERY_BRIDGE_ISSUANCE_CUTOFF = "2026-10-31T00:00:00.000Z";

const RECOVERY_BRIDGE_FEATURE_ID = "sprint-phoenix-epic";

const RECOVERY_BRIDGE_OPERATION = "reconcile-mutable-design";

const RECOVERY_BRIDGE_MANIFEST = "specs/sprint-phoenix-epic/lifecycle.json";

const RECOVERY_BRIDGE_ARTIFACT_PATH = "specs/sprint-phoenix-epic/RECOVERY.md";

const RECOVERY_BRIDGE_ASSURANCE = "po-gate-bound";

const RECOVERY_BRIDGE_ID_RE = /^rb-[a-f0-9]{16,64}$/u;

const RECOVERY_BRIDGE_BINDING_KEYS = [
  "decisionId", "featureId", "operation", "manifest", "artifactPath", "assurance",
  "manifestPreimageSha256", "recoveryPostimageSha256", "prdSha256", "specSha256", "poApproval", "approvedBy", "approvedAt", "expiresAt",
];

const RECOVERY_BRIDGE_APPROVAL_KEYS = ["what", "why", "scope", "notAuthorized"];

const RECOVERY_BRIDGE_DECISION_KEYS = [
  "schema", "decisionId", "decisionSha256", "featureId", "operation", "manifest", "artifactPath", "assurance",
  "manifestPreimageSha256", "recoveryPostimageSha256", "prdSha256", "specSha256", "approvedBy", "approvedAt", "expiresAt", "status",
];

// Live Claude run on 20j: the printed one-line commit could not succeed. GIT-03 needs both trailers in the final block, and a
// command line holding the parentheses of the Dispatch trailer is refused by the push guard, so the route is a message file.
const VERIFICATION_TIER_MESSAGE_FILE = "scratch/commit-msg/verification-tiers.txt";

export function printVerificationTierCommit(subjectLine = "chore: configure project verification") {
  console.log(`Write this commit message to ${VERIFICATION_TIER_MESSAGE_FILE}, exactly the lines between the markers:`);
  console.log("--- message ---");
  console.log(subjectLine);
  console.log("");
  console.log("AI-Assisted: true");
  console.log("Dispatch: stage-0 (elephant)");
  console.log("--- end ---");
  console.log(`git commit -F ${VERIFICATION_TIER_MESSAGE_FILE}`);
}

function recoveryBridgeBindingKeys(value) {
  const legacy = !Object.hasOwn(value ?? {}, "poApproval");
  return [
    ...RECOVERY_BRIDGE_BINDING_KEYS.filter((key) => key !== "poApproval" || !legacy),
    ...(Object.hasOwn(value ?? {}, "approval") ? ["approval"] : []),
  ];
}

function validRecoveryBridgeApproval(value) {
  return exactObjectKeys(value, RECOVERY_BRIDGE_APPROVAL_KEYS)
    && RECOVERY_BRIDGE_APPROVAL_KEYS.every((key) => typeof value[key] === "string"
      && value[key].trim().length >= 12 && value[key].length <= 1_000);
}

function recoveryBridgeBinding(value) {
  return Object.fromEntries(recoveryBridgeBindingKeys(value).map((key) => [key, value?.[key]]));
}

export function safeIso(value) { return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value) && !Number.isNaN(Date.parse(value)); }

function exactPoDecision(value) {
  return exactObjectKeys(value, ["planPath", "planSha256", "specPath", "specSha256", "approvalSha256"])
    && typeof value.planPath === "string" && typeof value.specPath === "string"
    && SHA256_RE.test(value.planSha256) && SHA256_RE.test(value.specSha256) && SHA256_RE.test(value.approvalSha256);
}

/** Canonical digest for the immutable, exact Recovery Bridge decision binding. */
export function recoveryBridgeDecisionDigest(value) {
  return sha256Bytes(canonicalPhxJson({ schema: RECOVERY_BRIDGE_DECISION_SCHEMA, ...recoveryBridgeBinding(value) }));
}

function recoveryBridgeNow(now) {
  return safeIso(now) ? Date.parse(now) : null;
}

/**
 * Validates a public-safe Recovery Bridge decision. `now` is optional for
 * structural inspection; when supplied it also enforces expiry, and for an
 * uncommitted issuance it enforces the non-extendable issuance cutoff.
 */
export function validateRecoveryBridgeDecision(value, { now } = {}) {
  const hasApproval = Object.hasOwn(value ?? {}, "approval");
  const hasPoApproval = Object.hasOwn(value ?? {}, "poApproval");
  if (!exactObjectKeys(value, [...RECOVERY_BRIDGE_DECISION_KEYS, ...(hasPoApproval ? ["poApproval"] : []), ...(hasApproval ? ["approval"] : [])])
    || value.schema !== RECOVERY_BRIDGE_DECISION_SCHEMA || (hasApproval && !validRecoveryBridgeApproval(value.approval))) {
    return { ok: false, code: "RB-DECISION-SCHEMA" };
  }
  if (!RECOVERY_BRIDGE_ID_RE.test(value.decisionId) || !SHA256_RE.test(value.decisionSha256)
    || !SHA256_RE.test(value.manifestPreimageSha256) || !SHA256_RE.test(value.recoveryPostimageSha256)
    || !SHA256_RE.test(value.prdSha256) || !SHA256_RE.test(value.specSha256) || !safeIso(value.expiresAt)) {
    return { ok: false, code: "RB-DECISION-FIELDS" };
  }
  if (value.featureId !== RECOVERY_BRIDGE_FEATURE_ID || value.operation !== RECOVERY_BRIDGE_OPERATION
    || value.manifest !== RECOVERY_BRIDGE_MANIFEST || value.artifactPath !== RECOVERY_BRIDGE_ARTIFACT_PATH
    || value.assurance !== RECOVERY_BRIDGE_ASSURANCE) return { ok: false, code: "RB-DECISION-TARGET" };
  if (value.decisionSha256 !== recoveryBridgeDecisionDigest(value)) return { ok: false, code: "RB-DECISION-DIGEST" };
  if (hasPoApproval && (!exactPoDecision(value.poApproval)
    || value.poApproval.planPath !== "specs/sprint-phoenix-epic/prd_phoenix-epic.md"
    || value.poApproval.specPath !== "specs/sprint-phoenix-epic/spec.md"
    || value.poApproval.planSha256 !== value.prdSha256 || value.poApproval.specSha256 !== value.specSha256)) return { ok: false, code: "RB-DECISION-PO-AUTHORITY" };
  if (value.status === "issued" && !hasPoApproval) return { ok: false, code: "RB-DECISION-PO-AUTHORITY" };
  if (value.approvedBy !== "PO" || !safeIso(value.approvedAt)) return { ok: false, code: "RB-DECISION-ATTRIBUTION" };
  if (Date.parse(value.approvedAt) > Date.parse(value.expiresAt)) return { ok: false, code: "RB-DECISION-CHRONOLOGY" };
  if (!["issued", "public-committed", "consumed"].includes(value.status)) return { ok: false, code: "RB-DECISION-STATUS" };
  if (Date.parse(value.expiresAt) > Date.parse(RECOVERY_BRIDGE_ISSUANCE_CUTOFF)) return { ok: false, code: "RB-DECISION-CUTOFF" };
  if (now !== undefined) {
    const nowMs = recoveryBridgeNow(now);
    if (nowMs === null) return { ok: false, code: "RB-DECISION-NOW" };
    if (value.status === "issued" && nowMs >= Date.parse(RECOVERY_BRIDGE_ISSUANCE_CUTOFF)) return { ok: false, code: "RB-ISSUANCE-CUTOFF" };
    if (nowMs >= Date.parse(value.expiresAt)) return { ok: false, code: "RB-DECISION-EXPIRED" };
  }
  return { ok: true, value };
}

export const CONTINUITY_REQUEST_MAX_BYTES = 32_768;

// `approve-push` binds a threat-model document into the signed subject (M-2,
// evidence/cb-1a-measurement.md). Until here that binding was a single path
// hardcoded into THIS repository's own sprint directory
// (`specs/sprint-nova-epic/implementation/critical-action-authorization-threat-model.md`)
// -- absent in any consumer project, so `boundRepositoryArtifact` always
// refused with CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE there and, combined
// with the fail-closed `signature` default (critical-human-proof-policy.mjs),
// a consumer had no agent-side push route at all
// (backlog/items/2026-08-08-shipped-artifacts-assume-the-pipelines-own-repository.md).
//
// The artifact MUST be a project artifact, never a plugin one: M-1 (same
// evidence note) traces `boundRepositoryArtifact`'s containment rule --
// resolved and required to stay inside `realpathSync(resolve(dir))` -- and
// M-2 item 4 shows `authorizeRecordedPush`/`boundArtifactDigest` re-derives
// the same digest at push time rooted at the PUSHED repository. A path
// outside the project satisfies neither check, which would silently swap the
// M-4 property ("the human's signature is bound to a file that lives inside
// the pushed project's own tree") for one where it does not.
//
// There is exactly ONE path, `PUSH_THREAT_MODEL_DEFAULT_PATH` below, for
// every project including this one -- deliberately NOT configurable, and not
// merely because nobody asked for it yet. `guard-lifecycle-ready.mjs`'s
// doctrine comment above `claudeSessionMemoryDirectory` states the rule this
// follows: a security-relevant path is taken "never from tool input, an
// environment variable, or repository config -- only from a value the
// agent's own tool calls cannot set." An earlier version of this resolution
// read `PIPELINE_PUSH_THREAT_MODEL_PATH` from `process.env`; that made the
// bound artifact agent-choosable (any single command can be prefixed
// `env NAME=value`), which the original hardcoded constant this replaces was
// NOT. No configuration is better than agent-settable configuration here. If
// per-project paths are ever genuinely needed, they must come from COMMITTED
// project configuration read the way `readPushApprovalMode` reads
// `gates.push_approval` -- including its requirement that the working copy
// match the committed bytes at HEAD -- and that is a separate decision, not
// this one; do not re-add an environment-variable or ad hoc config read as
// an "obvious improvement" without that same tamper-evidence property.
//
// The path is `project/<name>.<ext>`, the same convention this repository
// already uses for its other project-owned Pipeline artifacts
// (`project/pipeline-state.json`, `project/critical-human-proof.json`,
// `project/guard-config.json`), rather than inventing a new one.
//
// The path starts absent in a fresh project -- including THIS repository,
// which materialized its own copy once (see the file itself: its bytes are
// an exact copy of `specs/sprint-nova-epic/implementation/critical-action-authorization-threat-model.md`,
// never a summary or rewrite, so this repository keeps binding the same
// CONTENT even though the bound PATH changed). Rather than leaving a
// consumer stuck reading a path they must create by hand, `approve-push`
// names the exact `materialize-push-threat-model` subcommand (below) when
// the artifact does not exist yet. That subcommand copies the plugin's
// shipped TEMPLATE (`DEFAULT_PUSH_THREAT_MODEL_DOC`, resolved relative to
// THIS FILE's own location via `PLUGIN_ROOT` -- a source document, never
// itself the bound artifact) into the project at the conventional path, and
// refuses to overwrite one that already exists: overwriting would change the
// bytes under an artifact path that may already back a recorded proof,
// invalidating it (M-2 item 4 again -- the push guard re-hashes current
// bytes against the recorded digest and refuses on any mismatch).
// One list, used by both the help output and the unknown-command refusal, so the
// two can never disagree about what this script accepts. The previous refusal
// carried the names as a hand-maintained literal and had already fallen behind:
// `materialize-push-threat-model` was absent from it while another refusal named
// that exact command as the way out of a stuck approval.
export const PIPELINE_STATE_COMMANDS = Object.freeze([
  "materialize-architecture", "afk-project",
  "inspect", "update-public-handover", "rebind-approval",
  "set-feature", "submit-plan", "cancel-submitted-plan", "cancel-mixed-plan-state", "present-plan", "approve-plan", "reopen-design", "prepare-seal", "recapture-design-input", "seal-plan-approval",
  "retire-enrollment", "activate-enrollment", "inspect-enrollment-retirement",
  "set-phase", "enter-implementation", "prepare-mini-plan", "set-gate-estimate", "revoke-plan", "bind-plan-spec", "approve-push", "approve-residual-acceptance", "approve-critic-acknowledgement", "approve-spec-addendum", "approve-gate-change-acknowledgement", "approve-maintenance-red-check", "render-signing-request",
  "materialize-push-threat-model", "prepare-push-subject", "close-feature", "discard-feature", "approve-deploy",
  "consume-deploy", "clear-deploy", "po-authority-rebind-plan", "po-authority-rebind-apply",
  "po-authority-acknowledge-plan", "po-authority-acknowledge-apply",
  "po-authority-decision-plan", "po-authority-decision-select", "po-authority-decision-apply",
  "continuity-init", "continuity-cas", "continuity-apply-native", "continuity-integrate-final",
  "continuity-dispose-failure",
  "continuity-record-course-brief", "continuity-select-course", "continuity-apply-decision",
  "continuity-clear-decision", "continuity-result-bootstrap-plan", "continuity-result-bootstrap-apply",
  "continuity-result-rebind-plan", "continuity-result-rebind-apply",
  "continuity-result-retire-plan", "continuity-result-retire-apply",
  "continuity-result-case-migration-plan", "continuity-result-case-migration-apply",
  "continuity-result-close-plan", "continuity-result-close-apply",
  "continuity-authority-revision-plan", "continuity-authority-revision-apply", "continuity-authority-revision-recover",
  "publication-prepare",
  "publication-approve", "publication-authorize", "publication-reconcile", "publication-observe",
  "publication-start-readback", "publication-close", "publication-rearm", "publication-block",
  "feature-package-inspect", "feature-package-status", "feature-package-plan", "feature-package-apply",
  "closed-evidence-restore-plan", "closed-evidence-restore-apply",
  "closed-evidence-repin-plan", "closed-evidence-repin-apply",
  "feature-package-reconcile", "feature-package-recover", "feature-package-rebind-mutable",
]);

export const PUSH_THREAT_MODEL_DEFAULT_PATH = "project/push-threat-model.md";

export const PLUGIN_ROOT = resolve(dirname(fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url))), "./..");

export const DEFAULT_PUSH_THREAT_MODEL_DOC = join(PLUGIN_ROOT, "docs", "default-push-threat-model.md");

export const EXTERNAL_PUBLIC_ARTIFACT_MAX_BYTES = 1_048_576;

export const CONTINUITY_RESULT_MAX_BYTES = 1_048_576;

export const FINAL_INTEGRATION_MAX_BYTES = 8_192;

export const POST_RESULT_SENTINEL = "$POST_RESULT_SHA256";

// D165 D4 / C44: brownfield architecture hurdles submit-plan refuses before the PO signs.
export const SUBMIT_PLAN_BROWNFIELD_ARCHITECTURE_CODES = new Set([
  "ARCHITECTURE-MAP-MISSING", "ARCHITECTURE-MAP-INVALID", "ARCHITECTURE-FITNESS-MODEL-INVALID",
  "ARCHITECTURE-BASELINE-INVALID", "ARCHITECTURE-ADOPTION-DISPOSITION-REQUIRED",
  "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED", "ARCHITECTURE-ENTRY-MAP-POINTER-MISSING",
  "ARCHITECTURE-CHECKPOINT-DEBT-OPEN", "ARCHITECTURE-CHECKPOINT-DEBT-UNAVAILABLE",
  "ARCHITECTURE-PLAN-SURFACE-MISSING", "ARCHITECTURE-FITNESS-NOT-READY",
]);

// C93-1 (P0-1): on materialized repositories (architecture/design-materialization.json present),
// pre-approval planning fitness/decision blocks also refuse submit-plan before freezing the plan.
export const SUBMIT_PLAN_MATERIALIZED_ARCHITECTURE_CODES = new Set([
  ...SUBMIT_PLAN_BROWNFIELD_ARCHITECTURE_CODES,
  "ARCHITECTURE-FITNESS-UNAVAILABLE",
  "ARCHITECTURE-DECISION-APPLICABILITY-BLOCKED",
]);

export function shouldSubmitPlanRefuseArchitecture(dir, architecture) {
  if (architecture?.status === "ready") return false;
  const codes = existsSync(join(dir, "architecture", "design-materialization.json"))
    ? SUBMIT_PLAN_MATERIALIZED_ARCHITECTURE_CODES
    : SUBMIT_PLAN_BROWNFIELD_ARCHITECTURE_CODES;
  return codes.has(architecture?.code);
}

/**
 * C75 G (GW-12, greenfield 070_15): the design review comes before `submit-plan`. A submitted PRD and Spec cannot be edited until cancel-submitted-plan, so a review that
 * found a contradiction after the submission cost a cancel and six refused edits. Returns the refusal text when an epic/feature plan has no receipt of its feature over the
 * current PRD and Spec bytes (the receipts are looked for in the feature folder, two levels deep, where the review course writes them), else null. Pure reads; a source that
 * cannot be read is left to the checks that already name it. The text carries the repair and asks nothing of the PO.
 */
export function designReviewSubmitRefusal(dir, { planPath, specPath, featureId }) {
  const digest = (path) => { try { return createHash("sha256").update(readFileSync(join(dir, path))).digest("hex"); } catch { return null; } };
  const [prd, spec] = [digest(planPath), digest(specPath)];
  if (prd === null || spec === null || typeof featureId !== "string") return null;
  const found = new Map();
  const folder = (path) => dirname(path).replaceAll("\\", "/");
  const collect = (path, depth) => {
    let entries = [];
    try { entries = readdirSync(join(dir, path), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (found.size >= 300 || entry.name.startsWith(".")) continue;
      const child = `${path}/${entry.name}`;
      if (entry.isDirectory() && depth < 3) collect(child, depth + 1);
      else if (entry.isFile() && entry.name.endsWith(".json") && !found.has(child)) {
        try {
          const bytes = readFileSync(join(dir, child));
          if (bytes.length <= DESIGN_REVIEW_RECEIPT_MAX_BYTES && bytes.includes("pipeline.design-review-receipt.v1")) found.set(child, bytes);
        } catch { /* unreadable: not a receipt */ }
      }
    }
  };
  // The feature's own folders first, then the whole specs/ tree: a feature folder moved after its review keeps its receipts at the old path (the approval observes them there).
  for (const path of new Set([folder(planPath), folder(specPath), "specs"])) collect(path, 0);
  const candidates = [...found].map(([path, bytes]) => ({ path, bytes }));
  const verdict = assessSubmissionDesignReview({ featureId, prd: { sha256: prd }, spec: { sha256: spec }, candidates });
  if (verdict.ok) return null;
  const script = (name) => fileURLToPath(new URL(`./${name}`, import.meta.url));
  const base = folder(planPath);
  const round = verdict.code === "DRR-STALE" ? verdict.nextRound : 1;
  const previous = verdict.code === "DRR-STALE" ? ` --previous ${verdict.latestPath}` : "";
  const why = verdict.code === "DRR-STALE"
    ? `the latest design review receipt ${verdict.latestPath} was made over a PRD or Spec that has changed since`
    : `no design review receipt of ${featureId} exists for the current PRD and Spec`;
  return `Error: submit-plan refused (${verdict.code === "DRR-STALE" ? "PLAN-SUBMIT-REVIEW-STALE" : "PLAN-SUBMIT-REVIEW-MISSING"}): ${why}. Run the design review before the submission: after submit-plan the PRD and Spec cannot be edited until cancel-submitted-plan, so a review that finds something afterwards costs a cancel and every refused edit. `
    + `Agent route, no PO step (review round ${round}): node ${script("prepare-dispatch.mjs")} design-review --root ${dir} --feature ${featureId} --prd ${planPath} --spec ${specPath}${previous}; dispatch the read-only pipeline-core:readiness-reviewer with that briefing, write its report (on Claude: node ${script("design-review-receipt.mjs")} export-report --repo ${dir} --out <report>), `
    + `then node ${script("design-review-receipt.mjs")} create --repo ${dir} --feature ${featureId} --report <report> --prd ${planPath} --spec ${specPath}${previous} --out ${base}/design-review-${round}.receipt.json; commit the receipt and run submit-plan again. Zero State mutation.`;
}

export const NEXT_TRANSITION_KEYS = new Set(["queueHead", "blocker", "resume", "recovery", "decisionTxn", "capacity"]);

export const RESULT_BINDING_KEYS = new Set(["path", "preResultSha256"]);

export const FINAL_ENTRY_KEYS = new Set([
  "integrationId", "identity", "finalDigest", "finalOutcome", "preResultSha256",
  "nextTransition", "nextTransitionSha256", "integratedRevision",
]);

export const RESULT_APPEND_COLLECTIONS = new Set([
  "decisionBriefs",
  "courseDecisionIntents",
  "courseDecisionReceipts",
  "finalIntegrations",
]);

export const CONTINUITY_SUBCOMMANDS = new Set([
  "continuity-init",
  "continuity-cas",
  "continuity-apply-native",
  "continuity-integrate-final",
  "continuity-dispose-failure",
  "continuity-record-course-brief",
  "continuity-select-course",
  "continuity-apply-decision",
  "continuity-clear-decision",
  "continuity-adoption-plan",
  "continuity-adoption-apply",
]);

export const PUBLICATION_SUBCOMMANDS = new Set([
  "publication-prepare",
  "publication-approve",
  "publication-authorize",
  "publication-reconcile",
  "publication-observe",
  "publication-start-readback",
  "publication-close",
  "publication-rearm",
  "publication-block",
]);

export const PUBLICATION_COMMAND_SCHEMA = "pipeline.publication-command.v1";

export const PUBLICATION_PROJECTION_SCHEMA = "pipeline.publication-projection.v1";

export const PUBLICATION_AUTHORIZATION_SCHEMA = "pipeline.publication-authorization.v1";

export const RESULT_CLOSE_PLAN_SCHEMA = "pipeline.continuity-result-close-plan.v1";

export const RESULT_CLOSE_APPLY_SCHEMA = "pipeline.continuity-result-close-apply.v1";

export const RESULT_CLOSE_LOCK_TOKEN = "pipeline-result-close-v1";

export const RESULT_BOOTSTRAP_PLAN_SCHEMA = "pipeline.continuity-result-bootstrap-plan.v1";

export const RESULT_BOOTSTRAP_APPLY_SCHEMA = "pipeline.continuity-result-bootstrap-apply.v1";

export const RESULT_BOOTSTRAP_LOCK_TOKEN = "pipeline-result-bootstrap-v1";

export const RESULT_BOOTSTRAP_JOURNAL_SCHEMA = "pipeline.continuity-result-bootstrap-journal.v1";

export const RESULT_REBIND_PLAN_SCHEMA = "pipeline.continuity-result-rebind-plan.v1";

export const RESULT_REBIND_APPLY_SCHEMA = "pipeline.continuity-result-rebind-apply.v1";

export const RESULT_REBIND_LOCK_TOKEN = "pipeline-result-rebind-v1";

export const RESULT_CASE_MIGRATION_PLAN_SCHEMA = "pipeline.continuity-result-case-migration-plan.v1";

export const RESULT_CASE_MIGRATION_APPLY_SCHEMA = "pipeline.continuity-result-case-migration-apply.v1";

export const RESULT_CASE_MIGRATION_JOURNAL_SCHEMA = "pipeline.continuity-result-case-migration-journal.v1";

export const RESULT_CASE_MIGRATION_LOCK_TOKEN = "pipeline-result-case-migration-v1";

export const INSPECT_SCHEMA = "pipeline.inspect.v1";

// NVA-CF-PUSHDRIVERFINISH: schema for the structured collect-input-shaped stop
// `submit-plan` publishes on PO-GATE-PRD-ACKNOWLEDGEMENT-MISSING (see the
// `case "submit-plan"` handler below) -- printed to stdout as JSON, replacing
// what used to be a raw, non-JSON stderr crash on exit 2 (backlog:
// 2026-08-28-a-blind-session-gets-zero-followable-steps-on-the-feature-and-push-path.md,
// "Re-verification, 2026-08-29").
const SUBMIT_PLAN_STOP_SCHEMA = "pipeline.submit-plan-stop.v1";

export const LEGACY_PLAN_APPROVAL_KEYS = ["approvedBy", "approvedAt", "poGateAuthority"];

export const LEGACY_PO_GATE_AUTHORITY_KEYS = [
  "schema", "humanFacing", "sourceSha256", "runtimeSha256", "receiptSha256",
  "repositoryFingerprint", "planPath", "planSha256",
];

/**
 * C20b (G20-51 follow-up, found by close-path-e2e): the feature package is registered before implementation starts (set-phase
 * refuses CAC-REGISTRATION-INVALID otherwise; materialize-architecture now does it), so its manifest records the plan status of
 * that moment, `approved`. Nothing moved it on, and the close path later refused approved -> verifying (one admitted step at a
 * time). When set-phase implementation succeeds, the one admitted next step approved -> implementing is applied here through the
 * unchanged feature-package plan/apply route (same planner, digest, journal, lock and readback). Never fatal: a refusal is named
 * with the manual route. Returns null when there is nothing to advance.
 */
export function advanceRegisteredPackageToImplementing(dir, planPath, deps = {}) {
  if (typeof planPath !== "string" || planPath === "") return null;
  const root = resolve(dir);
  const manifest = `${dirname(planPath).split(sep).join("/")}/lifecycle.json`;
  let current = null;
  try { current = JSON.parse(readFileSync(join(root, manifest), "utf8")); } catch { return null; }
  if (current?.state !== "approved") return null;
  const manual = `pipeline-state.mjs feature-package-plan --root <root> --manifest ${manifest} --next-state implementing, then feature-package-apply with the printed planSha256`;
  const plan = planFeaturePackageTransition(root, manifest, "implementing", { head: featurePackageHead(root, deps) });
  if (plan?.status !== "preview") return { status: "refused", manifest, code: plan?.reason ?? plan?.status ?? "unavailable", repair: manual };
  const printed = [];
  const old = { log: console.log, error: console.error };
  console.log = (...args) => { printed.push(args.map(String).join(" ")); };
  console.error = (...args) => { printed.push(args.map(String).join(" ")); };
  let status;
  try {
    status = runFeaturePackageApplyCommand(["--root", root, "--manifest", manifest, "--next-state", "implementing", "--plan-sha256", sha256CanonicalJson(plan)], deps);
  } finally { Object.assign(console, old); }
  return status === 0
    ? { status: "applied", manifest, from: "approved", to: "implementing" }
    : { status: "refused", manifest, code: "feature-package-apply", detail: printed.join(" ").slice(0, 400), repair: manual };
}

export const GOVERNANCE_GATE_RESULT_SCHEMA = "pipeline.governance-gate-action-result.v1";

export const GOVERNANCE_NOT_APPLICABLE = Object.freeze({ state: "not-applicable" });

export function exactObjectKeys(value, keys) {
  return value !== null
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.keys(value).length === keys.length
    && Object.keys(value).every((key) => keys.includes(key));
}

/* Publication adapter (BTM-E1/E3, PO decision 7A).  The canonical local
 * authority owns its own mode-0600 record, CAS and lock.  This State writer
 * holds its lock first and persists only the returned redacted reference. */
export function defaultGitCommonDir(dir) {
  const result = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: dir, encoding: "utf8" });
  if (!isSuccessfulSpawn(result) || !result.stdout?.trim()) return { ok: false, code: "PS-PUBLICATION-GIT-COMMON-DIR" };
  const raw = result.stdout.trim();
  return { ok: true, path: realpathSync(resolve(dir, raw)) };
}

export function readStateRaw(dir) {
  try {
    const raw = readFileSync(statePath(dir));
    // The 8 KiB continuity budget applies to the nested continuity record,
    // not to the complete pipeline State which also retains closed-feature
    // history. Keep this raw reader aligned with readState() so a valid
    // historical root cannot make its own PO-authority recovery unavailable.
    const state = JSON.parse(raw.toString("utf8"));
    if (!state || typeof state !== "object" || Array.isArray(state)
      || (state.schema !== undefined && state.schema !== SCHEMA_ID)) return { status: "malformed" };
    return { status: "ok", state, raw };
  } catch { return { status: "absent" }; }
}

function bootstrapPrivateDirectorySecure(path, info, deps) {
  const platform = deps.platform ?? process.platform;
  const assessWindowsPrivate = deps.assessWindowsPrivate ?? assessWindowsPrivatePath;
  return platform === "win32" ? assessWindowsPrivate(path).status === "secure" : (info.mode & 0o077) === 0;
}

export function ensureBootstrapPrivateDirectory(paths, deps = {}) {
  if (paths === null) return false;
  const platform = deps.platform ?? process.platform;
  const hardenWindowsPrivate = deps.hardenWindowsPrivate ?? hardenWindowsPrivateDirectory;
  try {
    for (const path of [paths.namespace, paths.base]) {
      let created = false;
      if (!existsSync(path)) { mkdirSync(path, { mode: 0o700 }); created = true; }
      const info = lstatSync(path);
      if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(path) !== path) return false;
      if (platform === "win32") {
        if (created && (deps.hardenWindowsPrivate !== undefined || deps.assessWindowsPrivate === undefined)) {
          if (hardenWindowsPrivate(path)?.status !== "secure") return false;
        } else if (!created && deps.assessWindowsPrivate === undefined && assessWindowsPrivatePath(path).status !== "secure") {
          repairOwnedWindowsPrivateDirectory(path);
        }
      }
      if (!bootstrapPrivateDirectorySecure(path, info, deps)) return false;
    }
    return true;
  } catch { return false; }
}

export function observeBootstrapPrivateDirectory(paths, deps = {}) {
  if (paths === null) return false;
  try {
    for (const path of [paths.namespace, paths.base]) {
      if (!existsSync(path)) continue;
      const info = lstatSync(path);
      if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(path) !== path) return false;
      if (!bootstrapPrivateDirectorySecure(path, info, deps)) return false;
    }
    return true;
  } catch { return false; }
}

export function writePrivateBootstrap(path, bytes, replace = false) {
  psFacadeOps.sealSourceBootstrapPrivatePublication(path,bytes,replace);
  let fd;
  try {
    fd = openSync(path, replace ? "w" : "wx", 0o600);
    fchmodSync(fd, 0o600);
    let offset = 0;
    while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
    fsyncSync(fd);
    closeSync(fd); fd = undefined;
    return syncDirectory(dirname(path)).ok;
  } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}

export function readPrivateBootstrap(path, deps = {}) {
  const platform = deps.platform ?? process.platform;
  const assessWindowsPrivate = deps.assessWindowsPrivate ?? assessWindowsPrivatePath;
  try {
    const s = lstatSync(path);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1) return null;
    const secure = platform === "win32" ? assessWindowsPrivate(path).status === "secure" : (s.mode & 0o077) === 0;
    return secure ? readFileSync(path) : null;
  } catch { return null; }
}

export function bootstrapJournalMac(key, record) { return createHmac("sha256", key).update(JSON.stringify(record)).digest("hex"); }

export function writeRebindFile(target, bytes, mode, nonce, replace, rename, sync) {
  const tmp = `${target}.rebind.${nonce}`;
  let fd;
  let renamed = false;
  try {
    fd = openSync(tmp, "wx", mode & 0o777);
    replace(fd, bytes);
    try { fchmodSync(fd, mode & 0o777); } catch { /* Windows has no POSIX mode contract */ }
    closeSync(fd); fd = undefined;
    rename(tmp, target); renamed = true;
    const durable = sync(dirname(target));
    if (!durable.ok) return { ok: false, committed: true, code: "PO-REBIND-DURABILITY" };
    return { ok: true, committed: true };
  } catch {
    // A rename wrapper may throw *after* it has replaced the target.  Never
    // classify that ambiguous outcome as pre-commit: the caller must restore
    // the observed postimage before it can report a failed transaction.
    try {
      if (Buffer.compare(readFileSync(target), bytes) === 0) return { ok: false, committed: null, code: "PO-REBIND-WRITE" };
    } catch { /* target did not become the requested postimage */ }
    return { ok: false, committed: renamed ? null : false, code: "PO-REBIND-WRITE" };
  } finally {
    if (fd !== undefined) closeSync(fd);
    if (!renamed) { try { unlinkSync(tmp); } catch { /* cleanup only */ } }
  }
}

export function refuseFeaturePackageRead(sub, message) {
  console.error(`Error: ${sub} refused: ${message}.`);
  return 2;
}

/**
 * Closed parser: an unknown, repeated or value-less flag is a refusal that NAMES the
 * offending argument, not a silently ignored token.
 */
export function parseFeaturePackageReadFlags(argv, allowed) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (typeof raw !== "string" || !raw.startsWith("--")) {
      return { ok: false, error: `unexpected argument "${typeof raw === "string" ? raw : String(raw)}"` };
    }
    const name = raw.slice(2);
    if (!allowed.has(name)) return { ok: false, error: `unknown argument "--${name}"` };
    if (Object.prototype.hasOwnProperty.call(out, name)) return { ok: false, error: `duplicate argument "--${name}"` };
    const value = argv[i + 1];
    if (typeof value !== "string" || value.length === 0 || value.startsWith("--")) {
      return { ok: false, error: `argument "--${name}" requires a value` };
    }
    out[name] = value;
    i++;
  }
  return { ok: true, value: out };
}

/**
 * Minimal containment check for the paths THIS layer opens itself. It is not a second
 * copy of the topology's path contract -- the planner re-checks every package path it
 * uses -- it exists so a refusal can name the bad argument before any read happens.
 */
export function featurePackageReadRelative(root, value) {
  if (typeof value !== "string" || value.length === 0 || isAbsolute(value) || value.includes("\\")) return null;
  if (value.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  const rel = relative(root, resolve(root, value));
  return rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? null : value;
}

const FEATURE_PACKAGE_APPLY_SCHEMA = "pipeline.feature-package-apply.v1";

const FEATURE_PACKAGE_APPLY_JOURNAL_SCHEMA = "pipeline.feature-package-apply-journal.v1";

export const FEATURE_PACKAGE_APPLY_LOCK_TOKEN = "pipeline-feature-package-apply-v1";

const FEATURE_PACKAGE_APPLY_FLAGS = new Set(["root", "manifest", "next-state", "proposal", "plan-sha256"]);

export function featurePackageApplyPrivatePaths(dir, deps = {}) {
  const common = (deps.gitCommonDir ?? defaultGitCommonDir)(dir);
  if (!common?.ok || typeof common.path !== "string") return null;
  try {
    const root = realpathSync(common.path);
    if (root !== resolve(common.path) || !lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()) return null;
    const namespace = join(root, "agent-pipeline");
    const base = join(namespace, "feature-package-apply");
    return { root, namespace, base, key: join(base, "key"), journal: join(base, "journal") };
  } catch { return null; }
}

/** Reads and MAC-verifies the retained journal, if any. Never mutates. */
export function loadFeaturePackageApplyJournal(dir, deps = {}) {
  const paths = featurePackageApplyPrivatePaths(dir, deps);
  if (paths === null || !observeBootstrapPrivateDirectory(paths)) return { ok: false, code: "FTP-APPLY-JOURNAL-GIT-COMMON-DIR" };
  const key = readPrivateBootstrap(paths.key);
  const raw = readPrivateBootstrap(paths.journal);
  if (raw === null) return { ok: true, journal: null, paths, key };
  if (key === null || key.byteLength !== 32) return { ok: false, code: "FTP-APPLY-JOURNAL" };
  try {
    const value = JSON.parse(raw.toString("utf8"));
    const keys = ["schema", "planSha256", "manifestPath", "kind", "preSha256", "postSha256", "postBytesBase64", "mode", "mac"];
    if (!exactObjectKeys(value, keys)
      || value.schema !== FEATURE_PACKAGE_APPLY_JOURNAL_SCHEMA
      || !SHA256_RE.test(value.planSha256)
      || typeof value.manifestPath !== "string"
      || !["transition", "bootstrap", "reconcile"].includes(value.kind)
      || !(value.preSha256 === null || SHA256_RE.test(value.preSha256))
      || !SHA256_RE.test(value.postSha256)
      || typeof value.postBytesBase64 !== "string"
      || !Number.isSafeInteger(value.mode) || value.mode < 0 || value.mode > 0o777
      || !SHA256_RE.test(value.mac)) return { ok: false, code: "FTP-APPLY-JOURNAL" };
    const { mac, ...core } = value;
    if (bootstrapJournalMac(key, core) !== mac) return { ok: false, code: "FTP-APPLY-JOURNAL" };
    return { ok: true, journal: value, paths, key };
  } catch { return { ok: false, code: "FTP-APPLY-JOURNAL" }; }
}

/** Publishes the journal BEFORE any manifest byte is touched. `wx`-only: never overwrites a pending one. */
export function publishFeaturePackageApplyJournal(dir, record, deps = {}) {
  const paths = featurePackageApplyPrivatePaths(dir, deps);
  if (!ensureBootstrapPrivateDirectory(paths)) return false;
  let key = readPrivateBootstrap(paths.key);
  if (key === null) { key = randomBytes(32); if (!writePrivateBootstrap(paths.key, key)) return false; }
  if (key.byteLength !== 32) return false;
  const core = {
    schema: FEATURE_PACKAGE_APPLY_JOURNAL_SCHEMA,
    planSha256: record.planSha256,
    manifestPath: record.manifestPath,
    kind: record.kind,
    preSha256: record.preSha256,
    postSha256: record.postSha256,
    postBytesBase64: record.postBytes.toString("base64"),
    mode: record.mode,
  };
  const bytes = Buffer.from(`${JSON.stringify({ ...core, mac: bootstrapJournalMac(key, core) })}\n`, "utf8");
  return writePrivateBootstrap(paths.journal, bytes, false);
}

/** Retires the journal. Only ever called after a confirmed, matching postimage readback. */
export function retireFeaturePackageApplyJournal(paths) {
  try { return ensureBootstrapPrivateDirectory(paths) && (unlinkSync(paths.journal), syncDirectory(paths.base).ok); } catch { return false; }
}

/**
 * Parses the shared root/manifest/next-state/proposal contract (identical to the read
 * half) plus `--plan-sha256`, then recomputes the exact preview from the SAME accepted
 * planner `feature-package-plan` uses, and refuses fail-closed on any drift: a stale
 * manifest, a stale proposal, or a changed `--next-state` all change the recomputed plan
 * object and therefore its digest. Returns a refusal message (never printed here) or the
 * resolved, digest-bound request.
 */
/**
 * The current HEAD commit and tree for the one transition that binds a package candidate (implementing -> verifying).
 * `null` when git cannot resolve it; the planner then refuses that transition with `head-unresolved`.
 */
export function featurePackageHead(root, deps = {}) {
  const candidate = (deps.gitCandidate ?? defaultGitCandidate)(root);
  return candidate?.ok === true ? { commit: candidate.commit, tree: candidate.tree } : null;
}

/** The active feature id the planner needs to admit a completed package back to `verifying` (C21C); null when State is unreadable or no feature is active. */
export function featurePackageActiveFeatureId(root) {
  const current = readStateRaw(root);
  return current.status === "ok" ? current.state.activeFeature?.id ?? null : null;
}

/**
 * C28 (PO decision 2026-11-11): the active feature id when State proves a CORRECTION ROUND, null otherwise. A correction round is: an active feature, no Result bound in Continuity
 * now, and at least one retirement of the reason `declined-acceptance` in `continuity.resultRetirements`. The planner admits `completed` back to `implementing` for exactly that feature.
 */
export function featurePackageCorrectionFeatureId(root) {
  const current = readStateRaw(root);
  if (current.status !== "ok") return null;
  const id = current.state.activeFeature?.id ?? null;
  const continuity = current.state.continuity;
  if (typeof id !== "string" || continuity === null || typeof continuity !== "object") return null;
  const retirements = Array.isArray(continuity.resultRetirements) ? continuity.resultRetirements : [];
  const unbound = continuity.authority?.result === null;
  return unbound && retirements.some((entry) => entry?.reason === "declined-acceptance") ? id : null;
}

function buildFeaturePackageApplyPreview(flags, deps = {}) {
  if (flags.root === undefined) return { ok: false, error: 'argument "--root <dir>" is required' };
  const root = resolve(flags.root);
  let rootStat = null;
  try { rootStat = statSync(root); } catch { rootStat = null; }
  if (rootStat === null || !rootStat.isDirectory()) {
    return { ok: false, error: `argument "--root" does not name a readable directory: ${flags.root}` };
  }
  if (flags.manifest === undefined) return { ok: false, error: 'argument "--manifest <repo-relative-path>" is required' };
  const manifest = featurePackageReadRelative(root, flags.manifest);
  if (manifest === null) return { ok: false, error: `argument "--manifest" must be a canonical path inside --root: ${flags.manifest}` };
  if (!SHA256_RE.test(flags["plan-sha256"] ?? "")) {
    return { ok: false, error: 'argument "--plan-sha256 <sha256>" is required and must be a sha256 hex digest' };
  }
  const suppliedPlanSha256 = flags["plan-sha256"];
  const nextState = flags["next-state"];
  const manifestExists = existsSync(join(root, manifest));
  let plan; let kind; let manifestBytes = null;
  if (manifestExists) {
    if (nextState === undefined) return { ok: false, error: 'argument "--next-state <state>" is required for an existing manifest' };
    if (flags.proposal !== undefined) return { ok: false, error: `argument "--proposal" applies only to an absent manifest, and ${manifest} exists` };
    plan = planFeaturePackageTransition(root, manifest, nextState, { head: featurePackageHead(root, deps), activeFeatureId: featurePackageActiveFeatureId(root), correctionRoundFeatureId: featurePackageCorrectionFeatureId(root) });
    kind = "transition";
  } else {
    if (flags.proposal === undefined) return { ok: false, error: `argument "--proposal <repo-relative-path>" is required because ${manifest} is absent; the bootstrap preview validates the proposed manifest bytes in memory and creates nothing` };
    const proposalPath = featurePackageReadRelative(root, flags.proposal);
    if (proposalPath === null) return { ok: false, error: `argument "--proposal" must be a canonical path inside --root: ${flags.proposal}` };
    try {
      const stat = lstatSync(join(root, proposalPath));
      if (!stat.isFile() || stat.isSymbolicLink()) return { ok: false, error: `argument "--proposal" must name a regular non-symlink file: ${proposalPath}` };
    } catch { return { ok: false, error: `argument "--proposal" names an unreadable file: ${proposalPath}` }; }
    try { manifestBytes = readFileSync(join(root, proposalPath), "utf8"); }
    catch { return { ok: false, error: `argument "--proposal" names an unreadable file: ${proposalPath}` }; }
    plan = planFeaturePackageBootstrap(root, manifest, { manifestBytes, targetState: nextState ?? "draft" });
    kind = "bootstrap";
  }
  const recomputedPlanSha256 = sha256CanonicalJson(plan);
  if (recomputedPlanSha256 !== suppliedPlanSha256) {
    return { ok: false, error: `argument "--plan-sha256" does not match the freshly recomputed preview digest for ${manifest}; the manifest, proposal, or --next-state drifted since the preview was taken` };
  }
  const actionable = kind === "transition" ? plan.status === "preview" : plan.status === "bootstrap-preview";
  if (!actionable) {
    return { ok: false, error: `the recomputed preview for ${manifest} is not an applicable transition (status: ${plan.status}${plan.reason ? `, reason: ${plan.reason}` : ""}); zero mutation` };
  }
  return { ok: true, root, manifest, kind, plan, planSha256: suppliedPlanSha256, manifestBytes };
}

/**
 * Turns the planner's non-mutating verdict into the one deterministic postimage it
 * implies. For a bootstrap, that is the exact proposal bytes (already digest-bound to
 * `plan.receipt.manifestSha256`). For a transition, that is the CURRENT manifest object
 * re-read fresh (closing the TOCTOU window against the earlier preview) with only its
 * `state` field replaced -- no other key is ever touched, and a fresh
 * `validateFeaturePackage` call must still agree the preimage is exactly what `plan.from`
 * assumed before any byte is written.
 */
function computeFeaturePackagePostimage(root, manifest, kind, plan, manifestBytes) {
  if (kind === "bootstrap") {
    if (existsSync(join(root, manifest))) return { ok: false, code: "FTP-APPLY-BOOTSTRAP-RACE" };
    const postBytes = Buffer.from(manifestBytes, "utf8");
    const postSha256 = sha256Bytes(postBytes);
    if (postSha256 !== plan.receipt?.manifestSha256) return { ok: false, code: "FTP-APPLY-BOOTSTRAP-DIGEST" };
    return { ok: true, preSha256: null, postBytes, postSha256, mode: 0o644 };
  }
  const preFile = physicalRebindFile(root, manifest);
  if (preFile === null) return { ok: false, code: "FTP-APPLY-TRANSITION-IDENTITY" };
  const revalidated = validateFeaturePackage(root, manifest);
  if (!revalidated.ok || revalidated.receipt.manifestSha256 !== preFile.sha256 || revalidated.receipt.state !== plan.from) {
    return { ok: false, code: "FTP-APPLY-TRANSITION-DRIFT" };
  }
  let value;
  try { value = JSON.parse(preFile.bytes.toString("utf8")); } catch { return { ok: false, code: "FTP-APPLY-TRANSITION-JSON" }; }
  // `plan.candidate` exists only for the first move into `verifying` (the planner bound it to the current HEAD and a passing
  // Verify evidence); every other transition replaces `state` and nothing else.
  const nextValue = { ...value, state: plan.to, ...(plan.candidate ? { candidate: plan.candidate } : {}) };
  const postBytes = Buffer.from(`${JSON.stringify(nextValue, null, 2)}\n`, "utf8");
  const postSha256 = sha256Bytes(postBytes);
  const mode = Number(preFile.identity.mode) & 0o777;
  return { ok: true, preSha256: preFile.sha256, postBytes, postSha256, mode };
}

export function runFeaturePackageApplyCommand(argv, deps) {
  const sub = "feature-package-apply";
  const parsed = parseFeaturePackageReadFlags(argv, FEATURE_PACKAGE_APPLY_FLAGS);
  if (!parsed.ok) return refuseFeaturePackageRead(sub, parsed.error);
  if (parsed.value.root === undefined) return refuseFeaturePackageRead(sub, 'argument "--root <dir>" is required');
  const root = resolve(parsed.value.root);
  let rootStat = null;
  try { rootStat = statSync(root); } catch { rootStat = null; }
  if (rootStat === null || !rootStat.isDirectory()) {
    return refuseFeaturePackageRead(sub, `argument "--root" does not name a readable directory: ${parsed.value.root}`);
  }
  const lock = acquireContinuityLock(root, FEATURE_PACKAGE_APPLY_LOCK_TOKEN, deps);
  if (!lock.ok) return refuseFeaturePackageRead(sub, `writer lock unavailable (${lock.code})`);
  try {
    // Deliberately unwired for autoRebindMutable (PHX-WP-AUTOREBIND-WRITEPATH-INVESTIGATE-
    // FINISH): wiring it here was tried and reverted after testing showed it defeats the
    // --plan-sha256 freshness/anti-tamper contract for ANY manifest with a mutable+authority
    // artifact (routinely the PRD/acceptance -- see feature-package-topology.mjs's own
    // PHX-WP-MUTABLE-ARTIFACT-AUTOREBIND note). An internal recompute that silently self-heals
    // a mutable digest cannot distinguish a routine edit from deliberate tampering, and the
    // caller's own preview digest (from feature-package-plan, which stays unwired) never
    // reflects the healed state either way -- so WRc (a routine drift between plan and apply
    // must still be refused) and WRg (a manually tampered digest must be refused, not silently
    // "corrected") both regressed when this was wired. autoRebindMutable remains a safe,
    // tested LIBRARY capability (planFeaturePackageTransition/planFeaturePackageReconcile,
    // feature-package-topology.mjs) for a deliberate, out-of-band invocation -- never
    // hardwired into a CLI write path that also consumes an approval-bound preview digest.
    const preview = buildFeaturePackageApplyPreview(parsed.value, deps);
    if (!preview.ok) return refuseFeaturePackageRead(sub, preview.error);
    const { manifest, kind, plan, planSha256, manifestBytes } = preview;
    const nextState = kind === "transition" ? plan.to : (parsed.value["next-state"] ?? "draft");

    const pending = loadFeaturePackageApplyJournal(root, deps);
    if (!pending.ok) return refuseFeaturePackageRead(sub, `a prior recovery journal is unreadable or tampered (${pending.code}); run feature-package-recover`);
    if (pending.journal !== null) {
      return refuseFeaturePackageRead(sub, `a recovery journal is already pending for ${pending.journal.manifestPath}; run feature-package-recover before retrying. Zero new mutation; recovery journal retained`);
    }

    const postimage = computeFeaturePackagePostimage(root, manifest, kind, plan, manifestBytes);
    if (!postimage.ok) return refuseFeaturePackageRead(sub, `the preimage drifted since the preview was recomputed (${postimage.code}); zero mutation`);

    const published = publishFeaturePackageApplyJournal(root, {
      planSha256, manifestPath: manifest, kind,
      preSha256: postimage.preSha256, postSha256: postimage.postSha256,
      postBytes: postimage.postBytes, mode: postimage.mode,
    }, deps);
    if (!published) return refuseFeaturePackageRead(sub, "journal prepare failed; zero mutation");
    if (deps.afterFeaturePackageApplyJournal?.() === false) {
      return refuseFeaturePackageRead(sub, "interrupted after journal preparation; recovery journal retained");
    }

    const target = join(root, manifest);
    const replace = deps.replaceFeaturePackageApplyFdContents ?? ((fd, bytes) => { ftruncateSync(fd, 0); let offset = 0; while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset, offset); fsyncSync(fd); });
    const rename = deps.renameFeaturePackageApply ?? renameSync;
    const sync = deps.syncFeaturePackageApplyDirectory ?? syncDirectory;
    const written = writeRebindFile(target, postimage.postBytes, postimage.mode, lock.ownerNonce, replace, rename, sync);
    if (!written.ok) return refuseFeaturePackageRead(sub, `manifest write failed (${written.code}); recovery journal retained`);
    if (deps.afterFeaturePackageApplyWrite?.() === false) {
      return refuseFeaturePackageRead(sub, "interrupted after manifest write; recovery journal retained");
    }

    const observed = physicalRebindFile(root, manifest);
    if (observed === null || observed.sha256 !== postimage.postSha256 || !observed.bytes.equals(postimage.postBytes)) {
      return refuseFeaturePackageRead(sub, "postimage readback did not match the predicted digest; recovery journal retained");
    }
    const revalidated = validateFeaturePackage(root, manifest);
    if (!revalidated.ok) {
      return refuseFeaturePackageRead(sub, `postimage failed package validation (${revalidated.findings.join("; ")}); recovery journal retained`);
    }

    const paths = featurePackageApplyPrivatePaths(root, deps);
    if (!retireFeaturePackageApplyJournal(paths)) {
      return refuseFeaturePackageRead(sub, "journal retirement is unresolved; recovery journal retained");
    }

    console.log(JSON.stringify({
      schema: FEATURE_PACKAGE_APPLY_SCHEMA,
      status: "applied",
      kind,
      manifest,
      from: kind === "transition" ? plan.from : "absent",
      to: nextState,
      planSha256,
      manifestSha256: postimage.postSha256,
    }, null, 2));
    return 0;
  } finally { psFacadeOps.releaseContinuityLock(lock); }
}

export const psFacadeOps = {};
