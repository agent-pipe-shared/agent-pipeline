#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";import { tmpdir } from "node:os";
import { join } from "node:path";
import { featurePackageArtifactPath, planFeaturePackageBootstrap, planFeaturePackageReconcile, planFeaturePackageTransition, validateFeaturePackage, validateFeatureTopology } from "./feature-package-topology.mjs";
import { readFileSync } from "node:fs";

const root = mkdtempSync(join(tmpdir(), "feature-topology-"));
const hash = (value) => createHash("sha256").update(value).digest("hex");
const fileIn = (base, path, bytes) => { mkdirSync(join(base, path, ".."), { recursive: true }); writeFileSync(join(base, path), bytes); return { path, sha256: hash(bytes) }; };
const file = (path, bytes) => fileIn(root, path, bytes);
try {
  const id = "safe-feature"; const base = `specs/${id}`;
  const artifacts = [
    ["prd", "prd.md", true, "mutable", "active"], ["spec", "spec.md", true, "mutable", "active"], ["acceptance", "acceptance.md", true, "mutable", "active"], ["result", "result.md", true, "append-only", "retain"], ["candidate-evidence", "evidence/verify.json", false, "immutable", "retain"],
  ].map(([klass, name, authority, mutability, retention]) => ({ class: klass, ...file(`${base}/${name}`, `${klass}\n`), authority, mutability, retention }));
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id, rigor: 2 }, state: "verifying", artifacts, candidate: { commit: "a".repeat(40), tree: "b".repeat(40) }, supersedes: null };
  file(`${base}/lifecycle.json`, `${JSON.stringify(manifest)}\n`);
  assert.equal(validateFeatureTopology(root).ok, true);
  assert.equal(planFeaturePackageTransition(root, `${base}/lifecycle.json`, "completed").status, "preview");
  // 17: a refused step names the admitted next states instead of leaving the chain to be read from the source.
  const skipped = planFeaturePackageTransition(root, `${base}/lifecycle.json`, "approved");
  assert.equal(skipped.status, "rejected");
  assert.equal(skipped.reason, "invalid-transition");
  assert.equal(skipped.from, "verifying");
  assert.match(skipped.repair, /from verifying the admitted next states are completed, implementing/u);
  assert.match(skipped.repair, /draft > awaiting-approval > approved > implementing > verifying > completed/u);
  // C21C: the one way out of `completed`: the active feature, HEAD moved past the candidate, and a registered passing Verify for exactly that HEAD.
  {
    const c21 = "completed-feature"; const c21Base = `specs/${c21}`;
    const oldCandidate = { commit: "a".repeat(40), tree: "b".repeat(40) }; const newHead = { commit: "c".repeat(40), tree: "d".repeat(40) };
    const c21Artifact = (klass, name, authority, mutability, retention, bytes = `${klass}\n`) => ({ class: klass, ...file(`${c21Base}/${name}`, bytes), authority, mutability, retention });
    const c21Base5 = [c21Artifact("prd", "prd.md", true, "mutable", "active"), c21Artifact("spec", "spec.md", true, "mutable", "active"), c21Artifact("acceptance", "acceptance.md", true, "mutable", "active"), c21Artifact("result", "result.md", true, "append-only", "retain")];
    const passing = (head) => JSON.stringify({ schema: "pipeline.verify-evidence.v0", exitCode: 0, commit: head.commit, tree: head.tree, candidate: head });
    const write = (evidenceFor) => file(`${c21Base}/lifecycle.json`, `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: c21, rigor: 2 }, state: "completed", artifacts: [...c21Base5, c21Artifact("candidate-evidence", "evidence/verify.json", false, "immutable", "retain", passing(evidenceFor))], candidate: oldCandidate, supersedes: null })}\n`);
    const plan = (options) => planFeaturePackageTransition(root, `${c21Base}/lifecycle.json`, "verifying", options);
    write(newHead);
    const rebinding = plan({ head: newHead, activeFeatureId: c21 });
    assert.equal(rebinding.status, "preview", JSON.stringify(rebinding)); assert.deepEqual(rebinding.candidate, newHead); assert.equal(rebinding.from, "completed");
    assert.equal(plan({ head: oldCandidate, activeFeatureId: c21 }).reason, "invalid-transition", "HEAD did not move: nothing to requalify");
    assert.equal(plan({ head: newHead, activeFeatureId: "another-feature" }).reason, "invalid-transition", "a closed or foreign feature stays completed");
    assert.equal(plan({ head: newHead }).reason, "invalid-transition", "no active feature named");
    assert.match(plan({ head: newHead }).repair, /returns to verifying only when HEAD has moved/u);
    write(oldCandidate);
    assert.equal(plan({ head: newHead, activeFeatureId: c21 }).reason, "verify-evidence-required", "no Verify for the new HEAD, no rebinding");
    // C28 (PO decision 2026-11-11): the second exit of `completed`, to `implementing`, only for a feature State proves to be in a correction round (a declined acceptance retired its Result).
    const correction = (options) => planFeaturePackageTransition(root, `${c21Base}/lifecycle.json`, "implementing", options);
    const returned = correction({ correctionRoundFeatureId: c21 });
    assert.equal(returned.status, "preview", JSON.stringify(returned)); assert.equal(returned.from, "completed"); assert.equal(returned.to, "implementing");
    assert.equal(returned.candidate, undefined, "no candidate is bound on the way back; the move to verifying rebinds it");
    assert.equal(correction({}).reason, "invalid-transition", "without the proof of a correction round a completed package stays completed");
    assert.equal(correction({ correctionRoundFeatureId: "another-feature" }).reason, "invalid-transition", "a foreign feature is not in a correction round");
    // C73 S5c: with an acceptance recorded the active feature alone is still no correction round (this pin is the original one, run on a package that has a record).
    const acceptanceMark = "<!-- close-acceptance:begin -->\n## Human acceptance\n<!-- close-acceptance:end -->\n";
    fileIn(root, `${c21Base}/evidence/human-acceptance.md`, acceptanceMark);
    assert.equal(correction({ activeFeatureId: c21 }).reason, "invalid-transition", "an active feature alone is not a correction round");
    rmSync(join(root, c21Base, "evidence", "human-acceptance.md"));
    assert.match(correction({}).repair, /to implementing only after a declined acceptance/u);
    // C73 S5c (Greenfield 2026-11-30, AGY 070_15; AC-264 closest, PRD and Spec unchanged): a close that stopped before the acceptance (triage receipts, their overflow) left the package `completed`, and the agent that decides to fix code had no
    // route back to `implementing` except a PO override. The one admitted case: the ACTIVE feature and NO acceptance on record anywhere (neither of the three places nor a signature proof). Never a recorded or signed acceptance.
    const stopped = correction({ activeFeatureId: c21 });
    assert.equal(stopped.status, "preview", JSON.stringify(stopped)); assert.equal(stopped.from, "completed"); assert.equal(stopped.to, "implementing");
    assert.equal(stopped.candidate, undefined, "no candidate is bound on the way back; the move to verifying rebinds it");
    assert.equal(correction({ activeFeatureId: "another-feature" }).reason, "invalid-transition", "a foreign or closed feature stays completed");
    assert.equal(correction({}).reason, "invalid-transition", "no active feature named");
    fileIn(root, `${c21Base}/evidence/acceptance-signature-request.json`, "{}\n");
    assert.equal(correction({ activeFeatureId: c21 }).status, "preview", "the signing request the stop itself printed is no acceptance");
    for (const place of ["evidence/human-acceptance.md", "evidence/acceptance-signature-proof.json"]) {
      fileIn(root, `${c21Base}/${place}`, place.endsWith("md") ? acceptanceMark : "{}\n");
      const refused = correction({ activeFeatureId: c21 });
      assert.equal(refused.reason, "invalid-transition", `${place}: a recorded or signed acceptance is never left`);
      assert.match(refused.repair, /acceptance is recorded or signed/u, "and the refusal says why");
      rmSync(join(root, c21Base, "evidence", place.split("/")[1]));
    }
    // SIGNED but not yet recorded: the PO's proof lands in scratch/ first and the close copies it into the evidence folder only when the rerun with --acceptance-proof records it. Bound to the candidate the package is bound to,
    // never to file existence (scratch/ is untracked and old proofs stay there): a proof for another candidate leaves the route open, a proof beside an unreadable request refuses and names the file.
    {
      const scratch = (name, text) => fileIn(root, `scratch/${name}`, text);
      const requestFor = (candidate) => `${JSON.stringify({ schema: "pipeline.feature-acceptance-request.v1", featureId: c21, candidate })}\n`;
      const hex = "0123456789abcdef";
      try {
        scratch(`acceptance-proof-${hex}.json`, "{}\n"); scratch(`acceptance-request-${hex}.json`, requestFor(newHead));
        assert.equal(correction({ activeFeatureId: c21 }).status, "preview", "a proof signed for another candidate does not close the route (scratch/ keeps old proofs)");
        scratch(`acceptance-request-${hex}.json`, requestFor(oldCandidate));
        const signed = correction({ activeFeatureId: c21 });
        assert.equal(signed.reason, "invalid-transition", "a proof signed for the candidate this package is bound to is a signed acceptance, recorded or not");
        assert.match(signed.repair, /acceptance is recorded or signed/u); assert.match(signed.findings.join("\n"), new RegExp(`scratch/acceptance-proof-${hex}\\.json`, "u"), "and the refusal names the proof");
        rmSync(join(root, "scratch"), { recursive: true, force: true });
        const mergedHex = "fedcba9876543210";
        scratch(`acceptance-push-proof-${mergedHex}.json`, "{}\n"); scratch(`acceptance-push-request-${mergedHex}.json`, requestFor(oldCandidate));
        assert.equal(correction({ activeFeatureId: c21 }).reason, "invalid-transition", "the merged acceptance-and-push proof counts the same way");
        rmSync(join(root, "scratch"), { recursive: true, force: true });
        scratch(`acceptance-proof-${hex}.json`, "{}\n");
        const unreadable = correction({ activeFeatureId: c21 });
        assert.equal(unreadable.reason, "invalid-transition", "a proof without a readable request fails closed");
        assert.match(unreadable.findings.join("\n"), new RegExp(`scratch/acceptance-request-${hex}\\.json`, "u"), "and names the request that could not be read");
      } finally { rmSync(join(root, "scratch"), { recursive: true, force: true }); }
      assert.equal(correction({ activeFeatureId: c21 }).status, "preview", "no scratch folder: the route is open again");
    }
    // The registered acceptance artifact is the third place: a package whose acceptance.md carries the record.
    {
      const signedId = "signed-feature"; const signedBase = `specs/${signedId}`;
      const art = (klass, name, authority, mutability, retention, bytes = `${klass}\n`) => ({ class: klass, ...file(`${signedBase}/${name}`, bytes), authority, mutability, retention });
      file(`${signedBase}/lifecycle.json`, `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: signedId, rigor: 2 }, state: "completed", artifacts: [art("prd", "prd.md", true, "mutable", "active"), art("spec", "spec.md", true, "mutable", "active"), art("acceptance", "acceptance.md", true, "mutable", "active", acceptanceMark), art("result", "result.md", true, "append-only", "retain"), art("candidate-evidence", "evidence/verify.json", false, "immutable", "retain", passing(newHead))], candidate: oldCandidate, supersedes: null })}\n`);
      const refused = planFeaturePackageTransition(root, `${signedBase}/lifecycle.json`, "implementing", { activeFeatureId: signedId });
      assert.equal(refused.reason, "invalid-transition", JSON.stringify(refused));
    }
  }
  const bootstrapId = "bootstrap-feature";
  const bootstrapBase = `specs/${bootstrapId}`;
  const bootstrapPrd = file(`${bootstrapBase}/prd.md`, "# Bootstrap PRD\n");
  const bootstrapManifest = {
    schema: "pipeline.feature-package.v1", feature: { id: bootstrapId, rigor: 1 }, state: "draft",
    artifacts: [{ class: "prd", ...bootstrapPrd, authority: true, mutability: "mutable", retention: "active" }], candidate: null, supersedes: null,
  };
  const bootstrapPath = `${bootstrapBase}/lifecycle.json`;
  const proposal = { targetState: "draft", manifestBytes: `${JSON.stringify(bootstrapManifest)}\n` };
  const first = planFeaturePackageBootstrap(root, bootstrapPath, proposal);
  const second = planFeaturePackageBootstrap(root, bootstrapPath, structuredClone(proposal));
  assert.equal(first.status, "bootstrap-preview");
  assert.deepEqual(first, second);
  assert.equal(first.receipt.manifestSha256, hash(proposal.manifestBytes));
  const duplicateBootstrap = structuredClone(bootstrapManifest);
  duplicateBootstrap.artifacts.push(structuredClone(bootstrapManifest.artifacts[0]));
  const duplicatePreview = planFeaturePackageBootstrap(root, bootstrapPath, { targetState: "draft", manifestBytes: `${JSON.stringify(duplicateBootstrap)}\n` });
  assert.equal(duplicatePreview.status, "rejected");
  assert.match(duplicatePreview.findings.join("\n"), /exactly one artifact/u);
  file(`${bootstrapBase}/PRD.md`, "# Case collision\n");
  const collisionPreview = planFeaturePackageBootstrap(root, bootstrapPath, proposal);
  assert.equal(collisionPreview.status, "rejected");
  assert.match(collisionPreview.findings.join("\n"), /filesystem case-fold or Unicode-normalization collision/u);
  rmSync(join(root, `${bootstrapBase}/PRD.md`));
  assert.equal(planFeaturePackageBootstrap(root, bootstrapPath, { ...proposal, targetState: "approved" }).reason, "invalid-bootstrap-proposal");
  assert.equal(planFeaturePackageBootstrap(root, bootstrapPath, { targetState: "draft" }).reason, "invalid-bootstrap-proposal");
  assert.equal(planFeaturePackageBootstrap(root, `${bootstrapBase}/other.json`, proposal).reason, "invalid-bootstrap-manifest");
  file(`${base}/Result.md`, "conflicting result envelope\n");
  assert.match(validateFeatureTopology(root).findings.join("\n"), /filesystem case-fold or Unicode-normalization collision/u);
  rmSync(join(root, `${base}/Result.md`));
  file(`${base}/ſpec.md`, "compatibility-conflicting spec envelope\n");
  assert.match(validateFeatureTopology(root).findings.join("\n"), /filesystem case-fold or Unicode-normalization collision/u);
  rmSync(join(root, `${base}/ſpec.md`));
  manifest.artifacts[1].sha256 = "0".repeat(64); writeFileSync(join(root, `${base}/lifecycle.json`), JSON.stringify(manifest));
  assert.match(validateFeatureTopology(root).findings.join("\n"), /digest does not bind/u);
  console.log("feature-package-topology: 13 passed, 0 failed");
} finally { rmSync(root, { recursive: true, force: true }); }

