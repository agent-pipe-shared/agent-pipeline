// SPDX-License-Identifier: SUL-1.0
/**
 * C68 D18 (AC-191): a design size budget that scales with the feature's complexity. Advisory only: it is measured and printed, never a refusal,
 * never a gate, never a state field. Measured cause: one runner spent 25.9 minutes of model time on the PRD, Spec and ADRs of a small feature,
 * 2.4 times another runner, and no size check existed. The budget is NEVER one fixed cap: a banking CRM with many modules and criteria carries a
 * comprehensive PRD and Spec per phase, a small feature a short one.
 *
 * Formula, per document kind: base(profile) + perModule x modules + perCriterion x criteria (an ADR is a flat budget for each ADR).
 * The constants are PROVISIONAL starting values (DESIGN_SIZE_BUDGET_TABLE, the one place they live): recalibrate them against recorded runs.
 *
 * Usage: `designSizeBudget({ profile, modules, criteria, adrs })` -> `{ profile, modules, criteria, adrs, prd, spec, adr }` (word budgets; `adr` is per ADR);
 * `measureDesignSize({ root, prdPath, specPath, adrPaths, profile })` -> per document the words, the budget and `within` | `over`, with the complexity
 * inputs it used; never throws (`{ ok: false, reason, line }` when it cannot measure); `formatDesignSizeLine(result)` -> the one advisory line.
 * The command line form is scripts/design-size-budget.mjs.
 *
 * Data read (never written): modules from the PRD `pipeline-architecture-design` block through `readPrdModules` (no block counts as 0 modules);
 * criteria from the Spec's `AC-n` rows through the host criterion parser `scanAcceptedCriterionRows` (distinct ids of valid normative rows);
 * profile `feature` | `epic` from the submitted plan. Words: whitespace-separated tokens holding a letter or digit, leaving out fenced code blocks and
 * everything from a `DE-REFERENCE-BELOW` marker line on (the German reference translation of a bilingual document).
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, posix, relative, resolve } from "node:path";

import { scanAcceptedCriterionRows } from "./critic-accepted-contract.mjs";
import { readPrdModules } from "./module-dispatch-scope.mjs";
import { proposeSlicesFromModules } from "./module-slice-proposal.mjs";
import { inspectAdrDraftBindings } from "./architecture-effective-decisions.mjs";

const adrDraftReferenceSlug = (ref) => (typeof ref === "string" ? /^(?:\.\/)?docs\/adr\/draft-([a-z0-9][a-z0-9-]{0,63})\.md$/u.exec(ref.trim())?.[1] ?? null : null);

export const DESIGN_SIZE_BUDGET_SCHEMA = "pipeline.design-size-budget.v1";
/** PROVISIONAL starting values, in words; recalibrate against recorded runs. The only place the constants live. */
export const DESIGN_SIZE_BUDGET_TABLE = Object.freeze({
  prd: Object.freeze({ base: Object.freeze({ feature: 1200, epic: 2500 }), perModule: 120, perCriterion: 40 }),
  spec: Object.freeze({ base: Object.freeze({ feature: 2000, epic: 4000 }), perModule: 150, perCriterion: 120 }),
  adr: Object.freeze({ each: 600 }),
});
export const OVER_BUDGET_TEXT = "over the complexity budget: say why in the presentation to the PO, or shorten";
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_COUNT = 1_000_000;

const count = (value) => (Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), MAX_COUNT) : 0);

/** The word budget per document kind for a profile and its complexity; throws a RangeError for a profile outside the table. */
export function designSizeBudget({ profile, modules, criteria, adrs } = {}) {
  const { prd, spec, adr } = DESIGN_SIZE_BUDGET_TABLE;
  if (!Object.hasOwn(prd.base, profile)) throw new RangeError(`profile must be one of ${Object.keys(prd.base).join(", ")}`);
  const m = count(modules), c = count(criteria);
  return { profile, modules: m, criteria: c, adrs: count(adrs),
    prd: prd.base[profile] + prd.perModule * m + prd.perCriterion * c,
    spec: spec.base[profile] + spec.perModule * m + spec.perCriterion * c,
    adr: adr.each };
}

