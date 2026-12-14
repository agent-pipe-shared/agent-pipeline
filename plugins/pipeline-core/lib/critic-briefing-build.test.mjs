// SPDX-License-Identifier: SUL-1.0
/**
 * C31-M9 (lane L3 part two, AC-112 binding): the Critic briefing carries ONE derived whole-line hint, "risks without behaviour: <ids>; ...".
 * Derived on read from the Spec through inspectSpecRiskTrace, never stored, never a gate: the line is absent when there is no table,
 * no untraced row, or the Spec cannot be read, and it carries only the ids and the fixed sentence, never Spec prose.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderCriticBriefings } from "./critic-briefing-build.mjs";
import { dispatchFindings } from "./dispatch-policy.mjs";

const VENDORED_URL = new URL("../templates/prompts/critic-review.md", import.meta.url);
const CANONICAL_URL = new URL("../../../templates/prompts/critic-review.md", import.meta.url);
const TEMPLATE = readFileSync(fileURLToPath(VENDORED_URL), "utf8");
const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const SPEC_PATH = "specs/demo/spec.md";
const SENTENCE = "inspect whether the delivered behaviour or a stated residual covers each";

const preflight = () => ({
  status: "packet-ready",
  admitRequest: { trigger: "T1" },
  dispatch: { reviewerInput: { baseCommit: BASE, candidateCommit: HEAD, rulesetSha: "c".repeat(64), specPath: SPEC_PATH } },
});

function table(rows) {
  return ["| id | source | statement | trace |", "|---|---|---|---|", ...rows.map((cells) => `| ${cells.join(" | ")} |`)].join("\n");
}

/** A temp project root holding the Spec text (null = no Spec file), one covered test file and one backlog item. */
function projectRoot(specText) {
  const root = mkdtempSync(join(tmpdir(), "cbb-risk-"));
  mkdirSync(join(root, "specs", "demo"), { recursive: true });
  mkdirSync(join(root, "backlog", "items"), { recursive: true });
  writeFileSync(join(root, "demo.test.mjs"), "// covered\n");
  writeFileSync(join(root, "backlog", "items", "known-residual.md"), "# item\n");
  if (specText !== null) writeFileSync(join(root, SPEC_PATH), specText);
  return root;
}

function briefing(root, { runner = "claude", spec } = {}) {
  const input = preflight();
  if (spec !== undefined) input.dispatch.reviewerInput.specPath = spec;
  return renderCriticBriefings({ preflight: input, templateText: TEMPLATE, commits: [BASE, HEAD], runner, root, projectName: "p" }).briefings[0].text;
}

const hintLines = (text) => text.split("\n").filter((line) => /risks without behaviour/iu.test(line));
const withRoot = (specText, run) => { const root = projectRoot(specText); try { return run(root); } finally { rmSync(root, { recursive: true, force: true }); } };

