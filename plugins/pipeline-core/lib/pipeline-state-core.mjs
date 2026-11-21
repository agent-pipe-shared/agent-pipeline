// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-core" (layer 0), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LEGACY_STATE, NEUTRAL_STATE, resolveProjectAuthorityPaths, validatePortablePipelineState } from "./project-authority.mjs";

export const SCHEMA_ID = "pipeline.state.v0";

/** Resolves the target project dir: $CLAUDE_PROJECT_DIR, else process.cwd(). */
export function projectDir() {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

/** Path to the state file under a given project dir. */
export function statePath(dir = projectDir()) {
  const authority = resolveProjectAuthorityPaths({ rootDir: dir });
  if (authority.status === "ready") return join(dir, authority.state);
  const neutral = join(dir, NEUTRAL_STATE);
  const legacy = join(dir, LEGACY_STATE);
  if (existsSync(neutral) || !existsSync(legacy)) return neutral;
  return legacy;
}

/**
 * Reads the state file. Never throws.
 * Returns one of:
 *   { status: "absent" }
 *   { status: "ok", state }
 *   { status: "malformed", error: "<English reason>" }
 */
export function readState(dir = projectDir()) {
  const p = statePath(dir);
  let raw;
  try {
    raw = readFileSync(p, "utf8");
  } catch {
    return { status: "absent" };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return { status: "malformed", error: `invalid JSON (${e.message})` };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { status: "malformed", error: "content is not a top-level JSON object" };
  }
  if (parsed.schema !== undefined && parsed.schema !== SCHEMA_ID) {
    return { status: "malformed", error: `unknown schema "${parsed.schema}" (expected "${SCHEMA_ID}")` };
  }
  if (p === join(dir, NEUTRAL_STATE)) {
    const portability = validatePortablePipelineState(parsed);
    if (!portability.ok) {
      return { status: "malformed", error: `${portability.code}: ${portability.reason}` };
    }
  }
  return { status: "ok", state: parsed };
}

// NVA-CF-VERIFYDEADLOCK (backlog: pipeline.verify-contract-fails-until-configured-
// but-gs-10-blocks-configuring-it). GS-10 (guard-gate-strength.mjs) refuses any
// Edit/Write/Bash write to `project/pipeline.json` -- the file the onboarding seed
// (`UNCONFIGURED_VERIFY`, project-onboarding-v3.mjs) intentionally leaves failing
// until a real verify command replaces it. Nothing sanctioned let an agent make
// that replacement, so two independent 2026-08-29 greenfield sessions fell back to
// a human `git commit --no-verify` bypass. PO decision: fix it the same way the
// sibling trust-anchor deadlock was fixed -- write the real value as part of the
// SAME transaction that unlocks the next stage, here `set-phase --phase
// implementation`, which is the one sanctioned CLI mutation, not a raw Edit/Write
// tool call, so it is not itself subject to the GS-10 PreToolUse hook.
//
// The exact substring `UNCONFIGURED_VERIFY` (project-onboarding-v3.mjs) always
// carries in its seeded placeholder message. push-gate-satisfiability.mjs already
// does this exact substring match in `checkVerifyContractConfigured()`, but that
// function is not imported here: push-gate-satisfiability.mjs imports
// push-prepare.mjs, which imports `run` FROM this file, so importing back from
// push-gate-satisfiability.mjs would be circular. This is a narrow, deliberate
// mirror of that same documented, stable-wording rationale, not a re-derivation.
const UNCONFIGURED_VERIFY_MARKER = "the verify contract of this project is not configured";

/**
 * One raw-value classifier for the writer, inspect route and lifecycle guard.
 * Keeping the placeholder marker here prevents the guard from admitting a value
 * the writer immediately refuses (or maintaining a second marker that can drift).
 */
export function classifyVerifyCommand(command) {
  if (typeof command !== "string" || command.trim() === "") return "baseline-only";
  return command.includes(UNCONFIGURED_VERIFY_MARKER) ? "baseline-only" : "configured";
}

// ADR-0108 (candidate 33, trust-anchor slice 5): three pure functions that the push challenge in lib/pipeline-state-authority-core.mjs and
// scripts/pipeline-state.mjs both call. They moved here from that script line for line, and it binds them back by name.

// Closed persisted encodings and their digests intentionally retain this
// stricter token alphabet. Structural readback comparison belongs in sameJson.
export function canonicalJson(value) {
  if (value === null) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("unsafe number");
    return String(value);
  }
  if (typeof value === "string") {
    if (!/^[A-Za-z0-9$][A-Za-z0-9._:/$-]{0,511}$/.test(value)) throw new Error("unsafe string");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value === null || typeof value !== "object") throw new Error("unsupported value");
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

/** Closed parser for commands whose entire argument surface is part of their CAS tuple. */
export function parseExactFlags(argv, names) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (typeof raw !== "string" || !raw.startsWith("--")) return { ok: false };
    const name = raw.slice(2);
    const value = argv[i + 1];
    if (!names.has(name) || Object.prototype.hasOwnProperty.call(out, name)
      || value === undefined || (typeof value === "string" && value.startsWith("--"))) return { ok: false };
    out[name] = value;
    i++;
  }
  return Object.keys(out).length === names.size ? { ok: true, value: out } : { ok: false };
}

export function isBlank(v) {
  return v === undefined || v === null || String(v).trim() === "";
}
