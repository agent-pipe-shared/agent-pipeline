// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-5" (layer 4), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { LEGACY_MANIFEST, NEUTRAL_MANIFEST } from "./project-authority.mjs";
import { validatePoGateLanguageProjection } from "./po-gate-authority.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { derivePlanLifecycle } from "./plan-spec-state-v2.mjs";
import { readSourceOwnedAuthorityContext } from "./session-requester-bridge.mjs";
import { withSessionAuthorityBoundary, advanceSessionAuthorityMember, reserveSessionAuthorityMember } from "./session-authority-registry.mjs";
import { statePath as statePathForMethod } from "./pipeline-state-core.mjs";
import { assertPhysicalChain, authorityPaths, canonicalJson, canonicalSha256, continuityAuthorityEqual, continuityAuthorityRepository, defaultGitSpawn, exactKeys, fail, isObject, observeOptionalProjectFile, physicalRoot, safeRelativePath } from "./onboarding-continuity-support.mjs";
import { DEFAULT_SESSION_CLEANUP_SCRIPT, assertPrivateCleanupFile } from "./onboarding-continuity-session-cleanup-private.mjs";
import { observeSessionCleanupState } from "./onboarding-continuity-session-cleanup.mjs";
import { bindOnboardingSessionCleanupInternal } from "./onboarding-continuity-session-cleanup-release.mjs";
import { KICKOFF_GOAL_MAX_BYTES, parseJsonObject } from "./onboarding-continuity-c34-1.mjs";
import { CONTINUITY_COMPANION_ENTRIES, continuityAuthorityCheckJournals, continuityAuthorityCurrent, continuityAuthorityExecutions, continuityAuthorityInternalWriter, continuityAuthorityOperation, continuityAuthorityOperations, continuityAuthorityPortCache, continuityAuthorityPrivateRef, continuityCompanionContexts, continuityCompanionWitnesses } from "./onboarding-continuity-c34-2.mjs";
import { continuityAuthorityDirectBindings, continuityAuthorityHandle, continuityAuthoritySnapshot, continuityAuthorityTerminals, continuityAuthorityUnavailable, continuityAuthorityWriterRun, continuityCompanionEffectImage, continuityCompanionMemberRefSettlements, continuityLegacyHandleAcrossAdvance, continuityObserveCompanionStateWrite, continuityObserveSharedStateWrite, continuityRefreshCompanionKnownOwnerAlias, continuityRefreshCompanionStateMemberRefs, continuityRefreshSharedStateMemberRefs, continuitySharedStateLogicalLegacyKey, continuityVerifyCompanionStateWrite, continuityVerifySharedStateWrite } from "./onboarding-continuity-c34-3.mjs";
import { NEXT_ACTION_BLOCK_END, captureContinuityVerificationOwner, continuityAfkAdmissionByOperation, continuityAfkProjectionForState, continuityAuthorityDirectKey, continuityAuthorityFinish, continuityAuthorityJournal, continuityAuthorityPorts, continuityExecuteAfkTransaction, continuityJoinActualBoundCleanupOwner, nextActionBlock, projectGoal, retainContinuityControlledOwnerInvocation, runOwnedContinuityCompanionState } from "./onboarding-continuity-c34-4.mjs";

/**
 * A narrower, refusal-biased sibling of bindOnboardingSessionCleanup for a
 * caller that has no Pipeline session to bind against at all (a session-less
 * checkout -- e.g. a CI runner, which discards the entire checkout including
 * `.git` when the job ends, so nothing this binds can ever leak). This is
 * NOT a general-purpose bind entrypoint: it refuses -- never falling through
 * to the tracked-authority-file write path bindOnboardingSessionCleanup takes
 * for a non-neutral continuity state -- whenever the resolved authority tier
 * is not neutral, or the continuity state is not a plain bindable "unbound"
 * active state (any other status -- bound, closed, released, design-unbound,
 * a malformed/invalid observation -- is a caller error, never silently
 * retried here). A caller unable to satisfy this narrow precondition gets a
 * typed refusal and falls back to its own prior behavior; it never receives
 * a forged or unsealed receipt.
 */
export function bindEphemeralPrivateCleanup({ rootDir, sessionCleanup, deps = {} } = {}) {
  if (!isObject(sessionCleanup)) {
    fail("SESSION-CLEANUP-EPHEMERAL-REQUEST", "ephemeral cleanup binding request is invalid");
  }
  const observed = observeSessionCleanupState(rootDir, deps.spawn ?? defaultGitSpawn);
  if (!observed.neutral || observed.mode !== "active" || observed.revision === null || observed.sessionCleanup !== null) {
    fail("SESSION-CLEANUP-EPHEMERAL-NOT-APPLICABLE", "ephemeral private cleanup binding is not applicable to this continuity state");
  }
  const bound = bindOnboardingSessionCleanup({
    rootDir,
    expectedStateSha256: observed.stateSha256,
    expectedRevision: observed.revision,
    sessionCleanup,
    deps,
  });
  if (bound.storage !== "private-runtime") {
    fail("SESSION-CLEANUP-EPHEMERAL-STORAGE", "ephemeral cleanup binding unexpectedly targeted tracked authority state");
  }
  return bound;
}

/** Trim and validate one goal as UTF-8 data, never as shell syntax. */
export function validateKickoffGoal(goal) {
  if (typeof goal !== "string" || goal.includes("\0")) {
    fail("KICKOFF-GOAL-INVALID", "goal must be NUL-free UTF-8 text");
  }
  const normalized = goal.trim();
  const bytes = Buffer.byteLength(normalized, "utf8");
  if (/[\r\n]/u.test(normalized)) {
    fail("KICKOFF-GOAL-INVALID", "goal must be a single line");
  }
  if (bytes < 1 || bytes > KICKOFF_GOAL_MAX_BYTES) {
    fail("KICKOFF-GOAL-INVALID", `goal must contain 1-${KICKOFF_GOAL_MAX_BYTES} UTF-8 bytes after trimming`);
  }
  return normalized;
}

export function initialAuthorityPaths(featureId) {
  const directory = `specs/${featureId}`;
  return {
    prd: `${directory}/prd_${featureId}.md`,
    spec: `${directory}/spec.md`,
  };
}

