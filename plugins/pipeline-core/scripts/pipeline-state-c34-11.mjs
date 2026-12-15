// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-11" (layer 10), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, fsyncSync, ftruncateSync, lstatSync, readFileSync, realpathSync, renameSync, statSync, writeSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { awaitSignatureFields } from "../lib/signed-proof-wait.mjs";
import { fileURLToPath } from "node:url";
import { validateContinuityState } from "../lib/continuity-state.mjs";
import { AGENT_RESULT_ONLY_RECONCILE_BASIS, isCriticalProofConsumedPrivately, readPrivateApprovals, resolveCriticalApprovalCommonDir, writeCriticalApproval } from "../lib/critical-action-authorization.mjs";
import { readMachineOperatorLabel } from "../lib/machine-plane.mjs";
import { runConfigureVerifyReplaceRoute } from "../lib/verify-replacement.mjs";
import { derivePlanLifecycle, sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { inventoryFeaturePackages, planFeaturePackageBootstrap, planFeaturePackageReconcile, planFeaturePackageTransition, reconcilePlanIsResultOnly, validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { armReconcileCommitCapability } from "../lib/human-guard-override.mjs";
import { COMMIT_PIPELINE_OWNED_SCRIPT } from "../lib/pipeline-owned-files.mjs";
import { criticalActionSubjectSha256 } from "../lib/critical-action-approval-request.mjs";
import { criticalProofWaiverFor } from "../lib/critical-human-proof-policy.mjs";
import { chatAttributionRecord, requireAttendedChatGateConfirmation } from "../lib/chat-gate-ceremony.mjs";
import { authorizeCriticalActionCommand, criticalScratchArtifactPaths } from "./po-human-approval.mjs";
import { RESIDUAL_REASON_CLASS, residualAcceptanceSubject, residualReasonClassRefusal } from "../lib/critic-verify-lifecycle.mjs";
import { writeResidualAcceptanceRecord } from "../lib/critic-verify-readiness.mjs";
import { readConsumedCandidateReceipt, readConsumedCandidateResult } from "./critic-packet-preflight.mjs";
import { prepareCalibrationVerifyCommitTransition, completeCalibrationVerifyCommitTransition, inspectCommittedCalibrationVerifyLayout } from "../lib/calibration-verify-commit-transition.mjs";
import { SCHEMA_ID, classifyVerifyCommand, isBlank, parseExactFlags, projectDir, readState } from "../lib/pipeline-state-core.mjs";
import { physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { SHA256_RE, defaultGitCandidate, isLateVerifyRecoveryLifecycle } from "../lib/pipeline-state-plan-approval-core.mjs";
import { acquireContinuityLock, syncDirectory } from "../lib/pipeline-state-authority-lock-core.mjs";
import { FEATURE_PACKAGE_APPLY_LOCK_TOKEN, PLUGIN_ROOT, defaultGitCommonDir, featurePackageActiveFeatureId, featurePackageApplyPrivatePaths, featurePackageCorrectionFeatureId, featurePackageHead, featurePackageReadRelative, loadFeaturePackageApplyJournal, parseFeaturePackageReadFlags, printVerificationTierCommit, psFacadeOps, publishFeaturePackageApplyJournal, readStateRaw, refuseFeaturePackageRead, retireFeaturePackageApplyJournal, runFeaturePackageApplyCommand, writeRebindFile } from "./pipeline-state-c34-1.mjs";
import { sameJson } from "./pipeline-state-c34-2.mjs";
import { verifyCriticalHumanProof, writeCalibrationVerifyCommand } from "./pipeline-state-c34-4.mjs";
import { resultBootstrapPath } from "./pipeline-state-c34-6.mjs";
import { LEGACY_RESULT_REPAIR_SCHEMA, legacyResultPackage, legacyResultRepairObservation, planLegacyResultRepair, publishLegacyResultRepairJournal, resultBootstrapNextState } from "./pipeline-state-c34-7.mjs";
import { FEATURE_PACKAGE_INSPECT_SCHEMA, loadBootstrapJournal, loadLegacyResultRepairJournal, resultBootstrapCompletion, resultBootstrapPrivatePaths, retireLegacyResultRepairJournal } from "./pipeline-state-c34-8.mjs";
import { FEATURE_PACKAGE_READ_FLAGS, FEATURE_PACKAGE_RECONCILE_APPROVAL_SCHEMA, FEATURE_PACKAGE_RECONCILE_SCHEMA, FEATURE_PACKAGE_RECOVER_SCHEMA, FEATURE_PACKAGE_STATUS_SCHEMA, featurePackageReadArtifactView } from "./pipeline-state-c34-9.mjs";

export function runFeaturePackageReadCommand(sub, argv) {
  const parsed = parseFeaturePackageReadFlags(argv, FEATURE_PACKAGE_READ_FLAGS.get(sub));
  if (!parsed.ok) return refuseFeaturePackageRead(sub, parsed.error);
  const flags = parsed.value;
  if (flags.root === undefined) return refuseFeaturePackageRead(sub, 'argument "--root <dir>" is required');
  const root = resolve(flags.root);
  let rootStat = null;
  try { rootStat = statSync(root); } catch { rootStat = null; }
  if (rootStat === null || !rootStat.isDirectory()) {
    return refuseFeaturePackageRead(sub, `argument "--root" does not name a readable directory: ${flags.root}`);
  }

  if (sub === "feature-package-inspect") {
    const inventory = inventoryFeaturePackages(root);
    const packages = inventory.packages.map((manifest) => {
      const checked = validateFeaturePackage(root, manifest);
      return {
        manifest,
        ok: checked.ok,
        featureId: checked.receipt?.featureId ?? null,
        state: checked.receipt?.state ?? null,
        candidate: checked.receipt?.candidate ?? null,
        manifestSha256: checked.receipt?.manifestSha256 ?? null,
        artifactCount: checked.receipt?.artifactCount ?? 0,
        findings: checked.findings,
      };
    });
    const invalidCount = packages.filter((entry) => !entry.ok).length;
    console.log(JSON.stringify({
      schema: FEATURE_PACKAGE_INSPECT_SCHEMA,
      ok: invalidCount === 0,
      packageCount: packages.length,
      invalidCount,
      packages,
      legacy: inventory.legacy,
      unknown: inventory.unknown,
    }, null, 2));
    return invalidCount === 0 ? 0 : 2;
  }

  if (flags.manifest === undefined) {
    return refuseFeaturePackageRead(sub, 'argument "--manifest <repo-relative-path>" is required');
  }
  const manifest = featurePackageReadRelative(root, flags.manifest);
  if (manifest === null) {
    return refuseFeaturePackageRead(sub, `argument "--manifest" must be a canonical path inside --root: ${flags.manifest}`);
  }

  if (sub === "feature-package-status") {
    const checked = validateFeaturePackage(root, manifest);
    if (checked.receipt === null) {
      return refuseFeaturePackageRead(sub, `argument "--manifest" names an unreadable or malformed manifest: ${manifest} (${checked.findings.join("; ")})`);
    }
    let value = null;
    try { value = JSON.parse(readFileSync(join(root, checked.receipt.manifest), "utf8")); }
    catch { return refuseFeaturePackageRead(sub, `argument "--manifest" names an unreadable or malformed manifest: ${manifest}`); }
    console.log(JSON.stringify({
      schema: FEATURE_PACKAGE_STATUS_SCHEMA,
      ok: checked.ok,
      manifest: checked.receipt.manifest,
      featureId: checked.receipt.featureId,
      state: checked.receipt.state,
      candidate: checked.receipt.candidate,
      manifestSha256: checked.receipt.manifestSha256,
      artifactCount: checked.receipt.artifactCount,
      artifacts: (Array.isArray(value?.artifacts) ? value.artifacts : []).map(featurePackageReadArtifactView),
      receipt: checked.receipt,
      findings: checked.findings,
    }, null, 2));
    return checked.ok ? 0 : 2;
  }

  const nextState = flags["next-state"];
  if (existsSync(join(root, manifest))) {
    if (nextState === undefined) {
      return refuseFeaturePackageRead(sub, 'argument "--next-state <state>" is required for an existing manifest');
    }
    if (flags.proposal !== undefined) {
      return refuseFeaturePackageRead(sub, `argument "--proposal" applies only to an absent manifest, and ${manifest} exists`);
    }
    const plan = planFeaturePackageTransition(root, manifest, nextState, { head: featurePackageHead(root), activeFeatureId: featurePackageActiveFeatureId(root), correctionRoundFeatureId: featurePackageCorrectionFeatureId(root) });
    // A previewed transition prints the digest `feature-package-apply --plan-sha256` expects (the digest of the plan object itself,
    // computed before this field is added), so a consumer does not have to re-derive it.
    // C30J-J1: an invalid current package names its route instead of leaving the reader with findings only.
    const writer = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
    const routed = plan.status === "rejected" && plan.reason === "invalid-current-package"
      ? { ...plan, nextAction: `read the findings with: node ${writer} feature-package-status --root ${root} --manifest ${manifest}; a stale digest of a MUTABLE-class artifact is repaired with: node ${writer} feature-package-rebind-mutable --root ${root} --manifest ${manifest}; a drifted Result entry is moved by the reconcile route: node ${writer} feature-package-reconcile --root ${root} --manifest ${manifest} --plan-sha256 <digest printed by the bootstrap plan (plan-start) as reconcileCommand> (the PO signs only when the plan changes more than the Result entry; its signatureCommand is printed beside it); an immutable artifact whose bytes changed is never rebound: the package is superseded by the PO instead` }
      : plan;
    console.log(JSON.stringify(plan.status === "preview" ? { ...plan, planSha256: sha256CanonicalJson(plan) } : routed, null, 2));
    return plan.status === "preview" || plan.status === "noop" ? 0 : 2;
  }
  if (flags.proposal === undefined) {
    return refuseFeaturePackageRead(sub, `argument "--proposal <repo-relative-path>" is required because ${manifest} is absent; the bootstrap preview validates the proposed manifest bytes in memory and creates nothing`);
  }
  const proposalPath = featurePackageReadRelative(root, flags.proposal);
  if (proposalPath === null) {
    return refuseFeaturePackageRead(sub, `argument "--proposal" must be a canonical path inside --root: ${flags.proposal}`);
  }
  try {
    const stat = lstatSync(join(root, proposalPath));
    if (!stat.isFile() || stat.isSymbolicLink()) {
      return refuseFeaturePackageRead(sub, `argument "--proposal" must name a regular non-symlink file: ${proposalPath}`);
    }
  } catch { return refuseFeaturePackageRead(sub, `argument "--proposal" names an unreadable file: ${proposalPath}`); }
  let manifestBytes = null;
  try { manifestBytes = readFileSync(join(root, proposalPath), "utf8"); }
  catch { return refuseFeaturePackageRead(sub, `argument "--proposal" names an unreadable file: ${proposalPath}`); }
  const plan = planFeaturePackageBootstrap(root, manifest, { manifestBytes, targetState: nextState ?? "draft" });
  console.log(JSON.stringify(plan, null, 2));
  return plan.status === "bootstrap-preview" ? 0 : 2;
}

// ---- PHX-0A-WRITE: the transactional half of the #22 lifecycle writer family (P-AC-08) ----
/**
 * `feature-package-apply` / `feature-package-recover`.
 *
 * Neither subcommand re-derives a package rule: every verdict below still comes from
 * `planFeaturePackageTransition` / `planFeaturePackageBootstrap` / `validateFeaturePackage`
 * in `../lib/feature-package-topology.mjs`. This layer only (a) refuses fail-closed unless
 * the caller's `--plan-sha256` matches a FRESH recompute of that exact preview object, (b)
 * mechanically turns the planner's non-mutating verdict into the one deterministic byte
 * sequence it implies (either the exact bootstrap proposal bytes, or the current manifest
 * with only its `state` field replaced), and (c) commits that write as a transaction: a
 * private, HMAC-authenticated recovery journal (mirroring `continuity-result-bootstrap-*`'s
 * git-common-dir journal, never inside the working tree) is published BEFORE the manifest
 * bytes are touched and is retained -- never deleted -- on every failure path; only a
 * confirmed post-write readback (byte-for-byte plus a fresh `validateFeaturePackage` pass)
 * retires it. `feature-package-recover` only ever reads that journal back; it never writes.
 *
 * Routed ahead of `readState()`, like the read-only three: this family's authority is the
 * `--root` repository's own topology and its own private journal, never the operator's
 * local state file.
 *
 * `feature-package-reconcile` (PHX-WP-GATE, P-AC-08) is a THIRD, separate write
 * subcommand added alongside these two: it shares this exact journal (a `kind: "reconcile"`
 * record, retained/retired/recovered by the SAME helpers below and by the unmodified
 * `feature-package-recover`), the same writer lock, and the same digest-bound-preview /
 * write / readback shape -- but it is additionally PO-bound (a caller-injected approval
 * check, bound to the exact candidate and the plan digest) because a reconcile changes
 * authority-bearing artifact digests, which the other two kinds never do. It is the one
 * write kind that reads Continuity State (never the operator's local file in general --
 * only the `--root` repository's OWN `authority.result` binding, and only to satisfy the
 * Result fence precondition on the plan itself).
 */
export const FEATURE_PACKAGE_WRITE_SUBCOMMANDS = new Set(["feature-package-apply", "feature-package-reconcile", "feature-package-recover"]);

// PHX-WP-PAC08-RECONCILE-APPROVAL: widened to admit the PO-bound approval transport
// (--by/--proof-request/--proof-authority/--proof) as OPTIONAL flags at this parse
// stage. Whether a given flag is actually REQUIRED depends on the resolved approval
// mode (chat vs. signature, ADR-0056's 2026-08-11 Follow-up) and is enforced inside
// `defaultFeaturePackageReconcileApproval`, not here -- refusing an unknown flag here
// would make the approval flags unreachable before the check that needs them ever runs.
const FEATURE_PACKAGE_RECONCILE_FLAGS = new Set(["root", "manifest", "plan-sha256", "by", "proof-request", "proof-authority", "proof"]);

/**
 * Re-derives the reconcile plan FRESH against current on-disk reality AND the CURRENT
 * Continuity State binding (closing the TOCTOU window the earlier preview leaves open --
 * exactly what DoD 3 requires: "recomputes the preview fresh and refuses on drift"), and
 * turns it into a postimage IFF the re-derived plan still matches the digest the caller's
 * preview bound. Deliberately a SEPARATE function from `computeFeaturePackagePostimage`
 * rather than a third branch inside it: `feature-package-apply`'s transition/bootstrap
 * paths are left byte-for-byte untouched.
 */
function computeFeaturePackageReconcilePostimage(root, manifest, planSha256, resultAuthority) {
  const rebuilt = planFeaturePackageReconcile(root, manifest, resultAuthority);
  if (rebuilt.status !== "reconcile-preview" || sha256CanonicalJson(rebuilt) !== planSha256) {
    return { ok: false, code: "FTP-RECONCILE-DRIFT" };
  }
  const preFile = physicalRebindFile(root, manifest);
  if (preFile === null) return { ok: false, code: "FTP-RECONCILE-IDENTITY" };
  const postBytes = Buffer.from(`${JSON.stringify(rebuilt.postimage, null, 2)}\n`, "utf8");
  const postSha256 = sha256Bytes(postBytes);
  const mode = Number(preFile.identity.mode) & 0o777;
  return { ok: true, preSha256: preFile.sha256, postBytes, postSha256, mode, changes: rebuilt.changes };
}

function runSignedLegacyResultRepair(root, manifest, planSha256, lock, deps) {
  const privateState = loadBootstrapJournal(root, deps);
  if (!privateState.ok || privateState.journal !== null) return { ok: false, code: "FTP-LEGACY-BOOTSTRAP-JOURNAL-PENDING" };
  const loaded = loadLegacyResultRepairJournal(privateState.paths, privateState.key, deps);
  if (!loaded.ok) return { ok: false, code: "FTP-LEGACY-REPAIR-JOURNAL" };
  const repairing = loaded.record;
  if (repairing !== null && repairing.planSha256 !== planSha256) return { ok: false, code: "FTP-LEGACY-REPAIR-PLAN-DRIFT" };
  const current = readStateRaw(root);
  if (current.status !== "ok") return { ok: false, code: "FTP-LEGACY-STATE" };
  const state = current.state;
  const prd = physicalRebindFile(root, state?.continuity?.authority?.prd?.path);
  const spec = physicalRebindFile(root, state?.continuity?.authority?.spec?.path);
  const observed = physicalRebindFile(root, state?.continuity?.authority?.result?.path);
  if (prd === null || spec === null || observed === null || prd.sha256 !== state.continuity.authority.prd.sha256
    || spec.sha256 !== state.continuity.authority.spec.sha256 || observed.path !== resultBootstrapPath(root, prd.path))
    return { ok: false, code: "FTP-LEGACY-AUTHORITY" };
  const registration = legacyResultPackage(root, state, prd, spec, observed);
  const bytes = registration === null ? null : legacyResultRepairObservation(observed, registration.historicalSha256);
  if (bytes === null || registration.path !== manifest) return { ok: false, code: "FTP-LEGACY-PREFIX" };
  let oldStateSha256, newStateSha256, updatedAt, nextState = null;
  const currentSha = sha256Bytes(current.raw);
  if (repairing === null) {
    const preview = planLegacyResultRepair(root, state, manifest);
    if (preview === null || sha256CanonicalJson(preview) !== planSha256 || !bytes.isOld)
      return { ok: false, code: "FTP-LEGACY-PLAN-DRIFT" };
    oldStateSha256 = currentSha;
    updatedAt = deps.now();
    nextState = resultBootstrapNextState(state, { path: observed.path, sha256: bytes.newSha256 }, updatedAt);
    if (!validateContinuityState(nextState.continuity, state.activeFeature.id).ok)
      return { ok: false, code: "FTP-LEGACY-POSTSTATE" };
    newStateSha256 = sha256Bytes(Buffer.from(JSON.stringify(nextState, null, 2) + "\n", "utf8"));
    const core = { schema: LEGACY_RESULT_REPAIR_SCHEMA, planSha256, oldStateSha256, newStateSha256,
      oldResultSha256: bytes.oldSha256, newResultSha256: bytes.newSha256,
      manifestSha256: registration.sha256, updatedAt };
    if (privateState.key === null || privateState.key.byteLength !== 32
      || !publishLegacyResultRepairJournal(privateState.paths, privateState.key, core))
      return { ok: false, code: "FTP-LEGACY-REPAIR-PREPARE" };
  } else {
    ({ oldStateSha256, newStateSha256, updatedAt } = repairing);
    if (repairing.oldResultSha256 !== bytes.oldSha256 || repairing.newResultSha256 !== bytes.newSha256
      || repairing.manifestSha256 !== registration.sha256) return { ok: false, code: "FTP-LEGACY-REPAIR-DRIFT" };
    if (currentSha === oldStateSha256) {
      if (state.continuity.authority.result?.path !== observed.path || state.continuity.authority.result.sha256 !== bytes.oldSha256)
        return { ok: false, code: "FTP-LEGACY-STATE-BINDING" };
      nextState = resultBootstrapNextState(state, { path: observed.path, sha256: bytes.newSha256 }, updatedAt);
      if (sha256Bytes(Buffer.from(JSON.stringify(nextState, null, 2) + "\n", "utf8")) !== newStateSha256)
        return { ok: false, code: "FTP-LEGACY-REPAIR-POSTSTATE" };
    } else if (currentSha !== newStateSha256 || state.continuity.authority.result?.path !== observed.path
      || state.continuity.authority.result.sha256 !== bytes.newSha256)
      return { ok: false, code: "FTP-LEGACY-STATE-DRIFT" };
  }
  if (deps.afterLegacyResultRepairJournal?.() === false) return { ok: false, code: "FTP-LEGACY-INTERRUPTED-JOURNAL" };
  if (bytes.isOld && !psFacadeOps.atomicRepairLegacyResult({ ...observed, root: realpathSync(resolve(root)), parent: dirname(observed.absolute) }, bytes.oldBytes, bytes.newBytes, lock, deps).ok)
    return { ok: false, code: "FTP-LEGACY-RESULT-WRITE" };
  const resultReadback = physicalRebindFile(root, observed.path);
  if (resultReadback === null || !resultReadback.bytes.equals(bytes.newBytes)) return { ok: false, code: "FTP-LEGACY-RESULT-READBACK" };
  if (deps.afterLegacyResultRepairResult?.() === false) return { ok: false, code: "FTP-LEGACY-INTERRUPTED-RESULT" };
  if (nextState !== null && !psFacadeOps.atomicWriteContinuityState(root, nextState, lock, deps).ok)
    return { ok: false, code: "FTP-LEGACY-STATE-WRITE" };
  const persisted = readStateRaw(root);
  if (persisted.status !== "ok" || sha256Bytes(persisted.raw) !== newStateSha256
    || persisted.state.continuity.authority.result?.sha256 !== bytes.newSha256)
    return { ok: false, code: "FTP-LEGACY-STATE-READBACK" };
  if (deps.afterLegacyResultRepairState?.() === false) return { ok: false, code: "FTP-LEGACY-INTERRUPTED-STATE" };
  if (!retireLegacyResultRepairJournal(privateState.paths)) return { ok: false, code: "FTP-LEGACY-REPAIR-RETIRE" };
  return { ok: true, receipt: { schema: FEATURE_PACKAGE_RECONCILE_SCHEMA, status: "legacy-repaired", manifest,
    planSha256, result: persisted.state.continuity.authority.result,
    completion: resultBootstrapCompletion(root, persisted.state, registration, deps) } };
}

/**
 * `feature-package-reconcile` -- the third plan kind's transactional half (PHX-WP-GATE,
 * P-AC-08). Consumes `planFeaturePackageReconcile` under the identical `--plan-sha256`
 * preview-digest binding `feature-package-apply` uses, is additionally PO-bound (a
 * caller-injected `deps.featurePackageReconcileApproval` proof check, bound to the exact
 * observed candidate and the plan digest -- the same shape `continuity-authority-
 * revision-apply` uses for `deps.authorityRevisionApproval`), and reuses the SAME private
 * journal, writer lock, and readback-before-retirement machinery `feature-package-apply`
 * already uses (a `kind: "reconcile"` record; `feature-package-recover` reads it back
 * unmodified). A reconcile without a valid bound decision fails closed and writes nothing.
 */
function runFeaturePackageReconcileCommand(argv, deps) {
  const sub = "feature-package-reconcile";
  const parsed = parseFeaturePackageReadFlags(argv, FEATURE_PACKAGE_RECONCILE_FLAGS);
  if (!parsed.ok) return refuseFeaturePackageRead(sub, parsed.error);
  const flags = parsed.value;
  if (flags.root === undefined) return refuseFeaturePackageRead(sub, 'argument "--root <dir>" is required');
  const root = resolve(flags.root);
  let rootStat = null;
  try { rootStat = statSync(root); } catch { rootStat = null; }
  if (rootStat === null || !rootStat.isDirectory()) {
    return refuseFeaturePackageRead(sub, `argument "--root" does not name a readable directory: ${flags.root}`);
  }
  if (flags.manifest === undefined) return refuseFeaturePackageRead(sub, 'argument "--manifest <repo-relative-path>" is required');
  const manifest = featurePackageReadRelative(root, flags.manifest);
  if (manifest === null) return refuseFeaturePackageRead(sub, `argument "--manifest" must be a canonical path inside --root: ${flags.manifest}`);
  if (!SHA256_RE.test(flags["plan-sha256"] ?? "")) {
    return refuseFeaturePackageRead(sub, 'argument "--plan-sha256 <sha256>" is required and must be a sha256 hex digest');
  }
  const planSha256 = flags["plan-sha256"];

  const lock = acquireContinuityLock(root, FEATURE_PACKAGE_APPLY_LOCK_TOKEN, deps);
  if (!lock.ok) return refuseFeaturePackageRead(sub, `writer lock unavailable (${lock.code})`);
  try {
    const stateNow = (deps.readStateRaw ?? readStateRaw)(root);
    const resultAuthority = stateNow.status === "ok" ? (stateNow.state?.continuity?.authority?.result ?? null) : null;
    const ordinaryPlan = planFeaturePackageReconcile(root, manifest, resultAuthority);
    const bootstrapPaths = resultBootstrapPrivatePaths(root, deps);
    const repairPending = bootstrapPaths !== null && existsSync(bootstrapPaths.repairJournal);
    const needsLegacy = repairPending || ordinaryPlan.status === "rejected" && ordinaryPlan.reason === "reconcile-result-metadata-only";
    const bootstrap = needsLegacy ? loadBootstrapJournal(root, deps) : { ok: true, journal: null };
    const repairing = needsLegacy && bootstrap.ok ? loadLegacyResultRepairJournal(bootstrap.paths, bootstrap.key, deps) : { ok: true, record: null };
    if (!bootstrap.ok || !repairing.ok) return refuseFeaturePackageRead(sub, "legacy Result repair journal is unreadable or tampered; zero mutation");
    if (repairing.record !== null) {
      if (repairing.record.planSha256 !== planSha256) return refuseFeaturePackageRead(sub, "legacy Result repair plan digest conflicts with pending journal; zero mutation");
      const resumed = runSignedLegacyResultRepair(root, manifest, planSha256, lock, deps);
      if (!resumed.ok) return refuseFeaturePackageRead(sub, `legacy Result repair recovery refused (${resumed.code}); journal retained`);
      console.log(JSON.stringify(resumed.receipt, null, 2)); return 0;
    }
    const legacyPlan = ordinaryPlan.status === "rejected" && ordinaryPlan.reason === "reconcile-result-metadata-only" && stateNow.status === "ok"
      ? planLegacyResultRepair(root, stateNow.state, manifest) : null;
    const plan = legacyPlan ?? ordinaryPlan;
    if (bootstrap.journal !== null && legacyPlan !== null) return refuseFeaturePackageRead(sub, "legacy bootstrap journal is pending; replay its original bootstrap action before signed repair");
    if (legacyPlan !== null && (bootstrap.key === null || bootstrap.key.byteLength !== 32))
      return refuseFeaturePackageRead(sub, "legacy bootstrap journal key is unavailable or unsafe; zero approval consumption and zero artifact mutation");
    if (!(plan.status === "reconcile-preview" || plan.status === "legacy-repair-preview") || sha256CanonicalJson(plan) !== planSha256) {
      return refuseFeaturePackageRead(sub, `argument "--plan-sha256" does not match the freshly recomputed reconcile preview digest for ${manifest}; the manifest, an artifact, or the Continuity State Result binding drifted since the preview was taken`);
    }

    // D3: the files the signed apply owns, so the one commit capability can be bound to exactly them. The read-only
    // precheck runs BEFORE the proof is consumed: a condition that would later make arming impossible (a foreign staged
    // path) refuses here with zero mutation and the command that clears it, instead of after the signature is spent.
    const commitFiles = (sha256For) => [{ path: manifest, sha256: sha256For(null) }, ...plan.changes.map((change) => ({ path: change.path, sha256: sha256For(change) }))];
    try {
      armReconcileCommitCapability({ rootDir: root, pluginRoot: PLUGIN_ROOT, files: commitFiles(() => null), dryRun: true });
    } catch (error) {
      if (typeof error?.code === "string" && error.code.startsWith("HGO-RC-")) {
        return refuseFeaturePackageRead(sub, `${error.code}: ${error.message}; zero mutation, the signed proof is not consumed`);
      }
    }

    if (typeof deps.featurePackageReconcileApproval !== "function") {
      return refuseFeaturePackageRead(sub, "PO-bound approval is unavailable (FTP-RECONCILE-APPROVAL-UNAVAILABLE); zero mutation");
    }
    const observedCandidate = (deps.gitCandidate ?? defaultGitCandidate)(root);
    if (!observedCandidate.ok) {
      return refuseFeaturePackageRead(sub, "the current candidate identity is unavailable (FTP-RECONCILE-CANDIDATE-UNAVAILABLE); zero mutation");
    }
    // `holderLock`/`holderRoot` let the approval closure recognize and reuse the
    // exclusive lock THIS call already holds on `root`, rather than acquiring a second,
    // colliding one on the same resolved path when the approving governing session's own
    // `dir` happens to coincide with `root` (PHX-WP-PAC08-LOCK-REENTRANCY, closing Critic
    // finding F1). It is inert for every other caller/topology: an injected test double
    // that destructures only `{ manifest, planSha256, candidate }` never sees it, and
    // `defaultFeaturePackageReconcileApproval` only acts on it when the resolved lock
    // paths actually match.
    const approvalCheck = deps.featurePackageReconcileApproval({
      repoRoot: root,
      schema: FEATURE_PACKAGE_RECONCILE_APPROVAL_SCHEMA,
      manifest,
      planSha256,
      candidate: { commit: observedCandidate.commit, tree: observedCandidate.tree },
      holderLock: lock,
      holderRoot: root,
      // G20-38: computed here from the freshly recomputed plan, never read from the caller. A test double that destructures
      // only the older fields never sees it; the default closure offers the agent route only when this is true.
      agentRunnable: reconcilePlanIsResultOnly(plan),
    });
    if (!approvalCheck?.ok) {
      // F3 (Critic pac08-fb-critic-review-5420c5e7.md): a replayed proof already verified
      // and was already consumed -- the generic "not confirmed for this exact candidate and
      // plan digest" text is false for this one cause. Every other refusal code keeps the
      // existing generic message unchanged (RGk/RGl/RGm depend on it).
      const message = approvalCheck?.code === "CRITICAL-PROOF-REPLAY"
        ? "external proof was already consumed (CRITICAL-PROOF-REPLAY); zero mutation"
        : "PO-bound approval was not confirmed for this exact candidate and plan digest (FTP-RECONCILE-APPROVAL-REJECTED); zero mutation";
      return refuseFeaturePackageRead(sub, message);
    }

    if (legacyPlan !== null) {
      const repaired = runSignedLegacyResultRepair(root, manifest, planSha256, lock, deps);
      if (!repaired.ok) return refuseFeaturePackageRead(sub, `legacy Result repair refused (${repaired.code}); journal retained if prepared`);
      console.log(JSON.stringify(repaired.receipt, null, 2)); return 0;
    }

    const pending = loadFeaturePackageApplyJournal(root, deps);
    if (!pending.ok) return refuseFeaturePackageRead(sub, `a prior recovery journal is unreadable or tampered (${pending.code}); run feature-package-recover`);
    if (pending.journal !== null) {
      return refuseFeaturePackageRead(sub, `a recovery journal is already pending for ${pending.journal.manifestPath}; run feature-package-recover before retrying. Zero new mutation; recovery journal retained`);
    }

    const postimage = computeFeaturePackageReconcilePostimage(root, manifest, planSha256, resultAuthority);
    if (!postimage.ok) return refuseFeaturePackageRead(sub, `the preimage drifted since the preview was recomputed (${postimage.code}); zero mutation`);

    const published = publishFeaturePackageApplyJournal(root, {
      planSha256, manifestPath: manifest, kind: "reconcile",
      preSha256: postimage.preSha256, postSha256: postimage.postSha256,
      postBytes: postimage.postBytes, mode: postimage.mode,
    }, deps);
    if (!published) return refuseFeaturePackageRead(sub, "journal prepare failed; zero mutation");
    if (deps.afterFeaturePackageReconcileJournal?.() === false) {
      return refuseFeaturePackageRead(sub, "interrupted after journal preparation; recovery journal retained");
    }

    const target = join(root, manifest);
    const replace = deps.replaceFeaturePackageApplyFdContents ?? ((fd, bytes) => { ftruncateSync(fd, 0); let offset = 0; while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset, offset); fsyncSync(fd); });
    const rename = deps.renameFeaturePackageApply ?? renameSync;
    const sync = deps.syncFeaturePackageApplyDirectory ?? syncDirectory;
    const written = writeRebindFile(target, postimage.postBytes, postimage.mode, lock.ownerNonce, replace, rename, sync);
    if (!written.ok) return refuseFeaturePackageRead(sub, `manifest write failed (${written.code}); recovery journal retained`);
    if (deps.afterFeaturePackageReconcileWrite?.() === false) {
      return refuseFeaturePackageRead(sub, "interrupted after manifest write; recovery journal retained");
    }

    const observed = physicalRebindFile(root, manifest);
    if (observed === null || observed.sha256 !== postimage.postSha256 || !observed.bytes.equals(postimage.postBytes)) {
      return refuseFeaturePackageRead(sub, "postimage readback did not match the predicted digest; recovery journal retained");
    }
    const revalidated = validateFeaturePackage(root, manifest);
    if (!revalidated.ok) {
      return refuseFeaturePackageRead(sub, `postimage failed package validation (${revalidated.findings.join("; ")}); recovery journal retained`);
    }

    const paths = featurePackageApplyPrivatePaths(root, deps);
    if (!retireFeaturePackageApplyJournal(paths)) {
      return refuseFeaturePackageRead(sub, "journal retirement is unresolved; recovery journal retained");
    }

    // D3: deposit the ONE commit capability for exactly the files this signed apply owns (manifest and any Result bytes
    // it ratifies), so their commit needs no second signature. A refusal keeps the reconcile applied and exits 3 with the
    // typed code and the heal command; any other fault only means the hook falls back to its own commit-scoped course.
    // The writer lock file is untracked dirt while it is held; the capability binds the repository observation (status
    // included) that the later commit will see, so the lock is released first (the release in `finally` is idempotent).
    psFacadeOps.releaseContinuityLock(lock);
    let commitCapability; let exit = 0;
    try {
      const armed = armReconcileCommitCapability({
        rootDir: root, pluginRoot: PLUGIN_ROOT, reconcilePlanSha256: planSha256,
        approval: { mode: approvalCheck.mode, proofSha256: approvalCheck.proofSha256 },
        files: commitFiles((change) => change === null ? postimage.postSha256 : change.to),
      });
      commitCapability = armed.status === "armed"
        ? { status: "armed", paths: armed.paths, protectedPaths: armed.protectedPaths, expiresAt: armed.expiresAt, nextAction: `commit exactly these files now, with no other change in between: node ${COMMIT_PIPELINE_OWNED_SCRIPT} --root ${root} --agent (one commit; it expires at ${armed.expiresAt} and with any HEAD or tree change)` }
        : { status: "not-needed", reason: armed.reason, nextAction: `commit the reconcile files with: node ${COMMIT_PIPELINE_OWNED_SCRIPT} --root ${root} --agent` };
    } catch (error) {
      const typed = typeof error?.code === "string" && error.code.startsWith("HGO-RC-");
      const heal = typeof error?.heal === "string" ? error.heal : `commit with: node ${COMMIT_PIPELINE_OWNED_SCRIPT} --root ${root} --agent (the pre-commit hook then names its own commit-scoped signing course)`;
      commitCapability = { status: typed ? "refused" : "unavailable", code: typed ? error.code : (error?.code ?? "HGO-RC-UNAVAILABLE"), heal };
      if (typed) { exit = 3; console.error(`Error: ${sub} applied, but the commit capability was not armed (${commitCapability.code}); heal: ${heal}.`); }
    }
    console.log(JSON.stringify({
      schema: FEATURE_PACKAGE_RECONCILE_SCHEMA,
      status: "applied",
      kind: "reconcile",
      manifest,
      changes: postimage.changes,
      planSha256,
      manifestSha256: postimage.postSha256,
      // G20-38: an agent-run result-only reconcile says on its face that no PO proof backed it.
      ...(approvalCheck.agentRun === true ? { approval: { basis: AGENT_RESULT_ONLY_RECONCILE_BASIS, poProof: false } } : {}),
      commitCapability,
    }, null, 2));
    return exit;
  } finally { psFacadeOps.releaseContinuityLock(lock); }
}

/** Read-only diagnosis of any retained journal. Never writes; never retires. */
function runFeaturePackageRecoverCommand(argv, deps) {
  const sub = "feature-package-recover";
  const parsed = parseFeaturePackageReadFlags(argv, new Set(["root"]));
  if (!parsed.ok) return refuseFeaturePackageRead(sub, parsed.error);
  if (parsed.value.root === undefined) return refuseFeaturePackageRead(sub, 'argument "--root <dir>" is required');
  const root = resolve(parsed.value.root);
  let rootStat = null;
  try { rootStat = statSync(root); } catch { rootStat = null; }
  if (rootStat === null || !rootStat.isDirectory()) {
    return refuseFeaturePackageRead(sub, `argument "--root" does not name a readable directory: ${parsed.value.root}`);
  }
  const loaded = loadFeaturePackageApplyJournal(root, deps);
  if (!loaded.ok) return refuseFeaturePackageRead(sub, `a retained journal is unreadable or tampered (${loaded.code}); manual repository inspection is required`);
  if (loaded.journal === null) {
    console.log(JSON.stringify({ schema: FEATURE_PACKAGE_RECOVER_SCHEMA, status: "clean", retained: false }, null, 2));
    return 0;
  }
  const journal = loaded.journal;
  const observed = physicalRebindFile(root, journal.manifestPath);
  const observedSha256 = observed === null ? null : observed.sha256;
  const diagnosis = observedSha256 === journal.postSha256
    ? "applied-pending-retirement"
    : observedSha256 === journal.preSha256
      ? "not-yet-applied"
      : "diverged";
  console.log(JSON.stringify({
    schema: FEATURE_PACKAGE_RECOVER_SCHEMA,
    status: "retained",
    transaction: {
      planSha256: journal.planSha256,
      manifest: journal.manifestPath,
      kind: journal.kind,
      expectedPreSha256: journal.preSha256,
      expectedPostSha256: journal.postSha256,
    },
    observed: { present: observed !== null, sha256: observedSha256 },
    diagnosis,
  }, null, 2));
  return 2;
}

/**
 * Default `deps.featurePackageReconcileApproval` for a real operator invocation -- no
 * test-injected override present (PHX-WP-PAC08-RECONCILE-APPROVAL). Mirrors
 * `approve-push`'s PO-bound proof-check shape (ADR-0056's 2026-08-11 Follow-up:
 * `gates.reconcile_approval`, identical fail-closed rules), but reads from the
 * GOVERNING SESSION's own local pipeline-state.json (`dir = deps.dir ?? projectDir()`)
 * -- never from `--root`, which names the repository being reconciled, not the approving
 * operator's own session (ADR-0056: "read from the governing session, not from the
 * pushed repository").
 *
 * `argv` is re-parsed here (idempotent/pure, safe to call twice -- the reconcile command
 * already parsed it once to reach this point) only to recover the `--by`/`--proof-*`
 * flags; the fixed `{repoRoot, schema, manifest, planSha256, candidate}` call shape
 * `runFeaturePackageReconcileCommand` already uses to invoke this closure is untouched,
 * so an existing or future test injection of `deps.featurePackageReconcileApproval` keeps
 * working unmodified.
 *
 * PHX-WP-PAC08-APPROVAL-LEDGER (closing Critic finding F-B): once `verifyCriticalHumanProof`
 * returns `ok:true`, this closure ALSO persists a durable attribution record --
 * `featurePackageReconcileApproval.lastApproved` -- into the governing `dir`'s own state, and
 * refuses (`CRITICAL-PROOF-REPLAY`, zero mutation) a `proofSha256` already present in the
 * SAME `criticalProofConsumption` ledger `approve-push` writes (shared, not kind-restricted).
 * The proof is consumed HERE, at verification time -- before the caller publishes the journal
 * or touches the manifest -- a deliberate fail-closed choice: a proof that verifies but is
 * followed by an unrelated later failure is still burned, and a retry needs a fresh proof.
 *
 * PHX-WP-PAC08-LOCK-REENTRANCY (closing Critic finding F1): `dir` (this closure's own
 * governing-session directory, `deps.dir ?? projectDir()`) can resolve to the exact same
 * directory as `holderRoot` -- the mandated Phoenix self-governance topology, where this
 * repository reconciles its own manifest from within its own governing session. In that
 * case the write below (via `writeState`) would try to acquire a SECOND exclusive
 * continuity lock on the identical resolved path `runFeaturePackageReconcileCommand`
 * already holds via `holderLock` across its whole body, colliding with itself
 * (PS-CONTINUITY-LOCKED) every time. Reusing the caller's already-held lock instead of
 * acquiring a new one is safe precisely because it is the SAME writer, still inside the
 * SAME critical section that already excluded every other writer (in-process or
 * cross-process) from this exact path -- not a new contender admitted past the lock. This
 * is a narrow, explicit hand-off (only from this one call site, only when the resolved
 * paths genuinely match) rather than a generic "same process already holds this path"
 * rule: a genuinely separate contender (e.g. a different token, not handed the lock
 * explicitly) still goes through the normal file-based `acquireContinuityLock` and is
 * still correctly refused -- see PS44Vc, which this design deliberately leaves intact.
 */
export function defaultFeaturePackageReconcileApproval(argv, deps) {
  return ({ manifest, planSha256, candidate, holderLock, holderRoot, agentRunnable = false }) => {
    const dir = deps.dir ?? projectDir();
    const kind = "feature-package-reconcile";
    const parsedArgv = parseFeaturePackageReadFlags(argv, FEATURE_PACKAGE_RECONCILE_FLAGS);
    const flags = parsedArgv.ok ? parsedArgv.value : {};
    // G20-38 (PO decision 2026-11-07, "Agent bei unveraendertem Paket"): when the recomputed plan moves only the Result entry the
    // approved package is unchanged, and a call that carries no attribution and no proof flag is the agent's own run. It records an
    // agent-run, result-only reconcile in the same private ledger, labelled on its face as carrying no PO proof the way a waived proof
    // is, and never as a PO approval. A caller that DOES pass --by or any proof flag keeps the PO-bound route below exactly as before.
    if (agentRunnable === true && [flags.by, flags["proof-request"], flags["proof-authority"], flags.proof].every(isBlank)) {
      const agentNow = (deps.now ?? (() => new Date().toISOString()))();
      const agentCommon = resolveCriticalApprovalCommonDir(dir);
      if (agentCommon === null) return { ok: false, code: "CRITICAL-APPROVAL-STORE-UNAVAILABLE" };
      const agentStored = writeCriticalApproval({ gitCommonDir: agentCommon, kind, consumedAt: agentNow, approval: {
        approvedBy: "agent", approvedAt: agentNow, forCommit: candidate.commit, criticalProof: null,
        criticalProofWaiver: { mode: AGENT_RESULT_ONLY_RECONCILE_BASIS, kind, planSha256, manifest },
      } });
      if (!agentStored.ok) return { ok: false, code: agentStored.code };
      return { ok: true, mode: "agent", proofSha256: null, agentRun: true };
    }
    const configured = criticalProofWaiverFor(dir, kind);
    if (configured.code !== null && configured.code !== undefined) return { ok: false, code: configured.code };
    const waived = configured.waived === true;
    // Mode-appropriate flag presence, the same shape `approve-push` enforces via
    // `parseExactFlags` there (chat needs only the attribution flag; signature needs the
    // full detached-proof transport too). Enforced here instead of at the earlier parse
    // stage because that parse is deliberately permissive across both modes (BLOCKER 1).
    if (isBlank(flags.by)) return { ok: false, code: "CRITICAL-PROOF-FLAGS-BY-REQUIRED" };
    if (!waived && (isBlank(flags["proof-request"]) || isBlank(flags["proof-authority"]) || isBlank(flags.proof))) {
      return { ok: false, code: "CRITICAL-PROOF-FLAGS-PROOF-REQUIRED" };
    }
    const stateResult = readState(dir);
    const state = stateResult.status === "ok" ? stateResult.state : { schema: SCHEMA_ID };
    const now = (deps.now ?? (() => new Date().toISOString()))();
    const verified = verifyCriticalHumanProof({
      dir, state, kind, candidate,
      subject: { manifest, planSha256, candidate },
      flags, now, required: true,
    });
    if (!verified.ok) return { ok: false, code: verified.code };
    // Consume-at-verify, mirroring `approve-push`'s own consumption-ledger/attribution
    // shape (~6554-6576 as of this writing): a malformed consumption array fails closed,
    // and a `proofSha256` already present in `criticalProofConsumption` (any `kind` -- the
    // array is not kind-restricted) is refused as a replay. Both checks run BEFORE the
    // write below, so a replayed proof causes zero mutation here and the caller never
    // reaches the journal/manifest write.
    const priorConsumption = state.criticalProofConsumption;
    if (priorConsumption !== undefined && (!Array.isArray(priorConsumption)
      || priorConsumption.some((entry) => !entry || typeof entry !== "object" || typeof entry.proofSha256 !== "string"))) {
      return { ok: false, code: "CRITICAL-PROOF-CONSUMPTION-INVALID" };
    }
    const consumed = Array.isArray(priorConsumption) ? priorConsumption : [];
    if (verified.proof !== null && consumed.some((entry) => entry.proofSha256 === verified.proof.proofSha256)) {
      return { ok: false, code: "CRITICAL-PROOF-REPLAY" };
    }
    // D206: and a proof consumed in the private store (by this command or by `approve-push`) is a replay too.
    const reconcileCommon = resolveCriticalApprovalCommonDir(dir);
    if (reconcileCommon === null) return { ok: false, code: "CRITICAL-APPROVAL-STORE-UNAVAILABLE" };
    if (verified.proof !== null && isCriticalProofConsumedPrivately(reconcileCommon, verified.proof.proofSha256)) {
      return { ok: false, code: "CRITICAL-PROOF-REPLAY" };
    }
    // The record states on its face what backed it, mirroring `approve-push`'s own
    // `approvalRecord` -- chat mode still binds `approvedBy`/`approvedAt`/`forCommit` even
    // though `criticalProof` is null, which is what closes F-B's "chat mode nothing is
    // commit-bound" half.
    const approvalRecord = { approvedBy: flags.by, approvedAt: now, forCommit: candidate.commit, criticalProof: verified.proof };
    if (verified.waived?.mode === "chat-attributed-unattested") {
      approvalRecord.humanApproval = chatAttributionRecord({ kind, by: flags.by });
    }
    if (verified.waived !== undefined) approvalRecord.criticalProofWaiver = verified.waived;
    // D206: the approval and the proof consumption go to the PRIVATE store under the git common
    // directory (lib/critical-action-authorization.mjs), not into the tracked state file -- the tree
    // stays clean. No state write happens here any more, so there is no second continuity lock to take
    // and the PHX-WP-PAC08-LOCK-REENTRANCY hand-off (`holderLock`/`holderRoot`) has nothing to carry;
    // the parameters stay in the call shape `runFeaturePackageReconcileCommand` already uses. The
    // consumption marker is claimed exclusively (`wx`), shared with `approve-push`'s consumption.
    void holderLock; void holderRoot;
    const stored = writeCriticalApproval({ gitCommonDir: reconcileCommon, kind, approval: approvalRecord, consumedAt: now });
    if (!stored.ok) return { ok: false, code: stored.code };
    // D3: what backed the approval travels to the commit capability's audit event (signature proof or chat attribution).
    return { ok: true, mode: verified.proof === null ? "chat" : "signature", proofSha256: verified.proof?.proofSha256 ?? null };
  };
}

// D190: record a PO acceptance of a failed Critic receipt whose open findings are ALL minor.
// The finding list is computed from the consumed Critic packet, never typed by the operator.
export function runApproveResidualAcceptance({ dir, rest, base, now, gitCandidate, deps }) {
  const kind = "accept-residual-critic-findings";
  const proofGiven = ["proof-request", "proof-authority", "proof"].filter((name) => rest.includes(`--${name}`));
  const names = [...(rest.includes("--root") ? ["root"] : []), ...(rest.includes("--by") ? ["by"] : []), "critic-packet", ...proofGiven, ...(rest.includes("--reason-class") ? ["reason-class"] : [])];
  const parsed = parseExactFlags(rest, new Set(names));
  const flags = parsed.value ?? {};
  const targetDir = !isBlank(flags.root) ? resolve(flags.root) : dir;
  const targetBase = !isBlank(flags.root) && resolve(flags.root) !== resolve(dir) ? (readState(targetDir).state ?? base) : base;
  const configured = criticalProofWaiverFor(targetDir, kind);
  if (configured.code !== null && configured.code !== undefined) {
    console.error(`Error: approve-residual-acceptance refused (${configured.code}).`);
    return 2;
  }
  const waived = configured.waived === true;
  const by = approverLabel(flags.by, deps);
  if (!parsed.ok || by === null || isBlank(flags["critic-packet"]) || (waived && proofGiven.length > 0)) {
    console.error("Error: approve-residual-acceptance requires --by and --critic-packet and, when critical proof is enabled, exactly --proof-request/--proof-authority/--proof.");
    return 2;
  }
  const proofFlagsGiven = ["proof-request", "proof-authority", "proof"].filter((name) => !isBlank(flags[name]));
  if (!waived && proofFlagsGiven.length > 0 && proofFlagsGiven.length < 3) {
    console.error("Error: approve-residual-acceptance refused (CRITICAL-PROOF-FLAGS-PROOF-REQUIRED).");
    return 2;
  }
  const common = (deps.gitCommonDir ?? defaultGitCommonDir)(targetDir);
  if (!common?.ok || typeof common.path !== "string") {
    console.error("Error: approve-residual-acceptance refused (git common directory unavailable).");
    return 2;
  }
  const controlRoot = join(common.path, "agent-pipeline", "critic-packets");
  const packetId = flags["critic-packet"];
  let receipt;
  let rawFindings;
  try {
    const consumed = (deps.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt)({ controlRoot, packetId });
    receipt = consumed.receipt;
    rawFindings = (deps.readOpenFindingsFn ?? (({ controlRoot: root, packetId: id }) => readConsumedCandidateResult({ controlRoot: root, packetId: id }).result.verdict.findings))({ controlRoot, packetId });
  } catch (error) {
    console.error(`Error: approve-residual-acceptance refused (${typeof error?.code === "string" ? error.code : "CRITIC-PACKET-UNREADABLE"}).`);
    return 2;
  }
  if (!receipt || !Array.isArray(rawFindings)) {
    console.error("Error: approve-residual-acceptance refused (CRITIC-PACKET-UNREADABLE).");
    return 2;
  }
  // N22: the acceptance is bound to the candidate the Critic reviewed, never to the checkout's current HEAD.
  const candidate = { commit: receipt.candidate?.commit, tree: receipt.candidate?.tree };
  if (typeof candidate.commit !== "string" || typeof candidate.tree !== "string") {
    console.error("Error: approve-residual-acceptance refused (CRITIC-PACKET-UNREADABLE).");
    return 2;
  }
  const reasonClass = flags["reason-class"];
  const subject = residualAcceptanceSubject({ receipt, findings: rawFindings, reasonClass });
  const { criticReceiptSha256, findings } = subject;
  const classRefusal = residualReasonClassRefusal(findings, reasonClass);
  if (classRefusal === "SEVERITY") {
    console.error(`Error: approve-residual-acceptance refused (RESIDUAL-PROOF-SEVERITY); only findings of the lowest severity (minor) can be accepted, a blocker never, and a major finding only when the acceptance names --reason-class ${RESIDUAL_REASON_CLASS} (a defect of past authorship that no commit can correct).`);
    return 2;
  }
  if (classRefusal === "CLASS") {
    console.error(`Error: approve-residual-acceptance refused (RESIDUAL-PROOF-CLASS); --reason-class takes exactly ${RESIDUAL_REASON_CLASS} and only for a list that contains a major finding.`);
    return 2;
  }
  const summaryLines = [
    "PO RESIDUAL CRITIC FINDINGS ACCEPTANCE -- these findings are accepted as residual:",
    `  candidate: ${candidate.commit}`,
    `  critic receipt: ${criticReceiptSha256}`,
    ...findings.map((finding) => `  ${finding.severity} ${finding.id}`),
    ...(reasonClass === undefined ? [] : [
      `  reason class: ${reasonClass}`,
      "  this acceptance includes a MAJOR finding that no commit can correct; it is not a Critic pass, and a blocker is never accepted.",
    ]),
  ];
  const approvedAt = now();
  if (waived) {
    const code = `ACCEPT-${criticReceiptSha256.slice(0, 8).toUpperCase()}`;
    const confirmation = requireAttendedChatGateConfirmation({
      summaryLines: [...summaryLines, `  code: ${code}`],
      expected: code,
      dependencies: deps,
    });
    if (!confirmation.ok) {
      console.error(confirmation.code === "CHAT-GATE-NOT-ATTENDED"
        ? "Error: approve-residual-acceptance refused (CHAT-GATE-NOT-ATTENDED); this command must be run by the PO directly in their own attended terminal."
        : "Error: approve-residual-acceptance refused (CHAT-GATE-CONFIRMATION-MISMATCH); the typed value did not match the confirmation code.");
      return 1;
    }
  } else {
    for (const line of summaryLines) console.error(line);
    if (proofFlagsGiven.length === 0) {
      // C110-B3: render the copy-safe signing command, proof-wait action, and mirror-bound recordCommand (same ceremony as push/spec-addendum).
      try {
        const root = realpathSync(resolve(targetDir));
        const subjectSha256 = criticalActionSubjectSha256({ kind, candidate, subject });
        const expiresAt = new Date((Date.parse(approvedAt) || Date.now()) + 3 * 3_600_000).toISOString();
        const specPath = targetBase.continuity?.authority?.spec?.path ?? targetBase.planSubmission?.specPath ?? (targetBase.activeFeature?.id ? `specs/${targetBase.activeFeature.id}/spec.md` : undefined);
        const rendered = authorizeCriticalActionCommand({ kind, repoRoot: root, featureId: targetBase.activeFeature?.id, plan: targetBase.activeFeature?.planPath, spec: specPath, subjectSha256, expiresAt, criticPacket: packetId, reasonClass: reasonClass ?? null });
        const mirror = criticalScratchArtifactPaths(targetDir, common.path, kind);
        const waiting = awaitSignatureFields({ root, proofPath: `scratch/${basename(mirror.proof)}`, subjectSha256, signCommand: rendered, expiresAt, actionKind: "signature" });
        console.log(JSON.stringify({ schema: "pipeline.residual-acceptance-signing.v1", status: "signature-required", code: "CRITICAL-PROOF-FLAGS-PROOF-REQUIRED",
          signatureCommand: { ...rendered, kind, subjectSha256, subject, candidate, expiresAt, requiresPoApproval: true, executionBoundary: "attended-external-terminal", executed: false },
          ...waiting, afterSigning: waiting.afterSigning.replace("then read the next step from the same inspect readback", "then run recordCommand unchanged and rerun finish-feature.mjs"),
          recordCommand: { executable: process.execPath, argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "approve-residual-acceptance", "--by", by, "--critic-packet", packetId, ...(reasonClass === undefined ? [] : ["--reason-class", reasonClass]), "--proof-request", mirror.request, "--proof-authority", mirror.authority, "--proof", mirror.proof],
            note: "run unchanged once the proof is there; the three paths are the repository mirror the signing step writes" } }));
      } catch { /* the refusal below still names the missing flags */ }
      console.error("Error: approve-residual-acceptance refused (CRITICAL-PROOF-FLAGS-PROOF-REQUIRED).");
      return 2;
    }
  }
  const verified = verifyCriticalHumanProof({
    dir: targetDir, state: targetBase, kind, candidate,
    subject,
    flags, now: approvedAt, required: true,
  });
  if (!verified.ok) {
    console.error(`Error: approve-residual-acceptance refused (${verified.code}).${criticalProofRefusalHint(verified.code, "", null, verified.cause)}`);
    return 2;
  }
  const priorConsumption = targetBase.criticalProofConsumption;
  if (priorConsumption !== undefined && (!Array.isArray(priorConsumption)
    || priorConsumption.some((entry) => !entry || typeof entry !== "object" || typeof entry.proofSha256 !== "string"))) {
    console.error("Error: approve-residual-acceptance refused (CRITICAL-PROOF-CONSUMPTION-INVALID).");
    return 2;
  }
  const consumed = Array.isArray(priorConsumption) ? priorConsumption : [];
  if (verified.proof !== null && (consumed.some((entry) => entry.proofSha256 === verified.proof.proofSha256)
    // D206: the shared ledger now also lives in the private approval store (push / reconcile consumption).
    || isCriticalProofConsumedPrivately(common.path, verified.proof.proofSha256))) {
    console.error("Error: approve-residual-acceptance refused (CRITICAL-PROOF-REPLAY).");
    return 2;
  }
  const record = {
    schema: "pipeline.critic-residual-acceptance.v1",
    mode: waived ? "chat" : "signature",
    forCommit: candidate.commit,
    forTree: candidate.tree,
    candidate,
    criticReceiptSha256,
    findings,
    ...(reasonClass === undefined ? {} : { reasonClass }),
    approvedBy: by,
    approvedAt,
    criticalProof: verified.proof,
  };
  if (waived) {
    // Chat mode is always recorded as an attributed, unattested approval carrying the live waiver source.
    record.criticalProofWaiver = { ...(verified.waived ?? {}), kind, mode: "chat-attributed-unattested" };
    record.humanApproval = chatAttributionRecord({ kind, by });
  } else if (verified.waived !== undefined) {
    record.criticalProofWaiver = verified.waived;
  }
  // N22: private record (record plus its proof consumption entry) under the git common directory; the
  // tracked project state file is not written, so the checkout stays clean. A proof already consumed by any
  // private record is refused there.
  const stored = writeResidualAcceptanceRecord({
    gitCommonDir: common.path, criticReceiptSha256, record,
    consumption: verified.proof === null ? null : { proofSha256: verified.proof.proofSha256, kind, consumedAt: approvedAt },
  });
  if (!stored.ok) {
    console.error(`Error: approve-residual-acceptance refused (${stored.code}).`);
    return 2;
  }
  console.log(reasonClass === undefined
    ? `Residual acceptance recorded by "${by}" for commit ${candidate.commit}: ${findings.length} minor finding(s) on critic receipt ${criticReceiptSha256}.`
    : `Residual acceptance recorded by "${by}" for commit ${candidate.commit}: ${findings.length} finding(s) including ${findings.filter((finding) => finding.severity === "major").length} major under reason class ${reasonClass} on critic receipt ${criticReceiptSha256}.`);
  return 0;
}

/** C110-B3: read-only render-signing-request branch for --kind residual-acceptance (or accept-residual-critic-findings). */
export function renderResidualSigningRequest({ deps, dir, now, rest, base, gitCandidate }) {
  const refuse = (text) => { console.error(`Error: render-signing-request refused. ${text}`); return 2; };
  const allowed = new Set(["kind", "critic-packet", ...(rest.includes("--root") ? ["root"] : []), ...(rest.includes("--reason-class") ? ["reason-class"] : [])]);
  const parsed = parseExactFlags(rest, allowed);
  if (!parsed.ok || !["residual-acceptance", "accept-residual-critic-findings"].includes(parsed.value.kind) || isBlank(parsed.value["critic-packet"])) {
    return refuse("It needs --kind residual-acceptance --critic-packet <32-hex> [--reason-class <class>] (or --kind spec-addendum --addendum specs/<feature>/spec-addendum-<NN>.md).");
  }
  const targetDir = !isBlank(parsed.value.root) ? resolve(parsed.value.root) : dir;
  const waiver = criticalProofWaiverFor(targetDir, "accept-residual-critic-findings");
  if (waiver.code !== null && waiver.code !== undefined) return refuse(`The approval mode could not be read (${waiver.code}).`);
  if (waiver.waived === true) return refuse("This project clears residual Critic findings in chat mode: there is no signature to render. Record it in the PO's attended terminal with approve-residual-acceptance.");
  const label = approverLabel(undefined, deps) ?? "<the-name-the-PO-gives>";
  const out = []; const err = [];
  const original = { log: console.log, error: console.error };
  console.log = (...args) => out.push(args.join(" ")); console.error = (...args) => err.push(args.join(" "));
  try { runApproveResidualAcceptance({ dir: targetDir, rest: ["--by", label, "--critic-packet", parsed.value["critic-packet"], ...(parsed.value["reason-class"] ? ["--reason-class", parsed.value["reason-class"]] : [])], base: targetDir !== dir ? (readState(targetDir).state ?? base) : base, now, gitCandidate, deps }); }
  finally { console.log = original.log; console.error = original.error; }
  const printed = out.map((line) => { try { return JSON.parse(line); } catch { return null; } }).find((value) => value?.status === "signature-required");
  if (printed === undefined) { for (const line of err) console.error(line); return 2; }
  for (const line of err.filter((entry) => !/refused \(CRITICAL-PROOF-FLAGS-PROOF-REQUIRED\)/u.test(entry))) console.error(line);
  console.log(JSON.stringify({ ...printed, readOnly: true, mutation: false, verb: "render-signing-request" }));
  return 0;
}

// G20-39 (candidate 20): a PO acknowledgement of a caller-authored Critic for exactly one consumed packet and the candidate it reviewed. This is the
// bridge for a runner that issues no Source return record; the close gate names this command as its one runnable repair. Recorded through the same
// human-approval route as `feature-package-reconcile` (signature or chat per `gates.human_approval`), into the private approval store, never inferred.
/** C21B: the cause and the next step behind the two proof refusals that otherwise leave an agent reading plugin source. Empty for every other code. */
const EXTERNAL_PATH_CAUSE_HINTS = {
  "not-absolute": " Cause: not-absolute. A proof path is not an absolute path. Repair: pass each of the three paths exactly as the signing step printed it, as an absolute path.",
  "inside-repository": " Cause: inside-repository. A proof path lies inside this repository (after symbolic links are resolved). Repair: pass the three files at the external paths the signing step printed, never a copy kept in the project.",
  "spelling-only": " Cause: spelling-only. A proof path names the printed file but is spelled differently: it differs only in the letter case of a folder or file name, or by a long-path prefix (\\\\?\\) in front of the path. Repair: pass the three paths exactly as the signing step printed them, character for character.",
  "unreadable": " Cause: unreadable. A proof path does not exist or cannot be resolved. Repair: wait until the signing step has written the file, or correct the path to the one it printed.",
};

/**
 * C68 D1 (X2; EL-36 stays intact): the label an approval verb records. The explicit `--by` wins; without it the name the PO recorded ONCE for this machine and user (`set-operator-label`, the machine plane)
 * is used, so a later approval of the same signer never asks for the actor name again. Only that PO-supplied label is ever used: never Git's user.name and never a value the agent invented.
 * Returns null when there is neither (the verb then refuses as before and the agent asks the PO).
 */
export function approverLabel(by, deps = {}) {
  if (typeof by === "string" && !isBlank(by)) return by;
  const stored = readMachineOperatorLabel({ homedirFn: deps.homedirFn });
  return typeof stored === "string" && stored !== "" ? stored : null;
}

/** C68 D1 (X2): `parseExactFlags` needs every named flag present, so `--by` is named only when the caller passed it; without it the stored label (approverLabel) stands in, or the verb refuses as before. */
export const flagNamesWithOptionalBy = (names, rest) => (rest.includes("--by") ? names : names.filter((name) => name !== "by"));

/**
 * C68 D1 (X4): the approval of `kind` already recorded under exactly this verified proof, or null. A re-call of a recording verb whose proof was consumed by that very approval (same kind, same request digest:
 * the proof only verified for this request) answers "already recorded" and changes nothing. A proof that is consumed without such a record (a burned proof) or by another request stays a replay refusal.
 */
export function approvalRecordedUnderProof({ common, kind, proof }) {
  if (typeof proof?.proofSha256 !== "string") return null;
  return readPrivateApprovals(common, kind).find((envelope) => envelope?.approval?.criticalProof?.proofSha256 === proof.proofSha256) ?? null;
}

/**
 * C68 D1 (R14/A7): after CRITICAL-ACTION-PROOF-EXPIRED the signature's four scratch mirrors (request, proof, authority, signer; one fixed name per repository and kind) are set aside, renamed with the suffix
 * `.expired-<ms>` and never deleted, so the next wait cannot see the expired signature as the awaited proof (the Antigravity run signed twice because of it). Any other code moves nothing; returns the new paths.
 */
export function setAsideExpiredMirrors({ dir, kind, code, nowMs = Date.now() }) {
  const moved = [];
  if (code !== "CRITICAL-ACTION-PROOF-EXPIRED") return moved;
  try {
    const common = defaultGitCommonDir(dir);
    const mirror = common.ok ? criticalScratchArtifactPaths(dir, common.path, kind) : null;
    if (mirror === null) return moved;
    for (const role of ["request", "proof", "authority", "signer"]) {
      const path = mirror[role];
      if (typeof path !== "string" || !existsSync(path)) continue;
      try { renameSync(path, `${path}.expired-${nowMs}`); moved.push(`${path}.expired-${nowMs}`); } catch { /* a mirror that cannot be moved stays and the wait reports it stale */ }
    }
  } catch { /* nothing to set aside */ }
  return moved;
}

/** The sentence a refusal appends after `setAsideExpiredMirrors` moved something (the set-aside runs here, in the one place every recording verb calls); empty when nothing moved. */
export function expiredMirrorNote({ dir, kind, code }) {
  return setAsideExpiredMirrors({ dir, kind, code }).length === 0 ? "" : "The expired signature's scratch mirrors were set aside (renamed *.expired-*, not deleted), so the next signing request and its wait start clean.";
}

/** C67 TB2: `cause` is the typed trigger the CRITICAL-PROOF-EXTERNAL-PATH refusal carried (`verified.cause`); it adds the one repair for that trigger. */
export function criticalProofRefusalHint(code, renewal = "", mirror = null, cause = undefined) {
  const base = criticalProofRefusalBase(code, renewal, mirror);
  if (code === "CRITICAL-PROOF-EXTERNAL-PATH" && typeof cause === "string" && Object.hasOwn(EXTERNAL_PATH_CAUSE_HINTS, cause)) return base + EXTERNAL_PATH_CAUSE_HINTS[cause];
  // C73 G10a (C66 rest): `mirror-mismatch:<flag>[,<flag>...]` names the flags that are off the printed mirror path and the path each was expected to name (flag names are a closed set; the caller's own text is never echoed).
  const named = code === "CRITICAL-PROOF-EXTERNAL-PATH" && typeof cause === "string" && mirror !== null ? /^mirror-mismatch:((?:proof-request|proof-authority|proof)(?:,(?:proof-request|proof-authority|proof))*)$/u.exec(cause) : null;
  const expected = { "proof-request": mirror?.request, "proof-authority": mirror?.authority, proof: mirror?.proof };
  return named !== null && named[1].split(",").every((flag) => typeof expected[flag] === "string")
    ? `${base} Cause: mirror-mismatch. ${named[1].split(",").map((flag) => `--${flag} is not ${expected[flag]}`).join("; ")}. Repair: pass all three flags exactly as the mirror above, or all three external paths the signing step printed; a flag naming another file is never accepted.`
    : base;
}

function criticalProofRefusalBase(code, renewal, mirror) {
  // Candidate 29 (Codex greenfield run 3, T3): a session mixed one external proof path with two scratch paths. For a kind that
  // admits the repository's scratch mirror (push, Critic acknowledgement, Spec addendum) the hint names both valid forms: all
  // three external paths, or exactly these three mirror paths -- never a mix.
  if (code === "CRITICAL-PROOF-EXTERNAL-PATH" && mirror !== null && typeof mirror?.request === "string"
    && typeof mirror?.authority === "string" && typeof mirror?.proof === "string") {
    return " The three proof paths are one set, never mixed: either all three external paths the signing step printed (requestPath, authorityPath naming <key-directory>/trust-policy.json -- never authority.json --, and proofPath: absolute, existing, outside this repository), "
      + `or all three of this repository's scratch mirror, exactly: --proof-request ${mirror.request} --proof-authority ${mirror.authority} --proof ${mirror.proof}.`;
  }
  if (code === "CRITICAL-PROOF-EXTERNAL-PATH") return " The three proof paths must be absolute, must exist and must lie outside this repository: pass the requestPath, authorityPath (<key-directory>/trust-policy.json, never authority.json) and proofPath the signing step printed, never a copy under scratch/ or anywhere else in the project.";
  // C72 W1-E2 (C18): the Spec addendum record command run before the PO's signature is on disk, or with only some of the proof flags.
  if (code === "SPEC-ADDENDUM-PROOF-MISSING") return " The PO's signature is not on disk yet: the three proof files are written when the signing command finishes. Wait for the signing step to report the proof written (or for the agent's own wait to return), then run this exact command again, unchanged; nothing was recorded.";
  if (code === "SPEC-ADDENDUM-PROOF-INCOMPLETE") return " The proof flags are one set: pass --proof-request, --proof-authority and --proof all three together (the paths the signing step printed), or none of them to get a fresh signing command; nothing was recorded.";
  const WAIT_PAIR = " The step prints the signing command and its Waiter v2 guidance (awaitSignature.signAndWaitPair / awaitSignature.poNow, POSIX + PowerShell): follow awaitSignature.afterSigning (under gates.signature_wait: auto, start awaitSignature.waitAction first on Claude/Antigravity or after poNow on Codex, and hand awaitSignature.poNow verbatim in your final visible message; under off, hand poNow verbatim and wait for the PO's chat reply).";
  if (code === "CRITICAL-ACTION-REQUEST-MISMATCH") return ` The signed request is not the one this action expects: sign the printed signatureCommand unchanged, because any edited value, --expires-at included, makes a different request.${renewal}${WAIT_PAIR}`;
  // Candidate 29 (AGY run 3, R12): a push signed in the evening and approved the next morning failed here without naming the way on.
  if (code === "CRITICAL-ACTION-PROOF-EXPIRED") {
    return ` The proof's signature window (its --expires-at) has passed, so it cannot be used.${renewal === "" ? " Run the step that printed the signing command again (for a push: push-init.mjs with the same --remote and --destination) to get a fresh signatureCommand, and have the PO sign that one." + WAIT_PAIR : renewal}`;
  }
  return "";
}

/**
 * ADR-0100 (D252): `configure-verify --verify-command <new> --replace --by <label>`. The route body lives in lib/verify-replacement.mjs
 * (runConfigureVerifyReplaceRoute) so this file stays under the session authority's 1 MiB source-entry bound; it gets these internals.
 */
export function runConfigureVerifyReplace(context) {
  return runConfigureVerifyReplaceRoute(context, { scriptPath: fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), criticalProofRefusalHint, criticalProofWaiverFor,
    parseExactFlags, isBlank, classifyVerifyCommand, derivePlanLifecycle, isLateVerifyRecoveryLifecycle, inspectCommittedCalibrationVerifyLayout,
    resolveCriticalApprovalCommonDir, criticalActionSubjectSha256, authorizeCriticalActionCommand, defaultGitCommonDir, criticalScratchArtifactPaths,
    awaitSignatureFields, verifyCriticalHumanProof, isCriticalProofConsumedPrivately, chatAttributionRecord, writeCriticalApproval,
    retireDeadCalibrationContinuityLock: psFacadeOps.retireDeadCalibrationContinuityLock, prepareCalibrationVerifyCommitTransition, sameJson, writeCalibrationVerifyCommand,
    completeCalibrationVerifyCommitTransition, printVerificationTierCommit });
}

