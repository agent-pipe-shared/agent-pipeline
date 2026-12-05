// SPDX-License-Identifier: SUL-1.0
// Genuine synthetic Source METHOD; no real human approval or native-host claim.
import assert from 'node:assert/strict';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import * as fxt from './architecture-prospective-materialization.fixture.mjs';
import {inspectArchitectureDesign, inspectArchitectureMaterializationTargets, publishArchitectureDesignTargets} from './architecture-design.mjs';
import {prepareApprovedArchitectureMaterialization, readEffectiveDesignArchitectureAuthority} from './design-decision-bindings.mjs';
import {acquireContinuityLock, releaseContinuityLock} from '../scripts/pipeline-state.mjs';
import {registerTestCaseCompletion} from './test-case-completion.mjs';
import {materializedDraftPath} from './architecture-prospective-materialization.mjs';
const cases=[];
const test=(id,name,run)=>cases.push({id,name,run});
const noOutputs=f=>f.outputPaths.every(path=>!existsSync(join(f.dir,path)));
// W3-P2: a fixture that is approved already holds the chosen ADR outputs (approve-plan publishes them); "unchanged" is the measure after a refused materialization.
const outputsOf=f=>f.outputPaths.map(path=>fxt.bytes(f,path));
const block=f=>'\n```pipeline-design-decision-bindings\n'+JSON.stringify(f.descriptor)+'\n```\n';
// QG-04 restatement (C76 FV-B): materialize-architecture now moves the signed draft pair of a materialized decision byte for byte into docs/adr/materialized (C75 V10, moveMaterializedDrafts);
// the signed bytes must still be the same, so a companion that left its physical path is read at materializedDraftPath(path). The measure (unchanged signed bytes) is not weakened.
const signedBytes=(f,path)=>fxt.bytes(f,existsSync(join(f.dir,path))?path:materializedDraftPath(path));
const append=(f,path,text)=>fxt.write(f,path,Buffer.concat([fxt.bytes(f,path),Buffer.from(text)]));

test('SSD001','one genuinely signed Spec descriptor requires exact prospective ADR materialization via canonical state writer',()=>{
  const f=fxt.makeAggregateFixture({descriptorCarrier:'spec'}), row=f.prospectiveManifest.decisions[0];
  const signed=[fxt.PLAN,fxt.SPEC,...f.request.binding.sources.companions.map(ref=>ref.path)];
  const before=signed.map(path=>signedBytes(f,path));
  assert.equal(fxt.state(f).planApproval.schema,'pipeline.plan-approval.v9');
  assert.equal(inspectArchitectureDesign(f.dir).status,'materialization-required');
  const approved=fxt.owned(f);assert.equal(approved.approvalBasis.intentSha256,f.request.approvalIntent.sha256);
  const prepared=prepareApprovedArchitectureMaterialization(approved.handle);assert(prepared.ok&&prepared.required);
  fxt.must(f,['materialize-architecture']);
  for (const target of prepared.inventoryTargets) assert.deepEqual(fxt.bytes(f,target.path),Buffer.from(target.bytes));
  assert.equal(fxt.json(f,row.outputs.sidecar.path).status,'accepted');
  assert.equal(readEffectiveDesignArchitectureAuthority({rootDir:f.dir}).ok,true);
  assert.deepEqual(signed.map(path=>signedBytes(f,path)),before);
  fxt.assertPrivateState(f,f.initialState);
});
test('SSD002','Spec-carried signed authority rolls back staged publication and retries through canonical writer',()=>{
  // New order (W3-P2): the chosen ADR outputs are published by approve-plan; the staged publication is the one materialize-architecture owns (map, receipt, retained reference last).
  const f=fxt.makeAggregateFixture({descriptorCarrier:'spec'}), owned=fxt.owned(f);
  const prepared=prepareApprovedArchitectureMaterialization(owned.handle), inventory=inspectArchitectureMaterializationTargets(f.dir), before=outputsOf(f), lock=acquireContinuityLock(f.dir,'signed-spec-rollback');
  assert(lock.ok&&inventory.ok&&inventory.targets.length>4);let result;
  try {let writes=0;result=publishArchitectureDesignTargets({rootDir:f.dir,lock,targets:inventory.targets,
    validateAuthority:()=>{const value=fxt.inspect(f);return value.ok&&value.required&&value.approvalBasis.intentSha256===prepared.approvalBasis.intentSha256;},
    io:{writeFileSync(fd,bytes){if(++writes===4)throw new Error('signed-spec-injected-failure');writeFileSync(fd,bytes);}}});}
  finally {releaseContinuityLock(lock);}
  assert.equal(result.status,'rolled-back');assert.deepEqual(outputsOf(f),before);assert(!existsSync(join(f.dir,'architecture/design-materialization.json')));assert(!existsSync(join(f.dir,prepared.referencePath)));
  fxt.assertPrivateState(f,f.initialState);fxt.must(f,['materialize-architecture']);
  assert.equal(readEffectiveDesignArchitectureAuthority({rootDir:f.dir}).ok,true);
});
test('SSD003','one genuinely signed PRD descriptor retains materialization behavior',()=>{
  const f=fxt.makeAggregateFixture({descriptorCarrier:'prd'});assert(fxt.owned(f).required);
  fxt.must(f,['materialize-architecture']);assert.equal(readEffectiveDesignArchitectureAuthority({rootDir:f.dir}).ok,true);
});
test('SSD004','Spec plus PRD or companion descriptor is ambiguous and cannot activate',()=>{
  for(const second of [fxt.PLAN,'specs/e2e/design.md']){
    const f=fxt.makeAggregateFixture({stage:'presented',descriptorCarrier:'spec'});append(f,second,block(f));
    assert.equal(fxt.draft(f).code,'DDB-DESCRIPTOR-AMBIGUOUS');
    assert.equal(fxt.inspect(f).ok,false);assert.notEqual(fxt.invoke(f,['materialize-architecture']).status,0);assert(noOutputs(f));
  }
});
test('SSD005','malformed Spec descriptor is refused even beside a valid companion descriptor',()=>{
  const f=fxt.makeAggregateFixture({stage:'presented'});append(f,fxt.SPEC,'\n```pipeline-design-decision-bindings\n{malformed}\n```\n');
  const result=fxt.draft(f);assert.equal(result.ok,false);assert.notEqual(result.code,'DDB-DESCRIPTOR-AMBIGUOUS');
  assert.equal(fxt.inspect(f).ok,false);assert(noOutputs(f));
});
test('SSD006','signed Spec source drift and corrupted signed proof still refuse all activation writes',()=>{
  for(const change of [f=>append(f,fxt.SPEC,' '),f=>{
    const path=fxt.stateRelative(f),state=fxt.json(f,path);state.planApproval.designApproval.proof.signatureBase64='AA==';fxt.writeJson(f,path,state);
  }]){
    const f=fxt.makeAggregateFixture({descriptorCarrier:'spec'}),before=outputsOf(f);change(f);
    assert.equal(fxt.inspect(f).ok,false);assert.notEqual(fxt.invoke(f,['materialize-architecture']).status,0);assert.deepEqual(outputsOf(f),before);assert(!existsSync(join(f.dir,'architecture/design-materialization.json')));
  }
});
registerTestCaseCompletion({cases,fd:3,maxBytes:8192});
