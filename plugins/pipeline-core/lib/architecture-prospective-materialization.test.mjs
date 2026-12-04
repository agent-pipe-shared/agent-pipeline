// SPDX-License-Identifier: SUL-1.0
// Genuine synthetic METHOD DAB/Git/crypto; no native runner or actual PO approval claim.
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import * as fxt from './architecture-prospective-materialization.fixture.mjs';
import {registerTestCaseCompletion} from './test-case-completion.mjs';
import {parseDesignDecisionBindings, prepareApprovedArchitectureMaterialization, readEffectiveDesignArchitectureAuthority} from './design-decision-bindings.mjs';
import {inspectArchitectureDesign, inspectArchitectureMaterializationTargets, publishArchitectureDesignTargets} from './architecture-design.mjs';
import {acquireContinuityLock, releaseContinuityLock} from '../scripts/pipeline-state.mjs';
import {createDesignApprovalRequest} from './design-approval-binding.mjs';
import {inspectEffectiveArchitectureDecisions} from './architecture-effective-decisions.mjs';
import {canonical} from './po-approval-proof.mjs';
import {inspectProspectiveArchitectureManifest,materializedDraftPath,moveMaterializedDrafts} from './architecture-prospective-materialization.mjs';
import {commitPipelineOwned} from '../scripts/commit-pipeline-owned.mjs';
import {compileDecisionSummary} from './architecture-baseline-core.mjs';
import {derivePlanLifecycle} from './plan-spec-state-v2.mjs';
const cases=[];
const test=(id,name,run)=>cases.push({id,name,run});
const json=value=>`${JSON.stringify(value,null,2)}\n`;
const output=(f,name)=>readFileSync(join(f.dir,name));
const noOutputs=f=>f.outputPaths.every(name=>!existsSync(join(f.dir,name)));
// C72 W3-P2: approve-plan publishes the chosen ADR outputs in its own transaction (W2-P), so "after the approval" means published with the exact manifest bytes; materialize-architecture still owns the map, the receipt and the retained reference.
const published=f=>f.outputPaths.every(name=>existsSync(join(f.dir,name)));
const assertPublished=f=>{const row=f.prospectiveManifest.decisions[0];assert(published(f),'approve-plan publishes the chosen ADR outputs');for(const ref of Object.values(row.outputs))assert.equal(fxt.hash(output(f,ref.path)),ref.sha256,ref.path);};
const noMaterialization=f=>!existsSync(join(f.dir,'architecture/design-materialization.json'))&&!existsSync(join(f.dir,'project/aggregate-design-architecture-references'));
const refuse=result=>assert.equal(result.ok,false,JSON.stringify(result));
function edit(f,path,change){const value=JSON.parse(output(f,path));change(value);writeFileSync(join(f.dir,path),json(value));}
function refreshDraftManifest(f){f.descriptor.prospectiveArchitecture.sha256=fxt.hash(output(f,f.descriptor.prospectiveArchitecture.path));fxt.write(f,'specs/e2e/design.md','```pipeline-design-decision-bindings\n'+json(f.descriptor)+'```\n');}
function snapshot(f){return Object.fromEntries(f.outputPaths.filter(name=>existsSync(join(f.dir,name))).map(name=>[name,output(f,name)]));}
function transaction(f,action){const lock=acquireContinuityLock(f.dir,'prospective-method-test');assert(lock.ok,JSON.stringify(lock));try{return action(lock);}finally{releaseContinuityLock(lock);}}
function authority(f,basis){const value=fxt.inspect(f);return value.ok&&value.required&&canonical(value.approvalBasis)===canonical(basis);}

