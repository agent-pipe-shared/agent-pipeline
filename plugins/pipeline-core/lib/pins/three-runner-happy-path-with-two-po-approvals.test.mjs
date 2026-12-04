#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Regression pin: pipeline.three-runner-happy-path-with-two-po-approvals
 * (AC-264; spec section 21.0 counting rule, section 21.3 R3-1 ceremony inventory).
 *
 * Deterministic ceremony-inventory test. Every PO interaction the product
 * defines is classified `per-feature` or `one-time-onboarding`; the happy path
 * (scenarios A-D of R3-1) needs exactly two per-feature decisions (plus one per
 * additional push). The lifecycle verb list is DERIVED from the real
 * `pipeline-state.mjs --help` output, so a newly added approval-bearing verb that
 * nobody classified fails here. The per-runner end-to-end proof is host evidence
 * (E) and stays a typed skip.
 *
 * The same file also carries the item's added 0.7.0 acceptance (2026-10-17 P0-1, 2026-10-20 D64), each case
 * driving the real module: the typed absent course, the German-table criterion scan, the `.test.js` check
 * admission, the plan-readiness hand-off inspection, and the onboarding answers held in one intake record
 * across a real restart. Measured on this head: 22 cases, 21 pass, 1 typed skip (the per-runner host proof
 * above, E-HOLD), 0 `todo`. The three acceptance points that were once typed `todo` cases are delivered and
 * strict: the submit-plan/present-plan call sites of the hand-off inspection (the formerly deferred D85 clause,
 * pulled into 0.7.0 by PO decision 2026-10-22), the briefing generator binding a numbered or R-n row of a German
 * two-column table (scripts/dispatch-briefing.mjs findCriterionOccurrences), and the Git author no longer asked
 * once the intake record holds it.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createHash, generateKeyPairSync } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { readState, run } from "../../scripts/pipeline-state.mjs";
import { compactSigningDisclosure, runHumanApproval, spawnOpenssl } from "../../scripts/po-human-approval.mjs";
import { initialGreenfieldAgentEntryTarget, initialGreenfieldMapTargets } from "../architecture-map-scaffold.mjs";
import { createCriticalActionApprovalRequest, criticalActionSubjectSha256 } from "../critical-action-approval-request.mjs";
import { awaitSignatureFields, commandText, poNowSentence, PROOF_WAIT_CLASS, PROOF_WAIT_GIVE_UP, PROOF_WAIT_MAX_WINDOWS, waitForSignedProof } from "../signed-proof-wait.mjs";
import { boundedCopySafeCommand } from "../copy-safe-command.mjs";
import { createDesignReviewReceipt } from "../design-review-receipt.mjs";
import { createGovernanceScopeController } from "../governance-scope.mjs";
import { applyOnboardingIntakeConsent, readOnboardingIntakeCheckpoint } from "../onboarding-continuity.mjs";
import { scanAcceptedCriterionRows } from "../critic-accepted-contract.mjs";
import { validateItemDeliveryBriefing } from "../native-goldfish-host-return.mjs";
import { resolveGovernedItemQueue } from "../native-goldfish-host-state.mjs";
import * as planHandoffModule from "../plan-handoff-readiness.mjs";
// Namespace import: a missing export fails its own case with a typed message instead of aborting the loading of this whole file.
const { inspectPlanDeliveryHandoff, PLAN_HANDOFF_CODES, planHandoffRefusal } = planHandoffModule;
import { applyProjectOnboardingV3, inspectProjectOnboardingV3, planProjectOnboardingLifecycleV4, planProjectOnboardingV3 } from "../project-onboarding-v3.mjs";
// Namespace import: a missing export fails its own case with a typed message instead of aborting the loading of this whole file.
import * as planHandoffModuleOnboarding from "../project-onboarding-v3.mjs";
import { fakeDeps as machineDeps } from "../project-onboarding-v3.test.mjs";
import { nativeContractFixtureParent } from "../test-item-approved-course-fixture.mjs";
import { NEUTRAL_MANIFEST } from "../project-authority.mjs";
import * as po from "../po-gate-authority.mjs";
import { hardenWindowsPrivateDirectory } from "../windows-private-state.mjs";
import { createWindowsOwnedAuthorityDirectory, createWindowsOwnedAuthorityExclusiveFile } from "../windows-owned-authority-backend.mjs";

const PLUGIN = fileURLToPath(new URL("../../", import.meta.url));
const SPEC = fileURLToPath(new URL("../../../../specs/sprint-alfred-epic/spec.md", import.meta.url));

const PER_FEATURE = "per-feature";
const ONE_TIME = "one-time-onboarding";
const ALLOWED_CLASSES = Object.freeze([PER_FEATURE, ONE_TIME]);

/**
 * The PO-interaction inventory. `anchor` ties each entry to product source:
 * `verb` entries must appear in the live pipeline-state command list;
 * `export`/`file` entries must resolve in the plugin.
 */
const INVENTORY = Object.freeze([
  // D215: for profile mini the bootstrap plan acknowledgement is asked early (before the bootstrap bind) but it is
  // this one plan decision, not a third approval; a separate "bootstrap-plan-acknowledgement" entry stays refused
  // (see the extra-entry case below), so the per-feature count of the happy path stays two.
  { id: "plan-approval", class: PER_FEATURE, anchor: { verb: "approve-plan" } },
  { id: "push-approval", class: PER_FEATURE, anchor: { verb: "approve-push" } },
  { id: "enrollment-consent", class: ONE_TIME,
    anchor: { export: ["lib/onboarding-continuity.mjs", "applyOnboardingIntakeConsent"], file: "scripts/onboarding-consent.mjs" } },
  { id: "key-setup-first-use-confirmation", class: ONE_TIME, anchor: { file: "scripts/signing-ceremony.mjs" } },
]);

/**
 * Approval-bearing verbs deliberately NOT on the happy path. They are recovery,
 * re-enrollment mechanics (no extra prompt, PO decision 2026-10-04 #7), deploy or
 * release-publication acts. A happy-path scenario may never contain them.
 *
 * `approve-residual-acceptance` (c3898ac93, 2026-10-29) is the PO's acceptance of the MINOR residue of a FAILED Critic
 * round (the inventory id `accept-residual-critic-findings`, docs/human-authorization-inventory.md): it exists only after a
 * Critic round has failed, so it is a recovery act off the happy path, not a third per-feature decision. The happy path
 * (Critic passes) still needs exactly the plan approval and the push approval; the third-class and extra-ceremony mirrors
 * below stay red-checked.
 *
 * `approve-critic-acknowledgement` (G20-39, PO decision 2026-11-07 "Producer + Brücke") is the PO's acknowledgement of a
 * caller-authored Critic verdict, the bridge for a runner that issues no Critic Source-return record. On Claude and Codex the
 * Critic subagent's stop issues that record, and on Antigravity (G20-41, measured M4c) the Critic child's final `send_message` to its
 * parent issues it from the PreToolUse hook, so the happy path never meets it on any of the three runners. HONEST LIMIT: it is still
 * met as a third per-feature PO interaction by a Critic round whose runner issued no record (a stop or message the hook did not
 * recognise, a Critic that returned no schema-shaped verdict, several open packets of one runner, a killed or failed child); the
 * limit is that the Antigravity route is proven by fixtures shaped like the measured payload, not by a genuine installed host run.
 */
// `approve-spec-addendum` (28e, ADR-0095) records the PO's signed approval of a Spec addendum: a design change made AFTER the
// plan approval. A feature course that keeps its approved design never meets it, so it is a design-change act off the happy
// path, not a third per-feature decision (candidate 29: 28e added the verb without classifying it here).
// `approve-gate-change-acknowledgement` (29c, ADR-0096) records the PO's acknowledgement of gate-definition changes that carry no
// other proof. A feature course that changes no gate definition, or changes one through its own route, never meets it.
// `approve-maintenance-red-check` (29c, ADR-0097) records the PO's acknowledgement that a check without a Spec criterion was red
// before the feature. A feature course whose Verify was green before it started never meets it.
// G20-42 (honest accounting, no case changed): a consumer project's release (the version tag after close and push) takes ONE PO release approval
// per RELEASE, not per feature: it is the existing `release-preflight` critical kind recorded by `release-preflight-cli.mjs` (chat run, or the PO's
// signature of the printed `authorize-critical --kind release-preflight` line). It adds no pipeline-state verb, so nothing here classifies it, and
// the per-feature count of the feature course stays two (plan approval, push approval); the release is a separate, last, per-release interaction.
const OFF_HAPPY_PATH_VERBS = Object.freeze([
  "approve-deploy", "publication-approve", "rebind-approval", "retire-enrollment", "activate-enrollment",
  "approve-residual-acceptance", "approve-critic-acknowledgement", "approve-spec-addendum", "approve-gate-change-acknowledgement", "approve-maintenance-red-check",
  "po-authority-rebind-plan", "po-authority-rebind-apply", "po-authority-acknowledge-plan",
  "po-authority-acknowledge-apply", "po-authority-decision-plan", "po-authority-decision-select",
  "po-authority-decision-apply", "seal-plan-approval", "continuity-result-rebind-plan",
  "continuity-result-rebind-apply", "publication-authorize", "feature-package-rebind-mutable",
]);

const PO_VERB_PATTERN = /(^|-)(approve|approval|acknowledge|authorize|consent|rebind)(-|$)|^po-authority-/;

/** Scenarios of R3-1. Each builds its interaction list from the inventory only. */
const SCENARIOS = Object.freeze([
  { id: "A", pushes: 1, oneTime: [], expectPerFeature: 2 },
  { id: "B", pushes: 1, oneTime: ["enrollment-consent", "key-setup-first-use-confirmation"], expectPerFeature: 2 },
  { id: "C", pushes: 2, oneTime: [], expectPerFeature: 3 },
  { id: "D", pushes: 1, oneTime: ["enrollment-consent"], expectPerFeature: 2 },
]);

function liveVerbs() {
  const out = [];
  const log = console.log;
  console.log = (...v) => out.push(v.join(" "));
  try { assert.equal(run(["--help"], {}), 0); } finally { console.log = log; }
  const m = /Commands: ([^\n]+)\./.exec(out.join("\n"));
  assert.ok(m, "pipeline-state --help must list its commands");
  return m[1].split(",").map((s) => s.trim()).filter(Boolean);
}

function interactionsFor(inventory, scenario) {
  const byId = new Map(inventory.map((e) => [e.id, e]));
  const list = [byId.get("plan-approval")];
  for (let i = 0; i < scenario.pushes; i += 1) list.push(byId.get("push-approval"));
  for (const id of scenario.oneTime) list.push(byId.get(id));
  return list;
}

/** The checker under test. Throws on any violation of the section 21.0 counting rule. */
function assertCeremonyInventory(inventory, verbs) {
  // Every entry is classified, and only into the two allowed classes.
  for (const e of inventory) {
    assert.ok(ALLOWED_CLASSES.includes(e.class), `interaction ${e.id} has disallowed class ${e.class}`);
    if (e.anchor.verb) assert.ok(verbs.includes(e.anchor.verb), `${e.id}: verb ${e.anchor.verb} is not a pipeline-state command`);
    if (e.anchor.file) assert.ok(existsSync(PLUGIN + e.anchor.file), `${e.id}: anchor file ${e.anchor.file} missing`);
  }
  // Every PO-bearing verb the product exposes is either inventoried or declared off the happy path.
  const covered = new Set([...inventory.map((e) => e.anchor.verb).filter(Boolean), ...OFF_HAPPY_PATH_VERBS]);
  const unclassified = verbs.filter((v) => PO_VERB_PATTERN.test(v) && !covered.has(v));
  assert.deepEqual(unclassified, [], `unclassified PO-interaction verbs: ${unclassified.join(", ")}`);
  // The happy-path scenarios count exactly as specified.
  for (const s of SCENARIOS) {
    const list = interactionsFor(inventory, s);
    const perFeature = list.filter((e) => e.class === PER_FEATURE).length;
    const oneTime = list.filter((e) => e.class === ONE_TIME).map((e) => e.id).sort();
    assert.equal(perFeature, s.expectPerFeature, `scenario ${s.id}: per-feature count ${perFeature}`);
    assert.deepEqual(oneTime, [...s.oneTime].sort(), `scenario ${s.id}: one-time acts`);
    for (const e of list) assert.ok(!OFF_HAPPY_PATH_VERBS.includes(e.anchor.verb), `scenario ${s.id} contains off-path ${e.id}`);
  }
  // Exactly two distinct per-feature ceremony kinds exist.
  assert.deepEqual(inventory.filter((e) => e.class === PER_FEATURE).map((e) => e.id).sort(), ["plan-approval", "push-approval"]);
}

test("AC-264: the inventory classifies every PO interaction into per-feature or one-time-onboarding and the happy path needs exactly two per-feature approvals", () => {
  assertCeremonyInventory(INVENTORY, liveVerbs());
});

