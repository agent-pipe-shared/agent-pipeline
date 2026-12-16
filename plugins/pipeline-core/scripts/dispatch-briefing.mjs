#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderPointerPrompt } from "../lib/briefing-file-reference.mjs";
import { ANTIGRAVITY_NATIVE_MODELS, BRIEFING_BUILD_SCHEMA, BriefingPackageRefusal, BriefingRefusal, COMMAND_CHECK_PREFIX, DISPATCH_REFUSAL_SCHEMA, DOCUMENT_CHECK_PREFIX, USAGE, assertPackagePathsExist, budgetDecision, cliArguments, cliHelp, defaultIntegratedSliceIds, defaultQueueRows, defaultRegistryLock, resolveProjectAuthorityPaths, deliversModuleSlice, directInvocation, inspectSpecJourneys, listDirectoryFiles, moduleDispatchScope, observeCurrentPlanApprovalForCalibration, collectBriefingPackageProblems, estimateFloor, packageAdvisories, parseBindingArgv, proposeSlicesFromModules, readPrdModules, readRepoFile, refuse, renderGoldfishBriefing, resolveBriefingCalibration, resolveBriefingLineBound, scopesOverlap, skeletonToolBudget, staleApprovalRepair, validRepoPath, validateBriefingPackage } from "./dispatch-briefing-support-1.mjs";
import { generateDispatchBinding, packageAcceptanceFindings } from "./dispatch-briefing-support-2.mjs";

export { BriefingRefusal, DISPATCH_BINDING_SCHEMA, DISPATCH_REFUSAL_SCHEMA, budgetEnforcementFor, defaultStartedOwners, parseBindingArgv } from "./dispatch-briefing-support-1.mjs";
export { architectureContextLines, assertBindingInvariants, generateDispatchBinding, specAddendumContextLines } from "./dispatch-briefing-support-2.mjs";

if (cliHelp) {
  if (cliArguments.length === 1) process.stdout.write(USAGE);
  else {
    process.stdout.write(`${JSON.stringify({ schema: "pipeline.dispatch-briefing.refusal.v1", ok: false,
      code: "DBG-HELP-ARGUMENTS", message: "--help or -h must be the only argument; repair: run `node <plugin-root>/scripts/dispatch-briefing.mjs --help` on its own (it prints the usage of binding, build and probe and exits 0), then run the verb without --help." }, null, 2)}\n`);
    process.exitCode = 2;
  }
}

const { inspectGovernedItemAdmission } = cliHelp ? {} : await import("../lib/native-goldfish-host-state.mjs");

/**
 * C71-Q (W-T3): the item checks the host runs at launch (NGHS-ITEM-NOT-READY, -ORIGINAL-BRIEFING-REQUIRED, -INTEGRATION-DEPENDENCY-HELD, -BASE-MISMATCH, -SCOPE-UNBOUND), run here read-only against the
 * resolved queue, before a prompt pointer is printed. One implementation: the host's own function. A refusal carries the host's code, reason and repair; anything the check could not judge, and a binding
 * without an item delivery, is no refusal. Advisory: the host runs its own checks at launch and stays the authority.
 */
function itemQueueRefusal(root, generated, deps) {
  const binding = generated?.binding;
  if (binding?.itemDelivery === undefined) return null;
  try {
    const answer = (deps.inspectItemAdmission ?? inspectGovernedItemAdmission)?.({ root, itemDelivery: binding.itemDelivery, candidate: { commit: binding.candidateCommit, tree: binding.candidateTree }, writeScope: binding.allowedPaths });
    return answer?.status === "refused" && typeof answer.code === "string" ? answer : null;
  } catch { return null; }
}

const BUILD_FLAGS = Object.freeze({ "--root": "root", "--package": "package", "--out": "out" });

/** `build --package <repo-relative json> [--out scratch/<file>.md] [--root <dir>]`; the same strict flag rules as `binding`. */
export function parseBuildArgv(argv) {
  const values = {};
  for (let index = 1; index < argv.length; index++) {
    const token = argv[index];
    if (typeof token !== "string" || !Object.hasOwn(BUILD_FLAGS, token)) refuse("DBG-FLAG-UNKNOWN", `unknown build argument ${JSON.stringify(token)}; ${String(token)} is not a flag of build; build takes --package <file> (required), --out <scratch/name.md> and --root <directory>; anything else (the runner, the model, the paths) is a field of the package JSON`);
    const value = argv[index + 1];
    if (typeof value !== "string" || value === "" || value.startsWith("--")) refuse("DBG-FLAG-VALUE", `flag ${token} needs a value`);
    index++;
    const key = BUILD_FLAGS[token];
    if (Object.hasOwn(values, key)) refuse("DBG-FLAG-REPEATED", `flag ${token} may be given once`);
    values[key] = value;
  }
  if (values.package === undefined) refuse("DBG-FLAG-MISSING", "required flag --package is missing; repair: name the package JSON file, repository-relative");
  if (!validRepoPath(values.package)) refuse("DBG-PATH-INVALID", `package path ${JSON.stringify(values.package)} must be repository-relative without .., ., .git or backslash segments`);
  if (values.out !== undefined && (!validRepoPath(values.out) || !values.out.startsWith("scratch/") || !values.out.endsWith(".md"))) {
    refuse("DBG-PATH-INVALID", `--out ${JSON.stringify(values.out)} must be a repository-relative scratch/<name>.md path; repair: write the briefing under scratch/`);
  }
  return values;
}

// M1.4 (candidate 19): the exact files an owned-path scope holds today. A scope is a pattern (`src/core/**`), a binding lists EXACT files,
// so the fixed directory prefix of each pattern is listed and the files are kept that the same matcher the cut uses (scopesOverlap) accepts.
const SCOPE_META = /[*?[\]{}()|^$\\+!]/u;

const MODULE_EXPANSION_LIMIT = 4096;

function expandModuleScope(root, writeScope) {
  const found = new Set();
  for (const pattern of writeScope) {
    const fixed = [];
    for (const part of pattern.split("/")) { if (SCOPE_META.test(part)) break; fixed.push(part); }
    const prefix = fixed.join("/");
    if (prefix === "" || !validRepoPath(prefix)) continue;
    const listed = listDirectoryFiles(root, prefix, MODULE_EXPANSION_LIMIT);
    if (listed !== null) { for (const file of listed) found.add(file); continue; }
    try { if (lstatSync(resolve(root, prefix)).isFile()) found.add(prefix); } catch { /* a scope with no file today contributes nothing */ }
  }
  return [...found].filter((file) => scopesOverlap([file], writeScope)).sort();
}

/**
 * M1.4: a package that names a module of the approved architecture design gets its write scope from the module cut and the cut is enforced
 * at dispatch time (lib/module-dispatch-scope.mjs; no second implementation). Returns the package with `paths` filled and the warnings; a
 * package without a module reference is returned untouched. Throws BriefingPackageRefusal with the typed code and the repair.
 */