test('APM001','one genuine committed signed DAB activates exact future ADR and preserves all proposed/history bytes',()=>{
  const f=fxt.makeAggregateFixture(),row=f.prospectiveManifest.decisions[0];
  const immutable=[row.proposedMarkdown.path,row.proposedSidecar.path,row.chatSelection.path,row.predecessor.markdown.path];
  const before=immutable.map(name=>output(f,name));assertPublished(f);assert(noMaterialization(f));
  const subset=fxt.owned(f);
  // The retained reference is refused while an output the approval binds is not in place (W3-P2: with every output published by approve-plan the same call would succeed, so one output is withheld).
  const withheld=output(f,row.outputs.markdown.path);unlinkSync(join(f.dir,row.outputs.markdown.path));
  refuse(fxt.ddb.retainApprovedDesignArchitectureReference(subset.handle));assert(noMaterialization(f));
  writeFileSync(join(f.dir,row.outputs.markdown.path),withheld);assertPublished(f);
  const prepared=prepareApprovedArchitectureMaterialization(subset.handle);
  assert(prepared.ok&&prepared.required);assert.equal(prepared.targets.at(-1).path,prepared.referencePath);
  fxt.must(f,['materialize-architecture']);
  // C75 AI (QG-04 restatement): materialize-architecture now moves the signed draft pair to docs/adr/materialized (byte for byte), so the "preserved" bytes of the drafts are read from the moved location; the chat selection and the historic Markdown stay where they were.
  assert.deepEqual(immutable.map(name=>output(f,materializedDraftPath(name))),before,'every preserved input is read at its current location (a draft at docs/adr/materialized)');
  assert.equal(JSON.parse(output(f,row.outputs.sidecar.path)).status,'accepted');
  assert.equal(JSON.parse(output(f,row.predecessor.sidecar.path)).status,'superseded');
  const effective=readEffectiveDesignArchitectureAuthority({rootDir:f.dir});
  assert(effective.ok,JSON.stringify(effective));assert.equal(effective.decisions[0].id,row.id);
  assert.equal(effective.approvalBases[0].intentSha256,f.request.approvalIntent.sha256);
});
test('APM002','selected proposal and presented request create no accepted output before actual approval',()=>{
  const f=fxt.makeAggregateFixture({stage:'presented'});
  assert(fxt.draft(f).ok);assert(noOutputs(f));refuse(fxt.inspect(f));
  assert.notEqual(fxt.invoke(f,['materialize-architecture']).status,0);assert(noOutputs(f));
  refuse(prepareApprovedArchitectureMaterialization({ok:true,handle:{}}));
});
test('APM003','missing or corrupted aggregate proof refuses all activation writes',()=>{
  const f=fxt.makeAggregateFixture(),before=snapshot(f);
  edit(f,fxt.stateRelative(f),state=>{state.planApproval.designApproval.proof.signatureBase64='AA==';});
  refuse(fxt.inspect(f));assert.notEqual(fxt.invoke(f,['materialize-architecture']).status,0);assert.deepEqual(snapshot(f),before);assert(noMaterialization(f));
});
test('APM004','output digest, traversal path, number and exact source digest drift refuse draft and approval',()=>{
  for(const change of [
    value=>{value.decisions[0].outputs.markdown.sha256='f'.repeat(64);},
    value=>{value.decisions[0].outputs.markdown.path='docs/adr/../escaped.md';},
    value=>{value.decisions[0].id='9999-other-number';},
    value=>{value.decisions[0].proposedMarkdown.sha256='e'.repeat(64);},
  ]){
    const f=fxt.makeAggregateFixture({stage:'presented'});
    edit(f,f.descriptor.prospectiveArchitecture.path,change);
    refreshDraftManifest(f);
    refuse(fxt.draft(f));refuse(fxt.inspect(f));assert(noOutputs(f));
  }
});
test('APM005','manifest must be an actual original candidate blob, not just an ancestor-foreign or uncommitted file',()=>{
  const f=fxt.makeAggregateFixture(),published0=snapshot(f);
  fxt.git(f,'rm','--cached','--',f.descriptor.prospectiveArchitecture.path);
  fxt.git(f,'commit','-q','-m','test(apm): omit prospective manifest from candidate\n\nAI-Assisted: true');
  const candidate={commit:fxt.git(f,'rev-parse','HEAD'),tree:fxt.git(f,'rev-parse','HEAD^{tree}')};
  const request=createDesignApprovalRequest({binding:f.request.binding,candidate});assert(request.ok);
  fxt.writeJson(f,f.requestPath,request.request);
  edit(f,fxt.stateRelative(f),state=>{
    const proof={schema:'pipeline.po-approval-proof.v1',intentSha256:request.intentSha256,keyReference:f.keyReference,publicKey:f.publicKey,signatureBase64:f.signDigest(request.intentSha256)};
    state.planApproval.designApproval.intentSha256=request.intentSha256;
    state.planApproval.designApproval.proof=proof;state.planApproval.designApproval.proofSha256=fxt.hash(canonical(proof));
  });
  refuse(fxt.inspect(f));assert.notEqual(fxt.invoke(f,['materialize-architecture']).status,0);assert.deepEqual(snapshot(f),published0);assert(noMaterialization(f));
});
test('APM006','a physical manifest outside the signed companions never becomes a prospective authority',()=>{
  const f=fxt.makeAggregateFixture({stage:'presented'}),sources=fxt.sourceSet(f);
  sources.companions=sources.companions.filter(ref=>ref.path!==f.descriptor.prospectiveArchitecture.path);
  refuse(fxt.ddb.inspectDesignDecisionBindingsDraft({rootDir:f.dir,sources}));assert(noOutputs(f));
});
test('APM007','occupied numbered ADR or target collision preserves foreign bytes and publishes nothing',()=>{
  for(const path of ['docs/adr/9998-unrelated.md','docs/adr/9998-method-egm.json']){
    // New order (W3-P2): the occupant is met by approve-plan, which now publishes the targets; it refuses and publishes nothing else.
    const g=fxt.makeAggregateFixture({stage:'presented'});fxt.write(g,path,'foreign immutable record\n');
    assert.notEqual(fxt.invoke(g,['approve-plan','--by','synthetic-po','--design-approval-request',g.requestPath]).status,0);assert.equal(output(g,path).toString(),'foreign immutable record\n');
    assert.deepEqual(Object.keys(snapshot(g)),g.outputPaths.includes(path)?[path]:[]);assert.notEqual(fxt.state(g).planApproved,true);
    // Old order, unchanged: an occupant that appears after the approval is met by materialize-architecture, which refuses and keeps it.
    const f=fxt.makeAggregateFixture();fxt.write(f,path,'foreign immutable record\n');
    assert.notEqual(fxt.invoke(f,['materialize-architecture']).status,0);assert.equal(output(f,path).toString(),'foreign immutable record\n');assert(noMaterialization(f));
  }
});
test('APM008','historical Markdown and the original chat evidence remain exact bound inputs',()=>{
  for(const input of ['docs/adr/9997-method-original.md','specs/e2e/original-chat-selection.json']){
    const f=fxt.makeAggregateFixture(),before=snapshot(f);fxt.write(f,input,Buffer.concat([output(f,input),Buffer.from(' ')]));
    refuse(fxt.inspect(f));assert.notEqual(fxt.invoke(f,['materialize-architecture']).status,0);assert.deepEqual(snapshot(f),before);assert(noMaterialization(f));
  }
});
test('APM009','genuine authority rechecks and staged failure roll back newly published targets, without visible retained authority',()=>{
  // New order (W3-P2): the ADR outputs are published by approve-plan, so the staged transaction here is the one materialize-architecture owns (map, receipt, retained reference last).
  const f=fxt.makeAggregateFixture(),owned=fxt.owned(f),prepared=prepareApprovedArchitectureMaterialization(owned.handle),inventory=inspectArchitectureMaterializationTargets(f.dir),before=snapshot(f);
  assert(inventory.ok&&inventory.targets.length>4);
  const result=transaction(f,lock=>{let writes=0;return publishArchitectureDesignTargets({rootDir:f.dir,lock,targets:inventory.targets,
    validateAuthority:()=>authority(f,prepared.approvalBasis),io:{writeFileSync(fd,bytes){if(++writes===4)throw new Error('method-injected-write-failure');writeFileSync(fd,bytes);}}});});
  assert.equal(result.status,'rolled-back');assert.deepEqual(snapshot(f),before);assert(noMaterialization(f));assert(!existsSync(join(f.dir,prepared.referencePath)));
  fxt.must(f,['materialize-architecture']);assert.equal(readEffectiveDesignArchitectureAuthority({rootDir:f.dir}).ok,true);
});
test('APM010','a raced create-only target causes rollback while preserving the foreign competing occupant',()=>{
  const f=fxt.makeAggregateFixture(),owned=fxt.owned(f),prepared=prepareApprovedArchitectureMaterialization(owned.handle),inventory=inspectArchitectureMaterializationTargets(f.dir),collision=inventory.targets[2];
  const result=transaction(f,lock=>{let writes=0;return publishArchitectureDesignTargets({rootDir:f.dir,lock,targets:inventory.targets,
    validateAuthority:()=>authority(f,prepared.approvalBasis),io:{writeFileSync(fd,bytes){writeFileSync(fd,bytes);if(++writes===3)fxt.write(f,collision.path,'foreign race\n');}}});});
  assert.equal(result.status,'rolled-back');assert.equal(output(f,collision.path).toString(),'foreign race\n');assert(!existsSync(join(f.dir,prepared.referencePath)));
});
test('APM011','exact partial delivery is resumable; replay preserves materialized bytes and retained authority',()=>{
  const f=fxt.makeAggregateFixture(),inventory=inspectArchitectureMaterializationTargets(f.dir);
  const early=inventory.targets[1];assert(early&&!f.outputPaths.includes(early.path));fxt.write(f,early.path,early.bytes); // a map target already delivered (the ADR outputs are published by approve-plan)
  fxt.must(f,['materialize-architecture']);const first=snapshot(f);const references=readdirSync(join(f.dir,'project/aggregate-design-architecture-references'));
  fxt.must(f,['materialize-architecture']);assert.deepEqual(snapshot(f),first);assert.deepEqual(readdirSync(join(f.dir,'project/aggregate-design-architecture-references')),references);
});
test('APM012','retained original aggregate proof remains verifiable without the former active feature state; output drift still revokes projection',()=>{
  const f=fxt.makeAggregateFixture();fxt.must(f,['materialize-architecture']);
  // Removal models the absence after close, not a claim that the close lifecycle passed.
  renameSync(join(f.dir,fxt.stateRelative(f)),join(f.dir,'retained-former-state.json'));
  const retained=readEffectiveDesignArchitectureAuthority({rootDir:f.dir});assert(retained.ok,JSON.stringify(retained));assert.equal(retained.decisions.length,1);
  fxt.write(f,f.outputPaths[0],Buffer.concat([output(f,f.outputPaths[0]),Buffer.from(' ')]));
  refuse(readEffectiveDesignArchitectureAuthority({rootDir:f.dir}));
});
test('APM013','existing closed descriptor v1 is retained; prospective fields require the explicit v2 contract',()=>{
  const binding={schema:'pipeline.design-decision-bindings.v1',repositoryFingerprint:'a'.repeat(64),featureId:'legacy',architectureDecisions:[],modelPolicy:null};
  const block=value=>Buffer.from('```pipeline-design-decision-bindings\n'+json(value)+'```\n');
  assert.equal(parseDesignDecisionBindings(block(binding)).schema,binding.schema);
  assert.throws(()=>parseDesignDecisionBindings(block({...binding,prospectiveArchitecture:{path:'specs/manifest.json',sha256:'b'.repeat(64)}})),/DDB-BINDINGS-SHAPE/u);
});
test('APM014','existing v1 accepted-file route still consumes a genuine original signed DAB and materializes its greenfield map',()=>{
  const f=fxt.makeAggregateFixture({legacy:true});assert(fxt.owned(f).required);
  fxt.must(f,['materialize-architecture']);assert.equal(readEffectiveDesignArchitectureAuthority({rootDir:f.dir}).ok,true);
  assert(existsSync(join(f.dir,'architecture/design-materialization.json')));
});
test('APM015','a later namespace reservation blocks pending numbering while later history does not erase materialized proof',()=>{
  const f=fxt.makeAggregateFixture({stage:'presented'});fxt.write(f,'docs/adr/9999-unrelated.md','# Later record\n'); // before the approval: approve-plan now publishes the numbered outputs
  assert.equal(fxt.draft(f).code,'DDB-PROSPECTIVE-NUMBER-DRIFT');assert(noOutputs(f));
  const complete=fxt.makeAggregateFixture();fxt.must(complete,['materialize-architecture']);
  fxt.write(complete,'docs/adr/9999-unrelated.md','# Later record\n');
  assert.equal(readEffectiveDesignArchitectureAuthority({rootDir:complete.dir}).ok,true);
});
test('APM016','draft selection projection must preserve the exact original selected topic/text evidence',()=>{
  const f=fxt.makeAggregateFixture({stage:'presented'}),row=f.prospectiveManifest.decisions[0];
  edit(f,row.chatSelection.path,choice=>{choice.selections[0].text='Invented selection';});
  edit(f,f.descriptor.prospectiveArchitecture.path,manifest=>{manifest.decisions[0].chatSelection.sha256=fxt.hash(output(f,row.chatSelection.path));});
  refreshDraftManifest(f);
  // Update all declared input digests, so the semantic origin check is reached.
  const sources=fxt.sourceSet(f);
  assert.equal(fxt.ddb.inspectDesignDecisionBindingsDraft({rootDir:f.dir,sources}).code,'DDB-PROSPECTIVE-SELECTION-ORIGIN-DRIFT');
});
test('APM017','brownfield ADR-only pending activation inventories all exact targets without claiming map adoption',()=>{
  const f=fxt.makeAggregateFixture();
  for(const path of ['architecture/map/index.md','architecture/map/inventory.json'])unlinkSync(join(f.dir,path));
  const inspected=inspectArchitectureDesign(f.dir);assert.equal(inspected.status,'materialization-required');
  assert.equal(inspected.materializationKind,'prospective-adr-only');assert.equal(inspected.scope,null);
  const inventory=inspectArchitectureMaterializationTargets(f.dir);assert(inventory.ok,JSON.stringify(inventory));
  assert(!inventory.targets.some(target=>target.path.startsWith('architecture/')));
  assert.equal(inventory.targets.at(-1).path,inventory.prospective.referencePath);
  fxt.must(f,['materialize-architecture']);assert.equal(inspectArchitectureDesign(f.dir).status,'not-required');
  assert(readEffectiveDesignArchitectureAuthority({rootDir:f.dir}).ok);
});
test('APM018','greenfield exact inventory combines ADR and map publication with retained authority last',()=>{
  const f=fxt.makeAggregateFixture(),inventory=inspectArchitectureMaterializationTargets(f.dir);
  assert(inventory.ok);assert(inventory.targets.some(target=>target.path==='architecture/design-materialization.json'));
  assertPublished(f);for(const path of f.outputPaths)assert(!inventory.targets.some(target=>target.path===path),`${path} is published by approve-plan, not a target of materialize-architecture`);
  assert.equal(inventory.targets.at(-1).path,inventory.prospective.referencePath);
  fxt.must(f,['materialize-architecture']);assert.equal(inspectArchitectureMaterializationTargets(f.dir).targets.length,0);
});
test('APM019','a reopened design reads only the newest approval of its feature, and a forged newer one still fails verification',()=>{
  const f=fxt.makeAggregateFixture();fxt.must(f,['materialize-architecture']);
  const directory=join(f.dir,'project/aggregate-design-architecture-references'),[name]=readdirSync(directory),current=JSON.parse(readFileSync(join(directory,name),'utf8'));
  const plant=(digit,approvedAt)=>{const path=join(directory,`${digit.repeat(64)}.json`);writeFileSync(path,json({...current,approvalBasis:{...current.approvalBasis,requestSha256:digit.repeat(64)},approval:{...current.approval,approvedAt}}));return path;};
  const older=plant('0','2000-01-01T00:00:00.000Z');
  const read=readEffectiveDesignArchitectureAuthority({rootDir:f.dir});assert(read.ok,JSON.stringify(read));assert.equal(read.decisions.length,1);
  unlinkSync(older);plant('f','2999-01-01T00:00:00.000Z');
  refuse(readEffectiveDesignArchitectureAuthority({rootDir:f.dir}));
});
test('APM020','a design approved after the longest review chain (one full round and two delta rounds, three receipts) keeps a readable retained authority and the effective decisions stay ready; an unreadable one names its cause',()=>{
  // C31b (greenfield 2026-11-19): the retention was written with three receipts but read back with a bound of two (DDB-RETENTION-SHAPE),
  // so the effective decisions were blocked as `source-unresolved` and `set-phase implementation` was refused with no visible cause.
  const f=fxt.makeAggregateFixture({reviewRounds:3});assert.equal(f.reviewChain.length,3);
  fxt.must(f,['materialize-architecture']);
  const effective=readEffectiveDesignArchitectureAuthority({rootDir:f.dir});assert(effective.ok,JSON.stringify(effective));assert.equal(effective.decisions.length,1);
  const directory=join(f.dir,'project/aggregate-design-architecture-references'),[name]=readdirSync(directory),record=JSON.parse(readFileSync(join(directory,name),'utf8'));
  assert.equal(record.receipts.length,3,'the retention holds all three receipts');
  const projected=inspectEffectiveArchitectureDecisions({rootDir:f.dir,area:'project'});
  assert.notEqual(projected.status,'blocked',JSON.stringify(projected));
  // A fourth retained receipt stays refused, and the refusal now carries the reader's typed code instead of swallowing it.
  const forged=path=>writeFileSync(path,json({...record,receipts:[...record.receipts,record.receipts[0]]}));
  forged(join(directory,name));
  const refused=inspectEffectiveArchitectureDecisions({rootDir:f.dir,area:'project'});
  assert.equal(refused.status,'blocked');
  assert.deepEqual(refused.findings.find(entry=>entry.code==='aggregate-design-authority-unverified')?.cause,'DDB-RETENTION-SHAPE',JSON.stringify(refused.findings));
});
test('APM021','C72 W4-P3: the shared fixture builds its approved and implementing stages on the current materialization (the ADR outputs approve-plan published and the drafts that stay are in the compiled summary)',()=>{
  for(const stage of ['approved','implementing']){
    const f=fxt.makeFixture('signature',{stage});
    assert(published(f),`${stage}: the chosen ADR outputs are published`);
    assert(existsSync(join(f.dir,'architecture/design-materialization.json')),`${stage}: materialization wrote its receipt`);
    const status=derivePlanLifecycle(fxt.state(f)).status;
    assert.equal(status,stage,`${stage}: the lifecycle the fixture claims`);
    const sidecars=readdirSync(join(f.dir,'docs/adr')).filter(name=>name.endsWith('.json')).length;
    // C75 AI (QG-04 restatement, was >=3): the materialized draft pair now moves to docs/adr/materialized, so docs/adr keeps the accepted ADR and its superseded predecessor (2), not the draft sidecar.
    assert.equal(sidecars,2,`${stage}: the accepted ADR and its superseded predecessor sidecars (the draft moved out)`);
    assert.equal(compileDecisionSummary(f.dir,{now:fxt.AT}).count,sidecars,`${stage}: the compiled summary counts every sidecar of docs/adr`);
  }
});
const movedName=name=>`docs/adr/materialized/${name.slice('docs/adr/'.length)}`;
const draftNames=row=>[row.proposedMarkdown.path,row.proposedSidecar.path];
// moveMaterializedDrafts itself is exercised here (APM022-024); its call from materialize-architecture, the reader fallback and the commit are APM025-029.
test('APM022','C75 AC V10: moveMaterializedDrafts moves the draft pair of a materialized decision byte for byte into docs/adr/materialized, and the manifest inspection still resolves the moved bytes',()=>{
  const f=fxt.makeAggregateFixture({stage:'presented'}),row=f.prospectiveManifest.decisions[0],names=draftNames(row),before=names.map(name=>output(f,name));
  const reader=name=>{const bytes=output(f,name);return {path:name,bytes,text:bytes.toString(),sha256:fxt.hash(bytes)};};
  const sources=fxt.sourceSet(f); // the signed digests, taken before the move
  const inspect=()=>inspectProspectiveArchitectureManifest({manifest:f.descriptor.prospectiveArchitecture,sources,read:reader,existing:name=>existsSync(join(f.dir,name))?reader(name):null});
  assert.equal(inspect().decisions[0].entry.id,row.id);
  assert.deepEqual(moveMaterializedDrafts(f.dir,[row.id]),names);
  names.forEach((name,index)=>{assert(!existsSync(join(f.dir,name)),`${name} left docs/adr`);assert.deepEqual(output(f,movedName(name)),before[index],`${movedName(name)} keeps the draft bytes`);});
  assert.equal(inspect().decisions[0].entry.id,row.id,'the signed digests still bind the moved bytes');
  assert.deepEqual(moveMaterializedDrafts(f.dir,[row.id]),[],'a second run moves nothing');
  names.forEach((name,index)=>assert.deepEqual(output(f,movedName(name)),before[index]));
});
test('APM023','C75 AC V10: a draft that was never materialized stays in docs/adr, and a changed moved copy is refused',()=>{
  const f=fxt.makeAggregateFixture({stage:'presented'}),row=f.prospectiveManifest.decisions[0];
  fxt.write(f,'docs/adr/draft-never-bound.md','# Other proposal\n');fxt.write(f,'docs/adr/draft-never-bound.json','{}\n');
  moveMaterializedDrafts(f.dir,[row.id]);
  assert.equal(output(f,'docs/adr/draft-never-bound.md').toString(),'# Other proposal\n');assert(existsSync(join(f.dir,'docs/adr/draft-never-bound.json')));
  assert(!existsSync(join(f.dir,'docs/adr/materialized/draft-never-bound.md')));
  fxt.write(f,row.proposedMarkdown.path,'recreated draft\n');
  assert.throws(()=>moveMaterializedDrafts(f.dir,[row.id]),/DDB-PROSPECTIVE-MOVE-TARGET-DRIFT/u);assert.equal(output(f,row.proposedMarkdown.path).toString(),'recreated draft\n');
  assert.throws(()=>moveMaterializedDrafts(f.dir,['../escape']),/DDB-PROSPECTIVE-MOVE-ID/u);
});
test('APM024','C75 AC V10: create-adr --refresh ignores docs/adr/materialized',()=>{
  const f=fxt.makeAggregateFixture({stage:'presented'}),row=f.prospectiveManifest.decisions[0];moveMaterializedDrafts(f.dir,[row.id]);
  const before=draftNames(row).map(name=>output(f,movedName(name)));
  spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/create-adr.mjs',import.meta.url)),'--root',f.dir,'--refresh'],{encoding:'utf8'});
  draftNames(row).forEach((name,index)=>{assert.deepEqual(output(f,movedName(name)),before[index]);assert(!existsSync(join(f.dir,name)),`${name} is not recreated in docs/adr`);});
  assert.deepEqual(readdirSync(join(f.dir,'docs/adr')).filter(name=>name.startsWith('draft-')),[]);
});
const adrDrafts=f=>readdirSync(join(f.dir,'docs/adr')).filter(name=>name.startsWith('draft-'));
test('APM025','C75 AI V10: an end-to-end materialize-architecture moves the signed draft pair, so docs/adr holds no draft-* of a materialized id and docs/adr/materialized holds byte-identical copies; create-adr --refresh leaves both alone',()=>{
  const f=fxt.makeAggregateFixture(),row=f.prospectiveManifest.decisions[0],names=draftNames(row),before=names.map(name=>output(f,name));
  names.forEach(name=>assert(existsSync(join(f.dir,name)),`${name} is a draft before the materialization`));
  fxt.must(f,['materialize-architecture']);
  names.forEach((name,index)=>{assert(!existsSync(join(f.dir,name)),`${name} left docs/adr`);assert.deepEqual(output(f,movedName(name)),before[index],`${movedName(name)} is a byte-identical copy`);});
  assert.deepEqual(adrDrafts(f),[],'docs/adr holds no draft-* for the materialized id');
  assert.deepEqual(readdirSync(join(f.dir,'docs/adr/materialized')).sort(),names.map(name=>name.slice('docs/adr/'.length)).sort());
  for(const path of [row.outputs.markdown.path,row.outputs.sidecar.path])assert(existsSync(join(f.dir,path)),`${path} stays the accepted record`);
  spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/create-adr.mjs',import.meta.url)),'--root',f.dir,'--refresh'],{encoding:'utf8'});
  names.forEach((name,index)=>{assert.deepEqual(output(f,movedName(name)),before[index]);assert(!existsSync(join(f.dir,name)));});
});
test('APM026','C75 AI V10: the pipeline-owned commit of the materialization holds the deleted docs/adr/draft-* paths and the new docs/adr/materialized paths, and leaves docs/adr clean',()=>{
  const f=fxt.makeAggregateFixture(),row=f.prospectiveManifest.decisions[0],names=draftNames(row),head=fxt.git(f,'rev-parse','HEAD');
  fxt.must(f,['materialize-architecture']);
  const committed=commitPipelineOwned(['--root',f.dir,'--agent']);
  assert.equal(committed.status,'committed',JSON.stringify(committed));
  const listed=fxt.git(f,'log','--name-status','--no-renames','--format=',`${head}..HEAD`,'--','docs/adr').split('\n').filter(Boolean).sort();
  assert.deepEqual(listed.filter(line=>line.includes('draft-')),[...names.map(name=>`D\t${name}`),...names.map(name=>`A\t${movedName(name)}`)].sort(),'the deletions and the additions are in the pipeline-owned commit(s)');
  // The accepted records approve-plan published stay uncommitted by this writer (its own commit step); no draft path and nothing of materialized/ is left dirty.
  assert.deepEqual(fxt.git(f,'status','--porcelain','--untracked-files=all','--','docs/adr').split('\n').filter(line=>line.includes('draft-')),[],'no moved draft or copy is left dirty');
  assert(committed.commits.every(group=>names.every(name=>group.paths.includes(name)===group.paths.includes(movedName(name)))),'a deleted draft and its copy are never split across two commits');
  for(const name of names)assert.notEqual(gitHas(f,`HEAD:${name}`),true,`${name} is no longer tracked`);
});
const gitHas=(f,spec)=>fxt.gitResult(f,['cat-file','-e',spec]).status===0;
test('APM027','C75 AI V10: after the move a second inspect, the effective-authority read and a second materialize of the approved design still pass (the signed sha256 binds the moved bytes)',()=>{
  const f=fxt.makeAggregateFixture(),names=draftNames(f.prospectiveManifest.decisions[0]);
  fxt.must(f,['materialize-architecture']);names.forEach(name=>assert(!existsSync(join(f.dir,name))));
  const again=fxt.inspect(f);assert(again.ok&&again.required,JSON.stringify(again));
  const effective=readEffectiveDesignArchitectureAuthority({rootDir:f.dir});assert(effective.ok,JSON.stringify(effective));
  const design=inspectArchitectureDesign(f.dir);assert(design.ok,JSON.stringify(design));
  fxt.must(f,['materialize-architecture']);assert(fxt.inspect(f).ok);names.forEach(name=>assert(!existsSync(join(f.dir,name))));
});
test('APM028','C75 AI V10: a moved draft whose digest no longer matches the signed one is still refused, and so is a draft that is nowhere; restoring the bytes passes again',()=>{
  const f=fxt.makeAggregateFixture(),row=f.prospectiveManifest.decisions[0],moved=movedName(row.proposedMarkdown.path);
  fxt.must(f,['materialize-architecture']);const good=output(f,moved);
  fxt.write(f,moved,Buffer.concat([good,Buffer.from(' ')]));refuse(fxt.inspect(f));refuse(readEffectiveDesignArchitectureAuthority({rootDir:f.dir}));
  unlinkSync(join(f.dir,moved));refuse(fxt.inspect(f));
  fxt.write(f,moved,good);assert(fxt.inspect(f).ok,'the exact signed bytes pass again');
});
test('APM029','C75 AI V10: the pipeline-owned commit admits exactly the two path classes: a foreign deletion, or a draft whose moved copy no longer carries the armed bytes, is still refused',()=>{
  const f=fxt.makeAggregateFixture(),row=f.prospectiveManifest.decisions[0],[markdown,sidecar]=draftNames(row);
  fxt.must(f,['materialize-architecture']);
  unlinkSync(join(f.dir,'specs/e2e/acceptance.md'));
  const foreign=commitPipelineOwned(['--root',f.dir,'--agent','--dry-run']);
  assert.equal(foreign.status,'refused',JSON.stringify(foreign));assert.deepEqual(foreign.others,['specs/e2e/acceptance.md'],'only the foreign deletion blocks; the two draft classes are admitted');
  fxt.git(f,'checkout','--','specs/e2e/acceptance.md');
  fxt.write(f,movedName(markdown),'edited after the writer armed it\n');
  const edited=commitPipelineOwned(['--root',f.dir,'--agent','--dry-run']);
  assert.equal(edited.status,'refused',JSON.stringify(edited));assert.deepEqual(edited.others,[markdown],'the deletion of a draft whose moved copy was edited is not admitted; the intact pair is');
  assert(!edited.others.includes(sidecar));
});
registerTestCaseCompletion({cases,fd:3,maxBytes:8192});
