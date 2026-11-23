// SPDX-License-Identifier: SUL-1.0
// Guard module "human-guard-override-c34-8-core" (layer 7), split out of human-guard-override.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, lstatSync, openSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { isWellFormedEd25519PublicKey, readHumanApprovalMode } from "./critical-human-proof-policy.mjs";
import { verifyPoApprovalProof } from "./po-approval-proof.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import * as sessionAuthorityRegistry from "./session-authority-registry.mjs";
import { fail } from "./human-guard-override-patch-core.mjs";
import { HGO_SIGNATURE_REASON, NATIVE_CAPABILITY_SCHEMA, NATIVE_PLAN_SCHEMA, NATIVE_REQUEST_SCHEMA, REQUEST_SCHEMA, SHA256, canonical, controlPathTopology, exactKeys, externalLocalMarketplaceObservation, isPipelineSourceRoot, key, localPluginInstallSourceObservation, physicalRoot, pluginSourceTreeSha256, safePrivateFile, secureDirectory, sha, storage, toolInputIdentitySha256, topology, writeAtomic } from "./human-guard-override-c34-1-core.mjs";
import { assertNativeTargets, assertRawDenials, authorEligiblePaths, captureNativeTargetPreimages, crossBoundaryTarget, crossRepositoryTargetRoot, denialDigests, exactLocalPluginInstall, filterGovernanceEventsStatus, nativeTargetsValid, pluginIdentity, policyIdentity, repositoryObservation, safePath, separatorNormalized } from "./human-guard-override-c34-2-core.mjs";
import { capabilityPath, classifyNonLiftableGuardDenials, commandDisclosureFields, eligibility, lifecycleNotReadyRecovery, nativeRepositoryMatches, planPath, requestPath } from "./human-guard-override-c34-3-core.mjs";
import { acquireAuditLock, appendAudit, auditLockOwnerState, localAuditLockOwner, releaseOwnedAuditLock, resolveAuditLockHost, validatedPlan } from "./human-guard-override-c34-4-core.mjs";
import { capabilityMac, disclosureIndexPath, hasAuthorizedAuditEntry, hgoAuthorityDirectory, hgoAuthorityFailure, hgoLegacyControlOperation, validatedCapability, validatedRequest } from "./human-guard-override-c34-5-core.mjs";
import { BRIEFED_TEST_AUTHORIZATION_SCHEMA, BRIEFED_TEST_CHANGE_KIND, boundedDisclosureJson, boundedDisclosureRecord, briefedAuthorizationId, briefedTestIntent, buildHumanGuardOverrideSignatureIntent, canonicalBriefedTarget, hgoAuthorityDirectPublication, hgoAuthorityExecuting, hgoAuthorityWriteHold, recognizedBriefedSigner, validatedDisclosureIndex } from "./human-guard-override-c34-6-core.mjs";
import { HGO_SUMMARY_MAX_LINES, HGO_SUMMARY_MAX_LINE_CHARS, HGO_SUMMARY_MAX_PATHS, HGO_SUMMARY_MAX_RATIONALE_CHARS, hgoConsumptionBoundary, hgoDisplayText, hgoRedactDisclosure } from "./human-guard-override-c34-7-core.mjs";