test("AC-264: scenarios A-D match section 21.3 R3-1 counts (2 / 2 + two one-time / 3 / 2 + one one-time)", () => {
  const counts = SCENARIOS.map((s) => interactionsFor(INVENTORY, s).filter((e) => e.class === PER_FEATURE).length);
  assert.deepEqual(counts, [2, 2, 3, 2]);
});

test("AC-264: inventory anchors resolve in product source (verbs from live --help, consent export, plugin files)", () => {
  const verbs = liveVerbs();
  for (const v of ["approve-plan", "approve-push"]) assert.ok(verbs.includes(v), v);
  assert.equal(typeof applyOnboardingIntakeConsent, "function");
  for (const v of OFF_HAPPY_PATH_VERBS) assert.ok(verbs.includes(v), `off-path verb ${v} no longer exists; remove it from the pin`);
});

import { sourceCheckoutGate, sourceRootOf } from "./source-checkout-gate.mjs";
test("AC-264: the governing spec text still states the two-decision counting rule this pin encodes", { skip: sourceCheckoutGate(sourceRootOf(import.meta.url), ["specs/sprint-alfred-epic/spec.md"]).skip }, () => {
  const text = readFileSync(SPEC, "utf8");
  assert.match(text, /exactly two decisions:\s+the final plan approval and the approval of that push/);
  assert.match(text, /`per-feature` or `one-time-onboarding`\. Any other class fails the test/);
});

test("RED mirror: an extra per-feature ceremony makes the inventory check fail", () => {
  const extra = [...INVENTORY, { id: "bootstrap-plan-acknowledgement", class: PER_FEATURE, anchor: { verb: "approve-plan" } }];
  assert.throws(() => assertCeremonyInventory(extra, liveVerbs()), /bootstrap-plan-acknowledgement/);
});

test("RED mirror: a ceremony in any third class fails", () => {
  const third = INVENTORY.map((e) => (e.id === "key-setup-first-use-confirmation" ? { ...e, class: "residual" } : e));
  assert.throws(() => assertCeremonyInventory(third, liveVerbs()), /disallowed class residual/);
});

test("RED mirror: a new unclassified approval-bearing pipeline-state verb fails", () => {
  assert.throws(() => assertCeremonyInventory(INVENTORY, [...liveVerbs(), "approve-extra-gate"]),
    /unclassified PO-interaction verbs: approve-extra-gate/);
});

test("RED mirror: an extra per-feature ceremony inside the happy-path scenario count is detected", () => {
  const twoPush = [{ id: "A", pushes: 2, oneTime: [], expectPerFeature: 2 }];
  const list = interactionsFor(INVENTORY, twoPush[0]);
  assert.notEqual(list.filter((e) => e.class === PER_FEATURE).length, twoPush[0].expectPerFeature);
});