// Fallback only: `buildOnboardingKickoffPlan` now accepts an explicit
// `language` argument (threaded from `--language` at the CLI, enforced there
// exactly like `--goal`; backlog:
// language-selection-scope-is-unclear-and-arrives-too-late). This function is
// consulted only when no explicit value was supplied -- the historical
// pristine-kickoff derivation for internal/test callers that have not been
// updated to pass one. It is never reached from the live onboarding CLI path,
// which now refuses to omit `--language`.
export function kickoffLanguage(root) {
  const userPath = join(root, "pipeline.user.yaml");
  // `project/` is the canonical runner-neutral authority.  The legacy
  // `.claude/` projection remains a compatibility input only when a neutral
  // runtime manifest is absent.  Do not ask resolveProjectAuthorityPaths here:
  // a pristine kickoff intentionally has no State yet, so that resolver is not
  // ready even when its manifest is the selected authority.
  const neutralRuntimePath = join(root, NEUTRAL_MANIFEST);
  const legacyRuntimePath = join(root, LEGACY_MANIFEST);
  let userBytes = null;
  let runtimeBytes = null;
  try { userBytes = readFileSync(userPath); } catch (error) {
    if (error?.code !== "ENOENT") fail("KICKOFF-PLAN-INVALID", "kickoff PO-language projection is unavailable");
  }
  try { runtimeBytes = readFileSync(neutralRuntimePath); } catch (error) {
    if (error?.code !== "ENOENT") fail("KICKOFF-PLAN-INVALID", "kickoff PO-language projection is unavailable");
  }
  if (runtimeBytes === null) {
    try { runtimeBytes = readFileSync(legacyRuntimePath); } catch (error) {
      if (error?.code !== "ENOENT") fail("KICKOFF-PLAN-INVALID", "kickoff PO-language projection is unavailable");
    }
  }
  // The standalone continuity planner is also used before a portable source
  // exists.  Without that source there is no configured PO language to
  // preserve, even if a neutral pre-runtime fixture already has a manifest, so
  // retain the historical canonical English seed.  Once the source exists,
  // however, it must agree with the selected runtime projection.
  if (userBytes === null) return "en";
  if (runtimeBytes === null) {
    fail("KICKOFF-PLAN-INVALID", "kickoff PO-language projection is unavailable");
  }
  let projection;
  try {
    projection = validatePoGateLanguageProjection(
      userBytes,
      runtimeBytes,
    );
  } catch {
    fail("KICKOFF-PLAN-INVALID", "kickoff PO-language projection is unavailable");
  }
  if (!projection.ok) fail("KICKOFF-PLAN-INVALID", "kickoff PO-language projection is invalid");
  return projection.humanFacing;
}

export function initialPrdContent(goal, goalSha256, language, specSha256) {
  return [
    `<!-- po-language: ${language} -->`,
    `<!-- technical-spec-sha256: ${specSha256} -->`,
    "",
    "# Initial product requirements",
    "",
    "## Goal",
    "",
    projectGoal(goal),
    "",
    "## Goal binding",
    "",
    `SHA-256: \`${goalSha256}\``,
    "",
    "## Initial acceptance",
    "",
    "- Refine this sanctioned kickoff artifact through the normal reviewed planning lifecycle.",
    "- Preserve the bound goal unless the PO explicitly changes project intent.",
    "",
  ].join("\n");
}

export function initialSpecContent(goalSha256, prdPath) {
  return [
    "# Initial technical specification",
    "",
    "## Authority binding",
    "",
    `- Goal SHA-256: \`${goalSha256}\``,
    `- Canonical PRD: \`${prdPath}\``,
    "",
    "## Initial implementation contract",
    "",
    "Review the initial PRD, establish bounded implementation packages, and replace this",
    "kickoff specification only through the sanctioned reviewed planning lifecycle.",
    "",
  ].join("\n");
}

export function handoverContent(goal, featureId, prdPath, specPath) {
  return [
    "# Project state",
    "",
    "## Goal",
    "",
    projectGoal(goal),
    "",
    "## Current state",
    "",
    `Feature \`${featureId}\` is active in design.`,
    `Initial PRD: \`${prdPath}\`.`,
    `Initial specification: \`${specPath}\`.`,
    "",
    "## Next action",
    "",
    "Review the goal and establish the initial PRD and technical specification.",
    "",
    "This tracked handover is a design snapshot. Run `pipeline-state inspect`",
    "for the current typed next action; canonical pipeline state owns lifecycle",
    "authority. Git-backed runtime transitions publish an advisory private",
    "handover projection without rewriting this tracked file.",
    "",
  ].join("\n");
}

/**
 * The handover the PROMOTION writes, replacing the kickoff's.
 *
 * It names the durable design package -- PRD, Spec and, unlike the kickoff text,
 * the design input. That last line is the one that matters most across a session
 * boundary: the PO's report of the Codex run was that the runner "forgets the
 * input", and the input was never lost from disk. `design-input.md` held a full
 * brief -- context, goals, non-goals, chosen approach, scope, constraints, risks,
 * three open questions -- and nothing that survived the session pointed at it. The
 * handover carried a one-line kickoff goal and a superseded PRD path, and
 * `resume-hint.mjs inspect` returned absent. Naming the design input here gives a
 * re-grounding session one durable pointer to the actual brief.
 */
export function promotionHandoverContent({ featureId, prdPath, specPath, designInputPath, profile, hasKickoffPredecessor }) {
  return [
    "# Project state",
    "",
    "## Current state",
    "",
    `Feature \`${featureId}\` is active in design (PO profile: \`${profile}\`).`,
    `PRD: \`${prdPath}\`.`,
    `Technical specification: \`${specPath}\`.`,
    `Design input this package was promoted from: \`${designInputPath}\`.`,
    "",
    ...(hasKickoffPredecessor ? [
      "This active package replaces the provisional kickoff PRD and specification.",
      "",
    ] : []),
    "## Next action",
    "",
    "Review the PRD and specification, then submit the plan for PO approval:",
    "`pipeline-state submit-plan --by <name> --profile <epic|feature|mini>`.",
    "Implementation writes stay refused until the plan is approved and the phase is",
    "switched to `implementation`.",
    "",
    "This tracked handover is a design snapshot. Run `pipeline-state inspect`",
    "for the current typed next action; canonical pipeline state owns lifecycle",
    "authority. Git-backed runtime transitions publish an advisory private",
    "handover projection without rewriting this tracked file.",
    "",
  ].join("\n");
}