export function consumeHumanGuardOverrideCore({
  rootDir,
  pluginRoot,
  provider = "codex",
  toolName,
  toolInput,
  denials,
  nowMs = Date.now(),
  spawn = spawnSync,
  codexSpawn = spawnSync,
} = {}) {
  assertRawDenials(denials);
  const pureRecovery = classifyNonLiftableGuardDenials(denials);
  if (pureRecovery !== null) return pureRecovery;
  const lifecycleRecovery = lifecycleNotReadyRecovery(denials);
  if (lifecycleRecovery !== null) return lifecycleRecovery;
  // NVA-CROSSREPOLEDGER-1: this is the OTHER entry point codex-pretool-guard.mjs calls
  // automatically with `rootDir: projectRoot`, when the agent retries the exact same
  // guarded command after obtaining a capability -- see recordHumanGuardDenial()'s
  // identical rebinding above and crossRepositoryTargetRoot()'s header. Re-derive the
  // same classification here from `toolName`/`toolInput` (both already parameters of
  // this function) so a "cross-repository-target" command's TOKEN consumption binds to
  // the same target repository its denial/plan/authorization were bound to, rather than
  // to the coordinator's own root. Every failure along the way (an invalid rootDir, a
  // classification this module cannot complete) resolves to `null` here, never a throw
  // -- the EXISTING topology(rootDir, spawn) attempt below, and its own existing
  // fallback chain, is what actually decides whether the operation proceeds, exactly as
  // before this fix for every other command class.
  let crossRepositoryRoot = null;
  try {
    const physicalRootDir = physicalRoot(rootDir);
    const eligible = eligibility(physicalRootDir, toolName, toolInput);
    if (eligible.eligible && eligible.commandClass === "cross-repository-target") {
      crossRepositoryRoot = crossRepositoryTargetRoot(eligible.crossBoundaryTarget, spawn);
    }
  } catch { crossRepositoryRoot = null; }
  let repo;
  try { repo = topology(crossRepositoryRoot ?? rootDir, spawn); }
  catch {
    try { repo = controlPathTopology(rootDir); }
    catch { return { status: "absent" }; }
  }
  // Nothing can be consumed when no capability file exists, and the consumption below answers `absent` for that case without writing
  // anything. Entering its boundary first takes the registry lock and reads the whole registry (about a hundred native process starts, two
  // minutes, on Windows) just to find an empty directory, and every refused command with no armed capability paid that before its
  // refusal could be printed. This is the same plain directory read the consumption starts with, made before the boundary instead of
  // inside it; it creates nothing. Only a directory that is not there answers `absent` here; a file where a directory belongs
  // (ENOTDIR) or any other fault is a persistence anomaly and goes on to the boundary, which fails closed with its typed code.
  // A used capability stays on disk with the status `consumed`, so on a machine that ever ran a ceremony the directory is never empty and
  // the check above alone never fires (a Windows consumer still paid 84 s and 189 native starts for one refused command). The consumption
  // below skips, before any lock or audit row, every capability that is not `armed` or is bound to another tool, so a store in which no
  // readable file is an armed capability for this tool answers `absent` there too; the same plain reads decide it here. A file that cannot
  // be read or parsed, or any other fault, is not decided here and goes on to the boundary, which validates and records it.
  try {
    const capabilitiesDir = join(repo.common, "agent-pipeline", "human-guard-overrides", "capabilities");
    const names = readdirSync(capabilitiesDir).filter((name) => name.endsWith(".json"));
    let decidable = true;
    for (const name of names) {
      let record;
      try { record = JSON.parse(readFileSync(join(capabilitiesDir, name), "utf8")); }
      catch { decidable = false; break; }
      if (record === null || typeof record !== "object" || Array.isArray(record)) { decidable = false; break; }
      if (record.status === "armed" && record.toolName === toolName) { decidable = false; break; }
    }
    if (decidable) return { status: "absent" };
  } catch (error) {
    if (error?.code === "ENOENT") return { status: "absent" };
  }
  return hgoConsumptionBoundary(repo, () => {
  const paths = storage(repo.common);
  const toolInputSha256 = toolInputIdentitySha256(toolName, toolInput);
  const currentDenialDigests = denialDigests(denials);
  const files = [];
  let replanRequired = false;
  let driftReplanRequired = false;
  let inputMismatch = null;
  const nonMatching = [];
  // NVA-SIGDISCLOSE-1 Finding 6: a capability file this process cannot read or validate
  // at all (unreadable, malformed JSON, a stale/wrong schema version, a bad MAC) is
  // SKIPPED and RECORDED here, never treated as a whole-store failure. Before this fix,
  // the very first unreadable/invalid record aborted the entire enumeration with
  // `return`, hiding every other, otherwise-valid armed capability that happened to sort
  // after it -- a single leftover v1 file could silence a perfectly good v2 one. A record
  // that IS read and validated successfully but simply does not match this call (wrong
  // tool, wrong input, expired, drifted, wrong denials) never becomes usable merely
  // because enumeration continues. Expired/drifted matching records are separately
  // authenticated, refused and audited before later candidates are considered.
  const skippedInvalidRecords = [];
  try {
    files.push(...readdirSync(paths.capabilities).filter((name) => name.endsWith(".json")).sort());
  } catch { return { status: "absent" }; }
  // The full verdict for one authenticated capability against this call: plugin-install shape,
  // expiry and every drift check. Moved out of the scan loop unchanged (ALF-K22) so the matching
  // candidate and the no-match fallback below evaluate a capability through ONE code path.
  const examineCapability = (capability) => {
    const plugin = pluginIdentity(pluginRoot, provider);
    const policy = policyIdentity(repo.root, pluginRoot, denials);
    const isLocalPluginInstall = capability.mode === "global-plugin-install";
    if (isLocalPluginInstall && !exactLocalPluginInstall(toolName, toolInput, repo.root)) {
      return { shapeRefused: true };
    }
    const repository = isLocalPluginInstall
      ? localPluginInstallSourceObservation(repo, { spawn: codexSpawn })
      : repositoryObservation(repo.root, spawn, repo.planningDeadline);
    const expired = new Date(capability.expiresAt).getTime() <= nowMs;
    let nativeTargetDrift = false;
    if (capability.schema === NATIVE_CAPABILITY_SCHEMA) {
      try {
        // ALF-B6-HGO: the tool call is reclassified from the SAME vantage point
        // recordHumanGuardDenial() classified it from. Under the cross-repository class that
        // is the coordinating session's own root, not the bound target repository: against
        // the target the identical absolute paths read as an in-root patch with relative
        // paths and could never equal the recorded set. Every other class keeps the bound
        // root. The kind must also be the recorded kind, not merely any admissible kind: a
        // standard capability needs a standard reclassification of its recorded command
        // class, an author-repair capability needs the fully resolved author-repair
        // reclassification over its own bound source root.
        const reclassified = eligibility(
          capability.commandClass === "cross-repository-target" ? physicalRoot(rootDir) : repo.root,
          toolName, toolInput, { selectedAuthorSourceRoot: capability.authorSourceRoot });
        const sameKind = capability.mode === "pipeline-author-repair"
          ? reclassified.mode === "pipeline-author-repair" && reclassified.sourceRoot === capability.authorSourceRoot
          : reclassified.mode === "standard"
            && (reclassified.commandClass ?? "exact-project-action") === capability.commandClass;
        if (!reclassified.eligible || canonical(reclassified.paths) !== canonical(capability.eligiblePaths) || !sameKind) nativeTargetDrift = true;
        assertNativeTargets(repo.root, capability);
      } catch { nativeTargetDrift = true; }
    }
    const driftChecks = {
      status: capability.status !== "armed",
      root: capability.root !== repo.root,
      toolName: capability.toolName !== toolName,
      toolInputSha256: capability.toolInputSha256 !== toolInputSha256,
      denials: canonical(capability.denials) !== canonical(currentDenialDigests),
      plugin: canonical(capability.plugin) !== canonical(plugin),
      policy: canonical(capability.policy) !== canonical(policy),
      repository: capability.schema === NATIVE_CAPABILITY_SCHEMA
        ? !nativeRepositoryMatches(capability.repository, repository)
        : canonical(capability.repository) !== canonical(repository),
      ...(capability.schema === NATIVE_CAPABILITY_SCHEMA ? { nativeTargets: nativeTargetDrift } : {}),
      authorEligiblePaths: capability.mode === "pipeline-author-repair"
        && authorEligiblePaths(repo.root, capability.eligiblePaths, capability.authorSourceRoot) === null,
    };
    const drifted = Object.entries(driftChecks).some(([check, changed]) => check !== "toolInputSha256" && changed);
    return { shapeRefused: false, expired, driftChecks, drifted };
  };
  for (const name of files) {
    const planSha256 = name.slice(0, -5);
    if (!SHA256.test(planSha256)) continue;
    const path = capabilityPath(paths, planSha256);
    let capability;
    try { capability = validatedCapability(paths, path); }
    catch (error) {
      skippedInvalidRecords.push({ planSha256, code: error?.code ?? "HGO-CAPABILITY" });
      continue;
    }
    if (capability.status !== "armed" || capability.toolName !== toolName) continue;
    // ALF-K22 (PO decision 2026-10-22, "skip non-matching capabilities first"): a capability bound
    // to a DIFFERENT tool input is not the requested action. It is set aside here, before any lock,
    // drift computation or audit row, so a sibling signed for another action can neither be
    // reclassified against this call's input (a spurious [toolInputSha256, nativeTargets] HGO-DRIFT
    // row) nor mask the matching capability's own expired/drifted verdict. If nothing matches, the
    // set-aside records are evaluated read-only after this loop.
    // AC-160 (r2): the denial digests are compared only AFTER the request binding (tool, tool input)
    // identified the intended capability. A capability for another input whose denials also differ
    // stays silently skipped; one that matches the call but whose denial digests drifted is NOT
    // skipped -- it falls through to examineCapability(), which reports `denials` among the
    // driftedChecks and refuses with the existing HGO-DRIFT, without consuming the capability.
    if (capability.toolInputSha256 !== toolInputSha256) {
      if (canonical(capability.denials) === canonical(currentDenialDigests)) nonMatching.push({ path });
      continue;
    }
    const lock = join(paths.locks, `${planSha256}.lock`);
    let lockFd;
    try { lockFd = openSync(lock, "wx", 0o600); }
    catch { return { status: "invalid", code: "HGO-CONCURRENT-CONSUME" }; }
    try {
      capability = validatedCapability(paths, path);
      let authorized = false;
      try { authorized = hasAuthorizedAuditEntry(paths, capability); }
      catch { return { status: "invalid", code: "HGO-AUDIT" }; }
      if (!authorized) {
        return { status: "invalid", code: "HGO-AUDIT" };
      }
      const examined = examineCapability(capability);
      if (examined.shapeRefused) return { status: "replan", code: "HGO-PLUGIN-INSTALL-SHAPE" };
      const { expired, driftChecks, drifted } = examined;
      if (expired || drifted) {
        appendAudit(paths, {
          type: expired ? "expired" : "rejected",
          at: new Date(nowMs).toISOString(),
          requestSha256: capability.requestSha256,
          planSha256,
          reasonSha256: capability.reasonSha256,
          code: expired ? "HGO-EXPIRED" : "HGO-DRIFT",
          ...(drifted && !expired
            ? { driftedChecks: Object.keys(driftChecks).filter((key) => driftChecks[key]) }
            : {}),
        });
        if (expired) {
          replanRequired = true;
          continue;
        }
        // An authenticated stale match is refused and audited, but cannot hide
        // a separately authorized matching capability later in the store.
        driftReplanRequired = true;
        continue;
      }
      const consumedCore = {
        ...capability,
        status: "consumed",
        consumedAt: new Date(nowMs).toISOString(),
      };
      delete consumedCore.mac;
      const consumed = {
        ...consumedCore,
        mac: capabilityMac(key(paths), consumedCore),
      };
      writeAtomic(path, Buffer.from(`${JSON.stringify(consumed)}\n`, "utf8"));
      appendAudit(paths, {
        type: "consumed",
        at: consumed.consumedAt,
        requestSha256: capability.requestSha256,
        planSha256,
        reasonSha256: capability.reasonSha256,
        mode: capability.mode,
        authorSourceRoot: capability.authorSourceRoot,
      });
      return {
        status: "consumed", planSha256, requestSha256: capability.requestSha256,
        ...(skippedInvalidRecords.length ? { skippedInvalidRecords } : {}),
      };
    } finally {
      if (lockFd !== undefined) closeSync(lockFd);
      try { unlinkSync(lock); } catch {}
    }
  }
  // ALF-K22: no capability matched the presented input. Only now are the set-aside, differently
  // bound capabilities evaluated, through the same examineCapability() and in the same order as
  // before, to derive the same no-match refusal as before (HGO-DRIFT, HGO-EXPIRED, HGO-INPUT-MISMATCH
  // or absent) -- but READ-ONLY: no lock, no audit row, no write. They rank below any verdict a
  // matching capability already produced (the loop above only reaches here with none consumed), so
  // they can no longer mask a matching capability's expired/drifted result. Bound hashes are still
  // disclosed only for an authenticated capability whose own context is current.
  for (const { path } of driftReplanRequired || replanRequired ? [] : nonMatching) {
    let capability;
    try { capability = validatedCapability(paths, path); }
    catch { continue; }
    if (capability.status !== "armed") continue;
    let authorized = false;
    try { authorized = hasAuthorizedAuditEntry(paths, capability); }
    catch { return { status: "invalid", code: "HGO-AUDIT" }; }
    if (!authorized) return { status: "invalid", code: "HGO-AUDIT" };
    const examined = examineCapability(capability);
    if (examined.shapeRefused) return { status: "replan", code: "HGO-PLUGIN-INSTALL-SHAPE" };
    if (examined.expired) { replanRequired = true; continue; }
    if (examined.drifted) { driftReplanRequired = true; continue; }
    inputMismatch ??= {
      schema: "pipeline.human-guard-override-input-mismatch.v1",
      code: "HGO-INPUT-MISMATCH",
      requestSha256: capability.requestSha256,
      planSha256: capability.planSha256,
      expectedToolInputSha256: capability.toolInputSha256,
      observedToolInputSha256: toolInputSha256,
      differingInputs: ["toolInputSha256"],
    };
  }
  return {
    ...(driftReplanRequired ? { status: "replan", code: "HGO-DRIFT" }
      : replanRequired ? { status: "replan", code: "HGO-EXPIRED" }
      : inputMismatch ? { status: "replan", code: "HGO-INPUT-MISMATCH", inputMismatch } : { status: "absent" }),
    ...(skippedInvalidRecords.length ? { skippedInvalidRecords } : {}),
  };
  });
}

