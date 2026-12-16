// SPDX-License-Identifier: SUL-1.0
// C72 W3-P2 (B7, PO decision 2026-11-29 "check at design time"; module keying decided 2026-11-30). The reader of architecture/boundary-policy.json and the module-pair rule of the boundary check.
// A design declares dependencies per MODULE (`allowedDependencies` of its design block), a policy exception is keyed by the importing FILE. At plan approval every dependency the approved design declares
// between two modules is written into the policy as a module-pair entry {from, to, origin: "design-approval", designDigest}; the boundary check admits a file import whose importing and imported
// files are owned by exactly those two modules. An entry counts only while its designDigest is the digest of the ACTIVE approved design (an approved plan whose current PRD bytes the approval still binds)
// AND that design still declares the pair: a stale entry, a hand-added pair or an unreadable State admit nothing. The existing file-keyed exceptions are untouched.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { baselineBoundaryPolicy, parseArchitectureDesign } from "./architecture-design.mjs";
import { derivePlanLifecycle } from "./plan-spec-state-v2.mjs";
import { resolveProjectAuthorityPaths } from "./project-authority.mjs";

export const BOUNDARY_POLICY_SCHEMA = "pipeline.architecture-boundary-policy.v1";
export const BOUNDARY_POLICY_PATH = "architecture/boundary-policy.json";
export const DEFAULT_LINE_BOUND = 1000;
export const MODULE_PAIR_ORIGIN = "design-approval";
const POLICY_KEYS = new Set(["schema", "lineBound", "excludedPaths", "exceptions", "modulePairs", "compositionRoots"]);
const EXCEPTION_KEYS = Object.freeze({
  "unowned-path": ["rule", "path", "reason"],
  "ambiguous-ownership": ["rule", "path", "reason"],
  "forbidden-dependency": ["rule", "path", "target", "reason"],
  "over-line-bound": ["rule", "path", "maxLines", "reason"],
});
const SHA256 = /^[a-f0-9]{64}$/u;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export const nonEmpty = (value) => typeof value === "string" && value.trim().length > 0;
export const exactKeys = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
export const modulePairKey = (from, to) => `${from}\0${to}`;

export const defaultBoundaryPolicy = () => ({ lineBound: DEFAULT_LINE_BOUND, excludedPaths: [], exceptions: [], source: "default" });

