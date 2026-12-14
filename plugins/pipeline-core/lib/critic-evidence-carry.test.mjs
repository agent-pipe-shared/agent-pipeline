// SPDX-License-Identifier: SUL-1.0
// AC-108 (closest accepted criterion; PRD and Spec unchanged): the Critic evidence of an earlier reviewed commit R stays valid for a
// candidate C when every path changed between R and C is administration or documentation, and never otherwise.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { ADMINISTRATION_DOCUMENTATION_CLASSES, administrationDocumentationClassOf, isAdministrationDocumentationPath } from "./administration-documentation-paths.mjs";
import { createHash } from "node:crypto";
import { decideCriticEvidenceCarry, administrationDocumentationOnlyCommit, describeCriticCarry, featureBoundDirectoryIds, isEvidenceIgnorePath, isGitleaksIgnoreAppend, isProjectEvidenceIgnoreChange, PREPARED_CONSUMER_VERIFY_ADAPTER_DIGEST, PREPARED_CONSUMER_VERIFY_ADAPTER_LOCATION, PROJECT_EVIDENCE_IGNORE_LINE, PROJECT_GITIGNORE_PATH } from "./critic-evidence-carry.mjs";
import * as carryModule from "./critic-evidence-carry.mjs";
import * as stage0FootprintModule from "./stage0-commit-footprint.mjs";
import { postReviewCarryAddendumFinding } from "./critic-dispatch-carry-read.mjs";
import { CONSUMER_VERIFY_ADAPTER, CONSUMER_VERIFY_ADAPTER_PATH } from "./consumer-verify.mjs";
import { DISPATCH_RECORD_SCHEMA } from "./dispatch-record.mjs";
import { isRecordOnlyPath } from "./record-only-paths.mjs";
import { securityFindingId } from "./security-triage-receipt.mjs";
import { classifyEvidenceOnlyCommit, classifyEvidenceOnlyFollowers, criticAddendumOnlyCommit, EVIDENCE_ONLY_PROFILES } from "./critic-course-admission.mjs";

function repo(t) {
  const root = mkdtempSync(join(tmpdir(), "critic-evidence-carry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(["init", "--quiet"]);
  // Hermetic bytes: a user-level core.autocrlf (input or true) would normalize CRLF fixtures at `git add`, and the line-ending near miss below would
  // then compare identical blobs. The code under test reads stored blobs, so the fixture repository stores exactly the bytes it is given.
  git(["config", "core.autocrlf", "false"]);
  git(["config", "core.safecrlf", "false"]);
  const write = (path, text = "x\n") => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const commit = (message) => {
    git(["add", "-A"]);
    git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "--allow-empty", "-m", message]);
    return git(["rev-parse", "HEAD"]);
  };
  return { root, git, write, commit };
}
const decide = (r, reviewedCommit, candidateCommit, extra = {}) => decideCriticEvidenceCarry({ repoRoot: r.root, reviewedCommit, candidateCommit, ...extra });

test("the set names every class and pins what belongs to each", () => {
  const ids = ADMINISTRATION_DOCUMENTATION_CLASSES.map((entry) => entry.id);
  assert.deepEqual(ids, ["record-only", "documentation-markdown", "readme", "backlog", "feature-package-generated", "feature-evidence", "audit-bundle"]);
  const inSet = {
    "record-only": ["evidence/verify-latest.json", "backlog/evidence/a.json", "docs/state.md", "project/pipeline-state.json", ".claude/pipeline-state.json", "specs/f/evidence/x.log"],
    "documentation-markdown": ["docs/guide.md", "docs/deep/dir/note.md", "docs/push-release-flow.md"],
    readme: ["docs/README.md", "docs/sub/README", "backlog/README.md", "specs/f/README.md", "audit-bundles/f/README.txt"],
    backlog: ["backlog/index.json", "backlog/items/a.md", "backlog/notes/plain.txt", "backlog/transitions.ndjson"],
    "feature-package-generated": ["specs/f/lifecycle.json", "specs/f/result.md"],
    "feature-evidence": ["specs/f/evidence/anything.json", "specs/f/evidence/sub/dir/file.bin"],
    "audit-bundle": ["audit-bundles/f/abc/manifest.json", "audit-bundles/f/x.json"],
  };
  for (const [id, paths] of Object.entries(inSet)) {
    for (const path of paths) assert.ok(isAdministrationDocumentationPath(path), `${path} (${id})`);
  }
  assert.equal(administrationDocumentationClassOf("docs/guide.md"), "documentation-markdown");
  assert.equal(administrationDocumentationClassOf("backlog/index.json"), "record-only", "the first class that matches names the path");
  assert.equal(administrationDocumentationClassOf("backlog/notes/plain.txt"), "backlog");
  assert.equal(administrationDocumentationClassOf("docs/adr/0001-x.md"), null);
  assert.equal(administrationDocumentationClassOf("audit-bundles/f/x.json"), "audit-bundle");
});

test("the record-only set is the base: every record-only path is in the set", () => {
  for (const path of ["evidence/a.json", "backlog/STATUS.md", "backlog/index.json", "specs/f/lifecycle.json", "specs/f/result.md", "docs/state.md", "project/pipeline-state.json"]) {
    assert.equal(isRecordOnlyPath(path), true, path);
    assert.equal(isAdministrationDocumentationPath(path), true, path);
  }
});

test("everything else is content: source, scripts, configuration, schemas, tests, ADRs, PRD, Spec and plan texts, the root README", () => {
  const content = [
    "src/app.js", "scripts/run.mjs", "plugins/pipeline-core/lib/x.mjs", "plugins/pipeline-core/lib/x.test.mjs", "package.json", ".gitleaksignore",
    "project/guard-config.json", "project/pipeline.json", "harness/verify-suites.json", "schemas/x.schema.json", ".claude/agents/reviewer.md", ".claude/settings.json",
    "docs/adr/0001-x.md", "docs/adr/draft-y.json", "docs/contracts/interface.md", "docs/contracts/sub/api.md", "docs/contracts/README.md", "docs/run.sh", "docs/data.json", "docs/image.png",
    "specs/f/spec.md", "specs/f/prd.md", "specs/f/plan.md", "specs/f/notes.md",
    "README.md", "CLAUDE.md", "templates/prompts/x.md", "governance/examples/README.md",
    "audit-bundles", "docs", "docs/", "backlog",
  ];
  for (const path of content) assert.equal(isAdministrationDocumentationPath(path), false, path);
});

test("C35 P1-2: module contracts under docs/contracts/** are vetoed as product content and never carried over as documentation", (t) => {
  assert.equal(administrationDocumentationClassOf("docs/contracts/interface.md"), null);
  assert.equal(isAdministrationDocumentationPath("docs/contracts/interface.md"), false);
  const r = repo(t);
  r.write("docs/contracts/interface.md", "limit: 16 MB\n");
  const reviewed = r.commit("reviewed");
  r.write("docs/contracts/interface.md", "limit: 64 MB\n");
  const changed = r.commit("contract update");
  assert.equal(administrationDocumentationOnlyCommit(r.root, changed), false, "--add-delta-request treats contract commits as correction candidates");
  const decision = decide(r, reviewed, changed);
  assert.equal(decision.carried, false);
  assert.deepEqual(decision.offendingPaths, ["docs/contracts/interface.md"]);
});

test("a Critic export path is never in the set: it has its own receipt classifier, and a forged one must not ride on the evidence class", () => {
  assert.equal(isAdministrationDocumentationPath(`specs/f/evidence/critic/${"a".repeat(32)}/report.md`), false);
  assert.equal(isAdministrationDocumentationPath("specs/f/evidence/critic/anything"), false);
  assert.equal(isAdministrationDocumentationPath("specs/f/evidence/critic-notes.md"), true);
});

test("a Critic disposition addendum and the Markdown evidence under evidence/ keep their own byte-bound classifier", () => {
  for (const path of ["evidence/dispatch-critic-addendum-t1.json", "backlog/evidence/dispatch-critic-addendum-t1.json", "evidence/critic-disposition-evidence-t1.md", "backlog/evidence/other.md"]) {
    assert.equal(isAdministrationDocumentationPath(path), false, path);
  }
  assert.equal(isAdministrationDocumentationPath("evidence/dispatch-record-t1.json"), true);
});

test("feature-bound classes follow the feature list when one is given", () => {
  assert.equal(isAdministrationDocumentationPath("specs/other/lifecycle.json", { featureIds: ["f"] }), false);
  assert.equal(isAdministrationDocumentationPath("specs/f/lifecycle.json", { featureIds: ["f"] }), true);
  assert.equal(isAdministrationDocumentationPath("audit-bundles/other/x.json", { featureIds: ["f"] }), false);
  assert.equal(isAdministrationDocumentationPath("specs/other/lifecycle.json"), true, "without a feature list the class is feature-agnostic");
  assert.equal(isAdministrationDocumentationPath("docs/guide.md", { featureIds: ["f"] }), true);
});

test("malformed paths are never in the set", () => {
  for (const path of ["docs/../src/a.js", "docs//x.md", "./docs/x.md", "/docs/x.md", "docs\\x.md", "docs/a\0.md", "", null, undefined, 7, "docs/./x.md"]) {
    assert.equal(isAdministrationDocumentationPath(path), false, String(path));
  }
});