function readIndexedDisclosurePlan({repo,intentSha256,nowMs}) {
  const base = join(repo.common,"agent-pipeline","human-guard-overrides"), paths = {base,requests:join(base,"requests"),plans:join(base,"plans")};
  for (const path of [base,paths.requests,paths.plans]) hgoAuthorityDirectory(path);
  const index = validatedDisclosureIndex(disclosureIndexPath(paths,intentSha256));
  if (index.root !== repo.root || index.intentSha256 !== intentSha256 || Date.parse(index.expiresAt) <= nowMs) fail("HGO-DISCLOSURE-INDEX", "disclosure index context is stale");
  // Validate the bounded parsed bytes directly; never reopen an unbounded second copy.
  const request = validatedRequest(paths,index.requestSha256,boundedDisclosureJson(requestPath(paths,index.requestSha256)));
  const path = planPath(paths,index.requestSha256,index.authorSourceRoot);
  const physicalPlan = boundedDisclosureRecord(path);
  const planned = validatedPlan(path,physicalPlan.value);
  if (request.root !== repo.root || planned.root !== repo.root || planned.requestSha256 !== index.requestSha256
    || planned.planSha256 !== index.planSha256 || planned.authorSourceRoot !== index.authorSourceRoot || planned.expiresAt !== index.expiresAt
    || planned.toolName !== request.toolName || planned.toolInputSha256 !== request.toolInputSha256
    || canonical(planned.denials) !== canonical(request.denials) || canonical(planned.policy) !== canonical(request.policy)
    || canonical(planned.preview) !== canonical(request.preview) || canonical(planned.eligiblePaths) !== canonical(request.eligiblePaths)
    || canonical(planned.plugin) !== canonical(request.plugin)
    || (planned.schema === NATIVE_PLAN_SCHEMA && canonical(planned.nativeTargets) !== canonical(request.nativeTargets))) fail("HGO-DISCLOSURE-INDEX", "disclosure index does not bind its original request and plan");
  const reasonSha256=sha(Buffer.from(HGO_SIGNATURE_REASON,"utf8"));
  const selection={schema:"pipeline.human-guard-override-authorization-selection.v1",requestSha256:index.requestSha256,planSha256:index.planSha256,reasonSha256};
  const prepared={...selection,selectionSha256:sha(selection)};
  const intent=buildHumanGuardOverrideSignatureIntent({prepared,planned});
  if (intent.sha256 !== intentSha256 || prepared.selectionSha256 !== index.selectionSha256 || reasonSha256 !== index.reasonSha256) fail("HGO-DISCLOSURE-INDEX", "disclosure intent does not rederive");
  return {planned, materialArtifact: {path, sha256: physicalPlan.sha256, bytes: physicalPlan.bytes},
    requestBinding: {requestSha256: index.requestSha256, planSha256: index.planSha256, selectionSha256: index.selectionSha256}};
}

