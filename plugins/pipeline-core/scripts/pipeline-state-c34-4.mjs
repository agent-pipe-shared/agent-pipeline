// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-4" (layer 3), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join, posix as posixPath, resolve, win32 as win32Path } from "node:path";
import { fileURLToPath } from "node:url";
import { criticalActionAuthority } from "../lib/critical-action-authorization-read.mjs";
import { CRITIC_ACKNOWLEDGEMENT_KIND } from "../lib/critic-acknowledgement.mjs";
import { SPEC_ADDENDUM_KIND } from "../lib/spec-addendum.mjs";
import { GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, VERIFY_REPLACEMENT_KIND, criticalActionSubjectSha256, verifyCriticalActionApprovalRequest } from "../lib/critical-action-approval-request.mjs";
import { boundedCopySafeCommand, placeholder } from "../lib/copy-safe-command.mjs";
import { derivePlanLifecycle, LEGACY_V2_REVOCATION_RECOVERY_CLASS } from "../lib/plan-spec-state-v2.mjs";
import { readGateEstimateEvidence } from "../lib/gate-estimate.mjs";
import { AUTHORITY_ARTIFACTS } from "../lib/project-authority.mjs";
import { observeGitSource } from "../lib/source-observation.mjs";
import { approvePublicationAuthority, authorizePublicationAuthority, blockPublicationAuthority, closePublicationAuthority, observePublicationAuthority, preparePublicationAuthority, readPublicationAuthority, rearmPublicationAuthority, startPublicationReadback } from "../lib/publication-authority.mjs";
import { publicationDigest } from "../lib/publication-bundle.mjs";
import { criticalProofWaiverFor } from "../lib/critical-human-proof-policy.mjs";
import { chatAttributionRecord } from "../lib/chat-gate-ceremony.mjs";
import { criticalScratchArtifactPaths, resolvePoKeyDirectory } from "./po-human-approval.mjs";
import { inspectCommittedCalibrationVerifyLayout } from "../lib/calibration-verify-commit-transition.mjs";
import { SCHEMA_ID, classifyVerifyCommand, isBlank, parseExactFlags, projectDir, readState } from "../lib/pipeline-state-core.mjs";
import { SHA256_RE, calibrationApprovalFile, isLateVerifyRecoveryLifecycle } from "../lib/pipeline-state-plan-approval-core.mjs";
import { LEGACY_WRITER_LOCK_TOKEN, LOCK_TOKEN_RE, acquireContinuityLock } from "../lib/pipeline-state-authority-lock-core.mjs";
import { EXTERNAL_PUBLIC_ARTIFACT_MAX_BYTES, INSPECT_SCHEMA, PUBLICATION_COMMAND_SCHEMA, defaultGitCommonDir, exactObjectKeys, psFacadeOps } from "./pipeline-state-c34-1.mjs";
import { continuityResultMatchesState, parseExpectedRevision, readContinuityRequest, sameJson } from "./pipeline-state-c34-2.mjs";
import { LOCAL_MIRROR_PROOF_KINDS, authorizeCriticalLineMessage, continuityTransition, criticalHumanProofPolicy, parsePublicationExpected, planDispatchLifecycleEvent, planStatusLifecycleEvent, projectPublication, publicationIdIsSafe, runCourseBriefTransaction, runCourseSelectionTransaction, runFinalIntegrationTransaction, validPublicationProjection, writeLifecycleEventFile } from "./pipeline-state-c34-3.mjs";