test("an administration-only range is carried and names the passed-over commits", (t) => {
  const r = repo(t);
  r.write("src/app.js", "1\n"); r.write("docs/guide.md", "g\n");
  const reviewed = r.commit("reviewed");
  r.write("docs/guide.md", "g2\n");
  const d1 = r.commit("docs");
  r.write("evidence/dispatch-record-x.json", "{}\n"); r.write("backlog/index.json", "{}\n");
  const d2 = r.commit("administration");
  r.write("specs/f/lifecycle.json", "{}\n"); r.write("specs/f/result.md", "# r\n"); r.write("audit-bundles/f/b/manifest.json", "{}\n");
  const d3 = r.commit("close artefacts");
  const decision = decide(r, reviewed, d3);
  assert.equal(decision.carried, true);
  assert.equal(decision.code, "CEC-CARRIED");
  assert.equal(decision.reviewedCommit, reviewed);
  assert.equal(decision.candidateCommit, d3);
  assert.deepEqual(decision.passedOverCommits, [d1, d2, d3]);
  assert.deepEqual(decision.offendingPaths, []);
  assert.ok(decision.changedPaths.includes("backlog/index.json"));
  assert.equal(decision.candidateTree, r.git(["rev-parse", `${d3}^{tree}`]));
  assert.deepEqual(decide(r, reviewed, d3, { featureIds: ["f"] }).passedOverCommits, [d1, d2, d3]);
  assert.equal(decide(r, reviewed, d3, { featureIds: ["g"] }).carried, false, "the feature-bound paths belong to another feature");
  const readback = describeCriticCarry(decision);
  assert.match(readback, new RegExp(reviewed.slice(0, 8), "u"));
  for (const commit of [d1, d2, d3]) assert.match(readback, new RegExp(commit.slice(0, 8), "u"));
});

// C28-ONBOARDING-QUESTIONS (AC-108), friction 4. Why the correction was deferred: the calibration twins are content, so the one commit that moves
// repositoryMode from local-only to remote-tracked ended the Critic carry (CVL-CARRY-CONTENT-CHANGED) and the first push could not continue in the same
// feature. Only that exact byte change (repository-mode-promote.mjs's own rule) is carried; every other calibration change is still content.
const CALIBRATION = (mode, extra = "") => `{\r\n  "project": "p",\r\n  "stakes": "standard",\r\n  "repositoryMode": "${mode}"${extra}\r\n}\r\n`;
test("the exact repositoryMode promotion of both calibration twins is carried; any other calibration change ends the carry", (t) => {
  const r = repo(t);
  r.write("src/app.js", "1\n"); r.write("project/pipeline.json", CALIBRATION("local-only")); r.write(".claude/pipeline.json", CALIBRATION("local-only"));
  const reviewed = r.commit("reviewed");
  r.write("project/pipeline.json", CALIBRATION("remote-tracked")); r.write(".claude/pipeline.json", CALIBRATION("remote-tracked"));
  const promoted = r.commit("promote");
  const carried = decide(r, reviewed, promoted);
  assert.equal(carried.carried, true, JSON.stringify(carried));
  assert.deepEqual(carried.passedOverCommits, [promoted]);
  assert.equal(administrationDocumentationOnlyCommit(r.root, promoted), true, "the per-commit test of the registration course agrees");
  // Near misses, each from a fresh reviewed commit: all stay content.
  const miss = (mutate) => {
    const m = repo(t);
    m.write("src/app.js", "1\n"); m.write("project/pipeline.json", CALIBRATION("local-only")); m.write(".claude/pipeline.json", CALIBRATION("local-only"));
    const base = m.commit("reviewed");
    mutate(m);
    return { m, decision: decide(m, base, m.commit("change")) };
  };
  for (const [name, mutate] of [
    ["another field changes with it", (m) => m.write("project/pipeline.json", CALIBRATION("remote-tracked").replace('"standard"', '"critical"'))],
    ["a field is added", (m) => m.write("project/pipeline.json", CALIBRATION("remote-tracked", ',\r\n  "x": 1'))],
    ["a gate is weakened without the mode moving", (m) => m.write("project/pipeline.json", CALIBRATION("local-only").replace('"standard"', '"minimal"'))],
    ["host-managed is not the promotion target", (m) => m.write("project/pipeline.json", CALIBRATION("host-managed"))],
    ["the bytes are rewritten (line ending changes)", (m) => m.write("project/pipeline.json", CALIBRATION("remote-tracked").replaceAll("\r\n", "\n"))],
    ["a source file rides along", (m) => { m.write("project/pipeline.json", CALIBRATION("remote-tracked")); m.write("src/app.js", "2\n"); }],
    ["another calibration-like path", (m) => m.write("project/other.json", CALIBRATION("remote-tracked"))],
    ["the file becomes executable", (m) => { m.write("project/pipeline.json", CALIBRATION("remote-tracked")); chmodSync(join(m.root, "project/pipeline.json"), 0o755); }],
  ]) {
    const { decision } = miss(mutate);
    assert.equal(decision.carried, false, `${name}: ${JSON.stringify(decision)}`);
    assert.equal(decision.code, "CEC-CONTENT-CHANGED", name);
  }
  const back = repo(t);
  back.write("project/pipeline.json", CALIBRATION("remote-tracked"));
  const reviewedRemote = back.commit("reviewed remote-tracked");
  back.write("project/pipeline.json", CALIBRATION("local-only"));
  assert.equal(decide(back, reviewedRemote, back.commit("demote")).carried, false, "the other direction (remote-tracked to local-only) is content");
});

test("one source file anywhere in the range ends the carry, even when later commits are administration only", (t) => {
  const r = repo(t);
  r.write("src/app.js", "1\n");
  const reviewed = r.commit("reviewed");
  r.write("docs/guide.md", "g\n");
  r.commit("docs");
  r.write("src/app.js", "2\n"); r.write("docs/guide.md", "g2\n");
  r.commit("source next to docs");
  r.write("docs/guide.md", "g3\n");
  const tail = r.commit("docs again");
  const decision = decide(r, reviewed, tail);
  assert.equal(decision.carried, false);
  assert.equal(decision.code, "CEC-CONTENT-CHANGED");
  assert.deepEqual(decision.offendingPaths, ["src/app.js"]);
  assert.deepEqual(decision.passedOverCommits, []);
});

test("a content change that is reverted before the candidate leaves nothing to review", (t) => {
  const r = repo(t);
  r.write("src/app.js", "1\n");
  const reviewed = r.commit("reviewed");
  r.write("src/app.js", "2\n");
  r.commit("change");
  r.write("src/app.js", "1\n");
  const reverted = r.commit("revert");
  assert.equal(decide(r, reviewed, reverted).carried, true);
});

test("a non-ancestor is not carried", (t) => {
  const r = repo(t);
  r.write("src/app.js", "1\n");
  const base = r.commit("base");
  r.git(["checkout", "--quiet", "-b", "side"]);
  r.write("docs/side.md", "s\n");
  const side = r.commit("side");
  r.git(["checkout", "--quiet", "-"]);
  r.write("docs/main.md", "m\n");
  const main = r.commit("main");
  for (const [reviewed, candidate] of [[side, main], [main, side], [main, base]]) {
    const decision = decide(r, reviewed, candidate);
    assert.equal(decision.carried, false);
    assert.equal(decision.code, "CEC-NOT-ANCESTOR");
    assert.deepEqual(decision.passedOverCommits, []);
  }
});

test("an empty range (the same commit) and unreadable input are not carried", (t) => {
  const r = repo(t);
  r.write("docs/a.md", "a\n");
  const only = r.commit("only");
  assert.equal(decide(r, only, only).carried, false);
  assert.equal(decide(r, only, only).code, "CEC-EMPTY-RANGE");
  for (const bad of ["", "zzz", "a".repeat(40), null, undefined, 5]) {
    const decision = decide(r, bad, only);
    assert.equal(decision.carried, false, String(bad));
    assert.match(decision.code, /^CEC-(?:INPUT|UNREADABLE)$/u, String(bad));
  }
  assert.equal(decideCriticEvidenceCarry({ repoRoot: join(r.root, "missing"), reviewedCommit: only, candidateCommit: only }).carried, false);
});

test("a symbolic link or an executable file named like a document is content", (t) => {
  const r = repo(t);
  r.write("src/app.js", "1\n");
  const reviewed = r.commit("reviewed");
  symlinkSync("../src/app.js", join(r.root, "docs-link.md"));
  mkdirSync(join(r.root, "docs"), { recursive: true });
  symlinkSync("../src/app.js", join(r.root, "docs/linked.md"));
  assert.equal(decide(r, reviewed, r.commit("link")).carried, false);
  r.git(["rm", "--quiet", "-f", "docs-link.md", "docs/linked.md"]);
  const clean = r.commit("clean");
  r.write("docs/exec.md", "x\n"); chmodSync(join(r.root, "docs/exec.md"), 0o755);
  const exec = r.commit("exec");
  assert.equal(decide(r, clean, exec).carried, false);
  assert.deepEqual(decide(r, clean, exec).offendingPaths, ["docs/exec.md"]);
});

test("a removed source file and a removed document: only the document is administration", (t) => {
  const r = repo(t);
  r.write("src/app.js", "1\n"); r.write("docs/a.md", "a\n");
  const reviewed = r.commit("reviewed");
  r.git(["rm", "--quiet", "docs/a.md"]);
  assert.equal(decide(r, reviewed, r.commit("docs gone")).carried, true);
  const second = r.git(["rev-parse", "HEAD"]);
  r.git(["rm", "--quiet", "src/app.js"]);
  assert.equal(decide(r, second, r.commit("source gone")).carried, false);
});

