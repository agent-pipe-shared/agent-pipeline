#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { approvalRequestFromExternalJson, observeCleanCandidate, run as runApprovalRequest } from "./po-approval-request.mjs";
import { runOwnedPoHumanApprovalCeremony } from "../lib/chat-gate-ceremony.mjs";
import { registerPoHumanApprovalCeremonyExecutor } from "../lib/po-human-approval-ceremony-core.mjs";
import { inspectSignedDescriptorCustodyRepository } from "../lib/worktree-lifecycle.mjs";
import { verifyThreatModelApprovalRequest } from "../lib/threat-model-approval-request.mjs";
import { pushThreatModelRiskConfirmationLines } from "../lib/push-threat-model-gate.mjs";
import { createCriticalActionApprovalRequest, verifyCriticalActionApprovalRequest, GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, VERIFY_REPLACEMENT_KIND } from "../lib/critical-action-approval-request.mjs";
import { criticalActionApprovalCard } from "../lib/critical-action-approval-card.mjs";
import { gateChangeAcknowledgementConfirmationLines } from "../lib/gate-definition-changes.mjs";
import { maintenanceAcknowledgementConfirmationLines } from "../lib/maintenance-delivery.mjs";
import { verifyReplacementConfirmationLines } from "../lib/verify-replacement.mjs";
import { SIGNED_QUALITY_PACKAGE_SCHEMA, describeSignedQualityPackageIntent, physicalQualityPackageFile } from "../lib/signed-quality-package.mjs";
import { describeGuardMaintenanceWindowRequest } from "../lib/guard-maintenance-window.mjs";
import { describeHumanGuardOverrideSelection, describeHumanGuardOverrideSignatureRequest, isPipelineUserYamlOverrideIntent } from "../lib/human-guard-override.mjs";
import { GOVERNANCE_FORK_DISPOSITION_APPROVAL } from "../lib/governance-event-store.mjs";
import { PORTABLE_AGY_AUTHORSHIP_REQUEST_SCHEMA } from "../lib/portable-agy-authorship-export.mjs";
import { readCriticalHumanProofPolicy, readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { DESIGN_APPROVAL_REQUEST_SCHEMA, describeCriticFallbackAck, describeOpenReviewFindings, describeUnreviewedCorrections, validateDesignApprovalBinding, verifyDesignApprovalRequest } from "../lib/design-approval-binding.mjs";
import { summarizeDesignReviewReceipt } from "../lib/design-review-receipt.mjs";
import { parseStrictJson } from "../lib/governance-event.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { derivePoGateRepositoryFingerprint } from "../lib/po-gate-authority.mjs";
import { DESIGN_WORKFLOW_APPROVAL_REQUEST_SCHEMA } from "../lib/design-workflow-approval.mjs";
import { MODEL_FAMILY_APPROVAL_REQUEST_SCHEMA, describeModelFamilyApprovalRequest } from "./model-family-approval-request.mjs";
import { canonical as canonicalProofJson } from "../lib/po-approval-proof.mjs";
import { SBOM_OVERRIDE_REQUEST_SCHEMA, describeSbomOverrideRequest } from "../lib/sbom-override-authority.mjs";
import { FEATURE_ACCEPTANCE_REQUEST_SCHEMA, MERGED_ACCEPTANCE_REQUEST_SCHEMA, describeFeatureAcceptanceRequest, describeMergedAcceptanceRequest } from "../lib/close-acceptance-record.mjs";
import { CRITIC_PO_EXCEPTION_REQUEST_SCHEMA, describeCriticPoExceptionRequest } from "../lib/critic-po-exception.mjs";
import { own, text } from "../lib/po-human-approval-read.mjs";
import { fail, publicKeyPolicy, externalDirectory, assertUnlinkedRegularFileOrAbsent, artifactPath, RUNNER_SWITCH_REBIND_REQUEST_SCHEMA, describeRunnerSwitchRebindRequest } from "../lib/po-human-approval-core.mjs";
import { PR_MERGE_REQUEST_SCHEMA, describePrMergeRequest, prMergeConfirmationLines } from "../lib/pr-merge-core.mjs";
import { ADOPTION_APPROVAL_REQUEST_SCHEMA, BOOTSTRAP_ACKNOWLEDGEMENT_REQUEST_SCHEMA, DESIGN_SIGNING_APPROVAL_MODE_UNCOMMITTED, FORK_DISPOSITION_COMMANDS, MINI_PLAN_APPROVAL_REQUEST_SCHEMA, PLUGIN_ROOT, SCRIPT, SETUP_NEW_AUTHORITY_NEEDS_NAME, SET_OPERATOR_LABEL_COMMAND, SET_PO_KEY_DIRECTORY_COMMAND, SHA, SIGNING_REVIEW_MAX_BYTES, USAGE, canonicalJson, checkPortableAgyAuthorshipRequestOnHost, checkPortableCriticExportRequestOnHost, compactSigningDisclosure, describeAdoptionApprovalRequest, describeArchitectureInheritedSourcesRequest, describeBootstrapAcknowledgementRequest, describeMiniPlanApprovalRequest, describePortableAgyAuthorshipRequest, designSigningApprovalModeRefusal, designSigningGit, designSigningHash, directorySourceLabel, formatHumanApprovalCliResult, json, localAuthority, persistExplicitDirectoryPointers, publishSigningReviewMaterial, readDesignSigningFile, repoScratchRelativePath, runSetOperatorLabel, runSetPoKeyDirectory, scratchSiblingPath, signatureRecordedLine, signingApprovalModeRefusal, signingConfirmationCard } from "./po-human-approval-part-1.mjs";
import { assertPoPrivateKeyProtected, assertSigningReadyBeforePrompt, failParse, formatHumanApprovalFailure, inspectKeyDirectory, isPrivateKeyPassphraseProtected, mirrorCriticalArtifacts, parseHumanArgs, probeKeyDirectory, readPoPrivateKeyOrRefuse, readinessFailure, refuseUnencryptedPoPrivateKey, runOpenssl, spawnOpenssl } from "./po-human-approval-part-2.mjs";
import { assertPoKeyPairing, confirmBeforeSigning, criticAcknowledgementConfirmationLines, criticalApprovalRequest, forkDispositionSubject, interruptionPromotionConfirmationLines, printDisclosureOnly, releasePreflightConfirmationLines, requireExplicitConfirmation, residualAcceptanceConfirmationLines, resolveHumanFacingLanguage, runRotateTrustAnchor, signIntentIntoProof, specAddendumConfirmationLines } from "./po-human-approval-part-3.mjs";

export { DESIGN_SIGNING_APPROVAL_MODE_UNCOMMITTED, HUMAN_SIGNING_COMMANDS, SIGNING_APPROVAL_MODE_UNCOMMITTED, compactSigningDisclosure, criticalPushScratchArtifactPaths, criticalScratchArtifactPaths, currentGitCandidate, describeArchitectureInheritedSourcesRequest, designSigningApprovalModeRefusal, designSigningGit, formatHumanApprovalCliResult, persistExplicitDirectoryIntoMachinePlane, signatureRecordedLine, signingApprovalModeRefusal, signingConfirmationCard, spawnTrustedGit } from "./po-human-approval-part-1.mjs";
export { formatHumanApprovalFailure, keyDirectoryUnsetFinding, parseHumanArgs, probeSigningReadiness, resolveOpensslExecutable } from "./po-human-approval-part-2.mjs";
export { resolvePoKeyDirectory } from "../lib/po-human-approval-read.mjs";
export {
  outside,
  authorizeCriticalPushCommand,
  AUTHORIZE_CRITICAL_COMMAND_KINDS,
  authorizeCriticalActionCommand,
  authorizeCriticalDeployCommand,
  authorizeCriticalPublicationCommand,
  authorizeCriticalReleasePreflightCommand,
  prepareAuthorizeCriticalLine,
  PO_HUMAN_APPROVAL_SETUP_BOUNDARY,
  poHumanApprovalSetupCommand,
  readPoHumanApprovalAuthority
} from "../lib/po-human-approval-core.mjs";
// HUMAN_PO_SIGNING_COMMANDS (the attended human signing boundary subset) lives in lib/po-human-approval-commands-core.mjs; this script re-exports it.
export { HUMAN_PO_SIGNING_COMMANDS } from "../lib/po-human-approval-commands-core.mjs";
/**
 * Everything the command above does once its argv is parsed and accepted.
 *
 * Split out, and deliberately NOT exported, for exactly one reason:
 * `runForkDispositionApproval` must still reach the single existing signing
 * branch, and it can no longer do so by synthesizing the argv `approve-critical
 * --kind governance-fork-disposition` — `parseHumanArgs` now refuses that, and
 * must keep refusing it for every argv an operator can type. The alternatives
 * were a second OpenSSL/confirmation path (two definitions of the ceremony) or
 * an exported opt-out on the parser (the escape route again, one argument
 * away). This split adds neither: every caller outside this module still enters
 * through `runHumanApproval` and its parser.
 */
export { isOwnedPoHumanApprovalCeremonyOperation, observePoHumanApprovalCeremonyOperation, executeOwnedPoHumanApprovalCeremonyOperation } from "../lib/po-human-approval-ceremony-core.mjs";

function describePortableCriticExportRequest(record, intentSha256) {
  if (record?.schema !== portableCriticExportProvider?.PORTABLE_CRITIC_EXPORT_REQUEST_SCHEMA
    || record.intentSha256 !== intentSha256
    || !portableCriticExportProvider.validatePortableCriticExportRequest(record, {
      planSha256: record.approvalIntent?.value?.planSha256,
      specSha256: record.approvalIntent?.value?.specSha256,
    })) return null;
  return { resolved: true, lines: [
    "action: approve a redacted, portable export of one consumed independent Critic review",
    `reviewed commit: ${record.subject.candidate.commit}`,
    `reviewed tree: ${record.subject.candidate.tree}`,
    `private Critic packet: ${record.subject.producer.packetId}`,
    `private receipt sha256: ${record.subject.producer.receiptSha256}`,
    `verdict sha256: ${record.subject.producer.verdictSha256}`,
    `export destination: ${record.exportPath}`,
    "this does not approve source changes, a release, a push, or provider identity",
  ] };
}

function observeDesignApprovalSigningRequest(record, intentSha256, repository) {
  try {
    if (!own(record, ["schema", "binding", "bindingSha256", "approvalIntent"]) || record.schema !== DESIGN_APPROVAL_REQUEST_SCHEMA
      || !SHA.test(intentSha256 ?? "") || record.approvalIntent?.sha256 !== intentSha256 || !validateDesignApprovalBinding(record.binding).ok) return null;
    const root = realpathSync(resolve(repository)), requestPath = `scratch/design-approval-request-${record.bindingSha256}.json`;
    const facts = new Map(), observe = (path, options) => {
      const file = readDesignSigningFile(root, path, options);
      facts.set(path, file?.sha256 ?? null); return file;
    };
    const requestFile = observe(requestPath, { request: true });
    const physicalRequest = parseStrictJson(requestFile.bytes);
    if (canonicalProofJson(physicalRequest) !== canonicalProofJson(record)) return null;
    const receipts = record.binding.reviewReceipts.map(ref => {
      const file = observe(ref.path);
      if (file.sha256 !== ref.sha256) throw Error("DAB-SIGN-RECEIPT-DRIFT");
      const summary = summarizeDesignReviewReceipt({ path: ref.path, bytes: file.bytes });
      if (!summary.ok || summary.summary.featureId !== record.binding.featureId) throw Error("DAB-SIGN-RECEIPT-INVALID");
      const report = observe(summary.summary.report.path);
      if (report.sha256 !== summary.summary.report.sha256) throw Error("DAB-SIGN-REPORT-DRIFT");
      return { path: ref.path, bytes: file.bytes, summary: summary.summary };
    });
    const source = ref => ({ path: ref.path, sha256: observe(ref.path).sha256 });
    const currentSources = { prd: source(record.binding.sources.prd), spec: source(record.binding.sources.spec),
      companions: receipts.at(-1).summary.sources.companions.map(ref => ({ path: ref.path, sha256: observe(ref.path, { optional: true })?.sha256 ?? null })) };
    const checked = verifyDesignApprovalRequest({ request: physicalRequest, featureId: record.binding.featureId,
      receipts: receipts.map(({ path, bytes }) => ({ path, bytes })), currentSources,
      // Late binding step 4: the request of a draft package carries the digest of its prepared seal plan; the signature covers it.
      ...(physicalRequest.binding?.sealPlanSha256 === undefined ? {} : { sealPlanSha256: physicalRequest.binding.sealPlanSha256 }),
      // C67 TF2W: the Critic fallback acknowledgement the request carries is covered by the same signature.
      ...(physicalRequest.binding?.criticFallbackAck === undefined ? {} : { criticFallbackAck: physicalRequest.binding.criticFallbackAck }) });
    if (!checked.ok || checked.intentSha256 !== intentSha256) return null;
    for (const [path, sha256] of facts) {
      if (path === requestPath) continue;
      if (sha256 === null) {
        if (designSigningGit(root, ["ls-tree", "HEAD", "--", path]).trim() !== "") return null;
      } else {
        designSigningGit(root, ["ls-files", "--error-unmatch", "--", path]);
        if (designSigningGit(root, ["status", "--porcelain", "--", path]).length !== 0) return null;
      }
    }
    const candidate = { commit: designSigningGit(root, ["rev-parse", "HEAD"]).trim(), tree: designSigningGit(root, ["rev-parse", "HEAD^{tree}"]).trim() };
    if (canonicalProofJson(candidate) !== canonicalProofJson(checked.candidate)) return null;
    observe("pipeline.user.yaml", { optional: true });
    observe("project/critical-human-proof.json", { optional: true, maxBytes: 32768 });
    const mode = readHumanApprovalMode(root), policy = readCriticalHumanProofPolicy(root);
    const modeRefusal = designSigningApprovalModeRefusal(mode);
    if (modeRefusal !== null) throw modeRefusal;
    if (!policy.ok) return null;
    const policySnapshot = { requiredKinds: [...policy.requiredKinds].sort(), waivers: [...policy.waivers].sort(), trustAnchor: policy.trustAnchor, trustAnchors: policy.trustAnchors };
    // Re-read every exact public byte after all observations, including committed mode lookup.
    for (const [path, sha256] of facts) if ((readDesignSigningFile(root, path, { optional: sha256 === null, request: path === requestPath })?.sha256 ?? null) !== sha256) return null;
    const finalCandidate = { commit: designSigningGit(root, ["rev-parse", "HEAD"]).trim(), tree: designSigningGit(root, ["rev-parse", "HEAD^{tree}"]).trim() };
    if (canonicalProofJson(finalCandidate) !== canonicalProofJson(candidate)) return null;
    const snapshotSha256 = designSigningHash(canonicalProofJson({ root, candidate, mode, policy: policySnapshot, files: [...facts].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0) }));
    return { snapshotSha256, requestPath, description: { resolved: true, lines: [
      "action: approve the exact reviewed design-to-implementation plan decision",
      `feature: ${record.binding.featureId}`,
      `candidate commit: ${candidate.commit}`,
      `candidate tree: ${candidate.tree}`,
      `design binding sha256: ${checked.bindingSha256}`,
      ...receipts.map(({ summary }) => `review report: ${summary.report.path} (sha256: ${summary.report.sha256})`),
      `selected approval mode: ${mode.mode} (${mode.source})`,
      `public trust posture: ${policy.trustAnchors === null ? "legacy singular anchor" : "v3 anchor set"}`,
      // CGR-03: stated before the binding, from the signed binding itself; informs the signer, adds no gate and no review round.
      ...describeUnreviewedCorrections(physicalRequest.binding),
      // C30-6: findings still open after the last allowed readiness round, stated from the signed binding.
      ...describeOpenReviewFindings(physicalRequest.binding),
      // C67 TF2W (ADR-0123): the Critic fallback the same signature also acknowledges, stated from the signed binding.
      ...describeCriticFallbackAck(physicalRequest.binding),
      "complete bounded design binding follows (current sources and actual receipt/report bytes validated):",
      JSON.stringify(physicalRequest.binding, null, 2),
      "this signs only the exact design decision digest; approve-plan must independently consume it. It is not push, release, publication or a guard override.",
    ] } };
  } catch (error) {
    // An unresolved git is a repairable host defect, not evidence that the request is invalid: keep its typed code and repair hint
    // instead of collapsing into the generic DAB-SIGN-REQUEST-INVALID refusal.
    if (error?.code === "PO-SIGN-GIT-UNAVAILABLE" || error?.code === DESIGN_SIGNING_APPROVAL_MODE_UNCOMMITTED) throw error;
    return null;
  }
}

