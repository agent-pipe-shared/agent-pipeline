// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { randomBytes } from "node:crypto";

import { CARRY_FORWARD_SCHEMA, EVIDENCE_PATH_PATTERNS, evaluateEvidenceCarryForward, isEvidencePath, productTreeSha256 } from "./evidence-carry-forward.mjs";
import { evidenceCarriedForward, gitleaksRangeSecretScan } from "./evidence-carry-forward-reader.mjs";
import * as ecf from "./evidence-carry-forward.mjs";
import { DOCS_ONLY_PATH_PATTERNS } from "./push-prepare-core.mjs";
import { isInstalled as isGitleaksInstalled } from "../scripts/security-adapters/gitleaks.mjs";

const scratchRoots = [];
test.after(() => { for (const dir of scratchRoots) rmSync(dir, { recursive: true, force: true }); });

function git(root, ...args) {
  return execFileSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "ecf-"));
  scratchRoots.push(root);
  git(root, "init", "-q");
  return root;
}

function commit(root, files, message) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  git(root, "add", "--all");
  git(root, "commit", "-q", "-m", message);
  return git(root, "rev-parse", "HEAD");
}

function baseRepo() {
  const root = fixture();
  const base = commit(root, {
    "src/app.mjs": "export const a = 1;\n",
    "specs/f/plan.md": "plan\n",
    "specs/f/evidence/verify.json": "{}\n",
    "project/guard-config.json": "{}\n",
  }, "base");
  return { root, base };
}

test("ECF1: the evidence set is closed by record class, everything else is product-bound", () => {
  // Candidate 30e: the repository-root audit-bundles/<feature>/<commit>/... location the bundle writer really uses is an evidence path too.
  for (const path of ["specs/f/evidence/verify.json", "specs/f/evidence/deep/run.log", "specs/f/audit-bundles/b.json", "audit-bundles/f/0123456789abcdef0123456789abcdef01234567/proofs/002-push.json",
    "audit-bundles/f/manifest.json", "specs/f/lifecycle.json", "specs/f/result.md", "project/push-threat-model.md"]) {
    assert.equal(isEvidencePath(path), true, path);
  }
  for (const path of ["audit-bundles", "audit-bundles/f", "audit-bundles/f/../../src/app.mjs", "src/audit-bundles/f/x.json", "specs/f/plan.md", "specs/f/spec.md", "specs/f/prd.md", "project/guard-config.json", "project/other.md", "src/app.mjs", "specs/f/sub/evidence/x.json",
    "specs/f/evidenceX/a.json", "specs/f/lifecycle.json.bak", "specs/evidence/x.json", "scripts/evidence/x.json", "", "/specs/f/evidence/x.json", "specs/f/evidence/../plan.md"]) {
    assert.equal(isEvidencePath(path), false, path);
  }
  assert.ok(Object.isFrozen(EVIDENCE_PATH_PATTERNS));
  assert.equal(isEvidencePath(undefined), false);
});

test("ECF2: an evidence-only range carries Verify forward and names the passed-over commits", () => {
  const { root, base } = baseRepo();
  const first = commit(root, { "specs/f/evidence/new.json": "{\"n\":1}\n", "specs/f/lifecycle.json": "{}\n" }, "evidence one");
  const head = commit(root, { "specs/f/result.md": "r\n", "project/push-threat-model.md": "t\n" }, "evidence two");
  const decision = evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "verify" });
  assert.equal(decision.schema, CARRY_FORWARD_SCHEMA);
  assert.equal(decision.carried, true);
  assert.equal(decision.reason, "EVIDENCE-ONLY");
  assert.deepEqual(decision.passedOverCommits, [first, head]);
  assert.deepEqual(decision.changedEvidencePaths, ["project/push-threat-model.md", "specs/f/evidence/new.json", "specs/f/lifecycle.json", "specs/f/result.md"]);
  assert.equal(decision.productTreeSha256, productTreeSha256(root, base));
});

