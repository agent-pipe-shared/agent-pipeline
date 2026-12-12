// SPDX-License-Identifier: SUL-1.0
/**
 * Architecture adoption state, demand, proposal and decision of scripts/architecture-adoption.mjs (candidate 33, layering slice C33-L3AR2):
 * every declaration except the scratch-out helpers and the CLI, moved here byte-identically (PIPELINE_STATE_SCRIPT gains `export` and its
 * URL is rebased to scripts/pipeline-state.mjs, a path constant, not an import) so that lib files no longer import the script. The script
 * imports from this file, re-exports every name it exported before and keeps the scratch-out helpers and the CLI.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadBaseline } from "./architecture-fitness-baseline.mjs";
import { validateAgainstSchema } from "./schema-lite.mjs";
const stateSchema = JSON.parse(fs.readFileSync(new URL("../schemas/pipeline.adoption-state.v1.json", import.meta.url), "utf8"));
import { inspectArchitectureDesign, inspectClosedFeatureArchitecture } from "./architecture-design.mjs";
const proposalSchema = JSON.parse(fs.readFileSync(new URL("../schemas/pipeline.adoption-proposal.v1.json", import.meta.url), "utf8"));
import {
  buildAdoptionSubject,
  prepareAdoptionAuthority,
  verifyAdoptionAuthority,
  atomicWriteAdoptionState,
  scopeValue,
  withClass9RequiredScope,
  loadAdoptionMap,
} from "./architecture-adoption-authority.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(__dirname, "../../..");

export const SCHEMA_ADOPTION_STATE = "pipeline.adoption-state.v1";
export const SCHEMA_ADOPTION_PROPOSAL = "pipeline.adoption-proposal.v1";

export const STATE_ADOPTION_REQUIRED = "adoption-required";
export const STATE_APPROVED_SCOPED = "approved-scoped";
export const STATE_DEFERRED = "deferred";
export const STATE_PARTIAL = "partial";
/** Not a stored state: an approved greenfield design package awaiting `pipeline-state.mjs materialize-architecture`. */
export const STATE_MATERIALIZATION_REQUIRED = "materialization-required";
export const PIPELINE_STATE_SCRIPT = fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url));

/** C20 w252 (G20-5): the adoption route is for existing repositories; refuse it while an approved design awaits materialization. */
export function greenfieldMaterializationPending(rootDir, deps = {}) {
  try {
    const design = (deps.inspectArchitectureDesign ?? inspectArchitectureDesign)(rootDir);
    return design.ok === true && design.status === "materialization-required";
  } catch {
    return false;
  }
}

/** Codex greenfield report: a map updated on purpose after the design must not read as "this repository has no architecture". */
export function adoptionRequiredRationale(closedCode, driftedTargets = []) {
  // R11: which files, and whether each was committed after the design (a deliberate update reads like this) or exists only in the working tree. `change` is measured; what it means stays the reader's call.
  const named = (change, words) => { const paths = driftedTargets.filter((target) => target.change === change).map((target) => target.path); return paths.length === 0 ? "" : ` ${words}: ${paths.join(", ")}.`; };
  if (closedCode === "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT") return `The architecture map no longer matches the closed feature's approved design, so that design no longer stands as this repository's baseline. A deliberate map update after the design ends up here too.${named("committed", "Committed after the design")}${named("working-tree-only", "Changed only in the working tree")} This finding stops neither the closed feature's close nor its push. The next feature needs its own approved design in force; compare architecture/design-materialization.json with the map when writing it.`;
  return "No architecture baseline or adoption decision exists for this repository";
}

function contractExists(rootDir, contractPath) {
  const directoryGlob = typeof contractPath === "string" && contractPath.endsWith("/**");
  const relativePath = directoryGlob ? contractPath.slice(0, -3) : contractPath;
  return fs.existsSync(path.join(rootDir, relativePath));
}

