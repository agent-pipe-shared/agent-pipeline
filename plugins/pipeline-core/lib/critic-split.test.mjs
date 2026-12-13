// SPDX-License-Identifier: SUL-1.0
// C33-FR3 (AC-108, existing accepted criterion): the Critic splitter weighs a part by the lines of its files as well as by their count. Criterion-bound cases, written before the
// implementation: a part of few files but many lines does not fit one Critic's budget (a consumer run: 28 integration test files, three fresh Critics ended at the budget
// checkpoint), so a heavy part is cut further; a light part stays exactly as the file-count bound cut it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as splitLib from "./critic-split.mjs";

const { SPLIT_MAX_CHANGED_FILES, buildCriticSplit, criticSplitProblem } = splitLib;

function git(root, args) {
  const run = spawnSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-C", root, ...args], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}
const commit = (root, message) => { git(root, ["add", "-A"]); git(root, ["commit", "-q", "-m", message]); return git(root, ["rev-parse", "HEAD"]); };
const lines = (count) => `${Array.from({ length: count }, (_, index) => `export const l${index} = ${index};`).join("\n")}\n`;

/** A repository whose range adds `files` (path -> line count) and deletes `deleted` (paths that exist at the base). No architecture plan: every path is in the shared group. */
function rangeFixture(files, deleted = []) {
  const root = mkdtempSync(join(tmpdir(), "critic-split-weight-"));
  git(root, ["init", "-q"]);
  writeFileSync(join(root, "README.md"), "x\n");
  mkdirSync(join(root, "src", "a"), { recursive: true });
  for (const path of deleted) writeFileSync(join(root, path), lines(3));
  const base = commit(root, "base");
  for (const path of deleted) rmSync(join(root, path));
  for (const [path, count] of Object.entries(files)) {
    mkdirSync(join(root, path.slice(0, path.lastIndexOf("/"))), { recursive: true });
    writeFileSync(join(root, path), lines(count));
  }
  const candidate = commit(root, "candidate");
  const result = { status: "packet-ready", base: { commit: base }, candidate: { commit: candidate }, spec: { path: "specs/feat/spec.md" }, dispatch: { reviewerInput: {} } };
  return { root, result, files };
}
const many = (count, lineCount, dir = "src/a") => Object.fromEntries(Array.from({ length: count }, (_, index) => [`${dir}/f${String(index).padStart(2, "0")}.mjs`, lineCount]));
const weightOf = (fx, paths) => paths.reduce((sum, path) => sum + (fx.files[path] ?? 0), 0);

test("C33A an admitted split cut under an older, larger bound still covers its range; a gap, a foreign path, an oversize part, another range or reviewer input does not", () => {
  const fx = rangeFixture(many(40, 5));
  try {
    const current = buildCriticSplit({ root: fx.root, result: fx.result });
    assert.ok(current !== null && current.entries.length >= 2, "40 files are split under the current bound");
    // The split a plugin with a bound of 28 files admitted: the same paths in two parts of 20, a different object than today's rebuild.
    const paths = current.entries.flatMap((entry) => entry.paths).sort();
    const part = (id, items, index) => ({ id, moduleId: null, paths: items, scopeMarker: `${current.entries[0].scopeMarker.replace(current.entries[0].id, id)}`,
      reviewerInput: { ...fx.result.dispatch.reviewerInput, changedPaths: items }, batchScopeLine: `Batch scope (MP-07): part ${index + 1} of 2 of one split review round.` });
    const older = { ...current, maxChangedFiles: 28, entries: [part("shared-part-1", paths.slice(0, 20), 0), part("shared-part-2", paths.slice(20), 1)] };
    assert.equal(criticSplitProblem(older), null, "the older split is well formed");
    assert.notDeepEqual(older, current, "today's rebuild differs");
    assert.equal(splitLib.admittedSplitCoverageProblem({ root: fx.root, result: fx.result, split: older }), null);
    assert.equal(splitLib.admittedSplitCoverageProblem({ root: fx.root, result: fx.result, split: current }), null);
    const withEntries = (entries, extra = {}) => ({ ...older, ...extra, entries });
    const gap = withEntries([older.entries[0], { ...older.entries[1], paths: older.entries[1].paths.slice(1), reviewerInput: { changedPaths: older.entries[1].paths.slice(1) } }]);
    assert.match(splitLib.admittedSplitCoverageProblem({ root: fx.root, result: fx.result, split: gap }), /every reviewable path/u);
    const foreignPaths = [...older.entries[1].paths, "src/a/not-in-range.mjs"];
    const foreign = withEntries([older.entries[0], { ...older.entries[1], paths: foreignPaths, reviewerInput: { changedPaths: foreignPaths } }]);
    assert.match(splitLib.admittedSplitCoverageProblem({ root: fx.root, result: fx.result, split: foreign }), /every reviewable path/u);
    assert.match(splitLib.admittedSplitCoverageProblem({ root: fx.root, result: fx.result, split: { ...older, maxChangedFiles: 18 } }), /above the bound it was admitted under/u);
    assert.match(splitLib.admittedSplitCoverageProblem({ root: fx.root, result: fx.result, split: { ...older, changedFileCount: 39 } }), /another range/u);
    const otherInput = withEntries([older.entries[0], { ...older.entries[1], reviewerInput: { ...older.entries[1].reviewerInput, specPath: "other.md" } }]);
    assert.match(splitLib.admittedSplitCoverageProblem({ root: fx.root, result: fx.result, split: otherInput }), /another reviewer input/u);
    assert.notEqual(splitLib.admittedSplitCoverageProblem({ root: fx.root, result: fx.result, split: { ...older, schema: "x" } }), null, "a malformed split is refused");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C33-FR3 the weight bound is one exported figure next to the file-count bound", () => {
  assert.ok(Number.isSafeInteger(splitLib.SPLIT_MAX_PART_LINES) && splitLib.SPLIT_MAX_PART_LINES > 0, `SPLIT_MAX_PART_LINES is ${splitLib.SPLIT_MAX_PART_LINES}`);
});

test("C33-FR3 a part of many files and many lines is cut further: no entry is overloaded unless it is one file, every path stays in exactly one entry, and the split is deterministic", () => {
  const files = many(40, 200);
  const fx = rangeFixture(files);
  try {
    const first = buildCriticSplit({ root: fx.root, result: fx.result });
    assert.ok(first !== null, "40 files are above the file bound");
    assert.equal(criticSplitProblem(first), null);
    const bound = splitLib.SPLIT_MAX_PART_LINES;
    assert.ok(Object.values(files).reduce((sum, count) => sum + count, 0) > 2 * bound, "the fixture is heavy enough to need several parts");
    for (const entry of first.entries) {
      assert.ok(entry.paths.length <= SPLIT_MAX_CHANGED_FILES, `${entry.id}: ${entry.paths.length} files`);
      assert.ok(entry.paths.length === 1 || !splitLib.splitPartOverloaded(entry.paths.length, weightOf(fx, entry.paths)), `${entry.id}: ${entry.paths.length} files, ${weightOf(fx, entry.paths)} lines is overloaded`);
    }
    assert.deepEqual(first.entries.flatMap((entry) => entry.paths).sort(), Object.keys(files).sort(), "disjoint and covering");
    assert.deepEqual(buildCriticSplit({ root: fx.root, result: fx.result }), first, "admit rebuilds the identical object");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C33-FR3 a light range is cut exactly as the file-count bound alone cuts it", () => {
  const fx = rangeFixture(many(SPLIT_MAX_CHANGED_FILES + 12, 5));
  try {
    const split = buildCriticSplit({ root: fx.root, result: fx.result });
    assert.deepEqual(split.entries.map((entry) => entry.paths.length), [SPLIT_MAX_CHANGED_FILES, 12]);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C33-FR3 one file above the weight bound is never cut and nothing is dropped: it shares an entry only with fewer files than the heavy-part count; a deleted path weighs nothing and stays covered", () => {
  const files = { ...many(30, 4), "src/a/huge.mjs": splitLib.SPLIT_MAX_PART_LINES + 500 };
  const fx = rangeFixture(files, ["src/a/old.mjs"]);
  try {
    const split = buildCriticSplit({ root: fx.root, result: fx.result });
    const holder = split.entries.find((entry) => entry.paths.includes("src/a/huge.mjs"));
    assert.ok(holder.paths.length === 1 || holder.paths.length < splitLib.SPLIT_HEAVY_PART_FILES, `the heavy file shares its entry with ${holder.paths.length - 1} paths`);
    for (const entry of split.entries) assert.ok(entry.paths.length === 1 || !splitLib.splitPartOverloaded(entry.paths.length, weightOf(fx, entry.paths)), `${entry.id} is overloaded`);
    assert.deepEqual(split.entries.flatMap((entry) => entry.paths).sort(), [...Object.keys(files), "src/a/old.mjs"].sort());
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C33-FR3b (PO decision 2026-11-21) a part of few files stays whole however heavy it is: weight alone never cuts a healthy part", () => {
  // C33A PR-3: one file fewer than the heavy-part count, each far heavier than the weight bound allows in all, stays one entry.
  const few = splitLib.SPLIT_HEAVY_PART_FILES - 1;
  const fx = rangeFixture({ ...many(few, 400, "src/a"), ...many(20, 5, "src/b") });
  try {
    assert.ok(few * 400 > splitLib.SPLIT_MAX_PART_LINES, "the few files weigh more than the weight bound");
    const split = buildCriticSplit({ root: fx.root, result: fx.result });
    assert.ok(split !== null, "the range is above the file bound, so it is split");
    const holders = split.entries.filter((entry) => entry.paths.some((path) => path.startsWith("src/a/")));
    assert.equal(holders.length, 1, `the ${few} heavy files stay in one entry`);
    assert.equal(holders[0].paths.filter((path) => path.startsWith("src/a/")).length, few);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C33-FR3b (PO decision 2026-11-21) the measured failing shape, many files AND many lines in one module, is still cut; a light neighbour of the same file count is not", () => {
  const fx = rangeFixture({ ...many(SPLIT_MAX_CHANGED_FILES, 230, "src/heavy"), ...many(SPLIT_MAX_CHANGED_FILES, 20, "src/light") });
  try {
    const split = buildCriticSplit({ root: fx.root, result: fx.result });
    const heavy = split.entries.filter((entry) => entry.paths.some((path) => path.startsWith("src/heavy/")));
    const light = split.entries.filter((entry) => entry.paths.some((path) => path.startsWith("src/light/")));
    assert.ok(heavy.length >= 2, `28 files of 6,440 lines are cut (${heavy.length} entries)`);
    assert.equal(light.length, 1, "28 files of 560 lines stay one entry");
    for (const entry of split.entries) assert.ok(!splitLib.splitPartOverloaded(entry.paths.length, weightOf(fx, entry.paths)), `${entry.id} is overloaded`);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C37-ENFORCE-PARALLEL-FULL-SPLIT: Full Round 1 with <= 18 files and > 3,000 LOC across multiple architecture modules splits deterministically across modules without packing into a > 3,000 LOC monolith", () => {
  const root = mkdtempSync(join(tmpdir(), "critic-split-c37-"));
  try {
    git(root, ["init", "-q"]);
    writeFileSync(join(root, "README.md"), "base\n");
    const base = commit(root, "base");
    mkdirSync(join(root, "specs", "feat"), { recursive: true });
    const design = {
      schema: "pipeline.architecture-design.v1",
      modules: [
        { id: "engine", ownedPaths: ["src/engine/**"] },
        { id: "store", ownedPaths: ["src/store/**"] },
        { id: "ui", ownedPaths: ["src/ui/**"] },
      ],
    };
    writeFileSync(join(root, "specs", "feat", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(design, null, 2)}\n\`\`\`\n`);
    writeFileSync(join(root, "specs", "feat", "spec.md"), "# Spec\n");
    // 15 files total (<= 18!), 5,400 LOC across 3 modules (1,800 LOC each)
    for (const mod of ["engine", "store", "ui"]) {
      mkdirSync(join(root, "src", mod), { recursive: true });
      for (let i = 0; i < 5; i += 1) writeFileSync(join(root, "src", mod, `m${i}.mjs`), lines(360));
    }
    const candidate = commit(root, "candidate");
    const fullResult = {
      status: "packet-ready",
      base: { commit: base },
      candidate: { commit: candidate },
      spec: { path: "specs/feat/spec.md" },
      dispatch: { reviewerInput: {} },
    };
    const split = buildCriticSplit({ root, result: fullResult });
    assert.ok(split !== null, "17 changed files with > 5,400 LOC across 3 modules must split on Round 1");
    assert.ok(split.entries.length >= 2, `expected >= 2 parallel shards, got ${split.entries.length}`);
    for (const entry of split.entries) {
      const entryLoc = entry.paths.reduce((acc, p) => acc + (p.startsWith("src/") ? 360 : 10), 0);
      assert.ok(entryLoc <= splitLib.SPLIT_MAX_PART_LINES + 50, `shard ${entry.id} exceeds SPLIT_MAX_PART_LINES (${entryLoc})`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C69 I1 (AC-239): a plan module that owns a last-segment wildcard (`lib/critic-*`) owns the changed files the shared matcher accepts; the longest pattern still wins.
// Two files of 1,800 lines each in two groups make a heavy Full Round 1, so the split names one entry per owning module.
function wildcardOwnership(modules) {
  const root = mkdtempSync(join(tmpdir(), "critic-split-wildcard-"));
  try {
    git(root, ["init", "-q"]);
    writeFileSync(join(root, "README.md"), "base\n");
    mkdirSync(join(root, "specs", "feat"), { recursive: true });
    writeFileSync(join(root, "specs", "feat", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify({ schema: "pipeline.architecture-design.v1", modules }, null, 2)}\n\`\`\`\n`);
    writeFileSync(join(root, "specs", "feat", "spec.md"), "# Spec\n");
    const base = commit(root, "base");
    mkdirSync(join(root, "lib"), { recursive: true });
    for (const name of ["critic-a.mjs", "other.mjs"]) writeFileSync(join(root, "lib", name), lines(1800));
    const candidate = commit(root, "candidate");
    const result = { status: "packet-ready", base: { commit: base }, candidate: { commit: candidate }, spec: { path: "specs/feat/spec.md" }, dispatch: { reviewerInput: {} } };
    const split = buildCriticSplit({ root, result });
    assert.ok(split !== null, "two heavy files in two groups must split on Round 1");
    return Object.fromEntries(split.entries.map((entry) => [entry.id, entry.paths]));
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("C69 I1 (1) a module owning a last-segment wildcard owns lib/critic-a.mjs and not lib/other.mjs", () => {
  assert.deepEqual(wildcardOwnership([{ id: "crit", ownedPaths: ["lib/critic-*"] }]), { crit: ["lib/critic-a.mjs"], shared: ["lib/other.mjs"] });
});

test("C69 I1 (1) when lib/* and lib/critic-* both match, the wildcard module wins; the prefix module keeps the rest", () => {
  assert.deepEqual(wildcardOwnership([{ id: "everything", ownedPaths: ["lib/*"] }, { id: "crit", ownedPaths: ["lib/critic-*"] }]), { crit: ["lib/critic-a.mjs"], everything: ["lib/other.mjs"] });
});

test("C69 I1 (1) the dir/ and exact forms keep their rules: an exact path beats a prefix, and an exact path is not a wildcard", () => {
  assert.deepEqual(wildcardOwnership([{ id: "everything", ownedPaths: ["lib/"] }, { id: "one", ownedPaths: ["lib/critic-a.mjs"] }]), { one: ["lib/critic-a.mjs"], everything: ["lib/other.mjs"] });
});

test("C37-ENFORCE-PARALLEL-FULL-SPLIT: parallel-wave-gate enforces FANOUT-WAVE-INCOMPLETE until all split shards launch and CODEX-WAIT-TIMEOUT-TOO-SHORT on short polls", async () => {
  const { recordSplitWaveLaunches, evaluateParallelWaveGate, evaluateForegroundSplitShard, evaluateCodexWaitTimeout } = await import("./parallel-wave-gate.mjs");
  const commonDir = mkdtempSync(join(tmpdir(), "critic-wave-gate-"));
  try {
    const packetId = "a".repeat(32);
    const pktDir = join(commonDir, "agent-pipeline", "critic-packets", packetId);
    mkdirSync(pktDir, { recursive: true });
    writeFileSync(join(pktDir, "split.json"), JSON.stringify({
      schema: "pipeline.critic-review-split.v1",
      base: "1".repeat(40),
      candidate: "2".repeat(40),
      entries: [{ id: "engine" }, { id: "store" }, { id: "ui" }],
    }));

    assert.equal(evaluateParallelWaveGate({ commonDir }).ok, true, "before first shard launches, no incomplete wave");
    assert.equal(evaluateForegroundSplitShard({ commonDir, prompts: ["Begin with scope:engine "], runInBackground: false }).code, "FANOUT-WAVE-INCOMPLETE");

    recordSplitWaveLaunches({ commonDir, prompts: ["scope-marker: scope:engine"] });
    const incomplete = evaluateParallelWaveGate({ commonDir });
    assert.equal(incomplete.ok, false);
    assert.equal(incomplete.code, "FANOUT-WAVE-INCOMPLETE");
    assert.deepEqual(incomplete.unlaunched, ["store", "ui"]);

    recordSplitWaveLaunches({ commonDir, prompts: ["scope:store", "scope:ui"] });
    assert.equal(evaluateParallelWaveGate({ commonDir }).ok, true, "once all 3 shards are launched, waiting is permitted");

    assert.equal(evaluateCodexWaitTimeout({ timeout_ms: 25_000 }).code, "CODEX-WAIT-TIMEOUT-TOO-SHORT");
    assert.equal(evaluateCodexWaitTimeout({ timeout_ms: 240_000 }).ok, true);
    assert.equal(evaluateCodexWaitTimeout({}).ok, true);
    const omittedExplicit = evaluateCodexWaitTimeout({}, { requireExplicit: true });
    assert.equal(omittedExplicit.ok, false);
    assert.equal(omittedExplicit.code, "CODEX-WAIT-TIMEOUT-TOO-SHORT");
    assert.match(omittedExplicit.reason, /240000/u);
    assert.equal(evaluateCodexWaitTimeout({ timeout_ms: null }, { activeWorkers: 1 }).code, "CODEX-WAIT-TIMEOUT-TOO-SHORT");
    assert.equal(evaluateCodexWaitTimeout({ timeout_ms: 240_000 }, { requireExplicit: true }).ok, true);
  } finally {
    rmSync(commonDir, { recursive: true, force: true });
  }
});

test("GF17-4a: countActiveCodexWorkers detects live Codex Goldfish and Critic workers and ignores terminal/consumed ones", async () => {
  const { countActiveCodexWorkers } = await import("./parallel-wave-gate.mjs");
  const repo = mkdtempSync(join(tmpdir(), "active-codex-workers-"));
  const commonDir = join(repo, ".git");
  try {
    const nativeDir = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
    const packetsDir = join(commonDir, "agent-pipeline", "critic-packets", "b".repeat(32));
    mkdirSync(nativeDir, { recursive: true });
    mkdirSync(packetsDir, { recursive: true });
    assert.equal(countActiveCodexWorkers({ projectRoot: repo, commonDir }), 0);

    const pendingSha = "c".repeat(64);
    writeFileSync(join(nativeDir, `agent-codex-${"1".repeat(32)}.json`), JSON.stringify({
      schema: "pipeline.native-goldfish-host-agent-binding.v1",
      pendingSha256: pendingSha,
      binding: { dispatchId: "slice-1" },
    }));
    assert.equal(countActiveCodexWorkers({ projectRoot: repo, commonDir }), 1);

    writeFileSync(join(packetsDir, "session-admission.json"), JSON.stringify({ status: "admitted" }));
    assert.equal(countActiveCodexWorkers({ projectRoot: repo, commonDir }), 2);

    writeFileSync(join(nativeDir, `authority-terminal-${pendingSha}.json`), JSON.stringify({ terminal: true }));
    assert.equal(countActiveCodexWorkers({ projectRoot: repo, commonDir }), 1);

    writeFileSync(join(packetsDir, "consumed.json"), JSON.stringify({ status: "consumed" }));
    assert.equal(countActiveCodexWorkers({ projectRoot: repo, commonDir }), 0);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("C43-CODEX-GOLDFISH-WAVE-GATE: evaluateGoldfishWaveGate enforces FANOUT-GOLDFISH-WAVE-INCOMPLETE until ready disjoint slices launch and respects Windows/deps/defer/cap", async () => {
  const { evaluateGoldfishWaveGate } = await import("./parallel-wave-gate.mjs");
  const repo = mkdtempSync(join(tmpdir(), "goldfish-wave-gate-"));
  const commonDir = join(repo, ".git");
  try {
    mkdirSync(join(repo, ".claude"), { recursive: true });
    mkdirSync(join(repo, "specs", "feat-wave"), { recursive: true });
    mkdirSync(join(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit"), { recursive: true });
    writeFileSync(join(repo, ".claude", "pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v0",
      activeFeature: { id: "feat-wave", planPath: "specs/feat-wave/prd.md", phase: "implementation" },
    }));
    const queue = {
      schema: "pipeline.slice-queue.v1",
      feature: "feat-wave",
      slices: [
        { id: "slice-a", title: "Module A", state: "ready", tier: "implementor", loadClass: "light", commitMode: "host-commit", writeScope: ["src/a/"], dependsOn: [] },
        { id: "slice-b", title: "Module B", state: "ready", tier: "implementor", loadClass: "light", commitMode: "host-commit", writeScope: ["src/b/"], dependsOn: [] },
        { id: "slice-c", title: "Module C", state: "ready", tier: "implementor", loadClass: "light", commitMode: "host-commit", writeScope: ["src/c/"], dependsOn: ["slice-a"] },
      ],
    };
    writeFileSync(join(repo, "specs", "feat-wave", "slice-queue.json"), JSON.stringify(queue, null, 2));

    assert.equal(evaluateGoldfishWaveGate({ projectRoot: repo, commonDir, platform: "linux", liveSlices: [] }).ok, true, "no live Goldfish -> allow wait_agent");
    const blocked = evaluateGoldfishWaveGate({ projectRoot: repo, commonDir, platform: "linux", liveSlices: ["slice-a"] });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, "FANOUT-GOLDFISH-WAVE-INCOMPLETE");
    assert.deepEqual(blocked.unlaunched, ["slice-b"], "slice-c depends on slice-a so only slice-b is launchable");

    assert.equal(evaluateGoldfishWaveGate({ projectRoot: repo, commonDir, platform: "win32", liveSlices: ["slice-a"] }).ok, true, "Windows single-lane always allowed");
    assert.equal(evaluateGoldfishWaveGate({ projectRoot: repo, commonDir, platform: "linux", liveSlices: ["slice-a", "slice-b"] }).ok, true, "once all independent ready slices launch, allow wait_agent");
    assert.equal(evaluateGoldfishWaveGate({ projectRoot: repo, commonDir, platform: "linux", liveSlices: ["slice-a"], maxWave: 1 }).ok, true, "when wave cap reached, allow wait_agent");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("C37-ENFORCE-SURGICAL-CRITIC-DELTA: 28 micro-touched files on Round >= 2 stay 1 fast Delta Critic via --numstat, deriveCriticDeltaTargets emits zero prose, and constrainDeltaVerdictToDiffHunks strips CRL-DELTA-FINDING-OUTSIDE-HUNKS idempotently", async () => {
  const { deriveCriticDeltaTargets, constrainDeltaVerdictToDiffHunks } = await import("./critic-delta-targets.mjs");
  const { criticRoundPassed } = await import("./critic-round-pass.mjs");
  const root = mkdtempSync(join(tmpdir(), "critic-delta-c37-"));
  try {
    git(root, ["init", "-q"]);
    mkdirSync(join(root, "src"), { recursive: true });
    // Create 28 large 300-LOC files at base (8,400 total blob lines!)
    for (let i = 0; i < 28; i += 1) {
      writeFileSync(join(root, "src", `f${String(i).padStart(2, "0")}.mjs`), lines(300));
    }
    writeFileSync(join(root, "src", "untouched.mjs"), lines(200));
    const base = commit(root, "round1-candidate");

    // Touch 28 files with a tiny 2-line fix at line 10 (total diff = 56 lines, <= 25 per file!)
    for (let i = 0; i < 28; i += 1) {
      const p = join(root, "src", `f${String(i).padStart(2, "0")}.mjs`);
      const arr = lines(300).split("\n");
      arr[9] = "export const l9 = 9999; // surgical fix";
      writeFileSync(p, arr.join("\n"));
    }
    const candidate = commit(root, "round2-delta-candidate");

    // Full Round 1 over 28 files splits, whereas Delta Round 2 over 28 micro-touched files stays null (1 fast Delta Critic!)
    const fullSplit = buildCriticSplit({
      root,
      result: { status: "packet-ready", base: { commit: base }, candidate: { commit: candidate }, spec: { path: "specs/feat/spec.md" }, dispatch: { reviewerInput: {} } },
    });
    assert.ok(fullSplit !== null && fullSplit.entries.length >= 2, "Round 1 over 28 files splits");

    const deltaSplit = buildCriticSplit({
      root,
      result: {
        status: "packet-ready",
        base: { commit: base },
        candidate: { commit: candidate },
        spec: { path: "specs/feat/spec.md" },
        dispatch: { reviewerInput: {} },
        coordinatorOnly: { courseAdmission: { round: 2, mode: "delta" } },
      },
    });
    assert.equal(deltaSplit, null, "Round 2 delta with 28 micro-touched files (2 lines each) stays 1 fast Delta Critic");

    // Verify sandbox-safe prose-free delta-targets manifest
    const controlRoot = mkdtempSync(join(tmpdir(), "critic-ctrl-c37-"));
    try {
      const parentId = "c".repeat(32);
      mkdirSync(join(controlRoot, parentId), { recursive: true });
      writeFileSync(join(controlRoot, parentId, "result.json"), JSON.stringify({
        candidate: { commit: base },
        verdict: {
          findings: [{
            severity: "major",
            gap: "SENSITIVE-PRIOR-PROSE-GAP",
            risk: "SENSITIVE-PRIOR-PROSE-RISK",
            evidence: "src/f00.mjs:10",
            spec_ref: "AC-4",
          }],
        },
      }));
      const manifest = deriveCriticDeltaTargets({ root, base, candidate, round: 2, controlRoot });
      assert.equal(manifest.schema, "pipeline.critic-delta-targets.v1");
      assert.equal(JSON.stringify(manifest).includes("SENSITIVE-PRIOR-PROSE"), false, "zero prose enters delta-targets.json");
      assert.deepEqual(manifest.targets, [{
        id: `CRF-${parentId.slice(0, 12)}-1`,
        severity: "major",
        path: "src/f00.mjs",
        lineStart: 10,
        lineEnd: 10,
        criterionId: "AC-4",
      }]);
      assert.ok(manifest.diffHunks.some((h) => h.path === "src/f00.mjs" && h.newStart === 10));

      // Verify mechanical out-of-hunk stripping + idempotence
      const rawVerdict = {
        findings: [
          { severity: "major", gap: "New hunt in untouched file", risk: "noise", evidence: "src/untouched.mjs:50", spec_ref: "AC-1" },
          { severity: "major", gap: "New hunt at untouched bottom of touched file", risk: "noise", evidence: "src/f01.mjs:280", spec_ref: "AC-2" },
        ],
        deliberately_not_flagged: [],
        trajectory_verdict: "consistent",
        trajectory_evidence: "checked delta",
        briefing_violations: [],
        pass: false,
      };
      const firstPass = constrainDeltaVerdictToDiffHunks(rawVerdict, manifest);
      assert.equal(firstPass.quarantinedOutOfScopeCount, 2);
      assert.deepEqual(firstPass.verdict.findings, []);
      assert.equal(firstPass.verdict.pass, true);
      assert.equal(criticRoundPassed(firstPass.verdict), true);
      assert.ok(firstPass.verdict.deliberately_not_flagged.some((n) => n.startsWith("CRL-DELTA-FINDING-OUTSIDE-HUNKS: 2 ")));

      const secondPass = constrainDeltaVerdictToDiffHunks(firstPass.verdict, manifest);
      assert.deepEqual(secondPass.verdict, firstPass.verdict, "idempotent across source-return and finalizer");

      // In-hunk regression stays blocking!
      const inHunkVerdict = {
        ...rawVerdict,
        findings: [
          ...rawVerdict.findings,
          { severity: "major", gap: "Regression in changed hunk", risk: "real bug", evidence: "src/f01.mjs:11", spec_ref: "AC-2" },
        ],
      };
      const withInHunk = constrainDeltaVerdictToDiffHunks(inHunkVerdict, manifest);
      assert.equal(withInHunk.quarantinedOutOfScopeCount, 2);
      assert.equal(withInHunk.verdict.findings.length, 1);
      assert.equal(withInHunk.verdict.pass, false);
    } finally {
      rmSync(controlRoot, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C66 CD1 (AC-175, existing accepted criterion; PO decision 2026-11-25: one full Critic, then delta rounds over corrected areas only). Criterion-bound cases written before the code.
const cd1Entry = (id, paths) => ({ id, moduleId: null, paths, scopeMarker: `scope:${id}`, reviewerInput: {}, batchScopeLine: `Batch scope: ${id}` });
const cd1Split = () => ({ schema: splitLib.CRITIC_SPLIT_SCHEMA, base: "1".repeat(40), candidate: "2".repeat(40), maxChangedFiles: 18, changedFileCount: 2, plan: { status: "none", path: null }, entries: [cd1Entry("a", ["src/a.mjs"]), cd1Entry("b", ["src/b.mjs"])] });
const cd1Verdict = (id, over = {}) => ({ findings: [], deliberately_not_flagged: ["checked"], trajectory_verdict: "consistent", trajectory_evidence: `scope:${id} checked`, briefing_violations: [], pass: true, ...over });
const NO_PROJECTION = "scope:a the stripped authorship projection is absent from the evidence paths, so authorship is not verifiable";

test("C66 CD1 (3) a child judged not verifiable only because the stripped authorship projections were absent is CSM-CHILD-INVALID (a same-packet rerun repairs it), not a lost round", () => {
  const split = cd1Split();
  const projectionOnly = cd1Verdict("a", { pass: false, trajectory_verdict: "not verifiable", trajectory_evidence: NO_PROJECTION });
  assert.equal(splitLib.splitChildUnusable(split, "a", projectionOnly), "CSM-CHILD-INVALID");
  const merged = splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: projectionOnly }, { entryId: "b", verdict: cd1Verdict("b") }]);
  assert.equal(merged.ok, false);
  assert.equal(merged.code, "CSM-CHILD-INVALID");
  assert.equal(merged.entryId, "a");
  // The briefing is the defect (it handed no stripped projection), so the merge script's existing briefing-defect branch applies: no resume hint, the rerun route only.
  assert.equal(merged.cause, "briefing-violation");
  assert.ok(merged.message.includes(splitLib.splitRerunRoute("a")), merged.message);
  // A rerun of that entry in the same packet replaces the unusable return (the WP-7 route); the round then merges.
  const rerun = cd1Verdict("a", { trajectory_evidence: "scope:a checked, authorship verified from the Dispatch trailers" });
  assert.equal(splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: rerun }, { entryId: "b", verdict: cd1Verdict("b") }]).ok, true);
});

test("C66 CD1 (3) a FAIL child stays FAIL: a real finding, a different trajectory cause or a plain consistent verdict is never reclassified", () => {
  const split = cd1Split();
  const major = { gap: "g", risk: "r", severity: "major", evidence: "src/a.mjs:1", spec_ref: "AC-1" };
  assert.equal(splitLib.splitChildUnusable(split, "a", cd1Verdict("a", { pass: false, findings: [major], trajectory_verdict: "not verifiable", trajectory_evidence: NO_PROJECTION })), null);
  assert.equal(splitLib.splitChildUnusable(split, "a", cd1Verdict("a", { pass: false, trajectory_verdict: "not verifiable", trajectory_evidence: "scope:a the targeted log was never produced" })), null);
  assert.equal(splitLib.splitChildUnusable(split, "a", cd1Verdict("a", { pass: false, findings: [major] })), null);
  // Another missing artifact beside the projection keeps the child a FAIL: the projection is not the only reason.
  assert.equal(splitLib.splitChildUnusable(split, "a", cd1Verdict("a", { pass: false, trajectory_verdict: "not verifiable", trajectory_evidence: `${NO_PROJECTION}; the verify log is missing` })), null);
  assert.equal(splitLib.splitChildUnusable(split, "a", cd1Verdict("a", { pass: false, trajectory_verdict: "not verifiable", trajectory_evidence: "scope:a authorship verified from the Dispatch trailers; the verify log is missing" })), null);
  assert.equal(splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a", { pass: false, findings: [major] }) }, { entryId: "b", verdict: cd1Verdict("b") }]).verdict.pass, false);
});

function cd1PriorResult(root, base, evidences) {
  const common = git(root, ["rev-parse", "--git-common-dir"]);
  const dir = join(root, common, "agent-pipeline", "critic-packets", "d".repeat(32));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "result.json"), JSON.stringify({ candidate: { commit: base }, verdict: { findings: evidences.map((evidence) => ({ severity: "major", gap: "g", risk: "r", evidence, spec_ref: "AC-1" })) } }));
}

test("C66 CD1 (4) a delta whose every changed path lies inside the prior round's finding set is one Critic entry, not a module split", () => {
  const fx = rangeFixture(many(15, 300));
  try {
    const delta = { ...fx.result, coordinatorOnly: { courseAdmission: { round: 2, mode: "delta" } } };
    const paths = Object.keys(fx.files);
    assert.ok(buildCriticSplit({ root: fx.root, result: delta }) !== null, "SETUP: this delta is above the no-split thresholds, so it would split");
    cd1PriorResult(fx.root, fx.result.base.commit, paths.slice(0, 5).map((path) => `${path}:3`));
    assert.ok(buildCriticSplit({ root: fx.root, result: delta }) !== null, "a prior finding set that covers only part of the changed paths still splits");
    cd1PriorResult(fx.root, fx.result.base.commit, paths.map((path) => `${path}:3`));
    assert.equal(buildCriticSplit({ root: fx.root, result: delta }), null, "every changed path is inside the prior finding set: one Critic");
    assert.ok(buildCriticSplit({ root: fx.root, result: fx.result }) !== null, "a full round is never narrowed by a prior finding set");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C66 CD1 (4) the one-entry delta keeps the one-Critic file bound: more changed paths than a Critic reads are still cut, even inside the prior finding set", () => {
  const fx = rangeFixture(many(SPLIT_MAX_CHANGED_FILES + 2, 300));
  try {
    const delta = { ...fx.result, coordinatorOnly: { courseAdmission: { round: 2, mode: "delta" } } };
    cd1PriorResult(fx.root, fx.result.base.commit, Object.keys(fx.files).map((path) => `${path}:3`));
    const split = buildCriticSplit({ root: fx.root, result: delta });
    assert.ok(split !== null && split.entries.length >= 2);
    assert.ok(split.entries.every((entry) => entry.paths.length <= SPLIT_MAX_CHANGED_FILES));
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C66 TF1 (AC-175, existing accepted criterion; PO decision 2026-11-25: a split round with partly usable returns counts as round 1, its unreviewed entries enter the delta scope).
// Criterion-bound cases written before the code. Coverage never shrinks: every entry is reviewed by a usable child or listed as unreviewed; ADR-0110 stays the only way to skip an entry.
const tf1Split = () => ({ ...cd1Split(), changedFileCount: 3, entries: [cd1Entry("a", ["src/a.mjs"]), cd1Entry("b", ["src/b.mjs", "src/b2.mjs"]), cd1Entry("c", ["src/c.mjs"])] });
const PARTIAL = { partial: true };
const tf1Major = { gap: "g", risk: "r", severity: "major", evidence: "src/a.mjs:1", spec_ref: "AC-1" };

test("C66 TF1 (1) a partial merge takes the usable children, lists every entry without a usable return as unreviewed with its paths, and is never a pass", () => {
  const split = tf1Split();
  const merged = splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a") }], null, PARTIAL);
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.deepEqual(merged.unreviewed, [{ entryId: "b", paths: ["src/b.mjs", "src/b2.mjs"] }, { entryId: "c", paths: ["src/c.mjs"] }]);
  assert.equal(merged.verdict.pass, false, "an unreviewed entry is never treated as passed");
  assert.notEqual(merged.verdict.trajectory_verdict, "consistent");
  assert.match(merged.verdict.trajectory_evidence, /unreviewed[\s\S]*b[\s\S]*c/u, "the merged evidence names the unreviewed entries");
  // Without the partial option the merge refuses a missing child exactly as before.
  assert.equal(splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a") }]).code, "CSM-CHILD-MISSING");
  // A partial merge with nothing unreviewed is the plain merge, byte for byte (no unreviewed key, pass kept).
  const all = [["a"], ["b"], ["c"]].map(([id]) => ({ entryId: id, verdict: cd1Verdict(id) }));
  const plain = splitLib.mergeSplitVerdicts(split, all);
  assert.deepEqual(splitLib.mergeSplitVerdicts(split, all, null, PARTIAL), plain);
  assert.equal(plain.verdict.pass, true);
});

test("C66 TF1 (1) a FAIL child stays FAIL in a partial merge; an unusable child counts as unreviewed; no usable child, an unattributed child or a duplicate still refuses", () => {
  const split = tf1Split();
  const fail = cd1Verdict("a", { pass: false, findings: [tf1Major] });
  const failed = splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: fail }, { entryId: "b", verdict: cd1Verdict("b") }], null, PARTIAL);
  assert.equal(failed.ok, true);
  assert.equal(failed.verdict.pass, false);
  assert.deepEqual(failed.verdict.findings, [tf1Major], "the FAIL child's finding is kept");
  assert.deepEqual(failed.unreviewed.map((item) => item.entryId), ["c"]);
  // The pass-true-against-a-major return of b is unusable (CSM-CHILD-INVALID): in a partial merge b is unreviewed, its findings are dropped with it.
  const contradiction = cd1Verdict("b", { findings: [{ ...tf1Major, evidence: "src/b.mjs:2" }] });
  assert.equal(splitLib.splitChildUnusable(split, "b", contradiction), "CSM-CHILD-INVALID");
  const dropped = splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a") }, { entryId: "b", verdict: contradiction }, { entryId: "c", verdict: cd1Verdict("c") }], null, PARTIAL);
  assert.equal(dropped.ok, true, JSON.stringify(dropped));
  assert.deepEqual(dropped.unreviewed.map((item) => item.entryId), ["b"]);
  assert.deepEqual(dropped.verdict.findings, []);
  assert.equal(dropped.verdict.pass, false);
  assert.equal(splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a") }, { entryId: "b", verdict: contradiction }, { entryId: "c", verdict: cd1Verdict("c") }]).code, "CSM-CHILD-INVALID", "the plain merge still refuses it");
  // At least one usable child is needed: nothing reviewed is not a partial round.
  assert.equal(splitLib.mergeSplitVerdicts(split, [], null, PARTIAL).code, "CSM-CHILD-MISSING");
  assert.equal(splitLib.mergeSplitVerdicts(split, [{ entryId: "b", verdict: contradiction }], null, PARTIAL).code, "CSM-CHILD-MISSING");
  // The other refusals stay: a duplicate child, an unknown entry, a usable child that does not start with its own scope marker.
  assert.equal(splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a") }, { entryId: "a", verdict: cd1Verdict("a") }], null, PARTIAL).code, "CSM-CHILD-DUPLICATE");
  assert.equal(splitLib.mergeSplitVerdicts(split, [{ entryId: "zz", verdict: cd1Verdict("a") }], null, PARTIAL).code, "CSM-CHILD-UNKNOWN");
  assert.equal(splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a", { trajectory_evidence: "no marker" }) }], null, PARTIAL).code, "CSM-CHILD-UNATTRIBUTED");
});

test("C66 TF1 (1) an entry a PO exception names is not unreviewed; the entries beyond it without a usable return still are", () => {
  const split = tf1Split();
  const merged = splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a") }], { entries: ["b"] }, PARTIAL);
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.deepEqual(merged.unreviewed.map((item) => item.entryId), ["c"]);
  assert.deepEqual(merged.excepted, ["b"]);
  assert.equal(splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a") }, { entryId: "c", verdict: cd1Verdict("c") }], { entries: ["b"] }, PARTIAL).unreviewed, undefined);
});

// The same packet id is rewritten, so a later call replaces the earlier prior round.
function tf1PriorResult(root, base, round1Base, unreviewed, evidences = []) {
  const common = git(root, ["rev-parse", "--git-common-dir"]);
  const dir = join(root, common, "agent-pipeline", "critic-packets", "e".repeat(32));
  mkdirSync(dir, { recursive: true });
  const findings = evidences.map((evidence) => ({ severity: "major", gap: "g", risk: "r", evidence, spec_ref: "AC-1" }));
  writeFileSync(join(dir, "result.json"), JSON.stringify({ candidate: { commit: base }, reviewRange: { base: round1Base, commit: base }, verdict: { findings }, ...(unreviewed === undefined ? {} : { unreviewedEntries: unreviewed }) }));
  return join(root, common, "agent-pipeline", "critic-packets");
}

test("C66 TF1 (3) the unreviewed entries of the consumed round are exempt from the single-Critic collapse of a delta round", () => {
  const fx = rangeFixture(many(15, 300));
  try {
    const delta = { ...fx.result, coordinatorOnly: { courseAdmission: { round: 2, mode: "delta" } } };
    const paths = Object.keys(fx.files);
    const cited = paths.map((path) => `${path}:3`);
    tf1PriorResult(fx.root, fx.result.base.commit, "f".repeat(40), undefined, cited);
    assert.equal(buildCriticSplit({ root: fx.root, result: delta }), null, "SETUP: the CD1 collapse applies to a prior round without unreviewed entries");
    tf1PriorResult(fx.root, fx.result.base.commit, "f".repeat(40), [{ entryId: "b", paths: [paths[0]] }], cited);
    assert.ok(buildCriticSplit({ root: fx.root, result: delta }) !== null, "the same prior round with unreviewed entries is not collapsed into one Critic");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C66 TF1 (3) deriveCriticDeltaTargets adds the unreviewed paths and reviews them against the FULL round-1 range, not only the correction diff", async () => {
  const { deriveCriticDeltaTargets } = await import("./critic-delta-targets.mjs");
  const root = mkdtempSync(join(tmpdir(), "critic-delta-tf1-"));
  try {
    git(root, ["init", "-q"]);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "README.md"), "x\n");
    const round1Base = commit(root, "round1-base");
    writeFileSync(join(root, "src", "x.mjs"), lines(20));
    writeFileSync(join(root, "src", "y.mjs"), lines(30));
    const round1 = commit(root, "round1-candidate");
    writeFileSync(join(root, "src", "x.mjs"), `${lines(20)}export const fixed = 1;\n`);
    const corrected = commit(root, "correction");
    const controlRoot = tf1PriorResult(root, round1, round1Base, [{ entryId: "b", paths: ["src/y.mjs"] }]);
    const manifest = deriveCriticDeltaTargets({ root, base: round1, candidate: corrected, round: 2, controlRoot });
    assert.deepEqual(manifest.unreviewedPaths, ["src/y.mjs"]);
    assert.deepEqual(manifest.changedPaths, ["src/x.mjs", "src/y.mjs"], "the unreviewed path joins the delta scope although the correction did not touch it");
    assert.ok(manifest.diffHunks.some((hunk) => hunk.path === "src/y.mjs" && hunk.newStart === 1 && hunk.newLines === 30), "its hunks are those of the full round-1 range");
    assert.ok(manifest.diffHunks.some((hunk) => hunk.path === "src/x.mjs" && hunk.newStart === 21), "the correction diff keeps its own hunks");
    assert.equal(JSON.stringify(manifest).includes("round1-candidate"), false, "still prose-free");
    // A parent without unreviewed entries yields the manifest of today: no new key.
    const plain = tf1PriorResult(root, round1, round1Base, undefined);
    const unchanged = deriveCriticDeltaTargets({ root, base: round1, candidate: corrected, round: 2, controlRoot: plain });
    assert.equal(Object.hasOwn(unchanged, "unreviewedPaths"), false);
    assert.deepEqual(unchanged.changedPaths, ["src/x.mjs"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C68 D4 item 5 (F6, AC-142): the delivery records of the run, the root `evidence/dispatch-record-*.json` files, are left out of the split parts like the other delivery records
// (review protocol 2.2); a script in that folder, any other file of the root evidence folder and every source path stay review source.
test("C68 F6: root evidence/dispatch-record-*.json files are left out of the split parts; other root evidence files and sources stay reviewable", () => {
  const records = ["evidence/dispatch-record-FIX1.json", "evidence/dispatch-record-FIX2.json"];
  const kept = ["evidence/notes.json", "evidence/dispatch-record-helper.mjs"];
  // The split does not lean on the bindings derivation to drop them (a derivation failure leaves no exclusions): the delivery-record test itself names them.
  assert.equal(typeof splitLib.isDeliveryRecord, "function");
  for (const path of records) assert.equal(splitLib.isDeliveryRecord(path), true, path);
  for (const path of [...kept, "evidence/sub/dispatch-record-X.json", "src/evidence/dispatch-record-X.json", "evidence/dispatch-record-.json"]) assert.equal(splitLib.isDeliveryRecord(path), false, path);
  const fx = rangeFixture({ ...many(40, 5), ...Object.fromEntries([...records, ...kept].map((path) => [path, 2])) });
  try {
    const split = buildCriticSplit({ root: fx.root, result: fx.result });
    assert.ok(split !== null && split.entries.length >= 2);
    const covered = split.entries.flatMap((entry) => entry.paths);
    for (const path of records) assert.equal(covered.includes(path), false, `${path} is a delivery record and stays out of the parts`);
    for (const path of kept) assert.equal(covered.includes(path), true, `${path} stays review source`);
    assert.equal(covered.filter((path) => path.startsWith("src/a/")).length, 40, "every source path is still covered");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C73 G8 (C41, AC-264): a split review gets one cross-cutting pass over the seams between its parts, an entry of its own whose findings merge like the part findings.
function seamFixture() {
  const root = mkdtempSync(join(tmpdir(), "critic-split-seams-"));
  git(root, ["init", "-q"]);
  writeFileSync(join(root, "README.md"), "x\n");
  const base = commit(root, "base");
  for (const dir of ["a", "b", "c"]) mkdirSync(join(root, "src", dir), { recursive: true });
  for (let index = 0; index < 12; index += 1) {
    const n = String(index).padStart(2, "0");
    writeFileSync(join(root, "src", "a", `f${n}.mjs`), lines(30));
    writeFileSync(join(root, "src", "b", `g${n}.mjs`), `import { l0 } from "../a/f00.mjs";\nexport const g = l0;\n${lines(30)}`);
    writeFileSync(join(root, "src", "c", `h${n}.mjs`), `import { g } from "../b/g00";\nimport("../a/f01.mjs");\nexport const h = g;\n${lines(30)}`);
  }
  const candidate = commit(root, "candidate");
  return { root, result: { status: "packet-ready", base: { commit: base }, candidate: { commit: candidate }, spec: { path: "specs/feat/spec.md" }, dispatch: { reviewerInput: {} } } };
}

test("C73-G8 (C41) the split of a range whose parts import each other ends in one cross-cutting entry over the files other parts import; a range without such imports gets none", () => {
  const fx = seamFixture();
  try {
    const split = buildCriticSplit({ root: fx.root, result: fx.result });
    assert.ok(split !== null && split.entries.length >= 3, "SETUP: 36 files are split into parts");
    const seams = split.entries.find((entry) => entry.id === splitLib.SPLIT_SEAMS_ENTRY_ID);
    assert.ok(seams !== undefined, "the cross-cutting entry exists");
    assert.equal(split.entries.at(-1), seams, "it follows the parts");
    assert.deepEqual([seams.moduleId, seams.scopeMarker], [null, "scope:seams"]);
    assert.deepEqual(seams.paths, ["src/a/f00.mjs", "src/a/f01.mjs", "src/b/g00.mjs"], "the files other parts import, with and without extension, static and dynamic");
    assert.match(seams.batchScopeLine, /cross-cutting pass[\s\S]*contracts[\s\S]*shared state[\s\S]*ordering/u);
    assert.deepEqual(seams.reviewerInput.changedPaths, seams.paths);
    const parts = split.entries.filter((entry) => entry !== seams);
    assert.ok(seams.paths.every((path) => parts.some((part) => part.paths.includes(path))), "every seam file is also in its part");
    assert.equal(criticSplitProblem(split), null);
    assert.equal(splitLib.admittedSplitCoverageProblem({ root: fx.root, result: fx.result, split }), null, "the parts alone cover the range exactly once");
    assert.deepEqual(buildCriticSplit({ root: fx.root, result: fx.result }), split, "admit rebuilds the identical object");
    assert.deepEqual(parts.flatMap((entry) => entry.paths).filter((path) => path.startsWith("src/")).length, 36);
    const delta = buildCriticSplit({ root: fx.root, result: { ...fx.result, coordinatorOnly: { courseAdmission: { round: 2, mode: "delta" } } } });
    assert.ok(delta !== null && delta.entries.length >= 3, "SETUP: the same range as a delta round is split too");
    assert.equal(delta.entries.some((entry) => entry.id === splitLib.SPLIT_SEAMS_ENTRY_ID), false, "a delta round reviews the correction diff only and gets no cross-cutting pass");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
  const plain = rangeFixture(many(40, 5));
  try { assert.equal(buildCriticSplit({ root: plain.root, result: plain.result }).entries.some((entry) => entry.id === splitLib.SPLIT_SEAMS_ENTRY_ID), false, "no import between the parts, no seam pass"); } finally { rmSync(plain.root, { recursive: true, force: true }); }
});

test("C73-G8 (C41) the cross-cutting entry may repeat paths of the parts and nothing else; its findings merge like the part findings and may cite any path of the range", () => {
  const split = { ...cd1Split(), entries: [cd1Entry("a", ["src/a.mjs"]), cd1Entry("b", ["src/b.mjs"]), cd1Entry("seams", ["src/a.mjs"])] };
  assert.equal(criticSplitProblem(split), null, "a seam path repeats a part path");
  const entryOf = (index, paths) => ({ ...split, entries: split.entries.map((entry, at) => (at === index ? { ...entry, paths } : entry)) });
  assert.match(criticSplitProblem(entryOf(2, ["src/other.mjs"])), /not well formed|seam/u, "a seam path no part holds is refused");
  assert.match(criticSplitProblem(entryOf(1, ["src/a.mjs"])), /in two split entries/u, "two parts still never share a path");
  assert.match(criticSplitProblem({ ...split, entries: split.entries.map((entry) => (entry.id === "seams" ? { ...entry, moduleId: "seams" } : entry)) }), /in two split entries/u, "a module named like the seam entry is no seam pass: it may not repeat a path");
  const seamFinding = { gap: "g", risk: "r", severity: "major", evidence: "src/b.mjs:3 consumes the state src/a.mjs:9 writes", spec_ref: "AC-1" };
  const onlyOther = { gap: "g", risk: "r", severity: "major", evidence: "src/b.mjs:3", spec_ref: "AC-2" };
  const children = (seamVerdict, aVerdict = cd1Verdict("a")) => [{ entryId: "a", verdict: aVerdict }, { entryId: "b", verdict: cd1Verdict("b") }, { entryId: "seams", verdict: seamVerdict }];
  const merged = splitLib.mergeSplitVerdicts(split, children(cd1Verdict("seams", { pass: false, findings: [onlyOther, seamFinding] })));
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.deepEqual([merged.verdict.pass, merged.verdict.findings.length], [false, 2], "the seam findings are in the merged verdict and fail the round");
  assert.equal(splitLib.mergeSplitVerdicts(split, children(cd1Verdict("seams"), cd1Verdict("a", { pass: false, findings: [onlyOther] }))).code, "CSM-CHILD-OUT-OF-SCOPE", "a part still reviews only its own paths");
  assert.equal(splitLib.mergeSplitVerdicts(split, children(cd1Verdict("seams"))).verdict.pass, true, "a clean pass of every entry stays a pass");
  assert.equal(splitLib.mergeSplitVerdicts(split, children(cd1Verdict("seams")).slice(0, 2)).code, "CSM-CHILD-MISSING", "the seam pass is an entry like the others: without its return the round is not complete");
});

test("C77-GF16-29: criticToolBudget scales from base 40 up to 80 for large diffLines and seams diffs, and critic-briefing-build wires both", async () => {
  const { criticToolBudget } = splitLib;
  assert.ok(criticToolBudget(1) >= 40, `expected base floor >= 40 for 1 file, got ${criticToolBudget(1)}`);
  assert.ok(criticToolBudget(3) >= 40, `expected base floor >= 40 for 3 files, got ${criticToolBudget(3)}`);
  const smallDiff = criticToolBudget(3, { diffLines: 50 });
  const mediumDiff = criticToolBudget(3, { diffLines: 800 });
  const largeDiff = criticToolBudget(3, { diffLines: 3500 });
  assert.ok(smallDiff >= 40 && smallDiff < mediumDiff && mediumDiff <= largeDiff && largeDiff >= 75 && largeDiff <= 85,
    `expected stepped diffLines scaling: small=${smallDiff}, medium=${mediumDiff}, large=${largeDiff}`);
  const seamsSmall = criticToolBudget(3, { isSeams: true });
  assert.ok(seamsSmall >= 60 && seamsSmall <= 85, `seams Critic with 3 files gets >= 60 budget, got ${seamsSmall}`);

  // Wiring check in critic-briefing-build.mjs: seams entry and large diff get scaled budget in rendered Claude/Codex & Antigravity briefings
  const { renderCriticBriefings } = await import("./critic-briefing-build.mjs");
  const templateText = (await import("node:fs")).readFileSync(new URL("../templates/prompts/critic-review.md", import.meta.url), "utf8");
  const fx = rangeFixture({ "src/a/big.mjs": 2200, "src/a/small.mjs": 10 });
  try {
    const preflight = {
      status: "packet-ready",
      admitRequest: { trigger: "T1" },
      dispatch: { reviewerInput: { baseCommit: fx.result.base.commit, candidateCommit: fx.result.candidate.commit, rulesetSha: "c".repeat(64), specPath: "README.md" } },
      split: {
        entries: [
          {
            id: "seams",
            moduleId: null,
            paths: ["src/a/big.mjs", "src/a/small.mjs"],
            scopeMarker: "scope:seams",
            reviewerInput: { baseCommit: fx.result.base.commit, candidateCommit: fx.result.candidate.commit, rulesetSha: "c".repeat(64), specPath: "README.md", changedPaths: ["src/a/big.mjs", "src/a/small.mjs"] },
            batchScopeLine: "Batch scope (MP-07): seams pass.",
          },
        ],
      },
    };
    const claudeBrief = renderCriticBriefings({
      preflight,
      templateText,
      commits: [fx.result.base.commit, fx.result.candidate.commit],
      runner: "claude",
      root: fx.root,
      projectName: "p",
    }).briefings[0].text;
    const match = /Tool budget \(hard cap, first-class field\):\*\* ≤(\d+) tool uses/u.exec(claudeBrief);
    assert.ok(match, "rendered Critic briefing includes Tool budget line");
    const cap = Number(match[1]);
    assert.ok(cap >= 70 && cap <= 85, `expected seams + 2210-line diff Critic budget >= 70, got ${cap}`);
  } finally {
    rmSync(fx.root, { recursive: true, force: true });
  }
});

test("AGY17-1b and AGY17-9: split entries enforce scope-boundary and single global-checks owner, and critic.md defines Read & output economy + addendum path", async () => {
  // With seams entry: non-seams entries get scope boundary + do-not-repeat; seams gets Global checks owner
  const fxSeams = seamFixture();
  try {
    const split = buildCriticSplit({ root: fxSeams.root, result: fxSeams.result });
    assert.ok(split !== null);
    const seams = split.entries.find((e) => e.id === splitLib.SPLIT_SEAMS_ENTRY_ID);
    assert.ok(seams !== undefined);
    for (const entry of split.entries.filter((e) => e.id !== splitLib.SPLIT_SEAMS_ENTRY_ID)) {
      assert.match(entry.batchScopeLine, /Scope boundary: report findings ONLY for files in this entry \(citing only another entry's path fails CSM-CHILD-OUT-OF-SCOPE\)/u);
      assert.match(entry.batchScopeLine, /do not repeat them here/u);
      assert.doesNotMatch(entry.batchScopeLine, /Global checks owner:/u);
    }
    assert.match(seams.batchScopeLine, /Global checks owner: perform authorship, verify-evidence trajectory, and dependency-registry checks once here for the round\./u);
  } finally { rmSync(fxSeams.root, { recursive: true, force: true }); }

  // Without seams entry: part 1 gets Global checks owner (and scope boundary); part 2+ gets scope boundary + do-not-repeat
  const fxPlain = rangeFixture(many(SPLIT_MAX_CHANGED_FILES + 5, 5));
  try {
    const split = buildCriticSplit({ root: fxPlain.root, result: fxPlain.result });
    assert.ok(split !== null && split.entries.length >= 2);
    assert.equal(split.entries.some((e) => e.id === splitLib.SPLIT_SEAMS_ENTRY_ID), false);
    assert.match(split.entries[0].batchScopeLine, /Scope boundary: report findings ONLY for files in this entry/u);
    assert.match(split.entries[0].batchScopeLine, /Global checks owner: perform authorship, verify-evidence trajectory, and dependency-registry checks once here for the round\./u);
    for (const entry of split.entries.slice(1)) {
      assert.match(entry.batchScopeLine, /Scope boundary: report findings ONLY for files in this entry/u);
      assert.match(entry.batchScopeLine, /do not repeat them here/u);
      assert.doesNotMatch(entry.batchScopeLine, /Global checks owner:/u);
    }
  } finally { rmSync(fxPlain.root, { recursive: true, force: true }); }

  // critic.md Read & output economy + AGY17-9 addendum path note
  const { readFileSync } = await import("node:fs");
  const criticMd = readFileSync(new URL("../agents/critic.md", import.meta.url), "utf8");
  assert.match(criticMd, /Read & output economy/u);
  assert.match(criticMd, /git diff <base>\.\.<candidate> -- <paths>/u);
  assert.match(criticMd, /at most 8/u);
  assert.match(criticMd, /evidence\/dispatch-critic-addendum-<taskId>\.json/u);
});

test("C78-W4-2 (PO Decision 2A): pure Markdown docs/maps/contracts weigh 0.5x in split-Critic packing while JS/TS/JSON/HTML/CSS keep 1.0x and bounds stay unchanged", () => {
  assert.equal(splitLib.CRITIC_DOC_LINE_WEIGHT, 0.5);
  assert.equal(typeof splitLib.isCriticDocPath, "function");
  assert.equal(splitLib.SPLIT_MAX_CHANGED_FILES, 18);
  assert.equal(splitLib.SPLIT_MAX_PART_LINES, 3000);

  for (const docPath of ["README.md", "specs/feat/spec.md", "specs/feat/prd.md", "docs/guide.md", "docs/contracts/api.yaml", "architecture/map/index.md", "architecture/map/overview.txt"]) {
    assert.equal(splitLib.isCriticDocPath(docPath), true, `expected doc path ${docPath} to match`);
  }
  for (const codePath of ["src/a.mjs", "src/a.js", "src/a.ts", "src/a.json", "src/a.html", "src/a.css", "docs/helper.mjs", "docs/app.js", "docs/types.ts", "docs/config.json", "docs/page.html", "docs/style.css", "architecture/map/manifest.json", "architecture/map/gen.mjs", "", null]) {
    assert.equal(splitLib.isCriticDocPath(codePath), false, `expected non-doc path ${String(codePath)} NOT to match`);
  }

  // 14 pure Markdown files x 320 lines = 4,480 raw lines, 2,240 weighted lines -> stays 1 Critic (null)
  const docFx = rangeFixture(Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`docs/d${String(i).padStart(2, "0")}.md`, 320])));
  try {
    assert.equal(buildCriticSplit({ root: docFx.root, result: docFx.result }), null, "14 heavy doc files (2240 weighted <= 3000) fit 1 Critic");
  } finally { rmSync(docFx.root, { recursive: true, force: true }); }

  // 14 pure JS files x 320 lines = 4,480 weighted lines (> 3000, >= 12 files) -> splits!
  const codeFx = rangeFixture(many(14, 320, "src/a"));
  try {
    const split = buildCriticSplit({ root: codeFx.root, result: codeFx.result });
    assert.ok(split !== null && split.entries.length >= 2, "14 heavy JS files keep 1.0x weight and split");
  } finally { rmSync(codeFx.root, { recursive: true, force: true }); }

  // Boundary with Math.ceil: 15 x 400 lines (3000 weighted) fits 1 Critic, 15 x 401 lines (3015 weighted) splits
  const fitFx = rangeFixture(Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`docs/b${String(i).padStart(2, "0")}.md`, 400])));
  const overFx = rangeFixture(Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`docs/b${String(i).padStart(2, "0")}.md`, 401])));
  try {
    assert.equal(buildCriticSplit({ root: fitFx.root, result: fitFx.result }), null, "15 x 400 * 0.5 = 3000 fits 1 Critic");
    assert.ok(buildCriticSplit({ root: overFx.root, result: overFx.result }) !== null, "15 x ceil(401 * 0.5) = 3015 splits");
  } finally {
    rmSync(fitFx.root, { recursive: true, force: true });
    rmSync(overFx.root, { recursive: true, force: true });
  }

  // Multi-module packing: 3 doc modules of 8 files x 360 lines (2880 raw / 1440 weighted each, 24 files total)
  // pack two modules together (16 files, 2880 weighted <= 3000) into 2 part entries instead of 3.
  const packRoot = mkdtempSync(join(tmpdir(), "critic-split-doc-pack-"));
  try {
    git(packRoot, ["init", "-q"]);
    mkdirSync(join(packRoot, "specs", "feat"), { recursive: true });
    const design = {
      schema: "pipeline.architecture-design.v1",
      modules: [
        { id: "doc-a", ownedPaths: ["docs/a/**"] },
        { id: "doc-b", ownedPaths: ["docs/b/**"] },
        { id: "map-c", ownedPaths: ["architecture/map/**"] },
      ],
    };
    writeFileSync(join(packRoot, "specs", "feat", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(design, null, 2)}\n\`\`\`\n`);
    writeFileSync(join(packRoot, "specs", "feat", "spec.md"), "# Spec\n");
    const base = commit(packRoot, "base");
    for (const dir of ["docs/a", "docs/b", "architecture/map"]) {
      mkdirSync(join(packRoot, dir), { recursive: true });
      for (let i = 0; i < 8; i += 1) writeFileSync(join(packRoot, dir, `p${i}.md`), lines(360));
    }
    const candidate = commit(packRoot, "candidate");
    const split = buildCriticSplit({ root: packRoot, result: { status: "packet-ready", base: { commit: base }, candidate: { commit: candidate }, spec: { path: "specs/feat/spec.md" }, dispatch: { reviewerInput: {} } } });
    assert.ok(split !== null, "24 files (> 18) split");
    const nonSeams = split.entries.filter((e) => e.id !== splitLib.SPLIT_SEAMS_ENTRY_ID);
    assert.equal(nonSeams.length, 2, `0.5x weighting packs 3 x 1440-weighted modules into 2 entries, got ${nonSeams.map((e) => e.id).join(", ")}`);
  } finally { rmSync(packRoot, { recursive: true, force: true }); }
});

// MAC18-8 (PO Option 1A): cross-scope finding deduplication in mergeSplitVerdicts when every cited path is already reported by its reviewed owning entry.
test("MAC18-8: mergeSplitVerdicts deduplicates a cross-scope finding when every cited path is already reported by its reviewed owning entry, and keeps CSM-CHILD-OUT-OF-SCOPE when uncovered", () => {
  const split = {
    ...cd1Split(),
    changedFileCount: 3,
    entries: [cd1Entry("a", ["src/a.mjs"]), cd1Entry("b", ["src/b.mjs"]), cd1Entry("c", ["src/c.mjs"])],
  };
  const findingOnB = { gap: "missing guard on b", risk: "bypass", severity: "major", evidence: "src/b.mjs:12", spec_ref: "AC-1" };
  const ownerFindingOnB = { gap: "b lacks guard", risk: "bypass", severity: "major", evidence: "src/b.mjs:12", spec_ref: "AC-1" };
  const ownerFindingOnC = { gap: "c issue", risk: "leak", severity: "minor", evidence: "src/c.mjs:4", spec_ref: "AC-2" };

  // Standalone splitChildUnusable() stays strictly unchanged (still CSM-CHILD-OUT-OF-SCOPE).
  const crossVerdictA = cd1Verdict("a", { pass: false, findings: [findingOnB] });
  assert.equal(splitLib.splitChildUnusable(split, "a", crossVerdictA), "CSM-CHILD-OUT-OF-SCOPE");

  // Covered-owner deduplication: b's own verdict already cites src/b.mjs (even with identical spec_ref/evidence).
  const merged = splitLib.mergeSplitVerdicts(split, [
    { entryId: "a", verdict: crossVerdictA },
    { entryId: "b", verdict: cd1Verdict("b", { pass: false, findings: [ownerFindingOnB] }) },
    { entryId: "c", verdict: cd1Verdict("c") },
  ]);
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.equal(merged.verdict.pass, false);
  assert.deepEqual(merged.verdict.findings, [ownerFindingOnB], "cross-scope finding is omitted from merged findings");
  assert.ok(Array.isArray(merged.crossScopeDeduplicated) && merged.crossScopeDeduplicated.length === 1, JSON.stringify(merged));
  assert.equal(merged.crossScopeDeduplicated[0].entryId, "a");
  assert.deepEqual(merged.crossScopeDeduplicated[0].ownerEntryIds, ["b"]);
  assert.deepEqual(merged.crossScopeDeduplicated[0].paths, ["src/b.mjs"]);
  assert.match(merged.verdict.trajectory_evidence, /cross-scope deduplicated/iu);

  // Clean merge without cross-scope deduplication omits crossScopeDeduplicated.
  const clean = splitLib.mergeSplitVerdicts(split, [
    { entryId: "a", verdict: cd1Verdict("a") },
    { entryId: "b", verdict: cd1Verdict("b") },
    { entryId: "c", verdict: cd1Verdict("c") },
  ]);
  assert.equal(clean.ok, true);
  assert.equal(Object.hasOwn(clean, "crossScopeDeduplicated"), false);

  // Uncovered-owner refusal: when owning entry b did NOT report src/b.mjs, CSM-CHILD-OUT-OF-SCOPE stands.
  const uncovered = splitLib.mergeSplitVerdicts(split, [
    { entryId: "a", verdict: crossVerdictA },
    { entryId: "b", verdict: cd1Verdict("b") },
    { entryId: "c", verdict: cd1Verdict("c") },
  ]);
  assert.equal(uncovered.ok, false);
  assert.equal(uncovered.code, "CSM-CHILD-OUT-OF-SCOPE");

  // Multi-path citation: requires EVERY cited path to be covered by its reviewed owning entry.
  const multiPathA = cd1Verdict("a", { pass: false, findings: [{ gap: "both", risk: "r", severity: "major", evidence: "src/b.mjs:12 and src/c.mjs:4", spec_ref: "AC-1" }] });
  const halfCovered = splitLib.mergeSplitVerdicts(split, [
    { entryId: "a", verdict: multiPathA },
    { entryId: "b", verdict: cd1Verdict("b", { pass: false, findings: [ownerFindingOnB] }) },
    { entryId: "c", verdict: cd1Verdict("c") },
  ]);
  assert.equal(halfCovered.ok, false);
  assert.equal(halfCovered.code, "CSM-CHILD-OUT-OF-SCOPE");

  const bothCovered = splitLib.mergeSplitVerdicts(split, [
    { entryId: "a", verdict: multiPathA },
    { entryId: "b", verdict: cd1Verdict("b", { pass: false, findings: [ownerFindingOnB] }) },
    { entryId: "c", verdict: cd1Verdict("c", { findings: [ownerFindingOnC] }) },
  ]);
  assert.equal(bothCovered.ok, true, JSON.stringify(bothCovered));
  assert.equal(bothCovered.verdict.findings.length, 2);
  assert.equal(bothCovered.crossScopeDeduplicated.length, 1);
  assert.deepEqual(bothCovered.crossScopeDeduplicated[0].ownerEntryIds, ["b", "c"]);
});

test("C84-W2-P1-2: withheld zero-finding split Critic children are CSM-CHILD-INVALID (unreviewed under --partial), while real failing reviews remain usable", () => {
  const split = { ...cd1Split(), changedFileCount: 4, entries: [cd1Entry("a", ["src/a.mjs"]), cd1Entry("b", ["src/b.mjs"]), cd1Entry("c", ["src/c.mjs"]), cd1Entry("d", ["src/d.mjs"])] };
  const withheld = (id) => cd1Verdict(id, { pass: false, findings: [], trajectory_verdict: "not verifiable", trajectory_evidence: `scope:${id} pass/fail withheld — partial review. Bootstrap preflight exited 2; nothing was reviewed` });
  const realFinding = { gap: "g", risk: "r", severity: "major", evidence: "src/a.mjs:1", spec_ref: "AC-1" };
  const reviewedA = cd1Verdict("a", { pass: false, findings: [realFinding] });
  const children = [{ entryId: "a", verdict: reviewedA }, { entryId: "b", verdict: withheld("b") }, { entryId: "c", verdict: withheld("c") }, { entryId: "d", verdict: withheld("d") }];
  assert.equal(splitLib.splitChildUnusable(split, "b", withheld("b")), "CSM-CHILD-INVALID");
  const refused = splitLib.mergeSplitVerdicts(split, children);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "CSM-CHILD-INVALID");
  const partialMerged = splitLib.mergeSplitVerdicts(split, children, null, { partial: true });
  assert.equal(partialMerged.ok, true, JSON.stringify(partialMerged));
  assert.deepEqual(partialMerged.unreviewed, [{ entryId: "b", paths: ["src/b.mjs"] }, { entryId: "c", paths: ["src/c.mjs"] }, { entryId: "d", paths: ["src/d.mjs"] }]);
  assert.deepEqual(partialMerged.verdict.findings, [realFinding]);
  assert.equal(partialMerged.verdict.pass, false);
  const failingWithFinding = cd1Verdict("a", { pass: false, findings: [realFinding], trajectory_verdict: "not verifiable", trajectory_evidence: "scope:a pass/fail withheld — partial review. Bootstrap preflight exited 2; nothing was reviewed" });
  assert.equal(splitLib.splitChildUnusable(split, "a", failingWithFinding), null);
  assert.equal(splitLib.splitChildUnusable(split, "a", cd1Verdict("a", { pass: false, findings: [], trajectory_verdict: "consistent", trajectory_evidence: "scope:a pass/fail withheld" })), null);
});

test("C91-5c doc/contract/config-heavy feature diffs pack compactly without violating existing split bounds", () => {
  assert.equal(splitLib.CRITIC_DOC_FILE_WEIGHT, 0.5);
  const docNames = ["specs/feat/spec.md", "specs/feat/prd.md", "docs/guide.md", "docs/arch.md", "docs/contracts/api.yaml",
    "docs/contracts/events.json", "architecture/map/index.md", "architecture/map/app.md", "architecture/fitness-model.json",
    "architecture/boundary-policy.json", "project/pipeline.json", "config/pipeline.yaml", "config/pipeline.user.yml",
    "schemas/app.json", "config/settings.toml", "docs/notes.md"];
  const mixedFx = rangeFixture({ ...many(6, 30, "src/app"), ...Object.fromEntries(docNames.map((p) => [p, 30])) });
  try {
    assert.equal(buildCriticSplit({ root: mixedFx.root, result: mixedFx.result }), null, "22-file doc/contract/config-heavy diff packs into 1 Critic");
  } finally { rmSync(mixedFx.root, { recursive: true, force: true }); }
  const codeFx = rangeFixture(many(22, 30, "src/app"));
  try {
    const codeSplit = buildCriticSplit({ root: codeFx.root, result: codeFx.result });
    assert.ok(codeSplit !== null && codeSplit.entries.length === 2, "22 code files keep the 18-file split bound");
    assert.deepEqual(codeSplit.entries.map((entry) => entry.paths.length), [SPLIT_MAX_CHANGED_FILES, 4]);
  } finally { rmSync(codeFx.root, { recursive: true, force: true }); }
});
test("C93-2B P1-6: CSM-CHILD-OUT-OF-SCOPE only rejects when none of evidence/location/file/description/title cite own-entry path AND evidence cites other entry", () => {
  const split = { ...cd1Split(), entries: [cd1Entry("a", ["src/a.mjs"]), cd1Entry("b", ["src/b.mjs"])] };
  assert.equal(typeof splitLib.childScopeProblem, "function");
  for (const field of ["location", "file", "description", "title", "gap"]) {
    const f = { gap: "g", risk: "r", severity: "major", evidence: "src/b.mjs:12", spec_ref: "AC-1", [field]: "context src/a.mjs:5" };
    assert.equal(splitLib.childScopeProblem(split, split.entries[0], cd1Verdict("a", { pass: false, findings: [f] })), null, `${field} cites own path`);
  }
  const merged = splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a", { pass: false, findings: [{ gap: "src/a.mjs caller", risk: "r", severity: "major", evidence: "src/b.mjs:12", spec_ref: "AC-1" }] }) }, { entryId: "b", verdict: cd1Verdict("b") }]);
  assert.equal(merged.ok, true, JSON.stringify(merged));
  const outOnly = { gap: "g", risk: "r", severity: "major", evidence: "src/b.mjs:12", location: "src/b.mjs:12", spec_ref: "AC-1" };
  assert.equal(splitLib.childScopeProblem(split, split.entries[0], cd1Verdict("a", { pass: false, findings: [outOnly] }))?.code, "CSM-CHILD-OUT-OF-SCOPE");
  assert.equal(splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a", { pass: false, findings: [{ gap: "g", risk: "r", severity: "major", evidence: "src/b.mjs:12", spec_ref: "AC-1" }] }) }, { entryId: "b", verdict: cd1Verdict("b") }]).code, "CSM-CHILD-OUT-OF-SCOPE");
});

test("C102-W4 (1a): Full Round 1 uses diffChangedLines and falls back to pathLines only when git diff --numstat fails", () => {
  const fx = rangeFixture(many(15, 300, "src/a"));
  try {
    const base = fx.result.candidate.commit; for (const p of Object.keys(fx.files)) writeFileSync(join(fx.root, p), `${lines(300)}export const patched = 1;\n`);
    const fullResult = { ...fx.result, base: { commit: base }, candidate: { commit: commit(fx.root, "tiny-full-round-touch") } };
    assert.equal(buildCriticSplit({ root: fx.root, result: fullResult }), null, "15 files with 15 diff lines stay 1 Critic on Full Round 1");
    const blob = git(fx.root, ["rev-parse", `${base}:src/a/f00.mjs`]); rmSync(join(fx.root, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
    assert.ok(buildCriticSplit({ root: fx.root, result: fullResult })?.entries.length >= 2, "numstat failure falls back to pathLines");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});
test("C102-W4 (1b/1c): readPlan falls back to architecture/fitness-model.json and seamPaths skips >8MiB blobs in cat-file --batch", () => {
  const root = mkdtempSync(join(tmpdir(), "critic-split-c102-plan-"));
  try {
    git(root, ["init", "-q"]); writeFileSync(join(root, "README.md"), "base\n"); const base = commit(root, "base");
    mkdirSync(join(root, "architecture"), { recursive: true }); mkdirSync(join(root, "specs", "feat"), { recursive: true }); writeFileSync(join(root, "specs", "feat", "spec.md"), "# Spec\n");
    writeFileSync(join(root, "architecture", "fitness-model.json"), JSON.stringify({ schema: "pipeline.fitness-model.v1", modules: [{ id: "alpha", ownedPaths: ["src/alpha/**"] }, { id: "beta", ownedPaths: ["src/beta/**"] }] }));
    for (const mod of ["alpha", "beta"]) { mkdirSync(join(root, "src", mod), { recursive: true }); for (let i = 0; i < 10; i += 1) writeFileSync(join(root, "src", mod, `f${i}.mjs`), `${mod === "beta" && i === 0 ? 'import { l0 } from "../alpha/f0.mjs";\n' : ""}${lines(200)}`); }
    writeFileSync(join(root, "src", "alpha", "huge.mjs"), `import "../beta/f1.mjs";\n// ${"x".repeat(8 * 1024 * 1024 + 64)}\n`);
    const result = { status: "packet-ready", base: { commit: base }, candidate: { commit: commit(root, "candidate") }, spec: { path: "specs/feat/spec.md" }, dispatch: { reviewerInput: {} } }, split = buildCriticSplit({ root, result });
    assert.deepEqual(split?.plan, { status: "approved", path: "architecture/fitness-model.json" }); assert.equal(splitLib.admittedSplitCoverageProblem({ root, result, split }), null); assert.deepEqual(split.entries.find((e) => e.id === splitLib.SPLIT_SEAMS_ENTRY_ID)?.paths, ["src/alpha/f0.mjs"]);
    writeFileSync(join(root, "architecture", "fitness-model.json"), JSON.stringify({ schema: "wrong.v1", modules: [{ id: "alpha", ownedPaths: ["src/alpha/**"] }] }));
    assert.deepEqual(buildCriticSplit({ root, result: { ...result, candidate: { commit: commit(root, "bad-schema") } } })?.plan, { status: "none", path: null });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test("C102-W4 (1d): mergeSplitVerdicts deduplicates seams findings on file:line (+-5) AND shared spec_ref token with severity upgrade", () => {
  const split = { ...cd1Split(), entries: [cd1Entry("a", ["src/a.mjs"]), cd1Entry("b", ["src/b.mjs"]), cd1Entry("seams", ["src/a.mjs"])] }, f1 = { gap: "g1", risk: "r1", severity: "minor", evidence: "src/a.mjs:10", spec_ref: "AC-1" }, f2 = { gap: "g2", risk: "r2", severity: "major", evidence: "src/a.mjs:40", spec_ref: "AC-1" }, seamsFindings = [{ gap: "seam-dup", risk: "r1", severity: "major", evidence: "src/a.mjs:15", spec_ref: "AC-1, AC-2" }, { gap: "seam-far", risk: "r3", severity: "major", evidence: "src/a.mjs:25", spec_ref: "AC-1" }, { gap: "seam-ref", risk: "r4", severity: "minor", evidence: "src/a.mjs:41", spec_ref: "AC-2" }, { gap: "seam-file", risk: "r5", severity: "minor", evidence: "src/b.mjs:1", spec_ref: "AC-1" }];
  const merged = splitLib.mergeSplitVerdicts(split, [{ entryId: "a", verdict: cd1Verdict("a", { pass: false, findings: [f1, f2] }) }, { entryId: "b", verdict: cd1Verdict("b") }, { entryId: "seams", verdict: cd1Verdict("seams", { pass: false, findings: seamsFindings }) }]);
  assert.equal(merged.ok, true, JSON.stringify(merged)); assert.equal(merged.verdict.findings.length, 5); assert.equal(f1.severity, "minor"); assert.equal(merged.verdict.findings.find((f) => f.evidence === "src/a.mjs:10")?.severity, "major"); assert.deepEqual(merged.crossScopeDeduplicated.map((d) => ({ entryId: d.entryId, ownerEntryIds: d.ownerEntryIds, paths: d.paths })), [{ entryId: "seams", ownerEntryIds: ["a"], paths: ["src/a.mjs"] }]); assert.match(merged.verdict.trajectory_evidence, /cross-scope deduplicated findings: entry seams \(src\/a\.mjs already reported by a\)/u);
});

