// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-3" (layer 2), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { applyCourseDecisionIntent, applyDecisionSelection, applyContinuityFailureDisposition, clearCourseDecisionReceipt, clearDecisionSelection, applyRunnerNativeContinuation, compareAndSwapContinuity, integrateContinuityFinal, recordCourseDecisionBrief, validateContinuityState } from "../lib/continuity-state.mjs";
import { createControlExecutionExchange } from "../lib/control-execution-exchange.mjs";
import { buildLifecycleDispatchEvent, buildLifecycleStatusEvent } from "../lib/control-execution-lifecycle-event.mjs";
import { canonicalJson as canonicalDecisionJson, sha256Canonical, validateCourseDecisionBrief, validateCourseDecisionIntent, validateCourseDecisionReceipt } from "../lib/review-economy.mjs";
import { CRITIC_ACKNOWLEDGEMENT_KIND } from "../lib/critic-acknowledgement.mjs";
import { SPEC_ADDENDUM_KIND } from "../lib/spec-addendum.mjs";
import { GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, VERIFY_REPLACEMENT_KIND } from "../lib/critical-action-approval-request.mjs";
import { PUBLICATION_AUTHORITY_REFERENCE_SCHEMA } from "../lib/publication-authority.mjs";
import { publicationDigest } from "../lib/publication-bundle.mjs";
import { readCriticalHumanProofPolicy } from "../lib/critical-human-proof-policy.mjs";
import { prepareAuthorizeCriticalLine } from "./po-human-approval.mjs";
import { canonicalJson, isBlank, statePath } from "../lib/pipeline-state-core.mjs";
import { sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { SHA256_RE, defaultGitCandidate } from "../lib/pipeline-state-plan-approval-core.mjs";
import { NEXT_TRANSITION_KEYS, PUBLICATION_AUTHORIZATION_SCHEMA, PUBLICATION_PROJECTION_SCHEMA, RESULT_BINDING_KEYS, exactObjectKeys, psFacadeOps } from "./pipeline-state-c34-1.mjs";
import { assertContinuityLockOwned, atomicWriteResult, buildFinalEntry, priorCourseArtifactBytes, priorResultBytes, readResultAuthority, replaceSentinel, resultEntryById, sameJson, spliceCourseArtifact, spliceFinalEntry } from "./pipeline-state-c34-2.mjs";

function expectedFinalEntry(request, expectedRevision) {
  const observation = request.observation;
  return buildFinalEntry(
    observation?.identity,
    observation?.final?.resultDigest,
    observation?.final?.outcome,
    request.result?.preResultSha256,
    request.nextTransition,
    expectedRevision + 1,
  );
}

function proposedFinalState(current, request, postResultSha256) {
  const next = structuredClone(current);
  next.revision = current.revision + 1;
  next.authority.result = { path: current.authority.result.path, sha256: postResultSha256 };
  const materialized = replaceSentinel(request.nextTransition, postResultSha256);
  for (const key of NEXT_TRANSITION_KEYS) next[key] = materialized[key];
  next.acknowledgedFinal = {
    identity: structuredClone(request.observation?.identity),
    resultDigest: request.observation?.final?.resultDigest,
    finalOutcome: request.observation?.final?.outcome,
    integratedRevision: next.revision,
  };
  return integrateContinuityFinal(current, {
    expectedRevision: current.revision,
    observation: request.observation,
    next,
  }, current.featureId);
}

function committedFinalStateMatches(current, request, expectedRevision) {
  if (current.revision !== expectedRevision + 1
    || current.authority.result === null
    || current.authority.result.path !== request.result.path
    || current.acknowledgedFinal === null
    || current.acknowledgedFinal.integratedRevision !== current.revision
    || current.acknowledgedFinal.resultDigest !== request.observation?.final?.resultDigest
    || current.acknowledgedFinal.finalOutcome !== request.observation?.final?.outcome
    || !sameJson(current.acknowledgedFinal.identity, request.observation?.identity)
    || current.acknowledgedFinal.identity.authorityDigests.resultSha256 !== request.result.preResultSha256) return false;
  const materialized = replaceSentinel(request.nextTransition, current.authority.result.sha256);
  return [...NEXT_TRANSITION_KEYS].every((key) => sameJson(current[key], materialized[key]));
}

export function runFinalIntegrationTransaction(dir, existing, expectedRevision, request, lock, deps) {
  if (!exactObjectKeys(request, ["observation", "nextTransition", "result"])
    || !exactObjectKeys(request.result, [...RESULT_BINDING_KEYS])
    || !exactObjectKeys(request.nextTransition, [...NEXT_TRANSITION_KEYS])) {
    return { ok: false, code: "PS-CONTINUITY-REQUEST", mutated: false };
  }
  const current = existing.state.continuity;
  if (current === undefined || current.authority.result === null
    || !validateContinuityState(current, existing.state.activeFeature?.id).ok
    || current.authority.result.path !== request.result.path) {
    return { ok: false, code: "PS-CONTINUITY-RESULT-BINDING", mutated: false };
  }
  const resultFile = readResultAuthority(dir, request.result);
  if (!resultFile.ok) return { ok: false, code: resultFile.code, mutated: false };
  const built = expectedFinalEntry(request, expectedRevision);
  if (!built.ok) return { ok: false, code: built.code, mutated: false };

  // Normal path or Result-before-State recovery: the persisted State still owns
  // the old revision and old Result digest.
  if (current.revision === expectedRevision) {
    if (current.authority.result.sha256 !== request.result.preResultSha256) {
      return { ok: false, code: "PS-CONTINUITY-RESULT-DIGEST", mutated: false };
    }
    let preparedBytes;
    let resultAlreadyPrepared = false;
    if (resultFile.sha256 === request.result.preResultSha256) {
      const spliced = spliceFinalEntry(resultFile, built);
      if (!spliced.ok || spliced.duplicate) {
        return { ok: false, code: spliced.ok ? "PS-CONTINUITY-RESULT-CONFLICT" : spliced.code, mutated: false };
      }
      preparedBytes = spliced.bytes;
    } else {
      const prior = priorResultBytes(resultFile);
      const last = resultFile.strict.parsed.finalIntegrations.at(-1);
      const lastRange = resultFile.strict.entryRanges.at(-1);
      const lastRaw = lastRange ? resultFile.json.slice(lastRange.start, lastRange.end) : null;
      if (prior === null || sha256Bytes(prior) !== request.result.preResultSha256
        || lastRaw !== built.raw || canonicalJson(last) !== built.raw) {
        return { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: false };
      }
      preparedBytes = resultFile.bytes;
      resultAlreadyPrepared = true;
    }
    const postResultSha256 = sha256Bytes(preparedBytes);
    const transition = proposedFinalState(current, request, postResultSha256);
    if (!transition.ok || !transition.mutated) {
      return { ok: false, code: transition.code, mutated: resultAlreadyPrepared };
    }
    if (!resultAlreadyPrepared) {
      const prepared = atomicWriteResult(resultFile, preparedBytes, lock, deps);
      if (!prepared.ok) return { ok: false, code: prepared.code, mutated: prepared.committed !== false, committed: prepared.committed };
    }
    /* Node cannot provide an OS-identity/isolation assertion here. Under the
     * contractual single-Coordinator lock, re-check the complete non-symlink
     * component chain and the exact prepared bytes immediately before State CAS.
     * A hostile component swap outside that contract remains explicitly unclaimed. */
    deps.beforeStateWrite?.();
    if (!assertContinuityLockOwned(lock)) {
      return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP", mutated: true, committed: false };
    }
    const preparedProbe = readResultAuthority(dir, request.result);
    if (!preparedProbe.ok
      || preparedProbe.path !== resultFile.path
      || !preparedProbe.bytes.equals(preparedBytes)) {
      return { ok: false, code: preparedProbe.ok ? "PS-CONTINUITY-RESULT-CHANGED" : preparedProbe.code, mutated: true, committed: false };
    }
    const next = { ...existing.state, continuity: transition.state, updatedAt: (deps.now ?? (() => new Date().toISOString()))() };
    const written = psFacadeOps.atomicWriteContinuityState(dir, next, lock, deps);
    if (!written.ok) return { ok: false, code: written.code, mutated: true, committed: written.committed };
    return { ok: true, code: "PS-CONTINUITY-FINAL-COMMITTED", mutated: true, revision: transition.state.revision };
  }

  // State-before-Result reconstruction and exact committed duplicate.  This is
  // admitted only by the old digest in the acknowledgement identity and by an
  // exact hash of the reconstructed post-Result bytes.
  if (!committedFinalStateMatches(current, request, expectedRevision)) {
    return { ok: false, code: "PS-CONTINUITY-STALE", mutated: false };
  }
  const duplicateProbe = integrateContinuityFinal(current, {
    expectedRevision: current.revision,
    observation: request.observation,
    next: current,
  }, current.featureId);
  if (!duplicateProbe.ok || duplicateProbe.code !== "CS-DUPLICATE-FINAL") {
    return { ok: false, code: "PS-CONTINUITY-FINAL-REJECTED", mutated: false };
  }
  if (resultFile.sha256 === current.authority.result.sha256) {
    const matching = resultFile.strict.parsed.finalIntegrations.find((entry) => entry.integrationId === built.entry.integrationId);
    return matching && canonicalJson(matching) === built.raw
      ? { ok: true, code: "PS-CONTINUITY-DUPLICATE-FINAL", mutated: false, revision: current.revision }
      : { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: false };
  }
  if (resultFile.sha256 !== request.result.preResultSha256
    || resultFile.sha256 !== current.acknowledgedFinal.identity.authorityDigests.resultSha256) {
    return { ok: false, code: "PS-CONTINUITY-RESULT-DIGEST", mutated: false };
  }
  const repaired = spliceFinalEntry(resultFile, built);
  if (!repaired.ok || repaired.duplicate || sha256Bytes(repaired.bytes) !== current.authority.result.sha256) {
    return { ok: false, code: repaired.ok ? "PS-CONTINUITY-RESULT-CONFLICT" : repaired.code, mutated: false };
  }
  const writeRepair = atomicWriteResult(resultFile, repaired.bytes, lock, deps);
  if (!writeRepair.ok) return { ok: false, code: writeRepair.code, mutated: writeRepair.committed !== false, committed: writeRepair.committed };
  return { ok: true, code: "PS-CONTINUITY-RESULT-REPAIRED", mutated: true, revision: current.revision };
}

function defaultGitBinding(dir) {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" });
  const tree = spawnSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: dir, encoding: "utf8" });
  if (!isSuccessfulSpawn(head) || !isSuccessfulSpawn(tree)
    || !/^[a-f0-9]{40}$/.test(head.stdout?.trim() ?? "") || !/^[a-f0-9]{40}$/.test(tree.stdout?.trim() ?? "")) {
    return { ok: false };
  }
  return { ok: true, commit: head.stdout.trim(), tree: tree.stdout.trim() };
}

