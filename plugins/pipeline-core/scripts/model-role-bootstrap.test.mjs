// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import nodeTest from "node:test";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registeredFunctionalTaskRoutes } from "../lib/model-role-route-source.mjs";
import { registeredModelFamilyTaskRoutes } from "../lib/model-family-route-source.mjs";
import * as modelRoleBootstrap from "./model-role-bootstrap.mjs";
import { modelRoleBootstrapCliResult, modelRoleBootstrapExitCode,
  observeAgyModelRoleHookSession, runModelRoleBootstrap,
  prepareFamilyBootstrapProjection,
  modelRoleBootstrapAttendedAction, modelRoleBootstrapTerminalIdentity,
  runModelRoleBootstrapTransport, modelRoleBootstrapFailureFromError, createModelRoleBootstrapQuestion } from "./model-role-bootstrap.mjs";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";

const cases = [];
function test(name, run) { cases.push({ id: `MRB${String(cases.length + 1).padStart(2, "0")}`, name, run }); }
const routeSource = registeredFunctionalTaskRoutes();
const selected = (route) => `model-${route.runner}-${route.role}-${route.effort}`;
const approvedPolicies = routeSource.configuredRoutes.map((route) => ({
  runner: route.runner, role: route.role, effort: route.effort,
  policy: { schema: "pipeline.model-role-policy.v1", runner: route.runner,
    role: route.role, approved: [{ modelId: selected(route), rank: 1,
      efforts: [route.effort], compatibilityEvidenceSha256: "a".repeat(64) }] },
}));
const observations = routeSource.configuredRoutes.map((route) => ({
  runner: route.runner, role: route.role, effort: route.effort,
  ok: true, assurance: route.runner === "claude"
    ? "host-observed-single-call-not-provider-attested" : "installed-host-observed",
  availableModelIds: [selected(route)],
}));
function fixture(overrides = {}) {
  const rows = new Map();
  let modelCalls = 0;
  const store = { inspect: (id) => ({ ok: true, status: rows.has(id) ? "present" : "absent" }),
    read: (id) => ({ ok: rows.has(id), ...rows.get(id) }),
    latest: (exclude) => {
      const entry = [...rows.entries()].filter(([id]) => id !== exclude).at(-1);
      return { ok: true, sessionId: entry?.[0] ?? null, receipts: entry?.[1].receipts ?? [] };
    },
    persist: (value) => { rows.set(value.sessionId, value); return { ok: true }; } };
  const input = { rootDir: "/repo", runner: "codex",
    env: { CODEX_SESSION_ID: "session-1", CODEX_THREAD_ID: "session-1" },
    familyInvocationEntry: { observeActivation: () => ({ ok: true, status: "inactive" }) },
    routeSource, readGitState: () => ({ candidateCommit: "b".repeat(40), commonDir: "/repo/.git" }),
    readApprovedPolicy: () => ({ ok: true, approvedPolicies }),
    collectObservations: async ({ routeSource: scoped }) => { modelCalls += 1;
      return { ok: true, observations: observations.filter((entry) =>
        scoped.configuredRoutes.some((route) => route.runner === entry.runner
          && route.role === entry.role && route.effort === entry.effort)) }; },
    makeStore: () => store, now: () => "2026-09-26T12:00:00.000Z", ...overrides };
  return { input, rows, get modelCalls() { return modelCalls; } };
}

test("new host session presents the exact mapping before publishing", async () => {
  const f = fixture();
  const pending = await runModelRoleBootstrap(f.input);
  assert.equal(pending.code, "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED");
  assert.equal(f.rows.size, 0);
  assert.equal(pending.readback.mappings.length,
    routeSource.configuredRoutes.filter((route) => route.runner === "codex").length);
  const ready = await runModelRoleBootstrap({ ...f.input, confirm: async (readback) => {
    assert.equal(readback.readbackSha256, pending.readback.readbackSha256);
    return true;
  } });
  assert.equal(ready.ok, true);
  assert.equal(f.rows.size, 1);
  const reused = await runModelRoleBootstrap(f.input);
  assert.equal(reused.code, "MODEL-ROLE-BOOTSTRAP-REUSED");
  assert.equal(f.modelCalls, 2, "the reused session performs no third catalogue observation");
});

test("a later unchanged mapping is admitted without a second human confirmation", async () => {
  const f = fixture();
  assert.equal((await runModelRoleBootstrap({ ...f.input, confirm: async () => true })).ok, true);
  const next = await runModelRoleBootstrap({ ...f.input,
    env: { CODEX_THREAD_ID: "session-2" }, now: () => "2026-09-26T12:01:00.000Z" });
  assert.equal(next.ok, true);
  assert.equal(next.readback.acknowledgementRequired, false);
});

test("missing policy offers read-only exact-model discovery, while an invalid session ID fails before probes", async () => {
  const f = fixture({ readApprovedPolicy: () => ({ ok: false, code: "unsigned" }) });
  const missingPolicy = await runModelRoleBootstrap(f.input);
  assert.equal(missingPolicy.code, "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED");
  const fallback = modelRoleBootstrapCliResult(missingPolicy);
  assert.equal(fallback.fallback, "legacy-v3");
  assert.equal(fallback.lifecycleImpact, "none");
  assert.equal(modelRoleBootstrapExitCode(fallback), 0);
  const invalidSource = modelRoleBootstrapCliResult({ ok: false,
    code: "MODEL-ROLE-BOOTSTRAP-SOURCE" });
  assert.equal(invalidSource.fallback, "legacy-v3");
  assert.equal(invalidSource.lifecycleImpact, "none");
  assert.equal(modelRoleBootstrapExitCode(invalidSource), 0);
  assert.equal(missingPolicy.baseline.length,
    routeSource.configuredRoutes.filter((route) => route.runner === "codex").length);
  assert.ok(missingPolicy.baseline.some((entry) => entry.disposition
    === "v3-assignment-approved-compatibility-required"));
  assert.equal(missingPolicy.baseline.some((entry) => entry.runner !== "codex"), false);
  assert.equal(f.modelCalls, 1);
  assert.ok(missingPolicy.observedModelIds.length > 0);
  assert.equal(f.rows.size, 0);
  assert.equal((await runModelRoleBootstrap({ ...f.input, env: {
    CODEX_SESSION_ID: "one", CODEX_THREAD_ID: "two" } })).code,
  "MODEL-ROLE-SESSION-IDENTITY-CONFLICT");
  assert.equal(f.modelCalls, 1);
});