// ---------------------------------------------------------------------------------------------------------------------
// AC-264 design-approval PO output (ALF-B10-AC264). The item's added acceptance (2026-10-18, F-03): every rendered next
// action hands the PO the `--request` form for a design approval, never the bare `--intent-sha256` form, and the design
// approval PO output carries no guard-override warning. The `--intent-sha256` form is the one whose disclosure falls back to
// "no recorded request resolves for this digest ... guard-lift/guard-override authorization" (compactSigningDisclosure).
// The fixture reaches the real `present-plan --review-receipt` through the public step sequence in the DEFAULT approval mode
// (signature), a trimmed port of consumer-approved-plan-reaches-the-first-item-host-commit.test.mjs `buildConsumer`; the sign
// command is then driven through the real `sign-intent --request` route with an encrypted fixture key (the approach of
// scripts/design-workflow-signing-default.test.mjs). Assertions avoid the bare phrase "guard override" on the disclosure:
// the source's own purpose line states "It is not push, release, publication or a guard override" as a negation.
// ---------------------------------------------------------------------------------------------------------------------
const DESIGN_AT = "2026-10-10T10:00:00.000Z";
const DESIGN_REPO_ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
const DESIGN_PASSPHRASE = "synthetic-fixture-passphrase-not-a-secret";
const DESIGN_ARCHITECTURE = { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield", disposition: { decision: "approved-scoped", scope: ["specs/", "architecture/", "src/", "tests/"], rationale: "Synthetic scoped method fixture; no new material decision" }, modules: [{ id: "unit", responsibility: "Own synthetic unit", nonResponsibilities: ["No external authority"], ownedPaths: ["src/**", "tests/**"], publicContracts: ["src/index.mjs"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/unit.test.mjs"], adrReferences: [] }], implementationSurface: ["src/index.mjs"], fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "synthetic-unit", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { decision: "bounded" } } };
const designDigest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const designCeilingBefore = process.env.GIT_CEILING_DIRECTORIES;
let designWork = null;
let designPresentationRun = null;
after(() => {
  if (designWork === null) return;
  if (designCeilingBefore === undefined) delete process.env.GIT_CEILING_DIRECTORIES; else process.env.GIT_CEILING_DIRECTORIES = designCeilingBefore;
  rmSync(designWork, { recursive: true, force: true, maxRetries: 3 });
});

function buildDefaultModeDesignPresentation() {
  const scratch = join(DESIGN_REPO_ROOT, "scratch");
  mkdirSync(scratch, { recursive: true });
  designWork = realpathSync(mkdtempSync(join(scratch, "tri-design-approval-")));
  const root = join(designWork, "repo"), keys = join(designWork, "keys");
  mkdirSync(root); mkdirSync(keys, { mode: 0o700 });
  process.env.GIT_CEILING_DIRECTORIES = designWork;
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: designWork };
  const gitOk = (...args) => { const out = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 60000, env }); assert.equal(out.status, 0, `SETUP git ${args[0]}: ${out.stderr}`); return out.stdout.trim(); };
  const write = (path, bytes) => { const target = join(root, path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, bytes); };
  const read = (path) => readFileSync(join(root, path));
  const writeJson = (path, value) => write(path, `${JSON.stringify(value, null, 2)}\n`);
  const lifecycle = (argv) => {
    const logs = [];
    const old = { log: console.log, error: console.error, warn: console.warn };
    for (const name of Object.keys(old)) console[name] = (...args) => { logs.push(args.map(String).join(" ")); };
    let status;
    try { status = run(argv, { dir: root, now: () => DESIGN_AT }); } finally { Object.assign(console, old); }
    assert.equal(status, 0, `SETUP ${argv[0]}: ${logs.join("\n")}`);
    return logs.join("\n");
  };
  const feature = "e2e", plan = "specs/e2e/prd_e2e.md", spec = "specs/e2e/spec.md", companions = ["specs/e2e/design.md", "specs/e2e/traceability.md"];
  const reportPath = "specs/e2e/review/design-review-1.md", receiptPath = "specs/e2e/review/design-review-receipt-1.json";
  gitOk("init", "-q", "-b", "main");
  gitOk("config", "user.email", "goldfish@example.invalid");
  gitOk("config", "user.name", "Goldfish");
  gitOk("config", "core.autocrlf", "false");
  assert.equal(realpathSync(root), root);
  write("README.md", "Synthetic design-approval output fixture\n");
  write(".gitignore", "scratch/\nproject/pipeline-state.json\n.claude/pipeline-state.json\n");
  const baseline = { schema: "pipeline.project.v1", project: "design-approval-fixture", verify: "node -e \"process.exit(1)\"", autonomy: "gated", handover: "docs/state.md" };
  for (const twin of ["project/pipeline.json", ".claude/pipeline.json"]) writeJson(twin, baseline);
  gitOk("add", "--", "README.md", ".gitignore", "project/pipeline.json", ".claude/pipeline.json");
  gitOk("commit", "-q", "-m", "seed baseline verification");
  const governance = createGovernanceScopeController({ hostStateRoot: join(designWork, "host-state") });
  const enrollment = governance.planDecision({ rootDir: root, decision: "enroll", by: "design-approval-fixture" });
  assert.equal(governance.applyDecision(enrollment, { activate: true, planSha256: enrollment.planSha256 }).state, "active", "SETUP real governance decision");
  // No `gates:` block: the DEFAULT approval mode (signature) is what the PO meets on a fresh project.
  write("pipeline.user.yaml", "schema: pipeline.user.v1\nlanguage:\n  human_facing: de\n  agent_facing: en\n");
  gitOk("add", "--", "pipeline.user.yaml");
  gitOk("commit", "-q", "-m", "default approval mode");
  write(".claude/pipeline.yaml", "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: de\n");
  write(NEUTRAL_MANIFEST, read(".claude/pipeline.yaml"));
  for (const target of initialGreenfieldMapTargets("fresh")) write(target.path, target.bytes);
  const pointer = initialGreenfieldAgentEntryTarget("fresh");
  write(pointer.path, pointer.bytes);
  write("docs/adr/.gitkeep", "");
  write(spec, "# Synthetic Test Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | The package must receive a PASS verdict from an independent Critic before acceptance. | Synthetic candidate-bound review |\n");
  write(plan, `${po.PO_GATE_PRD_LANGUAGE_MARKER("de")}\n${po.PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${designDigest(read(spec))} -->\n# Synthetic Test PRD\nImplementation surface: \`src/index.mjs\`.\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(DESIGN_ARCHITECTURE)}\n\`\`\`\n`);
  write(companions[0], "# Synthetic Design\n");
  write(companions[1], "| ID | Evidence |\n| --- | --- |\n");
  write(reportPath, "# Synthetic method review\nVerdict: pass.\n");
  const common = join(root, ".git");
  const profile = po.createPoGateProfileReceipt({ repositoryFingerprint: po.derivePoGateRepositoryFingerprint({ gitCommonDir: common, primaryRoot: root }), primaryRoot: root, sourceBytes: read("pipeline.user.yaml"), runtimeBytes: read(".claude/pipeline.yaml"), updatedAt: DESIGN_AT });
  const profilePath = resolve(po.poGateProfileReceiptPath(common));
  if (process.platform === "win32") {
    createWindowsOwnedAuthorityDirectory({ path: join(common, "agent-pipeline") });
    createWindowsOwnedAuthorityDirectory({ path: dirname(profilePath) });
    createWindowsOwnedAuthorityExclusiveFile({ path: profilePath, bytes: Buffer.from(po.serializePoGateProfileReceipt(profile)) });
  } else {
    mkdirSync(dirname(profilePath), { recursive: true, mode: 0o700 });
    writeFileSync(profilePath, po.serializePoGateProfileReceipt(profile), { mode: 0o600 });
  }
  const source = (path) => ({ path, sha256: designDigest(read(path)) });
  const review = createDesignReviewReceipt({ featureId: feature, previous: null, sources: { prd: source(plan), spec: source(spec), companions: companions.map(source) }, reviewer: { runner: "claude", model: "claude-opus-4" }, reviewerObservation: { assurance: "host-observed-child-transcript", modelsUsed: ["claude-opus-4"], resultSha256: source(reportPath).sha256 }, report: source(reportPath), openFindingIds: [], reviewedAt: DESIGN_AT });
  assert.ok(review.ok, `SETUP actual review producer: ${review.code}`);
  write(receiptPath, Buffer.from(review.bytes));
  // The PO key: encrypted, so production prints the disclosure and asks for no typed confirmation (the passphrase seam answers OpenSSL).
  const pair = generateKeyPairSync("ed25519");
  const publicKey = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  const trustPolicy = { keyReference: "synthetic-design-approval-key", publicKeySha256: designDigest(publicKey) };
  writeFileSync(join(keys, "po-private.pem"), pair.privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: DESIGN_PASSPHRASE }), { mode: 0o600 });
  writeFileSync(join(keys, "po-public.pem"), publicKey);
  writeFileSync(join(keys, "trust-policy.json"), JSON.stringify({ ...trustPolicy, humanName: "Synthetic Test Operator" }));
  writeJson("project/critical-human-proof.json", { schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [{ keyReference: trustPolicy.keyReference, publicKeySha256: trustPolicy.publicKeySha256 }] });
  gitOk("add", "--", plan, spec, ...companions, reportPath, receiptPath, "project/critical-human-proof.json", "architecture/map/index.md", "architecture/map/inventory.json", "AGENTS.md", "docs/adr/.gitkeep", NEUTRAL_MANIFEST);
  gitOk("commit", "-q", "-m", "finished design");
  if (process.platform === "win32") {
    const hardened = hardenWindowsPrivateDirectory(join(root, "project"));
    assert.equal(hardened.status, "secure", `SETUP harden the State parent: ${JSON.stringify(hardened)}`);
  }
  lifecycle(["set-feature", "--id", feature, "--plan-path", plan]);
  const continuity = { schema: "pipeline.continuity.v0", featureId: feature, revision: 0, runtime: { humanFacingLanguage: "de", activeDuty: "Coordinator", sessionCleanup: null }, authority: { prd: source(plan), spec: source(spec), result: null }, queueHead: { packageId: "initial-planning", actionId: "review-plan", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null }, blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null, capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" } };
  writeJson("continuity-init-request.json", continuity);
  lifecycle(["continuity-init", "--expected-revision", "absent", "--request-file", "continuity-init-request.json", "--lock-token", "design-approval-fixture-token"]);
  lifecycle(["submit-plan", "--by", "synthetic-author", "--profile", "feature"]);
  const presentOut = lifecycle(["present-plan", "--by", "synthetic-presenter", "--review-receipt", receiptPath]);
  const observed = readState(root);
  assert.equal(observed.status, "ok");
  const requestRel = observed.state.planPresentation.designApprovalRequestPath;
  assert.equal(typeof requestRel, "string", "present-plan records the design approval request path");
  return { root, keys, presentOut, requestRel, request: JSON.parse(read(requestRel).toString("utf8")), candidate: gitOk("rev-parse", "HEAD") };
}
const designPresentation = () => (designPresentationRun ??= buildDefaultModeDesignPresentation());

test("AC-264: the default-mode present-plan hands the PO exactly one sign-intent command, in the absolute --request form, with no guard-override wording", () => {
  const f = designPresentation();
  // QG-04 restatement (C20, G20-16 renderPoTerminalCommand): the step is no longer one raw line. It is a bounded copy block
  // (POSIX `CMD='...'` / `CMD=${CMD}'...'` fragments, or PowerShell `$CMD = '...'` / `$CMD += '...'` fragments), and inside WSL it is
  // rendered once per terminal the PO may use (option A: WSL terminal, option B: Windows PowerShell through wsl.exe, the SAME argv)
  // under a "copy exactly ONE" line; on every other host it is one block. Each block is reassembled to its full command and the
  // original duties are asserted on every one: one sign-intent command per terminal block, absolute --request naming the recorded
  // request, absolute --repo-root.
  const blocks = [];
  let current = null;
  for (const line of f.presentOut.split(/\r?\n/u)) {
    const start = /^CMD='(.*)'$/u.exec(line) ?? /^\$CMD = '(.*)'$/u.exec(line);
    if (start) { current = { powershell: line.startsWith("$"), parts: [start[1]] }; blocks.push(current); continue; }
    const more = current && (/^CMD=\$\{CMD\}'(.*)'$/u.exec(line) ?? /^\$CMD \+= '(.*)'$/u.exec(line));
    if (more) { current.parts.push(more[1]); continue; }
    current = null;
  }
  const assembled = blocks.map((block) => (block.powershell ? block.parts.join("").replace(/''/gu, "'") : block.parts.join("")));
  const rawLines = f.presentOut.split(/\r?\n/u).filter((line) => /sign-intent/u.test(line) && !/^(?:CMD=|\$CMD )/u.test(line));
  const commands = [...assembled.filter((command) => /sign-intent/u.test(command)), ...rawLines];
  const wslDistro = typeof process.env.WSL_DISTRO_NAME === "string" && /^[A-Za-z0-9._-]{1,64}$/u.test(process.env.WSL_DISTRO_NAME);
  const expectedBlocks = wslDistro ? 2 : 1;
  assert.equal(commands.length, expectedBlocks, `exactly one sign-intent command per terminal block (${expectedBlocks}); output: ${f.presentOut}`);
  if (wslDistro) assert.match(f.presentOut, /Copy exactly ONE of the two blocks/u, "the two terminal blocks are introduced as alternatives");
  for (const command of commands) {
    const requestFlag = /--request'?\s+['"]?([^'"\s]+)/u.exec(command);
    assert.ok(requestFlag, `the sign command carries --request <path>: ${command}`);
    assert.ok(isAbsolute(requestFlag[1]), "the --request path is absolute");
    assert.equal(requestFlag[1], resolve(f.root, f.requestRel), "it names the request file present-plan recorded");
    assert.ok(existsSync(requestFlag[1]), "the named request file exists");
    const repoFlag = /--repo-root'?\s+['"]?([^'"\s]+)/u.exec(command);
    assert.ok(repoFlag && isAbsolute(repoFlag[1]), `the repository is named absolutely too, so a paste works from any directory: ${command}`);
  }
  assert.equal(f.request.schema, "pipeline.design-approval-request.v1");
  assert.doesNotMatch(f.presentOut, /--intent-sha256/u, "the bare digest form is never handed to the PO for a design approval");
  assert.doesNotMatch(f.presentOut, /HGO-|no recorded request resolves|guard[- ]override/iu, "the present-plan output carries no guard-override code or warning");
});

// ---------------------------------------------------------------------------------------------------------------------
// C20 G20-30 (Codex greenfield P2, AC-108): the signing step names the exact proof path and a bounded, sanctioned wait, so
// the agent imports the PO's signature itself instead of asking the PO to report back; a missing proof after the bound gives
// one clear recovery. These cases are appended to this registered pin (they reuse its signed design-approval fixture).
// ---------------------------------------------------------------------------------------------------------------------
const PROOF_WAIT_SCRIPT = join(PLUGIN, "scripts", "proof-wait.mjs");
function inspectNextAction(root) {
  const lines = [], realLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(" ")); };
  try { assert.equal(run(["inspect"], { dir: root, now: () => DESIGN_AT }), 0); } finally { console.log = realLog; }
  return JSON.parse(lines.join("\n")).nextAction;
}
function waitForProofCli(root, proofRel, seconds = 1) {
  const child = spawnSync(process.execPath, [PROOF_WAIT_SCRIPT, "--root", root, "--proof", proofRel, "--timeout", String(seconds)], { encoding: "utf8", timeout: 60000 });
  return { status: child.status, out: child.stdout.trim() === "" ? null : JSON.parse(child.stdout), stderr: child.stderr };
}

test("G20-30: the design approval's signing step names the exact proof path and a bounded wait; a missing proof after the bound gives one recovery", () => {
  const f = designPresentation();
  const proofRel = f.requestRel.replace("request-", "proof-");
  const action = inspectNextAction(f.root);
  assert.ok(action.argv.includes("sign-intent"), "the pending step is the PO's one signing command");
  assert.equal(action.proofPath, proofRel, "the signing step names the exact proof file the signature will land in");
  assert.equal(action.reportBackRequired, false, "the PO is never asked to report back after signing");
  assert.equal(action.waitAction.argv[0], PROOF_WAIT_SCRIPT);
  assert.deepEqual(action.waitAction.argv.slice(1, 5), ["--root", f.root, "--proof", proofRel]);
  assert.equal(action.waitAction.mutation, false);
  assert.match(f.presentOut, /proof-wait\.mjs/u, "present-plan names the wait beside the one sign command");
  // One readback: present-plan and inspect show the same single wait command, never two spellings of the next step.
  const waitLines = f.presentOut.split(/\r?\n/u).filter((line) => /proof-wait\.mjs/u.test(line));
  assert.equal(waitLines.length, 1);
  // C73 S8 (E4): the printed wait line names plain `node`, never a machine-specific interpreter path; the structured waitAction keeps its executable.
  assert.ok(waitLines[0].endsWith(["node", ...action.waitAction.argv].join(" ")), "present-plan prints exactly inspect's waitAction argv after plain node");
  assert.doesNotMatch(f.presentOut, /tell me|let me know|report back|reply when/iu);
  const waited = waitForProofCli(f.root, proofRel, 1);
  // C72 W4-G3 (restated, reason: C72 W3-E2 / PO tile B10): a timed-out wait is the expected state of a human step, so the CLI exits 0 with status awaiting-signature; it used to exit 2 as a refusal. The typed code stays.
  assert.equal(waited.status, 0, waited.stderr);
  assert.equal(waited.out.status, "awaiting-signature");
  assert.equal(waited.out.code, "PROOF-WAIT-TIMEOUT");
  assert.equal(waited.out.waitClass, "po-wait", "C29-C9: the CLI result agents and timelines read carries the PO-wait label"); assert.ok(Number.isSafeInteger(waited.out.waitedSeconds) && waited.out.waitedSeconds >= 0);
  // C75 R-4 restated in place (PO tile 2026-12-02): the recovery names the signing command the PO already has and ends the polling; no second wait.
  assert.match(waited.out.repair, /sign-intent/u, "the one recovery names the signing command the PO already has");
  assert.match(waited.out.repair, /Polling ends after this one timeout/u);
  const refusedPath = waitForProofCli(f.root, "../outside.json", 1);
  assert.equal(refusedPath.status, 2);
  assert.equal(refusedPath.out.code, "PROOF-WAIT-ARGS", "a proof reference outside scratch/ is refused by type");
});

test("AC-264: signing through that command discloses the design purpose: no HGO- code, no unresolved-request fallback, no typed confirmation", () => {
  const f = designPresentation();
  const withPassphrase = (args) => (args[0] === "pkeyutl" && args.includes("-sign") ? [...args, "-passin", "env:PIPELINE_SYNTHETIC_FIXTURE_PASSPHRASE"] : args);
  const prompts = [], written = [], realWrite = process.stdout.write;
  process.env.PIPELINE_SYNTHETIC_FIXTURE_PASSPHRASE = DESIGN_PASSPHRASE;
  process.stdout.write = (chunk) => { written.push(String(chunk)); return true; };
  let result;
  try {
    result = runHumanApproval(["sign-intent", "--repo-root", f.root, "--directory", f.keys, "--request", resolve(f.root, f.requestRel)],
      { isTTY: true, readConfirmation: (prompt) => { prompts.push(prompt); return "approve"; }, spawn: (_name, args, options) => spawnOpenssl(withPassphrase(args), options, {}) });
  } finally { process.stdout.write = realWrite; delete process.env.PIPELINE_SYNTHETIC_FIXTURE_PASSPHRASE; }
  assert.equal(result.ok, true, JSON.stringify(result));
  const disclosure = written.join("");
  assert.equal(prompts.length, 0, "an encrypted key asks the PO for no typed confirmation: the one command is the whole ceremony");
  assert.match(disclosure, /action: approve the exact reviewed design-to-implementation plan decision/u);
  assert.ok(disclosure.includes(f.request.bindingSha256), "the disclosure names the design binding digest");
  assert.ok(disclosure.includes(f.candidate), "the disclosure names the candidate commit");
  assert.doesNotMatch(disclosure, /HGO-/u, "no guard-override (HGO-) code reaches the PO");
  assert.doesNotMatch(disclosure, /no recorded request resolves|purpose unavailable/u, "the unresolved-request fallback is never shown for a design approval");
  // C30J-J12 (AC-112 closest accepted criterion, queue C30-20): the fixture's configured human-facing language is German, so the one
  // signing command opens with the six-part plain-language card in German, built from the request's own binding, and every evidence
  // line the PO saw before is still there after the card's end line, in the same order (QG-04: an added assertion, none weakened).
  const cardEnd = disclosure.indexOf("\n  -----\n");
  assert.ok(cardEnd > 0, "the card ends in its fixed delimiter line before the evidence lines");
  const cardText = disclosure.slice(0, cardEnd);
  for (const label of ["WAS SIE UNTERSCHREIBEN:", "WARUM JETZT GEFRAGT WIRD:", "WAS DAS ERLAUBT, UND BIS WANN:", "WAS DAS NICHT ERLAUBT:", "WENN SIE ABLEHNEN:", "SO LESEN SIE DIE ZEILEN DARUNTER:"]) assert.ok(cardText.includes(label), `card part ${label}`);
  assert.ok(cardText.includes(f.request.binding.featureId) && cardText.includes(f.request.binding.sources.prd.path) && cardText.includes(f.request.binding.sources.spec.path), "the card names the feature, the PRD and the Spec the request binds");
  assert.ok(cardText.includes(f.candidate.slice(0, 12)), "the card names the candidate commit");
  const evidence = disclosure.slice(cardEnd + "\n  -----\n".length);
  assert.ok(evidence.startsWith(`  intent sha256: ${f.request.approvalIntent.sha256}\n  action: approve the exact reviewed design-to-implementation plan decision\n`), "the evidence lines follow the card unchanged, digest first");
  assert.ok(disclosure.indexOf("PO-FREIGABE BESTÄTIGEN") < disclosure.indexOf("WAS SIE UNTERSCHREIBEN:"), "the card sits inside the confirmation frame, under its header");
});

test("G20-30: the proof is awaited and imported by the agent after the PO signs, with no reply from the PO", () => {
  const f = designPresentation();
  const proofRel = f.requestRel.replace("request-", "proof-");
  assert.ok(existsSync(join(f.root, proofRel)), "the signature landed in the named proof file");
  const waited = waitForProofCli(f.root, proofRel, 5);
  assert.equal(waited.status, 0, waited.stderr);
  assert.equal(waited.out.status, "proof-present");
  assert.equal(waited.out.proofPath, proofRel);
  const action = inspectNextAction(f.root);
  assert.equal(action.kind, "command");
  assert.deepEqual(action.argv.slice(1), ["approve-plan", "--design-approval-request", f.requestRel]);
  assert.equal(action.requiresConfirmation, false, "the import is the agent's own step, not a PO question");
  assert.equal(action.input, undefined);
  const imported = run(["approve-plan", "--design-approval-request", f.requestRel], { dir: f.root, now: () => DESIGN_AT });
  assert.equal(imported, 0, "the signed proof is imported by the agent's own command");
  assert.equal(readState(f.root).state.planApproved, true);
});

test("RED mirror: the bare --intent-sha256 form (no resolvable request) discloses the guard-override fallback this pin forbids", () => {
  const fallback = compactSigningDisclosure({ intentSha256: "a".repeat(64), record: null }).join("\n");
  assert.match(fallback, /no recorded request resolves for this digest/u);
  assert.match(fallback, /guard-lift\/guard-override authorization/u);
});

// ---------------------------------------------------------------------------------------------------------------------
// Added 0.7.0 acceptance of the item (observed 2026-10-17 P0-1 and 2026-10-20 D64): a typed absent-course result with a
// repair, a course writer that binds a German-table Spec and `.test.js` checks without reformatting the signed bytes,
// the delivery hand-off proven at plan readiness, and onboarding answers that survive the restart. Each case drives the
// real module on a disposable root under scratch/. A case whose acceptance is not met on this head is a `todo` that names
// the missing piece and flips to a normal passing case once it is delivered; nothing here is a silent skip.
// ---------------------------------------------------------------------------------------------------------------------
const GERMAN_TABLE = [
  "| Nr. | Kriterium |", "| --- | --- |",
  "| 1 | Das System speichert jede Bestellung mit Zeitstempel. |",
  "| R-2 | Das System zeigt den Warenkorb mit allen gewählten Produkten an. |",
];
const germanSpec = (...extra) => ["# Spezifikation Bestell-App", "", "## Abnahmekriterien", "", ...GERMAN_TABLE, "", ...extra, ""].join("\n");
const hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
const acceptanceRoots = [];
after(() => { for (const path of acceptanceRoots) rmSync(path, { recursive: true, force: true, maxRetries: 3 }); });

/** A disposable Git root under the repository's fixture parent (the authority walk refuses a group-writable ancestor such as /tmp). */
function gitRoot(label) {
  const root = mkdtempSync(join(nativeContractFixtureParent(), `tri-${label}-`));
  acceptanceRoots.push(root);
  const config = ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", `core.hooksPath=${devNull}`, "-c", "commit.gpgsign=false"];
  for (const args of [["init", "-q", root], ["-C", root, ...config, "commit", "--allow-empty", "-q", "-m", "fixture"]]) {
    const out = spawnSync("git", args, { encoding: "utf8" });
    assert.equal(out.status, 0, `SETUP git ${args[0]}: ${out.stderr}`);
  }
  return root;
}
function enroll(root) {
  const controller = createGovernanceScopeController({ hostStateRoot: join(root, "fixture-host") });
  const decision = controller.planDecision({ rootDir: root, decision: "enroll", by: "tri-acceptance-fixture" });
  assert.equal(controller.applyDecision(decision, { activate: true, planSha256: decision.planSha256 }).state, "active", "SETUP governance enrollment");
}
function writeIn(root, path, text) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }

test("AC-264 added (P0-1): an approved feature without a delivery course reports a typed absent course with a repair, and an unsafe course file still fails closed", () => {
  const root = gitRoot("absent");
  enroll(root);
  writeIn(root, ".claude/pipeline.yaml", "schema: pipeline.manifest.v0\n");
  writeIn(root, ".claude/pipeline-state.json", JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "unit", planPath: "specs/unit/plan.md", phase: "implementation" }, planApproved: true }));
  mkdirSync(join(root, "specs/unit"), { recursive: true });
  const absent = resolveGovernedItemQueue({ root });
  assert.equal(absent.status, "refused");
  assert.equal(absent.code, "SQ-DELIVERY-COURSE-ABSENT");
  assert.notEqual(absent.code, "SQ-DELIVERY-STATE-UNAVAILABLE", "the absent course is not reported as the generic unavailable state");
  assert.match(absent.repair, /slice-queue\.json/u);
  // G20-62 (QG-04, restated in place): the repair named the internal writer prepareGovernedItemQueue and a Codex session
  // called it from a scratch script (refused SDC-AUTHORITY-UNAVAILABLE). It now names the executable route instead.
  assert.match(absent.repair, /dispatch-briefing\.mjs build/u, "the repair names the briefing builder of the first item");
  // G20-63 (measured 2026-11-08, Codex 0.167.0): Codex runs no PreToolUse hook for spawn_agent, so no admission writes the
  // course there on its own. The 20c wording said the course could not be written on Codex and told it to stop and report; G20-63
  // (candidate 20d) restates it in place: the repair names the agent-run prepare command, then spawn_agent (same assertion count).
  assert.match(absent.repair, /Claude Agent; Antigravity prepare then invoke_subagent; Codex prepare then spawn_agent/u, "the repair names the native dispatch routes that admit, Codex included");
  assert.match(absent.repair, /On Codex no hook admits spawn_agent[^.]*, so the admission is run by hand before it/u, "the repair names the Codex gap and its remedy honestly");
  assert.match(absent.repair, /codex-native-dispatch-prepare\.mjs prepare --root <repository-root> --briefing scratch\/<briefing>\.md[^.]*then spawn_agent with exactly the arguments it prints/u);
  assert.doesNotMatch(absent.repair, /cannot be written there yet|stop and report this refusal to the PO/u, "the 20c wording that Codex cannot write the course is gone");
  assert.doesNotMatch(absent.repair, /prepareGovernedItemQueue/u, "the repair never names the internal writer");
  symlinkSync(join(root, "nowhere.json"), join(root, "specs/unit/slice-queue.json"));
  assert.equal(resolveGovernedItemQueue({ root }).code, "SQ-DELIVERY-STATE-UNAVAILABLE", "only a missing file is an absent course");
});

test("AC-264 added (P0-1): the criterion scan binds numbered and R-n rows of a German table under a non-English heading and leaves the Spec bytes alone", () => {
  const text = germanSpec();
  const bytes = Buffer.from(text);
  const rows = scanAcceptedCriterionRows(text);
  assert.deepEqual(rows.map((row) => [row.id, row.normative]), [["AC-1", true], ["AC-2", true]]);
  assert.match(bytes.subarray(rows[0].startByte, rows[0].endByte).toString("utf8"), /Das System speichert jede Bestellung mit Zeitstempel\./u);
  assert.match(bytes.subarray(rows[1].startByte, rows[1].endByte).toString("utf8"), /Warenkorb/u);
  assert.equal(Buffer.from(text).equals(bytes), true, "the scan reads the bytes; it never rewrites them");
  assert.deepEqual(scanAcceptedCriterionRows(text.replace("## Abnahmekriterien", "## Beispiele")).filter((row) => row.normative === true), [],
    "RED mirror: the same table under a non-acceptance heading binds nothing");
});

test("AC-264 added (P0-1): the item delivery briefing admits the project's own .test.js check files and refuses other suffixes and shapes", () => {
  const text = germanSpec();
  const bytes = Buffer.from(text);
  const [row] = scanAcceptedCriterionRows(text);
  const locator = { schema: "pipeline.critic-criterion-locator.v1", sourcePath: "specs/orders/spec.md", sourceSha256: hex(bytes), criterionId: row.id,
    startByte: row.startByte, endByte: row.endByte, excerptSha256: hex(bytes.subarray(row.startByte, row.endByte)) };
  const briefing = (path) => ({ schema: "pipeline.item-delivery-briefing.v1", sliceId: "slice-1", itemId: "item-1", criterionLocator: locator,
    checks: [{ id: "check-1", path, dependencies: [path] }] });
  for (const path of ["tests/orders.test.js", "tests/orders.test.mjs", "tests/orders.test.cjs"]) assert.equal(validateItemDeliveryBriefing(briefing(path)).ok, true, path);
  for (const path of ["tests/orders.spec.js", "tests/orders.test.ts", "../orders.test.js", "/abs/orders.test.js"]) assert.equal(validateItemDeliveryBriefing(briefing(path)).ok, false, path);
});

test("AC-264 added (P0-1): plan readiness proves the delivery hand-off from the Spec bytes: a German table with .test.js checks is ready, a Spec without a criterion row is refused before approval", () => {
  const root = gitRoot("handoff");
  enroll(root);
  writeIn(root, "specs/orders/spec.md", germanSpec("## Prüfungen", "", "- tests/orders.test.js (vorhanden)", "- tests/neu.test.js (noch nicht vorhanden)"));
  writeIn(root, "tests/orders.test.js", "// present\n");
  const ready = inspectPlanDeliveryHandoff({ rootDir: root, specPath: "specs/orders/spec.md", expectedSpecSha256: hex(readFileSync(join(root, "specs/orders/spec.md"))) });
  assert.equal(ready.ok, true, JSON.stringify(ready));
  assert.equal(ready.code, "PLR-HANDOFF-READY");
  assert.deepEqual(ready.admittedCriteria, ["AC-1", "AC-2"]);
  assert.deepEqual(ready.checks, [{ path: "tests/neu.test.js", state: "absent" }, { path: "tests/orders.test.js", state: "present" }]);
  writeIn(root, "specs/empty/spec.md", "# Spezifikation\n\nKeine Kriterien hier.\n");
  const refused = inspectPlanDeliveryHandoff({ rootDir: root, specPath: "specs/empty/spec.md", expectedSpecSha256: hex(readFileSync(join(root, "specs/empty/spec.md"))) });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "PLR-HANDOFF-NO-CRITERION");
});

// The shipped briefing generator is the route a delivery dispatch takes from a signed Spec to the course writer's input
// (`prepareGovernedItemQueue` re-runs `parseAcceptedCriticCriterion` on the locator it is handed). Driven through the real
// `runDispatchBriefing` with injected host facts only (no git, no preflight): the behaviour under test is the generator's own.
const BRIEFING_SPEC = "specs/orders/spec.md";
function briefingFor(specText, criterion, check) {
  const root = mkdtempSync(join(tmpdir(), "tri-briefing-"));
  const agentsDir = mkdtempSync(join(tmpdir(), "tri-briefing-agents-"));
  acceptanceRoots.push(root, agentsDir);
  writeIn(root, BRIEFING_SPEC, specText);
  writeFileSync(join(agentsDir, "goldfish-implementor.md"), "---\nname: goldfish-implementor\nmodel: sonnet\neffort: medium\nmaxTurns: 50\n---\nFixture agent body.\n");
  const deps = {
    agentsDir,
    observePreflight: () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "available", algorithm: "content-sha256", value: "ab".repeat(32) }, installedIdentity: { status: "unavailable" } } }),
    git: (_root, args) => (args[0] === "status" ? "" : args[1] === "HEAD^{tree}" ? "2".repeat(40) : "1".repeat(40)),
    resolveBaseline: () => ({ status: "ready", entries: [] }),
    defaultSpecPath: () => null,
  };
  const argv = ["binding", "--root", root, "--dispatch-id", "ORD-1", "--item", "store-order", "--agent-type", "goldfish-implementor", "--model-id", "claude-sonnet-5-5",
    "--check", check, "--path", "src/orders.js", "--spec", BRIEFING_SPEC, ...(criterion === null ? [] : ["--criterion", criterion])];
  return import("../../scripts/dispatch-briefing.mjs").then(({ runDispatchBriefing }) => ({ result: runDispatchBriefing(argv, deps), bytes: Buffer.from(specText) }));
}
const GERMAN_AC_SPEC = ["# Spezifikation Bestell-App", "", "## Abnahmekriterien", "", "| # | Criterion | Evidence |", "| --- | --- | --- |",
  "| AC-1 | WENN ein Besucher das Bestellformular absendet, SPEICHERT das System die Bestellung mit Zeitstempel | Bestelltests |", ""].join("\n");

test("AC-264 added (P0-1): the briefing generator binds a German-text criterion to a .test.js check, and refuses a missing criterion row early with the supported shapes as its repair", async () => {
  const bound = await briefingFor(GERMAN_AC_SPEC, "AC-1", "tests/orders.test.js");
  assert.equal(bound.result.ok, true, JSON.stringify(bound.result));
  const { itemDelivery } = bound.result.binding;
  assert.equal(validateItemDeliveryBriefing(itemDelivery).ok, true);
  assert.deepEqual(itemDelivery.checks[0].dependencies.includes("tests/orders.test.js"), true, "the project's own .test.js convention is admitted");
  assert.match(bound.bytes.subarray(itemDelivery.criterionLocator.startByte, itemDelivery.criterionLocator.endByte).toString("utf8"), /Bestellformular/u);
  const wrongSuffix = (await briefingFor(GERMAN_AC_SPEC, "AC-1", "tests/orders.spec.js")).result;
  assert.equal(wrongSuffix.code, "DBG-CHECK-NOT-TEST", "RED mirror: a non-test suffix is still refused");
  const none = "# Spezifikation\n\nKeine Kriterien hier.\n";
  const missing = (await briefingFor(none, "AC-1", "tests/orders.test.js")).result;
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "DBG-CRITERION-MISSING");
  assert.ok(missing.message.includes("AC-1") && missing.message.includes(BRIEFING_SPEC) && missing.message.includes("first cell"), "the refusal names the criterion, the Spec and the supported shapes");
  assert.equal(missing.skeleton, undefined, "no briefing skeleton is handed out after a refusal");
  assert.equal((await briefingFor(none, null, "tests/orders.test.js")).result.code, "DBG-AC-ROW-MISSING", "without --criterion the Alfred row is required and its absence is typed");
});

