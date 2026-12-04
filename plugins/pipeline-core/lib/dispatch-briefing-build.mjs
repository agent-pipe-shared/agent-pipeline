// SPDX-License-Identifier: SUL-1.0
/**
 * Renders the complete Goldfish briefing from a closed package (`dispatch-briefing.mjs build`,
 * PO decision D78): the binding block the binding builder generates, the native host-commit
 * rule, the return contract and all six fields of `templates/prompts/goldfish-task.md`.
 *
 * The judgment fields (goal, context, targeted checks, forbidden, stops, model rationale) come
 * from the package; every fact comes from its owner -- the binding from the binding builder, the
 * calibration file, project, handover and Verify command from the repository's own calibration.
 * The rendered text ends in one generator marker line whose digest covers the rest of the text,
 * so a dispatch hook can tell a generated briefing from a hand-edited or freehand one.
 *
 * Everything here is pure apart from reading the calibration and probing path existence; the
 * caller (scripts/dispatch-briefing.mjs) owns the binding call and any file write.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DISPATCH_ADMISSION_BRIEFING_RUNNERS, GENERATED_PATHS_MAX, NATIVE_GOLDFISH_BRANCH_DIRECTIVE, NATIVE_GOLDFISH_HOST_DIRECTIVE, generatedPathCovers, isGeneratedPathList, parseNativeGoldfishBriefing } from "./native-goldfish-host-return.mjs";
import { resolveAuthorityArtifactPath } from "./project-authority.mjs";
import {
  GRAMMAR_CARD, GRAMMAR_DENIAL_GUIDANCE, GRAMMAR_DENIAL_REMEDY, GRAMMAR_DENIAL_REMEDY_SHORT, READ_COMMAND_UNSUPPORTED_CODE, READ_COMMAND_UNSUPPORTED_GUIDANCE, READ_COMMAND_UNSUPPORTED_NOTE,
  READ_SCOPE_DENIAL_CODE, READ_SCOPE_DENIAL_GUIDANCE, READ_SCOPE_DENIAL_REMEDY, READ_TARGET_CODE, READ_TARGET_EXACT_FILE_ADVICE,
} from "./grammar-denials-core.mjs";

export const BRIEFING_PACKAGE_SCHEMA = "pipeline.dispatch-briefing-package.v1";
export const BRIEFING_BUILD_SCHEMA = "pipeline.dispatch-briefing.build.v1";
export const GENERATOR_MARKER_PREFIX = "<!-- pipeline-briefing-generator:v1 sha256=";
const GENERATOR_MARKER_LINE = /^<!-- pipeline-briefing-generator:v1 sha256=([a-f0-9]{64}) -->$/u;
const GENERATOR_MARKER_ANY = /<!-- pipeline-briefing-generator:/gu;

const REQUIRED_STRINGS = Object.freeze(["id", "item", "agentType", "modelId", "check", "title", "ac", "goal"]);
// effortEscalation: the model-policy act (MP-05 or MP-07) that authorises an agent definition effort above its route effort; the
// binding validates the closed value exactly as for the --effort-escalation flag (DBG-EFFORT-ESCALATION-UNKNOWN).
// M1.4: `module` + `modulePlan` (a PRD holding the approved architecture design) name the module the dispatch belongs to; both or neither.
const OPTIONAL_STRINGS = Object.freeze(["schema", "modelWhy", "broader", "spec", "criterion", "budgetRationale", "reconNote", "runner", "effortEscalation", "module", "modulePlan", "pinUpdateRule"]);
// D75 (A): where a recon note may live; the same rule validates the package field and the generator's --recon-note flag.
export const RECON_NOTE_PREFIXES = Object.freeze(["scratch/", "specs/"]);
const REQUIRED_LISTS = Object.freeze(["paths", "context", "targeted"]);
const OPTIONAL_LISTS = Object.freeze(["newFiles", "forbidden", "stops", "facts"]);
// C72 B32: an example value per field, printed by DBG-PACKAGE-FIELD-MISSING so a package written from memory needs no second read.
const FIELD_EXAMPLES = Object.freeze({ id: "ALF-T1", item: "sample-slug", agentType: "goldfish-implementor", modelId: "claude-sonnet-5-5", check: "app/core/a.test.mjs", title: "Add the core module", ac: "AC-1", goal: "One sentence: the outcome of this slice." });
const LIST_EXAMPLES = Object.freeze({ paths: ["app/core/a.mjs", "app/core/a.test.mjs"], context: ["`app/core/a.mjs` — the module."], targeted: ["`node --test app/core/a.test.mjs` (green)"], newFiles: ["app/core/a.mjs", "app/core/a.test.mjs"] });
const KNOWN_KEYS = new Set([...REQUIRED_STRINGS, ...OPTIONAL_STRINGS, ...REQUIRED_LISTS, ...OPTIONAL_LISTS, "estimatedToolCalls", "visualCheck", "parallelCorrection", "checkTimeoutSeconds", "generatedPaths", "buildLast"]);
// C67 TC2 (ADR-0124): `buildLast` is exactly one of { goldfish: <argv string> } (the Goldfish runs it as its last step) or { command: <argv string> } (the coordinator runs it after integration).
const BUILD_LAST_KEYS = Object.freeze(["command", "goldfish"]);
const BUILD_LAST_COMMAND_MAX = 300;
export function isBuildLast(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 1 && BUILD_LAST_KEYS.includes(keys[0]) && nonEmpty(value[keys[0]]) && value[keys[0]].length <= BUILD_LAST_COMMAND_MAX && !/[\r\n\0]/u.test(value[keys[0]]);
}
// C66 WP-3 (plan S1 change A, interface frozen before Wave 1): the capture CLI's own default bound and the briefed cap of the package field.
export const DEFAULT_CHECK_TIMEOUT_SECONDS = 600;
export const CHECK_TIMEOUT_SECONDS_MAX = 3600;
// C23 (Antigravity greenfield report: five attempts at the package fields): the help text is built from the lists the validator uses, so it cannot drift from them.
export const BRIEFING_PACKAGE_FIELDS_HELP = `Package fields (JSON object, ${BRIEFING_PACKAGE_SCHEMA}):
  required strings: ${REQUIRED_STRINGS.join(", ")}
  required lists of strings: ${REQUIRED_LISTS.join(", ")}
  optional strings: ${OPTIONAL_STRINGS.join(", ")}
  optional lists of strings: ${OPTIONAL_LISTS.join(", ")}
  optional: estimatedToolCalls (positive integer), visualCheck ({ question, evidencePath }), parallelCorrection (boolean), checkTimeoutSeconds (integer 1 to 3600; the bound of each captured check, default 600)
  optional pair, together or not at all (ADR-0124): generatedPaths (1 to ${GENERATED_PATHS_MAX} repository-relative files or directory prefixes ending in "/", never in the write scope or a protected path) and buildLast ({ "goldfish": <argv string> } run by the Goldfish as its last step, or { "command": <argv string> } run by the coordinator after integration)`;
/** C68 D5 (A1): the JSON skeleton of a briefing package, built from the same lists the validator uses (required fields only; `BRIEFING_PACKAGE_FIELDS_HELP` names the optional ones). */
export function briefingPackageSkeleton() {
  return { schema: BRIEFING_PACKAGE_SCHEMA, ...Object.fromEntries(REQUIRED_STRINGS.map((key) => [key, `<${key}>`])), ...Object.fromEntries(REQUIRED_LISTS.map((key) => [key, [`<${key} entry>`]])) };
}
// C18-15 (AC-239): an optional visual check; a closed { question, evidencePath } object, rendered as a fixed block in field 3.
const VISUAL_CHECK_KEYS = Object.freeze(["evidencePath", "question"]);
const VISUAL_QUESTION_MAX = 300;
const VISUAL_PATH_MAX = 240;

/** A visual-check evidence path: a repository-relative file under specs/<feature>/evidence/ (no .., ., .git, backslash or absolute form). */
export function isVisualEvidencePath(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > VISUAL_PATH_MAX) return false;
  if (/[\\\0\r\n]/u.test(value) || value.startsWith("/") || /^[A-Za-z]:/u.test(value)) return false;
  const parts = value.split("/");
  if (parts.some((part) => part === "" || part === "." || part === ".." || part === ".git")) return false;
  return parts.length >= 4 && parts[0] === "specs" && parts[2] === "evidence";
}

/** A visual check is exactly { question, evidencePath }: a one-line question and an evidence path under specs/<feature>/evidence/. */
export function isVisualCheck(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value).sort();
  if (keys.length !== VISUAL_CHECK_KEYS.length || keys.some((key, index) => key !== VISUAL_CHECK_KEYS[index])) return false;
  const { question, evidencePath } = value;
  return nonEmpty(question) && question.length <= VISUAL_QUESTION_MAX && !/[\r\n\0]/u.test(question) && isVisualEvidencePath(evidencePath);
}
const TOOL_BUDGET_LINE = /Tool budget[^\n]*≤(\d+) tool uses/u;
// A repository-relative file named inside a targeted command (`node <path> ...`, a backticked path).
const NAMED_PATH = /(?<![\w./-])((?:[\w-]+\/)+[\w.-]+\.(?:mjs|cjs|js|ts|md|json|ya?ml))(?![\w/-])/gu;

/** A typed package refusal; the code is always a DBG-PACKAGE-* identifier and the message names the repair. */
export class BriefingPackageRefusal extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BriefingPackageRefusal";
    this.code = code;
  }
}
const refuse = (code, message) => { throw new BriefingPackageRefusal(code, message); };
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const nonEmpty = (value) => typeof value === "string" && value.trim() !== "";