test("the per-commit test used by the course: one parent, only administration paths, no manifest change", (t) => {
  const r = repo(t);
  r.write("src/app.js", "1\n");
  r.commit("reviewed");
  r.write("docs/a.md", "a\n");
  const docs = r.commit("docs");
  r.write("specs/f/lifecycle.json", "{}\n");
  const manifest = r.commit("manifest");
  r.write("src/app.js", "2\n"); r.write("docs/a.md", "b\n");
  const mixed = r.commit("mixed");
  assert.equal(administrationDocumentationOnlyCommit(r.root, docs), true);
  assert.equal(administrationDocumentationOnlyCommit(r.root, manifest), false, "a manifest change is classified by the registration tests, not here");
  assert.equal(administrationDocumentationOnlyCommit(r.root, mixed), false);
  assert.equal(administrationDocumentationOnlyCommit(r.root, r.git(["rev-list", "--max-parents=0", "HEAD"])), false, "the root commit has no single parent");
  assert.equal(administrationDocumentationOnlyCommit(join(r.root, "missing"), docs), false);
});

// Candidate 29 (AGY run 3 R1; the Codex run of 2026-11-13 stopped at VEP-CVL-CARRY-CONTENT-CHANGED after the close): push preparation after the close
// writes the push threat model and appends gitleaks entries for a public identifier the generated close evidence copies. Neither gives the Critic
// anything to review; both are carried, and only in their exact shape.
const DIGEST = "a".repeat(64);
const ignoreLine = (path, line = 300) => `content-v1:${DIGEST}:${path}:generic-api-key:${line}:6111`;
test("the push threat model and an evidence-only gitleaks append after the close are carried", (t) => {
  const r = repo(t);
  r.write("src/app.js", "1\n"); r.write(".gitleaksignore", `${ignoreLine("src/legacy.js", 3)}\n`);
  const reviewed = r.commit("reviewed");
  r.write("project/push-threat-model.md", "# Push threat model\n\nAnswered for this project.\n");
  const model = r.commit("threat model");
  r.write(".gitleaksignore", `${ignoreLine("src/legacy.js", 3)}\n${ignoreLine("specs/f/evidence/dispatch-projection.json")}\n${ignoreLine("audit-bundles/f/b/artifacts/03.json", 12)}\n`);
  const ignore = r.commit("gitleaks append");
  const decision = decide(r, reviewed, ignore, { featureIds: ["f"] });
  assert.equal(decision.carried, true, JSON.stringify(decision));
  assert.deepEqual(decision.passedOverCommits, [model, ignore]);
  assert.equal(administrationDocumentationOnlyCommit(r.root, model, { featureIds: ["f"] }), true);
  assert.equal(administrationDocumentationOnlyCommit(r.root, ignore, { featureIds: ["f"] }), true, "the per-commit test of the carry classification agrees");
  assert.equal(decide(r, reviewed, ignore, { featureIds: ["g"] }).carried, false, "an entry for another feature's evidence is content");
  // A first .gitleaksignore (absent at the reviewed commit) holding only evidence entries is an append too.
  const fresh = repo(t);
  fresh.write("src/app.js", "1\n");
  const freshReviewed = fresh.commit("reviewed");
  fresh.write(".gitleaksignore", `${ignoreLine("specs/f/evidence/x.json")}\n`);
  assert.equal(decide(fresh, freshReviewed, fresh.commit("first ignore"), { featureIds: ["f"] }).carried, true);
});

test("every other push-preparation shape stays content", (t) => {
  const base = `${ignoreLine("src/legacy.js", 3)}\n`;
  const miss = (mutate, { prior = base, model = null } = {}) => {
    const m = repo(t);
    m.write("src/app.js", "1\n"); m.write(".gitleaksignore", prior);
    if (model !== null) m.write("project/push-threat-model.md", model);
    const reviewed = m.commit("reviewed");
    mutate(m);
    return decide(m, reviewed, m.commit("change"), { featureIds: ["f"] });
  };
  for (const [name, mutate, options] of [
    ["an ignore entry for a source file", (m) => m.write(".gitleaksignore", `${base}${ignoreLine("src/app.js")}\n`)],
    ["an ignore entry for a document outside the evidence", (m) => m.write(".gitleaksignore", `${base}${ignoreLine("docs/guide.md")}\n`)],
    ["an ignore entry for a Critic export", (m) => m.write(".gitleaksignore", `${base}${ignoreLine("specs/f/evidence/critic/r.json")}\n`)],
    ["a legacy fingerprint line", (m) => m.write(".gitleaksignore", `${base}specs/f/evidence/x.json:generic-api-key:300\n`)],
    ["a comment line", (m) => m.write(".gitleaksignore", `${base}# evidence\n`)],
    ["an earlier entry is removed", (m) => m.write(".gitleaksignore", `${ignoreLine("specs/f/evidence/x.json")}\n`)],
    ["an earlier entry is rewritten in place", (m) => m.write(".gitleaksignore", `${ignoreLine("src/legacy.js", 4)}\n${ignoreLine("specs/f/evidence/x.json")}\n`)],
    ["no final newline", (m) => m.write(".gitleaksignore", `${base}${ignoreLine("specs/f/evidence/x.json")}`)],
    ["a source file rides along", (m) => { m.write(".gitleaksignore", `${base}${ignoreLine("specs/f/evidence/x.json")}\n`); m.write("src/app.js", "2\n"); }],
    ["the ignore file becomes executable", (m) => { m.write(".gitleaksignore", `${base}${ignoreLine("specs/f/evidence/x.json")}\n`); chmodSync(join(m.root, ".gitleaksignore"), 0o755); }],
    ["the threat model is deleted", (m) => m.git(["rm", "--quiet", "project/push-threat-model.md"]), { model: "# Model\n" }],
    ["the threat model has no heading", (m) => m.write("project/push-threat-model.md", "no heading here\n")],
    ["the threat model is empty", (m) => m.write("project/push-threat-model.md", "")],
    ["another file under project/", (m) => m.write("project/push-notes.md", "# Notes\n")],
  ]) {
    const decision = miss(mutate, options);
    assert.equal(decision.carried, false, `${name}: ${JSON.stringify(decision)}`);
    assert.equal(decision.code, "CEC-CONTENT-CHANGED", name);
  }
});

// C70-D (AC-264; PRD and Spec unchanged): the byte rule of the evidence-only append is one pure function, shared with the commit-time stage-0 check
// (lib/stage0-commit-footprint.mjs). It sees only bytes and a path predicate: no repository, no mode, no status.
test("C70-D the shared byte rule admits exactly an append of content-v1 lines whose paths the predicate admits", () => {
  const bytes = (text) => Buffer.from(text, "utf8");
  const evidence = (path) => isEvidenceIgnorePath(path);
  const base = `${ignoreLine("src/legacy.js", 3)}\n`;
  const added = `${ignoreLine("specs/f/evidence/x.json")}\n${ignoreLine("audit-bundles/f/b/artifacts/03.json", 12)}\n`;
  assert.equal(isGitleaksIgnoreAppend(bytes(base), bytes(`${base}${added}`), evidence), true, "an append to an existing file");
  assert.equal(isGitleaksIgnoreAppend(Buffer.alloc(0), bytes(added), evidence), true, "a first file is an append to nothing");
  assert.equal(isGitleaksIgnoreAppend(bytes(base.slice(0, -1)), bytes(`${base}${added}`), evidence), true, "a prior file without a final newline gains the separator");
  for (const [name, before, after] of [
    ["the same bytes", base, base],
    ["a shorter file", `${base}${added}`, base],
    ["an entry for a source file", base, `${base}${ignoreLine("src/app.js")}\n`],
    ["an entry for a Critic export", base, `${base}${ignoreLine("specs/f/evidence/critic/r.json")}\n`],
    ["an entry that climbs out of the evidence directory", base, `${base}${ignoreLine("specs/f/evidence/../../src/app.js")}\n`],
    ["a legacy fingerprint line", base, `${base}specs/f/evidence/x.json:generic-api-key:300\n`],
    ["a comment line", base, `${base}# evidence\n`],
    ["a blank line", base, `${base}\n${ignoreLine("specs/f/evidence/x.json")}\n`],
    ["an earlier entry rewritten", base, `${ignoreLine("src/legacy.js", 4)}\n${ignoreLine("specs/f/evidence/x.json")}\n`],
    ["an earlier entry removed", `${base}${ignoreLine("specs/f/evidence/y.json")}\n`, `${ignoreLine("specs/f/evidence/x.json")}\n${ignoreLine("specs/f/evidence/yy.json")}\n`],
    ["no final newline", base, `${base}${ignoreLine("specs/f/evidence/x.json")}`],
    ["a carriage return", base, `${base}${ignoreLine("specs/f/evidence/x.json")}\r\n`],
  ]) assert.equal(isGitleaksIgnoreAppend(bytes(before), bytes(after), evidence), false, name);
  assert.equal(isGitleaksIgnoreAppend(Buffer.from([0xff, 0x0a]), bytes(`${base}${added}`), evidence), false, "earlier bytes that are not UTF-8");
  assert.equal(isGitleaksIgnoreAppend(bytes(base), Buffer.concat([bytes(`${base}${added}`), Buffer.from([0xff, 0x0a])]), evidence), false, "added bytes that are not UTF-8");
  assert.equal(isGitleaksIgnoreAppend(base, bytes(`${base}${added}`), evidence), false, "a string is not bytes");
  assert.equal(isGitleaksIgnoreAppend(bytes(base), bytes(`${base}${added}`), () => false), false, "a predicate that admits nothing");
  assert.equal(isGitleaksIgnoreAppend(bytes(base), bytes(`${base}${added}`), undefined), false, "no predicate");
  assert.equal(isGitleaksIgnoreAppend(bytes(base), bytes(`${base}${added}`), () => { throw new Error("x"); }), false, "a throwing predicate fails closed");
});

