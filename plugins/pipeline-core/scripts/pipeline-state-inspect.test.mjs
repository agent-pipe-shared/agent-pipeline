#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Coverage for the `inspect` subcommand (NVA-W4-07): the ONE consolidated
 * read-only readback, distinct in shape from the ~14 terse mutating writer
 * subcommands (`set-feature`, `close-feature`, etc. -- untouched, and NOT
 * re-tested here; their own suites already cover them). `inspect` reuses the
 * `continuity-result-rebind`/`continuity-result-bootstrap` family's richer
 * structured-JSON pattern (a `schema` field plus nested detail) and performs
 * ZERO writes: no lock, no state mutation, no `docs/state.md` touch.
 *
 * NVA-I-ONEROUTE: `nextAction` is now the STRUCTURAL protocol action
 * (`{kind, executable, argv}` or `{kind: "collect-input", ...}`); the
 * rendered prose moved to `nextActionText`, asserted against
 * `nextActionSection()` directly (the same pure renderer `syncStateMdNextAction`
 * calls before writing `docs/state.md`'s "## Next action" section) rather than
 * against a hardcoded body string, so this test tracks that renderer's real
 * contract instead of duplicating its prose.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { run, SCHEMA_ID, statePath as resolveStatePath } from "./pipeline-state.mjs";
import { applyOnboardingIntakeConsent, nextActionSection } from "../lib/onboarding-continuity.mjs";
import { renderAcceptanceSection } from "../lib/close-acceptance-record.mjs";
import { isolateFromStoredOperatorLabel, mkdtempTestScratch } from "../lib/test-tmpdir.mjs";
isolateFromStoredOperatorLabel();
import { MACHINE_PLANE_SCHEMA, writeMachinePlane } from "../lib/machine-plane.mjs";
import { sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { fixtureAdoption } from "./architecture-adoption-test-fixture.mjs";

const roots = [];
const NOW = "2026-08-18T12:00:00.000Z";
const PIPELINE_STATE_SCRIPT_PATH = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
const SEEDED_VERIFY = "node -e \"console.error('pipeline: the verify contract of this project is not configured. Replace the verify command in project/pipeline.json with the real verification command for this project (for example its test suite), then run verify again.'); process.exit(1)\"";
afterEach(() => { while (roots.length) rmSync(roots.pop(), { recursive: true, force: true }); });

// NVA-R34-BLINDPUSHPATH: `buildInspectNextAction`'s `draft` branch now checks
// the PO profile receipt (`validatePoGateProfileForRepository`) before
// deriving submit-plan's own argv -- unrelated machinery this suite's
// fixtures were never built to satisfy (none of them are real, registered
// Git worktree topologies with a published receipt). Stub it `ok: true` by
// default so every existing assertion here keeps exercising exactly what it
// always tested; the receipt check itself is covered separately.
function invoke(root, argv, deps = {}) {
  const out = []; const err = []; const log = console.log; const error = console.error;
  console.log = (...value) => out.push(value.join(" ")); console.error = (...value) => err.push(value.join(" "));
  try { return { status: run(argv, { dir: root, now: () => NOW, poGateProfile: () => ({ ok: true }), ...deps }), out: out.join("\n"), err: err.join("\n") }; }
  finally { console.log = log; console.error = error; }
}

function freshRoot(name) {
  const root = mkdtempTestScratch(`pipeline-state-inspect-${name}-`, process.env.PIPELINE_INSPECT_TEST_BASE);
  roots.push(root);
  mkdirSync(join(root, ".claude"), { recursive: true });
  return root;
}

/** NVA-Q2-DRAFTDERIVE fixtures: a real, isolated Git repository so the
 * derivation under test can read (or fail to read) `user.name` from ITS OWN
 * local config, never this suite's own enclosing repository. */
function gitInitRoot(root) {
  const result = spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

function setLocalGitUserName(root, name) {
  const result = spawnSync("git", ["config", "user.name", name], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

test("inspect on a project with no active feature reports an inactive lifecycle and zero mutation", () => {
  const root = freshRoot("inactive");
  const before = invoke(root, ["inspect"]);
  assert.equal(before.status, 0, before.err);
  const payload = JSON.parse(before.out);
  assert.equal(payload.schema, "pipeline.inspect.v1");
  assert.equal(payload.activeFeature, null);
  assert.equal(payload.phase, null);
  assert.equal(payload.planApproved, false);
  assert.equal(payload.lifecycle.code, "PLAN-LIFECYCLE-INACTIVE");
  assert.equal(payload.lifecycle.status, null);
  assert.equal(payload.status, null);
  assert.equal(payload.nextAction, null);
  assert.equal(payload.nextActionText, nextActionSection({ schema: SCHEMA_ID }));

  // Zero mutation: `inspect` on a project with no state file yet must not
  // create one -- it is read-only, unlike every writer subcommand above it.
  let stateExistsAfter = true;
  try { readFileSync(resolveStatePath(root), "utf8"); } catch { stateExistsAfter = false; }
  assert.equal(stateExistsAfter, false, "inspect must not create a state file as a side effect");
});

// C31-C4 (B2): the real process prints the inspect payload as exactly one line, the same value as the
// indented text parsed to.
test("inspect process stdout is exactly one line of JSON with the same value", () => {
  const root = freshRoot("oneline");
  const result = spawnSync(process.execPath, [PIPELINE_STATE_SCRIPT_PATH, "inspect"], { cwd: root, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.endsWith("\n"), true);
  assert.equal(result.stdout.slice(0, -1).includes("\n"), false, "stdout must be a single line");
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.schema, "pipeline.inspect.v1");
  assert.equal(result.stdout, `${JSON.stringify(payload)}\n`);
});

test("inspect after set-feature surfaces phase, draft lifecycle, and the live Next-action text", () => {
  const root = freshRoot("draft");
  gitInitRoot(root);
  assert.equal(run(["set-feature", "--id", "widget", "--plan-path", "specs/widget/prd.md"], { dir: root, now: () => NOW }), 0);

  const statePathValue = resolveStatePath(root);
  const beforeBytes = readFileSync(statePathValue, "utf8");

  const readyArchitecture = { architectureEntryReadiness: () => ({ status: "ready" }) };
  const result = invoke(root, ["inspect"], readyArchitecture);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.schema, "pipeline.inspect.v1");
  assert.deepEqual(payload.activeFeature, { id: "widget", planPath: "specs/widget/prd.md", phase: "design" });
  assert.equal(payload.phase, "design");
  assert.equal(payload.planApproved, false);
  assert.equal(payload.lifecycle.ok, true);
  assert.equal(payload.lifecycle.status, "draft");
  assert.equal(payload.status, "draft");
  assert.equal(payload.closedFeaturesCount, 0);

  // Structural nextAction: no plan has been submitted yet, and this command
  // cannot derive who is submitting it or which delivery profile applies --
  // a collect-input, never an invented/placeholder-laden command.
  assert.equal(payload.nextAction.kind, "collect-input");
  assert.deepEqual(payload.nextAction.inputs.map((input) => input.name), ["by", "profile"]);
  assert.equal(payload.nextAction.input, undefined);

  const persistedState = JSON.parse(readFileSync(statePathValue, "utf8"));
  assert.equal(payload.nextActionText, nextActionSection(persistedState),
    "nextActionText must be byte-identical to the same pure renderer syncStateMdNextAction uses");

  // Zero mutation: the state file bytes must be unchanged by `inspect`.
  const afterBytes = readFileSync(statePathValue, "utf8");
  assert.equal(afterBytes, beforeBytes, "inspect must not mutate the state file");
});

// NVA-CF-PRESENTPLANDRIVER: a submission with no bound `planPresentation`
// record yet must surface `present-plan` first -- `approve-plan` itself
// refuses unseen content (case "approve-plan", ~line 8364), so the OLD
// version of this fixture (no planPresentation at all) exercised the WRONG
// lifecycle stage: it would now receive the new present-plan command, not
// the approve-plan collect-input. Shared by the fixture-builder below.
function awaitingApprovalSubmission(featureId, planPath) {
  return {
    schema: "pipeline.plan-submission.v1",
    featureId, planPath,
    planSha256: sha256Hex(`plan:${planPath}`),
    specPath: "specs/widget/spec.md",
    specSha256: sha256Hex("spec:specs/widget/spec.md"),
    profile: "mini",
    profileSha256: sha256Hex("profile"),
    submittedBy: "coordinator",
    submittedAt: NOW,
  };
}

function awaitingApprovalFixture(name) {
  const root = freshRoot(name);
  gitInitRoot(root);
  const featureId = "widget";
  const planPath = "specs/widget/prd.md";
  assert.equal(run(["set-feature", "--id", featureId, "--plan-path", planPath], { dir: root, now: () => NOW }), 0);

  const statePathValue = resolveStatePath(root);
  const state = JSON.parse(readFileSync(statePathValue, "utf8"));
  state.planSubmission = awaitingApprovalSubmission(featureId, planPath);
  mkdirSync(join(root, 'specs/widget'), { recursive: true });
  writeFileSync(join(root, planPath), `plan:${planPath}`);
  writeFileSync(join(root, state.planSubmission.specPath), `spec:${state.planSubmission.specPath}`);
  writeFileSync(statePathValue, JSON.stringify(state, null, 2) + "\n");
  return { root, statePathValue, state };
}

// NVA-Q2-DRAFTDERIVE -- written FIRST, per the task's own DoD ordering: the
// property that keeps a machine from approving the PO's plan on their behalf
// must never regress while the sibling `draft` gate is made more capable.
// NVA-CF-PRESENTPLANDRIVER: this fixture now ALSO carries a `planPresentation`
// record bound to the exact current submission's sha256, so it correctly
// exercises the approve-plan stage rather than the present-plan stage that
// now precedes it (see the two present-plan tests directly below).
test("awaiting-approval stays collect-input with no executable/argv -- a machine must never approve a plan", () => {
  const { root, statePathValue, state } = awaitingApprovalFixture("awaiting-approval");
  const submissionSha256 = sha256CanonicalJson(state.planSubmission);
  state.planPresentation = {
    schema: "pipeline.plan-presentation.v1",
    submissionSha256,
    presentedBy: "coordinator",
    presentedAt: NOW,
  };
  writeFileSync(statePathValue, JSON.stringify(state, null, 2) + "\n");

  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "awaiting-approval");
  assert.equal(payload.nextAction.kind, "collect-input");
  assert.equal(payload.nextAction.executable, undefined,
    "the awaiting-approval gate must never carry an executable -- that would let a machine approve the PO's plan");
  assert.equal(payload.nextAction.argv, undefined,
    "the awaiting-approval gate must never carry an argv -- that would let a machine approve the PO's plan");
  assert.ok(payload.nextAction.guidance.includes("approve-plan"),
    "guidance must still point the PO at approve-plan themselves");
});

// NVA-CF-PRESENTPLANDRIVER: no planPresentation record exists yet -- the
// mechanical, session-safe present-plan step must surface as a runnable
// command (derivable --by), never straight to the approve-plan collect-input
// a session would otherwise walk into and be refused by.
test("awaiting-approval surfaces present-plan as a runnable command when no presentation record exists yet, with --by derived from local Git config", () => {
  const { root } = awaitingApprovalFixture("awaiting-approval-no-presentation");
  setLocalGitUserName(root, "Jordan Example");

  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "awaiting-approval");
  assert.equal(payload.nextAction.kind, "command");
  assert.equal(payload.nextAction.executable, process.execPath);
  assert.deepEqual(payload.nextAction.argv, [
    PIPELINE_STATE_SCRIPT_PATH, "present-plan", "--by", "Jordan Example",
  ]);
  assert.equal(payload.nextAction.mutation, true);
  assert.equal(payload.nextAction.requiresConfirmation, false);
});

// C27 (PO tile 2026-11-10, EL-36): the label the PO stored once on this machine wins over the Git name.
test("present-plan's --by prefers the local machine operator label over the Git user name, and falls back to it when no label is stored", () => {
  const { root } = awaitingApprovalFixture("awaiting-approval-machine-label");
  setLocalGitUserName(root, "Jordan Example");
  const home = freshRoot("machine-label-home");
  const homedirFn = () => home;

  const fallback = JSON.parse(invoke(root, ["inspect"], { homedirFn }).out);
  assert.equal(fallback.nextAction.argv[3], "Jordan Example");

  writeMachinePlane({ schema: MACHINE_PLANE_SCHEMA, poKeyDirectory: null, pushApprovalDefault: "chat", routing: null, language: null, session: null, usage: null, updatedAt: NOW, operatorLabel: "Stored Label" }, { homedirFn });
  const labelled = JSON.parse(invoke(root, ["inspect"], { homedirFn }).out);
  assert.deepEqual(labelled.nextAction.argv, [PIPELINE_STATE_SCRIPT_PATH, "present-plan", "--by", "Stored Label"]);
});

// Same gap, but --by is not derivable: the branch must fall back to
// collect-input naming the missing value and rendering the exact command
// string, mirroring the `draft` branch's own undeliverable-value fallback --
// never a silent omission or an invented value.
test("awaiting-approval asks for present-plan's --by when local Git config carries none", () => {
  const { root } = awaitingApprovalFixture("awaiting-approval-no-presentation-no-by");
  // Deliberately no setLocalGitUserName call: the local Git config carries no user.name.

  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "awaiting-approval");
  assert.equal(payload.nextAction.kind, "collect-input");
  assert.equal(payload.nextAction.executable, undefined);
  assert.equal(payload.nextAction.argv, undefined);
  assert.deepEqual(payload.nextAction.inputs.map((input) => input.name), ["by"]);
  assert.ok(payload.nextAction.guidance.includes("present-plan"),
    `guidance must name present-plan: ${payload.nextAction.guidance}`);
  assert.ok(payload.nextAction.guidance.includes(PIPELINE_STATE_SCRIPT_PATH),
    `guidance must name the resolved absolute script path: ${payload.nextAction.guidance}`);
});

// A STALE presentation (bound to a prior submission's sha256, not the
// current one) is the exact edge approve-plan's own check already guards
// against (case "approve-plan", ~line 8364-8365): the driver must treat it
// exactly like "no presentation" and re-surface present-plan, not fall
// through to the approve-plan collect-input.
test("awaiting-approval re-surfaces present-plan when the existing presentation record is bound to a stale submission", () => {
  const { root, statePathValue, state } = awaitingApprovalFixture("awaiting-approval-stale-presentation");
  setLocalGitUserName(root, "Jordan Example");
  state.planPresentation = {
    schema: "pipeline.plan-presentation.v1",
    submissionSha256: sha256Hex("a-different-earlier-submission"),
    presentedBy: "coordinator",
    presentedAt: NOW,
  };
  writeFileSync(statePathValue, JSON.stringify(state, null, 2) + "\n");

  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "awaiting-approval");
  assert.equal(payload.nextAction.kind, "command");
  assert.deepEqual(payload.nextAction.argv, [
    PIPELINE_STATE_SCRIPT_PATH, "present-plan", "--by", "Jordan Example",
  ]);
});