/** Words of a design document: fenced code blocks and everything below a `DE-REFERENCE-BELOW` marker line are left out. */
export function countDesignWords(text) {
  if (typeof text !== "string") return 0;
  let total = 0, fence = null;
  for (const line of text.split(/\r?\n/u)) {
    if (/^\s*<!--\s*DE-REFERENCE-BELOW\b/u.test(line)) break;
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/u);
    if (fence !== null) { if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length) fence = null; continue; }
    if (marker) { fence = { char: marker[1][0], length: marker[1].length }; continue; }
    for (const token of line.split(/\s+/u)) if (/[\p{L}\p{N}]/u.test(token)) total++;
  }
  return total;
}

const readInside = (root, path) => {
  if (typeof root !== "string" || root === "") throw new Error("no root");
  if (typeof path !== "string" || path === "" || isAbsolute(path)) throw new Error("a document path must be repository-relative");
  const target = resolve(root, path), inside = relative(resolve(root), target);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) throw new Error(`${path} is outside the root`);
  try {
    const info = lstatSync(target);
    if (info.isFile() && !info.isSymbolicLink() && info.size <= MAX_BYTES) return readFileSync(target, "utf8");
  } catch { /* named below, without the host path of the system error */ }
  throw new Error(`${path} is not a readable regular file of at most 4 MiB`);
};
const status = (words, budget) => (words > budget ? "over" : "within");

/** The advisory line printed at present-plan; the over-budget sentence is added only when a document is over. */
export function formatDesignSizeLine(result) {
  if (result?.ok !== true) return `Design size: not measured (${typeof result?.reason === "string" ? result.reason : "no result"})`;
  const { prd, spec, adrs, inputs } = result;
  const over = [prd, spec, ...adrs].some((entry) => entry.status === "over");
  return `Design size: PRD ${prd.words} of ${prd.budget} words, Spec ${spec.words} of ${spec.budget} words (budget from profile ${inputs.profile}, ${inputs.modules} modules, ${inputs.criteria} criteria)${over ? `; ${OVER_BUDGET_TEXT}` : ""}`;
}

/** Measures the PRD, the Spec and any ADRs under `root` (repository-relative paths); read-only; never throws. */
export function measureDesignSize({ root, prdPath, specPath, adrPaths = [], profile = "feature" } = {}) {
  try {
    const prdText = readInside(root, prdPath), specText = readInside(root, specPath);
    const adrTexts = (Array.isArray(adrPaths) ? adrPaths : []).map((path) => ({ path, text: readInside(root, path) }));
    const found = readPrdModules(root, prdPath);
    const ids = new Set();
    for (const row of scanAcceptedCriterionRows(specText)) if (row.normative === true && row.valid !== false) ids.add(row.id);
    const budget = designSizeBudget({ profile, modules: found.ok ? found.modules.length : 0, criteria: ids.size, adrs: adrTexts.length });
    const doc = (path, text, limit) => { const words = countDesignWords(text); return { path, words, budget: limit, status: status(words, limit) }; };
    const result = { schema: DESIGN_SIZE_BUDGET_SCHEMA, ok: true,
      inputs: { profile, modules: budget.modules, criteria: budget.criteria, adrs: budget.adrs },
      prd: doc(prdPath, prdText, budget.prd), spec: doc(specPath, specText, budget.spec),
      adrs: adrTexts.map((entry) => doc(entry.path, entry.text, budget.adr)) };
    return { ...result, line: formatDesignSizeLine(result) };
  } catch (error) {
    const reason = typeof error?.message === "string" ? error.message : "error";
    return { schema: DESIGN_SIZE_BUDGET_SCHEMA, ok: false, reason, line: formatDesignSizeLine({ ok: false, reason }) };
  }
}

export const DESIGN_LINT_SCHEMA = "pipeline.design-lint.v1";

