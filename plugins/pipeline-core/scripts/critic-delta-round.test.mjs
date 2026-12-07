// SPDX-License-Identifier: SUL-1.0
// C68 D11 (R3/A2, AC-239): the Critic delta-round driver orchestrates the diagnostic, its registration, the delta skeleton and request and the
// dispatch preflight, stops where a person must act with the missing facts named, never invents an id, never fills a judgment field, and never
// commits. The verbs run through an injected seam here (no git, no producer); the real verbs have their own suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { runCriticDeltaRound, DELTA_ROUND_SCHEMA } from "./critic-delta-round.mjs";
import * as roundModule from "./critic-delta-round.mjs";

const ARGV = ["--root", "/r", "--spec", "specs/f/spec.md", "--log", "specs/f/evidence/d.log", "--out", "specs/f/evidence/d.json", "--input", "scratch/delta-input.json", "--candidate", "abc1234", "--base", "def5678", "--", "node", "--test", "x.test.mjs"];
const SHA = "a".repeat(40);

function seam({ files = {}, dirty = {}, verbs = {} } = {}) {
  const calls = [];
  const fs = { ...files };
  const deps = {
    run(script, args) {
      calls.push({ script, args });
      const verb = args.find((arg) => /^--(add-diagnostic-evidence|write-delta-skeleton|add-delta-request)$/u.test(arg)) ?? script;
      const answer = verbs[verb] ?? { status: 0, stdout: "{}\n", stderr: "" };
      return typeof answer === "function" ? answer(args, fs) : answer;
    },
    exists: (path) => Object.hasOwn(fs, path),
    readText: (path) => fs[path],
    dirtyPaths: (root, paths) => paths.filter((path) => dirty[path] === true),
    head: () => SHA,
    resolveCommit: (root, ref) => (ref === "abc1234" ? SHA.replace(/a/gu, "c") : null),
  };
  return { deps, calls, fs };
}
const json = (value, status = 0) => ({ status, stdout: `${JSON.stringify(value)}\n`, stderr: "" });
const registered = (extra = {}) => json({ status: "diagnostic-added", manifestPath: "specs/f/lifecycle.json", commitPaths: ["specs/f/lifecycle.json", "specs/f/evidence/d.json", "specs/f/evidence/d.log"], ...extra });
const gitCommits = (calls) => calls.filter((call) => call.script === "git" || call.args.includes("commit"));

test("CDR01 a fresh round produces and registers the diagnostic, then stops at the evidence commit and prints it without running it", async () => {
  const { deps, calls } = seam({ verbs: { "--add-diagnostic-evidence": registered(), "critic-diagnostic-evidence.mjs": json({ schema: "pipeline.critic-diagnostic-production.v1" }) } });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.schema, DELTA_ROUND_SCHEMA);
  assert.equal(result.status, "stopped");
  assert.equal(result.step, "commit-diagnostic");
  assert.equal(result.exitCode, 3);
  assert.deepEqual(result.commitStep.paths, ["specs/f/lifecycle.json", "specs/f/evidence/d.json", "specs/f/evidence/d.log"]);
  assert.deepEqual(result.commitStep.trailers, ["AI-Assisted: true", "Dispatch: stage-0 (elephant)"]);
  assert.ok(result.commitStep.commands.some((command) => command.startsWith("git commit -F ")), "the commit is printed");
  assert.deepEqual(calls.map((call) => call.script), ["critic-diagnostic-evidence.mjs", "register-feature-package.mjs"]);
  assert.deepEqual(gitCommits(calls), [], "the driver never runs a git commit");
  const producer = calls[0].args;
  assert.deepEqual(producer.slice(producer.indexOf("--") + 1), ["node", "--test", "x.test.mjs"]);
  assert.ok(producer.includes("--base") && producer.includes("--candidate"));
});

test("CDR02 a refused diagnostic with CDI-DIRTY-CANDIDATE is answered with the detached-checkout step for the candidate", async () => {
  const { deps, calls } = seam({ verbs: { "critic-diagnostic-evidence.mjs": { status: 1, stdout: "", stderr: "CDI-DIRTY-CANDIDATE: HEAD is not the candidate" } } });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.status, "stopped");
  assert.equal(result.step, "diagnostic");
  assert.equal(result.code, "CDI-DIRTY-CANDIDATE");
  const text = result.next.join("\n");
  assert.match(text, /git worktree add --detach \S+ c{40}/u);
  assert.match(text, /--root \S+ .*--candidate /u, "the same diagnostic command is printed for the checkout");
  assert.match(text, /copy/u);
  assert.deepEqual(calls.map((call) => call.script), ["critic-diagnostic-evidence.mjs"], "no registration is tried after a refused diagnostic");
  assert.deepEqual(gitCommits(calls), []);
});

test("CDR03 any other diagnostic failure stops with the verb's own text and no registration", async () => {
  const { deps, calls } = seam({ verbs: { "critic-diagnostic-evidence.mjs": { status: 1, stdout: "", stderr: "Unknown or duplicate argument" } } });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.status, "stopped");
  assert.equal(result.step, "diagnostic");
  assert.match(result.detail, /Unknown or duplicate argument/u);
  assert.equal(calls.length, 1);
});

test("CDR04 resumed after the evidence commit: an existing diagnostic is not produced again, and the skeleton stops at the two judgment fields it never fills", async () => {
  const skeleton = `${JSON.stringify({ pathInvariantMap: { "src/a.mjs": [] } })}\n`;
  const { deps, calls, fs } = seam({
    files: { "specs/f/evidence/d.json": "{}" },
    verbs: {
      "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json", diagnosticPath: "specs/f/evidence/d.json" }),
      "--write-delta-skeleton": (args, files) => { files["scratch/delta-input.json"] = skeleton; return json({ status: "delta-skeleton-written", changedPaths: ["src/a.mjs"] }); },
    },
  });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.status, "stopped");
  assert.equal(result.step, "judgment");
  assert.deepEqual(result.missing, ["coordinatorImpactConfirmed", "impactAmbiguous"]);
  assert.equal(fs["scratch/delta-input.json"], skeleton, "the input file is exactly what the verb wrote: a judgment is never filled");
  assert.ok(!calls.some((call) => call.script === "critic-diagnostic-evidence.mjs"), "the existing diagnostic is not produced again");
  assert.ok(!calls.some((call) => call.args.includes("--add-delta-request")), "the request is not tried before the judgments exist");
});

