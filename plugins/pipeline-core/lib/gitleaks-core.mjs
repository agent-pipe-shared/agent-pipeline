// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/security-adapters/gitleaks.mjs (candidate 33, slice C33-L3PB2); the script re-exports it so that every export name keeps its home.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter as PATH_DELIM, dirname, isAbsolute, join as pathJoin, relative, sep } from "node:path";
import { spawnSync as nodeSpawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { classifyGeneratedArtefact } from "./generated-artefact-schema.mjs";

export const name = "gitleaks";

const ENV_VAR = "PIPELINE_GITLEAKS_PATH";

const BIN_NAME = "gitleaks";

const WIN_EXTS = [".exe", ".cmd", ".bat"];

const IGNORE_FILE = ".gitleaksignore";

const CONTENT_AUTHORITY_PREFIX = "content-v1:";

const MAX_IGNORE_BYTES = 256 * 1024;

// C22B: the two built-in rules measured to read a bare digest under a key-shaped name (the same pair the config's ledger allowlist names).
const DIGEST_FIELD_RULES = new Set(["generic-api-key", "sentry-access-token"]);

const DIGEST_FIELD_POLICY = "pipeline.gitleaks-generated-digest-field.v1";

const BARE_DIGEST = /^[0-9a-f]{32,64}$/u;

const MAX_GENERATED_BYTES = 4 * 1024 * 1024; // the classifier's own bound

// Fixed, repo-relative gitleaks rule config (PHX-WP-GITLEAKS-RULE-SCOPE): a per-path allowlist
// that disables ONLY `sentry-access-token`/`generic-api-key` for `backlog/transitions.ndjson`
// and `backlog/transitions-phoenix-history.ndjson`
// (see the config file's own header for the full rationale). Resolved from THIS module's own
// on-disk location (`import.meta.url`), never from `rootDir` -- `rootDir` is a detached
// candidate-tree snapshot of the commit under scan (see INVOCATION/--source note above), and the
// config must NOT be sourced from that untrusted, not-yet-approved tree (the same reasoning
// security-scan.mjs already applies to a candidate-supplied manifest path -- a candidate commit
// must never be able to smuggle its own scanner-config override). This adapter file's path is
// fixed at `plugins/pipeline-core/scripts/security-adapters/gitleaks.mjs`, FOUR directories below
// the repo root (VFX-SECURITY, 2026-08-26: corrected from three -- the original PHX-WP-GITLEAKS-
// RULE-SCOPE comment assumed this file's pre-merge Phoenix location,
// `harness/scripts/security-adapters/gitleaks.mjs`, also three directories deep but under a
// different top-level dir; the Nova/Phoenix merge relocated the file one directory deeper without
// updating this arithmetic, so it resolved to `plugins/.gitleaks.toml`, which does not exist), so
// `../../../../.gitleaks.toml` from this file's own directory is the repo root's config,
// regardless of what `rootDir` points at for any given run.
//
// SCOPE + FALLBACK (RW2-GITLEAKSCONFIG 2026-08-27, superseded by NVA-J-GITLEAKSCONFIG
// 2026-08-28): GITLEAKS_CONFIG_PATH resolution is self-application-scoped (ADR-0015) -- it only
// finds `.gitleaks.toml` when this module executes from ITS canonical position inside the
// Agent-Pipeline repo's own checkout, which is where that file actually ships today. A plugin
// distribution/marketplace install that carries only `plugins/` (no repo root, no
// `.gitleaks.toml` alongside it) does not have this file at the resolved path -- previously
// (RW2-GITLEAKSCONFIG) that meant a blocking ERROR (`config_missing`) for every such deployment,
// which is every consumer that installed the plugin rather than cloning this repo
// (backlog/items/2026-08-28-the-push-gate-is-unsatisfiable-in-any-installed-plugin-deployment.md).
// GITLEAKS_PLUGIN_DEFAULT_CONFIG_PATH below is the fix: a second candidate, resolved the same
// self-application way but three directories up (the plugin root) rather than four (the repo
// root), pointing at a config this plugin package ships itself. `resolveGitleaksConfigPath()`
// tries the repo-root path FIRST (preserves this repo's own exact behavior unchanged -- same
// file, same rules) and only falls back to the plugin-shipped default when that is absent. If
// somehow NEITHER resolves, `run()` degrades to SKIPPED (never ERROR; see
// `gitleaksConfigMissingResult()`) rather than blocking a push on a scanner that could not even
// find a ruleset to run -- the same SKIPPED-as-success shape `osv-scanner`/`license-check`
// already use for their own absent-input cases.
const GITLEAKS_CONFIG_PATH = pathJoin(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".gitleaks.toml");

// Plugin-shipped default (NVA-J-GITLEAKSCONFIG): three directories up from this module's own
// directory is the plugin root (`plugins/pipeline-core/`), mirroring the exact convention
// `security-scan.mjs`'s `DEFAULT_SEMGREP_RULES_PATH`/`DEFAULT_LICENSE_ALLOWLIST_PATH` already use
// for their own plugin-shipped defaults under `config/security/`. This file is a byte-for-byte
// mirror of the repo-root `.gitleaks.toml` (see that file's own header) -- an installed consumer
// gets the identical ruleset, including the ledger allowlist, which simply never matches
// anything there.
const GITLEAKS_PLUGIN_DEFAULT_CONFIG_PATH = pathJoin(dirname(fileURLToPath(import.meta.url)), "..", "config", "security", "gitleaks-default.toml");

/**
 * Repo-root config first (self-application scope, unchanged priority/behavior for this repo's
 * own checkout), else the plugin-shipped default (NVA-J-GITLEAKSCONFIG), else `null` when
 * neither exists anywhere. NEVER considers `rootDir` -- the candidate tree must not be able to
 * supply its own scanner-config override (see the constants' doc comments above).
 */
export function resolveGitleaksConfigPath() {
  // C21B: four directories above an INSTALLED plugin is the runner's own cache or marketplace folder, and a `.gitleaks.toml` found there replaced the shipped ruleset, so the
  // Pipeline's own artefact exemptions never applied and a consumer's close failed on its own Critic lineage. Only the Agent-Pipeline source checkout (recognised by its own Verify script) uses the repo-root file.
  if (existsSync(GITLEAKS_CONFIG_PATH) && existsSync(pathJoin(dirname(GITLEAKS_CONFIG_PATH), "harness", "scripts", "verify.mjs"))) return GITLEAKS_CONFIG_PATH;
  if (existsSync(GITLEAKS_PLUGIN_DEFAULT_CONFIG_PATH)) return GITLEAKS_PLUGIN_DEFAULT_CONFIG_PATH;
  return null;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

// C70 H (X5): the near-miss hint calls a value a plain domain only when it is one (the same shape as the reproduction gate's `domain`
// class, which lives in scripts/ and cannot be imported from lib/); any other value gets the neutral wording and the source remedy.
const PLAIN_DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/iu;
const REVIEWED_VALUE_HINT = {
  domain: "Put only the reviewed plain domain in scratch/reviewed-domain.txt",
  other: "Put only the reviewed value in scratch/reviewed-domain.txt (the file name is historical; the reproduction gate reviews a plain domain, a published public key file, or a public identifier in a Pipeline record; a finding in product source: rename the binding or move the value out of the source, then scan again)",
};

function canonicalContentFingerprint(finding) {
  const path = finding?.File ?? finding?.file;
  const rule = finding?.RuleID ?? finding?.rule;
  const line = finding?.StartLine ?? finding?.line;
  const column = finding?.StartColumn ?? finding?.column;
  const secret = finding?.Secret ?? finding?.secret;
  if (
    typeof path !== "string" || path.length === 0
    || typeof rule !== "string" || rule.length === 0
    || !Number.isSafeInteger(line) || line < 1
    || !Number.isSafeInteger(column) || column < 1
    || typeof secret !== "string" || secret.length === 0
  ) return null;
  return {
    path,
    rule,
    line,
    column,
    sha256: sha256(`pipeline.gitleaks-content-fingerprint.v1\0${path}\0${rule}\0${line}\0${column}\0${secret}`),
  };
}

export function gitleaksContentAuthorityLine(finding) {
  const fingerprint = canonicalContentFingerprint(finding);
  if (fingerprint === null) return null;
  return `${CONTENT_AUTHORITY_PREFIX}${fingerprint.sha256}:${fingerprint.path}:${fingerprint.rule}:${fingerprint.line}:${fingerprint.column}`;
}

function safeAuthorityPath(path) {
  if (isAbsolute(path) || path.includes("\\") || path.includes("\0")) return false;
  const parts = path.split("/");
  return parts.length > 0 && parts.every((part) => part.length > 0 && part !== "." && part !== "..");
}

export function parseContentAuthorityLine(line) {
  if (!line.startsWith(CONTENT_AUTHORITY_PREFIX)) return { kind: "legacy" };
  const match = /^content-v1:([a-f0-9]{64}):(.+):([a-zA-Z0-9][a-zA-Z0-9._-]*):([1-9][0-9]*):([1-9][0-9]*)$/u.exec(line);
  if (!match) return { kind: "invalid" };
  const [, digest, path, rule, lineText, columnText] = match;
  const lineNumber = Number(lineText);
  const column = Number(columnText);
  if (!safeAuthorityPath(path) || !Number.isSafeInteger(lineNumber) || !Number.isSafeInteger(column)) return { kind: "invalid" };
  return { kind: "content", digest, path, rule, line: lineNumber, column };
}

// Near-miss index (NVA-GLFP-1): keyed on path+rule+column WITHOUT the line, so a blocked
// finding whose line moved (e.g. lines inserted above it) can be told apart from a genuine new
// finding. Deliberately does not affect `entries` (the exact-match suppression set) at all --
// this is diagnostic-only and never widens what the scan silently ignores. Every recorded line of
// a location is kept (C68 D11); findNearMissLine pairs each hit with its own same-value entry.
function locationKeyLessLine(path, rule, column) {
  return `${path}\0${rule}\0${column}`;
}

function loadContentAuthority(rootDir) {
  const path = pathJoin(rootDir, IGNORE_FILE);
  if (!existsSync(path)) return {
    ok: true,
    entries: new Set(),
    linesByLocation: new Map(),
    sha256: null,
    path: IGNORE_FILE,
  };
  try {
    const info = lstatSync(path);
    const physicalRoot = realpathSync(rootDir);
    const physicalPath = realpathSync(path);
    const relativePath = relative(physicalRoot, physicalPath);
    if (
      !info.isFile() || info.isSymbolicLink()
      || relativePath === ".." || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)
    ) return { ok: false, reason: `${IGNORE_FILE} must be one physical regular in-root file` };
    const raw = readFileSync(physicalPath);
    if (raw.length > MAX_IGNORE_BYTES) return { ok: false, reason: `${IGNORE_FILE} exceeds ${MAX_IGNORE_BYTES} bytes` };
    const entries = new Set();
    const linesByLocation = new Map();
    for (const rawLine of raw.toString("utf8").split(/\r?\n/u)) {
      const line = rawLine.trim();
      if (line === "" || line.startsWith("#")) continue;
      const parsed = parseContentAuthorityLine(line);
      if (parsed.kind === "invalid") return { ok: false, reason: `${IGNORE_FILE} contains a malformed content-v1 authority` };
      if (parsed.kind !== "content") continue;
      const key = `${parsed.digest}\0${parsed.path}\0${parsed.rule}\0${parsed.line}\0${parsed.column}`;
      if (entries.has(key)) return { ok: false, reason: `${IGNORE_FILE} contains a duplicate content-v1 authority` };
      entries.add(key);
      const locKey = locationKeyLessLine(parsed.path, parsed.rule, parsed.column);
      if (!linesByLocation.has(locKey)) linesByLocation.set(locKey, []);
      linesByLocation.get(locKey).push(parsed.line);
    }
    return { ok: true, entries, linesByLocation, sha256: sha256(raw), path: IGNORE_FILE };
  } catch (error) {
    return { ok: false, reason: `${IGNORE_FILE} could not be authenticated: ${error.message}` };
  }
}

// Returns the OTHER recorded line for this finding's path+rule+column that carries THIS finding's
// value (same content digest) and that no other hit has claimed, or null when there is none (a
// genuine new finding, per DoD -- must stay silent). C68 D11: every stale line per location is
// kept, and a line is handed to one hit only (`claimedKeys` also holds the entries that already
// suppress a hit exactly), so two hits of one column or of one value each print their own selector.
function findNearMissLine(linesByLocation, fingerprint, finding, entries, claimedKeys) {
  const lines = linesByLocation.get(locationKeyLessLine(fingerprint.path, fingerprint.rule, fingerprint.column)) ?? [];
  for (const line of lines) {
    if (line === fingerprint.line) continue;
    const key = authorityKey({ ...finding, StartLine: line });
    if (key === null || !entries.has(key) || claimedKeys.has(key)) continue;
    claimedKeys.add(key);
    return line;
  }
  return null;
}

function authorityKey(finding) {
  const fingerprint = canonicalContentFingerprint(finding);
  return fingerprint === null
    ? null
    : `${fingerprint.sha256}\0${fingerprint.path}\0${fingerprint.rule}\0${fingerprint.line}\0${fingerprint.column}`;
}

// Gitleaks reports absolute filesystem paths when scanning the detached candidate snapshot.
// Content-v1 authorities deliberately bind repository-relative paths, so normalize only a
// physical regular candidate descendant before computing that authority key.  External,
// missing, linked, or otherwise ambiguous paths remain untouched and therefore cannot match
// an authority entry.
//
// Content-v1 authorities always use `/` separators (safeAuthorityPath rejects `\`), so the
// normalized path must use `/` on every platform: `relative()` returns the platform separator
// (`\` on native Windows), which is converted to `/` BEFORE the strict validator runs.  A
// relative finding path with `\` separators is normalized the same way, on win32 only -- there
// `\` is a path separator and never a legal filename character, whereas on POSIX it is a legal
// filename character and is never rewritten.  The validator itself stays strict because it also
// validates ignore-file entries.
export function normalizeCandidateFindingPath(finding, rootDir) {
  const field = typeof finding?.File === "string" ? "File" : typeof finding?.file === "string" ? "file" : null;
  if (field === null) return finding;
  if (!isAbsolute(finding[field])) {
    if (process.platform !== "win32" || !finding[field].includes("\\")) return finding;
    const separatorPath = finding[field].split("\\").join("/");
    return safeAuthorityPath(separatorPath) ? { ...finding, [field]: separatorPath } : finding;
  }
  try {
    const physicalRoot = realpathSync(rootDir);
    const physicalFile = realpathSync(finding[field]);
    const repositoryPath = relative(physicalRoot, physicalFile).split(sep).join("/");
    if (!safeAuthorityPath(repositoryPath)) return finding;
    return { ...finding, [field]: repositoryPath };
  } catch {
    return finding;
  }
}

// C22B: the text of a finding's file when it is one physical, regular, bounded file inside the candidate root; otherwise null (the finding then blocks as before).
function readCandidateFileText(rootDir, file) {
  try {
    const path = isAbsolute(file) ? file : pathJoin(rootDir, file);
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_GENERATED_BYTES) return null;
    const relativePath = relative(realpathSync(rootDir), realpathSync(path));
    if (relativePath === ".." || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

// C22B: every string held by an OBJECT property of an already valid JSON text, with the classifier's path syntax, the property name and the 1-based line of its value (a JSON
// string never holds a raw line break). Strings that are array elements are skipped, as the classifier skips them.
function stringFieldsWithLines(text) {
  const fields = [];
  let at = 0;
  let line = 1;
  const skipSpace = () => { for (; at < text.length && " \t\r\n".includes(text[at]); at++) if (text[at] === "\n") line++; };
  const readString = () => { const start = at++; while (text[at] !== "\"") at += text[at] === "\\" ? 2 : 1; return text.slice(start, ++at); };
  const readValue = (path, propertyName) => {
    skipSpace();
    if (text[at] === "\"") {
      const valueLine = line;
      const raw = readString();
      if (propertyName !== null) fields.push({ path, name: propertyName, value: JSON.parse(raw), line: valueLine });
    } else if (text[at] === "{" || text[at] === "[") {
      const isObject = text[at++] === "{";
      skipSpace();
      if (text[at] === (isObject ? "}" : "]")) { at++; return; }
      for (let index = 0; ; index++) {
        let key = null;
        if (isObject) { skipSpace(); key = JSON.parse(readString()); skipSpace(); at++; }
        readValue(isObject ? (path === "" ? key : `${path}.${key}`) : `${path}[${index}]`, key);
        skipSpace();
        if (text[at++] !== ",") return;
      }
    } else {
      while (at < text.length && !",]} \t\r\n".includes(text[at])) at++;
    }
  };
  readValue("", null);
  return fields;
}

// C22B: the digest-valued string fields (with their lines) of a file the classifier accepts as a Pipeline schema file, else null.
function generatedDigestFields(rootDir, file) {
  const text = readCandidateFileText(rootDir, file);
  if (text === null) return null;
  const artefact = classifyGeneratedArtefact(text);
  if (artefact.class !== "pipeline-generated") return null;
  const digestPaths = new Set(artefact.digestFields.map((field) => field.path));
  try {
    return stringFieldsWithLines(text.replace(/^﻿/u, "")).filter((field) => digestPaths.has(field.path) && BARE_DIGEST.test(field.value));
  } catch {
    return null;
  }
}

// C22B: true only when the finding lies in exactly one digest field of a Pipeline schema file (see the header). The field is located from the finding's own line and
// secret, and, when two fields on that line hold the same digest, from its match text; still ambiguous means it blocks.
function liesInGeneratedDigestField(finding, rootDir, cache) {
  const rule = finding?.RuleID ?? finding?.rule;
  const secret = finding?.Secret ?? finding?.secret;
  const line = finding?.StartLine ?? finding?.line;
  const file = finding?.File ?? finding?.file;
  const match = finding?.Match ?? finding?.match;
  if (!DIGEST_FIELD_RULES.has(rule) || typeof secret !== "string" || !BARE_DIGEST.test(secret)) return false;
  if (!Number.isSafeInteger(line) || (finding?.EndLine ?? finding?.endLine ?? line) !== line) return false;
  if (typeof file !== "string" || file.length === 0 || (match !== undefined && (typeof match !== "string" || !match.includes(secret)))) return false;
  if (!cache.has(file)) cache.set(file, generatedDigestFields(rootDir, file));
  const fields = cache.get(file);
  if (fields === null) return false;
  let candidates = fields.filter((field) => field.line === line && field.value === secret);
  if (candidates.length > 1 && typeof match === "string") candidates = candidates.filter((field) => match.includes(JSON.stringify(field.name)));
  return candidates.length === 1;
}

/** Env override -> plain PATH walk. Returns { installed, path? , reason? }. Never throws. */
export function resolveBinary(env) {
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

/** Installation check per the adapter contract. `env` defaults to process.env. */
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
      reason: `gitleaks could not start (${error.code}): execution environment blocks Node child processes; this is not a missing scanner or finding`,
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

/**
 * Explicit, honest SKIPPED-as-success result for the case where NEITHER the repo-root
 * `.gitleaks.toml` NOR the plugin-shipped default resolved (NVA-J-GITLEAKSCONFIG; supersedes
 * RW2-GITLEAKSCONFIG's ERROR/config_missing behavior): returned by `run()` BEFORE it ever spawns
 * gitleaks. Since the plugin package now ships its own default (GITLEAKS_PLUGIN_DEFAULT_CONFIG_PATH,
 * config/security/gitleaks-default.toml), this branch should be unreachable for any deployment
 * that actually carries `plugins/pipeline-core/` intact -- it exists as a fail-safe for a
 * corrupted/stripped install, not as the normal installed-plugin path. `classification: "success"`
 * is load-bearing exactly as it is for `osv-scanner`/`license-check`'s own absent-input SKIPPED
 * results: without it, security-scan.mjs's `scannerEntry` would default an unclassified SKIPPED
 * to `scanner_error`. SKIPPED never contributes to security-scan.mjs's `hasErrorClass` blocking
 * check (only ERROR does), so this never blocks a push -- the whole point of this fix (a
 * correctly-signed push must be able to land in every installed-plugin deployment). Exported so
 * it is directly unit-testable without needing to fabricate a real missing-file deployment inside
 * this repo's own checkout, where GITLEAKS_CONFIG_PATH always resolves successfully.
 */
export function gitleaksConfigMissingResult(primaryPath, fallbackPath) {
  return {
    status: "SKIPPED",
    classification: "success",
    findings: [],
    raw: null,
    reason: `gitleaks config not found at ${primaryPath} (self-application scope, PHX-WP-GITLEAKS-RULE-SCOPE) or at the plugin-shipped default ${fallbackPath} (NVA-J-GITLEAKSCONFIG) -- resolved relative to this adapter module's own on-disk location, never rootDir; degrading to SKIPPED rather than blocking a push on a scanner that has no ruleset to run (see CAPABILITY_CONTRACT_V2.coverageLimitations)`,
  };
}

function cleanupTmp(tmpDir) {
  try {
    rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    /* best-effort temp cleanup */
  }
}

function probeGitleaksVersion(binaryPath, timeoutMs) {
  let probeDir;
  try {
    probeDir = mkdtempSync(pathJoin(tmpdir(), "gitleaks-ver-"));
    const res = nodeSpawnSync(binaryPath, ["version"], {
      cwd: probeDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: Math.min(timeoutMs, 10000),
      shell: false,
    });
    if (res.error || res.status !== 0) return null;
    const output = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
    return output.match(/v?(\d+\.\d+\.\d+)/u)?.[1] ?? null;
  } catch {
    return null;
  } finally {
    if (probeDir) cleanupTmp(probeDir);
  }
}

/**
 * Runs gitleaks against `rootDir`. `config.binaryPath` (set by the runner) short-circuits
 * resolution; otherwise resolves via `env` (defaults to process.env). `spawnFn` defaults to
 * node:child_process's real spawnSync -- injectable so tests can point it at a fixture
 * "binary" (see security-scan.test.mjs) while production always uses the real spawnSync
 * with explicit `shell: false` (a real gitleaks binary never needs a shell).
 */
export async function run({ rootDir, config = {}, spawnFn = nodeSpawnSync, timeoutMs = 300000, env = process.env }) {
  const resolved = config.binaryPath ? { installed: true, path: config.binaryPath } : resolveBinary(env);
  if (!resolved.installed) {
    return { status: "SKIPPED", classification: "binary_missing", findings: [], raw: null, reason: resolved.reason };
  }
  const configPath = resolveGitleaksConfigPath();
  if (configPath === null) {
    return gitleaksConfigMissingResult(GITLEAKS_CONFIG_PATH, GITLEAKS_PLUGIN_DEFAULT_CONFIG_PATH);
  }
  const contentAuthority = loadContentAuthority(rootDir);
  if (!contentAuthority.ok) {
    return {
      status: "ERROR",
      classification: "ignore_authority",
      findings: [],
      raw: null,
      reason: contentAuthority.reason,
    };
  }

  let tmpDir;
  try {
    tmpDir = mkdtempSync(pathJoin(tmpdir(), "pipeline-gitleaks-"));
  } catch (err) {
    return { status: "ERROR", classification: "scanner_error", findings: [], raw: null, reason: `could not create temp report dir: ${err.message}` };
  }
  const reportPath = pathJoin(tmpDir, "report.json");

  const args = [
    "detect",
    "--source",
    rootDir,
    "--no-git", // file-content-only scan of the candidate tree; no git history/ref traversal (see header INVOCATION + CAPABILITY_CONTRACT_V2.coverageLimitations)
    "--config",
    configPath, // resolved via resolveGitleaksConfigPath() -- repo-root first, else the plugin-shipped default; never resolved from rootDir
    "--report-format",
    "json",
    "--report-path",
    reportPath,
    "--no-banner",
    "--exit-code",
    "0",
  ];

  let res;
  try {
    res = spawnFn(resolved.path, args, { cwd: rootDir, encoding: "utf8", timeout: timeoutMs, shell: false });
  } catch (err) {
    cleanupTmp(tmpDir);
    return spawnFailure(err);
  }

  if (res.error && res.error.code === "ETIMEDOUT") {
    cleanupTmp(tmpDir);
    return { status: "ERROR", classification: "scanner_error", findings: [], raw: null, reason: `gitleaks timed out after ${timeoutMs}ms` };
  }
  if (res.error) {
    cleanupTmp(tmpDir);
    return spawnFailure(res.error);
  }
  if (res.status !== 0) {
    cleanupTmp(tmpDir);
    return {
      status: "ERROR",
      classification: "scanner_error",
      findings: [],
      raw: res.stdout ?? null,
      reason: `gitleaks exited ${res.status} (expected 0 due to --exit-code 0): ${(res.stderr || "").trim().slice(0, 500)}`,
    };
  }

  let raw;
  try {
    raw = readFileSync(reportPath, "utf8");
  } catch (err) {
    cleanupTmp(tmpDir);
    return { status: "ERROR", classification: "scanner_error", findings: [], raw: null, reason: `report file not readable: ${err.message}` };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    cleanupTmp(tmpDir);
    return { status: "ERROR", classification: "scanner_error", findings: [], raw, reason: "unparseable gitleaks report JSON (GITLEAKS-REPORT-JSON-INVALID)" };
  }

  if (!Array.isArray(parsed)) {
    cleanupTmp(tmpDir);
    return {
      status: "ERROR",
      classification: "scanner_error",
      findings: [],
      raw,
      reason: "unexpected gitleaks report JSON shape (expected top-level array)",
    };
  }
  cleanupTmp(tmpDir);

  const retained = [];
  let ignoredFindingCount = 0;
  let discountedFindingCount = 0;
  const generatedFileCache = new Map();
  const claimedKeys = new Set(); // C68 D11: entries that suppress a hit exactly, then entries handed to one stale hit
  for (const rawFinding of parsed) {
    const finding = normalizeCandidateFindingPath(rawFinding, rootDir);
    const key = authorityKey(finding);
    if (key !== null && contentAuthority.entries.has(key)) { ignoredFindingCount++; claimedKeys.add(key); }
    else if (liesInGeneratedDigestField(finding, rootDir, generatedFileCache)) discountedFindingCount++; // C22B: counted below, never silent
    else retained.push(finding);
  }

  // The hits are paired with their stale entries in line order, so the pairing does not depend on the report's order.
  const nearMissLines = new Map();
  for (const f of [...retained].sort((a, b) => (a?.StartLine ?? a?.line ?? 0) - (b?.StartLine ?? b?.line ?? 0))) {
    const fingerprint = canonicalContentFingerprint(f);
    if (fingerprint !== null) nearMissLines.set(f, findNearMissLine(contentAuthority.linesByLocation, fingerprint, f, contentAuthority.entries, claimedKeys));
  }

  const findings = retained.map((f) => {
    const base = {
      tool: name,
      severity: "high", // fixed mapping -- see header (gitleaks has no native severity field)
      rule: f?.RuleID ?? f?.rule ?? "unknown-rule",
      path: f?.File ?? f?.file ?? null,
      line: typeof f?.StartLine === "number" ? f.StartLine : typeof f?.line === "number" ? f.line : null,
      msg: f?.Description ?? f?.description ?? f?.Message ?? "secret detected",
    };
    // Near-miss diagnostic (NVA-GLFP-1): a blocked finding whose path+rule+column matches a
    // .gitleaksignore entry recorded at a DIFFERENT line is very likely that same suppression
    // gone stale (something moved above it), not a genuine new secret. Never auto-repaired --
    // this only names the mismatch and points at the standalone repair command a human runs on
    // request (gitleaks-repair-ignore.mjs). A finding with no entry at this location at all gets
    // none of this and stays exactly as loud as before.
    const fingerprint = canonicalContentFingerprint(f);
    if (fingerprint !== null) {
      const nearMissLine = nearMissLines.get(f) ?? null;
      // A moved-line hint requires the same reviewed value, not just a location (findNearMissLine checks the digest).
      // The ordinary exact-match suppression predicate remains unchanged.
      if (nearMissLine !== null) {
        // Shell-safe public selectors; the reviewed value is never an argv operand.
        const quote = value => "'" + String(value).replace(/'/gu, "'\\''") + "'";
        const selectors = `--path ${quote(fingerprint.path)} --rule ${quote(fingerprint.rule)} --column ${fingerprint.column} --old-line ${nearMissLine}`;
        const reviewFiles = "--gate-file scratch/gitleaks-gate.json --reviewed-value-file scratch/reviewed-domain.txt";
        const prepareCmd = `node plugins/pipeline-core/scripts/gitleaks-repair-ignore.mjs --prepare-gate --path ${quote(fingerprint.path)} --rule ${quote(fingerprint.rule)} --line ${fingerprint.line} --column ${fingerprint.column} ${reviewFiles}`;
        const repairCmd = `node plugins/pipeline-core/scripts/gitleaks-repair-ignore.mjs ${selectors} ${reviewFiles}`;
        const recomputeCmd = `node plugins/pipeline-core/scripts/gitleaks-repair-ignore.mjs --recompute ${selectors} ${reviewFiles}`;
        const recomputedEntry = gitleaksContentAuthorityLine(f);
        base.msg = `${base.msg} [possibly-stale .gitleaksignore suppression: an entry exists for ${fingerprint.path}:${fingerprint.rule} column ${fingerprint.column} recorded at line ${nearMissLine}, but this finding is now at line ${fingerprint.line} -- likely the suppression just needs its line updated, not a new secret. Recomputed entry (diagnostic only, not reviewed authorization): ${recomputedEntry}. ${PLAIN_DOMAIN.test(String(f?.Secret ?? f?.secret ?? "")) ? REVIEWED_VALUE_HINT.domain : REVIEWED_VALUE_HINT.other}; reproduce: ${prepareCmd}. Recompute without writing: ${recomputeCmd}. Explicit repair after review: ${repairCmd}]`;
      }
    }
    return base;
  });

  const version = spawnFn === nodeSpawnSync ? probeGitleaksVersion(resolved.path, timeoutMs) : null;

  return {
    status: findings.length > 0 ? "FINDINGS" : "PASS",
    classification: findings.length > 0 ? "findings" : "success",
    findings,
    raw,
    ...(version ? { version } : {}),
    ignored: {
      policy: "pipeline.gitleaks-content-fingerprint.v1",
      authorityPath: contentAuthority.path,
      authoritySha256: contentAuthority.sha256,
      findingCount: ignoredFindingCount,
    },
    discounted: { policy: DIGEST_FIELD_POLICY, findingCount: discountedFindingCount },
  };
}

/**
 * CAPABILITY_CONTRACT_V2 -- machine-readable capability-contract descriptor (CYB-2D). A pure,
 * static, additive transcription of behavior this file already has and already documents in
 * its header comment above -- consumed by CYB-2E's later aggregator work to read a uniform
 * capability contract across all four adapters without re-deriving it from prose. Adding this
 * export changes none of `run()`/`isInstalled()`'s existing behavior.
 */
export const CAPABILITY_CONTRACT_V2 = Object.freeze({
  contractVersion: "v2",
  tool: name,
  kind: "capability",
  capabilityId: "cap.secrets",
  controlRef: null,
  supportedEcosystems: null,
  toolVersionConstraint: null,
  networkBehavior: "offline",
  requiredInputs: ["rootDir"],
  severityNormalization: Object.freeze({
    source: "fixed",
    value: "high",
    rationale: "gitleaks findings carry no native severity field",
  }),
  confidenceNormalization: null,
  coverageLimitations: Object.freeze([
    "A fixed `--config <repo-root>/.gitleaks.toml` is always passed to `detect` (PHX-WP-GITLEAKS-RULE-SCOPE), resolved from this adapter module's own on-disk location, never from rootDir (the candidate tree must never supply its own scanner-config override). That config extends gitleaks' full built-in default ruleset (`useDefault = true`) unchanged and adds exactly one narrow, path-scoped allowlist: `sentry-access-token` and `generic-api-key` are disabled ONLY for `backlog/transitions.ndjson` and `backlog/transitions-phoenix-history.ndjson` (both hash-chained ledgers' bare-64-hex-digest false positives; the second path was added by the Nova/Phoenix merge, VFX3-SECURITY 2026-08-26); every other rule, and this rule pair on every other path, remains fully armed and unmodified.",
    "`--no-git` is passed to `detect`, so the scan is a pure filesystem content scan of rootDir (gitleaks' own --help wording: \"treat git repo as a regular directory and scan those files\") with ZERO git object/ref/history traversal. rootDir is an immutable, identity-verified single-commit-tree snapshot (security-scan.mjs materializeCandidate, git-detached-worktree.v1), so this is the literal `candidate-tree` coverage the security-evidence schema claims. Historical / deleted-secret / cross-ancestry mining is deliberately NOT performed: it was never a documented capability of this adapter and, because a git worktree shares the main clone's `.git` object database, that default `detect` traversal was the source of cross-branch false positives (backlog 2026-07-25-security-scan-cross-branch-gitleaks-findings).",
    "Single-shot, full scan per invocation -- no --baseline-path or other incremental/diff mechanism; every run() call re-scans the entirety of rootDir from scratch.",
    "GITLEAKS_CONFIG_PATH resolution is self-application-scoped (ADR-0015): the repo-root .gitleaks.toml is only found when this module executes from its canonical position inside the Agent-Pipeline repo's own checkout. A plugin-only distribution/marketplace install (no repo root) instead resolves GITLEAKS_PLUGIN_DEFAULT_CONFIG_PATH, a byte-for-byte mirror of that same config shipped inside the plugin package itself (config/security/gitleaks-default.toml, NVA-J-GITLEAKSCONFIG) -- so an installed deployment now finds a real ruleset and scans normally. Only if NEITHER resolves does run() degrade to a SKIPPED/success result before ever spawning gitleaks (gitleaksConfigMissingResult) rather than a blocking ERROR -- the same SKIPPED-as-success shape osv-scanner/license-check already use for their own absent-input cases; this is a fail-safe for a corrupted/stripped install, not the normal installed-plugin path.",
    "C22B generated-digest field exception (adapter-side, not in the rule file): after the exact-match `.gitleaksignore` suppression, a `generic-api-key` or `sentry-access-token` finding is discounted only when its single line holds a bare lower-case hex digest (32..64) that is the value of exactly one string field `classifyGeneratedArtefact` names as a digest field of an in-root JSON object with a Pipeline schema id (`pipeline.<name>.v<N>`). A non-digest value, a file without a Pipeline schema, an unreadable or non-JSON file, an ambiguous field and every other rule keep their findings. The count is reported in `discounted` (policy `pipeline.gitleaks-generated-digest-field.v1`) next to `ignored` and named on the printed scanner line.",
  ]),
  exitCodeMapping: Object.freeze({
    "0": "always -- status derived from parsed report content, never from exit code (forced via --exit-code 0)",
    nonzero: "scanner_error (ERROR) -- genuine crash, never findings",
  }),
  timeoutContract: Object.freeze({
    defaultMs: 300000,
    cancellable: true,
    mechanism: "node:child_process spawnSync timeout option (SIGTERM on expiry)",
  }),
  evidenceFields: Object.freeze(["tool", "severity", "rule", "path", "line", "msg"]),
});
