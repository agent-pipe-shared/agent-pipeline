// SPDX-License-Identifier: SUL-1.0
/**
 * C70 G8 / X3 (AC-264, fresh bounded attempt): `land-wave.mjs plan` (the read-only first stage) and `apply` (C70-J) of one landing command per finished wave.
 * Fixtures are real temporary git repositories with the private host state in the shapes the finalizer and the stop hook write. Suite name for
 * registration (an Elephant step in a consolidated slice): land-wave.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { writeNativeGoldfishStopOutcome } from "../lib/native-goldfish-stop-outcome.mjs";
import { NATIVE_GOLDFISH_RETURN_SCHEMA } from "../lib/native-goldfish-host-return.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "land-wave.mjs");
const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (root, rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
const cleanup = (root) => rmSync(root, { recursive: true, force: true });

/** A repository with one file per member under allowed/, committed once. */
function fixture(ids = []) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-")));
  git(root, "init", "-q");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  git(root, "config", "commit.gpgsign", "false");
  for (const id of ids) write(root, `allowed/${id}.txt`, "one\n");
  write(root, "other.txt", "one\n");
  mkdirSync(join(root, "evidence"), { recursive: true }); // the dispatch-record writer needs the folder to exist (an untracked empty folder)
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return { root, base: git(root, "rev-parse", "HEAD") };
}
const commonDir = (root) => join(root, ".git");

function briefing(root, base, id, { paths = [`allowed/${id}.txt`], runner = "claude", extra = "" } = {}) {
  const block = { schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: id, candidateCommit: base, runner, role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor",
    model: runner === "antigravity" ? "flash" : "sonnet", effort: "medium", rulesetSha: "r".repeat(64), allowedPaths: paths, criticDecision: { schema: "pipeline.critic-required-decision.v1",
      trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
  write(root, `scratch/briefing-${id}.md`, `<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(block)}\n-->\n\nDeliver ${id}.${extra}\n`);
  write(root, `scratch/handback-${id}.txt`, `Delivered ${id}.\n`);
}
const landCommit = (root, id, file = `allowed/${id}.txt`) => {
  write(root, file, `landed ${id}\n`);
  git(root, "add", "--", file);
  git(root, "commit", "-q", "-m", `feat: ${id}`, "-m", `AI-Assisted: true\nDispatch: ${id} (goldfish)`);
  return git(root, "rev-parse", "HEAD");
};
const outcome = (root, id, status, code, commit = null, now) => writeNativeGoldfishStopOutcome({ commonDir: commonDir(root), dispatchId: id, result: { status, code, ...(commit ? { commit } : {}) }, message: "fixture", ...(now ? { now } : {}) });
const pending = (root, base, id, { paths = [`allowed/${id}.txt`], createdAtMs = Date.now() } = {}) => {
  const dir = join(commonDir(root), "agent-pipeline", "run", "native-goldfish-host-commit");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `pending-claude-${id}.json`), JSON.stringify({ schema: "pipeline.native-goldfish-host-state.v1", runner: "claude", sessionId: `s-${id}`, toolUseId: `t-${id}`, createdAtMs,
    binding: { dispatchId: id, candidateCommit: base, allowedPaths: paths } }));
};
const manifest = (root, members) => write(root, "scratch/wave.json", JSON.stringify({ schema: "pipeline.land-wave-manifest.v1",
  members: members.map((m) => (typeof m === "string" ? { dispatchId: m, briefing: `scratch/briefing-${m}.md`, handback: `scratch/handback-${m}.txt` } : m)) }));
const plan = (root, ...rest) => {
  const r = spawnSync(process.execPath, [script, "plan", "--root", root, "--wave", "scratch/wave.json", ...rest], { cwd: root, encoding: "utf8" });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* asserted by callers */ }
  return { status: r.status, json, stdout: r.stdout, stderr: r.stderr };
};
const byId = (json, id) => json.members.find((m) => m.dispatchId === id);
const sha = (value) => createHash("sha256").update(value).digest("hex");

/** Every file of the tree (the index file aside: git may refresh its stat cache) with its digest, plus refs and status. */
function snapshot(root) {
  const files = {};
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (!p.endsWith(join(".git", "index"))) files[p] = sha(readFileSync(p)); } };
  walk(root);
  return JSON.stringify({ files, head: git(root, "rev-parse", "HEAD"), refs: git(root, "for-each-ref"), status: git(root, "status", "--porcelain") });
}