/**
 * The rendered body for each non-null `derivePlanLifecycle` status
 * (`PLAN_LIFECYCLE_STATUSES` in `plan-spec-state-v2.mjs`). Kept as a lookup
 * table, not a `switch`, so an added lifecycle status fails loudly here
 * (`undefined` body -> the generic fallback in `nextActionSection()`) instead
 * of silently falling through to the wrong text.
 */
const NEXT_ACTION_BODY_BY_STATUS = {
  draft: [
    "Review the PRD and specification, then submit the plan for PO approval:",
    "`pipeline-state submit-plan --by <name> --profile <epic|feature|mini>`.",
    "Implementation writes stay refused until the plan is approved and the phase is",
    "switched to `implementation`.",
  ],
  "awaiting-approval": [
    "The submitted plan is immutable. Run `pipeline-state inspect` and follow",
    "its typed next action. Feature and epic designs complete Advisor and readiness",
    "before one final PO approval; implementation stays refused until approval.",
  ],
  approved: [
    "The plan is approved. Switch the feature to implementation with",
    "`pipeline-state set-phase --phase implementation`, then proceed with the",
    "approved implementation packages.",
  ],
  implementing: [
    "The plan is approved and the feature is in implementation. Proceed with the",
    "approved implementation packages. A correction of the approved Spec goes",
    "through a Spec addendum; the design is reopened only by the PO, through",
    "`pipeline-state reopen-design --by <name>` in the PO's own terminal.",
  ],
};

/**
 * PF-59 / D160: the public handover update owns only a marked generated block
 * inside "## Next action". Everything else in the section is project prose and
 * is kept below the block.
 */
const NEXT_ACTION_BLOCK_BEGIN = "<!-- pipeline:next-action:begin -->";

const INACTIVE_NEXT_ACTION_BODY = [
  "No feature is currently active. Start the next one with",
  "`pipeline-state set-feature --id <id> --plan-path <path>`, or review closed",
  "feature history in `project/pipeline-state.json` (`closedFeatures`).",
];

// The kickoff and promotion handovers (`handoverContent()`, `promotionHandoverContent()`)
// render these initial bodies; an unmarked section that is exactly one of them
// is a legacy generated rendering, not project prose.
const SNAPSHOT_NOTE_BODY = [
  "This tracked handover is a design snapshot. Run `pipeline-state inspect`",
  "for the current typed next action; canonical pipeline state owns lifecycle",
  "authority. Git-backed runtime transitions publish an advisory private",
  "handover projection without rewriting this tracked file.",
];

const KICKOFF_NEXT_ACTION_BODY = [
  "Review the goal and establish the initial PRD and technical specification.",
  ...SNAPSHOT_NOTE_BODY,
];

const PROMOTION_NEXT_ACTION_BODY = [...NEXT_ACTION_BODY_BY_STATUS.draft, ...SNAPSHOT_NOTE_BODY];

const nonBlankLines = (lines) => lines.filter((line) => line.trim() !== "").map((line) => line.trimEnd());

function isKnownGeneratedNextActionBody(bodyLines) {
  const key = bodyLines.join("\n");
  const known = [
    ...Object.values(NEXT_ACTION_BODY_BY_STATUS),
    INACTIVE_NEXT_ACTION_BODY,
    KICKOFF_NEXT_ACTION_BODY,
    PROMOTION_NEXT_ACTION_BODY,
  ];
  if (known.some((body) => nonBlankLines(body).join("\n") === key)) return true;
  // The two fallback renderings of `nextActionSection()` carry a variable code.
  return bodyLines.length === 3
    && bodyLines[1] === "Treat `project/pipeline-state.json` (or `pipeline-state.mjs continuity-status`)"
    && ((/^The recorded plan\/approval state could not be classified \([^()]*\)\.$/.test(bodyLines[0])
        && bodyLines[2] === "as the live, authoritative source until the state is repaired.")
      || (/^The recorded lifecycle status \("[^"]*"\) has no rendered text yet\.$/.test(bodyLines[0])
        && bodyLines[2] === "as the live, authoritative source."));
}

/**
 * Render the CURRENT "## Next action" section of a project's `docs/state.md`
 * from the LIVE Pipeline state object (`pipeline-state.mjs`'s `readState()`
 * result), classified through the same `derivePlanLifecycle` projection every
 * other State reader uses. Called with no `observation` argument, that
 * projection reduces to state-only fields (`activeFeature`, `planSubmission`,
 * `planApproval`, `planInvalidation`, `planApproved`) -- exactly what a
 * doc section needs, and nothing this pure function has to fetch itself.
 *
 * Filed against
 * backlog/items/2026-08-09-docs-state-md-next-action-text-is-a-static-snapshot-with-no-live-sync.md:
 * `handoverContent()`/`promotionHandoverContent()` write this section once,
 * at kickoff/promotion, and it goes stale the moment a later command changes
 * phase or approval. `syncStateMdNextAction()` below calls this after every
 * state-changing `pipeline-state.mjs` command to keep the section current.
 */
export function nextActionSection(state) {
  const lifecycle = derivePlanLifecycle(state);
  if (lifecycle.code === "PLAN-LIFECYCLE-INACTIVE") {
    return nextActionBlock(INACTIVE_NEXT_ACTION_BODY);
  }
  if (!lifecycle.ok || lifecycle.status === null) {
    return nextActionBlock([
      `The recorded plan/approval state could not be classified (${lifecycle.code ?? "unknown"}).`,
      "Treat `project/pipeline-state.json` (or `pipeline-state.mjs continuity-status`)",
      "as the live, authoritative source until the state is repaired.",
    ]);
  }
  const body = NEXT_ACTION_BODY_BY_STATUS[lifecycle.status];
  if (body === undefined) {
    return nextActionBlock([
      `The recorded lifecycle status ("${lifecycle.status}") has no rendered text yet.`,
      "Treat `project/pipeline-state.json` (or `pipeline-state.mjs continuity-status`)",
      "as the live, authoritative source.",
    ]);
  }
  return nextActionBlock(body);
}

