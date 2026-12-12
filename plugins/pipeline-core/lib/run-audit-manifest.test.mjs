// SPDX-License-Identifier: SUL-1.0
// C75 W (closest accepted criterion AC-264; Codex greenfield report P1): every run has a versioned, data-minimised audit manifest written by the bundle step,
// exported to an evidence store outside the repository and read back for the release. Written before the change, from the report and the briefed outcome.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../scripts/audit-bundle.mjs";
import { buildAuditBundle, planAuditBundle, verifyAuditBundleSync } from "./audit-bundle.mjs";
import { canonicalSha256 } from "./governance-event.mjs";
import { isSanctionedLifecycleCommand } from "./guard/command-catalogue.mjs";
import { sanctionedAuditBundleRunStoreArgs } from "./guard/command-catalogue-core.mjs";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT = join(PLUGIN, "scripts", "audit-bundle.mjs");
const COMMIT = "a".repeat(40);
const TREE = "b".repeat(40);
const FEATURE = "bundle-fixture";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const pack = () => ({ schema: "pipeline.organization-policy-pack.v1", packId: "security-baseline", revision: "a".repeat(64), compatibility: { minimumCoreVersion: "0.4.0", maximumCoreVersion: "0.5.0" }, governanceFloors: { requireHumanDecisionLedger: true, allowExternalAuthority: false }, documentClasses: [{ class: "security", mode: "controlled-publication", approvalRequired: true }] });
const PROJECTION = { schema: "pipeline.close-dispatch-projection.v1", dispatches: [{ taskId: "T-1", record: { taskId: "T-1", agentType: "goldfish-deep", model: "claude-sonnet-5-5", runner: "claude" }, briefing: { status: "digest-only", text: null, textSha256: null, sourceSha256: "c".repeat(64) } }], gaps: [] };

// A repository with one feature package, two evidence files and one built bundle at audit-bundles/<feature>/<commit>.
async function bundleFixture({ runFacts, skipEvidence = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "ram-repo-")); const base = join(root, "specs", FEATURE); mkdirSync(base, { recursive: true });
  const files = [["prd.md", "prd"], ["spec.md", "spec"], ["acceptance.md", "acceptance"], ["result.md", "result"], ["candidate.json", "candidate"]];
  for (const [path, bytes] of files) writeFileSync(join(base, path), bytes);
  const artifacts = files.map(([path, bytes], index) => ({ class: ["prd", "spec", "acceptance", "result", "candidate-evidence"][index], path: `specs/${FEATURE}/${path}`, sha256: sha(bytes), authority: index < 2, mutability: index === 4 ? "immutable" : "mutable", retention: "active" }));
  writeFileSync(join(base, "lifecycle.json"), JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: FEATURE, rigor: 1 }, state: "completed", artifacts, candidate: { commit: COMMIT, tree: TREE }, supersedes: null }));
  mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "evidence", "verify-latest.json"), JSON.stringify({ schema: "pipeline.verify-evidence.v0", commit: COMMIT, tree: TREE, candidate: { commit: COMMIT, tree: TREE } }));
  writeFileSync(join(root, "evidence", "dispatch-projection.json"), JSON.stringify(PROJECTION));
  const plan = planAuditBundle({ repositoryRoot: root, manifestPath: `specs/${FEATURE}/lifecycle.json`, bundleId: FEATURE, coreVersion: "0.4.7", packs: [pack()], ...(skipEvidence ? {} : { evidence: { verifyLatestPath: "evidence/verify-latest.json", dispatchProjectionPath: "evidence/dispatch-projection.json" } }) });
  mkdirSync(join(root, "audit-bundles", FEATURE), { recursive: true });
  const outputPath = `audit-bundles/${FEATURE}/${COMMIT}`;
  await buildAuditBundle({ repositoryRoot: root, outputPath, plan, ...(runFacts === undefined ? {} : { runFacts }) });
  return { root, outputPath, bundle: join(root, outputPath), store: join(mkdtempSync(join(tmpdir(), "ram-store-")), "store") };
}
// A second bundle of the same repository (another commit directory), built from a fresh plan of the same package.
async function extraBundle(root, commit) {
  const plan = planAuditBundle({ repositoryRoot: root, manifestPath: `specs/${FEATURE}/lifecycle.json`, bundleId: FEATURE, coreVersion: "0.4.7", packs: [pack()], evidence: { verifyLatestPath: "evidence/verify-latest.json", dispatchProjectionPath: "evidence/dispatch-projection.json" } });
  await buildAuditBundle({ repositoryRoot: root, outputPath: `audit-bundles/${FEATURE}/${commit}`, plan });
  return join(root, "audit-bundles", FEATURE, commit);
}
const manifestOf = (bundle) => JSON.parse(readFileSync(join(bundle, "run-audit-manifest.json"), "utf8"));
const fails = async (run, code) => assert.rejects(run, (error) => { assert.equal(error.code, code, `${error.code}: ${error.message}`); assert.match(error.message, /repair: /u, "a refusal names its repair"); return true; });
const LEDGER = { runner: "claude", completeness: "partial", incompleteReasons: ["child-session-details-not-in-audit"], roles: [
  { role: "main", sessions: 1, tokens: { input: 10, output: 5, cacheWrite: 2, cacheRead: 3 } }, { role: "goldfish", sessions: 3, tokens: null }, { role: "critic", sessions: 2, tokens: null }, { role: "readiness", sessions: 0, tokens: null }, { role: "unclassified", sessions: 0, tokens: null }] };

test("RAM1 the bundle step writes one versioned run audit manifest beside manifest.json, bound to its own digest and to the bundle's receipts", async () => {
  const { bundle } = await bundleFixture();
  assert.ok(existsSync(join(bundle, "run-audit-manifest.json")), "the bundle step wrote run-audit-manifest.json");
  const manifest = manifestOf(bundle);
  assert.equal(manifest.schema, "pipeline.run-audit-manifest.v1");
  assert.equal(manifest.featureId, FEATURE); assert.deepEqual(manifest.candidate, { commit: COMMIT, tree: TREE }); assert.equal(typeof manifest.pluginVersion, "string");
  assert.deepEqual(manifest.phases.map((entry) => entry.phase), ["Setup", "Design/Plan", "Implementation", "Verify", "Review", "Close"]);
  for (const entry of manifest.phases) { assert.equal(entry.netAgentMs, null); assert.equal(typeof entry.reason, "string", "an unobserved phase time names its reason"); }
  const { manifestSha256, ...rest } = manifest; assert.equal(manifestSha256, canonicalSha256(rest), "the manifest carries the digest of its own canonical bytes");
  assert.ok(manifest.receipts.length > 0 && manifest.receipts.some((receipt) => receipt.kind === "verify"));
  for (const receipt of manifest.receipts) { assert.match(receipt.path, /^(?:artifacts\/[0-9]{3}-[a-z-]+|proofs\/[0-9]{3}-[a-z-]+\.json)$/u); assert.equal(sha(readFileSync(join(bundle, receipt.path))), receipt.sha256, receipt.path); }
  for (const [role, id] of [["elephant", "main-session"], ["readiness", "readiness-reviewer"]]) assert.ok(manifest.roles.some((entry) => entry.role === role && entry.id === id && entry.tokens === null && typeof entry.unobserved === "string"), `the ${role} entry names why it has no counters`);
  const dispatch = manifest.roles.find((role) => role.role === "goldfish" && role.id === "T-1");
  assert.ok(dispatch, "one entry per dispatch of the projection"); assert.deepEqual(dispatch.model, { declared: "claude-sonnet-5-5", observed: null }); assert.equal(typeof dispatch.unobserved, "string");
  assert.equal(verifyAuditBundleSync({ bundleRoot: bundle }).status, "verified");
});

