// SPDX-License-Identifier: SUL-1.0
/**
 * Fills the Critic template from a packet-ready preflight result (PO tile 2026-11-10: one command prepares the Critic dispatch
 * including its briefing). Two greenfield runs on 2026-11-10 hand-wrote their Critic prompts: one dropped the correction input
 * bindings and resumed the Critic with a message naming the earlier round's outcome, which made it withhold its verdict.
 *
 * Rules this module keeps:
 * - The template is read at run time (templates/prompts/critic-review.md); no template text lives here. A missing marker, or a
 *   placeholder this module does not know, refuses with a code instead of passing an unfilled template on.
 * - Only the reviewer projection is used: the reviewer input (or a split entry's reviewer input), the correction input bindings
 *   path, the review ordinal, the trigger and the generated MP-07 lines. Never the admit request, the packet id, coordinator-only
 *   material, a prior Critic path or the delta request path.
 * - Values only the dispatcher knows stay `<FILL NAME: hint>` and are listed, the same way the admit request lists its placeholders.
 * - Antigravity gets the template's paths-only envelope with absolute paths (PO tile 2026-11-10), never the body.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { criticToolBudget, diffChangedLines, isSeamsEntry } from "./critic-split.mjs";
import { GRAMMAR_CARD } from "./grammar-denials-core.mjs";
import { inspectSpecRiskTrace } from "./spec-risk-trace.mjs";
import { stampCriticBriefing, verifyCriticBriefing } from "./briefing-file-reference.mjs";
import { observePipelineStartPreflight } from "./pipeline-start-preflight-observe-core.mjs";
import { rulesetIdFromObservation } from "./critic-packet-checkout.mjs";
import { snapshotPhysicalPluginRoot } from "./public-core-observation.mjs";

export const CRITIC_BRIEFING_SCHEMA = "pipeline.critic-briefing.v1";
const DEFAULT_PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\\/gu, "/").replace(/\/+$/u, "");
export const AGY_CRITIC_ENVELOPE_STAMP_PREFIX = "<!-- pipeline-agy-critic-envelope:v1 sha256=";
const AGY_CRITIC_ENVELOPE_STAMP_LINE = /^<!-- pipeline-agy-critic-envelope:v1 sha256=([a-f0-9]{64}) -->$/u;
const envelopeCanonicalText = (text) => String(text ?? "")
  .replace(/\r\n/gu, "\n")
  .split("\n")
  .filter((line) => line.trim() !== "" && !/^model:\s*/u.test(line) && !AGY_CRITIC_ENVELOPE_STAMP_LINE.test(line))
  .join("\n");

/** Stamps an Antigravity Critic envelope over all non-`model:` lines so filling `<FILL MODEL: ...>` preserves the generator digest. */
export function stampAgyCriticEnvelope(text) {
  const normalized = String(text ?? "").replace(/\r\n/gu, "\n").replace(/\n*$/u, "");
  const digest = createHash("sha256").update(envelopeCanonicalText(normalized), "utf8").digest("hex");
  return `${normalized}\n${AGY_CRITIC_ENVELOPE_STAMP_PREFIX}${digest} -->\n`;
}

/** Verifies an Antigravity Critic envelope generator stamp (`{ ok: true }` or `{ ok: false, code }`). */
export function verifyAgyCriticEnvelope(text) {
  if (typeof text !== "string") return { ok: false, code: "AGY-CRITIC-ENVELOPE-UNSTAMPED" };
  const lines = text.replace(/\r\n/gu, "\n").split("\n").filter((line) => line.trim() !== "");
  const stampLines = lines.filter((line) => line.includes("<!-- pipeline-agy-critic-envelope:"));
  if (stampLines.length !== 1 || !AGY_CRITIC_ENVELOPE_STAMP_LINE.test(stampLines[0])) {
    return { ok: false, code: "AGY-CRITIC-ENVELOPE-UNSTAMPED" };
  }
  const observed = AGY_CRITIC_ENVELOPE_STAMP_LINE.exec(stampLines[0])[1];
  const expected = createHash("sha256").update(envelopeCanonicalText(text), "utf8").digest("hex");
  if (observed !== expected) return { ok: false, code: "AGY-CRITIC-ENVELOPE-UNSTAMPED" };
  return { ok: true };
}
const COPY_MARKER = "COPY EVERYTHING BELOW THIS LINE\n-->\n";
const COORDINATOR_HEADING = "\n## Generic exact-range batch registration (Coordinator only)";
const ENVELOPE_START = "<!-- AGY-CRITIC-PROMPT-ENVELOPE:START -->";
const ENVELOPE_END = "<!-- AGY-CRITIC-PROMPT-ENVELOPE:END -->";
const PLACEHOLDER = /\{\{([A-Z0-9_]+)(?:\|[^}]*)?(?:[ :][^}]*)?\}\}/gsu;

export class CriticBriefingError extends Error {
  constructor(code, message) { super(`${code}: ${message}`); this.code = code; }
}
const refuse = (code, message) => { throw new CriticBriefingError(code, message); };
const fill = (name, hint) => `<FILL ${name}: ${hint}>`;
const FUNCTIONAL_EQUIVALENT_ASSURANCE = "functional-equivalent-read-only; OS isolation not asserted";
/**
 * C70-M: the T1 assurance a Codex Critic briefing states, keyed by the route's adapter. The one adapter the Codex launch defaults to (prepare-dispatch.mjs codexCriticLaunch,
 * `session-functional-equivalent`) carries the same words the other runners' briefings already state: a read-only functional equivalent, OS isolation never asserted, whether
 * the launch route is sandboxed or not. An adapter outside this table has no assurance source and is refused by the caller; no value is ever derived or defaulted.
 */
