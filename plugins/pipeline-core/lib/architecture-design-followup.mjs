// SPDX-License-Identifier: SUL-1.0
/** Follow-up architecture validation, mini additive growth/inheritance, and adopted-repo additive materialization (ADR-0130 D1/D2/D5a). */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { verifyAdoptionAuthority } from "./architecture-adoption-authority.mjs";
import { loadMapBundle, resolveModuleForPath } from "./architecture-module-inventory.mjs";
import { extractPlanningSurfacePaths as defaultExtractPlanningSurfacePaths } from "./architecture-entry-readiness.mjs";

const CONCEPT_MAP_TARGET = /^architecture\/map\/(?!index\.md$)[^/]+\.md$/u;
const OVERVIEW_TARGET = "architecture/map/overview.html";

export const GROWING_MODULE_LISTS = Object.freeze(["allowedDependencies", "publicContracts", "verificationEntryPoints"]);

export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function fail(code, field, expected, value) {
  const error = new Error(code);
  error.field = field;
  error.expected = expected;
  error.rejectedValue = typeof value === "string" && /^[A-Za-z0-9_./*-]{0,96}$/u.test(value) ? value : "[redacted]";
  throw error;
}

/** Growth must not create a loop: a module reaching itself through its allowedDependencies, directly or over other modules. */
export function hasDependencyCycle(modules) {
  const edges = new Map(modules.map((module) => [module.id, module.allowedDependencies]));
  const state = new Map();
  const visit = (id) => {
    if (state.get(id) === "done") return false;
    if (state.get(id) === "open") return true;
    state.set(id, "open");
    const loops = (edges.get(id) ?? []).some(visit);
    state.set(id, "done");
    return loops;
  };
  return [...edges.keys()].some(visit);
}

/**
 * K-13 predecessor module rule: for feature/epic (`allowOwnedPathsGrowth === false`), only `allowedDependencies`,
 * `publicContracts`, and `verificationEntryPoints` may grow additively. For mini (`allowOwnedPathsGrowth === true`),
 * `ownedPaths` may also grow strictly additively while keeping every earlier entry and all other fields unchanged.
 */
export function predecessorModuleKept(earlier, now, { allowOwnedPathsGrowth = false } = {}) {
  if (now === undefined || now === null || typeof now !== "object") return false;
  const growing = allowOwnedPathsGrowth ? [...GROWING_MODULE_LISTS, "ownedPaths"] : GROWING_MODULE_LISTS;
  const keys = new Set([...Object.keys(earlier), ...Object.keys(now)]);
  return [...keys].every((key) => (growing.includes(key)
    ? Array.isArray(earlier[key]) && Array.isArray(now[key]) && earlier[key].every((entry) => now[key].includes(entry))
    : stableJson(earlier[key]) === stableJson(now[key])));
}

export function additiveExtensionOf(root, predecessor, input, { allowOwnedPathsGrowth = false, bytes, hash, parseArchitectureDesign } = {}) {
  let earlier;
  try {
    const prd = bytes(root, predecessor.planPath);
    if (hash(prd) !== predecessor.planSha256) return false;
    earlier = parseArchitectureDesign(prd);
  } catch { return false; }
  const current = new Map(input.modules.map((module) => [module.id, module]));
  return earlier.modules.length > 0
    && earlier.modules.every((module) => predecessorModuleKept(module, current.get(module.id), { allowOwnedPathsGrowth }))
    && !hasDependencyCycle(input.modules);
}

/** Returns null when additive extension is valid, or `{ field, expected, rejectedValue }` naming the exact incompatibility. */
export function diagnoseAdditiveExtensionFailure(earlierModules, currentModules, { allowOwnedPathsGrowth = false } = {}) {
  if (!Array.isArray(earlierModules) || earlierModules.length === 0) {
    return { field: "modules", expected: "at least one predecessor module must remain present", rejectedValue: String(earlierModules?.length ?? 0) };
  }
  const current = new Map((Array.isArray(currentModules) ? currentModules : []).map((module) => [module.id, module]));
  const growing = allowOwnedPathsGrowth ? [...GROWING_MODULE_LISTS, "ownedPaths"] : GROWING_MODULE_LISTS;
  for (const earlier of earlierModules) {
    const now = current.get(earlier.id);
    if (!now || typeof now !== "object") {
      return {
        field: "modules",
        expected: `every predecessor module must remain present (removed module: ${earlier.id})`,
        rejectedValue: earlier.id,
      };
    }
    const keys = new Set([...Object.keys(earlier), ...Object.keys(now)]);
    for (const key of keys) {
      if (growing.includes(key)) {
        if (!Array.isArray(earlier[key]) || !Array.isArray(now[key])) {
          return {
            field: `modules[${earlier.id}].${key}`,
            expected: `predecessor module ${earlier.id}.${key} must remain an array`,
            rejectedValue: earlier.id,
          };
        }
        const dropped = earlier[key].filter((entry) => !now[key].includes(entry));
        if (dropped.length > 0) {
          return {
            field: `modules[${earlier.id}].${key}`,
            expected: `predecessor module ${earlier.id} may only grow ${key} additively (cannot drop: ${dropped.join(", ")})`,
            rejectedValue: String(dropped[0]),
          };
        }
      } else if (stableJson(earlier[key]) !== stableJson(now[key])) {
        return {
          field: `modules[${earlier.id}].${key}`,
          expected: key === "ownedPaths"
            ? `predecessor module ${earlier.id}.ownedPaths must remain unchanged for non-mini profiles (K-13)`
            : `predecessor module ${earlier.id}.${key} must remain equal to predecessor`,
          rejectedValue: typeof now[key] === "string" ? now[key] : earlier.id,
        };
      }
    }
  }
  if (hasDependencyCycle(currentModules)) {
    return {
      field: "modules.allowedDependencies",
      expected: "module dependency graph must remain acyclic (dependency cycle detected)",
      rejectedValue: "cycle",
    };
  }
  return null;
}

/**
 * ADR-0130 Decision 2: when a follow-up mini feature inherits a closed predecessor, the active feature's `planPath`
 * (and `taskScope === activePlanPath`) is covered if the predecessor's `disposition.scope` covered its own `planPath` or `specs/`.
 * Any non-planPath `taskScope` outside `disposition.scope` remains uncovered.
 */
export function miniInheritanceScopeCovers(predecessorInput, predecessorPlanPath, activePlanPath, taskScope, coversFn) {
  const scope = predecessorInput?.disposition?.scope;
  if (!Array.isArray(scope)) {
    return { ok: false, uncovered: [activePlanPath, ...(taskScope ? [taskScope] : [])].filter(Boolean) };
  }
  const planInherited = (typeof predecessorPlanPath === "string" && coversFn(scope, predecessorPlanPath))
    || coversFn(scope, "specs/");
  const required = [
    ...(planInherited ? [] : [activePlanPath]),
    "architecture/map/index.md",
    "architecture/fitness-model.json",
    "architecture/baseline.json",
    ...(predecessorInput.implementationSurface ?? []),
    ...(taskScope && !(planInherited && taskScope === activePlanPath) ? [taskScope] : []),
  ].filter(Boolean);
  const uncovered = required.filter((path) => !coversFn(scope, path));
  return { ok: uncovered.length === 0, uncovered };
}

/**
 * ADR-0130 Decision 5a: validates an additive `pipeline-architecture-design` block on an adopted repository
 * (`architecture/adoption-state.json` present, `architecture/design-materialization.json` absent) against the existing
 * physical map & fitness model, preserving existing `architecture/baseline.json` byte-for-byte untouched.
 */
export function inspectAdoptedAdditiveDesign({
  root,
  input,
  profile,
  architectureDesignTargets,
  physical,
  bytes,
  hash,
  json,
  splitConceptNotes,
  architectureOverview,
  renderArchitectureOverview,
}) {
  const bundle = loadMapBundle(root);
  if (!bundle.ok || !Array.isArray(bundle.modules) || bundle.modules.length === 0) {
    fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", "architecture/map",
      "existing architecture/map/ bundle must be valid and non-empty for adopted additive materialization",
      bundle.errors?.[0] ?? "invalid-map");
  }
  let existingFitness;
  try {
    existingFitness = JSON.parse(bytes(root, "architecture/fitness-model.json"));
  } catch {
    fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", "architecture/fitness-model.json",
      "existing architecture/fitness-model.json must be readable JSON", "unreadable");
  }
  if (!existingFitness || typeof existingFitness !== "object" || Array.isArray(existingFitness)) {
    fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", "architecture/fitness-model.json",
      "existing architecture/fitness-model.json must be a JSON object", "invalid");
  }
  const existingModules = bundle.modules.map((m) => ({
    id: m.id,
    responsibility: m.responsibility,
    nonResponsibilities: m.nonResponsibilities ?? [],
    ownedPaths: m.ownedPaths ?? [],
    publicContracts: m.publicContracts ?? [],
    allowedDependencies: m.allowedDependencies ?? [],
    authorityEffects: m.authorityEffects ?? [],
    verificationEntryPoints: m.verificationEntryPoints ?? [],
    adrReferences: m.adrReferences ?? [],
    ...(m.kind === undefined ? {} : { kind: m.kind }),
  }));
  const extFailure = diagnoseAdditiveExtensionFailure(existingModules, input.modules, {
    allowOwnedPathsGrowth: profile === "mini",
  });
  if (extFailure !== null) {
    fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", extFailure.field, extFailure.expected, extFailure.rejectedValue);
  }
  const prevBudgets = existingFitness.sizeBudgets;
  const nextBudgets = input.fitnessModel.sizeBudgets;
  if (prevBudgets && typeof prevBudgets === "object" && !Array.isArray(prevBudgets)) {
    for (const [key, prevVal] of Object.entries(prevBudgets)) {
      if (!nextBudgets || !Object.hasOwn(nextBudgets, key)) {
        fail("ARCHITECTURE-DESIGN-FITNESS-MISMATCH", `fitnessModel.sizeBudgets.${key}`,
          `must preserve existing sizeBudgets.${key} (<= ${prevVal})`, "missing");
      }
      if (nextBudgets[key] > prevVal) {
        fail("ARCHITECTURE-DESIGN-FITNESS-MISMATCH", `fitnessModel.sizeBudgets.${key}`,
          `cannot weaken existing sizeBudgets.${key} (must be <= ${prevVal})`, String(nextBudgets[key]));
      }
    }
  }
  const prevCrossings = Array.isArray(existingFitness.allowedBoundaryCrossings) ? existingFitness.allowedBoundaryCrossings : [];
  const nextCrossings = Array.isArray(input.fitnessModel.allowedBoundaryCrossings) ? input.fitnessModel.allowedBoundaryCrossings : [];
  const nextCrossingSet = new Set(nextCrossings.map((entry) => stableJson(entry)));
  for (const entry of prevCrossings) {
    if (!nextCrossingSet.has(stableJson(entry))) {
      fail("ARCHITECTURE-DESIGN-FITNESS-MISMATCH", "fitnessModel.allowedBoundaryCrossings",
        "must preserve all existing allowedBoundaryCrossings entries", typeof entry === "string" ? entry : "missing-entry");
    }
  }
  if (stableJson(existingFitness.antiFragmentationPolicy) !== stableJson(input.fitnessModel.antiFragmentationPolicy)) {
    fail("ARCHITECTURE-DESIGN-FITNESS-MISMATCH", "fitnessModel.antiFragmentationPolicy",
      "must preserve existing antiFragmentationPolicy", "changed");
  }
  const baselineExists = existsSync(physical(root, "architecture/baseline.json"));
  let targets = architectureDesignTargets(input);
  if (baselineExists) targets = targets.filter((target) => target.path !== "architecture/baseline.json");
  let anyPreservedNotes = false;
  const updated = targets.map((target) => {
    const absPath = physical(root, target.path);
    if (!existsSync(absPath)) return target;
    const diskBytes = bytes(root, target.path);
    let nextBytes = target.bytes;
    if (CONCEPT_MAP_TARGET.test(target.path)) {
      const split = splitConceptNotes(diskBytes);
      if (split.hasNotes) {
        nextBytes = `${target.bytes}${split.notes}`;
        anyPreservedNotes = true;
      }
    }
    return { ...target, bytes: nextBytes, preimageSha256: hash(diskBytes) };
  });
  if (anyPreservedNotes) {
    const indexTarget = updated.find((target) => target.path === "architecture/map/index.md");
    const overviewIdx = updated.findIndex((target) => target.path === OVERVIEW_TARGET);
    if (indexTarget && overviewIdx !== -1) {
      const digest = createHash("sha256");
      digest.update("index\0");
      digest.update(indexTarget.bytes);
      const conceptSources = new Map();
      for (const module of [...input.modules].sort((a, b) => a.id.localeCompare(b.id))) {
        const source = updated.find((target) => target.path === `architecture/map/${module.id}.md`)?.bytes ?? "";
        digest.update(`${module.id}\0`);
        digest.update(source);
        conceptSources.set(module.id, source);
      }
      updated[overviewIdx] = {
        ...updated[overviewIdx],
        bytes: renderArchitectureOverview(input.modules.map((m) => ({ ...m, type: "Governed Module" })), conceptSources, digest.digest("hex")),
      };
    }
  }
  for (const target of updated) physical(root, target.path);
  return { targets: updated, receiptTargets: targets, adoptedBaselinePreserved: baselineExists, json, architectureOverview };
}