test("C70-D the evidence path predicate: the evidence and audit-bundle shapes of any feature, minus the vetoed and malformed paths, bound to a feature list when one is given", () => {
  for (const path of ["specs/f/evidence/x.json", "specs/2026-11-28-a.b/evidence/sub/dir/y.log", "audit-bundles/f/b/artifacts/03.json"]) assert.equal(isEvidenceIgnorePath(path), true, path);
  for (const path of ["src/app.js", "docs/guide.md", "specs/f/spec.md", "specs/f/evidence/critic/r.json", "specs/f/evidence/../../src/app.js", "specs/f/evidence/", "audit-bundles/f", "/specs/f/evidence/x.json", "specs\\f\\evidence\\x.json", ".gitleaksignore"]) assert.equal(isEvidenceIgnorePath(path), false, path);
  assert.equal(isEvidenceIgnorePath("specs/f/evidence/x.json", ["f"]), true);
  assert.equal(isEvidenceIgnorePath("specs/g/evidence/x.json", ["f"]), false, "another feature's evidence is content");
});

test("C46: featureBoundDirectoryIds resolves bound dated spec directories for carry-forward while refusing unrelated features", (t) => {
  const r = repo(t);
  r.write("src/app.js", "export const v = 1;\n");
  r.write("specs/2026-10-26-feat-alpha/prd.md", "# PRD\n");
  r.write("specs/2026-10-26-feat-alpha/spec.md", "# Spec\n");
  r.write("specs/feat-alpha/lifecycle.json", JSON.stringify({
    schema: "pipeline.feature-package-lifecycle.v1",
    feature: { id: "feat-alpha", planPath: "specs/2026-10-26-feat-alpha/prd.md" },
    artifacts: [{ path: "specs/2026-10-26-feat-alpha/spec.md", authority: true, sha256: "a".repeat(64) }],
  }, null, 2));
  const reviewed = r.commit("reviewed");

  r.write("specs/2026-10-26-feat-alpha/result.md", "# Feature Result\n\nBootstrap.\n");
  const bootstrapCommit = r.commit("chore(pipeline): commit result bootstrap");
  const boundIds = featureBoundDirectoryIds(r.root, bootstrapCommit, "feat-alpha");
  assert.deepEqual(boundIds, ["feat-alpha", "2026-10-26-feat-alpha"]);
  assert.equal(administrationDocumentationOnlyCommit(r.root, bootstrapCommit, { featureIds: boundIds }), true, "bound dated result.md bootstrap commit is administration-only");
  assert.equal(decide(r, reviewed, bootstrapCommit, { featureIds: boundIds }).carried, true, "decideCriticEvidenceCarry admits bound dated result.md");
  assert.equal(administrationDocumentationOnlyCommit(r.root, bootstrapCommit, { featureIds: ["feat-alpha"] }), false, "control: without bound dated dir it was refused");

  // Unrelated feature directory stays rejected.
  r.write("specs/2026-10-26-other-feature/result.md", "# Other Result\n");
  const foreignCommit = r.commit("foreign result");
  assert.equal(administrationDocumentationOnlyCommit(r.root, foreignCommit, { featureIds: featureBoundDirectoryIds(r.root, foreignCommit, "feat-alpha") }), false, "unrelated dated spec dir is never admitted");
  assert.equal(decide(r, reviewed, foreignCommit, { featureIds: featureBoundDirectoryIds(r.root, foreignCommit, "feat-alpha") }).carried, false);
});

test("C46: discoverCoursesAtHead caches specs/ enumeration per (repoRoot, HEAD) and invalidates when HEAD advances", (t) => {
  const r = repo(t);
  r.write("src/app.js", "export const v = 1;\n");
  const reviewed = r.commit("reviewed");
  r.write("docs/notes.md", "ok\n");
  const head1 = r.commit("docs");

  let lsTreeCalls = 0;
  const gitRead = (args) => {
    if (args[0] === "ls-tree") lsTreeCalls += 1;
    return r.git(args);
  };
  const gitIsAncestor = (read, a, b) => {
    try { read(["merge-base", "--is-ancestor", a, b]); return true; } catch { return false; }
  };
  const addendum = { criticPacketId: "a".repeat(32), reviewCandidateCommit: reviewed, candidateCommit: head1 };
  const recordBytes = JSON.stringify({ schema: DISPATCH_RECORD_SCHEMA, outcomeClassification: { kind: "authored-commit" }, candidateCommit: head1, commits: [head1] });
  const bound = { critic: { reviewPass: true }, residual: null };

  assert.equal(postReviewCarryAddendumFinding({ root: r.root, addendum, recordBytes, bound, gitRead, gitIsAncestor, gitIsAtOrBeforeBase: gitIsAncestor }), null);
  assert.equal(lsTreeCalls, 1, "first call enumerates specs/ once");
  assert.equal(postReviewCarryAddendumFinding({ root: r.root, addendum, recordBytes, bound, gitRead, gitIsAncestor, gitIsAtOrBeforeBase: gitIsAncestor }), null);
  assert.equal(lsTreeCalls, 1, "second call at identical HEAD hits (repoRoot, head) cache");

  r.write("docs/more.md", "ok2\n");
  const head2 = r.commit("docs2");
  const addendum2 = { criticPacketId: "a".repeat(32), reviewCandidateCommit: reviewed, candidateCommit: head2 };
  const recordBytes2 = JSON.stringify({ schema: DISPATCH_RECORD_SCHEMA, outcomeClassification: { kind: "authored-commit" }, candidateCommit: head2, commits: [head2] });
  assert.equal(postReviewCarryAddendumFinding({ root: r.root, addendum: addendum2, recordBytes: recordBytes2, bound, gitRead, gitIsAncestor, gitIsAtOrBeforeBase: gitIsAncestor }), null);
  assert.equal(lsTreeCalls, 2, "new HEAD invalidates cache and enumerates once");
});

test("C48 (V4): a PO-approved verify-replacement commit carries Critic evidence, while unapproved or non-verify edits stay refused", async (t) => {
  const { createHash } = await import("node:crypto");
  const { VERIFY_REPLACEMENT_KIND } = await import("./critical-action-approval-request.mjs");
  const { writeCriticalApproval } = await import("./critical-action-authorization.mjs");
  const sha = (buf) => createHash("sha256").update(buf).digest("hex");
  const r = repo(t);
  const beforeCal = JSON.stringify({ schema: "pipeline.project.v1", verify: "node --test tests/", stakes: "standard" }, null, 2) + "\n";
  r.write("project/pipeline.json", beforeCal);
  r.write(".claude/pipeline.json", beforeCal);
  r.write("src/app.js", "export const v = 1;\n");
  const reviewed = r.commit("reviewed");

  const afterCal = JSON.stringify({ schema: "pipeline.project.v1", verify: 'node --test "tests/**/*.test.mjs"', stakes: "standard" }, null, 2) + "\n";
  r.write("project/pipeline.json", afterCal);
  r.write(".claude/pipeline.json", afterCal);
  const replaced = r.commit("chore: replace project verification command");

  // Without stored PO approval + ready record, calibration change is still refused.
  assert.equal(administrationDocumentationOnlyCommit(r.root, replaced), false, "unapproved calibration change refused");
  assert.equal(decide(r, reviewed, replaced).carried, false);

  // Record matching private calibration-verify-commit ready record + stored PO approval of kind replace-verify-command.
  const commonDir = r.git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const afterSha = sha(Buffer.from(afterCal, "utf8"));
  const subjectSha = "2".repeat(64);
  const proofSha = "3".repeat(64);
  const readyDir = join(commonDir, "agent-pipeline", "calibration-verify-commit");
  mkdirSync(readyDir, { recursive: true });
  writeFileSync(join(readyDir, `${"a".repeat(64)}.ready.json`), JSON.stringify({
    schema: "pipeline.calibration-verify-commit-transition.v1",
    phase: "ready",
    facts: {
      head: reviewed,
      entries: [
        { path: "project/pipeline.json", afterSha256: afterSha },
        { path: ".claude/pipeline.json", afterSha256: afterSha },
      ],
      replacement: { subjectSha256: subjectSha, mode: "signature", proofSha256: proofSha },
    },
  }));
  const stored = writeCriticalApproval({
    gitCommonDir: commonDir,
    kind: VERIFY_REPLACEMENT_KIND,
    approval: {
      forCommit: reviewed,
      approvedAt: "2026-11-23T10:00:00.000Z",
      subjectSha256: subjectSha,
      criticalProof: { proofSha256: proofSha },
    },
  });
  assert.equal(stored.ok, true, JSON.stringify(stored));

  assert.equal(administrationDocumentationOnlyCommit(r.root, replaced), true, "PO-approved verify-replacement commit carries");
  assert.equal(decide(r, reviewed, replaced).carried, true, "decideCriticEvidenceCarry carries over PO-approved verify-replacement");

  // Tampering stakes in a follow-up commit must NOT carry even if verify-replacement exists.
  const tamperedCal = JSON.stringify({ schema: "pipeline.project.v1", verify: 'node --test "tests/**/*.test.mjs"', stakes: "low" }, null, 2) + "\n";
  r.write("project/pipeline.json", tamperedCal);
  r.write(".claude/pipeline.json", tamperedCal);
  const tampered = r.commit("tamper stakes");
  assert.equal(decide(r, reviewed, tampered).carried, false, "non-verify field edit stays refused");
});