// C73 S4d (item 2, AC-264; AGY greenfield 070_15): when the driver itself wrote the skeleton this run, the stop names how many paths came pre-filled (from the earlier round or the module map) and which
// paths still need the Coordinator's ids, so a 41-path map is no longer re-read line by line. A path under the feature's evidence folder is counted apart (a registered evidence file needs no entry).
test("C73-S4d (2) the judgment stop after a skeleton the driver wrote reports the pre-filled paths and the ones that still need ids, and a resumed run (input already there) reports none", async () => {
  const skeleton = `${JSON.stringify({ pathInvariantMap: { "src/a.mjs": ["inv-a"], "src/b.mjs": [], "src/c.mjs": ["module-core"], "specs/f/evidence/d.json": [] } })}\n`;
  const { deps, fs } = seam({
    files: { "specs/f/evidence/d.json": "{}" },
    verbs: {
      "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json", diagnosticPath: "specs/f/evidence/d.json" }),
      "--write-delta-skeleton": (args, files) => { files["scratch/delta-input.json"] = skeleton; return json({ status: "delta-skeleton-written", changedPaths: ["src/a.mjs", "src/b.mjs", "src/c.mjs", "specs/f/evidence/d.json"] }); },
    },
  });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.step, "judgment");
  assert.deepEqual(result.skeleton, { paths: 4, prefilled: 2, needIds: ["src/b.mjs"], underEvidenceFolder: 1 });
  assert.equal(fs["scratch/delta-input.json"], skeleton, "the judgment fields are still never filled");
  const resumed = seam({ files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": skeleton }, verbs: { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }) } });
  const again = await runCriticDeltaRound({ argv: ARGV, deps: resumed.deps });
  assert.equal(again.step, "judgment");
  assert.equal(Object.hasOwn(again, "skeleton"), false, "a skeleton the driver did not write this run is not reported");
});

test("CDR05 a changed behaviour path without a registered id stops with the missing paths named and no id invented", async () => {
  const input = `${JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: {} })}\n`;
  const { deps, calls, fs } = seam({
    files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": input },
    verbs: {
      "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }),
      "--add-delta-request": json({ status: "refused", code: "FPR-DELTA-INVARIANT-UNKNOWN", reason: "no invariant id", missingPaths: ["src/a.mjs", "src/b.mjs"], inputPath: "scratch/delta-input.json", field: "pathInvariantMap" }, 2),
    },
  });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.status, "stopped");
  assert.equal(result.step, "invariant-ids");
  assert.deepEqual(result.missing, ["src/a.mjs", "src/b.mjs"]);
  assert.match(result.next.join("\n"), /pathInvariantMap/u);
  assert.equal(fs["scratch/delta-input.json"], input, "the input file is untouched: the driver names the ids it needs, a person supplies them");
  assert.ok(!calls.some((call) => call.args.includes("--confirm-full-round")));
});

test("CDR06 an ambiguous impact stops at the cost question and --confirm-full-round is passed only when the caller gave it", async () => {
  const input = `${JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: true, pathInvariantMap: {} })}\n`;
  const verbs = {
    "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }),
    "--add-delta-request": (args) => args.includes("--confirm-full-round")
      ? json({ status: "delta-request-added", manifestPath: "specs/f/lifecycle.json", deltaRequestPath: "specs/f/evidence/delta.json", commitPaths: ["specs/f/lifecycle.json", "specs/f/evidence/delta.json"], commitMessageHint: "chore(evidence): register the delta request" })
      : json({ status: "refused", code: "FPR-DELTA-FULL-ROUND-UNCONFIRMED", reason: "impactAmbiguous is true" }, 2),
  };
  const files = { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": input };
  const refused = seam({ files, verbs });
  const stopped = await runCriticDeltaRound({ argv: ARGV, deps: refused.deps });
  assert.equal(stopped.step, "full-round-unconfirmed");
  assert.ok(!refused.calls.some((call) => call.args.includes("--confirm-full-round")));
  const confirmed = seam({ files, verbs });
  const added = await runCriticDeltaRound({ argv: [...ARGV.slice(0, ARGV.indexOf("--")), "--confirm-full-round", ...ARGV.slice(ARGV.indexOf("--"))], deps: confirmed.deps });
  assert.equal(added.step, "commit-delta-request");
  assert.equal(added.commitStep.message, "chore(evidence): register the delta request");
});

test("CDR07 after the request commit the dispatch preflight runs with the printed arguments, the evidence and the real registration commit", async () => {
  const input = `${JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: { "src/a.mjs": ["inv-a"] } })}\n`;
  const preflight = { candidateCommit: "c".repeat(40), baseCommit: "b".repeat(40), deltaRequestPath: "specs/f/evidence/delta.json", arguments: ["--root", "<root>", "--spec", "specs/f/spec.md", "--evidence", "<the registered diagnostic evidence path of the candidate>", "--base", "b".repeat(40), "--candidate", "c".repeat(40), "--registration-commit", "<the commit that contains commitPaths>", "--delta-request", "specs/f/evidence/delta.json"] };
  const { deps, calls } = seam({
    files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": input },
    verbs: {
      "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }),
      "--add-delta-request": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json", deltaRequestPath: "specs/f/evidence/delta.json", preflight }),
      "critic-dispatch-preflight.mjs": json({ schema: "pipeline.critic-dispatch-preflight.v1", decision: "admit" }),
    },
  });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.status, "complete");
  assert.equal(result.exitCode, 0);
  const run = calls.find((call) => call.script === "critic-dispatch-preflight.mjs");
  assert.ok(run, "the preflight ran");
  const at = (flag) => run.args[run.args.indexOf(flag) + 1];
  assert.equal(at("--root"), "/r");
  assert.equal(at("--evidence"), "specs/f/evidence/d.json");
  assert.equal(at("--registration-commit"), SHA);
  assert.equal(at("--delta-request"), "specs/f/evidence/delta.json");
  assert.ok(!run.args.some((arg) => arg.startsWith("<")), "no placeholder is passed on");
});

test("CDR08 an uncommitted request is printed as a commit step, and the preflight is not run before it is committed", async () => {
  const input = `${JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: {} })}\n`;
  const { deps, calls } = seam({
    files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": input },
    // the manifest is dirty (the request was registered in it) but the diagnostic files are committed: that is the request commit, not the diagnostic one
    dirty: { "specs/f/lifecycle.json": true, "specs/f/evidence/delta.json": true },
    verbs: {
      "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }),
      "--add-delta-request": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json", deltaRequestPath: "specs/f/evidence/delta.json", preflight: { arguments: [] } }),
    },
  });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.step, "commit-delta-request");
  assert.deepEqual(result.commitStep.paths, ["specs/f/lifecycle.json", "specs/f/evidence/delta.json"]);
  assert.ok(!calls.some((call) => call.script === "critic-dispatch-preflight.mjs"));
});

test("CDR10 a rerun with the registered diagnostic still uncommitted stops at the diagnostic commit with the manifest and the dirty evidence files", async () => {
  const { deps, calls } = seam({
    files: { "specs/f/evidence/d.json": "{}" },
    dirty: { "specs/f/lifecycle.json": true, "specs/f/evidence/d.json": true, "specs/f/evidence/d.log": true },
    verbs: { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }) },
  });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.step, "commit-diagnostic");
  assert.deepEqual(result.commitStep.paths, ["specs/f/lifecycle.json", "specs/f/evidence/d.json", "specs/f/evidence/d.log"]);
  assert.ok(!calls.some((call) => call.args.includes("--write-delta-skeleton")));
});

// C72 W1-C (AC-264 is the closest accepted criterion; intake rows B19, C17, C31, B26): typed refusals instead of a crash, the driver picks the candidate itself,
// forwards the base (the producer then derives the first round's guardrails), and reuses the bound Verify evidence.
const NO_CANDIDATE_ARGV = ["--root", "/r", "--spec", "specs/f/spec.md", "--log", "specs/f/evidence/d.log", "--out", "specs/f/evidence/d.json", "--input", "scratch/delta-input.json", "--", "node", "--test", "x.test.mjs"];
const CODE_SHA = "c".repeat(40), BASE_SHA = "b".repeat(40);
const picked = (extra = {}) => ({ candidate: CODE_SHA, base: BASE_SHA, followers: [{ oid: "d".repeat(40), subject: "chore(evidence): lineage of round 1" }], evidenceOnly: true, ...extra });
const afterJudgment = { coordinatorImpactConfirmed: true, impactAmbiguous: false };

