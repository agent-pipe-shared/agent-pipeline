#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * osv-scanner.mjs -- security-scan adapter for osv-scanner (dependency vulnerability
 * scanning).
 *
 * NEW FILE. Same dependency-free adapter interface as ./gitleaks.mjs (read that file's
 * header first for the shared resolveBinary()/config.binaryPath/env-param rationale --
 * identical pattern here, not re-explained).
 *
 * INVOCATION: `osv-scanner --version` then `osv-scanner scan source --format json -r <root>`.
 * Only OSV-Scanner major version 2 is compatible with the v2 scan syntax.
 * osv-scanner prints its JSON report to STDOUT (unlike gitleaks, no report-path file).
 * Exit-code contract (load-bearing): 0 (clean) and 1 (findings present)
 * are BOTH valid completed runs -- osv-scanner uses exit 1 as its normal "vulnerabilities
 * found" signal, this must never be conflated with ERROR. Any other exit code is treated as
 * a genuine crash -> ERROR, regardless of whether stdout happens to parse as JSON --
 * EXCEPT ONE honest special case: exit 128 with stdout/stderr containing "No package
 * sources found" means the project
 * has no package manifests/lockfiles at all -- nothing to scan, not a crash -- and is
 * reported as SKIPPED (with an honest reason) instead of ERROR. Any OTHER exit 128 (or any
 * other unexpected exit code) stays ERROR unchanged (fail-closed).
 *
 * OUTPUT CONTRACT (fail-closed): after the major-v2 probe, this adapter accepts only a
 * JSON object shaped as `{ results: [ { source: { path }, packages: [ { package: { name,
 * version }, vulnerabilities: [...], groups: [...] } ] } ] }`. Every named container and
 * every vulnerability ID is validated before extraction; additional fields remain allowed
 * because they are not part of the adapter boundary. Empty `results` and empty package,
 * vulnerability, or group arrays are valid. Any missing or wrongly typed required member is
 * an ERROR, never a clean result or a partial finding set.
 *
 * SEVERITY MAPPING (per vulnerability, `mapOsvSeverity()`):
 *   1. `vuln.database_specific.severity` (string, e.g. "CRITICAL"/"HIGH"/"MEDIUM"/"LOW",
 *      some ecosystems use "MODERATE") if present and recognized -- lower-cased, "moderate"
 *      normalized to "medium".
 *   2. else the first `vuln.severity[].score` that parses as a plain number (some entries
 *      carry a numeric CVSS base score rather than a vector string) -- >=9 critical, >=7
 *      high, >=4 medium, else low.
 *   3. else "high" (intentional fallback -- a CVSS vector string without a directly
 *      parseable numeric score is not decoded here, it falls through to this default).
 *
 * CAPABILITY_CONTRACT_V2 (CYB-2D, additive): a frozen, machine-readable transcription of the
 * behavior documented above, exported for CYB-2E's later aggregator work to read a uniform
 * capability contract across all four scanner adapters without re-deriving it from prose
 * comments. Purely additive data -- does not change any existing behavior in this file.
 */
import { existsSync, realpathSync } from "node:fs";
import { delimiter as PATH_DELIM, join as pathJoin } from "node:path";
import { spawnSync as nodeSpawnSync } from "node:child_process";

export const name = "osv-scanner";

const ENV_VAR = "PIPELINE_OSV_SCANNER_PATH";
const BIN_NAME = "osv-scanner";
const WIN_EXTS = [".exe", ".cmd", ".bat"];
const SEVERITY_ENUM = new Set(["critical", "high", "medium", "low", "info"]);