function exactBriefForCurrentState(current, brief, blocker, gitBinding, expectedRevision) {
  let verdict;
  try { verdict = validateCourseDecisionBrief(brief); } catch { return { ok: false }; }
  if (!verdict.ok || !gitBinding.ok || brief.featureId !== current.featureId
    || brief.revision !== expectedRevision + 1
    || brief.commit !== gitBinding.commit || brief.tree !== gitBinding.tree
    || brief.authorityDigests.prd !== current.authority.prd.sha256
    || brief.authorityDigests.spec !== current.authority.spec.sha256
    || blocker?.type !== "course" || blocker.signature !== brief.normalizedFailureSignature
    || blocker.decisionBrief?.decisionBriefId !== brief.briefId
    || blocker.decisionBrief?.decisionBriefSha256 !== verdict.sha256
    || blocker.decisionBrief?.resultPath !== current.authority.result?.path) return { ok: false };
  return { ok: true, sha256: verdict.sha256 };
}

function committedCourseBriefStateMatches(current, request, expectedRevision, postResultSha256, briefSha256) {
  return current.revision === expectedRevision + 1
    && current.authority.result?.path === request.result.path
    && current.authority.result?.sha256 === postResultSha256
    && current.queueHead === null
    && current.decisionTxn === null
    && sameJson(current.blocker, request.blocker)
    && current.blocker?.decisionBrief?.decisionBriefSha256 === briefSha256
    && sameJson(current.resume, request.resume);
}

/* Result-first brief publication.  The Result entry is immutable evidence; the
 * State transition merely projects its ID/digest/path and becomes the CAS point.
 * An interrupted State write is resumed only when the exact post-Result bytes
 * reconstruct to the State's pre-write digest. */