function hgoDisplayTimestamp(value) {
  try {
    const iso = new Date(value).toISOString();
    return typeof iso === "string" ? iso : String(value);
  } catch { return String(value); }
}

function hgoClipLines(lines) {
  return lines.slice(0, HGO_SUMMARY_MAX_LINES).map((line) => {
    const flat = String(line).replace(/\p{C}/gu, " ");
    return flat.length <= HGO_SUMMARY_MAX_LINE_CHARS ? flat : `${flat.slice(0, HGO_SUMMARY_MAX_LINE_CHARS - 3)}...`;
  });
}

function unresolvedHumanGuardOverrideSelection(code) {
  return { resolved: false, code, lines: [] };
}

/**
 * Resolves the HGO signature-mode request recorded in this repository for
 * `intentSha256` and renders a bounded, purely-read summary of it -- the eligible
 * paths, the denying guard's rationale, and the expiry, exactly the three things
 * `prepared.decisionPreview`/`planned.preview` already carry (ADR-0059's own
 * "the eligible paths, the denying guard's rationale, and the expiry are all already
 * in the prepared selection's decisionPreview").
 *
 * Looks up one digest-keyed index and bounded original request/persisted plan,
 * recomputes the fixed selection and genuine pure intent, then displays only an
 * exact match. Unknown, stale or unindexed historical digests remain unresolved.
 * This path performs no planning publication, capability activation or store scan.
 */
