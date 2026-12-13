// SPDX-License-Identifier: SUL-1.0
/**
 * C70 N (T1 S1; AC-264, PRD and Spec unchanged): real-git cases of authorizeAcceptedCandidateFollowUp.
 *
 * Every case builds a temporary repository (removed afterwards). The admitted shapes model the commits the one-shot close and its evidence follow-up produce
 * (state file, lifecycle, result, evidence, audit bundle of the candidate, handover, open-minor item, `.gitleaksignore` evidence append, then a `proofs/` commit).
 * Each refusal is the admitted shape with exactly ONE condition changed and asserts the exact typed code, so a fixture refused for the wrong reason fails.
 * Entries are staged with `update-index --cacheinfo`, so modes (100755, symlink) do not depend on the file system.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";
import { authorizeAcceptedCandidateFollowUp } from "./accepted-candidate-follow-up.mjs";
import { canonicalJson } from "./critic-packet-preflight-read.mjs";
import { applyAcceptanceSection, renderAcceptanceSection } from "./close-acceptance-record.mjs";

const sha = (text) => createHash("sha256").update(Buffer.from(text)).digest("hex");

const F = "feat-one";
const P = "ACCEPTED-FOLLOWUP-";
const ENV = { PATH: process.env.PATH ?? "", LANG: "C", LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (root, args, input) => {
  const out = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", env: ENV, input, maxBuffer: 1 << 26 });
  assert.equal(out.status, 0, `git ${args.join(" ")}: ${out.stderr}`);
  return out.stdout.trim();
};
const IGNORE = (path) => `content-v1:${"a".repeat(64)}:${path}:generic-api-key:1:1\n`;

/** One commit: `put` maps a path to text, a Buffer or { content, mode }; `del` lists paths to remove. Nothing touches the work tree. */
function commit(root, { put = {}, del = [], message = "chore: step" }) {
  for (const [path, value] of Object.entries(put)) {
    const { content, mode } = typeof value === "string" || Buffer.isBuffer(value) ? { content: value, mode: "100644" } : value;
    git(root, ["update-index", "--add", "--cacheinfo", `${mode},${git(root, ["hash-object", "-w", "--stdin"], content)},${path}`]);
  }
  for (const path of del) git(root, ["update-index", "--force-remove", "--", path]);
  git(root, ["commit", "-q", "--allow-empty", "-m", message]);
  return git(root, ["rev-parse", "HEAD"]);
}