// Shipped validation: never depend on a source checkout's root schemas.
function validateState(state) {
  const validation = validateAgainstSchema(state, stateSchema);
  if (!validation.valid) throw new Error(`ADOPTION-STATE-INVALID: ${validation.errors.join("; ")}`);
  const keys = ["schema", "state", "scope", "decidedAt", "expiresAt", "reviewDate", "decisionRef", "rationale", "coverageClass", "confidence", "by", "authority"];
  if (!state || state.schema !== SCHEMA_ADOPTION_STATE || Object.keys(state).some(key => !keys.includes(key)) || ![STATE_APPROVED_SCOPED, STATE_DEFERRED, STATE_PARTIAL].includes(state.state) || typeof state.by !== "string" || !state.by.trim() || state.coverageClass !== "evaluated" || state.confidence !== "measured") throw new Error("ADOPTION-STATE-INVALID");
  scopeValue(state.scope);
}

/**
 * Resolves the current repository adoption state from architecture/adoption-state.json
 * or evaluates baseline presence. Returns 'adoption-required' if no baseline/decision exists.
 * Re-raises adoption-required if a deferred state has expired.
 */
export function resolveAdoptionState(rootDir = DEFAULT_ROOT, now = new Date()) {
  const design = inspectArchitectureDesign(rootDir);
  if (design.ok && design.status === "materialized") return {
    schema: SCHEMA_ADOPTION_STATE, state: STATE_APPROVED_SCOPED, scope: design.scope,
    decidedAt: null, expiresAt: null, reviewDate: null,
    decisionRef: "approved-design-package:" + design.receipt.designSha256,
    rationale: design.input.disposition.rationale, coverageClass: "evaluated", confidence: "measured",
  };
  const statePath = path.join(rootDir, "architecture/adoption-state.json");
  if (fs.existsSync(statePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (parsed.state !== STATE_ADOPTION_REQUIRED) {
        validateState(parsed);
        const authority = parsed.authority;
        if (!authority || !authority.request || !authority.request.subject) {
          return { schema: SCHEMA_ADOPTION_STATE, state: STATE_ADOPTION_REQUIRED, scope: null, rationale: "Adoption authority proof is missing", coverageClass: "unavailable", confidence: "estimated", authorityError: "ADOPTION-AUTHORITY-MISSING" };
        }
        const subject = authority.request.subject;
        const expected = { decision: parsed.state, scope: parsed.scope, rationale: parsed.rationale, decidedAt: parsed.decidedAt, expiresAt: parsed.expiresAt, reviewDate: parsed.reviewDate, decisionRef: parsed.decisionRef };
        if (subject.decision !== expected.decision || JSON.stringify(subject.scope) !== JSON.stringify(Array.isArray(expected.scope) ? expected.scope : [expected.scope]) || subject.rationale !== expected.rationale || subject.decidedAt !== expected.decidedAt || subject.expiresAt !== expected.expiresAt || subject.reviewDate !== expected.reviewDate || subject.decisionRef !== expected.decisionRef) {
          return { schema: SCHEMA_ADOPTION_STATE, state: STATE_ADOPTION_REQUIRED, scope: null, rationale: "Adoption authority subject does not match persisted decision", coverageClass: "unavailable", confidence: "estimated", authorityError: "ADOPTION-AUTHORITY-SUBJECT-MISMATCH" };
        }
        const checked = verifyAdoptionAuthority({ rootDir, request: authority.request, proof: authority.proof, chatApproval: authority.humanApproval });
        if (!checked.ok || authority.mode !== checked.mode) return { schema: SCHEMA_ADOPTION_STATE, state: STATE_ADOPTION_REQUIRED, scope: null, rationale: `Adoption authority is not valid: ${checked.code}`, coverageClass: "unavailable", confidence: "estimated", authorityError: checked.code };
      }
      // Check if deferred and expired
      if (parsed.expiresAt || parsed.reviewDate) {
        const nowDate = now instanceof Date ? now : new Date(now);
        const expDate = new Date([parsed.expiresAt, parsed.reviewDate].filter(Boolean).sort()[0]);
        if (!Number.isFinite(nowDate.getTime()) || nowDate.getTime() >= expDate.getTime()) {
          return {
            schema: SCHEMA_ADOPTION_STATE,
            state: STATE_ADOPTION_REQUIRED,
            scope: parsed.scope ?? null,
            decidedAt: parsed.decidedAt ?? null,
            expiresAt: parsed.expiresAt,
            reviewDate: parsed.reviewDate ?? null,
            decisionRef: parsed.decisionRef ?? null,
            rationale: `Adoption deferral expired on ${parsed.expiresAt}: re-raising adoption demand`,
            coverageClass: parsed.coverageClass ?? "unavailable",
            confidence: parsed.confidence ?? "estimated",
            expired: true
          };
        }
      }
      return parsed;
    } catch (err) {
      return {
        schema: SCHEMA_ADOPTION_STATE,
        state: STATE_ADOPTION_REQUIRED,
        scope: null,
        decidedAt: null,
        expiresAt: null,
        reviewDate: null,
        decisionRef: null,
        rationale: `Failed to parse adoption-state.json: ${err.message}`,
        coverageClass: "unavailable",
        confidence: "estimated",
        error: err.message
      };
    }
  }

  const closed = inspectClosedFeatureArchitecture(rootDir);
  if (closed.ok) return {
    schema: SCHEMA_ADOPTION_STATE, state: STATE_APPROVED_SCOPED, scope: closed.scope,
    decidedAt: null, expiresAt: null, reviewDate: null,
    decisionRef: "approved-design-package:" + closed.designSha256,
    rationale: closed.rationale, coverageClass: "evaluated", confidence: "measured", closedFeature: closed.featureId,
  };

  return {
    schema: SCHEMA_ADOPTION_STATE,
    state: STATE_ADOPTION_REQUIRED,
    scope: null,
    decidedAt: null,
    expiresAt: null,
    reviewDate: null,
    decisionRef: null,
    rationale: adoptionRequiredRationale(closed.code, closed.driftedTargets),
    coverageClass: "unavailable",
    confidence: "estimated"
  };
}