function approvedFixture(name, verify) {
  const root = freshRoot(name);
  for (const directory of ["architecture", "backlog", "harness", "plugins/pipeline-core", "schemas"]) {
    cpSync(join(fileURLToPath(new URL("../../..", import.meta.url)), directory), join(root, directory), { recursive: true });
  }
  writeFileSync(join(root, "AGENTS.md"), "Architecture: [map](architecture/map/index.md).\n", "utf8");
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "plugins/pipeline-core/architecture-entry-plan.md"), "Implement plugins/pipeline-core/lib/architecture-entry-readiness.mjs\n", "utf8");
  writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({
    project: "new-project",
    verify,
    handover: "docs/state.md",
  }, null, 2) + "\n");
  writeFileSync(resolveStatePath(root), JSON.stringify({
    schema: SCHEMA_ID,
    activeFeature: { id: "widget", planPath: "plugins/pipeline-core/architecture-entry-plan.md", phase: "design" },
    planApproved: true,
    planApproval: { approvedBy: "PO", approvedAt: NOW },
  }, null, 2) + "\n");
  fixtureAdoption({
    rootDir: root,
    decision: "approved-scoped",
    scope: ["plugins/pipeline-core/", "architecture/map/", "project/pipeline.json", "pipeline.user.yaml"],
    rationale: "pipeline-state inspect ready fixture",
  });
  return root;
}

