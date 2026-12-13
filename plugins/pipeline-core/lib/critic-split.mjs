// SPDX-License-Identifier: SUL-1.0
/**
 * G20-72 (candidate 20e, AC-108): a review range too large for ONE Critic is split per module, and the merged verdict still ends in one SOURCE-issued verdict.
 *
 * Measured (greenfield, 2026-11-08): a whole-feature Critic reached its budget checkpoint at call 40 of 50 while still reading, and no Critic can exceed
 * `maxTurns - CLOSING_ALLOWANCE - 1` working calls whatever is granted. So the range is cut per module of the approved architecture plan; each module gets its own fresh Critic
 * (an ordinary Critic dispatch from the same template), and this module holds the three pure pieces every runner shares:
 *
 *   1. `buildCriticSplit`   the additive `split` the Critic preflight prints and `admit` binds (null when the range fits one Critic);
 *   2. `mergeSplitVerdicts` the merge (pass is the AND, findings and briefing violations the union, the trajectory the worst) with typed refusals;
 *   3. `attributeVerdict`   which entry a returned verdict belongs to (the first words of its `trajectory_evidence`: `scope:<entryId>`).
 *
 * Read-only on purpose: the Critic preflight imports it, and its import closure names no write API (critic-dispatch-preflight.test.mjs, D216A). The origin evidence
 * for the children lives in lib/critic-source-return.mjs; the gate over it in scripts/session-critic-finalizer.mjs. The verdict schema gets no new field.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { deriveCriticCorrectionInputBindings } from "./critic-correction-input-bindings.mjs";
import { pathMatchesPattern } from "./architecture-module-inventory.mjs";
import { extractFindingCitations } from "./critic-delta-confinement-core.mjs";
import { dispatchCheckpointThreshold, dispatchWorkingCap } from "./dispatch-budget-core.mjs";
import { sha256Canonical } from "./review-economy.mjs";
import { validateAgainstSchema } from "./schema-lite.mjs";

export const CRITIC_SPLIT_SCHEMA = "pipeline.critic-review-split.v1";
/**
 * C28-CRITIC-TOIL (PO decision 2026-11-10): the part size follows the Critic budget. The agent definition (`agents/critic.md`) is preimage-pinned; by a second PO decision
 * the same day its maxTurns was raised once from 65 to 100 (one re-pin), so that a range of 17 to 25 files fits one Critic. CRITIC_MAX_TURNS mirrors that file (a test compares
 * them). A Critic has `dispatchWorkingCap(100) = 85` working calls (lib/dispatch-budget-core.mjs) and is told to hand back at the checkpoint, call 68. The review must be read AND
 * its verdict composed before that call, so the figures below fix the one bound (28 files).
 *
 * MEASURED: the greenfield Critic parts of 17 to 25 changed files reached the checkpoint at call 40 of 50 while still reading. With about 8 fixed calls (spec criterion,
 * guardrails, evidence, bindings, notes) that is (40 - 8) / 17 = 1.9 reads per file, so 2 (the file's diff and the source or test beside it). The verdict needs about 4 more.
 * Still a small sample, not a distribution of reviews: change the figures here and nowhere else.
 * C33A PR-3 (a consumer round of 32 parts, 2026-11-21, calls taken from the Critics' hand-backs): parts of 27 and 28 files that returned a
 * verdict used 68 to 71 calls, about 2.2 reads per file after the 12 fixed and verdict calls; the four parts that ended without a usable
 * verdict used 79 to 81 calls, 2.4 to 2.8 reads per file at 25 and 28 files and 3.6 at 19 files (documentation and plan heavy). With 2
 * reads per file a full part was briefed at 84 of the 94 calls any grant can reach, so a part that read more had no headroom left for a
 * grant or the repair resume. The figure is therefore 3: the bound falls to 18 files, a full part is briefed below the ceiling, and the
 * remaining headroom takes the repair resume or a grant. One round of one consumer, not a distribution.
 */
export const CRITIC_MAX_TURNS = 100;
export const CRITIC_FIXED_CALLS = 8;
export const CRITIC_READS_PER_FILE = 3;
export const CRITIC_VERDICT_RESERVE = 4;
const CRITIC_WORKING_CAP = dispatchWorkingCap(CRITIC_MAX_TURNS);
const criticReviewNeed = (files) => CRITIC_FIXED_CALLS + CRITIC_READS_PER_FILE * files + CRITIC_VERDICT_RESERVE;
/** The ONE size bound: the largest part whose estimated calls end before the checkpoint of the full working cap (28 for the figures above). */
export const SPLIT_MAX_CHANGED_FILES = Math.floor((dispatchCheckpointThreshold(CRITIC_WORKING_CAP) - CRITIC_FIXED_CALLS - CRITIC_VERDICT_RESERVE) / CRITIC_READS_PER_FILE);
/**
 * C33-FR3 (a consumer run, 2026-11-20): the file-count bound above assumes about 2 reads per file, which puts a part of SPLIT_MAX_CHANGED_FILES files exactly at the checkpoint with no
 * slack (8 + 2 * 28 + 4 = 68 = the checkpoint of an 85-call working cap). A part of 28 integration test files with more than 1,000 lines in all needed more reads than that: three fresh
 * Critics ended at the checkpoint with a headroom of 10 calls each. So a part is also bounded by WEIGHT, the total line count of its files at the candidate commit. MEASURED: that one
 * failing part (1,000 lines and more); the figure is that weight, so the failing part is cut and a part of ordinary small files, which is far below it, is not. One observation, not a
 * distribution: change the figure here and nowhere else. A single file above it stays alone in its entry (a file is never cut). The split object gets no new field: the bound is
 * applied when the parts are built and every reader rebuilds the identical object.
 * PO decision 2026-11-21 (the same consumer, a later range): a weight bound alone cut every healthy part too (135 entries where 26 were enough; only the one failing part had
 * many files AND many lines). So weight cuts a part only together with the file count: a part is overloaded when it has more than SPLIT_MAX_CHANGED_FILES files, or at least
 * SPLIT_HEAVY_PART_FILES files AND more than SPLIT_MAX_PART_LINES lines. A part of fewer files stays whole whatever it weighs.
 */
export const SPLIT_MAX_PART_LINES = 3000;
/**
 * The file count from which the weight bound applies (the failing part had 28 files and more than 6,000 lines). C33A PR-3: with the file
 * bound at 18 a figure of 20 could never apply, so it is 12, below the new bound. NOT measured: the two heavy 19-file parts of the same
 * round (3,588 and more diff lines) are the only observation, and one 19-file part of 4,761 diff lines passed within budget.
 */
