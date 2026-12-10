// SPDX-License-Identifier: SUL-1.0
// ADR-0096 (D248): the close's gate-definition walk on real git histories. Proof readers of the device stores are injected.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACKNOWLEDGEMENT_LABEL, CONFIGURE_VERIFY_LABEL, GATE_CHANGE_ACKNOWLEDGEMENT_KIND, buildGateChangeAcknowledgementSubject, describeGateDefinitionChange,
  gateChangeAcknowledgementConfirmationLines, gateChangeAcknowledgementRepair, gateChangeListDigest, gateChangeWayOutText, gateDefinitionChangeReadback, gateDefinitionRuleFor, specDirectoryOf } from "./gate-definition-changes.mjs";
import { WRITER_GATE_STRENGTH_IDS, writerCommitAdmission } from "./protected-test-paths.mjs";
import { armWriterCommitCapability } from "./writer-commit-capability.mjs";

const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });
const sha = (text) => createHash("sha256").update(text).digest("hex");

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "gdc-"));
  roots.push(dir);
  const git = (...args) => {
    const result = spawnSync("git", ["-C", dir, "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, `${args.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  const put = (path, text) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), text); };
  const commit = (message, paths) => { git("add", "--all", "--", ...paths); git("commit", "-q", "--no-verify", "-m", message); return git("rev-parse", "HEAD"); };
  put("README.md", "x\n"); commit("chore: before the feature", ["README.md"]);
  put("specs/shop/prd.md", "prd\n"); commit("docs: feature starts", ["specs/shop/prd.md"]);
  return { dir, git, put, commit };
}
const none = { readOverrides: () => [], readConfigureVerify: () => [], readAcks: () => [] };
const readback = (r, extra = {}) => gateDefinitionChangeReadback({ rootDir: r.dir, featureId: "shop", commonDir: join(r.dir, ".git"), ...none, ...extra });

test("the set is the gate definitions only: plugin source, onboarding staging and ordinary files are not in it", () => {
  assert.equal(gateDefinitionRuleFor("architecture/boundary-policy.json").id, "GS-16");
  assert.equal(gateDefinitionRuleFor("architecture/fitness-model.json").id, "GS-17");
  assert.equal(gateDefinitionRuleFor("pipeline.user.yaml").id, "GS-1");
  for (const path of ["plugins/pipeline-core/lib/public-core-origin-allowlist.mjs", "project/.onboarding-staging/x.md", "src/app.js"]) assert.equal(gateDefinitionRuleFor(path), null, path);
});

test("first creation is free; a later change, a deletion and a re-creation are unproven, and an exempt-field-only edit is no gate change", () => {
  const r = repo();
  r.put("architecture/boundary-policy.json", "{\"allow\":[]}\n"); const added = r.commit("feat: boundary baseline", ["architecture/boundary-policy.json"]);
  r.put("pipeline.user.yaml", "language:\n  human_facing: en\ngates:\n  push_approval: signature\n"); r.commit("chore: user config", ["pipeline.user.yaml"]);
  r.put("pipeline.user.yaml", "language:\n  human_facing: de\ngates:\n  push_approval: signature\n"); r.commit("chore: language only", ["pipeline.user.yaml"]);
  r.put("pipeline.user.yaml", "language:\n  human_facing: de\ngates:\n  push_approval: chat\n"); const weakened = r.commit("chore: push approval in chat", ["pipeline.user.yaml"]);
  r.put("architecture/boundary-policy.json", "{\"allow\":[\"*\"]}\n"); const widened = r.commit("chore: widen", ["architecture/boundary-policy.json"]);
  r.git("rm", "-q", "architecture/boundary-policy.json"); r.git("commit", "-q", "--no-verify", "-m", "chore: drop"); const dropped = r.git("rev-parse", "HEAD");
  r.put("architecture/boundary-policy.json", "{\"allow\":[\"**\"]}\n"); const recreated = r.commit("chore: re-create", ["architecture/boundary-policy.json"]);
  const result = readback(r);
  assert.equal(result.status, "unproven");
  const byCommit = Object.fromEntries(result.changes.map((change) => [`${change.commit}:${change.path}`, change]));
  assert.equal(byCommit[`${added}:architecture/boundary-policy.json`].proof.kind, "first-appearance");
  assert.equal(result.changes.filter((change) => change.path === "pipeline.user.yaml").length, 2, "the first appearance and the push_approval change; the language-only edit is not listed");
  assert.deepEqual(result.unproven.map((change) => `${change.commit}:${change.change}`), [`${weakened}:M`, `${widened}:M`, `${dropped}:D`, `${recreated}:A`]);
  assert.match(describeGateDefinitionChange(result.unproven[0]), /^GS-1 pipeline\.user\.yaml changed in [a-f0-9]{12}: no proof$/u);
});

test("the fitness model is proven by the committed materialization receipt naming its blob, not by a receipt for other bytes", () => {
  const r = repo();
  r.put("architecture/fitness-model.json", "{\"m\":1}\n"); r.commit("feat: first model", ["architecture/fitness-model.json"]);
  r.put("architecture/fitness-model.json", "{\"m\":2}\n");
  r.put("architecture/design-materialization.json", JSON.stringify({ schema: "x", designSha256: "d".repeat(64), targets: [{ path: "architecture/fitness-model.json", sha256: sha("{\"m\":2}\n") }] }));
  const good = r.commit("chore: materialize", ["architecture/fitness-model.json", "architecture/design-materialization.json"]);
  r.put("architecture/fitness-model.json", "{\"m\":3}\n"); const hand = r.commit("chore: hand edit", ["architecture/fitness-model.json"]);
  const result = readback(r);
  const proofOf = (commit) => result.changes.find((change) => change.commit === commit && change.ruleId === "GS-17").proof;
  assert.equal(proofOf(good).kind, "materialization");
  assert.equal(proofOf(good).ref, "d".repeat(64));
  assert.equal(proofOf(hand), null);
});

test("configure-verify counts with its label; an override counts only for its own next change of the path", () => {
  const r = repo();
  r.put("project/pipeline.json", "{\"verify\":null}\n"); r.commit("chore: calibration", ["project/pipeline.json"]);
  const parent = r.git("rev-parse", "HEAD");
  r.put("project/pipeline.json", "{\"verify\":\"npm test\"}\n"); const configured = r.commit("chore: configure project verification", ["project/pipeline.json"]);
  r.put("project/guard-config.json", "{\"a\":1}\n"); r.commit("chore: guard config", ["project/guard-config.json"]);
  const armedAt = r.git("rev-parse", "HEAD");
  r.put("project/guard-config.json", "{\"a\":2}\n"); const first = r.commit("chore: guard change with override", ["project/guard-config.json"]);
  r.put("project/guard-config.json", "{\"a\":3}\n"); const second = r.commit("chore: second guard change", ["project/guard-config.json"]);
  const result = readback(r, {
    readConfigureVerify: () => [{ id: "c".repeat(64), head: parent, entries: [{ path: "project/pipeline.json", afterSha256: sha("{\"verify\":\"npm test\"}\n") }] }],
    readOverrides: () => [{ planSha256: "e".repeat(64), eligiblePaths: ["project/guard-config.json"], head: armedAt, mode: "signature-verified", signedCandidate: null, consumedAt: null }],
  });
  const proofOf = (commit) => result.changes.find((change) => change.commit === commit).proof;
  assert.deepEqual(proofOf(configured), { kind: "configure-verify", ref: "c".repeat(64), label: CONFIGURE_VERIFY_LABEL });
  assert.equal(proofOf(first).kind, "human-guard-override");
  assert.equal(proofOf(first).label, null);
  assert.equal(proofOf(second), null, "one override admits one change of the path");
});

test("the PO acknowledgement covers exactly the listed changes; a later change needs a new one", () => {
  const r = repo();
  r.put("project/pipeline.yaml", "gates: {}\n"); r.commit("chore: manifest", ["project/pipeline.yaml"]);
  r.put("project/pipeline.yaml", "gates:\n  push:\n    approval: none\n"); r.commit("chore: weaken", ["project/pipeline.yaml"]);
  const toAcknowledge = readback(r, { excludeAcknowledgements: true }).unproven;
  assert.equal(toAcknowledge.length, 1);
  const { list, sha256: changesSha256 } = gateChangeListDigest(toAcknowledge);
  const acks = [{ changes: list, ref: "f".repeat(64), mode: "signature" }];
  const covered = readback(r, { readAcks: () => acks });
  assert.equal(covered.status, "proven");
  assert.equal(covered.changes.at(-1).proof.label, ACKNOWLEDGEMENT_LABEL);
  assert.match(changesSha256, /^[a-f0-9]{64}$/u);
  r.put("project/pipeline.yaml", "gates:\n  push:\n    approval: chat\n"); r.commit("chore: again", ["project/pipeline.yaml"]);
  assert.equal(readback(r, { readAcks: () => acks }).unproven.length, 1);
});

test("a merge counts with what it brings in, against its first parent", () => {
  const r = repo();
  r.git("checkout", "-q", "-b", "side");
  r.put("architecture/boundary-policy.json", "{\"allow\":[]}\n"); r.commit("feat: baseline on a side branch", ["architecture/boundary-policy.json"]);
  r.put("architecture/boundary-policy.json", "{\"allow\":[\"*\"]}\n"); r.commit("chore: widen on the side branch", ["architecture/boundary-policy.json"]);
  r.git("checkout", "-q", "main");
  r.put("src/a.js", "a\n"); r.commit("feat: main work", ["src/a.js"]);
  r.git("merge", "-q", "--no-ff", "--no-verify", "-m", "merge side", "side");
  const merge = r.git("rev-parse", "HEAD");
  const result = readback(r);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].commit, merge);
  assert.equal(result.changes[0].proof.kind, "first-appearance", "the merge adds a path no first-parent ancestor named");
});