test("C71c: the .gitignore commit that adds the close's own /evidence/ line carries, also replacing a sub-pattern and a comment; any other ignore change stays content", (t) => {
  assert.match(readFileSync(new URL("./project-onboarding-v3-c34-1.mjs", import.meta.url), "utf8"), new RegExp(`EVIDENCE_IGNORE_LINE = REQUIRED_PROJECT_IGNORE_PATTERNS.find\\(\\(line\\) => line === "${PROJECT_EVIDENCE_IGNORE_LINE}"\\)`, "u"), "the carry admits exactly the line the close asks for");
  assert.equal(PROJECT_GITIGNORE_PATH, ".gitignore");
  const bytes = (text) => Buffer.from(text, "utf8");
  // The field case: the comment reworded, /evidence/dispatch-route-*.json replaced by /evidence/ (CRLF too).
  const fieldBefore = "node_modules/\n# Agent-Pipeline scratch and dispatch-route files\n/scratch/\n/evidence/dispatch-route-*.json\n";
  const fieldAfter = "node_modules/\n# Agent-Pipeline scratch and generated evidence files\n/scratch/\n/evidence/\n";
  assert.equal(isProjectEvidenceIgnoreChange(bytes(fieldBefore), bytes(fieldAfter)), true, "the field commit");
  assert.equal(isProjectEvidenceIgnoreChange(bytes(fieldBefore.replaceAll("\n", "\r\n")), bytes(fieldAfter.replaceAll("\n", "\r\n"))), true, "CRLF");
  assert.equal(isProjectEvidenceIgnoreChange(Buffer.alloc(0), bytes("/evidence/\n")), true, "a first .gitignore with only the line");
  for (const [name, before, after] of [
    ["the line is missing after", fieldBefore, fieldBefore.replace("/scratch/\n", "/scratch/\n# x\n")],
    ["a source path is added", fieldBefore, `${fieldAfter}src/\n`],
    ["a negation is added", fieldBefore, `${fieldAfter}!*.env\n`],
    ["an unanchored evidence/ also hides specs/<id>/evidence/", fieldBefore, `${fieldAfter}evidence/\n`],
    ["another rule is removed", fieldBefore, fieldAfter.replace("node_modules/\n", "")],
    ["rules are reordered", fieldBefore, "/scratch/\nnode_modules/\n/evidence/\n"],
  ]) assert.equal(isProjectEvidenceIgnoreChange(bytes(before), bytes(after)), false, name);
  assert.equal(isProjectEvidenceIgnoreChange(bytes(fieldBefore), Buffer.concat([bytes(fieldAfter), Buffer.from([0xff, 0x0a])])), false, "bytes that are not UTF-8");
  assert.equal(isProjectEvidenceIgnoreChange(fieldBefore, bytes(fieldAfter)), false, "a string is not bytes");

  const r = repo(t);
  r.write("src/game.cpp", "int main() { return 0; }\n");
  r.write(".gitignore", fieldBefore);
  const reviewed = r.commit("reviewed feature source");
  r.write(".gitignore", fieldAfter);
  const ignoreCommit = r.commit("chore: ignore the generated evidence directory");
  assert.equal(administrationDocumentationOnlyCommit(r.root, ignoreCommit), true, "the ignore commit is administration only");
  const decision = decide(r, reviewed, ignoreCommit);
  assert.equal(decision.carried, true, JSON.stringify(decision.offendingPaths));
  r.write(".gitignore", `${fieldAfter}src/generated/\n`);
  const widened = r.commit("ignore more");
  assert.equal(administrationDocumentationOnlyCommit(r.root, widened), false);
  assert.deepEqual(decide(r, ignoreCommit, widened).offendingPaths, [".gitignore"], "any other ignore change is content");
});

// C67C-S3 (AC-108; PRD and Spec unchanged): the close-attempt commit of a consumer project (verify-evidence-producer.mjs needs a clean worktree) holds the
// committed dispatch records, the pipeline state and the adapter `--prepare` wrote. The first two are record-only paths and carry; the adapter is content
// unless its bytes are exactly the producer's own output (CONSUMER_VERIFY_ADAPTER).
test("C67C-S3: a close-attempt commit of dispatch records and pipeline state carries; the prepared adapter carries only with the producer's exact bytes", (t) => {
  // The carry binds the adapter by digest; it must stay the digest of the producer's real output, so a changed generator turns this red.
  assert.equal(PREPARED_CONSUMER_VERIFY_ADAPTER_DIGEST, createHash("sha256").update(CONSUMER_VERIFY_ADAPTER, "utf8").digest("hex"));
  assert.equal(PREPARED_CONSUMER_VERIFY_ADAPTER_LOCATION, CONSUMER_VERIFY_ADAPTER_PATH, "the carry admits the path the producer writes");
  const r = repo(t);
  r.write("src/game.cpp", "int main() { return 0; }\n");
  r.write("project/pipeline-state.json", '{"phase":"implement"}\n');
  const reviewed = r.commit("reviewed feature source");
  for (const id of ["feat-1", "feat-2", "feat-3"]) r.write(`evidence/dispatch-record-${id}.json`, `{"taskId":"${id}"}\n`);
  r.write("project/pipeline-state.json", '{"phase":"close"}\n');
  r.write(".claude/pipeline-state.json", '{"phase":"close"}\n');
  const recordsOnly = r.commit("close attempt: dispatch records and pipeline state");
  const recordsDecision = decide(r, reviewed, recordsOnly);
  assert.equal(recordsDecision.carried, true, JSON.stringify(recordsDecision.offendingPaths));
  assert.deepEqual(recordsDecision.offendingPaths, []);

  r.write("project/consumer-verify.mjs", CONSUMER_VERIFY_ADAPTER);
  const withAdapter = r.commit("close attempt: verify-evidence-producer --prepare adapter");
  const adapterDecision = decide(r, reviewed, withAdapter);
  assert.equal(adapterDecision.carried, true, JSON.stringify(adapterDecision.offendingPaths));
  assert.equal(administrationDocumentationOnlyCommit(r.root, withAdapter), true, "the prepared adapter commit is administration only");
  assert.ok(adapterDecision.changedPaths.includes("project/consumer-verify.mjs"));

  // Near misses stay content: a changed byte, the exact bytes at another path, and an executable mode.
  r.write("project/consumer-verify.mjs", CONSUMER_VERIFY_ADAPTER.replace("v1", "v2"));
  const edited = r.commit("hand-edited adapter");
  assert.equal(decide(r, withAdapter, edited).carried, false, "a modified adapter is content");
  assert.deepEqual(decide(r, withAdapter, edited).offendingPaths, ["project/consumer-verify.mjs"]);
  r.write("tools/consumer-verify.mjs", CONSUMER_VERIFY_ADAPTER);
  const elsewhere = r.commit("the adapter bytes at another path");
  assert.deepEqual(decide(r, edited, elsewhere).offendingPaths, ["tools/consumer-verify.mjs"]);

  const modeRepo = repo(t);
  modeRepo.write("src/a.js", "a\n");
  const modeReviewed = modeRepo.commit("reviewed");
  modeRepo.write("project/consumer-verify.mjs", CONSUMER_VERIFY_ADAPTER);
  chmodSync(join(modeRepo.root, "project/consumer-verify.mjs"), 0o755);
  const executable = modeRepo.commit("executable adapter");
  assert.equal(decide(modeRepo, modeReviewed, executable).carried, false, "an executable adapter is content");
});

// C71 H2 (W4; AC-264, PRD and Spec unchanged; ADR-0093 addendum 2026-11-29): the triage receipts are written between the review and the acceptance, so receipt rows added for findings of the
// scan evidence are carry-neutral; any other change of that file, and a row that names no finding that needs a receipt, is content.
const RECEIPTS = "project/security-triage-receipts.json";
const MEDIUM = { tool: "semgrep", severity: "medium", rule: "pipeline-default-sql-string-build", path: "src/db.js", line: 7, msg: "m" };
const HIGH_TRIVY = { tool: "trivy", severity: "high", rule: "CVE-2026-0001", path: "package-lock.json", line: null, msg: "m" };
const SECRET = { tool: "gitleaks", severity: "high", rule: "generic-api-key", path: "src/key.js", line: 2, msg: "m" };
const LOW = { tool: "semgrep", severity: "low", rule: "pipeline-default-low", path: "src/low.js", line: 1, msg: "m" };
const rowOf = (finding, extra = {}) => ({ findingId: securityFindingId(finding), decision: "accepted-with-reason", reason: "bound parameters", recordedAt: "2026-11-29T00:00:00.000Z", ...extra });
const receiptsText = (rows, extra = {}) => `${JSON.stringify({ schema: "pipeline.security-triage-receipts.v1", receipts: rows, ...extra }, null, 2)}\n`;
const scanEvidence = (findings) => `${JSON.stringify({ schema: "pipeline.security-evidence.v1", findings, scanners: [] })}\n`;
const FINDINGS = [MEDIUM, HIGH_TRIVY, SECRET, LOW];

