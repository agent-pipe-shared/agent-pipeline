// SPDX-License-Identifier: SUL-1.0
/**
 * C22B (CGR-13, AC-108): the commits of a feature's range counted as product commits and evidence commits, apart. The commits stay exactly as they are
 * (PO decision): this only reads them. A commit is an EVIDENCE commit when every path it touches is
 *   - an administration or documentation path of the one shared set (lib/administration-documentation-paths.mjs), or
 *   - a path under specs/<feature>/evidence/ or audit-bundles/, or a root evidence record (evidence/ or backlog/evidence/).
 * Any other path (source, tests, configuration, an ADR, the spec text of the feature) makes it a PRODUCT commit. A commit that touches no path (an empty
 * commit, a merge without its own changes) counts as evidence: it changes nothing a reviewer reads.
 *
 * The shared set is asked through its public function and the three evidence prefixes are added here, because that function vetoes the tracked Critic export
 * and the Critic addenda (they are Critic-carry-forward evidence there), and for this count they are evidence.
 *
 * The feature range: from the first commit that touched specs/<feature>/ (the feature's own directory) to HEAD. The close has no recorded base commit of its
 * own, so the range names that source; a range that cannot be read is typed `unavailable` and never blocks a close.
 *
 * The result is a printed fact for the close result and the audit bundle README. It is NOT a manifest field: the manifest and its keys are hashed.
 */
import { spawnSync } from "node:child_process";
import { administrationDocumentationClassOf } from "./administration-documentation-paths.mjs";
import { finishedCommitMessageFindings } from "./commit-message-policy.mjs";

export const CLOSE_COMMIT_SPLIT_SCHEMA = "pipeline.close-commit-split.v1";
export const RANGE_SOURCE = "first-commit-touching-feature-directory";
const FEATURE = /^[a-z][a-z0-9-]{2,63}$/u;
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

const unavailable = (reason) => Object.freeze({ schema: CLOSE_COMMIT_SPLIT_SCHEMA, status: "unavailable", reason: String(reason).slice(0, 200) });

/** True when `path` is an evidence path for the count (see the header). */
export function isEvidencePath(path, featureId) {
  if (typeof path !== "string" || path === "") return false;
  return administrationDocumentationClassOf(path, { featureIds: [featureId] }) !== null
    || path.startsWith(`specs/${featureId}/evidence/`) || path.startsWith("audit-bundles/")
    || path.startsWith("evidence/") || path.startsWith("backlog/evidence/");
}

/**
 * C29 (Claude greenfield run 3, L1; PO tile 2026-11-13: "a product path, not only evidence/administration"): a path whose change can
 * correct a Critic finding. Not an evidence or administration path (above), and not under specs/: the Spec and design text of a
 * package are corrected only through an approved Spec addendum (ADR-0095), which the lapsed-findings reader counts on its own. The run
 * this closes passed a round that changed only the Spec, and its two earlier majors then read as fixed.
 */
export function isCorrectionPath(path, featureId) {
  if (typeof path !== "string" || path === "" || isEvidencePath(path, featureId)) return false;
  return !path.startsWith("specs/");
}

/** "evidence" or "product" for the paths one commit touches. */
export function classifyCommitPaths(paths, featureId) {
  return paths.every((path) => isEvidencePath(path, featureId)) ? "evidence" : "product";
}

/** Parses `git log --format=%x00%H --name-only` output into [{ commit, paths }]. */
export function parseCommitPaths(output) {
  return String(output).split("\0").filter((chunk) => chunk.trim() !== "").map((chunk) => {
    const [commit, ...rest] = chunk.split("\n");
    return { commit: commit.trim(), paths: rest.map((line) => line.trim()).filter((line) => line !== "") };
  }).filter((entry) => OID.test(entry.commit));
}

/**
 * The one definition of where a feature's range starts (C28e: shared by this count and the Semgrep baseline of the security scan, ADR-0093):
 * the parent of the first first-parent commit that touched specs/<feature>/. `{ status: "found", first, base }`, where `base` is null when that
 * first commit has no parent (the feature starts the history); `{ status: "unavailable", reason }` otherwise.
 */
export function featureRangeBase({ rootDir, featureId, head = "HEAD", runGit = null } = {}) {
  if (!FEATURE.test(featureId ?? "")) return Object.freeze({ status: "unavailable", reason: "the feature id is not valid" });
  const git = runGit ?? ((args) => spawnSync("git", ["-C", rootDir, ...args], { encoding: "utf8", timeout: 15000 }));
  const text = (result) => (result?.status === 0 ? String(result.stdout ?? "") : null);
  const feature = text(git(["log", "--first-parent", "--reverse", "--format=%H", head, "--", `specs/${featureId}`]));
  const first = feature === null ? undefined : feature.split("\n").find((line) => OID.test(line.trim()))?.trim();
  if (first === undefined) return Object.freeze({ status: "unavailable", reason: feature === null ? "git log could not read the history" : `no commit touches specs/${featureId}` });
  const parent = text(git(["rev-parse", "--verify", "--quiet", `${first}^`]))?.trim() ?? "";
  return Object.freeze({ status: "found", first, base: OID.test(parent) ? parent : null });
}