test("CDR11 a registration without its commit paths is a typed refusal naming the key and the file, never a TypeError", async () => {
  const { deps } = seam({ verbs: { "--add-diagnostic-evidence": json({ status: "diagnostic-added", manifestPath: "specs/f/lifecycle.json" }), "critic-diagnostic-evidence.mjs": json({}) } });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.status, "refused");
  assert.equal(result.exitCode, 2);
  assert.match(result.code, /^CDR-[A-Z-]+$/u);
  assert.deepEqual(result.missing, ["commitPaths"]);
  assert.equal(result.file, "specs/f/evidence/d.json");
});

test("CDR12 a malformed pathInvariantMap in the input is refused with the key and the input file named, and the verb is not asked", async () => {
  const bad = `${JSON.stringify({ ...afterJudgment, pathInvariantMap: ["src/a.mjs"] })}\n`;
  const { deps, calls } = seam({ files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": bad }, verbs: { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }) } });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.status, "refused");
  assert.equal(result.exitCode, 2);
  assert.equal(result.code, "CDR-INPUT-MALFORMED");
  assert.deepEqual(result.missing, ["pathInvariantMap"]);
  assert.equal(result.file, "scratch/delta-input.json");
  assert.ok(!calls.some((call) => call.args.includes("--add-delta-request")));
});

test("CDR13 a delta request answer without its commit paths or its status is a typed refusal naming the key", async () => {
  const files = { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": `${JSON.stringify(afterJudgment)}\n` };
  const registeredVerb = json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" });
  const noPaths = seam({ files, verbs: { "--add-diagnostic-evidence": registeredVerb, "--add-delta-request": json({ status: "delta-request-added", manifestPath: "specs/f/lifecycle.json" }) } });
  const first = await runCriticDeltaRound({ argv: ARGV, deps: noPaths.deps });
  assert.equal(first.exitCode, 2);
  assert.deepEqual(first.missing, ["commitPaths"]);
  assert.equal(first.file, "scratch/delta-input.json");
  const noStatus = seam({ files, verbs: { "--add-diagnostic-evidence": registeredVerb, "--add-delta-request": json({}) } });
  const second = await runCriticDeltaRound({ argv: ARGV, deps: noStatus.deps });
  assert.equal(second.exitCode, 2);
  assert.deepEqual(second.missing, ["status"]);
});

test("CDR14 CDR-JUDGMENT-MISSING prints a complete example input with every required key", async () => {
  const { deps } = seam({ files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": `${JSON.stringify({ pathInvariantMap: {} })}\n` }, verbs: { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }) } });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.code, "CDR-JUDGMENT-MISSING");
  const example = JSON.parse(result.example);
  for (const key of ["coordinatorImpactConfirmed", "impactAmbiguous", "pathInvariantMap"]) assert.ok(Object.hasOwn(example, key), key);
  assert.ok(result.next.join("\n").includes(result.example), "the example is part of the printed next steps");
});

test("CDR15 without --candidate the driver picks the code candidate itself and forwards the round's base, so the producer derives the guardrails", async () => {
  const { deps, calls } = seam({ verbs: { "--add-diagnostic-evidence": registered(), "critic-diagnostic-evidence.mjs": json({}) } });
  const asked = [];
  deps.pickCandidate = (root, feature) => { asked.push({ root, feature }); return picked(); };
  const result = await runCriticDeltaRound({ argv: NO_CANDIDATE_ARGV, deps });
  assert.equal(result.step, "commit-diagnostic");
  const args = calls[0].args, at = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(at("--candidate"), CODE_SHA);
  assert.equal(at("--base"), BASE_SHA);
  assert.deepEqual(asked, [{ root: "/r", feature: "f" }]);
});

test("CDR16 followers the driver cannot classify as evidence-only stop it up front: the count, the subjects and the exact next command", async () => {
  const { deps, calls } = seam();
  deps.pickCandidate = () => picked({ evidenceOnly: false, followers: [{ oid: "d".repeat(40), subject: "docs: red evidence" }, { oid: "e".repeat(40), subject: "chore: lineage" }] });
  const result = await runCriticDeltaRound({ argv: NO_CANDIDATE_ARGV, deps });
  assert.equal(result.status, "stopped");
  assert.equal(result.step, "candidate");
  assert.match(result.detail, /2 commits follow the candidate: docs: red evidence, chore: lineage/u);
  const text = result.next.join("\n");
  assert.match(text, /git worktree add --detach \S+ c{40}/u);
  assert.match(text, /critic-diagnostic-evidence\.mjs .*--candidate c{40} --base b{40}/u);
  assert.equal(calls.length, 0, "nothing ran before the refusal");
});

test("CDR17 an explicit --candidate is never replaced by the driver's own choice, and an explicit --base is kept; a missing --base is still taken from the lineage so the guardrails are derived", async () => {
  const { deps, calls } = seam({ verbs: { "--add-diagnostic-evidence": registered(), "critic-diagnostic-evidence.mjs": json({}) } });
  let asked = 0;
  deps.pickCandidate = () => { asked += 1; return picked(); };
  await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(asked, 0, "both given: nothing to choose");
  assert.equal(calls[0].args[calls[0].args.indexOf("--candidate") + 1], "abc1234");
  assert.equal(calls[0].args[calls[0].args.indexOf("--base") + 1], "def5678");
  const noBase = seam({ verbs: { "--add-diagnostic-evidence": registered(), "critic-diagnostic-evidence.mjs": json({}) } });
  noBase.deps.pickCandidate = () => picked({ evidenceOnly: false, followers: [{ oid: "d".repeat(40), subject: "x" }] });
  const argv = ARGV.filter((token, index) => !(ARGV[index] === "--base" || ARGV[index - 1] === "--base"));
  await runCriticDeltaRound({ argv, deps: noBase.deps });
  const args = noBase.calls[0].args;
  assert.equal(args[args.indexOf("--candidate") + 1], "abc1234", "the explicit candidate stays, whatever the followers of the driver's own choice are");
  assert.equal(args[args.indexOf("--base") + 1], BASE_SHA, "the base comes from the registered lineage");
});

test("CDR20 a refused delta request answer without missingPaths stops with its own code and reason, no crash (the field crash of B19)", async () => {
  const { deps } = seam({
    files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": `${JSON.stringify(afterJudgment)}\n` },
    verbs: { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }), "--add-delta-request": json({ status: "refused", code: "FPR-DELTA-MAP", reason: "pathInvariantMap names a path that did not change" }, 2) },
  });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.status, "stopped");
  assert.equal(result.step, "delta-request");
  assert.equal(result.code, "FPR-DELTA-MAP");
  assert.deepEqual(result.missing, []);
  const unknown = seam({
    files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": `${JSON.stringify(afterJudgment)}\n` },
    verbs: { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }), "--add-delta-request": json({ status: "refused", code: "FPR-DELTA-INVARIANT-UNKNOWN", reason: "no id" }, 2) },
  });
  const second = await runCriticDeltaRound({ argv: ARGV, deps: unknown.deps });
  assert.equal(second.step, "invariant-ids");
  assert.deepEqual(second.missing, []);
});

