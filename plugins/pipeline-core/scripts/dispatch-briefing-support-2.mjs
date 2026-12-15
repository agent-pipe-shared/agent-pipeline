// SPDX-License-Identifier: SUL-1.0
// Guard module "dispatch-briefing-support-2" (layer 1), split out of dispatch-briefing.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { spawnSyncClosed } from "../lib/sync-process.mjs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readSettledPendingPreview } from "../lib/routine-repair.mjs";
import { createRequire } from "node:module";
import { readSpecAddenda } from "../lib/spec-addendum.mjs";
import { classifyCriticChangedPaths } from "../lib/critic-skip-decision.mjs";
import { rulesetIdFromObservation } from "../lib/critic-packet-checkout.mjs";
import { AGENT_TYPES, ANTIGRAVITY_NATIVE_MODELS, BLOCK_CLOSE, BLOCK_OPEN, CANCEL_CLASSES, CANCEL_CLASS_HELP, COMMAND_CHECK_PREFIX, CONFIGURED_VERIFY_CHECK, CRITERION_ID_FORMS, CRITERION_SHAPES, DEFAULT_AGENTS_DIR, DISPATCH_BINDING_SCHEMA, DOCUMENT_CHECK_FILE, DOCUMENT_CHECK_PREFIX, DUTY_ROUTE_OF_AGENT, EFFORT_ESCALATION_ACTS, EFFORT_RANK, INTERFACE_VIEW_MAX_CONTRACTS, INTERFACE_VIEW_MAX_DEPENDENCIES, INTERFACE_VIEW_MAX_RESPONSIBILITY, ITEM_ID, MAINTENANCE_BINDING_SCHEMA, MAX_ALLOWED_PATHS, MAX_CRITERION_BYTES, NATIVE_GOLDFISH_HOST_DIRECTIVE, NATIVE_GOLDFISH_ITEM_BRIEFING_SCHEMA, OID, OTHER_PROVIDER_MODEL, RECON_NOTE_PREFIXES, REGISTRY_LOCK_WAIT_MS, RUNNERS, SHA, STOP_FAILURE_DIR, STOP_FAILURE_LEGACY_DIR, STOP_FAILURE_SCHEMA, VERIFY_COMMAND_ID, acceptedFamilyForms, activeFeatureIdFromState, budgetEnforcementFor, continuityAuthorityDriftRefusalText, continuityAuthorityDriftSources, defaultAntigravityRoute, defaultAntigravityRouteEffort, defaultAntigravityRouteModel, defaultClaudeRoute, defaultCodexRoute, defaultGit, defaultIntegratedSliceIds, defaultQueueRow, defaultQueueRows, defaultRegistryLock, defaultRetireRegistryLock, defaultRunningDispatches, defaultSpecPathFromState, defaultStartedOwners, defaultStopFailures, evaluateCorrectionWavePolicy, evaluateDispatchModel, findCriterionOccurrences, findCriterionRows, hasDeliveredSliceOfItem, isCriterionId, isDirectoryScopeRefinement, isReconNotePath, listDirectoryFiles, loadMapBundle, maintenanceReadiness, maintenanceScopeRefusal, modelBelongsToFamily, observeContinuityAuthorityDrift, observePipelineStartPreflight, owningModules, parseAgentFrontmatter, parseDispatchSlice, parseMaintenanceCheckSpelling, parseNativeGoldfishBriefing, preflightInputFor, protectedBaselineRuleFor, readConsumerVerifyConfiguration, readRepoFile, refuse, requireAcceptedCriterion, resolveAgentModel, resolveAuthorityArtifactPath, resolveProtectedBaseline, scopesOverlap, sha256, sleepMs, snapshotPhysicalPluginRoot, stopFailureCauseText, toolBudgetFor, validRepoPath, validateItemDeliveryBriefing, validateParallelCorrectionScope, generatedPathCovers, isGeneratedPathList } from "./dispatch-briefing-support-1.mjs";

// C66 TM: the bound comes from the host-commit finalizer, loaded only when a build reaches the registry-lock wait: the public --help path reads no
// private state and must not load that module graph (the audit in dispatch-briefing.test.mjs pins it). An unloadable module means the short wait, as before.
const hostCommitHoldBoundMs = ({ runner }) => {
  try { return createRequire(import.meta.url)("../lib/native-goldfish-host-finalizer.mjs").hostCommitHoldBoundMs({ runner }); } catch { return null; }
};

/** Invariants the host relies on that no flag combination should be able to break. */
export function assertBindingInvariants(binding) {
  const checks = binding?.itemDelivery?.checks;
  if (!Array.isArray(checks) || checks.length !== 1 || !Array.isArray(binding.allowedPaths)) refuse("DBG-BINDING-INVALID", "the binding must carry exactly one item-delivery check");
  const [check] = checks;
  if (check.command !== undefined || check.verify !== undefined) {
    // D195: the calibration the command is registered in is a dependency, never a write path (the command stays human-approved).
    // ADR-0097: the same for the calibration holding the verify command of a maintenance check.
    const named = check.command !== undefined ? `command check ${check.command}` : `check ${CONFIGURED_VERIFY_CHECK}`;
    if (binding.allowedPaths.includes(check.path)) refuse("DBG-CHECK-COMMAND-PATH-WRITABLE", `the calibration ${check.path} of ${named} must not be among the allowed paths`);
    if (!check.dependencies.includes(check.path)) refuse("DBG-BINDING-INVALID", `the calibration ${check.path} must be a dependency of ${named}`);
  } else if (!binding.allowedPaths.includes(check.path) || !check.dependencies.includes(check.path)) {
    refuse("DBG-CHECK-NOT-IN-PATHS", `check ${check.path} is not among the allowed paths`);
  }
  if (!binding.allowedPaths.every((path) => check.dependencies.includes(path))) refuse("DBG-BINDING-INVALID", "every allowed path must be a dependency of the check");
  const delivery = validateItemDeliveryBriefing(binding.itemDelivery);
  if (!delivery.ok) refuse("DBG-BINDING-INVALID", `item delivery is invalid: ${delivery.code}${delivery.detail?.condition === undefined ? "" : ` at ${delivery.detail.condition}`}; repair: fix that field of the package or its check, then build again`);
}

function dependencyInterfaceViews(touchedModules, allModules) {
  const consumers = new Map();
  for (const module of touchedModules) {
    for (const id of module.allowedDependencies) {
      if (!consumers.has(id)) consumers.set(id, []);
      consumers.get(id).push(module.id);
    }
  }
  const ids = [...consumers.keys()];
  const lines = ids.slice(0, INTERFACE_VIEW_MAX_DEPENDENCIES).map((id) => {
    const who = `allowed dependency of ${consumers.get(id).map((c) => `\`${c}\``).join(", ")}`;
    const dependency = allModules.find((m) => m.id === id);
    if (!dependency) return `- Architecture, interface of \`${id}\` (${who}): the map has no module with this id.`;
    const said = dependency.responsibility.trim().replace(/\s+/gu, " ");
    const responsibility = said.length > INTERFACE_VIEW_MAX_RESPONSIBILITY ? `${said.slice(0, INTERFACE_VIEW_MAX_RESPONSIBILITY - 3)}...` : said.replace(/\.?$/u, ".");
    const contracts = dependency.publicContracts;
    const shown = contracts.slice(0, INTERFACE_VIEW_MAX_CONTRACTS).map((p) => `\`${p}\``).join(", ");
    const more = contracts.length > INTERFACE_VIEW_MAX_CONTRACTS ? ` and ${contracts.length - INTERFACE_VIEW_MAX_CONTRACTS} more` : "";
    return `- Architecture, interface of \`${id}\` (${who}): ${responsibility} ${contracts.length ? `Public contracts ${shown}${more}.` : "No public contracts are declared."}`;
  });
  if (ids.length > INTERFACE_VIEW_MAX_DEPENDENCIES) lines.push(`- Architecture: ${ids.length - INTERFACE_VIEW_MAX_DEPENDENCIES} more allowed dependencies are not shown; the map concept files name them.`);
  return lines;
}

/**
 * FB3-PF-54 (D56 (1)): the architecture map's facts for the touched paths, one line per owning
 * module, so a briefing names the boundary instead of leaving it to whoever writes the context.
 * Prose only: no parser reads these lines, and no map is never a refusal.
 */
/**
 * C42: selective shared-module fan-in hint (zero toil on leaf/1-to-1 modules).
 * For each touched module depended on by >= 2 other governed modules in `architecture/map/`,
 * emits one concise line naming those dependent modules so the implementor checks sibling
 * callers and shared contracts before changing exported behavior. Pure, bounded, prose only.
 */
const SHARED_MODULE_FANIN_THRESHOLD = 2;
const SHARED_MODULE_FANIN_MAX_LISTED = 8;

export function sharedModuleFanInLines(touchedModules, allModules) {
  const lines = [];
  for (const mod of touchedModules) {
    const dependents = (Array.isArray(allModules) ? allModules : [])
      .filter((other) => other && other.id !== mod.id && Array.isArray(other.allowedDependencies) && other.allowedDependencies.includes(mod.id))
      .map((other) => other.id)
      .sort((a, b) => a.localeCompare(b));
    if (dependents.length < SHARED_MODULE_FANIN_THRESHOLD) continue;
    const shown = dependents.slice(0, SHARED_MODULE_FANIN_MAX_LISTED).map((id) => `\`${id}\``).join(", ");
    const overflow = dependents.length > SHARED_MODULE_FANIN_MAX_LISTED ? ` and ${dependents.length - SHARED_MODULE_FANIN_MAX_LISTED} more` : "";
    lines.push(`- Architecture fan-in (shared module \`${mod.id}\`): depended on by ${dependents.length} governed module(s) (${shown}${overflow}); check sibling callers and shared contracts in \`architecture/map/${mod.id}.md\` before changing exported behavior.`);
  }
  return lines;
}

