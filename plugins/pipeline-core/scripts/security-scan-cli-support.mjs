// SPDX-License-Identifier: SUL-1.0
// Guard module "security-scan-cli-support" (layer 0), split out of security-scan.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { formatRuleSetLine } from "../lib/security-close-status.mjs";
import { loadManifestSafe } from "../lib/manifest.mjs";
import { resolveProjectAuthorityPaths } from "../lib/project-authority-read.mjs";
import { resolveSecurityGateMode } from "../lib/security-completeness-gate.mjs";
import { buildCapabilityPlan } from "../lib/security-capability-plan-builder.mjs";
import { resolveApplicableControls } from "../lib/security-policy-resolver.mjs";
import { assessTrustedExecutablePath, resolveTrustedSystemExecutable } from "./tool-identity.mjs";
import { resolveSecurityRemoteIdentity } from "../lib/security-remote-identity.mjs";
import { existingInAddedFiles, existingSemgrepFindings, resolveSemgrepBaseline, SEMGREP_BASELINE_SCHEMA, unmatchedNewFindings } from "../lib/semgrep-baseline.mjs";
import * as gitleaksAdapter from "./security-adapters/gitleaks.mjs";
import * as osvScannerAdapter from "./security-adapters/osv-scanner.mjs";
import * as semgrepAdapter from "./security-adapters/semgrep.mjs";
import * as licenseCheckAdapter from "./security-adapters/license-check.mjs";
import * as trivyAdapter from "./security-adapters/trivy.mjs";
import { existingTrivyFindings, resolveTrivyBaselineCommit, TRIVY_BASELINE_SCHEMA } from "../lib/trivy-baseline.mjs";

export const DEFAULT_TIMEOUT_MS = 300000; // PO 2026-10-21: a full candidate-tree gitleaks scan exceeded 60 s under Verify

const PREFLIGHT_TIMEOUT_MS = 5000;

const DEFAULT_BLOCK_ON = ["critical", "high"];

const DEFAULT_GOVERNANCE_POLICIES_PATH = "governance/examples/policies";

// NVA-B-SCANNER: plugin-shipped defaults, resolved relative to THIS file's own on-disk
// location (never rootDir -- a candidate tree must never supply its own scanner-config
// override, same principle resolveContainedPath already enforces for a manifest-declared
// rules_dir). `buildAdapterConfig()` below falls back to these ONLY when the project itself
// configures/ships nothing of its own -- see that function's doc comment for the exact
// precedence and the measured defect (2026-08-28) this closes: semgrep's own "auto" fallback
// needs registry/metrics network access and errors outright under the fixed
// `SEMGREP_SEND_METRICS=off` every adapter invocation sets, and a bare consumer project has no
// `governance/examples/policies/license-allowlist.json` at all (that path exists only in the
// Pipeline's own repository).
const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));

const DEFAULT_SEMGREP_RULES_PATH = join(PLUGIN_ROOT, "security", "semgrep", "pipeline.yml");

const DEFAULT_LICENSE_ALLOWLIST_PATH = join(PLUGIN_ROOT, "config", "security", "license-allowlist.default.json");

// C72 W2-SEC (C46): the control catalogue the plugin ships, the consumer fallback of the v2 capability plan (a project without its own
// governance/security-controls/catalog.json). A sync test pins it byte-identical to the repository catalogue.
export const DEFAULT_CONTROL_CATALOG_PATH = join(PLUGIN_ROOT, "governance", "security-controls", "catalog.json");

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
function resolveContainedPath(baseDir, relPath) {
  const baseResolved = resolve(baseDir);
  const candidateResolved = resolve(baseDir, relPath);
  const baseKey = process.platform === "win32" ? baseResolved.toLowerCase() : baseResolved;
  const candidateKey = process.platform === "win32" ? candidateResolved.toLowerCase() : candidateResolved;
  const withinBase = candidateKey === baseKey || candidateKey.startsWith(baseKey + sep);
  return withinBase ? candidateResolved : null;
}