function describeHumanGuardOverrideSelectionCore({ rootDir, pluginRoot, intentSha256, scriptPath, spawn = spawnSync } = {}, includeFullMaterial = false, signatureRequest = null) {
  try {
    if (!SHA256.test(intentSha256 ?? "")) return unresolvedHumanGuardOverrideSelection("HGO-RECORD-DIGEST-INVALID");
    let repo; try { repo = topology(rootDir,spawn); } catch { return unresolvedHumanGuardOverrideSelection("HGO-RECORD-REPOSITORY-UNAVAILABLE"); }
    let planned, materialArtifact, requestBinding;
    try { ({planned, materialArtifact, requestBinding} = readIndexedDisclosurePlan({repo,intentSha256,nowMs:Date.now()})); }
    catch { return unresolvedHumanGuardOverrideSelection("HGO-RECORD-INDEX-UNAVAILABLE"); }
    if (includeFullMaterial && (signatureRequest === null
      || signatureRequest.requestSha256 !== requestBinding.requestSha256
      || signatureRequest.planSha256 !== requestBinding.planSha256
      || signatureRequest.selectionSha256 !== requestBinding.selectionSha256
      || signatureRequest.intentSha256 !== intentSha256)) return null;
    const pathsTotal = planned.eligiblePaths.length;
    const eligiblePaths = planned.eligiblePaths.slice(0,HGO_SUMMARY_MAX_PATHS).map(path=>hgoDisplayText(path,200).text);
    const pathsNote = pathsTotal > eligiblePaths.length ? " [showing " + eligiblePaths.length + " of " + pathsTotal + "]" : "";
    const rationale = (planned.preview?.guardRationale ?? []).map(({guard,rationale:text})=>{
      const rendered=hgoDisplayText(text,HGO_SUMMARY_MAX_RATIONALE_CHARS);
      return hgoDisplayText(guard,64).text+": \""+rendered.text+"\""+(rendered.truncated?" [truncated]":"");
    }).join("; ");
    // C30J-J28: the structured facts the indexed plan already holds, for the plain-language card; never parsed from the display lines.
    // A value that is not the expected type is left out, so a consumer states only what is there.
    const cardFacts = {
      ...(typeof planned.toolName === "string" ? {toolName: planned.toolName} : {}),
      ...(typeof planned.commandClass === "string" ? {commandClass: planned.commandClass} : {}),
      ...(typeof planned.expiresAt === "string" ? {expiresAt: planned.expiresAt} : {}),
      ...(Array.isArray(planned.eligiblePaths) ? {pathCount: planned.eligiblePaths.length} : {}),
    };
    return {resolved:true,code:"HGO-RECORD-RESOLVED",materialArtifact,requestBinding,cardFacts,
      ...(includeFullMaterial ? {fullReviewMaterial: planned} : {}),lines:hgoClipLines([
      "recorded request: "+(planned.schema===NATIVE_PLAN_SCHEMA?NATIVE_REQUEST_SCHEMA:REQUEST_SCHEMA)+" (tool "+hgoDisplayText(planned.toolName,32).text+", class "+hgoDisplayText(planned.commandClass,64).text+")",
      "eligible paths this override would admit: "+eligiblePaths.join(", ")+pathsNote,
      "denying guard rationale: "+(rationale||"(none recorded)"),
      "window expires at (signed, absolute): "+hgoDisplayTimestamp(planned.expiresAt),
      ...(planned.schema===NATIVE_PLAN_SCHEMA?[]:["legacy whole-worktree binding: sign and deliver serially; unrelated worktree edits invalidate this authorization"]),
    ])};
  } catch { return unresolvedHumanGuardOverrideSelection("HGO-RECORD-UNREADABLE"); }
}

