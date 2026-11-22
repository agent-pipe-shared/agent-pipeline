// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-c34-4" (layer 3), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { initialGreenfieldMapTargets } from "./architecture-map-scaffold.mjs";
import { parseArchitectureDesign } from "./architecture-design.mjs";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RUNNERS_WITHOUT_APP_SERVER } from "./codex-onboarding-app-server.mjs";
import { applyOnboardingIntakeCapture, INTAKE_CAPTURE_APPLY_SCHEMA, INTAKE_CONSENT_APPLY_SCHEMA, INTAKE_DESIGN_QUESTIONS_APPLY_SCHEMA, KICKOFF_GOAL_MAX_BYTES, KICKOFF_PROMOTION_PLAN_SCHEMA, planOnboardingBootstrapAcknowledgementChat } from "./onboarding-continuity.mjs";
import { AUTHOR_IDENTITY_FIELD_MAX_BYTES } from "./project-onboarding-v3-author-identity.mjs";
import { CLAUDE_INITIAL_PROMPT_REFERENCE_SCHEMA, readClaudeInitialPromptPointerAfterConsent } from "./claude-initial-prompt-pointer.mjs";
import { CLAUDE_INTAKE_PROMPT_REFERENCE_SCHEMA, readClaudeIntakePromptCapture } from "./claude-intake-prompt-capture.mjs";
import { awaitSignatureFields } from "./signed-proof-wait.mjs";
import { ONBOARDING_SCRIPT, RESTART_EXPECTED_STATUSES, SCHEMA, commandAction, deps, lifecycleArgv, sha256, stable } from "./project-onboarding-v3-core.mjs";
import { PO_AUTHORITY_REBIND_WRITER, PROJECT_ONBOARDING_VERIFY_COMMAND_PLACEHOLDER, persistedPoAuthority } from "./project-onboarding-v3-c34-1.mjs";
import { COPY_COMMAND_MAX_COLUMNS, INTAKE_GIT_AUTHOR_EMAIL_PLACEHOLDER, boundedAssignmentLines, emptyAppServer, lifecycleResult, shellWord, singleQuoted } from "./project-onboarding-v3-c34-3.mjs";

function restartCopyCommands(executable, argv) {
  const [launcher, rootFlag, root, barrierFlag, barrierSha256, activate] = argv;
  if (executable !== "node"
    || rootFlag !== "--root"
    || root !== "."
    || barrierFlag !== "--barrier-sha256"
    || activate !== "--activate"
    || !/^[a-f0-9]{64}$/u.test(barrierSha256)) {
    throw new TypeError("restart action cannot be rendered as a bounded command");
  }
  const posix = [
    ...boundedAssignmentLines("P", launcher),
    ...boundedAssignmentLines("R", root),
    ...boundedAssignmentLines("B", barrierSha256),
    'node "$P" --root "$R" --barrier-sha256 "$B" --activate',
  ];
  const powershell = [
    ...boundedAssignmentLines("$P", launcher, "powershell"),
    ...boundedAssignmentLines("$R", root, "powershell"),
    ...boundedAssignmentLines("$B", barrierSha256, "powershell"),
    "& node $P --root $R --barrier-sha256 $B --activate",
  ];
  const cmd = [
    ...boundedAssignmentLines("P", launcher, "cmd"),
    ...boundedAssignmentLines("R", root, "cmd"),
    ...boundedAssignmentLines("B", barrierSha256, "cmd"),
    'node "%P%" --root "%R%" --barrier-sha256 "%B%" --activate',
  ];
  for (const line of [...posix, ...powershell, ...cmd]) {
    if (line.length > COPY_COMMAND_MAX_COLUMNS) throw new TypeError("copy command line exceeds its bound");
  }
  return {
    maxColumns: COPY_COMMAND_MAX_COLUMNS,
    posix: posix.join("\n"),
    powershell: powershell.join("\n"),
    cmd: cmd.join("\r\n"),
  };
}

/**
 * Bounded, copy-safe rendering of an ALREADY-ASSEMBLED, arbitrary command
 * string -- distinct from restartCopyCommands(), which only ever renders one
 * fixed, validated argv shape. This treats the entire string as ONE opaque
 * bounded value (the same technique restartCopyCommands already uses for its
 * barrier-sha256/root values): it is chunked and quoted by
 * boundedAssignmentLines() without ever re-parsing or re-quoting the
 * command's own internal structure, which is what keeps this correct for a
 * command this function never validated the shape of.
 *
 * A per-shell rendering is `null`, never thrown, when that shell cannot
 * safely represent the value at all (e.g. cmd.exe's SET expands `%`, `!` and
 * other metacharacters, so boundedAssignmentLines() refuses a value
 * containing one; a value containing a line break is unrenderable for every
 * target). Every renderer failure is independent: one shell being
 * unrenderable never blocks the others.
 */
export function boundedOpaqueCopyCommand(command) {
  if (typeof command !== "string" || command.length === 0) {
    throw new TypeError("copy command value must be a non-empty string");
  }
  const bounded = (renderer, name, invocationLine, lineJoin) => {
    try {
      const lines = [...boundedAssignmentLines(name, command, renderer), invocationLine];
      if (!lines.every((line) => line.length <= COPY_COMMAND_MAX_COLUMNS)) return null;
      return lines.join(lineJoin);
    } catch {
      return null;
    }
  };
  return {
    maxColumns: COPY_COMMAND_MAX_COLUMNS,
    posix: bounded("posix", "CMD", 'eval "$CMD"', "\n"),
    powershell: bounded("powershell", "$CMD", "Invoke-Expression $CMD", "\n"),
    cmd: bounded("cmd", "CMD", "%CMD%", "\r\n"),
  };
}

/**
 * Render one exact external command through named shell variables.  This is a
 * deliberately narrow companion to boundedOpaqueCopyCommand(): it exists for
 * attended signing ceremonies, where a human must be able to see (and copy as
 * one block) the key directory, repository and signed digest without
 * transcribing a long path.  `bindings` identifies only argv entries the
 * caller has already classified as literal values; it never parses a command
 * string or accepts shell fragments.
 *
 * cmd.exe is intentionally omitted.  Its expansion rules make a general
 * variable rendering unsafe for arbitrary configured paths; the PO-facing
 * ceremonies always provide the POSIX and PowerShell variants that preserve
 * their exact argv.
 */