export const SPLIT_HEAVY_PART_FILES = 12;
export const DELTA_MICRO_TOUCH_MAX_LINES = 25;
export const DELTA_MICRO_TOUCH_FILE_WEIGHT = 0.25;
// PO Decision 2A: pure Markdown docs, contracts, and architecture maps weigh 0.5x during split packing without relaxing SPLIT_MAX_CHANGED_FILES for product code.
export const CRITIC_DOC_LINE_WEIGHT = 0.5;
export const CRITIC_DOC_FILE_WEIGHT = 0.5;
const CRITIC_NON_DOC_CODE_EXT = /\.(?:mjs|cjs|js|jsx|ts|tsx|json|html|css|sh|ps1|py)$/iu;
const CRITIC_CONFIG_OR_CONTRACT_EXT = /\.(?:ya?ml|toml)$/iu;
const CRITIC_GOVERNED_JSON_PATH = /^(?:architecture|project|schemas|specs|docs\/contracts)\/.*\.json$/iu;
export function isCriticDocPath(path) {
  if (typeof path !== "string" || path === "") return false;
  const norm = path.replace(/\\/gu, "/");
  return !CRITIC_NON_DOC_CODE_EXT.test(norm) && (/\.md$/iu.test(norm) || /^(?:docs|architecture\/map)\//u.test(norm));
}
export function isCriticCompactPath(path) {
  if (typeof path !== "string" || path === "") return false;
  const norm = path.replace(/\\/gu, "/");
  return isCriticDocPath(norm) || CRITIC_CONFIG_OR_CONTRACT_EXT.test(norm) || CRITIC_GOVERNED_JSON_PATH.test(norm);
}
/** The one overload rule every cut and every packing step uses. */
export function splitPartOverloaded(files, lines, max = SPLIT_MAX_CHANGED_FILES) {
  return files > max || (files >= SPLIT_HEAVY_PART_FILES && lines > SPLIT_MAX_PART_LINES);
}

export const CRITIC_MIN_TOOL_BUDGET = 40;
export const CRITIC_DIFF_SCALED_MAX_BUDGET = 80;
export const CRITIC_SEAMS_MIN_BUDGET = 60;

/**
 * The base tool budget a Critic part of `files` paths is briefed with: at least `CRITIC_MIN_TOOL_BUDGET` (40),
 * scaled with diff size (`files` and `diffLines`, stepped up to `CRITIC_DIFF_SCALED_MAX_BUDGET` = 80) and
 * `CRITIC_SEAMS_MIN_BUDGET` (60) for cross-cutting `seams` passes, never above `CRITIC_WORKING_CAP`.
 */
export function criticToolBudget(files, { diffLines = 0, isSeams = false } = {}) {
  const need = criticReviewNeed(Math.max(0, Number.isSafeInteger(files) ? files : 0));
  let needBudget = CRITIC_WORKING_CAP;
  for (let budget = 1; budget < CRITIC_WORKING_CAP; budget += 1) {
    if (dispatchCheckpointThreshold(budget) >= need) { needBudget = budget; break; }
  }
  const lines = Number.isFinite(diffLines) && diffLines > 0 ? diffLines : 0;
  const diffFloor = lines > 3000 ? CRITIC_DIFF_SCALED_MAX_BUDGET
    : lines > 1500 ? 70
      : lines > 750 ? 60
        : lines > 250 ? 50
          : CRITIC_MIN_TOOL_BUDGET;
  const seamsFloor = isSeams ? CRITIC_SEAMS_MIN_BUDGET : CRITIC_MIN_TOOL_BUDGET;
  return Math.min(CRITIC_WORKING_CAP, Math.max(needBudget, diffFloor, seamsFloor));
}

/**
 * What the preflight prints for one part (or for a whole range one Critic reads): its path count, the budget it is briefed with and whether it is above the bound. A part above
 * the bound (a current-artifact review scope is never split) says so here, with the figures, instead of leaving it to a budget checkpoint in the middle of the review.
 */
export function criticSizing(files) {
  const sizing = { files, toolBudget: criticToolBudget(files), workingCap: CRITIC_WORKING_CAP, aboveBound: files > SPLIT_MAX_CHANGED_FILES };
  if (!sizing.aboveBound) return sizing;
  return { ...sizing, notice: `${files} files are above the ${SPLIT_MAX_CHANGED_FILES} one Critic reads within its budget (estimated ${criticReviewNeed(files)} calls against the budget checkpoint at call ${dispatchCheckpointThreshold(CRITIC_WORKING_CAP)} of ${CRITIC_WORKING_CAP}): expect a budget checkpoint and a grant, or review a smaller range. The Critic's turn limit is fixed by the pinned agent file (agents/critic.md, maxTurns ${CRITIC_MAX_TURNS}), so the part size is the lever.` };
}
export const SPLIT_SHARED_ENTRY_ID = "shared";
// C73 G8 (C41): the one cross-cutting entry of a split review: its paths are the changed files other parts import, a SUBSET of the part paths, so it is the only entry allowed to repeat a path.
export const SPLIT_SEAMS_ENTRY_ID = "seams";
export const isSeamsEntry = (entry) => entry?.id === SPLIT_SEAMS_ENTRY_ID && entry?.moduleId === null;
export const SPLIT_SCOPE_PREFIX = "scope:";
export const splitScopeMarker = (id) => `${SPLIT_SCOPE_PREFIX}${id}`;

const ENTRY_ID = /^[a-z][a-z0-9-]*$/u;
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
/** A sanity bound on one split round (PO 2026-11-08: 256), not a read budget. A range that needs more entries is refused by the preflight before anything is reserved. */
export const SPLIT_MAX_ENTRIES = 256;
const MAX_PRD_BYTES = 4 * 1024 * 1024;
const SPLIT_KEYS = ["schema", "base", "candidate", "maxChangedFiles", "changedFileCount", "plan", "entries"];
const ENTRY_KEYS = ["id", "moduleId", "paths", "scopeMarker", "reviewerInput", "batchScopeLine"];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const closed = (value, keys) => isObject(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const VERDICT_SCHEMA = JSON.parse(readFileSync(new URL("../scripts/critic-verdict.schema.json", import.meta.url), "utf8"));

/** The digest `admit` binds and every reader recomputes: key-order independent. */
export const criticSplitDigest = (split) => sha256Canonical(split);

function gitLines(root, args) {
  const run = spawnSync("git", ["-C", root, "-c", "core.quotepath=false", ...args], { encoding: "utf8", shell: false, timeout: 15_000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  return run.status === 0 && typeof run.stdout === "string" ? run.stdout.split("\0").filter((line) => line !== "") : null;
}

function validPlanModules(modules) {
  if (!Array.isArray(modules) || modules.length === 0 || new Set(modules.map((module) => module?.id)).size !== modules.length
    || !modules.every((module) => isObject(module) && ENTRY_ID.test(module.id ?? "") && module.id !== SPLIT_SHARED_ENTRY_ID && Array.isArray(module.ownedPaths) && module.ownedPaths.length > 0
      && module.ownedPaths.every((path) => typeof path === "string" && path !== "" && !path.startsWith("/") && !path.includes("..")))) return null;
  return modules.map(({ id, ownedPaths }) => ({ id, ownedPaths }));
}

/** The modules (id and owned paths only) of the one PRD under the spec's directory that holds an approved architecture design block (or architecture/fitness-model.json fallback), read from the candidate commit. */
function readPlan(root, candidate, specPath) {
  const slash = specPath.lastIndexOf("/");
  const dir = slash < 0 ? "" : specPath.slice(0, slash + 1);
  const files = gitLines(root, ["ls-tree", "-r", "--name-only", "-z", candidate, "--", dir === "" ? "." : dir]);
  const plans = [];
  for (const file of files ?? []) {
    const rest = file.slice(dir.length);
    if (rest.split("/").length > 3 || !/^prd[^/]*\.md$/iu.test(rest.slice(rest.lastIndexOf("/") + 1))) continue;
    const shown = spawnSync("git", ["-C", root, "show", `${candidate}:${file}`], { encoding: "utf8", shell: false, timeout: 15_000, maxBuffer: MAX_PRD_BYTES, stdio: ["ignore", "pipe", "pipe"] });
    if (shown.status !== 0 || typeof shown.stdout !== "string") continue;
    const blocks = [...shown.stdout.matchAll(/^```pipeline-architecture-design\r?\n([\s\S]*?)^```\s*$/gmu)];
    if (blocks.length !== 1) continue;
    let design;
    try { design = JSON.parse(blocks[0][1]); } catch { continue; }
    const modules = validPlanModules(design?.modules);
    if (modules === null) continue;
    plans.push({ path: file, modules });
  }
  if (plans.length === 1) return { status: "approved", path: plans[0].path, modules: plans[0].modules };
  if (plans.length > 1) return { status: "ambiguous", path: null, modules: [] };
  const fitnessPath = "architecture/fitness-model.json";
  const shown = spawnSync("git", ["-C", root, "show", `${candidate}:${fitnessPath}`], { encoding: "utf8", shell: false, timeout: 15_000, maxBuffer: MAX_PRD_BYTES, stdio: ["ignore", "pipe", "pipe"] });
  if (shown.status === 0 && typeof shown.stdout === "string") {
    try {
      const model = JSON.parse(shown.stdout);
      const modules = model?.schema === "pipeline.fitness-model.v1" ? validPlanModules(model?.modules) : null;
      if (modules !== null) return { status: "approved", path: fitnessPath, modules };
    } catch { /* unreadable or malformed fitness model falls through to status: "none" */ }
  }
  return { status: "none", path: null, modules: [] };
}

/**
 * How specifically an owned-path pattern matches a changed file: the pattern length, or -1 for no match. `dir/**`, `dir/*` and `dir/` are prefixes; a wildcard in the last path
 * segment (`dir/critic-*`) is decided by the shared matcher and scores its pattern length, so it is more specific than the prefix of its folder; anything else is exact.
 */
function matchLength(pattern, file) {
  const prefix = /^(.*\/)\*{1,2}$/u.exec(pattern)?.[1] ?? (pattern.endsWith("/") ? pattern : null);
  if (prefix !== null) return file.startsWith(prefix) ? prefix.length : -1;
  if (file === pattern) return pattern.length + 1;
  return pattern.includes("*") && pathMatchesPattern(file, pattern) ? pattern.length : -1;
}

/**
 * The changed paths a Critic must never read: exactly the exclusions of the range's correction-input bindings (project-state record, finding-disposition record, retained prior
 * result; review protocol §2.2). A path is here only because the derivation bound it.
 * The preflight has already judged this derivation, so a failure here excludes nothing and the path stays visible to its Critic.
 */
function boundExclusions(root, base, candidate) {
  const derive = (options) => deriveCriticCorrectionInputBindings({ repoRoot: root, base, head: candidate, ...options });
  try {
    try { return new Set(derive({}).exclusions.map((exclusion) => exclusion.path)); }
    catch (error) {
      if (error?.code !== "CCI-CALIBRATION") throw error;
      return new Set(derive({ projectStateOptional: true }).exclusions.map((exclusion) => exclusion.path));
    }
  } catch { return new Set(); }
}

/**
 * The one directory exception of the review protocol §2.2, for split rounds only: delivery records (run evidence of a feature, backlog notes) are left out of the parts,
 * a file with a script extension in those folders stays review source. Keep this list and that section identical.
 */
// C68 D4 (F6): the repository-root dispatch records `evidence/dispatch-record-<task id>.json` are delivery records too; the split names them itself, because the bound exclusions
// that normally drop them are empty whenever their derivation fails. Section 2.2 of the source repository's review protocol needs the same line (outside this change).
const DELIVERY_RECORD_PATH = /^(?:specs\/[^/]+\/evidence\/|backlog\/(?:items|evidence|dispatch-specs)\/|evidence\/dispatch-record-[A-Za-z0-9._-]+\.json$)/u;
const SCRIPT_EXTENSION = /\.(?:mjs|cjs|js|ts|sh|ps1|py)$/u;
export const isDeliveryRecord = (file) => DELIVERY_RECORD_PATH.test(file) && !SCRIPT_EXTENSION.test(file);

/**
 * Cuts paths into parts of at most `max` files. A directory that fits stays whole; a larger one is cut along its subdirectories, and only files lying directly in one directory
 * are chunked. Neighbouring pieces are then packed together while they fit, so a range does not turn into many tiny Critics. Disjoint, covers every path, deterministic.
 */
function cutByDirectory(paths, max, weigh) {
  const fits = (items) => !splitPartOverloaded(items.length, weigh(items), max);
  const pieces = (items, depth) => {
    if (items.length === 1 || fits(items)) return [items];
    const byDirectory = new Map();
    for (const path of items) {
      const segments = path.split("/");
      const directory = segments.length > depth + 1 ? segments[depth] : "";
      byDirectory.set(directory, [...(byDirectory.get(directory) ?? []), path]);
    }
    return [...byDirectory].flatMap(([directory, group]) => {
      if (directory !== "") return pieces(group, depth + 1);
      const chunks = [];
      let current = [], weight = 0;
      for (const path of group) {
        const own = weigh([path]);
        if (current.length > 0 && splitPartOverloaded(current.length + 1, weight + own, max)) { chunks.push(current); current = []; weight = 0; }
        current.push(path);
        weight += own;
      }
      return [...chunks, current];
    });
  };
  const parts = [];
  for (const piece of pieces([...paths].sort(), 0)) {
    const last = parts.at(-1);
    if (last !== undefined && fits([...last, ...piece])) last.push(...piece);
    else parts.push([...piece]);
  }
  return parts;
}

/**
 * PO decision 2026-11-09 (greenfield runs: one small module per Critic meant many Critics that each read a handful of files): groups are packed together up to the bound, largest
 * first and into the first one with room, so the round needs as few Critics as the bound allows. A group that stays alone keeps its id and module; a packed one becomes `group-<n>`,
 * names its members in its scope line and has no single module. A leftover smaller than the bound stays alone: nothing is left to pack it with. Deterministic.
 */
function packSmallGroups(parts, max, taken, weigh, { maxCombinedLines = Infinity } = {}) {
  const bins = [];
  const position = new Map(parts.map((part, index) => [part.id, index]));
  for (const part of [...parts].sort((left, right) => right.paths.length - left.paths.length || position.get(left.id) - position.get(right.id))) {
    const lines = weigh(part.paths);
    const bin = bins.find((candidate) => !splitPartOverloaded(candidate.size + part.paths.length, candidate.lines + lines, max)
      && candidate.lines + lines <= maxCombinedLines);
    if (bin === undefined) bins.push({ size: part.paths.length, lines, first: position.get(part.id), members: [part] });
    else { bin.size += part.paths.length; bin.lines += lines; bin.first = Math.min(bin.first, position.get(part.id)); bin.members.push(part); }
  }
  let suffix = 0;
  return bins.sort((left, right) => left.first - right.first).map(({ members }) => {
    if (members.length === 1) return members[0];
    do suffix += 1; while (taken.has(`group-${suffix}`));
    return { id: `group-${suffix}`, moduleId: null, paths: members.flatMap((member) => member.paths).sort(), label: `path group group-${suffix} (${members.map((member) => member.label).join(", ")})` };
  });
}

const SEAM_MAX_BLOB_BYTES = 8 * 1024 * 1024;
function gitCatFileBatch(root, candidate, paths, onBlob) {
  const batchable = paths.filter((path) => !/[\r\n]/u.test(path));
  if (batchable.length === 0) return;
  const run = spawnSync("git", ["-C", root, "cat-file", "--batch"], { input: batchable.map((path) => `${candidate}:${path}\n`).join(""), shell: false, timeout: 30_000, maxBuffer: 256 * 1024 * 1024 });
  if (run.status !== 0 || !Buffer.isBuffer(run.stdout)) return;
  const out = run.stdout;
  let at = 0;
  for (const path of batchable) {
    const eol = out.indexOf(0x0a, at);
    if (eol < 0) break;
    const text = out.toString("utf8", at, eol);
    at = eol + 1;
    if (/ (?:missing|ambiguous)$/u.test(text)) continue;
    const header = text.split(" ");
    if (header.length !== 3) break;
    const size = Number(header[2]);
    if (!Number.isSafeInteger(size) || size < 0 || at + size > out.length) break;
    if (header[1] === "blob") onBlob(path, out, at, size);
    at += size + 1;
  }
}

/**
 * C33-FR3: the line count of each path at the candidate commit (one `git cat-file --batch`). A path that is gone at the candidate (a deletion), has a line break in its name or cannot be
 * read weighs 0, so a repository Git cannot read falls back to the file-count bound alone.
 */
function pathLines(root, candidate, paths) {
  const lines = new Map(paths.map((path) => [path, 0]));
  gitCatFileBatch(root, candidate, paths, (path, out, at, size) => {
    if (size <= 0) return;
    let count = 0;
    for (let index = at; index < at + size; index += 1) if (out[index] === 0x0a) count += 1;
    lines.set(path, count + (out[at + size - 1] === 0x0a ? 0 : 1));
  });
  return lines;
}

function diffChangedLinesOrNull(root, base, candidate, paths) {
  const lines = new Map(paths.map((path) => [path, 0]));
  if (paths.length === 0) return lines;
  const run = spawnSync("git", ["-C", root, "-c", "core.quotepath=false", "diff", "--numstat", "--no-renames", "-z", base, candidate], {
    encoding: "utf8",
    shell: false,
    timeout: 15_000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (run.status !== 0 || typeof run.stdout !== "string") return null;
  for (const record of run.stdout.split("\0")) {
    if (record === "") continue;
    const parts = record.split("\t");
    if (parts.length < 3) continue;
    const path = parts.slice(2).join("\t");
    if (!lines.has(path)) continue;
    const added = parts[0] === "-" ? 50 : Number(parts[0]);
    const deleted = parts[1] === "-" ? 50 : Number(parts[1]);
    lines.set(path, (Number.isSafeInteger(added) ? added : 0) + (Number.isSafeInteger(deleted) ? deleted : 0));
  }
  return lines;
}

/**
 * Weigh files by actual changed diff lines (`git diff --numstat`: added + deleted) instead of whole-blob candidate LOC so
 * small surgical changes across many files stay within 1 Critic unless changed lines exceed 3,000.
 */
export function diffChangedLines(root, base, candidate, paths) {
  return diffChangedLinesOrNull(root, base, candidate, paths) ?? new Map(paths.map((path) => [path, 0]));
}

/**
 * C66 CD1 (4): the paths the findings of the consumed round whose candidate is `base` cite (the same lookup `deriveCriticDeltaTargets` makes, read-only and without importing its write API:
 * this module is pinned write-free). Empty when there is no such round, no finding or git is unreadable.
 */
function priorFindingPaths(root, base) {
  const cited = new Set();
  try {
    const common = gitLines(root, ["rev-parse", "--git-common-dir"])?.[0]?.trim();
    if (common === undefined || common === "") return cited;
    const store = join(resolve(root, common), "agent-pipeline", "critic-packets");
    if (!existsSync(store)) return cited;
    for (const name of readdirSync(store).sort()) {
      if (!/^[a-f0-9]{32}$/u.test(name) || !existsSync(join(store, name, "result.json"))) continue;
      const parsed = JSON.parse(readFileSync(join(store, name, "result.json"), "utf8"));
      const body = parsed?.body ?? parsed;
      if (body?.candidate?.commit !== base || !Array.isArray(body?.verdict?.findings)) continue;
      // C66 TF1 (3): a round with unreviewed entries is not a finding-set round: its unreviewed entries are exempt from the single-Critic collapse (an empty set collapses nothing).
      if (Array.isArray(body.unreviewedEntries) && body.unreviewedEntries.length > 0) return cited;
      for (const finding of body.verdict.findings) for (const { path } of extractFindingCitations(finding)) cited.add(path);
      return cited;
    }
  } catch { /* an unreadable store narrows nothing */ }
  return cited;
}

/**
 * The changed paths of a packet-ready exact-range result and the ones left once the bound exclusions are removed, or null (a review scope, no range, git unreadable).
 * `remaining` is what a Critic is given as its path list and its diff command: no history path, prior review, verdict or receipt the bindings exclude (C28-CRITIC-TOIL).
 */
function rangePaths(root, result) {
  if (result?.status !== "packet-ready" || result.reviewScope !== undefined || typeof result.candidate?.commit !== "string") return null;
  const base = result.base?.commit ?? result.base?.tree;
  const candidate = result.candidate.commit;
  const changed = typeof base === "string" ? gitLines(root, ["diff", "--name-only", "--no-renames", "-z", base, candidate]) : null;
  if (changed === null) return null;
  const excluded = boundExclusions(root, base, candidate);
  return { base, candidate, changed, remaining: changed.filter((file) => !excluded.has(file)) };
}

/** The reviewable paths of a packet-ready exact-range result (the bound exclusions left out), or null. Printed beside the result; the library result is unchanged. */
export function criticReviewPaths({ root, result }) {
  const range = rangePaths(root, result);
  return range === null ? null : [...range.remaining].sort();
}

/**
 * The split of a packet-ready exact-range result, or null when the range fits one Critic (at most SPLIT_MAX_CHANGED_FILES changed files after the bound exclusions) or holds nothing but
 * delivery records. Delivery records count towards that bound, because an unsplit Critic would have them in its range, and are then left out of the parts.
 * One entry per module of the approved architecture plan that owns a changed path (disjoint scopes: a path goes to the module whose owned-path pattern matches it most
 * specifically, ties by module id), plus ONE shared entry for every changed path no module owns, which is never dropped. Without exactly one approved plan every path is in
 * the shared group and `plan.status` says why. A group above the bound (the shared group without a plan, or one very large module) is cut along directories into entries
 * `<group>-part-<n>`, so no entry is larger than one Critic can read: no part is overloaded in the sense of splitPartOverloaded unless it is one file (C33-FR3, PO decision 2026-11-21). Deterministic from the repository and the result alone, so `admit` rebuilds the identical object.
 * @param {{ root: string, result: object }} input `result` is the library preflight result (status packet-ready, exact range).
 */
/** True when `result` is a Round >= 2 correction-diff review (`mode === "delta"`, `impactAmbiguous !== true`). */
export function isDeltaCriticResult(result) {
  const course = result?.coordinatorOnly?.courseAdmission;
  return Number.isInteger(course?.round) && course.round >= 2 && course?.mode !== "full" && course?.impactAmbiguous !== true;
}

// C73 G8 (C41): the seams between the parts. A split Critic reviews its own paths only, so a defect class that spans parts (a contract one part changes and another consumes, shared state, ordering) is found
// separately in each part or by none. The cross-cutting entry holds the changed files that a file of ANOTHER part imports (relative specifiers of JavaScript and TypeScript sources, static or dynamic), the most
// widely imported first, at most one Critic's file bound. A range whose parts import nothing of each other has no seams and no extra entry.
const SEAM_SOURCE = /\.(?:mjs|cjs|js|jsx|ts|tsx)$/u;
const SEAM_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)["'](\.{1,2}\/[^"'\n]+)["']/gu;
const SEAM_SUFFIXES = ["", ".mjs", ".js", ".cjs", ".ts", ".tsx", ".jsx", "/index.mjs", "/index.js", "/index.ts"];
const SEAM_MAX_READS = 400;
function seamPaths(root, candidate, parts) {
  const owner = new Map(parts.flatMap((part) => part.paths.map((path) => [path, part.id])));
  const sources = [...owner.keys()].filter((path) => SEAM_SOURCE.test(path)).sort().slice(0, SEAM_MAX_READS);
  const importedBy = new Map();
  gitCatFileBatch(root, candidate, sources, (file, out, at, size) => {
    if (size <= 0 || size > SEAM_MAX_BLOB_BYTES) return;
    for (const match of out.toString("utf8", at, at + size).matchAll(SEAM_SPECIFIER)) {
      const target = posix.normalize(posix.join(posix.dirname(file), match[1]));
      const hit = SEAM_SUFFIXES.map((suffix) => `${target}${suffix}`).find((path) => owner.has(path));
      if (hit !== undefined && owner.get(hit) !== owner.get(file)) importedBy.set(hit, new Set([...(importedBy.get(hit) ?? []), owner.get(file)]));
    }
  });
  return [...importedBy].sort((left, right) => right[1].size - left[1].size || (left[0] < right[0] ? -1 : 1)).slice(0, SPLIT_MAX_CHANGED_FILES).map(([path]) => path).sort();
}

export function buildCriticSplit({ root, result }) {
  const paths = rangePaths(root, result);
  if (paths === null) return null;
  const { base, candidate, changed, remaining } = paths;
  const reviewable = remaining.filter((file) => !isDeliveryRecord(file));
  if (reviewable.length === 0) return null;
  const isDelta = isDeltaCriticResult(result);
  const plan = readPlan(root, candidate, result.spec?.path ?? "");
  const owned = new Map(plan.modules.map((module) => [module.id, []]));
  const shared = [];
  for (const file of [...reviewable].sort()) {
    let best = null;
    for (const module of plan.modules) {
      const length = Math.max(...module.ownedPaths.map((pattern) => matchLength(pattern, file)));
      if (length >= 0 && (best === null || length > best.length || (length === best.length && module.id < best.id))) best = { id: module.id, length };
    }
    (best === null ? shared : owned.get(best.id)).push(file);
  }
  const groups = [...plan.modules.map((module) => module.id).sort().map((id) => ({ id, moduleId: id, paths: owned.get(id), label: `module ${id}` })),
    { id: SPLIT_SHARED_ENTRY_ID, moduleId: null, paths: shared, label: "the shared entry (every changed path no module owns)" }].filter((group) => group.paths.length > 0);
  const lines = diffChangedLinesOrNull(root, base, candidate, reviewable) ?? pathLines(root, candidate, reviewable);
  const weigh = (items) => items.reduce((sum, path) => {
    const raw = lines.get(path) ?? 0;
    return sum + (isCriticCompactPath(path) ? Math.ceil(raw * CRITIC_DOC_LINE_WEIGHT) : raw);
  }, 0);
  const totalLines = weigh(reviewable);
  if (isDelta) {
    const effectiveFiles = reviewable.reduce((sum, path) => {
      if ((lines.get(path) ?? 0) <= DELTA_MICRO_TOUCH_MAX_LINES) return sum + DELTA_MICRO_TOUCH_FILE_WEIGHT;
      return sum + (isCriticCompactPath(path) ? CRITIC_DOC_FILE_WEIGHT : 1);
    }, 0);
    if (effectiveFiles <= SPLIT_MAX_CHANGED_FILES && totalLines <= SPLIT_MAX_PART_LINES) return null;
    // C66 CD1 (4): the reviewer count follows the diff. A correction confined to the paths the prior round's findings cite needs one Critic over it, however many modules those paths belong to;
    // the file-count bound of one Critic still applies (a larger set is cut as before).
    if (reviewable.length <= SPLIT_MAX_CHANGED_FILES) {
      const cited = priorFindingPaths(root, base);
      if (cited.size > 0 && reviewable.every((path) => cited.has(path))) return null;
    }
  }
  const compactCount = reviewable.filter((path) => isCriticCompactPath(path)).length;
  const effectiveReviewable = compactCount * 2 >= reviewable.length
    ? reviewable.reduce((sum, path) => sum + (isCriticCompactPath(path) ? CRITIC_DOC_FILE_WEIGHT : 1), 0)
    : reviewable.length;
  const effectiveFiles = (remaining.length - reviewable.length) + effectiveReviewable;
  // C37-ENFORCE-PARALLEL-FULL-SPLIT: on Full Round 1 (`!isDelta`), do NOT bypass splitting when `effectiveFiles <= 18`
  // if `totalLines > SPLIT_MAX_PART_LINES` (3,000 LOC) AND either an approved multi-module plan spans >= 2 groups or
  // `remaining.length >= SPLIT_HEAVY_PART_FILES`.
  if (!isDelta && effectiveFiles <= SPLIT_MAX_CHANGED_FILES) {
    const heavyFullRound = totalLines > SPLIT_MAX_PART_LINES
      && ((plan.status === "approved" && groups.length >= 2) || remaining.length >= SPLIT_HEAVY_PART_FILES);
    if (!heavyFullRound) return null;
  }
  const moduleIds = new Set(plan.modules.map((module) => module.id));
  const cut = groups.flatMap((group) => {
    if (group.paths.length === 1 || !splitPartOverloaded(group.paths.length, weigh(group.paths))) return [group];
    let suffix = 0;
    return cutByDirectory(group.paths, SPLIT_MAX_CHANGED_FILES, weigh).map((paths) => {
      do suffix += 1; while (moduleIds.has(`${group.id}-part-${suffix}`));
      const id = `${group.id}-part-${suffix}`;
      return { id, moduleId: null, paths, label: `path group ${id} of ${group.label}` };
    });
  });
  const maxCombinedLines = !isDelta && groups.length >= 2 && totalLines > SPLIT_MAX_PART_LINES ? SPLIT_MAX_PART_LINES : Infinity;
  const parts = packSmallGroups(cut, SPLIT_MAX_CHANGED_FILES, moduleIds, weigh, { maxCombinedLines });
  if (parts.length < 2 && effectiveFiles <= SPLIT_MAX_CHANGED_FILES) return null;
  const range = `${base.slice(0, 12)}..${candidate.slice(0, 12)}`;
  // A delta round reviews the correction diff only (its verdict is confined to the changed hunks), so it gets no cross-cutting pass.
  const seams = !isDelta && parts.length >= 2 && !parts.some((part) => part.id === SPLIT_SEAMS_ENTRY_ID) ? seamPaths(root, candidate, parts) : [];
  const scopeOnlyPrefix = " Scope boundary: report findings ONLY for files in this entry (citing only another entry's path fails CSM-CHILD-OUT-OF-SCOPE)";
  const globalOwnerDirective = " Global checks owner: perform authorship, verify-evidence trajectory, and dependency-registry checks once here for the round.";
  const delegateGlobalDirective = `${scopeOnlyPrefix}; global authorship/verify-evidence/dependency checks belong to the seams entry (or part 1 when no seams entry exists) — do not repeat them here.`;
  return {
    schema: CRITIC_SPLIT_SCHEMA, base, candidate, maxChangedFiles: SPLIT_MAX_CHANGED_FILES, changedFileCount: changed.length,
    plan: { status: plan.status, path: plan.path },
    entries: [...parts.map((group, index) => ({
      id: group.id, moduleId: group.moduleId, paths: group.paths, scopeMarker: splitScopeMarker(group.id),
      reviewerInput: { ...result.dispatch.reviewerInput, changedPaths: group.paths },
      batchScopeLine: `Batch scope (MP-07): ${group.label} of the reviewed range ${range} (${group.paths.length} of ${changed.length} changed files), part ${index + 1} of ${parts.length} of one split review round.${seams.length === 0 && index === 0 ? `${scopeOnlyPrefix}.${globalOwnerDirective}` : delegateGlobalDirective}`,
    })), ...(seams.length === 0 ? [] : [{
      id: SPLIT_SEAMS_ENTRY_ID, moduleId: null, paths: seams, scopeMarker: splitScopeMarker(SPLIT_SEAMS_ENTRY_ID),
      reviewerInput: { ...result.dispatch.reviewerInput, changedPaths: seams },
      batchScopeLine: `Batch scope (MP-07): the cross-cutting pass of the reviewed range ${range} over the seams between its ${parts.length} parts (${seams.length} changed files that another part imports; the parts review their own paths only). Review the contracts between the parts, the shared state and the ordering across them, and any defect class that recurs in several parts; a finding may cite any path of the range, once.${globalOwnerDirective}`,
    }])],
  };
}

/**
 * C33A (install over an open split packet): whether an ADMITTED split still covers the packet-ready range of `result`, checked without the sizing
 * constants. The split's own `maxChangedFiles` is the bound it was admitted under; a later plugin may cut parts differently (PR-3 moved the bound
 * from 28 to 18), so a byte-identical rebuild is not required. What is required: a well-formed split of the same base, candidate, changed-file count
 * and plan, every reviewable path (bound exclusions and delivery records left out) in exactly one entry and no other path, no part above the bound it
 * was admitted under, and every entry's reviewer input the result's own with that entry's paths. Returns null when it covers the range, else why not.
 */
export function admittedSplitCoverageProblem({ root, result, split }) {
  const shape = criticSplitProblem(split);
  if (shape !== null) return shape;
  const range = rangePaths(root, result);
  if (range === null) return "the result is not a packet-ready exact range";
  if (split.base !== range.base || split.candidate !== range.candidate || split.changedFileCount !== range.changed.length) return "the split names another range or changed-file count";
  const plan = readPlan(root, range.candidate, result.spec?.path ?? "");
  if (split.plan.status !== plan.status || split.plan.path !== plan.path) return "the split was cut along another architecture plan";
  const reviewable = new Set(range.remaining.filter((file) => !isDeliveryRecord(file)));
  const covered = split.entries.filter((entry) => !isSeamsEntry(entry)).flatMap((entry) => entry.paths);
  if (covered.length !== reviewable.size || !covered.every((path) => reviewable.has(path))) return "the split entries do not hold every reviewable path of the range exactly once";
  for (const entry of split.entries) {
    if (entry.paths.length > split.maxChangedFiles && entry.paths.length !== 1) return `split entry ${entry.id} is above the bound it was admitted under`;
    if (sha256Canonical(entry.reviewerInput) !== sha256Canonical({ ...result.dispatch.reviewerInput, changedPaths: entry.paths })) return `split entry ${entry.id} carries another reviewer input`;
  }
  return null;
}

/** Why a value is not a split this module produced (null when it is one). Closed shapes; the entry scopes are disjoint. */
export function criticSplitProblem(split) {
  if (!closed(split, SPLIT_KEYS) || split.schema !== CRITIC_SPLIT_SCHEMA || !OID.test(split.base ?? "") || !OID.test(split.candidate ?? "")
    || !Number.isSafeInteger(split.maxChangedFiles) || !Number.isSafeInteger(split.changedFileCount)
    || !closed(split.plan, ["status", "path"]) || !["approved", "none", "ambiguous"].includes(split.plan.status)
    || !(split.plan.path === null || typeof split.plan.path === "string")
    || !Array.isArray(split.entries) || split.entries.length === 0 || split.entries.length > SPLIT_MAX_ENTRIES) return "the split does not have the closed shape of a Critic review split";
  const ids = new Set(), paths = new Set();
  for (const entry of split.entries) {
    if (!closed(entry, ENTRY_KEYS) || !ENTRY_ID.test(entry.id ?? "") || ids.has(entry.id) || entry.scopeMarker !== splitScopeMarker(entry.id)
      || !(entry.moduleId === null || entry.moduleId === entry.id) || !isObject(entry.reviewerInput) || typeof entry.batchScopeLine !== "string"
      || !Array.isArray(entry.paths) || entry.paths.length === 0 || !entry.paths.every((path) => typeof path === "string" && path !== "")) return `split entry ${JSON.stringify(String(entry?.id).slice(0, 40))} is not well formed or repeats an id`;
    ids.add(entry.id);
    if (isSeamsEntry(entry)) continue; // C73 G8: the cross-cutting entry repeats part paths; it is checked against the parts below
    for (const path of entry.paths) { if (paths.has(path)) return `path ${JSON.stringify(path.slice(0, 120))} is in two split entries`; paths.add(path); }
  }
  const seams = split.entries.find(isSeamsEntry);
  if (seams !== undefined && (split.entries.length < 3 || !seams.paths.every((path) => paths.has(path)) || new Set(seams.paths).size !== seams.paths.length)) return "the cross-cutting entry seams must hold distinct paths of the other entries, and exists only beside two or more parts";
  return null;
}

/** The entry a returned verdict belongs to: its `trajectory_evidence` starts with `scope:<entryId>` (the marker the dispatch prompt asks for); null when it names none of the split. */
export function attributeVerdict(split, verdict) {
  const text = verdict?.trajectory_evidence;
  const id = typeof text === "string" ? /^scope:([a-z][a-z0-9-]*)(?=[\s.,:;]|$)/u.exec(text)?.[1] : undefined;
  return id !== undefined && split.entries.some((entry) => entry.id === id) ? id : null;
}

/** C21B: what in a schema-valid verdict contradicts its `pass: true`, in words, or null when nothing does. */
export function verdictPassContradiction(verdict) {
  if (verdict?.pass !== true) return null;
  const reasons = [];
  if (verdict.findings.some(({ severity }) => severity === "blocker" || severity === "major")) reasons.push("blocker or major finding");
  if (verdict.briefing_violations.length > 0) reasons.push("briefing violation");
  if (verdict.trajectory_verdict !== "consistent") reasons.push(`trajectory_verdict ${JSON.stringify(verdict.trajectory_verdict)}`);
  return reasons.length === 0 ? null : reasons.join(" and ");
}

const SEVERITY_RANK = { blocker: 0, major: 1, minor: 2 };
const TRAJECTORY_RANK = { consistent: 0, "not verifiable": 1, inconsistent: 2 };
const NEXT_ROUND = "release this packet (session-critic-finalizer.mjs release) and open the next round of the batch with a new packet id";
const fail = (code, what, repair) => ({ ok: false, code, message: `${what}; repair: ${repair}` });
/** The id of a finding: the schema has none, so it is the digest of what makes a finding the same finding. */
export const splitFindingId = (finding) => sha256Canonical({ spec_ref: finding.spec_ref, evidence: finding.evidence });
const unique = (items) => [...new Set(items)];
const cites = (text, path) => {
  for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) {
    if (!/[\w./-]/u.test(text[at - 1] ?? "") && !/^(?:[\w-]|\.\w)/u.test(text.slice(at + path.length, at + path.length + 2))) return true;
  }
  return false;
};

// C75-B R-1 (PO tile 2026-12-02): a retry of one shard carries a COUNTER, `attempt: N`, declared in the verdict's own scope marker (`scope:<entryId> attempt:2 ...`). The marker is part of the Critic's
// returned verdict, so the Source return seals it; the first marker of an entry stays `scope:<entryId>` (attempt 1). A later declared attempt REPLACES the earlier attempt of its entry in the merge, whatever runner
// recorded it (no child identity needed); the replaced attempt stays in the packet as evidence and the merge names it (`superseded`). An undeclared or an equal counter is still a duplicate.
const ATTEMPT_MARKER = /^scope:[a-z][a-z0-9-]* attempt:([2-9])(?=[\s.,:;]|$)/u;
export const declaredAttempt = (verdict) => {
  const text = verdict?.trajectory_evidence;
  const found = typeof text === "string" ? ATTEMPT_MARKER.exec(text) : null;
  return found === null ? 1 : Number(found[1]);
};
export const splitRetryMarker = (entryId, attempt = 2) => `scope:${entryId} attempt:${attempt}`;
/**
 * The returns that count after the declared retries: for each entry with several returns, exactly ONE of them declaring the highest counter (above 1) replaces every other return of that entry.
 * Two returns at the highest counter, or none declaring more than 1, change nothing (the merge then refuses the duplicate). Items are `{ entryId, verdict }` (children or Source return records). Pure.
 * @returns `{ items, superseded: [{ entryId, attempt, replacedByAttempt }] }`
 */
export function supersedeEarlierAttempts(items) {
  const byEntry = new Map();
  for (const item of items) byEntry.set(item?.entryId, [...(byEntry.get(item?.entryId) ?? []), item]);
  const dropped = new Set(), superseded = [];
  for (const [entryId, list] of byEntry) {
    if (list.length < 2) continue;
    const attempts = list.map((item) => declaredAttempt(item?.verdict));
    const top = Math.max(...attempts);
    if (top < 2 || attempts.filter((attempt) => attempt === top).length !== 1) continue;
    list.forEach((item, index) => { if (attempts[index] !== top) { dropped.add(item); superseded.push({ entryId, attempt: attempts[index], replacedByAttempt: top }); } });
  }
  return { items: items.filter((item) => !dropped.has(item)), superseded };
}

// C33-T29: the route that runs first for an UNUSABLE child return of one entry (a fresh Critic of that entry replaces it, see `splitChildUnusable` and `settleSplitReturns`);
// the release of the packet and a new round of the batch is the last resort. C75-B R-1: `attempt` is the counter the fresh Critic declares (the next one after the refused return); that declaration works on every runner.
export const splitFreshCriticRoute = (entryId, attempt = 2) => `start a fresh Critic for exactly entry ${entryId} with its unchanged briefing and merge again (tell it to begin trajectory_evidence with "${splitRetryMarker(entryId, attempt)}": a declared retry replaces the earlier attempt)`;
// C66 WP-7: where the briefing is the defect (a wrong commit reference, a violation the child named), the same entry is run again in the same packet once the briefing is regenerated.
export const splitRerunRoute = (entryId) => `repair the briefing (fill it again from the generated Critic briefing so every reference is the one the preflight printed), then run exactly entry ${entryId} again in this same packet with the repaired generated briefing and merge again`;
// An unusable-child refusal also carries the entry id (a plain return property, nothing stored), so the finalizer can name the route first in its short detail line.
const unusableFail = (entry, code, what, repair) => ({ ...fail(code, what, repair), entryId: entry.id });

/** The two shapes of a child verdict that no merge can use, shared by the merge and by `splitChildUnusable`; each returns a refusal result or null. */
function childFormProblem(entry, verdict) {
  const fresh = splitFreshCriticRoute(entry.id, Math.min(declaredAttempt(verdict) + 1, 9));
  if (!validateAgainstSchema(verdict, VERDICT_SCHEMA).valid) return unusableFail(entry, "CSM-CHILD-INVALID", `the child verdict of entry ${entry.id} is not a Critic verdict`, `${fresh} (its return replaces this one), or pass the Critic's returned JSON verbatim`);
  const contradiction = verdictPassContradiction(verdict);
  if (contradiction !== null) {
    // C66 WP-7 (S4 change A): a briefing violation means the briefing is the defect, so neither a resume nor a fresh Critic with the unchanged briefing helps: repair it and rerun this one entry.
    if (verdict.briefing_violations.length > 0) {
      const named = verdict.briefing_violations.slice(0, 3).map((text) => JSON.stringify(String(text).slice(0, 200))).join("; ");
      return { ...unusableFail(entry, "CSM-CHILD-INVALID", `the child verdict of entry ${entry.id} says pass true against its own ${contradiction}`, `the child named the briefing violation ${named}; ${splitRerunRoute(entry.id)} (its return replaces this one); a FAIL verdict is never relabelled`), cause: "briefing-violation" };
    }
    return unusableFail(entry, "CSM-CHILD-INVALID", `the child verdict of entry ${entry.id} says pass true against its own ${contradiction}`, `resume that Critic and have it return its verdict again with pass false or without that entry, then pass the new return verbatim; a hand-edited file matches no Source return; where that Critic cannot be resumed, ${fresh} (its return replaces this one)`);
  }
  // C66 CD1 (3): a child that failed ONLY because no stripped authorship projection was among its evidence judged nothing about the code: the briefing is the defect, so it is the same repairable
  // packet-level case as a briefing violation (same cause, so the merge script names no resume), not a lost round. A finding of severity blocker or major keeps the child a FAIL.
  if (projectionOnlyUnverifiable(verdict)) return { ...unusableFail(entry, "CSM-CHILD-INVALID", `the child verdict of entry ${entry.id} is not verifiable only because the stripped authorship projections were absent from its evidence`, `the briefing handed no stripped dispatch record; ${splitRerunRoute(entry.id)} (its return replaces this one); a FAIL verdict is never relabelled`), cause: "briefing-violation" };
  if (withheldPartialReview(verdict)) return unusableFail(entry, "CSM-CHILD-INVALID", `the child verdict of entry ${entry.id} withheld its review without reviewing the code`, `${fresh} (its return replaces this unusable one), or merge only the usable children with --partial so entry ${entry.id} is recorded in unreviewedEntries and enters the next delta round`);
  return null;
}
const WITHHELD_REVIEW = /\b(?:pass\/fail withheld|partial review|no review performed|nothing was reviewed|bootstrap (?:failure|preflight exited))\b/iu;
/** True only when a child failed with zero findings and trajectory "not verifiable" because its review was withheld/unperformed; real failing reviews stay valid FAIL children. */
function withheldPartialReview(verdict) {
  return verdict.pass === false && verdict.findings.length === 0 && verdict.trajectory_verdict === "not verifiable"
    && WITHHELD_REVIEW.test(verdict.trajectory_evidence);
}
const PROJECTION_TOPIC = /\b(?:stripped|authorship|dispatch[ _-]?list)\b/iu;
const ABSENCE = /\b(?:absent|missing|none|without|never|no stripped|not (?:among|present|provided|available|verifiable|verified|run|produced|in))\b/iu;
/** True only when EVERY clause of the evidence that reports something absent or unverifiable names the stripped projection: another missing artifact keeps the child a FAIL. */
function projectionOnlyUnverifiable(verdict) {
  const absent = verdict.trajectory_evidence.split(/[.;\n]/u).filter((clause) => ABSENCE.test(clause));
  return verdict.pass === false && verdict.trajectory_verdict === "not verifiable" && verdict.briefing_violations.length === 0
    && verdict.findings.every(({ severity }) => severity === "minor") && absent.length > 0 && absent.every((clause) => PROJECTION_TOPIC.test(clause));
}
const FINDING_OWN_TEXT_FIELDS = ["evidence", "location", "file", "description", "title", "gap"];
const findingCitesOwnPath = (entry, finding) => FINDING_OWN_TEXT_FIELDS.some(
  (field) => typeof finding?.[field] === "string" && entry.paths.some((path) => cites(finding[field], path)),
);
export function childScopeProblem(split, entry, verdict) {
  if (isSeamsEntry(entry)) return null; // C73 G8: the cross-cutting pass reviews the seams between the parts, so its findings may cite any path of the range
  const others = split.entries.filter((other) => other.id !== entry.id);
  for (const finding of verdict.findings) {
    if (!findingCitesOwnPath(entry, finding) && typeof finding?.evidence === "string" && others.some((other) => other.paths.some((path) => cites(finding.evidence, path)))) {
      return unusableFail(entry, "CSM-CHILD-OUT-OF-SCOPE", `a finding of entry ${entry.id} cites only paths of another entry (${JSON.stringify(finding.evidence.slice(0, 80))})`, `${splitFreshCriticRoute(entry.id, Math.min(declaredAttempt(verdict) + 1, 9))} (its return replaces this unusable one; the Critic of the entry that owns the path takes the finding in the next round); a child reviews only its own entry's paths, and a repeat inside this packet is a duplicate (CSM-CHILD-DUPLICATE) when the earlier return is usable; the last resort is to ${NEXT_ROUND}`);
    }
  }
  return null;
}

/**
 * C33-T29: the CLOSED, machine-checked definition of an unusable child return of an entry: the verdict schema fails, or `pass: true` contradicts the verdict itself (both
 * `CSM-CHILD-INVALID`), or a finding cites only paths of another entry (`CSM-CHILD-OUT-OF-SCOPE`). Nothing else (a wrong scope marker, a duplicate finding id) is unusable here. Returns the
 * code or null (also null for an entry the split does not have or when it cannot be decided, so the shopping ban stands). Pure, never throws. The merge refuses with the same checks.
 */
export function splitChildUnusable(split, entryId, verdict) {
  try {
    const entry = split?.entries?.find((candidate) => candidate.id === entryId);
    if (entry === undefined) return null;
    return (childFormProblem(entry, verdict) ?? childScopeProblem(split, entry, verdict))?.code ?? null;
  } catch { return null; }
}

const SEAMS_DEDUP_LINE_MARGIN = 5;
const specRefTokens = (specRef) => new Set(String(specRef ?? "").toUpperCase().match(/[A-Z0-9]+(?:[._:-][A-Z0-9]+)*/gu) ?? []);
const lineCitations = (finding) => extractFindingCitations(finding).filter((cite) => cite.lineStart !== null);
function seamsOverlapMatch(seamsFinding, keptRecord) {
  const seamsTokens = specRefTokens(seamsFinding?.spec_ref);
  if (seamsTokens.size === 0) return null;
  const ownerTokens = specRefTokens(keptRecord.finding?.spec_ref);
  if (![...seamsTokens].some((token) => ownerTokens.has(token))) return null;
  const ownerCites = lineCitations(keptRecord.finding);
  const matchedPaths = [];
  for (const sc of lineCitations(seamsFinding)) {
    const scEnd = sc.lineEnd ?? sc.lineStart;
    if (ownerCites.some((oc) => oc.path === sc.path && sc.lineStart <= (oc.lineEnd ?? oc.lineStart) + SEAMS_DEDUP_LINE_MARGIN && oc.lineStart <= scEnd + SEAMS_DEDUP_LINE_MARGIN)) {
      matchedPaths.push(sc.path);
    }
  }
  return matchedPaths.length > 0 ? unique(matchedPaths) : null;
}

/**
 * The merge. Pure: `children` are `{ entryId, verdict }`. Refuses (typed code, repair in the message) a child for an entry the split does not have, two children for one entry
 * (a caller must never run a child twice and keep the better verdict), a missing child, a child that is not a valid verdict, whose scope marker is not its own entry, or whose
 * findings cite only paths of another entry, and a finding id that appears twice. Never throws.
 * @returns `{ ok: true, verdict, findingIds }` or `{ ok: false, code, message }`
 */
export function mergeSplitVerdicts(split, children, exception = null, options = null) {
  try {
    // C66 TF1 (1): `options.partial === true` merges the USABLE children only. Every entry without a usable return (no child, or an unusable one: `splitChildUnusable`) is returned in
    // `unreviewed` as `{ entryId, paths }` and the merged verdict is never a pass; at least one usable child is required. Every other refusal below stands.
    const partial = options?.partial === true;
    const problem = criticSplitProblem(split);
    if (problem !== null) return fail("CSM-SPLIT-INVALID", problem, "pass the split object exactly as the Critic preflight printed it");
    // C33A (PO exception, scope entries): `exception` is `{ entries }` of a VERIFIED exception (the caller checked its approval). The named entries take no child verdict: an entry whose
    // return is usable cannot be named, an unusable return of a named entry is dropped; every other entry still needs its own valid return, and the merge covers those entries only.
    const excepted = exception === null || exception === undefined ? [] : exception.entries;
    if (!Array.isArray(excepted)) return fail("CPE-ENTRY-UNKNOWN", "the exception names no entries", "name the entries of the admitted split");
    const unknown = excepted.find((id) => !split.entries.some((entry) => entry.id === id));
    if (unknown !== undefined) return fail("CPE-ENTRY-UNKNOWN", `the exception names entry ${JSON.stringify(String(unknown).slice(0, 40))}, which is not an entry of the split`, "name only entries of the admitted split");
    if (excepted.length > 0 && split.entries.every((entry) => excepted.includes(entry.id))) return fail("CPE-ENTRIES-ALL", "the exception names every entry of the split", "use the scope round, or let at least one entry be reviewed by its own Critic");
    if (!Array.isArray(children)) return fail("CSM-CHILD-MISSING", "no child verdicts were given", "pass one --child <entryId>=<verdict file> per split entry");
    const byEntry = new Map();
    // C75-B R-1: a return that declares a later attempt replaces the earlier attempt(s) of its entry before the duplicate check below; the replaced ones are returned as `superseded`.
    const { items: counted, superseded } = supersedeEarlierAttempts(children);
    for (const { entryId, verdict } of counted) {
      if (excepted.includes(entryId)) {
        if (splitChildUnusable(split, entryId, verdict) === null) return fail("CPE-ENTRY-HAS-RETURN", `entry ${entryId} already has a valid return and cannot be named by a PO exception`, "name only entries without a usable return, or drop the exception for this entry");
        continue;
      }
      if (!split.entries.some((entry) => entry.id === entryId)) return fail("CSM-CHILD-UNKNOWN", `entry ${JSON.stringify(String(entryId).slice(0, 40))} is not an entry of the split (${split.entries.map((entry) => entry.id).join(", ")})`, "use only the entry ids of the printed split");
      if (byEntry.has(entryId)) return fail("CSM-CHILD-DUPLICATE", `two child verdicts were given for entry ${entryId}`, `one Critic per entry decides (a fresh Critic's return replaces an earlier one only when that earlier return is unusable or when it declares a later attempt: a retry of entry ${entryId} begins its trajectory_evidence with "${splitRetryMarker(entryId)}"); ${NEXT_ROUND}`);
      byEntry.set(entryId, verdict);
    }
    const covered = split.entries.filter((entry) => !excepted.includes(entry.id));
    const unreviewedEntries = partial ? covered.filter((entry) => !byEntry.has(entry.id) || splitChildUnusable(split, entry.id, byEntry.get(entry.id)) !== null) : [];
    const reviewed = covered.filter((entry) => !unreviewedEntries.includes(entry));
    if (partial && reviewed.length === 0) return fail("CSM-CHILD-MISSING", "no usable child verdict was given for any entry", "a partial round needs at least one entry reviewed by a usable return; dispatch the Critics, or start a fresh Critic for the entries whose return is unusable");
    const missing = reviewed.filter((entry) => !byEntry.has(entry.id)).map((entry) => entry.id);
    if (missing.length > 0) return fail("CSM-CHILD-MISSING", `no child verdict for entry ${missing.join(", ")}`, `dispatch one Critic per split entry and pass every verdict (${missing.join(", ")} still missing); where a return of an entry was lost to a briefing defect (a reference that does not resolve), ${splitRerunRoute(missing[0])} instead of redoing the round`);
    const reviewedById = new Map(reviewed.map((entry) => [entry.id, entry]));
    const seen = new Map();
    const keptRecords = [];
    const crossScopeDeduplicated = [];
    const findingEntries = [...reviewed.filter((entry) => !isSeamsEntry(entry)), ...reviewed.filter(isSeamsEntry)];
    for (const entry of findingEntries) {
      const verdict = byEntry.get(entry.id);
      const formProblem = childFormProblem(entry, verdict);
      if (formProblem !== null) return formProblem;
      if (attributeVerdict(split, verdict) !== entry.id) return fail("CSM-CHILD-UNATTRIBUTED", `the child verdict given for entry ${entry.id} does not start its trajectory_evidence with ${entry.scopeMarker}`, `dispatch the entry's Critic with the instruction to begin trajectory_evidence with "${entry.scopeMarker} " and run that entry again`);
      const nonSeamsOthers = isSeamsEntry(entry) ? [] : split.entries.filter((other) => other.id !== entry.id && !isSeamsEntry(other));
      for (const finding of verdict.findings) {
        // MAC18-8 (PO Option 1A): when a non-seams entry cites only path(s) of other reviewed entry/entries in the same split, deduplicate it if every cited path is already reported by its reviewed owning entry.
        if (!isSeamsEntry(entry) && !findingCitesOwnPath(entry, finding)) {
          const citedOthers = typeof finding?.evidence === "string" ? nonSeamsOthers.flatMap((other) => other.paths.filter((path) => cites(finding.evidence, path)).map((path) => ({ owner: other, path }))) : [];
          if (citedOthers.length > 0) {
            const coveredByOwners = citedOthers.every(({ owner, path }) => {
              if (!reviewedById.has(owner.id)) return false;
              const ownerVerdict = byEntry.get(owner.id);
              return childFormProblem(owner, ownerVerdict) === null
                && attributeVerdict(split, ownerVerdict) === owner.id
                && ownerVerdict.findings.some((ownerFinding) => cites(ownerFinding.evidence, path));
            });
            if (coveredByOwners) {
              crossScopeDeduplicated.push({
                entryId: entry.id,
                ownerEntryIds: unique(citedOthers.map(({ owner }) => owner.id)),
                paths: unique(citedOthers.map(({ path }) => path)),
                finding,
              });
              continue;
            }
            return childScopeProblem(split, entry, { ...verdict, findings: [finding] });
          }
        }
        if (isSeamsEntry(entry)) {
          let matchedRecord = null, matchedPaths = null;
          for (const record of keptRecords) {
            if (record.isSeams) continue;
            const paths = seamsOverlapMatch(finding, record);
            if (paths !== null) { matchedRecord = record; matchedPaths = paths; break; }
          }
          if (matchedRecord !== null) {
            if (SEVERITY_RANK[finding.severity] < SEVERITY_RANK[matchedRecord.finding.severity]) {
              matchedRecord.finding = { ...matchedRecord.finding, severity: finding.severity };
            }
            crossScopeDeduplicated.push({
              entryId: entry.id,
              ownerEntryIds: [matchedRecord.entryId],
              paths: matchedPaths,
              finding,
            });
            continue;
          }
        }
        const id = splitFindingId(finding);
        if (seen.has(id)) return fail("CSM-FINDING-DUPLICATE", `the same finding (spec_ref and evidence) is in entry ${seen.get(id)} and entry ${entry.id}`, "report a finding in exactly one entry");
        seen.set(id, entry.id);
        keptRecords.push({ entryId: entry.id, isSeams: isSeamsEntry(entry), finding });
      }
    }
    const ordered = reviewed.map((entry) => byEntry.get(entry.id));
    const findings = keptRecords.map(({ finding }, index) => ({ finding, index }))
      .sort((left, right) => SEVERITY_RANK[left.finding.severity] - SEVERITY_RANK[right.finding.severity] || left.index - right.index).map(({ finding }) => finding);
    const open = unreviewedEntries.length > 0;
    // C66 TF1 (1): a round with an unreviewed entry is never a pass and never "consistent": the worst trajectory of the usable children, at least "not verifiable", and the entries named in the evidence.
    const worst = ordered.map((verdict) => verdict.trajectory_verdict).sort((left, right) => TRAJECTORY_RANK[right] - TRAJECTORY_RANK[left])[0];
    // C75-B R-1: the replacement is named in the merged evidence from the SURVIVING returns alone (a declared counter above 1), so the finalizer's own re-derivation from the kept records gives the same verdict.
    const retried = reviewed.map((entry) => ({ entry, attempt: declaredAttempt(byEntry.get(entry.id)) })).filter(({ attempt }) => attempt > 1)
      .map(({ entry, attempt }) => `entry ${entry.id} (the declared attempt ${attempt} replaces its earlier attempt, which stays in the packet as evidence)`);
    return { ok: true, findingIds: [...seen.keys()], ...(excepted.length === 0 ? {} : { excepted: [...excepted] }), ...(superseded.length === 0 ? {} : { superseded }),
      ...(crossScopeDeduplicated.length === 0 ? {} : { crossScopeDeduplicated }),
      ...(open ? { unreviewed: unreviewedEntries.map((entry) => ({ entryId: entry.id, paths: [...entry.paths] })) } : {}), verdict: {
      findings,
      deliberately_not_flagged: unique(ordered.flatMap((verdict) => verdict.deliberately_not_flagged)),
      trajectory_verdict: open && TRAJECTORY_RANK[worst] < TRAJECTORY_RANK["not verifiable"] ? "not verifiable" : worst,
      trajectory_evidence: [...ordered.map((verdict) => verdict.trajectory_evidence), ...(open ? [`unreviewed entries (no usable return): ${unreviewedEntries.map((entry) => entry.id).join(", ")}`] : []),
        ...(retried.length === 0 ? [] : [`superseded attempts: ${retried.join("; ")}`]),
        ...(crossScopeDeduplicated.length === 0 ? [] : [`cross-scope deduplicated findings: ${crossScopeDeduplicated.map((item) => `entry ${item.entryId} (${item.paths.join(", ")} already reported by ${item.ownerEntryIds.join(", ")})`).join("; ")}`])].join("\n"),
      briefing_violations: unique(ordered.flatMap((verdict) => verdict.briefing_violations)),
      pass: !open && ordered.every((verdict) => verdict.pass),
    } };
  } catch { return fail("CSM-SPLIT-INVALID", "the split or a child verdict could not be read", "pass the split and the verdicts exactly as printed and returned"); }
}

/** The repair every origin refusal of a split round names: the children of a split packet cannot be re-run inside it. */
export const SPLIT_NEXT_ROUND_REPAIR = NEXT_ROUND;