test("approved next-action uses the shipped baseline without asking the PO for a project command", () => {
  const root = approvedFixture("approved-baseline-verify", SEEDED_VERIFY);
  const readyArchitecture = { architectureEntryReadiness: () => ({ status: "ready" }) };
  const statePathValue = resolveStatePath(root);
  const calibrationPath = join(root, "project", "pipeline.json");
  const beforeCalibration = readFileSync(calibrationPath, "utf8");

  const result = invoke(root, ["inspect"], readyArchitecture);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "approved");
  assert.deepEqual(payload.nextAction, {
    kind: "command",
    executable: process.execPath,
    argv: [PIPELINE_STATE_SCRIPT_PATH, "set-phase", "--phase", "implementation"],
    mutation: true,
    requiresConfirmation: true,
  });
  const transitioned = invoke(root, payload.nextAction.argv.slice(1), readyArchitecture);
  assert.equal(transitioned.status, 0, transitioned.err);
  assert.equal(JSON.parse(readFileSync(statePathValue, "utf8")).activeFeature.phase, "implementation");
  assert.equal(readFileSync(calibrationPath, "utf8"), beforeCalibration,
    "entering implementation on the shipped baseline must not invent project configuration");
});

test("approved next-action keeps the existing bare set-phase command when verify is already configured", () => {
  const root = approvedFixture("approved-configured-verify", "node --test");

  const readyArchitecture = { architectureEntryReadiness: () => ({ status: "ready" }) };
  const result = invoke(root, ["inspect"], readyArchitecture);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "approved");
  assert.deepEqual(payload.nextAction, {
    kind: "command",
    executable: process.execPath,
    argv: [PIPELINE_STATE_SCRIPT_PATH, "set-phase", "--phase", "implementation"],
    mutation: true,
    requiresConfirmation: true,
  });

  const transitioned = invoke(root, payload.nextAction.argv.slice(1), readyArchitecture);
  assert.equal(transitioned.status, 0, transitioned.err);
  assert.equal(JSON.parse(readFileSync(resolveStatePath(root), "utf8")).activeFeature.phase, "implementation",
    "the already-configured bare transition must remain runnable without --verify-command");
  assert.equal(JSON.parse(readFileSync(join(root, "project", "pipeline.json"), "utf8")).verify, "node --test",
    "the already-configured bare transition must leave verify unchanged");
});

test("approved next-action offers the typed architecture proposal when physical readiness is absent", () => {
  const root = freshRoot("approved-architecture-unready");
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, "plugins/pipeline-core"), { recursive: true });
  writeFileSync(join(root, "plugins/pipeline-core/architecture-entry-plan.md"), "Implement plugins/pipeline-core/lib/architecture-entry-readiness.mjs\n", "utf8");
  writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ project: "new-project", verify: "node --test" }) + "\n");
  writeFileSync(resolveStatePath(root), JSON.stringify({
    schema: SCHEMA_ID,
    activeFeature: { id: "widget", planPath: "plugins/pipeline-core/architecture-entry-plan.md", phase: "design" },
    planApproved: true,
    planApproval: { approvedBy: "PO", approvedAt: NOW },
  }, null, 2) + "\n");
  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "approved");
  assert.equal(payload.nextAction.kind, "collect-input");
  assert.equal(payload.nextAction.input.name, "architecture-adoption-disposition");
  assert.equal(payload.nextAction.proposalSchema, "pipeline.adoption-proposal.v1");
  assert.equal(payload.nextAction.mutation, undefined);
});

// NVA-CF-PUSHDRIVERFINISH: the `implementing` branch (once the push
// threat-model artifact exists) now surfaces push-init.mjs discoverably --
// before this fix `grep -c "push-init" pipeline-state.mjs` was 0 (backlog:
// 2026-08-28-a-blind-session-gets-zero-followable-steps-on-the-feature-and-push-path.md,
// "Re-verification, 2026-08-29"). `planApproval` here is the minimal LEGACY
// shape (`{approvedBy, approvedAt}`) -- the cheapest fixture that makes
// derivePlanLifecycle() (lib/plan-spec-state-v2.mjs) report a non-null
// current approval with no planSubmission present, which is exactly what
// turns `phase: "implementation"` into status `implementing` rather than
// `draft` (both submission and approval null would fall to `draft` instead).
function implementingFixture(name) {
  const root = freshRoot(name);
  gitInitRoot(root);
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "push-threat-model.md"), "# Push threat model\nReviewed.\n");
  writeFileSync(resolveStatePath(root), JSON.stringify({
    schema: SCHEMA_ID,
    activeFeature: { id: "widget", planPath: "specs/widget/prd.md", phase: "implementation" },
    planApproved: true,
    planApproval: { approvedBy: "PO", approvedAt: "2026-08-18T12:00:00.000Z" },
  }, null, 2) + "\n");
  return root;
}