export function runContinuityCommand(sub, flags, deps) {
  const dir = deps.dir ?? projectDir();
  const expected = parseExpectedRevision(flags["expected-revision"], sub === "continuity-init");
  if (!expected.ok || isBlank(flags["request-file"]) || !LOCK_TOKEN_RE.test(flags["lock-token"] ?? "")) {
    console.error(`Error: ${sub} requires --expected-revision <absent|integer>, --request-file <repo-relative-json> and --lock-token <opaque-token>.`);
    return 2;
  }
  const request = readContinuityRequest(dir, flags["request-file"]);
  if (!request.ok) {
    console.error(`Error: continuity request refused (${request.code}).`);
    return 2;
  }
  const lock = acquireContinuityLock(dir, flags["lock-token"], deps);
  if (!lock.ok) {
    console.error(`Error: continuity writer refused (${lock.code}).`);
    return 2;
  }
  try {
    const existing = readState(dir);
    if (existing.status !== "ok") {
      console.error(`Error: continuity writer requires an existing valid ${SCHEMA_ID} state.`);
      return 2;
    }
    if (sub === "continuity-integrate-final") {
      const lifecycle = planStatusLifecycleEvent(sub, dir, existing.state.continuity ?? null, request.value, flags, deps);
      if (!lifecycle.ok) {
        console.error(`Error: dispatch status lifecycle event refused (${lifecycle.code}); zero mutation.`);
        return 2;
      }
      const transaction = runFinalIntegrationTransaction(dir, existing, expected.value, request.value, lock, deps);
      if (!transaction.ok) {
        const disposition = transaction.committed === null
          ? "commit disposition is indeterminate"
          : transaction.mutated
            ? "Result prepare or repair may be durable; mutation is NOT reported as zero"
            : "zero State and Result mutation";
        console.error(`Error: continuity final transaction refused (${transaction.code}); ${disposition}.`);
        return 2;
      }
      // Only the transaction that committed the terminal state itself produces the
      // event; a duplicate final or a Result-only repair changed no dispatch state.
      if (lifecycle.planned !== null && transaction.code === "PS-CONTINUITY-FINAL-COMMITTED") {
        const emitted = writeLifecycleEventFile(lifecycle.planned);
        if (!emitted.ok) {
          console.error(`Error: continuity state committed at revision ${transaction.revision}, but the dispatch status lifecycle event could not be persisted (${emitted.code}); mutation is NOT reported as zero.`);
          return 2;
        }
        console.log(`PS-LIFECYCLE-EVENT-WRITTEN: status event ${lifecycle.planned.event.eventId} persisted.`);
      }
      console.log(`${transaction.code}: continuity revision ${transaction.revision}; ${transaction.mutated ? "transaction persisted" : "accepted with zero mutation"}.`);
      return 0;
    }
    if (sub === "continuity-record-course-brief") {
      const transaction = runCourseBriefTransaction(dir, existing, expected.value, request.value, lock, deps);
      if (!transaction.ok) {
        const disposition = transaction.committed === null
          ? "commit disposition is indeterminate"
          : transaction.mutated
            ? "Result prepare may be durable; mutation is NOT reported as zero"
            : "zero State and Result mutation";
        console.error(`Error: continuity course-brief transaction refused (${transaction.code}); ${disposition}.`);
        return 2;
      }
      console.log(`${transaction.code}: continuity revision ${transaction.revision}; ${transaction.mutated ? "transaction persisted" : "accepted with zero mutation"}.`);
      return 0;
    }
    if (sub === "continuity-select-course") {
      const transaction = runCourseSelectionTransaction(dir, existing, expected.value, request.value, lock, deps);
      if (!transaction.ok) {
        const disposition = transaction.committed === null
          ? "commit disposition is indeterminate"
          : transaction.mutated
            ? "a write-ahead stage may be durable; mutation is NOT reported as zero"
            : "zero State and Result mutation";
        console.error(`Error: continuity course-selection transaction refused (${transaction.code}); ${disposition}.`);
        return 2;
      }
      console.log(`${transaction.code}: continuity revision ${transaction.revision}; ${transaction.mutated ? "transaction persisted" : "accepted with zero mutation"}.`);
      return 0;
    }
    const authorityState = sub === "continuity-init" ? request.value : existing.state.continuity;
    if (authorityState?.authority?.result !== null) {
      const coherent = continuityResultMatchesState(dir, authorityState);
      if (!coherent.ok) {
        console.error(`Error: continuity Result authority mismatch (${coherent.code}); zero mutation.`);
        return 2;
      }
    }
    const transition = continuityTransition(sub, existing.state, expected.value, request.value);
    if (!transition.ok) {
      console.error(`Error: continuity transition refused (${transition.code}); zero mutation.`);
      return 2;
    }
    const lifecycle = planDispatchLifecycleEvent(sub, dir, existing.state.continuity ?? null, transition.state, flags, deps);
    if (!lifecycle.ok) {
      console.error(`Error: dispatch lifecycle event refused (${lifecycle.code}); zero mutation.`);
      return 2;
    }
    if (!transition.mutated) {
      console.log(`${transition.code}: accepted with zero mutation.`);
      return 0;
    }
    const next = { ...existing.state, continuity: transition.state, updatedAt: (deps.now ?? (() => new Date().toISOString()))() };
    const written = psFacadeOps.atomicWriteContinuityState(dir, next, lock, deps);
    if (!written.ok) {
      if (written.committed) {
        console.error(`Error: continuity state committed, but durability is indeterminate (${written.code}); mutation is NOT reported as zero.`);
      } else if (written.committed === null) {
        console.error(`Error: continuity commit disposition is indeterminate (${written.code}); inspect the exact persisted revision before retry.`);
      } else {
        console.error(`Error: continuity write refused before commit (${written.code}); zero mutation.`);
      }
      return 2;
    }
    if (lifecycle.planned !== null) {
      const emitted = writeLifecycleEventFile(lifecycle.planned);
      if (!emitted.ok) {
        console.error(`Error: continuity state committed at revision ${transition.state.revision}, but the dispatch lifecycle event could not be persisted (${emitted.code}); mutation is NOT reported as zero.`);
        return 2;
      }
      console.log(`PS-LIFECYCLE-EVENT-WRITTEN: dispatch event ${lifecycle.planned.event.eventId} persisted.`);
    }
    console.log(`${transition.code}: continuity revision ${transition.state.revision} written.`);
    return 0;
  } finally {
    const released = psFacadeOps.releaseContinuityLock(lock);
    if (!released.ok) console.error(`Warning: continuity lock release failed (${released.code}).`);
  }
}

function publicationReplayMatches(sub, current, expectedRevision, expectedDigest, input) {
  if (current === null || current.revision !== expectedRevision + 1 || current.priorStateSha256 !== expectedDigest) return false;
  if (sub === "publication-approve") {
    return exactObjectKeys(input, ["approvalId", "attribution", "approvedAt", "expiresAt"])
      && current.phase === "approved" && current.approval?.id === input.approvalId
      && current.approval?.attribution === input.attribution && current.approval?.approvedAt === input.approvedAt
      && current.approval?.expiresAt === input.expiresAt && current.approval?.consumedAt === null;
  }
  if (sub === "publication-authorize") {
    return exactObjectKeys(input, ["now", "command"]) && current.phase === "push-authorized"
      && current.pushIntent?.authorizedAt === input.now && sameJson(current.pushIntent?.command, input.command)
      && current.approval?.consumedAt === input.now;
  }
  if (sub === "publication-observe") {
    return exactObjectKeys(input, ["observedOid", "observedAt", "status"])
      && current.observation?.status === input.status && current.observation?.oid === input.observedOid
      && current.observation?.observedAt === input.observedAt;
  }
  if (sub === "publication-block") {
    return false; // block is an authority envelope, handled separately below.
  }
  if (sub === "publication-start-readback") {
    return exactObjectKeys(input, ["repositoryKind", "alternatesDisabled", "destinationRef"])
      && current.phase === "readback-running" && sameJson(current.readback, {
        repositoryKind: input.repositoryKind, alternatesDisabled: input.alternatesDisabled,
        destinationRef: input.destinationRef, oid: null, tree: null, completedAt: null,
      });
  }
  if (sub === "publication-close") {
    return exactObjectKeys(input, ["fetchedRef", "fetchedOid", "fetchedTree", "completedAt"])
      && current.phase === "closed" && current.readback?.destinationRef === input.fetchedRef
      && current.readback?.oid === input.fetchedOid && current.readback?.tree === input.fetchedTree
      && current.readback?.completedAt === input.completedAt;
  }
  if (sub === "publication-rearm") {
    return exactObjectKeys(input, ["freshPreimageOid", "candidateDescendsFromFreshPreimage", "attended", "priorUncertaintyDigest"])
      && current.phase === "prepared" && current.remotePreimageOid === input.freshPreimageOid
      && current.ancestry?.baseOid === input.freshPreimageOid && current.approval === null
      && current.pushIntent === null && current.observation === null && current.readback === null;
  }
  return false;
}

