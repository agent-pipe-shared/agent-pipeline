#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { DEFAULT_SIGNATURE_WINDOW_MS, awaitSignatureFields, isProofSubjectSha256, pushPrepareWaitGuidance } from "../lib/signed-proof-wait.mjs";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { attachRunbookLink, runbookLine } from "../lib/runbook-link.mjs";
import { renderHumanCopySafeCommand } from "../lib/copy-safe-command.mjs";
import { renderHumanStep } from "../lib/human-command-render.mjs";
import { criticalProofWaiverFor, readCriticalHumanProofPolicy, readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { readMachinePlane, resolveLocalOperatorKeyAnchor } from "../lib/machine-plane.mjs";
import { gateConfig, loadManifestSafe } from "../lib/manifest.mjs";
import { CHECKPOINT_LANE, PUSH_DESTINATION_POLICY_SCHEMA, classifyPushDestination } from "../lib/push-destination-policy.mjs";
import { PUSH_THREAT_MODEL_UNCHANGED_MARKER } from "../lib/push-threat-model-materialize.mjs";
import { PUSH_THREAT_MODEL_TEMPLATE_NOTICE, PUSH_THREAT_MODEL_TEMPLATE_STATE, pushThreatModelFileUnchanged, pushThreatModelVerdict } from "../lib/push-threat-model-gate.mjs";
import { declaredRepositoryMode, repositoryModeDisagreement } from "./repository-freshness.mjs";
import { CALIBRATION_PATHS } from "../lib/project-authority.mjs";
import { discardConsumedUntrackedResumeHint } from "../lib/pipeline-owned-files.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { exportHandoverQueue, sliceQueueLocation } from "../lib/slice-queue-location.mjs";
import { authorizeCriticalPushCommand, criticalPushScratchArtifactPaths, parseHumanArgs, resolvePoKeyDirectory } from "./po-human-approval.mjs";
import { signaturePurposeForRepo } from "../lib/po-human-approval-core.mjs";
import { projectDir, readState, run as pipelineStateRun, statePath } from "./pipeline-state.mjs";
import { VERIFY_EVIDENCE_DEFAULT_PATH } from "../lib/verify-evidence-path.mjs";
import { checkCurrentCriticBoundVerify } from "./check-critic-bound-verify.mjs";
import { evidenceCarriedForward } from "../lib/evidence-carry-forward-reader.mjs";
import { deriveRegisteredCourseBases } from "../lib/critic-course-admission.mjs";
import { describeCriticCarry, readCarriedForwardReadback } from "../lib/critic-evidence-carry.mjs";
import { requiresPublicationReview } from "../lib/publication-review-requirement.mjs";
import { criticalActionAuthority } from "../lib/critical-action-authorization-read.mjs";
import { acceptedDecisionDigests } from "../lib/close-acceptance-record.mjs";
import { proposedDismissalRows, undecidedDismissalSentence } from "../lib/security-triage-receipt.mjs";
import { authorizeRecordedPush, isMergedFollowUpRecord, withPushApprovalForDestination } from "../lib/critical-action-authorization.mjs";
import { PUSH_PR_MERGE_PURPOSE_KIND, wrapSignaturePurposeLines } from "../lib/critical-action-approval-card.mjs";
import { DESTINATION_RE, REMOTE_RE, buildPushChain, parseGitHubRemoteOwner, readActiveGhAccount, remoteCommit, renderPushChain } from "../lib/push-prepare-core.mjs";
import { PIPELINE_STATE_SCRIPT_PATH, PUSH_THREAT_MODEL_PATH, applyChatPrMerge, buildPrMergeFollowOn, buildPrMergePrepareFlags, checkEvidenceFreshness, checkIncompleteFeatureClose, checkWorkingTreeClean, gitOutput, parseArgs, rawGitStatus, readCandidateSource, readCandidateState, readJson, resolveHeadCommit, resolveVerifyRemedyPlan, sealedMiniCloseStatus, threatModelRiskAcceptanceNotice, writePrMergeSubjectFile } from "./push-prepare-cli-support.mjs";

export { PIPELINE_STATE_SCRIPT_PATH, PUSH_THREAT_MODEL_PATH, USAGE, checkEvidenceFreshness, checkWorkingTreeClean, parseArgs, resolveHeadCommit, resolveVerifyRemedy, resolveVerifyRemedyPlan } from "./push-prepare-cli-support.mjs";

/**
 * NVA-J-PUSHPREPGATE: reads the effective `gates.security` mode via the shared
 * `gateConfig()` reader (`../lib/manifest.mjs`) -- never a second, hand-rolled
 * manifest reader -- and applies the exact same activation rule
 * `guard-push.mjs` already enforces at push time (`securityGate &&
 * securityGate.mode !== "off"`, see that file's `(b) security evidence`
 * comment). No `security` gate configured at all, or configured with mode
 * `"off"`, both mean the gate is inactive; anything else (e.g. `"blocking"`)
 * means it is active.
 */
export function isSecurityGateActive(dir, deps = {}) {
  const loadManifest = deps.loadManifestSafe ?? loadManifestSafe;
  const readGateConfig = deps.gateConfig ?? gateConfig;
  const manifest = loadManifest(dir);
  const securityGate = readGateConfig(manifest, "security");
  return Boolean(securityGate) && securityGate.mode !== "off";
}

/**
 * PF-32 (D56 (3)): `--checkpoint` is only a checkpoint if guard-push will classify the exact refspec as one.
 * Without a valid `pushDestinationPolicy` the guard treats the push as a protected publication and demands
 * Verify and security evidence, so a signature collected here would be spent for nothing. Checked before
 * any signing command is printed, with the same classifier the guard uses.
 */
export function checkCheckpointDestination(dir, { remote, destination, sourceRef }, deps = {}) {
  const loadManifest = deps.loadManifestSafe ?? loadManifestSafe;
  const manifest = loadManifest(dir);
  const classification = classifyPushDestination({ manifestStatus: manifest ? "ok" : "invalid", policy: manifest?.pushDestinationPolicy, binding: { ok: true, remote, sourceRef, destination } });
  if (classification.lane === CHECKPOINT_LANE) return { id: "checkpoint-destination", ok: true, message: "guard-push classifies this refspec as a feature checkpoint." };
  const optIn = !classification.policy?.ok;
  return {
    id: "checkpoint-destination",
    ok: false,
    message: `guard-push would treat this push as a protected publication, not a checkpoint: ${classification.reason}.`,
    remedy: optIn
      ? `opt in once: add "pushDestinationPolicy: { schema: ${PUSH_DESTINATION_POLICY_SCHEMA}, checkpointNamespace: refs/heads/feat/ }" to the project manifest through its sanctioned route, then approve the plan again (the approval binds the manifest)`
      : "push the checked-out feature branch to the same name under the checkpoint namespace (source and destination must be equal)",
  };
}

const PUSH_THREAT_MODEL_REMEDY = "node plugins/pipeline-core/scripts/pipeline-state.mjs materialize-push-threat-model  # then review, commit it";

export function checkPushThreatModel(dir, deps = {}) {
  // D4a (candidate 19): while a push approval is active the model must also be usable (non-empty, a document), not merely present.
  // No active push approval: the check below runs exactly as before.
  const verdict = pushThreatModelVerdict(dir, { loadManifest: deps.loadManifestSafe });
  if (verdict.active && !verdict.ok) {
    return { id: "push-threat-model", ok: false, code: verdict.code, message: verdict.message, remedy: `${verdict.repair.command}  # ${verdict.repair.commitRule}` };
  }
  const exists = (deps.exists ?? existsSync)(join(dir, PUSH_THREAT_MODEL_PATH));
  if (!exists) {
    return {
      id: "push-threat-model",
      ok: false,
      message: `${PUSH_THREAT_MODEL_PATH} does not exist.`,
      remedy: PUSH_THREAT_MODEL_REMEDY,
    };
  }
  // Candidate 22 (CGR-18, CGF-19): an unchanged template is named template-unchanged. The critical profile already refused it above (active gate);
  // everywhere else it is a notice (the verdict carries it when the gate is active, the file itself is read when it is not).
  if (verdict.templateState === PUSH_THREAT_MODEL_TEMPLATE_STATE || (!verdict.active && pushThreatModelFileUnchanged(dir))) {
    return { id: "push-threat-model", ok: true, code: PUSH_THREAT_MODEL_TEMPLATE_STATE, message: verdict.notice ?? PUSH_THREAT_MODEL_TEMPLATE_NOTICE };
  }
  return { id: "push-threat-model", ok: true, message: `${PUSH_THREAT_MODEL_PATH} is present.` };
}

/**
 * Candidate 22 (CGR-19): `repositoryMode` is written once at onboarding and nothing read it, so a project that says `local-only` was pushed.
 * Compares the calibrated mode with the real push target (a remote this repository has) and names ONE notice on a mismatch, null otherwise.
 * Advice only: it writes nothing and refuses nothing, so the report's `ready` does not move. The notice names the one narrow command that writes the
 * field (scripts/repository-mode-promote.mjs, admitted at the commit boundary without a signature) and that the fix is a commit, hence before the
 * candidate; every other calibration change stays on the signed guard-override route.
 */
export function repositoryModeNotice(dir, { remote, destination }, deps = {}) {
  let declared;
  try { declared = (deps.declaredRepositoryMode ?? declaredRepositoryMode)(dir); } catch { return null; }
  const listed = gitOutput(dir, ["remote"], deps);
  const remotes = (listed ?? "").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  // C71-N (W-T12): a repository that declares remote-tracked but has no remote at all is named with both values (null when git cannot answer).
  if (declared?.mode === "remote-tracked" && listed === "") {
    const found = repositoryModeDisagreement("remote-tracked", "none");
    return { id: "repository-mode", code: "PUSH-REPOSITORY-MODE-REMOTE-TRACKED-WITHOUT-REMOTE", declaredRepositoryMode: found.declaredRepositoryMode, observedRemote: found.observedRemote, message: `${found.message} This push targets "${remote}" (${destination}).` };
  }
  if (declared?.mode !== "local-only") return null;
  if (!remotes.includes(remote)) return null;
  const [neutralCalibration, legacyCalibration] = CALIBRATION_PATHS;
  const file = existsSync(join(dir, neutralCalibration)) ? neutralCalibration : legacyCalibration;
  const mirror = existsSync(join(dir, neutralCalibration)) && existsSync(join(dir, legacyCalibration)) ? ` and in its byte-equal mirror ${legacyCalibration}` : "";
  // C72 W3-CL2 (C28): the exact stage and commit commands of the promotion, with the stage-0 trailers; this report prints them and never commits.
  const promotedPaths = mirror === "" ? [file] : [neutralCalibration, legacyCalibration];
  const commit = { paths: promotedPaths, steps: [`git add -- ${promotedPaths.join(" ")}`, `git commit -m "chore(calibration): promote repositoryMode to remote-tracked" --trailer "AI-Assisted: true" --trailer "Dispatch: stage-0 (elephant)" -- ${promotedPaths.join(" ")}`] };
  return {
    id: "repository-mode",
    code: "PUSH-REPOSITORY-MODE-MISMATCH",
    declaredRepositoryMode: "local-only",
    observedRemote: remote,
    message: `the calibration (${file}) declares repositoryMode "local-only" (written once at onboarding), but this push targets the configured remote "${remote}" (${destination}). `
      + `Correct the calibration: set "repositoryMode" to "remote-tracked" in ${file}${mirror} with the one narrow command node <plugin-root>/scripts/repository-mode-promote.mjs --root <project-root> --to remote-tracked `
      + "(it changes only that one value, needs a configured remote and prints the paths to commit; the pre-commit hook admits exactly that change without a signature). "
      + "It is routine agent work, its own recorded step, and needs no separate PO decision or signature; the push itself stays behind its signature. The push continues in the same feature: commit the printed paths as their own commit, run Verify again (its evidence is bound to the new HEAD), then run push-init again. The Critic evidence of the reviewed candidate carries across this one commit, because the carry admits exactly this one-token change and nothing else in the calibration (any other calibration change ends it, CVL-CARRY-CONTENT-CHANGED). Any other change to the calibration stays on the signed route (a PO-approved guard override: node <plugin-root>/scripts/guard-human-override.mjs plan). "
      + "Nothing was written now and nothing is refused; if \"local-only\" is the truth, the push target is what is wrong.",
    // C28-ONBOARDING-QUESTIONS (PO decision 2026-11-10): the same correction as a typed agent step, no signature, recorded as its own commit.
    action: {
      kind: "command", executable: process.execPath,
      argv: [fileURLToPath(new URL("./repository-mode-promote.mjs", import.meta.url)), "--root", dir, "--to", "remote-tracked"],
      mutation: true, requiresConfirmation: false, requiresSignature: false, recordedAs: "its own commit", executionBoundary: "local-process",
      expected: { schema: "pipeline.repository-mode-promotion.v1", statuses: ["promoted", "unchanged"] },
    },
    commit,
    then: [
      "stage exactly the paths the command prints (git add -- <paths>) and commit them as their own commit; the pre-commit hook admits the one-token change without a signature",
      "run Verify again: its evidence is bound to the new HEAD",
      "run push-init again: the Critic carry admits exactly this commit, so the review of this feature still binds the candidate",
      "continue to the signature as before",
    ],
  };
}

/**
 * C72 W3-CL2 (C28; ADR-0122): the close's Verify is reused, not run again, when HEAD's tree is the tree the passing record verified (another commit over the same bytes). The reuse names both
 * sides as the record's provenance; any other record falls through to the existing carry-forward. Read-only.
 */
function withVerifyTreeReuse(dir, deps) {
  const inner = deps.evidenceCarriedForward ?? evidenceCarriedForward;
  return { ...deps, evidenceCarriedForward: (input) => {
    const headTree = gitOutput(dir, ["rev-parse", "--verify", "HEAD^{tree}"], deps)?.trim();
    const recorded = input.record?.tree ?? input.record?.candidate?.tree;
    if (input.kind === "verify" && input.record?.exitCode === 0 && typeof headTree === "string" && headTree !== "" && recorded === headTree) {
      return { carried: true, reason: "PRODUCT-SET-IDENTICAL", passedOverCommits: [], provenance: { reuse: "the close's Verify: HEAD's tree equals the verified candidate tree (ADR-0122)", verifiedCommit: input.record.commit ?? null, verifiedTree: headTree } };
    }
    return inner(input);
  } };
}

/**
 * D2(e): reports whether the critical-human-proof posture is an unrestricted
 * set (any well-formed key may sign) or a pinned set, and -- when pinned --
 * whether the key in the resolved local approval directory is a member. This
 * exists because that membership check currently happens only at push time:
 * under a v3 `trustAnchors` policy, `pipeline-state.mjs`'s pre-existing anchor
 * check (~line 2754) reads only the singular `policy.trustAnchor` and is
 * skipped entirely, so a key mismatch surfaces only after the human has
 * already signed.
 *
 * NVA-N-PUSHDIAG: this must resolve every shape of the document EXACTLY the
 * way `trustAnchorsFor()` (`../lib/critical-action-authorization.mjs`) does --
 * that function is the reference; this one used to disagree with it. A v1/v2
 * document with no `trustAnchor` at all used to mean "this route is
 * unavailable" there (`PUSH-PROOF-TRUST-ANCHOR-MISSING`); as of
 * TRUST-ON-FIRST-USE (backlog:
 * 2026-08-28-a-v1-trust-anchor-makes-the-signature-push-route-functionless.md,
 * PO decision 2026-08-29) it instead means "no key pinned YET" -- the first
 * successful push authorizes with any well-formed key and pins it, exactly
 * like a v3 document's explicit empty `trustAnchors: []` for that one call,
 * except the anchor-less case is a ONE-TIME open window (it self-closes the
 * moment a key is pinned) where the v3 empty-array posture stays permanently
 * open.
 *
 * NARROWED (NVA-CF-TOFUFIX, PO decision 2026-08-29, "TOFU-Fix" ->
 * "A: Provenienz verlangen", same-day follow-up to TRUST-ON-FIRST-USE above):
 * `trustAnchorsFor()`'s open-verification window no longer accepts ANY
 * well-formed key on the anchor-less path -- only a signer that resolves to
 * THIS machine's own registered operator key
 * (`resolveLocalOperatorKeyAnchor()`, `../lib/machine-plane.mjs`, the same
 * `readMachinePlane().poKeyDirectory` -> that directory's own
 * `trust-policy.json` two-hop lookup) may consume it at all; every other
 * signer is refused outright, not merely left unpinned
 * (`${prefix}-TRUST-ANCHOR-MISSING`). This diagnostic now AGREES rather than
 * merely describing the posture: for the anchor-less case it independently
 * resolves the same local-machine anchor (via the identical
 * `resolveLocalOperatorKeyAnchor()` resolution, given the SAME `deps` this
 * function already threads through) and reports `ok:true` only when this
 * machine actually has one; when it does not, it reports `ok:false`, a
 * TRUST-ANCHOR-MISSING-shaped precondition-unmet outcome -- never the
 * unconditional `ok:true` this diagnostic used to report for that case. The
 * v3 explicit-empty-set posture below (`anchors.length === 0`) is untouched
 * by this: it was never routed through the narrowing gate either, in the
 * authorization module or here.
 */
export function checkCriticalHumanProofPolicy(dir, deps = {}) {
  const readPolicy = deps.readCriticalHumanProofPolicy ?? readCriticalHumanProofPolicy;
  const policy = readPolicy(dir);
  const id = "critical-human-proof-policy";
  if (!policy.ok) {
    return { id, ok: false, message: `project/critical-human-proof.json could not be read (${policy.code}).`, remedy: "fix or remove project/critical-human-proof.json" };
  }
  // Mirrors `trustAnchorsFor()`'s own branching exactly (see the comment above): a v1/v2
  // document carries no set concept at all (`trustAnchors` stays `null`), so its `trustAnchor`
  // is the only signal -- `null` there means no key has been pinned yet, and the first
  // successful push pins whichever well-formed key signs it (trust-on-first-use).
  if (policy.trustAnchors === null && policy.trustAnchor === null) {
    // NARROWED (see the doc comment above): agree with `trustAnchorsFor()` by resolving the
    // identical local-machine anchor, through the SAME `deps` this function already threads
    // to every other check below -- `resolveLocalOperatorKeyAnchor()`'s dependency-injection
    // keys (`homedirFn`/`realpathSyncFn`/`existsSyncFn`/`readFileSyncFn`) never collide with
    // this file's own flat `exists`/`readFile` keys, so no separate deps namespace is needed;
    // a test that wants a hermetic result overrides `homedirFn` (mirrors
    // `critical-action-authorization.test.mjs`'s `machinePlaneFixture()`), and a production
    // caller that overrides nothing gets the real machine, exactly like `authorizeRecordedPush`.
    // R7-6-F6 (Elephant rulings (3) and (8), PO decision AC): resolve the approval key directory
    // through the ONE shared resolver, not through the machine plane alone. The real gate
    // (`localOperatorAnchorFor`) proves only the machine-wide default key, so first-use pinning
    // accepts only a result whose tier is "machine-plane": every other resolved tier (flag,
    // environment, legacy repository scope) is refused here -- never green for a key the real gate
    // would refuse -- and a consulted-but-invalid store is a failure distinct from an absent one.
    const resolution = resolvePoKeyDirectory({
      repoRoot: dir,
      dependencies: { ...deps, readMachinePlaneFn: deps.readMachinePlaneFn ?? deps.readMachinePlane ?? readMachinePlane },
    });
    if (resolution.status === "invalid") {
      return {
        id, ok: false,
        message: `posture: unrestricted, once (trust-on-first-use) -- but TRUST-ANCHOR-MISSING: project/critical-human-proof.json declares no trustAnchor and no trustAnchors, and the store that names this machine's approval key directory is invalid (${resolution.store}: ${resolution.code}), so no first-use key can be proved.`,
        remedy: "fix or remove the invalid key-directory store (machine-wide: ~/.agent-pipeline/machine.json; legacy per-repository: this repository's remembered PO key-directory store), then retry",
      };
    }
    if (resolution.status === "resolved" && resolution.source !== "machine-plane") {
      return {
        id, ok: false,
        message: `posture: unrestricted, once (trust-on-first-use) -- but TRUST-ANCHOR-MISSING: project/critical-human-proof.json declares no trustAnchor and no trustAnchors, and the approval key directory here resolves through the ${resolution.source} tier, but only the machine-wide default key (poKeyDirectory in ~/.agent-pipeline/machine.json) can be pinned on first use -- the real push gate proves no other key, so the open-verification route is unavailable until the key is registered as the machine-wide default.`,
        remedy: "register the key to pin as this machine's default (poKeyDirectory in ~/.agent-pipeline/machine.json), or pin a trustAnchor explicitly in project/critical-human-proof.json before the first push",
      };
    }
    const resolveLocalAnchor = deps.resolveLocalOperatorKeyAnchor ?? resolveLocalOperatorKeyAnchor;
    const localAnchor = resolveLocalAnchor(deps);
    if (localAnchor === null) {
      return {
        id, ok: false,
        message: "posture: unrestricted, once (trust-on-first-use) -- but TRUST-ANCHOR-MISSING: project/critical-human-proof.json declares no trustAnchor and no trustAnchors, and this machine has no registered operator key (readMachinePlane()'s poKeyDirectory names none, or its trust-policy.json does not resolve), so the open-verification route is unavailable until one is registered.",
        remedy: "register this machine's operator key, e.g. node plugins/pipeline-core/scripts/po-human-approval.mjs setup --repo-root <repo> --directory <external-dir> --human-name <name>, then record that directory as poKeyDirectory in ~/.agent-pipeline/machine.json",
      };
    }
    // The resolver above proves the key through the machine plane's poKeyDirectory ->
    // trust-policy.json chain. Carry that SAME directory forward -- the one the shared resolver
    // proved (source "machine-plane" here; every other tier was refused above) -- so the complete
    // push-prepare flow signs with the key whose provenance made this TOFU check green. Do not
    // fall through to parseHumanArgs() here: its higher-precedence tiers may legitimately name a
    // different directory, which would discard the provenance binding.
    const directory = resolution.status === "resolved" ? resolution.directory : null;
    if (typeof directory !== "string" || directory.length === 0) {
      return {
        id, ok: false,
        message: "posture: unrestricted, once (trust-on-first-use) -- but TRUST-ANCHOR-MISSING: this machine's registered operator key directory could not be resolved consistently.",
        remedy: "fix this machine's poKeyDirectory registration in ~/.agent-pipeline/machine.json",
      };
    }
    return {
      id, ok: true,
      message: "posture: unrestricted, once (trust-on-first-use); project/critical-human-proof.json declares no trustAnchor and no trustAnchors, and this machine's own registered operator key resolves, so the next successful signature push authorizes with it and pins it as this project's trust anchor for every later push.",
      directory,
    };
  }
  const anchors = policy.trustAnchors !== null ? policy.trustAnchors : [policy.trustAnchor];
  const posture = anchors.length === 0 ? "unrestricted (any well-formed key may sign)" : `pinned (${anchors.length} trust anchor(s))`;

  const parseArgsForDirectory = deps.parseHumanArgs ?? parseHumanArgs;
  const resolved = parseArgsForDirectory(["verify", "--repo-root", dir], deps.humanArgsDeps ?? {});
  if (resolved.error) {
    // R7-6-F6: an explicit empty set accepts any well-formed key, so an ABSENT key directory stays
    // ok:true ("no key yet"). A consulted-but-INVALID store is different -- the shared resolver
    // (the same call, same dependencies, parseHumanArgs() just made) refuses to treat it as absent,
    // and so does this check: it fails closed rather than reporting green with no key proved.
    const storeInvalid = anchors.length === 0
      && resolvePoKeyDirectory({ repoRoot: dir, dependencies: deps.humanArgsDeps ?? {} }).status === "invalid";
    if (storeInvalid) {
      return {
        id, ok: false,
        message: `posture: ${posture}; the store that names the approval key directory is invalid, so no key can be proved and the empty set cannot be read as "no key yet" (${resolved.error}).`,
        remedy: "fix or remove the invalid key-directory store (machine-wide: ~/.agent-pipeline/machine.json; legacy per-repository: this repository's remembered PO key-directory store), then retry",
      };
    }
    return {
      id, ok: anchors.length === 0,
      message: `posture: ${posture}; the local approval directory could not be resolved (${resolved.error}).`,
      remedy: anchors.length === 0 ? undefined : "node plugins/pipeline-core/scripts/po-human-approval.mjs setup --repo-root <repo> --directory <external-dir> --human-name <name>",
    };
  }
  const authorityPath = join(resolved.directory, "trust-policy.json");
  if (!(deps.exists ?? existsSync)(authorityPath)) {
    return {
      id, ok: anchors.length === 0,
      message: `posture: ${posture}; no local authority record exists yet in the resolved approval directory.`,
      remedy: anchors.length === 0
        ? undefined
        : `node plugins/pipeline-core/scripts/po-human-approval.mjs setup --repo-root <repo> --directory ${resolved.directory} --human-name <name>`,
      directory: resolved.directory,
    };
  }
  if (anchors.length === 0) {
    return { id, ok: true, message: `posture: ${posture}.`, directory: resolved.directory };
  }
  const local = readJson(authorityPath, deps);
  const member = local && anchors.some((anchor) => anchor.keyReference === local.keyReference && anchor.publicKeySha256 === local.publicKeySha256);
  if (!member) {
    return {
      id, ok: false,
      message: `posture: ${posture}; the key in the resolved approval directory is NOT a member of the pinned set.`,
      remedy: "sign with a directory holding one of the pinned trustAnchors, or add this key to project/critical-human-proof.json's trustAnchors",
      directory: resolved.directory,
    };
  }
  return { id, ok: true, message: `posture: ${posture}; the key in the resolved approval directory IS a member.`, directory: resolved.directory };
}

export function checkCriticalProofModeConflict(dir, deps = {}) {
  const waiverFor = deps.criticalProofWaiverFor ?? criticalProofWaiverFor;
  const result = waiverFor(dir, "push");
  if (result?.code !== "CRITICAL-PROOF-MODE-CONFLICT") return null;
  const readApproval = deps.readHumanApprovalMode ?? readHumanApprovalMode;
  const approval = readApproval(dir, { legacyKind: "push" });
  const source = approval?.source ?? "unknown source";
  const key = approval?.key ?? "gates.push_approval";
  return {
    id: "critical-proof-mode-conflict",
    ok: false,
    code: result.code,
    message: `CRITICAL-PROOF-MODE-CONFLICT: committed ${key}: chat (${source}) conflicts with the committed push proof policy in project/critical-human-proof.json; choose one authority or retain signature mode.`,
    remedy: "commit a consistent push approval mode and critical-human-proof policy (do not delete the anchor or create a waiver automatically)",
  };
}

/**
 * READ-ONLY reuse of `pipeline-state.mjs`'s own `prepare-push-subject`
 * subcommand (its own header comment: "the SAME inputs approve-push itself
 * verifies against"). Calls the exported `run()` in-process and captures its
 * `console.log` output rather than reimplementing `criticalActionSubjectSha256`.
 */
export function preparePushSubject({ dir, by, remote, destination, prMergeFlags = [] }, deps = {}) {
  const runFn = deps.pipelineStateRun ?? pipelineStateRun;
  let captured = "";
  let capturedErr = "";
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (message) => { captured += `${message}\n`; };
  console.error = (message) => { capturedErr += `${message}\n`; };
  let exitCode;
  try {
    exitCode = runFn(["prepare-push-subject", "--by", by, "--remote", remote, "--destination", destination, ...prMergeFlags], { dir });
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
  if (exitCode !== 0) return { ok: false, raw: captured, stderr: capturedErr };
  try {
    return { ok: true, value: JSON.parse(captured) };
  } catch {
    return { ok: false, raw: captured };
  }
}

export function resolveFeatureContext(dir, deps = {}) {
  const result = (deps.readState ?? readState)(dir);
  const active = result?.status === "ok" ? result.state.activeFeature : null;
  if (!active || typeof active.id !== "string" || active.id === "" || typeof active.planPath !== "string" || active.planPath === "") {
    // Candidate 16d: after the feature close there is no active feature. A push is then bound to the most recently closed feature
    // when its close commit is an ancestor of HEAD and its PRD and spec are in HEAD's tree (the shared authority reader decides).
    if (result?.status === "ok" && !result.state.activeFeature) {
      const commit = gitOutput(dir, ["rev-parse", "--verify", "HEAD^{commit}"], deps);
      const tree = gitOutput(dir, ["rev-parse", "--verify", "HEAD^{tree}"], deps);
      const closed = commit && tree ? criticalActionAuthority({ state: result.state, kind: "push", candidate: { commit: commit.trim(), tree: tree.trim() }, projectDir: dir }) : null;
      if (closed?.source === "closed") return { ok: true, featureId: closed.featureId, planPath: closed.planPath, specPath: closed.specPath, closedFeature: true };
    }
    return { ok: false, message: "no active feature with an id and planPath in pipeline state, and no closed feature whose close commit this push delivers (its close commit must be an ancestor of HEAD and its PRD and spec must be in HEAD's tree)." };
  }
  const specPath = `${dirname(active.planPath).split(sep).join("/")}/spec.md`;
  return { ok: true, featureId: active.id, planPath: active.planPath, specPath };
}

function resolveGitCommonDirPath(dir, deps = {}) {
  const raw = typeof deps.gitCommonDir === "function" ? deps.gitCommonDir(dir) : gitOutput(dir, ["rev-parse", "--git-common-dir"], deps);
  if (raw === null || raw === undefined) return dir;
  try {
    return realpathSync(resolve(dir, raw));
  } catch {
    return dir;
  }
}

/**
 * Verify deliberately publishes its volatile evidence in the primary worktree,
 * even when the candidate itself is checked
 * out in a clean linked worktree.  Read that same shared slot here; otherwise
 * a successful prescribed Verify can never satisfy this preparation check.
 */
export function resolveEvidenceProjectDir(dir, deps = {}) {
  const commonDir = resolveGitCommonDirPath(dir, deps);
  return commonDir === dir ? dir : dirname(commonDir);
}

/**
 * The agent-side push command consumes only the repo-local mirror written by
 * `authorize-critical`; it never names the external directory holding the PO
 * key material. Delegating to the producer's exported builder keeps the
 * hand-off paths one contract.
 */
export function criticalArtifactPaths(dir, deps = {}) {
  const gitCommonDir = resolveGitCommonDirPath(dir, deps);
  const build = deps.criticalPushScratchArtifactPaths ?? criticalPushScratchArtifactPaths;
  return build(dir, gitCommonDir);
}

export { remoteCommit };

/**
 * D206 NOTE -- LEGACY ONLY. `approve-push` no longer writes `pushApproval.lastApproved` into the
 * tracked state file: the approval and the proof consumption go to the private store under the Git
 * common directory (`lib/critical-action-authorization.mjs`), every gate reads that store, and the
 * tree stays clean. A new record therefore never reaches this fold and `pendingAuditWrite` is never
 * set for it. The fold is kept, unchanged, for a LEGACY tracked record a repository mid-flight
 * still carries (including the action-local `chat` ceremony, whose challenge step writes the tracked
 * file); the rest of this comment describes that legacy shape.
 *
 * NVA-PUSHFOLD-1: `approve-push` (`pipeline-state.mjs`) used to write `pushApproval.lastApproved`
 * to the project's state file strictly AFTER the signed subject was computed, so that write
 * structurally can never be part of the commit it records
 * (backlog/items/2026-08-26-push-approval-record-always-trails-the-signed-commit.md) --
 * every successful `approve-push` leaves exactly that one file dirty. This folds it in
 * automatically at the START of the next `push-prepare` run (PO decision, 2026-08-29), so a
 * human/session no longer has to notice and commit it by hand.
 *
 * Deliberately narrow, to keep this script's "never mutates" contract true for every OTHER
 * case. The resolved state file being the SOLE dirty path is NECESSARY but not sufficient --
 * three further gates all have to hold before this ever shells out to `git`:
 *
 * 1. (NVA-CF-PUSHFOLD) `pushApproval.lastApproved.pendingAuditWrite` must be exactly `true`.
 *    A state file that is dirty for some OTHER reason (an operator's own direct edit, a
 *    concurrent unrelated write) happens to satisfy "sole dirty path" too, but is not the
 *    shape this fold exists for -- it is left completely alone, never auto-committed.
 * 2. (NVA-CF-PUSHFOLD) `pushApproval.lastApproved.forCommit` must NOT equal the CURRENT HEAD
 *    commit. `forCommit` still equalling HEAD means the push this approval was signed for may
 *    not have happened yet -- we are still between `approve-push` and the actual `git push`.
 *    Folding (committing) in that window would move HEAD past `forCommit` and void the
 *    approval before it is ever used (docs/push-release-flow.md: "Commit nothing between
 *    approve-push and the push"). This becomes safe again once ordinary work moves HEAD on --
 *    the shape a LATER, later-cycle `push-prepare` run actually finds.
 * 3. HEAD itself must be resolvable at all -- if it cannot be determined, this refuses to
 *    fold rather than guess whether gate 2 is satisfied.
 *
 * Any other dirty file alongside the state file (or a dirty tree that is NOT this exact file)
 * is not the shape this fold exists for either -- it is left completely alone, and the
 * pre-existing `checkWorkingTreeClean` check below reports it exactly as before (no behavior
 * change for that case).
 *
 * Also clears the `pendingAuditWrite` hint (see `pipeline-state.mjs`'s `approve-push` case)
 * from `true` to `false` before staging the commit: that flag is the upfront,
 * immediately-visible local marker that the record has not yet been committed, so committing
 * it here without clearing it would leave a permanently stale `true` in history the moment it
 * lands.
 */
export function foldPendingPushApprovalWrite(dir, deps = {}, options = {}) {
  // Deliberately NOT `gitOutput()` (used by `checkWorkingTreeClean` below): that helper
  // `.trim()`s the whole string, which silently eats porcelain's leading status-code column
  // (" M path" -> "M path") and shifts every fixed-offset slice below by one. Harmless for
  // `checkWorkingTreeClean`'s own dirty/clean check, but this function parses per-line column
  // positions, so it needs the raw, untrimmed output.
  const status = typeof deps.gitStatus === "function" ? deps.gitStatus(dir) : rawGitStatus(dir, deps);
  if (status === null) return { folded: false, reason: "status-unavailable" };
  const lines = status.split("\n").filter((line) => line !== "");
  if (lines.length === 0) return { folded: false, reason: "clean" };
  if (lines.length !== 1) return { folded: false, reason: "other-dirty-paths" };
  const relPath = lines[0].slice(3);
  const resolveStatePath = deps.statePath ?? statePath;
  const stateRelPath = relative(dir, resolveStatePath(dir)).split(sep).join("/");
  if (relPath !== stateRelPath) return { folded: false, reason: "other-dirty-paths" };

  const readFile = deps.readFile ?? readFileSync;
  const writeFile = deps.writeFile ?? writeFileSync;
  const absPath = join(dir, relPath);
  let parsedState;
  try {
    parsedState = JSON.parse(readFile(absPath, "utf8"));
  } catch {
    return { folded: false, reason: "unreadable" };
  }

  // Gate 1 (NVA-CF-PUSHFOLD): only ever fold the exact shape approve-push's own trailing write
  // leaves behind -- never an operator's own unrelated direct edit to this same file.
  if (parsedState?.pushApproval?.lastApproved?.pendingAuditWrite !== true) {
    return { folded: false, reason: "not-pending" };
  }

  // Gate 2+3 (NVA-CF-PUSHFOLD): refuse to fold while the recorded approval is still outstanding
  // for the CURRENT HEAD -- see the function-level comment above for why.
  const headCommit = resolveHeadCommit(dir, deps);
  if (!headCommit) return { folded: false, reason: "head-unavailable" };
  if (parsedState.pushApproval.lastApproved.forCommit === headCommit) {
    if (options?.close !== true) return { folded: false, reason: "approval-outstanding" };
    // D161 close: HEAD may still equal forCommit only once the push provably landed -- the remote
    // itself must hold forCommit at the record's own remote and destination.
    const { remote, destination } = parsedState.pushApproval.lastApproved;
    if (!REMOTE_RE.test(remote ?? "") || String(remote).startsWith("-") || !DESTINATION_RE.test(destination ?? "")) {
      return { folded: false, reason: "landing-unverified" };
    }
    let landed = null;
    try { landed = (deps.remoteCommit ?? remoteCommit)(dir, remote, destination); } catch { landed = null; }
    if (typeof landed !== "string" || landed === "") return { folded: false, reason: "landing-unverified" };
    if (landed !== headCommit) return { folded: false, reason: "approval-outstanding" };
  }

  parsedState.pushApproval.lastApproved.pendingAuditWrite = false;
  try {
    writeFile(absPath, `${JSON.stringify(parsedState, null, 2)}\n`);
  } catch {
    return { folded: false, reason: "rewrite-failed" };
  }

  const spawn = deps.spawn ?? spawnSync;
  const add = spawn("git", ["-C", dir, "add", "--", relPath], { encoding: "utf8" });
  if (!isSuccessfulSpawn(add)) return { folded: false, reason: "add-failed" };
  const message = "chore(pipeline-state): fold pending push-approval record\n\n"
    + "Auto-folded by push-prepare.mjs at the start of its own run (NVA-PUSHFOLD-1): a prior\n"
    + "approve-push run's trailing state-file write was still uncommitted when this run\n"
    + "started. See backlog/items/2026-08-26-push-approval-record-always-trails-the-signed-\n"
    + "commit.md.\n\n"
    + "AI-Assisted: true\n"
    + "Dispatch: stage-0 (elephant)\n";
  const commit = spawn("git", ["-C", dir, "commit", "-m", message, "--", relPath], { encoding: "utf8" });
  if (!isSuccessfulSpawn(commit)) return { folded: false, reason: "commit-failed" };
  return { folded: true };
}

/**
 * AC-108: the governed slice queue keeps its working copy under the Git common directory; the tracked
 * `specs/<feature>/slice-queue.json` is only the handover copy. At the start of the report (next to the fold) the working copy is
 * written to its handover path and exactly that path is committed, with the same trailer pair as the fold, so the next machine reads
 * it. Only when the tree is otherwise clean (otherwise everything is left alone and the clean-tree check reports it), only when no
 * recorded approval is outstanding for the current HEAD (the fold's gate: a commit would void it), and never when the handover copy
 * moved on another machine (a conflict is left to `slice-queue.mjs import --take-handover`). A path the repository ignores is not
 * written at all. Never throws; the git hooks and guard-push gain no refusal.
 */
export function exportGovernedQueueHandover(dir, deps = {}) {
  try {
    const context = resolveFeatureContext(dir, deps);
    if (!context.ok || context.closedFeature === true) return { exported: false, reason: "no-active-feature" };
    const location = sliceQueueLocation({ root: dir, planDir: dirname(context.planPath).split(sep).join("/") });
    if (!location.shared) return { exported: false, reason: "no-git-common-dir" };
    const status = typeof deps.gitStatus === "function" ? deps.gitStatus(dir) : rawGitStatus(dir, deps);
    if (status === null) return { exported: false, reason: "status-unavailable" };
    if (status.split("\n").some((line) => line !== "")) return { exported: false, reason: "other-dirty-paths" };
    const head = resolveHeadCommit(dir, deps);
    if (!head) return { exported: false, reason: "head-unavailable" };
    const stateRead = (deps.readState ?? readState)(dir);
    if (stateRead?.state?.pushApproval?.lastApproved?.forCommit === head) return { exported: false, reason: "approval-outstanding" };
    const spawn = deps.spawn ?? spawnSync;
    if (spawn("git", ["-C", dir, "check-ignore", "-q", "--", location.handoverPath], { encoding: "utf8" }).status === 0) return { exported: false, reason: "handover-path-ignored" };
    const written = exportHandoverQueue(location);
    if (written.status !== "exported") return { exported: false, reason: written.code };
    if (!isSuccessfulSpawn(spawn("git", ["-C", dir, "add", "--", location.handoverPath], { encoding: "utf8" }))) return { exported: false, reason: "add-failed" };
    const message = "chore(slice-queue): export the governed queue to its handover copy\n\n"
      + "Auto-exported by push-prepare.mjs at the start of its own run (AC-108): the working copy of the\n"
      + "approved feature's queue lives under the Git common directory, and this tracked file is the\n"
      + "handover copy another machine reads.\n\n"
      + "AI-Assisted: true\n"
      + "Dispatch: stage-0 (elephant)\n";
    if (!isSuccessfulSpawn(spawn("git", ["-C", dir, "commit", "-m", message, "--", location.handoverPath], { encoding: "utf8" }))) return { exported: false, reason: "commit-failed" };
    return { exported: true, path: location.handoverPath };
  } catch {
    return { exported: false, reason: "export-unavailable" };
  }
}

/**
 * The remedy for a missing Critic/Verify binding. A feature with registered course history is refused CCA-PARENT for the merge base:
 * the base the preflight accepts there is the last registered round's candidate (the same derivation the preflight uses).
 */
export function criticBoundVerifyRemedy(dir, headCommit) {
  let bases = [];
  try { bases = deriveRegisteredCourseBases({ repoRoot: dir, candidateCommit: headCommit }); } catch { bases = []; }
  const publicationBase = "<merge base of HEAD with the publication target>";
  const first = bases.length > 0 ? bases[0].lastRegisteredCandidate : publicationBase;
  const registered = bases.map((row) => ` Feature ${row.featureId} has a registered Critic course through round ${row.lastRegisteredRound}: its preflight base is ${row.lastRegisteredCandidate} (the last registered round's candidate), not the merge base (CCA-PARENT); add --spec specs/${row.featureId}/spec.md and the course selectors of the CCA-PARENT repair.`).join("");
  return `run node \${PIPELINE_PLUGIN_ROOT}/scripts/critic-dispatch-preflight.mjs --base ${first} --candidate HEAD (a late-added review unit may use that merge base as its first base), then Verify that exact candidate.${registered} The --evidence file must be a Verify evidence of mode critic: the Verify evidence must be of mode critic (node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode critic --out <file>); push-mode or security evidence is refused (CDP-EVIDENCE-SCHEMA, CDP-EVIDENCE-MODE). If the range contains the handover file or a retained Critic result, first run critic-correction-input-bindings.mjs derive --root <root> --base <base> --head <candidate> --out <file under scratch/> and pass that file as --correction-input-bindings <file> (admit and finalize: review.correctionInputBindings, same value). Optional: the preflight derives the same bindings itself when the flag is omitted (echoed with derived: true); a history-named file in the range is refused early with CDP-HISTORY-IN-RANGE. If the bound Critic verdict is FAIL with only minor findings, the route that lets Verify bind it is the PO's signed residual acceptance, not another Critic round: node \${PIPELINE_PLUGIN_ROOT}/scripts/pipeline-state.mjs approve-residual-acceptance --by <name> --critic-packet <packet-id> (a major finding of past authorship that no commit can correct needs --reason-class uncorrectable-past-authorship, a blocker is never accepted; see the close-feature skill).`;
}

/**
 * C70 X (T1 S2; ADR-0056 addendum 2026-11-28, AC-264): the recorded merged approval -- ONE signature taken at the acceptance stop over the accepted candidate -- already authorizes the
 * push of the close's own delivery commit, so a HEAD it admits needs no second signature. The decision is the shared `authorizeRecordedPush` (signature over A, then the closed follow-up
 * predicate for HEAD); this reader adds nothing of its own and answers `{ acceptedCommit, deliveryTip, featureId }` or null. Any other record, a refusal, a fault: null (the signing steps stay).
 */
export function mergedFollowUpAdmission(dir, { headCommit, remote, destination } = {}, deps = {}) {
  try {
    if (typeof headCommit !== "string" || headCommit === "") return null;
    const state = withPushApprovalForDestination((deps.readState ?? readState)(dir)?.state ?? {}, dir, remote, destination);
    const approval = state?.pushApproval?.lastApproved;
    if (!isMergedFollowUpRecord(approval) || approval.forCommit === headCommit) return null;
    const tree = gitOutput(dir, ["rev-parse", `${headCommit}^{tree}`], deps);
    if (tree === null || tree === "") return null;
    const decision = (deps.authorizeRecordedPush ?? authorizeRecordedPush)({ projectDir: dir, anchorDir: dir, state, candidate: { commit: headCommit, tree }, remote, destination, now: new Date().toISOString() });
    return decision?.authorized === true && decision.merged !== undefined ? decision.merged : null;
  } catch { return null; }
}

/**
 * C72b C1 (C28): the ordered chain for a missing repository-mode promotion and/or push threat model (lib/push-prepare-core.mjs `buildPushChain`); null when neither is pending, or when anything
 * here cannot be resolved (the chain is advice and never breaks the report). The Verify step appears while the promotion is pending (a calibration commit is not evidence-only) or the Verify check fails.
 */
function pushPreparationChain(dir, { by, remote, destination, modeNotice, modelCheck, checks, chatMode }, deps) {
  try {
    const promotion = modeNotice?.code === "PUSH-REPOSITORY-MODE-MISMATCH" ? modeNotice : null;
    // The writer completes an absent file and only the generated, still unanswered block of an existing one; any other existing file keeps the check's own remedy (the writer would refuse it).
    const modelPath = join(dir, PUSH_THREAT_MODEL_PATH);
    let completable = !existsSync(modelPath);
    if (!completable) { try { completable = readFileSync(modelPath, "utf8").includes(PUSH_THREAT_MODEL_UNCHANGED_MARKER); } catch { completable = false; } }
    const threatModel = completable && (modelCheck?.ok === false || (modelCheck?.ok === true && modelCheck.code === PUSH_THREAT_MODEL_TEMPLATE_STATE));
    const verifyFailed = checks.find((check) => check.id === "verify-evidence")?.ok === false;
    const produce = resolveVerifyRemedyPlan(dir, VERIFY_EVIDENCE_DEFAULT_PATH, deps).produce;
    const approveArgv = [PIPELINE_STATE_SCRIPT_PATH, "approve-push", "--by", by, "--remote", remote, "--destination", destination];
    if (!chatMode) { const artifacts = criticalArtifactPaths(dir, deps); approveArgv.push("--proof-request", artifacts.request, "--proof-authority", artifacts.authority, "--proof", artifacts.proof); }
    return buildPushChain({
      promotion, threatModel, threatModelPath: PUSH_THREAT_MODEL_PATH, pipelineState: PIPELINE_STATE_SCRIPT_PATH,
      verifyAgain: promotion !== null || verifyFailed, verifyProduce: produce?.executableNow === true ? { executable: produce.executable, argv: produce.argv } : null,
      pushInit: { argv: [fileURLToPath(new URL("./push-init.mjs", import.meta.url)), "--root", dir, "--by", by, "--remote", remote, "--destination", destination] },
      pushInitRange: existsSync(join(dir, "harness/scripts/check-doc-reconciliation.mjs")),
      approvePush: { argv: approveArgv }, gitPush: { executable: "git", argv: ["push", remote, `HEAD:${destination}`] }, chat: chatMode,
    });
  } catch { return null; }
}

export function pushPrepareReport(argv, deps = {}, options = {}) {
  const dir = deps.dir ?? projectDir();
  const parsed = parseArgs(argv);
  if (parsed.error) return { ok: false, error: parsed.error };
  const { by, remote, destination } = parsed; const prMergeFlags = buildPrMergePrepareFlags(parsed);
  const slim = (options.profile ?? (parsed.checkpoint ? "feature-checkpoint" : "default")) === "feature-checkpoint";
  const readHumanApproval = deps.readHumanApprovalMode ?? readHumanApprovalMode;
  const humanApproval = readHumanApproval(dir, { legacyKind: "push" });
  const chatMode = humanApproval.mode === "chat";

  const conflict = checkCriticalProofModeConflict(dir, deps);
  if (conflict) {
    return {
      ok: true,
      report: {
        schema: "pipeline.push-prepare-report.v1",
        by, remote, destination, headCommit: null,
        humanApproval: humanApproval.mode,
        checks: [conflict],
        ready: false,
      },
      lines: null,
    };
  }

  (deps.discardConsumedUntrackedResumeHint ?? discardConsumedUntrackedResumeHint)(dir, deps);
  // Runs BEFORE anything below that assumes a clean tree (NVA-PUSHFOLD-1): a pending trailing
  // write from a prior `approve-push` is folded in here first, so `checkWorkingTreeClean`
  // never has to be manually chased by a human/session noticing the dirty state file.
  const foldPending = deps.foldPendingApprovalWrite ?? foldPendingPushApprovalWrite;
  if (options.foldPendingApprovalWrite !== false) {
    foldPending(dir, deps);
    // AC-108: the governed queue's handover copy is exported and committed the same way, when the tree is otherwise clean.
    (deps.exportGovernedQueueHandover ?? exportGovernedQueueHandover)(dir, deps);
  }

  const headCommit = resolveHeadCommit(dir, deps);
  // The slim profile pushes the exact checked-out branch; resolved once, for the PF-32 check and the push line.
  let slimSourceRef;
  const checkpointSourceRef = () => slimSourceRef ??= options.sourceRef ?? gitOutput(dir, ["symbolic-ref", "-q", "HEAD"], deps) ?? "HEAD";
  const checks = [checkWorkingTreeClean(dir, deps)];
  const securityGateActive = isSecurityGateActive(dir, deps);
  const evidenceDir = resolveEvidenceProjectDir(dir, deps);
  if (slim) {
    // feature-checkpoint profile: no Verify/security evidence is demanded, but only if guard-push agrees it is one.
    checks.push(checkCheckpointDestination(dir, { remote, destination, sourceRef: checkpointSourceRef() }, deps));
    if (!headCommit) {
      checks.push({ id: "head-commit", ok: false, message: "HEAD commit could not be determined (git rev-parse HEAD failed).", remedy: "git rev-parse HEAD" });
    }
  } else if (headCommit) {
    checks.push(checkEvidenceFreshness("verify-evidence", VERIFY_EVIDENCE_DEFAULT_PATH, evidenceDir, headCommit, withVerifyTreeReuse(dir, deps)));
    const readSource = deps.readCandidateSource ?? (path => readCandidateSource(dir, headCommit, path));
    const stateRead = deps.readState ? deps.readState(dir) : readCandidateState(dir, headCommit, readSource);
    const incompleteClose = checkIncompleteFeatureClose(dir, { commonDir: resolveGitCommonDirPath(dir, deps), by, stateRead }); if (incompleteClose !== null) checks.push(incompleteClose);
    if ((deps.requiresPublicationReview ?? requiresPublicationReview)(stateRead?.status === "ok" ? stateRead.state : null,
      { readSource })) {
      const review = (deps.checkCriticBoundVerify ?? checkCurrentCriticBoundVerify)(dir);
      const miniCloseStatus = review.ok !== true ? sealedMiniCloseStatus({ commonDir: resolveGitCommonDirPath(dir, deps), headCommit, headTree: gitOutput(dir, ["rev-parse", "HEAD^{tree}"], deps), repoDir: dir }) : null;
      if (miniCloseStatus !== null) {
        checks.push({ id: "critic-bound-verify", ok: true, message: miniCloseStatus === "waived-by-po-mini" ? "mini feature closed locally with PO-waived Critic and verified Verify/Security (waived-by-po-mini)" : "low-risk mini feature closed locally with verified Verify/Security (skipped-mini-low-risk)" });
      } else {
        // AC-108: a review carried across later commits is named in the readback (original reviewed commit, passed-over commits).
        const carriedReview = review.ok === true ? (review.carriedForward ?? readCarriedForwardReadback(resolveGitCommonDirPath(dir, deps), review.receiptId)) : null;
        checks.push({ id: "critic-bound-verify", ok: review.ok === true,
          message: review.ok ? (carriedReview ? `independent Critic and Verify bind this candidate: ${describeCriticCarry(carriedReview)}`
            : "independent Critic and Verify bind this exact candidate")
            : `candidate qualification unavailable (${review.code ?? "unavailable"})`,
          ...(!review.ok ? { remedy: review.code === "private-critic-binding-unavailable"
            ? criticBoundVerifyRemedy(dir, headCommit)
            :"complete the independent Critic review and exact-candidate Verify lifecycle before publication" } : {}),
        });
      }
    }
    if (securityGateActive) {
      checks.push(checkEvidenceFreshness("security-evidence", "evidence/security-latest.json", evidenceDir, headCommit, deps));
    }
  } else {
    const message = "HEAD commit could not be determined (git rev-parse HEAD failed).";
    checks.push({ id: "verify-evidence", ok: false, message, remedy: "git rev-parse HEAD" });
    if (securityGateActive) {
      checks.push({ id: "security-evidence", ok: false, message, remedy: "git rev-parse HEAD" });
    }
  }
  checks.push(checkPushThreatModel(dir, deps));
  // A chat-selected push has no key, approval-directory, or proof ceremony.
  // The global mode is deliberately weaker; the legacy push-local chat route
  // shares the proof-free preparation shape but pipeline-state preserves its
  // historical attended-terminal confirmation.
  if (!chatMode) checks.push(checkCriticalHumanProofPolicy(dir, deps));

  const report = {
    schema: "pipeline.push-prepare-report.v1",
    by, remote, destination, headCommit,
    humanApproval: chatMode && humanApproval.scope === "global"
      ? "chat-attributed-unattested"
      : humanApproval.mode,
    checks: checks.map(({ directory, ...rest }) => rest),
    ready: checks.every((check) => check.ok),
  };
  if (slim) report.profile = "feature-checkpoint";
  // Candidate 22: named notices (advice, never a check): an unchanged threat-model template, a repository mode that does not match the push target.
  const notices = [];
  const modelCheck = checks.find((check) => check.id === "push-threat-model");
  if (modelCheck?.ok === true && modelCheck.code === PUSH_THREAT_MODEL_TEMPLATE_STATE) notices.push({ id: modelCheck.id, code: modelCheck.code, message: modelCheck.message });
  const riskAcceptanceNotice = threatModelRiskAcceptanceNotice(dir);
  if (riskAcceptanceNotice !== null) notices.push(riskAcceptanceNotice);
  const modeNotice = repositoryModeNotice(dir, { remote, destination }, deps);
  if (modeNotice !== null) notices.push(modeNotice);
  // C75 AB (V2): a dismissal receipt no recorded acceptance of the project decided is an open item, never accepted (advice, like the notices above; the push gate is untouched).
  try { const undecided = undecidedDismissalSentence(proposedDismissalRows(dir, { acceptedDigests: acceptedDecisionDigests(dir) })); if (undecided !== null) notices.push({ id: "security-triage", code: "SECURITY-TRIAGE-NOT-DECIDED", message: undecided }); } catch { /* advice only */ }
  const ghNotice = (() => {
    try {
      const url = gitOutput(dir, ["remote", "get-url", "--push", remote], deps) ?? gitOutput(dir, ["remote", "get-url", remote], deps);
      const owner = parseGitHubRemoteOwner(url);
      if (owner === null) return null;
      const ghAccount = typeof deps.ghAccount === "string" ? deps.ghAccount : readActiveGhAccount(deps);
      const accountText = ghAccount ? `active gh account "${ghAccount}"` : "active gh account unavailable";
      const mismatchAccounts = Boolean(ghAccount && ghAccount !== owner);
      const mismatch = mismatchAccounts ? ` (differs from remote owner; switch in your terminal before pushing: gh auth switch --user ${owner})` : "";
      const poCommand = mismatchAccounts ? `gh auth switch --user ${owner}` : undefined;
      return { id: "gh-account", code: "PUSH-GH-ACCOUNT-NOTICE", ghAccount, remoteOwner: owner, ...(poCommand === undefined ? {} : { poCommand }), message: `Notice: ${accountText}; GitHub remote "${remote}" owner "${owner}"${mismatch}.` };
    } catch { return null; }
  })();
  if (ghNotice !== null) notices.push(ghNotice);
  if (notices.length > 0) report.notices = notices;
  // C72b C1 (C28): what is missing before the signature, as one ordered chain (additive; printed by printReport, also when the report is not ready).
  const chain = slim ? null : pushPreparationChain(dir, { by, remote, destination, modeNotice, modelCheck, checks, chatMode }, deps);
  if (chain !== null) report.chain = chain;
  // The step after the push: it asks the remote what it holds and records that privately, so the tracked handover's "not done by the close" is no longer the last word. No commit.
  report.afterPush = { command: [process.execPath, fileURLToPath(new URL("./publication-readback.mjs", import.meta.url)), "record", "--root", dir, "--remote", remote, "--destination", destination], why: "right after the push: records what the remote really holds, needs no commit. A Stop hook tries the same at the end of the turn; running both adds no second line",
    // PO tile 2026-11-10 (widened by PO 2A): the proof of this push and the final Verify and Security records reach the repository in one follow-up commit, with no further signature.
    ...(!slim ? { followUp: { command: [process.execPath, fileURLToPath(new URL("./audit-proof-followup.mjs", import.meta.url)), "--root", dir, "--remote", remote, "--destination", destination], why: "after the readback: prepares the one evidence commit of this push and prints its commit steps and push; a release prints its own follow-up instead" } } : {}) };
  // Slim profile pushes the exact checked-out branch; the default profile keeps HEAD.
  const sourceRef = slim ? checkpointSourceRef() : "HEAD";
  const profileNote = slim
    ? "feature checkpoint: no Verify/security/Critic evidence is demanded or implied by this approval"
    : null;
  const withProfileNote = (lines) => (slim ? { ...lines, profileNote } : lines);

  if (!report.ready) return { ok: true, report, lines: null };

  const afterPushFollowUpCommand = report.afterPush?.followUp
    ? renderHumanCopySafeCommand({ label: "agent after-push follow-up", executable: report.afterPush.followUp.command[0], argv: report.afterPush.followUp.command.slice(1) })
    : null;

  if (chatMode) {
    if (prMergeFlags.length > 0 && !applyChatPrMerge(dir, parsed, report, deps)) return { ok: true, report, lines: null };
    const approveCommand = renderHumanCopySafeCommand({
      label: "agent approve-push",
      executable: process.execPath,
      argv: [
        PIPELINE_STATE_SCRIPT_PATH, "approve-push",
        "--by", by, "--remote", remote, "--destination", destination, ...prMergeFlags,
      ],
    });
    const gitPushCommand = renderHumanCopySafeCommand({
      label: "agent push",
      executable: "git",
      argv: slim ? ["-C", dir, "push", remote, `${sourceRef}:${destination}`] : ["push", remote, `HEAD:${destination}`],
    });
    return {
      ok: true,
      report,
      lines: withProfileNote({
        authorize: [],
        approvePush: approveCommand.text.split("\n"),
        gitPush: gitPushCommand.text,
        ...(afterPushFollowUpCommand ? { afterPushFollowUp: afterPushFollowUpCommand.text } : {}),
        ...(prMergeFlags.length > 0 ? { prMergeFollowOn: buildPrMergeFollowOn({ dir, remote, destination, ...parsed, renderCommand: renderHumanCopySafeCommand }) } : {}),
      }),
    };
  }

  // C70 X: a HEAD that the recorded merged approval admits has its signature already; no subject is prepared and no second ceremony is shown (never for the checkpoint profile).
  const mergedAdmitted = slim || prMergeFlags.length > 0 ? null : (deps.mergedFollowUpAdmission ?? mergedFollowUpAdmission)(dir, { headCommit, remote, destination }, deps);
  if (mergedAdmitted !== null) {
    report.mergedFollowUp = mergedAdmitted;
    const mergedPush = renderHumanCopySafeCommand({ label: "agent push", executable: "git", argv: ["push", remote, `HEAD:${destination}`] });
    return { ok: true, report, lines: { authorize: [], approvePush: [], gitPush: mergedPush.text } };
  }

  const subject = preparePushSubject({ dir, by, remote, destination, prMergeFlags }, deps);
  if (!subject.ok) {
    report.ready = false;
    // A18-M2: the refusal for a missing push threat model carries a typed code; name the same remedy checkPushThreatModel names.
    const missingThreatModel = typeof subject.stderr === "string" && subject.stderr.includes("CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE");
    report.checks.push({
      id: "subject-hash", ok: false,
      message: missingThreatModel
        ? `prepare-push-subject refused (CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE): ${PUSH_THREAT_MODEL_PATH} does not exist yet.`
        : "prepare-push-subject did not produce a usable subject hash.",
      remedy: missingThreatModel
        ? PUSH_THREAT_MODEL_REMEDY
        : `node ${JSON.stringify(PIPELINE_STATE_SCRIPT_PATH)} prepare-push-subject --by ${by} --remote ${remote} --destination ${destination}`,
    });
    return { ok: true, report, lines: null };
  }
  const subjectSha256 = subject.value.subjectSha256;
  const subjectFile = prMergeFlags.length > 0 ? writePrMergeSubjectFile(dir, subject.value.subject, subjectSha256) : null;

  const feature = resolveFeatureContext(dir, deps);
  if (!feature.ok) {
    report.ready = false;
    report.checks.push({ id: "active-feature", ok: false, message: feature.message, remedy: `node ${JSON.stringify(PIPELINE_STATE_SCRIPT_PATH)} set-feature --id <id> --plan-path <planPath>` });
    return { ok: true, report, lines: null };
  }

  const humanProofCheck = checks.find((check) => check.id === "critical-human-proof-policy");
  const directory = humanProofCheck.directory;
  if (!directory) {
    report.ready = false;
    report.checks.push({ id: "approval-directory", ok: false, message: "the local approval directory could not be resolved.", remedy: "export PIPELINE_PO_APPROVAL_DIRECTORY=<external-dir>  # or pass --directory to po-human-approval.mjs setup" });
    return { ok: true, report, lines: null };
  }

  const nowFn = deps.now ?? (() => new Date(Date.now() + DEFAULT_SIGNATURE_WINDOW_MS));
  const expiresAt = nowFn().toISOString();

  const authorizeBuilder = deps.authorizeCriticalPushCommand ?? authorizeCriticalPushCommand;
  const authorize = authorizeBuilder({
    repoRoot: dir, directory: null, featureId: feature.featureId, plan: feature.planPath, spec: feature.specPath,
    subjectSha256, expiresAt, ...(subjectFile === null ? {} : { subjectFile }),
  });
  const authorizeCommand = renderHumanStep({
    label: "human authorize-critical",
    executable: authorize.executable === "node" ? process.execPath : authorize.executable,
    argv: authorize.argv,
  });

  const artifacts = criticalArtifactPaths(dir, deps);
  const approveArgv = [
    PIPELINE_STATE_SCRIPT_PATH, "approve-push",
    "--by", by, "--remote", remote, "--destination", destination,
    "--proof-request", artifacts.request, "--proof-authority", artifacts.authority, "--proof", artifacts.proof, ...prMergeFlags,
  ];
  // approve-push compares the three proof paths byte-for-byte with the mirror paths (pipeline-state.mjs localMirrorScratchArtifacts): printed exactly as built, never reshaped.
  const approveCommand = renderHumanCopySafeCommand({
    label: "agent approve-push",
    executable: process.execPath,
    argv: approveArgv,
  });
  const gitPushCommand = renderHumanCopySafeCommand({
    label: "agent push",
    executable: "git",
    argv: slim ? ["-C", dir, "push", remote, `${sourceRef}:${destination}`] : ["push", remote, `HEAD:${destination}`],
  });

  const signaturePurpose = prMergeFlags.length > 0 ? signaturePurposeForRepo(dir, PUSH_PR_MERGE_PURPOSE_KIND) : signaturePurposeForRepo(dir, "push");
  report.subjectSha256 = subjectSha256; report.signaturePurpose = signaturePurpose;
  if (prMergeFlags.length > 0 && subject.value.subject?.prMerge) report.prMerge = subject.value.subject.prMerge;
  // G20-30 / G20-76: bind awaitSignature to the prepared scratch proof and subject.
  const proofRelative = relative(dir, artifacts.proof).split(sep).join("/");
  const awaitFields = /^scratch\//u.test(proofRelative) ? awaitSignatureFields({ root: resolve(dir), proofPath: proofRelative, subjectSha256: isProofSubjectSha256(subjectSha256) ? subjectSha256 : null, signCommand: authorizeCommand, expiresAt }) : null;
  if (awaitFields !== null) report.awaitSignature = awaitFields;
  const waitGuide = awaitFields === null ? null : pushPrepareWaitGuidance({ mode: awaitFields.signatureWaitMode, proofPath: awaitFields.proofPath });
  const formatGhNoticeLines = (n) => (n === null ? [] : (n.poCommand && n.message.indexOf(n.poCommand) >= 0 ? [...wrapSignaturePurposeLines(n.message.slice(0, n.message.indexOf(n.poCommand)), 72), n.message.slice(n.message.indexOf(n.poCommand))] : wrapSignaturePurposeLines(n.message, 72)));
  return {
    ok: true,
    report,
    lines: withProfileNote({
      awaitProof: waitGuide === null ? null : waitGuide.stderrLines.join("\n"),
      authorize: [
        ...formatGhNoticeLines(ghNotice),
        "Human signature: authorizes only this prepared remote push.",
        "The configured approval directory is resolved automatically.",
        "It is not printed, and no second apply is needed.",
        ...signaturePurpose.lines,
        ...authorizeCommand.text.split("\n"),
      ],
      approvePush: approveCommand.text.split("\n"),
      gitPush: gitPushCommand.text,
      ...(afterPushFollowUpCommand ? { afterPushFollowUp: afterPushFollowUpCommand.text } : {}),
      ...(prMergeFlags.length > 0 ? { prMergeFollowOn: buildPrMergeFollowOn({ dir, remote, destination, ...parsed, renderCommand: renderHumanCopySafeCommand }) } : {}),
      signAndWait: awaitFields === null ? null : [
        awaitFields.signatureWaitMode === "off"
          ? "Signing command (hand verbatim to the PO, then stop your turn):"
          : "Signing command & Waiter v2 (hand poNow verbatim to the PO):",
        ...authorizeCommand.text.split("\n"),
        ...(awaitFields.signatureWaitMode === "off" ? [
          "After the PO replies in chat (nothing to paste back), verify",
          "the proof file named in report.awaitSignature.proofPath and",
          "run approve-push.",
        ] : waitGuide.stderrLines),
      ].join("\n"),
    }),
  };
}

export function printReport(result, io = {}) {
  const write = io.write ?? process.stdout.write.bind(process.stdout);
  const writeError = io.writeError ?? process.stderr.write.bind(process.stderr);
  write(`${JSON.stringify(result.report, null, 2)}\n`);
  if (result.report?.chain) writeError(`${renderPushChain(result.report.chain)}\n\n`);
  if (result.lines) {
    writeError(`${result.lines.authorize.join("\n")}\n\n`);
    if (result.lines.awaitProof) writeError(`${result.lines.awaitProof}\n\n`);
    writeError(`${result.lines.approvePush.join("\n")}\n\n`);
    writeError(`${result.lines.gitPush}\n`);
    if (result.lines.afterPushFollowUp) writeError(`\n${result.lines.afterPushFollowUp}\n`);
    if (result.lines.prMergeFollowOn) writeError(`\n${result.lines.prMergeFollowOn.prCreate}\n\n${result.lines.prMergeFollowOn.prMergeExecute}\n`);
    if (result.lines.signAndWait) writeError(`\n${result.lines.signAndWait}\n`);
    if (result.lines.profileNote) writeError(`${result.lines.profileNote}\n`);
  }
}

export const PUSH_CLOSE_SCHEMA = "pipeline.push-close-report.v1";

/** D161: `push-prepare.mjs --close` -- the last step after a signed push; runs ONLY the fold. */
export function pushCloseReport(deps = {}) {
  const dir = deps.dir ?? projectDir();
  const result = foldPendingPushApprovalWrite(dir, deps, { close: true });
  return { schema: PUSH_CLOSE_SCHEMA, folded: result.folded === true, reason: result.folded === true ? null : (result.reason ?? "unknown") };
}

/** C19-G5: the report plus the typed runbook link (push path; the driver step unless told otherwise), once per session, always when not ready. */
export function withPushRunbook(report, { rootDir, step = "driver", refused = report?.ready !== true, env = process.env } = {}) {
  return attachRunbookLink(report, { pathId: "push", step, refused, rootDir, env });
}

if (isDirectInvocation(import.meta.url) && process.argv.length === 3 && process.argv[2] === "--close") {
  const report = pushCloseReport();
  const finished = report.folded || report.reason === "clean";
  process.stdout.write(`${JSON.stringify(withPushRunbook(report, { rootDir: projectDir(), step: "layer-5c", refused: !finished }))}\n`);
  // D206: a clean tree after `approve-push` is the normal case now (the approval is private, nothing is
  // left to fold), so "clean" is a finished close, not a failure; every other no-fold reason still exits 1.
  process.exit(finished ? 0 : 1);
} else if (isDirectInvocation(import.meta.url)) {
  const result = pushPrepareReport(process.argv.slice(2));
  if (!result.ok) {
    process.stderr.write(`${result.error}\n`);
    const line = runbookLine({ pathId: "push", step: "driver", refused: true });
    if (line !== null) process.stderr.write(`${line}\n`);
    process.exit(2);
  }
  printReport({ ...result, report: withPushRunbook(result.report, { rootDir: projectDir() }) });
  process.exit(result.report.ready ? 0 : 1);
}