test("ECF3: any product path in the range stops the carry-forward and names the path", () => {
  for (const [path, content] of [["src/app.mjs", "export const a = 2;\n"], ["specs/f/plan.md", "changed\n"], ["project/guard-config.json", "{\"x\":1}\n"], ["specs/f/sub/evidence/x.json", "{}\n"]]) {
    const { root, base } = baseRepo();
    commit(root, { "specs/f/evidence/new.json": "{}\n" }, "evidence");
    const head = commit(root, { [path]: content }, "product");
    const decision = evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "verify" });
    assert.equal(decision.carried, false, path);
    assert.equal(decision.reason, "PRODUCT-PATH-CHANGED", path);
    assert.equal(decision.path, path);
  }
});

test("ECF4: a deletion of a product file and a rename out of the evidence set are product changes", () => {
  const { root, base } = baseRepo();
  git(root, "rm", "-q", "src/app.mjs");
  git(root, "commit", "-q", "-m", "delete product");
  const deleted = git(root, "rev-parse", "HEAD");
  assert.equal(evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: deleted, kind: "verify" }).reason, "PRODUCT-PATH-CHANGED");
  const second = baseRepo();
  git(second.root, "mv", "specs/f/evidence/verify.json", "src/verify.json");
  git(second.root, "commit", "-q", "-m", "rename out");
  const renamed = git(second.root, "rev-parse", "HEAD");
  const decision = evaluateEvidenceCarryForward({ root: second.root, evidenceCommit: second.base, candidateCommit: renamed, kind: "verify" });
  assert.equal(decision.carried, false);
  assert.equal(decision.path, "src/verify.json");
});

test("ECF5: the same commit is trivially carried; a commit that is not a descendant is not", () => {
  const { root, base } = baseRepo();
  assert.equal(evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: base, kind: "verify" }).reason, "SAME-COMMIT");
  const head = commit(root, { "specs/f/evidence/a.json": "{}\n" }, "evidence");
  const backwards = evaluateEvidenceCarryForward({ root, evidenceCommit: head, candidateCommit: base, kind: "verify" });
  assert.equal(backwards.carried, false);
  assert.equal(backwards.reason, "NOT-AN-ANCESTOR");
  git(root, "checkout", "-q", "--detach", base);
  const side = commit(root, { "specs/f/evidence/b.json": "{}\n" }, "side evidence");
  assert.equal(evaluateEvidenceCarryForward({ root, evidenceCommit: head, candidateCommit: side, kind: "verify" }).reason, "NOT-AN-ANCESTOR");
});

test("ECF6: Security evidence is carried only with a clean scan of the changed files, and every other outcome fails closed", () => {
  const { root, base } = baseRepo();
  const head = commit(root, { "specs/f/evidence/new.json": "{}\n", "specs/f/result.md": "r\n" }, "evidence");
  const seen = [];
  const clean = (files, context) => { seen.push({ files, commit: context.commit, root: context.root }); return { status: "clean" }; };
  const carried = evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "security", secretScan: clean });
  assert.equal(carried.carried, true);
  assert.deepEqual(seen, [{ files: ["specs/f/evidence/new.json", "specs/f/result.md"], commit: head, root }]);
  const failures = [
    [undefined, "SECRET-SCAN-UNAVAILABLE"],
    [() => ({ status: "finding" }), "SECRET-SCAN-FINDING"],
    [() => ({ status: "unavailable" }), "SECRET-SCAN-UNAVAILABLE"],
    [() => { throw new Error("scanner crashed"); }, "SECRET-SCAN-UNAVAILABLE"],
    [() => ({}), "SECRET-SCAN-UNAVAILABLE"],
    [() => null, "SECRET-SCAN-UNAVAILABLE"],
  ];
  for (const [secretScan, reason] of failures) {
    const decision = evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "security", secretScan });
    assert.equal(decision.carried, false);
    assert.equal(decision.reason, reason);
  }
  assert.equal(evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "verify" }).carried, true, "Verify needs no scan");
});

