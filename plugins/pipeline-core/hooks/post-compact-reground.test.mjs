#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { after as afterTests } from "node:test";
const cases = [];
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
import {
  buildRegroundMessage,
  decideOutput,
  extractLiveStateNarrative,
  loadStateNarrativeExcerptSafe,
  loadStateSafe,
  resolveRegroundProjection,
  shouldActivate,
} from "./post-compact-reground.mjs";
import {
  buildModelIdentityObservation,
  readModelIdentityObservation,
  writeModelIdentityObservation,
} from "../lib/main-session-route-attestation.mjs";
import { STATE_EXCERPT_MAX_BYTES, STATE_EXCERPT_TRUNCATION_MARKER } from "../lib/bootstrap-payload-budget.mjs";
import { PARALLEL_REMINDER } from "../lib/parallel-reminder.mjs";

const SCRIPT = fileURLToPath(new URL("./post-compact-reground.mjs", import.meta.url));
const FEATURE = "phase26-test";
const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const D = "d".repeat(64);
const ROOTS = [];
let passed = 0;

function check(name, fn) { cases.push({ id: `PCR${String(cases.length + 1).padStart(3, "0")}`, name, run: async () => { await fn(); passed += 1; process.stdout.write(`ok ${passed} - ${name}\n`); } }); }

function identity(overrides = {}) {
  return {
    featureId: FEATURE,
    queueRevision: 4,
    packageId: "P1",
    actionId: "post-compact-reground",
    dispatchId: "dispatch-p1-04",
    attemptId: "attempt-01",
    authorityDigests: { prdSha256: A, specSha256: B, resultSha256: C },
    routeRequestSha256: D,
    mayDelegate: false,
    ...overrides,
  };
}

function queueHead(overrides = {}) {
  return {
    packageId: "P1",
    actionId: "post-compact-reground",
    nextAction: "dispatch",
    productRetryCount: 0,
    environmentRerouteCount: 0,
    dispatch: null,
    ...overrides,
  };
}

function continuity(overrides = {}) {
  return {
    schema: "pipeline.continuity.v0",
    featureId: FEATURE,
    revision: 4,
    runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null },
    authority: {
      prd: { path: "specs/prd.md", sha256: A },
      spec: { path: "specs/spec.md", sha256: B },
      result: { path: "specs/result.md", sha256: C },
    },
    queueHead: queueHead(),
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
    ...overrides,
  };
}

function outer(continuityOverrides = {}, outerOverrides = {}) {
  return {
    schema: "pipeline.state.v0",
    activeFeature: { id: FEATURE, planPath: "specs/prd.md", phase: "implementation" },
    continuity: continuity(continuityOverrides),
    ...outerOverrides,
  };
}

function blocker() {
  return {
    type: "course",
    signature: "repeat-product-v1",
    resumeCondition: { kind: "po-decision", evidenceSha256: A },
    decisionBrief: {
      decisionBriefId: "brief-01",
      decisionBriefSha256: B,
      resultPath: "specs/result.md",
    },
  };
}

function freshRoot(name) {
  const root = mkdtempSync(join(tmpdir(), `post-compact-${name}-`));
  ROOTS.push(root);
  const init = spawnSync('git', ['init', '-q'], {cwd:root, encoding:'utf8', shell:false});
  assert.equal(init.status, 0, init.stderr);
  const controller = createGovernanceScopeController({hostStateRoot:join(root, '.git', 'fixture-host-state')});
  const plan = controller.planDecision({rootDir:root, decision:'enroll', by:'disposable-compact-hook-fixture'});
  assert.equal(controller.applyDecision(plan, {activate:true, planSha256:plan.planSha256}).state, 'active');
  mkdirSync(join(root, ".claude"), { recursive: true });
  return root;
}

function runCli(root, input) {
  return spawnSync(process.execPath, [SCRIPT], {
    input,
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
  });
}

check("only exact compact activates", () => {
  assert.equal(shouldActivate({ source: "compact" }), true);
  for (const input of [{ source: "startup" }, { source: "resume" }, {}, null, "compact"]) {
    assert.equal(shouldActivate(input), false);
  }
});

check("non-compact output remains silent", () => {
  assert.deepEqual(decideOutput({ source: "startup" }, outer()), { stdout: "", json: false });
});