export function runCourseBriefTransaction(dir, existing, expectedRevision, request, lock, deps) {
  if (!exactObjectKeys(request, ["brief", "blocker", "resume", "result"])
    || !exactObjectKeys(request.result, [...RESULT_BINDING_KEYS])) {
    return { ok: false, code: "PS-CONTINUITY-REQUEST", mutated: false };
  }
  const current = existing.state.continuity;
  if (current === undefined || current.authority.result === null
    || !validateContinuityState(current, existing.state.activeFeature?.id).ok
    || current.authority.result.path !== request.result.path) {
    return { ok: false, code: "PS-CONTINUITY-RESULT-BINDING", mutated: false };
  }
  const binding = (deps.gitBinding ?? defaultGitBinding)(dir);
  const briefBinding = exactBriefForCurrentState(current, request.brief, request.blocker, binding, expectedRevision);
  if (!briefBinding.ok) return { ok: false, code: "PS-CONTINUITY-COURSE-BRIEF", mutated: false };
  const resultFile = readResultAuthority(dir, request.result);
  if (!resultFile.ok) return { ok: false, code: resultFile.code, mutated: false };
  const spliced = spliceCourseArtifact(resultFile, "decisionBriefs", request.brief);
  if (!spliced.ok) return { ok: false, code: spliced.code, mutated: false };

  if (current.revision === expectedRevision) {
    if (current.queueHead?.dispatch !== null || current.authority.result.sha256 !== request.result.preResultSha256) {
      return { ok: false, code: "PS-CONTINUITY-COURSE-BRIEF-STALE", mutated: false };
    }
    let preparedBytes;
    let resultAlreadyPrepared = false;
    if (resultFile.sha256 === request.result.preResultSha256) {
      if (spliced.duplicate) return { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: false };
      preparedBytes = spliced.bytes;
    } else {
      const prior = priorCourseArtifactBytes(resultFile, "decisionBriefs", spliced.raw);
      if (!spliced.duplicate || prior === null || sha256Bytes(prior) !== request.result.preResultSha256) {
        return { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: false };
      }
      preparedBytes = resultFile.bytes;
      resultAlreadyPrepared = true;
    }
    const postResultSha256 = sha256Bytes(preparedBytes);
    const transition = recordCourseDecisionBrief(current, {
      expectedRevision,
      result: { path: request.result.path, sha256: postResultSha256 },
      blocker: request.blocker,
      resume: request.resume,
    }, current.featureId);
    if (!transition.ok || !transition.mutated) return { ok: false, code: transition.code, mutated: resultAlreadyPrepared };
    if (!resultAlreadyPrepared) {
      const prepared = atomicWriteResult(resultFile, preparedBytes, lock, deps);
      if (!prepared.ok) return { ok: false, code: prepared.code, mutated: prepared.committed !== false, committed: prepared.committed };
    }
    deps.beforeStateWrite?.();
    if (!assertContinuityLockOwned(lock)) return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP", mutated: true, committed: false };
    const preparedProbe = readResultAuthority(dir, request.result);
    if (!preparedProbe.ok || preparedProbe.path !== resultFile.path || !preparedProbe.bytes.equals(preparedBytes)) {
      return { ok: false, code: preparedProbe.ok ? "PS-CONTINUITY-RESULT-CHANGED" : preparedProbe.code, mutated: true, committed: false };
    }
    const next = { ...existing.state, continuity: transition.state, updatedAt: (deps.now ?? (() => new Date().toISOString()))() };
    const written = psFacadeOps.atomicWriteContinuityState(dir, next, lock, deps);
    if (!written.ok) return { ok: false, code: written.code, mutated: true, committed: written.committed };
    return { ok: true, code: "PS-CONTINUITY-COURSE-BRIEF-COMMITTED", mutated: true, revision: transition.state.revision };
  }

  const postResultSha256 = resultFile.sha256;
  if (!committedCourseBriefStateMatches(current, request, expectedRevision, postResultSha256, briefBinding.sha256)) {
    return { ok: false, code: "PS-CONTINUITY-STALE", mutated: false };
  }
  const persisted = resultFile.decisionBriefs.find(({ briefId }) => briefId === request.brief.briefId);
  try {
    return persisted && canonicalDecisionJson(persisted) === spliced.raw
      ? { ok: true, code: "PS-CONTINUITY-DUPLICATE-COURSE-BRIEF", mutated: false, revision: current.revision }
      : { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: false };
  } catch { return { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: false }; }
}

function decisionTxnForIntent(intent, intentSha256) {
  return {
    idempotencyKey: intent.idempotencyKey,
    briefSha256: intent.briefSha256,
    intentSha256,
    selectedOptionId: intent.optionId,
    preSelectionRevision: intent.expectedRevision,
    selectedRevision: intent.selectedRevision,
    dispatchableRevision: intent.dispatchableRevision,
    phase: "state-applied",
  };
}

function sameDecisionTxn(left, right) {
  return left !== null && right !== null
    && ["idempotencyKey", "briefSha256", "intentSha256", "selectedOptionId", "preSelectionRevision", "selectedRevision", "dispatchableRevision", "phase"]
      .every((key) => left[key] === right[key]);
}

function sameSelectedTransition(current, selectedTransition) {
  return sameJson(current.queueHead, selectedTransition.queueHead)
    && sameJson(current.blocker, selectedTransition.blocker)
    && sameJson(current.resume, selectedTransition.resume);
}

