// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { PUSH_THREAT_MODEL_FILE } from "../lib/close-chain-guide.mjs";
import { PUSH_THREAT_MODEL_GATE_SCHEMA, pushThreatModelRefusalText, pushThreatModelVerdict } from "../lib/push-threat-model-gate.mjs";
import {
  PUSH_THREAT_MODEL_UNCHANGED_MARKER, collectPushThreatModelFacts, isPushThreatModelTemplateUnchanged, renderPushThreatModel,
} from "../lib/push-threat-model-materialize.mjs";
import { spawnSync } from "node:child_process";
import { produceCriticDiagnostic } from "../lib/critic-diagnostic-producer.mjs";
import { parseCriticDispatchPreflightArgs } from "./critic-dispatch-preflight.mjs";
import { defaultDeps } from "./critic-delta-round.mjs";
import { admitSessionCriticReview, finalizeSessionCriticReview } from "./session-critic-finalizer.mjs";
import { addCriticDeltaRequest, addCriticDiagnosticEvidence, addCriticReviewLineage, addCriticReviewUnit, addVerifyEvidence, checkCriticLineageBeforeCommit, registerFeaturePackage } from "../lib/feature-package-registration.mjs";
import { validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { prepareRegisteredCriticDeltaRequest } from "../lib/critic-course-admission.mjs";
import { writeDeltaInputSkeleton } from "../lib/feature-package-registration-support.mjs";
import { PLAN_SUBMISSION_SCHEMA, RETAINED_APPROVAL_SCHEMA, sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { REGISTER_FEATURE_PACKAGE_HELP, commitStagedPaths, otherStagedPaths, pushThreatModelReadback, runRegisterFeaturePackage } from "./register-feature-package.mjs";

const SHIPPED_TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "default-push-threat-model.md");

const roots = [];
test.after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });
const tempRoot = () => { const dir = mkdtempSync(join(tmpdir(), "rfp-")); roots.push(dir); return dir; };

test("RFPR1: a missing push threat model is reported with the command and where its output belongs", () => {
  const readback = pushThreatModelReadback(tempRoot());
  assert.equal(readback.path, "project/push-threat-model.md");
  assert.equal(readback.path, PUSH_THREAT_MODEL_FILE);
  assert.equal(readback.present, false);
  assert.equal(readback.materializeCommand, "node <plugin-root>/scripts/pipeline-state.mjs materialize-push-threat-model");
  assert.match(readback.commitWith, /same draft commit/u);
  assert.match(readback.commitWith, /before the item binding/u);
  assert.match(readback.why, /second round/u);
});

test("RFPR2: an existing push threat model is reported present and names no command", () => {
  const root = tempRoot();
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, PUSH_THREAT_MODEL_FILE), "# threat model\n");
  assert.deepEqual(pushThreatModelReadback(root), { path: "project/push-threat-model.md", present: true });
});

test("RFPR3: the readback is advice only and writes nothing", () => {
  const root = tempRoot();
  pushThreatModelReadback(root);
  pushThreatModelReadback(root);
  assert.throws(() => writeFileSync(join(root, "project", "x"), "x"), /ENOENT/u, "no project directory was created by the readback");
});

// D4a enforcement (candidate 19): the decision the plan approval request, push-prepare and the close coordinator share. Real project directories.
const manifest = (approval) => `schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\nphases:\n  - name: design\n    enabled: true\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: ${approval}\n`;
function project({ approval = null, model = null } = {}) {
  const root = tempRoot();
  if (approval !== null) {
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), manifest(approval));
  }
  if (model !== null) {
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, PUSH_THREAT_MODEL_FILE), model);
  }
  return root;
}

test("PTG1: a project without an active push approval is never refused, whatever the threat model file looks like", () => {
  for (const root of [project(), project({ approval: "none" }), project({ model: "" })]) {
    const verdict = pushThreatModelVerdict(root);
    assert.equal(verdict.schema, PUSH_THREAT_MODEL_GATE_SCHEMA);
    assert.equal(verdict.active, false);
    assert.equal(verdict.ok, true);
    assert.equal(verdict.code, null);
  }
});

test("PTG2: an active push approval with no threat model file is refused with a typed code, the creating command and the commit rule", () => {
  const verdict = pushThreatModelVerdict(project({ approval: "required" }));
  assert.equal(verdict.active, true);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, "PUSH-THREAT-MODEL-MISSING");
  assert.equal(verdict.path, "project/push-threat-model.md");
  assert.equal(verdict.repair.command, "node <plugin-root>/scripts/pipeline-state.mjs materialize-push-threat-model");
  assert.match(verdict.repair.commitRule, /same draft commit/u);
  assert.match(verdict.repair.commitRule, /before the item binding/u);
});

test("PTG3: an empty or blank threat model file is refused as empty, and the repair does not offer the command that refuses an existing file", () => {
  for (const content of ["", "   \n\t\n"]) {
    const verdict = pushThreatModelVerdict(project({ approval: "required", model: content }));
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, "PUSH-THREAT-MODEL-EMPTY");
    assert.ok(!verdict.repair.command.includes("materialize-push-threat-model"), "materialize refuses while the file exists");
    assert.match(verdict.repair.command, /default-push-threat-model\.md/u);
  }
});

test("PTG4: a threat model without any markdown heading, and a directory at the path, are refused as invalid", () => {
  assert.equal(pushThreatModelVerdict(project({ approval: "required", model: "just one line of prose, no heading\n" })).code, "PUSH-THREAT-MODEL-INVALID");
  const directory = project({ approval: "required" });
  mkdirSync(join(directory, PUSH_THREAT_MODEL_FILE), { recursive: true });
  assert.equal(pushThreatModelVerdict(directory).code, "PUSH-THREAT-MODEL-INVALID");
});

test("PTG5: a present threat model passes: a handwritten one and the shipped template copy", () => {
  const written = pushThreatModelVerdict(project({ approval: "required", model: "# Threat model\n\nwhat a signature binds\n" }));
  assert.deepEqual({ ok: written.ok, code: written.code, active: written.active }, { ok: true, code: null, active: true });
  const copied = project({ approval: "required" });
  mkdirSync(join(copied, "project"), { recursive: true });
  copyFileSync(SHIPPED_TEMPLATE, join(copied, PUSH_THREAT_MODEL_FILE));
  assert.equal(pushThreatModelVerdict(copied).ok, true);
});

// AC-108 (closest accepted criterion), CGR-18 / CGF-19 (candidate 22): an unchanged template is named, and blocks only in the critical profile.
const withCalibration = (root, calibration) => { mkdirSync(join(root, "project"), { recursive: true }); writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify(calibration)); return root; };

test("PTG8: the unchanged shipped template passes outside the critical profile but is named template-unchanged, also with CRLF line ends", () => {
  const template = readFileSync(SHIPPED_TEMPLATE, "utf8");
  for (const model of [template, template.replace(/\n/gu, "\r\n")]) {
    const verdict = pushThreatModelVerdict(withCalibration(project({ approval: "required", model }), { project: "p", stakes: "standard" }));
    assert.equal(verdict.ok, true);
    assert.equal(verdict.templateState, "template-unchanged");
    assert.match(verdict.notice, /template-unchanged/u);
  }
  const written = pushThreatModelVerdict(project({ approval: "required", model: "# Threat model\n\nwhat a signature binds\n" }));
  assert.equal(Object.hasOwn(written, "templateState"), false);
  assert.equal(Object.hasOwn(written, "notice"), false);
});

test("PTG9: in the critical profile an unchanged template is refused with a typed code, a repair that does not offer materialize, and the commit rule", () => {
  const verdict = pushThreatModelVerdict(withCalibration(project({ approval: "required", model: readFileSync(SHIPPED_TEMPLATE, "utf8") }), { project: "p", stakes: "critical" }));
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, "PUSH-THREAT-MODEL-TEMPLATE-UNCHANGED");
  assert.equal(verdict.templateState, "template-unchanged");
  assert.ok(!verdict.repair.command.includes("materialize-push-threat-model"));
  assert.match(pushThreatModelRefusalText(verdict, "the close"), /template-unchanged/u);
  const handwritten = pushThreatModelVerdict(withCalibration(project({ approval: "required", model: "# Threat model\n\nwhat a signature binds\n" }), { project: "p", stakes: "critical" }));
  assert.equal(handwritten.ok, true);
});

test("PTG10: materialising fills every project-known field and leaves one marked judgement section; deleting the marker is the agent's claim that it is written", () => {
  const root = withCalibration(project({ approval: "required" }), { project: "demo-project", stakes: "critical", repositoryMode: "remote-tracked" });
  const facts = collectPushThreatModelFacts(root, { branch: "main", remotes: ["origin"], approvalMode: "signature" });
  assert.deepEqual(facts, {
    project: "demo-project", stakes: "critical", repositoryMode: "remote-tracked", pushApproval: "required", approvalMode: "signature",
    checkpointNamespace: null, branch: "main", remotes: ["origin"],
  });
  const template = readFileSync(SHIPPED_TEMPLATE, "utf8");
  const rendered = renderPushThreatModel(template, facts);
  assert.ok(rendered.startsWith(template), "the shipped template stays whole and first");
  for (const value of ["demo-project", "critical", "remote-tracked", "required", "signature", "main", "origin"]) assert.ok(rendered.includes(value), value);
  assert.equal(rendered.split(PUSH_THREAT_MODEL_UNCHANGED_MARKER).length, 2, "exactly one marker");
  assert.equal(isPushThreatModelTemplateUnchanged(rendered, template), true);
  assert.equal(isPushThreatModelTemplateUnchanged(rendered.replace(`${PUSH_THREAT_MODEL_UNCHANGED_MARKER}\n`, ""), template), false);
  assert.equal(isPushThreatModelTemplateUnchanged(template, template), true);
  assert.equal(pushThreatModelVerdict(withCalibration(project({ approval: "required", model: rendered }), { project: "p", stakes: "critical" })).code, "PUSH-THREAT-MODEL-TEMPLATE-UNCHANGED");
  assert.equal(renderPushThreatModel(template, { ...facts, remotes: [], branch: null }).includes("not set"), true, "an unknown fact reads as not set, never invented");
});

test("PTG6: the refusal text carries the code, the path, the repair command and the commit rule; a passing verdict has no text", () => {
  const text = pushThreatModelRefusalText(pushThreatModelVerdict(project({ approval: "required" })), "the close");
  assert.match(text, /PUSH-THREAT-MODEL-MISSING/u);
  assert.match(text, /project\/push-threat-model\.md/u);
  assert.match(text, /pipeline-state\.mjs materialize-push-threat-model/u);
  assert.match(text, /same draft commit/u);
  assert.match(text, /the close/u);
  assert.equal(pushThreatModelRefusalText(pushThreatModelVerdict(project())), null);
});

test("PTG7: the verdict reads the file system only: it creates nothing and never throws", () => {
  const root = project({ approval: "required" });
  pushThreatModelVerdict(root);
  assert.equal(pushThreatModelVerdict(root).code, "PUSH-THREAT-MODEL-MISSING", "still missing after two reads");
  assert.equal(existsSync(join(root, "project")), false, "no directory was created");
  assert.equal(pushThreatModelVerdict(join(root, "no-such-directory")).ok, true, "an unreadable root has no active push approval");
});

// C30I-S3 (queue C30-12; AC-108 is the closest accepted criterion): `register-feature-package.mjs --supersedes <predecessor feature id>` writes the relation of the
// successor of a DISCARDED feature at registration, so the Critic course no longer depends on the review-time `--successor-of` alone. Neutral ids only.
// Seam (named, not hidden): the envelope reader is a stub with the real reader's contract (CAC-REGISTRATION-INVALID until the manifest lists the envelope, then ok);
// the real reader resolves the manifest through validateFeaturePackage, which these cases run on the written manifest.
const SUCCESSOR = "feature-b";
const PREDECESSOR = "feature-a";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const put = (root, path, bytes) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), bytes); };
function successorRoot() {
  const root = tempRoot();
  put(root, `specs/${SUCCESSOR}/prd.md`, "# PRD\n");
  put(root, `specs/${SUCCESSOR}/spec.md`, "# Spec\nAC-1 behavior\n");
  return root;
}
/** The State of an approved v9 plan for the successor; `tag` makes a second approval (a re-approval writes another envelope). */
function approvedState(root, { tag = "one", discarded = [PREDECESSOR] } = {}) {
  const planPath = `specs/${SUCCESSOR}/prd.md`, specPath = `specs/${SUCCESSOR}/spec.md`;
  const planSha256 = sha(readFileSync(join(root, planPath))), specSha256 = sha(readFileSync(join(root, specPath)));
  const envelope = Buffer.from(`${JSON.stringify({ featureId: SUCCESSOR, manifestPath: `specs/${SUCCESSOR}/lifecycle.json`, request: { binding: { sources: { companions: [] } } }, tag })}\n`);
  const envelopeSha256 = sha(envelope), envelopePath = `specs/${SUCCESSOR}/evidence/accepted-delivery-contract-${envelopeSha256}.json`;
  put(root, envelopePath, envelope);
  const planSubmission = { schema: PLAN_SUBMISSION_SCHEMA, featureId: SUCCESSOR, planPath, planSha256, specPath, specSha256, profile: "mini", profileSha256: "a".repeat(64), submittedBy: "fixture", submittedAt: "2026-10-24T00:00:00.000Z" };
  const poGateAuthority = { schema: "pipeline.po-gate-authority.v2", humanFacing: "en", sourceSha256: "b".repeat(64), runtimeSha256: "c".repeat(64), receiptSha256: "d".repeat(64), repositoryFingerprint: "e".repeat(64), planPath, planSha256, specPath, specSha256 };
  return {
    schema: "pipeline.state.v0", activeFeature: { id: SUCCESSOR, planPath, phase: "implementation" }, planSubmission, planApproved: true,
    planApproval: { schema: RETAINED_APPROVAL_SCHEMA, approvedBy: "fixture", approvedAt: "2026-10-24T00:01:00.000Z", submissionSha256: sha256CanonicalJson(planSubmission), profileSha256: "a".repeat(64), poGateAuthority,
      priorInvalidationSha256: null, designApprovalBinding: null, designApproval: null,
      acceptedContract: { schema: "pipeline.accepted-delivery-contract-reference.v1", path: envelopePath, sha256: envelopeSha256 } },
    discardedFeatures: discarded.map((id) => ({ id, planPath: `specs/${id}/prd.md`, phaseAtDiscard: "implementation", discardedAt: "2026-11-16T10:00:00.000Z", discardedBy: "Operator", reason: "abandoned", forCommit: null })),
  };
}
const manifestOf = (root) => join(root, `specs/${SUCCESSOR}/lifecycle.json`);
const envelopeReader = ({ dir, envelopePath }) => (existsSync(manifestOf(dir)) && readFileSync(manifestOf(dir), "utf8").includes(envelopePath) ? { ok: true, code: null } : { code: "CAC-REGISTRATION-INVALID" });
const register = (root, state, supersedes) => registerFeaturePackage({ root, state, readAcceptedDeliveryContract: envelopeReader, ...(supersedes === undefined ? {} : { supersedes }) });
const treeOf = (root) => readdirSync(join(root, "specs"), { recursive: true }).map(String).sort();
const sameBytes = (root) => readFileSync(manifestOf(root), "utf8");

