#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * guard-dispatch.mjs — D84 hook-level cases.
 *
 * The model of a Claude Task/Agent dispatch comes from the configured routing, never from the session
 * it was launched in. lib/dispatch-model-enforcement.test.mjs pins the decision; these cases prove the
 * hook calls it for both tool names. They live in their own file because hooks/guard-dispatch.test.mjs
 * sits at its accepted line bound.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { devNull } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { recordConsentGiven } from "../lib/onboarding-consent-marker.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { resolveAuthorityArtifactPath } from "../lib/project-authority-read.mjs";

const GUARD = fileURLToPath(new URL("./guard-dispatch.mjs", import.meta.url));
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".."); mkdirSync(join(repoRoot, "scratch"), { recursive: true }); // a fresh checkout has no scratch/
const bindingRepo = mkdtempSync(join(repoRoot, "scratch", "guard-dispatch-model-"));
execFileSync("git", ["init", "-q"], { cwd: bindingRepo });
mkdirSync(join(bindingRepo, ".claude"), { recursive: true });
recordConsentGiven({ rootDir: bindingRepo });
assert.equal(observeGovernanceScope({ rootDir: bindingRepo }).requiresEnforcement, true,
  "guard fixture must be admitted through canonical governance enrollment");
process.once("exit", () => rmSync(bindingRepo, { recursive: true, force: true }));

function run(payload) {
  const res = spawnSync(process.execPath, [GUARD], { input: JSON.stringify(payload), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: bindingRepo } });
  return { code: res.status, stderr: res.stderr ?? "" };
}
const BLOCK = 2, ALLOW = 0;
const cases = [];
const register = (name, runCase) => cases.push({ id: `GD${String(cases.length + 1).padStart(2, "0")}`, name, run: runCase });