export function runFeaturePackageWriteCommand(sub, argv, deps) {
  if (sub === "feature-package-apply") return runFeaturePackageApplyCommand(argv, deps);
  if (sub === "feature-package-reconcile") {
    // `Object.hasOwn` rather than `??`: a test that explicitly injects
    // `featurePackageReconcileApproval: undefined` means "no approval function is
    // available" (RGe's FTP-RECONCILE-APPROVAL-UNAVAILABLE case) and must NOT receive
    // the default in its place. Only an absent key -- the real, no-injection operator
    // invocation -- gets the default closure.
    return runFeaturePackageReconcileCommand(argv, {
      ...deps,
      featurePackageReconcileApproval: Object.hasOwn(deps, "featurePackageReconcileApproval")
        ? deps.featurePackageReconcileApproval
        : defaultFeaturePackageReconcileApproval(argv, deps),
    });
  }
  return runFeaturePackageRecoverCommand(argv, deps);
}

export const PLAN_APPROVAL_BRIEFING_CHANGE_KINDS = new Set([
  "initial-submission",
  "identical-binding",
  "plan-changed",
  "spec-changed",
  "profile-changed",
  "plan-and-spec-changed",
  "plan-and-profile-changed",
  "spec-and-profile-changed",
  "plan-spec-and-profile-changed",
]);
