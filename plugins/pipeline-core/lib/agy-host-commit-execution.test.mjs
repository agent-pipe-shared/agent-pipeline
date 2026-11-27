// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { join } from "node:path";
import { assessAgyHostCommit, captureAgyHostCommitBaseline } from "./agy-host-commit-admission.mjs";
import { commitAdmittedAgyReturn } from "./agy-host-commit-execution.mjs";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";

const cases = [];
function test(name, run) { cases.push({ id: name.slice(0, 5), name: name.slice(6), run }); }

function git(root, ...args) {
  const run = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}
function fixture(run, baselineFiles = {}) {
  const root = mkdtempSync(join(tmpdir(), "agy-host-commit-execution-"));
  try {
    git(root, "init", "-q");
    git(root, "config", "user.name", "Fixture");
    git(root, "config", "user.email", "fixture@example.invalid");
    git(root, "config", "commit.gpgsign", "false");
    writeFileSync(join(root, "file.txt"), "before\n");
    for (const [path, text] of Object.entries(baselineFiles)) writeFileSync(join(root, path), text);
    git(root, "add", "--", "file.txt", ...Object.keys(baselineFiles));
    git(root, "commit", "-q", "-m", "fixture baseline");
    const parent = git(root, "rev-parse", "HEAD");
    const capture = captureAgyHostCommitBaseline({ root, candidateCommit: parent, resultPath: "scratch/return.json" });
    assert.equal(capture.ok, true, capture.code);
    return run({ root, parent, baseline: capture.baseline });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

function commitFromObservedAdmission(input, dependencies) {
  const prior = assessAgyHostCommit(input);
  return commitAdmittedAgyReturn({ ...input, priorAdmission: prior }, dependencies);
}

test("AHE01 stages only the admitted child diff, runs normal commit and reads its exact parent/tree/paths", () => fixture(({ root, parent, baseline }) => {
  writeFileSync(join(root, "file.txt"), "after\n");
  for (const adapterVersion of [0, 3, "2", null]) {
    assert.equal(commitFromObservedAdmission({ adapterVersion, baseline,
      final: { outcome: "succeeded", changedPaths: ["file.txt"] }, allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-1" }).code, "AGY-HOST-COMMIT-ADAPTER-VERSION");
    assert.equal(git(root, "rev-parse", "HEAD"), parent);
    assert.equal(git(root, "diff", "--cached", "--name-only"), "");
  }
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-1",
  });
  assert.equal(result.ok, true, result.code);
  assert.equal(result.parent, parent);
  assert.deepEqual(result.paths, ["file.txt"]);
  assert.equal(git(root, "rev-parse", "HEAD"), result.commit);
  assert.equal(git(root, "show", "HEAD:file.txt"), "after");
  assert.match(git(root, "log", "-1", "--format=%B"), /Dispatch: AGY-EXAMPLE-1 \(goldfish\)/u);
  assert.match(git(root, "log", "-1", "--format=%B"), /^Agy-Host-Observed: v1$/mu);
  assert.equal(git(root, "status", "--porcelain"), "");
}));

test("AHE02 a path mismatch cannot stage or commit unrelated work", () => fixture(({ root, parent, baseline }) => {
  writeFileSync(join(root, "file.txt"), "after\n");
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["other.txt"] },
    allowedPaths: ["file.txt", "other.txt"], taskId: "AGY-EXAMPLE-2",
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  assert.equal(git(root, "rev-parse", "HEAD"), parent);
  assert.equal(git(root, "diff", "--cached", "--name-only"), "");
}));

test("AHE03 a real pre-commit hook may refuse the commit; no bypass or false success occurs", () => fixture(({ root, parent, baseline }) => {
  const marker = join(root, ".git", "hook-was-invoked");
  const hook = join(root, ".git", "hooks", "pre-commit");
  mkdirSync(join(root, ".git", "hooks"), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\nprintf invoked > "${marker}"\nexit 1\n`);
  chmodSync(hook, 0o700);
  writeFileSync(join(root, "file.txt"), "after\n");
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-3",
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-GUARD-OR-GIT-FAILED");
  assert.equal(readFileSync(marker, "utf8"), "invoked");
  assert.equal(git(root, "rev-parse", "HEAD"), parent);
  assert.equal(git(root, "diff", "--cached", "--name-only"), "file.txt");
}));

test("AHE04 a hook-mutated staged tree cannot pass the exact commit readback", () => fixture(({ root, parent, baseline }) => {
  const hook = join(root, ".git", "hooks", "pre-commit");
  mkdirSync(join(root, ".git", "hooks"), { recursive: true });
  writeFileSync(hook, "#!/bin/sh\nprintf 'changed by hook\\n' > file.txt\ngit add -- file.txt\n");
  chmodSync(hook, 0o700);
  writeFileSync(join(root, "file.txt"), "after\n");
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-4",
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-READBACK-MISMATCH");
  assert.notEqual(git(root, "rev-parse", "HEAD"), parent);
  assert.equal(git(root, "show", "HEAD:file.txt"), "changed by hook");
}));

test("AHE05 inherited Git index controls cannot redirect host staging or commit", () => fixture(({ root, parent, baseline }) => {
  const alternateIndex = join(root, ".git", "alternate-index");
  writeFileSync(join(root, "file.txt"), "after\n");
  const previous = process.env.GIT_INDEX_FILE;
  let result;
  try {
    process.env.GIT_INDEX_FILE = alternateIndex;
    result = commitFromObservedAdmission({
      baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
      allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-5",
    });
  } finally {
    if (previous === undefined) delete process.env.GIT_INDEX_FILE;
    else process.env.GIT_INDEX_FILE = previous;
  }
  assert.equal(result.ok, true, result.code);
  assert.equal(result.parent, parent);
  assert.equal(existsSync(alternateIndex), false);
  assert.equal(git(root, "rev-parse", "HEAD"), result.commit);
}));

test("AHE06 a commit written before a failed process response stays recovery-required, never no-delivery", () => fixture(({ root, parent, baseline }) => {
  writeFileSync(join(root, "file.txt"), "after\n");
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-6",
  }, { spawnSync(command, args, options) {
    const actual = spawnSync(command, args, options);
    if (args[2] === "commit" && actual.status === 0) {
      return { status: 7, stdout: actual.stdout, stderr: actual.stderr };
    }
    return actual;
  } });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-OUTCOME-UNKNOWN");
  assert.match(result.commit, /^[a-f0-9]{40}$/u);
  assert.notEqual(result.commit, parent);
  assert.equal(git(root, "rev-parse", "HEAD"), result.commit);
  assert.equal(git(root, "show", "HEAD:file.txt"), "after");
}));

test("AHE07 a timed-out commit with unchanged HEAD is still recovery-required", () => fixture(({ root, parent, baseline }) => {
  writeFileSync(join(root, "file.txt"), "after\n");
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-7",
  }, { spawnSync(command, args, options) {
    if (args[2] === "commit") return { status: null, error: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }) };
    return spawnSync(command, args, options);
  } });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-OUTCOME-UNKNOWN");
  assert.equal(result.commit, parent);
  assert.equal(git(root, "diff", "--cached", "--name-only"), "file.txt");
}));

test("AHE08 same-path content changed after admission cannot enter the host commit", () => fixture(({ root, parent, baseline }) => {
  writeFileSync(join(root, "file.txt"), "admitted\n");
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-8",
  }, { spawnSync(command, args, options) {
    // K-32: the stage call now leads with --literal-pathspecs, so the subcommand is found by name, not by position.
    if (args.slice(2, 4).includes("add")) writeFileSync(join(root, "file.txt"), "raced content\n");
    return spawnSync(command, args, options);
  } });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-CONTENT-DRIFT");
  assert.equal(git(root, "rev-parse", "HEAD"), parent);
  assert.equal(git(root, "show", ":file.txt"), "raced content");
}));

test("AHE09 an admitted deletion has no staged blob and still commits truthfully", () => fixture(({ root, parent, baseline }) => {
  rmSync(join(root, "file.txt"));
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-9",
  });
  assert.equal(result.ok, true, result.code);
  assert.equal(result.parent, parent);
  assert.deepEqual(result.paths, ["file.txt"]);
  assert.equal(git(root, "ls-files", "--", "file.txt"), "");
}));

test("AHE10 a same-path change after the host's first admission is refused before staging", () => fixture(({ root, parent, baseline }) => {
  writeFileSync(join(root, "file.txt"), "observed after return\n");
  const input = { baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-10" };
  const priorAdmission = assessAgyHostCommit(input);
  assert.equal(priorAdmission.ok, true, priorAdmission.code);
  writeFileSync(join(root, "file.txt"), "replaced before commit\n");
  const result = commitAdmittedAgyReturn({ ...input, priorAdmission });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-PRIOR-ADMISSION-DRIFT");
  assert.equal(git(root, "rev-parse", "HEAD"), parent);
  assert.equal(git(root, "diff", "--cached", "--name-only"), "");
}));

test("AHE11 no host-held prior admission cannot mint a commit", () => fixture(({ root, parent, baseline }) => {
  writeFileSync(join(root, "file.txt"), "after\n");
  const result = commitAdmittedAgyReturn({ baseline,
    final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-11" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-PRIOR-ADMISSION-DRIFT");
  assert.equal(git(root, "rev-parse", "HEAD"), parent);
  assert.equal(git(root, "diff", "--cached", "--name-only"), "");
}));

test("AHE12 a commit-msg hook cannot silently replace the admitted Dispatch trailer", () => fixture(({ root, parent, baseline }) => {
  const hook = join(root, ".git", "hooks", "commit-msg");
  mkdirSync(join(root, ".git", "hooks"), { recursive: true });
  writeFileSync(hook, "#!/bin/sh\nsed -i 's/AGY-EXAMPLE-12/OTHER-DISPATCH/' \"$1\"\n");
  chmodSync(hook, 0o700);
  writeFileSync(join(root, "file.txt"), "after\n");
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-12",
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-READBACK-MISMATCH");
  assert.notEqual(git(root, "rev-parse", "HEAD"), parent);
  assert.match(git(root, "log", "-1", "--format=%B"), /Dispatch: OTHER-DISPATCH/u);
}));

test("AHE13 a concurrent HEAD advance during readback cannot produce authored success", () => fixture(({ root, parent, baseline }) => {
  writeFileSync(join(root, "file.txt"), "after\n");
  let advanced = false;
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-13",
  }, { spawnSync(command, args, options) {
    const actual = spawnSync(command, args, options);
    if (!advanced && args[2] === "cat-file" && actual.status === 0) {
      advanced = true;
      git(root, "commit", "--allow-empty", "-qm", "concurrent host commit");
    }
    return actual;
  } });
  assert.equal(advanced, true);
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-READBACK-MISMATCH");
  assert.notEqual(result.commit, parent);
  assert.notEqual(git(root, "rev-parse", "HEAD"), result.commit);
}));

const BLANK_CONTEXT_PATCH = "diff --git a/file.txt b/file.txt\n--- a/file.txt\n+++ b/file.txt\n@@ -1,3 +1,3 @@\n one\n \n-two\n+three\n";

test("AHE14 a held patch file whose blank context lines end in a space is committed, not refused as trailing whitespace", () => fixture(({ root, parent, baseline }) => {
  writeFileSync(join(root, "held.patch"), BLANK_CONTEXT_PATCH);
  writeFileSync(join(root, "held.diff"), BLANK_CONTEXT_PATCH);
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["held.diff", "held.patch"] },
    allowedPaths: ["held.diff", "held.patch"], taskId: "AGY-EXAMPLE-14",
  });
  assert.equal(result.ok, true, result.code);
  assert.deepEqual(result.paths, ["held.diff", "held.patch"]);
  assert.equal(git(root, "show", "HEAD:held.patch"), BLANK_CONTEXT_PATCH.trimEnd());
  assert.equal(git(root, "status", "--porcelain"), "");
}));

test("AHE15 trailing whitespace in any other file is still refused by the diff check, and a patch file beside it does not excuse it", () => fixture(({ root, parent, baseline }) => {
  writeFileSync(join(root, "held.patch"), BLANK_CONTEXT_PATCH);
  writeFileSync(join(root, "file.txt"), "after \n");
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["file.txt", "held.patch"] },
    allowedPaths: ["file.txt", "held.patch"], taskId: "AGY-EXAMPLE-15",
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AGY-HOST-COMMIT-DIFF-CHECK");
  assert.equal(git(root, "rev-parse", "HEAD"), parent);
  // K-33 (Glossover, 29c): the refusal restores the empty index the admission found and names the flagged file, so recovery runs at once.
  assert.equal(git(root, "diff", "--cached", "--name-only"), "", "nothing is left staged");
  assert.deepEqual(result.detail, { reason: "staged-diff-whitespace", condition: "index-restored", paths: ["file.txt"] });
}));

test("AHE16 K-33: a generated file the project marks -whitespace in .gitattributes passes the same check; the check is never skipped", () => fixture(({ root, parent, baseline }) => {
  // The shape `payload migrate:create` writes: SQL in a template literal with a space before a tab and trailing blanks.
  writeFileSync(join(root, "0001_init.sql"), "CREATE TABLE \"items\" (\n \t\"id\" serial PRIMARY KEY NOT NULL \n);\n");
  const result = commitFromObservedAdmission({
    baseline, final: { outcome: "succeeded", changedPaths: ["0001_init.sql"] },
    allowedPaths: ["0001_init.sql"], taskId: "AGY-EXAMPLE-16",
  });
  assert.equal(result.ok, true, result.code);
  assert.equal(git(root, "rev-parse", "HEAD~1"), parent);
}, { ".gitattributes": "*.sql -whitespace\n" }));

// C66 WP-5 (greenfield F1): the declared RED evidence file is captured output. Unclaimed it stays untracked beside the host commit (the
// orchestrator lands it); claimed inside the briefed scope its trailing whitespace is no whitespace error of the source diff.
test("AHE17 C66 F1: an unclaimed declared RED evidence file is neither staged nor committed and does not stop the commit", () => fixture(({ root, parent, baseline }) => {
  const evidence = "evidence/AGY-EXAMPLE-17-red-evidence.txt";
  mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, evidence), "RED output \n");
  writeFileSync(join(root, "file.txt"), "after\n");
  const result = commitFromObservedAdmission({ baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] },
    allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-17", evidencePaths: [evidence] });
  assert.equal(result.ok, true, result.code);
  assert.deepEqual(result.paths, ["file.txt"]);
  assert.equal(git(root, "status", "--porcelain", "-uall"), `?? ${evidence}`, "the evidence file is left untracked, byte for byte");
  assert.equal(readFileSync(join(root, evidence), "utf8"), "RED output \n");
}));

test("AHE18 C66 F1: trailing whitespace in the claimed evidence file of this dispatch passes the diff check; the same in a source file or another dispatch's evidence file does not", () => fixture(({ root, parent, baseline }) => {
  mkdirSync(join(root, "evidence"));
  const own = "evidence/AGY-EXAMPLE-18-red-evidence.txt", other = "evidence/AGY-OTHER-1-red-evidence.txt";
  writeFileSync(join(root, own), "RED output \n");
  const input = { baseline, final: { outcome: "succeeded", changedPaths: [own] }, allowedPaths: [own], taskId: "AGY-EXAMPLE-18", evidencePaths: [own] };
  const committed = commitFromObservedAdmission(input);
  assert.equal(committed.ok, true, committed.code);
  assert.deepEqual(committed.paths, [own]);
  const next = captureAgyHostCommitBaseline({ root, candidateCommit: committed.commit, resultPath: "scratch/return.json" }).baseline;
  writeFileSync(join(root, other), "RED output \n");
  const refused = commitFromObservedAdmission({ ...input, baseline: next,
    final: { outcome: "succeeded", changedPaths: [other] }, allowedPaths: [other], evidencePaths: [] });
  assert.equal(refused.code, "AGY-HOST-COMMIT-DIFF-CHECK");
  assert.deepEqual(refused.detail.paths, [other]);
}));

// C67 TC2W (ADR-0124): a TRACKED, dirty declared generated path is not unstaged drift and is never staged; an undeclared one still is.
function withGenerated(root, parent, generatedPaths) {
  const capture = captureAgyHostCommitBaseline({ root, candidateCommit: parent, resultPath: "scratch/return.json", generatedPaths });
  assert.equal(capture.ok, true, capture.code);
  return capture.baseline;
}
test("AHE19 C67 TC2W: a dirty tracked declared generated path is no unstaged drift and is not in the commit", () => fixture(({ root, parent }) => {
  writeFileSync(join(root, "out.txt"), "regenerated\n");
  const baseline = withGenerated(root, parent, ["out.txt", "dist/"]);
  writeFileSync(join(root, "file.txt"), "after\n");
  const result = commitFromObservedAdmission({ baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] }, allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-19" });
  assert.equal(result.ok, true, result.code);
  assert.deepEqual(result.paths, ["file.txt"]);
  assert.equal(git(root, "show", "HEAD:out.txt"), "generated", "the committed tree keeps the old generated content");
  assert.equal(git(root, "status", "--porcelain"), "M out.txt", "the regenerated output stays dirty beside the commit");
}, { "out.txt": "generated\n" }));

test("AHE20 C67 TC2W: a dirty tracked undeclared path is still HOST-COMMIT-STAGED-DRIFT while a declared one beside it is ignored", () => fixture(({ root, parent }) => {
  writeFileSync(join(root, "out.txt"), "regenerated\n");
  const baseline = withGenerated(root, parent, ["out.txt"]);
  writeFileSync(join(root, "file.txt"), "after\n");
  const input = { baseline, final: { outcome: "succeeded", changedPaths: ["file.txt"] }, allowedPaths: ["file.txt"], taskId: "AGY-EXAMPLE-20" };
  const priorAdmission = assessAgyHostCommit(input);
  assert.equal(priorAdmission.code, "AGY-HOST-COMMIT-ADMITTED");
  // The stray tracked change appears only after the admission, right after staging.
  const spawn = (cmd, args, options) => {
    const run = spawnSync(cmd, args, options);
    if (args.includes("add")) writeFileSync(join(root, "other.txt"), "dirty\n");
    return run;
  };
  const refused = commitAdmittedAgyReturn({ ...input, priorAdmission }, { spawnSync: spawn });
  assert.equal(refused.code, "AGY-HOST-COMMIT-STAGED-DRIFT");
  assert.equal(git(root, "rev-parse", "HEAD"), parent);
},{ "out.txt": "generated\n", "other.txt": "o\n" }));

assert.equal(cases.length, 20,"the complete Agy Host Commit Execution corpus must be registered before execution begins");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: cases, fd: completionFd, maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