// Was a typed todo (the generator's table branch matched only a first cell equal to the AC id although the host parser maps `n` / `R-n` to AC-n);
// delivered by the findCriterionOccurrences two-column row mapping in scripts/dispatch-briefing.mjs, so the case is strict.
test("AC-264 added (P0-1): the briefing generator binds a numbered or R-n row of a two-column German table, so the signed bytes need no reformatting", async () => {
  for (const id of ["AC-1", "AC-2"]) {
    const { result, bytes } = await briefingFor(germanSpec(), id, "tests/orders.test.js");
    assert.equal(result.ok, true, `${id}: ${result.code}`);
    assert.match(bytes.subarray(result.binding.itemDelivery.criterionLocator.startByte, result.binding.itemDelivery.criterionLocator.endByte).toString("utf8"), id === "AC-1" ? /Zeitstempel/u : /Warenkorb/u);
  }
});

/** The body of one `case "<verb>": { ... }` handler of the lifecycle CLI, up to the next top-level case label. */
function lifecycleHandler(source, verb) {
  const start = source.indexOf(`    case "${verb}": {`);
  if (start < 0) return "";
  const next = source.indexOf('\n    case "', start + 10);
  const slice = source.slice(start, next < 0 ? source.length : next);
  const delegated = /return\s+(handleStateVerb_\d+)\(sCtx\)/u.exec(slice);
  if (!delegated) return slice;
  const fnRe = new RegExp(`(?:export )?function ${delegated[1]}\\(sCtx\\) \\{`, "u");
  const mFn = fnRe.exec(source);
  if (!mFn) return slice;
  const fnEnd = source.indexOf("\n}\n", mFn.index);
  return source.slice(mFn.index, fnEnd < 0 ? source.length : fnEnd + 3);
}
const pipelineStateSource = readdirSync(join(PLUGIN, "scripts")).filter((n) => /^pipeline-state(?:-c34-\d+)?\.mjs$/u.test(n)).sort().map((n) => readFileSync(join(join(PLUGIN, "scripts"), n), "utf8")).join("\n");
// Strict since PO decision 2026-10-22 pulled the formerly deferred D85 clause into 0.7.0 (it was a typed todo before).
test("AC-264 added (P0-1): submit-plan and present-plan call the plan-readiness hand-off inspection, so the failure cannot first appear after approval", () => {
  for (const verb of ["submit-plan", "present-plan"]) {
    const handler = lifecycleHandler(pipelineStateSource, verb);
    assert.ok(handler.includes("inspectPlanDeliveryHandoff"), `${verb} must call inspectPlanDeliveryHandoff before the PO is asked to sign`);
    assert.ok(handler.includes("planHandoffRefusal"), `${verb} must refuse through the typed, self-describing refusal text`);
  }
  assert.equal(lifecycleHandler(pipelineStateSource, "approve-plan").includes("inspectPlanDeliveryHandoff"), false, "never at approval: a refusal there would burn the signature");
  const submit = lifecycleHandler(pipelineStateSource, "submit-plan");
  assert.ok(submit.indexOf("inspectPlanDeliveryHandoff") < submit.indexOf("writeState("), "submit-plan inspects BEFORE any state write, so a refusal leaves no state");
  const present = lifecycleHandler(pipelineStateSource, "present-plan");
  assert.ok(present.indexOf("inspectPlanDeliveryHandoff") < present.indexOf("writeDesignWorkflowApprovalRequest("), "present-plan inspects BEFORE the approval request file is written");
});

test("AC-264 added (P0-1): the hand-off refusal text names the cause and one runnable repair per typed code, and a ready or skipped verdict is silent", () => {
  assert.equal(typeof planHandoffRefusal, "function", "lib/plan-handoff-readiness.mjs must export planHandoffRefusal");
  assert.equal(planHandoffRefusal("submit-plan", { ok: true, skipped: true, code: "PLR-NO-GOVERNANCE" }), null, "an ungoverned project is never refused");
  assert.equal(planHandoffRefusal("present-plan", { ok: true, code: "PLR-HANDOFF-READY", admittedCriteria: ["AC-1"], checks: [] }), null);
  for (const code of PLAN_HANDOFF_CODES.filter((entry) => !["PLR-NO-GOVERNANCE", "PLR-HANDOFF-READY"].includes(entry))) {
    for (const verb of ["submit-plan", "present-plan"]) {
      const text = planHandoffRefusal(verb, { ok: false, code, message: "cause text", path: "tests/x.test.js" });
      assert.match(text, new RegExp(`^Error: ${verb} refused \\(${code}\\); cause text`, "u"), `${code}: names verb, code and cause`);
      assert.match(text, /Repair: /u, `${code}: carries a repair`);
      assert.match(text, /submit-plan/u);
    }
  }
  assert.match(planHandoffRefusal("present-plan", { ok: false, code: "PLR-HANDOFF-NO-CRITERION", message: "m" }), /cancel-submitted-plan/u, "after submission the repair includes withdrawing the bound submission");
  assert.equal(/cancel-submitted-plan/u.test(planHandoffRefusal("submit-plan", { ok: false, code: "PLR-HANDOFF-NO-CRITERION", message: "m" })), false, "before submission there is nothing to withdraw");
  assert.match(planHandoffRefusal("submit-plan", { ok: false, code: "PLR-HANDOFF-UNKNOWN-CODE", message: "m" }), /Repair: /u, "an unknown code still gets a repair (fail closed)");
});

/** A fresh Codex onboarding root through the real portable apply (the shared fakeDeps answers only the machine facts). */
function codexOnboardedRoot() {
  const scratch = join(DESIGN_REPO_ROOT, "scratch");
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, "tri-intake-"));
  acceptanceRoots.push(root);
  const portable = planProjectOnboardingV3({ rootDir: root, deps: machineDeps, runner: "codex" });
  assert.equal(portable.status, "ready", JSON.stringify(portable.diagnostics));
  assert.equal(applyProjectOnboardingV3(portable, { rootDir: root, activate: true, deps: machineDeps }).status, "applied");
  return root;
}
const intakeAnswers = { gitAuthor: { name: "Test Owner", email: "owner@example.invalid" }, language: "de", profile: "feature" };

test("AC-264 added (D64): the answers live in one typed intake record, the first Codex restart is not offered before it is complete, and a fresh process reads the same record", () => {
  const root = codexOnboardedRoot();
  const runtimePlan = () => planProjectOnboardingLifecycleV4({ rootDir: root, deps: machineDeps, operation: "runtime", runner: "codex" });
  assert.equal(runtimePlan().status, "intake-required", "no restart plan is offered while the intake record is missing");
  const applied = applyOnboardingIntakeConsent({ rootDir: root, granted: true, ...intakeAnswers, text: "Build a local keyboard game.\n", activate: true });
  assert.equal(applied.status, "applied");
  const settled = runtimePlan();
  assert.equal(settled.status, "runtime-initialization-required", JSON.stringify(settled.diagnostics));
  assert.equal(settled.runtime.firstRestartIntake.status, "captured", "the restart is offered only once the material is captured and read back");
  const stored = readOnboardingIntakeCheckpoint({ rootDir: root });
  assert.equal(stored.status, "present");
  assert.deepEqual(stored.value.values, intakeAnswers);
  // A restart is a new process: nothing in this process's memory may be what carries the answers.
  const reader = pathToFileURL(resolve(PLUGIN, "lib", "onboarding-continuity.mjs")).href;
  const script = `import { readOnboardingIntakeCheckpoint } from ${JSON.stringify(reader)};const r = readOnboardingIntakeCheckpoint({ rootDir: ${JSON.stringify(root)} });process.stdout.write(JSON.stringify({ status: r.status, values: r.value.values, consent: r.value.consent !== null, material: r.value.materialInput.length }));`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 60000 });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), { status: "present", values: intakeAnswers, consent: true, material: 1 });
});

// Delivered by PO decision D98: the pending asks honour the Git author held by the intake record, and
// scripts/onboarding-init.mjs takes the receipt's author from that record when no author flags are given.
test("AC-264 added (D64): the next session does not ask again for an answer the intake record already holds", () => {
  const root = codexOnboardedRoot();
  applyOnboardingIntakeConsent({ rootDir: root, granted: true, ...intakeAnswers, text: "Build a local keyboard game.\n", activate: true });
  const inspected = inspectProjectOnboardingV3({ rootDir: root, deps: machineDeps, runner: "codex" });
  const asked = (inspected.nextAction?.pendingAsks ?? []).flatMap((ask) => (ask.inputs ?? []).map((input) => input.name));
  assert.equal(asked.includes("language"), false, "the language held by the record is not asked again");
  assert.equal(asked.includes("gitAuthorName") || asked.includes("gitAuthorEmail"), false, `the Git author held by the record is not asked again: ${asked.join(",")}`);
});

// C20 G20-30 (AC-108): one typed readback of every answered intake key, and a typed refusal to ask one of them again.
test("G20-30: an answered intake key is read back with where it lives after a restart, and asking it again is refused by type", async () => {
  const mod = await import("../answered-intake-values.mjs");
  const root = codexOnboardedRoot();
  applyOnboardingIntakeConsent({ rootDir: root, granted: true, ...intakeAnswers, text: "Build a local keyboard game.\n", activate: true });
  // A restart is a new process: the readback below comes from a fresh child, not from this process's memory.
  const reader = pathToFileURL(resolve(PLUGIN, "lib", "answered-intake-values.mjs")).href;
  const script = `import { readAnsweredIntakeValues } from ${JSON.stringify(reader)};process.stdout.write(JSON.stringify(readAnsweredIntakeValues({ rootDir: ${JSON.stringify(root)} })));`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 60000 });
  assert.equal(child.status, 0, child.stderr);
  const answered = JSON.parse(child.stdout);
  for (const key of ["language", "profile", "gitAuthor"]) {
    assert.equal(answered[key].answered, true, key);
    assert.match(answered[key].source, /^intake-checkpoint:values\./u, `${key} names the storage it lives in`);
  }
  assert.equal(answered.language.value, "de");
  assert.equal(answered.designAnswers.answered, false, "the design round is not answered yet");
  assert.equal(answered.verifyCommand.answered, false, "the verify command is still the placeholder");
  const refused = mod.refuseReask(answered, "language");
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "INTAKE-REASK-REFUSED");
  assert.equal(refused.key, "language");
  assert.equal(refused.answerLives, answered.language.source);
  assert.match(refused.repair, /answeredValues|resume-hint\.mjs inspect/u, "the refusal names the readback that holds the answer");
  assert.equal(mod.refuseReask(answered, "designAnswers").ok, true, "an unanswered key may be asked");
  const ask = { kind: "collect-input", inputs: [{ name: "language" }, { name: "profile" }, { name: "projectDescription" }, { name: "gitAuthorEmail" }] };
  assert.deepEqual(mod.reaskViolations([ask], answered).map((entry) => entry.key), ["language", "profile", "gitAuthor"]);
  // The real asks of a restarted session contain none of them.
  const inspected = inspectProjectOnboardingV3({ rootDir: root, deps: machineDeps, runner: "codex" });
  assert.deepEqual(mod.reaskViolations([inspected.nextAction, ...(inspected.nextAction?.pendingAsks ?? [])], answered), []);
  // The session start reads the same typed readback (resume-hint inspect), so the next session finds the keys before it asks.
  const hint = spawnSync(process.execPath, [join(PLUGIN, "scripts", "resume-hint.mjs"), "inspect", "--root", root], { encoding: "utf8", timeout: 60000 });
  assert.equal(hint.status, 0, hint.stderr);
  const hinted = JSON.parse(hint.stdout);
  assert.equal(hinted.answeredValues.language.answered, true);
  assert.equal(hinted.answeredValues.language.source, answered.language.source);
});

test("G20-30: the proof wait is admitted by exact argv only, and only for the plugin's own script", async () => {
  const { isSanctionedLifecycleCommand } = await import("../guard/command-catalogue.mjs");
  const root = join(DESIGN_REPO_ROOT, "scratch", ".proof-wait-fixture");
  const digest = "a".repeat(64);
  const wait = (...args) => `node ${PROOF_WAIT_SCRIPT} ${args.join(" ")}`;
  const admitted = [
    wait("--root", root, "--proof", `scratch/design-approval-proof-${digest}.json`),
    wait("--root", root, "--proof", `scratch/design-approval-proof-${digest}.json`, "--timeout", "120"),
    wait("--root", root, "--proof", `/keys/dir/proof-${digest}.json`, "--timeout", "600"),
  ];
  for (const command of admitted) assert.equal(isSanctionedLifecycleCommand(command, root), true, command);
  const refused = {
    "other root": wait("--root", join(root, "other"), "--proof", `scratch/x-proof-${digest}.json`),
    "dot segment": wait("--root", root, "--proof", "scratch/../x-proof.json"),
    "not a proof name": wait("--root", root, "--proof", "scratch/notes.json"),
    "outside scratch": wait("--root", root, "--proof", "project/x-proof.json"),
    "absolute without digest name": wait("--root", root, "--proof", "/keys/dir/proof.json"),
    "timeout over bound": wait("--root", root, "--proof", `scratch/x-proof.json`, "--timeout", "601"),
    "extra flag": wait("--root", root, "--proof", `scratch/x-proof.json`, "--verbose", "1"),
    "repository copy": `node ${join(root, "scripts/proof-wait.mjs")} --root ${root} --proof scratch/x-proof.json`,
  };
  for (const [label, command] of Object.entries(refused)) assert.equal(isSanctionedLifecycleCommand(command, root), false, label);
});