test("an unsafe existing receipt and rejected human confirmation cannot launch or publish", async () => {
  const f = fixture({ confirm: async () => false });
  assert.equal((await runModelRoleBootstrap(f.input)).code, "MODEL-ROLE-BOOTSTRAP-NOT-CONFIRMED");
  assert.equal(f.rows.size, 0);
  f.rows.set("session-1", { ok: false });
  assert.equal((await runModelRoleBootstrap(f.input)).code, "MODEL-ROLE-BOOTSTRAP-STORE-UNAVAILABLE");
});

test("one installed runner needs no catalogue or account access for the other two", async () => {
  const f = fixture({ collectObservations: async ({ routeSource: scoped }) => {
    assert.ok(scoped.configuredRoutes.length > 0);
    assert.ok(scoped.configuredRoutes.every((route) => route.runner === "codex"));
    return { ok: true, observations: observations.filter((entry) => entry.runner === "codex") };
  } });
  const pending = await runModelRoleBootstrap(f.input);
  assert.equal(pending.code, "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED");
  assert.ok(pending.readback.mappings.every((entry) => entry.runner === "codex"));
});

test("Claude-only bootstrap admits its exact approved routes without the other runners", async () => {
  const f = fixture({ runner: "claude", env: { CLAUDE_CODE_SESSION_ID: "claude-session-1" },
    collectObservations: async ({ routeSource: scoped }) => {
      assert.ok(scoped.configuredRoutes.length > 0);
      assert.ok(scoped.configuredRoutes.every((route) => route.runner === "claude"));
      return { ok: true, observations: observations.filter((entry) => entry.runner === "claude") };
    } });
  const ready = await runModelRoleBootstrap({ ...f.input, confirm: async () => true });
  assert.equal(ready.ok, true);
  assert.ok(ready.readback.mappings.every((entry) => entry.runner === "claude"));
  assert.ok(f.rows.get("claude-session-1").receipts.every((entry) => entry.runner === "claude"));
});

test("PO-approved exact V3 selectors need host compatibility but no duplicate policy signature", async () => {
  const f = fixture({ readApprovedPolicy: () => ({ ok: false, code: "absent" }),
    collectObservations: async ({ routeSource: scoped }) => ({ ok: true,
      observations: scoped.configuredRoutes.map((route) => ({ runner: route.runner,
        role: route.role, effort: route.effort, ok: true,
        assurance: "installed-host-observed", availableModelIds: [route.selector.value] })) }) });
  const pending = await runModelRoleBootstrap(f.input);
  assert.equal(pending.code, "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED");
  assert.equal(f.rows.size, 0);
  const ready = await runModelRoleBootstrap({ ...f.input, confirm: async () => true });
  assert.equal(ready.ok, true);
  assert.equal(f.rows.get("session-1").authority.mode, "v3-baseline");
  assert.equal(f.rows.get("session-1").receipts.every((receipt) =>
    routeSource.configuredRoutes.some((route) => route.runner === "codex"
      && route.role === receipt.role && route.effort === receipt.effort
      && route.selector.value === receipt.modelId)), true);
});

test("Claude alias discovery cannot bypass approval of its exact resolved ID", async () => {
  const f = fixture({ runner: "claude", env: { CLAUDE_CODE_SESSION_ID: "claude-session-1" },
    readApprovedPolicy: () => ({ ok: false, code: "absent" }),
    collectObservations: async ({ routeSource: scoped }) => ({ ok: true,
      observations: scoped.configuredRoutes.map((route) => ({
        runner: route.runner, role: route.role, effort: route.effort, ok: true,
        assurance: "host-observed-single-call-not-provider-attested",
        availableModelIds: [`exact-${route.selector.value}`],
      })) }) });
  const result = await runModelRoleBootstrap(f.input);
  assert.equal(result.code, "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED");
  assert.equal(result.baselineCode, "MODEL-ROLE-V3-BASELINE-ALIAS-NEEDS-EXACT-APPROVAL");
  assert.equal(f.rows.size, 0);
});

test("Antigravity-only bootstrap uses its host hook identity and never needs another runner", async () => {
  const f = fixture({ runner: "antigravity", env: {}, hostHookSessionId: "agy-session-1",
    collectObservations: async ({ routeSource: scoped }) => {
      assert.ok(scoped.configuredRoutes.length > 0);
      assert.ok(scoped.configuredRoutes.every((route) => route.runner === "antigravity"));
      return { ok: true, observations: observations.filter((entry) => entry.runner === "antigravity") };
    } });
  const pending = await runModelRoleBootstrap(f.input);
  assert.equal(pending.code, "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED");
  assert.ok(pending.readback.mappings.every((entry) => entry.runner === "antigravity"));
  const ready = await runModelRoleBootstrap({ ...f.input, confirm: async () => true });
  assert.equal(ready.ok, true);
  assert.ok(f.rows.has("agy-session-1"));
});