test("ECF7: the product tree hash ignores evidence files only", () => {
  const { root, base } = baseRepo();
  const evidenceOnly = commit(root, { "specs/f/evidence/other.json": "{\"o\":1}\n", "specs/f/lifecycle.json": "{}\n" }, "evidence");
  const product = commit(root, { "src/app.mjs": "export const a = 3;\n" }, "product");
  assert.equal(productTreeSha256(root, base), productTreeSha256(root, evidenceOnly));
  assert.notEqual(productTreeSha256(root, evidenceOnly), productTreeSha256(root, product));
  assert.match(productTreeSha256(root, base), /^[0-9a-f]{64}$/u);
});

test("ECF8: arguments are validated and the decision never changes the repository", () => {
  const { root, base } = baseRepo();
  const head = commit(root, { "specs/f/evidence/a.json": "{}\n" }, "evidence");
  assert.throws(() => evaluateEvidenceCarryForward({ root, evidenceCommit: "HEAD", candidateCommit: head, kind: "verify" }), /full 40-hex/u);
  assert.throws(() => evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: "--output=x", kind: "verify" }), /full 40-hex/u);
  assert.throws(() => evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "critic" }), /kind must be/u);
  assert.throws(() => productTreeSha256(root, "main"), /full 40-hex/u);
  const before = git(root, "status", "--porcelain=v1");
  evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "verify" });
  assert.equal(git(root, "status", "--porcelain=v1"), before);
  assert.equal(git(root, "rev-parse", "HEAD"), head);
});

test("ECF9: the reader never throws, carries Verify and Security with a scan, and refuses everything else", () => {
  const { root, base } = baseRepo();
  const head = commit(root, { "specs/f/evidence/a.json": "{}\n" }, "evidence");
  const product = commit(root, { "src/app.mjs": "export const a = 9;\n" }, "product");
  const clean = () => ({ status: "clean" });
  assert.equal(evidenceCarriedForward({ root, record: { commit: base }, kind: "verify", candidateCommit: head }).carried, true, "Verify needs no scan");
  assert.equal(evidenceCarriedForward({ root, record: { commit: base }, kind: "security", candidateCommit: head, secretScan: clean }).carried, true);
  const refusals = [
    [{ record: { commit: base }, kind: "security", candidateCommit: head, secretScan: () => ({ status: "finding" }) }, "SECRET-SCAN-FINDING"],
    [{ record: { commit: base }, kind: "security", candidateCommit: head, secretScan: () => ({ status: "unavailable" }) }, "SECRET-SCAN-UNAVAILABLE"],
    [{ record: { commit: base }, kind: "verify", candidateCommit: product }, "PRODUCT-PATH-CHANGED"],
    [{ record: { commit: head }, kind: "verify", candidateCommit: base }, "NOT-AN-ANCESTOR"],
    [{ record: { commit: "main" }, kind: "verify", candidateCommit: head }, "CARRY-FORWARD-INPUT-INVALID"],
    [{ record: null, kind: "verify", candidateCommit: head }, "CARRY-FORWARD-INPUT-INVALID"],
    [{ record: { commit: base }, kind: "critic", candidateCommit: head }, "CARRY-FORWARD-INPUT-INVALID"],
  ];
  for (const [input, reason] of refusals) {
    const decision = evidenceCarriedForward({ root, ...input });
    assert.equal(decision.carried, false, reason);
    assert.equal(decision.reason, reason);
  }
  assert.equal(evidenceCarriedForward({ root: join(root, "missing"), record: { commit: base }, kind: "verify", candidateCommit: head }).carried, false, "a root that is not a repository is a refusal, not a throw");
});

