// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { consentMarkerPath, recordConsentGiven } from "./onboarding-consent-marker.mjs";
import { tmpdir, devNull } from "node:os";
import { join } from "node:path";
import * as admission from "./agy-host-commit-admission.mjs";
import { captureAgyHostCommitBaseline, assessAgyHostCommit, observeAgyHostHead } from "./agy-host-commit-admission.mjs";
import { commitAdmittedAgyReturn, commitAdmittedNativeGoldfishReturn } from "./agy-host-commit-execution.mjs";
import { nativeGoldfishHookMessage } from "../hooks/native-goldfish-host.mjs";
import { sanitizeStopFailureDetail } from "./native-goldfish-host-finalizer.mjs";
import { redEvidencePath } from "./dispatch-briefing-build.mjs";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";

const cases = [];
function test(name, run) { cases.push({ id: name.slice(0, 5), name: name.slice(6), run }); }

function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), "agy-host-commit-"));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "one.mjs"), "export const one = 1;\n");
    git("add", "src/one.mjs");
    git("commit", "-qm", "fixture");
    const candidateCommit = git("rev-parse", "HEAD");
    return run({ root, git, candidateCommit, resultPath: "results/agy.json" });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
function capture(context) {
  const result = captureAgyHostCommitBaseline(context);
  assert.equal(result.ok, true, result.code);
  return result.baseline;
}

test("AHC01 admits only an exact, consent-bound diff after a clean baseline", () => fixture((context) => {
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  mkdirSync(join(context.root, "results"));
  writeFileSync(join(context.root, context.resultPath), "transport result\n");
  const result = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] });
  assert.equal(result.code, "AGY-HOST-COMMIT-ADMITTED");
  assert.deepEqual(result.paths, ["src/one.mjs"]);
  assert.equal(context.git("status", "--porcelain").includes("M src/one.mjs"), true);
}));

test("AHC02 refuses mismatched child claims and paths outside consent", () => fixture((context) => {
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: ["src/other.mjs"] }, allowedPaths: ["src/other.mjs"] }).code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/other.mjs"] }).code, "AGY-HOST-COMMIT-CONSENT-PATH");
}));

test("AHC03 refuses a changed HEAD or a staged file", () => fixture((context) => {
  const baseline = capture(context);
  assert.equal(observeAgyHostHead({ baseline }).code, "AGY-HOST-HEAD-UNCHANGED");
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  context.git("add", "src/one.mjs");
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] }).code, "AGY-HOST-COMMIT-DRIFT");
  context.git("commit", "-qm", "other actor");
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] }).code, "AGY-HOST-COMMIT-DRIFT");
  assert.equal(observeAgyHostHead({ baseline }).code, "AGY-HOST-HEAD-DRIFT");
  assert.equal(observeAgyHostHead({ baseline: { ...baseline, root: "/not-the-repository" } }).code, "AGY-HOST-HEAD-INPUT");
}));

test("AHC04 preserves preexisting untracked input and detects its mutation", () => fixture((context) => {
  writeFileSync(join(context.root, "request.json"), "original\n");
  const baseline = capture(context);
  writeFileSync(join(context.root, "request.json"), "changed\n");
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] }).code, "AGY-HOST-COMMIT-BASELINE-CHANGED");
}));

test("AHC05 rejects result collisions, symlinks and forged baseline entries", () => fixture((context) => {
  mkdirSync(join(context.root, "results"));
  writeFileSync(join(context.root, context.resultPath), "already present\n");
  assert.equal(captureAgyHostCommitBaseline(context).code, "AGY-HOST-BASELINE-RESULT-COLLISION");
  rmSync(join(context.root, context.resultPath));
  const baseline = capture(context);
  symlinkSync(join(context.root, "src", "one.mjs"), join(context.root, "src", "link.mjs"));
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: ["src/link.mjs"] }, allowedPaths: ["src/link.mjs"] }).code, "AGY-HOST-COMMIT-PATH-UNSAFE");
  assert.equal(assessAgyHostCommit({ baseline: { ...baseline, untracked: [{ path: "request.json", sha256: "not-a-digest" }] }, final: { changedPaths: ["src/link.mjs"] }, allowedPaths: ["src/link.mjs"] }).code, "AGY-HOST-COMMIT-INPUT");
}));

test("AHC06 rejects a rename unless both old and new paths are declared and allowed", () => fixture((context) => {
  const baseline = capture(context);
  context.git("mv", "src/one.mjs", "src/two.mjs");
  context.git("reset", "-q", "HEAD");
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: ["src/two.mjs"] }, allowedPaths: ["src/two.mjs"] }).code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  const result = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs", "src/two.mjs"] }, allowedPaths: ["src/one.mjs", "src/two.mjs"] });
  assert.equal(result.code, "AGY-HOST-COMMIT-ADMITTED");
}));

test("AHC07 names the unignored Pipeline working files instead of a bare path mismatch, and still admits once they are ignored", () => fixture((context) => {
  const route = "evidence/dispatch-route-ALF-X.json";
  const writeRoute = () => { mkdirSync(join(context.root, "evidence"), { recursive: true }); writeFileSync(join(context.root, route), "{}\n"); };
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  writeRoute();
  const named = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] });
  assert.equal(named.code, "AGY-HOST-COMMIT-PIPELINE-PATH-UNIGNORED");
  assert.deepEqual(named.pipelinePaths, [route]);
  mkdirSync(join(context.root, "scratch", "pkg"), { recursive: true });
  writeFileSync(join(context.root, "scratch", "pkg", "x.txt"), "x\n");
  assert.deepEqual(assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] }).pipelinePaths, [route, "scratch/pkg/x.txt"]);
  // A mismatch that the Pipeline paths do not explain keeps the unchanged refusal.
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: ["src/other.mjs"] }, allowedPaths: ["src/other.mjs"] }).code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  // Control: the same dispatch in a project that ignores the working directories before the baseline is admitted.
  rmSync(join(context.root, "evidence"), { recursive: true, force: true });
  rmSync(join(context.root, "scratch"), { recursive: true, force: true });
  context.git("checkout", "--", "src/one.mjs");
  writeFileSync(join(context.root, ".gitignore"), "/evidence/\n/scratch/\n");
  context.git("add", ".gitignore");
  context.git("commit", "-qm", "ignore the Pipeline working directories");
  const ignored = capture({ ...context, candidateCommit: context.git("rev-parse", "HEAD") });
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  writeRoute();
  assert.equal(assessAgyHostCommit({ baseline: ignored, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] }).code, "AGY-HOST-COMMIT-ADMITTED");
}));

test("AHC08 the host hook prints a runnable repair for the unignored Pipeline paths", () => {
  const message = nativeGoldfishHookMessage({ status: "recovery-required", code: "AGY-HOST-COMMIT-PIPELINE-PATH-UNIGNORED", commit: null, record: null });
  assert.match(message, /AGY-HOST-COMMIT-PIPELINE-PATH-UNIGNORED/u);
  assert.match(message, /Repair: add the lines \/evidence\/ and \/scratch\/ to the project's \.gitignore and commit that change/u);
  assert.match(message, /Orchestrator route[^:]*: .*Dispatch: <dispatchId> \(goldfish\).*dispatch-record-write\.mjs/u);
  assert.match(message, /No commit or authorship record is claimed/u);
});

test("AHC09 AC-164: a drift names which sub-condition fired and the staged paths, code unchanged", () => fixture((context) => {
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  context.git("add", "src/one.mjs");
  const staged = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] });
  assert.equal(staged.code, "AGY-HOST-COMMIT-DRIFT");
  assert.deepEqual(staged.detail, { conditions: ["index-staged"], stagedPaths: ["src/one.mjs"] });
  context.git("commit", "-qm", "other actor");
  const moved = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] });
  assert.equal(moved.code, "AGY-HOST-COMMIT-DRIFT");
  assert.deepEqual(moved.detail, { conditions: ["head-moved"] });
}));