export function describeHumanGuardOverrideSelection({ rootDir, pluginRoot, intentSha256, scriptPath, spawn = spawnSync } = {}) {
  return describeHumanGuardOverrideSelectionCore({rootDir, pluginRoot, intentSha256, scriptPath, spawn}, false);
}

// This pure descriptor accepts only the genuine emitter transport and the
// same original indexed request/plan/selection/intent, never a new grant.
export function describeHumanGuardOverrideSignatureRequest(record, {rootDir, pluginRoot, scriptPath, spawn = spawnSync} = {}) {
  try {
    if (!exactKeys(record, ["schema", "requestSha256", "planSha256", "selectionSha256", "intentSha256"])
      || record.schema !== "pipeline.human-guard-override-signature-digest.v1"
      || ![record.requestSha256, record.planSha256, record.selectionSha256, record.intentSha256].every(value => typeof value === "string" && SHA256.test(value))) return null;
    const description = describeHumanGuardOverrideSelectionCore({rootDir, pluginRoot, scriptPath, spawn, intentSha256: record.intentSha256}, true, record);
    return description?.resolved === true ? description : null;
  } catch { return null; }
}

/** C61: true only for a genuine, unexpired, indexed HGO override whose eligiblePaths include pipeline.user.yaml (GS-1). */
export function isPipelineUserYamlOverrideIntent({ rootDir, pluginRoot, scriptPath, intentSha256 = null, signatureRequest = null, spawn = spawnSync } = {}) {
  const targetsUserYaml = (planned) => Array.isArray(planned?.eligiblePaths)
    && planned.eligiblePaths.some((path) => typeof path === "string" && path.replace(/\\/gu, "/").toLowerCase() === "pipeline.user.yaml");
  try {
    if (signatureRequest !== null && signatureRequest !== undefined) {
      const description = describeHumanGuardOverrideSignatureRequest(signatureRequest, { rootDir, pluginRoot, scriptPath, spawn });
      return description?.resolved === true && targetsUserYaml(description.fullReviewMaterial);
    }
    if (!SHA256.test(intentSha256 ?? "")) return false;
    const repo = topology(rootDir, spawn);
    const { planned } = readIndexedDisclosurePlan({ repo, intentSha256, nowMs: Date.now() });
    return targetsUserYaml(planned);
  } catch { return false; }
}

