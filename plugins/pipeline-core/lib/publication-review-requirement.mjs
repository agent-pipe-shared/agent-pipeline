// SPDX-License-Identifier: SUL-1.0
/** Resolve the existing feature review duty from validated State and package evidence. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSyncClosed } from "./sync-process.mjs";
import { validateRigorHistory } from "./rigor-lifecycle.mjs";
import { derivePlanLifecycle } from "./plan-spec-state-v2.mjs";
import { evaluateMiniLowRiskCriticSkip } from "./critic-skip-decision.mjs";
import { featureRangeChangedPaths } from "./close-acceptance-record.mjs";
import { initialGreenfieldDecisionRecordTargets, initialGreenfieldMapTargets } from "./architecture-map-scaffold.mjs";

const RANK = Object.freeze({ mini: 0, feature: 1, epic: 2 });
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const COMMIT_SHA = /^[0-9a-f]{40}$/u;

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const safeRepoRelativePath = path => typeof path === "string" && path !== ""
  && !path.startsWith("/")
  && !path.split("/").some(part => part === "" || part === "." || part === "..")
  && !/[\\:\x00-\x1f]/u.test(path);
const safePath = path => safeRepoRelativePath(path) && path.startsWith("specs/");
const isOnboardingSurfacePath = path => typeof path === "string"
  && (path === ".claude/settings.json" || path.startsWith("architecture/")
    || path.startsWith("docs/adr/") || path.startsWith("project/architecture-decisions"));

/** `readSource` must read the exact candidate tree at publication; null means absent. */
export function resolvePublicationReviewRequirement(state, { rootDir, readSource, changedPaths, criticalZonesTouched } = {}) {
  if (!state || typeof state !== "object" || Array.isArray(state)) return { required: true, code: "REVIEW-STATE-UNAVAILABLE" };
  const featureId = state.activeFeature?.id ?? (Array.isArray(state.closedFeatures) ? state.closedFeatures.at(-1)?.id : null);
  if (typeof featureId !== "string" || !ID.test(featureId)) return { required: true, code: "REVIEW-FEATURE-UNAVAILABLE" };
  const read = readSource ?? (rootDir === undefined ? null : path => {
    if (!safePath(path)) return null;
    try { return readFileSync(join(rootDir, path)); } catch { return null; }
  });
  if (typeof read !== "function") return { required: true, code: "REVIEW-SOURCE-UNAVAILABLE" };
  let history;
  try { history = validateRigorHistory(state.rigorHistory); }
  catch { return { required: true, code: "REVIEW-RIGOR-HISTORY-INVALID" }; }
  const retained = history.filter(row => row.body.featureId === featureId).at(-1)?.body.observation.retainedProfile;
  if (retained !== undefined && !Object.hasOwn(RANK, retained)) return { required: true, code: "REVIEW-RETAINED-PROFILE-INVALID" };
  // A registered package has integer rigor 1 or 2, even for profile mini.
  // Malformed package bytes are unknown, and unknown never grants a waiver.
  let packageBytes;
  try { packageBytes = read(`specs/${featureId}/lifecycle.json`); }
  catch { return { required: true, code: "REVIEW-PACKAGE-UNAVAILABLE" }; }
  if (packageBytes !== null && packageBytes !== undefined) {
    try {
      const value = JSON.parse(Buffer.from(packageBytes).toString("utf8"));
      if (value?.feature?.id !== featureId || ![1, 2].includes(value?.feature?.rigor)) throw Error("package");
      return { required: true, code: "REVIEW-PACKAGE-REQUIRED" };
    } catch { return { required: true, code: "REVIEW-PACKAGE-INVALID" }; }
  }
  const submitted = state.planSubmission?.profile;
  if (submitted === undefined && retained === undefined) return { required: true, code: "REVIEW-PROFILE-UNAVAILABLE" };
  if (submitted !== undefined && !Object.hasOwn(RANK, submitted)) return { required: true, code: "REVIEW-PROFILE-INVALID" };
  if (retained !== undefined && RANK[retained] >= 1) return { required: true, code: "REVIEW-RETAINED-PROFILE-REQUIRED" };
  if (submitted === undefined) return { required: true, code: "REVIEW-APPROVAL-UNAVAILABLE" };
  if (RANK[submitted] >= 1) return { required: true, code: "REVIEW-PROFILE-REQUIRED" };
  const submission = state.planSubmission;
  if (!safePath(submission?.planPath) || !safePath(submission?.specPath)) return { required: true, code: "REVIEW-SOURCE-INVALID" };
  let plan, spec;
  try { plan = read(submission.planPath); spec = read(submission.specPath); }
  catch { return { required: true, code: "REVIEW-SOURCE-UNAVAILABLE" }; }
  const lifecycle = derivePlanLifecycle(state, {
    planSha256: plan == null ? null : sha256(plan),
    specSha256: spec == null ? null : sha256(spec),
  });
  if (!lifecycle.ok || lifecycle.approvalCurrent !== true || lifecycle.submissionCurrent !== true
    || state.planApproved !== true) return { required: true, code: "REVIEW-APPROVAL-UNAVAILABLE" };
  if (changedPaths !== undefined || criticalZonesTouched !== undefined) {
    const miniSkip = evaluateMiniLowRiskCriticSkip({
      profile: submitted,
      changedPaths: changedPaths ?? [],
      criticalZonesTouched: Boolean(criticalZonesTouched),
    });
    if (!miniSkip.skip) return { required: true, code: "REVIEW-MINI-CRITICAL-SURFACE-REQUIRED" };
  }
  return { required: false, code: "REVIEW-LOW-RIGOR" };
}

