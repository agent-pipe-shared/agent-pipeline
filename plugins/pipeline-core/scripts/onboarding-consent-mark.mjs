#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";

import {
  onboardingConsentQuestion,
  ONBOARDING_CONSENT_COVERED_STEPS,
  ONBOARDING_CONSENT_MARK_SCHEMA_V1,
  ONBOARDING_CONSENT_MARK_SCHEMA_V2,
  ONBOARDING_CONSENT_NOT_COVERED,
  ONBOARDING_CONSENT_QUOTE_MAX,
} from "../lib/onboarding-consent-scope.mjs";

// G20-45: the record is schema v2 -- it additionally carries the scope the question named and a bounded verbatim quote of
// the user's answer. A v1 record (no scope) stays readable (lib/onboarding-consent-scope.mjs) but covers nothing.
export const ONBOARDING_CONSENT_MARK_SCHEMA = ONBOARDING_CONSENT_MARK_SCHEMA_V2;
export { ONBOARDING_CONSENT_MARK_SCHEMA_V1 };

export function onboardingConsentMarkerPath(rootDir, sessionId) {
  if (typeof rootDir !== "string" || typeof sessionId !== "string" || sessionId === "") {
    throw new Error("rootDir and a non-empty sessionId are required");
  }
  return join(resolve(rootDir), ".claude", `.pipeline-install-consent-${sessionId}.json`);
}

function writeAtomic(path, bytes) {
  const parent = dirname(path);
  mkdirSync(parent, { recursive: true });
  const temporary = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  const fd = openSync(temporary, "wx", 0o600);
  try {
    writeFileSync(fd, bytes);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
}

function boundedQuote(quote) {
  if (typeof quote !== "string") return null;
  const flat = quote.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim();
  return flat === "" ? null : Array.from(flat).slice(0, ONBOARDING_CONSENT_QUOTE_MAX).join("");
}

const sameList = (held, expected) => Array.isArray(held) && held.length === expected.length && held.every((entry, index) => entry === expected[index]);

/** C72b O1: the stored record when it already says exactly this consent (same session, answer and current scope lists), else null (absent, corrupt, v1, drifted scope or another answer: all written again). */
function recordedSameConsent(markerPath, sessionId, answer, scope, notCovered) {
  let held;
  try { held = JSON.parse(readFileSync(markerPath, "utf8")); } catch { return null; }
  return held !== null && typeof held === "object"
    && held.schema === ONBOARDING_CONSENT_MARK_SCHEMA && held.sessionId === sessionId && held.answer === answer
    && typeof held.recordedAt === "string" && (held.quote === null || typeof held.quote === "string")
    && sameList(held.scope, scope) && sameList(held.notCovered, notCovered)
    ? held : null;
}

export function recordOnboardingConsent(rootDir, sessionId, answer, now = new Date().toISOString(), quote = null) {
  if (answer !== "yes" && answer !== "no") throw new Error("answer must be yes or no");
  const markerPath = onboardingConsentMarkerPath(rootDir, sessionId);
  // A "no" covers nothing; a "yes" covers exactly the steps the question named.
  const scope = answer === "yes" ? ONBOARDING_CONSENT_COVERED_STEPS.map((step) => step.id) : [];
  const notCovered = answer === "yes" ? ONBOARDING_CONSENT_NOT_COVERED.map((step) => step.id) : [];
  // C72b O1 (AGY ran the record command twice): the same consent again writes nothing and keeps the original recordedAt and quote.
  const already = recordedSameConsent(markerPath, sessionId, answer, scope, notCovered);
  if (already !== null) return { markerPath, record: already, alreadyRecorded: true };
  const record = {
    schema: ONBOARDING_CONSENT_MARK_SCHEMA,
    sessionId,
    answer,
    recordedAt: now,
    scope,
    notCovered,
    quote: boundedQuote(quote),
  };
  writeAtomic(markerPath, `${JSON.stringify(record)}\n`);
  return { markerPath, record };
}

export const FOLDER_DECLINE_QUOTE_PLACEHOLDER = "<the-user-answer-verbatim>";

/**
 * C73 S12 (AC-264): the user's decline of a folder that never enrolled. Recorded ONCE through the governance scope's own decline decision (cleanOnly), so
 * the next preflight reports `declined` and every runner's start hint stays silent instead of asking again. Never without the user's own words (a
 * `--quote` that is empty or still the placeholder is refused), never over an enrolled root or any legacy enrollment signal (the scope refuses), and no
 * file is written into the folder: a `.claude/` file would make a later onboarding of the same folder read as partial. The words are kept in the record's `by`.
 */
export async function recordFolderDecline(rootDir, sessionId, quote, { now = new Date().toISOString(), scopeLib = null } = {}) {
  const words = boundedQuote(quote);
  if (words === null || words === FOLDER_DECLINE_QUOTE_PLACEHOLDER) throw new Error("a decline of the folder needs the user's own answer, verbatim, in --quote (not the placeholder)");
  const scope = scopeLib ?? await import("../lib/governance-scope.mjs");
  const root = resolve(rootDir);
  const record = { schema: ONBOARDING_CONSENT_MARK_SCHEMA, sessionId, answer: "no", recordedAt: now, scope: [], notCovered: [], quote: words, folder: "declined" };
  const observed = scope.observeGovernanceScope({ rootDir: root });
  if (observed.state === "declined") return { record, alreadyRecorded: true };
  if (observed.state !== "inactive" || observed.hintAllowed !== true) throw new Error(`a decline is recorded only for a folder that never enrolled (governance scope: ${observed.state}); nothing was written`);
  const by = `user-declined-onboarding: "${Array.from(words).slice(0, 160).join("")}"`;
  const plan = scope.planGovernanceScopeDecision({ rootDir: root, decision: "decline", by, cleanOnly: true });
  const applied = scope.applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 });
  if (applied.state !== "declined") throw new Error("the decline was not read back as declined; nothing further was written");
  return { record };
}