test("SUP1: --supersedes writes the predecessor into the manifest of the successor and the topology validator accepts it", () => {
  const root = successorRoot();
  const result = register(root, approvedState(root), PREDECESSOR);
  assert.equal(result.status, "registered", JSON.stringify(result));
  assert.equal(JSON.parse(sameBytes(root)).supersedes, PREDECESSOR);
  assert.equal(validateFeaturePackage(root, `specs/${SUCCESSOR}/lifecycle.json`).ok, true);
  assert.match(result.choices.supersedes, /--supersedes <predecessor feature id>/u);
});

test("SUP2: without the flag the manifest is byte-identical to today's (supersedes null); the flagged one differs in exactly that line", () => {
  const plain = successorRoot(), flagged = successorRoot();
  assert.equal(register(plain, approvedState(plain)).status, "registered");
  assert.equal(register(flagged, approvedState(flagged), PREDECESSOR).status, "registered");
  assert.match(sameBytes(flagged), /\n  "supersedes": "feature-a"\n\}\n$/u);
  assert.match(sameBytes(plain), /\n  "supersedes": null\n\}\n$/u);
  assert.equal(sameBytes(flagged).replace(`"supersedes": "${PREDECESSOR}"`, '"supersedes": null'), sameBytes(plain));
  const absent = successorRoot();
  assert.equal(register(absent, approvedState(absent), null).status, "registered", "null means absent, as no flag");
  assert.equal(sameBytes(absent), sameBytes(plain));
});

test("SUP3: a predecessor the State does not record as discarded is refused with the repair, before any write", () => {
  for (const discarded of [[], ["feature-z"]]) {
    const root = successorRoot(), state = approvedState(root, { discarded });
    const before = treeOf(root);
    const result = register(root, state, PREDECESSOR);
    assert.equal(result.status, "refused", JSON.stringify(result));
    assert.equal(result.code, "FPR-SUPERSEDES-NOT-DISCARDED");
    assert.match(result.reason, /discard-feature/u);
    assert.match(result.reason, /without --supersedes/u);
    assert.deepEqual(treeOf(root), before, "nothing was written: no manifest, no generated acceptance or result");
    assert.equal(register(root, state).status, "registered", "the same package registers without the flag as an ordinary feature");
  }
});

test("SUP4: the feature's own id is refused, also when the State records it as discarded", () => {
  const root = successorRoot();
  const result = register(root, approvedState(root, { discarded: [SUCCESSOR, PREDECESSOR] }), SUCCESSOR);
  assert.equal(result.code, "FPR-SUPERSEDES-SELF", JSON.stringify(result));
  assert.equal(existsSync(manifestOf(root)), false);
});

test("SUP5: an id that is no feature id of the course admission, or no safe feature id of the manifest topology, is refused", () => {
  for (const bad of ["Not A Feature", "", "../x", "Feature_A", 7, {}]) {
    const root = successorRoot();
    const result = register(root, approvedState(root), bad);
    assert.equal(result.code, "FPR-SUPERSEDES-PATTERN", `${JSON.stringify(bad)}: ${JSON.stringify(result)}`);
    assert.equal(existsSync(manifestOf(root)), false);
  }
});

test("SUP6: the same flag twice is the same no-op as today, and a rerun without the flag changes nothing either", () => {
  const root = successorRoot(), state = approvedState(root);
  assert.equal(register(root, state, PREDECESSOR).status, "registered");
  const once = sameBytes(root);
  assert.equal(JSON.parse(once).supersedes, PREDECESSOR);
  const again = register(root, state, PREDECESSOR);
  assert.equal(again.status, "already-registered", JSON.stringify(again));
  assert.equal(sameBytes(root), once);
  assert.equal(register(root, state).status, "already-registered");
  assert.equal(sameBytes(root), once);
});

test("SUP7: another value for a manifest that holds a relation is refused with a typed repair; an approved manifest is never edited", () => {
  const root = successorRoot(), state = approvedState(root, { discarded: [PREDECESSOR, "feature-c"] });
  assert.equal(register(root, state, PREDECESSOR).status, "registered");
  const once = sameBytes(root);
  const result = register(root, state, "feature-c");
  assert.equal(result.code, "FPR-SUPERSEDES-CONFLICT", JSON.stringify(result));
  assert.match(result.reason, new RegExp(PREDECESSOR, "u"));
  assert.equal(sameBytes(root), once);
});

test("SUP8: a manifest registered earlier with supersedes null plus the flag later is refused and the repair names --successor-of at review time", () => {
  const root = successorRoot(), state = approvedState(root);
  assert.equal(register(root, state).status, "registered");
  const once = sameBytes(root);
  const result = register(root, state, PREDECESSOR);
  assert.equal(result.code, "FPR-SUPERSEDES-LATE", JSON.stringify(result));
  assert.match(result.reason, /--successor-of <feature id of the discarded predecessor>/u);
  assert.equal(sameBytes(root), once);
});

test("SUP9: a re-approval rebuilds a flagged manifest only with the same flag: the relation is carried, never dropped, never changed", () => {
  const root = successorRoot();
  assert.equal(register(root, approvedState(root), PREDECESSOR).status, "registered");
  const second = approvedState(root, { tag: "two", discarded: [PREDECESSOR, "feature-c"] });
  const once = sameBytes(root);
  assert.equal(register(root, second).code, "FPR-MANIFEST-CONFLICT", "without the flag the rebuild stays refused, as today");
  assert.equal(register(root, second, "feature-c").code, "FPR-SUPERSEDES-CONFLICT");
  assert.equal(sameBytes(root), once);
  const rebuilt = register(root, second, PREDECESSOR);
  assert.equal(rebuilt.status, "registered", JSON.stringify(rebuilt));
  assert.equal(JSON.parse(sameBytes(root)).supersedes, PREDECESSOR);
  assert.equal(validateFeaturePackage(root, `specs/${SUCCESSOR}/lifecycle.json`).ok, true);
});

// C30I-S7 (AC-110): the manifest of a registered package binds the Result and acceptance bytes of the registration; committed later, they leave it stale. Every
// FPR-MANIFEST-CONFLICT of that state names the entry, both digests and the sanctioned route, and the manifest is never touched.
function staleRegistered() {
  const root = successorRoot(), state = approvedState(root);
  // A successor of a discarded feature: its flagged manifest is never rebuilt by a plain re-approval (SUP9), so a stale one meets FPR-MANIFEST-CONFLICT.
  assert.equal(register(root, state, PREDECESSOR).status, "registered");
  const manifest = JSON.parse(sameBytes(root));
  const bound = (kind) => manifest.artifacts.find((entry) => entry.class === kind);
  // The registration binds the generated acceptance pointer and Result record as immutable entries (a rebuilt manifest binds found ones as mutable and append-only) and the Spec as mutable.
  const acceptance = bound("acceptance"), result = bound("result"), spec = bound("spec");
  assert.deepEqual([acceptance.mutability, result.mutability, spec.mutability], ["immutable", "immutable", "mutable"]);
  const second = approvedState(root, { tag: "two" });
  put(root, acceptance.path, "acceptance entry committed after the registration\n");
  put(root, result.path, "# Result\n\nresult-reconciliation fence committed after the registration\n");
  put(root, spec.path, "# Spec\nAC-1 behavior, edited after the registration\n");
  return { root, state, second, acceptance, result, spec, once: sameBytes(root) };
}
function assertRouteNamed(reason, f) {
  assert.match(reason, /it is never (amended|overwritten)/u, "the refusal itself is unchanged");
  for (const entry of [f.acceptance, f.result, f.spec]) for (const expected of [entry.path, entry.sha256, sha(readFileSync(join(f.root, entry.path)))]) assert.ok(reason.includes(expected), `the reason names ${expected}: ${reason}`);
  assert.ok(reason.includes(SUCCESSOR));
  assert.match(reason, /feature-package-rebind-mutable --root \S+ --manifest specs\/feature-b\/lifecycle\.json/u, "the mutable Spec entry has its agent-run verb");
  assert.match(reason, /feature-package-reconcile[\s\S]*PO's own signature[\s\S]*attended terminal/u, "the immutable acceptance and Result entries need the PO's signature");
  assert.match(reason, /never edited by hand/u);
}

test("S7-1: a registration that meets a manifest stale against committed acceptance and Result bytes names the route with both digests, and writes nothing", () => {
  const f = staleRegistered();
  const result = register(f.root, f.second);
  assert.equal(result.code, "FPR-MANIFEST-CONFLICT", JSON.stringify(result));
  assertRouteNamed(result.reason, f);
  assert.equal(sameBytes(f.root), f.once, "the manifest is never amended by the refusal");
});

test("S7-2: the Verify evidence registration and the review-unit registration name the same route", () => {
  const f = staleRegistered();
  const evidence = addVerifyEvidence({ root: f.root, state: f.state, path: `specs/${SUCCESSOR}/evidence/verify-candidate.json`, readAcceptedDeliveryContract: envelopeReader });
  assert.equal(evidence.code, "FPR-MANIFEST-CONFLICT", JSON.stringify(evidence));
  assertRouteNamed(evidence.reason, f);
  const unit = addCriticReviewUnit({ root: f.root, state: f.state, readAcceptedDeliveryContract: envelopeReader });
  assert.equal(unit.code, "FPR-MANIFEST-CONFLICT", JSON.stringify(unit));
  assertRouteNamed(unit.reason, f);
  assert.equal(sameBytes(f.root), f.once);
});

test("S7-3: a manifest that is invalid for another reason keeps its refusal text unchanged (no route is invented)", () => {
  const root = successorRoot(), state = approvedState(root);
  assert.equal(register(root, state, PREDECESSOR).status, "registered");
  const broken = JSON.parse(sameBytes(root)); broken.artifacts[0].retention = "nonsense";
  put(root, `specs/${SUCCESSOR}/lifecycle.json`, `${JSON.stringify(broken, null, 2)}\n`);
  const result = register(root, approvedState(root, { tag: "two" }));
  assert.equal(result.code, "FPR-MANIFEST-CONFLICT", JSON.stringify(result));
  assert.equal(result.reason, "a manifest exists but is invalid; it is never overwritten");
});

test("SUP10: the CLI accepts exactly --root <root> --supersedes <id> as the new shape, names it in the help, and refuses every other composition FPR-ARGS", () => {
  const root = tempRoot();
  const run = (argv) => { let text = ""; const code = runRegisterFeaturePackage(argv, (chunk) => { text += chunk; }); return { code, out: JSON.parse(text) }; };
  assert.notEqual(run(["--root", root, "--supersedes", PREDECESSOR]).out.code, "FPR-ARGS", "the shape is accepted (the State is the next refusal)");
  for (const argv of [["--supersedes", PREDECESSOR, "--root", root], ["--root", root, "--supersedes"], ["--root", root, "--supersedes", "--stage"], ["--root", root, "--supersedes", PREDECESSOR, "extra"],
    ["--root", root, "--add-review-unit", "--supersedes", PREDECESSOR], ["--root", root, "--supersedes", PREDECESSOR, "--add-review-unit"]]) {
    const refusal = run(argv);
    assert.equal(refusal.code, 2); assert.equal(refusal.out.code, "FPR-ARGS", JSON.stringify(argv));
  }
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /--root <root> --supersedes <predecessor feature id>/u);
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /discard-feature/u);
});

// C66-TI (AC-175 is the closest accepted criterion): --commit commits exactly the staged registration paths with the commit-pipeline-owned trailers.
function gitRepo() {
  const root = tempRoot();
  const g = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  g("init", "-q"); g("config", "user.email", "t@example.invalid"); g("config", "user.name", "T"); g("config", "commit.gpgsign", "false");
  put(root, "seed.txt", "seed\n"); g("add", "--", "seed.txt"); g("commit", "-q", "-m", "seed");
  return { root, g };
}
const runCli = (argv) => { let text = ""; const code = runRegisterFeaturePackage(argv, (chunk) => { text += chunk; }); return { code, out: JSON.parse(text) }; };

test("C66TI-1: --commit commits exactly the registration paths with both agent trailers and returns the commit id; an untracked foreign file stays out", () => {
  const { root, g } = gitRepo();
  put(root, "specs/f/lifecycle.json", "{}\n"); put(root, "specs/f/evidence/env.json", "{}\n"); put(root, "foreign.txt", "x\n");
  const paths = ["specs/f/lifecycle.json", "specs/f/evidence/env.json"];
  for (const path of paths) g("add", "--", path);
  const result = commitStagedPaths(root, { status: "registered", commitPaths: paths, staged: paths });
  assert.equal(result.status, "registered", JSON.stringify(result));
  assert.equal(result.commit, g("rev-parse", "HEAD").stdout.trim());
  assert.deepEqual(g("show", "--name-only", "--format=", "HEAD").stdout.trim().split("\n").sort(), ["specs/f/evidence/env.json", "specs/f/lifecycle.json"]);
  assert.match(g("log", "-1", "--format=%B").stdout, /\n\nAI-Assisted: true\nDispatch: stage-0 \(elephant\)\n/u);
  assert.match(g("status", "--porcelain").stdout, /^\?\? foreign\.txt$/mu);
});

test("C66TI-2: --commit refuses before any write when other paths are already staged, naming them; a clean index is accepted by the argument check", () => {
  const { root, g } = gitRepo();
  put(root, "other.txt", "o\n"); g("add", "--", "other.txt");
  assert.deepEqual(otherStagedPaths(root), ["other.txt"]);
  const refused = runCli(["--root", root, "--commit"]);
  assert.equal(refused.code, 2); assert.equal(refused.out.code, "FPR-COMMIT-STAGED-OTHER"); assert.match(refused.out.reason, /other\.txt/u);
  assert.equal(g("rev-list", "--count", "HEAD").stdout.trim(), "1");
  g("reset", "-q", "--", "other.txt");
  assert.equal(runCli(["--root", root, "--commit"]).out.code, "FPR-NO-APPROVED-PLAN", "accepted shape; the State is the next refusal");
});

test("C66TI-3: --commit is a last-argument flag like --stage: any other position is FPR-ARGS, and the help names it", () => {
  const root = tempRoot();
  for (const argv of [["--commit", "--root", root], ["--root", "--commit"], ["--root", root, "--commit", "--stage"], ["--root", root, "--commit", "extra"]]) {
    const refusal = runCli(argv);
    assert.equal(refusal.code, 2); assert.equal(refusal.out.code, "FPR-ARGS", JSON.stringify(argv));
  }
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /--commit/u);
});