export function runPublicationCommand(sub, flags, deps) {
  const dir = deps.dir ?? projectDir();
  const request = readContinuityRequest(dir, flags["request-file"]);
  if (!request.ok || !exactObjectKeys(request.value, ["schema", "transactionId", "expectedRevision", "expectedStateSha256", "input"])
    || request.value.schema !== PUBLICATION_COMMAND_SCHEMA
    || !publicationIdIsSafe(request.value.transactionId)
    || !Object.prototype.hasOwnProperty.call(request.value, "expectedRevision")
    || !Object.prototype.hasOwnProperty.call(request.value, "expectedStateSha256")
    || !Object.prototype.hasOwnProperty.call(request.value, "input")) {
    console.error(`Error: ${sub} requires a closed ${PUBLICATION_COMMAND_SCHEMA} --request-file.`);
    return 2;
  }
  const expected = parsePublicationExpected(request.value.expectedRevision);
  if (!expected.ok || (expected.value === "absent") !== (request.value.expectedStateSha256 === null)
    || (expected.value !== "absent" && !SHA256_RE.test(request.value.expectedStateSha256 ?? ""))) {
    console.error(`Error: ${sub} publication CAS tuple is invalid.`);
    return 2;
  }
  const lock = acquireContinuityLock(dir, LEGACY_WRITER_LOCK_TOKEN, deps);
  if (!lock.ok) { console.error(`Error: publication writer refused (${lock.code}).`); return 2; }
  try {
    const existing = readState(dir);
    if (existing.status === "malformed") { console.error("Error: publication writer requires valid State."); return 2; }
    const common = (deps.gitCommonDir ?? defaultGitCommonDir)(dir);
    if (!common?.ok) { console.error(`Error: publication common directory unavailable (${common?.code ?? "PS-PUBLICATION-GIT-COMMON-DIR"}).`); return 2; }
    const base = existing.status === "ok" ? existing.state : { schema: SCHEMA_ID };
    let prior;
    try {
      if (base.publication !== undefined && !validPublicationProjection(base.publication)) throw new Error("State publication projection invalid");
      prior = base.publication?.channels
        ? (Object.values(base.publication.channels).find((reference) => reference?.transactionId === request.value.transactionId) ?? null)
        : null;
    } catch (error) { console.error(`Error: publication writer refused (${error.message}).`); return 2; }
    const input = request.value.input;
    let authority;
    let replay = false;
    let criticalProof = null;
    let criticalProofWaiver = null;
    try {
      if (sub === "publication-prepare") {
        if (expected.value !== "absent" || input?.transactionId !== request.value.transactionId) throw new Error("prepare stale");
        if (base.publication?.authorizedPushes?.some((entry) => entry?.channel === input.channel && entry?.transactionId !== request.value.transactionId)) {
          throw new Error("publication channel has an unconsumed authorization");
        }
        let priorAuthority = null;
        try { priorAuthority = readPublicationAuthority({ gitCommonDir: common.path, transactionId: request.value.transactionId }); } catch { /* first prepare */ }
        authority = preparePublicationAuthority({ gitCommonDir: common.path, input,
          expectedRawSha256: priorAuthority?.rawDigest ?? null, heldLocks: ["pipeline-state"] });
        replay = authority.written === false;
      } else if (sub === "publication-reconcile") {
        if (expected.value === "absent" || prior === null
          || !exactObjectKeys(input, ["authorityRawSha256"])
          || !SHA256_RE.test(input.authorityRawSha256 ?? "")) {
          throw new Error("publication reconciliation tuple invalid");
        }
        const observed = readPublicationAuthority({
          gitCommonDir: common.path,
          transactionId: request.value.transactionId,
          channel: prior.channel,
        });
        if (observed.rawDigest !== input.authorityRawSha256
          || !new Set(["executing", "consumed"]).has(observed.record.status)) {
          throw new Error("publication executor authority is not reconcilable");
        }
        const alreadyProjected = sameJson(prior, observed.reference)
          && !base.publication.authorizedPushes.some((entry) => entry?.transactionId === request.value.transactionId);
        if (!alreadyProjected
          && (prior.phase !== "push-authorized"
            || prior.publicationStateSha256 !== request.value.expectedStateSha256
            || observed.record.publication.revision < expected.value)) {
          throw new Error("State publication reference stale");
        }
        authority = observed;
        replay = alreadyProjected;
      } else {
        if (expected.value === "absent") throw new Error("stale publication CAS");
        if (sub === "publication-approve") {
          const publicationMode = criticalProofWaiverFor(dir, "publication");
          if (publicationMode.code !== null && publicationMode.code !== undefined) throw new Error(publicationMode.code);
          let publicationProofRequired = publicationMode.waived === true;
          if (!publicationProofRequired) {
            const policy = criticalHumanProofPolicy(dir);
            if (!policy.ok) throw new Error(policy.code);
            publicationProofRequired = policy.requiredKinds.has("publication");
          }
          if (publicationProofRequired) {
            if (prior === null) throw new Error("publication proof requires a prepared State projection");
            const candidate = { commit: prior.candidateOid, tree: prior.candidateTree };
            const publicationSubject = {
              transactionId: request.value.transactionId,
              channel: prior.channel,
              expectedRevision: expected.value,
              expectedStateSha256: request.value.expectedStateSha256,
              input,
            };
            const verified = verifyCriticalHumanProof({
              dir, state: base, kind: "publication", candidate,
              subject: publicationSubject,
              flags,
              now: new Date().toISOString(),
            });
            if (!verified.ok) {
              const line = authorizeCriticalLineMessage(dir, base, "publication", candidate, publicationSubject, deps);
              if (line !== null) console.error(line);
              throw new Error(verified.code);
            }
            criticalProof = verified.proof;
            criticalProofWaiver = verified.waived ?? null;
          }
        }
        if (prior !== null) {
          if (prior.publicationStateSha256 !== request.value.expectedStateSha256) throw new Error("State publication reference stale");
          const observed = readPublicationAuthority({ gitCommonDir: common.path, transactionId: request.value.transactionId, channel: prior.channel });
          if (observed.rawDigest !== prior.projectionRawSha256) {
            if (sub === "publication-block") {
              if (observed.record.status !== "blocked" || observed.record.publication.revision !== expected.value
                || publicationDigest(observed.record.publication) !== request.value.expectedStateSha256
                || !exactObjectKeys(input, ["reason", "reasonDigest", "blockedAt"])
                || observed.record.block?.reason !== input.reason || observed.record.block?.reasonDigest !== input.reasonDigest
                || observed.record.block?.blockedAt !== input.blockedAt) throw new Error("State recovery tuple mismatch");
            } else if (observed.record.status !== "active" || !publicationReplayMatches(sub, observed.record.publication, expected.value, request.value.expectedStateSha256, input)) {
              throw new Error("State recovery tuple mismatch");
            }
            authority = observed; replay = true;
          }
          if (authority !== undefined) {
            // The local authority durably advanced before State; only repair its
            // redacted projection.  Never attempt a second local transition.
          } else {
          const operation = {
            "publication-approve": approvePublicationAuthority,
            "publication-authorize": authorizePublicationAuthority,
            "publication-observe": observePublicationAuthority,
            "publication-start-readback": startPublicationReadback,
            "publication-close": closePublicationAuthority,
            "publication-rearm": rearmPublicationAuthority,
          }[sub];
          if (sub === "publication-block") {
            authority = blockPublicationAuthority({ gitCommonDir: common.path, transactionId: request.value.transactionId, channel: prior.channel,
              expectedRawSha256: prior.projectionRawSha256, expectedRevision: expected.value, expectedStateSha256: request.value.expectedStateSha256,
              ...input, heldLocks: ["pipeline-state"] });
          } else if (operation) {
            authority = operation({ gitCommonDir: common.path, transactionId: request.value.transactionId, channel: prior.channel,
              expectedRawSha256: prior.projectionRawSha256, expectedRevision: expected.value, expectedStateSha256: request.value.expectedStateSha256,
              ...input, heldLocks: ["pipeline-state"] });
          } else throw new Error("command invalid");
          }
        } else {
          const recovered = readPublicationAuthority({ gitCommonDir: common.path, transactionId: request.value.transactionId });
          if (sub === "publication-block") {
            if (recovered.record.status !== "blocked" || recovered.record.publication.revision !== expected.value
              || publicationDigest(recovered.record.publication) !== request.value.expectedStateSha256
              || !exactObjectKeys(input, ["reason", "reasonDigest", "blockedAt"])
              || recovered.record.block?.reason !== input.reason || recovered.record.block?.reasonDigest !== input.reasonDigest
              || recovered.record.block?.blockedAt !== input.blockedAt) throw new Error("State recovery tuple mismatch");
          } else if (recovered.record.status !== "active" || !publicationReplayMatches(sub, recovered.record.publication, expected.value, request.value.expectedStateSha256, input)) {
            throw new Error("State recovery tuple mismatch");
          }
          authority = recovered; replay = true;
        }
      }
    } catch (error) {
      console.error(`Error: ${sub} refused (${error?.message ?? "publication authority transition invalid"}); zero State mutation.`);
      return 2;
    }
    let projection;
    try { projection = projectPublication(base, authority); } catch { console.error("Error: State publication projection invalid."); return 2; }
    // A waived publication is recorded as a waiver, never as an absent entry —
    // otherwise durable publication authority carries no statement of what backed it
    // (ADR-0055 decision 4).
    const proofEntry = criticalProof ?? (criticalProofWaiver === null
      ? null
      : {
        waiver: criticalProofWaiver,
        ...(criticalProofWaiver.mode === "chat-attributed-unattested"
          ? { humanApproval: chatAttributionRecord({ kind: "publication", by: input.attribution }) }
          : {}),
      });
    const proofProjection = proofEntry === null
      ? base.publicationCriticalProofs
      : { ...(base.publicationCriticalProofs ?? {}), [request.value.transactionId]: proofEntry };
    if (sameJson(base.publication, projection) && sameJson(base.publicationCriticalProofs, proofProjection)) {
      console.log(`${sub}: exact durable replay accepted; State projection already matches ${authority.record.publication.revision}.`);
      return 0;
    }
    const nextState = {
      ...base, schema: SCHEMA_ID, publication: projection,
      ...(proofEntry === null ? {} : { publicationCriticalProofs: proofProjection }),
      updatedAt: (deps.now ?? (() => new Date().toISOString()))(),
    };
    const written = psFacadeOps.atomicWriteContinuityState(dir, nextState, lock, deps);
    if (!written.ok) {
      console.error(`Error: local publication authority is durable but State projection is unresolved (${written.code}); retry only with the exact same CAS tuple to repair State.`);
      return 2;
    }
    const value = authority.record.publication;
    console.log(`${sub}: ${value.channel}/${value.transactionId} revision ${value.revision} is ${value.phase}${replay ? " (State projection repaired)" : ""}.`);
    return 0;
  } finally { psFacadeOps.releaseContinuityLock(lock); }
}