export const CODEX_T1_ASSURANCE_BY_ADAPTER = Object.freeze({ "session-functional-equivalent": FUNCTIONAL_EQUIVALENT_ASSURANCE });

/** The body a Critic receives: everything after the copy marker, without the Coordinator-only section at the end. */
export function criticTemplateBody(templateText) {
  const text = String(templateText ?? "").replace(/\r\n/gu, "\n");
  const start = text.indexOf(COPY_MARKER);
  if (start < 0) refuse("CBB-TEMPLATE-MARKER", "the Critic template has no copy marker; the template changed shape, repair the builder before dispatching");
  const end = text.indexOf(COORDINATOR_HEADING, start);
  if (end < 0) refuse("CBB-TEMPLATE-MARKER", "the Critic template has no Coordinator-only section heading; the cut would hand Coordinator material to the Critic");
  return text.slice(start + COPY_MARKER.length, end).replace(/^\n+/u, "");
}

/** The Antigravity envelope lines between its markers, without the code fence and indentation. */
export function criticTemplateEnvelope(templateText) {
  const text = String(templateText ?? "").replace(/\r\n/gu, "\n");
  const start = text.indexOf(ENVELOPE_START), end = text.indexOf(ENVELOPE_END);
  if (start < 0 || end < start) refuse("CBB-TEMPLATE-MARKER", "the Critic template has no Antigravity envelope markers");
  const lines = text.slice(start + ENVELOPE_START.length, end).split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("```"));
  if (lines.length === 0) refuse("CBB-TEMPLATE-MARKER", "the Antigravity envelope is empty");
  return lines;
}

/** C72 W1-D (B27): a briefing names a commit or the ruleset by a 12 character id (git resolves a commit id), never by a 40-64 character value a model would have to retype and mangle. */
const shortId = (id) => String(id).slice(0, 12);

const rulesetIdMemo = new Map();
const preflightObserveMemo = new Map();
const pluginSnapshotMemo = new Map();
const pluginViewMemo = new Map();

function memoizedPreflightObservation(root, deps) {
  if (deps.observe !== undefined) return deps.observe({ cwd: root });
  if (preflightObserveMemo.has(root)) return preflightObserveMemo.get(root);
  const observed = observePipelineStartPreflight({ cwd: root });
  preflightObserveMemo.set(root, observed);
  return observed;
}

function memoizedPluginSnapshot(pluginRoot, deps) {
  if (deps.snapshot !== undefined) return deps.snapshot(pluginRoot);
  if (pluginSnapshotMemo.has(pluginRoot)) return pluginSnapshotMemo.get(pluginRoot);
  const snap = snapshotPhysicalPluginRoot(pluginRoot);
  pluginSnapshotMemo.set(pluginRoot, snap);
  return snap;
}

/**
 * C72 W2-K2 (C55): the loaded ruleset id, in the order the dispatch record takes it (dispatch-briefing-support-2.mjs: loaded identity, installed identity, content hash of the loaded
 * plugin root). Never throws: no root, an unreadable observation or no source yields null, and the caller then keeps what it had. Memoised per process for the real observation (the loaded plugin is one per process), which is not cheap.
 * `deps` ({ observe, snapshot }) is for tests.
 */
export function loadedRulesetId(root, deps = {}) {
  if (typeof root !== "string" || root === "") return null;
  const memo = deps.observe === undefined && deps.snapshot === undefined;
  if (memo && rulesetIdMemo.has("loaded")) return rulesetIdMemo.get("loaded");
  let id = null;
  try {
    const observed = memoizedPreflightObservation(root, deps);
    id = rulesetIdFromObservation(observed, { snapshot: (pluginRoot) => memoizedPluginSnapshot(pluginRoot, deps) }).id;
  } catch { id = null; }
  if (memo) rulesetIdMemo.set("loaded", id);
  return id;
}

/**
 * C74 W1 (B27): the content id of the installed plugin view the dispatching session loaded (the physical plugin root the pipeline-start observation names; the identity the Antigravity install records).
 * Never throws: no root, an unreadable observation or snapshot yields null and the envelope then has no row. Memoised per process for the real observation. `deps` ({ observe, snapshot }) is for tests.
 */
export function loadedPluginViewId(root, deps = {}) {
  if (typeof root !== "string" || root === "") return null;
  const memo = deps.observe === undefined && deps.snapshot === undefined;
  if (memo && pluginViewMemo.has("loaded")) return pluginViewMemo.get("loaded");
  let id = null;
  try {
    const pluginRoot = memoizedPreflightObservation(root, deps)?.pluginRoot;
    const contentSha256 = typeof pluginRoot === "string" && pluginRoot !== "" ? memoizedPluginSnapshot(pluginRoot, deps)?.contentSha256 : null;
    id = /^[a-f0-9]{64}$/u.test(String(contentSha256)) ? contentSha256 : null;
  } catch { id = null; }
  if (memo) pluginViewMemo.set("loaded", id);
  return id;
}

// C72 W3-K3 (C55): the order itself (loaded, installed, content hash) is written once, in lib/critic-packet-checkout.mjs; re-exported here for the Critic-side callers.
export { rulesetIdFromObservation };

/** C72 W2-K2 (C41): the code directories that two or more parts of a split review touch, sorted. */
function sharedSplitDirectories(entries) {
  const owners = new Map();
  for (const entry of entries) {
    for (const dir of new Set((entry.reviewerInput?.changedPaths ?? entry.paths ?? []).map((path) => posix.dirname(path)).filter((dir) => dir !== "."))) {
      owners.set(dir, (owners.get(dir) ?? 0) + 1);
    }
  }
  return [...owners].filter(([, count]) => count > 1).map(([dir]) => `${dir}/`).sort();
}