test("C66TI-5: a commit that Git refuses (a failing pre-commit hook) is FPR-COMMIT-FAILED with status refused, the registration paths stay staged and HEAD does not move", () => {
  const { root, g } = gitRepo();
  put(root, ".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n"); chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
  put(root, "specs/f/lifecycle.json", "{}\n"); g("add", "--", "specs/f/lifecycle.json");
  const result = commitStagedPaths(root, { status: "registered", commitPaths: ["specs/f/lifecycle.json"], staged: ["specs/f/lifecycle.json"] });
  assert.equal(result.status, "refused"); assert.equal(result.code, "FPR-COMMIT-FAILED"); assert.match(result.repair, /stay staged/u);
  assert.deepEqual(otherStagedPaths(root), ["specs/f/lifecycle.json"]);
  assert.equal(g("rev-list", "--count", "HEAD").stdout.trim(), "1");
});

test("C66TI-4: with nothing newly staged (an already-registered package) --commit makes no empty commit and says so", () => {
  const { root, g } = gitRepo();
  const result = commitStagedPaths(root, { status: "already-registered", commitPaths: ["seed.txt"], staged: ["seed.txt"] });
  assert.equal(result.commit, null); assert.equal(result.status, "already-registered");
  assert.equal(g("rev-list", "--count", "HEAD").stdout.trim(), "1");
});

// C67-TI2 T1: --commit gives the running-Goldfish scope notice commit-pipeline-owned makes (the shared check), printed before the commit, never blocking it.
function runningGoldfish(root, allowedPaths) {
  const dir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pending-c67.json"), JSON.stringify({ runner: "claude", createdAtMs: Date.now(), binding: { dispatchId: "C67-RUNNING", allowedPaths } }));
}

test("C67TI2-5: --commit while a Goldfish with an overlapping scope runs prints the notice first and still commits; one outside the scope only warns", () => {
  for (const [scope, overlap] of [[["specs/f/"], true], [["elsewhere/"], false]]) {
    const { root, g } = gitRepo();
    runningGoldfish(root, scope);
    put(root, "specs/f/lifecycle.json", "{}\n");
    g("add", "--", "specs/f/lifecycle.json");
    const notices = [];
    const result = commitStagedPaths(root, { status: "registered", commitPaths: ["specs/f/lifecycle.json"], staged: ["specs/f/lifecycle.json"] }, (text) => notices.push(text));
    assert.equal(result.status, "registered", JSON.stringify(result));
    assert.equal(result.commit, g("rev-parse", "HEAD").stdout.trim(), "the commit is made");
    assert.equal(g("rev-list", "--count", "HEAD").stdout.trim(), "2");
    assert.equal(notices.length, 1); assert.match(notices[0], /C67-RUNNING/u);
    assert.equal(/inside its write scope/u.test(notices[0]), overlap);
    assert.deepEqual(result.runningGoldfish, [notices[0]]);
  }
});

test("C67TI2-6: --commit with no running Goldfish prints no notice and adds no field", () => {
  const { root, g } = gitRepo();
  put(root, "specs/f/lifecycle.json", "{}\n"); g("add", "--", "specs/f/lifecycle.json");
  const notices = [];
  const result = commitStagedPaths(root, { status: "registered", commitPaths: ["specs/f/lifecycle.json"], staged: ["specs/f/lifecycle.json"] }, (text) => notices.push(text));
  assert.deepEqual(notices, []); assert.equal(Object.hasOwn(result, "runningGoldfish"), false); assert.ok(result.commit);
});

// C30J-J13 (AC-112 is the closest accepted criterion; consumer blocker 2026-11-17): an active feature has a DISCARDED predecessor whose registration is retained, both with
// a manifest and a Critic review unit. The review ran and was consumed, yet --add-review-lineage stopped FPR-LINEAGE-FEATURE-AMBIGUOUS (and the delta verb FPR-DELTA-FEATURE)
// because every feature with a review unit counted. The consumed packet's course claim names exactly one feature's course; the lineage verb now derives the feature from it.
// Seam (named): the Critic model call; the verdict is a fixture return, every other step runs through the real entry points (preflight CLI, admission, finalizer).
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
delete GIT_ENV.NODE_TEST_CONTEXT;
const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const jsonText = (value) => `${JSON.stringify(value, null, 2)}\n`;
function git(root, args) {
  const result = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-C", root, ...args], { encoding: "utf8", shell: false, env: GIT_ENV });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}
const commitPaths = (root, paths, message) => { git(root, ["add", "-f", "--", ...paths]); git(root, ["commit", "-qm", message]); return git(root, ["rev-parse", "HEAD"]); };
const CRITIC_SPEC = (id) => `specs/${id}/spec.md`;
/** One feature package with a Critic review unit: the spec, the unit, the topology entries and the manifest (returned as an object so a later commit can re-digest the spec). */
function featurePackage(root, id, { supersedes = null } = {}) {
  const unitPath = `specs/${id}/design/critic-review-unit.json`;
  put(root, CRITIC_SPEC(id), "# Complete behavior\nAC-1: deliver complete behavior\n");
  put(root, unitPath, JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver one complete behavior", specPath: CRITIC_SPEC(id), logicalWorkIds: ["scope-one", "scope-two"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
  const topology = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
    const path = `specs/${id}/${rel}`; put(root, path, `${klass}\n`);
    return { class: klass, path, sha256: sha(readFileSync(join(root, path))), authority, mutability, retention };
  });
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id, rigor: 2 }, state: "approved", candidate: null, supersedes, artifacts: [
    { class: "spec", path: CRITIC_SPEC(id), sha256: sha(readFileSync(join(root, CRITIC_SPEC(id)))), authority: true, mutability: "mutable", retention: "active" },
    { class: "design", path: unitPath, sha256: sha(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain" }, ...topology] };
  put(root, `specs/${id}/lifecycle.json`, JSON.stringify(manifest));
  return manifest;
}
const treeDigests = (root, id) => Object.fromEntries(readdirSync(join(root, "specs", id), { recursive: true }).map(String).filter((rel) => existsSync(join(root, "specs", id, rel)) && !statSync(join(root, "specs", id, rel)).isDirectory()).sort().map((rel) => [rel, sha(readFileSync(join(root, "specs", id, rel)))]));
const SPEC_ARGV = (root, base, candidate, diagnosticPath, registrationCommit) => ["--root", root, "--base", base, "--candidate", candidate, "--spec", CRITIC_SPEC(SUCCESSOR), "--evidence", diagnosticPath, "--registration-commit", registrationCommit];

/**
 * A consumer repository: DISCARDED predecessor `feature-a` (manifest and review unit retained, no review round) and the active successor `feature-b`; round 1 of
 * the successor is walked through preflight, admission and the finalizer.
 */
function consumedRound({ withPredecessor = true, supersedes = null, viaSuccessorOf = false } = {}) {
  const root = tempRoot();
  git(root, ["init", "-q", "-b", "main"]);
  put(root, ".claude/pipeline.yaml", "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: standing-approved\n");
  put(root, "governance/guidelines/review.md", "Review changed code.\n");
  put(root, "governance/policies/checklist.md", "- verify\n");
  put(root, ".gitignore", "/project/pipeline-state.json\n/.claude/pipeline-state.json\n/scratch/\n/evidence/*-targeted-*.log\n");
  put(root, "project/pipeline.json", jsonText({ handover: "docs/state.md", criticFindingRecordPaths: ["docs/findings.md"] }));
  put(root, "docs/state.md", "state v1\n"); put(root, "docs/findings.md", "findings quoted here\n"); put(root, "pipeline.user.yaml", "gates:\n  human_approval: chat\n");
  // The State is not a tracked file in a consumer; a successor course reads the predecessor's discard record from it (the manifest relation alone is not enough for the admission).
  // L20 (viaSuccessorOf): the same State record, but the manifest of the successor keeps supersedes:null and the first review base lies BEFORE that manifest (admission through --successor-of).
  const discardedId = supersedes ?? (viaSuccessorOf ? PREDECESSOR : null);
  if (discardedId !== null) put(root, ".claude/pipeline-state.json", jsonText({ schema: "pipeline.state.v0", activeFeature: null, discardedFeatures: [{ id: discardedId, planPath: `specs/${discardedId}/prd.md`, phaseAtDiscard: "implementation", discardedAt: "2026-11-16T10:00:00.000Z", discardedBy: "Operator", reason: "abandoned", forCommit: null }] }));
  git(root, ["add", "--", "."]); git(root, ["commit", "-qm", "base"]);
  if (withPredecessor) { featurePackage(root, PREDECESSOR); commitPaths(root, [`specs/${PREDECESSOR}`], "the discarded predecessor keeps its registration"); }
  const preSuccessor = git(root, ["rev-parse", "HEAD"]);
  const manifest = featurePackage(root, SUCCESSOR, { supersedes });
  const genesis = commitPaths(root, [`specs/${SUCCESSOR}`], "declare feature review unit");
  put(root, CRITIC_SPEC(SUCCESSOR), "# Complete behavior\nAC-1: deliver complete behavior\nImplemented behavior.\n");
  manifest.artifacts[0].sha256 = sha(readFileSync(join(root, CRITIC_SPEC(SUCCESSOR))));
  put(root, `specs/${SUCCESSOR}/lifecycle.json`, JSON.stringify(manifest));
  const candidate = commitPaths(root, [CRITIC_SPEC(SUCCESSOR), `specs/${SUCCESSOR}/lifecycle.json`], "integrate feature behavior");
  const registered = registerDiagnosticFor(root, candidate, "r1");
  const round = viaSuccessorOf
    ? walkRound(root, { genesis: preSuccessor, candidate, diagnosticPath: registered.diagnosticPath, registrationCommit: registered.registration, n: 1, extraArgv: ["--successor-of", PREDECESSOR] })
    : walkRound(root, { genesis, candidate, diagnosticPath: registered.diagnosticPath, registrationCommit: registered.registration, n: 1 });
  return { root, genesis, preSuccessor, candidate, manifest, ...round };
}
function registerDiagnosticFor(root, candidate, tag) {
  const manifestPath = `specs/${SUCCESSOR}/lifecycle.json`, logPath = `specs/${SUCCESSOR}/evidence/targeted-${tag}.log`, diagnosticPath = `specs/${SUCCESSOR}/evidence/diagnostic-${tag}.json`, capturedPath = `evidence/${SUCCESSOR}-targeted-${tag}.log`;
  const produced = produceCriticDiagnostic({ root, candidate, specPath: CRITIC_SPEC(SUCCESSOR), guardrailPaths: [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"], command: [process.execPath, "-e", "process.exit(0)"], logPath: capturedPath });
  put(root, logPath, readFileSync(join(root, capturedPath)));
  produced.targeted.log.path = logPath;
  put(root, diagnosticPath, JSON.stringify(produced));
  const manifest = JSON.parse(readFileSync(join(root, manifestPath), "utf8"));
  for (const path of [logPath, diagnosticPath]) manifest.artifacts.push({ class: "candidate-evidence", path, sha256: sha(readFileSync(join(root, path))), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
  return { diagnosticPath, registration: commitPaths(root, [manifestPath, logPath, diagnosticPath], `register the ${tag} diagnostic`) };
}
/** Preflight (real CLI), admission and finalizer of one round; the finalizer writes the lineage itself (D223) and returns what it observed. */
function walkRound(root, { genesis, candidate, diagnosticPath, registrationCommit, n, extraArgv = [] }) {
  const argv = [...SPEC_ARGV(root, genesis, candidate, diagnosticPath, registrationCommit), ...extraArgv];
  const preflight = spawnSync(process.execPath, [join(SCRIPTS_DIR, "critic-dispatch-preflight.mjs"), ...argv], { encoding: "utf8", shell: false, env: GIT_ENV, cwd: root });
  const body = JSON.parse(preflight.stdout.split("\n")[0]);
  assert.equal(body.status, "packet-ready", `${preflight.stdout}${preflight.stderr}`);
  const taskId = `critic-round-${n}`, packetId = `a${(n + 9).toString(16)}`.repeat(16);
  put(root, `evidence/dispatch-record-${taskId}.json`, JSON.stringify({ schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [candidate], candidateCommit: candidate, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: [CRITIC_SPEC(SUCCESSOR)] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } }));
  const request = { preflightInput: parseCriticDispatchPreflightArgs(argv), taskId, projectId: "pipeline", sessionId: `session-${n}`, packetId, route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" },
    verdict: { findings: [], pass: true, deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "candidate evidence inspected", briefing_violations: [] } };
  admitSessionCriticReview(request, {});
  const origin = (q) => ({ schema: "pipeline.session-critic-source-return.v1", issuer: "source", packetId: q.packetId, packetDigest: q.packetDigest, claimant: q.claimant, sessionId: q.sessionId, verdictSha256: q.verdictSha256, issuedAtMs: Date.now() - 1000, expiresAtMs: Date.now() + 60000 });
  const finalized = finalizeSessionCriticReview(request, { readOriginalSourceReturnFn: origin });
  assert.equal(finalized.status, "completed", JSON.stringify(finalized));
  return { packetId, finalized, replay: (verdict) => finalizeSessionCriticReview(verdict === undefined ? request : { ...request, verdict }, { readOriginalSourceReturnFn: origin }) };
}

test("J13-1: a retained discarded predecessor with a manifest and a review unit no longer makes the lineage of the consumed round ambiguous (the finalizer and the verb choose the successor)", () => {
  const f = consumedRound();
  const before = treeDigests(f.root, PREDECESSOR);
  assert.deepEqual(Object.keys(before).filter((rel) => rel.includes("critic-lineage")), [], "the predecessor holds no lineage record");
  assert.equal(f.finalized.lineage?.status, "written", `the finalizer writes the lineage under the successor: ${JSON.stringify(f.finalized.lineage)}`);
  assert.match(f.finalized.lineage.lineagePath, new RegExp(`^specs/${SUCCESSOR}/evidence/critic-lineage-[a-f0-9]{64}\\.json$`, "u"));
  const manifestBytes = readFileSync(join(f.root, `specs/${SUCCESSOR}/lifecycle.json`));
  // A repeated identical call is idempotent: the same record, no second one, no change of the manifest.
  const again = addCriticReviewLineage({ root: f.root, packetId: f.packetId });
  assert.equal(again.status, "already-registered", JSON.stringify(again));
  assert.equal(again.lineagePath, f.finalized.lineage.lineagePath);
  assert.deepEqual(readFileSync(join(f.root, `specs/${SUCCESSOR}/lifecycle.json`)), manifestBytes);
  assert.equal(readdirSync(join(f.root, "specs", SUCCESSOR, "evidence")).filter((name) => name.startsWith("critic-lineage-")).length, 1);
  assert.deepEqual(treeDigests(f.root, PREDECESSOR), before, "the predecessor and its history stay byte-identical");
});

/** Take the lineage the finalizer wrote back out of the working tree, so the verb itself has to register it. */
function unregisterLineage(f) {
  rmSync(join(f.root, f.finalized.lineage.lineagePath));
  git(f.root, ["checkout", "--", `specs/${SUCCESSOR}/lifecycle.json`]);
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), "");
}

test("J13-2: the selector --feature is validated against the consumed claim: the bound feature registers, another one is refused naming the bound one, an unknown one is refused, nothing is written by a refusal", () => {
  const f = consumedRound();
  unregisterLineage(f);
  const before = treeDigests(f.root, PREDECESSOR), manifestBytes = readFileSync(join(f.root, `specs/${SUCCESSOR}/lifecycle.json`));
  // Probing the feature the claim does not bind must leave no private state either: the Critic owner store under the git common directory is identical around the probes.
  const store = () => { const dir = join(f.root, ".git", "agent-pipeline"); return readdirSync(dir, { recursive: true }).map(String).sort().map((rel) => [rel, statSync(join(dir, rel)).isDirectory() ? "dir" : sha(readFileSync(join(dir, rel)))]); };
  const storeBefore = store();
  const unknown = addCriticReviewLineage({ root: f.root, packetId: f.packetId, featureId: "feature-zzz" });
  assert.equal(unknown.code, "FPR-LINEAGE-FEATURE-SELECTOR", JSON.stringify(unknown));
  assert.match(unknown.reason, /--add-review-lineage --packet [a-f0-9]{32} --feature <feature id>/u);
  const contradicts = addCriticReviewLineage({ root: f.root, packetId: f.packetId, featureId: PREDECESSOR });
  assert.equal(contradicts.code, "FPR-LINEAGE-FEATURE-SELECTOR-CONTRADICTS", JSON.stringify(contradicts));
  assert.ok(contradicts.reason.includes(`--feature ${SUCCESSOR}`), `the refusal names the bound feature and the command: ${contradicts.reason}`);
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), "", "a refusal writes nothing");
  const dry = addCriticReviewLineage({ root: f.root, packetId: f.packetId, dryRun: true });
  assert.equal(dry.status, "lineage-registrable", JSON.stringify(dry));
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), "", "the dry run writes nothing");
  assert.deepEqual(store(), storeBefore, "the probes of the non-bound feature changed nothing in the Critic owner store");
  const added = addCriticReviewLineage({ root: f.root, packetId: f.packetId, featureId: SUCCESSOR });
  assert.equal(added.status, "lineage-added", JSON.stringify(added));
  assert.equal(added.manifestPath, `specs/${SUCCESSOR}/lifecycle.json`);
  assert.notDeepEqual(readFileSync(join(f.root, added.manifestPath)), manifestBytes, "the successor's manifest lists the lineage record");
  assert.deepEqual(treeDigests(f.root, PREDECESSOR), before, "the predecessor is never touched");
  assert.equal(addCriticReviewLineage({ root: f.root, packetId: f.packetId, featureId: SUCCESSOR }).status, "already-registered");
  assert.equal(addCriticReviewLineage({ root: f.root, packetId: f.packetId }).status, "already-registered");
});