test("AHC10 AC-164: a path mismatch names the extra and the missing paths, at most five each, repository-relative", () => fixture((context) => {
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  mkdirSync(join(context.root, "docs"));
  for (let i = 0; i < 7; i += 1) writeFileSync(join(context.root, "docs", `n${i}.md`), "x\n");
  const result = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs", "src/never.mjs"] }, allowedPaths: ["src/one.mjs", "src/never.mjs"] });
  assert.equal(result.code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  assert.deepEqual(result.detail.extraPaths, [0, 1, 2, 3, 4].map((i) => `docs/n${i}.md`));
  assert.deepEqual(result.detail.missingPaths, ["src/never.mjs"]);
  assert.equal(result.detail.extraCount, 7);
  assert.equal(JSON.stringify(result).includes(context.root), false);
}));

test("AHC11 AC-164: a consent-path refusal names the paths outside the consent", () => fixture((context) => {
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  const consent = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/other.mjs"] });
  assert.equal(consent.code, "AGY-HOST-COMMIT-CONSENT-PATH");
  assert.deepEqual(consent.detail, { outsideAllowed: ["src/one.mjs"] });
}));

test("AHC12 AC-164: the hook notice prints a short sentence derived from the code and the detail", () => {
  const result = { status: "recovery-required", code: "AGY-HOST-COMMIT-PATH-MISMATCH", commit: null, record: null,
    detail: { extraPaths: ["docs/n0.md"], missingPaths: ["src/never.mjs"], extraCount: 1 } };
  const message = nativeGoldfishHookMessage(result);
  assert.match(message, /AGY-HOST-COMMIT-PATH-MISMATCH/u);
  assert.match(message, /docs\/n0\.md/u);
  assert.match(message, /src\/never\.mjs/u);
  const stop = nativeGoldfishHookMessage(null, { stopFailure: { code: "AGY-HOST-COMMIT-DRIFT", dispatchId: "X-1", observedAt: "2026-11-02T00:00:00.000Z",
    stage: null, reason: null, detail: { conditions: ["head-moved"] } } });
  assert.match(stop, /AGY-HOST-COMMIT-DRIFT/u);
  assert.match(stop, /head-moved/u);
});

const oneEdit = { final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] };
function siblingCommit(context, file, text) {
  mkdirSync(join(context.root, "src"), { recursive: true });
  writeFileSync(join(context.root, file), text);
  context.git("add", file);
  context.git("commit", "-qm", "sibling host commit");
  return context.git("rev-parse", "HEAD");
}

test("AHC13 AC-108: a sibling commit on disjoint paths that moved HEAD is admitted against the new HEAD", () => fixture((context) => {
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  const head = siblingCommit(context, "src/sibling.mjs", "export const s = 1;\n");
  const result = assessAgyHostCommit({ baseline, ...oneEdit });
  assert.equal(result.code, "AGY-HOST-COMMIT-ADMITTED", JSON.stringify(result));
  assert.equal(result.candidateCommit, head, "the admission carries the HEAD it admitted against");
  assert.equal(result.baselineCommit, baseline.candidateCommit);
  assert.deepEqual(result.paths, ["src/one.mjs"]);
  assert.equal(baseline.candidateCommit === head, false, "the recorded baseline is not rewritten");
}));

test("AHC14 AC-108: a sibling commit that touched an allowed or claimed path keeps AGY-HOST-COMMIT-DRIFT", () => fixture((context) => {
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  siblingCommit(context, "src/other.mjs", "export const o = 1;\n");
  const claimed = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] });
  assert.equal(claimed.code, "AGY-HOST-COMMIT-ADMITTED", "disjoint sibling is tolerated");
  const allowedOverlap = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs", "src/other.mjs"] });
  assert.equal(allowedOverlap.code, "AGY-HOST-COMMIT-DRIFT");
  assert.deepEqual(allowedOverlap.detail, { conditions: ["head-moved"] });
}));

test("AHC15 AC-108: a baseline that is not an ancestor of HEAD (history rewritten) keeps AGY-HOST-COMMIT-DRIFT", () => fixture((context) => {
  const baseline = capture(context);
  context.git("checkout", "-q", "--orphan", "rewritten");
  context.git("rm", "-rqf", "--cached", ".");
  writeFileSync(join(context.root, "src", "elsewhere.mjs"), "export const e = 1;\n");
  context.git("add", "src/elsewhere.mjs");
  context.git("commit", "-qm", "unrelated history");
  const result = assessAgyHostCommit({ baseline, ...oneEdit });
  assert.equal(result.code, "AGY-HOST-COMMIT-DRIFT");
  assert.deepEqual(result.detail, { conditions: ["head-moved"] });
}));

test("AHC16 AC-108: a moved HEAD plus a staged change still drifts, naming both conditions", () => fixture((context) => {
  const baseline = capture(context);
  siblingCommit(context, "src/sibling.mjs", "export const s = 1;\n");
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  context.git("add", "src/one.mjs");
  const result = assessAgyHostCommit({ baseline, ...oneEdit });
  assert.equal(result.code, "AGY-HOST-COMMIT-DRIFT");
  assert.deepEqual(result.detail.conditions, ["head-moved", "index-staged"]);
}));

test("AHC17 a re-dispatch may claim the untracked file its stopped predecessor left, inside its consent only; every other baseline file stays preserved", () => fixture((context) => {
  const left = "src/left.mjs";
  writeFileSync(join(context.root, left), "export const left = 1;\n");
  writeFileSync(join(context.root, "request.json"), "original\n");
  const baseline = capture(context);
  writeFileSync(join(context.root, left), "export const left = 2;\n");
  const admitted = assessAgyHostCommit({ baseline, final: { changedPaths: [left] }, allowedPaths: [left] });
  assert.equal(admitted.code, "AGY-HOST-COMMIT-ADMITTED");
  assert.deepEqual(admitted.paths, [left]);
  // Not claimed: the changed baseline file stays a refusal. Claimed outside the consent: not reclaimed, so it stays a refusal too.
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs", left] }).code, "AGY-HOST-COMMIT-BASELINE-CHANGED");
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: [left] }, allowedPaths: ["src/one.mjs"] }).code, "AGY-HOST-COMMIT-BASELINE-CHANGED");
  // Another baseline file changed beside the claimed one: refused.
  writeFileSync(join(context.root, "request.json"), "changed\n");
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: [left] }, allowedPaths: [left] }).code, "AGY-HOST-COMMIT-BASELINE-CHANGED");
  // A claimed file the child deleted is not an actual change of an untracked file: the claim is unbacked.
  writeFileSync(join(context.root, "request.json"), "original\n");
  rmSync(join(context.root, left));
  assert.equal(assessAgyHostCommit({ baseline, final: { changedPaths: [left] }, allowedPaths: [left] }).code, "AGY-HOST-COMMIT-PATH-MISMATCH");
}));

// C66 WP-5 (S5 change B, greenfield F1): the briefed RED evidence file of the dispatch is written by the Goldfish beside its work, is "not a changed path"
// in the briefing, and used to be an extra untracked path (every item-governed slice ended in AGY-HOST-COMMIT-PATH-MISMATCH and a manual recovery).
const evidencePath = "evidence/AGY-EX-1-red-evidence.txt";
test("AHC18 C66 F1: the declared RED evidence file of the dispatch, left untracked and unclaimed, is no extra path; every other untracked file still is", () => fixture((context) => {
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  mkdirSync(join(context.root, "evidence"));
  writeFileSync(join(context.root, evidencePath), "RED output\n");
  const input = { baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] };
  assert.equal(assessAgyHostCommit(input).code, "AGY-HOST-COMMIT-PATH-MISMATCH", "without the declaration the file is an extra path, as before");
  const admitted = assessAgyHostCommit({ ...input, evidencePaths: [evidencePath] });
  assert.equal(admitted.code, "AGY-HOST-COMMIT-ADMITTED");
  assert.deepEqual(admitted.paths, ["src/one.mjs"], "the evidence file is never part of the admitted (and committed) set");
  // Only the literal declared path: another dispatch's evidence file, a sibling file under evidence/ and a stray file are all still extra.
  for (const stray of ["evidence/OTHER-1-red-evidence.txt", "evidence/AGY-EX-1-notes.txt", "src/stray.mjs"]) {
    writeFileSync(join(context.root, stray), "x\n");
    const refused = assessAgyHostCommit({ ...input, evidencePaths: [evidencePath] });
    assert.equal(refused.code, "AGY-HOST-COMMIT-PATH-MISMATCH", stray);
    assert.deepEqual(refused.detail.extraPaths, [stray]);
    rmSync(join(context.root, stray));
  }
}));

test("AHC19 C66 F1: a claimed evidence file is an ordinary claim (consent-bound), and a tracked evidence file that changed is still an extra path", () => fixture((context) => {
  const baseline = capture(context);
  mkdirSync(join(context.root, "evidence"));
  writeFileSync(join(context.root, evidencePath), "RED output\n");
  const claimed = { baseline, final: { changedPaths: [evidencePath] }, evidencePaths: [evidencePath] };
  assert.equal(assessAgyHostCommit({ ...claimed, allowedPaths: ["src/one.mjs"] }).code, "AGY-HOST-COMMIT-CONSENT-PATH");
  assert.deepEqual(assessAgyHostCommit({ ...claimed, allowedPaths: [evidencePath] }).paths, [evidencePath]);
  context.git("add", evidencePath); context.git("commit", "-qm", "evidence landed");
  const moved = capture({ ...context, candidateCommit: context.git("rev-parse", "HEAD") });
  writeFileSync(join(context.root, evidencePath), "RED output, rewritten\n");
  const refused = assessAgyHostCommit({ baseline: moved, final: { changedPaths: [] }, allowedPaths: ["src/one.mjs"], evidencePaths: [evidencePath] });
  assert.equal(refused.code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  assert.deepEqual(refused.detail.extraPaths, [evidencePath]);
}));

test("AHC20 C66 F1: the evidence file its stopped predecessor left may be rewritten by the re-dispatch; the declaration is derived from the binding, literally", () => fixture((context) => {
  mkdirSync(join(context.root, "evidence"));
  writeFileSync(join(context.root, evidencePath), "first RED\n");
  const baseline = capture(context);
  writeFileSync(join(context.root, evidencePath), "second RED\n");
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  const input = { baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] };
  assert.equal(assessAgyHostCommit(input).code, "AGY-HOST-COMMIT-BASELINE-CHANGED");
  assert.equal(assessAgyHostCommit({ ...input, evidencePaths: [evidencePath] }).code, "AGY-HOST-COMMIT-ADMITTED");
  const declared = (binding) => admission.declaredRedEvidencePaths(binding);
  const locator = { criterionLocator: { sourcePath: "specs/feat-a/spec.md" } };
  assert.deepEqual(declared({ dispatchId: "AGY-EX-1", allowedPaths: [] }), ["evidence/AGY-EX-1-red-evidence.txt"]);
  assert.deepEqual(declared({ dispatchId: "AGY-EX-1", itemDelivery: locator }), ["evidence/AGY-EX-1-red-evidence.txt", "specs/feat-a/evidence/AGY-EX-1-red-evidence.txt"]);
  assert.deepEqual(declared({ dispatchId: "AGY-EX-1", itemDelivery: { criterionLocator: { sourcePath: "docs/spec.md" } } }), ["evidence/AGY-EX-1-red-evidence.txt"]);
  for (const bad of ["", "../x", "a/b", "a*", undefined, 7]) assert.deepEqual(declared({ dispatchId: bad }), [], String(bad));
  assert.deepEqual(declared(null), []);
}));

