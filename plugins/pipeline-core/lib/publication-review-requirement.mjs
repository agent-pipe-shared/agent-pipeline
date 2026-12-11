// SPDX-License-Identifier: SUL-1.0
/** Resolve the existing feature review duty from validated State and package evidence. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSyncClosed } from "./sync-process.mjs";
import { validateRigorHistory } from "./rigor-lifecycle.mjs";
import { derivePlanLifecycle } from "./plan-spec-state-v2.mjs";
import { evaluateMiniLowRiskCriticSkip, triggeredCriticPaths } from "./critic-skip-decision.mjs";
import { buildMiniCriticWaiverDisposition } from "./close-critic-disposition.mjs";
import { featureRangeChangedPaths } from "./close-acceptance-record.mjs";
import { initialGreenfieldDecisionRecordTargets, initialGreenfieldMapTargets } from "./architecture-map-scaffold.mjs";
import { BASELINE_BOUNDARY_POLICY_PATH, baselineBoundaryPolicy, parseArchitectureDesign } from "./architecture-design.mjs";

const RANK = Object.freeze({ mini: 0, feature: 1, epic: 2 });
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const COMMIT_SHA = /^[0-9a-f]{40}$/u;
const REPORT_ONLY_NON_RISK_RIGOR_TRIGGERS = new Set([
  "UNAVAILABLE_OR_UNKNOWN_INPUT:architectureProfile",
  "UNAVAILABLE_OR_UNKNOWN_INPUT:fitnessOutcomes",
  "UNAVAILABLE_OR_UNKNOWN_INPUT:interruptionLineage",
  "PLANNED_SURFACE_EXCEEDS_THRESHOLD",
  "SURFACE_EXPANSION",
  "DIFF_SIZE_EXCEEDED_THRESHOLD",
]);

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const safeRepoRelativePath = path => typeof path === "string" && path !== ""
  && !path.startsWith("/")
  && !path.split("/").some(part => part === "" || part === "." || part === "..")
  && !/[\\:\x00-\x1f]/u.test(path);
const safePath = path => safeRepoRelativePath(path) && path.startsWith("specs/");
const isOnboardingSurfacePath = path => typeof path === "string"
  && (path === ".claude/settings.json" || path.startsWith("architecture/")
    || path.startsWith("docs/adr/") || path.startsWith("project/architecture-decisions"));

function isVerifiedMiniPackage(value, featureId, state, read) {
  if (state.planSubmission?.profile !== "mini" || value.feature.rigor !== 1) return false;
  if (!Array.isArray(value.artifacts)) return false;
  if (value.artifacts.some((artifact) => typeof artifact?.path === "string" && /accepted-delivery-contract/u.test(artifact.path))) {
    return false;
  }
  const prefix = `specs/${featureId}/evidence/mini-plan-approval-`;
  const miniRecord = value.artifacts.find((artifact) => artifact?.class === "candidate-evidence"
    && typeof artifact?.path === "string"
    && artifact.path.startsWith(prefix)
    && artifact.path.endsWith(".json")
    && safePath(artifact.path)
    && /^[0-9a-f]{64}$/u.test(artifact.sha256 ?? ""));
  if (!miniRecord) return false;
  try {
    const miniRecordBytes = read(miniRecord.path);
    if (miniRecordBytes === null || miniRecordBytes === undefined) return false;
    if (sha256(miniRecordBytes) !== miniRecord.sha256) return false;
    const parsed = JSON.parse(Buffer.from(miniRecordBytes).toString("utf8"));
    return parsed?.schema === "pipeline.mini-plan-approval-record.v1"
      && parsed?.featureId === featureId
      && parsed?.submission?.profile === "mini";
  } catch { return false; }
}

function isReportOnlyNonRiskRigor(featureRows, submitted) {
  if (submitted !== "mini" || !Array.isArray(featureRows) || featureRows.length === 0) return false;
  const escalatedRows = featureRows.filter((row) => RANK[row.body?.observation?.retainedProfile] >= 1);
  return escalatedRows.length > 0 && escalatedRows.every((row) => {
    const observation = row.body?.observation;
    const triggers = observation?.derivation?.escalationTriggers;
    return observation?.mode === "report-only"
      && observation?.promotionAuthority === "unavailable-no-threshold-promotion-granted"
      && Array.isArray(triggers)
      && triggers.length > 0
      && triggers.every((trigger) => REPORT_ONLY_NON_RISK_RIGOR_TRIGGERS.has(trigger));
  });
}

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
  const featureRows = history.filter(row => row.body.featureId === featureId);
  const retained = featureRows.at(-1)?.body.observation.retainedProfile;
  if (retained !== undefined && !Object.hasOwn(RANK, retained)) return { required: true, code: "REVIEW-RETAINED-PROFILE-INVALID" };
  // A registered package has integer rigor 1 or 2, even for profile mini.
  // Malformed package bytes are unknown, and unknown never grants a waiver.
  let packageBytes;
  try { packageBytes = read(`specs/${featureId}/lifecycle.json`); }
  catch { return { required: true, code: "REVIEW-PACKAGE-UNAVAILABLE" }; }
  if (packageBytes !== null && packageBytes !== undefined) {
    let verifiedMini = false;
    try {
      const value = JSON.parse(Buffer.from(packageBytes).toString("utf8"));
      if (value?.feature?.id !== featureId || ![1, 2].includes(value?.feature?.rigor)) throw Error("package");
      verifiedMini = isVerifiedMiniPackage(value, featureId, state, read);
    } catch { return { required: true, code: "REVIEW-PACKAGE-INVALID" }; }
    if (!verifiedMini) return { required: true, code: "REVIEW-PACKAGE-REQUIRED" };
  }
  const submitted = state.planSubmission?.profile;
  if (submitted === undefined && retained === undefined) return { required: true, code: "REVIEW-PROFILE-UNAVAILABLE" };
  if (submitted !== undefined && !Object.hasOwn(RANK, submitted)) return { required: true, code: "REVIEW-PROFILE-INVALID" };
  if (retained !== undefined && RANK[retained] >= 1 && !isReportOnlyNonRiskRigor(featureRows, submitted)) {
    return { required: true, code: "REVIEW-RETAINED-PROFILE-REQUIRED" };
  }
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
  const accepted = safeRepoRelativePath(state?.planApproval?.acceptedContract?.path) ? state.planApproval.acceptedContract.path : null;
  if (accepted !== null) {
    const listed = git(["log", "--first-parent", "-n", "1", "--format=%H", "--", accepted]);
    const commitSha = String(listed?.stdout ?? "").trim();
    if (listed?.status === 0 && COMMIT_SHA.test(commitSha)) return commitSha;
  }
  const designPaths = [
    safePath(state?.planSubmission?.specPath) ? state.planSubmission.specPath : null,
    safePath(state?.planSubmission?.planPath) ? state.planSubmission.planPath : null,
  ].filter(Boolean);
  if (designPaths.length > 0) {
    const listed = git(["log", "--first-parent", "-n", "1", "--format=%H", "--", ...designPaths]);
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
      if (safePath(receipt.planPath)) {
        try {
          const design = parseArchitectureDesign(readFileSync(join(rootDir, receipt.planPath), "utf8"));
          const expectedPolicy = baselineBoundaryPolicy(design.modules, { rootDir });
          if (expectedPolicy !== null) {
            try {
              const actualPolicy = readFileSync(join(rootDir, BASELINE_BOUNDARY_POLICY_PATH), "utf8");
              if (actualPolicy === `${JSON.stringify(expectedPolicy, null, 2)}\n`) {
                excluded.add(BASELINE_BOUNDARY_POLICY_PATH);
              } else {
                failedMaterializedTargets.add(BASELINE_BOUNDARY_POLICY_PATH);
              }
            } catch { /* missing policy stays unexcluded */ }
          }
          const expectedInventory = `${JSON.stringify({
            schema: "pipeline.architecture-map-scaffold.v1",
            origin: "greenfield-bootstrap",
            status: "materialized",
            coverage: "designed",
            modules: design.modules.map((m) => m.id),
            designSource: receipt.planPath,
          }, null, 2)}\n`;
          try {
            const actualInventory = readFileSync(join(rootDir, "architecture/map/inventory.json"), "utf8");
            if (actualInventory === expectedInventory) {
              excluded.add("architecture/map/inventory.json");
            } else {
              const isGreenfieldSeed = ["fresh", "fresh-host-managed"].some((cls) =>
                initialGreenfieldMapTargets(cls).some((seed) => seed.path === "architecture/map/inventory.json" && seed.bytes === actualInventory));
              if (!isGreenfieldSeed) failedMaterializedTargets.add("architecture/map/inventory.json");
            }
          } catch { /* missing inventory stays unexcluded */ }
        } catch { /* unreadable or invalid PRD stays unexcluded */ }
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
  try {
    const discardedDir = join(rootDir, "docs", "adr", "discarded");
    for (const name of readdirSync(discardedDir)) {
      const match = /^draft-([a-z0-9][a-z0-9-]{0,63})\.json$/u.exec(name);
      if (!match) continue;
      const slug = match[1];
      const discardRel = `docs/adr/discarded/${name}`;
      const mdRel = `docs/adr/draft-${slug}.md`;
      const sidecarRel = `docs/adr/draft-${slug}.json`;
      try {
        const rec = JSON.parse(readFileSync(join(rootDir, discardRel), "utf8"));
        if (rec?.schema !== "pipeline.adr-draft-discard.v1" || rec.id !== `draft-${slug}`) continue;
        const mdBytes = readFileSync(join(rootDir, mdRel));
        const scBytes = readFileSync(join(rootDir, sidecarRel));
        const sc = JSON.parse(scBytes.toString("utf8"));
        if (sha256(mdBytes) === rec.markdownSha256 && sha256(scBytes) === rec.sidecarSha256 && sc?.status === "proposed") {
          excluded.add(discardRel);
          excluded.add(mdRel);
          excluded.add(sidecarRel);
        }
      } catch { /* unreadable or drifted discarded draft stays unexcluded */ }
    }
  } catch { /* no discarded ADR directory */ }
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
 * Emit a strictly non-blocking advisory recommending the `feature` profile when
 * `architecture/map/inventory.json` (or PRD architecture design) declares > 1 governed modules.
 */
