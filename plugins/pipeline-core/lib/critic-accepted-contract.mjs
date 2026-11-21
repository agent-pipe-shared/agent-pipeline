// SPDX-License-Identifier: SUL-1.0
/** Retained accepted sources. Chat is methodological attribution, never identity proof. */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { isSuccessfulSpawn } from './successful-spawn.mjs';
import { readAcceptedDeliveryContract } from './pipeline-state-accepted-contract-core.mjs';
import { canonical, verifyPoApprovalProof } from './po-approval-proof.mjs';
import { verifyAgainstTrustAnchors } from './critical-human-proof-policy.mjs';
import { createDesignApprovalRequest, verifyDesignApprovalRequest } from './design-approval-binding.mjs';
import { validPlanSubmission, validCurrentPlanApproval, sha256CanonicalJson } from './plan-spec-state-v2.mjs';
import { SHA, eq, isCriterionId, own, parseAcceptedCriticCriterion } from "./critic-accepted-contract-core.mjs";
export { ACCEPTED_DELIVERY_CONTRACT_REFERENCE_SCHEMA, ACCEPTED_DELIVERY_CONTRACT_SCHEMA, CRITERION_ID, CRITERION_ID_MAX_LENGTH, CRITERION_ID_RULE, CRITERION_ID_SOURCE, SUPPORTED_CRITERION_SHAPES, commitAcceptedContractCapture, createAcceptedDeliveryContractEnvelope, inspectSpecCriterionRows, isCriterionId, parseAcceptedCriticCriterion, prepareAcceptedContractCapture, scanAcceptedCriterionRows, verifyAcceptedDeliveryContract } from "./critic-accepted-contract-core.mjs";

