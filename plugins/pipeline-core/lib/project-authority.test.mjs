#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdtempSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  applyPendingProjectAuthorityRecovery, applyProjectAuthorityMigration,
  classifyProjectAuthority,
  LEGACY_CALIBRATION, LEGACY_GUARD_AUDIT, LEGACY_GUARD_CONFIG, LEGACY_MANIFEST, LEGACY_STATE,
  NEUTRAL_CALIBRATION, NEUTRAL_GUARD_AUDIT, NEUTRAL_GUARD_CONFIG, NEUTRAL_MANIFEST, NEUTRAL_STATE,
  inspectProjectAuthorityProvenance, planPendingProjectAuthorityRecovery, planProjectAuthorityMigration, readProjectAuthority,
  applyProjectAuthoritySessionCleanupRecovery, planProjectAuthoritySessionCleanupRecovery,
  AUTHORITY_ARTIFACTS, resolveAuthorityArtifactPath, resolveProjectAuthorityPaths,
  applyVendoredPackageSync, planVendoredPackageSync,
  projectAuthorityInternals,
} from "./project-authority.mjs";
import { cleanupSession, retireSessionDescriptor, startSessionDescriptor } from "./worktree-lifecycle.mjs";
import { appendGuardOverrideLedgerEntry, GUARD_OVERRIDE_LEDGER, guardOverrideLedger, readGuardOverrideLedgerEntries } from "./guard-override-ledger.mjs";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";