/**
 * @param {{ rootDir: string, featureId: string, head?: string, runGit?: (args: string[]) => { status: number, stdout: string } }} input
 *   `runGit` runs git in the root and defaults to a real process; a close passes its own injectable runner.
 */
export function featureRangeCommitSplit({ rootDir, featureId, head = "HEAD", runGit = null } = {}) {
  const git = runGit ?? ((args) => spawnSync("git", ["-C", rootDir, ...args], { encoding: "utf8", timeout: 15000 }));
  const text = (result) => (result?.status === 0 ? String(result.stdout ?? "") : null);
  const range = featureRangeBase({ rootDir, featureId, head, runGit: git });
  if (range.status !== "found") return unavailable(range.reason);
  const { base } = range;
  const listing = text(git(["-c", "core.quotepath=off", "log", "--first-parent", "-m", "--no-renames", "--name-only", "--format=%x00%H", base === null ? head : `${base}..${head}`]));
  if (listing === null) return unavailable("git log could not read the range");
  const counts = { product: 0, evidence: 0 };
  for (const { paths } of parseCommitPaths(listing)) counts[classifyCommitPaths(paths, featureId)] += 1;
  return Object.freeze({ schema: CLOSE_COMMIT_SPLIT_SCHEMA, status: "counted", rangeSource: RANGE_SOURCE, base, product: counts.product, evidence: counts.evidence, total: counts.product + counts.evidence, ...unhookedCommits({ git, text, base, head }) });
}

const UNHOOKED_LISTED_MAX = 200;
const PROVENANCE_FINDINGS = new Set(["GIT-03-MARKER-MISSING", "GIT-03-MARKER-AMBIGUOUS", "GIT-03-DISPATCH-MISSING", "GIT-03-DISPATCH-AMBIGUOUS", "GIT-03-DISPATCH-MALFORMED"]);
/**
 * C71 A (W16): the commits of the range that carry no evidence of the commit-msg hook. The hook leaves no file of its own: what it requires of a finished message is the `AI-Assisted: true` marker and one admitted
 * `Dispatch:` entry in the final trailer block, so a message the hook's own policy (`finishedCommitMessageFindings`, the function the hook calls) finds incomplete on those points was not admitted by it:
 * `--no-verify`, a hook that was not installed, or the hook switched off. Listed oldest first, at most UNHOOKED_LISTED_MAX with the full count; never a refusal. A message list that cannot be read adds nothing.
 */
function unhookedCommits({ git, text, base, head }) {
  const log = text(git(["log", "--first-parent", "--reverse", "--format=%x00%H%x01%B", base === null ? head : `${base}..${head}`]));
  if (log === null) return {};
  const found = [];
  for (const chunk of log.split("\0")) {
    const [commit, ...message] = chunk.split("\x01");
    if (!OID.test((commit ?? "").trim())) continue;
    const body = message.join("\x01");
    if (finishedCommitMessageFindings(body, { requireMarker: true, requireDispatch: true }).findings.some((finding) => PROVENANCE_FINDINGS.has(finding.code))) found.push({ commit: commit.trim().slice(0, 12), subject: (body.split("\n")[0] ?? "").trim().slice(0, 120) });
  }
  return { unhooked: Object.freeze(found.slice(0, UNHOOKED_LISTED_MAX).map((entry) => Object.freeze(entry))), unhookedCount: found.length };
}

/** One sentence for a printed text; never states a count the split does not hold. */
export function describeCommitSplit(split) {
  if (split?.status !== "counted") return "The commits of the feature range could not be counted.";
  return `The feature range holds ${split.product} product commit(s) and ${split.evidence} evidence commit(s) (${split.total} in total, counted by the touched paths; the commits themselves are unchanged).`;
}

const CRITIC_RANGE_SETUP_PREFIXES = Object.freeze([
  "docs/adr/",
  "architecture/",
  ".claude/",
  "project/evidence/",
  "project/design-approval-evidence/",
  "project/architecture-chat-selections/",
  "project/design-decision-selections/",
  "project/.onboarding-staging/",
]);

const CRITIC_RANGE_SETUP_EXACT_PATHS = new Set([
  "project/pipeline-state.json",
  "project/pipeline.yaml",
  "project/pipeline.json",
  "project/guard-config.json",
  "project/guard-audit.jsonl",
  "project/guard-override.log.jsonl",
  "project/architecture-decisions.compiled.json",
  "project/push-threat-model.md",
  "project/critical-human-proof.json",
  "project/security-triage-receipts.json",
  "project/resume-hint.json",
  "project/.resume-hint-input.json",
  "project/aggregate-design-model-policy-reference.json",
  "project/model-role-approved-policy.v1.json",
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
  "telemetry/costs.md",
  ".codex/config.toml",
  ".codex/agents/implementor.toml",
  ".codex/agents/critic.toml",
  ".codex/agents/critic-high-risk.toml",
  ".codex/agents/browser-verifier.toml",
  ".codex/agents/consult-advisor.toml",
]);