/**
 * Read-only additive design starter extracted from architecture/fitness-model.json when present and valid JSON.
 * Fail-open returning null when absent or malformed; performs zero mutations.
 */
export function buildAdditiveDesignBlockTemplate(rootDir = DEFAULT_ROOT) {
  const fitnessPath = path.join(rootDir, "architecture/fitness-model.json");
  if (!fs.existsSync(fitnessPath)) return null;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(fitnessPath, "utf8"));
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const rawModules = Array.isArray(parsed.modules) ? parsed.modules : [];
  const currentModules = rawModules
    .filter((m) => m !== null && typeof m === "object" && typeof m.id === "string" && m.id.trim() !== "")
    .map((m) => ({
      id: m.id,
      ownedPaths: Array.isArray(m.ownedPaths) ? [...m.ownedPaths] : (Array.isArray(m.paths) ? [...m.paths] : []),
      allowedDependencies: Array.isArray(m.allowedDependencies) ? [...m.allowedDependencies] : [],
      ...(Array.isArray(m.authorityEffects) ? { authorityEffects: [...m.authorityEffects] } : {}),
      ...(Array.isArray(m.verificationEntryPoints) ? { verificationEntryPoints: [...m.verificationEntryPoints] } : {}),
    }));
  const currentDependencies = Array.isArray(parsed.dependencies)
    ? parsed.dependencies
    : Array.isArray(parsed.allowedBoundaryCrossings)
      ? parsed.allowedBoundaryCrossings
      : Array.isArray(parsed.boundaries)
        ? parsed.boundaries
        : currentModules.flatMap((m) => m.allowedDependencies.map((to) => ({ from: m.id, to })));
  return {
    schema: "pipeline.additive-architecture-design-starter.v1",
    currentModules,
    template: {
      schema: "pipeline.architecture-design.v1",
      modules: currentModules,
      dependencies: currentDependencies,
      implementationSurface: [],
    },
    instructions: "To add a new module in this already-adopted repository with zero guard overrides: copy template into a fenced pipeline-architecture-design JSON block in the follow-up PRD, append the new module, its allowed dependencies, and implementationSurface paths, submit and PO-approve the plan, then run pipeline-state.mjs materialize-architecture (do not hand-edit architecture/fitness-model.json).",
  };
}

/**
 * Produces a staged, priced adoption proposal.
 * Invariant: Generated artifacts carry { coverageClass, confidence } and cannot pass (deterministic-pass rule).
 */
