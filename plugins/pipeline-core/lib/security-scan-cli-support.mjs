// SPDX-License-Identifier: SUL-1.0
// Guard module "security-scan-cli-support" (layer 0), split out of security-scan.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { formatRuleSetLine } from "./security-close-status.mjs";
import { resolveSecurityRemoteIdentity } from "./security-remote-identity.mjs";
import { existingInAddedFiles, existingSemgrepFindings, resolveSemgrepBaseline, SEMGREP_BASELINE_SCHEMA, unmatchedNewFindings } from "./semgrep-baseline.mjs";
import * as gitleaksAdapter from "../scripts/security-adapters/gitleaks.mjs";
import * as osvScannerAdapter from "../scripts/security-adapters/osv-scanner.mjs";
import * as semgrepAdapter from "../scripts/security-adapters/semgrep.mjs";
import * as licenseCheckAdapter from "../scripts/security-adapters/license-check.mjs";
import * as trivyAdapter from "../scripts/security-adapters/trivy.mjs";
import { existingTrivyFindings, resolveTrivyBaselineCommit, TRIVY_BASELINE_SCHEMA } from "./trivy-baseline.mjs";
import { FINDING_SEVERITIES } from "./security-evidence-evaluator.mjs";
import { buildCapabilityPlan } from "./security-capability-plan-builder.mjs";
import { resolveApplicableControls } from "./security-policy-resolver.mjs";

export const DEFAULT_TIMEOUT_MS = 300000; // PO 2026-10-21: a full candidate-tree gitleaks scan exceeded 60 s under Verify

const PREFLIGHT_TIMEOUT_MS = 5000;

const DEFAULT_BLOCK_ON = ["critical", "high"];

const DEFAULT_GOVERNANCE_POLICIES_PATH = "governance/examples/policies";

// NVA-SECGATE-1: no local DEFAULT_GATE_MODE / resolveGateMode anymore -- both now live as
// the single shared `resolveSecurityGateMode()` in ../lib/security-completeness-gate.mjs
// (imported above) so this file and security-completeness-gate.mjs can never independently
// resolve an absent `gates.security` key to two different modes again.

// Fixed run order; every key here must match the manifest's security.scanners.<key> key.
export const SCANNER_DEFS = [
  { key: "gitleaks", adapter: gitleaksAdapter },
  { key: "osv-scanner", adapter: osvScannerAdapter },
  { key: "semgrep", adapter: semgrepAdapter },
  { key: "license-check", adapter: licenseCheckAdapter },
  // C29e (ADR-0103): last, so the order of the four earlier entries is unchanged. It needs its binary only when the candidate holds an
  // infrastructure or container file; otherwise its entry is "not applicable" without a spawn.
  { key: "trivy", adapter: trivyAdapter },
];

const DEFAULT_ENABLED = Object.freeze({
  gitleaks: true,
  "osv-scanner": true,
  semgrep: true,
  "license-check": true,
  trivy: true,
});

// ---------------------------------------------------------------------------------------------
// Config derivation from the (possibly null) manifest object.
// ---------------------------------------------------------------------------------------------

export function isScannerEnabled(manifest, key) {
  const configured = manifest?.security?.scanners?.[key]?.enabled;
  return configured ?? DEFAULT_ENABLED[key];
}

export function resolveBlockOn(manifest) {
  const configured = manifest?.security?.thresholds?.block_on;
  return Array.isArray(configured) ? configured : DEFAULT_BLOCK_ON;
}

export function resolveGovernancePoliciesPath(manifest) {
  const configured = manifest?.governance?.policies_path;
  return typeof configured === "string" ? configured : DEFAULT_GOVERNANCE_POLICIES_PATH;
}

/**
 * Resolves `relPath` against `baseDir` and confirms the result stays within `baseDir` itself or a
 * descendant of it (N3, Critic follow-up finding, CYB-2I-1R3): a manifest-supplied relative path
 * (e.g. `security.scanners.semgrep.rules_dir`, sourced from the CANDIDATE's own, potentially
 * untrusted manifest -- the same untrusted-manifest config surface N1/CYB-2I-1R2 already
 * established for this codebase) must never be allowed to escape the scan root via a
 * `../../etc`-style traversal value. Pure string/path resolution only -- no filesystem access, no
 * `realpath`/symlink following needed: `baseDir` is already a fixed absolute root this process
 * controls at this point in the call chain, and `relPath` is a pre-execution manifest string, not
 * something a symlink swap could retarget after the fact. Comparison is case-folded on win32
 * (NTFS/exFAT path comparison is case-insensitive there; POSIX stays case-sensitive) and anchored
 * on `path.sep` so a sibling directory sharing a name prefix (e.g. a real `<rootDir>-evil`
 * directory) is never mistaken for a descendant of `rootDir`. Returns the resolved absolute path
 * when contained, or `null` on an escape.
 */