/** B0, then the accepted candidate A (the repository state at the acceptance stop). */
function withRepo(body, handover = "docs/state.md", extra = {}) {
  const root = mkdtempSync(join(tmpdir(), "acfu-"));
  try {
    git(root, ["init", "-q", "-b", "main"]);
    const B0 = commit(root, { put: { "README.md": "init\n" }, message: "chore: init" });
    const A = commit(root, { message: "feat: candidate", put: {
      "project/pipeline.json": `${JSON.stringify({ handover })}\n`, "project/pipeline-state.json": "{}\n", "project/push-threat-model.md": "# Threat model\n",
      "docs/state.md": "state\n", "docs/other.md": "other\n", "src/app.mjs": "export const a = 1;\n", ".gitleaksignore": IGNORE(`specs/${F}/evidence/seed.json`),
      [`specs/${F}/spec.md`]: "spec\n", [`specs/${F}/prd.md`]: "prd\n", [`specs/${F}/plan.md`]: "plan\n", [`specs/${F}/lifecycle.json`]: JSON.stringify({ feature: { id: F } }),
      [`specs/${F}/result.md`]: "result\n", [`specs/${F}/evidence/seed.json`]: "{}\n", "specs/feat-two/evidence/other.json": "{}\n", ...extra } });
    return body({ root, A, B0, tree: git(root, ["rev-parse", `${A}^{tree}`]) });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

/** The one-shot close commit shape (chore(close): close feature F) on top of A. */
function closeSpec({ A, tree }) {
  const bundle = `audit-bundles/${F}/${A}`;
  return { message: `chore(close): close feature ${F}`, put: {
    "project/pipeline-state.json": '{"closedFeatures":[]}\n', "docs/state.md": "state closed\n",
    [`specs/${F}/lifecycle.json`]: JSON.stringify({ feature: { id: F }, state: "completed" }), [`specs/${F}/result.md`]: "result closed\n",
    [`specs/${F}/evidence/verify-candidate.json`]: "{}\n", [`specs/${F}/evidence/acceptance-signature-request.json`]: "{}\n", [`specs/${F}/evidence/acceptance-signature-proof.json`]: "{}\n",
    [`${bundle}/manifest.json`]: JSON.stringify({ bundleId: F, candidate: { commit: A, tree } }), [`${bundle}/README.md`]: "bundle\n", [`${bundle}/artifacts/001-spec`]: "spec\n",
    "backlog/items/2026-11-28-open-minor-example.md": "item\n",
    ".gitleaksignore": IGNORE(`specs/${F}/evidence/seed.json`) + IGNORE(`specs/${F}/evidence/verify-candidate.json`) } };
}
const proofsSpec = ({ A }) => ({ message: "chore(evidence): audit proofs", put: { [`audit-bundles/${F}/${A}/proofs/001-push.json`]: "{}\n", [`audit-bundles/${F}/${A}/proofs/follow-up.json`]: "{}\n" } });
const withPut = (spec, put) => ({ ...spec, put: { ...spec.put, ...put } });

/** Runs `build(ctx)` (returns the head oid, or { head, args }) and asks the predicate. */
function ask(build, handover, extra) {
  return withRepo((ctx) => {
    const built = build({ ...ctx, commit: (spec) => commit(ctx.root, spec) });
    const { head, args = {} } = typeof built === "string" ? { head: built } : built;
    return authorizeAcceptedCandidateFollowUp({ root: ctx.root, featureId: F, acceptedCommit: ctx.A, deliveryTip: head, remoteTip: null, ...args });
  }, handover, extra);
}
const refuses = (code, result, offending) => {
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, `${P}${code}`, JSON.stringify(result));
  assert.equal(typeof result.reason, "string");
  if (offending !== undefined) assert.deepEqual(result.offending, offending);
};

test("admits the one-shot close commit followed by the proofs commit", () => {
  const result = ask((c) => { c.commit(closeSpec(c)); return { head: c.commit(proofsSpec(c)), args: { remoteTip: c.B0 } }; });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.rule, "close-own-paths.v1");
  assert.equal(result.commits.length, 2);
  assert.deepEqual(result.pendingChecks, ["final-verification", "secret-scan"]);
});

test("admits one commit, three commits, an absent remote tip and a remote tip equal to the candidate", () => {
  assert.equal(ask((c) => c.commit(closeSpec(c))).ok, true);
  assert.equal(ask((c) => { c.commit(closeSpec(c)); c.commit({ ...proofsSpec(c), message: "chore: p1" }); return c.commit({ message: "chore: p2", put: { [`specs/${F}/evidence/n.json`]: "{}\n" } }); }).commits.length, 3);
  assert.equal(ask((c) => ({ head: c.commit(closeSpec(c)), args: { remoteTip: c.A } })).ok, true);
  assert.equal(ask((c) => ({ head: c.commit(closeSpec(c)), args: { remoteTip: undefined } })).ok, true);
});

test("admits exactly 1 MiB and refuses 1 MiB plus one byte", () => {
  const big = (size) => (c) => c.commit({ put: { [`specs/${F}/evidence/big.bin`]: Buffer.alloc(size, 97) } });
  assert.equal(ask(big(1_048_576)).ok, true);
  refuses("FILE-TOO-LARGE", ask(big(1_048_577)), [`specs/${F}/evidence/big.bin`]);
});