test("Antigravity CLI accepts only the exact fresh hook-session lock of this plugin version", () => {
  const rootDir = mkdtempSync(join(tmpdir(), "model-role-agy-hook-"));
  const pluginRoot = join(rootDir, "plugin");
  const sessionDir = join(rootDir, ".git", "agent-pipeline", "run", "session-agy-1");
  try {
    mkdirSync(pluginRoot);
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(join(pluginRoot, "plugin.json"), JSON.stringify({ version: "0.7.0-test" }));
    const lock = join(sessionDir, "requires-bootstrap.lock");
    writeFileSync(lock, JSON.stringify({ locked: true, version: "0.7.0-test" }));
    // Use the observed file timestamp, not a racing wall-clock sample. Some
    // filesystems round mtime forward and make an immediately fresh lock look
    // spuriously "from the future" to this exact-window test.
    const nowEpochMs = statSync(lock).mtimeMs + 1;
    const input = { rootDir, pluginRoot, sessionId: "agy-1", nowEpochMs };
    assert.equal(observeAgyModelRoleHookSession(input).ok, true);
    assert.equal(observeAgyModelRoleHookSession({ ...input, sessionId: "other" }).ok, false);
    assert.equal(observeAgyModelRoleHookSession({ ...input, sessionId: "../escape" }).ok, false);
    assert.equal(observeAgyModelRoleHookSession({ ...input,
      nowEpochMs: nowEpochMs + 31 * 60 * 1000 }).ok, false);
    writeFileSync(lock, JSON.stringify({ locked: true, version: "old-build" }));
    const staleHook = observeAgyModelRoleHookSession(input);
    assert.equal(staleHook.ok, false);
    const diagnostic = modelRoleBootstrapCliResult(staleHook);
    assert.equal(diagnostic.fallback, "legacy-v3");
    assert.equal(modelRoleBootstrapExitCode(diagnostic), 0);
    rmSync(lock);
    symlinkSync(join(pluginRoot, "plugin.json"), lock);
    assert.equal(observeAgyModelRoleHookSession(input).ok, false);
  } finally { rmSync(rootDir, { recursive: true, force: true }); }
});

test("wrong attended input explains the exact digest without publishing a confirmation", async () => {
  const f = fixture(), output = [];
  let questions = 0;
  const result = await runModelRoleBootstrapTransport({ ...f.input, bootstrapOptions: f.input,
    interactive: true, write: (text) => output.push(text), question: async (prompt) => {
      questions += 1;
      assert.match(prompt, /Paste this exact 64-character mapping digest to confirm: [a-f0-9]{64}\nDigest: /u);
      return "Confirm";
    } });
  assert.equal(result.code, "MODEL-ROLE-BOOTSTRAP-NOT-CONFIRMED");
  assert.equal(questions, 1);
  assert.equal(f.rows.size, 0);
  assert.ok(output.some((text) => text.includes("input must match the exact 64-character digest")));
  assert.ok(output.some((text) => text.includes(`Expected digest: ${result.readback.readbackSha256}`)));
  assert.ok(output.some((text) => text.includes("If this terminal closes before you see a result")));
  assert.ok(output.some((text) => text.includes(result.attendedAction.text)));
  assert.match(result.retryGuidance, /current displayed digest/u);
  assert.equal(result.fallback, "legacy-v3");
  assert.equal(modelRoleBootstrapExitCode(result), 0);
});

test("exact attended input admits once and unchanged transport reuse preserves all seven receipts", async () => {
  const f = fixture();
  let questions = 0;
  const output = [];
  const ready = await runModelRoleBootstrapTransport({ ...f.input, bootstrapOptions: f.input,
    interactive: true, write: (text) => output.push(text), question: async (prompt) => {
      questions += 1;
      return ` ${prompt.match(/[a-f0-9]{64}/u)[0]} `;
    } });
  assert.equal(ready.code, "MODEL-ROLE-BOOTSTRAP-READY");
  assert.ok(output.some((text) => text.includes("MODEL-ROLE-BOOTSTRAP-REUSED confirms the recorded mapping")));
  const held = structuredClone(f.rows.get("session-1"));
  assert.equal(held.receipts.length, 7);
  const reused = await runModelRoleBootstrapTransport({ ...f.input, bootstrapOptions: f.input,
    interactive: false, question: async () => { throw Error("must not ask again"); } });
  assert.equal(reused.code, "MODEL-ROLE-BOOTSTRAP-REUSED");
  assert.deepEqual(reused.receipts, held.receipts);
  assert.equal(reused.readbackSha256, held.admission.readbackSha256);
  assert.equal(reused.attendedAction, undefined);
  assert.equal(questions, 1);
  assert.equal(f.modelCalls, 1);
});

test("noninteractive guidance binds the observed session, current loaded script and exact runner/root", async () => {
  const f = fixture({ rootDir: "/repo with spaces", env: { CODEX_THREAD_ID: "observed-session-42" } });
  const output = [];
  const result = await runModelRoleBootstrapTransport({ ...f.input, bootstrapOptions: f.input,
    interactive: false, write: (text) => output.push(text), question: async () => {
      throw Error("noninteractive transport must not ask");
    } });
  assert.equal(result.code, "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED");
  assert.equal(result.attendedAction.sessionId, "observed-session-42");
  assert.equal(result.attendedAction.executable, process.execPath);
  assert.deepEqual(result.attendedAction.argv, [fileURLToPath(new URL("./model-role-bootstrap.mjs", import.meta.url)),
    "--repo-root", f.input.rootDir, "--runner", "codex", "--host-session-id", "observed-session-42"]);
  assert.ok(output.some((text) => text.includes(result.attendedAction.text)));
  assert.match(result.retryGuidance, /READY means recorded, REUSED means already recorded/u);
  assert.ok(result.attendedAction.text.split("\n").every((line) => line.length <= 72));
  assert.equal(f.rows.size, 0);
  assert.equal(result.fallback, "legacy-v3");
  assert.equal(result.lifecycleImpact, "none");
  const missing = fixture({ env: {} });
  const unavailable = await runModelRoleBootstrapTransport({ ...missing.input, bootstrapOptions: missing.input });
  assert.equal(unavailable.code, "MODEL-ROLE-SESSION-IDENTITY-UNAVAILABLE");
  assert.equal(unavailable.attendedAction, undefined);
  assert.equal(missing.modelCalls, 0);
});

