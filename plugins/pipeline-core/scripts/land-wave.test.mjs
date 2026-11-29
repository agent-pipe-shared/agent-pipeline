// SPDX-License-Identifier: SUL-1.0
/**
 * C70 G8 / X3 (AC-264, fresh bounded attempt): `land-wave.mjs plan`, the read-only first stage of one landing command per finished wave.
 * Fixtures are real temporary git repositories with the private host state in the shapes the finalizer and the stop hook write. Suite name for
 * registration (an Elephant step in a consolidated slice): land-wave.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { writeNativeGoldfishStopOutcome } from "../lib/native-goldfish-stop-outcome.mjs";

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
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return { root, base: git(root, "rev-parse", "HEAD") };
}
const commonDir = (root) => join(root, ".git");

function briefing(root, base, id, { paths = [`allowed/${id}.txt`], runner = "claude", extra = "" } = {}) {
  const block = { schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: id, candidateCommit: base, runner, role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor",
    model: "fixture-model", effort: "medium", rulesetSha: "r".repeat(64), allowedPaths: paths, criticDecision: { schema: "pipeline.critic-required-decision.v1" } };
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
  const apply = spawnSync(process.execPath, [script, "apply", "--root", ".", "--wave", "x"], { encoding: "utf8" });
  assert.equal(apply.status, 2);
  assert.match(JSON.parse(apply.stdout).errors.join(" "), /only plan/u);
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