// ---------------------------------------------------------------------------------------------------------------------
// C20e G20-76 (AC-108): authorize-critical mirrors request/proof into ONE fixed name per repository and kind, so an older
// signature's mirror still sitting in scratch/ must not end the wait for a new signature. With the expected subject the wait
// counts a proof as present only when its sibling request carries exactly that subject AND the proof signs that request's
// intent. The mirror files below are built in the test's own temporary project, with the real naming.
// ---------------------------------------------------------------------------------------------------------------------
const G2076_CANDIDATE = { commit: "a".repeat(40), tree: "b".repeat(40) };
function g2076Subject(destination) {
  return criticalActionSubjectSha256({ kind: "push", candidate: G2076_CANDIDATE, subject: { sourceCommit: G2076_CANDIDATE.commit, remote: "origin", destination } });
}
function g2076Request(destination, expiresAt) {
  return createCriticalActionApprovalRequest({
    candidate: G2076_CANDIDATE, featureId: "f20e", planBytes: Buffer.from("plan\n"), specBytes: Buffer.from("spec\n"),
    action: { kind: "push", subjectSha256: g2076Subject(destination), expiresAt },
  });
}
function g2076Proof(request) {
  return { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "fixture-key", publicKey: "fixture-public-key", signatureBase64: "Zml4dHVyZQ==" };
}
function g2076Project() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "g2076-")));
  mkdirSync(join(root, "scratch"));
  const write = (name, value) => writeFileSync(join(root, "scratch", name), `${JSON.stringify(value, null, 2)}\n`);
  return { root, requestRel: "scratch/critical-push-request-0123456789ab.json", proofRel: "scratch/critical-push-proof-0123456789ab.json",
    mirror: (request, proof = g2076Proof(request)) => { write("critical-push-request-0123456789ab.json", request); write("critical-push-proof-0123456789ab.json", proof); },
    writeRequest: (request) => write("critical-push-request-0123456789ab.json", request),
    writeProof: (proof) => write("critical-push-proof-0123456789ab.json", proof) };
}
function waitWithSubjectCli(root, proofRel, extra, seconds = 1) {
  const child = spawnSync(process.execPath, [PROOF_WAIT_SCRIPT, "--root", root, "--proof", proofRel, "--timeout", String(seconds), ...extra], { encoding: "utf8", timeout: 60000 });
  return { status: child.status, out: child.stdout.trim() === "" ? null : JSON.parse(child.stdout), stderr: child.stderr };
}

test("G20-76: an older signature's mirror never ends the wait for the expected subject; the typed timeout names the move-aside recovery", () => {
  const wanted = g2076Subject("refs/heads/new");
  const older = g2076Request("refs/heads/old", "2026-11-08T10:00:00.000Z");
  // (a) request and proof both from the older signature: another subject.
  const bothOld = g2076Project();
  bothOld.mirror(older);
  const staleBoth = waitWithSubjectCli(bothOld.root, bothOld.proofRel, ["--subject", wanted]);
  assert.equal(staleBoth.status, 2, staleBoth.stderr);
  assert.equal(staleBoth.out.code, "PROOF-WAIT-STALE", "a file existed at the path but never matched the expected subject");
  assert.match(staleBoth.out.repair, /critical-push-/u, "the repair names the mirror files of the older signature");
  assert.match(staleBoth.out.repair, /rename|move/iu);
  assert.doesNotMatch(staleBoth.out.repair, /delete|\brm\b/iu, "set aside, never deleted");
  assert.match(staleBoth.out.repair, /authorize-critical/u, "then the one signing command again");
  assert.doesNotMatch(staleBoth.out.repair, /sign-intent/u, "sign-intent cannot sign a critical mirror");
  assert.match(staleBoth.out.repair, /proof-wait\.mjs/u, "then the same wait");
  assert.ok(staleBoth.out.repair.includes(wanted), "the same wait keeps the expected subject");
  // (b) a proof file with its sibling request missing: not signed yet.
  const noRequest = g2076Project();
  noRequest.writeProof(g2076Proof(older));
  assert.equal(waitWithSubjectCli(noRequest.root, noRequest.proofRel, ["--subject", wanted]).out.code, "PROOF-WAIT-STALE");
  // (c) the new request is already written but the proof is still the older one (request is mirrored before proof).
  const window = g2076Project();
  window.mirror(g2076Request("refs/heads/new", "2026-11-08T11:00:00.000Z"), g2076Proof(older));
  assert.equal(waitWithSubjectCli(window.root, window.proofRel, ["--subject", wanted]).out.code, "PROOF-WAIT-STALE", "the proof's own intent must belong to the matching request");
  // (d) a sibling request that is not a critical-action request, not JSON, or has no subject is not signed yet either.
  for (const [label, content] of [["other schema", JSON.stringify({ schema: "pipeline.other.v1", action: { subjectSha256: wanted } })],
    ["not JSON", "not json at all"], ["no subject", JSON.stringify({ schema: "pipeline.critical-action-approval-request.v1", action: { kind: "push" }, approvalIntent: { sha256: older.approvalIntent.sha256 } })]]) {
    const odd = g2076Project();
    odd.writeProof(g2076Proof(older));
    writeFileSync(join(odd.root, odd.requestRel), content);
    assert.equal(waitWithSubjectCli(odd.root, odd.proofRel, ["--subject", wanted]).out.code, "PROOF-WAIT-STALE", label);
  }
  // A path with nothing at all is still the plain timeout: no file existed, so there is no older signature to move aside.
  const empty = g2076Project();
  assert.equal(waitWithSubjectCli(empty.root, empty.proofRel, ["--subject", wanted]).out.code, "PROOF-WAIT-TIMEOUT");
});

test("G20-76: the matching mirror ends the wait at once; without a subject the wait behaves exactly as before", () => {
  const wanted = g2076Subject("refs/heads/new");
  const matching = g2076Project();
  matching.mirror(g2076Request("refs/heads/new", "2026-11-08T11:00:00.000Z"));
  const present = waitWithSubjectCli(matching.root, matching.proofRel, ["--subject", wanted], 5);
  assert.equal(present.status, 0, present.stderr);
  assert.equal(present.out.status, "proof-present");
  // No subject: a caller that does not know it still gets the old behaviour, an older mirror included.
  const older = g2076Project();
  older.mirror(g2076Request("refs/heads/old", "2026-11-08T10:00:00.000Z"));
  const legacy = waitWithSubjectCli(older.root, older.proofRel, [], 5);
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.equal(legacy.out.status, "proof-present");
  const none = g2076Project();
  assert.equal(waitWithSubjectCli(none.root, none.proofRel, []).out.code, "PROOF-WAIT-TIMEOUT");
  // A file that is not a proof stays PROOF-WAIT-INVALID with a subject, too.
  const invalid = g2076Project();
  invalid.writeProof({ schema: "something-else" });
  assert.equal(waitWithSubjectCli(invalid.root, invalid.proofRel, ["--subject", wanted]).out.code, "PROOF-WAIT-INVALID");
});

test("G20-76: --subject is a closed flag; a malformed or repeated value is PROOF-WAIT-ARGS", () => {
  const project = g2076Project();
  for (const extra of [["--subject", "abc"], ["--subject", "A".repeat(64)], ["--subject", "a".repeat(63)], ["--subject", "a".repeat(64), "--subject", "a".repeat(64)]]) {
    const refused = waitWithSubjectCli(project.root, project.proofRel, extra);
    assert.equal(refused.status, 2, extra.join(" "));
    assert.equal(refused.out.code, "PROOF-WAIT-ARGS", extra.join(" "));
  }
});

test("G20-76: awaitSignatureFields adds --subject after --timeout only when it is given, and says the wait ends only for that subject", () => {
  const subject = g2076Subject("refs/heads/new");
  const plain = awaitSignatureFields({ root: "/p", proofPath: "scratch/critical-push-proof-0123456789ab.json" });
  assert.deepEqual(plain.waitAction.argv.slice(1), ["--root", "/p", "--proof", "scratch/critical-push-proof-0123456789ab.json", "--timeout", "570"], "no subject: the argv is unchanged");
  assert.doesNotMatch(plain.afterSigning, /subject/iu);
  assert.match(plain.afterSigning, /PROOF-WAIT-TIMEOUT only means[\s\S]*never that it happens automatically/u);
  // Restated by C75 GW-14 (QG-04, intent kept: PowerShell needs the call operator before a quoted executable): win32 now single-quotes, which C74 W7b AG6a
  // (no `& "`) already asked of every PowerShell form.
  assert.equal(commandText({ executable: "C:\\Program Files\\nodejs\\node.exe", argv: ["x.mjs"] }, "win32").startsWith("& 'C:\\Program Files\\nodejs\\node.exe'"), true, "PowerShell needs the call operator before a quoted executable");
  assert.equal(commandText({ executable: "node", argv: ["x.mjs"] }, "win32"), "node x.mjs");
  const bound = awaitSignatureFields({ root: "/p", proofPath: "scratch/critical-push-proof-0123456789ab.json", subjectSha256: subject });
  assert.deepEqual(bound.waitAction.argv.slice(1, 5), ["--root", "/p", "--proof", "scratch/critical-push-proof-0123456789ab.json"], "the first four argv entries keep their place");
  assert.deepEqual(bound.waitAction.argv.slice(5), ["--timeout", "570", "--subject", subject]);
  assert.match(bound.afterSigning, /only for the expected subject/u);
  assert.throws(() => awaitSignatureFields({ root: "/p", proofPath: "scratch/critical-push-proof-0123456789ab.json", subjectSha256: "nope" }), /subject/iu);
});

test("C29-C9: the signature wait is silent and its time is PO wait: a timeout does not ask again, every result carries waitedSeconds and the po-wait label", () => {
  // Codex run 3 (C9): 570 s of active waiting with repeated status messages. PO tile 2026-11-13: bounded wait, silent, labelled PO wait.
  let clock = 1_000_000;
  const now = () => clock; const pause = (ms) => { clock += ms; };
  const proof = "scratch/critical-push-proof-0123456789ab.json";
  const timeout = waitForSignedProof({ root: "/p", proof, timeoutSeconds: 3, now, pause, observe: () => ({ state: "absent" }) });
  assert.equal(timeout.code, "PROOF-WAIT-TIMEOUT"); assert.equal(timeout.waitClass, PROOF_WAIT_CLASS); assert.equal(PROOF_WAIT_CLASS, "po-wait"); assert.equal(timeout.waitedSeconds, 3);
  // C75 R-4 restated in place (PO tile 2026-12-02): after the timeout the polling ends; the repair no longer starts the same wait again.
  assert.match(timeout.repair, /already has the one signing command[\s\S]*do not repeat it and post no status message[\s\S]*Polling ends after this one timeout/u);
  assert.doesNotMatch(timeout.repair, /ask the PO/u, "a timeout never asks the PO again");
  let seen = 0; clock = 2_000_000;
  const present = waitForSignedProof({ root: "/p", proof, timeoutSeconds: 10, now, pause, observe: () => (++seen > 4 ? { state: "present" } : { state: "absent" }) });
  assert.equal(present.status, "proof-present"); assert.equal(present.waitClass, "po-wait"); assert.equal(present.waitedSeconds, 2);
  const fields = awaitSignatureFields({ root: "/p", proofPath: proof });
  assert.match(fields.afterSigning, /the wait is not started a second time and there is no status message or repeated signing command/u, "C75 R-4: one window, still silent");
  assert.match(fields.afterSigning, /is PO wait, never active agent time/u);
  // C33: the command must reach the PO before the wait starts: the sentence is the last text before the wait and the wait runs as a background
  // call whose exit wakes the next turn; a runner without that wake keeps the in-turn wait. The fragment the callers rewrite stays verbatim.
  // C67 TS2 restated in place: the sentence is no longer the last text of the message, it is repeated once as the final text after the background start.
  assert.match(fields.afterSigning, /make the sentence the last text before the wait and start waitAction right after it as a background shell call[\s\S]*once more as the final text of the message[\s\S]*then read the next step from the same inspect readback\. A runner without such a wake/u);
  // C32 (Codex greenfield report): one bounded rule for every gate. The silent repeat has a number of windows and then one line; the instruction,
  // the timeout repair and the push driver's humanGate all carry the same sentence, so they cannot disagree.
  // C75 R-4 restated in place (PO tile 2026-12-02): polling ends after ONE timeout; the next session or turn checks the proof itself.
  assert.equal(PROOF_WAIT_MAX_WINDOWS, 1);
  assert.ok(fields.afterSigning.includes(PROOF_WAIT_GIVE_UP), "the instruction names the window limit");
  assert.ok(timeout.repair.includes(PROOF_WAIT_GIVE_UP), "the timeout repair names the same limit");
  assert.match(PROOF_WAIT_GIVE_UP, /Polling ends after this one timeout.*end the turn with one line/u);
});