test("CDR18 the configured Verify command replaces the caller's command only when a receipt of exactly the candidate exists; otherwise the caller's command is kept", async () => {
  const asks = [];
  const reuse = seam({ verbs: { "--add-diagnostic-evidence": registered(), "critic-diagnostic-evidence.mjs": json({}) } });
  reuse.deps.pickCandidate = () => picked();
  reuse.deps.reusableVerifyCommand = (root, candidate) => { asks.push({ root, candidate }); return ["npm", "test"]; };
  await runCriticDeltaRound({ argv: NO_CANDIDATE_ARGV, deps: reuse.deps });
  const args = reuse.calls[0].args;
  assert.deepEqual(args.slice(args.indexOf("--") + 1), ["npm", "test"]);
  assert.deepEqual(asks, [{ root: "/r", candidate: CODE_SHA }]);
  const keep = seam({ verbs: { "--add-diagnostic-evidence": registered(), "critic-diagnostic-evidence.mjs": json({}) } });
  keep.deps.pickCandidate = () => picked();
  keep.deps.reusableVerifyCommand = () => null;
  await runCriticDeltaRound({ argv: NO_CANDIDATE_ARGV, deps: keep.deps });
  const kept = keep.calls[0].args;
  assert.deepEqual(kept.slice(kept.indexOf("--") + 1), ["node", "--test", "x.test.mjs"]);
});

test("CDR19 an unexpected failure of a dependency is a typed refusal with exit 2, never an uncaught exception", async () => {
  const { deps } = seam({ files: { "specs/f/evidence/d.json": "{}" }, verbs: { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }) } });
  deps.exists = (path) => { if (path === "scratch/delta-input.json") throw new Error("disk unreadable"); return true; };
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.status, "refused");
  assert.equal(result.exitCode, 2);
  assert.equal(result.code, "CDR-UNEXPECTED");
  assert.match(result.detail, /disk unreadable/u);
});

// C72 W2-K2 (C44 PO tile, C31, B19; AC-264 is the closest accepted criterion): one invocation prepares a narrow delta Critic. By default the driver still commits nothing
// (CDR01, CDR09) but writes its own commit message file, so the printed command runs as it is; with --commit it makes the two evidence commits itself and goes on to the
// preflight and prints the exact Critic launch. The Pipeline-owned evidence artifacts get their invariant ids from the driver.
const K2_MESSAGE = "scratch/critic-delta-round-commit.txt";
const K2_BODY = "AI-Assisted: true\nDispatch: stage-0 (elephant)\n";
const K2_INPUT = `${JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: {} })}\n`;
const K2_ARGV = (extra = []) => [...ARGV.slice(0, ARGV.indexOf("--")), ...extra, ...ARGV.slice(ARGV.indexOf("--"))];
function k2Seam(options = {}, commitResult = { ok: true }) {
  const made = seam(options);
  const written = {}, commits = [];
  made.deps.writeText = (path, text) => { written[path] = text; made.fs[path] = text; };
  made.deps.commit = ({ paths, messagePath }) => { commits.push({ paths, messagePath, message: written[messagePath] }); return commitResult; };
  return { ...made, written, commits };
}
const K2_PREFLIGHT = { candidateCommit: "c".repeat(40), baseCommit: "b".repeat(40), deltaRequestPath: "specs/f/evidence/delta.json", arguments: ["--root", "<root>", "--spec", "specs/f/spec.md", "--evidence", "<the registered diagnostic evidence path of the candidate>", "--base", "b".repeat(40), "--candidate", "c".repeat(40), "--registration-commit", "<the commit that contains commitPaths>", "--delta-request", "specs/f/evidence/delta.json", "--print-only"] };
const K2_REQUEST = json({ status: "delta-request-added", manifestPath: "specs/f/lifecycle.json", deltaRequestPath: "specs/f/evidence/delta.json", commitPaths: ["specs/f/lifecycle.json", "specs/f/evidence/delta.json"], commitMessageHint: "chore(evidence): register the delta request", preflight: K2_PREFLIGHT });

test("CDR11 with --commit one invocation commits the diagnostic and the request with its own messages, runs the preflight and prints the exact Critic launch", async () => {
  const { deps, calls, commits, written } = k2Seam({ files: { "scratch/delta-input.json": K2_INPUT }, verbs: { "critic-diagnostic-evidence.mjs": json({}), "--add-diagnostic-evidence": registered(), "--add-delta-request": K2_REQUEST, "critic-dispatch-preflight.mjs": json({ schema: "pipeline.critic-dispatch-preflight.v1", status: "packet-ready" }) } });
  const result = await runCriticDeltaRound({ argv: K2_ARGV(["--commit"]), deps });
  assert.equal(result.status, "complete");
  assert.equal(result.exitCode, 0);
  assert.deepEqual(commits.map((entry) => entry.paths), [["specs/f/lifecycle.json", "specs/f/evidence/d.json", "specs/f/evidence/d.log"], ["specs/f/lifecycle.json", "specs/f/evidence/delta.json"]]);
  assert.deepEqual(commits.map((entry) => entry.message), [`chore(evidence): register the Critic diagnostic of the correction commit\n\n${K2_BODY}`, `chore(evidence): register the delta request\n\n${K2_BODY}`]);
  assert.ok(Object.hasOwn(written, K2_MESSAGE));
  assert.deepEqual(calls.map((call) => call.script), ["critic-diagnostic-evidence.mjs", "register-feature-package.mjs", "register-feature-package.mjs", "critic-dispatch-preflight.mjs"]);
  // the launch carries the flags the preflight ran with (the evidence, the real registration commit, the request), drops one the verb does not take, and states the effort of the review tier
  assert.equal(result.launch, `node <plugin-root>/scripts/prepare-dispatch.mjs critic-round prepare --root /r --spec specs/f/spec.md --evidence specs/f/evidence/d.json --base ${"b".repeat(40)} --candidate ${"c".repeat(40)} --registration-commit ${SHA} --delta-request specs/f/evidence/delta.json --model-id <model id of the review tier> --effort high`);
  assert.deepEqual(result.next, [result.launch], "the launch is the last thing printed");
});

test("CDR17 a touched critical zone makes the printed launch name the high-risk tier at max, and a refused preflight prints no launch", async () => {
  const verbs = (preflight) => ({ "critic-diagnostic-evidence.mjs": json({}), "--add-diagnostic-evidence": registered(), "--add-delta-request": K2_REQUEST, "critic-dispatch-preflight.mjs": preflight });
  const zone = await runCriticDeltaRound({ argv: K2_ARGV(["--commit"]), deps: k2Seam({ files: { "scratch/delta-input.json": K2_INPUT }, verbs: verbs(json({ status: "packet-ready", criticHighRisk: { zones: ["z"] } })) }).deps });
  assert.match(zone.launch, /--model-id <model id of the high-risk tier> --effort max$/u);
  const refused = await runCriticDeltaRound({ argv: K2_ARGV(["--commit"]), deps: k2Seam({ files: { "scratch/delta-input.json": K2_INPUT }, verbs: verbs({ status: 1, stdout: "", stderr: "CDP-REVIEW-ADMISSION" }) }).deps });
  assert.equal(refused.status, "stopped");
  assert.equal(Object.hasOwn(refused, "launch"), false);
  assert.deepEqual(refused.next, []);
});