// C66 TK (toil T33): the enrollment-consent lock is a Pipeline-owned transient file next to the consent marker. While another process holds it, a parallel
// host commit used to see it as a foreign changed path (NATIVE-HOST-COMMIT-PATH-MISMATCH) and the whole stop failed. The writer's own bytes are used below.
const lockPath = ".agent-pipeline/onboarding-consent.json.lock";
function realLockBytes() {
  const holder = mkdtempSync(join(tmpdir(), "agy-host-lock-source-"));
  try {
    let seen = null;
    recordConsentGiven({ rootDir: holder, deps: { atomicWriteFileSyncFn: () => { seen = readFileSync(`${consentMarkerPath(holder)}.lock`, "utf8"); } } });
    assert.notEqual(seen, null, "the writer holds the lock while it writes");
    return seen;
  } finally { rmSync(holder, { recursive: true, force: true }); }
}
function putLock(root, bytes) { mkdirSync(join(root, ".agent-pipeline"), { recursive: true }); writeFileSync(join(root, lockPath), bytes); }
const claimOne = (baseline) => ({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] });

test("AHC21 C66 TK: the consent lock, untracked and holding the writer's own descriptor, is no extra path (present at the stop, appearing after, or in the baseline and gone)", () => fixture((context) => {
  const bytes = realLockBytes();
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  putLock(context.root, bytes);
  const admitted = assessAgyHostCommit(claimOne(baseline));
  assert.equal(admitted.code, "AGY-HOST-COMMIT-ADMITTED");
  assert.deepEqual(admitted.paths, ["src/one.mjs"], "the lock is never part of the admitted (and committed) set");
  // Held while the baseline is captured, released before the stop: the baseline must not preserve it, or its disappearance reads as a mutated input.
  context.git("checkout", "-q", "--", "src/one.mjs");
  const heldBaseline = capture(context);
  assert.deepEqual(heldBaseline.untracked, [], "the baseline records no transient lock");
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  rmSync(join(context.root, lockPath));
  assert.equal(assessAgyHostCommit(claimOne(heldBaseline)).code, "AGY-HOST-COMMIT-ADMITTED");
  // A baseline written before this change may still list the lock; once the lock is gone it is no mutated input either.
  const legacy = { ...baseline, untracked: [{ path: lockPath, sha256: "0".repeat(64) }] };
  assert.equal(assessAgyHostCommit(claimOne(legacy)).code, "AGY-HOST-COMMIT-ADMITTED");
}));

test("AHC22 C66 TK: the exclusion is one exact path of one valid descriptor: every other file stays a foreign path", () => fixture((context) => {
  const bytes = realLockBytes();
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  const descriptor = JSON.parse(bytes);
  const refused = (path, why) => {
    const result = assessAgyHostCommit(claimOne(baseline));
    assert.equal(result.code, "AGY-HOST-COMMIT-PATH-MISMATCH", why);
    assert.deepEqual(result.detail.extraPaths, [path], why);
  };
  for (const [why, content] of [["not JSON", "garbage\n"], ["empty", ""], ["another schema", JSON.stringify({ ...descriptor, schema: "pipeline.other.v1" })],
    ["an extra key", JSON.stringify({ ...descriptor, extra: 1 })], ["a missing key", JSON.stringify({ schema: descriptor.schema })], ["an array", "[]"]]) {
    putLock(context.root, content);
    refused(lockPath, why);
    rmSync(join(context.root, lockPath));
  }
  // Only the exact path: a lookalike, the recovery guard file, a product file ending in .lock and the same name elsewhere are all extra.
  for (const stray of [".agent-pipeline/onboarding-consent.json.lock.recover", ".agent-pipeline/other.lock", "src/x.lock", "src/.agent-pipeline/onboarding-consent.json.lock", "onboarding-consent.json.lock"]) {
    mkdirSync(join(context.root, stray, ".."), { recursive: true });
    writeFileSync(join(context.root, stray), bytes);
    refused(stray, stray);
    rmSync(join(context.root, stray));
  }
  // A symlink at the lock path is not the writer's regular file.
  mkdirSync(join(context.root, ".agent-pipeline"), { recursive: true });
  const outside = mkdtempSync(join(tmpdir(), "agy-host-lock-target-"));
  try {
    writeFileSync(join(outside, "target"), bytes);
    symlinkSync(join(outside, "target"), join(context.root, lockPath));
    refused(lockPath, "a symlink");
  } finally { rmSync(outside, { recursive: true, force: true }); }
}));

test("AHC23 C66 TK: a tracked lock path that changed, and a lock the child claims, are ordinary paths", () => fixture((context) => {
  const bytes = realLockBytes();
  putLock(context.root, "tracked on purpose\n");
  context.git("add", lockPath); context.git("commit", "-qm", "tracked lock");
  const moved = capture({ ...context, candidateCommit: context.git("rev-parse", "HEAD") });
  putLock(context.root, bytes);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  const refused = assessAgyHostCommit(claimOne(moved));
  assert.equal(refused.code, "AGY-HOST-COMMIT-PATH-MISMATCH", "a tracked path is never excluded");
  assert.deepEqual(refused.detail.extraPaths, [lockPath]);
  context.git("checkout", "-q", "--", "src/one.mjs");
  context.git("rm", "-q", "--cached", lockPath); context.git("commit", "-qm", "untrack");
  const baseline = capture({ ...context, candidateCommit: context.git("rev-parse", "HEAD") });
  const claimed = assessAgyHostCommit({ baseline, final: { changedPaths: [lockPath] }, allowedPaths: [lockPath] });
  assert.equal(claimed.code, "AGY-HOST-COMMIT-ADMITTED", "a claim inside the consent is an ordinary claim");
  assert.deepEqual(claimed.paths, [lockPath]);
}));

// C67 TC2 (ADR-0124): a declared generated path is not a dirty baseline and never part of the host commit.
function generatedFixture(context) {
  mkdirSync(join(context.root, "dist"));
  writeFileSync(join(context.root, "dist", "app.js"), "built 1\n");
  context.git("add", "dist/app.js"); context.git("commit", "-qm", "tracked build output");
  const candidateCommit = context.git("rev-parse", "HEAD");
  writeFileSync(join(context.root, "dist", "app.js"), "built 2\n");
  writeFileSync(join(context.root, "dist", "new.js"), "fresh output\n");
  mkdirSync(join(context.root, "public"));
  writeFileSync(join(context.root, "public", "x.js"), "bundle\n");
  return { ...context, candidateCommit };
}
const generated = ["dist/", "public/x.js"];

test("AHC24 C67 TC2: a dirty declared generated path, tracked or untracked, is captured, not AGY-HOST-BASELINE-DIRTY; a dirty undeclared path still refuses and names its path", () => fixture((context) => {
  assert.equal(Object.hasOwn(capture(context), "generatedPaths"), false, "no declaration, no key on the baseline");
  const set = generatedFixture(context);
  const without = captureAgyHostCommitBaseline(set);
  assert.equal(without.code, "AGY-HOST-BASELINE-DIRTY", "without the declaration the dirty output stops the dispatch, as before");
  assert.deepEqual(without.dirtyPaths, ["dist/app.js"]);
  const captured = captureAgyHostCommitBaseline({ ...set, generatedPaths: generated });
  assert.equal(captured.code, "AGY-HOST-BASELINE-CAPTURED", JSON.stringify(captured));
  assert.deepEqual(captured.baseline.untracked, [], "declared untracked output is outside the baseline digests");
  assert.deepEqual(captured.baseline.generatedPaths, generated);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  const dirty = captureAgyHostCommitBaseline({ ...set, generatedPaths: generated });
  assert.equal(dirty.code, "AGY-HOST-BASELINE-DIRTY");
  assert.deepEqual(dirty.dirtyPaths, ["src/one.mjs"], "only the undeclared path is named");
  context.git("checkout", "-q", "--", "src/one.mjs");
  context.git("add", "dist/app.js");
  const staged = captureAgyHostCommitBaseline({ ...set, generatedPaths: generated });
  assert.equal(staged.code, "AGY-HOST-BASELINE-DIRTY", "a staged declared path still refuses: the index would carry it into the commit");
}));