test("inspect classifies prior push approval without disclosing proof or destination", () => {
  const root = implementingFixture("push-approval-currentness");
  const stateFile = resolveStatePath(root);
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  state.pushApproval = { lastApproved: {
    approvedBy: "PO", approvedAt: NOW, forCommit: "a".repeat(40),
    remote: "private-remote-coordinate", destination: "refs/heads/private-destination",
    criticalProof: { proof: { publicKey: "private-public-key", signatureBase64: "private-signature" } },
  } };
  writeFileSync(stateFile, JSON.stringify(state, null, 2) + "\n");
  const originalBytes = readFileSync(stateFile, "utf8");
  const stale = invoke(root, ["inspect"], { gitHead: () => ({ ok: true, commit: "b".repeat(40) }) });
  assert.equal(stale.status, 0, stale.err);
  assert.deepEqual(JSON.parse(stale.out).pushApproval, { present: true, relevance: "stale-candidate" });
  for (const privateValue of ["private-remote-coordinate", "private-destination", "private-public-key", "private-signature"]) {
    assert.ok(!stale.out.includes(privateValue), `inspect leaked ${privateValue}`);
  }
  assert.equal(readFileSync(stateFile, "utf8"), originalBytes, "inspect must preserve the historical record");

  const matching = invoke(root, ["inspect"], { gitHead: () => ({ ok: true, commit: "a".repeat(40) }) });
  assert.deepEqual(JSON.parse(matching.out).pushApproval, { present: true, relevance: "candidate-match" });
  state.pushApproval.lastApproved.deliveryTip = "c".repeat(40);
  writeFileSync(stateFile, JSON.stringify(state, null, 2) + "\n");
  const matchingDeliveryTip = invoke(root, ["inspect"], { gitHead: () => ({ ok: true, commit: "c".repeat(40) }) });
  assert.deepEqual(JSON.parse(matchingDeliveryTip.out).pushApproval, { present: true, relevance: "candidate-match" });
  const staleDeliveryTip = invoke(root, ["inspect"], { gitHead: () => ({ ok: true, commit: "d".repeat(40) }) });
  assert.deepEqual(JSON.parse(staleDeliveryTip.out).pushApproval, { present: true, relevance: "stale-candidate" });
  state.pushApproval.lastApproved.deliveryTip = "not-an-oid";
  writeFileSync(stateFile, JSON.stringify(state, null, 2) + "\n");
  const badDeliveryTip = invoke(root, ["inspect"], { gitHead: () => ({ ok: true, commit: "d".repeat(40) }) });
  assert.deepEqual(JSON.parse(badDeliveryTip.out).pushApproval, { present: true, relevance: "stale-candidate" });
  delete state.pushApproval.lastApproved.deliveryTip;
  writeFileSync(stateFile, JSON.stringify(state, null, 2) + "\n");
  const unavailable = invoke(root, ["inspect"], { gitHead: () => ({ ok: false }) });
  assert.deepEqual(JSON.parse(unavailable.out).pushApproval, { present: true, relevance: "head-unavailable" });
  state.pushApproval.lastApproved.forCommit = "not-an-oid";
  writeFileSync(stateFile, JSON.stringify(state, null, 2) + "\n");
  const malformed = invoke(root, ["inspect"], { gitHead: () => ({ ok: true, commit: "a".repeat(40) }) });
  assert.deepEqual(JSON.parse(malformed.out).pushApproval, { present: true, relevance: "malformed" });
});

// C28 (AC-108, Codex run): after a design reopen the lifecycle record still said `completed` next to State design/draft, and the reports mixed 'package registered',
// 'implementation delivered', 'technically qualified' and 'human-accepted'. The inspector states the four apart, from one function, and a reopen or a decline moves all of them.
function statusFixture(name, { packageState = "completed", accepted = "a".repeat(40), mutate = () => {} } = {}) {
  const root = implementingFixture(name);
  mkdirSync(join(root, "specs", "widget"), { recursive: true });
  if (packageState !== null) writeFileSync(join(root, "specs", "widget", "lifecycle.json"), `${JSON.stringify({ state: packageState })}\n`);
  if (accepted !== null) writeFileSync(join(root, "specs", "widget", "acceptance.md"), `# Human acceptance\n\n${renderAcceptanceSection({ candidate: accepted, answer: "yes, I accept", openChecks: [] })}\n`);
  const file = resolveStatePath(root); const state = JSON.parse(readFileSync(file, "utf8")); mutate(state);
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
  return root;
}
const statusOf = (root, head = "a".repeat(40)) => { const result = invoke(root, ["inspect"], { gitHead: () => ({ ok: true, commit: head }) }); assert.equal(result.status, 0, result.err); return JSON.parse(result.out).featureStatus; };
const reached = (status) => [status.packageRegistered, status.implementationDelivered, status.technicallyQualified, status.humanAccepted].map((entry) => entry.reached);

test("C28 inspect states package registered, implementation delivered, technically qualified and human-accepted as four separate facts", () => {
  const root = statusFixture("status-four");
  assert.deepEqual(reached(statusOf(root)), [true, true, true, true]);
  assert.equal(statusOf(root).packageRegistered.state, "completed");
  assert.equal(statusOf(root).recordLag, null);
  // The acceptance is bound to the candidate it was given for: a later HEAD is not accepted by an older answer.
  assert.deepEqual(reached(statusOf(root, "b".repeat(40))), [true, true, true, false]);
  assert.deepEqual(reached(statusOf(statusFixture("status-no-accept", { accepted: null }))), [true, true, true, false]);
  assert.deepEqual(reached(statusOf(statusFixture("status-verifying", { packageState: "verifying" }))), [true, true, false, false]);
  assert.deepEqual(reached(statusOf(statusFixture("status-unregistered", { packageState: null, accepted: null }))), [false, false, false, false]);
});

test("C28 a reopened design is never delivered, qualified or human-accepted, and the stale `completed` record is named as lagging", () => {
  const root = statusFixture("status-reopened", { mutate: (state) => { state.activeFeature.phase = "design"; state.planApproved = false; } });
  const status = statusOf(root);
  assert.deepEqual(reached(status), [true, false, false, false]);
  assert.equal(status.recordLag.packageState, "completed");
  assert.match(status.recordLag.reason, /lifecycle record still says completed/u);
});

test("C28 a declined acceptance (the Result retired) is never delivered, qualified or human-accepted either", () => {
  const root = statusFixture("status-declined", { mutate: (state) => { state.continuity = { authority: { prd: { path: "specs/widget/prd.md", sha256: "b".repeat(64) }, spec: { path: "specs/widget/spec.md", sha256: "c".repeat(64) }, result: null } }; } });
  const status = statusOf(root);
  assert.deepEqual(reached(status), [true, false, false, false]);
  assert.equal(status.recordLag.packageState, "completed");
});

test("inspect without push history does not probe Git for approval freshness", () => {
  const root = implementingFixture("no-push-approval");
  const result = invoke(root, ["inspect"], { gitHead: () => { throw new Error("unnecessary Git read"); } });
  assert.equal(result.status, 0, result.err);
  assert.deepEqual(JSON.parse(result.out).pushApproval, { present: false, relevance: "absent" });
});