/** Minimal `--flag value` argv parser (subcommand already stripped by the caller). */
export function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      out[a.slice(2)] = argv[i + 1];
      i++;
    }
  }
  return out;
}

export function parseAllowedOptionalFlags(argv, allowedNames) {
  const out = {};
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index];
    if (typeof raw !== "string" || !raw.startsWith("--")) return { ok: false };
    const name = raw.slice(2);
    const value = argv[index + 1];
    if (!allowedNames.has(name) || Object.hasOwn(out, name)
      || value === undefined || (typeof value === "string" && value.startsWith("--"))) return { ok: false };
    out[name] = value;
    index += 1;
  }
  return Object.keys(out).length > 0 ? { ok: true, value: out } : { ok: false };
}

const LEGACY_V2_REVOCATION_RECOVERY_PLAN_SCHEMA = "pipeline.plan-legacy-v2-revocation-recovery-plan.v1";

export const LEGACY_V2_RECOVERY_PLAN_FLAGS = new Set(["by", "prepared-at", "preimage-sha256", "postimage-sha256", "plan-sha256", "activate"]);

export function legacyV2RecoveryPlanRecord({ by, preparedAt, preimageSha256, postimageSha256 }) {
  return {
    schema: LEGACY_V2_REVOCATION_RECOVERY_PLAN_SCHEMA,
    recoveryClass: LEGACY_V2_REVOCATION_RECOVERY_CLASS,
    actor: by,
    preparedAt,
    preimageSha256,
    postimageSha256,
  };
}

export function legacyV2RecoveryApplyAction({ by, preparedAt, preimageSha256, postimageSha256, planSha256 }) {
  return [
    "apply-legacy-v2-revocation-recovery",
    "--by", by,
    "--prepared-at", preparedAt,
    "--preimage-sha256", preimageSha256,
    "--postimage-sha256", postimageSha256,
    "--plan-sha256", planSha256,
    "--activate", "true",
  ];
}

const GATE_ESTIMATE_ID_RE = /^[a-z0-9][a-z0-9._-]{1,79}$/;

const GATE_ESTIMATE_SET_FLAGS = new Set([
  "id", "expected-current-id", "feature-id", "gate", "object-format", "source-oid",
  "evidence-path", "evidence-sha256", "min-minutes", "max-minutes", "by",
]);

export function parseGateEstimateSetFlags(argv) {
  const parsed = parseExactFlags(argv, GATE_ESTIMATE_SET_FLAGS);
  if (!parsed.ok) return { ok: false };
  const value = parsed.value;
  const min = Number(value["min-minutes"]);
  const max = Number(value["max-minutes"]);
  if (value.by !== "coordinator" || value.id === "absent" || !GATE_ESTIMATE_ID_RE.test(value.id)
    || !(value["expected-current-id"] === "absent" || GATE_ESTIMATE_ID_RE.test(value["expected-current-id"]))
    || !Number.isSafeInteger(min) || !Number.isSafeInteger(max)) return { ok: false };
  return {
    ok: true,
    value: {
      id: value.id,
      expectedCurrentId: value["expected-current-id"],
      featureId: value["feature-id"],
      gate: value.gate,
      objectFormat: value["object-format"],
      sourceOid: value["source-oid"],
      evidencePath: value["evidence-path"],
      evidenceSha256: value["evidence-sha256"],
      rangeMinutes: { min, max },
      recordedBy: "coordinator",
    },
  };
}