export function variableBoundCopyCommand({ executable, argv, bindings, executableName = "NODE_BIN" } = {}) {
  if (typeof executable !== "string" || executable.length === 0 || /[\r\n\0]/u.test(executable)) {
    throw new TypeError("variable copy command executable is invalid");
  }
  if (!Array.isArray(argv) || !argv.every((value) => typeof value === "string" && value.length > 0 && !/[\r\n\0]/u.test(value))) {
    throw new TypeError("variable copy command argv is invalid");
  }
  if (!/^[A-Z][A-Z0-9_]*$/u.test(executableName)) {
    throw new TypeError("variable copy command executableName is invalid");
  }
  if (!Array.isArray(bindings) || bindings.length === 0) {
    throw new TypeError("variable copy command bindings are required");
  }
  const byIndex = new Map();
  for (const binding of bindings) {
    if (!binding || !Number.isInteger(binding.index) || binding.index < 0 || binding.index >= argv.length
      || typeof binding.name !== "string" || !/^[A-Z][A-Z0-9_]*$/u.test(binding.name)
      || byIndex.has(binding.index) || binding.name === executableName
      || [...byIndex.values()].some((entry) => entry.name === binding.name)) {
      throw new TypeError("variable copy command binding is invalid");
    }
    byIndex.set(binding.index, { name: binding.name, value: argv[binding.index] });
  }
  const values = [{ name: executableName, value: executable }, ...[...byIndex.values()]];
  const posixWord = (value, index) => byIndex.has(index) ? `"\${${byIndex.get(index).name}}"` : shellWord(value);
  const posixTokens = [`"\${${executableName}}"`, ...argv.map(posixWord)];
  const posixInvocation = [];
  let current = "";
  for (const token of posixTokens) {
    const proposed = current === "" ? token : `${current} ${token}`;
    if (proposed.length <= COPY_COMMAND_MAX_COLUMNS) {
      current = proposed;
      continue;
    }
    if (current === "" || current.length + 2 > COPY_COMMAND_MAX_COLUMNS || token.length + 2 > COPY_COMMAND_MAX_COLUMNS) {
      throw new TypeError("variable copy command invocation cannot be bounded");
    }
    posixInvocation.push(`${current} \\`);
    current = `  ${token}`;
  }
  if (current !== "") posixInvocation.push(current);
  const posix = [
    ...values.flatMap(({ name, value }) => boundedAssignmentLines(name, value)),
    ...posixInvocation,
  ];
  const powershell = [
    ...values.flatMap(({ name, value }) => boundedAssignmentLines(`$${name}`, value, "powershell")),
    "$ARGS = @("
  ];
  for (let index = 0; index < argv.length; index += 1) {
    const token = byIndex.has(index) ? `$${byIndex.get(index).name}` : singleQuoted(argv[index], true);
    if (`  ${token}`.length > COPY_COMMAND_MAX_COLUMNS) throw new TypeError("variable copy command PowerShell argument cannot be bounded");
    powershell.push(`  ${token}`);
  }
  powershell.push(")", `& $${executableName} @ARGS`);
  if (![...posix, ...powershell].every((line) => line.length <= COPY_COMMAND_MAX_COLUMNS)) {
    throw new TypeError("variable copy command line exceeds its bound");
  }
  return {
    command: [executable, ...argv].map(shellWord).join(" "),
    copyCommand: {
      maxColumns: COPY_COMMAND_MAX_COLUMNS,
      posix: posix.join("\n"),
      powershell: powershell.join("\n"),
      cmd: null,
    },
  };
}

// Same `collect-input` shape as `collectAuthorIdentityAction()`: the operator-
// confirmed continuity repair (`onboarding-continuity.mjs`'s
// `operatorConfirmedContinuity()`) needs a claim this tool can never derive on
// its own -- which feature a mature project's absent `pipeline-state.json`
// belongs to, and where its approved PRD and neighbouring Spec live -- so a
// `status: "operator-authority-required"` repair plan surfaces this ask
// instead of the flat `nextAction: null` every other unrepairable continuity
// shape still returns. Field names mirror `operatorAuthority`'s own closed
// shape (`validateOperatorContinuityAuthority` in onboarding-continuity.mjs)
// exactly, and the CLI accepts them back as --id/--plan-path/--prd-path/
// --spec-path/--language.
export function collectOperatorContinuityAuthorityAction() {
  return {
    kind: "collect-input",
    inputs: [
      { name: "featureId", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true },
      { name: "planPath", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 240, singleLine: true, rejectNul: true },
      { name: "prdPath", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 240, singleLine: true, rejectNul: true },
      { name: "specPath", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 240, singleLine: true, rejectNul: true },
      { name: "language", encoding: "utf8", trim: true, minBytes: 2, maxBytes: 2, singleLine: true, rejectNul: true },
    ],
    mutation: false,
    requiresConfirmation: false,
    guidance: "this project's pipeline-state.json is absent while its configured handover is real; ask the PO once which feature it belongs to, the approved PRD path (repeated as both --plan-path and --prd-path -- the plan IS the PRD), the neighbouring specification path, and the human-facing language (de or en); nothing here is inferred from repository content, and it is independently checked before it is ever adopted -- then rerun plan-repair/apply-repair with --id --plan-path --prd-path --spec-path --language set to those exact values",
    expected: { schema: SCHEMA, statuses: ["continuity-damaged"] },
  };
}

export function collectGoalAction() {
  return {
    kind: "collect-input",
    input: {
      name: "goal",
      encoding: "utf8",
      trim: true,
      minBytes: 1,
      maxBytes: KICKOFF_GOAL_MAX_BYTES,
      singleLine: true,
      rejectNul: true,
    },
    mutation: false,
    requiresConfirmation: false,
    expected: {
      schema: SCHEMA,
      statuses: ["kickoff-required"],
    },
  };
}

// Wave 4 onboarding coordinator, step 6 (design SSa.4/SSa.5 point 1;
// NVA-W5-COORD-STEP6-1): the `intake-required` nextAction offered when no
// intake checkpoint exists yet, or one exists with no recorded consent.
// Same `collect-input` shape as `collectAuthorIdentityAction()` below,
// asking once for consent plus whichever of the git author/language/profile
// values are not already known -- `intake-consent-apply` itself is
// idempotent and only fills fields still null, so re-asking an already-
// answered field costs nothing.
const INTAKE_GIT_AUTHOR_NAME_PLACEHOLDER = "<PO_INTAKE_GIT_AUTHOR_NAME>";

const INTAKE_LANGUAGE_PLACEHOLDER = "<PO_INTAKE_LANGUAGE>";

const INTAKE_PROFILE_PLACEHOLDER = "<PO_INTAKE_PROFILE>";

const INTAKE_DESIGN_ANSWERS_PLACEHOLDER = "<PO_INTAKE_DESIGN_ANSWERS_JSON>";

const INTAKE_TEXT_FILE = "scratch/onboarding-intake.txt";

const INTAKE_EXISTING_FILE_PLACEHOLDER = "<existing-repository-file>";

const INTAKE_EXISTING_FILE_SHA256_PLACEHOLDER = "<sha256-of-existing-file>";

const INTAKE_TEXT_TURN_REF_PLACEHOLDER = "<native-text-turn-reference-json>";