export function architectureContextLines(root, paths, loadMap = loadMapBundle) {
  if (!existsSync(resolve(root, "architecture/map"))) return ["- Architecture: this project has no architecture map (`architecture/map`)."];
  const bundle = loadMap(root);
  if (!bundle.ok) return [`- Architecture: the map does not load (${bundle.errors.length} error(s)); \`architecture-boundary-check.mjs --root <root>\` names them.`];
  const byModule = new Map();
  const unowned = [];
  for (const path of paths) {
    const owners = owningModules(path, bundle.modules);
    if (owners.length !== 1) { unowned.push(path); continue; }
    if (!byModule.has(owners[0].id)) byModule.set(owners[0].id, { module: owners[0], paths: [] });
    byModule.get(owners[0].id).paths.push(path);
  }
  const sortedTouched = [...byModule.values()].sort((a, b) => a.module.id.localeCompare(b.module.id));
  const lines = sortedTouched.map(({ module, paths: owned }) => {
    const deps = module.allowedDependencies.length ? module.allowedDependencies.map((id) => `\`${id}\``).join(", ") : "none";
    const contracts = module.publicContracts.length ? `; public contracts ${module.publicContracts.slice(0, 8).map((p) => `\`${p}\``).join(", ")}${module.publicContracts.length > 8 ? ` and ${module.publicContracts.length - 8} more` : ""}` : "";
    return `- Architecture, module \`${module.id}\` (${owned.map((p) => `\`${p}\``).join(", ")}): ${module.responsibility.trim().replace(/\.?$/u, ".")} Imports only within the module or from: ${deps}${contracts}.`;
  });
  const touchedModules = sortedTouched.map(({ module }) => module);
  lines.push(...dependencyInterfaceViews(touchedModules, bundle.modules));
  lines.push(...sharedModuleFanInLines(touchedModules, bundle.modules));
  if (unowned.length) lines.push(`- Architecture: no single module owns ${unowned.map((p) => `\`${p}\``).join(", ")}; the boundary check reports such a source file until the map assigns it.`);
  return lines;
}

/**
 * ADR-0095: the approved Spec addenda of the Spec's feature package, one line each, so a correction is read together with the Spec it
 * corrects. Prose only, like the architecture lines: no addendum is an empty list, a package the reader refuses is named, never a refusal.
 */
export function specAddendumContextLines(root, specPath) {
  const featureId = typeof specPath === "string" ? specPath.split("/")[1] : null;
  const manifestPath = featureId ? resolve(root, "specs", featureId, "lifecycle.json") : null;
  if (manifestPath === null || !existsSync(manifestPath)) return [];
  let manifest;
  try { manifest = JSON.parse(readFileSync(manifestPath, "utf8")); } catch { return [`- Spec addenda: \`specs/${featureId}/lifecycle.json\` is not JSON; ask the Coordinator before relying on \`${specPath}\` alone.`]; }
  const read = readSpecAddenda({ root, featureId, manifest });
  if (!read.ok) return [`- Spec addenda: the registered addenda of \`specs/${featureId}\` do not read back (${read.findings.slice(0, 2).join("; ")}); stop and report it, do not implement against the Spec alone.`];
  return read.applied.map((addendum) => `- Spec addendum (ADR-0095, PO-approved, part of the Spec): \`${addendum.path}\` (sha256 \`${addendum.sha256}\`) corrects ${addendum.findingIds.map((id) => `\`${id}\``).join(", ")}; where it and \`${specPath}\` differ, the addendum wins.`);
}

/**
 * The acceptance of a binding: the Spec path, the criterion locator (its byte span) and the item id. One function for the binding and for the readiness probe.
 * `soft` is the caller's refusal: `refuse` (it throws, the first refusal ends the call) or the probe's collector. Under the collector a refusal that leaves no locator
 * (no acceptance row, an ambiguous row or id, a criterion the Spec does not state) is recorded and returned as `unlocated` with `locator` and `itemId` null, so the
 * probe goes on with the checks that need neither. A caller that sees `unlocated` must never build a binding: it holds no locator, and none is invented.
 * @returns {{ specPath: string, specBytes: Buffer, locator: object|null, itemId: string|null, unlocated: {code: string, message: string}|null }}
 */
export function resolveAcceptance(root, { spec, criterion, item, maintenance = false }, { soft = refuse, warnings = [], defaultSpecPath = defaultSpecPathFromState } = {}) {
  const specPath = spec ?? defaultSpecPath(root);
  if (typeof specPath !== "string" || specPath === "") refuse("DBG-SPEC-UNRESOLVED", "no --spec was given and the project authority state names no plan spec; pass --spec");
  if (!/^specs\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/[A-Za-z0-9_./-]+$/u.test(specPath) || specPath.split("/").some((part) => part === "." || part === ".." || part === "")) {
    refuse("DBG-SPEC-PATH", `spec path ${JSON.stringify(specPath)} must be specs/<feature>/<file>`);
  }
  const specBytes = readRepoFile(root, specPath);
  if (!specBytes || specBytes.byteLength < 1) refuse("DBG-SPEC-UNREADABLE", `spec ${specPath} is not a readable regular file under --root`);
  let locator = null;
  let itemId = null;
  let unlocated = null;
  const lacking = (code, message) => { soft(code, message); unlocated = { code, message }; };
  if (maintenance) {
    // No criterion: the item id is derived exactly as for a consumer criterion, <spec folder>.<item>.
    itemId = `${specPath.split("/")[1]}.${item}`;
    if (!ITEM_ID.test(itemId)) refuse("DBG-ITEM-ID", `derived item id ${JSON.stringify(itemId)} does not match ${ITEM_ID}`);
  } else if (criterion !== undefined) {
    // Generic route: a consumer's own `AC-<n>`; the item id is derived, no backlog item is involved.
    let occurrences;
    try { occurrences = findCriterionOccurrences(specBytes, criterion); } catch { refuse("DBG-SPEC-UNREADABLE", `spec ${specPath} is not valid UTF-8`); }
    const [only] = occurrences;
    if (occurrences.length === 0) lacking("DBG-CRITERION-MISSING", `${criterion} is not stated in ${specPath} in a supported shape: ${CRITERION_SHAPES}`);
    else if (occurrences.length > 1) lacking("DBG-CRITERION-AMBIGUOUS", `${occurrences.length} places in ${specPath} state ${criterion} (${occurrences.map((entry) => entry.shape).join(", ")}); exactly one is required`);
    else if (only.endByte - only.startByte > MAX_CRITERION_BYTES) lacking("DBG-CRITERION-TOO-LONG", `${criterion} is ${only.endByte - only.startByte} bytes in ${specPath}; the locator span is limited to ${MAX_CRITERION_BYTES}`);
    else {
      locator = {
        schema: "pipeline.critic-criterion-locator.v1",
        sourcePath: specPath,
        sourceSha256: sha256(specBytes),
        criterionId: criterion,
        startByte: only.startByte,
        endByte: only.endByte,
        excerptSha256: sha256(specBytes.subarray(only.startByte, only.endByte)),
      };
      requireAcceptedCriterion(specBytes, specPath, locator, `${criterion} of item ${item}`, activeFeatureIdFromState(root) ?? undefined);
      itemId = `${specPath.split("/")[1]}.${item}`;
      if (!ITEM_ID.test(itemId)) refuse("DBG-ITEM-ID", `derived item id ${JSON.stringify(itemId)} does not match ${ITEM_ID}`);
    }
  } else {
    const needle = `Original Alfred item ${item} is delivered`;
    let rows;
    try { rows = findCriterionRows(specBytes, needle); } catch { refuse("DBG-SPEC-UNREADABLE", `spec ${specPath} is not valid UTF-8`); }
    if (rows.length === 0) lacking("DBG-AC-ROW-MISSING", `no --criterion was supplied (consumer Specs with AC-<n> criteria bind them with --criterion AC-<n> or package field "criterion": "AC-<n>" in addition to the required "ac" summary field), and no 3-column acceptance row in ${specPath} names "${needle}" (item ${item}); repair: if this is a consumer feature Spec or a fresh fix-wave attempt covered by an existing accepted criterion, bind that actual criterion with --criterion AC-<n> and keep its approved Spec text unchanged; otherwise obtain the missing acceptance authority through the normal design route: add the table row \`| AC-<n> | <criterion text containing "${needle}"> | backlog/items/<file>.md |\` to the Spec there (the Evidence cell names the item's backlog file), never in a delivery dispatch`);
    else if (rows.length > 1) lacking("DBG-AC-ROW-AMBIGUOUS", `${rows.length} acceptance rows in ${specPath} name "${needle}" (item ${item})`);
    else if (!isCriterionId(rows[0][0].value)) lacking("DBG-AC-ROW-ID", `the row naming item ${item} has id cell ${JSON.stringify(rows[0][0].value)}, not ${CRITERION_ID_FORMS}`);
    else {
      const [idCell, criterionCell, evidenceCell] = rows[0];
      locator = {
        schema: "pipeline.critic-criterion-locator.v1",
        sourcePath: specPath,
        sourceSha256: sha256(specBytes),
        criterionId: idCell.value,
        startByte: criterionCell.startByte,
        endByte: criterionCell.endByte,
        excerptSha256: sha256(specBytes.subarray(criterionCell.startByte, criterionCell.endByte)),
      };
      requireAcceptedCriterion(specBytes, specPath, locator, `${idCell.value} of item ${item}`, activeFeatureIdFromState(root) ?? undefined);
      const itemPath = /backlog\/items\/[A-Za-z0-9][A-Za-z0-9._-]*\.md/u.exec(evidenceCell.value)?.[0];
      if (!itemPath) refuse("DBG-ITEM-EVIDENCE-MISSING", `the Evidence cell of ${idCell.value} names no backlog/items/*.md file (item ${item}); repair: put the item's backlog/items/<file>.md path in that row's Evidence cell, or file the item first (backlog/README.md) and name it there`);
      const itemBytes = readRepoFile(root, itemPath);
      if (!itemBytes) refuse("DBG-ITEM-UNREADABLE", `backlog item ${itemPath} named by ${idCell.value} is not a readable regular file`);
      const declaredId = parseAgentFrontmatter(itemBytes.toString("utf8")).id;
      itemId = declaredId;
      if (typeof declaredId !== "string" || !ITEM_ID.test(declaredId)) {
        itemId = `pipeline.${item}`;
        warnings.push({ code: "DBG-ITEM-ID-FALLBACK", path: itemPath, message: `${itemPath} has no usable id: frontmatter; fell back to ${itemId}` });
      }
    }
  }
  return { specPath, specBytes, locator, itemId, unlocated };
}

/**
 * C73 S4c: the acceptance findings of a package that has other field defects, so the probe reports the acceptance row (or the criterion) in the same run. Only when the item slug,
 * the Spec path and the criterion are themselves usable; nothing is guessed from a defective field. Never throws; reads the Spec and returns `[{ code, message }]`.
 */
