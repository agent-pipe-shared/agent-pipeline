// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { collectModelRoleHostObservations } from "./model-role-host-observations.mjs";
import { observeAntigravityModels } from "./antigravity-model-host-observation.mjs";
import * as criticSourceReturn from "./critic-source-return.mjs";
import { trustedToolRepairHint } from "./trusted-tool-resolution.mjs";
import { functionalTaskRoutesForRunner, registeredFunctionalTaskRoutes } from "./model-role-route-source.mjs";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";

const cases = [];
function test(name, run) { cases.push({ id: `MRO${String(cases.length + 1).padStart(2, "0")}`, name, run }); }
const source = { ok: true, configuredRoutes: [
  { runner: "antigravity", role: "worker", effort: "medium", selector: { kind: "model-id", value: "flash" } },
  { runner: "claude", role: "frontier", effort: "high", selector: { kind: "alias", value: "opus" } },
  { runner: "claude", role: "frontier", effort: "medium", selector: { kind: "alias", value: "opus" } },
  { runner: "codex", role: "frontier", effort: "high", selector: { kind: "model-id", value: "sol" } },
] };

test("collects the complete set and probes one Claude alias only once", async () => {
  const calls = [];
  const result = await collectModelRoleHostObservations({ routeSource: source,
    observeAgy: () => { calls.push("agy"); return { ok: true, assurance: "installed-host-observed", availableModelIds: ["flash"] }; },
    observeClaude: ({ alias }) => { calls.push(`claude:${alias}`); return { ok: true,
      observation: { alias, modelId: "opus-exact", assurance: "host-observed-single-call-not-provider-attested" } }; },
    observeCodex: ({ effort }) => { calls.push(`codex:${effort}`); return { ok: true,
      assurance: "installed-host-observed", availableModelIds: ["sol-exact"] }; },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ["agy", "claude:opus", "codex:high"]);
  assert.equal(result.observations.length, 4);
  assert.deepEqual(result.observations.slice(1, 3).map((item) => item.availableModelIds),
    [["opus-exact"], ["opus-exact"]]);
});

test("incomplete or API-only Claude observations fail without partial admission", async () => {
  const common = { routeSource: source,
    observeAgy: () => ({ ok: true, assurance: "installed-host-observed", availableModelIds: ["flash"] }),
    observeCodex: () => ({ ok: true, assurance: "installed-host-observed", availableModelIds: ["sol"] }) };
  const missing = await collectModelRoleHostObservations({ ...common, observeClaude: () => ({ ok: false }) });
  assert.equal(missing.code, "MODEL-ROLE-HOST-OBSERVATION-UNAVAILABLE");
  assert.deepEqual(missing.observations, []);
  const apiOnly = await collectModelRoleHostObservations({ ...common, observeClaude: () => ({ ok: true,
    observation: { alias: "opus", modelId: "opus-exact", assurance: "api-credential-only" } }) });
  assert.equal(apiOnly.code, "MODEL-ROLE-HOST-OBSERVATION-UNAVAILABLE");
  assert.deepEqual(apiOnly.observations, []);
});

test("a source with duplicate route slots is rejected before any provider observation", async () => {
  let calls = 0;
  const result = await collectModelRoleHostObservations({ routeSource: { ok: true,
    configuredRoutes: [source.configuredRoutes[0], source.configuredRoutes[0]] },
  observeAgy: () => { calls += 1; return { ok: true }; } });
  assert.equal(result.code, "MODEL-ROLE-HOST-ROUTE-SOURCE-INVALID");
  assert.equal(calls, 0);
});

test("the actual registered route set is observed without promoting V3-unavailable duties", async () => {
  const routes = registeredFunctionalTaskRoutes();
  assert.equal(routes.ok, true);
  const result = await collectModelRoleHostObservations({ routeSource: routes,
    observeAgy: () => ({ ok: true, assurance: "installed-host-observed", availableModelIds: ["flash"] }),
    observeClaude: ({ alias }) => ({ ok: true, observation: { alias, modelId: `exact-${alias}`,
      assurance: "host-observed-single-call-not-provider-attested" } }),
    observeCodex: () => ({ ok: true, assurance: "installed-host-observed", availableModelIds: ["sol", "luna"] }),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.observations.map((item) => `${item.runner}:${item.role}:${item.effort}`),
    routes.configuredRoutes.map((item) => `${item.runner}:${item.role}:${item.effort}`));
  assert.equal(result.observations.some((item) => item.runner === "antigravity"
    && item.role === "frontier"), false);
});

test("a single-runner installation never probes the other two providers", async () => {
  const routeSource = functionalTaskRoutesForRunner(registeredFunctionalTaskRoutes(), "codex");
  assert.equal(routeSource.ok, true);
  const result = await collectModelRoleHostObservations({ routeSource,
    observeAgy: () => { throw new Error("uninstalled Agy must not be called"); },
    observeClaude: () => { throw new Error("uninstalled Claude must not be called"); },
    observeCodex: () => ({ ok: true, assurance: "installed-host-observed",
      availableModelIds: ["gpt-6-sol", "gpt-6-luna"] }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.observations.length, routeSource.configuredRoutes.length);
  assert.ok(result.observations.every((entry) => entry.runner === "codex"));
});

test("a Claude-only installation needs no Codex or Antigravity account", async () => {
  const routeSource = functionalTaskRoutesForRunner(registeredFunctionalTaskRoutes(), "claude");
  assert.equal(routeSource.ok, true);
  const result = await collectModelRoleHostObservations({ routeSource,
    observeAgy: () => { throw new Error("uninstalled Agy must not be called"); },
    observeCodex: () => { throw new Error("uninstalled Codex must not be called"); },
    observeClaude: ({ alias }) => ({ ok: true, observation: { alias,
      modelId: `exact-${alias}`, assurance: "host-observed-single-call-not-provider-attested" } }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.observations.length, routeSource.configuredRoutes.length);
  assert.ok(result.observations.every((entry) => entry.runner === "claude"));
});

test("an Antigravity-only installation needs no Claude or Codex account", async () => {
  const routeSource = functionalTaskRoutesForRunner(registeredFunctionalTaskRoutes(), "antigravity");
  assert.equal(routeSource.ok, true);
  const result = await collectModelRoleHostObservations({ routeSource,
    observeClaude: () => { throw new Error("uninstalled Claude must not be called"); },
    observeCodex: () => { throw new Error("uninstalled Codex must not be called"); },
    observeAgy: () => ({ ok: true, assurance: "installed-host-observed",
      availableModelIds: ["gemini-3.8-flash", "gemini-3.8-pro"] }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.observations.length, routeSource.configuredRoutes.length);
  assert.ok(result.observations.every((entry) => entry.runner === "antigravity"));
});

test("observeAntigravityModels attaches executableStatus and repairHint when executable resolution fails", () => {
  const missing = observeAntigravityModels({ executableResult: { ok: false, status: "binary_missing" } });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "MODEL-ROLE-AGY-EXECUTABLE-UNAVAILABLE");
  assert.equal(missing.executableStatus, "binary_missing");
  assert.equal(missing.repairHint, trustedToolRepairHint("agy"));
  const untrusted = observeAntigravityModels({ executableResult: { ok: false, status: "untrusted_path" } });
  assert.equal(untrusted.ok, false);
  assert.equal(untrusted.executableStatus, "untrusted_path");
  assert.ok(typeof untrusted.repairHint === "string" && untrusted.repairHint.includes("trusted-tool-roots.json"));
});

test("collectModelRoleHostObservations preserves top-level code while adding detailCode, detailRunner and repairHint on failure", async () => {
  const agyOnly = functionalTaskRoutesForRunner(registeredFunctionalTaskRoutes(), "antigravity");
  const missingBin = await collectModelRoleHostObservations({
    routeSource: agyOnly,
    observeAgy: () => ({ ok: false, code: "MODEL-ROLE-AGY-EXECUTABLE-UNAVAILABLE",
      executableStatus: "binary_missing", repairHint: "add agy dir", availableModelIds: [] }),
  });
  assert.equal(missingBin.ok, false);
  assert.equal(missingBin.code, "MODEL-ROLE-HOST-OBSERVATION-UNAVAILABLE");
  assert.equal(missingBin.detailCode, "MODEL-ROLE-AGY-EXECUTABLE-UNAVAILABLE");
  assert.equal(missingBin.detailRunner, "antigravity");
  assert.equal(missingBin.repairHint, "add agy dir");
  const catalogueDown = await collectModelRoleHostObservations({
    routeSource: agyOnly,
    observeAgy: () => ({ ok: false, code: "MODEL-ROLE-AGY-CATALOGUE-UNAVAILABLE", availableModelIds: [] }),
  });
  assert.equal(catalogueDown.code, "MODEL-ROLE-HOST-OBSERVATION-UNAVAILABLE");
  assert.equal(catalogueDown.detailCode, "MODEL-ROLE-AGY-CATALOGUE-UNAVAILABLE");
  assert.equal(catalogueDown.detailRunner, "antigravity");
  assert.equal(catalogueDown.repairHint, null);
});

test("observeAntigravityChildModels reads step models, rejects symlinks, caps at 16 MiB and handles malformed JSONL", () => {
  assert.equal(typeof criticSourceReturn.observeAntigravityChildModels, "function");
  const root = mkdtempSync(join(tmpdir(), "mro-child-obs-"));
  try {
    assert.deepEqual(criticSourceReturn.observeAntigravityChildModels(join(root, "missing")), []);
    const logs = join(root, "valid", ".system_generated", "logs");
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, "transcript.jsonl"), [
      "{not-json",
      JSON.stringify({ type: "USER_INPUT", step_index: 0, created_at: "2026-12-13T00:00:00Z", content: "hi" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, created_at: "2026-12-13T00:00:01Z", model: "gemini-4-neon-high" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 2, created_at: "2026-12-13T00:00:02Z", model: "gemini-3.8-flash" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 3, created_at: "2026-12-13T00:00:03Z", model: "gemini-4-neon-high" }),
    ].join("\n"));
    assert.deepEqual(criticSourceReturn.observeAntigravityChildModels(join(root, "valid")),
      ["gemini-3.8-flash", "gemini-4-neon-high"]);
    const symDir = join(root, "symlinked", ".system_generated", "logs");
    mkdirSync(symDir, { recursive: true });
    try {
      symlinkSync(join(logs, "transcript.jsonl"), join(symDir, "transcript.jsonl"));
      assert.deepEqual(criticSourceReturn.observeAntigravityChildModels(join(root, "symlinked")), []);
    } catch { /* symlink privilege absent on some Windows hosts */ }
    const bigDir = join(root, "oversized", ".system_generated", "logs");
    mkdirSync(bigDir, { recursive: true });
    const padLine = `${JSON.stringify({ type: "GENERIC", step_index: 0, created_at: "2026-12-13T00:00:00Z", content: "x".repeat(4000) })}\n`;
    const repeats = Math.ceil((16 * 1024 * 1024 + 8192) / Buffer.byteLength(padLine));
    const tail = `${JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 99, created_at: "2026-12-13T00:01:00Z", model: "gemini-past-cap" })}\n`;
    writeFileSync(join(bigDir, "transcript.jsonl"), `${padLine.repeat(repeats)}${tail}`);
    assert.deepEqual(criticSourceReturn.observeAntigravityChildModels(join(root, "oversized")), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("recordCriticObservedModel, readCriticObservedModels and formatCriticObservedModelLine manage observed-models.json safely", () => {
  assert.equal(typeof criticSourceReturn.recordCriticObservedModel, "function");
  assert.equal(typeof criticSourceReturn.readCriticObservedModels, "function");
  assert.equal(typeof criticSourceReturn.formatCriticObservedModelLine, "function");
  const root = mkdtempSync(join(tmpdir(), "mro-sidecar-"));
  try {
    const controlRoot = join(root, "critic-packets");
    const packetId = "a".repeat(32);
    const packetDir = join(controlRoot, packetId);
    mkdirSync(packetDir, { recursive: true });
    assert.equal(criticSourceReturn.readCriticObservedModels({ controlRoot, packetId }), null);
    assert.equal(criticSourceReturn.formatCriticObservedModelLine(null), null);
    criticSourceReturn.recordCriticObservedModel({ controlRoot, packetId, models: ["gemini-4-neon-high"], entryId: "e1", nowMs: 1000 });
    criticSourceReturn.recordCriticObservedModel({ controlRoot, packetId, models: ["gemini-3.8-flash", "gemini-4-neon-high"], entryId: "e2", nowMs: 2000 });
    const sidecarPath = join(packetDir, "observed-models.json");
    if (process.platform !== "win32") assert.equal(statSync(sidecarPath).mode & 0o777, 0o600);
    const raw = JSON.parse(readFileSync(sidecarPath, "utf8"));
    assert.equal(raw.assurance, "host-transcript-observed; not provider-attested");
    const read = criticSourceReturn.readCriticObservedModels({ controlRoot, packetId });
    assert.equal(read.assurance, "host-transcript-observed; not provider-attested");
    assert.deepEqual(read.models, ["gemini-3.8-flash", "gemini-4-neon-high"]);
    assert.equal(criticSourceReturn.formatCriticObservedModelLine(read),
      "- Host-transcript observed model: gemini-3.8-flash, gemini-4-neon-high (host-transcript-observed; not provider-attested)");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

assert.equal(cases.length, 11);
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: cases, fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
