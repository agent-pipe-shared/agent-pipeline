// SPDX-License-Identifier: SUL-1.0
// A local, review-bound reproduction. This is evidence for one finding, never push authority.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalizeCandidateFindingPath, resolveGitleaksConfigPath, run } from "./gitleaks.mjs";

const digest = value => createHash("sha256").update(value).digest("hex");
const hex = value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const domain = value => typeof value === "string" && value.length <= 253
  && /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/iu.test(value);
const safePath = value => typeof value === "string" && value.length > 0 && !isAbsolute(value)
  && !value.includes("\\") && value.split("/").every(part => part && part !== "." && part !== "..");

// Candidate 16b (PO decision 2026-11-01): a deliberately public value may be reviewed besides a plain domain. The shape is closed:
// a hex key of 32..64 characters that the project itself publishes as the tracked file `public/<key>.txt` whose whole content is that
// key (the IndexNow protocol). The proof is checked here, not claimed: a regular non-linked file, tracked by Git, identical content.
// Any other credential-shaped value stays refused, and the refusal text names what is accepted.
export const REVIEWED_VALUE_REFUSAL = "reviewed value is not accepted: give a plain domain, a hex key of 32 to 64 characters that is published as the tracked file public/<key>.txt containing exactly that key, or (rule generic-api-key only, for a finding in a Pipeline record under specs/<feature>/evidence/ or audit-bundles/) a public identifier such as app.results.v1 that the project's own tracked source code holds verbatim as a quoted string; a finding in product source: rename the binding or move the value out of the source, then scan again";
const PUBLIC_KEY = /^[a-f0-9]{32,64}$/u;
// Candidate 28e (Codex test run, PO decision 2026-11-13): a public application identifier (a storage key or namespace name such as
// `app.results.v1`) is admitted for the rule generic-api-key only. The shape is closed: 2 to 8 segments joined by `.`, `_` or `-`, each a
// lowercase word of 2 to 32 letters or a short version number (`v1`, `2`), at most 64 characters; a random token has no such shape. The
// proof is checked, not claimed: the value stands verbatim inside quotes in a tracked file outside the Pipeline's own records.
const IDENTIFIER_SEGMENT = /^(?:[a-z]{2,32}|v?\d{1,4})$/u;
const IDENTIFIER_RECORD_PATHS = [":(exclude)specs", ":(exclude)audit-bundles", ":(exclude)evidence", ":(exclude)project", ":(exclude).claude", ":(exclude)scratch", ":(exclude)architecture", ":(exclude)docs", ":(exclude).gitleaksignore"];
export function publicIdentifierShape(value) {
  if (typeof value !== "string" || value.length < 5 || value.length > 64 || !/^[a-z0-9._-]+$/u.test(value)) return false;
  const segments = value.split(/[._-]/u);
  return segments.length >= 2 && segments.length <= 8 && segments.every((segment) => IDENTIFIER_SEGMENT.test(segment))
    && segments.some((segment) => /^[a-z]{2,32}$/u.test(segment));
}
function publicIdentifierInTrackedSource(rootDir, value, gitFn) {
  const quoted = [`'${value}'`, `"${value}"`, `\`${value}\``].flatMap((needle) => ["-e", needle]);
  const found = gitFn("git", ["grep", "-l", "-F", ...quoted, "--", ".", ...IDENTIFIER_RECORD_PATHS], { cwd: rootDir, encoding: "utf8", shell: false });
  return found.status === 0 && typeof found.stdout === "string" && found.stdout.trim() !== "";
}
// The class is admitted only for a finding in one of the Pipeline's own records (feature evidence, an audit bundle): that is where the
// identifier was copied from the source and flagged after the source had been scanned clean. A finding in source code keeps the existing
// route (fix the code); a word-shaped passphrase hard-coded in source is never reviewable as a public identifier.
const PIPELINE_RECORD_PATH = /^(?:specs\/[a-z0-9][a-z0-9-]*\/evidence\/|audit-bundles\/)[^\0]+$/u;
export function reviewedValueClass(rootDir, value, gitFn = spawnSync, rule = null, findingPath = null) {
  if (domain(value)) return "domain";
  if (rule === "generic-api-key" && typeof rootDir === "string" && publicIdentifierShape(value)
    && typeof findingPath === "string" && PIPELINE_RECORD_PATH.test(findingPath) && !findingPath.split("/").includes("..")) {
    try { return publicIdentifierInTrackedSource(rootDir, value, gitFn) ? "public-identifier" : null; } catch { return null; }
  }
  if (typeof value !== "string" || !PUBLIC_KEY.test(value) || typeof rootDir !== "string") return null;
  try {
    const rel = `public/${value}.txt`;
    const file = join(rootDir, rel);
    const info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 4096) return null;
    if (readFileSync(file, "utf8").replace(/\r?\n$/u, "") !== value) return null;
    const tracked = gitFn("git", ["ls-files", "--error-unmatch", "--", rel], { cwd: rootDir, encoding: "utf8", shell: false });
    return tracked.status === 0 ? "public-key-file" : null;
  } catch { return null; }
}