test("a Spec with an untraced risk row yields one hint line naming only that id", () => {
  const spec = `# Spec\n\n${table([
    ["R-1", "PRD", "Deleted browser data PRIVATE-PROSE-ONE is accepted", ""],
    ["R-2", "PRD", "Covered statement", "demo.test.mjs"],
    ["R-3", "PRD", "Residual statement", "residual: backlog/items/known-residual.md"],
    ["R-4", "PRD", "Stale statement", "missing.test.mjs"],
    ["R-5", "PRD", "Malformed statement", "some prose"],
    ["R-6", "PRD", "Not applicable statement", "not-applicable: platform-only"],
    ["R-7", "PRD", "Placeholder statement", "<test path or residual>"],
  ])}\n`;
  const text = withRoot(spec, (root) => briefing(root));
  assert.deepEqual(hintLines(text), [`- risks without behaviour: R-1, R-7; ${SENTENCE}`]);
  for (const forbidden of ["PRIVATE-PROSE-ONE", "R-2", "R-3", "R-4", "R-5", "R-6", "Deleted browser data"]) {
    assert.equal(text.includes(forbidden), false, `the briefing never carries ${forbidden}`);
  }
  assert.equal(/\{\{|RISKS_WITHOUT_BEHAVIOUR_LINE/u.test(text), false, "no placeholder is left behind");
});

test("the rendered hint trips none of the dispatch-side contamination checks", () => {
  const spec = `# Spec\n\n${table([["R-1", "PRD", "x", ""]])}\n`;
  const text = withRoot(spec, (root) => briefing(root));
  assert.equal(hintLines(text).length, 1);
  const contamination = dispatchFindings({ subagentType: "critic", prompt: text }).findings.filter((finding) => finding.code.startsWith("DISPATCH-CONTAMINATION-"));
  assert.deepEqual(contamination, []);
});

test("no table, or only covered, residual-stated and not-applicable rows, yields no hint line", () => {
  const covered = `# Spec\n\n${table([["R-1", "PRD", "x", "demo.test.mjs"], ["R-2", "PRD", "y", "residual: backlog/items/known-residual.md"], ["R-3", "PRD", "z", "not-applicable: reason"]])}\n`;
  const noTable = "# Spec\n\nNo risk table here.\n";
  const none = withRoot(noTable, (root) => briefing(root));
  const allCovered = withRoot(covered, (root) => briefing(root));
  assert.deepEqual(hintLines(none), []);
  assert.deepEqual(hintLines(allCovered), []);
  assert.equal(allCovered, none, "a fully traced table leaves the briefing byte-identical to one without a table");
});

test("a stale or malformed row alone yields no hint line (only the reader's untraced rows are listed)", () => {
  const spec = `# Spec\n\n${table([["R-1", "PRD", "x", "missing.test.mjs"], ["R-2", "PRD", "y", "prose"]])}\n`;
  assert.deepEqual(hintLines(withRoot(spec, (root) => briefing(root))), []);
});

test("the briefing for a Spec the reader cannot read is unchanged", () => {
  const untraced = `${table([["R-1", "PRD", "x", ""]])}\n`;
  const baseline = withRoot("# Spec\n", (root) => briefing(root));
  assert.equal(withRoot(null, (root) => briefing(root)), baseline, "missing Spec file");
  const noRoot = renderCriticBriefings({ preflight: preflight(), templateText: TEMPLATE, commits: [BASE, HEAD], runner: "claude", root: null, projectName: "p" }).briefings[0].text;
  assert.equal(noRoot, baseline, "no project root, nothing to read");
  // A Spec path that leaves the root, or names a directory, is never read, whatever the outside file holds.
  const outer = mkdtempSync(join(tmpdir(), "cbb-outer-"));
  try {
    const root = join(outer, "root");
    mkdirSync(join(root, "specs", "demo"), { recursive: true });
    writeFileSync(join(outer, "spec.md"), untraced);
    const escaping = briefing(root, { spec: "../spec.md" });
    assert.deepEqual(hintLines(escaping), [], "a Spec path leaving the root is not read");
    assert.deepEqual(hintLines(briefing(root, { spec: "specs/demo" })), [], "a Spec path that is a directory is not readable");
    writeFileSync(join(outer, "spec.md"), "# Spec\n");
    assert.equal(briefing(root, { spec: "../spec.md" }), escaping, "the escaping path yields the same briefing whatever the outside file holds");
  } finally { rmSync(outer, { recursive: true, force: true }); }
});

test("the hint is the same for the Codex carrier and is absent from the Antigravity paths-only envelope", () => {
  const spec = `# Spec\n\n${table([["R-1", "PRD", "x", ""]])}\n`;
  const root = projectRoot(spec);
  try {
    assert.deepEqual(hintLines(briefing(root, { runner: "codex" })), [`- risks without behaviour: R-1; ${SENTENCE}`]);
    const withSpec = briefing(root, { runner: "antigravity" });
    writeFileSync(join(root, SPEC_PATH), "# Spec\n");
    const without = briefing(root, { runner: "antigravity" });
    assert.deepEqual(hintLines(withSpec), []);
    assert.equal(withSpec, without, "the envelope does not depend on the Spec text");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a template without the hint line is refused with the template-shape code, like the other whole-line slots", () => {
  const stripped = TEMPLATE.replace(/^- \{\{RISKS_WITHOUT_BEHAVIOUR_LINE:[^}]*\}\}\n/mu, "");
  assert.ok(stripped !== TEMPLATE, "the template carries the line");
  assert.throws(() => renderCriticBriefings({ preflight: preflight(), templateText: stripped, commits: [BASE, HEAD], runner: "claude", root: null, projectName: "p" }), { code: "CBB-TEMPLATE-MARKER" });
});

// C75 AF V4 (AC-264 is the closest existing accepted criterion): 47 refusals across the Critics of one run. The compact grammar card, generated from the guard's own table, opens the body of
// every full-text Critic briefing (Claude and Codex), once; the Antigravity paths-only envelope is unchanged.
test("C75 AF V4 the Critic body carries the compact grammar card once at its start; the Antigravity envelope does not", async () => {
  const core = await import("./grammar-denials-core.mjs");
  assert.equal(typeof core.grammarCard, "function", "the card generator is exported");
  const card = core.GRAMMAR_CARD.join("\n");
  for (const runner of ["claude", "codex"]) {
    const text = withRoot("# Spec\n", (root) => briefing(root, { runner }));
    assert.equal(text.split(card).length, 2, `${runner}: the card appears once, line for line`);
    assert.ok(text.indexOf(card) < text.indexOf("## Fail-closed reference boundary"), `${runner}: the card comes before the template's first section`);
    assert.deepEqual(dispatchFindings({ subagentType: "critic", prompt: text }).findings.filter((finding) => finding.code.startsWith("DISPATCH-CONTAMINATION-")), [], `${runner}: the card trips no contamination check`);
  }
  assert.equal(withRoot("# Spec\n", (root) => briefing(root, { runner: "antigravity" })).includes(card), false, "the paths-only envelope carries no card");
});

test("C75 AF V4 a template whose first section heading is gone is refused with the template-shape code, not given a card in the wrong place", () => {
  const stripped = TEMPLATE.replaceAll("## Fail-closed reference boundary", "## Reference boundary");
  assert.ok(stripped !== TEMPLATE, "the template carries the heading");
  assert.throws(() => renderCriticBriefings({ preflight: preflight(), templateText: stripped, commits: [BASE, HEAD], runner: "claude", root: null, projectName: "p" }), { code: "CBB-TEMPLATE-MARKER" });
});

test("the vendored template copy stays byte-identical to the canonical one", () => {
  assert.equal(readFileSync(fileURLToPath(VENDORED_URL), "utf8"), readFileSync(fileURLToPath(CANONICAL_URL), "utf8"));
});

test("C66-CT: the Critic template routes plain reads to Read/Grep/Glob and grades an orchestrator-attested record by runner witness", () => {
  assert.match(TEMPLATE, /plain reads of repository files use Read, Grep and Glob, not composed Bash/u);
  assert.match(TEMPLATE, /on ANY round, when the runner has no host witness for a child's writes \(Antigravity today\)/u);
  assert.match(TEMPLATE, /orchestrator-attested record grade `trajectory_verdict` as `consistent` with the attestation disclosed/u);
  assert.match(TEMPLATE, /On Claude Code and Codex an orchestrator-attested record comes from a recovery commit and keeps its current grading/u);
});

test("C34-DELTA: Re-Critic delta rounds (ordinal >= 2) scope AC_IDS to the correction diff, bind stripped dispatch records, and trigger zero contamination findings", () => {
  const deltaPreflight = {
    ...preflight(),
    coordinatorOnly: { courseAdmission: { round: 2 } },
  };
  const withStripped = renderCriticBriefings({
    preflight: deltaPreflight,
    templateText: readFileSync(fileURLToPath(VENDORED_URL), "utf8"),
    commits: [BASE, HEAD],
    strippedDispatchPaths: ["scratch/critic-briefing/aaaaaaaaaaaa-bbbbbbbbbbbb/stripped-dispatch/dispatch-record-FIX1.stripped.json"],
    runner: "codex",
    root: null,
    projectName: "p",
  }).briefings[0].text;
  assert.match(withStripped, /Re-critic \(MP-07\):/u);
  assert.match(withStripped, /Review ordinal: 2/u);
  assert.match(withStripped, /only criteria touched by this correction diff/u);
  assert.match(withStripped, /dispatch-record-FIX1\.stripped\.json/u);
  assert.match(withStripped, /Re-Critic delta boundary \(mandatory when/u);
  const contam1 = dispatchFindings({ subagentType: "critic", prompt: withStripped }).findings.filter((f) => f.code.startsWith("DISPATCH-CONTAMINATION-"));
  assert.deepEqual(contam1, []);

  const withoutStripped = renderCriticBriefings({
    preflight: deltaPreflight,
    templateText: readFileSync(fileURLToPath(VENDORED_URL), "utf8"),
    commits: [BASE, HEAD],
    runner: "claude",
    root: null,
    projectName: "p",
  }).briefings[0].text;
  assert.match(withoutStripped, /never set trajectory_verdict to 'not verifiable' solely for absent stripped projections/u);
  const contam2 = dispatchFindings({ subagentType: "critic", prompt: withoutStripped }).findings.filter((f) => f.code.startsWith("DISPATCH-CONTAMINATION-"));
  assert.deepEqual(contam2, []);
});

test("C37-ENFORCE-AGY-PARITY: Antigravity Critic envelope scales tool budget dynamically, binds delta re-critic rows, stamps generator digest across MODEL fill, and enforces AGY-CRITIC-ENVELOPE-UNSTAMPED / AGY-CRITIC-TIER-DOWNGRADE / DBG-AC-TEST-REQUIRED", async () => {
  const { verifyAgyCriticEnvelope } = await import("./critic-briefing-build.mjs");
  const { prepareAntigravityNativeDispatch } = await import("./antigravity-native-dispatch-coordinator.mjs");
  const { evaluateNativeChildCall } = await import("./agy-native-goldfish.mjs");
  const { validateBriefingPackage } = await import("./dispatch-briefing-build.mjs");
  const { CRITIC_DISPATCH_PROSE } = await import("../hooks/antigravity-pretool-guard.mjs");
  const { execFileSync } = await import("node:child_process");

  const root = projectRoot("# Spec\n");
  try {
    const manyPaths = Array.from({ length: 20 }, (_, i) => `src/mod-${i}.mjs`);
    const deltaInput = {
      ...preflight(),
      coordinatorOnly: { courseAdmission: { round: 2 } },
      criticReviewPaths: manyPaths,
    };
    const rendered = renderCriticBriefings({
      preflight: deltaInput,
      templateText: TEMPLATE,
      commits: [BASE, HEAD],
      runner: "antigravity",
      root,
      projectName: "p",
      reviewPaths: manyPaths,
    }).briefings[0].text;

    assert.match(rendered, /≤85 tool uses\./u, "20 paths scale Antigravity Critic envelope to 85 tool uses");
    // C72 W1-D (B27, AC-264): the delta range is named by 12 character ids git resolves, never by two 40 character values a model would retype.
    assert.match(rendered, new RegExp(`^delta-range: ${BASE.slice(0, 12)}\\.\\.${HEAD.slice(0, 12)}$`, "mu"));
    assert.match(rendered, /^ordinal: 2$/mu);
    assert.equal(CRITIC_DISPATCH_PROSE.test(rendered), false, "rendered delta envelope contains zero prose trigger words");

    const filled = rendered.replace(/<FILL MODEL: [^>\n]+>/u, "gemini-4-argon");
    assert.deepEqual(verifyAgyCriticEnvelope(filled), { ok: true }, "replacing <FILL MODEL> keeps the envelope stamp valid");
    assert.deepEqual(dispatchFindings({ subagentType: "critic", prompt: filled, transport: "antigravity" }).findings, []);

    const tamperedBudget = filled.replace("≤85 tool uses.", "≤30 tool uses.");
    assert.equal(verifyAgyCriticEnvelope(tamperedBudget).ok, false, "editing the tool budget invalidates the envelope stamp");

    for (const args of [["init", "-q"], ["config", "user.name", "T"], ["config", "user.email", "t@example.invalid"], ["add", SPEC_PATH], ["commit", "-q", "-m", "init"]]) {
      execFileSync("git", args, { cwd: root, encoding: "utf8" });
    }
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    const tree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: root, encoding: "utf8" }).trim();
    const specSha = (await import("node:crypto")).createHash("sha256").update("# Spec\n").digest("hex");
    const unstamped = filled.split("\n").filter((l) => !l.includes("pipeline-agy-critic-envelope:")).join("\n");
    const rejectedUnstamped = prepareAntigravityNativeDispatch({
      root,
      requireCriticEnvelopeStamp: true,
      nativeSubagents: [{ TypeName: "critic", Role: "Critic", Prompt: unstamped }],
      packets: [{
        schema: "pipeline.role-dispatch-request.v1",
        dispatchId: "critic-test",
        transport: "antigravity",
        role: "critic",
        prompt: unstamped,
        candidate: { commit, tree },
        requiredPaths: [SPEC_PATH],
        requiredPathSha256: { [SPEC_PATH]: specSha },
        resultDestination: { kind: "return" },
      }],
    });
    assert.equal(rejectedUnstamped.code, "AGY-CRITIC-ENVELOPE-UNSTAMPED");

    const brainRoot = mkdtempSync(join(tmpdir(), "agy-brain-"));
    try {
      const parentDir = join(brainRoot, "parent-1", ".system_generated", "subagents");
      mkdirSync(parentDir, { recursive: true });
      writeFileSync(join(parentDir, "child-critic.json"), JSON.stringify({
        conversationId: "child-critic",
        subagentDescriptor: { typeName: "critic", role: "Critic Review" },
        state: "SUBAGENT_STATE_ALIVE",
        spawnStepIndex: 3,
      }));
      const proRouteSource = {
        ok: true,
        taskRoutes: [{ runner: "antigravity", taskRoute: "duty.critic_normal", selector: { value: "gemini-4-argon" } }],
      };
      const downgraded = evaluateNativeChildCall({
        conversationId: "child-critic",
        artifactDirectoryPath: join(brainRoot, "child-critic"),
        modelName: "gemini-4-hydrogen",
      }, { routeSource: proRouteSource });
      assert.equal(downgraded.ok, false);
      assert.equal(downgraded.code, "AGY-CRITIC-TIER-DOWNGRADE");

      const compliant = evaluateNativeChildCall({
        conversationId: "child-critic",
        artifactDirectoryPath: join(brainRoot, "child-critic"),
        modelName: "gemini-4-carbon",
      }, { routeSource: proRouteSource });
      assert.equal(compliant.ok, true);
    } finally {
      rmSync(brainRoot, { recursive: true, force: true });
    }

    assert.throws(() => validateBriefingPackage({
      id: "S1", item: "feat", agentType: "goldfish-implementor", modelId: "gemini-4-hydrogen-high",
      check: "command:vitest", paths: ["src/app.ts", "src/store.ts"], title: "Build app", ac: "AC-1, AC-2",
      goal: "Implement features.", context: ["`src/app.ts`"], targeted: ["`npx vitest run`"],
    }), { code: "DBG-AC-TEST-REQUIRED" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C41-AGY-SPLIT-SCOPE-PATHS: Antigravity split Critic envelopes emit absolute scope-path rows inside the stamped envelope", async () => {
  const { verifyAgyCriticEnvelope } = await import("./critic-briefing-build.mjs");
  const root = projectRoot("# Spec\n");
  try {
    const out = renderCriticBriefings({
      preflight: {
        ...preflight(),
        split: {
          entries: [
            { id: "group-1", scopeMarker: "scope:group-1", paths: ["src/a.ts", "src/b.ts"], batchScopeLine: "Batch scope (MP-07): group-1" },
          ],
        },
      },
      templateText: TEMPLATE,
      commits: [HEAD],
      runner: "antigravity",
      root,
      projectName: "p",
    });
    assert.equal(out.briefings.length, 1);
    const rendered = out.briefings[0].text;
    assert.match(rendered, /^scope-marker: scope:group-1$/mu);
    assert.ok(rendered.includes(`scope-path: ${root}/src/a.ts`), rendered);
    assert.ok(rendered.includes(`scope-path: ${root}/src/b.ts`), rendered);
    const filled = rendered.replace(/<FILL MODEL: [^>\n]+>/u, "gemini-4-argon");
    assert.deepEqual(verifyAgyCriticEnvelope(filled), { ok: true }, "scope-path rows are covered by the envelope stamp");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C68 D4 items 5 and 7 (F6, A18, AC-142): the paths a Critic briefing names are checked by machine against the candidate before the dispatch, so a typo or an untracked
// evidence file fails here with its repair and not later in the subagent (RDP-REQUIRED-PATH), and the Antigravity envelope carries the stripped dispatch paths too.
function pathsFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "cbb-paths-")));
  const run = (args) => {
    const result = spawnSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-C", root, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  run(["init", "-q"]);
  for (const dir of ["specs/demo/evidence", "src", "guard", "scratch"]) mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, SPEC_PATH), "# spec\n");
  writeFileSync(join(root, "guard", "g.md"), "g\n");
  writeFileSync(join(root, "README.md"), "r\n");
  run(["add", "-A"]); run(["commit", "-q", "-m", "base"]);
  const base = run(["rev-parse", "HEAD"]);
  writeFileSync(join(root, "src", "x.mjs"), "export {};\n");
  writeFileSync(join(root, "specs", "demo", "evidence", "e.json"), "{}\n");
  run(["add", "-A"]); run(["commit", "-q", "-m", "candidate"]);
  return { root, base, candidate: run(["rev-parse", "HEAD"]) };
}
const pathsPreflight = (fx, over = {}) => ({
  status: "packet-ready", admitRequest: { trigger: "T1" },
  dispatch: { reviewerInput: { baseCommit: fx.base, candidateCommit: fx.candidate, rulesetSha: "c".repeat(64), specPath: SPEC_PATH, guardrailPaths: ["guard/g.md"], evidencePaths: ["specs/demo/evidence/e.json"], ...over } },
});
const pathsBuild = (fx, { over = {}, runner = "claude", root = fx.root, ...rest } = {}) => renderCriticBriefings({ preflight: pathsPreflight(fx, over), templateText: TEMPLATE, commits: [fx.candidate], runner, root, projectName: "p", reviewPaths: ["src/x.mjs"], ...rest });
const refusalOf = (run) => { try { run(); } catch (error) { return error; } return null; };

test("C68 A18/F6: briefing paths that resolve in the candidate render for every runner; an unrooted build checks nothing", () => {
  const fx = pathsFixture();
  try {
    for (const runner of ["claude", "codex", "antigravity"]) assert.equal(pathsBuild(fx, { runner }).briefings.length, 1, runner);
    assert.equal(pathsBuild(fx, { root: null, over: { specPath: "specs/demo/not-there.md" } }).briefings.length, 1, "without a root there is nothing to check against");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C68 F6: an untracked evidence path is refused before the dispatch with the cause and the repair, never late as RDP-REQUIRED-PATH", () => {
  const fx = pathsFixture();
  try {
    writeFileSync(join(fx.root, "scratch", "untracked-evidence.json"), "{}\n");
    const error = refusalOf(() => pathsBuild(fx, { over: { evidencePaths: ["specs/demo/evidence/e.json", "scratch/untracked-evidence.json"] } }));
    assert.equal(error?.code, "CBB-EVIDENCE-UNTRACKED", String(error?.message));
    assert.match(error.message, /scratch\/untracked-evidence\.json/u);
    assert.match(error.message, /commit/iu, "the repair names the commit");
    assert.doesNotMatch(error.message, /specs\/demo\/evidence\/e\.json/u, "a committed path is not named");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// The delta route commits the diagnostic evidence in an evidence-only commit AFTER the correction commit (FPR-DELTA-NO-DIAGNOSTIC), and the dispatch gate binds required paths to HEAD,
// so evidence committed after the candidate is a legitimate briefing path: it is checked against HEAD as well as the candidate, never refused for being newer than the candidate.
test("C68 A18/F6: evidence committed after the candidate (an evidence-only commit at HEAD) resolves; an untracked one and a typo are still refused", () => {
  const fx = pathsFixture();
  try {
    const git = (args) => { const result = spawnSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-C", fx.root, ...args], { encoding: "utf8" }); assert.equal(result.status, 0, result.stderr); };
    writeFileSync(join(fx.root, "specs", "demo", "evidence", "later.json"), "{}\n");
    git(["add", "-A"]); git(["commit", "-q", "-m", "evidence-only"]);
    const over = { evidencePaths: ["specs/demo/evidence/e.json", "specs/demo/evidence/later.json"] };
    for (const runner of ["claude", "antigravity"]) assert.equal(pathsBuild(fx, { over, runner }).briefings.length, 1, runner);
    writeFileSync(join(fx.root, "scratch", "untracked-evidence.json"), "{}\n");
    assert.equal(refusalOf(() => pathsBuild(fx, { over: { evidencePaths: [...over.evidencePaths, "scratch/untracked-evidence.json"] } }))?.code, "CBB-EVIDENCE-UNTRACKED");
    assert.equal(refusalOf(() => pathsBuild(fx, { over: { evidencePaths: ["specs/demo/evidence/laterr.json"] } }))?.code, "CBB-PATH-UNKNOWN");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C68 A18: a typo in the Spec, a guardrail, an evidence path or a reviewed path fails in the build, naming every path that is not in the candidate or not changed in the range", () => {
  const fx = pathsFixture();
  try {
    for (const [label, over, reviewPaths, expected] of [
      ["spec", { specPath: "specs/demo/spc.md" }, ["src/x.mjs"], "specs/demo/spc.md"],
      ["guardrail", { guardrailPaths: ["guard/gg.md"] }, ["src/x.mjs"], "guard/gg.md"],
      ["evidence", { evidencePaths: ["specs/demo/evidence/ee.json"] }, ["src/x.mjs"], "specs/demo/evidence/ee.json"],
      ["reviewed path", {}, ["src/y.mjs"], "src/y.mjs"],
      ["reviewed path unchanged in the range", {}, ["README.md"], "README.md"],
    ]) {
      const error = refusalOf(() => pathsBuild(fx, { over, reviewPaths }));
      assert.equal(error?.code, "CBB-PATH-UNKNOWN", `${label}: ${String(error?.message)}`);
      assert.ok(error.message.includes(expected), `${label}: ${error.message}`);
    }
    const several = refusalOf(() => pathsBuild(fx, { over: { specPath: "specs/demo/spc.md", guardrailPaths: ["guard/gg.md"] } }));
    assert.ok(several.message.includes("specs/demo/spc.md") && several.message.includes("guard/gg.md"), "every offending path is named at once");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C68 F6: the Antigravity envelope carries the stripped dispatch paths as evidence rows, and the Claude body still does", () => {
  const fx = pathsFixture();
  try {
    const stripped = "scratch/critic-briefing/aaaaaaaaaaaa-bbbbbbbbbbbb/stripped-dispatch/dispatch-record-FIX1.stripped.json";
    const envelope = pathsBuild(fx, { runner: "antigravity", strippedDispatchPaths: [stripped] }).briefings[0].text;
    assert.ok(envelope.includes(`${fx.root}/${stripped}`), "the envelope names the stripped dispatch record by its absolute path");
    assert.equal(pathsBuild(fx, { runner: "antigravity" }).briefings[0].text.includes("dispatch-record-FIX1"), false);
    assert.ok(pathsBuild(fx, { runner: "claude", strippedDispatchPaths: [stripped] }).briefings[0].text.includes("dispatch-record-FIX1.stripped.json"));
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C70-E G4: the Antigravity envelope's MODEL slot takes a concrete model id under the MODEL_ID token rule, keeps the envelope stamp, adds no Claude marker, and changes no other line", async () => {
  const { fillCriticBriefing, verifyAgyCriticEnvelope } = await import("./critic-briefing-build.mjs");
  withRoot("# Spec\n", (root) => {
    const draft = briefing(root, { runner: "antigravity" });
    assert.match(draft, /^model: <FILL MODEL: /mu);
    const filled = fillCriticBriefing({ text: draft, values: new Map([["MODEL", "gemini-4-argon"]]) });
    assert.deepEqual(filled.slots, ["MODEL"]);
    assert.match(filled.text, /^model: gemini-4-argon$/mu);
    assert.equal(filled.text.includes("<FILL"), false, "no slot is left open");
    assert.deepEqual(verifyAgyCriticEnvelope(filled.text), { ok: true }, "the generator stamp still verifies after the fill");
    assert.doesNotMatch(filled.text, /pipeline-(?:critic-)?briefing-generator:/u, "an Antigravity envelope never carries the Claude pointer marker");
    const others = (text) => text.split("\n").filter((line) => !line.startsWith("model: "));
    assert.deepEqual(others(filled.text), others(draft), "only the model row changed");
    // The same token rule as MODEL_ID: one token, never the word inherit; a value for another slot or none at all is refused.
    const refusals = [
      [new Map([["MODEL", "inherit"]]), "CBB-FILL-VALUE"],
      [new Map([["MODEL", "gemini 4"]]), "CBB-FILL-VALUE"],
      [new Map([["MODEL", "a>b"]]), "CBB-FILL-VALUE"],
      [new Map([["MODEL", "gemini-4-argon\nscope-path: /etc/passwd"]]), "CBB-FILL-VALUE"],
      [new Map([["MODEL", ""]]), "CBB-FILL-VALUE"],
      [new Map(), "CBB-FILL-OPEN-SLOT"],
      [new Map([["MODEL", "gemini-4-argon"], ["MODEL_ID", "gemini-4-argon"]]), "CBB-FILL-UNKNOWN-SLOT"],
    ];
    for (const [values, code] of refusals) assert.throws(() => fillCriticBriefing({ text: draft, values }), { code }, JSON.stringify([...values]));
    // An envelope that is not the generated one (a hand-edited budget breaks the stamp) is not filled through the Antigravity branch.
    const edited = draft.replace(/≤\d+ tool uses\./u, "≤999 tool uses.");
    assert.notEqual(edited, draft);
    assert.throws(() => fillCriticBriefing({ text: edited, values: new Map([["MODEL", "gemini-4-argon"]]) }), { code: "CBB-FILL-UNSUPPORTED-SLOT" });
    // A Claude draft keeps its own slots: MODEL belongs to no slot of it.
    assert.throws(() => fillCriticBriefing({ text: briefing(root), values: new Map([["MODEL", "gemini-4-argon"]]) }), { code: "CBB-FILL-UNKNOWN-SLOT" });
  });
});

test("C70-M the Codex carrier fills T1_ASSURANCE from the closed adapter table only; the pointer route and any other value stay refused", async () => {
  const { fillCriticBriefing, CODEX_T1_ASSURANCE_BY_ADAPTER } = await import("./critic-briefing-build.mjs");
  const { verifyCriticBriefing } = await import("./briefing-file-reference.mjs");
  withRoot("# Spec\n", (root) => {
    const draft = briefing(root, { runner: "codex" });
    assert.match(draft, /<FILL T1_ASSURANCE: /u, "a Codex draft carries the open slot");
    const assurance = CODEX_T1_ASSURANCE_BY_ADAPTER["session-functional-equivalent"];
    assert.equal(typeof assurance, "string", "the adapter the Codex launch defaults to has an assurance");
    assert.match(assurance, /OS isolation not asserted/u, "never a stronger word than the route proves");
    const values = (extra = {}) => new Map(Object.entries({ MODEL_ID: "gpt-5.5", EFFORT: "high", T1_ASSURANCE: assurance, ...extra }));
    const filled = fillCriticBriefing({ text: draft, values: values(), carrier: "codex" });
    assert.deepEqual(filled.slots, ["MODEL_ID", "EFFORT", "T1_ASSURANCE"]);
    assert.equal(filled.text.includes("<FILL"), false, "no slot is left open");
    assert.ok(filled.body.includes(`T1 isolation/assurance: ${assurance}`), "the value sits in its template row");
    assert.deepEqual(verifyCriticBriefing(filled.text).ok, true, "the filled file is stamped like the Claude one");
    // only the three slots changed
    const others = (text) => text.split("\n").filter((line) => !/MODEL_ID|EFFORT|T1_ASSURANCE|GPT|gpt-5\.5|T1 isolation|<!-- pipeline-critic/iu.test(line));
    assert.deepEqual(others(filled.body), others(draft).filter((line) => !/<FILL/u.test(line)));
    // the pointer route (no carrier) keeps refusing the slot; so does a Claude-only carrier value
    assert.throws(() => fillCriticBriefing({ text: draft, values: values() }), { code: "CBB-FILL-UNSUPPORTED-SLOT" });
    // a value outside the closed table, a missing value and a value for a slot the draft lacks
    for (const bad of ["runner-native", "OS-isolated sandbox", "", "inherit", `${assurance}\n## Phase C`, "strong"]) {
      assert.throws(() => fillCriticBriefing({ text: draft, values: values({ T1_ASSURANCE: bad }), carrier: "codex" }), { code: "CBB-FILL-VALUE" }, JSON.stringify(bad));
    }
    const open = values(); open.delete("T1_ASSURANCE");
    assert.throws(() => fillCriticBriefing({ text: draft, values: open, carrier: "codex" }), { code: "CBB-FILL-OPEN-SLOT" });
    assert.throws(() => fillCriticBriefing({ text: briefing(root), values: values(), carrier: "codex" }), { code: "CBB-FILL-UNKNOWN-SLOT" }, "a Claude draft has no such slot");
    assert.equal(Object.isFrozen(CODEX_T1_ASSURANCE_BY_ADAPTER), true);
  });
});

// C72 W1-D (B27, C29, C30; AC-264): a Critic briefing never asks a model to retype a 40-64 character value, names one compact bootstrap and prints the
// confirmation line only after an exit-0 preflight.
const w1dBriefing = (runner) => renderCriticBriefings({ preflight: preflight(), templateText: TEMPLATE, commits: [BASE, HEAD], runner, root: runner === "antigravity" ? "/work/repo" : null, projectName: "p" }).briefings[0].text;

test("C72 W1-D B27 no Critic briefing carries a long hash: the candidate, base and ruleset appear as short ids", () => {
  for (const runner of ["claude", "antigravity"]) {
    // The Antigravity generator stamp is a digest the generator checks itself, never a value the model retypes.
    const text = w1dBriefing(runner).split("\n").filter((line) => !line.includes("pipeline-agy-critic-envelope:")).join("\n");
    assert.deepEqual(text.match(/[0-9a-f]{40,}/gu) ?? [], [], `${runner}: no 40-64 hex run`);
    assert.ok(text.includes(HEAD.slice(0, 12)), `${runner}: the candidate is named by its 12 character id`);
  }
  assert.match(w1dBriefing("claude"), /git log -1 --format=%H%x20%T /u, "the full ids and the tree id are one admitted command away");
});

test("C72 W1-D B27 the confirmation line is printed only after an exit-0 preflight in this session (briefing, template and agent definition)", () => {
  const agent = readFileSync(fileURLToPath(new URL("../agents/critic.md", import.meta.url)), "utf8");
  for (const [label, text] of [["briefing", w1dBriefing("claude")], ["template", TEMPLATE], ["agent", agent]]) assert.match(text, /only after an exit-0 preflight in this session/u, label);
});

test("C72 W1-D C29 the briefing names one compact bootstrap (at most four files) and says to run the preflight exactly once", () => {
  const text = w1dBriefing("claude");
  const line = text.split("\n").find((entry) => entry.startsWith("- **Compact bootstrap"));
  assert.ok(line !== undefined, "a Compact bootstrap line");
  const files = [...line.matchAll(/`([^`]+\.(?:md|json|mjs))`/gu)].map((match) => match[1]);
  assert.ok(files.length >= 1 && files.length <= 4, `files named: ${files.join(", ")}`);
  assert.match(text, /preflight exactly once/u);
});

test("C72 W1-D C30 the briefing names the admitted forms for tree ids, hashes and derived digests", () => {
  const text = w1dBriefing("claude");
  for (const needle of ["git log -1 --format=%H%x20%T <commit>", "sha256sum <file>", "critic-correction-input-bindings.mjs derive"]) assert.ok(text.includes(needle), needle);
});

// C72 W2-K2 (B26, C41, Antigravity field run; AC-264). The briefing text only: no role guard, no admission change.
const EVIDENCE = "specs/demo/evidence/verify-c1.json";
const k2Preflight = (extra = {}) => { const input = preflight(); input.dispatch.reviewerInput.evidencePaths = [EVIDENCE]; input.dispatch.reviewerInput.guardrailPaths = ["guardrails/global.md"]; return { ...input, ...extra }; };
const k2Render = (input, runner = "claude") => renderCriticBriefings({ preflight: input, templateText: TEMPLATE, commits: [BASE, HEAD], runner, root: runner === "antigravity" ? "/work/repo" : null, projectName: "p" }).briefings;

test("C72 W2-K2 B26 the briefing says the Verify evidence is bound to the candidate commit and tree, names the evidence file and expects no test, Verify or browser run", () => {
  const text = k2Render(k2Preflight())[0].text;
  const line = text.split("\n").find((entry) => entry.startsWith("- **Verify evidence is bound"));
  assert.ok(line !== undefined, "a Verify evidence line");
  assert.match(line, /bound to the candidate commit and tree/u);
  assert.ok(line.includes(`\`${EVIDENCE}\``), "the line names the evidence file of this dispatch");
  assert.match(line, /no test, Verify or browser run is needed or expected/u);
  // The Antigravity Critic reads the same template itself, and its envelope carries the evidence row the line points at.
  assert.match(TEMPLATE, /no test, Verify or browser run is needed or expected/u);
  assert.ok(k2Render(k2Preflight(), "antigravity")[0].text.includes(`evidence: /work/repo/${EVIDENCE}`));
});

test("C72 W2-K2 item 3 the briefing names what the Critic checks (Spec criteria, guardrails, diff range) so no Pipeline source read is needed", () => {
  const text = k2Render(k2Preflight())[0].text;
  const line = text.split("\n").find((entry) => entry.startsWith("- **What you check"));
  assert.ok(line !== undefined, "a What you check line");
  assert.ok(line.includes(SPEC_PATH) && line.includes("guardrails/global.md"), "names the Spec and the guardrails");
  assert.ok(line.includes(`${BASE.slice(0, 12)}`) || /commit list/u.test(line), "names the diff range");
  assert.match(line, /no Pipeline source/u);
  assert.match(TEMPLATE, /What you check/u, "the template itself says it, which is what an Antigravity Critic reads");
});

const splitInput = (paths) => k2Preflight({ split: { entries: paths.map((entryPaths, index) => ({ id: `group-${index + 1}`, scopeMarker: `scope:group-${index + 1}`, paths: entryPaths, batchScopeLine: `Batch scope (MP-07): group-${index + 1}`,
  reviewerInput: { ...preflight().dispatch.reviewerInput, evidencePaths: [EVIDENCE], changedPaths: entryPaths } })) } });

test("C72 W2-K2 C41 a split briefing lists the code directories shared across the scopes and asks each Critic to check the shared defect class there", () => {
  const input = splitInput([["plugins/x/lib/a.mjs", "plugins/x/ui/a.mjs"], ["plugins/x/lib/b.mjs", "plugins/y/b.mjs"]]);
  for (const briefing of k2Render(input)) {
    assert.match(briefing.text, /Shared code paths across the split scopes: `plugins\/x\/lib\/`\./u, "only the directory both scopes touch is shared");
    assert.match(briefing.text, /name the defect class of every finding and check the shared paths for the same class/u);
  }
  const envelope = k2Render(input, "antigravity")[0].text;
  assert.ok(envelope.includes("shared-path: /work/repo/plugins/x/lib/"), "the envelope carries the shared path as an absolute row");
  assert.equal(envelope.includes("shared-path: /work/repo/plugins/y"), false);
  assert.deepEqual(dispatchFindings({ subagentType: "critic", prompt: envelope, transport: "antigravity" }).findings.filter(({ code }) => code.startsWith("DISPATCH-CONTAMINATION-")), [], "the paths-only contamination rules admit the shared-path row");
  assert.equal(/Shared code paths across the split scopes/u.test(k2Render(k2Preflight())[0].text), false, "a whole-range review has no such text");
});

test("C72 W2-K2 C41 a split with no shared directory says so and still asks for the defect class", () => {
  const text = k2Render(splitInput([["a/one.mjs"], ["b/two.mjs"]]))[0].text;
  assert.match(text, /Shared code paths across the split scopes: none by directory\./u);
  assert.match(text, /name the defect class of every finding/u);
});

// C72 W2-K2 C55 (AC-264): the briefing's ruleset id is the loaded one, never the candidate commit.
test("C72 W2-K2 C55 the briefing and the envelope name the loaded ruleset id, not the candidate commit", () => {
  const loaded = "d".repeat(64);
  for (const runner of ["claude", "antigravity"]) {
    const text = renderCriticBriefings({ preflight: k2Preflight(), templateText: TEMPLATE, commits: [BASE, HEAD], runner, root: runner === "antigravity" ? "/work/repo" : null, projectName: "p", rulesetId: loaded }).briefings[0].text;
    assert.ok(text.includes(`ruleset-sha: ${loaded.slice(0, 12)}`) || text.includes(`Ruleset SHA: ${loaded.slice(0, 12)}`), `${runner}: the loaded id`);
    assert.equal(text.includes("c".repeat(12)), false, `${runner}: the candidate-derived id is gone`);
  }
});

// C74 W1 (B27, AC-264): an Antigravity envelope binds the installed plugin view's content id (12 characters, like the ruleset), so a briefing built against one plugin view
// is not the same text, and not the same generator stamp, as one built against another. Other runners carry no such row.
const viewRender = (runner, extra = {}) => renderCriticBriefings({ preflight: k2Preflight(), templateText: TEMPLATE, commits: [BASE, HEAD], runner, root: runner === "antigravity" ? "/work/repo" : null, projectName: "p", rulesetId: "d".repeat(64), ...extra }).briefings[0].text;

test("C74 W1 B27 the Antigravity envelope names the plugin view id, a different view gives a different envelope and stamp", () => {
  const one = viewRender("antigravity", { pluginViewId: "e".repeat(64) });
  const other = viewRender("antigravity", { pluginViewId: "f".repeat(64) });
  assert.ok(one.includes(`plugin-view: ${"e".repeat(12)}\n`), "the row carries the 12 character view id");
  assert.equal(one.includes("e".repeat(13)), false, "never the long value");
  assert.notEqual(one, other);
  const stamp = (text) => text.split("\n").find((line) => line.includes("pipeline-agy-critic-envelope:"));
  assert.notEqual(stamp(one), stamp(other), "the generator stamp covers the row");
  assert.equal(viewRender("claude", { pluginViewId: "e".repeat(64) }).includes("plugin-view:"), false, "only Antigravity has the row");
});

test("C74 W1 B27 the plugin view id is read from the observed plugin root when no caller holds one, and an unreadable view leaves the row out", () => {
  const rulesetDeps = { observe: () => ({ pluginRoot: "/installed/plugin", rulesetSource: {} }), snapshot: (root) => ({ contentSha256: root === "/installed/plugin" ? "9".repeat(64) : "0".repeat(64) }) };
  assert.ok(viewRender("antigravity", { rulesetDeps }).includes(`plugin-view: ${"9".repeat(12)}`));
  assert.equal(viewRender("antigravity", { rulesetDeps: { observe: () => { throw new Error("no plugin"); } } }).includes("plugin-view:"), false);
});

test("C74 W1 B27 the paths-only contamination rules admit the plugin-view row", () => {
  const envelope = viewRender("antigravity", { pluginViewId: "e".repeat(64) });
  assert.deepEqual(dispatchFindings({ subagentType: "critic", prompt: envelope, transport: "antigravity" }).findings.filter(({ code }) => code.startsWith("DISPATCH-CONTAMINATION-")), []);
});

test("C84-W2-P1-3: renderCriticBriefings replaces all literal <plugin-root> placeholders with the resolved plugin root and respects pluginRoot override", () => {
  const defaultRoot = fileURLToPath(new URL("..", import.meta.url)).replace(/\\/gu, "/").replace(/\/+$/u, "");
  const renderedDefault = renderCriticBriefings({
    preflight: k2Preflight(),
    templateText: TEMPLATE,
    commits: [BASE, HEAD],
    runner: "claude",
    root: null,
    projectName: "p",
  }).briefings[0].text;
  assert.equal(renderedDefault.includes("<plugin-root>"), false, "default render leaves zero literal <plugin-root>");
  assert.ok(renderedDefault.includes(`${defaultRoot}/skills/critic-review/references/critic-protocol.md`), "protocol path uses resolved default plugin root");
  assert.ok(renderedDefault.includes(`node ${defaultRoot}/scripts/pipeline-start-preflight.mjs --role critic`), "preflight command uses resolved default plugin root");
  assert.ok(renderedDefault.includes(`node ${defaultRoot}/scripts/critic-correction-input-bindings.mjs derive`), "bindings command uses resolved default plugin root");

  const renderedCustom = renderCriticBriefings({
    preflight: k2Preflight(),
    templateText: TEMPLATE,
    commits: [BASE, HEAD],
    runner: "codex",
    root: null,
    projectName: "p",
    pluginRoot: "/custom/plugin/root/",
  }).briefings[0].text;
  assert.equal(renderedCustom.includes("<plugin-root>"), false, "override render leaves zero literal <plugin-root>");
  assert.ok(renderedCustom.includes("/custom/plugin/root/skills/critic-review/references/critic-protocol.md"));
  assert.ok(renderedCustom.includes("node /custom/plugin/root/scripts/pipeline-start-preflight.mjs --role critic"));
  assert.ok(renderedCustom.includes("node /custom/plugin/root/scripts/critic-correction-input-bindings.mjs derive"));
  assert.deepEqual(dispatchFindings({ subagentType: "critic", prompt: renderedCustom, transport: "codex" }).findings.filter(({ code }) => code.startsWith("DISPATCH-CONTAMINATION-")), []);
});

test("C87-W1B: Critic briefing includes mini M1 direct-build note for active mini profile and keeps feature/epic briefings byte-unchanged", () => {
  const root = projectRoot("# Spec\n");
  try {
    const baseClaude = briefing(root, { runner: "claude" });
    const baseCodex = briefing(root, { runner: "codex" });
    const baseAgy = briefing(root, { runner: "antigravity" });

    for (const profile of ["feature", "epic"]) {
      mkdirSync(join(root, "project"), { recursive: true });
      writeFileSync(join(root, "project/pipeline-state.json"), JSON.stringify({
        activeFeature: { id: "demo", planPath: "specs/demo/prd.md", phase: "implementation" },
        planApproved: true,
        planSubmission: { profile },
      }));
      assert.equal(briefing(root, { runner: "claude" }), baseClaude, `${profile} claude byte-unchanged`);
      assert.equal(briefing(root, { runner: "codex" }), baseCodex, `${profile} codex byte-unchanged`);
      assert.equal(briefing(root, { runner: "antigravity" }), baseAgy, `${profile} antigravity byte-unchanged`);
    }

    writeFileSync(join(root, "project/pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "demo", planPath: "specs/demo/prd.md", phase: "implementation" },
      planApproved: true,
      planSubmission: { profile: "mini" },
    }));
    for (const runner of ["claude", "codex"]) {
      const miniText = briefing(root, { runner });
      assert.match(miniText, /mini.*M1/iu);
      assert.match(miniText, /direct Elephant/iu);
      assert.match(miniText, /EL-01/u);
      assert.deepEqual(
        dispatchFindings({ subagentType: "critic", prompt: miniText, transport: runner === "codex" ? "codex" : "direct" })
          .findings.filter(({ code }) => code.startsWith("DISPATCH-CONTAMINATION-")),
        [],
      );
    }

    // Legacy .claude/pipeline-state.json fallback when project/pipeline-state.json is absent
    rmSync(join(root, "project/pipeline-state.json"), { force: true });
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude/pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "demo", planPath: "specs/demo/prd.md", phase: "implementation" },
      planApproved: true,
      planSubmission: { profile: "mini" },
    }));
    const legacyMini = briefing(root, { runner: "claude" });
    assert.match(legacyMini, /mini.*M1/iu);
    assert.match(legacyMini, /EL-01/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C89-1a: Antigravity Critic envelope includes mini M1 direct-implementation line right after route: for active mini profile, keeps stamp valid and clear of CRITIC_DISPATCH_PROSE, and omits it for feature profile", async () => {
  const { verifyAgyCriticEnvelope } = await import("./critic-briefing-build.mjs");
  const { CRITIC_DISPATCH_PROSE } = await import("../hooks/antigravity-pretool-guard.mjs");
  const root = projectRoot("# Spec\n");
  try {
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project/pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "demo", planPath: "specs/demo/prd.md", phase: "implementation" },
      planApproved: true,
      planSubmission: { profile: "mini" },
    }));
    const rendered = briefing(root, { runner: "antigravity" });
    const lines = rendered.split("\n");
    const routeIdx = lines.findIndex((line) => /^route: T1$/u.test(line));
    assert.ok(routeIdx >= 0, "envelope carries route: T1");
    assert.equal(
      lines[routeIdx + 1],
      "profile: mini (M1: direct Elephant implementation commits without Goldfish slices are permitted; check code, spec, security, and test defects and MUST NOT flag direct Elephant authorship itself as an EL-01 violation)",
    );
    assert.deepEqual(verifyAgyCriticEnvelope(rendered), { ok: true });
    const filled = rendered.replace(/<FILL MODEL: [^>\n]+>/u, "gemini-4-argon");
    assert.deepEqual(verifyAgyCriticEnvelope(filled), { ok: true });
    assert.equal(CRITIC_DISPATCH_PROSE.test(rendered), false);
    assert.deepEqual(
      dispatchFindings({ subagentType: "critic", prompt: filled, transport: "antigravity" })
        .findings.filter(({ code }) => code.startsWith("DISPATCH-CONTAMINATION-")),
      [],
    );

    writeFileSync(join(root, "project/pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "demo", planPath: "specs/demo/prd.md", phase: "implementation" },
      planApproved: true,
      planSubmission: { profile: "feature" },
    }));
    const featureRendered = briefing(root, { runner: "antigravity" });
    assert.equal(featureRendered.includes("profile: mini"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C89-1b: Antigravity Critic envelope MODEL hint names agents/critic.md pro override without inherit-from-session prose or CRITIC_DISPATCH_PROSE", async () => {
  const { CRITIC_DISPATCH_PROSE } = await import("../hooks/antigravity-pretool-guard.mjs");
  const root = projectRoot("# Spec\n");
  try {
    const rendered = briefing(root, { runner: "antigravity" });
    const modelRow = rendered.split("\n").find((line) => line.startsWith("model: "));
    assert.ok(modelRow !== undefined, "envelope carries model row");
    assert.equal(modelRow.includes("(the Critic inherits it)"), false);
    assert.match(modelRow, /agents\/critic\.md/u);
    assert.match(modelRow, /\bpro\b/u);
    assert.match(modelRow, /^model: <FILL MODEL: the pro-tier model id \(agents\/critic\.md pins pro on Antigravity; never the word inherit, and the call itself passes no Model\)>$/u);
    assert.equal(CRITIC_DISPATCH_PROSE.test(rendered), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C98-1: Antigravity T1 Critic envelope emits assurance and verdict rows, passes CRITIC_DISPATCH_PROSE and contamination checks, and preserves verifyAgyCriticEnvelope across MODEL fill", async () => {
  const { verifyAgyCriticEnvelope } = await import("./critic-briefing-build.mjs");
  const { CRITIC_DISPATCH_PROSE } = await import("../hooks/antigravity-pretool-guard.mjs");
  const root = projectRoot("# Spec\n");
  try {
    const rendered = briefing(root, { runner: "antigravity" });
    const lines = rendered.split("\n");
    assert.ok(lines.includes("assurance: functional-equivalent-read-only; OS isolation not asserted"), "envelope carries T1 assurance row");
    assert.ok(lines.includes("verdict: yes"), "envelope carries verdict: yes row");
    assert.equal(CRITIC_DISPATCH_PROSE.test(rendered), false, "envelope triggers zero CRITIC_DISPATCH_PROSE words");
    const filled = rendered.replace(/<FILL MODEL: [^>\n]+>/u, "gemini-4-argon");
    assert.deepEqual(verifyAgyCriticEnvelope(filled), { ok: true }, "envelope stamp stays valid across MODEL fill");
    assert.deepEqual(
      dispatchFindings({ subagentType: "critic", prompt: filled, transport: "antigravity" }).findings,
      [],
      "filled Antigravity envelope emits zero dispatch/contamination findings",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C98-1: rangeGapBackfill surfaces mode and short evidence-course-head on Antigravity and Mode + trailer note on Claude/Codex, while normal dispatches omit them", async () => {
  const { verifyAgyCriticEnvelope } = await import("./critic-briefing-build.mjs");
  const { CRITIC_DISPATCH_PROSE } = await import("../hooks/antigravity-pretool-guard.mjs");
  const courseHead = "e".repeat(40);
  const root = projectRoot("# Spec\n");
  try {
    // 1. Normal non-backfill dispatch omits backfill markers on all runners
    for (const runner of ["antigravity", "claude", "codex"]) {
      const normal = briefing(root, { runner });
      assert.equal(normal.includes("mode: range-gap-backfill"), false, `${runner}: normal omits mode: range-gap-backfill`);
      assert.equal(normal.includes("evidence-course-head:"), false, `${runner}: normal omits evidence-course-head:`);
      assert.equal(normal.includes("Mode: range-gap-backfill"), false, `${runner}: normal omits Mode: range-gap-backfill`);
    }

    // 2. coordinatorOnly.rangeGapBackfill with full headCommit
    const backfillWithHead = {
      ...preflight(),
      coordinatorOnly: { rangeGapBackfill: { headCommit: courseHead } },
    };
    const agyHead = renderCriticBriefings({
      preflight: backfillWithHead,
      templateText: TEMPLATE,
      commits: [BASE, HEAD],
      runner: "antigravity",
      root,
      projectName: "p",
    }).briefings[0].text;
    const agyLines = agyHead.split("\n");
    assert.ok(agyLines.includes("mode: range-gap-backfill"), "Antigravity envelope emits mode: range-gap-backfill");
    assert.ok(agyLines.includes(`evidence-course-head: ${courseHead.slice(0, 12)}`), "Antigravity envelope emits 12-char evidence-course-head");
    const agyWithoutStamp = agyLines.filter((l) => !l.includes("pipeline-agy-critic-envelope:")).join("\n");
    assert.deepEqual(agyWithoutStamp.match(/[0-9a-f]{40,}/gu) ?? [], [], "no 40+ hex hash in Antigravity envelope outside stamp");
    assert.equal(CRITIC_DISPATCH_PROSE.test(agyHead), false, "backfill Antigravity envelope triggers zero CRITIC_DISPATCH_PROSE words");
    const agyFilled = agyHead.replace(/<FILL MODEL: [^>\n]+>/u, "gemini-4-argon");
    assert.deepEqual(verifyAgyCriticEnvelope(agyFilled), { ok: true });
    assert.deepEqual(dispatchFindings({ subagentType: "critic", prompt: agyFilled, transport: "antigravity" }).findings, []);

    for (const runner of ["claude", "codex"]) {
      const body = renderCriticBriefings({
        preflight: backfillWithHead,
        templateText: TEMPLATE,
        commits: [BASE, HEAD],
        runner,
        root,
        projectName: "p",
      }).briefings[0].text;
      assert.match(body, new RegExp(`Mode: range-gap-backfill \\(historical pre-course range; verify\\/diagnostic evidence bound to any commit on ${HEAD.slice(0, 12)}\\.\\.${courseHead.slice(0, 12)} is valid per critic-protocol\\.md`, "u"), `${runner}: body includes Mode: range-gap-backfill note`);
      assert.match(body, /none in evidence paths \(range-gap-backfill: verify authorship from commit trailers and machine verify evidence; never set trajectory_verdict to 'not verifiable' solely for absent stripped projections\)/u, `${runner}: DISPATCH_LIST_PATH carries backfill trailer note`);
      assert.deepEqual(body.match(/[0-9a-f]{40,}/gu) ?? [], [], `${runner}: no 40+ hex hash in body`);
      const contam = dispatchFindings({ subagentType: "critic", prompt: body, transport: runner === "codex" ? "codex" : "direct" })
        .findings.filter(({ code }) => code.startsWith("DISPATCH-CONTAMINATION-"));
      assert.deepEqual(contam, [], `${runner}: zero contamination findings`);
    }

    // 3. Fallback admitRequest.review.rangeGapBackfill: true (no coordinatorOnly.rangeGapBackfill)
    const fallbackPreflight = {
      status: "packet-ready",
      admitRequest: { trigger: "T1", review: { rangeGapBackfill: true } },
      dispatch: preflight().dispatch,
    };
    const agyFallback = renderCriticBriefings({
      preflight: fallbackPreflight,
      templateText: TEMPLATE,
      commits: [BASE, HEAD],
      runner: "antigravity",
      root,
      projectName: "p",
    }).briefings[0].text;
    assert.ok(agyFallback.split("\n").includes("mode: range-gap-backfill"), "fallback emits mode: range-gap-backfill");
    assert.equal(agyFallback.includes("evidence-course-head:"), false, "fallback without headCommit omits evidence-course-head");
    assert.equal(CRITIC_DISPATCH_PROSE.test(agyFallback), false);
    const agyFallbackFilled = agyFallback.replace(/<FILL MODEL: [^>\n]+>/u, "gemini-4-argon");
    assert.deepEqual(verifyAgyCriticEnvelope(agyFallbackFilled), { ok: true });
    assert.deepEqual(dispatchFindings({ subagentType: "critic", prompt: agyFallbackFilled, transport: "antigravity" }).findings, []);

    for (const runner of ["claude", "codex"]) {
      const bodyFallback = renderCriticBriefings({
        preflight: fallbackPreflight,
        templateText: TEMPLATE,
        commits: [BASE, HEAD],
        runner,
        root,
        projectName: "p",
      }).briefings[0].text;
      assert.match(bodyFallback, new RegExp(`Mode: range-gap-backfill .*${HEAD.slice(0, 12)}\\.\\.(?:HEAD)`, "u"), `${runner}: fallback uses HEAD`);
      assert.match(bodyFallback, /range-gap-backfill: verify authorship from commit trailers/u);
      const contam = dispatchFindings({ subagentType: "critic", prompt: bodyFallback, transport: runner === "codex" ? "codex" : "direct" })
        .findings.filter(({ code }) => code.startsWith("DISPATCH-CONTAMINATION-"));
      assert.deepEqual(contam, []);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C98-1: critic-protocol.md documents Antigravity T1 assurance/verdict rows and range-gap-backfill CR-01a/trajectory admission", () => {
  const protocol = readFileSync(fileURLToPath(new URL("../skills/critic-review/references/critic-protocol.md", import.meta.url)), "utf8");
  assert.match(protocol, /assurance: functional-equivalent-read-only; OS isolation not asserted/u);
  assert.match(protocol, /verdict: yes/u);
  assert.match(protocol, /mode: range-gap-backfill/u);
  assert.match(protocol, /evidence-course-head/u);
  assert.match(protocol, /git merge-base --is-ancestor/u);
  assert.match(protocol, /CR-01a/u);
  assert.match(protocol, /grades `consistent` rather than `not verifiable`/u);
});

test("C102-W4: Antigravity envelope emits contamination-free verdict-format row right after verdict: yes and preserves stamp", async () => {
  const { verifyAgyCriticEnvelope } = await import("./critic-briefing-build.mjs");
  const { CRITIC_DISPATCH_PROSE } = await import("../hooks/antigravity-pretool-guard.mjs");
  const root = projectRoot("# Spec\n");
  try {
    const rendered = briefing(root, { runner: "antigravity" });
    const lines = rendered.split("\n");
    const verdictIdx = lines.indexOf("verdict: yes");
    assert.ok(verdictIdx >= 0, "envelope carries verdict: yes");
    assert.equal(
      lines[verdictIdx + 1],
      "verdict-format: fenced-json(findings,deliberately_not_flagged,trajectory_verdict,trajectory_evidence,briefing_violations,pass)",
    );
    assert.equal(CRITIC_DISPATCH_PROSE.test(rendered), false, "zero CRITIC_DISPATCH_PROSE words");
    const filled = rendered.replace(/<FILL MODEL: [^>\n]+>/u, "gemini-4-argon");
    assert.deepEqual(verifyAgyCriticEnvelope(filled), { ok: true }, "stamp valid after MODEL fill");
    assert.deepEqual(dispatchFindings({ subagentType: "critic", prompt: filled, transport: "antigravity" }).findings, []);
    assert.equal(briefing(root, { runner: "claude" }).includes("verdict-format:"), false, "Claude body omits envelope row");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CX-07: consumer repo without roles/critic.md resolves bare roles/critic.md pointers to pluginRoot/roles/critic.md and agent prompts forbid cat roles/critic.md", () => {
  const consumerRoot = projectRoot("# Spec\n");
  const sourceRoot = projectRoot("# Spec\n");
  try {
    mkdirSync(join(sourceRoot, "roles"), { recursive: true });
    writeFileSync(join(sourceRoot, "roles/critic.md"), "# Critic role\n");

    const customPluginRoot = "C:\\custom\\plugin\\root\\";
    const consumerBriefing = renderCriticBriefings({
      preflight: k2Preflight(),
      templateText: TEMPLATE,
      commits: [BASE, HEAD],
      runner: "codex",
      root: consumerRoot,
      projectName: "p",
      pluginRoot: customPluginRoot,
    }).briefings[0].text;
    assert.ok(
      consumerBriefing.includes("C:/custom/plugin/root/roles/critic.md"),
      "consumer repo briefing resolves bare roles/critic.md to forward-slash normalized pluginRoot/roles/critic.md",
    );
    assert.equal(
      /(?<![/\w.-])roles\/critic\.md/u.test(consumerBriefing),
      false,
      "consumer repo briefing leaves zero bare repo-root roles/critic.md pointers",
    );
    assert.deepEqual(
      dispatchFindings({ subagentType: "critic", prompt: consumerBriefing, transport: "codex" })
        .findings.filter(({ code }) => code.startsWith("DISPATCH-CONTAMINATION-")),
      [],
      "resolved role pointer causes zero contamination findings",
    );

    const sourceBriefing = renderCriticBriefings({
      preflight: k2Preflight(),
      templateText: TEMPLATE,
      commits: [BASE, HEAD],
      runner: "claude",
      root: sourceRoot,
      projectName: "p",
      pluginRoot: customPluginRoot,
    }).briefings[0].text;
    assert.ok(sourceBriefing.includes("`roles/critic.md`"), "source checkout keeps repo-root roles/critic.md pointer");
    assert.equal(sourceBriefing.includes("C:/custom/plugin/root/roles/critic.md"), false);

    for (const agentFile of ["../agents/critic.md", "../agents/critic-high-risk.md"]) {
      const text = readFileSync(fileURLToPath(new URL(agentFile, import.meta.url)), "utf8");
      assert.match(text, /NEVER run `cat roles\/critic\.md`/u, `${agentFile}: forbids cat roles/critic.md`);
      assert.match(text, /<plugin-root>\/roles\/critic\.md/u, `${agentFile}: directs reading <plugin-root>/roles/critic.md`);
    }
  } finally {
    rmSync(consumerRoot, { recursive: true, force: true });
    rmSync(sourceRoot, { recursive: true, force: true });
  }
});

test("C107-M1: CBB-EVIDENCE-UNTRACKED repair points to register-feature-package.mjs and evidence-only commit without moving --candidate", () => {
  const fx = pathsFixture();
  try {
    writeFileSync(join(fx.root, "scratch", "untracked-evidence.json"), "{}\n");
    const error = refusalOf(() => pathsBuild(fx, { over: { evidencePaths: ["specs/demo/evidence/e.json", "scratch/untracked-evidence.json"] } }));
    assert.equal(error?.code, "CBB-EVIDENCE-UNTRACKED", String(error?.message));
    assert.match(error.message, /register-feature-package\.mjs/u);
    assert.match(error.message, /--add-verify-evidence/u);
    assert.match(error.message, /--add-diagnostic-evidence/u);
    assert.match(error.message, /evidence-only commit/iu);
    assert.doesNotMatch(error.message, /use that commit as the candidate/iu);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});