test("RAM2 a rerun over the same inputs gives identical bytes, and the manifest holds no host path, user name or transcript text", async () => {
  const first = await bundleFixture(); const second = await bundleFixture();
  const text = readFileSync(join(first.bundle, "run-audit-manifest.json"), "utf8");
  assert.equal(text, readFileSync(join(second.bundle, "run-audit-manifest.json"), "utf8"), "two different checkouts, identical bytes");
  assert.ok(text.endsWith("\n") && !text.includes(first.root) && !text.includes(tmpdir()));
  assert.doesNotMatch(text, /"\/|[A-Za-z]:\\|\/home\/|\/Users\/|PRIVATE KEY/u);
});

test("RAM3 the runner's ledger facts fill roles and phases; a figure the ledger lacks is null with a reason; a host path in the facts is dropped, never written", async () => {
  const { bundle } = await bundleFixture({ runFacts: { runner: "claude", ledger: LEDGER, phases: { Verify: { start: "2026-12-03T10:00:00Z", end: "2026-12-03T10:05:00Z", netAgentMs: 200000 } } } });
  const manifest = manifestOf(bundle);
  // GF17-1: unobserved child tokens, phase timings, and readiness model are merged into incompleteReasons alongside ledger reasons.
  assert.equal(manifest.runner, "claude"); assert.equal(manifest.ledger.completeness, "partial"); assert.deepEqual(manifest.ledger.incompleteReasons, ["child-session-details-not-in-audit", "child-tokens-unobserved", "phase-timings-unobserved", "readiness-model-unobserved"]);
  assert.deepEqual(manifest.roles.find((role) => role.role === "elephant").tokens, { input: 10, cacheRead: 3, cacheWrite: 2, output: 5 });
  const critic = manifest.ledger.sessionTotals.find((entry) => entry.role === "critic"); assert.equal(critic.sessions, 2); assert.equal(critic.tokens, null); assert.equal(typeof critic.reason, "string");
  assert.deepEqual(manifest.phases.find((entry) => entry.phase === "Verify"), { phase: "Verify", start: "2026-12-03T10:00:00Z", end: "2026-12-03T10:05:00Z", netAgentMs: 200000, reason: null });
  const leaked = await bundleFixture({ runFacts: { runner: "/home/someone/secret", ledger: LEDGER } });
  const text = readFileSync(join(leaked.bundle, "run-audit-manifest.json"), "utf8");
  assert.doesNotMatch(text, /someone/u); assert.equal(verifyAuditBundleSync({ bundleRoot: leaked.bundle }).status, "verified");
  assert.equal(manifestOf(leaked.bundle).runner, null); assert.equal(manifestOf(leaked.bundle).runnerReason, "runner-refused"); assert.equal(manifest.runnerReason, null);
});

test("RAM4 the builder lists critic rounds and refuses nothing it can degrade; the verifier finds a manifest that does not hold, and a bundle without one stays verifiable", async () => {
  const ram = await import("./run-audit-manifest.mjs");
  const built = ram.buildRunAuditManifest({ featureId: FEATURE, candidate: { commit: COMMIT, tree: TREE }, receipts: [], dispatches: [], criticRounds: ["d".repeat(32)], pluginVersion: "0.7.0" });
  assert.ok(built.roles.some((role) => role.role === "critic" && role.id === "d".repeat(32) && typeof role.unobserved === "string"));
  assert.equal(ram.validateRunAuditManifest(built).ok, true); assert.equal(ram.validateRunAuditManifest({ ...built, featureId: "other" }).ok, false, "a changed field breaks the own digest");
  const { bundle } = await bundleFixture(); const manifest = manifestOf(bundle);
  writeFileSync(join(bundle, "run-audit-manifest.json"), `${JSON.stringify({ ...manifest, featureId: "other" })}\n`);
  assert.ok(verifyAuditBundleSync({ bundleRoot: bundle }).findings.includes("AB-RUN-MANIFEST"));
  unlinkSync(join(bundle, "run-audit-manifest.json")); assert.equal(verifyAuditBundleSync({ bundleRoot: bundle }).status, "verified");
});

test("RAM5 export copies the manifest and the receipts it lists into a store outside the repository, content-addressed and never overwritten", async () => {
  const { root, bundle, store } = await bundleFixture();
  const done = await main(["export", "--root", root, "--to", store]); assert.equal(done.status, "exported");
  const manifest = manifestOf(bundle);
  assert.equal(readFileSync(join(store, "runs", FEATURE, COMMIT, "run-audit-manifest.json"), "utf8"), readFileSync(join(bundle, "run-audit-manifest.json"), "utf8"));
  for (const receipt of manifest.receipts) assert.equal(sha(readFileSync(join(store, "objects", receipt.sha256))), receipt.sha256);
  assert.equal((await main(["export", "--root", root, "--to", store])).status, "exported", "a second export of the same bytes is a no-op");
  writeFileSync(join(store, "runs", FEATURE, COMMIT, "run-audit-manifest.json"), "different\n");
  await fails(() => main(["export", "--root", root, "--to", store]), "RAM-STORE-CONFLICT");
  assert.equal(readFileSync(join(store, "runs", FEATURE, COMMIT, "run-audit-manifest.json"), "utf8"), "different\n", "the differing bytes were not overwritten");
});

test("RAM6 export refuses a store inside the repository (also through a symlink), a relative store and a repository without a run manifest, each with a repair", async () => {
  const { root, bundle } = await bundleFixture();
  await fails(() => main(["export", "--root", root, "--to", join(root, "store")]), "RAM-STORE-INSIDE-REPO"); assert.equal(existsSync(join(root, "store")), false, "nothing was created");
  await fails(() => main(["export", "--root", root, "--to", root]), "RAM-STORE-INSIDE-REPO");
  const link = join(mkdtempSync(join(tmpdir(), "ram-link-")), "link"); try { symlinkSync(root, link); await fails(() => main(["export", "--root", root, "--to", join(link, "store")]), "RAM-STORE-INSIDE-REPO"); } catch (error) { if (error?.code !== "EPERM") throw error; }
  await fails(() => main(["export", "--root", root, "--to", "relative/store"]), "RAM-STORE-NOT-ABSOLUTE");
  unlinkSync(join(bundle, "run-audit-manifest.json"));
  await fails(() => main(["export", "--root", root, "--to", join(mkdtempSync(join(tmpdir(), "ram-s-")), "s")]), "RAM-NO-RUN-MANIFEST");
});

test("RAM7 readback recomputes every receipt from the store and from the repository: match, mismatch with the differing entries, missing", async () => {
  const { root, bundle, store } = await bundleFixture(); await main(["export", "--root", root, "--to", store]);
  const ok = await main(["readback", "--root", root, "--from", store]); assert.equal(ok.verdict, "match");
  assert.ok(ok.runs[0].entries.every((entry) => entry.state === "match") && ok.runs[0].entries.length > 0);
  const receipt = manifestOf(bundle).receipts[0];
  writeFileSync(join(store, "objects", receipt.sha256), "changed in the store");
  const storeSide = await main(["readback", "--root", root, "--from", store]); assert.equal(storeSide.verdict, "mismatch"); assert.ok(storeSide.runs[0].entries.some((entry) => entry.path === receipt.path && entry.state === "mismatch"));
  const second = await bundleFixture(); await main(["export", "--root", second.root, "--to", second.store]);
  writeFileSync(join(second.bundle, manifestOf(second.bundle).receipts[0].path), "changed in the repository");
  assert.equal((await main(["readback", "--root", second.root, "--from", second.store])).verdict, "mismatch");
  const third = await bundleFixture(); await main(["export", "--root", third.root, "--to", third.store]);
  unlinkSync(join(third.store, "runs", FEATURE, COMMIT, "run-audit-manifest.json"));
  assert.equal((await main(["readback", "--root", third.root, "--from", third.store])).verdict, "missing");
  assert.equal((await main(["readback", "--root", third.root, "--from", join(third.store, "absent")])).verdict, "missing");
  await fails(() => main(["readback", "--root", root, "--from", "relative/store"]), "RAM-STORE-NOT-ABSOLUTE");
});

test("RAM8 the CLI prints one verdict and exits 0 for a match, 1 for anything else, 2 for a refusal", async () => {
  const { root, store } = await bundleFixture(); const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", timeout: 50_000 });
  assert.equal(run("export", "--root", root, "--to", store).status, 0);
  const ok = run("readback", "--root", root, "--from", store); assert.equal(ok.status, 0, ok.stderr); assert.equal(JSON.parse(ok.stdout).verdict, "match");
  const missing = run("readback", "--root", root, "--from", join(store, "absent")); assert.equal(missing.status, 1); assert.equal(JSON.parse(missing.stdout).verdict, "missing");
  const refused = run("export", "--root", root, "--to", join(root, "x")); assert.equal(refused.status, 2); assert.match(refused.stderr, /RAM-STORE-INSIDE-REPO.*repair: /u);
});

test("RAM9 the guard admits export and readback by their exact argv (this root, an absolute store outside it) and refuses every other shape", () => {
  const root = process.cwd(); const store = join(tmpdir(), "ram-evidence-store"); const node = (args) => `node ${SCRIPT} ${args}`;
  for (const args of [`export --root ${root} --to ${store}`, `readback --root ${root} --from ${store}`, `export --to ${store} --root ${root}`]) assert.equal(isSanctionedLifecycleCommand(node(args), root), true, args);
  for (const args of [`export --root ${root}`, `export --to ${store}`, `export --root /elsewhere --to ${store}`, `export --root ${root} --to relative/store`, `export --root ${root} --to ${root}`, `export --root ${root} --to ${root}/store`,
    `export --root ${root} --to ${store} --to ${store}`, `export --root ${root} --from ${store}`, `readback --root ${root} --to ${store}`, `readback --root ${root} --from ${store}/../x`,
    `export --root ${root} --to ${store} --extra`, `export --root ${root} --to ${store} stray`, `readback --root ${root} --from`, `plan --repo ${root}`, `build --repo ${root}`, `verify --bundle ${root}`]) {
    assert.equal(isSanctionedLifecycleCommand(node(args), root), false, args);
  }
  // The shell reads a bare backslash as an escape, so the argv shapes that carry one are checked on the argv itself.
  for (const bad of [`${store}\\x`, "C:\\store", `${store}/./x`, `${store}//x`, `${root}\\sub`]) assert.equal(sanctionedAuditBundleRunStoreArgs(["export", "--root", root, "--to", bad], root), false, bad);
  assert.equal(sanctionedAuditBundleRunStoreArgs(["export", "--root", root, "--to", `${root}-evidence-store`], root), true, "a sibling whose name starts with the root's is outside it");
  // export writes outside the repository, so it is gated like the other writers (prepare-dispatch, security-scan) on a ready session; the read-only readback is not.
  assert.equal(isSanctionedLifecycleCommand(node(`export --root ${root} --to ${store}`), root, { notReady: true }), false);
  assert.equal(isSanctionedLifecycleCommand(node(`readback --root ${root} --from ${store}`), root, { notReady: true }), true);
});

test("RAM11 the receipts of a bundle plan are named by their kind and their path in the bundle: carried only, once each, proofs by their approval kind", async () => {
  const ram = await import("./run-audit-manifest.mjs"); const d = (n) => String(n).repeat(64);
  const artifact = (bundlePath, sha256) => ({ sourcePath: "evidence/x.json", bundlePath, sha256 });
  const plan = { artifacts: [artifact("artifacts/006-verify-record", d(1)), artifact("artifacts/007-security-scan", d(2)), artifact("artifacts/008-critic-report", d(3)), artifact("artifacts/009-approval-trace", d(4)), artifact("artifacts/010-dispatch-projection", d(5))],
    evidence: { items: [{ item: "verify-record", status: "carried", code: null, bundlePath: "artifacts/006-verify-record" }, { item: "security-scan", status: "carried", code: null, bundlePath: "artifacts/007-security-scan" }, { item: `critic-report:${"e".repeat(32)}`, status: "carried", code: null, bundlePath: "artifacts/008-critic-report" },
      { item: "approval-trace", status: "carried", code: null, bundlePath: "artifacts/009-approval-trace" }, { item: "approval-proofs", status: "carried", code: null, bundlePath: "artifacts/009-approval-trace" }, { item: "dispatch-projection", status: "carried", code: null, bundlePath: "artifacts/010-dispatch-projection" },
      { item: "critic-report:" + "f".repeat(32), status: "gap", code: "REPORT-NOT-EXPORTED", bundlePath: null }] },
    proofs: [{ kind: "plan-approval", bundlePath: "proofs/001-plan-approval.json", sha256: d(6) }, { kind: "push", bundlePath: "proofs/002-push.json", sha256: d(7) }, { kind: "release", bundlePath: "proofs/003-release.json", sha256: d(8) }, { kind: "design", bundlePath: "proofs/004-design.json", sha256: d(9) }] };
  const receipts = ram.receiptsOfBundlePlan(plan); const kinds = Object.fromEntries(receipts.map((entry) => [entry.path, entry.kind]));
  assert.deepEqual(kinds, { "artifacts/006-verify-record": "verify", "artifacts/007-security-scan": "security", "artifacts/008-critic-report": "critic", "artifacts/009-approval-trace": "acceptance", "proofs/001-plan-approval.json": "plan-approval", "proofs/002-push.json": "push", "proofs/003-release.json": "push", "proofs/004-design.json": "acceptance" });
  assert.equal(receipts.length, 8, "a gap is no receipt, the dispatch projection is no listed kind and a path appears once");
});

test("RAM12 export checks everything before it writes: a manifest or receipt that does not hold, a store that is a file, a readback from inside the repository", async () => {
  const { root, bundle, store } = await bundleFixture(); const manifest = manifestOf(bundle);
  writeFileSync(join(bundle, manifest.receipts[0].path), "drifted after the build");
  await fails(() => main(["export", "--root", root, "--to", store]), "RAM-RECEIPT-DRIFT"); assert.equal(existsSync(store), false, "nothing was written");
  const second = await bundleFixture(); writeFileSync(join(second.bundle, "run-audit-manifest.json"), `${JSON.stringify({ ...manifestOf(second.bundle), runner: "claude" })}\n`);
  await fails(() => main(["export", "--root", second.root, "--to", second.store]), "RAM-MANIFEST-INVALID"); assert.equal(existsSync(second.store), false);
  const third = await bundleFixture(); mkdirSync(join(third.store, ".."), { recursive: true }); writeFileSync(third.store, "a file");
  await fails(() => main(["export", "--root", third.root, "--to", third.store]), "RAM-STORE-NOT-DIRECTORY");
  await fails(() => main(["readback", "--root", third.root, "--from", join(third.root, "store")]), "RAM-STORE-INSIDE-REPO");
});

test("RAM13 export stays best-effort: the runs that hold are exported, a run that does not is listed with its code and repair, and the CLI does not call that a success", async () => {
  const { root, store } = await bundleFixture(); const other = await extraBundle(root, "c".repeat(40));
  writeFileSync(join(other, manifestOf(other).receipts[0].path), "drifted after the build");
  const partial = await main(["export", "--root", root, "--to", store]);
  assert.equal(partial.status, "partial"); assert.equal(partial.runs, 1); assert.deepEqual(partial.refused.map((entry) => [entry.commit, entry.code]), [["c".repeat(40), "RAM-RECEIPT-DRIFT"]]); assert.match(partial.refused[0].repair, /verify --bundle/u);
  assert.ok(existsSync(join(store, "runs", FEATURE, COMMIT, "run-audit-manifest.json"))); assert.equal(existsSync(join(store, "runs", FEATURE, "c".repeat(40))), false);
  assert.equal((await main(["readback", "--root", root, "--from", store])).verdict, "missing", "the run that was refused is not in the store");
  const cli = spawnSync(process.execPath, [SCRIPT, "export", "--root", root, "--to", store], { encoding: "utf8", timeout: 50_000 }); assert.equal(cli.status, 1, cli.stderr);
});

test("RAM10 the release shows the readback verdict as a check: not run names its repair, a match is shown, a mismatch is a named open item", async () => {
  const ram = await import("./run-audit-manifest.mjs"); const { root, store } = await bundleFixture();
  const idle = ram.releaseReadbackFacts({ root, store: null }); assert.equal(idle.status, "not-run"); assert.match(idle.openItems[0], /^AUDIT-MANIFEST-READBACK-NOT-RUN /u, "an unrun check is a named open item, not a silent pass"); assert.match(idle.repair, /audit-bundle\.mjs export --root .* --to .*readback --root .* --from /su);
  await main(["export", "--root", root, "--to", store]);
  const ok = ram.releaseReadbackFacts({ root, store }); assert.equal(ok.verdict, "match"); assert.deepEqual(ok.openItems, []);
  writeFileSync(join(store, "objects", manifestOf(join(root, "audit-bundles", FEATURE, COMMIT)).receipts[0].sha256), "x");
  const bad = ram.releaseReadbackFacts({ root, store }); assert.equal(bad.verdict, "mismatch"); assert.match(bad.openItems[0], /^AUDIT-MANIFEST-READBACK-MISMATCH /u); assert.doesNotMatch(JSON.stringify(bad), new RegExp(store.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "u"), "the store path is not persisted in the facts");
});

// C75 AD (PO tile 2026-12-03 on assumption A8; closest accepted criterion AC-264): push, release and the final Verify/Security receipts arrive after the bundle build. After a successful push the manifest is rebuilt as a new
// revision that lists them, exported again to the store and read back; the earlier revision stays in the store. Nothing is committed and the tracked bundle is untouched. Written before the change.
const PUSHED = "c".repeat(40); const PUSHED_AT = "2026-12-03T12:00:00.000Z";
const signedProof = (intent) => { const { publicKey, privateKey } = generateKeyPairSync("ed25519"); return { schema: "pipeline.po-approval-proof.v1", intentSha256: intent, keyReference: "po-key-1", publicKey: publicKey.export({ type: "spki", format: "pem" }), signatureBase64: cryptoSign(null, Buffer.from(intent, "utf8"), privateKey).toString("base64") }; };
const gitOut = (root, ...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }).stdout.trim();
async function pushedFixture() {
  const fixture = await bundleFixture(); spawnSync("git", ["init", "-q", fixture.root]);
  const { writeAuditProofFollowUp } = await import("./audit-proof-collection.mjs");
  const written = writeAuditProofFollowUp({ root: fixture.root, bundleDir: fixture.outputPath, approvedCommit: PUSHED, proofs: [{ kind: "push", proof: signedProof("2".repeat(64)) }], evidence: [{ kind: "final-verify", bytes: Buffer.from(`${JSON.stringify({ schema: "pipeline.verify-evidence.v0", commit: PUSHED })}\n`) }] });
  assert.equal(written.status, "written");
  return { ...fixture, publication: { commit: PUSHED, status: "confirmed", recordedAt: PUSHED_AT } };
}
const REVISION = (n) => `run-audit-manifest-${String(n).padStart(3, "0")}.json`;
const storeDir = (store) => join(store, "runs", FEATURE, COMMIT);