test("J13-3: when the claim binds none of several features, the refusal names every feature with its own code and the selector command", () => {
  const f = consumedRound();
  unregisterLineage(f);
  rmSync(join(f.root, `specs/${SUCCESSOR}/design/critic-review-unit.json`));
  featurePackage(f.root, "feature-c");
  const result = addCriticReviewLineage({ root: f.root, packetId: f.packetId });
  assert.equal(result.code, "FPR-LINEAGE-FEATURE-AMBIGUOUS", JSON.stringify(result));
  assert.match(result.reason, /binds none of them/u);
  for (const id of [PREDECESSOR, "feature-c"]) assert.ok(result.reason.includes(`--add-review-lineage --packet ${f.packetId} --feature ${id}`), `${id}: ${result.reason}`);
  assert.equal(result.features.length, 2);
});

/** The lineage of round 1 committed, then a correction commit with its registered diagnostic: the state in which the delta verb runs. */
function correctedRound(f) {
  commitPaths(f.root, f.finalized.lineage.commitPaths, "register lineage of round 1");
  put(f.root, "src/fix2.mjs", "export const fix2 = 2;\n");
  const candidate = commitPaths(f.root, ["src/fix2.mjs"], "fix: round 2 correction");
  registerDiagnosticFor(f.root, candidate, "r2");
  return candidate;
}
const deltaInput = (root, map) => put(root, "scratch/delta-input.json", JSON.stringify({ changedBehaviorClaims: ["fix-2"], coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: map }));
const DISCARDED_STATE = { discardedFeatures: [{ id: PREDECESSOR, discardedBy: "Operator", reason: "abandoned" }] };

test("J13-4: the delta verb chooses the active feature when the State records the other one as discarded; without that evidence it refuses naming the selector", () => {
  const f = consumedRound();
  correctedRound(f);
  const before = treeDigests(f.root, PREDECESSOR);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const unresolved = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json" });
  assert.equal(unresolved.code, "FPR-DELTA-FEATURE", JSON.stringify(unresolved));
  assert.ok(unresolved.reason.includes(`--add-delta-request <input.json> --feature ${SUCCESSOR}`), unresolved.reason);
  const mapStep = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(mapStep.code, "FPR-DELTA-MAP", JSON.stringify(mapStep));
  deltaInput(f.root, Object.fromEntries(mapStep.changedPaths.map((path) => [path, ["inv-one"]])));
  const added = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  assert.ok(added.commitPaths.every((path) => path.startsWith(`specs/${SUCCESSOR}/`)), JSON.stringify(added.commitPaths));
  assert.deepEqual(treeDigests(f.root, PREDECESSOR), before, "the predecessor is never touched");
});

test("J13-5: the delta selector --feature decides without the State; a feature without a registered lineage and an unknown one are refused; the successor relation of the manifest is a second evidence", () => {
  const f = consumedRound();
  correctedRound(f);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const unknown = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", featureId: "feature-zzz" });
  assert.equal(unknown.code, "FPR-DELTA-FEATURE-SELECTOR", JSON.stringify(unknown));
  const wrong = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", featureId: PREDECESSOR });
  assert.equal(wrong.code, "FPR-DELTA-NO-LINEAGE", `the predecessor holds no registered round: ${JSON.stringify(wrong)}`);
  const chosen = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", featureId: SUCCESSOR });
  assert.equal(chosen.code, "FPR-DELTA-MAP", JSON.stringify(chosen));
});

test("J13-6: the successor relation in the manifest (supersedes) is a second evidence only: alone it retires nothing, with the State's discard record the active feature is chosen, a selector naming a discarded feature is refused", () => {
  const f = consumedRound({ supersedes: PREDECESSOR });
  correctedRound(f);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const alone = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json" });
  assert.equal(alone.code, "FPR-DELTA-FEATURE", JSON.stringify(alone));
  assert.ok(alone.reason.includes(`--add-delta-request <input.json> --feature ${SUCCESSOR}`), alone.reason);
  const chosen = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(chosen.code, "FPR-DELTA-MAP", JSON.stringify(chosen));
  const discarded = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE, featureId: PREDECESSOR });
  assert.equal(discarded.code, "FPR-DELTA-FEATURE-DISCARDED", JSON.stringify(discarded));
  assert.ok(discarded.reason.includes(`--feature ${SUCCESSOR}`), `the refusal names the successor command: ${discarded.reason}`);
});

test("J13-7: the CLI accepts a trailing --feature <id> on the lineage and delta forms only, names it in the usage and the help, and refuses every other composition FPR-ARGS", () => {
  const root = tempRoot(), packet = "a".repeat(32);
  const run = (argv) => { let text = ""; const code = runRegisterFeaturePackage(argv, (chunk) => { text += chunk; }); return { code, out: JSON.parse(text) }; };
  for (const argv of [["--root", root, "--add-review-lineage", "--packet", packet, "--feature", SUCCESSOR], ["--root", root, "--add-delta-request", "in.json", "--feature", SUCCESSOR],
    ["--root", root, "--add-delta-request", "in.json", "--confirm-full-round", "--feature", SUCCESSOR], ["--root", root, "--add-review-lineage", "--packet", packet, "--feature", SUCCESSOR, "--stage"]]) {
    assert.equal(run(argv).out.code, "FPR-NO-APPROVED-PLAN", `${JSON.stringify(argv)}: the shape is accepted (the State is the next refusal)`);
  }
  for (const argv of [["--root", root, "--add-review-unit", "--feature", SUCCESSOR], ["--root", root, "--add-review-lineage", "--packet", packet, "--feature"], ["--root", root, "--add-review-lineage", "--packet", packet, "--feature", "--stage"],
    ["--root", root, "--add-review-lineage", "--packet", packet, "--feature", ""], ["--root", root, "--add-review-lineage", "--packet", packet, "--feature", "--root"], ["--root", root, "--add-diagnostic-evidence", "x.json", "--feature", SUCCESSOR],
    ["--root", root, "--supersedes", PREDECESSOR, "--feature", SUCCESSOR], ["--feature", SUCCESSOR, "--root", root, "--add-review-lineage", "--packet", packet]]) {
    const refusal = run(argv);
    assert.equal(refusal.code, 2); assert.equal(refusal.out.code, "FPR-ARGS", JSON.stringify(argv));
    assert.match(refusal.out.reason, /--add-review-lineage --packet <packetId> \[--feature <feature id>\]/u);
  }
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /--add-review-lineage --packet <packetId> \[--feature <feature id>\]/u);
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /--add-delta-request <input\.json> \[--confirm-full-round\] \[--feature <feature id>\]/u);
});

// C30J-J16: the commit-time lineage guard (the commit-msg hook's core predicate) names its feature the same way the registration verb does (the verb's dry run is the derivation).
const stageCorrection = (root) => { put(root, "src/correction.mjs", "export const correction = 1;\n"); git(root, ["add", "-f", "--", "src/correction.mjs"]); };

test("J16-1: a retained discarded predecessor no longer lets a correction commit through before the lineage is registered; the registration commit and every later commit are allowed", () => {
  const f = consumedRound();
  unregisterLineage(f);
  stageCorrection(f.root);
  const refused = checkCriticLineageBeforeCommit({ root: f.root });
  assert.equal(refused.decision, "refuse", JSON.stringify(refused));
  assert.equal(refused.code, "CRL-LINEAGE-UNREGISTERED");
  assert.equal(refused.featureId, SUCCESSOR, "the guard names the feature the consumed claim binds, not the retained predecessor");
  assert.equal(refused.packetId, f.packetId);
  assert.equal(refused.written, false);
  assert.deepEqual(refused.commitPaths.slice(0, 1), [`specs/${SUCCESSOR}/lifecycle.json`]);
  assert.ok(refused.repair.includes(`--add-review-lineage --packet ${f.packetId}`), refused.repair);
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), "", "the guard writes nothing");
  // Following the printed repair: register, stage the registration, and the same guard allows.
  const added = addCriticReviewLineage({ root: f.root, packetId: f.packetId });
  assert.equal(added.status, "lineage-added", JSON.stringify(added));
  git(f.root, ["add", "-f", "--", ...added.commitPaths]);
  assert.deepEqual([checkCriticLineageBeforeCommit({ root: f.root }).decision, checkCriticLineageBeforeCommit({ root: f.root }).reason], ["allow", "registration-commit"]);
  git(f.root, ["commit", "-qm", "register the lineage together with the correction"]);
  put(f.root, "src/next.mjs", "export const next = 1;\n"); git(f.root, ["add", "-f", "--", "src/next.mjs"]);
  assert.deepEqual([checkCriticLineageBeforeCommit({ root: f.root }).decision, checkCriticLineageBeforeCommit({ root: f.root }).reason], ["allow", "lineage-registered"]);
});

test("J16-2: with the lineage written in the working tree but neither committed nor staged the guard refuses naming the written files; committing them allows", () => {
  const f = consumedRound();
  stageCorrection(f.root);
  const refused = checkCriticLineageBeforeCommit({ root: f.root });
  assert.equal(refused.code, "CRL-LINEAGE-UNREGISTERED", JSON.stringify(refused));
  assert.equal(refused.featureId, SUCCESSOR);
  assert.equal(refused.written, true);
  assert.deepEqual(refused.commitPaths, f.finalized.lineage.commitPaths);
  git(f.root, ["add", "-f", "--", ...f.finalized.lineage.commitPaths]);
  assert.equal(checkCriticLineageBeforeCommit({ root: f.root }).reason, "registration-commit");
});

test("J16-3: single-feature behaviour is unchanged: the same refusal and the same allow reasons without a predecessor", () => {
  const f = consumedRound({ withPredecessor: false });
  unregisterLineage(f);
  stageCorrection(f.root);
  const refused = checkCriticLineageBeforeCommit({ root: f.root });
  assert.deepEqual([refused.decision, refused.code, refused.featureId, refused.written], ["refuse", "CRL-LINEAGE-UNREGISTERED", SUCCESSOR, false], JSON.stringify(refused));
  const added = addCriticReviewLineage({ root: f.root, packetId: f.packetId });
  git(f.root, ["add", "-f", "--", ...added.commitPaths]);
  assert.equal(checkCriticLineageBeforeCommit({ root: f.root }).reason, "registration-commit");
});

test("J16-5: two features that both still qualify after the derivation (the same round recorded under both, in the working tree only): the guard stays open and names the reason and the commands; it writes nothing", () => {
  const f = consumedRound();
  // The lineage the finalizer wrote under the successor is mirrored under the predecessor (a manifest row plus the same record bytes), so the verb's replay rule matches both features.
  const lineageBytes = readFileSync(join(f.root, f.finalized.lineage.lineagePath));
  const mirrored = f.finalized.lineage.lineagePath.replace(`specs/${SUCCESSOR}/`, `specs/${PREDECESSOR}/`);
  put(f.root, mirrored, lineageBytes);
  const predecessorManifest = `specs/${PREDECESSOR}/lifecycle.json`;
  const manifest = JSON.parse(readFileSync(join(f.root, predecessorManifest), "utf8"));
  manifest.artifacts.push({ class: "candidate-evidence", path: mirrored, sha256: sha(lineageBytes), authority: false, mutability: "immutable", retention: "retain" });
  put(f.root, predecessorManifest, JSON.stringify(manifest));
  assert.equal(addCriticReviewLineage({ root: f.root, packetId: f.packetId, dryRun: true }).code, "FPR-LINEAGE-FEATURE-AMBIGUOUS", "the verb itself cannot choose between the two features");
  stageCorrection(f.root);
  const status = git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]);
  const verdict = checkCriticLineageBeforeCommit({ root: f.root });
  assert.deepEqual([verdict.decision, verdict.reason], ["allow", "not-decidable"], JSON.stringify(verdict));
  for (const id of [PREDECESSOR, SUCCESSOR]) assert.ok(verdict.detail.includes(`--add-review-lineage --packet ${f.packetId} --feature ${id}`), `${id}: ${verdict.detail}`);
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), status, "the guard writes nothing");
});