/** C112 (CL111-7): on follow-on features (prior closedFeatures exist), treat inherited dependency modules whose owned files already exist on disk and have no open slice queued as satisfied. */
function inheritedDeliveredSliceIds(root, modules, activeModuleId, integrated, rows, deps) {
  let state = null;
  try { state = (deps.projectState ?? readProjectState)(root); } catch { state = null; }
  if (!Array.isArray(state?.closedFeatures) || state.closedFeatures.length === 0) return [];
  const proposal = proposeSlicesFromModules(modules);
  if (!proposal.ok) return [];
  const planIds = proposal.slices.map((s) => s.id);
  const pending = new Set((Array.isArray(rows) ? rows : []).filter((r) => typeof r?.id === "string" && !["done", "integrated", "cancelled"].includes(String(r.state ?? ""))).map((r) => r.id));
  const out = [];
  for (const slice of proposal.slices) {
    if ((slice.bundledModules ?? [slice.moduleId]).includes(activeModuleId)) continue;
    if (integrated.some((id) => deliversModuleSlice(id, slice.id, planIds)) || pending.has(slice.id)) continue;
    if (expandModuleScope(root, slice.writeScope).length > 0) out.push(slice.id);
  }
  return out;
}

function resolveModulePackage(root, pkg, deps) {
  if (pkg.module === undefined) return { pkg, warnings: [] };
  const read = readPrdModules(root, pkg.modulePlan);
  if (!read.ok) throw new BriefingPackageRefusal(read.code, read.message);
  let integrated = [];
  try {
    const ids = (deps.integratedSliceIds ?? defaultIntegratedSliceIds)(root);
    if (Array.isArray(ids) || ids instanceof Set) integrated = [...ids];
  } catch { integrated = []; }
  let rows = [];
  try { const readRows = (deps.queueRows ?? defaultQueueRows)(root); if (Array.isArray(readRows)) rows = readRows; } catch { rows = []; }
  const used = rows.map((row) => row?.id).filter((id) => typeof id === "string");
  const effectiveIntegrated = [...new Set([...integrated, ...inheritedDeliveredSliceIds(root, read.modules, pkg.module, integrated, rows, deps)])];
  // G20-65: a `document:<path>` check declares the document itself; the module cut judges the form (documentation-only, owned).
  const checkFile = pkg.check.startsWith(DOCUMENT_CHECK_PREFIX) ? pkg.check.slice(DOCUMENT_CHECK_PREFIX.length) : pkg.check;
  const declared = [...(pkg.paths ?? []), ...(pkg.newFiles ?? []), ...(pkg.check.startsWith(COMMAND_CHECK_PREFIX) ? [] : [checkFile])];
  const input = { modules: read.modules, moduleId: pkg.module, integratedSliceIds: effectiveIntegrated };
  // G20-59 / C73 S4c: the wave order tracks a module by its slice id, so moduleDispatchScope judges the dispatch id as well (DBG-MODULE-SLICE-ID, with the next free id; the ids the queue already holds are not offered again).
  const checked = moduleDispatchScope({ ...input, id: pkg.id, usedSliceIds: used, check: pkg.check, ...(declared.length === 0 ? {} : { paths: declared }) });
  if (!checked.ok) throw new BriefingPackageRefusal(checked.code, checked.message);
  // G20-65: the binding learns from the cut that the module is documentation-only (the generator itself cannot see the module).
  const withDocumentation = (value) => (checked.documentationOnly === true ? { ...value, documentationModule: pkg.module } : value);
  const specBytes = (() => { try { return readRepoFile(root, pkg.spec); } catch { return null; } })();
  const vertical = verticalSliceFirstWarning({ moduleId: pkg.module, moduleCount: read.modules.length, planSliceIds: checked.planSliceIds, integrated,
    specText: specBytes === null ? null : specBytes.toString("utf8"), modules: read.modules, ...verticalGateInputs(root, deps) });
  // C71 J (ADR-0126): under feature or epic the same condition is a refusal; under mini or with no readable profile it stays the warning.
  if (vertical?.refused === true) throw new BriefingPackageRefusal(vertical.code, vertical.message);
  const verticalWarnings = vertical === null ? [] : [vertical];
  if (pkg.paths !== undefined) return { pkg: withDocumentation(pkg), warnings: verticalWarnings };
  const derived = declared.length === 0 ? checked : moduleDispatchScope(input);
  const files = expandModuleScope(root, derived.writeScope);
  if (files.length === 0 && (pkg.newFiles ?? []).length === 0) {
    throw new BriefingPackageRefusal("DBG-MODULE-SCOPE-EMPTY", `module ${pkg.module} owns ${derived.writeScope.join(", ")}, which holds no file today, so the derived write scope is empty and a write scope is a list of exact files; repair: list the files the dispatch creates under "newFiles", or declare "paths"`);
  }
  return {
    pkg: withDocumentation({ ...pkg, paths: files }),
    warnings: [{ code: "DBG-MODULE-SCOPE-DERIVED", moduleId: pkg.module, ownedPaths: derived.writeScope, files, message: `the write scope of module ${pkg.module} (${derived.writeScope.join(", ")}) is listed as the ${files.length} regular file(s) it holds now. A file created there later is outside the scope; add it under "newFiles" in a new briefing, never by widening the match` }, ...verticalWarnings],
  };
}

/** C71 J: the plan profile of the active feature (`planSubmission.profile`, else `selectedProfile`) from the project state; null when it is not readable. */
function readProjectState(root) {
  try {
    const paths = resolveProjectAuthorityPaths({ rootDir: root });
    if (paths.status !== "ready" || typeof paths.state !== "string") return null;
    return JSON.parse(readFileSync(resolve(root, paths.state), "utf8"));
  } catch { return null; }
}

export function defaultPlanProfile(root) {
  try {
    const state = readProjectState(root);
    const profile = state?.planSubmission?.profile ?? state?.selectedProfile;
    return profile === "mini" || profile === "feature" || profile === "epic" ? profile : null;
  } catch { return null; }
}

/** C71 J: the two inputs of the vertical-slice predicate that are not in the module plan: the profile and the criteria of an integrated slice (its queue row). */
function verticalGateInputs(root, deps) {
  let profile = null;
  let rows = [];
  try { profile = (deps.planProfile ?? defaultPlanProfile)(root) ?? null; } catch { profile = null; }
  try { const read = (deps.queueRows ?? defaultQueueRows)(root); if (Array.isArray(read)) rows = read; } catch { rows = []; }
  const criteriaOf = (id) => {
    const delivery = rows.find((row) => row?.id === id)?.delivery;
    return [...(Array.isArray(delivery?.criteria) ? delivery.criteria : []), delivery?.criterionLocator?.criterionId].filter((value) => typeof value === "string");
  };
  // C73 G4a (CX3): the write scope an integrated slice's queue row holds, or null when the row or its scope is not readable.
  const scopeOf = (id) => {
    const scope = rows.find((row) => row?.id === id)?.writeScope;
    return Array.isArray(scope) && scope.length > 0 ? scope.filter((entry) => typeof entry === "string") : null;
  };
  return { profile, criteriaOf, scopeOf };
}

