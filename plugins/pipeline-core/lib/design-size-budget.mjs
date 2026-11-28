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
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

import { scanAcceptedCriterionRows } from "./critic-accepted-contract.mjs";
import { readPrdModules } from "./module-dispatch-scope.mjs";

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