/**
 * Builds the per-adapter `config` object for one scanner key (paths already absolute). A
 * `configViolation` field (N3) marks a manifest-derived value that failed a containment check --
 * the caller must treat this as a fail-closed adapter-level ERROR (see the runner loop below)
 * rather than passing the rejected value through, or silently falling back to the adapter's own
 * default: an out-of-root path supplied by the (potentially untrusted) candidate manifest is
 * itself suspicious and this codebase's existing convention is to surface a config/environment
 * problem loudly (mirrors the `candidate_snapshot`/`execution_environment` pre-adapter ERROR
 * entries already produced earlier in this same runner loop for other config/environment-shape
 * problems -- see `runSecurityScan`'s own header/EXIT-CODE POLICY note: "never silently treated
 * as clean") rather than quietly substituting "auto" and continuing as if nothing happened.
 */
export function buildAdapterConfig(key, { rootDir, manifest, policiesPathAbs }) {
  if (key === "semgrep") {
    const rulesDirRel = manifest?.security?.scanners?.semgrep?.rules_dir;
    if (typeof rulesDirRel !== "string") {
      // NVA-B-SCANNER: no project-configured rules_dir -- fall back to the plugin-shipped
      // default ruleset (see PLUGIN_ROOT/DEFAULT_SEMGREP_RULES_PATH doc comment above) rather
      // than leaving `rulesDir` undefined, which sends the semgrep adapter down its own
      // "auto" path (semgrep's built-in registry mode). "auto" was MEASURED to fail outright
      // under this codebase's fixed `SEMGREP_SEND_METRICS=off` scan env: "Cannot create auto
      // config when metrics are off." A project that configures nothing of its own must still
      // get a working, offline scan rather than a guaranteed ERROR.
      return { rulesDir: DEFAULT_SEMGREP_RULES_PATH, rulesDirSource: "plugin-default" };
    }
    const contained = resolveContainedPath(rootDir, rulesDirRel);
    if (contained === null) {
      return {
        rulesDir: undefined,
        configViolation: `security.scanners.semgrep.rules_dir ("${rulesDirRel}") resolves outside rootDir; refusing to pass an out-of-root path to the semgrep adapter`,
      };
    }
    return { rulesDir: contained, rulesDirSource: "project" };
  }
  if (key === "license-check") {
    // No manifest-driven override for declaredPath -- see header comment for why (schema
    // has no slot for it without risking the whole manifest collapsing to invalid/null).
    const projectAllowlistPath = join(policiesPathAbs, "license-allowlist.json");
    // NVA-B-SCANNER: prefer the project's own allowlist; fall back to the plugin-shipped
    // default (DEFAULT_LICENSE_ALLOWLIST_PATH, see doc comment above) ONLY when the project
    // ships none at all -- the same "prefer project, plugin-default as a floor" precedence
    // semgrep's rules_dir fallback just above uses, deliberately: the measured defect this
    // closes was gitleaks and semgrep each resolving their fallback config from a DIFFERENT
    // kind of path (one plugin-anchored, one project-anchored), which is what made the gate
    // impossible to satisfy consistently. A project that ships its own file always wins.
    const usesProjectAllowlist = existsSync(projectAllowlistPath);
    return {
      allowlistPath: usesProjectAllowlist ? projectAllowlistPath : DEFAULT_LICENSE_ALLOWLIST_PATH,
      allowlistPathSource: usesProjectAllowlist ? "project" : "plugin-default",
      declaredPath: join(rootDir, "third-party-licenses.json"),
    };
  }
  return {};
}