test("J16-4: where the claim binds none of the several features the guard stays open and says so by name, with one runnable command per feature; it writes nothing", () => {
  const f = consumedRound();
  unregisterLineage(f);
  // The successor loses its review unit and a third feature gains one, committed: no feature at HEAD is the one the consumed claim binds.
  git(f.root, ["rm", "-q", "--", `specs/${SUCCESSOR}/design/critic-review-unit.json`]);
  featurePackage(f.root, "feature-c");
  git(f.root, ["add", "-f", "--", "specs/feature-c"]);
  git(f.root, ["commit", "-qm", "the claim binds no feature that holds a review unit"]);
  stageCorrection(f.root);
  const verdict = checkCriticLineageBeforeCommit({ root: f.root });
  assert.deepEqual([verdict.decision, verdict.reason], ["allow", "not-decidable"], JSON.stringify(verdict));
  assert.match(verdict.detail, /more than one feature has a Critic review unit/u);
  assert.ok(verdict.detail.includes(f.packetId), verdict.detail);
  for (const id of [PREDECESSOR, "feature-c"]) assert.ok(verdict.detail.includes(`register-feature-package.mjs --root <root> --add-review-lineage --packet ${f.packetId} --feature ${id}`), `${id}: ${verdict.detail}`);
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), "", "the guard writes nothing");
});

// C31 lane L20 (consumer greenfield): the successor S of a DISCARDED predecessor P is reviewed with --successor-of P, its manifest keeps supersedes:null and the first review
// base lies BEFORE that manifest. The consumed packet seals the successor course (courseSourceSha256), so the lineage writer and the delta path read it from there. Neutral ids only.
const handoverCommit = (root, text) => { put(root, "docs/state.md", text); return commitPaths(root, ["docs/state.md"], "docs: handover"); };
const lineageFiles = (root) => readdirSync(join(root, "specs", SUCCESSOR, "evidence")).filter((name) => name.startsWith("critic-lineage-"));
const STATE_FILE = ".claude/pipeline-state.json";

test("C31-L20-1: the consumed review of a successor admitted through successorOf registers its first lineage (at finalize and by the verb), repeats as a no-op and changes no manifest relation or base", () => {
  const f = consumedRound({ viaSuccessorOf: true });
  assert.equal(f.finalized.lineage?.status, "written", `the finalizer writes the lineage of the successor course itself: ${JSON.stringify(f.finalized.lineage)}`);
  const lineagePath = f.finalized.lineage.lineagePath;
  const record = JSON.parse(readFileSync(join(f.root, lineagePath), "utf8"));
  assert.equal(record.courseBinding.genesisCandidate.base, f.preSuccessor, "the historical base (before the manifest of the successor) is unchanged");
  assert.equal(JSON.parse(readFileSync(join(f.root, `specs/${SUCCESSOR}/lifecycle.json`), "utf8")).supersedes, null, "the manifest relation is never written");
  // Only a handover commit follows the consume; the verb itself registers the same record again from the sealed course.
  unregisterLineage(f);
  handoverCommit(f.root, "state v2\n");
  const before = treeDigests(f.root, PREDECESSOR);
  assert.equal(addCriticReviewLineage({ root: f.root, packetId: f.packetId, dryRun: true }).status, "lineage-registrable");
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), "", "the dry run writes nothing");
  const added = addCriticReviewLineage({ root: f.root, packetId: f.packetId, featureId: SUCCESSOR });
  assert.equal(added.status, "lineage-added", JSON.stringify(added));
  assert.equal(added.lineagePath, lineagePath, "the same record as the one the finalizer wrote");
  const manifestBytes = readFileSync(join(f.root, added.manifestPath));
  for (const selector of [{ featureId: SUCCESSOR }, {}]) {
    const again = addCriticReviewLineage({ root: f.root, packetId: f.packetId, ...selector });
    assert.equal(again.status, "already-registered", JSON.stringify(again));
  }
  assert.deepEqual(readFileSync(join(f.root, added.manifestPath)), manifestBytes, "the replay rewrites no manifest");
  assert.equal(lineageFiles(f.root).length, 1);
  assert.deepEqual(treeDigests(f.root, PREDECESSOR), before, "the predecessor is never touched");
});

test("C31-L20-2: the next delta round resolves the successor feature (the discarded predecessor is never selected) and registers its request without a selector", () => {
  const f = consumedRound({ viaSuccessorOf: true });
  assert.equal(f.finalized.lineage?.status, "written", JSON.stringify(f.finalized.lineage));
  correctedRound(f);
  const before = treeDigests(f.root, PREDECESSOR);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const mapStep = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(mapStep.code, "FPR-DELTA-MAP", JSON.stringify(mapStep));
  deltaInput(f.root, Object.fromEntries(mapStep.changedPaths.map((path) => [path, ["inv-one"]])));
  const added = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  assert.ok(added.commitPaths.every((path) => path.startsWith(`specs/${SUCCESSOR}/`)), JSON.stringify(added.commitPaths));
  assert.deepEqual(treeDigests(f.root, PREDECESSOR), before, "the predecessor is never touched");
});

test("C31-L20-3: the successor is taken from the sealed course only: a State that no longer records the sealed predecessor refuses the lineage with its typed code and a repair that names the cause and a runnable command; nothing is written", () => {
  const f = consumedRound({ viaSuccessorOf: true });
  unregisterLineage(f);
  const state = readFileSync(join(f.root, STATE_FILE), "utf8");
  // Another feature recorded as discarded is not the sealed predecessor: the course source digest of the consumed packet matches none of the candidates.
  writeFileSync(join(f.root, STATE_FILE), state.replaceAll(PREDECESSOR, "feature-q"));
  const refused = addCriticReviewLineage({ root: f.root, packetId: f.packetId, featureId: SUCCESSOR });
  assert.equal(refused.code, "FPR-LINEAGE-COMPILE", JSON.stringify(refused));
  assert.equal(refused.compileCode, "CCA-MANIFEST-READ", JSON.stringify(refused));
  assert.match(refused.reason, /successor of a discarded feature/u, refused.reason);
  assert.match(refused.reason, /records? it under discardedFeatures/u, refused.reason);
  assert.ok(refused.reason.includes(`register-feature-package.mjs --root <root> --add-review-lineage --packet ${f.packetId} --feature ${SUCCESSOR}`), refused.reason);
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), "", "a refusal writes nothing");
  // Restoring the State record is the named repair: the same call then registers.
  writeFileSync(join(f.root, STATE_FILE), state);
  assert.equal(addCriticReviewLineage({ root: f.root, packetId: f.packetId, featureId: SUCCESSOR }).status, "lineage-added");
});

// Cause of the old SCF-PRELAUNCH-ADMISSION (CPP-GIT) on a replay: the prelaunch admission read needs the packet's disposable checkout, which the first finalize removes after the consume
// (the claimed-phase check fails the same way). The replay of the identical finalize reads the consumed state back instead; another verdict never does.
test("C31-L20-5: a replay of the identical finalize after the consume stays refused (single-use caller-authored authorization, pinned by the finalizer suite); the lineage verb is the route that completes a consumed round", () => {
  for (const viaSuccessorOf of [false, true]) {
    const f = consumedRound({ viaSuccessorOf });
    assert.throws(() => f.replay(), (error) => error.code === "SCF-PRELAUNCH-ADMISSION", "a replay is not answered from the consumed state");
    const added = addCriticReviewLineage({ root: f.root, packetId: f.packetId, featureId: viaSuccessorOf ? SUCCESSOR : f.featureId });
    assert.ok(["lineage-added", "already-registered"].includes(added.status), JSON.stringify(added));
  }
});

test("C31-L20-4: with two features recorded as discarded the sealed one is chosen by the course source digest, never the first or the only one", () => {
  const f = consumedRound({ viaSuccessorOf: true });
  unregisterLineage(f);
  const state = JSON.parse(readFileSync(join(f.root, STATE_FILE), "utf8"));
  state.discardedFeatures.unshift({ ...state.discardedFeatures[0], id: "feature-q", planPath: "specs/feature-q/prd.md" });
  writeFileSync(join(f.root, STATE_FILE), jsonText(state));
  const added = addCriticReviewLineage({ root: f.root, packetId: f.packetId, featureId: SUCCESSOR });
  assert.equal(added.status, "lineage-added", JSON.stringify(added));
});

// C31-M2 (L10a + L12; AC-112 is the closest accepted criterion; consumer run B: six refusals before round 2). The behaviour-claims list is derived from the invariants of the
// map, the map is derived from the invariants already registered in the course, and a path without a registered invariant is a typed refusal that names the path and the field.
const deltaInputWithout = (root, fields) => put(root, "scratch/delta-input.json", JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, ...fields }));
const registeredRequest = (root, added) => JSON.parse(readFileSync(join(root, added.deltaRequestPath), "utf8"));

test("C31-M2-1: the behaviour-claims list is not an input any more: it is derived from the invariant ids of the map, and a supplied list still wins", () => {
  const f = consumedRound();
  correctedRound(f);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const changed = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE }).changedPaths;
  const map = Object.fromEntries(changed.map((path, index) => [path, index === 0 ? ["inv-one", "inv-two"] : ["inv-one"]]));
  deltaInputWithout(f.root, { pathInvariantMap: map });
  const added = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  assert.deepEqual(registeredRequest(f.root, added).changedBehaviorClaims, ["inv-one", "inv-two"], "the claims are the sorted unique invariant ids of the map");
  // A supplied list is an override and wins over the derivation.
  deltaInputWithout(f.root, { changedBehaviorClaims: ["claim-x"], pathInvariantMap: map });
  const supplied = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(supplied.status, "delta-request-added", JSON.stringify(supplied));
  assert.deepEqual(registeredRequest(f.root, supplied).changedBehaviorClaims, ["claim-x"]);
});

test("C31-M2-2: a map derived from the invariants already registered in the course is byte for byte the manual map of the same diff (the same request digest)", () => {
  const f = consumedRound();
  correctedRound(f);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const changed = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE }).changedPaths;
  deltaInputWithout(f.root, { pathInvariantMap: Object.fromEntries(changed.map((path) => [path, ["inv-one"]])) });
  const manual = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(manual.status, "delta-request-added", JSON.stringify(manual));
  // The same diff once more, now with nothing but the two confirmations: the map and the claims come from what the course has registered.
  deltaInputWithout(f.root, {});
  const derived = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(derived.status, "already-registered", JSON.stringify(derived));
  assert.equal(derived.deltaRequestPath, manual.deltaRequestPath, "the digest in the path is the digest of the bytes");
});

test("C31-M2-3: a changed path with no registered invariant is a typed refusal that names exactly those paths, the field and the one command; a supplied partial map covers its own paths only", () => {
  const f = consumedRound();
  correctedRound(f);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const changed = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE }).changedPaths;
  assert.ok(changed.includes("src/fix2.mjs"), JSON.stringify(changed));
  deltaInputWithout(f.root, {});
  const none = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(none.code, "FPR-DELTA-INVARIANT-UNKNOWN", JSON.stringify(none));
  // C31-M12 (QG-04, restated): the registered pipeline evidence of the range (manifest, lineage, the base round's diagnostic and log) needs no id, so only the source path is missing.
  assert.deepEqual(none.missingPaths, ["src/fix2.mjs"]);
  assert.ok(none.reason.includes("src/fix2.mjs"), none.reason);
  assert.match(none.reason, /pathInvariantMap/u);
  assert.match(none.reason, /register-feature-package\.mjs --root <root> --add-delta-request scratch\/delta-input\.json/u);
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), "", "a refusal writes nothing");
  deltaInputWithout(f.root, { pathInvariantMap: { "src/fix2.mjs": ["inv-fix"] } });
  // C31-M12 (QG-04, restated): a map for the source path alone is now complete (it used to name the evidence paths as missing); "a covered path is not named as missing" stays pinned
  // by C31-M12-2 below with two source paths.
  const partial = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(partial.status, "delta-request-added", JSON.stringify(partial));
  assert.deepEqual(Object.keys(registeredRequest(f.root, partial).pathInvariantMap), ["src/fix2.mjs"]);
});

// C73 G4b (1) (the case C31-M2-5 changed, with its reason): before G4b a delta request whose supplied claim list is no list of bare ids was REGISTERED and only the preflight refused it
// (RE-DELTA-BINDINGS-INVALID, the same form is still pinned by RE22 of review-economy.test.mjs). The criterion now is that the verb refuses first, names the field, the offender and the expected form, and writes nothing.
test("C31-M2-5: a delta request with an invalid supplied claim list is refused by the verb before anything is written, naming the field, the offender, the expected form and the command", () => {
  const f = consumedRound();
  correctedRound(f);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const changed = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE }).changedPaths;
  const before = git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]);
  put(f.root, "scratch/delta-input.json", JSON.stringify({ changedBehaviorClaims: ["not a bare id!"], coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: Object.fromEntries(changed.map((path) => [path, ["inv-one"]])) }));
  const refused = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(refused.status, "refused", JSON.stringify(refused));
  assert.equal(refused.code, "FPR-DELTA-INPUT-SHAPE");
  assert.match(refused.reason, /changedBehaviorClaims/u);
  assert.match(refused.reason, /not a bare id!/u);
  assert.match(refused.reason, /bare ids/u);
  assert.match(refused.reason, /register-feature-package\.mjs --root <root> --add-delta-request/u);
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), before, "a refusal writes nothing");
});

// The preflight half of the former C31-M2-5, kept with its assertions: a request registered by an OLDER build (compiled directly here, the verb now refuses to write it) still meets the real preflight's RE-DELTA-BINDINGS-INVALID
// with the field, the expected form and the command on the printed line.
test("C31-M2-5b: the real preflight refuses a delta request with an invalid claim list that an older build registered, naming the field, the expected form and the command (reason and repair on the printed line)", () => {
  const f = consumedRound();
  const candidate = correctedRound(f);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const changed = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE }).changedPaths;
  const map = Object.fromEntries(changed.map((path) => [path, ["inv-one"]]));
  put(f.root, "scratch/delta-input.json", JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: map }));
  const valid = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(valid.status, "delta-request-added", JSON.stringify(valid));
  const written = JSON.parse(readFileSync(join(f.root, valid.deltaRequestPath), "utf8"));
  git(f.root, ["checkout", "--", valid.manifestPath]);
  rmSync(join(f.root, valid.deltaRequestPath));
  const compiled = prepareRegisteredCriticDeltaRequest({ courseRequest: { repoRoot: f.root, featureId: SUCCESSOR, baseCommit: valid.preflight.baseCommit, candidateCommit: candidate, registrationCommit: git(f.root, ["rev-parse", "HEAD"]), requestedMode: "delta", acceptedReference: null, criterionLocator: null }, changedBehaviorClaims: ["not a bare id!"], pathInvariantMap: written.pathInvariantMap, coordinatorImpactConfirmed: true, impactAmbiguous: false, deterministicEvidencePaths: null });
  assert.equal(compiled.ok, true, JSON.stringify(compiled));
  const { artifact } = compiled.value;
  const manifest = JSON.parse(readFileSync(join(f.root, valid.manifestPath), "utf8"));
  put(f.root, artifact.path, artifact.bytes);
  put(f.root, valid.manifestPath, `${JSON.stringify({ ...manifest, artifacts: [...manifest.artifacts, artifact.registration] }, null, 2)}\n`);
  const registration = commitPaths(f.root, [valid.manifestPath, artifact.path], "register the delta request");
  const argv = ["--root", f.root, "--base", valid.preflight.baseCommit, "--candidate", candidate, "--spec", CRITIC_SPEC(SUCCESSOR), "--evidence", `specs/${SUCCESSOR}/evidence/diagnostic-r2.json`, "--registration-commit", registration, "--delta-request", artifact.path];
  const run = spawnSync(process.execPath, [join(SCRIPTS_DIR, "critic-dispatch-preflight.mjs"), ...argv], { encoding: "utf8", shell: false, env: GIT_ENV, cwd: f.root });
  const printed = JSON.parse(`${run.stdout}${run.stderr}`.split("\n").find((line) => line.startsWith("{")));
  assert.equal(printed.code, "RE-DELTA-BINDINGS-INVALID", `${run.stdout}${run.stderr}`);
  assert.match(printed.reason, /changedBehaviorClaims/u);
  assert.match(printed.reason, /bare ids/u);
  assert.match(printed.repair, /register-feature-package\.mjs --root <root> --add-delta-request/u);
});