test("CDR12 without --commit the driver writes the commit message file the printed command names and still commits nothing", async () => {
  const { deps, commits, written } = k2Seam({ verbs: { "critic-diagnostic-evidence.mjs": json({}), "--add-diagnostic-evidence": registered() } });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.step, "commit-diagnostic");
  assert.equal(written[K2_MESSAGE], `chore(evidence): register the Critic diagnostic of the correction commit\n\n${K2_BODY}`);
  assert.ok(result.commitStep.commands.some((command) => command.includes(`git commit -F ${K2_MESSAGE} --`)));
  assert.deepEqual(commits, [], "nothing is committed by default");
  assert.match(result.next.join("\n"), /--commit/u, "the one-command route is named");
});

test("CDR13 a refused commit stops at that step with the git text and nothing after it runs", async () => {
  const { deps, calls } = k2Seam({ verbs: { "critic-diagnostic-evidence.mjs": json({}), "--add-diagnostic-evidence": registered() } }, { ok: false, detail: "pre-commit hook refused" });
  const result = await runCriticDeltaRound({ argv: K2_ARGV(["--commit"]), deps });
  assert.equal(result.status, "stopped");
  assert.equal(result.step, "commit-diagnostic");
  assert.equal(result.code, "CDR-COMMIT-FAILED");
  assert.match(result.detail, /pre-commit hook refused/u);
  assert.deepEqual(calls.map((call) => call.script), ["critic-diagnostic-evidence.mjs", "register-feature-package.mjs"]);
});

const OWNED = ["specs/f/evidence/earlier-d.json", "specs/f/evidence/earlier-d.log"];
const unknownIds = (missing) => json({ status: "refused", code: "FPR-DELTA-INVARIANT-UNKNOWN", reason: "no invariant id", missingPaths: missing, inputPath: "scratch/delta-input.json" }, 2);
const mapOf = (files) => JSON.parse(files["scratch/delta-input.json"]).pathInvariantMap ?? {};

test("CDR14 an unknown id for a Pipeline-owned evidence artifact is filled by the driver and the verb runs again; a source path stays the caller's", async () => {
  const verbs = { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }),
    "--add-delta-request": (args, files) => (OWNED.every((path) => Object.hasOwn(mapOf(files), path)) ? unknownIds(["src/a.mjs"]) : unknownIds([...OWNED, "src/a.mjs"])) };
  const { deps, calls, fs } = k2Seam({ files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": K2_INPUT }, verbs });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.step, "invariant-ids");
  assert.deepEqual(result.missing, ["src/a.mjs"], "only the source path is left to the caller");
  assert.deepEqual(Object.keys(mapOf(fs)).sort(), OWNED);
  for (const path of OWNED) assert.match(mapOf(fs)[path].join(","), /^[A-Za-z0-9._-]+$/u);
  assert.equal(JSON.parse(fs["scratch/delta-input.json"]).coordinatorImpactConfirmed, true, "the judgments are kept as the caller wrote them");
  assert.equal(JSON.parse(fs["scratch/delta-input.json"]).impactAmbiguous, false);
  assert.equal(calls.filter((call) => call.args.includes("--add-delta-request")).length, 2);
});

test("CDR15 when only Pipeline-owned evidence artifacts lacked an id, the second run registers the request", async () => {
  const verbs = { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }),
    "--add-delta-request": (args, files) => (Object.hasOwn(mapOf(files), OWNED[0]) ? K2_REQUEST : unknownIds(OWNED)) };
  const { deps } = k2Seam({ files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": K2_INPUT }, verbs });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.step, "commit-delta-request");
});

test("CDR16 the real commit executor stages ignored evidence by force, commits only the named paths with the message file and refuses a path outside the repository", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { commitEvidencePaths } = await import("../lib/critic-diagnostic-producer.mjs");
  const root = mkdtempSync(join(tmpdir(), "cdr16-"));
  const git = (...args) => spawnSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" });
  try {
    git("init", "-q"); git("config", "user.name", "t"); git("config", "user.email", "t@example.invalid");
    mkdirSync(join(root, "specs/f/evidence"), { recursive: true }); mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, ".gitignore"), "evidence/\nspecs/f/evidence/*.log\n");
    writeFileSync(join(root, "specs/f/evidence/d.log"), "log\n"); writeFileSync(join(root, "specs/f/evidence/d.json"), "{}\n"); writeFileSync(join(root, "other.txt"), "not named\n");
    writeFileSync(join(root, K2_MESSAGE), `chore(evidence): register\n\n${K2_BODY}`);
    assert.deepEqual(commitEvidencePaths({ root, paths: ["specs/f/evidence/d.log", "specs/f/evidence/d.json"], messagePath: K2_MESSAGE }), { ok: true });
    assert.deepEqual(git("show", "--name-only", "--format=%B", "HEAD").stdout.trim().split("\n").filter(Boolean).sort(), ["AI-Assisted: true", "Dispatch: stage-0 (elephant)", "chore(evidence): register", "specs/f/evidence/d.json", "specs/f/evidence/d.log"]);
    assert.match(git("status", "--porcelain").stdout, /\?\? (other\.txt|\.gitignore)/u, "an unnamed file is not swept in");
    for (const bad of ["../x", "/etc/passwd", "-A", ""]) assert.equal(commitEvidencePaths({ root, paths: [bad], messagePath: K2_MESSAGE }).ok, false, JSON.stringify(bad));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("CDR09 an unusable command line is refused with the usage and runs nothing; the driver source runs no git commit", async () => {
  const { deps, calls } = seam();
  const refused = await runCriticDeltaRound({ argv: ["--root", "/r"], deps });
  assert.equal(refused.exitCode, 2);
  assert.equal(refused.status, "refused");
  assert.match(refused.detail, /--spec/u);
  assert.equal(calls.length, 0);
  const source = readFileSync(new URL("./critic-delta-round.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /["']commit["']\s*[,\]]/u, "no spawn argument list names commit");
  const cli = spawnSync(process.execPath, [new URL("./critic-delta-round.mjs", import.meta.url).pathname], { encoding: "utf8", timeout: 30000 });
  assert.equal(cli.status, 2);
  assert.match(cli.stdout, /pipeline\.critic-delta-round\.v1/u);
});