test("no range is a typed unavailable readback, never a pass", () => {
  const r = repo();
  const result = gateDefinitionChangeReadback({ rootDir: r.dir, featureId: "other", commonDir: join(r.dir, ".git"), ...none });
  assert.equal(result.status, "unavailable");
});

test("a dated Spec folder sets the range from its first commit; the folder of a Spec path is read strictly", () => {
  assert.equal(specDirectoryOf("specs/2026-11-01-shop-epic/spec.md"), "specs/2026-11-01-shop-epic");
  for (const path of ["specs/spec.md", "../specs/a/spec.md", "specs/a/b/spec.md", "docs/a/spec.md", null]) assert.equal(specDirectoryOf(path), null, String(path));
  const r = repo();
  r.put("architecture/boundary-policy.json", "{\"allow\":[]}\n"); r.commit("feat: baseline before the epic", ["architecture/boundary-policy.json"]);
  r.put("specs/2026-11-01-shop-epic/spec.md", "spec\n"); r.commit("docs: dated epic spec", ["specs/2026-11-01-shop-epic/spec.md"]);
  r.put("architecture/boundary-policy.json", "{\"allow\":[\"*\"]}\n"); const widened = r.commit("chore: widen inside the epic", ["architecture/boundary-policy.json"]);
  const plain = gateDefinitionChangeReadback({ rootDir: r.dir, featureId: "epic-2", commonDir: join(r.dir, ".git"), ...none });
  assert.equal(plain.status, "unavailable", "the feature id names no folder");
  const dated = gateDefinitionChangeReadback({ rootDir: r.dir, featureId: "epic-2", commonDir: join(r.dir, ".git"), specDirectory: "specs/2026-11-01-shop-epic", ...none });
  assert.deepEqual(dated.unproven.map((change) => change.commit), [widened], "the baseline before the folder is outside the range");
});