check("English runtime projects complete validated queue state", () => {
  const projection = resolveRegroundProjection(outer());
  assert.equal(projection.code, "PCR-READY");
  assert.equal(projection.workResumptionAllowed, true);
  assert.equal(projection.phase, "implementation");
  assert.deepEqual(projection.runtime, { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null });
  assert.deepEqual(projection.authority, continuity().authority);
  assert.deepEqual(projection.queueHead, continuity().queueHead);
  assert.equal(projection.revision, 4);
  assert.equal(projection.nextAction, "dispatch");
  assert.deepEqual(projection.dispatchEligibility, { allowed: true, code: "CS-DISPATCHABLE", scope: "continuity-only" });
  assert.deepEqual(projection.resume, continuity().resume);
});

check("German runtime renders German without an inferred language", () => {
  const projection = resolveRegroundProjection(outer({
    runtime: { humanFacingLanguage: "de", activeDuty: "Koordinator", sessionCleanup: null },
  }));
  const message = buildRegroundMessage(projection);
  assert.match(message, /^Re-Grounding nach \/compact\./);
  assert.match(message, /Aktive Duty: "Koordinator"/);
  assert.match(message, /CONTINUATION feature="phase26-test" phase="implementation" queueRevision=4 nextAction="dispatch"/);
  assert.match(message, /Answer informational messages, then continue the persisted next action\./);
  assert.doesNotMatch(message, /Active duty|Validated continuity/);
});

// C28 (AC-108, WSL run): the compact projection printed the planning entry initial-planning/review-goal as the next action while the feature was in implementation.
check("a queue head that still names a planning entry is labelled as lagging, never presented as the next action", () => {
  const stale = { packageId: "initial-planning", actionId: "review-goal", nextAction: "review" };
  const projection = resolveRegroundProjection(outer({ queueHead: queueHead(stale) }));
  assert.equal(projection.code, "PCR-READY");
  assert.deepEqual(projection.queueHeadStatus, { status: "lagging", packageId: "initial-planning", actionId: "review-goal", phase: "implementation" });
  assert.equal(projection.nextAction, null, "a lagging head is not the next action");
  const message = buildRegroundMessage(projection);
  assert.doesNotMatch(message, /CONTINUATION feature=.*nextAction="review"/);
  assert.match(message, /QUEUE-HEAD-LAGGING feature="phase26-test" phase="implementation" head="initial-planning\/review-goal"/);
  assert.match(message, /not the next action/);
  const german = buildRegroundMessage(resolveRegroundProjection(outer({ runtime: { humanFacingLanguage: "de", activeDuty: "Koordinator", sessionCleanup: null }, queueHead: queueHead(stale) })));
  assert.match(german, /QUEUE-HEAD-LAGGING/);
  assert.match(german, /nicht die nächste Aktion/);
});

check("a current queue head, and a planning head while the feature is still in design, keep the continuation line", () => {
  const current = resolveRegroundProjection(outer());
  assert.deepEqual(current.queueHeadStatus, { status: "current" });
  assert.match(buildRegroundMessage(current), /CONTINUATION feature="phase26-test" phase="implementation" queueRevision=4 nextAction="dispatch"/);
  const design = resolveRegroundProjection(outer({ queueHead: queueHead({ packageId: "initial-planning", actionId: "review-goal", nextAction: "review" }) }, { activeFeature: { id: FEATURE, planPath: "specs/prd.md", phase: "design" } }));
  assert.deepEqual(design.queueHeadStatus, { status: "current" });
  assert.equal(design.nextAction, "review");
  assert.match(buildRegroundMessage(design), /nextAction="review"/);
});

check("extractLiveStateNarrative finds the top-of-file-to-heading boundary", () => {
  const withHeading = "# Title\n\nLive paragraph one.\n\nLive paragraph two.\n\n## Archived history\n\n| Date | Summary |\n|---|---|\n";
  const extracted = extractLiveStateNarrative(withHeading);
  assert.equal(extracted, "# Title\n\nLive paragraph one.\n\nLive paragraph two.");
  assert.equal(extracted.includes("Archived history"), false);
  assert.equal(extracted.includes("Date | Summary"), false);

  const withoutHeading = "# Title\n\nOnly live content, nothing archived yet.";
  assert.equal(extractLiveStateNarrative(withoutHeading), withoutHeading);

  for (const empty of ["", "   \n\n  ", null, undefined, 42]) {
    assert.equal(extractLiveStateNarrative(empty), null);
  }
});

