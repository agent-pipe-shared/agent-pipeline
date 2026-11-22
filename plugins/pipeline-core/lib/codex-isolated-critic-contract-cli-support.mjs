// SPDX-License-Identifier: SUL-1.0
// Guard module "codex-isolated-critic-contract-cli-support" (layer 0), split out of codex-isolated-critic-contract.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { validateAgainstSchema } from "./schema-lite.mjs";

export const REQUEST_SCHEMA = "pipeline.codex-isolated-critic-request.v1";

export const JOURNAL_SCHEMA = "pipeline.codex-isolated-critic-journal.v1";

export const RECEIPT_SCHEMA = "pipeline.codex-isolated-critic-receipt.v1";

export const VERDICT_SCHEMA = "pipeline.codex-isolated-critic-verdict.v1";

export const CLAIMS_SCHEMA = "pipeline.codex-isolated-critic-claims.v1";

export const FIXED_BUDGETS = Object.freeze({
  firstEvidenceMs: 60_000,
  semanticLeaseMs: 180_000,
  totalMs: 480_000,
  maxStdoutBytes: 1_048_576,
  maxStderrBytes: 1_048_576,
});

export const TERMINAL_CODES = Object.freeze([
  "verdict-success",
  "verdict-schema-error",
  "permission-denial",
  "sandbox-setup-error",
  "child-stdio-error",
  "lifecycle-stall",
  "timeout",
  "coordinator-cleanup",
]);

export const CLEANUP_STATUSES = Object.freeze([
  "not-needed",
  "attempted-complete",
  "attempted-failed",
  "refused-not-owned",
]);

export const HEX32 = /^[0-9a-f]{32}$/;

export const SHA256 = /^[0-9a-f]{64}$/;

export const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export const INPUT_KINDS = new Set(["spec", "candidate-diff", "guardrail", "constraint", "evidence"]);

export const PHASES = new Set(["prepared", "sandbox-started", "thread-started", "turn-started", "semantic-progress", "verdict-received", "validated", "cleanup", "complete"]);

export const SEMANTIC_EVENT_TYPES = new Set(["sandbox-started", "thread-started", "turn-started", "semantic-progress", "verdict-received", "validated"]);

export const CLAIM_NAMES = ["briefingBounded", "inputConfined", "technicallyIsolatedReadOnly", "verdictIntegrity"];

export const CLAIM_STATES = new Set(["proven", "disproven", "not-proven"]);

export const CLAIM_EVIDENCE_KINDS = new Set([
  "briefing",
  "candidate-diff",
  "constraint",
  "guardrail",
  "input-manifest",
  "sandbox-preflight",
  "canary",
  "lifecycle",
  "receipt",
  "verdict",
]);

export const REQUIRED_PROOF_KIND = Object.freeze({
  briefingBounded: "briefing",
  inputConfined: "input-manifest",
  technicallyIsolatedReadOnly: "sandbox-preflight",
  verdictIntegrity: "verdict",
});

export const CLAIM_LOCATOR = /^[A-Za-z0-9][A-Za-z0-9._/:#-]{0,511}$/;

export class IsolatedCriticContractError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = "IsolatedCriticContractError";
    this.code = code;
    this.details = details;
  }
}

export function fail(code, message, details = []) {
  throw new IsolatedCriticContractError(code, message, details);
}

export function canonicalJson(value) {
  function canonicalize(entry) {
    if (Array.isArray(entry)) return entry.map(canonicalize);
    if (!entry || typeof entry !== "object") return entry;
    return Object.fromEntries(Object.keys(entry).sort().map((key) => [key, canonicalize(entry[key])]));
  }
  return `${JSON.stringify(canonicalize(value), null, 2)}\n`;
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function exactKeys(value, expected, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("F3-SCHEMA", `${label} must be an object`);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) fail("F3-SCHEMA", `${label} has missing or additional fields`);
}

