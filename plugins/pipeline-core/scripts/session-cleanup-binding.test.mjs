#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

import {
  inspectProjectOnboardingV3,
} from "../lib/project-onboarding-v3.mjs";
import {
  applyOrphanSessionCleanupBindingRelease,
  applyOnboardingKickoffPromotion,
  planOnboardingKickoffPromotion,
  planOrphanSessionCleanupBindingRelease,
  observeSessionCleanupState,
  readOnboardingSessionCleanupBinding, releaseOnboardingSessionCleanup,
} from "../lib/onboarding-continuity.mjs";
import {
  applySessionCleanupRecovery,
  bindScratchDescriptor,
  planOrphanScratchRetirement,
  releaseScratchDescriptor,
  retireOrphanScratchDescriptors,
  SessionCleanupRecoveryError,
  sessionCleanupRecoveryInternals,
} from "../lib/session-cleanup-recovery.mjs";
import {
  retryGovernanceRecoveryAction,
  validateGovernanceRecoveryRetry,
} from "../lib/governance-recovery-reconciliation-action.mjs";
import { validateContinuityState } from "../lib/continuity-state.mjs";
import { inspectSessionAuthorityRegistryRead } from "../lib/session-authority-registry.mjs";
import {
  createLegacyLayoutFixture,
  gitRun,
  invokeCleanupCli,
  legacyLayoutRoots,
  migrateToNeutral,
  rewriteAsLegacyDescriptor,
  startDescriptorWithBoundRequester,
  writeHistoricLegacyBinding,
} from "../lib/test-session-cleanup-requester-fixture.mjs";
import {
  cleanupSession,
  createDetachedWorktree,
  listActiveSessionDescriptors,
  inspectSessionOwnerRuntime,
  inspectSignedDescriptorCustodyRepository,
  loadSessionDescriptor,
  registerTemporaryIntent,
  retireSessionDescriptor,
  startSessionDescriptor,
} from "../lib/worktree-lifecycle.mjs";

// K1c (AC-203): the legacy layout (State in `.claude/pipeline-state.json`). A Source-owned bound bind is admitted
// only for a neutral project (`continuityJoinActualBoundCleanupOwner` requires `observed.neutral`), so a case that
// needs a legacy-layout binding cannot create one through the bound path; `fixture()` below is the neutral default.
function legacyFixture(name) {
  return createLegacyLayoutFixture({ prefix: "session-cleanup-binding", name, goal: "Test cleanup binding" });
}

// The default fixture keeps the legacy layout (many cases pin legacy and closed-transition behaviour); a case that
// starts a session through the bound requester is migrated to a neutral project on its first bound start.
function fixture(name) {
  return legacyFixture(name);
}

function neutralFixture(name) {
  const root = legacyFixture(name);
  migrateToNeutral(root);
  return root;
}

// K1c (AC-203): the bound-requester fixture (see `lib/test-session-cleanup-requester-fixture.mjs`); a plain process
// is still refused (see `invokePlain`).
function invoke(argv, dependencies = {}) { return invokeCleanupCli(argv, {}, dependencies); }
function invokeWithEnv(argv, env, dependencies = {}) { return invokeCleanupCli(argv, env, dependencies); }
// The pre-K1c shape: the CLI exactly as a plain terminal reaches it, with no requester context.
function invokePlain(argv, dependencies = {}) { return invokeCleanupCli(argv, {}, dependencies, { bound: false }); }