// Regression guard: a clean forward-slash relative artifact path (the exact
// shape every real package uses) must validate OK on every platform,
// including native Windows, where a platform-default node:path normalize()
// would otherwise rewrite it to backslashes and reject it as unsafe.
const posixRoot = mkdtempSync(join(tmpdir(), "feature-topology-posix-path-"));
try {
  const id = "posix-path-feature"; const base = `specs/${id}`;
  const prd = fileIn(posixRoot, `${base}/prd.md`, "prd\n");
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id, rigor: 1 }, state: "draft", artifacts: [{ class: "prd", path: prd.path, sha256: prd.sha256, authority: true, mutability: "mutable", retention: "active" }], candidate: null, supersedes: null };
  fileIn(posixRoot, `${base}/lifecycle.json`, `${JSON.stringify(manifest)}\n`);
  assert.equal(validateFeatureTopology(posixRoot).ok, true);
  console.log("feature-package-topology: forward-slash path regression, 1 passed, 0 failed");
} finally { rmSync(posixRoot, { recursive: true, force: true }); }

// PHX-WP-MANIFEST-AMENDMENT: an `immutable` entry's digest may only differ
// from the prior manifest's recorded value in the same write that supplies a
// matching `amendment` record.
const amendmentRoot = mkdtempSync(join(tmpdir(), "feature-topology-amendment-"));
try {
  const id = "amendment-feature"; const base = `specs/${id}`;
  const originalSha256 = hash("original evidence\n");
  const rebound = fileIn(amendmentRoot, `${base}/evidence/candidate.json`, "rebound evidence\n");
  const previousManifest = {
    schema: "pipeline.feature-package.v1", feature: { id, rigor: 1 }, state: "abandoned",
    artifacts: [{ class: "candidate-evidence", path: rebound.path, sha256: originalSha256, authority: false, mutability: "immutable", retention: "retain" }],
    candidate: null, supersedes: null,
  };
  const manifestPath = `${base}/lifecycle.json`;
  const unamended = {
    ...previousManifest,
    artifacts: [{ class: "candidate-evidence", path: rebound.path, sha256: rebound.sha256, authority: false, mutability: "immutable", retention: "retain" }],
  };
  fileIn(amendmentRoot, manifestPath, `${JSON.stringify(unamended)}\n`);
  const unamendedResult = validateFeaturePackage(amendmentRoot, manifestPath, previousManifest);
  assert.equal(unamendedResult.ok, false);
  assert.match(unamendedResult.findings.join("\n"), /immutable entry rebound without an amendment record/u);

  const wrongPrevious = {
    ...previousManifest,
    artifacts: [{
      class: "candidate-evidence", path: rebound.path, sha256: rebound.sha256, authority: false, mutability: "immutable", retention: "retain",
      amendment: { at: "2026-08-08", reason: "artifact renamed under the epic", previousSha256: "0".repeat(64) },
    }],
  };
  fileIn(amendmentRoot, manifestPath, `${JSON.stringify(wrongPrevious)}\n`);
  const wrongPreviousResult = validateFeaturePackage(amendmentRoot, manifestPath, previousManifest);
  assert.equal(wrongPreviousResult.ok, false);
  assert.match(wrongPreviousResult.findings.join("\n"), /amendment\.previousSha256 must equal the previously recorded digest/u);

  const amended = {
    ...previousManifest,
    artifacts: [{
      class: "candidate-evidence", path: rebound.path, sha256: rebound.sha256, authority: false, mutability: "immutable", retention: "retain",
      amendment: { at: "2026-08-08", reason: "artifact renamed under the epic", previousSha256: originalSha256 },
    }],
  };
  fileIn(amendmentRoot, manifestPath, `${JSON.stringify(amended)}\n`);
  const amendedResult = validateFeaturePackage(amendmentRoot, manifestPath, previousManifest);
  assert.equal(amendedResult.ok, true);
  console.log("feature-package-topology: immutable-entry amendment enforcement, 3 passed, 0 failed");
} finally { rmSync(amendmentRoot, { recursive: true, force: true }); }