/**
 * C73 G4a (CX3): the id of the one module a write scope stays inside, or null when it runs through more than one module, reaches none, or is not
 * readable. A first slice is user-reachable when its scope runs through the modules of the design (entry, route, one real view, storage, one failure
 * case never live in one layer); a scope confined to one module is a technical base, whatever criterion its dispatch names. Anything unreadable judges nothing.
 */
function confinedToModule(scope, modules) {
  if (!Array.isArray(scope) || scope.length === 0 || !Array.isArray(modules)) return null;
  const touched = modules.filter((module) => Array.isArray(module?.ownedPaths) && scopesOverlap(scope, module.ownedPaths));
  return touched.length === 1 ? String(touched[0].id) : null;
}

/**
 * C71 J (ADR-0126 Decision 4): the wave command reads the same predicate. Null when no module package of the active feature is held back;
 * otherwise `{ held(id), code, message }`, where `held` says whether a queue slice id belongs to the module cut of the plan.
 */
export function verticalSliceWaveGate(root, deps = {}) {
  try {
    const profile = (deps.planProfile ?? defaultPlanProfile)(root);
    if (profile !== "feature" && profile !== "epic") return null;
    const state = (deps.projectState ?? readProjectState)(root);
    const plan = state?.activeFeature?.planPath;
    const specPath = state?.planSubmission?.specPath;
    if (typeof plan !== "string" || typeof specPath !== "string") return null;
    const read = readPrdModules(root, plan);
    const specBytes = readRepoFile(root, specPath);
    if (!read.ok || read.modules.length < 2 || !specBytes) return null;
    const ids = (deps.integratedSliceIds ?? defaultIntegratedSliceIds)(root);
    const integrated = Array.isArray(ids) || ids instanceof Set ? [...ids] : [];
    // the plan's slice ids come with any runnable module (one with no waiting dependency always exists in an acyclic cut)
    const first = read.modules.map((module) => moduleDispatchScope({ modules: read.modules, moduleId: module.id, integratedSliceIds: integrated })).find((checked) => checked.ok);
    if (first === undefined) return null;
    const refusal = verticalSliceFirstWarning({ moduleId: first.moduleId, moduleCount: read.modules.length, planSliceIds: first.planSliceIds, integrated,
      specText: specBytes.toString("utf8"), modules: read.modules, ...verticalGateInputs(root, deps) });
    if (refusal?.refused !== true) return null;
    return { code: refusal.code, message: refusal.message, held: (id) => first.planSliceIds.some((slice) => deliversModuleSlice(id, slice, first.planSliceIds)) };
  } catch { return null; }
}

/**
 * C28-PLAN-GATES (AC-108; Codex and WSL greenfield 2026-11): the Spec's plan is sliced vertical first (kickoff-design.md), yet the dispatches went
 * module by module and nothing noticed. PO decision 2026-11-10: a WARNING only, never a refusal. The measurable signal the Pipeline already holds,
 * and nothing more: this is a module dispatch, the design has two or more modules, the Spec names at least one user journey (a criterion with
 * `Journeys:` and `Asserts:`), and no integrated dispatch outside the module cut exists yet. It is a proxy: the Spec has no field that names the
 * planned thin path, so a design that deliberately builds a foundation module first is told it may ignore the warning. Pure; null when it does not apply.
 *
 * C71 J (ADR-0126 Decisions 1-3, 5, supersedes the warning-only decision): with `profile` feature or epic the same condition is a REFUSAL
 * (`refused: true`), with no override and no foundation exception, and it lifts only once an integrated dispatch outside the module cut
 * exists whose criterion (`criteriaOf(id)`, the criterion ids of its queue row) is a journey criterion of the Spec. Under mini or with no
 * readable profile it is the warning of today. The green targeted-check record at the host commit is not part of the `integrated` input
 * (ids only); integration is the release evidence read here (see the held-patch notes).
 */
export function verticalSliceFirstWarning({ moduleId, moduleCount, planSliceIds, integrated, specText, profile, criteriaOf, modules, scopeOf } = {}) {
  if (!(moduleCount >= 2) || typeof specText !== "string") return null;
  const slices = Array.isArray(planSliceIds) ? planSliceIds : [];
  const done = Array.isArray(integrated) ? integrated : [];
  const outside = done.filter((id) => !slices.some((slice) => deliversModuleSlice(id, slice, slices)));
  const journeys = inspectSpecJourneys(specText).covered;
  const refused = profile === "feature" || profile === "epic";
  if (!refused && outside.length > 0) return null;
  if (journeys.length === 0) return null;
  // C73 G4a (CX3): a slice that carries a journey criterion releases the cut only when it is user-reachable, i.e. its write scope runs through more than one module; one confined to a single module is a technical base.
  const confined = [];
  if (refused) {
    const releases = (id) => {
      try {
        if (!(criteriaOf?.(id) ?? []).some((criterion) => journeys.includes(criterion))) return false;
        let only = null;
        try { only = confinedToModule(scopeOf?.(id), modules); } catch { only = null; }
        if (only === null) return true;
        confined.push({ id, moduleId: only });
        return false;
      } catch { return false; }
    };
    if (outside.some(releases)) return null;
  }
  const named = journeys.slice(0, 5);
  if (refused) {
    const reach = confined.length === 0 ? "" : `${confined.length === 1 ? "The slice" : "The slices"} ${confined.map((entry) => `${entry.id} (write scope inside module ${entry.moduleId} only)`).join(", ")} carr${confined.length === 1 ? "ies" : "y"} a journey criterion but ${confined.length === 1 ? "is" : "are"} a technical base, not a user-reachable path: the first slice reaches the user through the modules of the Spec journey (entry, route, one real view, storage, one failure case), so its write scope runs through more than one module. `;
    return { code: "DBG-VERTICAL-SLICE-FIRST", moduleId, journeyCriteria: named, refused: true, ...(confined.length === 0 ? {} : { confinedSlices: confined }),
      message: `module ${moduleId} is a module dispatch under profile ${profile}, the design has ${moduleCount} modules, and no integrated dispatch outside the module cut exists yet whose criterion is a journey criterion of the Spec (${named.join(", ")}${journeys.length > named.length ? ", ..." : ""}; ${outside.length} such dispatch(es) integrated without one). ${reach}`
        + `The first implementation wave of a ${profile} is one end-to-end slice (ADR-0126): a module dispatch is refused until it is integrated. `
        + `Next step: brief the thin path first as its own package without "module", with paths through the modules it needs and the criterion of that journey, and integrate it; a foundation module is not an exception, and the next module dispatch is admitted once that package is integrated. `
        + `What releases module ${moduleId}: an integrated package whose id is none of the plan's slice ids (${slices.join(", ")}) and whose criterion is one of ${named.join(", ")}, with a write scope that runs through more than one module; \`node <plugin-root>/scripts/slice-queue.mjs wave --queue <queue file>\` shows the order and which slices are held.` };
  }
  return { code: "DBG-VERTICAL-SLICE-FIRST", moduleId, journeyCriteria: named,
    message: `module ${moduleId} is a module dispatch, the design has ${moduleCount} modules, and no integrated dispatch outside the module cut exists yet (${done.length} module slice(s) integrated so far), although the Spec names a user journey (${named.join(", ")}${journeys.length > named.length ? ", ..." : ""}). `
      + `The plan is sliced vertical first: one thin end-to-end path for the most important journey, then widened, never all of one layer before the next. This is a warning, nothing is refused. `
      + `Next step: if the plan's first slice is that thin path, brief it first as its own package without "module" (paths that run through the modules it needs, the criterion of that journey) and integrate it before the next module; `
      + `if the design deliberately builds this module first (a foundation the path cannot run without), ignore this warning. `
      + `The thin path is a package whose id is none of the plan's slice ids (${slices.join(", ")}); \`node <plugin-root>/scripts/slice-queue.mjs wave --queue <queue file>\` shows the order.` };
}