// ---------------------------------------------------------------------------------------------
// Candidate 22 (CGR-10): which rules or rule set each scanner REALLY ran. Written onto the scanner entry (`ruleSet`) for a scanner that was invoked,
// from the very config the adapter was handed (never re-derived): where it came from, a digest of the bytes, the rule ids when a rule file lists them.
// Plugin-shipped files are named `plugin:<path inside the plugin>` so no machine-specific path is recorded.
// ---------------------------------------------------------------------------------------------
const RULE_ID_LINE = /^\s*-\s+id:\s*["']?([^\s"']+)/gmu;

const RULE_FILE = /\.ya?ml$/iu;

const MAX_RULE_FILES = 200;

const MAX_RULE_IDS = 50;

function pluginRef(absPath) {
  return `plugin:${relative(PLUGIN_ROOT, absPath).split(sep).join("/")}`;
}

function listRuleFiles(path) {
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

export function describeRuleSet(key, builtConfig, scanRoot) {
  if (key === "gitleaks") {
    const path = gitleaksAdapter.resolveGitleaksConfigPath();
    const description = "extends the gitleaks built-in default ruleset (rule ids are the tool's own and are not listed here)";
    if (path === null) return { source: "none", ref: null, sha256: null, description: "no gitleaks config could be resolved" };
    const shipped = path.startsWith(PLUGIN_ROOT);
    return { source: shipped ? "plugin-default" : "pipeline-repo", ref: shipped ? pluginRef(path) : ".gitleaks.toml", sha256: fileSha256(path), description };
  }
  if (key === "semgrep") {
    const rulesDir = builtConfig.rulesDir;
    if (typeof rulesDir !== "string") return { source: "registry-auto", ref: "auto", sha256: null, description: "semgrep registry mode; no local rule file was passed" };
    const files = listRuleFiles(rulesDir);
    const ids = [];
    for (const file of files) {
      let text = "";
      try { text = readFileSync(file, "utf8"); } catch { /* an unreadable rule file lists no ids */ }
      for (const match of text.matchAll(RULE_ID_LINE)) ids.push(match[1]);
    }
    const unique = [...new Set(ids)];
    const shipped = builtConfig.rulesDirSource === "plugin-default";
    const digests = files.map((file) => `${relative(rulesDir, file).split(sep).join("/")}\0${fileSha256(file)}`);
    return {
      source: builtConfig.rulesDirSource ?? "project",
      ref: shipped ? pluginRef(rulesDir) : relative(scanRoot, rulesDir).split(sep).join("/") || ".",
      sha256: files.length === 0 ? null : (files.length === 1 ? fileSha256(files[0]) : sha256(digests.join("\n"))),
      ruleIds: unique.slice(0, MAX_RULE_IDS),
      ruleCount: unique.length,
      description: files.length === 0 ? "the configured rules path holds no rule file" : `${files.length} rule file${files.length === 1 ? "" : "s"}`,
    };
  }
  if (key === "osv-scanner") {
    return { source: "builtin", ref: "osv-scanner:auto-detect", sha256: null, description: "the osv.dev advisory database matched against the lockfiles and manifests found in the candidate tree; there is no rule file" };
  }
  if (key === "trivy") {
    return { source: "builtin", ref: "trivy:embedded-checks", sha256: null, description: "the misconfiguration checks embedded in the trivy binary (offline, no check download; a candidate trivy.yaml or .trivyignore is not read)" };
  }
  const shipped = builtConfig.allowlistPathSource === "plugin-default";
  return {
    source: builtConfig.allowlistPathSource ?? "project",
    ref: shipped ? pluginRef(builtConfig.allowlistPath) : relative(scanRoot, builtConfig.allowlistPath).split(sep).join("/"),
    sha256: fileSha256(builtConfig.allowlistPath),
    description: "the licence allowlist the declared licences are checked against",
  };
}

/** One printed line per scanner: the rules or rule set that really ran, or that none did. */
export function formatRuleSetLines(scanners) {
  return (Array.isArray(scanners) ? scanners : []).map((entry) => formatRuleSetLine(entry));
}

/**
 * What the v2 plan source means, in one sentence (candidate 22, CGR-10). C72 W2-SEC (C46): the v2 verdict is the exit authority, and a project without its own
 * governance/security-controls/catalog.json uses the catalogue the plugin ships, so `catalog-unavailable` now means the shipped catalogue itself could not be read.
 */
export function describePlanSource(source) {
  const authority = "this verdict is the exit authority";
  if (source === "plugin-default-catalog") return `the project has no control catalog of its own (governance/security-controls/catalog.json); the plan was sourced from the catalog the plugin ships; ${authority}`;
  if (source === "repo-catalog") return `the plan was sourced from this project's control catalog; ${authority}`;
  return `the control catalog could not be used (${source}); the required-capability plan is empty and the scan stops, because a plan that could not be built never reads as a green scan; ${authority}`;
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

/**
 * C66 TH (T15): the written evidence carries no absolute working directory. Every string VALUE (keys are fixed names) has each
 * given root replaced by its repository-relative form ("" before a separator, "." alone) and each home directory by "~".
 * Roots are matched longest first and only at a path boundary, so "/a/bc" is not read as "/a/b" + "c". Pure; returns a copy.
 */
export function relativizeEvidencePaths(value, { roots = [], homes = [] } = {}) {
  const usable = (list) => [...new Set(list.filter((p) => typeof p === "string" && p.length > 1 && p !== sep))].sort((a, b) => b.length - a.length);
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  // C72 W2-SEC (Windows field report): a tool prints the same Windows path with forward slashes, doubled separators or another drive-letter case, so a root is
  // matched segment by segment with [\\/]+ between the segments, and case-insensitively when it is Windows-shaped (a drive letter or a UNC share). A POSIX root stays case-sensitive.
  const windowsShaped = (path) => /^(?:[A-Za-z]:(?:[\\/]|$)|[\\/]{2}[^\\/])/u.test(path);
  const pattern = (path) => {
    const trimmed = path.replace(/[\\/]+$/u, "");
    const lead = /^[\\/]+/u.exec(trimmed)?.[0] ?? "";
    return `${lead === "" ? "" : "[\\\\/]+"}${trimmed.slice(lead.length).split(/[\\/]+/u).map(escape).join("[\\\\/]+")}`;
  };
  const rule = (path, bare) => {
    const flags = windowsShaped(path) ? "giu" : "gu";
    return [
      new RegExp(`(?<![\\w.\\-/\\\\])${pattern(path)}[\\\\/]+`, flags), `${bare === "~" ? "~/" : ""}`,
      new RegExp(`(?<![\\w.\\-/\\\\])${pattern(path)}(?![\\w.\\-])`, flags), bare,
    ];
  };
  const rules = [...usable(roots).map((p) => rule(p, ".")), ...usable(homes).map((p) => rule(p, "~"))];
  const clean = (text) => {
    let out = text;
    for (const [withSep, sepTo, bare, bareTo] of rules) out = out.replace(withSep, sepTo).replace(bare, bareTo);
    return out;
  };
  const walk = (node) => {
    if (typeof node === "string") return clean(node);
    if (Array.isArray(node)) return node.map(walk);
    if (node !== null && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
    return node;
  };
  return walk(value);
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

/** C72 W3-CL2 (security 4a): every capability the scanner suite CAN provide, whichever scanners the manifest enables, so a disabled scanner never drops its capability from the plan. */
export const suiteCapabilityIds = () => SCANNER_DEFS.map(({ adapter }) => adapter.CAPABILITY_CONTRACT_V2).filter((contract) => contract?.kind === "capability").map((contract) => contract.capabilityId);

/** Trivy's applicability decided from the project's own files (its trigger files), for a scan that did not attempt Trivy; unknown (absent) when the files cannot be listed. */
export function infrastructureInputFromFiles(rootDir) {
  try { const triggers = trivyAdapter.trivyTriggerFiles(rootDir); return triggers?.error ? {} : { "repo.hasInfrastructureFiles": trivyAdapter.triggerCount(triggers) > 0 }; } catch { return {}; }
}

/**
 * C72 W3-CL2 (B23): the required capabilities of the project's v2 plan and the ones that could not run, decided WITHOUT running a scanner (the manifest enables the scanner, its binary is installed and trusted),
 * so the close names a missing capability before its irreversible step. Active only where a blocking security gate is configured in the manifest; anything else is `{ active: false }`. Never throws.
 */
export function capabilityPlanFacts(rootDir, { env = process.env, platform = process.platform, planFn } = {}) {
  try {
    const authority = resolveProjectAuthorityPaths({ rootDir });
    if (new Set(["mixed", "invalid"]).has(authority.status)) return { active: false };
    const manifest = loadManifestSafe(rootDir, authority.status === "ready" ? { manifestRelPath: authority.manifest } : undefined);
    if (manifest === null || manifest?.gates?.security === undefined || resolveSecurityGateMode(manifest) !== "blocking") return { active: false };
    const { plan, source } = planFn(rootDir, suiteCapabilityIds(), { "repo.gitHistory": true, ...infrastructureInputFromFiles(rootDir) });
    const installed = (key, adapter) => {
      let inst = adapter.isInstalled(env);
      if (inst.installed && key !== "license-check") { const assessed = assessTrustedExecutablePath(inst.path, { platform }); inst = assessed.ok ? { installed: true } : { installed: false }; }
      if (!inst.installed && key !== "license-check" && typeof env?.HOME === "string" && env.HOME.length > 0) inst = { installed: resolveTrustedSystemExecutable(key, { platform, homeDir: env.HOME }).ok === true };
      return inst.installed === true;
    };
    const missing = [];
    for (const capabilityId of plan.required) {
      const def = SCANNER_DEFS.find(({ adapter }) => adapter.CAPABILITY_CONTRACT_V2?.capabilityId === capabilityId);
      if (def === undefined) missing.push({ capabilityId, tool: null, reason: "no scanner of the suite provides it" });
      else if (!isScannerEnabled(manifest, def.key)) missing.push({ capabilityId, tool: def.adapter.name, reason: `${def.adapter.name} is disabled in the manifest` });
      else if (!installed(def.key, def.adapter)) missing.push({ capabilityId, tool: def.adapter.name, reason: `${def.adapter.name} is not installed or its path is not trusted` });
    }
    return { active: true, source, required: plan.required, missing };
  } catch { return { active: false }; }
}

/**
 * C72 W2-SEC (C46) + C73 G10a: what the v2 verdict (the exit authority) found, one list per answer so a missing required capability is never read as a pass: passed, not applicable (nothing to scan), skipped (an
 * optional capability whose tool should have run but is unavailable: the verdict reads it "not-applicable" and names it in `skippedCapabilities`), and required-capability-missing with the capability, its tool, the
 * reason it did not run and why it is required. A skipped capability is never listed as not applicable. Pure; null without a coverage record.
 */
function coverageAnswers(verdictDoc) {
  const coverage = verdictDoc?.coverage;
  if (!coverage) return null;
  const skippedReasons = verdictDoc.skippedCapabilities !== null && typeof verdictDoc.skippedCapabilities === "object" ? verdictDoc.skippedCapabilities : {};
  const skipped = coverage.notApplicable.filter((id) => Object.hasOwn(skippedReasons, id));
  return { coverage, skippedReasons, skipped, notApplicable: coverage.notApplicable.filter((id) => !skipped.includes(id)) };
}
export function formatV2CoverageLines(verdictDoc) {
  const answers = coverageAnswers(verdictDoc);
  if (answers === null) return [];
  const { coverage, skipped, notApplicable, skippedReasons } = answers;
  const list = (items) => (items.length === 0 ? "none" : items.join(", "));
  const lines = ["v2 security coverage (the verdict below is the exit authority):",
    `  passed: ${list(coverage.passed)}`,
    `  not applicable: ${list(notApplicable)}`];
  if (skipped.length > 0) lines.push(`  skipped (tool unavailable): ${skipped.map((id) => `${id} (${skippedReasons[id] ?? "no reason recorded"})`).join(", ")}`);
  lines.push(`  required-capability-missing: ${list(coverage.requiredCapabilityMissing.map((item) => item.capabilityId))}`);
  for (const item of coverage.requiredCapabilityMissing) lines.push(`    ${item.capabilityId} (${item.tool ?? "no tool"}): ${item.reason ?? "no reason recorded"} -- ${item.why}`);
  if (coverage.other.length > 0) lines.push(`  other: ${list(coverage.other.map((item) => `${item.capabilityId}=${item.outcome}`))}`);
  return lines;
}

/** C73 G10a (C46 rest): the same four answers as ONE line, the security line a close or an acceptance card can print; null without a coverage record. */
export function formatSecurityCoverageLine(verdictDoc) {
  const answers = coverageAnswers(verdictDoc);
  if (answers === null) return null;
  const list = (items) => (items.length === 0 ? "none" : items.join(", "));
  const { coverage, skipped, notApplicable } = answers;
  return `Security coverage -- passed: ${list(coverage.passed)}; not applicable: ${list(notApplicable)}; skipped (tool unavailable): ${list(skipped)}; required but missing: ${list(coverage.requiredCapabilityMissing.map((item) => item.capabilityId))}${coverage.other.length > 0 ? `; other: ${list(coverage.other.map((item) => `${item.capabilityId}=${item.outcome}`))}` : ""}`;
}