// PHX-WP-MUTABLE-ARTIFACT-AUTOREBIND: a mutable-class artifact's drifted
// digest is auto-rebound (no PO ceremony, no FTP-ARTIFACT-2), with an
// on-manifest audit record; an immutable-class artifact's drift is NEVER
// auto-rebound and still requires the existing signed reconcile path.
const autoRebindRoot = mkdtempSync(join(tmpdir(), "feature-topology-autorebind-"));
try {
  const id = "autorebind-feature"; const base = `specs/${id}`;
  const acceptance = fileIn(autoRebindRoot, `${base}/acceptance.md`, "original acceptance text\n");
  const prd = fileIn(autoRebindRoot, `${base}/prd.md`, "original prd text\n");
  const manifest = {
    schema: "pipeline.feature-package.v1", feature: { id, rigor: 1 }, state: "draft",
    artifacts: [
      { class: "prd", ...prd, authority: true, mutability: "immutable", retention: "active" },
      { class: "acceptance", ...acceptance, authority: true, mutability: "mutable", retention: "active" },
    ],
    candidate: null, supersedes: null,
  };
  const manifestPath = `${base}/lifecycle.json`;
  fileIn(autoRebindRoot, manifestPath, `${JSON.stringify(manifest)}\n`);

  // Edit BOTH a mutable and an immutable artifact's bytes -- a routine PO
  // amendment to acceptance.md is exactly the triggering situation this WP
  // targets, and prd.md stands in for the immutable/authority artifact whose
  // drift must NOT be auto-rebound alongside it.
  fileIn(autoRebindRoot, `${base}/acceptance.md`, "amended acceptance text (EPIC-AC-05 disposition)\n");
  fileIn(autoRebindRoot, `${base}/prd.md`, "drifted prd text\n");

  // Default (no options): unchanged behavior -- both drifts are reported,
  // nothing is rewritten on disk.
  const beforeBytes = readFileSync(join(autoRebindRoot, manifestPath), "utf8");
  const defaultResult = validateFeaturePackage(autoRebindRoot, manifestPath);
  assert.equal(defaultResult.ok, false);
  const defaultDigestFindings = defaultResult.findings.filter((f) => /digest does not bind file bytes/u.test(f));
  assert.equal(defaultDigestFindings.length, 2);
  assert.deepEqual(defaultResult.rebinds, []);
  assert.equal(readFileSync(join(autoRebindRoot, manifestPath), "utf8"), beforeBytes);

  // options.autoRebindMutable: the mutable acceptance.md entry is silently no
  // longer silent -- it is rebound with an audit record and stops producing
  // FTP-ARTIFACT-2; the immutable prd.md entry is completely unaffected and
  // still fails FTP-ARTIFACT-2, still requiring the signed reconcile path.
  const rebindResult = validateFeaturePackage(autoRebindRoot, manifestPath, null, { autoRebindMutable: true });
  assert.equal(rebindResult.ok, false);
  const rebindDigestFindings = rebindResult.findings.filter((f) => /digest does not bind file bytes/u.test(f));
  assert.equal(rebindDigestFindings.length, 1);
  assert.match(rebindResult.findings.join("\n"), /FTP-ARTIFACT-0: digest does not bind file bytes/u);
  assert.equal(rebindResult.findings.some((f) => /FTP-ARTIFACT-1: digest does not bind file bytes/u.test(f)), false);
  assert.equal(rebindResult.rebinds.length, 1);
  assert.equal(rebindResult.rebinds[0].path, acceptance.path);
  assert.equal(rebindResult.rebinds[0].from, acceptance.sha256);

  const persisted = JSON.parse(readFileSync(join(autoRebindRoot, manifestPath), "utf8"));
  const persistedAcceptance = persisted.artifacts.find((a) => a.class === "acceptance");
  const persistedPrd = persisted.artifacts.find((a) => a.class === "prd");
  const newAcceptanceSha256 = hash(readFileSync(join(autoRebindRoot, `${base}/acceptance.md`)));
  assert.equal(persistedAcceptance.sha256, newAcceptanceSha256);
  assert.notEqual(persistedAcceptance.sha256, acceptance.sha256);
  assert.equal(persistedAcceptance.amendment.previousSha256, acceptance.sha256);
  assert.match(persistedAcceptance.amendment.reason, /auto-rebind/u);
  assert.equal(persistedPrd.sha256, prd.sha256, "immutable entry must be untouched by auto-rebind");
  assert.equal(Object.prototype.hasOwnProperty.call(persistedPrd, "amendment"), false, "immutable entry gets no auto-rebind amendment");

  // Re-running now (mutable entry already resynced) yields the noop shape:
  // no further rebinds, and the persisted mutable digest matches current bytes.
  const secondPass = validateFeaturePackage(autoRebindRoot, manifestPath, null, { autoRebindMutable: true });
  assert.deepEqual(secondPass.rebinds, []);
  console.log("feature-package-topology: mutable-only auto-rebind boundary, 6 passed, 0 failed");
} finally { rmSync(autoRebindRoot, { recursive: true, force: true }); }