export function miniMultiModuleAdvisory(rootDir, state = null) {
  if (typeof rootDir !== "string" || rootDir === "") return null;
  if (state !== null && state !== undefined && state?.planSubmission?.profile !== undefined && state.planSubmission.profile !== "mini") {
    return null;
  }
  let moduleCount = 0;
  const inventory = readJsonSafe(join(rootDir, "architecture", "map", "inventory.json"));
  if (Array.isArray(inventory?.modules)) moduleCount = Math.max(moduleCount, inventory.modules.length);
  const planPath = state?.planSubmission?.planPath ?? state?.activeFeature?.planPath;
  if (safeRepoRelativePath(planPath)) {
    try {
      const design = parseArchitectureDesign(readFileSync(join(rootDir, planPath), "utf8"));
      if (Array.isArray(design?.modules)) moduleCount = Math.max(moduleCount, design.modules.length);
    } catch { /* no readable PRD architecture design */ }
  }
  if (moduleCount <= 1) return null;
  return {
    code: "MINI-MULTI-MODULE-ADVISORY",
    nonBlocking: true,
    moduleCount,
    recommendedProfile: "feature",
    message: `Project declares ${moduleCount} governed modules under profile mini; recommend feature profile for multi-module work (non-blocking).`,
  };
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
      triggeredPaths: [],
      criticalZonesTouched: Boolean(criticalZonesTouched),
      skipDecision: { skip: false, allowed: false, criticStatus: "required", reason: "profile-not-mini" },
      waiverDisposition: null,
      reviewRequirement: resolvePublicationReviewRequirement(state, { rootDir }),
      advisory: null,
    };
  }
  const id = featureId ?? state?.activeFeature?.id ?? null;
  const rawChangedPaths = id ? (featureRangeChangedPaths({ rootDir, featureId: id, runGit }) ?? []) : [];
  const excluded = unmodifiedPipelineArchitecturePaths(rootDir, id, { state, runGit, rawChangedPaths });
  const changedPaths = rawChangedPaths.filter((p) => !excluded.has(p));
  const zoneMatchedPaths = [];
  if (typeof rootDir === "string" && rootDir !== "") {
    try {
      const cal = JSON.parse(readFileSync(join(rootDir, "project", "pipeline.json"), "utf8"));
      const zones = Array.isArray(cal?.riskZones) ? cal.riskZones : (Array.isArray(cal?.criticalZones) ? cal.criticalZones : []);
      for (const zone of zones) {
        const prefix = typeof zone === "string" ? zone : (zone?.path ?? zone?.prefix ?? "");
        const critical = typeof zone === "string" || zone?.critical !== false;
        if (!critical || typeof prefix !== "string" || prefix === "") continue;
        const normalizedPrefix = prefix.endsWith("/") ? prefix : `${prefix}/`;
        for (const p of changedPaths) {
          if (p === prefix || p.startsWith(normalizedPrefix)) {
            zoneMatchedPaths.push(String(p).replaceAll("\\", "/").replace(/^\.\//u, ""));
          }
        }
      }
    } catch { /* no calibration riskZones */ }
  }
  const zoneTouched = Boolean(criticalZonesTouched) || state?.continuity?.criticalZonesTouched === true || zoneMatchedPaths.length > 0;
  const skipDecision = evaluateMiniLowRiskCriticSkip({ profile, changedPaths, criticalZonesTouched: zoneTouched });
  const { triggers: pathTriggers, triggeredPaths: surfacePaths } = triggeredCriticPaths(changedPaths);
  const triggeredPaths = [...new Set([...surfacePaths, ...zoneMatchedPaths])].sort();
  const waiverDisposition = !skipDecision.skip
    ? buildMiniCriticWaiverDisposition({
      triggers: [...(skipDecision.triggers ?? pathTriggers), ...(zoneTouched ? ["critical-zones"] : [])],
      triggeredPaths,
    })
    : null;
  const reviewRequirement = resolvePublicationReviewRequirement(state, { rootDir, changedPaths, criticalZonesTouched: zoneTouched });
  return { mini: true, changedPaths, triggeredPaths, criticalZonesTouched: zoneTouched, skipDecision, waiverDisposition, reviewRequirement, advisory: miniMultiModuleAdvisory(rootDir, state) };
}

const POST_CLOSE_PUSH_SETUP_EXACT_PATHS = new Set([
  "project/pipeline.json",
  ".claude/pipeline.json",
  "project/pipeline.yaml",
  ".claude/pipeline.yaml",
  "project/pipeline-manifest.json",
  "project/push-threat-model.md",
  "project/pipeline-state.json",
  ".claude/pipeline-state.json",
  "docs/state.md",
]);

function isPostClosePushSetupPath(path, featureId = null) {
  if (!safeRepoRelativePath(path)) return false;
  if (POST_CLOSE_PUSH_SETUP_EXACT_PATHS.has(path)
    || path.startsWith("backlog/")
    || path.startsWith("evidence/")) return true;
  if (typeof featureId === "string" && ID.test(featureId)) {
    const prefix = `specs/${featureId}/`;
    if (path.startsWith(`${prefix}evidence/`)
      || path === `${prefix}lifecycle.json`
      || path === `${prefix}acceptance.md`
      || path === `${prefix}result.md`
      || path.startsWith(`audit-bundles/${featureId}/`)) return true;
  }
  return false;
}

function readJsonSafe(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export const SEALED_MINI_CRITIC_STATUSES = Object.freeze(["skipped-mini-low-risk", "waived-by-po-mini"]);

/**
 * Returns the sealed mini close criticStatus (`skipped-mini-low-risk` or `waived-by-po-mini`)
 * when a sealed local close matches `headCommit` and `headTree` directly, or carries forward
 * across post-close push-setup commits only; otherwise returns null.
 */
export function sealedMiniCloseStatus({ commonDir, headCommit, headTree, repoDir = null, runGit = null } = {}) {
  if (typeof commonDir !== "string" || commonDir === ""
    || typeof headCommit !== "string" || headCommit === ""
    || typeof headTree !== "string" || headTree === "") return null;
  const closeRoot = join(commonDir, "agent-pipeline", "publication-close");
  let lifecycles;
  try {
    lifecycles = readdirSync(closeRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .slice(0, 256);
  } catch {
    return null;
  }
  for (const lifecycle of lifecycles) {
    const lifecycleDir = join(closeRoot, lifecycle);
    const fv = readJsonSafe(join(lifecycleDir, "evidence", "final-verification.json"));
    if (fv?.schema !== "pipeline.close-final-verification.v1"
      || typeof fv.candidateOid !== "string" || fv.candidateOid === ""
      || typeof fv.candidateTree !== "string" || fv.candidateTree === ""
      || fv.verifyStatus !== "green"
      || fv.securityStatus !== "green"
      || !SEALED_MINI_CRITIC_STATUSES.includes(fv.criticStatus)) continue;
    const coord = readJsonSafe(join(lifecycleDir, "coordinator.json"));
    if (coord?.candidateOid !== fv.candidateOid
      || coord?.candidateTree !== fv.candidateTree
      || (coord?.phase !== "closed-local" && coord?.phase !== "delivered")) continue;
    if (fv.candidateOid === headCommit && fv.candidateTree === headTree) return fv.criticStatus;
    if (typeof repoDir === "string" && repoDir !== ""
      && COMMIT_SHA.test(fv.candidateOid)
      && COMMIT_SHA.test(headCommit)
      && fv.candidateOid !== headCommit) {
      const git = runGit ?? ((args) => spawnSyncClosed("git", ["-C", repoDir, ...args], { encoding: "utf8", timeout: 15000 }));
      if (git(["merge-base", "--is-ancestor", fv.candidateOid, headCommit])?.status !== 0) continue;
      const revTree = git(["rev-parse", "--verify", `${fv.candidateOid}^{tree}`]);
      if (revTree?.status !== 0 || String(revTree?.stdout ?? "").trim() !== fv.candidateTree) continue;
      const diff = git(["diff", "--name-only", `${fv.candidateOid}..${headCommit}`]);
      if (diff?.status !== 0) continue;
      const changed = String(diff?.stdout ?? "").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
      const closedFeatureId = typeof coord?.featureId === "string" ? coord.featureId : null;
      if (changed.length > 0 && changed.every((p) => isPostClosePushSetupPath(p, closedFeatureId))) return fv.criticStatus;
    }
  }
  return null;
}

/**
 * Checks whether a sealed local mini close (`skipped-mini-low-risk` or `waived-by-po-mini`)
 * matches `headCommit` and `headTree` directly, or carries forward across post-close push-setup commits only.
 */
export function hasSealedMiniLowRiskClose(options = {}) {
  return sealedMiniCloseStatus(options) !== null;
}