test("usage: --help prints the usage, unknown flags are all reported at once, a verb other than plan is refused", () => {
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage: land-wave\.mjs plan --root <repo> --wave <manifest file>/u);
  const bad = spawnSync(process.execPath, [script, "plan", "--root", ".", "--wave", "scratch/wave.json", "--frobnicate", "1", "--zap"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  const out = JSON.parse(bad.stdout);
  assert.equal(out.status, "usage");
  assert.ok(out.errors.some((e) => /--frobnicate/u.test(e)) && out.errors.some((e) => /--zap/u.test(e)), JSON.stringify(out.errors));
  // C70-J: `apply` is a verb now, so the unknown-verb case names another word; apply without its digest is a usage error of its own.
  const unknown = spawnSync(process.execPath, [script, "land", "--root", ".", "--wave", "x"], { encoding: "utf8" });
  assert.equal(unknown.status, 2);
  assert.match(JSON.parse(unknown.stdout).errors.join(" "), /only plan and apply/u);
  const noDigest = spawnSync(process.execPath, [script, "apply", "--root", ".", "--wave", "x"], { encoding: "utf8" });
  assert.equal(noDigest.status, 2);
  assert.match(JSON.parse(noDigest.stdout).errors.join(" "), /--expect-sha256 is required/u);
});

test("classification: one member of each class, the evidence label, one line per member, and a plan that writes nothing", () => {
  const ids = ["HC", "LD", "LDR", "CP", "SF", "RUN", "NI", "UNK"];
  const { root, base } = fixture(ids);
  try {
    for (const id of ids) briefing(root, base, id, id === "NI" ? { runner: "antigravity" } : {});
    const hc = landCommit(root, "HC");
    outcome(root, "HC", "authored-commit-recorded", "NGHF-AUTHORED-RECORD-VERIFIED", hc);
    landCommit(root, "LD");
    landCommit(root, "LDR");
    write(root, "evidence/dispatch-record-LDR.json", JSON.stringify({ outcome: "completed-orchestrator-attested", attestation: { assurance: "orchestrator-attested" } }));
    git(root, "add", "--", "evidence/dispatch-record-LDR.json");
    git(root, "commit", "-q", "-m", "chore: record LDR");
    outcome(root, "CP", "checkpoint-recorded", "NGHF-CHECKPOINT");
    outcome(root, "SF", "recovery-required", "NGHF-FIXTURE-CODE");
    write(root, "allowed/SF.txt", "result of SF sits in the tree\n"); // its own result: not foreign
    pending(root, base, "RUN");
    const current = git(root, "rev-parse", "--abbrev-ref", "HEAD");
    git(root, "checkout", "-q", "-b", "subagent-ni", base);
    landCommit(root, "NI");
    git(root, "checkout", "-q", current);
    manifest(root, [...ids.filter((id) => id !== "NI"), { dispatchId: "NI", briefing: "scratch/briefing-NI.md", branch: "subagent-ni" }]);
    const before = snapshot(root);
    const result = plan(root);
    assert.equal(snapshot(root), before, "plan writes nothing: no file, ref, status change or record");
    assert.equal(result.status, 0, result.stdout);
    const j = result.json;
    assert.equal(j.schema, "pipeline.land-wave-plan.v1");
    assert.deepEqual(j.refusals, []);
    assert.match(j.waveSha256, /^[a-f0-9]{64}$/u);
    assert.equal(j.head, git(root, "rev-parse", "HEAD"));
    const classes = Object.fromEntries(j.members.map((m) => [m.dispatchId, [m.class, m.evidence]]));
    assert.deepEqual(classes, { HC: ["host-committed", "host-observed"], LD: ["already-landed", "none"], LDR: ["already-landed", "attested"], CP: ["checkpoint", "none"],
      SF: ["stop-failed", "none"], RUN: ["still-running", "none"], UNK: ["unknown", "none"], NI: ["needs-integrate", "none"] }, JSON.stringify(classes));
    for (const m of j.members) assert.deepEqual(Object.keys(m).sort(), ["class", "dispatchId", "evidence", "next"], "no per-file list in the receipt");
    assert.match(byId(j, "SF").next, /goldfish-host-commit-recover\.mjs.* plan /u);
    assert.match(byId(j, "RUN").next, /wait-host-commit\.mjs/u);
    assert.match(byId(j, "NI").next, /agy-native-integrate\.mjs.* plan .*--branch subagent-ni/u);
    assert.equal(result.stdout.trim().split("\n").filter((line) => /^\s*\{"dispatchId":/u.test(line)).length, ids.length, "one line per member");
  } finally { cleanup(root); }
});

test("precedence and staleness: a recovered stop failure is already-landed; a stop outcome of an earlier attempt never earns host-observed", () => {
  const { root, base } = fixture(["A", "B", "C", "D"]);
  try {
    for (const id of ["A", "B", "C"]) briefing(root, base, id);
    // A: failed stop, then recovered by the orchestrator: the landed commit wins over the old failure.
    outcome(root, "A", "recovery-required", "NGHF-FIXTURE-CODE");
    landCommit(root, "A");
    // B: an outcome whose commit is not after the candidate (a reused id): no host observation, and nothing landed.
    outcome(root, "B", "authored-commit-recorded", "NGHF-AUTHORED-RECORD-VERIFIED", base);
    // C: outcome older than the pending state of the new attempt: the new attempt is still running.
    outcome(root, "C", "recovery-required", "NGHF-OLD", null, () => new Date(Date.now() - 3_600_000));
    pending(root, base, "C");
    // D: an Antigravity branch whose result was already taken over and committed: already-landed, not a second take-over (which would refuse AGYI-NO-COMMITS).
    briefing(root, base, "D", { runner: "antigravity" });
    git(root, "branch", "subagent-d", landCommit(root, "D"));
    manifest(root, ["A", "B", "C", { dispatchId: "D", briefing: "scratch/briefing-D.md", branch: "subagent-d" }]);
    const j = plan(root).json;
    assert.deepEqual([byId(j, "D").class, byId(j, "D").evidence], ["already-landed", "none"]);
    assert.deepEqual([byId(j, "A").class, byId(j, "A").evidence], ["already-landed", "none"]);
    assert.deepEqual([byId(j, "B").class, byId(j, "B").evidence], ["unknown", "none"]);
    assert.deepEqual([byId(j, "C").class, byId(j, "C").evidence], ["still-running", "none"]);
  } finally { cleanup(root); }
});

test("refusals: a staged index, foreign dirt on a landed member's path, an overlapping running scope; own result and disjoint scopes do not refuse", () => {
  const { root, base } = fixture(["A", "B", "OTHER"]);
  try {
    for (const id of ["A", "B", "OTHER"]) briefing(root, base, id);
    landCommit(root, "A");
    outcome(root, "B", "recovery-required", "NGHF-FIXTURE-CODE");
    write(root, "allowed/B.txt", "its own result\n");
    manifest(root, ["A", "B"]);
    assert.deepEqual(plan(root).json.refusals, [], "the result of a stop-failed member in the tree is not foreign");
    // staged index
    write(root, "other.txt", "staged\n");
    git(root, "add", "--", "other.txt");
    let r = plan(root);
    assert.equal(r.status, 2);
    assert.deepEqual(r.json.refusals.map((x) => x.code), ["LW-STAGED"]);
    git(root, "restore", "--staged", "--", "other.txt");
    git(root, "checkout", "--", "other.txt");
    // foreign dirt on the already-landed member's path
    write(root, "allowed/A.txt", "someone else edited it\n");
    r = plan(root);
    assert.equal(r.status, 2);
    assert.deepEqual(r.json.refusals.map((x) => [x.code, x.dispatchId]), [["LW-FOREIGN-DIRT", "A"]]);
    git(root, "checkout", "--", "allowed/A.txt");
    // a running dispatch outside the wave: disjoint scope passes, overlapping scope (a directory entry holding a member path) refuses
    pending(root, base, "OTHER", { paths: ["elsewhere/y.txt"] });
    assert.deepEqual(plan(root).json.refusals, []);
    pending(root, base, "OTHER", { paths: ["allowed"] });
    r = plan(root);
    assert.equal(r.status, 2);
    assert.deepEqual(r.json.refusals.map((x) => [x.code, x.dispatchId]), [["LW-RUNNING-SCOPE-OVERLAP", "B"]], "only a member that still has to land (B) is disturbed; the landed A is not");
  } finally { cleanup(root); }
});

test("a running member never refuses itself, and an overlapping running member of the wave is reported as still-running", () => {
  const { root, base } = fixture(["A", "B"]);
  try {
    for (const id of ["A", "B"]) briefing(root, base, id, { paths: ["allowed"] });
    pending(root, base, "A", { paths: ["allowed"] });
    pending(root, base, "B", { paths: ["allowed"] });
    manifest(root, ["A", "B"]);
    const r = plan(root);
    assert.equal(r.status, 0, r.stdout);
    assert.deepEqual(r.json.members.map((m) => m.class), ["still-running", "still-running"]);
  } finally { cleanup(root); }
});

test("waveSha256: stable across runs, sensitive to HEAD, order, each briefing, each hand-back and each branch tip", () => {
  const { root, base } = fixture(["A", "B"]);
  try {
    for (const id of ["A", "B"]) briefing(root, base, id);
    const current = git(root, "rev-parse", "--abbrev-ref", "HEAD");
    git(root, "branch", "subagent-b", base);
    const withBranch = (branch) => manifest(root, ["A", { dispatchId: "B", briefing: "scratch/briefing-B.md", handback: "scratch/handback-B.txt", branch }]);
    withBranch("subagent-b");
    const first = plan(root).json.waveSha256;
    assert.equal(plan(root).json.waveSha256, first, "stable");
    const seen = new Set([first]);
    const changed = (label, mutate, restore) => {
      mutate();
      const digest = plan(root).json.waveSha256;
      assert.ok(!seen.has(digest), `${label} must change the digest`);
      seen.add(digest);
      restore();
      assert.equal(plan(root).json.waveSha256, first, `${label} restored`);
    };
    const text = (rel) => readFileSync(join(root, rel), "utf8");
    changed("briefing of A", () => write(root, "scratch/briefing-A.md", `${text("scratch/briefing-A.md")}more\n`), () => briefing(root, base, "A"));
    changed("hand-back of B", () => write(root, "scratch/handback-B.txt", "different\n"), () => write(root, "scratch/handback-B.txt", "Delivered B.\n"));
    changed("order", () => manifest(root, [{ dispatchId: "B", briefing: "scratch/briefing-B.md", handback: "scratch/handback-B.txt", branch: "subagent-b" }, "A"]), () => withBranch("subagent-b"));
    changed("allowed paths of A", () => briefing(root, base, "A", { paths: ["allowed/A.txt", "allowed/B.txt"] }), () => briefing(root, base, "A"));
    changed("branch tip", () => { git(root, "checkout", "-q", "subagent-b"); landCommit(root, "B"); git(root, "checkout", "-q", current); }, () => git(root, "branch", "-f", "subagent-b", base));
    changed("no hand-back for B", () => manifest(root, ["A", { dispatchId: "B", briefing: "scratch/briefing-B.md", branch: "subagent-b" }]), () => withBranch("subagent-b"));
    changed("HEAD", () => landCommit(root, "elsewhere", "other.txt"), () => git(root, "reset", "-q", "--hard", base));
  } finally { cleanup(root); }
});

test("the pure digest: HEAD and every member field of the ordered tuples move it", async () => {
  const { waveDigest } = await import("./land-wave.mjs");
  const member = { dispatchId: "A", tip: null, briefingSha256: "b".repeat(64), handbackSha256: null, allowedPaths: ["x"] };
  const base = waveDigest({ head: "h", members: [member] });
  assert.equal(waveDigest({ head: "h", members: [{ ...member }] }), base);
  for (const [name, value] of [["head", null], ["dispatchId", "B"], ["tip", "t"], ["briefingSha256", "c".repeat(64)], ["handbackSha256", "d".repeat(64)], ["allowedPaths", ["y"]]]) {
    const candidate = name === "head" ? waveDigest({ head: "g", members: [member] }) : waveDigest({ head: "h", members: [{ ...member, [name]: value }] });
    assert.notEqual(candidate, base, name);
  }
});

test("input defects: a bad manifest, a missing briefing, a dispatch id that differs from its briefing, a path outside scratch/ are refused by name", () => {
  const { root, base } = fixture(["A"]);
  try {
    briefing(root, base, "A");
    write(root, "scratch/wave.json", "{not json");
    assert.equal(plan(root).json.refusals[0].code, "LW-MANIFEST-INVALID");
    write(root, "scratch/wave.json", JSON.stringify({ schema: "pipeline.land-wave-manifest.v1", members: [{ dispatchId: "A", briefing: "scratch/nope.md" }] }));
    assert.deepEqual(plan(root).json.refusals.map((x) => x.code), ["LW-INPUT-UNREADABLE"]);
    assert.equal(plan(root).json.members[0].class, "unknown");
    write(root, "scratch/wave.json", JSON.stringify({ schema: "pipeline.land-wave-manifest.v1", members: [{ dispatchId: "Z", briefing: "scratch/briefing-A.md" }] }));
    assert.deepEqual(plan(root).json.refusals.map((x) => x.code), ["LW-DISPATCH-MISMATCH"]);
    write(root, "scratch/wave.json", JSON.stringify({ schema: "pipeline.land-wave-manifest.v1", members: [{ dispatchId: "A", briefing: "other.txt" }] }));
    assert.deepEqual(plan(root).json.refusals.map((x) => x.code), ["LW-INPUT-UNREADABLE"]);
    write(root, "scratch/wave.json", JSON.stringify({ schema: "pipeline.land-wave-manifest.v1", members: [{ dispatchId: "A", briefing: "scratch/briefing-A.md" }, { dispatchId: "A", briefing: "scratch/briefing-A.md" }] }));
    assert.equal(plan(root).json.refusals[0].code, "LW-MANIFEST-INVALID");
  } finally { cleanup(root); }
});

// ---- C70-J: `apply` (AC-264). Real repositories; every landing is made by the re-used recover / integrate functions. ----
const applyWave = (root, digest = plan(root).json.waveSha256) => {
  const r = spawnSync(process.execPath, [script, "apply", "--root", root, "--wave", "scratch/wave.json", "--expect-sha256", digest], { cwd: root, encoding: "utf8" });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* asserted by callers */ }
  return { status: r.status, json, stdout: r.stdout, stderr: r.stderr };
};
const commitsSince = (root, base) => Number(git(root, "rev-list", "--count", `${base}..HEAD`));
const subjects = (root, base) => git(root, "log", "--format=%B", `${base}..HEAD`);
const records = (root) => { try { return readdirSync(join(root, "evidence")).filter((n) => /^dispatch-record-.*\.json$/u.test(n)); } catch { return []; } };
const record = (root, id) => JSON.parse(readFileSync(join(root, "evidence", `dispatch-record-${id}.json`), "utf8"));
/** Nothing a landing writes may claim host observation: every record on disk is orchestrator-attested and says hostObserved false. */
const assertOnlyAttested = (root) => {
  for (const name of records(root)) {
    const text = readFileSync(join(root, "evidence", name), "utf8");
    assert.equal(JSON.parse(text).attestation?.assurance, "orchestrator-attested", name);
    assert.doesNotMatch(text, /"hostObserved":\s*true|host-observed/u, name);
  }
};
/** One member of each landing kind: host-committed, a checkpoint with a record route, a stop-failed one without hand-back, an already-landed one. */
function mixedWave() {
  const f = fixture(["HC", "CP", "SF", "LD"]);
  const { root, base } = f;
  for (const id of ["HC", "CP", "SF", "LD"]) briefing(root, base, id);
  const hc = landCommit(root, "HC");
  outcome(root, "HC", "authored-commit-recorded", "NGHF-AUTHORED-RECORD-VERIFIED", hc);
  landCommit(root, "LD");
  outcome(root, "CP", "checkpoint-recorded", "NGHF-CHECKPOINT");
  write(root, "allowed/CP.txt", "result of CP\n");
  outcome(root, "SF", "recovery-required", "NGHF-FIXTURE-CODE");
  write(root, "allowed/SF.txt", "result of SF\n");
  manifest(root, ["HC", "CP", { dispatchId: "SF", briefing: "scratch/briefing-SF.md" }, "LD"]);
  return { ...f, hc };
}
const line = (json, id) => json.members.find((m) => m.dispatchId === id);

test("apply: a digest that differs from the recomputed plan is refused LW-WAVE-DRIFT and nothing is written; a missing or malformed digest is a usage error", () => {
  const { root } = mixedWave();
  try {
    const before = snapshot(root);
    const r = applyWave(root, "0".repeat(64));
    assert.equal(r.status, 2, r.stdout);
    assert.equal(r.json.schema, "pipeline.land-wave.v1");
    assert.equal(r.json.status, "refused");
    assert.deepEqual(r.json.refusals.map((x) => x.code), ["LW-WAVE-DRIFT"]);
    assert.deepEqual(r.json.members, []);
    assert.equal(snapshot(root), before, "a refused apply writes nothing: no file, ref or status change");
    const bad = spawnSync(process.execPath, [script, "apply", "--root", root, "--wave", "scratch/wave.json", "--expect-sha256", "nothex"], { encoding: "utf8" });
    assert.equal(bad.status, 2);
    assert.equal(JSON.parse(bad.stdout).status, "usage");
    const stale = plan(root).json.waveSha256;
    landCommit(root, "elsewhere", "other.txt"); // HEAD moves between plan and apply
    assert.deepEqual(applyWave(root, stale).json.refusals.map((x) => x.code), ["LW-WAVE-DRIFT"]);
    // a staged index is a wave-wide refusal of the plan: apply lands nothing even with the matching digest
    write(root, "other.txt", "staged\n");
    git(root, "add", "--", "other.txt");
    const head = git(root, "rev-parse", "HEAD"), staged = applyWave(root);
    assert.equal(staged.status, 2);
    assert.deepEqual(staged.json.refusals.map((x) => x.code), ["LW-STAGED"]);
    assert.deepEqual(staged.json.members, []);
    assert.equal(git(root, "rev-parse", "HEAD"), head);
  } finally { cleanup(root); }
});

test("apply: a commit that landed but whose record failed is reported landed with the record code (never as refused and uncommitted), and the run is partial", () => {
  const { root, base } = fixture(["KEEP", "PATCH"]);
  try {
    for (const id of ["KEEP", "PATCH"]) briefing(root, base, id, { runner: "antigravity" });
    const current = git(root, "rev-parse", "--abbrev-ref", "HEAD");
    git(root, "checkout", "-q", "-b", "subagent-patch", base);
    write(root, "allowed/PATCH.txt", "result of PATCH\n");
    git(root, "add", "--", "allowed/PATCH.txt");
    git(root, "commit", "-q", "-m", "untrailed child commit");
    git(root, "checkout", "-q", "-b", "subagent-keep", base);
    landCommit(root, "KEEP");
    git(root, "checkout", "-q", current);
    rmSync(join(root, "evidence"), { recursive: true, force: true }); // the record writer refuses a repository without the folder
    manifest(root, [{ dispatchId: "PATCH", briefing: "scratch/briefing-PATCH.md", handback: "scratch/handback-PATCH.txt", branch: "subagent-patch" },
      { dispatchId: "KEEP", briefing: "scratch/briefing-KEEP.md", handback: "scratch/handback-KEEP.txt", branch: "subagent-keep" }]);
    const r = applyWave(root);
    assert.equal(commitsSince(root, base), 2, "both commits exist");
    assert.equal(r.status, 2, "a failed record is open work");
    assert.equal(r.json.status, "partial", r.stdout);
    assert.deepEqual(r.json.members.map((m) => [m.dispatchId, m.result, m.code, m.evidence]), [["PATCH", "landed", "GHCR-RECORD-FAILED", "none"], ["KEEP", "landed", "LW-RECORD-FAILED", "none"]], r.stdout);
    assert.ok(r.json.members.every((m) => /^[a-f0-9]{40}$/u.test(m.commit)), "each landed member names its commit");
    assert.deepEqual(r.json.kill.map((k) => k.dispatchId), ["PATCH", "KEEP"]);
    assert.equal(r.json.stop, null, "a failed record does not stop the loop");
  } finally { cleanup(root); }
});

test("apply: a mixed wave (host-committed, recover with a record, recover without one, already-landed) lands serially, labels evidence, writes no host-observed record and runs neither heal nor the pipeline-owned commit", () => {
  const { root, base } = mixedWave();
  try {
    const r = applyWave(root);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const j = r.json;
    assert.equal(j.schema, "pipeline.land-wave.v1");
    assert.equal(j.status, "landed");
    assert.equal(j.stop, null);
    assert.deepEqual(j.members.map((m) => [m.dispatchId, m.class, m.result, m.evidence]), [["HC", "host-committed", "already-landed", "host-observed"],
      ["CP", "checkpoint", "landed", "attested"], ["SF", "stop-failed", "landed", "none"], ["LD", "already-landed", "already-landed", "none"]], r.stdout);
    for (const id of ["CP", "SF"]) assert.match(line(j, id).commit, /^[a-f0-9]{40}$/u);
    for (const m of j.members) assert.ok(!("paths" in m) && !("files" in m), "no per-file list in the receipt");
    assert.equal(r.stdout.trim().split("\n").filter((l) => /^\s*\{"dispatchId":/u.test(l)).length, 4, "one line per member");
    assert.equal(commitsSince(root, base), 4, "the host commit and the landed one plus exactly the two landings; no other commit (no pipeline-owned commit)");
    assert.match(subjects(root, base), /Dispatch: CP \(goldfish\)/u);
    assert.match(subjects(root, base), /Dispatch: SF \(goldfish\)/u);
    assert.equal(git(root, "log", "-1", "--format=%H"), line(j, "SF").commit, "landing order is manifest order");
    assert.deepEqual(records(root), ["dispatch-record-CP.json"], "only the member with a hand-back got a record, and none for the host-committed one");
    assert.equal(record(root, "CP").attestation.assurance, "orchestrator-attested");
    assertOnlyAttested(root);
    assert.equal(git(root, "status", "--porcelain", "--", "allowed", "other.txt"), "", "the members' results are committed");
    // C72 W2-S1 (C20, restated: the apply retires the settled pending states itself instead of printing the heal): the receipt carries the heal result, and the heal command
    // is printed only when that run did not finish.
    assert.ok(j.heal !== null && typeof j.heal === "object" && Number.isInteger(j.heal.exit), JSON.stringify(j.heal));
    assert.equal(j.next.some((n) => /routine-repair\.mjs run heal --root /u.test(n)), j.heal.exit !== 0, JSON.stringify([j.heal, j.next]));
    assert.ok(j.next.some((n) => /commit-pipeline-owned\.mjs --root \S+ --agent/u.test(n)), JSON.stringify(j.next));
    assert.deepEqual(j.kill, []);
    assert.ok(existsSync(join(root, ".git", "agent-pipeline", "routine-repair-ledger.jsonl")), "heal ran in this process: the ledger holds its line");
  } finally { cleanup(root); }
});

test("apply: a repeat run of the same manifest lands nothing and reports every member already-landed (a stale digest is drift)", () => {
  const { root } = mixedWave();
  try {
    const first = applyWave(root);
    assert.equal(first.status, 0, first.stdout);
    const head = git(root, "rev-parse", "HEAD");
    assert.deepEqual(applyWave(root, plan(root).json.waveSha256 === first.json.waveSha256 ? "1".repeat(64) : first.json.waveSha256).json.refusals.map((x) => x.code), ["LW-WAVE-DRIFT"], "HEAD moved, so the old digest is stale");
    const before = snapshot(root);
    const second = applyWave(root);
    assert.equal(second.status, 0, second.stdout);
    assert.equal(second.json.status, "landed");
    assert.deepEqual(second.json.members.map((m) => [m.dispatchId, m.result]), [["HC", "already-landed"], ["CP", "already-landed"], ["SF", "already-landed"], ["LD", "already-landed"]]);
    assert.ok(second.json.members.every((m) => m.commit === undefined || /^[a-f0-9]{40}$/u.test(m.commit)));
    assert.equal(git(root, "rev-parse", "HEAD"), head);
    assert.equal(snapshot(root), before, "the repeat writes nothing");
  } finally { cleanup(root); }
});

test("apply: a refused member is reported with its code and skipped; the members around it still land", () => {
  const { root, base } = fixture(["A", "B", "C", "D"]);
  try {
    for (const id of ["A", "B", "C", "D"]) briefing(root, base, id);
    for (const id of ["A", "C"]) { outcome(root, id, "recovery-required", "NGHF-FIXTURE-CODE"); write(root, `allowed/${id}.txt`, `result of ${id}\n`); }
    outcome(root, "B", "recovery-required", "NGHF-FIXTURE-CODE"); // stop-failed with nothing in the tree: the recover plan refuses GHCR-NO-CHANGES
    landCommit(root, "D");
    write(root, "allowed/D.txt", "foreign edit on a landed member's path\n"); // plan refuses LW-FOREIGN-DIRT for D
    manifest(root, ["A", "B", "C", "D"]);
    const r = applyWave(root);
    assert.equal(r.status, 2, r.stdout);
    assert.equal(r.json.status, "partial");
    assert.deepEqual(r.json.members.map((m) => [m.dispatchId, m.result, m.code ?? null]), [["A", "landed", null], ["B", "refused", "GHCR-NO-CHANGES"], ["C", "landed", null], ["D", "refused", "LW-FOREIGN-DIRT"]], r.stdout);
    assert.equal(commitsSince(root, base), 3, "D's own commit plus the landings of A and C");
    assert.equal(readFileSync(join(root, "allowed/D.txt"), "utf8"), "foreign edit on a landed member's path\n", "a refused member's tree is untouched");
  } finally { cleanup(root); }
});

test("apply: new foreign dirt after a landing stops the loop with LW-NEW-FOREIGN-DIRT; later members are reported skipped and nothing more lands", () => {
  const { root, base } = fixture(["A", "B"]);
  try {
    for (const id of ["A", "B"]) { briefing(root, base, id); outcome(root, id, "recovery-required", "NGHF-FIXTURE-CODE"); write(root, `allowed/${id}.txt`, `result of ${id}\n`); }
    writeFileSync(join(root, ".git", "hooks", "post-commit"), "#!/bin/sh\nif git log -1 --format=%s | grep -q 'land A '; then echo foreign > rogue.txt; fi\n", { mode: 0o755 });
    manifest(root, ["A", "B"]);
    const r = applyWave(root);
    assert.equal(r.status, 2, r.stdout);
    assert.equal(r.json.status, "stopped");
    assert.equal(r.json.stop.code, "LW-NEW-FOREIGN-DIRT");
    assert.match(r.json.stop.message, /rogue\.txt/u);
    assert.deepEqual(r.json.members.map((m) => [m.dispatchId, m.result, m.code ?? null]), [["A", "landed", null], ["B", "skipped", "LW-STOPPED"]]);
    assert.equal(commitsSince(root, base), 1, "only A landed");
    assert.equal(readFileSync(join(root, "allowed/B.txt"), "utf8"), "result of B\n", "B's result is still in the tree, waiting");
  } finally { cleanup(root); }
});

test("apply: a still-running or unknown member is skipped and reported; a running member never blocks the others", () => {
  const { root, base } = fixture(["A", "RUN", "UNK"]);
  try {
    for (const id of ["A", "RUN", "UNK"]) briefing(root, base, id);
    outcome(root, "A", "recovery-required", "NGHF-FIXTURE-CODE");
    write(root, "allowed/A.txt", "result of A\n");
    pending(root, base, "RUN");
    manifest(root, ["A", "RUN", "UNK"]);
    const r = applyWave(root);
    assert.deepEqual(r.json.members.map((m) => [m.dispatchId, m.class, m.result]), [["A", "stop-failed", "landed"], ["RUN", "still-running", "skipped"], ["UNK", "unknown", "skipped"]], r.stdout);
    assert.equal(r.json.status, "partial");
    assert.equal(commitsSince(root, base), 1);
  } finally { cleanup(root); }
});

test("apply: an Antigravity branch that left its scope is refused with the integrate code and skipped; the next member still lands and nothing is written for the refused one", () => {
  const { root, base } = fixture(["BAD", "OK"]);
  try {
    for (const id of ["BAD", "OK"]) briefing(root, base, id, { runner: "antigravity" });
    const current = git(root, "rev-parse", "--abbrev-ref", "HEAD");
    git(root, "checkout", "-q", "-b", "subagent-bad", base);
    write(root, "allowed/BAD.txt", "inside\n");
    write(root, "other.txt", "outside the briefed scope\n");
    git(root, "add", "--", "allowed/BAD.txt", "other.txt");
    git(root, "commit", "-q", "-m", "feat: BAD", "-m", "AI-Assisted: true\nDispatch: BAD (goldfish)");
    git(root, "checkout", "-q", "-b", "subagent-ok", base);
    landCommit(root, "OK");
    git(root, "checkout", "-q", current);
    manifest(root, [{ dispatchId: "BAD", briefing: "scratch/briefing-BAD.md", branch: "subagent-bad" }, { dispatchId: "OK", briefing: "scratch/briefing-OK.md", branch: "subagent-ok" }]);
    const r = applyWave(root);
    assert.equal(r.status, 2, r.stdout);
    assert.deepEqual(r.json.members.map((m) => [m.dispatchId, m.result, m.code ?? null]), [["BAD", "refused", "AGYI-PATH-OUTSIDE-ALLOWED"], ["OK", "landed", null]], r.stdout);
    assert.equal(commitsSince(root, base), 1);
    assert.equal(readFileSync(join(root, "other.txt"), "utf8"), "one\n", "the refused branch changed nothing in the tree");
    assert.deepEqual(r.json.kill.map((k) => k.dispatchId), ["OK"], "only a landed child is listed for the kill");
  } finally { cleanup(root); }
});

test("apply: Antigravity branches land through the integrate functions (authorship kept, or the patch route with the record), repeat as already-landed, and their kill ids are printed", () => {
  const { root, base } = fixture(["CP", "KEEP", "PATCH"]);
  try {
    for (const id of ["CP", "KEEP", "PATCH"]) briefing(root, base, id, id === "CP" ? {} : { runner: "antigravity" });
    outcome(root, "CP", "checkpoint-recorded", "NGHF-CHECKPOINT");
    write(root, "allowed/CP.txt", "result of CP\n");
    const current = git(root, "rev-parse", "--abbrev-ref", "HEAD");
    git(root, "checkout", "-q", "-b", "subagent-keep", base);
    landCommit(root, "KEEP");
    git(root, "checkout", "-q", "-b", "subagent-patch", base);
    write(root, "allowed/PATCH.txt", "result of PATCH\n");
    git(root, "add", "--", "allowed/PATCH.txt");
    git(root, "commit", "-q", "-m", "untrailed child commit");
    git(root, "checkout", "-q", current);
    manifest(root, ["CP", { dispatchId: "KEEP", briefing: "scratch/briefing-KEEP.md", handback: "scratch/handback-KEEP.txt", branch: "subagent-keep" },
      { dispatchId: "PATCH", briefing: "scratch/briefing-PATCH.md", handback: "scratch/handback-PATCH.txt", branch: "subagent-patch" }]);
    assert.deepEqual(plan(root).json.members.map((m) => m.class), ["checkpoint", "needs-integrate", "needs-integrate"]);
    const r = applyWave(root);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(r.json.members.map((m) => [m.dispatchId, m.result, m.evidence]), [["CP", "landed", "attested"], ["KEEP", "landed", "attested"], ["PATCH", "landed", "attested"]], r.stdout);
    assert.equal(commitsSince(root, base), 3);
    assert.match(subjects(root, base), /Dispatch: KEEP \(goldfish\)/u);
    assert.match(subjects(root, base), /Dispatch: PATCH \(goldfish\)/u);
    assert.deepEqual(records(root).sort(), ["dispatch-record-CP.json", "dispatch-record-KEEP.json", "dispatch-record-PATCH.json"]);
    assertOnlyAttested(root);
    assert.deepEqual(r.json.kill.map((k) => [k.dispatchId, k.branch]), [["KEEP", "subagent-keep"], ["PATCH", "subagent-patch"]]);
    assert.ok(r.json.next.some((n) => /manage_subagents/u.test(n) && /subagent-keep/u.test(n) && /subagent-patch/u.test(n)), JSON.stringify(r.json.next));
    const again = applyWave(root);
    assert.equal(again.status, 0, again.stdout);
    assert.deepEqual(again.json.members.map((m) => m.result), ["already-landed", "already-landed", "already-landed"]);
    assert.equal(commitsSince(root, base), 3, "the repeat lands nothing");
  } finally { cleanup(root); }
});

// C72 W1-B (C43): a caller who types --manifest (the word the help calls the file) is told the flag is --wave and what it takes.
test("C72 W1-B: --manifest is refused naming --wave <manifest file>, and the missing --wave is not reported twice", async () => {
  const { parseArgs } = await import("./land-wave.mjs");
  const parsed = parseArgs(["plan", "--root", "r", "--manifest", "scratch/w.json"]);
  assert.ok(Array.isArray(parsed.errors), "refused");
  assert.ok(parsed.errors.some((error) => /--manifest/u.test(error) && /--wave <manifest file>/u.test(error)), parsed.errors.join("; "));
  assert.equal(parseArgs(["plan", "--root", "r", "--wave", "scratch/w.json"]).wave, "scratch/w.json", "the working spelling is unchanged");
});

// C72 W4-S3 item 7a (AC-264 fresh bounded attempt): a stop that did not commit keeps the child's hand-back in its stop-failure record; a member the manifest gives no hand-back path
// lands through the record route from that text. Nothing new is stored: the text comes from the record the stop already wrote.
const diagnosticsDir = (root) => join(commonDir(root), "agent-pipeline", "run", "native-goldfish-host-diagnostics");
const stopFailureRecord = (root, id, extra = {}, name = `stop-failure-${"a".repeat(32)}.json`) => {
  mkdirSync(diagnosticsDir(root), { recursive: true });
  writeFileSync(join(diagnosticsDir(root), name), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-stop-failure.v1", dispatchId: id, toolUseId: "t", status: "recovery-required",
    code: "NATIVE-HOST-COMMIT-PATH-MISMATCH", stage: null, reason: null, commit: null, observedAt: new Date().toISOString(), ...extra })}\n`);
};
function recordedHandbackWave() {
  const f = fixture(["RH"]);
  briefing(f.root, f.base, "RH");
  const text = readFileSync(join(f.root, "scratch/handback-RH.txt"), "utf8");
  rmSync(join(f.root, "scratch/handback-RH.txt"));
  outcome(f.root, "RH", "recovery-required", "NGHF-FIXTURE-CODE");
  write(f.root, "allowed/RH.txt", "result of RH\n");
  manifest(f.root, [{ dispatchId: "RH", briefing: "scratch/briefing-RH.md" }]);
  return { ...f, text };
}

test("C72 W4-S3 7a: plan reads the recorded hand-back of a stop-failed member with no manifest path (digest-bound, nothing written); a record of another dispatch, a non-text value or no record changes nothing", () => {
  const { root, text } = recordedHandbackWave();
  try {
    const bare = plan(root);
    assert.equal(bare.json.status, "ready", bare.stdout);
    assert.doesNotMatch(byId(bare.json, "RH").next, /--handback/u, "no recorded hand-back: the plan is as before");
    stopFailureRecord(root, "SOMEONE-ELSE", { handback: text });
    stopFailureRecord(root, "RH", { handback: 42 }, `stop-failure-${"b".repeat(32)}.json`);
    assert.equal(plan(root).json.waveSha256, bare.json.waveSha256, "a foreign or non-text record changes nothing");
    stopFailureRecord(root, "RH", { handback: text }, `stop-failure-${"c".repeat(32)}.json`);
    const before = snapshot(root);
    const read = plan(root);
    assert.equal(snapshot(root), before, "plan writes nothing, not even the hand-back file");
    assert.equal(read.json.status, "ready", read.stdout);
    assert.equal(byId(read.json, "RH").class, "stop-failed");
    assert.match(byId(read.json, "RH").next, /--briefing scratch\/briefing-RH\.md --handback scratch\/handback-RH\.txt/u);
    assert.notEqual(read.json.waveSha256, bare.json.waveSha256, "the recorded text is bound by the wave digest");
    stopFailureRecord(root, "RH", { handback: `${text}more\n` }, `stop-failure-${"c".repeat(32)}.json`);
    assert.notEqual(plan(root).json.waveSha256, read.json.waveSha256, "another text, another digest");
  } finally { cleanup(root); }
});

test("C72 W4-S3 7a: apply lands that member through the record route from the recorded hand-back and writes the file the recovery route reads; an existing file with other bytes is refused", () => {
  const { root, base, text } = recordedHandbackWave();
  try {
    stopFailureRecord(root, "RH", { handback: text });
    const r = applyWave(root);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(r.json.members.map((m) => [m.dispatchId, m.class, m.result, m.evidence]), [["RH", "stop-failed", "landed", "attested"]], r.stdout);
    assert.equal(readFileSync(join(root, "scratch/handback-RH.txt"), "utf8"), text);
    assert.equal(commitsSince(root, base), 1);
    assert.equal(record(root, "RH").attestation.assurance, "orchestrator-attested");
  } finally { cleanup(root); }
  const other = recordedHandbackWave();
  try {
    stopFailureRecord(other.root, "RH", { handback: other.text });
    write(other.root, "scratch/handback-RH.txt", "some other text\n");
    const r = applyWave(other.root);
    assert.equal(r.status, 2, r.stdout);
    assert.equal(r.json.members[0].result, "refused");
    assert.equal(r.json.members[0].code, "LW-HANDBACK-FILE-DIFFERS");
    assert.equal(commitsSince(other.root, other.base), 0, "nothing landed");
    assert.equal(readFileSync(join(other.root, "scratch/handback-RH.txt"), "utf8"), "some other text\n", "the file is never overwritten");
  } finally { cleanup(other.root); }
});

// C72 W5-B item 7a, the checkpoint half (AC-264 closest accepted criterion): a checkpoint writes no stop-failure record, so its hand-back is read from the existing stop-outcome record, exactly as W4-S3 reads the stop-failure record.
const contract = (id, report = "Budget reached; the change is in the working tree.") => JSON.stringify({ schema: NATIVE_GOLDFISH_RETURN_SCHEMA, dispatchId: id, candidateCommit: "c".repeat(40), outcome: "checkpoint", report, changedPaths: [`allowed/${id}.txt`] });
const checkpointOutcome = (root, id, handback) => writeNativeGoldfishStopOutcome({ commonDir: commonDir(root), dispatchId: id, result: { status: "checkpoint-recorded", code: "NGHF-CHECKPOINT-RESERVATION-LIVE" }, message: "fixture", handback });
function checkpointHandbackWave() {
  const f = fixture(["CH"]);
  briefing(f.root, f.base, "CH");
  rmSync(join(f.root, "scratch/handback-CH.txt"));
  write(f.root, "allowed/CH.txt", "result of CH\n");
  manifest(f.root, [{ dispatchId: "CH", briefing: "scratch/briefing-CH.md" }]);
  return { ...f, text: contract("CH") };
}

test("C72 W5-B 7a: plan reads the hand-back a checkpoint kept in its stop-outcome record (digest-bound, nothing written); without one the checkpoint line is byte-identical", () => {
  const { root, text } = checkpointHandbackWave();
  try {
    checkpointOutcome(root, "CH", undefined);
    const bare = plan(root);
    assert.equal(bare.json.status, "ready", bare.stdout);
    assert.equal(byId(bare.json, "CH").class, "checkpoint");
    assert.doesNotMatch(byId(bare.json, "CH").next, /--handback/u, "no recorded hand-back: the plan is as before");
    checkpointOutcome(root, "CH", contract("SOMEONE-ELSE"));
    assert.equal(plan(root).json.waveSha256, bare.json.waveSha256, "a contract naming another dispatch is never stored, so nothing changes");
    checkpointOutcome(root, "CH", text);
    const before = snapshot(root);
    const read = plan(root);
    assert.equal(snapshot(root), before, "plan writes nothing, not even the hand-back file");
    assert.equal(byId(read.json, "CH").class, "checkpoint");
    assert.match(byId(read.json, "CH").next, /--briefing scratch\/briefing-CH\.md --handback scratch\/handback-CH\.txt/u);
    assert.notEqual(read.json.waveSha256, bare.json.waveSha256, "the recorded text is bound by the wave digest");
    checkpointOutcome(root, "CH", contract("CH", "Another checkpoint text."));
    assert.notEqual(plan(root).json.waveSha256, read.json.waveSha256, "another text, another digest");
  } finally { cleanup(root); }
});

test("C72 W5-B 7a: apply lands a checkpoint member through the record route from the recorded hand-back and writes the file the recovery route reads; a file with other bytes is refused and kept", () => {
  const { root, base, text } = checkpointHandbackWave();
  try {
    checkpointOutcome(root, "CH", text);
    const r = applyWave(root);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(r.json.members.map((m) => [m.dispatchId, m.class, m.result]), [["CH", "checkpoint", "landed"]], r.stdout);
    assert.equal(readFileSync(join(root, "scratch/handback-CH.txt"), "utf8"), text);
    assert.equal(commitsSince(root, base), 1);
    assert.equal(record(root, "CH").attestation.assurance, "orchestrator-attested");
  } finally { cleanup(root); }
  const other = checkpointHandbackWave();
  try {
    checkpointOutcome(other.root, "CH", other.text);
    write(other.root, "scratch/handback-CH.txt", "some other text\n");
    const r = applyWave(other.root);
    assert.equal(r.status, 2, r.stdout);
    assert.equal(r.json.members[0].code, "LW-HANDBACK-FILE-DIFFERS");
    assert.equal(commitsSince(other.root, other.base), 0, "nothing landed");
    assert.equal(readFileSync(join(other.root, "scratch/handback-CH.txt"), "utf8"), "some other text\n", "the file is never overwritten");
  } finally { cleanup(other.root); }
});

// C73 S7 item 2 (AC-264 closest accepted criterion, Spec unchanged): `--dispatch <id>` (repeatable, landing order = argument order) is the alternative to `--wave <file>`. The briefing of a
// member is IDENTIFIED by its own host-commit block (no path is recorded for a Claude or Antigravity dispatch): a file under scratch/ named briefing-<id>.md or <name>.briefing.md whose block
// names the id and, where a pending state still binds the id, agrees with that binding's candidate and allowed paths. The wave digest is unchanged.
const dispatchRun = (root, verb, ids, extra = []) => {
  const r = spawnSync(process.execPath, [script, verb, "--root", root, ...ids.flatMap((id) => ["--dispatch", id]), ...extra], { cwd: root, encoding: "utf8" });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* asserted by callers */ }
  return { status: r.status, json, stdout: r.stdout, stderr: r.stderr };
};
const dispatchPlan = (root, ...ids) => dispatchRun(root, "plan", ids);
const dispatchApply = (root, ids, digest = dispatchPlan(root, ...ids).json.waveSha256) => dispatchRun(root, "apply", ids, ["--expect-sha256", digest]);
/** A checkpoint member (its result sits in the tree; its hand-back is the one its checkpoint recorded, as the derived members name no path) and an already-landed one, each with the conventional briefing file. */
function dispatchWave() {
  const f = fixture(["CP", "LD"]);
  for (const id of ["CP", "LD"]) { briefing(f.root, f.base, id); rmSync(join(f.root, `scratch/handback-${id}.txt`)); }
  checkpointOutcome(f.root, "CP", contract("CP"));
  write(f.root, "allowed/CP.txt", "result of CP\n");
  landCommit(f.root, "LD");
  return f;
}

test("C73 S7: parseArgs takes --dispatch once per id in order, never together with --wave, bounded, and the usage names both routes", async () => {
  const { parseArgs } = await import("./land-wave.mjs");
  const ok = parseArgs(["plan", "--root", "r", "--dispatch", "B", "--dispatch", "A"]);
  assert.deepEqual(ok.dispatch, ["B", "A"], "argument order is landing order");
  assert.equal(ok.wave, null);
  assert.deepEqual(parseArgs(["apply", "--root", "r", "--dispatch", "A", "--expect-sha256", "a".repeat(64)]).dispatch, ["A"]);
  assert.match(parseArgs(["plan", "--root", "r", "--wave", "scratch/w.json", "--dispatch", "A"]).errors.join("; "), /--wave and --dispatch/u);
  assert.match(parseArgs(["plan", "--root", "r"]).errors.join("; "), /--wave <manifest file> or --dispatch <id> is required/u);
  assert.match(parseArgs(["plan", "--root", "r", "--dispatch", "A", "--dispatch", "A"]).errors.join("; "), /dispatch id A appears twice/u);
  assert.match(parseArgs(["plan", "--root", "r", "--dispatch", "../x"]).errors.join("; "), /--dispatch needs a dispatch id/u);
  assert.match(parseArgs(["plan", "--root", "r", ...Array.from({ length: 51 }, (_, i) => ["--dispatch", `D${i}`]).flat()]).errors.join("; "), /1\.\.50/u);
  assert.equal(parseArgs(["plan", "--root", "r", "--wave", "scratch/w.json"]).dispatch, null, "the --wave route is unchanged");
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.match(help.stdout, /^Usage: land-wave\.mjs plan --root <repo> --wave <manifest file>/u, "the first usage line is unchanged");
  assert.match(help.stdout, /--dispatch <dispatch id>/u);
});

test("C73 S7: plan --dispatch derives the manifest from the ids, prints it, writes nothing, and gives the digest the --wave route gives for the same members", () => {
  const { root } = dispatchWave();
  try {
    manifest(root, [{ dispatchId: "CP", briefing: "scratch/briefing-CP.md" }, { dispatchId: "LD", briefing: "scratch/briefing-LD.md" }]);
    const viaWave = plan(root);
    assert.match(byId(viaWave.json, "CP").next, /--handback scratch\/handback-CP\.txt/u, "the recorded hand-back of the checkpoint is in play, as for a manifest member without a path");
    const before = snapshot(root);
    const viaIds = dispatchPlan(root, "CP", "LD");
    assert.equal(snapshot(root), before, "plan writes nothing, not even a manifest file");
    assert.equal(viaIds.status, 0, viaIds.stdout);
    assert.equal(viaIds.json.waveSha256, viaWave.json.waveSha256, "the digest rules are the same");
    assert.deepEqual(viaIds.json.members, viaWave.json.members);
    assert.deepEqual(viaIds.json.manifest.members, [{ dispatchId: "CP", briefing: "scratch/briefing-CP.md" }, { dispatchId: "LD", briefing: "scratch/briefing-LD.md" }], "no hand-back path is ever derived");
    assert.equal(viaIds.json.manifest.schema, "pipeline.land-wave-manifest.v1");
    assert.ok(!("manifest" in viaWave.json), "the --wave plan prints no derived manifest");
    const reversed = dispatchPlan(root, "LD", "CP");
    assert.notEqual(reversed.json.waveSha256, viaIds.json.waveSha256, "argument order is landing order and is bound by the digest");
    assert.deepEqual(reversed.json.members.map((m) => m.dispatchId), ["LD", "CP"]);
  } finally { cleanup(root); }
});

test("C73 S7: apply --dispatch lands in argument order with the same flags plus --expect-sha256; a changed briefing is drift; a repeat lands nothing", () => {
  const { root, base } = dispatchWave();
  try {
    const noDigest = dispatchRun(root, "apply", ["CP", "LD"]);
    assert.equal(noDigest.status, 2);
    assert.match(noDigest.json.errors.join(" "), /--expect-sha256 is required/u);
    const digest = dispatchPlan(root, "CP", "LD").json.waveSha256;
    const original = readFileSync(join(root, "scratch/briefing-CP.md"), "utf8");
    write(root, "scratch/briefing-CP.md", `${original}changed after plan\n`);
    assert.deepEqual(dispatchApply(root, ["CP", "LD"], digest).json.refusals.map((x) => x.code), ["LW-WAVE-DRIFT"], "the briefing bytes are bound by the digest");
    assert.equal(commitsSince(root, base), 1, "only the fixture's own landed commit");
    write(root, "scratch/briefing-CP.md", original);
    const applied = dispatchApply(root, ["CP", "LD"]);
    assert.equal(applied.status, 0, applied.stdout + applied.stderr);
    assert.deepEqual(applied.json.members.map((m) => [m.dispatchId, m.class, m.result]), [["CP", "checkpoint", "landed"], ["LD", "already-landed", "already-landed"]], applied.stdout);
    assert.match(subjects(root, base), /Dispatch: CP \(goldfish\)/u);
    assert.equal(record(root, "CP").attestation.assurance, "orchestrator-attested");
    const again = dispatchApply(root, ["CP", "LD"]);
    assert.equal(again.status, 0, again.stdout);
    assert.deepEqual(again.json.members.map((m) => m.result), ["already-landed", "already-landed"]);
  } finally { cleanup(root); }
});

test("C73 S7: a member whose briefing cannot be resolved is refused by name with the --wave route as repair, and the other members still land", () => {
  const { root, base } = dispatchWave();
  try {
    const planned = dispatchPlan(root, "CP", "GHOST");
    assert.equal(planned.status, 2);
    const refusal = planned.json.refusals.find((x) => x.dispatchId === "GHOST");
    assert.equal(refusal.code, "LW-BRIEFING-UNRESOLVED");
    assert.match(refusal.message, /--wave <manifest file>/u);
    assert.equal(planned.json.members.find((m) => m.dispatchId === "GHOST").class, "unknown");
    const applied = dispatchApply(root, ["CP", "GHOST"]);
    assert.equal(applied.json.members.find((m) => m.dispatchId === "GHOST").result, "refused");
    assert.equal(applied.json.members.find((m) => m.dispatchId === "CP").result, "landed");
    assert.equal(commitsSince(root, base), 2, "the fixture's landed commit and the one landing");
  } finally { cleanup(root); }
});

test("C73 S7: a briefing is identified by its own block: a file of another dispatch, a second file of the same id, and a leftover that disagrees with the pending binding never resolve", () => {
  const { root, base } = dispatchWave();
  try {
    // A file named for CP that holds the block of LD names no CP briefing; LD is found through its own file only.
    write(root, "scratch/briefing-CP.md", readFileSync(join(root, "scratch/briefing-LD.md"), "utf8"));
    assert.equal(dispatchPlan(root, "CP").json.refusals[0].code, "LW-BRIEFING-UNRESOLVED", "the name is a hint, the block decides");
    briefing(root, base, "CP");
    // A second briefing of the same id (another file name) is ambiguous.
    write(root, "scratch/CP-second.briefing.md", readFileSync(join(root, "scratch/briefing-CP.md"), "utf8"));
    const ambiguous = dispatchPlan(root, "CP").json.refusals[0];
    assert.equal(ambiguous.code, "LW-BRIEFING-AMBIGUOUS");
    assert.match(ambiguous.message, /--wave <manifest file>/u);
    rmSync(join(root, "scratch/CP-second.briefing.md"));
    // A pending state binds CP to the candidate and paths of the real briefing: a leftover of an earlier attempt (another candidate) is not that briefing.
    pending(root, base, "CP");
    write(root, "scratch/CP-earlier.briefing.md", readFileSync(join(root, "scratch/briefing-CP.md"), "utf8").replace(base, "e".repeat(40)));
    const resolved = dispatchPlan(root, "CP");
    assert.equal(resolved.json.manifest.members[0].briefing, "scratch/briefing-CP.md", "only the file that agrees with the binding resolves");
    assert.ok(!resolved.json.refusals.some((x) => x.code === "LW-BRIEFING-AMBIGUOUS"), JSON.stringify(resolved.json.refusals));
    // When no file agrees with the binding, nothing resolves.
    rmSync(join(root, "scratch/briefing-CP.md"));
    assert.equal(dispatchPlan(root, "CP").json.refusals[0].code, "LW-BRIEFING-UNRESOLVED", "the leftover alone does not stand in for the binding");
  } finally { cleanup(root); }
});

test("C73 S7: a derived member names no hand-back path, so a leftover hand-back file of an earlier attempt never replaces the recorded one (the existing file-differs refusal holds)", () => {
  const { root, base } = dispatchWave();
  try {
    write(root, "scratch/handback-CP.txt", "a leftover of an earlier attempt\n");
    const planned = dispatchPlan(root, "CP", "LD");
    assert.deepEqual(planned.json.manifest.members.map((m) => Object.keys(m).sort()), [["briefing", "dispatchId"], ["briefing", "dispatchId"]]);
    const applied = dispatchApply(root, ["CP", "LD"]);
    assert.equal(applied.status, 2, applied.stdout);
    assert.equal(applied.json.members.find((m) => m.dispatchId === "CP").code, "LW-HANDBACK-FILE-DIFFERS");
    assert.equal(commitsSince(root, base), 1, "nothing landed for CP");
    assert.equal(readFileSync(join(root, "scratch/handback-CP.txt"), "utf8"), "a leftover of an earlier attempt\n", "the file is never overwritten");
  } finally { cleanup(root); }
});

test("C78 W4-3 (PO Decision 3A): land-wave attests RED evidence when present and falls back to recovery-landing-red-absent when absent", () => {
  const { root, base } = fixture(["RED-PRESENT", "RED-ABSENT", "KEEP-RED", "KEEP-NORED"]);
  try {
    for (const id of ["RED-PRESENT", "RED-ABSENT"]) {
      briefing(root, base, id);
      outcome(root, id, "checkpoint-recorded", "NGHF-CHECKPOINT");
      write(root, `allowed/${id}.txt`, `result of ${id}\n`);
    }
    for (const id of ["KEEP-RED", "KEEP-NORED"]) briefing(root, base, id, { runner: "antigravity" });
    write(root, "evidence/RED-PRESENT-red-evidence.txt", "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\nAssertionError [ERR_ASSERTION]: expected\n--- stderr ---\n");
    write(root, "evidence/KEEP-RED-red-evidence.txt", "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\nAssertionError [ERR_ASSERTION]: expected\n--- stderr ---\n");
    const current = git(root, "rev-parse", "--abbrev-ref", "HEAD");
    git(root, "checkout", "-q", "-b", "subagent-keep-red", base);
    landCommit(root, "KEEP-RED");
    git(root, "checkout", "-q", "-b", "subagent-keep-nored", base);
    landCommit(root, "KEEP-NORED");
    git(root, "checkout", "-q", current);
    manifest(root, [
      "RED-PRESENT",
      "RED-ABSENT",
      { dispatchId: "KEEP-RED", briefing: "scratch/briefing-KEEP-RED.md", handback: "scratch/handback-KEEP-RED.txt", branch: "subagent-keep-red" },
      { dispatchId: "KEEP-NORED", briefing: "scratch/briefing-KEEP-NORED.md", handback: "scratch/handback-KEEP-NORED.txt", branch: "subagent-keep-nored" },
    ]);
    const r = applyWave(root);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.json.status, "landed");
    for (const id of ["RED-PRESENT", "KEEP-RED"]) {
      const note = record(root, id).log[0].note;
      assert.match(note, /testFirstEvidence: attested/u, id);
      assert.doesNotMatch(note, /recovery-landing-red-absent/u, id);
    }
    for (const id of ["RED-ABSENT", "KEEP-NORED"]) {
      const note = record(root, id).log[0].note;
      assert.match(note, /testFirstEvidence: absent; no-RED reason: recovery-landing-red-absent\./u, id);
    }
  } finally { cleanup(root); }
});

test("C107-W3 (2): LW-MANIFEST-INVALID preserves original error, includes exact 1-line JSON manifest schema example, and names --dispatch alternative", () => {
  const { root } = fixture(["A"]);
  try {
    const schemaExample = '{"schema":"pipeline.land-wave-manifest.v1","members":[{"dispatchId":"<id>","briefing":"scratch/<briefing>.md","branch":"<branch>"}]}';
    write(root, "scratch/wave.json", "{not json");
    const badJson = plan(root);
    assert.equal(badJson.status, 2);
    assert.equal(badJson.json.refusals[0].code, "LW-MANIFEST-INVALID");
    assert.match(badJson.json.refusals[0].message, /^the manifest is not JSON/u);
    assert.ok(badJson.json.refusals[0].message.includes(schemaExample), badJson.json.refusals[0].message);
    assert.ok(badJson.json.refusals[0].message.includes("or pass --dispatch <id> (repeatable) instead of --wave"), badJson.json.refusals[0].message);

    write(root, "scratch/wave.json", JSON.stringify({ schema: "wrong", members: [] }));
    const badSchema = plan(root);
    assert.equal(badSchema.json.refusals[0].code, "LW-MANIFEST-INVALID");
    assert.match(badSchema.json.refusals[0].message, /^the manifest needs schema pipeline\.land-wave-manifest\.v1/u);
    assert.ok(badSchema.json.refusals[0].message.includes(schemaExample));
    assert.ok(badSchema.json.refusals[0].message.includes("or pass --dispatch <id> (repeatable) instead of --wave"));
  } finally { cleanup(root); }
});