/** A recon note reference: a repository-relative file path under scratch/ or specs/ (no .., ., .git or backslash segments). */
export function isReconNotePath(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 240
    && !/[\\\0\r\n]/u.test(value) && !value.startsWith("/") && !/^[A-Za-z]:/u.test(value)
    && RECON_NOTE_PREFIXES.some((prefix) => value.startsWith(prefix) && value.length > prefix.length)
    && value.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part !== ".git");
}

// C66 WP-3 (S8 change A): the checks run in stages that each refused by itself, so a package written from memory met one stop per stage.
// The checks below run as one pass. A check that cannot run because a field it reads is unusable is named "not checked yet", never skipped silently.
const NOT_CHECKED_BINDING = "binding-stage checks (path form DBG-PATH-INVALID, acceptance row DBG-AC-ROW-MISSING, queue row, scope overlap) run once the package itself is valid";
const NOT_CHECKED_PATHS = "path existence (needs usable \"paths\", \"targeted\" and \"check\")";

/** The names of the package's files that do not exist; declared new files are exempt. Pure apart from `exists`. */
function missingPackagePaths(pkg, exists) {
  const declaredNew = new Set(pkg.newFiles ?? []);
  return namedPackagePaths(pkg).filter((rel) => !declaredNew.has(rel) && !exists(rel));
}
const pathMissingMessage = (missing) => `the package names paths that do not exist: ${missing.join(", ")}; repair: every path is read relative to the project root (--root), forward slashes, never absolute (\`rg --files <directory>\` lists what exists); correct each path, or list it in both "paths" and "newFiles" when the dispatch creates it ("paths" declares the non-empty write scope; "newFiles" exempts created files from this existence check and merges any extra created file into the write scope); for a greenfield slice whose files are all to be created, add exactly this to the package: "newFiles": ${JSON.stringify(missing)} (and the same files in "paths")`;
const pathsUsable = (pkg) => nonEmpty(pkg.check) && [pkg.paths, pkg.targeted].every((list) => Array.isArray(list) && list.every(nonEmpty))
  && (pkg.newFiles === undefined || (Array.isArray(pkg.newFiles) && pkg.newFiles.every(nonEmpty))) && (pkg.reconNote === undefined || typeof pkg.reconNote === "string");

/**
 * Closed schema, one pass: returns `{ problems, notChecked, pathsChecked }`. Every problem is `{ code, message, check }` (`check` names the
 * stage a dry run reports it under). Throws only for a value that is not an object, since nothing else can be read from it. Path existence
 * runs only when the caller passes `exists`.
 */