test("refuses malformed input", () => {
  withRepo(({ root, A }) => {
    const base = { root, featureId: F, acceptedCommit: A, deliveryTip: A, remoteTip: null };
    for (const bad of [{ root: "" }, { featureId: "../x" }, { acceptedCommit: "abc" }, { deliveryTip: "HEAD" }, { remoteTip: "nope" }]) refuses("INPUT-INVALID", authorizeAcceptedCandidateFollowUp({ ...base, ...bad }));
  });
});

const ev = (name, value = "{}\n") => ({ [`specs/${F}/evidence/${name}`]: value });
const one = (put) => (c) => c.commit({ put });
const SYNTHETIC_PEM_HEADER = ['-----BEGIN', 'OPENSSH PRIVATE KEY-----'].join(' ');
const refusals = [
  ["a commit that is not a descendant of the accepted commit", "ACCEPTED-NOT-ANCESTOR", (c) => ({ head: c.commit(closeSpec(c)), args: { acceptedCommit: git(c.root, ["commit-tree", c.tree, "-p", c.A, "-m", "side"]) } })],
  ["a merge commit in the range", "NOT-LINEAR", (c) => {
    const side = git(c.root, ["commit-tree", c.tree, "-p", c.A, "-m", "side"]); const h1 = c.commit(closeSpec(c));
    const merge = git(c.root, ["commit-tree", git(c.root, ["rev-parse", `${h1}^{tree}`]), "-p", h1, "-p", side, "-m", "merge"]);
    git(c.root, ["update-ref", "refs/heads/main", merge]); return merge; }],
  ["four commits", "COMMIT-COUNT", (c) => { c.commit(closeSpec(c)); for (const n of ["a", "b"]) c.commit({ put: ev(`${n}.json`) }); return c.commit({ put: ev("c.json") }); }],
  ["no commit at all after the accepted one", "COMMIT-COUNT", (c) => c.A],
  ["a pushed commit that is not the delivery tip", "TIP-MISMATCH", (c) => { const h1 = c.commit(closeSpec(c)); return { head: c.commit(proofsSpec(c)), args: { deliveryTip: h1, pushedCommit: git(c.root, ["rev-parse", "HEAD"]) } }; }],
  ["a remote tip that is ahead of the accepted commit", "REMOTE-NOT-ANCESTOR", (c) => { const h1 = c.commit(closeSpec(c)); return { head: c.commit(proofsSpec(c)), args: { remoteTip: h1 } }; }],
  ["a deleted evidence file", "CHANGE-KIND", (c) => c.commit({ del: [`specs/${F}/evidence/seed.json`] }), [`specs/${F}/evidence/seed.json`]],
  ["a renamed evidence file (delete plus add under --no-renames)", "CHANGE-KIND", (c) => c.commit({ del: [`specs/${F}/evidence/seed.json`], put: ev("renamed.json") }), [`specs/${F}/evidence/seed.json`]],
  ["an executable evidence file", "FILE-MODE", one(ev("run.sh", { content: "x\n", mode: "100755" })), [`specs/${F}/evidence/run.sh`]],
  ["a symbolic link in the evidence", "FILE-MODE", one(ev("link", { content: "../../../src/app.mjs", mode: "120000" })), [`specs/${F}/evidence/link`]],
  ["a private-key block", "PRIVATE-KEY", one(ev("key.txt", `${SYNTHETIC_PEM_HEADER}\nx\n`)), [`specs/${F}/evidence/key.txt`]],
  ["the spec", "PATH-NOT-CLOSE-OWN", one({ [`specs/${F}/spec.md`]: "changed\n" }), [`specs/${F}/spec.md`]],
  ["the PRD", "PATH-NOT-CLOSE-OWN", one({ [`specs/${F}/prd.md`]: "changed\n" }), [`specs/${F}/prd.md`]],
  ["the plan", "PATH-NOT-CLOSE-OWN", one({ [`specs/${F}/plan.md`]: "changed\n" }), [`specs/${F}/plan.md`]],
  ["a source file", "PATH-NOT-CLOSE-OWN", one({ "src/app.mjs": "export const a = 2;\n" }), ["src/app.mjs"]],
  ["another feature's evidence", "PATH-NOT-CLOSE-OWN", one({ "specs/feat-two/evidence/other.json": "[]\n" }), ["specs/feat-two/evidence/other.json"]],
  ["a document other than the calibrated handover", "PATH-NOT-CLOSE-OWN", one({ "docs/other.md": "changed\n" }), ["docs/other.md"]],
  ["the threat model", "PATH-NOT-CLOSE-OWN", one({ "project/push-threat-model.md": "# Changed\n" }), ["project/push-threat-model.md"]],
  ["the calibration", "PATH-NOT-CLOSE-OWN", one({ "project/pipeline.json": '{"handover":"src/app.mjs"}\n' }), ["project/pipeline.json"]],
  ["a root evidence record", "PATH-NOT-CLOSE-OWN", one({ "evidence/record.json": "{}\n" }), ["evidence/record.json"]],
  ["a backlog item that is no open-minor item", "PATH-NOT-CLOSE-OWN", one({ "backlog/items/2026-11-28-other.md": "x\n" }), ["backlog/items/2026-11-28-other.md"]],
  ["a path hidden behind a bad middle commit that a later commit deletes", "PATH-NOT-CLOSE-OWN", (c) => { c.commit({ put: { "src/hidden.mjs": "x\n" } }); return c.commit({ del: ["src/hidden.mjs"] }); }, ["src/hidden.mjs"]],
  ["an audit bundle of another candidate", "BUNDLE-NOT-ACCEPTED-CANDIDATE", (c) => c.commit({ put: { [`audit-bundles/${F}/${"b".repeat(40)}/manifest.json`]: "{}\n" } })],
  ["a bundle whose manifest names another candidate", "BUNDLE-NOT-ACCEPTED-CANDIDATE", (c) => c.commit({ put: { [`audit-bundles/${F}/${c.A}/manifest.json`]: JSON.stringify({ bundleId: F, candidate: { commit: "c".repeat(40) } }) } })],
  ["a bundle of another feature", "PATH-NOT-CLOSE-OWN", (c) => c.commit({ put: { [`audit-bundles/feat-two/${c.A}/manifest.json`]: "{}\n" } })],
  ["a .gitleaksignore entry for a source path", "GITLEAKS-IGNORE-NOT-EVIDENCE", one({ ".gitleaksignore": IGNORE(`specs/${F}/evidence/seed.json`) + IGNORE("src/app.mjs") }), [".gitleaksignore"]],
  ["a .gitleaksignore entry that rewrites an earlier one", "GITLEAKS-IGNORE-NOT-EVIDENCE", one({ ".gitleaksignore": IGNORE(`specs/${F}/evidence/other.json`) }), [".gitleaksignore"]],
  ["a Critic export no consumed receipt vouches for", "CRITIC-EXPORT-UNBOUND", (c) => c.commit({ put: Object.fromEntries(["index.json", "receipt.json", "report.md"].map((name) => [`specs/${F}/evidence/critic/${"d".repeat(32)}/${name}`, "x\n"])) })],
  ["a state file the accepted commit does not have", "PATH-NOT-CLOSE-OWN", one({ ".claude/pipeline-state.json": "{}\n" }), [".claude/pipeline-state.json"]],
  ["a calibration change", "PATH-NOT-CLOSE-OWN", one({ ".claude/pipeline.json": "{}\n" }), [".claude/pipeline.json"]],
  ["an injected git that fails", "UNREADABLE", (c) => ({ head: c.commit(closeSpec(c)), args: { git: () => ({ status: 128, stdout: Buffer.alloc(0) }) } })],
];
for (const [name, code, build, offending] of refusals) test(`refuses ${name}`, () => refuses(code, ask(build), offending));