test("human recovery plan is read-only when automatic cleanup observation is unavailable", () => {
  const root = fixture("human-recovery-plan");
  try {
    const planned = invoke(["plan-human-recovery", "--repo", root], {
      planSessionCleanupRecoveryFn() {
        const error = new Error("private binding conflicts");
        error.code = "SESSION-CLEANUP-PRIVATE-CAS";
        throw error;
      },
    });
    assert.equal(planned.code, 0);
    assert.equal(planned.output.schema, "pipeline.session-cleanup-human-recovery-plan.v1");
    assert.equal(planned.output.status, "decision-required");
    assert.equal(planned.output.root, root);
    assert.deepEqual(planned.output.observed, {
      status: "observation-unavailable",
      code: "SESSION-CLEANUP-PRIVATE-CAS",
    });
    assert.deepEqual(planned.output.candidates.map((candidate) => candidate.id), [
      "retain-and-observe",
      "attended-host-recovery",
    ]);
    // PF-44: the plan names the candidate that can clear the state; retaining is explicitly command-free.
    assert.equal(planned.output.recommended, "attended-host-recovery");
    assert.match(planned.output.candidates[0].note, /^no command: nothing is changed/u);
    assert.equal(planned.output.automaticMutation, false);
    assert.match(planned.output.planSha256, /^[a-f0-9]{64}$/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function legacyPromotionCleanupMismatch(name) {
  const root = neutralFixture(`promotion-mismatch-${name}`);
  const statePath = join(root, "project", "pipeline-state.json");
  const started = invoke(["start", "--repo", root, "--session", `promotion-mismatch-${name}`]);
  const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
  const kickoffBinding = readFileSync(bindingPath);
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  state.continuity.revision = 1;
  state.continuity.resume = { mode: "resume-on-next-turn", sourceRevision: 0, reasonCode: "host-no-background-wakeup" };
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
  const authorityDir = join(root, "specs", "rune");
  mkdirSync(authorityDir, { recursive: true });
  writeFileSync(join(authorityDir, "spec.md"), "# Rune spec\n");
  // The promoted PRD must carry both PO-gate markers promotionArtifacts()
  // admits on; the technical-spec value is computed from this fixture's own
  // spec.md bytes rather than pasted, matching the convention used by the
  // other promotion fixtures (project-onboarding-v3.test.mjs).
  const runeSpecSha256 = createHash("sha256").update(readFileSync(join(authorityDir, "spec.md"))).digest("hex");
  writeFileSync(join(authorityDir, "prd_rune.md"), [
    "<!-- po-language: en -->",
    `<!-- technical-spec-sha256: ${runeSpecSha256} -->`,
    "<!-- po-plan-acknowledged: content-sound-and-spec-consistent -->",
    "",
    "# Rune PRD",
    "",
  ].join("\n"));
  writeFileSync(join(authorityDir, "design-input.md"), "# Rune design input\n");
  const promotion = planOnboardingKickoffPromotion({
    rootDir: root, profile: "feature", featureId: "rune-game",
    planPath: "specs/rune/prd_rune.md", prdPath: "specs/rune/prd_rune.md", specPath: "specs/rune/spec.md",
    designInputPath: "specs/rune/design-input.md",
  });
  applyOnboardingKickoffPromotion({ plan: promotion, expectedPlanSha256: promotion.planSha256, activate: true });
  const historyPath = join(root, ".git", "agent-pipeline", "onboarding", "continuity-history.json");
  const history = JSON.parse(readFileSync(historyPath, "utf8"));
  delete history.transactions[1].cleanupBinding;
  writeFileSync(historyPath, `${JSON.stringify(history)}\n`, { mode: 0o600 });
  writeFileSync(bindingPath, kickoffBinding, { mode: 0o600 });
  return { root, statePath, bindingPath, historyPath, started };
}

test("start binds once, resumes the exact descriptor and rotates only after closure", () => {
  const root = fixture("lifecycle");
  try {
    const first = invoke(["start", "--repo", root, "--session", "session-binding-first"]);
    assert.equal(first.code, 0);
    assert.equal(first.output.code, "WT-SESSION-STARTED");
    const bound = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(bound.status, "bound");
    assert.deepEqual(bound.sessionCleanup, {
      sessionId: first.output.sessionId,
      descriptorSha256: first.output.descriptorSha256,
    });
    assert.deepEqual(listActiveSessionDescriptors(root), [bound.sessionCleanup]);

    const resumed = invoke(["start", "--repo", root]);
    assert.equal(resumed.output.code, "WT-SESSION-REUSED");
    assert.deepEqual(resumed.output, {
      ok: true,
      code: "WT-SESSION-REUSED",
      ...bound.sessionCleanup,
    });
    assert.deepEqual(listActiveSessionDescriptors(root), [bound.sessionCleanup]);
    assert.throws(
      () => invoke(["start", "--repo", root, "--session", "session-binding-other"]),
      // D52 (2): the refusal names the bound session and the typed recovery that clears it.
      (error) => error?.code === "WT-SESSION-BINDING"
        && error.message.includes(bound.sessionCleanup.sessionId)
        && /session-cleanup\.mjs plan-recovery --repo /u.test(error.message),
    );

    const cleaned = invoke([
      "cleanup",
      "--repo", root,
      "--session-descriptor", bound.sessionCleanup.sessionId,
      "--expected-descriptor-sha256", bound.sessionCleanup.descriptorSha256,
    ]);
    assert.equal(cleaned.code, 0);
    assert.equal(cleaned.output.status, "complete");
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");

    const next = invoke(["start", "--repo", root, "--session", "session-binding-next"]);
    assert.equal(next.output.code, "WT-SESSION-STARTED");
    assert.equal(next.output.sessionId, "session-binding-next");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// K1c (AC-203): the plain terminal keeps being refused. `start` from a process with no Source-owned requester
// context reaches the real `bindOnboardingSessionCleanup`, which refuses with the typed code and writes no binding.
test("start from a plain process is refused with SDC-AUTHORITY-UNAVAILABLE and writes no binding", () => {
  const root = fixture("plain-process-refusal");
  try {
    assert.throws(
      () => invokePlain(["start", "--repo", root, "--session", "session-plain-refused"]),
      (error) => error?.code === "SDC-AUTHORITY-UNAVAILABLE"
        && /continuity current invocation required before binding/u.test(error.message),
    );
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");
    assert.equal(existsSync(join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// RF2B (ALFRED-RF2B-20261004): the single binding slot must not end up pointing
// at somebody else's descriptor. A requester that presents an identity (owner
// nonce) which is NOT the bound descriptor's own, over a zero-authority orphan,
// is refused with a typed code that names the archive action; the identity-less
// resume form, the requester's own descriptor and an authority-bearing
// descriptor keep today's reuse, and the binding is never mutated.
test("start refuses to adopt a provably foreign bound orphan and names the archive action", () => {
  const root = fixture("foreign-bound-orphan");
  try {
    const first = invoke(["start", "--repo", root, "--session", "session-foreign-orphan"]);
    assert.equal(first.output.code, "WT-SESSION-STARTED");
    const before = readOnboardingSessionCleanupBinding({ rootDir: root });

    assert.equal(invoke(["start", "--repo", root]).output.code, "WT-SESSION-REUSED");

    const presenter = { PIPELINE_SESSION_OWNER_NONCE: "another-sessions-owner-nonce-0123456789" };
    let inspected = 0;
    assert.throws(
      () => invokeWithEnv(["start", "--repo", root], presenter, {
        inspectOrphanArchiveEligibilityFn(_repo, sessionId, options) {
          inspected += 1;
          assert.equal(sessionId, first.output.sessionId);
          assert.equal(options.expectedDescriptorSha256, first.output.descriptorSha256);
          assert.equal(options.requesterOwnerNonce, presenter.PIPELINE_SESSION_OWNER_NONCE);
          return { status: "eligible" };
        },
      }),
      (error) => error?.code === "WT-SESSION-FOREIGN-ORPHAN-BOUND"
        && error.message.includes("archive-orphan")
        && error.message.includes(first.output.descriptorSha256),
    );
    assert.equal(inspected, 1);

    for (const code of ["WT-ORPHAN-ARCHIVE-OWN-SESSION", "WT-ORPHAN-ARCHIVE-AUTHORITY", "WT-ORPHAN-ARCHIVE-OWNER-OBSERVABLE"]) {
      const reused = invokeWithEnv(["start", "--repo", root], presenter, {
        inspectOrphanArchiveEligibilityFn: () => ({ status: "refused", code }),
      });
      assert.equal(reused.output.code, "WT-SESSION-REUSED", code);
    }
    assert.deepEqual(readOnboardingSessionCleanupBinding({ rootDir: root }), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("start honors an explicit --runner over the CLAUDECODE-derived boundary default", () => {
  const root = fixture("runner-flag");
  try {
    let seenRunner = null;
    invokeWithEnv(["start", "--repo", root, "--session", "session-runner-flag", "--runner", "claude"], { CLAUDECODE: "1" }, {
      requireProjectOnboardingReadyFn(options) { seenRunner = options.runner; return { status: "ready" }; },
    });
    assert.equal(seenRunner, "claude", "explicit --runner is honored regardless of what CLAUDECODE would derive");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("start derives the boundary runner from CLAUDECODE when --runner is absent, and fails closed on an invalid explicit value", () => {
  const claudeRoot = fixture("runner-default-claude");
  const codexRoot = fixture("runner-default-codex");
  const invalidRoot = fixture("runner-default-invalid");
  try {
    let seenRunner = null;
    invokeWithEnv(["start", "--repo", claudeRoot, "--session", "session-runner-default-claude"], { CLAUDECODE: "1" }, {
      requireProjectOnboardingReadyFn(options) { seenRunner = options.runner; return { status: "ready" }; },
    });
    assert.equal(seenRunner, "claude", "absent --runner derives claude from CLAUDECODE=1");

    seenRunner = null;
    invokeWithEnv(["start", "--repo", codexRoot, "--session", "session-runner-default-codex"], {}, {
      requireProjectOnboardingReadyFn(options) { seenRunner = options.runner; return { status: "ready" }; },
    });
    assert.equal(seenRunner, "codex", "absent --runner and absent CLAUDECODE derives codex");

    let calls = 0;
    assert.throws(
      () => invokeWithEnv(["start", "--repo", invalidRoot, "--session", "session-runner-bad", "--runner", "windows"], {}, {
        requireProjectOnboardingReadyFn() { calls += 1; return { status: "ready" }; },
      }),
      /Invalid --runner/,
    );
    assert.equal(calls, 0, "an invalid explicit --runner must fail before readiness is ever inspected");
  } finally {
    rmSync(claudeRoot, { recursive: true, force: true });
    rmSync(codexRoot, { recursive: true, force: true });
    rmSync(invalidRoot, { recursive: true, force: true });
  }
});

test("apply-privatization threads the explicit runner into its own bootstrap-intent readiness check", () => {
  const root = fixture("apply-privatization-runner");
  try {
    let seenRunner = null;
    const result = invokeWithEnv([
      "apply-privatization", "--repo", root, "--plan-sha256", "a".repeat(64), "--activate", "--runner", "claude",
    ], {}, {
      applyOnboardingSessionCleanupPrivatizationFn() {
        return { recovery: "owner-observation-recovery" };
      },
      requireProjectOnboardingReadyFn(options) {
        seenRunner = options.runner;
        throw new Error("simulate not-ready for this narrow observation branch");
      },
      readOnboardingSessionCleanupBindingFn() {
        return { status: "unbound" };
      },
    });
    assert.equal(seenRunner, "claude");
    assert.equal(result.output.status, "blocked");
    assert.equal(result.output.lifecycleStatus, "unavailable");
    assert.equal(result.output.ownerObservation, "unavailable");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("release-binding completes an interrupted post-cleanup State release", () => {
  const root = fixture("release-retry");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-binding-release"]);
    const loaded = loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    });
    assert.equal(cleanupSession(root, loaded, { allowAbsent: true }).ok, true);
    retireSessionDescriptor(root, loaded);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "bound");
    const released = invoke(["release-binding", "--repo", root], {
      requireProjectOnboardingReadyFn() {
        throw new Error("legacy authority migration is still pending");
      },
    });
    assert.equal(released.output.code, "WT-SESSION-BINDING-RELEASED");
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// D73 A / D74: an owner retired in-process is released by the owning route; a release with no retained owner names a repair.
test("owner retirement still releases the binding, and a release without a retained owner names its typed repair", () => {
  const root = fixture("release-retired-owner");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-retired-release"]);
    const loaded = loadSessionDescriptor(root, started.output.sessionId, { expectedDescriptorSha256: started.output.descriptorSha256 });
    assert.equal(cleanupSession(root, loaded, { allowAbsent: true }).ok, true);
    retireSessionDescriptor(root, loaded);
    assert.equal(invoke(["release-binding", "--repo", root]).output.code, "WT-SESSION-BINDING-RELEASED");
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");
    const released = { rootDir: root, sessionCleanup: { sessionId: started.output.sessionId, descriptorSha256: started.output.descriptorSha256 } };
    assert.throws(() => releaseOnboardingSessionCleanup(released),
      (error) => error?.code === "SDC-AUTHORITY-UNAVAILABLE" && /plan-recovery --repo /u.test(error.message));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("plan-recovery repairs only the exact historical kickoff-promotion cleanup mismatch", () => {
  const fixture = legacyPromotionCleanupMismatch("exact");
  try {
    const before = {
      state: readFileSync(fixture.statePath),
      history: readFileSync(fixture.historyPath),
      binding: readFileSync(fixture.bindingPath),
    };
    const planned = invoke(["plan-recovery", "--repo", fixture.root]);
    assert.equal(planned.code, 0);
    assert.equal(planned.output.status, "ready");
    assert.equal(JSON.stringify(planned.output).includes(fixture.started.output.descriptorSha256), false);
    assert.deepEqual(readFileSync(fixture.statePath), before.state);
    assert.deepEqual(readFileSync(fixture.historyPath), before.history);
    assert.deepEqual(readFileSync(fixture.bindingPath), before.binding);
    const applied = invoke([
      "apply-recovery", "--repo", fixture.root,
      "--plan-sha256", planned.output.planSha256, "--activate",
    ]);
    assert.equal(applied.output.status, "applied");
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: fixture.root }).status, "bound");
    const replay = invoke([
      "apply-recovery", "--repo", fixture.root,
      "--plan-sha256", planned.output.planSha256, "--activate",
    ]);
    assert.equal(replay.output.status, "replayed");
    assert.equal(replay.output.mutated, false);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("sanctioned neutral start/reuse/release keeps portable State structurally redacted", () => {
  const root = neutralFixture("neutral-private-binding");
  const statePath = join(root, "project", "pipeline-state.json");
  try {
    const before = readFileSync(statePath);
    const started = invoke(["start", "--repo", root, "--session", "neutral-session"]);
    assert.equal(started.output.code, "WT-SESSION-STARTED");
    assert.deepEqual(readFileSync(statePath), before);
    const portable = JSON.parse(readFileSync(statePath, "utf8"));
    assert.equal(portable.continuity.runtime.sessionCleanup, null);
    assert.equal(JSON.stringify(portable).includes(started.output.sessionId), false);
    assert.equal(JSON.stringify(portable).includes(started.output.descriptorSha256), false);
    const structuralStatus = {
      status: readOnboardingSessionCleanupBinding({ rootDir: root }).status,
      descriptor: "<redacted>",
      portableSessionCleanup: portable.continuity.runtime.sessionCleanup,
    };
    assert.deepEqual(structuralStatus, {
      status: "bound",
      descriptor: "<redacted>",
      portableSessionCleanup: null,
    });

    const resumed = invoke(["start", "--repo", root]);
    assert.equal(resumed.output.code, "WT-SESSION-REUSED");
    assert.deepEqual(readFileSync(statePath), before);
    const loaded = loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    });
    assert.equal(cleanupSession(root, loaded, { allowAbsent: true }).ok, true);
    retireSessionDescriptor(root, loaded);
    assert.equal(invoke(["release-binding", "--repo", root]).output.code, "WT-SESSION-BINDING-RELEASED");
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");
    assert.deepEqual(readFileSync(statePath), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("hostile neutral portable cleanup identity fails closed without private rebinding", () => {
  const root = neutralFixture("neutral-hostile-state");
  const statePath = join(root, "project", "pipeline-state.json");
  try {
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.continuity.runtime.sessionCleanup = {
      sessionId: "hostile-session",
      descriptorSha256: "f".repeat(64),
    };
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
    const before = readFileSync(statePath);
    assert.throws(
      () => readOnboardingSessionCleanupBinding({ rootDir: root }),
      (error) => error?.code === "SESSION-CLEANUP-STATE-NONPORTABLE",
    );
    assert.throws(
      () => invoke(["start", "--repo", root]),
      (error) => error?.code === "SESSION-CLEANUP-STATE-NONPORTABLE",
    );
    assert.deepEqual(readFileSync(statePath), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("sanctioned privatization converges one historical neutral cleanup tuple without projecting identity", () => {
  const root = neutralFixture("neutral-privatization");
  const statePath = join(root, "project", "pipeline-state.json");
  const active = startSessionDescriptor(root, {
    sessionId: "historical-neutral-session",
    ownerNonce: "historical-neutral-owner",
  });
  const leaked = {
    sessionId: active.sessionId,
    descriptorSha256: active.descriptorSha256,
  };
  try {
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.continuity.runtime.sessionCleanup = leaked;
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });

    const planned = invoke(["plan-privatization", "--repo", root]).output;
    assert.equal(planned.status, "ready");
    assert.equal(JSON.stringify(planned).includes(leaked.sessionId), false);
    assert.equal(JSON.stringify(planned).includes(leaked.descriptorSha256), false);
    assert.deepEqual(planned.applyAction, {
      kind: "command",
      executable: "node",
      argv: [
        planned.sessionCleanupScript,
        "apply-privatization",
        "--repo",
        root,
        "--plan-sha256",
        planned.planSha256,
        "--activate",
      ],
      mutation: true,
      requiresConfirmation: true,
      executionBoundary: "host-authorized-wsl",
      expected: {
        schema: "pipeline.session-cleanup-privatization-apply.v1",
        statuses: ["applied", "noop"],
      },
    });
    assert.equal(JSON.stringify(planned.applyAction).includes(leaked.sessionId), false);
    assert.equal(JSON.stringify(planned.applyAction).includes(leaked.descriptorSha256), false);
    assert.throws(
      () => invoke([
        "apply-privatization",
        "--repo",
        root,
        "--plan-sha256",
        planned.planSha256,
      ]),
      (error) => error?.code === "SESSION-CLEANUP-PRIVATIZE-ACTIVATION",
    );
    assert.throws(
      () => invoke([
        "apply-privatization",
        "--repo",
        root,
        "--plan-sha256",
        "f".repeat(64),
        "--activate",
      ]),
      (error) => error?.code === "SESSION-CLEANUP-PRIVATIZE-CAS",
    );
    const applied = invoke([
      "apply-privatization",
      "--repo",
      root,
      "--plan-sha256",
      planned.planSha256,
      "--activate",
    ]).output;
    assert.equal(applied.status, "applied");
    assert.equal(applied.portable, true);
    const portable = JSON.parse(readFileSync(statePath, "utf8"));
    assert.equal(portable.continuity.runtime.sessionCleanup, null);
    assert.equal(JSON.stringify(portable).includes(leaked.sessionId), false);
    assert.equal(JSON.stringify(portable).includes(leaked.descriptorSha256), false);
    const binding = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(binding.status, "bound");
    assert.deepEqual(binding.sessionCleanup, leaked);
    assert.deepEqual(listActiveSessionDescriptors(root), [{
      sessionId: leaked.sessionId,
      descriptorSha256: leaked.descriptorSha256,
    }]);

    const replayPlan = invoke(["plan-privatization", "--repo", root]).output;
    assert.equal(replayPlan.status, "noop");
    const beforeReplay = readFileSync(statePath);
    const replay = invoke([
      "apply-privatization",
      "--repo",
      root,
      "--plan-sha256",
      replayPlan.planSha256,
      "--activate",
    ]).output;
    assert.equal(replay.status, "noop");
    assert.deepEqual(readFileSync(statePath), beforeReplay);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("privatization planning rejects missing, replaced, or multiple active descriptors", () => {
  for (const mode of ["missing", "replaced", "multiple"]) {
    const root = neutralFixture(`neutral-privatization-${mode}`);
    const statePath = join(root, "project", "pipeline-state.json");
    try {
      const active = startSessionDescriptor(root, {
        sessionId: `historical-${mode}`,
        ownerNonce: `historical-owner-${mode}`,
      });
      const state = JSON.parse(readFileSync(statePath, "utf8"));
      state.continuity.runtime.sessionCleanup = {
        sessionId: active.sessionId,
        descriptorSha256: mode === "replaced" ? "e".repeat(64) : active.descriptorSha256,
      };
      writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
      if (mode === "missing") {
        retireSessionDescriptor(root, active);
      } else if (mode === "multiple") {
        startSessionDescriptor(root, {
          sessionId: "unrelated-active-session",
          ownerNonce: "unrelated-active-owner",
        });
      }
      assert.throws(
        () => invoke(["plan-privatization", "--repo", root]),
        (error) => error?.code === "SESSION-CLEANUP-PRIVATIZE-DESCRIPTOR",
      );
      assert.equal(JSON.parse(readFileSync(statePath, "utf8"))
        .continuity.runtime.sessionCleanup.sessionId, active.sessionId);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("double-confirmed privatization recovery clears only a leaked tuple and remains blocked when owner observation is unavailable", () => {
  const root = neutralFixture("privatization-owner-observation-unavailable");
  const statePath = join(root, "project", "pipeline-state.json");
  try {
    const started = invoke(["start", "--repo", root, "--session", "unavailable-owner-123"]);
    assert.equal(started.code, 0);
    const binding = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(binding.status, "bound");
    const beforeBinding = readFileSync(join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json"));
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.continuity.runtime.sessionCleanup = binding.sessionCleanup;
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    const descriptorPath = join(root, ".git", "agent-pipeline", "session-descriptors", "active", `${binding.sessionCleanup.sessionId}.json`);
    writeFileSync(descriptorPath, "{broken descriptor}\n", { mode: 0o600 });

    const plan = invoke(["plan-privatization", "--repo", root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.mode, "owner-observation-recovery");
    assert.equal(JSON.stringify(plan).includes(binding.sessionCleanup.sessionId), false);
    assert.equal(JSON.stringify(plan).includes(binding.sessionCleanup.descriptorSha256), false);
    assert.deepEqual(plan.applyAction.argv.slice(-3), [
      "--plan-sha256", plan.planSha256, "--accept",
    ]);
    assert.throws(() => invoke([
      "apply-privatization", "--repo", root, "--plan-sha256", plan.planSha256, "--activate",
    ]), (error) => error?.code === "SESSION-CLEANUP-PRIVATIZE-CONFIRMATION");

    const confirmed = invoke(plan.applyAction.argv.slice(1)).output;
    assert.equal(confirmed.status, "confirmed");
    assert.equal(confirmed.planSha256, plan.planSha256);
    assert.equal(JSON.stringify(confirmed).includes(binding.sessionCleanup.sessionId), false);
    const applied = invoke(confirmed.applyAction.argv.slice(1)).output;
    assert.equal(applied.status, "blocked");
    assert.equal(applied.lifecycleStatus, "ready");
    assert.equal(applied.ownerObservation, "unavailable");
    assert.match(applied.auditSha256, /^[a-f0-9]{64}$/u);
    assert.equal(JSON.parse(readFileSync(statePath, "utf8")).continuity.runtime.sessionCleanup, null);
    assert.deepEqual(readFileSync(join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json")), beforeBinding);
    const auditPath = join(root, ".git", "agent-pipeline", "onboarding", `session-cleanup-privatization-audit.${plan.planSha256}.json`);
    assert.equal(existsSync(auditPath), true);
    assert.equal(JSON.stringify(JSON.parse(readFileSync(auditPath, "utf8"))).includes(binding.sessionCleanup.sessionId), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("privatization planning rejects malformed, multiply embedded, or conflicting bindings", () => {
  for (const mode of ["malformed", "multiple-binding", "private-conflict"]) {
    const root = neutralFixture(`neutral-privatization-${mode}`);
    const statePath = join(root, "project", "pipeline-state.json");
    try {
      const state = JSON.parse(readFileSync(statePath, "utf8"));
      let expectedCode = "SESSION-CLEANUP-PRIVATIZE-SHAPE";
      if (mode === "malformed") {
        state.continuity.runtime.sessionCleanup = {
          sessionId: "historical-malformed",
          descriptorSha256: "a".repeat(64),
          unexpected: true,
        };
      } else if (mode === "multiple-binding") {
        const active = startSessionDescriptor(root, {
          sessionId: "historical-multiple-binding",
          ownerNonce: "historical-multiple-binding-owner",
        });
        state.continuity.runtime.sessionCleanup = {
          sessionId: active.sessionId,
          descriptorSha256: active.descriptorSha256,
        };
        state.unexpected = {
          sessionCleanup: {
            sessionId: "second-private-session",
            descriptorSha256: "b".repeat(64),
          },
        };
      } else {
        const bound = invoke(["start", "--repo", root, "--session", "private-bound-session"]).output;
        state.continuity.runtime.sessionCleanup = {
          sessionId: "conflicting-portable-session",
          descriptorSha256: "c".repeat(64),
        };
        assert.notEqual(bound.sessionId, state.continuity.runtime.sessionCleanup.sessionId);
        expectedCode = "SESSION-CLEANUP-PRIVATE-CAS";
      }
      writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
      const before = readFileSync(statePath);
      assert.throws(
        () => invoke(["plan-privatization", "--repo", root]),
        (error) => error?.code === expectedCode,
      );
      assert.deepEqual(readFileSync(statePath), before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("privatization apply rejects portable State drift after planning", () => {
  const root = neutralFixture("neutral-privatization-drift");
  const statePath = join(root, "project", "pipeline-state.json");
  try {
    const active = startSessionDescriptor(root, {
      sessionId: "historical-drift",
      ownerNonce: "historical-owner-drift",
    });
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.continuity.runtime.sessionCleanup = {
      sessionId: active.sessionId,
      descriptorSha256: active.descriptorSha256,
    };
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    const plan = invoke(["plan-privatization", "--repo", root]).output;
    state.updatedAt = "2026-07-31T09:30:00.000Z";
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    assert.throws(
      () => invoke([
        "apply-privatization",
        "--repo",
        root,
        "--plan-sha256",
        plan.planSha256,
        "--activate",
      ]),
      (error) => error?.code === "SESSION-CLEANUP-PRIVATIZE-CAS",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function legacyClosedCleanupFixture(name) {
  const root = legacyFixture(name);
  legacyLayoutRoots.add(root); // pins `.claude/pipeline-state.json`: never migrated, so a later bound start stays refused
  // The historic legacy binding, written as bytes (D70 (b)): a Source-owned bound bind refuses a non-neutral State.
  const started = writeHistoricLegacyBinding({ root, sessionId: `session-${name}` });
  const statePath = join(root, ".claude", "pipeline-state.json");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  mkdirSync(join(root, "specs"), { recursive: true });
  mkdirSync(join(root, "evidence"), { recursive: true });
  const resultBytes = "legacy cleanup result\n";
  const evidenceBytes = "legacy cleanup close evidence\n";
  writeFileSync(join(root, "specs", "legacy-cleanup-result.md"), resultBytes);
  writeFileSync(join(root, "evidence", "legacy-cleanup-close.md"), evidenceBytes);
  state.continuity.authority.result = {
    path: "specs/legacy-cleanup-result.md",
    sha256: createHash("sha256").update(resultBytes).digest("hex"),
  };
  state.continuity.queueHead = {
    ...state.continuity.queueHead,
    nextAction: "close",
    dispatch: null,
  };
  assert.equal(validateContinuityState(state.continuity, state.activeFeature.id).ok, true);
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
  gitRun(root, ["config", "user.email", "fixture@example.invalid"]);
  gitRun(root, ["config", "user.name", "Fixture"]);
  gitRun(root, ["add", ".claude/pipeline-state.json", "specs/legacy-cleanup-result.md", "evidence/legacy-cleanup-close.md"]);
  gitRun(root, ["commit", "-q", "-m", "fixture: retain legacy cleanup binding"]);
  const forCommit = gitRun(root, ["rev-parse", "HEAD"]);
  const closeRequest = {
    schema: "pipeline.continuity-close.v0",
    featureId: state.activeFeature.id,
    expectedRevision: state.continuity.revision,
    result: structuredClone(state.continuity.authority.result),
    closeEvidence: {
      path: "evidence/legacy-cleanup-close.md",
      sha256: createHash("sha256").update(evidenceBytes).digest("hex"),
    },
  };
  const loaded = loadSessionDescriptor(root, started.output.sessionId, {
    expectedDescriptorSha256: started.output.descriptorSha256,
  });
  assert.equal(cleanupSession(root, loaded, { allowAbsent: true }).ok, true);
  retireSessionDescriptor(root, loaded);
  const closed = {
    ...state,
    closedFeatures: [{
      id: state.activeFeature.id,
      planPath: state.activeFeature.planPath,
      phaseAtClose: state.activeFeature.phase,
      closedAt: "2026-07-28T12:00:00.000Z",
      closedBy: "legacy-writer",
      forCommit,
      continuityClose: closeRequest,
    }],
    planApproved: false,
    updatedAt: "2026-07-28T12:00:00.000Z",
  };
  delete closed.activeFeature;
  delete closed.planApproval;
  delete closed.planRevocation;
  delete closed.continuity;
  writeFileSync(statePath, `${JSON.stringify(closed, null, 2)}\n`);
  return { root, statePath, sessionCleanup: {
    sessionId: started.output.sessionId,
    descriptorSha256: started.output.descriptorSha256,
  } };
}

test("legacy post-close binding is recovered only from exact Git and closure proof", () => {
  const fixtureState = legacyClosedCleanupFixture("legacy-closed-release");
  try {
    const binding = readOnboardingSessionCleanupBinding({ rootDir: fixtureState.root });
    assert.equal(binding.status, "closed-bound");
    assert.deepEqual(binding.sessionCleanup, fixtureState.sessionCleanup);
    assert.equal(binding.releaseProof.schema, "pipeline.session-cleanup-release-proof.v1");
    const plan = invoke(["plan-recovery", "--repo", fixtureState.root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.recovery, "release-closed-feature");
    assert.equal(plan.closure.status, "closed");
    assert.match(plan.closure.receiptSha256, /^[a-f0-9]{64}$/u);
    // NVA-W4-2C, 2026-08-18 PO decision: release-closed-feature is one of the
    // six recovery kinds readyRecoveryPlan() now auto-executes without a
    // human confirmation step (paired with a .bak snapshot safety net).
    assert.equal(plan.applyAction.requiresConfirmation, false);
    const applied = invoke([
      "apply-recovery", "--repo", fixtureState.root,
      "--plan-sha256", plan.planSha256,
      "--activate",
    ]).output;
    assert.equal(applied.status, "recovered");
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: fixtureState.root }).status, "released");
    const state = JSON.parse(readFileSync(fixtureState.statePath, "utf8"));
    assert.equal(state.cleanupReleases.length, 1);
    assert.equal(state.cleanupReleases[0].recoveryPlanSha256, plan.planSha256);
    const replay = invoke([
      "apply-recovery", "--repo", fixtureState.root,
      "--plan-sha256", plan.planSha256,
      "--activate",
    ]).output;
    assert.equal(replay.status, "recovered");
    assert.equal(replay.mutated, false);
    assert.equal(JSON.parse(readFileSync(fixtureState.statePath, "utf8")).cleanupReleases.length, 1);
  } finally {
    rmSync(fixtureState.root, { recursive: true, force: true });
  }
});

test("apply-recovery emits one plan- and pre-action-candidate-bound event only after successful source readback", () => {
  const fixtureState = legacyClosedCleanupFixture("recovery-action-success");
  try {
    const candidate = {
      commit: gitRun(fixtureState.root, ["rev-parse", "HEAD^{commit}"]),
      tree: gitRun(fixtureState.root, ["rev-parse", "HEAD^{tree}"]),
    };
    const plan = invoke(["plan-recovery", "--repo", fixtureState.root]).output;
    const result = invoke([
      "apply-recovery", "--repo", fixtureState.root,
      "--plan-sha256", plan.planSha256,
      "--activate",
      "--event-out", "evidence/actions/session-recovery.json",
    ]);
    assert.equal(result.code, 0);
    assert.equal(result.output.schema, "pipeline.session-cleanup-recovery-action-result.v1");
    assert.equal(result.output.status, "completed");
    assert.equal(result.output.sourceResult.status, "recovered");
    assert.equal(result.output.sourceResult.mutated, true);
    assert.equal(result.output.event.kind, "recovery");
    assert.equal(result.output.event.status, "completed");
    assert.equal(result.output.event.reasonCode, "RECOVERY_COMPLETED");
    assert.equal(result.output.event.correlation.requestId, plan.planSha256);
    assert.deepEqual(result.output.event.candidate, candidate);
    assert.deepEqual(result.output.event.correlation.featureId, { state: "not-applicable" });
    assert.deepEqual(result.output.event.correlation.sessionId, { state: "not-applicable" });
    assert.deepEqual(
      JSON.parse(readFileSync(join(fixtureState.root, "evidence/actions/session-recovery.json"), "utf8")),
      result.output.event,
    );
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: fixtureState.root }).status, "released");
  } finally {
    rmSync(fixtureState.root, { recursive: true, force: true });
  }
});

test("apply-recovery preflights the requested event before source mutation", () => {
  const fixtureState = legacyClosedCleanupFixture("recovery-action-preflight");
  try {
    const plan = invoke(["plan-recovery", "--repo", fixtureState.root]).output;
    const bindingBefore = readOnboardingSessionCleanupBinding({ rootDir: fixtureState.root });
    const stateBefore = readFileSync(fixtureState.statePath);
    writeFileSync(join(fixtureState.root, "evidence", "occupied-recovery-event.json"), "occupied\n");
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", fixtureState.root,
        "--plan-sha256", plan.planSha256,
        "--activate",
        "--event-out", "evidence/occupied-recovery-event.json",
      ]),
      (error) => error?.code === "GRRA-RECOVERY-OUTPUT-EXISTS",
    );
    assert.deepEqual(readFileSync(fixtureState.statePath), stateBefore);
    assert.deepEqual(readOnboardingSessionCleanupBinding({ rootDir: fixtureState.root }), bindingBefore);
    unlinkSync(join(fixtureState.root, "evidence", "occupied-recovery-event.json"));
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", fixtureState.root,
        "--plan-sha256", "f".repeat(64),
        "--activate",
        "--event-out", "evidence/stale-plan-recovery-event.json",
      ]),
      (error) => error?.code === "WT-SESSION-RECOVERY-PLAN",
    );
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", fixtureState.root,
        "--plan-sha256", plan.planSha256,
        "--activate",
        "--event-out", "evidence/invalid-candidate-recovery-event.json",
      ], {
        observeRecoveryCandidateFn() { return { commit: "invalid", tree: "invalid" }; },
      }),
      (error) => error?.code === "GRRA-RECOVERY-SOURCE-BINDING",
    );
    assert.deepEqual(readFileSync(fixtureState.statePath), stateBefore);
    assert.deepEqual(readOnboardingSessionCleanupBinding({ rootDir: fixtureState.root }), bindingBefore);
    assert.equal(existsSync(join(fixtureState.root, "evidence/stale-plan-recovery-event.json")), false);
    assert.equal(existsSync(join(fixtureState.root, "evidence/invalid-candidate-recovery-event.json")), false);

    let observation = 0;
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", fixtureState.root,
        "--plan-sha256", plan.planSha256,
        "--activate",
        "--event-out", "evidence/drifted-candidate-recovery-event.json",
      ], {
        observeRecoveryCandidateFn() {
          observation += 1;
          return observation === 1
            ? { commit: "a".repeat(40), tree: "b".repeat(40) }
            : { commit: "c".repeat(40), tree: "d".repeat(40) };
        },
      }),
      (error) => error?.code === "WT-SESSION-RECOVERY-CANDIDATE-DRIFT",
    );
    assert.deepEqual(readFileSync(fixtureState.statePath), stateBefore);
    assert.equal(existsSync(join(fixtureState.root, "evidence/drifted-candidate-recovery-event.json")), false);
  } finally {
    rmSync(fixtureState.root, { recursive: true, force: true });
  }
});

test("apply-recovery source failure and source replay do not emit a recovery event", () => {
  const fixtureState = legacyClosedCleanupFixture("recovery-action-source-non-emission");
  try {
    const plan = invoke(["plan-recovery", "--repo", fixtureState.root]).output;
    let writes = 0;
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", fixtureState.root,
        "--plan-sha256", plan.planSha256,
        "--activate",
        "--event-out", "evidence/source-failed-recovery.json",
      ], {
        applySessionCleanupRecoveryFn() {
          throw new SessionCleanupRecoveryError("WT-SESSION-RECOVERY-READBACK", "injected source readback failure");
        },
        writeGovernanceRecoveryActionFn() { writes += 1; },
      }),
      (error) => error?.code === "WT-SESSION-RECOVERY-READBACK",
    );
    assert.equal(writes, 0);
    assert.equal(existsSync(join(fixtureState.root, "evidence/source-failed-recovery.json")), false);

    const replay = invoke([
      "apply-recovery", "--repo", fixtureState.root,
      "--plan-sha256", plan.planSha256,
      "--activate",
      "--event-out", "evidence/source-replayed-recovery.json",
    ], {
      planSessionCleanupRecoveryFn() { return plan; },
      applySessionCleanupRecoveryFn() {
        return {
          schema: "pipeline.session-cleanup-recovery-apply.v1",
          status: "recovered",
          planSha256: plan.planSha256,
          mutated: false,
        };
      },
      writeGovernanceRecoveryActionFn() { writes += 1; },
    });
    assert.equal(replay.code, 0);
    assert.equal(replay.output.status, "source-replayed/event-not-emitted");
    assert.equal(writes, 0);
    assert.equal(existsSync(join(fixtureState.root, "evidence/source-replayed-recovery.json")), false);
  } finally {
    rmSync(fixtureState.root, { recursive: true, force: true });
  }
});

test("post-source recovery event failure returns a closed event-only retry without rolling back recovery", () => {
  const fixtureState = legacyClosedCleanupFixture("recovery-action-event-retry");
  try {
    const plan = invoke(["plan-recovery", "--repo", fixtureState.root]).output;
    const result = invoke([
      "apply-recovery", "--repo", fixtureState.root,
      "--plan-sha256", plan.planSha256,
      "--activate",
      "--event-out", "evidence/actions/retry-session-recovery.json",
    ], {
      writeGovernanceRecoveryActionFn() {
        const error = new Error("injected event publication failure");
        error.code = "GRRA-RECOVERY-OUTPUT-WRITE";
        throw error;
      },
    });
    assert.equal(result.code, 2);
    assert.equal(result.output.status, "source-complete/event-unavailable");
    assert.equal(result.output.sourceResult.status, "recovered");
    assert.equal(result.output.sourceResult.mutated, true);
    assert.equal(result.output.code, "GRRA-RECOVERY-OUTPUT-WRITE");
    assert.deepEqual(validateGovernanceRecoveryRetry(result.output.retry), result.output.retry);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: fixtureState.root }).status, "released");
    const stateAfterSource = readFileSync(fixtureState.statePath);
    const retried = retryGovernanceRecoveryAction({ rootDir: fixtureState.root, retry: result.output.retry });
    assert.equal(retried.status, "written");
    assert.deepEqual(readFileSync(fixtureState.statePath), stateAfterSource);
    assert.deepEqual(
      JSON.parse(readFileSync(join(fixtureState.root, "evidence/actions/retry-session-recovery.json"), "utf8")),
      result.output.retry.event,
    );
  } finally {
    rmSync(fixtureState.root, { recursive: true, force: true });
  }
});

test("kickoff-promotion recovery explicitly refuses a requested session-cleanup event before mutation", () => {
  const fixtureState = legacyPromotionCleanupMismatch("event-unsupported");
  try {
    const plan = invoke(["plan-recovery", "--repo", fixtureState.root]).output;
    const before = {
      state: readFileSync(fixtureState.statePath),
      history: readFileSync(fixtureState.historyPath),
      binding: readFileSync(fixtureState.bindingPath),
    };
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", fixtureState.root,
        "--plan-sha256", plan.planSha256,
        "--activate",
        "--event-out", "evidence/promotion-recovery.json",
      ]),
      (error) => error?.code === "WT-SESSION-RECOVERY-EVENT-UNSUPPORTED",
    );
    assert.deepEqual(readFileSync(fixtureState.statePath), before.state);
    assert.deepEqual(readFileSync(fixtureState.historyPath), before.history);
    assert.deepEqual(readFileSync(fixtureState.bindingPath), before.binding);
    assert.equal(existsSync(join(fixtureState.root, "evidence/promotion-recovery.json")), false);
  } finally {
    rmSync(fixtureState.root, { recursive: true, force: true });
  }
});

test("legacy post-close recovery rejects close-entry drift after planning", () => {
  const fixtureState = legacyClosedCleanupFixture("legacy-closed-drift");
  try {
    const plan = invoke(["plan-recovery", "--repo", fixtureState.root]).output;
    const drifted = JSON.parse(readFileSync(fixtureState.statePath, "utf8"));
    drifted.closedFeatures[0].closedBy = "foreign-writer";
    writeFileSync(fixtureState.statePath, `${JSON.stringify(drifted, null, 2)}\n`);
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", fixtureState.root,
        "--plan-sha256", plan.planSha256,
        "--activate",
      ]),
      (error) => error?.code === "WT-SESSION-RECOVERY-PLAN",
    );
    assert.equal(JSON.parse(readFileSync(fixtureState.statePath, "utf8")).cleanupReleases, undefined);
  } finally {
    rmSync(fixtureState.root, { recursive: true, force: true });
  }
});

test("neutral coordinator-close release is private, byte-stable, and replayable", () => {
  const root = neutralFixture("private-coordinator-release");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-private-coordinator"]);
    const statePath = join(root, "project", "pipeline-state.json");
    const active = JSON.parse(readFileSync(statePath, "utf8"));
    mkdirSync(join(root, "specs"), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    const resultBytes = "private coordinator result\n";
    const evidenceBytes = "private coordinator evidence\n";
    writeFileSync(join(root, "specs", "private-coordinator-result.md"), resultBytes);
    writeFileSync(join(root, "evidence", "private-coordinator-close.md"), evidenceBytes);
    active.continuity.authority.result = {
      path: "specs/private-coordinator-result.md",
      sha256: createHash("sha256").update(resultBytes).digest("hex"),
    };
    active.continuity.queueHead = { ...active.continuity.queueHead, nextAction: "close", dispatch: null };
    assert.equal(validateContinuityState(active.continuity, active.activeFeature.id).ok, true);
    writeFileSync(statePath, `${JSON.stringify(active, null, 2)}\n`);
    gitRun(root, ["config", "user.email", "fixture@example.invalid"]);
    gitRun(root, ["config", "user.name", "Fixture"]);
    gitRun(root, ["add", "project/pipeline-state.json", "specs/private-coordinator-result.md", "evidence/private-coordinator-close.md"]);
    gitRun(root, ["commit", "-q", "-m", "fixture: private coordinator close preimage"]);
    const descriptor = loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    });
    assert.equal(cleanupSession(root, descriptor, { allowAbsent: true }).ok, true);
    retireSessionDescriptor(root, descriptor);
    const closed = {
      schema: "pipeline.state.v0",
      planApproved: false,
      updatedAt: "2026-07-31T12:00:00.000Z",
      closedFeatures: [{
        id: active.activeFeature.id,
        planPath: active.activeFeature.planPath,
        phaseAtClose: active.activeFeature.phase,
        closedAt: "2026-07-31T12:00:00.000Z",
        closedBy: "close-coordinator",
        forCommit: gitRun(root, ["rev-parse", "HEAD"]),
        continuityClose: {
          schema: "pipeline.continuity-close.v0", featureId: active.activeFeature.id,
          expectedRevision: active.continuity.revision,
          result: structuredClone(active.continuity.authority.result),
          closeEvidence: {
            path: "evidence/private-coordinator-close.md",
            sha256: createHash("sha256").update(evidenceBytes).digest("hex"),
          },
        },
        coordinatorClose: {
          schema: "pipeline.close-coordinator-reference.v1",
          lifecycleId: "private-coordinator-release",
          stateSha256: "a".repeat(64), revision: 2, phase: "feature-close-prepared",
        },
      }],
    };
    writeFileSync(statePath, `${JSON.stringify(closed, null, 2)}\n`);
    const stateBefore = readFileSync(statePath);
    const closureReceiptPath = join(
      root,
      ".git",
      "agent-pipeline",
      "session-cleanup",
      "receipts",
      `${started.output.sessionId}.json`,
    );
    const closureReceiptBytes = readFileSync(closureReceiptPath);
    unlinkSync(closureReceiptPath);
    assert.equal(invoke(["plan-recovery", "--repo", root]).output.status, "closed-recovery-unavailable");
    writeFileSync(closureReceiptPath, closureReceiptBytes, { mode: 0o600, flag: "wx" });
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.recovery, "release-closed-feature");
    assert.equal(plan.releaseProof, null);
    assert.match(plan.coordinatorCloseSha256, /^[a-f0-9]{64}$/u);
    assert.equal(JSON.stringify(plan).includes(started.output.sessionId), false);
    assert.equal(JSON.stringify(plan).includes(started.output.descriptorSha256), false);
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
    const receiptPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-release-receipt.json");
    const bindingBytes = readFileSync(bindingPath);
    const wrongFeature = JSON.parse(stateBefore);
    wrongFeature.closedFeatures[0].id = "wrong-private-feature";
    wrongFeature.closedFeatures[0].continuityClose.featureId = "wrong-private-feature";
    writeFileSync(statePath, `${JSON.stringify(wrongFeature, null, 2)}\n`);
    const wrongFeaturePlan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(wrongFeaturePlan.status, "ready");
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", root,
        "--plan-sha256", wrongFeaturePlan.planSha256,
        "--activate",
      ]),
      (error) => error?.code === "SESSION-CLEANUP-PRIVATE-RELEASE-CAS",
    );
    writeFileSync(statePath, stateBefore);
    const coordinatorDrift = JSON.parse(stateBefore);
    coordinatorDrift.closedFeatures[0].coordinatorClose.stateSha256 = "b".repeat(64);
    writeFileSync(statePath, `${JSON.stringify(coordinatorDrift, null, 2)}\n`);
    assert.throws(
      () => invoke(["apply-recovery", "--repo", root, "--plan-sha256", plan.planSha256, "--activate"]),
      (error) => error?.code === "WT-SESSION-RECOVERY-PLAN",
    );
    writeFileSync(statePath, stateBefore);
    const revisionDrift = JSON.parse(stateBefore);
    revisionDrift.closedFeatures[0].coordinatorClose.revision = 3;
    writeFileSync(statePath, `${JSON.stringify(revisionDrift, null, 2)}\n`);
    assert.throws(
      () => readOnboardingSessionCleanupBinding({ rootDir: root }),
      (error) => error?.code === "SESSION-CLEANUP-STATE-MALFORMED",
    );
    writeFileSync(statePath, stateBefore);
    const bindingDrift = JSON.parse(bindingBytes);
    bindingDrift.featureId = "wrong-feature";
    writeFileSync(bindingPath, `${JSON.stringify(bindingDrift)}\n`, { mode: 0o600 });
    assert.throws(
      () => readOnboardingSessionCleanupBinding({ rootDir: root }),
      (error) => error?.code === "SESSION-CLEANUP-PRIVATE-AUTH",
    );
    writeFileSync(bindingPath, bindingBytes, { mode: 0o600 });
    const unexpectedDescriptor = startSessionDescriptor(root, { sessionId: "session-private-release-unexpected" });
    assert.throws(
      () => applySessionCleanupRecovery({
        rootDir: root, expectedPlanSha256: plan.planSha256, activate: true,
      }),
      (error) => error?.code === "SESSION-CLEANUP-PRIVATE-RELEASE-CAS",
    );
    retireSessionDescriptor(root, unexpectedDescriptor);
    assert.throws(
      () => applySessionCleanupRecovery({
        rootDir: root,
        expectedPlanSha256: plan.planSha256,
        activate: true,
        deps: {
          afterPrivateReleaseReceiptWrite() { throw new Error("simulated crash after receipt write"); },
        },
      }),
      (error) => error?.code === "SESSION-CLEANUP-PRIVATE-RELEASE-WRITE",
    );
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "closed-bound");
    assert.equal(existsSync(bindingPath), true);
    assert.equal(existsSync(receiptPath), true);
    assert.deepEqual(readFileSync(statePath), stateBefore);
    const receiptBytes = readFileSync(receiptPath);
    const receiptDrift = JSON.parse(receiptBytes);
    receiptDrift.bindingSha256 = "c".repeat(64);
    writeFileSync(receiptPath, `${JSON.stringify(receiptDrift)}\n`, { mode: 0o600 });
    const driftedReceiptBinding = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(driftedReceiptBinding.status, "closed-bound");
    assert.equal(driftedReceiptBinding.privateReceiptStatus, "invalid");
    const driftedReceiptPlan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(driftedReceiptPlan.status, "ready");
    assert.equal(driftedReceiptPlan.recovery, "release-closed-feature");
    assert.equal(driftedReceiptPlan.privateReceiptRecoverySha256, driftedReceiptBinding.privateReceiptSha256);
    assert.equal(JSON.stringify(driftedReceiptPlan).includes(started.output.sessionId), false);
    assert.equal(JSON.stringify(driftedReceiptPlan).includes(started.output.descriptorSha256), false);
    writeFileSync(receiptPath, receiptBytes, { mode: 0o600 });
    const applied = invoke(["apply-recovery", "--repo", root, "--plan-sha256", plan.planSha256, "--activate"]).output;
    assert.equal(applied.status, "recovered");
    assert.equal(applied.mutated, true);
    assert.deepEqual(readFileSync(statePath), stateBefore);
    const binding = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(binding.status, "closed-unbound");
    assert.equal(binding.releasePlanSha256, plan.planSha256);
    assert.equal(existsSync(bindingPath), false);
    assert.equal(existsSync(receiptPath), true);
    assert.equal(invoke(["plan-recovery", "--repo", root]).output.status, "not-needed");
    writeFileSync(bindingPath, bindingBytes, { mode: 0o600, flag: "wx" });
    assert.throws(
      () => applySessionCleanupRecovery({
        rootDir: root,
        expectedPlanSha256: plan.planSha256,
        activate: true,
        deps: {
          afterPrivateReleaseBindingUnlink() { throw new Error("simulated crash after binding unlink"); },
        },
      }),
      (error) => error?.code === "SESSION-CLEANUP-PRIVATE-RELEASE-WRITE",
    );
    assert.equal(existsSync(bindingPath), false);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "closed-unbound");
    assert.deepEqual(readFileSync(statePath), stateBefore);
    const replay = invoke(["apply-recovery", "--repo", root, "--plan-sha256", plan.planSha256, "--activate"]).output;
    assert.equal(replay.mutated, false);

    writeFileSync(statePath, `${JSON.stringify(active, null, 2)}\n`);
    const next = invoke(["start", "--repo", root, "--session", "session-after-private-release"]);
    assert.equal(next.output.code, "WT-SESSION-STARTED");
    const archivedReceiptPath = join(
      root,
      ".git",
      "agent-pipeline",
      "onboarding",
      `session-cleanup-release-receipt.${plan.planSha256}.json`,
    );
    assert.equal(existsSync(receiptPath), false);
    assert.equal(existsSync(archivedReceiptPath), true);
    assert.deepEqual(readFileSync(archivedReceiptPath), receiptBytes);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "bound");

    const nextDescriptor = loadSessionDescriptor(root, next.output.sessionId, {
      expectedDescriptorSha256: next.output.descriptorSha256,
    });
    assert.equal(cleanupSession(root, nextDescriptor, { allowAbsent: true }).ok, true);
    retireSessionDescriptor(root, nextDescriptor);
    assert.equal(invoke(["release-binding", "--repo", root]).output.code, "WT-SESSION-BINDING-RELEASED");
    writeFileSync(statePath, stateBefore);
    const detachedReceiptDrift = JSON.parse(receiptBytes);
    detachedReceiptDrift.bindingSha256 = "d".repeat(64);
    writeFileSync(receiptPath, `${JSON.stringify(detachedReceiptDrift)}\n`, { mode: 0o600, flag: "wx" });
    const invalidDetached = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(invalidDetached.status, "closed-receipt-invalid");
    const quarantinePlan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(quarantinePlan.status, "ready");
    assert.equal(quarantinePlan.recovery, "quarantine-private-receipt");
    assert.equal(JSON.stringify(quarantinePlan).includes(started.output.sessionId), false);
    assert.equal(JSON.stringify(quarantinePlan).includes(started.output.descriptorSha256), false);
    const quarantined = invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", quarantinePlan.planSha256,
      "--activate",
    ]).output;
    assert.equal(quarantined.mutated, true);
    const quarantineReadback = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(quarantineReadback.status, "closed-unbound");
    assert.equal(quarantineReadback.privateReceiptStatus, "quarantined");
    assert.equal(quarantineReadback.releasePlanSha256, quarantinePlan.planSha256);
    assert.equal(invoke(["plan-recovery", "--repo", root]).output.status, "not-needed");
    const quarantineReplay = invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", quarantinePlan.planSha256,
      "--activate",
    ]).output;
    assert.equal(quarantineReplay.mutated, false);

    writeFileSync(bindingPath, bindingBytes, { mode: 0o600, flag: "wx" });
    const conflictingReceiptPlan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(conflictingReceiptPlan.status, "ready");
    assert.equal(
      conflictingReceiptPlan.privateReceiptRecoverySha256,
      quarantineReadback.privateReceiptSha256,
    );
    const conflictingReceiptApplied = invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", conflictingReceiptPlan.planSha256,
      "--activate",
    ]).output;
    assert.equal(conflictingReceiptApplied.mutated, true);
    const repairedReceipt = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(repairedReceipt.status, "closed-unbound");
    assert.equal(repairedReceipt.privateReceiptStatus, "valid");
    assert.equal(repairedReceipt.releasePlanSha256, conflictingReceiptPlan.planSha256);
    assert.equal(invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", conflictingReceiptPlan.planSha256,
      "--activate",
    ]).output.mutated, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// K80 (extends D73 E5b to the private closed release): the registry member of the retired session is released BEFORE the
// binding is deleted. A crash right after the unlink (the member already released, the binding gone) is recovered by
// rerunning apply-recovery, and the next bound start finds a healed registry.
test("private closed release: a crash after the member release and the binding unlink is replayed and a bound start succeeds", () => {
  const root = neutralFixture("private-release-crash-after-member");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-private-crash"]);
    const statePath = join(root, "project", "pipeline-state.json");
    const active = JSON.parse(readFileSync(statePath, "utf8"));
    mkdirSync(join(root, "specs"), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    const resultBytes = "private crash result\n";
    const evidenceBytes = "private crash evidence\n";
    writeFileSync(join(root, "specs", "private-crash-result.md"), resultBytes);
    writeFileSync(join(root, "evidence", "private-crash-close.md"), evidenceBytes);
    active.continuity.authority.result = {
      path: "specs/private-crash-result.md",
      sha256: createHash("sha256").update(resultBytes).digest("hex"),
    };
    active.continuity.queueHead = { ...active.continuity.queueHead, nextAction: "close", dispatch: null };
    writeFileSync(statePath, `${JSON.stringify(active, null, 2)}\n`);
    gitRun(root, ["config", "user.email", "fixture@example.invalid"]);
    gitRun(root, ["config", "user.name", "Fixture"]);
    gitRun(root, ["add", "project/pipeline-state.json", "specs/private-crash-result.md", "evidence/private-crash-close.md"]);
    gitRun(root, ["commit", "-q", "-m", "fixture: private crash close preimage"]);
    const descriptor = loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    });
    assert.equal(cleanupSession(root, descriptor, { allowAbsent: true }).ok, true);
    retireSessionDescriptor(root, descriptor);
    const closed = {
      schema: "pipeline.state.v0",
      planApproved: false,
      updatedAt: "2026-07-31T12:00:00.000Z",
      closedFeatures: [{
        id: active.activeFeature.id,
        planPath: active.activeFeature.planPath,
        phaseAtClose: active.activeFeature.phase,
        closedAt: "2026-07-31T12:00:00.000Z",
        closedBy: "close-coordinator",
        forCommit: gitRun(root, ["rev-parse", "HEAD"]),
        continuityClose: {
          schema: "pipeline.continuity-close.v0", featureId: active.activeFeature.id,
          expectedRevision: active.continuity.revision,
          result: structuredClone(active.continuity.authority.result),
          closeEvidence: {
            path: "evidence/private-crash-close.md",
            sha256: createHash("sha256").update(evidenceBytes).digest("hex"),
          },
        },
        coordinatorClose: {
          schema: "pipeline.close-coordinator-reference.v1",
          lifecycleId: "private-crash-release",
          stateSha256: "a".repeat(64), revision: 2, phase: "feature-close-prepared",
        },
      }],
    };
    writeFileSync(statePath, `${JSON.stringify(closed, null, 2)}\n`);
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.recovery, "release-closed-feature");
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
    const repository = inspectSignedDescriptorCustodyRepository(root);
    // The first start left its registry member armed and the binding present.
    assert.equal(existsSync(bindingPath), true);

    assert.throws(
      () => applySessionCleanupRecovery({
        rootDir: root,
        expectedPlanSha256: plan.planSha256,
        activate: true,
        deps: { afterPrivateReleaseBindingUnlink() { throw new Error("simulated crash after binding unlink"); } },
      }),
      (error) => error?.code === "SESSION-CLEANUP-PRIVATE-RELEASE-WRITE" && error.committed === true,
    );
    assert.equal(existsSync(bindingPath), false);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "closed-unbound");
    const replay = invoke(["apply-recovery", "--repo", root, "--plan-sha256", plan.planSha256, "--activate"]).output;
    assert.equal(replay.mutated, false);
    writeFileSync(statePath, `${JSON.stringify(active, null, 2)}\n`);
    const next = invoke(["start", "--repo", root, "--session", "session-after-private-crash"]);
    assert.equal(next.output.code, "WT-SESSION-STARTED");
    assert.deepEqual(inspectSessionAuthorityRegistryRead({ repository }), { status: "readable" });
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "bound");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("failed first-persist retires its newly created descriptor", () => {
  const root = fixture("rollback");
  try {
    assert.throws(() => invoke(
      ["start", "--repo", root, "--session", "session-binding-rollback"],
      {
        bindOnboardingSessionCleanupFn() {
          const error = new Error("injected CAS failure");
          error.code = "SESSION-CLEANUP-BIND-CAS";
          throw error;
        },
      },
    ), /injected CAS failure/u);
    assert.deepEqual(listActiveSessionDescriptors(root), []);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unbound private descriptor blocks creation of a second descriptor", () => {
  const root = fixture("orphan");
  try {
    assert.throws(() => invoke(
      ["start", "--repo", root, "--session", "session-binding-orphan"],
      {
        bindOnboardingSessionCleanupFn() {
          throw new Error("stop after descriptor creation");
        },
        retireSessionDescriptorFn() {
          throw new Error("simulate crash before rollback");
        },
      },
    ), (error) => error?.code === "WT-SESSION-BIND-ROLLBACK");
    assert.equal(listActiveSessionDescriptors(root).length, 1);
    assert.throws(
      () => invoke(["start", "--repo", root, "--session", "session-binding-second"]),
      (candidate) => candidate?.code === "WT-SESSION-UNBOUND-DESCRIPTOR",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unbound continuity state without descriptors needs no recovery", () => {
  const root = fixture("no-orphan-recovery");
  try {
    assert.deepEqual(invoke(["plan-recovery", "--repo", root]).output, {
      schema: "pipeline.session-cleanup-recovery-plan.v1",
      status: "not-needed",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("start is an exact no-op at writer-shaped closed and design transition boundaries", () => {
  const rows = [
    ["closed", {
      schema: "pipeline.state.v0",
      planApproved: false,
      updatedAt: "2026-07-29T08:00:00.000Z",
      closedFeatures: [{
        id: "previous-feature",
        planPath: "specs/previous/prd.md",
        phaseAtClose: "implementation",
        closedAt: "2026-07-29T08:00:00.000Z",
        closedBy: "PO",
        forCommit: null,
      }],
    }, "closed-unbound"],
    ["design", {
      schema: "pipeline.state.v0",
      activeFeature: {
        id: "next-feature",
        planPath: "specs/next/prd.md",
        phase: "design",
      },
      planApproved: false,
      updatedAt: "2026-07-29T08:01:00.000Z",
    }, "design-unbound"],
  ];
  for (const [name, state, bindingStatus] of rows) {
    const root = fixture(`not-required-${name}`);
    try {
      const statePath = join(root, ".claude", "pipeline-state.json");
      writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
      const before = readFileSync(statePath);
      const started = invoke([
        "start", "--repo", root, "--session", `session-not-required-${name}`,
      ]);
      assert.deepEqual(started, {
        code: 0,
        output: {
          ok: true,
          code: "WT-SESSION-NOT-REQUIRED",
          bindingStatus,
        },
      });
      assert.deepEqual(readFileSync(statePath), before);
      assert.deepEqual(listActiveSessionDescriptors(root), []);
      assert.deepEqual(invoke(["plan-recovery", "--repo", root]).output, {
        schema: "pipeline.session-cleanup-recovery-plan.v1",
        status: "not-needed",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("a closed transition remains fail-closed when an unbound descriptor survives", () => {
  const root = fixture("closed-transition-orphan");
  try {
    const closedAt = "2026-07-29T08:00:00.000Z";
    writeFileSync(join(root, ".claude", "pipeline-state.json"), `${JSON.stringify({
      schema: "pipeline.state.v0",
      planApproved: false,
      updatedAt: closedAt,
      closedFeatures: [{
        id: "closed-transition",
        planPath: "specs/closed/prd.md",
        phaseAtClose: "implementation",
        closedAt,
        closedBy: "PO",
        forCommit: null,
      }],
    }, null, 2)}\n`);
    startSessionDescriptor(root, { sessionId: "session-closed-transition-orphan" });
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "closed-unbound");
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(plan.status, "orphan-recovery-unavailable");
    assert.equal(plan.activeDescriptorCount, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("start does not replace a provable post-close binding", () => {
  const fixtureState = legacyClosedCleanupFixture("closed-start-refusal");
  try {
    assert.throws(
      () => invoke(["start", "--repo", fixtureState.root]),
      (error) => error?.code === "WT-SESSION-RECOVERY-REQUIRED",
    );
    assert.deepEqual(listActiveSessionDescriptors(fixtureState.root), []);
    assert.equal(
      readOnboardingSessionCleanupBinding({ rootDir: fixtureState.root }).status,
      "closed-bound",
    );
  } finally {
    rmSync(fixtureState.root, { recursive: true, force: true });
  }
});

test("a closed transition retires exact legacy orphans and preserves its closed authority", () => {
  const root = fixture("closed-transition-legacy-retirement");
  try {
    const closedAt = "2026-07-29T08:00:00.000Z";
    writeFileSync(join(root, ".claude", "pipeline-state.json"), `${JSON.stringify({
      schema: "pipeline.state.v0",
      planApproved: false,
      updatedAt: closedAt,
      closedFeatures: [{
        id: "closed-transition",
        planPath: "specs/closed/prd.md",
        phaseAtClose: "implementation",
        closedAt,
        closedBy: "PO",
        forCommit: null,
      }],
    }, null, 2)}\n`);
    const created = startSessionDescriptor(root, {
      sessionId: "session-closed-transition-legacy-orphan",
    });
    const legacy = rewriteAsLegacyDescriptor(root, created.sessionId);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "closed-unbound");

    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.recovery, "retire-orphans");
    assert.equal(plan.expectedBindingStatus, "closed-unbound");
    assert.deepEqual(plan.orphanDescriptors, [{
      sessionId: legacy.sessionId,
      descriptorSha256: legacy.descriptorSha256,
      ownerStatus: "unobserved",
    }]);

    const applied = invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", plan.planSha256,
      "--activate",
    ]).output;
    assert.equal(applied.status, "retired");
    assert.equal(applied.retiredDescriptorCount, 1);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "closed-unbound");
    assert.deepEqual(listActiveSessionDescriptors(root), []);
    assert.deepEqual(invoke(["plan-recovery", "--repo", root]).output, {
      schema: "pipeline.session-cleanup-recovery-plan.v1",
      status: "not-needed",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an explicitly confirmed recovery retires only externally archived disposable worktrees", () => {
  const root = fixture("closed-transition-external-archive");
  try {
    gitRun(root, ["add", ".claude"]);
    gitRun(root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "fixture: external archive recovery"]);
    const closedAt = "2026-07-30T08:00:00.000Z";
    writeFileSync(join(root, ".claude", "pipeline-state.json"), `${JSON.stringify({
      schema: "pipeline.state.v0",
      planApproved: false,
      updatedAt: closedAt,
      closedFeatures: [{
        id: "closed-transition",
        planPath: "specs/closed/prd.md",
        phaseAtClose: "implementation",
        closedAt,
        closedBy: "PO",
        forCommit: null,
      }],
    }, null, 2)}\n`);
    const descriptor = startSessionDescriptor(root, {
      sessionId: "session-closed-transition-external-archive",
    });
    const record = createDetachedWorktree(root, "archive", gitRun(root, ["rev-parse", "HEAD"]), descriptor);
    gitRun(root, ["worktree", "remove", record.physicalPath]);
    const legacy = rewriteAsLegacyDescriptor(root, descriptor.sessionId);

    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.recovery, "retire-externally-archived-orphans");
    assert.deepEqual(plan.externalRetirements[0].resources, [{
      resourceId: `detached-archive-${gitRun(root, ["rev-parse", "HEAD"]).slice(0, 12)}`,
      type: "disposable-worktree",
      classification: "disposable-control",
    }]);
    const applied = invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", plan.planSha256,
      "--activate",
    ]).output;
    assert.equal(applied.status, "retired");
    assert.equal(applied.externallyArchivedDescriptorCount, 1);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "closed-unbound");
    assert.deepEqual(listActiveSessionDescriptors(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a mixed recovery binds external archival proof to only its matching descriptor", () => {
  const root = fixture("closed-transition-mixed-archive");
  try {
    gitRun(root, ["add", ".claude"]);
    gitRun(root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "fixture: mixed archive recovery"]);
    const closedAt = "2026-07-30T08:00:00.000Z";
    writeFileSync(join(root, ".claude", "pipeline-state.json"), `${JSON.stringify({
      schema: "pipeline.state.v0",
      planApproved: false,
      updatedAt: closedAt,
      closedFeatures: [{
        id: "closed-transition",
        planPath: "specs/closed/prd.md",
        phaseAtClose: "implementation",
        closedAt,
        closedBy: "PO",
        forCommit: null,
      }],
    }, null, 2)}\n`);
    const archived = startSessionDescriptor(root, {
      sessionId: "session-closed-transition-mixed-archive",
    });
    const record = createDetachedWorktree(root, "archive", gitRun(root, ["rev-parse", "HEAD"]), archived);
    gitRun(root, ["worktree", "remove", record.physicalPath]);
    const archivedLegacy = rewriteAsLegacyDescriptor(root, archived.sessionId);
    const capability = rewriteAsLegacyDescriptor(root, startSessionDescriptor(root, {
      sessionId: "capability-closed-transition-mixed-archive",
    }).sessionId);

    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.recovery, "retire-mixed-orphans");
    assert.deepEqual(plan.externalRetirements.map((entry) => entry.sessionId), [archivedLegacy.sessionId]);
    assert.deepEqual(plan.orphanDescriptors.map((entry) => entry.sessionId).sort(), [
      archivedLegacy.sessionId,
      capability.sessionId,
    ].sort());
    const applied = invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", plan.planSha256,
      "--activate",
    ]).output;
    assert.equal(applied.status, "retired");
    assert.equal(applied.retiredDescriptorCount, 2);
    assert.equal(applied.externallyArchivedDescriptorCount, 1);
    assert.deepEqual(listActiveSessionDescriptors(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("status lists sanitized descriptor owner observations in sorted order", () => {
  const root = fixture("owner-status");
  try {
    const second = startSessionDescriptor(root, { sessionId: "session-owner-status-z" });
    const first = startSessionDescriptor(root, { sessionId: "session-owner-status-a" });
    const status = invoke(["status", "--repo", root]).output;
    assert.deepEqual(status.schema, "pipeline.session-cleanup-status.v1");
    assert.equal(status.status, "observed");
    assert.deepEqual(status.descriptors.map(({ sessionId }) => sessionId), [first.sessionId, second.sessionId]);
    assert.deepEqual(status.descriptors.map(({ descriptorSha256 }) => descriptorSha256), [
      first.descriptorSha256,
      second.descriptorSha256,
    ]);
    assert.equal(status.descriptors.every(({ status: ownerStatus }) => new Set([
      "live", "not-live", "reused", "unavailable", "unobserved",
    ]).has(ownerStatus)), true);
    const serialized = JSON.stringify(status);
    assert.equal(serialized.includes(first.ownerNonce), false);
    assert.equal(serialized.includes(second.ownerNonce), false);
    assert.equal(serialized.includes("processStartId"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a single unbound descriptor requires an activated digest-bound rebind", () => {
  const root = neutralFixture("orphan-rebind");
  const statePath = join(root, "project", "pipeline-state.json");
  try {
    const orphan = startDescriptorWithBoundRequester(root, { sessionId: "session-binding-orphan-rebind" });
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.recovery, "bind-orphan");
    assert.equal(plan.closure, "active");
    assert.equal(plan.activeDescriptorCount, 1);
    assert.deepEqual(plan.sessionCleanup, {
      sessionId: orphan.sessionId,
      descriptorSha256: orphan.descriptorSha256,
    });
    // NVA-W4-2C, 2026-08-18 PO decision: bind-orphan is one of the six
    // recovery kinds readyRecoveryPlan() now auto-executes without a human
    // confirmation step (paired with a .bak snapshot safety net).
    assert.equal(plan.applyAction.requiresConfirmation, false);
    assert.deepEqual(plan.applyAction.expected.statuses, ["rebound"]);
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", root,
        "--plan-sha256", plan.planSha256,
      ]),
      (error) => error?.code === "WT-SESSION-RECOVERY-ACTIVATION",
    );
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", root,
        "--plan-sha256", "f".repeat(64),
        "--activate",
      ]),
      (error) => error?.code === "WT-SESSION-RECOVERY-PLAN",
    );
    const applied = invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", plan.planSha256,
      "--activate",
    ]).output;
    assert.equal(applied.status, "rebound");
    const portable = JSON.parse(readFileSync(statePath, "utf8"));
    assert.equal(portable.continuity.runtime.sessionCleanup, null);
    assert.equal(JSON.stringify(portable).includes(orphan.sessionId), false);
    assert.equal(JSON.stringify(portable).includes(orphan.descriptorSha256), false);
    assert.deepEqual(readOnboardingSessionCleanupBinding({ rootDir: root }).sessionCleanup, plan.sessionCleanup);
    assert.deepEqual(listActiveSessionDescriptors(root), [plan.sessionCleanup]);
    assert.equal(invoke(["start", "--repo", root]).output.code, "WT-SESSION-REUSED");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("multiple empty legacy orphans require one exact activated Human retirement", () => {
  const root = fixture("legacy-orphan-retirement");
  try {
    const first = startSessionDescriptor(root, {
      sessionId: "session-binding-legacy-orphan-a",
    });
    const second = startSessionDescriptor(root, {
      sessionId: "session-binding-legacy-orphan-b",
    });
    const legacyFirst = rewriteAsLegacyDescriptor(root, first.sessionId);
    const legacySecond = rewriteAsLegacyDescriptor(root, second.sessionId);
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.recovery, "retire-orphans");
    assert.equal(plan.closure, "unbound-orphans");
    assert.equal(plan.activeDescriptorCount, 2);
    assert.equal(plan.sessionCleanup, null);
    assert.deepEqual(plan.orphanDescriptors, [
      {
        sessionId: legacyFirst.sessionId,
        descriptorSha256: legacyFirst.descriptorSha256,
        ownerStatus: "unobserved",
      },
      {
        sessionId: legacySecond.sessionId,
        descriptorSha256: legacySecond.descriptorSha256,
        ownerStatus: "unobserved",
      },
    ]);
    // NVA-W4-2C, 2026-08-18 PO decision: retire-orphans is one of the six
    // recovery kinds readyRecoveryPlan() now auto-executes without a human
    // confirmation step (paired with a .bak snapshot safety net).
    assert.equal(plan.applyAction.requiresConfirmation, false);
    assert.deepEqual(plan.applyAction.expected.statuses, ["retired"]);
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", root,
        "--plan-sha256", plan.planSha256,
      ]),
      (error) => error?.code === "WT-SESSION-RECOVERY-ACTIVATION",
    );
    const applied = invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", plan.planSha256,
      "--activate",
    ]).output;
    assert.equal(applied.status, "retired");
    assert.equal(applied.retiredDescriptorCount, 2);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");
    assert.deepEqual(listActiveSessionDescriptors(root), []);
    assert.equal(invoke([
      "start", "--repo", root, "--session", "session-binding-after-retirement",
    ]).output.code, "WT-SESSION-STARTED");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("multiple legacy orphans remain blocked when any cleanup manifest is active", () => {
  const root = fixture("legacy-orphan-active-manifest");
  try {
    const first = startSessionDescriptor(root, {
      sessionId: "session-binding-legacy-active-a",
    });
    const second = startSessionDescriptor(root, {
      sessionId: "session-binding-legacy-active-b",
    });
    registerTemporaryIntent(root, {
      sessionId: first.sessionId,
      ownerNonce: first.ownerNonce,
      resourceId: "legacy-active-resource",
      type: "scratch-file",
      path: join(root, "legacy-active-resource"),
      contentClass: "scratch",
      soleCopy: false,
      cleanupPolicy: "unlink-file",
    });
    rewriteAsLegacyDescriptor(root, first.sessionId);
    rewriteAsLegacyDescriptor(root, second.sessionId);
    assert.deepEqual(invoke(["plan-recovery", "--repo", root]).output, {
      schema: "pipeline.session-cleanup-recovery-plan.v1",
      status: "orphan-recovery-unavailable",
      activeDescriptorCount: 2,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("unbound recovery preserves the observed current-process owner archive policy", () => {
  const root = fixture("orphan-live-owner-control");
  try {
    const first = startSessionDescriptor(root, { sessionId: "session-binding-current-first" });
    const second = startSessionDescriptor(root, { sessionId: "session-binding-current-second" });
    const owners = [first, second].map((descriptor) => inspectSessionOwnerRuntime(root, descriptor.sessionId));
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    const observable = owners.filter((owner) => owner.status === "live");
    // Linux observes this running process as live. Hosts without exact owner
    // observation may report unavailable; that is not evidence of owner death.
    if (observable.length === owners.length) {
      assert.deepEqual(plan, {
        schema: "pipeline.session-cleanup-recovery-plan.v1",
        status: "orphan-recovery-unavailable",
        activeDescriptorCount: 2,
      });
      assert.equal(plan.archiveOrphan, undefined);
    } else {
      assert.deepEqual(owners.map((owner) => owner.status), ["unavailable", "unavailable"]);
      assert.deepEqual(plan.archiveOrphan.candidates.map((candidate) => candidate.ownerStatus), ["unavailable", "unavailable"]);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("unbound recovery refuses multiple or replaced active descriptors", () => {
  const root = fixture("orphan-rebind-refusal");
  try {
    // Use the OS-observed PID of our own exited child, never a guessed dead
    // PID. Creating the descriptor after exit cannot capture its start identity,
    // so the actual stored ownerRuntime is null and observation is unavailable.
    const owner = spawnSync(process.execPath, ["-e", "process.exit(0)"], {
      cwd: root, encoding: "utf8", shell: false, timeout: 5_000,
    });
    assert.equal(owner.status, 0, owner.stderr);
    assert.equal(owner.error, undefined);
    assert.ok(Number.isSafeInteger(owner.pid) && owner.pid > 0);
    assert.throws(() => process.kill(owner.pid, 0), (error) => error?.code === "ESRCH");
    const first = startSessionDescriptor(root, { sessionId: "session-binding-orphan-first", ownerPid: owner.pid });
    const second = startSessionDescriptor(root, { sessionId: "session-binding-orphan-second", ownerPid: owner.pid });
    for (const descriptor of [first, second]) {
      assert.equal(loadSessionDescriptor(root, descriptor.sessionId).ownerRuntime, null);
      assert.equal(inspectSessionOwnerRuntime(root, descriptor.sessionId).status, "unavailable");
    }
    const multiple = invoke(["plan-recovery", "--repo", root]).output;
    // RF2A + PO decision 2026-10-04: with no cleanup manifest active anywhere in
    // the repository, every zero-authority orphan is additionally offered the
    // signature-free archive (this assertion used to pin the bare dead end for
    // a multi-orphan set). The dead-end plan itself is unchanged.
    const { archiveOrphan, ...deadEnd } = multiple;
    assert.deepEqual(deadEnd, {
      schema: "pipeline.session-cleanup-recovery-plan.v1",
      status: "orphan-recovery-unavailable",
      activeDescriptorCount: 2,
    });
    assert.deepEqual(
      archiveOrphan.candidates.map((candidate) => candidate.sessionId),
      ["session-binding-orphan-first", "session-binding-orphan-second"],
    );

    unlinkSync(loadSessionDescriptor(root, "session-binding-orphan-second").path);
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    unlinkSync(first.path);
    const replacement = startSessionDescriptor(root, { sessionId: first.sessionId });
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", root,
        "--plan-sha256", plan.planSha256,
        "--activate",
      ]),
      (error) => error?.code === "WT-SESSION-RECOVERY-PLAN",
    );
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");
    assert.deepEqual(listActiveSessionDescriptors(root), [{
      sessionId: replacement.sessionId,
      descriptorSha256: replacement.descriptorSha256,
    }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("unknown descriptor loss requires an exact activated PO recovery plan", () => {
  const root = fixture("recovery");
  try {
    const first = invoke(["start", "--repo", root, "--session", "session-binding-recovery"]);
    const loaded = loadSessionDescriptor(root, first.output.sessionId, {
      expectedDescriptorSha256: first.output.descriptorSha256,
    });
    unlinkSync(loaded.path);
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.closure, "unknown");
    assert.equal(plan.activeDescriptorCount, 0);
    // NVA-W4-2C, 2026-08-18 PO decision: this typed plan (readyRecoveryPlan())
    // is also one of the six recovery kinds now auto-executed without a
    // human confirmation step (paired with a .bak snapshot safety net).
    assert.equal(plan.applyAction.requiresConfirmation, false);
    assert.equal(plan.applyAction.argv.at(-1), "--activate");
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", root,
        "--plan-sha256", plan.planSha256,
      ]),
      (error) => error?.code === "WT-SESSION-RECOVERY-ACTIVATION",
    );
    assert.throws(
      () => invoke([
        "apply-recovery", "--repo", root,
        "--plan-sha256", "f".repeat(64),
        "--activate",
      ]),
      (error) => error?.code === "WT-SESSION-RECOVERY-PLAN",
    );
    const applied = invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", plan.planSha256,
      "--activate",
    ]).output;
    assert.equal(applied.status, "recovered");
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("lost binding plus an exact retirable orphan set converges in one confirmed composite recovery", () => {
  const root = fixture("lost-binding-with-orphans");
  try {
    const bound = writeHistoricLegacyBinding({ root, sessionId: "session-binding-lost" });
    const lost = loadSessionDescriptor(root, bound.output.sessionId, {
      expectedDescriptorSha256: bound.output.descriptorSha256,
    });
    unlinkSync(lost.path);
    const first = rewriteAsLegacyDescriptor(
      root,
      startSessionDescriptor(root, { sessionId: "session-orphan-a" }).sessionId,
    );
    const second = rewriteAsLegacyDescriptor(
      root,
      startSessionDescriptor(root, { sessionId: "session-orphan-b" }).sessionId,
    );
    const before = readOnboardingSessionCleanupBinding({ rootDir: root });
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(plan.status, "ready");
    assert.equal(plan.recovery, "retire-orphans-release-lost-binding");
    assert.equal(plan.expectedBindingStatus, "bound");
    assert.match(plan.expectedPostStateSha256, /^[a-f0-9]{64}$/u);
    assert.deepEqual(plan.sessionCleanup, before.sessionCleanup);
    assert.equal(plan.writerIdentity.path.endsWith("/scripts/session-cleanup.mjs"), true);
    assert.match(plan.writerIdentity.sha256, /^[a-f0-9]{64}$/u);
    assert.equal(plan.writerIdentity.plugin.name, "pipeline-core");
    assert.match(plan.writerIdentity.plugin.manifestSha256, /^[a-f0-9]{64}$/u);
    assert.deepEqual(plan.orphanDescriptors, [
      { sessionId: first.sessionId, descriptorSha256: first.descriptorSha256, ownerStatus: "unobserved" },
      { sessionId: second.sessionId, descriptorSha256: second.descriptorSha256, ownerStatus: "unobserved" },
    ]);
    const applied = invoke([
      "apply-recovery", "--repo", root,
      "--plan-sha256", plan.planSha256,
      "--activate",
    ]).output;
    assert.equal(applied.status, "recovered");
    assert.equal(applied.retiredDescriptorCount, 2);
    assert.equal(applied.revision, before.revision + 1);
    assert.deepEqual(listActiveSessionDescriptors(root), []);
    const after = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(after.status, "unbound");
    assert.equal(after.sessionCleanup, null);
    assert.equal(after.revision, before.revision + 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("composite recovery remains fail-closed when one orphan cannot be retired", () => {
  const root = fixture("lost-binding-unsafe-orphan");
  try {
    const bound = invoke(["start", "--repo", root, "--session", "session-binding-lost-unsafe"]);
    unlinkSync(loadSessionDescriptor(root, bound.output.sessionId, {
      expectedDescriptorSha256: bound.output.descriptorSha256,
    }).path);
    const unsafe = startSessionDescriptor(root, { sessionId: "session-orphan-unsafe" });
    registerTemporaryIntent(root, {
      sessionId: unsafe.sessionId,
      ownerNonce: unsafe.ownerNonce,
      resourceId: "still-active",
      type: "scratch-file",
      path: join(root, "still-active"),
      contentClass: "scratch",
      soleCopy: false,
      cleanupPolicy: "unlink-file",
    });
    assert.deepEqual(invoke(["plan-recovery", "--repo", root]).output, {
      schema: "pipeline.session-cleanup-recovery-plan.v1",
      status: "orphan-recovery-unavailable",
      activeDescriptorCount: 1,
    });
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "bound");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("composite recovery resumes exactly after a crash between descriptor retirement and journal advance", () => {
  const root = fixture("composite-retirement-crash");
  try {
    const bound = invoke(["start", "--repo", root, "--session", "session-binding-crash-retire"]);
    unlinkSync(loadSessionDescriptor(root, bound.output.sessionId, {
      expectedDescriptorSha256: bound.output.descriptorSha256,
    }).path);
    rewriteAsLegacyDescriptor(
      root,
      startSessionDescriptor(root, { sessionId: "session-crash-orphan-a" }).sessionId,
    );
    rewriteAsLegacyDescriptor(
      root,
      startSessionDescriptor(root, { sessionId: "session-crash-orphan-b" }).sessionId,
    );
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    let crashed = false;
    assert.throws(() => applySessionCleanupRecovery({
      rootDir: root,
      expectedPlanSha256: plan.planSha256,
      activate: true,
      deps: {
        compositeCrashFn(phase) {
          if (!crashed && phase === "after-retire-before-journal") {
            crashed = true;
            throw new Error("simulated crash after retirement");
          }
        },
      },
    }), /simulated crash after retirement/u);
    assert.equal(listActiveSessionDescriptors(root).length, 1);
    const resumed = applySessionCleanupRecovery({
      rootDir: root,
      expectedPlanSha256: plan.planSha256,
      activate: true,
    });
    assert.equal(resumed.status, "recovered");
    assert.equal(resumed.retiredDescriptorCount, 2);
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");
    const replay = applySessionCleanupRecovery({
      rootDir: root,
      expectedPlanSha256: plan.planSha256,
      activate: true,
    });
    assert.equal(replay.status, "recovered");
    assert.equal(replay.mutated, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("composite recovery recognizes an exact post-release crash without replaying State mutation", () => {
  const root = fixture("composite-release-crash");
  try {
    const bound = writeHistoricLegacyBinding({ root, sessionId: "session-binding-crash-release" });
    unlinkSync(loadSessionDescriptor(root, bound.output.sessionId, {
      expectedDescriptorSha256: bound.output.descriptorSha256,
    }).path);
    rewriteAsLegacyDescriptor(
      root,
      startSessionDescriptor(root, { sessionId: "session-release-orphan" }).sessionId,
    );
    const before = readOnboardingSessionCleanupBinding({ rootDir: root });
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.throws(() => applySessionCleanupRecovery({
      rootDir: root,
      expectedPlanSha256: plan.planSha256,
      activate: true,
      deps: {
        compositeCrashFn(phase) {
          if (phase === "after-release-before-journal") {
            throw new Error("simulated crash after State release");
          }
        },
      },
    }), /simulated crash after State release/u);
    const postCrash = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(postCrash.status, "unbound");
    assert.equal(postCrash.revision, before.revision + 1);
    const resumed = applySessionCleanupRecovery({
      rootDir: root,
      expectedPlanSha256: plan.planSha256,
      activate: true,
    });
    assert.equal(resumed.status, "recovered");
    assert.equal(resumed.revision, before.revision + 1);
    assert.deepEqual(listActiveSessionDescriptors(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("composite recovery rejects arbitrary same-shape State bytes after a post-release crash", () => {
  const root = fixture("composite-release-postimage-drift");
  try {
    const bound = writeHistoricLegacyBinding({ root, sessionId: "session-binding-postimage-drift" });
    unlinkSync(loadSessionDescriptor(root, bound.output.sessionId, {
      expectedDescriptorSha256: bound.output.descriptorSha256,
    }).path);
    rewriteAsLegacyDescriptor(
      root,
      startSessionDescriptor(root, { sessionId: "session-postimage-drift-orphan" }).sessionId,
    );
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    assert.throws(() => applySessionCleanupRecovery({
      rootDir: root,
      expectedPlanSha256: plan.planSha256,
      activate: true,
      deps: {
        compositeCrashFn(phase) {
          if (phase === "after-release-before-journal") {
            throw new Error("simulated crash after State release");
          }
        },
      },
    }), /simulated crash after State release/u);
    const statePath = join(root, ".claude", "pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.updatedAt = "2026-07-29T11:00:00.000Z";
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
    assert.throws(
      () => applySessionCleanupRecovery({
        rootDir: root,
        expectedPlanSha256: plan.planSha256,
        activate: true,
      }),
      (error) => error instanceof SessionCleanupRecoveryError
        && error.code === "WT-SESSION-RECOVERY-READBACK",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a dead process composite lock is reclaimed and the journal resumes", () => {
  const root = fixture("composite-dead-lock");
  try {
    const bound = invoke(["start", "--repo", root, "--session", "session-binding-dead-lock"]);
    unlinkSync(loadSessionDescriptor(root, bound.output.sessionId, {
      expectedDescriptorSha256: bound.output.descriptorSha256,
    }).path);
    rewriteAsLegacyDescriptor(
      root,
      startSessionDescriptor(root, { sessionId: "session-dead-lock-orphan" }).sessionId,
    );
    const plan = invoke(["plan-recovery", "--repo", root]).output;
    const paths = sessionCleanupRecoveryInternals.recoveryJournalPaths(
      root,
      plan.planSha256,
      {},
    );
    const child = spawnSync(process.execPath, [
      "-e",
      [
        "const fs=require('node:fs');",
        `fs.writeFileSync(${JSON.stringify(paths.lock)},`,
        `JSON.stringify({schema:"pipeline.session-cleanup-composite-recovery-lock.v1",planSha256:${JSON.stringify(plan.planSha256)},pid:process.pid,processIdentity:null,nonce:"${"a".repeat(32)}"})+"\\n",`,
        "{mode:0o600,flag:'wx'});",
      ].join(""),
    ], { encoding: "utf8", shell: false });
    assert.equal(child.status, 0, child.stderr);
    const applied = applySessionCleanupRecovery({
      rootDir: root,
      expectedPlanSha256: plan.planSha256,
      activate: true,
    });
    assert.equal(applied.status, "recovered");
    assert.equal(readOnboardingSessionCleanupBinding({ rootDir: root }).status, "unbound");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("composite recovery rejects State and orphan-set drift before any planned retirement", () => {
  for (const drift of ["state", "orphan-set"]) {
    const root = fixture(`composite-${drift}-drift`);
    try {
      const bound = writeHistoricLegacyBinding({ root, sessionId: `session-binding-${drift}` });
      unlinkSync(loadSessionDescriptor(root, bound.output.sessionId, {
        expectedDescriptorSha256: bound.output.descriptorSha256,
      }).path);
      rewriteAsLegacyDescriptor(
        root,
        startSessionDescriptor(root, { sessionId: `session-${drift}-orphan-a` }).sessionId,
      );
      const plan = invoke(["plan-recovery", "--repo", root]).output;
      if (drift === "state") {
        const statePath = join(root, ".claude", "pipeline-state.json");
        const state = JSON.parse(readFileSync(statePath, "utf8"));
        state.updatedAt = "2026-07-29T09:00:00.000Z";
        writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
      } else {
        rewriteAsLegacyDescriptor(
          root,
          startSessionDescriptor(root, { sessionId: "session-orphan-set-added" }).sessionId,
        );
      }
      const beforeDescriptors = listActiveSessionDescriptors(root);
      assert.throws(
        () => applySessionCleanupRecovery({
          rootDir: root,
          expectedPlanSha256: plan.planSha256,
          activate: true,
        }),
        (error) => /plan digest does not match|preimage changed/u.test(error.message),
      );
      assert.deepEqual(listActiveSessionDescriptors(root), beforeDescriptors);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("composite recovery private journal uses native-Windows DACL assurance fail-closed", () => {
  const root = mkdtempSync(join(tmpdir(), "session-cleanup-windows-assurance-"));
  try {
    const existing = join(root, "existing");
    mkdirSync(existing, { mode: 0o700 });
    assert.equal(sessionCleanupRecoveryInternals.securePrivateDirectory(existing, {
      platform: "win32",
      assessWindowsPrivatePathFn() { return { status: "secure" }; },
    }), undefined);
    assert.throws(
      () => sessionCleanupRecoveryInternals.securePrivateDirectory(existing, {
        platform: "win32",
        assessWindowsPrivatePathFn() { return { status: "insecure" }; },
      }),
      (error) => error instanceof SessionCleanupRecoveryError
        && error.code === "WT-SESSION-RECOVERY-JOURNAL",
    );
    const created = join(root, "created");
    sessionCleanupRecoveryInternals.securePrivateDirectory(created, {
      platform: "win32",
      hardenWindowsPrivateDirectoryFn() { return { status: "secure" }; },
    });
    const privateFile = join(root, "journal.json");
    writeFileSync(privateFile, "{}\n", { mode: 0o600 });
    assert.throws(
      () => sessionCleanupRecoveryInternals.safePrivateFile(privateFile, {
        platform: "win32",
        assessWindowsPrivatePathFn() { return { status: "unknown" }; },
      }),
      (error) => error instanceof SessionCleanupRecoveryError
        && error.code === "WT-SESSION-RECOVERY-JOURNAL",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("bindScratchDescriptor creates one collision-safe scratch directory and is idempotent on reuse", () => {
  const root = fixture("scratch-bind");
  try {
    const first = bindScratchDescriptor({ rootDir: root, sessionId: "scratch-session-a" });
    assert.equal(first.status, "bound");
    assert.match(first.scratchRelativePath, /^scratch\/scratch-session-a-[0-9a-f]{8}$/u);
    assert.equal(existsSync(join(root, first.scratchRelativePath)), true);
    assert.equal(existsSync(first.descriptorPath), true);

    const again = bindScratchDescriptor({ rootDir: root, sessionId: "scratch-session-a" });
    assert.equal(again.status, "reused");
    assert.equal(again.scratchRelativePath, first.scratchRelativePath);

    const other = bindScratchDescriptor({ rootDir: root, sessionId: "scratch-session-b" });
    assert.notEqual(other.scratchRelativePath, first.scratchRelativePath);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("bindScratchDescriptor draws a fresh suffix on an atomic mkdir collision instead of adopting the existing directory", () => {
  const root = fixture("scratch-bind-collision");
  try {
    let calls = 0;
    const bound = bindScratchDescriptor({
      rootDir: root,
      sessionId: "scratch-collide",
      deps: {
        randomHexFn() {
          calls += 1;
          return calls === 1 ? "aaaaaaaa" : "bbbbbbbb";
        },
      },
    });
    // Force the exact same first suffix to already exist as a foreign directory
    // (not created by this call) before a second, independent bind attempts it.
    const root2 = fixture("scratch-bind-collision-2");
    try {
      mkdirSync(join(root2, "scratch"), { recursive: true });
      mkdirSync(join(root2, "scratch", "scratch-collide-aaaaaaaa"));
      let secondCalls = 0;
      const second = bindScratchDescriptor({
        rootDir: root2,
        sessionId: "scratch-collide",
        deps: {
          randomHexFn() {
            secondCalls += 1;
            return secondCalls === 1 ? "aaaaaaaa" : "cccccccc";
          },
        },
      });
      assert.equal(second.status, "bound");
      assert.equal(second.scratchRelativePath, "scratch/scratch-collide-cccccccc");
      assert.equal(secondCalls, 2);
    } finally {
      rmSync(root2, { recursive: true, force: true });
    }
    assert.equal(bound.scratchRelativePath, "scratch/scratch-collide-aaaaaaaa");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("releaseScratchDescriptor deletes only the exact claimed directory, never a sibling", () => {
  const root = fixture("scratch-release");
  try {
    const mine = bindScratchDescriptor({ rootDir: root, sessionId: "scratch-owner" });
    const sibling = join(root, "scratch", "untracked-sibling");
    mkdirSync(sibling, { recursive: true });
    writeFileSync(join(sibling, "note.txt"), "not mine\n");

    const released = releaseScratchDescriptor({ rootDir: root, sessionId: "scratch-owner" });
    assert.equal(released.status, "released");
    assert.equal(existsSync(join(root, mine.scratchRelativePath)), false);
    assert.equal(existsSync(mine.descriptorPath), false);
    assert.equal(existsSync(sibling), true);

    const again = releaseScratchDescriptor({ rootDir: root, sessionId: "scratch-owner" });
    assert.equal(again.status, "not-bound");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("orphan scratch retirement reclaims only a verified-dead session and leaves a live one untouched", () => {
  const root = fixture("scratch-orphan");
  try {
    const LIVE_PID = 424242;
    const DEAD_PID = 434343;
    const live = bindScratchDescriptor({
      rootDir: root,
      sessionId: "scratch-live",
      deps: { pidFn() { return LIVE_PID; } },
    });
    const crashed = bindScratchDescriptor({
      rootDir: root,
      sessionId: "scratch-crashed",
      deps: { pidFn() { return DEAD_PID; } },
    });
    const isProcessAliveFn = (pid) => pid === LIVE_PID;

    const plan = planOrphanScratchRetirement({ rootDir: root, deps: { isProcessAliveFn } });
    const bySession = Object.fromEntries(plan.map((entry) => [entry.sessionId, entry.status]));
    assert.equal(bySession["scratch-live"], "active");
    assert.equal(bySession["scratch-crashed"], "orphan");

    const retired = retireOrphanScratchDescriptors({ rootDir: root, deps: { isProcessAliveFn } });
    assert.equal(retired.retiredCount, 1);
    assert.equal(existsSync(join(root, crashed.scratchRelativePath)), false);
    assert.equal(existsSync(crashed.descriptorPath), false);
    assert.equal(existsSync(join(root, live.scratchRelativePath)), true);
    assert.equal(existsSync(live.descriptorPath), true);

    const rerun = retireOrphanScratchDescriptors({ rootDir: root, deps: { isProcessAliveFn } });
    assert.equal(rerun.retiredCount, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("orphan scratch retirement detects PID reuse via processIdentity and never adopts a live process's new identity", () => {
  const root = fixture("scratch-pid-reuse");
  try {
    const bound = bindScratchDescriptor({
      rootDir: root,
      sessionId: "scratch-reused",
      deps: { processIdentityFn() { return "11111111-1111-1111-1111-111111111111:100"; } },
    });
    const plan = planOrphanScratchRetirement({
      rootDir: root,
      deps: {
        // Same PID is alive again, but under a DIFFERENT boot/start identity --
        // the original owning process is gone even though the PID now resolves.
        processIdentityFn() { return "22222222-2222-2222-2222-222222222222:200"; },
        isProcessAliveFn() { return true; },
      },
    });
    assert.equal(plan.find((entry) => entry.sessionId === "scratch-reused").status, "orphan");
    const retired = retireOrphanScratchDescriptors({
      rootDir: root,
      deps: {
        processIdentityFn() { return "22222222-2222-2222-2222-222222222222:200"; },
        isProcessAliveFn() { return true; },
      },
    });
    assert.equal(retired.retiredCount, 1);
    assert.equal(existsSync(join(root, bound.scratchRelativePath)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("release-orphan-binding cleanly releases private binding for a discarded feature", () => {
  const root = neutralFixture("release-orphan-binding-cli");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-orphan-cli"]);
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
    assert.equal(existsSync(bindingPath), true);
    const statePath = join(root, "project", "pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    const discardedFeatureId = state.activeFeature.id;
    const discardedAt = new Date().toISOString();
    state.discardedFeatures = [{
      id: discardedFeatureId,
      planPath: state.activeFeature.planPath,
      phaseAtDiscard: "design",
      discardedAt,
      discardedBy: "PO",
      reason: "discarded for test",
      forCommit: null,
    }];
    delete state.activeFeature;
    delete state.continuity;
    state.planApproved = false;
    state.updatedAt = discardedAt;
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

    // Retire descriptor
    unlinkSync(loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    }).path);

    const released = invoke([
      "release-orphan-binding",
      "--repo", root,
      "--by", "PO",
      "--reason", "releasing orphan for discarded feature",
    ]);
    assert.equal(released.code, 0);
    assert.equal(released.output.code, "WT-SESSION-ORPHAN-BINDING-RELEASED");
    assert.equal(released.output.status, "released");
    assert.equal(existsSync(bindingPath), false);

    const after = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(after.status, "released");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("HA deadlock regression: discard-feature -> leftover binding -> set-feature -> release-orphan-binding returns to ready", () => {
  const root = neutralFixture("ha-orphan-deadlock-recovery");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-ha-deadlock"]);
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
    assert.equal(existsSync(bindingPath), true);
    const statePath = join(root, "project", "pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    const oldFeatureId = state.activeFeature.id;
    const discardedAt = new Date().toISOString();
    
    // Simulate discard-feature with leftover binding
    state.discardedFeatures = [{
      id: oldFeatureId,
      planPath: state.activeFeature.planPath,
      phaseAtDiscard: "design",
      discardedAt,
      discardedBy: "PO",
      reason: "superseded",
      forCommit: null,
    }];
    delete state.activeFeature;
    delete state.continuity;
    state.planApproved = false;
    state.updatedAt = discardedAt;
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

    // Remove descriptor so no active descriptor blocks release
    unlinkSync(loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    }).path);

    // Now set new design feature (activeFeature present, continuity undefined)
    const newFeatureId = "feature-ha-repaired";
    mkdirSync(join(root, "specs", "ha"), { recursive: true });
    writeFileSync(join(root, "specs", "ha", "prd.md"), "# HA Spec\n");
    state.activeFeature = {
      id: newFeatureId,
      planPath: "specs/ha/prd.md",
      phase: "design",
    };
    state.updatedAt = new Date().toISOString();
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

    // observeSessionCleanupState / readOnboardingSessionCleanupBinding must NOT throw SESSION-CLEANUP-PRIVATE-CAS!
    const observedBinding = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(observedBinding.status, "orphan-bound");
    assert.equal(observedBinding.orphanBinding.featureId, oldFeatureId);

    // Release the orphan binding via CLI
    const released = invoke([
      "release-orphan-binding",
      "--repo", root,
      "--by", "PO",
      "--reason", "resolving orphan binding from old feature",
    ]);
    assert.equal(released.code, 0);
    assert.equal(existsSync(bindingPath), false);

    // Binding is now design-unbound
    const postReleaseBinding = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(postReleaseBinding.status, "design-unbound");

    // Session cleanup recovery plan needs nothing
    const recoveryPlan = invoke(["plan-recovery", "--repo", root]).output;
    assert.equal(recoveryPlan.status, "not-needed");

    // observeSessionCleanupState succeeds without throwing SESSION-CLEANUP-PRIVATE-CAS
    const observedCleanState = observeSessionCleanupState(root);
    assert.equal(observedCleanState.mode, "active");
    assert.equal(observedCleanState.sessionCleanup, null);
    assert.equal(observedCleanState.privateBinding, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test("exact stale binding + exact not-live descriptor: advertised route succeeds and inspect reaches ready", () => {
  const root = neutralFixture("exact-stale-binding-not-live-descriptor");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-stale-not-live"]);
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
    assert.equal(existsSync(bindingPath), true);
    const descriptorPath = loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    }).path;
    assert.equal(existsSync(descriptorPath), true);

    const statePath = join(root, "project", "pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    const oldFeatureId = state.activeFeature.id;
    const discardedAt = new Date().toISOString();
    state.discardedFeatures = [{
      id: oldFeatureId,
      planPath: state.activeFeature.planPath,
      phaseAtDiscard: "design",
      discardedAt,
      discardedBy: "PO",
      reason: "discarded",
      forCommit: null,
    }];
    delete state.activeFeature;
    delete state.continuity;
    state.planApproved = false;
    state.updatedAt = discardedAt;
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

    const deps = {
      inspectSessionOwnerRuntimeFn(startPath, sessionId, options) {
        return {
          schema: "pipeline.session-owner-status.v1",
          sessionId,
          descriptorSha256: started.output.descriptorSha256,
          status: "not-live",
        };
      },
    };

    const plan = invoke(["plan-human-recovery", "--repo", root], deps).output;
    assert.equal(plan.status, "decision-required");
    const attended = plan.candidates.find((c) => c.id === "attended-host-recovery");
    assert.ok(attended, "attended-host-recovery should be offered");
    assert.ok(attended.command.includes("release-orphan-binding"));

    const released = invoke([
      "release-orphan-binding",
      "--repo", root,
      "--by", "PO",
      "--reason", "retire stale not-live session descriptor and binding",
    ], deps);
    assert.equal(released.code, 0);
    assert.equal(released.output.status, "released");
    assert.equal(existsSync(bindingPath), false);
    assert.equal(existsSync(descriptorPath), false);

    const backupDir = join(root, ".git", "agent-pipeline", "session-cleanup-recovery", "backups");
    assert.equal(existsSync(backupDir), true);

    const after = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(after.status, "released");
    const observed = observeSessionCleanupState(root);
    assert.equal(observed.sessionCleanup, null);
    assert.equal(observed.privateBinding, null);
    assert.equal(invoke(["plan-recovery", "--repo", root]).output.status, "not-needed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("exact stale binding + live descriptor: refused, descriptor and binding unchanged", () => {
  const root = neutralFixture("exact-stale-binding-live-descriptor");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-stale-live"]);
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
    const descriptorPath = loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    }).path;
    const beforeBinding = readFileSync(bindingPath);
    const beforeDescriptor = readFileSync(descriptorPath);

    const statePath = join(root, "project", "pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.discardedFeatures = [{
      id: state.activeFeature.id,
      planPath: state.activeFeature.planPath,
      phaseAtDiscard: "design",
      discardedAt: new Date().toISOString(),
      discardedBy: "PO",
      reason: "discarded",
      forCommit: null,
    }];
    delete state.activeFeature;
    delete state.continuity;
    state.planApproved = false;
    state.updatedAt = state.discardedFeatures.at(-1).discardedAt;
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

    const deps = {
      inspectSessionOwnerRuntimeFn(startPath, sessionId, options) {
        return {
          schema: "pipeline.session-owner-status.v1",
          sessionId,
          descriptorSha256: started.output.descriptorSha256,
          status: "live",
        };
      },
    };

    const plan = invoke(["plan-human-recovery", "--repo", root], deps).output;
    assert.equal(plan.candidates.some((c) => c.id === "attended-host-recovery"), false);

    assert.throws(() => {
      invoke([
        "release-orphan-binding",
        "--repo", root,
        "--by", "PO",
        "--reason", "should fail because live",
      ], deps);
    }, (err) => err.code === "SESSION-CLEANUP-ORPHAN-RELEASE-DESCRIPTOR-ACTIVE");

    assert.deepEqual(readFileSync(bindingPath), beforeBinding);
    assert.deepEqual(readFileSync(descriptorPath), beforeDescriptor);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("reused PID or unavailable owner status refuses orphan release without mutating state", () => {
  for (const ownerStatus of ["reused", "unavailable"]) {
    const root = neutralFixture(`stale-binding-${ownerStatus}`);
    try {
      const started = invoke(["start", "--repo", root, "--session", `session-${ownerStatus}`]);
      const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
      const descriptorPath = loadSessionDescriptor(root, started.output.sessionId, {
        expectedDescriptorSha256: started.output.descriptorSha256,
      }).path;
      const beforeBinding = readFileSync(bindingPath);
      const beforeDescriptor = readFileSync(descriptorPath);

      const statePath = join(root, "project", "pipeline-state.json");
      const state = JSON.parse(readFileSync(statePath, "utf8"));
      state.discardedFeatures = [{
        id: state.activeFeature.id,
        planPath: state.activeFeature.planPath,
        phaseAtDiscard: "design",
        discardedAt: new Date().toISOString(),
        discardedBy: "PO",
        reason: "discarded",
        forCommit: null,
      }];
      delete state.activeFeature;
      delete state.continuity;
      writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

      const deps = {
        inspectSessionOwnerRuntimeFn(startPath, sessionId, options) {
          return {
            schema: "pipeline.session-owner-status.v1",
            sessionId,
            descriptorSha256: started.output.descriptorSha256,
            status: ownerStatus,
          };
        },
      };

      const plan = invoke(["plan-human-recovery", "--repo", root], deps).output;
      assert.equal(plan.candidates.some((c) => c.id === "attended-host-recovery"), false);

      assert.throws(() => {
        invoke([
          "release-orphan-binding",
          "--repo", root,
          "--by", "PO",
          "--reason", "should fail",
        ], deps);
      }, (err) => err.code === "SESSION-CLEANUP-ORPHAN-RELEASE-DESCRIPTOR-ACTIVE");

      assert.deepEqual(readFileSync(bindingPath), beforeBinding);
      assert.deepEqual(readFileSync(descriptorPath), beforeDescriptor);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("descriptor digest or session mismatch refuses orphan release without mutating state", () => {
  const root = neutralFixture("descriptor-digest-mismatch");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-mismatch"]);
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
    const descriptorPath = loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    }).path;
    const beforeBinding = readFileSync(bindingPath);
    const beforeDescriptor = readFileSync(descriptorPath);

    const statePath = join(root, "project", "pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.discardedFeatures = [{
      id: state.activeFeature.id,
      planPath: state.activeFeature.planPath,
      phaseAtDiscard: "design",
      discardedAt: new Date().toISOString(),
      discardedBy: "PO",
      reason: "discarded",
      forCommit: null,
    }];
    delete state.activeFeature;
    delete state.continuity;
    state.planApproved = false;
    state.updatedAt = state.discardedFeatures.at(-1).discardedAt;
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

    const deps = {
      listActiveSessionDescriptorsFn(repo) {
        return [{
          sessionId: started.output.sessionId,
          descriptorSha256: "0".repeat(64),
        }];
      },
      inspectSessionOwnerRuntimeFn(startPath, sessionId, options) {
        return {
          schema: "pipeline.session-owner-status.v1",
          sessionId,
          descriptorSha256: "0".repeat(64),
          status: "not-live",
        };
      },
    };

    const plan = invoke(["plan-human-recovery", "--repo", root], deps).output;
    assert.equal(plan.candidates.some((c) => c.id === "attended-host-recovery"), false);

    assert.throws(() => {
      invoke([
        "release-orphan-binding",
        "--repo", root,
        "--by", "PO",
        "--reason", "should fail due to digest mismatch",
      ], deps);
    }, (err) => err.code === "SESSION-CLEANUP-ORPHAN-RELEASE-DESCRIPTOR-ACTIVE");

    assert.deepEqual(readFileSync(bindingPath), beforeBinding);
    assert.deepEqual(readFileSync(descriptorPath), beforeDescriptor);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("unrelated active descriptor is not touched and prevents release-orphan-binding", () => {
  const root = neutralFixture("unrelated-descriptor-recovery");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-orphan-first"]);
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");

    const statePath = join(root, "project", "pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.discardedFeatures = [{
      id: state.activeFeature.id,
      planPath: state.activeFeature.planPath,
      phaseAtDiscard: "design",
      discardedAt: new Date().toISOString(),
      discardedBy: "PO",
      reason: "discarded",
      forCommit: null,
    }];
    delete state.activeFeature;
    delete state.continuity;
    state.planApproved = false;
    state.updatedAt = state.discardedFeatures.at(-1).discardedAt;
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

    const unrelated = startSessionDescriptor(root, { sessionId: "session-unrelated" });
    const unrelatedPath = unrelated.path;
    assert.equal(existsSync(unrelatedPath), true);

    const deps = {
      inspectSessionOwnerRuntimeFn(startPath, sessionId, options) {
        return {
          schema: "pipeline.session-owner-status.v1",
          sessionId,
          descriptorSha256: options.expectedDescriptorSha256 ?? started.output.descriptorSha256,
          status: "not-live",
        };
      },
    };

    const plan = invoke(["plan-human-recovery", "--repo", root], deps).output;
    assert.equal(plan.candidates.some((c) => c.id === "attended-host-recovery"), false);

    assert.throws(() => {
      invoke([
        "release-orphan-binding",
        "--repo", root,
        "--by", "PO",
        "--reason", "should fail due to unrelated descriptor",
      ], deps);
    }, (err) => err.code === "SESSION-CLEANUP-ORPHAN-RELEASE-DESCRIPTOR-ACTIVE");

    assert.equal(existsSync(unrelatedPath), true);
    assert.equal(existsSync(bindingPath), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("interrupted transition between descriptor retirement and binding release converges safely on rerun", () => {
  const root = neutralFixture("interrupted-orphan-recovery");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-interrupted"]);
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
    const descriptorPath = loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    }).path;

    const statePath = join(root, "project", "pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    const discardedAt = new Date().toISOString();
    state.discardedFeatures = [{
      id: state.activeFeature.id,
      planPath: state.activeFeature.planPath,
      phaseAtDiscard: "design",
      discardedAt,
      discardedBy: "PO",
      reason: "discarded",
      forCommit: null,
    }];
    delete state.activeFeature;
    delete state.continuity;
    state.planApproved = false;
    state.updatedAt = discardedAt;
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

    const crashDeps = {
      inspectSessionOwnerRuntimeFn(startPath, sessionId, options) {
        return {
          schema: "pipeline.session-owner-status.v1",
          sessionId,
          descriptorSha256: started.output.descriptorSha256,
          status: "not-live",
        };
      },
      afterDescriptorRetire() {
        throw new Error("simulated crash immediately after descriptor retirement");
      },
    };

    assert.throws(() => {
      invoke([
        "release-orphan-binding",
        "--repo", root,
        "--by", "PO",
        "--reason", "crash test",
      ], crashDeps);
    }, (err) => err.code === "SESSION-CLEANUP-ORPHAN-RELEASE-WRITE");

    assert.equal(existsSync(descriptorPath), false);
    assert.equal(existsSync(bindingPath), true);
    const backupDir = join(root, ".git", "agent-pipeline", "session-cleanup-recovery", "backups");
    assert.equal(existsSync(backupDir), true);

    const normalDeps = {
      inspectSessionOwnerRuntimeFn(startPath, sessionId, options) {
        return {
          schema: "pipeline.session-owner-status.v1",
          sessionId,
          descriptorSha256: started.output.descriptorSha256,
          status: "not-live",
        };
      },
    };

    const rerun = invoke([
      "release-orphan-binding",
      "--repo", root,
      "--by", "PO",
      "--reason", "converge after crash",
    ], normalDeps);
    assert.equal(rerun.code, 0);
    assert.equal(rerun.output.status, "released");
    assert.equal(rerun.output.receipt.reason, "crash test");
    assert.equal(existsSync(bindingPath), false);

    const after = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(after.status, "released");
    const observed = observeSessionCleanupState(root);
    assert.equal(observed.sessionCleanup, null);
    assert.equal(observed.privateBinding, null);
    assert.equal(invoke(["plan-recovery", "--repo", root]).output.status, "not-needed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function plannedDiscardState(root, by = "PO", reason = "planned discard") {
  const statePath = join(root, "project", "pipeline-state.json");
  const beforeBytes = readFileSync(statePath);
  const state = JSON.parse(beforeBytes.toString("utf8"));
  const featureId = state.activeFeature.id;
  const discardedAt = "2026-09-20T08:00:00.000Z";
  state.discardedFeatures = [{
    id: featureId,
    planPath: state.activeFeature.planPath,
    phaseAtDiscard: state.activeFeature.phase,
    discardedAt,
    discardedBy: by,
    reason,
    forCommit: null,
  }];
  delete state.activeFeature;
  delete state.continuity;
  state.planApproved = false;
  state.updatedAt = discardedAt;
  const afterBytes = Buffer.from(`${JSON.stringify(state, null, 2)}\n`);
  return {
    statePath,
    featureId,
    beforeSha256: createHash("sha256").update(beforeBytes).digest("hex"),
    afterSha256: createHash("sha256").update(afterBytes).digest("hex"),
    afterBytes,
  };
}

test("orphan release plan is read-only and apply refuses until the exact discarded State postimage commits", () => {
  const root = neutralFixture("orphan-release-plan-postimage");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-plan-postimage"]);
    const descriptor = loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    });
    unlinkSync(descriptor.path);
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
    const bindingBefore = readFileSync(bindingPath);
    const discard = plannedDiscardState(root);
    const plan = planOrphanSessionCleanupBindingRelease({
      rootDir: root,
      by: "PO",
      reason: "planned discard",
      featureId: discard.featureId,
      expectedStateAfterSha256: discard.afterSha256,
      deps: { now() { return "2026-09-20T08:00:01.000Z"; } },
    });
    assert.equal(plan.status, "ready");
    assert.equal(plan.stateBeforeSha256, discard.beforeSha256);
    assert.equal(plan.stateAfterSha256, discard.afterSha256);
    assert.deepEqual(readFileSync(bindingPath), bindingBefore);
    assert.equal(existsSync(join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-release-receipt.json")), false);

    assert.throws(() => applyOrphanSessionCleanupBindingRelease({
      plan,
      expectedPlanSha256: plan.planSha256,
    }), (error) => error.code === "SESSION-CLEANUP-RELEASE-CAS" && error.committed === false);
    assert.deepEqual(readFileSync(bindingPath), bindingBefore);

    writeFileSync(discard.statePath, discard.afterBytes);
    const applied = applyOrphanSessionCleanupBindingRelease({
      plan,
      expectedPlanSha256: plan.planSha256,
    });
    assert.equal(applied.status, "released");
    assert.equal(applied.receipt.stateSha256, discard.afterSha256);
    assert.equal(existsSync(bindingPath), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C66 T31: the two SESSION-CLEANUP-ORPHAN-RELEASE-POSTIMAGE refusals name the route that supplies the digest, so a refusal is no dead end.
test("C66 T31: an active-feature release plan without the postimage digest names discard-feature as the route that computes it", () => {
  const root = neutralFixture("orphan-release-postimage-route-active");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-postimage-route-active"]);
    unlinkSync(loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    }).path);
    const discard = plannedDiscardState(root);
    assert.throws(() => planOrphanSessionCleanupBindingRelease({
      rootDir: root, by: "PO", reason: "no digest", featureId: discard.featureId,
    }), (error) => error.code === "SESSION-CLEANUP-ORPHAN-RELEASE-POSTIMAGE"
      && /only discard-feature computes it/u.test(error.message)
      && /pipeline-state\.mjs discard-feature --by "<name>" --reason "<why>"/u.test(error.message)
      && /plans and applies this release itself/u.test(error.message), "refusal message");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C66 T31: a stale postimage digest for a discarded feature names release-orphan-binding, which binds the current State digest", () => {
  const root = neutralFixture("orphan-release-postimage-route-stale");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-postimage-route-stale"]);
    unlinkSync(loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    }).path);
    const discard = plannedDiscardState(root);
    writeFileSync(discard.statePath, discard.afterBytes);
    assert.throws(() => planOrphanSessionCleanupBindingRelease({
      rootDir: root, by: "PO", reason: "stale digest", featureId: discard.featureId, expectedStateAfterSha256: "a".repeat(64),
    }), (error) => error.code === "SESSION-CLEANUP-ORPHAN-RELEASE-POSTIMAGE"
      && /session-cleanup\.mjs release-orphan-binding --repo \S+ --by "<name>" --reason "<why>"/u.test(error.message)
      && /current State digest/u.test(error.message), "refusal message");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("orphan release apply replays the same exact plan after a crash following receipt commit", () => {
  const root = neutralFixture("orphan-release-plan-replay");
  try {
    const started = invoke(["start", "--repo", root, "--session", "session-plan-replay"]);
    unlinkSync(loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    }).path);
    const discard = plannedDiscardState(root);
    const plan = planOrphanSessionCleanupBindingRelease({
      rootDir: root,
      by: "PO",
      reason: "planned discard",
      featureId: discard.featureId,
      expectedStateAfterSha256: discard.afterSha256,
      deps: { now() { return "2026-09-20T08:00:01.000Z"; } },
    });
    writeFileSync(discard.statePath, discard.afterBytes);
    assert.throws(() => applyOrphanSessionCleanupBindingRelease({
      plan,
      expectedPlanSha256: plan.planSha256,
      deps: { afterReceiptWrite() { throw new Error("simulated receipt crash"); } },
    }), (error) => error.code === "SESSION-CLEANUP-ORPHAN-RELEASE-WRITE" && error.committed === true);
    const bindingPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-binding.json");
    assert.equal(existsSync(bindingPath), true);

    const replay = applyOrphanSessionCleanupBindingRelease({
      plan,
      expectedPlanSha256: plan.planSha256,
    });
    assert.equal(replay.status, "released");
    assert.equal(replay.receipt.stateSha256, discard.afterSha256);
    assert.equal(existsSync(bindingPath), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("binding-absent orphan release plan is a digest-bound zero-write replay", () => {
  const root = neutralFixture("orphan-release-plan-no-binding");
  try {
    const discard = plannedDiscardState(root);
    writeFileSync(discard.statePath, discard.afterBytes);
    const plan = planOrphanSessionCleanupBindingRelease({
      rootDir: root,
      by: "PO",
      reason: "planned discard",
      featureId: discard.featureId,
    });
    assert.equal(plan.status, "not-needed");
    const applied = applyOrphanSessionCleanupBindingRelease({
      plan,
      expectedPlanSha256: plan.planSha256,
    });
    assert.equal(applied.status, "released");
    assert.equal(applied.mutated, false);
    assert.equal(existsSync(join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-release-receipt.json")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ordinary orphan release archives authenticated bytes before a new session binds", () => {
  const root = neutralFixture("ordinary-orphan-archive");
  try {
    const statePath = join(root, "project", "pipeline-state.json");
    const activeBytes = readFileSync(statePath);
    const started = invoke(["start", "--repo", root, "--session", "archive-orphan-first"]);
    assert.equal(started.code, 0);
    const descriptor = loadSessionDescriptor(root, started.output.sessionId, {
      expectedDescriptorSha256: started.output.descriptorSha256,
    });
    retireSessionDescriptor(root, descriptor);
    const discard = plannedDiscardState(root);
    const plan = planOrphanSessionCleanupBindingRelease({
      rootDir: root, by: "PO", reason: "archive regression",
      featureId: discard.featureId, expectedStateAfterSha256: discard.afterSha256,
      deps: { now() { return "2026-09-20T08:00:01.000Z"; } },
    });
    assert.equal(plan.status, "ready");
    writeFileSync(discard.statePath, discard.afterBytes);
    const released = applyOrphanSessionCleanupBindingRelease({ plan, expectedPlanSha256: plan.planSha256 });
    assert.equal(released.status, "released");
    const receiptPath = join(root, ".git", "agent-pipeline", "onboarding", "session-cleanup-release-receipt.json");
    const receiptBytes = readFileSync(receiptPath);
    const receipt = JSON.parse(receiptBytes);
    assert.equal(receipt.schema, "pipeline.private-session-cleanup-orphan-release-receipt.v1");
    assert.equal(Object.hasOwn(receipt, "recoveryPlanSha256"), false);
    const receiptSha256 = createHash("sha256").update(receiptBytes).digest("hex");
    // Restore a valid active fixture authority, as in the closed-receipt rotation test.
    writeFileSync(statePath, activeBytes);
    const next = invoke(["start", "--repo", root, "--session", "archive-orphan-next"]);
    assert.equal(next.code, 0);
    assert.equal(next.output.code, "WT-SESSION-STARTED");
    const archivePath = join(root, ".git", "agent-pipeline", "onboarding",
      `session-cleanup-release-receipt.${receiptSha256}.json`);
    assert.equal(existsSync(receiptPath), false);
    assert.deepEqual(readFileSync(archivePath), receiptBytes);
    assert.deepEqual(readFileSync(statePath), activeBytes);
    const bound = readOnboardingSessionCleanupBinding({ rootDir: root });
    assert.equal(bound.status, "bound");
    assert.equal(bound.sessionCleanup.sessionId, next.output.sessionId);
    assert.deepEqual(listActiveSessionDescriptors(root), [bound.sessionCleanup]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("D52 (2): start with another session's id names the bound session and the typed recovery", () => {
  const root = fixture("d52-repair");
  try {
    const bound = { sessionId: "session-bound-elsewhere", descriptorSha256: "a".repeat(64) };
    assert.throws(
      () => invoke(["start", "--repo", root, "--session", "session-binding-other"], {
        readOnboardingSessionCleanupBindingFn() { return { status: "bound", sessionCleanup: bound, stateSha256: "b".repeat(64), revision: 1 }; },
      }),
      (error) => error?.code === "WT-SESSION-BINDING" && error.message.includes(bound.sessionId)
        && /start without --session/u.test(error.message) && /session-cleanup\.mjs plan-recovery --repo /u.test(error.message),
    );
  } finally { rmSync(root, { recursive: true, force: true }); }
});