test("the acknowledgement subject names the unproven changes at the clean HEAD and reads the Spec folder from the State", () => {
  const r = repo();
  const quiet = { readOverrides: () => [], readConfigureVerify: () => [] };
  r.put("specs/2026-11-01-shop-epic/spec.md", "spec\n");
  r.put("project/pipeline-state.json", JSON.stringify({ schema: "pipeline.state.v0", planApproval: { poGateAuthority: { specPath: "specs/2026-11-01-shop-epic/spec.md" } } }));
  r.commit("docs: dated epic spec", ["specs/2026-11-01-shop-epic/spec.md", "project/pipeline-state.json"]);
  const nothing = buildGateChangeAcknowledgementSubject({ root: r.dir, featureId: "epic-2", commonDir: join(r.dir, ".git"), ...quiet });
  assert.deepEqual([nothing.ok, nothing.code], [false, "GCA-NOTHING-TO-ACKNOWLEDGE"]);
  r.put("project/pipeline.yaml", "gates: {}\n"); r.commit("chore: manifest", ["project/pipeline.yaml"]);
  r.put("project/pipeline.yaml", "gates:\n  push:\n    approval: none\n"); const weakened = r.commit("chore: weaken", ["project/pipeline.yaml"]);
  const built = buildGateChangeAcknowledgementSubject({ root: r.dir, featureId: "epic-2", commonDir: join(r.dir, ".git"), ...quiet });
  assert.equal(built.ok, true, built.detail);
  assert.deepEqual(built.candidate, { commit: weakened, tree: r.git("rev-parse", "HEAD^{tree}") });
  assert.equal(built.subject.schema, "pipeline.gate-change-acknowledgement-subject.v1");
  assert.deepEqual(built.subject.changes.map((change) => change.commit), [weakened]);
  assert.equal(built.subject.changesSha256, gateChangeListDigest(built.subject.changes).sha256);
  assert.equal(GATE_CHANGE_ACKNOWLEDGEMENT_KIND, "acknowledge-gate-definition-changes");
  const lines = gateChangeAcknowledgementConfirmationLines(built.subject);
  assert.match(lines.join("\n"), /project\/pipeline\.yaml changed in [a-f0-9]{12}/u);
  assert.match(lines.at(-1), /acknowledged after the fact/u);
});

