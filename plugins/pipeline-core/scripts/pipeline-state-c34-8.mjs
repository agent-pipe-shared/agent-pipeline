// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-8" (layer 7), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, lstatSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { bindContinuityResultForClose, validateContinuityState } from "../lib/continuity-state.mjs";
import { readAuthoritySeal } from "../lib/authority-seal-reader.mjs";
import { derivePlanLifecycle, sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { RESULT_RECONCILIATION_FENCE, planFeaturePackageReconcile, reconcilePlanIsResultOnly, validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { clearGateEstimateForMutation } from "../lib/gate-estimate.mjs";
import { isBlank, parseExactFlags, statePath } from "../lib/pipeline-state-core.mjs";
import { physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { SHA256_RE } from "../lib/pipeline-state-plan-approval-core.mjs";
import { stateAuthorityFailure, stateCompanionImage, statePushEqual } from "../lib/pipeline-state-authority-core.mjs";
import { acquireContinuityLock, syncDirectory } from "../lib/pipeline-state-authority-lock-core.mjs";
import { CONTINUITY_RESULT_MAX_BYTES, RESULT_BOOTSTRAP_APPLY_SCHEMA, RESULT_BOOTSTRAP_JOURNAL_SCHEMA, RESULT_BOOTSTRAP_LOCK_TOKEN, RESULT_BOOTSTRAP_PLAN_SCHEMA, RESULT_CLOSE_APPLY_SCHEMA, RESULT_CLOSE_LOCK_TOKEN, RESULT_CLOSE_PLAN_SCHEMA, bootstrapJournalMac, defaultGitCommonDir, ensureBootstrapPrivateDirectory, exactObjectKeys, observeBootstrapPrivateDirectory, psFacadeOps, readPrivateBootstrap, readStateRaw, writePrivateBootstrap } from "./pipeline-state-c34-1.mjs";
import { parseExpectedRevision, sameJson } from "./pipeline-state-c34-2.mjs";
import { canonicalIso, canonicalResultBootstrapBytes, rebindMarker } from "./pipeline-state-c34-5.mjs";
import { isDraftAuthority, resultBootstrapManifestPath, resultBootstrapPath } from "./pipeline-state-c34-6.mjs";
import { LEGACY_RESULT_BOOTSTRAP_BYTES, LEGACY_RESULT_REPAIR_SCHEMA, agentReconcileCommand, featureClosureProgress, legacyResultPackage, legacyResultRepairObservation, observeCanonicalResultBootstrap, planLegacyResultRepair, publishLegacyResultRepairJournal, reconcileSigningRoute, resultBootstrapEligible, resultBootstrapNextState, resultBootstrapPackage, resultBootstrapPackageDetailText } from "./pipeline-state-c34-7.mjs";

export function resultBootstrapCompletion(dir, state, packageBinding, deps = {}) {
  const path = resultBootstrapManifestPath(dir, state.continuity.authority.prd.path, state.activeFeature?.id);
  if (packageBinding === null) {
    try { lstatSync(resolve(dir, path)); }
    catch (error) { if (error?.code === "ENOENT") return featureClosureProgress("review"); }
  }
  const manifest = packageBinding?.path ?? path;
  if (validateFeaturePackage(dir, manifest).ok) {
    try {
      const value = JSON.parse(readFileSync(resolve(dir, manifest), "utf8"));
      const bindings = [["prd", state.continuity.authority.prd], ["spec", state.continuity.authority.spec], ["result", state.continuity.authority.result]];
      if (bindings.every(([kind, authority]) => {
        const entries = value.artifacts.filter((entry) => entry.class === kind && entry.authority === true);
        return entries.length === 1 && entries[0].path === authority.path && entries[0].sha256 === authority.sha256;
      })) return featureClosureProgress("review");
    } catch { /* A registered package with unreadable authority needs recovery. */ }
  }
  const ordinary = planFeaturePackageReconcile(dir, manifest, state.continuity.authority.result);
  const preview = ordinary.status === "rejected" && ordinary.reason === "reconcile-result-metadata-only"
    ? planLegacyResultRepair(dir, state, manifest) ?? ordinary : ordinary;
  const pending = preview.status === "reconcile-preview" || preview.status === "legacy-repair-preview";
  // G20-38: a result-only plan leaves the approved package unchanged, so the agent runs it: no signing route, no proof inputs.
  const agentRun = reconcilePlanIsResultOnly(preview);
  const signing = !pending ? {}
    : agentRun ? { reconcileCommand: agentReconcileCommand(dir, manifest, sha256CanonicalJson(preview)) }
      : reconcileSigningRoute(dir, state, manifest, sha256CanonicalJson(preview), deps);
  return {
    scope: "feature-closure", state: pending ? "reconciliation-pending" : "authenticated-recovery-required", workflowTerminal: false,
    manifest, preview,
    planSha256: pending ? sha256CanonicalJson(preview) : null,
    ...signing,
    nextAction: preview.status === "legacy-repair-preview"
      ? "obtain the PO-bound feature-package-reconcile approval for this exact legacy repair plan and candidate, then run feature-package-reconcile with this manifest and plan digest; a second preview will reconcile the package after Result and State repair; signatureCommand prints the signing command with its subject digest and reconcileCommand the command to run afterwards"
      : agentRun ? `this plan moves only the Result entry (its fence-proven digest${preview.changes.some((change) => change.authority !== undefined) ? " and the authority lift of the one Result entry Continuity binds" : ""}); every other artifact keeps the digest the approved manifest pins, so the approved package is unchanged and the agent runs the reconcile itself, with no PO signature and no proof flags: run reconcileCommand (feature-package-reconcile --root <project-root> --manifest ${manifest} --plan-sha256 ${sha256CanonicalJson(preview)}); it prints the receipt with the before and after digests as the readback; a close lifecycle stopped at checkpointed then continues with its feature-close-prepared transition, without restarting plan-start, and the whole close order is in the close-feature skill, section "Closing a feature with active Continuity: the ordered route"`
      : preview.status === "reconcile-preview" ? `obtain the PO-bound feature-package-reconcile approval for this exact plan and candidate, then apply it: feature-package-reconcile --root <project-root> --manifest ${manifest} --plan-sha256 ${sha256CanonicalJson(preview)}${preview.changes.some((change) => change.authority !== undefined) ? "; this plan also lifts the registered Result entry to authority, the one entry Continuity binds" : ""}; a close lifecycle stopped at checkpointed then continues with its feature-close-prepared transition, without restarting plan-start; the signing command and its subject digest are printed in signatureCommand (the PO runs it in their own terminal), the reconcile command to run afterwards in reconcileCommand, and the whole close order in the close-feature skill, section "Closing a feature with active Continuity: the ordered route"` : "resolve package drift through authenticated recovery",
    ...(preview.status === "legacy-repair-preview" ? { repairAction: { executable: process.execPath,
      argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "feature-package-reconcile", "--root", realpathSync(resolve(dir)), "--manifest", manifest, "--plan-sha256", sha256CanonicalJson(preview)],
      requiredInputs: ["by", "proof-request", "proof-authority", "proof"], approvalKind: "feature-package-reconcile", executionBoundary: "host-authorized-wsl" } } : {}),
  };
}

function resultBootstrapPayload(root, stateRaw, state, prd, spec, resultPath, resultBytes, nextState, updatedAt, packageBinding) {
  const appendedFence = canonicalResultBootstrapBytes();
  return {
    schema: RESULT_BOOTSTRAP_PLAN_SCHEMA,
    root,
    featureId: state.activeFeature.id,
    expectedRevision: state.continuity.revision,
    preimage: {
      stateSha256: sha256Bytes(stateRaw),
      authorityResult: null,
      prd: { path: prd.path, sha256: prd.sha256, identity: prd.identity },
      spec: { path: spec.path, sha256: spec.sha256, identity: spec.identity },
      result: { path: resultPath.path, sha256: resultPath.sha256, identity: resultPath.identity },
      historicalMarkdown: { sha256: sha256Bytes(resultPath.historicalBytes), bytesBase64: resultPath.historicalBytes.toString("base64") },
      package: packageBinding,
    },
    append: { sha256: sha256Bytes(appendedFence), bytesBase64: appendedFence.toString("base64") },
    result: { path: resultPath.path, sha256: sha256Bytes(resultBytes), bytesBase64: resultBytes.toString("base64") },
    postimage: { stateSha256: sha256Bytes(Buffer.from(JSON.stringify(nextState, null, 2) + "\n", "utf8")), revision: nextState.continuity.revision, updatedAt },
  };
}

function buildResultBootstrapPlan(dir, existing, updatedAt) {
  if (existing.status !== "ok" || !canonicalIso(updatedAt)) return { ok: false, code: "PS-RESULT-BOOTSTRAP-STATE" };
  const state = existing.state;
  const authority = state?.continuity?.authority;
  const prd = physicalRebindFile(dir, authority?.prd?.path);
  const spec = physicalRebindFile(dir, authority?.spec?.path);
  if (prd === null || spec === null || prd.sha256 !== authority?.prd?.sha256 || spec.sha256 !== authority?.spec?.sha256) return { ok: false, code: "PS-RESULT-BOOTSTRAP-AUTHORITY" };
  if (!resultBootstrapEligible(state, prd, spec)) return { ok: false, code: "PS-RESULT-BOOTSTRAP-STATE" };
  if (state.activeFeature.planPath !== prd.path) return { ok: false, code: "PS-RESULT-BOOTSTRAP-FEATURE" };
  const resultPath = observeCanonicalResultBootstrap(dir, resultBootstrapPath(dir, prd.path, state.activeFeature?.id));
  if (resultPath === null) return { ok: false, code: "PS-RESULT-BOOTSTRAP-RESULT-PATH" };
  const registration = resultBootstrapPackage(dir, state, prd, spec, resultPath);
  if (!registration.ok) return { ok: false, code: "PS-RESULT-BOOTSTRAP-PACKAGE", detail: registration.detail };
  const resultBytes = Buffer.concat([resultPath.historicalBytes, canonicalResultBootstrapBytes()]);
  if (resultBytes.byteLength > CONTINUITY_RESULT_MAX_BYTES) return { ok: false, code: "PS-RESULT-BOOTSTRAP-RESULT-SIZE" };
  const result = { path: resultPath.path, sha256: sha256Bytes(resultBytes) };
  const nextState = resultBootstrapNextState(state, result, updatedAt);
  if (!validateContinuityState(nextState.continuity, nextState.activeFeature.id).ok) return { ok: false, code: "PS-RESULT-BOOTSTRAP-POSTIMAGE" };
  const payload = resultBootstrapPayload(realpathSync(resolve(dir)), existing.raw, state, prd, spec, resultPath, resultBytes, nextState, updatedAt, registration.package);
  return { ok: true, payload, planSha256: sha256Bytes(JSON.stringify(payload)), resultPath, resultBytes, nextState };
}

export function resultBootstrapPrivatePaths(dir, deps = {}) {
  const common = (deps.gitCommonDir ?? defaultGitCommonDir)(dir);
  if (!common?.ok || typeof common.path !== "string") return null;
  try {
    const root = realpathSync(common.path);
    if (root !== resolve(common.path) || !lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()) return null;
    const namespace = join(root, "agent-pipeline");
    const base = join(namespace, "result-bootstrap");
    return { root, namespace, base, key: join(base, "key"), journal: join(base, "journal"), repairJournal: join(base, "legacy-repair-journal") };
  } catch { return null; }
}

export function loadBootstrapJournal(dir, deps = {}) {
  const paths = resultBootstrapPrivatePaths(dir, deps);
  if (paths === null || !observeBootstrapPrivateDirectory(paths, deps)) return { ok: false, code: "PS-RESULT-BOOTSTRAP-GIT-COMMON-DIR" };
  const key = readPrivateBootstrap(paths.key, deps);
  const raw = readPrivateBootstrap(paths.journal, deps);
  if (raw === null) return { ok: true, journal: null, paths, key };
  if (key === null || key.byteLength !== 32) return { ok: false, code: "PS-RESULT-BOOTSTRAP-JOURNAL" };
  try {
    const value = JSON.parse(raw.toString("utf8"));
    if (!exactObjectKeys(value, ["schema", "planSha256", "stateSha256", "postStateSha256", "result", "mac"])
      || value.schema !== RESULT_BOOTSTRAP_JOURNAL_SCHEMA || !SHA256_RE.test(value.planSha256) || !SHA256_RE.test(value.stateSha256)
      || !SHA256_RE.test(value.postStateSha256) || !exactObjectKeys(value.result, ["path", "sha256"]) || !SHA256_RE.test(value.result.sha256)
      || typeof value.result.path !== "string" || !SHA256_RE.test(value.mac)) return { ok: false, code: "PS-RESULT-BOOTSTRAP-JOURNAL" };
    const { mac, ...core } = value;
    if (bootstrapJournalMac(key, core) !== mac) return { ok: false, code: "PS-RESULT-BOOTSTRAP-JOURNAL" };
    return { ok: true, journal: value, paths, key };
  } catch { return { ok: false, code: "PS-RESULT-BOOTSTRAP-JOURNAL" }; }
}

function publishBootstrapJournal(dir, plan, deps = {}) {
  const paths = resultBootstrapPrivatePaths(dir, deps);
  if (!ensureBootstrapPrivateDirectory(paths, deps)) return false;
  let key = readPrivateBootstrap(paths.key, deps);
  if (key === null) { key = randomBytes(32); if (!writePrivateBootstrap(paths.key, key)) return false; }
  if (key.byteLength !== 32) return false;
  const core = { schema: RESULT_BOOTSTRAP_JOURNAL_SCHEMA, planSha256: plan.planSha256, stateSha256: plan.payload.preimage.stateSha256, postStateSha256: plan.payload.postimage.stateSha256, result: { path: plan.payload.result.path, sha256: plan.payload.result.sha256 } };
  const bytes = Buffer.from(JSON.stringify({ ...core, mac: bootstrapJournalMac(key, core) }) + "\n", "utf8");
  return writePrivateBootstrap(paths.journal, bytes, false);
}

function retireBootstrapJournal(paths, deps = {}) {
  sealSourceBootstrapJournalRetirement(paths,deps);
  try { return ensureBootstrapPrivateDirectory(paths, deps) && (unlinkSync(paths.journal), syncDirectory(paths.base).ok); } catch { return false; }
}

export function loadLegacyResultRepairJournal(paths, key, deps = {}) {
  const raw = readPrivateBootstrap(paths.repairJournal, deps);
  if (raw === null) {
    try { lstatSync(paths.repairJournal); return { ok: false }; }
    catch (error) { return error?.code === "ENOENT" ? { ok: true, record: null } : { ok: false }; }
  }
  if (key === null || key.byteLength !== 32) return { ok: false };
  try {
    const value = JSON.parse(raw.toString("utf8"));
    if (!exactObjectKeys(value, ["schema", "planSha256", "oldStateSha256", "newStateSha256", "oldResultSha256", "newResultSha256", "manifestSha256", "updatedAt", "mac"])
      || value.schema !== LEGACY_RESULT_REPAIR_SCHEMA
      || ![value.planSha256, value.oldStateSha256, value.newStateSha256, value.oldResultSha256, value.newResultSha256, value.manifestSha256, value.mac].every((v) => SHA256_RE.test(v))
      || !canonicalIso(value.updatedAt)) return { ok: false };
    const { mac, ...core } = value;
    return bootstrapJournalMac(key, core) === mac ? { ok: true, record: value } : { ok: false };
  } catch { return { ok: false }; }
}

export function retireLegacyResultRepairJournal(paths) {
  sealSourceBootstrapRepairJournalRetirement(paths);
  try { unlinkSync(paths.repairJournal); return syncDirectory(paths.base).ok; } catch { return false; }
}

export function parseResultBootstrapApply(argv) {
  if (argv.length !== 13 || argv[0] !== "--feature-id" || isBlank(argv[1]) || argv[2] !== "--expected-revision" || !parseExpectedRevision(argv[3]).ok
    || argv[4] !== "--expected-state-sha256" || !SHA256_RE.test(argv[5]) || argv[6] !== "--expected-post-state-sha256" || !SHA256_RE.test(argv[7])
    || argv[8] !== "--updated-at" || !canonicalIso(argv[9]) || argv[10] !== "--plan-sha256" || !SHA256_RE.test(argv[11]) || argv[12] !== "--activate") return null;
  return { featureId: argv[1], expectedRevision: parseExpectedRevision(argv[3]).value, expectedStateSha256: argv[5], expectedPostStateSha256: argv[7], updatedAt: argv[9], planSha256: argv[11] };
}

// Returns null when this is not an old journal. An applicable but unprovable
// recovery is always handled as a refusal, so the ordinary writer never
// interprets its pre-fence postimage as a fresh bootstrap.
function recoverJournaledLegacyResultBootstrap(dir, current, apply, journal, lock, deps) {
  const pending = journal.journal;
  const repairLoaded = loadLegacyResultRepairJournal(journal.paths, journal.key, deps);
  if (!repairLoaded.ok) return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-JOURNAL" };
  const repairing = repairLoaded.record;
  if (pending === null && repairing === null) return null;
  if (pending !== null && (pending.planSha256 !== apply.planSha256
    || pending.stateSha256 !== apply.expectedStateSha256
    || pending.postStateSha256 !== apply.expectedPostStateSha256)) return { status: 2, error: "PS-RESULT-LEGACY-JOURNAL-BINDING" };
  if (repairing !== null && repairing.planSha256 !== apply.planSha256) return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-BINDING" };
  const state = current.state;
  const prd = physicalRebindFile(dir, state?.continuity?.authority?.prd?.path);
  const spec = physicalRebindFile(dir, state?.continuity?.authority?.spec?.path);
  const resultPath = prd === null ? null : resultBootstrapPath(dir, prd.path, state.activeFeature?.id);
  const observed = resultPath === null ? null : physicalRebindFile(dir, resultPath);
  if (prd === null || spec === null || observed === null
    || prd.sha256 !== state.continuity.authority.prd.sha256
    || spec.sha256 !== state.continuity.authority.spec.sha256
    || state.activeFeature?.id !== apply.featureId || state.activeFeature.planPath !== prd.path)
    return { status: 2, error: "PS-RESULT-LEGACY-AUTHORITY" };
  const registration = legacyResultPackage(dir, state, prd, spec, observed);
  const bytes = registration === null ? null : legacyResultRepairObservation(observed, registration.historicalSha256);
  if (bytes === null) return { status: 2, error: "PS-RESULT-LEGACY-PREFIX" };
  if (pending !== null && (pending.result.path !== observed.path || pending.result.sha256 !== bytes.oldSha256))
    return { status: 2, error: "PS-RESULT-LEGACY-JOURNAL-RESULT" };
  if (repairing === null && pending === null) return null;
  const stateSha256 = sha256Bytes(current.raw);
  let nextState = null;
  let oldStateSha256;
  let updatedAt;
  if (repairing !== null) {
    oldStateSha256 = repairing.oldStateSha256;
    updatedAt = repairing.updatedAt;
    if (repairing.oldResultSha256 !== bytes.oldSha256 || repairing.newResultSha256 !== bytes.newSha256
      || repairing.manifestSha256 !== registration.sha256) return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-DRIFT" };
  } else {
    oldStateSha256 = stateSha256;
    updatedAt = stateSha256 === pending.stateSha256 ? apply.updatedAt : deps.now();
  }
  if (stateSha256 === oldStateSha256) {
    if (state.continuity.authority.result === null) {
      if (pending === null || stateSha256 !== pending.stateSha256 || !resultBootstrapEligible(state, prd, spec))
        return { status: 2, error: "PS-RESULT-LEGACY-PRESTATE" };
      const oldPost = resultBootstrapNextState(state, { path: observed.path, sha256: bytes.oldSha256 }, apply.updatedAt);
      if (sha256Bytes(Buffer.from(JSON.stringify(oldPost, null, 2) + "\n", "utf8")) !== pending.postStateSha256)
        return { status: 2, error: "PS-RESULT-LEGACY-POSTSTATE-PROOF" };
    } else if (stateSha256 !== pending?.postStateSha256 || state.continuity.authority.result.path !== observed.path
      || state.continuity.authority.result.sha256 !== bytes.oldSha256)
      return { status: 2, error: "PS-RESULT-LEGACY-STATE-BINDING" };
    nextState = resultBootstrapNextState(state, { path: observed.path, sha256: bytes.newSha256 }, updatedAt);
    if (!validateContinuityState(nextState.continuity, state.activeFeature.id).ok)
      return { status: 2, error: "PS-RESULT-LEGACY-POSTSTATE" };
  } else if (repairing === null || stateSha256 !== repairing.newStateSha256
    || state.continuity.authority.result?.path !== observed.path
    || state.continuity.authority.result?.sha256 !== bytes.newSha256)
    return { status: 2, error: "PS-RESULT-LEGACY-STATE-DRIFT" };
  const newStateSha256 = nextState === null ? repairing.newStateSha256
    : sha256Bytes(Buffer.from(JSON.stringify(nextState, null, 2) + "\n", "utf8"));
  if (repairing !== null && newStateSha256 !== repairing.newStateSha256)
    return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-POSTSTATE" };
  if (repairing === null) {
    const core = { schema: LEGACY_RESULT_REPAIR_SCHEMA, planSha256: apply.planSha256,
      oldStateSha256, newStateSha256, oldResultSha256: bytes.oldSha256,
      newResultSha256: bytes.newSha256, manifestSha256: registration.sha256, updatedAt };
    if (!publishLegacyResultRepairJournal(journal.paths, journal.key, core))
      return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-PREPARE" };
  }
  if (deps.afterLegacyResultRepairJournal?.() === false) return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-INTERRUPTED-JOURNAL" };
  if (bytes.isOld && !psFacadeOps.atomicRepairLegacyResult({ ...observed, root: realpathSync(resolve(dir)), parent: dirname(observed.absolute) }, bytes.oldBytes, bytes.newBytes, lock, deps).ok)
    return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-RESULT-WRITE" };
  const resultReadback = physicalRebindFile(dir, observed.path);
  if (resultReadback === null || !resultReadback.bytes.equals(bytes.newBytes))
    return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-RESULT-READBACK" };
  if (deps.afterLegacyResultRepairResult?.() === false) return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-INTERRUPTED-RESULT" };
  if (nextState !== null && !psFacadeOps.atomicWriteContinuityState(dir, nextState, lock, deps).ok)
    return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-STATE-WRITE" };
  const persisted = readStateRaw(dir);
  if (persisted.status !== "ok" || sha256Bytes(persisted.raw) !== newStateSha256
    || persisted.state.continuity.authority.result?.sha256 !== bytes.newSha256)
    return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-STATE-READBACK" };
  if (deps.afterLegacyResultRepairState?.() === false) return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-INTERRUPTED-STATE" };
  if (pending !== null && !retireBootstrapJournal(journal.paths, deps)) return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-RETIRE-BOOTSTRAP" };
  if (!retireLegacyResultRepairJournal(journal.paths)) return { status: 2, error: "PS-RESULT-LEGACY-REPAIR-RETIRE" };
  return { status: 0, receipt: { schema: RESULT_BOOTSTRAP_APPLY_SCHEMA, status: "recovered-legacy", featureId: apply.featureId,
    revision: persisted.state.continuity.revision, stateSha256: newStateSha256,
    result: persisted.state.continuity.authority.result, mutated: nextState !== null,
    completion: resultBootstrapCompletion(dir, persisted.state, registration, deps) } };
}

// C33-GFS2: true only when `continuity-result-bootstrap-plan` would answer with the read-only reconciliation-pending plan below (the Result is
// already bound in State, no legacy repair preview, no caller binding). That answer reads and prints; it writes nothing (`mutated: false`), so
// the State companion route need not own it. Total: any doubt or throw answers false and the call keeps today's owner route.
export function resultBootstrapPlanIsReadOnlyPending(dir, argv, deps) {
  if (argv.length !== 1) return false;
  try {
    const now = deps.now ?? (() => new Date().toISOString());
    const current = readStateRaw(dir);
    const bound = current.status === "ok" ? current.state.continuity?.authority?.result : null;
    if (typeof bound !== "object" || bound === null) return false;
    if (buildResultBootstrapPlan(dir, current, now()).ok) return false;
    const completion = resultBootstrapCompletion(dir, current.state, null, { ...deps, dir, now });
    return completion.state === "reconciliation-pending" && completion.preview?.status !== "legacy-repair-preview";
  } catch { return false; }
}

export function runResultBootstrapCommand(sub, rest, deps) {
  if (sub === "continuity-result-bootstrap-plan") {
    if (rest.length !== 0) { console.error("Error: Result bootstrap plan accepts no caller bindings."); return 2; }
    const planned = buildResultBootstrapPlan(deps.dir, readStateRaw(deps.dir), deps.now());
    if (!planned.ok) {
      const current = readStateRaw(deps.dir);
      if (current.status === "ok" && current.state.continuity?.authority?.result !== null) {
        const completion = resultBootstrapCompletion(deps.dir, current.state, null, deps);
        if (completion.preview?.status === "legacy-repair-preview") {
          const journal = loadBootstrapJournal(deps.dir, deps);
          if (!journal.ok || journal.journal !== null) {
            console.error("Error: Result bootstrap legacy journal is pending or unreadable; replay the original bootstrap action before signed repair."); return 2;
          }
          console.log(JSON.stringify({ schema: "pipeline.continuity-result-legacy-repair-plan.v1", status: "legacy-repair-preview",
            preview: completion.preview, planSha256: completion.planSha256, applyAction: completion.repairAction,
            nextAction: completion.nextAction }, null, 2));
          return 0;
        }
        // N31r (D212): once the Result is bound, the read answers with the pending
        // reconcile so its digest and commands can be taken again after a commit.
        if (completion.state === "reconciliation-pending") {
          console.log(JSON.stringify({ schema: "pipeline.continuity-result-reconcile-pending.v1", status: completion.preview.status,
            manifest: completion.manifest, preview: completion.preview, planSha256: completion.planSha256,
            signatureCommand: completion.signatureCommand ?? null, ...(completion.signatureUnavailable ? { signatureUnavailable: completion.signatureUnavailable } : {}),
            reconcileCommand: completion.reconcileCommand ?? null, nextAction: completion.nextAction, mutated: false }, null, 2));
          return 0;
        }
      }
      console.error(`Error: Result bootstrap plan refused (${planned.code}${resultBootstrapPackageDetailText(planned.detail)}); zero mutation.`); return 2;
    }
    const writer = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
    console.log(JSON.stringify({ ...planned.payload, planSha256: planned.planSha256, applyAction: { executable: process.execPath, argv: [writer, "continuity-result-bootstrap-apply", "--feature-id", planned.payload.featureId, "--expected-revision", String(planned.payload.expectedRevision), "--expected-state-sha256", planned.payload.preimage.stateSha256, "--expected-post-state-sha256", planned.payload.postimage.stateSha256, "--updated-at", planned.payload.postimage.updatedAt, "--plan-sha256", planned.planSha256, "--activate"], mutation: true, requiresConfirmation: true, executionBoundary: "host-authorized-wsl", expected: { schema: RESULT_BOOTSTRAP_APPLY_SCHEMA, statuses: ["applied", "replayed"] } } }, null, 2));
    return 0;
  }
  const apply = parseResultBootstrapApply(rest);
  if (apply === null) { console.error("Error: Result bootstrap apply requires the complete returned action and --activate confirmation."); return 2; }
  const lock = acquireContinuityLock(deps.dir, RESULT_BOOTSTRAP_LOCK_TOKEN, deps);
  if (!lock.ok) { console.error(`Error: Result bootstrap apply refused (${lock.code}); zero mutation.`); return 2; }
  try {
    const current = readStateRaw(deps.dir);
    const journal = loadBootstrapJournal(deps.dir, deps);
    if (!journal.ok) { console.error(`Error: Result bootstrap journal refused (${journal.code}); zero mutation.`); return 2; }
    if (current.status !== "ok") { console.error("Error: Result bootstrap State is unavailable or malformed; zero mutation."); return 2; }
    let planned = buildResultBootstrapPlan(deps.dir, current, apply.updatedAt);
    const resultPath = resultBootstrapPath(deps.dir, current.state.continuity?.authority?.prd?.path, current.state.activeFeature?.id);
    const resultObserved = resultPath ? physicalRebindFile(deps.dir, resultPath) : null;
    const prd = physicalRebindFile(deps.dir, current.state.continuity?.authority?.prd?.path);
    const spec = physicalRebindFile(deps.dir, current.state.continuity?.authority?.spec?.path);
    if (journal.paths && ((journal.journal !== null && resultObserved?.bytes.subarray(-LEGACY_RESULT_BOOTSTRAP_BYTES.length).equals(LEGACY_RESULT_BOOTSTRAP_BYTES)
      && !resultObserved.bytes.includes(Buffer.from(RESULT_RECONCILIATION_FENCE)))
      || existsSync(journal.paths.repairJournal))) {
      const recovered = recoverJournaledLegacyResultBootstrap(deps.dir, current, apply, journal, lock, deps);
      if (recovered !== null) {
        if (recovered.status !== 0) console.error(`Error: Result bootstrap legacy recovery refused (${recovered.error}); recovery journal retained.`);
        else console.log(JSON.stringify(recovered.receipt));
        return recovered.status;
      }
    }
    if (sha256Bytes(current.raw) === apply.expectedPostStateSha256) {
      if (prd === null || spec === null
        || !resultBootstrapEligible({ ...current.state, continuity: { ...current.state.continuity, authority: { ...current.state.continuity.authority, result: null }, revision: current.state.continuity.revision - 1, resume: { ...current.state.continuity.resume, sourceRevision: current.state.continuity.revision - 1 } } }, prd, spec)
        || current.state.activeFeature.id !== apply.featureId || current.state.updatedAt !== apply.updatedAt || current.state.continuity.authority.result?.path !== resultPath
        || resultObserved === null || resultObserved.sha256 !== current.state.continuity.authority.result.sha256) { console.error("Error: Result bootstrap replay postimage is invalid; zero mutation."); return 2; }
      const completion = resultBootstrapCompletion(deps.dir, current.state, null, deps);
      if (completion.state === "authenticated-recovery-required") { console.error(`Error: PS-RESULT-BOOTSTRAP-AUTHENTICATED-RECOVERY: ${completion.preview.reason}; journal retained if present.`); return 2; }
      if (journal.journal !== null && (journal.journal.planSha256 !== apply.planSha256 || !retireBootstrapJournal(journal.paths, deps))) { console.error("Error: Result bootstrap journal recovery is unresolved."); return 2; }
      console.log(JSON.stringify({ schema: RESULT_BOOTSTRAP_APPLY_SCHEMA, status: "replayed", featureId: apply.featureId, revision: current.state.continuity.revision, stateSha256: apply.expectedPostStateSha256, result: current.state.continuity.authority.result, mutated: false, completion })); return 0;
    }
    // A durable Result may legitimately exist while State is still at the exact
    // preimage.  The authenticated journal is the only authority that may resume
    // that Result-before-State window; rebuilding an "absent Result" plan would
    // correctly refuse and must not turn recovery into a false conflict.
    if (!planned.ok && journal.journal !== null && sha256Bytes(current.raw) === apply.expectedStateSha256
      && prd !== null && spec !== null && resultBootstrapEligible(current.state, prd, spec) && current.state.activeFeature.id === apply.featureId
      && current.state.continuity.revision === apply.expectedRevision && resultObserved !== null
      && resultObserved.sha256 === journal.journal.result.sha256
      && journal.journal.planSha256 === apply.planSha256 && journal.journal.stateSha256 === apply.expectedStateSha256
      && journal.journal.postStateSha256 === apply.expectedPostStateSha256) {
      const result = { path: journal.journal.result.path, sha256: journal.journal.result.sha256 };
      const nextState = resultBootstrapNextState(current.state, result, apply.updatedAt);
      if (prd !== null && spec !== null && prd.sha256 === current.state.continuity.authority.prd.sha256
        && spec.sha256 === current.state.continuity.authority.spec.sha256
        && sha256Bytes(Buffer.from(JSON.stringify(nextState, null, 2) + "\n", "utf8")) === apply.expectedPostStateSha256) {
        planned = { ok: true, payload: { featureId: apply.featureId, result, postimage: { stateSha256: apply.expectedPostStateSha256 } }, planSha256: apply.planSha256, nextState, resultBytes: resultObserved.bytes, resultPath: null };
      }
    }
    if (sha256Bytes(current.raw) !== apply.expectedStateSha256 || !planned.ok || planned.payload.featureId !== apply.featureId || planned.planSha256 !== apply.planSha256 || planned.payload.postimage.stateSha256 !== apply.expectedPostStateSha256) { console.error("Error: Result bootstrap apply inputs are stale or conflicting; zero mutation."); return 2; }
    if (planned.resultPath === null && resultBootstrapCompletion(deps.dir, planned.nextState, null).state === "authenticated-recovery-required") { console.error("Error: PS-RESULT-BOOTSTRAP-AUTHENTICATED-RECOVERY: historical journal cannot prove the required reconciliation fence; journal retained."); return 2; }
    if (journal.journal !== null && (journal.journal.planSha256 !== apply.planSha256 || journal.journal.stateSha256 !== apply.expectedStateSha256 || journal.journal.postStateSha256 !== apply.expectedPostStateSha256)) { console.error("Error: Result bootstrap journal conflicts; zero mutation."); return 2; }
    if (journal.journal === null && !publishBootstrapJournal(deps.dir, planned, deps)) { console.error("Error: Result bootstrap journal prepare failed; zero mutation."); return 2; }
    if (deps.afterResultBootstrapJournal?.() === false) { console.error("Error: Result bootstrap interrupted after journal preparation; recovery journal retained."); return 2; }
    const existingResult = physicalRebindFile(deps.dir, planned.payload.result.path);
    if (existingResult === null) {
      console.error("Error: Result bootstrap Result is absent; recovery journal retained."); return 2;
    } else if (existingResult.sha256 !== planned.payload.result.sha256) {
      if (planned.resultPath === null || !psFacadeOps.atomicAppendResultBootstrap(planned.resultPath, planned.resultBytes, lock, deps).ok) { console.error("Error: Result bootstrap Result write unresolved; recovery journal retained."); return 2; }
    }
    const verifiedResult = physicalRebindFile(deps.dir, planned.payload.result.path);
    if (verifiedResult === null || verifiedResult.sha256 !== planned.payload.result.sha256) { console.error("Error: Result bootstrap Result readback failed; recovery journal retained."); return 2; }
    if (deps.afterResultBootstrapResult?.() === false) { console.error("Error: Result bootstrap interrupted after Result publication; recovery journal retained."); return 2; }
    const written = psFacadeOps.atomicWriteContinuityState(deps.dir, planned.nextState, lock, deps);
    if (!written.ok) { console.error(`Error: Result bootstrap State write unresolved (${written.code}); recovery journal retained.`); return 2; }
    const persisted = readStateRaw(deps.dir);
    if (persisted.status !== "ok" || sha256Bytes(persisted.raw) !== apply.expectedPostStateSha256 || persisted.state.continuity.authority.result?.sha256 !== planned.payload.result.sha256) { console.error("Error: Result bootstrap postimage readback is unresolved; recovery journal retained."); return 2; }
    if (deps.afterResultBootstrapState?.() === false) { console.error("Error: Result bootstrap interrupted after State commit; recovery journal retained."); return 2; }
    const recovered = loadBootstrapJournal(deps.dir, deps);
    if (!recovered.ok || recovered.journal === null || recovered.journal.planSha256 !== apply.planSha256 || !retireBootstrapJournal(recovered.paths, deps)) { console.error("Error: Result bootstrap journal retirement is unresolved."); return 2; }
    console.log(JSON.stringify({ schema: RESULT_BOOTSTRAP_APPLY_SCHEMA, status: "applied", featureId: apply.featureId, revision: persisted.state.continuity.revision, stateSha256: apply.expectedPostStateSha256, result: persisted.state.continuity.authority.result, mutated: true, completion: resultBootstrapCompletion(deps.dir, persisted.state, planned.payload.preimage?.package ?? null, deps) })); return 0;
  } finally { psFacadeOps.releaseContinuityLock(lock); }
}

// ---- Dedicated approved implementation Result -> close readiness writer ----

const RESULT_CLOSE_PLAN_FLAGS = new Set([
  "feature-id", "expected-revision", "result-path", "result-sha256",
]);

function parseResultClosePlan(argv) {
  const parsed = parseExactFlags(argv, RESULT_CLOSE_PLAN_FLAGS);
  const revision = parsed.ok ? parseExpectedRevision(parsed.value["expected-revision"]) : { ok: false };
  if (!parsed.ok || !revision.ok || isBlank(parsed.value["feature-id"])
    || !SHA256_RE.test(parsed.value["result-sha256"])) return null;
  return {
    featureId: parsed.value["feature-id"],
    expectedRevision: revision.value,
    result: {
      path: parsed.value["result-path"],
      sha256: parsed.value["result-sha256"],
    },
  };
}

function parseResultCloseApply(argv) {
  if (argv.length !== 17
    || argv[0] !== "--feature-id" || isBlank(argv[1])
    || argv[2] !== "--expected-revision" || !parseExpectedRevision(argv[3]).ok
    || argv[4] !== "--result-path" || isBlank(argv[5])
    || argv[6] !== "--result-sha256" || !SHA256_RE.test(argv[7])
    || argv[8] !== "--expected-state-sha256" || !SHA256_RE.test(argv[9])
    || argv[10] !== "--expected-post-state-sha256" || !SHA256_RE.test(argv[11])
    || argv[12] !== "--updated-at" || !canonicalIso(argv[13])
    || argv[14] !== "--plan-sha256" || !SHA256_RE.test(argv[15])
    || argv[16] !== "--activate") return null;
  return {
    featureId: argv[1],
    expectedRevision: parseExpectedRevision(argv[3]).value,
    result: { path: argv[5], sha256: argv[7] },
    expectedStateSha256: argv[9],
    expectedPostStateSha256: argv[11],
    updatedAt: argv[13],
    planSha256: argv[15],
  };
}

function observeResultCloseArtifact(dir, binding) {
  const observed = physicalRebindFile(dir, binding?.path);
  return observed !== null
    && binding?.sha256 === observed.sha256
    && observed.bytes.byteLength > 0
    && observed.bytes.byteLength <= CONTINUITY_RESULT_MAX_BYTES
    ? observed
    : null;
}

/**
 * C30G-D1 (AC-108): why a bound Result cannot close, in the exact conditions observeResultCloseArtifact and the PRD/Spec check refuse today; null when it can.
 * Pure and read-only (it never writes). The repair names only the route that works: no entry moves the binding to a changed file, so the way back is the bound bytes from Git.
 */
export function diagnoseResultCloseBinding(dir, binding, prdPath, specPath) {
  const path = typeof binding?.path === "string" ? binding.path : "(no path)";
  const bound = String(binding?.sha256 ?? "").slice(0, 12);
  const restore = `Repair: bring the bound bytes (digest ${bound}) back from Git, then rerun the same command: git restore -- ${path} for an edit that was not committed; for a change that was committed or reverted, run git restore --source=<commit> -- ${path} with the newest commit before the change that holds the bound bytes (git log --format=%h -- ${path} lists the commits that touched it; the commit that bound the Result is the one before the change). The rerun names bound and current again: equal digests mean it is repaired, otherwise restore from the next older commit. If no commit holds those bytes, stop and report it: the State is never edited by hand.`;
  if (path === prdPath || path === specPath) {
    return { cause: "is-prd-or-spec", text: `is-prd-or-spec: the bound Result path ${path} is the PRD or the Spec path, so it is not an Implementation Result. This is a defect of the State binding, not of the file: the Result bootstrap binds specs/<feature>/result.md. Report it; the State is never edited by hand.`, repair: "Report it; the State is never edited by hand." };
  }
  const observed = physicalRebindFile(dir, binding?.path);
  if (observed === null) {
    let detail = "does not exist or is not a safe repository-relative path";
    try {
      const info = lstatSync(join(dir, path));
      detail = info.isSymbolicLink() ? "is a symbolic link" : !info.isFile() ? "is not a regular file" : info.nlink !== 1 ? "has more than one hard link"
        : "changed while it was read, or a directory above it is a symbolic link";
    } catch { /* the default detail */ }
    return { cause: "missing-or-unsafe", text: `missing-or-unsafe: the bound Result ${path} ${detail}; a Result must be one regular file with a single link. ${restore}`, repair: restore };
  }
  const size = observed.bytes.byteLength;
  if (size < 1 || size > CONTINUITY_RESULT_MAX_BYTES) {
    return { cause: "empty-or-oversized", text: `empty-or-oversized: the bound Result ${path} ${size < 1 ? "is empty (0 bytes)" : `is ${size} bytes, larger than ${CONTINUITY_RESULT_MAX_BYTES} bytes`}. ${restore}`, repair: restore };
  }
  if (observed.sha256 !== binding?.sha256) {
    return { cause: "digest-changed", text: `digest-changed: the bound Result ${path} no longer has the bytes the State binds (bound ${bound}, current ${observed.sha256.slice(0, 12)}). A commit or revert of the Result after the Result bootstrap changes the bytes the State binds, and so does any later edit. No Pipeline entry moves the binding to a changed file. ${restore}`, repair: restore };
  }
  return null;
}

function resultClosePlanPayload(root, request, resultFile, expectedStateSha256,
  expectedPostStateSha256, updatedAt) {
  return {
    schema: RESULT_CLOSE_PLAN_SCHEMA,
    root,
    featureId: request.featureId,
    expectedRevision: request.expectedRevision,
    preimage: {
      stateSha256: expectedStateSha256,
      authorityResult: null,
      queueAction: "review",
    },
    result: {
      path: request.result.path,
      sha256: request.result.sha256,
      identity: resultFile.identity,
    },
    postimage: {
      stateSha256: expectedPostStateSha256,
      revision: request.expectedRevision + 1,
      authorityResult: request.result,
      queueAction: "close",
      resume: {
        mode: "immediate",
        sourceRevision: request.expectedRevision + 1,
        reasonCode: "active-turn",
      },
      updatedAt,
    },
  };
}

function approvedResultCloseRoot(state, request) {
  const lifecycle = derivePlanLifecycle(state);
  return lifecycle.ok
    && lifecycle.status === "implementing"
    && state.planApproved === true
    && state.activeFeature?.id === request.featureId
    && state.activeFeature?.phase === "implementation"
    && state.continuity?.featureId === request.featureId;
}

function buildResultClosePlan(dir, request, existing, updatedAt) {
  if (existing.status !== "ok" || !approvedResultCloseRoot(existing.state, request)
    || !canonicalIso(updatedAt)) return { ok: false, code: "PS-RESULT-CLOSE-STATE" };
  const resultFile = observeResultCloseArtifact(dir, request.result);
  if (resultFile === null
    || request.result.path === existing.state.continuity.authority.prd.path
    || request.result.path === existing.state.continuity.authority.spec.path) {
    return { ok: false, code: "PS-RESULT-CLOSE-RESULT", cause: diagnoseResultCloseBinding(dir, request.result, existing.state.continuity.authority.prd.path, existing.state.continuity.authority.spec.path)?.text };
  }
  const transition = bindContinuityResultForClose(
    existing.state.continuity,
    { expectedRevision: request.expectedRevision, result: request.result },
    request.featureId,
  );
  if (!transition.ok || transition.code !== "CS-RESULT-CLOSE-APPLIED") {
    return { ok: false, code: transition.code };
  }
  const nextState = clearGateEstimateForMutation({
    ...existing.state,
    continuity: transition.state,
    updatedAt,
  });
  const expectedStateSha256 = sha256Bytes(existing.raw);
  const expectedPostStateSha256 = sha256Bytes(JSON.stringify(nextState, null, 2) + "\n");
  const payload = resultClosePlanPayload(
    realpathSync(resolve(dir)),
    request,
    resultFile,
    expectedStateSha256,
    expectedPostStateSha256,
    updatedAt,
  );
  return {
    ok: true,
    payload,
    planSha256: sha256Bytes(JSON.stringify(payload)),
    resultFile,
    nextState,
  };
}

function resultCloseApplyPayload(dir, request, apply, resultFile) {
  return resultClosePlanPayload(
    realpathSync(resolve(dir)),
    request,
    resultFile,
    apply.expectedStateSha256,
    apply.expectedPostStateSha256,
    apply.updatedAt,
  );
}

function exactResultCloseReplay(state, request, apply) {
  if (!approvedResultCloseRoot(state, request) || state.updatedAt !== apply.updatedAt) return false;
  const replay = bindContinuityResultForClose(
    state.continuity,
    { expectedRevision: request.expectedRevision, result: request.result },
    request.featureId,
  );
  return replay.ok && replay.code === "CS-RESULT-CLOSE-REPLAY";
}

export function runResultCloseCommand(sub, rest, deps) {
  const plannedRequest = sub === "continuity-result-close-plan" ? parseResultClosePlan(rest) : null;
  const apply = sub === "continuity-result-close-apply" ? parseResultCloseApply(rest) : null;
  if (sub === "continuity-result-close-plan" && plannedRequest === null) {
    console.error("Error: Result-close plan requires exact --feature-id, --expected-revision, --result-path and --result-sha256 bindings.");
    return 2;
  }
  if (sub === "continuity-result-close-apply" && apply === null) {
    console.error("Error: Result-close apply requires the complete returned action and --activate confirmation.");
    return 2;
  }
  if (plannedRequest !== null) {
    const updatedAt = deps.now();
    const planned = buildResultClosePlan(deps.dir, plannedRequest, readStateRaw(deps.dir), updatedAt);
    if (!planned.ok) {
      console.error(`Error: Result-close plan refused (${planned.code}${planned.cause ? `: ${planned.cause}` : ""}); zero mutation.`);
      return 2;
    }
    const writer = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
    console.log(JSON.stringify({
      ...planned.payload,
      planSha256: planned.planSha256,
      applyAction: {
        executable: process.execPath,
        argv: [
          writer,
          "continuity-result-close-apply",
          "--feature-id", plannedRequest.featureId,
          "--expected-revision", String(plannedRequest.expectedRevision),
          "--result-path", plannedRequest.result.path,
          "--result-sha256", plannedRequest.result.sha256,
          "--expected-state-sha256", planned.payload.preimage.stateSha256,
          "--expected-post-state-sha256", planned.payload.postimage.stateSha256,
          "--updated-at", planned.payload.postimage.updatedAt,
          "--plan-sha256", planned.planSha256,
          "--activate",
        ],
        mutation: true,
        requiresConfirmation: true,
        requiresHostBoundary: true,
        expected: { schema: RESULT_CLOSE_APPLY_SCHEMA, statuses: ["applied", "replayed"] },
      },
    }, null, 2));
    return 0;
  }

  const request = {
    featureId: apply.featureId,
    expectedRevision: apply.expectedRevision,
    result: apply.result,
  };
  const lock = acquireContinuityLock(deps.dir, RESULT_CLOSE_LOCK_TOKEN, deps);
  if (!lock.ok) {
    console.error(`Error: Result-close apply refused (${lock.code}); zero mutation.`);
    return 2;
  }
  try {
    const resultFile = observeResultCloseArtifact(deps.dir, request.result);
    if (resultFile === null) {
      const state = readStateRaw(deps.dir);
      const cause = state.status === "ok" ? diagnoseResultCloseBinding(deps.dir, request.result, state.state.continuity?.authority?.prd?.path, state.state.continuity?.authority?.spec?.path)?.text : undefined;
      console.error(`Error: Result-close apply refused (PS-RESULT-CLOSE-RESULT${cause ? `: ${cause}` : ""}); zero mutation.`);
      return 2;
    }
    const payload = resultCloseApplyPayload(deps.dir, request, apply, resultFile);
    if (sha256Bytes(JSON.stringify(payload)) !== apply.planSha256) {
      console.error("Error: Result-close apply plan digest is stale or conflicting; zero mutation.");
      return 2;
    }
    const current = readStateRaw(deps.dir);
    if (current.status !== "ok") {
      console.error("Error: Result-close apply State is unavailable or malformed; zero mutation.");
      return 2;
    }
    const currentSha256 = sha256Bytes(current.raw);
    if (currentSha256 === apply.expectedPostStateSha256) {
      if (!exactResultCloseReplay(current.state, request, apply)) {
        console.error("Error: Result-close replay postimage is invalid; zero mutation.");
        return 2;
      }
      console.log(JSON.stringify({
        schema: RESULT_CLOSE_APPLY_SCHEMA,
        status: "replayed",
        featureId: request.featureId,
        revision: current.state.continuity.revision,
        stateSha256: currentSha256,
        result: request.result,
        queueAction: "close",
        completion: featureClosureProgress("close"),
      }));
      return 0;
    }
    if (currentSha256 !== apply.expectedStateSha256) {
      console.error("Error: Result-close apply preimage is stale; zero mutation.");
      return 2;
    }
    const rebuilt = buildResultClosePlan(deps.dir, request, current, apply.updatedAt);
    if (!rebuilt.ok || rebuilt.planSha256 !== apply.planSha256
      || rebuilt.payload.postimage.stateSha256 !== apply.expectedPostStateSha256
      || !sameJson(rebuilt.resultFile.identity, resultFile.identity)) {
      console.error("Error: Result-close apply inputs drifted; zero mutation.");
      return 2;
    }
    const finalResultProbe = observeResultCloseArtifact(deps.dir, request.result);
    if (finalResultProbe === null || !sameJson(finalResultProbe.identity, resultFile.identity)) {
      console.error("Error: Result-close Result bytes or physical identity drifted; zero mutation.");
      return 2;
    }
    const written = psFacadeOps.atomicWriteContinuityState(deps.dir, rebuilt.nextState, lock, deps);
    if (!written.ok) {
      console.error(`Error: Result-close State write unresolved (${written.code}); inspect before retry.`);
      return 2;
    }
    const persisted = readStateRaw(deps.dir);
    const persistedResult = observeResultCloseArtifact(deps.dir, request.result);
    if (persisted.status !== "ok"
      || sha256Bytes(persisted.raw) !== apply.expectedPostStateSha256
      || !exactResultCloseReplay(persisted.state, request, apply)
      || persistedResult === null
      || !sameJson(persistedResult.identity, resultFile.identity)) {
      console.error("Error: Result-close postimage readback is unresolved; inspect before retry.");
      return 2;
    }
    console.log(JSON.stringify({
      schema: RESULT_CLOSE_APPLY_SCHEMA,
      status: "applied",
      featureId: request.featureId,
      revision: persisted.state.continuity.revision,
      stateSha256: apply.expectedPostStateSha256,
      result: request.result,
      queueAction: "close",
      completion: featureClosureProgress("close"),
    }));
    return 0;
  } finally {
    psFacadeOps.releaseContinuityLock(lock);
  }
}

// ---- AC-047-28: deliberately narrow stale PRD-marker / PO authority rebind ----

export const PO_REBIND_PLAN_SCHEMA = "pipeline.po-authority-rebind-plan.v1";

export const PO_ACK_APPLY_SCHEMA = "pipeline.po-authority-acknowledge-apply.v1";

// AGY-CF-BL15 (backlog/items/2026-08-28-a-gate-should-not-demand-a-human-name-
// typed-byte-exactly.md): the value po-authority-acknowledge-apply's chat gate
// compares the typed answer against. Was `expected: apply.by` -- a person's
// name: arbitrary Unicode, arbitrary length, and, as the Windows lockout fixed
// by decodeTypedLine() showed, not reliably reproducible through every
// terminal's input path. `requireAttendedChatGateConfirmation`'s security
// property is TTY-ness of fd 0 (an attended human is present), not secrecy of
// the expected string -- so a short, fixed, ASCII literal proves the same
// attendance with none of a name's encoding/normalization/homoglyph baggage.
// Converges on the shape kickoff's --language/--profile gate and
// human-guard-override's activation gate already use: a short bounded ASCII
// token, never free-form identity text. `by` stays fully disclosed, unchanged,
// in the confirmation summary below -- only the COMPARED value changes; what
// the approval is bound to (plan-sha256/updated-at) is untouched.
export const PO_ACK_APPLY_CONFIRMATION_TOKEN = "CONFIRM";

export const PO_DECISION_PLAN_SCHEMA = "pipeline.po-authority-decision-plan.v1";

export const PO_DECISION_SELECTION_SCHEMA = "pipeline.po-authority-selection.v1";

export const PO_REBIND_LOCK_TOKEN = "pipeline-po-authority-rebind-v1";

export const PO_REBIND_TXN_SCHEMA = "pipeline.po-authority-rebind-transaction.v1";

export const PO_REBIND_RUNNERS = new Set(["claude", "codex", "antigravity"]);

export const PO_LANGUAGE_MARKER_RE = /^<!-- po-language: ([a-z]{2}) -->$/gmu;

const PO_PROFILE_SCHEMA = "pipeline.po-gate-authority-evidence.v1";

const PO_PROFILE_KEYS = ["schema", "humanFacing", "sourceSha256", "runtimeSha256", "receiptSha256", "repositoryFingerprint"];

export function rebindTransactionPath(dir) { return `${statePath(dir)}.po-authority-rebind.v1`; }

export function replaceRebindMarker(prdBytes, marker, specSha256) {
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(prdBytes); } catch { return null; }
  const observed = rebindMarker(text);
  if (observed === null || observed.digest !== marker.digest || observed.index !== marker.index || observed.length !== marker.length) return null;
  const replacement = `<!-- technical-spec-sha256: ${specSha256} -->`;
  return Buffer.from(`${text.slice(0, marker.index)}${replacement}${text.slice(marker.index + marker.length)}`, "utf8");
}

export function validCurrentPoProfile(profile) {
  const value = profile?.value;
  return profile?.ok === true
    && exactObjectKeys(value, PO_PROFILE_KEYS)
    && value.schema === PO_PROFILE_SCHEMA
    && new Set(["de", "en"]).has(value.humanFacing)
    && SHA256_RE.test(value.sourceSha256)
    && SHA256_RE.test(value.runtimeSha256)
    && SHA256_RE.test(value.receiptSha256)
    && SHA256_RE.test(value.repositoryFingerprint)
    ? value
    : null;
}

export function continuityRefusal(code, state) {
  return isDraftAuthority(state?.continuity) ? { ok: false, code, exits: readAuthoritySeal(state.continuity.authority).exits } : { ok: false, code };
}

export const FEATURE_PACKAGE_INSPECT_SCHEMA = "pipeline.feature-package-inspect.v1";

function sealSourceBootstrapJournalRetirement(paths,deps) {
  const data=psFacadeOps.currentPortFrame()?.executingCompanion;
  if(!data)return;
  if(data.entry !== "continuity-result-bootstrap-apply" || paths.root !== data.repository.commonDir
    || paths.journal !== join(data.repository.commonDir,"agent-pipeline","result-bootstrap","journal"))
    stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-bootstrap-retirement-source-path");
  const apply=parseResultBootstrapApply(data.argv.slice(1));
  const authenticated=loadBootstrapJournal(data.repository.primaryRoot,deps);
  const effect=data.effects.find(effect=>effect.scope === "common" && effect.path === "agent-pipeline/result-bootstrap/journal");
  const physical=stateCompanionImage(data.repository,effect);
  const key="common/agent-pipeline/result-bootstrap/journal",published=data.seals.get(key);
  const state=readStateRaw(data.repository.primaryRoot);
  const result=authenticated.journal && physicalRebindFile(data.repository.primaryRoot,authenticated.journal.result.path);
  const repair=loadLegacyResultRepairJournal(paths,authenticated.key);
  const repaired=repair.ok && repair.record
    && repair.record.planSha256===apply?.planSha256
    && repair.record.oldResultSha256===authenticated.journal?.result.sha256
    && state.status==="ok" && sha256Bytes(state.raw)===repair.record.newStateSha256
    && result?.sha256===repair.record.newResultSha256;
  if(!apply || !authenticated.ok || !authenticated.journal || !physical.bytes
    || authenticated.journal.planSha256!==apply.planSha256
    || authenticated.journal.stateSha256!==apply.expectedStateSha256
    || authenticated.journal.postStateSha256!==apply.expectedPostStateSha256
    || !(repaired || (state.status==="ok" && sha256Bytes(state.raw)===apply.expectedPostStateSha256
      && result?.sha256===authenticated.journal.result.sha256))
    || (published ? !physical.bytes.equals(published) : !statePushEqual(physical.image,effect.preimage)))
    stateAuthorityFailure("SDC-AUTHORITY-HELD","companion-bootstrap-authenticated-retirement-unavailable");
  if(data.bootstrapJournalRetired)stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-bootstrap-repeated-retirement");
  data.bootstrapJournalRetired=true;
}

function sealSourceBootstrapRepairJournalRetirement(paths) {
  const data=psFacadeOps.currentPortFrame()?.executingCompanion;
  if(!data)return;
  if(data.entry!=="continuity-result-bootstrap-apply" || paths.root!==data.repository.commonDir
    || paths.repairJournal!==join(data.repository.commonDir,"agent-pipeline","result-bootstrap","legacy-repair-journal"))
    stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-bootstrap-repair-retirement-path");
  const key=readPrivateBootstrap(paths.key),repair=loadLegacyResultRepairJournal(paths,key);
  const state=readStateRaw(data.repository.primaryRoot);
  const result=state.status==="ok"?physicalRebindFile(data.repository.primaryRoot,state.state.continuity?.authority?.result?.path):null;
  if(!repair.ok || !repair.record || state.status!=="ok"
    || sha256Bytes(state.raw)!==repair.record.newStateSha256
    || result?.sha256!==repair.record.newResultSha256)
    stateAuthorityFailure("SDC-AUTHORITY-HELD","companion-bootstrap-repair-retirement-proof");
  data.bootstrapRepairJournalRetired=true;
}