test("attended action survives literal shell metacharacters through the shared copy-safe renderer", () => {
  const scratchRoot = resolve("scratch");
  mkdirSync(scratchRoot, { recursive: true });
  const temporary = mkdtempSync(join(scratchRoot, "model-bootstrap-transport-"));
  try {
    const scriptPath = join(temporary, "observed '$` script.mjs");
    writeFileSync(scriptPath, "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");
    const rootDir = join(temporary, "project '$` $(never-run)");
    const action = modelRoleBootstrapAttendedAction({ rootDir, runner: "codex",
      sessionId: "observed-session", scriptPath });
    const captured = execFileSync("bash", ["-c", action.copyCommand.posix], { encoding: "utf8" });
    assert.deepEqual(JSON.parse(captured), ["--repo-root", rootDir, "--runner", "codex",
      "--host-session-id", "observed-session"]);
  } finally { rmSync(temporary, { recursive: true, force: true }); }
});

test("transferred identity needs an attended terminal and cannot replace conflicting ambient identity", async () => {
  assert.equal(modelRoleBootstrapTerminalIdentity({ runner: "codex", env: {},
    hostHookSessionId: "observed", interactive: false }).code, "MODEL-ROLE-ATTENDED-SESSION-REQUIRES-TERMINAL");
  assert.equal(modelRoleBootstrapTerminalIdentity({ runner: "codex", env: { CODEX_THREAD_ID: "other" },
    hostHookSessionId: "observed", interactive: true }).code, "MODEL-ROLE-SESSION-IDENTITY-CONFLICT");
  assert.equal(modelRoleBootstrapTerminalIdentity({ runner: "codex", env: {},
    hostHookSessionId: "../invented", interactive: true }).ok, false);
  const f = fixture({ env: {} });
  const ready = await runModelRoleBootstrapTransport({ ...f.input, bootstrapOptions: f.input,
    hostHookSessionId: "observed", interactive: true,
    question: async (prompt) => prompt.match(/[a-f0-9]{64}/u)[0] });
  assert.equal(ready.ok, true);
  assert.equal(f.rows.has("observed"), true);
  assert.equal(f.rows.has("session-1"), false);
  const scriptPath = fileURLToPath(new URL("./model-role-bootstrap.mjs", import.meta.url));
  const child = JSON.parse(execFileSync(process.execPath, [scriptPath, "--repo-root", process.cwd(),
    "--runner", "codex", "--host-session-id", "observed"], { encoding: "utf8" }));
  assert.equal(child.code, "MODEL-ROLE-ATTENDED-SESSION-REQUIRES-TERMINAL");
  assert.equal(child.fallback, "legacy-v3");
  assert.equal(child.lifecycleImpact, "none");
});

test("a previous proposal digest cannot confirm a changed mapping in the same session", async () => {
  const f = fixture();
  const prior = await runModelRoleBootstrap(f.input);
  const changedPolicies = structuredClone(approvedPolicies);
  for (const entry of changedPolicies) if (entry.runner === "codex") entry.policy.approved[0].modelId += "-changed";
  const changed = { ...f.input, readApprovedPolicy: () => ({ ok: true, approvedPolicies: changedPolicies }),
    collectObservations: async () => ({ ok: true, observations: observations.filter((entry) => entry.runner === "codex")
      .map((entry) => ({ ...entry, availableModelIds: entry.availableModelIds.map((id) => id + "-changed") })) }) };
  const rejected = await runModelRoleBootstrapTransport({ ...changed, bootstrapOptions: changed,
    interactive: true, question: async () => prior.readback.readbackSha256 });
  assert.equal(rejected.code, "MODEL-ROLE-BOOTSTRAP-NOT-CONFIRMED");
  assert.notEqual(rejected.readback.readbackSha256, prior.readback.readbackSha256);
  assert.equal(f.rows.size, 0);
});

test("active family bootstrap prepares every launchable installed-runner task without confirmation", async () => {
  const routes = registeredModelFamilyTaskRoutes();
  const prepared = [];
  const familyInvocationEntry = { observeActivation: () => ({ ok: true, status: "active" }),
    prepareModelFamilyInvocation: async (input) => { prepared.push(input); return { ok: true,
      value: { receipt: Object.freeze({ invocationId: input.invocationId, taskRoute: input.taskRoute }) } }; } };
  let confirmations = 0;
  const f = fixture({ familyInvocationEntry, familyRouteSource: routes,
    readGitState: () => ({ candidateCommit: "b".repeat(40), candidateTree: "c".repeat(40), commonDir: "/repo/.git" }) });
  const result = await runModelRoleBootstrap({ ...f.input, confirm: async () => { confirmations += 1; return true; } });
  assert.equal(result.ok, true, result.code);
  assert.equal(result.family, true);
  assert.equal(result.receipts.length, 15);
  assert.equal(prepared.length, 15);
  assert.equal(new Set(prepared.map((item) => item.invocationId)).size, 15);
  assert.equal(prepared.every((item) => item.kind === "bootstrap"), true);
  assert.equal(confirmations, 0);
  assert.equal(f.modelCalls, 0);
  assert.equal(f.rows.size, 0);
});