function selectedTransitionMatchesCourseOption(brief, intent, selectedTransition) {
  const option = brief.alternatives.find(({ optionId }) => optionId === intent.optionId);
  if (!option) return false;
  if (option.kind === "stop" || option.kind === "defer") {
    const dispositionDigest = sha256Canonical({
      schema: "pipeline.course-disposition.v1",
      kind: option.kind,
      idempotencyKey: intent.idempotencyKey,
      briefSha256: intent.briefSha256,
      optionId: option.optionId,
      blockerSignature: intent.blockerSignature,
      poEvidenceSha256: intent.poEvidenceSha256,
      preStateSha256: intent.preStateSha256,
      expectedRevision: intent.expectedRevision,
      selectedRevision: intent.selectedRevision,
      dispatchableRevision: intent.dispatchableRevision,
      resumePredicate: option.resumePredicate,
    });
    const retainsBoundBlocker = selectedTransition.queueHead === null
      && selectedTransition.blocker !== null
      && selectedTransition.blocker.type === "course"
      && selectedTransition.blocker.signature === `${option.kind}-${dispositionDigest.slice(0, 32)}`
      && selectedTransition.blocker.decisionBrief?.decisionBriefId === brief.briefId
      && selectedTransition.blocker.decisionBrief?.decisionBriefSha256 === intent.briefSha256;
    if (!retainsBoundBlocker) return false;
    return option.kind === "stop"
      ? selectedTransition.blocker.resumeCondition?.kind === "authority-update"
        && selectedTransition.blocker.resumeCondition?.evidenceSha256 === dispositionDigest
      : selectedTransition.blocker.resumeCondition?.kind === "po-decision"
        && selectedTransition.blocker.resumeCondition?.evidenceSha256 === dispositionDigest;
  }
  return selectedTransition.queueHead !== null
    && selectedTransition.queueHead.dispatch === null
    && selectedTransition.blocker === null
    && option.continuationTransitionSha256 === sha256Canonical(selectedTransition);
}

function resultAfterIntentMatchesPre(resultFile, intent, preResultSha256) {
  const spliced = spliceCourseArtifact(resultFile, "courseDecisionIntents", intent);
  if (!spliced.ok || !spliced.duplicate) return false;
  const prior = priorCourseArtifactBytes(resultFile, "courseDecisionIntents", spliced.raw);
  return prior !== null && sha256Bytes(prior) === preResultSha256;
}

function resultAfterReceiptMatchesIntent(resultFile, receipt, intentResultSha256) {
  const spliced = spliceCourseArtifact(resultFile, "courseDecisionReceipts", receipt);
  if (!spliced.ok || !spliced.duplicate) return false;
  const prior = priorCourseArtifactBytes(resultFile, "courseDecisionReceipts", spliced.raw);
  return prior !== null && sha256Bytes(prior) === intentResultSha256;
}

function persistedSelectionReceipt(resultFile, intentSha256, idempotencyKey) {
  return resultFile.courseDecisionReceipts.find((receipt) => receipt.intentSha256 === intentSha256
    && receipt.idempotencyKey === idempotencyKey && receipt.casOutcome === "applied") ?? null;
}

/* One locked write-ahead selection transaction: immutable intent, state-applied
 * marker, immutable receipt, then marker clear.  Each durable boundary is
 * recovered by its existing idempotency key; no stage derives a new identity. */
