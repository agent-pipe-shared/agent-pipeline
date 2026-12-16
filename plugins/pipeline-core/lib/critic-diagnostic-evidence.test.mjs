// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { chmodSync, existsSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateCriticDiagnostic, inspectCriticVerifyDiagnostic } from "./critic-diagnostic-evidence.mjs";
import { produceCriticDiagnostic } from "./critic-diagnostic-producer.mjs";
import { planVerifySelection, verifyEvidenceSatisfiesBoundary } from "./verify-selection.mjs";

function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "critic-diagnostic-"));
  git(root, ["init", "-q"]);
  writeFileSync(join(root, "spec.md"), "Frozen specification\n");
  writeFileSync(join(root, "guard.md"), "Frozen guardrail\n");
  writeFileSync(join(root, ".gitignore"), "evidence/\n");
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture"]);
  return { root, candidate: { commit: git(root, ["rev-parse", "HEAD"]), tree: git(root, ["rev-parse", "HEAD^{tree}"]) } };
}
const options = f => ({ root: f.root, specPath: "spec.md", guardrailPaths: ["guard.md"], command: [process.execPath, "-e", "console.log('actual targeted diagnostic'); process.exit(1)"], logPath: "evidence/targeted.log" });
test("producer captures real failed targeted result while full Verify remains explicitly not-run", () => {
  const f = fixture();
  try {
    const value = produceCriticDiagnostic(options(f));
    assert.equal(value.targeted.exitCode, 1);
    assert.equal(value.targeted.status, "failed");
    assert.equal(value.fullVerify.status, "not-run");
    assert.deepEqual(value.pending, ["full-verify"]);
    assert.match(readFileSync(join(f.root, value.targeted.log.path), "utf8"), /actual targeted diagnostic/u);
    assert.equal(validateCriticDiagnostic(value, f).targeted.status, "failed");
    for (const boundary of ["candidate", "push", "release"]) assert.equal(verifyEvidenceSatisfiesBoundary(value, boundary), false);
    for (const mutate of [v => { v.extra = true; }, v => { v.candidate.tree = "f".repeat(40); }, v => { v.spec.sha256 = "f".repeat(64); }, v => { v.guardrails[0].sha256 = "f".repeat(64); }, v => { v.targeted.exitCode = 0; }, v => { v.targeted.log.sha256 = "f".repeat(64); }, v => { v.pending = []; }, v => { v.targeted.log.path = "../escape"; }]) {
      const changed = structuredClone(value); mutate(changed);
      assert.throws(() => validateCriticDiagnostic(changed, f));
    }
    writeFileSync(join(f.root, value.targeted.log.path), "tampered");
    assert.throws(() => validateCriticDiagnostic(value, f), /CDI-DIGEST/);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("failed canonical Verify diagnostics preserve selection validation and cannot qualify final boundaries", () => {
  const f = fixture();
  try {
    const value = { schema: "pipeline.verify-evidence.v0", ...f.candidate, exitCode: 1, steps: [{ name: "check", exitCode: 1 }], selection: planVerifySelection({ mode: "critic", candidateCommit: f.candidate.commit, registeredSuiteIds: ["check"], policy: { schema: "pipeline.verify-selection.v1", baseline: ["check"], areas: [{ id: "all", paths: ["**"], suites: ["check"] }] } }) };
    assert.equal(inspectCriticVerifyDiagnostic(value, f.candidate).status, "failed");
    for (const boundary of ["critic", "candidate", "push", "release"]) assert.equal(verifyEvidenceSatisfiesBoundary(value, boundary), false);
    assert.throws(() => inspectCriticVerifyDiagnostic({ ...value, steps: [] }, f.candidate));
    assert.throws(() => inspectCriticVerifyDiagnostic({ ...value, selection: { ...value.selection, selectionSha256: "f".repeat(64) } }, f.candidate));
    mkdirSync(join(f.root, "evidence")); writeFileSync(join(f.root, "evidence/full.json"), JSON.stringify(value));
    const diagnostic = produceCriticDiagnostic({ ...options(f), fullVerifyPath: "evidence/full.json" });
    assert.equal(diagnostic.fullVerify.status, "failed");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("CLI emits honest evidence and refuses missing execution, stale/dirty input and output overwrite", () => {
  const f = fixture();
  try {
    const script = resolve("plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs");
    const args = [script, "--root", f.root, "--spec", "spec.md", "--guardrail", "guard.md", "--log", "evidence/cli.log", "--out", "evidence/cli.json", "--", process.execPath, "-e", "process.exit(2)"];
    const result = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).releaseQualified, false);
    assert.equal(JSON.parse(readFileSync(join(f.root, "evidence/cli.json"))).targeted.exitCode, 2);
    assert.notEqual(spawnSync(process.execPath, args).status, 0);
    assert.throws(() => produceCriticDiagnostic({ ...options(f), command: ["pipeline-test-nonexistent-executable"] }));
    writeFileSync(join(f.root, "spec.md"), "dirty");
    assert.throws(() => produceCriticDiagnostic(options(f)), /CDI-DIRTY-CANDIDATE/);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
// C30d (PO report on Claude Code, 2026-11-16): the refusal named only its code. An evidence-only commit after the correction commit leaves HEAD behind the candidate the delta route
// selects; the refusal now says that, and the order that avoids it, instead of leaving a coordinator to guess at a dirty tree.
test("C30d: a candidate behind HEAD is refused CDI-DIRTY-CANDIDATE with the order trap named, a dirty tree with its own text, and nothing is written", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.root, "later.md"), "an evidence-only commit made after the candidate\n");
    git(f.root, ["add", "later.md"]);
    git(f.root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "evidence after the candidate"]);
    let behind = null;
    try { produceCriticDiagnostic({ ...options(f), candidate: f.candidate.commit }); } catch (error) { behind = error; }
    assert.equal(behind?.code, "CDI-DIRTY-CANDIDATE");
    // QG-04 restatement (C30F-G2): the intent (the refusal names the order trap and its repair) stays; only the needle "BEFORE any evidence, export or lineage commit" changed, because an evidence-only commit after
    // the candidate no longer refuses when the spec lies under specs/<feature-id>/. This fixture's later.md is a non-evidence commit and its spec is spec.md, so the order trap still applies and says why.
    for (const needle of ["is not the candidate", "1 commit(s) follow the candidate", "BEFORE any commit that is not evidence-only", "does not lie under specs/<feature-id>/", "clean checkout of exactly the candidate", "Nothing was written"]) assert.ok(behind.message.includes(needle), `the refusal says "${needle}": ${behind.message}`);
    assert.equal(existsSync(join(f.root, "evidence/targeted.log")), false, "no capture log was written");
    writeFileSync(join(f.root, "spec.md"), "dirty");
    let dirty = null;
    try { produceCriticDiagnostic(options(f)); } catch (error) { dirty = error; }
    assert.equal(dirty?.code, "CDI-DIRTY-CANDIDATE");
    assert.ok(dirty.message.includes("the working tree differs from the candidate") && !dirty.message.includes("follow the candidate"), dirty.message);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
// D167-PF78: the producer and the registrar share one location rule.
import * as shared from "./critic-diagnostic-evidence.mjs";
import { addCriticDiagnosticEvidence } from "./feature-package-registration.mjs";
const LOCATION_TABLE = [
  ["evidence/x.json", true], ["specs/my-feature/evidence/x.json", true], ["specs/a1/evidence/sub/x.json", true],
  ["specs/Bad_Id/evidence/x.json", false], ["specs/my-feature/other/x.json", false], ["../evidence/x.json", false],
  ["specs/-bad/evidence/x.json", false], ["specs/a--b/evidence/x.json", false], ["x.json", false], ["specs/my-feature/evidence", false],
];
test("D167-PF78 (1) the producer accepts evidence/ and specs/<id>/evidence/ and refuses the rest and existing files", () => {
  const f = fixture();
  try {
    for (const ok of ["evidence/x.json", "specs/my-feature/evidence/x.json"]) assert.equal(typeof shared.newDiagnosticPath(f.root, ok), "string", ok);
    for (const bad of ["specs/Bad_Id/evidence/x.json", "specs/my-feature/other/x.json", "../evidence/x.json"]) assert.throws(() => shared.newDiagnosticPath(f.root, bad), /CDI-(OUTPUT-PATH|PATH)/u, bad);
    mkdirSync(join(f.root, "specs/my-feature/evidence"), { recursive: true });
    writeFileSync(join(f.root, "specs/my-feature/evidence/old.json"), "x");
    assert.throws(() => shared.newDiagnosticPath(f.root, "specs/my-feature/evidence/old.json"), /CDI-OUTPUT-EXISTS/u);
    assert.throws(() => shared.newDiagnosticPath(f.root, "specs/Bad_Id/evidence/x.json"), /CDI-OUTPUT-PATH/u);
    const value = produceCriticDiagnostic({ ...options(f), logPath: "specs/my-feature/evidence/t.log" });
    assert.equal(value.targeted.log.path, "specs/my-feature/evidence/t.log");
    assert.throws(() => produceCriticDiagnostic({ ...options(f), logPath: "specs/Bad_Id/evidence/t.log" }), /CDI-OUTPUT-PATH/u);
    assert.throws(() => produceCriticDiagnostic({ ...options(f), logPath: "evidence/t2.log", fullVerifyPath: "spec.md" }), /CDI-PATH|CDI-OUTPUT-PATH/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C21B a --full-verify path outside the evidence folders is refused before the capture, names the repair, and leaves no log for the retry to trip over", () => {
  const f = fixture();
  try {
    assert.throws(() => produceCriticDiagnostic({ ...options(f), logPath: "evidence/retry.log", fullVerifyPath: "scratch/verify.json" }), /CDI-PATH: --full-verify scratch\/verify\.json must lie under evidence\/.*--pending full-verify/u);
    assert.equal(existsSync(join(f.root, "evidence/retry.log")), false, "the failed attempt must leave no log");
    mkdirSync(join(f.root, "evidence"), { recursive: true });
    writeFileSync(join(f.root, "evidence/taken.log"), "x");
    assert.throws(() => produceCriticDiagnostic({ ...options(f), logPath: "evidence/taken.log" }), /CDI-OUTPUT-EXISTS: evidence\/taken\.log already exists.*new --log or --out name/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("D167-PF78 (4) the shared predicate agrees with the producer for a table of paths and the registrar uses it", () => {
  const f = fixture();
  try {
    assert.equal(typeof shared.diagnosticEvidenceLocation, "function");
    for (const [path, accepted] of LOCATION_TABLE) {
      assert.equal(Boolean(shared.diagnosticEvidenceLocation(path)), accepted, path);
      let producerAccepts = true;
      try { shared.newDiagnosticPath(f.root, path); } catch { producerAccepts = false; }
      assert.equal(producerAccepts, accepted, `producer ${path}`);
    }
    assert.equal(shared.diagnosticEvidenceLocation("specs/my-feature/evidence/x.json").featureId, "my-feature");
    assert.equal(shared.diagnosticEvidenceLocation("evidence/x.json").featureId, null);
    // The registrar refuses the producer-only location and names the shared one.
    const refused = addCriticDiagnosticEvidence({ root: f.root, state: { activeFeature: { id: "my-feature" } }, path: "evidence/x.json" });
    assert.ok(refused.code === "FPR-DIAG-PATH" || refused.code === "FPR-MANIFEST-MISSING", JSON.stringify(refused));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
// D41: the evidence route is printed by the help of the producer and the registrar, not only by the refusal text.
// D204 (QG-04 restatement): the route is produce, register before committing, ONE evidence-only commit, rerun the
// preflight. The older two-commit wording named a commit form the admission refuses.
const ROUTE_STEPS = [
  /critic-diagnostic-evidence\.mjs/u,
  /register-feature-package\.mjs --root <root> --add-diagnostic-evidence <path>/u,
  /ONE evidence-only commit/u,
  /critic-dispatch-preflight\.mjs[^\n]*--registration-commit <that commit>/u,
];
function assertRouteInOrder(text) {
  let from = 0;
  for (const step of ROUTE_STEPS) {
    const rest = text.slice(from);
    const m = step.exec(rest);
    assert.ok(m, `route step ${step} missing or out of order in:\n${text}`);
    from += m.index + m[0].length;
  }
}
for (const script of ["critic-diagnostic-evidence.mjs", "register-feature-package.mjs"]) {
  test(`D41 ${script} --help prints the four-step evidence route and exits 0`, () => {
    const result = spawnSync(process.execPath, [resolve("plugins/pipeline-core/scripts", script), "--help"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assertRouteInOrder(result.stdout);
  });
}
test("PF97-F1 diagnosticPath accepts a colon and still refuses backslash, controls, absolute and bad segments", () => {
  for (const ok of ["evidence/a:b.log", "src/app/(app)/[slug]/page.tsx", "evidence/x y.json"]) assert.equal(shared.diagnosticPath(ok), ok, ok);
  for (const bad of ["evidence\\x.log", "evidence/a\nb.log", "evidence/a\u0000b.log", "/evidence/x.log", "evidence//x.log", "evidence/../x.log"]) assert.throws(() => shared.diagnosticPath(bad), /CDI-PATH/u, JSON.stringify(bad));
});
test("D41 malformed argv keeps its refusal codes and exit status", () => {
  const producer = spawnSync(process.execPath, [resolve("plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs"), "--help", "--root", "x"], { encoding: "utf8" });
  assert.equal(producer.status, 1);
  assert.match(producer.stderr, /Usage: critic-diagnostic-evidence/u);
  const missing = spawnSync(process.execPath, [resolve("plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs"), "--root"], { encoding: "utf8" });
  assert.equal(missing.status, 1);
  const registrar = spawnSync(process.execPath, [resolve("plugins/pipeline-core/scripts/register-feature-package.mjs"), "--help", "extra"], { encoding: "utf8" });
  assert.equal(registrar.status, 2);
  assert.equal(JSON.parse(registrar.stdout).code, "FPR-ARGS");
  const bare = spawnSync(process.execPath, [resolve("plugins/pipeline-core/scripts/register-feature-package.mjs")], { encoding: "utf8" });
  assert.equal(bare.status, 2);
  assert.equal(JSON.parse(bare.stdout).code, "FPR-ARGS");
});
// PF-88 slice 2: --base derives the required guardrails instead of the operator naming them.
import { createHash } from "node:crypto";
const MANIFEST_JSON = ".claude/pipeline.json";
function commitAll(root, message) {
  git(root, ["add", "-f", "."]);
  git(root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", message]);
  return git(root, ["rev-parse", "HEAD"]);
}
function derivedFixture() {
  const f = fixture();
  mkdirSync(join(f.root, ".claude"), { recursive: true });
  mkdirSync(join(f.root, "governance", "guidelines"), { recursive: true });
  mkdirSync(join(f.root, "governance", "policies"), { recursive: true });
  writeFileSync(join(f.root, ".claude", "pipeline.yaml"), "governance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
  writeFileSync(join(f.root, "governance", "guidelines", "review.md"), "Review changed code.\n");
  writeFileSync(join(f.root, "governance", "policies", "checklist.md"), "- verify\n");
  const base = commitAll(f.root, "base");
  writeFileSync(join(f.root, MANIFEST_JSON), "{}\n");
  const candidate = commitAll(f.root, "change the JSON manifest");
  return { ...f, base, candidate: { commit: candidate, tree: git(f.root, ["rev-parse", "HEAD^{tree}"]) } };
}
const baseOptions = (f, extra = {}) => ({ root: f.root, specPath: "spec.md", guardrailPaths: [], baseRef: f.base, command: [process.execPath, "-e", "process.exit(0)"], logPath: "evidence/derived.log", ...extra });
test("PF88-S2 (i) the CLI with --base and no --guardrail hashes the changed JSON manifest and the output validates", () => {
  const f = derivedFixture();
  try {
    const script = resolve("plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs");
    const args = [script, "--root", f.root, "--spec", "spec.md", "--base", f.base, "--log", "evidence/d.log", "--out", "evidence/d.json", "--", process.execPath, "-e", "process.exit(0)"];
    const result = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const value = JSON.parse(readFileSync(join(f.root, "evidence/d.json"), "utf8"));
    const manifest = value.guardrails.find(g => g.path === MANIFEST_JSON);
    assert.ok(manifest, JSON.stringify(value.guardrails));
    assert.equal(manifest.sha256, createHash("sha256").update("{}\n").digest("hex"));
    assert.ok(value.guardrails.some(g => g.path === ".claude/pipeline.yaml"));
    assert.doesNotThrow(() => validateCriticDiagnostic(value, { root: f.root, candidate: f.candidate, spec: value.spec, guardrails: value.guardrails }));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("PF88-S2 (ii) explicit --guardrail plus derived is a deduplicated sorted union", () => {
  const f = derivedFixture();
  try {
    const value = produceCriticDiagnostic(baseOptions(f, { guardrailPaths: ["guard.md", MANIFEST_JSON] }));
    const paths = value.guardrails.map(g => g.path);
    assert.deepEqual(paths, [...new Set(paths)].sort());
    assert.ok(paths.includes("guard.md"));
    assert.equal(paths.filter(p => p === MANIFEST_JSON).length, 1);
    assert.ok(paths.includes("governance/policies/checklist.md"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("PF88-S2 (iii) without a base the guardrail set is exactly the explicit one", () => {
  const f = derivedFixture();
  try {
    const value = produceCriticDiagnostic(baseOptions(f, { baseRef: undefined, guardrailPaths: ["guard.md"] }));
    assert.deepEqual(value.guardrails.map(g => g.path), ["guard.md"]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("PF88-S2 (iv) a base that is not a commit fails closed with a typed error", () => {
  const f = derivedFixture();
  try {
    assert.throws(() => produceCriticDiagnostic(baseOptions(f, { baseRef: "no-such-ref" })), /CDI-BASE/u);
    assert.throws(() => produceCriticDiagnostic(baseOptions(f, { baseRef: `${f.candidate.tree}` })), /CDI-BASE/u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

import { REGISTER_FEATURE_PACKAGE_HELP } from "../scripts/register-feature-package.mjs";
import { CRITIC_DIAGNOSTIC_EVIDENCE_HELP } from "../scripts/critic-diagnostic-evidence.mjs";
const D2_PLUGIN = resolve(new URL("..", import.meta.url).pathname);
function d2RequireBindingsText(text) {
  assert.match(text, /critic-correction-input-bindings\.mjs derive/u);
  assert.match(text, /correctionInputBindings/u);
}
test("D2 text (1) the diagnostic evidence route names the derive step and the request field and keeps the old step", () => {
  const text = CRITIC_DIAGNOSTIC_EVIDENCE_HELP;
  assert.match(text, /Rerun critic-dispatch-preflight\.mjs with --registration-commit <that commit>\./u); // D204: one evidence-only commit
  d2RequireBindingsText(text);
});
test("D2 text (2) the registration route names the derive step and the request field and keeps both old steps", () => {
  const text = REGISTER_FEATURE_PACKAGE_HELP;
  assert.match(text, /4\. Rerun critic-dispatch-preflight\.mjs with --registration-commit <that commit>\./u); // D204: one evidence-only commit
  assert.match(text, /7\. Rerun critic-dispatch-preflight\.mjs with the arguments the verb prints\./u);
  d2RequireBindingsText(text);
  assert.ok((text.match(/critic-correction-input-bindings\.mjs derive/gu) ?? []).length >= 2);
});
import { criticCourseRepair } from "./critic-course-admission.mjs";
test("D204 every diagnostic-evidence route text names one evidence-only commit and none teaches a commit before registration", () => {
  const registration = readFileSync(join(D2_PLUGIN, "lib/feature-package-registration.mjs"), "utf8").split("\n").find((l) => l.includes('"FPR-DELTA-NO-DIAGNOSTIC"'));
  assert.ok(registration, "FPR-DELTA-NO-DIAGNOSTIC text present");
  const texts = { registration, unavailable: criticCourseRepair("CCA-DETERMINISTIC-UNAVAILABLE"), failed: criticCourseRepair("CCA-DETERMINISTIC-FAILED"), producer: CRITIC_DIAGNOSTIC_EVIDENCE_HELP, registrar: REGISTER_FEATURE_PACKAGE_HELP };
  for (const [name, text] of Object.entries(texts)) {
    assert.match(text, /one evidence-only commit/iu, name);
    assert.doesNotMatch(text, /commit it, register it|register it, commit the manifest/u, name);
  }
});
test("D2 text (3) the push hint names the derive step and the request field and keeps the old hint", () => {
  const pushPrepareSrc = readFileSync(join(D2_PLUGIN, "scripts/push-prepare.mjs"), "utf8");
  assert.match(pushPrepareSrc, /export function criticBoundVerifyRemedy\b[\s\S]*?\breturn formatCriticBoundVerifyRemedy\(/u, "push-prepare.mjs delegates criticBoundVerifyRemedy to formatCriticBoundVerifyRemedy");
  const src = readFileSync(join(D2_PLUGIN, "lib/push-prepare-core.mjs"), "utf8");
  // The hint interpolates the merge base (${first}) since the late-review-unit change; the anchor follows that spelling.
  const line = src.split("\n").find((l) => l.includes("scripts/critic-dispatch-preflight.mjs --base ${first} --candidate HEAD"));
  assert.ok(line, "hint line present");
  assert.ok(line.includes("then Verify that exact candidate"));
  d2RequireBindingsText(line);
});
test("D2 text (4) the skill operator note names the flag, the request key, the same-value rule and the re-derive rule", () => {
  const src = readFileSync(join(D2_PLUGIN, "skills/critic-review/SKILL.md"), "utf8");
  const note = src.split("\n").find((l) => l.startsWith("**Operator note (ranges with state or retained results):**"));
  assert.ok(note, "operator note present");
  assert.ok(note.includes("critic-correction-input-bindings.mjs derive"));
  assert.ok(note.includes("--correction-input-bindings"));
  assert.ok(note.includes("review.correctionInputBindings"));
  assert.match(note, /same value/u);
  assert.match(note, /never null/u);
  assert.match(note, /derive again/u);
});
// N40 (Toolbox finding): CDI-FULL-VERIFY named no cause. Every raise site now says what was observed and how to repair it.
function n40Impacted(f) {
  const selection = planVerifySelection({ mode: "critic", baseCommit: "a".repeat(40), candidateCommit: f.candidate.commit, changedPaths: ["spec.md"], registeredSuiteIds: ["check", "other"], policy: { schema: "pipeline.verify-selection.v1", baseline: ["check"], areas: [{ id: "all", paths: ["spec.md"], suites: ["check"] }, { id: "rest", paths: ["other/**"], suites: ["other"] }] } });
  return { schema: "pipeline.verify-evidence.v0", ...f.candidate, exitCode: 0, steps: [{ name: "check", exitCode: 0 }], selection };
}
function n40Full(f) {
  const selection = planVerifySelection({ mode: "critic", baseCommit: f.candidate.commit, candidateCommit: f.candidate.commit, changedPaths: [], registeredSuiteIds: ["check"], policy: { schema: "pipeline.verify-selection.v1", baseline: ["check"], areas: [{ id: "all", paths: ["**"], suites: ["check"] }] } });
  return { schema: "pipeline.verify-evidence.v0", ...f.candidate, exitCode: 0, steps: [{ name: "check", exitCode: 0 }], selection };
}
const n40Write = (f, path, value) => { mkdirSync(join(f.root, "evidence"), { recursive: true }); writeFileSync(join(f.root, path), JSON.stringify(value)); };
test("N40 (a) the producer refuses impacted --full-verify evidence and names the observed run, the cause and the repair", () => {
  const f = fixture();
  try {
    assert.equal(n40Impacted(f).selection.execution, "impacted");
    n40Write(f, "evidence/impacted.json", n40Impacted(f));
    assert.throws(() => produceCriticDiagnostic({ ...options(f), fullVerifyPath: "evidence/impacted.json" }), (error) => {
      assert.equal(error.code, "CDI-FULL-VERIFY");
      assert.match(error.message, /^CDI-FULL-VERIFY: /u);
      assert.match(error.message, /"impacted"/u);
      assert.match(error.message, /not a full run/u);
      assert.match(error.message, /verify-evidence-producer\.mjs/u);
      assert.match(error.message, /--base/u);
      return true;
    });
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("N40 (b) full evidence is still accepted by the producer", () => {
  const f = fixture();
  try {
    assert.equal(n40Full(f).selection.execution, "full");
    n40Write(f, "evidence/full.json", n40Full(f));
    assert.equal(produceCriticDiagnostic({ ...options(f), fullVerifyPath: "evidence/full.json" }).fullVerify.status, "passed");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("N40 (c) the validator names the cause for an execution mismatch, a status mismatch, a bad shape and a not-run record that carries evidence", () => {
  const f = fixture();
  try {
    n40Write(f, "evidence/full.json", n40Full(f));
    const good = produceCriticDiagnostic({ ...options(f), fullVerifyPath: "evidence/full.json" });
    const context = { root: f.root, candidate: f.candidate };
    const refuse = (mutate, patterns) => {
      const changed = structuredClone(good); mutate(changed);
      assert.throws(() => validateCriticDiagnostic(changed, context), (error) => {
        assert.equal(error.code, "CDI-FULL-VERIFY");
        for (const pattern of patterns) assert.match(error.message, pattern);
        return true;
      });
    };
    // Execution mismatch: the recorded evidence file is replaced by an impacted run with a matching digest.
    const impacted = JSON.stringify(n40Impacted(f));
    writeFileSync(join(f.root, "evidence/full.json"), impacted);
    refuse((v) => { v.fullVerify.evidence.sha256 = diagnosticDigestOf(impacted); }, [/"impacted"/u, /not a full run/u, /verify-evidence-producer\.mjs/u]);
    writeFileSync(join(f.root, "evidence/full.json"), JSON.stringify(n40Full(f)));
    refuse((v) => { v.fullVerify.status = "failed"; }, [/records "failed"/u, /evidence file says "passed"/u]);
    refuse((v) => { v.fullVerify.status = "bogus"; }, [/status/u, /not-run, passed or failed/u]);
    refuse((v) => { v.fullVerify = { status: "not-run", evidence: v.fullVerify.evidence }; }, [/not-run/u, /evidence null/u]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("N40 (d) the CLI prints the cause and the repair on stderr, not only the code, and keeps the bare code for a refusal without text", () => {
  const f = fixture();
  try {
    n40Write(f, "evidence/impacted.json", n40Impacted(f));
    const script = resolve("plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs");
    const run = (extra) => spawnSync(process.execPath, [script, "--root", f.root, "--spec", "spec.md", "--guardrail", "guard.md", "--log", "evidence/n40.log", "--out", "evidence/n40.json", ...extra, "--", process.execPath, "-e", "process.exit(0)"], { encoding: "utf8" });
    const refused = run(["--full-verify", "evidence/impacted.json"]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /^CDI-FULL-VERIFY: /u);
    assert.match(refused.stderr, /"impacted"/u);
    assert.match(refused.stderr, /verify-evidence-producer\.mjs/u);
    const bare = run(["--candidate", "no-such-ref"]);
    assert.equal(bare.status, 1);
    assert.doesNotMatch(bare.stderr, /: /u);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
import { createHash as n40CreateHash } from "node:crypto";
const diagnosticDigestOf = (text) => n40CreateHash("sha256").update(text).digest("hex");
// C30F-G2: the diagnostic is produced while HEAD is the candidate OR while every commit after it is an evidence-only commit (the classifier of critic-course-admission.mjs decides) and the tracked tree is clean.
const FEATURE = "feat-a";
function followerFixture() {
  const root = mkdtempSync(join(tmpdir(), "critic-follower-"));
  git(root, ["init", "-q"]);
  mkdirSync(join(root, "specs", FEATURE), { recursive: true }); mkdirSync(join(root, "src"));
  writeFileSync(join(root, "specs", FEATURE, "spec.md"), "Frozen specification\n");
  writeFileSync(join(root, "guard.md"), "Frozen guardrail\n");
  writeFileSync(join(root, "src/code.mjs"), "export const delivered = 1;\n");
  writeFileSync(join(root, "specs", FEATURE, "lifecycle.json"), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: FEATURE, rigor: 1 }, state: "approved", artifacts: [] })}\n`);
  commitAll(root, "candidate");
  return { root, candidate: { commit: git(root, ["rev-parse", "HEAD"]), tree: git(root, ["rev-parse", "HEAD^{tree}"]) } };
}
// An exact manifest-registration commit: one new candidate-evidence json file and its manifest entry (the form evidenceOnlyCommit classifies).
function evidenceFollower(f, name) {
  const path = `specs/${FEATURE}/evidence/${name}.json`, manifestPath = `specs/${FEATURE}/lifecycle.json`;
  mkdirSync(join(f.root, "specs", FEATURE, "evidence"), { recursive: true });
  const body = `{"note":"${name}"}\n`;
  writeFileSync(join(f.root, path), body);
  const manifest = JSON.parse(readFileSync(join(f.root, manifestPath), "utf8"));
  manifest.artifacts.push({ class: "candidate-evidence", path, sha256: n40CreateHash("sha256").update(body).digest("hex"), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(f.root, manifestPath), `${JSON.stringify(manifest)}\n`);
  return commitAll(f.root, `evidence ${name}`);
}
const followerOptions = f => ({ root: f.root, candidate: f.candidate.commit, specPath: `specs/${FEATURE}/spec.md`, guardrailPaths: ["guard.md"], command: [process.execPath, "-e", "console.log('follower targeted run')"], logPath: `specs/${FEATURE}/evidence/targeted.log` });
const refusal = (run) => { try { run(); } catch (error) { return error; } return null; };
test("C30F-G2 (a) HEAD is the candidate plus evidence-only followers: the diagnostic is produced, binds the CANDIDATE, and validates", () => {
  const f = followerFixture();
  try {
    const first = evidenceFollower(f, "one"), second = evidenceFollower(f, "two");
    assert.notEqual(first, second);
    assert.equal(git(f.root, ["rev-parse", "HEAD"]), second);
    const value = produceCriticDiagnostic(followerOptions(f));
    assert.deepEqual(value.candidate, f.candidate, "the candidate, not HEAD, stays the bound identity");
    assert.equal(value.targeted.status, "passed");
    assert.match(readFileSync(join(f.root, value.targeted.log.path), "utf8"), /follower targeted run/u);
    assert.equal(validateCriticDiagnostic(value, { root: f.root, candidate: f.candidate }).targeted.status, "passed");
    assert.deepEqual(Object.keys(value).sort(), ["assurance", "candidate", "fullVerify", "guardrails", "pending", "producer", "schema", "spec", "targeted"]);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C30F-G2 (b) a follower that changes a source path, a spec text, a protected path or a guardrail is refused CDI-DIRTY-CANDIDATE, also behind an evidence-only follower, and nothing is written", () => {
  const changes = [
    ["source path", f => writeFileSync(join(f.root, "src/code.mjs"), "export const delivered = 2;\n")],
    ["spec text", f => writeFileSync(join(f.root, "specs", FEATURE, "spec.md"), "Changed specification\n")],
    ["protected path", f => { mkdirSync(join(f.root, ".claude")); writeFileSync(join(f.root, ".claude/settings.json"), "{}\n"); }],
    ["guardrail", f => writeFileSync(join(f.root, "guard.md"), "Weakened guardrail\n")],
  ];
  for (const [name, change] of changes) {
    const f = followerFixture();
    try {
      evidenceFollower(f, "one");
      change(f); commitAll(f.root, `not evidence-only: ${name}`);
      const error = refusal(() => produceCriticDiagnostic(followerOptions(f)));
      assert.equal(error?.code, "CDI-DIRTY-CANDIDATE", name);
      assert.ok(error.message.includes("Nothing was written") && error.message.includes("is not an evidence-only commit"), error.message);
      assert.equal(existsSync(join(f.root, "specs", FEATURE, "evidence/targeted.log")), false, name);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
});
test("C30F-G2 (c) a rewritten history (HEAD is not a descendant of the candidate) and a dirty tree behind an evidence-only follower stay refused", () => {
  const f = followerFixture();
  try {
    git(f.root, ["checkout", "-q", "--detach", "HEAD"]);
    writeFileSync(join(f.root, "src/code.mjs"), "export const delivered = 3;\n"); commitAll(f.root, "the candidate");
    const candidate = git(f.root, ["rev-parse", "HEAD"]);
    git(f.root, ["checkout", "-q", "--detach", f.candidate.commit]);
    evidenceFollower(f, "side");
    const sibling = refusal(() => produceCriticDiagnostic({ ...followerOptions(f), candidate }));
    assert.equal(sibling?.code, "CDI-DIRTY-CANDIDATE");
    assert.ok(sibling.message.includes("not a descendant"), sibling.message);
    writeFileSync(join(f.root, "specs", FEATURE, "spec.md"), "dirty");
    const dirty = refusal(() => produceCriticDiagnostic(followerOptions(f)));
    assert.equal(dirty?.code, "CDI-DIRTY-CANDIDATE");
    assert.ok(dirty.message.includes("the working tree differs"), dirty.message);
    assert.equal(existsSync(join(f.root, "specs", FEATURE, "evidence/targeted.log")), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C30F-G2 (d) a capture header naming a commit that is no evidence-only follower of the candidate is still refused by the validator", () => {
  const f = followerFixture();
  try {
    evidenceFollower(f, "one");
    const value = produceCriticDiagnostic(followerOptions(f));
    const logPath = join(f.root, value.targeted.log.path), good = readFileSync(logPath, "utf8");
    const head = git(f.root, ["rev-parse", "HEAD"]);
    assert.ok(good.includes(`head: ${head}`), "the capture log names HEAD, the evidence-only follower");
    const forged = (text) => { writeFileSync(logPath, text); return { ...value, targeted: { ...value.targeted, log: { ...value.targeted.log, sha256: diagnosticDigestOf(text) } } }; };
    assert.throws(() => validateCriticDiagnostic(forged(good.replace(`head: ${head}`, `head: ${"a".repeat(40)}`)), { root: f.root, candidate: f.candidate }), /CDI-DIGEST/);
    writeFileSync(join(f.root, "src/code.mjs"), "export const delivered = 9;\n"); const code = commitAll(f.root, "source change");
    assert.throws(() => validateCriticDiagnostic(forged(good.replace(`head: ${head}`, `head: ${code}`)), { root: f.root, candidate: f.candidate }), /CDI-DIGEST/);
    assert.equal(validateCriticDiagnostic(forged(good), { root: f.root, candidate: f.candidate }).targeted.status, "passed", "the log as produced stays accepted: the commits between the candidate and its head are evidence-only");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
// C30F-G2B: the follower rule must hold in a consumer that loads only the packet module, whatever else was loaded first. This file imports critic-course-admission.mjs
// (which installs the classifier), so every proof of that runs in a FRESH child process that imports exactly one module.
const CHILD_VALIDATE = `
import { pathToFileURL } from "node:url";
const input = JSON.parse(process.env.CHILD_INPUT);
if (input.entry) await import(pathToFileURL(input.entry).href);
const module = await import(pathToFileURL(input.module).href);
try {
  if (input.mode === "leaf") { const result = module.validateCriticDiagnostic(JSON.parse(input.diagnosticJson), { root: input.root, candidate: input.candidate }); console.log(JSON.stringify({ ok: true, status: result.targeted.status })); }
  else { const bundle = module.createDiagnosticBundle({ root: input.root, candidate: input.candidate, evidencePaths: input.evidencePaths }); console.log(JSON.stringify({ ok: true, status: bundle.items[0].status.targeted })); }
} catch (error) { console.log(JSON.stringify({ ok: false, code: error.code ?? null, message: String(error.message) })); }
`;
function importOnly(mode, file, f, diagnosticPath, entryFile = null) {
  const input = { mode, entry: entryFile === null ? null : fileURLToPath(new URL(entryFile, import.meta.url)), module: fileURLToPath(new URL(file, import.meta.url)), root: f.root, candidate: f.candidate, evidencePaths: [diagnosticPath], diagnosticJson: mode === "leaf" ? readFileSync(join(f.root, diagnosticPath), "utf8") : null };
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", CHILD_VALIDATE], { encoding: "utf8", env: { ...process.env, CHILD_INPUT: JSON.stringify(input) } });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
}
function writeFollowerDiagnostic(f) {
  const value = produceCriticDiagnostic(followerOptions(f)), diagnosticPath = `specs/${FEATURE}/evidence/diagnostic.json`;
  writeFileSync(join(f.root, diagnosticPath), JSON.stringify(value));
  return { value, diagnosticPath };
}
// C30F-G2C restates (a): the packet module cannot import course admission (a measured TDZ through runtime-projection-v3), so the classifier is installed by the
// consumer ENTRY scripts instead. Each entry is proven in its own fresh child process: load the entry, then validate through the packet module, no TDZ.
for (const entry of ["../scripts/critic-packet-preflight.mjs", "../scripts/critic-claude-host.mjs", "../scripts/codex-critic-packet-host.mjs"]) {
  test(`C30F-G2B (a) loading ${entry.slice(3)} installs the classifier: a diagnostic produced behind an evidence-only follower validates through the packet module`, () => {
    const f = followerFixture();
    try {
      evidenceFollower(f, "one");
      const { diagnosticPath } = writeFollowerDiagnostic(f);
      const viaEntry = importOnly("packet", "./critic-diagnostic-packet.mjs", f, diagnosticPath, entry);
      assert.deepEqual(viaEntry, { ok: true, status: "passed" });
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  });
}
test("C30F-G2B (a) the packet module alone, with no consumer entry loaded, keeps the fail-closed contract", () => {
  const f = followerFixture();
  try {
    evidenceFollower(f, "one");
    const { diagnosticPath } = writeFollowerDiagnostic(f);
    const viaPacket = importOnly("packet", "./critic-diagnostic-packet.mjs", f, diagnosticPath);
    assert.equal(viaPacket.ok, false);
    assert.equal(viaPacket.code, "CDI-DIGEST");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C30F-G2B (b) the leaf alone keeps the documented fail-closed contract: no classifier installed, no follower admitted", () => {
  const f = followerFixture();
  try {
    evidenceFollower(f, "one");
    const { diagnosticPath } = writeFollowerDiagnostic(f);
    const viaLeaf = importOnly("leaf", "./critic-diagnostic-evidence.mjs", f, diagnosticPath);
    assert.equal(viaLeaf.ok, false);
    assert.equal(viaLeaf.code, "CDI-DIGEST");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C30F-G2B (c) with the consumer entry loaded a capture header naming a non-evidence commit is still refused CDI-DIGEST", () => {
  const f = followerFixture();
  try {
    evidenceFollower(f, "one");
    const { value, diagnosticPath } = writeFollowerDiagnostic(f);
    const logPath = join(f.root, value.targeted.log.path), good = readFileSync(logPath, "utf8"), head = git(f.root, ["rev-parse", "HEAD"]);
    writeFileSync(join(f.root, "src/code.mjs"), "export const delivered = 9;\n"); const code = commitAll(f.root, "source change");
    const forgedLog = good.replace(`head: ${head}`, `head: ${code}`);
    writeFileSync(logPath, forgedLog);
    writeFileSync(join(f.root, diagnosticPath), JSON.stringify({ ...value, targeted: { ...value.targeted, log: { ...value.targeted.log, sha256: diagnosticDigestOf(forgedLog) } } }));
    const refused = importOnly("packet", "./critic-diagnostic-packet.mjs", f, diagnosticPath, "../scripts/critic-packet-preflight.mjs");
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "CDI-DIGEST");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
// C30F-G2C: the disposable checkout of a packet holds the candidate commit ONLY. `followerRoot` names the repository the follower commits are read from; it is the one new input.
test("C30F-G2C followerRoot: inside a candidate-only repository the follower is read from followerRoot, and every other header stays refused", () => {
  const f = followerFixture(), only = mkdtempSync(join(tmpdir(), "critic-candidate-only-"));
  try {
    const head = evidenceFollower(f, "one"), { value } = writeFollowerDiagnostic(f);
    const good = readFileSync(join(f.root, value.targeted.log.path), "utf8");
    git(only, ["init", "-q"]); git(only, ["fetch", "-q", "--no-tags", f.root, f.candidate.commit]); git(only, ["checkout", "-q", "--detach", f.candidate.commit]);
    assert.notEqual(spawnSync("git", ["-C", only, "cat-file", "-e", `${head}^{commit}`]).status, 0, "premise: the checkout does not hold the follower commit");
    // The classifier reads receipts through the common directory of the root it is given: that directory must name itself when it is the root.
    const common = join(f.root, ".git");
    assert.equal(git(common, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), git(f.root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
    const header = (headOid, treeOid) => good.replace(/^head: [a-f0-9]{40}\ntree: [a-f0-9]{40}\n/mu, `head: ${headOid}\ntree: ${treeOid}\n`);
    const run = (log, followerRoot) => {
      const v = { ...value, targeted: { ...value.targeted, log: { ...value.targeted.log, sha256: diagnosticDigestOf(log) } } };
      return refusal(() => validateCriticDiagnostic(v, { root: only, candidate: f.candidate, readArtifact: () => Buffer.from(log), ...(followerRoot === undefined ? {} : { followerRoot }) })) ?? "accepted";
    };
    assert.equal(run(good, join(f.root, ".git")), "accepted", "the Git common directory of the host repository is a valid followerRoot");
    assert.equal(run(good, f.root), "accepted");
    assert.equal(run(good)?.code, "CDI-DIGEST", "no followerRoot: the follower commit is unknown in the candidate-only checkout");
    assert.equal(run(good, only)?.code, "CDI-DIGEST", "followerRoot is the candidate-only repository: nothing to classify");
    // A header naming a non-evidence descendant together with that commit's own tree: the tree check passes, the classifier decides and refuses.
    writeFileSync(join(f.root, "src/code.mjs"), "export const delivered = 9;\n"); const code = commitAll(f.root, "source change");
    assert.equal(run(header(code, git(f.root, ["rev-parse", `${code}^{tree}`])), f.root)?.code, "CDI-DIGEST");
    // A non-descendant head (a sibling of the candidate) together with its own tree.
    git(f.root, ["checkout", "-q", "--detach", f.candidate.commit]); writeFileSync(join(f.root, "src/code.mjs"), "export const delivered = 7;\n"); const sibling = commitAll(f.root, "sibling");
    assert.equal(run(header(sibling, git(f.root, ["rev-parse", `${sibling}^{tree}`])), f.root)?.code, "CDI-DIGEST");
    // The follower's own head with a tree that is not its tree.
    assert.equal(run(header(head, f.candidate.tree), f.root)?.code, "CDI-DIGEST");
  } finally { rmSync(f.root, { recursive: true, force: true }); rmSync(only, { recursive: true, force: true }); }
});

// C30J-J5 (C12 / SM-10, the definition only): one per-commit definition of "evidence-only" with three named profiles, shared by the callers that
// already accept such a commit. Each kind is committed on top of the candidate of the follower fixture; the table is what each profile decides.
import * as courseAdmission from "./critic-course-admission.mjs";
import { canonicalJson as packetCanonicalJson } from "../scripts/critic-packet-preflight.mjs";
const kindCommit = (f, make) => {
  git(f.root, ["reset", "-q", "--hard", f.candidate.commit]);
  make(f);
  // `evidenceFollower` commits by itself; the other kinds leave a change to commit.
  return git(f.root, ["status", "--porcelain"]) === "" ? git(f.root, ["rev-parse", "HEAD"]) : commitAll(f.root, "kind");
};
const addFile = (f, path, text) => { mkdirSync(join(f.root, path, ".."), { recursive: true }); writeFileSync(join(f.root, path), text); };
// The one input that separates `followers` from `counters`: the export of a consumed Critic review, bound to a receipt the injected reader returns.
const J5_PACKET = "c".repeat(32);
const J5_RECEIPT = { packetId: J5_PACKET, candidate: { commit: "d".repeat(40), tree: "e".repeat(40) }, reviewPass: 1, findingCount: 0 };
const j5Reader = () => ({ receipt: J5_RECEIPT });
const addExport = (f) => {
  const dir = `specs/${FEATURE}/evidence/critic/${J5_PACKET}`, report = "Report\n", receipt = packetCanonicalJson(J5_RECEIPT);
  addFile(f, `${dir}/report.md`, report); addFile(f, `${dir}/receipt.json`, receipt);
  addFile(f, `${dir}/index.json`, `${JSON.stringify({ schema: "pipeline.session-critic-evidence-index.v1", packetId: J5_PACKET, receiptSha256: diagnosticDigestOf(receipt), reportSha256: diagnosticDigestOf(report), candidate: J5_RECEIPT.candidate, reviewPass: 1, findingCount: 0 })}\n`);
};
const J5_KINDS = [
  // [name, make, counters, carry, followers]: the verdicts of the three profiles; null means "not evidence-only" (a correction).
  ["a manifest registration of one evidence file", f => { evidenceFollower(f, "kind-one"); }, "registered", "registered", "registered"],
  ["the export of a consumed Critic review", addExport, null, "registered", "registered"],
  ["a source change", f => addFile(f, "src/code.mjs", "export const delivered = 2;\n"), null, null, null],
  ["a registration with a source change in the same commit", f => { addFile(f, "src/code.mjs", "export const delivered = 3;\n"); evidenceFollower(f, "kind-mixed"); }, null, null, null],
  ["a feature close commit (a file under specs/<feature>/)", f => addFile(f, `specs/${FEATURE}/result.md`, "Result\n"), null, "registered", null],
  ["an administration-only commit (a backlog file that is no close document)", f => addFile(f, "backlog/items/x.json", "{}\n"), null, "administration", null],
];
const J5_PROFILES = ["counters", "carry", "followers"];
test("C30J-J5 (a) one definition: the three named profiles are exactly the flag sets of the callers, and the per-commit verdict is the table", () => {
  assert.equal(typeof courseAdmission.classifyEvidenceOnlyCommit, "function", "the single per-commit definition is exported");
  assert.deepEqual(courseAdmission.EVIDENCE_ONLY_PROFILES, {
    counters: { exports: false, close: false, administration: false },
    carry: { exports: true, close: true, administration: true },
    followers: { exports: true, close: false, administration: false },
  });
  assert.ok(Object.isFrozen(courseAdmission.EVIDENCE_ONLY_PROFILES) && J5_PROFILES.every(name => Object.isFrozen(courseAdmission.EVIDENCE_ONLY_PROFILES[name])), "no caller can widen a profile");
  const f = followerFixture();
  try {
    for (const [name, make, ...verdicts] of J5_KINDS) {
      const commit = kindCommit(f, make);
      J5_PROFILES.forEach((profile, index) => assert.equal(
        courseAdmission.classifyEvidenceOnlyCommit({ repoRoot: f.root, featureId: FEATURE, commit, profile: courseAdmission.EVIDENCE_ONLY_PROFILES[profile], readConsumedCandidateReceiptFn: j5Reader }),
        verdicts[index], `${name}: ${profile}`));
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C30J-J5 (b) the callers answer exactly what the single definition says: course counters, carry and the follower check agree commit by commit", () => {
  const f = followerFixture();
  try {
    for (const [name, make, ...verdicts] of J5_KINDS) {
      const commit = kindCommit(f, make);
      const counters = courseAdmission.classifyRegisteredEvidenceOnlyCommits({ repoRoot: f.root, featureId: FEATURE, baseCommit: f.candidate.commit, candidateCommit: commit, readConsumedCandidateReceiptFn: j5Reader });
      const carry = courseAdmission.classifyRegisteredEvidenceOnlyCommits({ repoRoot: f.root, featureId: FEATURE, baseCommit: f.candidate.commit, candidateCommit: commit, admitCriticExports: true, readConsumedCandidateReceiptFn: j5Reader });
      const followers = courseAdmission.classifyEvidenceOnlyFollowers({ repoRoot: f.root, featureId: FEATURE, candidateCommit: f.candidate.commit, headCommit: commit, readConsumedCandidateReceiptFn: j5Reader });
      assert.equal(counters.evidenceOnlyCommits.includes(commit), verdicts[0] === "registered", `${name}: course counters`);
      assert.equal(counters.administrationDocumentationCommits.length, 0, `${name}: the counters never pass an administration commit over`);
      assert.equal(carry.evidenceOnlyCommits.includes(commit), verdicts[1] !== null, `${name}: carry`);
      assert.equal(carry.administrationDocumentationCommits.includes(commit), verdicts[1] === "administration", `${name}: carry administration`);
      assert.equal(followers.ok, verdicts[2] === "registered", `${name}: followers`);
      assert.equal(followers.offending ?? null, verdicts[2] === "registered" ? null : commit, `${name}: the offending commit is named`);
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C30J-J5 (c) the definition never throws and refuses on anything it cannot read: a bad commit, a bad feature id, a missing or unknown profile", () => {
  const f = followerFixture();
  try {
    const commit = kindCommit(f, f => { evidenceFollower(f, "kind-garbage"); });
    const ask = (over) => courseAdmission.classifyEvidenceOnlyCommit({ repoRoot: f.root, featureId: FEATURE, commit, profile: courseAdmission.EVIDENCE_ONLY_PROFILES.followers, ...over });
    assert.equal(ask({}), "registered", "premise: the same call with good input answers");
    for (const over of [{ commit: "not-an-oid" }, { commit: "a".repeat(40) }, { featureId: "../escape" }, { featureId: undefined }, { profile: undefined }, { profile: { exports: "yes", close: 1, administration: {} } }, { repoRoot: join(f.root, "missing") }]) {
      assert.equal(ask(over), null, JSON.stringify(Object.keys(over)));
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C30J-J5 (d) every exact-HEAD check keeps its exact HEAD: a capture made at a follower HEAD is refused for an exact-head caller, the profile table has no package or Verify entry", () => {
  const f = followerFixture();
  try {
    const head = evidenceFollower(f, "exact-one");
    const headTree = git(f.root, ["rev-parse", `${head}^{tree}`]);
    const log = `command: node check\nlabel: targeted-check\nexitCode: 0\nhead: ${head}\ntree: ${headTree}\ndirty: false\n--- stdout ---\nok\n--- stderr ---\n`;
    const value = { schema: "pipeline.critic-diagnostic-evidence.v1", producer: "critic-diagnostic-evidence", assurance: "captured-process-output-not-host-attested", candidate: f.candidate,
      spec: { path: `specs/${FEATURE}/spec.md`, sha256: diagnosticDigestOf("Frozen specification\n") }, guardrails: [{ path: "guard.md", sha256: diagnosticDigestOf("Frozen guardrail\n") }], fullVerify: { status: "not-run", evidence: null },
      targeted: { label: "targeted-check", status: "passed", exitCode: 0, log: { path: `specs/${FEATURE}/evidence/exact.log`, sha256: diagnosticDigestOf(log) } }, pending: ["full-verify"] };
    const run = (extra) => refusal(() => validateCriticDiagnostic(value, { root: f.root, candidate: f.candidate, readArtifact: () => Buffer.from(log), ...extra })) ?? "accepted";
    assert.equal(run({}), "accepted", "premise: the default caller admits the evidence-only follower HEAD");
    assert.equal(run({ exactCaptureHead: true })?.code, "CDI-DIGEST", "the exact-head caller does not");
    assert.deepEqual(Object.keys(courseAdmission.EVIDENCE_ONLY_PROFILES), J5_PROFILES, "a package candidate or a Verify result has no profile: those checks stay bound to the exact commit");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
// C66 TF3B (ADR-0122 Decision 3, AC-175): the diagnostic may be derived from a Verify receipt of the same commit, tree and command. It is then labelled verify-receipt-derived and never captured process
// output; the suite does not run. Any drift runs the diagnostic suite as before. The finder (scripts/verify-evidence-producer.mjs) hands the receipt in as `derivedReceipt`; the lib only trusts it after its own checks.
import { sealVerifySuiteReceipt } from "./verify-resume.mjs";
const TF3B_CAPTURED = "captured-process-output-not-host-attested", TF3B_DERIVED = "verify-receipt-derived";
const tf3bSha = (bytes) => createHash("sha256").update(bytes).digest("hex");
function tf3bReceipt(f, { log = "receipt line one\nreceipt line two", exitCode = 0, truncated = false, candidate = f.candidate } = {}) {
  const bytes = Buffer.from(log);
  const receipt = sealVerifySuiteReceipt({ runId: "verify-1-aaaa", candidate, suite: "configured-verify", implementationSha256: "1".repeat(64),
    inputs: { files: [{ path: "adapter.mjs", fileSha256: "2".repeat(64) }], nonFiles: [{ kind: "declared-tree:root", path: null, sha256: "3".repeat(64) }] },
    environmentContractSha256: "4".repeat(64), policySha256: "5".repeat(64), status: "completed", exitCode,
    log: { path: "logs/configured-verify.log", fileSha256: tf3bSha(bytes), byteLength: bytes.length, truncated },
    startedAt: "2026-11-26T10:00:00.000Z", completedAt: "2026-11-26T10:00:01.000Z", caseCompletion: null });
  return { receipt, logBytes: bytes, receiptSha256: receipt.receiptSha256 };
}
// The suite command writes a marker file OUTSIDE the repository: its existence is the proof that the suite ran.
function tf3bOptions(f, logPath, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "critic-tf3b-marker-")), marker = join(dir, "ran");
  return { dir, marker, options: { root: f.root, specPath: "spec.md", guardrailPaths: ["guard.md"], logPath, command: [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "ran")`], ...extra } };
}
const tf3bLog = (f, value) => readFileSync(join(f.root, value.targeted.log.path), "utf8");
let tf3bVariant = 0;
// A variant of a produced value: the transformed log is written next to the original (never over it) and the value points at it with the matching digest.
function tf3bRewrite(f, value, transform, patch = {}) {
  const text = transform(readFileSync(join(f.root, value.targeted.log.path), "utf8")), path = `${value.targeted.log.path}.variant-${tf3bVariant += 1}`;
  writeFileSync(join(f.root, path), text);
  return { ...value, ...patch, targeted: { ...value.targeted, ...(patch.targeted ?? {}), log: { path, sha256: tf3bSha(text) } } };
}
test("C66 TF3B (a) a same-candidate Verify receipt derives the diagnostic: the suite command does not run, the log and the JSON carry the derived label, the JSON key set stays closed", () => {
  const f = fixture(), t = tf3bOptions(f, "evidence/derived-a.log");
  try {
    const input = tf3bReceipt(f);
    const value = produceCriticDiagnostic({ ...t.options, derivedReceipt: input });
    assert.equal(existsSync(t.marker), false, "the suite command did not run");
    assert.equal(value.assurance, TF3B_DERIVED);
    assert.deepEqual(Object.keys(value).sort(), ["assurance", "candidate", "fullVerify", "guardrails", "pending", "producer", "schema", "spec", "targeted"], "receiptSha256 lives in the log header only");
    assert.equal(value.targeted.status, "passed"); assert.equal(value.targeted.exitCode, 0);
    const text = tf3bLog(f, value);
    assert.match(text, /^command: [^\n]+\nlabel: targeted-check\nexitCode: 0\n/u);
    assert.ok(text.includes(`exitCode: 0\nhead: ${f.candidate.commit}\ntree: ${f.candidate.tree}\ndirty: false\nassurance: ${TF3B_DERIVED}\nreceiptSha256: ${input.receiptSha256}\n--- stdout ---\nreceipt line one\nreceipt line two\n--- stderr ---\n`), text);
    assert.ok(text.endsWith("\n--- stderr ---\n"), "an explicit empty stderr section: the receipt has only the combined stream");
    assert.equal(validateCriticDiagnostic(value, f).targeted.status, "passed");
  } finally { rmSync(f.root, { recursive: true, force: true }); rmSync(t.dir, { recursive: true, force: true }); }
});
test("C66 TF3B (b) the validator accepts the derived header only with the derived label and the old header only with the captured label, and a derived log needs exit code 0 and the exact candidate", () => {
  const f = fixture(), t = tf3bOptions(f, "evidence/derived-b.log"), c = tf3bOptions(f, "evidence/captured-b.log");
  try {
    const derived = produceCriticDiagnostic({ ...t.options, derivedReceipt: tf3bReceipt(f) });
    const captured = produceCriticDiagnostic(c.options);
    assert.equal(captured.assurance, TF3B_CAPTURED);
    assert.equal(validateCriticDiagnostic(captured, f).targeted.status, "passed");
    assert.throws(() => validateCriticDiagnostic({ ...derived, assurance: TF3B_CAPTURED }, f), /CDI-/u, "a derived log under the captured label");
    assert.throws(() => validateCriticDiagnostic({ ...captured, assurance: TF3B_DERIVED }, f), /CDI-/u, "a captured log under the derived label");
    assert.throws(() => validateCriticDiagnostic({ ...derived, assurance: "something-else" }, f), /CDI-/u);
    const drop = tf3bRewrite(f, derived, (text) => text.replace(/assurance: [^\n]+\nreceiptSha256: [a-f0-9]{64}\n/u, ""));
    assert.throws(() => validateCriticDiagnostic(drop, f), /CDI-/u, "the derived label without the derived header lines");
    const shortHash = tf3bRewrite(f, derived, (text) => text.replace(/receiptSha256: ([a-f0-9]{63})[a-f0-9]\n/u, "receiptSha256: $1\n"));
    assert.throws(() => validateCriticDiagnostic(shortHash, f), /CDI-/u, "a receipt digest that is not 64 hex");
    const failed = tf3bRewrite(f, derived, (text) => text.replace("exitCode: 0\n", "exitCode: 1\n"), { targeted: { exitCode: 1, status: "failed" } });
    assert.throws(() => validateCriticDiagnostic(failed, f), /CDI-/u, "a derived log must carry exit code 0");
    const other = tf3bRewrite(f, derived, (text) => text.replace(`head: ${f.candidate.commit}`, `head: ${"a".repeat(40)}`));
    assert.throws(() => validateCriticDiagnostic(other, f), /CDI-/u, "a derived log names the candidate itself, never another HEAD");
    const dirty = tf3bRewrite(f, derived, (text) => text.replace("dirty: false", "dirty: true"));
    assert.throws(() => validateCriticDiagnostic(dirty, f), /CDI-/u, "a derived log is of a clean candidate");
    assert.equal(validateCriticDiagnostic(derived, f).targeted.status, "passed", "the untouched derived value still validates");
  } finally { rmSync(f.root, { recursive: true, force: true }); rmSync(t.dir, { recursive: true, force: true }); rmSync(c.dir, { recursive: true, force: true }); }
});
test("C66 TF3B (c) every fallback runs the suite as before and labels the result captured: no receipt, another commit or tree, a failed receipt, a truncated or an altered log", () => {
  const f = fixture();
  const good = tf3bReceipt(f);
  const cases = [
    ["no receipt", null],
    ["another candidate tree", tf3bReceipt(f, { candidate: { commit: f.candidate.commit, tree: "b".repeat(40) } })],
    ["another candidate commit", tf3bReceipt(f, { candidate: { commit: "c".repeat(40), tree: f.candidate.tree } })],
    ["a failed receipt", tf3bReceipt(f, { exitCode: 1 })],
    ["a truncated log", tf3bReceipt(f, { truncated: true })],
    ["an altered log", { ...good, logBytes: Buffer.from("tampered after the receipt") }],
    ["a receipt whose digest does not match its body", { ...good, receiptSha256: "d".repeat(64), receipt: { ...good.receipt, receiptSha256: "d".repeat(64) } }],
    ["a malformed input", { receipt: null, logBytes: null, receiptSha256: "nope" }],
  ];
  try {
    for (const [name, derivedReceipt] of cases) {
      const t = tf3bOptions(f, `evidence/fallback-${tf3bSha(name).slice(0, 8)}.log`);
      try {
        const value = produceCriticDiagnostic({ ...t.options, derivedReceipt });
        assert.equal(existsSync(t.marker), true, `${name}: the suite ran`);
        assert.equal(value.assurance, TF3B_CAPTURED, name);
        assert.ok(!tf3bLog(f, value).includes("receiptSha256:"), `${name}: no derived header`);
        assert.equal(validateCriticDiagnostic(value, f).targeted.status, "passed", name);
      } finally { rmSync(t.dir, { recursive: true, force: true }); }
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C66 TF3B (d) a derived log is redacted like a capture: the repository root and any host path in the receipt log never reach the file", () => {
  const f = fixture(), t = tf3bOptions(f, "evidence/derived-d.log");
  try {
    const value = produceCriticDiagnostic({ ...t.options, derivedReceipt: tf3bReceipt(f, { log: `at ${f.root}/src/x.mjs\nsee /home/someone/private/y.mjs and C:\\Users\\someone\\z.txt\nfile:///mnt/c/Users/someone/q` }) });
    const text = tf3bLog(f, value);
    assert.ok(!text.includes(f.root), "the repository root is redacted");
    assert.ok(text.includes("<repo-root>/src/x.mjs"));
    assert.ok(!text.includes("/home/someone") && !text.includes("C:\\Users\\someone") && !text.includes("/mnt/c/Users/someone"), text);
    assert.ok(text.includes("<host-path>"));
    assert.equal(validateCriticDiagnostic(value, f).targeted.status, "passed");
  } finally { rmSync(f.root, { recursive: true, force: true }); rmSync(t.dir, { recursive: true, force: true }); }
});
test("C66 TF3B (e) the dirty, follower and no-overwrite guards stand in front of the derived branch", () => {
  const f = fixture(), t = tf3bOptions(f, "evidence/derived-e.log");
  try {
    writeFileSync(join(f.root, "spec.md"), "dirty");
    assert.throws(() => produceCriticDiagnostic({ ...t.options, derivedReceipt: tf3bReceipt(f) }), /CDI-DIRTY-CANDIDATE/u);
    assert.equal(existsSync(join(f.root, "evidence/derived-e.log")), false, "nothing was written");
    git(f.root, ["checkout", "--", "spec.md"]);
    produceCriticDiagnostic({ ...t.options, derivedReceipt: tf3bReceipt(f) });
    const before = readFileSync(join(f.root, "evidence/derived-e.log"), "utf8");
    assert.throws(() => produceCriticDiagnostic({ ...t.options, derivedReceipt: tf3bReceipt(f) }), /CDI-OUTPUT-EXISTS/u);
    assert.equal(readFileSync(join(f.root, "evidence/derived-e.log"), "utf8"), before, "the first log is never overwritten");
  } finally { rmSync(f.root, { recursive: true, force: true }); rmSync(t.dir, { recursive: true, force: true }); }
  const g = followerFixture(), u = tf3bOptions(g, `specs/${FEATURE}/evidence/derived-e2.log`, { specPath: `specs/${FEATURE}/spec.md`, candidate: g.candidate.commit });
  try {
    evidenceFollower(g, "one");
    const value = produceCriticDiagnostic({ ...u.options, derivedReceipt: tf3bReceipt(g) });
    // C72 W1-C (B26, AC-264; this was "the suite ran" before): HEAD behind evidence-only followers only no longer forces a second suite run when the receipt is bound to exactly the candidate (see (g) and (h)).
    assert.equal(existsSync(u.marker), false, "a receipt of exactly the candidate stands in although only evidence-only commits follow");
    assert.equal(value.assurance, TF3B_DERIVED);
  } finally { rmSync(g.root, { recursive: true, force: true }); rmSync(u.dir, { recursive: true, force: true }); }
});
test("C72 W1-C (g) a receipt of exactly the candidate derives the diagnostic when HEAD is past it by evidence-only commits only; the derived log names the candidate, not HEAD, and the value validates at HEAD", () => {
  const f = followerFixture(), t = tf3bOptions(f, `specs/${FEATURE}/evidence/derived-g.log`, { specPath: `specs/${FEATURE}/spec.md`, candidate: f.candidate.commit });
  try {
    evidenceFollower(f, "g-one"); evidenceFollower(f, "g-two");
    const input = tf3bReceipt(f), value = produceCriticDiagnostic({ ...t.options, derivedReceipt: input });
    assert.equal(existsSync(t.marker), false, "the suite command did not run");
    assert.equal(value.assurance, TF3B_DERIVED);
    assert.deepEqual(value.candidate, f.candidate);
    assert.ok(tf3bLog(f, value).includes(`head: ${f.candidate.commit}\ntree: ${f.candidate.tree}\ndirty: false\nassurance: ${TF3B_DERIVED}\nreceiptSha256: ${input.receiptSha256}\n`));
    assert.equal(validateCriticDiagnostic(value, { root: f.root, candidate: f.candidate }).targeted.status, "passed");
  } finally { rmSync(f.root, { recursive: true, force: true }); rmSync(t.dir, { recursive: true, force: true }); }
});
test("C72 W1-C (h) a receipt bound to another tree or commit is never reused behind evidence-only followers, and a follower that is not evidence-only still refuses", () => {
  const f = followerFixture();
  try {
    evidenceFollower(f, "h-one");
    for (const [name, candidate] of [["another tree", { commit: f.candidate.commit, tree: "b".repeat(40) }], ["another commit", { commit: "c".repeat(40), tree: f.candidate.tree }]]) {
      const t = tf3bOptions(f, `specs/${FEATURE}/evidence/derived-h-${name.replace(" ", "-")}.log`, { specPath: `specs/${FEATURE}/spec.md`, candidate: f.candidate.commit });
      try {
        const value = produceCriticDiagnostic({ ...t.options, derivedReceipt: tf3bReceipt(f, { candidate }) });
        assert.equal(existsSync(t.marker), true, `${name}: the suite ran`);
        assert.equal(value.assurance, TF3B_CAPTURED, name);
      } finally { rmSync(t.dir, { recursive: true, force: true }); }
    }
    writeFileSync(join(f.root, "src/code.mjs"), "export const delivered = 2;\n"); commitAll(f.root, "a code commit after the candidate");
    const t = tf3bOptions(f, `specs/${FEATURE}/evidence/derived-h-code.log`, { specPath: `specs/${FEATURE}/spec.md`, candidate: f.candidate.commit });
    try {
      assert.throws(() => produceCriticDiagnostic({ ...t.options, derivedReceipt: tf3bReceipt(f) }), /CDI-DIRTY-CANDIDATE/u);
      assert.equal(existsSync(t.marker), false, "nothing ran");
    } finally { rmSync(t.dir, { recursive: true, force: true }); }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C66 TF3B (f) a derived log never admits an evidence-only follower HEAD, although the same header under the captured label does (C30J-J5 (d) shape)", () => {
  const f = followerFixture();
  try {
    const head = evidenceFollower(f, "tf3b-follower");
    const headTree = git(f.root, ["rev-parse", `${head}^{tree}`]);
    const header = `command: node check\nlabel: targeted-check\nexitCode: 0\nhead: ${head}\ntree: ${headTree}\ndirty: false\n`;
    const make = (derived) => {
      const log = `${header}${derived ? `assurance: ${TF3B_DERIVED}\nreceiptSha256: ${"a".repeat(64)}\n` : ""}--- stdout ---\nok\n--- stderr ---\n`;
      return { log, value: { schema: "pipeline.critic-diagnostic-evidence.v1", producer: "critic-diagnostic-evidence", assurance: derived ? TF3B_DERIVED : TF3B_CAPTURED, candidate: f.candidate,
        spec: { path: `specs/${FEATURE}/spec.md`, sha256: diagnosticDigestOf("Frozen specification\n") }, guardrails: [{ path: "guard.md", sha256: diagnosticDigestOf("Frozen guardrail\n") }], fullVerify: { status: "not-run", evidence: null },
        targeted: { label: "targeted-check", status: "passed", exitCode: 0, log: { path: `specs/${FEATURE}/evidence/follower.log`, sha256: diagnosticDigestOf(log) } }, pending: ["full-verify"] } };
    };
    const run = ({ log, value }) => refusal(() => validateCriticDiagnostic(value, { root: f.root, candidate: f.candidate, readArtifact: () => Buffer.from(log) })) ?? "accepted";
    assert.equal(run(make(false)), "accepted", "premise: the captured label admits the evidence-only follower HEAD");
    assert.equal(run(make(true))?.code, "CDI-DIGEST", "the derived label names the candidate itself");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C73 S4b (1) (AC-264, greenfield 070_15): a diagnostic that lacks required guardrails says exactly which ones it lacks and which it holds, so the repair is not a guess.
test("C73-S4b CDI-GUARDRAILS names the required guardrails the diagnostic lacks (absent or with another digest) and the ones it holds", () => {
  const f = fixture();
  try {
    const value = produceCriticDiagnostic(options(f));
    const held = value.guardrails.map((row) => ({ ...row }));
    const required = [...held, { path: "extra.md", sha256: "a".repeat(64) }, { path: "guard2.md", sha256: "b".repeat(64) }];
    const error = refusal(() => validateCriticDiagnostic(value, { root: f.root, candidate: f.candidate, guardrails: required }));
    assert.equal(error?.code, "CDI-GUARDRAILS");
    assert.deepEqual(error.missingPaths, ["extra.md", "guard2.md"]);
    assert.deepEqual(error.heldPaths, ["guard.md"]);
    assert.match(error.message, /extra\.md, guard2\.md/u);
    const stale = refusal(() => validateCriticDiagnostic(value, { root: f.root, candidate: f.candidate, guardrails: [{ path: "guard.md", sha256: "c".repeat(64) }] }));
    assert.deepEqual(stale.missingPaths, ["guard.md"], "a guardrail held with another digest is lacking too");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C73 S4c (item 4, AC-264; AGY 070_15 round 2): a re-run of the diagnostic without --base derived no required guardrails and the preflight refused it again (the CDP-EVIDENCE-MODE loop).
// Without --base the required guardrails now come from the ACCEPTED earlier diagnostic of the same round: one that the feature manifest registers, that binds exactly this candidate commit and tree
// and that validates. Add-only: a registered diagnostic of another candidate, an unregistered file and a registered file that no longer validates add nothing.
test("C73-S4c a re-run without --base takes the required guardrails from the accepted earlier diagnostic of the same candidate and from nothing else", () => {
  const f = derivedFixture();
  try {
    const script = resolve("plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs");
    const cli = (name, extra = []) => spawnSync(process.execPath, [script, "--root", f.root, "--spec", "spec.md", "--log", `specs/feat/evidence/${name}.log`, "--out", `specs/feat/evidence/${name}.json`, ...extra, "--", process.execPath, "-e", "process.exit(0)"], { encoding: "utf8" });
    const file = (name) => join(f.root, `specs/feat/evidence/${name}.json`);
    const pathsOf = (name) => JSON.parse(readFileSync(file(name), "utf8")).guardrails.map((row) => row.path);
    const register = (...names) => { mkdirSync(join(f.root, "specs", "feat"), { recursive: true }); writeFileSync(join(f.root, "specs", "feat", "lifecycle.json"), JSON.stringify({ artifacts: names.flatMap((name) => [`${name}.json`, `${name}.log`].map((leaf) => ({ class: "candidate-evidence", path: `specs/feat/evidence/${leaf}` }))) })); };
    const first = cli("d1", ["--base", f.base]);
    assert.equal(first.status, 0, first.stderr);
    const required = pathsOf("d1");
    assert.ok(required.includes(MANIFEST_JSON) && required.length > 1, JSON.stringify(required));
    // an unregistered file is not accepted: the re-run behaves as it did (the explicit set only, here empty)
    assert.equal(cli("d2").status, 0);
    assert.deepEqual(pathsOf("d2"), []);
    // registered, same candidate, valid: the re-run holds every required guardrail, and the output validates against them
    register("d1");
    const third = cli("d3");
    assert.equal(third.status, 0, third.stderr);
    assert.deepEqual(pathsOf("d3"), required);
    const value = JSON.parse(readFileSync(file("d3"), "utf8"));
    assert.doesNotThrow(() => validateCriticDiagnostic(value, { root: f.root, candidate: f.candidate, spec: value.spec, guardrails: JSON.parse(readFileSync(file("d1"), "utf8")).guardrails }));
    // add-only: an explicit --guardrail joins the inherited set, deduplicated and sorted
    assert.equal(cli("d4", ["--guardrail", "guard.md"]).status, 0);
    assert.deepEqual(pathsOf("d4"), [...new Set([...required, "guard.md"])].sort());
    // a registered file that no longer validates (its digest was altered) adds nothing
    const original = readFileSync(file("d1"), "utf8");
    const tampered = JSON.parse(original); tampered.guardrails[0].sha256 = "f".repeat(64);
    writeFileSync(file("d1"), JSON.stringify(tampered, null, 2));
    assert.equal(cli("d5").status, 0);
    assert.deepEqual(pathsOf("d5"), []);
    writeFileSync(file("d1"), original);
    // a registered diagnostic of ANOTHER candidate is not this round's: after a new commit it is ignored
    writeFileSync(join(f.root, "later.md"), "a later change\n");
    commitAll(f.root, "a later candidate");
    assert.equal(cli("d6").status, 0);
    assert.deepEqual(pathsOf("d6"), []);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C73 S4d (item 1, AC-264; AGY greenfield 070_15 pass 25-26): the commit after the candidate that holds the security triage receipts (`security-scan.mjs --record-triage`) is evidence only: it adds
// or appends rows to project/security-triage-receipts.json and nothing else. Every definition of "evidence-only" that admits an export or an addendum after the candidate admits it too; a commit that
// touches any other path, or that rewrites, removes or malforms a row, is still a correction.
const S4D_RECEIPTS = "project/security-triage-receipts.json";
const s4dRow = (n, over = {}) => ({ findingId: `sf-${n.toString(16).padStart(16, "0")}`, decision: "accepted-with-reason", reason: "reviewed: the sink is not reachable", recordedAt: "2026-11-30T10:00:00.000Z", ...over });
const s4dWrite = (f, rows, document = {}) => { mkdirSync(join(f.root, "project"), { recursive: true }); writeFileSync(join(f.root, S4D_RECEIPTS), `${JSON.stringify({ schema: "pipeline.security-triage-receipts.v1", receipts: rows, ...document }, null, 2)}\n`); };
const s4dFollowers = (f, headCommit) => courseAdmission.classifyEvidenceOnlyFollowers({ repoRoot: f.root, featureId: FEATURE, candidateCommit: f.candidate.commit, headCommit });
const s4dKind = (f, commit, profile) => courseAdmission.classifyEvidenceOnlyCommit({ repoRoot: f.root, featureId: FEATURE, commit, profile: courseAdmission.EVIDENCE_ONLY_PROFILES[profile] });
test("C73-S4d (1) a commit that only adds or appends security triage receipts is evidence-only for the follower check, the profiles and the producer, and the diagnostic produced behind it validates", () => {
  const f = followerFixture();
  try {
    s4dWrite(f, [s4dRow(1)]);
    const first = commitAll(f.root, "chore(security): record triage receipt");
    s4dWrite(f, [s4dRow(1), s4dRow(2, { decision: "fixed", reason: "patched" })]);
    const second = commitAll(f.root, "chore(security): record a second triage receipt");
    assert.deepEqual(s4dFollowers(f, second), { ok: true, reason: null, offending: null, commits: [first, second] });
    for (const [commit, profile] of [[first, "followers"], [second, "followers"], [second, "carry"]]) assert.notEqual(s4dKind(f, commit, profile), null, `${profile} admits the receipt commit ${commit.slice(0, 8)}`);
    assert.equal(s4dKind(f, second, "counters"), null, "the course counters stay registrations only");
    const value = produceCriticDiagnostic(followerOptions(f));
    assert.deepEqual(value.candidate, f.candidate, "the candidate, not HEAD, stays the bound identity");
    assert.equal(value.targeted.status, "passed");
    assert.equal(validateCriticDiagnostic(value, { root: f.root, candidate: f.candidate }).targeted.status, "passed", "the registration-side validator admits the same follower HEAD");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
test("C73-S4d (1) a receipt commit with any other path, a rewritten, removed or malformed row, another shape or an executable file is a correction: the follower check names it and the producer refuses and writes nothing", () => {
  const cases = [
    ["a receipt plus a source change", (f) => { s4dWrite(f, [s4dRow(1)]); writeFileSync(join(f.root, "src/code.mjs"), "export const delivered = 2;\n"); }],
    ["a receipt plus another project file", (f) => { s4dWrite(f, [s4dRow(1)]); writeFileSync(join(f.root, "project/other-record.json"), "{}\n"); }],
    ["a receipt plus a test file", (f) => { s4dWrite(f, [s4dRow(1)]); writeFileSync(join(f.root, "src/code.test.mjs"), "// a test\n"); }],
    ["a malformed appended row (bad id)", (f) => s4dWrite(f, [s4dRow(1, { findingId: "sf-xyz" })])],
    ["an appended row with an unknown decision", (f) => s4dWrite(f, [s4dRow(1, { decision: "wont-fix" })])],
    ["an appended row with a blank reason", (f) => s4dWrite(f, [s4dRow(1, { reason: "   " })])],
    ["another schema", (f) => s4dWrite(f, [s4dRow(1)], { schema: "pipeline.other.v1" })],
    ["an extra document key", (f) => s4dWrite(f, [s4dRow(1)], { note: "extra" })],
    ["an executable receipt file", (f) => { s4dWrite(f, [s4dRow(1)]); chmodSync(join(f.root, S4D_RECEIPTS), 0o755); }],
  ];
  for (const [name, change] of cases) {
    const f = followerFixture();
    try {
      change(f);
      const commit = commitAll(f.root, `not evidence-only: ${name}`);
      const classified = s4dFollowers(f, commit);
      assert.equal(classified.ok, false, name);
      assert.equal(classified.offending, commit, name);
      const error = refusal(() => produceCriticDiagnostic(followerOptions(f)));
      assert.equal(error?.code, "CDI-DIRTY-CANDIDATE", name);
      assert.ok(error.message.includes("is not an evidence-only commit") && error.message.includes("Nothing was written"), error.message);
      assert.equal(existsSync(join(f.root, `specs/${FEATURE}/evidence/targeted.log`)), false, `${name}: nothing was written`);
    } finally { rmSync(f.root, { recursive: true, force: true }); }
  }
  const history = followerFixture();
  try {
    s4dWrite(history, [s4dRow(1), s4dRow(2)]);
    const base = commitAll(history.root, "chore(security): record triage receipts");
    assert.equal(s4dFollowers(history, base).ok, true, "premise: the first receipt commit is evidence-only");
    for (const [name, rows] of [["a rewritten earlier row", [s4dRow(1, { reason: "edited afterwards" }), s4dRow(2), s4dRow(3)]], ["a removed row", [s4dRow(1)]]]) {
      s4dWrite(history, rows);
      const commit = commitAll(history.root, `not evidence-only: ${name}`);
      const classified = s4dFollowers(history, commit);
      assert.equal(classified.ok, false, name);
      assert.equal(classified.offending, commit, name);
      git(history.root, ["reset", "-q", "--hard", base]);
    }
  } finally { rmSync(history.root, { recursive: true, force: true }); }
});

test("C112 (CX111-2b): capture log on an evidence-only follower HEAD annotates candidate commit/tree and validates", () => {
  const f = followerFixture();
  try {
    const head = evidenceFollower(f, "c112-cand");
    const value = produceCriticDiagnostic(followerOptions(f));
    const text = readFileSync(join(f.root, value.targeted.log.path), "utf8");
    assert.ok(text.includes(`head: ${head}\n`), "keeps follower HEAD");
    assert.ok(text.includes(`candidate: ${f.candidate.commit} (tree ${f.candidate.tree})\n--- stdout ---\n`), text);
    assert.equal(validateCriticDiagnostic(value, { root: f.root, candidate: f.candidate }).targeted.status, "passed");
    const tampered = text.replace(`candidate: ${f.candidate.commit}`, `candidate: ${"f".repeat(40)}`);
    const bad = { ...value, targeted: { ...value.targeted, log: { ...value.targeted.log, sha256: diagnosticDigestOf(tampered) } } };
    assert.equal(refusal(() => validateCriticDiagnostic(bad, { root: f.root, candidate: f.candidate, readArtifact: () => Buffer.from(tampered) }))?.code, "CDI-DIGEST");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