export function generateAdoptionProposal(rootDir = DEFAULT_ROOT) {
  const currentDecision = resolveAdoptionState(rootDir);
  const mapBundle = loadAdoptionMap(rootDir);
  const baseline = loadBaseline(rootDir);

  const modules = mapBundle.ok ? mapBundle.modules : [];
  const moduleCount = modules.length;
  const candidateModules = modules.map((m) => m.id);

  // Harvest public contracts
  const allContracts = [];
  for (const m of modules) {
    for (const c of m.publicContracts || []) {
      const isHottest = c.includes("preflight") || c.includes("inventory") || c.includes("fitness");
      allContracts.push({
        path: c,
        module: m.id,
        priority: isHottest ? "high" : "normal",
        status: contractExists(rootDir, c) ? "available" : "pending"
      });
    }
  }

  const mapIndexFile = path.join(rootDir, "architecture/map/index.md");
  const mapExists = mapBundle.ok && fs.existsSync(mapIndexFile);
  const baselineFile = path.join(rootDir, "architecture/baseline.json");
  const baselineExists = fs.existsSync(baselineFile);
  const fitnessFile = path.join(rootDir, "architecture/fitness-model.json");
  const fitnessExists = fs.existsSync(fitnessFile);

  const stage1Effort = mapExists ? { units: 5, status: "measured" } : { units: 5, status: "estimated" };
  const stage2Effort = { units: 8, status: "estimated" };
  const stage3Effort = (baselineExists && fitnessExists) ? { units: 5, status: "measured" } : { units: 5, status: "estimated" };
  const stage4Effort = { units: 6, status: "estimated" };

  const stages = [
    {
      stage: 1,
      name: "Navigation map bundle (map first, #109 §5)",
      description: "Deploy machine-readable OKF v0.1 navigation map bundle: AGENTS.md entry pointer, architecture/map/index.md root index, and governed module concept files.",
      primaryDeliverables: [
        "AGENTS.md",
        "architecture/map/index.md",
        "architecture/map/<module>.md"
      ],
      effort: stage1Effort,
      coverageClass: mapExists ? "evaluated" : "unknown",
      confidence: mapExists ? "measured" : "estimated"
    },
    {
      stage: 2,
      name: "Core contracts by traversal frequency / priority",
      description: "Formalize public interface contracts for hottest modules by traversal frequency and preflight authority dependency.",
      primaryDeliverables: allContracts.map((c) => c.path),
      effort: stage2Effort,
      coverageClass: mapExists ? "evaluated" : "unknown",
      confidence: "estimated",
      contracts: allContracts.map((c) => ({ path: c.path, priority: c.priority, status: c.status }))
    },
    {
      stage: 3,
      name: "Fitness model and baseline ratchet",
      description: "Establish architecture fitness model and baseline ratchet store inventorying accepted debt without retroactive fabrication.",
      primaryDeliverables: [
        "architecture/fitness-model.json",
        "architecture/baseline.json"
      ],
      effort: stage3Effort,
      coverageClass: (baselineExists && fitnessExists) ? "evaluated" : "unknown",
      confidence: (baselineExists && fitnessExists) ? "measured" : "estimated"
    },
    {
      stage: 4,
      name: "Continuous enforcement and receipts",
      description: "Enforce architecture properties at planning, candidate, push, and CI boundaries, recording module interaction receipts.",
      primaryDeliverables: [
        "hooks/guard-push.mjs",
        ".github/workflows/verify.yml",
        "schemas/pipeline.module-interaction-receipt.v1.json"
      ],
      effort: stage4Effort,
      coverageClass: "evaluated",
      confidence: "estimated"
    }
  ];

  const proposal = {
    schema: SCHEMA_ADOPTION_PROPOSAL,
    generatedAt: new Date().toISOString(),
    coverageClass: mapExists ? "evaluated" : "unknown",
    confidence: "estimated",
    inventorySummary: {
      moduleCount,
      candidateModules,
      uncoveredPaths: [],
      coverageGaps: [],
      unknownCoverageShare: mapExists ? 0.0 : 1.0
    },
    stages,
    whatIsNotProposed: [
      "No architectural restructuring",
      "No all-at-once migration",
      "No retroactive ADR mass backfill",
      "No prompt-based pass claims",
      ...(currentDecision.state === STATE_ADOPTION_REQUIRED ? [] : ["No repeat adoption decision: retain the existing durable disposition"])
    ],
    estimatedTotalEffort: {
      units: 24,
      status: "estimated"
    },
    decisionOptions: currentDecision.state === STATE_ADOPTION_REQUIRED
      ? [STATE_APPROVED_SCOPED, STATE_PARTIAL] // D162: a new deferral is no longer offered
      : [],
    deterministicPassSafe: true
  };

  // D162 S2: a legacy deferred record names its migration to the measured baseline. The measurement
  // script is only named here, never imported (kernel closure).
  if (currentDecision.state === STATE_DEFERRED) {
    const legacyScope = Array.isArray(currentDecision.scope) ? [...currentDecision.scope] : [currentDecision.scope];
    const steps = [];
    if (!fs.existsSync(path.join(rootDir, "architecture/map"))) {
      steps.push({ step: "measure", script: "scripts/architecture-measure.mjs", args: ["--root", rootDir, "--apply"] });
    }
    steps.push({
      step: "prepare",
      script: "scripts/architecture-adoption.mjs",
      args: ["prepare", "--root", rootDir, "--decision", STATE_APPROVED_SCOPED, ...withClass9RequiredScope(legacyScope).flatMap((s) => ["--scope", s]), "--rationale", "D162 migration of a legacy deferred adoption to the measured baseline", "--decision-ref", "D162-migration"]
    });
    steps.push({
      step: "confirm-and-apply",
      script: "scripts/architecture-adoption.mjs",
      args: ["apply", "--root", rootDir, "--decision", STATE_APPROVED_SCOPED, "--request", "<request file>", "--proof", "<proof file>"],
      note: "same confirmation route as a fresh adoption (gates.push_approval / ADR-0056 mode)"
    });
    proposal.migration = { from: STATE_DEFERRED, scope: legacyScope, steps };
  }

  {
    const val = validateAgainstSchema(proposal, proposalSchema);
    if (!val.valid) {
      throw new Error(`Adoption proposal violates schema: ${val.errors.join("; ")}`);
    }
  }

  proposal.additiveDesignBlockTemplate = buildAdditiveDesignBlockTemplate(rootDir);

  return proposal;
}