export function observeGateEstimateInputs(dir, request, deps) {
  const observation = (deps.observeGitSource ?? observeGitSource)(dir);
  if (!observation?.ok) return { ok: false, code: "PS-GATE-ESTIMATE-SOURCE" };
  let evidence;
  try {
    evidence = (deps.readGateEstimateEvidence ?? readGateEstimateEvidence)(dir, request.evidencePath);
  } catch {
    return { ok: false, code: "PS-GATE-ESTIMATE-EVIDENCE" };
  }
  if (!evidence?.ok) return { ok: false, code: "PS-GATE-ESTIMATE-EVIDENCE" };
  return { ok: true, observation, evidence };
}

/**
 * Read-only: classifies the project calibration's `verify` field the same way
 * push-gate-satisfiability.mjs's `checkVerifyContractConfigured()` does (missing /
 * placeholder / configured), reading whichever calibration tier
 * (`project/pipeline.json`, falling back to the legacy `.claude/pipeline.json`)
 * actually exists. A malformed or unreadable calibration classifies as "missing"
 * -- this transition is not the place to repair it.
 */
export function readCalibrationVerifyStatus(dir) {
  const neutralPath = join(dir, AUTHORITY_ARTIFACTS.calibration.neutral);
  const legacyPath = join(dir, AUTHORITY_ARTIFACTS.calibration.legacy);
  const path = existsSync(neutralPath) ? neutralPath : legacyPath;
  if (!existsSync(path)) return { status: "missing" };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return { status: "missing" };
  }
  const command = parsed?.verify;
  const status = classifyVerifyCommand(command);
  return status === "configured" ? { status, command } : { status };
}

/** Reopen the actual committed neutral tier and any present legacy peer;
 * missing/unsafe/uncommitted peers never become a configuration repair. */
function readIdenticalCalibrationVerifyTwins(dir) {
  return inspectCommittedCalibrationVerifyLayout({ rootDir: dir });
}

const LATE_VERIFY_CONFIRMATION_GATES = Object.freeze([
  "Gate 1: the Pipeline asks for confirmation before the calibration is changed; a human (the PO or the runner permission prompt) clears it, the pipeline never approves it itself.",
  "Gate 2: the runner's permission layer may refuse the same call independently of gate 1.",
  "If the runner refuses: ask the PO to allow that exact command once; do not retry the same call in a loop; do not edit calibration directly.",
]);

/**
 * Read-only, driver-safe presentation of the one sanctioned late recovery.
 * Returning null is intentional for malformed state, stale authority, missing
 * twins and calibration drift: none of those conditions may be repaired by a
 * verify-command write.
 */
export function buildLateVerifyRecoveryAction(dir, state = null) {
  const resolvedState = state ?? (() => {
    const existing = readState(dir);
    return existing.status === "ok" ? existing.state : null;
  })();
  if (resolvedState === null) return null;
  const lifecycle = derivePlanLifecycle(resolvedState);
  if (!isLateVerifyRecoveryLifecycle(lifecycle)) return null;
  const verifyTwins = readIdenticalCalibrationVerifyTwins(dir);
  if (verifyTwins.status !== "baseline-only") return null;
  const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
  const rendered = boundedCopySafeCommand({
    executable: process.execPath,
    argv: [scriptPath, "configure-verify", "--verify-command", placeholder("<project verify command>")],
  });
  return {
    kind: "collect-input",
    inputs: [{
      name: "verify-command",
      encoding: "utf8",
      trim: true,
      minBytes: 1,
      maxBytes: 32_768,
      singleLine: true,
      rejectNul: true,
    }],
    mutation: false,
    requiresConfirmation: false,
    approvingInstance: "human",
    gates: LATE_VERIFY_CONFIRMATION_GATES,
    guidance: "implementation is using the deliberate baseline-only verification contract. Before push readiness, provide this project's real verification command and execute the exact configure-verify apply action; do not edit calibration files or use a human-override capability. The apply action needs a confirmation cleared by a human (the PO or the runner permission prompt), never by the pipeline itself, and two independent gates exist: the Pipeline asks for confirmation, and the runner's permission layer may refuse the same call on its own. If the runner refuses, ask the PO to allow that exact command once; do not retry the same call in a loop.",
    applyAction: {
      kind: "command",
      ...rendered,
      mutation: true,
      // Replacing a protected verify command changes what later executes at
      // release verification. The driver may collect the project command
      // without a prompt, but the actual calibration mutation needs a fresh
      // attended confirmation.
      requiresConfirmation: true,
      approvingInstance: "human",
      gates: LATE_VERIFY_CONFIRMATION_GATES,
    },
    expected: { schema: INSPECT_SCHEMA, statuses: ["implementing"] },
  };
}

/**
 * Writes `command` into the calibration's `verify` field for every twin tier that
 * actually exists (`project/pipeline.json` AND its legacy `.claude/pipeline.json`
 * compatibility copy, seeded byte-identical on day one) so this never introduces
 * the silent PA-CALIBRATION-DRIFT gap `project-authority.mjs`'s
 * `calibrationDriftDiagnostics()` warns about. The caller validates the complete
 * write set before invoking this writer; absent layouts are preserved while every
 * present malformed or non-object peer is refused. Returns the repository-relative
 * paths actually written.
 */
export function writeCalibrationVerifyCommand(dir, command, sourceEntries) {
  const prepared = prepareCalibrationVerifyWrite(dir, sourceEntries);
  if (!prepared.ok) return prepared;
  const written = [];
  const mutated = [];
  for (const { relPath, value, alreadyCurrent } of prepared.entries) {
    written.push(relPath);
    if (alreadyCurrent) continue;
    try {
      writeFileSync(join(dir, relPath), `${JSON.stringify({ ...value, verify: command }, null, 2)}\n`);
      mutated.push(relPath);
    } catch {
      // A throwing write can have changed its target before reporting an I/O
      // failure (for example, truncation followed by ENOSPC). A completed
      // prior write is certain mutation; this attempted write is conservatively
      // possible mutation, so callers must not report a zero-mutation failure.
      return { ok: false, code: "PS-CALIBRATION-WRITE", written, externalMutation: true };
    }
  }
  return { ok: true, written, mutated, externalMutation: mutated.length > 0 };
}