function resolveBinary(env) {
  const override = env?.[ENV_VAR];
  if (override) {
    return existsSync(override)
      ? { installed: true, path: override }
      : { installed: false, reason: `${ENV_VAR} set but path not found: ${override}` };
  }
  const pathVar = env?.PATH || env?.Path || "";
  const dirs = String(pathVar).split(PATH_DELIM).filter(Boolean);
  const candidates = process.platform === "win32" ? [BIN_NAME, ...WIN_EXTS.map((e) => BIN_NAME + e)] : [BIN_NAME];
  for (const dir of dirs) {
    for (const candidate of candidates) {
      const full = pathJoin(dir, candidate);
      if (existsSync(full)) return { installed: true, path: full };
    }
  }
  return { installed: false, reason: `${BIN_NAME} not found on PATH (set ${ENV_VAR} to override)` };
}

export function isInstalled(env = process.env) {
  return resolveBinary(env);
}

function spawnFailure(error) {
  if (error?.code === "EPERM" || error?.code === "EACCES") {
    return {
      status: "ERROR",
      classification: "execution_environment",
      findings: [],
      raw: null,
      reason: `osv-scanner could not start (${error.code}): execution environment blocks Node child processes; this is not a missing scanner or finding`,
    };
  }
  return {
    status: "ERROR",
    classification: "scanner_error",
    findings: [],
    raw: null,
    reason: `spawn error: ${error?.message ?? "unknown error"}`,
  };
}

function extractVersion(stdout) {
  const match = String(stdout ?? "").match(/(?:^|[^0-9])v?(\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?)(?:$|[^0-9])/u);
  return match ? match[1] : null;
}

function checkV2({ binaryPath, rootDir, spawnFn, timeoutMs }) {
  let result;
  try {
    result = spawnFn(binaryPath, ["--version"], { cwd: rootDir, encoding: "utf8", timeout: timeoutMs, shell: false });
  } catch (error) {
    return { error: spawnFailure(error) };
  }
  if (result.error?.code === "ETIMEDOUT") {
    return {
      error: {
        status: "ERROR",
        classification: "scanner_error",
        findings: [],
        raw: null,
        reason: `osv-scanner version probe timed out after ${timeoutMs}ms`,
      },
    };
  }
  if (result.error) return { error: spawnFailure(result.error) };
  if (result.status !== 0) {
    return {
      error: {
        status: "ERROR",
        classification: "scanner_error",
        findings: [],
        raw: result.stdout ?? null,
        reason: `osv-scanner version probe exited ${result.status ?? "unknown"}: ${(result.stderr || "").trim().slice(0, 500)}`,
      },
    };
  }
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const version = extractVersion(output);
  const major = version ? Number(version.split(".")[0]) : null;
  if (major !== 2) {
    return {
      error: {
        status: "ERROR",
        classification: "incompatible_major",
        findings: [],
        raw: output,
        reason: `osv-scanner major version ${major ?? "unknown"} is incompatible; install OSV-Scanner v2`,
      },
    };
  }
  return { ok: true, version };
}