/** The binding options one closed package yields for an agent type (shared by build and probe). */
function packageBindingOptions(root, pkg, agentType) {
  return {
    root, dispatchId: pkg.id, item: pkg.item, agentType, modelId: pkg.modelId,
    check: pkg.check, paths: [...new Set([...pkg.paths, ...(pkg.newFiles ?? [])])], spec: pkg.spec, criterion: pkg.criterion, reconNote: pkg.reconNote, runner: pkg.runner,
    ...(pkg.effortEscalation === undefined ? {} : { effortEscalation: pkg.effortEscalation }),
    ...(pkg.documentationModule === undefined ? {} : { documentationModule: pkg.documentationModule }),
    ...(pkg.modulePlan === undefined ? {} : { modulePlan: pkg.modulePlan }),
    ...(pkg.parallelCorrection === true ? { parallelCorrection: true } : {}),
    // C67 TC2 (ADR-0124): declared generated paths ride into the binding marker; buildLast stays in the briefing text.
    ...(pkg.generatedPaths === undefined ? {} : { generatedPaths: pkg.generatedPaths }),
    // C66 TC1 (PO tile T16): the start budget follows the briefed estimate.
    ...(Number.isInteger(pkg.estimatedToolCalls) ? { estimatedToolCalls: pkg.estimatedToolCalls } : {}),
    // C67 TO1W (T38): the estimate floor (8 + 3 x paths + 5 x targeted checks) rides along; the start budget takes the larger of it and the estimate.
    estimateFloor: estimateFloor(pkg),
  };
}

/** The tool-layer parameters of the Claude Agent call (tool, subagent_type, model family), or null for a Codex dispatch or an unbound tier. */
function dispatchCallBase(pkg, boundTier, effort) {
  const family = CLAUDE_FAMILIES.find((name) => String(pkg.modelId).toLowerCase().includes(name)) ?? null;
  // C23: the Agent tool's `model` accepts only a family alias; an id with no recognisable family is named as configured (and warned about,
  // claudeCallWarnings). The configured `effort` rides next to it (it overrides the frontmatter field, Claude Code v2.1.292 or later).
  return pkg.runner === "codex" || pkg.runner === "antigravity" || typeof boundTier !== "string" ? null
    : { tool: "Agent", subagent_type: `pipeline-core:${boundTier}`, model: family ?? String(pkg.modelId), ...(typeof effort === "string" && effort !== "" ? { effort } : {}) };
}

const CLAUDE_FAMILIES = Object.freeze(["opus", "sonnet", "haiku", "fable"]);

/**
 * C55: when a package omits `runner`, infer `"antigravity"` if `modelId` is an Antigravity native
 * alias (`flash_lite`, `flash`, `pro`). An explicit `pkg.runner` is never overridden.
 */
function inferPackageRunner(pkg) {
  if (pkg === null || typeof pkg !== "object" || pkg.runner !== undefined) return pkg;
  if (typeof pkg.modelId === "string" && ANTIGRAVITY_NATIVE_MODELS.includes(pkg.modelId)) {
    return { ...pkg, runner: "antigravity" };
  }
  return pkg;
}

/** What a Claude Agent call cannot carry of the configured model: only the family alias reaches the tool layer. */
function claudeCallWarnings(pkg) {
  if (pkg.runner === "codex" || pkg.runner === "antigravity") return [];
  const id = String(pkg.modelId);
  const family = CLAUDE_FAMILIES.find((name) => id.toLowerCase().includes(name)) ?? null;
  if (family === null) return [{ code: "DBG-MODEL-NO-FAMILY", message: `the configured model ${id} names no Claude family (opus, sonnet, haiku, fable), so the dispatch call carries it as configured; the Agent tool's model parameter accepts family aliases only, so the host may refuse it` }];
  if (id.toLowerCase() === family) return [];
  return [{ code: "DBG-MODEL-ALIAS-ONLY", message: `the configured model ${id} reaches the tool layer only as its family alias ${family}: the Agent tool's model parameter carries no full model id (MP-29), so the host runs the model that alias currently names` }];
}

// PO standing rule 2026-11-30: the deep tier is reserved for design latitude, authoring a new test suite or the verify, authoring guardrail / hook / canon text, and class-high risk.
const DEEP_TIER_RESERVED_CLASSES = /design[ -]latitude|test[ -]suite|verify[ -]authorship|authors? (?:a |the )?(?:new )?(?:test|verify)|(?:guardrail|hook|canon)s?[ /,-]*(?:\w+[ /,-]+){0,3}authorship|class[ -]high|high[ -]risk/iu;
/** Warning only, never a refusal: a goldfish-deep package whose model rationale (`modelWhy`) names none of the reserved classes. */
export function deepTierWarnings(pkg) {
  const bareType = typeof pkg?.agentType === "string" && pkg.agentType.startsWith("pipeline-core:")
    ? pkg.agentType.slice("pipeline-core:".length) : pkg?.agentType;
  if (bareType !== "goldfish-deep" || DEEP_TIER_RESERVED_CLASSES.test(String(pkg?.modelWhy ?? ""))) return [];
  return [{ code: "DBG-DEEP-TIER-UNJUSTIFIED", message: "the package asks for goldfish-deep and its modelWhy names none of the reserved classes (design latitude, authoring a new test suite or the verify, authoring guardrail / hook / canon text, class-high risk); the default is goldfish-implementor; repair: switch agentType to goldfish-implementor, or name the reserved class in modelWhy" }];
}