/**
 * Validate every present calibration before the first write. Supported projects
 * may have one tier or matching twins; a missing, malformed, non-object, or
 * divergent present peer is never silently skipped or reconciled here.
 */
function prepareCalibrationVerifyWrite(dir, sourceEntries) {
  if (!Array.isArray(sourceEntries) || sourceEntries.length < 1 || sourceEntries.length > 2) return {ok:false,code:"PS-CALIBRATION-SOURCE"};
  const planned = new Map(sourceEntries.map(entry=>[entry.path,entry]));
  if (planned.size !== sourceEntries.length) return {ok:false,code:"PS-CALIBRATION-SOURCE"};
  const entries = [];
  for (const relPath of [AUTHORITY_ARTIFACTS.calibration.neutral, AUTHORITY_ARTIFACTS.calibration.legacy]) {
    const path = join(dir, relPath);
    if (!existsSync(path)) continue;
    let value;
    let currentSha256;
    try {
      const observed = calibrationApprovalFile(dir,relPath);
      currentSha256 = observed.ref.sha256;
      value = JSON.parse(observed.bytes.toString("utf8"));
    } catch {
      return { ok: false, code: "PS-CALIBRATION-MALFORMED" };
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, code: "PS-CALIBRATION-MALFORMED" };
    const plan=planned.get(relPath);
    if (!plan || ![plan.beforeSha256,plan.afterSha256].includes(currentSha256)) return {ok:false,code:"PS-CALIBRATION-DRIFTED"};
    entries.push({ relPath, value, alreadyCurrent:currentSha256===plan.afterSha256 });
  }
  if (entries.length === 0) return { ok: false, code: "PS-CALIBRATION-MISSING" };
  if (entries.length !== planned.size) return {ok:false,code:"PS-CALIBRATION-DRIFTED"};
  return { ok: true, entries };
}

export const PLAN_APPROVER_NAME_PLACEHOLDER = "<PO_PLAN_APPROVER_NAME>";

/**
 * NVA-WINPATH-3 (backlog/items/2026-08-17-external-public-json-cross-drive-windows-paths-are-
 * not-recognized-as-outside-the-project-root.md): platform-aware containment check for
 * externalPublicJson()'s proof-path bound. `externalPublicJson()` itself resolves `root`/`path`
 * through `realpathSync` first (real filesystem symlink resolution, security-relevant), then
 * hands the two already-resolved absolute strings here for the platform-aware relative-path
 * test -- mirroring the same win32Path/posixPath + isAbsolute-fallback pattern already fixed in
 * po-human-approval.mjs's `outside()` (NVA-WINPATH-1/2) and guard-human-override.mjs's
 * `externalJson()`. Node's default (host-platform) `relative()` used here previously returns,
 * on win32, the unchanged absolute target path -- never a ".."-prefixed one -- when `root` and
 * `path` sit on DIFFERENT drive letters, so a bare `relative(root, path).startsWith("..")` test
 * silently misclassified a genuinely external cross-drive path as "inside". `platform` is
 * injected (default `process.platform`) so the win32 answer is provable from either host, same
 * seam as the two siblings above; the function is pure string logic with no filesystem access,
 * so it is testable with fabricated win32 path strings on a POSIX CI host.
 */
export function externalPathIsOutsideRoot(rootPath, targetPath, platform = process.platform) {
  const api = platform === "win32" ? win32Path : posixPath;
  const root = api.resolve(rootPath);
  const target = api.resolve(targetPath);
  const raw = api.relative(root, target);
  // Win32-only backslash normalization, exactly like the two sibling fixes: a backslash is an
  // ORDINARY filename character on POSIX, never a path separator, so unconditional
  // normalization would misclassify a legal POSIX name that merely CONTAINS a backslash.
  const rel = platform === "win32" ? raw.split("\\").join("/") : raw;
  return rel !== "" && (rel === ".." || rel.startsWith("../") || api.isAbsolute(rel));
}

function externalPublicJson(dir, value) {
  // C67 TB2 (T24b): the refusal carries which of its three triggers fired (`cause`), so the hint can name the one repair that clears it.
  if (typeof value !== "string" || !isAbsolute(value)) return { ok: false, code: "CRITICAL-PROOF-EXTERNAL-PATH", cause: "not-absolute" };
  // Both sides are compared physically (native realpath: symbolic links and short-form spellings resolve to the one real path).
  const root = realpathSync.native(resolve(dir));
  let path;
  try { path = realpathSync.native(value); } catch { return { ok: false, code: "CRITICAL-PROOF-EXTERNAL-PATH", cause: "unreadable" }; }
  if (!externalPathIsOutsideRoot(root, path)) return { ok: false, code: "CRITICAL-PROOF-EXTERNAL-PATH", cause: "inside-repository" };
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > EXTERNAL_PUBLIC_ARTIFACT_MAX_BYTES) return { ok: false, code: "CRITICAL-PROOF-EXTERNAL-FILE" };
    return { ok: true, value: JSON.parse(readFileSync(path, "utf8")) };
  } catch { return { ok: false, code: "CRITICAL-PROOF-EXTERNAL-FILE" }; }
}

/**
 * C72 W4-E3 (C66): two proof paths are the same path by MEANING, not by spelling. Both must be absolute on `platform`; each is resolved there, and on win32 the
 * separators are read as separators (resolve does that) and the drive letter is case-folded, so `c:/Users/x/a.json` is `C:\Users\x\a.json`. On POSIX a backslash
 * stays an ordinary character. `platform` is injected so the Windows answer is provable from either host (pure string logic, no filesystem access).
 */
export function proofPathSameMeaning(candidate, expected, platform = process.platform) {
  const api = platform === "win32" ? win32Path : posixPath;
  if (typeof candidate !== "string" || typeof expected !== "string" || !api.isAbsolute(candidate) || !api.isAbsolute(expected)) return false;
  const meaning = (value) => { const resolved = api.resolve(value); return platform === "win32" ? resolved.replace(/^[a-z]:/u, (drive) => drive.toUpperCase()) : resolved; };
  return meaning(candidate) === meaning(expected);
}

/** The three proof flags are one set: all three name the expected scratch-mirror path by meaning, or the mirror route is not taken. */
export function proofFlagsMatchMirror(flags, expected, platform = process.platform) {
  return proofPathSameMeaning(flags["proof-request"], expected.request, platform)
    && proofPathSameMeaning(flags["proof-authority"], expected.authority, platform)
    && proofPathSameMeaning(flags.proof, expected.proof, platform);
}