test("the calibrated handover is read at the accepted commit, and only an administration document counts", () => {
  assert.equal(ask(one({ "docs/handover.md": "x\n" }), "docs/handover.md").ok, true);
  refuses("PATH-NOT-CLOSE-OWN", ask(one({ "HANDOVER.md": "x\n" }), "HANDOVER.md"), ["HANDOVER.md"]);
  refuses("PATH-NOT-CLOSE-OWN", ask(one({ [`specs/${F}/spec.md`]: "changed\n" }), `specs/${F}/spec.md`), [`specs/${F}/spec.md`]);
  refuses("PATH-NOT-CLOSE-OWN", ask(one({ "docs/adr/0001-x.md": "x\n" }), "docs/adr/0001-x.md"), ["docs/adr/0001-x.md"]);
  refuses("PATH-NOT-CLOSE-OWN", ask(one({ "src/app.mjs": "export const a = 2;\n" }), "src/app.mjs"), ["src/app.mjs"]);
  // a calibration written AFTER the accepted commit does not move the handover: docs/other.md stays refused although the new calibration names it
  refuses("PATH-NOT-CLOSE-OWN", ask((c) => c.commit({ put: { "project/pipeline.json": '{"handover":"docs/other.md"}\n', "docs/other.md": "y\n" } })), ["docs/other.md"]);
});

