// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-cli-support" (layer 0), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { observeCodexOnboardingCapabilities } from "../lib/codex-onboarding-capabilities.mjs";
import { resolveInitialAnswersState } from "../lib/onboarding-initial-answers-state.mjs";
import { resolveActiveRunner } from "./pipeline-start-preflight.mjs";
import { readIntakeMaterialReference } from "../lib/intake-material-reference.mjs";
import { CLAUDE_INTAKE_PROMPT_REFERENCE_SCHEMA, readClaudeIntakePromptCapture, INTAKE_TEXT_FILE_POINTER } from "../lib/claude-intake-prompt-capture.mjs";
import { CLAUDE_INITIAL_PROMPT_REFERENCE_SCHEMA, readClaudeInitialPromptPointerAfterConsent } from "../lib/claude-initial-prompt-pointer.mjs";
import { assertIntakeCaptureReferenceLifetime } from "../lib/onboarding-continuity.mjs";
import { PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA } from "../lib/project-onboarding-v3.mjs";
import { ONBOARDING_SUBCOMMANDS } from "../lib/onboarding-argv-shapes.mjs";

export function laterIntakeLanguageAudit(root, repositoryCapability, intakeLanguage) {
  if (!["de", "en"].includes(intakeLanguage)) return null;
  try {
    const physicalRoot = resolve(root);
    const path = resolveInitialAnswersState(physicalRoot, repositoryCapability).receipt;
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 4096) return null;
    const first = JSON.parse(readFileSync(path, "utf8"));
    if (first?.schema !== PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA
      || first.root !== physicalRoot || !["de", "en"].includes(first.language)
      || first.language === intakeLanguage) return null;
    return {
      schema: "pipeline.onboarding-language-decision.v1",
      status: "later-intake-supersedes-initial",
      initialLanguage: first.language,
      intakeLanguage,
    };
  } catch { return null; }
}

const PRIVATE_INTAKE_COMMANDS = new Set([
  "intake-consent-apply", "intake-capture-apply", "intake-design-questions-apply",
  "intake-design-questions-replace", "intake-generate-plan", "intake-generate-apply",
  "bootstrap-bind-plan", "bootstrap-bind-apply",
  "intake-spec-marker-plan", "intake-spec-marker-apply",
]);

export function privateIntakeRepositoryCapability(options, deps) {
  if (!PRIVATE_INTAKE_COMMANDS.has(options.command)) return null;
  const observe = deps?.observeCodexOnboardingCapabilities ?? observeCodexOnboardingCapabilities;
  const result = observe({ rootDir: options.root, intent: "onboarding" });
  if (result?.mode !== "local" && result?.mode !== "host-managed") {
    throw Object.assign(new Error("private onboarding state requires a supported repository capability"),
      { code: "INTAKE-REPOSITORY-CAPABILITY-UNAVAILABLE" });
  }
  return result.mode;
}

/**
 * NVA-INTAKEARGV-1: resolve one PO material-input chunk from one explicit route.
 * `--text` carries the value inline. `--text-file` reads it from a file, and is the only way a
 * real design document can reach the intake at all: the closed Pipeline shell grammar refuses
 * any command text containing a newline, while this very input is declared multi-line prose by
 * intakeCaptureAction() itself (`singleLine: false`). Measured 2026-08-27 on a Codex greenfield
 * run -- the PO's design document could not be passed, in any quoting.
 *
 * The file must physically resolve INSIDE the project root. A capture is repository-scoped material, and
 * reading an arbitrary host path on the strength of a relative-looking argument is exactly the
 * shape the containment rules exist to refuse; `scratch/` is the intended home for it and is
 * inside the root. An existing in-repo document may be referenced directly with its SHA-256;
 * no extra scratch copy or repeated chat output is needed. Chat-turn references are explicitly
 * unavailable until each host supplies a trusted capture contract. Returns `options.text`
 * untouched when no file route was used, so
 * applyOnboardingIntakeCapture's own non-empty validation stays the single authority on an
 * absent or empty value.
 *
 * NVA-V10B-INTAKEONEROUND: shared unchanged by both intake-capture-apply (where at least one
 * of the two is required) and intake-consent-apply (where both are optional and may be
 * omitted entirely) -- resolution and the "never both" caller-error check are identical for
 * either caller, so this stays the one place that owns them.
 */
export function resolveIntakeCaptureText(options) {
  return resolveIntakeCaptureInput(options).text;
}