/**
 * Locate the "## Next action" section inside a `docs/state.md`-shaped
 * markdown string and replace it (heading through the line before the next
 * `## ` heading, or end of file) with `sectionText` (a `nextActionSection()`
 * return value, heading included). Everything outside that span -- every
 * other section, including "## Goal"/"## Current state" above it -- is
 * passed through byte-for-byte.
 *
 * Returns `null` -- never throws, never guesses -- when no exact
 * "## Next action" heading line is found, so a caller can fail closed rather
 * than corrupt a hand-edited file or one from an older onboarding shape.
 */
export function replaceNextActionSection(markdown, sectionText) {
  if (typeof markdown !== "string" || typeof sectionText !== "string") return null;
  const lines = markdown.split("\n");
  const headingIndex = lines.findIndex((line) => line.trim() === "## Next action");
  if (headingIndex === -1) return null;
  let endIndex = lines.length;
  for (let i = headingIndex + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith("## ")) { endIndex = i; break; }
  }
  const before = lines.slice(0, headingIndex);
  const after = lines.slice(endIndex);
  // `sectionText` always ends with a blank-line terminator element once split
  // (see `nextActionBlock`), so no extra separator line is needed here.
  return [...before, ...sectionText.split("\n"), ...after].join("\n");
}

/**
 * PF-59 / D160: block-owning variant of `replaceNextActionSection()` used by the
 * explicit public handover update (`syncStateMdNextAction(..., { ownBlock: true })`).
 * Only a marked generated block inside the section is replaced.
 * - exactly one begin and one end marker (begin first): that span is rewritten;
 *   everything else in the section is kept byte for byte.
 * - no marker at all, and the body (ignoring the Lifecycle phase marker line and
 *   blank lines) is exactly a known generated rendering: legacy, replaced wholly.
 * - no marker at all, any other prose: the marked block is inserted and the prose
 *   is kept below it.
 * - any other marker shape (begin without end, two begins, end first, ...): refused
 *   with a reason, nothing guessed.
 * `reason: null` means no "## Next action" heading was found.
 */
function replaceNextActionBlockDetailed(markdown, sectionText) {
  if (typeof markdown !== "string" || typeof sectionText !== "string") return { ok: false, reason: null };
  const lines = markdown.split("\n");
  const headingIndex = lines.findIndex((line) => line.trim() === "## Next action");
  if (headingIndex === -1) return { ok: false, reason: null };
  let endIndex = lines.length;
  for (let i = headingIndex + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith("## ")) { endIndex = i; break; }
  }
  const section = lines.slice(headingIndex + 1, endIndex);
  const generated = sectionText.split("\n").slice(1);
  while (generated.length > 0 && generated[0].trim() === "") generated.shift();
  while (generated.length > 0 && generated[generated.length - 1].trim() === "") generated.pop();
  const block = [NEXT_ACTION_BLOCK_BEGIN, ...generated, NEXT_ACTION_BLOCK_END];
  const begins = [];
  const ends = [];
  section.forEach((line, index) => {
    const text = line.trim();
    if (text === NEXT_ACTION_BLOCK_BEGIN) begins.push(index);
    else if (text === NEXT_ACTION_BLOCK_END) ends.push(index);
  });
  let replaced;
  if (begins.length === 0 && ends.length === 0) {
    const body = nonBlankLines(section.filter((line) => !line.startsWith("**Lifecycle phase:**")));
    const prose = [...section];
    while (prose.length > 0 && prose[0].trim() === "") prose.shift();
    replaced = isKnownGeneratedNextActionBody(body) || prose.length === 0
      ? ["", ...block, ""]
      : ["", ...block, "", ...prose];
  } else if (begins.length === 1 && ends.length === 1 && begins[0] < ends[0]) {
    replaced = [...section.slice(0, begins[0]), ...block, ...section.slice(ends[0] + 1)];
  } else {
    return { ok: false, reason: `"## Next action" has unbalanced generated-block markers (${begins.length} begin, ${ends.length} end)` };
  }
  return { ok: true, text: [...lines.slice(0, headingIndex), "## Next action", ...replaced, ...lines.slice(endIndex)].join("\n") };
}

/**
 * Best-effort resync of `docs/state.md`'s "## Next action" section to the
 * CURRENT `state`, called after a `pipeline-state.mjs` command has already
 * committed its own write. Never throws; a caller MUST NOT let this gate
 * command success -- the state write is authoritative, this sync is
 * advisory (see the backlog item cited on `nextActionSection` above).
 *
 * Fails closed on anything it cannot safely handle: an absent/unreadable
 * handover file, or one with no recognizable "## Next action" heading (an
 * older project, or one that hand-edited the section), both skip the
 * rewrite rather than guess at a repair. The target path is resolved the
 * same way `projectReadContinuityStatus` resolves it above (`docs/state.md`
 * unless `calibration.handover` names something else); any failure while
 * resolving calibration falls back to the `docs/state.md` default rather
 * than throwing, since this sync is advisory and must never gate the
 * caller's already-committed State write.
 */