export function intakeConsentAction(root, runner, checkpoint, missingAuthorIdentity, initialLanguage = null) {
  const values = checkpoint.status === "present"
    ? checkpoint.value.values
    : { gitAuthor: null, language: null, profile: null };
  const needsGitAuthor = values.gitAuthor === null && missingAuthorIdentity.length > 0;
  // Intake is its own later explicit PO consent. The first-round answer is a
  // reviewed default here, not a forced value: a later different answer wins.
  const needsLanguage = values.language === null;
  const needsProfile = values.profile === null;
  const inputs = [
    ...(needsGitAuthor ? [
      { name: "gitAuthorName", encoding: "utf8", trim: true, minBytes: 1, maxBytes: AUTHOR_IDENTITY_FIELD_MAX_BYTES, singleLine: true, rejectNul: true },
      { name: "gitAuthorEmail", encoding: "utf8", trim: true, minBytes: 1, maxBytes: AUTHOR_IDENTITY_FIELD_MAX_BYTES, singleLine: true, rejectNul: true },
    ] : []),
    ...(needsLanguage ? [{ name: "language", encoding: "utf8", trim: true, minBytes: 2, maxBytes: 2, singleLine: true, rejectNul: true }] : []),
    ...(needsProfile ? [{ name: "profile", encoding: "utf8", trim: true, minBytes: 4, maxBytes: 7, singleLine: true, rejectNul: true }] : []),
    ...(runner === "claude" ? [] : [
      { name: "projectDescription", encoding: "utf8", trim: false, minBytes: 1, maxBytes: INTAKE_MATERIAL_TEXT_MAX_BYTES, singleLine: false, rejectNul: true },
    ]),
  ];
  const argv = [ONBOARDING_SCRIPT, "intake-consent-apply", "--root", root, "--granted"];
  if (needsGitAuthor) argv.push("--git-author-name", INTAKE_GIT_AUTHOR_NAME_PLACEHOLDER, "--git-author-email", INTAKE_GIT_AUTHOR_EMAIL_PLACEHOLDER);
  if (needsLanguage) argv.push("--language", INTAKE_LANGUAGE_PLACEHOLDER);
  if (needsProfile) argv.push("--profile", INTAKE_PROFILE_PLACEHOLDER);
  if (runner !== "claude") argv.push("--text-file", INTAKE_TEXT_FILE);
  argv.push("--activate", "--runner", runner);
  return {
    kind: "collect-input",
    inputs,
    mutation: false,
    requiresConfirmation: false,
    ...(needsLanguage && initialLanguage !== null ? { reviewedDefaults: { language: { value: initialLanguage, source: "confirmed-initial-answer", requiresConfirmation: true } } } : {}),
    guidance: runner === "claude"
      ? `apply explicit consent and only the still-unresolved typed values listed in inputs. Keep this first consent action separate from material capture. The native UserPromptSubmit hook may have supplied an opaque reference for the current turn; after consent is durably applied, use the following intake-capture action with that exact reference. Do not copy prompt text, transcript paths, or derive a reference. If the reference is unavailable, use existingFileApplyAction only for material already in a regular repository file. ${needsLanguage && initialLanguage !== null ? `The earlier confirmed onboarding language was ${initialLanguage}; present it as a default, but accept a different explicitly confirmed intake language. ` : ""}Replace only typed placeholders with matching answers. Git author fields are omitted when repository-local Git already resolves them.`
      : `ask once for explicit consent, the still-unresolved typed values listed in inputs, and the first project description. ${needsLanguage && initialLanguage !== null ? `The earlier confirmed onboarding language was ${initialLanguage}; present it as a default, but accept a different explicitly confirmed intake language. The later intake answer governs project material, and the CLI reports the difference for audit. ` : ""}If the PO's material already exists in a regular file inside this repository, use existingFileApplyAction directly with that file's repository-relative path and SHA-256; do not copy it to scratch or repeat its contents. If material exists only in chat, write the bytes once to ${INTAKE_TEXT_FILE} and use applyAction. Replace only typed placeholders with the matching verbatim answers. Git author fields are omitted when repository-local Git already resolves them; do not ask for them again or reconstruct intake-consent-apply yourself.`,
    applyAction: commandAction(argv, true, true, INTAKE_CONSENT_APPLY_SCHEMA, ["applied"]),
    existingFileApplyAction: commandAction(
      runner === "claude" ? [...argv] :
        [...argv.slice(0, argv.indexOf("--text-file")), "--text-file", INTAKE_EXISTING_FILE_PLACEHOLDER,
          "--text-file-sha256", INTAKE_EXISTING_FILE_SHA256_PLACEHOLDER, "--activate", "--runner", runner],
      true, true, INTAKE_CONSENT_APPLY_SCHEMA, ["applied"],
    ),
    expected: { schema: SCHEMA, statuses: ["intake-required"] },
  };
}

// G15 / D210: the first onboarding round is ONE PO turn on every runner. While intake consent is
// unrecorded, collectInitialAnswersAction() also collects the still-unresolved intake values and
// carries the existing intake-consent-apply command beside its own onboarding-init command; the two
// sanctioned commands are chained by order (no new mutation verb): consent first, so the intake
// record exists before the initial answers re-enter the driver, then the initial answers. Each
// stays the command it is today (idempotent, fills only unresolved fields) and refuses on drift
// by its own rules; a skipped or failed first command leaves the ordinary consent action published.
export const INITIAL_ROUND_INTAKE_CONSENT_GUIDANCE = "This same round also collects the intake consent, so the PO answers once before any project material: ask for explicit intake consent and the PO profile (epic|feature|mini) together with the answers above; the one de|en language answer fills the language placeholder of both commands, and the Git author is not asked again for consent. Execute the returned precedingApplyAction FIRST (it records consent and the typed intake values), then applyAction, each exactly once, and never without the PO's explicit consent; do not reconstruct either command. ";

export const INITIAL_ROUND_INTAKE_CONSENT_CLAUDE_GUIDANCE = "Keep material capture separate: after consent is durably applied, the following intake-capture action takes the opaque native reference of the PO's next turn. ";

export const INITIAL_ROUND_INTAKE_CONSENT_MATERIAL_GUIDANCE = `Also ask for the first project description in this same round: if it already exists in a regular file inside this repository use precedingExistingFileApplyAction with that file's repository-relative path and SHA-256; otherwise write the bytes once to ${INTAKE_TEXT_FILE} before precedingApplyAction. If the original project request was already supplied in this session, reuse its exact bytes (multiline, trailing whitespace) instead of asking again. `;