/**
 * C72 W6-FL (C66 residual): a candidate that is NOT the expected path by meaning but IS once the letter case and a `\\?\` long-path prefix are ignored differs from the printed
 * path in spelling only (win32 only: POSIX paths are case-sensitive and a prefix means nothing there, so a case difference there names another path). It is never admitted: the proof
 * binds the exact path. The answer only names the cause of the refusal.
 */
export function proofPathSpellingOnly(candidate, expected, platform = process.platform) {
  if (platform !== "win32" || typeof candidate !== "string" || typeof expected !== "string") return false;
  const bare = candidate.replace(/^(?:\\\\|\/\/)\?[\\/]/u, "");
  if (!win32Path.isAbsolute(bare) || !win32Path.isAbsolute(expected)) return false;
  if (bare === candidate && proofPathSameMeaning(candidate, expected, "win32")) return false;
  return win32Path.resolve(bare).toLowerCase() === win32Path.resolve(expected).toLowerCase();
}

/** The refusal of a mirror flag set in which a flag is spelled differently from its printed path only; null when no flag is (the route is then judged as before). */
export function mirrorSpellingOnlyRefusal(flags, expected, platform = process.platform) {
  const spelled = [[flags["proof-request"], expected.request], [flags["proof-authority"], expected.authority], [flags.proof, expected.proof]];
  return spelled.some(([candidate, printed]) => proofPathSpellingOnly(candidate, printed, platform))
    ? { ok: false, code: "CRITICAL-PROOF-EXTERNAL-PATH", cause: "spelling-only" } : null;
}

/**
 * C73 G10a (C66 rest): a flag set that uses the printed mirror for SOME flags and another path for the rest used to fall through to the external route and be refused as `inside-repository` ("never a copy kept in the
 * project"), which is not what is wrong. The real cause is that the flags named here do not name the printed mirror path (by meaning, as proofPathSameMeaning reads it). The cause carries the flag NAMES only
 * (`mirror-mismatch:proof-authority,proof`), never what the caller typed; the hint prints the expected path. A set that matches no mirror path at all is the external route's business and answers null, as does a
 * set that matches all three. It only names the cause of a refusal: nothing that was refused is admitted.
 */
export function mirrorMismatchRefusal(flags, expected, platform = process.platform) {
  const rows = [["proof-request", expected.request], ["proof-authority", expected.authority], ["proof", expected.proof]];
  const off = rows.filter(([name, printed]) => !proofPathSameMeaning(flags?.[name], printed, platform)).map(([name]) => name);
  return off.length > 0 && off.length < rows.length ? { ok: false, code: "CRITICAL-PROOF-EXTERNAL-PATH", cause: `mirror-mismatch:${off.join(",")}` } : null;
}

function localPushScratchJson(dir, value, expectedPath) {
  if (!proofPathSameMeaning(value, expectedPath)) {
    return { ok: false, code: "CRITICAL-PROOF-SCRATCH-PATH" };
  }
  try {
    const root = realpathSync(resolve(dir));
    const path = realpathSync(expectedPath);
    if (externalPathIsOutsideRoot(root, path)) return { ok: false, code: "CRITICAL-PROOF-SCRATCH-PATH" };
    const stat = lstatSync(expectedPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > EXTERNAL_PUBLIC_ARTIFACT_MAX_BYTES) {
      return { ok: false, code: "CRITICAL-PROOF-SCRATCH-FILE" };
    }
    return { ok: true, value: JSON.parse(readFileSync(expectedPath, "utf8")) };
  } catch { return { ok: false, code: "CRITICAL-PROOF-SCRATCH-FILE" }; }
}

function repoScopedPushKeyAnchor(dir, gitCommonDir) {
  try {
    const resolved = resolvePoKeyDirectory({ repoRoot: resolve(dir), dependencies: { gitCommonDirFn: () => gitCommonDir } });
    if (resolved.status !== "resolved" || typeof resolved.directory !== "string" || !isAbsolute(resolved.directory)) return null;
    const authority = JSON.parse(readFileSync(join(resolved.directory, "trust-policy.json"), "utf8"));
    if (typeof authority?.keyReference !== "string" || authority.keyReference.length === 0
      || typeof authority?.publicKeySha256 !== "string" || !/^[a-f0-9]{64}$/u.test(authority.publicKeySha256)) return null;
    return { keyReference: authority.keyReference, publicKeySha256: authority.publicKeySha256 };
  } catch { return null; }
}

export function localMirrorScratchArtifacts(dir, flags, kind) {
  const common = defaultGitCommonDir(dir);
  if (!common.ok) return null;
  const expected = criticalScratchArtifactPaths(dir, common.path, kind);
  if (!proofFlagsMatchMirror(flags, expected)) return mirrorSpellingOnlyRefusal(flags, expected) ?? mirrorMismatchRefusal(flags, expected);
  const anchor = repoScopedPushKeyAnchor(dir, common.path);
  if (anchor === null) return { ok: false, code: "CRITICAL-PROOF-LOCAL-ANCHOR-UNAVAILABLE" };
  const request = localPushScratchJson(dir, flags["proof-request"], expected.request);
  const authority = localPushScratchJson(dir, flags["proof-authority"], expected.authority);
  const proof = localPushScratchJson(dir, flags.proof, expected.proof);
  if (!request.ok || !authority.ok || !proof.ok) return { ok: false, code: request.code ?? authority.code ?? proof.code };
  if (authority.value?.keyReference !== anchor.keyReference || authority.value?.publicKeySha256 !== anchor.publicKeySha256) {
    return { ok: false, code: "CRITICAL-PROOF-LOCAL-ANCHOR-MISMATCH" };
  }
  return { ok: true, request, authority, proof, anchor };
}

/**
 * Kinds whose gate is always active, regardless of what `project/critical-human-proof.json`'s
 * `requiredKinds` list happens to say (PHX-WP-PAC08-RECONCILE-APPROVAL; ADR-0056's
 * 2026-08-11 Follow-up). `feature-package-reconcile` is never routed through the shared
 * `prepare-critical`/`approve-critical`/`verify-critical` command family that
 * `requiredKinds` governs -- it has its own always-on dependency injection point
 * (`deps.featurePackageReconcileApproval`) -- and the policy file is out of scope to edit
 * for this kind, so without this bypass the kind would either brick permanently
 * (`required: true` with the kind absent from `requiredKinds`) or verify nothing at all
 * (`required: false`). Bypassing the `requiredKinds` membership test here, for this one
 * kind only, is how the proof stays genuinely demanded either way. `push`/`deploy`/
 * `publication`/`governance-fork-disposition` are deliberately NOT in this set, so their
 * behaviour is byte-identical to before this addition.
 */