// PHX-WP-AUTOREBIND-WIRE-WRITEPATH: planFeaturePackageTransition and
// planFeaturePackageReconcile accept and pass through options.autoRebindMutable
// to their internal validateFeaturePackage call. Default (no options) is
// unaffected; an immutable-class drift is never healed by either planner
// whatever options.autoRebindMutable is set to.
const wireRoot = mkdtempSync(join(tmpdir(), "feature-topology-autorebind-wire-"));
try {
  const id = "wire-feature"; const base = `specs/${id}`;
  const prd = fileIn(wireRoot, `${base}/prd.md`, "original prd text\n");
  const acceptance = fileIn(wireRoot, `${base}/acceptance.md`, "original acceptance text\n");
  const manifest = {
    schema: "pipeline.feature-package.v1", feature: { id, rigor: 1 }, state: "draft",
    artifacts: [
      { class: "prd", ...prd, authority: true, mutability: "immutable", retention: "active" },
      { class: "acceptance", ...acceptance, authority: true, mutability: "mutable", retention: "active" },
    ],
    candidate: null, supersedes: null,
  };
  const manifestPath = `${base}/lifecycle.json`;
  fileIn(wireRoot, manifestPath, `${JSON.stringify(manifest)}\n`);
  fileIn(wireRoot, `${base}/acceptance.md`, "amended acceptance text\n");

  // planFeaturePackageTransition: default rejects on the mutable drift; with
  // options.autoRebindMutable it self-heals and returns a preview.
  const rejected = planFeaturePackageTransition(wireRoot, manifestPath, "awaiting-approval");
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.reason, "invalid-current-package");
  const healedPreview = planFeaturePackageTransition(wireRoot, manifestPath, "awaiting-approval", { autoRebindMutable: true });
  assert.equal(healedPreview.status, "preview");
  const persistedAfterTransition = JSON.parse(readFileSync(join(wireRoot, manifestPath), "utf8"));
  const acceptanceAfterTransition = persistedAfterTransition.artifacts.find((a) => a.class === "acceptance");
  assert.equal(acceptanceAfterTransition.sha256, hash(readFileSync(join(wireRoot, `${base}/acceptance.md`))));
  assert.match(acceptanceAfterTransition.amendment.reason, /auto-rebind/u);

  // Now drift the immutable prd.md: neither default nor autoRebindMutable ever
  // heals it -- it still requires the signed reconcile ceremony.
  fileIn(wireRoot, `${base}/prd.md`, "drifted prd text\n");
  const stillRejected = planFeaturePackageTransition(wireRoot, manifestPath, "awaiting-approval", { autoRebindMutable: true });
  assert.equal(stillRejected.status, "rejected");
  assert.equal(stillRejected.reason, "invalid-current-package");
  assert.match(stillRejected.findings.join("\n"), /digest does not bind file bytes/u);

  // planFeaturePackageReconcile: with options.autoRebindMutable, a drifted
  // mutable digest is a no-op to reconcile (already self-healed); the
  // remaining immutable drift still flows through the reconcile ceremony
  // requiring "po" authority, unweakened.
  fileIn(wireRoot, `${base}/acceptance.md`, "twice-amended acceptance text\n");
  const reconcilePlan = planFeaturePackageReconcile(wireRoot, manifestPath, null, { autoRebindMutable: true });
  assert.equal(reconcilePlan.status, "reconcile-preview");
  assert.equal(reconcilePlan.requiredAuthority, "po");
  assert.equal(reconcilePlan.changes.length, 1);
  assert.equal(reconcilePlan.changes[0].path, prd.path);
  const persistedAfterReconcilePlan = JSON.parse(readFileSync(join(wireRoot, manifestPath), "utf8"));
  const acceptanceAfterReconcilePlan = persistedAfterReconcilePlan.artifacts.find((a) => a.class === "acceptance");
  assert.equal(acceptanceAfterReconcilePlan.sha256, hash(readFileSync(join(wireRoot, `${base}/acceptance.md`))));

  console.log("feature-package-topology: planFeaturePackageTransition/planFeaturePackageReconcile options.autoRebindMutable passthrough, 9 passed, 0 failed");
} finally { rmSync(wireRoot, { recursive: true, force: true }); }