test("implementing next-action surfaces push-init.mjs discoverably, with the submitter derived from local Git config", () => {
  const root = implementingFixture("implementing-push-init-derivable");
  setLocalGitUserName(root, "Jordan Example");

  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "implementing");
  assert.equal(payload.nextAction.kind, "collect-input");
  assert.equal(payload.nextAction.executable, undefined,
    "the implementing gate must never carry an executable -- the signature stays irreducibly human");
  assert.equal(payload.nextAction.argv, undefined,
    "the implementing gate must never carry an argv -- the signature stays irreducibly human");
  assert.ok(payload.nextAction.guidance.includes("push-init.mjs"),
    `guidance must name push-init.mjs so a blind session can discover it: ${payload.nextAction.guidance}`);
  assert.ok(payload.nextAction.guidance.includes("Jordan Example"),
    `guidance must fill in the submitter it DID resolve rather than placeholder it too: ${payload.nextAction.guidance}`);
  assert.ok(payload.nextAction.guidance.includes("<remote>"),
    `guidance must ask for the remote it cannot derive: ${payload.nextAction.guidance}`);
  assert.ok(payload.nextAction.guidance.includes("refs/heads/<branch>"),
    `guidance must ask for the destination it cannot derive: ${payload.nextAction.guidance}`);
  assert.ok(payload.nextAction.guidance.includes("docs/push-release-flow.md"),
    "the signature ceremony itself must still be named -- push-init.mjs never produces the signature");
  assert.ok(!/<[^>]+>/.test(payload.nextAction.guidance.replace(/<remote>|<submitter's name>|<project-root>|refs\/heads\/<branch>/g, "")),
    `no OTHER unfilled placeholder shape may leak into the guidance text: ${payload.nextAction.guidance}`);
});

test("implementing source-tree state reader publishes no source push action", () => {
  const root = implementingFixture("implementing-push-init-source-tree");
  const result = invoke(root, ["inspect"], { runtimePluginRoot: join(root, "plugins", "pipeline-core") });
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "implementing");
  assert.match(payload.nextAction.guidance, /not a lifecycle runtime entrypoint/u);
  assert.match(payload.nextAction.guidance, /absolute pluginRoot/u);
  assert.doesNotMatch(payload.nextAction.guidance, /node .*plugins\/pipeline-core\/scripts\/push-init\.mjs/u);
});

test("implementing next-action also asks for the submitter when local Git config carries none", () => {
  const root = implementingFixture("implementing-push-init-no-by");
  // Deliberately no setLocalGitUserName call: the local Git config carries no user.name.

  const runtimePluginRoot = join(root, "..", "loaded-plugin", "pipeline-core");
  const result = invoke(root, ["inspect"], { runtimePluginRoot });
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "implementing");
  assert.ok(payload.nextAction.guidance.includes("push-init.mjs"));
  assert.ok(payload.nextAction.guidance.includes("<submitter's name>"),
    `guidance must ask for the submitter it cannot derive: ${payload.nextAction.guidance}`);
  assert.ok(payload.nextAction.guidance.includes(join(runtimePluginRoot, "scripts", "push-init.mjs")),
    "the published command must use the loaded runtime root");
  assert.ok(!payload.nextAction.guidance.includes(join(root, "plugins", "pipeline-core", "scripts", "push-init.mjs")),
    "a project source-tree lookalike must never be published as the runtime action");
});

test("draft next-action becomes a runnable submit-plan command once submitter and profile are both derivable", () => {
  const root = freshRoot("both-derivable");
  gitInitRoot(root);
  setLocalGitUserName(root, "Jordan Example");
  applyOnboardingIntakeConsent({ rootDir: root, granted: true, profile: "feature", activate: true });
  assert.equal(run(["set-feature", "--id", "widget", "--plan-path", "specs/widget/prd.md"], { dir: root, now: () => NOW }), 0);

  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "draft");
  assert.equal(payload.nextAction.kind, "command");
  assert.equal(payload.nextAction.executable, process.execPath);
  assert.deepEqual(payload.nextAction.argv, [
    PIPELINE_STATE_SCRIPT_PATH, "submit-plan", "--by", "Jordan Example", "--profile", "feature",
  ]);
  assert.equal(payload.nextAction.mutation, true);
  assert.equal(payload.nextAction.requiresConfirmation, false);

  // Runnable in the sense the guided driver requires (onboarding-init.mjs
  // execs any `kind: "command"` action verbatim): `submit-plan` accepts
  // exactly this flag shape (`--by <name> --profile <epic|feature|mini>`),
  // proven directly against the CLI parser this argv would actually hit --
  // NOT proven by exercising submit-plan's own separate PO-authority/profile-
  // receipt ceremony gate, which is unrelated machinery outside this task's
  // scope (governs whether a submission is authorized, not whether the
  // derived --by/--profile values themselves are well-formed).
  assert.equal(payload.nextAction.argv[1], "submit-plan");
  assert.deepEqual(payload.nextAction.argv.slice(2), ["--by", "Jordan Example", "--profile", "feature"]);
});

test("C28: a draft state whose Continuity still binds an Implementation Result names the decline route, not submit-plan, which would refuse PLAN-SUBMIT-CONTINUITY-BUSY", () => {
  const root = freshRoot("draft-bound-result");
  gitInitRoot(root);
  setLocalGitUserName(root, "Jordan Example");
  applyOnboardingIntakeConsent({ rootDir: root, granted: true, profile: "feature", activate: true });
  assert.equal(run(["set-feature", "--id", "widget", "--plan-path", "specs/widget/prd.md"], { dir: root, now: () => NOW }), 0);
  // The state of the observed failure: the design was reopened (draft) while the Continuity authority still binds the Result.
  const file = resolveStatePath(root); const state = JSON.parse(readFileSync(file, "utf8"));
  state.continuity = { authority: { prd: { path: "specs/widget/prd.md", sha256: "b".repeat(64) }, spec: { path: "specs/widget/spec.md", sha256: "c".repeat(64) }, result: { path: "specs/widget/result.md", sha256: "a".repeat(64) } } };
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "draft");
  assert.notEqual(payload.nextAction?.argv?.[1], "submit-plan", "submit-plan would refuse PLAN-SUBMIT-CONTINUITY-BUSY while the Result is bound");
  assert.equal(payload.nextAction.kind, "repair-required");
  assert.match(JSON.stringify(payload.nextAction), /PLAN-SUBMIT-CONTINUITY-BUSY[\s\S]*--human-decline/u);
});

test("draft next-action stays collect-input asking only for the missing profile when the submitter is derivable", () => {
  const root = freshRoot("profile-missing");
  gitInitRoot(root);
  setLocalGitUserName(root, "Jordan Example");
  // Deliberately no applyOnboardingIntakeConsent call: no intake checkpoint exists.
  assert.equal(run(["set-feature", "--id", "widget", "--plan-path", "specs/widget/prd.md"], { dir: root, now: () => NOW }), 0);

  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.nextAction.kind, "collect-input");
  assert.deepEqual(payload.nextAction.inputs.map((input) => input.name), ["profile"]);
  assert.ok(payload.nextAction.guidance.includes(PIPELINE_STATE_SCRIPT_PATH),
    `guidance must name the resolved absolute script path: ${payload.nextAction.guidance}`);
  assert.ok(payload.nextAction.guidance.includes(process.execPath),
    `guidance must name the resolved interpreter: ${payload.nextAction.guidance}`);
  assert.ok(payload.nextAction.guidance.includes("submit-plan"));
  assert.ok(payload.nextAction.guidance.includes("Jordan Example"),
    `guidance must fill in the value it DID resolve rather than placeholder it too: ${payload.nextAction.guidance}`);
});