test("AD3 after a push the manifest is rebuilt as revision 2 with the push proof, the push receipt and the final Verify record; the first revision is untouched and the working tree gains nothing", async () => {
  const ram = await import("./run-audit-manifest.mjs"); assert.equal(typeof ram.rebuildRunAuditManifestsAfterPush, "function", "the rebuild step exists");
  const { root, bundle, store, publication } = await pushedFixture(); const first = readFileSync(join(bundle, "run-audit-manifest.json")); const before = gitOut(root, "status", "--porcelain", "--untracked-files=all");
  const result = ram.rebuildRunAuditManifestsAfterPush({ root, publication, store: null });
  assert.equal(result.status, "rebuilt"); assert.deepEqual(result.runs.map((run) => [run.feature, run.commit, run.revision, run.state]), [[FEATURE, COMMIT, 2, "revised"]]);
  assert.deepEqual(readFileSync(join(bundle, "run-audit-manifest.json")), first, "revision 1 keeps its bytes"); assert.equal(verifyAuditBundleSync({ bundleRoot: bundle }).status, "verified", "verify is unchanged");
  assert.equal(gitOut(root, "status", "--porcelain", "--untracked-files=all"), before, "the rebuild writes nothing into the working tree, so no commit and no signed push approval is touched");
  const common = gitOut(root, "rev-parse", "--path-format=absolute", "--git-common-dir"); const local = join(common, "agent-pipeline", "run-audit-manifests", FEATURE, COMMIT, REVISION(2));
  const second = JSON.parse(readFileSync(local, "utf8")); assert.equal(ram.validateRunAuditManifest(second).ok, true); assert.equal(second.revision, 2); assert.deepEqual(second.publication, publication);
  const listed = Object.fromEntries(second.receipts.map((receipt) => [receipt.path, receipt.kind])); const firstReceipts = JSON.parse(first.toString("utf8")).receipts;
  assert.ok(firstReceipts.every((receipt) => listed[receipt.path] === receipt.kind), "everything revision 1 listed is still listed");
  assert.equal(Object.values(listed).filter((kind) => kind === "push").length, 1, "the critical push proof"); assert.equal(Object.values(listed).filter((kind) => kind === "verify").length, firstReceipts.filter((receipt) => receipt.kind === "verify").length + 1, "the final Verify record");
  for (const receipt of second.receipts) assert.equal(sha(readFileSync(join(bundle, receipt.path))), receipt.sha256, receipt.path);
  const localBytes = readFileSync(local);
  assert.equal(ram.rebuildRunAuditManifestsAfterPush({ root, publication, store: null }).runs[0].state, "unchanged", "a repeat over the same facts does not raise the revision");
  assert.deepEqual(readFileSync(local), localBytes, "the repeat left the revision file alone"); assert.equal(existsSync(join(local, "..", REVISION(3))), false);
});