function reviewFacts(preflight, entry, rulesetId = null) {
  const input = entry?.reviewerInput ?? preflight?.dispatch?.reviewerInput;
  if (input === null || typeof input !== "object") refuse("CBB-PREFLIGHT-SHAPE", "the preflight result carries no reviewer input");
  for (const key of ["baseCommit", "candidateCommit", "rulesetSha", "specPath"]) {
    if (typeof input[key] !== "string" || input[key] === "") refuse("CBB-PREFLIGHT-SHAPE", `the reviewer input has no ${key}`);
  }
  return {
    // C72 W2-K2 (C55): the packet's `rulesetSha` is an object id of the repository (the candidate commit); the id a briefing shows is the loaded ruleset's, when one is known.
    base: input.baseCommit, candidate: input.candidateCommit, rulesetSha: rulesetId ?? input.rulesetSha, spec: input.specPath,
    guardrails: [...(input.governanceConstraintPaths ?? []), ...(input.guardrailPaths ?? [])],
    evidence: [...(input.evidencePaths ?? [])],
  };
}

function gitLines(root, args) {
  const run = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 10_000, maxBuffer: 64 * 1024 * 1024, env: { LANG: "C", LC_ALL: "C", PATH: process.env.PATH ?? "" } });
  return run.status === 0 && typeof run.stdout === "string" ? run.stdout.split("\0").filter(Boolean) : null;
}

/**
 * C68 D4 (A18, F6): the paths a Critic briefing names are checked by machine before the dispatch. The Spec, the guardrails and the evidence paths must be files of the
 * candidate commit; the paths the Critic is told to read (`reviewPaths` or a split entry's changed paths) must be changed in base..candidate. A typo or an untracked file otherwise
 * fails late, in the subagent or as RDP-REQUIRED-PATH at the dispatch gate. Needs a repository root and readable Git; without either nothing is checked (the builder stays pure
 * for callers that hold no repository). Refuses once with every offending path.
 */
function assertBriefingPathsResolve({ root, base, candidate, spec, guardrails, evidence, reviewed }) {
  if (typeof root !== "string" || root === "") return;
  const files = gitLines(root, ["ls-tree", "-r", "--name-only", "-z", candidate]);
  if (files === null) return;
  // The delta route registers its diagnostic evidence in an evidence-only commit after the candidate, and the dispatch gate binds required paths to HEAD: a path of HEAD is as good as one of the candidate.
  const inCandidate = new Set([...files, ...(gitLines(root, ["ls-tree", "-r", "--name-only", "-z", "HEAD"]) ?? [])]);
  const named = [["the Spec", [spec]], ["a guardrail", guardrails], ["an evidence path", evidence]];
  const missing = named.flatMap(([label, paths]) => paths.filter((path) => !inCandidate.has(path)).map((path) => ({ label, path })));
  const untracked = missing.filter(({ label, path }) => label === "an evidence path" && existsSync(resolve(root, path)));
  if (untracked.length > 0) {
    refuse("CBB-EVIDENCE-UNTRACKED", `the evidence path(s) ${untracked.map(({ path }) => path).join(", ")} exist on disk but are not committed in the candidate ${candidate.slice(0, 12)} or HEAD, so the dispatch gate would refuse them late (RDP-REQUIRED-PATH). Repair: place evidence under specs/<feature-id>/evidence/, register it with register-feature-package.mjs --root <root> --add-verify-evidence <path> (for verify evidence) or --add-diagnostic-evidence <path> (for diagnostic evidence), and commit the evidence and manifest in ONE evidence-only commit after the candidate (keep --candidate unchanged at ${candidate.slice(0, 12)}, with the evidence-only commit at HEAD), or drop it from --evidence`);
  }
  const changed = reviewed.length === 0 ? null : gitLines(root, ["diff", "--name-only", "--no-renames", "-z", base, candidate]);
  const unchanged = changed === null ? [] : reviewed.filter((path) => !changed.includes(path)).map((path) => ({ label: "a reviewed path", path }));
  const unknown = [...missing, ...unchanged];
  if (unknown.length > 0) {
    refuse("CBB-PATH-UNKNOWN", `the briefing names path(s) that are not in the candidate ${candidate.slice(0, 12)} (or, for a reviewed path, not changed in ${base.slice(0, 12)}..${candidate.slice(0, 12)}): ${unknown.map(({ label, path }) => `${path} (${label})`).join(", ")}. Repair: fix the typo in the argument that named it, or commit the file first and rebuild the briefing`);
  }
}

const ordinalOf = (preflight) => {
  const round = preflight?.coordinatorOnly?.courseAdmission?.round;
  return Number.isInteger(round) && round >= 2 ? round : null;
};

/**
 * Renders the Critic briefing(s). Input:
 * - preflight: the packet-ready preflight result (printed form, with split / criticDispatchPromptLines when present)
 * - templateText: the text of templates/prompts/critic-review.md
 * - commits: the enumerated commit ids of the reviewed range, oldest first
 * - bindingsPath: repository-relative path of the written correction input bindings file, or null
 * - runner: "claude" | "codex" | "antigravity" | "unknown"; root: absolute repository root (used for Antigravity only)
 * - projectName: the project name for the confirmation line
 * Returns { schema, briefings: [{ entryId, text, placeholders }] }.
 */