test("ECF10: the range scan asks gitleaks for exactly the passed-over commits and maps every outcome closed", () => {
  const calls = [];
  const deps = (status, extra = {}) => ({
    isInstalled: () => ({ installed: true, path: "/bin/gitleaks-fixture" }),
    resolveConfig: () => "/cfg/gitleaks.toml",
    spawn: (path, args, options) => { calls.push({ path, args, options }); return { status, ...extra }; },
  });
  const context = { root: "/repo", commit: "c".repeat(40), evidenceCommit: "a".repeat(40) };
  assert.deepEqual(gitleaksRangeSecretScan([], context, deps(0)), { status: "clean" });
  assert.deepEqual(calls[0].args, ["git", "/repo", "--log-opts", `${"a".repeat(40)}..${"c".repeat(40)}`, "--config", "/cfg/gitleaks.toml", "--no-banner", "--redact", "--exit-code", "2"]);
  assert.equal(calls[0].options.shell, false);
  assert.deepEqual(gitleaksRangeSecretScan([], context, deps(2)), { status: "finding" });
  assert.deepEqual(gitleaksRangeSecretScan([], context, deps(1)), { status: "unavailable" });
  assert.deepEqual(gitleaksRangeSecretScan([], context, deps(null)), { status: "unavailable" });
  assert.deepEqual(gitleaksRangeSecretScan([], context, deps(0, { error: new Error("ETIMEDOUT") })), { status: "unavailable" });
  assert.deepEqual(gitleaksRangeSecretScan([], context, { ...deps(0), isInstalled: () => ({ installed: false }) }), { status: "unavailable" });
  assert.deepEqual(gitleaksRangeSecretScan([], context, { ...deps(0), resolveConfig: () => null }), { status: "unavailable" });
  assert.deepEqual(gitleaksRangeSecretScan([], context, { ...deps(0), spawn: () => { throw new Error("spawn failed"); } }), { status: "unavailable" });
  assert.deepEqual(gitleaksRangeSecretScan([], { root: "/repo", commit: "c".repeat(40) }, deps(0)), { status: "unavailable" }, "no evidence commit, no range");
  assert.deepEqual(gitleaksRangeSecretScan(), { status: "unavailable" });
});

test("ECF11: with the real gitleaks, a clean range is clean and a planted token is a finding (skipped when gitleaks is not installed)", { skip: !isGitleaksInstalled(process.env).installed }, () => {
  const { root, base } = baseRepo();
  const cleanHead = commit(root, { "specs/f/evidence/a.json": "{\"ok\":true}\n" }, "clean evidence");
  assert.equal(evidenceCarriedForward({ root, record: { commit: base }, kind: "security", candidateCommit: cleanHead }).carried, true);
  // Built at run time so this source file never contains a token-shaped literal.
  const token = ["gh", "p_", randomBytes(27).toString("base64").replace(/[^A-Za-z0-9]/gu, "A").padEnd(36, "x").slice(0, 36)].join("");
  const leakyHead = commit(root, { "specs/f/evidence/leak.json": JSON.stringify({ token }) + "\n" }, "evidence with a token");
  const decision = evidenceCarriedForward({ root, record: { commit: base }, kind: "security", candidateCommit: leakyHead });
  assert.equal(decision.carried, false);
  assert.equal(decision.reason, "SECRET-SCAN-FINDING");
});

// C66-TJ2 (ADR-0122 Decision 2): a calibration key `productPaths` declares the product set; a follower commit whose product set is
// byte-identical to the verified commit reuses the Verify, with a stored provenance. Undeclared keeps the exact-commit binding.
const NO_KEY = Symbol("no productPaths key");
function declaredRepo(productPaths = ["src/", "package.json"]) {
  const root = fixture();
  const calibration = productPaths === NO_KEY ? { project: "fixture" } : { project: "fixture", productPaths };
  const base = commit(root, {
    "project/pipeline.json": `${JSON.stringify(calibration)}\n`,
    "src/app.mjs": "export const a = 1;\n",
    "package.json": "{}\n",
    "docs/state.md": "state\n",
    "specs/f/evidence/verify.json": "{}\n",
  }, "base");
  return { root, base };
}