/** Reads the optional policy; returns `{ok, policy}` or `{ok:false, errors}`. */
export function readBoundaryPolicy(rootDir) {
  const file = path.join(rootDir, BOUNDARY_POLICY_PATH);
  if (!existsSync(file)) return { ok: true, policy: defaultBoundaryPolicy() };
  let value;
  try { value = JSON.parse(readFileSync(file, "utf8")); }
  catch (error) { return { ok: false, errors: [`${BOUNDARY_POLICY_PATH}: not JSON (${error.message})`] }; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, errors: [`${BOUNDARY_POLICY_PATH}: must be an object`] };
  const errors = [];
  for (const key of Object.keys(value)) if (!POLICY_KEYS.has(key)) errors.push(`${BOUNDARY_POLICY_PATH}: unknown key "${key}"`);
  if (value.schema !== BOUNDARY_POLICY_SCHEMA) errors.push(`${BOUNDARY_POLICY_PATH}: schema must be ${BOUNDARY_POLICY_SCHEMA}`);
  const lineBound = value.lineBound ?? DEFAULT_LINE_BOUND;
  if (!Number.isInteger(lineBound) || lineBound < 1) errors.push(`${BOUNDARY_POLICY_PATH}: lineBound must be a positive integer`);
  const excludedPaths = value.excludedPaths ?? [];
  if (!Array.isArray(excludedPaths) || !excludedPaths.every((entry) => exactKeys(entry, ["pattern", "reason"]) && nonEmpty(entry.pattern) && nonEmpty(entry.reason))) {
    errors.push(`${BOUNDARY_POLICY_PATH}: excludedPaths is a list of {pattern, reason}, both non-empty`);
  }
  const exceptions = value.exceptions ?? [];
  if (!Array.isArray(exceptions)) errors.push(`${BOUNDARY_POLICY_PATH}: exceptions must be a list`);
  else {
    exceptions.forEach((entry, index) => {
      const keys = EXCEPTION_KEYS[entry?.rule];
      const shaped = keys && exactKeys(entry, keys) && nonEmpty(entry.path) && nonEmpty(entry.reason)
        && (entry.rule !== "forbidden-dependency" || nonEmpty(entry.target))
        && (entry.rule !== "over-line-bound" || (Number.isInteger(entry.maxLines) && entry.maxLines > 0));
      if (!shaped) errors.push(`${BOUNDARY_POLICY_PATH}: exceptions[${index}] must be {rule, path, reason} plus target (forbidden-dependency) or maxLines (over-line-bound)`);
    });
  }
  const modulePairs = value.modulePairs ?? [];
  if (!Array.isArray(modulePairs)) errors.push(`${BOUNDARY_POLICY_PATH}: modulePairs must be a list`);
  else {
    modulePairs.forEach((entry, index) => {
      const shaped = exactKeys(entry, ["from", "to", "origin", "designDigest"]) && nonEmpty(entry.from) && nonEmpty(entry.to)
        && entry.origin === MODULE_PAIR_ORIGIN && SHA256.test(entry.designDigest);
      if (!shaped) errors.push(`${BOUNDARY_POLICY_PATH}: modulePairs[${index}] must be {from, to, origin: "${MODULE_PAIR_ORIGIN}", designDigest} (from and to non-empty, designDigest a sha256 hex digest)`);
    });
  }
  const compositionRoots = value.compositionRoots ?? [];
  if (!Array.isArray(compositionRoots)) errors.push(`${BOUNDARY_POLICY_PATH}: compositionRoots must be a list`);
  else {
    compositionRoots.forEach((entry, index) => {
      const shaped = (exactKeys(entry, ["pattern", "reason"]) || (exactKeys(entry, ["pattern", "reason", "adr"]) && nonEmpty(entry.adr)))
        && nonEmpty(entry.pattern) && nonEmpty(entry.reason);
      if (!shaped) errors.push(`${BOUNDARY_POLICY_PATH}: compositionRoots[${index}] must be {pattern, reason, adr?} (non-empty)`);
    });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, policy: { lineBound, excludedPaths, exceptions, ...(modulePairs.length ? { modulePairs } : {}), ...(compositionRoots.length ? { compositionRoots } : {}), source: BOUNDARY_POLICY_PATH } };
}

/** The digest an approval-time entry is bound to: the sha256 of the parsed design block exactly as the materialization receipt records it (`designSha256`). */
export const designDigest = (design) => sha256(`${JSON.stringify(design, null, 2)}\n`);
/** Every dependency a design block declares between two of its modules, as `{from, to}` in declaration order. */
export const declaredModulePairs = (modules) => modules.flatMap((module) => (module.allowedDependencies ?? []).map((to) => ({ from: module.id, to })));

const insideRoot = (root, relative) => {
  const target = path.resolve(root, relative);
  if (typeof relative !== "string" || !target.startsWith(`${root}${path.sep}`)) throw new Error("path outside the project");
  return target;
};

/**
 * The approved design that is ACTIVE for `rootDir`: the plan approval of the selected State is current for the PRD and Spec bytes on disk (approved or implementing) and the PRD holds a design block.
 * `{ digest, pairs }`, or null when there is no such design or anything cannot be read; never throws.
 */
export function activeApprovedDesign(rootDir) {
  try {
    const root = path.resolve(rootDir);
    const selected = resolveProjectAuthorityPaths({ rootDir: root });
    if (selected.status !== "ready" || typeof selected.state !== "string") return null;
    const state = JSON.parse(readFileSync(insideRoot(root, selected.state), "utf8"));
    const authority = state.planApproval?.poGateAuthority;
    if (!nonEmpty(authority?.planPath) || !nonEmpty(authority?.specPath)) return null;
    const prd = readFileSync(insideRoot(root, authority.planPath)), spec = readFileSync(insideRoot(root, authority.specPath));
    const lifecycle = derivePlanLifecycle(state, { planSha256: sha256(prd), specSha256: sha256(spec) });
    if (!lifecycle.ok || !["approved", "implementing"].includes(lifecycle.status)) return null;
    const design = parseArchitectureDesign(prd.toString("utf8"));
    return { digest: designDigest(design), pairs: declaredModulePairs(design.modules) };
  } catch { return null; }
}