/** A Critic export (index, receipt, report) whose receipt a fake store vouches for. */
function criticExport(c, packetId = "e".repeat(32)) {
  const receipt = { packetId, candidate: { commit: c.A, tree: c.tree }, reviewPass: 1, findingCount: 0 };
  const receiptText = canonicalJson(receipt); const report = "# report\n"; const dir = `specs/${F}/evidence/critic/${packetId}`;
  const index = { schema: "pipeline.session-critic-evidence-index.v1", packetId, receiptSha256: sha(receiptText), reportSha256: sha(report), candidate: receipt.candidate, reviewPass: 1, findingCount: 0 };
  return { args: { readReceipt: () => ({ receipt }) }, put: { [`${dir}/index.json`]: JSON.stringify(index), [`${dir}/receipt.json`]: receiptText, [`${dir}/report.md`]: report } };
}

test("a Critic export is admitted only through its consumed receipt, added, and never next to a lineage file", () => {
  const exported = (c) => { const e = criticExport(c); return { head: c.commit({ put: e.put }), args: e.args }; };
  assert.equal(ask(exported).ok, true);
  assert.equal(ask((c) => { const e = criticExport(c); return { head: c.commit(withPut({ put: e.put }, { "project/pipeline-state.json": "{}\n" })), args: e.args }; }).ok, true);
  refuses("CRITIC-EXPORT-UNBOUND", ask((c) => { const e = criticExport(c); return { head: c.commit({ put: { ...e.put, [`specs/${F}/evidence/critic-lineage-${"f".repeat(64)}.json`]: "{}\n" } }), args: e.args }; }));
  refuses("CRITIC-EXPORT-UNBOUND", ask((c) => { const e = criticExport(c); return { head: c.commit({ put: { ...e.put, [`specs/${F}/evidence/critic/${"e".repeat(32)}/report.md`]: "# forged\n" } }), args: e.args }; }));
  refuses("CRITIC-EXPORT-UNBOUND", ask((c) => { const e = criticExport(c); delete e.put[`specs/${F}/evidence/critic/${"e".repeat(32)}/index.json`]; return { head: c.commit({ put: e.put }), args: e.args }; }));
});