test("draft next-action stays collect-input asking only for the missing submitter when the profile is derivable", () => {
  const root = freshRoot("submitter-missing");
  gitInitRoot(root);
  // Deliberately no setLocalGitUserName call: the local Git config carries no user.name.
  applyOnboardingIntakeConsent({ rootDir: root, granted: true, profile: "mini", activate: true });
  assert.equal(run(["set-feature", "--id", "widget", "--plan-path", "specs/widget/prd.md"], { dir: root, now: () => NOW }), 0);

  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.nextAction.kind, "collect-input");
  assert.deepEqual(payload.nextAction.inputs.map((input) => input.name), ["by"]);
  assert.ok(payload.nextAction.guidance.includes(PIPELINE_STATE_SCRIPT_PATH),
    `guidance must name the resolved absolute script path: ${payload.nextAction.guidance}`);
  assert.ok(payload.nextAction.guidance.includes("mini"),
    `guidance must fill in the value it DID resolve rather than placeholder it too: ${payload.nextAction.guidance}`);
});

// NVA-R34-BLINDPUSHPATH: the `PO-PROFILE-RECEIPT-INVALID` precondition
// (backlog/items/2026-08-28-a-blind-session-gets-zero-followable-steps-on-the-feature-and-push-path.md,
// "Progress and the next wall") is now checked BEFORE submit-plan's argv is
// derived, and named honestly rather than left for submit-plan itself to
// fail on undiscoverably. Both outcomes are asserted with a controlled
// `deps.spawn` stub -- real Git worktree/receipt topology is exercised by
// po-gate-authority.test.mjs, not duplicated here.
test("draft next-action offers the profile-receipt repair as a real command when the receipt is not ready and the repair plans cleanly", () => {
  const root = freshRoot("profile-repair-plans");
  gitInitRoot(root);
  setLocalGitUserName(root, "Jordan Example");
  applyOnboardingIntakeConsent({ rootDir: root, granted: true, profile: "feature", activate: true });
  assert.equal(run(["set-feature", "--id", "widget", "--plan-path", "specs/widget/prd.md"], { dir: root, now: () => NOW }), 0);

  const repairApplyAction = {
    executable: process.execPath,
    argv: ["/repair/po-gate-profile-repair.mjs", "apply", "--root", root, "--plan-sha256", "a".repeat(64), "--activate"],
    mutation: true, requiresConfirmation: true, requiresHostBoundary: true,
  };
  const result = invoke(root, ["inspect"], {
    poGateProfile: () => ({ ok: false, code: "PO-PROFILE-RECEIPT-INVALID", reason: "missing", repair: "run the repair" }),
    spawn: () => ({ status: 0, error: null, stdout: JSON.stringify({ applyAction: repairApplyAction }) }),
  });
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.status, "draft");
  // The precondition wins over an otherwise-derivable submit-plan: the
  // published command is the repair, never a submit-plan argv the caller
  // has not been told will fail.
  assert.equal(payload.nextAction.kind, "command");
  assert.deepEqual(payload.nextAction, { kind: "command", ...repairApplyAction });
  assert.ok(!payload.nextAction.argv.some((element) => /^<.*>$/.test(element)),
    "no published argv element may be an unfilled placeholder");
});

test("draft next-action names the profile-receipt precondition explicitly when the repair itself cannot be planned", () => {
  const root = freshRoot("profile-repair-unplannable");
  gitInitRoot(root);
  setLocalGitUserName(root, "Jordan Example");
  applyOnboardingIntakeConsent({ rootDir: root, granted: true, profile: "feature", activate: true });
  assert.equal(run(["set-feature", "--id", "widget", "--plan-path", "specs/widget/prd.md"], { dir: root, now: () => NOW }), 0);

  const result = invoke(root, ["inspect"], {
    poGateProfile: () => ({ ok: false, code: "PO-PROFILE-RECEIPT-INVALID", reason: "the receipt is missing", repair: "Run node .../po-gate-profile-repair.mjs plan --root <root>, then retry." }),
    spawn: () => ({ status: 2, error: null, stdout: "" }),
  });
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.nextAction.kind, "collect-input",
    "an unplannable repair is a genuine stop, never a guessed command");
  assert.equal(payload.nextAction.executable, undefined);
  assert.equal(payload.nextAction.argv, undefined);
  assert.ok(payload.nextAction.guidance.includes("PO-PROFILE-RECEIPT-INVALID"),
    "the precondition's own code must be named, not left for submit-plan to fail on undiscoverably");
  assert.ok(payload.nextAction.guidance.includes("the receipt is missing"));
});

// NVA-CF-MINORPUSH-RETRY: when `poGateProfile()` itself supplies no `repair`
// text at all (its own repair advice unavailable), resolveDraftProfileReceiptAction()
// used to fall back to a hand-assembled template string that echoed the
// resolved absolute project root straight into this machine-consumed JSON --
// describeFailedPostimagePredicates()'s own "never absolute host paths"
// contract, violated. This asserts the fallback now renders through
// copy-safe-command.mjs and never leaks `root` (this test's own absolute
// fixture path) into the guidance text, using an unresolved
// `<project-root>` template slot instead -- exactly the shape `check.repair`
// itself already uses elsewhere (PROFILE_REPAIR in lib/po-gate-authority.mjs).
test("draft next-action's unplannable-repair fallback never leaks the absolute project root, even when the precondition itself supplies no repair text", () => {
  const root = freshRoot("profile-repair-unplannable-no-repair-text");
  gitInitRoot(root);
  setLocalGitUserName(root, "Jordan Example");
  applyOnboardingIntakeConsent({ rootDir: root, granted: true, profile: "feature", activate: true });
  assert.equal(run(["set-feature", "--id", "widget", "--plan-path", "specs/widget/prd.md"], { dir: root, now: () => NOW }), 0);

  const result = invoke(root, ["inspect"], {
    poGateProfile: () => ({ ok: false, code: "PO-PROFILE-AUTHORITY-UNAVAILABLE", reason: "topology is unavailable" }),
    spawn: () => ({ status: 2, error: null, stdout: "" }),
  });
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.nextAction.kind, "collect-input");
  assert.equal(payload.nextAction.executable, undefined);
  assert.equal(payload.nextAction.argv, undefined);
  assert.ok(payload.nextAction.guidance.includes("PO-PROFILE-AUTHORITY-UNAVAILABLE"));
  assert.ok(!payload.nextAction.guidance.includes(root),
    `guidance must never echo the absolute project root: ${payload.nextAction.guidance}`);
  assert.ok(payload.nextAction.guidance.includes("<project-root>"),
    "the rendered fallback command must carry an unresolved template slot, never the real path");
  assert.ok(payload.nextAction.guidance.includes("po-gate-profile-repair.mjs"),
    "the fallback must still name the real repair script, just without the leaked root");
});