const roots = [];
function root() { const value = mkdtempSync(join(tmpdir(), "project-authority-")); roots.push(value); return value; }
function write(base, path, value) { mkdirSync(join(base, path, ".."), { recursive: true }); writeFileSync(join(base, path), value); }
function legacy(base, { state = true } = {}) {
  write(base, LEGACY_MANIFEST, "schema: pipeline.manifest.v0\n");
  if (state) write(base, LEGACY_STATE, "{\"stage\":\"legacy\"}\n");
  write(base, LEGACY_CALIBRATION, "{\"project\":\"fixture\"}\n");
  write(base, LEGACY_GUARD_CONFIG, "{\"protectedTestPaths\":[]}\n");
  write(base, LEGACY_GUARD_AUDIT, "{\"event\":\"legacy\"}\n");
}
function git(base, args) {
  const result = spawnSync("git", args, { cwd: base, encoding: "utf8", shell: false });
  assert.equal(result.status, 0, result.stderr);
  return String(result.stdout).trim();
}
function neutral(base, state) {
  write(base, NEUTRAL_MANIFEST, "schema: pipeline.manifest.v0\n");
  write(base, NEUTRAL_STATE, `${JSON.stringify(state)}\n`);
  write(base, NEUTRAL_CALIBRATION, "{\"project\":\"fixture\"}\n");
  write(base, NEUTRAL_GUARD_CONFIG, "{\"protectedTestPaths\":[]}\n");
  write(base, NEUTRAL_GUARD_AUDIT, "{\"event\":\"fixture\"}\n");
}
function leakedState(tuple) {
  return {
    schema: "pipeline.state.v0",
    activeFeature: { id: "feature-cleanup-recovery" },
    continuity: { runtime: { sessionCleanup: tuple } },
  };
}
function completeDescriptor(base, sessionId) {
  const started = startSessionDescriptor(base, { sessionId });
  const cleaned = cleanupSession(base, {
    sessionId: started.sessionId,
    ownerNonce: started.ownerNonce,
  }, { allowAbsent: true });
  assert.equal(cleaned.ok, true);
  retireSessionDescriptor(base, {
    sessionId: started.sessionId,
    ownerNonce: started.ownerNonce,
    descriptorSha256: started.descriptorSha256,
  });
  return started;
}
const VENDORED = "plugins/pipeline-core";
const MODULE_PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// A project that installs this plugin from the marketplace: real mixed
// authority, the vendored package path ignored, and NO vendored copy -- the
// shape `loadedPackageEvidence()` can never prove on its own.
function marketplace(base, { ignore = true } = {}) {
  git(base, ["init", "-q"]);
  legacy(base);
  write(base, NEUTRAL_MANIFEST, "schema: pipeline.manifest.v0\nprovisional: kickoff\n");
  if (ignore) write(base, ".gitignore", `/${VENDORED}/\n`);
  return base;
}
const cases = [];
let interruptedRoot;
function ok(name, callback) {
  const id = `PAT${String(cases.length + 1).padStart(2, "0")}`;
  cases.push({ id, name, run: async () => {
    const firstOwnedRoot = roots.length;
    try { await callback(); }
    finally {
      for (const entry of roots.splice(firstOwnedRoot)) rmSync(entry, { recursive: true, force: true });
    }
  } });
}
try {
  ok("legacy reader and preview are write-free", () => {
    const base = root(); legacy(base); const plan = planProjectAuthorityMigration({ rootDir: base });
    assert.equal(readProjectAuthority({ rootDir: base }).source, "legacy"); assert.equal(plan.status, "ready");
    assert.equal(plan.compatibility, "dual-read-one-write"); assert.equal(existsSync(join(base, NEUTRAL_MANIFEST)), false);
  });
  ok("classification is versioned and provenance drift fails closed", () => {
    const base = root(); legacy(base);
    const classification = classifyProjectAuthority({ rootDir: base });
    assert.equal(classification.schema, "pipeline.project-authority-classification.v1");
    assert.equal(classification.files.find((entry) => entry.path === NEUTRAL_MANIFEST).classification, "generated");
    const plan = planProjectAuthorityMigration({ rootDir: base, provenance: { contractVersion: "project-authority.v0" } });
    assert.equal(plan.status, "provenance-rejected");
    assert.equal(plan.code, "PA-PROVENANCE-MISMATCH");
  });
  ok("classification reports a diverging twin calibration pair and names the authoritative file", () => {
    const base = root();
    neutral(base, { schema: "pipeline.state.v0" });
    legacy(base);
    // Simulate exactly the greenfield-run defect: `project/pipeline.json` was
    // corrected while `.claude/pipeline.json` still holds the original bytes.
    write(base, NEUTRAL_CALIBRATION, "{\"project\":\"fixture\",\"verify\":\"npm test\"}\n");
    const classification = classifyProjectAuthority({ rootDir: base });
    assert.equal(classification.source, "neutral");
    assert.deepEqual(classification.diagnostics, [{
      path: NEUTRAL_CALIBRATION,
      legacyPath: LEGACY_CALIBRATION,
      code: "PA-CALIBRATION-DRIFT",
      message: `${NEUTRAL_CALIBRATION} and ${LEGACY_CALIBRATION} disagree`,
      authoritative: NEUTRAL_CALIBRATION,
    }]);
  });
  ok("classification reports no drift for a matching twin calibration pair", () => {
    const base = root();
    neutral(base, { schema: "pipeline.state.v0" });
    legacy(base);
    const classification = classifyProjectAuthority({ rootDir: base });
    assert.equal(classification.source, "neutral");
    assert.deepEqual(classification.diagnostics, []);
  });
  ok("classification reports a diverging twin manifest pair and names the authoritative file", () => {
    const base = root();
    neutral(base, { schema: "pipeline.state.v0" });
    legacy(base);
    // Simulate the V3-refresh defect: the migrator updated only the legacy
    // `.claude/pipeline.yaml` copy, leaving the neutral projection stale.
    write(base, LEGACY_MANIFEST, "schema: pipeline.manifest.v0\nrefreshed: v3\n");
    const classification = classifyProjectAuthority({ rootDir: base });
    assert.equal(classification.source, "neutral");
    assert.deepEqual(classification.diagnostics, [{
      path: NEUTRAL_MANIFEST,
      legacyPath: LEGACY_MANIFEST,
      code: "PA-MANIFEST-DRIFT",
      message: `${NEUTRAL_MANIFEST} and ${LEGACY_MANIFEST} disagree`,
      authoritative: NEUTRAL_MANIFEST,
    }]);
  });
  ok("classification reports no drift for a matching twin manifest pair", () => {
    const base = root();
    neutral(base, { schema: "pipeline.state.v0" });
    legacy(base);
    const classification = classifyProjectAuthority({ rootDir: base });
    assert.equal(classification.source, "neutral");
    assert.deepEqual(classification.diagnostics, []);
  });
  ok("adoption provenance rejects malformed downstream receipts before mutation", () => {
    const base = root(); legacy(base); write(base, NEUTRAL_MANIFEST, "provisional\n");
    const plan = planProjectAuthorityMigration({ rootDir: base, provenance: {
      operation: "adopt-existing-neutral", compatibility: "byte-identical-self-application",
      receipt: { schema: "pipeline.project-authority-adoption-receipt.v1", version: "project-authority.v1", operation: "adopt-existing-neutral", receiptSha256: "0".repeat(64) },
    } });
    assert.equal(plan.status, "provenance-rejected");
    assert.equal(existsSync(join(base, NEUTRAL_MANIFEST)), true);
  });
  ok("machine-local cleanup binding blocks planning and apply until sanctioned release", () => {
    const base = root(); legacy(base);
    const sanitizedState = `${JSON.stringify({
      schema: "pipeline.state.v0",
      continuity: { runtime: { sessionCleanup: null } },
    })}\n`;
    const boundState = `${JSON.stringify({
      schema: "pipeline.state.v0",
      continuity: { runtime: { sessionCleanup: {
        sessionId: "private-session-id",
        descriptorSha256: "a".repeat(64),
      } } },
    })}\n`;
    const expectedBlock = {
      status: "session-cleanup-required",
      code: "PA-MIGRATION-SESSION-CLEANUP-BOUND",
      diagnostics: ["legacy State retains a machine-local session cleanup binding"],
      recovery: {
        operation: "sanctioned-session-cleanup-release",
        replan: "project-authority-migration",
      },
      targets: [],
    };

    write(base, LEGACY_STATE, boundState);
    const blockedPlan = planProjectAuthorityMigration({ rootDir: base });
    assert.deepEqual({
      status: blockedPlan.status,
      code: blockedPlan.code,
      diagnostics: blockedPlan.diagnostics,
      recovery: blockedPlan.recovery,
      targets: blockedPlan.targets,
    }, expectedBlock);
    assert.equal(JSON.stringify(blockedPlan).includes("private-session-id"), false);
    assert.equal(JSON.stringify(blockedPlan).includes("descriptorSha256"), false);
    assert.equal(existsSync(join(base, NEUTRAL_MANIFEST)), false);
    assert.equal(existsSync(join(base, ".pipeline-project-authority-migration")), false);

    write(base, LEGACY_STATE, sanitizedState);
    const sanitizedPlan = planProjectAuthorityMigration({ rootDir: base });
    assert.equal(sanitizedPlan.status, "ready");
    write(base, LEGACY_STATE, boundState);
    const blockedApply = applyProjectAuthorityMigration(sanitizedPlan, { rootDir: base, activate: true });
    assert.deepEqual({
      status: blockedApply.status,
      code: blockedApply.code,
      diagnostics: blockedApply.diagnostics,
      recovery: blockedApply.recovery,
      targets: blockedApply.targets,
    }, expectedBlock);
    assert.equal(readFileSync(join(base, LEGACY_STATE), "utf8"), boundState);
    assert.equal(existsSync(join(base, NEUTRAL_STATE)), false);
    assert.equal(existsSync(join(base, ".pipeline-project-authority-migration")), false);

    write(base, LEGACY_STATE, sanitizedState);
    assert.equal(applyProjectAuthorityMigration(sanitizedPlan, { rootDir: base, activate: true }).status, "applied");
    assert.equal(readFileSync(join(base, NEUTRAL_STATE), "utf8"), sanitizedState);
  });
  ok("completed legacy neutral cleanup is sanitized only through a receipt-bound recovery CAS", () => {
    const base = root(); git(base, ["init", "-q"]);
    const completed = completeDescriptor(base, "session-phoenix-closed");
    neutral(base, leakedState({
      sessionId: completed.sessionId,
      descriptorSha256: completed.descriptorSha256,
    }));
    assert.equal(readProjectAuthority({ rootDir: base }).code, "PA-STATE-SESSION-CLEANUP-PRIVATE");
    const plan = planProjectAuthoritySessionCleanupRecovery({ rootDir: base });
    assert.equal(plan.status, "ready");
    assert.equal(plan.operation, "sanitize-completed-session-cleanup");
    assert.equal(plan.targets.length, 1);
    assert.equal(JSON.stringify(plan).includes(completed.sessionId), false);
    assert.equal(JSON.stringify(plan).includes("descriptorSha256"), false);
    assert.equal(applyProjectAuthoritySessionCleanupRecovery(plan, { rootDir: base }).status, "activation-required");
    const applied = applyProjectAuthoritySessionCleanupRecovery(plan, { rootDir: base, activate: true });
    assert.equal(applied.status, "recovered");
    assert.equal(JSON.parse(readFileSync(join(base, NEUTRAL_STATE), "utf8")).continuity.runtime.sessionCleanup, null);
    assert.equal(readProjectAuthority({ rootDir: base }).status, "ready");
    assert.equal(applyProjectAuthoritySessionCleanupRecovery(plan, { rootDir: base, activate: true }).status, "rejected");
  });
  ok("legacy cleanup recovery rejects live, missing, malformed and multiple descriptor evidence", () => {
    const cases = ["live", "missing", "malformed", "multiple"];
    for (const kind of cases) {
      const base = root(); git(base, ["init", "-q"]);
      let tuple;
      if (kind === "live") {
        const started = startSessionDescriptor(base, { sessionId: "session-nova-live" });
        tuple = { sessionId: started.sessionId, descriptorSha256: started.descriptorSha256 };
      } else if (kind === "missing") {
        tuple = { sessionId: "session-nova-missing", descriptorSha256: "b".repeat(64) };
      } else {
        const completed = completeDescriptor(base, `session-nova-${kind}`);
        tuple = { sessionId: completed.sessionId, descriptorSha256: completed.descriptorSha256 };
        if (kind === "malformed") {
          write(base, `.git/agent-pipeline/session-cleanup/receipts/${completed.sessionId}.json`, "{broken\n");
        } else {
          startSessionDescriptor(base, { sessionId: "session-nova-other-active" });
        }
      }
      neutral(base, leakedState(tuple));
      const plan = planProjectAuthoritySessionCleanupRecovery({ rootDir: base });
      assert.notEqual(plan.status, "ready", kind);
      assert.deepEqual(plan.targets, [], kind);
      assert.equal(readProjectAuthority({ rootDir: base }).code, "PA-STATE-SESSION-CLEANUP-PRIVATE", kind);
    }
  });
  ok("legacy cleanup recovery rejects State drift before commit", () => {
    const base = root(); git(base, ["init", "-q"]);
    const completed = completeDescriptor(base, "session-drift-closed");
    neutral(base, leakedState({ sessionId: completed.sessionId, descriptorSha256: completed.descriptorSha256 }));
    const plan = planProjectAuthoritySessionCleanupRecovery({ rootDir: base });
    const statePath = join(base, NEUTRAL_STATE);
    writeFileSync(statePath, `${readFileSync(statePath, "utf8").trimEnd()}\n\n`);
    assert.equal(applyProjectAuthoritySessionCleanupRecovery(plan, { rootDir: base, activate: true }).status, "rejected");
    assert.equal(JSON.parse(readFileSync(statePath, "utf8")).continuity.runtime.sessionCleanup.sessionId, completed.sessionId);
  });
  ok("legacy cleanup recovery fails closed without removing a concurrent State lock", () => {
    const base = root(); git(base, ["init", "-q"]);
    const completed = completeDescriptor(base, "session-lock-closed");
    neutral(base, leakedState({ sessionId: completed.sessionId, descriptorSha256: completed.descriptorSha256 }));
    const plan = planProjectAuthoritySessionCleanupRecovery({ rootDir: base });
    const lock = `${NEUTRAL_STATE}.lock`;
    write(base, lock, "foreign lock\n");
    assert.equal(applyProjectAuthoritySessionCleanupRecovery(plan, { rootDir: base, activate: true }).status, "rejected");
    assert.equal(readFileSync(join(base, lock), "utf8"), "foreign lock\n");
    assert.equal(JSON.parse(readFileSync(join(base, NEUTRAL_STATE), "utf8")).continuity.runtime.sessionCleanup.sessionId, completed.sessionId);
  });
  ok("activation is explicit and retires the mutable legacy State", () => {
    const base = root(); legacy(base); const plan = planProjectAuthorityMigration({ rootDir: base });
    assert.equal(applyProjectAuthorityMigration(plan, { rootDir: base }).status, "activation-required");
    assert.equal(applyProjectAuthorityMigration(plan, { rootDir: base, activate: true }).status, "applied");
    assert.equal(readProjectAuthority({ rootDir: base }).source, "neutral");
    assert.equal(readFileSync(join(base, LEGACY_MANIFEST), "utf8"), readFileSync(join(base, NEUTRAL_MANIFEST), "utf8"));
    assert.equal(existsSync(join(base, LEGACY_STATE)), false);
    assert.equal(readFileSync(join(base, LEGACY_CALIBRATION), "utf8"), readFileSync(join(base, NEUTRAL_CALIBRATION), "utf8"));
    assert.equal(readFileSync(join(base, LEGACY_GUARD_CONFIG), "utf8"), readFileSync(join(base, NEUTRAL_GUARD_CONFIG), "utf8"));
    assert.equal(readFileSync(join(base, LEGACY_GUARD_AUDIT), "utf8"), readFileSync(join(base, NEUTRAL_GUARD_AUDIT), "utf8"));
  });
  ok("a stale legacy State requires exact retirement before neutral reads resume", () => {
    const base = root(); legacy(base);
    assert.equal(applyProjectAuthorityMigration(planProjectAuthorityMigration({ rootDir: base }), { rootDir: base, activate: true }).status, "applied");
    const canonical = readFileSync(join(base, NEUTRAL_STATE), "utf8");
    write(base, LEGACY_STATE, '{"schema":"pipeline.state.v0","planApproved":false}\n');
    const blocked = readProjectAuthority({ rootDir: base });
    assert.equal(blocked.status, "migration-required");
    assert.equal(blocked.code, "PA-LEGACY-STATE-RETIREMENT-REQUIRED");
    const plan = planProjectAuthorityMigration({ rootDir: base });
    assert.equal(plan.status, "ready");
    assert.equal(plan.operation, "retire-legacy-state");
    assert.deepEqual(plan.targets.map(({ path, action }) => ({ path, action })), [{ path: LEGACY_STATE, action: "retire" }]);
    assert.equal(applyProjectAuthorityMigration(plan, { rootDir: base }).status, "activation-required");
    assert.equal(readFileSync(join(base, LEGACY_STATE), "utf8"), '{"schema":"pipeline.state.v0","planApproved":false}\n');
    const applied = applyProjectAuthorityMigration(plan, { rootDir: base, activate: true });
    assert.equal(applied.status, "applied");
    assert.equal(applied.legacyStateRetired, true);
    assert.equal(existsSync(join(base, LEGACY_STATE)), false);
    assert.equal(readFileSync(join(base, NEUTRAL_STATE), "utf8"), canonical);
    assert.equal(readProjectAuthority({ rootDir: base }).status, "ready");
  });
  ok("migration preserves the canonical terminal generated YAML bytes without later drift", () => {
    const base = root(); legacy(base);
    const generated = [
      "modelRouting:",
      "  generated: true",
      "",
      "criticExport:",
      "  policy: pipeline.critic-export-policy.v1",
      "  mode: allowlisted",
      "  policySha256: 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      "  packetSchema: pipeline.critic-candidate-packet.v1",
      "  packetBoundary: candidate-diff-and-allowlisted-references",
      "  hostGate: visible-not-bypassed",
      "  providerGate: visible-not-bypassed",
      "",
    ].join("\n");
    write(base, LEGACY_MANIFEST, generated);

    const plan = planProjectAuthorityMigration({ rootDir: base });
    assert.equal(plan.status, "ready");
    assert.equal(applyProjectAuthorityMigration(plan, { rootDir: base, activate: true }).status, "applied");
    const legacyBytes = readFileSync(join(base, LEGACY_MANIFEST), "utf8");
    const neutralBytes = readFileSync(join(base, NEUTRAL_MANIFEST), "utf8");
    assert.equal(legacyBytes, generated);
    assert.equal(neutralBytes, generated);
    assert.equal(legacyBytes.endsWith("\n\n"), false);
    assert.equal(neutralBytes.endsWith("\n\n"), false);
    assert.equal(neutralBytes.slice(-"  providerGate: visible-not-bypassed\n".length), "  providerGate: visible-not-bypassed\n");
    assert.equal(planProjectAuthorityMigration({ rootDir: base }).status, "noop");
  });
  ok("neutral authority is a no-op", () => {
    const base = root(); legacy(base); assert.equal(applyProjectAuthorityMigration(planProjectAuthorityMigration({ rootDir: base }), { rootDir: base, activate: true }).status, "applied");
    const plan = planProjectAuthorityMigration({ rootDir: base }); assert.equal(plan.status, "noop"); assert.equal(applyProjectAuthorityMigration(plan, { rootDir: base }).status, "noop");
  });
  ok("a remote checkout mixed layer has an explicit, preserving legacy adoption path", () => {
    const base = root();
    git(base, ["init", "-q"]);
    legacy(base);
    const provisional = "schema: pipeline.manifest.v0\nprovisional: kickoff\n";
    write(base, NEUTRAL_MANIFEST, provisional);
    const plan = planProjectAuthorityMigration({ rootDir: base });
    assert.equal(readProjectAuthority({ rootDir: base }).status, "mixed");
    assert.equal(plan.status, "provenance-rejected");
    assert.equal(plan.code, "PA-PROVENANCE-REQUIRED");
    assert.equal(readFileSync(join(base, NEUTRAL_MANIFEST), "utf8"), provisional);
  });
  ok("byte-identical self-application adopts with persisted receipt and replays as noop", () => {
    const base = root(); git(base, ["init", "-q"]); legacy(base);
    write(base, NEUTRAL_MANIFEST, "schema: pipeline.manifest.v0\nprovisional: kickoff\n");
    cpSync(MODULE_PLUGIN_ROOT, join(base, "plugins/pipeline-core"), { recursive: true });
    git(base, ["add", "."]); git(base, ["-c", "user.email=test@example.invalid", "-c", "user.name=Test", "commit", "-qm", "fixture"]);
    const refsBefore = { commit: git(base, ["rev-parse", "HEAD"]), tree: git(base, ["rev-parse", "HEAD^{tree}"]), branch: git(base, ["branch", "--show-current"]) };
    const provenance = inspectProjectAuthorityProvenance({ rootDir: base });
    assert.equal(provenance.status, "ready");
    const plan = planProjectAuthorityMigration({ rootDir: base, provenance });
    assert.equal(plan.status, "ready"); assert.equal(plan.operation, "adopt-existing-neutral");
    const applied = applyProjectAuthorityMigration(plan, { rootDir: base, activate: true });
    assert.equal(applied.status, "applied"); assert.equal(applied.adoptionReceipt.schema, "pipeline.project-authority-adoption-receipt.v1");
    assert.equal(existsSync(join(base, ".git/agent-pipeline/project-authority-adoption")), true);
    assert.deepEqual({ commit: git(base, ["rev-parse", "HEAD"]), tree: git(base, ["rev-parse", "HEAD^{tree}"]), branch: git(base, ["branch", "--show-current"]) }, refsBefore);
    const replay = planProjectAuthorityMigration({ rootDir: base, provenance: inspectProjectAuthorityProvenance({ rootDir: base }) });
    assert.equal(replay.status, "noop");
  });
  ok("schema-valid downstream receipt-bound adoption plans and applies", () => {
    const base = root(); git(base, ["init", "-q"]); legacy(base);
    write(base, NEUTRAL_MANIFEST, "schema: pipeline.manifest.v0\nprovisional: downstream\n");
    cpSync(MODULE_PLUGIN_ROOT, join(base, "plugins/pipeline-core"), { recursive: true });
    git(base, ["add", "."]); git(base, ["-c", "user.email=test@example.invalid", "-c", "user.name=Test", "commit", "-qm", "fixture"]);
    const first = inspectProjectAuthorityProvenance({ rootDir: base });
    const seed = planProjectAuthorityMigration({ rootDir: base, provenance: first });
    assert.equal(seed.status, "ready");
    const receipt = {
      schema: "pipeline.project-authority-adoption-receipt.v1", version: "project-authority.v1", operation: "adopt-existing-neutral",
      planSha256: "a".repeat(64), entryCount: 1, sanitized: true,
      manifestVersion: first.manifestVersion, manifestSha256: first.manifestSha256, packageSha256: first.packageSha256,
    };
    receipt.receiptSha256 = createHash("sha256").update(JSON.stringify(receipt)).digest("hex");
    const downstream = planProjectAuthorityMigration({ rootDir: base, provenance: { ...first, operation: "adopt-existing-neutral", compatibility: "byte-identical-self-application", receipt } });
    assert.equal(downstream.status, "ready");
    assert.equal(applyProjectAuthorityMigration(downstream, { rootDir: base, activate: true }).status, "applied");
  });
  ok("provenance field drift table rejects before adoption writes", () => {
    const cases = [
      ["commit", (p) => ({ ...p, sourceCommit: "f".repeat(40) })],
      ["tree", (p) => ({ ...p, sourceTree: "e".repeat(40) })],
      ["branch", (p) => ({ ...p, branch: "other-branch" })],
      ["upstream", (p) => ({ ...p, upstream: "origin/other" })],
      ["clean", (p) => ({ ...p, clean: !p.clean })],
      ["manifest", (p) => ({ ...p, manifestVersion: "other" })],
      ["package", (p) => ({ ...p, packageSha256: "b".repeat(64) })],
      ["contract", (p) => ({ ...p, contractVersion: "project-authority.v0" })],
      ["operation", (p) => ({ ...p, operation: "migrate-legacy" })],
    ];
    for (const [name, mutate] of cases) {
      const base = root(); git(base, ["init", "-q"]); legacy(base);
      write(base, NEUTRAL_MANIFEST, `schema: pipeline.manifest.v0\nprovisional: ${name}\n`);
      cpSync(MODULE_PLUGIN_ROOT, join(base, "plugins/pipeline-core"), { recursive: true });
      git(base, ["add", "."]); git(base, ["-c", "user.email=test@example.invalid", "-c", "user.name=Test", "commit", "-qm", "fixture"]);
      const provenance = inspectProjectAuthorityProvenance({ rootDir: base });
      assert.equal(provenance.status, "ready", name);
      const plan = planProjectAuthorityMigration({ rootDir: base, provenance: mutate(provenance) });
      assert.equal(plan.status, "provenance-rejected", name);
      assert.equal(existsSync(join(base, NEUTRAL_STATE)), false, name);
    }
  });
  ok("source and destination drift reject before writes", () => {
    const base = root(); legacy(base); let plan = planProjectAuthorityMigration({ rootDir: base }); write(base, LEGACY_MANIFEST, "changed\n");
    assert.equal(applyProjectAuthorityMigration(plan, { rootDir: base, activate: true }).status, "rejected");
    assert.equal(existsSync(join(base, NEUTRAL_MANIFEST)), false);
    const second = root(); legacy(second); plan = planProjectAuthorityMigration({ rootDir: second }); write(second, NEUTRAL_MANIFEST, "external\n");
    assert.equal(applyProjectAuthorityMigration(plan, { rootDir: second, activate: true }).status, "rejected");
    assert.equal(readFileSync(join(second, NEUTRAL_MANIFEST), "utf8"), "external\n");
  });
  ok("ordinary write failure rolls back preimages", () => {
    const base = root(); legacy(base); const plan = planProjectAuthorityMigration({ rootDir: base });
    const result = applyProjectAuthorityMigration(plan, { rootDir: base, activate: true, interruptAfterRename: ({ index }) => { if (index === 0) throw new Error("forced write failure"); } });
    assert.equal(result.status, "rolled-back"); assert.equal(readProjectAuthority({ rootDir: base }).source, "legacy");
    assert.equal(existsSync(join(base, NEUTRAL_MANIFEST)), false);
  });
  ok("interruption requires previewed recovery and restores legacy view", () => {
    const base = root(); legacy(base); const plan = planProjectAuthorityMigration({ rootDir: base });
    assert.equal(applyProjectAuthorityMigration(plan, { rootDir: base, activate: true, interruptAfterRename: () => true }).status, "interrupted"); interruptedRoot = base;
    const recovery = planPendingProjectAuthorityRecovery({ rootDir: interruptedRoot });
    assert.equal(recovery.status, "ready"); assert.equal(applyPendingProjectAuthorityRecovery(recovery, { rootDir: base }).status, "activation-required");
    assert.equal(applyPendingProjectAuthorityRecovery(recovery, { rootDir: interruptedRoot, activate: true }).status, "recovered");
    assert.equal(readProjectAuthority({ rootDir: interruptedRoot }).source, "legacy"); assert.equal(existsSync(join(interruptedRoot, NEUTRAL_MANIFEST)), false);
  });
  ok("recovery refuses journal drift", () => {
    const base = root(); legacy(base); const plan = planProjectAuthorityMigration({ rootDir: base });
    assert.equal(applyProjectAuthorityMigration(plan, { rootDir: base, activate: true, interruptAfterRename: () => true }).status, "interrupted");
    const recovery = planPendingProjectAuthorityRecovery({ rootDir: base }); write(base, ".pipeline-project-authority-migration/journal.json", "{}\n");
    assert.equal(applyPendingProjectAuthorityRecovery(recovery, { rootDir: base, activate: true }).status, "rejected");
  });
  ok("artifact resolution follows a ready neutral authority for every kind", () => {
    const base = root(); neutral(base, { schema: "pipeline.state.v0" });
    for (const [kind, tiers] of Object.entries(AUTHORITY_ARTIFACTS)) {
      const resolved = resolveAuthorityArtifactPath(kind, { rootDir: base });
      assert.equal(resolved.authorityStatus, "ready", kind);
      assert.equal(resolved.source, "neutral", kind);
      assert.equal(resolved.relPath, tiers.neutral, kind);
      assert.equal(resolved.path, join(base, tiers.neutral), kind);
      assert.equal(resolved.exists, true, kind);
    }
  });
  ok("artifact resolution follows a ready legacy authority for every kind", () => {
    const base = root(); legacy(base);
    for (const [kind, tiers] of Object.entries(AUTHORITY_ARTIFACTS)) {
      const resolved = resolveAuthorityArtifactPath(kind, { rootDir: base });
      assert.equal(resolved.authorityStatus, "ready", kind);
      assert.equal(resolved.source, "legacy", kind);
      assert.equal(resolved.relPath, tiers.legacy, kind);
      assert.equal(resolved.exists, true, kind);
    }
  });
  ok("a project with no authority keeps the legacy path a hardcoded reader used", () => {
    const base = root();
    const resolved = resolveAuthorityArtifactPath("manifest", { rootDir: base });
    assert.equal(resolved.authorityStatus, "missing");
    assert.equal(resolved.source, "legacy");
    assert.equal(resolved.relPath, LEGACY_MANIFEST);
    assert.equal(resolved.exists, false);
  });
  ok("an unresolvable authority still prefers the tier whose file exists", () => {
    // Neutral manifest present, neutral State absent, legacy State present:
    // the authority is `mixed`, so no reader may be made stricter by routing.
    const base = root(); legacy(base);
    write(base, NEUTRAL_MANIFEST, "schema: pipeline.manifest.v0\n");
    assert.equal(readProjectAuthority({ rootDir: base }).status, "mixed");
    const manifest = resolveAuthorityArtifactPath("manifest", { rootDir: base });
    assert.equal(manifest.authorityStatus, "mixed");
    assert.equal(manifest.relPath, NEUTRAL_MANIFEST);
    assert.equal(manifest.exists, true);
    const calibration = resolveAuthorityArtifactPath("calibration", { rootDir: base });
    assert.equal(calibration.relPath, LEGACY_CALIBRATION);
    assert.equal(calibration.exists, true);
  });
  ok("a marketplace install provisions its own provenance copy and reaches the adoption path", () => {
    const base = root(); marketplace(base);
    const missing = inspectProjectAuthorityProvenance({ rootDir: base });
    assert.equal(readProjectAuthority({ rootDir: base }).status, "mixed");
    assert.equal(missing.status, "unavailable");
    assert.equal(missing.code, "PA-VENDOR-COPY-MISSING");
    assert.equal(planProjectAuthorityMigration({ rootDir: base }).code, "PA-PROVENANCE-REQUIRED");
    const plan = planVendoredPackageSync({ rootDir: base });
    assert.equal(plan.status, "ready");
    assert.equal(plan.destinationRoot, VENDORED);
    assert.equal(plan.destinationState, "missing");
    assert.deepEqual(plan.targets.map(({ path, action }) => ({ path, action })), [{ path: VENDORED, action: "create-vendored-package" }]);
    assert.equal(applyVendoredPackageSync(plan, { rootDir: base }).status, "activation-required");
    assert.equal(existsSync(join(base, VENDORED)), false);
    const applied = applyVendoredPackageSync(plan, { rootDir: base, activate: true });
    assert.equal(applied.status, "applied");
    assert.equal(applied.packageSha256, plan.packageSha256);
    assert.equal(applied.fileCount, plan.fileCount);
    const proven = inspectProjectAuthorityProvenance({ rootDir: base });
    assert.equal(proven.status, "ready");
    assert.equal(proven.code, undefined);
    assert.equal(proven.packageSha256, applied.packageSha256);
    const migration = planProjectAuthorityMigration({ rootDir: base, provenance: proven });
    assert.equal(migration.status, "ready");
    assert.equal(migration.operation, "adopt-existing-neutral");
    assert.equal(planVendoredPackageSync({ rootDir: base }).status, "noop");
    assert.equal(applyVendoredPackageSync(plan, { rootDir: base, activate: true }).status, "rejected");
  });
  ok("a stale vendored copy is replaced exactly and a current one is a no-op", () => {
    const base = root(); marketplace(base);
    cpSync(MODULE_PLUGIN_ROOT, join(base, VENDORED), { recursive: true });
    assert.equal(planVendoredPackageSync({ rootDir: base }).status, "noop");
    assert.equal(inspectProjectAuthorityProvenance({ rootDir: base }).status, "ready");
    write(base, `${VENDORED}/stale-extra-file.txt`, "drift\n");
    assert.equal(inspectProjectAuthorityProvenance({ rootDir: base }).code, "PA-VENDOR-COPY-STALE");
    const plan = planVendoredPackageSync({ rootDir: base });
    assert.equal(plan.status, "ready");
    assert.equal(plan.destinationState, "present");
    assert.equal(plan.targets[0].action, "replace-vendored-package");
    assert.notEqual(plan.destinationSha256, plan.packageSha256);
    assert.equal(applyVendoredPackageSync(plan, { rootDir: base, activate: true }).status, "applied");
    assert.equal(existsSync(join(base, VENDORED, "stale-extra-file.txt")), false);
    assert.equal(inspectProjectAuthorityProvenance({ rootDir: base }).status, "ready");
  });
  ok("the vendored sync refuses every unproven destination without writing anything", () => {
    const notIgnored = root(); marketplace(notIgnored, { ignore: false });
    const required = planVendoredPackageSync({ rootDir: notIgnored });
    assert.equal(required.status, "gitignore-required");
    assert.equal(required.code, "PA-VENDOR-COPY-NOT-IGNORED");
    assert.match(required.diagnostics[0], /\/plugins\/pipeline-core\//u);
    assert.equal(existsSync(join(notIgnored, VENDORED)), false);
    // The refusal names the line to add; it never writes a .gitignore itself.
    assert.equal(existsSync(join(notIgnored, ".gitignore")), false);

    const tracked = root(); marketplace(tracked);
    write(tracked, `${VENDORED}/own.txt`, "the project's own bytes\n");
    git(tracked, ["add", "-f", `${VENDORED}/own.txt`]);
    assert.equal(planVendoredPackageSync({ rootDir: tracked }).status, "tracked-destination");
    assert.equal(readFileSync(join(tracked, VENDORED, "own.txt"), "utf8"), "the project's own bytes\n");

    const symlinked = root(); marketplace(symlinked);
    write(symlinked, `${VENDORED}/kept.txt`, "kept\n");
    symlinkSync(join(symlinked, LEGACY_CALIBRATION), join(symlinked, VENDORED, "escape.json"));
    assert.equal(inspectProjectAuthorityProvenance({ rootDir: symlinked }).code, "PA-VENDOR-COPY-UNKNOWN");
    assert.equal(planVendoredPackageSync({ rootDir: symlinked }).status, "invalid-destination");
    assert.equal(readFileSync(join(symlinked, VENDORED, "kept.txt"), "utf8"), "kept\n");

    const bare = root();
    // Keep the fixture a true non-repository even when a caller deliberately places TMPDIR
    // below a checkout. Git otherwise discovers the parent checkout and invalidates this case.
    const priorGitCeilingDirectories = process.env.GIT_CEILING_DIRECTORIES;
    try {
      process.env.GIT_CEILING_DIRECTORIES = dirname(bare);
      assert.equal(planVendoredPackageSync({ rootDir: bare }).status, "ignore-evidence-unavailable");
    } finally {
      if (priorGitCeilingDirectories === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = priorGitCeilingDirectories;
    }
    assert.equal(existsSync(join(bare, VENDORED)), false);
    assert.equal(planVendoredPackageSync({ rootDir: join(bare, "absent") }).status, "invalid-root");
  });
  ok("the vendored sync apply refuses an unauthenticated, drifted or unverified write", () => {
    const base = root(); marketplace(base);
    assert.equal(applyVendoredPackageSync({ status: "ready" }, { rootDir: base, activate: true }).status, "rejected");
    const mutated = planVendoredPackageSync({ rootDir: base });
    mutated.fileCount += 1;
    assert.equal(applyVendoredPackageSync(mutated, { rootDir: base, activate: true }).status, "rejected");
    assert.equal(existsSync(join(base, VENDORED)), false);

    const foreign = root(); marketplace(foreign);
    const foreignPlan = planVendoredPackageSync({ rootDir: foreign });
    assert.equal(applyVendoredPackageSync(foreignPlan, { rootDir: base, activate: true }).status, "rejected");
    assert.equal(existsSync(join(base, VENDORED)), false);

    write(foreign, `${VENDORED}/appeared.txt`, "someone else wrote here\n");
    const drifted = applyVendoredPackageSync(foreignPlan, { rootDir: foreign, activate: true });
    assert.equal(drifted.status, "rejected");
    assert.equal(drifted.reason, "vendored package destination changed since planning");
    assert.equal(readFileSync(join(foreign, VENDORED, "appeared.txt"), "utf8"), "someone else wrote here\n");

    const corrupted = root(); marketplace(corrupted);
    const corruptPlan = planVendoredPackageSync({ rootDir: corrupted });
    const readback = applyVendoredPackageSync(corruptPlan, { rootDir: corrupted, activate: true, interruptAfterCopy: () => {
      write(corrupted, `${VENDORED}/.codex-plugin/plugin.json`, "{\"version\":\"0.0.0-corrupt\"}\n");
      return false;
    } });
    assert.equal(readback.status, "rejected");
    assert.equal(readback.reason, "vendored package readback failed");
    // A copy that failed verification is never mistaken for provenance.
    assert.equal(inspectProjectAuthorityProvenance({ rootDir: corrupted }).code, "PA-VENDOR-COPY-STALE");
  });
  ok("an unknown artifact kind is a caller error, not a silent legacy fallback", () => {
    assert.throws(() => resolveAuthorityArtifactPath("settings", { rootDir: root() }), TypeError);
  });
  // NVA-PAWINACL-1: privateAdoptionArchive()'s directory-safety check on
  // POSIX vs. win32. loadedPackageEvidence() is reached on every success
  // path (even with zero targets), so these fixtures need the vendored
  // package copy the "byte-identical self-application" test above also
  // uses -- but not a commit, since privateAdoptionArchive() never calls
  // gitEvidence().
  ok("privateAdoptionArchive succeeds unchanged on the default POSIX path", () => {
    const base = root(); git(base, ["init", "-q"]);
    cpSync(MODULE_PLUGIN_ROOT, join(base, VENDORED), { recursive: true });
    const record = projectAuthorityInternals.privateAdoptionArchive(base, "a".repeat(64), []);
    assert.equal(record.entryCount, 0);
    assert.equal(record.receipt.schema, "pipeline.project-authority-adoption-receipt.v1");
    const archive = join(base, ".git", "agent-pipeline", "project-authority-adoption", "a".repeat(64));
    assert.equal(existsSync(archive), true);
    assert.equal(lstatSync(archive).mode & 0o077, 0);
  });
  ok("privateAdoptionArchive's win32 path genuinely bypasses the POSIX mode-bit check, not merely passing coincidentally", () => {
    const base = root(); git(base, ["init", "-q"]);
    cpSync(MODULE_PLUGIN_ROOT, join(base, VENDORED), { recursive: true });
    const hardenCalls = [];
    const record = projectAuthorityInternals.privateAdoptionArchive(base, "b".repeat(64), [], {
      platform: "win32",
      hardenWindowsPrivateDirectoryFn(path) {
        hardenCalls.push(path);
        // Corrupt the POSIX mode bits AFTER creation, from inside the mock --
        // if the win32 branch still consulted archiveInfo.mode, this would
        // now fail. It must succeed anyway: win32 trusts only this DACL
        // primitive's returned status, never the POSIX mode bits.
        chmodSync(path, 0o777);
        return { status: "secure" };
      },
    });
    const archive = join(base, ".git", "agent-pipeline", "project-authority-adoption", "b".repeat(64));
    assert.deepEqual(hardenCalls, [archive]);
    assert.notEqual(lstatSync(archive).mode & 0o077, 0);
    assert.equal(record.entryCount, 0);
  });
  ok("privateAdoptionArchive's win32 path throws the unchanged error when DACL hardening reports non-secure", () => {
    const base = root(); git(base, ["init", "-q"]);
    assert.throws(() => projectAuthorityInternals.privateAdoptionArchive(base, "c".repeat(64), [], {
      platform: "win32",
      hardenWindowsPrivateDirectoryFn() { return { status: "insecure", reason: "private path DACL grants a non-owner principal" }; },
    }), /^Error: project authority adoption archive is unsafe$/);
  });
  // D56 (2): the ledger helper places the guard-override ledger outside the tracked tree.
  ok("the guard-override ledger lives under the common Git directory, leaves the tree clean and is shared by a worktree", () => {
    const base = realpathSync(root()); git(base, ["init", "-q"]);
    git(base, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-q", "-m", "base"]);
    const ledger = guardOverrideLedger(base);
    assert.equal(ledger.path, join(base, ".git", "agent-pipeline", "guard-override.log.jsonl"));
    assert.equal(ledger.label, `<git-common-dir>/${GUARD_OVERRIDE_LEDGER}`);
    assert.equal(appendGuardOverrideLedgerEntry(ledger, { rule: "GG-01", token: "t1" }), true);
    if (process.platform !== "win32") assert.equal(lstatSync(ledger.path).mode & 0o777, 0o600, "a new ledger file is owner-only");
    assert.equal(git(base, ["status", "--porcelain", "--untracked-files=all"]), "", "an override entry no longer dirties the tree");
    const worktree = join(base, "wt");
    git(base, ["worktree", "add", "-q", "--detach", worktree]);
    assert.equal(guardOverrideLedger(realpathSync(worktree)).path, ledger.path, "every worktree of the repository shares one ledger");
  });
  ok("an older tree ledger keeps counting as consumed, and a root without Git keeps the tree ledger", () => {
    const base = realpathSync(root()); git(base, ["init", "-q"]);
    write(base, NEUTRAL_GUARD_AUDIT, "{\"rule\":\"GG-01\",\"token\":\"old\"}\nnot json\n");
    const ledger = guardOverrideLedger(base);
    assert.equal(appendGuardOverrideLedgerEntry(ledger, { rule: "GG-01", token: "new" }), true);
    assert.deepEqual(readGuardOverrideLedgerEntries(ledger).map((entry) => entry.token), ["old", "new"],
      "the tree entries are read first, so an override used before the move cannot be replayed; a corrupt line is skipped");
    assert.equal(appendGuardOverrideLedgerEntry(ledger, {}, { append() { throw new Error("disk full"); } }), false, "a failed append fails closed");
    const plain = realpathSync(root());
    const fallback = guardOverrideLedger(plain, { treeFallback: LEGACY_GUARD_AUDIT });
    assert.equal(fallback.path, join(plain, LEGACY_GUARD_AUDIT));
    assert.equal(fallback.label, LEGACY_GUARD_AUDIT);
    assert.deepEqual(fallback.readPaths, [join(plain, NEUTRAL_GUARD_AUDIT), join(plain, LEGACY_GUARD_AUDIT)]);
  });
  // C75 AA (AC-264, Claude 070_15 V1): an empty or whitespace-only legacy lifecycle State file (a stray `touch .claude/pipeline-state.json`) is harmless and never
  // locks the project; any other legacy content keeps the retirement route. Written before the change.
  ok("C75 AA an empty or whitespace-only legacy State beside neutral authority reads ready and is named a leftover; any other content still requires retirement", () => {
    for (const blank of ["", " \n", "\t\r\n  \n"]) {
      const base = root(); neutral(base, { schema: "pipeline.state.v0" }); write(base, LEGACY_STATE, blank);
      const current = readProjectAuthority({ rootDir: base });
      assert.equal(current.status, "ready", JSON.stringify(blank));
      assert.equal(current.source, "neutral");
      assert.equal(current.state, NEUTRAL_STATE, "the neutral State stays the one read");
      assert.equal(current.legacyStateLeftover, LEGACY_STATE, "the harmless leftover is named");
      assert.equal(resolveProjectAuthorityPaths({ rootDir: base }).state, NEUTRAL_STATE);
    }
    // the same leftover with no neutral State at all is not "mixed" either
    const lone = root(); neutral(lone, { schema: "pipeline.state.v0" }); rmSync(join(lone, NEUTRAL_STATE)); write(lone, LEGACY_STATE, "");
    assert.equal(readProjectAuthority({ rootDir: lone }).status, "ready");
    // any other content, even valid empty JSON, keeps today's route
    for (const content of ["{}", "{\"schema\":\"pipeline.state.v0\"}\n", "x", "\u0000"]) {
      const base = root(); neutral(base, { schema: "pipeline.state.v0" }); write(base, LEGACY_STATE, content);
      const current = readProjectAuthority({ rootDir: base });
      assert.equal(current.status, "migration-required", JSON.stringify(content));
      assert.equal(current.code, "PA-LEGACY-STATE-RETIREMENT-REQUIRED");
      assert.equal(current.legacyStateLeftover, undefined);
    }
    // a legacy manifest-only project with a blank legacy State is still a legacy-source project (no neutral authority): unchanged
    const legacyOnly = root(); legacy(legacyOnly, { state: false }); write(legacyOnly, LEGACY_STATE, "");
    assert.equal(readProjectAuthority({ rootDir: legacyOnly }).source, "legacy");
  });
} finally { for (const entry of roots) rmSync(entry, { recursive: true, force: true }); }

assert.equal(cases.length, 39, "the complete project authority corpus must be registered before execution begins");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({
  cases: cases,
  fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536"),
});