/** Read-only, source-proven purpose; no configured observer/authorization seam. */
export function describeDesignApprovalSigningRequest(record, intentSha256, repository) {
  return observeDesignApprovalSigningRequest(record, intentSha256, repository)?.description ?? null;
}

export { spawnOpenssl };

let portableCriticExportProvider=null;

let historicalFreshReviewProvider=null;

function loadCriticSigningProvider(args) {
  if(args.command!=="sign-intent" || !text(args.request) || !args.request.startsWith("scratch/")) return null;
  let schema;
  try {
    const repository=realpathSync(resolve(args.repoRoot));
    if(repository!==resolve(args.repoRoot)) return null;
    const request=readDesignSigningFile(repository,args.request,{request:true,maxBytes:SIGNING_REVIEW_MAX_BYTES});
    schema=JSON.parse(request.bytes.toString("utf8"))?.schema;
  } catch { return null; }
  // This physical public-request lookup selects an import only. The original
  // signing body independently rereads and validates every request and authority.
  if(schema==="pipeline.portable-critic-export-request.v1") {
    return import("../lib/portable-critic-export.mjs").then(provider=>{
      if(provider.PORTABLE_CRITIC_EXPORT_REQUEST_SCHEMA!==schema
        || typeof provider.validatePortableCriticExportRequest!=="function") fail("PO-CRITIC-SIGN-PROVIDER-UNAVAILABLE");
      portableCriticExportProvider=provider;
    });
  }
  if(schema==="pipeline.historical-fresh-review-request.v1") {
    return import("../lib/historical-fresh-review-admission.mjs").then(provider=>{
      if(provider.HISTORICAL_FRESH_REVIEW_REQUEST_SCHEMA!==schema
        || typeof provider.describeHistoricalFreshReviewApprovalRequest!=="function") fail("PO-CRITIC-SIGN-PROVIDER-UNAVAILABLE");
      historicalFreshReviewProvider=provider;
    });
  }
  return null;
}

export function runHumanApproval(argv = process.argv.slice(2), dependencies = {}) {
  // R7-6-T11: not a ceremony command, so it never reaches parseHumanArgs (no --repo-root, no signing).
  if (argv[0] === SET_PO_KEY_DIRECTORY_COMMAND) return runSetPoKeyDirectory(argv, dependencies);
  if (argv[0] === SET_OPERATOR_LABEL_COMMAND) return runSetOperatorLabel(argv, dependencies);
  const args =parseHumanArgs(argv, dependencies); if (args.error) failParse(args);
  // Fail closed rather than fall through: the fork-disposition commands need an
  // async fork inspection this synchronous entry point cannot perform, and they
  // were rejected here (as unknown commands) before they existed.
  if (FORK_DISPOSITION_COMMANDS.has(args.command)) fail("fork-disposition commands run through runForkDispositionApproval");
  const provider=loadCriticSigningProvider(args);
  // Only Critic requests are async, and loading finishes before the synchronous
  // Source-owned ceremony starts; its real terminal/release protocol is unchanged.
  return provider===null ? executeHumanApproval(args, dependencies)
    : provider.then(()=>executeHumanApproval(args, dependencies));
}