test("inspect reports phoenixEpicHistory as null when the field is absent", () => {
  const root = freshRoot("no-phoenix");
  gitInitRoot(root);
  assert.equal(run(["set-feature", "--id", "widget", "--plan-path", "specs/widget/prd.md"], { dir: root, now: () => NOW }), 0);
  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.equal(payload.phoenixEpicHistory, null);
});

test("inspect surfaces a compact phoenixEpicHistory summary when the field is present (RW2-STATEKEY)", () => {
  const root = freshRoot("phoenix");
  gitInitRoot(root);
  assert.equal(run(["set-feature", "--id", "widget", "--plan-path", "specs/widget/prd.md"], { dir: root, now: () => NOW }), 0);
  const statePathValue = resolveStatePath(root);
  const state = JSON.parse(readFileSync(statePathValue, "utf8"));
  state.phoenixEpicHistory = {
    note: "preserved verbatim, historical record only",
    activeFeature: { id: "sprint-phoenix-epic", planPath: "specs/sprint-phoenix-epic/prd_phoenix-epic.md", phase: "implementation" },
    continuity: { schema: "pipeline.continuity.v0", featureId: "sprint-phoenix-epic", revision: 8 },
  };
  writeFileSync(statePathValue, JSON.stringify(state, null, 2) + "\n");
  const beforeBytes = readFileSync(statePathValue, "utf8");

  const result = invoke(root, ["inspect"]);
  assert.equal(result.status, 0, result.err);
  const payload = JSON.parse(result.out);
  assert.deepEqual(payload.phoenixEpicHistory, {
    present: true,
    featureId: "sprint-phoenix-epic",
    continuityRevision: 8,
    note: "preserved verbatim, historical record only",
  });

  // Zero mutation: inspect must not touch the state file even when this field is present.
  const afterBytes = readFileSync(statePathValue, "utf8");
  assert.equal(afterBytes, beforeBytes, "inspect must not mutate the state file");
});

test("--help lists inspect among the accepted commands", () => {
  const root = freshRoot("help");
  const result = invoke(root, ["--help"]);
  assert.equal(result.status, 0, result.err);
  assert.ok(result.out.includes("inspect"), "help output must name the inspect subcommand");
});

test('inspect observes committed-submission source bytes and names sanctioned recovery for PRD or Spec drift without mutation', () => {
  for (const name of ['planPath', 'specPath']) {
    const { root, statePathValue, state } = awaitingApprovalFixture('source-drift-' + name);
    const beforeState = readFileSync(statePathValue), path = join(root, state.planSubmission[name]);
    writeFileSync(path, 'Changed source after submission\n');
    const result = invoke(root, ['inspect']); assert.equal(result.status, 0, result.err);
    const payload = JSON.parse(result.out);
    assert.equal(payload.status, 'draft'); assert.equal(payload.lifecycle.code, 'PLAN-LIFECYCLE-DIGEST-DRIFT');
    assert.equal(payload.planApproved, false);
    const recovery = payload.nextAction.kind === 'command' ? payload.nextAction : payload.nextAction.applyAction;
    assert.equal(recovery.argv[1], 'reopen-design'); assert.equal(recovery.requiresConfirmation, true);
    assert.equal(recovery.mutation, true);
    assert.doesNotMatch(payload.nextActionText, /approve-plan|design-workflow-package/);
    assert.deepEqual(readFileSync(statePathValue), beforeState);
    assert.equal(readFileSync(path, 'utf8'), 'Changed source after submission\n');
  }
});
test('inspect cannot call a missing Plan or Spec current or offer presentation approval', () => {
  for (const name of ['planPath', 'specPath']) {
    const { root, statePathValue, state } = awaitingApprovalFixture('source-missing-' + name);
    const before = readFileSync(statePathValue); unlinkSync(join(root, state.planSubmission[name]));
    const result = invoke(root, ['inspect']); const payload = JSON.parse(result.out);
    assert.equal(payload.lifecycle.code, 'PLAN-LIFECYCLE-DIGEST-DRIFT'); assert.equal(payload.status, 'draft');
    const action = payload.nextAction.kind === 'command' ? payload.nextAction : payload.nextAction.applyAction;
    assert.equal(action.argv[1], 'reopen-design'); assert.equal(action.requiresConfirmation, true);
    assert.deepEqual(readFileSync(statePathValue), before);
  }
});
test('inspect retains awaiting approval only for actual unchanged PRD and Spec bytes', () => {
  const { root, statePathValue } = awaitingApprovalFixture('source-observed-current');
  const before = readFileSync(statePathValue); const result = invoke(root, ['inspect']); const payload = JSON.parse(result.out);
  assert.equal(payload.lifecycle.code, 'PLAN-LIFECYCLE-CURRENT'); assert.equal(payload.status, 'awaiting-approval');
  assert.equal(payload.planApproved, false); assert.deepEqual(readFileSync(statePathValue), before);
});

test('GF16-11 PART A: enter-implementation admission, draft refusal, orchestration, nextCommit receipt, and idempotency', async () => {
  const { isSanctionedLifecycleCommand } = await import('../lib/guard/command-catalogue.mjs');
  const { existsSync } = await import('node:fs');
  const draftRoot = freshRoot('enter-impl-draft');
  gitInitRoot(draftRoot);
  assert.equal(run(['set-feature', '--id', 'widget', '--plan-path', 'specs/widget/prd.md'], { dir: draftRoot, now: () => NOW }), 0);
  assert.equal(isSanctionedLifecycleCommand(`node '${PIPELINE_STATE_SCRIPT_PATH}' enter-implementation`, draftRoot), true);
  assert.equal(isSanctionedLifecycleCommand(`node '${PIPELINE_STATE_SCRIPT_PATH}' enter-implementation --verify-command 'node --test'`, draftRoot), true);
  assert.equal(isSanctionedLifecycleCommand(`node '${PIPELINE_STATE_SCRIPT_PATH}' enter-implementation --bogus`, draftRoot), false);
  const refused = invoke(draftRoot, ['enter-implementation']);
  assert.notEqual(refused.status, 0, 'enter-implementation must refuse before plan approval');
  assert.equal(JSON.parse(readFileSync(resolveStatePath(draftRoot), 'utf8')).activeFeature.phase, 'design');

  const root = approvedFixture('enter-impl-ok', 'node --test');
  gitInitRoot(root);
  setLocalGitUserName(root, 'Test');
  spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['commit', '-qm', 'init'], { cwd: root });
  let archPhase = 'materialization-required';
  let materializedCalls = 0;
  const origConsoleLog = console.log;
  const readiness = () => ({ status: archPhase });
  // Step 1-4 orchestration: when ready, transitions phase -> implementation, creates push-threat-model, and emits single nextCommit receipt
  archPhase = 'ready';
  const res = invoke(root, ['enter-implementation'], { architectureEntryReadiness: readiness });
  console.log = origConsoleLog;
  assert.equal(res.status, 0, `${res.err}\n${res.out}`);
  const receipt = JSON.parse(res.out.trim().split('\n').pop());
  assert.equal(receipt.schema, 'pipeline.enter-implementation.v1');
  assert.equal(receipt.phase, 'implementation');
  assert.equal(JSON.parse(readFileSync(resolveStatePath(root), 'utf8')).activeFeature.phase, 'implementation');
  assert.equal(existsSync(join(root, 'project/push-threat-model.md')), true);
  assert.ok(receipt.nextCommit && Array.isArray(receipt.nextCommit.steps) && receipt.nextCommit.steps.length > 0, JSON.stringify(receipt));
  assert.equal(receipt.nextCommit.steps.some((s) => s.includes('commit-pipeline-owned.mjs')), false, 'must avoid CPO-FOREIGN-CHANGES on docs/state.md');
  assert.ok(receipt.nextCommit.paths.includes('project/push-threat-model.md') && receipt.nextCommit.paths.includes('project/pipeline-state.json'));

  const rerun = invoke(root, ['enter-implementation'], { architectureEntryReadiness: readiness });
  assert.equal(rerun.status, 0, rerun.err);
  const rerunReceipt = JSON.parse(rerun.out.trim().split('\n').pop());
  assert.equal(rerunReceipt.phase, 'implementation');
  assert.equal(materializedCalls, 0);
});