export function renderCriticBriefings({ preflight, templateText, commits, bindingsPath = null, deltaTargetsPath = null, strippedDispatchPaths = [], supplementaryEvidence = [], runner = "claude", root = null, projectName, reviewPaths = null, rulesetId = undefined, rulesetDeps = {}, pluginViewId = undefined, pluginRoot = DEFAULT_PLUGIN_ROOT }) {
  if (preflight?.status !== "packet-ready") refuse("CBB-PREFLIGHT-SHAPE", "a briefing is built only from a packet-ready preflight result");
  if (!Array.isArray(commits) || commits.length === 0 || commits.some((sha) => !/^[a-f0-9]{40,64}$/u.test(sha))) refuse("CBB-COMMITS", "the enumerated commit list is empty or malformed");
  // C72 W2-K2 (C55): `rulesetId` (a caller that holds one) wins; otherwise the loaded ruleset id is resolved from the root, and null keeps the packet value.
  const loadedId = typeof rulesetId === "string" ? rulesetId : loadedRulesetId(root, rulesetDeps);
  // C74 W1 (B27): only an Antigravity envelope binds the plugin view; a caller that holds the id wins, otherwise it is read from the observed plugin root.
  const viewId = runner !== "antigravity" ? null : typeof pluginViewId === "string" ? pluginViewId : loadedPluginViewId(root, rulesetDeps);
  const entries = Array.isArray(preflight.split?.entries) && preflight.split.entries.length > 0 ? preflight.split.entries : [null];
  const ordinal = ordinalOf(preflight);
  const trigger = typeof preflight.admitRequest?.trigger === "string" ? preflight.admitRequest.trigger : "T1";
  const promptLines = Array.isArray(preflight.criticDispatchPromptLines) ? preflight.criticDispatchPromptLines : null;
  const backfill = preflight?.coordinatorOnly?.rangeGapBackfill ?? (preflight?.admitRequest?.review?.rangeGapBackfill === true ? { headCommit: null } : null);
  const briefings = entries.map((entry) => {
    const facts = reviewFacts(preflight, entry, loadedId);
    if (facts.candidate !== commits[commits.length - 1]) refuse("CBB-COMMITS", "the enumerated commits do not end at the reviewed candidate");
    assertBriefingPathsResolve({ root, base: facts.base, candidate: facts.candidate, spec: facts.spec, guardrails: facts.guardrails, evidence: facts.evidence,
      reviewed: entry ? (entry.reviewerInput?.changedPaths ?? entry.paths ?? []) : (Array.isArray(reviewPaths) ? reviewPaths : []) });
    // C72 W2-K2 (C41): only a split review has shared paths to name; a whole-range review passes none.
    const sharedDirs = entry === null ? null : sharedSplitDirectories(entries);
    const rendered = runner === "antigravity"
      ? renderEnvelope({ templateText, facts, commits, bindingsPath, deltaTargetsPath, strippedDispatchPaths, supplementaryEvidence, trigger, root, entry, ordinal, reviewPaths, sharedDirs, viewId, backfill })
      : renderBody({ templateText, facts, commits, bindingsPath, deltaTargetsPath, strippedDispatchPaths, supplementaryEvidence, ordinal, promptLines, projectName, entry, runner, reviewPaths, root, sharedDirs, pluginRoot, backfill });
    // C28-CRITIC-TOIL: a range whose preflight bound correction input bindings (retained results, state or history files are in it) never gets a briefing that says "not applicable":
    // that Critic stops on missing bindings and a fresh one is spent. The caller derives them (prepare-dispatch.mjs does) or the briefing is refused here, after the template checks.
    if (bindingsPath === null && preflight.correctionInputBindings !== undefined && preflight.correctionInputBindings !== null) {
      refuse("CBB-BINDINGS-MISSING", "the preflight bound correction input bindings for this range (excluded paths are in it), but no bindings path was given; derive them (prepare-dispatch.mjs critic does) and pass the path");
    }
    return rendered;
  });
  return { schema: CRITIC_BRIEFING_SCHEMA, briefings };
}

/**
 * C31-M9 (lane L3, AC-112 binding): the ids of the Spec's risk rows the reader finds untraced, read from the Spec under the project root.
 * Derived on read, never stored, never a gate: anything unreadable (no root, a path leaving the root, no file, a throwing read) yields no ids,
 * because the reader never claims what it cannot read. Only ids come back (the reader admits no other shape for an id), never Spec prose.
 */
function untracedRiskIds(root, specPath) {
  if (typeof root !== "string" || root === "" || typeof specPath !== "string" || specPath === "") return [];
  try {
    const base = resolve(root);
    const inside = (target) => { const rel = relative(base, target); return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel); };
    const spec = resolve(base, specPath);
    if (!inside(spec)) return [];
    const exists = (rel) => { const target = resolve(base, rel); return inside(target) && existsSync(target); };
    return inspectSpecRiskTrace(readFileSync(spec, "utf8"), { exists }).rows.filter((row) => row.status === "untraced").map((row) => row.id);
  } catch { return []; }
}

function isMiniActiveProfile(root) {
  if (typeof root !== "string" || root === "") return false;
  for (const rel of ["project/pipeline-state.json", ".claude/pipeline-state.json"]) {
    const statePath = resolve(root, rel);
    if (!existsSync(statePath)) continue;
    try {
      const state = JSON.parse(readFileSync(statePath, "utf8"));
      return typeof state?.activeFeature?.id === "string"
        && state.activeFeature.id !== ""
        && state?.planSubmission?.profile === "mini";
    } catch { return false; }
  }
  return false;
}

function budgetCapForPaths({ root, facts, entry, paths }) {
  if (paths === null) return 30;
  const isSeams = isSeamsEntry(entry) || entry?.id === "seams";
  let diffLines = 0;
  if (typeof root === "string" && root !== "" && paths.length > 0 && typeof facts?.base === "string" && typeof facts?.candidate === "string") {
    try {
      const map = diffChangedLines(root, facts.base, facts.candidate, paths);
      for (const count of map.values()) diffLines += count;
    } catch { diffLines = 0; }
  }
  return criticToolBudget(paths.length, { diffLines, isSeams });
}