test("AD4 the rebuilt revision is exported to the store and read back: both revisions are in the store and both read back, and a damaged revision is found", async () => {
  const ram = await import("./run-audit-manifest.mjs"); assert.equal(typeof ram.rebuildRunAuditManifestsAfterPush, "function");
  const { root, bundle, store, publication } = await pushedFixture(); assert.equal((await main(["export", "--root", root, "--to", store])).status, "exported", "revision 1 was exported at the close");
  const result = ram.rebuildRunAuditManifestsAfterPush({ root, publication, store });
  assert.equal(result.status, "rebuilt"); assert.equal(result.export.status, "exported"); assert.equal(result.readback.verdict, "match"); assert.deepEqual(result.openItems, []);
  assert.deepEqual(readFileSync(join(storeDir(store), "run-audit-manifest.json")), readFileSync(join(bundle, "run-audit-manifest.json")), "the earlier version stays in the store");
  const second = JSON.parse(readFileSync(join(storeDir(store), REVISION(2)), "utf8")); assert.equal(second.revision, 2);
  for (const receipt of second.receipts) assert.equal(sha(readFileSync(join(store, "objects", receipt.sha256))), receipt.sha256, "every receipt of the new revision is in the store, content-addressed");
  const back = await main(["readback", "--root", root, "--from", store]); assert.equal(back.verdict, "match");
  assert.deepEqual(back.runs[0].entries.filter((entry) => entry.kind === "manifest").map((entry) => [entry.path, entry.state]), [["run-audit-manifest.json", "match"], [REVISION(2), "match"]], "both revisions read back");
  assert.equal((await main(["export", "--root", root, "--to", store])).status, "exported", "a later plain export of the same bytes is a no-op");
  writeFileSync(join(storeDir(store), REVISION(2)), "changed\n"); assert.equal((await main(["readback", "--root", root, "--from", store])).verdict, "mismatch");
  unlinkSync(join(storeDir(store), REVISION(2)));
  const missing = await main(["readback", "--root", root, "--from", store]); assert.equal(missing.verdict, "missing"); assert.ok(missing.runs[0].entries.some((entry) => entry.path === REVISION(2) && entry.state === "missing-in-store"));
});