function mapOsvSeverity(vuln) {
  const dbSev = vuln?.database_specific?.severity;
  if (typeof dbSev === "string") {
    const norm = dbSev.toLowerCase() === "moderate" ? "medium" : dbSev.toLowerCase();
    if (SEVERITY_ENUM.has(norm)) return norm;
  }
  const sevArr = Array.isArray(vuln?.severity) ? vuln.severity : [];
  for (const s of sevArr) {
    const score = Number(s?.score);
    if (Number.isFinite(score)) {
      if (score >= 9) return "critical";
      if (score >= 7) return "high";
      if (score >= 4) return "medium";
      return "low";
    }
  }
  return "high"; // intentional fallback
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function validateV2Output(parsed) {
  if (!isRecord(parsed)) return "top-level JSON value must be an object";
  if (!Array.isArray(parsed.results)) return "results must be an array";

  for (let resultIndex = 0; resultIndex < parsed.results.length; resultIndex++) {
    const result = parsed.results[resultIndex];
    const resultPath = `results[${resultIndex}]`;
    if (!isRecord(result)) return `${resultPath} must be an object`;
    if (!isRecord(result.source)) return `${resultPath}.source must be an object`;
    if (!isNonEmptyString(result.source.path)) return `${resultPath}.source.path must be a non-empty string`;
    if (!Array.isArray(result.packages)) return `${resultPath}.packages must be an array`;

    for (let packageIndex = 0; packageIndex < result.packages.length; packageIndex++) {
      const packageEntry = result.packages[packageIndex];
      const packagePath = `${resultPath}.packages[${packageIndex}]`;
      if (!isRecord(packageEntry)) return `${packagePath} must be an object`;
      if (!isRecord(packageEntry.package)) return `${packagePath}.package must be an object`;
      if (!isNonEmptyString(packageEntry.package.name)) return `${packagePath}.package.name must be a non-empty string`;
      if (!isNonEmptyString(packageEntry.package.version)) return `${packagePath}.package.version must be a non-empty string`;
      if (!Array.isArray(packageEntry.vulnerabilities)) return `${packagePath}.vulnerabilities must be an array`;
      if (!Array.isArray(packageEntry.groups)) return `${packagePath}.groups must be an array`;

      for (let groupIndex = 0; groupIndex < packageEntry.groups.length; groupIndex++) {
        if (!isRecord(packageEntry.groups[groupIndex])) return `${packagePath}.groups[${groupIndex}] must be an object`;
      }
      for (let vulnerabilityIndex = 0; vulnerabilityIndex < packageEntry.vulnerabilities.length; vulnerabilityIndex++) {
        const vulnerability = packageEntry.vulnerabilities[vulnerabilityIndex];
        const vulnerabilityPath = `${packagePath}.vulnerabilities[${vulnerabilityIndex}]`;
        if (!isRecord(vulnerability)) return `${vulnerabilityPath} must be an object`;
        if (!isNonEmptyString(vulnerability.id)) return `${vulnerabilityPath}.id must be a non-empty string`;
      }
    }
  }
  return null;
}

// C72 W2-SEC (Windows field report, osv-scanner v2): osv prints the absolute path of a lockfile under the scan root, with forward slashes even on Windows.
// The finding id hashes the path, so a path that still holds the random temporary snapshot folder gave a new id on every run. The path is reported relative
// to the scan root (and to its realpath), "/"-separated, as the semgrep adapter reports it; a drive letter is compared case-insensitively for a Windows-shaped root.
const squash = (path) => {
  const unified = String(path).replaceAll("\\", "/");
  const lead = unified.startsWith("//") && !unified.startsWith("///") ? "//" : "";
  return lead + unified.slice(lead.length).replace(/\/{2,}/gu, "/");
};
const isWindowsShaped = (path) => /^(?:[A-Za-z]:\/|\/\/[^/])/u.test(path);

function rootRelativeSourcePath(file, rootDir) {
  const normalized = squash(file);
  const roots = [rootDir];
  try { roots.push(realpathSync(rootDir)); } catch { /* a root that cannot be resolved is matched as given */ }
  for (const root of roots.filter((candidate) => typeof candidate === "string" && candidate !== "")) {
    const base = squash(root).replace(/\/+$/u, "");
    const fold = isWindowsShaped(base) ? (text) => text.toLowerCase() : (text) => text;
    if (base !== "" && fold(normalized).startsWith(`${fold(base)}/`) && normalized.length > base.length + 1) return normalized.slice(base.length + 1);
  }
  return normalized.startsWith("/") || isWindowsShaped(normalized) ? file : normalized;
}

function extractFindings(parsed, rootDir) {
  const findings = [];
  for (const result of parsed.results) {
    for (const packageEntry of result.packages) {
      for (const vulnerability of packageEntry.vulnerabilities) {
        findings.push({
          tool: name,
          severity: mapOsvSeverity(vulnerability),
          rule: vulnerability.id,
          path: rootRelativeSourcePath(result.source.path, rootDir),
          line: null,
          msg: vulnerability.summary ?? vulnerability.details ?? vulnerability.id,
        });
      }
    }
  }
  return findings;
}

// Explicit stdout/stderr ceiling for the scan child, as in semgrep.mjs (SEM-B). Node's spawnSync
// default is 1 MiB; a consumer repository's `scan source --format json` report exceeded it, the
// child was killed with ENOBUFS and security-scan exited 2 (BLOCKING). 64 MiB is still a hard bound.
const SCAN_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

export async function run({ rootDir, config = {}, spawnFn = nodeSpawnSync, timeoutMs = 60000, env = process.env }) {
  const resolved = config.binaryPath ? { installed: true, path: config.binaryPath } : resolveBinary(env);
  if (!resolved.installed) {
    return { status: "SKIPPED", classification: "binary_missing", findings: [], raw: null, reason: resolved.reason };
  }

  const v2Check = checkV2({ binaryPath: resolved.path, rootDir, spawnFn, timeoutMs });
  if (!v2Check.ok) return v2Check.error;
  const versionField = v2Check.version ? { version: v2Check.version } : {};

  const args = ["scan", "source", "--format", "json", "-r", rootDir];

  let res;
  try {
    res = spawnFn(resolved.path, args, { cwd: rootDir, encoding: "utf8", timeout: timeoutMs, shell: false, maxBuffer: SCAN_MAX_BUFFER_BYTES });
  } catch (err) {
    return spawnFailure(err);
  }

  if (res.error && res.error.code === "ETIMEDOUT") {
    return { status: "ERROR", classification: "scanner_error", findings: [], raw: null, reason: `osv-scanner timed out after ${timeoutMs}ms` };
  }
  if (res.error) {
    return spawnFailure(res.error);
  }

  // Exit-code contract: ONLY 0 and 1 are valid completed runs.
  if (res.status !== 0 && res.status !== 1) {
    // Honest special case: exit 128 + "No package
    // sources found" is osv-scanner's honest signal that the project has no package
    // manifests/lockfiles to scan at all -- NOT a crash. A docs-/guardrails-only project
    // (like this repo itself) would otherwise wrongly block the security gate over having
    // literally nothing to scan. Any OTHER exit code (including 128 with different output)
    // stays ERROR (fail-closed unchanged).
    const combinedOutput = `${res.stdout ?? ""}${res.stderr ?? ""}`;
    if (res.status === 128 && combinedOutput.includes("No package sources found")) {
      return {
        status: "SKIPPED",
        classification: "success",
        findings: [],
        raw: res.stdout ?? null,
        ...versionField,
        reason: "no package sources in project (osv-scanner: \"No package sources found\", exit 128)",
      };
    }
    return {
      status: "ERROR",
      classification: "scanner_error",
      findings: [],
      raw: res.stdout ?? null,
      reason: `osv-scanner exited ${res.status} (only 0/1 are valid runs): ${(res.stderr || "").trim().slice(0, 500)}`,
    };
  }

  const stdout = res.stdout ?? "";
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    return {
      status: "ERROR",
      classification: "scanner_error",
      findings: [],
      raw: stdout,
      reason: `unparseable osv-scanner JSON output (exit ${res.status}): ${err.message}`,
    };
  }

  const shapeError = validateV2Output(parsed);
  if (shapeError) {
    return {
      status: "ERROR",
      classification: "scanner_error",
      findings: [],
      raw: stdout,
      reason: `unexpected osv-scanner v2 JSON shape (${shapeError}), exit ${res.status}`,
    };
  }

  let findings;
  try {
    findings = extractFindings(parsed, rootDir);
  } catch (err) {
    return { status: "ERROR", classification: "scanner_error", findings: [], raw: stdout, reason: `osv-scanner output shape not recognized: ${err.message}` };
  }

  return { status: findings.length > 0 ? "FINDINGS" : "PASS", classification: findings.length > 0 ? "findings" : "success", findings, raw: stdout, ...versionField };
}