test("C73-G4b (1): every id the admission would refuse is named in one refusal, a written-out description, a duplicate id and a bad path alike, and nothing is written", () => {
  const f = consumedRound();
  correctedRound(f);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const changed = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE }).changedPaths;
  const before = git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]);
  const map = { ...Object.fromEntries(changed.map((path) => [path, ["inv-one"]])), "src/fix2.mjs": ["the guard refuses a stale plan", "dup", "dup"] };
  put(f.root, "scratch/delta-input.json", JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: map }));
  const refused = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(refused.code, "FPR-DELTA-INPUT-SHAPE", JSON.stringify(refused));
  assert.match(refused.reason, /pathInvariantMap/u);
  assert.match(refused.reason, /src\/fix2\.mjs/u);
  assert.match(refused.reason, /the guard refuses a stale plan/u);
  assert.match(refused.reason, /dup/u);
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), before, "a refusal writes nothing");
  // a bare token is fine: the same input made valid registers as before
  put(f.root, "scratch/delta-input.json", JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: { ...Object.fromEntries(changed.map((path) => [path, ["inv-one"]])), "src/fix2.mjs": ["inv-fix"] } }));
  assert.equal(addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE }).status, "delta-request-added", "a valid form still registers");
});

test("C31-M2-4: the help documents the optional fields with one complete copy-paste input", () => {
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /changedBehaviorClaims[^\n]*(?:optional|derived)/iu);
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /Complete input example/u);
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /FPR-DELTA-INVARIANT-UNKNOWN/u);
  const example = /Complete input example[^\n]*\n\s*(\{[^\n]*\})/u.exec(REGISTER_FEATURE_PACKAGE_HELP);
  assert.ok(example, "the example is one JSON line");
  const parsed = JSON.parse(example[1]);
  assert.equal(parsed.coordinatorImpactConfirmed, true);
  assert.equal(parsed.impactAmbiguous, false);
  assert.ok(Object.values(parsed.pathInvariantMap).every((ids) => Array.isArray(ids) && ids.length > 0));
});

// C31-M12 (L10a verb part; AC-112 is the closest accepted criterion): the registered pipeline evidence of the range (the lineage file, a registered Verify evidence file, the manifest, the
// base round's diagnostic) needs no pathInvariantMap key in the verb either; a changed source path, and a path that only looks like evidence, still does.
const M12_VERIFY = `specs/${SUCCESSOR}/evidence/verify-suite-r2.json`;
/** Round 2 of the consumed course: the lineage of round 1 committed, a registered Verify evidence file, optional unregistered lookalike files, then the correction (one or two source files) and its diagnostic. */
function m12Round({ lookalike = null, sources = ["src/fix2.mjs"] } = {}) {
  const f = consumedRound();
  commitPaths(f.root, f.finalized.lineage.commitPaths, "register lineage of round 1");
  const manifestPath = `specs/${SUCCESSOR}/lifecycle.json`;
  put(f.root, M12_VERIFY, JSON.stringify({ schema: "pipeline.verify-evidence.v0", exitCode: 0 }));
  const manifest = JSON.parse(readFileSync(join(f.root, manifestPath), "utf8"));
  manifest.artifacts.push({ class: "candidate-evidence", path: M12_VERIFY, sha256: sha(readFileSync(join(f.root, M12_VERIFY))), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(f.root, manifestPath), JSON.stringify(manifest));
  commitPaths(f.root, [manifestPath, M12_VERIFY], "register the Verify evidence of round 2");
  if (lookalike !== null) { put(f.root, lookalike, "{}\n"); commitPaths(f.root, [lookalike], "a file that only looks like evidence"); }
  for (const source of sources) put(f.root, source, `export const value = ${JSON.stringify(source)};\n`);
  const candidate = commitPaths(f.root, sources, "fix: round 2 correction");
  registerDiagnosticFor(f.root, candidate, "r2");
  return { ...f, candidate2: candidate, manifestPath };
}
const m12Input = (root, map) => put(root, "scratch/delta-input.json", JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, ...(map === undefined ? {} : { pathInvariantMap: map }) }));
const m12Add = (root) => addCriticDeltaRequest({ root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });

test("C31-M12-1: a delta over a range that also changes the lineage file and a registered Verify evidence file registers through the verb with no key for them and reaches packet-ready", () => {
  const f = m12Round();
  m12Input(f.root, { "src/fix2.mjs": ["inv-fix"] });
  const added = m12Add(f.root);
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  const request = registeredRequest(f.root, added);
  assert.deepEqual(Object.keys(request.pathInvariantMap), ["src/fix2.mjs"], "no key and no stand-in id is written for an evidence path");
  assert.ok(request.changedPaths.includes(M12_VERIFY) && request.changedPaths.includes(f.manifestPath) && request.changedPaths.some((path) => path.includes("/critic-lineage-")), `the Critic still sees every changed path: ${request.changedPaths.join(", ")}`);
  const registration = commitPaths(f.root, added.commitPaths, "register the delta request");
  const argv = ["--root", f.root, "--base", added.preflight.baseCommit, "--candidate", f.candidate2, "--spec", CRITIC_SPEC(SUCCESSOR), "--evidence", `specs/${SUCCESSOR}/evidence/diagnostic-r2.json`, "--registration-commit", registration, "--delta-request", added.deltaRequestPath];
  const run = spawnSync(process.execPath, [join(SCRIPTS_DIR, "critic-dispatch-preflight.mjs"), ...argv], { encoding: "utf8", shell: false, env: GIT_ENV, cwd: f.root });
  assert.equal(JSON.parse(run.stdout.split("\n")[0]).status, "packet-ready", `${run.stdout}${run.stderr}`);
});

test("C31-M12-2: a changed source path without a key is still refused FPR-DELTA-INVARIANT-UNKNOWN naming exactly that path (never an evidence path), with the example and the command; nothing is written", () => {
  const f = m12Round({ sources: ["src/fix2.mjs", "src/other2.mjs"] });
  m12Input(f.root, { "src/fix2.mjs": ["inv-fix"] });
  const refused = m12Add(f.root);
  assert.equal(refused.code, "FPR-DELTA-INVARIANT-UNKNOWN", JSON.stringify(refused));
  assert.deepEqual(refused.missingPaths, ["src/other2.mjs"]);
  assert.ok(!refused.reason.includes(M12_VERIFY) && !refused.reason.includes("critic-lineage-"), "an evidence path is not named as missing");
  assert.match(refused.reason, /"src\/other2\.mjs":\["<invariant-id>"\]/u);
  assert.match(refused.reason, /register-feature-package\.mjs --root <root> --add-delta-request scratch\/delta-input\.json/u);
  assert.equal(git(f.root, ["status", "--porcelain", "--untracked-files=all", "--", "specs"]), "", "a refusal writes nothing");
  m12Input(f.root, {});
  assert.deepEqual(m12Add(f.root).missingPaths, ["src/fix2.mjs", "src/other2.mjs"], "with no key at all both source paths are named and no evidence path");
});

test("C31-M12-3: a path that only looks like evidence (a file under the feature's evidence directory that the manifest never registered, committed on its own) is not registered evidence: it still needs its key", () => {
  const lookalike = `specs/${SUCCESSOR}/evidence/verify-suite-forged.json`;
  const f = m12Round({ lookalike });
  m12Input(f.root, { "src/fix2.mjs": ["inv-fix"] });
  const refused = m12Add(f.root);
  assert.equal(refused.code, "FPR-DELTA-INVARIANT-UNKNOWN", JSON.stringify(refused));
  assert.deepEqual(refused.missingPaths, [lookalike]);
  m12Input(f.root, { "src/fix2.mjs": ["inv-fix"], [lookalike]: ["inv-fix"] });
  assert.equal(m12Add(f.root).status, "delta-request-added", "keyed, the same path registers");
});

test("C31-M12-5: the path skeleton of an absent input file says the registered evidence paths need no entry, and the skeleton completed for the source path alone registers", () => {
  const f = m12Round();
  const skeletonRefusal = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(skeletonRefusal.code, "FPR-DELTA-INPUT-PATH", JSON.stringify(skeletonRefusal));
  assert.match(skeletonRefusal.reason, /\d+ of the paths are registered pipeline evidence[^)]*need no entry/u);
  const skeleton = JSON.parse(readFileSync(join(f.root, "scratch/delta-input.json"), "utf8"));
  assert.ok(Object.hasOwn(skeleton.pathInvariantMap, M12_VERIFY) && skeleton.pathInvariantMap["src/fix2.mjs"].length === 0, "the skeleton still lists every changed path");
  put(f.root, "scratch/delta-input.json", JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: { ...skeleton.pathInvariantMap, "src/fix2.mjs": ["inv-fix"] } }));
  const added = m12Add(f.root);
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  assert.deepEqual(Object.keys(registeredRequest(f.root, added).pathInvariantMap), ["src/fix2.mjs"], "the empty evidence lists of the skeleton are no keys");
});

test("C31-M12-4: the help no longer says the map must hold exactly the changed paths; it says every behaviour path needs an entry and registered evidence paths need none", () => {
  assert.doesNotMatch(REGISTER_FEATURE_PACKAGE_HELP, /exactly the changed paths/iu);
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /every behaviou?r path/iu);
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /registered evidence paths? (?:need|needs) no entry/iu);
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /--write-delta-skeleton/u);
  assert.match(REGISTER_FEATURE_PACKAGE_HELP, /AI-Assisted: true.*Dispatch: stage-0 \(elephant\)/u);
});

// C72 W1-C (C17, B19; AC-264 is the closest accepted criterion): a refusal names the right flag or route.
test("C72 W1-C (a) a Verify evidence passed to --add-diagnostic-evidence is refused FPR-DIAG-SCHEMA and the refusal names --add-verify-evidence with the same path", () => {
  const root = tempRoot();
  git(root, ["init", "-q", "-b", "main"]);
  featurePackage(root, SUCCESSOR);
  const verifyPath = `specs/${SUCCESSOR}/evidence/verify-r2.json`;
  put(root, verifyPath, JSON.stringify({ schema: "pipeline.verify-evidence.v0", exitCode: 0 }));
  const refused = addCriticDiagnosticEvidence({ root, state: { activeFeature: { id: SUCCESSOR } }, path: verifyPath });
  assert.equal(refused.code, "FPR-DIAG-SCHEMA", JSON.stringify(refused));
  assert.match(refused.reason, new RegExp(`--add-verify-evidence ${verifyPath.replaceAll(".", "\\.")}`, "u"));
  put(root, `specs/${SUCCESSOR}/evidence/other.json`, JSON.stringify({ schema: "something-else" }));
  const other = addCriticDiagnosticEvidence({ root, state: { activeFeature: { id: SUCCESSOR } }, path: `specs/${SUCCESSOR}/evidence/other.json` });
  assert.equal(other.code, "FPR-DIAG-SCHEMA");
  assert.doesNotMatch(other.reason, /--add-verify-evidence/u, "only a Verify evidence is pointed at the other verb");
});

test("C72 W1-C (b) FPR-DELTA-NO-DIAGNOSTIC names the one delta driver, that evidence-only followers are admitted, and the detached-checkout route", () => {
  const f = consumedRound();
  commitPaths(f.root, f.finalized.lineage.commitPaths, "register lineage of round 1");
  put(f.root, "src/fix2.mjs", "export const fix2 = 2;\n");
  commitPaths(f.root, ["src/fix2.mjs"], "fix: round 2 correction");
  m12Input(f.root, { "src/fix2.mjs": ["inv-fix"] });
  const refused = m12Add(f.root);
  assert.equal(refused.code, "FPR-DELTA-NO-DIAGNOSTIC", JSON.stringify(refused));
  assert.match(refused.reason, /critic-delta-round\.mjs/u);
  assert.match(refused.reason, /evidence-only commits/u);
  assert.match(refused.reason, /N commits follow the candidate/u);
  assert.match(refused.reason, /git worktree add --detach/u);
  assert.doesNotMatch(refused.reason, /can be produced only while HEAD is the candidate/u, "the outdated claim is gone");
});

test("C72 W1-C (c) the delta driver's own candidate choice reads the real repository: the verb's candidate, the lineage tail as base, the followers with their subjects, and whether all of them are evidence-only", () => {
  const f = consumedRound();
  const candidate = correctedRound(f);
  const deps = defaultDeps(f.root);
  const first = deps.pickCandidate(f.root, SUCCESSOR);
  assert.equal(first.candidate, candidate);
  assert.equal(first.base, f.candidate, "the base is the candidate of the registered round 1");
  assert.deepEqual(first.followers.map((entry) => entry.subject), ["register the r2 diagnostic"]);
  assert.equal(first.evidenceOnly, true, "a manifest registration is evidence-only");
  put(f.root, "docs/note.md", "a note after the candidate\n");
  commitPaths(f.root, ["docs/note.md"], "docs: a note after the candidate");
  const second = deps.pickCandidate(f.root, SUCCESSOR);
  assert.equal(second.candidate, candidate, "the verb passes a documentation-only commit over, so the candidate is the same");
  assert.equal(second.followers.length, 2);
  assert.equal(second.evidenceOnly, false, "the diagnostic producer admits no documentation commit as a follower: the driver stops up front");
  assert.equal(deps.pickCandidate(f.root, "no-such-feature"), null, "an unknown feature is no choice (the driver keeps today's HEAD default)");
});

test("C72 W1-C (d) the path skeleton of an absent input file carries the invariant ids a registered delta request of the course already holds (C17: pinned, not new)", () => {
  const f = m12Round();
  m12Input(f.root, { "src/fix2.mjs": ["inv-fix"] });
  assert.equal(m12Add(f.root).status, "delta-request-added");
  const refused = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input-next.json", state: DISCARDED_STATE });
  assert.equal(refused.code, "FPR-DELTA-INPUT-PATH", JSON.stringify(refused));
  assert.deepEqual(JSON.parse(readFileSync(join(f.root, "scratch/delta-input-next.json"), "utf8")).pathInvariantMap["src/fix2.mjs"], ["inv-fix"]);
});