const NODE_TEST_COMMAND = /^node(?:\.exe)?\s+--test(?:\s+(.*))?$/u;
/** The first directory argument of a `node --test ...` command (a trailing separator, or the probe says so; a flag or a glob is never one), or null. */
function nodeTestDirectoryArgument(command, isDirectory) {
  const match = NODE_TEST_COMMAND.exec(String(command).trim());
  if (match === null) return null;
  // C72 C1: only the command tokens count; a parenthesis, `#`, `;`, `|`, `&`, or a dash/em dash standing alone starts prose or another command.
  const tokens = [];
  for (const raw of (match[1] ?? "").split(/\s+/u).filter(Boolean)) {
    if (/^(?:[(#;|&]|[—–]$|-{2}$)/u.test(raw)) break;
    const ended = /[;|&]+$/u.test(raw);
    tokens.push(ended ? raw.replace(/[;|&]+$/u, "") : raw);
    if (ended) break;
  }
  for (const raw of tokens) {
    const argument = raw.replace(/^["']|["']$/gu, "");
    if (argument === "" || argument.startsWith("-") || /[*?{}[\]]/u.test(argument)) continue;
    if (/[/\\]$/u.test(argument) || isDirectory(argument)) return argument;
  }
  return null;
}

export function collectBriefingPackageProblems(pkg, { exists, isDirectory: isDirectoryProbe } = {}) {
  if (pkg === null || typeof pkg !== "object" || Array.isArray(pkg)) {
    refuse("DBG-PACKAGE-SHAPE", `a briefing package is one JSON object (${BRIEFING_PACKAGE_SCHEMA}); repair: write the package as a JSON object`);
  }
  const problems = [];
  const note = (code, message, check = "package-fields") => { problems.push({ code, message, check }); };
  const unknown = Object.keys(pkg).filter((key) => !KNOWN_KEYS.has(key)).sort();
  if (unknown.length > 0) {
    note("DBG-PACKAGE-KEY-UNKNOWN", `unknown package keys ${unknown.join(", ")}; repair: remove them (known keys: ${[...KNOWN_KEYS].sort().join(", ")})`);
  }
  if (pkg.schema !== undefined && pkg.schema !== BRIEFING_PACKAGE_SCHEMA) {
    note("DBG-PACKAGE-SCHEMA", `package schema ${JSON.stringify(pkg.schema)} is not ${BRIEFING_PACKAGE_SCHEMA}; repair: set "schema" to ${BRIEFING_PACKAGE_SCHEMA} or omit it`);
  }
  for (const key of REQUIRED_STRINGS) {
    if (!nonEmpty(pkg[key])) note("DBG-PACKAGE-FIELD-MISSING", `package field "${key}" must be a non-empty string; repair: fill it in the package, for example "${key}": ${JSON.stringify(FIELD_EXAMPLES[key] ?? "<text>")}`);
  }
  for (const key of OPTIONAL_STRINGS) {
    if (pkg[key] !== undefined && !nonEmpty(pkg[key])) note("DBG-PACKAGE-FIELD-TYPE", `package field "${key}" must be a non-empty string when present; repair: fill it or remove it`);
  }
  // C33-FR2 (T17 (4)): the rule is one sentence on one line; it is printed in the permission section of the briefing.
  if (nonEmpty(pkg.pinUpdateRule) && /[\r\n\0]/u.test(pkg.pinUpdateRule.trim())) {
    note("DBG-PACKAGE-FIELD-TYPE", `package field "pinUpdateRule" must be one sentence on one line (which pinned assertion may be restated in place, and why); repair: shorten it to one line or remove the field`);
  }
  if (pkg.reconNote !== undefined && !isReconNotePath(pkg.reconNote)) {
    note("DBG-PACKAGE-FIELD-TYPE", `package field "reconNote" must be a repository-relative file path under ${RECON_NOTE_PREFIXES.join(" or ")}; repair: write the recon note there and name its path, or remove the field`);
  }
  if (pkg.visualCheck !== undefined && !isVisualCheck(pkg.visualCheck)) {
    note("DBG-PACKAGE-FIELD-TYPE", `package field "visualCheck" must be exactly { "question": <one line, at most ${VISUAL_QUESTION_MAX} characters>, "evidencePath": <repository-relative file under specs/<feature>/evidence/> } when present; repair: fix both members or remove the field`);
  }
  const hasModule = pkg.module !== undefined;
  if (hasModule !== (pkg.modulePlan !== undefined)) {
    note("DBG-PACKAGE-FIELD-MISSING", `package fields "module" and "modulePlan" come together; repair: give both (the module id and the repository-relative PRD that holds the approved architecture design) or neither`);
  }
  for (const key of [...REQUIRED_LISTS, ...OPTIONAL_LISTS]) {
    const value = pkg[key];
    if (value === undefined && OPTIONAL_LISTS.includes(key)) continue;
    // M1.4: a package that names a module may omit the write list; the scope is then derived from the module cut.
    if (key === "paths" && value === undefined && hasModule && pkg.modulePlan !== undefined) continue;
    if (!Array.isArray(value) || value.length === 0 && REQUIRED_LISTS.includes(key) || !value.every(nonEmpty)) {
      note(REQUIRED_LISTS.includes(key) && value === undefined ? "DBG-PACKAGE-FIELD-MISSING" : "DBG-PACKAGE-FIELD-TYPE",
        `package field "${key}" must be ${REQUIRED_LISTS.includes(key) ? "a non-empty" : "an"} array of non-empty strings; repair: fill it in the package, for example "${key}": ${JSON.stringify(LIST_EXAMPLES[key] ?? ["<text>"])}${key === "paths" ? " (a file the dispatch creates goes into \"paths\" and \"newFiles\" both)" : ""}`);
    }
  }
  // C68 D5 (R13): set-phase --verify-command refuses `node --test <directory>` (Node 24: "Cannot find module"); a targeted check of that form is the same defect.
  // `isDirectory` is the caller's probe; without one an existing path with no file extension counts as a directory, and a trailing separator always does.
  const isDirectory = typeof isDirectoryProbe === "function" ? isDirectoryProbe : typeof exists === "function" ? (path) => exists(path) && !/\.[A-Za-z0-9]+$/u.test(path.split("/").pop()) : () => false;
  for (const command of Array.isArray(pkg.targeted) ? pkg.targeted.filter(nonEmpty) : []) {
    const directory = nodeTestDirectoryArgument(command, isDirectory);
    if (directory !== null) {
      note("DBG-CHECK-NODE-TEST-DIRECTORY", `targeted check "${command}" passes the directory ${directory} to \`node --test\`, which fails on Node 24 ("Cannot find module"); repair: use a glob or explicit test files instead, e.g. \`node --test "${directory.replace(/[/\\]+$/u, "")}/**/*.test.mjs"\`; give the run a per-test timeout so one hanging test fails fast with its own name: \`node --test --test-timeout=120000 "${directory.replace(/[/\\]+$/u, "")}/**/*.test.mjs"\``);
    }
  }
  if (pkg.estimatedToolCalls !== undefined && (!Number.isSafeInteger(pkg.estimatedToolCalls) || pkg.estimatedToolCalls < 1)) {
    note("DBG-PACKAGE-FIELD-TYPE", `package field "estimatedToolCalls" must be a positive integer when present; repair: give the estimated tool calls of the whole test-first cycle`);
  }
  if (pkg.parallelCorrection !== undefined && typeof pkg.parallelCorrection !== "boolean") {
    note("DBG-PACKAGE-FIELD-TYPE", `package field "parallelCorrection" must be a boolean when present; repair: set "parallelCorrection": true for a single-module parallel correction slice (ADR-0114), or omit it when one Correction Goldfish owns the batch`);
  }
  if (pkg.checkTimeoutSeconds !== undefined && (!Number.isSafeInteger(pkg.checkTimeoutSeconds) || pkg.checkTimeoutSeconds < 1 || pkg.checkTimeoutSeconds > CHECK_TIMEOUT_SECONDS_MAX)) {
    note("DBG-PACKAGE-FIELD-TYPE", `package field "checkTimeoutSeconds" must be an integer from 1 to ${CHECK_TIMEOUT_SECONDS_MAX} when present; repair: set the bound in seconds that the capture of each check may run, or omit it for the ${DEFAULT_CHECK_TIMEOUT_SECONDS} s default`);
  }
  // C37-ENFORCE-AGY-PARITY: prevent test-light multi-feature / multi-file implementation bundles when `command:<id>` is used as the check:
  // any `goldfish-implementor` slice that bundles >=2 distinct `AC-*` criteria or >=2 code files under `command:<id>` MUST bind at least
  // one writable test file in `paths`, `newFiles`, or `check` so the implementor can actually author dedicated tests in its write scope.
  const distinctAcIds = [...new Set([...String(pkg.ac ?? "").matchAll(/\bAC-\d+\b/gu)].map((m) => m[0]))];
  const commandChecked = typeof pkg.check === "string" && pkg.check.startsWith("command:");
  const declaredWritePaths = [...(Array.isArray(pkg.paths) ? pkg.paths : []), ...(Array.isArray(pkg.newFiles) ? pkg.newFiles : []), ...(commandChecked || String(pkg.check ?? "").startsWith("document:") ? [] : [pkg.check])];
  if (!problems.some((problem) => problem.code.startsWith("DBG-PACKAGE-FIELD")) && pkg.agentType === "goldfish-implementor" && pkg.parallelCorrection !== true
    && distinctAcIds.length >= 1 && (distinctAcIds.length >= 2 || (commandChecked && declaredWritePaths.length >= 2))) {
    const TEST_FILE_PATTERN = /(?:^|[\\/])(?:tests?[\\/]|__tests__[\\/]|[\w.-]+(?:[-_.](?:test|spec))\.[A-Za-z0-9]+|test_[\w.-]+\.[A-Za-z0-9]+)/iu;
    if (!declaredWritePaths.some((entry) => typeof entry === "string" && TEST_FILE_PATTERN.test(entry))) {
      note("DBG-AC-TEST-REQUIRED", `goldfish-implementor package targeting ${distinctAcIds.join(", ")} bundles multiple criteria or multiple files under ${pkg.check} without any writable test file in paths or newFiles; repair: include at least one test file (e.g. *.test.mjs, *.spec.ts, tests/*) in paths/newFiles so dedicated tests are authored in the slice's write scope`);
    }
  }
  // C67 TC2 (ADR-0124): declared generated paths come with the one build-last step that regenerates them, and are never part of the write scope.
  const hasGenerated = pkg.generatedPaths !== undefined;
  const generatedListOk = hasGenerated && isGeneratedPathList(pkg.generatedPaths);
  if (hasGenerated && !generatedListOk) {
    note("DBG-PACKAGE-FIELD-TYPE", `package field "generatedPaths" must be an array of 1 to ${GENERATED_PATHS_MAX} distinct repository-relative file paths or directory prefixes ending in "/" (no .., ., .git, backslash or absolute form) when present; repair: fix the entries, or remove the field together with "buildLast"`);
  }
  if (pkg.buildLast !== undefined && !isBuildLast(pkg.buildLast)) {
    note("DBG-PACKAGE-FIELD-TYPE", `package field "buildLast" must be exactly { "goldfish": <argv string> } (the Goldfish runs it as its last step) or { "command": <argv string> } (the coordinator runs it after integration), one line of at most ${BUILD_LAST_COMMAND_MAX} characters, when present; repair: fix it, or remove the field together with "generatedPaths"`);
  }
  if (hasGenerated !== (pkg.buildLast !== undefined)) {
    note("DBG-PACKAGE-FIELD-MISSING", `package fields "generatedPaths" and "buildLast" come together; repair: name the build-last step that regenerates the declared output ("buildLast": { "goldfish": <argv string> } or { "command": <argv string> }), or give neither`);
  }
  if (generatedListOk) {
    const written = declaredWritePaths.filter((path) => typeof path === "string");
    const overlapping = pkg.generatedPaths.filter((entry) => written.some((path) => generatedPathCovers(entry, path)));
    if (overlapping.length > 0) {
      note("DBG-PACKAGE-GENERATED-OVERLAP", `generatedPaths ${overlapping.join(", ")} cover files of the write scope (paths, newFiles or the check); a declared generated path is regenerated by the build-last step and never written by the dispatch; repair: remove the overlapping entry from "generatedPaths" or the file from "paths"/"newFiles"`);
    }
  }
  const notChecked = [];
  let pathsChecked = false;
  if (typeof exists === "function") {
    if (pathsUsable(pkg)) {
      pathsChecked = true;
      const missing = missingPackagePaths(pkg, exists);
      if (missing.length > 0) note("DBG-PACKAGE-PATH-MISSING", pathMissingMessage(missing), "package-paths");
    } else notChecked.push(NOT_CHECKED_PATHS);
  }
  if (problems.length > 0) notChecked.push(NOT_CHECKED_BINDING);
  return { problems, notChecked, pathsChecked };
}

/** One refusal for a collected problem list: the first code, every message; a single defect keeps its own message byte for byte. */
function refuseCollected({ problems, notChecked, pathsChecked }) {
  const error = new BriefingPackageRefusal(problems[0].code, problems.length === 1 ? problems[0].message
    : `the package has ${problems.length} ${problems.every((problem) => problem.code.startsWith("DBG-PACKAGE-FIELD")) ? "field problems" : "problems"}, all listed here; ${problems.map((problem, index) => `(${index + 1}) ${problem.message}`).join(" ")} — not checked yet: ${notChecked.join("; ")}.`);
  error.problems = problems;
  error.pathsChecked = pathsChecked;
  throw error;
}

/** Closed schema: unknown keys, missing fields and wrongly typed fields are refusals, never ignored; one answer lists them all. */
export function validateBriefingPackage(pkg, options = {}) {
  const collected = collectBriefingPackageProblems(pkg, options);
  if (collected.problems.length > 0) refuseCollected(collected);
  return pkg;
}

// C66 WP-3 (plan S8 change B, the function; the `prepare-dispatch.mjs package` verb that calls it arrives with WP-10): a package a Goldfish
// briefing can start from. It derives what the source holds (ids, item, scope, check, module reference), writes a fill-slot marker into every
// field only a person can judge, and invents no key. The returned package passes `validateBriefingPackage` as written.
export const PACKAGE_SKELETON_SOURCES = Object.freeze(["queue-row", "module-slice", "correction"]);
const fillSlot = (name, hint) => `<FILL: ${name} - ${hint}>`;
const FILL_STRINGS = Object.freeze({ agentType: "goldfish-implementor, goldfish-deep or goldfish-mechanic", modelId: "the configured model id of the tier", title: "one line", ac: "the acceptance criteria, e.g. AC-1, AC-2", goal: "the outcome in one paragraph" });
const FILL_LISTS = Object.freeze({ context: "the files the Goldfish reads first", targeted: "the targeted check commands" });
const TEST_FILE_SPELLING = /\.test\.(?:mjs|cjs|js)$/u;
const skeletonInvalid = (message) => refuse("DBG-PACKAGE-SOURCE-INVALID", `${message}; repair: pass the fields the source kind needs (queue-row: row { id, delivery.itemId, writeScope }; module-slice: sliceId, item, module, modulePlan; correction: id, item, findings)`);

export function buildBriefingPackageSkeleton(source) {
  const kind = source !== null && typeof source === "object" ? source.kind : undefined;
  if (!PACKAGE_SKELETON_SOURCES.includes(kind)) {
    refuse("DBG-PACKAGE-SOURCE-UNKNOWN", `unknown package source ${JSON.stringify(kind ?? null)}; the sources are ${PACKAGE_SKELETON_SOURCES.join(", ")}; repair: name one of them as "kind"`);
  }
  const derived = { schema: BRIEFING_PACKAGE_SCHEMA };
  if (kind === "queue-row") {
    const row = source.row;
    const itemId = row?.delivery?.itemId;
    const scope = Array.isArray(row?.writeScope) ? row.writeScope.filter(nonEmpty) : [];
    if (!nonEmpty(row?.id) || !nonEmpty(itemId) || scope.length === 0) skeletonInvalid("the queue row has no id, no delivery item or no write scope");
    const check = scope.find((path) => TEST_FILE_SPELLING.test(path));
    Object.assign(derived, { id: row.id, item: itemId.replace(/^pipeline\./u, ""), paths: scope, ...(check === undefined ? {} : { check }) });
  } else if (kind === "module-slice") {
    if (![source.sliceId, source.item, source.module, source.modulePlan].every(nonEmpty)) skeletonInvalid("the module slice has no sliceId, item, module or modulePlan");
    Object.assign(derived, { id: source.sliceId, item: source.item, module: source.module, modulePlan: source.modulePlan });
  } else {
    const findings = Array.isArray(source.findings) ? source.findings.filter(nonEmpty) : [];
    if (!nonEmpty(source.id) || !nonEmpty(source.item) || findings.length === 0) skeletonInvalid("the correction has no id, item or findings");
    Object.assign(derived, {
      id: source.id, item: source.item,
      goal: `Correct the Critic findings ${findings.join(", ")} in the files of the write scope, each at its shared cause, and test every correction.`,
      ...(Array.isArray(source.paths) && source.paths.every(nonEmpty) && source.paths.length > 0 ? { paths: source.paths } : {}),
      ...(nonEmpty(source.check) ? { check: source.check } : {}),
    });
  }
  const pkg = { ...derived };
  const fillSlots = [];
  for (const [name, hint] of Object.entries(FILL_STRINGS)) {
    if (pkg[name] === undefined) { pkg[name] = fillSlot(name, hint); fillSlots.push(name); }
  }
  if (pkg.check === undefined) { pkg.check = fillSlot("check", "one .test.mjs file of the write scope"); fillSlots.push("check"); }
  if (pkg.paths === undefined && pkg.module === undefined) { pkg.paths = [fillSlot("paths", "the exact files of the write scope")]; fillSlots.push("paths"); }
  for (const [name, hint] of Object.entries(FILL_LISTS)) { pkg[name] = [fillSlot(name, hint)]; fillSlots.push(name); }
  return { package: pkg, fillSlots };
}

// PF-65: a package naming more delivery files than this, with no coordinator facts, makes a bounded implementor spend its tool budget on orientation.
export const ORIENTATION_PATH_BOUND = 6;

/** The estimate floor 8 + 3 x delivery paths + 5 x targeted checks (C67 TO1, T38): the 5 calls per check are the RED run, the GREEN run, the final rerun, reading the result and one wait. */
export function estimateFloor(pkg) {
  return 8 + 3 * new Set(pkg.paths).size + 5 * (Array.isArray(pkg.targeted) ? pkg.targeted.length : 0);
}

/**
 * Advisory (never blocking) findings about a valid package, as {code, message} warnings: an orientation-heavy delivery
 * without facts, then an estimate below the floor. The floor 8 + 3 x paths + 5 x targeted checks (RED run, GREEN run, final rerun, reading the
 * result, one wait per check) is an uncalibrated heuristic until recorded runs calibrate it.
 */
export function packageAdvisories(pkg) {
  const warnings = [];
  const pathCount = new Set(pkg.paths).size;
  if (pathCount > ORIENTATION_PATH_BOUND && (pkg.facts === undefined || pkg.facts.length === 0)) {
    warnings.push({ code: "DBG-PACKAGE-ORIENTATION-HEAVY", message: `the package names ${pathCount} delivery paths, above the bound ${ORIENTATION_PATH_BOUND}, and carries no coordinator facts, so the implementor will likely spend its tool budget on orientation; repair: add "facts" (what the coordinator already established) or split the outcome` });
  }
  const floor = estimateFloor(pkg);
  if (pkg.estimatedToolCalls === undefined || pkg.estimatedToolCalls < floor) {
    warnings.push({ code: "DBG-PACKAGE-ESTIMATE-LOW", message: `estimatedToolCalls ${pkg.estimatedToolCalls === undefined ? "is absent" : `${pkg.estimatedToolCalls} is below the floor`}; the floor for ${pathCount} delivery path(s) is ${floor} (8 + 3 x paths + 5 x targeted checks); repair: set "estimatedToolCalls" to at least ${floor}` });
  }
  return warnings;
}

/** The hard tool cap the binding builder wrote into field 6 of its skeleton. */
export function skeletonToolBudget(skeleton) {
  const match = TOOL_BUDGET_LINE.exec(skeleton);
  return match ? Number(match[1]) : null;
}

/**
 * Budget for a test-first dispatch (PO 2026-10-21): when the package's estimate exceeds the tier's cap, the next
 * step is the deep tier; past the deep cap the package must carry a grant rationale. Returns the agent type to bind
 * with and whether the estimate still exceeds the cap (then the rationale is rendered for the grant).
 */
export function budgetDecision(pkg, budget) {
  const estimate = pkg.estimatedToolCalls;
  if (estimate === undefined || budget === null || estimate <= budget) return { agentType: pkg.agentType, raised: false, exceeds: false };
  // D193 (PO, 2026-10-29): the tier is never raised silently. An estimate above the cap is refused with the way out named:
  // a grant planned in the package (the dispatcher continues the same agent at the checkpoint, D191), the deep tier chosen
  // on purpose, or a split.
  if (!nonEmpty(pkg.budgetRationale)) {
    refuse("DBG-PACKAGE-BUDGET-EXCEEDED", `estimatedToolCalls ${estimate} exceeds the ${pkg.agentType} cap ${budget}; the tier is not raised silently; repair: add "budgetRationale" (why the outcome needs more calls) so the dispatcher plans a budget grant and continues the same agent at the checkpoint (D191), or set "agentType" to goldfish-deep together with that rationale, or split the outcome into slices with disjoint scopes`);
  }
  return { agentType: pkg.agentType, raised: false, exceeds: true };
}

/** Every path the package names: the write scope, the binding check and each file named in a targeted command. */
export function namedPackagePaths(pkg) {
  const fromTargeted = pkg.targeted.flatMap((command) => [...command.matchAll(NAMED_PATH)].map((match) => match[1]));
  // D195: a `command:<id>` check names a registered command, not a file, so it is not a path that must exist.
  // G20-65: a `document:<path>` check names a file of the write scope, so the file (not the prefixed spelling) must exist or be declared new.
  const checkPath = typeof pkg.check === "string" && pkg.check.startsWith("command:") ? [] : [typeof pkg.check === "string" && pkg.check.startsWith("document:") ? pkg.check.slice("document:".length) : pkg.check];
  return [...new Set([...pkg.paths, ...checkPath, ...fromTargeted, ...(pkg.reconNote === undefined ? [] : [pkg.reconNote])])];
}

/** A named path must exist unless the package declares it new; a wrong briefed path costs a whole dispatch. */
export function assertPackagePathsExist(root, pkg, exists = (rel) => existsSync(join(root, rel))) {
  const missing = missingPackagePaths(pkg, exists);
  if (missing.length > 0) refuse("DBG-PACKAGE-PATH-MISSING", pathMissingMessage(missing));
}

const BOUNDARY_POLICY_REL = "architecture/boundary-policy.json";
const DEFAULT_BOUNDARY_LINE_BOUND = 1000;

/** C33b (AGY F3): reads the project's file-length bound and any ratcheted exceptions for `allowedPaths` when `architecture/boundary-policy.json` exists; null otherwise. */
export function resolveBriefingLineBound(root, allowedPaths = [], deps = {}) {
  const exists = deps.exists ?? ((rel) => existsSync(join(root, rel)));
  const readText = deps.readText ?? ((rel) => readFileSync(join(root, rel), "utf8"));
  try {
    if (!exists(BOUNDARY_POLICY_REL)) return null;
    const parsed = JSON.parse(readText(BOUNDARY_POLICY_REL));
    const lineBound = Number.isInteger(parsed?.lineBound) && parsed.lineBound > 0 ? parsed.lineBound : DEFAULT_BOUNDARY_LINE_BOUND;
    const ratchets = (Array.isArray(parsed?.exceptions) ? parsed.exceptions : [])
      .filter((entry) => entry?.rule === "over-line-bound" && typeof entry.path === "string" && allowedPaths.includes(entry.path) && Number.isInteger(entry.maxLines) && entry.maxLines > 0)
      .map((entry) => ({ path: entry.path, maxLines: entry.maxLines }));
    return Object.freeze({ lineBound, ratchets });
  } catch { return null; }
}

/** The calibration file, project, handover and Verify command, read from the repository's own resolved calibration. */
export function resolveBriefingCalibration(root, deps = {}) {
  const resolveArtifact = deps.resolveArtifact ?? resolveAuthorityArtifactPath;
  const readText = deps.readText ?? ((path) => readFileSync(path, "utf8"));
  const howToCalibrate = "repair: run the Pipeline onboarding for this repository (pipeline-start), which writes the calibration";
  let artifact;
  try { artifact = resolveArtifact("calibration", { rootDir: root }); }
  catch { refuse("DBG-PACKAGE-CALIBRATION-UNRESOLVED", `the project calibration cannot be resolved; ${howToCalibrate}`); }
  if (!artifact?.exists) refuse("DBG-PACKAGE-CALIBRATION-UNRESOLVED", `no project calibration file exists (expected ${artifact?.relPath ?? "the calibration file"}); ${howToCalibrate}`);
  let calibration;
  try { calibration = JSON.parse(readText(artifact.path)); }
  catch { refuse("DBG-PACKAGE-CALIBRATION-INVALID", `${artifact.relPath} is not readable JSON; repair: fix the calibration file`); }
  if (calibration === null || typeof calibration !== "object" || Array.isArray(calibration) || !nonEmpty(calibration.project)) {
    refuse("DBG-PACKAGE-CALIBRATION-INVALID", `${artifact.relPath} names no "project"; repair: add the project name to the calibration file`);
  }
  if (!nonEmpty(calibration.handover)) {
    refuse("DBG-PACKAGE-CALIBRATION-INVALID", `${artifact.relPath} names no "handover"; repair: add the handover path to the calibration file`);
  }
  return Object.freeze({
    path: artifact.relPath,
    project: calibration.project,
    handover: calibration.handover,
    verify: nonEmpty(calibration.verify) ? calibration.verify : null,
  });
}

const bullets = (list) => list.map((entry) => `- ${entry}`).join("\n");

/** D75 (A): the recon note as one more context file; nothing at all unless the package carries the field. */
function reconContextLine(pkg) {
  return pkg.reconNote === undefined ? "" : `\n- \`${pkg.reconNote}\` — recon note: read it first; it corrects the premise of the earlier attempt that was stopped as wrong-premise.`;
}

/** The skeleton's architecture context lines for field 2 (empty when no module owns a scope path). */
function architectureLines(skeleton) {
  const after = skeleton.split("### 2. Context files\n\n")[1] ?? "";
  return after.split("{{CONTEXT_FILES}}")[0].trim();
}

/** Text without its generator marker line, or null when there is not exactly one well-formed marker line. */
function splitMarker(text) {
  if (typeof text !== "string" || (text.match(GENERATOR_MARKER_ANY) ?? []).length !== 1) return null;
  const lines = text.split("\n");
  const index = lines.findIndex((line) => GENERATOR_MARKER_LINE.test(line));
  if (index === -1) return null;
  const digest = GENERATOR_MARKER_LINE.exec(lines[index])[1];
  lines.splice(index, 1);
  return { digest, body: lines.join("\n"), markerIndex: index };
}

// C31-M10 (L13): where a retyped briefing first differs from the generated file. The file is found by the marker digest the prompt carries
// (the generator records no path, so nothing is stored): the generator writes under scratch/ and every such file ends in its own marker line.
const BRIEFING_SCAN_MAX_DEPTH = 3;
const BRIEFING_SCAN_MAX_FILES = 400;
const BRIEFING_SCAN_MAX_BYTES = 262144;
const BRIEFING_SCAN_SKIP = new Set(["agent-out", "clones", "node_modules", ".git"]);
const BRIEFING_SPAN_CHARS = 60;
const SAFE_RELATIVE_PATH = /^[A-Za-z0-9._/-]+$/u;

/** `{ path, text }` of the first intact generated briefing file under `<root>/scratch/` whose marker digest is `digest`, else `null`. Read-only and bounded. */
export function findGeneratedBriefingFile(root, digest) {
  const marker = `${GENERATOR_MARKER_PREFIX}${digest} -->`;
  let scanned = 0;
  const walk = (relative, depth) => {
    let entries;
    try { entries = readdirSync(join(root, relative), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)); } catch { return null; }
    for (const entry of entries) {
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        const hit = depth < BRIEFING_SCAN_MAX_DEPTH && !BRIEFING_SCAN_SKIP.has(entry.name) ? walk(path, depth + 1) : null;
        if (hit !== null) return hit;
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(".md") || !SAFE_RELATIVE_PATH.test(path)) continue;
      if (++scanned > BRIEFING_SCAN_MAX_FILES) return null;
      let text;
      try {
        if (lstatSync(join(root, path)).size > BRIEFING_SCAN_MAX_BYTES) continue;
        text = readFileSync(join(root, path), "utf8");
      } catch { continue; }
      if (text.split("\n").includes(marker) && verifyGeneratedBriefing(text).ok) return { path, text };
    }
    return null;
  };
  return walk("scratch", 0);
}

/**
 * `null` when the two texts are equal, else the first differing position: 1-based `line` and `column`, and the spans of at most
 * 60 characters around it in each text. Line numbers are those of `expectedFile` (marker line included).
 */
function firstBriefingDifference(expectedBody, observedBody, expectedMarkerIndex) {
  let index = 0;
  const limit = Math.min(expectedBody.length, observedBody.length);
  while (index < limit && expectedBody[index] === observedBody[index]) index++;
  if (index === expectedBody.length && index === observedBody.length) return null;
  const before = expectedBody.slice(0, index);
  const bodyLine = before.split("\n").length;
  const span = (text) => JSON.stringify(text.slice(Math.max(0, index - BRIEFING_SPAN_CHARS / 2), Math.max(0, index - BRIEFING_SPAN_CHARS / 2) + BRIEFING_SPAN_CHARS));
  return {
    line: bodyLine + (expectedMarkerIndex <= bodyLine - 1 ? 1 : 0),
    column: index - (before.lastIndexOf("\n") + 1) + 1,
    expected: span(expectedBody),
    observed: span(observedBody),
  };
}

/** Verifies the generator marker: one marker line whose digest equals sha256 over the rest of the text. */
export function verifyGeneratedBriefing(text) {
  const split = splitMarker(text);
  if (split === null) return { ok: false, code: "DBG-GENERATED-MARKER-MISSING" };
  // C23 (Antigravity greenfield, F15, four occurrences): a native tool call drops the final newline of a long retyped text. Nothing else may differ: the digest still covers every other byte.
  if (sha256(split.body) !== split.digest && (split.body.endsWith("\n") || sha256(`${split.body}\n`) !== split.digest)) return { ok: false, code: "DBG-GENERATED-DIGEST-MISMATCH" };
  return { ok: true, code: "DBG-GENERATED-VERIFIED" };
}

/**
 * The dispatch hook's D78 rule, runner-neutral: a briefing carrying the generator marker must verify,
 * and a governed item briefing (a native binding with itemDelivery) must carry the marker. Returns null
 * when the prompt is admitted, else `{ code, message }` whose message names the generator command.
 */
export function generatedBriefingAdmission(prompt, generatorCommand = "node <plugin-root>/scripts/dispatch-briefing.mjs", { requireGenerated = false, root } = {}) {
  if (typeof prompt !== "string") return null;
  const rerun = `\`${generatorCommand} build --package <package.json> --out scratch/briefing-<dispatch-id>.md\``;
  const repair = `repair: write the package (${BRIEFING_PACKAGE_SCHEMA}), run ${rerun}, and dispatch that file's text unchanged`;
  if (prompt.includes("<!-- pipeline-briefing-generator:")) {
    const verified = verifyGeneratedBriefing(prompt);
    if (!verified.ok) {
      const changed = `the Goldfish briefing was changed after the generator rendered it; ${repair}`;
      // C31-M10 (L13): with a repository root, a mismatch names the first differing line and column and orders the generated file to be copied; the refusal itself is unchanged.
      if (verified.code !== "DBG-GENERATED-DIGEST-MISMATCH" || typeof root !== "string") return { code: verified.code, message: changed };
      const observed = splitMarker(prompt);
      const source = findGeneratedBriefingFile(root, observed.digest);
      if (source === null) return { code: verified.code, message: `${changed}; no generated briefing file under scratch/ carries this marker; rerun ${rerun} and copy that file verbatim instead of retyping it` };
      const expected = splitMarker(source.text);
      const difference = firstBriefingDifference(expected.body, observed.body, expected.markerIndex);
      if (difference === null) return { code: verified.code, message: changed };
      return { code: verified.code, message: `the Goldfish briefing was changed after the generator rendered it; first difference at line ${difference.line}, column ${difference.column}: expected ${difference.expected} but the prompt has ${difference.observed}; copy the briefing from ${source.path} verbatim instead of retyping it; ${repair}` };
    }
    // G20-48: the D78 rule is runner-neutral, so an Antigravity binding is parsed too.
    const parsed = parseNativeGoldfishBriefing(prompt, { runners: DISPATCH_ADMISSION_BRIEFING_RUNNERS });
    if (requireGenerated && (!parsed.ok || parsed.binding.itemDelivery === undefined)) {
      return { code: "DBG-GENERATED-BINDING-REQUIRED", message: `a generated Goldfish briefing must carry a valid item-delivery binding; ${repair}` };
    }
    return null;
  }
  const parsed = parseNativeGoldfishBriefing(prompt, { runners: DISPATCH_ADMISSION_BRIEFING_RUNNERS });
  if (!requireGenerated && (!parsed.ok || parsed.binding.itemDelivery === undefined)) return null;
  return { code: "DBG-GENERATED-BRIEFING-REQUIRED", message: `a governed Goldfish item briefing must come from the briefing generator, not be assembled by hand; ${repair}; to start the package, run \`node <plugin-root>/scripts/prepare-dispatch.mjs package\` (it writes a valid package and marks the fields you still fill in)` };
}

const factsBlock = (pkg) => (pkg.facts === undefined ? "" : `\n\nFacts established by the coordinator (do not re-derive):\n\n${pkg.facts.map((fact) => `- ${fact}`).join("\n")}`);

/** C18-15: the fixed Visual check block of field 3; nothing at all unless the package carries a visualCheck. */
function visualCheckBlock(pkg) {
  if (pkg.visualCheck === undefined) return "";
  return `\n\n**Visual check**\n\n- Produce a screenshot of the result, store it at \`${pkg.visualCheck.evidencePath}\`, and answer this question in your report (yes or no plus one sentence): ${pkg.visualCheck.question}\n- Never claim the visual check passed without that file: if you cannot produce the screenshot, report the visual check as not verifiable.`;
}

/** C67 TC2 (ADR-0124): the one field-3 bullet of a package that declares generated paths; nothing at all otherwise. */
function generatedOutputBullet(pkg) {
  if (pkg.generatedPaths === undefined || pkg.buildLast === undefined) return "";
  const named = pkg.generatedPaths.map((path) => `\`${path}\``).join(", ");
  const own = typeof pkg.buildLast.goldfish === "string";
  const step = own
    ? `run \`${pkg.buildLast.goldfish}\` as your last step before the final report and name its result (command and exit code) in the report`
    : `\`${pkg.buildLast.command}\` is the deterministic build command; the coordinator runs it after integration, so do not run it yourself`;
  return `\n- Generated output (ADR-0124): ${named} ${pkg.generatedPaths.length === 1 ? "is" : "are"} declared generated output, not a dirty baseline at dispatch start and never staged by the host commit (outside the write scope); never edit it by hand. Build-last step: ${step}.`;
}

// C18-19 (AC-239): one fixed paragraph, only for a package that carries a criterion and names a test among its paths or its check.
const TEST_PATH = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:tests?|__tests__)\/)/u;
// C68 D9 (T20, PO tile 2026-11-27): "this briefing required test-first" is ONE predicate. Every generated briefing prescribes the test-first order (QG-04/QG-07) in its field 3;
// the briefing REQUIRES it for a delivery that carries tests: a test path stands among the write scope paths or the check. The host reads the same fact back from the stored binding
// (testFirstBriefedFromBinding: an item delivery, and a test path among the write scope and the checks; the binding and the dispatch record have exact key sets, so neither can carry a
// new key) into the dispatch record's log note, where the Critic rubric (critic-protocol.md) reads it. Never a gate. The evidence paragraph below is narrower (it also needs a
// criterion): it asks for the optional testFirst return block.
export function testFirstBriefed(pkg) {
  return [...(Array.isArray(pkg?.paths) ? pkg.paths : []), ...(typeof pkg?.check === "string" ? [pkg.check] : [])].some((path) => typeof path === "string" && TEST_PATH.test(path));
}
export function testFirstBriefedFromBinding(binding) {
  const delivery = binding?.itemDelivery;
  if (delivery === null || typeof delivery !== "object") return false;
  return testFirstBriefed({ paths: [...(Array.isArray(binding.allowedPaths) ? binding.allowedPaths : []), ...(Array.isArray(delivery.checks) ? delivery.checks.map((check) => check?.path) : [])] });
}
const testFirstEvidenceParagraphApplies = (pkg) => typeof pkg?.criterion === "string" && testFirstBriefed(pkg);
export function testFirstEvidenceParagraph(pkg) {
  if (!testFirstEvidenceParagraphApplies(pkg)) return "";
  return `\n\nTest-first evidence in the return (optional, self-attested): add one more key to the JSON object, \`testFirst\`: \`{"red":[{"command":"<the RED command>","exitCode":<its non-zero exit code>,"evidencePath":"<repo-relative evidence file>"}],"greenCommand":"<the GREEN command>"}\`; one combined green run is fine, or, for several green checks, give \`"greenCommands":["<check one>","<check two>"]\` (at most 16 commands) in place of \`greenCommand\`, never both. Write the evidence file${redEvidencePath(pkg) === null ? "" : ` at \`${redEvidencePath(pkg)}\``} with the redacting evidence writer the template names, from the RED run you made before your first production edit: one RED artefact per slice, from a run that failed on a missing-behaviour assertion. A RED run that failed in the test harness (\`require\` in an ES module, a syntax error, a module that cannot be loaded) proves no missing behaviour: the host reads the file and records it as \`red-harness-error\`, not as test-first evidence. The host only checks that each evidence file exists, is a regular non-empty file inside the repository, and shows the result as \`testFirstEvidence\` (attested, unverifiable or absent) in the dispatch record; the flag is for the Critic and the close readback, never a gate, and the host never refuses a commit because of it. It is your own statement plus file existence: nobody observes the order of events.`;
}

// C31-M4 (L8): the briefing asks for test-first evidence but its write scope never named a file for it, so no RED evidence was written.
// C72 W3-S2 (B1, C27, C34, item 8; AC-264): ONE shared definition of the RED evidence file of the dispatch being committed: the literal path `evidence/<this dispatch id>-red-evidence.txt`
// and nothing else (another dispatch's file, a look-alike, a nested or specs/ copy never matches). It lives here because this module has the lightest import graph of the three
// users (the `--help` of the briefing script must run before setup); lib/native-goldfish-host-observation.mjs re-exports it, and the readers of a host commit (the receipt validation,
// the authorship verifier) import it from there. The briefing prints this path; the readers admit it as the one path a host commit may carry beyond the child's claim.
const OWN_RED_EVIDENCE_ID = /^[A-Za-z0-9._-]+$/u;
export function ownRedEvidencePath(dispatchId) {
  return typeof dispatchId === "string" && OWN_RED_EVIDENCE_ID.test(dispatchId) && dispatchId !== "." && dispatchId !== ".." ? `evidence/${dispatchId}-red-evidence.txt` : null;
}
export function isOwnRedEvidencePath(path, dispatchId) {
  const own = ownRedEvidencePath(dispatchId);
  return own !== null && path === own;
}
// C31-M4 (L8) and item 8: the path is null when no testFirst paragraph is rendered.
export function redEvidencePath(pkg) {
  if (testFirstEvidenceParagraphApplies(pkg) === false || typeof pkg.id !== "string") return null;
  return ownRedEvidencePath(pkg.id);
}
function redEvidenceScopeClause(pkg) {
  const path = redEvidencePath(pkg);
  return path === null ? "" : `, plus the optional RED evidence file \`${path}\` (written only by the redacting evidence writer; it is not a changed path and is never a gate)`;
}

// C31-M4 (L7): an Antigravity child runs in its own branch worktree and commits there (agy-native-integrate refuses AGYI-NO-COMMITS otherwise);
// the host-commit line stays byte-identical for every other runner.
const HOST_COMMIT_LINE = "- No `git add`, no `git commit`, no dispatch record: the host commits (NATIVE HOST-COMMIT RULE).";
// C66 WP-3 (greenfield F6): the generic directive says "leave all changes uncommitted for the host", which contradicts the line above for a
// branch-mode child. One rule per runner: the Antigravity briefing prints the branch directive INSTEAD of the generic one (never both).
const commitDirective = (runner) => (runner === "antigravity" ? NATIVE_GOLDFISH_BRANCH_DIRECTIVE : NATIVE_GOLDFISH_HOST_DIRECTIVE);
const reportCommittedClause = (runner) => (runner === "antigravity" ? "the commit on your worktree branch" : "\"nothing committed — host commits\"");

// C66 WP-3 (plan S1 change A, text half): the line that makes the bounded capture form the one a Goldfish copies. The `--timeout` flag
// is printed only when the package sets `checkTimeoutSeconds`; otherwise the CLI's own default bound applies and is stated.
export function boundedCaptureLine(pkg) {
  const set = pkg?.checkTimeoutSeconds;
  const bound = set ?? DEFAULT_CHECK_TIMEOUT_SECONDS;
  return `  Bounded form: capture every check, and the RED run of the test-first step, with \`node <plugin-root>/scripts/capture-evidence.mjs --out <evidence file> --label <label>${set === undefined ? "" : ` --timeout ${set}`} -- <command> [args...]\`; each run is bounded to ${bound} s${set === undefined ? " (the CLI default)" : ""}: past it the whole process tree is ended, the partial output stays in the evidence file and one line starting \`CAPTURE-TIMEOUT\` is printed. Report that as a failed check; never wait past the bound. Per-test timeout: a test command carries one, so one hanging test fails fast with its own name instead of holding the run to the bound above: \`node --test --test-timeout=<ms>\` for node:test (the generator adds \`--test-timeout=120000\` to a briefed \`node --test\` check that sets none), vitest \`--test-timeout=<ms>\`, jest \`--testTimeout=<ms>\`.${pkg?.runner === "codex" ? " Codex: submit EVERY capture-evidence call with the shell tool's escalation flag from the first call (sandbox_permissions: \"require_escalated\" and a one-line justification); a sandbox-first attempt ends in `spawnSync ... EPERM`, which is the sandbox boundary, not a home-directory problem." : ""}${redEvidencePath(pkg) === null ? "" : ` The RED run of the test-first step uses exactly \`--out ${redEvidencePath(pkg)}\`, this dispatch's one RED evidence path (the only evidence path the host commit readers recognise as this dispatch's own); every other check keeps its own \`--out\` file.`}`;
}

function commitLine(pkg, dispatchId) {
  if (pkg?.runner !== "antigravity") return HOST_COMMIT_LINE;
  return `- Own branch worktree (this runner): no dispatch record and no push; the commit rule above is the one that applies to you. The child commits its owned files on its worktree branch with the briefed \`Dispatch: ${dispatchId} (goldfish)\` trailer before reporting (plus \`AI-Assisted: true\`, by explicit pathspec, never \`git add -A\`); the orchestrator integrates that branch, and without a commit \`agy-native-integrate\` refuses with AGYI-NO-COMMITS.`;
}

// Candidate 19 (B1, role rule GF-10): one fixed paragraph, our own wording of the smallest-complete-change rule, for every dispatch that carries a
// criterion except the purely mechanical tier. About 110 words; the rule itself lives in roles/goldfish.md and this is its short rendering.
export function smallestChangeParagraph(pkg) {
  if (typeof pkg?.criterion !== "string" || pkg.agentType === "goldfish-mechanic") return "";
  return `\n\nSmallest complete change (role rule GF-10): before the first edit, list what the change must reach (callers, tests, fixtures, configuration, exports). Deliver the briefed outcome with the smallest change that fully works: reuse what exists, keep the structure, prefer removing code to adding it, and add no abstraction, wrapper, option, dependency or code for later that the briefing did not ask for. Fix a defect once at its shared cause. Moved code keeps its validation and error handling; never shorten validation at a trust boundary, data-loss handling, security or anything the briefing names. Report what you left out on purpose, and any risk, under "Deliberately not changed".`;
}

// Antigravity greenfield 2026-11-10: the briefing said "shared checkout" while the Antigravity guard refuses a code-writing child
// without Workspace "branch" (AGY-NATIVE-WORKSPACE-NOT-ISOLATED, agy-native-goldfish.mjs), so the run followed the briefing into a refusal.
export function worktreeLine(runner) {
  return runner === "antigravity"
    ? "Worktree: own branch workspace — the code-writing child is dispatched with Workspace: \"branch\" (its own git worktree on its own branch); the write scope is disjoint from every other running dispatch."
    : "Worktree: no — shared checkout; the write scope is disjoint from every other running dispatch.";
}

/** Renders the full briefing; `generated` is the binding builder's result for this package. */
// G20-75: the build knows whether the project carries its own copy of the obligations file. Naming the one that exists saves
// every dispatched Goldfish a refused read (GUARD-READ-TARGET-MISSING) of the repository-root path in a consumer project.
export function obligationsReadSentence(obligationsPath) {
  return typeof obligationsPath === "string" && obligationsPath !== ""
    ? `Read \`${obligationsPath.replace(/\\/gu, "/")}\` first (the obligations file that exists for this project)`
    : "Read `templates/prompts/agent-obligations.md` at the repository root first (a project that has no such file reads the identical copy at `${PIPELINE_PLUGIN_ROOT}/templates/prompts/agent-obligations.md`)";
}

// C30J-J18 (consumer report: ~30 shell-guard refusals in a main run, ~70 in subagents; the admitted spellings were unknown beforehand).
// ONE block, read from the guard's own exports (lib/guard/grammar-denials.mjs) so that it prints exactly what a refusal prints and can
// never be typed a second time. The native read-tool refusal's entry names its code from the exported READ_TARGET_CODE (C30J-J26). Pure: no input.
export function admittedShellShapesBlock() {
  return [
    "**Admitted shell shapes (read from the guard's own grammar; the text its refusals print):**",
    "",
    // C75 AF V4: the compact card, generated from the same table, ahead of the long text.
    ...GRAMMAR_CARD,
    "",
    // C68 D5 (A19): the short list the guard prints on a repeat refusal, up front. Inline Node code is refused; the guard's own remediation (grammarRemediation in
    // lib/guard/shell-grammar.mjs, outside this layer) names the route this sentence states; the briefing suite pins the two together.
    GRAMMAR_DENIAL_REMEDY_SHORT[2],
    "Inline Node code (`node -e`, `node -p`) is refused: write the code to a file under `scratch/` with the Write tool, then run `node scratch/<name>.mjs` as its own tool call.",
    "",
    `- \`${READ_COMMAND_UNSUPPORTED_CODE}\`: ${READ_COMMAND_UNSUPPORTED_GUIDANCE} ${READ_COMMAND_UNSUPPORTED_NOTE}`,
    ...Object.entries(GRAMMAR_DENIAL_GUIDANCE).map(([code, guidance]) => `- \`${code}\`: ${guidance}`),
    "",
    "What every shell grammar refusal prints (repair and the complete list of admitted shapes):",
    ...GRAMMAR_DENIAL_REMEDY,
    "",
    `- \`${READ_SCOPE_DENIAL_CODE}\`: ${READ_SCOPE_DENIAL_GUIDANCE}`,
    ...READ_SCOPE_DENIAL_REMEDY.map((line) => `  - ${line}`),
    "",
    `- A refused native Read, Glob or Grep call (\`${READ_TARGET_CODE}\`; the guard prints this advice): ${READ_TARGET_EXACT_FILE_ADVICE}`,
  ].join("\n");
}

// C33-FR2 (T20 (2)): an effort the model justification states ("effort max", "max effort", "effort: max") must be the effort of the
// metadata row, so the briefing carries ONE effort value. A justification that names no effort is unchanged.
const EFFORT_WORD = "max|xhigh|high|medium|low";
const STATED_EFFORT = new RegExp(`\\beffort(?::|=|\\s)+(${EFFORT_WORD})\\b|\\b(${EFFORT_WORD})\\s+effort\\b`, "giu");
export function assertJustificationEffort(modelWhy, effort) {
  if (typeof modelWhy !== "string" || typeof effort !== "string" || effort === "") return;
  for (const match of modelWhy.matchAll(STATED_EFFORT)) {
    const stated = (match[1] ?? match[2]).toLowerCase();
    if (stated !== effort.toLowerCase()) {
      refuse("DBG-MODEL-WHY-EFFORT-DIFFERS", `the model justification states effort ${stated} but the dispatch metadata row carries effort ${effort}; a briefing carries one effort value; repair: reword "modelWhy" to name effort ${effort} (or no effort), or, when ${stated} is the intended effort, change the configured Claude route for this agent type in pipeline.user.yaml (with "effortEscalation" MP-05 or MP-07 when it is above the route) and build again`);
    }
  }
}

const PROSE_TOOL_BUDGET_PATTERNS = Object.freeze([
  /\b(\d+)(?:-|\s+)tool(?:-|\s+)(?:call|use)s?(?:-|\s+)budget\b/giu,
  /\b(\d+)-(?:call|use)\s+(?:tool\s+)?budget\b/giu,
  /\btool(?:-|\s+)(?:call|use)?s?\s*budget\s*(?:of|is|:|=)\s*≤?\s*(\d+)\b(?!\s*(?:%|percent\b))/giu,
  /\bbudget\s+of\s+≤?\s*(\d+)\s+tool(?:-|\s+)(?:call|use)s?\b/giu,
]);
const PROSE_CHECKPOINT_CALL_PATTERN = /\bcheckpoint\s+at\s+(?:about\s+|~)?(?:tool\s+)?call\s+(\d+)\b/giu;

export function assertConsistentProseBudget(pkg, budgetCap) {
  if (!Number.isSafeInteger(budgetCap) || budgetCap <= 0 || !pkg || typeof pkg !== "object") return;
  const checkpoint = Math.floor(budgetCap * 0.8);
  const entries = [
    ...(typeof pkg.goal === "string" ? [["goal", pkg.goal]] : []),
    ...(Array.isArray(pkg.stops) ? pkg.stops.map((line) => ["stops", line]) : []),
    ...(Array.isArray(pkg.forbidden) ? pkg.forbidden.map((line) => ["forbidden", line]) : []),
  ];
  for (const [field, text] of entries) {
    if (typeof text !== "string") continue;
    for (const pattern of PROSE_TOOL_BUDGET_PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        const stated = Number(match[1]);
        if (stated !== budgetCap) {
          refuse("DBG-PACKAGE-BUDGET-CONTRADICTION", `package field "${field}" states tool-call budget ${stated} (${JSON.stringify(match[0])}), which contradicts section 6's authoritative cap ≤${budgetCap} tool uses (80% checkpoint at about call ${checkpoint}); repair: omit hardcoded call counts from "goal", "stops" and "forbidden" (section 6 renders the role's tool budget automatically) or align the prose with ≤${budgetCap}`);
        }
      }
    }
    for (const match of text.matchAll(PROSE_CHECKPOINT_CALL_PATTERN)) {
      const stated = Number(match[1]);
      if (stated !== checkpoint) {
        refuse("DBG-PACKAGE-BUDGET-CONTRADICTION", `package field "${field}" states checkpoint call ${stated} (${JSON.stringify(match[0])}), which contradicts section 6's authoritative 80% checkpoint at about call ${checkpoint} (cap ≤${budgetCap} tool uses); repair: omit hardcoded checkpoint call counts from "goal", "stops" and "forbidden" or align with call ${checkpoint}`);
      }
    }
  }
}