export function requiresPublicationReview(state, options) {
  return resolvePublicationReviewRequirement(state, options).required;
}

function resolveMiniApprovalCommit(rootDir, state, git) {
  if (typeof rootDir !== "string" || rootDir === "" || typeof git !== "function") return null;
  const candidates = [
    safeRepoRelativePath(state?.planApproval?.acceptedContract?.path) ? state.planApproval.acceptedContract.path : null,
    safePath(state?.planSubmission?.specPath) ? state.planSubmission.specPath : null,
    safePath(state?.planSubmission?.planPath) ? state.planSubmission.planPath : null,
  ];
  for (const anchorPath of candidates) {
    if (anchorPath === null) continue;
    const listed = git(["log", "--first-parent", "-n", "1", "--format=%H", "--", anchorPath]);
    const commitSha = String(listed?.stdout ?? "").trim();
    if (listed?.status === 0 && COMMIT_SHA.test(commitSha)) return commitSha;
  }
  return null;
}

function unmodifiedPipelineArchitecturePaths(rootDir, featureId, { state = null, runGit = null, rawChangedPaths = [] } = {}) {
  const excluded = new Set();
  const failedMaterializedTargets = new Set();
  if (typeof rootDir !== "string" || rootDir === "") return excluded;
  try {
    const receipt = JSON.parse(readFileSync(join(rootDir, "architecture", "design-materialization.json"), "utf8"));
    if (receipt?.schema === "pipeline.architecture-design-materialization.v1"
      && typeof featureId === "string" && featureId !== "" && receipt.featureId === featureId
      && Array.isArray(receipt.targets)) {
      excluded.add("architecture/design-materialization.json");
      excluded.add("project/architecture-decisions.compiled.json");
      for (const target of receipt.targets) {
        if (typeof target?.path !== "string" || typeof target?.sha256 !== "string") continue;
        if (target.path.split("/").some((part) => part === "" || part === "." || part === "..") || /[\\:\x00-\x1f]/u.test(target.path)) continue;
        try {
          if (sha256(readFileSync(join(rootDir, target.path))) === target.sha256) excluded.add(target.path);
          else failedMaterializedTargets.add(target.path);
        } catch { failedMaterializedTargets.add(target.path); /* missing target stays unexcluded */ }
      }
    }
  } catch { /* missing or invalid materialization receipt */ }
  for (const cls of ["fresh", "fresh-host-managed"]) {
    for (const seed of [...initialGreenfieldMapTargets(cls), ...initialGreenfieldDecisionRecordTargets(cls)]) {
      try {
        if (readFileSync(join(rootDir, seed.path), "utf8") === seed.bytes) excluded.add(seed.path);
      } catch { /* missing seed stays unexcluded */ }
    }
  }
  const git = runGit ?? ((args) => spawnSyncClosed("git", ["-C", rootDir, ...args], { encoding: "utf8", timeout: 15000 }));
  const approvalCommit = resolveMiniApprovalCommit(rootDir, state, git);
  if (approvalCommit !== null) {
    for (const p of new Set(Array.isArray(rawChangedPaths) ? rawChangedPaths : [])) {
      if (excluded.has(p) || failedMaterializedTargets.has(p) || !isOnboardingSurfacePath(p)) continue;
      const existed = git(["cat-file", "-e", `${approvalCommit}:${p}`]);
      if (existed?.status !== 0) continue;
      const unchanged = git(["diff", "--quiet", approvalCommit, "HEAD", "--", p]);
      if (unchanged?.status === 0) excluded.add(p);
    }
  }
  return excluded;
}