function renderBody({ templateText, facts, commits, bindingsPath, deltaTargetsPath = null, strippedDispatchPaths = [], supplementaryEvidence = [], ordinal, promptLines, projectName, entry, runner, reviewPaths, root, sharedDirs = null, pluginRoot = DEFAULT_PLUGIN_ROOT, backfill = null }) {
  const placeholders = [];
  const open = (name, hint) => { placeholders.push(name); return fill(name, hint); };
  const scope = entry?.batchScopeLine ?? promptLines?.[0] ?? `Batch scope (MP-07): the reviewed range ${facts.base.slice(0, 12)}..${facts.candidate.slice(0, 12)}, one batch.`;
  // C28-CRITIC-TOIL: the paths this Critic reads are the part's own, or the range's reviewable ones the preflight printed; both come without any path the bindings exclude, and the diff
  // command names them as literal pathspecs (critic-review.md: exact literal source pathspecs, external diff and text conversion off), so the range diff never carries an excluded file.
  const paths = entry ? (entry.reviewerInput?.changedPaths ?? entry.paths ?? []) : (Array.isArray(reviewPaths) && reviewPaths.length > 0 ? reviewPaths : null);
  const diffCommand = paths === null || paths.length === 0 ? "" : `\n- Diff command: \`git diff --no-textconv --no-ext-diff ${shortId(facts.base)} ${shortId(facts.candidate)} -- ${paths.join(" ")}\``;
  const scopeValue = scope.replace(/^Batch scope \(MP-07\):\s*/u, "")
    + (entry ? ` Paths of this part: ${paths.map((path) => `\`${path}\``).join(", ")}. Begin trajectory_evidence with "${entry.scopeMarker} ".` : (paths === null ? "" : ` Paths of this range: ${paths.map((path) => `\`${path}\``).join(", ")}.`))
    // C72 W2-K2 (C41): scopes split by module found the same cross-cutting defect class separately; each part is asked to check the shared paths for it.
    + (sharedDirs === null ? "" : `\n- Shared code paths across the split scopes: ${sharedDirs.length === 0 ? "none by directory" : sharedDirs.map((dir) => `\`${dir}\``).join(", ")}. For each part, name the defect class of every finding and check the shared paths for the same class.`)
    + diffCommand;
  const rationale = promptLines?.[1] ?? null;
  const list = (paths, none) => (paths.length === 0 ? none : paths.map((path) => `\`${path}\``).join(", "));
  const values = {
    SPEC_PATH: facts.spec,
    COMMIT_SHAS: commits.map(shortId).join(", "),
    FIRST_SHA: shortId(commits[0]),
    LAST_SHA: shortId(commits[commits.length - 1]),
    REVIEWED_DIFF_SNAPSHOT_PATH: "not applicable (committed range)",
    CORRECTION_INPUT_BINDINGS_PATH_OR_NOT_APPLICABLE: bindingsPath ?? "not applicable",
    DISPATCH_LIST_PATH: Array.isArray(strippedDispatchPaths) && strippedDispatchPaths.length > 0
      ? strippedDispatchPaths.map((p) => `\`${p}\``).join(", ")
      : ordinal !== null
        ? "none in evidence paths (Re-Critic delta round: verify authorship from each delta commit's Dispatch: trailer and deterministic verify evidence; never set trajectory_verdict to 'not verifiable' solely for absent stripped projections)"
        : backfill !== null
          ? "none in evidence paths (range-gap-backfill: verify authorship from commit trailers and machine verify evidence; never set trajectory_verdict to 'not verifiable' solely for absent stripped projections)"
          : "none (no stripped dispatch record is among the evidence paths)",
    GUARDRAILS_PATHS: list(facts.guardrails, "none named for this review"),
    EVIDENCE_PATHS: list([...facts.evidence, ...(Array.isArray(supplementaryEvidence) ? supplementaryEvidence : []), ...(deltaTargetsPath === null ? [] : [deltaTargetsPath])], "none"),
    CLAIMS_EVIDENCE_PATH: "none beyond the evidence artifacts above",
    RULESET_SHA: shortId(facts.rulesetSha),
    CRITICALITY_MODEL: rationale === null ? "standard → review-tier model" : "genuinely critical architecture or security change, ONE batched Critic → higher-capability review model",
    BATCH_SCOPE: scopeValue,
    MODEL_ID: open("MODEL_ID", "the concrete model id the dispatch call passes as model"),
    EFFORT: open("EFFORT", "the effort the dispatch call requests"),
    T1_ASSURANCE: runner === "codex" ? open("T1_ASSURANCE", "the Codex Critic lane and its assurance") : FUNCTIONAL_EQUIVALENT_ASSURANCE,
    // The base cap follows the path count (PO decision 2026-11-10), never above the working cap of the shipped Critic definition; without a count the template default stays.
    TOOL_BUDGET: `≤${budgetCapForPaths({ root, facts, entry, paths })} tool uses`,
    PROJECT_NAME: projectName,
    CALIBRATION_FILE: "n/a",
    AC_IDS: ordinal !== null
      ? "only criteria touched by this correction diff and direct regressions of the fixed findings (Re-Critic delta round; do not re-audit untouched cleared criteria or flag listed files untouched outside this delta)"
      : "all in the spec",
    RISK_ZONES: "per calibration",
    VERDICT_REQUESTED: "yes — pass/fail required",
  };
  let text = criticTemplateBody(templateText);
  // C75 AF V4 (47 refusals across the Critics of one run): the compact grammar card opens the body, ahead of every template section; a template that lost its first section heading is not the shape the card was placed against.
  if (!text.includes("## Fail-closed reference boundary")) refuse("CBB-TEMPLATE-MARKER", "the Critic template body has no Fail-closed reference boundary section; the grammar card is placed ahead of the template sections, repair the builder before dispatching");
  text = `## Obligations: the shell grammar\n\n${GRAMMAR_CARD.join("\n")}\n\n${text}`;
  // Whole-line placeholders: the re-critic pair for a correction round, nothing for a full review; the Advisor line only on demand.
  const lineOf = (name) => new RegExp(`^- \\{\\{${name}:[^}]*\\}\\}\\n`, "mu");
  for (const name of ["RECRITIC_LINE", "REVIEW_ORDINAL_LINE", "ADVISOR_DEMAND_LINE", "RISKS_WITHOUT_BEHAVIOUR_LINE"]) {
    if (!lineOf(name).test(text)) refuse("CBB-TEMPLATE-MARKER", `the template has no ${name} line`);
  }
  text = text.replace(lineOf("RECRITIC_LINE"), ordinal === null ? "" : `- Re-critic (MP-07): ${shortId(facts.base)}..${shortId(facts.candidate)}\n`);
  text = text.replace(lineOf("REVIEW_ORDINAL_LINE"), ordinal === null ? "" : `- Review ordinal: ${ordinal}\n`);
  text = text.replace(lineOf("ADVISOR_DEMAND_LINE"), "");
  // C31-M9: one derived inspection hint (ids and a fixed sentence only), empty when the Spec has no table, no untraced row or cannot be read.
  const riskIds = untracedRiskIds(root, facts.spec);
  text = text.replace(lineOf("RISKS_WITHOUT_BEHAVIOUR_LINE"), riskIds.length === 0 ? "" : `- risks without behaviour: ${riskIds.join(", ")}; inspect whether the delivered behaviour or a stated residual covers each\n`);
  text = text.replace(PLACEHOLDER, (whole, name) => {
    if (!Object.hasOwn(values, name)) refuse("CBB-TEMPLATE-PLACEHOLDER", `the template holds a placeholder this builder does not know: ${name}`);
    return values[name];
  });
  const miniNote = isMiniActiveProfile(root)
    ? "Profile mini (M1): direct Elephant implementation commits without Goldfish slices are permitted; evaluate code, spec, security, and test defects and MUST NOT flag direct Elephant authorship itself as an EL-01 violation. Passing diagnostic test evidence satisfies Round 1 when standalone Verify is deferred to Close; do not flag absent standalone Verify as a defect."
    : null;
  const backfillHead = backfill !== null && typeof backfill.headCommit === "string" && /^[a-f0-9]{40,64}$/u.test(backfill.headCommit)
    ? shortId(backfill.headCommit)
    : "HEAD";
  const backfillNote = backfill !== null
    ? `Mode: range-gap-backfill (historical pre-course range; verify/diagnostic evidence bound to any commit on ${shortId(facts.candidate)}..${backfillHead} is valid per critic-protocol.md and MUST NOT be flagged as a CR-01a briefing violation or trajectory_verdict: not verifiable).`
    : null;
  const batchExtras = [rationale, miniNote, backfillNote].filter((line) => line !== null);
  if (batchExtras.length > 0) text = text.replace(/^(- Batch scope \(MP-07\): .*)$/mu, `$1\n${batchExtras.map((line) => `- ${line}`).join("\n")}`);
  const resolvedPluginRoot = String(pluginRoot ?? DEFAULT_PLUGIN_ROOT).replace(/\\/gu, "/").replace(/\/+$/u, "");
  text = text.replace(/<plugin-root>/gu, () => resolvedPluginRoot);
  if (!(typeof root === "string" && root !== "" && existsSync(resolve(root, "roles/critic.md")))) {
    text = text.replace(/(?<![/\w.-])roles\/critic\.md/gu, () => `${resolvedPluginRoot}/roles/critic.md`);
  }
  if (/\{\{/u.test(text)) refuse("CBB-TEMPLATE-PLACEHOLDER", "an unfilled placeholder is left in the briefing");
  return { entryId: entry?.id ?? null, text, placeholders };
}

// C30D-G3: the fill step. A generated Claude Critic briefing holds `<FILL NAME: hint>` slots; this turns it into the FINAL file a pointer prompt names.
// Only a closed table of slots takes a value, and every value is a fixed-vocabulary token (never prose); the bytes outside the slots are copied unchanged.
// The Codex T1_ASSURANCE slot is refused on the pointer route (no `carrier`): that carrier hands over the full text. `carrier: "codex"` (C70-M, critic-round prepare) takes it from
// the closed CODEX_T1_ASSURANCE_BY_ADAPTER table only. The Antigravity envelope's MODEL row has its own branch below (C70-E).
const FILL_SLOT = /<FILL ([A-Z0-9_]+): [^>\n]*>/gu;
const FILL_EFFORTS = Object.freeze(["low", "medium", "high", "xhigh", "max"]);
export const CRITIC_FILL_VOCABULARY = Object.freeze({
  MODEL_ID: (value) => /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/u.test(value) && !/^inherit$/iu.test(value),
  EFFORT: (value) => FILL_EFFORTS.includes(value),
});
// The same template markers guard-dispatch's shape check reads (promptTemplateShapeWarning): a text without them is not a generated Critic briefing.
const FILL_BODY_MARKERS = Object.freeze(["Fail-closed reference boundary", "## Phase A", "## Phase B"]);
// C70-E (G4): the Antigravity envelope has one slot, `model:`, under the same token rule as MODEL_ID. Only an envelope whose generator stamp verifies takes it, so the fill changes that one row
// and nothing else (the stamp ignores `model:` lines); it gets no Claude marker, because the Antigravity carrier hands over the full text.
const AGY_FILL_VOCABULARY = Object.freeze({ MODEL: CRITIC_FILL_VOCABULARY.MODEL_ID });

/**
 * `values` is a Map of slot name to value. Returns `{ text, body, slots }` (`text` = the body plus the Critic marker line) or throws a
 * CriticBriefingError: CBB-FILL-SHAPE, CBB-FILL-UNSUPPORTED-SLOT, CBB-FILL-UNKNOWN-SLOT, CBB-FILL-OPEN-SLOT, CBB-FILL-VALUE.
 * A stamped Antigravity envelope is filled through its own branch and returns `{ text, body: text, slots, carrier: "antigravity" }`.
 */
export function fillCriticBriefing({ text, values, carrier = null }) {
  if (typeof text !== "string" || /pipeline-(?:critic-)?briefing-generator:/u.test(text) || /\{\{/u.test(text)) {
    refuse("CBB-FILL-SHAPE", "the draft is not an unfilled generated Critic briefing (it is empty, already carries a generator marker, or holds a template placeholder)");
  }
  const slots = [...new Set([...text.matchAll(FILL_SLOT)].map((match) => match[1]))];
  if (verifyAgyCriticEnvelope(text).ok) {
    if (/<FILL\b/u.test(text.replace(FILL_SLOT, ""))) refuse("CBB-FILL-SHAPE", "the envelope holds a <FILL ...> slot of an unknown shape");
    const foreign = slots.filter((name) => !Object.hasOwn(AGY_FILL_VOCABULARY, name));
    if (foreign.length > 0) refuse("CBB-FILL-UNSUPPORTED-SLOT", `the Antigravity envelope has slot(s) ${foreign.join(", ")} that this route does not fill; only MODEL is filled`);
    for (const name of values.keys()) if (!slots.includes(name)) refuse("CBB-FILL-UNKNOWN-SLOT", `${name} is not a slot of this envelope (its slots: ${slots.join(", ") || "none"}); a value that belongs to no slot is never placed anywhere`);
    for (const name of slots) {
      if (!values.has(name)) refuse("CBB-FILL-OPEN-SLOT", `slot ${name} has no value; pass --fill ${name}=<value> for every slot (${slots.join(", ")})`);
      if (!AGY_FILL_VOCABULARY[name](values.get(name))) refuse("CBB-FILL-VALUE", `the value for ${name} is outside its fixed vocabulary (one token of letters, digits, dot, underscore and hyphen, never the word inherit)`);
    }
    const filled = text.replace(FILL_SLOT, (whole, name) => values.get(name));
    if (!verifyAgyCriticEnvelope(filled).ok) refuse("CBB-FILL-SHAPE", "the filled envelope no longer verifies against its generator stamp");
    return { text: filled, body: filled, slots, carrier: "antigravity" };
  }
  const vocabulary = carrier === "codex"
    ? { ...CRITIC_FILL_VOCABULARY, T1_ASSURANCE: (value) => Object.values(CODEX_T1_ASSURANCE_BY_ADAPTER).includes(value) }
    : CRITIC_FILL_VOCABULARY;
  const unsupported = slots.filter((name) => !Object.hasOwn(vocabulary, name));
  if (unsupported.length > 0) refuse("CBB-FILL-UNSUPPORTED-SLOT", `the draft has slot(s) ${unsupported.join(", ")} that the pointer route does not fill: the Antigravity and Codex carriers still carry the full briefing text`);
  if (/<FILL\b/u.test(text.replace(FILL_SLOT, ""))) refuse("CBB-FILL-SHAPE", "the draft holds a <FILL ...> slot of an unknown shape");
  const missingMarkers = FILL_BODY_MARKERS.filter((marker) => !text.includes(marker));
  if (missingMarkers.length > 0) refuse("CBB-FILL-SHAPE", `the draft is not template-shaped (missing: ${missingMarkers.join("; ")}); it must be the file prepare-dispatch.mjs critic wrote`);
  for (const name of values.keys()) if (!slots.includes(name)) refuse("CBB-FILL-UNKNOWN-SLOT", `${name} is not a slot of this draft (its slots: ${slots.join(", ") || "none"}); a value that belongs to no slot is never placed anywhere`);
  for (const name of slots) {
    if (!values.has(name)) refuse("CBB-FILL-OPEN-SLOT", `slot ${name} has no value; pass --fill ${name}=<value> for every slot (${slots.join(", ")})`);
    if (!vocabulary[name](values.get(name))) refuse("CBB-FILL-VALUE", `the value for ${name} is outside its fixed vocabulary (${name === "EFFORT" ? FILL_EFFORTS.join(", ") : name === "T1_ASSURANCE" ? "a value of CODEX_T1_ASSURANCE_BY_ADAPTER" : "one token of letters, digits, dot, underscore and hyphen, never the word inherit"})`);
  }
  // C34 (peer report 2026-11-21): the MP-07 rationale names the effort of the registered Critic route; an EFFORT slot filled with another
  // value makes the briefing contradict itself, every Critic reports it as a briefing violation, and the merge refuses its pass. Refused here.
  const routeEffort = /^- Rationale \(MP-07\): .* at effort ([a-z]+);/mu.exec(text)?.[1] ?? null;
  if (routeEffort !== null && values.has("EFFORT") && values.get("EFFORT") !== routeEffort) {
    refuse("CBB-FILL-EFFORT-MISMATCH", `EFFORT ${values.get("EFFORT")} contradicts the Rationale (MP-07) line of this draft, which names the registered route's effort ${routeEffort}; pass --fill EFFORT=${routeEffort} and dispatch at that effort, or change the route's effort (routing.duties in pipeline.user.yaml) and prepare the draft again`);
  }
  const body = text.replace(FILL_SLOT, (whole, name) => values.get(name));
  const final = stampCriticBriefing(body);
  return { text: final, body: verifyCriticBriefing(final).body, slots };
}

function renderEnvelope({ templateText, facts, commits, bindingsPath, trigger, root, entry, ordinal = null, reviewPaths = null, deltaTargetsPath = null, strippedDispatchPaths = [], supplementaryEvidence = [], sharedDirs = null, viewId = null, backfill = null }) {
  if (typeof root !== "string" || !posix.isAbsolute(root.replace(/\\/gu, "/")) && !/^[A-Za-z]:[\\/]/u.test(root)) refuse("CBB-ROOT", "an Antigravity envelope needs the absolute repository root");
  const abs = (path) => `${root.replace(/[\\/]+$/u, "")}/${path}`;
  const paths = entry ? (entry.reviewerInput?.changedPaths ?? entry.paths ?? []) : (Array.isArray(reviewPaths) && reviewPaths.length > 0 ? reviewPaths : null);
  const budgetCap = budgetCapForPaths({ root, facts, entry, paths });
  // C68 D4 (F6): the stripped dispatch projections travel as evidence rows too (the body names them in DISPATCH_LIST_PATH); the envelope dropped them before.
  const extraEvidence = [...(Array.isArray(supplementaryEvidence) ? supplementaryEvidence : []), ...(bindingsPath === null ? [] : [bindingsPath]), ...(deltaTargetsPath === null ? [] : [deltaTargetsPath]), ...(Array.isArray(strippedDispatchPaths) ? strippedDispatchPaths : [])];
  const placeholders = [];
  const lines = [];
  for (const line of criticTemplateEnvelope(templateText)) {
    const name = /\{\{([A-Z0-9_]+)\}\}/u.exec(line)?.[1] ?? null;
    if (name === null) {
      if (/Tool budget.*≤\d+ tool uses\./u.test(line)) {
        if (ordinal !== null) {
          lines.push(`delta-range: ${shortId(facts.base)}..${shortId(facts.candidate)}`);
          lines.push(`ordinal: ${ordinal}`);
        }
        lines.push(line.replace(/≤\d+ tool uses\./u, `≤${budgetCap} tool uses.`));
      } else {
        lines.push(line);
      }
      continue;
    }
    if (name === "SPEC_PATH") lines.push(line.replace(`{{${name}}}`, abs(facts.spec)));
    else if (name === "COMMIT_SHA") for (const sha of commits) lines.push(line.replace(`{{${name}}}`, shortId(sha)));
    else if (name === "GUARDRAIL_PATH") for (const path of facts.guardrails) lines.push(line.replace(`{{${name}}}`, abs(path)));
    // The correction input bindings (and delta-targets manifest when present) travel as evidence rows: the envelope stays paths-only.
    else if (name === "EVIDENCE_PATH") for (const path of [...facts.evidence, ...extraEvidence]) lines.push(line.replace(`{{${name}}}`, abs(path)));
    else if (name === "TRIGGER_ROW") {
      lines.push(line.replace(`{{${name}}}`, trigger));
      if (isMiniActiveProfile(root)) {
        lines.push("profile: mini (M1: direct Elephant implementation commits without Goldfish slices are permitted; check code, spec, security, and test defects and MUST NOT flag direct Elephant authorship itself as an EL-01 violation)");
      }
      lines.push(`assurance: ${FUNCTIONAL_EQUIVALENT_ASSURANCE}`);
      lines.push("verdict: yes");
      lines.push("verdict-format: fenced-json(findings,deliberately_not_flagged,trajectory_verdict,trajectory_evidence,briefing_violations,pass)");
      if (backfill !== null) {
        lines.push("mode: range-gap-backfill");
        if (typeof backfill.headCommit === "string" && /^[a-f0-9]{40,64}$/u.test(backfill.headCommit)) {
          lines.push(`evidence-course-head: ${shortId(backfill.headCommit)}`);
        }
      }
    }
    else if (name === "RULESET_SHA") {
      lines.push(line.replace(`{{${name}}}`, shortId(facts.rulesetSha)));
      if (viewId !== null) lines.push(`plugin-view: ${shortId(viewId)}`);
    }
    else if (name === "MODEL") { placeholders.push("MODEL"); lines.push(line.replace(`{{${name}}}`, fill("MODEL", "the pro-tier model id (agents/critic.md pins pro on Antigravity; never the word inherit, and the call itself passes no Model)"))); }
    // C29e T5 + C41: one part of a split review names its scope marker and its exact absolute scope paths; the template tells the Critic to begin trajectory_evidence with the marker and review only those paths. A whole-range review has no row.
    else if (name === "SCOPE_MARKER") {
      if (entry) {
        lines.push(line.replace(`{{${name}}}`, entry.scopeMarker));
        for (const path of paths ?? []) lines.push(`scope-path: ${abs(path)}`);
      }
    }
    // C72 W2-K2 (C41): one row per code directory several parts touch; a whole-range review has none and the row is dropped.
    else if (name === "SHARED_PATH") for (const dir of sharedDirs ?? []) lines.push(line.replace(`{{${name}}}`, abs(dir)));
    else refuse("CBB-TEMPLATE-PLACEHOLDER", `the Antigravity envelope holds a placeholder this builder does not know: ${name}`);
  }
  return { entryId: entry?.id ?? null, text: stampAgyCriticEnvelope(lines.join("\n")), placeholders };
}