// C70 U (T1 S2a): the acceptance record is admitted only when the record the close wrote parses, names A (commit and tree) and the signed intent, and is byte-identical at H.
const INTENT = "9".repeat(64);
const OPEN_CHECK = "any manual or real-device check of the product, which this close does not run";
const SEEDED = "# Acceptance\n\nPlan-time notes.\n";
const EVIDENCE_RECORD = `specs/${F}/evidence/human-acceptance.md`;
const FEATURE_RECORD = `specs/${F}/acceptance.md`;
/** The bytes the close writes (renderAcceptanceSection + applyAcceptanceSection of close-acceptance-record.mjs); `before` is the file as the accepted commit holds it. */
function acceptanceText(c, { candidate = c.A, basis = "signature", intent = INTENT, before, criticDisposition = null } = {}) {
  const authority = basis === "signature" ? { keyReference: "po-key", intentSha256: intent, proofSha256: "8".repeat(64) } : undefined;
  return applyAcceptanceSection(before, renderAcceptanceSection({ candidate, answer: "yes, I accept", openChecks: [OPEN_CHECK], basis, authority, criticDisposition }));
}
const DISPOSITION = { schema: "pipeline.close-critic-disposition.v1", packetId: "a".repeat(32), criticReceiptSha256: "b".repeat(64), route: "caller-authored", independence: "none", reason: "no-source-return", reviewPass: true, openFindings: 0 };
const signedIntent = (c, over = {}) => ({ sha256: over.sha256 ?? INTENT, candidate: { commit: over.commit ?? c.A, tree: over.tree ?? c.tree } });
const recordAt = (path, text, intent = {}) => (c) => ({ head: c.commit({ put: { [path]: typeof text === "function" ? text(c) : text } }), args: { signedIntent: signedIntent(c, intent) } });
const seeded = { [FEATURE_RECORD]: SEEDED };

test("an acceptance record is admitted through the evidence file, the registered file, the registered path of the lifecycle, and with CRLF line endings", () => {
  const two = ask((c) => { c.commit(withPut(closeSpec(c), { [EVIDENCE_RECORD]: acceptanceText(c) })); return { head: c.commit(proofsSpec(c)), args: { signedIntent: signedIntent(c), remoteTip: c.B0 } }; });
  assert.equal(two.ok, true, JSON.stringify(two));
  assert.ok(two.commits[0].paths.includes(EVIDENCE_RECORD));
  const modified = ask(recordAt(FEATURE_RECORD, (c) => acceptanceText(c, { before: SEEDED })), undefined, seeded);
  assert.equal(modified.ok, true, JSON.stringify(modified));
  const crlf = "# Acceptance\r\n\r\nPlan-time notes.\r\n";
  assert.equal(ask(recordAt(FEATURE_RECORD, (c) => acceptanceText(c, { before: crlf })), undefined, { [FEATURE_RECORD]: crlf }).ok, true);
  const registered = `specs/${F}/notes/accept.md`;
  const lifecycle = { [`specs/${F}/lifecycle.json`]: JSON.stringify({ feature: { id: F }, artifacts: [{ class: "acceptance", path: registered }] }) };
  assert.equal(ask(recordAt(registered, (c) => acceptanceText(c)), undefined, lifecycle).ok, true);
  // a record that names a reduced Critic disposition (the line the writer adds for it) is still what the close wrote
  assert.equal(ask(recordAt(EVIDENCE_RECORD, (c) => acceptanceText(c, { criticDisposition: DISPOSITION }))).ok, true);
});