test("C30G-D2: the repair of an unproven gate-definition change orders the clean-tree route: the Pipeline's own outputs in, the rest out, the signature at the current HEAD, the rerun", () => {
  const text = gateChangeAcknowledgementRepair({ stateWriter: "state.mjs", commitOwned: "owned.mjs" });
  assert.match(text, /run node state\.mjs approve-gate-change-acknowledgement --by <the label the PO gives for this command>/u, "the signing route is unchanged");
  const order = [/commit the Pipeline's own outputs with node owned\.mjs --root <the project root> --agent/u, /move everything else out of the work tree/u, /signs at the current HEAD/u, /commits? nothing between the signature and its command/u, /rerun the identical close command/u];
  let from = 0;
  for (const part of order) { const found = part.exec(text.slice(from)); assert.ok(found, `${part} in order`); from += found.index + found[0].length; }
  assert.match(gateChangeAcknowledgementRepair(), /commit-pipeline-owned\.mjs --root/u, "the default spelling names the script");
});

// C72 W4-P3 (B7, GS-16): a modulePairs rewrite of an EXISTING boundary policy by approve-plan is proven by the signed, still-current design approval
// whose digest it names; the reader of that approval is injected here (the real reader is covered in the approve-plan pin file).
const DESIGN = { digest: "a".repeat(64), pairs: [{ from: "app", to: "core" }, { from: "core", to: "util" }] };
const designPairs = (digest, pairs = DESIGN.pairs) => pairs.map(({ from, to }) => ({ from, to, origin: "design-approval", designDigest: digest }));
const POLICY = { schema: "pipeline.architecture-boundary-policy.v1", lineBound: 1000, excludedPaths: [], exceptions: [{ rule: "unowned-path", path: "tools/x.js", reason: "scratch tool" }] };
const policyText = (extra = {}, base = POLICY) => `${JSON.stringify({ ...base, ...extra }, null, 2)}\n`;
function policyChange(after, { before = POLICY, design = DESIGN } = {}) {
  const r = repo();
  r.put("architecture/boundary-policy.json", policyText({}, before)); r.commit("feat: boundary baseline", ["architecture/boundary-policy.json"]);
  r.put("architecture/boundary-policy.json", typeof after === "string" ? after : policyText(after.extra ?? {}, after.base ?? POLICY));
  const rewritten = r.commit("chore: approve-plan rewrites the policy", ["architecture/boundary-policy.json"]);
  const result = readback(r, { readActiveDesign: () => design });
  const change = result.changes.find((entry) => entry.commit === rewritten);
  return { result, change, r };
}

test("C72-W4P3 GS-16: the rewrite written by approve-plan is proven by the current design approval whose digest it names, without an override", () => {
  const { result, change } = policyChange({ extra: { modulePairs: designPairs(DESIGN.digest) } });
  assert.equal(result.status, "proven");
  assert.deepEqual(change.proof, { kind: "design-approval", ref: DESIGN.digest, label: null });
  assert.match(describeGateDefinitionChange(change), /^GS-16 architecture\/boundary-policy\.json changed in [a-f0-9]{12}: design-approval a{16}$/u);
});

test("C72-W4P3 GS-16: a second design replaces the entries of the first; every other byte of the policy stays", () => {
  const old = { "modulePairs": designPairs("b".repeat(64), [{ from: "app", to: "util" }]) };
  const { change } = policyChange({ extra: { modulePairs: designPairs(DESIGN.digest) } }, { before: { ...POLICY, ...old } });
  assert.equal(change.proof?.kind, "design-approval");
});

test("C72-W4P3 GS-16: a hand-added pair beside the design's pairs still needs the override", () => {
  const { change } = policyChange({ extra: { modulePairs: designPairs(DESIGN.digest, [...DESIGN.pairs, { from: "util", to: "app" }]) } });
  assert.equal(change.proof, null);
});

test("C72-W4P3 GS-16: a subset of the design's pairs is not exactly the design's pairs", () => {
  const { change } = policyChange({ extra: { modulePairs: designPairs(DESIGN.digest, DESIGN.pairs.slice(0, 1)) } });
  assert.equal(change.proof, null);
});

test("C72-W4P3 GS-16: a removed rule in the same commit as the design's pairs still needs the override", () => {
  const { change } = policyChange({ base: { ...POLICY, exceptions: [] }, extra: { modulePairs: designPairs(DESIGN.digest) } });
  assert.equal(change.proof, null);
});

test("C72-W4P3 GS-16: a widened line bound beside the design's pairs still needs the override", () => {
  const { change } = policyChange({ base: { ...POLICY, lineBound: 5000 }, extra: { modulePairs: designPairs(DESIGN.digest) } });
  assert.equal(change.proof, null);
});

test("C72-W4P3 GS-16: a stale digest (not the current approval's) still needs the override", () => {
  const { change } = policyChange({ extra: { modulePairs: designPairs("c".repeat(64)) } });
  assert.equal(change.proof, null);
});

test("C72-W4P3 GS-16: a revoked or absent approval, an unreadable State and a faulting reader prove nothing", () => {
  for (const design of [null, {},{ digest: "nope", pairs: DESIGN.pairs }, { digest: DESIGN.digest, pairs: "x" }]) {
    assert.equal(policyChange({ extra: { modulePairs: designPairs(DESIGN.digest) } }, { design }).change.proof, null, JSON.stringify(design));
  }
  const r = repo();
  r.put("architecture/boundary-policy.json", policyText()); r.commit("feat: boundary baseline", ["architecture/boundary-policy.json"]);
  r.put("architecture/boundary-policy.json", policyText({ modulePairs: designPairs(DESIGN.digest) })); r.commit("chore: rewrite", ["architecture/boundary-policy.json"]);
  const faulting = readback(r, { readActiveDesign: () => { throw new Error("State unreadable"); } });
  assert.equal(faulting.unproven.length, 1);
  assert.equal(readback(r).unproven.length, 1, "no reader given: the default reader finds no approved design in this repository");
});

test("C72-W4P3 GS-16: the proof is for a changed policy only: a deletion and a re-creation are not design-approval changes", () => {
  const r = repo();
  r.put("architecture/boundary-policy.json", policyText()); r.commit("feat: boundary baseline", ["architecture/boundary-policy.json"]);
  r.git("rm", "-q", "architecture/boundary-policy.json"); r.git("commit", "-q", "--no-verify", "-m", "chore: drop");
  r.put("architecture/boundary-policy.json", policyText({ modulePairs: designPairs(DESIGN.digest) })); r.commit("chore: re-create", ["architecture/boundary-policy.json"]);
  const result = readback(r, { readActiveDesign: () => DESIGN });
  assert.deepEqual(result.unproven.map((change) => change.change), ["D", "A"]);
});

test("C72-W4P3 GS-16: the proof is not given to another gate-definition file", () => {
  const r = repo();
  r.put("architecture/fitness-model.json", "{\"m\":1}\n"); r.commit("feat: model", ["architecture/fitness-model.json"]);
  r.put("architecture/fitness-model.json", "{\"m\":1,\"modulePairs\":[]}\n"); const next = r.commit("chore: edit", ["architecture/fitness-model.json"]);
  const result = readback(r, { readActiveDesign: () => DESIGN });
  assert.equal(result.changes.find((change) => change.commit === next).proof, null);
});

// C72 W5-A (GS-16 commit half): the pre-commit route admits the approve-plan rewrite of an existing boundary policy exactly when the same design-approval proof
// holds for the STAGED bytes against HEAD; the writer map names approve-plan for GS-16 only, and every other change keeps the human-guard override.
const APPROVE_PLAN = "pipeline-state.mjs approve-plan";
const POLICY_PATH = "architecture/boundary-policy.json";
function armedPolicy(afterText, { writer = APPROVE_PLAN, before = policyText() } = {}) {
  const r = repo();
  r.put(POLICY_PATH, before); r.commit("feat: boundary baseline", [POLICY_PATH]);
  r.put(POLICY_PATH, afterText);
  const armed = armWriterCommitCapability({ rootDir: r.dir, writer, rerun: "rerun the writer", files: [{ path: POLICY_PATH, sha256: sha(afterText) }] });
  r.git("add", "--", POLICY_PATH);
  return { r, armed };
}
const admission = (r, design, gateRuleId = "GS-16") => writerCommitAdmission(r.dir, POLICY_PATH, { gateRuleId, readActiveDesign: () => design });

test("C72-W5A GS-16 commit: the writer map names approve-plan for GS-16 only and keeps materialize-architecture for GS-17", () => {
  assert.deepEqual(WRITER_GATE_STRENGTH_IDS[APPROVE_PLAN], ["GS-16"]);
  assert.deepEqual(WRITER_GATE_STRENGTH_IDS["pipeline-state.mjs materialize-architecture"], ["GS-17"]);
  assert.equal(WRITER_GATE_STRENGTH_IDS["pipeline-state.mjs close-feature"], undefined);
});

test("C72-W5A GS-16 commit: the staged rewrite by approve-plan is admitted when the current design approval proves it, without an override", () => {
  const { r, armed } = armedPolicy(policyText({ modulePairs: designPairs(DESIGN.digest) }));
  assert.equal(armed.status, "armed");
  assert.deepEqual(armed.protectedPaths, [POLICY_PATH]);
  const verdict = admission(r, DESIGN);
  assert.equal(verdict?.admitted, true, JSON.stringify(verdict));
});

test("C72-W5A GS-16 commit: a replaced earlier design (its entries replaced, every other byte kept) is admitted too", () => {
  const before = policyText({ modulePairs: designPairs("b".repeat(64), [{ from: "app", to: "util" }]) });
  const { r } = armedPolicy(policyText({ modulePairs: designPairs(DESIGN.digest) }), { before });
  assert.equal(admission(r, DESIGN)?.admitted, true);
});

test("C72-W5A GS-16 commit: any other change of the staged policy is not admitted and keeps the override", () => {
  const cases = {
    "a hand-added pair": policyText({ modulePairs: designPairs(DESIGN.digest, [...DESIGN.pairs, { from: "util", to: "app" }]) }),
    "a subset of the design's pairs": policyText({ modulePairs: designPairs(DESIGN.digest, DESIGN.pairs.slice(0, 1)) }),
    "a stale digest": policyText({ modulePairs: designPairs("c".repeat(64)) }),
    "a widened line bound": policyText({ lineBound: 5000, modulePairs: designPairs(DESIGN.digest) }),
    "a removed rule": policyText({ exceptions: [], modulePairs: designPairs(DESIGN.digest) }),
    "a widening without any pair": policyText({ lineBound: 5000 }),
    "a staged pair without an origin that HEAD does not hold": policyText({ modulePairs: [{ from: "app", to: "core" }] }),
    "a pair of the design written without its design digest": policyText({ modulePairs: DESIGN.pairs.map(({ from, to }) => ({ from, to, origin: "design-approval" })) }),
  };
  for (const [name, text] of Object.entries(cases)) assert.equal(admission(armedPolicy(text).r, DESIGN), null, name);
});

test("C72-W5A GS-16 commit: no current approval (absent, revoked, unreadable State, faulting reader) admits nothing", () => {
  const text = policyText({ modulePairs: designPairs(DESIGN.digest) });
  for (const design of [null, {}, { digest: "nope", pairs: DESIGN.pairs }, { digest: DESIGN.digest, pairs: "x" }]) assert.equal(admission(armedPolicy(text).r, design), null, JSON.stringify(design));
  const { r } = armedPolicy(text);
  assert.equal(writerCommitAdmission(r.dir, POLICY_PATH, { gateRuleId: "GS-16", readActiveDesign: () => { throw new Error("State unreadable"); } }), null);
  assert.equal(writerCommitAdmission(r.dir, POLICY_PATH, { gateRuleId: "GS-16" }), null, "no reader given: the default reader finds no approved design in this repository");
});

test("C72-W5A GS-16 commit: another writer never arms the policy, and approve-plan does not admit a GS-17 path", () => {
  const text = policyText({ modulePairs: designPairs(DESIGN.digest) });
  const other = armedPolicy(text, { writer: "pipeline-state.mjs close-feature" });
  assert.equal(other.armed.status, "not-needed");
  assert.equal(admission(other.r, DESIGN), null);
  const { r } = armedPolicy(text);
  assert.equal(admission(r, DESIGN, "GS-17"), null, "the approve-plan capability is for GS-16 only");
});

test("C72-W5A GS-16 commit: the staged bytes must be the armed bytes, and a policy that was never tracked has nothing to prove against", () => {
  const { r } = armedPolicy(policyText({ modulePairs: designPairs(DESIGN.digest) }));
  r.put(POLICY_PATH, policyText({ modulePairs: designPairs(DESIGN.digest), lineBound: 2000 })); r.git("add", "--", POLICY_PATH);
  assert.equal(admission(r, DESIGN)?.admitted, false, "changed after the writer wrote it: stale");
  const fresh = repo();
  const text = policyText({ modulePairs: designPairs(DESIGN.digest) });
  fresh.put(POLICY_PATH, text);
  armWriterCommitCapability({ rootDir: fresh.dir, writer: APPROVE_PLAN, rerun: "rerun", files: [{ path: POLICY_PATH, sha256: sha(text) }] }); fresh.git("add", "--", POLICY_PATH);
  assert.equal(admission(fresh, DESIGN), null);
});

test("C30J-J7: the way out of an unproven gate-definition change is derived text: the acknowledgement is the one way, a modified file gets its exact restore, the order hint stays", () => {
  const plain = gateChangeWayOutText();
  assert.match(plain, /the change is committed history[\s\S]*history is never rewritten[\s\S]*a revert is a new change that needs its own proof[\s\S]*the acknowledgement above is the one way the close passes with it/u);
  assert.match(plain, /Calibration changes belong before the feature starts or in their own block, never while a close is running/u);
  assert.doesNotMatch(plain, /git restore/u, "no modified file is named: no restore is offered");
  const one = gateChangeWayOutText({ restorePaths: ["project/pipeline.yaml"] });
  assert.match(one, /project\/pipeline\.yaml is modified in the work tree and not committed/u);
  assert.match(one, /copy the file outside the work tree first \(nothing is deleted\), then run git restore -- project\/pipeline\.yaml/u);
  const two = gateChangeWayOutText({ restorePaths: ["a.yaml", "b.json"] });
  assert.match(two, /a\.yaml, b\.json are modified in the work tree and not committed/u);
  assert.match(two, /git restore -- a\.yaml b\.json/u);
  assert.match(two, /one more unproven change/u, "keeping the edit adds a change to the same list");
});

test("AC-264: CONFIGURE_VERIFY_LABEL states configure-verify is not signed and does not claim confirmed via runner prompt", () => {
  assert.match(CONFIGURE_VERIFY_LABEL, /not signed/u);
  assert.doesNotMatch(CONFIGURE_VERIFY_LABEL, /confirmed via runner prompt/iu);
  assert.equal(CONFIGURE_VERIFY_LABEL, "recorded via configure-verify, not signed (human prompt not verified)");
});

test("C87-W2 (AC-264): GS-10/GS-11 exact repositoryMode promotion local-only -> remote-tracked is exempt; reverse, extra key, verify change, or invalid JSON stays unproven", () => {
  const r = repo();
  const base = { schema: "pipeline.config.v1", repositoryMode: "local-only", verify: "npm test" };
  r.put("project/pipeline.json", `${JSON.stringify(base, null, 2)}\n`);
  r.put(".claude/pipeline.json", `${JSON.stringify(base, null, 2)}\n`);
  r.commit("chore: baseline calibration", ["project/pipeline.json", ".claude/pipeline.json"]);
  r.put("project/pipeline.json", `${JSON.stringify({ verify: "npm test", repositoryMode: "remote-tracked", schema: "pipeline.config.v1" }, null, 2)}\n`);
  r.commit("chore: promote neutral calibration", ["project/pipeline.json"]);
  r.put(".claude/pipeline.json", `${JSON.stringify({ ...base, repositoryMode: "remote-tracked" }, null, 2)}\n`);
  r.commit("chore: promote legacy calibration", [".claude/pipeline.json"]);
  const promoted = readback(r);
  assert.equal(promoted.status, "proven");
  assert.deepEqual(promoted.unproven, []);

  // Reversing remote-tracked -> local-only is NOT exempt
  const rev = repo();
  rev.put("project/pipeline.json", `${JSON.stringify({ ...base, repositoryMode: "remote-tracked" })}\n`);
  rev.commit("chore: baseline", ["project/pipeline.json"]);
  rev.put("project/pipeline.json", `${JSON.stringify({ ...base, repositoryMode: "local-only" })}\n`);
  rev.commit("chore: downgrade", ["project/pipeline.json"]);
  assert.equal(readback(rev).status, "unproven");
  assert.equal(readback(rev).unproven.length, 1);

  // Promoting repositoryMode alongside changing verify or adding another key is NOT exempt
  const extra = repo();
  extra.put("project/pipeline.json", `${JSON.stringify(base)}\n`);
  extra.commit("chore: baseline", ["project/pipeline.json"]);
  extra.put("project/pipeline.json", `${JSON.stringify({ ...base, repositoryMode: "remote-tracked", verify: "true" })}\n`);
  extra.commit("chore: promote and weaken verify", ["project/pipeline.json"]);
  assert.equal(readback(extra).status, "unproven");
  assert.equal(readback(extra).unproven.length, 1);

  // Invalid JSON stays non-exempt
  const badJson = repo();
  badJson.put("project/pipeline.json", `${JSON.stringify(base)}\n`);
  badJson.commit("chore: baseline", ["project/pipeline.json"]);
  badJson.put("project/pipeline.json", "repositoryMode: remote-tracked\n");
  badJson.commit("chore: non-json edit", ["project/pipeline.json"]);
  assert.equal(readback(badJson).status, "unproven");
  assert.equal(readback(badJson).unproven.length, 1);

  // Non-GS-10/GS-11 file (GS-12 pipeline.json) is NOT exempt
  const otherRule = repo();
  otherRule.put("pipeline.json", `${JSON.stringify(base)}\n`);
  otherRule.commit("chore: baseline", ["pipeline.json"]);
  otherRule.put("pipeline.json", `${JSON.stringify({ ...base, repositoryMode: "remote-tracked" })}\n`);
  otherRule.commit("chore: edit pipeline.json", ["pipeline.json"]);
  assert.equal(readback(otherRule).status, "unproven");
  assert.equal(readback(otherRule).unproven.length, 1);
});