test("ECF12: productPaths is validated by one reader that returns a frozen set or a typed refusal and never throws", () => {
  const ok = ecf.validateProductPaths(["src/", "package.json", "src/"]);
  assert.equal(ok.status, "declared");
  assert.deepEqual(ok.paths, ["package.json", "src/"]);
  assert.ok(Object.isFrozen(ok.paths));
  assert.deepEqual(ecf.validateProductPaths(undefined), { status: "undeclared" });
  assert.deepEqual(ecf.validateProductPaths([]), { status: "undeclared" });
  const codes = ecf.PRODUCT_PATHS_REFUSALS;
  assert.deepEqual(ecf.validateProductPaths("src/"), { status: "invalid", code: codes.NOT_ARRAY });
  assert.deepEqual(ecf.validateProductPaths({}), { status: "invalid", code: codes.NOT_ARRAY });
  assert.deepEqual(ecf.validateProductPaths(Array.from({ length: 257 }, (_, i) => `d${i}/`)), { status: "invalid", code: codes.COUNT });
  assert.equal(ecf.validateProductPaths(Array.from({ length: 256 }, (_, i) => `d${i}/`)).status, "declared");
  for (const bad of ["", "/abs/", "a/../b", "../a", "a\\b", "src/*", "src/**/x.mjs", "a?b", "a[b]", "{a,b}/", "./src/", "a//b", "a/./b", 7, null, "a\u0000b"]) {
    assert.deepEqual(ecf.validateProductPaths(["src/", bad]), { status: "invalid", code: codes.ENTRY }, JSON.stringify(bad));
  }
  assert.ok(Object.isFrozen(codes));
});

test("ECF13: the calibration is read from the commit itself; absent, unparseable and malformed keys are reported without throwing", () => {
  const { root, base } = declaredRepo();
  assert.deepEqual(ecf.readProductPaths(root, base), { status: "declared", paths: ["package.json", "src/"] });
  const undeclared = declaredRepo(NO_KEY);
  assert.deepEqual(ecf.readProductPaths(undeclared.root, undeclared.base), { status: "undeclared" });
  const malformed = declaredRepo(["src/*"]);
  assert.deepEqual(ecf.readProductPaths(malformed.root, malformed.base), { status: "invalid", code: ecf.PRODUCT_PATHS_REFUSALS.ENTRY });
  const noFile = baseRepo();
  assert.deepEqual(ecf.readProductPaths(noFile.root, noFile.base), { status: "undeclared" });
  const broken = fixture();
  const brokenCommit = commit(broken, { "project/pipeline.json": "{not json" }, "broken calibration");
  assert.deepEqual(ecf.readProductPaths(broken, brokenCommit), { status: "invalid", code: ecf.PRODUCT_PATHS_REFUSALS.CALIBRATION_UNPARSEABLE });
  assert.deepEqual(ecf.readProductPaths(join(broken, "missing"), brokenCommit), { status: "undeclared" }, "an unreadable repository is undeclared, not a throw");
});

test("ECF14: the product set digest covers only the declared entries and changes with any of their bytes", () => {
  const { root, base } = declaredRepo();
  const docs = commit(root, { "docs/state.md": "changed\n", "docs/new.md": "n\n" }, "docs");
  const product = commit(root, { "src/app.mjs": "export const a = 2;\n" }, "product");
  const paths = ["package.json", "src/"];
  const digest = ecf.productSetSha256(root, base, paths);
  assert.match(digest, /^[0-9a-f]{64}$/u);
  assert.equal(ecf.productSetSha256(root, docs, paths), digest);
  assert.notEqual(ecf.productSetSha256(root, product, paths), digest);
  assert.notEqual(ecf.productSetSha256(root, base, ["src/"]), digest);
  assert.equal(ecf.productSetSha256(root, base, ["src"]), ecf.productSetSha256(root, base, ["nothing/"]), "a file entry never matches a directory by prefix");
});

test("ECF15: declared productPaths + a documentation-only follower carries the Verify and stores the provenance", () => {
  const { root, base } = declaredRepo();
  const first = commit(root, { "docs/state.md": "handover\n", "backlog/item.md": "b\n" }, "handover");
  const head = commit(root, { "specs/f/plan.md": "p\n", "specs/f/evidence/new.json": "{}\n" }, "docs and evidence");
  const decision = evidenceCarriedForward({ root, record: { commit: base }, kind: "verify", candidateCommit: head });
  assert.equal(decision.carried, true);
  assert.equal(decision.reason, "PRODUCT-SET-IDENTICAL");
  assert.deepEqual(decision.passedOverCommits, [first, head]);
  assert.deepEqual(decision.provenance, {
    verifiedCommit: base,
    verifiedTree: git(root, "rev-parse", `${base}^{tree}`),
    followerCommit: head,
    productSetSha256: ecf.productSetSha256(root, base, ["package.json", "src/"]),
  });
  assert.equal(decision.evidenceTree, decision.provenance.verifiedTree);
  const direct = evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "verify", productPaths: ["package.json", "src/"] });
  assert.equal(direct.reason, "PRODUCT-SET-IDENTICAL");
  assert.deepEqual(direct.provenance, decision.provenance);
});