export const humanGuardOverrideInternals = {
  canonical,
  sha,
  eligibility,
  commandDisclosureFields,
  lifecycleNotReadyRecovery,
  secureDirectory,
  safePrivateFile,
  // NVA-HGOFIX-2: exposed so the suite can drive the win32 platform seam directly, without
  // going through eligibility()'s full argv-parsing path.
  safePath,
  crossBoundaryTarget,
  separatorNormalized,
  filterGovernanceEventsStatus,
  repositoryObservation,
  // Exposed only so Full Verify can directly exercise the local-plugin-install
  // attestation against THIS repository's own, real .claude-plugin/marketplace.json
  // and plugins/pipeline-core tree (Critic finding F1, dispatch CRITIC-REMEDY-09) --
  // without this, the suite's synthetic fixtures could never observe a regression
  // in the real repository manifest.
  isPipelineSourceRoot,
  localPluginInstallSourceObservation,
  // NVA-BL-20: exposed so the suite can drive both external-root outcomes from
  // synthetic fixtures with an injected registry reader, instead of depending on
  // the machine's own Codex registry state, which a test cannot control.
  externalLocalMarketplaceObservation,
  // NVA-MKTHASH-1: exposed so the suite can compute the checkout's own
  // plugin-source tree hash directly, the same value
  // localPluginInstallSourceObservation() threads into
  // externalLocalMarketplaceObservation() as checkoutTreeSha256 -- needed to
  // drive the new directory-copy acceptance path from a direct call to
  // externalLocalMarketplaceObservation(), the way the existing NVA-BL-20
  // link-shaped tests already drive that function directly.
  pluginSourceTreeSha256,
  acquireAuditLock,
  releaseOwnedAuditLock,
  resolveAuditLockHost,
  localAuditLockOwner,
  auditLockOwnerState,
  captureNativeTargetPreimages,
  nativeTargetsValid,
  nativeRepositoryMatches,
  hgoRedactDisclosure,
};

export const HGO_TRUST_ANCHOR_NEW_KEY_CONFIRMATION_REQUIRED = "HGO-TRUST-ANCHOR-NEW-KEY-CONFIRMATION-REQUIRED";

export function createBriefedTestChangeAuthorization({
  rootDir,
  targetPath,
  briefingDigest,
  expiry,
  mode = "chat",
  reason = "briefed test-change authorization",
  proof = null,
  nowMs = Date.now(),
  spawn = spawnSync,
} = {}) {
  if (typeof targetPath !== "string" || targetPath.trim() === "") {
    fail("HGO-BRIEFED-TARGET-INVALID", "targetPath must be a non-empty string");
  }
  if (typeof briefingDigest !== "string" || !SHA256.test(briefingDigest)) {
    fail("HGO-BRIEFED-DIGEST-INVALID", "briefingDigest must be a 64-char sha256 hex string");
  }
  const expiresAtMs = typeof expiry === "number" ? expiry : Date.parse(expiry);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
    fail("HGO-BRIEFED-EXPIRY-INVALID", "expiry must be a future timestamp or ISO date string");
  }

  const normTarget = canonicalBriefedTarget(rootDir, targetPath, spawn);
  if (normTarget === null) {
    fail("HGO-BRIEFED-TARGET-INVALID", "targetPath must resolve to an in-repository path");
  }
  let repo;
  try { repo = topology(rootDir, spawn); }
  catch {
    try { repo = controlPathTopology(rootDir); }
    catch { fail("HGO-ROOT", "repository root could not be established"); }
  }
  let approval;
  try { approval = readHumanApprovalMode(rootDir, { legacyKind: "push", spawn }); }
  catch { fail("HGO-BRIEFED-MODE", "human approval mode could not be read"); }
  if (!["chat", "signature"].includes(mode) || approval.mode !== mode) {
    fail("HGO-BRIEFED-MODE", "briefed test authorization must use the repository's current human approval mode");
  }
  if (mode === "chat" && proof !== null) {
    fail("HGO-BRIEFED-MODE", "chat authorization cannot carry a signature proof");
  }
  const paths = storage(repo.common);

  let signer = null;
  if (mode === "signature") {
    if (!proof || typeof proof !== "object" || !isWellFormedEd25519PublicKey(proof.publicKey)) {
      fail("HGO-PROOF-INVALID", "PO-APPROVAL-PROOF-INVALID");
    }
    const intent = briefedTestIntent(normTarget, briefingDigest, expiresAtMs);
    const derived = recognizedBriefedSigner(rootDir, proof);
    if (!derived) fail("HGO-TRUST-ANCHOR-NEW-KEY-CONFIRMATION-REQUIRED", "signing key is not recognized by the committed policy");
    const sigCheck = verifyPoApprovalProof({ intent, trustPolicy: derived, proof });
    if (!sigCheck.verified) {
      fail("HGO-PROOF-INVALID", sigCheck.code ?? "PO-APPROVAL-PROOF-INVALID");
    }
    signer = derived;
  }

  const id = briefedAuthorizationId(normTarget, briefingDigest);
  const record = {
    schema: BRIEFED_TEST_AUTHORIZATION_SCHEMA,
    kind: BRIEFED_TEST_CHANGE_KIND,
    id,
    targetPath: normTarget,
    briefingDigest,
    expiry: new Date(expiresAtMs).toISOString(),
    expiresAtMs,
    grantedAt: new Date(nowMs).toISOString(),
    mode,
    reason,
    signer,
    proof: proof || null,
  };

  return hgoPublishBriefedAuthority({repo, paths, record}, () => {
  const recordPath = join(paths.briefedAuthorizations, `${id}.json`);
  writeAtomic(recordPath, Buffer.from(JSON.stringify(record, null, 2) + "\n", "utf8"));

  return {
    schema: BRIEFED_TEST_AUTHORIZATION_SCHEMA,
    status: "granted",
    id,
    targetPath: normTarget,
    briefingDigest,
    expiry: record.expiry,
    expiresAtMs,
    mode,
  };
  });
}