/**
 * Persists a durable PO architecture adoption decision to architecture/adoption-state.json.
 */
export function applyAdoptionDecision({
  rootDir = DEFAULT_ROOT,
  decision,
  scope,
  rationale,
  expiresAt = null,
  reviewDate = null,
  decisionRef = null,
  by = "PO",
  approvalRequest = null,
  proof = null,
  chatApproval = null
} = {}) {
  const validDecisions = [STATE_APPROVED_SCOPED, STATE_DEFERRED, STATE_PARTIAL];
  if (!decision || !validDecisions.includes(decision)) {
    throw new Error(`Invalid adoption decision "${decision}". Must be one of: ${validDecisions.join(", ")}`);
  }
  if (!rationale || typeof rationale !== "string" || rationale.trim() === "") {
    throw new Error("Adoption decision requires a non-empty rationale");
  }

  const finalExpiresAt = expiresAt;
  const finalReviewDate = reviewDate;
  const decidedAt = approvalRequest?.subject?.decidedAt;
  const canonicalScope = scopeValueForState(scope);
  const request = approvalRequest;
  const checked = verifyAdoptionAuthority({ rootDir, request, proof, chatApproval, requireCurrent: true });
  if (!checked.ok) throw new Error(`Adoption authority rejected: ${checked.code}`);
  const expected = buildAdoptionSubject({ rootDir, decision, scope: canonicalScope, rationale, decidedAt, expiresAt, reviewDate, decisionRef });
  if (expected.subjectSha256 !== request.subjectSha256) throw new Error("ADOPTION-AUTHORITY-SUBJECT-MISMATCH");
  const adoptionState = {
    schema: SCHEMA_ADOPTION_STATE,
    state: decision,
    scope: canonicalScope,
    decidedAt,
    expiresAt: finalExpiresAt || null,
    reviewDate: finalReviewDate,
    decisionRef,
    rationale: rationale.trim(),
    coverageClass: "evaluated",
    confidence: "measured",
    by: by || "PO",
    authority: {
      mode: checked.mode,
      request,
      ...(checked.proof ? { proof: checked.proof } : {}),
      ...(checked.humanApproval ? { humanApproval: checked.humanApproval } : {}),
      ...(checked.signer ? { signer: checked.signer } : {})
    }
  };

  validateState(adoptionState);

  const stateDir = path.join(rootDir, "architecture");
  if (!fs.existsSync(stateDir)) {
    fs.mkdirSync(stateDir, { recursive: true });
  }
  const statePath = path.join(stateDir, "adoption-state.json");
  atomicWriteAdoptionState(statePath, adoptionState);

  return adoptionState;
}