const recordRefusals = [
  ["a record naming another candidate", "ACCEPTANCE-RECORD-OTHER-CANDIDATE", recordAt(EVIDENCE_RECORD, (c) => acceptanceText(c, { candidate: "b".repeat(40) })), [EVIDENCE_RECORD]],
  ["a signed intent naming another commit", "ACCEPTANCE-RECORD-OTHER-CANDIDATE", recordAt(EVIDENCE_RECORD, (c) => acceptanceText(c), { commit: "b".repeat(40) })],
  ["a signed intent naming another tree", "ACCEPTANCE-RECORD-OTHER-TREE", recordAt(EVIDENCE_RECORD, (c) => acceptanceText(c), { tree: "c".repeat(40) })],
  ["a record when no signed intent is supplied", "ACCEPTANCE-RECORD-INTENT-MISSING", (c) => ({ head: c.commit({ put: { [EVIDENCE_RECORD]: acceptanceText(c) } }) }), [EVIDENCE_RECORD]],
  ["a record that names no intent (a chat attribution record)", "ACCEPTANCE-RECORD-INTENT-MISSING", recordAt(EVIDENCE_RECORD, (c) => acceptanceText(c, { basis: "attribution" })), [EVIDENCE_RECORD]],
  ["a record naming another intent", "ACCEPTANCE-RECORD-INTENT-MISMATCH", recordAt(EVIDENCE_RECORD, (c) => acceptanceText(c, { intent: "7".repeat(64) })), [EVIDENCE_RECORD]],
  ["a record that does not parse (evidence file)", "ACCEPTANCE-RECORD-UNPARSEABLE", recordAt(EVIDENCE_RECORD, "record\n"), [EVIDENCE_RECORD]],
  ["a record that does not parse (acceptance file)", "ACCEPTANCE-RECORD-UNPARSEABLE", recordAt(FEATURE_RECORD, "record\n"), [FEATURE_RECORD]],
  ["a record that a later commit rewrites", "ACCEPTANCE-RECORD-CHANGED", (c) => { c.commit({ put: { [EVIDENCE_RECORD]: acceptanceText(c) } }); return { head: c.commit({ put: { [EVIDENCE_RECORD]: `${acceptanceText(c)}more\n` } }), args: { signedIntent: signedIntent(c) } }; }, [EVIDENCE_RECORD]],
  ["a record with a line the close does not write inside its section", "ACCEPTANCE-RECORD-CHANGED", recordAt(EVIDENCE_RECORD, (c) => acceptanceText(c).replace("- Open checks:", "- Note: x\n- Open checks:")), [EVIDENCE_RECORD]],
  ["a record file with text outside the section that the accepted commit did not hold", "ACCEPTANCE-RECORD-CHANGED", recordAt(FEATURE_RECORD, (c) => `${acceptanceText(c, { before: SEEDED })}trailing\n`), [FEATURE_RECORD]],
  ["a new record file with text the close does not write around the section", "ACCEPTANCE-RECORD-CHANGED", recordAt(EVIDENCE_RECORD, (c) => `hidden\n${acceptanceText(c)}`), [EVIDENCE_RECORD]],
  ["a malformed signed intent", "INPUT-INVALID", (c) => ({ head: c.commit({ put: { [EVIDENCE_RECORD]: acceptanceText(c) } }), args: { signedIntent: { sha256: "nope", candidate: {} } } })],
];
for (const [name, code, build, offending] of recordRefusals) test(`refuses ${name}`, () => refuses(code, ask(build, undefined, seeded), offending));

test("the registered acceptance path of the lifecycle is admitted only inside the feature", () => {
  const lifecycle = { [`specs/${F}/lifecycle.json`]: JSON.stringify({ feature: { id: F }, artifacts: [{ class: "acceptance", path: "src/app.mjs" }] }) };
  refuses("PATH-NOT-CLOSE-OWN", ask(recordAt("src/app.mjs", (c) => acceptanceText(c, { before: "export const a = 1;\n" })), undefined, lifecycle), ["src/app.mjs"]);
});

const miniReadme = (featureId, commit, disposition = "skipped-mini-low-risk") => [
  `# Mini Close Summary: ${featureId}`,
  "",
  `- Feature ID: \`${featureId}\``,
  "- Profile: `mini`",
  `- Candidate commit: \`${commit}\``,
  `- Critic disposition: \`${disposition}\``,
  "- Architecture impact: `no-architecture-impact`",
  "",
].join("\n");