test("AD5 an export or readback that fails after the push is a named open item and never an exception: the local revision stays, the result does not undo anything", async () => {
  const ram = await import("./run-audit-manifest.mjs"); assert.equal(typeof ram.rebuildRunAuditManifestsAfterPush, "function");
  const { root, store, publication } = await pushedFixture();
  const inside = ram.rebuildRunAuditManifestsAfterPush({ root, publication, store: join(root, "store") });
  assert.equal(inside.status, "rebuilt", "the rebuild itself succeeded"); assert.equal(inside.export, null); assert.match(inside.openItems[0], /^AUDIT-MANIFEST-EXPORT-REFUSED RAM-STORE-INSIDE-REPO: .*repair: /u); assert.equal(existsSync(join(root, "store")), false);
  const idle = ram.rebuildRunAuditManifestsAfterPush({ root, publication, store: null }); assert.deepEqual(idle.openItems, []); assert.equal(idle.export?.code, "AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED");
  const configuredIdle = ram.rebuildRunAuditManifestsAfterPush({ root, publication, store: null, storeConfigured: true }); assert.match(configuredIdle.openItems[0], /^AUDIT-MANIFEST-EXPORT-NOT-RUN .*repair: .*audit-bundle\.mjs export --root .* --to /u);
  mkdirSync(join(store, ".."), { recursive: true }); writeFileSync(store, "a file"); // a store that is a file: the export refuses, the call still returns
  const blocked = ram.rebuildRunAuditManifestsAfterPush({ root, publication, store });
  assert.match(blocked.openItems[0], /^AUDIT-MANIFEST-EXPORT-REFUSED RAM-STORE-NOT-DIRECTORY/u); assert.equal(blocked.runs[0].revision, 2, "the local revision is kept");
  const plain = await bundleFixture(); spawnSync("git", ["init", "-q", plain.root]); rmSync(join(plain.bundle, "run-audit-manifest.json"));
  const none = ram.rebuildRunAuditManifestsAfterPush({ root: plain.root, publication, store: plain.store }); assert.equal(none.status, "no-run-manifest"); assert.deepEqual(none.openItems, [], "a project without a run manifest has nothing to export and no open item");
  const drifted = await pushedFixture(); const target = JSON.parse(readFileSync(join(drifted.bundle, "run-audit-manifest.json"), "utf8")).receipts[0].path; writeFileSync(join(drifted.bundle, target), "drifted after the build");
  const refused = ram.rebuildRunAuditManifestsAfterPush({ root: drifted.root, publication: drifted.publication, store: drifted.store }); assert.equal(refused.status, "refused"); assert.match(refused.openItems[0], /^AUDIT-MANIFEST-REBUILD-REFUSED RAM-RECEIPT-DRIFT/u);
});

test("AD8 the first publication is kept: a later push or a bundle outside the pushed history gives no new revision, only a new receipt does", async () => {
  const ram = await import("./run-audit-manifest.mjs"); assert.equal(typeof ram.rebuildRunAuditManifestsAfterPush, "function");
  const { root, bundle, publication } = await pushedFixture(); const git = (...args) => spawnSync("git", ["-C", root, "-c", "user.name=x", "-c", "user.email=x@example.invalid", ...args], { encoding: "utf8" }).stdout.trim();
  git("commit", "--allow-empty", "-qm", "one"); const one = git("rev-parse", "HEAD"); git("commit", "--allow-empty", "-qm", "two"); const two = git("rev-parse", "HEAD");
  const outside = await extraBundle(root, two); assert.ok(outside.endsWith(two)); // a bundle whose commit is not in the history of the pushed commit `one`
  const first = ram.rebuildRunAuditManifestsAfterPush({ root, publication: { ...publication, commit: one }, store: null });
  assert.deepEqual(first.runs.map((run) => [run.commit, run.revision, run.state]).sort(), [[COMMIT, 2, "revised"], [two, 1, "skipped"]].sort(), "the bundle outside the pushed history is left alone");
  const common = gitOut(root, "rev-parse", "--path-format=absolute", "--git-common-dir"); const dir = join(common, "agent-pipeline", "run-audit-manifests", FEATURE);
  assert.equal(existsSync(join(dir, two)), false, "nothing was kept for the skipped bundle");
  const later = ram.rebuildRunAuditManifestsAfterPush({ root, publication: { commit: two, status: "confirmed", recordedAt: "2026-12-04T09:00:00.000Z" }, store: null });
  assert.equal(later.runs.find((run) => run.commit === COMMIT).state, "unchanged", "a later push names no new revision"); assert.equal(existsSync(join(dir, COMMIT, REVISION(3))), false);
  assert.equal(JSON.parse(readFileSync(join(dir, COMMIT, REVISION(2)), "utf8")).publication.commit, one, "the first publication stays");
  const { writeAuditProofFollowUp } = await import("./audit-proof-collection.mjs");
  assert.equal(writeAuditProofFollowUp({ root, bundleDir: `audit-bundles/${FEATURE}/${COMMIT}`, approvedCommit: "d".repeat(40), proofs: [{ kind: "release-preflight", proof: signedProof("3".repeat(64)) }] }).status, "written");
  const third = ram.rebuildRunAuditManifestsAfterPush({ root, publication: { commit: two, status: "confirmed", recordedAt: "2026-12-04T09:00:00.000Z" }, store: null });
  assert.equal(third.runs.find((run) => run.commit === COMMIT).revision, 3, "a new receipt raises the revision");
  const revised = JSON.parse(readFileSync(join(dir, COMMIT, REVISION(3)), "utf8")); assert.equal(revised.publication.commit, one); assert.ok(revised.receipts.some((receipt) => receipt.kind === "push" && receipt.path.endsWith("release-preflight.json")), "the release proof is listed");
  assert.equal(verifyAuditBundleSync({ bundleRoot: bundle }).status, "verified");
});