export function mergedIntakeConsentFields(consent, runner) {
  const sharedLanguage = (action) => ({
    ...action,
    argv: action.argv.map((part) => part === INTAKE_LANGUAGE_PLACEHOLDER ? INITIAL_LANGUAGE_PLACEHOLDER : part),
  });
  return {
    precedingApplyAction: sharedLanguage(consent.applyAction),
    ...(runner === "claude" ? {} : { precedingExistingFileApplyAction: sharedLanguage(consent.existingFileApplyAction) }),
    applyOrder: ["precedingApplyAction", "applyAction"],
  };
}

// Mirrors the private INTAKE_MAX_MATERIAL_BYTES bound enforced by
// applyOnboardingIntakeCapture() in onboarding-continuity.mjs (not exported
// there, so restated here rather than imported).
const INTAKE_MATERIAL_TEXT_MAX_BYTES = 1_000_000;

// Wave 4 onboarding coordinator, step 6: the `intake-required` nextAction
// offered once consent is recorded but no material input has been captured
// yet (checkpoint transactionState still "collecting"). Unlike every other
// collect-input action in this file, the collected text is genuinely
// multi-line prose (a PO message), so singleLine is false here -- no
// consumer in this file validates that flag; it is descriptive metadata for
// the caller collecting the value.
const INTAKE_TEXT_FILE_SHA256_PLACEHOLDER = "<sha256-of-scratch-text-file>";

// The working way out when the native turn reference is unusable: the PO's first material message,
// verbatim, in a scratch file plus its digest. Shared by the Claude capture guidance and the refusal text.
const INTAKE_WORKING_TEXT_FILE_POINTER = `If the native reference is unusable, write the PO's first material message verbatim, once, to ${INTAKE_TEXT_FILE}, compute its digest with the command sha256sum ${INTAKE_TEXT_FILE}, and run textFileApplyAction (--text-file ${INTAKE_TEXT_FILE} --text-file-sha256 <digest>); the PO does not give the material twice.`;

export function intakeCaptureAction(root, runner) {
  if (runner === "claude") return {
    kind: "collect-input",
    input: { name: "textTurnRef", encoding: "json", trim: true, minBytes: 1, maxBytes: 8192, singleLine: true, rejectNul: true },
    mutation: false,
    requiresConfirmation: false,
    guidance: `Consent is already recorded. Supply only the opaque native UserPromptSubmit reference delivered in trusted hook context, then run applyAction. The reader resolves exact host-observed bytes after consent. Never supply a transcript path, paste prompt text as a reference, or use a guessed identifier. ${INTAKE_WORKING_TEXT_FILE_POINTER} For material already in an existing regular repository file, use existingFileApplyAction.`,
    applyAction: commandAction(
      [ONBOARDING_SCRIPT, "intake-capture-apply", "--root", root, "--text-turn-ref", INTAKE_TEXT_TURN_REF_PLACEHOLDER,
        "--activate", "--runner", runner],
      true, true, INTAKE_CAPTURE_APPLY_SCHEMA, ["applied"],
    ),
    textFileApplyAction: commandAction(
      [ONBOARDING_SCRIPT, "intake-capture-apply", "--root", root, "--text-file", INTAKE_TEXT_FILE,
        "--text-file-sha256", INTAKE_TEXT_FILE_SHA256_PLACEHOLDER, "--activate", "--runner", runner],
      true, true, INTAKE_CAPTURE_APPLY_SCHEMA, ["applied"],
    ),
    existingFileApplyAction: commandAction(
      [ONBOARDING_SCRIPT, "intake-capture-apply", "--root", root, "--text-file", INTAKE_EXISTING_FILE_PLACEHOLDER,
        "--text-file-sha256", INTAKE_EXISTING_FILE_SHA256_PLACEHOLDER, "--activate", "--runner", runner],
      true, true, INTAKE_CAPTURE_APPLY_SCHEMA, ["applied"],
    ),
    expected: { schema: SCHEMA, statuses: ["intake-required"] },
  };
  return {
    kind: "collect-input",
    input: { name: "text", encoding: "utf8", trim: false, minBytes: 1, maxBytes: INTAKE_MATERIAL_TEXT_MAX_BYTES, singleLine: false, rejectNul: true },
    mutation: false,
    requiresConfirmation: false,
    guidance: `consent is already recorded. If the next project material already exists in a regular file inside this repository, use existingFileApplyAction with its repository-relative path and SHA-256; do not copy or repeat it. For chat-only material, write the bytes once to ${INTAKE_TEXT_FILE} and execute applyAction. A host turn reference is unavailable until its capture adapter is installed. Both actions use only --text-file, never the mutually exclusive --text form.`,
    applyAction: commandAction(
      [ONBOARDING_SCRIPT, "intake-capture-apply", "--root", root, "--text-file", INTAKE_TEXT_FILE, "--activate", "--runner", runner],
      true, true, INTAKE_CAPTURE_APPLY_SCHEMA, ["applied"],
    ),
    existingFileApplyAction: commandAction(
      [ONBOARDING_SCRIPT, "intake-capture-apply", "--root", root, "--text-file", INTAKE_EXISTING_FILE_PLACEHOLDER,
        "--text-file-sha256", INTAKE_EXISTING_FILE_SHA256_PLACEHOLDER, "--activate", "--runner", runner],
      true, true, INTAKE_CAPTURE_APPLY_SCHEMA, ["applied"],
    ),
    expected: { schema: SCHEMA, statuses: ["intake-required"] },
  };
}

// Wave 4 onboarding coordinator, step 6: the `intake-design-questions-
// required` nextAction offered once at least one material-input chunk is
// captured but the one bundled design-question round has not been answered
// yet (checkpoint transactionState "design-questions-pending").
function intakeTextTurnReferenceFailure(code, message = "native intake text reference is unavailable") {
  const error = new Error(`${message}. ${INTAKE_WORKING_TEXT_FILE_POINTER}`);
  error.code = code;
  throw error;
}

/** Resolve only a closed reference published by the trusted Claude hook. */
function readNativeIntakeTextTurn({ rootDir, textTurnRef }) {
  let reference = textTurnRef;
  if (typeof reference === "string") {
    if (Buffer.byteLength(reference, "utf8") > 8192) intakeTextTurnReferenceFailure("INTAKE-TEXT-TURN-REF-TOO-LARGE");
    try { reference = JSON.parse(reference); }
    catch { intakeTextTurnReferenceFailure("INTAKE-TEXT-TURN-REF-MALFORMED"); }
  }
  if (reference === null || typeof reference !== "object" || Array.isArray(reference)) {
    intakeTextTurnReferenceFailure("INTAKE-TEXT-TURN-REF-SHAPE");
  }
  let resolved;
  if (reference.schema === CLAUDE_INITIAL_PROMPT_REFERENCE_SCHEMA) {
    resolved = readClaudeInitialPromptPointerAfterConsent({ rootDir, sessionId: reference.sessionId, reference });
  } else if (reference.schema === CLAUDE_INTAKE_PROMPT_REFERENCE_SCHEMA) {
    resolved = readClaudeIntakePromptCapture({ rootDir, sessionId: reference.sessionId, reference });
  } else {
    intakeTextTurnReferenceFailure("INTAKE-TEXT-TURN-REF-SCHEMA");
  }
  if (resolved.status !== "available" || typeof resolved.text !== "string") {
    intakeTextTurnReferenceFailure(resolved.code ?? "INTAKE-TEXT-TURN-REF-UNAVAILABLE");
  }
  return resolved.text;
}