function scopeValueForState(scope) {
  return scopeValue(scope);
}

/**
 * Asserts task scope has a resolved architecture disposition ('approved-scoped' or 'deferred')
 * before implementation authority per AC-17.
 */
export function checkPlanningAdoptionDisposition(rootDir = DEFAULT_ROOT, taskScope = null, now = new Date(), deps = {}) {
  const design = (deps.inspectArchitectureDesign ?? inspectArchitectureDesign)(rootDir, taskScope);
  if (design.ok && design.status === "materialized") return {
    ok: true, disposition: design.disposition, scope: design.scope, authority: design.authority,
  };
  // C20 w252 (G20-5): an approved greenfield design package carries its own scoped disposition. Until it is
  // materialized the repository still reads as adoption-required, and naming the brownfield adoption route here
  // sent a live greenfield session through a PO adoption signature and two override ceremonies. Name the one
  // agent step that resolves it instead.
  if (design.ok && design.status === "materialization-required") return {
    ok: false,
    disposition: STATE_MATERIALIZATION_REQUIRED,
    error: `The approved design package carries the scoped architecture disposition but is not materialized yet. Run: node "${PIPELINE_STATE_SCRIPT}" materialize-architecture (an agent step; no separate PO adoption decision, no architecture-adoption.mjs prepare/apply), then request implementation authority again.`,
  };
  if (fs.existsSync(path.join(rootDir, "architecture/design-materialization.json")) && !design.ok) return {
    ok: false, disposition: "design-authority-stale", error: design.code,
  };
  const stateObj = resolveAdoptionState(rootDir, now);

  if (stateObj.expired) {
    return {
      ok: false,
      disposition: "expired-deferral",
      error: `Architecture adoption deferral expired on ${stateObj.expiresAt}: adoption decision required before implementation authority per AC-17.`
    };
  }

  if (stateObj.state === STATE_ADOPTION_REQUIRED) {
    return {
      ok: false,
      disposition: STATE_ADOPTION_REQUIRED,
      error: `Architecture adoption disposition is unresolved (${STATE_ADOPTION_REQUIRED}). PO decision (${STATE_APPROVED_SCOPED} or ${STATE_PARTIAL}) required before implementation authority per AC-17.`
    };
  }

  if (stateObj.state === STATE_DEFERRED && !taskScope) {
    if (stateObj.expired) {
      return {
        ok: false,
        disposition: "expired-deferral",
        error: `Architecture adoption deferral expired on ${stateObj.expiresAt}: adoption decision required before implementation authority per AC-17.`
      };
    }
    return {
      ok: true,
      disposition: STATE_DEFERRED,
      expiresAt: stateObj.expiresAt,
      reviewDate: stateObj.reviewDate
    };
  }

  if ([STATE_APPROVED_SCOPED, STATE_PARTIAL, STATE_DEFERRED].includes(stateObj.state)) {
    if (!taskScope) {
      return {
        ok: true,
        disposition: stateObj.state,
        scope: stateObj.scope
      };
    }

    let normTask;
    try { normTask = scopeValue(taskScope)[0]; } catch { return { ok: false, disposition: stateObj.state, error: "Invalid task scope" }; }
    const scopes = Array.isArray(stateObj.scope) ? stateObj.scope : [stateObj.scope];

    const matches = scopes.some((sc) => {
      const normSc = sc.replace(/\\/g, "/");
      if (normSc.endsWith("/")) {
        return normTask === normSc.slice(0, -1) || normTask.startsWith(normSc);
      }
      return normTask === normSc || normTask.startsWith(normSc + "/");
    });

    if (matches) {
      return {
        ok: true,
        disposition: stateObj.state,
        scope: stateObj.scope
      };
    }

    return {
      ok: false,
      disposition: stateObj.state,
      error: `Task scope "${taskScope}" is outside approved architecture adoption scope "${Array.isArray(stateObj.scope) ? stateObj.scope.join(", ") : stateObj.scope}".`
    };
  }

  return {
    ok: false,
    disposition: stateObj.state,
    error: `Unknown architecture adoption state "${stateObj.state}".`
  };
}