test("C71 H2 CEC-H2-1 receipt rows added between the review and the acceptance are carried, over several triage commits, with the evidence tracked at the reviewed commit", (t) => {
  const r = repo(t);
  r.write("src/db.js", "1\n"); r.write("evidence/security-latest.json", scanEvidence(FINDINGS));
  const reviewed = r.commit("reviewed code and scan evidence");
  r.write(RECEIPTS, receiptsText([rowOf(MEDIUM)]));
  const first = r.commit("triage: first receipt");
  r.write(RECEIPTS, receiptsText([rowOf(MEDIUM), rowOf(HIGH_TRIVY, { decision: "fixed" })]));
  const second = r.commit("triage: second receipt");
  const decision = decide(r, reviewed, second);
  assert.equal(decision.carried, true, JSON.stringify(decision));
  assert.deepEqual(decision.passedOverCommits, [first, second]); assert.deepEqual(decision.changedPaths, [RECEIPTS]);
  assert.equal(administrationDocumentationOnlyCommit(r.root, first), true, "the per-commit test agrees");
  assert.equal(decide(r, first, second).carried, true, "a later review of the first triage carries the second one the same way");
});

test("C71 H2 CEC-H2-2 the evidence is usually an untracked output: the work-tree evidence names the findings when the reviewed commit holds none", (t) => {
  const r = repo(t);
  r.write("src/db.js", "1\n"); r.write(".git/info/exclude", "/evidence/\n");
  const reviewed = r.commit("reviewed code");
  r.write("evidence/security-latest.json", scanEvidence(FINDINGS));
  r.write(RECEIPTS, receiptsText([rowOf(MEDIUM)]));
  const decision = decide(r, reviewed, r.commit("triage"));
  assert.equal(decision.carried, true, JSON.stringify(decision));
  // C72 W2-SEC (C61, PO decision 2026-11-29): the carry no longer compares a row with the evidence on disk (untracked, overwritten by every re-scan); with no
  // evidence anywhere a well-formed appended row is carried as well. The check is structural (see CEC-C61-1/2).
  const bare = repo(t);
  bare.write("src/db.js", "1\n"); const bareReviewed = bare.commit("reviewed code");
  bare.write(RECEIPTS, receiptsText([rowOf(MEDIUM)]));
  const bareDecision = decide(bare, bareReviewed, bare.commit("triage"));
  assert.deepEqual([bareDecision.carried, bareDecision.code], [true, "CEC-CARRIED"]);
});

test("C71 H2 CEC-H2-3 every other shape of the receipt file stays content (CEC-CONTENT-CHANGED, offending path the receipt file): unknown finding, gitleaks, low severity, removed or rewritten row, bad row, bad shape, mode, deletion", (t) => {
  const base = [rowOf(MEDIUM)];
  const miss = (name, mutate, { prior = base } = {}) => {
    const m = repo(t);
    m.write("src/db.js", "1\n"); m.write("evidence/security-latest.json", scanEvidence(FINDINGS)); if (prior !== null) m.write(RECEIPTS, receiptsText(prior));
    const reviewed = m.commit("reviewed");
    mutate(m);
    const decision = decide(m, reviewed, m.commit("change"));
    assert.deepEqual([name, decision.carried, decision.code, decision.offendingPaths], [name, false, "CEC-CONTENT-CHANGED", [RECEIPTS]]);
  };
  const add = (...rows) => (m) => m.write(RECEIPTS, receiptsText([...base, ...rows]));
  // C72 W2-SEC (C61): "a row for a finding of no evidence", "a gitleaks finding" and "a low finding" are no longer content: the carry validates the row
  // structurally and never compares it with the (untracked, overwritable) scan evidence; see CEC-C61-2.
  miss("a malformed finding id", add({ ...rowOf(HIGH_TRIVY), findingId: "not-an-id" }));
  miss("an unknown decision", add(rowOf(HIGH_TRIVY, { decision: "waived" })));
  miss("an empty reason", add(rowOf(HIGH_TRIVY, { reason: "  " })));
  miss("an oversized reason", add(rowOf(HIGH_TRIVY, { reason: "x".repeat(2001) })));
  miss("an earlier row is removed", (m) => m.write(RECEIPTS, receiptsText([rowOf(HIGH_TRIVY)])));
  miss("an earlier row is rewritten", (m) => m.write(RECEIPTS, receiptsText([rowOf(MEDIUM, { reason: "changed afterwards" }), rowOf(HIGH_TRIVY)])));
  miss("no row is added (the same rows, other formatting)", (m) => m.write(RECEIPTS, `${JSON.stringify({ schema: "pipeline.security-triage-receipts.v1", receipts: base })}\n`));
  miss("another top-level key", (m) => m.write(RECEIPTS, receiptsText([...base, rowOf(HIGH_TRIVY)], { note: "x" })));
  miss("another schema", (m) => m.write(RECEIPTS, receiptsText([...base, rowOf(HIGH_TRIVY)]).replace("receipts.v1", "receipts.v2")));
  miss("not JSON", (m) => m.write(RECEIPTS, "receipts\n"));
  miss("the file becomes executable", (m) => { m.write(RECEIPTS, receiptsText([...base, rowOf(HIGH_TRIVY)])); chmodSync(join(m.root, RECEIPTS), 0o755); });
  miss("the file is deleted", (m) => m.git(["rm", "--quiet", RECEIPTS]));
  miss("an existing file is replaced by a non-appending one", (m) => m.write(RECEIPTS, receiptsText([rowOf(HIGH_TRIVY), ...base])));
  const ride = repo(t);
  ride.write("src/db.js", "1\n"); ride.write("evidence/security-latest.json", scanEvidence(FINDINGS));
  const reviewed = ride.commit("reviewed");
  ride.write(RECEIPTS, receiptsText([rowOf(MEDIUM)])); ride.write("src/db.js", "2\n");
  const rider = decide(ride, reviewed, ride.commit("triage with a source change"));
  assert.deepEqual([rider.carried, rider.offendingPaths], [false, ["src/db.js"]], "a source change riding along is the only offending path");
});

test("C71 H2 CEC-H2-4 the constants the carry shares with the receipt module are pinned to it, and every required scanner and severity is admitted", async (t) => {
  // The carry inlines the receipt module's rules (kernel closure); the constants it inlines are pinned to the module here.
  const module = await import("./security-triage-receipt.mjs");
  assert.equal(module.SECURITY_TRIAGE_RECEIPTS_PATH, RECEIPTS); assert.equal(module.SECURITY_TRIAGE_RECEIPT_SCHEMA, "pipeline.security-triage-receipts.v1");
  assert.deepEqual([...module.TRIAGE_REQUIRED_TOOLS], ["semgrep", "trivy", "osv-scanner"]); assert.deepEqual([...module.TRIAGE_REQUIRED_SEVERITIES], ["medium", "high", "critical"]);
  assert.deepEqual([...module.TRIAGE_DECISIONS], ["accepted-with-reason", "fixed"]);
  const r = repo(t);
  const all = [];
  for (const tool of ["semgrep", "trivy", "osv-scanner"]) for (const severity of ["medium", "high", "critical"]) all.push({ tool, severity, rule: `r-${tool}-${severity}`, path: "src/a.js", line: 1, msg: "m" });
  r.write("src/a.js", "1\n"); r.write("evidence/security-latest.json", scanEvidence([...all, { ...MEDIUM, tool: "license-check" }]));
  const reviewed = r.commit("reviewed");
  r.write(RECEIPTS, receiptsText(all.map((finding) => rowOf(finding))));
  assert.equal(decide(r, reviewed, r.commit("all")).carried, true);
  // C72 W2-SEC (C61): the license check's row is no longer refused by the carry (it cannot tell the finding's tool from the evidence any more); the receipt
  // writer and the close's own open-item check (`untriagedFindings`) keep deciding what needs a receipt, see CEC-C61-2.
});

// C72 W2-SEC (C61, PO decision 2026-11-29; AC-264, PRD and Spec unchanged): the carry validates an appended triage receipt STRUCTURALLY. It never compares the
// row with `evidence/security-latest.json`, an untracked output that every re-scan overwrites (a re-scan that changed a finding id made a committed receipt "unreviewed").
test("C72 W2-SEC CEC-C61-1 a receipt committed before a re-scan changed the finding id is carried: the on-disk evidence is not consulted", (t) => {
  const r = repo(t);
  r.write("src/db.js", "1\n"); r.write(".git/info/exclude", "/evidence/\n");
  const reviewed = r.commit("reviewed code");
  r.write("evidence/security-latest.json", scanEvidence([{ ...MEDIUM, path: "src/db-moved.js" }])); // the re-scan: the finding now has another path, hence another id
  r.write(RECEIPTS, receiptsText([rowOf(MEDIUM)]));
  const decision = decide(r, reviewed, r.commit("triage"));
  assert.deepEqual([decision.carried, decision.code, decision.changedPaths], [true, "CEC-CARRIED", [RECEIPTS]], JSON.stringify(decision));
  const bare = repo(t); // no evidence file at all
  bare.write("src/db.js", "1\n"); const bareReviewed = bare.commit("reviewed code");
  bare.write(RECEIPTS, receiptsText([rowOf(MEDIUM), rowOf(HIGH_TRIVY, { decision: "fixed" })]));
  assert.equal(decide(bare, bareReviewed, bare.commit("triage")).carried, true);
});