test("ECF16: declared productPaths + the existing evidence-only carry stays exactly EVIDENCE-ONLY", () => {
  const { root, base } = declaredRepo();
  const head = commit(root, { "specs/f/evidence/new.json": "{}\n" }, "evidence");
  const decision = evidenceCarriedForward({ root, record: { commit: base }, kind: "verify", candidateCommit: head });
  assert.equal(decision.carried, true);
  assert.equal(decision.reason, "EVIDENCE-ONLY");
  assert.equal(decision.provenance, undefined);
});

test("ECF17: declared productPaths + one changed product file refuses with the existing product-changed code", () => {
  for (const [files, path] of [[{ "src/app.mjs": "export const a = 2;\n" }, "src/app.mjs"], [{ "src/new.mjs": "x\n" }, "src/new.mjs"], [{ "package.json": "{\"x\":1}\n" }, "package.json"]]) {
    const { root, base } = declaredRepo();
    commit(root, { "docs/state.md": "d\n" }, "docs");
    const head = commit(root, files, "product");
    const decision = evidenceCarriedForward({ root, record: { commit: base }, kind: "verify", candidateCommit: head });
    assert.equal(decision.carried, false, path);
    assert.equal(decision.reason, "PRODUCT-PATH-CHANGED", path);
    const direct = evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "verify", productPaths: ["package.json", "src/"] });
    assert.equal(direct.reason, "PRODUCT-PATH-CHANGED", path);
    assert.equal(direct.path, path, "the decision names the changed product path");
  }
  const { root, base } = declaredRepo();
  git(root, "rm", "-q", "src/app.mjs");
  git(root, "commit", "-q", "-m", "delete product file");
  const head = git(root, "rev-parse", "HEAD");
  assert.equal(evidenceCarriedForward({ root, record: { commit: base }, kind: "verify", candidateCommit: head }).reason, "PRODUCT-PATH-CHANGED");
});

test("ECF18: declared productPaths + a calibration change in any passed-over commit refuses, even when it is reverted", () => {
  const { root, base } = declaredRepo();
  const widened = commit(root, { "project/pipeline.json": `${JSON.stringify({ project: "fixture", productPaths: ["package.json"] })}\n` }, "narrow the product set");
  const direct = evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: widened, kind: "verify", productPaths: ["package.json"] });
  assert.equal(direct.carried, false);
  assert.equal(direct.reason, "CALIBRATION-CHANGED");
  const reverted = commit(root, { "project/pipeline.json": `${JSON.stringify({ project: "fixture", productPaths: ["src/", "package.json"] })}\n`, "docs/state.md": "handover\n" }, "revert calibration and update the handover");
  assert.equal(git(root, "diff", "--name-only", base, reverted), "docs/state.md", "the range diff alone shows only the documentation change");
  const decision = evidenceCarriedForward({ root, record: { commit: base }, kind: "verify", candidateCommit: reverted });
  assert.equal(decision.carried, false);
  assert.equal(decision.reason, "CALIBRATION-CHANGED");
});