// C73 S4b (3) (AC-264, greenfield 070_15): `critic-round prepare` answers a missing evidence stop and a commit-required stop with ONE ordered list (evidence, commit, prepare again).
// prepareCriticRound takes its host functions as an argument, so the cases run with a stub host and no git.
import { prepareCriticRound } from "./critic-round-cli.mjs";
const roundHost = (prepared) => ({
  SELF: "/p/prepare-dispatch.mjs", usageRepair: (verb) => `usage ${verb}`,
  criticArgv: () => ["critic", "--root", "/r", "--spec", "specs/f/spec.md", "--base", "b".repeat(40), "--candidate", "c".repeat(40)],
  stopped: (verb, step, value, fallback) => ({ verb, status: "stopped", stop: { step, code: value.code ?? fallback, reason: value.reason, repair: value.repair } }),
  outcome: (verb, status, fields) => ({ verb, status, ...fields }),
  prepareCriticDispatch: () => prepared,
});
const ROUND_OPTIONS = { root: "/r", modelId: "claude-x", effort: "high", routeId: "r1", adapter: "native", provider: "anthropic" };
const roundDeps = { env: { CLAUDECODE: "1" } };
test("C73-S4b (3) commit-required comes with ONE ordered list: the exact commit with its paths, then the identical prepare again", () => {
  const prepared = { verb: "critic", status: "commit-required", commitPaths: ["specs/f/evidence/a.json", "specs/f/lifecycle.json"],
    commit: { route: "owned-commit", executable: process.execPath, argv: ["/p/commit-pipeline-owned.mjs", "--root", "/r", "--agent"] },
    rerun: { executable: process.execPath, argv: ["/p/prepare-dispatch.mjs", "critic", "--root", "/r"] }, next: "commit, then rerun" };
  const result = prepareCriticRound(ROUND_OPTIONS, roundDeps, roundHost(prepared));
  assert.equal(result.status, "commit-required");
  assert.deepEqual(result.nextActions.map((action) => action.step), ["commit", "prepare"]);
  assert.deepEqual(result.nextActions.map((action) => action.order), [1, 2]);
  assert.deepEqual(result.nextActions[0].paths, prepared.commitPaths);
  assert.equal(result.nextActions[0].command, "node /p/commit-pipeline-owned.mjs --root /r --agent");
  assert.match(result.nextActions[1].command, /^node \/p\/prepare-dispatch\.mjs critic-round prepare /u);
});
test("C73-S4b (3) a missing-evidence stop lists the whole route up front: evidence, then the commit it will ask for, then prepare again", () => {
  const prepared = { verb: "critic", status: "stopped", stop: { step: "preflight", code: "CDP-EVIDENCE-REQUIRED", reason: "At least one fresh candidate-evidence artifact is required.", repair: "x" } };
  const result = prepareCriticRound(ROUND_OPTIONS, roundDeps, roundHost(prepared));
  assert.equal(result.status, "stopped");
  assert.deepEqual(result.nextActions.map((action) => action.step), ["evidence", "commit", "prepare"]);
  assert.match(result.nextActions[0].command, /critic-round prepare .*--label <evidence name> -- <the check command>$/u);
  assert.equal(result.nextActions[2].command, result.nextActions[0].command, "the last step is the identical command: without --label the evidence would not be passed on and the stop would repeat");
  const other = prepareCriticRound(ROUND_OPTIONS, roundDeps, roundHost({ ...prepared, stop: { ...prepared.stop, code: "CDP-RANGE" } }));
  assert.equal(other.nextActions, undefined, "only the evidence stop carries the route");
});

// C73 S4b (4) (AC-264, greenfield 070_15): one run lists every problem of the command line and of the input file, and --help prints the usage.
test("C73-S4b the command line is validated whole: every unknown, valueless and missing argument is listed in one refusal", async () => {
  const { deps, calls } = seam();
  const refused = await runCriticDeltaRound({ argv: ["--root", "/r", "--bogus", "1", "--log", "--spec", "s.md", "--input", "i.json", "--"], deps });
  assert.equal(refused.exitCode, 2);
  assert.ok(Array.isArray(refused.problems) && refused.problems.length >= 3, JSON.stringify(refused));
  const text = refused.problems.join("\n");
  for (const needle of ["--bogus", "--log", "--out", "<diagnostic command>"]) assert.ok(text.includes(needle), `${needle} missing from: ${text}`);
  assert.equal(calls.length, 0);
});

test("C73-S4b --help prints the usage with exit 0 and runs nothing", async () => {
  const { deps, calls } = seam();
  const help = await runCriticDeltaRound({ argv: ["--help"], deps });
  assert.equal(help.exitCode, 0);
  assert.equal(help.status, "help");
  assert.match(help.detail, /critic-delta-round\.mjs --root/u);
  assert.equal(calls.length, 0);
  const cli = spawnSync(process.execPath, [new URL("./critic-delta-round.mjs", import.meta.url).pathname, "--help"], { encoding: "utf8", timeout: 30000 });
  assert.equal(cli.status, 0);
  assert.match(cli.stdout, /critic-delta-round\.mjs --root/u);
});