export function readActiveBriefedTestAuthorizations({
  rootDir,
  targetPath = null,
  briefingDigest = null,
  nowMs = Date.now(),
  spawn = spawnSync,
} = {}) {
  let repo;
  try { repo = topology(rootDir, spawn); }
  catch {
    try { repo = controlPathTopology(rootDir); }
    catch { return []; }
  }
  const paths = storage(repo.common);
  const normTarget = typeof targetPath === "string"
    ? canonicalBriefedTarget(rootDir, targetPath, spawn)
    : null;
  if (typeof targetPath === "string" && normTarget === null) return [];
  let approval;
  try { approval = readHumanApprovalMode(rootDir, { legacyKind: "push", spawn }); }
  catch { return []; }
  if (!["chat", "signature"].includes(approval.mode)) return [];
  const results = [];
  try {
    const entries = readdirSync(paths.briefedAuthorizations).filter((n) => n.endsWith(".json"));
    for (const name of entries) {
      try {
        const recordPath = join(paths.briefedAuthorizations, name);
        if (!lstatSync(recordPath).isFile()) continue;
        const content = readFileSync(recordPath, "utf8");
        const rec = JSON.parse(content);
        if (rec?.schema !== BRIEFED_TEST_AUTHORIZATION_SCHEMA || rec?.kind !== BRIEFED_TEST_CHANGE_KIND) continue;
        if (rec.mode !== approval.mode || typeof rec.targetPath !== "string" ||
            typeof rec.briefingDigest !== "string" || !SHA256.test(rec.briefingDigest)) continue;
        if (typeof rec.expiresAtMs !== "number" || !Number.isFinite(rec.expiresAtMs)) continue;
        if (typeof rec.expiry !== "string" || !Number.isFinite(Date.parse(rec.expiry))) continue;
        if (rec.expiresAtMs <= nowMs || new Date(rec.expiresAtMs).toISOString() !== rec.expiry) continue;
        if (canonicalBriefedTarget(rootDir, rec.targetPath, spawn) !== rec.targetPath) continue;
        if (rec.id !== briefedAuthorizationId(rec.targetPath, rec.briefingDigest) || name !== `${rec.id}.json`) continue;
        if (rec.mode === "signature") {
          const signer = recognizedBriefedSigner(rootDir, rec.proof);
          if (!signer || rec.signer?.keyReference !== signer.keyReference ||
              rec.signer?.publicKeySha256 !== signer.publicKeySha256 ||
              !verifyPoApprovalProof({
                intent: briefedTestIntent(rec.targetPath, rec.briefingDigest, rec.expiresAtMs),
                trustPolicy: signer,
                proof: rec.proof,
              }).verified) continue;
        } else if (rec.proof !== null || rec.signer !== null) continue;
        if (normTarget !== null) {
          const recNorm = canonicalBriefedTarget(rootDir, rec.targetPath, spawn);
          if (recNorm === null || recNorm !== normTarget) continue;
        }
        if (briefingDigest !== null && rec.briefingDigest !== briefingDigest) continue;
        results.push(rec);
      } catch {}
    }
  } catch {}
  return results;
}

function hgoPublishBriefedAuthority({repo, paths, record}, publish) {
  const legacy = hgoLegacyControlOperation(repo, publish);
  if (legacy.status === "legacy-completed") return legacy.result;
  const active = hgoAuthorityExecuting.getStore(), repository = inspectSignedDescriptorCustodyRepository(repo.root);
  return sessionAuthorityRegistry.withSessionAuthorityBoundary({repository}, boundary => {
    if (active) {
      if (active.entry !== "authorize-briefed" || canonical(active.repository) !== canonical(repository)
          || active.authorizationPath !== join(paths.briefedAuthorizations, `${record.id}.json`) || !active.memberHandle) hgoAuthorityFailure("hgo:briefed-publication-reservation-binding");
      const result = publish();
      appendAudit(paths, {type: "briefed-authorized", at: new Date().toISOString(), authorizationId: record.id,
        bindingSha256: active.bindingSha256, authorizationSha256: sha(readFileSync(active.authorizationPath))});
      hgoAuthorityWriteHold(active); active.phase = "armed";
      return result;
    }
    const input = {targetPath: record.targetPath, briefingDigest: record.briefingDigest, expiry: record.expiry,
      mode: record.mode, reason: record.reason};
    return hgoAuthorityDirectPublication({repository, entry: "authorize-briefed", input,
      authorizationPath: join(paths.briefedAuthorizations, `${record.id}.json`), preimages: []}, publish, boundary);
  });
}