/** Apply the normal content-addressed intake writer to exact native text. */
export function applyProjectOnboardingIntakeCapture({
  rootDir, repositoryCapability = "local", text, textTurnRef, activate = false, deps = {},
} = {}) {
  if (textTurnRef !== undefined && textTurnRef !== null) {
    if (text !== undefined && text !== null) intakeTextTurnReferenceFailure("INTAKE-TEXT-AND-REF-CONFLICT");
    const resolvedText = readNativeIntakeTextTurn({ rootDir, textTurnRef });
    return applyOnboardingIntakeCapture({ rootDir, repositoryCapability, text: resolvedText, activate, deps });
  }
  return applyOnboardingIntakeCapture({ rootDir, repositoryCapability, text, activate, deps });
}

export function intakeDesignQuestionsAction(root, runner) {
  return {
    kind: "collect-input",
    input: { name: "answersJson", encoding: "utf8", trim: true, minBytes: 2, maxBytes: 65_536, singleLine: false, rejectNul: true },
    mutation: false,
    requiresConfirmation: false,
    guidance: `ask the PO the ONE bundled round of design questions this project still needs answered. If there are genuinely no open design questions, ask for an explicit affirmative no-open-questions disposition. Write either the JSON array of {question, answer} objects or {"disposition":"no-open-questions"} to scratch/design-answers.json and execute fileApplyAction (the --answers-file route): this is the default, because a shell command carrying answers with parentheses, a dollar sign or a backtick is refused as a possible hidden push. Only a runner that executes applyAction.argv directly, without a shell, may instead replace exactly ${INTAKE_DESIGN_ANSWERS_PLACEHOLDER} in applyAction.argv with the same JSON as one argv data element. Never invent an answer, reconstruct the command, or ask a second round.`,
    applyAction: commandAction(
      [ONBOARDING_SCRIPT, "intake-design-questions-apply", "--root", root, "--answers-json", INTAKE_DESIGN_ANSWERS_PLACEHOLDER, "--activate", "--runner", runner],
      true, true, INTAKE_DESIGN_QUESTIONS_APPLY_SCHEMA, ["applied"],
    ),
    fileApplyAction: commandAction(
      [ONBOARDING_SCRIPT, "intake-design-questions-apply", "--root", root, "--answers-file", "scratch/design-answers.json", "--activate", "--runner", runner],
      true, true, INTAKE_DESIGN_QUESTIONS_APPLY_SCHEMA, ["applied"],
    ),
    expected: { schema: SCHEMA, statuses: ["intake-design-questions-required"] },
  };
}

// Wave 4 onboarding coordinator, step 6: the `intake-design-questions-
// required` nextAction offered once the design-question round is answered
// (checkpoint transactionState "ready-to-generate") -- a real, ready-to-run
// command like `portable-seed-required`'s own nextAction just below,
// because intake-generate-plan needs no PO-supplied value: it deterministically
// derives the staging bytes from the checkpoint's own already-durable content.
export function intakeGeneratePlanAction(root, runner, intent) {
  return commandAction(
    lifecycleArgv([ONBOARDING_SCRIPT, "intake-generate-plan", "--root", root, "--summary"], runner, intent),
    false, false,
    "pipeline.onboarding-intake-generate-plan-summary.v1",
    ["intake-design-questions-required"],
  );
}

// Wave 4 onboarding coordinator, step 6: the `bootstrap-binding-required`
// nextAction offered once staging is generated (checkpoint transactionState
// "generated") -- same reasoning as intakeGeneratePlanAction() above:
// bootstrap-bind-plan needs no PO-supplied value either.
export function bootstrapBindPlanAction(root, runner, intent) {
  return commandAction(
    lifecycleArgv([ONBOARDING_SCRIPT, "bootstrap-bind-plan", "--root", root], runner, intent),
    false, false,
    KICKOFF_PROMOTION_PLAN_SCHEMA,
    ["bootstrap-binding-required"],
  );
}

