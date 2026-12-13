// SPDX-License-Identifier: SUL-1.0
/**
 * Q3 / AC-108: every human approval a gate consumed must be provable back to the human. These cases build a
 * REAL git repository, a REAL Ed25519 key pair and the exact record chain `approve-push` writes (subject ->
 * action -> intent -> detached proof -> private store entry plus consumption marker), then ask the read-only
 * trace for its verdict. Nothing is stubbed except the machine plane's home directory.
 */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { criticalActionSha256, criticalActionSubjectSha256 } from "./critical-action-approval-request.mjs";
import { writeCriticalApproval } from "./critical-action-authorization.mjs";
import { createPoApprovalIntent } from "./po-approval-proof.mjs";
import { HUMAN_APPROVAL_TRACE_SCHEMA, readRetainedOverrideProofs, traceHumanApprovals } from "./human-approval-trace.mjs";
import { HGO_SIGNATURE_INTENT_DECISION, HGO_SIGNATURE_INTENT_FEATURE_ID, HGO_SIGNATURE_INTENT_PLAN_SHA256, HGO_SIGNATURE_INTENT_SPEC_SHA256, HGO_SIG_INTENT_KIND_INTERNAL } from "./human-guard-override-c34-1-core.mjs";
import { signatureIntentCandidate, signatureIntentPolicyRevision } from "./human-guard-override-c34-2-core.mjs";