export function runCourseSelectionTransaction(dir, existing, expectedRevision, request, lock, deps) {
  if (!exactObjectKeys(request, ["intent", "selectedTransition", "result"])
    || !exactObjectKeys(request.result, [...RESULT_BINDING_KEYS])
    || !exactObjectKeys(request.selectedTransition, ["queueHead", "blocker", "resume"])) {
    return { ok: false, code: "PS-CONTINUITY-REQUEST", mutated: false };
  }
  let current = existing.state.continuity;
  if (current === undefined || current.authority.result === null
    || !validateContinuityState(current, existing.state.activeFeature?.id).ok
    || current.authority.result.path !== request.result.path) {
    return { ok: false, code: "PS-CONTINUITY-RESULT-BINDING", mutated: false };
  }
  let resultFile = readResultAuthority(dir, request.result);
  if (!resultFile.ok) return { ok: false, code: resultFile.code, mutated: false };
  const brief = resultEntryById(resultFile.decisionBriefs, "briefId", request.intent?.briefId);
  if (!brief || brief.briefId !== request.intent.briefId || sha256Canonical(brief) !== request.intent.briefSha256) {
    return { ok: false, code: "PS-CONTINUITY-DECISION-BRIEF", mutated: false };
  }
  let intentVerdict;
  try {
    intentVerdict = validateCourseDecisionIntent(request.intent, {
      briefId: brief.briefId,
      briefSha256: request.intent.briefSha256,
      blockerSignature: request.intent.blockerSignature,
      optionIds: brief.alternatives.map(({ optionId }) => optionId),
    });
  } catch { return { ok: false, code: "PS-CONTINUITY-DECISION-INTENT", mutated: false }; }
  if (!intentVerdict.ok || request.intent.selectedTransitionSha256 !== sha256Canonical(request.selectedTransition)
    || !selectedTransitionMatchesCourseOption(brief, request.intent, request.selectedTransition)) {
    return { ok: false, code: "PS-CONTINUITY-DECISION-INTENT", mutated: false };
  }
  const txn = decisionTxnForIntent(request.intent, intentVerdict.sha256);

  if (current.revision === expectedRevision) {
    let preStateBytes;
    try { preStateBytes = readFileSync(statePath(dir)); } catch { return { ok: false, code: "PS-CONTINUITY-STATE-IO", mutated: false }; }
    if (current.decisionTxn !== null || current.blocker === null || current.blocker.type !== "course"
      || current.blocker.signature !== request.intent.blockerSignature
      || current.blocker.decisionBrief?.decisionBriefId !== brief.briefId
      || current.blocker.decisionBrief?.decisionBriefSha256 !== request.intent.briefSha256
      || brief.revision !== current.revision
      || current.authority.result.sha256 !== request.result.preResultSha256
      || sha256Bytes(preStateBytes) !== request.intent.preStateSha256
      || request.intent.expectedRevision !== expectedRevision) {
      return { ok: false, code: "PS-CONTINUITY-DECISION-STALE", mutated: false };
    }
    const splicedIntent = spliceCourseArtifact(resultFile, "courseDecisionIntents", request.intent);
    if (!splicedIntent.ok) return { ok: false, code: splicedIntent.code, mutated: false };
    let intentBytes;
    let intentAlreadyPrepared = false;
    if (resultFile.sha256 === request.result.preResultSha256) {
      if (splicedIntent.duplicate) return { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: false };
      intentBytes = splicedIntent.bytes;
    } else {
      const prior = priorCourseArtifactBytes(resultFile, "courseDecisionIntents", splicedIntent.raw);
      if (!splicedIntent.duplicate || prior === null || sha256Bytes(prior) !== request.result.preResultSha256) {
        return { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: false };
      }
      intentBytes = resultFile.bytes;
      intentAlreadyPrepared = true;
    }
    const intentResultSha256 = sha256Bytes(intentBytes);
    const selected = applyCourseDecisionIntent(current, {
      expectedRevision,
      result: { path: request.result.path, sha256: intentResultSha256 },
      decisionTxn: txn,
      ...request.selectedTransition,
    }, current.featureId);
    if (!selected.ok || !selected.mutated) return { ok: false, code: selected.code, mutated: intentAlreadyPrepared };
    if (!intentAlreadyPrepared) {
      const prepared = atomicWriteResult(resultFile, intentBytes, lock, deps);
      if (!prepared.ok) return { ok: false, code: prepared.code, mutated: prepared.committed !== false, committed: prepared.committed };
    }
    if (!assertContinuityLockOwned(lock)) return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP", mutated: true, committed: false };
    const intentProbe = readResultAuthority(dir, request.result);
    if (!intentProbe.ok || !intentProbe.bytes.equals(intentBytes)) {
      return { ok: false, code: intentProbe.ok ? "PS-CONTINUITY-RESULT-CHANGED" : intentProbe.code, mutated: true, committed: false };
    }
    const selectedRoot = { ...existing.state, continuity: selected.state, updatedAt: (deps.now ?? (() => new Date().toISOString()))() };
    const selectedBytes = Buffer.from(JSON.stringify(selectedRoot, null, 2) + "\n", "utf8");
    const stateWrite = psFacadeOps.atomicWriteContinuityState(dir, selectedRoot, lock, deps);
    if (!stateWrite.ok) return { ok: false, code: stateWrite.code, mutated: true, committed: stateWrite.committed };
    current = selected.state;
    resultFile = intentProbe;
    if (!readFileSync(statePath(dir)).equals(selectedBytes)) {
      return { ok: false, code: "PS-CONTINUITY-STATE-CHANGED", mutated: true, committed: false };
    }
  }

  if (current.revision === request.intent.selectedRevision) {
    let selectedStateBytes;
    try { selectedStateBytes = readFileSync(statePath(dir)); } catch { return { ok: false, code: "PS-CONTINUITY-STATE-IO", mutated: true }; }
    if (!sameDecisionTxn(current.decisionTxn, txn)
      || !sameSelectedTransition(current, request.selectedTransition)
      || sha256Bytes(selectedStateBytes) === request.intent.preStateSha256) {
      return { ok: false, code: "PS-CONTINUITY-DECISION-CONFLICT", mutated: true };
    }
    const receipt = {
      schema: "pipeline.course-decision-receipt.v1",
      idempotencyKey: request.intent.idempotencyKey,
      intentSha256: intentVerdict.sha256,
      briefSha256: request.intent.briefSha256,
      blockerSignature: request.intent.blockerSignature,
      optionId: request.intent.optionId,
      preStateSha256: request.intent.preStateSha256,
      postStateSha256: sha256Bytes(selectedStateBytes),
      preRevision: request.intent.expectedRevision,
      postRevision: request.intent.selectedRevision,
      casOutcome: "applied",
    };
    let receiptVerdict;
    try { receiptVerdict = validateCourseDecisionReceipt(receipt, request.intent); } catch { return { ok: false, code: "PS-CONTINUITY-DECISION-RECEIPT", mutated: true }; }
    if (!receiptVerdict.ok) return { ok: false, code: "PS-CONTINUITY-DECISION-RECEIPT", mutated: true };
    const splicedReceipt = spliceCourseArtifact(resultFile, "courseDecisionReceipts", receipt);
    if (!splicedReceipt.ok) return { ok: false, code: splicedReceipt.code, mutated: true };
    let receiptBytes;
    if (resultFile.sha256 === current.authority.result.sha256) {
      if (!resultAfterIntentMatchesPre(resultFile, request.intent, request.result.preResultSha256)
        || splicedReceipt.duplicate) return { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: true };
      receiptBytes = splicedReceipt.bytes;
      const receiptWrite = atomicWriteResult(resultFile, receiptBytes, lock, deps);
      if (!receiptWrite.ok) return { ok: false, code: receiptWrite.code, mutated: receiptWrite.committed !== false, committed: receiptWrite.committed };
    } else {
      if (!resultAfterReceiptMatchesIntent(resultFile, receipt, current.authority.result.sha256)) {
        return { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: true };
      }
      receiptBytes = resultFile.bytes;
    }
    const receiptResultSha256 = sha256Bytes(receiptBytes);
    if (!assertContinuityLockOwned(lock)) return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP", mutated: true, committed: false };
    const receiptProbe = readResultAuthority(dir, request.result);
    if (!receiptProbe.ok || !receiptProbe.bytes.equals(receiptBytes)) {
      return { ok: false, code: receiptProbe.ok ? "PS-CONTINUITY-RESULT-CHANGED" : receiptProbe.code, mutated: true, committed: false };
    }
    const cleared = clearCourseDecisionReceipt(current, {
      expectedRevision: current.revision,
      result: { path: request.result.path, sha256: receiptResultSha256 },
      receipt: {
        idempotencyKey: receipt.idempotencyKey,
        briefSha256: receipt.briefSha256,
        intentSha256: receipt.intentSha256,
        selectedOptionId: receipt.optionId,
        receiptSha256: receiptVerdict.sha256,
        selectedRevision: receipt.postRevision,
        dispatchableRevision: request.intent.dispatchableRevision,
      },
    }, current.featureId);
    if (!cleared.ok || !cleared.mutated) return { ok: false, code: cleared.code, mutated: true };
    const clearedRoot = { ...existing.state, continuity: cleared.state, updatedAt: (deps.now ?? (() => new Date().toISOString()))() };
    const clearWrite = psFacadeOps.atomicWriteContinuityState(dir, clearedRoot, lock, deps);
    if (!clearWrite.ok) return { ok: false, code: clearWrite.code, mutated: true, committed: clearWrite.committed };
    return { ok: true, code: "PS-CONTINUITY-COURSE-SELECTION-COMMITTED", mutated: true, revision: cleared.state.revision };
  }

  if (current.revision === request.intent.dispatchableRevision && current.decisionTxn === null
    && current.authority.result.sha256 === resultFile.sha256
    && sameSelectedTransition(current, request.selectedTransition)) {
    const receipt = persistedSelectionReceipt(resultFile, intentVerdict.sha256, request.intent.idempotencyKey);
    return receipt && receipt.briefSha256 === request.intent.briefSha256 && receipt.optionId === request.intent.optionId
      ? { ok: true, code: "PS-CONTINUITY-DUPLICATE-COURSE-SELECTION", mutated: false, revision: current.revision }
      : { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT", mutated: false };
  }
  return { ok: false, code: "PS-CONTINUITY-STALE", mutated: false };
}

export function continuityTransition(sub, base, expectedRevision, request) {
  const featureId = base.activeFeature?.id;
  if (typeof featureId !== "string" || featureId.trim() === "") return { ok: false, code: "PS-CONTINUITY-NO-ACTIVE-FEATURE" };
  if (sub === "continuity-init") {
    const isInitialDesign = base.continuity !== undefined
      && base.continuity.revision === 0
      && base.activeFeature?.phase === "design"
      && base.planApproved === false
      && base.planSubmission === undefined;
    if (expectedRevision !== "absent" || (base.continuity !== undefined && !isInitialDesign)) return { ok: false, code: "PS-CONTINUITY-STALE" };
    const valid = validateContinuityState(request, featureId);
    return valid.ok && request.revision === 0
      ? { ok: true, code: "PS-CONTINUITY-INITIALIZED", state: structuredClone(request), mutated: true }
      : { ok: false, code: valid.ok ? "PS-CONTINUITY-REVISION" : valid.code };
  }
  if (base.continuity === undefined) return { ok: false, code: "PS-CONTINUITY-ABSENT" };
  if (expectedRevision === "absent") return { ok: false, code: "PS-CONTINUITY-REVISION" };
  if (sub === "continuity-cas") {
    return compareAndSwapContinuity(base.continuity, { expectedRevision, next: request }, featureId);
  }
  if (sub === "continuity-apply-native") {
    if (!exactObjectKeys(request, ["next"])) return { ok: false, code: "PS-CONTINUITY-REQUEST" };
    // Native-goal evidence is controller-produced and may be installed only
    // through this dedicated transition.  The generic CAS deliberately keeps
    // nativeContinuation protected from every other State mutation.
    return applyRunnerNativeContinuation(base.continuity, { expectedRevision, next: request.next }, featureId);
  }
  if (sub === "continuity-integrate-final") {
    if (!exactObjectKeys(request, ["observation", "next"])) return { ok: false, code: "PS-CONTINUITY-REQUEST" };
    return integrateContinuityFinal(base.continuity, { expectedRevision, observation: request.observation, next: request.next }, featureId);
  }
  if (sub === "continuity-dispose-failure") {
    if (!exactObjectKeys(request, ["evidence", "evidenceSha256"])) return { ok: false, code: "PS-CONTINUITY-REQUEST" };
    return applyContinuityFailureDisposition(base.continuity, { expectedRevision, ...request }, featureId);
  }
  if (sub === "continuity-apply-decision") {
    if (!exactObjectKeys(request, ["decisionTxn", "queueHead", "blocker", "resume"])) return { ok: false, code: "PS-CONTINUITY-REQUEST" };
    return applyDecisionSelection(base.continuity, { expectedRevision, ...request }, featureId);
  }
  if (!exactObjectKeys(request, ["receipt"])) return { ok: false, code: "PS-CONTINUITY-REQUEST" };
  return clearDecisionSelection(base.continuity, { expectedRevision, receipt: request.receipt }, featureId);
}

const LIFECYCLE_EVENT_FLAGS = ["lifecycle-event-out", "parent-orchestration-id", "worker-id", "correlation-id"];

/* PHX L-AC-01. A dispatch admission is a material lifecycle event, and this CAS
 * is the only transaction that installs a `queueHead.dispatch`. So the event is
 * produced HERE, from the exact continuity state about to be committed, rather
 * than reconstructed later from a log that would have to guess which revision
 * admitted which dispatch.
 *
 * It is opt-in for one honest reason: worker and correlation identity do not
 * exist in the continuity state at all -- they live in the coordinator that
 * dispatched the worker -- and the lifecycle schema requires both. Without them
 * no truthful event can be built, so an operator that cannot supply them keeps
 * this command's previous behaviour byte for byte. Asking for the event on a
 * transition that admits no dispatch is a refusal, not a silent no-op.
 *
 * Planning happens BEFORE the state write (a refusal here costs zero mutation);
 * only the file write happens after, once the admission it describes is durable.
 */
export function planDispatchLifecycleEvent(sub, dir, previous, next, flags, deps) {
  const requested = LIFECYCLE_EVENT_FLAGS.filter((flag) => !isBlank(flags[flag]));
  if (requested.length === 0) return { ok: true, planned: null };
  if (sub !== "continuity-cas") return { ok: false, code: "PS-LIFECYCLE-EVENT-SCOPE" };
  if (requested.length !== LIFECYCLE_EVENT_FLAGS.length) return { ok: false, code: "PS-LIFECYCLE-EVENT-ARGUMENTS" };
  const before = previous?.queueHead?.dispatch ?? null;
  const dispatch = next?.queueHead?.dispatch ?? null;
  if (dispatch === null || before !== null) return { ok: false, code: "PS-LIFECYCLE-EVENT-NO-ADMISSION" };
  const target = boundLifecycleEventTarget(dir, flags["lifecycle-event-out"]);
  if (!target.ok) return target;
  const candidate = (deps.gitCandidate ?? defaultGitCandidate)(dir);
  if (!candidate.ok) return { ok: false, code: "PS-LIFECYCLE-EVENT-CANDIDATE" };
  try {
    const exchange = createControlExecutionExchange({
      continuityState: next,
      // At admission the worker has produced nothing yet: base and candidate are
      // the same observed tree. Claiming a distinct candidate here would assert a
      // commit that does not exist.
      gitBinding: { baseCommit: candidate.commit, candidateCommit: candidate.commit, candidateTree: candidate.tree },
      orchestrationAssignment: {
        parentOrchestrationId: flags["parent-orchestration-id"],
        workerId: flags["worker-id"],
        correlationId: flags["correlation-id"],
      },
      invalidation: { state: "valid", reasonCode: null, supersededByQueueRevision: null },
      event: {
        class: "admission",
        status: "admitted",
        observedAt: (deps.now ?? (() => new Date().toISOString()))(),
        // The evidence is the committed state itself, digested canonically.
        evidenceSha256: sha256Bytes(canonicalDecisionJson(next)),
      },
      extensions: {},
    });
    return { ok: true, planned: { path: target.path, event: buildLifecycleDispatchEvent({ exchange }) } };
  } catch {
    return { ok: false, code: "PS-LIFECYCLE-EVENT-PROJECTION" };
  }
}

/* The continuity acknowledgement vocabulary (`FINAL_OUTCOMES` in
 * `continuity-host-adapter.mjs`) has exactly two members, and both name a
 * status of the exchange's `terminal` class. The class's other three
 * (`cancelled`, `unknown`, `unavailable`) are deliberately unreachable from
 * here: no continuity transition can observe them today, and mapping something
 * onto them would fabricate an outcome the state machine never saw. */
const LIFECYCLE_TERMINAL_STATUS = Object.freeze({ succeeded: "succeeded", failed: "failed" });

/* PHX L-AC-01 (status kind). The mirror of the admission above: this transaction
 * is the only one that acknowledges a delivered final for the dispatch currently
 * at the queue head, so the terminal event is produced HERE, from the exact
 * dispatch identity that is about to stop being current.
 *
 * The exchange is built from the state BEFORE the transition, deliberately. The
 * post-transition state either carries no dispatch at all (the exchange shape
 * refuses that) or already carries the next one, so projecting from it would
 * attribute one worker's outcome to another. The identity is not taken on trust
 * either: it must be the exact identity the observation reports, which is the
 * same equality `continuity-host-adapter.mjs` enforces downstream before any
 * integration is admitted.
 *
 * Opt-in for the same honest reason as the admission event: worker and
 * correlation identity live in the coordinator, not in the continuity state.
 *
 * Planning happens BEFORE the Result and State writes; the event file is written
 * only after the transaction reports the terminal state itself as committed. A
 * replay, a duplicate final or a Result-only repair therefore emits nothing --
 * and, because a lifecycle event is append-only evidence whose target is refused
 * if it already exists, asking for the event again on such a retry is refused by
 * name rather than silently skipped. Retries that only repair the Result are run
 * without these flags. */
export function planStatusLifecycleEvent(sub, dir, previous, request, flags, deps) {
  const requested = LIFECYCLE_EVENT_FLAGS.filter((flag) => !isBlank(flags[flag]));
  if (requested.length === 0) return { ok: true, planned: null };
  if (sub !== "continuity-integrate-final") return { ok: false, code: "PS-LIFECYCLE-EVENT-SCOPE" };
  if (requested.length !== LIFECYCLE_EVENT_FLAGS.length) return { ok: false, code: "PS-LIFECYCLE-EVENT-ARGUMENTS" };
  const dispatch = previous?.queueHead?.dispatch ?? null;
  const identity = request?.observation?.identity ?? null;
  const status = LIFECYCLE_TERMINAL_STATUS[request?.observation?.final?.outcome];
  if (dispatch === null || identity === null || status === undefined
    || canonicalJson(identity) !== canonicalJson(dispatch)) {
    return { ok: false, code: "PS-LIFECYCLE-EVENT-NO-TERMINAL" };
  }
  const target = boundLifecycleEventTarget(dir, flags["lifecycle-event-out"]);
  if (!target.ok) return target;
  const candidate = (deps.gitCandidate ?? defaultGitCandidate)(dir);
  if (!candidate.ok) return { ok: false, code: "PS-LIFECYCLE-EVENT-CANDIDATE" };
  try {
    const exchange = createControlExecutionExchange({
      continuityState: previous,
      // The State writer observes exactly one tree -- its own repository at
      // integration time. It has no separate knowledge of the worker's output
      // commit, so both bindings name the tree that was actually observed rather
      // than asserting a candidate commit nobody here has seen.
      gitBinding: { baseCommit: candidate.commit, candidateCommit: candidate.commit, candidateTree: candidate.tree },
      orchestrationAssignment: {
        parentOrchestrationId: flags["parent-orchestration-id"],
        workerId: flags["worker-id"],
        correlationId: flags["correlation-id"],
      },
      invalidation: { state: "valid", reasonCode: null, supersededByQueueRevision: null },
      event: {
        class: "terminal",
        status,
        observedAt: (deps.now ?? (() => new Date().toISOString()))(),
        // The evidence is the delivered final's own canonical digest, the same
        // digest the acknowledgement is about to bind into the state.
        evidenceSha256: request.observation.final.resultDigest,
      },
      extensions: {},
    });
    return { ok: true, planned: { path: target.path, event: buildLifecycleStatusEvent({ exchange }) } };
  } catch {
    return { ok: false, code: "PS-LIFECYCLE-EVENT-PROJECTION" };
  }
}

/* A lifecycle event is append-only evidence: an existing path is refused, never
 * overwritten, and the target may not leave the repository root. */
function boundLifecycleEventTarget(dir, relativePath) {
  if (isAbsolute(relativePath)) return { ok: false, code: "PS-LIFECYCLE-EVENT-PATH" };
  let root;
  try { root = realpathSync(resolve(dir)); } catch { return { ok: false, code: "PS-LIFECYCLE-EVENT-PATH" }; }
  const path = resolve(root, relativePath);
  if (!path.startsWith(`${root}${sep}`) || relative(root, path).startsWith(`..${sep}`)) return { ok: false, code: "PS-LIFECYCLE-EVENT-PATH" };
  try { lstatSync(path); return { ok: false, code: "PS-LIFECYCLE-EVENT-EXISTS" }; } catch { /* absent is the only admissible state */ }
  return { ok: true, path };
}

export function writeLifecycleEventFile(planned) {
  let fd;
  try {
    mkdirSync(dirname(planned.path), { recursive: true });
    fd = openSync(planned.path, "wx", 0o600);
    writeSync(fd, `${JSON.stringify(planned.event, null, 2)}\n`);
    fsyncSync(fd);
    return { ok: true };
  } catch {
    return { ok: false, code: "PS-LIFECYCLE-EVENT-WRITE" };
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* the write result already decided the outcome */ } }
  }
}