test("C72 W2-SEC CEC-C61-2 the structural check still refuses every malformed or rewriting change: closed schema, unchanged prefix, only well-formed rows appended", (t) => {
  const base = [rowOf(MEDIUM)];
  const attempt = (name, mutate, expected) => {
    const m = repo(t);
    m.write("src/db.js", "1\n"); m.write(RECEIPTS, receiptsText(base));
    const reviewed = m.commit("reviewed");
    mutate(m);
    const decision = decide(m, reviewed, m.commit("change"));
    assert.deepEqual([name, decision.carried], [name, expected], JSON.stringify(decision));
  };
  attempt("a well-formed row of any scanner and severity", (m) => m.write(RECEIPTS, receiptsText([...base, rowOf(LOW), rowOf(SECRET)])), true);
  attempt("a row with an extra field of the closed row shape is still a row", (m) => m.write(RECEIPTS, receiptsText([...base, rowOf(HIGH_TRIVY, { note: "x" })])), true);
  attempt("an id that is not sf-<16 hex>", (m) => m.write(RECEIPTS, receiptsText([...base, rowOf(HIGH_TRIVY, { findingId: "sf-XYZ" })])), false);
  attempt("a duplicate of an earlier row is an append, not a rewrite", (m) => m.write(RECEIPTS, receiptsText([...base, rowOf(MEDIUM)])), true);
  attempt("an earlier row is rewritten", (m) => m.write(RECEIPTS, receiptsText([rowOf(MEDIUM, { reason: "other" }), rowOf(HIGH_TRIVY)])), false);
  attempt("a row that is not an object", (m) => m.write(RECEIPTS, receiptsText([...base, "sf-0000000000000000"])), false);
});

test("AGY17-7: isTriageReceiptAppend validates pure byte appends and rejects tampering", () => {
  assert.equal(typeof carryModule.isTriageReceiptAppend, "function");
  const rows15 = Array.from({ length: 15 }, (_, i) => rowOf({ tool: "semgrep", rule: `r-${i}`, path: "src/app.js", line: i + 1 }, { reason: `triaged finding ${i}` }));
  const firstBytes = Buffer.from(receiptsText(rows15.slice(0, 13)), "utf8");
  const appendedBytes = Buffer.from(receiptsText(rows15), "utf8");
  assert.equal(carryModule.isTriageReceiptAppend(Buffer.alloc(0), firstBytes), true);
  assert.equal(carryModule.isTriageReceiptAppend(firstBytes, appendedBytes), true);
  assert.equal(carryModule.isTriageReceiptAppend(firstBytes, Buffer.from(receiptsText(rows15.slice(0, 12)), "utf8")), false);
  assert.equal(carryModule.isTriageReceiptAppend(firstBytes, Buffer.from(receiptsText([{ ...rows15[0], reason: "tampered" }, ...rows15.slice(1)]), "utf8")), false);
  assert.equal(carryModule.isTriageReceiptAppend(firstBytes, Buffer.from("{bad json\n", "utf8")), false);
  assert.equal(carryModule.isTriageReceiptAppend("not-buffer", appendedBytes), false);
});

test("AGY17-7: stage0CommitFindings admits valid >60-line project/security-triage-receipts.json add/append and refuses malformed, rewritten, executable, or deleted changes", async (t) => {
  assert.equal(typeof stage0FootprintModule.stagedSecurityTriageReceiptsAdmitted, "function");
  assert.equal(stage0FootprintModule.isStage0CommitExemptPath(RECEIPTS, { allowPlainScratch: true }), false);
  const r = repo(t);
  r.write("src/init.js", "1\n");
  r.commit("init");
  const manyRows = Array.from({ length: 15 }, (_, i) => rowOf({ tool: "semgrep", rule: `r-${i}`, path: "src/init.js", line: i + 1 }, { reason: `accepted ${i}` }));
  const addText = receiptsText(manyRows.slice(0, 13));
  assert.ok(addText.split("\n").length > 60, "fixture must exceed 60 lines");
  r.write(RECEIPTS, addText);
  r.git(["add", "--", RECEIPTS]);
  assert.equal(stage0FootprintModule.stagedSecurityTriageReceiptsAdmitted(r.root), true);
  const numstatOf = (path, lines) => `${lines}\t0\t${path}\0`;
  const addVerdict = await stage0FootprintModule.stage0CommitFindings({ numstat: numstatOf(RECEIPTS, addText.split("\n").length), projectDir: r.root });
  assert.deepEqual(addVerdict.findings, []);
  r.commit("add triage receipts");

  const modText = receiptsText(manyRows);
  r.write(RECEIPTS, modText);
  r.git(["add", "--", RECEIPTS]);
  assert.equal(stage0FootprintModule.stagedSecurityTriageReceiptsAdmitted(r.root), true);
  const modVerdict = await stage0FootprintModule.stage0CommitFindings({ numstat: numstatOf(RECEIPTS, 14), projectDir: r.root });
  assert.deepEqual(modVerdict.findings, []);

  // Rewriting an existing row is refused and trips GIT-03-STAGE0-EXCEEDS-BOUND when >60 lines.
  const tamperedText = receiptsText([{ ...manyRows[0], reason: "rewritten" }, ...manyRows.slice(1)]);
  r.write(RECEIPTS, tamperedText);
  r.git(["add", "--", RECEIPTS]);
  assert.equal(stage0FootprintModule.stagedSecurityTriageReceiptsAdmitted(r.root), false);
  const tamperedVerdict = await stage0FootprintModule.stage0CommitFindings({ numstat: numstatOf(RECEIPTS, 80), projectDir: r.root, devPlanGateVerdictFn: () => ({ verdict: "allow" }) });
  assert.equal(tamperedVerdict.findings[0]?.code, stage0FootprintModule.STAGE0_EXCEEDS_BOUND_FINDING_CODE);

  // Executable mode is refused.
  r.write(RECEIPTS, modText);
  chmodSync(join(r.root, RECEIPTS), 0o755);
  r.git(["add", "--", RECEIPTS]);
  assert.equal(stage0FootprintModule.stagedSecurityTriageReceiptsAdmitted(r.root), false);

  // Deletion is refused.
  r.git(["rm", "-f", "--quiet", RECEIPTS]);
  assert.equal(stage0FootprintModule.stagedSecurityTriageReceiptsAdmitted(r.root), false);
  const delVerdict = await stage0FootprintModule.stage0CommitFindings({ numstat: `0\t80\t${RECEIPTS}\0`, projectDir: r.root, devPlanGateVerdictFn: () => ({ verdict: "allow" }) });
  assert.equal(delVerdict.findings[0]?.code, stage0FootprintModule.STAGE0_EXCEEDS_BOUND_FINDING_CODE);
  assert.equal(stage0FootprintModule.stagedSecurityTriageReceiptsAdmitted(""), false);
});