export function resolveContainedPath(baseDir, relPath) {
  const baseResolved = resolve(baseDir);
  const candidateResolved = resolve(baseDir, relPath);
  const baseKey = process.platform === "win32" ? baseResolved.toLowerCase() : baseResolved;
  const candidateKey = process.platform === "win32" ? candidateResolved.toLowerCase() : candidateResolved;
  const withinBase = candidateKey === baseKey || candidateKey.startsWith(baseKey + sep);
  return withinBase ? candidateResolved : null;
}

// ---------------------------------------------------------------------------------------------
// Candidate 22 (CGR-10): which rules or rule set each scanner REALLY ran. Written onto the scanner entry (`ruleSet`) for a scanner that was invoked,
// from the very config the adapter was handed (never re-derived): where it came from, a digest of the bytes, the rule ids when a rule file lists them.
// Plugin-shipped files are named `plugin:<path inside the plugin>` so no machine-specific path is recorded.
// ---------------------------------------------------------------------------------------------
export const RULE_ID_LINE = /^\s*-\s+id:\s*["']?([^\s"']+)/gmu;

const RULE_FILE = /\.ya?ml$/iu;

const MAX_RULE_FILES = 200;

export const MAX_RULE_IDS = 50;

export function listRuleFiles(path) {
  const files = [];
  const visit = (current, depth) => {
    if (files.length >= MAX_RULE_FILES) return;
    let info;
    try { info = statSync(current); } catch { return; }
    if (info.isFile()) { if (RULE_FILE.test(current)) files.push(current); return; }
    if (!info.isDirectory() || depth > 5) return;
    let names;
    try { names = readdirSync(current).sort(); } catch { return; }
    for (const name of names) visit(join(current, name), depth + 1);
  };
  visit(path, 0);
  return files;
}

/** One printed line per scanner: the rules or rule set that really ran, or that none did. */
export function formatRuleSetLines(scanners) {
  return (Array.isArray(scanners) ? scanners : []).map((entry) => formatRuleSetLine(entry));
}

/** What the v2 plan source means, in one sentence (candidate 22, CGR-10): `catalog-unavailable` is the normal state of a project that is not the Pipeline's own repository. */
export function describePlanSource(source) {
  const reporting = "this verdict is reporting only and does not affect the exit code";
  if (source === "catalog-unavailable") {
    return `by design for a project without the Pipeline's own control catalog (governance/security-controls/catalog.json is read from the scanned project and exists only in the Pipeline repository): the required-capability plan is empty, so the v2 verdict names no required capability; ${reporting}`;
  }
  if (source === "repo-catalog") return `the plan was sourced from this project's control catalog; ${reporting}`;
  return `the control catalog could not be used (${source}); the required-capability plan is empty; ${reporting}`;
}

/** Best-effort `project` name from the coherent authority layer, else dir basename. */
export function resolveProjectName(rootDir, authority) {
  try {
    if (authority.status !== "ready") return basename(rootDir);
    const raw = readFileSync(join(rootDir, authority.calibration), "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed?.project === "string" && parsed.project.trim() !== "") return parsed.project;
  } catch {
    // absent/malformed calibration file -- fall through to the basename default
  }
  return basename(rootDir);
}

export function resolveCommit(rootDir) {
  try {
    const res = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", cwd: rootDir });
    if (res.status === 0) return res.stdout.trim();
  } catch {
    // git missing from PATH: evidence still written, commit stays "unknown"
  }
  return "unknown";
}

/**
 * Keep latest security evidence at the repository's canonical working-tree root.
 * A linked worktree has its own checkout but shares the primary worktree's git
 * common directory; Verify already uses that location for its latest evidence.
 * Ordinary checkouts and non-git directories retain their local root.
 */
export function resolveEvidenceRoot(rootDir, { spawnFn = spawnSync } = {}) {
  const fallback = resolve(rootDir);
  try {
    const result = spawnFn("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8", cwd: fallback });
    const commonDir = String(result?.stdout ?? "").trim();
    if (result?.status !== 0 || commonDir.length === 0) return fallback;
    const resolvedCommonDir = resolve(fallback, commonDir);
    return basename(resolvedCommonDir) === ".git" ? dirname(resolvedCommonDir) : fallback;
  } catch {
    return fallback;
  }
}

const GIT_TEXT_MAX_BUFFER = 256 * 1024 * 1024;

function gitText(rootDir, args) {
  try {
    // Node's 1 MiB default would silently drop a large tracked-input inventory (`ls-tree -r`) and
    // turn a healthy repository into `git-identity-unavailable`.
    const result = spawnSync("git", args, { encoding: "buffer", cwd: rootDir, maxBuffer: GIT_TEXT_MAX_BUFFER });
    return result.status === 0 ? result.stdout : null;
  } catch { return null; }
}

function gitResult(rootDir, args) {
  try {
    return spawnSync("git", args, { encoding: "utf8", cwd: rootDir, timeout: 15000, shell: false });
  } catch (error) {
    return { status: null, stdout: "", stderr: "", error };
  }
}

function candidateUnavailable(reason) {
  return {
    status: "unavailable", commit: null, tree: null, inputSha256: null,
    repositorySha256: null, inventory: null, reason,
  };
}

function normalizedPathKey(path) {
  return path.normalize("NFKC").toLocaleLowerCase("en-US");
}

function inspectInventory(bytes) {
  const entries = bytes.toString("utf8").split("\0").filter(Boolean);
  const seen = new Set();
  for (const entry of entries) {
    const match = /^(\d+) (?:blob|commit) [0-9a-f]{40,64}\t(.+)$/u.exec(entry);
    if (!match) return { ok: false, reason: "inventory-malformed" };
    const [, mode, path] = match;
    if (mode === "120000") return { ok: false, reason: "symlink-input-unsupported" };
    if (mode === "160000") return { ok: false, reason: "submodule-input-unsupported" };
    const key = normalizedPathKey(path);
    if (seen.has(key)) return { ok: false, reason: "path-alias-ambiguous" };
    seen.add(key);
  }
  return { ok: true, entries: entries.length };
}

/**
 * Bind a scan to the exact Git tree and tracked-input inventory visible before
 * and after scanner execution. A missing or dirty Git materialization is typed
 * uncertainty, never a clean security subject.
 */
export function observeCandidate(rootDir, remoteName = null) {
  const commit = gitText(rootDir, ["rev-parse", "HEAD"]);
  const tree = gitText(rootDir, ["rev-parse", "HEAD^{tree}"]);
  const status = gitText(rootDir, ["status", "--porcelain=v1", "--untracked-files=all"]);
  const inventory = gitText(rootDir, ["ls-tree", "-r", "-z", "--full-tree", "HEAD"]);
  if (!commit || !tree || !status || !inventory) return candidateUnavailable("git-identity-unavailable");
  const inspected = inspectInventory(inventory);
  if (!inspected.ok) return {
    status: "unsupported", commit: commit.toString("utf8").trim(), tree: tree.toString("utf8").trim(),
    inputSha256: createHash("sha256").update(inventory).digest("hex"), repositorySha256: null,
    destination: "remote", inventory: null, reason: inspected.reason,
  };
  const clean = status.length === 0;
  // Typed local-only subject: only when NO remote name was given and the repository has zero remotes.
  // Every other remote refusal stays unsupported; the push gate refuses local-only evidence.
  const localOnly = remoteName === null && hasZeroRemotes(rootDir);
  const remote = localOnly ? { ok: true, repositorySha256: null } : resolveSecurityRemoteIdentity(rootDir, remoteName);
  if (!remote.ok) return {
    status: "unsupported", commit: commit.toString("utf8").trim(), tree: tree.toString("utf8").trim(),
    inputSha256: createHash("sha256").update(inventory).digest("hex"), repositorySha256: null,
    destination: "remote",
    inventory: { entries: inspected.entries, symlinkPolicy: "reject", submodulePolicy: "reject" },
    reason: remote.reason,
  };
  return {
    status: clean ? "clean" : "dirty",
    commit: commit.toString("utf8").trim(),
    tree: tree.toString("utf8").trim(),
    inputSha256: createHash("sha256").update(inventory).digest("hex"),
    repositorySha256: remote.repositorySha256,
    destination: localOnly ? "local-only" : "remote",
    inventory: { entries: inspected.entries, symlinkPolicy: "reject", submodulePolicy: "reject" },
    reason: clean ? null : "working-tree-not-clean",
  };
}

/** One read-only `git remote` call: true only when git succeeds and lists no remote at all. */
function hasZeroRemotes(rootDir) {
  const listed = gitResult(rootDir, ["remote"]);
  return listed.status === 0 && String(listed.stdout ?? "").split(/\r?\n/u).filter(Boolean).length === 0;
}

export function sameCandidate(left, right) {
  return left.status === "clean" && right.status === "clean"
    && left.commit === right.commit && left.tree === right.tree && left.inputSha256 === right.inputSha256
    && left.destination === right.destination
    && left.repositorySha256 === right.repositorySha256;
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function fileSha256(path) {
  try { return sha256(readFileSync(path)); } catch { return null; }
}

export function securityPolicyBinding(scanRoot, authority, manifest, blockOn, mode) {
  const policiesPath = resolveGovernancePoliciesPath(manifest);
  const semgrepRules = manifest?.security?.scanners?.semgrep?.rules_dir;
  const manifestPath = authority.status === "ready" ? authority.manifest : null;
  const licenseAllowlistPath = `${policiesPath}/license-allowlist.json`;
  const inputs = {
    authoritySource: authority.status === "ready" ? authority.source : null,
    manifestPath,
    manifestSha256: manifestPath === null ? null : fileSha256(join(scanRoot, manifestPath)),
    gitleaksIgnorePath: ".gitleaksignore",
    gitleaksIgnoreSha256: fileSha256(join(scanRoot, ".gitleaksignore")),
    declaredLicensesPath: "third-party-licenses.json",
    declaredLicensesSha256: fileSha256(join(scanRoot, "third-party-licenses.json")),
    licenseAllowlistPath,
    licenseAllowlistSha256: fileSha256(join(scanRoot, licenseAllowlistPath)),
    semgrepRulesPath: typeof semgrepRules === "string" ? semgrepRules : null,
  };
  return {
    schema: "pipeline.security-policy-binding.v1",
    configurationSha256: sha256(canonicalJson({ mode, blockOn, scanners: manifest?.security?.scanners ?? null, policiesPath })),
    inputs,
    sha256: sha256(canonicalJson(inputs)),
  };
}

/**
 * Git object identity alone is not enough: adapters must receive a filesystem
 * root whose bytes cannot be shadowed by this process's mutable worktree. The
 * detached worktree is disposable and is never used for the evidence output.
 */
export function materializeCandidate(rootDir, candidate, remoteName = null) {
  if (candidate.status !== "clean") return { ok: false, reason: candidate.reason ?? `candidate-${candidate.status}` };
  let parent;
  try { parent = mkdtempSync(join(tmpdir(), "pipeline-security-candidate-")); } catch { return { ok: false, reason: "snapshot-temp-unavailable" }; }
  const snapshotRoot = join(parent, "tree");
  const added = gitResult(rootDir, ["worktree", "add", "--detach", snapshotRoot, candidate.commit]);
  if (added.status !== 0) {
    try { rmdirSync(parent); } catch { /* bounded scratch cleanup */ }
    return { ok: false, reason: "snapshot-materialization-failed" };
  }
  const observed = observeCandidate(snapshotRoot, remoteName);
  if (!sameCandidate(candidate, observed)) {
    gitResult(rootDir, ["worktree", "remove", "--force", snapshotRoot]);
    try { rmdirSync(parent); } catch { /* bounded scratch cleanup */ }
    return { ok: false, reason: "snapshot-identity-mismatch" };
  }
  return { ok: true, rootDir: snapshotRoot, parent, method: "git-detached-worktree.v1" };
}

export function cleanupCandidateSnapshot(rootDir, snapshot) {
  if (!snapshot?.ok) return { status: "not-created" };
  const removed = gitResult(rootDir, ["worktree", "remove", "--force", snapshot.rootDir]);
  try { rmdirSync(snapshot.parent); } catch { /* retained bounded scratch is diagnostic only */ }
  return { status: removed.status === 0 ? "removed" : "retained" };
}

/**
 * C28e (PO tile 2026-11-12, D242, ADR-0093): which blocking-severity Semgrep findings existed before the feature.
 * Runs only when the full Semgrep scan has a finding at a blocking severity; the baseline comes from the candidate
 * snapshot (lib/semgrep-baseline.mjs), never from a caller. The `--baseline-commit` pass runs in a second throwaway
 * worktree of the same candidate, because Semgrep checks the base out in the tree it scans (a killed pass leaves that
 * tree on the base), and the worktree is removed afterwards whatever happened. Any failure leaves the record
 * `unavailable`, and then every blocking-severity finding blocks as before.
 */
export async function semgrepBaselineStep({ rootDir, scanRoot, candidate, remoteName, authority, semgrepRun, blockOn, timeoutMs, env, spawnFn }) {
  const blockOnSet = new Set(blockOn);
  const candidates = (semgrepRun?.findings ?? []).filter((finding) => blockOnSet.has(finding.severity));
  if (semgrepRun === null || candidates.length === 0) return { schema: SEMGREP_BASELINE_SCHEMA, status: "not-needed" };
  const resolved = resolveSemgrepBaseline({ rootDir: scanRoot, authority, runGit: (args) => gitResult(scanRoot, args) });
  if (resolved.status !== "applied") return { ...resolved };
  const second = materializeCandidate(rootDir, candidate, remoteName);
  if (!second.ok) return { ...resolved, status: "unavailable", code: "SEMGREP-BASELINE-WORKTREE", reason: `the worktree for the baseline pass could not be created (${second.reason})` };
  let result;
  let cleanup;
  try {
    // Semgrep derives a rule id from the rule file's path relative to its working directory, so a project rules_dir inside
    // the snapshot is read from the second worktree's own copy (same relative path, same ids). A pack outside both trees
    // (the plugin's default) keeps its path. The id check below still refuses any pass whose ids do not line up.
    const rulesDir = semgrepRun.config.rulesDir;
    const relativeRules = typeof rulesDir === "string" ? relative(scanRoot, rulesDir) : null;
    const ownRules = relativeRules !== null && relativeRules !== "" && !relativeRules.startsWith("..") && !relativeRules.startsWith(sep) && !/^[A-Za-z]:/u.test(relativeRules)
      ? join(second.rootDir, relativeRules)
      : rulesDir;
    const runArgs = { rootDir: second.rootDir, config: { ...semgrepRun.config, rulesDir: ownRules, baselineCommit: resolved.commit }, timeoutMs, env };
    if (spawnFn) runArgs.spawnFn = spawnFn;
    result = await semgrepRun.adapter.run(runArgs);
  } catch (error) {
    result = { status: "ERROR", reason: `adapter threw: ${error?.message ?? "unknown error"}` };
  } finally {
    cleanup = cleanupCandidateSnapshot(rootDir, second);
  }
  if (result?.status !== "PASS" && result?.status !== "FINDINGS") {
    return { ...resolved, status: "unavailable", code: "SEMGREP-BASELINE-PASS-FAILED", reason: String(result?.reason ?? "the baseline pass did not complete").slice(0, 300), worktreeCleanup: cleanup.status };
  }
  const fullPath = (path) => semgrepAdapter.scanRootRelativePath(path, scanRoot);
  const newPath = (path) => semgrepAdapter.scanRootRelativePath(path, second.rootDir);
  // Fail closed: both passes scanned the same candidate files, so every new finding must be one of the full scan's findings.
  // One without a counterpart (another rule id, an unrelatable path) means the two passes cannot be compared.
  const unmatched = unmatchedNewFindings(semgrepRun.findings, result.findings, { fullPath, newPath });
  if (unmatched > 0) {
    return { ...resolved, status: "unavailable", code: "SEMGREP-BASELINE-PASSES-DISAGREE", reason: `${unmatched} finding(s) of the baseline pass have no counterpart in the full scan`, worktreeCleanup: cleanup.status };
  }
  const existing = existingSemgrepFindings(semgrepRun.findings, result.findings, blockOn, { fullPath, newPath });
  // Fail closed: a finding in a file the feature added cannot predate it; one judged existing means the pass under-reported.
  const addedListing = gitResult(scanRoot, ["-c", "core.quotepath=off", "diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", resolved.commit, "HEAD"]);
  if (addedListing?.status !== 0) {
    return { ...resolved, status: "unavailable", code: "SEMGREP-BASELINE-DIFF-UNREADABLE", reason: "the files added since the feature start could not be listed", worktreeCleanup: cleanup.status };
  }
  const inAdded = existingInAddedFiles(existing, String(addedListing.stdout ?? "").split("\0").filter(Boolean));
  if (inAdded.length > 0) {
    return { ...resolved, status: "unavailable", code: "SEMGREP-BASELINE-PASSES-DISAGREE", reason: `${inAdded.length} finding(s) in files the feature added were not reported as new by the baseline pass`, worktreeCleanup: cleanup.status };
  }
  return { ...resolved, existing, newCount: candidates.length - existing.length, worktreeCleanup: cleanup.status };
}

/**
 * C29e T8b (ADR-0103): which blocking-severity Trivy findings existed before the feature. Runs only when the full Trivy scan has a
 * finding at a blocking severity. The base commit comes from the candidate snapshot (lib/trivy-baseline.mjs); the same adapter,
 * binary and neutral invocation scan a throwaway detached worktree of that commit, which is removed afterwards whatever happened.
 * Any failure leaves the record `unavailable`, and then every blocking-severity Trivy finding blocks.
 */
export async function trivyBaselineStep({ rootDir, scanRoot, authority, trivyRun, blockOn, timeoutMs, env, spawnFn }) {
  const blockOnSet = new Set(blockOn);
  const candidates = (trivyRun?.findings ?? []).filter((finding) => blockOnSet.has(finding.severity));
  if (trivyRun === null || candidates.length === 0) return { schema: TRIVY_BASELINE_SCHEMA, status: "not-needed" };
  const resolved = resolveTrivyBaselineCommit({ rootDir: scanRoot, authority, runGit: (args) => gitResult(scanRoot, args) });
  if (resolved.status !== "applied") return { ...resolved };
  let parent;
  try { parent = mkdtempSync(join(tmpdir(), "pipeline-trivy-base-")); } catch { return { ...resolved, status: "unavailable", code: "TRIVY-BASELINE-WORKTREE", reason: "a temporary directory for the base worktree could not be created" }; }
  const baseRoot = join(parent, "tree");
  const added = gitResult(rootDir, ["worktree", "add", "--detach", baseRoot, resolved.commit]);
  if (added?.status !== 0) {
    try { rmSync(parent, { recursive: true, force: true }); } catch { /* bounded temp cleanup */ }
    return { ...resolved, status: "unavailable", code: "TRIVY-BASELINE-WORKTREE", reason: "the worktree of the base commit could not be created" };
  }
  let result;
  let cleanup;
  try {
    const { triggers: _candidateTriggers, ...config } = trivyRun.config;
    const runArgs = { rootDir: baseRoot, config, timeoutMs, env };
    if (spawnFn) runArgs.spawnFn = spawnFn;
    result = await trivyRun.adapter.run(runArgs);
  } catch (error) {
    result = { status: "ERROR", reason: `adapter threw: ${error?.message ?? "unknown error"}` };
  } finally {
    const removed = gitResult(rootDir, ["worktree", "remove", "--force", baseRoot]);
    try { rmSync(parent, { recursive: true, force: true }); } catch { /* bounded temp cleanup */ }
    cleanup = removed?.status === 0 ? "removed" : "retained";
  }
  // A base without any trigger file had nothing of this kind: every candidate finding is new (applied, zero existing).
  const baseFindings = result?.status === "SKIPPED" && result.classification === "success" ? [] : result?.findings;
  if (!(result?.status === "PASS" || result?.status === "FINDINGS" || (result?.status === "SKIPPED" && result.classification === "success"))) {
    return { ...resolved, status: "unavailable", code: "TRIVY-BASELINE-PASS-FAILED", reason: String(result?.reason ?? "the base scan did not complete").slice(0, 300), worktreeCleanup: cleanup };
  }
  const existing = existingTrivyFindings(trivyRun.findings, baseFindings, blockOn);
  return { ...resolved, existing, newCount: candidates.length - existing.length, worktreeCleanup: cleanup };
}

function childProcessError({ tool, error, timeoutMs }) {
  if (error?.code === "EPERM" || error?.code === "EACCES") {
    return {
      status: "ERROR",
      classification: "execution_environment",
      reason: `${tool} could not start a Node child process (${error.code}). Run Codex CLI/headless verification in the approved host context; do not report this as a missing scanner or finding.`,
    };
  }
  if (error?.code === "ETIMEDOUT") {
    return {
      status: "ERROR",
      classification: "execution_environment",
      reason: `${tool} child-process preflight timed out after ${timeoutMs}ms`,
    };
  }
  return {
    status: "ERROR",
    classification: "execution_environment",
    reason: `${tool} could not start a Node child process: ${error?.message ?? "unknown error"}`,
  };
}

/**
 * Proves that this Node process can launch one fixed, non-project child process.
 * The scan never invokes project scripts: scanner binaries and arguments are fixed
 * by adapters, and this preflight always uses the absolute Node executable with
 * `shell: false`.
 */
export function runChildProcessPreflight({ rootDir, timeoutMs = DEFAULT_TIMEOUT_MS, spawnFn = spawnSync } = {}) {
  const boundedTimeoutMs = Math.min(timeoutMs, PREFLIGHT_TIMEOUT_MS);
  let result;
  try {
    result = spawnFn(process.execPath, ["-e", "process.exit(0)"], {
      cwd: rootDir,
      encoding: "utf8",
      timeout: boundedTimeoutMs,
      shell: false,
    });
  } catch (error) {
    return childProcessError({ tool: "security scan", error, timeoutMs: boundedTimeoutMs });
  }
  if (result?.error) return childProcessError({ tool: "security scan", error: result.error, timeoutMs: boundedTimeoutMs });
  if (result?.status !== 0) {
    return {
      status: "ERROR",
      classification: "execution_environment",
      reason: `security scan child-process preflight exited ${result?.status ?? "unknown"}`,
    };
  }
  return { status: "PASS", classification: "success" };
}

export function scannerEntry(adapter, result, executableSha256 = null) {
  const entry = {
    tool: adapter.name,
    adapter: "pipeline.security-adapter.v1",
    executableSha256,
    status: result.status,
    classification: result.classification ?? (result.status === "PASS" ? "success" : result.status === "FINDINGS" ? "findings" : "scanner_error"),
    findingCount: result.findings.length,
    coverage: { subject: "candidate-tree", exclusions: [] },
  };
  if (result.reason) entry.reason = result.reason;
  if (result.ignored) entry.ignored = result.ignored;
  if (result.discounted) entry.discounted = result.discounted; // C22B: findings in digest fields of generated Pipeline files, counted under their own policy id
  return entry;
}

// NVA-B-SCANNER's `deriveReportStatus` (the reader-facing label of every scanner entry, applied to all entries after the run loop below)
// lives in ../lib/security-close-status.mjs since G20-25, so the scan and the close chain share one mapping.

// =============================================================================================
// CYB-2E -- additive `pipeline.security-evidence.v2` emission (EXIT-NEUTRAL; Option B / D9).
//
// Everything in this section reads ALREADY-COMPUTED v1 scan results and NEVER influences the
// process exit code (finalized by the unchanged v1 blocking logic before any of this runs).
// The v2 policy-complete `aggregateVerdict` is recorded for REPORTING ONLY this wave; the
// exit-authority switch to it is CYB-2F. The whole build is additionally guarded at the call
// site so a v2-construction fault degrades to a diagnostic and can never move the exit code.
//
// Envelope shape is dictated entirely by the imported (never edited) validators in
// security-evidence-evaluator.mjs -- the closed v2 schema has no slot for the aggregate
// verdict or a control-lane record, so those reporting-only artifacts are written to a
// companion `security-latest.v2.verdict.json` and the envelope file itself stays a directly
// `validateSecurityEvidenceV2`-passing document.
// =============================================================================================

export function isNonEmptyStr(value) {
  return typeof value === "string" && value.trim().length > 0;
}

// CYB-1F §3 grammar: cap.<family> or cap.<family>.<technique>; the plan operates on roots.
function familyRoot(capabilityId) {
  const dot = capabilityId.indexOf(".", "cap.".length);
  return dot === -1 ? capabilityId : capabilityId.slice(0, dot);
}

const V2_RULE_PACK_REF = Object.freeze({
  gitleaks: "gitleaks:builtin-default",
  "osv-scanner": "osv-scanner:auto-detect",
  trivy: "trivy:embedded-checks",
});

/** Non-empty rule-pack/config ref per scanner (AC4 identity); semgrep's tracks its rules_dir. */
export function rulePackRefFor(key, manifest) {
  if (key === "semgrep") {
    const rel = manifest?.security?.scanners?.semgrep?.rules_dir;
    // NVA-B-SCANNER: an absent rules_dir no longer means the adapter actually ran semgrep's
    // own "auto" registry mode -- buildAdapterConfig() now supplies the plugin-shipped
    // default ruleset instead (see its own doc comment). Reflect that here too, so this v2
    // reporting-only ref never claims a network-registry mode that did not run.
    return `semgrep:${isNonEmptyStr(rel) ? rel : "plugin-default"}`;
  }
  return V2_RULE_PACK_REF[key] ?? `${key}:default`;
}

/**
 * DESIGN LATITUDE (CYB-2E field-1 note): sources the L2 capability plan from the repo control
 * catalog (governance/security-controls/catalog.json) at a baseline assurance default,
 * activating exactly the modules whose controls require a capability THIS four-scanner suite
 * can assess -- so the required set aligns with what the suite measures rather than surfacing
 * capabilities (cap.dast/cap.container/...) no scanner here provides. Evidence-only under
 * Option B: the plan never affects the exit code, so a non-empty required set showing
 * `required-capability-missing` on a binary-less machine is the honest record, not a failure.
 * Degrades to an empty plan (never throws) when the catalog is absent/malformed/unresolvable.
 */
export function sourceCapabilityPlan(rootDir, suiteCapabilityIds, applicabilityInputs = { "repo.gitHistory": true }) {
  const emptyPlan = (source) => ({ plan: { required: [], optional: [], planDigest: null }, source, resolvedPolicyDigest: null });
  let catalog;
  try {
    catalog = JSON.parse(readFileSync(join(rootDir, "governance", "security-controls", "catalog.json"), "utf8"));
  } catch {
    return emptyPlan("catalog-unavailable");
  }
  if (!catalog || !Array.isArray(catalog.controls) || !Array.isArray(catalog.moduleAttribution)) {
    return emptyPlan("catalog-malformed");
  }
  const attrById = new Map(catalog.moduleAttribution.map((a) => [a?.controlId, a]));
  const catalogEntries = [];
  for (const control of catalog.controls) {
    const attr = attrById.get(control?.id);
    if (!attr) continue; // a control lacking module attribution cannot form a CatalogEntry
    catalogEntries.push({ control, minAssuranceLevel: attr.minAssuranceLevel, module: attr.module });
  }
  const suite = new Set(suiteCapabilityIds);
  const activated = new Set();
  for (const { control, module } of catalogEntries) {
    if (module === null) continue; // universal controls resolve at baseline regardless
    const reqs = Array.isArray(control?.capabilityRequirements) ? control.capabilityRequirements : [];
    if (reqs.some((id) => suite.has(familyRoot(id)))) activated.add(module);
  }
  try {
    const resolved = resolveApplicableControls({
      assuranceLevel: "baseline",
      activatedModules: [...activated],
      applicabilityInputs,
      catalogEntries,
    });
    return { plan: buildCapabilityPlan(resolved), source: "repo-catalog", resolvedPolicyDigest: resolved.digest };
  } catch (err) {
    return emptyPlan(`catalog-resolve-error: ${err?.message ?? err}`);
  }
}

export function observedApplicabilityInputs(capabilityDefs) {
  const inputs = { "repo.gitHistory": true };
  // C29e (ADR-0103): only Trivy's own completed "no trigger file" signal says the candidate has no infrastructure files; anything
  // else (missing binary, error) leaves the input absent, so an IaC control stays `unknown` rather than not applicable.
  const iac = capabilityDefs.find(({ contract }) => contract.capabilityId === "cap.iac")?.entry;
  if (iac?.status === "SKIPPED" && iac.classification === "success" && iac.reason === trivyAdapter.TRIVY_NOT_APPLICABLE_REASON) inputs["repo.hasInfrastructureFiles"] = false;
  else if (iac?.status === "PASS" || iac?.status === "FINDINGS") inputs["repo.hasInfrastructureFiles"] = true;
  const sca = capabilityDefs.find(({ contract }) => contract.capabilityId === "cap.sca")?.entry;
  if (!sca) return inputs;

  // Only the adapter's completed, exact no-source signal may exempt SCA.
  // A missing binary, a crash, malformed output, or any unfamiliar result
  // leaves the input absent so the resolver remains fail-closed (`unknown`).
  if (sca.status === "SKIPPED" && sca.classification === "success"
    && typeof sca.reason === "string" && sca.reason.startsWith("no package sources in project")) {
    inputs["repo.hasPackageSources"] = false;
  } else if (sca.status === "PASS" || sca.status === "FINDINGS") {
    inputs["repo.hasPackageSources"] = true;
  }
  return inputs;
}

/** Coerces a v1 finding to a CLOSED, `validateFindingEnvelope`-passing v2 finding record. */
export function toV2Finding(f) {
  return {
    tool: isNonEmptyStr(f?.tool) ? f.tool : "unknown-tool",
    severity: FINDING_SEVERITIES.includes(f?.severity) ? f.severity : "info",
    rule: isNonEmptyStr(f?.rule) ? f.rule : "unknown-rule",
    path: isNonEmptyStr(f?.path) ? f.path : "unknown-path",
    line: Number.isInteger(f?.line) && f.line >= 1 ? f.line : null,
    msg: isNonEmptyStr(f?.msg) ? f.msg : "finding",
  };
}

/** Builds a CLOSED, `validateCoverageRecord`-passing coverage record (every AC6 key present). */
export function v2Coverage(entry, snapshotAt) {
  const exclusions = Array.isArray(entry?.coverage?.exclusions)
    ? entry.coverage.exclusions.filter((x) => typeof x === "string")
    : [];
  // A degraded v1 coverage (semgrep's warn-level PartialParsing, adapter-normalized root-relative
  // forward-slash files) surfaces as one `partial-parsing:<file>` string per file, de-duplicated and
  // sorted. Anything else keeps the empty list; the verdict is not changed by this note.
  const partiallyParsed = entry?.coverage?.status === "degraded" && entry.coverage.reason === "partial-parsing" && Array.isArray(entry.coverage.files)
    ? [...new Set(entry.coverage.files.filter(isNonEmptyStr).map((file) => `partial-parsing:${file}`))].sort()
    : [];
  return {
    subject: isNonEmptyStr(entry?.coverage?.subject) ? entry.coverage.subject : "candidate-tree",
    exclusions,
    ignored: [],
    unsupportedScope: partiallyParsed,
    truncation: { truncated: false, scannedFileCount: null, totalEligibleFileCount: null },
    dataAge: { ageSeconds: 0, snapshotAt: isNonEmptyStr(snapshotAt) ? snapshotAt : null },
  };
}