// C33-FR2 (T23 (5)): a test file of the write scope other than the check is a file the dispatch may add cases to; the line that names the
// check says so, so the closed look of the check and the permission to add test cases do not contradict each other.
const TEST_FILE = /\.test\.(?:mjs|cjs|js)$/u;
function addedTestCasesSentence(pkg, allowedPaths) {
  const tests = allowedPaths.filter((path) => TEST_FILE.test(path) && path !== pkg.check);
  return tests.length === 0 ? "" : ` Added test cases: test files named in the write scope are allowed (${tests.join(", ")}); the check named here does not exclude them.`;
}

export function antigravityPathRuleParagraph(runner) {
  if (runner !== "antigravity") return "";
  return "Antigravity path rule (read before your first tool call): native file tools (`read_file`, `write_file`, `edit_file`) accept ABSOLUTE paths only. Prepend your active worktree root directory (shown in `Active Workspaces` / `Command Working Directory` of your session context, `<worktree-root>/<repo-relative-path>`) to every repository-relative path in this briefing. Shell commands (`rg`, `git`, `node`) already run in `<worktree-root>` and take repository-relative paths. Set a `run_command` notification timeout so a hung test cannot hold the session.\n\n";
}

// C66 TC1 (T25): a briefed node test command that sets no timeout is rendered with one, so a hung case fails instead of holding the run.
// `node --test` takes the flag right after --test; the clone-slice tool test-in.mjs passes extra flags through to node --test, so it takes the
// flag after its clone argument (before the test files). A command that already names --test-timeout and any other command stay verbatim.
const DEFAULT_TEST_TIMEOUT_FLAG = "--test-timeout=120000"; // C72 C26: a hung test ends after 2 minutes, not 10
export function withTestTimeout(command) {
  if (typeof command !== "string" || command.includes("--test-timeout")) return command;
  const nodeTest = /(^|`)(node(?:\.exe)?[ \t]+--test)(?=[ \t`]|$)/u;
  if (nodeTest.test(command)) return command.replace(nodeTest, `$1$2 ${DEFAULT_TEST_TIMEOUT_FLAG}`);
  return command.replace(/(^|`)(node(?:\.exe)?[ \t]+\S*test-in\.mjs[ \t]+\S+)(?=[ \t`]|$)/u, `$1$2 ${DEFAULT_TEST_TIMEOUT_FLAG}`);
}