test("AHC25 C67 TC2: the regenerated declared output is no extra path and is never admitted; an undeclared stray still is, and a declared path that is also allowed stays an ordinary claim", () => fixture((context) => {
  const set = generatedFixture(context);
  const baseline = captureAgyHostCommitBaseline({ ...set, generatedPaths: generated }).baseline;
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  writeFileSync(join(context.root, "dist", "app.js"), "built 3\n");
  writeFileSync(join(context.root, "dist", "more.js"), "more output\n");
  const input = { baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] };
  const admitted = assessAgyHostCommit(input);
  assert.equal(admitted.code, "AGY-HOST-COMMIT-ADMITTED", JSON.stringify(admitted));
  assert.deepEqual(admitted.paths, ["src/one.mjs"], "no declared generated path is staged or committed");
  writeFileSync(join(context.root, "src", "stray.mjs"), "x\n");
  const refused = assessAgyHostCommit(input);
  assert.equal(refused.code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  assert.deepEqual(refused.detail.extraPaths, ["src/stray.mjs"]);
  rmSync(join(context.root, "src", "stray.mjs"));
  const claimed = assessAgyHostCommit({ baseline, final: { changedPaths: ["dist/app.js", "src/one.mjs"] }, allowedPaths: ["dist/app.js", "src/one.mjs"] });
  assert.equal(claimed.code, "AGY-HOST-COMMIT-ADMITTED", "a path that is also in allowedPaths is not excluded");
  assert.deepEqual(claimed.paths, ["dist/app.js", "src/one.mjs"]);
  const without = assessAgyHostCommit({ ...input, baseline: { ...baseline, generatedPaths: undefined } });
  assert.equal(without.code, "AGY-HOST-COMMIT-PATH-MISMATCH", "without the declaration the output is an extra path, as before");
}));

test("AHC26 C67 TC2: a malformed generatedPaths value is refused at capture and in a forged baseline", () => fixture((context) => {
  const set = generatedFixture(context);
  const many = Array.from({ length: 17 }, (_, index) => `gen${index}/`);
  for (const bad of ["dist/", [], [5], [""], ["/abs/"], ["../x/"], ["a\\b"], ["dist/", "dist/"], many]) {
    assert.equal(captureAgyHostCommitBaseline({ ...set, generatedPaths: bad }).code, "AGY-HOST-BASELINE-INPUT", JSON.stringify(bad));
  }
  const baseline = captureAgyHostCommitBaseline({ ...set, generatedPaths: generated }).baseline;
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  for (const bad of ["dist/", [], ["../x/"], many]) {
    assert.equal(assessAgyHostCommit({ baseline: { ...baseline, generatedPaths: bad }, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] }).code, "AGY-HOST-COMMIT-INPUT", JSON.stringify(bad));
  }
}));

// C68 D5 (R2/X5): a host commit of dispatch A admits the files of another RUNNING registered dispatch B (reserved write scope read from the registered
// pending state, never from a claim); they stay untracked and uncommitted. A path no running reservation owns still refuses.
function registerRunning(context, dispatchId, allowedPaths, extra = {}) {
  const directory = join(context.root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `pending-${dispatchId}.json`), JSON.stringify({ runner: "claude", createdAtMs: Date.now(),
    binding: { dispatchId, candidateCommit: context.candidateCommit, allowedPaths, ...extra } }));
}
const aClaim = { final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] };

test("AHC27 C68 D5 R2/X5: files in the reserved scope of another running registered dispatch are no extra path of this host commit; a stray file still is", () => fixture((context) => {
  registerRunning(context, "D5-A", ["src/one.mjs"]);
  registerRunning(context, "D5-B", ["src/b-early.mjs", "src/b-one.mjs", "specs/b/notes.md"]);
  writeFileSync(join(context.root, "src", "b-early.mjs"), "b started before A launched\n");
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  writeFileSync(join(context.root, "src", "b-one.mjs"), "b work\n");
  mkdirSync(join(context.root, "specs", "b"), { recursive: true });
  writeFileSync(join(context.root, "specs", "b", "notes.md"), "b notes\n");
  const admitted = assessAgyHostCommit({ baseline, ...aClaim });
  assert.equal(admitted.code, "AGY-HOST-COMMIT-ADMITTED", JSON.stringify(admitted));
  assert.deepEqual(admitted.paths, ["src/one.mjs"], "B's files are never part of A's commit");
  writeFileSync(join(context.root, "src", "b-early.mjs"), "b keeps writing the file that was present at A's launch\n");
  assert.equal(assessAgyHostCommit({ baseline, ...aClaim }).code, "AGY-HOST-COMMIT-ADMITTED", "a sibling's baseline file that changes is not a changed baseline of A");
  writeFileSync(join(context.root, "src", "stray.mjs"), "an Elephant file nobody reserved\n");
  const refused = assessAgyHostCommit({ baseline, ...aClaim });
  assert.equal(refused.code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  assert.deepEqual(refused.detail.extraPaths, ["src/stray.mjs"], "only the unreserved path is named");
}));

test("AHC28 C68 D5 R2/X5: only a RUNNING reservation protects a path (a stopped or recorded sibling does not), and an A scope that equals no sibling stays its own", () => fixture((context) => {
  registerRunning(context, "D5-A", ["src/one.mjs"]);
  registerRunning(context, "D5-B", ["src/b-one.mjs"]);
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  writeFileSync(join(context.root, "src", "b-one.mjs"), "b work\n");
  assert.equal(assessAgyHostCommit({ baseline, ...aClaim }).code, "AGY-HOST-COMMIT-ADMITTED");
  mkdirSync(join(context.root, "evidence"), { recursive: true });
  writeFileSync(join(context.root, "evidence", "dispatch-record-D5-B.json"), "{}\n");
  const settled = assessAgyHostCommit({ baseline, ...aClaim });
  assert.equal(settled.code, "AGY-HOST-COMMIT-PATH-MISMATCH", "B has a dispatch record: it no longer runs and owns nothing");
  assert.deepEqual(settled.detail.extraPaths, ["evidence/dispatch-record-D5-B.json", "src/b-one.mjs"]);
  rmSync(join(context.root, "evidence", "dispatch-record-D5-B.json"));
  registerRunning(context, "D5-C", ["src/c-one.mjs"], { itemDelivery: { checks: [{ path: "src/c-check.test.mjs", dependencies: ["src/c-dep.mjs"] }] } });
  writeFileSync(join(context.root, "src", "c-check.test.mjs"), "c check\n");
  writeFileSync(join(context.root, "src", "c-dep.mjs"), "c dependency\n");
  assert.equal(assessAgyHostCommit({ baseline, ...aClaim }).code, "AGY-HOST-COMMIT-ADMITTED", "a running sibling's briefed check and dependency files are part of its reservation");
}));

test("AHC29 C68 D5 R2/X5: the reservation read is an opt-in of the plain baseline; a baseline without the flag (and the item-governed route's) keeps the strict comparison, and a forged flag value is refused", () => fixture((context) => {
  registerRunning(context, "D5-A", ["src/one.mjs"]);
  registerRunning(context, "D5-B", ["src/b-one.mjs"]);
  const baseline = capture(context);
  assert.equal(baseline.siblingReservations, true, "the plain capture sets the opt-in");
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  writeFileSync(join(context.root, "src", "b-one.mjs"), "b work\n");
  const { siblingReservations: _flag, ...strict } = baseline;
  const refused = assessAgyHostCommit({ baseline: strict, ...aClaim });
  assert.equal(refused.code, "AGY-HOST-COMMIT-PATH-MISMATCH", "without the opt-in the sibling's file is an extra path, as before");
  assert.deepEqual(refused.detail.extraPaths, ["src/b-one.mjs"]);
  for (const forged of [false, "true", 1, null]) assert.equal(assessAgyHostCommit({ baseline: { ...baseline, siblingReservations: forged }, ...aClaim }).code, "AGY-HOST-COMMIT-INPUT", JSON.stringify(forged));
}));

// C71 B (W6): the Claude Code Windows greenfield run reported 13 of 26 Goldfish returns refused with AGY-HOST-COMMIT-PATH-MISMATCH around the RED evidence file.
// AHC30 measures the premise against the REAL builder (redEvidencePath names the path in the briefing) and the REAL derivation (declaredRedEvidencePaths reads the
// stored binding), for the package shapes the generator can produce: the path the briefing names is always one the host derives, and a return that wrote it is admitted.
// AHC31 pins the other half: the check stays closed, so a path the package does not name (another capture file, another id, another feature) still refuses and is named.
const briefedShapes = [
  { id: "GF-1", spec: "specs/todo-app/spec.md", sourcePath: "specs/todo-app/spec.md" },
  { id: "GF-2", spec: undefined, sourcePath: "specs/todo-app/spec.md" },
  { id: "GF-3", spec: "specs/todo-app/sub/spec.md", sourcePath: "specs/todo-app/sub/spec.md" },
  { id: "gf-4.r2", spec: "specs/todo.app/spec.md", sourcePath: "specs/todo.app/spec.md" },
];
test("AHC30 C71 B W6: the RED evidence path the briefing names is always a path the host derives from the binding, and a return that wrote it is admitted", () => {
  for (const shape of briefedShapes) {
    const named = redEvidencePath({ id: shape.id, spec: shape.spec, criterion: "AC-1", paths: ["src/one.test.mjs"], check: "src/one.test.mjs" });
    const binding = { dispatchId: shape.id, itemDelivery: { criterionLocator: { sourcePath: shape.sourcePath } } };
    const declared = admission.declaredRedEvidencePaths(binding);
    assert.ok(declared.includes(named), `${shape.id}: the briefing names ${named}, the host derives ${declared.join(", ")}`);
    fixture((context) => {
      const baseline = capture(context);
      writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
      mkdirSync(join(context.root, ...named.split("/").slice(0, -1)), { recursive: true });
      writeFileSync(join(context.root, named), "RED output\n");
      const input = { baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] };
      assert.equal(assessAgyHostCommit(input).code, "AGY-HOST-COMMIT-PATH-MISMATCH", `${shape.id}: without the declaration the file is an extra path`);
      const admitted = assessAgyHostCommit({ ...input, evidencePaths: declared });
      assert.equal(admitted.code, "AGY-HOST-COMMIT-ADMITTED", shape.id);
      assert.deepEqual(admitted.paths, ["src/one.mjs"], `${shape.id}: the evidence file is never part of the admitted set`);
    });
  }
});