test("AD6 revision and publication are optional keys of the manifest: an old manifest still validates, and a revision that is not a counter, a publication without a revision or a changed field does not", async () => {
  const ram = await import("./run-audit-manifest.mjs"); assert.equal(typeof ram.reviseRunAuditManifest, "function", "the kernel builds the next revision");
  const { bundle, publication } = await pushedFixture(); const old = manifestOf(bundle); assert.equal(ram.validateRunAuditManifest(old).ok, true, "a manifest without the new keys is what every existing bundle holds");
  const next = ram.reviseRunAuditManifest(old, { revision: 2, receipts: old.receipts, publication }); assert.equal(ram.validateRunAuditManifest(next).ok, true); assert.equal(next.revision, 2);
  const { manifestSha256, ...rest } = next; assert.equal(manifestSha256, canonicalSha256(rest), "the self-digest is recomputed over the revision");
  assert.notEqual(next.manifestSha256, old.manifestSha256);
  const rewrap = (value) => ram.validateRunAuditManifest({ ...value, manifestSha256: canonicalSha256((({ manifestSha256: _drop, ...others }) => others)(value)) });
  assert.equal(rewrap({ ...rest, revision: 1 }).ok, false, "revision 1 is the manifest without the key"); assert.equal(rewrap({ ...rest, revision: "2" }).ok, false);
  const { revision: _revision, ...noRevision } = rest; assert.equal(rewrap(noRevision).ok, false, "a publication needs a revision"); assert.equal(rewrap({ ...rest, publication: { ...publication, status: "differs" } }).ok, false); assert.equal(rewrap({ ...rest, publication: { ...publication, remote: "origin" } }).ok, false, "no further key");
  assert.equal(ram.validateRunAuditManifest({ ...next, featureId: "other-feature" }).ok, false, "a changed field breaks the own digest");
  for (const bad of [{ path: "scratch/x.json", kind: "push", sha256: "a".repeat(64) }, { path: "/abs/x", kind: "push", sha256: "a".repeat(64) }]) assert.equal(rewrap({ ...rest, receipts: [...rest.receipts, bad] }).ok, false, "a receipt stays a path in the bundle");
});

// C75 AJ (follow-up of AD, PO tile A8; closest accepted criterion AC-264): the push proof is written AFTER the readback record, so the follow-up writers rebuild the manifest again; the readback route carries the store. Written before the change.
test("AJ1 the proof follow-up raises the revision and lists the proof, a repeat leaves it unchanged, and a failing rebuild is a named open item and never an exception", async () => {
  const followUp = await import("../scripts/audit-proof-followup.mjs"); assert.equal(typeof followUp.rebuildManifestsAfterFollowUp, "function", "the follow-up writers share one rebuild step");
  const ram = await import("./run-audit-manifest.mjs"); const { root, bundle, store } = await bundleFixture(); spawnSync("git", ["init", "-q", root]);
  const publication = { commit: PUSHED, status: "confirmed", recordedAt: PUSHED_AT };
  assert.equal(ram.rebuildRunAuditManifestsAfterPush({ root, publication, store: null }).runs[0].revision, 2, "the readback record rebuilt revision 2 before the proof existed");
  const { writeAuditProofFollowUp } = await import("./audit-proof-collection.mjs");
  assert.equal(writeAuditProofFollowUp({ root, bundleDir: `audit-bundles/${FEATURE}/${COMMIT}`, approvedCommit: PUSHED, proofs: [{ kind: "push", proof: signedProof("2".repeat(64)) }] }).status, "written");
  const common = gitOut(root, "rev-parse", "--path-format=absolute", "--git-common-dir"); const dir = join(common, "agent-pipeline", "run-audit-manifests", FEATURE, COMMIT);
  const done = followUp.rebuildManifestsAfterFollowUp({ root, head: PUSHED, store });
  assert.equal(done.runAuditManifest.runs[0].revision, 3, JSON.stringify(done)); assert.equal(done.runAuditManifest.runs[0].state, "revised");
  const third = JSON.parse(readFileSync(join(dir, REVISION(3)), "utf8")); assert.ok(third.receipts.some((receipt) => receipt.kind === "push" && /proofs\/.*push\.json$/u.test(receipt.path)), "the push proof is listed");
  assert.equal(JSON.parse(readFileSync(join(dir, REVISION(2)), "utf8")).receipts.some((receipt) => /proofs\/.*push\.json$/u.test(receipt.path)), false, "revision 2 did not hold it");
  assert.equal(existsSync(join(storeDir(store), REVISION(3))), true, "the store holds the revision with the proof"); assert.deepEqual(done.openItems ?? [], []);
  const bytes = readFileSync(join(dir, REVISION(3)));
  assert.equal(followUp.rebuildManifestsAfterFollowUp({ root, head: PUSHED, store }).runAuditManifest.runs[0].state, "unchanged", "a repeat is idempotent"); assert.equal(existsSync(join(dir, REVISION(4))), false); assert.deepEqual(readFileSync(join(dir, REVISION(3))), bytes);
  const idleHome = mkdtempSync(join(tmpdir(), "aj1-idle-")); const savedEnv = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, PIPELINE_AUDIT_STORE: process.env.PIPELINE_AUDIT_STORE };
  try {
    process.env.HOME = idleHome; process.env.USERPROFILE = idleHome; delete process.env.PIPELINE_AUDIT_STORE;
    const idle = followUp.rebuildManifestsAfterFollowUp({ root, head: PUSHED, store: null });
    assert.equal(idle.openItems, undefined, "unconfigured store emits no open item");
    assert.equal(idle.runAuditManifest?.export?.code, "AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED");
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(idleHome, { recursive: true, force: true });
  }
  const broken = followUp.rebuildManifestsAfterFollowUp({ root: join(root, "absent"), head: PUSHED, store }); assert.match(broken.openItems[0], /^AUDIT-MANIFEST-REBUILD-REFUSED /u, "a failure is an open item, never a throw");
  const plain = await bundleFixture(); spawnSync("git", ["init", "-q", plain.root]); rmSync(join(plain.bundle, "run-audit-manifest.json")); assert.deepEqual(followUp.rebuildManifestsAfterFollowUp({ root: plain.root, head: PUSHED, store: plain.store }), {}, "a project without a run manifest gets nothing added");
  assert.equal(verifyAuditBundleSync({ bundleRoot: bundle }).status, "verified");
});