function emptyPublicationProjection() {
  return {
    schema: PUBLICATION_PROJECTION_SCHEMA,
    channels: { private: null, "neutral-public": null },
    authorizedPushes: [],
  };
}

export function publicationIdIsSafe(value) {
  return typeof value === "string" && /^[A-Za-z0-9._:@/-]{1,200}$/.test(value) && !value.split("/").includes("..");
}

function publicationAuthorization(value) {
  return {
    schema: PUBLICATION_AUTHORIZATION_SCHEMA,
    channel: value.channel,
    transactionId: value.transactionId,
    revision: value.revision,
    stateDigest: publicationDigest(value),
    command: [...value.pushIntent.command],
    authorization: {
      approvalId: value.approval.id,
      consumedAt: value.approval.consumedAt,
      tupleDigest: value.approval.tupleDigest,
    },
    status: "push-authorized",
  };
}

export function validPublicationProjection(value) {
  if (!exactObjectKeys(value, ["schema", "channels", "authorizedPushes"])
    || value.schema !== PUBLICATION_PROJECTION_SCHEMA
    || !exactObjectKeys(value.channels, ["private", "neutral-public"])
    || !Array.isArray(value.authorizedPushes)) return false;
  for (const channel of ["private", "neutral-public"]) {
    const ref = value.channels[channel];
    if (ref === null) continue;
    if (!exactObjectKeys(ref, ["schema", "transactionId", "channel", "phase", "candidateOid", "candidateTree", "destinationRef", "projectionRawSha256", "publicationStateSha256", "receiptDigest"])
      || ref.schema !== PUBLICATION_AUTHORITY_REFERENCE_SCHEMA || ref.channel !== channel
      || !publicationIdIsSafe(ref.transactionId) || !SHA256_RE.test(ref.projectionRawSha256 ?? "")
      || !SHA256_RE.test(ref.publicationStateSha256 ?? "") || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(ref.candidateOid ?? "")
      || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(ref.candidateTree ?? "")
      || typeof ref.destinationRef !== "string" || (ref.receiptDigest !== null && !SHA256_RE.test(ref.receiptDigest ?? ""))) return false;
  }
  return value.authorizedPushes.every((entry) => {
    const ref = value.channels[entry?.channel];
    return exactObjectKeys(entry, ["schema", "channel", "transactionId", "revision", "stateDigest", "command", "authorization", "status"])
      && entry.schema === PUBLICATION_AUTHORIZATION_SCHEMA && ["private", "neutral-public"].includes(entry.channel)
      && publicationIdIsSafe(entry.transactionId) && Number.isInteger(entry.revision) && entry.revision >= 0
      && SHA256_RE.test(entry.stateDigest ?? "") && Array.isArray(entry.command) && entry.status === "push-authorized"
      && ref !== null && ref !== undefined && ref.transactionId === entry.transactionId && ref.publicationStateSha256 === entry.stateDigest
      && entry.command.length === 5 && entry.command[0] === "git" && entry.command[1] === "push" && entry.command[2] === "--porcelain"
      && typeof entry.command[3] === "string" && entry.command[3] !== "" && entry.command[4] === `${ref.candidateOid}:${ref.destinationRef}`
      && exactObjectKeys(entry.authorization, ["approvalId", "consumedAt", "tupleDigest"])
      && publicationIdIsSafe(entry.authorization.approvalId) && Number.isSafeInteger(entry.authorization.consumedAt)
      && SHA256_RE.test(entry.authorization.tupleDigest ?? "");
  });
}