function integerSchemaForLite(schema) {
  if (Array.isArray(schema)) return schema.map(integerSchemaForLite);
  if (!schema || typeof schema !== "object") return schema;
  const result = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "type" && value === "integer") result[key] = "number";
    else if (key === "type" && Array.isArray(value)) result[key] = value.map((entry) => entry === "integer" ? "number" : entry);
    else result[key] = integerSchemaForLite(value);
  }
  return result;
}

export function validateLite(value, schema, label) {
  const result = validateAgainstSchema(value, integerSchemaForLite(schema));
  if (!result.valid) fail("F3-SCHEMA", `${label} does not match its closed schema`, result.errors);
}

export function boundedString(value, label, max = 240) {
  if (typeof value !== "string" || !value || value.length > max || value.trim() !== value || /[\0\r\n]/.test(value)) {
    fail("F3-STRING", `${label} is not a bounded single-line string`);
  }
  return value;
}

export function normalizeArtifactPath(value) {
  if (typeof value !== "string" || !value || value.length > 240 || isAbsolute(value) || value.includes("\\") || value.includes("\0")) {
    fail("F3-INPUT-PATH", "input artifact path must be a bounded slash-relative path");
  }
  const parts = value.split("/");
  const lowered = parts.map((part) => part.toLowerCase());
  if (parts.some((part) => !part || part === "." || part === "..") || lowered.includes(".git")) {
    fail("F3-INPUT-PATH", "input artifact path contains a forbidden component");
  }
  if (lowered.includes(".ssh") || lowered.includes("credentials") || lowered.includes("known_hosts")
    || lowered.some((part) => part.includes("credential")) || new Set([".gitconfig", ".gitmodules", "config.toml", "auth.json"]).has(lowered.at(-1))) {
    fail("F3-INPUT-PATH", "input materialization may not include credential, remote or global configuration");
  }
  return parts.join("/");
}

export function inputSetSha256(inputs) {
  return sha256(Buffer.from(canonicalJson(inputs)));
}

export function isInside(root, path) {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export function walkMaterialization(root) {
  const files = [];
  const identities = new Set();
  function visit(directory, prefix) {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) fail("F3-INPUT-SYMLINK", "input materialization contains a symlink");
      const rel = prefix ? `${prefix}/${name}` : name;
      normalizeArtifactPath(rel);
      if (stat.isDirectory()) visit(path, rel);
      else if (stat.isFile()) {
        if (stat.nlink !== 1) fail("F3-INPUT-HARDLINK", "input materialization contains a hard-link alias");
        const identity = `${stat.dev}:${stat.ino}`;
        if (identities.has(identity)) fail("F3-INPUT-HARDLINK", "two input paths resolve to the same physical file");
        identities.add(identity);
        files.push({ path: rel, size: stat.size, rawSha256: sha256(readFileSync(path)) });
      } else fail("F3-INPUT-TYPE", "input materialization contains an unsupported object");
    }
  }
  visit(root, "");
  return files;
}

/**
 * Directory-entry durability is a hard POSIX flush but is not portably
 * available on native Windows, where opening or fsync-ing a directory handle
 * raises EPERM/EINVAL/EISDIR/EACCES/ENOTSUP. The regular-file flush that
 * always precedes a directory-durability step is the hard durability
 * guarantee here; parent-directory durability is therefore best-effort on
 * Windows, and its typed-unavailable outcome is not a failure. A genuinely
 * unexpected error is rethrown (never a blanket EPERM/EACCES catch). Mirrors
 * the identical `unsupportedDirectoryDurability`/`fsyncDirectory` contract in
 * afk-ledger.mjs (not exported there, so reproduced here narrowly with the
 * exact same code set and win32-only gating).
 */
export function unsupportedDirectoryDurability(error, platform) {
  return platform === "win32"
    && (error?.code === "EPERM" || error?.code === "EINVAL"
      || error?.code === "EISDIR" || error?.code === "EACCES"
      || error?.code === "ENOTSUP");
}