/** C114 Wave 2b: warn when a post-foundation non-module package creates files across 2+ independent sibling modules instead of fanning out a parallel wave. */
export function multiModuleSliceBundleWarnings(root, pkg, deps = {}) {
  if (!pkg || pkg.module !== undefined || pkg.parallelCorrection === true) return [];
  const created = Array.isArray(pkg.newFiles) ? pkg.newFiles.filter((p) => typeof p === "string" && p !== "") : [];
  if (created.length < 2) return [];
  let read;
  try { read = (deps.readPrdModules ?? readPrdModules)(root, pkg.modulePlan); } catch { return []; }
  if (!read?.ok || !Array.isArray(read.modules) || read.modules.length < 2) return [];
  let integrated = [];
  try { const ids = (deps.integratedSliceIds ?? defaultIntegratedSliceIds)(root); if (Array.isArray(ids) || ids instanceof Set) integrated = [...ids]; } catch { integrated = []; }
  if (integrated.length === 0) return [];
  const proposal = proposeSlicesFromModules(read.modules);
  if (!proposal?.ok || !Array.isArray(proposal.slices) || proposal.slices.length < 2) return [];
  const touched = proposal.slices.filter((slice) => Array.isArray(slice.writeScope) && scopesOverlap(created, slice.writeScope));
  if (touched.length < 2) return [];
  const byId = new Map(proposal.slices.map((s) => [s.id, s]));
  const dependsOn = (fromId, targetId) => {
    const seen = new Set(), queue = [...(byId.get(fromId)?.dependsOn ?? [])];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (cur === targetId) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const next of byId.get(cur)?.dependsOn ?? []) queue.push(next);
    }
    return false;
  };
  const independent = [];
  for (let i = 0; i < touched.length; i += 1) {
    for (let j = i + 1; j < touched.length; j += 1) {
      if (!dependsOn(touched[i].id, touched[j].id) && !dependsOn(touched[j].id, touched[i].id)) {
        if (!independent.includes(touched[i])) independent.push(touched[i]);
        if (!independent.includes(touched[j])) independent.push(touched[j]);
      }
    }
  }
  if (independent.length < 2) return [];
  const names = independent.map((s) => s.moduleId ?? s.id);
  return [{ code: "DBG-MULTI-MODULE-SLICE-BUNDLE", modules: names, message: `this package creates files across ${names.length} mutually independent governed modules (${names.join(", ")}) in one serial dispatch; repair: run \`node <plugin-root>/scripts/module-slice-proposal.mjs --prd <plan path> --root <root>\`, split each independent module into its own package (default \`goldfish-implementor\` with \`"module": "<id>"\`), prepare them together via \`prepare-dispatch.mjs wave --dir scratch/<wave>\` (or multiple \`--package\` flags), and dispatch them in parallel` }];
}

/** The D196 (R4) estimate warnings of build, as a pure function of the package and the binding's tool budget. */
function estimateWarningsOf(pkg, budget) {
  const estimateWarnings = [];
  if (Number.isSafeInteger(pkg.estimatedToolCalls) && Number.isSafeInteger(budget) && pkg.estimatedToolCalls > budget) {
    if (!/grant/iu.test(String(pkg.budgetRationale ?? ""))) estimateWarnings.push({ code: "DBG-ESTIMATE-ABOVE-BASE", message: `estimatedToolCalls ${pkg.estimatedToolCalls} exceeds the base cap ${budget} and budgetRationale does not say a grant is planned; repair: name the planned grant in budgetRationale (the word grant), or lower the estimate` });
    if (pkg.estimatedToolCalls > 2 * (budget + 30)) estimateWarnings.push({ code: "DBG-ESTIMATE-NEEDS-SPLIT", message: `estimatedToolCalls ${pkg.estimatedToolCalls} is more than twice the base cap ${budget} plus one grant step of 30; repair: split the outcome along independent criteria into slices with disjoint scopes` });
  }
  return estimateWarnings;
}

// G20-75: the obligations file the dispatched agent reads first: the project's own copy when it has one (repository-relative),
// otherwise the plugin's copy (absolute, below the plugin root this script runs from). Null keeps the generic two-path sentence.
const OBLIGATIONS_RELATIVE = "templates/prompts/agent-obligations.md";

function obligationsPathFor(root, deps) {
  const exists = deps.obligationsExists ?? existsSync;
  try {
    if (exists(resolve(root, OBLIGATIONS_RELATIVE))) return OBLIGATIONS_RELATIVE;
    const pluginCopy = resolve(dirname(fileURLToPath(import.meta.url)), "..", OBLIGATIONS_RELATIVE);
    return exists(pluginCopy) ? pluginCopy : null;
  } catch { return null; }
}

const CODEX_APPLY_PATCH_RULE = [
  'Codex apply_patch rule: ALWAYS use repository-relative paths (e.g. src/app.mjs, tests/app.test.mjs) in apply_patch headers, NEVER absolute host paths (/home/..., C:\\...).',
  'Codex sandbox rule: run node --test, capture-evidence.mjs, and browser-evidence-preflight.mjs with sandbox_permissions: "require_escalated" on the first attempt (the restricted sandbox blocks nested spawnSync and 127.0.0.1 loopback sockets with EPERM).',
  'Codex tool-surface rule: in Codex code-mode, functions.exec with tools.apply_patch IS the native file write/edit tool (not a forbidden shell write) and tools.exec_command is the approved read/test tool; omit small max_output_tokens caps when reading this briefing or agent-obligations.md so nothing truncates.',
  'Codex execution-turn rule: this dispatch is already authorized; do NOT stop or emit outcome "checkpoint" merely after reading files or completing bootstrap — finish test-first RED, implementation, GREEN checks, and the final "succeeded" JSON return in this same turn.',
].join("\n");
const GENERATOR_MARKER_RE = /\n(<!-- pipeline-briefing-generator:v1 sha256=[a-f0-9]{64} -->\n)$/u;

function withCodexApplyPatchRule(rendered) {
  const match = GENERATOR_MARKER_RE.exec(rendered.text);
  if (!match) return rendered;
  const body = rendered.text.slice(0, match.index + 1);
  const marker = "\n<!-- pipeline-native-goldfish-host-commit:";
  const idx = body.indexOf(marker);
  const updatedBody = idx === -1
    ? `${body.replace(/\n*$/u, "\n\n")}${CODEX_APPLY_PATCH_RULE}\n\n`
    : `${body.slice(0, idx)}\n${CODEX_APPLY_PATCH_RULE}${body.slice(idx)}`;
  const digest = createHash("sha256").update(updatedBody, "utf8").digest("hex");
  const text = `${updatedBody}<!-- pipeline-briefing-generator:v1 sha256=${digest} -->\n`;
  return { text, sha256: createHash("sha256").update(text, "utf8").digest("hex"), bodySha256: digest };
}