/** The set of `modulePairKey`s the check admits: entries of the policy bound to the active approved design that this design still declares. `reader` is injectable; the State is read only when the policy holds an entry. */
export function admittedModulePairs(policy, rootDir, reader = activeApprovedDesign) {
  if ((policy.modulePairs ?? []).length === 0) return new Set();
  let active = null;
  try { active = reader(rootDir); } catch { active = null; }
  if (!active) return new Set();
  const declared = new Set(active.pairs.map(({ from, to }) => modulePairKey(from, to)));
  return new Set(policy.modulePairs.filter((entry) => entry.designDigest === active.digest && declared.has(modulePairKey(entry.from, entry.to))).map((entry) => modulePairKey(entry.from, entry.to)));
}

/**
 * The approve-plan companion effect of B7: the policy bytes that carry the dependencies the approved design declares, as a publication target `{ path, bytes, preimageSha256? }`, or null when nothing changes.
 * `{ ok: false, code }` when the existing policy cannot be read (the approval is refused, never a policy silently skipped). Entries of an earlier design are replaced; every other byte of the policy is kept.
 * No policy is created ahead of the FIRST greenfield materialization (the map it writes carries the dependencies, and a policy there would turn the scaffold into an existing estate).
 */
export function designApprovalPolicyTarget(rootDir, planPath) {
  const root = path.resolve(rootDir);
  let design;
  try { design = parseArchitectureDesign(readFileSync(insideRoot(root, planPath), "utf8")); } catch { return { ok: true, target: null }; }
  const file = path.join(root, BOUNDARY_POLICY_PATH);
  const present = existsSync(file);
  if (!present && !existsSync(path.join(root, "architecture/design-materialization.json"))) return { ok: true, target: null };
  let before = null, base;
  if (present) {
    before = readFileSync(file);
    try { base = JSON.parse(before.toString("utf8")); } catch { base = null; }
    if (!base || typeof base !== "object" || Array.isArray(base)) return { ok: false, code: "BOUNDARY-POLICY-UNREADABLE" };
  } else base = baselineBoundaryPolicy(design.modules) ?? { schema: BOUNDARY_POLICY_SCHEMA, lineBound: DEFAULT_LINE_BOUND, excludedPaths: [], exceptions: [] };
  const digest = designDigest(design);
  const kept = (Array.isArray(base.modulePairs) ? base.modulePairs : []).filter((entry) => entry?.origin !== MODULE_PAIR_ORIGIN);
  const modulePairs = [...kept, ...declaredModulePairs(design.modules).map(({ from, to }) => ({ from, to, origin: MODULE_PAIR_ORIGIN, designDigest: digest }))];
  const { modulePairs: _replaced, ...rest } = base;
  const next = modulePairs.length === 0 ? rest : { ...rest, modulePairs };
  if (present && JSON.stringify(next) === JSON.stringify(base)) return { ok: true, target: null };
  if (!present && modulePairs.length === 0) return { ok: true, target: null };
  return { ok: true, target: { path: BOUNDARY_POLICY_PATH, bytes: `${JSON.stringify(next, null, 2)}\n`, ...(present ? { preimageSha256: sha256(before) } : {}) } };
}

/** C114 P1-D: non-blocking early warning threshold (90% of policy lineBound) so approaching files surface before hitting the hard block. */
export const LINE_BOUND_WARNING_RATIO = 0.9;

export function collectLineBoundWarnings(rows, lineBound, ratio = LINE_BOUND_WARNING_RATIO) {
  if (!Array.isArray(rows) || !Number.isInteger(lineBound) || lineBound < 1) return [];
  const threshold = Math.ceil(lineBound * ratio);
  return rows
    .filter((row) => !row?.test && Number.isInteger(row?.lines) && row.lines >= threshold && row.lines <= lineBound)
    .map((row) => ({ file: row.file, module: row.module ?? null, lines: row.lines, lineBound, remaining: lineBound - row.lines }))
    .sort((a, b) => b.lines - a.lines || String(a.file).localeCompare(String(b.file)));
}

export const LINE_BOUND_WARNING_SHOWN = 5;

export function lineBoundWarningLines(warnings, indent = "") {
  const list = Array.isArray(warnings) ? warnings : [];
  if (list.length === 0) return [];
  const shown = list.slice(0, LINE_BOUND_WARNING_SHOWN).map((w) => `${indent}warning (approaching line bound): ${w.file} has ${w.lines}/${w.lineBound} lines (${w.remaining} remaining before over-line-bound block; consider splitting before next edit)`);
  const more = list.length - shown.length;
  return more > 0 ? [...shown, `${indent}... and ${more} more file${more === 1 ? "" : "s"} approaching the line bound`] : shown;
}