export function projectPublication(base, authority) {
  const value = authority.record.publication;
  const prior = base.publication;
  if (prior !== undefined && !validPublicationProjection(prior)) throw new Error("publication State projection invalid");
  const projection = prior === undefined ? emptyPublicationProjection() : structuredClone(prior);
  if (!Object.prototype.hasOwnProperty.call(projection.channels, value.channel)) throw new Error("publication channel projection invalid");
  if (projection.authorizedPushes.some((entry) => entry?.channel === value.channel && entry?.transactionId !== value.transactionId)) {
    throw new Error("publication channel has an unconsumed authorization");
  }
  projection.channels[value.channel] = authority.reference;
  projection.authorizedPushes = projection.authorizedPushes.filter((entry) => entry?.transactionId !== value.transactionId);
  if (authority.record.status === "active" && value.phase === "push-authorized") projection.authorizedPushes.push(publicationAuthorization(value));
  return projection;
}

export function parsePublicationExpected(value) {
  if (value === "absent") return { ok: true, value: "absent" };
  return Number.isInteger(value) && value >= 0 ? { ok: true, value } : { ok: false };
}

/**
 * C19-G1 (AC-140): the exact `authorize-critical` line for a kind whose proof is missing, built by the plugin
 * (`prepareAuthorizeCriticalLine`) with the subject digest computed from the prepared subject, so the agent relays it
 * verbatim instead of hand-assembling it. Returns the stderr line, or null when it cannot be built; never signs.
 */