export function syncStateMdNextAction(dir, state, { apply = true, ownBlock = false } = {}) {
  let handoverPath = "docs/state.md";
  try {
    const root = physicalRoot(dir);
    const selectedPaths = authorityPaths(root);
    const calibrationObservation = observeOptionalProjectFile(root, selectedPaths.calibration, "Pipeline calibration");
    if (calibrationObservation.status === "present") {
      const calibration = parseJsonObject(calibrationObservation, "Pipeline calibration");
      // Dual-shape `calibration.handover`, matching `observeDetailed()` above
      // and `handover-rotation.mjs`'s `resolveHandoverConfig()`: a plain
      // string names the path directly (predating ADR-0066); an ADR-0066
      // Decision 5 `{ path, maxBytes }` object names it via `.path`
      // (`maxBytes` is not read here -- this call site only ever needed the
      // path). Anything else (including an object without a usable `.path`)
      // still reaches `safeRelativePath()`, whose failure is caught below
      // and falls back to the `docs/state.md` default, same as before this
      // fix.
      const handoverValue = calibration.handover;
      const handoverPathCandidate = handoverValue
        && typeof handoverValue === "object"
        && !Array.isArray(handoverValue)
        ? handoverValue.path
        : handoverValue;
      handoverPath = handoverValue === undefined
        ? "docs/state.md"
        : safeRelativePath(handoverPathCandidate, "configured handover");
    }
  } catch {
    handoverPath = "docs/state.md";
  }
  const path = join(dir, handoverPath);
  let markdown;
  try {
    // Public publication must never follow a configured private path or a
    // physical alias, even when the caller invokes the helper explicitly.
    if (handoverPath.split("/").some(part => [".git", ".claude", ".codex", ".agents", ".agent-pipeline", ".pipeline", ".ssh", ".aws"].includes(part))) {
      return { ok: false, reason: "public handover path is private", handoverPath };
    }
    const root = physicalRoot(dir);
    assertPhysicalChain(root, path, { leafMayBeAbsent: false });
    const info = lstatSync(path);
    if (!info.isFile() || info.nlink !== 1 || info.size > 4 * 1024 * 1024) return { ok: false, reason: "public handover is not a bounded regular file", handoverPath };
    markdown = readFileSync(path, "utf8");
  } catch {
    return { ok: false, reason: "public handover is absent, unsafe or unreadable", handoverPath };
  }
  let sectionText;
  try {
    sectionText = nextActionSection(state);
  } catch (error) {
    return { ok: false, reason: `next-action rendering failed: ${error?.message ?? error}` };
  }
  // `ownBlock` (the explicit public handover update, D160) owns only a marked
  // generated block and keeps project prose; the default keeps the whole-section
  // replacement that the non-Git legacy fixtures rely on.
  const wholeSection = ownBlock ? null : replaceNextActionSection(markdown, sectionText);
  const replacement = ownBlock
    ? replaceNextActionBlockDetailed(markdown, sectionText)
    : wholeSection === null ? { ok: false, reason: null } : { ok: true, text: wholeSection };
  if (!replacement.ok) {
    return { ok: false, reason: replacement.reason ?? 'no recognizable "## Next action" heading' };
  }
  const updated = replacement.text;
  if (updated === markdown) {
    return { ok: true, changed: false, handoverPath };
  }
  if (!apply) return { ok: true, changed: true, handoverPath };
  try {
    writeFileSync(path, updated, "utf8");
  } catch (error) {
    return { ok: false, reason: `write failed: ${error?.message ?? error}` };
  }
  return { ok: true, changed: true, handoverPath };
}

/** Inspect the public projection without publishing private runtime data. */
export function inspectPublicHandoverDuty(dir, state) {
  const preview = syncStateMdNextAction(dir, state, { apply: false, ownBlock: true });
  const path = preview.handoverPath ?? "docs/state.md";
  if (!preview.ok) return { schema: "pipeline.public-handover-duty.v1", status: "unavailable", path,
    reason: preview.reason, nextAction: { kind: "agent-public-handover-update", path,
      instruction: "Repair the public handover layout while preserving unrelated prose, then retry the explicit update." } };
  const feature = state?.activeFeature;
  const marker = feature && typeof feature.id === "string" && typeof feature.phase === "string"
    ? `**Lifecycle phase:** feature \`${feature.id}\` · phase \`${feature.phase}\``
    : "**Lifecycle phase:** no active feature";
  let markdown;
  try { markdown = readFileSync(join(dir, path), "utf8"); }
  catch { markdown = null; }
  const lines = markdown === null ? [] : markdown.split("\n");
  const bounds = publicNextActionBounds(lines);
  const markers = bounds === null ? [] : lines.slice(bounds.start + 1, bounds.end)
    .filter(line => line.startsWith("**Lifecycle phase:**"));
  const markerCurrent = markers.length === 1 && markers[0] === marker;
  const withoutMarker = markdown === null ? null : stripPublicPhaseMarkers(markdown);
  const sectionCurrent = withoutMarker !== null && (() => {
    const owned = replaceNextActionBlockDetailed(withoutMarker, nextActionSection(state));
    return owned.ok && owned.text === withoutMarker;
  })();
  const status = !preview.ok ? "unavailable" : sectionCurrent && markerCurrent ? "current" : "stale";
  return { schema: "pipeline.public-handover-duty.v1", status, path,
    reason: preview.ok ? (markerCurrent ? null : "structured lifecycle phase is absent or stale") : preview.reason,
    nextAction: status === "current" ? null : {
      kind: "agent-public-handover-update", path,
      instruction: "Inspect current lifecycle State and update the tracked handover through an explicit agent action; preserve unrelated prose." } };
}

function publicNextActionBounds(lines) {
  const start = lines.findIndex(line => line.trim() === "## Next action");
  if (start < 0) return null;
  const next = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return { start, end: next < 0 ? lines.length : next };
}

export function stripPublicPhaseMarkers(markdown) {
  const lines = markdown.split("\n");
  const bounds = publicNextActionBounds(lines);
  if (bounds === null) return markdown;
  for (let index = bounds.end - 1; index > bounds.start; index -= 1) {
    if (!lines[index].startsWith("**Lifecycle phase:**")) continue;
    lines.splice(index, index + 1 < bounds.end && lines[index + 1] === "" ? 2 : 1);
  }
  return lines.join("\n");
}

export function expectedHistoryBytes(value) {
  return Buffer.from(canonicalJson(value), "utf8");
}

export const INTAKE_CHECKPOINT_BASENAME = "intake-checkpoint.json";

export const INTAKE_CHECKPOINT_EVIDENCE_DIRNAME = "intake-checkpoint-evidence";