const gitRunner = (rootDir, runGit) => runGit ?? ((args) => spawnSync("git", ["-C", rootDir, ...args], { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"] }));
const okStdout = (result) => (result?.status === 0 ? String(result.stdout ?? "") : null);

/** True when `path` is an authored product path that must lie inside a Critic review range. */
export function isCriticRangeProductPath(path, featureId) {
  if (typeof path !== "string" || path === "") return false;
  const normalized = path.replace(/\\/gu, "/").replace(/^\.\//u, "");
  if (!isCorrectionPath(normalized, featureId)) return false;
  if (CRITIC_RANGE_SETUP_EXACT_PATHS.has(normalized)) return false;
  if (CRITIC_RANGE_SETUP_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return false;
  return true;
}

/** Oldest valid OID among `commits` by `git merge-base --is-ancestor` (null if empty). */
export function earliestCommitByAncestry(commits, gitRead) {
  const unique = [];
  const seen = new Set();
  for (const entry of Array.isArray(commits) ? commits : []) {
    const oid = typeof entry === "string" ? entry.trim() : "";
    if (OID.test(oid) && !seen.has(oid)) { seen.add(oid); unique.push(oid); }
  }
  if (unique.length === 0) return null;
  if (unique.length === 1 || typeof gitRead !== "function") return unique[0];
  let earliest = unique[0];
  for (let index = 1; index < unique.length; index += 1) {
    const candidate = unique[index];
    const res = gitRead(["merge-base", "--is-ancestor", candidate, earliest]);
    const isOlder = res === true || (res !== null && typeof res === "object" ? res.status === 0 : typeof res === "string");
    if (isOlder) earliest = candidate;
  }
  return earliest;
}

/** Pre-base commits (oldest first) touching authored product paths outside `coveredCommits`. */
export function findPreBaseUncoveredProductCommits({ rootDir, featureId, lowerBound, genesisBase, coveredCommits = new Set(), runGit = null } = {}) {
  if (!FEATURE.test(featureId ?? "") || !OID.test(genesisBase ?? "")) return [];
  if (lowerBound !== null && lowerBound !== undefined && !OID.test(lowerBound)) return [];
  if (lowerBound === genesisBase) return [];
  const git = gitRunner(rootDir, runGit);
  const rangeSpec = lowerBound == null ? genesisBase : `${lowerBound}..${genesisBase}`;
  const listing = okStdout(git(["-c", "core.quotepath=off", "log", "--first-parent", "--reverse", "-m", "--no-renames", "--name-only", "--format=%x00%H", rangeSpec]));
  if (listing === null) return [];
  const covered = coveredCommits instanceof Set ? coveredCommits : new Set(Array.isArray(coveredCommits) ? coveredCommits : []);
  const found = [];
  for (const { commit, paths } of parseCommitPaths(listing)) {
    if (covered.has(commit)) continue;
    const productPaths = paths.filter((p) => isCriticRangeProductPath(p, featureId));
    if (productPaths.length > 0) found.push({ commit, paths: productPaths });
  }
  return found;
}

/** Derives Round 1 Critic base after pre-implementation setup commits from lifecycle.json introduction. */
export function deriveFeatureRoundOneBase({ rootDir, featureId, candidate = "HEAD", runGit = null } = {}) {
  if (!FEATURE.test(featureId ?? "") || typeof candidate !== "string" || candidate === "") return null;
  const git = gitRunner(rootDir, runGit);
  const resolvedCandidate = okStdout(git(["rev-parse", "--verify", `${candidate}^{commit}`]))?.trim() ?? "";
  if (!OID.test(resolvedCandidate)) return null;
  const added = okStdout(git(["log", "--diff-filter=A", "--format=%H", resolvedCandidate, "--", `specs/${featureId}/lifecycle.json`]));
  const introducing = added === null ? null : (added.split(/\r?\n/u).map((l) => l.trim()).filter((l) => OID.test(l)).at(-1) ?? null);
  if (introducing === null || introducing === resolvedCandidate) return null;
  const log = okStdout(git(["log", "--first-parent", "--reverse", "--format=%x00%H%x01%(trailers:key=Dispatch,valueonly)", `${introducing}..${resolvedCandidate}`]));
  if (log === null) return null;
  let base = introducing;
  for (const chunk of log.split("\0")) {
    const [rawCommit, ...trailerParts] = chunk.split("\x01");
    const commit = (rawCommit ?? "").trim();
    if (!OID.test(commit)) continue;
    if (commit === resolvedCandidate) break;
    const trailers = trailerParts.join("\x01");
    if (trailers.split(/\r?\n/u).some((line) => /^\S+ \(goldfish\)$/u.test(line.trim()))) break;
    const diffOut = okStdout(git(["diff-tree", "--no-commit-id", "--name-only", "-r", "-m", "--first-parent", "--no-renames", commit]));
    if (diffOut === null) break;
    const paths = diffOut.split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
    if (!paths.every((p) => !isCriticRangeProductPath(p, featureId))) break;
    base = commit;
  }
  return base;
}