/**
 * Assess whether an active `mini` feature may close without a Critic packet.
 * Reads feature-range changed paths and calibration riskZones/criticalZones.
 */
export function assessMiniCloseCriticEligibility({ rootDir, state, featureId, runGit = null, criticalZonesTouched = false } = {}) {
  const profile = state?.planSubmission?.profile ?? null;
  if (profile !== "mini") {
    return {
      mini: false,
      changedPaths: [],
      criticalZonesTouched: Boolean(criticalZonesTouched),
      skipDecision: { skip: false, allowed: false, criticStatus: "required", reason: "profile-not-mini" },
      reviewRequirement: resolvePublicationReviewRequirement(state, { rootDir }),
    };
  }
  const id = featureId ?? state?.activeFeature?.id ?? null;
  const rawChangedPaths = id ? (featureRangeChangedPaths({ rootDir, featureId: id, runGit }) ?? []) : [];
  const excluded = unmodifiedPipelineArchitecturePaths(rootDir, id, { state, runGit, rawChangedPaths });
  const changedPaths = rawChangedPaths.filter((p) => !excluded.has(p));
  let zoneTouched = Boolean(criticalZonesTouched) || state?.continuity?.criticalZonesTouched === true;
  if (!zoneTouched && typeof rootDir === "string" && rootDir !== "") {
    try {
      const cal = JSON.parse(readFileSync(join(rootDir, "project", "pipeline.json"), "utf8"));
      const zones = Array.isArray(cal?.riskZones) ? cal.riskZones : (Array.isArray(cal?.criticalZones) ? cal.criticalZones : []);
      zoneTouched = zones.some((zone) => {
        const prefix = typeof zone === "string" ? zone : (zone?.path ?? zone?.prefix ?? "");
        const critical = typeof zone === "string" || zone?.critical !== false;
        return critical && typeof prefix === "string" && prefix !== "" && changedPaths.some((p) => p === prefix || p.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`));
      });
    } catch { /* no calibration riskZones */ }
  }
  const skipDecision = evaluateMiniLowRiskCriticSkip({ profile, changedPaths, criticalZonesTouched: zoneTouched });
  const reviewRequirement = resolvePublicationReviewRequirement(state, { rootDir, changedPaths, criticalZonesTouched: zoneTouched });
  return { mini: true, changedPaths, criticalZonesTouched: zoneTouched, skipDecision, reviewRequirement };
}