check("loadStateNarrativeExcerptSafe fails closed on a missing path, never throws", () => {
  const root = freshRoot("narrative-missing");
  assert.doesNotThrow(() => {
    assert.equal(loadStateNarrativeExcerptSafe(join(root, "docs", "state.md")), null);
  });
});

check("decideOutput with rootDir embeds the docs/state.md live excerpt bilingually and respects the archive boundary", () => {
  const root = freshRoot("narrative-e2e");
  mkdirSync(join(root, "docs"), { recursive: true });
  const liveNarrative = "**Last updated:** today -- something happened.\n\nA live paragraph with real content.";
  const archivedTail = "## Archived history\n\n| Date range | Summary | Archive |\n|---|---|---|\n| old | old stuff | old.md |\n";
  writeFileSync(join(root, "docs", "state.md"), `# Project state\n\n${liveNarrative}\n\n${archivedTail}`);

  const enResult = decideOutput({ source: "compact" }, outer(), { rootDir: root });
  const enMessage = enResult.payload.systemMessage;
  assert.ok(enMessage.includes("A live paragraph with real content."));
  assert.equal(enMessage.includes("old stuff"), false);
  assert.match(enMessage, /If anything above is unclear or looks incomplete, read docs\/state\.md directly before risking duplicate work\./);

  const deValue = outer({ runtime: { humanFacingLanguage: "de", activeDuty: "Koordinator", sessionCleanup: null } });
  const deResult = decideOutput({ source: "compact" }, deValue, { rootDir: root });
  const deMessage = deResult.payload.systemMessage;
  assert.ok(deMessage.includes("A live paragraph with real content."));
  assert.equal(deMessage.includes("old stuff"), false);
  assert.match(deMessage, /Falls hier etwas unklar ist oder unvollständig wirkt, lies docs\/state\.md direkt, bevor du doppelte Arbeit riskierst\./);
});

check("C66 F31: a quoted docs/state.md whose public handover duty is not current names pipeline-state.mjs update-public-handover and writes nothing", () => {
  const root = freshRoot("narrative-stale-handover");
  mkdirSync(join(root, "docs"), { recursive: true });
  const text = "# Project state\n\n**Last updated:** long ago -- an old next step.\n\nA stale live paragraph.\n";
  writeFileSync(join(root, "docs", "state.md"), text);
  const en = decideOutput({ source: "compact" }, outer(), { rootDir: root }).payload.systemMessage;
  assert.ok(en.includes("A stale live paragraph."));
  assert.match(en, /pipeline-state\.mjs update-public-handover/);
  const de = decideOutput({ source: "compact" }, outer({ runtime: { humanFacingLanguage: "de", activeDuty: "Koordinator", sessionCleanup: null } }), { rootDir: root }).payload.systemMessage;
  assert.match(de, /pipeline-state\.mjs update-public-handover/);
  assert.equal(readFileSync(join(root, "docs", "state.md"), "utf8"), text, "the hook never writes the handover");
  assert.equal(decideOutput({ source: "compact" }, outer()).payload.systemMessage.includes("update-public-handover"), false, "no rootDir, no excerpt, no line");
});

check("C29e T10: the compact re-grounding ends with the parallel reminder unless pipeline.user.yaml sets it to 0", () => {
  const root = freshRoot("parallel-reminder");
  const withDefault = decideOutput({ source: "compact" }, outer(), { rootDir: root }).payload.systemMessage;
  assert.ok(withDefault.endsWith(`\n${PARALLEL_REMINDER}`), "no pipeline.user.yaml: the default N > 0 keeps the reminder");
  writeFileSync(join(root, "pipeline.user.yaml"), "session:\n  keep_awake: false\n  parallel_reminder_every: 0\n");
  const off = decideOutput({ source: "compact" }, outer(), { rootDir: root }).payload.systemMessage;
  assert.equal(off.includes(PARALLEL_REMINDER), false, "0 turns it off");
  assert.equal(decideOutput({ source: "compact" }, outer()).payload.systemMessage.includes(PARALLEL_REMINDER), false, "no rootDir, no reminder");
});