test("C73-S4b the input file is validated whole: a malformed map, an unexpected key and both missing judgments come back in one run", async () => {
  const bad = `${JSON.stringify({ pathInvariantMap: ["src/a.mjs"], foo: 1 })}\n`;
  const { deps, calls } = seam({ files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": bad }, verbs: { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }) } });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.exitCode, 2);
  assert.equal(result.code, "CDR-INPUT-MALFORMED");
  const text = (result.problems ?? []).join("\n");
  for (const needle of ["pathInvariantMap", "foo", "coordinatorImpactConfirmed", "impactAmbiguous"]) assert.ok(text.includes(needle), `${needle} missing from: ${text}`);
  assert.ok(!calls.some((call) => call.args.includes("--add-delta-request")));
});

// C73 S4c (item 5, AC-264; Codex greenfield 070_15 passes 22-23: the shell slice reached correction round 10 with no signal from the Pipeline): opening round 4 or later prints ONE
// convergence notice. Report only: the status, the exit code, the step and the next steps never change, and a reader that fails prints nothing.
const NOTICE_VERBS = { "critic-diagnostic-evidence.mjs": json({}), "--add-diagnostic-evidence": registered() };
const withRounds = (priorRounds, options = {}) => { const made = seam({ verbs: NOTICE_VERBS, ...options }); made.deps.priorRounds = priorRounds; return made; };
const stripNotice = ({ convergenceNotice: _notice, ...rest }) => rest;

test("C73-S4c a delta round that opens round 4 prints the convergence notice: the round, the findings of each earlier round and the three admitted options, and changes nothing else", async () => {
  const plain = await runCriticDeltaRound({ argv: ARGV, deps: seam({ verbs: NOTICE_VERBS }).deps });
  const { deps, calls } = withRounds((root, feature) => { assert.equal(feature, "f", "the feature of the spec path"); return [{ round: 1, findings: 5 }, { round: 2, findings: 3 }, { round: 3, findings: 2 }]; });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  const notice = result.convergenceNotice;
  assert.equal(notice?.round, 4, JSON.stringify(result));
  assert.deepEqual(notice.findingsPerRound, [{ round: 1, findings: 5 }, { round: 2, findings: 3 }, { round: 3, findings: 2 }]);
  assert.equal(notice.gap, null);
  assert.equal(notice.options.length, 3);
  const text = `${notice.message}\n${notice.options.join("\n")}`;
  for (const needle of [/round 4/u, /round 1: 5 finding/u, /round 2: 3 finding/u, /round 3: 2 finding/u, /split the slice/u, /design review of the module/u, /PO tile/u]) assert.match(text, needle);
  assert.deepEqual(stripNotice(result), stripNotice(plain), "report only: the outcome is the same with and without the notice");
  assert.deepEqual(calls.map((call) => call.script), ["critic-diagnostic-evidence.mjs", "register-feature-package.mjs"], "the reader runs no verb");
});

test("C73-S4c the notice is silent below round 4, never throws, and names the gap when a round holds no finding count", async () => {
  for (const prior of [[], [{ round: 1, findings: 4 }], [{ round: 1, findings: 4 }, { round: 2, findings: 1 }]]) {
    const result = await runCriticDeltaRound({ argv: ARGV, deps: withRounds(() => prior).deps });
    assert.equal(Object.hasOwn(result, "convergenceNotice"), false, `${prior.length} earlier rounds`);
  }
  const broken = await runCriticDeltaRound({ argv: ARGV, deps: withRounds(() => { throw new Error("manifest unreadable"); }).deps });
  assert.equal(broken.step, "commit-diagnostic");
  assert.equal(Object.hasOwn(broken, "convergenceNotice"), false, "an unreadable record prints no notice and stops nothing");
  const gap = await runCriticDeltaRound({ argv: ARGV, deps: withRounds(() => [{ round: 1, findings: 5 }, { round: 2, findings: null }, { round: 3, findings: 2 }]).deps });
  assert.equal(gap.convergenceNotice.round, 4);
  assert.match(gap.convergenceNotice.gap, /round 2/u);
  assert.match(gap.convergenceNotice.message, /round 2: not recorded/u);
  const help = await runCriticDeltaRound({ argv: ["--help"], deps: withRounds(() => [{ round: 1, findings: 1 }, { round: 2, findings: 1 }, { round: 3, findings: 1 }]).deps });
  assert.equal(Object.hasOwn(help, "convergenceNotice"), false, "help and a refused command line open no round");
});

test("C73-S4c the default reader takes the round and its finding count from the registered lineage records and skips what it cannot read", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { defaultDeps } = await import("./critic-delta-round.mjs");
  const root = mkdtempSync(join(tmpdir(), "cdr-rounds-"));
  try {
    mkdirSync(join(root, "specs", "f", "evidence"), { recursive: true });
    const name = (digit) => `specs/f/evidence/critic-lineage-${digit.repeat(64)}.json`;
    const artifacts = [{ class: "candidate-evidence", path: name("1") }, { class: "candidate-evidence", path: name("2") }, { class: "candidate-evidence", path: name("3") }, { class: "candidate-evidence", path: name("4") }, { class: "candidate-evidence", path: "specs/f/evidence/critic-diagnostic.json" }];
    writeFileSync(join(root, "specs", "f", "lifecycle.json"), JSON.stringify({ artifacts }));
    writeFileSync(join(root, name("1")), JSON.stringify({ course: { reviewRound: 1 }, findings: [{}, {}, {}, {}, {}] }));
    writeFileSync(join(root, name("2")), JSON.stringify({ course: { reviewRound: 2 }, findings: [{}, {}, {}] }));
    writeFileSync(join(root, name("3")), JSON.stringify({ course: { reviewRound: 3 } }));
    // name("4") is listed and absent; the diagnostic is no lineage record
    const rounds = defaultDeps(root).priorRounds(root, "f");
    assert.deepEqual(rounds, [{ round: 1, findings: 5 }, { round: 2, findings: 3 }, { round: 3, findings: null }]);
    assert.deepEqual(defaultDeps(root).priorRounds(root, "no-such-feature"), [], "no manifest, no rounds, no throw");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C73 G4b (AC-264 is the closest accepted criterion; AGY greenfield 070_15 AG7b, Codex CX7, S4c/S4d follow-ups): the delta round is prepared in one call. The guardrails of a diagnostic are checked BEFORE it is registered, the
// convergence notice is printed once per round of a slice, the skeleton summary reads the verb's own answer, and the one-call entry makes the evidence commits itself.
const PRIOR_3 = [{ round: 1, findings: 5 }, { round: 2, findings: 3 }, { round: 3, findings: 2 }];
const noticeSpec = (argv, id) => argv.map((arg) => (arg === "specs/f/spec.md" ? `specs/${id}/spec.md` : arg));

test("C73-G4b (3) the convergence notice counts per slice: it is printed once for a round, not again by a resumed run of the same round, and again when the round advances or another slice is reviewed", async () => {
  const made = k2Seam({ verbs: NOTICE_VERBS });
  let prior = PRIOR_3;
  made.deps.priorRounds = () => prior;
  const first = await runCriticDeltaRound({ argv: ARGV, deps: made.deps });
  assert.equal(first.convergenceNotice?.round, 4, JSON.stringify(first));
  assert.ok(Object.keys(made.written).some((path) => /notice/u.test(path)), "the printed round is recorded");
  const resumed = await runCriticDeltaRound({ argv: ARGV, deps: made.deps });
  assert.equal(Object.hasOwn(resumed, "convergenceNotice"), false, "a resumed run of the same round prints nothing");
  assert.deepEqual(stripNotice(first), stripNotice(resumed), "the outcome itself is unchanged");
  const other = await runCriticDeltaRound({ argv: noticeSpec(ARGV, "g"), deps: made.deps });
  assert.equal(other.convergenceNotice?.round, 4, "another slice has its own count");
  prior = [...PRIOR_3, { round: 4, findings: 1 }];
  const next = await runCriticDeltaRound({ argv: ARGV, deps: made.deps });
  assert.equal(next.convergenceNotice?.round, 5, "the next round is a new notice");
  assert.equal(next.convergenceNotice?.slice, "f", "the notice names the slice it counts");
});

const FULL_GAP = { required: ["AGENTS.md", "architecture/boundary-policy.json"], held: ["architecture/boundary-policy.json"], missing: ["AGENTS.md"] };
test("C73-G4b (4) a diagnostic that lacks required guardrails stops BEFORE anything is registered or committed, names the exact new route, and one that holds them goes on", async () => {
  const seen = [];
  const lacking = k2Seam({ files: { "specs/f/evidence/d.json": "{}" }, verbs: { "--add-diagnostic-evidence": registered() } });
  lacking.deps.guardrailGap = (root, args) => { seen.push(args); return FULL_GAP; };
  const stopped = await runCriticDeltaRound({ argv: K2_ARGV(["--commit"]), deps: lacking.deps });
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.step, "diagnostic");
  assert.equal(stopped.code, "CDR-DIAGNOSTIC-GUARDRAILS");
  assert.deepEqual(stopped.missing, ["AGENTS.md"]);
  assert.equal(seen[0]?.out, "specs/f/evidence/d.json");
  assert.equal(seen[0]?.base, "def5678", "the base of the command line decides the list");
  assert.ok(!lacking.calls.some((call) => call.args.includes("--add-diagnostic-evidence")), "nothing is registered");
  assert.deepEqual(lacking.commits, [], "nothing is committed");
  const route = stopped.next.join("\n");
  for (const needle of [/critic-delta-round\.mjs/u, /--base def5678/u, /--log specs\/f\/evidence\/d-2\.log/u, /--out specs\/f\/evidence\/d-2\.json/u, /never overwritten/u]) assert.match(route, needle);
  const holding = k2Seam({ files: { "specs/f/evidence/d.json": "{}" }, verbs: { "--add-diagnostic-evidence": registered() } });
  holding.deps.guardrailGap = () => ({ required: ["AGENTS.md"], held: ["AGENTS.md"], missing: [] });
  await runCriticDeltaRound({ argv: K2_ARGV(["--commit"]), deps: holding.deps });
  assert.ok(holding.calls.some((call) => call.args.includes("--add-diagnostic-evidence")), "a diagnostic that holds every guardrail is registered as before");
  // no --base on the command line: the base of the registered lineage (the driver's own pick) decides, so a re-run does not lose the list
  const lineage = k2Seam({ files: { "specs/f/evidence/d.json": "{}" }, verbs: {} });
  lineage.deps.pickCandidate = () => picked({ followers: [], evidenceOnly: true });
  const lineageSeen = [];
  lineage.deps.guardrailGap = (root, args) => { lineageSeen.push(args); return FULL_GAP; };
  const viaLineage = await runCriticDeltaRound({ argv: [...NO_CANDIDATE_ARGV.slice(0, NO_CANDIDATE_ARGV.indexOf("--")), "--commit", ...NO_CANDIDATE_ARGV.slice(NO_CANDIDATE_ARGV.indexOf("--"))], deps: lineage.deps });
  assert.equal(lineageSeen[0]?.base, BASE_SHA);
  assert.equal(viaLineage.code, "CDR-DIAGNOSTIC-GUARDRAILS");
});

test("C73-G4b (2) the skeleton summary reads the verb's own answer: needIds are exactly the paths it could not map, the paths new since the previous round are named", async () => {
  const skeleton = `${JSON.stringify({ pathInvariantMap: { "src/a.mjs": ["inv-a"], "src/b.mjs": [], "docs/evidence-elsewhere.json": [], "specs/f/evidence/d.json": [] } })}\n`;
  const { deps } = seam({
    files: { "specs/f/evidence/d.json": "{}" },
    verbs: {
      "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }),
      "--write-delta-skeleton": (args, files) => { files["scratch/delta-input.json"] = skeleton; return json({ status: "delta-skeleton-written", changedPaths: ["docs/evidence-elsewhere.json", "specs/f/evidence/d.json", "src/a.mjs", "src/b.mjs"], unmappedPaths: ["src/b.mjs"], newSincePreviousRound: ["src/b.mjs"], prefilled: { provenance: { "src/a.mjs": "previous-round", "src/b.mjs": "unmapped" } } }); },
    },
  });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.step, "judgment");
  assert.deepEqual(result.skeleton, { paths: 4, prefilled: 1, needIds: ["src/b.mjs"], underEvidenceFolder: 1, newSincePreviousRound: ["src/b.mjs"] });
});

// The AGY-shaped journey: no --candidate, no --base, one call with the one-call entry. The driver picks the candidate and the base of the lineage, produces the diagnostic with that base, checks its guardrails, makes both
// evidence commits itself and reaches a ready Critic dispatch; the input file only holds the Coordinator's own judgment and ids.
test("C73-G4b (4) journey: an AGY-shaped delta round prepared in one call reaches a ready Critic dispatch with no hand edit and no extra evidence commit", async () => {
  assert.equal(typeof roundModule.prepareCriticDeltaRound, "function", "the stable one-call entry exists");
  const input = `${JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: { "src/a.mjs": ["inv-a"] } })}\n`;
  const made = k2Seam({ files: { "scratch/delta-input.json": input }, verbs: { "critic-diagnostic-evidence.mjs": json({}), "--add-diagnostic-evidence": registered(), "--add-delta-request": K2_REQUEST, "critic-dispatch-preflight.mjs": json({ schema: "pipeline.critic-dispatch-preflight.v1", status: "packet-ready" }) } });
  made.deps.pickCandidate = () => picked({ followers: [{ oid: "d".repeat(40), subject: "chore(evidence): lineage of round 1" }], evidenceOnly: true });
  made.deps.reusableVerifyCommand = () => null;
  let checked = 0;
  made.deps.guardrailGap = () => { checked += 1; return { required: ["AGENTS.md"], held: ["AGENTS.md"], missing: [] }; };
  const result = await roundModule.prepareCriticDeltaRound?.({ argv: NO_CANDIDATE_ARGV, deps: made.deps });
  assert.equal(result?.status, "complete", JSON.stringify(result));
  assert.equal(result.exitCode, 0);
  const produced = made.calls.find((call) => call.script === "critic-diagnostic-evidence.mjs");
  assert.deepEqual(produced.args.slice(produced.args.indexOf("--candidate"), produced.args.indexOf("--candidate") + 4), ["--candidate", CODE_SHA, "--base", BASE_SHA], "the base of the lineage reaches the producer");
  assert.equal(checked, 1, "the guardrails were checked once, before the registration");
  assert.equal(made.commits.length, 2, "exactly the diagnostic commit and the request commit, no repair round");
  assert.match(result.launch, /^node <plugin-root>\/scripts\/prepare-dispatch\.mjs critic-round prepare /u);
  assert.deepEqual(result.next, [result.launch]);
});

test("MAC18-6: CDR-INPUT-MALFORMED includes concrete minimal example JSON (DELTA_INPUT_SHAPE) in stop payload and next guidance", async () => {
  const bad = `${JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, unexpectedKey: 1 })}\n`;
  const { deps } = seam({
    files: { "specs/f/evidence/d.json": "{}", "scratch/delta-input.json": bad },
    verbs: { "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }) },
  });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.status, "refused");
  assert.equal(result.exitCode, 2);
  assert.equal(result.code, "CDR-INPUT-MALFORMED");
  assert.equal(typeof result.example, "string");
  const example = JSON.parse(result.example);
  for (const key of ["coordinatorImpactConfirmed", "impactAmbiguous", "pathInvariantMap"]) assert.ok(Object.hasOwn(example, key), key);
  assert.ok(result.next.join("\n").includes(result.example), "the concrete minimal example is part of the next guidance");
});

test("C81-4A: CDR-JUDGMENT-MISSING includes repairCommand and concrete skeleton.needIds paths in next", async () => {
  const skeleton = `${JSON.stringify({ pathInvariantMap: { "src/a.mjs": ["inv-a"], "src/b.mjs": [], "src/d.mjs": [] } })}\n`;
  const { deps } = seam({
    files: { "specs/f/evidence/d.json": "{}" },
    verbs: {
      "--add-diagnostic-evidence": json({ status: "already-registered", manifestPath: "specs/f/lifecycle.json" }),
      "--write-delta-skeleton": (args, files) => { files["scratch/delta-input.json"] = skeleton; return json({ status: "delta-skeleton-written", changedPaths: ["src/a.mjs", "src/b.mjs", "src/d.mjs"] }); },
    },
  });
  const result = await runCriticDeltaRound({ argv: ARGV, deps });
  assert.equal(result.code, "CDR-JUDGMENT-MISSING");
  assert.equal(typeof result.repairCommand, "string");
  assert.match(result.repairCommand, /critic-delta-round\.mjs/u);
  assert.match(result.repairCommand, /--root \/r/u);
  assert.match(result.repairCommand, /--spec specs\/f\/spec\.md/u);
  assert.match(result.repairCommand, /--input scratch\/delta-input\.json/u);
  const nextText = result.next.join("\n");
  assert.ok(nextText.includes("src/b.mjs") && nextText.includes("src/d.mjs"), "next names concrete needIds paths");
  assert.ok(nextText.includes(result.repairCommand), "next includes the exact repairCommand");
});