export function createOnboardingContinuityAuthorityProducerPort({repository}) {
  const actualRepository=continuityAuthorityRepository(repository);
  const cacheKey=canonicalSha256(actualRepository);
  const retained=continuityAuthorityPortCache.get(cacheKey);
  if (retained) return retained;
  if (continuityAuthorityPortCache.size>=4096)
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity source port lifetime bound');
  const data = {repository:actualRepository,assurance:'physical-readback',
    legacy:new Map(),operations:new Set(),pendingAdvance:null};
  let port;
  const methods = {
    readAssurance:()=>data.assurance,
    observeSharedStateWrite:(handle,context)=>continuityObserveSharedStateWrite(data,port,methods,handle,context),
    verifySharedStateWrite:(handle,witness)=>continuityVerifySharedStateWrite(data,port,methods,handle,witness),
    refreshSharedStateMemberRefs:(handle,witness,context)=>continuityRefreshSharedStateMemberRefs(data,port,handle,witness,context),
    observeCompanionStateWrite:(handle,context)=>continuityObserveCompanionStateWrite(data,port,methods,handle,context),
    verifyCompanionStateWrite:(handle,witness)=>continuityVerifyCompanionStateWrite(data,port,methods,handle,witness),
    refreshCompanionStateMemberRefs:(handle,witness,context)=>continuityRefreshCompanionStateMemberRefs(data,port,handle,witness,context),
    readBaseline:()=>{
      const snapshot = continuityAuthoritySnapshot(data.repository);
      continuityRefreshCompanionKnownOwnerAlias(data,snapshot);
      const tuple = snapshot.observed.orphanBinding?.sessionCleanup ?? snapshot.observed.sessionCleanup;
      const legacyOperations = [];
      if (tuple !== null && tuple !== undefined) {
        const key = continuitySharedStateLogicalLegacyKey(data,snapshot,tuple);
        let handle = data.legacy.get(key) ?? continuityLegacyHandleAcrossAdvance(data,snapshot,tuple,key);
        if (!handle) {
          handle = continuityAuthorityHandle(continuityAuthorityOperations,{data,legacy:true,
            association:{state:'unbound',target:null},phase:'armed',bindingSha256:key,journalRefs:[]});
          continuityAuthorityOperations.get(handle).operationHandle=handle;
          data.legacy.set(key,handle);
        }
        legacyOperations.push(handle); // Unknown requester origin is held globally, never absent.
      }
      return {memberships:snapshot.memberships,legacyOperations};
    },
    reconcile:()=>continuityAuthoritySnapshot(data.repository).memberships,
    observeOperation:handle=>{
      const operation = continuityAuthorityOperation(data,handle);
      continuityAuthorityCheckJournals(operation);
      const snapshot = continuityAuthoritySnapshot(data.repository);
      return {association:operation.association,kinds:['continuity'],phase:operation.phase,
        bindingSha256:operation.bindingSha256,sourceFacts:snapshot.sourceFacts};
    },
    observeTerminal:handle=>{
      const terminal = continuityAuthorityTerminals.get(handle);
      if (!terminal || terminal.operation.data !== data)
        fail('SDC-AUTHORITY-CAS','unowned continuity terminal');
      continuityAuthorityCheckJournals(terminal.operation);
      const snapshot = continuityAuthoritySnapshot(data.repository);
      if (snapshot.observed.sessionCleanup !== null || snapshot.observed.orphanBinding
          || !continuityAuthorityEqual(snapshot.memberships,terminal.memberships))
        fail('SDC-AUTHORITY-HELD','continuity terminal readback changed');
      return {terminal:'continuity-released',sourceFacts:snapshot.sourceFacts};
    },
    prepareOperation:({requesterHandle,entry,input})=>{
      try {
        if (entry !== 'bind' || !exactKeys(input,new Set(['expectedStateSha256','expectedRevision'])))
          fail('SDC-AUTHORITY-UNAVAILABLE','unsupported continuity operation');
        if (data.legacy.size>=4096) fail('SDC-AUTHORITY-UNAVAILABLE','continuity legacy lifetime bound');
        const requester = continuityAuthorityCurrent(data,requesterHandle);
        const snapshot = continuityAuthoritySnapshot(data.repository);
        if (snapshot.observed.stateSha256 !== input.expectedStateSha256
            || snapshot.observed.revision !== input.expectedRevision || snapshot.observed.sessionCleanup !== null
            || snapshot.observed.orphanBinding)
          fail('SDC-AUTHORITY-CAS','continuity bind preimage changed');
        const target = {sessionId:requester.sessionId,descriptorSha256:requester.descriptorSha256,
          ownerNonceSha256:requester.ownerNonceSha256};
        const operation = {data,id:randomBytes(16).toString('hex'),requesterHandle,input:{...input},
          association:{state:'bound',target},phase:'reserved',journalRefs:[],
          bindingSha256:canonicalSha256({repository:data.repository,target,input,sourceFacts:snapshot.sourceFacts})};
        const operationHandle = continuityAuthorityHandle(continuityAuthorityOperations,operation);
        operation.operationHandle = operationHandle;
        retainContinuityControlledOwnerInvocation(operation);
        data.operations.add(operation);
        data.assurance = requester.assurance;
        return {status:'prepared',operationHandle,inputSha256:canonicalSha256(input),preimageRefs:[]};
      } catch (error) { return continuityAuthorityUnavailable('continuity-prepare',error); }
    },
    executeOperation:async request=>continuityAuthorityExecute(data,port,request),
    executeAfkTransaction:request=>continuityExecuteAfkTransaction(data,port,request),
    executeCompanionOperation:request=>continuityExecuteCompanionOperation(data,port,request),
    finishOperation:async request=>continuityAuthorityFinish(data,port,request),
    recoverOperation:({memberRef})=>{
      try {
        const operation = [...data.operations].find(value=>value.memberPath===memberRef?.path);
        if (!operation || !operation.executionHandle)
          fail('SDC-AUTHORITY-UNAVAILABLE','continuity current execution recovery required');
        continuityAuthorityCurrent(data,operation.requesterHandle);
        continuityAuthorityCheckJournals(operation);
        const path = join(data.repository.commonDir,memberRef.path.slice(5));
        if (!continuityAuthorityEqual(memberRef,continuityAuthorityPrivateRef(data.repository,path)))
          fail('SDC-AUTHORITY-CAS','continuity recovery member ref changed');
        const member = JSON.parse(assertPrivateCleanupFile(path,'continuity member'));
        const observed = methods.observeOperation(operation.operationHandle);
        if (member.producerId !== 'onboarding-continuity' || member.phase !== observed.phase
            || member.bindingSha256 !== observed.bindingSha256
            || !continuityAuthorityEqual(member.association,observed.association)
            || !continuityAuthorityEqual(member.sourceFacts,observed.sourceFacts))
          fail('SDC-AUTHORITY-CAS','continuity recovery owner binding changed');
        return {status:'recovered',operationHandle:operation.operationHandle,executionHandle:operation.executionHandle};
      } catch (error) { return continuityAuthorityUnavailable('continuity-recover',error); }
    },
  };
  port = Object.freeze(methods); continuityAuthorityPorts.set(port,data);
  continuityAuthorityPortCache.set(cacheKey,port); return port;
}