check("host payload mirrors deterministic context and exposes pure projection", () => {
  const decided = decideOutput({ source: "compact" }, outer());
  const parsed = JSON.parse(decided.stdout);
  assert.equal(decided.json, true);
  assert.equal(parsed.hookSpecificOutput.hookEventName, "SessionStart");
  assert.equal(parsed.systemMessage, parsed.hookSpecificOutput.additionalContext);
  assert.deepEqual(decided.projection, resolveRegroundProjection(outer()));
});

check("a compact projects a host-attested main-session drift without changing the route", () => {
  const decided = decideOutput({
    source: "compact",
    pipelineMainSessionRoute: {
      profile: "feature",
      runner: "codex",
      observed: {
        subject: "main-session",
        source: "host-introspection",
        eventId: "main-session-route-compact-01",
        runner: "codex",
        modelId: "gpt-5.6-sol",
        effort: "high",
      },
      reportedEventIds: [],
    },
  }, outer());
  assert.equal(decided.projection.mainSessionRoute.code, "MSR-DRIFT-RETURN-REQUESTED");
  assert.equal(decided.projection.mainSessionRoute.action.automatic, false);
  assert.deepEqual(decided.projection.mainSessionRoute.action.target, {
    runner: "codex", selector: { kind: "model-id", value: "gpt-6-sol" }, effort: "medium",
  });
});

check("compact never treats an absent host main-session identity as route evidence", () => {
  const projection = resolveRegroundProjection(outer());
  assert.equal(projection.mainSessionRoute.code, "MSR-UNVERIFIED");
  assert.equal(projection.mainSessionRoute.action, null);
});

check("model identity evidence is session-bound without effort or candidate binding", () => {
  const root = freshRoot("model-identity");
  const input = {
    source: "compact",
    session_id: "session-a",
    model: { display_name: "gpt-5.6-sol" },
  };
  const observation = buildModelIdentityObservation(input, {
    nowIso: "2026-08-20T20:00:00.000Z",
    eventId: "statusline-session-a-01",
  });
  assert.deepEqual(observation, {
    schema: "pipeline.main-session-model-identity.v1",
    subject: "main-session",
    source: "host-introspection",
    sessionId: "session-a",
    eventId: "statusline-session-a-01",
    modelId: "gpt-5.6-sol",
    observedAt: "2026-08-20T20:00:00.000Z",
  });
  assert.equal(Object.hasOwn(observation, "effort"), false);
  assert.equal(writeModelIdentityObservation(root, observation), true);
  assert.deepEqual(readModelIdentityObservation(root, "session-a"), observation);
  assert.equal(readModelIdentityObservation(root, "session-b"), null);

  const decided = decideOutput(input, outer(), { rootDir: root });
  assert.deepEqual(decided.projection.mainSessionRoute.modelIdentity, observation);
  assert.equal(decided.projection.mainSessionRoute.code, "MSR-UNVERIFIED");
  assert.equal(Object.hasOwn(decided.projection.mainSessionRoute.modelIdentity, "effort"), false);
});

check("stringify-write-reload preserves semantic projection and state bytes", () => {
  const root = freshRoot("roundtrip");
  const path = join(root, ".claude", "pipeline-state.json");
  const value = outer({ runtime: { humanFacingLanguage: "de", activeDuty: "Coordinator", sessionCleanup: null } });
  const raw = `${JSON.stringify(value, null, 2)}\n`;
  writeFileSync(path, raw);
  const before = resolveRegroundProjection(value);
  const loaded = loadStateSafe(path);
  const after = resolveRegroundProjection(loaded);
  assert.deepEqual(after, before);
  assert.equal(readFileSync(path, "utf8"), raw);
  decideOutput({ source: "compact" }, loaded);
  assert.equal(readFileSync(path, "utf8"), raw);
});