/** Renders the complete briefing of one closed package (PO decision D78); writes only the --out file. */
export function buildDispatchBriefing(options, deps = {}) {
  let root;
  try { root = realpathSync(resolve(options.root ?? process.cwd())); } catch { refuse("DBG-ROOT-UNREADABLE", "--root cannot be resolved to a directory"); }
  const bytes = readRepoFile(root, options.package);
  if (!bytes) refuse("DBG-PACKAGE-UNREADABLE", `package ${options.package} is not a readable regular file under --root; repair: write the package there`);
  let pkg;
  try { pkg = JSON.parse(bytes.toString("utf8")); } catch { refuse("DBG-PACKAGE-UNREADABLE", `package ${options.package} is not valid JSON; repair: fix its JSON`); }
  // C66 WP-3 (S8 change A): key, schema, field and path-existence problems come back as one answer; the binding-stage checks run once the package is valid.
  validateBriefingPackage(pkg, { exists: deps.pathExists ?? ((rel) => existsSync(resolve(root, rel))) });
  pkg = inferPackageRunner(pkg, deps);
  const moduleScope = resolveModulePackage(root, pkg, deps);
  pkg = moduleScope.pkg;
  assertPackagePathsExist(root, pkg, deps.pathExists);
  const calibration = resolveBriefingCalibration(root, deps.calibration);
  const bind = (agentType) => generateDispatchBinding(packageBindingOptions(root, pkg, agentType), deps);
  // Test-first budget (D193, PO 2026-10-29): an estimate above the tier cap is refused unless the package plans a grant; the tier is never raised silently.
  const generated = bind(pkg.agentType);
  // C71-Q: the host's item checks, before the briefing file is written and before any prompt pointer exists.
  const itemRefusal = itemQueueRefusal(root, generated, deps);
  if (itemRefusal !== null) throw Object.assign(new BriefingRefusal(itemRefusal.code, `${itemRefusal.reason ?? itemRefusal.code}${itemRefusal.repair === undefined ? "" : `; repair: ${itemRefusal.repair}`}`), { reason: itemRefusal.reason ?? itemRefusal.code, ...(itemRefusal.repair === undefined ? {} : { repair: itemRefusal.repair }) });
  const budget = skeletonToolBudget(generated.skeleton);
  const decision = budgetDecision(pkg, budget);
  // D196 (R4): warnings only. An estimate above the base cap with no planned grant, and one far above a single grant step.
  const estimateWarnings = estimateWarningsOf(pkg, budget);
  const lineBound = resolveBriefingLineBound(root, generated.binding?.allowedPaths ?? [], deps.boundaryPolicy);
  let rendered = renderGoldfishBriefing(pkg, generated, calibration, decision, obligationsPathFor(root, deps), lineBound);
  if (pkg.runner === "codex") rendered = withCodexApplyPatchRule(rendered);
  if (options.out !== undefined) {
    const target = resolve(root, options.out);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, rendered.text, "utf8");
  }
  // The Claude Agent call the dispatcher makes next, so the tool-layer parameters need not be derived from the contract (MP-29):
  // the tier of the (possibly raised) binding, the model family of the package's model id, the briefing passed verbatim.
  const boundTier = generated.binding?.agentType;
  const base = dispatchCallBase(pkg, boundTier, generated.binding?.effort);
  // G20-63: Codex runs no PreToolUse hook for spawn_agent, so its governed admission is the prepare command, run before the call.
  const codexCall = pkg.runner !== "codex" ? null : {
    tool: "spawn_agent", agent_type: "worker",
    recommendedWaitTimeoutMs: 240000,
    waitNote: "Pass timeout_ms: 240000 when waiting on spawned Codex agents to avoid short-timeout wait polling loops.",
    prepare: options.out === undefined ? "write the briefing with --out scratch/<briefing>.md first, then run node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing scratch/<briefing>.md"
      : `node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing ${options.out}`,
    ...(options.out === undefined ? {} : {
      prepareByReference: `PIPELINE_CODEX_BRIEFING_BY_REFERENCE=supported node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing ${options.out}`,
    }),
    message: "the spawn_agent.message that the prepare command prints, verbatim; call spawn_agent only after prepare exited 0 with status prepared",
  };
  const dispatchCall = base === null ? codexCall : {
    ...base,
    prompt: options.out === undefined ? "the `text` field of this result, verbatim" : `the file ${options.out}, verbatim including its final newline`,
    // D183: a Claude Agent dispatch may carry this two-line pointer prompt instead of the full text; guard-dispatch hands the child the verified file bytes.
    ...(options.out === undefined || boundTier === undefined ? {} : { promptPointer: renderPointerPrompt({ text: rendered.text, path: options.out }) }),
  };
  return {
    schema: BRIEFING_BUILD_SCHEMA, ok: true, dispatchId: pkg.id, path: options.out ?? null,
    sha256: rendered.sha256, pipelineVersion: generated.pipelineVersion ?? null, rulesetIdentitySource: generated.rulesetIdentitySource ?? null, warnings: [...moduleScope.warnings, ...multiModuleSliceBundleWarnings(root, pkg, deps), ...generated.warnings, ...packageAdvisories(pkg), ...deepTierWarnings(pkg), ...estimateWarnings, ...(base === null ? [] : claudeCallWarnings(pkg))], dispatchCall, ...(generated.preDispatch === undefined ? {} : { preDispatch: generated.preDispatch }), ...(options.out === undefined ? { text: rendered.text } : {}),
  };
}

export const DISPATCH_PROBE_SCHEMA = "pipeline.dispatch-readiness-probe.v1";

const PROBE_FLAGS = Object.freeze({ "--root": "root", "--package": "package" });

/** `probe --package <repo-relative json> [--root <dir>]`; the same strict flag rules as `build`. */
export function parseProbeArgv(argv) {
  const values = {};
  for (let index = 1; index < argv.length; index++) {
    const token = argv[index];
    if (typeof token !== "string" || !Object.hasOwn(PROBE_FLAGS, token)) refuse("DBG-FLAG-UNKNOWN", `unknown probe argument ${JSON.stringify(token)}; ${String(token)} is not a flag of probe; probe takes --package <file> (required) and --root <directory>; anything else is a field of the package JSON`);
    const value = argv[index + 1];
    if (typeof value !== "string" || value === "" || value.startsWith("--")) refuse("DBG-FLAG-VALUE", `flag ${token} needs a value`);
    index++;
    const key = PROBE_FLAGS[token];
    if (Object.hasOwn(values, key)) refuse("DBG-FLAG-REPEATED", `flag ${token} may be given once`);
    values[key] = value;
  }
  if (values.package === undefined) refuse("DBG-FLAG-MISSING", "required flag --package is missing; repair: name the package JSON file, repository-relative");
  if (!validRepoPath(values.package)) refuse("DBG-PATH-INVALID", `package path ${JSON.stringify(values.package)} must be repository-relative without .., ., .git or backslash segments`);
  return values;
}