// C73 S4b (2) (AC-264, greenfield 070_15): the skeleton also takes a changed source path's id from the architecture map's module ownership (visible and editable, never registered silently),
// and its answer names the paths it could not map instead of leaving the whole map to be filled by hand. The two judgment fields stay the Coordinator's (D223).
const S4B_MODULE = ["---", "id: application", "responsibility: The fixture surface.", "nonResponsibilities: []", "ownedPaths:", "  - src/**", "publicContracts:", "  - src/fix2.mjs", "allowedDependencies: []", "authorityEffects: []", "verificationEntryPoints:", "  - src/fix2.mjs", "adrReferences: []", "---", "", "# Module: application", ""].join("\n");
test("C73-S4b (2) the path skeleton pre-fills a source path from its architecture module, names the paths it cannot map, and says only the judgment fields remain when every path resolves", () => {
  const f = m12Round({ sources: ["src/fix2.mjs", "docs/orphan.md"] });
  put(f.root, "architecture/map/index.md", "# Architecture Navigation Map Index\n\n## Governed Modules\n\n- [application](application.md)\n");
  put(f.root, "architecture/map/application.md", S4B_MODULE);
  const refused = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(refused.code, "FPR-DELTA-INPUT-PATH", JSON.stringify(refused));
  const skeleton = JSON.parse(readFileSync(join(f.root, "scratch/delta-input.json"), "utf8"));
  assert.deepEqual(skeleton.pathInvariantMap["src/fix2.mjs"], ["module-application"]);
  assert.deepEqual(skeleton.pathInvariantMap["docs/orphan.md"], []);
  assert.deepEqual(refused.unmappedPaths, ["docs/orphan.md"]);
  assert.deepEqual(refused.prefilled.moduleOwnership, { "src/fix2.mjs": "module-application" });
  assert.match(refused.reason, /no invariant id and no owning module: docs\/orphan\.md/u);
  assert.equal(Object.hasOwn(skeleton, "coordinatorImpactConfirmed") || Object.hasOwn(skeleton, "impactAmbiguous"), false, "a judgment field is never filled");
  const complete = m12Round();
  put(complete.root, "architecture/map/index.md", "# Architecture Navigation Map Index\n\n## Governed Modules\n\n- [application](application.md)\n");
  put(complete.root, "architecture/map/application.md", S4B_MODULE);
  const only = addCriticDeltaRequest({ root: complete.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.deepEqual(only.unmappedPaths, []);
  assert.match(only.reason, /every changed path is mapped[^]*only coordinatorImpactConfirmed, impactAmbiguous remain/u);
});

// C73 S4d (item 2, AC-264; AGY greenfield 070_15 pass 25-26): a path an earlier registered delta request of the course already mapped is pre-filled from it (named `previous-round`, before the module
// fallback); the answer says which changed paths are NEW since then, so the Coordinator completes only those. The two judgment fields stay the Coordinator's (D223).
test("C73-S4d (2) the skeleton names where each entry came from, and lists the changed source paths no earlier round mapped as new since then", () => {
  const f = m12Round({ sources: ["src/fix2.mjs", "src/fix3.mjs", "docs/orphan.md"] });
  put(f.root, "architecture/map/index.md", "# Architecture Navigation Map Index\n\n## Governed Modules\n\n- [application](application.md)\n");
  put(f.root, "architecture/map/application.md", S4B_MODULE.replace("src/fix2.mjs", "src/fix3.mjs"));
  const known = new Map([["src/fix2.mjs", ["inv-fix"]]]);
  const answer = writeDeltaInputSkeleton({ root: f.root, featureId: SUCCESSOR, inputPath: "scratch/delta-prev.json", baseCommit: `${f.candidate2}^`, candidate: f.candidate2, known });
  const skeleton = JSON.parse(readFileSync(join(f.root, "scratch/delta-prev.json"), "utf8"));
  assert.deepEqual(skeleton.pathInvariantMap["src/fix2.mjs"], ["inv-fix"], "taken from the earlier request, ahead of the module fallback");
  assert.deepEqual(skeleton.pathInvariantMap["src/fix3.mjs"], ["module-application"]);
  assert.deepEqual(skeleton.pathInvariantMap["docs/orphan.md"], []);
  assert.equal(Object.hasOwn(skeleton, "coordinatorImpactConfirmed") || Object.hasOwn(skeleton, "impactAmbiguous"), false, "a judgment field is never filled");
  assert.deepEqual(answer.prefilled.provenance, { "src/fix2.mjs": "previous-round", "src/fix3.mjs": "module-ownership", "docs/orphan.md": "unmapped" });
  assert.deepEqual(answer.newSincePreviousRound, ["docs/orphan.md", "src/fix3.mjs"], "the changed non-evidence paths no earlier request mapped, sorted");
  assert.match(answer.reason, /new since the previous round: docs\/orphan\.md, src\/fix3\.mjs/u);
  const first = writeDeltaInputSkeleton({ root: f.root, featureId: SUCCESSOR, inputPath: "scratch/delta-none.json", baseCommit: `${f.candidate2}^`, candidate: f.candidate2, known: new Map() });
  assert.equal(first.newSincePreviousRound, null, "without an earlier request nothing is new since then");
  assert.doesNotMatch(first.reason, /new since the previous round/u);
});

// C73 G4b (2) (AC-264 is the closest accepted criterion; S4d forward): the answer of the skeleton verb itself carries where each entry came from and what is new, not only the refusal of --add-delta-request.
test("C73-G4b (2): the --write-delta-skeleton answer carries prefilled.provenance, newSincePreviousRound and unmappedPaths", () => {
  const f = m12Round({ sources: ["src/fix2.mjs", "docs/orphan.md"] });
  put(f.root, "architecture/map/index.md", "# Architecture Navigation Map Index\n\n## Governed Modules\n\n- [application](application.md)\n");
  put(f.root, "architecture/map/application.md", S4B_MODULE);
  put(f.root, ".claude/pipeline-state.json", JSON.stringify({ schema: "pipeline.state.v0", ...DISCARDED_STATE }));
  const out = [];
  assert.equal(runRegisterFeaturePackage(["--root", f.root, "--write-delta-skeleton", "scratch/skel-g4b.json", "--feature", SUCCESSOR], (t) => out.push(t)), 0, out.join(""));
  const body = JSON.parse(out.join(""));
  assert.equal(body.status, "delta-skeleton-written");
  assert.deepEqual(body.prefilled?.provenance, { "src/fix2.mjs": "module-ownership", "docs/orphan.md": "unmapped" });
  assert.equal(body.newSincePreviousRound, null, "the course holds no earlier request");
  assert.deepEqual(body.unmappedPaths, ["docs/orphan.md"]);
});

test("C33b S7: --write-delta-skeleton writes the path skeleton and exits 0, and refuses to overwrite an existing file", () => {
  const f = m12Round();
  put(f.root, ".claude/pipeline-state.json", JSON.stringify({ schema: "pipeline.state.v0", ...DISCARDED_STATE }));
  const out = [];
  const code = runRegisterFeaturePackage(["--root", f.root, "--write-delta-skeleton", "scratch/skel.json", "--feature", SUCCESSOR], (t) => out.push(t));
  assert.equal(code, 0, out.join(""));
  const body = JSON.parse(out.join(""));
  assert.equal(body.status, "delta-skeleton-written");
  assert.equal(body.skeletonWritten, true);
  assert.ok(existsSync(join(f.root, "scratch/skel.json")));
  const second = [];
  assert.equal(runRegisterFeaturePackage(["--root", f.root, "--write-delta-skeleton", "scratch/skel.json", "--feature", SUCCESSOR], (t) => second.push(t)), 2);
  assert.equal(JSON.parse(second.join("")).code, "FPR-DELTA-INPUT-EXISTS");
});

test("C60: approved mini-profile v8 feature registers lifecycle.json with an immutable mini-plan approval record and accepts --add-verify-evidence while non-mini v8 remains refused", () => {
  const root = tempRoot();
  git(root, ["init", "--quiet", "--initial-branch=main"]);
  git(root, ["config", "user.email", "test@example.invalid"]);
  git(root, ["config", "user.name", "Test"]);
  const featureId = "mini-ci-fix";
  const prdPath = `specs/${featureId}/prd.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const prdBytes = "# Mini CI Fix\n\nUpdates `.github/workflows/release.yml`.\n";
  const specBytes = "# Spec\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | CI passes | `tests/ci.test.mjs` |\n";
  put(root, prdPath, prdBytes);
  put(root, specPath, specBytes);
  git(root, ["add", "."]); git(root, ["commit", "-m", "chore: seed mini feature"]);
  const head = git(root, ["rev-parse", "HEAD"]);
  const tree = git(root, ["rev-parse", "HEAD^{tree}"]);
  const authority = {
    schema: "pipeline.po-gate-authority.v2", humanFacing: "en",
    sourceSha256: "1".repeat(64), runtimeSha256: "2".repeat(64), receiptSha256: "3".repeat(64),
    repositoryFingerprint: "4".repeat(64), planPath: prdPath, planSha256: sha(prdBytes),
    specPath, specSha256: sha(specBytes),
  };
  const submission = {
    schema: PLAN_SUBMISSION_SCHEMA, featureId, planPath: prdPath, planSha256: sha(prdBytes),
    specPath, specSha256: sha(specBytes), profile: "mini", profileSha256: "5".repeat(64),
    submittedBy: "agent", submittedAt: "2026-11-23T12:00:00.000Z",
  };
  const approval = {
    schema: "pipeline.plan-approval.v8", submissionSha256: sha256CanonicalJson(submission),
    approvedBy: "verified:po-key", approvedAt: "2026-11-23T12:05:00.000Z",
    profileSha256: submission.profileSha256, poGateAuthority: authority,
    priorInvalidationSha256: null, designApprovalBinding: null, designApproval: null,
  };
  const miniState = {
    schema: "pipeline.state.v0",
    activeFeature: { id: featureId, planPath: prdPath, phase: "implementation" },
    planApproved: true, planSubmission: submission, planApproval: approval,
  };

  // Non-mini v8 (without v9 acceptedContract) MUST remain refused FPR-NO-APPROVED-PLAN.
  const nonMiniSubmission = { ...submission, profile: "feature" };
  const nonMiniRefusal = registerFeaturePackage({
    root,
    state: { ...miniState, planSubmission: nonMiniSubmission, planApproval: { ...approval, submissionSha256: sha256CanonicalJson(nonMiniSubmission) } },
    readAcceptedDeliveryContract: () => ({ ok: false, code: "CAC-ENVELOPE-UNAVAILABLE" }),
  });
  assert.equal(nonMiniRefusal.status, "refused");
  assert.equal(nonMiniRefusal.code, "FPR-NO-APPROVED-PLAN");

  // Approved mini v8 registers cleanly, creating mini-plan-approval-<sha>.json, acceptance, result, review-unit and lifecycle.json.
  const reg = registerFeaturePackage({
    root,
    state: miniState,
    readAcceptedDeliveryContract: () => { throw new Error("v9 accepted-contract reader must not be invoked for mini-profile approval records"); },
  });
  assert.equal(reg.status, "registered", JSON.stringify(reg));
  assert.equal(reg.rigor, 1);
  assert.match(reg.envelopePath, /^specs\/mini-ci-fix\/evidence\/mini-plan-approval-[a-f0-9]{64}\.json$/u);
  assert.equal(existsSync(join(root, reg.manifestPath)), true);
  assert.equal(existsSync(join(root, reg.envelopePath)), true);

  // Idempotent second registration.
  const again = registerFeaturePackage({
    root,
    state: miniState,
    readAcceptedDeliveryContract: () => ({ ok: false, code: "CAC-ENVELOPE-UNAVAILABLE" }),
  });
  assert.equal(again.status, "already-registered", JSON.stringify(again));

  // Verify evidence registration works on top of the mini manifest without tripping v9 envelope readback.
  const verifyPath = `specs/${featureId}/evidence/verify-candidate.json`;
  put(root, verifyPath, JSON.stringify({
    schema: "pipeline.verify-evidence.v0", mode: "candidate", exitCode: 0,
    commit: head, tree, candidate: { commit: head, tree },
  }, null, 2));
  const addedVerify = addVerifyEvidence({
    root,
    state: miniState,
    path: verifyPath,
    readAcceptedDeliveryContract: () => ({ ok: false, code: "CAC-ENVELOPE-UNAVAILABLE" }),
  });
  assert.equal(addedVerify.status, "verify-evidence-added", JSON.stringify(addedVerify));
});

test("P0-4: approved mini-profile plan supersedes an earlier valid mini manifest across reopen-design -> re-approve -> re-register, retaining prior approvals and rejecting invalid/non-mini-only manifests", () => {
  const root = tempRoot();
  git(root, ["init", "--quiet", "--initial-branch=main"]);
  git(root, ["config", "user.email", "test@example.invalid"]);
  git(root, ["config", "user.name", "Test"]);
  put(root, "seed.txt", "seed\n");
  git(root, ["add", "."]);
  git(root, ["commit", "-m", "chore: seed mini repo"]);
  const featureId = "mini-reopen-fix";
  const prdPath = `specs/${featureId}/prd.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const manifestPath = `specs/${featureId}/lifecycle.json`;
  const makeMiniState = (prdBytes, specBytes, tag) => {
    put(root, prdPath, prdBytes);
    put(root, specPath, specBytes);
    const prdSha = sha(Buffer.from(prdBytes));
    const specSha = sha(Buffer.from(specBytes));
    const authority = {
      schema: "pipeline.po-gate-authority.v2",
      humanFacing: "en",
      sourceSha256: "1".repeat(64),
      runtimeSha256: "2".repeat(64),
      receiptSha256: "3".repeat(64),
      repositoryFingerprint: "4".repeat(64),
      planPath: prdPath,
      planSha256: prdSha,
      specPath,
      specSha256: specSha,
    };
    const submission = {
      schema: PLAN_SUBMISSION_SCHEMA,
      featureId,
      planPath: prdPath,
      planSha256: prdSha,
      specPath,
      specSha256: specSha,
      profile: "mini",
      profileSha256: "5".repeat(64),
      submittedBy: "agent",
      submittedAt: `2026-12-0${tag}T10:00:00.000Z`,
    };
    const approval = {
      schema: "pipeline.plan-approval.v8",
      submissionSha256: sha256CanonicalJson(submission),
      approvedBy: "verified:po-key",
      approvedAt: `2026-12-0${tag}T10:05:00.000Z`,
      profileSha256: submission.profileSha256,
      poGateAuthority: authority,
      priorInvalidationSha256: null,
      designApprovalBinding: null,
      designApproval: null,
    };
    return {
      prdSha,
      specSha,
      state: {
        schema: "pipeline.state.v0",
        activeFeature: { id: featureId, planPath: prdPath, phase: "implementation" },
        planApproved: true,
        planSubmission: submission,
        planApproval: approval,
      },
    };
  };
  const noV9Reader = () => { throw new Error("v9 accepted-contract reader must not be invoked for mini-profile approval records"); };

  // 1. Initial mini approve -> register.
  const v1 = makeMiniState("# Mini PRD v1\n", "# Spec v1\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | first behavior | `tests/1.test.mjs` |\n", 1);
  const reg1 = registerFeaturePackage({ root, state: v1.state, readAcceptedDeliveryContract: noV9Reader });
  assert.equal(reg1.status, "registered", JSON.stringify(reg1));
  assert.match(reg1.envelopePath, new RegExp(`^specs/${featureId}/evidence/mini-plan-approval-[a-f0-9]{64}\\.json$`, "u"));

  // 2. Reopen -> edit PRD/Spec -> re-approve -> re-register (v2).
  const v2 = makeMiniState("# Mini PRD v2\nUpdated scope.\n", "# Spec v2\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | first behavior | `tests/1.test.mjs` |\n| AC-2 | reopened behavior | `tests/2.test.mjs` |\n", 2);
  const reg2 = registerFeaturePackage({ root, state: v2.state, readAcceptedDeliveryContract: noV9Reader });
  assert.equal(reg2.status, "registered", JSON.stringify(reg2));
  assert.notEqual(reg2.envelopePath, reg1.envelopePath);
  assert.equal(existsSync(join(root, reg1.envelopePath)), true, "prior approval record file remains on disk");
  assert.equal(existsSync(join(root, reg2.envelopePath)), true, "new approval record file is written");

  const manifest2 = JSON.parse(readFileSync(join(root, manifestPath), "utf8"));
  assert.equal(manifest2.artifacts.find((e) => e.class === "prd")?.sha256, v2.prdSha);
  assert.equal(manifest2.artifacts.find((e) => e.class === "spec")?.sha256, v2.specSha);
  const evidence2 = manifest2.artifacts.filter((e) => e.class === "candidate-evidence");
  assert.deepEqual(evidence2.map((e) => e.path), [reg1.envelopePath, reg2.envelopePath]);
  assert.ok(evidence2.every((e) => e.retention === "retain" && e.authority === false && e.mutability === "immutable"));
  assert.equal(validateFeaturePackage(root, manifestPath).ok, true);
  assert.deepEqual(JSON.parse(readFileSync(join(root, `specs/${featureId}/design/critic-review-unit.json`), "utf8")).criterionIds, ["AC-1", "AC-2"]);

  // Idempotent replay after re-registration returns already-registered.
  assert.equal(registerFeaturePackage({ root, state: v2.state, readAcceptedDeliveryContract: noV9Reader }).status, "already-registered");

  // 3. Second reopen -> re-approve -> re-register (v3) retains both prior mini approvals.
  const v3 = makeMiniState("# Mini PRD v3\n", "# Spec v3\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | first behavior | `tests/1.test.mjs` |\n| AC-2 | reopened behavior | `tests/2.test.mjs` |\n", 3);
  const reg3 = registerFeaturePackage({ root, state: v3.state, readAcceptedDeliveryContract: noV9Reader });
  assert.equal(reg3.status, "registered", JSON.stringify(reg3));
  const manifest3 = JSON.parse(readFileSync(join(root, manifestPath), "utf8"));
  assert.deepEqual(manifest3.artifacts.filter((e) => e.class === "candidate-evidence").map((e) => e.path), [reg1.envelopePath, reg2.envelopePath, reg3.envelopePath]);
  assert.equal(validateFeaturePackage(root, manifestPath).ok, true);

  // 4. Negative controls: invalid manifest, non-supersedable state, missing prior envelope, or non-mini evidence must refuse FPR-MANIFEST-CONFLICT without modifying lifecycle.json.
  const v4 = makeMiniState("# Mini PRD v4\n", "# Spec v4\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | first behavior | `tests/1.test.mjs` |\n", 4);
  const savedManifestBytes = readFileSync(join(root, manifestPath));

  const verifyingManifest = { ...manifest3, state: "verifying", candidate: { commit: "a".repeat(40), tree: "b".repeat(40) } };
  put(root, manifestPath, `${JSON.stringify(verifyingManifest, null, 2)}\n`);
  assert.equal(registerFeaturePackage({ root, state: v4.state, readAcceptedDeliveryContract: noV9Reader }).code, "FPR-MANIFEST-CONFLICT");

  const brokenManifest = { ...manifest3, artifacts: manifest3.artifacts.map((entry, idx) => (idx === 0 ? { ...entry, retention: "nonsense" } : entry)) };
  put(root, manifestPath, `${JSON.stringify(brokenManifest, null, 2)}\n`);
  assert.equal(registerFeaturePackage({ root, state: v4.state, readAcceptedDeliveryContract: noV9Reader }).code, "FPR-MANIFEST-CONFLICT");

  const extraPath = `specs/${featureId}/evidence/verify-candidate.json`;
  put(root, extraPath, "{\"schema\":\"pipeline.verify-evidence.v0\"}\n");
  const mixedManifest = { ...manifest3, artifacts: [...manifest3.artifacts, { class: "candidate-evidence", path: extraPath, sha256: sha(readFileSync(join(root, extraPath))), authority: false, mutability: "immutable", retention: "retain" }] };
  put(root, manifestPath, `${JSON.stringify(mixedManifest, null, 2)}\n`);
  assert.equal(registerFeaturePackage({ root, state: v4.state, readAcceptedDeliveryContract: noV9Reader }).code, "FPR-MANIFEST-CONFLICT");

  // Restore valid manifest3, then corrupt reg1 file on disk -> refused FPR-MANIFEST-CONFLICT and lifecycle.json untouched.
  put(root, manifestPath, savedManifestBytes);
  const savedReg1Bytes = readFileSync(join(root, reg1.envelopePath));
  put(root, reg1.envelopePath, "{\"tampered\":true}\n");
  const tamperedRefusal = registerFeaturePackage({ root, state: v4.state, readAcceptedDeliveryContract: noV9Reader });
  assert.equal(tamperedRefusal.code, "FPR-MANIFEST-CONFLICT");
  assert.deepEqual(readFileSync(join(root, manifestPath)), savedManifestBytes);
  put(root, reg1.envelopePath, savedReg1Bytes);
});

// C93-W2-1 (GAP-1 + GAP-10b; AC-264): follow-up feature Critic delta CLI excludes state.closedFeatures, prefers state.activeFeature.id,
// preserves ambiguity refusals when activeFeature is absent across multiple open features, and hints --write-delta-skeleton on FPR-DELTA-INPUT-SHAPE.
test("C93-W2-1 (a): Feature 2 active while Feature 1 is in state.closedFeatures auto-selects Feature 2 without --feature, and prefers activeFeature.id among multiple open features while preserving explicit --feature", () => {
  const f = consumedRound();
  correctedRound(f);
  const before = treeDigests(f.root, PREDECESSOR);
  deltaInputWithout(f.root, { pathInvariantMap: { "src/fix2.mjs": ["inv-fix"] } });

  const closedOnlyState = {
    closedFeatures: [{ id: PREDECESSOR, planPath: `specs/${PREDECESSOR}/prd.md`, closedAt: "2026-11-16T10:00:00.000Z" }],
    activeFeature: { id: SUCCESSOR, planPath: `specs/${SUCCESSOR}/prd.md`, phase: "implementation" },
  };
  const added = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: closedOnlyState });
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  assert.ok(added.commitPaths.every((path) => path.startsWith(`specs/${SUCCESSOR}/`)), JSON.stringify(added.commitPaths));
  assert.deepEqual(treeDigests(f.root, PREDECESSOR), before, "the closed predecessor is never touched");

  // Even when a third non-closed, non-discarded feature holds a review unit, state.activeFeature.id resolves the course without --feature.
  featurePackage(f.root, "feature-c");
  const withThird = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: closedOnlyState });
  assert.equal(withThird.status, "already-registered", JSON.stringify(withThird));

  // Explicit --feature selector behavior stays unchanged: selecting a closed (non-discarded) feature with a review unit still selects it (hitting FPR-DELTA-NO-LINEAGE here).
  const explicitClosed = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: closedOnlyState, featureId: PREDECESSOR });
  assert.equal(explicitClosed.code, "FPR-DELTA-NO-LINEAGE", JSON.stringify(explicitClosed));
});