/** Read-only bridge from actual original acceptance to its bounded criterion bytes. */
export function readAcceptedCriticCriterion(input) {
  let locator = null, criterion = null;
  const fail = (code, status = ['CAC-SOURCE-UNAVAILABLE','CAC-ENVELOPE-UNAVAILABLE','CAC-CRITERION-UNSUPPORTED','CAC-CRITERION-NOT-EXPLICIT'].includes(code) ? 'unavailable' : 'refused') => ({ok:false,status,code,locator,criterion});
  try {
    const value = input?.criterionLocator;
    if (!own(input,['repoRoot','featureId','envelopePath','criterionLocator'])
      || typeof input.repoRoot !== 'string' || !input.repoRoot
      || typeof input.featureId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(input.featureId)
      || typeof input.envelopePath !== 'string'
      || !own(value,['schema','sourcePath','sourceSha256','criterionId','startByte','endByte','excerptSha256'])
      || value.schema !== 'pipeline.critic-criterion-locator.v1'
      || typeof value.sourcePath !== 'string' || !/^specs\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/[A-Za-z0-9_./-]+$/u.test(value.sourcePath)
      || value.sourcePath.split('/').some(part=>part === '.' || part === '..' || part === '')
      || typeof value.sourceSha256 !== 'string' || !SHA.test(value.sourceSha256)
      || typeof value.excerptSha256 !== 'string' || !SHA.test(value.excerptSha256)
      || !isCriterionId(value.criterionId)
      || !Number.isSafeInteger(value.startByte) || !Number.isSafeInteger(value.endByte)
      || value.startByte < 0 || value.endByte <= value.startByte || value.endByte > 1048576
      || value.endByte-value.startByte > 4096) return fail('CAC-CRITERION-BINDING');
    locator = structuredClone(value);
    const verified = readAcceptedDeliveryContract({dir:input.repoRoot,envelopePath:input.envelopePath});
    if (!verified.ok) return fail(verified.code);
    if (verified.featureId !== input.featureId) return fail('CAC-CRITERION-BINDING');
    const root = realpathSync(resolve(input.repoRoot));
    const physical = path => {
      let target = root;
      for (const part of path.split('/')) {
        target = join(target,part);
        const observed = lstatSync(target);
        if (observed.isSymbolicLink() || realpathSync(target) !== target) throw Error('unsafe physical component');
      }
      const observed = lstatSync(target);
      if (!observed.isFile() || observed.nlink !== 1 || observed.size > 1048576) throw Error('unsafe physical file');
      return {bytes:readFileSync(target),gitMode:(observed.mode & 0o111) === 0 ? '100644' : '100755'};
    };
    const raw = physical(input.envelopePath).bytes;
    if (createHash('sha256').update(raw).digest('hex') !== verified.envelopeSha256) return fail('CAC-ENVELOPE-UNAVAILABLE');
    const envelope = JSON.parse(raw.toString('utf8'));
    if (canonical(envelope) !== raw.toString('utf8')) return fail('CAC-ENVELOPE-UNAVAILABLE');
    const sources = envelope.request.binding.sources;
    const sourceBindings = [{...sources.prd,role:'prd'},{...sources.spec,role:'spec'},...sources.companions.map(entry=>({...entry,role:'companion'}))];
    const bound = sourceBindings.find(entry=>entry.path === locator.sourcePath);
    // Candidate 29 (Glossover K-25): the locator must name one of the signed bindings; inside specs/<featureId>/ as
    // before, or the approved PRD/Spec at its approved path (the 28e package exception), never a companion elsewhere.
    if (!bound || bound.sha256 !== locator.sourceSha256
      || (!bound.path.startsWith(`specs/${input.featureId}/`) && bound.role !== 'prd' && bound.role !== 'spec')) return fail('CAC-CRITERION-BINDING');
    const invoke = argv => {
      const result = spawnSync('git',argv,{cwd:root,maxBuffer:2097152});
      if (!isSuccessfulSpawn(result) || !Buffer.isBuffer(result.stdout)) throw Error('original Git observation unavailable');
      return result.stdout;
    };
    const listed = invoke(['ls-tree','-z',verified.candidate.commit,'--',bound.path]).toString('utf8');
    const record = listed.match(/^(100644|100755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t([^\0]+)\0$/u);
    if (!record || record[3] !== bound.path) return fail('CAC-SOURCE-UNAVAILABLE');
    const bytes = invoke(['show',`${verified.candidate.commit}:${bound.path}`]);
    if (bytes.length < 1 || bytes.length > 1048576) return fail('CAC-SOURCE-UNAVAILABLE');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const blobOid = createHash(record[2].length === 64 ? 'sha256' : 'sha1').update(Buffer.from(`blob ${bytes.length}\0`)).update(bytes).digest('hex');
    if (sha256 !== bound.sha256 || blobOid !== record[2]) return fail('CAC-SOURCE-BINDING-MISMATCH');
    const current = physical(bound.path);
    if (!current.bytes.equals(bytes) || current.gitMode !== record[1]) return fail('CAC-SOURCE-BINDING-MISMATCH');
    criterion = parseAcceptedCriticCriterion({sourceBytes:bytes,locator,packageContext:{featureId:input.featureId,sourceBindings}});
    if (criterion.status !== 'explicit-actual-independent-pass') return fail(criterion.code);
    const reread = readAcceptedDeliveryContract({dir:root,envelopePath:input.envelopePath});
    if (!reread.ok) return fail(reread.code);
    if (!eq(reread,verified) || !physical(input.envelopePath).bytes.equals(raw)
      || !physical(bound.path).bytes.equals(bytes)) return fail('CAC-SOURCE-BINDING-MISMATCH');
    const acceptanceKeys = ['authorityBasis','cryptographicallyAuthenticated','envelopeSha256','submissionSha256','bindingSha256','intentSha256','featureId','manifestPath','candidate'];
    return {ok:true,acceptance:Object.fromEntries(acceptanceKeys.map(key=>[key,structuredClone(verified[key])])),criterion,
      source:{path:bound.path,sha256,blobOid,gitMode:record[1]},locator};
  } catch { return fail('CAC-SOURCE-UNAVAILABLE'); }
}