const roots = [];
const NOW = "2026-11-04T10:00:00.000Z";
const EXPIRES = "2026-11-05T10:00:00.000Z";
const PLAN_SHA = "c".repeat(64);
const SPEC_SHA = "d".repeat(64);
const THREAT_PATH = "specs/demo/threat-model.md";
const THREAT_BODY = "# threat model\n";
const canonical = (value) => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value !== null && typeof value === "object" ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}` : JSON.stringify(value);
const git = (root, ...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { publicPem, privateKey, publicKeySha256: createHash("sha256").update(publicPem).digest("hex") };
}

/** A git repository whose committed policy registers `anchors`, plus the threat-model file the push subject binds. */
function repository({ anchors }) {
  const root = mkdtempSync(join(tmpdir(), "approval-trace-")); roots.push(root);
  git(root, "init", "-q"); git(root, "config", "user.email", "t@example.invalid"); git(root, "config", "user.name", "t");
  mkdirSync(join(root, "project"), { recursive: true }); mkdirSync(join(root, "specs", "demo"), { recursive: true });
  writeFileSync(join(root, THREAT_PATH), THREAT_BODY);
  writeFileSync(join(root, "project", "critical-human-proof.json"), `${JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: anchors }, null, 2)}\n`);
  git(root, "add", "-A"); git(root, "commit", "-q", "-m", "fixture");
  const candidate = { commit: git(root, "rev-parse", "HEAD"), tree: git(root, "rev-parse", "HEAD^{tree}") };
  return { root, candidate, common: join(root, ".git") };
}

/** The chain approve-push writes. `signedFor` lets a case sign an intent for another candidate than the one recorded. */
function pushApproval({ key, candidate, signedFor = candidate, keyReference = "po-key-1" }) {
  const threatModel = { path: THREAT_PATH, sha256: createHash("sha256").update(THREAT_BODY).digest("hex") };
  const action = { kind: "push", subjectSha256: criticalActionSubjectSha256({ kind: "push", candidate, subject: { sourceCommit: candidate.commit, remote: "origin", destination: "refs/heads/main", threatModel } }), expiresAt: EXPIRES };
  const intent = createPoApprovalIntent({ kind: "critical-action", featureId: "demo-feature", planSha256: PLAN_SHA, specSha256: SPEC_SHA, candidate: signedFor, policyRevision: "critical-human-proof-v1", subjectSha256: criticalActionSha256(action), decision: "approved" });
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: intent.sha256, keyReference, publicKey: key.publicPem, signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), key.privateKey).toString("base64") };
  return { approvedBy: "Human", approvedAt: NOW, forCommit: candidate.commit, remote: "origin", destination: "refs/heads/main", threatModel,
    criticalProof: { proofSha256: createHash("sha256").update(canonical(proof)).digest("hex"), intentSha256: intent.sha256, action, proof } };
}
const stateFor = () => ({ activeFeature: { id: "demo-feature" }, planApproval: { poGateAuthority: { planSha256: PLAN_SHA, specSha256: SPEC_SHA } } });
const trace = (repo, extra = {}) => traceHumanApprovals({ repositoryRoot: repo.root, candidate: repo.candidate, state: stateFor(), ...extra });
const row = (result, kind = "push") => result.rows.find((entry) => entry.kind === kind);

test("a complete push chain is traced from the record to the registered human key", () => {
  const key = keypair(); const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
  assert.equal(writeCriticalApproval({ gitCommonDir: repo.common, kind: "push", approval: pushApproval({ key, candidate: repo.candidate }) }).ok, true);
  const result = trace(repo);
  assert.equal(result.schema, HUMAN_APPROVAL_TRACE_SCHEMA);
  assert.equal(result.status, "traced"); assert.equal(row(result).verdict, "traced"); assert.equal(row(result).break, null);
  assert.equal(row(result).publicKeySha256, key.publicKeySha256);
});

test("a push approval that carries neither a proof nor an attribution is untraceable and names the break", () => {
  const key = keypair(); const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
  const approval = { ...pushApproval({ key, candidate: repo.candidate }), criticalProof: null };
  writeCriticalApproval({ gitCommonDir: repo.common, kind: "push", approval });
  const result = trace(repo);
  assert.equal(result.status, "untraceable"); assert.equal(row(result).verdict, "untraceable"); assert.equal(row(result).break, "PROOF-MISSING");
});

test("a proof signed for another candidate does not trace to this candidate", () => {
  const key = keypair(); const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
  writeCriticalApproval({ gitCommonDir: repo.common, kind: "push", approval: pushApproval({ key, candidate: repo.candidate, signedFor: { commit: "e".repeat(40), tree: "f".repeat(40) } }) });
  const result = trace(repo);
  assert.equal(result.status, "untraceable"); assert.equal(row(result).break, "INTENT-MISMATCH");
});

test("a key that is not in the registered set is untraceable", () => {
  const registered = keypair(); const stranger = keypair(); const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: registered.publicKeySha256 }] });
  writeCriticalApproval({ gitCommonDir: repo.common, kind: "push", approval: pushApproval({ key: stranger, candidate: repo.candidate }) });
  const result = trace(repo);
  assert.equal(result.status, "untraceable"); assert.equal(row(result).break, "TRUST-MISMATCH");
});

test("an open (empty) anchor set only traces a key that is this machine's registered operator key", () => {
  const key = keypair(); const repo = repository({ anchors: [] });
  writeCriticalApproval({ gitCommonDir: repo.common, kind: "push", approval: pushApproval({ key, candidate: repo.candidate }) });
  const home = mkdtempSync(join(tmpdir(), "machine-home-")); roots.push(home); const keyDirectory = mkdtempSync(join(tmpdir(), "po-key-dir-")); roots.push(keyDirectory);
  const unregistered = trace(repo, { machinePlaneDeps: { homedirFn: () => home } });
  assert.equal(row(unregistered).break, "KEY-NOT-REGISTERED");
  writeFileSync(join(keyDirectory, "trust-policy.json"), JSON.stringify({ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }));
  mkdirSync(join(home, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(home, ".agent-pipeline", "machine.json"), JSON.stringify({ schema: "pipeline.machine-plane.v1", poKeyDirectory: keyDirectory, pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, updatedAt: NOW }));
  assert.equal(trace(repo, { machinePlaneDeps: { homedirFn: () => home } }).status, "traced");
});

test("a proof that was consumed twice is a replay", () => {
  const key = keypair(); const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
  const approval = pushApproval({ key, candidate: repo.candidate });
  writeCriticalApproval({ gitCommonDir: repo.common, kind: "push", approval });
  const directory = join(repo.common, "agent-pipeline", "critical-approvals", "approvals", "push");
  const [first] = readdirSync(directory);
  writeFileSync(join(directory, "9999999999999999-copy.json"), readFileSync(join(directory, first)));
  const result = trace(repo);
  assert.equal(result.status, "untraceable"); assert.ok(result.rows.some((entry) => entry.break === "REPLAYED"));
});

test("an approval whose proof was never consumed is untraceable", () => {
  const key = keypair(); const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
  writeCriticalApproval({ gitCommonDir: repo.common, kind: "push", approval: pushApproval({ key, candidate: repo.candidate }) });
  rmSync(join(repo.common, "agent-pipeline", "critical-approvals", "consumed"), { recursive: true });
  assert.equal(row(trace(repo)).break, "NOT-CONSUMED");
});

test("a chat-mode approval is labelled attribution-only and never as proof", () => {
  const key = keypair(); const repo = repository({ anchors: [] });
  const approval = { ...pushApproval({ key, candidate: repo.candidate }), criticalProof: null, criticalProofWaiver: { kind: "push", mode: "chat-attributed-unattested", source: "pipeline.user.yaml" }, humanApproval: { kind: "push", mode: "chat-attributed-unattested" } };
  writeCriticalApproval({ gitCommonDir: repo.common, kind: "push", approval });
  const result = trace(repo);
  assert.equal(result.status, "attribution-only"); assert.equal(row(result).verdict, "attribution-only"); assert.equal(row(result).proofSha256, null);
});

test("G20-38: an agent-run, result-only reconcile record is labelled attribution-only (mode agent), never a missing proof and never a PO proof", () => {
  const repo = repository({ anchors: [] });
  const approval = { approvedBy: "agent", approvedAt: NOW, forCommit: repo.candidate.commit, criticalProof: null,
    criticalProofWaiver: { mode: "agent-result-only-reconcile-no-po-proof", kind: "feature-package-reconcile", planSha256: "a".repeat(64), manifest: "specs/demo/lifecycle.json" } };
  assert.equal(writeCriticalApproval({ gitCommonDir: repo.common, kind: "feature-package-reconcile", approval }).ok, true);
  const result = trace(repo);
  const reconcile = row(result, "feature-package-reconcile");
  assert.equal(reconcile.verdict, "attribution-only"); assert.equal(reconcile.mode, "agent"); assert.equal(reconcile.break, null); assert.equal(reconcile.proofSha256, null);
});

test("a candidate with no approval record at all is untraceable, not silently clean", () => {
  const repo = repository({ anchors: [] });
  const result = trace(repo);
  assert.equal(result.status, "untraceable"); assert.equal(result.rows[0].break, "NO-APPROVAL-RECORD");
});

// C73 G6 AG2 (AC-264): authorize-by-signature keeps the verified PUBLIC proof in the override ledger's `authorized` event; the trace binds it to the capability
// (rebuilt guard-override intent: planned repository, selection digest) exactly like a push or plan-approval proof, and a capability without one stays the typed break.
const OVERRIDE_PLAN = "7".repeat(64); const OVERRIDE_SELECTION = "5".repeat(64);
/** One armed signed override: its capability file and, when `retained`, the ledger line `authorizeHumanGuardOverrideBySignature` writes. `signedSelection` lets a case sign another selection than the capability records. */
function seedOverride(repo, { key, planSha256 = OVERRIDE_PLAN, signedSelection = OVERRIDE_SELECTION, retained = true, mode = "signature-verified" }) {
  const observed = { head: repo.candidate.commit, tree: repo.candidate.tree };
  const intent = createPoApprovalIntent({ kind: HGO_SIG_INTENT_KIND_INTERNAL, featureId: HGO_SIGNATURE_INTENT_FEATURE_ID, planSha256: HGO_SIGNATURE_INTENT_PLAN_SHA256, specSha256: HGO_SIGNATURE_INTENT_SPEC_SHA256,
    candidate: signatureIntentCandidate(observed), policyRevision: signatureIntentPolicyRevision(observed), subjectSha256: signedSelection, decision: HGO_SIGNATURE_INTENT_DECISION });
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: intent.sha256, keyReference: "po-key-1", publicKey: key.publicPem, signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), key.privateKey).toString("base64") };
  const base = join(repo.common, "agent-pipeline", "human-guard-overrides"); mkdirSync(join(base, "capabilities"), { recursive: true });
  writeFileSync(join(base, "capabilities", `${planSha256}.json`), JSON.stringify({ planSha256, selectionSha256: OVERRIDE_SELECTION, humanApproval: { mode }, repository: observed, signedCandidate: signatureIntentCandidate(observed), authorizedAt: NOW }));
  if (retained) writeFileSync(join(base, "audit.jsonl"), `${JSON.stringify({ schema: "pipeline.human-guard-override-audit.v1", sequence: 1, previousMac: "0".repeat(64), event: { type: "authorized", at: NOW, planSha256, humanApproval: { mode }, signatureProof: proof }, mac: "1".repeat(64) })}\n`);
  return { proof, proofSha256: createHash("sha256").update(canonical(proof)).digest("hex") };
}

test("C73-G6 AG2: a signed override whose public proof the ledger retained is traced to the registered human key", () => {
  const key = keypair(); const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
  const seeded = seedOverride(repo, { key });
  const found = row(trace(repo), "human-guard-override");
  assert.equal(found.verdict, "traced"); assert.equal(found.break, null); assert.equal(found.mode, "signature");
  assert.equal(found.proofSha256, seeded.proofSha256); assert.equal(found.intentSha256, seeded.proof.intentSha256); assert.equal(found.publicKeySha256, key.publicKeySha256);
  assert.deepEqual(found.proof, seeded.proof, "the row carries the public proof object");
  assert.doesNotMatch(JSON.stringify(found), /PRIVATE KEY/u);
  assert.deepEqual([...readRetainedOverrideProofs(repo.common).keys()], [OVERRIDE_PLAN]);
});

test("C73-G6 AG2 end to end: the real signed authorization keeps the public proof in its ledger event and the trace traces it", async () => {
  const hgo = await import("./human-guard-override.mjs"); const key = keypair(); const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
  const pluginRoot = fileURLToPath(new URL("..", import.meta.url)); const shared = { rootDir: repo.root, pluginRoot, scriptPath: join(pluginRoot, "scripts", "guard-human-override.mjs") };
  const denied = hgo.recordHumanGuardDenial({ ...shared, toolName: "Write", toolInput: { file_path: "target.md", content: "x\n" }, denials: [{ guard: "guard-lifecycle-ready.mjs", reason: "GUARD-DEVPLAN-SHELL" }], nowMs: Date.now(), ttlMs: 86400000 });
  assert.equal(denied.status, "planned");
  const planned = hgo.planHumanGuardOverride({ ...shared, requestSha256: denied.requestSha256, nowMs: Date.now() });
  const prepared = hgo.prepareHumanGuardOverrideAuthorization({ ...shared, requestSha256: denied.requestSha256, planSha256: planned.planSha256, reason: hgo.HGO_SIGNATURE_REASON, nowMs: Date.now() });
  const intent = hgo.buildHumanGuardOverrideSignatureIntent({ prepared, planned });
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: intent.sha256, keyReference: "po-key-1", publicKey: key.publicPem, signatureBase64: sign(null, Buffer.from(intent.sha256), key.privateKey).toString("base64") };
  assert.equal(hgo.authorizeHumanGuardOverrideBySignature({ ...shared, requestSha256: denied.requestSha256, planSha256: planned.planSha256, proof, nowMs: Date.now() }).status, "armed");
  assert.deepEqual(readRetainedOverrideProofs(repo.common).get(planned.planSha256), proof, "the verified public proof, exactly its five fields");
  const found = row(trace(repo), "human-guard-override");
  assert.equal(found.verdict, "traced", found.break ?? ""); assert.equal(found.proofSha256, createHash("sha256").update(canonical(proof)).digest("hex"));
  assert.doesNotMatch(readFileSync(join(repo.common, "agent-pipeline", "human-guard-overrides", "audit.jsonl"), "utf8"), /PRIVATE KEY/u);
});

test("C73-G6 AG2: a signed override capability with no retained proof keeps the typed break, and a legacy ledger changes nothing", () => {
  const key = keypair(); const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
  seedOverride(repo, { key, retained: false });
  const found = row(trace(repo), "human-guard-override");
  assert.equal(found.verdict, "untraceable"); assert.equal(found.break, "PROOF-NOT-RETAINED-IN-CAPABILITY");
  assert.equal(readRetainedOverrideProofs(repo.common).size, 0);
});

test("C73-G6 AG2: a retained override proof signed for another selection, or by an unregistered key, does not trace", () => {
  const key = keypair(); const stranger = keypair(); const anchors = [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }];
  const other = repository({ anchors }); seedOverride(other, { key, signedSelection: "6".repeat(64) });
  assert.equal(row(trace(other), "human-guard-override").break, "INTENT-MISMATCH", "the signed selection is not the capability's selection");
  const unregistered = repository({ anchors }); seedOverride(unregistered, { key: stranger });
  assert.equal(row(trace(unregistered), "human-guard-override").break, "TRUST-MISMATCH");
});

test("C73-G6 AG2: a chat-attributed override stays attribution-only, and the reader skips a line it cannot read", () => {
  const key = keypair(); const repo = repository({ anchors: [] });
  seedOverride(repo, { key, mode: "chat-attributed-unattested", retained: false });
  assert.equal(row(trace(repo), "human-guard-override").verdict, "attribution-only");
  const base = join(repo.common, "agent-pipeline", "human-guard-overrides");
  writeFileSync(join(base, "audit.jsonl"), `not json\n${JSON.stringify({ event: { type: "authorized", planSha256: OVERRIDE_PLAN, signatureProof: { publicKey: "PRIVATE KEY" } } })}\n${JSON.stringify({ event: { type: "denied", planSha256: OVERRIDE_PLAN } })}\n`);
  assert.equal(readRetainedOverrideProofs(repo.common).size, 0, "a malformed line, a denial or a proof that is no public proof object retains nothing");
});

test("the trace only reads: the private store is byte-identical afterwards", () => {
  const key = keypair(); const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
  writeCriticalApproval({ gitCommonDir: repo.common, kind: "push", approval: pushApproval({ key, candidate: repo.candidate }) });
  const listing = () => git(repo.root, "status", "--porcelain", "--ignored") + readdirSync(join(repo.common, "agent-pipeline", "critical-approvals", "consumed")).join();
  const before = listing(); trace(repo); assert.equal(listing(), before);
});

test("C105-S1 (5): traceHumanApprovals excludes prior-closed-feature override capabilities and includes bounded repo-relative targetPaths and ruleIds", () => {
  const key = keypair();
  const repo = repository({ anchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
  const c1 = repo.candidate;

  // Seed override capability during prior feature feat-1
  const oldPlan = "1".repeat(64);
  seedOverride(repo, { key, planSha256: oldPlan, retained: false });
  const capDir = join(repo.common, "agent-pipeline", "human-guard-overrides", "capabilities");
  const oldCap = JSON.parse(readFileSync(join(capDir, `${oldPlan}.json`), "utf8"));
  writeFileSync(join(capDir, `${oldPlan}.json`), JSON.stringify({ ...oldCap, authorizedAt: "2026-11-01T09:00:00.000Z" }));

  // Advance repo to feat-2 commit C2
  writeFileSync(join(repo.root, "specs/demo/feat-2.md"), "# feat-2\n");
  git(repo.root, "add", "specs/demo/feat-2.md");
  git(repo.root, "commit", "-q", "-m", "feat-2 work");
  const c2 = { commit: git(repo.root, "rev-parse", "HEAD"), tree: git(repo.root, "rev-parse", "HEAD^{tree}") };

  // Seed override capability for feat-2 with targetPaths (including an unsafe absolute path that must be dropped) and ruleIds
  const newPlan = "2".repeat(64);
  const repoForC2 = { ...repo, candidate: c2 };
  seedOverride(repoForC2, { key, planSha256: newPlan });
  const newCap = JSON.parse(readFileSync(join(capDir, `${newPlan}.json`), "utf8"));
  writeFileSync(join(capDir, `${newPlan}.json`), JSON.stringify({
    ...newCap,
    authorizedAt: "2026-11-05T11:00:00.000Z",
    targetPaths: ["src/app.mjs", "/private/local/secret.txt"],
    ruleIds: ["GUARD-DEVPLAN-SHELL"],
  }));

  const result = traceHumanApprovals({
    repositoryRoot: repo.root,
    candidate: c2,
    state: {
      activeFeature: { id: "feat-2" },
      planSubmission: { submittedAt: "2026-11-05T10:00:00.000Z" },
      closedFeatures: [{ id: "feat-1", forCommit: c1.commit, closedAt: "2026-11-01T10:00:00.000Z" }],
      planApproval: { poGateAuthority: { planSha256: PLAN_SHA, specSha256: SPEC_SHA } },
    },
  });

  const overrideRows = result.rows.filter((entry) => entry.kind === "human-guard-override");
  assert.equal(overrideRows.length, 1, `expected only feat-2 override, got ${JSON.stringify(overrideRows)}`);
  assert.equal(overrideRows[0].source, `override-capability:${newPlan}.json`);
  assert.deepEqual(overrideRows[0].targetPaths, ["src/app.mjs"]);
  assert.deepEqual(overrideRows[0].ruleIds, ["GUARD-DEVPLAN-SHELL"]);
});
