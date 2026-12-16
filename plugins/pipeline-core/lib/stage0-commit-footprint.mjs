// SPDX-License-Identifier: SUL-1.0
/**
 * C68 D2 / R1: the commit-time check of a `Dispatch: stage-0 (elephant)` commit.
 *
 * WHY. The stage-0 trailer is admitted by its text alone (commit-message-policy.mjs ADMITTED_DISPATCH_FORMS). The
 * Edit/Write tool hook (hooks/guard-el01-tripwire.mjs) measures the ADR-0101 footprint per tool call, but it cannot see a
 * `node scratch/<file>.mjs` writer, so the commit is the control point. The installed commit-msg hook calls
 * `stage0CommitFindings` with the staged numstat and refuses a stage-0 commit that
 *   (a) touches a product path while no feature is active (the classification of GUARD-DEVPLAN-NO-ACTIVE-FEATURE, reused
 *       through `devPlanGateVerdict`, not copied), or
 *   (b) goes over the ADR-0101 bound (more than STAGE0_MAX_FILES non-exempt files or more than STAGE0_MAX_LINES changed
 *       lines), counted with `isStage0CommitExemptPath` below: the tripwire's own exempt-path rule (which the tripwire imports from here) plus the Pipeline-generated governance files.
 *
 * NO EXEMPTION BY SIGNAL. Nothing here reads an environment variable, a message text or an agent-writable file to waive
 * the check. The PO's signed candidate apply (the po-apply script) commits with `git commit --no-verify` in the PO's own
 * terminal, so the commit-msg hook never runs for it; it needs no exemption and an agent cannot reach that form (the
 * guard union refuses a hook bypass for agents). A tool-hook-free writer that commits normally meets this check.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { GITLEAKS_IGNORE_PATH, isEvidenceIgnorePath, isGitleaksIgnoreAppend, isTriageReceiptAppend, SECURITY_TRIAGE_RECEIPTS_PATH } from "./critic-evidence-carry.mjs";
import { onboardingRuntimeScaffoldPaths, onboardingScaffoldPaths } from "./onboarding-scaffold-paths.mjs";
import { LEGACY_STATE, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "./project-authority.mjs";

/** True when activeFeature is an approved `mini` feature in implementation phase (exempt from Stage-0 line/file cap). */
export function isApprovedMiniImplementationState(state) {
  if (state === null || typeof state !== "object" || Array.isArray(state)) return false;
  if (state.planApproved !== true) return false;
  const feature = state.activeFeature;
  if (feature === null || typeof feature !== "object" || Array.isArray(feature)) return false;
  if (typeof feature.id !== "string" || feature.id === "" || feature.phase !== "implementation") return false;
  const submission = state.planSubmission;
  if (submission === null || typeof submission !== "object" || Array.isArray(submission)) return false;
  if (submission.profile !== "mini") return false;
  if (typeof submission.featureId === "string" && submission.featureId !== "" && submission.featureId !== feature.id) return false;
  return true;
}

/** Read project state safely and check whether approved `mini` implementation exempts Stage-0 line/file cap. */
export function isApprovedMiniImplementationDir(projectDir) {
  if (typeof projectDir !== "string" || projectDir === "") return false;
  try {
    const authority = resolveProjectAuthorityPaths({ rootDir: projectDir });
    const stateRel = authority.status === "ready"
      ? authority.state
      : (existsSync(join(projectDir, NEUTRAL_STATE)) ? NEUTRAL_STATE : LEGACY_STATE);
    const parsed = JSON.parse(readFileSync(join(projectDir, stateRel), "utf8"));
    return isApprovedMiniImplementationState(parsed);
  } catch {
    return false;
  }
}

export const STAGE0_MAX_FILES = 3;
export const STAGE0_MAX_LINES = 60;

export const STAGE0_NO_FEATURE_FINDING_CODE = "GIT-03-STAGE0-PRODUCT-PATH-NO-FEATURE";
export const STAGE0_EXCEEDS_BOUND_FINDING_CODE = "GIT-03-STAGE0-EXCEEDS-BOUND";

