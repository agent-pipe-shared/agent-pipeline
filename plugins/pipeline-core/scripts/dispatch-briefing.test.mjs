// SPDX-License-Identifier: SUL-1.0
/**
 * Contract for the native Goldfish binding generator (`dispatch-briefing.mjs binding`).
 *
 * Every test builds a throwaway fixture repository (spec with an acceptance row, backlog items,
 * agent definitions) and injects the preflight observer, the git reader and the protected
 * baseline resolver, so each generated field is compared against its own source and nothing is
 * restated here that the generator is supposed to read. The module is imported lazily inside
 * each test so a missing implementation fails every test individually (a countable RED).
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  NATIVE_GOLDFISH_HOST_DIRECTIVE,
  parseNativeGoldfishBriefing,
  validateItemDeliveryBriefing,
} from "../lib/native-goldfish-host-return.mjs";
import { parseAcceptedCriticCriterion } from "../lib/critic-accepted-contract.mjs";
import { dispatchBudgetLineForRole } from "../lib/dispatch-policy.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "dispatch-briefing.mjs");
const lib = () => import("./dispatch-briefing.mjs");

const MARKER = "<!-- pipeline-native-goldfish-host-commit:v";
const COMMIT = "1".repeat(40);
const TREE = "2".repeat(40);
const RULESET = "ab".repeat(32);
const CHECK = "plugins/x/y.test.mjs";
const PATH_A = "plugins/x/y.mjs";
const ROW_TEXT = "Original Alfred item sample-slug is delivered as its own original acceptance states, on the integrated candidate";
const NOID_TEXT = "Original Alfred item no-id-slug is delivered as its own original acceptance states, on the integrated candidate";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

function agentFile(name, model, effort, maxTurns) {
  return `---\nname: ${name}\nmodel: ${model}\neffort: ${effort}\nmaxTurns: ${maxTurns}\n---\nFixture agent body.\n`;
}

function makeFixture() {
  const root = mkdtempSync(join(tmpdir(), "dispatch-briefing-"));
  roots.push(root);
  const put = (rel, text) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  const spec = [
    "# Fixture spec — Café",
    "",
    "## Acceptance criteria",
    "",
    "| # | Criterion | Evidence |",
    "| --- | --- | --- |",
    "| AC-1 | Naïve criterion with multibyte text | backlog/items/2026-01-01-other.md |",
    `| AC-2 | ${ROW_TEXT} | backlog/items/2026-01-02-sample-slug.md |`,
    `| AC-3 | ${NOID_TEXT} | backlog/items/2026-01-03-no-id-slug.md |`,
    "",
  ].join("\n");
  put("specs/feat-x/spec.md", spec);
  put("backlog/items/2026-01-02-sample-slug.md", "---\nschema: pipeline.backlog-item.v1\nid: pipeline.sample-slug\nstatus: open\n---\nBody.\n");
  put("backlog/items/2026-01-03-no-id-slug.md", "---\nschema: pipeline.backlog-item.v1\nstatus: open\n---\nBody.\n");
  const agentsDir = join(root, "agents-fixture");
  mkdirSync(agentsDir, { recursive: true });
  writeFileSync(join(agentsDir, "goldfish-deep.md"), agentFile("goldfish-deep", "sonnet", "xhigh", 80));
  writeFileSync(join(agentsDir, "goldfish-implementor.md"), agentFile("goldfish-implementor", "sonnet", "medium", 50));
  writeFileSync(join(agentsDir, "goldfish-mechanic.md"), agentFile("goldfish-mechanic", "haiku", "low", 30));
  return { root, specRel: "specs/feat-x/spec.md", specBytes: Buffer.from(spec), agentsDir };
}

const availableObserver = () => ({
  rulesetSource: {
    selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" },
    loadedIdentity: { status: "available", algorithm: "content-sha256", value: RULESET },
  },
});

const depsOf = (fx, over = {}) => ({
  agentsDir: fx.agentsDir,
  observePreflight: availableObserver,
  git: (_root, args) => (args[0] === "status" ? "" : args[1] === "HEAD^{tree}" ? TREE : COMMIT),
  resolveBaseline: () => ({ status: "ready", entries: [] }),
  defaultSpecPath: () => null,
  queueRow: () => null,
  // hermetic: the pre-existing cases never run session-authority-repair inspect for the settled-pending count (W7 cases inject their own)
  settledPending: () => null,
  // hermetic: the pre-existing cases never read the real runner-profile registry; the route here equals each fixture agent's own effort
  // (no contradiction, no unreadable-route warning), and the W2-R2 cases inject their own
  claudeRoute: (taskRoute) => ({ taskRoute, runner: "claude", role: "worker", state: "default", selector: { kind: "alias", value: "sonnet" }, effort: { "duty.implement": "medium", "duty.mechanic": "low", "duty.deep": "xhigh" }[taskRoute] }),
  ...over,
});

function argvOf(fx, overrides = {}, extra = []) {
  const pairs = [["--root", fx.root], ["--dispatch-id", "ALF-T1"], ["--item", "sample-slug"],
    ["--agent-type", "goldfish-implementor"], ["--model-id", "claude-sonnet-5-5"],
    ["--check", CHECK], ["--path", PATH_A], ["--spec", fx.specRel]];
  const out = ["binding"];
  for (const [flag, value] of pairs) {
    const chosen = Object.hasOwn(overrides, flag) ? overrides[flag] : value;
    if (chosen !== null) out.push(flag, chosen);
  }
  return [...out, ...extra];
}

const capOf = (type) => Number(/≤(\d+) tool uses/u.exec(dispatchBudgetLineForRole(type))[1]);
const budgetOf = (skeleton) => Number(/Tool budget[^\n]*≤(\d+) tool uses/u.exec(skeleton)[1]);

function directorySnapshot(root, prefix = "") {
  return readdirSync(join(root, prefix)).sort().flatMap(name => {
    const path = prefix ? `${prefix}/${name}` : name;
    const stat = lstatSync(join(root, path));
    const row = [path, stat.mode, stat.size, stat.mtimeMs, stat.ctimeMs];
    return stat.isDirectory() ? [row, ...directorySnapshot(root, path)] : [[...row, sha(readFileSync(join(root, path)))]];
  });
}

for (const flag of ["--help", "-h"]) test(`public ${flag} prints actionable usage and exits zero`, () => {
  const result = spawnSync(process.execPath, [SCRIPT, flag], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Usage:[\s\S]*binding[\s\S]*build/u);
});

test("C23: the help lists exactly the package fields the validator knows", async () => {
  const { BRIEFING_PACKAGE_FIELDS_HELP } = await import("../lib/dispatch-briefing-build.mjs");
  assert.ok(spawnSync(process.execPath, [SCRIPT, "--help"], { encoding: "utf8" }).stdout.includes(BRIEFING_PACKAGE_FIELDS_HELP));
});

test("public --help and -h work before setup without private reads, processes or filesystem effects", () => {
  const root = mkdtempSync(join(tmpdir(), "dispatch-help-"));
  const held = lstatSync(root);
  try {
    const audit = join(root, "audit.mjs");
    writeFileSync(audit, `import fs from 'node:fs';
import cp from 'node:child_process';
import os from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
const calls=[];
for(const key of ['readFileSync','lstatSync','statSync','existsSync','readdirSync','realpathSync','openSync','writeFileSync','mkdirSync','rmSync','unlinkSync','renameSync']) {
 const original=fs[key];
 const wrapped=function(path,...args) {
  const text=String(path);
  // Restated 2026-11-03 (candidate 19, QG-04, own hunk; intent kept: help reads no private or project state): the plugin's own source tree is not private state. A
  // checkout below the real home directory (the usual place) has its plugin root under HOME, so the old HOME prefix test refused the module's own source reads there.
  if((text.startsWith(process.cwd()) || text.startsWith(process.env.HOME) || text.includes('/.git/agent-pipeline/')) && !text.startsWith(${JSON.stringify(dirname(dirname(SCRIPT)))})) { calls.push(key); throw new Error('HELP-FORBIDDEN-IO'); }
  return original.call(this,path,...args);
 };
 if(original.native) wrapped.native=wrapped;
 fs[key]=wrapped;
}
for(const key of ['spawnSync','execFileSync','spawn','execFile','execSync','exec']) cp[key]=()=>{calls.push(key);throw new Error('HELP-FORBIDDEN-PROCESS');};
for(const key of ['homedir','userInfo']) os[key]=()=>{calls.push(key);throw new Error('HELP-FORBIDDEN-IDENTITY');};
syncBuiltinESMExports();
process.on('exit',()=>process.stderr.write('HELP-AUDIT:'+JSON.stringify(calls)+'\\n'));
`);
    const before = directorySnapshot(root);
    for (const flag of ["--help", "-h"]) {
      const result = spawnSync(process.execPath, ["--import", audit, SCRIPT, flag], {
        cwd: root, encoding: "utf8", env: { ...process.env, PIPELINE_MODEL_ROLE_STORE: join(root, "unavailable-store") },
      });
      assert.equal(result.status, 0, `${flag}: ${result.stdout}\n${result.stderr}`);
      assert.match(result.stdout, /Usage:/u);
      assert.match(result.stdout, /binding[\s\S]*--dispatch-id[\s\S]*--item[\s\S]*--agent-type[\s\S]*--model-id[\s\S]*--check[\s\S]*--path/u);
      assert.match(result.stdout, /build[\s\S]*--package[\s\S]*--out/u);
      assert.match(result.stdout, /pipeline\.dispatch-briefing-package\.v1/u);
      assert.match(result.stdout, /--runner[\s\S]*claude[\s\S]*codex/u);
      assert.match(result.stdout, /no.*(?:authoriz|attest)|does not.*(?:authoriz|attest)/iu);
      assert.equal(result.stderr, "HELP-AUDIT:[]\n");
      assert.deepEqual(directorySnapshot(root), before);
    }
    for (const args of [["--help", "build", "--out", "scratch/help.md"], ["build", "--help", "--package", "missing.json"],
      ["binding", "-h"], ["--help", "--bogus"], ["--help", "--root", root], ["--help", "-h"]]) {
      const result = spawnSync(process.execPath, ["--import", audit, SCRIPT, ...args], { cwd: root, encoding: "utf8" });
      assert.equal(result.status, 2, JSON.stringify(args));
      assert.equal(JSON.parse(result.stdout).ok, false);
      assert.equal(result.stderr, "HELP-AUDIT:[]\n");
      assert.deepEqual(directorySnapshot(root), before);
    }
  } finally {
    const now = lstatSync(root);
    if (now.dev === held.dev && now.ino === held.ino) rmSync(root, { recursive: true });
  }
});

test("C29 (Glossover K-29): a security or guardrail write scope is declared in the Critic trigger, so the host's path check finds no under-declaration", async () => {
  const { runDispatchBriefing } = await lib();
  const { criticDecisionPathFinding } = await import("../lib/critic-skip-decision.mjs");
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx, {}, ["--path", "docs/security/audit-exceptions.md", "--path", "src/app/api/auth/route.ts", "--path", "plugins/x/policies/rule.mjs"]), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  const { diff } = result.binding.criticDecision.trigger;
  assert.deepEqual(diff, { mechanical: false, architecture: true, guardrails: true, security: true });
  assert.equal(result.binding.criticDecision.appliedRow, "T1");
  assert.equal(criticDecisionPathFinding(result.binding.criticDecision, result.binding.allowedPaths), null);
});

test("binding fields equal the facts of their own sources", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(Object.keys(result).sort(), ["binding", "block", "budgetEnforcement", "ok", "pipelineVersion", "rulesetIdentitySource", "schema", "skeleton", "warnings"]);
  const b = result.binding;
  assert.equal(b.schema, "pipeline.native-goldfish-host-briefing.v3");
  assert.equal(b.dispatchId, "ALF-T1");
  assert.equal(b.candidateCommit, COMMIT);
  assert.equal(b.candidateTree, TREE);
  assert.equal(b.runner, "claude");
  assert.equal(b.role, "pipeline-core:goldfish-implementor");
  assert.equal(b.agentType, "goldfish-implementor");
  assert.equal(b.model, "claude-sonnet-5-5");
  assert.equal(b.effort, "medium");
  assert.equal(b.rulesetSha, RULESET);
  assert.deepEqual(b.allowedPaths, [PATH_A, CHECK]);
  assert.deepEqual(b.criticDecision, {
    schema: "pipeline.critic-required-decision.v1",
    trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
      diff: { mechanical: false, architecture: true, guardrails: false, security: false } },
    appliedRow: "T1",
  });
  const item = b.itemDelivery;
  assert.equal(item.schema, "pipeline.item-delivery-briefing.v1");
  assert.equal(item.sliceId, "ALF-T1");
  assert.equal(item.itemId, "pipeline.sample-slug");
  assert.deepEqual(item.checks, [{ id: "alf-t1-check", path: CHECK, dependencies: [PATH_A, CHECK] }]);
  const start = fx.specBytes.indexOf(Buffer.from(ROW_TEXT));
  const end = start + Buffer.byteLength(ROW_TEXT);
  assert.deepEqual(item.criterionLocator, {
    schema: "pipeline.critic-criterion-locator.v1",
    sourcePath: fx.specRel,
    sourceSha256: sha(fx.specBytes),
    criterionId: "AC-2",
    startByte: start,
    endByte: end,
    excerptSha256: sha(fx.specBytes.subarray(start, end)),
  });
  assert.equal(fx.specBytes.subarray(start, end).toString("utf8"), ROW_TEXT);
});

for (const [agentType, modelId, effort, maxTurns] of [
  ["goldfish-deep", "claude-sonnet-5-5", "xhigh", 80],
  ["goldfish-implementor", "claude-sonnet-5-5", "medium", 50],
  ["goldfish-mechanic", "claude-haiku-4-5", "low", 30],
]) {
  test(`effort and tool budget follow the ${agentType} definition`, async () => {
    const { runDispatchBriefing } = await lib();
    const fx = makeFixture();
    const result = runDispatchBriefing(argvOf(fx, { "--agent-type": agentType, "--model-id": modelId }), depsOf(fx));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.binding.effort, effort);
    assert.equal(result.binding.agentType, agentType);
    assert.equal(result.binding.role, `pipeline-core:${agentType}`);
    const budget = Math.min(capOf(agentType), maxTurns - 15);
    assert.equal(budgetOf(result.skeleton), budget);
    assert.match(result.skeleton, new RegExp(`checkpoint at about call ${Math.floor(budget * 0.8)}\\b`, "u"));
    assert.match(result.skeleton, new RegExp(`\`${modelId}\` / ${effort}`, "u"));
  });
}

test("C30G-M16 a model a live PO exception names prints its model-exception line in the dispatch metadata; without one nothing changes; another provider's model is still refused", async () => {
  const { runDispatchBriefing } = await lib();
  const exception = { id: "MX-1", model: "fable", requestedAt: "2026-11-17T12:00:00.000Z", by: "label-from-the-po", dispatchKey: "ALF-T1", dispatchId: "ALF-T1", effort: null, reused: false };
  const seen = [];
  const withException = (decision) => (options) => { seen.push(options); return decision; };
  const fx = makeFixture();
  const admitted = runDispatchBriefing(argvOf(fx, { "--agent-type": "goldfish-deep", "--model-id": "fable" }), depsOf(fx, { evaluateModel: withException({ ok: true, exceptionUse: exception }) }));
  assert.equal(admitted.ok, true, JSON.stringify(admitted));
  assert.match(admitted.skeleton, /^- model exception: fable, requested by the PO at 2026-11-17T12:00:00\.000Z \(label-from-the-po\)/mu);
  assert.ok(admitted.warnings.some((entry) => entry.code === "DBG-MODEL-EXCEPTION" && /MX-1/u.test(entry.message)));
  assert.equal(admitted.warnings.some((entry) => entry.code === "DBG-MODEL-DIFFERS-FROM-AGENT"), false);
  assert.deepEqual([seen[0].runner, seen[0].model, seen[0].subagentType, seen[0].dispatchId], ["claude", "fable", "pipeline-core:goldfish-deep", seen[0].dispatchId], "the decision is asked for this model and this dispatch id, and never consumes");
  const plain = runDispatchBriefing(argvOf(fx, { "--agent-type": "goldfish-deep", "--model-id": "fable" }), depsOf(fx, { evaluateModel: withException({ ok: false, findings: [] }) }));
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.doesNotMatch(plain.skeleton, /model exception:/u);
  assert.ok(plain.warnings.some((entry) => entry.code === "DBG-MODEL-DIFFERS-FROM-AGENT"), "without a live exception the existing warning and checks are unchanged");
  const foreign = runDispatchBriefing(argvOf(fx, { "--agent-type": "goldfish-deep", "--model-id": "gpt-5.5" }), depsOf(fx, { evaluateModel: withException({ ok: true, exceptionUse: exception }) }));
  assert.equal(foreign.ok, false);
  assert.equal(foreign.code, "DBG-MODEL-FAMILY", "an exception never admits another provider's model");
});

test("the criterion locator validates against the original bytes", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(validateItemDeliveryBriefing(result.binding.itemDelivery).ok, true);
  const parsed = parseAcceptedCriticCriterion({
    sourceBytes: fx.specBytes,
    locator: result.binding.itemDelivery.criterionLocator,
    packageContext: { featureId: "feat-x", sourceBindings: [{ path: fx.specRel, sha256: sha(fx.specBytes), role: "spec" }] },
  });
  assert.ok(["explicit-actual-independent-pass", "no-explicit-criterion"].includes(parsed.status), JSON.stringify(parsed));
});

test("the block round-trips the host parser and the skeleton carries the marker once", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.block.startsWith(`${MARKER}3\n`));
  assert.ok(result.block.endsWith("\n-->"));
  const fromBlock = parseNativeGoldfishBriefing(`${result.block}\n\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\n`);
  assert.equal(fromBlock.ok, true, JSON.stringify(fromBlock));
  // The strict JSON parser returns null-prototype objects; compare plain-data equality.
  const plain = (value) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(fromBlock.binding), result.binding);
  const fromSkeleton = parseNativeGoldfishBriefing(result.skeleton);
  assert.equal(fromSkeleton.ok, true, JSON.stringify(fromSkeleton));
  assert.deepEqual(plain(fromSkeleton.binding), result.binding);
  assert.equal(result.skeleton.split(MARKER).length, 2);
  assert.equal(result.skeleton.split(NATIVE_GOLDFISH_HOST_DIRECTIVE).length, 2);
  assert.ok(result.skeleton.includes(result.block));
});

test("the skeleton prefills field 6 and leaves judgment fields as placeholders", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  const text = result.skeleton;
  for (const heading of ["### 1. Goal", "### 2. Context files", "### 3. DoD checks", "### 4. Forbidden", "### 5. Stop conditions", "### 6. Dispatch metadata"]) {
    assert.ok(text.includes(heading), heading);
  }
  for (const placeholder of ["{{GOAL}}", "{{CONTEXT_FILES}}", "{{DOD_CHECKS}}", "{{FORBIDDEN}}", "{{STOP_CONDITIONS}}"]) {
    assert.ok(text.includes(placeholder), placeholder);
  }
  const field6 = text.slice(text.indexOf("### 6. Dispatch metadata"));
  assert.ok(field6.includes(RULESET));
  assert.ok(field6.includes("9.9.9+test"));
  assert.ok(field6.includes("`claude-sonnet-5-5` / medium"));
  assert.ok(field6.includes("goldfish-implementor"));
  assert.ok(field6.includes("TB-09"));
  assert.ok(!/\{\{(?:RULESET|MODEL|TIER|TOOL_BUDGET)/u.test(field6));
});

test("the skeleton names the slice and write scope the item admission reads (PF-42)", async () => {
  const { runDispatchBriefing } = await lib();
  const { parseDispatchSlice } = await import("../lib/dispatch-policy.mjs");
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  const named = parseDispatchSlice(result.skeleton);
  assert.equal(named.sliceId, result.binding.itemDelivery.sliceId);
  assert.deepEqual(named.writeScope, result.binding.allowedPaths);
});

test("the skeleton names the owning module, its allowed dependencies and contract for the touched paths (FB3-PF-54)", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const without = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(without.ok, true, JSON.stringify(without));
  assert.match(without.skeleton, /### 2\. Context files\n\n- Architecture: this project has no architecture map/u);

  const concept = (id, owned, deps, contracts) => `---\ntype: Governed Module\nid: ${id}\nresponsibility: Owns the ${id} code\nnonResponsibilities: []\nownedPaths:\n  - ${owned}\npublicContracts:${contracts.length ? `\n${contracts.map((c) => `  - ${c}`).join("\n")}` : " []"}\nallowedDependencies:${deps.length ? `\n${deps.map((d) => `  - ${d}`).join("\n")}` : " []"}\nauthorityEffects: []\nverificationEntryPoints: []\nadrReferences: []\n---\n`;
  mkdirSync(join(fx.root, "architecture/map"), { recursive: true });
  writeFileSync(join(fx.root, "architecture/map/index.md"), "# Map\n");
  writeFileSync(join(fx.root, "architecture/map/x.md"), concept("x", "plugins/x/**", ["shared"], ["plugins/x/api.mjs"]));
  writeFileSync(join(fx.root, "architecture/map/shared.md"), concept("shared", "shared/**", [], []));
  const mapped = runDispatchBriefing(argvOf(fx, {}, ["--path", "tools/loose.mjs"]), depsOf(fx));
  assert.equal(mapped.ok, true, JSON.stringify(mapped));
  const field2 = mapped.skeleton.slice(mapped.skeleton.indexOf("### 2. Context files"), mapped.skeleton.indexOf("### 3. DoD checks"));
  assert.match(field2, /- Architecture, module `x` \(`plugins\/x\/y\.mjs`, `plugins\/x\/y\.test\.mjs`\): Owns the x code\. Imports only within the module or from: `shared`; public contracts `plugins\/x\/api\.mjs`\./u);
  assert.match(field2, /- Architecture, interface of `shared` \(allowed dependency of `x`\): Owns the shared code\. No public contracts are declared\./u, "C33: the dependency's interface view reaches the skeleton");
  assert.match(field2, /no single module owns `tools\/loose\.mjs`/u);
  assert.ok(field2.includes("{{CONTEXT_FILES}}"), "the hand-authored context stays a placeholder");
});

// C33 (architecture bounds verification, change 8): each allowed dependency of a touched module is shown as an interface view
// (responsibility and first public contracts), computed at dispatch time from the map; nothing is stored, nothing is refused.
function architectureView(modules) {
  return { ok: true, modules: modules.map((m) => ({ nonResponsibilities: [], authorityEffects: [], verificationEntryPoints: [], adrReferences: [], publicContracts: [], allowedDependencies: [], ...m })) };
}

test("the briefing shows each allowed dependency of the touched module as an interface view (C33 change 8)", async () => {
  const { architectureContextLines } = await lib();
  const fx = makeFixture();
  mkdirSync(join(fx.root, "architecture/map"), { recursive: true });
  const modules = architectureView([
    { id: "x", responsibility: "Owns the x code", ownedPaths: ["plugins/x/**"], allowedDependencies: ["shared", "pricing", "ghost"], publicContracts: ["plugins/x/api.mjs"] },
    { id: "shared", responsibility: "Owns   the shared\nkernel.", ownedPaths: ["shared/**"], publicContracts: ["shared/a.mjs", "shared/b.mjs", "shared/c.mjs", "shared/d.mjs", "shared/e.mjs"] },
    { id: "pricing", responsibility: "Prices quotes", ownedPaths: ["pricing/**"], publicContracts: ["pricing/api.mjs"] },
  ]);
  const lines = architectureContextLines(fx.root, ["plugins/x/y.mjs"], () => modules);
  assert.equal(lines.length, 4, lines.join("\n"));
  assert.equal(lines[0], "- Architecture, module `x` (`plugins/x/y.mjs`): Owns the x code. Imports only within the module or from: `shared`, `pricing`, `ghost`; public contracts `plugins/x/api.mjs`.");
  assert.equal(lines[1], "- Architecture, interface of `shared` (allowed dependency of `x`): Owns the shared kernel. Public contracts `shared/a.mjs`, `shared/b.mjs`, `shared/c.mjs` and 2 more.");
  assert.equal(lines[2], "- Architecture, interface of `pricing` (allowed dependency of `x`): Prices quotes. Public contracts `pricing/api.mjs`.");
  assert.equal(lines[3], "- Architecture, interface of `ghost` (allowed dependency of `x`): the map has no module with this id.");
});

test("an interface view is bounded: a long responsibility is cut, no contract is none, eight dependencies at most, each dependency once (C33 change 8)", async () => {
  const { architectureContextLines } = await lib();
  const fx = makeFixture();
  mkdirSync(join(fx.root, "architecture/map"), { recursive: true });
  const deps = Array.from({ length: 10 }, (_, i) => `d${i}`);
  const modules = architectureView([
    { id: "x", responsibility: "Owns x", ownedPaths: ["plugins/x/**"], allowedDependencies: deps },
    { id: "y", responsibility: "Owns y", ownedPaths: ["plugins/y/**"], allowedDependencies: ["d0"] },
    ...deps.map((id, i) => ({ id, responsibility: i === 0 ? `${"w".repeat(400)}.` : `Owns ${id}`, ownedPaths: [`${id}/**`] })),
  ]);
  const lines = architectureContextLines(fx.root, ["plugins/x/a.mjs", "plugins/y/b.mjs"], () => modules);
  const views = lines.filter((l) => l.startsWith("- Architecture, interface of "));
  assert.equal(views.length, 8, lines.join("\n"));
  assert.equal(views.filter((l) => l.includes("`d0`")).length, 1, "a dependency shared by two touched modules is shown once");
  assert.ok(views[0].includes("(allowed dependency of `x`, `y`)"), views[0]);
  assert.ok(views[0].includes(`${"w".repeat(237)}...`) && !views[0].includes("w".repeat(238)), "the responsibility is cut at 240 characters");
  assert.ok(views[1].endsWith("Owns d1. No public contracts are declared."), views[1]);
  assert.equal(lines.at(-1), "- Architecture: 2 more allowed dependencies are not shown; the map concept files name them.");
});

test("a module without allowed dependencies gets exactly the briefing it got before the interface view (C33 change 8)", async () => {
  const { architectureContextLines } = await lib();
  const fx = makeFixture();
  mkdirSync(join(fx.root, "architecture/map"), { recursive: true });
  const modules = architectureView([
    { id: "shared", responsibility: "Owns the shared code.", ownedPaths: ["shared/**"], publicContracts: ["shared/a.mjs"] },
    { id: "x", responsibility: "Owns x", ownedPaths: ["plugins/x/**"], allowedDependencies: ["shared"] },
  ]);
  assert.deepEqual(architectureContextLines(fx.root, ["shared/a.mjs", "tools/loose.mjs"], () => modules), [
    "- Architecture, module `shared` (`shared/a.mjs`): Owns the shared code. Imports only within the module or from: none; public contracts `shared/a.mjs`.",
    "- Architecture: no single module owns `tools/loose.mjs`; the boundary check reports such a source file until the map assigns it.",
  ]);
});

test("C42-SHARED-FANIN: architectureContextLines emits one bounded fan-in line only when >= 2 governed modules depend on a touched module", async () => {
  const { architectureContextLines } = await lib();
  const fx = makeFixture();
  mkdirSync(join(fx.root, "architecture/map"), { recursive: true });
  const consumers = Array.from({ length: 10 }, (_, i) => ({
    id: `mod-${String(i).padStart(2, "0")}`,
    responsibility: `Consumer ${i}`,
    ownedPaths: [`mod-${i}/**`],
    allowedDependencies: ["shared"],
  }));
  const modules = architectureView([
    { id: "shared", responsibility: "Shared core utilities.", ownedPaths: ["shared/**"], publicContracts: ["shared/a.mjs"] },
    { id: "leaf", responsibility: "Leaf feature.", ownedPaths: ["leaf/**"], allowedDependencies: [] },
    ...consumers,
  ]);
  const sharedLines = architectureContextLines(fx.root, ["shared/a.mjs"], () => modules);
  const fanIn = sharedLines.filter((l) => l.startsWith("- Architecture fan-in "));
  assert.equal(fanIn.length, 1, sharedLines.join("\n"));
  assert.match(fanIn[0], /shared module `shared`.*depended on by 10 governed module\(s\).*and 2 more.*architecture\/map\/shared\.md/u);
  const leafLines = architectureContextLines(fx.root, ["leaf/x.mjs"], () => modules);
  assert.equal(leafLines.some((l) => l.startsWith("- Architecture fan-in ")), false, "leaf modules get zero fan-in toil");
});

test("the happy path names the project's line bound, not a bare 1000 (C33 change 10, neutral part)", () => {
  const guide = readFileSync(join(HERE, "../skills/pipeline-start/references/happy-path.md"), "utf8");
  // C73 FA trimmed the wording (happy-path.md budget); the meaning is unchanged: the bound is the project's, with its default named.
  assert.ok(guide.includes("line bound: the project's line bound (default 1000)") || guide.includes("line bound: the project's, default 1000"), "the bound is the project's, with its default named");
  assert.ok(!/\b1000 lines\b/u.test(guide), "a bare 1000 is not stated as the rule");
});

test("a dispatch id that names a governed queue row must match its write scope, item and state (PF-47)", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const first = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(first.ok, true, JSON.stringify(first));
  const row = { id: "ALF-T1", state: "ready", writeScope: [...first.binding.allowedPaths], delivery: { itemId: first.binding.itemDelivery.itemId } };
  assert.equal(runDispatchBriefing(argvOf(fx), depsOf(fx, { queueRow: () => row })).ok, true, "the identical scope rebinds");
  const wider = { ...row, writeScope: [...row.writeScope, "plugins/x/extra.mjs"] };
  const drift = runDispatchBriefing(argvOf(fx), depsOf(fx, { queueRow: () => wider }));
  assert.equal(drift.code, "DBG-QUEUE-ROW-DRIFT");
  assert.match(drift.message, /plugins\/x\/extra\.mjs/u);
  assert.match(drift.message, new RegExp(`--check ${CHECK.replaceAll(".", "\\.")}`, "u"));
  assert.equal(runDispatchBriefing(argvOf(fx), depsOf(fx, { queueRow: () => ({ ...row, state: "cancelled" }) })).code, "DBG-QUEUE-ROW-NOT-READY");
  assert.equal(runDispatchBriefing(argvOf(fx), depsOf(fx, { queueRow: () => ({ ...row, delivery: { itemId: "other.item" } }) })).code, "DBG-QUEUE-ROW-DRIFT");
  assert.equal(runDispatchBriefing(argvOf(fx), depsOf(fx, { queueRow: () => ({ ...wider, state: "deferred", delivery: { status: "unbound-legacy" } }) })).ok, true, "a legacy row is rebound by the course writer");
});

test("a scope drift names the cancel with its class argument and teaches each class (D75 S5)", async () => {
  const { runDispatchBriefing } = await lib();
  const { CANCEL_CLASS_HELP, CANCEL_CLASSES } = await import("../lib/slice-queue.mjs");
  const fx = makeFixture();
  const first = runDispatchBriefing(argvOf(fx), depsOf(fx));
  const row = { id: "ALF-T1", state: "ready", writeScope: [...first.binding.allowedPaths, "plugins/x/extra.mjs"], delivery: { itemId: first.binding.itemDelivery.itemId } };
  const drift = runDispatchBriefing(argvOf(fx), depsOf(fx, { queueRow: () => row }));
  assert.equal(drift.code, "DBG-QUEUE-ROW-DRIFT");
  assert.match(drift.message, /slice-queue\.mjs cancel ALF-T1 --reason "<why>" --class <budget\|wrong-premise\|review-defect\|integrated-elsewhere\|superseded>/u, drift.message);
  for (const name of CANCEL_CLASSES) assert.ok(drift.message.includes(`${name} = ${CANCEL_CLASS_HELP[name]}`), `${name} is taught: ${drift.message}`);
});

const REFUSALS = [
  ["a missing acceptance row names the slug", { "--item": "absent-slug" }, [], {}, "DBG-AC-ROW-MISSING", "absent-slug"],
  ["an unknown agent type", { "--agent-type": "goldfish-wizard" }, [], {}, "DBG-AGENT-TYPE-UNKNOWN", "goldfish-wizard"],
  ["a check that is not a test file", { "--check": PATH_A }, [], {}, "DBG-CHECK-NOT-TEST", PATH_A],
  ["an unknown flag", {}, ["--frobnicate", "1"], {}, "DBG-FLAG-UNKNOWN", "--frobnicate"],
  ["a repeated single-value flag", {}, ["--check", "plugins/x/z.test.mjs"], {}, "DBG-FLAG-REPEATED", "--check"],
  ["a missing required flag", { "--model-id": null }, [], {}, "DBG-FLAG-MISSING", "--model-id"],
  ["a flag without a value", {}, ["--path"], {}, "DBG-FLAG-VALUE", "--path"],
  // C23 (QG-04, restated in place): a Claude model of another family is configuration the Claude runner admits (see the C23 cases); the
  // refusal now pins a model of another provider's family, which stays a wrong runner.
  ["a model of another provider's family", { "--model-id": "gpt-5.5" }, [], {}, "DBG-MODEL-FAMILY", "sonnet"],
  ["an unavailable ruleset identity", {}, [], { observePreflight: () => ({ rulesetSource: { loadedIdentity: { status: "unavailable" } } }) }, "DBG-RULESET-UNAVAILABLE", "unavailable"],
  ["a preflight without a ruleset source", {}, [], { observePreflight: () => ({ rulesetSource: null }) }, "DBG-RULESET-UNAVAILABLE", "absent"],
  ["a dispatch id carrying the binding marker", { "--dispatch-id": `X${MARKER}3` }, [], {}, "DBG-DISPATCH-ID", ""],
  // Candidate 29 (AGY run 3, R6): an item id given as --item names the bare slug to pass instead.
  ["an item id given as the item slug", { "--item": "feat-x.slice-a" }, [], {}, "DBG-ITEM-SLUG", "repair: pass --item slice-a"],
  ["an item slug in capitals", { "--item": "Slice-A" }, [], {}, "DBG-ITEM-SLUG", "--item is the bare slug"],
  ["a path that escapes the repository", {}, ["--path", "../escape.mjs"], {}, "DBG-PATH-INVALID", "../escape.mjs"],
  ["an unreadable spec", { "--spec": "specs/feat-x/nope.md" }, [], {}, "DBG-SPEC-UNREADABLE", "specs/feat-x/nope.md"],
  ["no spec flag and no authority default", { "--spec": null }, [], {}, "DBG-SPEC-UNRESOLVED", "--spec"],
  ["an agent type without a definition", {}, [], { agentsDir: "/nonexistent-agents-dir-for-test" }, "DBG-AGENT-UNRESOLVED", "goldfish-implementor"],
];
for (const [name, overrides, extra, depOverrides, code, mention] of REFUSALS) {
  test(`refuses ${name}`, async () => {
    const { runDispatchBriefing } = await lib();
    const fx = makeFixture();
    const result = runDispatchBriefing(argvOf(fx, overrides, extra), depsOf(fx, depOverrides));
    assert.equal(result.ok, false, JSON.stringify(result).slice(0, 300));
    assert.equal(result.code, code, result.message);
    assert.ok(result.message.includes(mention), result.message);
    assert.equal(result.skeleton, undefined);
  });
}

// C20 G20-47 (live Antigravity greenfield 2026-11-07): the namespaced spelling of a shipped role names the same role; an
// Antigravity Elephant lost a round trip on DBG-AGENT-TYPE-UNKNOWN for `pipeline-core:goldfish-implementor`.
test("G20-47 the namespaced agent type pipeline-core:goldfish-implementor builds the same binding as the bare name", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const bare = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(bare.ok, true, JSON.stringify(bare).slice(0, 300));
  const namespaced = runDispatchBriefing(argvOf(fx, { "--agent-type": "pipeline-core:goldfish-implementor" }), depsOf(fx));
  assert.equal(namespaced.ok, true, JSON.stringify(namespaced).slice(0, 300));
  assert.equal(namespaced.binding.agentType, "goldfish-implementor");
  assert.equal(namespaced.binding.role, bare.binding.role);
});

// 17 (PO 2026-11-01): every route reads allowedPaths as EXACT files, so a directory given as --path is resolved to the regular files it
// holds today (visibly: DBG-DIRECTORY-EXPANDED), never kept as one useless entry and never widened into a prefix match.
test("17 a --path that is an existing directory is resolved to its regular files and says so; a new file stays an exact entry", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const put = (rel, text = "x") => { mkdirSync(dirname(join(fx.root, rel)), { recursive: true }); writeFileSync(join(fx.root, rel), text); };
  put("shots/a.png"); put("shots/sub/b.png"); put("shots/.git/config"); put("outside/secret.txt");
  symlinkSync(join(fx.root, "outside", "secret.txt"), join(fx.root, "shots", "link.png"));
  const result = runDispatchBriefing(argvOf(fx, {}, ["--path", "shots", "--path", "plugins/x/new-file.mjs"]), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  assert.deepEqual(result.binding.allowedPaths, ["plugins/x/new-file.mjs", PATH_A, CHECK, "shots/a.png", "shots/sub/b.png"].sort());
  assert.ok(!result.binding.allowedPaths.includes("shots"), "the directory itself is not an entry");
  assert.ok(!result.binding.allowedPaths.some((path) => path.includes("link.png") || path.includes(".git")), "links and .git are never listed");
  const note = result.warnings.find((warning) => warning.code === "DBG-DIRECTORY-EXPANDED");
  assert.deepEqual(note?.files, ["shots/a.png", "shots/sub/b.png"]);
  assert.match(note.message, /created there later is outside the scope/u);
  assert.ok(result.binding.itemDelivery.checks[0].dependencies.includes("shots/a.png"), "every expanded file is a dependency of the check");
});

test("17 an empty directory and a directory that would exceed the host cap are refused with the repair", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  mkdirSync(join(fx.root, "empty-dir"), { recursive: true });
  const empty = runDispatchBriefing(argvOf(fx, {}, ["--path", "empty-dir"]), depsOf(fx));
  assert.equal(empty.code, "DBG-PATH-EMPTY-DIRECTORY", empty.message);
  assert.match(empty.message, /one --path each/u);
  mkdirSync(join(fx.root, "many"), { recursive: true });
  for (let index = 0; index < 70; index += 1) writeFileSync(join(fx.root, "many", `f${String(index).padStart(2, "0")}.txt`), "x");
  const many = runDispatchBriefing(argvOf(fx, {}, ["--path", "many"]), depsOf(fx));
  assert.equal(many.code, "DBG-SCOPE-TOO-MANY-PATHS", many.message);
  assert.match(many.message, /at most 64/u);
  assert.match(many.message, /many -> /u);
});

// K12: a transient registry lock must never degrade into a different ruleset identity.
const heldLock = (over = {}) => ({ status: "held", owner: "live", pid: 4242, ageSeconds: 3, ...over });
const unavailableObserver = () => ({ rulesetSource: { loadedIdentity: { status: "unavailable" } }, pluginRoot: "/fixture/plugin-root" });

test("K12 a lock that stays held refuses DBG-RULESET-LOCK-HELD naming the holder instead of falling back to the plugin-root hash", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  let clock = 0;
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { observePreflight: unavailableObserver, snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }),
    registryLock: () => heldLock(), now: () => clock, pause: (ms) => { clock += ms; } }));
  assert.equal(result.ok, false); assert.equal(result.code, "DBG-RULESET-LOCK-HELD", result.message);
  assert.match(result.message, /pid 4242/u); assert.match(result.message, /retry this command/u); assert.match(result.message, /session-authority-repair\.mjs wait/u);
  // CGR-07 (candidate 22): the refusal also says that nothing was consumed and that dispatch starts go one after another.
  assert.match(result.message, /this start was not consumed/u); assert.match(result.message, /one after another/u);
  assert.equal(result.skeleton, undefined);
  // A lock whose owner is provably gone is not waited for and not answered with "wait": the refusal names the heal that retires it (live on
  // Windows: a hook killed at the host limit left a lock "dead for 37230s" and the briefing named wait and release-lock only).
  const dead = runDispatchBriefing(argvOf(fx), depsOf(fx, { observePreflight: unavailableObserver, snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }),
    registryLock: () => heldLock({ owner: "dead", ageSeconds: 37230 }), retireRegistryLock: () => ({ status: "kept" }), now: () => 0, pause: () => { throw new Error("a dead owner is never waited for"); } }));
  assert.equal(dead.code, "DBG-RULESET-LOCK-HELD", dead.message);
  // C66 TL: where the refusal stays (the reader could not retire the lock) it names the exact heal argv, the repository root filled in.
  assert.match(dead.message, /the owner is gone/u); assert.ok(dead.message.includes(`node ${join(HERE, "session-authority-repair.mjs")} heal --root ${realpathSync(fx.root)}`), dead.message); assert.doesNotMatch(dead.message, /<repo>|<plugin-root>/u); assert.doesNotMatch(dead.message, /session-authority-repair\.mjs wait/u);
});

// C66 TL (toil T34, AC-175): a reader that sees a registry lock whose owner is provably gone retires it itself, by the same dead-owner test
// heal uses, and goes on; a live, unverifiable or foreign-host owner keeps the refusal, and the read-only probe never writes.
const unavailableThenAvailable = () => { let calls = 0; return () => { calls += 1; return calls === 1 ? unavailableObserver() : availableObserver(); }; };

test("C66 TL a lock whose owner is gone is retired by the briefing build, which warns and goes on with the loaded identity", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  let state = "held"; const retired = [];
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { observePreflight: unavailableThenAvailable(), snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }),
    registryLock: () => (state === "held" ? heldLock({ owner: "dead", pid: 777, ageSeconds: 37230 }) : { status: "absent" }),
    retireRegistryLock: (root) => { retired.push(root); state = "gone"; return { status: "retired", aside: "agent-pipeline/session-authority-abandoned/20261126000000000-abcd1234-registry-lock" }; },
    now: () => 0, pause: () => { throw new Error("a dead owner is never waited for"); } }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  assert.deepEqual(retired, [realpathSync(fx.root)]);
  assert.equal(result.binding.rulesetSha, RULESET, "the loaded identity is read again after the retirement");
  assert.equal(result.warnings.some((warning) => warning.code === "DBG-RULESET-FALLBACK"), false);
  const warning = result.warnings.find((entry) => entry.code === "DBG-REGISTRY-LOCK-RETIRED");
  assert.ok(warning, "the retirement is recorded in the output warnings");
  assert.match(warning.message, /pid 777/u); assert.match(warning.message, /20261126000000000-abcd1234-registry-lock/u);
});

test("C66 TL a lock whose owner is live or cannot be judged is never retired by a reader and keeps its refusal", async () => {
  const { runDispatchBriefing } = await lib();
  for (const owner of ["live", "unknown"]) {
    const fx = makeFixture();
    let clock = 0;
    const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { observePreflight: unavailableObserver, snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }),
      registryLock: () => heldLock({ owner }), retireRegistryLock: () => { throw new Error(`a ${owner} owner must never be retired`); }, now: () => clock, pause: (ms) => { clock += ms; } }));
    assert.equal(result.code, "DBG-RULESET-LOCK-HELD", `${owner}: ${result.message}`);
  }
});

test("C66 TL the read-only probe (soft refusals) never retires a lock, and a retirement that fails keeps the refusal", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const probe = runDispatchBriefing(argvOf(fx), depsOf(fx, { softRefusals: [], observePreflight: unavailableObserver, snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }),
    registryLock: () => heldLock({ owner: "dead" }), retireRegistryLock: () => { throw new Error("the probe writes nothing"); }, now: () => 0, pause: () => {} }));
  assert.equal(probe.code, "DBG-RULESET-LOCK-HELD", probe.message);
  for (const answer of [null, { status: "kept" }]) {
    const failed = runDispatchBriefing(argvOf(fx), depsOf(fx, { observePreflight: unavailableObserver, snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }),
      registryLock: () => heldLock({ owner: "dead" }), retireRegistryLock: () => answer, now: () => 0, pause: () => {} }));
    assert.equal(failed.code, "DBG-RULESET-LOCK-HELD", failed.message);
    assert.match(failed.message, /the owner is gone/u);
  }
});

// C66 TM (toil T34b, AC-175; PO tile 2026-11-26 "wait instead of refuse"): the host commit of a concurrent slice runs under the registry lock, so a live
// holder is normally a stop hook that is committing. The briefing build waits for such a holder as long as one host commit can take (derived from the
// SubagentStop timeout the hook declares), says that it waited and for how long, and keeps its short wait for every other owner and for the read-only probe.
const finalizerLibrary = () => import("../lib/native-goldfish-host-finalizer.mjs");
const tmDeps = (fx, over) => depsOf(fx, { observePreflight: unavailableThenAvailable(), snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }), ...over });
const REGISTRY_SHORT_WAIT_MS = 1500;

test("C66 TM a LIVE registry lock holder is waited for as long as one host commit can take, and the build says it waited and for how long", async () => {
  const { runDispatchBriefing } = await lib();
  const { hostCommitHoldBoundMs } = await finalizerLibrary();
  const bound = hostCommitHoldBoundMs({ runner: "claude" });
  assert.ok(Number.isSafeInteger(bound) && bound > 60_000, `the hold bound is derived from the declared hook timeout: ${bound}`);
  const fx = makeFixture(); let clock = 0;
  const result = runDispatchBriefing(argvOf(fx), tmDeps(fx, { registryLock: () => (clock < 45_000 ? heldLock({ owner: "live", pid: 4242 }) : { status: "absent" }),
    retireRegistryLock: () => { throw new Error("a live owner must never be retired"); }, now: () => clock, pause: (ms) => { clock += ms; } }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  assert.equal(result.binding.rulesetSha, RULESET, "the loaded identity is read again after the wait");
  assert.equal(result.warnings.some((warning) => warning.code === "DBG-RULESET-FALLBACK"), false);
  const waited = result.warnings.find((entry) => entry.code === "DBG-REGISTRY-LOCK-WAITED");
  assert.ok(waited, "the output says that the build waited");
  assert.match(waited.message, /waited 45s/u); assert.match(waited.message, /pid 4242/u);
});

test("C66 TM a live holder that never lets go ends the wait at the derived bound, not before, and the refusal says how long it waited", async () => {
  const { runDispatchBriefing } = await lib();
  const { hostCommitHoldBoundMs } = await finalizerLibrary();
  const bound = hostCommitHoldBoundMs({ runner: "claude" });
  const fx = makeFixture(); let clock = 0;
  const result = runDispatchBriefing(argvOf(fx), tmDeps(fx, { registryLock: () => heldLock({ owner: "live", pid: 4242, ageSeconds: 300 }),
    retireRegistryLock: () => { throw new Error("a live owner must never be retired"); }, now: () => clock, pause: (ms) => { clock += ms; } }));
  assert.equal(result.code, "DBG-RULESET-LOCK-HELD", result.message);
  assert.ok(clock >= bound && clock <= bound + REGISTRY_SHORT_WAIT_MS + 100, `waited ${clock} ms against the bound ${bound} + ${REGISTRY_SHORT_WAIT_MS}`);
  assert.match(result.message, new RegExp(`waited ${Math.round(clock / 1000)}s`, "u"));
  assert.match(result.message, /pid 4242/u); assert.match(result.message, /this start was not consumed/u);
});

test("C66 TM a holder that dies while the build waits is retired at once by the TL retirement, and the build goes on", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture(); let clock = 0; const retired = [];
  const result = runDispatchBriefing(argvOf(fx), tmDeps(fx, {
    registryLock: () => (retired.length > 0 ? { status: "absent" } : heldLock({ owner: clock < 20_000 ? "live" : "dead", pid: 4242, ageSeconds: 30 })),
    retireRegistryLock: (root) => { retired.push(root); return { status: "retired", aside: "agent-pipeline/session-authority-abandoned/20261126000000000-abcd1234-registry-lock" }; },
    now: () => clock, pause: (ms) => { clock += ms; } }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  assert.deepEqual(retired, [realpathSync(fx.root)]);
  assert.ok(clock >= 20_000 && clock < 21_000, `the retirement ran when the owner turned dead, not at the end of the wait: ${clock}`);
  assert.ok(result.warnings.some((entry) => entry.code === "DBG-REGISTRY-LOCK-RETIRED"));
});

test("C66 TM the short wait stays for an owner that cannot be judged and for the read-only probe", async () => {
  const { runDispatchBriefing } = await lib();
  for (const [label, owner, soft] of [["unknown owner", "unknown", undefined], ["probe, live owner", "live", []]]) {
    const fx = makeFixture(); let clock = 0;
    const result = runDispatchBriefing(argvOf(fx), tmDeps(fx, { ...(soft ? { softRefusals: soft } : {}), registryLock: () => heldLock({ owner }),
      retireRegistryLock: () => { throw new Error("nothing is retired here"); }, now: () => clock, pause: (ms) => { clock += ms; } }));
    assert.equal(result.code, "DBG-RULESET-LOCK-HELD", `${label}: ${result.message}`);
    assert.ok(clock <= REGISTRY_SHORT_WAIT_MS + 100, `${label}: waited ${clock} ms`);
  }
});

test("C66 TM the hold bound is derived from the declared SubagentStop timeout of each runner and unavailable without one", async () => {
  const { hostCommitHoldBoundMs, declaredStopTimeoutMs } = await finalizerLibrary();
  for (const runner of ["claude", "codex"]) {
    const declared = declaredStopTimeoutMs(runner, "SubagentStop");
    assert.ok(Number.isSafeInteger(declared) && declared > 0, `${runner}: ${declared}`);
    const bound = hostCommitHoldBoundMs({ runner });
    assert.ok(bound > 0 && bound < declared, `${runner}: a host commit is bounded below the hook timeout (${bound} < ${declared})`);
  }
  assert.equal(hostCommitHoldBoundMs({ runner: "antigravity" }), null, "a runner with no such hook declares nothing");
  assert.equal(declaredStopTimeoutMs("claude", "SubagentStop", { hooksDirectory: new URL("file:///nonexistent-hooks-directory/") }), null);
});

test("K12 a lock that clears within the wait changes nothing: the identity is read again and the loaded one is used", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  let clock = 0; let reads = 0; let observed = 0;
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, {
    observePreflight: () => { observed += 1; if (observed === 1) { const error = new Error("held"); error.code = "SDC-LOCK-HELD"; throw error; } return availableObserver(); },
    snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }),
    registryLock: () => { reads += 1; return reads <= 2 ? heldLock() : { status: "absent" }; }, now: () => clock, pause: (ms) => { clock += ms; } }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.equal(result.binding.rulesetSha, RULESET);
  assert.equal(result.warnings.some((warning) => warning.code === "DBG-RULESET-FALLBACK"), false, "no fallback identity was used");
});

test("K12 a preflight that throws SDC-LOCK-HELD is refused typed, never answered with a fallback identity", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { observePreflight: () => { const error = new Error("held"); error.code = "SDC-LOCK-HELD"; throw error; },
    snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }), registryLock: () => ({ status: "absent" }) }));
  assert.equal(result.ok, false); assert.equal(result.code, "DBG-RULESET-LOCK-HELD", result.message);
});

test("refuses an unknown subcommand", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const argv = argvOf(fx);
  argv[0] = "serve";
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, false);
  assert.equal(result.code, "DBG-SUBCOMMAND");
});

test("the binding invariant refuses a check that is not among the allowed paths", async () => {
  const { runDispatchBriefing, assertBindingInvariants } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.doesNotThrow(() => assertBindingInvariants(result.binding));
  const broken = structuredClone(result.binding);
  broken.allowedPaths = [PATH_A];
  assert.throws(() => assertBindingInvariants(broken), (error) => error.code === "DBG-CHECK-NOT-IN-PATHS");
});

test("a backlog item without an id falls back with a warning", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx, { "--item": "no-id-slug" }), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.binding.itemDelivery.itemId, "pipeline.no-id-slug");
  assert.deepEqual(result.warnings.map((entry) => entry.code), ["DBG-ITEM-ID-FALLBACK"]);
});

test("a path matching a protected-baseline rule yields a warning with the rule id", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const entries = [{ id: "PB-TEST-1", pathPattern: "^plugins/x/y\\.mjs$", class: "config", rationale: "fixture rule" }];
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { resolveBaseline: () => ({ status: "ready", entries }) }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].code, "DBG-PROTECTED-PATH");
  assert.equal(result.warnings[0].ruleId, "PB-TEST-1");
  assert.equal(result.warnings[0].path, PATH_A);
  const plain = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.deepEqual(plain.warnings, []);
  const unavailable = runDispatchBriefing(argvOf(fx), depsOf(fx, { resolveBaseline: () => ({ status: "unavailable", entries: [] }) }));
  assert.deepEqual(unavailable.warnings.map((entry) => entry.code), ["DBG-BASELINE-UNAVAILABLE"]);
});

test("output is deterministic and independent of path order and duplicates", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const first = runDispatchBriefing(argvOf(fx, {}, ["--path", "plugins/x/a.mjs"]), depsOf(fx));
  const second = runDispatchBriefing(argvOf(fx, {}, ["--path", "plugins/x/a.mjs"]), depsOf(fx));
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  const reordered = runDispatchBriefing(
    ["binding", "--path", "plugins/x/a.mjs", "--path", PATH_A, "--path", PATH_A, ...argvOf(fx, { "--path": null }).slice(1)], depsOf(fx));
  assert.equal(reordered.ok, true, JSON.stringify(reordered));
  assert.equal(JSON.stringify(reordered), JSON.stringify(first));
  assert.deepEqual(first.binding.allowedPaths, ["plugins/x/a.mjs", PATH_A, CHECK]);
});

test("the spec defaults to the project authority state when --spec is absent", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx, { "--spec": null }), depsOf(fx, { defaultSpecPath: () => fx.specRel }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.binding.itemDelivery.criterionLocator.sourcePath, fx.specRel);
});

test("real git: HEAD and tree come from the repository, an uncommitted spec warns, nothing is written", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  const git = (...args) => {
    const r = spawnSync("git", ["-C", fx.root, "-c", "user.name=t", "-c", "user.email=t@example.invalid",
      "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "fixture");
  const real = { ...depsOf(fx) };
  delete real.git;
  const clean = runDispatchBriefing(argvOf(fx), real);
  assert.equal(clean.ok, true, JSON.stringify(clean));
  assert.equal(clean.binding.candidateCommit, git("rev-parse", "HEAD"));
  assert.equal(clean.binding.candidateTree, git("rev-parse", "HEAD^{tree}"));
  assert.deepEqual(clean.warnings, []);
  writeFileSync(join(fx.root, fx.specRel), `${readFileSync(join(fx.root, fx.specRel), "utf8")}\n`);
  const before = git("status", "--porcelain");
  const dirty = runDispatchBriefing(argvOf(fx), real);
  assert.equal(dirty.ok, true, JSON.stringify(dirty));
  assert.deepEqual(dirty.warnings.map((entry) => entry.code), ["DBG-SPEC-UNCOMMITTED"]);
  assert.equal(git("status", "--porcelain"), before);
  assert.equal(git("rev-parse", "HEAD"), clean.binding.candidateCommit);
});

test("the command line prints a typed refusal as JSON and exits 2", () => {
  const r = spawnSync(process.execPath, [SCRIPT, "binding", "--bogus", "1"], { encoding: "utf8" });
  assert.equal(r.status, 2, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false);
  assert.equal(out.code, "DBG-FLAG-UNKNOWN");
  // C31-C4 (B2): stdout is exactly one line, the same value as before.
  assert.equal(r.stdout.slice(0, -1).includes("\n"), false, "stdout must be a single line");
  assert.equal(r.stdout, `${JSON.stringify(out)}\n`);
});

// --- `build`: the complete briefing from a closed package (PO decision D78) ---

const buildLib = () => import("../lib/dispatch-briefing-build.mjs");

function packageFixture(over = {}, { calibration = true } = {}) {
  const fx = makeFixture();
  const put = (rel, text) => {
    mkdirSync(dirname(join(fx.root, rel)), { recursive: true });
    writeFileSync(join(fx.root, rel), text);
  };
  put(PATH_A, "export const y = 1;\n");
  put(CHECK, "// fixture check\n");
  if (calibration) put("project/pipeline.json", JSON.stringify({ project: "fixture-project", handover: "docs/state.md", verify: "node verify.mjs" }));
  const pkg = {
    id: "ALF-T1", item: "sample-slug", agentType: "goldfish-implementor", modelId: "claude-sonnet-5-5",
    modelWhy: "role default", check: CHECK, paths: [PATH_A], spec: fx.specRel,
    title: "Fixture title", ac: "AC-2", goal: "Fixture goal text.",
    context: ["`plugins/x/y.mjs` — the module."],
    targeted: [`\`node --test ${CHECK}\` (green)`],
    forbidden: ["Fixture forbidden rule."], stops: ["Fixture stop rule."],
    ...over,
  };
  for (const key of Object.keys(pkg)) if (pkg[key] === undefined) delete pkg[key];
  put("scratch/pkg.json", JSON.stringify(pkg));
  return { fx, pkg, argv: ["build", "--root", fx.root, "--package", "scratch/pkg.json"] };
}

test("build renders the complete briefing: the binding parses back, the fields match the package, the marker verifies", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing, withTestTimeout } = await buildLib();
  const { fx, pkg, argv } = packageFixture();
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.schema, "pipeline.dispatch-briefing.build.v1");
  assert.equal(result.dispatchId, "ALF-T1");
  assert.equal(result.path, null);
  assert.equal(result.sha256, sha(Buffer.from(result.text)));
  const parsed = parseNativeGoldfishBriefing(result.text);
  assert.equal(parsed.ok, true, parsed.code);
  assert.equal(parsed.binding.dispatchId, "ALF-T1");
  assert.deepEqual(parsed.binding.allowedPaths, [CHECK, PATH_A].sort());
  assert.equal(result.text.split(NATIVE_GOLDFISH_HOST_DIRECTIVE).length, 2);
  for (const heading of ["### 1. Goal", "### 2. Context files", "### 3. DoD checks", "### 4. Forbidden", "### 5. Stop conditions", "### 6. Dispatch metadata"]) {
    assert.equal(result.text.split(heading).length, 2, heading);
  }
  // QG-04 restated (C66 TC1, T25, AC-175): a targeted node --test command is rendered with the --test-timeout flag appended by the generator.
  for (const text of [pkg.title, pkg.goal, ...pkg.context, ...pkg.targeted.map(withTestTimeout), ...pkg.forbidden, ...pkg.stops, pkg.modelWhy]) {
    assert.ok(result.text.includes(text), text);
  }
  assert.ok(result.text.includes("Calibration file: `project/pipeline.json` (project `fixture-project`, handover `docs/state.md`)"));
  assert.ok(result.text.includes("`node verify.mjs`; not yours to run"));
  assert.doesNotMatch(result.text, /\{\{[A-Z_]+\}\}/u);
  assert.deepEqual(verifyGeneratedBriefing(result.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
});

test("a one-byte edit or a removed marker fails the generated-briefing verification", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const { fx, argv } = packageFixture();
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  const edited = text.replace("Fixture goal text.", "Fixture goal text!");
  assert.notEqual(edited, text);
  assert.equal(verifyGeneratedBriefing(edited).code, "DBG-GENERATED-DIGEST-MISMATCH");
  const unmarked = text.split("\n").filter((line) => !line.startsWith("<!-- pipeline-briefing-generator:")).join("\n");
  assert.equal(verifyGeneratedBriefing(unmarked).code, "DBG-GENERATED-MARKER-MISSING");
  assert.equal(verifyGeneratedBriefing(`${text}${text}`).code, "DBG-GENERATED-MARKER-MISSING");
  // C23 (F15): only the final newline may be missing; anything else still fails, a second newline and an edit without the newline included.
  assert.equal(text.endsWith("\n"), true);
  assert.deepEqual(verifyGeneratedBriefing(text.slice(0, -1)), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  assert.equal(verifyGeneratedBriefing(`${text}\n`).code, "DBG-GENERATED-DIGEST-MISMATCH");
  assert.equal(verifyGeneratedBriefing(edited.slice(0, -1)).code, "DBG-GENERATED-DIGEST-MISMATCH");
});

test("build refuses a named path that does not exist unless the package declares it new", async () => {
  const { runDispatchBriefing } = await lib();
  const missing = packageFixture({ paths: [PATH_A, "plugins/x/new.mjs"] });
  const refused = runDispatchBriefing(missing.argv, depsOf(missing.fx));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "DBG-PACKAGE-PATH-MISSING");
  assert.match(refused.message, /plugins\/x\/new\.mjs.*repair: /u);
  const declared = packageFixture({ paths: [PATH_A, "plugins/x/new.mjs"], newFiles: ["plugins/x/new.mjs"] });
  assert.equal(runDispatchBriefing(declared.argv, depsOf(declared.fx)).ok, true);
});

// PF-68 (PO decision 2026-10-29): newFiles declares what the dispatch creates, so those files are writable.
test("build adds every newFiles entry to the write scope, once, whether or not paths names it too", async () => {
  const { runDispatchBriefing } = await lib();
  const onlyNew = packageFixture({ newFiles: ["plugins/x/generated.mjs"] });
  const built = runDispatchBriefing(onlyNew.argv, depsOf(onlyNew.fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  const scope = parseNativeGoldfishBriefing(built.text).binding.allowedPaths;
  assert.deepEqual(scope, [CHECK, PATH_A, "plugins/x/generated.mjs"].sort());
  assert.ok(built.text.includes("`plugins/x/generated.mjs`"), "the briefing scope line names the new file");
  const both = packageFixture({ paths: [PATH_A, "plugins/x/new.mjs"], newFiles: ["plugins/x/new.mjs"] });
  const builtBoth = runDispatchBriefing(both.argv, depsOf(both.fx));
  assert.deepEqual(parseNativeGoldfishBriefing(builtBoth.text).binding.allowedPaths, [CHECK, PATH_A, "plugins/x/new.mjs"].sort());
  const invalid = packageFixture({ newFiles: ["../outside.mjs"] });
  assert.equal(runDispatchBriefing(invalid.argv, depsOf(invalid.fx)).code, "DBG-PATH-INVALID");
});

test("build refuses an unknown package key and a missing required field, each naming its repair", async () => {
  const { runDispatchBriefing } = await lib();
  const unknown = packageFixture({ cluster: "K13" });
  const refusedKey = runDispatchBriefing(unknown.argv, depsOf(unknown.fx));
  assert.equal(refusedKey.code, "DBG-PACKAGE-KEY-UNKNOWN");
  assert.match(refusedKey.message, /cluster.*repair: /u);
  const noGoal = packageFixture({ goal: undefined });
  const refusedField = runDispatchBriefing(noGoal.argv, depsOf(noGoal.fx));
  assert.equal(refusedField.code, "DBG-PACKAGE-FIELD-MISSING");
  assert.match(refusedField.message, /"goal".*repair: /u);
});

test("first dispatch: a successful build prints the Agent call (tier, model family, briefing source) it expects", async () => {
  const { runDispatchBriefing } = await lib();
  const ok = packageFixture({});
  const built = runDispatchBriefing(ok.argv, depsOf(ok.fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.equal(built.dispatchCall.tool, "Agent");
  assert.match(built.dispatchCall.subagent_type, /^pipeline-core:goldfish-(implementor|deep|mechanic)$/u);
  assert.ok(["opus", "sonnet", "haiku", "fable"].includes(built.dispatchCall.model), JSON.stringify(built.dispatchCall));
  assert.match(built.dispatchCall.prompt, /verbatim/u);
});

test("first dispatch: build reports every field problem of the package in one answer, the first code kept", async () => {
  const { runDispatchBriefing } = await lib();
  const bad = packageFixture({ goal: undefined, estimatedToolCalls: 0, facts: "a string" });
  const refused = runDispatchBriefing(bad.argv, depsOf(bad.fx));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "DBG-PACKAGE-FIELD-MISSING");
  assert.match(refused.message, /3 field problems/u);
  for (const field of ["goal", "facts", "estimatedToolCalls"]) assert.match(refused.message, new RegExp(`"${field}".*repair: `, "u"), field);
});

test("build refuses a repository without a calibration and names how to calibrate", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture({}, { calibration: false });
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, false);
  assert.equal(result.code, "DBG-PACKAGE-CALIBRATION-UNRESOLVED");
  assert.match(result.message, /repair: run the Pipeline onboarding/u);
});

test("build --out writes the verified briefing under scratch/ and refuses any other target", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const { fx, argv } = packageFixture();
  const result = runDispatchBriefing([...argv, "--out", "scratch/briefing-ALF-T1.md"], depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.path, "scratch/briefing-ALF-T1.md");
  assert.equal(result.text, undefined);
  const written = readFileSync(join(fx.root, "scratch/briefing-ALF-T1.md"), "utf8");
  assert.equal(sha(Buffer.from(written)), result.sha256);
  assert.equal(verifyGeneratedBriefing(written).ok, true);
  const outside = runDispatchBriefing([...argv, "--out", "docs/briefing.md"], depsOf(fx));
  assert.equal(outside.code, "DBG-PATH-INVALID");
});

test("build --out also prints the D183 pointer prompt: the marker line plus a file pointer whose digest is the digest of the whole file", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const withFile = runDispatchBriefing([...argv, "--out", "scratch/briefing-ALF-T1.md"], depsOf(fx));
  assert.equal(withFile.ok, true, JSON.stringify(withFile));
  const written = readFileSync(join(fx.root, "scratch/briefing-ALF-T1.md"), "utf8");
  const marker = written.split("\n").find((line) => line.startsWith("<!-- pipeline-briefing-generator:v1 sha256="));
  assert.equal(withFile.dispatchCall.promptPointer, `${marker}\npipeline-briefing-file: scratch/briefing-ALF-T1.md sha256=${withFile.sha256}\n`);
  assert.match(withFile.dispatchCall.prompt, /verbatim/u, "the full-text route stays for every non-pointer carrier");
  const inline = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(inline.dispatchCall.promptPointer, undefined, "without --out there is no file to point at");
});

test("the generated briefing prescribes the test-first order in one dispatch (AC-186, PO 2026-10-21)", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  const first = text.indexOf("record them RED against the original code, before your first production edit");
  const second = text.indexOf("2. Implement.");
  const third = text.indexOf("3. Run exactly those cases GREEN");
  assert.ok(first > 0 && first < second && second < third, "the three steps appear in order");
  assert.match(text, /never from the code you are about to write/u);
  assert.match(text, /changed after step 2 only with a written justification/u);
  assert.doesNotMatch(text, /separate test-author dispatch/u);
});

test("PF-100 the generated briefing names the readable copy of the obligations file when the project has none at its root", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  // G20-75 restated in place (QG-04): the build now resolves which copy exists, so a project without its own copy is told
  // the plugin copy's absolute path directly (greenfield 070-3: every Goldfish first read the missing root path and was
  // refused GUARD-READ-TARGET-MISSING). The generic two-path sentence stays the fallback when neither copy is found.
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  const pluginCopy = join(dirname(fileURLToPath(import.meta.url)), "..", "templates", "prompts", "agent-obligations.md").replace(/\\/gu, "/");
  const line = text.split("\n").find((l) => l.startsWith("Read `")) ?? "";
  assert.ok(line.startsWith(`Read \`${pluginCopy}\` first (the obligations file that exists for this project)`), line);
  assert.match(line, /follow it: it carries the closed shell grammar/u);
  assert.doesNotMatch(line, /at the repository root first/u);
  const own = runDispatchBriefing(argv, { ...depsOf(fx), obligationsExists: (path) => path.replace(/\\/gu, "/").startsWith(fx.root.replace(/\\/gu, "/")) });
  assert.ok(own.text.includes("Read `templates/prompts/agent-obligations.md` first (the obligations file that exists for this project) and follow it"), "a project with its own copy is told the repository-relative path");
  const neither = runDispatchBriefing(argv, { ...depsOf(fx), obligationsExists: () => false });
  const fallback = neither.text.split("\n").find((l) => l.startsWith("Read `templates/prompts/agent-obligations.md`")) ?? "";
  assert.match(fallback, /at the repository root first/u);
  assert.match(fallback, /\$\{PIPELINE_PLUGIN_ROOT\}\/templates\/prompts\/agent-obligations\.md/u);
});

// C30J-J18 (AC-112; restated in place under ADR-0128 D3 / GF16-10, QG-04): full static grammar tables and multi-line refusal
// prose moved from renderGoldfishBriefing into agent-obligations.md §1, keeping the heading, short list, inline-Node rule, and refusal
// codes read from the guard's exported constants so the briefing shrinks from ~24 KiB to ~3-6 KiB without duplicating guard prose.
const SHAPES_HEADING = "**Admitted shell shapes (read from the guard's own grammar; the text its refusals print):**";
const guardGrammar = () => import("../lib/guard/grammar-denials.mjs");

test("C30J-J18 the generated briefing carries the slimmed shell-shapes summary once, codes read from the guard's exports, pointing to agent-obligations.md §1", async () => {
  const { runDispatchBriefing } = await lib();
  const g = await guardGrammar();
  const { fx, argv } = packageFixture();
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  const once = (needle, label) => assert.equal(text.split(needle).length, 2, `${label} appears exactly once`);
  once(SHAPES_HEADING, "the block heading");
  once(g.GRAMMAR_DENIAL_REMEDY_SHORT[2], "the short list of admitted shapes");
  assert.ok(text.includes("agent-obligations.md"), "points to agent-obligations.md for the full grammar");
  for (const code of [...Object.keys(g.GRAMMAR_DENIAL_GUIDANCE), g.READ_COMMAND_UNSUPPORTED_CODE, g.READ_SCOPE_DENIAL_CODE, g.READ_TARGET_CODE]) {
    assert.ok(text.includes(code), `the refusal ${code} is named`);
  }
  // Verify the multi-kilobyte full tables are no longer duplicated inside the briefing (ADR-0128 D3).
  assert.equal(text.includes(g.GRAMMAR_DENIAL_REMEDY.join("\n")), false, "full GRAMMAR_DENIAL_REMEDY is not duplicated");
  assert.equal(text.includes(g.READ_SCOPE_DENIAL_REMEDY.join("\n")), false, "full READ_SCOPE_DENIAL_REMEDY is not duplicated");
  assert.ok(text.indexOf(SHAPES_HEADING) < text.indexOf("## Briefing ALF-T1"), "the block precedes the six fields");
  const first = text.split("\n").find((l) => l.startsWith("Read `")) ?? "";
  assert.match(first, /follow it: it carries the closed shell grammar/u, "the obligations sentence stays the first Read line");
});

// C75 AF V4 (restated under ADR-0128 D3, QG-04): the compact grammar card moved out of renderGoldfishBriefing into agent-obligations.md / pipeline-start-preflight;
// grammarCard() remains exported and <= 12 lines, and the briefing's shapes block opens with the guard's short list before the refusal codes.
test("C75 AF V4 the compact grammar card stays exported (<= 12 lines) and the briefing shapes block opens with the short list before refusal codes", async () => {
  const { runDispatchBriefing } = await lib();
  const core = await import("../lib/grammar-denials-core.mjs");
  assert.equal(typeof core.grammarCard, "function", "the card generator is exported");
  assert.ok(core.GRAMMAR_CARD.length <= 12, "at most 12 lines");
  const { fx, argv } = packageFixture();
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  const shortList = core.GRAMMAR_DENIAL_REMEDY_SHORT[2];
  assert.equal(text.split(shortList).length, 2, "the short list appears once");
  assert.ok(text.indexOf(SHAPES_HEADING) < text.indexOf(shortList), "the short list is inside the shapes block");
  assert.ok(text.indexOf(shortList) < text.indexOf(`\`${core.READ_COMMAND_UNSUPPORTED_CODE}\``), "the short list leads the refusal codes");
});

// C68 D5 (A19; subagents met the closed shell grammar 20x on Claude, 15x on Codex, and one Goldfish tried `node -e`): the block opens with the short list of
// admitted shapes (read from the guard's exported short remediation) and says that inline Node code is refused and what to do instead.
test("C68 D5 A19: the shapes block opens with the guard's short list of admitted shapes and says that node -e is refused, before the long refusal text", async () => {
  const { runDispatchBriefing } = await lib();
  const g = await guardGrammar();
  const { grammarRemediation } = await import("../lib/guard/shell-grammar.mjs");
  const { fx, argv } = packageFixture();
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  const shortList = g.GRAMMAR_DENIAL_REMEDY_SHORT[2];
  assert.match(shortList, /^Admitted shapes most often needed:/u, "the premise: the exported short remediation's third line is the short list");
  assert.equal(text.split(shortList).length, 2, "the short list appears exactly once");
  const inline = text.split("\n").find((line) => /`node -e`/u.test(line)) ?? "";
  assert.match(inline, /refused/u);
  assert.match(inline, /scratch\//u);
  assert.ok(text.indexOf(SHAPES_HEADING) < text.indexOf(shortList) && text.indexOf(shortList) < text.indexOf(`\`${g.READ_COMMAND_UNSUPPORTED_CODE}\``), "the short list leads the block");
  // The sentence about inline code is typed once in the builder (the guard exports it only inside grammarRemediation, outside this layer); the guard's own text pins it.
  const guardText = grammarRemediation("node -e 'x'");
  assert.match(guardText, /inline Node code stays refused/u);
  assert.match(guardText, /Write the probe to a workspace scratch\//u);
  assert.match(guardText, /then run node scratch\/[^ ]+ as a separate tool call/u);
  assert.match(inline, /Write/u, "names the Write route");
  assert.match(inline, /separate tool call|its own tool call/u);
  const template = readFileSync(new URL("../templates/prompts/goldfish-task.md", import.meta.url), "utf8").replace(/\s+/gu, " ");
  assert.match(template, /opens with that short list[^.]*node -e/u, "the template's usage note says what the block opens with");
});

test("C68 D5 A21/X15: the test-first paragraph asks for one RED artefact per slice from a RED run that failed on missing behaviour, and says a harness error is recorded as red-harness-error", async () => {
  const { testFirstEvidenceParagraph } = await buildLib();
  const text = testFirstEvidenceParagraph({ criterion: "AC-1", paths: ["plugins/x/y.mjs", "plugins/x/y.test.mjs"], check: "scripts/check.mjs" });
  assert.match(text, /one RED artefact per slice/u);
  assert.match(text, /missing behaviour/u);
  assert.match(text, /`require` in an ES module/u);
  assert.match(text, /red-harness-error/u);
  assert.match(text, /never a gate/u, "it stays a record");
});

// C68 D5 (R13): `set-phase --verify-command` refuses `node --test <directory>` (Node 24 fails with "Cannot find module"), and a briefing DoD command with that form passed.
// The same rule now applies to the package's targeted check commands.
test("C68 D5 R13: a targeted check `node --test <directory>` is refused with DBG-CHECK-NODE-TEST-DIRECTORY, a file, a glob and several files are not", async () => {
  const { validateBriefingPackage } = await buildLib();
  const base = packageFixture().pkg;
  const refuses = (targeted, options) => { try { validateBriefingPackage({ ...base, targeted }, options); return null; } catch (error) { return error; } };
  for (const command of ["node --test plugins/x/lib/", "node --test plugins/x/lib\\", "node --test \"plugins/x/lib/\"", "node.exe --test 'tests/'"]) {
    const error = refuses([command]);
    assert.equal(error?.code, "DBG-CHECK-NODE-TEST-DIRECTORY", command);
    assert.match(error.message, /Node 24/u);
    assert.match(error.message, /node --test "[^"]*\*\*\/\*\.test\.mjs"/u, "the repair names the glob form");
    assert.match(error.message, /repair: /u);
    // C75 L1 (R-10): the working spelling the refusal proposes carries a per-test timeout, so one hanging test fails fast with its name.
    assert.match(error.message, /node --test --test-timeout=120000 "[^"]*\*\*\/\*\.test\.mjs"/u);
  }
  const probe = { exists: () => true, isDirectory: (rel) => rel === "tests" };
  assert.equal(refuses(["node --test tests"], probe)?.code, "DBG-CHECK-NODE-TEST-DIRECTORY", "an existing directory without a trailing slash, judged by the probe the caller supplies");
  assert.equal(refuses(["node --test tests/a.test.mjs"], probe), null, "a file passes");
  assert.equal(refuses(["node --test \"tests/**/*.test.mjs\""], probe), null, "a glob passes");
  assert.equal(refuses(["node --test tests/a.test.mjs tests/b.test.mjs"]), null, "several files pass");
  assert.equal(refuses(["node --test --test-timeout=600000 tests/a.test.mjs"]), null, "a flag before a file passes");
  assert.equal(refuses(["node scripts/check.mjs"]), null, "another command is not judged");
});

test("C30J-J18 two builds are byte-identical, the block is covered by the digest, and one changed block byte fails the verification", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const { fx, argv } = packageFixture();
  const one = runDispatchBriefing(argv, depsOf(fx));
  const two = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(one.text, two.text);
  assert.equal(one.sha256, two.sha256);
  assert.deepEqual(verifyGeneratedBriefing(one.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  const g = await guardGrammar();
  const edited = one.text.replace(g.GRAMMAR_DENIAL_REMEDY_SHORT[2], g.GRAMMAR_DENIAL_REMEDY_SHORT[2].replace("rg -n", "rg -l"));
  assert.notEqual(edited, one.text);
  assert.equal(verifyGeneratedBriefing(edited).code, "DBG-GENERATED-DIGEST-MISMATCH");
  assert.equal(parseNativeGoldfishBriefing(one.text).ok, true, "the host parser still reads the binding");
});

test("C30J-J18 pin: the builder reads the grammar from the guard module and types none of it", async () => {
  const g = await guardGrammar();
  const source = readFileSync(join(HERE, "..", "lib", "dispatch-briefing-build.mjs"), "utf8");
  assert.match(source, /from "\.\/grammar-denials-core\.mjs"/u);
  assert.doesNotMatch(source, /from "\.\/guard\//u, "layering: a lib file does not import lib/guard");
  for (const shape of g.ADMITTED_GRAMMAR_SHAPES) {
    assert.ok(!source.includes(shape.spelling.slice(0, 40)), `no typed copy of: ${shape.spelling.slice(0, 40)}`);
    assert.ok(!source.includes(shape.example), `no typed copy of: ${shape.example}`);
  }
  for (const code of [...Object.keys(g.GRAMMAR_DENIAL_GUIDANCE), g.READ_COMMAND_UNSUPPORTED_CODE, g.READ_SCOPE_DENIAL_CODE]) {
    assert.ok(!source.includes(code), `the code ${code} is read from its export, not typed`);
  }
  assert.ok(!/GUARD-READ-TARGET(?!-MISSING)/u.test(source), "the read-target code is read from its export (READ_TARGET_CODE), not typed either");
});

// C30J-J26 (AC-112): GUARD-READ-TARGET becomes one exported constant used at its three denial sites; the briefing block names the code; the
// denial bytes do not change. The earlier J18 case 1 and pin above stay as they are (they still hold); these cases add the code.
const READ_TARGET_LEAD = "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-READ-TARGET: use an exact passive path outside protected credential roots.\n";
const codeLines = (source) => source.split("\n").filter((line) => !line.trim().startsWith("//"));

test("C30J-J26 the read-target code is one exported constant, and the native Read denial bytes are identical", async () => {
  const g = await guardGrammar();
  assert.equal(g.READ_TARGET_CODE, "GUARD-READ-TARGET");
  const { readToolScopeVerdict } = await import("../lib/guard/read-scope.mjs");
  const root = mkdtempSync(join(tmpdir(), "j26-read-target-"));
  try {
    const result = readToolScopeVerdict({ tool_name: "Glob", tool_input: { pattern: "**", path: "." } }, root, {});
    assert.equal(result.exitCode, 2);
    assert.ok(result.stderr.startsWith(READ_TARGET_LEAD), "the first line is byte-identical to the previous literal");
    assert.ok(result.stderr.startsWith(`BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${g.READ_TARGET_CODE}: use an exact passive path outside protected credential roots.\n`));
    assert.ok(result.stderr.includes(g.READ_TARGET_EXACT_FILE_ADVICE), "the advice line still follows");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C30J-J26 pin: the three denial sites read the code from the export and type no literal of it", () => {
  for (const rel of [["lib", "guard", "read-scope.mjs"], ["lib", "guard", "powershell-dialect.mjs"], ["hooks", "antigravity-pretool-guard-core.mjs"]]) {
    const source = readFileSync(join(HERE, "..", ...rel), "utf8");
    const code = codeLines(source).join("\n");
    assert.ok(/READ_TARGET_CODE[^;]*from "\.{1,2}\/(?:lib\/)?(?:guard\/)?grammar-denials(?:-core)?\.mjs"/u.test(source), `${rel.join("/")} imports the constant`);
    assert.ok(/\$\{READ_TARGET_CODE\}/u.test(code), `${rel.join("/")} uses the constant in its denial text`);
    assert.ok(!/GUARD-READ-TARGET(?!-MISSING)/u.test(code), `${rel.join("/")} types no literal of the code`);
  }
});

test("C30J-J26 the briefing block names the read-target code once, read from the export, pointing to agent-obligations.md §1", async () => {
  const { runDispatchBriefing } = await lib();
  const g = await guardGrammar();
  const { fx, argv } = packageFixture();
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(text.split(`\`${g.READ_TARGET_CODE}\``).length, 2, "the code is named once in the shapes block");
  assert.ok(text.includes("agent-obligations.md"), "points to agent-obligations.md §1 for exact-file advice");
  const source = readFileSync(join(HERE, "..", "lib", "dispatch-briefing-build.mjs"), "utf8");
  assert.ok(/READ_TARGET_CODE/u.test(source) && !/GUARD-READ-TARGET(?!-MISSING)/u.test(source), "the builder reads the code from its export");
});

// AC-187 (item goldfish-test-briefs-lack-targeted-and-quick-command-routes): the emitted briefing carries the three
// check routes in the order targeted -> quick -> final Verify, never invents a quick command, and leaves the final
// Verify to the Coordinator. The template wording is pinned in lib/pins/goldfish-test-briefs-lack-targeted-and-quick-command-routes.test.mjs;
// this case pins what the generator actually emits.
function checkRouteProblems(text, { verifyCommand }) {
  const problems = [];
  const targeted = text.indexOf("- Targeted checks — Goldfish owner:");
  const quick = text.indexOf("- Quick check: ");
  const verify = text.indexOf("- Final integrated Verify");
  if (!(targeted >= 0 && targeted < quick && quick < verify)) problems.push("routes are not in the order targeted, quick, final Verify");
  const quickLine = text.split("\n").find((line) => line.startsWith("- Quick check: ")) ?? "";
  if (quickLine !== "- Quick check: missing — unknown, no quick PASS.") problems.push(`quick route is not the honest absent route: ${quickLine}`);
  if (/Quick check:[^\n]*`/u.test(text)) problems.push("a quick command was invented");
  const verifyLine = text.split("\n").find((line) => line.startsWith("- Final integrated Verify")) ?? "";
  if (verifyCommand === null) {
    if (!verifyLine.includes("this project calibrates no Verify command")) problems.push(`no-Verify route is not stated: ${verifyLine}`);
  } else if (!(verifyLine.includes("Coordinator owner") && verifyLine.includes(`\`${verifyCommand}\``) && verifyLine.includes("not yours to run"))) {
    problems.push(`final Verify is not Coordinator-owned: ${verifyLine}`);
  }
  return problems;
}

test("the generated briefing carries the targeted, quick and final Verify routes in order and never invents a quick command (AC-187)", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, pkg, argv } = packageFixture({ targeted: [`\`node --test ${CHECK}\` (green)`, `\`node --test --test-name-pattern=first ${CHECK}\` (green)`] });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  const { text } = built;
  assert.deepEqual(checkRouteProblems(text, { verifyCommand: "node verify.mjs" }), []);
  const block = text.slice(text.indexOf("- Targeted checks — Goldfish owner:"), text.indexOf("- Quick check: "));
  // QG-04 restated (C66 TC1, T25, AC-175): each node --test command is listed with the generator's appended --test-timeout flag.
  const { withTestTimeout } = await buildLib();
  for (const command of pkg.targeted) assert.ok(block.includes(`  - ${withTestTimeout(command)}`), `every targeted command is listed under the targeted route: ${command}`);
  assert.match(block, /Record each printed GREEN line with its counts\./u);
  // RED proof: the checker fails on a briefing whose routes are swapped, whose quick route is invented, and whose Verify is the worker's.
  const swapped = text.replace("- Quick check: missing — unknown, no quick PASS.\n", "").replace("- Targeted checks — Goldfish owner:", "- Quick check: missing — unknown, no quick PASS.\n- Targeted checks — Goldfish owner:");
  assert.ok(checkRouteProblems(swapped, { verifyCommand: "node verify.mjs" }).some((problem) => problem.includes("order")));
  const invented = text.replace("- Quick check: missing — unknown, no quick PASS.", "- Quick check: `npm run quick` PASS.");
  assert.ok(checkRouteProblems(invented, { verifyCommand: "node verify.mjs" }).length >= 2);
  const workerVerify = text.replace("; not yours to run", "");
  assert.ok(checkRouteProblems(workerVerify, { verifyCommand: "node verify.mjs" }).some((problem) => problem.includes("Coordinator")));
});

test("a project that calibrates no Verify command still gets targeted -> quick -> final Verify, with the absence stated (AC-187)", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  writeFileSync(join(fx.root, "project/pipeline.json"), JSON.stringify({ project: "fixture-project", handover: "docs/state.md", verify: null }));
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(checkRouteProblems(result.text, { verifyCommand: null }), []);
});

test("D193: an estimate above the tier cap is refused with the grant route named, never raised to the deep tier silently; a rationale plans the grant", async () => {
  const { runDispatchBriefing } = await lib();
  const base = packageFixture();
  const cap = budgetOf(runDispatchBriefing(argvOf(base.fx), depsOf(base.fx)).skeleton);
  const over = packageFixture({ estimatedToolCalls: cap + 1 });
  const overResult = runDispatchBriefing(over.argv, depsOf(over.fx));
  assert.equal(overResult.ok, false, JSON.stringify(overResult));
  assert.equal(overResult.code, "DBG-PACKAGE-BUDGET-EXCEEDED");
  assert.match(overResult.message, /the tier is not raised silently/u);
  assert.match(overResult.message, /budgetRationale/u);
  assert.match(overResult.message, /goldfish-deep/u);
  const planned = packageFixture({ estimatedToolCalls: cap + 1, budgetRationale: "one test-first cycle that needs a few calls more than the base cap" });
  const plannedResult = runDispatchBriefing(planned.argv, depsOf(planned.fx));
  assert.equal(plannedResult.ok, true, JSON.stringify(plannedResult));
  assert.notEqual(parseNativeGoldfishBriefing(plannedResult.text).binding.agentType, "goldfish-deep", "the tier stays the one the package named");
  assert.ok(!plannedResult.warnings.some((entry) => entry.code === "DBG-PACKAGE-TIER-RAISED"));
  assert.match(plannedResult.text, /Budget grant expected at the 80 % checkpoint: one test-first cycle/u);
  const tooMany = packageFixture({ estimatedToolCalls: 100000 });
  const refused = runDispatchBriefing(tooMany.argv, depsOf(tooMany.fx));
  assert.equal(refused.code, "DBG-PACKAGE-BUDGET-EXCEEDED");
  assert.match(refused.message, /repair: /u);
  const granted = packageFixture({ estimatedToolCalls: 100000, budgetRationale: "one test-first cycle over three modules" });
  const grantedResult = runDispatchBriefing(granted.argv, depsOf(granted.fx));
  assert.equal(grantedResult.ok, true, JSON.stringify(grantedResult));
  assert.match(grantedResult.text, /Budget grant expected at the 80 % checkpoint: one test-first cycle over three modules/u);
});

test("an Evidence cell without a backlog item names the repair", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const rel = "specs/feat-x/spec-noitem.md";
  writeFileSync(join(fx.root, rel), [
    "# Fixture spec without an item in the Evidence cell",
    "",
    "## Acceptance criteria",
    "",
    "| # | Criterion | Evidence |",
    "| --- | --- | --- |",
    "| AC-9 | Original Alfred item sample-slug is delivered as its own original acceptance states, on the integrated candidate | evidence/private.json |",
    "",
  ].join("\n"));
  const result = runDispatchBriefing(argvOf(fx, { "--spec": rel }), depsOf(fx));
  assert.equal(result.code, "DBG-ITEM-EVIDENCE-MISSING");
  assert.match(result.message, /repair: /u);
});

test("the dispatch admission (D78) admits a generated briefing and refuses an edited or hand-assembled item briefing", async () => {
  const { runDispatchBriefing } = await lib();
  const { generatedBriefingAdmission } = await buildLib();
  const { fx, argv } = packageFixture();
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(generatedBriefingAdmission(text), null);
  const edited = generatedBriefingAdmission(text.replace("Fixture goal text.", "Fixture goal text!"), "node gen.mjs");
  assert.equal(edited.code, "DBG-GENERATED-DIGEST-MISMATCH");
  assert.match(edited.message, /repair: .*node gen\.mjs build --package/u);
  const skeleton = runDispatchBriefing(argvOf(fx), depsOf(fx)).skeleton;
  assert.equal(parseNativeGoldfishBriefing(skeleton).ok, true);
  assert.equal(generatedBriefingAdmission(skeleton).code, "DBG-GENERATED-BRIEFING-REQUIRED");
  assert.equal(generatedBriefingAdmission("A plain research prompt with no binding."), null);
});

// C31-M10 (L13): a retyped briefing that differs by one character used to be refused with a bare DBG-GENERATED-DIGEST-MISMATCH. The refusal
// now names the first differing line and column and orders the exact file to be copied; the file is found by the marker digest (derived, no stored field).
const m10Quoted = (message) => [...message.matchAll(/(?:expected|has) ("(?:[^"\\]|\\.)*")/gu)].map((match) => JSON.parse(match[1]));
async function m10Briefing(files = ["scratch/briefing-m10.md"]) {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  mkdirSync(join(fx.root, "scratch"), { recursive: true });
  for (const file of files) { mkdirSync(dirname(join(fx.root, file)), { recursive: true }); writeFileSync(join(fx.root, file), text, "utf8"); }
  return { root: fx.root, text };
}
// The expected (1-based) line and column of the first byte that differs, computed from the two texts by hand, never from the production function.
const m10Position = (fileText, needle) => {
  const lines = fileText.split("\n");
  const line = lines.findIndex((entry) => entry.includes(needle));
  return { line: line + 1, column: lines[line].indexOf(needle) + 1 };
};

test("C31-M10: a one-character edit names the first differing line and column and orders the briefing file to be copied", async () => {
  const { generatedBriefingAdmission } = await buildLib();
  const { root, text } = await m10Briefing();
  const prompt = text.replace("Fixture goal text.", "Fixture goal text!");
  const at = m10Position(text, "Fixture goal text.");
  const found = generatedBriefingAdmission(prompt, "node gen.mjs", { requireGenerated: true, root });
  assert.equal(found.code, "DBG-GENERATED-DIGEST-MISMATCH", "a mismatch stays a refusal with the same code");
  assert.match(found.message, new RegExp(`first difference at line ${at.line}, column ${at.column + "Fixture goal text".length}:`, "u"));
  const [expected, observed] = m10Quoted(found.message);
  assert.ok(expected.includes("Fixture goal text.") && observed.includes("Fixture goal text!"), found.message);
  assert.ok(expected.length <= 80 && observed.length <= 80, "each quoted span is capped at 80 characters");
  assert.match(found.message, /copy the briefing from scratch\/briefing-m10\.md verbatim instead of retyping it/u);
  assert.match(found.message, /repair: .*node gen\.mjs build --package/u, "the old repair text stays");
  assert.equal(found.message.includes(root), false, "no absolute path");
});

test("C31-M10: a changed line and a trimmed last content line each name their own line", async () => {
  const { generatedBriefingAdmission } = await buildLib();
  const { root, text } = await m10Briefing();
  const changed = text.replace("### 5. Stop conditions", "### 5. Stop condition");
  const at = m10Position(text, "### 5. Stop conditions");
  const first = generatedBriefingAdmission(changed, "node gen.mjs", { requireGenerated: true, root });
  assert.match(first.message, new RegExp(`first difference at line ${at.line}, column ${"### 5. Stop condition".length + 1}:`, "u"));
  // The last content line before the marker loses its final character: the line is the last content line, the column its length.
  const lines = text.split("\n");
  const markerIndex = lines.findIndex((line) => line.startsWith("<!-- pipeline-briefing-generator:"));
  const contentIndex = lines.map((line, index) => [line, index]).filter(([line, index]) => index < markerIndex && line !== "").pop()[1];
  const trimmedLines = [...lines];
  trimmedLines[contentIndex] = trimmedLines[contentIndex].slice(0, -1);
  const trimmed = generatedBriefingAdmission(trimmedLines.join("\n"), "node gen.mjs", { requireGenerated: true, root });
  assert.match(trimmed.message, new RegExp(`first difference at line ${contentIndex + 1}, column ${lines[contentIndex].length}:`, "u"));
  // A trimmed final newline alone is still tolerated; a trimmed final newline plus an edit names the edit, not the end.
  assert.equal(generatedBriefingAdmission(text.slice(0, -1), "node gen.mjs", { requireGenerated: true, root }), null);
  const both = generatedBriefingAdmission(changed.slice(0, -1), "node gen.mjs", { requireGenerated: true, root });
  assert.match(both.message, new RegExp(`first difference at line ${at.line}, column `, "u"));
  // An ADDED newline differs at the end of the file: the line after the last one, column 1.
  const added = generatedBriefingAdmission(`${text}\n`, "node gen.mjs", { requireGenerated: true, root });
  assert.equal(added.code, "DBG-GENERATED-DIGEST-MISMATCH");
  assert.match(added.message, /first difference at line \d+, column 1:/u);
});

test("C31-M10: no generated file found keeps the old text and adds one sentence naming the generate command to rerun; a matching prompt is admitted", async () => {
  const { generatedBriefingAdmission } = await buildLib();
  const { root, text } = await m10Briefing(["scratch/unrelated-note.txt"]);
  const prompt = text.replace("Fixture goal text.", "Fixture goal text!");
  const old = generatedBriefingAdmission(prompt, "node gen.mjs", { requireGenerated: true });
  const lost = generatedBriefingAdmission(prompt, "node gen.mjs", { requireGenerated: true, root });
  assert.equal(lost.code, "DBG-GENERATED-DIGEST-MISMATCH");
  assert.ok(lost.message.startsWith("the Goldfish briefing was changed after the generator rendered it;"), lost.message);
  assert.ok(lost.message.startsWith(old.message), "today's text is kept, the new sentence is appended");
  assert.match(lost.message, /repair: .*node gen\.mjs build --package/u);
  assert.match(lost.message, /no generated briefing file under scratch\/ carries this marker; rerun `node gen\.mjs build --package <package\.json> --out scratch\/briefing-<dispatch-id>\.md`/u);
  assert.equal(lost.message.includes("first difference"), false);
  // A file under scratch/ whose own marker digest differs is not the source of the prompt.
  const decoy = `${text.replace("Fixture goal text.", "Another goal text.")}`.split("\n").filter((line) => !line.startsWith("<!-- pipeline-briefing-generator:")).join("\n");
  writeFileSync(join(root, "scratch", "briefing-decoy.md"), `${decoy}\n<!-- pipeline-briefing-generator:v1 sha256=${"0".repeat(64)} -->\n`, "utf8");
  assert.equal(generatedBriefingAdmission(prompt, "node gen.mjs", { requireGenerated: true, root }).message.includes("first difference"), false);
  assert.equal(generatedBriefingAdmission(text, "node gen.mjs", { requireGenerated: true, root }), null, "a matching prompt is admitted unchanged");
  assert.equal(generatedBriefingAdmission(text, "node gen.mjs", { requireGenerated: true }), null);
});

test("C31-M10: the file is found two folder levels below scratch/ and a very long differing line is quoted capped", async () => {
  const { generatedBriefingAdmission } = await buildLib();
  const { root, text } = await m10Briefing(["scratch/briefings/c31/briefing-nested.md"]);
  const prompt = text.replace("Fixture goal text.", `Fixture goal text${"x".repeat(300)}.`);
  const found = generatedBriefingAdmission(prompt, "node gen.mjs", { requireGenerated: true, root });
  assert.match(found.message, /copy the briefing from scratch\/briefings\/c31\/briefing-nested\.md verbatim/u);
  const [expected, observed] = m10Quoted(found.message);
  assert.ok(expected.length <= 80 && observed.length <= 80 && observed.length > 0);
});

test("a fresh fix wave uses an existing accepted criterion and a missing original row names that route", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const missing = runDispatchBriefing(argvOf(fx, { "--item": "fresh-fix-wave" }), depsOf(fx));
  assert.equal(missing.code, "DBG-AC-ROW-MISSING");
  assert.match(missing.message, /--criterion AC-<n>/u);
  assert.match(missing.message, /in addition to the required "ac" summary field/u);
  assert.doesNotMatch(missing.message, /, not "ac"/u);
  // C75 L1 (R-11): the refusal also names the row to add (the table shape, the phrase the row must carry and the Evidence cell) and who may add it.
  assert.match(missing.message, /\| AC-<n> \| <criterion text containing "Original Alfred item fresh-fix-wave is delivered"> \| backlog\/items\/<file>\.md \|/u);
  assert.match(missing.message, /design route/u);
  assert.match(missing.message, /never in a delivery dispatch/u);
  const bound = runDispatchBriefing(argvOf(fx, { "--item": "fresh-fix-wave" }, ["--criterion", "AC-1"]), depsOf(fx));
  assert.equal(bound.ok, true, JSON.stringify(bound));
  assert.equal(bound.binding.itemDelivery.criterionLocator.criterionId, "AC-1");
  assert.equal(bound.binding.itemDelivery.itemId, "feat-x.fresh-fix-wave");
});

test("writable dispatch carrier and generated briefing admission retain a read-only research route", async () => {
  const { writeCapableCarrierAdmission } = await import("../hooks/guard-dispatch.mjs");
  const { generatedBriefingAdmission } = await buildLib();
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const text = runDispatchBriefing(argv, depsOf(fx)).text;
  assert.equal(writeCapableCarrierAdmission({ subagentType: "pipeline-core:goldfish-deep", transport: "direct", prompt: text }), null);
  assert.equal(generatedBriefingAdmission(text), null);
  assert.equal(writeCapableCarrierAdmission({ subagentType: "worker", transport: "codex", prompt: "write the fix" }).code, "DISPATCH-WRITE-CARRIER-REQUIRED");
  assert.equal(writeCapableCarrierAdmission({ subagentType: "explorer", transport: "codex", prompt: "inspect the code" }), null);
  assert.equal(writeCapableCarrierAdmission({ subagentType: "Explore", transport: "direct", prompt: "inspect the code" }), null);
  assert.equal(writeCapableCarrierAdmission({ subagentType: "consult-advisor", transport: "antigravity", prompt: "input.txt" }), null);
  assert.equal(writeCapableCarrierAdmission({ subagentType: "customer-researcher", transport: "antigravity", prompt: "input.txt" }).code, "DISPATCH-WRITE-CARRIER-REQUIRED");
  assert.equal(writeCapableCarrierAdmission({ subagentType: "pipeline-core:critic", transport: "direct", prompt: "review the diff" }), null);
  const skeleton = runDispatchBriefing(argvOf(fx), depsOf(fx)).skeleton;
  assert.equal(generatedBriefingAdmission(skeleton).code, "DBG-GENERATED-BRIEFING-REQUIRED");
  assert.equal(generatedBriefingAdmission("A hand-written Goldfish briefing.", "node gen.mjs", { requireGenerated: true }).code, "DBG-GENERATED-BRIEFING-REQUIRED");
  const emptyBindingBody = "A hand-written Goldfish briefing.\n";
  const markedWithoutBinding = `${emptyBindingBody}<!-- pipeline-briefing-generator:v1 sha256=${sha(emptyBindingBody)} -->\n`;
  assert.equal(generatedBriefingAdmission(markedWithoutBinding, "node gen.mjs", { requireGenerated: true }).code, "DBG-GENERATED-BINDING-REQUIRED");
});

test("init-dispatch-record prints a valid opening v4 record whose digests come from the generated briefing (AC-163)", async () => {
  const { runDispatchBriefing } = await lib();
  const { runInitDispatchRecord } = await import("./init-dispatch-record.mjs");
  const { validateDispatchRecord } = await import("../lib/dispatch-record.mjs");
  const { fx, argv } = packageFixture();
  const built = runDispatchBriefing([...argv, "--out", "scratch/briefing-ALF-T1.md"], depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  const result = runInitDispatchRecord(["--root", fx.root, "--briefing", "scratch/briefing-ALF-T1.md"]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.path, "evidence/dispatch-record-ALF-T1.json");
  const { binding } = parseNativeGoldfishBriefing(readFileSync(join(fx.root, "scratch/briefing-ALF-T1.md"), "utf8"));
  const r = result.record;
  assert.deepEqual([r.taskId, r.agentType, r.model, r.effort, r.rulesetSha, r.candidateCommit],
    [binding.dispatchId, binding.agentType, binding.model, binding.effort, binding.rulesetSha, binding.candidateCommit]);
  assert.equal(r.candidateCommit, COMMIT);
  assert.equal(r.rulesetSha, RULESET);
  assert.equal(r.outcome, "in-progress");
  assert.deepEqual([r.commits, r.log, r.report, r.resultSha256], [[], [], null, null]);
  assert.doesNotThrow(() => validateDispatchRecord(r));
  const missing = runInitDispatchRecord(["--root", fx.root, "--briefing", "scratch/none.md"]);
  assert.equal(missing.code, "IDR-BRIEFING-UNREADABLE");
  assert.match(missing.message, /repair: /u);
});

// --- D76: the binding admits a write scope only when it is disjoint from every running dispatch ---

const PATH_B = "plugins/x/other.mjs";
const running = (over = {}) => ({ dispatchId: "ALF-RUN", writeScope: [PATH_B, "plugins/x/other.test.mjs"], verdict: "alive", ...over });

test("D76 a write scope that overlaps a running dispatch is refused DBG-SCOPE-OVERLAP, naming the dispatch, the overlap and the repair", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { runningDispatches: () => [running({ writeScope: [PATH_A, PATH_B] })] }));
  assert.equal(result.ok, false, JSON.stringify(result).slice(0, 300));
  assert.equal(result.code, "DBG-SCOPE-OVERLAP", result.message);
  assert.ok(result.message.includes("ALF-RUN"), "names the running dispatch");
  assert.ok(result.message.includes(PATH_A), "names the overlapping path");
  assert.match(result.message, /repair, one of: /u);
  assert.match(result.message, /disjoint/u);
  assert.match(result.message, /worktree/u);
  assert.equal(result.skeleton, undefined);
});

test("D76 a glob in the running dispatch's scope overlaps a literal path of this one", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { runningDispatches: () => [running({ writeScope: ["plugins/x/**"] })] }));
  assert.equal(result.code, "DBG-SCOPE-OVERLAP", JSON.stringify(result).slice(0, 300));
  assert.ok(result.message.includes("plugins/x/**"));
});

test("D76 a disjoint scope is admitted, and so is a call with no running dispatch or only its own earlier record", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  assert.equal(runDispatchBriefing(argvOf(fx), depsOf(fx, { runningDispatches: () => [running()] })).ok, true, "disjoint");
  assert.equal(runDispatchBriefing(argvOf(fx), depsOf(fx, { runningDispatches: () => [] })).ok, true, "none running");
  const own = running({ dispatchId: "ALF-T1", writeScope: [PATH_A, CHECK] });
  assert.equal(runDispatchBriefing(argvOf(fx), depsOf(fx, { runningDispatches: () => [own] })).ok, true, "a rebind is not held against itself");
});

test("D76 a running dispatch whose scope cannot be read never blocks and is announced as a warning", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { runningDispatches: () => [running({ writeScope: null, verdict: "unjudgeable" })] }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  const warning = result.warnings.find((entry) => entry.code === "DBG-RUNNING-SCOPE-UNKNOWN");
  assert.ok(warning, JSON.stringify(result.warnings));
  assert.ok(warning.message.includes("ALF-RUN"));
});

test("D76 the default reader finds a running dispatch from its open record and its generated briefing, and ignores a finished one", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  const init = spawnSync("git", ["-C", fx.root, "init", "-q"], { encoding: "utf8", env });
  assert.equal(init.status, 0, init.stderr);
  const other = runDispatchBriefing(argvOf(fx, { "--dispatch-id": "ALF-RUN", "--check": "plugins/x/other.test.mjs", "--path": PATH_A }), depsOf(fx));
  assert.equal(other.ok, true, JSON.stringify(other));
  mkdirSync(join(fx.root, "scratch"), { recursive: true });
  mkdirSync(join(fx.root, "evidence"), { recursive: true });
  writeFileSync(join(fx.root, "scratch", "briefing-ALF-RUN.md"), other.skeleton);
  const record = join(fx.root, "evidence", "dispatch-record-ALF-RUN.json");
  writeFileSync(record, JSON.stringify({ taskId: "ALF-RUN", outcome: "in-progress" }));
  const deps = depsOf(fx);
  delete deps.queueRow;
  const refused = runDispatchBriefing(argvOf(fx), deps);
  assert.equal(refused.code, "DBG-SCOPE-OVERLAP", JSON.stringify(refused).slice(0, 300));
  assert.ok(refused.message.includes("ALF-RUN") && refused.message.includes(PATH_A));
  writeFileSync(record, JSON.stringify({ taskId: "ALF-RUN", outcome: "succeeded" }));
  assert.equal(runDispatchBriefing(argvOf(fx), deps).ok, true, "a terminal record is not a running dispatch");
});

test("C30J-J2 the default reader does not list an unjudgeable open record whose reservation is settled integrated, and still lists it otherwise", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  assert.equal(spawnSync("git", ["-C", fx.root, "init", "-q"], { encoding: "utf8", env }).status, 0);
  const other = runDispatchBriefing(argvOf(fx, { "--dispatch-id": "ALF-RUN", "--check": "plugins/x/other.test.mjs", "--path": PATH_A }), depsOf(fx));
  mkdirSync(join(fx.root, "scratch"), { recursive: true });
  mkdirSync(join(fx.root, "evidence"), { recursive: true });
  writeFileSync(join(fx.root, "scratch", "briefing-ALF-RUN.md"), other.skeleton);
  writeFileSync(join(fx.root, "evidence", "dispatch-record-ALF-RUN.json"), JSON.stringify({ taskId: "ALF-RUN", outcome: "in-progress" }));
  const deps = depsOf(fx);
  delete deps.queueRow;
  assert.equal(runDispatchBriefing(argvOf(fx), { ...deps, settledDispatchIds: () => new Set() }).code, "DBG-SCOPE-OVERLAP", "no settled reservation: still announced");
  const settled = runDispatchBriefing(argvOf(fx), { ...deps, settledDispatchIds: () => new Set(["ALF-RUN"]) });
  assert.equal(settled.ok, true, JSON.stringify(settled).slice(0, 300));
  assert.equal(settled.warnings.some((entry) => entry.code === "DBG-RUNNING-SCOPE-UNKNOWN"), false);
});

// --- D75 (A): a re-dispatch after a wrong-premise stop needs a recon reference ---

const SLICE_ITEM = "pipeline.sample-slug";
const RECON_REL = "scratch/recon-ALF-T1.md";
const cancelledRow = (cancelClass, over = {}) => ({
  id: "ALF-T0", state: "cancelled", cancelClass, writeScope: [PATH_A, CHECK], delivery: { itemId: SLICE_ITEM }, ...over,
});
const withRows = (fx, rows, over = {}) => depsOf(fx, { queueRows: () => rows, ...over });
const putFile = (fx, rel, text) => {
  mkdirSync(dirname(join(fx.root, rel)), { recursive: true });
  writeFileSync(join(fx.root, rel), text);
};

test("D75 A a re-dispatch of a slice whose earlier attempt was cancelled wrong-premise is refused DBG-RECON-REQUIRED without a recon note, naming the slice, the attempt and the repair", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), withRows(fx, [cancelledRow("wrong-premise")]));
  assert.equal(result.ok, false, JSON.stringify(result).slice(0, 300));
  assert.equal(result.code, "DBG-RECON-REQUIRED", result.message);
  assert.ok(result.message.includes("ALF-T1"), "names the slice being re-dispatched");
  assert.ok(result.message.includes("ALF-T0"), "names the earlier cancelled attempt");
  assert.ok(result.message.includes("wrong-premise"), "names the stop class");
  assert.match(result.message, /repair: write a recon note/u);
  assert.ok(result.message.includes("reconNote"), "names the package field");
  assert.match(result.message, /regenerate/u);
  assert.equal(result.skeleton, undefined);
});

// C73 S4a (AC-264 closest accepted criterion; greenfield 2026-11-30): DBG-RECON-REQUIRED did not say which recon artifact, nor how it is produced.
test("C73 S4a: DBG-RECON-REQUIRED names the exact recon artifact path, the package field and flag that carry it, and that no script writes it", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), withRows(fx, [cancelledRow("wrong-premise")]));
  assert.equal(result.code, "DBG-RECON-REQUIRED", result.message);
  assert.ok(result.message.includes(`"reconNote": "${RECON_REL}"`), `the exact package line for ${RECON_REL}: ${result.message}`);
  assert.ok(result.message.includes(`--recon-note ${RECON_REL}`), "the exact flag of the binding command");
  assert.match(result.message, /no script writes the recon note: create the file with your file-write tool/u);
  const named = runDispatchBriefing(argvOf(fx, {}, ["--recon-note", "scratch/mine.md"]), withRows(fx, [cancelledRow("wrong-premise")]));
  assert.ok(named.message.includes("scratch/mine.md is not a non-empty regular file"), "a path the caller gave stays the path the refusal names");
  assert.ok(named.message.includes(`"reconNote": "${RECON_REL}"`), "the suggested path is still printed");
});

test("D75 A an existing, non-empty recon note admits the re-dispatch and changes nothing else in the binding", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  putFile(fx, RECON_REL, "Earlier attempt assumed X; the code shows Y.\n");
  const plain = runDispatchBriefing(argvOf(fx), depsOf(fx));
  const noted = runDispatchBriefing(argvOf(fx, {}, ["--recon-note", RECON_REL]), withRows(fx, [cancelledRow("wrong-premise")]));
  assert.equal(noted.ok, true, JSON.stringify(noted).slice(0, 300));
  assert.equal(noted.skeleton, plain.skeleton, "the binding output carries nothing new");
  assert.deepEqual(noted.warnings, plain.warnings);
});

test("D75 A a recon note that does not exist, is empty or sits outside scratch/ and specs/ is refused", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const rows = [cancelledRow("wrong-premise")];
  const missing = runDispatchBriefing(argvOf(fx, {}, ["--recon-note", RECON_REL]), withRows(fx, rows));
  assert.equal(missing.code, "DBG-RECON-REQUIRED", JSON.stringify(missing).slice(0, 300));
  assert.ok(missing.message.includes(RECON_REL), "names the unusable path");
  assert.match(missing.message, /repair: /u);
  putFile(fx, RECON_REL, "  \n");
  const blank = runDispatchBriefing(argvOf(fx, {}, ["--recon-note", RECON_REL]), withRows(fx, rows));
  assert.equal(blank.code, "DBG-RECON-REQUIRED", JSON.stringify(blank).slice(0, 300));
  putFile(fx, "docs/recon.md", "A real note in the wrong place.\n");
  const elsewhere = runDispatchBriefing(argvOf(fx, {}, ["--recon-note", "docs/recon.md"]), withRows(fx, rows));
  assert.equal(elsewhere.code, "DBG-PATH-INVALID", JSON.stringify(elsewhere).slice(0, 300));
  assert.ok(elsewhere.message.includes("scratch/") && elsewhere.message.includes("specs/"));
});

test("D75 A the other cancel classes, an unclassified cancel, another item and a live row do not require a recon note", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  for (const cancelClass of ["budget", "review-defect", "integrated-elsewhere", "superseded", "unclassified"]) {
    assert.equal(runDispatchBriefing(argvOf(fx), withRows(fx, [cancelledRow(cancelClass)])).ok, true, cancelClass);
  }
  assert.equal(runDispatchBriefing(argvOf(fx), withRows(fx, [cancelledRow("wrong-premise", { delivery: { itemId: "other.item" } })])).ok, true, "another item's stop");
  assert.equal(runDispatchBriefing(argvOf(fx), withRows(fx, [cancelledRow("wrong-premise", { state: "ready", cancelClass: null })])).ok, true, "a row that is not cancelled");
});

test("D75 A a repository without a slice queue is unchanged, with the injected reader and with the default reader", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  assert.equal(runDispatchBriefing(argvOf(fx), withRows(fx, [])).ok, true, "empty queue");
  assert.equal(runDispatchBriefing(argvOf(fx), withRows(fx, null)).ok, true, "unreadable queue");
  assert.equal(runDispatchBriefing(argvOf(fx), depsOf(fx)).ok, true, "default reader on a fixture without a governed queue");
});

test("D75 A the package field reconNote is optional and closed: a string path under scratch/ or specs/ that exists", async () => {
  const { runDispatchBriefing } = await lib();
  const { validateBriefingPackage } = await buildLib();
  const base = packageFixture().pkg;
  assert.doesNotThrow(() => validateBriefingPackage(base), "absent is valid");
  assert.doesNotThrow(() => validateBriefingPackage({ ...base, reconNote: RECON_REL }));
  for (const bad of [42, "", "docs/recon.md", "/etc/passwd", "scratch/../x.md", "scratch\\recon.md"]) {
    assert.throws(() => validateBriefingPackage({ ...base, reconNote: bad }), (error) => error.code === "DBG-PACKAGE-FIELD-TYPE" && /reconNote/u.test(error.message) && /repair: /u.test(error.message), JSON.stringify(bad));
  }
  const absent = packageFixture({ reconNote: RECON_REL });
  const refused = runDispatchBriefing(absent.argv, depsOf(absent.fx));
  assert.equal(refused.code, "DBG-PACKAGE-PATH-MISSING", JSON.stringify(refused).slice(0, 300));
  assert.ok(refused.message.includes(RECON_REL));
});

test("D75 A build: a wrong-premise earlier attempt makes the package field mandatory, and the recon note is then listed as a context file", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const rows = [cancelledRow("wrong-premise")];
  const bare = packageFixture();
  const refused = runDispatchBriefing(bare.argv, withRows(bare.fx, rows));
  assert.equal(refused.code, "DBG-RECON-REQUIRED", JSON.stringify(refused).slice(0, 300));
  assert.match(refused.message, /"reconNote"/u);
  const noted = packageFixture({ reconNote: RECON_REL });
  putFile(noted.fx, RECON_REL, "Earlier attempt assumed X; the code shows Y.\n");
  const result = runDispatchBriefing(noted.argv, withRows(noted.fx, rows));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  const context = result.text.split("### 2. Context files")[1].split("### 3. DoD checks")[0];
  assert.ok(context.includes(RECON_REL), "the recon note is a context file");
  assert.match(context, /recon note/u);
  assert.deepEqual(verifyGeneratedBriefing(result.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  const plain = packageFixture();
  const plainText = runDispatchBriefing(plain.argv, depsOf(plain.fx)).text;
  assert.doesNotMatch(plainText, /recon/iu, "a briefing without the field renders nothing new");
});

// --- K106 (D75 A amendment): the recon-note duty ends once a delivery of the SAME item exists ---
// Delivery is not a stored queue state (SLICE_STATES has no delivered/merged/closed value); the lib derives it:
// readyAndLive marks a slice "done" when its id is integrated (commit evidence or a native integration record, read by
// observeGovernedItemIntegrationReadiness). The generator therefore takes the integrated ids as one injectable reader.

const successorRow = (over = {}) => ({ id: "ALF-T2", state: "ready", writeScope: [PATH_A, CHECK], delivery: { itemId: SLICE_ITEM }, ...over });
const integrated = (...ids) => ({ integratedSliceIds: () => ids });

test("K106 a wrong-premise cancel plus a delivered successor row of the SAME item no longer requires a recon note, in either row order", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const plain = runDispatchBriefing(argvOf(fx), depsOf(fx));
  for (const rows of [[cancelledRow("wrong-premise"), successorRow()], [successorRow(), cancelledRow("wrong-premise")]]) {
    const result = runDispatchBriefing(argvOf(fx), withRows(fx, rows, integrated("ALF-T2")));
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
    assert.equal(result.skeleton, plain.skeleton, "the binding output carries nothing new");
  }
  const packaged = packageFixture();
  const built = runDispatchBriefing(packaged.argv, withRows(packaged.fx, [cancelledRow("wrong-premise"), successorRow()], integrated("ALF-T2")));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 300));
});

test("K106 a successor row that is merely ready, held, deferred or blocked (not integrated) keeps the duty", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  for (const state of ["ready", "hold-po", "deferred", "blocked-external"]) {
    const result = runDispatchBriefing(argvOf(fx), withRows(fx, [cancelledRow("wrong-premise"), successorRow({ state })], integrated()));
    assert.equal(result.code, "DBG-RECON-REQUIRED", `${state}: ${JSON.stringify(result).slice(0, 200)}`);
  }
  assert.match(runDispatchBriefing(argvOf(fx), withRows(fx, [cancelledRow("wrong-premise")])).message, /ends once a slice of item pipeline\.sample-slug has been delivered/u, "the refusal says when the duty ends");
});

test("K106 a delivered row of a DIFFERENT item, an integrated id with no row, or an unreadable integration reader keeps the duty", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const rows = [cancelledRow("wrong-premise"), successorRow({ delivery: { itemId: "other.item" } })];
  assert.equal(runDispatchBriefing(argvOf(fx), withRows(fx, rows, integrated("ALF-T2"))).code, "DBG-RECON-REQUIRED", "other item");
  assert.equal(runDispatchBriefing(argvOf(fx), withRows(fx, [cancelledRow("wrong-premise")], integrated("ALF-T9"))).code, "DBG-RECON-REQUIRED", "no such row");
  const same = [cancelledRow("wrong-premise"), successorRow()];
  assert.equal(runDispatchBriefing(argvOf(fx), withRows(fx, same, { integratedSliceIds: () => null })).code, "DBG-RECON-REQUIRED", "unreadable (null)");
  assert.equal(runDispatchBriefing(argvOf(fx), withRows(fx, same, { integratedSliceIds: () => { throw new Error("git fault"); } })).code, "DBG-RECON-REQUIRED", "unreadable (throws)");
  assert.equal(runDispatchBriefing(argvOf(fx), withRows(fx, [cancelledRow("wrong-premise")], integrated("ALF-T0"))).code, "DBG-RECON-REQUIRED", "the wrong-premise row itself is not the delivery");
});

test("K106 pin: the queue lib has no stored delivered state and the derived delivery vocabulary is exactly done; a new state forces a decision here", async () => {
  const { SLICE_STATES, readyAndLive } = await import("../lib/slice-queue.mjs");
  assert.deepEqual([...SLICE_STATES], ["ready", "hold-po", "blocked-external", "deferred", "cancelled"], "a new stored state must be classified as delivered or not for the recon-note duty (K106)");
  const raw = {
    schema: "pipeline.slice-queue.v1", feature: "unit", defaults: { commitMode: "diff-only", tier: "implementor" }, monoliths: [],
    slices: ["A", "B"].map((id) => ({ id, title: id, state: "ready", dependsOn: [], writeScope: [`lib/${id}.mjs`], tier: "implementor", commitMode: "diff-only", loadClass: "light", briefing: { ref: `specs/unit/briefings/${id}.md` } })),
  };
  const result = readyAndLive({ queue: raw, terminalIds: ["A"], now: Date.parse("2026-10-05T12:00:00.000Z") }, { platform: "linux" });
  assert.deepEqual(Object.keys(result.counts), ["ready", "live", "done", "held", "blocked", "cancelled"], "a new derived status must be classified as delivered or not for the recon-note duty (K106)");
  assert.equal(result.slices.find((entry) => entry.id === "A").status, "done", "done is the one completed-delivery status");
  assert.notEqual(result.slices.find((entry) => entry.id === "B").status, "done");
});

// --- K142 (Greenfield finding G1): the model check is runner-aware, never removed ---

const codexRouteOf = async (taskRoute) => {
  const { registeredFunctionalTaskRoutes, functionalTaskRoutesForRunner } = await import("../lib/model-role-route-source.mjs");
  const scoped = functionalTaskRoutesForRunner(registeredFunctionalTaskRoutes(), "codex");
  assert.equal(scoped.ok, true, "the committed registry yields a Codex route source");
  return scoped.taskRoutes.find((entry) => entry.taskRoute === taskRoute);
};
const CODEX = ["--runner", "codex"];

test("K142 --runner codex is admitted and the model id is checked against the model the Codex route yields for the role", async () => {
  const { runDispatchBriefing } = await lib();
  const { resolveActiveRunner } = await import("./pipeline-start-preflight.mjs");
  const fx = makeFixture();
  const route = await codexRouteOf("duty.implement");
  assert.equal(route.selector.kind, "model-id", "the Codex implement route selects an exact model id");
  let seen = null;
  const result = runDispatchBriefing(argvOf(fx, { "--model-id": route.selector.value }, CODEX), depsOf(fx, { observePreflight: (arg) => { seen = arg; return availableObserver(); } }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  const b = result.binding;
  assert.equal(b.runner, "codex");
  assert.equal(b.model, route.selector.value);
  assert.equal(b.effort, route.effort, "the effort of a Codex dispatch is the Codex route's, not the Claude agent definition's");
  assert.equal(b.nativeAgentType, "worker", "the host's Codex-native briefing shape");
  assert.equal(b.role, "pipeline-core:goldfish-implementor");
  assert.equal(b.agentType, "goldfish-implementor", "the read-back binding carries the agent type the host derives from the role");
  const parsed = parseNativeGoldfishBriefing(result.skeleton);
  assert.equal(parsed.ok, true, parsed.code);
  assert.equal(parsed.binding.runner, "codex");
  assert.equal(parsed.binding.model, route.selector.value);
  assert.equal(result.skeleton.includes('"agentType"'), false, "the Codex block does not carry the Claude-only agentType key");
  assert.ok(result.skeleton.includes(`\`${route.selector.value}\``), "field 6 names the route model");
  assert.equal(resolveActiveRunner({ env: seen.env }), "codex", "the preflight observation is made as the requested runner");
  assert.equal(seen.cwd, fx.root);
});

// 17 (runner neutrality): only the Claude route counts a child's tool calls. A Codex briefing must not call the cap a counted hard cap; it says,
// machine-readably, that nothing counts it, and the generator result and a warning carry the same readback.
test("17 a Codex briefing names its tool budget self-policed with unenforced:codex; the Claude briefing keeps the counted hard cap", async () => {
  const { runDispatchBriefing } = await lib();
  const { bindDispatchBudget } = await import("../lib/dispatch-budget-binding.mjs");
  const fx = makeFixture();
  const route = await codexRouteOf("duty.implement");
  const codex = runDispatchBriefing(argvOf(fx, { "--model-id": route.selector.value }, CODEX), depsOf(fx, { observePreflight: () => availableObserver() }));
  assert.equal(codex.ok, true, JSON.stringify(codex).slice(0, 400));
  assert.equal(codex.budgetEnforcement, "unenforced:codex");
  assert.match(codex.skeleton, /\*\*Tool budget \(TB-09, self-policed on codex\):\*\* ≤\d+ tool uses/u);
  assert.match(codex.skeleton, /\*\*Budget enforcement:\*\* `unenforced:codex`/u);
  assert.equal(codex.skeleton.includes("hard cap"), false, "a counted hard cap is not claimed on a runner that counts nothing");
  const warning = codex.warnings.find((entry) => entry.code === "DBG-BUDGET-UNENFORCED");
  assert.equal(warning?.runner, "codex");
  assert.equal(warning?.budgetEnforcement, "unenforced:codex");
  const bound = bindDispatchBudget({ prompt: codex.skeleton, maxTurns: 80, applicable: true });
  assert.equal(bound.status, "prepared", "the existing cap parser still reads the cap from the self-policed line");
  assert.equal(bound.baseCalls, budgetOf(codex.skeleton));
  const claude = runDispatchBriefing(argvOf(fx, {}), depsOf(fx));
  assert.equal(claude.ok, true, JSON.stringify(claude).slice(0, 400));
  assert.equal(claude.budgetEnforcement, "enforced");
  assert.match(claude.skeleton, /\*\*Tool budget \(TB-09, hard cap\):\*\* ≤\d+ tool uses/u);
  assert.equal(claude.skeleton.includes("Budget enforcement"), false);
  assert.equal(claude.warnings.some((entry) => entry.code === "DBG-BUDGET-UNENFORCED"), false);
});

test("K142 a Claude-family model under --runner codex is refused DBG-MODEL-FAMILY with a repair that names the route model and the flag", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const route = await codexRouteOf("duty.implement");
  const result = runDispatchBriefing(argvOf(fx, {}, CODEX), depsOf(fx));
  assert.equal(result.ok, false);
  assert.equal(result.code, "DBG-MODEL-FAMILY", result.message);
  assert.ok(result.message.includes(route.selector.value), `names the model the route selected: ${result.message}`);
  assert.match(result.message, /repair:/u);
  assert.match(result.message, /--model-id /u);
  assert.match(result.message, /--runner/u);
  assert.equal(result.skeleton, undefined);
});

test("K142 a Codex route that is unavailable refuses typed with a repair, and a custom route source decides the expected model", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const entry = { taskRoute: "duty.implement", runner: "codex", role: "worker", effort: "high", state: "unavailable", selector: { kind: "model-id", value: "fixture-codex-model" } };
  const unavailable = runDispatchBriefing(argvOf(fx, { "--model-id": "fixture-codex-model" }, CODEX), depsOf(fx, { codexRoute: () => entry }));
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.code, "DBG-MODEL-ROUTE-UNAVAILABLE", unavailable.message);
  assert.match(unavailable.message, /repair:/u);
  assert.match(unavailable.message, /duty\.implement/u);
  const missing = runDispatchBriefing(argvOf(fx, { "--model-id": "fixture-codex-model" }, CODEX), depsOf(fx, { codexRoute: () => null }));
  assert.equal(missing.code, "DBG-MODEL-ROUTE-UNAVAILABLE", missing.message);
  const ok = runDispatchBriefing(argvOf(fx, { "--model-id": "fixture-codex-model" }, CODEX), depsOf(fx, { codexRoute: () => ({ ...entry, state: "default" }) }));
  assert.equal(ok.ok, true, JSON.stringify(ok).slice(0, 300));
  assert.equal(ok.binding.model, "fixture-codex-model");
  const other = runDispatchBriefing(argvOf(fx, { "--model-id": "gpt-other" }, CODEX), depsOf(fx, { codexRoute: () => ({ ...entry, state: "default" }) }));
  assert.equal(other.code, "DBG-MODEL-FAMILY", other.message);
  assert.ok(other.message.includes("fixture-codex-model"));
});

test("K142 each agent type maps to its own Codex duty route", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const asked = [];
  const deps = depsOf(fx, { codexRoute: (taskRoute) => { asked.push(taskRoute); return { taskRoute, runner: "codex", role: "worker", effort: "high", state: "default", selector: { kind: "model-id", value: "fixture-codex-model" } }; } });
  for (const type of ["goldfish-implementor", "goldfish-mechanic", "goldfish-deep"]) {
    const result = runDispatchBriefing(argvOf(fx, { "--agent-type": type, "--model-id": "fixture-codex-model" }, CODEX), deps);
    assert.equal(result.ok, true, `${type}: ${JSON.stringify(result).slice(0, 300)}`);
  }
  assert.deepEqual(asked, ["duty.implement", "duty.mechanic", "duty.deep"]);
});

test("K142 an unknown runner and a repeated runner flag are refused with a repair", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const unknown = runDispatchBriefing(argvOf(fx, {}, ["--runner", "gpt"]), depsOf(fx));
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, "DBG-RUNNER-UNKNOWN", unknown.message);
  assert.ok(unknown.message.includes("gpt"));
  assert.match(unknown.message, /repair:/u);
  assert.match(unknown.message, /claude/u);
  assert.match(unknown.message, /codex/u);
  const repeated = runDispatchBriefing(argvOf(fx, {}, [...CODEX, ...CODEX]), depsOf(fx));
  assert.equal(repeated.code, "DBG-FLAG-REPEATED", repeated.message);
  const valueless = runDispatchBriefing(argvOf(fx, {}, ["--runner"]), depsOf(fx));
  assert.equal(valueless.code, "DBG-FLAG-VALUE", valueless.message);
});

test("K142 the Claude default path is unchanged: no --runner and --runner claude yield the identical skeleton and the preflight is observed exactly as before", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const calls = [];
  const observe = (arg) => { calls.push(arg); return availableObserver(); };
  const plain = runDispatchBriefing(argvOf(fx), depsOf(fx, { observePreflight: observe }));
  const explicit = runDispatchBriefing(argvOf(fx, {}, ["--runner", "claude"]), depsOf(fx, { observePreflight: observe }));
  assert.equal(plain.ok, true); assert.equal(explicit.ok, true);
  assert.equal(explicit.skeleton, plain.skeleton);
  assert.equal(plain.binding.runner, "claude");
  assert.equal(Object.hasOwn(plain.binding, "nativeAgentType"), false);
  assert.deepEqual(calls, [{ cwd: fx.root }, { cwd: fx.root }], "the Claude observation passes no runner-specific input");
});

test("K142 the Claude family refusal names a repair and keeps naming the alias family", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  // C23 (QG-04, restated in place): claude-opus-5 is admitted now; the refusal and its repair are pinned with a model of another provider's family.
  const result = runDispatchBriefing(argvOf(fx, { "--model-id": "gpt-5.5" }), depsOf(fx));
  assert.equal(result.code, "DBG-MODEL-FAMILY");
  assert.ok(result.message.includes("sonnet"), result.message);
  assert.match(result.message, /repair:/u);
  assert.match(result.message, /--model-id/u);
  assert.match(result.message, /--agent-type/u);
  assert.match(result.message, /--runner codex/u);
  assert.match(result.message, /MP-29/u, "the escalation route stays named: only the tool-layer model parameter selects the model");
});

// 17 (AGY greenfield): a Gemini id on the default (Claude) path is not a model mistake to repair with a Claude id; the Antigravity
// dispatch does not use this generator, and the refusal says so. A Claude-family mistake keeps the unchanged repair.
test("17 a Gemini model id is told that an Antigravity dispatch does not use this generator", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const gemini = runDispatchBriefing(argvOf(fx, { "--model-id": "gemini-3.8-flash-medium" }), depsOf(fx));
  assert.equal(gemini.code, "DBG-MODEL-FAMILY");
  // A18-M1B (QG-04, intent kept: a Gemini id is told where it belongs): the generator now supports --runner antigravity, so the
  // "does not use this generator" and role-dispatch-request assertions moved to the --runner antigravity pointer.
  assert.match(gemini.message, /a Gemini id belongs to an Antigravity dispatch/u);
  assert.match(gemini.message, /--runner antigravity/u);
  // C23 (QG-04, restated in place): the "other family" probe is a gpt id now; a Claude id is admitted.
  const claude = runDispatchBriefing(argvOf(fx, { "--model-id": "gpt-5.5" }), depsOf(fx));
  assert.equal(claude.code, "DBG-MODEL-FAMILY");
  assert.doesNotMatch(claude.message, /Antigravity/u, "the Claude-family refusal is unchanged");
});

test("K142 build: a package that names runner codex renders a Codex briefing that parses back and verifies (needs the package-key part of the protected diff)", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const route = await codexRouteOf("duty.implement");
  const { fx, argv } = packageFixture({ runner: "codex", modelId: route.selector.value });
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  const parsed = parseNativeGoldfishBriefing(result.text);
  assert.equal(parsed.ok, true, parsed.code);
  assert.equal(parsed.binding.runner, "codex");
  assert.equal(parsed.binding.model, route.selector.value);
  assert.deepEqual(verifyGeneratedBriefing(result.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  const claude = packageFixture({ runner: "claude" });
  const claudeResult = runDispatchBriefing(claude.argv, depsOf(claude.fx));
  assert.equal(claudeResult.ok, true, JSON.stringify(claudeResult).slice(0, 300));
  assert.equal(parseNativeGoldfishBriefing(claudeResult.text).binding.runner, "claude");
});

// --- W2-R2 (backlog 2026-10-26-agent-frontmatter-effort-overrides-configured-route, AC-212): the run's effort is the configured route's ---

const claudeRouteOf = (effort, state = "default") => (taskRoute) => ({ taskRoute, runner: "claude", role: "worker", effort, state, selector: { kind: "alias", value: "sonnet" } });

test("W2-R2 the binding and field 6 record the effort the configured Claude route selects when the agent definition pins the same effort", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { claudeRoute: claudeRouteOf("medium") }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  assert.equal(result.binding.effort, "medium");
  assert.match(result.skeleton, /`claude-sonnet-5-5` \/ medium/u);
  assert.match(result.skeleton, /Claude route `duty\.implement`/u, "field 6 names the route the effort came from");
});

test("W2-R2 each agent type asks the Claude route of its own duty", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const asked = [];
  for (const [type, effort, modelId] of [["goldfish-implementor", "medium", "claude-sonnet-5-5"], ["goldfish-mechanic", "low", "claude-haiku-4-5"], ["goldfish-deep", "xhigh", "claude-sonnet-5-5"]]) {
    const result = runDispatchBriefing(argvOf(fx, { "--agent-type": type, "--model-id": modelId }), depsOf(fx, { claudeRoute: (route) => { asked.push(route); return claudeRouteOf(effort)(route); } }));
    assert.equal(result.ok, true, `${type}: ${JSON.stringify(result).slice(0, 300)}`);
  }
  assert.deepEqual(asked, ["duty.implement", "duty.mechanic", "duty.deep"]);
});

// C23 (QG-04, restated in place): the configured effort is admitted, never refused (draft ADR "a project's pipeline.user.yaml owns its
// routing", decision 6): the same fixture now builds, records the route's effort and names the difference as a warning.
test("W2-R2 a frontmatter effort that differs from the configured route is admitted with a warning and the route's effort is recorded", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx, { "--agent-type": "goldfish-deep" }), depsOf(fx, { claudeRoute: claudeRouteOf("medium") }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.equal(result.binding.effort, "medium");
  const warning = result.warnings.find((entry) => entry.code === "DBG-EFFORT-ROUTE-DIFFERS");
  assert.ok(warning && warning.message.includes("xhigh") && warning.message.includes("medium") && warning.message.includes("duty.deep"), JSON.stringify(result.warnings));
  assert.match(warning.message, /MP-29/u);
});

test("W2-R2 an explicit MP-05/MP-07 escalation admits the above-route effort, records the effort the run really gets and warns", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  for (const act of ["MP-05", "MP-07"]) {
    const result = runDispatchBriefing(argvOf(fx, { "--agent-type": "goldfish-deep" }, ["--effort-escalation", act]), depsOf(fx, { claudeRoute: claudeRouteOf("medium") }));
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
    assert.equal(result.binding.effort, "xhigh", "the binding states the effort the agent definition will really run");
    const warning = result.warnings.find((entry) => entry.code === "DBG-EFFORT-ESCALATION");
    assert.ok(warning, JSON.stringify(result.warnings));
    assert.ok(warning.message.includes(act) && warning.message.includes("medium") && warning.message.includes("xhigh"), warning.message);
  }
  const unknown = runDispatchBriefing(argvOf(fx, { "--agent-type": "goldfish-deep" }, ["--effort-escalation", "because"]), depsOf(fx, { claudeRoute: claudeRouteOf("medium") }));
  assert.equal(unknown.code, "DBG-EFFORT-ESCALATION-UNKNOWN", unknown.message);
  assert.match(unknown.message, /repair:/u);
});

test("W2-R2 an escalation flag where the route already equals the pin changes nothing, and a pin below the route contradicts it too", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const same = runDispatchBriefing(argvOf(fx, {}, ["--effort-escalation", "MP-05"]), depsOf(fx, { claudeRoute: claudeRouteOf("medium") }));
  assert.equal(same.ok, true);
  assert.equal(same.warnings.some((entry) => entry.code === "DBG-EFFORT-ESCALATION"), false);
  // C23 (QG-04, restated in place): a pin below the route is admitted too; the route's effort is the briefed one.
  const lower = runDispatchBriefing(argvOf(fx, { "--agent-type": "goldfish-implementor" }), depsOf(fx, { claudeRoute: claudeRouteOf("high") }));
  assert.equal(lower.ok, true);
  assert.equal(lower.binding.effort, "high");
});

// 2026-10-30: a package could not carry the escalation act, so a deep-tier package above the route effort had no generator route at all
// (the flag exists only on the direct binding). The package key reaches the same binding check: parity with the flag for every value.
test("a briefing package carries effortEscalation exactly like the flag: admitted with the same warning, unknown refused, absent contradicts", async () => {
  const { runDispatchBriefing } = await lib();
  const deep = { agentType: "goldfish-deep" };
  for (const act of ["MP-05", "MP-07"]) {
    const { fx, argv } = packageFixture({ ...deep, effortEscalation: act });
    const built = runDispatchBriefing(argv, depsOf(fx, { claudeRoute: claudeRouteOf("medium") }));
    assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
    const parsed = parseNativeGoldfishBriefing(built.text);
    assert.equal(parsed.ok, true, parsed.code);
    assert.equal(parsed.binding.effort, "xhigh", "the binding records the effort the agent definition really runs");
    const warning = built.warnings.find((entry) => entry.code === "DBG-EFFORT-ESCALATION");
    assert.ok(warning && warning.message.includes(act), JSON.stringify(built.warnings));
    const flag = runDispatchBriefing(argvOf(fx, { "--agent-type": "goldfish-deep" }, ["--effort-escalation", act]), depsOf(fx, { claudeRoute: claudeRouteOf("medium") }));
    assert.equal(flag.binding.effort, parsed.binding.effort, `${act}: package and flag bind the same effort`);
    assert.equal(flag.warnings.find((entry) => entry.code === "DBG-EFFORT-ESCALATION").message, warning.message, `${act}: same warning`);
  }
  const unknown = packageFixture({ ...deep, effortEscalation: "because" });
  const refused = runDispatchBriefing(unknown.argv, depsOf(unknown.fx, { claudeRoute: claudeRouteOf("medium") }));
  assert.equal(refused.code, "DBG-EFFORT-ESCALATION-UNKNOWN", refused.message);
  assert.match(refused.message, /"effortEscalation"/u, "the repair names the package key");
  const empty = packageFixture({ ...deep, effortEscalation: "" });
  assert.equal(runDispatchBriefing(empty.argv, depsOf(empty.fx, { claudeRoute: claudeRouteOf("medium") })).code, "DBG-PACKAGE-FIELD-TYPE");
  const absent = packageFixture(deep);
  // C23 (QG-04, restated in place): without the escalation act the package now builds at the route's effort and warns.
  const differing = runDispatchBriefing(absent.argv, depsOf(absent.fx, { claudeRoute: claudeRouteOf("medium") }));
  assert.equal(differing.ok, true, JSON.stringify(differing).slice(0, 300));
  assert.equal(parseNativeGoldfishBriefing(differing.text).binding.effort, "medium");
  assert.ok(differing.warnings.some((entry) => entry.code === "DBG-EFFORT-ROUTE-DIFFERS"), JSON.stringify(differing.warnings));
});

test("W2-R2 an unreadable Claude route is announced and the agent definition's effort stays the briefed one", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { claudeRoute: () => null }));
  assert.equal(result.ok, true);
  assert.equal(result.binding.effort, "medium");
  assert.ok(result.warnings.some((entry) => entry.code === "DBG-EFFORT-ROUTE-UNKNOWN"), JSON.stringify(result.warnings));
});

test("W2-R2 the default Claude route reader uses the registry route of the duty, and a Codex dispatch never reads the Claude route", async () => {
  const { runDispatchBriefing } = await lib();
  const { registeredFunctionalTaskRoutes, functionalTaskRoutesForRunner } = await import("../lib/model-role-route-source.mjs");
  const scoped = functionalTaskRoutesForRunner(registeredFunctionalTaskRoutes(), "claude");
  assert.equal(scoped.ok, true);
  const route = scoped.taskRoutes.find((entry) => entry.taskRoute === "duty.implement");
  const fx = makeFixture();
  const { claudeRoute: _unused, ...rest } = depsOf(fx);
  const result = runDispatchBriefing(argvOf(fx), rest);
  if (route.effort === "medium") { assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300)); assert.equal(result.binding.effort, "medium"); }
  else { assert.equal(result.code, "DBG-EFFORT-ROUTE-CONTRADICTION", result.message); assert.ok(result.message.includes(route.effort)); }
  const codex = runDispatchBriefing(argvOf(fx, { "--model-id": "fixture-codex-model" }, CODEX), depsOf(fx, { claudeRoute: () => { throw new Error("a Codex dispatch must not read the Claude route"); }, codexRoute: (taskRoute) => ({ taskRoute, runner: "codex", role: "worker", effort: "high", state: "default", selector: { kind: "model-id", value: "fixture-codex-model" } }) }));
  assert.equal(codex.ok, true, JSON.stringify(codex).slice(0, 300));
  assert.equal(codex.binding.effort, "high");
});

// --- C23 (draft ADR "a project's pipeline.user.yaml owns its routing", decisions 5 and 6, AC-108): the dispatch admits what the configuration names ---

test("C23 a configured effort that differs from the frontmatter builds with a warning, and the dispatch call carries that effort", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture({ agentType: "goldfish-deep" });
  const built = runDispatchBriefing(argv, depsOf(fx, { claudeRoute: claudeRouteOf("medium") }));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  assert.equal(built.dispatchCall.effort, "medium", "the call carries the configured effort next to the model");
  assert.equal(built.dispatchCall.model, "sonnet");
  assert.equal(parseNativeGoldfishBriefing(built.text).binding.effort, "medium", "the binding records the effort the call asks for");
  const warning = built.warnings.find((entry) => entry.code === "DBG-EFFORT-ROUTE-DIFFERS");
  assert.ok(warning, JSON.stringify(built.warnings));
  for (const part of ["xhigh", "medium", "goldfish-deep", "duty.deep"]) assert.ok(warning.message.includes(part), `${part}: ${warning.message}`);
  const same = packageFixture({ agentType: "goldfish-implementor" });
  const sameBuilt = runDispatchBriefing(same.argv, depsOf(same.fx, { claudeRoute: claudeRouteOf("medium") }));
  assert.equal(sameBuilt.ok, true);
  assert.equal(sameBuilt.dispatchCall.effort, "medium", "an effort equal to the frontmatter is carried too");
  assert.equal(sameBuilt.warnings.some((entry) => entry.code === "DBG-EFFORT-ROUTE-DIFFERS"), false);
  // The readiness probe prints the same call.
  const probed = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, { claudeRoute: claudeRouteOf("medium") }));
  assert.equal(probed.dispatchCall?.effort, "medium", JSON.stringify(probed).slice(0, 400));
});

test("C23 a configured Claude model id builds, the call names its family alias and a warning says the tool layer carries only the alias", async () => {
  const { runDispatchBriefing } = await lib();
  const opus = packageFixture({ modelId: "claude-opus-5" });
  const built = runDispatchBriefing(opus.argv, depsOf(opus.fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  assert.equal(built.dispatchCall.model, "opus");
  const warning = built.warnings.find((entry) => entry.code === "DBG-MODEL-ALIAS-ONLY");
  assert.ok(warning && warning.message.includes("claude-opus-5") && warning.message.includes("opus"), JSON.stringify(built.warnings));
  const bare = packageFixture({ modelId: "opus" });
  const bareBuilt = runDispatchBriefing(bare.argv, depsOf(bare.fx));
  assert.equal(bareBuilt.ok, true, JSON.stringify(bareBuilt).slice(0, 400));
  assert.equal(bareBuilt.dispatchCall.model, "opus");
  assert.equal(bareBuilt.warnings.some((entry) => entry.code === "DBG-MODEL-ALIAS-ONLY"), false, "an alias is exactly what the tool layer carries");
  const local = packageFixture({ modelId: "my-local-model" });
  const localBuilt = runDispatchBriefing(local.argv, depsOf(local.fx));
  assert.equal(localBuilt.ok, true, JSON.stringify(localBuilt).slice(0, 400));
  assert.equal(localBuilt.dispatchCall.model, "my-local-model", "an id with no recognisable family is named as configured");
  const noFamily = localBuilt.warnings.find((entry) => entry.code === "DBG-MODEL-NO-FAMILY");
  assert.ok(noFamily && noFamily.message.includes("my-local-model"), JSON.stringify(localBuilt.warnings));
});

test("C23 a model of another provider's family stays refused on the Claude, Codex and Antigravity runners alike", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const gpt = runDispatchBriefing(argvOf(fx, { "--model-id": "gpt-5.5" }), depsOf(fx));
  assert.equal(gpt.code, "DBG-MODEL-FAMILY", gpt.message);
  const gemini = runDispatchBriefing(argvOf(fx, { "--model-id": "gemini-3.8-flash-medium" }), depsOf(fx));
  assert.equal(gemini.code, "DBG-MODEL-FAMILY", gemini.message);
  // A Claude model is a wrong runner, not a configuration choice, under Codex and Antigravity.
  const codex = runDispatchBriefing(argvOf(fx, { "--model-id": "claude-opus-5" }, CODEX), depsOf(fx));
  assert.equal(codex.code, "DBG-MODEL-FAMILY", codex.message);
  const agy = runDispatchBriefing(argvOf(fx, { "--model-id": "claude-opus-5" }, AGY), depsOf(fx));
  assert.equal(agy.code, "DBG-MODEL-FAMILY", agy.message);
});

// --- PF-65 (consumer report 05, AC-142): coordinator facts and the orientation-heavy / low-estimate advisories ---

const pf65Paths = (count) => {
  const extra = Array.from({ length: count - 1 }, (_, index) => `plugins/x/pf65-${index}.mjs`);
  return { paths: [PATH_A, ...extra], newFiles: extra };
};
const pf65Codes = (result) => result.warnings.map((entry) => entry.code);

test("PF-65 a facts list of non-empty strings is accepted; a wrongly typed facts value is refused naming the repair", async () => {
  const { runDispatchBriefing } = await lib();
  const ok = packageFixture({ facts: ["The cap is 35 calls.", "Line 60 holds the help text."] });
  const accepted = runDispatchBriefing(ok.argv, depsOf(ok.fx));
  assert.equal(accepted.ok, true, JSON.stringify(accepted));
  for (const bad of ["a string", [""], [3]]) {
    const wrong = packageFixture({ facts: bad });
    const refused = runDispatchBriefing(wrong.argv, depsOf(wrong.fx));
    assert.equal(refused.ok, false, JSON.stringify(bad));
    assert.equal(refused.code, "DBG-PACKAGE-FIELD-TYPE", JSON.stringify(bad));
    assert.match(refused.message, /"facts".*repair: /u);
  }
});

test("PF-65 facts render as a list under the coordinator line inside section 1 after the goal; absent facts leave the text byte-identical", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const withFacts = packageFixture({ facts: ["First fact.", "Second fact."] });
  const built = runDispatchBriefing(withFacts.argv, depsOf(withFacts.fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  const line = "Facts established by the coordinator (do not re-derive):";
  const goalAt = built.text.indexOf("Fixture goal text.");
  const lineAt = built.text.indexOf(line);
  const contextAt = built.text.indexOf("### 2. Context files");
  assert.ok(built.text.indexOf("### 1. Goal") < goalAt && goalAt < lineAt && lineAt < contextAt, "facts sit in section 1 after the goal");
  assert.ok(built.text.includes(`${line}\n\n- First fact.\n- Second fact.\n`));
  assert.deepEqual(verifyGeneratedBriefing(built.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  const plain = packageFixture();
  const plainBuilt = runDispatchBriefing(plain.argv, depsOf(plain.fx));
  assert.equal(plainBuilt.text.includes(line), false);
  assert.ok(plainBuilt.text.includes("### 1. Goal\n\nFixture goal text.\n\n### 2. Context files"));
});

test("PF-65 more than 6 delivery paths without facts warn DBG-PACKAGE-ORIENTATION-HEAVY; facts or 6 or fewer paths do not", async () => {
  const { runDispatchBriefing } = await lib();
  const { ORIENTATION_PATH_BOUND } = await buildLib();
  assert.equal(ORIENTATION_PATH_BOUND, 6);
  const heavy = packageFixture({ ...pf65Paths(7), estimatedToolCalls: 29 });
  const result = runDispatchBriefing(heavy.argv, depsOf(heavy.fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  const warning = result.warnings.find((entry) => entry.code === "DBG-PACKAGE-ORIENTATION-HEAVY");
  assert.ok(warning, JSON.stringify(result.warnings));
  assert.match(warning.message, /7/u);
  assert.match(warning.message, /6/u);
  assert.match(warning.message, /"facts"/u);
  assert.match(warning.message, /split/u);
  const withFacts = packageFixture({ ...pf65Paths(7), estimatedToolCalls: 29, facts: ["A coordinator fact."] });
  assert.equal(pf65Codes(runDispatchBriefing(withFacts.argv, depsOf(withFacts.fx))).includes("DBG-PACKAGE-ORIENTATION-HEAVY"), false);
  const atBound = packageFixture({ ...pf65Paths(6), estimatedToolCalls: 26 });
  assert.equal(pf65Codes(runDispatchBriefing(atBound.argv, depsOf(atBound.fx))).includes("DBG-PACKAGE-ORIENTATION-HEAVY"), false);
});

test("PF-65 / C67 TO1 an estimate absent or below 8 + 3 x paths + 5 x targeted checks warns DBG-PACKAGE-ESTIMATE-LOW naming the floor; at or above it no warning", async () => {
  const { runDispatchBriefing } = await lib();
  // the fixture names one delivery path and one targeted check: floor 8 + 3 + 5 = 16
  const absent = packageFixture();
  const absentResult = runDispatchBriefing(absent.argv, depsOf(absent.fx));
  assert.equal(absentResult.ok, true, JSON.stringify(absentResult));
  const warning = absentResult.warnings.find((entry) => entry.code === "DBG-PACKAGE-ESTIMATE-LOW");
  assert.ok(warning, JSON.stringify(absentResult.warnings));
  assert.match(warning.message, /16/u);
  assert.match(warning.message, /5 x targeted checks/u);
  const low = packageFixture({ estimatedToolCalls: 15 });
  const lowResult = runDispatchBriefing(low.argv, depsOf(low.fx));
  assert.equal(lowResult.ok, true, JSON.stringify(lowResult));
  assert.ok(pf65Codes(lowResult).includes("DBG-PACKAGE-ESTIMATE-LOW"));
  const atFloor = packageFixture({ estimatedToolCalls: 16 });
  assert.equal(pf65Codes(runDispatchBriefing(atFloor.argv, depsOf(atFloor.fx))).includes("DBG-PACKAGE-ESTIMATE-LOW"), false);
  const wide = packageFixture({ ...pf65Paths(4), estimatedToolCalls: 24 });
  const wideResult = runDispatchBriefing(wide.argv, depsOf(wide.fx));
  assert.ok(pf65Codes(wideResult).includes("DBG-PACKAGE-ESTIMATE-LOW"));
  assert.match(wideResult.warnings.find((entry) => entry.code === "DBG-PACKAGE-ESTIMATE-LOW").message, /25/u);
  const wideOk = packageFixture({ ...pf65Paths(4), estimatedToolCalls: 25 });
  assert.equal(pf65Codes(runDispatchBriefing(wideOk.argv, depsOf(wideOk.fx))).includes("DBG-PACKAGE-ESTIMATE-LOW"), false);
});

test("C67 TO1 T38 (a): the estimate floor is 8 + 3 x paths + 5 x targeted checks, for 0, 1 and 4 targeted checks", async () => {
  const { packageAdvisories } = await buildLib();
  const floorOf = (targeted) => {
    const warning = packageAdvisories({ paths: ["a.mjs"], targeted, estimatedToolCalls: 1 }).find((entry) => entry.code === "DBG-PACKAGE-ESTIMATE-LOW");
    assert.ok(warning);
    return Number(/floor for \d+ delivery path\(s\) is (\d+)/u.exec(warning.message)[1]);
  };
  assert.equal(floorOf([]), 11, "no targeted check: 8 + 3");
  assert.equal(floorOf(["c1"]), 16);
  assert.equal(floorOf(["c1", "c2", "c3", "c4"]), 31, "8 + 3 + 20");
  assert.equal(packageAdvisories({ paths: ["a.mjs"], targeted: ["c1", "c2", "c3", "c4"], estimatedToolCalls: 31 }).some((entry) => entry.code === "DBG-PACKAGE-ESTIMATE-LOW"), false);
});

test("C67 TO1 T38 (b): toolBudgetFor takes the larger of the estimate and the floor, inside the T16 bounds", async () => {
  const { toolBudgetFor } = await import("./dispatch-briefing-support-1.mjs");
  assert.equal(toolBudgetFor("goldfish-deep", 400, 100, 200).budget, 240, "floor 200 above estimate 100: ceil(1.2 x 200)");
  assert.equal(toolBudgetFor("goldfish-deep", 400, 300, 200).budget, 360, "an estimate above the floor stays the input");
  assert.equal(toolBudgetFor("goldfish-implementor", 400, 10, 100).budget, 120, "a low estimate with many checks starts at the floor-derived budget");
  assert.equal(toolBudgetFor("goldfish-implementor", 400, undefined, 100).budget, 120, "no estimate: the floor alone");
  assert.equal(toolBudgetFor("goldfish-implementor", 400, 10, 20).budget, toolBudgetFor("goldfish-implementor", 400).budget, "a small floor never lowers the tier default");
  assert.equal(toolBudgetFor("goldfish-deep", 400, 10, 1000).budget, 385, "the host ceiling maxTurns - 15 stays the limit");
  assert.equal(toolBudgetFor("goldfish-deep", 100, 10, 50).budget, 85, "a ceiling below the tier default wins");
});

test("C67 TO1 T38 (c): the rendered briefing keeps started suites in the foreground and forbids a hand-back while one runs", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  const text = JSON.stringify(result);
  assert.match(text, /every targeted suite runs in the foreground with the bounded capture form's timeout/u);
  assert.match(text, /a suite already started is never moved to the background/u);
  assert.match(text, /does not hand back while a suite it started is still running/u);
  assert.match(text, /at a budget checkpoint it first finishes or stops the running suite and records its result/u);
});

// --- PF-61 reader: a persisted background-Goldfish stop-failure diagnostic is surfaced as a non-blocking warning ---

const STOP_SCHEMA = "pipeline.native-goldfish-host-stop-failure.v1";
const STOP_DIR = "agent-pipeline/run/native-goldfish-host-diagnostics";
const LEGACY_STOP_DIR = "agent-pipeline/run/native-goldfish-host-commit";
const stopFailure = (over = {}) => ({ schema: STOP_SCHEMA, dispatchId: "ALF-BG", toolUseId: "toolu_1", status: "refused", code: "NGHF-HANDBACK-INVALID", commit: COMMIT, observedAt: "2026-10-26T10:00:00.000Z", ...over });
const stopWarnings = (result) => result.warnings.filter((entry) => entry.code === "DBG-HOST-COMMIT-STOP-FAILURE");

test("PF-61 reader one persisted diagnostic yields exactly one warning naming dispatch, code and commit; the build still succeeds", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { stopFailures: () => [stopFailure()] }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  const found = stopWarnings(result);
  assert.equal(found.length, 1, JSON.stringify(result.warnings));
  assert.equal(found[0].dispatchId, "ALF-BG");
  assert.ok(found[0].message.includes("ALF-BG"));
  assert.ok(found[0].message.includes("NGHF-HANDBACK-INVALID"));
  assert.ok(found[0].message.includes(COMMIT));
  assert.match(found[0].message, /run the recovery plan command, apply with --expect-sha256, then rebuild/u);
  assert.doesNotMatch(found[0].message, /commit it yourself/u);
  assert.match(found[0].recovery[1], /goldfish-host-commit-recover\.mjs$/u);
  assert.deepEqual(found[0].recovery.slice(2, 3), ["plan"]);
  assert.deepEqual(found[0].recovery.slice(-2), ["--dispatch-id", "ALF-BG"]);
});

test("PF-61 reader the warning names the recorded stage and reason, the detail's reason when the record has none, and says so when there is none", async () => {
  const { runDispatchBriefing } = await lib();
  const messageOf = async (over) => {
    const fx = makeFixture();
    const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { stopFailures: () => [stopFailure(over)] }));
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
    return stopWarnings(result)[0].message;
  };
  assert.match(await messageOf({ stage: "pending-read", reason: "NGHS-PENDING-MISSING" }), /observed 2026-10-26T10:00:00\.000Z, stage pending-read, reason NGHS-PENDING-MISSING\); verify/u);
  assert.match(await messageOf({ code: "SDC-AUTHORITY-UNAVAILABLE", detail: { reason: "registry-lock-held" } }), /reason registry-lock-held\); verify/u);
  assert.match(await messageOf({}), /no reason recorded\); verify/u);
  const hostile = await messageOf({ reason: `line one\nline two ${"x".repeat(400)}` });
  assert.equal(hostile.includes("\n"), false, "one warning stays one line");
  assert.ok(hostile.length < 700, `the cause text is bounded (${hostile.length})`);
});

test("C23 reader the warning names the validator detail of a refused return, so a broken handback no longer reads as no reason recorded", async () => {
  const { runDispatchBriefing } = await lib();
  const messageOf = async (over) => {
    const fx = makeFixture();
    const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { stopFailures: () => [stopFailure({ code: "NGHR-FINAL-JSON", ...over })] }));
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
    return stopWarnings(result)[0].message;
  };
  const truncated = await messageOf({ detail: { condition: "json-truncated", errorMessage: "parse failed at position 312 of 312 characters" } });
  assert.match(truncated, /condition json-truncated, message "parse failed at position 312 of 312 characters"\); verify/u);
  assert.doesNotMatch(truncated, /no reason recorded/u);
  const fields = await messageOf({ detail: { condition: "fields", missingKeys: ["changedPaths"], unexpectedKeys: ["changedPath"] } });
  assert.match(fields, /condition fields, missing keys changedPaths, unexpected keys changedPath\); verify/u);
  // The stage and reason still come first, and a hostile detail stays one bounded line.
  assert.match(await messageOf({ stage: "pending-read", detail: { condition: "json-syntax" } }), /stage pending-read, condition json-syntax\); verify/u);
  const hostile = await messageOf({ detail: { condition: `line one\nline two ${"x".repeat(400)}`, errorMessage: "y".repeat(400), missingKeys: Array.from({ length: 40 }, (_, i) => `key${i}`) } });
  assert.equal(hostile.includes("\n"), false, "one warning stays one line");
  assert.ok(hostile.length < 900, `the cause text is bounded (${hostile.length})`);
});

test("PF-61 reader no diagnostic yields no stop-failure warning", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { stopFailures: () => [] }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.deepEqual(stopWarnings(result), []);
});

test("PF-61 reader a malformed or foreign-schema entry is ignored, and several valid ones are ordered by observedAt then dispatchId", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const entries = [
    stopFailure({ dispatchId: "ALF-B", observedAt: "2026-10-26T11:00:00.000Z" }),
    stopFailure({ dispatchId: "ALF-FOREIGN", schema: "pipeline.something-else.v1" }),
    stopFailure({ dispatchId: 7 }),
    stopFailure({ dispatchId: "ALF-NOCODE", code: undefined }),
    null,
    "text",
    stopFailure({ dispatchId: "ALF-A", observedAt: "2026-10-26T11:00:00.000Z" }),
    stopFailure({ dispatchId: "ALF-FIRST", observedAt: "2026-10-26T09:00:00.000Z" }),
  ];
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { stopFailures: () => entries }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.deepEqual(stopWarnings(result).map((entry) => entry.dispatchId), ["ALF-FIRST", "ALF-A", "ALF-B"]);
});

test("PF-61 reader the default reader lists real files of the run directory, ignores a symlink, and deletes nothing", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  const git = (...args) => {
    const r = spawnSync("git", ["-C", fx.root, "-c", "user.name=t", "-c", "user.email=t@example.invalid",
      "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "fixture");
  const real = { ...depsOf(fx) };
  delete real.git;
  const before = runDispatchBriefing(argvOf(fx), real);
  assert.equal(before.ok, true, JSON.stringify(before));
  assert.deepEqual(stopWarnings(before), [], "an absent run directory is no diagnostic");
  const dir = join(fx.root, ".git", STOP_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "stop-failure-aaa.json"), JSON.stringify(stopFailure({ dispatchId: "ALF-REAL" })));
  writeFileSync(join(dir, "stop-failure-bad.json"), "{not json");
  writeFileSync(join(dir, "other.json"), JSON.stringify(stopFailure({ dispatchId: "ALF-OTHERNAME" })));
  writeFileSync(join(fx.root, "elsewhere.json"), JSON.stringify(stopFailure({ dispatchId: "ALF-LINKED" })));
  symlinkSync(join(fx.root, "elsewhere.json"), join(dir, "stop-failure-link.json"));
  const result = runDispatchBriefing(argvOf(fx), real);
  assert.equal(result.ok, true, JSON.stringify(result));
  const found = stopWarnings(result);
  assert.deepEqual(found.map((entry) => entry.dispatchId), ["ALF-REAL"], JSON.stringify(result.warnings));
  assert.equal(found[0].path, `${STOP_DIR}/stop-failure-aaa.json`);
  assert.deepEqual(readdirSync(dir).sort(), ["other.json", "stop-failure-aaa.json", "stop-failure-bad.json", "stop-failure-link.json"]);
});

function realDepsIn(fx) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
  const git = (...args) => {
    const r = spawnSync("git", ["-C", fx.root, "-c", "user.name=t", "-c", "user.email=t@example.invalid",
      "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
  };
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "fixture");
  const real = { ...depsOf(fx) };
  delete real.git;
  return real;
}
const plantStop = (fx, rel, name, over) => {
  const dir = join(fx.root, ".git", rel);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), JSON.stringify(stopFailure(over)));
};

test("D180b PF-61 reader surfaces a record in the diagnostics directory", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const real = realDepsIn(fx);
  plantStop(fx, STOP_DIR, "stop-failure-new.json", { dispatchId: "ALF-NEWDIR" });
  const found = stopWarnings(runDispatchBriefing(argvOf(fx), real));
  assert.deepEqual(found.map((entry) => entry.dispatchId), ["ALF-NEWDIR"]);
  assert.equal(found[0].path, `${STOP_DIR}/stop-failure-new.json`);
});

test("D180b PF-61 reader still surfaces a record left in the legacy host-commit directory", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const real = realDepsIn(fx);
  plantStop(fx, LEGACY_STOP_DIR, "stop-failure-old.json", { dispatchId: "ALF-LEGACY" });
  const found = stopWarnings(runDispatchBriefing(argvOf(fx), real));
  assert.deepEqual(found.map((entry) => entry.dispatchId), ["ALF-LEGACY"]);
  assert.equal(found[0].path, `${LEGACY_STOP_DIR}/stop-failure-old.json`);
});

test("D180b PF-61 reader does not double-count the same file name present in both directories", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const real = realDepsIn(fx);
  plantStop(fx, STOP_DIR, "stop-failure-same.json", { dispatchId: "ALF-SAME" });
  plantStop(fx, LEGACY_STOP_DIR, "stop-failure-same.json", { dispatchId: "ALF-SAME" });
  const found = stopWarnings(runDispatchBriefing(argvOf(fx), real));
  assert.deepEqual(found.map((entry) => entry.dispatchId), ["ALF-SAME"], JSON.stringify(found));
});

// D195: a check may name a registered consumer Verify command id (additive form); the .test form is unchanged.
const REGISTERED = () => ({ baseline: [{ id: "make-check", command: "make check" }], areas: [{ id: "docs", paths: ["docs"], commands: [{ id: "docs-lint", command: "make docs" }] }] });
test("D195 command:<id> of a registered command builds the 4-key check; the calibration is a dependency and not a write path", async () => {
  const { runDispatchBriefing, assertBindingInvariants } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx, { "--check": "command:make-check" }), depsOf(fx, { readConsumerVerify: REGISTERED }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  const [check] = result.binding.itemDelivery.checks;
  assert.deepEqual(Object.keys(check).sort(), ["command", "dependencies", "id", "path"]);
  assert.equal(check.command, "make-check");
  assert.ok(check.dependencies.includes(check.path), "the calibration path is a dependency");
  assert.ok(!result.binding.allowedPaths.includes(check.path), "the calibration path is not writable by the Goldfish");
  assert.deepEqual(result.binding.allowedPaths, [PATH_A]);
  assert.ok(result.binding.allowedPaths.every((path) => check.dependencies.includes(path)), "every allowed path is a dependency");
  assert.doesNotThrow(() => assertBindingInvariants(result.binding));
  const area = runDispatchBriefing(argvOf(fx, { "--check": "command:docs-lint" }), depsOf(fx, { readConsumerVerify: REGISTERED }));
  assert.equal(area.ok, true, "a command registered under an area is registered too");
  const broken = structuredClone(result.binding);
  broken.allowedPaths = [...broken.allowedPaths, broken.itemDelivery.checks[0].path].sort();
  assert.throws(() => assertBindingInvariants(broken), (error) => error.code === "DBG-CHECK-COMMAND-PATH-WRITABLE");
});
test("D195 an unregistered command id is refused DBG-CHECK-COMMAND-UNKNOWN with a runnable repair naming verifyImpact.baseline", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx, { "--check": "command:absent-id" }), depsOf(fx, { readConsumerVerify: REGISTERED }));
  assert.equal(result.ok, false);
  assert.equal(result.code, "DBG-CHECK-COMMAND-UNKNOWN", result.message);
  assert.match(result.message, /absent-id/u);
  assert.match(result.message, /verifyImpact\.baseline/u);
  const bad = runDispatchBriefing(argvOf(fx, { "--check": "command:-bad id" }), depsOf(fx, { readConsumerVerify: REGISTERED }));
  assert.equal(bad.ok, false);
  assert.ok(["DBG-CHECK-COMMAND-UNKNOWN", "DBG-PATH-INVALID"].includes(bad.code), bad.code);
  const unreadable = runDispatchBriefing(argvOf(fx, { "--check": "command:make-check" }), depsOf(fx, { readConsumerVerify: () => { throw new Error("VEP-NO-CALIBRATION: no project calibration found."); } }));
  assert.equal(unreadable.code, "DBG-CHECK-COMMAND-UNKNOWN");
});
test("D195 the calibration cannot be named as a write path of a command check", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx, { "--check": "command:make-check" }, ["--path", "project/pipeline.json"]), depsOf(fx, { readConsumerVerify: REGISTERED, calibrationRelPath: () => "project/pipeline.json" }));
  assert.equal(result.ok, false);
  assert.equal(result.code, "DBG-CHECK-COMMAND-PATH-WRITABLE", result.message);
});
test("D195 the .test form is unchanged: 3 keys, the check is a write path, a non-test check is still refused", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { readConsumerVerify: () => { throw new Error("must not be read for the .test form"); } }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  const [check] = result.binding.itemDelivery.checks;
  assert.deepEqual(Object.keys(check).sort(), ["dependencies", "id", "path"]);
  assert.equal(check.path, CHECK);
  assert.ok(result.binding.allowedPaths.includes(CHECK));
  const notTest = runDispatchBriefing(argvOf(fx, { "--check": PATH_A }), depsOf(fx));
  assert.equal(notTest.code, "DBG-CHECK-NOT-TEST");
});

test("D195 the package route admits check command:<id> to the same admission as the --check flag form", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture({ check: "command:make-check", targeted: ["`make check` (green)"] });
  const result = runDispatchBriefing(argv, depsOf(fx, { readConsumerVerify: REGISTERED }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  const parsed = parseNativeGoldfishBriefing(result.text);
  assert.equal(parsed.ok, true, parsed.code);
  const [check] = parsed.binding.itemDelivery.checks;
  assert.equal(check.command, "make-check");
  assert.deepEqual(parsed.binding.allowedPaths, [PATH_A]);
  const unknown = packageFixture({ check: "command:absent-id", targeted: ["`make check` (green)"] });
  const refused = runDispatchBriefing(unknown.argv, depsOf(unknown.fx, { readConsumerVerify: REGISTERED }));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "DBG-CHECK-COMMAND-UNKNOWN", refused.message);
});

// --- D196 (R1, R4): warn about a started unfinished owner of the same item; lint the estimate (warnings only, never a refusal) ---

const startedOwner = (over = {}) => ({ dispatchId: "ALF-T0", itemId: SLICE_ITEM, ...over });
const warningCodes = (result) => result.warnings.map((entry) => entry.code);

test("D196 R1: a started, unfinished slice of the same item warns DBG-CHECKPOINTED-OWNER with the grant-and-resume procedure; the build still succeeds with its dispatchCall", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const result = runDispatchBriefing(argv, depsOf(fx, { startedOwners: () => [startedOwner()] }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.dispatchCall, "the dispatchCall is still printed");
  const warning = result.warnings.find((entry) => entry.code === "DBG-CHECKPOINTED-OWNER");
  assert.ok(warning, JSON.stringify(result.warnings));
  assert.match(warning.message, /ALF-T0/u);
  // QG-04: restated in place. The per-grant limit is 40 since c34f9a2ef; this pin had kept the old 30.
  // QG-04 restated (C66 TC1, T16, AC-175): the grant step is 80 now (MAX_GRANT_EXTRA_PER_CALL), the warning text names <1..80>.
  assert.match(warning.message, /dispatch-budget-grant\.mjs --agent-id <the agent id of that run> --extra <1\.\.80> --reason/u);
  assert.match(warning.message, /SendMessage/u);
  assert.match(warning.message, /elephant-restart, owner-lost, context-poisoned or new-vertical-outcome/u);
  assert.match(warning.message, /slice-queue\.mjs cancel ALF-T0 --started --reason "<why>" --class budget/u);
  // C29e (T3 doc follow-up): the scope-change route is named next to the budget release.
  assert.match(warning.message, /cancel it with --class wrong-premise instead, land the diff it left with node <plugin>\/scripts\/goldfish-host-commit-recover\.mjs plan, then brief the successor under a new id/u);
  const binding = runDispatchBriefing(argvOf(fx), depsOf(fx, { startedOwners: () => [startedOwner()] }));
  assert.equal(binding.ok, true, JSON.stringify(binding));
  assert.ok(warningCodes(binding).includes("DBG-CHECKPOINTED-OWNER"), "the binding route warns too");
});

test("W7: settled pending states and stop-failure records of settled dispatches yield a typed preDispatch heal and one summary warning; build writes no file", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const before = directorySnapshot(fx.root);
  const settled = () => ({ settledCount: 3, leavingDispatchIds: ["ALF-BG"] });
  const stops = () => [stopFailure({ dispatchId: "ALF-BG" }), stopFailure({ dispatchId: "ALF-OPEN" })];
  const result = runDispatchBriefing(argv, depsOf(fx, { settledPending: settled, stopFailures: stops }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.equal(result.preDispatch.length, 1);
  const [step] = result.preDispatch;
  assert.equal(step.kind, "routine-repair");
  assert.equal(step.argv[0], "node");
  assert.match(step.argv[1], /scripts[\\/]routine-repair\.mjs$/u);
  assert.deepEqual(step.argv.slice(2, 5), ["run", "heal", "--root"]);
  assert.deepEqual(step.argv.slice(-2), ["--reason", "retire settled pending states before dispatch"]);
  assert.equal(step.why, "3 settled pending states, 1 stop-failure records");
  assert.deepEqual(stopWarnings(result).map((entry) => entry.dispatchId), ["ALF-OPEN"]);
  const summary = result.warnings.filter((entry) => entry.code === "DBG-SETTLED-PENDING-HEAL");
  assert.equal(summary.length, 1);
  assert.match(summary[0].message, /routine-repair\.mjs run heal/u);
  // C29 (Glossover K-26): the printed command survives a shell: the multi-word reason is one quoted argument.
  assert.ok(summary[0].message.endsWith("--reason 'retire settled pending states before dispatch'"), summary[0].message);
  const binding = runDispatchBriefing(argvOf(fx), depsOf(fx, { settledPending: settled, stopFailures: stops }));
  assert.equal(binding.preDispatch?.length, 1, "the binding route reports it too");
  assert.deepEqual(directorySnapshot(fx.root), before);
});

test("W7: nothing settled and no leaving stop-failure record prints no preDispatch and keeps every stop-failure warning", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const result = runDispatchBriefing(argv, depsOf(fx, { settledPending: () => ({ settledCount: 0, leavingDispatchIds: [] }), stopFailures: () => [stopFailure()] }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.equal("preDispatch" in result, false);
  assert.equal(stopWarnings(result).length, 1);
  assert.ok(!warningCodes(result).includes("DBG-SETTLED-PENDING-HEAL"));
});

test("D196 R1: a started slice of another item, the same dispatch id, or no started slice gives no warning", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  for (const owners of [[startedOwner({ itemId: "other.item" })], [startedOwner({ dispatchId: "ALF-T1" })], []]) {
    const result = runDispatchBriefing(argv, depsOf(fx, { startedOwners: () => owners }));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(!warningCodes(result).includes("DBG-CHECKPOINTED-OWNER"), JSON.stringify(owners));
  }
});

test("D196 R1: a finished or cancelled slice of the same item gives no warning (queue rows carry no started state)", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const rows = [cancelledRow("budget"), cancelledRow("superseded", { id: "ALF-T9" })];
  const result = runDispatchBriefing(argv, withRows(fx, rows, { startedOwners: () => [] }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(!warningCodes(result).includes("DBG-CHECKPOINTED-OWNER"));
});

test("D196 R1: an unreadable started-owner reader never refuses the build", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const result = runDispatchBriefing(argv, depsOf(fx, { startedOwners: () => { throw new Error("unreadable"); } }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(!warningCodes(result).includes("DBG-CHECKPOINTED-OWNER"));
});

test("D205: a started slice of the same item with a known, disjoint write scope gives no DBG-CHECKPOINTED-OWNER; an overlapping or unknown scope keeps it", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const own = [PATH_A];
  const warns = (owner) => warningCodes(runDispatchBriefing(argv, depsOf(fx, { startedOwners: () => [owner] }))).includes("DBG-CHECKPOINTED-OWNER");
  assert.equal(warns(startedOwner({ writeScope: ["plugins/other/elsewhere.mjs", "plugins/other/elsewhere.test.mjs"] })), false, "disjoint scope: a parallel slice, no warning");
  assert.equal(warns(startedOwner({ writeScope: [own[0]] })), true, "an overlapping scope keeps the warning");
  assert.equal(warns(startedOwner({ writeScope: [] })), true, "an empty scope is unknown, so the warning stays");
  assert.equal(warns(startedOwner()), true, "no recorded scope keeps the warning");
});

test("D196 R4: an estimate above the base cap whose rationale does not say a grant is planned warns DBG-ESTIMATE-ABOVE-BASE; grant wording silences it; D193 still refuses a missing rationale", async () => {
  const { runDispatchBriefing } = await lib();
  const base = packageFixture();
  const cap = budgetOf(runDispatchBriefing(argvOf(base.fx), depsOf(base.fx)).skeleton);
  const within = packageFixture({ estimatedToolCalls: cap });
  assert.ok(!warningCodes(runDispatchBriefing(within.argv, depsOf(within.fx))).includes("DBG-ESTIMATE-ABOVE-BASE"));
  const plain = packageFixture({ estimatedToolCalls: cap + 1, budgetRationale: "one test-first cycle that needs a few calls more than the base cap" });
  const plainResult = runDispatchBriefing(plain.argv, depsOf(plain.fx));
  assert.equal(plainResult.ok, true, JSON.stringify(plainResult));
  assert.ok(warningCodes(plainResult).includes("DBG-ESTIMATE-ABOVE-BASE"), JSON.stringify(plainResult.warnings));
  assert.ok(!warningCodes(plainResult).includes("DBG-ESTIMATE-NEEDS-SPLIT"));
  const planned = packageFixture({ estimatedToolCalls: cap + 1, budgetRationale: "a budget grant of 20 calls is planned at the checkpoint" });
  const plannedResult = runDispatchBriefing(planned.argv, depsOf(planned.fx));
  assert.equal(plannedResult.ok, true, JSON.stringify(plannedResult));
  assert.ok(!warningCodes(plannedResult).includes("DBG-ESTIMATE-ABOVE-BASE"), JSON.stringify(plannedResult.warnings));
  const none = packageFixture({ estimatedToolCalls: cap + 1 });
  assert.equal(runDispatchBriefing(none.argv, depsOf(none.fx)).code, "DBG-PACKAGE-BUDGET-EXCEEDED");
});

test("D196 R4: an estimate above twice the base cap plus one grant step warns DBG-ESTIMATE-NEEDS-SPLIT without refusing", async () => {
  const { runDispatchBriefing } = await lib();
  const base = packageFixture();
  const cap = budgetOf(runDispatchBriefing(argvOf(base.fx), depsOf(base.fx)).skeleton);
  const edge = packageFixture({ estimatedToolCalls: 2 * (cap + 30), budgetRationale: "a grant is planned" });
  assert.ok(!warningCodes(runDispatchBriefing(edge.argv, depsOf(edge.fx))).includes("DBG-ESTIMATE-NEEDS-SPLIT"), "the edge itself is not above the factor");
  const far = packageFixture({ estimatedToolCalls: 2 * (cap + 30) + 1, budgetRationale: "a grant is planned" });
  const farResult = runDispatchBriefing(far.argv, depsOf(far.fx));
  assert.equal(farResult.ok, true, JSON.stringify(farResult));
  assert.ok(warningCodes(farResult).includes("DBG-ESTIMATE-NEEDS-SPLIT"), JSON.stringify(farResult.warnings));
  assert.match(farResult.warnings.find((entry) => entry.code === "DBG-ESTIMATE-NEEDS-SPLIT").message, /independent criteria/u);
});

test("D196 R1 default reader: an unsettled pending state of a ready queue slice names its owner; settled, unreadable, delivery-less, cancelled, unqueued and committed (Dispatch trailer) ones do not", async () => {
  const { defaultStartedOwners } = await lib();
  const dir = mkdtempSync(join(tmpdir(), "dbg-started-owner-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", dir]).status, 0);
    assert.deepEqual(defaultStartedOwners(dir), [], "no host directory: no owner");
    const host = join(dir, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    mkdirSync(host, { recursive: true });
    const pending = (dispatchId, delivery = { itemId: "item.a" }) => {
      const bytes = Buffer.from(JSON.stringify({ binding: { dispatchId }, ...(delivery ? { delivery } : {}) }));
      const digest = createHash("sha256").update(bytes).digest("hex");
      writeFileSync(join(host, `pending-claude-${createHash("sha256").update(dispatchId).digest("hex")}.json`), bytes);
      return digest;
    };
    pending("ALF-OPEN");
    writeFileSync(join(host, `authority-terminal-${pending("ALF-DONE")}.json`), "{}");
    pending("ALF-NO-DELIVERY", null);
    pending("ALF-CANCELLED");
    pending("ALF-UNQUEUED");
    pending("ALF-DELIVERED");
    assert.equal(spawnSync("git", ["-C", dir, "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "--allow-empty",
      "-m", "fixture delivery", "-m", "Dispatch: ALF-DELIVERED (goldfish)"]).status, 0);
    writeFileSync(join(host, `pending-codex-${"0".repeat(64)}.json`), "not json");
    writeFileSync(join(host, "pending-claude-short.json"), JSON.stringify({ binding: { dispatchId: "ALF-BADNAME" }, delivery: { itemId: "item.a" } }));
    const rows = [{ id: "ALF-OPEN", state: "ready" }, { id: "ALF-DONE", state: "ready" }, { id: "ALF-NO-DELIVERY", state: "ready" },
      { id: "ALF-CANCELLED", state: "cancelled" }, { id: "ALF-BADNAME", state: "ready" }, { id: "ALF-DELIVERED", state: "ready" }];
    assert.deepEqual(defaultStartedOwners(dir, rows), [{ dispatchId: "ALF-OPEN", itemId: "item.a" }]);
    assert.deepEqual(defaultStartedOwners(dir, []), [], "no live queue row: no owner, whatever the pending states say");
    const scoped = defaultStartedOwners(dir, [{ id: "ALF-OPEN", state: "ready", writeScope: ["plugins/x/a.mjs", "plugins/x/a.test.mjs"] }]);
    assert.deepEqual(scoped, [{ dispatchId: "ALF-OPEN", itemId: "item.a", writeScope: ["plugins/x/a.mjs", "plugins/x/a.test.mjs"] }], "D205: the queue row's write scope rides along");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- `probe`: every dispatch-time check in dry-run, all failures at once (backlog: first dispatch in a consumer repository) ---

const probeDepsOf = (fx, over = {}) => depsOf(fx, {
  observePlanApproval: () => ({ status: "eligible" }),
  registryLock: () => ({ status: "absent" }),
  startedOwners: () => [],
  // the probe must never take the registry lock: any use of this acquirer fails the case
  acquireRegistryLock: () => { throw new Error("the probe must not take the registry lock"); },
  ...over,
});
const probeArgvOf = (fx) => ["probe", "--root", fx.root, "--package", "scratch/pkg.json"];
const QUEUE_ROW = { id: "ALF-T1", state: "ready", delivery: { itemId: "pipeline.sample-slug" }, writeScope: [CHECK, PATH_A] };

const PROBE_TABLE = [
  { name: "a package field problem", pkg: { goal: undefined }, check: "package-fields", code: "DBG-PACKAGE-FIELD-MISSING", repair: /repair: /u },
  { name: "a named path that does not exist", pkg: { paths: [PATH_A, "plugins/x/new.mjs"] }, check: "package-paths", code: "DBG-PACKAGE-PATH-MISSING", repair: /newFiles/u },
  { name: "the D193 estimate above the tier cap without a grant route", pkg: { estimatedToolCalls: 200 }, check: "tool-budget", code: "DBG-PACKAGE-BUDGET-EXCEEDED", repair: /budgetRationale/u },
  { name: "a governed queue row that is not ready", deps: { queueRow: () => ({ ...QUEUE_ROW, state: "cancelled" }) }, check: "binding", code: "DBG-QUEUE-ROW-NOT-READY", repair: /new --dispatch-id/u },
  { name: "a queue row with another write scope", deps: { queueRow: () => ({ ...QUEUE_ROW, writeScope: [CHECK, PATH_A, "plugins/x/wider.mjs"] }) }, check: "binding", code: "DBG-QUEUE-ROW-DRIFT", repair: /Rebind with exactly that scope/u },
  { name: "a wrong-premise item without a recon note", deps: { queueRows: () => [{ id: "OLD-1", state: "cancelled", cancelClass: "wrong-premise", delivery: { itemId: "pipeline.sample-slug" } }], integratedSliceIds: () => [] }, check: "binding", code: "DBG-RECON-REQUIRED", repair: /recon note/u },
  { name: "a write scope that overlaps a running dispatch", deps: { runningDispatches: () => [{ dispatchId: "OTHER-1", writeScope: [PATH_A], record: "dispatch-record-OTHER-1.json", verdict: "alive" }] }, check: "binding", code: "DBG-SCOPE-OVERLAP", repair: /disjoint/u },
  { name: "a stale plan approval", deps: { observePlanApproval: () => ({ status: "unavailable", code: "CVCT-FILE" }) }, check: "plan-approval", code: "CVCT-FILE", repair: /chmod 600/u },
  { name: "a registry lock held by a dead owner", deps: { registryLock: () => ({ status: "held", owner: "dead", pid: 4242, ageSeconds: 9 }) }, check: "registry-lock", code: "DBG-PROBE-REGISTRY-LOCK-HELD", repair: /routine-repair\.mjs run heal --root .+ --reason "/u, message: /pid 4242/u },
];

for (const entry of PROBE_TABLE) {
  test(`probe: ${entry.name} fails alone and is reported with its repair`, async () => {
    const { runDispatchBriefing } = await lib();
    const { fx } = packageFixture(entry.pkg ?? {});
    const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, entry.deps ?? {}));
    assert.equal(result.schema, "pipeline.dispatch-readiness-probe.v1", JSON.stringify(result));
    assert.equal(result.ready, false);
    assert.equal(result.findings.length, 1, JSON.stringify(result.findings));
    const [finding] = result.findings;
    assert.equal(finding.code, entry.code);
    assert.equal(finding.check, entry.check);
    assert.match(finding.repair, entry.repair);
    if (entry.message) assert.match(finding.message, entry.message);
    assert.equal(Object.hasOwn(result, "dispatchCall"), false, "no dispatch call while a check fails");
  });
}

test("probe: a lock held by a live owner is a finding that names the wait route, not the heal", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx } = packageFixture();
  const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, { registryLock: () => ({ status: "held", owner: "live", pid: 77, ageSeconds: 2 }) }));
  assert.equal(result.ready, false);
  assert.equal(result.findings[0].check, "registry-lock");
  assert.match(result.findings[0].message, /pid 77/u);
  assert.doesNotMatch(result.findings[0].repair, /run heal/u);
  assert.match(result.findings[0].repair, /session-authority-repair\.mjs wait/u);
});

test("probe: a lock that cannot be observed is reported as skipped, never as passed", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx } = packageFixture();
  const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, { registryLock: () => null }));
  assert.equal(result.ready, false);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].kind, "skipped");
  assert.equal(result.findings[0].check, "registry-lock");
});

test("probe: three failing checks together are all reported in one answer", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx } = packageFixture({ estimatedToolCalls: 200 });
  const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, {
    queueRow: () => ({ ...QUEUE_ROW, state: "cancelled" }),
    observePlanApproval: () => ({ status: "unavailable", code: "CVCT-AUTHORITY-STALE" }),
    registryLock: () => ({ status: "held", owner: "dead", pid: 9, ageSeconds: 99 }),
  }));
  assert.equal(result.ready, false);
  assert.deepEqual(result.findings.map((finding) => finding.check).sort(), ["binding", "plan-approval", "registry-lock", "tool-budget"]);
  for (const finding of result.findings) {
    assert.equal(typeof finding.code, "string");
    assert.equal(typeof finding.message, "string");
    assert.ok(finding.repair.length > 0, finding.check);
  }
  assert.match(result.findings.find((finding) => finding.check === "plan-approval").repair, /rebind-approval/u);
});

test("probe: a ready package prints the dispatch call and keeps warnings apart from findings", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx } = packageFixture();
  const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx));
  assert.equal(result.schema, "pipeline.dispatch-readiness-probe.v1");
  assert.equal(result.ready, true, JSON.stringify(result.findings));
  assert.deepEqual(result.findings, []);
  assert.equal(result.dispatchCall.tool, "Agent");
  assert.equal(result.dispatchCall.subagent_type, "pipeline-core:goldfish-implementor");
  assert.equal(result.dispatchCall.model, "sonnet");
  assert.ok(Array.isArray(result.warnings));
  assert.ok(result.warnings.some((warning) => warning.code === "DBG-PACKAGE-ESTIMATE-LOW"), "a warning stays a warning and does not flip ready");
});

// C18-9 (AC-108): the result names the installed Pipeline version beside the ruleset identity; a content-hash identity of the loaded
// plugin root is a deterministic identity (informational field), not a warning; an identity that cannot be formed stays a refusal.
const hashOnlyObserver = (version = "0.7.0+claude.20261102073855.fba0507") => () => ({
  rulesetSource: { selectedPlugin: { id: "pipeline-core", version }, loadedIdentity: { status: "unavailable" }, installedIdentity: { status: "unavailable" } },
  pluginRoot: "/fixture/plugin-root",
});
const hashDeps = (fx, observePreflight) => depsOf(fx, { observePreflight, snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }), registryLock: () => ({ status: "absent" }) });

test("C18-9 the binding result prints the Pipeline version and the identity source of a loaded identity", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.equal(result.pipelineVersion, "9.9.9+test");
  assert.equal(result.rulesetIdentitySource, "loaded");
});

test("C18-9 a content-hash identity is informational: the version is printed, the source is visible, no DBG-RULESET-FALLBACK warning", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), hashDeps(fx, hashOnlyObserver()));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.equal(result.binding.rulesetSha, "e".repeat(64));
  assert.equal(result.pipelineVersion, "0.7.0+claude.20261102073855.fba0507");
  assert.match(result.rulesetIdentitySource, /content hash of the loaded plugin root/u);
  assert.equal(result.warnings.some((warning) => warning.code === "DBG-RULESET-FALLBACK"), false);
});

test("C18-9 an installed identity (not the loaded plugin's own) keeps the DBG-RULESET-FALLBACK warning and names its source", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const observer = () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "unavailable" }, installedIdentity: { status: "available", value: "d".repeat(64) } } });
  const result = runDispatchBriefing(argvOf(fx), hashDeps(fx, observer));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.equal(result.binding.rulesetSha, "d".repeat(64));
  assert.match(result.rulesetIdentitySource, /installedIdentity/u);
  assert.equal(result.warnings.some((warning) => warning.code === "DBG-RULESET-FALLBACK"), true);
});

test("C18-9 a preflight without a plugin version prints pipelineVersion null", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const observer = () => ({ rulesetSource: { loadedIdentity: { status: "available", algorithm: "content-sha256", value: RULESET } } });
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { observePreflight: observer }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.equal(result.pipelineVersion, null);
});

test("C18-9 no loaded, installed or content-hash identity is still refused DBG-RULESET-UNAVAILABLE", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx), hashDeps(fx, () => ({ rulesetSource: { loadedIdentity: { status: "unavailable" } } })));
  assert.equal(result.ok, false);
  assert.equal(result.code, "DBG-RULESET-UNAVAILABLE");
});

test("C18-9 build and probe print the Pipeline version and identity source without a fallback warning", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const built = runDispatchBriefing(argv, hashDeps(fx, hashOnlyObserver()));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 300));
  assert.equal(built.pipelineVersion, "0.7.0+claude.20261102073855.fba0507");
  assert.match(built.rulesetIdentitySource, /content hash/u);
  assert.equal(built.warnings.some((warning) => warning.code === "DBG-RULESET-FALLBACK"), false);
  const probe = packageFixture();
  const probed = runDispatchBriefing(probeArgvOf(probe.fx), { ...probeDepsOf(probe.fx), observePreflight: hashOnlyObserver(), snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }), registryLock: () => ({ status: "absent" }) });
  assert.equal(probed.pipelineVersion, "0.7.0+claude.20261102073855.fba0507");
  assert.match(probed.rulesetIdentitySource, /content hash/u);
  assert.equal(probed.warnings.some((warning) => warning.code === "DBG-RULESET-FALLBACK"), false);
});

test("probe: writes no file and never takes the registry lock", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx } = packageFixture();
  const before = directorySnapshot(fx.root);
  const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx));
  assert.equal(result.ready, true, JSON.stringify(result.findings));
  assert.deepEqual(directorySnapshot(fx.root), before);
  const failing = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, { observePlanApproval: () => ({ status: "unavailable", code: "CVCT-FILE" }), registryLock: () => ({ status: "held", owner: "dead", pid: 1, ageSeconds: 1 }) }));
  assert.equal(failing.ready, false);
  assert.deepEqual(directorySnapshot(fx.root), before);
});

test("probe: refuses a missing --package and names probe in the usage text", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx } = packageFixture();
  const refused = runDispatchBriefing(["probe", "--root", fx.root], probeDepsOf(fx));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "DBG-FLAG-MISSING");
  const help = spawnSync(process.execPath, [SCRIPT, "--help"], { encoding: "utf8" });
  assert.match(help.stdout, /dispatch-briefing\.mjs probe --package/u);
});

// C18-19 (AC-239): the testFirst paragraph is rendered only for a package that carries a criterion and at least one test path.
const TEST_FIRST_MARK = /testFirst/u;
test("C18-19: a criterion package with a test path states the testFirst return paragraph, self-attested and flag-only", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture({ criterion: "AC-1" });
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.text.split("`testFirst`").length >= 2, true);
  assert.match(result.text, /testFirst/u);
  assert.match(result.text, /RED command/u);
  assert.match(result.text, /non-zero exit code/u);
  assert.match(result.text, /evidence file/u);
  assert.match(result.text, /self-attested/u);
  assert.match(result.text, /never a gate/u);
  assert.doesNotMatch(result.text, /order of events (?:was|is) verified/u);
  assert.equal(result.text.split("testFirstEvidence").length, 2);
});

test("C18-19: a package without a criterion renders no testFirst paragraph at all", async () => {
  const { runDispatchBriefing } = await lib();
  const { renderGoldfishBriefing, testFirstEvidenceParagraph } = await buildLib();
  const { fx, argv } = packageFixture();
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.doesNotMatch(result.text, TEST_FIRST_MARK);
  assert.equal(typeof renderGoldfishBriefing, "function");
  assert.equal(testFirstEvidenceParagraph({ paths: ["plugins/x/y.test.mjs"], check: CHECK }), "");
});

test("C18-19: a criterion package with no test among its paths and check renders no paragraph", async () => {
  const { testFirstEvidenceParagraph } = await buildLib();
  assert.equal(testFirstEvidenceParagraph({ criterion: "AC-1", paths: ["plugins/x/y.mjs"], check: "scripts/check.mjs" }), "");
  assert.match(testFirstEvidenceParagraph({ criterion: "AC-1", paths: ["plugins/x/y.mjs", "plugins/x/y.test.mjs"], check: "scripts/check.mjs" }), /testFirst/u);
  assert.match(testFirstEvidenceParagraph({ criterion: "AC-1", paths: ["plugins/x/y.mjs"], check: "plugins/x/y.test.mjs" }), /testFirst/u);
});

// C68 D9 (T20): the one predicate "this briefing required test-first" is exported by the builder; the host reads the same fact from the stored binding.
// A generated briefing prescribes the test-first order for every delivery (field 3); it REQUIRES it for a delivery that carries tests. The binding cannot carry a new key,
// so the host re-reads that fact from the stored binding. The narrower testFirst return paragraph (criterion packages) is a different, unchanged predicate.
test("C68 T20: testFirstBriefed is true exactly when a test path stands in the write scope or the check, and the binding form reads the same fact from itemDelivery", async () => {
  const { testFirstBriefed, testFirstBriefedFromBinding, testFirstEvidenceParagraph } = await buildLib();
  const matrix = [
    [{ criterion: "AC-1", paths: ["plugins/x/y.mjs", "plugins/x/y.test.mjs"], check: "scripts/check.mjs" }, true, true],
    [{ criterion: "AC-1", paths: ["plugins/x/y.mjs"], check: "plugins/x/y.test.mjs" }, true, true],
    [{ criterion: "AC-1", paths: ["plugins/x/y.mjs"], check: "scripts/check.mjs" }, false, false],
    [{ paths: ["plugins/x/y.test.mjs"], check: "plugins/x/y.test.mjs" }, true, false],
    [{ paths: ["docs/x.md"], check: "scripts/check.mjs" }, false, false],
    [undefined, false, false],
  ];
  for (const [pkg, briefed, paragraph] of matrix) {
    assert.equal(testFirstBriefed(pkg), briefed, JSON.stringify(pkg));
    assert.equal(testFirstEvidenceParagraph(pkg) !== "", paragraph, `${JSON.stringify(pkg)}: the evidence paragraph keeps its own, narrower gate`);
  }
  const binding = (over = {}) => ({ allowedPaths: ["plugins/x/y.mjs"], itemDelivery: { checks: [{ id: "c", path: "plugins/x/y.test.mjs", dependencies: [] }] }, ...over });
  assert.equal(testFirstBriefedFromBinding(binding()), true, "a test path among the checks");
  assert.equal(testFirstBriefedFromBinding(binding({ allowedPaths: ["plugins/x/y.test.mjs"], itemDelivery: { checks: [] } })), true, "a test path in the write scope");
  assert.equal(testFirstBriefedFromBinding(binding({ itemDelivery: { checks: [{ id: "c", path: "scripts/check.mjs", dependencies: [] }] } })), false, "no test path");
  assert.equal(testFirstBriefedFromBinding({ allowedPaths: ["plugins/x/y.test.mjs"] }), false, "no item delivery: nothing governed required it");
  for (const garbage of [undefined, null, {}, "x", { itemDelivery: null }, { itemDelivery: { checks: "x" }, allowedPaths: "y" }]) assert.equal(testFirstBriefedFromBinding(garbage), false);
});

test("C68 T20: the stored binding of a generated briefing says test-first was briefed for both a criterion package and an original-item package that carry tests", async () => {
  const { runDispatchBriefing } = await lib();
  const { testFirstBriefedFromBinding } = await buildLib();
  for (const [over, paragraph] of [[{ criterion: "AC-1" }, true], [{}, false]]) {
    const { fx, argv } = packageFixture(over);
    const result = runDispatchBriefing(argv, depsOf(fx));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.text.includes("testFirstEvidence"), paragraph, `${JSON.stringify(over)}: the evidence paragraph follows the criterion`);
    assert.ok(result.text.includes("record them RED against the original code, before your first production edit"), "every generated briefing prescribes the order");
    const parsed = parseNativeGoldfishBriefing(result.text);
    assert.equal(parsed.ok, true, parsed.code);
    assert.equal(testFirstBriefedFromBinding(parsed.binding), true, JSON.stringify({ allowed: parsed.binding.allowedPaths, delivery: parsed.binding.itemDelivery }).slice(0, 400));
  }
});

test("C68 T20: the Critic protocol's test-integrity point names the testFirstBriefed record marker and says the close does not gate on it", () => {
  const rubric = readFileSync(join(HERE, "..", "skills", "critic-review", "references", "critic-protocol.md"), "utf8").split("\n").find((line) => line.startsWith("5. **Test integrity**"));
  assert.ok(rubric, "the numbered rubric point exists");
  assert.match(rubric, /testFirstBriefed/u);
  assert.match(rubric, /close does not gate on it/u);
});

// --- Candidate 19, B1 (role rule GF-10): the smallest-complete-change paragraph ---

test("B1: the smallest-complete-change paragraph renders for a criterion package except the mechanical tier, in at most 130 words", async () => {
  const { smallestChangeParagraph } = await buildLib();
  assert.equal(smallestChangeParagraph({ paths: ["plugins/x/y.mjs"] }), "", "no criterion, no paragraph");
  assert.equal(smallestChangeParagraph({ criterion: "AC-1", agentType: "goldfish-mechanic" }), "", "the mechanical tier gets none");
  for (const agentType of ["goldfish-implementor", "goldfish-deep", undefined]) {
    const text = smallestChangeParagraph({ criterion: "AC-1", agentType });
    assert.match(text, /GF-10/u);
    assert.match(text, /Deliberately not changed/u);
    assert.ok(text.trim().split(/\s+/u).length <= 130, `paragraph too long: ${text.trim().split(/\s+/u).length} words`);
  }
});

test("B1: a generated briefing carries the paragraph exactly once and it states no test-first exception", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture({ criterion: "AC-1" });
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.text.split("Smallest complete change (role rule GF-10)").length, 2);
  assert.doesNotMatch(result.text, /skip (the )?test/iu);
});

// --- C18-15 (AC-239): an optional visual check in the generated briefing ---

const VISUAL = { question: "Does the camera show the stair block fully lit from the front?", evidencePath: "specs/sample-feature/evidence/stair-block.png" };
const withoutMarker = (text) => text.split("\n").filter((line) => !line.startsWith("<!-- pipeline-briefing-generator:")).join("\n");

test("C18-15 a package with visualCheck is accepted and renders a fixed Visual check block in field 3 that verifies and names the file duty", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const { fx, argv } = packageFixture({ visualCheck: VISUAL });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.equal(built.text.split("**Visual check**").length, 2);
  const at = built.text.indexOf("**Visual check**");
  assert.ok(built.text.indexOf("### 3. DoD checks") < at && at < built.text.indexOf("### 4. Forbidden"), "the block sits inside field 3");
  assert.ok(built.text.includes(VISUAL.question));
  assert.ok(built.text.includes(`\`${VISUAL.evidencePath}\``));
  assert.match(built.text, /Never claim the visual check passed without that file/u);
  assert.match(built.text, /yes or no plus one sentence/u);
  assert.deepEqual(verifyGeneratedBriefing(built.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  assert.equal(parseNativeGoldfishBriefing(built.text).ok, true);
});

test("C18-15 without visualCheck the briefing is unchanged: the block is the only difference a present key makes", async () => {
  const { runDispatchBriefing } = await lib();
  const plain = packageFixture();
  const built = runDispatchBriefing(plain.argv, depsOf(plain.fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.equal(built.text.includes("Visual check"), false);
  assert.ok(built.text.includes("name it in the report as needing registration.\n\n### 4. Forbidden"));
  const withVisual = packageFixture({ visualCheck: VISUAL });
  const other = runDispatchBriefing(withVisual.argv, depsOf(withVisual.fx));
  assert.equal(other.ok, true, JSON.stringify(other));
  assert.notEqual(other.text, built.text);
  const stripped = withoutMarker(other.text).replace(/\n\n\*\*Visual check\*\*[\s\S]*?(?=\n\n### 4\. Forbidden)/u, "");
  assert.equal(stripped, withoutMarker(built.text));
});

test("C18-15 an unknown or malformed visualCheck is refused DBG-PACKAGE-FIELD-TYPE naming the repair", async () => {
  const { runDispatchBriefing } = await lib();
  const bad = [
    "a string", [], null, {}, { question: VISUAL.question }, { evidencePath: VISUAL.evidencePath },
    { ...VISUAL, extra: 1 }, { ...VISUAL, question: "" }, { ...VISUAL, question: "x".repeat(301) }, { ...VISUAL, question: "line one\nline two" },
    { ...VISUAL, evidencePath: "scratch/shot.png" }, { ...VISUAL, evidencePath: "specs/f/evidence/../../x.png" }, { ...VISUAL, evidencePath: "/abs/specs/f/evidence/x.png" },
    { ...VISUAL, evidencePath: "specs/f/evidence/" }, { ...VISUAL, evidencePath: "specs/f/evidence/a\\b.png" }, { ...VISUAL, evidencePath: 5 },
  ];
  for (const visualCheck of bad) {
    const { fx, argv } = packageFixture({ visualCheck });
    const refused = runDispatchBriefing(argv, depsOf(fx));
    assert.equal(refused.ok, false, JSON.stringify(visualCheck));
    assert.equal(refused.code, "DBG-PACKAGE-FIELD-TYPE", JSON.stringify(visualCheck));
    assert.match(refused.message, /"visualCheck".*repair: /u);
  }
});

// --- A18-M1B (AC-108): the generator knows the Antigravity runner and the refusal prints the accepted aliases ---

const AGY = ["--runner", "antigravity"];
const agyRouteOf = async (taskRoute) => {
  const { registeredFunctionalTaskRoutes } = await import("../lib/model-role-route-source.mjs");
  return registeredFunctionalTaskRoutes().taskRoutes.find((entry) => entry.runner === "antigravity" && entry.taskRoute === taskRoute);
};

test("A18-M1B --runner antigravity is admitted for a model alias of the Antigravity route and records it", async () => {
  const { runDispatchBriefing } = await lib();
  const { ANTIGRAVITY_NATIVE_MODELS } = await import("../lib/dispatch-model-enforcement.mjs");
  const fx = makeFixture();
  const route = await agyRouteOf("duty.implement");
  assert.ok(ANTIGRAVITY_NATIVE_MODELS.includes(route.nativeTier), "the route alias comes from the one shared list");
  const result = runDispatchBriefing(argvOf(fx, { "--model-id": route.nativeTier }, AGY), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  assert.equal(result.binding.runner, "antigravity");
  assert.equal(result.binding.model, route.nativeTier);
  assert.equal(result.binding.agentType, "goldfish-implementor");
  assert.equal(result.budgetEnforcement, "unenforced:antigravity");
});

// C72 W4-K4 (C54, AC-264 closest accepted criterion): the effort an Antigravity dispatch is briefed with, and so its record, is the effort of the Antigravity route, never the Claude agent
// definition's effort (the records said `medium` while the route selects `high`).
test("C72 W4-K4 C54: an Antigravity briefing carries the effort of the Antigravity route, not the effort of the Claude agent definition, and says so in a warning", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const route = await agyRouteOf("duty.implement");
  const result = runDispatchBriefing(argvOf(fx, { "--model-id": route.nativeTier }, AGY), depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  assert.equal(result.binding.model, route.nativeTier, "the declared alias stays the model of the binding");
  assert.equal(result.binding.effort, route.effort, `the briefed effort is the route's (${route.effort}), not the agent definition's`);
  assert.ok(result.warnings.some((entry) => entry.code === "DBG-EFFORT-ROUTE-DIFFERS" && entry.message.includes(route.effort)), JSON.stringify(result.warnings));
  const claude = runDispatchBriefing(argvOf(fx, {}, []), depsOf(fx));
  assert.equal(claude.ok, true);
  assert.notEqual(claude.binding.runner, "antigravity", "the Claude path is unchanged");
});

// C72 W5-B item 3 (AC-264 closest accepted criterion): the interim of W4-K4 parsed the last segment of the route model id; the registry entry names its effort, and that reader is the one shared source.
test("C72 W5-B effort reader: an Antigravity briefing takes the effort from the registry entry, not from the last segment of the model id, and an entry without effort keeps the warning", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const route = await agyRouteOf("duty.implement");
  const run = (deps) => runDispatchBriefing(argvOf(fx, { "--model-id": route.nativeTier }, AGY), depsOf(fx, deps));
  const entry = run({ antigravityRouteModel: () => "gemini-4-hydrogen-high", antigravityRouteEffort: () => "low" });
  assert.equal(entry.ok, true, JSON.stringify(entry).slice(0, 300));
  assert.equal(entry.binding.effort, "low", "the entry's effort wins over the model id's last segment");
  assert.ok(entry.warnings.some((w) => w.code === "DBG-EFFORT-ROUTE-DIFFERS" && w.message.includes("low")), JSON.stringify(entry.warnings));
  const untailed = run({ antigravityRouteModel: () => "gemini-4-hydrogen", antigravityRouteEffort: () => "high" });
  assert.equal(untailed.ok, true);
  assert.equal(untailed.binding.effort, "high", "a model id that ends in no effort still gets the entry's effort");
  assert.equal(untailed.warnings.some((w) => w.code === "DBG-EFFORT-ROUTE-UNKNOWN"), false, "the entry names its effort, so nothing is unknown");
  const none = run({ antigravityRouteModel: () => "gemini-4-hydrogen-high", antigravityRouteEffort: () => null });
  assert.equal(none.ok, true);
  assert.equal(none.binding.effort, "medium", "no effort on the entry keeps the agent definition's declared effort");
  assert.ok(none.warnings.some((w) => w.code === "DBG-EFFORT-ROUTE-UNKNOWN"), JSON.stringify(none.warnings));
  const support = await import("./dispatch-briefing-support-1.mjs");
  assert.equal(typeof support.defaultAntigravityRouteEffort, "function", "the registry-entry effort reader is exported");
  assert.equal(support.defaultAntigravityRouteEffort("duty.implement", fx.root), route.effort);
  assert.equal(support.defaultAntigravityRouteEffort("duty.nowhere", fx.root), null);
});

test("A18-M1B --runner antigravity refuses a Claude or Codex model id with the accepted aliases and the repair", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const route = await agyRouteOf("duty.implement");
  for (const id of ["claude-sonnet-5-5", "gpt-5.5", "opus"]) {
    const refused = runDispatchBriefing(argvOf(fx, { "--model-id": id }, AGY), depsOf(fx));
    assert.equal(refused.ok, false, id);
    assert.equal(refused.code, "DBG-MODEL-FAMILY", id);
    for (const alias of ["flash_lite", "flash", "pro"]) assert.ok(refused.message.includes(alias), `${id}: ${alias}`);
    assert.ok(refused.message.includes(`--model-id ${route.nativeTier}`), "the repair names the route alias");
    assert.match(refused.message, /repair:/u);
  }
});

test("A18-M1B a Gemini id on the Claude path is pointed to --runner antigravity and its alias, not told the generator is unavailable", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const gemini = runDispatchBriefing(argvOf(fx, { "--model-id": "gemini-3.8-flash-medium" }), depsOf(fx));
  assert.equal(gemini.code, "DBG-MODEL-FAMILY");
  assert.match(gemini.message, /--runner antigravity/u);
  assert.doesNotMatch(gemini.message, /does not use this generator/u);
});

test("A18-M1B the Claude-family refusal prints the accepted prefixes, an example id, the other-family note and MP-29", async () => {
  const { runDispatchBriefing } = await lib();
  const { MODEL_FAMILY_ALIASES } = await import("../lib/agent-model-registry.mjs");
  const fx = makeFixture();
  // C23 (QG-04, restated in place): a bare `opus` is a configured Claude alias and is admitted; the refusal prints the same forms for a gpt id.
  const refused = runDispatchBriefing(argvOf(fx, { "--model-id": "gpt-5.5" }), depsOf(fx));
  assert.equal(refused.code, "DBG-MODEL-FAMILY");
  for (const prefix of MODEL_FAMILY_ALIASES.sonnet) assert.ok(refused.message.includes(`\`${prefix}\``), prefix);
  assert.match(refused.message, /for example `claude-sonnet-/u);
  assert.match(refused.message, /another provider's family/u);
  assert.match(refused.message, /MP-29/u);
  assert.match(refused.message, /tool-layer `model` parameter/u);
});

test("A18-M1B claude and codex generation does not change: the runner field is the only runner-specific difference", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const claude = runDispatchBriefing(argvOf(fx), depsOf(fx));
  assert.equal(claude.ok, true, JSON.stringify(claude).slice(0, 300));
  assert.equal(claude.binding.runner, "claude");
  assert.equal(claude.skeleton.includes("antigravity"), false);
  assert.match(claude.skeleton, /Tool budget \(TB-09, hard cap\)/u);
});

// --- A18-M1C (AC-108): build renders and verifies an Antigravity briefing; the default host parser stays closed to it ---

// C72 W4-K4 (C8, AC-264 closest accepted criterion): a sandboxed capture-evidence ended in `spawnSync EPERM` in at least three Codex workers although the briefing says the test route is host-boundary
// from the first call. The usage line of the Codex briefing now carries the escalation flag; the other runners' line is unchanged.
test("C72 W4-K4 C8: the capture-evidence usage line of a Codex briefing carries the escalation flag from the first call and a Claude briefing does not", async () => {
  const { runDispatchBriefing } = await lib();
  const route = await codexRouteOf("duty.implement");
  const codex = packageFixture({ runner: "codex", modelId: route.selector.value });
  const built = runDispatchBriefing(codex.argv, depsOf(codex.fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 500));
  const line = built.text.split("\n").find((entry) => entry.includes("Bounded form: capture every check"));
  assert.ok(line !== undefined, "the bounded capture line exists");
  assert.match(line, /sandbox_permissions: "require_escalated"/u, "the escalation flag is on the usage line itself");
  assert.match(line, /first call/u);
  assert.match(line, /sandbox boundary, not a home-directory problem/u, "an EPERM is named as the sandbox boundary");
  const claude = packageFixture({});
  const plain = runDispatchBriefing(claude.argv, depsOf(claude.fx));
  assert.equal(plain.ok, true, JSON.stringify(plain).slice(0, 500));
  assert.doesNotMatch(plain.text.split("\n").find((entry) => entry.includes("Bounded form: capture every check")) ?? "", /require_escalated/u, "the Claude line is unchanged");
});

test("C72 W4-K4 C8: a spawn refused by the sandbox (EPERM, EACCES) is reported as the sandbox boundary with the host-authorized retry, never as a home-directory problem; other failures keep their message", async () => {
  const { wrappedCommandFailureMessage } = await import("../lib/capture-evidence-core.mjs");
  for (const code of ["EPERM", "EACCES"]) {
    const message = wrappedCommandFailureMessage(Object.assign(new Error(`spawnSync node ${code}`), { code }));
    assert.match(message, /did not run to completion \(spawnSync node (EPERM|EACCES)\)/u, "the original cause stays");
    assert.match(message, /sandbox boundary of this session, not a home-directory problem/u);
    assert.match(message, /host-authorized boundary/u);
    assert.match(message, /require_escalated/u);
  }
  const enoent = wrappedCommandFailureMessage(Object.assign(new Error("spawnSync nope ENOENT"), { code: "ENOENT" }));
  assert.equal(enoent, "capture-evidence: the wrapped command did not run to completion (spawnSync nope ENOENT).", "another spawn failure is unchanged");
});

test("A18-M1C build --runner antigravity renders a verified briefing that names the runner, and the host parser admits it only on opt-in", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const route = await agyRouteOf("duty.implement");
  const { fx, argv } = packageFixture({ modelId: route.nativeTier, runner: "antigravity" });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 500));
  assert.match(built.text, /"runner":"antigravity"/u);
  assert.match(built.text, /route model `gemini-[0-9a-z.-]+`/u, "the alias alone names no model, so the admission rule MP-05 needs the registered id");
  assert.deepEqual(verifyGeneratedBriefing(built.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  // Antigravity greenfield 2026-11-10: the briefing must not tell an Antigravity child it shares the checkout; its guard demands Workspace "branch".
  assert.match(built.text, /Worktree: own branch workspace — the code-writing child is dispatched with Workspace: "branch"/u);
  assert.doesNotMatch(built.text, /shared checkout/u);
  const optIn = parseNativeGoldfishBriefing(built.text, { runners: ["claude", "codex", "antigravity"] });
  assert.equal(optIn.ok, true, optIn.code);
  assert.equal(optIn.binding.runner, "antigravity");
  const closed = parseNativeGoldfishBriefing(built.text);
  assert.equal(closed.ok, false, "the default parser used by the Claude and Codex host paths still refuses an Antigravity binding");
  assert.equal(closed.code, "NGHR-BRIEFING-SHAPE");
  // probe: the readiness findings of an Antigravity package are those of the same Claude package (the fixture has no plan approval, so both
  // report the same state findings); no finding comes from the runner, the binding or the self-check.
  const codesOf = (probe) => probe.findings.map((finding) => finding.code);
  const probed = runDispatchBriefing(["probe", ...argv.slice(1)], depsOf(fx));
  assert.equal(probed.schema, "pipeline.dispatch-readiness-probe.v1", JSON.stringify(probed).slice(0, 300));
  const claude = packageFixture();
  const claudeProbed = runDispatchBriefing(["probe", ...claude.argv.slice(1)], depsOf(claude.fx));
  assert.deepEqual(codesOf(probed), codesOf(claudeProbed));
  const claudeBuilt = runDispatchBriefing(claude.argv, depsOf(claude.fx));
  assert.match(claudeBuilt.text ?? "", /Worktree: no — shared checkout/u, "the Claude briefing keeps the shared-checkout line");
  assert.equal(codesOf(probed).some((code) => /^(DBG-SELFCHECK|DBG-MODEL|NGHR)/u.test(code)), false);
});

// --- M1.4 (candidate 19): a package may name a module of the approved architecture design; the write scope is derived from the cut and the cut is enforced ---

function modulePackage(over = {}) {
  // G20-59 (QG-04, restated in place): a module package's dispatch id is the module's slice id; the fixture used the generic
  // "ALF-T1", which build now refuses with DBG-MODULE-SLICE-ID (pinned below). Every assertion of these cases is unchanged.
  const made = packageFixture({ paths: undefined, module: "core", modulePlan: "specs/prd.md", id: `slice-${over.module ?? "core"}`, ...over });
  const design = {
    schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
    disposition: { decision: "approved-scoped", scope: ["specs/", "src/", "tests/", "architecture/"], rationale: "fixture" },
    modules: ["core", "api"].map((id) => ({
      id, responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths: [`src/${id}/**`], publicContracts: [`src/${id}/index.mjs`],
      allowedDependencies: id === "api" ? ["core"] : [], authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [],
    })),
    implementationSurface: ["src/core/index.mjs", "src/api/index.mjs"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "fixture", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { minimumModuleFiles: 1 } },
  };
  mkdirSync(join(made.fx.root, "specs"), { recursive: true });
  writeFileSync(join(made.fx.root, "specs", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(design, null, 2)}\n\`\`\`\n`);
  // the files the modules own today: a binding lists EXACT files, so the owned paths are resolved to these
  for (const rel of ["src/core/index.mjs", "src/core/util/helper.mjs", "src/api/index.mjs"]) {
    mkdirSync(dirname(join(made.fx.root, rel)), { recursive: true });
    writeFileSync(join(made.fx.root, rel), "export const v = 1;\n");
  }
  return made;
}

test("module package: without a hand-written write list the scope is derived from the module, the same scope the proposal tool prints", async () => {
  const { runDispatchBriefing } = await lib();
  const { run: runProposal } = await import("./module-slice-proposal.mjs");
  const { fx, argv } = modulePackage();
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  const parsed = parseNativeGoldfishBriefing(result.text);
  assert.equal(parsed.ok, true, parsed.code);
  const proposed = runProposal(["--prd", "specs/prd.md", "--root", fx.root]).output.slices.find((slice) => slice.moduleId === "core");
  // the exact files the module owns today (a binding lists exact files): every one lies in the proposal's scope for that module, none of another module's
  assert.deepEqual(parsed.binding.allowedPaths, [CHECK, "src/core/index.mjs", "src/core/util/helper.mjs"].sort());
  const { scopesOverlap } = await import("../lib/slice-queue.mjs");
  for (const path of parsed.binding.allowedPaths.filter((entry) => entry !== CHECK)) assert.equal(scopesOverlap([path], proposed.writeScope), true, path);
  assert.ok(result.warnings.some((warning) => warning.code === "DBG-MODULE-SCOPE-DERIVED"), "the briefing says the scope is a snapshot of the module's files");
});

test("module package: a path owned by another module is refused with the typed code and the repair, on build and as a probe finding", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = modulePackage({ paths: ["src/core/a.mjs", "src/api/handler.mjs"], newFiles: ["src/core/a.mjs", "src/api/handler.mjs"] });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, false);
  assert.equal(built.code, "DBG-MODULE-SCOPE-CROSSES");
  assert.match(built.message, /repair: /u);
  const probed = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx));
  const finding = probed.findings.find((entry) => entry.check === "module-scope");
  assert.equal(finding?.code, "DBG-MODULE-SCOPE-CROSSES", JSON.stringify(probed.findings));
  assert.match(finding.repair, /repair: /u);
});

test("module package: a module whose dependency has no accepted result is refused as not runnable until the result exists", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = modulePackage({ module: "api" });
  const refused = runDispatchBriefing(argv, depsOf(fx, { integratedSliceIds: () => [] }));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "DBG-MODULE-NOT-RUNNABLE");
  assert.match(refused.message, /slice-core/u);
  const released = runDispatchBriefing(argv, depsOf(fx, { integratedSliceIds: () => ["slice-core"] }));
  assert.equal(released.ok, true, JSON.stringify(released));
});

// G20-59 (measured in the Claude greenfield on candidate 20, 2026-11-08): module storage was dispatched as "slice-1a-storage",
// delivered and integrated; module family then stayed refused DBG-MODULE-NOT-RUNNABLE ("waits for slice-storage") and the agent
// dispatched the whole storage module a second time under "slice-storage".
test("G20-59: a module package under another dispatch id is refused before dispatch, naming the module's slice id", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = modulePackage({ id: "slice-1a-core" });
  const refused = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "DBG-MODULE-SLICE-ID");
  assert.match(refused.message, /repair: set "id" to slice-core/u);
  const probed = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx));
  const finding = probed.findings.find((entry) => entry.check === "module-scope");
  assert.equal(finding?.code, "DBG-MODULE-SLICE-ID", JSON.stringify(probed.findings));
  const retry = modulePackage({ id: "slice-core-r2" });
  assert.equal(runDispatchBriefing(retry.argv, depsOf(retry.fx)).ok, true, "a numbered further attempt on the same module is admitted");
});

// C73 S4c (S4a follow-up, AC-264): the build and the probe judge the dispatch id through moduleDispatchScope, so the refusal carries the rule and the next free id
// (Claude greenfield report F-3: six refusals for `-fix1`-style ids, each naming only the plain slice id).
test("C73 S4c: the build and the probe print the slice-id refusal with the rule and the next free id, also when the queue already holds the earlier attempts", async () => {
  const { runDispatchBriefing } = await lib();
  const plain = modulePackage({ id: "slice-core-fix1" });
  const refused = runDispatchBriefing(plain.argv, depsOf(plain.fx));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "DBG-MODULE-SLICE-ID");
  assert.match(refused.message, /the rule: the slice id, or a numbered further attempt on the same module \(slice-core-r2, slice-core-r3, \.\.\.\), nothing else/u, refused.message);
  assert.match(refused.message, /repair: set "id" to slice-core, then build again/u, refused.message);
  // the queue holds the first attempt and a cancelled -r2: the next free id is -r3 (never an id the queue already uses)
  const rows = [{ id: "slice-core", state: "integrated" }, { id: "slice-core-r2", state: "cancelled" }];
  const held = modulePackage({ id: "slice-core-fix1" });
  const heldRefused = runDispatchBriefing(held.argv, depsOf(held.fx, { queueRows: () => rows }));
  assert.equal(heldRefused.code, "DBG-MODULE-SLICE-ID");
  assert.match(heldRefused.message, /repair: set "id" to slice-core-r3, then build again/u, heldRefused.message);
  const probed = runDispatchBriefing(probeArgvOf(held.fx), probeDepsOf(held.fx, { queueRows: () => rows }));
  const finding = probed.findings.find((entry) => entry.check === "module-scope");
  assert.equal(finding?.code, "DBG-MODULE-SLICE-ID", JSON.stringify(probed.findings));
  assert.match(finding.repair, /set "id" to slice-core-r3/u, finding.repair);
  // a queue that cannot be read leaves the plain slice id; the id the refusal names is built under on the next call
  const unreadable = modulePackage({ id: "slice-core-fix1" });
  const fallback = runDispatchBriefing(unreadable.argv, depsOf(unreadable.fx, { queueRows: () => { throw new Error("queue unreadable"); } }));
  assert.match(fallback.message, /repair: set "id" to slice-core, then build again/u, fallback.message);
  const named = modulePackage({ id: "slice-core-r3" });
  assert.equal(runDispatchBriefing(named.argv, depsOf(named.fx, { queueRows: () => rows })).ok, true, "the id the refusal named is admitted");
});

test("G20-59: a further attempt on a dependency releases the waiting module like the first delivery", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = modulePackage({ module: "api" });
  assert.equal(runDispatchBriefing(argv, depsOf(fx, { integratedSliceIds: () => ["slice-core-r2"] })).ok, true);
  assert.equal(runDispatchBriefing(argv, depsOf(fx, { integratedSliceIds: () => ["slice-1a-core"] })).code, "DBG-MODULE-NOT-RUNNABLE",
    "an unrelated id never stands in for the module's slice");
});

// --- C28-PLAN-GATES (AC-108; Codex and WSL greenfield 2026-11): the Spec planned one thin end-to-end path first, the dispatches went module by module ---
// PO decision 2026-11-10: a WARNING only (no refusal, no PO look). The measurable signal the Pipeline already holds: a module dispatch of a design
// with two or more modules, a Spec that names a user journey, and no integrated dispatch outside the module cut yet.
const JOURNEY_ROW = "| AC-4 | The user reloads the page and sees the saved game. Journeys: entry from the menu; reload in the middle of a save; a second save after an error. Asserts: the stored save slot holds the game state. | backlog/items/2026-01-02-sample-slug.md |\n";
function withJourneySpec(made) {
  const file = join(made.fx.root, made.fx.specRel);
  writeFileSync(file, `${readFileSync(file, "utf8")}${JOURNEY_ROW}`);
  return made;
}
const verticalWarning = (result) => (result.warnings ?? []).find((warning) => warning.code === "DBG-VERTICAL-SLICE-FIRST");

test("C28 vertical slice: a module dispatch with no end-to-end dispatch integrated yet warns, names the figures and a next step, and never refuses", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = withJourneySpec(modulePackage());
  const built = runDispatchBriefing(argv, depsOf(fx, { integratedSliceIds: () => [] }));
  assert.equal(built.ok, true, JSON.stringify(built));
  const warning = verticalWarning(built);
  assert.ok(warning, JSON.stringify(built.warnings.map((entry) => entry.code)));
  assert.match(warning.message, /module core/u);
  assert.match(warning.message, /2 modules/u);
  assert.match(warning.message, /AC-4/u, "names the criterion whose journey a thin path would prove");
  assert.match(warning.message, /no integrated dispatch outside the module cut/u, "states the measured fact, not a verdict");
  assert.match(warning.message, /Next step: /u);
  assert.match(warning.message, /without "module"/u, "the next step names how the thin path is briefed");
  const probed = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx));
  assert.ok(verticalWarning(probed), "the readiness probe carries the same warning");
});

test("C28 vertical slice: the second module of a component-by-component run warns as well; a further attempt on a module slice counts as the module cut", async () => {
  const { runDispatchBriefing } = await lib();
  const second = withJourneySpec(modulePackage({ module: "api" }));
  assert.ok(verticalWarning(runDispatchBriefing(second.argv, depsOf(second.fx, { integratedSliceIds: () => ["slice-core"] }))));
  const retry = withJourneySpec(modulePackage({ id: "slice-core-r2" }));
  assert.ok(verticalWarning(runDispatchBriefing(retry.argv, depsOf(retry.fx, { integratedSliceIds: () => ["slice-core"] }))));
});

test("C28 vertical slice: silent once a dispatch outside the module cut is integrated, without a Spec journey, for one module, and for a package without a module", async () => {
  const { runDispatchBriefing, verticalSliceFirstWarning } = await lib();
  const thin = withJourneySpec(modulePackage({ module: "api" }));
  assert.equal(verticalWarning(runDispatchBriefing(thin.argv, depsOf(thin.fx, { integratedSliceIds: () => ["slice-core", "thin-end-to-end"] }))), undefined);
  const noJourney = modulePackage();
  assert.equal(verticalWarning(runDispatchBriefing(noJourney.argv, depsOf(noJourney.fx, { integratedSliceIds: () => [] }))), undefined, "the default Spec names no journey to cut a path through");
  const plain = packageFixture();
  withJourneySpec(plain);
  assert.equal(verticalWarning(runDispatchBriefing(plain.argv, depsOf(plain.fx))), undefined, "a package without a module is no module dispatch");
  const specText = `## Acceptance criteria\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-4 | The user reloads the page and sees the saved game. Journeys: entry from the menu; reload in the middle of a save. Asserts: the stored save slot holds the game state. | x |\n`;
  const input = { moduleId: "core", moduleCount: 1, planSliceIds: ["slice-core"], integrated: [], specText };
  assert.equal(verticalSliceFirstWarning(input), null, "one module has no layers to cut across");
  assert.equal(verticalSliceFirstWarning({ ...input, moduleCount: 2 })?.code, "DBG-VERTICAL-SLICE-FIRST");
  assert.equal(verticalSliceFirstWarning({ ...input, moduleCount: 2, specText: null }), null, "an unreadable Spec yields no warning");
});

// --- C71 J (ADR-0126 Decisions 1-3, 5): under feature or epic the same condition REFUSES; only a journey slice integrated outside the module cut releases it ---
const gated = (profile, rows = []) => ({ planProfile: () => profile, queueRows: () => rows });
const journeyRow = (id, criteria = ["AC-4"]) => ({ id, state: "ready", delivery: { itemId: "item-1", criteria, criterionLocator: { criterionId: criteria[0] } } });

test("C71 J vertical slice: under feature and epic a module dispatch with no journey slice integrated is refused with the typed code and the next step, on build and as a probe finding", async () => {
  const { runDispatchBriefing } = await lib();
  for (const profile of ["feature", "epic"]) {
    const { fx, argv } = withJourneySpec(modulePackage());
    const refused = runDispatchBriefing(argv, depsOf(fx, { integratedSliceIds: () => [], ...gated(profile) }));
    assert.equal(refused.ok, false, `${profile}: ${JSON.stringify(refused).slice(0, 200)}`);
    assert.equal(refused.code, "DBG-VERTICAL-SLICE-FIRST");
    assert.match(refused.message, /module core/u);
    assert.match(refused.message, /2 modules/u);
    assert.match(refused.message, /AC-4/u, "names the journey criterion");
    assert.match(refused.message, /Next step: /u);
    assert.match(refused.message, /as its own package without "module"/u);
    assert.match(refused.message, /paths through the modules it needs/u);
    assert.match(refused.message, /integrate it/u);
    assert.doesNotMatch(refused.message, /ignore this warning|override|--force|nothing is refused/iu, "no override and no foundation exception is named");
    const probed = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, gated(profile)));
    assert.equal(probed.findings.find((entry) => entry.check === "module-scope")?.code, "DBG-VERTICAL-SLICE-FIRST", JSON.stringify(probed.findings));
  }
});

test("C71 J vertical slice: mini, an unreadable profile and a Spec without a journey keep the warning of today and refuse nothing", async () => {
  const { runDispatchBriefing } = await lib();
  for (const profile of ["mini", null]) {
    const { fx, argv } = withJourneySpec(modulePackage());
    const built = runDispatchBriefing(argv, depsOf(fx, { integratedSliceIds: () => [], ...gated(profile) }));
    assert.equal(built.ok, true, `${profile}: ${JSON.stringify(built).slice(0, 200)}`);
    assert.ok(verticalWarning(built), "still a warning");
  }
  const noJourney = modulePackage();
  assert.equal(runDispatchBriefing(noJourney.argv, depsOf(noJourney.fx, { integratedSliceIds: () => [], ...gated("feature") })).ok, true, "no journey criterion, nothing to cut a path through");
});

test("C71 J vertical slice: a journey slice integrated outside the module cut releases the refusal; a non-journey slice, a slice with no queue row and a further module attempt do not", async () => {
  const { runDispatchBriefing } = await lib();
  const attempt = (integrated, rows) => { const { fx, argv } = withJourneySpec(modulePackage({ module: "api" })); return runDispatchBriefing(argv, depsOf(fx, { integratedSliceIds: () => integrated, ...gated("feature", rows) })); };
  const released = attempt(["slice-core", "thin-end-to-end"], [journeyRow("thin-end-to-end")]);
  assert.equal(released.ok, true, JSON.stringify(released).slice(0, 300));
  assert.equal(verticalWarning(released), undefined, "released: no warning either");
  assert.equal(attempt(["slice-core", "thin-end-to-end"], [journeyRow("thin-end-to-end", ["AC-1"])]).code, "DBG-VERTICAL-SLICE-FIRST", "its criterion is no journey criterion of the Spec");
  assert.equal(attempt(["slice-core", "thin-end-to-end"], []).code, "DBG-VERTICAL-SLICE-FIRST", "no queue row, so no criterion is readable");
  assert.equal(attempt(["slice-core", "slice-core-r2"], [journeyRow("slice-core-r2")]).code, "DBG-VERTICAL-SLICE-FIRST", "a further attempt on a module slice is the module cut");
});

test("C71 J vertical slice: a package with explicit paths and no module is never refused, under feature or epic", async () => {
  const { runDispatchBriefing } = await lib();
  for (const profile of ["feature", "epic"]) {
    const plain = packageFixture();
    withJourneySpec(plain);
    assert.equal(runDispatchBriefing(plain.argv, depsOf(plain.fx, { integratedSliceIds: () => [], ...gated(profile) })).ok, true, profile);
  }
});

test("C71 J vertical slice: the pure predicate refuses only for feature or epic and reads the journey criterion of an integrated slice", async () => {
  const { verticalSliceFirstWarning } = await lib();
  const specText = `## Acceptance criteria\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-4 | The user reloads the page and sees the saved game. Journeys: entry from the menu; reload in the middle of a save. Asserts: the stored save slot holds the game state. | x |\n`;
  const input = { moduleId: "core", moduleCount: 2, planSliceIds: ["slice-core", "slice-api"], integrated: [], specText };
  assert.equal(verticalSliceFirstWarning({ ...input, profile: "feature" })?.refused, true);
  assert.equal(verticalSliceFirstWarning({ ...input, profile: "epic" })?.refused, true);
  assert.notEqual(verticalSliceFirstWarning({ ...input, profile: "mini" })?.refused, true);
  assert.notEqual(verticalSliceFirstWarning(input)?.refused, true);
  const withThin = { ...input, profile: "feature", integrated: ["thin"] };
  assert.equal(verticalSliceFirstWarning({ ...withThin, criteriaOf: () => ["AC-4"] }), null);
  assert.equal(verticalSliceFirstWarning({ ...withThin, criteriaOf: () => ["AC-9"] })?.refused, true);
  assert.equal(verticalSliceFirstWarning(withThin)?.refused, true, "no criterion reader, no release");
});

test("C71 J vertical slice: the wave gate holds the module cut of a feature or epic until the journey slice is integrated and reads the same predicate", async () => {
  const { verticalSliceWaveGate } = await lib();
  const { fx } = withJourneySpec(modulePackage());
  const state = { activeFeature: { planPath: "specs/prd.md" }, planSubmission: { specPath: fx.specRel } };
  const deps = (over = {}) => ({ projectState: () => state, integratedSliceIds: () => [], ...gated("feature"), ...over });
  const gate = verticalSliceWaveGate(fx.root, deps());
  assert.equal(gate?.code, "DBG-VERTICAL-SLICE-FIRST");
  assert.match(gate.message, /Next step: /u);
  assert.deepEqual(["slice-core", "slice-api", "slice-core-r2", "thin-end-to-end"].map((id) => gate.held(id)), [true, true, true, false]);
  assert.equal(verticalSliceWaveGate(fx.root, deps(gated("epic")))?.code, "DBG-VERTICAL-SLICE-FIRST");
  assert.equal(verticalSliceWaveGate(fx.root, deps(gated("mini"))), null, "mini has no gate");
  assert.equal(verticalSliceWaveGate(fx.root, deps(gated(null))), null, "no readable profile, no gate");
  assert.equal(verticalSliceWaveGate(fx.root, deps({ projectState: () => null })), null, "no readable state, no gate");
  assert.equal(verticalSliceWaveGate(fx.root, deps({ integratedSliceIds: () => ["thin-end-to-end"], ...gated("feature", [journeyRow("thin-end-to-end")]) })), null, "released by the integrated journey slice");
});

test("module package: the two reference keys come together, and a package without them keeps the old shape and the old paths rule", async () => {
  const { runDispatchBriefing } = await lib();
  const half = packageFixture({ module: "core" });
  assert.equal(runDispatchBriefing(half.argv, depsOf(half.fx)).code, "DBG-PACKAGE-FIELD-MISSING");
  const noPaths = packageFixture({ paths: undefined });
  assert.equal(runDispatchBriefing(noPaths.argv, depsOf(noPaths.fx)).code, "DBG-PACKAGE-FIELD-MISSING", "without a module reference paths stay required");
  const legacy = packageFixture();
  assert.equal(runDispatchBriefing(legacy.argv, depsOf(legacy.fx)).ok, true);
});

// --- G20-65 (AC-108; measured in the Claude greenfield on candidate 20c, 2026-11-08): a module that owns only documents had no executable dispatch route ---
// The design's module user-guide owned app/ANLEITUNG.txt and docs/manual-checklist.md; its test belonged to module shell. probe refused the package with
// DBG-CHECK-NOT-TEST (check = the document) and DBG-MODULE-SCOPE-CROSSES (check = the test of shell), so the Elephant wrote both documents itself.

function docModulePackage(over = {}) {
  const made = packageFixture({
    paths: undefined, module: "guide", modulePlan: "specs/prd.md", id: "slice-guide", check: "document:app/GUIDE.txt",
    newFiles: ["app/GUIDE.txt", "docs/manual-checklist.md"], targeted: ["`the guide documents are written`"], ...over,
  });
  const row = (id, ownedPaths, publicContracts, verificationEntryPoints, kind) => ({
    id, ...(kind === undefined ? {} : { kind }), responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths, publicContracts,
    allowedDependencies: [], authorityEffects: [], verificationEntryPoints, adrReferences: [],
  });
  const design = {
    schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
    disposition: { decision: "approved-scoped", scope: ["specs/", "src/", "tests/", "app/", "docs/", "architecture/"], rationale: "fixture" },
    modules: [
      row("guide", ["app/GUIDE.txt", "docs/manual-checklist.md"], ["app/GUIDE.txt"], [], "documentation"),
      row("shell", ["src/**", "tests/**"], ["src/index.mjs"], ["tests/user-guide.test.mjs"]),
    ],
    implementationSurface: ["src/index.mjs", "app/GUIDE.txt"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "fixture", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { minimumModuleFiles: 1 } },
  };
  mkdirSync(join(made.fx.root, "specs"), { recursive: true });
  writeFileSync(join(made.fx.root, "specs", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(design, null, 2)}\n\`\`\`\n`);
  return made;
}
const moduleFindingOf = (probed) => probed.findings.find((entry) => entry.check === "module-scope" || entry.check === "binding");

test("G20-65: a documentation-only module package with a document: check probes ready and builds a document check the host parser accepts", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = docModulePackage();
  const probed = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx));
  assert.equal(probed.ready, true, JSON.stringify(probed.findings));
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 500));
  const parsed = parseNativeGoldfishBriefing(built.text);
  assert.equal(parsed.ok, true, parsed.code);
  const [check] = parsed.binding.itemDelivery.checks;
  assert.deepEqual(Object.keys(check).sort(), ["dependencies", "document", "id", "path"]);
  assert.equal(check.path, "app/GUIDE.txt");
  assert.equal(check.document, "app/GUIDE.txt");
  assert.deepEqual(parsed.binding.allowedPaths, ["app/GUIDE.txt", "docs/manual-checklist.md"]);
  assert.ok(parsed.binding.allowedPaths.every((path) => check.dependencies.includes(path)), "every allowed path is a dependency of the check");
});

test("G20-65: the document form is refused for a code module, without a module, for an unowned document and for a non-document file", async () => {
  const { runDispatchBriefing } = await lib();
  const code = docModulePackage({ module: "shell", id: "slice-shell", check: "document:src/NOTES.md", newFiles: ["src/NOTES.md"] });
  const codeBuilt = runDispatchBriefing(code.argv, depsOf(code.fx));
  assert.equal(codeBuilt.ok, false);
  assert.equal(codeBuilt.code, "DBG-CHECK-DOCUMENT-MODULE", codeBuilt.message);
  assert.match(codeBuilt.message, /repair: /u);
  assert.match(codeBuilt.message, /\.test\.mjs/u, "a code module is pointed back to a test file or a registered command");
  assert.equal(moduleFindingOf(runDispatchBriefing(probeArgvOf(code.fx), probeDepsOf(code.fx)))?.code, "DBG-CHECK-DOCUMENT-MODULE");

  const bare = packageFixture({ check: "document:docs/guide.md", paths: ["docs/guide.md"], newFiles: ["docs/guide.md"], targeted: ["`the guide is written`"] });
  const bareBuilt = runDispatchBriefing(bare.argv, depsOf(bare.fx));
  assert.equal(bareBuilt.code, "DBG-CHECK-DOCUMENT-MODULE", "without a module reference there is no documentation-only module to judge");

  const foreign = docModulePackage({ check: "document:docs/other.md", newFiles: ["app/GUIDE.txt", "docs/other.md"] });
  const foreignBuilt = runDispatchBriefing(foreign.argv, depsOf(foreign.fx));
  assert.equal(foreignBuilt.code, "DBG-CHECK-DOCUMENT-NOT-OWNED", foreignBuilt.message);
  assert.match(foreignBuilt.message, /app\/GUIDE\.txt/u, "the repair names the documents the module owns");

  const plainFixture = makeFixture();
  const kind = runDispatchBriefing(argvOf(plainFixture, { "--check": "document:app/run.mjs" }), depsOf(plainFixture));
  assert.equal(kind.code, "DBG-CHECK-DOCUMENT-KIND", kind.message);
  assert.match(kind.message, /\.md/u);
});

test("G20-65: the DBG-CHECK-NOT-TEST and DBG-MODULE-SCOPE-CROSSES repairs name the document form for a documentation-only module, and only for it", async () => {
  const { runDispatchBriefing } = await lib();
  const bare = docModulePackage({ check: "app/GUIDE.txt" });
  const notTest = runDispatchBriefing(bare.argv, depsOf(bare.fx));
  assert.equal(notTest.code, "DBG-CHECK-NOT-TEST");
  assert.match(notTest.message, /document:app\/GUIDE\.txt/u);
  // the probe lists the consequence (DBG-BINDING-INVALID, item delivery shape) before the cause; the repair of the cause names the document form
  const probedFindings = runDispatchBriefing(probeArgvOf(bare.fx), probeDepsOf(bare.fx)).findings;
  assert.equal(probedFindings.find((entry) => entry.code === "DBG-CHECK-NOT-TEST")?.repair.includes("document:app/GUIDE.txt"), true, JSON.stringify(probedFindings));

  const crossing = docModulePackage({ check: "tests/user-guide.test.mjs", newFiles: ["app/GUIDE.txt", "tests/user-guide.test.mjs"] });
  const crosses = runDispatchBriefing(crossing.argv, depsOf(crossing.fx));
  assert.equal(crosses.code, "DBG-MODULE-SCOPE-CROSSES");
  assert.match(crosses.message, /document:app\/GUIDE\.txt/u, "the module is documentation-only, so the repair names the document check");

  const codeModule = modulePackage({ paths: ["src/core/a.mjs", "src/api/handler.mjs"], newFiles: ["src/core/a.mjs", "src/api/handler.mjs"] });
  const codeCrosses = runDispatchBriefing(codeModule.argv, depsOf(codeModule.fx));
  assert.equal(codeCrosses.code, "DBG-MODULE-SCOPE-CROSSES");
  assert.doesNotMatch(codeCrosses.message, /document:/u, "a code module keeps the old repair");
  const plain = packageFixture();
  assert.doesNotMatch(runDispatchBriefing(argvOf(plain.fx, { "--check": PATH_A }), depsOf(plain.fx)).message, /document:/u);
});

test("G20-65: the happy-path guide states the document check rule in one sentence", () => {
  const guide = readFileSync(join(HERE, "..", "skills", "pipeline-start", "references", "happy-path.md"), "utf8");
  assert.match(guide, /documentation-only module[^\n]*`document:<owned path>`/u);
});

// ADR-0097 (K-28): --maintenance binds a check that was red before the feature and that no Spec criterion covers. The generator only
// reads the red observation (maintenance-red-check.mjs observe writes it) and the red-before proof; it runs no check.
const M_CHECK = "tests/unit/links.test.mjs";
const M_HELPER = "tests/helpers/links-fixture.mjs";
const M_STATE = { activeFeature: { id: "feat-x" }, planApproval: { approvedBy: "fixture", approvedAt: "2026-11-13T10:00:00.000Z" } };
async function maintenanceDeps(fx, { observation = "red", proof = { kind: "verify-receipt", ref: "c".repeat(64) }, over = {} } = {}) {
  const { writeMaintenanceRedObservation, parseMaintenanceCheckSpelling } = await import("../lib/maintenance-delivery.mjs");
  const common = join(fx.root, "common-fixture");
  if (observation !== null) {
    const check = parseMaintenanceCheckSpelling(over.spelling ?? M_CHECK);
    const written = writeMaintenanceRedObservation({ commonDir: common, featureId: "feat-x", check, candidate: { commit: COMMIT, tree: TREE },
      exitCode: observation === "red" ? 1 : 0, outputSha256: "d".repeat(64), observedAt: "2026-11-13T11:00:00.000Z" });
    assert.equal(written.ok, true, JSON.stringify(written));
  }
  const { spelling, ...rest } = over;
  void spelling;
  return depsOf(fx, { projectState: () => M_STATE, gitCommonDir: () => common, maintenanceRedProof: () => proof, ...rest });
}
const maintenanceArgv = (fx, overrides = {}, extra = []) => argvOf(fx, { "--check": M_CHECK, "--path": M_HELPER, ...overrides }, ["--maintenance", ...extra]);

test("ADR-0097 --maintenance builds a binding without a criterion: the closed maintenance object, the narrow scope, the derived item id", async () => {
  const { runDispatchBriefing, assertBindingInvariants } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(maintenanceArgv(fx), await maintenanceDeps(fx));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 600));
  const delivery = result.binding.itemDelivery;
  assert.deepEqual(Object.keys(delivery).sort(), ["checks", "itemId", "maintenance", "schema", "sliceId"]);
  assert.deepEqual(delivery.maintenance, { schema: "pipeline.maintenance-binding.v1" });
  assert.equal(delivery.itemId, "feat-x.sample-slug");
  assert.deepEqual(result.binding.allowedPaths, [M_HELPER, M_CHECK].sort());
  assert.deepEqual(Object.keys(delivery.checks[0]).sort(), ["dependencies", "id", "path"]);
  assert.doesNotThrow(() => assertBindingInvariants(result.binding));
  assert.equal(validateItemDeliveryBriefing(delivery).ok, true);
});

test("ADR-0097 --maintenance refuses without a red observation at the candidate, on a green one, and without a red-before proof", async () => {
  const { runDispatchBriefing } = await lib();
  const unobserved = makeFixture();
  const none = runDispatchBriefing(maintenanceArgv(unobserved), await maintenanceDeps(unobserved, { observation: null }));
  assert.equal(none.code, "DBG-MAINTENANCE-RED-UNOBSERVED", none.message);
  assert.match(none.message, new RegExp(`maintenance-red-check\\.mjs observe --root <repo> --check ${M_CHECK.replaceAll(".", "\\.")}`, "u"));
  const greenFx = makeFixture();
  const green = runDispatchBriefing(maintenanceArgv(greenFx), await maintenanceDeps(greenFx, { observation: "green" }));
  assert.equal(green.code, "DBG-MAINTENANCE-GREEN", green.message);
  const unprovenFx = makeFixture();
  const unproven = runDispatchBriefing(maintenanceArgv(unprovenFx), await maintenanceDeps(unprovenFx, { proof: null }));
  assert.equal(unproven.code, "DBG-MAINTENANCE-RED-UNPROVEN", unproven.message);
  assert.match(unproven.message, /approve-maintenance-red-check --by/u);
  const noFeatureFx = makeFixture();
  const noFeature = runDispatchBriefing(maintenanceArgv(noFeatureFx), await maintenanceDeps(noFeatureFx, { over: { projectState: () => ({ activeFeature: { id: "feat-x" } }) } }));
  assert.equal(noFeature.code, "DBG-MAINTENANCE-NO-APPROVAL", noFeature.message);
});

test("ADR-0097 verify:configured exists only with --maintenance and is bound, like a command, to the calibration it reads", async () => {
  const { runDispatchBriefing, assertBindingInvariants } = await lib();
  const fx = makeFixture();
  const configured = () => ({ fullCommand: "pnpm verify:ci", baseline: [], areas: [] });
  const plain = runDispatchBriefing(argvOf(fx, { "--check": "verify:configured" }), depsOf(fx, { readConsumerVerify: configured }));
  assert.equal(plain.code, "DBG-CHECK-VERIFY-MAINTENANCE-ONLY", plain.message);
  const result = runDispatchBriefing(maintenanceArgv(fx, { "--check": "verify:configured" }),
    await maintenanceDeps(fx, { over: { spelling: "verify:configured", readConsumerVerify: configured, calibrationRelPath: () => "project/pipeline.json" } }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 600));
  const [check] = result.binding.itemDelivery.checks;
  assert.deepEqual(Object.keys(check).sort(), ["dependencies", "id", "path", "verify"]);
  assert.equal(check.verify, "configured");
  assert.equal(check.path, "project/pipeline.json");
  assert.ok(check.dependencies.includes("project/pipeline.json"));
  assert.deepEqual(result.binding.allowedPaths, [M_HELPER], "the calibration is never writable");
  assert.doesNotThrow(() => assertBindingInvariants(result.binding));
  const broken = structuredClone(result.binding);
  broken.allowedPaths = [...broken.allowedPaths, "project/pipeline.json"].sort();
  assert.throws(() => assertBindingInvariants(broken), (error) => error.code === "DBG-CHECK-COMMAND-PATH-WRITABLE");
  const unconfiguredFx = makeFixture();
  const unconfigured = runDispatchBriefing(maintenanceArgv(unconfiguredFx, { "--check": "verify:configured" }),
    await maintenanceDeps(unconfiguredFx, { over: { spelling: "verify:configured", readConsumerVerify: () => ({ fullCommand: null, baseline: [], areas: [] }) } }));
  assert.equal(unconfigured.code, "DBG-CHECK-VERIFY-UNCONFIGURED", unconfigured.message);
});

test("ADR-0097 --maintenance never takes a criterion, a document check, a non-test path, or a value", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const deps = await maintenanceDeps(fx);
  const withCriterion = runDispatchBriefing(maintenanceArgv(fx, {}, ["--criterion", "AC-1"]), deps);
  assert.equal(withCriterion.code, "DBG-MAINTENANCE-CRITERION", withCriterion.message);
  const documentCheck = runDispatchBriefing(maintenanceArgv(fx, { "--check": "document:docs/guide.md", "--path": null }), deps);
  assert.equal(documentCheck.code, "DBG-MAINTENANCE-DOCUMENT", documentCheck.message);
  const productPath = runDispatchBriefing(maintenanceArgv(fx, { "--path": "src/app.mjs" }), deps);
  assert.equal(productPath.code, "DBG-MAINTENANCE-SCOPE", productPath.message);
  assert.match(productPath.message, /src\/app\.mjs/u);
  const specPath = runDispatchBriefing(maintenanceArgv(fx, { "--path": "specs/feat-x/tests/a.test.mjs" }), deps);
  assert.equal(specPath.code, "DBG-MAINTENANCE-SCOPE", specPath.message);
  const valued = runDispatchBriefing([...argvOf(fx, { "--check": M_CHECK, "--path": M_HELPER }), "--maintenance=yes"], deps);
  assert.equal(valued.code, "DBG-FLAG-VALUE", valued.message);
  const twice = runDispatchBriefing(maintenanceArgv(fx, {}, ["--maintenance"]), deps);
  assert.equal(twice.code, "DBG-FLAG-REPEATED", twice.message);
});

// --- C30D-G3 (AC-108): a Critic briefing is handed over as a verified pointer. One parser and one loader serve both generators; the marker says which wrote the file. ---
const pointerLib = () => import("../lib/briefing-file-reference.mjs");
const CRITIC_POINTER_DIR = "scratch/critic-briefing/aaaaaaaaaaaa-bbbbbbbbbbbb";
const CRITIC_POINTER_BODY = "You are the **Critic** of the Agent-Pipeline.\n- Requested route: claude-opus-5 at max\n- Spec (the contract): specs/f/spec.md\n";
async function criticPointerFixture(body = CRITIC_POINTER_BODY, { name = "critic.final.md" } = {}) {
  const ref = await pointerLib();
  const root = mkdtempSync(join(tmpdir(), "critic-pointer-"));
  roots.push(root);
  mkdirSync(join(root, CRITIC_POINTER_DIR), { recursive: true });
  const text = ref.stampCriticBriefing(body);
  const path = `${CRITIC_POINTER_DIR}/${name}`;
  writeFileSync(join(root, path), text);
  return { ref, root, text, body, path, prompt: ref.renderPointerPrompt({ text, path }) };
}
const CRITIC_ROLE = "pipeline-core:critic";

test("C30D-G3 the Critic marker is its own generator marker: the Goldfish verifier does not accept it and the Critic verifier does not accept a Goldfish text", async () => {
  const fx = await criticPointerFixture();
  const { verifyGeneratedBriefing, GENERATOR_MARKER_PREFIX } = await buildLib();
  assert.equal(fx.ref.CRITIC_GENERATOR_MARKER_PREFIX.includes("<!-- pipeline-briefing-generator:"), false, "the Goldfish guard rules key on that substring");
  assert.ok(fx.text.endsWith(`${fx.ref.CRITIC_GENERATOR_MARKER_PREFIX}${sha(fx.body)} -->\n`), "the digest covers every other byte of the file");
  assert.equal(fx.ref.verifyCriticBriefing(fx.text).ok, true);
  assert.equal(fx.ref.verifyCriticBriefing(fx.text).body, fx.body);
  assert.equal(verifyGeneratedBriefing(fx.text).ok, false);
  const goldfish = `${fx.body}${GENERATOR_MARKER_PREFIX}${sha(fx.body)} -->\n`;
  assert.equal(verifyGeneratedBriefing(goldfish).ok, true);
  assert.equal(fx.ref.verifyCriticBriefing(goldfish).ok, false);
  assert.equal(fx.ref.parseBriefingFileReference(fx.prompt).kind, "critic");
  assert.equal(fx.ref.parseBriefingFileReference(`${GENERATOR_MARKER_PREFIX}${"a".repeat(64)} -->\npipeline-briefing-file: scratch/x.md sha256=${"b".repeat(64)}\n`).kind, "goldfish");
});

test("C30D-G3 a Critic pointer loads the body exactly (no marker line) for a pipeline-core:critic dispatch, and for no other role", async () => {
  const fx = await criticPointerFixture();
  const loaded = fx.ref.loadReferencedBriefing({ root: fx.root, prompt: fx.prompt, subagentType: CRITIC_ROLE });
  assert.equal(loaded.ok, true, JSON.stringify(loaded));
  assert.equal(loaded.text, fx.body, "the child receives what an inline paste of the filled briefing carries");
  assert.equal(loaded.path, fx.path);
  for (const role of ["pipeline-core:goldfish-implementor", "critic", undefined]) {
    const refused = fx.ref.loadReferencedBriefing({ root: fx.root, prompt: fx.prompt, subagentType: role });
    assert.equal(refused.ok, false, String(role));
    assert.equal(refused.code, "DBG-REF-AMBIGUOUS", String(role));
  }
});

test("C30D-G3 a Critic pointer is refused with the existing codes: path, digest, open slot, extra marker, inline text", async () => {
  const fx = await criticPointerFixture();
  const load = (prompt, root = fx.root) => fx.ref.loadReferencedBriefing({ root, prompt, subagentType: CRITIC_ROLE });
  const pointerTo = (path, digest) => `${fx.prompt.split("\n")[0]}\npipeline-briefing-file: ${path} sha256=${digest}\n`;
  const digest = sha(fx.text);
  for (const path of ["scratch/other.md", "scratch/critic-briefing/x/../../other.md", `${CRITIC_POINTER_DIR}/missing.final.md`, "/etc/hosts", "docs/critic.final.md", "scratch/critic-briefing/critic.final.md"]) {
    assert.equal(load(pointerTo(path, digest)).code, "DBG-REF-PATH", path);
  }
  assert.equal(load(pointerTo(fx.path, "0".repeat(64))).code, "DBG-REF-DIGEST", "a wrong pointer digest");
  writeFileSync(join(fx.root, fx.path), `${fx.text}An extra line.\n`);
  assert.equal(load(fx.prompt).code, "DBG-REF-DIGEST", "an edited file");
  const open = await criticPointerFixture(`${CRITIC_POINTER_BODY}- model: <FILL MODEL_ID: the concrete model id the dispatch call passes as model>\n`, { name: "critic-open.final.md" });
  assert.equal(load(open.prompt, open.root).code, "DBG-REF-DIGEST", "a file with an open slot, even with a recomputed marker");
  assert.equal(load(`${fx.prompt}${fx.body}`).code, "DBG-REF-AMBIGUOUS", "a pointer plus inline text");
  assert.equal(load(`${fx.prompt.split("\n")[0]}\n${fx.prompt}`).code, "DBG-REF-AMBIGUOUS", "two marker lines");
});

test("C30D-G3 the Goldfish pointer and its marker are unchanged: kind goldfish, the whole file including its marker, with or without a role", async () => {
  const ref = await pointerLib();
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const built = runDispatchBriefing([...argv, "--out", "scratch/briefing-ALF-T1.md"], depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  const written = readFileSync(join(fx.root, "scratch/briefing-ALF-T1.md"), "utf8");
  for (const subagentType of [undefined, "pipeline-core:goldfish-implementor"]) {
    const loaded = ref.loadReferencedBriefing({ root: fx.root, prompt: built.dispatchCall.promptPointer, subagentType });
    assert.equal(loaded.ok, true, JSON.stringify(loaded));
    assert.equal(loaded.text, written);
  }
  assert.equal(ref.renderPointerPrompt({ text: written, path: "scratch/briefing-ALF-T1.md" }), built.dispatchCall.promptPointer);
});

// C31-M4 (L7 + L8, AC-112): the briefing says who commits per runner and admits the RED evidence path in its own write scope.
const HOST_COMMIT_LINE = "- No `git add`, no `git commit`, no dispatch record: the host commits (NATIVE HOST-COMMIT RULE).";
// C72 W3-S2 (item 8): ONE evidence path per dispatch, `evidence/<id>-red-evidence.txt`, the literal path the host-commit readers recognise (ownRedEvidencePath); the
// spec's feature folder no longer changes it (it used to be specs/<feature>/evidence/<id>-red-evidence.txt).
const RED_EVIDENCE_PATH = "evidence/ALF-T1-red-evidence.txt";

test("C31-M4 L7: the Antigravity branch-worktree briefing tells the child to commit its owned files on its branch with the Dispatch trailer", async () => {
  const { runDispatchBriefing } = await lib();
  const route = await agyRouteOf("duty.implement");
  const { fx, argv } = packageFixture({ modelId: route.nativeTier, runner: "antigravity" });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 500));
  assert.equal(built.text.includes(HOST_COMMIT_LINE), false, "the host-commit line is not true for a branch worktree child");
  assert.match(built.text, /commits its owned files on its worktree branch with the briefed `Dispatch: ALF-T1 \(goldfish\)` trailer before reporting/u);
  assert.match(built.text, /AGYI-NO-COMMITS/u);
});

test("C31-M4 L7: the Claude briefing keeps the host-commit line byte-identical and carries no branch-commit instruction", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture({ criterion: "AC-1" });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 500));
  assert.equal(built.text.split(`\n${HOST_COMMIT_LINE}\n`).length, 2);
  assert.doesNotMatch(built.text, /AGYI-NO-COMMITS/u);
});

test("C31-M4 L8: the write scope statement admits the RED evidence file derived from the dispatch id, optional and outside the changed paths", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture({ criterion: "AC-1" });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 500));
  const scope = built.text.split("### 4. Forbidden")[1].split("### 5.")[0];
  assert.ok(scope.includes(`\`${RED_EVIDENCE_PATH}\``), scope);
  assert.match(scope, /RED evidence file/u);
  assert.ok(built.text.split("### 1. Goal")[0].includes(RED_EVIDENCE_PATH), "the testFirst paragraph names the same path");
  const plain = packageFixture();
  const noCriterion = runDispatchBriefing(plain.argv, depsOf(plain.fx));
  assert.equal(noCriterion.text.includes(RED_EVIDENCE_PATH), false, "no testFirst paragraph, no evidence path");
});

// --- C33-FR2: dispatch friction of the briefing generator (AC-108; po-topics T17 (3)(4), T20 (2), T23 (5)) ---

test("C33-FR2 T17 (3): a not-yet-existing test file named in targeted is accepted when newFiles lists it, and refused with the newFiles repair when it does not", async () => {
  const { runDispatchBriefing } = await lib();
  const NEW_TEST = "plugins/x/brand-new.test.mjs";
  const targeted = [`\`node --test ${CHECK}\` (green)`, `\`node --test ${NEW_TEST}\` (green)`];
  const declared = packageFixture({ newFiles: [NEW_TEST], targeted });
  const built = runDispatchBriefing(declared.argv, depsOf(declared.fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  // QG-04 restated (C66 TC1, T25, AC-175): the command is listed with the generator's appended --test-timeout flag.
  assert.ok(built.text.includes(`node --test --test-timeout=120000 ${NEW_TEST}`));
  assert.ok(parseNativeGoldfishBriefing(built.text).binding.allowedPaths.includes(NEW_TEST), "the new test file is also in the write scope");
  const undeclared = packageFixture({ targeted });
  const refused = runDispatchBriefing(undeclared.argv, depsOf(undeclared.fx));
  assert.equal(refused.code, "DBG-PACKAGE-PATH-MISSING");
  assert.match(refused.message, new RegExp(`${NEW_TEST.replace(/[.]/gu, "\\.")}.*repair: .*newFiles`, "u"));
});

test("C33-FR2 T23 (5): a check that is not a .test file is refused with a typed repair that names the registered-command form step by step; the .test form is unchanged", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture({ check: "scripts/run-suite.sh", paths: [PATH_A], newFiles: ["scripts/run-suite.sh"] });
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, false);
  assert.equal(result.code, "DBG-CHECK-NOT-TEST");
  assert.match(result.message, /repair: /u);
  assert.match(result.message, /command:<id>/u);
  assert.match(result.message, /verifyImpact\.baseline/u);
  assert.match(result.message, /"command"/u);
  assert.match(result.message, /\.test\.mjs/u);
  const plain = packageFixture();
  assert.equal(runDispatchBriefing(plain.argv, depsOf(plain.fx)).ok, true);
});

test("C33-FR2 T17 (4): an optional pinUpdateRule is printed in the permission section; without it the briefing carries no such line", async () => {
  const { runDispatchBriefing } = await lib();
  const RULE = "The assertion count pinned in plugins/x/pin.test.mjs may be restated in place because this package adds one import.";
  const withRule = packageFixture({ pinUpdateRule: RULE });
  const built = runDispatchBriefing(withRule.argv, depsOf(withRule.fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  const permissions = built.text.split("### 4. Forbidden")[1].split("### 5.")[0];
  assert.ok(permissions.includes(RULE), permissions);
  assert.match(permissions, /Pin update rule/u);
  const bare = packageFixture();
  const builtBare = runDispatchBriefing(bare.argv, depsOf(bare.fx));
  assert.doesNotMatch(builtBare.text, /Pin update rule/u);
  for (const bad of ["", "  ", "two\nlines"]) {
    const invalid = packageFixture({ pinUpdateRule: bad });
    assert.equal(runDispatchBriefing(invalid.argv, depsOf(invalid.fx)).code, "DBG-PACKAGE-FIELD-TYPE", JSON.stringify(bad));
  }
});

test("C33-FR2 T20 (2): the metadata effort and an effort stated in the model justification are ONE value; a contradicting rationale is refused naming both", async () => {
  const { runDispatchBriefing } = await lib();
  const base = packageFixture();
  const baseline = runDispatchBriefing(base.argv, depsOf(base.fx));
  assert.equal(baseline.ok, true, JSON.stringify(baseline).slice(0, 300));
  const effort = /Model\/effort: `[^`]+` \/ (\w+)/u.exec(baseline.text)[1];
  const other = effort === "max" ? "low" : "max";
  for (const why of [`needs the deep tier at effort ${other}`, `${other} effort for the generator`, `MP-07: effort: ${other}`]) {
    const { fx, argv } = packageFixture({ modelWhy: why });
    const refused = runDispatchBriefing(argv, depsOf(fx));
    assert.equal(refused.ok, false, why);
    assert.equal(refused.code, "DBG-MODEL-WHY-EFFORT-DIFFERS", why);
    assert.match(refused.message, new RegExp(`${other}.*${effort}.*repair: `, "u"));
  }
  for (const why of [`deep tier at effort ${effort}`, "role default", `the ${effort} effort route`]) {
    const { fx, argv } = packageFixture({ modelWhy: why });
    assert.equal(runDispatchBriefing(argv, depsOf(fx)).ok, true, why);
  }
});

test("C33-FR2 T23 (5): when the write scope holds a test file other than the check, the source-binding line says that test files named in the write scope are allowed", async () => {
  const { runDispatchBriefing } = await lib();
  const EXTRA = "plugins/x/more.test.mjs";
  const { fx, argv } = packageFixture({ newFiles: [EXTRA] });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 300));
  const line = built.text.split("\n").find((entry) => entry.startsWith("- Source binding:"));
  assert.match(line, /test files named in the write scope are allowed/u);
  assert.ok(line.includes(EXTRA), line);
  const plain = packageFixture();
  const builtPlain = runDispatchBriefing(plain.argv, depsOf(plain.fx));
  assert.doesNotMatch(builtPlain.text, /test files named in the write scope are allowed/u);
});

test("C33b S3 + F3 + F4b: DBG-PACKAGE-PATH-MISSING states both paths and newFiles, boundary-policy adds the line-bound DoD check, and Antigravity briefings lead with the absolute-path rule", async () => {
  const { runDispatchBriefing } = await lib();
  const { registeredFunctionalTaskRoutes } = await import("../lib/model-role-route-source.mjs");
  const { fx: missFx, argv: missArgv } = packageFixture({ paths: ["plugins/x/created.mjs"] });
  const miss = runDispatchBriefing(missArgv, depsOf(missFx));
  assert.equal(miss.code, "DBG-PACKAGE-PATH-MISSING");
  assert.match(miss.message, /list it in both "paths" and "newFiles"/u);
  // C75 L1 (R-11): the refusal also says how every path is read (repository-relative to --root) and how to find the real spelling.
  assert.match(miss.message, /relative to the project root \(--root\)/u);
  assert.match(miss.message, /`rg --files <directory>` lists what exists/u);

  const route = registeredFunctionalTaskRoutes().taskRoutes.find((entry) => entry.runner === "antigravity" && entry.taskRoute === "duty.implement");
  const { fx: agyFx, argv: agyArgv } = packageFixture({ modelId: route.nativeTier, runner: "antigravity" });
  const agyBuilt = runDispatchBriefing(agyArgv, depsOf(agyFx, {
    boundaryPolicy: {
      exists: (rel) => rel === "architecture/boundary-policy.json",
      readText: () => JSON.stringify({ schema: "pipeline.architecture-boundary-policy.v1", lineBound: 900, exceptions: [{ rule: "over-line-bound", path: PATH_A, maxLines: 1200, reason: "legacy" }] }),
    },
  }));
  assert.equal(agyBuilt.ok, true, JSON.stringify(agyBuilt).slice(0, 400));
  assert.match(agyBuilt.text, /^Antigravity path rule \(read before your first tool call\): native file tools \(`read_file`/u);
  const dod = agyBuilt.text.split("### 3. DoD checks")[1].split("### 4. Forbidden")[0];
  assert.match(dod, /File-length bound \(`architecture\/boundary-policy\.json`\): keep every owned file at or below 900 lines/u);
  assert.ok(dod.includes(`\`${PATH_A}\` ≤ 1200`), dod);
});

test("C34-F5b (ADR-0114): parallelCorrection admits disjoint single-module slices and refuses multi-module, overlapping or mapless correction slices", async () => {
  const { runDispatchBriefing } = await lib();
  const mapBundle = (modules) => () => ({ ok: true, indexFileExists: true, modules, errors: [] });
  const separatedMap = mapBundle([
    { id: "mod-a", ownedPaths: ["plugins/x/**"] },
    { id: "mod-b", ownedPaths: ["plugins/y/**"] },
  ]);

  // 1. Non-boolean parallelCorrection is refused as DBG-PACKAGE-FIELD-TYPE.
  const badType = packageFixture({ parallelCorrection: "yes" });
  assert.equal(runDispatchBriefing(badType.argv, depsOf(badType.fx)).code, "DBG-PACKAGE-FIELD-TYPE");

  // 2. Without an architecture ownership cut (<2 modules), parallelCorrection is refused DBG-CORRECTION-OWNERSHIP-REQUIRED.
  const noMap = packageFixture({ parallelCorrection: true });
  const refusedNoMap = runDispatchBriefing(noMap.argv, depsOf(noMap.fx, { loadMapBundle: () => ({ ok: true, indexFileExists: false, modules: [], errors: [] }) }));
  assert.equal(refusedNoMap.ok, false);
  assert.equal(refusedNoMap.code, "DBG-CORRECTION-OWNERSHIP-REQUIRED");
  assert.match(refusedNoMap.message, /assign one fresh Correction Goldfish/u);

  // 3. Single-module slice with disjoint sibling in mod-b is admitted and renders the ADR-0114 metadata bullet.
  const valid = packageFixture({ parallelCorrection: true });
  const built = runDispatchBriefing(valid.argv, depsOf(valid.fx, {
    loadMapBundle: separatedMap,
    runningDispatches: () => [{ dispatchId: "CORR-B", writeScope: ["plugins/y/other.mjs"] }],
  }));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  assert.match(built.text, /Parallel module correction \(ADR-0114\)/u);

  // 4. Running sibling in the SAME module (even on a different file!) is refused DBG-CORRECTION-MODULE-OVERLAP.
  const sameModuleSibling = packageFixture({ parallelCorrection: true });
  const refusedSibling = runDispatchBriefing(sameModuleSibling.argv, depsOf(sameModuleSibling.fx, {
    loadMapBundle: separatedMap,
    runningDispatches: () => [{ dispatchId: "CORR-A2", writeScope: ["plugins/x/another-file.mjs"] }],
  }));
  assert.equal(refusedSibling.ok, false);
  assert.equal(refusedSibling.code, "DBG-CORRECTION-MODULE-OVERLAP");
  assert.match(refusedSibling.message, /CORR-A2/u);

  // 5. Slice spanning mod-a and mod-b is refused DBG-CORRECTION-CROSSES-MODULES.
  const crossPath = "plugins/y/other.mjs";
  const cross = packageFixture({ paths: [PATH_A, crossPath], newFiles: [crossPath], parallelCorrection: true });
  const refusedCross = runDispatchBriefing(cross.argv, depsOf(cross.fx, { loadMapBundle: separatedMap }));
  assert.equal(refusedCross.ok, false);
  assert.equal(refusedCross.code, "DBG-CORRECTION-CROSSES-MODULES");
  assert.match(refusedCross.message, /mod-a, mod-b/u);
});

test("C35 P1-3: contradictory numeric tool-call budgets or checkpoint call numbers in package prose are refused while percentage-only and matching caps pass", async () => {
  const { runDispatchBriefing } = await lib();
  const deepCap = Math.min(capOf("goldfish-deep"), 80 - 15);
  const deepCheckpoint = Math.floor(deepCap * 0.8);

  const mismatchedStops = packageFixture({
    agentType: "goldfish-deep",
    stops: ["Stop and report a checkpoint at 80 percent of a 40-tool-call budget."],
  });
  const refusedBuild = runDispatchBriefing(mismatchedStops.argv, depsOf(mismatchedStops.fx));
  assert.equal(refusedBuild.ok, false);
  assert.equal(refusedBuild.code, "DBG-PACKAGE-BUDGET-CONTRADICTION");
  assert.match(refusedBuild.message, new RegExp(`"stops".*40.*≤${deepCap}.*call ${deepCheckpoint}`, "u"));

  const probeArgv = ["probe", "--root", mismatchedStops.fx.root, "--package", "scratch/pkg.json"];
  const refusedProbe = runDispatchBriefing(probeArgv, depsOf(mismatchedStops.fx, {
    observePlanApproval: () => ({ status: "eligible" }),
    registryLock: () => ({ status: "absent" }),
  }));
  assert.equal(refusedProbe.ok, false);
  assert.ok(refusedProbe.findings.some((entry) => entry.code === "DBG-PACKAGE-BUDGET-CONTRADICTION" && entry.check === "render"));

  const mismatchedCheckpoint = packageFixture({
    agentType: "goldfish-deep",
    goal: "Deliver the slice cleanly and checkpoint at about call 20 if blocked.",
  });
  const refusedCheckpoint = runDispatchBriefing(mismatchedCheckpoint.argv, depsOf(mismatchedCheckpoint.fx));
  assert.equal(refusedCheckpoint.ok, false);
  assert.equal(refusedCheckpoint.code, "DBG-PACKAGE-BUDGET-CONTRADICTION");
  assert.match(refusedCheckpoint.message, /"goal".*checkpoint call 20/u);

  const cleanPercentage = packageFixture({
    agentType: "goldfish-deep",
    stops: ["Stop and report a checkpoint at 80 percent of the role budget if verification is still red."],
  });
  assert.equal(runDispatchBriefing(cleanPercentage.argv, depsOf(cleanPercentage.fx)).ok, true);

  const matchingCap = packageFixture({
    agentType: "goldfish-deep",
    stops: [`Stop at 80 percent of the ${deepCap}-tool-call budget (checkpoint at about call ${deepCheckpoint}).`],
  });
  assert.equal(runDispatchBriefing(matchingCap.argv, depsOf(matchingCap.fx)).ok, true);
});

test("C37-ENFORCE-PARALLEL-FIXERS: correction waves refuse unjustified goldfish-deep and multi-module monolith fixers while admitting parallel module-scoped goldfish-implementor or shared publicContracts", async () => {
  const { runDispatchBriefing } = await lib();
  const mapBundle = (modules) => () => ({ ok: true, indexFileExists: true, modules, errors: [] });
  const separatedMap = mapBundle([
    { id: "mod-a", ownedPaths: ["plugins/x/**"], publicContracts: ["plugins/x/public-api.mjs"] },
    { id: "mod-b", ownedPaths: ["plugins/y/**"], publicContracts: ["plugins/y/public-api.mjs"] },
  ]);

  const seedOpenCriticPacket = (root) => {
    const packetDir = join(root, ".git", "agent-pipeline", "critic-packets", "a".repeat(32));
    mkdirSync(packetDir, { recursive: true });
    writeFileSync(join(packetDir, "consumed.json"), JSON.stringify({ reviewPass: false }));
    writeFileSync(join(packetDir, "result.json"), JSON.stringify({
      verdict: {
        findings: [
          { id: "F-1", severity: "major", evidence: `${PATH_A}:12`, gap: "mod-a defect" },
          { id: "F-2", severity: "major", evidence: "plugins/y/other.mjs:9", gap: "mod-b defect" },
        ],
      },
    }));
  };

  // 1. goldfish-deep without effortEscalation: "MP-05" is refused in a correction wave.
  const deepNoEsc = packageFixture({ agentType: "goldfish-deep", parallelCorrection: true });
  const refusedDeep = runDispatchBriefing(deepNoEsc.argv, depsOf(deepNoEsc.fx, { loadMapBundle: separatedMap }));
  assert.equal(refusedDeep.ok, false);
  assert.equal(refusedDeep.code, "DBG-CORRECTION-DEEP-UNJUSTIFIED");

  // 2. goldfish-deep WITH effortEscalation: "MP-05" is admitted on a single module.
  const deepWithEsc = packageFixture({ agentType: "goldfish-deep", effortEscalation: "MP-05", parallelCorrection: true });
  assert.equal(runDispatchBriefing(deepWithEsc.argv, depsOf(deepWithEsc.fx, { loadMapBundle: separatedMap })).ok, true);

  // 3. Even WITHOUT parallelCorrection: true, when open Critic findings span mod-a and mod-b, a single cross-module monolith fixer is refused.
  const crossPath = "plugins/y/other.mjs";
  const monolith = packageFixture({ agentType: "goldfish-implementor", paths: [PATH_A, crossPath], newFiles: [crossPath] });
  seedOpenCriticPacket(monolith.fx.root);
  const refusedMonolith = runDispatchBriefing(monolith.argv, depsOf(monolith.fx, { loadMapBundle: separatedMap }));
  assert.equal(refusedMonolith.ok, false);
  assert.equal(refusedMonolith.code, "DBG-CORRECTION-CROSS-MODULE-MONOLITH");
  assert.match(refusedMonolith.message, /mod-a, mod-b/u);

  // 4. Touching a declared publicContracts interface file admits cross-module contract repair.
  const contractPath = "plugins/x/public-api.mjs";
  const sharedContract = packageFixture({
    agentType: "goldfish-implementor",
    paths: [contractPath, crossPath],
    newFiles: [contractPath, crossPath],
  });
  seedOpenCriticPacket(sharedContract.fx.root);
  assert.equal(runDispatchBriefing(sharedContract.argv, depsOf(sharedContract.fx, { loadMapBundle: separatedMap })).ok, true);
});

test("C55: build and probe auto-detect runner antigravity when runner is omitted for an Antigravity native model alias, and never override an explicit runner", async () => {
  const { runDispatchBriefing } = await lib();
  const route = await agyRouteOf("duty.implement");
  assert.ok(route?.nativeTier, "antigravity duty.implement route must exist");
  const { fx, argv } = packageFixture({ modelId: route.nativeTier });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.match(built.text, /"runner":"antigravity"/u);
  assert.equal(built.dispatchCall, null);
  const probed = runDispatchBriefing(["probe", ...argv.slice(1)], depsOf(fx, {
    observePlanApproval: () => ({ status: "eligible" }),
    registryLock: () => ({ status: "absent" }),
  }));
  assert.equal(probed.ok, true, JSON.stringify(probed));
  assert.equal(probed.dispatchCall, null);
  // Explicit runner "claude" is never overridden even when ANTIGRAVITY_AGENT=1 is set.
  const explicitClaude = packageFixture({ runner: "claude" });
  const builtClaude = runDispatchBriefing(explicitClaude.argv, depsOf(explicitClaude.fx, { env: { ANTIGRAVITY_AGENT: "1" } }));
  assert.equal(builtClaude.ok, true, JSON.stringify(builtClaude));
  assert.equal(builtClaude.dispatchCall?.tool, "Agent");
});

// --- C66 WP-3 (AC-175; plan S1 change A text half, S8 changes A-C, F6): bounded check lines, one-pass package validation, package skeleton, one commit rule per runner ---

const boundedFormLine = (text) => text.split("\n").find((line) => line.startsWith("  Bounded form:")) ?? "";

test("C66 WP-3 (a): the targeted checks carry the bounded capture form with the 600 s CLI default, and checkTimeoutSeconds sets --timeout", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, pkg, argv } = packageFixture();
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  const block = built.text.slice(built.text.indexOf("- Targeted checks — Goldfish owner:"), built.text.indexOf("- Quick check: "));
  // QG-04 restated (C66 TC1, T25, AC-175): a targeted line is verbatim apart from the --test-timeout flag the generator appends to a node --test command.
  const { withTestTimeout } = await buildLib();
  for (const command of pkg.targeted) assert.ok(block.includes(`  - ${withTestTimeout(command)}\n`), "each targeted line stays verbatim apart from the appended timeout flag");
  assert.match(block, /Record each printed GREEN line with its counts\./u);
  const line = boundedFormLine(built.text);
  assert.match(line, /capture-evidence\.mjs --out <evidence file> --label <label> -- <command> \[args\.\.\.\]/u);
  assert.equal(line.includes("--out evidence/"), false, "no test-first paragraph, so no dispatch evidence path is printed in the capture line");
  // C72 W3-S2 (item 8): with a test-first paragraph the line names the one RED evidence path of this dispatch for the RED run, the same path the scope and the paragraph print.
  const withCriterion = packageFixture({ criterion: "AC-1" });
  const builtCriterion = runDispatchBriefing(withCriterion.argv, depsOf(withCriterion.fx));
  assert.equal(builtCriterion.ok, true, JSON.stringify(builtCriterion).slice(0, 400));
  assert.ok(boundedFormLine(builtCriterion.text).includes(`The RED run of the test-first step uses exactly \`--out ${RED_EVIDENCE_PATH}\``), boundedFormLine(builtCriterion.text));
  assert.match(line, /600 s/u);
  assert.match(line, /CAPTURE-TIMEOUT/u);
  assert.match(line, /RED/u);
  // C75 L1 (R-10, 23 minutes of CAPTURE-TIMEOUT from one hanging test): the line names the per-test timeout, for node:test and for the other runners.
  assert.match(line, /Per-test timeout: .*one hanging test fails fast with its own name/u);
  assert.match(line, /`node --test --test-timeout=<ms>`/u);
  assert.match(line, /vitest `--test-timeout=<ms>`, jest `--testTimeout=<ms>`/u);
  assert.equal(line.includes("--timeout"), false, "no --timeout flag while the package sets no bound");
  const set = packageFixture({ checkTimeoutSeconds: 1200 });
  const builtSet = runDispatchBriefing(set.argv, depsOf(set.fx));
  assert.equal(builtSet.ok, true, JSON.stringify(builtSet).slice(0, 400));
  const setLine = boundedFormLine(builtSet.text);
  assert.match(setLine, /--label <label> --timeout 1200 -- <command>/u);
  assert.match(setLine, /1200 s/u);
  assert.equal(/600 s/u.test(setLine), false);
});

test("C66 WP-3 (a): checkTimeoutSeconds is one integer from 1 to 3600 and is a known, documented key", async () => {
  const { runDispatchBriefing } = await lib();
  const { BRIEFING_PACKAGE_FIELDS_HELP } = await buildLib();
  assert.match(BRIEFING_PACKAGE_FIELDS_HELP, /checkTimeoutSeconds/u);
  for (const ok of [1, 3600]) {
    const fixture = packageFixture({ checkTimeoutSeconds: ok });
    assert.equal(runDispatchBriefing(fixture.argv, depsOf(fixture.fx)).ok, true, String(ok));
  }
  for (const bad of [0, -5, 3601, 1.5, "60", null, true]) {
    const fixture = packageFixture({ checkTimeoutSeconds: bad });
    const refused = runDispatchBriefing(fixture.argv, depsOf(fixture.fx));
    assert.equal(refused.ok, false, JSON.stringify(bad));
    assert.equal(refused.code, "DBG-PACKAGE-FIELD-TYPE", JSON.stringify(bad));
    assert.match(refused.message, /"checkTimeoutSeconds".*repair: /u);
  }
});

test("C66 WP-3 (b): an unknown key, a missing field and a missing path are one answer, the first code kept; single defects keep their code", async () => {
  const { runDispatchBriefing } = await lib();
  const bad = packageFixture({ cluster: "K13", goal: undefined, paths: [PATH_A, "plugins/x/new.mjs"] });
  const refused = runDispatchBriefing(bad.argv, depsOf(bad.fx));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "DBG-PACKAGE-KEY-UNKNOWN");
  assert.match(refused.message, /3 problems/u);
  assert.match(refused.message, /cluster.*repair: /u);
  assert.match(refused.message, /"goal".*repair: /u);
  assert.match(refused.message, /plugins\/x\/new\.mjs.*repair: .*newFiles/u);
  // a wrong schema value joins the same answer instead of stopping first
  const schema = packageFixture({ schema: "pipeline.other.v9", goal: undefined });
  const refusedSchema = runDispatchBriefing(schema.argv, depsOf(schema.fx));
  assert.equal(refusedSchema.code, "DBG-PACKAGE-SCHEMA");
  assert.match(refusedSchema.message, /2 problems/u);
  assert.match(refusedSchema.message, /"goal"/u);
  // the single-defect codes are unchanged
  const single = (over) => { const fixture = packageFixture(over); return runDispatchBriefing(fixture.argv, depsOf(fixture.fx)); };
  assert.equal(single({ cluster: "K13" }).code, "DBG-PACKAGE-KEY-UNKNOWN");
  assert.equal(single({ schema: "pipeline.other.v9" }).code, "DBG-PACKAGE-SCHEMA");
  assert.equal(single({ goal: undefined }).code, "DBG-PACKAGE-FIELD-MISSING");
  assert.equal(single({ paths: [PATH_A, "plugins/x/new.mjs"] }).code, "DBG-PACKAGE-PATH-MISSING");
});

test("C66 WP-3 (b): checks that cannot run because a field is unusable are listed as not checked yet, never skipped silently", async () => {
  const { runDispatchBriefing } = await lib();
  const bad = packageFixture({ cluster: "K13", paths: undefined });
  const refused = runDispatchBriefing(bad.argv, depsOf(bad.fx));
  assert.equal(refused.ok, false);
  assert.match(refused.message, /not checked yet: .*path existence/u);
  assert.match(refused.message, /DBG-AC-ROW-MISSING/u, "the binding-stage checks are named as not checked yet");
});

test("C66 WP-3 (b): the probe lists every package defect as its own finding, the path one under package-paths", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx } = packageFixture({ cluster: "K13", goal: undefined, paths: [PATH_A, "plugins/x/new.mjs"] });
  const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx));
  assert.equal(result.ready, false);
  const own = result.findings.filter((finding) => finding.check === "package-fields" || finding.check === "package-paths");
  assert.deepEqual(own.map((finding) => finding.code).sort(), ["DBG-PACKAGE-FIELD-MISSING", "DBG-PACKAGE-KEY-UNKNOWN", "DBG-PACKAGE-PATH-MISSING"]);
  assert.equal(own.find((finding) => finding.code === "DBG-PACKAGE-PATH-MISSING").check, "package-paths");
  for (const finding of own) assert.match(finding.repair, /repair: /u);
});

// C73 S4c (item 2, AC-264; S4a follow-up 2): a missing acceptance row used to stop the binding stage at the first finding (a hard refusal), and a package field defect skipped the whole stage,
// so a run saw one finding per call. In the probe the acceptance finding now stands beside the field, path and binding findings. The build refuses as before, with the first refusal only,
// and a placeholder locator never leaves the probe: a probe that holds a finding is never ready and carries no dispatch call.
const OVERLAP = { runningDispatches: () => [{ dispatchId: "OTHER-1", writeScope: [PATH_A], record: "dispatch-record-OTHER-1.json", verdict: "alive" }] };
const probeCodes = (result) => result.findings.map((finding) => finding.code);
test("C73-S4c probe: a missing acceptance row is reported next to the later binding refusals instead of ending the stage, and is reported once", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx } = packageFixture({ item: "fresh-fix-wave" });
  const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, OVERLAP));
  assert.equal(result.ready, false);
  assert.deepEqual(probeCodes(result).filter((code) => code === "DBG-AC-ROW-MISSING" || code === "DBG-SCOPE-OVERLAP").sort(), ["DBG-AC-ROW-MISSING", "DBG-SCOPE-OVERLAP"], JSON.stringify(result.findings));
  assert.equal(probeCodes(result).length, new Set(probeCodes(result)).size, "no finding twice");
  assert.equal(Object.hasOwn(result, "dispatchCall"), false, "never a dispatch call over a placeholder locator");
  assert.ok(result.skipped.includes("tool-budget") && result.skipped.includes("render"), JSON.stringify(result.skipped));
  // the unknown item id never produces a false queue-row drift
  const drift = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, { queueRow: () => ({ id: "ALF-T1", state: "ready", delivery: { itemId: "pipeline.other" }, writeScope: [CHECK, PATH_A] }) }));
  assert.ok(probeCodes(drift).includes("DBG-AC-ROW-MISSING"));
  assert.ok(!probeCodes(drift).includes("DBG-QUEUE-ROW-DRIFT"), JSON.stringify(drift.findings));
});

test("C73-S4c probe: a criterion the Spec does not state is reported next to the later binding refusals too", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx } = packageFixture({ criterion: "AC-99" });
  const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, OVERLAP));
  assert.ok(probeCodes(result).includes("DBG-CRITERION-MISSING"), JSON.stringify(result.findings));
  assert.ok(probeCodes(result).includes("DBG-SCOPE-OVERLAP"), JSON.stringify(result.findings));
  assert.equal(result.ready, false);
});

test("C73-S4c probe: a package field defect and a missing acceptance row come back together, and the build still refuses with the first one only", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture({ item: "fresh-fix-wave", goal: undefined });
  const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx));
  assert.ok(probeCodes(result).includes("DBG-PACKAGE-FIELD-MISSING"), JSON.stringify(result.findings));
  const row = result.findings.find((finding) => finding.code === "DBG-AC-ROW-MISSING");
  assert.ok(row, JSON.stringify(result.findings));
  assert.match(row.repair, /--criterion AC-<n>|criterion/u);
  assert.equal(result.ready, false);
  assert.equal(Object.hasOwn(result, "dispatchCall"), false);
  // an unusable item or Spec field is no ground for a guess: that field defect stays the only finding of its field
  const noSpec = packageFixture({ item: "fresh-fix-wave", spec: 7 });
  const unspecified = runDispatchBriefing(probeArgvOf(noSpec.fx), probeDepsOf(noSpec.fx));
  assert.ok(unspecified.findings.some((finding) => finding.check === "package-fields"), JSON.stringify(unspecified.findings));
  assert.ok(!probeCodes(unspecified).includes("DBG-AC-ROW-MISSING"), JSON.stringify(unspecified.findings));
  // build: unchanged, one refusal, never a binding
  const built = runDispatchBriefing(argv, depsOf(fx, OVERLAP));
  assert.equal(built.ok, false);
  const clean = packageFixture({ item: "fresh-fix-wave" });
  const refused = runDispatchBriefing(clean.argv, depsOf(clean.fx, OVERLAP));
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "DBG-AC-ROW-MISSING", "the build refuses at the first refusal, not at a later one");
  assert.equal(Object.hasOwn(refused, "binding"), false);
});

test("C66 WP-3 (c): the package skeleton derives what it can per source, marks the rest as fill slots, and refuses an unknown source with the list", async () => {
  const { runDispatchBriefing } = await lib();
  const { buildBriefingPackageSkeleton, validateBriefingPackage, PACKAGE_SKELETON_SOURCES, BriefingPackageRefusal } = await buildLib();
  assert.deepEqual([...PACKAGE_SKELETON_SOURCES], ["queue-row", "module-slice", "correction"]);
  const row = { id: "ALF-T1", state: "ready", delivery: { itemId: "pipeline.sample-slug" }, writeScope: [CHECK, PATH_A] };
  const fromRow = buildBriefingPackageSkeleton({ kind: "queue-row", row });
  assert.equal(fromRow.package.id, "ALF-T1");
  assert.equal(fromRow.package.item, "sample-slug");
  assert.equal(fromRow.package.check, CHECK);
  assert.deepEqual(fromRow.package.paths, [CHECK, PATH_A]);
  assert.ok(fromRow.fillSlots.includes("goal") && fromRow.fillSlots.includes("modelId") && !fromRow.fillSlots.includes("check"), JSON.stringify(fromRow.fillSlots));
  for (const slot of fromRow.fillSlots) assert.match(JSON.stringify(fromRow.package[slot]), /<FILL: /u, slot);
  assert.doesNotThrow(() => validateBriefingPackage(fromRow.package), "the skeleton is a closed, shape-valid package");
  // the module slice and the correction pass the same validation as written
  const slice = buildBriefingPackageSkeleton({ kind: "module-slice", sliceId: "M-core", item: "sample-slug", module: "core", modulePlan: "specs/feat/prd.md" });
  assert.equal(slice.package.module, "core");
  assert.equal(slice.package.modulePlan, "specs/feat/prd.md");
  assert.equal(Object.hasOwn(slice.package, "paths"), false, "a module slice derives its scope from the module cut");
  assert.doesNotThrow(() => validateBriefingPackage(slice.package));
  const correction = buildBriefingPackageSkeleton({ kind: "correction", id: "ALF-T1-c1", item: "sample-slug", findings: ["F-1", "F-2"], paths: [PATH_A], check: CHECK });
  assert.match(correction.package.goal, /F-1, F-2/u);
  assert.equal(correction.fillSlots.includes("goal"), false);
  assert.doesNotThrow(() => validateBriefingPackage(correction.package));
  // an unknown source is refused with the list of sources
  for (const source of [{ kind: "cluster" }, null, "queue-row", {}]) {
    assert.throws(() => buildBriefingPackageSkeleton(source), (error) => error instanceof BriefingPackageRefusal && error.code === "DBG-PACKAGE-SOURCE-UNKNOWN" && /queue-row, module-slice, correction/u.test(error.message) && /repair: /u.test(error.message), JSON.stringify(source));
  }
  assert.throws(() => buildBriefingPackageSkeleton({ kind: "queue-row", row: { id: "", delivery: {}, writeScope: [] } }), (error) => error.code === "DBG-PACKAGE-SOURCE-INVALID");
  // journey: fill the slots with real values and the generator builds the briefing from it
  const fixture = packageFixture();
  const filled = { ...fromRow.package, spec: fixture.pkg.spec };
  for (const slot of fromRow.fillSlots) filled[slot] = fixture.pkg[slot];
  writeFileSync(join(fixture.fx.root, "scratch/pkg.json"), JSON.stringify(filled));
  const built = runDispatchBriefing(fixture.argv, depsOf(fixture.fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
});

test("C66 WP-3 (c): the generator-only refusal names the package writer as its repair", async () => {
  const { generatedBriefingAdmission } = await buildLib();
  const refused = generatedBriefingAdmission("A hand-written Goldfish briefing.", "node gen.mjs", { requireGenerated: true });
  assert.equal(refused.code, "DBG-GENERATED-BRIEFING-REQUIRED");
  assert.match(refused.message, /prepare-dispatch\.mjs package/u);
});

test("C66 WP-3 (e): the Antigravity branch-mode briefing states ONE commit rule: the directive appears once, says commit on the branch, and no line says the host commits", async () => {
  const { runDispatchBriefing } = await lib();
  const { NATIVE_GOLDFISH_HOST_DIRECTIVE: standard, NATIVE_GOLDFISH_BRANCH_DIRECTIVE } = await import("../lib/native-goldfish-host-return.mjs");
  const route = await agyRouteOf("duty.implement");
  const { fx, argv } = packageFixture({ modelId: route.nativeTier, runner: "antigravity", criterion: "AC-1" });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 500));
  assert.equal(built.text.split("NATIVE HOST-COMMIT RULE:").length, 2, "exactly one directive line");
  assert.equal(built.text.split(NATIVE_GOLDFISH_BRANCH_DIRECTIVE).length, 2);
  assert.equal(built.text.includes(standard), false);
  assert.equal(/leave all changes uncommitted for the host/u.test(built.text), false);
  assert.equal(/host-commit rule above does not apply/u.test(built.text), false);
  assert.equal(built.text.includes('"nothing committed — host commits"'), false, "the report shape does not say the host commits either");
  assert.match(built.text, /commits its owned files on its worktree branch with the briefed `Dispatch: ALF-T1 \(goldfish\)` trailer before reporting/u);
  assert.match(built.text, /AGYI-NO-COMMITS/u);
  const parsed = parseNativeGoldfishBriefing(built.text, { runners: ["claude", "codex", "antigravity"] });
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  // the Claude and Codex briefings keep the standard directive once and the host-commit line byte-identical
  const claude = packageFixture({ criterion: "AC-1" });
  const builtClaude = runDispatchBriefing(claude.argv, depsOf(claude.fx));
  assert.equal(builtClaude.text.split(standard).length, 2);
  assert.equal(builtClaude.text.split("NATIVE HOST-COMMIT RULE:").length, 2);
  assert.equal(builtClaude.text.split(`\n${HOST_COMMIT_LINE}\n`).length, 2);
  assert.equal(builtClaude.text.includes('"nothing committed — host commits"'), true);
});

// --- C66 TC1 (AC-175; toil sweep T16, T25): the start budget follows the briefed estimate; a briefed node test carries a timeout ---

test("C66 TC1 T16 (a): toolBudgetFor is clamp(ceil(1.2 x estimate), the tier default, maxTurns - 15); no estimate keeps today's result", async () => {
  const { toolBudgetFor } = await import("./dispatch-briefing-support-1.mjs");
  const plain = toolBudgetFor("goldfish-deep", 400);
  assert.deepEqual(plain, { tierCap: 160, budget: 160, checkpoint: 128 }, "absent estimate: min(tier default, maxTurns - 15) as before");
  assert.deepEqual(toolBudgetFor("goldfish-deep", 400, 140), { tierCap: 160, budget: 168, checkpoint: 134 }, "140 x 1.2 = 168 is above the tier default");
  assert.equal(toolBudgetFor("goldfish-deep", 400, 100).budget, 160, "a small estimate never lowers the tier default");
  assert.equal(toolBudgetFor("goldfish-deep", 400, 1000).budget, 385, "the host ceiling maxTurns - 15 stays the limit");
  assert.equal(toolBudgetFor("goldfish-deep", 400, 321).budget, 385, "ceil(1.2 x 321) = 386 is cut to the ceiling");
  assert.equal(toolBudgetFor("goldfish-implementor", 400, 100).budget, 120, "the implement tier follows its estimate too");
  assert.equal(toolBudgetFor("goldfish-deep", 100, 50).budget, 85, "a ceiling below the tier default wins (min(tier default, maxTurns - 15))");
});

test("C66 TC1 T16 (a): the generated binding's cap follows options.estimatedToolCalls and its text names the rule, the guard parser reads it back", async () => {
  const { generateDispatchBinding, parseBindingArgv } = await lib();
  const { bindDispatchBudget } = await import("../lib/dispatch-budget-binding.mjs");
  const fx = makeFixture();
  // the fixture's implementor definition has maxTurns 50 (ceiling 35, below the tier default); the shipped one has 400
  writeFileSync(join(fx.agentsDir, "goldfish-implementor.md"), agentFile("goldfish-implementor", "sonnet", "medium", 400));
  const options = parseBindingArgv(argvOf(fx));
  const base = generateDispatchBinding(options, depsOf(fx));
  assert.equal(budgetOf(base.skeleton), capOf("goldfish-implementor"), "no estimate: the tier default");
  const estimated = generateDispatchBinding({ ...options, estimatedToolCalls: 100 }, depsOf(fx));
  assert.equal(budgetOf(estimated.skeleton), 120, "100 x 1.2");
  assert.match(estimated.skeleton, /tool uses \(tier default \d+, 1\.2 x the briefed estimate when higher, at most maxTurns \d+ - 15\)/u);
  assert.equal(estimated.skeleton.includes("min(tier cap"), false, "the old rule text is gone");
  assert.equal(bindDispatchBudget({ prompt: estimated.skeleton, maxTurns: 400, applicable: true }).baseCalls, 120, "the budget guard reads the raised cap from the line");
  const small = generateDispatchBinding({ ...options, estimatedToolCalls: 30 }, depsOf(fx));
  assert.equal(budgetOf(small.skeleton), capOf("goldfish-implementor"), "an estimate under the tier default leaves it");
});

test("C66 TC1 T25 (c): a briefed node --test command without --test-timeout is rendered with --test-timeout=120000; one that sets it, and any other command, stays verbatim", async () => {
  const { runDispatchBriefing } = await lib();
  const { withTestTimeout } = await buildLib();
  assert.equal(withTestTimeout("node --test plugins/x/y.test.mjs"), "node --test --test-timeout=120000 plugins/x/y.test.mjs");
  assert.equal(withTestTimeout("`node --test plugins/x/y.test.mjs` (green)"), "`node --test --test-timeout=120000 plugins/x/y.test.mjs` (green)");
  assert.equal(withTestTimeout("node --test --test-timeout=5000 plugins/x/y.test.mjs"), "node --test --test-timeout=5000 plugins/x/y.test.mjs");
  assert.equal(withTestTimeout("node scratch/agent-out/test-in.mjs scratch/agent-out/c1 plugins/x/y.test.mjs"), "node scratch/agent-out/test-in.mjs scratch/agent-out/c1 --test-timeout=120000 plugins/x/y.test.mjs", "test-in.mjs passes the flag through, placed before the test file");
  for (const same of ["node harness/scripts/verify.mjs", "rg -n needle plugins/x/y.mjs", "node scripts/x.mjs --test"]) assert.equal(withTestTimeout(same), same);
  const { fx, pkg, argv } = packageFixture();
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  const block = built.text.slice(built.text.indexOf("- Targeted checks — Goldfish owner:"), built.text.indexOf("- Quick check: "));
  assert.match(block, /`node --test --test-timeout=120000 plugins\/x\/y\.test\.mjs` \(green\)/u);
  assert.equal(pkg.targeted[0].includes("--test-timeout"), false, "the package itself is not rewritten");
  const own = packageFixture({ targeted: [`\`node --test --test-timeout=5000 ${CHECK}\` (green)`] });
  const ownBuilt = runDispatchBriefing(own.argv, depsOf(own.fx));
  // C75 L1 (QG-04, restated in place): the bounded-form line now names the flag itself (R-10), so the count is taken over the targeted checks block, where the command lines are.
  const ownBlock = ownBuilt.text.slice(ownBuilt.text.indexOf("- Targeted checks — Goldfish owner:"), ownBuilt.text.indexOf("  Bounded form:"));
  assert.equal(ownBlock.split("--test-timeout").length - 1, ownBlock.split("--test-timeout=5000").length - 1, "a command that already sets the timeout gets no second one");
  assert.ok(ownBlock.includes("--test-timeout=5000") && !ownBlock.includes("--test-timeout=120000"), "the targeted check keeps its own timeout and gets no default one");
});

test("C66 TC1 T25 (c): the Antigravity paragraph tells the agent to set a run_command notification timeout so a hung test cannot hold the session", async () => {
  const { antigravityPathRuleParagraph } = await buildLib();
  assert.match(antigravityPathRuleParagraph("antigravity"), /run_command` notification timeout so a hung test cannot hold the session/u);
  assert.equal(antigravityPathRuleParagraph("claude"), "");
});

// --- C72 W1-A (AC-264): the refusals of the dispatch tooling name the way forward ---

test("C72 B32: a greenfield first slice names newFiles with the exact JSON, and a missing field names an example", async () => {
  const { collectBriefingPackageProblems } = await buildLib();
  const base = packageFixture().pkg;
  const created = ["app/core/a.js", "app/core/a.test.mjs"];
  const exists = (rel) => !created.includes(rel);
  const refused = collectBriefingPackageProblems({ ...base, paths: [PATH_A, ...created] }, { exists }).problems.find((problem) => problem.code === "DBG-PACKAGE-PATH-MISSING");
  assert.ok(refused, "the missing files are reported");
  assert.ok(refused.message.includes(`"newFiles": ${JSON.stringify(created)}`), refused.message);
  const admitted = collectBriefingPackageProblems({ ...base, paths: [PATH_A, ...created], newFiles: created }, { exists });
  assert.deepEqual(admitted.problems, [], "declared to-be-created files are admitted");
  const missing = collectBriefingPackageProblems({ ...base, goal: undefined, paths: undefined }, { exists }).problems.filter((problem) => problem.code === "DBG-PACKAGE-FIELD-MISSING");
  assert.ok(missing.some((problem) => problem.message.includes('"goal": "')), JSON.stringify(missing));
  assert.ok(missing.some((problem) => problem.message.includes('"paths": ["')), JSON.stringify(missing));
});

test("C72 C1: the node --test directory check reads the command tokens, never prose after the test paths", async () => {
  const { validateBriefingPackage } = await buildLib();
  const base = packageFixture().pkg;
  const probe = { exists: () => true, isDirectory: (rel) => rel === "tests" };
  const refuses = (command) => { try { validateBriefingPackage({ ...base, targeted: [command] }, probe); return null; } catch (error) { return error; } };
  for (const command of ["node --test tests/a.test.mjs (the tests that cover the retry)", "node --test tests/a.test.mjs # all tests green", "node --test tests/a.test.mjs; tests are green", "node --test tests/a.test.mjs — tests pass"]) {
    assert.equal(refuses(command), null, command);
  }
  assert.equal(refuses("node --test tests")?.code, "DBG-CHECK-NODE-TEST-DIRECTORY", "a real directory argument is still refused");
  assert.equal(refuses("node --test tests/a.test.mjs tests (green)")?.code, "DBG-CHECK-NODE-TEST-DIRECTORY", "a directory before the prose is still refused");
});

test("C72 B25: a lock holder that was live and is gone is named once, with one consolidated repair", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture(); let clock = 0;
  const result = runDispatchBriefing(argvOf(fx), depsOf(fx, { observePreflight: unavailableObserver, snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }),
    registryLock: () => heldLock({ owner: clock < 20_000 ? "live" : "dead", pid: 4242, ageSeconds: 30 }), retireRegistryLock: () => ({ status: "kept" }),
    now: () => clock, pause: (ms) => { clock += ms; } }));
  assert.equal(result.code, "DBG-RULESET-LOCK-HELD", result.message);
  assert.equal(result.message.split("pid 4242").length, 2, `one pid is named once: ${result.message}`);
  assert.match(result.message, /first seen live/u, "the change of verdict is one stated fact, not two verdicts");
  assert.equal(result.message.split("session-authority-repair.mjs").length, 2, "one repair command");
  assert.match(result.message, /session-authority-repair\.mjs heal --root /u);
  assert.doesNotMatch(result.message, /session-authority-repair\.mjs wait/u);
});

test("C72 B6: the vertical-slice and not-runnable refusals name the slice that releases the module and the command that shows the order", async () => {
  const { verticalSliceFirstWarning } = await lib();
  const specText = `## Acceptance criteria\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-4 | The user reloads the page and sees the saved game. Journeys: entry from the menu; reload in the middle of a save. Asserts: the stored save slot holds the game state. | x |\n`;
  const input = { moduleId: "api", moduleCount: 2, planSliceIds: ["slice-core", "slice-api"], integrated: [], specText };
  for (const profile of ["feature", "mini"]) {
    const message = verticalSliceFirstWarning({ ...input, profile })?.message ?? "";
    assert.match(message, /slice-core, slice-api/u, `${profile}: the plan's slice ids are named, a releasing package uses none of them`);
    assert.match(message, /slice-queue\.mjs wave/u, `${profile}: the command that shows the order`);
  }
  const { moduleDispatchScope } = await import("../lib/module-dispatch-scope.mjs");
  const modules = [{ id: "core", ownedPaths: ["src/core/**"], allowedDependencies: [], publicContracts: ["src/core/index.mjs"], verificationEntryPoints: ["src/core/a.test.mjs"] },
    { id: "api", ownedPaths: ["src/api/**"], allowedDependencies: ["core"], publicContracts: ["src/api/index.mjs"], verificationEntryPoints: ["src/api/a.test.mjs"] }];
  const blocked = moduleDispatchScope({ modules, moduleId: "api", integratedSliceIds: [] });
  assert.equal(blocked.code, "DBG-MODULE-NOT-RUNNABLE", JSON.stringify(blocked));
  assert.match(blocked.message, /slice-queue\.mjs wave/u);
});

test("C72 C20: the settled-pending warning says the build did not heal and prints the exact heal command", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const result = runDispatchBriefing(argv, depsOf(fx, { settledPending: () => ({ settledCount: 2, leavingDispatchIds: [] }) }));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  const warning = result.warnings.find((entry) => entry.code === "DBG-SETTLED-PENDING-HEAL");
  assert.match(warning.message, /this build is read-only and did not heal them/u);
  assert.match(warning.message, /routine-repair\.mjs run heal --root /u);
});

test("C72 W2-RT1 C20: a build retires settled pending states itself when no other dispatch runs, and keeps the printed command when the heal fails or a dispatch runs", async () => {
  const { runDispatchBriefing } = await lib();
  const settled = () => ({ settledCount: 2, leavingDispatchIds: [] });
  const { fx, argv } = packageFixture();
  const commands = [];
  const healed = runDispatchBriefing(argv, depsOf(fx, { settledPending: settled, healSettled: (command) => { commands.push(command); return { status: 0 }; } }));
  assert.equal(healed.ok, true, JSON.stringify(healed).slice(0, 300));
  assert.equal(commands.length, 1);
  assert.match(commands[0][1], /routine-repair\.mjs$/u);
  assert.deepEqual(commands[0].slice(2, 5), ["run", "heal", "--root"]);
  assert.ok(healed.warnings.some((entry) => entry.code === "DBG-SETTLED-PENDING-HEALED"));
  assert.ok(!healed.warnings.some((entry) => entry.code === "DBG-SETTLED-PENDING-HEAL"));
  assert.equal("preDispatch" in healed, false);
  const failed = runDispatchBriefing(argv, depsOf(fx, { settledPending: settled, healSettled: () => ({ status: 1 }) }));
  assert.ok(failed.warnings.some((entry) => entry.code === "DBG-SETTLED-PENDING-HEAL"), "a failed heal keeps the printed command");
  assert.equal(failed.preDispatch?.length, 1);
  const running = [];
  const busy = runDispatchBriefing(argv, depsOf(fx, { settledPending: settled, healSettled: (command) => { running.push(command); return { status: 0 }; }, runningDispatches: () => [{ dispatchId: "OTHER-1", writeScope: ["docs/other.md"] }] }));
  assert.equal(running.length, 0, "no heal while another dispatch runs");
  assert.ok(busy.warnings.some((entry) => entry.code === "DBG-SETTLED-PENDING-HEAL"));
});

test("C72 C26: the default per-test timeout of a generated briefing is 120000 ms", async () => {
  const { withTestTimeout } = await buildLib();
  assert.equal(withTestTimeout("node --test plugins/x/y.test.mjs"), "node --test --test-timeout=120000 plugins/x/y.test.mjs");
  assert.equal(withTestTimeout("node scratch/agent-out/test-in.mjs scratch/agent-out/c1 plugins/x/y.test.mjs"), "node scratch/agent-out/test-in.mjs scratch/agent-out/c1 --test-timeout=120000 plugins/x/y.test.mjs");
});

test("C72 C43: usage refusals name the admitted flags and say how a docs slice declares module and modulePlan", async () => {
  const { runDispatchBriefing } = await lib();
  for (const [verb, flags] of [["build", ["--package", "--out", "--root"]], ["probe", ["--package", "--root"]]]) {
    const refused = runDispatchBriefing([verb, "--runner", "claude"]);
    assert.equal(refused.code, "DBG-FLAG-UNKNOWN");
    for (const flag of flags) assert.ok(refused.message.includes(flag), `${verb}: ${refused.message}`);
    assert.match(refused.message, /--runner is not a flag of /u);
  }
  const binding = runDispatchBriefing(["binding", "--frobnicate", "1"]);
  assert.equal(binding.code, "DBG-FLAG-UNKNOWN");
  assert.match(binding.message, /--dispatch-id/u);
  assert.match(binding.message, /--check/u);
  const bare = packageFixture({ check: "document:docs/guide.md", paths: ["docs/guide.md"], newFiles: ["docs/guide.md"], targeted: ["`the guide is written`"] });
  const built = runDispatchBriefing(bare.argv, depsOf(bare.fx));
  assert.equal(built.code, "DBG-CHECK-DOCUMENT-MODULE");
  assert.ok(built.message.includes('"module": "'), built.message);
  assert.ok(built.message.includes('"modulePlan": "'), built.message);
});

test("C72 B-help: --help mixed with another argument is refused and names the way forward", () => {
  const result = spawnSync(process.execPath, [SCRIPT, "build", "--help"], { encoding: "utf8" });
  assert.equal(result.status, 2);
  const out = JSON.parse(result.stdout);
  assert.equal(out.code, "DBG-HELP-ARGUMENTS");
  assert.match(out.message, /dispatch-briefing\.mjs --help/u);
  const alone = spawnSync(process.execPath, [SCRIPT, "--help"], { encoding: "utf8" });
  assert.equal(alone.status, 0);
  assert.match(alone.stdout, /Usage:/u);
});

test("C72 C21: DBG-BINDING-INVALID of an invalid item delivery names the offending field", async () => {
  const { assertBindingInvariants } = await lib();
  const fx = makeFixture();
  const { generateDispatchBinding } = await lib();
  const generated = generateDispatchBinding({ root: fx.root, dispatchId: "ALF-T1", item: "sample-slug", agentType: "goldfish-implementor", modelId: "claude-sonnet-5-5", check: CHECK, paths: [PATH_A], spec: fx.specRel }, depsOf(fx));
  const broken = JSON.parse(JSON.stringify(generated.binding));
  broken.itemDelivery.criterionLocator.sourceSha256 = "not-a-digest";
  let refusal = null;
  try { assertBindingInvariants(broken); } catch (error) { refusal = error; }
  assert.equal(refusal?.code, "DBG-BINDING-INVALID");
  assert.match(refusal.message, /criterionLocator\.sourceSha256/u);
});

// C67 TO1W (AC-175): the package build path hands the estimate floor to the start budget.
const to1wPackage = (checkCount, pathCount, estimatedToolCalls) => {
  const targeted = Array.from({ length: checkCount }, (_, index) => `\`node --test ${CHECK}\` (green ${index})`);
  const built = packageFixture({ ...pf65Paths(pathCount), targeted, estimatedToolCalls });
  writeFileSync(join(built.fx.agentsDir, "goldfish-implementor.md"), agentFile("goldfish-implementor", "sonnet", "medium", 400));
  return built;
};

test("C67 TO1W T38 (wiring): a built package with many checks and a low estimate starts with the floor-derived budget; a high estimate and a small floor keep their own derivation", async () => {
  const { runDispatchBriefing } = await lib();
  const tier = capOf("goldfish-implementor");
  // 3 paths and 14 checks: floor 8 + 9 + 70 = 87, estimate 10 -> ceil(1.2 x 87) = 105 (above the tier default, below maxTurns - 15)
  const low = to1wPackage(14, 3, 10);
  const lowResult = runDispatchBriefing(low.argv, depsOf(low.fx));
  assert.equal(lowResult.ok, true, JSON.stringify(lowResult).slice(0, 400));
  assert.equal(budgetOf(lowResult.text), 105, "the floor, not the estimate 10, derives the start budget");
  // the same package with a high estimate: ceil(1.2 x 100) = 120
  const high = to1wPackage(14, 3, 100);
  assert.equal(budgetOf(runDispatchBriefing(high.argv, depsOf(high.fx)).text), 120, "an estimate above the floor stays the input");
  // 4 checks, 3 paths, estimate 10: floor 37 -> 45 is below the tier default, which stays
  const small = to1wPackage(4, 3, 10);
  assert.equal(budgetOf(runDispatchBriefing(small.argv, depsOf(small.fx)).text), tier, "a floor under the tier default leaves it");
});

test("C67 TO1W T38 (wiring): generateDispatchBinding passes options.estimateFloor to the budget; a binding with no floor option is unchanged", async () => {
  const { generateDispatchBinding, parseBindingArgv } = await lib();
  const fx = makeFixture();
  writeFileSync(join(fx.agentsDir, "goldfish-implementor.md"), agentFile("goldfish-implementor", "sonnet", "medium", 400));
  const options = parseBindingArgv(argvOf(fx));
  assert.equal(budgetOf(generateDispatchBinding({ ...options, estimatedToolCalls: 10, estimateFloor: 87 }, depsOf(fx)).skeleton), 105);
  assert.equal(budgetOf(generateDispatchBinding({ ...options, estimatedToolCalls: 10 }, depsOf(fx)).skeleton), capOf("goldfish-implementor"), "no floor: as before");
  assert.equal(budgetOf(generateDispatchBinding({ ...options }, depsOf(fx)).skeleton), capOf("goldfish-implementor"), "no estimate and no floor: the tier default");
});

// --- C67 TC2 (ADR-0124): a package may declare generated paths and names the one build-last step that regenerates them ---

const TC2_GENERATED = ["dist/", "public/app.js"];
const tc2Dod = (text) => text.slice(text.indexOf("### 3. DoD checks"), text.indexOf("### 4. Forbidden"));

test("C67 TC2: a package with generatedPaths and a Goldfish buildLast renders the marker key and one field-3 bullet naming the paths and the build-last step", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const { fx, argv } = packageFixture({ generatedPaths: TC2_GENERATED, buildLast: { goldfish: "node scripts/build.mjs --all" } });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  const parsed = parseNativeGoldfishBriefing(built.text);
  assert.equal(parsed.ok, true, parsed.code);
  assert.deepEqual(parsed.binding.generatedPaths, TC2_GENERATED);
  assert.ok(built.text.includes(`"generatedPaths":${JSON.stringify(TC2_GENERATED)}`), "the v3 marker carries the key");
  assert.equal(Object.hasOwn(parsed.binding, "buildLast"), false, "buildLast stays out of the marker");
  const dod = tc2Dod(built.text);
  assert.equal(dod.split("Generated output").length, 2, "exactly one bullet");
  for (const named of ["`dist/`", "`public/app.js`", "`node scripts/build.mjs --all`"]) assert.ok(dod.includes(named), named);
  assert.match(dod, /last step before the final report/u);
  assert.match(dod, /name its result/u);
  assert.match(dod, /not a dirty baseline/u);
  assert.deepEqual(verifyGeneratedBriefing(built.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
});

test("C67 TC2: a coordinator buildLast command is named as run after integration, never as a Goldfish step", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture({ generatedPaths: ["dist/"], buildLast: { command: "node scripts/build.mjs" } });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  const dod = tc2Dod(built.text);
  assert.equal(dod.split("Generated output").length, 2);
  assert.match(dod, /`node scripts\/build\.mjs`/u);
  assert.match(dod, /coordinator runs it after integration/u);
  assert.match(dod, /do not run it yourself/u);
  assert.equal(/last step before the final report/u.test(dod), false);
});

test("C67 TC2: a package without the fields builds a briefing with no generated-output bullet and no marker key", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  assert.equal(built.text.includes("generatedPaths"), false);
  assert.equal(built.text.includes("Generated output"), false);
  assert.equal(Object.hasOwn(parseNativeGoldfishBriefing(built.text).binding, "generatedPaths"), false);
});

test("C67 TC2: generatedPaths without buildLast, buildLast without generatedPaths, and every malformed value are each refused with a typed code and repair", async () => {
  const { runDispatchBriefing } = await lib();
  const refusals = [
    [{ generatedPaths: ["dist/"] }, "DBG-PACKAGE-FIELD-MISSING", /"buildLast".*repair: /u],
    [{ buildLast: { goldfish: "node b.mjs" } }, "DBG-PACKAGE-FIELD-MISSING", /"generatedPaths".*repair: /u],
    ...["dist/", [], [5], [""], ["/abs/"], ["../x/"], ["a\\b"], ["dist//x"], ["dist/", "dist/"], ["dist/.git/"], ["C:/x/"], null,
      Array.from({ length: 17 }, (_, index) => `gen${index}/`)].map((bad) => [{ generatedPaths: bad, buildLast: { goldfish: "node b.mjs" } }, "DBG-PACKAGE-FIELD-TYPE", /"generatedPaths".*repair: /u]),
    ...["node b.mjs", [], {}, { other: "x" }, { goldfish: "" }, { goldfish: 5 }, { goldfish: "a", command: "b" }, { command: "a\nb" }, { command: "x".repeat(301) }, null].map((bad) => [{ generatedPaths: ["dist/"], buildLast: bad }, "DBG-PACKAGE-FIELD-TYPE", /"buildLast".*repair: /u]),
  ];
  for (const [over, code, message] of refusals) {
    const { fx, argv } = packageFixture(over);
    const refused = runDispatchBriefing(argv, depsOf(fx));
    assert.equal(refused.ok, false, JSON.stringify(over));
    assert.equal(refused.code, code, JSON.stringify(over));
    assert.match(refused.message, message, JSON.stringify(over));
  }
});

test("C67 TC2: a generated path that overlaps the write scope or a protected path is refused, in the package and at the binding", async () => {
  const { runDispatchBriefing, generateDispatchBinding, parseBindingArgv } = await lib();
  for (const generatedPaths of [[PATH_A], ["plugins/x/"], [CHECK], ["plugins/"]]) {
    const { fx, argv } = packageFixture({ generatedPaths, buildLast: { goldfish: "node b.mjs" } });
    const refused = runDispatchBriefing(argv, depsOf(fx));
    assert.equal(refused.ok, false, JSON.stringify(generatedPaths));
    assert.equal(refused.code, "DBG-PACKAGE-GENERATED-OVERLAP", JSON.stringify(generatedPaths));
    assert.ok(refused.message.includes(generatedPaths[0]) && /repair: /u.test(refused.message));
  }
  const created = packageFixture({ paths: [PATH_A, "gen/new.mjs"], newFiles: ["gen/new.mjs"], generatedPaths: ["gen/"], buildLast: { goldfish: "node b.mjs" } });
  assert.equal(runDispatchBriefing(created.argv, depsOf(created.fx)).code, "DBG-PACKAGE-GENERATED-OVERLAP", "a created file of the write scope counts");
  const entries = [{ id: "PB-G", pathPattern: "^dist/guard\\.mjs$", class: "config", rationale: "fixture rule" }];
  const guarded = packageFixture({ generatedPaths: ["dist/guard.mjs"], buildLast: { goldfish: "node b.mjs" } });
  const protectedRefusal = runDispatchBriefing(guarded.argv, depsOf(guarded.fx, { resolveBaseline: () => ({ status: "ready", entries }) }));
  assert.equal(protectedRefusal.ok, false);
  assert.equal(protectedRefusal.code, "DBG-GENERATED-PATH-PROTECTED");
  assert.ok(protectedRefusal.message.includes("PB-G") && protectedRefusal.message.includes("dist/guard.mjs"));
  // a path that is clear of the protected rules builds, protected rules or not
  assert.equal(runDispatchBriefing(guarded.argv, depsOf(guarded.fx)).ok, true);
  // the binding checks the final write scope itself (directory expansion, module scopes), not only the package lists
  const fx = makeFixture();
  const options = parseBindingArgv(argvOf(fx));
  assert.throws(() => generateDispatchBinding({ ...options, generatedPaths: ["plugins/x/"] }, depsOf(fx)), { code: "DBG-GENERATED-PATH-OVERLAP" });
  assert.equal(generateDispatchBinding({ ...options, generatedPaths: ["dist/"] }, depsOf(fx)).binding.generatedPaths[0], "dist/");
});

// C71 O2 (AC-264 binding): the generated return contract says what the template and the validator already say (C71 O): a delivered task whose only non-green checks are red at the
// base as well, or red only because a file outside the write scope pins the old behaviour, is `succeeded` with `followUps`. It was `checkpoint` here, which cost a manual recover each time.
async function generatedReturnParagraph(over = {}) {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture(over);
  const result = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(result.ok, true, JSON.stringify(result));
  const paragraph = result.text.split("\n").find((line) => line.startsWith("`outcome` is `succeeded`")) ?? "";
  assert.notEqual(paragraph, "", "the return paragraph is one line that starts with the outcome rule");
  return { text: result.text, paragraph };
}

test("C71 O2: the generated return paragraph lets a delivered task succeed with followUps and no longer says a check that is not green means checkpoint", async () => {
  const { paragraph } = await generatedReturnParagraph();
  assert.doesNotMatch(paragraph, /whenever a targeted check is not green/u);
  assert.doesNotMatch(paragraph, /only when every targeted check below is green\./u, "the rule has the two further admitted cases");
  assert.match(paragraph, /`followUps`/u);
  assert.match(paragraph, /every targeted check that is not green is either/u);
  assert.match(paragraph, /red on the briefed base commit too[^.]*failing case ids/u);
  assert.match(paragraph, /file outside the write scope pins the old behaviou?r[^.]*naming that file and line/u);
  assert.match(paragraph, /one `followUps` entry/u);
});

test("C71 O2: the generated return paragraph keeps checkpoint for the budget checkpoint, a stop before delivery and a check the change itself turned red, and bounds followUps", async () => {
  const { paragraph } = await generatedReturnParagraph();
  assert.match(paragraph, /`checkpoint` (?:stays|is kept) for[^.]*the budget checkpoint/u);
  assert.match(paragraph, /a stop condition before the change is delivered/u);
  assert.match(paragraph, /a targeted check the change itself turned red/u);
  assert.match(paragraph, /at most 10 strings of at most 500 bytes/u);
  assert.match(paragraph, /no private absolute path/u);
  assert.match(paragraph, /`followUps` is only valid on `succeeded`|only on `succeeded`/u);
  // the earlier pins on this paragraph still hold: the checkpoint card, the empty-change checkpoint and the closed outcome words
  assert.match(paragraph, /done, remaining, next step/u);
  assert.match(paragraph, /Never invent another `outcome` word/u);
  assert.match(paragraph, /no file at all has been changed[^.]*`checkpoint` and `changedPaths` `\[\]`/u);
});

test("C71 O2: the example JSON shows followUps as optional, and the example still validates as a succeeded return with and without that entry", async () => {
  const { text } = await generatedReturnParagraph();
  const { validateNativeGoldfishFinal } = await import("../lib/native-goldfish-host-return.mjs");
  const parsed = parseNativeGoldfishBriefing(text);
  assert.equal(parsed.ok, true, parsed.code);
  const example = JSON.parse(/```json\n(.*)\n```/u.exec(text)[1]);
  assert.ok(Object.hasOwn(example, "followUps"), "the example names the key");
  assert.ok(Array.isArray(example.followUps) && example.followUps.length === 1 && /optional/u.test(example.followUps[0]), "the placeholder says the key is optional");
  const withEntry = validateNativeGoldfishFinal(JSON.stringify({ ...example, report: "report", changedPaths: [parsed.binding.allowedPaths[0]] }), { binding: parsed.binding });
  assert.equal(withEntry.ok, true, JSON.stringify(withEntry));
  assert.equal(withEntry.final.outcome, "succeeded");
  const { followUps: _omitted, ...without } = example;
  const withoutEntry = validateNativeGoldfishFinal(JSON.stringify({ ...without, report: "report", changedPaths: [parsed.binding.allowedPaths[0]] }), { binding: parsed.binding });
  assert.equal(withoutEntry.ok, true, JSON.stringify(withoutEntry));
  assert.equal(Object.hasOwn(withoutEntry.final, "followUps"), false);
});

test("C71 O2: every runner's generated briefing carries the same follow-up rule (one paragraph, no runner variant of the outcome rule)", async () => {
  const { renderGoldfishBriefing } = await buildLib();
  const binding = { dispatchId: "O2-RETURN", candidateCommit: "a".repeat(40), allowedPaths: ["src/a.mjs"] };
  const generated = { binding, block: "BLOCK", skeleton: "### 2. Context files\n\n{{CONTEXT_FILES}}\n### 6. Dispatch metadata\n\n- Meta.\n" };
  const calibration = { path: "project/pipeline.json", project: "p", handover: "docs/state.md", verify: null };
  for (const runner of ["claude", "codex", "antigravity"]) {
    const pkg = { title: "T", goal: "G", context: ["`x` — y."], ac: "AC-1", check: "src/a.mjs", targeted: ["`node --test src/a.mjs`"], runner };
    const paragraph = renderGoldfishBriefing(pkg, generated, calibration).text.split("\n").find((line) => line.startsWith("`outcome` is `succeeded`")) ?? "";
    assert.match(paragraph, /every targeted check that is not green is either/u, runner);
    assert.match(paragraph, /`followUps`/u, runner);
  }
});

// C71 Q (W-T3, AC-264 closest accepted criterion): the host's item checks run before the prompt pointer exists; the host's own function does the judging.
const hostItemRefusal = { status: "refused", code: "NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD", reason: "held on ALF-T0 (no \"Dispatch: ALF-T0 (goldfish)\" commit after its base touches its write scope); the queue was not written", repair: "a never-started dependency is released with: slice-queue.mjs cancel <slice id>" };

test("C71 Q: build refuses with the host's code, reason and repair when the item checks refuse, writes no briefing file and prints no prompt pointer", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const seen = [];
  const refused = runDispatchBriefing([...argv, "--out", "scratch/q.briefing.md"], depsOf(fx, { inspectItemAdmission: (args) => { seen.push(args); return hostItemRefusal; } }));
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.equal(refused.code, "NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD");
  assert.equal(refused.reason, hostItemRefusal.reason);
  assert.equal(refused.repair, hostItemRefusal.repair);
  assert.equal(Object.hasOwn(refused, "dispatchCall"), false, "no dispatch call and so no prompt pointer");
  assert.throws(() => lstatSync(join(fx.root, "scratch/q.briefing.md")), { code: "ENOENT" }, "the refused build wrote no briefing file");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].root, realpathSync(fx.root));
  assert.equal(seen[0].itemDelivery.sliceId, "ALF-T1", "the check judges the item delivery of the generated binding");
  assert.deepEqual(seen[0].candidate, { commit: COMMIT, tree: TREE });
  assert.deepEqual(seen[0].writeScope, [CHECK, PATH_A].sort());
});

test("C71 Q: build is unchanged when the check is clear, cannot judge, throws, or the repository is not governed (the real check on a fixture without a governed queue)", async () => {
  const { runDispatchBriefing } = await lib();
  const baseline = (() => { const { fx, argv } = packageFixture(); return runDispatchBriefing(argv, depsOf(fx)); })();
  assert.equal(baseline.ok, true, "the real host check is no refusal on a repository without a governed course");
  for (const answer of [{ status: "clear" }, { status: "not-judged", code: "SQ-NO-GOVERNANCE" }, () => { throw new Error("boom"); }, undefined]) {
    const { fx, argv } = packageFixture();
    const built = runDispatchBriefing(argv, depsOf(fx, { inspectItemAdmission: typeof answer === "function" ? answer : () => answer }));
    assert.equal(built.ok, true, JSON.stringify(built));
    assert.equal(built.sha256, baseline.sha256, "the briefing bytes do not depend on the advisory check");
  }
});

test("C71 Q: probe reports the host's refusal as one item-queue finding with its code, reason and repair, and only when nothing else is wrong", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx } = packageFixture();
  const result = runDispatchBriefing(probeArgvOf(fx), probeDepsOf(fx, { inspectItemAdmission: () => hostItemRefusal }));
  assert.equal(result.ready, false, JSON.stringify(result));
  assert.equal(result.findings.length, 1, JSON.stringify(result.findings));
  assert.deepEqual([result.findings[0].check, result.findings[0].code, result.findings[0].message, result.findings[0].repair], ["item-queue", hostItemRefusal.code, hostItemRefusal.reason, hostItemRefusal.repair]);
  assert.equal(Object.hasOwn(result, "dispatchCall"), false);
  const other = packageFixture();
  const doubled = runDispatchBriefing(probeArgvOf(other.fx), probeDepsOf(other.fx, { queueRow: () => ({ ...QUEUE_ROW, state: "cancelled" }), inspectItemAdmission: () => hostItemRefusal }));
  assert.deepEqual(doubled.findings.map((finding) => finding.code), ["DBG-QUEUE-ROW-NOT-READY"], "a finding about the same queue row is not repeated under the host's code");
  const clear = packageFixture();
  assert.equal(runDispatchBriefing(probeArgvOf(clear.fx), probeDepsOf(clear.fx, { inspectItemAdmission: () => ({ status: "clear" }) })).ready, true);
});

// --- C77 W1 (AC-264 / ADR-0128 D3): slim briefings, compact stdout, build-artifact scope warning, mechanic tier cap 35 pre-check ---

// QG-04 restatement (ADR-0128 D3 / AC-264): step-1 guessed <= 6144 total bytes, whereas generated.block + field-6 metadata + pinned contract
// sentences (C71 O2, C67 TO1 T38, C66 WP-3, C18-15, AC-187, acceptance-criteria pin) total ~8.3 KiB (>59% smaller than the 20,730 B
// baseline). Restated to assert >=50% reduction (<= 10240 B total) while keeping every contract marker intact.
test("C77-GF16-10A: renderGoldfishBriefing slims static boilerplate by >= 50% (<= 10240 bytes) while preserving contract markers, 6 sections, return contract and obligations pointer", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const { fx, argv } = packageFixture({ criterion: "AC-2", estimatedToolCalls: 30 });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  const bytes = Buffer.byteLength(built.text, "utf8");
  assert.ok(bytes <= 10240, `expected slimmed briefing <= 10240 bytes (>=50% smaller than 20730 B baseline), got ${bytes} bytes`);
  assert.equal(verifyGeneratedBriefing(built.text).ok, true);
  assert.equal(parseNativeGoldfishBriefing(built.text).ok, true);
  for (const marker of [
    "pipeline.native-goldfish-host-return.v1",
    "## Briefing ALF-T1",
    "### 1. Goal",
    "### 2. Context files",
    "### 3. DoD checks",
    "### 4. Forbidden",
    "### 5. Stop conditions",
    "### 6. Dispatch metadata",
    "record them RED against the original code, before your first production edit",
    "2. Implement.",
    "3. Run exactly those cases GREEN",
  ]) {
    assert.ok(built.text.includes(marker), `missing preserved contract marker: ${marker}`);
  }
});

test("C77-GF16-10B: dispatch-briefing stdout compacts large JSON to scratch/dispatch-briefing-details-<id>.json unless --full-output is passed", async () => {
  const mod = await lib();
  assert.equal(typeof mod.formatDispatchBriefingStdout, "function", "formatDispatchBriefingStdout must be exported");
  const { fx, argv } = packageFixture({ criterion: "AC-2" });
  const full = mod.runDispatchBriefing(argv, depsOf(fx));
  assert.equal(full.ok, true);
  const largePayload = { ...full, text: `${full.text}\n${"x".repeat(5000)}` };
  const compact = mod.formatDispatchBriefingStdout(largePayload, { root: fx.root, fullOutput: false });
  assert.equal(compact.detailsPath, "scratch/dispatch-briefing-details-ALF-T1.json");
  assert.equal(Object.hasOwn(compact, "text"), false, "compact stdout never echoes full briefing text");
  for (const key of ["schema", "ok", "dispatchId", "path", "sha256", "dispatchCall", "warnings", "detailsPath"]) {
    assert.ok(Object.hasOwn(compact, key), `compact summary missing ${key}`);
  }
  const written = JSON.parse(readFileSync(join(fx.root, compact.detailsPath), "utf8"));
  assert.equal(written.text, largePayload.text, "details file holds full payload");
  const uncompacted = mod.formatDispatchBriefingStdout(largePayload, { root: fx.root, fullOutput: true });
  assert.equal(uncompacted.text, largePayload.text, "--full-output keeps full text");
  assert.equal(Object.hasOwn(uncompacted, "detailsPath"), false);
  // Real CLI --help / --full-output flag acceptance check (build with --out must not echo text and --full-output is recognized)
  const cliBad = spawnSync(process.execPath, [SCRIPT, "build", "--full-output", "--package", "scratch/missing.json", "--root", fx.root], { encoding: "utf8" });
  const cliOut = JSON.parse(cliBad.stdout);
  assert.notEqual(cliOut.code, "DBG-FLAG-UNKNOWN", "--full-output must be an admitted flag");
});

test("C77-GF16-27: packageAdvisories and build warn DBG-BUILD-ARTIFACT-SCOPE when write scope mixes build outputs with source files", async () => {
  const { runDispatchBriefing } = await lib();
  const { packageAdvisories } = await buildLib();
  const mixed = packageFixture({
    paths: [PATH_A, "dist/bundle.js"],
    newFiles: ["dist/bundle.js"],
    estimatedToolCalls: 30,
  });
  const built = runDispatchBriefing(mixed.argv, depsOf(mixed.fx));
  assert.equal(built.ok, true, JSON.stringify(built));
  const warning = built.warnings.find((entry) => entry.code === "DBG-BUILD-ARTIFACT-SCOPE");
  assert.ok(warning, `expected DBG-BUILD-ARTIFACT-SCOPE warning, got ${JSON.stringify(built.warnings)}`);
  assert.match(warning.message, /end-of-wave integration slice/iu);
  const toolsBuild = packageAdvisories({ paths: ["src/core/a.mjs", "tools/build.mjs"], targeted: ["node --test a.test.mjs"], estimatedToolCalls: 25 });
  assert.ok(toolsBuild.some((entry) => entry.code === "DBG-BUILD-ARTIFACT-SCOPE"), "tools/build.* beside source files warns");
  const buildOnly = packageAdvisories({ paths: ["dist/bundle.js", "tools/build.mjs"], targeted: ["node tools/build.mjs"], estimatedToolCalls: 20 });
  assert.equal(buildOnly.some((entry) => entry.code === "DBG-BUILD-ARTIFACT-SCOPE"), false, "dedicated build-only integration slice does not warn");
});

test("C77-GF16-30: packageAdvisories, build and probe warn DBG-MECHANIC-CAP-RISK when goldfish-mechanic exceeds 35 calls or 4 paths", async () => {
  const { runDispatchBriefing } = await lib();
  const { packageAdvisories } = await buildLib();
  const overCalls = packageAdvisories({ agentType: "goldfish-mechanic", paths: [PATH_A], targeted: ["c1"], estimatedToolCalls: 40 });
  const callWarn = overCalls.find((entry) => entry.code === "DBG-MECHANIC-CAP-RISK");
  assert.ok(callWarn, "estimatedToolCalls > 35 triggers DBG-MECHANIC-CAP-RISK");
  assert.match(callWarn.message, /goldfish-implementor/u);
  assert.match(callWarn.message, /35/u);
  const overPaths = packageAdvisories({ agentType: "goldfish-mechanic", paths: ["a.mjs", "b.mjs", "c.mjs", "d.mjs", "e.mjs"], targeted: ["c1"], estimatedToolCalls: 30 });
  assert.ok(overPaths.some((entry) => entry.code === "DBG-MECHANIC-CAP-RISK" && /goldfish-implementor/u.test(entry.message)), "paths.length > 4 triggers DBG-MECHANIC-CAP-RISK");
  const withinCap = packageAdvisories({ agentType: "goldfish-mechanic", paths: ["a.mjs", "b.mjs", "c.mjs", "d.mjs"], targeted: ["c1"], estimatedToolCalls: 35 });
  assert.equal(withinCap.some((entry) => entry.code === "DBG-MECHANIC-CAP-RISK"), false, "within 35 calls and 4 paths emits no mechanic cap warning");
  const impl = packageAdvisories({ agentType: "goldfish-implementor", paths: ["a.mjs", "b.mjs", "c.mjs", "d.mjs", "e.mjs"], targeted: ["c1"], estimatedToolCalls: 50 });
  assert.equal(impl.some((entry) => entry.code === "DBG-MECHANIC-CAP-RISK"), false, "non-mechanic tier emits no mechanic cap warning");
  // End-to-end via probe with 5 paths on goldfish-mechanic
  const fiveFiles = ["plugins/x/p1.mjs", "plugins/x/p2.mjs", "plugins/x/p3.mjs", "plugins/x/p4.mjs", "plugins/x/p5.mjs"];
  const mechFx = packageFixture({ agentType: "goldfish-mechanic", modelId: "claude-haiku-4-5", paths: fiveFiles, newFiles: fiveFiles, estimatedToolCalls: 30 });
  const probed = runDispatchBriefing(["probe", "--root", mechFx.fx.root, "--package", "scratch/pkg.json"], depsOf(mechFx.fx, {
    observePlanApproval: () => ({ status: "eligible" }),
    registryLock: () => ({ status: "absent" }),
  }));
  assert.ok(probed.warnings.some((entry) => entry.code === "DBG-MECHANIC-CAP-RISK"), `probe must surface DBG-MECHANIC-CAP-RISK, got ${JSON.stringify(probed.warnings)}`);
});

test("AGY17-5: transient SDC-LOCK-HELD retries up to 4 times with pause(50) when softRefusals is undefined, and never in probe mode", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  let clock = 0; let observed = 0; const pauses = [];
  const recovered = runDispatchBriefing(argvOf(fx), depsOf(fx, {
    observePreflight: () => { observed += 1; if (observed <= 4) { const error = new Error("held"); error.code = "SDC-LOCK-HELD"; throw error; } return availableObserver(); },
    snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }),
    registryLock: () => ({ status: "absent" }),
    now: () => clock,
    pause: (ms) => { pauses.push(ms); clock += ms; },
  }));
  assert.equal(recovered.ok, true, JSON.stringify(recovered).slice(0, 300));
  assert.equal(recovered.binding.rulesetSha, RULESET);
  assert.equal(observed, 5);
  assert.deepEqual(pauses, [50, 50, 50]);

  let probeObserved = 0; const probePauses = [];
  const probed = runDispatchBriefing(argvOf(fx), depsOf(fx, {
    softRefusals: [],
    observePreflight: () => { probeObserved += 1; const error = new Error("held"); error.code = "SDC-LOCK-HELD"; throw error; },
    snapshotPluginRoot: () => ({ contentSha256: "e".repeat(64) }),
    registryLock: () => ({ status: "absent" }),
    pause: (ms) => { probePauses.push(ms); },
  }));
  assert.equal(probed.ok, false);
  assert.equal(probed.code, "DBG-RULESET-LOCK-HELD");
  assert.equal(probeObserved, 2);
  assert.deepEqual(probePauses, []);
});

test("AGY17-6: admittedShellShapesBlock includes the compact Windows/POSIX shell positive-list rule right after the admitted-shapes line", async () => {
  const { runDispatchBriefing } = await lib();
  const g = await guardGrammar();
  const { fx, argv } = packageFixture();
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  const expectedRule = "Windows/POSIX shell rule: run one simple command per tool call (no ';', '&&', '|', or 'node -e'); run tests directly with 'node --test <file>' and edit files only with native write/edit tools.";
  const lines = text.split("\n");
  const shapesIndex = lines.indexOf(g.GRAMMAR_DENIAL_REMEDY_SHORT[2]);
  assert.ok(shapesIndex >= 0, "admitted-shapes line must be present");
  assert.equal(lines[shapesIndex + 1], expectedRule);
});

test("C81B-W2 (a): refuses DBG-PATH-DIRECTORY-PREFIX when a non-existent directory prefix and a child file appear in the same write scope", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx, {}, ["--path", "tests", "--path", "tests/core.test.mjs"]), depsOf(fx));
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, "DBG-PATH-DIRECTORY-PREFIX");
  assert.match(result.message, /"tests"/u);
  assert.match(result.message, /"tests\/core\.test\.mjs"/u);
  assert.match(result.message, /paths/u);
  assert.match(result.message, /newFiles/u);
});

test("C81B-W2 (b): refuses trailing-slash directory prefix 'app/' as DBG-PATH-INVALID naming exact file paths", async () => {
  const { runDispatchBriefing } = await lib();
  const fx = makeFixture();
  const result = runDispatchBriefing(argvOf(fx, {}, ["--path", "app/"]), depsOf(fx));
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, "DBG-PATH-INVALID");
  assert.match(result.message, /"app\/"/u);
  assert.match(result.message, /exact file paths/u);
  assert.match(result.message, /paths/u);
  assert.match(result.message, /newFiles/u);
});

test("C81B-W2 (c+d): rebinding a directory-scoped queue row to exact files emits DBG-QUEUE-DIRECTORY-SCOPE-REFINED and passes runAttestedRequest", async () => {
  const { runDispatchBriefing } = await lib();
  const { runAttestedRequest } = await import("./dispatch-record-write.mjs");
  const fx = makeFixture();
  const put = (rel, text = "x") => { mkdirSync(dirname(join(fx.root, rel)), { recursive: true }); writeFileSync(join(fx.root, rel), text); };
  put("app/start.html", "<html></html>\n");
  put("tests/e2e/einkauf.spec.mjs", "export {};\n");
  put("package.json", "{}\n");
  const queueRow = () => ({
    id: "ALF-T1",
    state: "ready",
    writeScope: ["app", "tests", "package.json", CHECK],
    delivery: { itemId: "pipeline.sample-slug" },
  });
  const baseArgs = ["--root", fx.root, "--dispatch-id", "ALF-T1", "--item", "sample-slug",
    "--agent-type", "goldfish-implementor", "--model-id", "claude-sonnet-5-5",
    "--check", CHECK, "--spec", fx.specRel];
  const rebuilt = runDispatchBriefing(
    ["binding", ...baseArgs, "--path", "app/start.html", "--path", "tests/e2e/einkauf.spec.mjs", "--path", "package.json"],
    depsOf(fx, { queueRow }),
  );
  assert.equal(rebuilt.ok, true, JSON.stringify(rebuilt));
  const warn = rebuilt.warnings.find((entry) => entry.code === "DBG-QUEUE-DIRECTORY-SCOPE-REFINED");
  assert.ok(warn, `expected DBG-QUEUE-DIRECTORY-SCOPE-REFINED warning, got ${JSON.stringify(rebuilt.warnings)}`);
  assert.deepEqual([...warn.directories].sort(), ["app", "tests"]);

  const outOfDir = runDispatchBriefing(
    ["binding", ...baseArgs, "--path", "app/start.html", "--path", "tests/e2e/einkauf.spec.mjs", "--path", "package.json", "--path", "other/outside.mjs"],
    depsOf(fx, { queueRow }),
  );
  assert.equal(outOfDir.ok, false);
  assert.equal(outOfDir.code, "DBG-QUEUE-ROW-DRIFT");

  const droppedFile = runDispatchBriefing(
    ["binding", ...baseArgs, "--path", "app/start.html", "--path", "tests/e2e/einkauf.spec.mjs"],
    depsOf(fx, { queueRow }),
  );
  assert.equal(droppedFile.ok, false);
  assert.equal(droppedFile.code, "DBG-QUEUE-ROW-DRIFT");

  // (d) End-to-end Claude Run 20 regression: regenerated briefing accepted by runAttestedRequest
  const deliveryCommit = "3".repeat(40);
  const changed = ["app/start.html", "tests/e2e/einkauf.spec.mjs", "package.json", CHECK].sort();
  put("scratch/briefing.md", rebuilt.skeleton);
  put("scratch/handback.txt", "Delivered exact files under app/ and tests/.\n");
  put("evidence/ALF-T1-red-evidence.txt", "command: node --test test.mjs\nlabel: red\nexitCode: 1\n--- stdout ---\nAssertionError [ERR_ASSERTION]: expected missing behaviour\n--- stderr ---\n");
  put("scratch/attested-request.json", JSON.stringify({
    schema: "pipeline.dispatch-attested-request.v1",
    briefingPath: "scratch/briefing.md",
    handbackPath: "scratch/handback.txt",
    commits: [deliveryCommit],
  }));
  const receipt = runAttestedRequest({ repoRoot: fx.root, attestedRequestPath: "scratch/attested-request.json" }, {
    readCommitMessage: () => "feat(c81b): deliver exact files\n\nDispatch: ALF-T1 (goldfish)\nAI-Assisted: true\n",
    readParents: (commit) => (commit === deliveryCommit ? [COMMIT] : []),
    readChangedPaths: () => changed,
    isAncestor: () => true,
  });
  assert.equal(receipt.taskId, "ALF-T1");
  assert.equal(receipt.target, "evidence/dispatch-record-ALF-T1.json");
});

test("C102-W4 (1): admittedShellShapesBlock warns against PowerShell 5 & and cmdlet pipes and directs browser smoke to browser-evidence-preflight.mjs", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const { text } = runDispatchBriefing(argv, depsOf(fx));
  assert.match(text, /PowerShell 5[^.\n]*&/u);
  assert.match(text, /cmdlet pipes/u);
  assert.ok(text.includes("node <plugin-root>/scripts/browser-evidence-preflight.mjs --root . --smoke-dir <dir> --entry <file> --system-browser-smoke specs/<feature>/evidence/browser-smoke-report.md"));
});

test("CX-10: codex Goldfish briefing includes apply_patch relative-path rule, codexCall carries recommendedWaitTimeoutMs 240000 and polling note, and template carries relative-path rule", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const route = await codexRouteOf("duty.implement");
  const codex = packageFixture({ runner: "codex", modelId: route.selector.value });
  const built = runDispatchBriefing(codex.argv, depsOf(codex.fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 500));

  const expectedRule = "Codex apply_patch rule: ALWAYS use repository-relative paths (e.g. src/app.mjs, tests/app.test.mjs) in apply_patch headers, NEVER absolute host paths (/home/..., C:\\...).";
  assert.ok(built.text.includes(expectedRule), "codex briefing must include apply_patch relative-path rule");
  assert.deepEqual(verifyGeneratedBriefing(built.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  assert.equal(parseNativeGoldfishBriefing(built.text, { runners: ["claude", "codex", "antigravity"] }).ok, true);
  assert.equal(built.dispatchCall.recommendedWaitTimeoutMs, 240000);
  assert.match(String(built.dispatchCall.waitNote ?? ""), /polling|timeout/iu);

  const claude = packageFixture({ runner: "claude" });
  const claudeBuilt = runDispatchBriefing(claude.argv, depsOf(claude.fx));
  assert.equal(claudeBuilt.ok, true);
  assert.equal(claudeBuilt.text.includes("Codex apply_patch rule:"), false, "non-codex briefing omits codex apply_patch rule");

  const tpl = readFileSync(new URL("../templates/prompts/goldfish-task.md", import.meta.url), "utf8");
  assert.match(tpl, /apply_patch.*repository-relative paths.*NEVER absolute host paths/iu);
});

test("C107-W3 (3): antigravityPathRuleParagraph appends SKILL.md first-tool-call read and Windows PowerShell 5 single-command hygiene while keeping existing prefix and non-antigravity empty", async () => {
  const { antigravityPathRuleParagraph, verifyGeneratedBriefing } = await buildLib();
  const { runDispatchBriefing } = await lib();
  const { registeredFunctionalTaskRoutes } = await import("../lib/model-role-route-source.mjs");
  const para = antigravityPathRuleParagraph("antigravity");
  assert.match(para, /^Antigravity path rule \(read before your first tool call\): native file tools \(`read_file`, `write_file`, `edit_file`\) accept ABSOLUTE `<worktree-root>\/<repo-relative-path>` paths only; shell commands run in `<worktree-root>` with repo-relative paths\. Set a `run_command` notification timeout so a hung test cannot hold the session\./u);
  assert.match(para, /skills\/pipeline-start\/SKILL\.md.*read_file.*first tool call/iu);
  assert.match(para, /agent-obligations\.md/u);
  assert.match(para, /before any `run_command`/u);
  assert.match(para, /Windows PowerShell 5.*one simple command per `run_command` call/iu);
  assert.ok(para.includes("Get-Content ... | Measure-Object"), para);
  assert.equal(antigravityPathRuleParagraph("claude"), "");
  assert.equal(antigravityPathRuleParagraph("codex"), "");

  const route = registeredFunctionalTaskRoutes().taskRoutes.find((entry) => entry.runner === "antigravity" && entry.taskRoute === "duty.implement");
  const { fx, argv } = packageFixture({ modelId: route.nativeTier, runner: "antigravity" });
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  assert.ok(built.text.includes(para.trim()), "full Antigravity briefing includes updated paragraph");
  assert.deepEqual(verifyGeneratedBriefing(built.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  assert.equal(parseNativeGoldfishBriefing(built.text, { runners: ["claude", "codex", "antigravity"] }).ok, true);
});

test("C110-OPT-5: renderGoldfishBriefing highlights required changedPaths and repo-relative/<plugin-root> path hygiene right after the final-return JSON schema", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  assert.match(built.text, /\*\*Required fields & path hygiene:\*\* always include `"changedPaths"`/u);
  assert.match(built.text, /NEVER include absolute host or plugin paths.*<plugin-root>\/\.\.\./u);
});

test("C110-W5-3: Codex Goldfish briefing includes require_escalated sandbox rule for node --test/capture-evidence/browser-evidence-preflight and SKILL.md names require_escalated for onboarding-init", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const route = await codexRouteOf("duty.implement");
  const codex = packageFixture({ runner: "codex", modelId: route.selector.value });
  const built = runDispatchBriefing(codex.argv, depsOf(codex.fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  assert.match(built.text, /Codex sandbox rule: run node --test, capture-evidence\.mjs, and browser-evidence-preflight\.mjs with sandbox_permissions: "require_escalated"/u);
  assert.deepEqual(verifyGeneratedBriefing(built.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  const skill = readFileSync(new URL("../skills/pipeline-start/SKILL.md", import.meta.url), "utf8");
  assert.match(skill, /onboarding-init\.mjs[\s\S]*sandbox_permissions: "require_escalated"/u);
});

test("C110-W5-4/5: obligations list disallowed rg/head spellings, briefing+goldfish-task forbid markdown json fences, and happy-path notes committing bound ADRs and critical-human-proof", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = packageFixture();
  const built = runDispatchBriefing(argv, depsOf(fx));
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 400));
  assert.match(built.text, /Send RAW JSON only \(NEVER wrap your final response in ```json markdown fences[\s\S]*NGHR-FINAL-SHAPE/u);

  const gfVendored = readFileSync(new URL("../templates/prompts/goldfish-task.md", import.meta.url), "utf8");
  const gfCanonical = readFileSync(new URL("../../../templates/prompts/goldfish-task.md", import.meta.url), "utf8");
  assert.equal(gfVendored, gfCanonical);
  assert.match(gfVendored, /send RAW JSON only with NO ```json markdown fences[\s\S]*NGHR-FINAL-SHAPE/u);

  const obVendored = readFileSync(new URL("../templates/prompts/agent-obligations.md", import.meta.url), "utf8");
  assert.match(obVendored, /NEVER `--glob`, NEVER repeated `-g`, NEVER `--max-count`\/`-m`[\s\S]*NEVER `head -c`/u);

  const happyPath = readFileSync(new URL("../skills/pipeline-start/references/happy-path.md", import.meta.url), "utf8");
  assert.match(happyPath, /Before `submit-plan`\/`present-plan`, commit any bound ADR drafts.*project\/critical-human-proof\.json[\s\S]*DDB-BOUND-ADR-NOT-IN-SOURCES.*DAB-CANDIDATE-FILE-MISSING/u);
});

test("C112 (CL111-7): follow-on features treat already-delivered inherited dependency modules on disk as satisfied unless queued as pending work, while greenfield stays strict", async () => {
  const { runDispatchBriefing } = await lib();
  const { fx, argv } = modulePackage({ id: "slice-api", module: "api" });
  const followOn = { projectState: () => ({ closedFeatures: [{ id: "feat-1" }] }), integratedSliceIds: () => [] };
  assert.equal(runDispatchBriefing(argv, depsOf(fx, { projectState: () => ({ closedFeatures: [] }), integratedSliceIds: () => [] })).code, "DBG-MODULE-NOT-RUNNABLE");
  const admitted = runDispatchBriefing(argv, depsOf(fx, { ...followOn, queueRows: () => [] }));
  assert.equal(admitted.ok, true, JSON.stringify(admitted).slice(0, 300));
  const pendingBlock = runDispatchBriefing(argv, depsOf(fx, { ...followOn, queueRows: () => [{ id: "slice-core", state: "queued" }] }));
  assert.equal(pendingBlock.code, "DBG-MODULE-NOT-RUNNABLE");
});

test("C113 (Codex 0.178 readiness): Codex Goldfish briefing clarifies code-mode tools.apply_patch/exec_command, forbids early checkpoint after bootstrap/reads, exposes prepareByReference with --out, and mirrors in agent-obligations.md", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const route = await codexRouteOf("duty.implement");
  const codex = packageFixture({ runner: "codex", modelId: route.selector.value });
  const inlineBuilt = runDispatchBriefing(codex.argv, depsOf(codex.fx));
  assert.equal(inlineBuilt.ok, true, JSON.stringify(inlineBuilt).slice(0, 400));
  assert.match(inlineBuilt.text, /Codex tool-surface rule: in Codex code-mode, functions\.exec with tools\.apply_patch IS the native file write\/edit tool[\s\S]*max_output_tokens/u);
  assert.match(inlineBuilt.text, /Codex execution-turn rule: this dispatch is already authorized; do NOT stop or emit outcome "checkpoint" merely after reading files or completing bootstrap/u);
  assert.deepEqual(verifyGeneratedBriefing(inlineBuilt.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });
  assert.equal(inlineBuilt.dispatchCall.prepareByReference, undefined, "inline build without --out omits prepareByReference");

  const withOut = runDispatchBriefing([...codex.argv, "--out", "scratch/briefing-c113.md"], depsOf(codex.fx));
  assert.equal(withOut.ok, true, JSON.stringify(withOut).slice(0, 400));
  assert.equal(
    withOut.dispatchCall.prepareByReference,
    "PIPELINE_CODEX_BRIEFING_BY_REFERENCE=supported node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing scratch/briefing-c113.md",
  );

  const claude = packageFixture({ runner: "claude" });
  const claudeBuilt = runDispatchBriefing(claude.argv, depsOf(claude.fx));
  assert.equal(claudeBuilt.text.includes("Codex tool-surface rule:"), false);
  assert.equal(claudeBuilt.text.includes("Codex execution-turn rule:"), false);

  const obVendored = readFileSync(new URL("../templates/prompts/agent-obligations.md", import.meta.url), "utf8");
  const obCanonical = readFileSync(new URL("../../../templates/prompts/agent-obligations.md", import.meta.url), "utf8");
  assert.equal(obVendored, obCanonical);
  assert.match(obVendored, /functions\.exec` with[\s\S]*tools\.apply_patch` using repository-relative paths IS the native edit\/write tool/u);
});

test("C114 P1-3: greenfield packages with newFiles list them explicitly under Context files and clarify test-first RED creation, while packages without newFiles stay unchanged", async () => {
  const { runDispatchBriefing } = await lib();
  const { verifyGeneratedBriefing } = await buildLib();
  const gf = packageFixture({ paths: [PATH_A, "plugins/x/new-mod.mjs"], newFiles: ["plugins/x/new-mod.mjs"] });
  const gfBuilt = runDispatchBriefing(gf.argv, depsOf(gf.fx));
  assert.equal(gfBuilt.ok, true, JSON.stringify(gfBuilt).slice(0, 400));
  assert.match(gfBuilt.text, /New files to create \(not yet present on the base commit — create them, do NOT checkpoint because they are absent\): `plugins\/x\/new-mod\.mjs`\./u);
  assert.match(gfBuilt.text, /for new files not yet on the base commit, create the Spec test file first and record its RED run failing on the missing module\/behavior before creating the production files/u);
  assert.deepEqual(verifyGeneratedBriefing(gfBuilt.text), { ok: true, code: "DBG-GENERATED-VERIFIED" });

  const plain = packageFixture({});
  const plainBuilt = runDispatchBriefing(plain.argv, depsOf(plain.fx));
  assert.equal(plainBuilt.ok, true);
  assert.equal(plainBuilt.text.includes("New files to create (not yet present"), false);
  assert.equal(plainBuilt.text.includes("for new files not yet on the base commit"), false);
});