// C28e (Glossover G7, PO decision 2026-11-13): the feature id changed after the design, so the approved PRD and Spec stayed in the earlier
// folder. The package carries those two at the approved path; every other class, a path outside specs/ and another feature's package stay refused.
const approvedPathRoot = mkdtempSync(join(tmpdir(), "feature-topology-approved-path-"));
try {
  const id = "renamed-feature"; const base = `specs/${id}`; const earlier = "specs/2026-10-26-renamed-feature";
  const entry = (klass, path, authority, mutability, retention) => ({ class: klass, ...fileIn(approvedPathRoot, path, `${klass} ${path}\n`), authority, mutability, retention });
  const core = () => [entry("acceptance", `${base}/acceptance.md`, true, "mutable", "active"), entry("result", `${base}/result.md`, true, "append-only", "retain"),
    entry("candidate-evidence", `${base}/evidence/accepted-delivery-contract-${"a".repeat(64)}.json`, false, "immutable", "retain")];
  const manifestPath = `${base}/lifecycle.json`;
  const validate = (artifacts) => {
    fileIn(approvedPathRoot, manifestPath, `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id, rigor: 1 }, state: "approved", artifacts, candidate: null, supersedes: null })}\n`);
    return validateFeaturePackage(approvedPathRoot, manifestPath);
  };
  const approved = validate([entry("prd", `${earlier}/prd.md`, true, "mutable", "active"), entry("spec", `${earlier}/spec.md`, true, "mutable", "active"), ...core()]);
  assert.equal(approved.ok, true, JSON.stringify(approved.findings));
  assert.equal(featurePackageArtifactPath(approvedPathRoot, id, "prd", `${base}/prd.md`), true, "inside the package as before");
  assert.equal(featurePackageArtifactPath(approvedPathRoot, id, "acceptance", `${earlier}/acceptance.md`), false, "only the PRD and the Spec may lie elsewhere");
  assert.equal(featurePackageArtifactPath(approvedPathRoot, id, "candidate-evidence", `${earlier}/evidence/x.json`), false);
  for (const outside of ["docs/prd.md", "prd.md", "specs/prd.md", `${earlier}/../outside/prd.md`, `/${earlier}/prd.md`, `${earlier}\\prd.md`]) {
    assert.equal(featurePackageArtifactPath(approvedPathRoot, id, "prd", outside), false, outside);
  }
  const misplaced = validate([entry("prd", `${earlier}/prd.md`, true, "mutable", "active"), entry("spec", `${earlier}/spec.md`, true, "mutable", "active"),
    entry("acceptance", `${earlier}/acceptance.md`, true, "mutable", "active"), ...core().slice(1)]);
  assert.equal(misplaced.ok, false);
  assert.match(misplaced.findings.join("\n"), /FTP-ARTIFACT-2: path must be canonical within specs\/renamed-feature\/$/mu);
  // Another feature's package is never a place for this feature's sources.
  fileIn(approvedPathRoot, `${earlier}/lifecycle.json`, "{}\n");
  assert.equal(featurePackageArtifactPath(approvedPathRoot, id, "prd", `${earlier}/prd.md`), false);
  const foreign = validate([entry("prd", `${earlier}/prd.md`, true, "mutable", "active"), entry("spec", `${earlier}/spec.md`, true, "mutable", "active"), ...core()]);
  assert.equal(foreign.ok, false);
  assert.match(foreign.findings.join("\n"), /FTP-ARTIFACT-0: path must be canonical within specs\/renamed-feature\/ or, for the approved PRD or Spec, within another specs\/ folder that is no feature package/u);
  console.log("feature-package-topology: approved PRD/Spec path outside the package, 12 passed, 0 failed");
} finally { rmSync(approvedPathRoot, { recursive: true, force: true }); }

