// SPDX-License-Identifier: SUL-1.0
// K98 (PO decision 2026-10-23, row 7/7): a CPO-FOREIGN-CHANGES refusal for the push-approval record
// names the working form. Message-only: no new write right, the refusal code and shape stay.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";import { tmpdir } from "node:os";
import { symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { courseEvidenceGapText, criticCourseRepair, locateCourseEvidenceGap, resolveRegisteredCriticCourseHistory } from "../lib/critic-course-admission.mjs";
import { commitPipelineOwned, materializedCommitGroups } from "./commit-pipeline-owned.mjs";
import { observeCleanCandidate } from "./po-approval-request.mjs";
import { classifyDirtyTree, cleanTreeRemedy } from "../lib/pipeline-owned-files.mjs";
import { sha256Canonical } from "../lib/review-economy.mjs";
import { WRITER_COMMIT_SCHEMA, writerCommitMac } from "../lib/protected-test-paths.mjs";

function refusedFor(statusOut) {
  const root = mkdtempSync(join(tmpdir(), "cpo-k98-"));
  const spawn = (_cmd, args) => (args.includes("status")
    ? { status: 0, stdout: statusOut, stderr: "" }
    : { status: 0, stdout: "", stderr: "" });
  return commitPipelineOwned(["--root", root, "--agent"], { spawn });
}

test("K98 row 7/7: the push-approval record refusal names the fold and the admitted trailer form", () => {
  const result = refusedFor(" M project/pipeline-state.json\n");
  assert.equal(result.status, "refused");
  assert.equal(result.code, "CPO-FOREIGN-CHANGES");
  assert.deepEqual(result.owned, []);
  assert.deepEqual(result.others, ["project/pipeline-state.json"]);
  assert.match(result.reason, /push-prepare/u);
  assert.match(result.reason, /do not commit it by hand/u);
  assert.match(result.reason, /Dispatch: stage-0 \(elephant\)/u);
});

function runWith(statusOut) {
  const root = mkdtempSync(join(tmpdir(), "cpo-untracked-"));
  const calls = [];
  const spawn = (_cmd, args) => {
    calls.push(args.slice(2));
    if (args.includes("status")) return { status: 0, stdout: statusOut, stderr: "" };
    if (args.includes("rev-parse")) return { status: 0, stdout: "a".repeat(40) + "\n", stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  return { result: commitPipelineOwned(["--root", root, "--agent"], { spawn }), calls };
}

test("an untracked foreign file is listed as untouched and the owned queue is still committed by its own path", () => {
  const { result, calls } = runWith("?? docs/report.md\n M specs/feature/slice-queue.json\n");
  assert.equal(result.status, "committed");
  assert.deepEqual(result.owned, ["specs/feature/slice-queue.json"]);
  assert.deepEqual(result.untouched, ["docs/report.md"]);
  const add = calls.find((args) => args[0] === "add"), commit = calls.find((args) => args[0] === "commit");
  assert.deepEqual(add.slice(add.indexOf("--") + 1), ["specs/feature/slice-queue.json"]);
  assert.deepEqual(commit.slice(commit.indexOf("--") + 1), ["specs/feature/slice-queue.json"]);
});

test("a modified tracked foreign file still refuses, and the untracked one is named apart from it", () => {
  const { result, calls } = runWith(" M src/app.mjs\n?? docs/report.md\n M specs/feature/slice-queue.json\n");
  assert.equal(result.status, "refused");
  assert.equal(result.code, "CPO-FOREIGN-CHANGES");
  assert.deepEqual(result.others, ["src/app.mjs"]);
  assert.deepEqual(result.untouched, ["docs/report.md"]);
  assert.equal(calls.some((args) => args[0] === "commit" || args[0] === "add"), false);
});

// Codex greenfield, candidate 27: the close route committed a feature manifest alone while it listed an untracked
// evidence file, and every later Critic course read of that feature failed for good. Real Git, real course reader.
function featureRepo(name) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `cpo-evidence-${name}-`)));
  const run = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  run("init", "-q");
  run("config", "user.name", "Test");
  run("config", "user.email", "test@example.invalid");
  run("config", "commit.gpgsign", "false");
  const put = (rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
  const project = JSON.stringify({ schema: "pipeline.project.v1", project: "cpo-evidence", verify: null, autonomy: "gated", handover: "docs/state.md" });
  put("project/pipeline.json", project); put(".claude/pipeline.json", project);
  put("project/pipeline-state.json", JSON.stringify({ continuity: { featureId: "feat-1", authority: { prd: { path: "specs/feat-1/prd.md", sha256: "0".repeat(64) } } } }));
  put("specs/feat-1/prd.md", "# PRD\n");
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id: "feat-1" }, artifacts: [] };
  put("specs/feat-1/lifecycle.json", `${JSON.stringify(manifest, null, 2)}\n`);
  run("add", "-A");
  run("commit", "-q", "-m", "base");
  const evidencePath = "specs/feat-1/evidence/final-candidate-verify.json";
  const evidence = `${JSON.stringify({ schema: "example.verify.v1", status: "pass" })}\n`;
  put(evidencePath, evidence);
  const listed = { ...manifest, artifacts: [{ class: "candidate-evidence", path: evidencePath, sha256: createHash("sha256").update(evidence).digest("hex"),
    authority: false, mutability: "immutable", retention: "retain" }] };
  put("specs/feat-1/lifecycle.json", `${JSON.stringify(listed, null, 2)}\n`);
  return { root, run, put, evidencePath };
}