/**
 * CAPABILITY_CONTRACT_V2 -- machine-readable capability-contract descriptor (CYB-2D). A pure,
 * static, additive transcription of behavior this file already has and already documents in
 * its header comment above -- consumed by CYB-2E's later aggregator work to read a uniform
 * capability contract across all four scanner adapters without re-deriving it from prose. Adding
 * this export changes none of `run()`/`isInstalled()`/`checkV2()`/`mapOsvSeverity()`'s existing
 * behavior.
 */
export const CAPABILITY_CONTRACT_V2 = Object.freeze({
  contractVersion: "v2",
  tool: name,
  kind: "capability",
  capabilityId: "cap.sca",
  controlRef: null,
  supportedEcosystems: null,
  supportedEcosystemsNote:
    "auto-detected by the underlying osv-scanner binary from lockfiles/manifests found under rootDir; this adapter does not itself enumerate or restrict ecosystems",
  toolVersionConstraint:
    "osv-scanner major version 2 required (v1 syntax incompatible); enforced by checkV2()'s --version probe before scanning",
  networkBehavior: "unknown",
  networkBehaviorNote:
    "this adapter does not control osv-scanner's own network access for vulnerability-database lookups; whether the invoked osv-scanner binary queries a remote OSV database or uses a local/offline cache is a property of the binary's own configuration, not something this adapter file declares or restricts",
  requiredInputs: ["rootDir"],
  severityNormalization: Object.freeze({
    tiers: Object.freeze([
      Object.freeze({
        order: 1,
        source: "vuln.database_specific.severity",
        rule: "native severity string (e.g. CRITICAL/HIGH/MEDIUM/LOW, some ecosystems use MODERATE), lower-cased; 'moderate' normalized to 'medium'; used only if the result is a recognized severity value",
      }),
      Object.freeze({
        order: 2,
        source: "vuln.severity[].score",
        rule: "first entry that parses as a plain finite number (a numeric CVSS base score), bucketed: >=9 critical, >=7 high, >=4 medium, else low",
      }),
      Object.freeze({
        order: 3,
        source: "fallback",
        value: "high",
        rule: "intentional fixed fallback when neither a recognized native severity string nor a parseable numeric score is available (e.g. only a CVSS vector string is present, which is not decoded here)",
      }),
    ]),
  }),
  confidenceNormalization: null,
  coverageLimitations: Object.freeze([
    "SKIPPED (not scanned), not ERROR, when no package manifests/lockfiles exist at all under rootDir -- osv-scanner exits 128 with stdout/stderr containing \"No package sources found\", the one honest special-cased branch in run()'s exit-code handling.",
    "This adapter hands the entire rootDir to osv-scanner's own ecosystem auto-detection via `osv-scanner scan source --format json -r <rootDir>` -- it does not itself enumerate, filter, or restrict which ecosystems/lockfile types get scanned.",
    "Only the top-level v2 JSON shape (`results[].source.path`, `results[].packages[].package.{name,version}`, `.vulnerabilities[].id`, `.groups[]`) is validated before extraction; any other fields present in the real osv-scanner output are ignored, not validated, and never surfaced as findings.",
  ]),
  exitCodeMapping: Object.freeze({
    "0": "clean -- valid completed run, no findings",
    "1": "findings present -- valid completed run, NEVER conflated with ERROR (osv-scanner's normal vulnerabilities-found signal)",
    "128": "SKIPPED only when stdout/stderr contains \"No package sources found\" (no package manifests/lockfiles under rootDir); any OTHER exit 128 stays ERROR (fail-closed)",
    other: "ERROR (scanner_error) -- fail-closed for any exit code not covered above (including a non-matching 128)",
  }),
  timeoutContract: Object.freeze({
    defaultMs: 60000,
    cancellable: true,
    mechanism: "node:child_process spawnSync timeout option (ETIMEDOUT), enforced on both the checkV2() version probe and the main scan spawn in run()",
  }),
  evidenceFields: Object.freeze(["tool", "severity", "rule", "path", "line", "msg"]),
});