export const EXEMPT_PREFIXES = ["docs/", "specs/", "backlog/items/", ".claude/"];
export const DISPATCH_RECORD_BASENAME =/^dispatch-record(-[^/]*)?\.json$/i;
const STAGE0_GOVERNANCE_EXACT_FILES = new Set([
  "project/resume-hint.json",
  "project/.resume-hint-input.json",
  "project/pipeline-state.json",
  "project/pipeline.yaml",
  "project/pipeline.json",
  "project/guard-config.json",
  "project/guard-audit.jsonl",
  "project/architecture-decisions.compiled.json",
]);
const STAGE0_GOVERNANCE_PREFIXES = [
  "project/evidence/",
  "project/architecture-chat-selections/",
  "project/design-decision-selections/",
  "project/design-approval-evidence/",
  "project/aggregate-design-architecture-references/",
  "project/.onboarding-staging/",
  "evidence/",
];

function normalize(p) {
  return String(p ?? "").replace(/\\/g, "/").toLowerCase();
}

/** The ADR-0101 exempt-path rule (moved verbatim from hooks/guard-el01-tripwire.mjs, which now imports it). */
export function isStage0ExemptPath(candidateRel, { allowPlainScratch = false } = {}) {
  const norm = normalize(posix.normalize(String(candidateRel ?? "").replace(/\\/g, "/")));
  const base = norm.split("/").pop() ?? "";
  if (!norm || norm === "." || DISPATCH_RECORD_BASENAME.test(base)) return true;
  if (EXEMPT_PREFIXES.some((prefix) => norm.startsWith(normalize(prefix)))) return true;
  if (STAGE0_GOVERNANCE_EXACT_FILES.has(norm)) return true;
  if (STAGE0_GOVERNANCE_PREFIXES.some((prefix) => norm.startsWith(prefix))) return true;
  if (allowPlainScratch && norm.startsWith("scratch/")) return true;
  return false;
}

// C68 D11 (R1, PO tile 2026-11-27): the files the Pipeline generates when it scaffolds a consumer project. A first scaffold commit
// under `Dispatch: stage-0 (elephant)` (kickoff-design.md) carries them all, so the COMMIT-TIME check alone does not count them.
// C68 D12: plus the fixed path set the onboarding itself writes, read from lib/onboarding-scaffold-paths.mjs (the module the onboarding writes them from).
// C68B: plus the exact files the runtime initialization of a Codex project writes (`.codex/config.toml`, `.codex/agents/*.toml`), from the same module.
const STAGE0_COMMIT_GOVERNANCE_ROOT_FILES = new Set(["agents.md", "claude.md", "gemini.md", ...onboardingScaffoldPaths().map(normalize), ...onboardingRuntimeScaffoldPaths().map(normalize)]);
// C68A: plus the audit bundle the close itself writes under audit-bundles/<feature>/ (evidence of a candidate, not part of it; lib/close-commit-split.mjs).
const STAGE0_COMMIT_GOVERNANCE_PREFIXES = ["architecture/", "audit-bundles/"];

/**
 * The commit-time exempt-path rule: `isStage0ExemptPath` plus the Pipeline-generated governance files (AGENTS.md, CLAUDE.md,
 * GEMINI.md, the fixed onboarding scaffold set and the exact `.codex/` runtime files of lib/onboarding-scaffold-paths.mjs, and everything under architecture/ and audit-bundles/, the close's own audit bundle). Used only by
 * `stage0Footprint`; the Edit-time tripwire keeps the shared `isStage0ExemptPath`. Product code, scripts and tests are never exempt.
 */
export function isStage0CommitExemptPath(candidateRel, options = {}) {
  if (isStage0ExemptPath(candidateRel, options)) return true;
  const norm = normalize(posix.normalize(String(candidateRel ?? "").replace(/\\/g, "/")));
  return STAGE0_COMMIT_GOVERNANCE_ROOT_FILES.has(norm) || STAGE0_COMMIT_GOVERNANCE_PREFIXES.some((prefix) => norm.startsWith(prefix));
}

// C72 W2-S1 (B4): the exact files a sanctioned Pipeline writer produces outside the already-exempt folders (`pipeline-state.mjs materialize-push-threat-model` writes
// the push threat model). Never a prefix and never a pattern; the architecture, design and Critic-addendum writers write under architecture/, docs/, specs/ and evidence/,
// which are exempt above.
const STAGE0_WRITER_OUTPUT_FILES = new Set(["project/push-threat-model.md"]);
export function isStage0WriterOutputPath(candidateRel) {
  return STAGE0_WRITER_OUTPUT_FILES.has(normalize(posix.normalize(String(candidateRel ?? "").replace(/\\/g, "/"))));
}