function continuityAuthorityExecute(data,port,{operationHandle,memberHandle,expectedMemberRef}) {
      try {
        const operation = continuityAuthorityOperation(data,operationHandle);
        if (operation.legacy || operation.phase !== 'reserved') fail('SDC-AUTHORITY-CAS','continuity operation phase');
        continuityAuthorityCurrent(data,operation.requesterHandle);
        return withSessionAuthorityBoundary({repository:data.repository},boundary=>{
          const currentMember=advanceSessionAuthorityMember({boundary,producerPort:port,memberHandle,expectedMemberRef,operationHandle});
          operation.expectedMemberRef=currentMember.memberRef;
          operation.memberPath=currentMember.memberRef.path;
          const tuple = {sessionId:operation.association.target.sessionId,
            descriptorSha256:operation.association.target.descriptorSha256};
          const ownerResult = continuityAuthorityWriterRun(operation,'bind',()=>bindOnboardingSessionCleanup({rootDir:data.repository.primaryRoot,
            ...operation.input,sessionCleanup:tuple}));
          const observed = observeSessionCleanupState(data.repository.primaryRoot);
          if (!continuityAuthorityEqual(observed.sessionCleanup,tuple))
            fail('SDC-AUTHORITY-CAS','continuity bind writer readback');
          continuityAuthorityJournal(operation,'execution',{ownerResult,stateSha256:observed.stateSha256});
          operation.phase = 'armed'; operation.memberHandle = memberHandle;
          operation.memberPath = expectedMemberRef.path;
          const executionHandle = continuityAuthorityHandle(continuityAuthorityExecutions,{operation,ownerResult});
          operation.executionHandle = executionHandle;
          continuityJoinActualBoundCleanupOwner(operation,executionHandle);
          const armedMember=advanceSessionAuthorityMember({boundary,producerPort:port,memberHandle,expectedMemberRef,operationHandle});
          operation.expectedMemberRef=armedMember.memberRef;
          return {status:'executed',code:null,executionHandle,ownerResult,sourceRefs:[...operation.journalRefs]};
        });
      } catch (error) { return {status:'unavailable',code:error.code ?? 'SDC-AUTHORITY-UNAVAILABLE',reason:error.reason ?? error.message,executionHandle:null,ownerResult:null,sourceRefs:[]}; }
}

export function bindOnboardingSessionCleanup(request={}) {
  if(continuityAuthorityInternalWriter(request,'bind'))return bindOnboardingSessionCleanupInternal(request);
  const repository=continuityAuthorityRepository(inspectSignedDescriptorCustodyRepository(request.rootDir));
  const context=readSourceOwnedAuthorityContext({repository});
  // D48: say what is true, so nobody hunts for a repair that a dispatch does not need.
  if(context.status!=='bound')fail('SDC-AUTHORITY-UNAVAILABLE','continuity current invocation required before binding: a session-cleanup binding is created only inside a session-power-controlled invocation, never from a plain terminal. A governed item dispatch does not need it; nothing has to be repaired for dispatch.',{reason:'continuity-invocation-unbound'});
  const port=createOnboardingContinuityAuthorityProducerPort({repository}),data=continuityAuthorityPorts.get(port);
  const requester=continuityAuthorityCurrent(data,context.requesterHandle);
  const tuple={sessionId:requester.sessionId,descriptorSha256:requester.descriptorSha256};
  if(!continuityAuthorityEqual(request.sessionCleanup,tuple))fail('SDC-AUTHORITY-CAS','continuity caller tuple is not current owner');
  const prepared=port.prepareOperation({requesterHandle:context.requesterHandle,entry:'bind',
    input:{expectedStateSha256:request.expectedStateSha256,expectedRevision:request.expectedRevision}});
  if(prepared.status!=='prepared')fail(prepared.code,`continuity owner preparation refused (${prepared.reason ?? prepared.code}); a bound session is reused by session-cleanup.mjs start (WT-SESSION-REUSED), otherwise read the typed recovery with node ${DEFAULT_SESSION_CLEANUP_SCRIPT} plan-recovery --repo ${repository.primaryRoot} and run the action it names`);
  const reserved=withSessionAuthorityBoundary({repository},boundary=>reserveSessionAuthorityMember({boundary,
    producerPort:port,association:port.observeOperation(prepared.operationHandle).association,
    operationHandle:prepared.operationHandle}));
  const executed=continuityAuthorityExecute(data,port,{operationHandle:prepared.operationHandle,
    memberHandle:reserved.memberHandle,expectedMemberRef:reserved.memberRef});
  if(executed.status!=='executed')fail(executed.code,`continuity owning bind failed after reservation (${executed.reason}); repair: node ${DEFAULT_SESSION_CLEANUP_SCRIPT} plan-recovery --repo ${repository.primaryRoot}, then run the action it names`);
  const ownedBinding={repository,port,data,prepared,reserved:{...reserved,
    memberRef:continuityAuthorityOperations.get(prepared.operationHandle).expectedMemberRef},executed};
  continuityAuthorityDirectBindings.set(continuityAuthorityDirectKey(repository,tuple),ownedBinding);
  captureContinuityVerificationOwner(ownedBinding);
  return executed.ownerResult;
}