/** GF16-13: Lightweight local pre-review lint check run before the first Readiness dispatch. */
export function lintDesignPackage({ root, prdPath, specPath, adrPaths = [], profile = "feature" } = {}) {
  const fixes = [], checks = [];
  const addFix = (code, message, fix, severity = "error") => fixes.push({ code, severity, message, fix });
  let prdText = "", specText = "";
  try { prdText = readInside(root, prdPath); } catch (e) { addFix("LINT-PRD-MISSING", String(e?.message ?? "PRD unreadable"), `Ensure ${prdPath} exists inside the repository`); }
  try { specText = readInside(root, specPath); } catch (e) { addFix("LINT-SPEC-MISSING", String(e?.message ?? "Spec unreadable"), `Ensure ${specPath} exists inside the repository`); }

  // 1. Vertical-Slice-First declaration
  const hasVertical = /slice\s+order\s*\(\s*vertical\s+first\s*\)|vertical[- ]slice[- ]first/iu.test(specText);
  const verticalUnfilled = /slice\s+order\s*\(\s*vertical\s+first\s*\)\s*\*?\*?\s*\.?\s*\{\{/iu.test(specText);
  const hasJourney = /\bJourneys:/u.test(specText) && /\bAsserts:/u.test(specText);
  const prdModules = prdText ? readPrdModules(root, prdPath) : { ok: false, modules: [] };
  const moduleCount = prdModules.ok ? prdModules.modules.length : 0;
  const verticalOk = hasVertical && !verticalUnfilled && (moduleCount < 2 || hasJourney);
  checks.push({ id: "vertical-slice-first", ok: verticalOk });
  if (!verticalOk) addFix("LINT-VERTICAL-SLICE-FIRST", `Vertical-Slice-First check failed (${[!hasVertical || verticalUnfilled ? 'missing or unfilled "Slice order (vertical first)"' : "", moduleCount >= 2 && !hasJourney ? 'missing "Journeys:"/"Asserts:"' : ""].filter(Boolean).join("; ")})`, 'Add a concrete "**Slice order (vertical first).**" section and "Journeys:" + "Asserts:" on user-facing AC rows.');

  // 2. AC table rows (AC- format)
  const acRows = specText ? scanAcceptedCriterionRows(specText).filter((r) => r.normative === true && r.valid !== false) : [];
  const hasHeader = /^\|\s*#\s*\|\s*Criterion\s*\|\s*Evidence\s*\|/mu.test(specText);
  const hasRow = /^\|\s*AC-(?:[1-9][0-9]*|E[1-9][0-9]*-[0-9]+-[0-9]+)\s*\|/mu.test(specText);
  const hasPlaceholder = /WHEN <trigger>, the system SHALL <observable result>\.|REPLACE:\s*test path/iu.test(specText);
  const acOk = acRows.length > 0 && hasHeader && hasRow && !hasPlaceholder;
  checks.push({ id: "ac-table", ok: acOk, count: acRows.length });
  if (!acOk) addFix("LINT-AC-TABLE", `Acceptance criteria table check failed (${acRows.length} normative AC rows, header=${hasHeader}, row=${hasRow})`, 'Add a 3-column "| # | Criterion | Evidence |" table with concrete "| AC-<n> | ... | <test path> |" rows.');

  // 3. Module slice IDs
  let sliceIdsOk = true;
  if (!prdModules.ok) {
    sliceIdsOk = false;
    addFix("LINT-MODULE-SLICE-ID", `PRD architecture design block invalid (${prdModules.code ?? "unreadable"})`, "Include a valid ```pipeline-architecture-design``` block in the PRD.");
  } else if (prdModules.modules.length > 0) {
    const proposal = proposeSlicesFromModules(prdModules.modules);
    if (!proposal.ok) { sliceIdsOk = false; addFix("LINT-MODULE-SLICE-ID", `Module slice proposal failed (${proposal.code}: ${proposal.reason})`, "Fix module IDs, dependencies, or ownedPaths in the PRD architecture block."); }
    else {
      const missingSliceIds = proposal.slices.map((s) => s.id).filter((id) => !specText.includes(id));
      const missingVerify = prdModules.modules.filter((m) => !Array.isArray(m.verificationEntryPoints) || m.verificationEntryPoints.length === 0).map((m) => m.id);
      if (missingSliceIds.length > 0 || missingVerify.length > 0) {
        sliceIdsOk = false;
        addFix("LINT-MODULE-SLICE-ID", [missingSliceIds.length > 0 ? `Spec missing slice ID(s): ${missingSliceIds.join(", ")}` : "", missingVerify.length > 0 ? `Module(s) lack verificationEntryPoints: ${missingVerify.join(", ")}` : ""].filter(Boolean).join("; "), `Document every slice ID (${proposal.slices.map((s) => s.id).join(", ")}) in the Spec and set verificationEntryPoints in the PRD.`);
      }
    }
  }
  checks.push({ id: "module-slice-ids", ok: sliceIdsOk });

  // 4. Size-budget fit
  const budgetProfile = profile === "mini" ? "feature" : profile;
  const size = measureDesignSize({ root, prdPath, specPath, adrPaths, profile: budgetProfile });
  const overDocs = size.ok ? [...(size.prd.status === "over" ? [`PRD (${size.prd.words}/${size.prd.budget})`] : []), ...(size.spec.status === "over" ? [`Spec (${size.spec.words}/${size.spec.budget})`] : []), ...size.adrs.filter((a) => a.status === "over").map((a) => `${a.path} (${a.words}/${a.budget})`)] : [];
  const budgetOk = size.ok && overDocs.length === 0;
  checks.push({ id: "size-budget", ok: budgetOk });
  if (!size.ok) addFix("LINT-SIZE-BUDGET", `Size budget could not be measured (${size.reason})`, "Ensure PRD and Spec paths exist.");
  else if (overDocs.length > 0) addFix("LINT-SIZE-BUDGET", `Design document(s) exceed budget: ${overDocs.join(", ")}`, "Shorten verbose sections or record a budget rationale for the PO.");

  // 5. ADR draft binding
  let adrOk = true;
  if (typeof root === "string" && root !== "" && typeof prdPath === "string" && typeof specPath === "string") {
    const featureDirs = [...new Set([posix.dirname(prdPath.replace(/\\/gu, "/")), posix.dirname(specPath.replace(/\\/gu, "/"))])];
    const unbound = inspectAdrDraftBindings({ rootDir: root, featureDirs }).filter((e) => e.state === "unbound");
    let rawModules = prdModules.ok ? prdModules.modules : [];
    if (!prdModules.ok && prdText) {
      const m = /^```pipeline-architecture-design\r?\n([\s\S]*?)^```\s*$/mu.exec(prdText);
      if (m !== null) { try { const parsed = JSON.parse(m[1]); if (Array.isArray(parsed?.modules)) rawModules = parsed.modules; } catch { /* ignore */ } }
    }
    const citedDrafts = rawModules.flatMap((mod) => (Array.isArray(mod?.adrReferences) ? mod.adrReferences : []).filter((r) => adrDraftReferenceSlug(r) !== null).map((r) => `${mod.id}:${r}`));
    if (profile === "mini") {
      const ddbFence = /^```pipeline-design-decision-bindings\r?$/mu;
      const miniBindings = [];
      if (ddbFence.test(prdText)) miniBindings.push(`${prdPath} (pipeline-design-decision-bindings block)`);
      if (ddbFence.test(specText)) miniBindings.push(`${specPath} (pipeline-design-decision-bindings block)`);
      for (const dir of featureDirs) {
        if (!dir || dir === ".") continue;
        let names = [];
        try { names = readdirSync(resolve(root, dir)); } catch { names = []; }
        for (const name of names) {
          if (name === "prospective-architecture.json" || /^prospective-chat-selection-.+\.json$/u.test(name)) miniBindings.push(`${dir}/${name}`);
        }
      }
      if (miniBindings.length > 0) {
        adrOk = false;
        addFix("LINT-MINI-ADR-BINDING-FORBIDDEN", `mini profile forbids feature/epic ADR decision bindings: ${miniBindings.join(", ")}`, "Remove the pipeline-design-decision-bindings block and prospective-*.json files, discard unused ADR drafts with create-adr.mjs --discard, and set adrReferences: [] — or switch to --profile feature.");
      }
      if (unbound.length > 0 || citedDrafts.length > 0) {
        adrOk = false;
        addFix("LINT-ADR-DRAFT-UNBOUND", [unbound.length > 0 ? `unbound ADR draft(s): ${unbound.map((u) => u.path).join(", ")}` : "", citedDrafts.length > 0 ? `module adrReferences cite draft(s): ${citedDrafts.join(", ")}` : ""].filter(Boolean).join("; "), "Under mini, discard unused ADR drafts with create-adr.mjs --discard --reason \"...\" and set adrReferences: [] (do not run bind-adr-proposals.mjs under mini; switch to --profile feature if formal ADR materialization is wanted).");
      }
    } else if (unbound.length > 0 || citedDrafts.length > 0) {
      adrOk = false;
      addFix("LINT-ADR-DRAFT-UNBOUND", [unbound.length > 0 ? `unbound ADR draft(s): ${unbound.map((u) => u.path).join(", ")}` : "", citedDrafts.length > 0 ? `module adrReferences cite draft(s): ${citedDrafts.join(", ")}` : ""].filter(Boolean).join("; "), "Bind ADR proposals with bind-adr-proposals.mjs (or discard with create-adr.mjs --discard) and cite accepted docs/adr/NNNN-*.md paths.");
    }
  }
  checks.push({ id: "adr-draft-binding", ok: adrOk });
  return { schema: DESIGN_LINT_SCHEMA, ok: fixes.length === 0, checks, fixes, size };
}

/** GF16-13: Pre-structured Spec scaffold pre-populating Vertical-Slice-First, AC table, module slice IDs, size-budget, and Foundational decisions. */
export function renderPrestructuredSpecScaffold({ taskId = "<TASK_ID>", title = "<TITLE>", profile = "feature", modules = [], criteriaCount = 1, adrCount = 0 } = {}) {
  const list = Array.isArray(modules) ? modules : [];
  const budget = designSizeBudget({ profile: profile === "epic" ? "epic" : "feature", modules: list.length, criteria: Math.max(1, Number(criteriaCount) || 1), adrs: Math.max(0, Number(adrCount) || 0) });
  const sliceRows = list.length > 0 ? list.map((m) => { const id = typeof m?.id === "string" && m.id !== "" ? m.id : "core"; return `| ${id} | ${id.startsWith("slice-") ? id : `slice-${id}`} | ${Array.isArray(m?.ownedPaths) && m.ownedPaths.length > 0 ? m.ownedPaths.join(", ") : `src/${id}/**`} |`; }) : ["| core | slice-core | src/** |"];
  return [
    `# Spec ${taskId}: ${title}`, "",
    "| Field | Value |", "|---|---|", `| Profile | ${budget.profile} |`, "| Rigor level | 1 |", "| Risk class | medium |", "| Status | draft |", "",
    "### Size budget", "",
    `- Target word budgets (${budget.profile}, ${budget.modules} module(s), ${budget.criteria} criteria, ${budget.adrs} ADR(s)): PRD <= ${budget.prd} words · Spec <= ${budget.spec} words · ADR <= ${budget.adr} words each.`, "",
    "## Foundational decisions", "",
    "- DEC-01: State each foundational decision here with `ADR: ADR-NNNN`, `Register: <id>`, or `Not significant: <reason (>=12 chars)>`.", "",
    "### 1. The Problem", "", "Describe what is broken or missing, for whom, and why it matters now.", "",
    "### 2. Technical Plan", "",
    "**Slice order (vertical first).** First slice delivers one thin end-to-end user-reachable path (AC-1) before widening module-by-module.", "",
    "### Module slice IDs", "", "| Module | Slice ID | Owned paths |", "|---|---|---|", ...sliceRows, "",
    "### 3. Alternatives", "", "| Alternative | Rejected because |", "|---|---|", "| Alternative 1 | Reason rejected |", "",
    "### 4. Detailed Implementation", "", "| # | File (repo-relative) | Change | Rationale |", "|---|---|---|---|", "| 1 | src/index.mjs | modify | Core slice implementation |", "",
    "### 5. Acceptance criteria", "", "| # | Criterion | Evidence |", "|---|---|---|",
    "| AC-1 | WHEN the primary user flow runs, THE SYSTEM SHALL persist and render the expected state. Journeys: entry path; reload mid-transition; retry after error. Asserts: stored state matches expected output. | tests/core.test.mjs |", "",
  ].join("\n");
}