/**
 * Parse `git diff --cached --numstat -z --no-renames` output (records `added TAB deleted TAB path NUL`). A binary file
 * reads `-` for both counts and counts as a file with no lines, as in the tripwire. Returns null for a malformed listing.
 * @param {string} raw
 * @returns {{path: string, lines: number}[] | null}
 */
export function parseNumstatZ(raw) {
  const text = String(raw ?? "");
  if (text === "") return [];
  if (!text.endsWith("\0")) return null;
  const entries = [];
  for (const record of text.slice(0, -1).split("\0")) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/u.exec(record);
    if (!match) return null;
    const lines = (match[1] === "-" ? 0 : Number.parseInt(match[1], 10)) + (match[2] === "-" ? 0 : Number.parseInt(match[2], 10));
    entries.push({ path: posix.normalize(match[3].replace(/\\/g, "/")), lines });
  }
  return entries;
}

/** The ADR-0101 footprint of a staged change: non-exempt files and the changed lines in them. */
export function stage0Footprint(entries) {
  const touched = new Set();
  let lines = 0;
  for (const entry of entries) {
    if (isStage0CommitExemptPath(entry.path, { allowPlainScratch: true })) continue;
    touched.add(entry.path);
    lines += entry.lines;
  }
  return { files: touched.size, lines, touched: [...touched].sort() };
}

const IGNORE_READ_LIMITS = { timeout: 10_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true };

/** One bounded git read from the project root with the hook's own environment (a partial commit hands the hook a temporary index through GIT_INDEX_FILE); the bytes, or null on any fault. */
function gitBytes(projectDir, args) {
  const result = spawnSync("git", args, { cwd: projectDir, ...IGNORE_READ_LIMITS });
  return result.error || result.signal || result.status !== 0 || !Buffer.isBuffer(result.stdout) ? null : result.stdout;
}

function stagedFileAppendAdmitted(projectDir, filePath, validateFn, { requireNonEmptyBeforeOnModify = false } = {}) {
  try {
    if (typeof projectDir !== "string" || projectDir === "") return false;
    const raw = gitBytes(projectDir, ["diff", "--cached", "--raw", "-z", "--no-renames", "--no-abbrev", "--", filePath]);
    if (raw === null) return false;
    const fields = raw.toString("utf8").split("\0").filter(Boolean);
    const meta = fields.length === 2 && fields[1] === filePath ? /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([AM])$/u.exec(fields[0]) : null;
    if (meta === null || meta[2] !== "100644" || !["000000", "100644"].includes(meta[1])) return false;
    const after = gitBytes(projectDir, ["cat-file", "blob", `:${filePath}`]);
    const before = meta[3] === "A" ? Buffer.alloc(0) : gitBytes(projectDir, ["cat-file", "blob", `HEAD:${filePath}`]);
    if (requireNonEmptyBeforeOnModify && meta[3] === "M" && (before === null || before.length === 0)) return false;
    return before !== null && after !== null && validateFn(before, after);
  } catch { return false; }
}

/**
 * C70-D (AC-264; PRD and Spec unchanged). The close commit stages `.gitleaksignore` when its postimage stop wrote an ignore line
 * (scripts/finish-feature.mjs), and after a close no feature is active. The file suppresses secret-scanner findings, so it is NOT exempt as a
 * whole: it is exempt at commit time only when the staged change is exactly the append the Critic carry already admits (the shared byte rule
 * `isGitleaksIgnoreAppend`: content-v1 lines added after every earlier byte, each naming a feature-evidence or audit-bundle path of any feature,
 * since no feature is active), a regular file before and after, added or modified. Anything else, and any unreadable state, answers no and the
 * file stays a product path. The staged bytes come from the index Git hands the hook, the earlier bytes from HEAD.
 */
export function stagedGitleaksIgnoreAppendAdmitted(projectDir) {
  return stagedFileAppendAdmitted(projectDir, GITLEAKS_IGNORE_PATH, (before, after) => isGitleaksIgnoreAppend(before, after, (path) => isEvidenceIgnorePath(path)));
}

/**
 * AGY17-7 (AC-264): valid `project/security-triage-receipts.json` commits (13+ Semgrep findings exceed the 60-line stage-0 bound)
 * are admitted at commit time ONLY when the staged change is a regular non-executable file (`100644`, `A` or `M`) validated by
 * `isTriageReceiptAppend`. Malformed/tampered writes, rewrites, or deletions remain refused; `isStage0ExemptPath` is untouched.
 */