check("typed blocker is exact and explicitly prevents work resumption", () => {
  const projection = resolveRegroundProjection(outer({ queueHead: null, blocker: blocker() }));
  assert.equal(projection.code, "PCR-BLOCKED");
  assert.equal(projection.workResumptionAllowed, false);
  assert.equal(projection.phase, "implementation");
  assert.equal(buildRegroundMessage(projection).includes("CONTINUATION"), false);
  assert.deepEqual(projection.blocker, blocker());
  assert.equal(projection.queueHead, null);
  assert.equal(projection.nextAction, null);
  assert.deepEqual(projection.dispatchEligibility, { allowed: false, code: "CS-BLOCKED", scope: "continuity-only" });
});

check("pending decision transaction remains visible and non-runnable", () => {
  const decisionTxn = {
    idempotencyKey: "decision-01",
    briefSha256: A,
    intentSha256: B,
    selectedOptionId: "option-01",
    preSelectionRevision: 3,
    selectedRevision: 4,
    dispatchableRevision: 5,
    phase: "state-applied",
  };
  const projection = resolveRegroundProjection(outer({ decisionTxn }));
  assert.equal(projection.code, "PCR-DECISION-PENDING");
  assert.equal(projection.workResumptionAllowed, false);
  assert.deepEqual(projection.decisionTxn, decisionTxn);
  assert.deepEqual(projection.dispatchEligibility, { allowed: false, code: "CS-DECISION-PENDING", scope: "continuity-only" });
});

check("one-shot recovery is projected without inventing isolation assurance", () => {
  const fallback = identity({ dispatchId: "fallback-dispatch", attemptId: "fallback-attempt" });
  const recovery = {
    originLaneId: "origin-lane",
    originDispatchId: "origin-dispatch",
    originAttemptId: "origin-attempt",
    environmentEvidenceSha256: A,
    sameLaneRetryProhibited: true,
    fallbackStatus: "running",
    fallbackLaneId: "fallback-lane",
    fallbackDispatchId: "fallback-dispatch",
    narrowingContractSha256: B,
    originProductRetryCount: 0,
    resultDigest: null,
    count: 1,
  };
  const value = outer({
    queueHead: queueHead({ nextAction: "poll", environmentRerouteCount: 1, dispatch: fallback }),
    recovery,
  });
  const projection = resolveRegroundProjection(value);
  assert.equal(projection.code, "PCR-READY");
  assert.deepEqual(projection.recovery, recovery);
  assert.equal(JSON.stringify(projection).includes("isolation"), false);
  assert.equal(JSON.stringify(projection).includes("fresh"), false);
});

check("failed fallback with a retained queue fails closed after compact", () => {
  const fallback = identity({ dispatchId: "fallback-dispatch", attemptId: "fallback-attempt" });
  const recovery = {
    originLaneId: "origin-lane",
    originDispatchId: "origin-dispatch",
    originAttemptId: "origin-attempt",
    environmentEvidenceSha256: A,
    sameLaneRetryProhibited: true,
    fallbackStatus: "failed",
    fallbackLaneId: "fallback-lane",
    fallbackDispatchId: "fallback-dispatch",
    narrowingContractSha256: B,
    originProductRetryCount: 0,
    resultDigest: null,
    count: 1,
  };
  const projection = resolveRegroundProjection(outer({
    queueHead: queueHead({ nextAction: "poll", environmentRerouteCount: 1, dispatch: fallback }),
    recovery,
  }));
  assert.equal(projection.code, "PCR-CONTINUITY-INVALID");
  assert.equal(projection.workResumptionAllowed, false);
});