test("C93-W2-1 (b): multiple open non-closed non-discarded features with no activeFeature still refuses FPR-DELTA-FEATURE", () => {
  const f = consumedRound();
  correctedRound(f);
  deltaInputWithout(f.root, { pathInvariantMap: { "src/fix2.mjs": ["inv-fix"] } });

  const noActiveTwoOpen = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: { activeFeature: null, closedFeatures: [] } });
  assert.equal(noActiveTwoOpen.code, "FPR-DELTA-FEATURE", JSON.stringify(noActiveTwoOpen));
  assert.ok(noActiveTwoOpen.reason.includes(`--add-delta-request <input.json> --feature ${SUCCESSOR}`), noActiveTwoOpen.reason);

  // One closed feature + two open features with activeFeature: null also remains ambiguous (FPR-DELTA-FEATURE).
  featurePackage(f.root, "feature-c");
  const oneClosedTwoOpen = addCriticDeltaRequest({
    root: f.root,
    inputPath: "scratch/delta-input.json",
    state: { activeFeature: null, closedFeatures: [{ id: PREDECESSOR, planPath: `specs/${PREDECESSOR}/prd.md` }] },
  });
  assert.equal(oneClosedTwoOpen.code, "FPR-DELTA-FEATURE", JSON.stringify(oneClosedTwoOpen));
  assert.ok(oneClosedTwoOpen.reason.includes(`--add-delta-request <input.json> --feature ${SUCCESSOR}`), oneClosedTwoOpen.reason);
  assert.ok(oneClosedTwoOpen.reason.includes("--add-delta-request <input.json> --feature feature-c"), oneClosedTwoOpen.reason);
});

test("C93-W2-1 (c): FPR-DELTA-INPUT-SHAPE mentions both the complete input example and a direct --write-delta-skeleton command hint", () => {
  const f = consumedRound();
  correctedRound(f);
  put(f.root, "scratch/delta-input.json", JSON.stringify({ pathInvariantMap: { "src/fix2.mjs": [] } }));
  const refused = addCriticDeltaRequest({
    root: f.root,
    inputPath: "scratch/delta-input.json",
    state: { closedFeatures: [{ id: PREDECESSOR }], activeFeature: { id: SUCCESSOR } },
  });
  assert.equal(refused.code, "FPR-DELTA-INPUT-SHAPE", JSON.stringify(refused));
  assert.match(refused.reason, /complete input example:/u);
  assert.match(refused.reason, /--write-delta-skeleton/u);
});

test("C107-W2: RE-DELTA-BINDINGS-INVALID / FPR-DELTA-INPUT-SHAPE puts Expected: (bare token IDs such as [\"AC-1\", \"R1\"]) before a bounded sample of at most 3 entries (<= 120 chars each) with (+N more)", () => {
  const f = consumedRound();
  correctedRound(f);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const changed = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE }).changedPaths;
  const longBad = `bad description ${"x".repeat(140)}`;
  const map = { ...Object.fromEntries(changed.map((path) => [path, ["inv-one"]])), "src/fix2.mjs": [longBad, "second bad", "third bad", "fourth bad", "fifth bad"] };
  put(f.root, "scratch/delta-input.json", JSON.stringify({ coordinatorImpactConfirmed: true, impactAmbiguous: false, pathInvariantMap: map }));
  const refused = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: DISCARDED_STATE });
  assert.equal(refused.code, "FPR-DELTA-INPUT-SHAPE", JSON.stringify(refused));
  assert.match(refused.reason, /RE-DELTA-BINDINGS-INVALID/u);
  assert.match(refused.reason, /Expected: [^\n]*\(bare token IDs such as \["AC-1", "R1"\]\)/u);
  assert.match(refused.reason, /\(\+2 more\)/u);
  assert.doesNotMatch(refused.reason, /fourth bad/u);
  assert.doesNotMatch(refused.reason, /fifth bad/u);
  assert.ok(refused.reason.indexOf("Expected:") < refused.reason.indexOf("Offending entries:"), refused.reason);
  const sampleSection = refused.reason.slice(refused.reason.indexOf("Offending entries:"), refused.reason.indexOf(" (+2 more)"));
  const items = sampleSection.replace("Offending entries: ", "").split("; ");
  assert.equal(items.length, 3, sampleSection);
  for (const item of items) assert.ok(item.length <= 120, `item too long (${item.length}): ${item}`);
  assert.match(refused.reason, /scratch\/delta-input\.json/u);
  assert.match(refused.reason, /register-feature-package\.mjs --root <root> --add-delta-request/u);
});

test("C110-CX109-1: addCriticDeltaRequest admits a restarted activeFeature whose id also appears in discardedFeatures (while still refusing truly discarded non-active features)", () => {
  const f = consumedRound();
  correctedRound(f);
  deltaInput(f.root, { "placeholder.mjs": ["inv-one"] });
  const restartedState = {
    activeFeature: { id: SUCCESSOR },
    closedFeatures: [{ id: PREDECESSOR, planPath: `specs/${PREDECESSOR}/prd.md` }],
    discardedFeatures: [
      { id: PREDECESSOR, discardedBy: "PO", reason: "superseded" },
      { id: SUCCESSOR, discardedBy: "PO", reason: "prepare-mini-plan rollback before retry" },
    ],
  };
  // Explicit --feature selector succeeds instead of deadlocking with FPR-DELTA-FEATURE-DISCARDED
  const withSelector = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", featureId: SUCCESSOR, state: restartedState });
  assert.notEqual(withSelector.code, "FPR-DELTA-FEATURE-DISCARDED", JSON.stringify(withSelector));
  assert.notEqual(withSelector.code, "FPR-DELTA-FEATURE", JSON.stringify(withSelector));
  assert.ok(Array.isArray(withSelector.changedPaths) && withSelector.changedPaths.length > 0, JSON.stringify(withSelector));
  // Auto-selection (no --feature) also resolves the restarted active feature cleanly
  const autoSelected = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", state: restartedState });
  assert.notEqual(autoSelected.code, "FPR-DELTA-FEATURE", JSON.stringify(autoSelected));
  assert.deepEqual(autoSelected.changedPaths, withSelector.changedPaths);
  // A truly discarded non-active feature still refuses with FPR-DELTA-FEATURE-DISCARDED
  const nonActiveDiscarded = addCriticDeltaRequest({ root: f.root, inputPath: "scratch/delta-input.json", featureId: PREDECESSOR, state: restartedState });
  assert.equal(nonActiveDiscarded.code, "FPR-DELTA-FEATURE-DISCARDED", JSON.stringify(nonActiveDiscarded));
});