export function packageAcceptanceFindings(root, parsed, deps = {}) {
  const usable = (value) => typeof value === "string" && value !== "";
  if (parsed === null || typeof parsed !== "object" || !usable(parsed.item) || !/^[a-z0-9][a-z0-9-]{0,127}$/u.test(parsed.item) || !usable(parsed.spec) || (parsed.criterion !== undefined && !usable(parsed.criterion))) return [];
  const found = [];
  try { resolveAcceptance(root, { spec: parsed.spec, criterion: parsed.criterion, item: parsed.item }, { soft: (code, message) => { found.push({ code, message }); }, defaultSpecPath: deps.defaultSpecPath }); }
  catch (error) { found.push({ code: typeof error?.code === "string" ? error.code : "DBG-INTERNAL", message: String(error?.message ?? error) }); }
  return found;
}

/** Build the binding, its block and the skeleton from parsed options. Throws BriefingRefusal. */
export function generateDispatchBinding(options, deps = {}) {
  const git = deps.git ?? defaultGit;
  const observePreflight = deps.observePreflight ?? observePipelineStartPreflight;
  const resolveBaseline = deps.resolveBaseline ?? resolveProtectedBaseline;
  const defaultSpecPath = deps.defaultSpecPath ?? defaultSpecPathFromState;
  const snapshotPluginRoot = deps.snapshotPluginRoot ?? snapshotPhysicalPluginRoot;
  const agentsDir = deps.agentsDir ?? DEFAULT_AGENTS_DIR;
  const warnings = [];
  // The readiness probe passes a collector: a refusal whose following steps need no value it would have produced is then recorded
  // and the generator goes on. Without a collector (every other caller) this IS refuse, so the refusals are unchanged.
  const soft = deps.softRefusals ? (code, message) => { deps.softRefusals.push({ code, message }); } : refuse;

  const { dispatchId, item, modelId, check } = options;
  // C20 G20-47: the namespaced spelling every refusal and the Claude dispatch call use (pipeline-core:goldfish-*) names the same
  // shipped role; a live Antigravity run lost a round trip on DBG-AGENT-TYPE-UNKNOWN for it. Accept it as its bare role name.
  const agentType = typeof options.agentType === "string" && options.agentType.startsWith("pipeline-core:")
    ? options.agentType.slice("pipeline-core:".length) : options.agentType;
  const runner = options.runner ?? "claude";
  const effortEscalation = options.effortEscalation;
  if (!RUNNERS.includes(runner)) refuse("DBG-RUNNER-UNKNOWN", `unknown runner ${JSON.stringify(runner)}; repair: pass --runner ${RUNNERS.join(" or ")} (default ${RUNNERS[0]}), or omit the flag for a Claude dispatch`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/u.test(dispatchId)) refuse("DBG-DISPATCH-ID", `dispatch id ${JSON.stringify(dispatchId)} must match [A-Za-z0-9][A-Za-z0-9._:-]{0,119}`);
  if (!/^[a-z0-9][a-z0-9-]{0,127}$/u.test(item)) {
    // Candidate 29 (AGY run 3, R6): the refusal did not say what the slug is. It is the bare item slug; the item id is derived from
    // it as <spec folder>.<item>, so a value that already carries the folder prefix names its repair.
    const bare = typeof item === "string" && item.includes(".") ? item.slice(item.lastIndexOf(".") + 1) : null;
    const repair = bare !== null && /^[a-z0-9][a-z0-9-]{0,127}$/u.test(bare)
      ? `; repair: pass --item ${bare} (the part after the dot), not the item id`
      : "; repair: pass the bare slug of the work item, for example the slice or criterion name in lowercase";
    refuse("DBG-ITEM-SLUG", `item slug ${JSON.stringify(item)} must be 1 to 128 lowercase letters, digits and hyphens, starting with a letter or digit. --item is the bare slug: the item id is derived as <spec folder>.<item> (with --criterion) or names the Alfred backlog item${repair}`);
  }
  if (options.criterion !== undefined && !isCriterionId(options.criterion)) refuse("DBG-CRITERION-ID", `criterion ${JSON.stringify(options.criterion)} must be ${CRITERION_ID_FORMS}`);
  if (!AGENT_TYPES.includes(agentType)) refuse("DBG-AGENT-TYPE-UNKNOWN", `unknown agent type ${JSON.stringify(agentType)}; expected one of ${AGENT_TYPES.join(", ")}`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(modelId)) refuse("DBG-MODEL-ID", `model id ${JSON.stringify(modelId)} is not a model identifier`);
  const commandId = check.startsWith(COMMAND_CHECK_PREFIX) ? check.slice(COMMAND_CHECK_PREFIX.length) : null;
  // ADR-0097 (K-28): a maintenance binding names a check that was red before the feature instead of a Spec criterion. Its check may
  // also be `verify:configured`, the calibration's top-level verify command (bound, like a command check, to the calibration file).
  const maintenance = options.maintenance === true;
  const configuredVerify = check === CONFIGURED_VERIFY_CHECK;
  if (configuredVerify && !maintenance) refuse("DBG-CHECK-VERIFY-MAINTENANCE-ONLY", `check ${CONFIGURED_VERIFY_CHECK} exists only in a maintenance binding (--maintenance, ADR-0097); an item that delivers a Spec criterion names a .test file or command:<id>`);
  if (maintenance && options.criterion !== undefined) refuse("DBG-MAINTENANCE-CRITERION", "a maintenance binding repairs a red check that no Spec criterion covers, so it names no --criterion; for work a criterion covers, drop --maintenance");
  const calibrationBound = commandId !== null || configuredVerify;
  // G20-65: `document:<owned path>` names one document of a documentation-only module's write scope as the item check.
  const documentPath = !calibrationBound && check.startsWith(DOCUMENT_CHECK_PREFIX) ? check.slice(DOCUMENT_CHECK_PREFIX.length) : null;
  if (maintenance && documentPath !== null) refuse("DBG-MAINTENANCE-DOCUMENT", "a document check proves a document exists, never that a red check turned green; a maintenance binding names a .test file, command:<id> or verify:configured");
  const checkFile = documentPath ?? check;
  for (const path of [...(calibrationBound ? [] : [checkFile]), ...options.paths]) {
    if (!validRepoPath(path)) {
      if (typeof path === "string" && path.endsWith("/")) {
        refuse("DBG-PATH-INVALID", `path ${JSON.stringify(path)} ends with "/" (a directory prefix); a write scope holds exact file paths, never directories; repair: list each exact file the dispatch edits or creates in "paths" (and "newFiles" for created files)`);
      }
      refuse("DBG-PATH-INVALID", `path ${JSON.stringify(path)} must be repository-relative without .., ., .git or backslash segments`);
    }
  }
  if (options.reconNote !== undefined && !isReconNotePath(options.reconNote)) {
    refuse("DBG-PATH-INVALID", `recon note ${JSON.stringify(options.reconNote)} must be a repository-relative file path under ${RECON_NOTE_PREFIXES.join(" or ")} without .., ., .git or backslash segments`);
  }
  if (documentPath !== null) {
    if (!DOCUMENT_CHECK_FILE.test(documentPath)) soft("DBG-CHECK-DOCUMENT-KIND", `check ${check} must name a document file (a path ending in .md, .mdx, .txt, .rst or .adoc); repair: name one of the documents of the documentation-only module, or use a .test file or command:<id>`);
    else if (options.documentationModule === undefined) soft("DBG-CHECK-DOCUMENT-MODULE", `check ${check} is the check of a documentation-only module (every owned path a document), and this dispatch names no such module; repair: dispatch through a briefing package that names "module" and "modulePlan" of a documentation-only module (for example "module": "docs", "modulePlan": "specs/<feature>/prd.md", "check": "document:docs/guide.md"; the module's ownedPaths in the PRD's architecture design are documents only), or use a .test.mjs, .test.cjs or .test.js file or command:<id> of a command the project calibration registers under verifyImpact`);
  } else if (!calibrationBound && !/\.test\.(?:mjs|cjs|js)$/u.test(check)) {
    // G20-65: the module is documentation-only (it owns only documents), so the repair names the document form.
    const documentRepair = options.documentationModule !== undefined && DOCUMENT_CHECK_FILE.test(check)
      ? `; module ${options.documentationModule} owns only documents. repair: name ${check} as the check in the document form ${DOCUMENT_CHECK_PREFIX}${check}` : "";
    soft("DBG-CHECK-NOT-TEST", `check ${check} must be a .test.mjs, .test.cjs or .test.js file (or command:<id> of a command the project calibration registers under verifyImpact)${documentRepair === "" ? `; repair: name a .test.mjs file as the check, or, for a check another runner executes (vitest, pgTAP, a script), register it as {"id": "<id>", "command": "<the real command>"} under verifyImpact.baseline in the project calibration (schema pipeline.project-verify-impact.v1), commit that calibration, and name command:<id> as the check` : documentRepair}`);
  }
  if (commandId !== null && !VERIFY_COMMAND_ID.test(commandId)) refuse("DBG-CHECK-COMMAND-UNKNOWN", `check ${check} does not carry a command id of the shape ${VERIFY_COMMAND_ID}`);
  let root;
  try { root = realpathSync(resolve(options.root ?? process.cwd())); } catch { refuse("DBG-ROOT-UNREADABLE", "--root cannot be resolved to a directory"); }
  // 17 (PO 2026-11-01): every route reads `allowedPaths` as EXACT files (this generator, the native host's `includes`, the attested
  // writer), so a directory given as `--path` used to become one useless entry and every file under it was "outside the scope".
  // A directory that exists is resolved here to the regular files it holds today. The expansion is a snapshot: the briefing says so
  // (DBG-DIRECTORY-EXPANDED) and a file created later has to be added by a new binding, not by a looser match.
  const expandedPaths = [];
  const directoryExpansions = [];
  for (const path of options.paths) {
    const listed = listDirectoryFiles(root, path);
    if (listed === null) { expandedPaths.push(path); continue; }
    if (listed.length === 0) refuse("DBG-PATH-EMPTY-DIRECTORY", `path ${path} is a directory without regular files; name the files the dispatch will create, one --path each (a write scope is a list of exact files)`);
    directoryExpansions.push({ path, files: listed });
    expandedPaths.push(...listed);
  }
  const allowedPaths = [...new Set([...(calibrationBound ? [] : [checkFile]), ...expandedPaths])].sort();
  for (const dir of allowedPaths) {
    const child = allowedPaths.find((candidate) => candidate.startsWith(`${dir}/`));
    if (child !== undefined) {
      refuse("DBG-PATH-DIRECTORY-PREFIX", `write scope includes both ${JSON.stringify(dir)} (a directory prefix) and ${JSON.stringify(child)} under it; a write scope holds exact file paths, never directories; repair: remove ${JSON.stringify(dir)} and list each exact file in "paths" (and "newFiles" for created files)`);
    }
  }
  if (allowedPaths.length > MAX_ALLOWED_PATHS) refuse("DBG-SCOPE-TOO-MANY-PATHS", `the write scope holds ${allowedPaths.length} exact files and the native host admits at most ${MAX_ALLOWED_PATHS}${directoryExpansions.length === 0 ? "" : ` (directories expanded: ${directoryExpansions.map((entry) => `${entry.path} -> ${entry.files.length}`).join(", ")})`}; split the work into several dispatches, each with its own exact files`);
  // C67 TC2 (ADR-0124): declared generated paths (from a briefing package) are checked against the FINAL write scope (a directory is expanded, a module scope derived).
  const generatedPaths = options.generatedPaths;
  if (generatedPaths !== undefined) {
    if (!isGeneratedPathList(generatedPaths)) refuse("DBG-GENERATED-PATH-INVALID", `generatedPaths must be 1 to 16 distinct repository-relative files or directory prefixes ending in "/" without .., ., .git, backslash or absolute forms; repair: fix the entries or drop the declaration`);
    const overlapping = generatedPaths.filter((entry) => allowedPaths.some((path) => generatedPathCovers(entry, path)));
    if (overlapping.length > 0) refuse("DBG-GENERATED-PATH-OVERLAP", `generated path(s) ${overlapping.join(", ")} cover files of the write scope (${allowedPaths.join(", ")}); a declared generated path is regenerated by the build-last step and never written by the dispatch; repair: remove the overlapping entry from generatedPaths or the file from the paths`);
  }
  for (const entry of directoryExpansions) {
    warnings.push({ code: "DBG-DIRECTORY-EXPANDED", path: entry.path, files: entry.files, message: `${entry.path} is a directory: the write scope lists its ${entry.files.length} regular file(s) as they exist now. A file created there later is outside the scope; bind it with a new --path (a new binding), never by widening the match` });
  }

  // D195: a command check is bound to the calibration file that registers it; the id must be registered at this commit.
  let commandCheckPath = null;
  if (commandId !== null) {
    commandCheckPath = (deps.calibrationRelPath ?? ((rootDir) => resolveAuthorityArtifactPath("calibration", { rootDir }).relPath))(root);
    let registered = null;
    let why = "";
    try {
      const configuration = (deps.readConsumerVerify ?? readConsumerVerifyConfiguration)(root);
      registered = [...configuration.baseline, ...configuration.areas.flatMap((area) => area.commands)].map((entry) => entry.id);
    } catch (error) { why = ` (${String(error?.message ?? error).slice(0, 160)})`; }
    if (registered === null || !registered.includes(commandId)) {
      soft("DBG-CHECK-COMMAND-UNKNOWN", `command ${commandId} is not registered in the project calibration ${commandCheckPath}${why}. repair: register it as {"id": "${commandId}", "command": "<the real verify command>"} under verifyImpact.baseline in ${commandCheckPath} (schema pipeline.project-verify-impact.v1), commit that calibration so the candidate commit of this briefing carries it, and run this command again`);
    }
    if (allowedPaths.includes(commandCheckPath)) soft("DBG-CHECK-COMMAND-PATH-WRITABLE", `the calibration ${commandCheckPath} that registers command ${commandId} must not be a --path of the same dispatch (the command stays human-approved)`);
  } else if (configuredVerify) {
    commandCheckPath = (deps.calibrationRelPath ?? ((rootDir) => resolveAuthorityArtifactPath("calibration", { rootDir }).relPath))(root);
    let fullCommand = null;
    let why = "";
    try { fullCommand = (deps.readConsumerVerify ?? readConsumerVerifyConfiguration)(root).fullCommand; }
    catch (error) { why = ` (${String(error?.message ?? error).slice(0, 160)})`; }
    if (fullCommand === null) soft("DBG-CHECK-VERIFY-UNCONFIGURED", `the project calibration ${commandCheckPath} has no verify command${why}; ${CONFIGURED_VERIFY_CHECK} names that command. repair: name the red check as a .test file or command:<id> instead`);
    if (allowedPaths.includes(commandCheckPath)) soft("DBG-CHECK-COMMAND-PATH-WRITABLE", `the calibration ${commandCheckPath} that holds the verify command must not be a --path of the same dispatch (the command stays human-approved)`);
  }
  if (maintenance) {
    // ADR-0097 Decision 2: test- or tooling-shaped paths only, never a gate-strength path, never under specs/. The host checks it again.
    const scope = maintenanceScopeRefusal(allowedPaths);
    if (scope !== null) soft("DBG-MAINTENANCE-SCOPE", `${scope.reason}; repair: ${scope.repair}`);
  }

  // Original acceptance: the criterion, its byte span, and (Alfred route only) the backlog item it names.
  // C73 S4c: `unlocated` is set only under the probe's collector (a refusal after which no locator exists); every other caller refuses there, as before.
  const { specPath, locator, itemId, unlocated } = resolveAcceptance(root, { spec: options.spec, criterion: options.criterion, item, maintenance }, { soft, warnings, defaultSpecPath });

  // PF-47: a dispatch id that already names a governed queue row must match it; the admission would refuse
  // the drift later under another name, so the binding refuses now and names the row's exact scope.
  const row = unlocated === null ? (deps.queueRow ?? defaultQueueRow)(root, dispatchId) : null;
  if (row && row.delivery?.status !== "unbound-legacy") {
    if (row.state !== "ready") soft("DBG-QUEUE-ROW-NOT-READY", `slice ${dispatchId} is ${row.state} in the governed queue and cannot be rebound; choose a new --dispatch-id`);
    if (row.delivery?.itemId !== itemId) soft("DBG-QUEUE-ROW-DRIFT", `slice ${dispatchId} belongs to item ${row.delivery?.itemId} in the governed queue, not ${itemId}; choose a new --dispatch-id`);
    const scope = [...(row.writeScope ?? [])].sort();
    if (JSON.stringify(scope) !== JSON.stringify(allowedPaths)) {
      const refined = isDirectoryScopeRefinement(root, scope, allowedPaths);
      if (refined.refined) {
        warnings.push({
          code: "DBG-QUEUE-DIRECTORY-SCOPE-REFINED",
          directories: refined.directories,
          message: `slice ${dispatchId} refines directory scope(s) ${refined.directories.join(", ")} in the governed queue to exact files (${allowedPaths.join(", ")})`,
        });
      } else {
        const checks = scope.filter((path) => /\.test\.(?:mjs|cjs|js)$/u.test(path));
        soft("DBG-QUEUE-ROW-DRIFT", `slice ${dispatchId} has the write scope ${scope.join(", ")} in the governed queue; this call gives ${allowedPaths.join(", ")}. Rebind with exactly that scope: --check ${commandId !== null || checks.includes(check) ? check : checks[0] ?? "<one .test file of it>"} (or --check command:<registered id> for a repository without a unit-test runner) and one --path for each other path, or choose a new --dispatch-id (slice-queue.mjs cancel ${dispatchId} --reason "<why>" --class <${CANCEL_CLASSES.join("|")}> first when it still holds a successor; pick the class that says why it ends: ${CANCEL_CLASSES.map((name) => `${name} = ${CANCEL_CLASS_HELP[name]}`).join("; ")})`);
      }
    }
  }

  // AC-175 part A (D209/D210): the bootstrap already observes continuity-source drift; a dispatch built on moved authority bytes
  // is an open recovery, not a silent pass. The same projection (observeContinuityAuthorityDrift), the same recovery, no new verb.
  // A project without a State or continuity, a malformed record, a failing observer and a current record all yield null here, so
  // none of them changes any output byte. A source that cannot be compared at all is a warning (bootstrap's fail-open reading).
  const continuityDrift = (() => {
    try { return (deps.observeContinuityDrift ?? ((rootDir) => observeContinuityAuthorityDrift({ rootDir })))(root) ?? null; } catch { return null; }
  })();
  const driftSources = continuityAuthorityDriftSources(continuityDrift);
  if (driftSources.changed.length > 0) {
    soft("DBG-CONTINUITY-AUTHORITY-DRIFT", continuityAuthorityDriftRefusalText(driftSources.changed, driftSources.unobservable));
  } else if (driftSources.unobservable.length > 0) {
    warnings.push({ code: "DBG-CONTINUITY-AUTHORITY-UNOBSERVABLE", message: `the continuity record binds digests for ${driftSources.unobservable.map((entry) => `${entry.role} ${entry.path}`).join(", ")}, which could not be compared with the checkout (missing, unsafe or not a single regular file); the dispatch was not checked against them. See the bootstrap advisory continuityAuthorityDrift` });
  }

  // D75 (A): a briefing for an item whose earlier attempt the governed queue cancelled as wrong-premise repeats that stop
  // unless it carries a recon note that corrects the premise. Other classes, other items and a repository without a queue
  // are not touched, and nothing in the output changes unless a note is given.
  const queueRows = (deps.queueRows ?? defaultQueueRows)(root) ?? [];
  const wrongPremise = (unlocated !== null ? [] : queueRows)
    .filter((entry) => entry?.state === "cancelled" && entry.cancelClass === "wrong-premise" && entry.delivery?.itemId === itemId && entry.id !== dispatchId)
    .map((entry) => entry.id).sort();  // K106: the duty ends once a slice of the SAME item was delivered (integrated: the lib's only completed-delivery status).
  // The integration read runs only when a wrong-premise cancel exists; any fault leaves the duty in force.
  const dutyEnded = wrongPremise.length > 0 && hasDeliveredSliceOfItem(queueRows, itemId, wrongPremise, deps.integratedSliceIds ?? defaultIntegratedSliceIds, root);
  if (wrongPremise.length > 0 && !dutyEnded) {
    const readNote = options.reconNote === undefined ? null : readRepoFile(root, options.reconNote);
    if (readNote === null || readNote.toString("utf8").trim() === "") {
      const fault = options.reconNote === undefined ? "none was given" : `${options.reconNote} is not a non-empty regular file under --root`;
      soft("DBG-RECON-REQUIRED", `slice ${dispatchId} re-dispatches item ${itemId}, whose earlier attempt ${wrongPremise.join(", ")} the governed queue cancelled as wrong-premise (${CANCEL_CLASS_HELP["wrong-premise"]}); a new briefing built on the same premise repeats that stop, so it must carry a recon note and ${fault}. repair: write a recon note (what the earlier attempt assumed, what the code or Spec actually shows, the corrected premise) under ${RECON_NOTE_PREFIXES.join(" or ")}, add it to the briefing package as "reconNote": "<repository-relative path>" (for the binding command: --recon-note <path>), and regenerate the briefing. Concretely, for this dispatch: write ${RECON_NOTE_PREFIXES[0]}recon-${dispatchId}.md, then add "reconNote": "${RECON_NOTE_PREFIXES[0]}recon-${dispatchId}.md" to the package (binding command: --recon-note ${RECON_NOTE_PREFIXES[0]}recon-${dispatchId}.md); no script writes the recon note: create the file with your file-write tool. This duty ends once a slice of item ${itemId} has been delivered (integrated into the candidate): after that no recon note is needed for this item`);
    }
  }

  // D196 (R1): warn, never refuse, when another slice of this item is started and unfinished (a running or budget-checkpointed owner).
  // D205: a started slice whose write scope is known and disjoint from this one is a parallel slice, not the owner of this outcome, so it is no warning;
  // an unknown scope or any overlap keeps the warning (the overlap itself is still refused below).
  const startedOwners = (() => { try { if (unlocated !== null) return []; const found = (deps.startedOwners ?? defaultStartedOwners)(root); return Array.isArray(found) ? found : []; } catch { return []; } })()
    .filter((entry) => entry && entry.itemId === itemId && entry.dispatchId !== dispatchId && typeof entry.dispatchId === "string")
    .filter((entry) => !(Array.isArray(entry.writeScope) && entry.writeScope.length > 0 && !scopesOverlap(allowedPaths, entry.writeScope)))
    .map((entry) => entry.dispatchId).sort();
  for (const owner of startedOwners) {
    warnings.push({ code: "DBG-CHECKPOINTED-OWNER", dispatchId: owner, message: `slice ${owner} of item ${itemId} is started and not finished, so a fresh dispatch for the same outcome is the successor route. Standard procedure: read its report, grant extra calls with node <plugin>/scripts/dispatch-budget-grant.mjs --agent-id <the agent id of that run> --extra <1..80> --reason "<why>" and resume the SAME agent through the runner's continuation route (SendMessage on Claude; on a runner without a budget counter there is no grant to record, so resume it with a fresh message that restates the remaining steps). A fresh dispatch is meant only for an agent that is lost or has run itself into a corner (successor reason elephant-restart, owner-lost, context-poisoned or new-vertical-outcome). To release the slice instead: node <plugin>/scripts/slice-queue.mjs cancel ${owner} --started --reason "<why>" --class budget. When its scope must change (a check it may not touch, a path outside its scope): cancel it with --class wrong-premise instead, land the diff it left with node <plugin>/scripts/goldfish-host-commit-recover.mjs plan, then brief the successor under a new id` });
  }

  // D76: the write scope is admitted only when it is disjoint from every other running dispatch of this checkout. The check
  // dependencies of this binding are its allowed paths (assertBindingInvariants), so one scope test covers both clauses.
  const others = (deps.runningDispatches ?? ((dir) => defaultRunningDispatches(dir, deps)))(root).filter((entry) => entry.dispatchId !== dispatchId);
  const unreadable = others.filter((entry) => !Array.isArray(entry.writeScope) || entry.writeScope.length === 0);
  for (const entry of others) {
    if (unreadable.includes(entry)) continue;
    const pairs = [];
    for (const path of allowedPaths) for (const theirs of entry.writeScope) if (scopesOverlap([path], [theirs])) pairs.push(path === theirs ? path : `${path} (against ${theirs})`);
    if (pairs.length === 0) continue;
    soft("DBG-SCOPE-OVERLAP", `the write scope of ${dispatchId} overlaps the write scope of running dispatch ${entry.dispatchId} (${entry.record ?? "open dispatch record"}, owner ${entry.verdict ?? "unknown"}) on ${pairs.join(", ")}; two dispatches writing the same paths in one checkout overwrite each other. repair, one of: bind this dispatch with a write scope disjoint from ${entry.dispatchId} (drop or narrow the overlapping --path); wait until ${entry.dispatchId} has a terminal dispatch record and bind again; if ${entry.dispatchId} is abandoned, finalize its record with a terminal outcome through the sanctioned dispatch-record writer; or run this dispatch in its own worktree`);
  }
  if (unreadable.length > 0) {
    warnings.push({ code: "DBG-RUNNING-SCOPE-UNKNOWN", message: `the write scope of running dispatch(es) ${unreadable.map((entry) => entry.dispatchId).join(", ")} could not be read (no governed queue row and no generated briefing under scratch/), so this binding was not checked against them; confirm the scopes are disjoint before dispatching` });
  }
  if (options.parallelCorrection === true) {
    const checked = validateParallelCorrectionScope({ root, dispatchId, allowedPaths, runningDispatches: others, modulePlan: options.modulePlan, loadMap: deps.loadMapBundle, readPrd: deps.readPrdModules });
    if (!checked.ok) soft(checked.code, checked.message);
  }
  const wavePolicy = evaluateCorrectionWavePolicy({
    root,
    dispatchId,
    agentType,
    effortEscalation: options.effortEscalation,
    parallelCorrection: options.parallelCorrection === true,
    allowedPaths,
    modulePlan: options.modulePlan,
    loadMap: deps.loadMapBundle,
    readPrd: deps.readPrdModules,
  });
  if (!wavePolicy.ok) soft(wavePolicy.code, wavePolicy.message);
  // C73 S4c: a probe that holds no locator ends here, after the checks that need neither the locator nor the item id; it re-raises the refusal it already recorded (the probe lists it once), never a binding.
  if (unlocated !== null) refuse(unlocated.code, unlocated.message);

  // PF-61: non-blocking stop-failure diagnostics of background Goldfish; removed on next successful completion.
  const stopFailures = (deps.stopFailures ?? defaultStopFailures)(root);
  const stopEntries = (Array.isArray(stopFailures) ? stopFailures : [])
    .filter((entry) => entry && typeof entry === "object" && entry.schema === STOP_FAILURE_SCHEMA && typeof entry.dispatchId === "string" && typeof entry.code === "string")
    .sort((a, b) => String(a.observedAt ?? "").localeCompare(String(b.observedAt ?? "")) || a.dispatchId.localeCompare(b.dispatchId));
  // W7 (PO 2026-10-30): a routine must be used, not only present. The settled pending states of finished dispatches make every authority
  // scan walk them and keep the stop-failure rule from retiring records; the typed step below is the routine-repair heal that clears both.
  // Read-only: this build never runs it.
  const settledPreview = (() => {
    try {
      const found = (deps.settledPending ?? readSettledPendingPreview)(root);
      return found && Number.isSafeInteger(found.settledCount) && found.settledCount >= 0 && Array.isArray(found.leavingDispatchIds) ? found : null;
    } catch { return null; }
  })();
  const leavingIds = new Set(settledPreview?.leavingDispatchIds ?? []);
  const leavingEntries = stopEntries.filter((entry) => leavingIds.has(entry.dispatchId));
  let preDispatch = null;
  let settledHealed = false;
  if (settledPreview !== null && (settledPreview.settledCount > 0 || leavingEntries.length > 0)) {
    const argv = ["node", fileURLToPath(new URL("./routine-repair.mjs", import.meta.url)), "run", "heal", "--root", root, "--reason", "retire settled pending states before dispatch"];
    // C72 W2-RT1 (C20): a build (never the read-only probe) retires settled pending states itself when no other dispatch runs; it was a manual pre-step before every worker.
    const healer = deps.softRefusals === undefined && others.length === 0 ? (deps.healSettled ?? (deps.settledPending === undefined ? (command) => spawnSyncClosed(command[0] === "node" ? process.execPath : command[0], command.slice(1), { encoding: "utf8", shell: false, outputThroughFiles: true, timeout: 170000 }) : null)) : null;
    let healed = false;
    if (healer !== null) { try { healed = healer(argv)?.status === 0; } catch { healed = false; } }
    if (healed) warnings.push({ code: "DBG-SETTLED-PENDING-HEALED", message: `${settledPreview.settledCount} settled pending states and ${leavingEntries.length} stop-failure record(s) of settled dispatches were retired by this build (routine-repair run heal); nothing is left to run before dispatching` });
    else {
      preDispatch = [{ kind: "routine-repair", argv, why: `${settledPreview.settledCount} settled pending states, ${leavingEntries.length} stop-failure records` }];
      // C29 (Glossover K-26): the printed command is copied into a shell, so every argument that is not a plain word is single-quoted
      // (the reason has spaces; a bare join split it and routine-repair refused with RR-ARGS).
      const shellWord = (value) => (/^[A-Za-z0-9_./:=@%+,-]+$/u.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);
      warnings.push({ code: "DBG-SETTLED-PENDING-HEAL", message: `${settledPreview.settledCount} settled pending states and ${leavingEntries.length} stop-failure record(s) of settled dispatches remain; this build is read-only and did not heal them; run before dispatching: ${argv.map(shellWord).join(" ")}` });
    }
    settledHealed = healed;
  }
  for (const entry of stopEntries.filter((row) => !leavingIds.has(row.dispatchId) || (preDispatch === null && !settledHealed))) {
    const name = typeof entry.file === "string" && entry.file !== "" ? entry.file : `stop-failure-${entry.dispatchId}.json`;
    warnings.push({ code: "DBG-HOST-COMMIT-STOP-FAILURE", dispatchId: entry.dispatchId, path: `${[STOP_FAILURE_DIR, STOP_FAILURE_LEGACY_DIR].map((parts) => parts.join("/")).find((rel) => rel === entry.directory) ?? STOP_FAILURE_DIR.join("/")}/${name}`, message: `background Goldfish ${entry.dispatchId} ended without a host commit (${entry.code}, status ${entry.status}, candidate ${entry.commit}, observed ${entry.observedAt}, ${stopFailureCauseText(entry)}); verify its diff, run the recovery plan command, apply with --expect-sha256, then rebuild (a hand commit draws a Critic warning); the diagnostic is removed by the next successful completion`, recovery: ["node", fileURLToPath(new URL("./goldfish-host-commit-recover.mjs", import.meta.url)), "plan", "--root", root, "--dispatch-id", entry.dispatchId] });
  }

  // Agent definition: effort, model alias and the maxTurns cliff.
  const resolved = resolveAgentModel(agentType, { agentsDir });
  if (!resolved) refuse("DBG-AGENT-UNRESOLVED", `no agent definition with a model for ${agentType} under the plugin agents directory`);
  if (typeof resolved.effort !== "string" || resolved.effort === "") refuse("DBG-AGENT-UNRESOLVED", `agent definition ${agentType} declares no effort`);
  // The check protects one thing: the briefed model must be the family the dispatch will really run (MP-29: only the
  // tool-layer `model` parameter of the dispatch call selects it; this flag states and checks the briefed id, nothing more,
  // and no effect on a Codex dispatch beyond that is claimed). Claude: the alias family of the agent definition. Codex: the
  // agent definition's alias is a Claude concept, so the id is checked against the model the Codex route yields for the role.
  let codexRoute = null;
  let modelExceptionUse = null;
  if (runner === "codex") {
    const taskRoute = DUTY_ROUTE_OF_AGENT[agentType];
    codexRoute = (deps.codexRoute ?? defaultCodexRoute)(taskRoute, root);
    if (!codexRoute || codexRoute.state === "unavailable" || typeof codexRoute.selector?.value !== "string") {
      refuse("DBG-MODEL-ROUTE-UNAVAILABLE", `the Codex route ${taskRoute} for ${agentType} is ${codexRoute?.state === "unavailable" ? "unavailable" : "not registered"} in the runner profile registry, so model id ${modelId} cannot be checked against it; repair: pick the --agent-type whose Codex route is available (${Object.entries(DUTY_ROUTE_OF_AGENT).map(([type, route]) => `${type} = ${route}`).join(", ")}; \`node <plugin-root>/scripts/model-role-dispatch-select.mjs --repo-root <repo> --runner codex --task-route ${taskRoute}\` shows the route), or dispatch with --runner claude`);
    }
    const expected = codexRoute.selector.value;
    const matches = codexRoute.selector.kind === "alias" ? modelBelongsToFamily(modelId, expected) : modelId === expected;
    if (!matches) {
      refuse("DBG-MODEL-FAMILY", `model id ${modelId} is not the model the Codex route ${taskRoute} selects for ${agentType} (${expected}); repair: pass --model-id ${expected} together with --runner codex, or omit --runner for a Claude dispatch`);
    }
  } else if (runner === "antigravity") {
    const taskRoute = DUTY_ROUTE_OF_AGENT[agentType];
    const expected = (deps.antigravityRoute ?? defaultAntigravityRoute)(taskRoute, root);
    if (typeof expected !== "string" || !ANTIGRAVITY_NATIVE_MODELS.includes(expected)) {
      refuse("DBG-MODEL-ROUTE-UNAVAILABLE", `the Antigravity route ${taskRoute} for ${agentType} is not registered in the runner profile registry, so model id ${modelId} cannot be checked against it; repair: pick the --agent-type whose Antigravity route is registered (${Object.entries(DUTY_ROUTE_OF_AGENT).map(([type, route]) => `${type} = ${route}`).join(", ")}), or dispatch with --runner claude`);
    }
    if (modelId !== expected) {
      refuse("DBG-MODEL-FAMILY", `model id ${modelId} is not the Antigravity native model alias the route ${taskRoute} selects for ${agentType} (${expected}); the accepted Antigravity aliases are ${ANTIGRAVITY_NATIVE_MODELS.join(", ")} (a Claude or Codex model id belongs to --runner claude or --runner codex); repair: pass --model-id ${expected} together with --runner antigravity, or omit --runner for a Claude dispatch`);
    }
  } else if (OTHER_PROVIDER_MODEL.test(modelId)) {
    // C23 (draft ADR "a project's pipeline.user.yaml owns its routing", decision 5): the Claude runner takes any model the project
    // configures, so only a model of another provider's family is refused: that is a wrong runner, not a configuration choice.
    const forms = acceptedFamilyForms(resolved.model);
    const accepted = forms === null ? "" : ` (for the ${resolved.model} family: accepted prefixes ${forms.prefixes.map((prefix) => `\`${prefix}\``).join(", ")}; for example \`${forms.example}\`)`;
    refuse("DBG-MODEL-FAMILY", `model id ${modelId} is a model of another provider's family, not a Claude model id or alias, and agent definition ${agentType} declares the ${resolved.model} family; repair: pass a Claude --model-id${accepted} (the id the dispatch will really run: the tool-layer \`model\` parameter of the dispatch call selects it, MP-29), or pass the --agent-type whose definition declares the family you mean (${AGENT_TYPES.join(", ")}); or pass --runner codex for a Codex dispatch (its model is then checked against the Codex route)${/^gemini/iu.test(modelId) ? `; a Gemini id belongs to an Antigravity dispatch: pass --runner antigravity with an alias of its route (${ANTIGRAVITY_NATIVE_MODELS.join(", ")}; the generated briefing is then the packet Prompt of the prepare request, references/antigravity-native-dispatch.md)` : ""}`);
  } else if (!modelBelongsToFamily(modelId, resolved.model)) {
    // C30G-M16: a model no configured route selects is admitted when a LIVE PO model exception names it (read-only here: the briefing never consumes; the
    // dispatch guard does, when it admits the dispatch). The generated briefing then says so in its dispatch metadata, so the Goldfish and the audit see it.
    const exceptionDecision = (deps.evaluateModel ?? evaluateDispatchModel)({ root, runner: "claude", subagentType: `pipeline-core:${agentType}`, model: modelId, dispatchId, dispatchKey: dispatchId, warn: () => {} });
    modelExceptionUse = exceptionDecision?.ok === true && exceptionDecision.exceptionUse ? exceptionDecision.exceptionUse : null;
    warnings.push(modelExceptionUse === null
      ? { code: "DBG-MODEL-DIFFERS-FROM-AGENT", message: `model id ${modelId} is not of the ${resolved.model} family that agent definition ${agentType} declares; it is admitted because the configuration names it, and the tool-layer \`model\` parameter of the dispatch call selects it (MP-29)` }
      : { code: "DBG-MODEL-EXCEPTION", message: `model id ${modelId} is not of the ${resolved.model} family that agent definition ${agentType} declares and no configured route selects it; it is admitted under the PO model exception ${modelExceptionUse.id} (alias ${modelExceptionUse.model}, requested by the PO at ${modelExceptionUse.requestedAt}, ${modelExceptionUse.by}); the tool-layer \`model\` parameter of the dispatch call selects it (MP-29) and the dispatch guard consumes the exception when it admits the dispatch` });
  }
  // The effort the run is briefed with: the Codex route's own effort for a Codex dispatch (the agent definition's effort is the Claude one).
  // Claude (C23): the configured route's effort for the duty is the briefed effort and the dispatch call carries it as the Agent tool's
  // per-invocation `effort` (it overrides the frontmatter field). A frontmatter effort that differs is a warning, not a refusal; an explicit
  // MP-05/MP-07 escalation above the route still records the frontmatter pin. An unreadable route keeps the frontmatter effort and says so.
  let effort = typeof codexRoute?.effort === "string" && codexRoute.effort !== "" ? codexRoute.effort : resolved.effort;
  let claudeRouteDuty = null;
  if (effortEscalation !== undefined && !EFFORT_ESCALATION_ACTS.includes(effortEscalation)) {
    refuse("DBG-EFFORT-ESCALATION-UNKNOWN", `--effort-escalation ${JSON.stringify(effortEscalation)} is not a recognised escalation act; repair: pass --effort-escalation ${EFFORT_ESCALATION_ACTS.join(" or ")} (the model-policy act that authorises the above-route effort; in a briefing package the key "effortEscalation"), or omit it`);
  }
  // Antigravity (C72 W4-K4, C54): the agent definition's effort is a Claude concept and used to be written into the briefing and the record as a default (`medium` while the
  // route selects `high`). The route model id the registry names ends in its effort (gemini-4-hydrogen-high): that effort is the declared one; none readable keeps the definition's and says so.
  if (runner === "antigravity") {
    const taskRoute = DUTY_ROUTE_OF_AGENT[agentType];
    const routeModel = (deps.antigravityRouteModel ?? defaultAntigravityRouteModel)(taskRoute, root);
    const routeEffort = (deps.antigravityRouteEffort ?? defaultAntigravityRouteEffort)(taskRoute, root);
    if (routeEffort !== null && Object.hasOwn(EFFORT_RANK, routeEffort)) {
      if (routeEffort !== effort) warnings.push({ code: "DBG-EFFORT-ROUTE-DIFFERS", message: `agent definition ${agentType} pins effort ${resolved.effort} (a Claude setting) but the configured Antigravity route ${taskRoute} names effort ${routeEffort} (route model ${JSON.stringify(routeModel ?? null)}); the binding records the route's effort ${routeEffort}. The host selects no effort: the record labels model and effort as declared, not observed` });
      effort = routeEffort;
    } else {
      warnings.push({ code: "DBG-EFFORT-ROUTE-UNKNOWN", message: `the registry entry of the Antigravity route ${taskRoute} for ${agentType} names no effort (${JSON.stringify(routeEffort ?? null)}), so the effort ${resolved.effort} of the agent definition (a Claude setting) is recorded as declared, not observed` });
    }
  }
  if (runner === "claude") {
    const taskRoute = DUTY_ROUTE_OF_AGENT[agentType];
    const route = (deps.claudeRoute ?? defaultClaudeRoute)(taskRoute, root);
    const routeEffort = route && route.state !== "unavailable" && typeof route.effort === "string" && route.effort !== "" ? route.effort : null;
    if (routeEffort === null) {
      warnings.push({ code: "DBG-EFFORT-ROUTE-UNKNOWN", message: `the Claude route ${taskRoute} for ${agentType} could not be read from the runner profile registry, so the effort ${resolved.effort} of the agent definition was not checked against the configured route` });
    } else if (routeEffort === resolved.effort) {
      claudeRouteDuty = taskRoute;
    } else if (effortEscalation !== undefined && (EFFORT_RANK[resolved.effort] ?? 0) > (EFFORT_RANK[routeEffort] ?? Infinity)) {
      claudeRouteDuty = taskRoute;
      warnings.push({ code: "DBG-EFFORT-ESCALATION", message: `${effortEscalation} escalation: agent definition ${agentType} pins effort ${resolved.effort}, above the ${routeEffort} the configured Claude route ${taskRoute} selects; the binding records ${resolved.effort}, the effort the run will really get` });
    } else {
      // C23 (draft ADR "a project's pipeline.user.yaml owns its routing", decision 6): the configured effort is admitted, never refused.
      // The generated dispatch call carries it as the Agent tool's per-invocation `effort`, which overrides the frontmatter field.
      claudeRouteDuty = taskRoute;
      effort = routeEffort;
      warnings.push({ code: "DBG-EFFORT-ROUTE-DIFFERS", message: `agent definition ${agentType} pins effort ${resolved.effort} but the configured Claude route ${taskRoute} selects effort ${routeEffort}; the binding records ${routeEffort} and the dispatch call carries it as the Agent tool's effort parameter (MP-29). A host older than Claude Code v2.1.292, or one with CLAUDE_CODE_EFFORT_LEVEL set, runs another effort (the frontmatter ${resolved.effort} at most): the SubagentStop observation reports the effort that really ran, and unobserved when the host reports none. To make the agent definition agree, align the effort of agents/${agentType}.md with the route` });
    }
  }
  let maxTurns;
  try { maxTurns = Number.parseInt(parseAgentFrontmatter(readFileSync(resolve(agentsDir, `${agentType}.md`), "utf8")).maxTurns, 10); } catch { maxTurns = NaN; }
  if (!Number.isSafeInteger(maxTurns)) refuse("DBG-AGENT-UNRESOLVED", `agent definition ${agentType} declares no integer maxTurns`);
  const budget = toolBudgetFor(agentType, maxTurns, options.estimatedToolCalls, options.estimateFloor);
  const budgetEnforcement = budgetEnforcementFor(runner);
  if (budgetEnforcement !== "enforced") warnings.push({ code: "DBG-BUDGET-UNENFORCED", runner, budgetEnforcement, message: `${runner} has no tool-call counter: the briefing's cap is self-policed and no hook stops the agent at ${budget.budget} calls (a measured Codex child payload would be needed to build one); plan the slice size and the hand-back checkpoint accordingly` });

  // The ruleset identity. The host only format-checks `rulesetSha` (64 hex) and copies it into its
  // receipt and the dispatch record, so a lesser-but-real identity of the same kind is admissible when
  // the loaded one is unavailable (it is, for a Claude local-development install: the preflight derives
  // a loaded identity only from a self-application checkout, a verified receipt or a Codex registry
  // binding). Order: loaded, installed, content hash of the loaded plugin root. Each fallback warns.
  let observation;
  let observationFault = null;
  const observeOnce = () => {
    observationFault = null;
    try { observation = observePreflight(preflightInputFor(runner, root)); } catch (error) { observation = undefined; observationFault = error?.code ?? "observer-threw"; }
  };
  observeOnce();
  let identity = observation?.rulesetSource?.loadedIdentity;
  let identityStatus = observationFault ?? (identity ? String(identity.status) : "absent");
  let rulesetSha = null;
  let rulesetFallback = null;
  let rulesetIdentitySource = "loaded";
  let rulesetFallbackIsWarning = false;
  // K12: a lock-held registry is a transient state, never a reason to settle for a lesser identity. Before any
  // fallback the lock is observed; a live or unjudgeable holder is waited for (bounded), the preflight is
  // observed again once it clears, and a lock that stays held is refused typed, naming the holder and the retry.
  if (!(identityStatus === "available" && typeof identity?.value === "string" && SHA.test(identity.value))) {
    const lockOf = deps.registryLock ?? defaultRegistryLock;
    const pause = deps.pause ?? sleepMs;
    const now = deps.now ?? Date.now;
    const waitStartedMs = now();
    let lock = lockOf(root);
    let waited = false, paused = false;
    // C66 TM (toil T34b): the registry lock is held across the host commit of a concurrent slice, so a LIVE holder is normally a stop hook that is committing. The
    // build waits for it as long as one host commit can take (derived from the declared SubagentStop timeout) plus the short registry wait for the hand-over;
    // every other owner, an undeclared timeout and the read-only probe keep the short wait. The output says that it waited and for how long.
    const holdBoundMs = deps.softRefusals === undefined ? hostCommitHoldBoundMs({ runner }) : null;
    const waitLimitMs = () => (lock?.owner === "live" && holdBoundMs !== null ? holdBoundMs + REGISTRY_LOCK_WAIT_MS : REGISTRY_LOCK_WAIT_MS);
    const holderOf = (held) => (held.pid === null || held.pid === undefined ? "an owner it does not record" : `pid ${held.pid}`);
    // C66 TL (toil T34): a lock whose owner is provably gone is retired here, not left for a manual heal: it can never clear by waiting. The
    // read-only probe (softRefusals) writes nothing and keeps its finding; any other owner keeps the refusal below. A holder that dies WHILE the build waits
    // (C66 TM) turns into this case at once, so the same step runs again after every pause.
    const retireDeadOwner = () => {
      if (!(lock?.status === "held" && lock.owner === "dead" && deps.softRefusals === undefined)) return;
      const retired = (deps.retireRegistryLock ?? defaultRetireRegistryLock)(root);
      if (retired?.status === "retired") warnings.push({ code: "DBG-REGISTRY-LOCK-RETIRED", message: `the session-authority registry lock held by ${lock.pid === null || lock.pid === undefined ? "an owner it does not record" : `pid ${lock.pid}`} (owner process gone, for ${lock.ageSeconds}s) was retired by this build, as heal does; it is retained aside${typeof retired.aside === "string" ? ` at ${retired.aside}` : ""}` });
      if (retired?.status === "retired" || retired?.status === "absent") { lock = lockOf(root); waited = true; }
    };
    retireDeadOwner();
    const firstHeld = lock?.status === "held" ? lock : null;
    while ((lock?.status === "held" && lock.owner !== "dead") && now() - waitStartedMs < waitLimitMs()) { pause(50); waited = true; paused = true; lock = lockOf(root); retireDeadOwner(); }
    const waitedSeconds = Math.round((now() - waitStartedMs) / 1000);
    if (paused && lock?.status !== "held" && firstHeld) warnings.push({ code: "DBG-REGISTRY-LOCK-WAITED", message: `waited ${waitedSeconds}s for the session-authority registry lock held by ${holderOf(firstHeld)} (${firstHeld.owner}) before the ruleset identity was read; it was released and the build went on` });
    if (lock?.status === "held") {
      const holder = holderOf(lock);
      refuse("DBG-RULESET-LOCK-HELD", `the session-authority registry lock is held by ${holder} (${lock.owner}${firstHeld !== null && firstHeld.owner !== lock.owner ? `, first seen ${firstHeld.owner} and gone while this build waited` : ""}, for ${lock.ageSeconds}s${paused ? `; this build waited ${waitedSeconds}s for it` : ""}) and no fallback ruleset identity is taken while it is (preflight status: ${identityStatus}); repair: ${lock.owner === "dead"
        ? `the owner is gone, so no wait will clear this and this build could not retire the lock itself: run \`node ${fileURLToPath(new URL("./session-authority-repair.mjs", import.meta.url))} heal --root ${root}\` (it retires a lock whose owner is provably gone), then retry this command`
        : "this start was not consumed: dispatch starts go one after another, so retry this command (send the same prompt again) after the running start has settled; to wait longer run `node <plugin-root>/scripts/session-authority-repair.mjs wait --root <repo> --timeout 120`; if the owner cannot be judged run `... release-lock --root <repo> --no-pipeline-running --reason \"<why>\"`"}`);
    }
    if (waited || observationFault === "SDC-LOCK-HELD") {
      observeOnce();
      for (let attempt = 0; attempt < 4 && observationFault === "SDC-LOCK-HELD" && deps.softRefusals === undefined && now() - waitStartedMs < waitLimitMs(); attempt += 1) {
        pause(50);
        observeOnce();
      }
      identity = observation?.rulesetSource?.loadedIdentity;
      identityStatus = observationFault ?? (identity ? String(identity.status) : "absent");
      if (observationFault === "SDC-LOCK-HELD") refuse("DBG-RULESET-LOCK-HELD", `the session-authority registry lock was still contended when the ruleset identity was read again, so no fallback identity is taken; repair: retry this command`);
    }
  }
  // C72 W3-K3 (C55): the order itself (loaded, installed, content hash) is written once, in lib/critic-packet-checkout.mjs; the lock wait above and the refusals below stay here.
  const resolvedRuleset = rulesetIdFromObservation(observation, { snapshot: snapshotPluginRoot });
  if (resolvedRuleset.source === "loaded") rulesetSha = resolvedRuleset.id;
  else {
    if (resolvedRuleset.source === "installed") {
      rulesetSha = resolvedRuleset.id;
      rulesetFallback = "installedIdentity.value of the preflight ruleset source";
      rulesetFallbackIsWarning = true; // a recorded identity, not proven to be the loaded plugin's own
    } else if (resolvedRuleset.source === "content-hash") {
      rulesetSha = resolvedRuleset.id;
      rulesetFallback = "content hash of the loaded plugin root (snapshotPhysicalPluginRoot, lib/public-core-observation.mjs)";
    }
    // The content hash of the loaded plugin root is a deterministic identity of that plugin (the only one a local-development
    // install has): informational via `rulesetIdentitySource`, no warning. Only the lesser installed identity still warns.
    if (rulesetFallback) rulesetIdentitySource = rulesetFallback;
    if (rulesetFallback && rulesetFallbackIsWarning) warnings.push({ code: "DBG-RULESET-FALLBACK", source: rulesetFallback, message: `the loaded ruleset identity is ${identityStatus}; used the ${rulesetFallback}` });
  }
  if (rulesetSha === null) {
    refuse("DBG-RULESET-UNAVAILABLE", `the loaded ruleset identity is not available (status: ${identityStatus}) and no installed identity or plugin-root content hash exists to fall back to`);
  }
  const rulesetVersion = observation.rulesetSource?.selectedPlugin?.version;
  const pipelineVersion = typeof rulesetVersion === "string" && rulesetVersion !== "" ? rulesetVersion : null;

  // Candidate: HEAD of --root, read-only.
  let candidateCommit;
  let candidateTree;
  try {
    candidateCommit = String(git(root, ["rev-parse", "HEAD"])).trim();
    candidateTree = String(git(root, ["rev-parse", "HEAD^{tree}"])).trim();
  } catch { refuse("DBG-GIT-HEAD", "git rev-parse HEAD failed under --root"); }
  if (!OID.test(candidateCommit) || !OID.test(candidateTree)) refuse("DBG-GIT-HEAD", "git returned a malformed commit or tree id");
  if (maintenance) {
    const identity = parseMaintenanceCheckSpelling(check);
    if (identity === null) soft("DBG-MAINTENANCE-CHECK", `check ${check} is not a maintenance check: a .test file, command:<id> or ${CONFIGURED_VERIFY_CHECK}`);
    else maintenanceReadiness(root, identity, { commit: candidateCommit, tree: candidateTree }, deps, soft);
  }
  try {
    if (String(git(root, ["status", "--porcelain", "--", specPath])).trim() !== "") {
      warnings.push({ code: "DBG-SPEC-UNCOMMITTED", path: specPath, message: `${specPath} differs from HEAD; the locator hashes the working-tree bytes, not the candidate's` });
    }
  } catch { warnings.push({ code: "DBG-SPEC-STATE-UNKNOWN", path: specPath, message: `git status failed for ${specPath}` }); }

  // Protected surface: a warning per matching path, naming the rule.
  const baseline = resolveBaseline({ rootDir: root });
  if (baseline?.status !== "ready") {
    warnings.push({ code: "DBG-BASELINE-UNAVAILABLE", message: "the protected baseline could not be resolved; no path was checked against it" });
  } else {
    for (const path of allowedPaths) {
      const rule = protectedBaselineRuleFor(baseline.entries, path);
      if (rule) warnings.push({ code: "DBG-PROTECTED-PATH", path, ruleId: rule.id, message: `${path} matches protected-baseline rule ${rule.id}` });
    }
    // C67 TC2 (ADR-0124): a declared generated path never overlaps a protected path (an entry is judged by its literal spelling; an unresolved baseline checks nothing, as above).
    for (const entry of generatedPaths ?? []) {
      const rule = protectedBaselineRuleFor(baseline.entries, entry);
      if (rule) refuse("DBG-GENERATED-PATH-PROTECTED", `generated path ${entry} matches protected-baseline rule ${rule.id}; a protected path is never generated output; repair: remove it from generatedPaths`);
    }
  }

  const declaredDiff = classifyCriticChangedPaths(allowedPaths);
  const binding = {
    schema: NATIVE_GOLDFISH_ITEM_BRIEFING_SCHEMA,
    dispatchId,
    candidateCommit,
    candidateTree,
    runner,
    role: `pipeline-core:${agentType}`,
    agentType,
    model: modelId,
    effort,
    rulesetSha,
    allowedPaths,
    ...(generatedPaths === undefined ? {} : { generatedPaths: [...generatedPaths] }),
    criticDecision: {
      schema: "pipeline.critic-required-decision.v1",
      trigger: {
        schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
        // C29 (Glossover K-29): guardrails and security are derived from the allowed paths with the classifier the host checks
        // the real diff with (criticDecisionPathFinding), so a write scope under docs/security/** or an auth path is never under-declared.
        diff: { mechanical: false, architecture: true, guardrails: declaredDiff.guardrails, security: declaredDiff.security },
      },
      appliedRow: "T1",
    },
    itemDelivery: {
      schema: "pipeline.item-delivery-briefing.v1",
      sliceId: dispatchId,
      itemId,
      ...(maintenance ? { maintenance: { schema: MAINTENANCE_BINDING_SCHEMA } } : { criterionLocator: locator }),
      checks: [!calibrationBound
        ? { id: `${dispatchId.toLowerCase()}-check`, path: checkFile, ...(documentPath === null ? {} : { document: documentPath }), dependencies: [...allowedPaths] }
        : { id: `${dispatchId.toLowerCase()}-check`, path: commandCheckPath, ...(configuredVerify ? { verify: "configured" } : { command: commandId }), dependencies: [...new Set([...allowedPaths, commandCheckPath])].sort() }],
    },
  };
  assertBindingInvariants(binding);
  // The host's Codex-native v3 shape names the agent by `nativeAgentType: "worker"` instead of `agentType` (the host derives
  // the agent type from the role); the Claude shape is serialised exactly as before.
  const serialised = runner === "codex"
    ? Object.fromEntries(Object.entries(binding).map(([key, value]) => (key === "agentType" ? ["nativeAgentType", "worker"] : [key, value])))
    : binding;

  const block = `${BLOCK_OPEN}\n${JSON.stringify(serialised)}\n${BLOCK_CLOSE}`;
  const field6 = [
    `- Ruleset: ${rulesetVersion ? `\`${rulesetVersion}\` · ` : ""}content identity \`${rulesetSha}\`${rulesetFallback ? ` (fallback: ${rulesetFallback})` : ""}.`,
    runner === "codex"
      ? `- Model/effort: \`${modelId}\` / ${effort} (${agentType}; Codex route \`${DUTY_ROUTE_OF_AGENT[agentType]}\`).`
      : runner === "antigravity"
        ? `- Model/effort: \`${modelId}\` / ${effort} (${agentType}; Antigravity native model alias, route \`${DUTY_ROUTE_OF_AGENT[agentType]}\`, route model \`${(deps.antigravityRouteModel ?? defaultAntigravityRouteModel)(DUTY_ROUTE_OF_AGENT[agentType], root) ?? "not registered"}\`).`
        : `- Model/effort: \`${modelId}\` / ${effort} (${agentType}; agent definition alias \`${resolved.model}\`${claudeRouteDuty === null ? "" : `; Claude route \`${claudeRouteDuty}\``}).`,
    ...(modelExceptionUse === null ? [] : [`- model exception: ${modelExceptionUse.model}, requested by the PO at ${modelExceptionUse.requestedAt} (${modelExceptionUse.by}); no configured route selects this model, it changes only the model of this dispatch, and the exception store (\`list\`) is the audit source.`]),
    `- Tier: ${agentType}. Worktree: {{WORKTREE}}.`,
    // PF-42: governed item admission reads these two lines (parseDispatchSlice); the skeleton carries them.
    `- Slice: ${dispatchId}`,
    `- Write scope: ${allowedPaths.join(", ")}`,
    // 17 (runner neutrality): only the Claude route counts a child's tool calls (hooks/guard-dispatch-budget.mjs). Another runner's briefing
    // says so in a machine-readable line, so the cap is a limit the agent polices itself on, never one described as counted.
    `- **Tool budget (${budgetEnforcement === "enforced" ? "TB-09, hard cap" : `TB-09, self-policed on ${runner}`}):** ≤${budget.budget} tool uses (tier default ${budget.tierCap}, 1.2 x the briefed estimate when higher, at most maxTurns ${maxTurns} - 15). 80 % checkpoint at about call ${budget.checkpoint}: stop editing and end the turn with an interim report naming what remains.`,
    ...(budgetEnforcement === "enforced" ? [] : [`- **Budget enforcement:** \`${budgetEnforcement}\` -- no hook on ${runner} counts your tool calls and none will stop you at the cap, so count them yourself, checkpoint at about call ${budget.checkpoint}, and hand back with a continuation card; a message that tells you to continue is not a grant.`]),
  ];
  const skeleton = [
    block, "", NATIVE_GOLDFISH_HOST_DIRECTIVE, "",
    `## Briefing ${dispatchId}: {{TITLE}}`, "",
    "### 1. Goal", "", "{{GOAL}}", "",
    "### 2. Context files", "", ...architectureContextLines(root, allowedPaths, deps.loadMapBundle), ...specAddendumContextLines(root, specPath), "", "{{CONTEXT_FILES}}", "",
    "### 3. DoD checks", "", "{{DOD_CHECKS}}", "",
    "### 4. Forbidden", "", "{{FORBIDDEN}}", "",
    "### 5. Stop conditions", "", "{{STOP_CONDITIONS}}", "",
    "### 6. Dispatch metadata", "", ...field6, "",
  ].join("\n");

  // Self-check: the host's own parser must accept exactly what is about to be handed out.
  if (skeleton.split(BLOCK_OPEN.slice(0, BLOCK_OPEN.lastIndexOf(":v") + 2)).length !== 2) refuse("DBG-SELFCHECK-MARKER", "the skeleton must contain the binding opening marker exactly once");
  // The host parser admits only claude and codex runners by default (the Claude and Codex host paths rely on that); the generator opts in to
  // antigravity so every field of an Antigravity skeleton is checked by the same parser as for Claude.
  const parsed = parseNativeGoldfishBriefing(skeleton, { runners: RUNNERS });
  if (!parsed.ok) refuse("DBG-SELFCHECK-PARSE", `the host parser rejects the generated skeleton: ${parsed.code}`);
  const { criticDecision: _decision, ...parsedAll } = parsed.binding;
  // The host adds `agentType` and `adapterVersion` to a Codex-native binding it reads back; neither is in the block.
  const { agentType: _derived, adapterVersion: _adapter, ...parsedCodex } = parsedAll;
  const parsedRest = runner === "codex" ? parsedCodex : parsedAll;
  const { criticDecision: _own, ...ownRest } = serialised;
  if (JSON.stringify(parsedRest) !== JSON.stringify(ownRest)) refuse("DBG-SELFCHECK-PARSE", "the host parser read back a different binding than was generated");
  const named = parseDispatchSlice(skeleton);
  if (named.sliceId !== dispatchId || JSON.stringify(named.writeScope) !== JSON.stringify([...allowedPaths])) refuse("DBG-SELFCHECK-SLICE", "the admission parser reads a different slice or write scope from the generated skeleton");

  // A Codex result carries `agentType` beside `nativeAgentType`, as the host's read-back does (renderGoldfishBriefing reads it).
  return { schema: DISPATCH_BINDING_SCHEMA, ok: true, block, binding: runner === "codex" ? { ...serialised, agentType } : binding, budgetEnforcement, skeleton, warnings, pipelineVersion, rulesetIdentitySource, ...(preDispatch === null ? {} : { preDispatch }) };
}
