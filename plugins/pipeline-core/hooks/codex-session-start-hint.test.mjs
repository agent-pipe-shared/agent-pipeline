#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { after as afterTests } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { observePipelineStartPreflight } from "../lib/pipeline-start-preflight-observe-core.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";

import { main, sessionStartDecision, sessionStartMessage } from "./codex-session-start-hint.mjs";
import {
  buildResumeHint, captureResumeHint, queryResumeHintConsumption, queryResumeHintDelivery,
  recordResumeHintCardDigest,
} from "../lib/resume-hint.mjs";
import {
  applyOnboardingIntakeCapture, applyOnboardingIntakeConsent, resolveIntakeCheckpointPaths,
} from "../lib/onboarding-continuity.mjs";
import { checkResumeConsumptionAnySession } from "../scripts/check-resume-consumption.mjs";

const root = mkdtempSync(join(tmpdir(), "codex-session-start-hint-"));
function enrollFixture(dir) {
  if (!existsSync(join(dir, '.git'))) {
    const init = spawnSync('git', ['init', '-q'], {cwd:dir, encoding:'utf8', shell:false});
    assert.equal(init.status, 0, init.stderr);
  }
  const controller = createGovernanceScopeController({hostStateRoot:join(dir, '.git', 'fixture-host-state')});
  const plan = controller.planDecision({rootDir:dir, decision:'enroll', by:'disposable-session-hint-fixture'});
  assert.equal(controller.applyDecision(plan, {activate:true, planSha256:plan.planSha256}).state, 'active');
}
function mainPayload(options) {
  let stdout = "";
  const originalWrite = process.stdout.write;
  process.stdout.write = (chunk) => { stdout += chunk; return true; };
  try {
    main(options);
  } finally {
    process.stdout.write = originalWrite;
  }
  return JSON.parse(stdout);
}
let optional, governed;
const cases = [];
cases.push({ id: "SSH001", name: "optional workflow remains inert and explains installation", run: () => {
  optional = sessionStartDecision(root);
  assert.equal(optional.governed, false);
  assert.match(optional.message, /optional project workflow/u);
  // C73 S12 (AC-264): the hint asks once at the start and binds only Pipeline work, never "any project work" (a declined folder was left unable to build anything).
  assert.match(optional.message, /Ask once at the start/u);
  assert.match(optional.message, /before Pipeline work/u);
  assert.doesNotMatch(optional.message, /before any project work/u);
  assert.match(optional.context, /only while the question is open/u);
  assert.match(optional.context, /declineRecordAction/u);
  assert.match(optional.context, /natively at once/u);
  assert.doesNotMatch(optional.message, /before running any Pipeline command/u);
  // One consent question: the hint routes to the preflight's question and never asks a first one in the agent's own words.
  assert.match(optional.context, /Ask no consent question of your own/u);
  assert.match(optional.context, /consentQuestion is the only one/u);
  assert.match(optional.context, /verbatim in one message, then end that turn and wait/u);
  assert.match(optional.context, /do not execute its nextAction/u);
  assert.doesNotMatch(optional.context, /ask whether it should be installed/u);
  assert.doesNotMatch(optional.context, /do not invoke pipeline-core:pipeline-start/u);
  assert.doesNotMatch(optional.message, /run pipeline-core:pipeline-start/u);
  assert.equal(sessionStartMessage(root), optional.message);


} });
cases.push({ id: "SSH002", name: "enrolled workflow and current-session transcript guidance", run: () => {
  mkdirSync(join(root, ".claude"));
  enrollFixture(root);
  writeFileSync(join(root, ".claude", "pipeline.json"), "{}\n");
  governed = sessionStartDecision(root);
  assert.equal(governed.governed, true);
  assert.match(governed.message, /Agent Pipeline is active/u);
  assert.match(governed.message, /report the resolved Pipeline version/u);
  assert.match(governed.context, /Operating Model and compiled manifest are the gate authority/u);
  assert.match(governed.context, /ordinary implementation, focused tests, commits, Verify, Critic preparation/u);
  assert.match(governed.context, /Do not invent a human checkpoint for routine work/u);
  assert.match(governed.context, /A guard denial is not by itself a human gate/u);

  // The no-session-id API call remains honest rather than inventing a current transcript
  // identity. A real SessionStart supplies its id and receives exact, guard-admitted list/read guidance.
  assert.match(governed.context, /Prior-transcript recovery is unavailable because this SessionStart supplied no usable current session identity/u);
  assert.doesNotMatch(governed.context, /\$CODEX_HOME\/sessions/u);
  const governedWithSession = sessionStartDecision(root, undefined, "current-session");
  assert.match(governedWithSession.context, /safe entry point: node /u);
  assert.match(governedWithSession.context, /runner-transcript-recovery\.mjs" list --root /u);
  assert.match(governedWithSession.context, /--runner codex --exclude-session "current-session"/u);
  assert.match(governedWithSession.context, /own session metadata matches this repository identity/u);
  assert.match(governedWithSession.context, /excludes this session by its supplied identity/u);
  assert.match(governedWithSession.context, /read --root .*--session-id <session-id-from-list>/u);
  assert.match(governedWithSession.context, /never automatic context injection/u);
  assert.match(governedWithSession.context, /never search \$CODEX_HOME, ~\/\.codex, or any runner session directory directly/u);


} });
cases.push({ id: "SSH003", name: "direct SessionStart payload and native cwd identity", run: () => {
  let stdout = "";
  const originalWrite = process.stdout.write;
  process.stdout.write = (chunk) => { stdout += chunk; return true; };
  try {
    // A signal-less entry reports "unavailable for this runner" (session-start-runner-identity SSRI003), so this
    // Codex payload test declares its runner.
    main({ projectDir: root, runner: "codex" });
  } finally {
    process.stdout.write = originalWrite;
  }
  const payload = JSON.parse(stdout);
  assert.equal(payload.systemMessage, governed.message);
  assert.equal(payload.hookSpecificOutput.hookEventName, "SessionStart");
  assert.equal(payload.hookSpecificOutput.additionalContext, governed.context);

  const fresh = mkdtempSync(join(tmpdir(), "codex-session-start-native-cwd-"));
  try {
    const governedRootPayload = mainPayload({ projectDir: root, runner: "codex" });
    assert.equal(governedRootPayload.systemMessage, governed.message);
    assert.equal(governedRootPayload.hookSpecificOutput.additionalContext, governed.context);

    const optionalRootPayload = mainPayload({ projectDir: fresh });
    assert.equal(optionalRootPayload.systemMessage, optional.message);
    assert.equal(optionalRootPayload.hookSpecificOutput.additionalContext, optional.context);
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }


} });
cases.push({ id: "SSH004", name: "pending resume card requires usable session identity", run: () => {
  // NVA-BL-72: an `available` resume-hint card must be surfaced through this SessionStart
  // hook's own `additionalContext` -- its full content (intent/scope/constraints/questions/
  // progress), not merely a passive "a card exists" flag. This is the mandatory-read
  // mechanism: text delivered unbidden into the next session's context, at the same
  // `startup|resume|clear` trigger this hook already fires on.
  assert.doesNotMatch(governed.context, /Resume-hint intent:/u, "no card was captured yet; nothing should be injected");
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  const hint = buildResumeHint({
    context: {
      intent: "Resume the resume-hint mandatory-read work.",
      scope: ["SessionStart hook only"],
      constraints: ["No transcript reading"],
      questions: ["Any remaining gap?"],
      progress: ["hit a lifecycle-not-ready denial; resolved via typed inspection"],
    },
  });
  writeFileSync(join(root, "project", "resume-hint.json"), `${JSON.stringify(hint, null, 2)}\n`);
  const withHint = sessionStartDecision(root);
  assert.match(withHint.context, /card is pending/u);
  assert.match(withHint.context, /no usable session identity/u);
  assert.doesNotMatch(withHint.context, /Resume-hint intent:/u);
  // The rest of the governed message/context is unchanged, only extended.
  assert.match(withHint.context, /A guard denial is not by itself a human gate/u);
  assert.equal(withHint.message, governed.message);


} });
cases.push({ id: "SSH005", name: "compact without continuity fails closed", run: () => {
  // NVA-W4-09: on source === "compact", the hint must reuse post-compact-reground.mjs's
  // own PCR-READY/PCR-BLOCKED projection instead of unconditionally instructing a full
  // re-bootstrap. First, no state present -> a fail-closed PCR stop, never the bootstrap text.
  let compactStdout = "";
  const originalWriteCompact = process.stdout.write;
  process.stdout.write = (chunk) => { compactStdout += chunk; return true; };
  try {
    main({ projectDir: root, input: { source: "compact" } });
  } finally {
    process.stdout.write = originalWriteCompact;
  }
  assert.doesNotMatch(compactStdout, /run pipeline-core:pipeline-start/u);
  assert.match(compactStdout, /PCR-OUTER-INVALID/u);


} });
cases.push({ id: "SSH006", name: "ready compact reground and malformed payload fallback", run: () => {
  // Second, a valid ready continuity state -> the lightweight reground continuation,
  // not the full bootstrap instruction, via the direct hook payload path.
  const compactRoot = mkdtempSync(join(tmpdir(), "codex-session-start-compact-"));
  try {
    enrollFixture(compactRoot);
    mkdirSync(join(compactRoot, ".claude"), { recursive: true });
    const hex = (ch) => ch.repeat(64);
    const continuityState = {
      schema: "pipeline.state.v0",
      activeFeature: { id: "f1", planPath: "specs/prd.md", phase: "implementation" },
      continuity: {
        schema: "pipeline.continuity.v0",
        featureId: "f1",
        revision: 4,
        runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null },
        authority: {
          prd: { path: "specs/prd.md", sha256: hex("a") },
          spec: { path: "specs/spec.md", sha256: hex("b") },
          result: { path: "specs/result.md", sha256: hex("c") },
        },
        queueHead: {
          packageId: "P1",
          actionId: "post-compact-reground",
          nextAction: "dispatch",
          productRetryCount: 0,
          environmentRerouteCount: 0,
          dispatch: null,
        },
        blocker: null,
        acknowledgedFinal: null,
        resume: { mode: "resume-on-next-turn", sourceRevision: 4, reasonCode: "compact-reload" },
        recovery: null,
        decisionTxn: null,
        capacity: {
          concurrencyLimit: 3,
          reservedCriticSlots: 1,
          reservedRecoverySlots: 1,
          fallbackPolicy: "defer",
        },
      },
    };
    writeFileSync(join(compactRoot, ".claude", "pipeline-state.json"), `${JSON.stringify(continuityState)}\n`);
    const compactPayload = mainPayload({ projectDir: compactRoot, input: { source: "compact" } });
    assert.doesNotMatch(compactPayload.systemMessage, /run pipeline-core:pipeline-start/u);
    assert.match(compactPayload.systemMessage, /Re-grounding after \/compact\./u);
    assert.match(compactPayload.systemMessage, /"code":"PCR-READY"/u);

    // A missing/malformed payload must still fall back safely, never crash.
    const nonCompactPayload = mainPayload({ projectDir: compactRoot, input: null });
    assert.equal(nonCompactPayload.hookSpecificOutput.hookEventName, "SessionStart");
  } finally {
    rmSync(compactRoot, { recursive: true, force: true });
  }


} });
cases.push({ id: "SSH007", name: "resume delivery and per-session consumption", run: () => {
  // NVA-R11-RESUMECONSUME: this hook's own resumeHintContextLines() is the real bootstrap
  // consumption step -- Stage 2's other half. A separate, git-initialized root is required
  // here (recordResumeHintConsumption's private-state resolver needs a usable `.git`, which
  // `root` above deliberately never has, and its own tests above rely on that).
  const consumptionRoot = mkdtempSync(join(tmpdir(), "codex-session-start-hint-consume-"));
  try {
    mkdirSync(join(consumptionRoot, "project"), { recursive: true });
    writeFileSync(join(consumptionRoot, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    const git = spawnSync("git", ["init", "-q"], { cwd: consumptionRoot, encoding: "utf8", shell: false });
    assert.equal(git.status, 0, git.stderr);
    enrollFixture(consumptionRoot);

    const context = {
      intent: "Resume the resume-consumption wiring work.",
      scope: ["SessionStart consumption wiring only"],
      constraints: ["No transcript reading"],
      questions: ["Any remaining gap?"],
    };
    captureResumeHint({ rootDir: consumptionRoot, context });
    const { cardDigest } = recordResumeHintCardDigest({ rootDir: consumptionRoot, card: context });

    // An I/O failure cannot surface content without leaving durable delivery evidence.
    const blockedDeliveryPath = join(consumptionRoot, ".git", "agent-pipeline", "resume-hint", "delivery-record.json");
    mkdirSync(blockedDeliveryPath);
    const unavailableDelivery = sessionStartDecision(consumptionRoot, undefined, "session-write-failed");
    assert.match(unavailableDelivery.context, /delivery marker could not be recorded/u);
    assert.doesNotMatch(unavailableDelivery.context, /Resume-hint intent:/u);
    assert.equal(queryResumeHintConsumption({ rootDir: consumptionRoot, sessionId: "session-write-failed" }).outcome, "not-consumed");
    rmSync(blockedDeliveryPath, { recursive: true, force: true });

    // No sessionId at all: content and delivery both remain pending, because no
    // matching consumption receipt could be created for this bootstrap.
    const noSession = sessionStartDecision(consumptionRoot);
    assert.match(noSession.context, /no usable session identity/u);
    assert.doesNotMatch(noSession.context, /Resume-hint intent:/u);
    assert.equal(
      queryResumeHintConsumption({ rootDir: consumptionRoot, sessionId: "session-none" }).outcome,
      "not-consumed",
      "no receipt should exist yet for any session",
    );
    assert.equal(queryResumeHintDelivery({ rootDir: consumptionRoot }).outcome, "not-delivered");
    assert.equal(checkResumeConsumptionAnySession({ rootDir: consumptionRoot }).code, "RH-CHECK-PENDING-DELIVERY");

    // A real sessionId: the SAME call that surfaces the card's content into context must
    // also record a matching consumption receipt for that exact session.
    const withSession = sessionStartDecision(consumptionRoot, undefined, "session-real");
    assert.match(withSession.context, /Resume-hint intent: Resume the resume-consumption wiring work\./u);
    const queried = queryResumeHintConsumption({ rootDir: consumptionRoot, sessionId: "session-real" });
    assert.equal(queried.outcome, "consumed");
    assert.equal(queried.cardDigest, cardDigest);
    const delivered = queryResumeHintDelivery({ rootDir: consumptionRoot });
    assert.equal(delivered.outcome, "delivered");
    assert.equal(delivered.sessionId, "session-real");
    assert.equal(delivered.cardDigest, cardDigest);

    // A DIFFERENT session never having been surfaced this card must still show not-consumed --
    // consumption is per-session, never a blanket "someone read it" flag.
    assert.equal(
      queryResumeHintConsumption({ rootDir: consumptionRoot, sessionId: "session-other" }).outcome,
      "not-consumed",
    );

    // Direct hook-payload path: input.session_id must thread through to the same
    // recording call a live Claude/Codex SessionStart drives.
    const cliRoot = mkdtempSync(join(tmpdir(), "codex-session-start-hint-consume-cli-"));
    try {
      mkdirSync(join(cliRoot, "project"), { recursive: true });
      writeFileSync(join(cliRoot, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
      const cliGit = spawnSync("git", ["init", "-q"], { cwd: cliRoot, encoding: "utf8", shell: false });
      assert.equal(cliGit.status, 0, cliGit.stderr);
      enrollFixture(cliRoot);
      captureResumeHint({ rootDir: cliRoot, context });
      recordResumeHintCardDigest({ rootDir: cliRoot, card: context });

      const cliPayload = mainPayload({ projectDir: cliRoot, input: { session_id: "session-cli" } });
      assert.match(cliPayload.hookSpecificOutput.additionalContext, /Resume-hint intent: Resume the resume-consumption wiring work\./u);
      assert.equal(
        queryResumeHintConsumption({ rootDir: cliRoot, sessionId: "session-cli" }).outcome,
        "consumed",
        "the real hook payload's session_id must have been recorded as a consumption receipt",
      );
    } finally {
      rmSync(cliRoot, { recursive: true, force: true });
    }
  } finally {
    rmSync(consumptionRoot, { recursive: true, force: true });
  }


} });
cases.push({ id: "SSH008", name: "verbatim onboarding intake and malformed checkpoint fallback", run: () => {
  // NVA-CF-RESUMEVERBATIM-HOOK: the onboarding intake checkpoint's own verbatim
  // materialInput (the user's own design-input chunks) and answered values must also reach
  // this hook's additionalContext, in addition to the existing distilled-card lines above --
  // mirroring what scripts/resume-hint.mjs's `inspect` CLI (NVA-RESUMEVERBATIM-1) already
  // does on a different, manual path. A real git root is required (readOnboardingIntake*'s
  // private-state resolver needs a usable `.git`, same reason the NVA-R11-RESUMECONSUME
  // block above uses its own separate root).
  const verbatimRoot = mkdtempSync(join(tmpdir(), "codex-session-start-hint-verbatim-"));
  try {
    mkdirSync(join(verbatimRoot, "project"), { recursive: true });
    writeFileSync(join(verbatimRoot, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    const verbatimGit = spawnSync("git", ["init", "-q"], { cwd: verbatimRoot, encoding: "utf8", shell: false });
    assert.equal(verbatimGit.status, 0, verbatimGit.stderr);
    enrollFixture(verbatimRoot);

    const verbatimContext = {
      intent: "Resume the resume-hint verbatim surfacing work.",
      scope: ["SessionStart hook only"],
      constraints: ["No transcript reading"],
      questions: ["Any remaining gap?"],
    };
    captureResumeHint({ rootDir: verbatimRoot, context: verbatimContext });
    recordResumeHintCardDigest({ rootDir: verbatimRoot, card: verbatimContext });

    // Card available, but no intake checkpoint at all yet -- unchanged: no new lines.
    const noCheckpoint = sessionStartDecision(verbatimRoot, undefined, "verbatim-no-checkpoint");
    assert.match(noCheckpoint.context, /Resume-hint intent: Resume the resume-hint verbatim surfacing work\./u);
    assert.doesNotMatch(noCheckpoint.context, /Onboarding intake answered values/u);
    assert.doesNotMatch(noCheckpoint.context, /Onboarding intake material input chunk/u);

    // Consent granted but nothing answered/captured yet -- an empty checkpoint is still
    // "unchanged" output, never a bare label with no content.
    applyOnboardingIntakeConsent({ rootDir: verbatimRoot, granted: true, activate: true });
    const emptyCheckpoint = sessionStartDecision(verbatimRoot, undefined, "verbatim-empty-checkpoint");
    assert.doesNotMatch(emptyCheckpoint.context, /Onboarding intake answered values/u);
    assert.doesNotMatch(emptyCheckpoint.context, /Onboarding intake material input chunk/u);

    // Now seed real answered values and two verbatim material-input chunks.
    applyOnboardingIntakeConsent({
      rootDir: verbatimRoot, granted: true, activate: true,
      gitAuthor: { name: "Jane PO", email: "jane@example.com" },
      language: "en", profile: "feature",
    });
    const first = "Line one of a verbatim design brief.\nLine two, multi-line, unbounded by short-string caps.";
    const second = "A second, later chunk of user input -- unicode: café, 日本語.";
    applyOnboardingIntakeCapture({ rootDir: verbatimRoot, text: first, activate: true });
    applyOnboardingIntakeCapture({ rootDir: verbatimRoot, text: second, activate: true });

    const withVerbatim = sessionStartDecision(verbatimRoot, undefined, "verbatim-content");
    // Existing distilled-card lines stay present, unchanged, only extended.
    assert.match(withVerbatim.context, /Resume-hint intent: Resume the resume-hint verbatim surfacing work\./u);
    // New: answered onboarding values.
    assert.match(
      withVerbatim.context,
      /Onboarding intake answered values \(already answered, do not re-ask\): commit author Jane PO <jane@example\.com>; operator language en; PO profile feature\./u,
    );
    // New: verbatim material input, byte-identical, in capture order, MUST-read framing.
    assert.match(withVerbatim.context, /MUST be read in full now, not treated as already condensed by any resume-hint summary \(2 chunk\(s\)\)/u);
    assert.match(
      withVerbatim.context,
      /Onboarding intake material input chunk 1 of 2: Line one of a verbatim design brief\.\nLine two, multi-line, unbounded by short-string caps\./u,
    );
    assert.match(
      withVerbatim.context,
      /Onboarding intake material input chunk 2 of 2: A second, later chunk of user input -- unicode: café, 日本語\./u,
    );
    assert.match(withVerbatim.context, /Retain these checkpoint-origin chunks byte-for-byte in capture order/u);
    assert.match(withVerbatim.context, /do not recapture an existing chunk merely to satisfy a ritual/u);
    assert.match(withVerbatim.context, /do not substitute answered onboarding settings for product requirements/u);

    // C32: after the design is approved the original chunks are no longer repeated (they live in the sealed PRD and Spec); the answered values stay.
    const stateFile = join(verbatimRoot, ".claude", "pipeline-state.json");
    mkdirSync(join(verbatimRoot, ".claude"), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "f", planApproved: true } }));
    const sealed = sessionStartDecision(verbatimRoot, undefined, "verbatim-sealed");
    assert.match(sealed.context, /Onboarding intake answered values \(already answered, do not re-ask\)/u, "the answered values stay");
    assert.match(sealed.context, /Onboarding intake material input \(2 chunk\(s\)\) is condensed in the approved PRD and Spec/u);
    assert.doesNotMatch(sealed.context, /Onboarding intake material input chunk 1 of 2/u, "the original chunks are not repeated after the approval");
    writeFileSync(stateFile, JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "f", planApproved: false } }));
    assert.match(sessionStartDecision(verbatimRoot, undefined, "verbatim-unsealed").context, /Onboarding intake material input chunk 1 of 2/u, "before the approval the chunks stay");
    writeFileSync(stateFile, "{ not json");
    assert.match(sessionStartDecision(verbatimRoot, undefined, "verbatim-state-unreadable").context, /Onboarding intake material input chunk 1 of 2/u, "an unreadable state keeps the full lines (fail-safe)");
    rmSync(join(verbatimRoot, ".claude"), { recursive: true, force: true });

    // A read failure (malformed checkpoint bytes) must degrade to exactly the distilled-card
    // output -- never a throw, never a crash, never a partial/garbled new line.
    const { checkpoint: checkpointPath } = resolveIntakeCheckpointPaths({ rootDir: verbatimRoot });
    const validBytes = readFileSync(checkpointPath);
    writeFileSync(checkpointPath, "{ not valid json");
    const withMalformed = sessionStartDecision(verbatimRoot, undefined, "verbatim-malformed");
    assert.match(withMalformed.context, /Resume-hint intent: Resume the resume-hint verbatim surfacing work\./u);
    assert.doesNotMatch(withMalformed.context, /Onboarding intake answered values/u);
    assert.doesNotMatch(withMalformed.context, /Onboarding intake material input chunk/u);
    writeFileSync(checkpointPath, validBytes);
  } finally {
    rmSync(verbatimRoot, { recursive: true, force: true });
  }


} });
cases.push({ id: "SSH009", name: "greenfield intake without resume card stays byte exact", run: () => {
  // NVA-062-GREENFIELD-INTAKE-REENTRY: the private intake checkpoint is the
  // lossless authority even before any Resume-Hint card exists. Exercise the
  // direct SessionStart payload path with its session_id.
  const greenfieldRoot = mkdtempSync(join(tmpdir(), "codex-session-start-greenfield-intake-"));
  try {
    mkdirSync(join(greenfieldRoot, "project"), { recursive: true });
    writeFileSync(join(greenfieldRoot, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    const greenfieldGit = spawnSync("git", ["init", "-q"], { cwd: greenfieldRoot, encoding: "utf8", shell: false });
    assert.equal(greenfieldGit.status, 0, greenfieldGit.stderr);
    enrollFixture(greenfieldRoot);
    const externalGreenfieldInput = [
      "Vollständige externe Greenfield-Eingabe",
      "",
      "## Leitidee",
      "Diese neutrale Eingabe simuliert nur einen vollständigen Erstkontakt.",
      "",
      "## Spätere Abschnittszeile",
      "Ihr Wortlaut muss in der Folgesitzung unverändert lesbar bleiben.",
    ].join("\n");
    applyOnboardingIntakeConsent({ rootDir: greenfieldRoot, granted: true, activate: true });
    applyOnboardingIntakeCapture({ rootDir: greenfieldRoot, text: externalGreenfieldInput, activate: true });
    assert.equal(existsSync(join(greenfieldRoot, "project", "resume-hint.json")), false);

    const greenfieldPayload = mainPayload({ projectDir: greenfieldRoot, input: { session_id: "greenfield-session" } });
    const greenfieldContext = greenfieldPayload.hookSpecificOutput.additionalContext;
    const externalGreenfieldBytes = Buffer.from(externalGreenfieldInput, "utf8");
    assert.equal(Buffer.from(greenfieldContext, "utf8").includes(externalGreenfieldBytes), true, "the full intake input must be surfaced byte-identically");
    assert.equal(greenfieldContext.indexOf(externalGreenfieldInput), greenfieldContext.lastIndexOf(externalGreenfieldInput), "the intake input must appear exactly once without a Resume-Hint card");
    assert.doesNotMatch(greenfieldContext, /Resume-hint intent:/u);
  } finally {
    rmSync(greenfieldRoot, { recursive: true, force: true });
  }

  console.log("codex-session-start-hint: 49 passed");

} });
// C73 S12 (AC-264): the decline is recorded through the command the preflight PRINTS, and afterwards the start hint of every runner stays silent: a
// declined folder is never asked again (Claude and Codex share this hook with `--runner`, Antigravity calls sessionStartDecision from its own hook).
function mainStdout(options) {
  let stdout = "";
  const originalWrite = process.stdout.write;
  process.stdout.write = (chunk) => { stdout += chunk; return true; };
  try { main(options); } finally { process.stdout.write = originalWrite; }
  return stdout;
}
cases.push({ id: "SSH010", name: "after the printed decline command ran, the Claude, Codex and Antigravity start hints stay silent", run: () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "codex-session-start-decline-")));
  const home = realpathSync(mkdtempSync(join(tmpdir(), "codex-session-start-decline-home-")));
  const agyHook = fileURLToPath(new URL("./antigravity-start-hint.mjs", import.meta.url));
  // A fresh native session id per run: an already delivered once-per-session hint would also answer `{}` and prove nothing.
  const runAgy = (id) => spawnSync(process.execPath, [agyHook], { input: JSON.stringify({ invocationNum: 1, workspacePaths: [folder], conversationId: id }), encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home } });
  try {
    const init = spawnSync("git", ["init", "-q"], { cwd: folder, encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    // Before the decline every runner still delivers the one question hint.
    for (const runner of ["claude", "codex"]) assert.match(mainPayload({ projectDir: folder, runner }).hookSpecificOutput.additionalContext, /pipeline-start/u, runner);
    assert.match(sessionStartDecision(folder, undefined, "agy-decline-1", "antigravity").context, /pipeline-start/u);
    assert.match(JSON.parse(runAgy("agy-decline-1").stdout).injectSteps[0].ephemeralMessage, /pipeline-start/u);

    const printed = observePipelineStartPreflight({ cwd: folder });
    assert.equal(printed.status, "pipeline-governance-inactive");
    assert.ok(printed.declineRecordAction, "the preflight prints the decline command");
    const argv = printed.declineRecordAction.argv.map((entry) => (entry === "<the-user-answer-verbatim>" ? "nein nicht installieren" : entry));
    const run = spawnSync(printed.declineRecordAction.executable, argv, { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);

    assert.equal(observePipelineStartPreflight({ cwd: folder }).status, "pipeline-governance-declined");
    for (const runner of ["claude", "codex"]) assert.equal(mainStdout({ projectDir: folder, runner }), "", `${runner}: no hint in a declined folder`);
    assert.deepEqual(sessionStartDecision(folder, undefined, "agy-decline-1", "antigravity"), { governed: false, message: "", context: "" });
    assert.equal(runAgy("agy-decline-2").stdout, "{}\n", "antigravity: no hint in a declined folder");
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
} });
cases.push({ id: "SSH011", name: "C102-W2: decline persistence hint requires immediate declineRecordAction in Git and non-Git folders", run: () => {
  const unenrolledDir = mkdtempSync(join(tmpdir(), "codex-session-start-optout-"));
  try {
    const init = spawnSync("git", ["init", "-q"], { cwd: unenrolledDir, encoding: "utf8", shell: false });
    assert.equal(init.status, 0, init.stderr);
    const decision = sessionStartDecision(unenrolledDir);
    assert.equal(decision.governed, false);
    assert.match(decision.context, /immediately execute.*declineRecordAction/u);
    assert.match(decision.context, /both Git and non-Git folders/u);
    assert.match(decision.context, /follow-up sessions never re-ask/u);
  } finally {
    rmSync(unenrolledDir, { recursive: true, force: true });
  }
} });
afterTests(() => rmSync(root, { recursive: true, force: true }));
registerTestCaseCompletion({ cases, fd: 3, maxBytes: 65536 });