test("active family bootstrap failure cannot expose legacy fallback or partial slot success", async () => {
  const calls = [];
  const familyInvocationEntry = { observeActivation: () => ({ ok: true, status: "active" }),
    prepareModelFamilyInvocation: async (input) => { calls.push(input); return calls.length === 3
      ? { ok: false, code: "CURRENT_EFFORT_UNAVAILABLE" }
      : { ok: true, value: { receipt: { invocationId: input.invocationId } } }; } };
  const f = fixture({ familyInvocationEntry,
    readGitState: () => ({ candidateCommit: "b".repeat(40), candidateTree: "c".repeat(40), commonDir: "/repo/.git" }) });
  const result = await runModelRoleBootstrap(f.input);
  const cli = modelRoleBootstrapCliResult(result);
  assert.equal(cli.ok, false);
  assert.equal(cli.code, "CURRENT_EFFORT_UNAVAILABLE");
  assert.equal(cli.fallbackForbidden, true);
  assert.equal(Object.hasOwn(cli, "fallback"), false);
  assert.equal(calls.length, 3);
  assert.equal(f.modelCalls, 0);
});

test("family bootstrap projection does not silently omit an unavailable task preparation", async () => {
  const familyRouteSource = registeredModelFamilyTaskRoutes();
  let calls = 0;
  const result = await prepareFamilyBootstrapProjection({ familyInvocationEntry: {
    prepareModelFamilyInvocation: async (input) => ++calls === 4 ? { ok: false, code: "ADAPTER_CONTRACT_UNQUALIFIED" }
      : { ok: true, value: { receipt: { taskRoute: input.taskRoute } } },
  }, familyRouteSource, runner: "codex", sessionId: "session-1",
  candidateCommit: "b".repeat(40), candidateTree: "c".repeat(40), makeInvocationId: () => `id-${calls + 1}` });
  assert.equal(result.ok, false);
  assert.equal(result.code, "ADAPTER_CONTRACT_UNQUALIFIED");
  assert.equal(calls, 4);
  assert.equal(Object.hasOwn(result, "receipts"), false);
});