export function renderGoldfishBriefing(pkg, generated, calibration, budget = { raised: false, exceeds: false }, obligationsPath = null, lineBound = null) {
  assertJustificationEffort(pkg.modelWhy, generated.binding?.effort);
  assertConsistentProseBudget(pkg, skeletonToolBudget(generated.skeleton));
  const estimateLines = pkg.estimatedToolCalls === undefined ? "" : [
    `- Estimated tool calls for the whole test-first cycle: ${pkg.estimatedToolCalls}${budget.raised ? ` (above the requested tier's cap, so this dispatch is bound to ${generated.binding.agentType})` : ""}.`,
    ...(budget.exceeds ? [`- Budget grant expected at the 80 % checkpoint: ${pkg.budgetRationale}.`] : []),
  ].map((line) => `${line}\n`).join("");
  const b = generated.binding;
  const meta = generated.skeleton.split("### 6. Dispatch metadata\n\n")[1];
  const arch = architectureLines(generated.skeleton);
  const verify = calibration.verify === null
    ? "- Final integrated Verify: this project calibrates no Verify command."
    : `- Final integrated Verify — Coordinator owner, after the local candidate exists: \`${calibration.verify}\`; not yours to run.`;
  const lineBoundCheck = lineBound === null || lineBound === undefined ? ""
    : `\n- File-length bound (\`architecture/boundary-policy.json\`): keep every owned file at or below ${lineBound.lineBound} lines${lineBound.ratchets.length === 0 ? "" : ` (ratcheted owned exception(s): ${lineBound.ratchets.map((entry) => `\`${entry.path}\` ≤ ${entry.maxLines}`).join(", ")})`}; verify line counts (\`wc -l ${b.allowedPaths.join(" ")}\`) before committing or reporting so no file exceeds the bound.`;
  const body = `${antigravityPathRuleParagraph(pkg.runner)}${obligationsReadSentence(obligationsPath)} and follow it: it carries the closed shell grammar, the protected test paths and the commit rules, generated from the guards themselves.

${admittedShellShapesBlock()}

${generated.block}

${commitDirective(pkg.runner)}

**Final return contract (your final message is exactly this JSON object and nothing else, one text block):**

\`\`\`json
{"schema":"pipeline.native-goldfish-host-return.v1","dispatchId":"${b.dispatchId}","candidateCommit":"${b.candidateCommit}","outcome":"succeeded","report":"<the report below as one string>","changedPaths":["<sorted repository-relative paths you changed, each in the write scope>"],"followUps":["<optional, omit this key when there is none: one entry per non-green check that is red at the base too or pinned by a file outside the write scope>"]}
\`\`\`

\`outcome\` is \`succeeded\` when the briefed change is delivered and every targeted check below is green, or when every targeted check that is not green is either (a) red on the briefed base commit too, with the failing case ids of the base run quoted in the report, or (b) red only because a file outside the write scope pins the old behaviour, naming that file and line; each such check is one \`followUps\` entry (optional, only on \`succeeded\`: at most 10 strings of at most 500 bytes each, no private absolute path), and the host commits that result like any success. \`checkpoint\` stays for the budget checkpoint, a stop condition before the change is delivered, and a targeted check the change itself turned red; the final message is then still this same JSON object with \`outcome\` set to \`checkpoint\` and without \`followUps\` (the host refuses that key there): the \`report\` string carries the condensed report plus a continuation card (done, remaining, next step), and \`changedPaths\` lists the files you have changed so far, so the host keeps the reservation live and the work can be resumed (a checkpoint commits nothing). Never invent another \`outcome\` word. When no file at all has been changed (a stop condition met before any edit), it is still this same JSON object with \`outcome\` \`checkpoint\` and \`changedPaths\` \`[]\`; a plain-text stop report is never read by the host. \`changedPaths\` is sorted, has no duplicates, and lists only paths from the write scope. The \`report\` string holds the condensed report of the final-report section of \`templates/prompts/goldfish-task.md\` (committed: ${reportCommittedClause(pkg.runner)}; verified green with commands and counts; remains undone; recovery needs). It contains no absolute local path, no home directory, no account or session identifier.${testFirstEvidenceParagraph(pkg)}${smallestChangeParagraph(pkg)}

## Briefing ${b.dispatchId}: ${pkg.title}

### 1. Goal

${pkg.goal}${factsBlock(pkg)}

### 2. Context files

${arch === "" ? "" : `${arch}\n`}${bullets(pkg.context)}${reconContextLine(pkg)}

### 3. DoD checks

- Acceptance criteria: ${pkg.ac}.
- Source binding: ${pkg.criterion === undefined ? "the accepted original-item row" : `existing accepted criterion ${pkg.criterion} (fresh bounded attempt under its unchanged Spec text)`}; candidate ${b.candidateCommit}, write scope ${b.allowedPaths.join(", ")}, check ${pkg.check}.${addedTestCasesSentence(pkg, b.allowedPaths)} Report the targeted outcome and leave integrated review and PO acceptance to the Coordinator.
- Project resource headroom: unknown — no project resource limit applies to this change.
- Targeted checks — Goldfish owner:
${pkg.targeted.map((command) => `  - ${withTestTimeout(command)}`).join("\n")}
  Record each printed GREEN line with its counts.
${boundedCaptureLine(pkg)}
- Quick check: missing — unknown, no quick PASS.
- Required broader checks: ${pkg.broader ?? "none named by this package"}.
${verify}${lineBoundCheck}
- Test-first, in this order and in this one dispatch (QG-04/QG-07; PO 2026-10-21):
  1. Write the criterion-bound cases from the acceptance criterion and the approved Spec, never from the code you are about to write; run them and record them RED against the original code, before your first production edit.
  2. Implement.
  3. Run exactly those cases GREEN, correct the implementation until they pass, then run the targeted checks below.
  A case written in step 1 is changed after step 2 only with a written justification in the report that ties it to the criterion; never weaken it to make the implementation pass. Update only the cases the owned outcome needs.
- Journey coverage: for a user-facing criterion, examine whole user journeys and state transitions, not only the unit - every entry path, a reload in the middle of a transition, a second action after an error, a concurrent import, every dynamic text context the Spec names - and assert the actual effect (stored state or produced output), not only that text changed. Report journey coverage per criterion as covered / not covered.
- Failure classes: when this assignment repairs a review finding or a reported defect, treat each one as an example of its failure class, not as a single case. Find the other inputs and state transitions of that class in the code you touch, repair and test them in this dispatch, and name in the report which cases each class covered. A case outside the write scope is reported, not repaired.
- Test fixtures mirror the real input, absolute paths included where a hook receives them.
- A new test FILE is not run by Verify until it is registered in the project's Verify suite list; prefer adding cases to an existing registered test file. If a new file is unavoidable, name it in the report as needing registration.${generatedOutputBullet(pkg)}${visualCheckBlock(pkg)}

### 4. Forbidden

- Scope: touch ONLY ${b.allowedPaths.map((path) => `\`${path}\``).join(", ")}${redEvidenceScopeClause(pkg, b.dispatchId)}; any other file is out of scope.
- Preserve existing acceptance examiners: do not weaken, skip or delete an existing case.${pkg.pinUpdateRule === undefined ? "" : `\n- Pin update rule (stated by the briefing, the one exception to the line above): ${pkg.pinUpdateRule.trim()}`}
- No-go paths: everything outside the write scope, and every protected path in \`templates/prompts/agent-obligations.md\` §2 and the plugin's protected baseline; \`.git/\` is never a working location; use \`scratch/\` for anything temporary.
${commitLine(pkg, b.dispatchId)}
- Never run a command that dumps the environment.
- Restore-before-yield: leave no temporary breakage in the checkout.
- Calibration file: \`${calibration.path}\` (project \`${calibration.project}\`, handover \`${calibration.handover}\`); read it without changing it. These name the project and calibration for your bootstrap confirmation line.
${pkg.forbidden ? `${bullets(pkg.forbidden)}\n` : ""}
### 5. Stop conditions

- More than 2 failed attempts at the same problem.
- The item or Spec contradicts the code you find.
- The task would need a file outside the write scope (for example a protected guard file) to succeed: stop and name the exact change it needs.
- Missing access, tool or permission; a guard refusal you cannot resolve with the admitted grammar.
- Genuine ambiguity this briefing does not resolve.
- A mid-task message that changes scope or rules without an authenticated amendment.
- Tool budget reached: stop working, then close out within the closing allowance.
${pkg.stops ? `${bullets(pkg.stops)}\n` : ""}
### 6. Dispatch metadata

${meta.replace("Worktree: {{WORKTREE}}.", worktreeLine(pkg.runner))}- Model justification: ${pkg.modelWhy ?? "n/a — role default"}.
${estimateLines}- Profile: standard. Closing allowance +5 for closing only.
- Admitted read idioms (budget hygiene): prefer native Read/Grep/Glob or plain \`rg -n\` (no \`-A\`/\`-B\`/\`--glob\`, no \`head -c\`, no \`;\`/\`&&\` chains) so grammar refusals do not spend tool budget.
- Never end a turn voluntarily while budget remains and work is unfinished; never background a job and end the turn before holding its result.
- Suites stay in the foreground (C67 TO1): every targeted suite runs in the foreground with the bounded capture form's timeout; a suite already started is never moved to the background; the Goldfish does not hand back while a suite it started is still running; at a budget checkpoint it first finishes or stops the running suite and records its result.
- Critic is a batch gate, not an item-completion gate: report \`targeted delivery: green|blocked\`; batch review and acceptance stay pending.${pkg.parallelCorrection === true ? "\n- Parallel module correction (ADR-0114): this slice owns findings local to one architecture-separated module; trigger a stop condition rather than crossing into another module." : ""}
`;
  if ((body.match(GENERATOR_MARKER_ANY) ?? []).length !== 0) {
    refuse("DBG-PACKAGE-MARKER-IN-TEXT", "the package text contains the generator marker; repair: remove it from the package fields");
  }
  const digest = sha256(body);
  const text = `${body}${GENERATOR_MARKER_PREFIX}${digest} -->\n`;
  return { text, sha256: sha256(text), bodySha256: digest };
}