test("ECF19: an undeclared key keeps the exact-commit binding; a malformed key is reported and behaves as undeclared", () => {
  const undeclared = declaredRepo(NO_KEY);
  // C72b R4, restated: the follower is a code file. A documentation-only follower is now carried by its own class (ECF21); this case's subject (an undeclared key keeps the exact-commit binding) is pinned with a follower that is product.
  const head = commit(undeclared.root, { "src/app.mjs": "export const a = 2;\n" }, "code");
  const decision = evidenceCarriedForward({ root: undeclared.root, record: { commit: undeclared.base }, kind: "verify", candidateCommit: head });
  assert.equal(decision.carried, false);
  assert.equal(decision.reason, "PRODUCT-PATH-CHANGED");
  assert.deepEqual(decision, { carried: false, reason: "PRODUCT-PATH-CHANGED" }, "an undeclared key keeps today's refusal shape byte for byte");
  const empty = declaredRepo([]);
  const emptyHead = commit(empty.root, { "src/app.mjs": "export const a = 2;\n" }, "code");
  assert.equal(evidenceCarriedForward({ root: empty.root, record: { commit: empty.base }, kind: "verify", candidateCommit: emptyHead }).carried, false);
  for (const [value, code] of [["src/", ecf.PRODUCT_PATHS_REFUSALS.NOT_ARRAY], [["src/", "/etc/"], ecf.PRODUCT_PATHS_REFUSALS.ENTRY], [["src/", "../x"], ecf.PRODUCT_PATHS_REFUSALS.ENTRY]]) {
    const malformed = declaredRepo(value);
    const malformedHead = commit(malformed.root, { "src/app.mjs": "export const a = 2;\n" }, "code");
    const refused = evidenceCarriedForward({ root: malformed.root, record: { commit: malformed.base }, kind: "verify", candidateCommit: malformedHead });
    assert.equal(refused.carried, false, JSON.stringify(value));
    assert.equal(refused.reason, "PRODUCT-PATH-CHANGED");
    assert.equal(refused.productPathsRefusal, code, JSON.stringify(value));
  }
});

test("ECF20: a declared set that matches nothing, and a Security record, never take the product-set carry", () => {
  const { root, base } = declaredRepo(["nothing/"]);
  const head = commit(root, { "docs/state.md": "d\n" }, "docs");
  const decision = evidenceCarriedForward({ root, record: { commit: base }, kind: "verify", candidateCommit: head });
  assert.equal(decision.carried, false);
  assert.equal(decision.reason, "PRODUCT-SET-EMPTY");
  const declared = declaredRepo();
  const docs = commit(declared.root, { "docs/state.md": "d\n" }, "docs");
  const security = evidenceCarriedForward({ root: declared.root, record: { commit: declared.base }, kind: "security", candidateCommit: docs, secretScan: () => ({ status: "clean" }) });
  assert.equal(security.carried, false);
  assert.equal(security.reason, "PRODUCT-PATH-CHANGED");
});

// C72b R4 (AC-264 is the closest existing accepted criterion): push preparation reuses a green Verify when only documentation changed since it
// (lib/push-prepare-core.mjs isDocsOnlyPath). The reader that guard-push and the pre-push hook call must accept exactly that class, or a push that
// push preparation calls ready is refused after the PO signed.
const GREEN = 0;
test("ECF21: an undeclared product set carries a green Verify over a documentation-only follower, with the provenance push preparation stores", () => {
  for (const make of [() => declaredRepo(NO_KEY), () => declaredRepo([]), () => baseRepo()]) {
    const { root, base } = make();
    const first = commit(root, { "docs/guide.md": "guide\n", "docs/a/b/deep.md": "deep\n" }, "docs");
    const head = commit(root, { "README.md": "readme\n", "CHANGELOG.md": "changes\n" }, "root docs");
    const decision = evidenceCarriedForward({ root, record: { commit: base, exitCode: GREEN }, kind: "verify", candidateCommit: head });
    assert.equal(decision.carried, true);
    assert.equal(decision.reason, "DOCS-ONLY");
    assert.deepEqual(decision.passedOverCommits, [first, head]);
    const verifiedTree = git(root, "rev-parse", `${base}^{tree}`);
    assert.deepEqual(decision.provenance, {
      reuse: "the close's Verify: every path changed since it is documentation",
      verifiedCommit: base,
      verifiedTree,
      changedPaths: ["CHANGELOG.md", "README.md", "docs/a/b/deep.md", "docs/guide.md"],
      pathClasses: DOCS_ONLY_PATH_PATTERNS.map((pattern) => pattern.source),
    });
    assert.equal(decision.evidenceTree, verifiedTree);
    // The pure evaluator never decides this alone: the caller must vouch that the record is green.
    assert.equal(evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "verify" }).carried, false);
    assert.equal(evaluateEvidenceCarryForward({ root, evidenceCommit: base, candidateCommit: head, kind: "verify", recordGreen: true }).reason, "DOCS-ONLY");
  }
});