// An authored staging PRD has one policy-selected acknowledgement boundary for
// every runner. Chat policy consumes the explicit in-chat PO answer; signature
// policy uses the existing detached proof. Neither path asks a PO to edit a
// marker by hand, and neither delegates a second confirmation to the PO.
export function collectPrdAcknowledgementAction(root, runner, intent, prd, spec, signatureObservation, signatureMode, spawn) {
  const seed = initialGreenfieldMapTargets("fresh");
  const greenfield = seed.every(target => {
    try { return readFileSync(join(root, target.path), "utf8") === target.bytes; } catch { return false; }
  });
  if (greenfield) {
    try { parseArchitectureDesign(readFileSync(join(root, prd.path), "utf8")); }
    catch (error) {
      return { kind: "architecture-design-required", mutation: false, requiresConfirmation: false,
        schema: "pipeline.architecture-design-remediation.v1", code: error.message,
        prdPath: prd.path, specPath: spec.path,
        guidance: "Agent design work is required before the single PO approval: author an explicit pipeline-architecture-design block in the staging PRD with module responsibilities, ownership, contracts, verification entry points, implementation surface, fitness model, zero-debt initial baseline, and scoped disposition. Review the whole design with the PO; do not sign a scaffold or infer approval." };
  }
}
  if (signatureMode) {
    if (signatureObservation?.requestStatus === "present" && signatureObservation.proofVerificationStatus === "verified") {
      // The only attended external action in signature mode is `sign-intent`.
      // Once its proof is present and verifies, consuming that proof and writing
      // the marker is ordinary agent work; asking the PO for a second command
      // created an avoidable Windows shell mismatch and violated the one-action
      // human-approval ceremony.
      return commandAction(
        lifecycleArgv([ONBOARDING_SCRIPT, "bootstrap-acknowledge-apply", "--root", root,
          "--plan-sha256", signatureObservation.intentSha256, "--proof", signatureObservation.proofPath, "--activate"], runner, intent),
        true, false, "pipeline.bootstrap-plan-acknowledgement-apply.v1", ["applied"],
      );
    }
    if (signatureObservation?.requestStatus === "present" && signatureObservation.signAction !== null) {
      const action = signatureObservation.signAction;
      // The operator action crosses a terminal boundary.  Preserve the exact
      // argv machine contract and attach the one shared bounded renderer so a
      // runner never has to transcribe a long absolute plugin/key path itself.
      const rendered = variableBoundCopyCommand({
        executable: action.executable,
        argv: action.argv,
        bindings: [
          { index: 0, name: "PIPELINE_SCRIPT" },
          { index: 3, name: "REPO_ROOT" },
          { index: 5, name: "REQUEST_PATH" },
        ],
      });
      return {
        kind: "external-operator",
        mutation: false,
        requiresConfirmation: true,
        executionBoundary: "attended-external-tool",
        invocation: "user-copy-only",
        guidance: `You are signing the reviewed staging PRD (${prd.path}, sha256 ${prd.sha256}) together with its specification (${spec.path}, sha256 ${spec.sha256}). This one detached signature authorizes binding those exact design documents and the subsequent design-to-implementation transition; it does not authorize a remote push or any later scope change. action.copyCommand resolves the configured local approval directory itself without printing its private path and is the only human command: after its proof is written, the agent performs the binding readback. Run that copy-safe command in your actual terminal, not a hand-transcribed variant. Do not edit an acknowledgement marker manually.`,
        action: { ...action, command: rendered.command, copyCommand: rendered.copyCommand },
        // G20-30: the exact proof path and the agent's own bounded wait; the PO reports nothing back after signing.
        ...(typeof signatureObservation.proofPath === "string" ? awaitSignatureFields({ root, proofPath: signatureObservation.proofPath, signCommand: rendered }) : {}),
        expected: { schema: SCHEMA, statuses: ["bootstrap-binding-required"] },
      };
    }
    return {
      ...commandAction(
        lifecycleArgv([ONBOARDING_SCRIPT, "bootstrap-acknowledge-plan", "--root", root, "--activate"], runner, intent),
        true, false, "pipeline.bootstrap-plan-acknowledgement-plan.v1", ["signature-required"],
      ),
      guidance: `Do not create the signature request until the agent has completed and internally reviewed the full design package: author the staging PRD (${prd.path}) and specification (${spec.path}) from their generated drafts, keep design-input immutable, and reconcile their exact cross-reference digest. Then present that completed package together as the one PO decision. The resulting detached signature binds those exact PRD/spec bytes and is also the sole approval for the later design-to-implementation transition; it is not a request to sign an unfinished scaffold, a remote push, or a later scope change.`,
    };
  }
  let plan;
  try { plan = planOnboardingBootstrapAcknowledgementChat({ rootDir: root, spawn }); } catch {
    return {
      kind: "collect-input", mutation: false, requiresConfirmation: false,
      guidance: `Read the staging PRD at ${prd.path} (sha256 ${prd.sha256}) and specification at ${spec.path} (sha256 ${spec.sha256}), then rerun inspection before confirming; their binding changed while the acknowledgement action was being prepared.`,
      expected: { schema: SCHEMA, statuses: ["bootstrap-binding-required"] },
    };
  }
  return {
    ...plan.nextAction,
    argv: lifecycleArgv(plan.nextAction.argv, runner, intent),
    guidance: `After the PO explicitly confirms in chat that staging PRD ${prd.path} (sha256 ${prd.sha256}) is content-sound and consistent with ${spec.path} (sha256 ${spec.sha256}), execute this exact action and read back the lifecycle. Do not ask the PO to edit the PRD or run a second terminal confirmation.`,
    expected: { schema: SCHEMA, statuses: ["bootstrap-binding-required"] },
  };
}

// Reached whenever onboarding observes a restart-required runtime state,
// regardless of which runner is driving the session -- `runner` MUST be
// threaded from the caller's own already-known identity (never redetected
// here), so this stays consistent with the rest of the lifecycle result it
// is embedded in. There is today no Claude-native counterpart to
// `codex-onboarding-launch.mjs`/`codex-onboarding-runtime.mjs` (dead-end
// checked: `native-plugin-readback.mjs` is an install/update readback
// verifier, not a restart launcher); a `runner` other than `"codex"` gets a
// typed external-operator action instead of the Codex launcher, mirroring
// `externalRestartOnly()`'s "show the user, never a tool call" pattern in
// `guard-lifecycle-ready.mjs` (backlog:
// onboarding-restart-flow-is-codex-only-not-runner-aware).
export function restartAction(_root, barrierSha256, runner) {
  if (runner !== "codex") return externalOperatorRestartAction(runner);
  const executable = "node";
  // Restart commands intentionally use the caller's current physical root.
  // The launcher rejects a mismatched --root before issuing a ticket, so this
  // cannot promote a scratch checkout into a new session merely by rendering
  // an absolute path into a handover command.
  const argv = [fileURLToPath(new URL("../scripts/codex-onboarding-launch.mjs", import.meta.url)), "--root", ".", "--barrier-sha256", barrierSha256, "--activate"];
  return {
    kind: "restart-process", requiresCurrentProcessExit: true,
    launch: {
      executable,
      argv,
      executionBoundary: "external-terminal",
      invocation: "user-copy-only",
      codexToolCallPermitted: false,
      copyCommand: restartCopyCommands(executable, argv),
    },
    mutation: true, requiresConfirmation: true, expectedStatuses: RESTART_EXPECTED_STATUSES,
  };
}

// Minimal, non-Codex restart action (field 1's Scope note, option b): a
// genuine Claude-native restart/resume launcher still needs to be built from
// scratch (no reusable starting point exists today) and is out of this
// defect's bounded scope. This never spawns a subprocess and is never a
// sanctioned tool-call target; it only carries guidance for the human/agent
// to resume or continue the session manually.
function externalOperatorRestartAction(runner) {
  return {
    kind: "external-operator",
    requiresCurrentProcessExit: false,
    guidance: `a restart is required, but the automated restart launcher exists only for the Codex runner today; ${typeof runner === "string" && runner.length > 0 ? `the "${runner}" runner has` : "this runner has"} no native launcher yet -- do not run any command for this step through a tool call; end this session and resume or start a fresh session at the same project root instead`,
    mutation: false, requiresConfirmation: true, expected: { schema: SCHEMA, statuses: RESTART_EXPECTED_STATUSES },
  };
}

export const PROJECT_ONBOARDING_BASE_RESULT_KEYS = Object.freeze(Object.keys(lifecycleResult({
  status: "ready",
  root: null,
  runner: null,
  intent: "onboarding",
  repository: {},
  runtime: {},
})));

function validAppServerComponent(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(["code", "required", "status"])) {
    return false;
  }
  // `not-requested` (this intent does not need it) and `not-applicable` (this
  // runner has no App-Server concept at all) are both code-free non-required
  // states; every required state keeps its exact existing status/code pairing.
  if (value.required === false) {
    return (value.status === "not-requested" || value.status === "not-applicable") && value.code === null;
  }
  if (value.required !== true || typeof value.code !== "string" || !/^CAS-[A-Z0-9-]+$/u.test(value.code)) return false;
  if (value.status === "running") return value.code === "CAS-READY";
  if (value.status === "execution-denied") return value.code === "CAS-EXECUTION-UNAVAILABLE";
  if (value.status === "not-running") return value.code === "CAS-DAEMON-UNREACHABLE";
  return value.status === "unavailable"
    && value.code !== "CAS-READY"
    && value.code !== "CAS-DAEMON-UNREACHABLE";
}