/** The text a refusal message carries from its first "repair" on, or the whole message when it names no labelled repair. */
function repairOf(message) {
  const at = String(message).indexOf("repair");
  return at === -1 ? String(message) : String(message).slice(at);
}

/**
 * Readiness probe (backlog: the first dispatch in a consumer repository): the checks a dispatch of one package meets, in dry-run,
 * ALL failures collected instead of the first. Read-only by construction: it writes no file, never takes the session-authority
 * registry lock (it only reads it) and never reserves a slice. Where a binding refusal needs a value the later steps use, it is
 * recorded as the one finding of the binding and the checks that depend on it are named under `skipped`.
 */
export function probeDispatchReadiness(options, deps = {}) {
  let root;
  try { root = realpathSync(resolve(options.root ?? process.cwd())); } catch { refuse("DBG-ROOT-UNREADABLE", "--root cannot be resolved to a directory"); }
  const findings = [];
  const skipped = [];
  // C73 S4c: the same finding is listed once (a binding that stops after a finding it already recorded raises it again).
  const find = (check, code, message, repair, kind = "failure") => { if (!findings.some((entry) => entry.check === check && entry.code === code && entry.message === message)) findings.push({ code, check, message, repair, kind }); };
  const failWith = (check, error) => {
    const known = error instanceof BriefingRefusal || error instanceof BriefingPackageRefusal;
    const message = String(error?.message ?? error);
    find(check, known ? error.code : "DBG-INTERNAL", message, repairOf(message));
  };
  let pathsChecked = false;
  const fieldsOk = (() => {
    const bytes = readRepoFile(root, options.package);
    if (!bytes) { find("package-fields", "DBG-PACKAGE-UNREADABLE", `package ${options.package} is not a readable regular file under --root`, "repair: write the package there"); return null; }
    try {
      const parsed = JSON.parse(bytes.toString("utf8"));
      // C66 WP-3 (S8 change A): every package defect is its own finding. A path-only defect keeps the later stages running (the
      // package-paths step below reports it beside the binding findings, as before); any other defect ends the package stages here.
      const collected = collectBriefingPackageProblems(parsed, { exists: deps.pathExists ?? ((rel) => existsSync(resolve(root, rel))) });
      if (collected.problems.every((problem) => problem.check === "package-paths")) return validateBriefingPackage(parsed);
      for (const problem of collected.problems) find(problem.check, problem.code, problem.message, repairOf(problem.message));
      // C73 S4c: the binding stage cannot run on a defective package, but its acceptance row needs only the item, the Spec path and the criterion: reported in the same run when those are usable.
      for (const found of packageAcceptanceFindings(root, parsed, deps)) find("acceptance", found.code, found.message, repairOf(found.message));
      pathsChecked = collected.pathsChecked;
      return null;
    } catch (error) {
      if (error instanceof SyntaxError) find("package-fields", "DBG-PACKAGE-UNREADABLE", `package ${options.package} is not valid JSON`, "repair: fix its JSON");
      else failWith("package-fields", error);
      return null;
    }
  })();
  let pkg = inferPackageRunner(fieldsOk, deps);
  let calibration = null;
  let generated = null;
  let decision = null;
  let warnings = [];
  // M1.4: a refused module reference is one finding and the checks that need the write scope are named under `skipped`.
  let moduleWarnings = [];
  let moduleRefused = false;
  if (pkg !== null) {
    try { const resolved = resolveModulePackage(root, pkg, deps); pkg = resolved.pkg; moduleWarnings = resolved.warnings; } catch (error) { failWith("module-scope", error); moduleRefused = true; }
  }
  if (pkg === null || moduleRefused) skipped.push(...(pathsChecked ? [] : ["package-paths"]), "calibration", "binding", "tool-budget", "render");
  else {
    try { assertPackagePathsExist(root, pkg, deps.pathExists); } catch (error) { failWith("package-paths", error); }
    try { calibration = resolveBriefingCalibration(root, deps.calibration); } catch (error) { failWith("calibration", error); }
    const softRefusals = [];
    try { generated = generateDispatchBinding(packageBindingOptions(root, pkg, pkg.agentType), { ...deps, softRefusals }); } catch (error) { failWith("binding", error); }
    for (const refusal of softRefusals) find("binding", refusal.code, refusal.message, repairOf(refusal.message));
    if (generated === null) skipped.push("tool-budget", "render");
    else {
      const budget = skeletonToolBudget(generated.skeleton);
      try { decision = budgetDecision(pkg, budget); } catch (error) { failWith("tool-budget", error); }
      warnings = [...moduleWarnings, ...multiModuleSliceBundleWarnings(root, pkg, deps), ...generated.warnings, ...packageAdvisories(pkg), ...deepTierWarnings(pkg), ...estimateWarningsOf(pkg, budget), ...(typeof generated.binding?.agentType === "string" ? claudeCallWarnings(pkg) : [])];
      if (decision !== null && calibration !== null && findings.length === 0) {
        try { renderGoldfishBriefing(pkg, generated, calibration, decision); } catch (error) { failWith("render", error); }
      } else if (findings.length > 0 || decision === null || calibration === null) skipped.push("render");
      // C71-Q: an earlier finding about the queue row says the same thing; the host's own code is added only when nothing else is wrong.
      const itemRefusal = findings.length === 0 ? itemQueueRefusal(root, generated, deps) : null;
      if (itemRefusal !== null) find("item-queue", itemRefusal.code, itemRefusal.reason ?? itemRefusal.code, itemRefusal.repair ?? "repair: dispatch again once the queue row is ready");
    }
  }

  // The plan approval the item course needs (read-only reader; the refusal code and the repair of the dispatch itself).
  try {
    const approval = (deps.observePlanApproval ?? observeCurrentPlanApprovalForCalibration)({ rootDir: root });
    if (approval?.status !== "eligible") {
      const code = typeof approval?.code === "string" ? approval.code : `PLAN-APPROVAL-${String(approval?.status ?? "UNKNOWN").toUpperCase()}`;
      find("plan-approval", code, `the current plan approval is ${approval?.status ?? "unreadable"} (${code}${approval?.detail ? `: ${approval.detail}` : ""})`, approval?.repair ?? staleApprovalRepair(code, root));
    }
  } catch (error) {
    find("plan-approval", "DBG-PROBE-APPROVAL-UNREADABLE", `the plan approval could not be read: ${String(error?.message ?? error).slice(0, 200)}`, "repair: read node <plugin-root>/scripts/pipeline-state.mjs inspect");
  }

  // The registry lock is only READ here (never taken): a holder is a finding, a lock that cannot be observed is reported as skipped.
  let lock = null;
  try { lock = (deps.registryLock ?? defaultRegistryLock)(root); } catch { lock = null; }
  if (lock === null || lock === undefined) {
    find("registry-lock", "DBG-PROBE-LOCK-UNOBSERVED", "the session-authority registry lock could not be observed, so this check was skipped, not passed", "repair: run the probe again inside the repository checkout, or read node <plugin-root>/scripts/session-authority-repair.mjs", "skipped");
  } else if (lock.status === "held") {
    const holder = lock.pid === null || lock.pid === undefined ? "an owner it does not record" : `pid ${lock.pid}`;
    const message = `the session-authority registry lock is held by ${holder} (${lock.owner}, for ${lock.ageSeconds}s)`;
    const repair = lock.owner === "dead"
      ? `repair: its owner is not alive; run node ${fileURLToPath(new URL("./routine-repair.mjs", import.meta.url))} run heal --root ${root} --reason "retire the registry lock of a dead owner before dispatching"`
      : `repair: wait for the owner, node ${fileURLToPath(new URL("./session-authority-repair.mjs", import.meta.url))} wait --root ${root} --timeout 120; if the owner is gone or cannot be judged run the same script with release-lock --root ${root} --no-pipeline-running --reason "<why>"`;
    find("registry-lock", "DBG-PROBE-REGISTRY-LOCK-HELD", message, repair);
  }

  const ready = findings.length === 0;
  const base = ready && pkg !== null ? dispatchCallBase(pkg, generated?.binding?.agentType, generated?.binding?.effort) : null;
  return {
    schema: DISPATCH_PROBE_SCHEMA, ok: ready, ready, findings, warnings,
    pipelineVersion: generated?.pipelineVersion ?? null, rulesetIdentitySource: generated?.rulesetIdentitySource ?? null,
    ...(skipped.length === 0 ? {} : { skipped }),
    ...(ready ? { dispatchCall: base === null ? null : { ...base, prompt: `the briefing file that build --package ${options.package} --out scratch/<briefing>.md writes, verbatim including its final newline` } } : {}),
  };
}