function executeHumanApproval(args, dependencies = {}) {
  // Preparations/readbacks create no human ceremony; -all delegates to its
  // original individually parsed children, preserving one signing body.
  if(!new Set(["setup","rotate-trust-anchor","approve","approve-critical","authorize-critical","sign-intent"]).has(args.command)) {
    return executeHumanApprovalCore(args,dependencies);
  }
  const openOperation=registerPoHumanApprovalCeremonyExecutor(executeHumanApprovalCore);
  const repository=inspectSignedDescriptorCustodyRepository(resolve(args.repoRoot));
  return openOperation({repository,args,dependencies,
    inputSha256:createHash("sha256").update(canonicalProofJson({repository,command:args.command,args})).digest("hex")},
    handle=>runOwnedPoHumanApprovalCeremony({repository,sourceOperationHandle:handle}));
}

function executeHumanApprovalCore(args, dependencies = {}) {
  if (args.command.endsWith("-all")) {
    const action = args.command.slice(0, -4);
    const results = ["cyb-4", "cyb-5"].map((featureId) => runHumanApproval([
      action,
      "--repo-root", args.repoRoot,
      "--directory", args.directory,
      "--feature-id", featureId,
    ], dependencies));
    const candidates = results.map((result) => result.candidate ?? result.value?.candidate).filter(Boolean);
    if (candidates.some((candidate) => candidate.commit !== candidates[0]?.commit || candidate.tree !== candidates[0]?.tree)) {
      fail("all PO approval artifacts must bind the same candidate");
    }
    return {
      ok: true,
      code: `PO-HUMAN-${action.toUpperCase()}-ALL-READY`,
      candidate: candidates[0] ?? null,
      results,
    };
  }
  const repository = resolve(args.repoRoot);
  // R7-6-F (Spec 22.6, step (c)): for sign-intent the key directory is inspected BEFORE anything else
  // looks inside it, so a value that names no directory or an unreadable directory ends as a typed
  // result rather than as a generic refusal. Existence, readability and the PUBLIC key only.
  let keyInspection = null;
  if (args.command === "sign-intent") {
    keyInspection = inspectKeyDirectory(resolve(args.directory), dependencies);
    if (keyInspection.state === "missing" || keyInspection.state === "unreadable") {
      throw readinessFailure(probeKeyDirectory({ repository, inspection: keyInspection, legacy: args.legacy === true, dependencies }).findings);
    }
  }
  // NVA-BL-74: resolved once, before any branch, and passed to every
  // requireExplicitConfirmation() call below -- a read-only, never-throwing lookup
  // (English on any failure), so it cannot change which error a command reports or
  // in what order.
  const humanFacingLanguage = resolveHumanFacingLanguage(repository, dependencies);
  if (args.command === "rotate-trust-anchor" && args.lostCurrentKey === true) {
    return runRotateTrustAnchor({ args, repository, paths: null, directory: null, dependencies, humanFacingLanguage });
  }
  // PO-KEYDIR-01: resolved once and reused by both fixes below -- fix (A)'s setup
  // auto-persist target and fix (B)'s filename fingerprint segment.
  const gitCommonDir = resolveGitCommonDir(repository, dependencies);
  const directory = externalDirectory(repository, resolve(args.directory), {
    create: args.command === "setup" || args.command === "prepare" || args.command === "prepare-critical" || args.command === "authorize-critical",
    source: directorySourceLabel(args.directorySource),
  });
  const critical = args.command.endsWith("-critical");
  if (critical && (args.command === "prepare-critical" || args.command === "authorize-critical") && !text(args.featureId)) fail("critical approval requires a feature id");
  const featureId = args.featureId ?? "cyb-4";
  if (!/^[a-z][a-z0-9-]{0,63}$/u.test(featureId)) fail("feature id is invalid");
  const featureSuffix = critical ? `-critical-${args.kind}` : (featureId === "cyb-4" ? "" : `-${featureId}`);
  // PO-KEYDIR-01(B) (backlog/items/2026-08-11-shared-external-po-signing-directory-
  // lets-an-unrelated-project-overwrite-a-proof.md): every per-transaction artifact
  // filename below carries this repository-fingerprint segment as an ADDITION to the
  // suffix shape above, never a replacement of it -- two different repositories
  // sharing one external directory can no longer collide. Reuses
  // derivePoGateRepositoryFingerprint() exactly as it already exists
  // (lib/po-gate-authority.mjs), never a second fingerprint scheme; only its first 12
  // hex characters are used -- the full 64-char digest would make every filename
  // unwieldy for no added disambiguation value here.
  const repositoryFingerprint = derivePoGateRepositoryFingerprint({ gitCommonDir: gitCommonDir ?? repository, primaryRoot: repository }).slice(0, 12);
  const suffix = `-${repositoryFingerprint}${featureSuffix}`;
  const paths = {
    request: artifactPath(directory, `request${suffix}.json`),
    privateKey: artifactPath(directory, "po-private.pem"),
    publicKey: artifactPath(directory, "po-public.pem"),
    authority: artifactPath(directory, "trust-policy.json"),
    proof: artifactPath(directory, `proof${suffix}.json`),
    signature: artifactPath(directory, `signature${suffix}.bin`),
    intent: artifactPath(directory, `intent${suffix}.txt`),
    // SETUP-1: a companion record of WHO signed -- kept separate from `proof` itself,
    // whose exact shape (PO_APPROVAL_PROOF_SCHEMA) is a contract shared by every verifier
    // (threat-model, HGO, GMW, critical-action); adding a field there would make every
    // proof this command produces unverifiable everywhere else.
    signer: artifactPath(directory, `signer${suffix}.json`),
  };
  const write = dependencies.writeFile ?? writeFileSync; const read = dependencies.readFile ?? readFileSync; const exists = dependencies.exists ?? existsSync;
  if (args.command === "rotate-trust-anchor") {
    return runRotateTrustAnchor({ args, repository, paths, directory, dependencies, humanFacingLanguage });
  }
  if (args.command === "setup") {
    const present = { privateKey: exists(paths.privateKey), publicKey: exists(paths.publicKey), authority: exists(paths.authority) };
    // NVA-CF-KEYBOOTSTRAP (backlog: pipeline.onboarding-has-no-happy-path-for-an-
    // existing-signing-key.md): a third setup route alongside "generate a brand-new
    // key" (below) and "reuse/recover key material already sitting at this exact
    // --directory" (present.privateKey/publicKey above) -- register an
    // ALREADY-EXISTING key file that lives somewhere else entirely (not yet known to
    // this machine's --directory at all) as this machine's trust anchor, in one call,
    // with no separate manual repair step. Checked FIRST, before any of the
    // present-material branches below, and refuses outright the moment ANY key
    // material already sits at this --directory: --existing-key imports into a
    // BRAND-NEW directory only, exactly like fresh generation just below it never
    // overwrites partial material either.
    if (text(args.existingKey)) {
      if (present.privateKey || present.publicKey || present.authority) {
        fail("--existing-key only registers a key into a directory that has none yet; this --directory already carries key material -- pass a fresh --directory, or omit --existing-key to reuse/recover what is already here.");
      }
      if (!exists(args.existingKey)) {
        fail(`--existing-key path does not exist: ${args.existingKey}`);
      }
      // TR-S1 (Rulings 75, 78, 91): the candidate key is read ONCE, and the bytes classified here are
      // exactly the bytes copied below. An unreadable or unencrypted key is refused before the copy,
      // the OpenSSL derivation and the authority record, so nothing is registered.
      const importedKeyBytes = readPoPrivateKeyOrRefuse(read, args.existingKey);
      refuseUnencryptedPoPrivateKey(importedKeyBytes);
      if (!text(args.humanName)) fail(SETUP_NEW_AUTHORITY_NEEDS_NAME);
      // Copy the private key bytes verbatim into the machine-plane directory (same
      // final location fresh generation writes to) rather than leaving the original
      // path as the source of truth -- every other command in this file (sign-intent,
      // authorize-critical, ...) reads the key from `paths.privateKey` unconditionally,
      // so a key that stayed only at its original path would silently stop working the
      // moment that path moved or was cleaned up.
      //
      // TR-S1-F4: the copy is made only AFTER the key has been derived and validated from the
      // original path, so a refused setup never leaves a private-key copy behind; any later failure
      // removes every file this branch wrote (the directory held none, checked above).
      try {
        // Derive (and thereby VALIDATE -- an unparsable or corrupt key fails this
        // command() call, exactly like every other openssl step in this file) the public
        // key, mirroring the fresh-generation branch's own genpkey+pkey pair below.
        runOpenssl(["pkey", "-in", args.existingKey, "-pubout", "-out", paths.publicKey], directory, dependencies);
        write(paths.privateKey, importedKeyBytes, { mode: 0o600 });
        const authority = localAuthority(read(paths.publicKey, "utf8"), args.keyReference, args.humanName);
        write(paths.authority, `${JSON.stringify(authority, null, 2)}\n`, { mode: 0o600 });
        persistExplicitDirectoryPointers(args, directory, gitCommonDir, dependencies);
        return {
          ok: true, code: "PO-HUMAN-AUTHORITY-READY", authority, imported: true,
          paths: { privateKey: paths.privateKey, publicKey: paths.publicKey, authority: paths.authority },
        };
      } catch (error) {
        for (const partial of [paths.privateKey, paths.publicKey, paths.authority]) rmSync(partial, { force: true });
        throw error;
      }
    }
    if (present.privateKey && present.publicKey && !present.authority) {
      // No authority record exists yet -- there is nothing to read a name from, so this
      // is exactly the same requirement fresh generation has below (FIXTURE-2).
      if (!text(args.humanName)) fail(SETUP_NEW_AUTHORITY_NEEDS_NAME);
      // TR-S1 (Ruling 78): recovering the key already sitting here registers it as the authority, so an
      // unreadable or unencrypted key is refused before the authority record is built or written.
      assertPoPrivateKeyProtected(paths.privateKey, dependencies);
      assertPoKeyPairing(paths, directory, dependencies);
      const authority = localAuthority(read(paths.publicKey, "utf8"), args.keyReference, args.humanName);
      write(paths.authority, `${JSON.stringify(authority, null, 2)}\n`, { mode: 0o600 });
      persistExplicitDirectoryPointers(args, directory, gitCommonDir, dependencies);
      // NVA-CLI-FEEDBACK-1: state where the key material and authority record
      // actually live -- an operator/agent that needs to hand a generated file
      // to another process must not have to already know the fixed path
      // convention (backlog/items/2026-08-09-critical-push-signing-ceremony-
      // gives-no-path-feedback.md).
      return { ok: true, code: "PO-HUMAN-AUTHORITY-READY", authority, recovered: true, paths: { privateKey: paths.privateKey, publicKey: paths.publicKey, authority: paths.authority } };
    }
    if (present.privateKey && present.publicKey && present.authority) {
      const authority = json(paths.authority); const publicKey = read(paths.publicKey, "utf8");
      // Two different questions, two different messages (FIXTURE-2): is this the right
      // key (identity -- checked against BOTH the pre-humanName and the named shape), and
      // separately, does this record simply predate --human-name (fixable by re-running
      // setup, not a mismatch).
      const legacyShape = own(authority, ["keyReference", "publicKeySha256"]);
      const namedShape = own(authority, ["keyReference", "publicKeySha256", "humanName"]);
      if ((!legacyShape && !namedShape) || authority.publicKeySha256 !== publicKeyPolicy(publicKey, authority.keyReference).publicKeySha256) {
        fail("existing trust policy does not match the local public key");
      }
      assertPoKeyPairing(paths, directory, dependencies);
      if (!namedShape || !text(authority.humanName)) {
        if (!text(args.humanName)) {
          fail('existing PO authority record predates --human-name and has no name recorded; run setup again with --human-name "<the human this key\'s approvals will be attributed to>" to add one.');
        }
        if (args.keyReferenceSupplied && args.keyReference !== authority.keyReference) {
          fail("a PO authority record already exists under a different name/key-reference than supplied; changing an established identity is not something setup does silently -- rerun without --human-name/--key-reference to keep the existing record, or remove the existing authority files first if a deliberate rebind is intended.");
        }
        const upgraded = localAuthority(publicKey, authority.keyReference, args.humanName);
        write(paths.authority, `${JSON.stringify(upgraded, null, 2)}\n`, { mode: 0o600 });
        persistExplicitDirectoryPointers(args, directory, gitCommonDir, dependencies);
        // NVA-CLI-FEEDBACK-1: see the recovery branch above for rationale.
        return { ok: true, code: "PO-HUMAN-AUTHORITY-READY", authority: upgraded, recovered: true, paths: { privateKey: paths.privateKey, publicKey: paths.publicKey, authority: paths.authority } };
      }
      // GF-104: a named record already exists. Explicit --human-name/--key-reference
      // values that differ from it are a deliberate identity change this command does
      // not make silently -- fail loudly instead of quietly keeping the old values and
      // reporting the unqualified success this used to return. Values the caller never
      // supplied (including keyReference's own default) are never compared: an
      // unqualified `setup` re-run against an existing record stays idempotent, exactly
      // as before.
      const humanNameMismatch = text(args.humanName) && args.humanName !== authority.humanName;
      const keyReferenceMismatch = args.keyReferenceSupplied && args.keyReference !== authority.keyReference;
      if (humanNameMismatch || keyReferenceMismatch) {
        fail("a PO authority record already exists under a different name/key-reference than supplied; changing an established identity is not something setup does silently -- rerun without --human-name/--key-reference to keep the existing record, or remove the existing authority files first if a deliberate rebind is intended.");
      }
      persistExplicitDirectoryPointers(args, directory, gitCommonDir, dependencies);
      // NVA-CLI-FEEDBACK-1: idempotent re-run -- nothing new was written this call,
      // but the operator/agent still needs to know where the existing key material
      // and authority record live, so the paths are reported here too.
      return { ok: true, code: "PO-HUMAN-AUTHORITY-READY", authority, recovered: false, paths: { privateKey: paths.privateKey, publicKey: paths.publicKey, authority: paths.authority } };
    }
    if (present.privateKey || present.publicKey || present.authority) fail("partial PO authority exists; refusing to overwrite it");
    if (!text(args.humanName)) fail(SETUP_NEW_AUTHORITY_NEEDS_NAME);
    runOpenssl(["genpkey", "-algorithm", "ED25519", "-aes-256-cbc", "-out", paths.privateKey], directory, dependencies);
    runOpenssl(["pkey", "-in", paths.privateKey, "-pubout", "-out", paths.publicKey], directory, dependencies);
    const authority = localAuthority(read(paths.publicKey, "utf8"), args.keyReference, args.humanName); write(paths.authority, `${JSON.stringify(authority, null, 2)}\n`, { mode: 0o600 }); chmodSync(paths.privateKey, 0o600);
    // Privacy-hygiene nudge (H-AC-11 O-4): fires only on this fresh-key-creation
    // branch and only when the operator chose a non-default --key-reference; the
    // GMW/human-ledger design cannot fully decouple this key reference from the
    // portable record, so a value that uniquely identifies the operator as a
    // natural person is a real, proven privacy concern here. Advisory only; it
    // never blocks, fails, or alters the returned result object.
    if (args.keyReference !== "local-po-key") {
      process.stdout.write(`NOTE: --key-reference "${args.keyReference}" may uniquely identify you as a natural person; consider a less individually-attributable value (H-AC-11 O-4).\n`);
    }
    persistExplicitDirectoryPointers(args, directory, gitCommonDir, dependencies);
    return { ok: true, code: "PO-HUMAN-AUTHORITY-READY", authority, paths: { privateKey: paths.privateKey, publicKey: paths.publicKey, authority: paths.authority } };
  }
  if (args.command === "authorize-critical") {
    // Fail closed on missing key material before anything is written or observed:
    // there is no point preparing a request this terminal could not sign.
    if (!exists(paths.privateKey) || !exists(paths.publicKey) || !exists(paths.authority)) fail("run setup before authorize-critical");
    // TR-S1 (Ruling 78): refuse an unreadable or unencrypted key before the request is built or written.
    assertPoPrivateKeyProtected(paths.privateKey, dependencies);
    const { request, subjectPreimage } = criticalApprovalRequest({ args, repository, featureId, gitCommonDir, dependencies });
    // Written before the prompt, and only ever the request built above: any file
    // already sitting at this path is overwritten, never read, so a stale request
    // has no path to a signature.
    write(paths.request, `${JSON.stringify(request, null, 2)}\n`, { mode: 0o600 });
    const intentSha256 = request.approvalIntent.sha256;
    const criticalConfirmationLines = [
      // C30I-S5 (AC-112): the plain-language card, built only from what the request above already holds; every line after it is unchanged.
      ...criticalActionApprovalCard({ kind: request.action.kind, candidate: request.candidate, expiresAt: request.action.expiresAt, featureId, subject: subjectPreimage, language: humanFacingLanguage }),
      `action kind: ${request.action.kind}`,
      `candidate commit: ${request.candidate.commit}`,
      `candidate tree: ${request.candidate.tree}`,
      `action subject sha256: ${request.action.subjectSha256} (the exact destination/subject this approval is bound to)`,
      `action expires at: ${request.action.expiresAt}`,
      `feature id: ${featureId}`,
      `approval intent sha256: ${intentSha256}`,
      ...releasePreflightConfirmationLines(request.action.kind, subjectPreimage),
      ...interruptionPromotionConfirmationLines(request.action.kind, subjectPreimage),
      ...residualAcceptanceConfirmationLines(request.action.kind, subjectPreimage),
      ...criticAcknowledgementConfirmationLines(request.action.kind, subjectPreimage),
      ...specAddendumConfirmationLines(request.action.kind, subjectPreimage),
      ...(request.action.kind === GATE_CHANGE_ACKNOWLEDGEMENT_KIND ? gateChangeAcknowledgementConfirmationLines(subjectPreimage) : []),
      ...(request.action.kind === MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND ? maintenanceAcknowledgementConfirmationLines(subjectPreimage) : []),
      ...(request.action.kind === VERIFY_REPLACEMENT_KIND ? verifyReplacementConfirmationLines(subjectPreimage) : []),
      ...(request.action.kind === "push" ? pushThreatModelRiskConfirmationLines(repository, { threatModelPath: subjectPreimage?.threatModel?.path, language: humanFacingLanguage }) : []),
      ...prMergeConfirmationLines(request.action.kind, subjectPreimage, humanFacingLanguage),
      "this approval does NOT cover: any other commit or tree than the candidate above, any other subject digest, any action attempted after the expiry above, and any action of a different kind -- each of those needs its own approval.",
    ];
    // C66-SIGNONCE: the same one-human-act rule sign-intent follows (NVA-SIGNONCE-1). The key was just proven
    // passphrase-protected (TR-S1 above) and signIntentIntoProof refuses without an attended terminal, so the
    // passphrase entered at OpenSSL's own prompt IS the deliberate human act; the disclosure is printed in full
    // either way. Only a key without a passphrase (unreachable in production after TR-S1) keeps the typed token.
    confirmBeforeSigning(criticalConfirmationLines, paths.privateKey, dependencies, humanFacingLanguage);
    const signed = signIntentIntoProof({ intentSha256, keys: paths, artifacts: { intent: paths.intent, signature: paths.signature, proof: paths.proof, signer: paths.signer }, io: { write, read }, dependencies });
    // The human terminal owns durable external artifacts. For pushes, the next
    // agent-side `approve-push` consumes a repository-local mirror instead, so
    // its rendered command cannot disclose this host's private key location.
    const resultPaths = mirrorCriticalArtifacts(repository, gitCommonDir, args.kind, request, signed, paths, { write, read });
    return { ok: true, code: "PO-HUMAN-CRITICAL-AUTHORIZATION-READY", candidate: request.candidate, action: request.action, intentSha256, signer: signed.signer, paths: resultPaths,
      externalPaths: { request: paths.request, proof: paths.proof, authority: paths.authority } };
  }
  if (args.command === "prepare" || args.command === "prepare-critical") {
    if (critical) {
      const { request } = criticalApprovalRequest({ args, repository, featureId, gitCommonDir, dependencies });
      write(paths.request, `${JSON.stringify(request, null, 2)}\n`, { mode: 0o600 });
      // NVA-CLI-FEEDBACK-1: state the path this call just wrote.
      return { ok: true, code: "PO-HUMAN-CRITICAL-REQUEST-READY", candidate: request.candidate, intentSha256: request.approvalIntent.sha256, action: request.action, paths: { request: paths.request } };
    }
    const result = runApprovalRequest(["prepare", "--repo-root", repository, "--feature-id", featureId, "--plan", args.plan ?? "specs/2026-07-24-sprint-cyborg-epic/prd_cyborg-epic.md", "--spec", args.spec ?? "specs/2026-07-24-sprint-cyborg-epic/spec.md", "--model", args.model ?? `specs/${featureId}/threat-model.json`]);
    write(paths.request, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    // NVA-CLI-FEEDBACK-1: state the path this call just wrote.
    return { ok: true, code: "PO-HUMAN-REQUEST-READY", candidate: result.value.candidate, intentSha256: result.value.approvalIntent.sha256, paths: { request: paths.request } };
  }
  if (args.command === "sign-intent") {
    if (!exists(paths.privateKey) || !exists(paths.publicKey) || !exists(paths.authority)) fail("run setup before sign-intent");
    // NVA-SWEEP-F2 (backlog/items/2026-08-16-gmw-reconcile-still-needs-a-manual-copy-
    // after-the-po-signs.md, Triage confirmation 2026-08-18, direction b): `--request`
    // reads the digest directly out of a JSON file the PO already has local filesystem
    // access to -- this repository's own `scratch/` tree -- instead of requiring the
    // agent to relay a bare `--intent-sha256` string another way. `parseHumanArgs`
    // already guarantees exactly one of `--intent-sha256`/`--request` was supplied.
    // Everything below (disclosure, confirmation, signing) is unchanged and driven by
    // the SAME `intentSha256` local either way -- `--request` only changes where that
    // value comes from and, further below, adds a second write target for the result.
    const progress = dependencies.stderrWriteFn ?? (value => process.stderr.write(value));
    progress("Preparing signing request...\n");
    // ALF-C-SIGN-ORDER2 (AC-258): request checks come first; with --request, readiness is deferred but still
    // precedes publication, disclosure, confirmation, passphrase and key-using spawns.
    const assertReady = () => assertSigningReadyBeforePrompt({ repository, inspection: keyInspection, legacy: args.legacy === true, keys: paths, dependencies });
    if (!(text(args.request) && /(?:^|[\\/])design-approval-request-[a-f0-9]{64}\.json$/u.test(args.request))) {
      const modeRefusal = signingApprovalModeRefusal(readHumanApprovalMode(repository));
      if (modeRefusal !== null) {
        let gs1Override = false;
        if (text(args.request)) {
          try {
            const cRepo = realpathSync(repository), cReq = realpathSync(resolve(repository, args.request));
            if (repoScratchRelativePath(cRepo, cReq) !== null) {
              const candidateRecord = JSON.parse(read(cReq, "utf8"));
              if (candidateRecord?.schema === "pipeline.human-guard-override-signature-digest.v1") {
                gs1Override = isPipelineUserYamlOverrideIntent({ rootDir: repository, pluginRoot: PLUGIN_ROOT, scriptPath: SCRIPT, signatureRequest: candidateRecord });
              } else if (candidateRecord?.schema === BOOTSTRAP_ACKNOWLEDGEMENT_REQUEST_SCHEMA
                && describeBootstrapAcknowledgementRequest(candidateRecord, candidateRecord?.intentSha256)?.resolved === true) {
                try { designSigningGit(repository, ["rev-parse", "--verify", "HEAD"], dependencies); } catch (err) {
                  if (err?.code === "PO-SIGN-GIT-UNAVAILABLE") throw err;
                  try { gs1Override = designSigningGit(repository, ["rev-parse", "--is-inside-work-tree"], dependencies).trim() === "true"; } catch {}
                }
              }
            }
          } catch (err) { if (err?.code === "PO-SIGN-GIT-UNAVAILABLE") throw err; gs1Override = false; }
        } else if (SHA.test(args.intentSha256 ?? "")) {
          gs1Override = isPipelineUserYamlOverrideIntent({ rootDir: repository, pluginRoot: PLUGIN_ROOT, scriptPath: SCRIPT, intentSha256: args.intentSha256 });
        }
        if (!gs1Override) throw modeRefusal;
      }
    }
    if (!text(args.request)) assertReady();
    let scratchProofPath = null; let scratchSignerPath = null; let scratchRequestRecord = null; let scratchRequestSha256 = null;
    let portableRequestPath = null; let designSigningObservation = null;
    if (text(args.request)) {
      const requestPath = resolve(repository, args.request);
      // NVA-SWEEP-F2f-REWORK (Critic finding 1): canonicalize both the repository root
      // and the request path with realpathSync BEFORE computing repoScratchRelativePath,
      // mirroring externalDirectory()'s own pattern -- so a symlink planted AT the
      // --request path itself, pointing outside scratch/, is caught by the scratch-
      // membership check below instead of silently followed. A request path that does
      // not exist yet cannot be canonicalized; that is the ordinary "not written yet"
      // case, not a security failure, so it falls through to the pre-existing "--request
      // could not be read" message rather than a raw exception.
      let canonicalRepository; let canonicalRequestPath;
      try { canonicalRepository = realpathSync(repository); } catch { fail("--request could not be read"); }
      try { canonicalRequestPath = realpathSync(requestPath); } catch { fail("--request could not be read"); }
      const scratchRel = repoScratchRelativePath(canonicalRepository, canonicalRequestPath);
      if (scratchRel === null) fail("--request must be a path inside this repository's own scratch/ directory");
      portableRequestPath = canonicalRequestPath;
      let raw;
      const designRequestName = /^scratch\/design-approval-request-[a-f0-9]{64}\.json$/u.test(scratchRel);
      try { raw = designRequestName ? readDesignSigningFile(canonicalRepository, scratchRel, { request: true }).bytes.toString("utf8") : read(canonicalRequestPath, "utf8"); } catch { fail("--request could not be read"); }
      let record;
      try { record = JSON.parse(raw); } catch { fail("--request must contain valid JSON"); }
      if (record?.schema === DESIGN_APPROVAL_REQUEST_SCHEMA || designRequestName) {
        designSigningObservation = observeDesignApprovalSigningRequest(record, record?.approvalIntent?.sha256, repository);
        if (designSigningObservation === null || requestPath !== canonicalRequestPath || resolve(canonicalRepository, designSigningObservation.requestPath) !== canonicalRequestPath) fail("DAB-SIGN-REQUEST-INVALID: the design approval request does not bind its actual current sources, receipts, candidate and exact intent");
        args.intentSha256 = record.approvalIntent.sha256;
      } else if (record?.schema === SIGNED_QUALITY_PACKAGE_SCHEMA) {
        if (requestPath !== canonicalRequestPath || !physicalQualityPackageFile(canonicalRequestPath, canonicalRepository, 16 * 1024 * 1024)) fail("QUALITY-PACKAGE-SIGN-REQUEST-CUSTODY: the package request must be an actual canonical single-link in-repository file");
        if (!SHA.test(record.intentSha256 ?? "")) fail("QUALITY-PACKAGE-SIGN-REQUEST-DIGEST: the package request must carry its exact intent digest");
        args.intentSha256 = record.intentSha256;
      } else if (record?.schema === DESIGN_WORKFLOW_APPROVAL_REQUEST_SCHEMA) {
        // The canonical closed DWP request has four keys; its digest belongs
        // to approvalIntent. Never add a top-level alias or fall through to a
        // generic digest when the nested transport is malformed. The unchanged
        // default package validator below still rebinds every source before
        // disclosure, human confirmation, key access and signing.
        if (!SHA.test(record.approvalIntent?.sha256 ?? "")) fail("--request design-workflow JSON must carry approvalIntent.sha256 (64 lowercase hexadecimal characters)");
        args.intentSha256 = record.approvalIntent.sha256;
      } else if (record?.schema === ADOPTION_APPROVAL_REQUEST_SCHEMA) {
        // ADOPT-SIGN-F: an adoption request carries its digest at intent.sha256 (no top-level
        // intentSha256 alias exists). Whether that digest binds the subject is judged below, by
        // describeAdoptionApprovalRequest(), before any confirmation or signing.
        if (!SHA.test(record.intent?.sha256 ?? "")) fail("--request adoption JSON must carry intent.sha256 (64 lowercase hexadecimal characters)");
        args.intentSha256 = record.intent.sha256;
      } else {
        if (!SHA.test(record?.intentSha256 ?? "")) fail("--request JSON must carry an intentSha256 field (64 lowercase hexadecimal characters)");
        args.intentSha256 = record.intentSha256;
      }
      scratchRequestRecord = record; scratchRequestSha256 = designSigningHash(Buffer.from(raw, "utf8"));
      scratchProofPath = scratchSiblingPath(canonicalRequestPath, "proof");
      scratchSignerPath = scratchSiblingPath(canonicalRequestPath, "signer");
      if (scratchProofPath === null || scratchSignerPath === null) {
        fail('--request file name must contain "request" so sibling proof/signer paths can be derived (e.g. reconcile-request-<id>.json)');
      }
    }
    const intentSha256 = args.intentSha256;
    const revalidateDesignSigning = designSigningObservation === null ? undefined : () => {
      const current = observeDesignApprovalSigningRequest(scratchRequestRecord, intentSha256, repository);
      if (current === null || current.snapshotSha256 !== designSigningObservation.snapshotSha256) fail("DAB-SIGN-REQUEST-DRIFT: request, source, receipt, candidate, mode or public policy changed during signing");
    };
    // The human is not asked to authorize a bare digest (ADR-0061 Decision 4): the
    // request recorded behind it is resolved and its own recorded reason, scope and
    // expiry are shown. Everything displayed is READ from that record and bounded by
    // it (see describeGuardMaintenanceWindowRequest); nothing here composes a guess
    // about what the action "probably" is. When no record resolves — a digest prepared
    // by another mechanism, in another repository, or a record that no longer
    // re-derives to this digest — the command says exactly that and shows nothing else.
    // The signature covers the digest either way; the summary is disclosure, never
    // authority.
    //
    // NVA-SIGENTRY-1: GMW is tried first -- the pre-existing, cheaper, common-case
    // resolver -- and an HGO signature-mode selection is tried only when GMW itself
    // does not resolve, closing the same blind-signature gap for the HGO ceremony
    // specifically (backlog/items/2026-08-08-the-signing-ceremony-is-designed-for-the-
    // verifier-not-the-signer.md finding 7). Both resolvers share the identical
    // never-fabricate contract, so trying a second one after the first fails closed
    // only WIDENS what can be disclosed, never what gets signed; when both fail closed
    // the honest fallback below is unchanged.
    // Readiness (assertReady) already ran above without --request; with --request it follows the request
    // checks and precedes publication.
    const describeGmw = dependencies.describeIntentRecord ?? describeGuardMaintenanceWindowRequest;
    const describeHgo = dependencies.describeHgoIntentRecord ?? describeHumanGuardOverrideSelection;
    let record = null, portableAgyAuthorship = null, portableCriticExport = null;
    const requestSchema = scratchRequestRecord?.schema;
    let invalidRequest = null;
    switch (requestSchema) {
      case "pipeline.human-guard-override-signature-digest.v1":
        record = describeHumanGuardOverrideSignatureRequest(scratchRequestRecord, {rootDir: repository, pluginRoot: PLUGIN_ROOT, scriptPath: SCRIPT});
        invalidRequest = "HGO-SIGN-REQUEST-INVALID: the exact original indexed request, plan, selection and intent must validate before signing"; break;
      case SIGNED_QUALITY_PACKAGE_SCHEMA:
        record = describeSignedQualityPackageIntent(scratchRequestRecord, intentSha256);
        invalidRequest = "QUALITY-PACKAGE-SIGN-REQUEST-INVALID: exact package digest, changed paths and bounded disclosure must validate before signing"; break;
      case DESIGN_APPROVAL_REQUEST_SCHEMA:
        record = designSigningObservation?.description ?? null;
        invalidRequest = "DAB-SIGN-REQUEST-INVALID: the actual design request does not bind its current intent"; break;
      case BOOTSTRAP_ACKNOWLEDGEMENT_REQUEST_SCHEMA:
        record = describeBootstrapAcknowledgementRequest(scratchRequestRecord, intentSha256);
        invalidRequest = "the bootstrap acknowledgement request does not bind its exact action and intent digest"; break;
      case MINI_PLAN_APPROVAL_REQUEST_SCHEMA:
        record = describeMiniPlanApprovalRequest(scratchRequestRecord, intentSha256, humanFacingLanguage);
        invalidRequest = "the mini-plan approval request does not bind its exact submission, PRD, spec and intent digest"; break;
      case PORTABLE_AGY_AUTHORSHIP_REQUEST_SCHEMA:
        record = portableAgyAuthorship = describePortableAgyAuthorshipRequest(scratchRequestRecord, intentSha256);
        invalidRequest = "the portable Agy authorship request does not bind its exact subject and intent digest"; break;
      case "pipeline.portable-critic-export-request.v1":
        record = portableCriticExport = describePortableCriticExportRequest(scratchRequestRecord, intentSha256);
        invalidRequest = "the portable Critic export request does not bind its exact subject and intent digest"; break;
      case "pipeline.organization-architecture-config-request.v1":
        record = describeArchitectureInheritedSourcesRequest(scratchRequestRecord, intentSha256, repository);
        invalidRequest = "the inherited architecture-source request does not bind its exact registry and intent digest"; break;
      case MODEL_FAMILY_APPROVAL_REQUEST_SCHEMA:
        record = describeModelFamilyApprovalRequest(scratchRequestRecord, { rootDir: repository });
        invalidRequest = "the model-family request does not bind the current candidate, exact v1 predecessor, complete mapping, and adapter-contract bytes"; break;
      case ADOPTION_APPROVAL_REQUEST_SCHEMA:
        record = describeAdoptionApprovalRequest(scratchRequestRecord, intentSha256);
        invalidRequest = "the adoption approval request does not bind its exact subject and intent digest"; break;
      case "pipeline.historical-fresh-review-request.v1":
        record = historicalFreshReviewProvider?.describeHistoricalFreshReviewApprovalRequest(scratchRequestRecord, intentSha256, repository) ?? null;
        invalidRequest = "historical fresh-review request does not bind the actual immutable inventory, exact current target and preparation-only purpose"; break;
      case SBOM_OVERRIDE_REQUEST_SCHEMA:
        record = describeSbomOverrideRequest(scratchRequestRecord, intentSha256);
        invalidRequest = "the SBOM override request does not bind its exact feature, findings, candidate and intent digest"; break;
      case FEATURE_ACCEPTANCE_REQUEST_SCHEMA:
        record = describeFeatureAcceptanceRequest(scratchRequestRecord, intentSha256, humanFacingLanguage);
        invalidRequest = "the feature-acceptance request does not bind its exact feature, candidate, Critic course, open checks and intent digest: the request file was changed after it was written; delete it and rerun the identical finish-feature.mjs command, which writes a fresh request. Nothing was signed"; break;
      case MERGED_ACCEPTANCE_REQUEST_SCHEMA: // C70 Z: the merged acceptance-and-push request, shown whole with the purpose line first
        record = describeMergedAcceptanceRequest(scratchRequestRecord, intentSha256);
        invalidRequest = "the merged acceptance-and-push request does not bind its exact feature, candidate, remote, destination, open checks, criteria and intent digest: the request file was changed after it was written; delete it and rerun the identical finish-feature.mjs command, which writes a fresh request. Nothing was signed"; break;
      case CRITIC_PO_EXCEPTION_REQUEST_SCHEMA:
        record = describeCriticPoExceptionRequest(scratchRequestRecord, intentSha256);
        invalidRequest = "the Critic PO exception request does not bind its exact feature, packet, range, scope, reason, open findings and intent digest: the request file was changed after it was written; delete it and rerun session-critic-finalizer.mjs po-exception-request with the same spec, which writes a fresh request. Nothing was signed"; break;
      case RUNNER_SWITCH_REBIND_REQUEST_SCHEMA:
        record = describeRunnerSwitchRebindRequest(scratchRequestRecord, intentSha256);
        invalidRequest = "the runner-switch packet rebind request does not bind its exact packet, candidate, target route, settled returns and intent digest"; break;
      case PR_MERGE_REQUEST_SCHEMA:
        record = describePrMergeRequest(scratchRequestRecord, intentSha256);
        invalidRequest = "the PR-merge request does not bind its exact PR, candidate, remote, branch, merge method and intent digest"; break;
      case DESIGN_WORKFLOW_APPROVAL_REQUEST_SCHEMA:
        fail("PO-HUMAN-REQUEST-RETIRED: use the current source-owned design approval request"); break;
      default:
        if (scratchRequestRecord !== null) record = { resolved: false, code: "PO-HUMAN-REQUEST-UNSUPPORTED", lines: [] };
        else {
          record = describeGmw({ rootDir: repository, intentSha256 });
          if (!record.resolved) record = describeHgo({ rootDir: repository, pluginRoot: PLUGIN_ROOT, intentSha256, scriptPath: SCRIPT });
        }
    }
    if (invalidRequest !== null && (record === null || record.resolved !== true)) fail(invalidRequest);
    if (portableAgyAuthorship !== null) {
      const checkPortable = dependencies.checkPortableAgyAuthorshipRequest ?? checkPortableAgyAuthorshipRequestOnHost;
      if (checkPortable({ repository, requestPath: portableRequestPath, taskId: scratchRequestRecord.subject.taskId, intentSha256 }) !== true) {
        fail("the portable Agy authorship request is not bound to a current local host and Critic PASS");
      }
    }
    if (portableCriticExport !== null) {
      const checkPortable = dependencies.checkPortableCriticExportRequest ?? checkPortableCriticExportRequestOnHost;
      if (checkPortable({ repository, requestPath: portableRequestPath, packetId: scratchRequestRecord.subject.producer.packetId, intentSha256 }) !== true) {
        fail("the portable Critic export request is not bound to a current consumed private Critic review");
      }
    }
    if (scratchRequestRecord !== null) assertReady();
    const materialArtifact = scratchRequestRecord !== null && record.resolved === true
      ? publishSigningReviewMaterial(repository, portableRequestPath, scratchRequestSha256, intentSha256, record)
      : record.materialArtifact ?? null;
    const revalidateSigningDisclosure = () => {
      revalidateDesignSigning?.();
      if (requestSchema === "pipeline.human-guard-override-signature-digest.v1") {
        const current = describeHumanGuardOverrideSignatureRequest(scratchRequestRecord, {rootDir: repository, pluginRoot: PLUGIN_ROOT, scriptPath: SCRIPT});
        if (current === null || canonicalJson(current.requestBinding) !== canonicalJson(record.requestBinding)
          || canonicalJson(current.materialArtifact) !== canonicalJson(record.materialArtifact)) fail("HGO-SIGN-REQUEST-DRIFT: the original indexed binding or physical plan changed during signing");
      }
      if (scratchRequestRecord !== null && record.resolved === true) {
        const requestRelative = repoScratchRelativePath(repository, portableRequestPath);
        if (readDesignSigningFile(repository, requestRelative, { request: true, maxBytes: SIGNING_REVIEW_MAX_BYTES }).sha256 !== scratchRequestSha256
          || readDesignSigningFile(repository, materialArtifact.path, { request: true, maxBytes: SIGNING_REVIEW_MAX_BYTES }).sha256 !== materialArtifact.sha256) fail("PO-SIGN-REVIEW-DRIFT");
      }
    };
    const disclosureLines = compactSigningDisclosure({ intentSha256, record, materialArtifact });
    // C30J-J12: the plain-language card (guard-override and design-approval requests only) opens the confirmation; the evidence lines
    // after it are exactly the compact disclosure above, byte for byte, and nothing bound by the signature changes.
    const confirmationLines = [...signingConfirmationCard({ requestSchema, request: scratchRequestRecord, record, language: humanFacingLanguage }), ...disclosureLines];
    // NVA-SIGNONCE-1: one human decision, not two. When the private key about to
    // sign is passphrase-protected, entering that passphrase at the OpenSSL
    // prompt below IS the deliberate human act, so the typed confirmation this
    // command otherwise requires is skipped -- but the disclosure itself (what is
    // being signed, and the recorded reason/scope/expiry when known) is composed
    // and printed either way, unconditionally, before OpenSSL ever runs. For a
    // key with no passphrase this stays byte-for-byte what it was before: the
    // confirmation remains the only human gate in that case, and removing it too
    // would leave none.
    revalidateSigningDisclosure();
    // C66-SIGNONCE: kept inline (pinned by C30J-J12); confirmBeforeSigning applies the identical rule to the other signing commands.
    if (isPrivateKeyPassphraseProtected(paths.privateKey, dependencies)) {
      printDisclosureOnly(confirmationLines, humanFacingLanguage);
    } else {
      requireExplicitConfirmation(confirmationLines, dependencies, humanFacingLanguage);
    }
    // A shared external key directory is normal: it must never make one
    // ceremony overwrite the proof returned by an earlier ceremony.  The
    // digest is already the signed identity, so use it in every authoritative
    // artifact name.  `intent` and `signature` remain short-lived, whereas
    // proof and signer are durable, independently consumable records.
    const manual = {
      intent: artifactPath(directory, `intent-${intentSha256}.txt`),
      signature: artifactPath(directory, `signature-${intentSha256}.bin`),
      proof: artifactPath(directory, `proof-${intentSha256}.json`),
      signer: artifactPath(directory, `signer-${intentSha256}.json`),
    };
    const signed = signIntentIntoProof({ intentSha256, keys: paths, artifacts: manual, io: { write, read }, dependencies, beforePrivateKey: revalidateSigningDisclosure, beforePublish: revalidateSigningDisclosure });
    revalidateSigningDisclosure();
    // NVA-SWEEP-F2: this is the "write the proof" half -- the durable proof written to
    // the external `--directory` above is UNCHANGED (still the artifact every other
    // verifier reads), and this is an ADDITIONAL mirror into the same repo-root
    // scratch/ location `--request` was read from, so the requesting agent session
    // finds the proof waiting in its OWN root on its next turn with no PO-run `cp`
    // step in between.
    if (scratchProofPath !== null) {
      // NVA-SWEEP-F2f-REWORK (Critic finding 1): the same symlink/hardlink/regular-file
      // hardening artifactPath() applies to every OTHER write target of this command,
      // applied here immediately before each scratch/ mirror write -- refuses rather than
      // following a symlink or overwriting a hardlinked file planted at either derived path.
      assertUnlinkedRegularFileOrAbsent(scratchProofPath, "scratch mirror artifacts must be unlinked regular files inside this repository's own scratch/ directory");
      write(scratchProofPath, `${JSON.stringify(signed.proof, null, 2)}\n`, { mode: 0o600 });
      assertUnlinkedRegularFileOrAbsent(scratchSignerPath, "scratch mirror artifacts must be unlinked regular files inside this repository's own scratch/ directory");
      write(scratchSignerPath, `${JSON.stringify(signed.signer, null, 2)}\n`, { mode: 0o600 });
    }
    // NVA-CLI-FEEDBACK-1: state the paths this call just wrote -- the external
    // intent-specific proof/signer (durable, read by every verifier) and, when --request
    // was used, the additional repo-scratch mirror. The pre-existing top-level
    // scratchProofPath/scratchSignerPath fields are kept unchanged for callers
    // that already read them; `paths` is purely additive.
    return {
      ok: true, code: "PO-HUMAN-SIGN-INTENT-READY", intentSha256, signer: signed.signer,
      paths: {
        proof: manual.proof,
        signer: manual.signer,
        ...(scratchProofPath !== null ? { scratchProofPath, scratchSignerPath } : {}),
      },
      ...(scratchProofPath !== null ? { scratchProofPath, scratchSignerPath } : {}),
    };
  }
  if (!exists(paths.request) || !exists(paths.publicKey) || !exists(paths.authority)) fail("run setup and prepare before approving");
  const request = approvalRequestFromExternalJson(json(paths.request));
  const intentSha256 = request?.approvalIntent?.sha256;
  if (!SHA.test(intentSha256 ?? "")) fail("request has no valid approval intent");
  if (args.command === "approve" || args.command === "approve-critical") {
    if (!exists(paths.privateKey)) fail("private key is unavailable");
    // TR-S1 (Ruling 78): refuse an unreadable or unencrypted key before the confirmation prompt.
    assertPoPrivateKeyProtected(paths.privateKey, dependencies);
    const kind = critical ? request?.action?.kind : request?.approvalIntent?.value?.kind;
    const facts = [`kind: ${kind}`, `candidate commit: ${request?.candidate?.commit}`];
    if (critical) {
      facts.push(`action subject sha256: ${request?.action?.subjectSha256}`);
      facts.push(`action expires at: ${request?.action?.expiresAt}`);
    }
    // AC-261: the push/critical-action signing command shows the same compact,
    // digest-bound disclosure as sign-intent, never a free-form dump.
    confirmBeforeSigning(compactSigningDisclosure({ intentSha256, record: { resolved: true, lines: facts } }), paths.privateKey, dependencies, humanFacingLanguage);
    const signed = signIntentIntoProof({ intentSha256, keys: paths, artifacts: { intent: paths.intent, signature: paths.signature, proof: paths.proof, signer: paths.signer }, io: { write, read }, dependencies });
    // NVA-CLI-FEEDBACK-1: state the paths this call just wrote (proof/signer
    // survive; intent/signature are removed by signIntentIntoProof).
    return { ok: true, code: "PO-HUMAN-PROOF-READY", intentSha256, signer: signed.signer, paths: { proof: paths.proof, signer: paths.signer } };
  }
  if (!exists(paths.proof)) fail("run approve before verify");
  const candidate = (dependencies.observeCandidate ?? observeCleanCandidate)(repository);
  if (request?.candidate?.commit !== candidate.commit || request?.candidate?.tree !== candidate.tree) fail("proof request is not bound to the current clean candidate");
  // The shared trustPolicy contract (verifyPoApprovalProof et al.) checks an EXACT
  // {keyReference, publicKeySha256} shape; the LOCAL authority record additionally
  // carries `humanName` (SETUP-1). Only the two key-identity fields travel into
  // verification -- the same split signIntentIntoProof already keeps between the local
  // authority record and the shared proof/trustPolicy contract.
  const localAuthorityRecord = json(paths.authority);
  const trustPolicy = { keyReference: localAuthorityRecord.keyReference, publicKeySha256: localAuthorityRecord.publicKeySha256 };
  const verified = critical
    ? verifyCriticalActionApprovalRequest({ request, trustPolicy, proof: json(paths.proof), expectedCandidate: candidate, expectedAction: request.action })
    : verifyThreatModelApprovalRequest({ request, trustPolicy, proof: json(paths.proof) });
  return { ok: true, value: verified };
}

/**
 * The fork-disposition half of the ceremony (ADR-0072), split from
 * `runHumanApproval` because inspecting the fork is asynchronous and because
 * nothing about the `push`/`deploy`/`publication` branches may change to
 * accommodate it.
 *
 * `prepare-fork-disposition` is agent work and writes only public bytes;
 * `approve-fork-disposition` re-checks the prepared request against the fork
 * as it stands NOW and then hands the signing itself to the untouched
 * `approve-critical` branch, so there is exactly one OpenSSL/confirmation path
 * in this file; `verify-fork-disposition` is public readback that predicts the
 * store's own decision by rebuilding the subject the same way and verifying
 * against the SAME anchor the store will use — the repository's declared
 * `project/critical-human-proof.json` trustAnchor, never the external
 * directory's `trust-policy.json`, which is the signer's own claim about its
 * own key.
 */
export async function runForkDispositionApproval(argv = process.argv.slice(2), dependencies = {}) {
  const args = parseHumanArgs(argv, dependencies); if (args.error) failParse(args);
  if (!FORK_DISPOSITION_COMMANDS.has(args.command)) fail(USAGE);
  const repository = resolve(args.repoRoot);
  const directory = externalDirectory(repository, resolve(args.directory), { create: args.command === "prepare-fork-disposition" });
  // PO-KEYDIR-01(B): every per-transaction artifact filename this command writes must
  // carry the same repository-fingerprint segment executeHumanApproval() computes for
  // the SAME repoRoot/directory/kind -- approve-fork-disposition delegates signing into
  // that shared function (below), which independently derives this exact fingerprint
  // for the paths it looks up; a mismatch here means prepare/verify write and read one
  // filename while approve looks for another, silently reporting "run setup and prepare
  // before approving" even though prepare just ran.
  const gitCommonDir = resolveGitCommonDir(repository, dependencies);
  const repositoryFingerprint = derivePoGateRepositoryFingerprint({ gitCommonDir: gitCommonDir ?? repository, primaryRoot: repository }).slice(0, 12);
  const suffix = `-${repositoryFingerprint}-critical-${GOVERNANCE_FORK_DISPOSITION_APPROVAL.kind}`;
  const paths = {
    request: artifactPath(directory, `request${suffix}.json`),
    authority: artifactPath(directory, "trust-policy.json"),
    proof: artifactPath(directory, `proof${suffix}.json`),
  };
  const write = dependencies.writeFile ?? writeFileSync; const exists = dependencies.exists ?? existsSync;
  const sequence = Number(args.sequence);
  const subject = await forkDispositionSubject(args, repository, sequence);
  if (args.command === "prepare-fork-disposition") {
    const request = createCriticalActionApprovalRequest({
      candidate: subject.candidate,
      featureId: GOVERNANCE_FORK_DISPOSITION_APPROVAL.featureId,
      // The fixed LABEL bytes, never a repository file: a disposition is a
      // store-level governance act with no sprint plan/spec of its own, and the
      // signer must be able to rebuild these offline with no repository I/O.
      planBytes: Buffer.from(GOVERNANCE_FORK_DISPOSITION_APPROVAL.planLabel, "utf8"),
      specBytes: Buffer.from(GOVERNANCE_FORK_DISPOSITION_APPROVAL.specLabel, "utf8"),
      action: { kind: GOVERNANCE_FORK_DISPOSITION_APPROVAL.kind, subjectSha256: subject.subjectSha256, expiresAt: args.expiresAt },
    });
    write(paths.request, `${JSON.stringify(request, null, 2)}\n`, { mode: 0o600 });
    return {
      ok: true,
      code: "PO-HUMAN-FORK-DISPOSITION-REQUEST-READY",
      candidate: request.candidate,
      subjectSha256: subject.subjectSha256,
      intentSha256: request.approvalIntent.sha256,
      action: request.action,
      forkedEventDigests: [...subject.subject.forkedEventDigests],
      acknowledgedEventIds: [...subject.acknowledgedEventIds],
    };
  }
  if (!exists(paths.request)) fail("run prepare-fork-disposition first");
  const request = json(paths.request);
  if (request?.action?.kind !== GOVERNANCE_FORK_DISPOSITION_APPROVAL.kind || request?.action?.subjectSha256 !== subject.subjectSha256) {
    fail("the prepared request does not bind the conflicting entries that exist at this sequence now; prepare it again");
  }
  // F2 fix (Critic round 3): pin the same three authority fields
  // `verify-fork-disposition` checks further below, but HERE, before
  // `approve-fork-disposition` delegates into a real OpenSSL signing
  // operation. Without this, a prepared request with correct
  // `action.kind`/`action.subjectSha256` but a tampered `approvalIntent.value`
  // field would still reach signing -- wasting a real signature on a request
  // that the store's own write-time check (`authorizeForkDisposition`) would
  // later refuse to persist anyway, since it pins these same fields.
  {
    const pinnedIntent = request?.approvalIntent?.value;
    if (pinnedIntent?.featureId !== GOVERNANCE_FORK_DISPOSITION_APPROVAL.featureId
      || pinnedIntent?.planSha256 !== GOVERNANCE_FORK_DISPOSITION_APPROVAL.planSha256
      || pinnedIntent?.specSha256 !== GOVERNANCE_FORK_DISPOSITION_APPROVAL.specSha256) {
      fail("the prepared request was not issued for the fork-disposition authority");
    }
  }
  if (args.command === "approve-fork-disposition") {
    // Deliberately the EXISTING critical signing branch, unchanged: same
    // confirmation gate, same OpenSSL invocation, same artifact names, same
    // proof shape. Entered with the parsed form of the `approve-critical`
    // invocation this used to spell as argv, because that argv is now correctly
    // refused: `--kind governance-fork-disposition` on the `-critical` trio was
    // itself an escape route (an unverifiable request written over this
    // command's own artifact). The values below are the ones that argv produced.
    return executeHumanApproval({
      command: "approve-critical",
      keyReference: args.keyReference,
      repoRoot: args.repoRoot,
      directory: args.directory,
      kind: GOVERNANCE_FORK_DISPOSITION_APPROVAL.kind,
    }, dependencies);
  }
  if (!exists(paths.authority) || !exists(paths.proof)) fail("run approve-fork-disposition before verifying");
  const policy = readCriticalHumanProofPolicy(repository);
  if (!policy.ok) fail("project/critical-human-proof.json declares no usable trustAnchor, so the store can verify no external approval");
  // RW1-TRUSTANCHOR: this used to read the legacy SINGULAR `policy.trustAnchor` field
  // only, which is permanently `null` once `critical-human-proof.json` carries the v3
  // `trustAnchors` SET (critical-human-proof-policy.mjs) -- every v3 policy made this
  // command fail closed regardless of what it actually declares. Mirrors the resolution
  // `guard-maintenance-window.mjs` (NVA-GMWFIX-1/2) established for this exact class of
  // ceremony: a NON-EMPTY v3 set wins; an absent OR EMPTY v3 set falls through to the
  // legacy singular field; and, unlike the general "any well-formed key may sign"
  // default posture `trustAnchorsFor`/push/deploy/release-preflight use for an absent
  // set, fork-disposition deliberately does NOT adopt that posture here -- "the
  // fork-disposition commands refuse every self-minting shortcut"
  // (po-human-approval.test.mjs) requires an undeclared key to stay unverifiable, since
  // this ceremony resolves conflicting governance-ledger content and must never become
  // self-serviceable by an agent holding no PO key at all. `governance-event-store.mjs`'s
  // `authorizeForkDisposition` -- the store's own write-time check this command predicts
  // (see this function's doc comment) -- carries the identical fix for the identical
  // reason.
  const anchors = Array.isArray(policy.trustAnchors) && policy.trustAnchors.length > 0
    ? policy.trustAnchors
    : (policy.trustAnchor !== null ? [policy.trustAnchor] : []);
  if (anchors.length === 0) fail("project/critical-human-proof.json declares no usable trustAnchor, so the store can verify no external approval");
  const intent = request?.approvalIntent?.value;
  if (intent?.featureId !== GOVERNANCE_FORK_DISPOSITION_APPROVAL.featureId
    || intent?.planSha256 !== GOVERNANCE_FORK_DISPOSITION_APPROVAL.planSha256
    || intent?.specSha256 !== GOVERNANCE_FORK_DISPOSITION_APPROVAL.specSha256) {
    fail("the prepared request was not issued for the fork-disposition authority");
  }
  const proof = json(paths.proof);
  let verified;
  for (const trustPolicy of anchors) {
    verified = verifyCriticalActionApprovalRequest({ request, trustPolicy, proof, expectedCandidate: subject.candidate, expectedAction: request.action });
    if (verified.verified || verified.code !== "CRITICAL-ACTION-EXTERNAL-AUTHORITY-REQUIRED") break;
  }
  if (!verified.verified) fail(`the fork disposition approval does not verify (${verified.code}${verified.cause ? `; ${verified.cause}` : ""})`);
  return {
    ok: true,
    code: "PO-HUMAN-FORK-DISPOSITION-VERIFIED",
    value: verified,
    subjectSha256: subject.subjectSha256,
    acknowledgedEventIds: [...subject.acknowledgedEventIds],
    approval: { mode: "signature", request, proof },
  };
}

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && ["--help", "-h"].includes(argv[0])) {
    process.stdout.write(`${USAGE}\n`);
  } else {
    try {
      const result = FORK_DISPOSITION_COMMANDS.has(argv[0]) ? await runForkDispositionApproval(argv) : await runHumanApproval(argv);
      process.stdout.write(formatHumanApprovalCliResult(result));
      const repoFlag = argv.indexOf("--repo-root");
      const repoDir = resolve(repoFlag >= 0 && argv[repoFlag + 1] ? argv[repoFlag + 1] : ".");
      const line = signatureRecordedLine(result, { language: resolveHumanFacingLanguage(repoDir, {}), root: repoDir });
      if (line !== "") process.stdout.write(line);
    } catch (error) { process.stderr.write(formatHumanApprovalFailure(error)); process.exitCode = 2; }
  }
}