test("AJ3 the guard admits publication-readback record --audit-store only in the export's pinned shape (this root, an absolute store outside it, a ready session) and no other record shape", () => {
  const root = process.cwd(); const store = join(tmpdir(), "aj-evidence-store"); const READBACK = fileURLToPath(new URL("../scripts/publication-readback.mjs", import.meta.url)); const node = (args) => `node ${READBACK} ${args}`;
  const base = `record --root ${root} --remote origin --destination refs/heads/main`;
  for (const args of [`${base} --audit-store ${store}`, `${base} --candidate ${"a".repeat(40)} --target-sha256 ${"b".repeat(64)} --audit-store ${store}`, `record --audit-store ${store} --destination refs/heads/main --remote origin --root ${root}`]) assert.equal(isSanctionedLifecycleCommand(node(args), root), true, args);
  for (const args of [base, `inspect --root ${root}`, `inspect --root ${root} --audit-store ${store}`, `${base} --audit-store relative/store`, `${base} --audit-store ${root}`, `${base} --audit-store ${root}/store`, `${base} --audit-store ${store}/../x`, `${base} --audit-store ${store} --audit-store ${store}`,
    `record --root /elsewhere --remote origin --destination refs/heads/main --audit-store ${store}`, `record --root ${root} --remote origin --audit-store ${store}`, `${base} --destination refs/heads/other --audit-store ${store}`, `${base} --audit-store ${store} --extra`, `${base} --audit-store ${store} stray`, `${base} --audit-store`,
    `${base} --candidate main --audit-store ${store}`, `${base} --target-sha256 abc --audit-store ${store}`, `${base} --to ${store}`]) assert.equal(isSanctionedLifecycleCommand(node(args), root), false, args);
  assert.equal(isSanctionedLifecycleCommand(node(`${base} --audit-store ${store}`), root, { notReady: true }), false, "a write outside the repository is a ready-session lane, like the export");
});

// C75 AK2 (PO tile 2026-12-03; closest accepted criterion AC-264): the independent audit store is one machine-plane setting that every post-push step reads. Written before the change.
const machineHome = (auditStore) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ak2-home-")));
  if (auditStore !== undefined) { mkdirSync(join(home, ".agent-pipeline"), { recursive: true }); writeFileSync(join(home, ".agent-pipeline", "machine.json"), `${JSON.stringify({ schema: "pipeline.machine-plane.v1", poKeyDirectory: null, pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, updatedAt: "2026-12-03T00:00:00.000Z", auditStore })}\n`); }
  return home;
};

test("AK2-1 the resolver prefers the explicit flag over the machine plane over PIPELINE_AUDIT_STORE over none, and names the source", async () => {
  const { resolveAuditStore } = await import("./run-audit-manifest.mjs"); const plane = join(tmpdir(), "ak2-plane-store"); const home = machineHome(plane); const bare = machineHome(); const env = { PIPELINE_AUDIT_STORE: join(tmpdir(), "ak2-env-store") };
  try {
    const dependencies = { homedirFn: () => home }; const none = { homedirFn: () => bare };
    assert.deepEqual(resolveAuditStore({ flag: "/x/flag", env, dependencies }), { store: "/x/flag", source: "flag" });
    assert.deepEqual(resolveAuditStore({ env, dependencies }), { store: plane, source: "machine-plane" });
    assert.deepEqual(resolveAuditStore({ env, dependencies: none }), { store: env.PIPELINE_AUDIT_STORE, source: "environment" });
    assert.deepEqual(resolveAuditStore({ env: {}, dependencies: none }), { store: null, source: "none" }, "a machine with no setting behaves as before");
    assert.deepEqual(resolveAuditStore({ flag: null, env: { PIPELINE_AUDIT_STORE: "" }, dependencies: none }), { store: null, source: "none" });
  } finally { rmSync(home, { recursive: true, force: true }); rmSync(bare, { recursive: true, force: true }); }
});

test("AK2-2 an invalid machine-plane value is a named open item, never a crash, and falls through to the environment", async () => {
  const { resolveAuditStore } = await import("./run-audit-manifest.mjs"); const home = machineHome("relative/store"); const env = { PIPELINE_AUDIT_STORE: join(tmpdir(), "ak2-env-store") };
  try {
    const bad = resolveAuditStore({ env: {}, dependencies: { homedirFn: () => home } });
    assert.equal(bad.store, null); assert.equal(bad.source, "none"); assert.match(bad.openItem, /^audit store setting invalid: MP-AUDIT-STORE/u);
    const fell = resolveAuditStore({ env, dependencies: { homedirFn: () => home } }); assert.equal(fell.store, env.PIPELINE_AUDIT_STORE); assert.match(fell.openItem, /^audit store setting invalid: /u);
    assert.doesNotThrow(() => resolveAuditStore({ env: {}, dependencies: { homedirFn: () => { throw new Error("no home"); } } }));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("AK2-3 the proof follow-up reads the machine-plane store when no flag is given, and shows the invalid setting as an open item", async () => {
  const followUp = await import("../scripts/audit-proof-followup.mjs"); const { root, store } = await bundleFixture(); spawnSync("git", ["init", "-q", root]);
  const home = machineHome(store); const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, PIPELINE_AUDIT_STORE: process.env.PIPELINE_AUDIT_STORE };
  try {
    process.env.HOME = home; process.env.USERPROFILE = home; delete process.env.PIPELINE_AUDIT_STORE;
    const done = followUp.rebuildManifestsAfterFollowUp({ root, head: PUSHED, store: null });
    assert.ok(done.runAuditManifest, JSON.stringify(done)); assert.deepEqual(done.openItems ?? [], [], "the store came from the machine plane: no EXPORT-NOT-RUN item"); assert.equal(existsSync(join(store, "runs", FEATURE, COMMIT)), true);
    writeFileSync(join(home, ".agent-pipeline", "machine.json"), readFileSync(join(home, ".agent-pipeline", "machine.json"), "utf8").replace(JSON.stringify(store), JSON.stringify("relative/store")));
    const bad = followUp.rebuildManifestsAfterFollowUp({ root, head: PUSHED, store: null }); assert.ok(bad.openItems.some((item) => /^audit store setting invalid: /u.test(item)), JSON.stringify(bad)); assert.ok(bad.openItems.some((item) => /^AUDIT-MANIFEST-EXPORT-NOT-RUN /u.test(item)));
  } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } rmSync(home, { recursive: true, force: true }); }
});

test("AK2-4 the guard admits audit-proof-followup --audit-store only in the pinned store shape (this root, remote, branch destination, an absolute store outside the root, a ready session)", () => {
  const root = process.cwd(); const store = join(tmpdir(), "ak2-evidence-store"); const FOLLOW = fileURLToPath(new URL("../scripts/audit-proof-followup.mjs", import.meta.url)); const node = (args) => `node ${FOLLOW} ${args}`;
  const base = `--root ${root} --remote origin --destination refs/heads/main`;
  for (const args of [`${base} --audit-store ${store}`, `--audit-store ${store} --destination refs/heads/main --remote origin --root ${root}`]) assert.equal(isSanctionedLifecycleCommand(node(args), root), true, args);
  for (const args of [base, `${base} --audit-store relative/store`, `${base} --audit-store ${root}/store`, `${base} --audit-store ${store}/../x`, `${base} --audit-store ${store} --audit-store ${store}`, `--root /elsewhere --remote origin --destination refs/heads/main --audit-store ${store}`,
    `--root ${root} --remote origin --audit-store ${store}`, `${base} --audit-store ${store} --extra`, `${base} --audit-store ${store} stray`, `${base} --audit-store`, `${base} --candidate ${"a".repeat(40)} --audit-store ${store}`, `${base} --to ${store}`, `record ${base} --audit-store ${store}`]) assert.equal(isSanctionedLifecycleCommand(node(args), root), false, args);
  assert.equal(isSanctionedLifecycleCommand(node(`${base} --audit-store ${store}`), root, { notReady: true }), false, "a write outside the repository is a ready-session lane");
});