test("C29-P2-6: every signing step carries one fixed 'Now from you' sentence naming its one command, handed over once before the wait", () => {
  // Claude run 3 (P2-6): three proof waits ran out while the PO asked what was needed. The sentence names the command the step
  // itself rendered; a key-directory proof derives sign-intent; a critical mirror without a passed command never invents one.
  const critical = "scratch/critical-push-proof-0123456789ab.json";
  const head = "Now from you: run this one command in your own terminal; nothing else is needed. I wait for scratch/critical-push-proof-0123456789ab.json myself, so you do not need to report back.";
  const passed = awaitSignatureFields({ root: "/p", proofPath: critical, signCommand: { command: "node po-human-approval.mjs authorize-critical --kind push", copyCommand: "PIPELINE_SCRIPT=x node \"$PIPELINE_SCRIPT\" authorize-critical" } });
  assert.equal(passed.poNow, `${head}\nPIPELINE_SCRIPT=x node "$PIPELINE_SCRIPT" authorize-critical`, "sentence first, the copy-safe form last on its own line");
  // The real copy-safe shape: an object with one rendering per shell; the PO's platform form is the one shown, wrapped lines kept.
  const rendered = boundedCopySafeCommand({ executable: "node", argv: ["/plugin/scripts/po-human-approval.mjs", "authorize-critical", "--repo-root", "/p", "--kind", "push", "--subject-sha256", "b".repeat(64)], forceCopyCommand: true });
  assert.equal(typeof rendered.copyCommand, "object");
  assert.equal(poNowSentence(rendered, critical, "linux"), `${head}\n${rendered.copyCommand.posix}`);
  assert.equal(poNowSentence(rendered, critical, "win32"), `${head}\n${rendered.copyCommand.powershell}`);
  assert.equal(poNowSentence({ executable: "node", argv: ["a.mjs", "sign"] }, critical, "linux"), `${head}\nnode a.mjs sign`);
  const unknown = awaitSignatureFields({ root: "/p", proofPath: critical });
  assert.match(unknown.poNow, /^Now from you: run the one signing command shown above in your own terminal/u, "no command is invented for a critical mirror");
  assert.doesNotMatch(unknown.poNow, /\n/u);
  const intent = "a".repeat(64);
  const keyDirectory = awaitSignatureFields({ root: "/p", proofPath: `/keys/proof-${intent}.json` });
  assert.match(keyDirectory.poNow, new RegExp(`report back\\.\\n.*sign-intent --repo-root /p --intent-sha256 ${intent}$`, "u"), "a key-directory proof derives the sign-intent command");
  assert.match(passed.afterSigning, /^Hand the PO the poNow sentence once, verbatim, as the last thing before the wait\./u);
  assert.equal(passed.reportBackRequired, false);
});

// C67 TS2 (AC-175; PO 2026-11-27 on the installed 66x: in Claude Code the signing output is still swallowed). The remote and desktop views fold the
// text that precedes a tool call together with it, and only the final text of a turn is reliably shown. The order stays text first (the guard refuses a
// wait before the command is in an earlier assistant text), then the background wait, and then the SAME sentence once more as the final text of the
// message, with no tool call after it. That second copy is the only permitted repeat.
test("C67 TS2: the signing instruction keeps text first, names the background start, then asks for the one final repeat with no tool call after it", () => {
  const fields = awaitSignatureFields({ root: "/p", proofPath: "scratch/critical-push-proof-0123456789ab.json", signCommand: { command: "node x.mjs authorize-critical" } });
  const text = fields.afterSigning;
  const at = (needle) => { const found = text.indexOf(needle); assert.notEqual(found, -1, `the instruction names: ${needle}`); return found; };
  assert.match(text, /^Hand the PO the poNow sentence once, verbatim, as the last thing before the wait\./u, "the opening stays");
  const order = at("Order: first that text, then the wait; never start waitAction before the command is in your message.");
  const background = at("start waitAction right after it as a background shell call");
  const repeat = at("once more as the final text of the message");
  const fragment = at("then read the next step from the same inspect readback");
  assert.ok(order < background && background < repeat && repeat < fragment, "text first, then the background start, then the final repeat, then the next-turn readback");
  assert.match(text, /once that call has started, write the same poNow sentence, including its command lines, once more as the final text of the message, with no tool call after it, and end the turn/iu);
  assert.match(text, /only permitted repeat/u, "the second copy is the one permitted repeat");
  assert.match(text, /no status message or repeated signing command/u, "C75 R-4 restated: the silent-wait rule holds for the one window");
  assert.doesNotMatch(text, /end the turn without further text/u, "the old ending contradicts the final repeat");
  assert.ok(text.includes(PROOF_WAIT_GIVE_UP), "the bounded wait stays");
  // The two callers rewrite exactly that fragment, byte for byte.
  assert.equal(text.replace("then read the next step from the same inspect readback", "then run recordCommand unchanged and commit the printed calibration files").includes("then run recordCommand unchanged"), true);
});