export const DISPATCH_BRIEFING_STDOUT_THRESHOLD_BYTES = 4096;

/**
 * GF16-10 (ADR-0128 D3): compacts CLI stdout payloads larger than `thresholdBytes` unless `--full-output` is set,
 * writing the full JSON payload to `scratch/dispatch-briefing-details-<id>.json` and returning a compact summary.
 */
export function formatDispatchBriefingStdout(result, { root = process.cwd(), fullOutput = false, thresholdBytes = DISPATCH_BRIEFING_STDOUT_THRESHOLD_BYTES } = {}) {
  if (fullOutput || result === null || typeof result !== "object") return result;
  const raw = JSON.stringify(result);
  if (Buffer.byteLength(raw, "utf8") <= thresholdBytes) return result;
  const rawId = typeof result.dispatchId === "string" && result.dispatchId !== "" ? result.dispatchId : "result";
  const safeId = rawId.replace(/[^A-Za-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "") || "result";
  const detailsPath = `scratch/dispatch-briefing-details-${safeId}.json`;
  try {
    const target = resolve(root, detailsPath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${raw}\n`, "utf8");
  } catch {
    return result;
  }
  if (result.schema === BRIEFING_BUILD_SCHEMA) {
    const compactWarnings = Array.isArray(result.warnings)
      ? result.warnings.map((w) => (w && typeof w === "object" ? { code: w.code, message: w.message } : w))
      : result.warnings;
    const summary = {
      schema: result.schema,
      ok: result.ok,
      dispatchId: result.dispatchId,
      path: result.path ?? null,
      sha256: result.sha256,
      dispatchCall: result.dispatchCall,
      warnings: compactWarnings,
      detailsPath,
    };
    if (Buffer.byteLength(JSON.stringify(summary), "utf8") > thresholdBytes && Array.isArray(compactWarnings)) {
      summary.warnings = compactWarnings.map((w) => (w && typeof w === "object" ? { code: w.code } : w));
    }
    return summary;
  }
  if (result.schema === DISPATCH_PROBE_SCHEMA) {
    const summary = {
      schema: result.schema,
      ok: result.ok,
      ready: result.ready,
      findings: result.findings,
      warnings: result.warnings,
      ...(result.dispatchCall === undefined ? {} : { dispatchCall: result.dispatchCall }),
      detailsPath,
    };
    if (Buffer.byteLength(JSON.stringify(summary), "utf8") > thresholdBytes && Array.isArray(result.findings)) {
      summary.findings = result.findings.map((f) => ({ code: f.code, check: f.check }));
      summary.warnings = Array.isArray(result.warnings) ? result.warnings.map((w) => ({ code: w.code })) : result.warnings;
    }
    return summary;
  }
  return {
    schema: result.schema,
    ok: result.ok,
    ...(result.code === undefined ? {} : { code: result.code }),
    ...(result.dispatchId === undefined ? {} : { dispatchId: result.dispatchId }),
    ...(result.message === undefined ? {} : { message: String(result.message).slice(0, 400) }),
    ...(result.warnings === undefined ? {} : { warnings: result.warnings }),
    detailsPath,
  };
}

/** Argv in, result object out; never throws for a refusal. */
export function runDispatchBriefing(argv, deps = {}) {
  try {
    const filtered = Array.isArray(argv) ? argv.filter((entry) => entry !== "--full-output") : argv;
    if (Array.isArray(filtered) && filtered[0] === "probe") return probeDispatchReadiness(parseProbeArgv(filtered), deps);
    if (Array.isArray(filtered) && filtered[0] === "build") return buildDispatchBriefing(parseBuildArgv(filtered), deps);
    return generateDispatchBinding(parseBindingArgv(filtered), deps);
  } catch (error) {
    const code = error instanceof BriefingRefusal || error instanceof BriefingPackageRefusal ? error.code : "DBG-INTERNAL";
    return { schema: DISPATCH_REFUSAL_SCHEMA, ok: false, code, message: String(error?.message ?? error),
      ...(typeof error?.reason === "string" ? { reason: error.reason } : {}), ...(typeof error?.repair === "string" ? { repair: error.repair } : {}) };
  }
}

if (directInvocation && !cliHelp) {
  const cliArgs = process.argv.slice(2);
  const fullOutput = cliArgs.includes("--full-output");
  const rootAt = cliArgs.indexOf("--root");
  const cliRoot = rootAt >= 0 && typeof cliArgs[rootAt + 1] === "string" ? cliArgs[rootAt + 1] : process.cwd();
  const result = runDispatchBriefing(cliArgs);
  const printed = formatDispatchBriefingStdout(result, { root: cliRoot, fullOutput });
  process.stdout.write(`${JSON.stringify(printed)}\n`);
  if (!result.ok) process.exitCode = 2;
}