export function stagedSecurityTriageReceiptsAdmitted(projectDir) {
  return stagedFileAppendAdmitted(projectDir, SECURITY_TRIAGE_RECEIPTS_PATH, isTriageReceiptAppend, { requireNonEmptyBeforeOnModify: true });
}

/**
 * @param {{numstat: string, projectDir: string, devPlanGateVerdictFn?: Function}} input `numstat` is the raw `-z` listing
 * @returns {Promise<{findings: {code: string, detail: string}[]}>} findings is empty when the commit is within stage-0
 */
export async function stage0CommitFindings({ numstat, projectDir, devPlanGateVerdictFn } = {}) {
  const listed = parseNumstatZ(numstat);
  if (listed === null) {
    return { findings: [{ code: STAGE0_EXCEEDS_BOUND_FINDING_CODE, detail: "the staged change listing was malformed, so the stage-0 footprint could not be measured; a commit that cannot be measured is not certifiable as stage-0" }] };
  }
  // Exact root `.gitleaksignore` and `project/security-triage-receipts.json` only, and only as validated appends above; `isStage0ExemptPath` never sees these.
  let entries = listed.some((entry) => entry.path === GITLEAKS_IGNORE_PATH) && stagedGitleaksIgnoreAppendAdmitted(projectDir)
    ? listed.filter((entry) => entry.path !== GITLEAKS_IGNORE_PATH) : listed;
  if (entries.some((entry) => entry.path === SECURITY_TRIAGE_RECEIPTS_PATH) && stagedSecurityTriageReceiptsAdmitted(projectDir)) {
    entries = entries.filter((entry) => entry.path !== SECURITY_TRIAGE_RECEIPTS_PATH);
  }
  const findings = [];
  // C72 W2-S1 (B4, ADR-0101 addendum): a commit made ONLY of declared Pipeline writer output (and already-exempt paths) is outside the bound. All or nothing: one
  // product path keeps the whole commit bounded, the writer file counted with it. The list is closed code, never a message, an environment variable or a file.
  const writerOutputOnly = entries.length > 0 && entries.every((entry) => isStage0CommitExemptPath(entry.path, { allowPlainScratch: true }) || isStage0WriterOutputPath(entry.path));
  const footprint = writerOutputOnly ? { files: 0, lines: 0, touched: [] } : stage0Footprint(entries);
  const miniExempt = isApprovedMiniImplementationDir(projectDir);
  if (!miniExempt && (footprint.files > STAGE0_MAX_FILES || footprint.lines > STAGE0_MAX_LINES)) {
    findings.push({
      code: STAGE0_EXCEEDS_BOUND_FINDING_CODE,
      detail: `a \`Dispatch: stage-0 (elephant)\` commit is bounded by ADR-0101 (at most ${STAGE0_MAX_FILES} non-exempt files and ${STAGE0_MAX_LINES} changed lines); this one changes ${footprint.files} non-exempt file(s) (${footprint.touched.slice(0, 5).join(", ")}) and ${footprint.lines} line(s). Repair: dispatch a Goldfish worker (templates/prompts/goldfish-task.md, EL-05 / EL-16) and commit its result under \`Dispatch: <TASK_ID> (goldfish)\`; for files a Pipeline writer just wrote (materialize-architecture, approval and design evidence) use the design-phase trailer \`Dispatch: design (elephant)\` in commits of at most 10 paths, the route the writer's own output prints (lib/writer-commit-capability.mjs); for the output of a verified generator script use \`Dispatch: <script path> (elephant-generated)\``,
    });
  }
  if (typeof projectDir === "string" && projectDir !== "") {
    const verdictFn = devPlanGateVerdictFn ?? (await import("./guard-devplan-policy.mjs")).devPlanGateVerdict;
    for (const entry of footprint.touched) {
      let verdict;
      try { verdict = verdictFn({ filePath: entry, projectDir, stagedCommit: true, stage0Commit: true }); } catch { continue; }
      if (verdict?.verdict === "block" && verdict.code === "GUARD-DEVPLAN-NO-ACTIVE-FEATURE") {
        findings.push({
          code: STAGE0_NO_FEATURE_FINDING_CODE,
          detail: `a \`Dispatch: stage-0 (elephant)\` commit touches the product path "${entry}" while no feature is active in Pipeline State (GUARD-DEVPLAN-NO-ACTIVE-FEATURE, ADR-0119). Repair: start a feature or a \`mini\` first (set-feature, then submit-plan --profile mini) and dispatch a Goldfish worker for product code`,
        });
        break;
      }
    }
  }
  return { findings };
}