for (const [name, value, code] of [
  ["null state", null, "PCR-OUTER-INVALID"],
  ["wrong outer schema", { ...outer(), schema: "pipeline.state.v1" }, "PCR-OUTER-INVALID"],
  ["missing active feature", { ...outer(), activeFeature: undefined }, "PCR-ACTIVE-FEATURE-INVALID"],
  ["no active feature after a close", { schema: "pipeline.state.v0", activeFeature: null, closedFeatures: [{ id: FEATURE }] }, "PCR-NO-ACTIVE-FEATURE"],
  ["an empty close history is not a close", { schema: "pipeline.state.v0", activeFeature: null, closedFeatures: [] }, "PCR-ACTIVE-FEATURE-INVALID"],
  ["missing continuity", { schema: "pipeline.state.v0", activeFeature: { id: FEATURE, phase: "implementation" } }, "PCR-CONTINUITY-MISSING"],
  ["mismatched feature", outer({}, { activeFeature: { id: "other", phase: "implementation" } }), "PCR-FEATURE-MISMATCH"],
]) {
  check(`${name} emits a log-safe non-runnable disposition`, () => {
    const projection = resolveRegroundProjection(value);
    assert.equal(projection.code, code);
    assert.equal(projection.workResumptionAllowed, false);
    assert.match(buildRegroundMessage(projection), /^POST_COMPACT_REGROUND \{/);
  });
}

for (const [name, mutate] of [
  ["missing runtime", (value) => { delete value.continuity.runtime; }],
  ["unsupported language", (value) => { value.continuity.runtime.humanFacingLanguage = "fr"; }],
  ["unsafe duty", (value) => { value.continuity.runtime.activeDuty = "Coordinator duty"; }],
  ["malformed queue", (value) => { value.continuity.queueHead.nextAction = "guess"; }],
]) {
  check(`${name} fails closed for resumption`, () => {
    const value = outer();
    mutate(value);
    const projection = resolveRegroundProjection(value);
    assert.equal(projection.code, "PCR-CONTINUITY-INVALID");
    assert.equal(projection.workResumptionAllowed, false);
  });
}

check("real compact CLI returns host JSON, exit zero, and leaves state byte-identical", () => {
  const root = freshRoot("cli-valid");
  const path = join(root, ".claude", "pipeline-state.json");
  const raw = `${JSON.stringify(outer({ runtime: { humanFacingLanguage: "de", activeDuty: "Coordinator", sessionCleanup: null } }), null, 2)}\n`;
  writeFileSync(path, raw);
  const result = runCli(root, JSON.stringify({ source: "compact" }));
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.match(payload.systemMessage, /^Re-Grounding nach \/compact\./);
  assert.equal(payload.hookSpecificOutput.bootstrapPayloadMeasurement.metric, "utf8-byte-upper-bound");
  assert.equal(payload.hookSpecificOutput.bootstrapPayloadMeasurement.withinBudget, true);
  assert.equal(payload.hookSpecificOutput.bootstrapPayloadMeasurement.exactModelTokens, false);
  assert.equal(readFileSync(path, "utf8"), raw);
});

check("real compact CLI with missing state emits explicit stop but stays exit zero", () => {
  const root = freshRoot("cli-missing");
  const result = runCli(root, JSON.stringify({ source: "compact" }));
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.match(payload.systemMessage, /"code":"PCR-OUTER-INVALID"/);
  assert.match(payload.systemMessage, /"workResumptionAllowed":false/);
});

check("real non-compact and malformed-input CLI calls remain silent", () => {
  const root = freshRoot("cli-silent");
  for (const input of [JSON.stringify({ source: "startup" }), "{bad", ""]) {
    const result = runCli(root, input);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
  }
});

// C33-FR4 (AC-108; Glossover 4, T20 (4), T23 (6)): docs/state.md is a bound exclusion of the Critic's input, so a Critic that compacts must not be re-grounded with
// Coordinator context. The Critic is identified only by the native subagent identity every other hook already trusts: a usable `agent_id` plus an `agent_type` of
// `critic` / `critic-high-risk` (with or without the `pipeline-core:` prefix), never by text.
const STATE_MARKER = "ELEPHANT-LIVE-STATE-MARKER-c33fr4";
function criticRoot(name) {
  const root = freshRoot(name);
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs", "state.md"), `# Project state\n\n${STATE_MARKER} live open state.\n\n## Archived history\n\n| old |\n`);
  return root;
}
const COORDINATOR_TEXT = [/Active duty/u, /Aktive Duty/u, /Coordinator/u, /Koordinator/u, /continuity projection/iu, /Continuity-Projektion/u, /CONTINUATION/u, /PCR-/u, /featureId/u, new RegExp(STATE_MARKER, "u"), /docs\/state\.md/u, /Fan-out/u, /Item delivery/u];

for (const agentType of ["pipeline-core:critic", "critic", "critic-high-risk", "pipeline-core:critic-high-risk"]) {
  check(`C33-FR4: a compact in a Critic subagent (${agentType}) injects no Coordinator context, only its own briefing as the input`, () => {
    const root = criticRoot("critic-child");
    for (const language of ["en", "de"]) {
      const state = outer({ runtime: { humanFacingLanguage: language, activeDuty: language === "de" ? "Koordinator" : "Coordinator", sessionCleanup: null } });
      const decided = decideOutput({ source: "compact", session_id: "critic-session", agent_id: "agent-critic-01", agent_type: agentType }, state, { rootDir: root });
      assert.equal(decided.json, true);
      const message = decided.payload.systemMessage;
      assert.equal(decided.payload.hookSpecificOutput.additionalContext, message);
      for (const pattern of COORDINATOR_TEXT) assert.doesNotMatch(message, pattern, `${language}: ${pattern}`);
      assert.match(message, /briefing/u);
      assert.equal(decided.projection, null, "no continuity projection is built for a Critic");
      assert.equal(decided.stdout, `${JSON.stringify(decided.payload)}\n`);
    }
  });
}

check("C33-FR4: the real compact CLI with a Critic subagent payload prints no Coordinator context and still exits zero", () => {
  const root = criticRoot("critic-cli");
  writeFileSync(join(root, ".claude", "pipeline-state.json"), `${JSON.stringify(outer(), null, 2)}\n`);
  const result = runCli(root, JSON.stringify({ source: "compact", session_id: "critic-session", agent_id: "agent-critic-02", agent_type: "pipeline-core:critic" }));
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  for (const pattern of COORDINATOR_TEXT) assert.doesNotMatch(payload.systemMessage, pattern, String(pattern));
  assert.match(payload.systemMessage, /briefing/u);
});

check("C33-FR4: an Elephant session (no agent identity keys) keeps the Coordinator re-grounding, and so does every session that is not positively a Critic", () => {
  const root = criticRoot("not-critic");
  const baseline = decideOutput({ source: "compact", session_id: "s" }, outer(), { rootDir: root });
  assert.match(baseline.payload.systemMessage, /^Re-grounding after \/compact\.\nActive duty: "Coordinator"\.\nValidated continuity projection: \{/u);
  assert.match(baseline.payload.systemMessage, /CONTINUATION feature="phase26-test"/u);
  assert.ok(baseline.payload.systemMessage.includes(STATE_MARKER));
  assert.notEqual(baseline.projection, null);
  const unidentified = [
    { agent_id: "agent-1", agent_type: "pipeline-core:goldfish-deep" }, // another subagent role
    { agent_type: "critic" }, // a type without a usable agent_id is not a resolved subagent identity
    { agent_id: "", agent_type: "critic" },
    { agent_id: "   ", agent_type: "pipeline-core:critic" },
    { agent_id: 7, agent_type: "critic" },
    { agent_id: null, agent_type: "critic" },
    { agent_id: "agent-1" }, // no role marker at all
    { agent_id: "agent-1", agent_type: "criticism" }, // a near name is not the Critic
    { agent_id: "agent-1", agent_type: "elephant-critic" },
    { agent_id: "agent-1", agent_type: "Critic" },
    { agent_id: "agent-1", agent_type: ["critic"] },
    { agent_id: "agent-1", agent_type: 7 },
    { agent_id: "agent-1", agent_type: "pipeline-core:pipeline-core:critic" },
    { agent_type: "pipeline-core:critic", agentType: "critic" },
    { role: "critic" }, // free-text or non-native role fields never identify a Critic
    { agent: "critic", agentType: "critic" },
  ];
  for (const extra of unidentified) {
    const decided = decideOutput({ source: "compact", session_id: "s", ...extra }, outer(), { rootDir: root });
    assert.equal(decided.stdout, baseline.stdout, JSON.stringify(extra));
  }
});

// C70-V (X8): design head consumed, implementation running, then the compact. The real hook on a real state file must label the planning head and must not offer it as the next action.
check("X8: the real compact CLI after the design head was consumed and implementation runs labels the stale head and offers no continuation from it", () => {
  const root = freshRoot("cli-x8");
  const path = join(root, ".claude", "pipeline-state.json");
  const stale = { packageId: "kickoff-promotion", actionId: "promote-kickoff", nextAction: "dispatch" };
  const raw = `${JSON.stringify(outer({ queueHead: queueHead(stale) }), null, 2)}\n`;
  writeFileSync(path, raw);
  const result = runCli(root, JSON.stringify({ source: "compact" }));
  assert.equal(result.status, 0, result.stderr);
  const message = JSON.parse(result.stdout).systemMessage;
  assert.match(message, /QUEUE-HEAD-LAGGING feature="phase26-test" phase="implementation" head="kickoff-promotion\/promote-kickoff"/);
  assert.doesNotMatch(message, /CONTINUATION feature=/);
  assert.equal(readFileSync(path, "utf8"), raw, "the hook never rewrites the state");
});

// The fixture the reported symptom needs: the design head is consumed and an implementation slice is dispatched and running (a slice queue with an in-progress dispatch record).
// The message used to label the head and print only fan-out counts, so the work in progress was not named anywhere in it.
check("X8: with a lagging planning head and an implementation slice running, the re-grounding names the live slice", () => {
  const root = freshRoot("x8-live");
  const common = join(root, "common");
  mkdirSync(common);
  mkdirSync(join(root, "evidence"));
  const slice = (id) => ({ id, title: `title of ${id}`, state: "ready", dependsOn: [], writeScope: [`lib/${id.toLowerCase()}.mjs`], tier: "implementor", commitMode: "diff-only", loadClass: "light", briefing: { ref: `specs/unit/briefings/${id}.md` } });
  writeFileSync(join(root, "queue.json"), JSON.stringify({ schema: "pipeline.slice-queue.v1", feature: "unit", defaults: { commitMode: "diff-only", tier: "implementor" }, monoliths: [], slices: [slice("IMPL1"), slice("IMPL2")] }));
  writeFileSync(join(root, "evidence", "dispatch-record-IMPL1.json"), JSON.stringify({ taskId: "IMPL1", outcome: "in-progress" }));
  const env = { PIPELINE_FANOUT_CONFIG: JSON.stringify({ queuePath: "queue.json", commonDir: common }) };
  const stale = { packageId: "initial-planning", actionId: "review-goal", nextAction: "review" };
  const input = { source: "compact", session_id: "x8-session" };
  const output = decideOutput(input, outer({ queueHead: queueHead(stale) }), { rootDir: root, env });
  const lines = output.payload.systemMessage.split("\n");
  assert.ok(lines.some((line) => line.startsWith("QUEUE-HEAD-LAGGING ")), "the stale head is labelled");
  assert.ok(lines.some((line) => /^Fan-out: 1 ready, 1 live,/u.test(line)), "the fan-out counts stay as they were");
  const named = lines.filter((line) => line.startsWith("Live slices: "));
  assert.equal(named.length, 1, "exactly one line names the running work");
  assert.match(named[0], /^Live slices: IMPL1 \(/u);
  assert.doesNotMatch(named[0], /IMPL2/u, "a ready slice is not live work");
  // A current head keeps the unchanged output: no extra line.
  const current = decideOutput(input, outer(), { rootDir: root, env });
  assert.equal(current.payload.systemMessage.split("\n").some((line) => line.startsWith("Live slices: ")), false);
  // No live slice: no extra line, the label alone stays.
  rmSync(join(root, "evidence", "dispatch-record-IMPL1.json"));
  const idle = decideOutput(input, outer({ queueHead: queueHead(stale) }), { rootDir: root, env });
  assert.equal(idle.payload.systemMessage.split("\n").some((line) => line.startsWith("Live slices: ")), false);
});

check("X8: a planning head that carries a live dispatch is that dispatch's own head and stays current (the label is for heads nothing runs under)", () => {
  const live = identity({ packageId: "initial-planning", actionId: "review-goal", queueRevision: 4 });
  const projection = resolveRegroundProjection(outer({ queueHead: queueHead({ packageId: "initial-planning", actionId: "review-goal", nextAction: "poll", dispatch: live }) }));
  assert.equal(projection.code, "PCR-READY");
  assert.deepEqual(projection.queueHeadStatus, { status: "current" });
  assert.equal(projection.queueHead.dispatch.dispatchId, "dispatch-p1-04", "the projection names the live dispatch");
});

afterTests(() => {
for (const root of ROOTS) rmSync(root, { recursive: true, force: true });
process.stdout.write(`${passed} post-compact reground tests passed\n`);
});
registerTestCaseCompletion({ cases, fd: 3, maxBytes: 65536 });