test("C102-W1 (C101-F): admits lightweight mini audit bundle README without manifest.json and refuses tampered or extra files", () => {
  for (const disposition of ["skipped-mini-low-risk", "waived-by-po-mini"]) {
    const res = ask((c) => c.commit({ put: { [`audit-bundles/${F}/${c.A}/README.md`]: miniReadme(F, c.A, disposition) } }));
    assert.equal(res.ok, true, JSON.stringify(res));
  }
  let aOid = "";
  const askTrack = (fn) => ask((c) => { aOid = c.A; return fn(c); });
  refuses("BUNDLE-NOT-ACCEPTED-CANDIDATE", askTrack((c) => c.commit({ put: { [`audit-bundles/${F}/${c.A}/README.md`]: miniReadme("other-feat", c.A) } })), [`audit-bundles/${F}/${aOid}/README.md`]);
  refuses("BUNDLE-NOT-ACCEPTED-CANDIDATE", askTrack((c) => c.commit({ put: { [`audit-bundles/${F}/${c.A}/README.md`]: miniReadme(F, "b".repeat(40)) } })), [`audit-bundles/${F}/${aOid}/README.md`]);
  refuses("BUNDLE-NOT-ACCEPTED-CANDIDATE", askTrack((c) => c.commit({ put: { [`audit-bundles/${F}/${c.A}/README.md`]: miniReadme(F, c.A).replace("- Profile: `mini`\n", "") } })), [`audit-bundles/${F}/${aOid}/README.md`]);
  refuses("BUNDLE-NOT-ACCEPTED-CANDIDATE", askTrack((c) => c.commit({ put: { [`audit-bundles/${F}/${c.A}/README.md`]: miniReadme(F, c.A, "reviewed") } })), [`audit-bundles/${F}/${aOid}/README.md`]);
  refuses("BUNDLE-NOT-ACCEPTED-CANDIDATE", askTrack((c) => c.commit({ put: { [`audit-bundles/${F}/${c.A}/README.md`]: miniReadme(F, c.A), [`audit-bundles/${F}/${c.A}/extra.json`]: "{}\n" } })), [`audit-bundles/${F}/${aOid}/extra.json`]);
  refuses("BUNDLE-NOT-ACCEPTED-CANDIDATE", askTrack((c) => c.commit({ put: { [`audit-bundles/${F}/${c.A}/README.md`]: miniReadme(F, c.A), [`audit-bundles/${F}/${c.A}/manifest.json`]: "{}\n" } })), [`audit-bundles/${F}/${aOid}/README.md`]);
  refuses("BUNDLE-NOT-ACCEPTED-CANDIDATE", ask((c) => c.commit({ put: { [`audit-bundles/${F}/${"b".repeat(40)}/README.md`]: miniReadme(F, "b".repeat(40)) } })), [`audit-bundles/${F}/${"b".repeat(40)}/README.md`]);
  refuses("PATH-NOT-CLOSE-OWN", askTrack((c) => c.commit({ put: { [`audit-bundles/feat-two/${c.A}/README.md`]: miniReadme("feat-two", c.A) } })), [`audit-bundles/feat-two/${aOid}/README.md`]);
});

test("C102-W1: admits append-only telemetry/costs.md and refuses non-append modification or private keys", () => {
  const header = "| session | cost |\n| --- | --- |\n";
  const row1 = "| s1 | 0.10 |\n";
  const row2 = "| s2 | 0.20 |\n";
  assert.equal(ask(one({ "telemetry/costs.md": header + row1 })).ok, true);
  assert.equal(ask(one({ "telemetry/costs.md": header + row1 + row2 }), undefined, { "telemetry/costs.md": header + row1 }).ok, true);
  refuses("PATH-NOT-CLOSE-OWN", ask(one({ "telemetry/costs.md": header + "| s1 | 9.99 |\n" }), undefined, { "telemetry/costs.md": header + row1 }), ["telemetry/costs.md"]);
  refuses("PATH-NOT-CLOSE-OWN", ask(one({ "telemetry/costs.md": header }), undefined, { "telemetry/costs.md": header + row1 }), ["telemetry/costs.md"]);
  refuses("PRIVATE-KEY", ask(one({ "telemetry/costs.md": `${header}${SYNTHETIC_PEM_HEADER}\n` })), ["telemetry/costs.md"]);
});