function fileDigest(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("source must be a regular file");
  return digest(readFileSync(path));
}

function sourcePath(rootDir, path) {
  if (!safePath(path)) throw new Error("invalid finding path");
  const root = realpathSync(rootDir);
  const file = realpathSync(join(rootDir, path));
  const rel = relative(root, file);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("finding path leaves source");
  return file;
}

function fields(f) {
  return { path: f?.File ?? f?.file, rule: f?.RuleID ?? f?.rule,
    line: f?.StartLine ?? f?.line, column: f?.StartColumn ?? f?.column,
    value: f?.Secret ?? f?.secret };
}

// Candidate 16c (consumer finding): the gate used to bind the digest of the WHOLE scanner report. On a working root the report holds
// every finding of the tree (build caches, local files, fixtures) in a parallel-scan order that changes between runs, so the gate could
// never be verified a second time. The report digest now binds the ONE selected finding (path, rule, line, column, value digest), which
// the reproduction has already proven to be present exactly once; other findings of the tree no longer matter to the gate.
function selectedFindingDigest({ path, rule, line, column, value }) {
  return digest(JSON.stringify({ schema: "pipeline.gitleaks-selected-finding.v1", path, rule, line, column, valueSha256: digest(value) }));
}
function selectedFindingFromRaw(rawReport, rootDir, gate, reviewedValue) {
  try {
    const report = JSON.parse(rawReport);
    if (!Array.isArray(report)) return null;
    const matches = report.map(f => fields(normalizeCandidateFindingPath(f, rootDir)))
      .filter(f => f.path === gate.path && f.rule === gate.rule && f.line === gate.line && f.column === gate.column);
    if (matches.length !== 1 || matches[0].value !== reviewedValue) return null;
    return selectedFindingDigest({ ...gate, value: reviewedValue });
  } catch { return null; }
}