export function continuityExecuteCompanionOperation(data,port,request) {
  let attempted=false;
  let activeOperation=null;
  try {
    if (!exactKeys(request,new Set(['operationHandle','executionHandle','expectedMemberRef','expectedStateSha256','entry','argv']))
        || !CONTINUITY_COMPANION_ENTRIES.has(request.entry)
        || !Array.isArray(request.argv) || request.argv.length<1 || request.argv.length>256
        || request.argv[0]!==request.entry
        || request.argv.some(value=>typeof value!=='string' || value.length<1 || value.length>4096 || /[\0\r\n]/u.test(value))
        || !/^[a-f0-9]{64}$/u.test(request.expectedStateSha256??''))
      fail('SDC-AUTHORITY-UNAVAILABLE','unsupported owning continuity companion request');
    const operation=continuityAuthorityOperation(data,request.operationHandle);
    activeOperation=operation;
    if(request.entry==='afk-project') {
      const admission=continuityAfkAdmissionByOperation.get(operation);
      if(!admission||admission.phase!=='projecting'||continuityAfkProjectionForState.get(operation)!==admission)
        fail('SDC-AUTHORITY-UNAVAILABLE','AFK projection requires the actual private settlement');
    }
    continuityCompanionMemberRefSettlements.delete(operation);
    if (operation.legacy || operation.phase!=='armed' || operation.companionExecuting===true
        || operation.executionHandle!==request.executionHandle
        || continuityAuthorityExecutions.get(request.executionHandle)?.operation!==operation
        || !continuityAuthorityEqual(operation.expectedMemberRef,request.expectedMemberRef))
      fail('SDC-AUTHORITY-CAS','continuity companion original execution changed');
    const requester=continuityAuthorityCurrent(data,operation.requesterHandle);
    continuityAuthorityCheckJournals(operation);
    const memberPath=join(data.repository.commonDir,operation.expectedMemberRef.path.slice(5));
    if (!continuityAuthorityEqual(operation.expectedMemberRef,continuityAuthorityPrivateRef(data.repository,memberPath)))
      fail('SDC-AUTHORITY-CAS','continuity companion physical member changed');
    const member=JSON.parse(assertPrivateCleanupFile(memberPath,'continuity companion owning member'));
    const observed=port.observeOperation(request.operationHandle);
    if (member.producerId!=='onboarding-continuity' || member.phase!=='armed'
        || member.bindingSha256!==observed.bindingSha256
        || !continuityAuthorityEqual(member.association,observed.association)
        || !continuityAuthorityEqual(member.kinds,observed.kinds)
        || !continuityAuthorityEqual(member.sourceFacts,observed.sourceFacts))
      fail('SDC-AUTHORITY-CAS','continuity companion member observation changed');
    const effect={scope:'repository',path:relative(data.repository.primaryRoot,statePathForMethod(data.repository.primaryRoot)).split(sep).join('/'),
      preimage:null,postimage:null};
    const preimage=continuityCompanionEffectImage(data.repository,effect);
    if (!preimage || preimage.sha256!==request.expectedStateSha256)
      fail('SDC-AUTHORITY-CAS','continuity companion State preimage changed');
    const argv=[...request.argv];
    const argvSha256=canonicalSha256(argv);
    // Existing capability ownership is the context origin. Caller arguments
    // select an existing State entry; they never supply a context or verdict.
    // The actual State parser, approval, Critic/Verify and terminal gates run.
    operation.companionExecuting=true;
    let exitCode;
    try {
      attempted=true;
      exitCode=runOwnedContinuityCompanionState(operation,request.executionHandle,request.entry,argv,request.expectedStateSha256);
    } finally { operation.companionExecuting=false; }
    if (!Number.isInteger(exitCode) || (request.entry==='afk-project' && exitCode!==0))
      fail('SDC-AUTHORITY-HELD','continuity companion actual command terminal unavailable');
    const postimage=continuityCompanionEffectImage(data.repository,effect);
    const settlement=continuityCompanionMemberRefSettlements.get(operation);
    let currentMemberRef=operation.expectedMemberRef;
    if (settlement) {
      const context=continuityCompanionContexts.get(settlement.contextHandle);
      const owner=continuityCompanionWitnesses.get(settlement.witness);
      if (settlement.operation!==operation || settlement.operationHandle!==request.operationHandle
          || settlement.executionHandle!==request.executionHandle || !settlement.boundary || !settlement.handle || !settlement.witness
          || !owner || owner.data!==data || owner.port!==port || owner.handle!==settlement.handle
          || owner.contextHandle!==settlement.contextHandle
          || owner.value!==settlement.contextValue || owner.boundary!==settlement.boundary || owner.stage!=='refreshed'
          || !continuityAuthorityEqual(settlement.previousMemberRef,request.expectedMemberRef)
          || !context || context!==settlement.contextValue || context.operation!==operation
          || context.executionHandle!==request.executionHandle || context.contextHandle!==settlement.contextHandle
          || (!continuityAuthorityEqual(operation.expectedMemberRef,settlement.previousMemberRef)
            && !continuityAuthorityEqual(operation.expectedMemberRef,settlement.memberRef))
          || (!continuityAuthorityEqual(context.expectedMemberRef,settlement.previousMemberRef)
            && !continuityAuthorityEqual(context.expectedMemberRef,settlement.memberRef)))
        fail('SDC-AUTHORITY-CAS','continuity companion terminal settlement mismatch');
      currentMemberRef=settlement.memberRef;
    }
    const currentMemberPath=join(data.repository.commonDir,currentMemberRef.path.slice(5));
    if (!postimage || !continuityAuthorityEqual(currentMemberRef,continuityAuthorityPrivateRef(data.repository,currentMemberPath)))
      fail('SDC-AUTHORITY-CAS','continuity companion terminal physical readback changed');
    if (settlement) {
      operation.expectedMemberRef=structuredClone(currentMemberRef);
      settlement.contextValue.expectedMemberRef=structuredClone(currentMemberRef);
      continuityCompanionMemberRefSettlements.delete(operation);
    }
    return Object.freeze({status:'completed',entry:request.entry,exitCode,argvSha256,
      statePreimage:Object.freeze(preimage),statePostimage:Object.freeze(postimage),
      memberRef:Object.freeze(structuredClone(currentMemberRef)),assurance:requester.assurance});
  } catch (error) {
    // Refusal can follow a real attempted write. Keep the lifetime held; never
    // infer rollback, owner termination or release from a command result.
    if (activeOperation) continuityCompanionMemberRefSettlements.delete(activeOperation);
    return Object.freeze({status:'unavailable',code:error.code??'SDC-AUTHORITY-UNAVAILABLE',attempted,exitCode:null});
  }
}