test("AHC31 C71 B W6: a RED-looking path the package does not name still refuses and is named: another capture file, another id, another feature, another spelling", () => fixture((context) => {
  const binding = { dispatchId: "GF-1", itemDelivery: { criterionLocator: { sourcePath: "specs/todo-app/spec.md" } } };
  const declared = admission.declaredRedEvidencePaths(binding);
  assert.deepEqual(declared, ["evidence/GF-1-red-evidence.txt", "specs/todo-app/evidence/GF-1-red-evidence.txt"]);
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  const input = { baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"], evidencePaths: declared };
  for (const stray of ["specs/todo-app/evidence/GF-1-green-evidence.txt", "specs/todo-app/evidence/GF-1-check-1.txt", "specs/other-app/evidence/GF-1-red-evidence.txt",
    "specs/todo-app/evidence/GF-2-red-evidence.txt", "specs/todo-app/evidence/gf-1-red-evidence.txt", "specs/todo-app/notes/GF-1-red-evidence.txt"]) {
    mkdirSync(join(context.root, ...stray.split("/").slice(0, -1)), { recursive: true });
    writeFileSync(join(context.root, stray), "x\n");
    const refused = assessAgyHostCommit(input);
    assert.equal(refused.code, "AGY-HOST-COMMIT-PATH-MISMATCH", stray);
    assert.deepEqual(refused.detail.extraPaths, [stray]);
    rmSync(join(context.root, stray));
  }
  // The declared path itself is admitted from every spelling the derivation produces, and the derivation takes no path outside the project from the id.
  for (const bad of ["../GF-1", "a/b", "GF-1\n", "", "..", "."]) assert.deepEqual(admission.declaredRedEvidencePaths({ ...binding, dispatchId: bad }), [], JSON.stringify(bad));
  assert.deepEqual(admission.declaredRedEvidencePaths({ dispatchId: "GF-1", itemDelivery: { criterionLocator: { sourcePath: "specs/../x/spec.md" } } }), ["evidence/GF-1-red-evidence.txt"]);
}));

// C71 B2 (W6, measured): the host commit of Goldfish A was refused with AGY-HOST-COMMIT-PATH-MISMATCH because the sibling B, running at the same time in the same
// checkout, had written its own RED evidence file (an untracked file outside B's write scope: it is B's declared capture, never part of B's claim). The derived RED
// evidence path of a live registered sibling is B's, never this host commit's: it stays untracked and uncommitted, and the result names it with its owner.
const B2_SIBLING = { itemDelivery: { criterionLocator: { sourcePath: "specs/feat/spec.md" } } };
const b2Red = ["evidence/B2-B-red-evidence.txt", "specs/feat/evidence/B2-B-red-evidence.txt"];
function b2Write(context, paths) {
  for (const path of paths) { mkdirSync(join(context.root, ...path.split("/").slice(0, -1)), { recursive: true }); writeFileSync(join(context.root, path), "RED output of B\n"); }
}
test("AHC32 C71 B2 W6: the RED evidence file of a live sibling dispatch, present at the stop, is no extra path of this host commit and is named with its owner", () => fixture((context) => {
  registerRunning(context, "B2-A", ["src/one.mjs"]);
  registerRunning(context, "B2-B", ["src/b-one.mjs"], B2_SIBLING);
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  writeFileSync(join(context.root, "src", "b-one.mjs"), "b work\n");
  b2Write(context, b2Red);
  const own = admission.declaredRedEvidencePaths({ dispatchId: "B2-A" });
  const admitted = assessAgyHostCommit({ baseline, ...aClaim, evidencePaths: own });
  assert.equal(admitted.code, "AGY-HOST-COMMIT-ADMITTED", JSON.stringify(admitted));
  assert.deepEqual(admitted.paths, ["src/one.mjs"], "B's RED evidence and work are never part of A's commit");
  assert.deepEqual(admitted.siblingOwnedPaths, [{ path: "evidence/B2-B-red-evidence.txt", dispatchId: "B2-B" }, { path: "specs/feat/evidence/B2-B-red-evidence.txt", dispatchId: "B2-B" },
    { path: "src/b-one.mjs", dispatchId: "B2-B" }], "the result names every sibling-owned path it left alone, with the owner");
  writeFileSync(join(context.root, "specs", "feat", "evidence", "B2-B-red-evidence.txt"), "B rewrote its RED run\n");
  assert.equal(assessAgyHostCommit({ baseline, ...aClaim, evidencePaths: own }).code, "AGY-HOST-COMMIT-ADMITTED", "a rewrite of the sibling's file changes nothing for A");
}));

test("AHC33 C71 B2 W6: a sibling RED file that was already in A's baseline is preserved for B, not a changed baseline of A; with no sibling nothing is named", () => fixture((context) => {
  registerRunning(context, "B2-A", ["src/one.mjs"]);
  registerRunning(context, "B2-B", ["src/b-one.mjs"], B2_SIBLING);
  b2Write(context, b2Red);
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  b2Write(context, ["specs/feat/evidence/B2-B-red-evidence.txt"]);
  writeFileSync(join(context.root, "specs", "feat", "evidence", "B2-B-red-evidence.txt"), "B rewrote the file that was present at A's launch\n");
  const admitted = assessAgyHostCommit({ baseline, ...aClaim });
  assert.equal(admitted.code, "AGY-HOST-COMMIT-ADMITTED", JSON.stringify(admitted));
  assert.deepEqual(admitted.paths, ["src/one.mjs"]);
  assert.deepEqual(admitted.siblingOwnedPaths?.map((entry) => entry.path), b2Red);
  const alone = fixture((other) => {
    registerRunning(other, "B2-A", ["src/one.mjs"]);
    const clean = capture(other);
    writeFileSync(join(other.root, "src", "one.mjs"), "export const one = 2;\n");
    return assessAgyHostCommit({ baseline: clean, ...aClaim });
  });
  assert.equal(alone.code, "AGY-HOST-COMMIT-ADMITTED");
  assert.equal("siblingOwnedPaths" in alone, false, "nothing was left alone, nothing is named");
}));

test("AHC34 C71 B2 W6: the sibling's RED path is the only addition: a path no LIVE dispatch owns, another capture file, another folder, a stopped sibling, or a strict baseline still refuses", () => fixture((context) => {
  registerRunning(context, "B2-A", ["src/one.mjs"]);
  registerRunning(context, "B2-B", ["src/b-one.mjs"], B2_SIBLING);
  registerRunning(context, "B2-S", ["src/s-one.mjs"], B2_SIBLING);
  mkdirSync(join(context.root, "evidence"), { recursive: true });
  writeFileSync(join(context.root, "evidence", "dispatch-record-B2-S.json"), "{}\n");
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  const input = { baseline, ...aClaim };
  for (const stray of ["evidence/B2-B-green-evidence.txt", "evidence/B2-B-check-1.txt", "specs/feat/notes/B2-B-red-evidence.txt", "specs/feat/sub/evidence/B2-B-red-evidence.txt", "specs/other/evidence/B2-B-red-evidence.txt",
    "evidence/b2-b-red-evidence.txt", "evidence/B2-X-red-evidence.txt", "specs/feat/evidence/B2-X-red-evidence.txt", "evidence/B2-S-red-evidence.txt", "evidence/B2-B-red-evidence.txt.bak"]) {
    b2Write(context, [stray]);
    const refused = assessAgyHostCommit(input);
    assert.equal(refused.code, "AGY-HOST-COMMIT-PATH-MISMATCH", stray);
    assert.deepEqual(refused.detail.extraPaths, [stray]);
    rmSync(join(context.root, stray));
  }
  // A refusal for a real stray stays readable: only the stray is an extra path, and the sibling-owned files left alone are named with their owner.
  b2Write(context, ["src/stray.mjs", "evidence/B2-B-red-evidence.txt", "specs/feat/evidence/B2-B-red-evidence.txt"]);
  const named = assessAgyHostCommit(input);
  assert.equal(named.code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  assert.deepEqual(named.detail.extraPaths, ["src/stray.mjs"], "the sibling's files are not extra paths");
  assert.deepEqual(named.detail.siblingOwnedPaths, ["evidence/B2-B-red-evidence.txt", "specs/feat/evidence/B2-B-red-evidence.txt"]);
  assert.deepEqual(named.detail.siblingOwners, ["B2-B", "B2-B"], "index-aligned with siblingOwnedPaths");
  const stored = sanitizeStopFailureDetail(named.detail);
  assert.deepEqual([stored.siblingOwnedPaths, stored.siblingOwners, stored.extraPaths], [named.detail.siblingOwnedPaths, named.detail.siblingOwners, ["src/stray.mjs"]], "the stop-failure record keeps the sibling-owned files and their owners");
  rmSync(join(context.root, "src", "stray.mjs"));
  rmSync(join(context.root, "specs", "feat", "evidence", "B2-B-red-evidence.txt"));
  // A's own RED file and an allowed path stay ordinary: a path A is allowed to write is never left alone, even when it looks like B's RED file.
  b2Write(context, ["evidence/B2-B-red-evidence.txt"]);
  const claimed = assessAgyHostCommit({ baseline, final: { changedPaths: ["evidence/B2-B-red-evidence.txt", "src/one.mjs"] }, allowedPaths: ["evidence/B2-B-red-evidence.txt", "src/one.mjs"] });
  assert.equal(claimed.code, "AGY-HOST-COMMIT-ADMITTED", JSON.stringify(claimed));
  assert.deepEqual(claimed.paths, ["evidence/B2-B-red-evidence.txt", "src/one.mjs"], "an allowed path stays A's own claim");
  const forgedClaim = assessAgyHostCommit({ baseline, final: { changedPaths: ["evidence/B2-B-red-evidence.txt", "src/one.mjs"] }, allowedPaths: ["src/one.mjs"] });
  assert.equal(forgedClaim.code, "AGY-HOST-COMMIT-PATH-MISMATCH", "claiming the sibling's file without being allowed to write it is refused, never staged");
  const { siblingReservations: _flag, ...strict } = baseline;
  const strictRefused = assessAgyHostCommit({ baseline: strict, ...aClaim });
  assert.equal(strictRefused.code, "AGY-HOST-COMMIT-PATH-MISMATCH", "without the opt-in the sibling's RED file is an extra path, as before");
  assert.deepEqual(strictRefused.detail.extraPaths, ["evidence/B2-B-red-evidence.txt"]);
}));

// C72 W4-S3 (item 1, AC-264 fresh bounded attempt): root `evidence/` is git-ignored, so the Goldfish's own RED evidence file never showed up in the comparison and never rode
// into the host commit. The admission now finds exactly the literal `evidence/<this dispatch id>-red-evidence.txt` as an ignored regular file; the execution stages that one literal with `add -f`.
const OWN_ID = "HC-ONE-4", ownRed = `evidence/${OWN_ID}-red-evidence.txt`;
const ignoreRootEvidence = (context) => writeFileSync(join(context.root, ".git", "info", "exclude"), "/evidence/*\n");
function writeEvidence(context, files) {
  mkdirSync(join(context.root, "evidence"), { recursive: true });
  for (const name of files) writeFileSync(join(context.root, "evidence", name), `${name}\n`);
}
const strayIgnored = ["OTHER-1-red-evidence.txt", `${OWN_ID}-red-evidence.txt.bak`, `${OWN_ID}-notes.txt`, `dispatch-record-${OWN_ID}.json`, `${OWN_ID.toLowerCase()}-red-evidence.txt`];
test("AHC35 C72 W4-S3: the ignored RED evidence file of THIS dispatch is admitted without being claimed and is named for the forced stage; no other ignored path is, and a missing file is no error", () => fixture((context) => {
  ignoreRootEvidence(context);
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  const input = { baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"], evidencePaths: [ownRed, `specs/feat/evidence/${OWN_ID}-red-evidence.txt`] };
  const missing = assessAgyHostCommit(input);
  assert.equal(missing.code, "AGY-HOST-COMMIT-ADMITTED", JSON.stringify(missing));
  assert.deepEqual(missing.paths, ["src/one.mjs"]);
  assert.equal(missing.ignoredPaths, undefined, "no file, nothing to force");
  writeEvidence(context, [`${OWN_ID}-red-evidence.txt`, ...strayIgnored]);
  const admitted = assessAgyHostCommit(input);
  assert.equal(admitted.code, "AGY-HOST-COMMIT-ADMITTED", JSON.stringify(admitted));
  assert.deepEqual(admitted.paths, [ownRed, "src/one.mjs"], "the own file joins the admitted set, sorted; no stray ignored file does");
  assert.deepEqual(admitted.ignoredPaths, [ownRed]);
  assert.ok(/^[a-f0-9]{40,64}$/u.test(admitted.admittedBlobs.find((blob) => blob.path === ownRed)?.oid ?? ""), "its blob is pinned like any admitted path");
  // The literal is derived from the stored binding only: without the root literal in evidencePaths nothing is admitted.
  assert.deepEqual(assessAgyHostCommit({ ...input, evidencePaths: [] }).paths, ["src/one.mjs"]);
  assert.deepEqual(assessAgyHostCommit({ ...input, evidencePaths: [`specs/feat/evidence/${OWN_ID}-red-evidence.txt`] }).paths, ["src/one.mjs"]);
  // A symlink, a directory or a tracked file of that name is never forced in.
  rmSync(join(context.root, ownRed));
  symlinkSync("../src/one.mjs", join(context.root, ownRed));
  assert.deepEqual(assessAgyHostCommit(input).paths, ["src/one.mjs"]);
}));

test("AHC36 C72 W4-S3: the host commit stages exactly that one ignored literal with add -f, commits it with the claimed diff, and leaves every other ignored file alone; the literal belongs to the dispatch that is committing", () => fixture((context) => {
  ignoreRootEvidence(context);
  const baseline = capture(context);
  writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
  writeEvidence(context, [`${OWN_ID}-red-evidence.txt`, ...strayIgnored]);
  const input = { baseline, final: { outcome: "succeeded", changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"], evidencePaths: [ownRed], taskId: OWN_ID };
  const prior = assessAgyHostCommit(input);
  const head = context.git("rev-parse", "HEAD");
  const foreign = commitAdmittedAgyReturn({ ...input, taskId: "HC-OTHER-9", priorAdmission: prior });
  assert.equal(foreign.code, "AGY-HOST-COMMIT-INPUT", "another dispatch's id never stages this literal");
  assert.equal(context.git("rev-parse", "HEAD"), head);
  assert.equal(context.git("diff", "--cached", "--name-only"), "");
  const done = commitAdmittedAgyReturn({ ...input, priorAdmission: prior });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.deepEqual(done.paths, [ownRed, "src/one.mjs"]);
  assert.deepEqual(context.git("show", "--name-only", "--format=", "HEAD").split("\n").sort(), [ownRed, "src/one.mjs"]);
  assert.equal(context.git("ls-files", "evidence"), ownRed, "no other file under evidence/ was ever staged");
  const ignored = context.git("status", "--porcelain", "--ignored", "--", "evidence").split("\n").map((entry) => entry.slice(3)).sort();
  assert.deepEqual(ignored, strayIgnored.map((name) => `evidence/${name}`).sort(), "the strays stay ignored and untracked");
}));

test("AHC37 C72b F1: a sibling's observed host commit may carry its write scope and its own declared RED evidence literal; any other path stays foreign, by name and in order", () => {
  const binding = { dispatchId: "F1-A", allowedPaths: ["src/one.mjs", "docs/a.md"], itemDelivery: { criterionLocator: { sourcePath: "specs/feat/spec.md" } } };
  const red = "evidence/F1-A-red-evidence.txt", featureRed = "specs/feat/evidence/F1-A-red-evidence.txt";
  const undeclared = (paths, own = binding) => admission.undeclaredObservedPaths(own, paths);
  assert.deepEqual(undeclared(["src/one.mjs"]), [], "the write scope alone");
  assert.deepEqual(undeclared([red, "src/one.mjs"]), [], "the commit of a sibling that carried its RED evidence file is its own");
  assert.deepEqual(undeclared([featureRed, red, "docs/a.md", "src/one.mjs"]), [], "both declared literals of the binding");
  assert.deepEqual(undeclared([red, "src/stray.mjs", "src/one.mjs", "docs/other.md"]), ["src/stray.mjs", "docs/other.md"], "an undeclared extra file still refuses, named in commit order");
  assert.deepEqual(undeclared(["src/stray.mjs"]), ["src/stray.mjs"], "a commit of only an undeclared path");
  for (const stray of ["evidence/F1-B-red-evidence.txt", "evidence/f1-a-red-evidence.txt", "evidence/F1-A-red-evidence.txt.bak", "evidence/F1-A-green-evidence.txt", "evidence/dispatch-record-F1-A.json",
    "specs/other/evidence/F1-A-red-evidence.txt", "specs/feat/sub/evidence/F1-A-red-evidence.txt", "specs/feat/notes/F1-A-red-evidence.txt"]) {
    assert.deepEqual(undeclared([stray, "src/one.mjs"]), [stray], `${stray} is not declared by this binding`);
  }
  assert.deepEqual(undeclared([red], { dispatchId: "F1-B", allowedPaths: ["src/two.mjs"] }), [red], "another dispatch's RED literal is foreign to this binding");
  for (const bad of ["", "../x", "a/b", "a*", undefined, 7]) assert.deepEqual(undeclared(["evidence/-red-evidence.txt", "src/one.mjs"], { dispatchId: bad, allowedPaths: ["src/one.mjs"] }), ["evidence/-red-evidence.txt"], `no id ${String(bad)}: nothing declared`);
});

// C75 AM (PO tile 2026-12-03, Claude 070_15 V7 follow-up, AC-264 fresh bounded attempt): a host commit that does not land names its cause (a closed record: class, paths, sibling,
// HEAD expected/observed, attempts) and a TRANSIENT cause (an index.lock, a sibling's in-flight staged paths) is retried briefly; every other cause is refused at once.
const AM_ID = "AM-OWN-1";
const amInput = (baseline) => ({ baseline, final: { outcome: "succeeded", changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"], taskId: AM_ID });
const amRun = (baseline, dependencies = {}) => () => {
  const input = amInput(baseline);
  const prior = assessAgyHostCommit(input);
  // After a tolerated sibling commit the host commits on the HEAD the admission was made against (the finalizer hands the commit that baseline).
  return prior.ok ? commitAdmittedAgyReturn({ ...input, baseline: prior.headMoved ? { ...baseline, candidateCommit: prior.candidateCommit } : baseline, priorAdmission: prior }, dependencies) : prior;
};
const amRetry = (context, baseline, sleeps, onSleep = () => {}) => ({ root: context.root, headExpected: baseline.candidateCommit, random: () => 0.5, sleep: (ms) => { sleeps.push(ms); onSleep(ms); } });
const amEdit = (context) => writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
const amLockPath = (context) => join(context.root, ".git", "index.lock");

test("AHC38 C75 AM: an index.lock that clears on the second attempt is retried once and the host commit lands", () => fixture((context) => {
  const baseline = capture(context);
  amEdit(context);
  writeFileSync(amLockPath(context), "");
  const sleeps = [];
  const outcome = admission.retryTransientHostCommit(amRun(baseline), amRetry(context, baseline, sleeps, () => rmSync(amLockPath(context))));
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(sleeps.length, 1, "one wait between the two attempts");
  assert.equal(context.git("rev-parse", "HEAD"), outcome.commit);
  assert.equal(context.git("rev-list", "--count", "HEAD"), "2");
}));

test("AHC39 C75 AM: a lock that stays gives a drift record naming index-locked and 3 attempts, within the bound, and the lock is never removed", () => fixture((context) => {
  const baseline = capture(context);
  amEdit(context);
  writeFileSync(amLockPath(context), "");
  assert.equal(assessAgyHostCommit(amInput(baseline)).code, "AGY-HOST-COMMIT-ADMITTED", "the shared admission itself (the Agy live host has no retry) ignores a lock; only the retry route waits for it");
  const sleeps = [];
  const outcome = admission.retryTransientHostCommit(amRun(baseline), amRetry(context, baseline, sleeps));
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, "AGY-HOST-COMMIT-DRIFT");
  assert.deepEqual(outcome.drift, { cause: "index-locked", paths: [], headExpected: baseline.candidateCommit, headObserved: baseline.candidateCommit, attempts: 3 });
  assert.equal(sleeps.length, 2, "three attempts, two waits");
  assert.ok(sleeps.reduce((sum, ms) => sum + ms, 0) <= 5000, "the total wait stays within the bound");
  assert.equal(context.git("rev-parse", "HEAD"), baseline.candidateCommit);
  assert.equal(context.git("diff", "--cached", "--name-only"), "");
  assert.equal(readFileSync(amLockPath(context), "utf8"), "", "the lock is the other process's: never deleted");
  // The attempt count is bounded by what the hook has left: no time left means no second attempt.
  const short = [];
  const limited = admission.retryTransientHostCommit(amRun(baseline), { ...amRetry(context, baseline, short), remainingMs: () => 10 });
  assert.equal(limited.drift.attempts, 1);
  assert.equal(short.length, 0);
}));

test("AHC40 C75 AM: a lock that appears after the admission (the add fails, nothing staged) is retried; without a lock the same failure is not", () => fixture((context) => {
  const baseline = capture(context);
  amEdit(context);
  const sleeps = [];
  let locked = false;
  const lockingSpawn = (command, args, options) => {
    if (!locked && args.includes("add")) { locked = true; writeFileSync(amLockPath(context), ""); }
    return spawnSync(command, args, options);
  };
  const outcome = admission.retryTransientHostCommit(amRun(baseline, { spawnSync: lockingSpawn }), amRetry(context, baseline, sleeps, () => rmSync(amLockPath(context))));
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(sleeps.length, 1);
  assert.equal(context.git("rev-list", "--count", "HEAD"), "2");
  // A failed add with no lock present is some other fault: not retried.
  const second = fixture((other) => {
    const base = capture(other);
    amEdit(other);
    const failingSpawn = (command, args, options) => (args.includes("add") ? { status: 128, stdout: "", stderr: "fatal: unable to write" } : spawnSync(command, args, options));
    const waits = [];
    const result = admission.retryTransientHostCommit(amRun(base, { spawnSync: failingSpawn }), amRetry(other, base, waits));
    return { result, waits };
  });
  assert.equal(second.result.code, "AGY-HOST-COMMIT-STAGE-FAILED");
  assert.equal(second.waits.length, 0);
  assert.equal(second.result.drift, undefined, "no drift record for a fault that is not a drift");
}));

test("AHC41 C75 AM: staged paths owned by a running sibling name that sibling and are retried; staged paths nobody owns are named but not retried", () => fixture((context) => {
  registerRunning(context, "AM-SIB-1", ["src/sib.mjs"]);
  const baseline = capture(context);
  amEdit(context);
  writeFileSync(join(context.root, "src", "sib.mjs"), "export const s = 1;\n");
  context.git("add", "src/sib.mjs");
  const first = assessAgyHostCommit(amInput(baseline));
  assert.equal(first.code, "AGY-HOST-COMMIT-DRIFT");
  assert.deepEqual(first.detail, { conditions: ["index-staged"], stagedPaths: ["src/sib.mjs"] }, "the existing detail is unchanged");
  assert.deepEqual(first.drift, { cause: "index-staged-foreign", paths: ["src/sib.mjs"], sibling: "AM-SIB-1", headExpected: baseline.candidateCommit, headObserved: baseline.candidateCommit, attempts: 1 });
  const sleeps = [];
  const outcome = admission.retryTransientHostCommit(amRun(baseline), amRetry(context, baseline, sleeps, () => context.git("commit", "-qm", "sibling host commit")));
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(sleeps.length, 1, "the sibling's commit landed during the wait; the second attempt admits against the moved HEAD");
  assert.equal(outcome.paths.join(), "src/one.mjs");
  assert.equal(context.git("show", "--name-only", "--format=", "HEAD"), "src/one.mjs", "only this dispatch's own path is in its commit");
  assert.equal(context.git("show", "--name-only", "--format=", "HEAD~1"), "src/sib.mjs", "the sibling's commit is untouched");
}));

test("AHC42 C75 AM: a staged path no running sibling owns, an overlapping HEAD move, a rewritten history and unmerged paths are named by class and never retried", () => fixture((context) => {
  const baseline = capture(context);
  amEdit(context);
  writeFileSync(join(context.root, "src", "stray.mjs"), "export const x = 1;\n");
  context.git("add", "src/stray.mjs");
  const waits = [];
  const stray = admission.retryTransientHostCommit(amRun(baseline), amRetry(context, baseline, waits));
  assert.equal(stray.drift.cause, "index-staged-foreign");
  assert.equal(stray.drift.sibling, undefined);
  assert.deepEqual([stray.drift.paths, stray.drift.attempts, waits.length], [["src/stray.mjs"], 1, 0]);
  context.git("reset", "-q", "--", "src/stray.mjs");
  // Unmerged paths (a half-finished merge in the shared tree) are a foreign worktree change.
  const oid = context.git("rev-parse", "HEAD:src/one.mjs");
  execFileSync("git", ["-C", context.root, "update-index", "--index-info"], { input: `0 ${"0".repeat(40)}\tsrc/one.mjs\n100644 ${oid} 1\tsrc/one.mjs\n100644 ${oid} 2\tsrc/one.mjs\n`, encoding: "utf8" });
  const unmerged = admission.retryTransientHostCommit(amRun(baseline), amRetry(context, baseline, waits));
  assert.equal(unmerged.drift.cause, "worktree-foreign-change");
  assert.ok(unmerged.drift.paths.includes("src/one.mjs"));
  assert.equal(waits.length, 0);
}));

test("AHC43 C75 AM: a HEAD that moved over an allowed path is head-moved-overlapping with the moved paths and the owning sibling; a rewritten history is unknown; neither is retried", () => fixture((context) => {
  registerRunning(context, "AM-SIB-2", ["src/other.mjs"]);
  const baseline = capture(context);
  amEdit(context);
  const moved = siblingCommit(context, "src/other.mjs", "export const o = 1;\n");
  const input = { baseline, final: { outcome: "succeeded", changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs", "src/other.mjs"], taskId: AM_ID };
  const waits = [];
  const overlap = admission.retryTransientHostCommit(() => assessAgyHostCommit(input), amRetry(context, baseline, waits));
  assert.equal(overlap.code, "AGY-HOST-COMMIT-DRIFT");
  assert.deepEqual(overlap.detail, { conditions: ["head-moved"] }, "the existing detail is unchanged");
  assert.deepEqual(overlap.drift, { cause: "head-moved-overlapping", paths: ["src/other.mjs"], sibling: "AM-SIB-2", headExpected: baseline.candidateCommit, headObserved: moved, attempts: 1 });
  assert.equal(waits.length, 0, "an overlapping HEAD move is never retried");
  context.git("checkout", "-q", "--orphan", "rewritten");
  context.git("rm", "-rqf", "--cached", ".");
  writeFileSync(join(context.root, "src", "elsewhere.mjs"), "export const e = 1;\n");
  context.git("add", "src/elsewhere.mjs");
  context.git("commit", "-qm", "unrelated history");
  const rewritten = admission.retryTransientHostCommit(() => assessAgyHostCommit({ ...input, allowedPaths: ["src/one.mjs"] }), amRetry(context, baseline, waits));
  assert.equal(rewritten.drift.cause, "unknown");
  assert.equal(waits.length, 0);
}));

test("AHC44 C75 AM: a sibling that already stopped (no pending state any more) is named from the Dispatch trailer of the commit that moved HEAD over the allowed path", () => fixture((context) => {
  const baseline = capture(context);
  amEdit(context);
  writeFileSync(join(context.root, "src", "other.mjs"), "export const o = 1;\n");
  context.git("add", "src/other.mjs");
  context.git("commit", "-qm", "feat(claude): deliver validated Goldfish return", "-m", "Dispatch: AM-SIB-3 (goldfish)\nAI-Assisted: true");
  const waits = [];
  const input = { baseline, final: { outcome: "succeeded", changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs", "src/other.mjs"], taskId: AM_ID };
  const result = admission.retryTransientHostCommit(() => assessAgyHostCommit(input), amRetry(context, baseline, waits));
  assert.equal(result.drift.cause, "head-moved-overlapping");
  assert.equal(result.drift.sibling, "AM-SIB-3");
  assert.equal(waits.length, 0);
}));

test("AHC45 C75 AM: the drift record is a closed, bounded field set: unknown causes, host paths, oversized lists and malformed ids are dropped", () => {
  const sanitize = admission.sanitizeHostCommitDrift;
  const oid = "a".repeat(40);
  const full = { cause: "index-staged-foreign", paths: Array.from({ length: 25 }, (_, i) => `src/p${i}.mjs`), sibling: "AM-SIB-1", headExpected: oid, headObserved: "b".repeat(40), attempts: 3 };
  const clean = sanitize({ ...full, extra: "dropped" });
  assert.deepEqual(Object.keys(clean).sort(), ["attempts", "cause", "headExpected", "headObserved", "paths", "sibling"]);
  assert.equal(clean.paths.length, 20);
  for (const cause of ["index-locked", "index-staged-foreign", "head-moved-overlapping", "head-moved-disjoint-but-refused", "worktree-foreign-change", "unknown"]) assert.equal(sanitize({ ...full, cause }).cause, cause);
  assert.equal(sanitize({ ...full, cause: "made-up" }), null);
  assert.equal(sanitize(null), null);
  assert.equal(sanitize([]), null);
  const odd = sanitize({ cause: "unknown", paths: ["/etc/passwd", "../x", "a\\b", "src/ok.mjs"], sibling: "not a slug!", headExpected: "short", attempts: 99 });
  assert.deepEqual(odd, { cause: "unknown", paths: ["src/ok.mjs"], attempts: 1 });
});

test("AHC46 C89-6: commitAdmittedAgyReturn and commitAdmittedNativeGoldfishReturn include slice dispatchId in subject when present and fall back when absent", () => {
  fixture((context) => {
    const baseline = capture(context);
    writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
    const input = { baseline, final: { outcome: "succeeded", changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"], taskId: "C89-6" };
    const prior = assessAgyHostCommit(input);
    const res = commitAdmittedAgyReturn({ ...input, dispatchId: "C89-6", priorAdmission: prior });
    assert.equal(res.ok, true, res.code);
    assert.equal(context.git("log", "-1", "--format=%s"), "feat(agy): deliver slice C89-6");
  });
  for (const runner of ["claude", "codex"]) {
    fixture((context) => {
      const baseline = capture(context);
      writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
      const input = { baseline, final: { outcome: "succeeded", changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"], taskId: "C89-6" };
      const prior = assessAgyHostCommit(input);
      const res = commitAdmittedNativeGoldfishReturn({ ...input, runner, dispatchId: "C89-6", priorAdmission: prior });
      assert.equal(res.ok, true, res.code);
      assert.equal(context.git("log", "-1", "--format=%s"), `feat(${runner}): deliver slice C89-6`);
    });
  }
  for (const badId of [undefined, "", "   ", "bad\ninjection"]) {
    fixture((context) => {
      const baseline = capture(context);
      writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
      const input = { baseline, final: { outcome: "succeeded", changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"], taskId: "C89-6" };
      const prior = assessAgyHostCommit(input);
      const res = commitAdmittedAgyReturn({ ...input, ...(badId !== undefined ? { dispatchId: badId } : {}), priorAdmission: prior });
      assert.equal(res.ok, true, res.code);
      assert.equal(context.git("log", "-1", "--format=%s"), "feat(agy): deliver validated Goldfish return");
    });
  }
});

test("AHC47 C105-S3B: transient untracked repo-root capability probes are excluded in baseline and assessment while tampered, symlinked, or claimed probes fail closed", () => {
  const probeName = `.pipeline-capability-${"a".repeat(36)}.tmp`;
  const renamedName = `.pipeline-capability-${"b".repeat(36)}.renamed`;
  fixture((context) => {
    writeFileSync(join(context.root, probeName), "capability-probe");
    const baseline = capture(context);
    assert.equal(baseline.untracked.some((entry) => entry.path === probeName), false, "valid probe excluded from baseline");
    rmSync(join(context.root, probeName));
    writeFileSync(join(context.root, renamedName), "");
    writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
    const okRes = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] });
    assert.equal(okRes.ok, true, JSON.stringify(okRes));
  });
  fixture((context) => {
    const baseline = capture(context);
    writeFileSync(join(context.root, probeName), "tampered-payload");
    writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
    const badContent = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] });
    assert.equal(badContent.ok, false);
    assert.equal(badContent.code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  });
  fixture((context) => {
    const baseline = capture(context);
    symlinkSync("src/one.mjs", join(context.root, probeName));
    writeFileSync(join(context.root, "src", "one.mjs"), "export const one = 2;\n");
    const badLink = assessAgyHostCommit({ baseline, final: { changedPaths: ["src/one.mjs"] }, allowedPaths: ["src/one.mjs"] });
    assert.equal(badLink.ok, false);
    assert.equal(badLink.code, "AGY-HOST-COMMIT-PATH-MISMATCH");
  });
  fixture((context) => {
    const baseline = capture(context);
    writeFileSync(join(context.root, probeName), "capability-probe");
    const claimed = assessAgyHostCommit({ baseline, final: { changedPaths: [probeName] }, allowedPaths: ["src/one.mjs"] });
    assert.equal(claimed.ok, false);
    assert.equal(claimed.code, "AGY-HOST-COMMIT-CONSENT-PATH");
  });
});

assert.equal(cases.length, 47,"the complete Agy Host Commit Admission corpus must be registered before execution begins");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: cases, fd: completionFd, maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