// C72b O1 (Codex 070_15 line ~120, AGY lines 11-34): after the activation restart the next session verified the activated state and then repeated the
// whole preflight and onboarding inspection (about 3 minutes measured). The activation leaves this resume record in the repository's private onboarding
// state; the next onboarding-init reads it, still runs its one inspect anchor, and only then tells the agent what it need not repeat. Bound to the
// root, the runner and (Codex) the restart barrier; short-lived; it never holds a launch ticket or token and is not authority: unreadable, expired or
// mismatched means the full path.
export const ACTIVATION_RESUME_SCHEMA = "pipeline.onboarding-activation-resume.v1";
export const ACTIVATION_RESUME_TTL_MS = 60 * 60 * 1000;
const ACTIVATION_RESUME_FILE = "activation-resume.json";
const ACTIVATION_RESUME_KEYS = ["activatedAt", "barrierSha256", "expiresAt", "root", "runner", "schema"].join("|");
const ACTIVATION_RESUME_RUNNERS = new Set(["codex", "antigravity"]);
const ACTIVATION_RESUME_FUTURE_SKEW_MS = 5 * 60 * 1000;

/**
 * The repository's private Git-side state folder (`.git/agent-pipeline`, where the first-answer receipt and the launch tickets live), only for a plain checkout whose `.git` is a real
 * directory: a linked worktree, a missing or a non-directory `.git` throws, so no record is written or read there (the full path runs) and no Git control directory is ever created.
 */
function activationResumeDirectory(root) {
  const dotGit = join(root, ".git");
  const stat = lstatSync(dotGit);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("no plain Git control directory");
  return join(dotGit, "agent-pipeline");
}

/** Never throws. `{ ok: true, path, record }` or `{ ok: false, code }`; a repository without Git control is never given one. */
export function writeActivationResume({ rootDir, runner, barrierSha256 = null, now = Date.now() } = {}) {
  try {
    if (!ACTIVATION_RESUME_RUNNERS.has(runner)) return { ok: false, code: "ACTIVATION-RESUME-RUNNER" };
    if (barrierSha256 !== null && !/^[a-f0-9]{64}$/u.test(String(barrierSha256))) return { ok: false, code: "ACTIVATION-RESUME-BARRIER" };
    const root = realpathSync(rootDir);
    const directory = activationResumeDirectory(root);
    // The private root is created only where the platform needs no ACL hardening (the Windows hardening lives in a library this script does not import).
    if (!existsSync(directory)) {
      if (process.platform === "win32") return { ok: false, code: "ACTIVATION-RESUME-PRIVATE-ROOT" };
      mkdirSync(directory, { mode: 0o700 });
    }
    const path = join(directory, ACTIVATION_RESUME_FILE);
    const record = {
      schema: ACTIVATION_RESUME_SCHEMA, runner, root, barrierSha256,
      activatedAt: new Date(now).toISOString(), expiresAt: new Date(now + ACTIVATION_RESUME_TTL_MS).toISOString(),
    };
    writeAtomic(path, `${JSON.stringify(record)}\n`);
    return { ok: true, path, record };
  } catch {
    return { ok: false, code: "ACTIVATION-RESUME-WRITE-UNAVAILABLE" };
  }
}