test("C67 TS2: both proof-wait refusals and the push-approval reference name the final repeat; the refusal codes are unchanged", async () => {
  const { claudeProofWaitVisibilityRefusal } = await import("../guard/po-commands.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "c67-ts2-")));
  acceptanceRoots.push(root);
  mkdirSync(join(root, "scratch"), { recursive: true });
  const transcriptPath = join(root, "claude-session.jsonl");
  const proof = "scratch/design-approval-proof-0123456789ab.json";
  const wait = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${proof} --timeout 570`;
  const refusal = (background) => claudeProofWaitVisibilityRefusal({ input: { tool_name: "Bash", tool_input: { command: wait, run_in_background: background }, transcript_path: transcriptPath }, command: wait, root, toolName: "Bash", runner: "claude" });
  const assistant = (text) => `${JSON.stringify({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-6", content: [{ type: "text", text }] } })}\n`;
  writeFileSync(transcriptPath, assistant("Now from you: run the signing command shown above."));
  const notShown = refusal(true);
  assert.match(notShown.stderr, /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u);
  writeFileSync(transcriptPath, assistant("node /p/po-human-approval.mjs sign-intent --repo-root /p --request /p/scratch/design-approval-request-0123456789ab.json"));
  const foreground = refusal(false);
  assert.match(foreground.stderr, /GUARD-PROOF-WAIT-FOREGROUND/u);
  for (const stderr of [notShown.stderr, foreground.stderr]) {
    assert.match(stderr, /once more as the final text/u, "the repair names the final repeat");
    assert.doesNotMatch(stderr, /end your turn without further text/u, "the old ending contradicts the final repeat");
  }
  // The new turn shape stays admitted: text, background start, the same text again as the final text, a timeout, then the silent retried wait. After a
  // proof-present the final repeat of that ceremony does not satisfy the next ceremony's wait.
  const signing = "node /p/po-human-approval.mjs sign-intent --repo-root /p --request /p/scratch/design-approval-request-0123456789ab.json";
  const toolResult = (content) => `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t9", content }] } })}\n`;
  const turn = assistant(signing) + toolResult("Command running in background with ID: b1") + assistant(signing);
  writeFileSync(transcriptPath, turn + toolResult(JSON.stringify({ status: "refused", code: "PROOF-WAIT-TIMEOUT", proofPath: proof })));
  assert.equal(refusal(true), null, "the retried wait after the final repeat and a timeout is admitted");
  writeFileSync(transcriptPath, turn + toolResult(JSON.stringify({ status: "proof-present", proofPath: proof })));
  assert.match(refusal(true)?.stderr ?? "", /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "a completed ceremony's final repeat does not admit the next wait");
  const reference = readFileSync(join(PLUGIN, "skills", "pipeline-start", "references", "push-approval.md"), "utf8");
  assert.match(reference, /once more as the final text/u, "push-approval.md names the final repeat");
  assert.doesNotMatch(reference, /The sentence is the last text of your message and\s+the\s+wait is started right after it/u, "the old order is gone");
});

test("G20-76: the shell grammar admits the proof wait with --subject only as a 64 hex value after --timeout", async () => {
  const { isSanctionedLifecycleCommand } = await import("../guard/command-catalogue.mjs");
  const root = join(DESIGN_REPO_ROOT, "scratch", ".proof-wait-fixture");
  const subject = "c".repeat(64);
  const proof = `scratch/critical-push-proof-0123456789ab.json`;
  const wait = (...args) => `node ${PROOF_WAIT_SCRIPT} ${args.join(" ")}`;
  for (const command of [wait("--root", root, "--proof", proof, "--timeout", "120", "--subject", subject), wait("--root", root, "--proof", proof, "--subject", subject)]) {
    assert.equal(isSanctionedLifecycleCommand(command, root), true, command);
  }
  const refused = {
    "short subject": wait("--root", root, "--proof", proof, "--timeout", "120", "--subject", "c".repeat(63)),
    "uppercase subject": wait("--root", root, "--proof", proof, "--timeout", "120", "--subject", "C".repeat(64)),
    "subject before timeout": wait("--root", root, "--proof", proof, "--subject", subject, "--timeout", "120"),
    "repeated subject": wait("--root", root, "--proof", proof, "--timeout", "120", "--subject", subject, "--subject", subject),
    "subject without value": wait("--root", root, "--proof", proof, "--timeout", "120", "--subject"),
    "timeout over bound with subject": wait("--root", root, "--proof", proof, "--timeout", "601", "--subject", subject),
  };
  for (const [label, command] of Object.entries(refused)) assert.equal(isSanctionedLifecycleCommand(command, root), false, label);
});

// The runtime refusal: the last step of the onboarding envelope refuses (by type, never silently drops) an ask of an answered key.
test("G20-30: the onboarding envelope refuses, by type, an ask for a key the intake record already answers", () => {
  const { withReaskRefusals } = planHandoffModuleOnboarding;
  assert.equal(typeof withReaskRefusals, "function", "the envelope exports its runtime re-ask check");
  const answeredRecord = { status: "present", value: { values: { language: "de", profile: "feature", gitAuthor: null }, designQuestions: null } };
  const fs = { readOnboardingIntakeCheckpoint: () => answeredRecord, spawnSync: () => ({ status: 1 }) };
  const base = { root: "/nonexistent-reask-fixture", repository: { mode: "local" } };
  const asking = { ...base, nextAction: { kind: "collect-input", inputs: [{ name: "language" }, { name: "projectDescription" }], pendingAsks: [{ kind: "collect-input", inputs: [{ name: "profile" }] }] } };
  const refused = withReaskRefusals(asking, fs);
  assert.deepEqual(refused.nextAction.reaskRefusals.map((entry) => [entry.code, entry.key, entry.answerLives]),
    [["INTAKE-REASK-REFUSED", "language", "intake-checkpoint:values.language"], ["INTAKE-REASK-REFUSED", "profile", "intake-checkpoint:values.profile"]]);
  assert.deepEqual(refused.nextAction.inputs, asking.nextAction.inputs, "the ask itself is kept, never silently dropped");
  const clean = { ...base, nextAction: { kind: "collect-input", inputs: [{ name: "projectDescription" }] } };
  assert.equal(withReaskRefusals(clean, fs), clean, "an envelope that asks nothing answered is returned unchanged");
  assert.equal(withReaskRefusals({ ...asking, repository: { mode: "host" } }, fs).nextAction.reaskRefusals, undefined);
});

test("G20-30: a design-question round and a verify command that were answered are read back as answered", async () => {
  const mod = await import("../answered-intake-values.mjs");
  const root = codexOnboardedRoot();
  applyOnboardingIntakeConsent({ rootDir: root, granted: true, ...intakeAnswers, text: "Build a local keyboard game.\n", activate: true });
  const { applyOnboardingIntakeDesignQuestions } = await import("../onboarding-continuity.mjs");
  applyOnboardingIntakeDesignQuestions({ rootDir: root, answers: { disposition: "no-open-questions" }, activate: true });
  const answered = mod.readAnsweredIntakeValues({ rootDir: root });
  assert.equal(answered.designAnswers.answered, true);
  assert.match(answered.designAnswers.source, /^intake-checkpoint:designQuestions/u);
  const asked = mod.reaskViolations([{ kind: "collect-input", input: { name: "answersJson" } }], answered);
  assert.deepEqual(asked.map((entry) => entry.key), ["designAnswers"]);
  const configured = mod.readAnsweredIntakeValues({ rootDir: root, deps: { checkVerifyContractConfigured: () => ({ ok: true, status: "configured" }) } });
  assert.equal(configured.verifyCommand.answered, true);
  assert.equal(configured.verifyCommand.source, "project/pipeline.json:verify");
});

test("C47: Claude guard refuses proof-wait.mjs until the ceremony signing command is printed in visible assistant chat text and run_in_background is true", async () => {
  const { claudeProofWaitVisibilityRefusal } = await import("../guard/po-commands.mjs");
  const { evaluateLifecycleReadyGuard } = await import("../guard/evaluate.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "c47-proof-wait-")));
  acceptanceRoots.push(root);
  mkdirSync(join(root, "scratch"), { recursive: true });
  const transcriptPath = join(root, "claude-session.jsonl");
  const writeTranscript = (records) => writeFileSync(transcriptPath, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
  const assistantText = (text) => ({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-6", content: [{ type: "text", text }] } });
  const designProof = "scratch/design-approval-proof-0123456789ab.json";
  const designWait = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${designProof} --timeout 570`;
  const check = (command, options = {}) => {
    const { runner = "claude", toolName = "Bash" } = options;
    const runInBackground = Object.hasOwn(options, "runInBackground") ? options.runInBackground : true;
    const transcript = Object.hasOwn(options, "transcript") ? options.transcript : transcriptPath;
    return claudeProofWaitVisibilityRefusal({
      input: {
        tool_name: toolName,
        tool_input: { command, ...(runInBackground === undefined ? {} : { run_in_background: runInBackground }) },
        ...(transcript === undefined ? {} : { transcript_path: transcript }),
      },
      command,
      root,
      toolName,
      runner,
    });
  };

  // 1. Prose-only / thinking-only / tool-result-only transcript -> blocked GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN.
  writeTranscript([
    { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "po-human-approval.mjs sign-intent --request scratch/design-approval-request-0123456789ab.json" }] } },
    { type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-6", content: [
      { type: "thinking", thinking: "po-human-approval.mjs sign-intent --request scratch/design-approval-request-0123456789ab.json" },
      { type: "text", text: "Now from you: run the signing command shown above. I will wait for scratch/design-approval-proof-0123456789ab.json." },
    ] } },
  ]);
  const missingCmd = check(designWait);
  assert.equal(missingCmd?.exitCode, 2);
  assert.match(missingCmd.stderr, /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u);
  assert.doesNotMatch(missingCmd.stderr, /HGO-|guard-human-override/u);

  // 2. An older ceremony's signing command does not satisfy a different proof's wait.
  writeTranscript([assistantText("node /p/po-human-approval.mjs sign-intent --repo-root /p --request /p/scratch/design-approval-request-deadbeef0000.json")]);
  const wrongCeremony = check(designWait);
  assert.equal(wrongCeremony?.exitCode, 2);
  assert.match(wrongCeremony.stderr, /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u);

  // 3. Chunked copy-safe POSIX CMD block in visible assistant text satisfies visibility, but foreground Bash is refused.
  const chunkedDesign = [
    "Now from you: run this one command in your own terminal.",
    "CMD='node \"/plugin/scripts/po-h'",
    "CMD=${CMD}'uman-approval.mjs\" sign-in'",
    "CMD=${CMD}'tent --repo-root /p --request /p/scratch/design-approv'",
    "CMD=${CMD}'al-request-0123456789ab.json'",
    'eval "$CMD"',
  ].join("\n");
  writeTranscript([assistantText(chunkedDesign)]);
  for (const bg of [undefined, false]) {
    const fg = check(designWait, { runInBackground: bg });
    assert.equal(fg?.exitCode, 2, `foreground runInBackground=${String(bg)}`);
    assert.match(fg.stderr, /GUARD-PROOF-WAIT-FOREGROUND/u);
    assert.doesNotMatch(fg.stderr, /HGO-|guard-human-override/u);
  }
  assert.equal(check(designWait, { runInBackground: true }), null, "visible copy-safe command + run_in_background: true is admitted");

  // 4. Silent timeout retry after PROOF-WAIT-TIMEOUT stays admitted without repeating the signing command.
  writeTranscript([
    assistantText(chunkedDesign),
    { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: JSON.stringify({ status: "refused", code: "PROOF-WAIT-TIMEOUT", proofPath: designProof }) }] } },
  ]);
  assert.equal(check(designWait, { runInBackground: true }), null, "silent retry window 2 stays admitted");

  // 5. Critical push proof: after a completed proof-present, a second push ceremony must print its command again.
  const pushProof = "scratch/critical-push-proof-0123456789ab.json";
  const pushWait = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${pushProof} --timeout 570`;
  const chunkedPsPush = [
    "$CMD = '& ''node'' ''/plugin/scripts/po-h'",
    "$CMD += 'uman-approval.mjs'' ''authorize-cri'",
    "$CMD += 'tical'' ''--kind'' ''push'''",
    "Invoke-Expression $CMD",
  ].join("\n");
  writeTranscript([
    assistantText(chunkedPsPush),
    { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t3", content: JSON.stringify({ status: "proof-present", proofPath: pushProof }) }] } },
  ]);
  assert.match(check(pushWait, { runInBackground: true })?.stderr ?? "", /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "completed proof-present resets visibility for next push ceremony");
  writeTranscript([
    assistantText(chunkedPsPush),
    { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t3", content: JSON.stringify({ status: "proof-present", proofPath: pushProof }) }] } },
    assistantText(chunkedPsPush),
  ]);
  assert.equal(check(pushWait, { runInBackground: true }), null, "new PowerShell copy-safe authorize-critical block admits second push wait");

  // 6. Key-directory HGO proof and SBOM override-proof.json both bind cleanly.
  const intent = "d".repeat(64);
  const keyProof = `/keys/proof-${intent}.json`;
  const keyWait = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${keyProof} --timeout 570`;
  writeTranscript([assistantText(`node /plugin/scripts/po-human-approval.mjs sign-intent --repo-root /p --intent-sha256 ${intent}`)]);
  assert.equal(check(keyWait, { runInBackground: true }), null, "key-directory proof bound to intent sha256");
  const overrideProof = "scratch/override-proof.json";
  const overrideWait = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${overrideProof} --timeout 570`;
  writeTranscript([assistantText("node /plugin/scripts/po-human-approval.mjs sign-intent --repo-root /p --request scratch/override-request.json")]);
  assert.equal(check(overrideWait, { runInBackground: true }), null, "override-proof.json bound to override-request.json");

  // 7. Non-Claude runners, absent transcript_path, --help, and already-present proof on disk are never blocked.
  writeTranscript([]);
  assert.equal(check(designWait, { runner: "codex", runInBackground: false }), null, "codex unaffected");
  assert.equal(check(designWait, { runner: "antigravity", runInBackground: false }), null, "antigravity unaffected");
  assert.equal(check(designWait, { transcript: undefined, runInBackground: false }), null, "absent transcript_path unaffected");
  assert.equal(check(`node "${PROOF_WAIT_SCRIPT}" --help`, { runInBackground: false }), null, "--help unaffected");
  writeFileSync(join(root, designProof), JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: "e".repeat(64) }));
  assert.equal(check(designWait, { runInBackground: false }), null, "already-present proof on disk admitted immediately");

  // 8. End-to-end through evaluateLifecycleReadyGuard (runner: "claude") fires before lifecycle/grammar lanes.
  rmSync(join(root, designProof));
  writeTranscript([]);
  const wired = evaluateLifecycleReadyGuard(
    { tool_name: "Bash", tool_input: { command: designWait, run_in_background: true }, transcript_path: transcriptPath },
    { projectDir: root, runner: "claude", observeGovernanceScopeFn: () => ({ requiresEnforcement: true }) },
  );
  assert.equal(wired.exitCode, 2);
  assert.match(wired.stderr, /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u);
});

// C66 F13 (verified greenfield finding): the host may not have flushed the assistant text block that holds the signing command when the wait
// is attempted, so the refusing branch re-reads the transcript a few times (about 600 ms in all) before it refuses, and the refusal names the
// token it looked for. A transcript that already shows the command returns at once.
test("C66 F13: proof-wait visibility re-reads the transcript before refusing and the refusal names the token it looked for", async () => {
  const { claudeProofWaitVisibilityRefusal } = await import("../guard/po-commands.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "c66-f13-")));
  acceptanceRoots.push(root);
  mkdirSync(join(root, "scratch"), { recursive: true });
  const transcriptPath = join(root, "claude-session.jsonl");
  const line = (text) => `${JSON.stringify({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-6", content: [{ type: "text", text }] } })}\n`;
  const check = (proof) => {
    const command = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${proof} --timeout 570`;
    return claudeProofWaitVisibilityRefusal({ input: { tool_name: "Bash", tool_input: { command, run_in_background: true }, transcript_path: transcriptPath }, command, root, toolName: "Bash", runner: "claude" });
  };
  const designProof = "scratch/design-approval-proof-0123456789ab.json";
  const signing = line("node /p/po-human-approval.mjs sign-intent --repo-root /p --request /p/scratch/design-approval-request-0123456789ab.json");

  // 1. A transcript that already shows the command: admitted at once (no re-read wait).
  writeFileSync(transcriptPath, signing);
  let started = Date.now();
  assert.equal(check(designProof), null);

  // 2. The command is flushed to the transcript while the guard waits (about 250 ms after the call): the re-read finds it and admits.
  writeFileSync(transcriptPath, line("Now from you: run the signing command below."));
  // The child prints "ready" once its own 250 ms timer is armed, so its start-up time never counts against the window the guard re-reads for.
  const flusher = spawn(process.execPath, ["-e", "const [p, l] = process.argv.slice(1); setTimeout(() => require('node:fs').appendFileSync(p, l), 250); process.stdout.write('ready');", transcriptPath, signing], { stdio: ["ignore", "pipe", "ignore"] });
  const flushed = new Promise((done) => flusher.once("close", done));
  await new Promise((ready) => flusher.stdout.once("data", ready));
  assert.equal(check(designProof), null, "a command flushed during the re-read window is found, not refused");
  await flushed;

  // 3. Never shown: refused after the bounded re-read (several hundred ms, never a long hold) and the refusal names the token for each proof kind.
  writeFileSync(transcriptPath, line("Now from you: run the signing command shown above."));
  started = Date.now();
  const refusal = check(designProof);
  const refusedAfter = Date.now() - started;
  assert.equal(refusal?.exitCode, 2);
  assert.match(refusal.stderr, /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u);
  assert.ok(refusal.stderr.includes("design-approval-request-0123456789ab.json"), "the refusal names the sign-intent request it looked for");
  writeFileSync(transcriptPath, signing);
  started = Date.now();
  assert.equal(check(designProof), null);
  const foundAfter = Date.now() - started;
  assert.ok(refusedAfter - foundAfter >= 450 && refusedAfter < 5000, `the refusing branch alone re-reads for about 600 ms (refused ${refusedAfter} ms, found ${foundAfter} ms)`);
  writeFileSync(transcriptPath, line("Now from you: run the signing command shown above."));
  const intent = "d".repeat(64);
  assert.ok(check(`/keys/proof-${intent}.json`)?.stderr.includes(intent), "a key-directory proof names the intent digest");
  assert.match(check("scratch/critical-push-proof-0123456789ab.json")?.stderr ?? "", /authorize-critical[^\n]*push/u, "a critical proof names the critical kind");
});

// C66 F27 (verified greenfield finding): the PowerShell tool refused the dispatch-briefing readiness probe, a dry-run that prints and writes nothing,
// although the Bash lane reaches it. The PowerShell ready lane admits it beside `binding` (ready session only) and still refuses every other verb.
test("C66 F27: the PowerShell ready lane admits the read-only dispatch-briefing probe verb and no other verb", async () => {
  const { evaluateLifecycleReadyGuard } = await import("../guard/evaluate.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "c66-f27-")));
  acceptanceRoots.push(root);
  const briefing = fileURLToPath(new URL("../../scripts/dispatch-briefing.mjs", import.meta.url));
  const ready = { requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) };
  const notReady = { requireProjectOnboardingReadyFn() { throw new Error("not ready"); } };
  const run = (verb, dependencies) => evaluateLifecycleReadyGuard(
    { tool_name: "PowerShell", tool_input: { command: `node "${briefing}" ${verb} --package scratch/p.json` } },
    { projectDir: root, runner: "claude", observeGovernanceScopeFn: () => ({ requiresEnforcement: true }), ...dependencies },
  );
  for (const verb of ["probe", "binding"]) {
    assert.equal(run(verb, ready).exitCode, 0, `${verb} is admitted in a ready session`);
    assert.equal(run(verb, notReady).exitCode, 2, `${verb} is not admitted when the session is not ready`);
  }
  for (const verb of ["build", "apply"]) assert.equal(run(verb, ready).exitCode, 2, `${verb} stays refused`);
});

test("E: per-runner end-to-end greenfield scenario (Claude Windows, Codex, Antigravity) reaches a pushed branch with exactly two PO proofs and zero guard overrides",
  { skip: "E-HOLD pipeline.three-runner-happy-path-with-two-po-approvals: needs genuine installed host runs per runner (native/installed host evidence); not producible in-repo" },
  () => {});
