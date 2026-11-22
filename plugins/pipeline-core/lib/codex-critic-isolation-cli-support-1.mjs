// SPDX-License-Identifier: SUL-1.0
// Guard module "codex-critic-isolation-cli-support-1" (layer 0), split out of codex-critic-isolation.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";

export const MAX_STREAM_BYTES = 256 * 1024;

export const MAX_RESULT_BYTES = 64 * 1024;

export const MAX_ARTIFACT_BYTES = 512 * 1024;

export const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;

const DENIED_ENV = /(?:token|secret|credential|password|auth|cookie|proxy|github|gitlab|git_|ci$|aws|azure|google|npm|yarn|pnpm|registry|remote|origin|ssh|http)/iu;

const SAFE_ENV = new Set(["PATH", "HOME", "CODEX_HOME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "SYSTEMROOT", "WINDIR", "COMSPEC", "USERPROFILE"]);

const SAFE_RELATIVE = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/u;

export const SAFE_PROFILE_ID = /^[a-z][a-z0-9-]{0,31}$/u;

export const BROAD_READ_ROOTS = new Set(["/home", "/mnt", "/opt", "/tmp", "/usr", "/var", os.homedir(), path.dirname(os.homedir())].map(normalizedPath));

const DEBUG_REDACTED_SECRET = "[REDACTED_SECRET]";

const DEBUG_REDACTED_URL = "[REDACTED_URL]";

const DEBUG_REDACTED_QUERY = "[REDACTED_URL_QUERY]";

const DEBUG_REDACTED_FRAGMENT = "[REDACTED_URL_FRAGMENT]";

const DEBUG_REDACTED_PATH = "[REDACTED_ABSOLUTE_PATH]";

const DEBUG_REDACTED_IDENTIFIER = "[REDACTED_PRIVATE_IDENTIFIER]";

const DEBUG_QUOTED_OR_ATOM = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;}\]]+)`;

const DEBUG_AUTHORIZATION = new RegExp(String.raw`((?<![A-Za-z0-9])authorization\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:bearer|basic)\s+[^\s,;}\]]+|[^\s,;}\]]+)`, "giu");

const DEBUG_BEARER = new RegExp(String.raw`(\bbearer\s+)${DEBUG_QUOTED_OR_ATOM}`, "giu");

const DEBUG_COOKIE = new RegExp(String.raw`((?<![A-Za-z0-9])(?:set[-_]?cookie|cookie)\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^}\]]+)`, "giu");

const DEBUG_NAMED_SECRET = new RegExp(String.raw`((?<![A-Za-z0-9])(?:x[-_]?api[-_]?key|api[-_ ]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|client[-_]?secret|token|secret|password|passwd|pwd)\b["']?\s*[:=]\s*)${DEBUG_QUOTED_OR_ATOM}`, "giu");

const DEBUG_ABSOLUTE_URL = /\b([a-z][a-z0-9+.-]*):\/\/[^\s"'<>]*/giu;

const DEBUG_RELATIVE_URL_QUERY = /(^|[\s=(])((?:\/{1,2})[^\s?#"'<>]*)(\?[^\s#"'<>]*)(#[^\s"'<>]*)?/gu;

const DEBUG_RELATIVE_URL_FRAGMENT = /(^|[\s=(])((?:\/{1,2})[^\s?#"'<>]*)(#[^\s"'<>]*)/gu;

const DEBUG_NAMED_SECRET_SPACE = new RegExp(String.raw`((?<![A-Za-z0-9])(?:authorization|x[-_]?api[-_]?key|api[-_ ]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|client[-_]?secret|token|secret|password|passwd|pwd)\b\s+)${DEBUG_QUOTED_OR_ATOM}`, "giu");

const DEBUG_BARE_TOKEN = /(?<![A-Za-z0-9_-])(?:sk-[A-Za-z0-9_-]{8,16384}|gh[pousr]_[A-Za-z0-9]{8,16384})(?![A-Za-z0-9_-])/gu;

const DEBUG_JWT = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{4,16384}\.[A-Za-z0-9_-]{4,16384}\.[A-Za-z0-9_-]{4,16384}(?![A-Za-z0-9_-])/gu;

const DEBUG_UNC_PATH = /(?<![A-Za-z0-9\\])\\\\[^\\/\s"'<>|?*\u0000-\u001f]+\\[^\\/\s"'<>|?*\u0000-\u001f]+(?:\\[^\\/\s"'<>|?*\u0000-\u001f]+)*/gu;

const DEBUG_WINDOWS_PATH = /(?<![A-Za-z0-9])(?:[A-Za-z]:[\\/])(?:[^\s\\/"'<>|?*\u0000-\u001f]+[\\/])*[^\s\\/"'<>|?*\u0000-\u001f]*/gu;

const DEBUG_UNIX_PATH = /(?<![A-Za-z0-9.:/\\])\/(?:[^\s/\\:"'<>|?*\u0000-\u001f]+\/)*[^\s/\\:"'<>|?*\u0000-\u001f]*/gu;

const DEBUG_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu;

export const DEFAULT_DEBUG_PENDING_BYTES = 16 * 1024;

export const DEFAULT_DEBUG_OUTPUT_BYTES = 64 * 1024;

export const DEFAULT_TRACE_BYTES = 4 * 1024 * 1024;

export const DEFAULT_TRACE_EVENTS = 4096;

export const DEBUG_DIAGNOSTIC_RAW_BYTES = 1024;

export const DEBUG_DIAGNOSTIC_BYTES = 4096;

export const DEBUG_PROC_INTERVAL_MS = 5000;

export const DEBUG_KILL_ESCALATION_MS = 500;

export const DEBUG_FORCED_SETTLEMENT_MS = 1_500;

export const SAFE_DEBUG_RUST_LOG = "codex_core=info,codex_exec=info";

const TRACE_CATEGORY = /^[a-z][a-z0-9-]{0,63}$/u;

const TRACE_SHA256 = /^[0-9a-f]{64}$/u;

export const TRACE_MONOTONIC_NS = /^(?:0|[1-9][0-9]*)$/u;

export const TRACE_SIGNALS = new Set(["SIGHUP", "SIGINT", "SIGQUIT", "SIGILL", "SIGTRAP", "SIGABRT", "SIGBUS", "SIGFPE", "SIGKILL", "SIGUSR1", "SIGSEGV", "SIGUSR2", "SIGPIPE", "SIGALRM", "SIGTERM", "SIGCHLD", "SIGCONT", "SIGSTOP", "SIGTSTP", "SIGTTIN", "SIGTTOU", "SIGURG", "SIGXCPU", "SIGXFSZ", "SIGVTALRM", "SIGPROF", "SIGWINCH", "SIGIO", "SIGPWR", "SIGSYS"]);

export const TRACE_PROCESS_STATES = new Set(["R", "S", "D", "Z", "T", "t", "X", "x", "K", "W", "P", "I"]);

const TRACE_CAUSES = new Set(["coordinator-input", "child-process", "cli-before-turn", "response-stalled", "jsonl-lifecycle", "result-sink", "fixture-or-binding", "cleanup", "unbestimmt"]);

export const SECURE_TRACE_STORES = new WeakSet();

export const SECURE_TRACE_DIAGNOSTIC_APPENDERS = new WeakMap();

export const SECURE_TRACE_GUARDED_APPENDERS = new WeakMap();

export const CODEX_CRITIC_TRACE_EVENTS = Object.freeze([
  "trace.opened",
  "run.started", "run.completed", "run.failed",
  "step.started", "step.completed", "step.failed",
  "child.spawn-requested", "child.spawned", "child.spawn-failed", "child.error", "child.exit", "child.close", "child.signal-requested", "child.signal-result", "child.force-settled",
  "stdin.write-requested", "stdin.write-accepted", "stdin.end-requested", "stdin.closed", "stdin.error",
  "stream.chunk", "stream.jsonl-event", "stream.diagnostic", "stream.error",
  "process.sample",
  "lease.armed", "lease.heartbeat", "lease.expired",
  "result.observed",
  "trace.finalized",
]);

export const CODEX_CRITIC_TRACE_STEPS = Object.freeze([
  "input", "commit", "binary", "fixture", "bundle", "profile", "preflight", "binding-before", "critic", "binding-after", "result", "canary", "cleanup",
]);

const TRACE_EVENT_SET = new Set(CODEX_CRITIC_TRACE_EVENTS);

const TRACE_STEP_SET = new Set(CODEX_CRITIC_TRACE_STEPS);

export const TRACE_JSONL_TYPES = new Set(["thread.started", "turn.started", "item.started", "item.completed", "turn.completed", "turn.failed", "thread.completed", "error", "unknown"]);

export const TRACE_ITEM_TYPES = new Set(["reasoning", "agent_message", "command_execution", "file_change", "mcp_tool_call", "web_search", "plan_update", "unknown"]);

export const TRACE_ITEM_STATUSES = new Set(["started", "completed", "failed", "in_progress", "unknown"]);

export const CODEX_CRITIC_POLICY = Object.freeze({
  schema: "pipeline.codex-critic-profile-bound.v1",
  adapter: "codex-critic-profile-bound.v1",
  model: "gpt-5.6-sol",
  effort: "max",
  approval: "never",
  webSearch: "disabled",
  permissionProfile: "pipeline-critic",
  requiredVersion: "codex-cli 0.144.4",
  // Historical probe/control modules still read this field. The new acceptance
  // invocation never consumes it and rejects every --sandbox argument.
  sandbox: "read-only",
  // One bounded execution per phase. Raising these avoids cold-start and
  // reasoning churn; it does not add retries.
  preflightLeaseMs: 180_000,
  criticLeaseMs: 480_000,
  sourceReference: Object.freeze({
    tag: "rust-v0.144.4",
    commit: "8c68d4c87dc54d38861f5114e920c3de2efa5876",
    profileSource: "codex-rs/cli/src/debug_sandbox.rs",
    linuxSandboxSource: "codex-rs/linux-sandbox/src/linux_run_main.rs",
  }),
});

export const CODEX_CRITIC_REVIEW_CONTRACT = Object.freeze({
  schema: "pipeline.codex-critic-review-contract.v1",
  scope: "exact five-artifact profile-bound isolation candidate",
  requirements: Object.freeze([
    "named profile starts root-deny, permits only minimal runtime, exact fixture and exact pinned runtime release reads, grants no writes, and disables command network",
    "profile-bound invocation is gpt-5.6-sol/max, approval never, ephemeral, strict, user config/rules ignored, web disabled, shell environment inherit none, and contains no legacy --sandbox",
    "fixture and stdin bundle contain all five exact Git-object artifacts with complete bounded UTF-8 content and commit/tree/blob/hash binding",
    "preflight is direct, categorical, lease-bounded, and proves fixture read, synthetic external read denial, fixture write denial, unchanged canaries, and cleanup",
    "JSONL is closed-allowlist and tool-free; result is schema-valid, replay-bound, clean pass=true, and every failure is fail-closed",
    "public evidence contains only hashes, categories and bounded process facts, without prompt, stream, raw verdict, absolute paths, credentials, or private coordinates",
  ]),
});

export const CODEX_CRITIC_ARTIFACTS = Object.freeze([
  "plugins/pipeline-core/scripts/codex-critic-isolation.mjs",
  "plugins/pipeline-core/scripts/codex-critic-isolation.test.mjs",
  "plugins/pipeline-core/scripts/run-codex-critic-isolation.mjs",
  "plugins/pipeline-core/scripts/critic-verdict.schema.json",
  "harness/scripts/verify.mjs",
]);

export function fail(message) { throw new Error(message); }

export function sha256(value) { return createHash("sha256").update(value).digest("hex"); }

export function isFullSha(value) { return typeof value === "string" && /^[0-9a-f]{40}$/u.test(value); }

export function assertAbsolute(value, label) { if (typeof value !== "string" || !path.isAbsolute(value)) fail(`${label} must be absolute`); }

export function assertSafeRelative(value, label) { if (typeof value !== "string" || !SAFE_RELATIVE.test(value)) fail(`${label} must be a normalized relative path`); }

export function tomlString(value) { return JSON.stringify(value); }

export function normalizedPath(value) { return path.resolve(value); }

export function pathsOverlap(left, right) {
  const a = normalizedPath(left); const b = normalizedPath(right);
  return a === b || a.startsWith(`${b}${path.sep}`) || b.startsWith(`${a}${path.sep}`);
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
  return value;
}

export function canonical(value) { return `${JSON.stringify(canonicalize(value))}\n`; }

export function invocationHash(command, args) { return sha256(canonical({ command, args })); }

export function reviewContractHash() { return sha256(canonical(CODEX_CRITIC_REVIEW_CONTRACT)); }

// Kept inside this exact reviewed artifact so acceptance never executes an
// unbound worktree validator dependency. It intentionally implements only the
// schema keywords used by critic-verdict.schema.json and the bound wrapper.
function jsonType(value) { return value === null ? "null" : Array.isArray(value) ? "array" : typeof value; }

function validateNode(value, schema, at, errors) {
  const expected = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (schema.type && !expected.includes(jsonType(value))) { errors.push(`${at}: invalid type`); return; }
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${at}: value outside enum`);
  if (schema.type === "object") {
    const object = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    for (const required of schema.required ?? []) if (!Object.hasOwn(object, required)) errors.push(`${at}: missing ${required}`);
    for (const [key, childSchema] of Object.entries(schema.properties ?? {})) if (Object.hasOwn(object, key)) validateNode(object[key], childSchema, `${at}.${key}`, errors);
    const allowed = new Set(Object.keys(schema.properties ?? {}));
    for (const key of Object.keys(object)) {
      if (allowed.has(key)) continue;
      if (schema.additionalProperties === false) errors.push(`${at}: unexpected ${key}`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") validateNode(object[key], schema.additionalProperties, `${at}.${key}`, errors);
    }
  }
  if (schema.type === "array" && schema.items) for (const [index, item] of (Array.isArray(value) ? value : []).entries()) validateNode(item, schema.items, `${at}[${index}]`, errors);
}

export function validateAgainstBoundSchema(value, schema) { const errors = []; validateNode(value, schema, "$", errors); return Object.freeze({ valid: errors.length === 0, errors }); }

export function sanitizeEnvironment(env = process.env) {
  const clean = {};
  for (const [key, value] of Object.entries(env)) {
    if (!SAFE_ENV.has(key) || DENIED_ENV.test(key) || typeof value !== "string") continue;
    clean[key] = value;
  }
  if (!clean.PATH) fail("minimal Codex environment requires PATH");
  return Object.freeze(clean);
}

function escapeDebugControl(character) {
  const code = character.codePointAt(0);
  if (code === 0x08) return "\\b";
  if (code === 0x09) return "\\t";
  if (code === 0x0a) return "\\n";
  if (code === 0x0b) return "\\v";
  if (code === 0x0c) return "\\f";
  if (code === 0x0d) return "\\r";
  return code <= 0xff ? `\\x${code.toString(16).padStart(2, "0")}` : `\\u${code.toString(16).padStart(4, "0")}`;
}

export function assertDebugPrivateValues(values, label) {
  if (!Array.isArray(values) || values.length > 32) fail(`${label} must be a bounded array`);
  for (const value of values) if (typeof value !== "string" || value.length < 2 || Buffer.byteLength(value, "utf8") > 512 || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value)) fail(`${label} contains an invalid literal`);
  return Object.freeze([...new Set(values.map((value) => value.normalize("NFKC")))].sort((left, right) => right.length - left.length));
}

function escapeDebugRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"); }

function debugLiteralPattern(literal, platformPath) {
  if (!platformPath) return escapeDebugRegExp(literal);
  let source = "";
  let offset = 0;
  for (const match of literal.matchAll(/[\\/]+/gu)) {
    source += escapeDebugRegExp(literal.slice(offset, match.index));
    source += String.raw`[\\/]+`;
    offset = match.index + match[0].length;
  }
  return source + escapeDebugRegExp(literal.slice(offset));
}

function replaceDebugLiterals(value, literals, marker, { platformPath = false } = {}) {
  let result = value;
  for (const literal of literals) result = result.replace(new RegExp(debugLiteralPattern(literal, platformPath), "giu"), marker);
  return result;
}

function sanitizeDebugLine(line, { privateIdentifiers = [], privateRoots = [] } = {}) {
  const markers = [DEBUG_REDACTED_SECRET, DEBUG_REDACTED_URL, DEBUG_REDACTED_QUERY, DEBUG_REDACTED_FRAGMENT, DEBUG_REDACTED_PATH, DEBUG_REDACTED_IDENTIFIER];
  const protectedMarkers = markers.map((_marker, index) => `__PIPELINE_MARKER_${index}__`);
  let protectedLine = line.normalize("NFKC");
  for (const [index, marker] of markers.entries()) protectedLine = protectedLine.replaceAll(marker, protectedMarkers[index]);
  const escaped = protectedLine.replace(DEBUG_CONTROLS, escapeDebugControl);
  const privateSafe = replaceDebugLiterals(replaceDebugLiterals(escaped, privateRoots, DEBUG_REDACTED_PATH, { platformPath: true }), privateIdentifiers, DEBUG_REDACTED_IDENTIFIER);
  const secrets = privateSafe
    .replace(DEBUG_AUTHORIZATION, `$1${DEBUG_REDACTED_SECRET}`)
    .replace(DEBUG_BEARER, `$1${DEBUG_REDACTED_SECRET}`)
    .replace(DEBUG_COOKIE, `$1${DEBUG_REDACTED_SECRET}`)
    .replace(DEBUG_NAMED_SECRET, `$1${DEBUG_REDACTED_SECRET}`)
    .replace(DEBUG_NAMED_SECRET_SPACE, `$1${DEBUG_REDACTED_SECRET}`)
    .replace(DEBUG_BARE_TOKEN, DEBUG_REDACTED_SECRET)
    .replace(DEBUG_JWT, DEBUG_REDACTED_SECRET);
  const urls = secrets
    .replace(DEBUG_ABSOLUTE_URL, (_match, scheme) => `${scheme}://${DEBUG_REDACTED_URL}`)
    .replace(DEBUG_RELATIVE_URL_QUERY, (_match, prefix, base, _query, fragment) => `${prefix}${base}?${DEBUG_REDACTED_QUERY}${fragment === undefined ? "" : `#${DEBUG_REDACTED_FRAGMENT}`}`)
    .replace(DEBUG_RELATIVE_URL_FRAGMENT, (_match, prefix, base) => `${prefix}${base}#${DEBUG_REDACTED_FRAGMENT}`);
  let sanitized = urls
    .replace(DEBUG_UNC_PATH, DEBUG_REDACTED_PATH)
    .replace(DEBUG_WINDOWS_PATH, DEBUG_REDACTED_PATH)
    .replace(DEBUG_UNIX_PATH, DEBUG_REDACTED_PATH);
  for (const [index, marker] of markers.entries()) sanitized = sanitized.replaceAll(protectedMarkers[index], marker);
  return sanitized;
}

/**
 * Creates an isolated streaming redactor for local debug lines. `write` accepts
 * Buffer chunks and returns only complete sanitized lines; `finish` explicitly
 * flushes a final unterminated line. Returned arrays and the writer are frozen,
 * and no raw complete line is retained after an emission.
 */
export function createDebugLineRedactor({ maxPendingBytes = DEFAULT_DEBUG_PENDING_BYTES, maxOutputBytes = DEFAULT_DEBUG_OUTPUT_BYTES, privateIdentifiers = [], privateRoots = [] } = {}) {
  if (![maxPendingBytes, maxOutputBytes].every((value) => Number.isSafeInteger(value) && value > 0)) fail("debug line redactor limits must be positive safe integers");
  if (maxPendingBytes > DEFAULT_DEBUG_PENDING_BYTES || maxOutputBytes > DEFAULT_DEBUG_OUTPUT_BYTES) fail("debug line redactor limits exceed their closed maxima");
  const identifiers = assertDebugPrivateValues(privateIdentifiers, "debug privateIdentifiers");
  const roots = assertDebugPrivateValues(privateRoots, "debug privateRoots");
  let decoder = new StringDecoder("utf8");
  let pending = "";
  let pendingBytes = 0;
  let outputBytes = 0;
  let state = "open";

  function requireOpen() {
    if (state !== "open") fail("debug line redactor is closed");
  }

  function overflow() {
    pending = "";
    pendingBytes = 0;
    decoder = null;
    state = "failed";
    throw new RangeError("debug line redactor limit exceeded");
  }

  function addInput(segment) {
    pendingBytes += segment.length;
    if (pendingBytes > maxPendingBytes) overflow();
    pending += decoder.write(segment);
  }

  function emitComplete(lines, emittedBytes) {
    pending += decoder.end();
    const complete = pending.endsWith("\r") ? pending.slice(0, -1) : pending;
    pending = "";
    pendingBytes = 0;
    decoder = new StringDecoder("utf8");
    const sanitized = sanitizeDebugLine(complete, { privateIdentifiers: identifiers, privateRoots: roots });
    const nextBytes = emittedBytes + Buffer.byteLength(sanitized, "utf8") + 1;
    if (outputBytes + nextBytes > maxOutputBytes) overflow();
    lines.push(sanitized);
    return nextBytes;
  }

  function write(chunk) {
    requireOpen();
    if (!Buffer.isBuffer(chunk)) fail("debug line redactor accepts Buffer chunks only");
    const lines = [];
    let emittedBytes = 0;
    let offset = 0;
    for (;;) {
      const newline = chunk.indexOf(0x0a, offset);
      if (newline === -1) break;
      addInput(chunk.subarray(offset, newline));
      emittedBytes = emitComplete(lines, emittedBytes);
      offset = newline + 1;
    }
    addInput(chunk.subarray(offset));
    outputBytes += emittedBytes;
    return Object.freeze(lines);
  }

  function finish() {
    requireOpen();
    const lines = [];
    let emittedBytes = 0;
    if (pendingBytes > 0) emittedBytes = emitComplete(lines, emittedBytes);
    else decoder.end();
    outputBytes += emittedBytes;
    pending = "";
    pendingBytes = 0;
    decoder = null;
    state = "finished";
    return Object.freeze(lines);
  }

  return Object.freeze({ write, finish });
}

export function isPlainTraceObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

export function assertTraceKeys(value, required, optional = []) {
  if (!isPlainTraceObject(value)) fail("trace payload must be a plain object");
  const allowed = new Set([...required, ...optional]);
  for (const key of required) if (!Object.hasOwn(value, key)) fail(`trace payload is missing ${key}`);
  for (const key of Object.keys(value)) if (!allowed.has(key)) fail(`trace payload has unexpected ${key}`);
}

export function assertTraceSafeInteger(value, label, { nonnegative = false } = {}) {
  if (!Number.isSafeInteger(value) || (nonnegative && value < 0)) fail(`${label} must be ${nonnegative ? "a nonnegative " : "a "}safe integer`);
}

export function assertTraceCategory(value, label = "trace category") {
  if (typeof value !== "string" || !TRACE_CATEGORY.test(value)) fail(`${label} is invalid`);
}

export function assertTraceSha256(value, label, { nullable = false } = {}) {
  if (nullable && value === null) return;
  if (typeof value !== "string" || !TRACE_SHA256.test(value)) fail(`${label} must be a lowercase SHA-256`);
}

function assertTraceSignal(value, label, { nullable = false } = {}) {
  if (nullable && value === null) return;
  if (typeof value !== "string" || !TRACE_SIGNALS.has(value)) fail(`${label} is outside the signal enum`);
}

export function validateTracePayload(event, payload, { terminal = false, privateIdentifiers = [], privateRoots = [] } = {}) {
  if (!TRACE_EVENT_SET.has(event)) fail("trace event is outside the closed enum");
  if (event === "trace.opened" || event === "run.started" || event === "stdin.end-requested" || event === "stdin.closed") {
    assertTraceKeys(payload, []);
  } else if (event === "run.completed" || event === "run.failed") {
    assertTraceKeys(payload, ["cause"]);
    if (!TRACE_CAUSES.has(payload.cause)) fail("trace run cause is outside the closed enum");
  } else if (event.startsWith("step.")) {
    assertTraceKeys(payload, ["step"]);
    if (!TRACE_STEP_SET.has(payload.step)) fail("trace step is outside the closed enum");
  } else if (event === "child.spawn-requested") {
    assertTraceKeys(payload, ["label"]); assertTraceCategory(payload.label, "child label");
  } else if (event === "child.spawned") {
    assertTraceKeys(payload, ["label", "pid", "pgid"]); assertTraceCategory(payload.label, "child label");
    assertTraceSafeInteger(payload.pid, "child pid", { nonnegative: true }); assertTraceSafeInteger(payload.pgid, "child pgid", { nonnegative: true });
  } else if (event === "child.spawn-failed") {
    assertTraceKeys(payload, ["label", "category"]); assertTraceCategory(payload.label, "child label"); assertTraceCategory(payload.category);
  } else if (event === "child.error") {
    assertTraceKeys(payload, ["label", "category"]); assertTraceCategory(payload.label, "child label"); assertTraceCategory(payload.category);
  } else if (event === "child.exit" || event === "child.close") {
    assertTraceKeys(payload, ["label", "code", "signal"]); assertTraceCategory(payload.label, "child label");
    if (payload.code !== null) assertTraceSafeInteger(payload.code, "child exit code");
    assertTraceSignal(payload.signal, "child signal", { nullable: true });
  } else if (event === "child.signal-requested" || event === "child.signal-result") {
    const required = event === "child.signal-result" ? ["label", "signal", "category"] : ["label", "signal"];
    assertTraceKeys(payload, required, ["pid", "pgid"]); assertTraceCategory(payload.label, "child label"); assertTraceSignal(payload.signal, "child signal");
    if (Object.hasOwn(payload, "category")) assertTraceCategory(payload.category);
    for (const key of ["pid", "pgid"]) if (Object.hasOwn(payload, key)) assertTraceSafeInteger(payload[key], `child ${key}`, { nonnegative: true });
  } else if (event === "child.force-settled") {
    assertTraceKeys(payload, ["label", "category"]); assertTraceCategory(payload.label, "child label"); assertTraceCategory(payload.category);
  } else if (event === "stdin.write-requested") {
    assertTraceKeys(payload, ["bytes", "sha256"]); assertTraceSafeInteger(payload.bytes, "stdin bytes", { nonnegative: true }); assertTraceSha256(payload.sha256, "stdin sha256");
  } else if (event === "stdin.write-accepted") {
    assertTraceKeys(payload, ["bytes"]); assertTraceSafeInteger(payload.bytes, "stdin bytes", { nonnegative: true });
  } else if (event === "stdin.error") {
    assertTraceKeys(payload, ["category"]); assertTraceCategory(payload.category);
  } else if (event === "stream.chunk") {
    assertTraceKeys(payload, ["stream", "bytes", "cumulativeBytes", "sha256"]);
    if (payload.stream !== "stdout" && payload.stream !== "stderr") fail("trace stream is outside the closed enum");
    assertTraceSafeInteger(payload.bytes, "stream bytes", { nonnegative: true }); assertTraceSafeInteger(payload.cumulativeBytes, "stream cumulativeBytes", { nonnegative: true });
    if (payload.cumulativeBytes < payload.bytes) fail("stream cumulativeBytes cannot be smaller than bytes");
    assertTraceSha256(payload.sha256, "stream sha256");
  } else if (event === "stream.jsonl-event") {
    assertTraceKeys(payload, ["type", "itemType", "status"]);
    if (!TRACE_JSONL_TYPES.has(payload.type) || !TRACE_ITEM_TYPES.has(payload.itemType) || !TRACE_ITEM_STATUSES.has(payload.status)) fail("trace JSONL lifecycle value is outside the closed enum");
  } else if (event === "stream.diagnostic") {
    assertTraceKeys(payload, ["stream", "line"]);
    if (payload.stream !== "stderr") fail("trace diagnostic stream is outside the closed enum");
    if (typeof payload.line !== "string" || Buffer.byteLength(payload.line, "utf8") > DEBUG_DIAGNOSTIC_BYTES || payload.line !== sanitizeDebugLine(payload.line, { privateIdentifiers, privateRoots })) fail("trace diagnostic line is not bounded sanitized text");
  } else if (event === "stream.error") {
    assertTraceKeys(payload, ["stream", "category"]);
    if (payload.stream !== "stdout" && payload.stream !== "stderr") fail("trace stream is outside the closed enum");
    assertTraceCategory(payload.category);
  } else if (event === "process.sample") {
    assertTraceKeys(payload, ["availability"], ["state", "cpuUserTicks", "cpuSystemTicks", "rssPages", "fdCount", "wchanSha256", "category"]);
    if (payload.availability !== "observed" && payload.availability !== "unavailable") fail("process availability is outside the closed enum");
    const observations = ["state", "cpuUserTicks", "cpuSystemTicks", "rssPages", "fdCount", "wchanSha256"];
    if (payload.availability === "unavailable" && observations.some((key) => Object.hasOwn(payload, key))) fail("unavailable process sample cannot contain observations");
    if (Object.hasOwn(payload, "state") && !TRACE_PROCESS_STATES.has(payload.state)) fail("process state is outside the closed enum");
    for (const key of ["cpuUserTicks", "cpuSystemTicks", "rssPages", "fdCount"]) if (Object.hasOwn(payload, key)) assertTraceSafeInteger(payload[key], `process ${key}`, { nonnegative: true });
    if (Object.hasOwn(payload, "wchanSha256")) assertTraceSha256(payload.wchanSha256, "process wchanSha256");
    if (Object.hasOwn(payload, "category")) assertTraceCategory(payload.category);
  } else if (event.startsWith("lease.")) {
    assertTraceKeys(payload, ["label", "elapsedMs", "stdoutBytes", "stderrBytes"]); assertTraceCategory(payload.label, "lease label");
    for (const key of ["elapsedMs", "stdoutBytes", "stderrBytes"]) assertTraceSafeInteger(payload[key], `lease ${key}`, { nonnegative: true });
  } else if (event === "result.observed") {
    assertTraceKeys(payload, ["present", "bytes", "sha256"]);
    if (typeof payload.present !== "boolean") fail("result present must be boolean");
    assertTraceSafeInteger(payload.bytes, "result bytes", { nonnegative: true }); assertTraceSha256(payload.sha256, "result sha256", { nullable: true });
    if (payload.present !== (payload.sha256 !== null)) fail("result presence and sha256 are inconsistent");
    if (!payload.present && payload.bytes !== 0) fail("absent result must have zero bytes");
  } else if (event === "trace.finalized") {
    if (!terminal) fail("trace.finalized can only be emitted by finalize");
    assertTraceKeys(payload, ["outcome", "cause", "priorRootSha256", "recordCount", "totalBytes"]);
    if (payload.outcome !== "completed" && payload.outcome !== "failed") fail("trace outcome is outside the closed enum");
    if (!TRACE_CAUSES.has(payload.cause)) fail("trace final cause is outside the closed enum");
    assertTraceSha256(payload.priorRootSha256, "trace prior root");
    assertTraceSafeInteger(payload.recordCount, "trace record count", { nonnegative: true }); assertTraceSafeInteger(payload.totalBytes, "trace total bytes", { nonnegative: true });
  }
}

const TRACE_PREFLIGHT_CHILD_LABELS = Object.freeze([
  "profile-preflight-fixture-read", "profile-preflight-external-read-denied", "profile-preflight-write-denied",
]);

const TRACE_PREFLIGHT_CHILD_SET = new Set(TRACE_PREFLIGHT_CHILD_LABELS);

export function createTraceReplayState() {
  return {
    phase: "initial", terminal: null, currentStep: null, nextStep: 0, failedStep: null,
    children: new Map(), stdin: "initial", leases: new Map(), resultCount: 0, failureObservedStep: null,
  };
}

function traceChildIsActive(child) {
  return child?.phase === "spawned" || child?.phase === "errored" || child?.phase === "exited";
}

function traceChildBlocksFailure(child) { return traceChildIsActive(child) && child.forcedSettlement !== true; }

function activeTraceChildren(state) { return [...state.children.entries()].filter(([, child]) => traceChildIsActive(child)); }

function activeTraceChild(state) { return activeTraceChildren(state).length > 0; }

function expectedTraceChildStep(label) {
  if (label === "critic") return "critic";
  if (TRACE_PREFLIGHT_CHILD_SET.has(label)) return "preflight";
  fail("child label is outside the fixed debug-run binding");
}

function requireBoundTraceChild(state, label, event, { active = false } = {}) {
  if (state.currentStep !== expectedTraceChildStep(label)) fail(`${event} child label is outside its bound step`);
  const child = state.children.get(label);
  if (!child || (active && !traceChildIsActive(child))) fail(`${event} lacks its active bound child`);
  return child;
}

function requireOneActiveTraceChild(state, event, { criticOnly = false } = {}) {
  const active = activeTraceChildren(state);
  if (active.length !== 1) fail(`${event} requires exactly one active bound child`);
  const [label, child] = active[0];
  if (state.currentStep !== expectedTraceChildStep(label) || (criticOnly && label !== "critic")) fail(`${event} is outside its active child step`);
  return { label, child };
}

function requireActiveTraceRun(state, event) {
  if (state.phase !== "running") fail(`${event} is outside the active run`);
}

export function applyTraceTransition(state, event, payload) {
  if (state.phase === "finalized") fail("trace contains an event after finalization");
  if (event === "trace.opened") {
    if (state.phase !== "initial") fail("trace.opened is duplicated or out of order");
    state.phase = "opened";
    return;
  }
  if (event === "run.started") {
    if (state.phase !== "opened") fail("run.started must occur exactly once after trace.opened");
    state.phase = "running";
    return;
  }
  if (event === "run.completed" || event === "run.failed") {
    if (event === "run.completed") requireActiveTraceRun(state, event);
    else if (state.phase !== "awaiting-run-failure") fail("run.failed requires an exact failed-step prefix");
    if (state.currentStep !== null) fail("run cannot terminate with an active step");
    if ([...state.children.values()].some((child) => child.phase === "requested" || traceChildBlocksFailure(child))) fail("run cannot terminate before every child closes or reaches forced settlement");
    if ([...state.children.values()].some((child) => child.pendingSignal !== null)) fail("run cannot terminate with an unresolved child signal request");
    if ([...state.leases.values()].some((lease) => lease === "expired" || lease === "signaling")) fail("run cannot terminate before an expired lease signal resolves");
    if (!["initial", "closed", "error"].includes(state.stdin)) fail("run cannot terminate before stdin closes or fails");
    if (event === "run.completed" && (state.failedStep !== null || state.nextStep !== CODEX_CRITIC_TRACE_STEPS.length || state.resultCount !== 1)) fail("run.completed requires the complete fixed debug-run lifecycle");
    state.terminal = { outcome: event === "run.completed" ? "completed" : "failed", cause: payload.cause };
    state.phase = "terminal";
    return;
  }
  if (event === "trace.finalized") {
    if (state.phase !== "terminal" || state.terminal === null) fail("trace.finalized requires exactly one run terminal");
    if (payload.outcome !== state.terminal.outcome || payload.cause !== state.terminal.cause) fail("trace final outcome or cause disagrees with the run terminal");
    state.phase = "finalized";
    return;
  }
  requireActiveTraceRun(state, event);
  if (event.startsWith("step.")) {
    const stepIndex = CODEX_CRITIC_TRACE_STEPS.indexOf(payload.step);
    if (event === "step.started") {
      if (state.currentStep !== null || stepIndex !== state.nextStep) fail("trace step start is duplicated, overlapping, skipped or out of fixed order");
      state.currentStep = payload.step;
    } else {
      if (state.currentStep !== payload.step) fail("trace step terminal lacks its matching start");
      const blockingChild = activeTraceChildren(state).some(([, child]) => event === "step.completed" || traceChildBlocksFailure(child));
      if (blockingChild || [...state.children.values()].some((child) => child.phase === "requested")) fail("trace step cannot terminate with an active child");
      if (payload.step === "preflight" && event === "step.completed") {
        if (TRACE_PREFLIGHT_CHILD_LABELS.some((label) => state.children.get(label)?.phase !== "closed" || state.children.get(label)?.spawned !== true)) fail("preflight completion requires its exact three-child cardinality");
        if (TRACE_PREFLIGHT_CHILD_LABELS.some((label) => state.leases.get(label) !== "armed")) fail("preflight completion requires exactly one armed lease for each child");
      }
      if (payload.step === "critic" && event === "step.completed") {
        const critic = state.children.get("critic");
        if (critic?.phase !== "closed" || critic.spawned !== true || state.stdin !== "closed") fail("critic completion requires exactly one closed critic child and stdin");
        if (state.leases.get("critic") !== "armed") fail("critic completion requires exactly one armed critic lease");
      }
      if (payload.step === "result" && state.resultCount !== 1) fail("result step requires exactly one result.observed event");
      if (event === "step.completed" && state.failureObservedStep === payload.step) fail("a step with a closed failure event must end with step.failed");
      state.currentStep = null;
      state.nextStep = stepIndex + 1;
      if (event === "step.failed") {
        state.failedStep = payload.step;
        state.phase = "awaiting-run-failure";
      }
    }
    return;
  }
  if (event === "child.spawn-requested") {
    if (state.currentStep !== expectedTraceChildStep(payload.label)) fail("child spawn request is outside its bound step");
    if (state.children.has(payload.label)) fail("child spawn request is duplicated");
    if (activeTraceChild(state) || [...state.children.values()].some((child) => child.phase === "requested")) fail("child spawn requests must be serial and cardinality-bound");
    state.children.set(payload.label, { phase: "requested", pendingSignal: null, spawned: false, forcedSettlement: false });
    return;
  }
  if (event === "child.spawned" || event === "child.spawn-failed") {
    const child = requireBoundTraceChild(state, payload.label, event);
    if (child?.phase !== "requested") fail(`${event} lacks its spawn request`);
    child.phase = event === "child.spawned" ? "spawned" : "failed";
    child.spawned = event === "child.spawned";
    if (event === "child.spawn-failed") state.failureObservedStep = state.currentStep;
    return;
  }
  if (event === "child.exit") {
    const child = requireBoundTraceChild(state, payload.label, event);
    if (!child || !["spawned", "errored"].includes(child.phase)) fail("child.exit lacks one live spawned child");
    child.phase = "exited";
    return;
  }
  if (event === "child.error") {
    const child = requireBoundTraceChild(state, payload.label, event);
    if (!child || child.phase !== "spawned") fail("child.error lacks one spawned child or is duplicated");
    child.phase = "errored";
    state.failureObservedStep = state.currentStep;
    return;
  }
  if (event === "child.close") {
    const child = requireBoundTraceChild(state, payload.label, event);
    if (!child || !["exited", "errored"].includes(child.phase)) fail("child.close must follow child.exit or child.error");
    if (state.leases.get(payload.label) === undefined && state.failureObservedStep !== state.currentStep) fail("completed child requires exactly one armed lease");
    child.phase = "closed";
    return;
  }
  if (event === "child.signal-requested") {
    const child = requireBoundTraceChild(state, payload.label, event);
    if (!child || !["spawned", "errored", "exited", "closed"].includes(child.phase) || child.pendingSignal !== null) fail("child signal request is out of order");
    child.pendingSignal = payload.signal;
    if (state.leases.get(payload.label) === "expired") state.leases.set(payload.label, "signaling");
    return;
  }
  if (event === "child.signal-result") {
    const child = requireBoundTraceChild(state, payload.label, event);
    if (!child || child.pendingSignal !== payload.signal) fail("child signal result lacks its matching request");
    child.pendingSignal = null;
    if (state.leases.get(payload.label) === "signaling") state.leases.set(payload.label, "handled");
    return;
  }
  if (event === "child.force-settled") {
    const child = requireBoundTraceChild(state, payload.label, event, { active: true });
    if (state.leases.get(payload.label) !== "handled" || child.pendingSignal !== null || child.forcedSettlement) fail("forced settlement lacks completed hard-lease evidence");
    child.forcedSettlement = true;
    return;
  }
  if (event === "stdin.write-requested") {
    requireOneActiveTraceChild(state, event, { criticOnly: true });
    if (state.stdin !== "initial") fail("stdin write request is out of order");
    state.stdin = "requested";
    return;
  }
  if (event === "stdin.write-accepted") {
    requireOneActiveTraceChild(state, event, { criticOnly: true });
    if (state.stdin !== "requested") fail("stdin write acceptance lacks its request");
    state.stdin = "accepted";
    return;
  }
  if (event === "stdin.end-requested") {
    requireOneActiveTraceChild(state, event, { criticOnly: true });
    if (state.stdin !== "accepted") fail("stdin end request lacks an accepted write");
    state.stdin = "ending";
    return;
  }
  if (event === "stdin.closed") {
    requireOneActiveTraceChild(state, event, { criticOnly: true });
    if (state.stdin !== "ending") fail("stdin close is out of order");
    state.stdin = "closed";
    return;
  }
  if (event === "stdin.error") {
    requireOneActiveTraceChild(state, event, { criticOnly: true });
    if (!["requested", "accepted", "ending"].includes(state.stdin)) fail("stdin error is out of order");
    state.stdin = "error";
    state.failureObservedStep = state.currentStep;
    return;
  }
  if (event === "stream.chunk" || event === "stream.jsonl-event" || event === "stream.diagnostic" || event === "stream.error" || event === "process.sample") {
    requireOneActiveTraceChild(state, event);
    if (event === "stream.error") state.failureObservedStep = state.currentStep;
    return;
  }
  if (event.startsWith("lease.")) {
    const child = requireBoundTraceChild(state, payload.label, event, { active: true });
    const lease = state.leases.get(payload.label) ?? "initial";
    if (event === "lease.armed") {
      if (lease !== "initial") fail("lease arm is duplicated");
      state.leases.set(payload.label, "armed");
    } else if (event === "lease.heartbeat") {
      if (lease !== "armed") fail("lease heartbeat is outside an armed lease");
    } else {
      if (lease !== "armed") fail("lease expiry is outside an armed lease");
      state.leases.set(payload.label, "expired");
      state.failureObservedStep = state.currentStep;
    }
    return;
  }
  if (event === "result.observed") {
    if (state.currentStep !== "result" || state.resultCount !== 0) fail("result.observed must occur exactly once inside the result step");
    state.resultCount = 1;
    if (!payload.present) state.failureObservedStep = state.currentStep;
    return;
  }
  fail("trace event has no lifecycle transition");
}

function traceStatBigInt(value) { return typeof value === "bigint" ? value : BigInt(value); }

function traceStatSize(info) {
  const size = Number(info.size);
  if (!Number.isSafeInteger(size) || size < 0) fail("trace size is outside the safe bound");
  return size;
}

function traceStatNanoseconds(info, key) {
  const nanoseconds = info[`${key}Ns`];
  if (typeof nanoseconds === "bigint") return nanoseconds.toString();
  const milliseconds = info[`${key}Ms`];
  if (typeof milliseconds !== "number" || !Number.isFinite(milliseconds) || milliseconds < 0) fail(`trace ${key} time is unavailable`);
  return BigInt(Math.trunc(milliseconds * 1_000_000)).toString();
}

function traceBinding(info) {
  return Object.freeze({
    dev: String(info.dev),
    ino: String(info.ino),
    birthtimeNs: traceStatNanoseconds(info, "birthtime"),
  });
}

function sameTraceBinding(left, right) {
  return left?.dev === right?.dev
    && left?.ino === right?.ino
    && left?.birthtimeNs === right?.birthtimeNs;
}

export function traceFinalizedIdentity(info, rootSha256) {
  assertTraceSha256(rootSha256, "trace finalized root");
  return Object.freeze({
    ...traceBinding(info),
    ctimeNs: traceStatNanoseconds(info, "ctime"),
    mtimeNs: traceStatNanoseconds(info, "mtime"),
    size: traceStatSize(info),
    rootSha256,
  });
}

export function sameTraceFinalizedIdentity(left, right) {
  return left?.dev === right?.dev
    && left?.ino === right?.ino
    && left?.birthtimeNs === right?.birthtimeNs
    && left?.ctimeNs === right?.ctimeNs
    && left?.mtimeNs === right?.mtimeNs
    && left?.size === right?.size
    && left?.rootSha256 === right?.rootSha256;
}

export function validateTraceStat(info, expectedBinding = null) {
  if (!info.isFile()) fail("trace target is not a regular file");
  if ((traceStatBigInt(info.mode) & 0o777n) !== 0o600n) fail("trace target mode is not 0600");
  if (traceStatBigInt(info.nlink) !== 1n) fail("trace target link count is not one");
  const binding = traceBinding(info);
  if (expectedBinding && !sameTraceBinding(binding, expectedBinding)) fail("trace device/inode binding changed");
  return Object.freeze({ binding, size: traceStatSize(info) });
}

export function traceIo(overrides = {}) {
  return Object.freeze({ open: overrides.open ?? open, lstat: overrides.lstat ?? lstat, realpath: overrides.realpath ?? realpath });
}

export async function canonicalTraceRoot(value, label, io) {
  assertAbsolute(value, label);
  const resolved = path.resolve(value);
  let canonicalRoot;
  try { canonicalRoot = await io.realpath(resolved); }
  catch (error) { throw new Error(`${label} must exist for trace exclusion`, { cause: error }); }
  return canonicalRoot;
}