test("ECF22: the documentation class stays closed: every other path, a red or unnamed record, a non-ancestor record and a Security record are refused", () => {
  const followers = {
    "CLAUDE.md": { "CLAUDE.md": "steer\n" },
    "AGENTS.md": { "AGENTS.md": "steer\n" },
    "project/pipeline.json": { "project/pipeline.json": `${JSON.stringify({ project: "other" })}\n` },
    "docs/img/x.png": { "docs/img/x.png": "png\n" },
    "docs/script.mjs": { "docs/script.mjs": "export {};\n" },
    "specs/f/spec.md": { "specs/f/spec.md": "spec\n" },
    "src/README.md": { "src/README.md": "nested\n" },
    "src/app.mjs": { "src/app.mjs": "export const a = 2;\n" },
    "docs and code": { "docs/guide.md": "guide\n", "src/app.mjs": "export const a = 3;\n" },
    "docs and evidence": { "docs/guide.md": "guide\n", "specs/f/evidence/new.json": "{}\n" },
  };
  for (const [name, files] of Object.entries(followers)) {
    const { root, base } = declaredRepo(NO_KEY);
    const head = commit(root, files, "follower");
    const decision = evidenceCarriedForward({ root, record: { commit: base, exitCode: GREEN }, kind: "verify", candidateCommit: head });
    assert.equal(decision.carried, false, name);
    assert.equal(decision.reason, "PRODUCT-PATH-CHANGED", name);
  }
  const { root, base } = declaredRepo(NO_KEY);
  const head = commit(root, { "docs/guide.md": "guide\n" }, "docs");
  for (const [record, label] of [[{ commit: base, exitCode: 1 }, "red"], [{ commit: base }, "no exit code"], [{ commit: base, exitCode: "0" }, "exit code is not the number 0"]]) {
    const decision = evidenceCarriedForward({ root, record, kind: "verify", candidateCommit: head });
    assert.equal(decision.carried, false, label);
    assert.equal(decision.reason, "PRODUCT-PATH-CHANGED", label);
  }
  const security = evidenceCarriedForward({ root, record: { commit: base, exitCode: GREEN }, kind: "security", candidateCommit: head, secretScan: () => ({ status: "clean" }) });
  assert.equal(security.carried, false);
  assert.equal(security.reason, "PRODUCT-PATH-CHANGED");
  git(root, "checkout", "-q", "-b", "side", base);
  const sibling = commit(root, { "docs/other.md": "o\n" }, "sibling docs");
  git(root, "checkout", "-q", head);
  const unrelated = evidenceCarriedForward({ root, record: { commit: sibling, exitCode: GREEN }, kind: "verify", candidateCommit: head });
  assert.equal(unrelated.carried, false);
  assert.equal(unrelated.reason, "NOT-AN-ANCESTOR");
});

test("ECF23: a declared product set keeps its own verdict (a documentation path it names stays product), and there is one copy of the class list", () => {
  const { root, base } = declaredRepo(["src/", "docs/"]);
  const head = commit(root, { "docs/state.md": "changed\n" }, "docs the project declared as product");
  const decision = evidenceCarriedForward({ root, record: { commit: base, exitCode: GREEN }, kind: "verify", candidateCommit: head });
  assert.equal(decision.carried, false);
  assert.equal(decision.reason, "PRODUCT-PATH-CHANGED");
  const source = readFileSync(new URL("./evidence-carry-forward.mjs", import.meta.url), "utf8");
  assert.match(source, /from "\.\/push-prepare-core\.mjs"/u, "the class is imported from its one owner");
  assert.doesNotMatch(source, /\^docs|README\|CHANGELOG/u, "no second copy of the documentation patterns");
});