test('GF16-11 PART B: inspect compacts stdout > 16384 bytes to scratch/pipeline-state-inspect-details.json and supports --full-output', async () => {
  const { isSanctionedLifecycleCommand } = await import('../lib/guard/command-catalogue.mjs');
  const root = approvedFixture('inspect-compact', 'node --test');
  assert.equal(isSanctionedLifecycleCommand(`node '${PIPELINE_STATE_SCRIPT_PATH}' inspect --full-output`, root), true);
  const statePath = resolveStatePath(root);
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  const hugeVerify = `node --test # ${'x'.repeat(18000)}`;
  writeFileSync(join(root, 'project', 'pipeline.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(root, 'project', 'pipeline.json'), 'utf8')), verify: hugeVerify }, null, 2));
  writeFileSync(statePath, JSON.stringify({ ...state, activeFeature: { ...state.activeFeature, planPath: `specs/f-${'a'.repeat(17000)}/prd.md` } }, null, 2));
  const readyArch = { architectureEntryReadiness: () => ({ status: 'ready' }) };

  const compactRes = invoke(root, ['inspect'], readyArch);
  assert.equal(compactRes.status, 0, compactRes.err);
  assert.ok(Buffer.byteLength(compactRes.out, 'utf8') <= 4096, `compact stdout was ${Buffer.byteLength(compactRes.out, 'utf8')} bytes`);
  const compact = JSON.parse(compactRes.out);
  assert.equal(compact.schema, 'pipeline.inspect.v1');
  assert.equal(compact.compact, true);
  assert.equal(compact.detailsPath, 'scratch/pipeline-state-inspect-details.json');
  for (const key of ['activeFeature', 'phase', 'planApproved', 'profile', 'approvalMode', 'pendingSignatures', 'nextAction', 'blockers', 'warnings']) {
    assert.ok(Object.hasOwn(compact, key), `missing compact key: ${key}`);
  }
  const details = JSON.parse(readFileSync(join(root, compact.detailsPath), 'utf8'));
  assert.equal(details.schema, 'pipeline.inspect.v1');
  assert.ok(typeof details.nextActionText === 'string');

  const fullRes = invoke(root, ['inspect', '--full-output'], readyArch);
  assert.equal(fullRes.status, 0, fullRes.err);
  assert.ok(Buffer.byteLength(fullRes.out, 'utf8') > 16384, '--full-output must emit full payload inline');
  const full = JSON.parse(fullRes.out);
  assert.equal(Object.hasOwn(full, 'compact'), false);
  assert.ok(typeof full.nextActionText === 'string');
});

test('GF16-35: Vertical-Slice-Gate (DBG-VERTICAL-SLICE-FIRST) is documented identically as technical sequencing, not a PO gate', () => {
  const dc = readFileSync(fileURLToPath(new URL('../skills/pipeline-start/references/design-course.md', import.meta.url)), 'utf8');
  const ic = readFileSync(fileURLToPath(new URL('../skills/pipeline-start/references/implementation-continuation.md', import.meta.url)), 'utf8');
  for (const [label, text] of [['design-course.md', dc], ['implementation-continuation.md', ic]]) {
    assert.match(text, /DBG-VERTICAL-SLICE-FIRST/u, `${label} must name DBG-VERTICAL-SLICE-FIRST`);
    assert.match(text, /Vertical-Slice-Gate/iu, `${label} must name Vertical-Slice-Gate`);
    assert.match(text, /not a (?:separate )?(?:human )?PO (?:approval )?gate/iu, `${label} must clarify it is not a PO gate`);
    assert.match(text, /Claude.*Codex.*Antigravity|all runners/iu, `${label} must align semantics across runners`);
  }
});

test('C115 F-12b: pipeline-state inspect admits optional --root <root|.> and --full-output in guard and CLI, refusing foreign/malformed flags', async () => {
  const { sanctionedPipelineStateArgs } = await import('../lib/guard/sanctioned-args-scripts.mjs');
  const root = approvedFixture('inspect-root-flag', 'node --test');
  const otherCwd = freshRoot('inspect-other-cwd');
  for (const okArgs of [
    ['inspect'],
    ['inspect', '--full-output'],
    ['inspect', '--root', root],
    ['inspect', '--root', '.'],
    ['inspect', '--root', root, '--full-output'],
    ['inspect', '--full-output', '--root', root],
  ]) {
    assert.equal(sanctionedPipelineStateArgs(okArgs, root), true, `guard must admit: ${okArgs.join(' ')}`);
  }
  for (const badArgs of [
    ['inspect', '--root', otherCwd],
    ['inspect', '--root'],
    ['inspect', '--root', '--full-output'],
    ['inspect', '--root', root, '--root', root],
    ['inspect', '--full-output', '--full-output'],
    ['inspect', '--unknown'],
  ]) {
    assert.equal(sanctionedPipelineStateArgs(badArgs, root), false, `guard must refuse: ${badArgs.join(' ')}`);
  }
  const readyArch = { architectureEntryReadiness: () => ({ status: 'ready' }) };
  const fromOtherCwd = invoke(otherCwd, ['inspect', '--root', root], readyArch);
  assert.equal(fromOtherCwd.status, 0, fromOtherCwd.err);
  assert.equal(JSON.parse(fromOtherCwd.out).activeFeature?.id, 'widget');
  const withFull = invoke(otherCwd, ['inspect', '--full-output', '--root', root], readyArch);
  assert.equal(withFull.status, 0, withFull.err);
  assert.equal(JSON.parse(withFull.out).activeFeature?.id, 'widget');
  for (const badCli of [
    ['inspect', '--root'],
    ['inspect', '--root', '--full-output', root],
    ['inspect', '--root', ''],
    ['inspect', '--root', root, '--root', root],
    ['inspect', '--full-output', '--full-output'],
    ['inspect', '--bogus'],
  ]) {
    const res = invoke(root, badCli, readyArch);
    assert.equal(res.status, 2, `CLI must refuse: ${badCli.join(' ')}`);
  }
});