register("D84 block a Claude dispatch that names no model, typed and naming the `model` parameter", () => {
  for (const tool_name of ["Task", "Agent"]) {
    const { code, stderr } = run({ tool_name, tool_input: { subagent_type: "general-purpose", prompt: "find where X is defined" } });
    assert.equal(code, BLOCK, `${tool_name}: exit ${code} (expected ${BLOCK}) -- ${stderr.trim().slice(0, 200)}`);
    assert.ok(stderr.includes("DISPATCH-MODEL-MISSING"), `${tool_name}: stderr missing "DISPATCH-MODEL-MISSING"`);
    assert.ok(stderr.includes("`model`"), `${tool_name}: stderr does not name the \`model\` parameter`);
  }
});
// K146 / PO decision batch 17: the old GDM02 allowed general-purpose because the prompt said
// "find". That carrier can write; prompt wording cannot grant a read-only exemption. Preserve
// D84's model-route observation and add a real read-only carrier as the positive control.
register("D84 configured model passes its route check while K146 blocks a write-capable research prompt", () => {
  for (const tool_name of ["Task", "Agent"]) {
    const { code, stderr } = run({ tool_name, tool_input: { subagent_type: "general-purpose", model: "sonnet", prompt: "find where X is defined" } });
    assert.equal(code, BLOCK, `${tool_name}: exit ${code} (expected ${BLOCK}) -- ${stderr.trim().slice(0, 200)}`);
    assert.ok(!stderr.includes("DISPATCH-MODEL"), `${tool_name}: unexpected model finding -- ${stderr.trim().slice(0, 200)}`);
    assert.ok(stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"), `${tool_name}: missing carrier refusal -- ${stderr.trim().slice(0, 200)}`);
  }
  const research = run({ tool_name: "spawn_agent", tool_input: { agent_type: "explorer", message: "find where X is defined" } });
  assert.equal(research.code, ALLOW, `read-only explorer must remain available: ${research.stderr.trim().slice(0, 200)}`);
  const advisor = run({ tool_name: "Task", tool_input: { Subagents: [{ TypeName: "consult-advisor", Role: "Advisor", Prompt: "inspect input.txt", Model: "pro" }] } });
  assert.equal(advisor.code, ALLOW, `read-only Antigravity Advisor must reach its native preparation gate: ${advisor.stderr.trim().slice(0, 200)}`);
  const unknown = run({ tool_name: "Task", tool_input: { Subagents: [{ TypeName: "customer-researcher", Role: "Researcher", Prompt: "inspect input.txt", Model: "flash" }] } });
  assert.equal(unknown.code, BLOCK, `unknown Antigravity carrier must not gain a prompt exemption: ${unknown.stderr.trim().slice(0, 200)}`);
  assert.ok(unknown.stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"), `missing unknown-carrier refusal: ${unknown.stderr.trim().slice(0, 200)}`);
});
register("D84 block a Claude dispatch that names a model no configured duty route selects, typed and naming the configured selectors", () => {
  const { code, stderr } = run({ tool_name: "Agent", tool_input: { subagent_type: "general-purpose", model: "not-a-configured-model", prompt: "find where X is defined" } });
  assert.equal(code, BLOCK, `exit ${code} (expected ${BLOCK}) -- ${stderr.trim().slice(0, 200)}`);
  assert.ok(stderr.includes("DISPATCH-MODEL-UNROUTED"), `stderr missing "DISPATCH-MODEL-UNROUTED" -- ${stderr.trim().slice(0, 200)}`);
});

register("K152B refuse an Antigravity entry without an explicit native Model", () => {
  const subagents = [{ TypeName: "customer-researcher", Role: "Customer Researcher", Prompt: "Inspect the customer fixture." }];
  const { code, stderr } = run({ tool_name: "Task", tool_input: { Subagents: subagents } });
  assert.equal(code, BLOCK);
  assert.ok(stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"), stderr);
  // dc8204a28 bound the native Model to the carrier's configured duty tier: an ungoverned type
  // (customer-researcher) is no longer judged on its Model and is refused as a write carrier instead,
  // so the explicit-Model message is asserted on a governed read-only carrier (consult-advisor).
  const governed = run({ tool_name: "Task", tool_input: { Subagents: [{ TypeName: "consult-advisor", Role: "Advisor", Prompt: "inspect input.txt" }] } });
  assert.equal(governed.code, BLOCK);
  assert.ok(governed.stderr.includes("DISPATCH-MODEL-MISSING"), governed.stderr);
  assert.ok(governed.stderr.includes("Subagents[].Model"), governed.stderr);
});

register("K152B check every native Model and preserve explicit model admission", () => {
  // dc8204a28: each governed carrier admits exactly its configured duty tier (advisory = pro,
  // readiness = flash); "flash_lite" is a valid enum value that no duty selects, so it is refused as a mismatch.
  const entry = (Model, TypeName = "consult-advisor") => ({ TypeName, Role: "Advisor", Prompt: "inspect input.txt", Model });
  for (const Model of ["inherit", "unknown"]) {
    const { code, stderr } = run({ tool_name: "Task", tool_input: { Subagents: [entry("pro"), entry(Model)] } });
    assert.equal(code, BLOCK);
    assert.ok(stderr.includes("DISPATCH-MODEL"));
  }
  const advisory = run({ tool_name: "Task", tool_input: { Subagents: [entry("pro", "consult-advisor")] } });
  assert.equal(advisory.code, ALLOW, `pro: ${advisory.stderr}`);
  // A readiness-reviewer is a Critic-family carrier, so a bare prompt is refused later by the role-template check;
  // the explicit-Model admission is what this case pins, so the configured "flash" tier must raise no model finding.
  const readiness = run({ tool_name: "Task", tool_input: { Subagents: [entry("flash", "readiness-reviewer")] } });
  assert.ok(!readiness.stderr.includes("DISPATCH-MODEL"), `flash: ${readiness.stderr}`);
  for (const [Model, TypeName] of [["flash_lite", "consult-advisor"], ["flash_lite", "readiness-reviewer"], ["flash", "consult-advisor"], ["pro", "readiness-reviewer"]]) {
    const { code, stderr } = run({ tool_name: "Task", tool_input: { Subagents: [entry(Model, TypeName)] } });
    assert.equal(code, BLOCK, `${TypeName}/${Model}`);
    assert.ok(stderr.includes("DISPATCH-MODEL-DUTY-MISMATCH"), stderr);
  }
});

// C30G-M16 (PO 2026-11-17): a PO-requested, recorded, expiring model exception, through the real hook and the real script and store.
const EXCEPTION_SCRIPT = fileURLToPath(new URL("../scripts/dispatch-model-exception.mjs", import.meta.url));
const exceptionCli = (...args) => {
  const res = spawnSync(process.execPath, [EXCEPTION_SCRIPT, ...args, "--root", bindingRepo], { encoding: "utf8" });
  return { code: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
};
const fableCall = (prompt = "find where X is defined") => ({ tool_name: "Agent", tool_input: { subagent_type: "general-purpose", model: "fable", prompt } });

register("C30G-M16 a model no route selects is refused with the one record command, then admitted with a warning once the PO's exception is recorded", () => {
  const refused = run(fableCall());
  assert.equal(refused.code, BLOCK);
  assert.ok(refused.stderr.includes("DISPATCH-MODEL-UNROUTED"), refused.stderr.slice(0, 300));
  assert.ok(/dispatch-model-exception\.mjs" record --model fable --count 1 --reason/u.test(refused.stderr), refused.stderr.slice(0, 600));
  const recorded = exceptionCli("record", "--model", "fable", "--count", "1", "--reason", "design analysis on the Fable family", "--by", "label-from-the-po");
  assert.equal(recorded.code, 0, recorded.stderr);
  const admitted = run(fableCall());
  assert.ok(!admitted.stderr.includes("DISPATCH-MODEL-UNROUTED"), admitted.stderr.slice(0, 300));
  assert.ok(/DISPATCH-MODEL-EXCEPTION: model exception: fable, requested by the PO at \S+ \(label-from-the-po\)/u.test(admitted.stderr), admitted.stderr.slice(0, 400));
  assert.ok(admitted.stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"), "the exception changes only the model: every other guard still judges the dispatch");
  const listed = exceptionCli("list");
  assert.equal(listed.code, 0, listed.stderr);
  assert.ok(/MX-1\b.*\blive\b/u.test(listed.stdout), `a dispatch the hook refused for another reason never consumes the exception: ${listed.stdout}`);
  assert.equal(exceptionCli("revoke", "--id", "MX-1").code, 0);
  assert.equal(run(fableCall()).stderr.includes("DISPATCH-MODEL-UNROUTED"), true, "a revoked exception admits nothing");
});

register("C30G-M16 a dispatch the hook admits consumes a count exception once, and the next new dispatch is refused as consumed", () => {
  const recorded = exceptionCli("record", "--model", "fable", "--count", "1", "--reason", "design analysis on the Fable family", "--by", "label-from-the-po");
  assert.equal(recorded.code, 0, recorded.stderr);
  const carrier = (prompt) => run({ tool_name: "Agent", tool_input: { subagent_type: "Explore", model: "fable", prompt } });
  const first = carrier("find where X is defined");
  assert.equal(first.code, ALLOW, first.stderr.slice(0, 400));
  const listed = exceptionCli("list");
  assert.ok(/\bconsumed\b/u.test(listed.stdout), listed.stdout);
  assert.equal(carrier("find where X is defined").code, ALLOW, "an identical call is the retry of the same dispatch: it is admitted and burns nothing more");
  const second = carrier("find where Y is defined");
  assert.equal(second.code, BLOCK);
  assert.ok(/consumed/u.test(second.stderr), second.stderr.slice(0, 400));
});

// C67 T35 (AC-175): the Claude `web-fetch` agent type has only the WebFetch tool, so it is an admitted read-only carrier exactly like a
// direct `Explore`: it needs a named model (the tool-layer `model` parameter) and is never a write carrier. Every other type is unchanged.
register("T35 a direct web-fetch dispatch with a named model is admitted by both dispatch tools; without a model it is refused DISPATCH-MODEL-MISSING naming the model parameter", () => {
  for (const tool_name of ["Task", "Agent"]) {
    const admitted = run({ tool_name, tool_input: { subagent_type: "web-fetch", model: "sonnet", description: "read one page", prompt: "Fetch the official documentation page and report what it says about X." } });
    assert.equal(admitted.code, ALLOW, `${tool_name}: ${admitted.stderr.trim().slice(0, 300)}`);
    assert.ok(!admitted.stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"), `${tool_name}: ${admitted.stderr.trim().slice(0, 300)}`);
    const missing = run({ tool_name, tool_input: { subagent_type: "web-fetch", description: "read one page", prompt: "Fetch the official documentation page and report what it says about X." } });
    assert.equal(missing.code, BLOCK, `${tool_name}: ${missing.stderr.trim().slice(0, 300)}`);
    assert.ok(missing.stderr.includes("DISPATCH-MODEL-MISSING"), missing.stderr.trim().slice(0, 300));
    assert.ok(missing.stderr.includes("`model`"), missing.stderr.trim().slice(0, 300));
    assert.ok(missing.stderr.includes("web-fetch serves duty.read"), missing.stderr.trim().slice(0, 300));
  }
});
register("T35 a near-miss spelling, general-purpose, fork, Plan and a Workflow web-fetch stay refused as write carriers", () => {
  for (const subagent_type of ["Web-Fetch", "webfetch", "web_fetch", "WebFetch", "web-fetch ", "pipeline-core:web-fetch", "general-purpose", "fork", "Plan"]) {
    const { code, stderr } = run({ tool_name: "Agent", tool_input: { subagent_type, model: "sonnet", description: "read one page", prompt: "Fetch the official documentation page and report." } });
    assert.equal(code, BLOCK, `${JSON.stringify(subagent_type)}: ${stderr.trim().slice(0, 300)}`);
    assert.ok(stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"), `${JSON.stringify(subagent_type)}: ${stderr.trim().slice(0, 300)}`);
  }
  const workflow = run({ tool_name: "Workflow", tool_input: { script: `
    agent({ agentType: 'web-fetch', prompt: 'Fetch a page and report.' })
  ` } });
  assert.equal(workflow.code, BLOCK, workflow.stderr.trim().slice(0, 300));
  assert.ok(workflow.stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"), workflow.stderr.trim().slice(0, 300));
});
register("T35 the carrier policy admits web-fetch on the direct transport only and the refusal names it among the admitted read-only carriers", async () => {
  const { writeCapableCarrierAdmission } = await import("./guard-dispatch-host-support.mjs");
  assert.equal(writeCapableCarrierAdmission({ subagentType: "web-fetch", transport: "direct" }), null);
  for (const transport of ["workflow", "codex", "antigravity"]) assert.equal(writeCapableCarrierAdmission({ subagentType: "web-fetch", transport })?.code, "DISPATCH-WRITE-CARRIER-REQUIRED", transport);
  const refusal = writeCapableCarrierAdmission({ subagentType: "general-purpose", transport: "direct" });
  assert.equal(refusal.code, "DISPATCH-WRITE-CARRIER-REQUIRED");
  assert.match(refusal.message, /web-fetch/u);
  assert.match(refusal.message, /pipeline-core:critic, readiness-reviewer, plan-verifier or consult-advisor/u);
});
// C68 D9 (A5): the write-free browser-verifier role through the real hook, on all three runner shapes. The Antigravity `browser` subagent the
// 2026-11-27 greenfield tried to use is refused as before (it is no Pipeline role) and the refusal now names the routed role.
const bvPrompt = (report = "evidence/browser-verify-report.md", scope = report) => ["Browser check of the built product. Paths only.", "- Product entry: index.html", "- Spec: specs/feat-1/spec.md",
  ...(report === null ? [] : [`- Report path: ${report}`]), ...(scope === null ? [] : [`- Write scope: ${scope}`]), "- Model/effort for this run: claude-sonnet-5 / medium"].join("\n");
const claudeBv = (prompt, tool_name = "Agent") => ({ tool_name, tool_input: { subagent_type: "pipeline-core:browser-verifier", model: "sonnet", description: "browser check", prompt } });
const agyBv = (Prompt, Model = "flash", TypeName = "browser-verifier") => ({ tool_name: "Task", tool_input: { Subagents: [{ TypeName, Role: "Browser Verifier", Prompt, Model }] } });

register("C68-A5 the hook admits a browser-verifier dispatch as a read-only carrier on Claude (both dispatch tools), Antigravity (bare name, flash) and Codex (spawn_agent)", () => {
  for (const tool_name of ["Task", "Agent"]) {
    const { code, stderr } = run(claudeBv(bvPrompt(), tool_name));
    assert.equal(code, ALLOW, `${tool_name}: ${stderr.trim().slice(0, 300)}`);
    assert.ok(!stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"), stderr.slice(0, 300));
  }
  const antigravity = run(agyBv(bvPrompt()));
  assert.equal(antigravity.code, ALLOW, antigravity.stderr.trim().slice(0, 300));
  const codex = run({ tool_name: "spawn_agent", tool_input: { agent_type: "pipeline-core:browser-verifier", message: bvPrompt() } });
  assert.equal(codex.code, ALLOW, codex.stderr.trim().slice(0, 300));
  const wrongTier = run(agyBv(bvPrompt(), "pro"));
  assert.equal(wrongTier.code, BLOCK);
  assert.ok(wrongTier.stderr.includes("DISPATCH-MODEL-DUTY-MISMATCH"), wrongTier.stderr.slice(0, 300));
  const noModel = run({ tool_name: "Agent", tool_input: { subagent_type: "pipeline-core:browser-verifier", description: "browser check", prompt: bvPrompt() } });
  assert.equal(noModel.code, BLOCK);
  assert.ok(noModel.stderr.includes("DISPATCH-MODEL-MISSING"), noModel.stderr.slice(0, 300));
});

register("C68-A5 the hook refuses a product, test, state or plan write from a browser-verifier, a missing or escaping report path, on every runner shape", () => {
  const refused = [
    [bvPrompt("evidence/browser-verify-report.md", "src/app.js"), "DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE"],
    [bvPrompt("evidence/browser-verify-report.md", "src/app.test.mjs"), "DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE"],
    [bvPrompt("evidence/browser-verify-report.md", "docs/state.md"), "DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE"],
    [bvPrompt("evidence/browser-verify-report.md", "specs/feat-1/plan.md"), "DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE"],
    [bvPrompt("evidence/browser-verify-report.md", "evidence/browser-verify-report.md, src/app.js"), "DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE"],
    [`${bvPrompt()}\n- Write scope: src/app.js`, "DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE"],
    [bvPrompt("src/report.md"), "DISPATCH-BROWSER-VERIFIER-NO-REPORT-PATH"],
    [bvPrompt("evidence/../src/app.js"), "DISPATCH-BROWSER-VERIFIER-NO-REPORT-PATH"],
    [bvPrompt(null, null), "DISPATCH-BROWSER-VERIFIER-NO-REPORT-PATH"],
  ];
  for (const [prompt, code] of refused) {
    for (const [runner, payload] of [["claude", claudeBv(prompt)], ["antigravity", agyBv(prompt)], ["codex", { tool_name: "spawn_agent", tool_input: { agent_type: "pipeline-core:browser-verifier", message: prompt } }]]) {
      const result = run(payload);
      assert.equal(result.code, BLOCK, `${runner}: ${code}: ${result.stderr.trim().slice(0, 300)}`);
      assert.ok(result.stderr.includes(code), `${runner}: ${result.stderr.trim().slice(0, 300)}`);
    }
  }
});

register("C68-A5 the Antigravity `browser` subagent stays refused as no Pipeline role, and the refusal names the routed browser-verifier role", () => {
  const { code, stderr } = run(agyBv(bvPrompt(), "flash", "browser"));
  assert.equal(code, BLOCK);
  assert.ok(stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"), stderr.slice(0, 300));
  assert.ok(stderr.includes("pipeline-core:critic, readiness-reviewer, plan-verifier or consult-advisor"), "the pinned wording stays");
  assert.ok(stderr.includes("browser-verifier"), `the refusal names the routed role: ${stderr.slice(0, 600)}`);
});

// C71 F3 (ADR-0024 addendum 2026-11-29): the hook supplies the `criticZone` observation. A repository whose approved plan binds a Spec with a `## Critical zones` section is
// built here; the Critic dispatch names its reviewed range in the briefing's own Batch scope line, the hook reads the signed Spec bytes at the candidate commit and the diff of that range.
const ZONE_SPEC = "# Spec\n\n## Critical zones\n\n- `plugins/**` — the guard code of the plugin\n\n## Other\n\ntext\n";
function zoneRepo({ signedText = ZONE_SPEC, approve = true } = {}) {
  const root = mkdtempSync(join(repoRoot, "scratch", "guard-dispatch-zone-"));
  process.once("exit", () => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q");
  mkdirSync(join(root, ".claude"), { recursive: true });
  recordConsentGiven({ rootDir: root });
  mkdirSync(join(root, "specs", "f"), { recursive: true });
  mkdirSync(join(root, "plugins", "x"), { recursive: true });
  writeFileSync(join(root, "specs", "f", "spec.md"), ZONE_SPEC);
  writeFileSync(join(root, "README.md"), "one\n");
  git("add", "--", "."); git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD");
  if (approve) {
    const statePath = join(root, resolveAuthorityArtifactPath("state", { rootDir: root }).relPath);
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify({ planApproved: true, planApproval: { schema: "pipeline.plan-approval.v9", designApprovalBinding: { sources: { spec: { path: "specs/f/spec.md", sha256: createHash("sha256").update(signedText).digest("hex") } } } } }));
  }
  writeFileSync(join(root, "plugins", "x", "hook.mjs"), "export {};\n");
  git("add", "--", "plugins"); git("commit", "-q", "-m", "touch the zone");
  const zoned = git("rev-parse", "HEAD");
  writeFileSync(join(root, "README.md"), "two\n");
  git("add", "--", "README.md"); git("commit", "-q", "-m", "docs only");
  return { root, base, zoned, docsOnly: git("rev-parse", "HEAD"), git };
}
const shortId = (id) => id.slice(0, 12);
const criticPrompt = (range) => `Critic review.\n- Spec (the contract): specs/f/spec.md\n- Batch scope (MP-07): the reviewed range ${range}, one batch.\n`;
function zoneDispatch(root, { type = "pipeline-core:critic-high-risk", model = "opus", effort = "xhigh", prompt }) {
  const res = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ tool_name: "Agent", cwd: root, tool_input: { subagent_type: type, model, effort, prompt } }), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  return { code: res.status, stderr: res.stderr ?? "" };
}
const NO_ZONE = "DISPATCH-CRITIC-HIGH-RISK-NO-ZONE";

register("C71-F3 an Opus Critic dispatch whose reviewed range touches a zone of the signed Spec passes the model check, on both Critic types; an untouched range stays refused", () => {
  const repo = zoneRepo();
  const touching = criticPrompt(`${shortId(repo.base)}..${shortId(repo.zoned)}`);
  for (const type of ["pipeline-core:critic-high-risk", "pipeline-core:critic"]) {
    const result = zoneDispatch(repo.root, { type, prompt: touching });
    assert.ok(!result.stderr.includes(NO_ZONE), `${type}: a touched signed zone must be observed -- ${result.stderr.trim().slice(0, 300)}`);
    assert.ok(!result.stderr.includes("DISPATCH-CRITIC-EFFORT-ABOVE-ROUTE"), `${type}: ${result.stderr.trim().slice(0, 300)}`);
  }
  const full = zoneDispatch(repo.root, { prompt: `Critic review.\n- Re-critic (MP-07): ${repo.base}..${repo.zoned}\n- Spec (the contract): specs/f/spec.md\n` });
  assert.ok(!full.stderr.includes(NO_ZONE), `a full-id re-critic range is read as well -- ${full.stderr.trim().slice(0, 300)}`);
  const untouched = zoneDispatch(repo.root, { prompt: criticPrompt(`${shortId(repo.zoned)}..${shortId(repo.docsOnly)}`) });
  assert.equal(untouched.code, BLOCK);
  assert.ok(untouched.stderr.includes(NO_ZONE), untouched.stderr.trim().slice(0, 300));
  const sonnet = zoneDispatch(repo.root, { type: "pipeline-core:critic", model: "sonnet", effort: "high", prompt: criticPrompt(`${shortId(repo.zoned)}..${shortId(repo.docsOnly)}`) });
  assert.ok(!sonnet.stderr.includes(NO_ZONE) && !sonnet.stderr.includes("DISPATCH-MODEL"), `the normal Critic needs no zone -- ${sonnet.stderr.trim().slice(0, 300)}`);
});

register("C71-F3 every fault of the zone observation is no zone: no approval, drifted Spec bytes, no or unresolvable range, a symbolic range", () => {
  const faults = [
    ["no plan approval", zoneRepo({ approve: false }), (r) => criticPrompt(`${shortId(r.base)}..${shortId(r.zoned)}`)],
    ["the Spec differs from the signed bytes", zoneRepo({ signedText: `${ZONE_SPEC}drift\n` }), (r) => criticPrompt(`${shortId(r.base)}..${shortId(r.zoned)}`)],
    ["the prompt names no range", zoneRepo(), () => "Critic review.\n- Spec (the contract): specs/f/spec.md\n"],
    ["an unresolvable range", zoneRepo(), () => criticPrompt("0123456789ab..ba9876543210")],
  ];
  for (const [label, repo, promptOf] of faults) {
    const result = zoneDispatch(repo.root, { prompt: promptOf(repo) });
    assert.equal(result.code, BLOCK, label);
    assert.ok(result.stderr.includes(NO_ZONE), `${label}: ${result.stderr.trim().slice(0, 300)}`);
  }
  const outside = zoneRepo();
  assert.ok(zoneDispatch(outside.root, { prompt: "Critic review.\n- Batch scope (MP-07): the reviewed range HEAD~1..HEAD, one batch.\n- Spec (the contract): specs/f/spec.md\n" }).stderr.includes(NO_ZONE), "a symbolic range is not a commit id");
});

assert.equal(cases.length, 15,"the dispatch-model hook corpus must register fifteen cases");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined ? openSync(devNull, "w") : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
const completionCases = cases.map((entry, index) => ({ ...entry, id: `GDM${String(index + 1).padStart(2, "0")}` }));
registerTestCaseCompletion({ cases: completionCases, fd: completionFd, maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