// C68 S1: a REAL `git worktree add` checkout has a pointer-file `.git`; the hook lock the Antigravity CLI observes is written under the
// Git common directory of the primary checkout, so a worktree resolves the same private root as the primary checkout.
test("Antigravity CLI observes the hook lock of the primary checkout from a Git worktree (C68-S1 d)", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "model-role-agy-worktree-")));
  const primary = join(base, "primary");
  const worktree = join(base, "worktree");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args],
    { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  try {
    mkdirSync(primary);
    git(primary, "init", "-q");
    git(primary, "commit", "--allow-empty", "-q", "-m", "base");
    git(primary, "worktree", "add", "-q", "--detach", worktree);
    assert.equal(lstatSync(join(worktree, ".git")).isFile(), true, "the fixture is a real worktree: .git is a pointer file");
    const pluginRoot = join(base, "plugin");
    mkdirSync(pluginRoot);
    writeFileSync(join(pluginRoot, "plugin.json"), JSON.stringify({ version: "0.7.0-test" }));
    const sessionDir = join(primary, ".git", "agent-pipeline", "run", "session-agy-wt");
    mkdirSync(sessionDir, { recursive: true });
    const lock = join(sessionDir, "requires-bootstrap.lock");
    writeFileSync(lock, JSON.stringify({ locked: true, version: "0.7.0-test" }));
    const nowEpochMs = statSync(lock).mtimeMs + 1;
    const input = { pluginRoot, sessionId: "agy-wt", nowEpochMs };
    assert.equal(observeAgyModelRoleHookSession({ ...input, rootDir: primary }).ok, true, "the primary checkout observes its lock");
    assert.equal(observeAgyModelRoleHookSession({ ...input, rootDir: worktree }).ok, true, "the worktree resolves the same private root");
    assert.equal(observeAgyModelRoleHookSession({ ...input, rootDir: worktree, sessionId: "other" }).ok, false, "another session stays unobserved");
    assert.equal(observeAgyModelRoleHookSession({ ...input, rootDir: worktree, nowEpochMs: nowEpochMs + 31 * 60 * 1000 }).ok, false, "a stale lock stays unobserved");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// C72B-X1-A: a Codex native child carries the coordinator's ROOT session id and its OWN thread id; only the child role may bind it.
test("a Codex child role with a root session id and its own thread id binds the thread key and records the parent; the coordinator stays in conflict", async () => {
  const differing = { CODEX_SESSION_ID: "root-session-1", CODEX_THREAD_ID: "child-thread-2" };
  const refused = fixture({ env: differing });
  for (const role of [undefined, "elephant"]) {
    assert.equal((await runModelRoleBootstrap({ ...refused.input, role })).code, "MODEL-ROLE-SESSION-IDENTITY-CONFLICT", String(role));
  }
  assert.equal(refused.modelCalls, 0, "a refused identity performs no catalogue observation");
  for (const role of ["goldfish", "critic"]) {
    const f = fixture({ env: differing });
    const ready = await runModelRoleBootstrap({ ...f.input, role, confirm: async () => true });
    assert.equal(ready.ok, true, role);
    assert.equal(ready.sessionId, "child-thread-2", `${role}: keyed by its own thread`);
    assert.equal(ready.parentSessionId, "root-session-1", `${role}: the root session is recorded as its parent`);
    assert.deepEqual([...f.rows.keys()], ["child-thread-2"], `${role}: the thread is the stored key, never the root session`);
    const reused = await runModelRoleBootstrap({ ...f.input, role });
    assert.equal(reused.code, "MODEL-ROLE-BOOTSTRAP-REUSED", role);
    assert.equal(reused.parentSessionId, "root-session-1", `${role}: a reused child keeps its recorded parent`);
  }
});

// C73 S5b (AC-264, greenfield 2026-11-29/30): a repository whose first commit does not exist yet is not "git is missing".
test("an unborn HEAD is its own stop with its own repair, while a git read failure keeps the git-unavailable code", async () => {
  const base = mkdtempSync(join(tmpdir(), "mrb-unborn-"));
  try {
    const repo = join(base, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q"], { cwd: repo });
    // The default git reader (no stub) runs against a real repository that has no commit.
    const f = fixture({ rootDir: repo, readGitState: undefined });
    const unborn = await runModelRoleBootstrap(f.input);
    assert.equal(unborn.code, "MODEL-ROLE-BOOTSTRAP-NO-COMMIT-YET");
    assert.equal(unborn.ok, false);
    assert.match(unborn.notice, /after the first commit/u);
    assert.match(unborn.notice, /nothing is degraded/u);
    // C75 R-21: a repository with no commit is a deferred, non-blocking state that says it runs once the commit exists, never a failure.
    assert.equal(unborn.status, "deferred");
    assert.equal(unborn.deferred, true);
    assert.match(unborn.notice, /runs once the first commit exists/u);
    assert.match(unborn.notice, /not a failure/u);
    assert.equal(modelRoleBootstrapCliResult(unborn).status, "deferred", "the process boundary keeps it deferred");
    // C75 R-21 / GW-4: a read-only file system (EROFS) names the escalation repair, and stays a non-blocking unavailable answer.
    const erofs = modelRoleBootstrapFailureFromError(Object.assign(new Error("EROFS: read-only file system, open '.git/x'"), { code: "EROFS" }));
    assert.equal(erofs.code, "MODEL-ROLE-BOOTSTRAP-UNAVAILABLE");
    assert.equal(erofs.cause, "EROFS");
    assert.match(erofs.notice, /rerun the same command escalated/u);
    assert.equal(modelRoleBootstrapFailureFromError(new Error("boom")).notice, undefined);
    assert.equal(modelRoleBootstrapExitCode(modelRoleBootstrapCliResult(erofs)), 0);
    assert.equal(f.modelCalls, 0, "no catalogue observation before the first commit");
    const cli = modelRoleBootstrapCliResult(unborn);
    assert.equal(modelRoleBootstrapExitCode(cli), 0, "the exit code of the legacy-routing path is unchanged");
    // The family-active path keeps its hard stop (fallbackForbidden, exit 1) and does not claim that nothing is degraded.
    const active = fixture({ rootDir: repo, readGitState: undefined,
      familyInvocationEntry: { observeActivation: () => ({ ok: true, status: "active" }) } });
    const family = await runModelRoleBootstrap(active.input);
    assert.equal(family.code, "MODEL-ROLE-BOOTSTRAP-NO-COMMIT-YET");
    assert.equal(family.fallbackForbidden, true);
    assert.match(family.notice, /after the first commit/u);
    assert.doesNotMatch(family.notice, /nothing is degraded/u);
    assert.equal(modelRoleBootstrapExitCode(modelRoleBootstrapCliResult(family)), 1);
    // A reader that cannot run git at all, and one whose answer is no commit id, keep the old code.
    for (const readGitState of [() => { throw Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" }); },
      () => ({ candidateCommit: "x", commonDir: "/repo/.git" })]) {
      const missing = fixture({ readGitState });
      const result = await runModelRoleBootstrap(missing.input);
      assert.equal(result.code, "MODEL-ROLE-BOOTSTRAP-GIT-UNAVAILABLE");
      assert.equal(result.notice, undefined);
    }
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a policy-required readback is informational at the process boundary, and no other stop becomes informational", async () => {
  const f = fixture({ readApprovedPolicy: () => ({ ok: false, code: "unsigned" }) });
  const missingPolicy = await runModelRoleBootstrap(f.input);
  assert.equal(missingPolicy.code, "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED");
  const cli = modelRoleBootstrapCliResult(missingPolicy);
  assert.equal(cli.status, "informational");
  assert.equal(cli.informational, true);
  assert.equal(cli.code, "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED", "the machine code stays");
  assert.match(cli.notice, /pipeline\.user\.yaml/u);
  assert.equal(modelRoleBootstrapExitCode(cli), 0);
  for (const other of [{ ok: false, code: "MODEL-ROLE-BOOTSTRAP-SOURCE", status: "unavailable" },
    { ok: false, code: "MODEL-ROLE-BOOTSTRAP-GIT-UNAVAILABLE", status: "unavailable", fallbackForbidden: true },
    { ok: false, code: "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED", status: "confirmation-required" }]) {
    const shown = modelRoleBootstrapCliResult(other);
    assert.equal(shown.status, other.status, other.code);
    assert.equal(shown.informational, undefined, other.code);
  }
  assert.equal(modelRoleBootstrapExitCode(modelRoleBootstrapCliResult({ ok: false, code: "MODEL-ROLE-BOOTSTRAP-GIT-UNAVAILABLE",
    status: "unavailable", fallbackForbidden: true })), 1, "a forbidden fallback still exits 1");
});

test("a pending human confirmation in a non-attended run stays a stop and names who runs the one attended command", async () => {
  const f = fixture({ rootDir: "/repo", env: { CODEX_THREAD_ID: "observed-session-42" } });
  const output = [];
  const result = await runModelRoleBootstrapTransport({ ...f.input, bootstrapOptions: f.input,
    interactive: false, write: (text) => output.push(text), question: async () => { throw Error("must not ask"); } });
  assert.equal(result.code, "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED");
  assert.equal(result.ok, false);
  assert.equal(result.status, "confirmation-required");
  assert.equal(f.rows.size, 0, "nothing is recorded without the human");
  assert.equal(result.confirmedBy, "human");
  const text = output.join("");
  assert.match(text, /who runs it: the human, once, in their own terminal/iu);
  assert.match(text, /an agent cannot (?:answer|confirm)/iu);
  assert.ok(text.includes(result.attendedAction.text), "the one attended command is printed with it");
  // C75 R-5: without a TTY the bootstrap never builds a prompt on stdin (the input stream is not even touched) and answers typed instead.
  const untouchable = new Proxy({}, { get() { throw new Error("stdin touched"); } });
  let built = 0;
  const quiet = createModelRoleBootstrapQuestion({ interactive: false, input: untouchable, output: untouchable, createPrompt: () => { built += 1; return null; } });
  assert.equal(await quiet("Digest: "), "");
  assert.equal(built, 0, "no prompt is created without a TTY");
  const asked = [];
  const attended = createModelRoleBootstrapQuestion({ interactive: true, input: "in", output: "out",
    createPrompt: ({ input, output }) => ({ question: async (text) => { asked.push([input, output, text]); return "typed"; }, close() {} }) });
  assert.equal(await attended("Digest: "), "typed");
  assert.deepEqual(asked, [["in", "out", "Digest: "]]);
});

test("the usage text states what each exit code of the bootstrap means", () => {
  const scriptPath = fileURLToPath(new URL("./model-role-bootstrap.mjs", import.meta.url));
  let stderr = "";
  try { execFileSync(process.execPath, [scriptPath], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
  catch (error) { stderr = String(error.stderr); assert.equal(error.status, 1); }
  assert.match(stderr, /Usage: model-role-bootstrap\.mjs/u);
  assert.match(stderr, /exit 0[^.]*ready[^.]*informational/iu);
  assert.match(stderr, /exit 1[^.]*stop/iu);
});

// C73 G1 CX23 (AC-264 closest accepted criterion): the process boundary's informational line leads with the notice and keeps its machine code; this case is the 26th of the suite.
test("a policy-required readback leads with 'Notice, no action needed' and keeps its code and exit 0", () => {
  const cli = modelRoleBootstrapCliResult({ ok: false, status: "refused", code: "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED" });
  assert.equal(Object.keys(cli)[0], "notice");
  assert.match(cli.notice, /^Notice, no action needed/u);
  assert.match(cli.notice, /pipeline\.user\.yaml/u);
  assert.equal(cli.code, "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED");
  assert.equal(modelRoleBootstrapExitCode(cli), 0);
});

assert.equal(cases.length, 26);
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: cases, fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "131072") });

nodeTest("MAC18-5: interactive stdin prompting on non-TTY stdin fails fast with exit 2 and MODEL-ROLE-BOOTSTRAP-NON-INTERACTIVE", async () => {
  const f = fixture({ rootDir: "/repo", env: { CODEX_THREAD_ID: "observed-session-42" } });
  const stderr = [];
  let promptBuilt = 0;
  const result = await runModelRoleBootstrapTransport({
    ...f.input,
    bootstrapOptions: f.input,
    interactive: true,
    isTTY: false,
    write: (text) => stderr.push(text),
    question: createModelRoleBootstrapQuestion({
      interactive: true,
      isTTY: false,
      input: { isTTY: false },
      output: {},
      createPrompt: () => { promptBuilt += 1; throw new Error("must not build readline prompt on non-TTY"); },
    }),
  });
  assert.equal(promptBuilt, 0, "must not open readline prompt on non-TTY");
  assert.equal(result.ok, false);
  assert.equal(result.status, "refused");
  assert.equal(result.code, "MODEL-ROLE-BOOTSTRAP-NON-INTERACTIVE");
  assert.equal(typeof result.reason, "string");
  assert.ok(result.reason.length > 0);
  assert.equal(result.attendedAction?.kind, "command");
  assert.equal(result.attendedAction?.executionBoundary, "attended-terminal");
  assert.equal(modelRoleBootstrapExitCode(modelRoleBootstrapCliResult(result)), 2);

  // Direct main() invocation with injectable !isTTY and interactive prompting returns exit 2 and typed JSON on stdout.
  assert.equal(typeof modelRoleBootstrap.main, "function", "main must be exported for direct CLI boundary tests");
  const stdoutLines = [];
  const stderrLines = [];
  const exitCode = await modelRoleBootstrap.main(["--repo-root", "/repo", "--runner", "codex"], {
    isTTY: false,
    interactive: true,
    env: { CODEX_THREAD_ID: "observed-session-42" },
    bootstrapOptions: f.input,
    stdout: { write: (text) => stdoutLines.push(text) },
    stderr: { write: (text) => stderrLines.push(text) },
  });
  assert.equal(exitCode, 2);
  const parsed = JSON.parse(stdoutLines.join(""));
  assert.equal(parsed.status, "refused");
  assert.equal(parsed.code, "MODEL-ROLE-BOOTSTRAP-NON-INTERACTIVE");
  assert.equal(typeof parsed.reason, "string");
  assert.equal(parsed.attendedAction?.kind, "command");
});

nodeTest("MAC18-5: non-interactive or non-prompting paths keep working unchanged when !isTTY", async () => {
  // Policy-required never prompts stdin, so even with interactive: true and isTTY: false it stays informational exit 0.
  const noPolicy = fixture({ readApprovedPolicy: () => ({ ok: false, code: "unsigned" }) });
  const info = await runModelRoleBootstrapTransport({
    ...noPolicy.input,
    bootstrapOptions: noPolicy.input,
    interactive: true,
    isTTY: false,
  });
  assert.equal(info.code, "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED");
  assert.equal(modelRoleBootstrapExitCode(info), 0);

  // Reused session never prompts stdin, so it stays ready exit 0.
  const reused = fixture();
  assert.equal((await runModelRoleBootstrap({ ...reused.input, confirm: async () => true })).ok, true);
  const second = await runModelRoleBootstrapTransport({
    ...reused.input,
    bootstrapOptions: reused.input,
    interactive: true,
    isTTY: false,
  });
  assert.equal(second.code, "MODEL-ROLE-BOOTSTRAP-REUSED");
  assert.equal(modelRoleBootstrapExitCode(second), 0);
});

nodeTest("AC-264: --non-interactive flag is accepted on basic and --host-session-id forms and prevents stdin prompting when isTTY is true", async () => {
  await assert.rejects(() => modelRoleBootstrap.main([]), /\[--non-interactive\]/u);
  await assert.rejects(() => modelRoleBootstrap.main(["--non-interactive", "--repo-root", "/repo", "--runner", "codex"]), /Usage: model-role-bootstrap\.mjs/u);
  await assert.rejects(() => modelRoleBootstrap.main(["--repo-root", "/repo", "--runner", "codex", "--non-interactive", "--non-interactive"]), /Usage: model-role-bootstrap\.mjs/u);

  // Basic form with --non-interactive and isTTY: true never calls question.
  const fCodex = fixture({ rootDir: "/repo", env: { CODEX_THREAD_ID: "observed-session-42" } });
  const codexStdout = [];
  const codexExit = await modelRoleBootstrap.main(
    ["--repo-root", "/repo", "--runner", "codex", "--non-interactive"],
    {
      isTTY: true,
      env: { CODEX_THREAD_ID: "observed-session-42" },
      bootstrapOptions: fCodex.input,
      question: async () => { throw new Error("must not prompt stdin when --non-interactive is set"); },
      stdout: { write: (text) => codexStdout.push(text) },
      stderr: { write: () => {} },
    },
  );
  assert.equal(codexExit, 0);
  const codexParsed = JSON.parse(codexStdout.join(""));
  assert.equal(codexParsed.status, "confirmation-required");
  assert.equal(codexParsed.code, "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED");
  assert.equal(codexParsed.attendedAction?.kind, "command");

  // --host-session-id form (Antigravity) with --non-interactive and isTTY: true never calls question.
  const agyBase = mkdtempSync(join(tmpdir(), "mrb-agy-noninteractive-"));
  try {
    const version = JSON.parse(readFileSync(fileURLToPath(new URL("../plugin.json", import.meta.url)), "utf8")).version;
    const sessionDir = join(agyBase, ".git", "agent-pipeline", "run", "session-agy-ni-1");
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(join(sessionDir, "requires-bootstrap.lock"), JSON.stringify({ locked: true, version }));

    const fAgy = fixture({ rootDir: agyBase, runner: "antigravity", env: {}, hostHookSessionId: "agy-ni-1" });
    const agyStdout = [];
    const agyExit = await modelRoleBootstrap.main(
      ["--repo-root", agyBase, "--runner", "antigravity", "--host-session-id", "agy-ni-1", "--non-interactive"],
      {
        isTTY: true,
        env: {},
        bootstrapOptions: fAgy.input,
        question: async () => { throw new Error("must not prompt stdin on Antigravity --non-interactive"); },
        stdout: { write: (text) => agyStdout.push(text) },
        stderr: { write: () => {} },
      },
    );
    assert.equal(agyExit, 0);
    const agyParsed = JSON.parse(agyStdout.join(""));
    assert.equal(agyParsed.status, "confirmation-required");
    assert.equal(agyParsed.code, "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED");
    assert.equal(agyParsed.attendedAction?.kind, "command");
    assert.equal(agyParsed.attendedAction?.sessionId, "agy-ni-1");
  } finally { rmSync(agyBase, { recursive: true, force: true }); }

  // Without --non-interactive or agent env vars and with isTTY: true, interactive prompting remains intact.
  const fInteractive = fixture({ rootDir: "/repo", env: { CODEX_THREAD_ID: "observed-session-42" } });
  let askedCount = 0;
  const interactiveStdout = [];
  const interactiveExit = await modelRoleBootstrap.main(
    ["--repo-root", "/repo", "--runner", "codex"],
    {
      isTTY: true,
      env: { CODEX_THREAD_ID: "observed-session-42" },
      bootstrapOptions: fInteractive.input,
      question: async (prompt) => { askedCount += 1; return prompt.match(/[a-f0-9]{64}/u)[0]; },
      stdout: { write: (text) => interactiveStdout.push(text) },
      stderr: { write: () => {} },
    },
  );
  assert.equal(askedCount, 1);
  assert.equal(interactiveExit, 0);
  assert.equal(JSON.parse(interactiveStdout.join("")).code, "MODEL-ROLE-BOOTSTRAP-READY");
});

nodeTest("AC-264: PIPELINE_NON_INTERACTIVE=1, ANTIGRAVITY_AGENT=1, and CI env vars prevent stdin prompting when isTTY is true", async () => {
  for (const extraEnv of [
    { PIPELINE_NON_INTERACTIVE: "1" },
    { ANTIGRAVITY_AGENT: "1" },
    { CI: "true" },
    { CI: "1" },
  ]) {
    const f = fixture({ rootDir: "/repo", env: { CODEX_THREAD_ID: "observed-session-42" } });
    const stdoutLines = [];
    const exitCode = await modelRoleBootstrap.main(
      ["--repo-root", "/repo", "--runner", "codex"],
      {
        isTTY: true,
        env: { CODEX_THREAD_ID: "observed-session-42", ...extraEnv },
        bootstrapOptions: f.input,
        question: async () => { throw new Error(`must not prompt stdin when ${JSON.stringify(extraEnv)} is set`); },
        stdout: { write: (text) => stdoutLines.push(text) },
        stderr: { write: () => {} },
      },
    );
    assert.equal(exitCode, 0, JSON.stringify(extraEnv));
    const parsed = JSON.parse(stdoutLines.join(""));
    assert.equal(parsed.status, "confirmation-required", JSON.stringify(extraEnv));
    assert.equal(parsed.code, "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED", JSON.stringify(extraEnv));
    assert.equal(parsed.attendedAction?.kind, "command", JSON.stringify(extraEnv));
  }
});