test("Codex report: an owned manifest is committed together with the untracked evidence it lists, and the course still reads", () => {
  const { root, run, evidencePath } = featureRepo("carry");
  try {
    const result = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(result.status, "committed", JSON.stringify(result));
    assert.deepEqual(result.owned, ["specs/feat-1/lifecycle.json"]);
    assert.deepEqual(result.carried, [evidencePath]);
    assert.equal(result.untouched, undefined, "the carried file is not reported as left alone");
    assert.deepEqual(run("show", "--name-only", "--format=", "HEAD").trim().split("\n").sort(), [evidencePath, "specs/feat-1/lifecycle.json"].sort());
    assert.match(run("show", "-s", "--format=%B", "HEAD"), /those files, with exactly the listed bytes, are committed with it/u);
    assert.equal(run("status", "--porcelain").trim(), "");
    const history = resolveRegisteredCriticCourseHistory({ repoRoot: root, featureId: "feat-1", candidateCommit: run("rev-parse", "HEAD").trim() });
    assert.deepEqual(history.history, []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C31-C1 (L14, AC-112): the Critic preparation names this command as the one commit step of a diagnostic registration. The registration lists the diagnostic JSON and its member
// (the targeted log) as candidate-evidence entries of the manifest, all left uncommitted; whether this route then carries BOTH was inferred, here it is measured with real Git.
test("C31-C1: a manifest that lists a diagnostic JSON and its log as candidate evidence is committed with both, and the dry-run names exactly those paths without writing", () => {
  const { root, run, put, evidencePath } = featureRepo("diagnostic");
  try {
    const sha = (text) => createHash("sha256").update(text).digest("hex");
    const diagnostic = "specs/feat-1/evidence/suite.json", log = "specs/feat-1/evidence/suite.log";
    const logText = "ok 1 - suite\n", diagnosticText = `${JSON.stringify({ schema: "pipeline.critic-diagnostic.v1", targeted: { log: { path: log } } })}\n`;
    put(log, logText); put(diagnostic, diagnosticText);
    const entry = (path, text) => ({ class: "candidate-evidence", path, sha256: sha(text), authority: false, mutability: "immutable", retention: "retain" });
    const manifest = JSON.parse(readFileSync(join(root, "specs/feat-1/lifecycle.json"), "utf8"));
    put("specs/feat-1/lifecycle.json", `${JSON.stringify({ ...manifest, artifacts: [entry(diagnostic, diagnosticText), entry(log, logText)] }, null, 2)}\n`);
    rmSync(join(root, evidencePath)); // the fixture's own single evidence file is not part of this case
    const head = run("rev-parse", "HEAD").trim();
    const dry = commitPipelineOwned(["--root", root, "--agent", "--dry-run"]);
    assert.equal(dry.status, "dry-run", JSON.stringify(dry));
    assert.deepEqual([...dry.owned, ...dry.carried].sort(), ["specs/feat-1/lifecycle.json", diagnostic, log].sort());
    assert.equal(run("rev-parse", "HEAD").trim(), head, "the dry-run commits nothing");
    assert.match(run("status", "--porcelain"), /\?\? specs\/feat-1\/evidence\//u, "and stages nothing");
    const done = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(done.status, "committed", JSON.stringify(done));
    assert.deepEqual(run("show", "--name-only", "--format=", "HEAD").trim().split("\n").sort(), [diagnostic, log, "specs/feat-1/lifecycle.json"].sort());
    assert.equal(run("status", "--porcelain").trim(), "");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("Codex report: the manifest committed alone is the gap the course reader cannot pass (control for the test above)", () => {
  const { root, run } = featureRepo("control");
  try {
    run("add", "--", "specs/feat-1/lifecycle.json");
    run("commit", "-q", "-m", "manifest alone", "--", "specs/feat-1/lifecycle.json");
    run("add", "-A");
    run("commit", "-q", "-m", "evidence later");
    const head = run("rev-parse", "HEAD").trim();
    assert.throws(() => resolveRegisteredCriticCourseHistory({ repoRoot: root, featureId: "feat-1", candidateCommit: head }),
      (error) => error.code === "CCA-EVIDENCE-READ");
    // An already damaged history is named, not repaired: the commit, the path and the one way on (PO tile 2026-11-10).
    const gapCommit = run("rev-parse", "HEAD~1").trim();
    const gap = locateCourseEvidenceGap({ repoRoot: root, featureId: "feat-1", commit: head });
    assert.deepEqual(gap, { commit: gapCommit, path: "specs/feat-1/evidence/final-candidate-verify.json" });
    const text = criticCourseRepair("CCA-EVIDENCE-MODE", gap);
    assert.equal(typeof text, "string");
    assert.ok(text.includes(gapCommit) && text.includes("specs/feat-1/evidence/final-candidate-verify.json"), text);
    assert.match(text, /new feature of rigor 1/u);
    assert.match(courseEvidenceGapText("CCA-EVIDENCE-READ", null), /a revision of the feature manifest lists an evidence file/u);
    assert.equal(courseEvidenceGapText("CCA-PARENT", gap), null, "other codes keep their own repair");
    assert.equal(locateCourseEvidenceGap({ repoRoot: root, featureId: "feat-1", commit: gapCommit.replace(/.$/u, "x") }), null, "a malformed commit yields null");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("Codex report: listed evidence with other bytes than the manifest digest refuses and commits nothing", () => {
  const { root, run, put, evidencePath } = featureRepo("mismatch");
  try {
    put(evidencePath, "changed\n");
    const head = run("rev-parse", "HEAD").trim();
    const result = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(result.status, "refused");
    assert.equal(result.code, "CPO-MANIFEST-EVIDENCE");
    assert.deepEqual(result.missing, [evidencePath]);
    assert.match(result.reason, /could not be read again/u);
    assert.equal(run("rev-parse", "HEAD").trim(), head);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C30G-D2 (AC-108): a close that stopped half way left an uncommitted manifest listing evidence a person deleted. The refusal named no route and nobody could proceed.
// The recovery must be in the result (`repair`, and the end of `reason`), and a tree that FOLLOWS it must commit or report nothing to commit.
test("C30G-D2: a manifest that lists deleted evidence refuses with the recovery for an uncommitted manifest, and following that recovery ends in nothing-to-commit", () => {
  const { root, run, put, evidencePath } = featureRepo("recover");
  try {
    rmSync(join(root, evidencePath));
    put("specs/feat-1/evidence/verify-candidate.json", "{}\n");
    put("specs/feat-1/acceptance.md", "# Acceptance\n");
    const head = run("rev-parse", "HEAD").trim();
    const refused = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(refused.status, "refused");
    assert.equal(refused.code, "CPO-MANIFEST-EVIDENCE");
    assert.deepEqual(refused.missing, [evidencePath]);
    assert.equal(typeof refused.repair, "string", JSON.stringify(refused));
    assert.ok(refused.reason.endsWith(refused.repair), "the reason ends with the recovery");
    assert.ok(refused.repair.includes("git restore -- specs/feat-1/lifecycle.json"), refused.repair);
    assert.ok(refused.repair.includes("specs/feat-1/evidence/verify-candidate.json") && refused.repair.includes("specs/feat-1/acceptance.md"), "the untracked close outputs are named");
    assert.match(refused.repair, /never delete/u);
    assert.match(refused.repair, /rerun the identical close command/u);
    assert.doesNotMatch(refused.repair, /FPR-VERIFY-IMMUTABLE|already lists/u, "the manifest at HEAD does not list it: the other route is not offered");
    assert.equal(run("rev-parse", "HEAD").trim(), head, "a refusal commits nothing");
    // Follow the recovery exactly as it is worded: restore the manifest, move the untracked close outputs out of the work tree.
    run("restore", "--", "specs/feat-1/lifecycle.json");
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "cpo-moved-")));
    try {
      renameSync(join(root, "specs/feat-1/evidence/verify-candidate.json"), join(outside, "verify-candidate.json"));
      renameSync(join(root, "specs/feat-1/acceptance.md"), join(outside, "acceptance.md"));
      const after = commitPipelineOwned(["--root", root, "--agent"]);
      assert.ok(["nothing-to-commit", "committed"].includes(after.status), JSON.stringify(after));
      assert.equal(run("status", "--porcelain").trim(), "");
    } finally { rmSync(outside, { recursive: true, force: true }); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C30G-D2: when the manifest at HEAD already lists the missing file a new Verify run cannot replace it: the recovery is the original bytes, else the course reader's damaged-course route", () => {
  const { root, run, put, evidencePath } = featureRepo("head-lists");
  try {
    run("add", "--", "specs/feat-1/lifecycle.json");
    run("commit", "-q", "-m", "manifest alone", "--", "specs/feat-1/lifecycle.json");
    rmSync(join(root, evidencePath));
    put("specs/feat-1/lifecycle.json", `${readFileSync(join(root, "specs/feat-1/lifecycle.json"), "utf8")}\n`);
    const refused = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(refused.code, "CPO-MANIFEST-EVIDENCE", JSON.stringify(refused));
    assert.ok(refused.reason.endsWith(refused.repair));
    assert.doesNotMatch(refused.reason, /Restore or re-register that evidence first/u, "the old closing sentence is replaced, not kept beside the recovery");
    // Reading register-feature-package (addVerifyEvidence): a registered path with other bytes is FPR-VERIFY-IMMUTABLE, so a new Verify run cannot stand in; no producer or registration is offered.
    assert.match(refused.repair, /already lists specs\/feat-1\/evidence\/final-candidate-verify\.json, so a restore does not remove the entry/u);
    assert.match(refused.repair, /registered evidence is never replaced \(FPR-VERIFY-IMMUTABLE\)/u);
    assert.doesNotMatch(refused.repair, /--add-verify-evidence|verify-evidence-producer/u);
    assert.match(refused.repair, /put it back at its path with exactly the listed bytes and run node \S+commit-pipeline-owned\.mjs --root \S+ --agent again/u);
    assert.match(refused.repair, /new feature of rigor 1[\s\S]*discard-feature/u, "the damaged-course way on of the course reader, when the file is gone for good");
    // Following the first route: the original bytes put back, the same command carries them into the manifest commit.
    put(evidencePath, `${JSON.stringify({ schema: "example.verify.v1", status: "pass" })}\n`);
    const after = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(after.status, "committed", JSON.stringify(after));
    assert.deepEqual(after.carried, [evidencePath]);
    assert.equal(run("status", "--porcelain").trim(), "");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C30J-J7 (queue C30-24 item 9, AC-112): a person deleted a listed evidence file, or changed acceptance.md. The refusal names the way back where it happens; nothing is committed and nothing is deleted by it.
function committedFeature(name) {
  const repo = featureRepo(name);
  repo.run("add", "-A"); repo.run("commit", "-q", "-m", "feature with its evidence");
  return repo;
}

test("C30J-J7: a deleted tracked evidence file names the route: the ORIGINAL bytes back with git restore, else a new feature and the PO's discard; following it ends clean", () => {
  const { root, run, evidencePath } = committedFeature("deleted-tracked");
  try {
    rmSync(join(root, evidencePath));
    const head = run("rev-parse", "HEAD").trim();
    const refused = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(refused.status, "refused"); assert.equal(refused.code, "CPO-FOREIGN-CHANGES"); assert.deepEqual(refused.others, [evidencePath]);
    assert.equal(typeof refused.repair, "string", JSON.stringify(refused));
    assert.ok(refused.reason.endsWith(refused.repair), "the reason ends with the recovery");
    assert.ok(refused.repair.includes(`git restore -- ${evidencePath}`), refused.repair);
    assert.match(refused.repair, /ORIGINAL bytes/u);
    assert.match(refused.repair, /git log --oneline --all -- \S+ names it and git restore --source=<commit> -- \S+/u, "when HEAD no longer holds the file");
    assert.match(refused.repair, /FPR-VERIFY-IMMUTABLE/u, "a new run cannot stand in for registered evidence");
    assert.match(refused.repair, /new feature of rigor 1[\s\S]*discard-feature/u, "gone for good");
    assert.equal(run("rev-parse", "HEAD").trim(), head, "a refusal commits nothing");
    run("restore", "--", evidencePath);
    assert.equal(commitPipelineOwned(["--root", root, "--agent"]).status, "nothing-to-commit");
    assert.equal(run("status", "--porcelain").trim(), "");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C30J-J7: a modified tracked acceptance.md names its recovery: copy aside, restore, rerun the identical close, which writes the record again", () => {
  const { root, run, put } = committedFeature("modified-acceptance");
  try {
    put("specs/feat-1/acceptance.md", "# Acceptance\n"); run("add", "--", "specs/feat-1/acceptance.md"); run("commit", "-q", "-m", "acceptance");
    put("specs/feat-1/acceptance.md", "# Acceptance\nedited by hand\n");
    const refused = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(refused.code, "CPO-FOREIGN-CHANGES"); assert.deepEqual(refused.others, ["specs/feat-1/acceptance.md"]);
    assert.match(refused.repair, /first copy the file outside the work tree \(nothing is deleted\), then run git restore -- specs\/feat-1\/acceptance\.md/u, refused.repair);
    assert.match(refused.repair, /specs\/feat-1\/acceptance\.md is written by the close[\s\S]*rerun the identical close command/u);
    assert.doesNotMatch(refused.repair, /ORIGINAL bytes|FPR-VERIFY-IMMUTABLE/u, "no deletion: the evidence route is not offered");
    run("restore", "--", "specs/feat-1/acceptance.md");
    assert.equal(commitPipelineOwned(["--root", root, "--agent"]).status, "nothing-to-commit");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C30J-J7: the push-approval record refusal never offers a restore (that record is folded by push-prepare), and a mixed list restores only the other paths", () => {
  const alone = refusedFor(" M project/pipeline-state.json\n");
  assert.doesNotMatch(alone.reason, /git restore/u); assert.equal(alone.repair, undefined);
  const mixed = refusedFor(" M project/pipeline-state.json\n D src/gone.mjs\n");
  assert.ok(mixed.repair.includes("git restore -- src/gone.mjs") && !mixed.repair.includes("pipeline-state.json"), mixed.repair);
});

test("C30J-J7: a committed manifest that lists a file gone from the work tree names where the original bytes may sit in Git: the commit that held them", () => {
  const { root, run, put, evidencePath } = featureRepo("head-lists-git");
  try {
    run("add", "--", "specs/feat-1/lifecycle.json"); run("commit", "-q", "-m", "manifest alone", "--", "specs/feat-1/lifecycle.json");
    rmSync(join(root, evidencePath));
    put("specs/feat-1/lifecycle.json", `${readFileSync(join(root, "specs/feat-1/lifecycle.json"), "utf8")}\n`);
    const refused = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(refused.code, "CPO-MANIFEST-EVIDENCE", JSON.stringify(refused));
    assert.match(refused.repair, /git log --oneline --all -- specs\/feat-1\/evidence\/final-candidate-verify\.json names the commit that held them[\s\S]*git restore --source=<commit> -- specs\/feat-1\/evidence\/final-candidate-verify\.json/u, refused.repair);
    assert.match(refused.repair, /new feature of rigor 1[\s\S]*discard-feature/u, "the gone-for-good route stays");
    assert.match(refused.repair, /If the file is gone for good: The Critic course of this feature cannot be read/u, "the sentence is joined with one space");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("K98 row 7/7: a refusal for any other foreign file keeps the plain reason", () => {
  const result = refusedFor(" M other.txt\n");
  assert.equal(result.code, "CPO-FOREIGN-CHANGES");
  assert.doesNotMatch(result.reason, /push-prepare/u);
  assert.match(result.reason, /commits only the Pipeline's own state files/u);
});

// C28-HOST-COMMIT-RECOVERY (AC-108, PO decision 2026-11-10): this command commits from Node, so no Bash guard sees it as a commit. It makes the same
// check as the commit guard itself: a commit touching a running Goldfish's write scope is refused once with the warning, unless the caller acknowledges
// that dispatch (`--acknowledge-goldfish <id>`, recorded as a `Concurrent-Goldfish:` trailer; no PO signature); a commit outside the scope only warns.
function runningFixture(allowed) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "cpo-running-")));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  git("init", "-q");
  for (const [name, value] of [["user.name", "Fixture"], ["user.email", "fixture@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", "/dev/null"]]) git("config", name, value);
  mkdirSync(join(root, "specs", "feat"), { recursive: true });
  writeFileSync(join(root, "specs", "feat", "slice-queue.json"), "{}\n");
  git("add", "--", "specs/feat/slice-queue.json");
  git("commit", "-q", "-m", "base");
  writeFileSync(join(root, "specs", "feat", "slice-queue.json"), "{\"changed\":true}\n");
  const dir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pending-claude-RGC-ONE.json"), JSON.stringify({ createdAtMs: Date.now(), runner: "claude", binding: { dispatchId: "RGC-ONE", candidateCommit: git("rev-parse", "HEAD").trim(), allowedPaths: allowed } }));
  return { root, git };
}

test("RGC: an owned path inside a running Goldfish's scope is refused once with the dispatch named, and the acknowledgement admits it and is recorded in the commit", () => {
  const { root, git } = runningFixture(["specs/feat/slice-queue.json"]);
  try {
    const head = git("rev-parse", "HEAD").trim();
    const refused = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(refused.status, "refused");
    assert.equal(refused.code, "CPO-RUNNING-GOLDFISH");
    assert.match(refused.reason, /RGC-ONE/u);
    assert.match(refused.reason, /specs\/feat\/slice-queue\.json/u);
    assert.match(refused.reason, /--acknowledge-goldfish RGC-ONE/u);
    assert.equal(git("rev-parse", "HEAD").trim(), head, "the refusal committed nothing");
    const admitted = commitPipelineOwned(["--root", root, "--agent", "--acknowledge-goldfish", "RGC-ONE"]);
    assert.equal(admitted.status, "committed", JSON.stringify(admitted));
    assert.match(git("log", "-1", "--format=%B"), /^Concurrent-Goldfish: RGC-ONE$/mu);
    assert.match(admitted.warnings?.[0] ?? "", /RGC-ONE/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("RGC: an owned path outside a running Goldfish's scope commits with the warning only", () => {
  const { root, git } = runningFixture(["src/elsewhere.txt"]);
  try {
    const result = commitPipelineOwned(["--root", root, "--agent"]);
    assert.equal(result.status, "committed", JSON.stringify(result));
    assert.match(result.warnings?.[0] ?? "", /RGC-ONE/u);
    assert.doesNotMatch(git("log", "-1", "--format=%B"), /Concurrent-Goldfish/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C33b S6: passing a file path to commit-pipeline-owned refuses CPO-ARGS and names git commit -F with both GIT-03 trailers", () => {
  const res = commitPipelineOwned(["--root", "/tmp", "--agent", "specs/feat/evidence/diag.json"]);
  assert.equal(res.status, "refused");
  assert.equal(res.code, "CPO-ARGS");
  assert.match(res.reason, /takes no file paths/u);
  assert.match(res.reason, /git commit -F/u);
  assert.match(res.reason, /AI-Assisted: true/u);
  assert.match(res.reason, /Dispatch: stage-0 \(elephant\)/u);
});

// C71-P (W-T10, AC-264): one CPO-ARGS refusal names every missing flag and every unexpected argument, and ends in the usage line.
test("C71-P: a call with neither --root nor --agent/--human names both and the usage line", () => {
  const res = commitPipelineOwned([]);
  assert.equal(res.code, "CPO-ARGS");
  assert.match(res.reason, /--root <root> is missing/u);
  assert.match(res.reason, /--agent \| --human is missing/u);
  assert.match(res.reason, /; usage: commit-pipeline-owned\.mjs --root <root> \(--agent \| --human\) \[--dry-run\]/u);
});

test("C71-P: an unexpected argument and the missing --agent/--human flag are named in one refusal; --root alone is named when it is the only one missing", () => {
  const both = commitPipelineOwned(["--root", "/tmp", "specs/feat/evidence/diag.json", "other.json"]);
  assert.equal(both.code, "CPO-ARGS");
  assert.match(both.reason, /unexpected argument "specs\/feat\/evidence\/diag\.json"/u);
  assert.match(both.reason, /unexpected argument "other\.json"/u);
  assert.match(both.reason, /--agent \| --human is missing/u);
  const rootOnly = commitPipelineOwned(["--agent"]);
  assert.equal(rootOnly.code, "CPO-ARGS");
  assert.match(rootOnly.reason, /^--root <root> is missing; usage: /u);
  assert.doesNotMatch(rootOnly.reason, /--agent \| --human is missing/u);
});

// C70 A (greenfield G2): a consumed, untracked resume hint no longer stops a signature ceremony's clean-tree check.
function hintRepo() {
  const root = mkdtempSync(join(tmpdir(), "cpo-hint-"));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  git("init", "-q"); git("config", "user.email", "t@example.test"); git("config", "user.name", "t");
  writeFileSync(join(root, "README.md"), "x\n"); git("add", "README.md"); git("commit", "-q", "-m", "init");
  mkdirSync(join(root, "project"), { recursive: true });
  const hint = join(root, "project", "resume-hint.json");
  writeFileSync(hint, "{\"schema\":\"pipeline.resume-hint.v1\"}\n");
  return { root, git, hint };
}
const consumed = { anyConsumptionReceiptFn: () => ({ outcome: "found" }) };
const unconsumed = { anyConsumptionReceiptFn: () => ({ outcome: "not-found" }) };

test("C70-A: the signature request's clean-tree check discards a consumed untracked resume hint and proceeds", () => {
  const f = hintRepo();
  try {
    const candidate = observeCleanCandidate(f.root, consumed);
    assert.match(candidate.commit, /^[0-9a-f]{40}$/u);
    assert.equal(existsSync(f.hint), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C70-A: an unconsumed untracked resume hint still refuses and the remedy names the consume and inspect verbs", () => {
  const f = hintRepo();
  try {
    assert.throws(() => observeCleanCandidate(f.root, unconsumed), /resume hint that has not been consumed yet.*resume-hint\.mjs inspect.*resume-hint\.mjs consume/su);
    assert.equal(existsSync(f.hint), true);
    assert.match(cleanTreeRemedy("?? project/resume-hint.json\n", f.root), /has not been consumed yet/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C70-A: a tracked resume hint is never discarded, even with a receipt, and refuses as a foreign change", () => {
  const f = hintRepo();
  try {
    f.git("add", "project/resume-hint.json"); f.git("commit", "-q", "-m", "track hint");
    writeFileSync(f.hint, "{\"schema\":\"pipeline.resume-hint.v1\",\"x\":1}\n");
    assert.throws(() => observeCleanCandidate(f.root, consumed), /not the Pipeline's own \(project\/resume-hint\.json\)/u);
    assert.equal(existsSync(f.hint), true);
    assert.doesNotMatch(cleanTreeRemedy(" M project/resume-hint.json\n", f.root), /not been consumed/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C70-A: the discard never widens: another dirty file next to a consumed hint still refuses", () => {
  const f = hintRepo();
  try {
    writeFileSync(join(f.root, "other.txt"), "y\n");
    assert.throws(() => observeCleanCandidate(f.root, consumed), /other\.txt/u);
    assert.doesNotMatch(cleanTreeRemedy("?? other.txt\n?? project/resume-hint.json\n", f.root), /not been consumed/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C72 W4-S3 (item 3 / intake C25, AC-264 fresh bounded attempt): a Critic addendum is written under the git-ignored root `evidence/`, so no status listing showed it and every one
// needed a hand commit with `git add -f`. The writer's output now has one closed route: exactly `evidence/dispatch-critic-addendum-<task id>.json`, forced in by this command.
function addendumRepo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "cpo-addendum-")));
  const run = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  run("init", "-q"); run("config", "user.name", "Test"); run("config", "user.email", "test@example.invalid"); run("config", "commit.gpgsign", "false");
  const put = (rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
  writeFileSync(join(root, ".git", "info", "exclude"), "/evidence/*\n");
  put("specs/feat/slice-queue.json", "{}\n"); put("other.txt", "x\n");
  run("add", "-A"); run("commit", "-q", "-m", "base");
  const addendum = (id, over = {}) => `${JSON.stringify({ schema: "pipeline.critic-disposition-addendum.v1", taskId: id, ...over })}\n`;
  return { root, run, put, addendum, ignoredNow: () => run("status", "--porcelain", "--ignored", "--", "evidence").split("\n").filter(Boolean).map((entry) => entry.slice(3)).sort() };
}

test("C72 W4-S3 C25: an ignored Critic addendum is committed by this command with add -f, alone or beside the owned queue; the dry-run stages nothing", () => {
  const f = addendumRepo();
  try {
    f.put("evidence/dispatch-critic-addendum-ADD-1.json", f.addendum("ADD-1"));
    const dry = commitPipelineOwned(["--root", f.root, "--agent", "--dry-run"]);
    assert.equal(dry.status, "dry-run", JSON.stringify(dry));
    assert.deepEqual(dry.addenda, ["evidence/dispatch-critic-addendum-ADD-1.json"]);
    assert.equal(f.run("diff", "--cached", "--name-only").trim(), "", "the dry-run stages nothing");
    const alone = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(alone.status, "committed", JSON.stringify(alone));
    assert.deepEqual(alone.addenda, ["evidence/dispatch-critic-addendum-ADD-1.json"]);
    assert.deepEqual(f.run("show", "--name-only", "--format=", "HEAD").trim().split("\n"), ["evidence/dispatch-critic-addendum-ADD-1.json"]);
    assert.match(f.run("show", "-s", "--format=%B", "HEAD"), /AI-Assisted: true\nDispatch: stage-0 \(elephant\)/u);
    f.put("evidence/dispatch-critic-addendum-ADD-2.json", f.addendum("ADD-2")); f.put("specs/feat/slice-queue.json", "{\"a\":1}\n");
    const both = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(both.status, "committed", JSON.stringify(both));
    assert.deepEqual(both.owned, ["specs/feat/slice-queue.json"]);
    assert.deepEqual(f.run("show", "--name-only", "--format=", "HEAD").trim().split("\n").sort(), ["evidence/dispatch-critic-addendum-ADD-2.json", "specs/feat/slice-queue.json"]);
    assert.equal(commitPipelineOwned(["--root", f.root, "--agent"]).status, "nothing-to-commit", "nothing is left to commit, and the committed addendum is not committed twice");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C72 W4-S3 C25: any other ignored path stays refused: look-alike names, other writers' files, a nested copy, an unreadable or foreign body, a symlink; the owned commit beside them carries none", () => {
  const f = addendumRepo();
  try {
    const strays = ["evidence/dispatch-critic-addendum-ADD-1.json.bak", "evidence/dispatch-record-ADD-1.json", "evidence/sub/dispatch-critic-addendum-ADD-1.json", "evidence/dispatch-critic-addendum-.json",
      "evidence/Dispatch-critic-addendum-ADD-1.json", "evidence/notes.txt"];
    for (const stray of strays) f.put(stray, f.addendum("ADD-1"));
    f.put("evidence/dispatch-critic-addendum-BAD-1.json", "{ not json");
    f.put("evidence/dispatch-critic-addendum-BAD-2.json", f.addendum("BAD-2", { schema: "pipeline.other.v1" }));
    f.put("evidence/dispatch-critic-addendum-BAD-3.json", f.addendum("SOMEONE-ELSE"));
    symlinkSync("../other.txt", join(f.root, "evidence", "dispatch-critic-addendum-LINK-1.json"));
    const before = f.ignoredNow();
    assert.deepEqual(commitPipelineOwned(["--root", f.root, "--agent"]).status, "nothing-to-commit");
    f.put("specs/feat/slice-queue.json", "{\"a\":2}\n");
    const done = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(done.status, "committed", JSON.stringify(done));
    assert.equal(done.addenda, undefined);
    assert.deepEqual(f.run("show", "--name-only", "--format=", "HEAD").trim().split("\n"), ["specs/feat/slice-queue.json"]);
    assert.deepEqual(f.ignoredNow(), before, "every ignored file is still ignored and untracked");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C91-7a: an ignored Critic addendum with criticEvidence commits both the addendum JSON and its hash-verified companion atomically, leaving unrelated ignored files untouched; missing or mismatched untracked companion refuses", () => {
  const f = addendumRepo();
  try {
    const companionPath = "evidence/critic-disposition-evidence-PAIR-1.md";
    const companionText = "# Critic Disposition Evidence\n\nApproved.\n";
    const companionSha = createHash("sha256").update(companionText).digest("hex");
    f.put(companionPath, companionText);
    f.put("evidence/unrelated-note.txt", "keep ignored\n");
    f.put("evidence/dispatch-critic-addendum-PAIR-1.json", f.addendum("PAIR-1", {
      criticEvidence: { schema: "pipeline.critic-evidence.v1", taskId: "PAIR-1", candidateCommit: "a".repeat(40), path: companionPath, sha256: companionSha },
    }));
    const dry = commitPipelineOwned(["--root", f.root, "--agent", "--dry-run"]);
    assert.equal(dry.status, "dry-run", JSON.stringify(dry));
    assert.deepEqual(dry.addenda, [companionPath, "evidence/dispatch-critic-addendum-PAIR-1.json"]);
    const done = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(done.status, "committed", JSON.stringify(done));
    assert.deepEqual(done.addenda, [companionPath, "evidence/dispatch-critic-addendum-PAIR-1.json"]);
    assert.deepEqual(f.run("show", "--name-only", "--format=", "HEAD").trim().split("\n").sort(), [companionPath, "evidence/dispatch-critic-addendum-PAIR-1.json"]);
    assert.deepEqual(f.ignoredNow(), ["evidence/unrelated-note.txt"]);
    const missingPath = "evidence/critic-disposition-evidence-PAIR-2.md";
    f.put("evidence/dispatch-critic-addendum-PAIR-2.json", f.addendum("PAIR-2", {
      criticEvidence: { schema: "pipeline.critic-evidence.v1", taskId: "PAIR-2", candidateCommit: "b".repeat(40), path: missingPath, sha256: "c".repeat(64) },
    }));
    const refusedMissing = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(refusedMissing.status, "refused", JSON.stringify(refusedMissing));
    f.put(missingPath, "wrong bytes\n");
    const refusedMismatch = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(refusedMismatch.status, "refused", JSON.stringify(refusedMismatch));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C75 F (R-9, AC-264 closest accepted criterion; PRD and Spec unchanged): the Critic round's own lineage record is content-addressed
// (specs/<feature>/evidence/critic-lineage-<sha256 of the record>.json); exactly that shape, with the matching digest, is the Pipeline's own file.
const lineageRecord = (extra = {}) => ({ schema: "pipeline.critic-review-lineage.v2", reviewId: "r-1", ...extra });
const lineagePath = (record, feature = "feat") => `specs/${feature}/evidence/critic-lineage-${sha256Canonical(record)}.json`;

test("C75 F R-9: a staged or untracked Critic lineage record is committed as the Pipeline's own file; the dry-run stages nothing", () => {
  const f = addendumRepo();
  try {
    const record = lineageRecord(); const path = lineagePath(record);
    f.put(path, `${JSON.stringify(record)}\n`);
    f.run("add", "--", path);
    const staged = commitPipelineOwned(["--root", f.root, "--agent", "--dry-run"]);
    assert.equal(staged.status, "dry-run", JSON.stringify(staged));
    assert.deepEqual(staged.owned, [path]);
    assert.deepEqual(f.run("diff", "--cached", "--name-only").trim().split("\n"), [path], "the dry-run changes nothing in the index");
    const done = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(done.status, "committed", JSON.stringify(done));
    assert.deepEqual(f.run("show", "--name-only", "--format=", "HEAD").trim().split("\n"), [path]);
    const second = lineageRecord({ reviewId: "r-2" }); const secondPath = lineagePath(second);
    f.put(secondPath, `${JSON.stringify(second)}\n`);
    const untracked = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(untracked.status, "committed", JSON.stringify(untracked));
    assert.deepEqual(untracked.owned, [secondPath]);
    assert.equal(untracked.untouched, undefined);
    assert.equal(commitPipelineOwned(["--root", f.root, "--agent"]).status, "nothing-to-commit");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C75 F R-9: a file the Critic round did not write stays foreign: a wrong digest, another schema, another evidence file, a symlink", () => {
  const f = addendumRepo();
  try {
    const record = lineageRecord(); const good = lineagePath(record);
    const wrongDigest = `specs/feat/evidence/critic-lineage-${"0".repeat(64)}.json`;
    const other = lineageRecord({ schema: "pipeline.other.v1" });
    const foreign = [[wrongDigest, `${JSON.stringify(record)}\n`], [lineagePath(other), `${JSON.stringify(other)}\n`], ["specs/feat/evidence/notes.json", `${JSON.stringify(record)}\n`], [`specs/feat/evidence/sub/critic-lineage-${sha256Canonical(record)}.json`, `${JSON.stringify(record)}\n`]];
    for (const [path, text] of foreign) { f.put(path, text); f.run("add", "--", path); }
    symlinkSync("../../../other.txt", join(f.root, "specs", "feat", "evidence", `critic-lineage-${"1".repeat(64)}.json`));
    f.run("add", "--", `specs/feat/evidence/critic-lineage-${"1".repeat(64)}.json`);
    const refused = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(refused.status, "refused", JSON.stringify(refused));
    assert.equal(refused.code, "CPO-FOREIGN-CHANGES");
    assert.equal(refused.others.length, 5);
    assert.equal(refused.others.includes(good), false);
    f.put(good, `${JSON.stringify(record)}\n`); f.run("add", "--", good);
    assert.equal(commitPipelineOwned(["--root", f.root, "--agent"]).code, "CPO-FOREIGN-CHANGES", "a genuine record beside a foreign file does not widen what is owned");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C75 F (R-8): `pipeline-state.mjs materialize-architecture` arms the commit of exactly the files it wrote (writer-commit store under the git common directory,
// HMAC-authenticated, exact paths and digests). This command commits those files, and only those, as the materialization commit (design-phase trailer, at most 10 paths each).
function armMaterialized(f, files, { writer = "pipeline-state.mjs materialize-architecture", tamper = false } = {}) {
  const store = join(f.root, ".git", "agent-pipeline", "writer-commit");
  mkdirSync(store, { recursive: true });
  const keyHex = "ab".repeat(32);
  writeFileSync(join(store, "mac.key"), `${keyHex}\n`);
  const core = { schema: WRITER_COMMIT_SCHEMA, id: "000000000000001-aaaaaaaaaaaa", writer, rerun: "rerun", armedAt: "2026-12-02T00:00:00.000Z",
    entries: files.map((path) => ({ path, sha256: createHash("sha256").update(readFileSync(join(f.root, path))).digest("hex"), consumedAtHead: null })) };
  const record = { ...core, mac: writerCommitMac(keyHex, core) };
  if (tamper) record.entries[0].path = "architecture/other.json";
  writeFileSync(join(store, `${core.id}.json`), `${JSON.stringify(record)}\n`);
}

test("C75 F R-8: the materialization output (more than three files) is committed in one step under the design-phase trailer; a path the writer did not arm stays foreign", () => {
  const f = addendumRepo();
  try {
    const files = Array.from({ length: 5 }, (_, i) => `architecture/part-${i}.json`);
    files.push("project/architecture-reference.json");
    for (const path of files) f.put(path, `{"n":"${path}"}\n`);
    armMaterialized(f, files);
    const dry = commitPipelineOwned(["--root", f.root, "--agent", "--dry-run"]);
    assert.equal(dry.status, "dry-run", JSON.stringify(dry));
    assert.deepEqual(dry.materialized, [...files].sort());
    assert.equal(f.run("diff", "--cached", "--name-only").trim(), "");
    const done = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(done.status, "committed", JSON.stringify(done));
    assert.deepEqual(f.run("show", "--name-only", "--format=", "HEAD").trim().split("\n").sort(), [...files].sort());
    assert.match(f.run("show", "-s", "--format=%B", "HEAD"), /AI-Assisted: true\nDispatch: design \(elephant\)\n*$/u);
    assert.equal(commitPipelineOwned(["--root", f.root, "--agent"]).status, "nothing-to-commit");
    // bytes changed after the writer wrote them, an unarmed file, a record of another writer and a record with a bad MAC all stay foreign
    f.put("architecture/part-0.json", "{\"edited\":true}\n");
    assert.equal(commitPipelineOwned(["--root", f.root, "--agent"]).code, "CPO-FOREIGN-CHANGES", "a tracked file edited after the writer wrote it is a person's work");
    f.run("checkout", "--", "architecture/part-0.json");
    f.put("architecture/unarmed.json", "{}\n"); f.put("architecture/armed-tracked.json", "{}\n");
    assert.equal(commitPipelineOwned(["--root", f.root, "--agent"]).materialized, undefined, "an untracked file nobody armed is left alone");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C75 F R-8: more than ten materialized paths are committed in groups of at most ten; another writer's record and a tampered record grant nothing", () => {
  const f = addendumRepo();
  try {
    const files = Array.from({ length: 12 }, (_, i) => `architecture/g-${String(i).padStart(2, "0")}.json`);
    for (const path of files) f.put(path, `{"n":${files.indexOf(path)}}\n`);
    armMaterialized(f, files, { writer: "pipeline-state.mjs approve-plan" });
    assert.equal(commitPipelineOwned(["--root", f.root, "--agent", "--dry-run"]).status, "nothing-to-commit", "only the materialization writer's record counts");
    armMaterialized(f, files, { tamper: true });
    assert.equal(commitPipelineOwned(["--root", f.root, "--agent", "--dry-run"]).status, "nothing-to-commit", "a record whose MAC does not verify grants nothing");
    armMaterialized(f, files);
    const done = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(done.status, "committed", JSON.stringify(done));
    assert.equal(done.commits.length, 2);
    assert.deepEqual(done.commits.map((entry) => entry.paths.length), [10, 2]);
    assert.equal(f.run("rev-list", "--count", "HEAD").trim(), "3");
    assert.equal(f.run("status", "--porcelain").trim(), "");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C75 AI (V10): materialize-architecture moves the signed ADR drafts to docs/adr/materialized. The new copy is an armed file; the DELETED draft is the writer's output only with an identical armed copy and the same bytes at HEAD.
test("C75 AI V10: a deleted docs/adr/draft-* is committed with its materialized copy only when the armed copy and the HEAD blob are byte-identical; any other deletion stays foreign", () => {
  const f = addendumRepo();
  try {
    f.put("docs/adr/draft-a.md", "# Draft A\n"); f.put("docs/adr/draft-b.md", "# Draft B\n"); f.put("docs/adr/draft-c.md", "# Draft C\n");
    f.run("add", "--", "docs/adr"); f.run("commit", "-q", "-m", "seed the signed drafts");
    for (const name of ["a", "b", "c"]) rmSync(join(f.root, `docs/adr/draft-${name}.md`));
    f.put("docs/adr/materialized/draft-a.md", "# Draft A\n");
    f.put("docs/adr/materialized/draft-b.md", "# Draft B changed after the commit\n");
    armMaterialized(f, ["docs/adr/materialized/draft-a.md", "docs/adr/materialized/draft-b.md"]);
    // a: identical copy armed and identical at HEAD -> admitted; b: the copy differs from HEAD -> its deletion stays foreign; c: no copy -> foreign
    const refused = commitPipelineOwned(["--root", f.root, "--agent", "--dry-run"]);
    assert.equal(refused.code, "CPO-FOREIGN-CHANGES", JSON.stringify(refused));
    assert.deepEqual(refused.others, ["docs/adr/draft-b.md", "docs/adr/draft-c.md"]);
    f.run("checkout", "--", "docs/adr/draft-b.md", "docs/adr/draft-c.md"); rmSync(join(f.root, "docs/adr/materialized/draft-b.md"));
    const dry = commitPipelineOwned(["--root", f.root, "--agent", "--dry-run"]);
    assert.equal(dry.status, "dry-run", JSON.stringify(dry));
    assert.deepEqual(dry.materialized, ["docs/adr/draft-a.md", "docs/adr/materialized/draft-a.md"]);
    const done = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(done.status, "committed", JSON.stringify(done));
    assert.deepEqual(f.run("show", "--name-status", "--no-renames", "--format=", "HEAD").trim().split("\n").sort(), ["A\tdocs/adr/materialized/draft-a.md", "D\tdocs/adr/draft-a.md"]);
    assert.equal(f.run("status", "--porcelain").trim(), "");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C75 AI V10: the materialization commit groups keep a deleted draft and its materialized copy in one commit (at most ten paths per commit)", () => {
  const pairs = Array.from({ length: 4 }, (_, i) => [`docs/adr/draft-p${i}.json`, `docs/adr/materialized/draft-p${i}.json`]).flat();
  const paths = [...Array.from({ length: 7 }, (_, i) => `architecture/a-${i}.json`), ...pairs.sort(), ...Array.from({ length: 2 }, (_, i) => `project/z-${i}.json`)].sort();
  const groups = materializedCommitGroups(paths);
  assert.deepEqual(groups.flat().sort(), paths);
  assert(groups.every((group) => group.length <= 10));
  for (let i = 0; i < 4; i += 1) assert.equal(groups.filter((group) => group.includes(`docs/adr/draft-p${i}.json`) || group.includes(`docs/adr/materialized/draft-p${i}.json`)).length, 1, `pair ${i} is in one commit`);
});

test("AGY-01: approve-plan writer arms W3-P2 paths for commit-pipeline-owned and classifyDirtyTree while non-W3-P2 paths stay ignored", () => {
  const f = addendumRepo();
  try {
    const w3p2 = [
      "architecture/boundary-policy.json",
      "docs/adr/0001-sample-decision.json",
      "docs/adr/0001-sample-decision.md",
      "project/architecture-chat-selections/0001-sample-decision.json",
    ].sort();
    for (const path of w3p2) f.put(path, `{"path":"${path}"}\n`);
    armMaterialized(f, w3p2, { writer: "pipeline-state.mjs approve-plan" });
    const classified = classifyDirtyTree(f.run("status", "--porcelain=v1", "--untracked-files=all"), f.root, { withMaterialized: true });
    assert.deepEqual(classified.owned.sort(), w3p2);
    assert.deepEqual(classified.others, []);
    const done = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(done.status, "committed", JSON.stringify(done));
    assert.deepEqual(done.materialized, w3p2);
    assert.equal(f.run("status", "--porcelain").trim(), "");

    // Non-W3-P2 path armed by approve-plan stays ignored / foreign
    f.put("architecture/non-w3p2.json", "{}\n");
    armMaterialized(f, ["architecture/non-w3p2.json"], { writer: "pipeline-state.mjs approve-plan" });
    const foreignClassified = classifyDirtyTree(f.run("status", "--porcelain=v1", "--untracked-files=all"), f.root, { withMaterialized: true });
    assert.deepEqual(foreignClassified.owned, []);
    assert.deepEqual(foreignClassified.others, ["architecture/non-w3p2.json"]);
    assert.equal(commitPipelineOwned(["--root", f.root, "--agent", "--dry-run"]).status, "nothing-to-commit");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C107-W3 (1): tracked modified Critic addendum + hash-verified companion under evidence/ are committed; tampered, deleted, symlinked, or unrelated evidence files refuse", () => {
  const f = addendumRepo();
  try {
    const addendumPath = "evidence/dispatch-critic-addendum-RND-1.json";
    const companionPath = "evidence/critic-disposition-evidence-RND-1.md";
    const round1Text = "# Round 1\n\nNeeds fix.\n";
    const round1Sha = createHash("sha256").update(round1Text).digest("hex");
    f.put(companionPath, round1Text);
    f.put(addendumPath, f.addendum("RND-1", {
      criticEvidence: { schema: "pipeline.critic-evidence.v1", taskId: "RND-1", candidateCommit: "a".repeat(40), path: companionPath, sha256: round1Sha },
    }));
    f.run("add", "-f", "--", addendumPath, companionPath);
    f.run("commit", "-q", "-m", "seed tracked round 1 addendum");

    // Round 2 overwrites both tracked files on disk with matching hash.
    const round2Text = "# Round 2\n\nApproved.\n";
    const round2Sha = createHash("sha256").update(round2Text).digest("hex");
    f.put(companionPath, round2Text);
    f.put(addendumPath, f.addendum("RND-1", {
      round: 2,
      criticEvidence: { schema: "pipeline.critic-evidence.v1", taskId: "RND-1", candidateCommit: "b".repeat(40), path: companionPath, sha256: round2Sha },
    }));
    const dry = commitPipelineOwned(["--root", f.root, "--agent", "--dry-run"]);
    assert.equal(dry.status, "dry-run", JSON.stringify(dry));
    assert.deepEqual(dry.addenda, [companionPath, addendumPath]);
    const committed = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(committed.status, "committed", JSON.stringify(committed));
    assert.deepEqual(committed.addenda, [companionPath, addendumPath]);
    assert.equal(f.run("status", "--porcelain").trim(), "");
    assert.equal(commitPipelineOwned(["--root", f.root, "--agent"]).status, "nothing-to-commit");

    // Round 3 updates only the addendum JSON while companion stays unmodified in HEAD.
    f.put(addendumPath, f.addendum("RND-1", {
      round: 3,
      criticEvidence: { schema: "pipeline.critic-evidence.v1", taskId: "RND-1", candidateCommit: "c".repeat(40), path: companionPath, sha256: round2Sha },
    }));
    const r3 = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(r3.status, "committed", JSON.stringify(r3));
    assert.deepEqual(r3.addenda, [addendumPath]);
    assert.equal(f.run("status", "--porcelain").trim(), "");

    // Tampered tracked companion (hash mismatch) refuses with CPO-ADDENDUM-EVIDENCE.
    f.put(companionPath, "tampered bytes\n");
    f.put(addendumPath, f.addendum("RND-1", {
      round: 4,
      criticEvidence: { schema: "pipeline.critic-evidence.v1", taskId: "RND-1", candidateCommit: "d".repeat(40), path: companionPath, sha256: round2Sha },
    }));
    const tampered = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(tampered.status, "refused", JSON.stringify(tampered));
    assert.equal(tampered.code, "CPO-ADDENDUM-EVIDENCE");
    assert.deepEqual(tampered.missing, [companionPath]);

    // Deleted tracked companion refuses with CPO-ADDENDUM-EVIDENCE.
    rmSync(join(f.root, companionPath));
    const deletedComp = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(deletedComp.status, "refused", JSON.stringify(deletedComp));
    assert.equal(deletedComp.code, "CPO-ADDENDUM-EVIDENCE");
    assert.deepEqual(deletedComp.missing, [companionPath]);

    // Symlinked companion refuses with CPO-ADDENDUM-EVIDENCE.
    symlinkSync("../other.txt", join(f.root, companionPath));
    const symlinked = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(symlinked.status, "refused", JSON.stringify(symlinked));
    assert.equal(symlinked.code, "CPO-ADDENDUM-EVIDENCE");
    assert.deepEqual(symlinked.missing, [companionPath]);

    // Deleted tracked addendum stays in blocking -> CPO-FOREIGN-CHANGES.
    f.run("checkout", "--", companionPath);
    rmSync(join(f.root, addendumPath));
    const deletedAddendum = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(deletedAddendum.status, "refused", JSON.stringify(deletedAddendum));
    assert.equal(deletedAddendum.code, "CPO-FOREIGN-CHANGES");
    assert.ok(deletedAddendum.others.includes(addendumPath));

    // Unrelated tracked modified file under evidence/ stays in blocking -> CPO-FOREIGN-CHANGES.
    f.run("checkout", "--", addendumPath);
    f.put("evidence/foreign.txt", "seed\n");
    f.run("add", "-f", "--", "evidence/foreign.txt");
    f.run("commit", "-q", "-m", "seed foreign evidence");
    f.put("evidence/foreign.txt", "modified\n");
    const foreignEv = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(foreignEv.status, "refused", JSON.stringify(foreignEv));
    assert.equal(foreignEv.code, "CPO-FOREIGN-CHANGES");
    assert.deepEqual(foreignEv.others, ["evidence/foreign.txt"]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C109 (B9b/CX-2): real armWriterCommitCapability arms approve-plan W3-P2 ADR outputs and greenfield first-appearance boundary-policy.json for commit-pipeline-owned while excluding modifications to existing boundary-policy.json", async () => {
  const { armWriterCommitCapability } = await import("../lib/writer-commit-capability.mjs");
  const f = addendumRepo();
  try {
    // 1. approve-plan writes ADR + chat-selection outputs (zero protected paths) -> still persists record for commit-pipeline-owned.
    const adrOutputs = [
      "docs/adr/0001-offline-arch.md",
      "docs/adr/0001-offline-arch.json",
      "project/architecture-chat-selections/0001-offline-arch.json",
    ];
    for (const rel of adrOutputs) f.put(rel, `{"file":"${rel}"}\n`);
    const armedApprove = armWriterCommitCapability({
      rootDir: f.root,
      writer: "pipeline-state.mjs approve-plan",
      rerun: "node pipeline-state.mjs approve-plan",
      files: adrOutputs.map((path) => ({ path, sha256: createHash("sha256").update(`{"file":"${path}"}\n`).digest("hex") })),
    });
    assert.equal(armedApprove.status, "not-needed");
    assert.equal(typeof armedApprove.recordId, "string");

    // 2. materialize-architecture creates brand-new boundary-policy.json (first appearance) + fitness-model.json.
    const matOutputs = ["architecture/boundary-policy.json", "architecture/fitness-model.json"];
    for (const rel of matOutputs) f.put(rel, `{"file":"${rel}"}\n`);
    const armedMat = armWriterCommitCapability({
      rootDir: f.root,
      writer: "pipeline-state.mjs materialize-architecture",
      rerun: "node pipeline-state.mjs materialize-architecture",
      files: matOutputs.map((path) => ({ path, sha256: createHash("sha256").update(`{"file":"${path}"}\n`).digest("hex") })),
    });
    assert.equal(armedMat.status, "armed");
    assert.deepEqual(armedMat.excluded, []);
    assert.deepEqual(armedMat.protectedPaths, ["architecture/fitness-model.json"]);
    assert.ok(armedMat.paths.includes("architecture/boundary-policy.json"));

    const committed = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(committed.status, "committed", JSON.stringify(committed));
    assert.equal(committed.untouched, undefined, `expected no untouched outputs: ${JSON.stringify(committed)}`);
    assert.deepEqual(committed.materialized, [...adrOutputs, ...matOutputs].sort());
    assert.equal(f.run("status", "--porcelain").trim(), "");

    // 3. Subsequent modification of already-tracked architecture/boundary-policy.json by materialize-architecture stays excluded (ADR-0096).
    f.put("architecture/boundary-policy.json", "{\"modified\":true}\n");
    const modArmed = armWriterCommitCapability({
      rootDir: f.root,
      writer: "pipeline-state.mjs materialize-architecture",
      rerun: "node pipeline-state.mjs materialize-architecture",
      files: [{ path: "architecture/boundary-policy.json", sha256: createHash("sha256").update("{\"modified\":true}\n").digest("hex") }],
    });
    assert.deepEqual(modArmed.excluded, ["architecture/boundary-policy.json"]);
    assert.deepEqual(modArmed.paths, []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("C114 P0-2/P0-3: commit-pipeline-owned commits untracked push-threat-model, telemetry/costs.md, and active-feature browser-verifier report while keeping modified tracked copies and foreign reports refused/untouched", () => {
  const f = featureRepo("c114-untracked-close-artifacts");
  try {
    f.put("project/push-threat-model.md", "# Push Threat Model\n\nReviewed for local-only delivery.\n");
    f.put("telemetry/costs.md", "| date | feature |\n| --- | --- |\n");
    f.put("specs/feat-1/evidence/browser-verifier-report.md", "# Browser verifier report\n\nStatus: PASS\n");
    f.put("specs/other-feat/evidence/browser-verifier-report.md", "# Other feature\n");
    f.put("notes.txt", "foreign\n");
    f.run("checkout", "--", "specs/feat-1/lifecycle.json");
    rmSync(join(f.root, f.evidencePath), { force: true });

    const res = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(res.status, "committed", JSON.stringify(res));
    assert.deepEqual([...res.owned].sort(), [
      "project/push-threat-model.md",
      "specs/feat-1/evidence/browser-verifier-report.md",
      "telemetry/costs.md",
    ]);
    assert.deepEqual([...(res.untouched ?? [])].sort(), [
      "notes.txt",
      "specs/other-feat/evidence/browser-verifier-report.md",
    ]);
    f.put("project/push-threat-model.md", "# Push Threat Model\n\nHand-edited.\n");
    const mod = commitPipelineOwned(["--root", f.root, "--agent"]);
    assert.equal(mod.status, "refused");
    assert.equal(mod.code, "CPO-FOREIGN-CHANGES");
    assert.deepEqual(mod.others, ["project/push-threat-model.md"]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