const ALWAYS_REQUIRED_KINDS = new Set(["feature-package-reconcile", "accept-residual-critic-findings", CRITIC_ACKNOWLEDGEMENT_KIND, SPEC_ADDENDUM_KIND, GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, VERIFY_REPLACEMENT_KIND]);

export function verifyCriticalHumanProof({ dir, state, kind, candidate, subject, flags, now, required = false, waiverFor = criticalProofWaiverFor }) {
  // The cryptographic proof may be stood down for this kind — by `gates.push_approval:
  // chat` in pipeline.user.yaml for `push` (ADR-0056), or by an explicit reasoned
  // waiver in the policy file for the other kinds (ADR-0055). Never inferred, never
  // silent: it travels back to the caller so the recorded approval says on its face
  // that no proof backed it.
  //
  // ORDER (measured 2026-08-09, push-gate satisfiability): this stand-down is read
  // BEFORE the `requiredKinds` gate below, and the order is the whole point. For every
  // kind whose waiver comes from the policy file, the two orders are indistinguishable:
  // `readCriticalHumanProofPolicy` only admits a `waivedKinds` entry whose `kind` is
  // already in `requiredKinds`, so waived implies required there. `push` is the one kind
  // whose stand-down lives OUTSIDE this file — in `pipeline.user.yaml`, by ADR-0056 —
  // and with the old order it could never be exercised: a consumer project has no
  // `project/critical-human-proof.json` at all, so `requiredKinds` is empty and
  // `approve-push` refused with CRITICAL-PROOF-POLICY-KIND-REQUIRED, demanding that the
  // project declare push as proof-requiring in exactly the configuration where its
  // operator had committed the opposite. Chat mode was unreachable for every fresh
  // consumer, which is half of why the push gate could not be seeded at all.
  const configured = waiverFor(dir, kind);
  if (configured.code !== null && configured.code !== undefined) return { ok: false, code: configured.code };
  if (configured.waived) return { ok: true, proof: null, waived: configured.waiver };
  // Global `human_approval: chat` returned above before this policy/anchor
  // reader runs. Default, malformed, uncommitted and signature modes still
  // take the historical strict path.
  const policy = criticalHumanProofPolicy(dir);
  if (!policy.ok) return policy;
  if (!policy.requiredKinds.has(kind) && !ALWAYS_REQUIRED_KINDS.has(kind)) {
    return required ? { ok: false, code: "CRITICAL-PROOF-POLICY-KIND-REQUIRED" } : { ok: true, proof: null };
  }
  const local = LOCAL_MIRROR_PROOF_KINDS.has(kind) ? localMirrorScratchArtifacts(dir, flags, kind) : null;
  if (local !== null && !local.ok) return local;
  const request = local?.request ?? externalPublicJson(dir, flags["proof-request"]);
  const authority = local?.authority ?? externalPublicJson(dir, flags["proof-authority"]);
  const proof = local?.proof ?? externalPublicJson(dir, flags["proof"]);
  if (!request.ok || !authority.ok || !proof.ok) {
    const failed = [request, authority, proof].find((entry) => !entry.ok);
    return { ok: false, code: failed.code, ...(failed.cause === undefined ? {} : { cause: failed.cause }) };
  }
  // When the project has committed a trust anchor, the external authority handed in here
  // must BE that key. Checked at approval time rather than only at consumption time:
  // otherwise the operator records a proof that looks accepted and then discovers at the
  // push or deploy itself that the guard cannot verify it, with no indication why.
  if (policy.trustAnchor !== null
    && (authority.value?.keyReference !== policy.trustAnchor.keyReference
      || authority.value?.publicKeySha256 !== policy.trustAnchor.publicKeySha256)) {
    return { ok: false, code: "CRITICAL-PROOF-TRUST-ANCHOR-MISMATCH" };
  }
  // Candidate 16d: after the feature close there is no active feature; a PUSH is then bound to the closed feature through the shared
  // authority reader (the same one the push guard uses), with the plan and spec digests taken from the push candidate's own tree.
  const authority16d = criticalActionAuthority({ state, kind, candidate, projectDir: dir });
  if (!authority16d.featureId || !authority16d.planSha256 || !authority16d.specSha256 || !candidate?.commit || !candidate?.tree) return { ok: false, code: "CRITICAL-PROOF-STATE" };
  const candidateIdentity = { commit: candidate.commit, tree: candidate.tree };
  const action = request.value?.action;
  const expectedSubject = criticalActionSubjectSha256({ kind, candidate: candidateIdentity, subject });
  if (!action || action.kind !== kind || action.subjectSha256 !== expectedSubject) return { ok: false, code: "CRITICAL-PROOF-SUBJECT" };
  // The shared trustPolicy contract (verifyPoApprovalProof et al.) checks an EXACT
  // {keyReference, publicKeySha256} shape; the external authority file may additionally
  // carry `humanName` (SETUP-1: `po-human-approval.mjs setup --human-name` writes it into
  // the local authority record, and that is also the shape of the external
  // `--proof-authority` file). Only the two key-identity fields travel into verification --
  // the same narrowing `po-human-approval.mjs`'s own `verify` subcommand already applies
  // to its local authority record (po-human-approval.mjs, ~line 447-453) before calling
  // this same shared contract. `authority.value` itself is left untouched here, so
  // `humanName` remains readable from it wherever this code records attribution.
  const trustPolicy = { keyReference: authority.value?.keyReference, publicKeySha256: authority.value?.publicKeySha256 };
  const result = verifyCriticalActionApprovalRequest({
    request: request.value,
    trustPolicy,
    proof: proof.value,
    expectedCandidate: candidateIdentity,
    expectedAction: action,
    now,
  });
  if (!result.verified) return { ok: false, code: result.code };
  const intent = request.value.approvalIntent?.value;
  if (intent?.featureId !== authority16d.featureId || intent?.planSha256 !== authority16d.planSha256 || intent?.specSha256 !== authority16d.specSha256) {
    return { ok: false, code: "CRITICAL-PROOF-AUTHORITY" };
  }
  // The proof object itself travels into State alongside its digest. It is public data --
  // a key reference, a public key and a signature -- and recording it is what lets a
  // verifier holding no external directory (the push guard, the release branch) check the
  // signature instead of trusting this record's word. Before this, State kept only the
  // digest, so the only thing downstream could do with an approval was believe it.
  return {
    ok: true,
    proof: {
      proofSha256: result.proofSha256,
      intentSha256: request.value.approvalIntent.sha256,
      action: result.action,
      proof: proof.value,
    },
  };
}