// GF16-38: unconfigured audit store reports AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED (informational, empty openItems), while a configured store that did not run keeps AUDIT-MANIFEST-EXPORT-NOT-RUN.
test("GF16-38: unconfigured store emits AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED without an open item; configured-but-unrun keeps NOT-RUN", async () => {
  const ram = await import("./run-audit-manifest.mjs");
  const { root, publication } = await pushedFixture();
  const unconfigured = ram.rebuildRunAuditManifestsAfterPush({ root, publication, store: null });
  assert.deepEqual(unconfigured.openItems, []);
  assert.equal(unconfigured.export?.code, "AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED");
  assert.match(unconfigured.export?.message ?? "", /AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED/u);
  const configuredUnrun = ram.rebuildRunAuditManifestsAfterPush({ root, publication, store: null, storeConfigured: true });
  assert.match(configuredUnrun.openItems[0], /^AUDIT-MANIFEST-EXPORT-NOT-RUN /u);
});

// GF17-1a / GF17-1b / GF17-7 (AC-264): runner-matching pluginVersion, honest ledger completeness, and machine-readable feature audit index.
test("GF17-1a: run audit manifest selects pluginVersion from the manifest matching runFacts.runner", async () => {
  const codex = await bundleFixture({ runFacts: { runner: "codex" } });
  const codexManifest = manifestOf(codex.bundle);
  assert.match(codexManifest.pluginVersion ?? "", /\+codex\./u);
  assert.doesNotMatch(codexManifest.pluginVersion ?? "", /\+claude\./u);

  const agy = await bundleFixture({ runFacts: { runner: "antigravity" } });
  const agyManifest = manifestOf(agy.bundle);
  assert.match(agyManifest.pluginVersion ?? "", /\+antigravity\./u);
  assert.doesNotMatch(agyManifest.pluginVersion ?? "", /\+claude\./u);

  const ram = await import("./run-audit-manifest.mjs");
  const omitted = ram.buildRunAuditManifest({ featureId: FEATURE, candidate: { commit: COMMIT, tree: TREE }, runFacts: { runner: "codex" } });
  assert.equal(omitted.pluginVersion, null, "explicitly omitted pluginVersion stays null in buildRunAuditManifest");
});

test("GF17-1b: ramAssemble downgrades ledger.completeness to partial when child tokens, phase timings, or readiness model are unobserved", async () => {
  const ram = await import("./run-audit-manifest.mjs");
  const allPhases = Object.fromEntries(ram.RUN_AUDIT_PHASES.map((phase) => [phase, { start: "2026-12-03T10:00:00Z", end: "2026-12-03T10:01:00Z", netAgentMs: 1000 }]));
  const completeLedger = { runner: "codex", completeness: "complete", incompleteReasons: [], roles: [
    { role: "main", sessions: 1, tokens: { input: 10, output: 5, cacheWrite: 0, cacheRead: 2 } },
    { role: "goldfish", sessions: 0, tokens: null },
    { role: "critic", sessions: 0, tokens: null },
    { role: "readiness", sessions: 0, tokens: null },
    { role: "unclassified", sessions: 0, tokens: null },
  ] };
  const built = ram.buildRunAuditManifest({
    featureId: FEATURE, candidate: { commit: COMMIT, tree: TREE },
    dispatches: [{ taskId: "T-1", agentType: "goldfish-deep", model: "gpt-6-sol" }],
    runFacts: { runner: "codex", ledger: completeLedger },
  });
  assert.equal(built.ledger.completeness, "partial");
  assert.deepEqual(built.ledger.incompleteReasons, ["child-tokens-unobserved", "phase-timings-unobserved", "readiness-model-unobserved"]);

  const withPhases = ram.buildRunAuditManifest({
    featureId: FEATURE, candidate: { commit: COMMIT, tree: TREE },
    dispatches: [],
    runFacts: { runner: "codex", ledger: completeLedger, phases: allPhases },
  });
  assert.equal(withPhases.ledger.completeness, "partial");
  assert.deepEqual(withPhases.ledger.incompleteReasons, ["child-tokens-unobserved", "readiness-model-unobserved"]);
});

test("GF17-7: buildFeatureAuditIndex returns a compact deterministic feature audit index", async () => {
  const bundleMod = await import("./audit-bundle.mjs");
  assert.equal(typeof bundleMod.buildFeatureAuditIndex, "function");
  const { bundle } = await bundleFixture({ runFacts: { runner: "codex", ledger: LEDGER } });
  const manifest = manifestOf(bundle);
  const index = bundleMod.buildFeatureAuditIndex(manifest);
  assert.equal(index.schema, "pipeline.feature-audit-index.v1");
  assert.equal(index.featureId, FEATURE);
  assert.deepEqual(index.candidate, { commit: COMMIT, tree: TREE });
  assert.equal(index.runner, "codex");
  assert.equal(index.pluginVersion, manifest.pluginVersion);
  assert.equal(index.manifestSha256, manifest.manifestSha256);
  assert.equal(index.completeness, "partial");
  assert.ok(index.incompleteReasons.includes("child-tokens-unobserved"));
  assert.ok(Array.isArray(index.receiptsByKind.verify) && index.receiptsByKind.verify.length > 0);
  assert.ok(index.rolesSummary.elephant && index.rolesSummary.goldfish);
  assert.equal(index.publication, null);
  assert.deepEqual(index, bundleMod.buildFeatureAuditIndex(manifest));
  assert.equal(bundleMod.buildFeatureAuditIndex(null), null);
});

test("C81-W7-2A: audit-proof-followup.mjs no longer returns not-applicable for non-consumer feature repos", async () => {
  const followUp = await import("../scripts/audit-proof-followup.mjs");
  const { root } = await bundleFixture();
  try {
    mkdirSync(join(root, "plugins", "pipeline-core"), { recursive: true });
    writeFileSync(join(root, "plugins", "pipeline-core", "plugin.json"), JSON.stringify({ name: "pipeline-core" }));
    const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    assert.equal(git("init", "-q", "-b", "main").status, 0);
    assert.equal(git("config", "user.name", "Fixture").status, 0);
    assert.equal(git("config", "user.email", "fixture@example.invalid").status, 0);
    assert.equal(git("add", "-A").status, 0);
    assert.equal(git("commit", "-q", "-m", "init").status, 0);
    const head = git("rev-parse", "HEAD").stdout.trim();

    const unpublished = followUp.runAuditProofFollowUp({ root, remote: "origin", destination: "refs/heads/main" });
    assert.notEqual(unpublished.status, "not-applicable", JSON.stringify(unpublished));
    assert.equal(unpublished.status, "not-published");

    assert.equal(git("update-ref", "refs/remotes/origin/main", head).status, 0);
    const noApproval = followUp.runAuditProofFollowUp({ root, remote: "origin", destination: "refs/heads/main" });
    assert.notEqual(noApproval.status, "not-applicable", JSON.stringify(noApproval));
    assert.equal(noApproval.status, "no-push-approval");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C99-A: buildRunAuditManifest classifies critic-high-risk as critic and browser-verifier as browser-verifier and validates cleanly", async () => {
  const ram = await import("./run-audit-manifest.mjs");
  const built = ram.buildRunAuditManifest({
    featureId: FEATURE,
    candidate: { commit: COMMIT, tree: TREE },
    receipts: [],
    dispatches: [
      { taskId: "C-1", agentType: "pipeline-core:critic-high-risk", model: "claude-opus-4-6" },
      { taskId: "BV-1", agentType: "browser-verifier", model: "flash" },
    ],
    criticRounds: [],
    pluginVersion: "0.7.0",
  });
  assert.equal(ram.validateRunAuditManifest(built).ok, true, JSON.stringify(ram.validateRunAuditManifest(built).findings));
  assert.equal(built.roles.find((entry) => entry.id === "C-1")?.role, "critic");
  assert.equal(built.roles.find((entry) => entry.id === "BV-1")?.role, "browser-verifier");
});