test("C87-W4: criticAddendumOnlyCommit admits nested evidence .md/.json and sanctioned close/lineage specs files while rejecting unreferenced, executable, or source paths", (t) => {
  const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
  const r = repo(t);
  const featureId = "feat-add";
  r.write("src/app.js", "export const v = 1;\n");
  r.write(`specs/${featureId}/lifecycle.json`, JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: featureId }, artifacts: [] }) + "\n");
  const authored = r.commit("authored source");
  const writeRecord = (taskId) => {
    const recText = JSON.stringify({ schema: DISPATCH_RECORD_SCHEMA, taskId, candidateCommit: authored, criticRequired: true, outcomeClassification: { kind: "authored-commit" }, commits: [authored] }) + "\n";
    r.write(`evidence/dispatch-record-${taskId}.json`, recText);
    return recText;
  };
  const recMd = writeRecord("t-md");
  const recJson = writeRecord("t-json");
  const reviewed = r.commit("dispatch records");
  const makeAddendum = (taskId, recText, evPath, evText) => JSON.stringify({
    schema: "pipeline.critic-disposition-addendum.v1",
    recordPath: `evidence/dispatch-record-${taskId}.json`,
    recordSha256: sha(recText),
    taskId,
    candidateCommit: authored,
    reviewCandidateCommit: reviewed,
    criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId, candidateCommit: authored, path: evPath, sha256: sha(evText) },
    criticPacketId: "a".repeat(32),
    criticReceiptSha256: "b".repeat(64),
  }) + "\n";

  // 1. Nested markdown + nested JSON referenced under evidence/ + sanctioned specs/<feature>/lifecycle.json and specs/<feature>/evidence/*.json
  const mdPath = "evidence/nested/round-1/disposition.md";
  const mdText = "# Disposition\n\nPass.\n";
  const jsonPath = "evidence/nested/round-1/disposition.json";
  const jsonText = '{"verdict":"pass"}\n';
  r.write(mdPath, mdText);
  r.write(jsonPath, jsonText);
  r.write("evidence/dispatch-critic-addendum-t-md.json", makeAddendum("t-md", recMd, mdPath, mdText));
  r.write("evidence/dispatch-critic-addendum-t-json.json", makeAddendum("t-json", recJson, jsonPath, jsonText));
  r.write(`specs/${featureId}/lifecycle.json`, JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: featureId }, state: "closed", artifacts: [] }) + "\n");
  r.write(`specs/${featureId}/evidence/verify-crit.json`, '{"ok":true}\n');
  r.write(`specs/${featureId}/evidence/critic-lineage-${"c".repeat(64)}.json`, '{"schema":"pipeline.critic-review-lineage.v2"}\n');
  const good = r.commit("addenda with nested evidence and close/lineage evidence");
  assert.equal(criticAddendumOnlyCommit(r.root, good), true);
  assert.equal(classifyEvidenceOnlyCommit({ repoRoot: r.root, featureId, commit: good, profile: EVIDENCE_ONLY_PROFILES.carry }), "registered");
  assert.equal(classifyEvidenceOnlyFollowers({ repoRoot: r.root, featureId, candidateCommit: reviewed, headCommit: good }).ok, true);

  // 2. Negative controls: source change, unreferenced evidence, executable, symlink, forged critic export, or non-evidence specs file all stay rejected.
  const bad = (name, mutate) => {
    const b = repo(t);
    b.write("src/app.js", "export const v = 1;\n");
    b.write(`specs/${featureId}/lifecycle.json`, JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: featureId }, artifacts: [] }) + "\n");
    const bAuthored = b.commit("authored");
    const bRec = JSON.stringify({ schema: DISPATCH_RECORD_SCHEMA, taskId: "t-bad", candidateCommit: bAuthored, criticRequired: true, outcomeClassification: { kind: "authored-commit" }, commits: [bAuthored] }) + "\n";
    b.write("evidence/dispatch-record-t-bad.json", bRec);
    const bReviewed = b.commit("reviewed");
    const bEvPath = "evidence/nested/disposition.json";
    const bEvText = '{"verdict":"pass"}\n';
    b.write(bEvPath, bEvText);
    b.write("evidence/dispatch-critic-addendum-t-bad.json", JSON.stringify({
      schema: "pipeline.critic-disposition-addendum.v1",
      recordPath: "evidence/dispatch-record-t-bad.json",
      recordSha256: sha(bRec),
      taskId: "t-bad",
      candidateCommit: bAuthored,
      reviewCandidateCommit: bReviewed,
      criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId: "t-bad", candidateCommit: bAuthored, path: bEvPath, sha256: sha(bEvText) },
      criticPacketId: "a".repeat(32),
      criticReceiptSha256: "b".repeat(64),
    }) + "\n");
    mutate(b);
    assert.equal(criticAddendumOnlyCommit(b.root, b.commit(name)), false, name);
  };
  bad("source file riding along", (b) => b.write("src/app.js", "export const v = 2;\n"));
  bad("unreferenced nested json under evidence/", (b) => b.write("evidence/nested/extra.json", "{}\n"));
  bad("executable evidence file", (b) => { b.write(`specs/${featureId}/evidence/verify-crit.json`, "{}\n"); chmodSync(join(b.root, `specs/${featureId}/evidence/verify-crit.json`), 0o755); });
  bad("symlink under specs evidence", (b) => { mkdirSync(join(b.root, `specs/${featureId}/evidence`), { recursive: true }); symlinkSync("../../src/app.js", join(b.root, `specs/${featureId}/evidence/link.json`)); });
  bad("forged critic export under specs evidence/critic", (b) => b.write(`specs/${featureId}/evidence/critic/${"d".repeat(32)}/report.md`, "# forged\n"));
  bad("executable script under specs evidence", (b) => b.write(`specs/${featureId}/evidence/hack.mjs`, "console.log(1)\n"));
  bad("spec.md change riding along", (b) => b.write(`specs/${featureId}/spec.md`, "# Spec\n"));
});

test("C105-S3B: telemetry/costs.md and specs/<feature>/acceptance.md + tracked-close.json belong to feature-package-generated without weakening any VETO", (t) => {
  assert.equal(administrationDocumentationClassOf("telemetry/costs.md"), "feature-package-generated");
  assert.equal(administrationDocumentationClassOf("specs/f/acceptance.md"), "feature-package-generated");
  assert.equal(administrationDocumentationClassOf("specs/f/tracked-close.json"), "feature-package-generated");
  assert.equal(isAdministrationDocumentationPath("telemetry/other.md"), false);
  assert.equal(isAdministrationDocumentationPath("specs/other/acceptance.md", { featureIds: ["f"] }), false);
  assert.equal(isAdministrationDocumentationPath("specs/other/tracked-close.json", { featureIds: ["f"] }), false);
  for (const vetoed of ["docs/adr/0001-x.md", "docs/contracts/api.md", `specs/f/evidence/critic/${"a".repeat(32)}/report.md`, "evidence/dispatch-critic-addendum-t1.json"]) {
    assert.equal(isAdministrationDocumentationPath(vetoed), false, vetoed);
  }
  const r = repo(t);
  r.write("src/app.js", "export const x = 1;\n");
  const reviewed = r.commit("reviewed");
  r.write("telemetry/costs.md", "| f | cost |\n");
  r.write("specs/f/acceptance.md", "# Acceptance\n");
  r.write("specs/f/tracked-close.json", "{}\n");
  r.write("specs/f/lifecycle.json", "{}\n");
  r.write("docs/state.md", "# State\n");
  const closed = r.commit("close");
  const decision = decide(r, reviewed, closed, { featureIds: ["f"] });
  assert.equal(decision.carried, true, JSON.stringify(decision));
});

test("C109-B1: criticAddendumOnlyCommit admits Pipeline-owned specs/<feature> close/queue files (result.md, slice-queue.json, acceptance.md, tracked-close.json) and untracked dispatch records while still rejecting spec/prd/addendum", (t) => {
  const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
  const makeAddendum = (taskId, authored, recText, evPath, evText) => JSON.stringify({
    schema: "pipeline.critic-disposition-addendum.v1", recordPath: `evidence/dispatch-record-${taskId}.json`, recordSha256: sha(recText),
    taskId, candidateCommit: authored, reviewCandidateCommit: authored,
    criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId, candidateCommit: authored, path: evPath, sha256: sha(evText) },
    criticPacketId: "a".repeat(32), criticReceiptSha256: "b".repeat(64),
  }) + "\n";
  const r = repo(t);
  const featureId = "feat-b1";
  r.write("src/app.js", "export const v = 1;\n");
  r.write(`specs/${featureId}/lifecycle.json`, JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: featureId }, artifacts: [] }) + "\n");
  const authored = r.commit("authored source");
  const recText = JSON.stringify({ schema: DISPATCH_RECORD_SCHEMA, taskId: "slice-1", candidateCommit: authored, criticRequired: true, outcomeClassification: { kind: "authored-commit" }, commits: [authored] }) + "\n";
  r.write("evidence/dispatch-record-slice-1.json", recText);
  const evPath = "evidence/critic-disposition-evidence-slice-1.md";
  const evText = "# Critic Disposition Evidence\n\nApproved.\n";
  r.write(evPath, evText);
  r.write("evidence/dispatch-critic-addendum-slice-1.json", makeAddendum("slice-1", authored, recText, evPath, evText));
  r.write(`specs/${featureId}/lifecycle.json`, JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: featureId }, state: "completed", artifacts: [] }) + "\n");
  r.write(`specs/${featureId}/result.md`, "# Result\n\nDone.\n");
  r.write(`specs/${featureId}/slice-queue.json`, '{"schema":"pipeline.slice-queue.v1"}\n');
  r.write(`specs/${featureId}/acceptance.md`, "# Acceptance\n");
  r.write(`specs/${featureId}/tracked-close.json`, "{}\n");
  r.git(["add", "-f", "--", evPath, "evidence/dispatch-critic-addendum-slice-1.json", `specs/${featureId}/lifecycle.json`, `specs/${featureId}/result.md`, `specs/${featureId}/slice-queue.json`, `specs/${featureId}/acceptance.md`, `specs/${featureId}/tracked-close.json`]);
  r.git(["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-m", "co-committed pipeline-owned close files with addenda"]);
  const coCommit = r.git(["rev-parse", "HEAD"]).trim();
  assert.equal(criticAddendumOnlyCommit(r.root, coCommit), true, "co-committed close files + addenda passes");
  assert.equal(classifyEvidenceOnlyCommit({ repoRoot: r.root, featureId, commit: coCommit, profile: EVIDENCE_ONLY_PROFILES.carry }), "registered");
  assert.equal(classifyEvidenceOnlyFollowers({ repoRoot: r.root, featureId, candidateCommit: authored, headCommit: coCommit }).ok, true);
  for (const [label, badPath] of [["prd riding along", `specs/${featureId}/prd_${featureId}.md`], ["spec-addendum riding along", `specs/${featureId}/spec-addendum-01.md`]]) {
    const b = repo(t);
    b.write("src/app.js", "export const v = 1;\n");
    b.write(`specs/${featureId}/lifecycle.json`, JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: featureId }, artifacts: [] }) + "\n");
    const bAuthored = b.commit("authored");
    const bRec = JSON.stringify({ schema: DISPATCH_RECORD_SCHEMA, taskId: "s1", candidateCommit: bAuthored, criticRequired: true, outcomeClassification: { kind: "authored-commit" }, commits: [bAuthored] }) + "\n";
    b.write("evidence/dispatch-record-s1.json", bRec);
    b.write(evPath, evText);
    b.write("evidence/dispatch-critic-addendum-s1.json", makeAddendum("s1", bAuthored, bRec, evPath, evText));
    b.write(badPath, "# forbidden\n");
    assert.equal(criticAddendumOnlyCommit(b.root, b.commit(label)), false, label);
  }
});