function notApplicableAppServer() { return { required: false, status: "not-applicable", code: null }; }

export function observeReadyAppServer(intent, runner, fs) {
  // A runner with no App-Server concept is not-applicable for every intent: no
  // observation is attempted, nothing is claimed running, nothing blocks.
  if (RUNNERS_WITHOUT_APP_SERVER.has(runner)) return notApplicableAppServer();
  if (intent === "onboarding") return emptyAppServer();
  try {
    const observed = fs.observeOnboardingAppServer({ intent });
    return validAppServerComponent(observed)
      ? observed
      : { required: true, status: "unavailable", code: "CAS-UNKNOWN" };
  } catch {
    return { required: true, status: "unavailable", code: "CAS-UNKNOWN" };
  }
}

// backlog: 2026-08-08-the-guard-refuses-the-recovery-the-inspection-prescribes.md
// (C1). One shared table with three readers: the producer below
// (`readyLifecycleResult`), the guard's admission check
// (`isExactPoAuthorityRebindPlannerRecovery` in guard-lifecycle-ready.mjs), and
// the contract suite that asserts the two agree
// (hooks/guard-lifecycle-recovery-contract.test.mjs). A reason added here is
// therefore offered, admitted and covered at once, instead of depending on two
// hand-written duplicates staying in sync -- they did not, and the guard
// refused five of the six actions this table offers until the contract suite
// enumerated them. `offersPlannerRetry: false` marks the
// one reason where re-running the planner cannot help: `observePoAuthorityRebind`
// already spawned the planner as part of THIS SAME inspection and observed it
// reject (`planned.status !== 0`) -- offering to run the identical command again
// against the same on-disk preimage would prescribe a route already proven to
// refuse. Every other reason keeps its existing read-only retry action
// unchanged (AC-7).
export const PO_AUTHORITY_REBIND_UNAVAILABLE_DIAGNOSTICS = [
  { reason: "writer-unavailable", code: "po_authority_rebind_writer_unavailable", message: "the PO authority rebind writer could not be observed safely", repair: "restore the sanctioned writer before retrying; do not edit Pipeline State manually", offersPlannerRetry: true },
  { reason: "planner-execution-unavailable", code: "po_authority_rebind_planner_execution_unavailable", message: "the PO authority rebind planner could not be executed", repair: "repair the planner execution boundary and retry the read-only planner", offersPlannerRetry: true },
  { reason: "planner-rejected", code: "po_authority_rebind_planner_rejected", message: "the PO authority rebind planner already examined this authority preimage, in this same inspection, and rejected it", repair: "no automated rebind route exists for this preimage; retain both authority documents and repair the underlying PRD/Spec mismatch by hand; do not edit Pipeline State manually", offersPlannerRetry: false },
  { reason: "planner-protocol-violation", code: "po_authority_rebind_planner_protocol_invalid", message: "the PO authority rebind planner emitted an invalid protocol response", repair: "repair the planner response contract before retrying", offersPlannerRetry: true },
  { reason: "planner-malformed-output", code: "po_authority_rebind_planner_output_invalid", message: "the PO authority rebind planner did not emit a valid structured plan", repair: "repair the planner output contract before retrying", offersPlannerRetry: true },
  { reason: "planner-invalid-plan", code: "po_authority_rebind_planner_plan_invalid", message: "the PO authority rebind planner emitted a plan outside the closed rebind contract", repair: "repair the planner plan binding before retrying", offersPlannerRetry: true },
  // Fallback: every other `unavailable(...)` reason not named above
  // (persisted-authority-drift, persisted-authority-unavailable, plan-digest-stale)
  // falls through to this entry. `reason: null` marks it as the default.
  { reason: null, code: "po_authority_rebind_unavailable", message: "the PRD and specification authority differ but no closed rebind action could be validated", repair: "retain both authority documents and repair the typed PO rebind planner; do not edit Pipeline State manually", offersPlannerRetry: true },
];

/**
 * Enters the existing public plan-lifecycle driver once onboarding itself is
 * ready but the persisted plan still needs submission/presentation/approval.
 * `persistedPoAuthority()` is deliberately reused here: its before/after
 * identity checks and `derivePlanLifecycle()` projection are the safe source
 * of truth already used by the approved handover directly above.  An absent
 * feature, an approved design, and implementation therefore remain outside
 * this action's closed two-status domain.
 */
export function planLifecycleInspectAction(root, fs) {
  const authority = persistedPoAuthority(root, fs);
  if (authority.status !== "absent"
    || !new Set(["draft", "awaiting-approval"]).has(authority.lifecycleStatus)) return null;
  return commandAction(
    [PO_AUTHORITY_REBIND_WRITER, "inspect"],
    false,
    false,
    "pipeline.inspect.v1",
    ["draft", "awaiting-approval"],
  );
}

export function lifecyclePlanDigest(plan) {
  return sha256(JSON.stringify(stable({ root: plan.root, state: plan.state ?? plan.sourceKind, intentSha256: plan.intentSha256, sourceSha256: plan.sourceSha256, git: plan.git, targets: plan.targets })));
}

export const INITIAL_GIT_AUTHOR_NAME_PLACEHOLDER = "<PO_GIT_AUTHOR_NAME>";

export const INITIAL_GIT_AUTHOR_EMAIL_PLACEHOLDER = "<PO_GIT_AUTHOR_EMAIL>";

export const INITIAL_PUSH_APPROVAL_PLACEHOLDER = "<signature|chat>";

export const INITIAL_ADVISOR_EXPORT_CONSENT_PLACEHOLDER = "<approved|declined>";

// C28-ONBOARDING-QUESTIONS: said once where the Advisor question is no longer asked (shared with the driver's rewrite of this guidance).
// C30J-J23 (AC-112 closest criterion): the ONE wording of the remote-push question of the first onboarding round, rendered by the library ask and by the
// driver's rewrite of it. The answer has no field, no argv flag and no record: the ask tells the agent what to run with it (repository-mode-promote.mjs).
export const REMOTE_PUSH_PLANNED_QUESTION = "Is a push to a remote planned later? (yes / no / not sure)";