/** Never throws. `{ status: "absent" | "invalid" | "mismatch" | "expired" | "valid", record? }`; only `valid` may shorten anything. */
export function readActivationResume({ rootDir, runner, now = Date.now() } = {}) {
  let root; let path;
  try {
    root = realpathSync(rootDir);
    path = join(activationResumeDirectory(root), ACTIVATION_RESUME_FILE);
    if (!existsSync(path)) return { status: "absent" };
  } catch { return { status: "absent" }; }
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 4096) return { status: "invalid" };
    const record = JSON.parse(readFileSync(path, "utf8"));
    if (record === null || typeof record !== "object" || Array.isArray(record) || Object.keys(record).sort().join("|") !== ACTIVATION_RESUME_KEYS
      || record.schema !== ACTIVATION_RESUME_SCHEMA || !ACTIVATION_RESUME_RUNNERS.has(record.runner)
      || (record.barrierSha256 !== null && !/^[a-f0-9]{64}$/u.test(String(record.barrierSha256)))) return { status: "invalid" };
    const activated = Date.parse(record.activatedAt);
    const expires = Date.parse(record.expiresAt);
    if (!Number.isFinite(activated) || !Number.isFinite(expires) || new Date(activated).toISOString() !== record.activatedAt
      || expires - activated !== ACTIVATION_RESUME_TTL_MS || activated > now + ACTIVATION_RESUME_FUTURE_SKEW_MS) return { status: "invalid" };
    if (record.runner !== runner || record.root !== root) return { status: "mismatch" };
    return now >= expires ? { status: "expired" } : { status: "valid", record };
  } catch { return { status: "invalid" }; }
}

/**
 * C74 W4a (AC-264, S12 follow-up): the route back after a decline, printed WITH the decline record (never stored in it) because the declined preflight carries no
 * question and no action. Only the user's own later request starts it; it is the ordinary onboarding start (onboarding-init re-enrolls a declined folder that has no
 * enrollment history) followed by the same consent question and the same yes record as a first start. Nothing here lowers or widens what the consent covers.
 */
export function declineReopenRoute(rootDir) {
  const root = resolve(rootDir);
  const here = dirname(fileURLToPath(import.meta.url));
  return {
    when: "only the user's own later request to use the Pipeline in this folder; never offered, repeated or suggested by the agent",
    startAction: { kind: "command", executable: process.execPath, argv: [join(here, "onboarding-init.mjs"), "--root", root], mutation: true, requiresConfirmation: false, executionBoundary: "host" },
    consentQuestion: onboardingConsentQuestion(),
    consentRecordAction: { kind: "command", executable: process.execPath, argv: [join(here, "onboarding-consent-mark.mjs"), "record", "--root", root, "--session-id", "onboarding", "--answer", "yes", "--quote", "<the-user-answer-verbatim>"], mutation: true, requiresConfirmation: false, executionBoundary: "host" },
    guidance: "Run startAction, relay consentQuestion.textByLanguage for the user's language (consentQuestion.text when it has no entry) verbatim as the only question, then record the user's yes with consentRecordAction once the first onboarding apply has completed.",
  };
}

function parseArgs(argv) {
  if (argv[0] !== "record") throw new Error("usage: record --root <root> --session-id <id> --answer yes|no [--quote <the user's answer, verbatim>]");
  const values = {};
  for (let index = 1; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value === undefined) throw new Error("invalid arguments");
    values[key.slice(2)] = value;
  }
  if (!values.root || !values["session-id"] || !values.answer) throw new Error("missing required argument");
  return values;
}

if (isDirectInvocation(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    // C73 S12: `--answer no` WITH the user's words declines the folder (governance scope); without words it keeps writing the session marker the guard's own
    // refusal text names (`--answer no`, no quote), which never declines anything.
    const result = args.answer === "no" && boundedQuote(args.quote) !== null
      ? await recordFolderDecline(args.root, args["session-id"], args.quote)
      : recordOnboardingConsent(args.root, args["session-id"], args.answer, undefined, args.quote);
    // C72b O1: the stored record is printed either way; the second identical run adds the one key `alreadyRecorded` and a plain stderr line.
    const printed = result.alreadyRecorded === true ? { ...result.record, alreadyRecorded: true } : { ...result.record };
    if (printed.folder === "declined") printed.reopen = declineReopenRoute(args.root);
    process.stdout.write(`${JSON.stringify(printed)}\n`);
    if (result.alreadyRecorded === true) process.stderr.write("onboarding consent already recorded; nothing was written\n");
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