/**
 * ADR-0130 Decision 5c: returns true iff a closed/discarded predecessor `design-materialization.json` receipt
 * is cryptographically superseded by a newer PO-signed `architecture/adoption-state.json` (`approved-scoped` or `partial`)
 * whose bound candidate commit is an ancestor of HEAD and already contained the exact predecessor receipt.
 */
export function isDesignReceiptSupersededByAdoption(root, state, receipt, { now = new Date() } = {}) {
  try {
    if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)
      || receipt.schema !== "pipeline.architecture-design-materialization.v1"
      || typeof receipt.featureId !== "string" || receipt.featureId.trim().length === 0
      || typeof receipt.designSha256 !== "string" || typeof receipt.planSha256 !== "string"
      || !Array.isArray(receipt.targets)) {
      return false;
    }
    if (!state || typeof state !== "object" || Array.isArray(state)) return false;
    if (receipt.featureId === state.activeFeature?.id) return false;
    const hasFeature = (list) => Array.isArray(list) && list.some((entry) => entry?.id === receipt.featureId);
    if (!hasFeature(state.closedFeatures) && !hasFeature(state.discardedFeatures)) return false;

    const resolvedRoot = resolve(root);
    if (lstatSync(resolvedRoot).isSymbolicLink()) return false;
    const realRoot = realpathSync(resolvedRoot);
    const archDir = join(resolvedRoot, "architecture");
    const archStat = lstatSync(archDir);
    if (!archStat.isDirectory() || archStat.isSymbolicLink() || realpathSync(archDir) !== join(realRoot, "architecture")) return false;
    const adoptionPath = join(archDir, "adoption-state.json");
    const fileStat = lstatSync(adoptionPath);
    if (!fileStat.isFile() || fileStat.isSymbolicLink() || realpathSync(adoptionPath) !== join(realRoot, "architecture", "adoption-state.json")) {
      return false;
    }

    const parsed = JSON.parse(readFileSync(adoptionPath, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.schema !== "pipeline.adoption-state.v1") return false;
    if (parsed.state !== "approved-scoped" && parsed.state !== "partial") return false;

    if (parsed.expiresAt || parsed.reviewDate) {
      const nowDate = now instanceof Date ? now : new Date(now);
      const expDate = new Date([parsed.expiresAt, parsed.reviewDate].filter(Boolean).sort()[0]);
      if (!Number.isFinite(nowDate.getTime()) || !Number.isFinite(expDate.getTime()) || nowDate.getTime() >= expDate.getTime()) {
        return false;
      }
    }

    const authority = parsed.authority;
    const subject = authority?.request?.subject;
    if (!authority || typeof authority !== "object" || !subject || typeof subject !== "object") return false;
    const parsedScope = Array.isArray(parsed.scope) ? parsed.scope : [parsed.scope];
    if (subject.decision !== parsed.state
      || JSON.stringify(subject.scope) !== JSON.stringify(parsedScope)
      || subject.rationale !== parsed.rationale
      || subject.decidedAt !== parsed.decidedAt
      || subject.expiresAt !== (parsed.expiresAt ?? null)
      || subject.reviewDate !== (parsed.reviewDate ?? null)
      || subject.decisionRef !== (parsed.decisionRef ?? null)) {
      return false;
    }

    const checked = verifyAdoptionAuthority({
      rootDir: resolvedRoot,
      request: authority.request,
      proof: authority.proof,
      chatApproval: authority.humanApproval,
    });
    if (!checked?.ok || checked.mode !== authority.mode) return false;

    const adoptCommit = subject.candidate?.commit;
    if (typeof adoptCommit !== "string" || !/^[a-f0-9]{40,64}$/u.test(adoptCommit)) return false;
    const ancestor = spawnSync("git", ["-C", resolvedRoot, "merge-base", "--is-ancestor", adoptCommit, "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 4_000,
    });
    if (ancestor.error || ancestor.status !== 0) return false;
    const shown = spawnSync("git", ["-C", resolvedRoot, "show", `${adoptCommit}:architecture/design-materialization.json`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 4_000,
    });
    if (shown.error || shown.status !== 0) return false;
    const atCommit = JSON.parse(shown.stdout);
    if (!atCommit || typeof atCommit !== "object" || Array.isArray(atCommit)
      || atCommit.schema !== "pipeline.architecture-design-materialization.v1"
      || atCommit.featureId !== receipt.featureId
      || atCommit.designSha256 !== receipt.designSha256
      || atCommit.planSha256 !== receipt.planSha256
      || JSON.stringify(atCommit.targets) !== JSON.stringify(receipt.targets)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * ADR-0130 Decision 1 & 5a: pre-signature draft validation for follow-up features (`design-materialization.json` present)
 * and adopted repositories (`adoption-state.json` present with explicit design block). Returns `null` when fresh-scaffold
 * checking should run instead.
 */
export function inspectFollowupArchitectureDesignDraft({ root, planPath, prd, profile, requireBlockOnReceipt = true, helpers }) {
  const {
    parseArchitectureDesign, requireScopeCoverage, requireModuleChecks,
    architectureDesignTargets, replaceOverRecorded, driftedDesignTargets,
    selectedArchitectureState, physical, bytes, hash, json, covers,
    splitConceptNotes, architectureOverview, renderArchitectureOverview,
    architectureDesignFailureCode, extractPlanningSurfacePaths,
  } = helpers;
  const receiptRel = "architecture/design-materialization.json";
  const hasReceipt = existsSync(physical(root, receiptRel));
  const hasAdoption = existsSync(physical(root, "architecture/adoption-state.json"));
  const hasBlock = /^```pipeline-architecture-design\r?\n/mu.test(prd);

  if (!hasReceipt && !(hasAdoption && hasBlock)) return null;

  const validateAdoptedBlock = () => {
    const design = parseArchitectureDesign(prd);
    requireScopeCoverage(design, planPath, null);
    requireModuleChecks(design, root);
    inspectAdoptedAdditiveDesign({
      root, input: design, profile, architectureDesignTargets,
      physical, bytes, hash, json, splitConceptNotes, architectureOverview, renderArchitectureOverview,
    });
    return { ok: true, required: true, design, prdPath: planPath };
  };

  try {
    if (!hasReceipt && hasAdoption && hasBlock) return validateAdoptedBlock();

    const selection = selectedArchitectureState(root);
    const state = JSON.parse(bytes(root, selection.state));
    const activeFeatureId = state.activeFeature?.id ?? null;
    let predecessor = null;
    try { predecessor = JSON.parse(bytes(root, receiptRel)); } catch {
      fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", receiptRel, "valid pipeline.architecture-design-materialization.v1 JSON", "unparseable");
    }
    if (!predecessor || typeof predecessor !== "object" || predecessor.schema !== "pipeline.architecture-design-materialization.v1") {
      fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", receiptRel, "schema pipeline.architecture-design-materialization.v1", String(predecessor?.schema ?? "invalid"));
    }
    if (hasAdoption && isDesignReceiptSupersededByAdoption(root, state, predecessor)) {
      return hasBlock ? validateAdoptedBlock() : { ok: true, required: false };
    }

    if (hasBlock) {
      const design = parseArchitectureDesign(prd);
      requireScopeCoverage(design, planPath, null);
      requireModuleChecks(design, root);
      const rawTargets = architectureDesignTargets(design);
      const targets = predecessor.adoptedBaselinePreserved === true
        ? rawTargets.filter((target) => target.path !== "architecture/baseline.json")
        : rawTargets;
      const designSha256 = hash(json(design));
      const targetDigests = targets.map((target) => ({ path: target.path, sha256: hash(target.bytes) }));

      if (predecessor.featureId === activeFeatureId) {
        if (predecessor.planPath !== planPath || !Array.isArray(predecessor.targets)) {
          fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", receiptRel, `receipt matching active feature planPath ${planPath}`, String(predecessor.planPath ?? "missing"));
        }
        if (predecessor.designSha256 === designSha256 && JSON.stringify(predecessor.targets) === JSON.stringify(targetDigests)) {
          if (driftedDesignTargets(root, targets).length > 0) {
            fail("ARCHITECTURE-DESIGN-ARTIFACT-DRIFT", "architecture/map", "materialized targets must match recorded receipt without drift", "drifted");
          }
        } else {
          replaceOverRecorded(root, predecessor, targets, design.modules);
        }
        return { ok: true, required: true, design, prdPath: planPath };
      }

      const inClosed = Array.isArray(state.closedFeatures) && state.closedFeatures.some((entry) => entry?.id === predecessor.featureId);
      const inDiscarded = !inClosed && Array.isArray(state.discardedFeatures) && state.discardedFeatures.some((entry) => entry?.id === predecessor.featureId);
      if (!inClosed && !inDiscarded) {
        fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", receiptRel, "receipt must belong to the active feature, a closed predecessor, or a discarded predecessor", String(predecessor.featureId ?? "missing"));
      }
      const equalDesign = predecessor.designSha256 === designSha256 && JSON.stringify(predecessor.targets) === JSON.stringify(targetDigests);
      if (equalDesign) {
        if (driftedDesignTargets(root, targets).length > 0) {
          fail("ARCHITECTURE-DESIGN-ARTIFACT-DRIFT", "architecture/map", "materialized targets must match recorded receipt without drift", "drifted");
        }
        return { ok: true, required: true, design, prdPath: planPath };
      }
      if (inClosed) {
        let earlier = null;
        try {
          if (typeof predecessor.planPath !== "string") throw new Error("missing");
          const predPrd = bytes(root, predecessor.planPath);
          if (hash(predPrd) !== predecessor.planSha256) throw new Error("digest");
          earlier = parseArchitectureDesign(predPrd);
        } catch {
          fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", predecessor.planPath ?? receiptRel, "intact closed predecessor PRD matching receipt planSha256", predecessor.planPath ?? "missing");
        }
        const extFailure = diagnoseAdditiveExtensionFailure(earlier.modules, design.modules, {
          allowOwnedPathsGrowth: profile === "mini",
        });
        if (extFailure !== null) fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", extFailure.field, extFailure.expected, extFailure.rejectedValue);
        replaceOverRecorded(root, predecessor, targets, design.modules);
        return { ok: true, required: true, design, prdPath: planPath };
      }
      let lineageIntact = false;
      try {
        lineageIntact = typeof predecessor.planPath === "string" && hash(bytes(root, predecessor.planPath)) === predecessor.planSha256;
      } catch { lineageIntact = false; }
      if (!lineageIntact) {
        fail("ARCHITECTURE-DESIGN-RECEIPT-STALE", predecessor.planPath ?? receiptRel, "intact discarded predecessor PRD matching receipt planSha256", predecessor.planPath ?? "missing");
      }
      replaceOverRecorded(root, predecessor, targets, design.modules);
      return { ok: true, required: true, design, prdPath: planPath };
    }

    if (profile === undefined) return { ok: true, required: false };
    if (profile === "feature" || profile === "epic") {
      return requireBlockOnReceipt
        ? { ok: false, required: true, code: "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED", prdPath: planPath }
        : { ok: true, required: false };
    }
    if (profile === "mini") {
      const inClosed = typeof predecessor.featureId === "string" && predecessor.featureId !== activeFeatureId
        && Array.isArray(state.closedFeatures) && state.closedFeatures.some((entry) => entry?.id === predecessor.featureId);
      if (!inClosed) {
        return { ok: false, required: true, code: "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED", prdPath: planPath };
      }
      let predecessorInput;
      try {
        const predPrd = bytes(root, predecessor.planPath);
        if (hash(predPrd) !== predecessor.planSha256) throw new Error("digest");
        predecessorInput = parseArchitectureDesign(predPrd);
        const rawTargets = architectureDesignTargets(predecessorInput);
        const predTargets = predecessor.adoptedBaselinePreserved === true
          ? rawTargets.filter((target) => target.path !== "architecture/baseline.json")
          : rawTargets;
        if (hash(json(predecessorInput)) !== predecessor.designSha256
          || JSON.stringify(predTargets.map((target) => ({ path: target.path, sha256: hash(target.bytes) }))) !== JSON.stringify(predecessor.targets)) {
          throw new Error("receipt");
        }
        if (driftedDesignTargets(root, predTargets).length > 0) {
          return { ok: false, required: true, code: "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT", prdPath: planPath };
        }
      } catch {
        return { ok: false, required: true, code: "ARCHITECTURE-DESIGN-RECEIPT-STALE", prdPath: planPath };
      }
      const coverage = miniInheritanceScopeCovers(predecessorInput, predecessor.planPath, planPath, planPath, covers);
      if (!coverage.ok) {
        const shown = [...new Set(coverage.uncovered)].slice(0, 6).map((p) => String(p).slice(0, 96));
        fail("ARCHITECTURE-DESIGN-SCOPE-MISMATCH", "disposition.scope",
          `disposition.scope must cover every required path; not covered: ${shown.join(", ")}`, shown[0]);
      }
      const surfacePaths = (extractPlanningSurfacePaths ?? defaultExtractPlanningSurfacePaths)(root, prd);
      const nonSpecPaths = surfacePaths.filter((p) => !p.startsWith("specs/"));
      for (const p of nonSpecPaths) {
        if (!covers(predecessorInput.disposition.scope, p)) {
          fail("ARCHITECTURE-DESIGN-SCOPE-MISMATCH", "disposition.scope",
            `predecessor disposition.scope does not cover ${p}; add a pipeline-architecture-design block or run prepare-mini-plan`, p);
        }
        if (!resolveModuleForPath(p, predecessorInput.modules)) {
          fail("ARCHITECTURE-DESIGN-SURFACE-INVALID", "implementationSurface",
            `path ${p} is not owned by any predecessor module; add a pipeline-architecture-design block or run prepare-mini-plan`, p);
        }
      }
      return {
        ok: true,
        required: false,
        inheritedFrom: { featureId: predecessor.featureId, planPath: predecessor.planPath, designSha256: predecessor.designSha256 },
        prdPath: planPath,
      };
    }
    return { ok: true, required: false };
  } catch (error) {
    const code = architectureDesignFailureCode(error);
    return {
      ok: false,
      required: true,
      code,
      prdPath: planPath,
      ...(error?.field && code === error.message ? { field: error.field, expected: error.expected, rejectedValue: error.rejectedValue } : {}),
    };
  }
}