export const REMOTE_PUSH_PLANNED_GUIDANCE = `Also ask, in this same question and as its own plain-language question that has no field and no placeholder: "${REMOTE_PUSH_PLANNED_QUESTION}" Recommended: yes only when a remote is already known, otherwise not sure; reason: promoting the project to remote-tracked is one small commit now, but a gate-definition change when it is first done inside a running close. The answer is not recorded anywhere and is never added to applyAction.argv; act on it yourself once this round is applied: yes and a remote already exists -> run node <plugin-root>/scripts/repository-mode-promote.mjs --root <project-root> --to remote-tracked before the first feature and commit the paths it prints as their own commit; yes and no remote yet -> run that same command once the PO has added the remote (it refuses with RMP-NO-REMOTE until one exists); no or not sure -> do nothing now, and run the same command later as its own commit before the next feature if a remote is added. A host-managed project needs none of this. `;

export const ADVISOR_EXPORT_FOLDED_GUIDANCE ="The Advisor export consent was already given with the first Pipeline consent question and is recorded with it, so do not ask it again: the returned argv carries approved.";

export const FIELDS_AT_ONCE_MARK = "Ask for every field in fieldsAtOnce";

export const FIELDS_AT_ONCE_DEFAULT_INPUTS = Object.freeze({ language: "language", humanApprovalMode: "humanApproval", advisorExportConsent: "advisorExportConsent" });

export const INITIAL_LANGUAGE_PLACEHOLDER = "<de|en>";

/**
 * Read-only detection of an OBVIOUS candidate verify command, checked in the
 * same fixed priority order the backlog names them (Direction 1, backlog:
 * pipeline.onboarding-must-elicit-the-real-verify-contract): an npm test
 * script, then a Makefile "test" target, then a conventional shell test
 * script file. Never runs anything, never guesses beyond these three
 * concrete signals -- an absent or unrecognised project shape returns `null`
 * rather than inventing a default, so `collectVerifyContractAction()` below
 * can truthfully say "detected" only when this function actually found
 * something in the project's own files.
 */
export function detectVerifyCommandCandidate(root) {
  const packageJsonPath = join(root, "package.json");
  if (existsSync(packageJsonPath)) {
    try {
      const parsed = JSON.parse(readFileSync(packageJsonPath, "utf8"));
      const script = parsed?.scripts?.test;
      if (typeof script === "string" && script.trim().length > 0 && !/Error: no test specified/u.test(script)) {
        return { command: "npm test", source: `package.json's "scripts.test" ("${script}")` };
      }
    } catch {
      // Malformed package.json is not this ask's problem to diagnose -- no candidate from it.
    }
  }
  const makefilePath = join(root, "Makefile");
  if (existsSync(makefilePath)) {
    try {
      if (/^test:/mu.test(readFileSync(makefilePath, "utf8"))) {
        return { command: "make test", source: "the Makefile's \"test\" target" };
      }
    } catch {
      // Unreadable Makefile -- no candidate from it.
    }
  }
  for (const name of ["test.sh", "run-tests.sh", "runtests.sh"]) {
    if (existsSync(join(root, name))) {
      return { command: `./${name}`, source: `the "${name}" script` };
    }
  }
  return null;
}

// A generous single-line bound for a shell command -- same role
// AUTHOR_IDENTITY_FIELD_MAX_BYTES/PUSH_APPROVAL_PREFERENCE_MAX_BYTES play
// above, sized for a realistic verify invocation rather than a name or a
// short token.
const VERIFY_COMMAND_MAX_BYTES = 512;

export function verifyCommandInput() {
  return {
    name: "verifyCommand",
    encoding: "utf8",
    trim: true,
    minBytes: 1,
    maxBytes: VERIFY_COMMAND_MAX_BYTES,
    singleLine: true,
    rejectNul: true,
  };
}

/**
 * Approved design + unconfigured verify contract: one genuine public-driver
 * input boundary and the exact atomic apply transaction that consumes it.
 * The placeholder occupies exactly one argv element, so runners substitute
 * the PO's answer as data without quoting, shell reconstruction, or chat-only
 * knowledge. `pipeline-state.mjs` validates the answer again before writing.
 */
export function collectImplementationVerifyCommandAction(root) {
  const candidate = detectVerifyCommandCandidate(root);
  return {
    kind: "collect-input",
    input: verifyCommandInput(),
    mutation: false,
    requiresConfirmation: false,
    guidance: candidate
      ? `the approved plan is ready for implementation, but its verify command is not configured. A candidate was detected from ${candidate.source}: "${candidate.command}". Ask the PO to confirm that exact command or supply a different real command. Then replace exactly ${PROJECT_ONBOARDING_VERIFY_COMMAND_PLACEHOLDER} in applyAction.argv with the PO's verbatim answer and execute applyAction once; that sanctioned transaction records the verify command and enters implementation atomically. Do not mutate calibration separately.`
      : `the approved plan is ready for implementation, but its verify command is not configured. Ask the PO for this project's real verification command. Then replace exactly ${PROJECT_ONBOARDING_VERIFY_COMMAND_PLACEHOLDER} in applyAction.argv with the PO's verbatim answer and execute applyAction once; that sanctioned transaction records the verify command and enters implementation atomically. Do not mutate calibration separately.`,
    applyAction: commandAction(
      [
        PO_AUTHORITY_REBIND_WRITER, "set-phase", "--phase", "implementation",
        "--verify-command", PROJECT_ONBOARDING_VERIFY_COMMAND_PLACEHOLDER,
      ],
      true,
      true,
      SCHEMA,
      ["ready"],
    ),
    expected: { schema: SCHEMA, statuses: ["ready"] },
  };
}

// NVA-V17-NOKEYASK (backlog: 2026-08-28-onboarding-must-bootstrap-the-trust-
// anchor-once.md and 2026-08-28-a-v1-trust-anchor-makes-the-signature-push-
// route-functionless.md): the two genuine-absence statuses
// `observeLocalTrustAnchorPointer()` distinguishes ("no-plane", "no-directory")
// used to fall through to `pointer.anchor === null` below with no ask at all
// -- a machine that has never had a PO signing key reached "ready" having
// been told nothing about it, and the first person to discover the gap was
// whoever later tried to sign a push. Third sibling of
// `proposeTrustAnchorPointerRepairAction()`/`proposeTrustAnchorPolicyRepairAction()`
// above -- same shape (informational `collect-input`, `mutation: false`, no
// `executable`/`argv`; the PO creates the key themselves, this library never
// writes to the key directory or the machine plane's poKeyDirectory on
// anyone's behalf), its own distinct `input.name` and guidance so a "no key
// at all" message never reads as either dead-pointer repair message: "no key
// exists yet" and "a key's pointer is broken" are different situations with
// different remedies.
export const TRUST_ANCHOR_MODE_PLACEHOLDER = "<existing|new>";

export const TRUST_ANCHOR_DIRECTORY_PLACEHOLDER = "<absolute external key directory>";

export const TRUST_ANCHOR_HUMAN_NAME_PLACEHOLDER = "<human attribution>";

export const TRUST_ANCHOR_EXISTING_KEY_PLACEHOLDER = "<absolute existing key path|none>";