// ALF-C-P19-09B: same resolution, plus the parsed host chat-turn reference (null on the
// inline/file routes) so intake-capture-apply can bind the reference into the checkpoint entry.
export function resolveIntakeCaptureInput(options) {
  if ([options.text, options.textFile, options.textTurnRef].filter((value) => value !== undefined).length > 1) {
    const conflict = new Error(`accepts exactly one of --text, --text-file, or --text-turn-ref. ${INTAKE_TEXT_FILE_POINTER}`);
    conflict.code = "INTAKE-CAPTURE-TEXT-AMBIGUOUS";
    throw conflict;
  }
  if (options.textTurnRef !== undefined) {
    let reference;
    try { reference = JSON.parse(options.textTurnRef); }
    catch { throw Object.assign(new Error("--text-turn-ref requires one closed Claude prompt reference JSON object"), { code: "INTAKE-CHAT-TURN-REFERENCE-INVALID" }); }
    if (reference === null || typeof reference !== "object" || Array.isArray(reference)) {
      throw Object.assign(new Error("--text-turn-ref requires one closed Claude prompt reference JSON object"), { code: "INTAKE-CHAT-TURN-REFERENCE-INVALID" });
    }
    let resolved;
    if (reference.schema === CLAUDE_INTAKE_PROMPT_REFERENCE_SCHEMA) {
      // AC-145 A1: refuse an expired/expiry-less/over-long reference before any store access.
      assertIntakeCaptureReferenceLifetime(reference);
      resolved = readClaudeIntakePromptCapture({ rootDir: options.root, sessionId: reference.sessionId, reference });
    } else if (reference.schema === CLAUDE_INITIAL_PROMPT_REFERENCE_SCHEMA) {
      resolved = readClaudeInitialPromptPointerAfterConsent({ rootDir: options.root, sessionId: reference.sessionId, reference });
    } else {
      throw Object.assign(new Error("--text-turn-ref is not a recognized Claude prompt reference"), { code: "INTAKE-CHAT-TURN-REFERENCE-INVALID" });
    }
    if (resolved?.status !== "available" || typeof resolved.text !== "string") {
      const code = typeof resolved?.code === "string" ? resolved.code : "INTAKE-CHAT-TURN-REFERENCE-UNAVAILABLE";
      throw Object.assign(new Error(typeof resolved?.message === "string" ? resolved.message : code), { code });
    }
    return { text: resolved.text, captureReference: reference };
  }
  if (options.textFileSha256 !== undefined && options.textFile === undefined) {
    throw Object.assign(new Error("--text-file-sha256 requires --text-file"), { code: "INTAKE-CAPTURE-TEXT-FILE-DIGEST-WITHOUT-FILE" });
  }
  if (options.textFile === undefined) return { text: options.text, captureReference: null };
  return {
    text: readIntakeMaterialReference({
      rootDir: options.root, filePath: options.textFile, expectedSha256: options.textFileSha256 ?? null,
    }).text,
    captureReference: null,
  };
}

/**
 * `--answers-json` / `--answers-file` for the two design-question commands. Returns the answers
 * text plus, on the file route only, the verified `{sha256, byteLength}`.
 */
export function resolveIntakeAnswers(options) {
  if (options.answersJson !== undefined && options.answersFile !== undefined) {
    throw Object.assign(new Error("accepts exactly one of --answers-json or --answers-file"), { code: "INTAKE-DESIGN-ANSWERS-AMBIGUOUS" });
  }
  if (options.answersFileSha256 !== undefined && options.answersFile === undefined) {
    throw Object.assign(new Error("--answers-file-sha256 requires --answers-file"), { code: "INTAKE-ANSWERS-FILE-DIGEST-WITHOUT-FILE" });
  }
  if (options.answersFile === undefined) return { text: options.answersJson, answersFile: undefined };
  const { text, sha256, byteLength } = readIntakeMaterialReference({
    rootDir: options.root, filePath: options.answersFile, expectedSha256: options.answersFileSha256 ?? null,
    maxBytes: 65536, codeSet: "answers-file",
  });
  return { text, answersFile: { sha256, byteLength } };
}

// NVA-CODEXARGV-1 (backlog: NVA-CODEXARGV-1's own dispatch briefing, 2026-08-27). The exact
// admitted automated argv FLAG SET for the five `mutates: true, automatedArgvShape: null`
// ONBOARDING_SUBCOMMANDS entries whose admission is not the bare "lifecycle" shape
// (intake-consent-apply/intake-capture-apply/intake-design-questions-apply/
// intake-generate-apply/bootstrap-bind-apply -- see the comments beside those five table
// entries above for their individual history). Before this, the flag SET each one admits
// existed only inside guard-lifecycle-ready.mjs's own hand-written matchFlagSpec() calls --
// The argv[0] tokens parse() recognises directly (the compound `kickoff`,
// `kickoff promote`, `adopt-remote` and `continuity` forms are handled by their
// own branches below and synthesize the remaining names in the table).
export const FLAT_COMMANDS = ONBOARDING_SUBCOMMANDS.filter((entry) => entry.flat).map((entry) => entry.name);

// The commands that mutate (accept --activate). Shared between the --activate
// validity check and the exit-status decision below, so the two can never
// silently drift apart: what may write is exactly what the exit code below
// treats as "apply-shaped" (RUNNERNEUT-1 mechanism C).
export const APPLY_SHAPED_COMMANDS = new Set(
  ONBOARDING_SUBCOMMANDS.filter((entry) => entry.mutates).map((entry) => entry.name),
);

// CLI-edge runner resolution -- NOT the reverted library-level default
// (project-onboarding-v3.mjs carries the full history). Deep inside the
// library a `runner` parameter answers "which runner is this project for",
// a fact about the project that a helper must never guess. Here, at the
// process entry point, the question is "which runner is executing this
// process" -- and at exactly this boundary the two questions coincide,
// because the entry point IS the running session. `resolveActiveRunner` is
// imported from pipeline-start-preflight.mjs (the ONE shared implementation,
// backlog: a-po-ceremony-in-the-po-s-own-terminal-resolves-the-wrong-runner.md
// -- a duplicated copy of this expression was the reported defect) rather
// than re-derived here. Unlike preflight's own internal call, this one DOES
// pass `rootDir`/`read`: a genuinely signal-less shell (a PO's own attended
// terminal, exactly the reported incident) then resolves through this
// project's own declared `runners.default` instead of guessing "codex" by
// elimination. A CLI invocation that omits --runner therefore resolves and
// threads this value explicitly -- it never raises and never passes
// `undefined` onward to a library helper.
export function resolveOnboardingCliRunner(env, root, deps) {
  return resolveActiveRunner({ env, rootDir: root, read: deps?.readFileSync ?? readFileSync });
}