// ---- C30I-S7 (AC-110): a stale artifact digest is reported with the sanctioned route, never as a bare finding ----
// The finding strings themselves stay byte-identical (other readers compare them); the route rides in a separate helper the refusal sites call.
const routeRoot = mkdtempSync(join(tmpdir(), "feature-topology-route-"));
try {
  const id = "route-feature"; const base = `specs/${id}`; const manifestPath = `${base}/lifecycle.json`;
  const topology = await import("./feature-package-topology.mjs");
  const artifacts = [
    ["prd", "prd.md", true, "mutable", "active"], ["spec", "spec.md", true, "mutable", "active"], ["acceptance", "acceptance.md", true, "mutable", "active"], ["result", "result.md", true, "append-only", "active"], ["candidate-evidence", "evidence/verify.json", false, "immutable", "retain"],
  ].map(([klass, name, authority, mutability, retention]) => ({ class: klass, ...fileIn(routeRoot, `${base}/${name}`, `${klass}\n`), authority, mutability, retention }));
  fileIn(routeRoot, manifestPath, `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id, rigor: 2 }, state: "implementing", artifacts, candidate: null, supersedes: null })}\n`);
  assert.equal(validateFeaturePackage(routeRoot, manifestPath).ok, true);
  assert.equal(topology.featurePackageDigestRoute(routeRoot, manifestPath), null, "a package whose digests bind its bytes has no route to name");
  const manifestBefore = readFileSync(join(routeRoot, manifestPath), "utf8");
  // The reported case: the acceptance entry and the Result entry were committed after the registration, so the manifest binds their OLD bytes.
  const acceptance = artifacts[2]; const result = artifacts[3];
  const acceptanceNow = fileIn(routeRoot, acceptance.path, "acceptance edited later\n"); const resultNow = fileIn(routeRoot, result.path, "result with the reconciliation fence\n");
  const findings = validateFeaturePackage(routeRoot, manifestPath).findings;
  assert.ok(findings.includes("FTP-ARTIFACT-2: digest does not bind file bytes") && findings.includes("FTP-ARTIFACT-3: digest does not bind file bytes"), "the finding strings stay as they are");
  const route = topology.featurePackageDigestRoute(routeRoot, manifestPath);
  assert.equal(typeof route, "string");
  for (const expected of [acceptance.path, result.path, acceptance.sha256, acceptanceNow.sha256, result.sha256, resultNow.sha256, "FTP-ARTIFACT-2", "FTP-ARTIFACT-3", id]) assert.ok(route.includes(expected), `names ${expected}`);
  assert.match(route, /never edited by hand/u);
  assert.match(route, /file as it is now is the intended content[\s\S]*manifest is the stale side/u);
  // mutable entry: the explicit agent-run rebind verb, with its arguments filled
  assert.match(route, new RegExp(`feature-package-rebind-mutable --root ${routeRoot.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")} --manifest ${manifestPath.replace(/\./gu, "\\.")}`, "u"));
  // append-only entry: the PO-signed reconcile, read from the plan the owning command prints; the signature is the PO's, in an attended terminal
  assert.match(route, /continuity-result-bootstrap-plan/u);
  assert.match(route, /feature-package-reconcile/u);
  assert.match(route, /PO's own signature[\s\S]*attended terminal/u);
  assert.equal(readFileSync(join(routeRoot, manifestPath), "utf8"), manifestBefore, "naming the route never writes the manifest");
  // only a mutable entry stale: no PO signature is demanded; only an append-only entry stale: no rebind-mutable verb is named
  fileIn(routeRoot, result.path, "result\n");
  const mutableOnly = topology.featurePackageDigestRoute(routeRoot, manifestPath);
  assert.match(mutableOnly, /feature-package-rebind-mutable/u); assert.doesNotMatch(mutableOnly, /attended terminal|feature-package-reconcile/u);
  fileIn(routeRoot, acceptance.path, "acceptance\n"); fileIn(routeRoot, result.path, "result with the reconciliation fence\n");
  const appendOnly = topology.featurePackageDigestRoute(routeRoot, manifestPath);
  assert.match(appendOnly, /attended terminal/u); assert.doesNotMatch(appendOnly, /feature-package-rebind-mutable/u);
  // C33-GFS3 (S3, AC-108 text only): a stale Result entry alone leads with the agent-run reconcile; the PO signature is named after it and only for a plan that also moves another class.
  const agentLead = appendOnly.search(/agent-run, no signature/u); const signatureAt = appendOnly.indexOf("PO's own signature");
  assert.ok(agentLead >= 0 && signatureAt > agentLead, "the agent-run reconcile comes before the PO signature");
  assert.ok(appendOnly.indexOf('requiredAuthority is "agent"') < signatureAt, "the agent-run condition is named before the signature");
  assert.match(appendOnly, /only if the plan also moves an entry of another class/u);
  assert.match(appendOnly, /continuity-result-bootstrap-plan/u); assert.match(appendOnly, /feature-package-reconcile --root \S+ --manifest \S+ --plan-sha256 <planSha256>/u);
  // another gated class stale as well (the immutable candidate evidence): the plan moves more than the Result entry, so the PO signature stays first and unconditional
  const evidenceEntry = artifacts[4]; fileIn(routeRoot, evidenceEntry.path, "evidence edited later\n");
  const mixedGated = topology.featurePackageDigestRoute(routeRoot, manifestPath);
  assert.match(mixedGated, /needs the PO's own signature in an attended terminal/u); assert.doesNotMatch(mixedGated, /agent-run, no signature; run its reconcileCommand|only if the plan also moves/u);
  assert.equal(mixedGated.includes(evidenceEntry.path) && mixedGated.includes(result.path), true);
  fileIn(routeRoot, evidenceEntry.path, "candidate-evidence\n");
  console.log("feature-package-topology: stale digest names its route, 1 passed, 0 failed");
} finally { rmSync(routeRoot, { recursive: true, force: true }); }