export async function reproduceReviewedFinding({ rootDir, binaryPath, path, rule, line, column,
  reviewedValue, spawnFn = spawnSync, env = process.env }) {
  if (reviewedValueClass(rootDir, reviewedValue, spawnSync, rule, path) === null) return { ok: false, reason: REVIEWED_VALUE_REFUSAL };
  if (!safePath(path) || typeof rule !== "string" || !/^[a-z0-9][a-z0-9._-]*$/iu.test(rule)
    || !Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1) {
    return { ok: false, reason: "invalid finding selector" };
  }
  try {
    const configPath = resolveGitleaksConfigPath();
    if (!configPath || typeof binaryPath !== "string") return { ok: false, reason: "scanner or config unavailable" };
    const inputSha256 = fileDigest(sourcePath(rootDir, path));
    const configSha256 = fileDigest(configPath);
    const binarySha256 = fileDigest(binaryPath);
    const adapterSha256 = fileDigest(fileURLToPath(new URL("./gitleaks.mjs", import.meta.url)));
    const gateSourceSha256 = fileDigest(fileURLToPath(import.meta.url));
    const scan = await run({ rootDir, config: { binaryPath }, spawnFn, env });
    if (scan.status === "ERROR" || scan.status === "SKIPPED" || typeof scan.raw !== "string") {
      return { ok: false, reason: `scanner unavailable: ${scan.classification ?? scan.status}` };
    }
    const report = JSON.parse(scan.raw);
    if (!Array.isArray(report)) return { ok: false, reason: "malformed scanner report" };
    const matches = report.map(f => fields(normalizeCandidateFindingPath(f, rootDir)))
      .filter(f => f.path === path && f.rule === rule && f.line === line && f.column === column);
    if (matches.length !== 1 || matches[0].value !== reviewedValue) {
      return { ok: false, reason: "finding or exact reviewed value mismatch" };
    }
    return { ok: true, gate: {
      schema: "pipeline.gitleaks-reproduction-gate.v1", historicalIdentity: "unknown",
      scanner: "gitleaks", binarySha256, adapterSha256, gateSourceSha256, configSha256, inputSha256,
      ignoreSha256: scan.ignored?.authoritySha256 ?? null,
      reportSha256: selectedFindingDigest({ path, rule, line, column, value: reviewedValue }), path, rule, line, column,
      valueSha256: digest(reviewedValue),
    } };
  } catch {
    return { ok: false, reason: "reproduction input unavailable or malformed" };
  }
}

export async function verifyReproductionGate({ gate, ...options }) {
  if (!gate || typeof gate !== "object" || Array.isArray(gate)
    || Object.keys(gate).sort().join("|") !== ["schema", "historicalIdentity", "scanner", "binarySha256", "adapterSha256", "gateSourceSha256", "configSha256", "inputSha256", "ignoreSha256", "reportSha256", "path", "rule", "line", "column", "valueSha256"].sort().join("|")
    || gate.schema !== "pipeline.gitleaks-reproduction-gate.v1" || gate.historicalIdentity !== "unknown"
    || gate.scanner !== "gitleaks" || !(gate.ignoreSha256 === null || hex(gate.ignoreSha256))
    || ![gate.binarySha256, gate.adapterSha256, gate.gateSourceSha256, gate.configSha256, gate.inputSha256, gate.reportSha256, gate.valueSha256].every(hex)) {
    return { ok: false, reason: "missing or malformed reproduction gate" };
  }
  const current = await reproduceReviewedFinding({ ...options, path: gate.path, rule: gate.rule,
    line: gate.line, column: gate.column });
  if (!current.ok) return current;
  if (JSON.stringify(current.gate) !== JSON.stringify(gate)) {
    return { ok: false, reason: "stale or forged reproduction gate" };
  }
  return { ok: true, observedReportSha256: current.gate.reportSha256 };
}

// Synchronous final-readback for the publication boundary after any awaited scanner call.
// The report digest is supplied only by that scanner call, never by the caller's gate JSON.
export function reproductionGateFactsStillMatch({ gate, rootDir, binaryPath, reviewedValue, rawReport, observedReportSha256 }) {
  try {
    const configPath = resolveGitleaksConfigPath();
    return reviewedValueClass(rootDir, reviewedValue, spawnSync, gate?.rule ?? null, gate?.path ?? null) !== null && gate?.schema === "pipeline.gitleaks-reproduction-gate.v1"
      && digest(reviewedValue) === gate.valueSha256
      && (typeof rawReport === "string" ? selectedFindingFromRaw(rawReport, rootDir, gate, reviewedValue) : observedReportSha256) === gate.reportSha256
      && fileDigest(sourcePath(rootDir, gate.path)) === gate.inputSha256
      && (existsSync(join(rootDir, ".gitleaksignore"))
        ? fileDigest(join(rootDir, ".gitleaksignore")) : null) === gate.ignoreSha256
      && fileDigest(binaryPath) === gate.binarySha256
      && fileDigest(configPath) === gate.configSha256
      && fileDigest(fileURLToPath(new URL("./gitleaks.mjs", import.meta.url))) === gate.adapterSha256
      && fileDigest(fileURLToPath(import.meta.url)) === gate.gateSourceSha256;
  } catch { return false; }
}