export function authorizeCriticalLineMessage(dir, base, kind, candidate, subject, deps = {}) {
  try {
    const featureId = base?.activeFeature?.id;
    const plan = base?.activeFeature?.planPath;
    if (typeof featureId !== "string" || featureId === "" || typeof plan !== "string" || plan === "") return null;
    const spec = `${dirname(plan).split(sep).join("/")}/spec.md`;
    const expiresAt = new Date((Date.parse((deps.now ?? (() => new Date().toISOString()))()) || Date.now()) + 3 * 3_600_000).toISOString();
    const prepared = prepareAuthorizeCriticalLine({ kind, candidate, subject, repoRoot: realpathSync(resolve(dir)), featureId, plan, spec, expiresAt });
    return `${prepared.signaturePurpose ? `${prepared.signaturePurpose.text} ` : ""}Signing line for the PO (plugin-built, relay verbatim; --subject-sha256 ${prepared.subjectSha256} is computed from the prepared ${kind} subject): ${prepared.command}`;
  } catch { return null; }
}

/** ADR-0055: one shared implementation, so the push guard reads the same policy. */
export const criticalHumanProofPolicy = (dir) => readCriticalHumanProofPolicy(dir);

// A signed push, and since C21C the acknowledgement of a caller-authored Critic, are the
// critical-proof routes whose consumption reads the *public* request/proof/authority the
// human command mirrored into this repository's scratch/ directory.  The agent must not
// need the PO's private external key directory merely to consume that proof, and the PO
// reports nothing back.  This reader admits only that exact four-name mirror of the one
// kind, rejects symlinks and hard links, and pins its authority to this repository's
// private key-directory pointer before cryptographic verification.  It is therefore not
// a general in-repository-proof escape hatch, and every other kind remains external-only.
export const LOCAL_MIRROR_PROOF_KINDS = new Set(["push", "accept-residual-critic-findings", CRITIC_ACKNOWLEDGEMENT_KIND, SPEC_ADDENDUM_KIND, GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, VERIFY_REPLACEMENT_KIND]);
