// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-12" (layer 11), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, createPublicKey, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { inspectSourceOwnedControlledMethodDispatchHandle } from "./controlled-continuity-method-dispatch.mjs";
import { closeSync, constants, existsSync, fstatSync, ftruncateSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CALIBRATION_PATHS } from "./project-authority.mjs";
import { PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER, PO_GATE_PRD_LANGUAGE_MARKER } from "./po-gate-authority.mjs";
import { publishPoGateProfileReceipt } from "./po-gate-profile-publisher.mjs";
import { listActiveSessionDescriptors } from "./worktree-lifecycle.mjs";
import { derivePlanLifecycle } from "./plan-spec-state-v2.mjs";
import { readHumanApprovalMode, readCriticalHumanProofPolicy } from "./critical-human-proof-policy.mjs";
import { inspectSourceOwnedCurrentAuthorityContext } from "./session-requester-bridge.mjs";
import { readState as readSanctionedPlanState, statePath as statePathForMethod } from "./pipeline-state-core.mjs";
import { readAcceptedDeliveryContract as readSanctionedAcceptedContract } from "./pipeline-state-accepted-contract-core.mjs";
import { runSanctionedPipelineState } from "./pipeline-state-authority-owner-slot.mjs";
import { createDesignReviewReceipt } from "./design-review-receipt.mjs";
import { compileDecisionSummary } from "./architecture-baseline-core.mjs";
import { validateFeaturePackage } from "./feature-package-topology.mjs";
import { canonicalJson, continuityAuthorityEqual, continuityAuthorityRepository, exactKeys, fail, sha256 } from "./onboarding-continuity-support.mjs";
import { assertPrivateCleanupFile } from "./onboarding-continuity-session-cleanup-private.mjs";
import { observeSessionCleanupState, readOnboardingSessionCleanupBinding } from "./onboarding-continuity-session-cleanup.mjs";
import { continuityAuthorityCheckJournals, continuityAuthorityCurrent, continuityAuthorityExecutions, continuityAuthorityOperation, continuityAuthorityPrivateRef } from "./onboarding-continuity-c34-2.mjs";
import { continuityAuthorityPorts } from "./onboarding-continuity-c34-4.mjs";
import { createOnboardingContinuityAuthorityProducerPort } from "./onboarding-continuity-c34-5.mjs";
import { readOnboardingIntakeCheckpoint } from "./onboarding-continuity-c34-7.mjs";
import { CONTINUITY_METHOD_ANCHOR, continuityMethodPreparationRoots, continuityMethodPreparations, continuityMethodRoot } from "./onboarding-continuity-c34-11.mjs";

function continuityMethodGit(repository,argv) {
  const result=spawnSync('git',['-C',repository.primaryRoot,...argv],{env:{...process.env},shell:false,encoding:'utf8',timeout:15000,maxBuffer:1048576});
  if (!isSuccessfulSpawn(result) || result.signal!==null)
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled continuity actual Git operation unavailable');
  return String(result.stdout).trim();
}

function continuityMethodPhysicalSource(root,path) {
  if (typeof path!=='string' || isAbsolute(path) || path.includes('\\')
      || path.split('/').some(value=>!value||value==='.'||value==='..') || path.startsWith('.git/'))
    fail('SDC-PRIVATE-PATH','unsafe controlled continuity public source path');
  let physical=root;
  for (const part of path.split('/')) {
    physical=join(physical,part);
    if (!existsSync(physical)) continue;
    const st=lstatSync(physical);
    if (st.isSymbolicLink() || (typeof process.getuid==='function'&&st.uid!==process.getuid()))
      fail('SDC-PRIVATE-PATH','controlled continuity source owner or alias changed');
  }
  return physical;
}

function continuityMethodPublicRef(root,path) {
  const physical=continuityMethodPhysicalSource(root,path),before=lstatSync(physical);
  if (!before.isFile() || before.nlink!==1 || before.size>1048576)
    fail('SDC-PRIVATE-PATH','controlled continuity source file unsafe');
  const fd=openSync(physical,constants.O_RDONLY|constants.O_NOFOLLOW);let bytes;
  try {const opened=fstatSync(fd);if(opened.dev!==before.dev||opened.ino!==before.ino||opened.mode!==before.mode||opened.nlink!==1)
    fail('SDC-AUTHORITY-CAS','controlled source open identity changed');bytes=readFileSync(fd);}finally {closeSync(fd);}
  const after=lstatSync(physical),sha256=createHash('sha256').update(bytes).digest('hex');
  if (before.dev!==after.dev || before.ino!==after.ino || before.mode!==after.mode
      || after.nlink!==1 || bytes.length!==after.size || sha256!==createHash('sha256').update(readFileSync(physical)).digest('hex'))
    fail('SDC-AUTHORITY-CAS','controlled continuity source raced');
  return {path,sha256,size:bytes.length};
}

function continuityMethodWriteSource(record,path,bytes,{replace=false}={}) {
  const physical=continuityMethodPhysicalSource(record.repository.primaryRoot,path);
  const prior=existsSync(physical)?continuityMethodPublicRef(record.repository.primaryRoot,path):null;
  if (prior&&!replace) fail('SDC-AUTHORITY-CAS','controlled continuity source collision');
  if (prior) record.preimages.push({ref:prior,bytes:readFileSync(physical)});
  mkdirSync(dirname(physical),{recursive:true,mode:0o700});
  continuityMethodPhysicalSource(record.repository.primaryRoot,path);
  const before=prior?lstatSync(physical):null;
  const fd=openSync(physical,constants.O_WRONLY|constants.O_NOFOLLOW
    |(prior?0:constants.O_CREAT|constants.O_EXCL),0o600);
  try {
    const opened=fstatSync(fd);
    if (opened.nlink!==1 || (before&&(opened.dev!==before.dev||opened.ino!==before.ino||opened.mode!==before.mode
        || !continuityAuthorityEqual(continuityMethodPublicRef(record.repository.primaryRoot,path),prior))))
      fail('SDC-AUTHORITY-CAS','controlled source replacement preimage changed');
    if (prior) ftruncateSync(fd,0);
    writeFileSync(fd,bytes);fsyncSync(fd);
  }finally {closeSync(fd);}
  const ref=continuityMethodPublicRef(record.repository.primaryRoot,path);
  if (ref.sha256!==createHash('sha256').update(bytes).digest('hex'))
    fail('SDC-AUTHORITY-CAS','controlled continuity source readback mismatch');
  record.publicSources.push(ref);return ref;
}

function continuityMethodState(root) {
  const observed=readSanctionedPlanState(root);
  if (observed.status!=='ok') fail('SDC-AUTHORITY-UNAVAILABLE','controlled continuity State unavailable');
  return observed.state;
}

function continuityMethodInvoke(record,argv) {
  const logs=[],prior={log:console.log,error:console.error,warn:console.warn};
  for (const channel of Object.keys(prior)) console[channel]=(...args)=>logs.push({channel,text:args.map(String).join(' ')});
  let result;
  try {result=runSanctionedPipelineState(argv,{dir:record.repository.primaryRoot});}
  finally {Object.assign(console,prior);}
  record.calls.push({argv:[...argv],result,logs});
  if (result!==0) fail('SDC-AUTHORITY-UNAVAILABLE',`controlled continuity genuine ${argv[0]} prerequisite unavailable`);
  return {result,logs};
}

function continuityMethodAssertBeforeAuthority(repository) {
  if (existsSync(join(repository.commonDir,'agent-pipeline/session-authority/catalogue.json'))
      || listActiveSessionDescriptors(repository.primaryRoot).length!==0
      || !['unbound','design-unbound'].includes(readOnboardingSessionCleanupBinding({rootDir:repository.primaryRoot}).status)
      || continuityMethodGit(repository,['status','--porcelain','--untracked-files=all'])!=='')
    fail('SDC-AUTHORITY-HELD','controlled continuity preparation must precede every authority lifetime and pending public write');
}

function continuityMethodSigner(root,fixtureSigner) {
  if (!exactKeys(fixtureSigner,new Set(['privateKey','publicKey','keyReference']))
      || fixtureSigner.keyReference!==CONTINUITY_METHOD_ANCHOR
      || typeof fixtureSigner.publicKey!=='string'
      || fixtureSigner.privateKey?.type!=='private' || fixtureSigner.privateKey.asymmetricKeyType!=='ed25519'
      || createPublicKey(fixtureSigner.privateKey).export({type:'spki',format:'pem'})!==fixtureSigner.publicKey)
    fail('SDC-AUTHORITY-UNAVAILABLE','actual memory-only controlled fixture signer required');
  const policy=readCriticalHumanProofPolicy(root);
  const sha=createHash('sha256').update(fixtureSigner.publicKey).digest('hex');
  if (!policy.ok || !policy.trustAnchors?.some(anchor=>anchor.keyReference===fixtureSigner.keyReference&&anchor.publicKeySha256===sha)
      || readHumanApprovalMode(root).mode!=='signature')
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled signer does not match actual independent committed signature policy');
  return fixtureSigner;
}

function continuityMethodArchitecture() {
  return {schema:'pipeline.architecture-design.v1',repositoryKind:'greenfield',
    disposition:{decision:'approved-scoped',scope:['specs/','architecture/','src/','tests/'],
      rationale:'Controlled synthetic fixture with source-owned continuity; no material architecture decision.'},
    modules:[{id:'unit',responsibility:'Own synthetic continuity fixture',nonResponsibilities:['No native/model authority'],
      ownedPaths:['src/**','tests/**'],publicContracts:['src/index.mjs'],allowedDependencies:[],authorityEffects:[],
      verificationEntryPoints:['tests/unit.test.mjs'],adrReferences:[]}],
    implementationSurface:['src/index.mjs'],fitnessModel:{schema:'pipeline.fitness-model.v1',profileId:'synthetic-unit',revision:1,
      allowedBoundaryCrossings:[],antiFragmentationPolicy:{decision:'bounded'}}};
}

// Prepared and committed before the immutable Repository/catalogue snapshot.
// Source-generated stage inputs and actual journal execution remain separate.
function continuityMethodPrepareVerifySuite(record) {
  const path='tests/unit.test.mjs';
  const bytes=Buffer.from("// Source-owned controlled-method checks. This file records no synthetic PASS.\nimport assert from 'node:assert/strict';\nimport {createHash} from 'node:crypto';\nimport {lstatSync, readFileSync, realpathSync} from 'node:fs';\nimport {spawnSync} from 'node:child_process';\nimport {fileURLToPath} from 'node:url';\n\nconst sha=b=>createHash('sha256').update(b).digest('hex');\nfunction file(path) {\n  const before=lstatSync(path);\n  assert(before.isFile()&&!before.isSymbolicLink()&&before.nlink===1);\n  assert.equal(realpathSync(path),path);\n  const bytes=readFileSync(path),after=lstatSync(path);\n  assert.equal(after.dev,before.dev);assert.equal(after.ino,before.ino);\n  assert.equal(after.mode,before.mode);assert.equal(after.nlink,1);\n  assert.equal(bytes.length,after.size);return bytes;\n}\nassert.equal(process.argv.length,4,'source producer supplies one physical stage and its digest');\nconst stageBytes=file(process.argv[2]);assert.equal(sha(stageBytes),process.argv[3]);\nconst s=JSON.parse(stageBytes);\nassert.deepEqual(Object.keys(s).sort(),['candidate','common','criticPacketId','featureId','modules','refs','root','stateFile','stateSha256'].sort());\nassert.deepEqual(Object.keys(s.modules).sort(),['lifecycle','recorder']);\nfor(const ref of Object.values(s.modules)) {\n  assert.deepEqual(Object.keys(ref).sort(),['sha256','url']);\n  const url=new URL(ref.url);assert.equal(url.protocol,'file:');\n  assert.equal(sha(file(fileURLToPath(url))),ref.sha256);\n}\nconst {registerTestCaseCompletion}=await import(s.modules.recorder.url);\nconst {readBoundConsumedCriticReceipt}=await import(s.modules.lifecycle.url);\nfunction git(args) {\n  const r=spawnSync('git',['-C',s.root,...args],{encoding:'utf8',shell:false,timeout:5000});\n  assert.equal(r.error,undefined);assert.equal(r.signal,null);assert.equal(r.status,0);\n  return r.stdout.trim();\n}\nregisterTestCaseCompletion({fd:3,maxBytes:16384,cases:[\n  {id:'ICV001',name:'actual immutable candidate',run(){assert.equal(git(['rev-parse','HEAD']),s.candidate.commit);assert.equal(git(['rev-parse','HEAD^{tree}']),s.candidate.tree);}},\n  {id:'ICV002',name:'physical selected State',run(){const bytes=file(s.stateFile);assert.equal(sha(bytes),s.stateSha256);assert.equal(JSON.parse(bytes).activeFeature.id,s.featureId);}},\n  {id:'ICV003',name:'actual public source bindings',run(){assert(s.refs.length>=2);for(const ref of s.refs){assert.deepEqual(Object.keys(ref).sort(),['path','sha256']);assert(!ref.path.startsWith('/')&&!ref.path.includes('\\\\')&&ref.path.split('/').every(x=>x&&x!=='.'&&x!=='..'));assert.equal(sha(file(s.root+'/'+ref.path)),ref.sha256);}}},\n  {id:'ICV004',name:'real consumed packet',run(){const v=readBoundConsumedCriticReceipt({gitCommonDir:s.common,criticPacketId:s.criticPacketId,candidate:s.candidate});assert.equal(v.packet.candidate.commit,s.candidate.commit);assert.equal(v.critic.candidate.tree,s.candidate.tree);}},\n]});\n");
  const source=continuityMethodWriteSource(record,path,bytes);
  record.verifySuite=Object.freeze({path,sha256:source.sha256,
    caseCompletion:Object.freeze({schema:'pipeline.verify-case-completion-policy.v1',
      caseIds:Object.freeze(['ICV001','ICV002','ICV003','ICV004']),maxBytes:16384})});
}

export function prepareControlledMethodContinuityArtifacts({rootDir,fixtureRoot,fixtureSigner}) {
  const repository=continuityMethodRoot(rootDir);
  continuityMethodAssertBeforeAuthority(repository);
  if (continuityMethodPreparationRoots.has(repository.primaryRoot) || continuityMethodPreparationRoots.size>=4096)
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled continuity preparation lifetime already used or full');
  const expectedRoot=join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/continuity-transitions');
  if (resolve(fixtureRoot)!==expectedRoot || existsSync(expectedRoot))
    fail('SDC-PRIVATE-PATH','exclusive controlled continuity preparation namespace required');
  const state=continuityMethodState(repository.primaryRoot),intake=readOnboardingIntakeCheckpoint({rootDir:repository.primaryRoot,repositoryCapability:'local'});
  const observed=observeSessionCleanupState(repository.primaryRoot);
  if (intake.status!=='present' || !['generated','bound'].includes(intake.value.transactionState)
      || !observed.neutral || observed.sessionCleanup!==null || observed.orphanBinding
      || state.planApproved!==false || state.planApproval!==undefined
      || state.activeFeature?.phase!=='design' || state.continuity?.featureId!==state.activeFeature?.id
      || !/^[a-z][a-z0-9-]{0,63}$/.test(state.activeFeature.id))
    fail('SDC-AUTHORITY-UNAVAILABLE','genuine neutral source-generated unapproved fixture required');
  const signer=continuityMethodSigner(repository.primaryRoot,fixtureSigner);
  const featureId=state.activeFeature.id,planPath=state.activeFeature.planPath,specPath=state.continuity.authority.spec.path;
  const featureDir=dirname(planPath).split(sep).join('/');
  if (featureDir!==`specs/${featureId}` || dirname(specPath).split(sep).join('/')!==featureDir)
    fail('SDC-PRIVATE-PATH','controlled continuity feature package layout unsupported');
  mkdirSync(expectedRoot,{mode:0o700});
  let privateDirectory=repository.commonDir;
  for (const part of relative(repository.commonDir,expectedRoot).split(sep)) {
    privateDirectory=join(privateDirectory,part);const st=lstatSync(privateDirectory);
    if (!st.isDirectory() || st.isSymbolicLink() || realpathSync(privateDirectory)!==privateDirectory
        || (st.mode&0o077)!==0 || (typeof process.getuid==='function'&&st.uid!==process.getuid()))
      fail('SDC-PRIVATE-PATH','controlled preparation private directory unsafe');
  }
  mkdirSync(join(expectedRoot,'empty-hooks'),{mode:0o700});
  const handle=Object.freeze({}),record={handle,repository,fixtureRoot:expectedRoot,featureId,planPath,specPath,
    initialState:structuredClone(state),initialObservation:structuredClone(observed),publicSources:[],preimages:[],calls:[],stage:'preparing'};
  continuityMethodPreparations.set(handle,record);continuityMethodPreparationRoots.set(repository.primaryRoot,record);
  const companionPaths=[`${featureDir}/design.md`,`${featureDir}/traceability.md`],reportPath=`${featureDir}/review/method-design-review.md`,
    receiptPath=`${featureDir}/review/method-design-review-receipt.json`;
  const specBytes=Buffer.from('# Controlled continuity fixture technical specification\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | The package must receive a PASS verdict from an independent Critic before acceptance. | Source-consumed controlled method review; no native/model acceptance claim. |\n');
  continuityMethodWriteSource(record,specPath,specBytes,{replace:true});
  const language=state.continuity.runtime.humanFacingLanguage;
  const prdBytes=Buffer.from(`${PO_GATE_PRD_LANGUAGE_MARKER(language)}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${createHash('sha256').update(specBytes).digest('hex')} -->\n# Controlled continuity fixture PRD\nImplementation surface: \`src/index.mjs\`.\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(continuityMethodArchitecture())}\n\`\`\`\n`);
  continuityMethodWriteSource(record,planPath,prdBytes,{replace:true});
  for (const [path,bytes] of [[companionPaths[0],'# Controlled synthetic design\nOne owned source lifecycle; no external authority.\n'],
      [companionPaths[1],'| ID | Evidence |\n| --- | --- |\n| AC-1 | Actual consumed source review and owning Verify terminal. |\n'],
      [reportPath,'# Controlled method design review\nSynthetic test material after actual source reads; no model/native reviewer attribution.\n'],
      [`${featureDir}/acceptance.md`,'# Controlled fixture acceptance\nActual owning source lifecycle required.\n'],
      [`${featureDir}/result.md`,'# Controlled fixture result\nSource-producer evidence remains required before close.\n'],
      [`${featureDir}/owned-next-feature.md`,'# Controlled next-feature fixture\nOnly the genuine orphan-prefix transition.\n']])
    continuityMethodWriteSource(record,path,Buffer.from(bytes),{replace:!path.includes('/review/')});
  const source=path=>{const {size,...ref}=continuityMethodPublicRef(repository.primaryRoot,path);return ref;};
  const design=createDesignReviewReceipt({featureId,previous:null,sources:{prd:source(planPath),spec:source(specPath),companions:companionPaths.map(source)},
    reviewer:{runner:'codex',model:'controlled-method-synthetic'},report:source(reportPath),openFindingIds:[],reviewedAt:new Date().toISOString()});
  if (!design.ok) fail(design.code,'controlled design receipt producer refused');
  continuityMethodWriteSource(record,receiptPath,Buffer.from(design.bytes));
  mkdirSync(join(repository.primaryRoot,'docs/adr'),{recursive:true,mode:0o700});
  continuityMethodGit(repository,['add','--',featureDir]);
  continuityMethodGit(repository,['-c','user.name=AUTH Unit','-c','user.email=auth@example.invalid','commit','-q','-m',"test(pipeline): prepare controlled continuity source inputs\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true"]);
  const published=publishPoGateProfileReceipt({rootDir:repository.primaryRoot,
    userYamlText:readFileSync(join(repository.primaryRoot,'pipeline.user.yaml')),
    runtimeYamlText:readFileSync(join(repository.primaryRoot,'project/pipeline.yaml'))});
  if (!published.ok) fail('SDC-AUTHORITY-UNAVAILABLE','actual controlled profile publication refused');
  continuityMethodInvoke(record,['submit-plan','--by','controlled-method-author','--profile','feature']);
  continuityMethodInvoke(record,['present-plan','--by','controlled-method-presenter','--review-receipt',receiptPath]);
  const presented=continuityMethodState(repository.primaryRoot),requestPath=presented.planPresentation?.designApprovalRequestPath;
  if (typeof requestPath!=='string' || !/^scratch\/design-approval-request-[a-f0-9]{64}\.json$/.test(requestPath))
    fail('SDC-AUTHORITY-UNAVAILABLE','actual design request producer unavailable');
  const request=JSON.parse(readFileSync(continuityMethodPhysicalSource(repository.primaryRoot,requestPath)));
  const digest=request.approvalIntent?.sha256;
  if (!/^[a-f0-9]{64}$/.test(digest)) fail('SDC-AUTHORITY-CAS','actual design request intent malformed');
  const proof={schema:'pipeline.po-approval-proof.v1',intentSha256:digest,keyReference:signer.keyReference,
    publicKey:signer.publicKey,signatureBase64:sign(null,Buffer.from(digest),signer.privateKey).toString('base64')};
  continuityMethodWriteSource(record,requestPath.replace('request-','proof-'),Buffer.from(JSON.stringify(proof,null,2)+'\n'));
  continuityMethodInvoke(record,['approve-plan','--by','controlled-method-po','--design-approval-request',requestPath]);
  const approved=continuityMethodState(repository.primaryRoot),accepted=approved.planApproval?.acceptedContract;
  if (approved.planApproved!==true || !accepted?.path || !/^[a-f0-9]{64}$/.test(accepted.sha256)
      || continuityMethodPublicRef(repository.primaryRoot,accepted.path).sha256!==accepted.sha256)
    fail('SDC-AUTHORITY-CAS','genuine retained accepted contract readback unavailable');
  continuityMethodInvoke(record,['materialize-architecture']);
  const compiled=compileDecisionSummary(repository.primaryRoot);
  if (compiled.authorityStatus!=='source-validated') fail('SDC-AUTHORITY-UNAVAILABLE','actual architecture compiler unavailable');
  const manifestPath=`${featureDir}/lifecycle.json`;
  const artifact=(kind,path,authority,mutability,retention)=>({class:kind,path,
    sha256:continuityMethodPublicRef(repository.primaryRoot,path).sha256,authority,mutability,retention});
  const manifest={schema:'pipeline.feature-package.v1',feature:{id:featureId,rigor:2},state:'approved',
    artifacts:[artifact('prd',planPath,true,'mutable','active'),artifact('spec',specPath,true,'mutable','active'),
      artifact('acceptance',`${featureDir}/acceptance.md`,true,'mutable','active'),
      artifact('result',`${featureDir}/result.md`,true,'mutable','active'),
      artifact('candidate-evidence',accepted.path,false,'immutable','retain')],
    candidate:structuredClone(request.approvalIntent.value.candidate),supersedes:null};
  continuityMethodWriteSource(record,manifestPath,Buffer.from(JSON.stringify(manifest,null,2)+'\n'),{replace:true});
  const checkedPackage=validateFeaturePackage(repository.primaryRoot,manifestPath);
  if (!checkedPackage.ok) fail('SDC-AUTHORITY-UNAVAILABLE','actual controlled feature package validation refused');
  // Commit the genuine registered package before the distinct suite source candidate.
  const baselinePaths=[featureDir,'architecture','project/architecture-decisions.compiled.json'];
  continuityMethodGit(repository,['add','--',...baselinePaths]);
  continuityMethodGit(repository,['add','-f','--',accepted.path]);
  continuityMethodGit(repository,['-c','user.name=AUTH Unit','-c','user.email=auth@example.invalid','commit','-q','-m',"test(pipeline): register controlled continuity package\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true"]);
  // Bind only the existing calibration tiers the sanctioned transition writes.
  const calibrationInputs=CALIBRATION_PATHS
    .filter(path=>existsSync(join(repository.primaryRoot,path))).map(path=>{
      const ref=continuityMethodPublicRef(repository.primaryRoot,path);
      const value=JSON.parse(readFileSync(continuityMethodPhysicalSource(repository.primaryRoot,path)));
      if (!value || typeof value!=='object' || Array.isArray(value)
          || !continuityAuthorityEqual(continuityMethodPublicRef(repository.primaryRoot,path),ref))
        fail('SDC-AUTHORITY-CAS','controlled calibration preimage changed');
      return {path,ref,value};
    });
  // Enter the existing baseline-only lifecycle without changing calibration.
  continuityMethodInvoke(record,['set-phase','--phase','implementation']);
  // The existing approval-verified carrier selects only genuine committed tiers.
  continuityMethodInvoke(record,['configure-verify','--verify-command','node tests/unit.test.mjs']);
  const calibrationOutputs=calibrationInputs.map(({path,value})=>{
    const ref=continuityMethodPublicRef(repository.primaryRoot,path);
    const actual=JSON.parse(readFileSync(continuityMethodPhysicalSource(repository.primaryRoot,path)));
    if (!continuityAuthorityEqual(actual,{...value,verify:'node tests/unit.test.mjs'})
        || !continuityAuthorityEqual(continuityMethodPublicRef(repository.primaryRoot,path),ref))
      fail('SDC-AUTHORITY-CAS','controlled calibration output binding changed');
    return ref;
  });
  const implementation=continuityMethodState(repository.primaryRoot);
  if (derivePlanLifecycle(implementation).status!=='implementing')
    fail('SDC-AUTHORITY-CAS','actual implementation phase producer unavailable');
  // Calibration has its own narrow normal-hook commit, never a mixed delta.
  continuityMethodGit(repository,['add','--',...calibrationOutputs.map(ref=>ref.path)]);
  continuityMethodGit(repository,['-c','user.name=AUTH Unit','-c','user.email=auth@example.invalid','commit','-q','-m',"chore(pipeline): configure controlled continuity verification\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true"]);
  for (const ref of calibrationOutputs) {
    if (!continuityAuthorityEqual(continuityMethodPublicRef(repository.primaryRoot,ref.path),ref)
        || continuityMethodGit(repository,['rev-parse','HEAD:'+ref.path])
          !==continuityMethodGit(repository,['hash-object','--',ref.path]))
      fail('SDC-AUTHORITY-CAS','controlled committed calibration readback changed');
  }
  // The suite candidate still has exactly this genuine baseline as its parent.
  record.reviewBaseCommit=continuityMethodGit(repository,['rev-parse','HEAD']);
  continuityMethodPrepareVerifySuite(record);
  const paths=[featureDir,'architecture','project/architecture-decisions.compiled.json','tests/unit.test.mjs'];
  continuityMethodGit(repository,['add','--',...paths]);
  continuityMethodGit(repository,['add','-f','--',accepted.path]);
  continuityMethodGit(repository,['-c','user.name=AUTH Unit','-c','user.email=auth@example.invalid','commit','-q','-m',"test(pipeline): record approved controlled continuity artifacts\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true"]);
  for (const ref of calibrationOutputs) {
    if (!continuityAuthorityEqual(continuityMethodPublicRef(repository.primaryRoot,ref.path),ref)
        || continuityMethodGit(repository,['rev-parse','HEAD:'+ref.path])
          !==continuityMethodGit(repository,['hash-object','--',ref.path]))
      fail('SDC-AUTHORITY-CAS','controlled committed calibration readback changed');
    record.publicSources.push(ref);
  }
  if (continuityMethodGit(repository,['status','--porcelain','--untracked-files=all'])!=='')
    fail('SDC-AUTHORITY-CAS','controlled continuity setup left unbound public writes');
  record.repository=continuityMethodRoot(repository.primaryRoot);
  record.preparedState=structuredClone(continuityMethodState(repository.primaryRoot));
  record.preparedObservation=structuredClone(observeSessionCleanupState(repository.primaryRoot));
  record.publicSources=record.publicSources.filter(ref=>!ref.path.startsWith('scratch/'))
    .map(ref=>continuityMethodPublicRef(repository.primaryRoot,ref.path));
  for (const path of [accepted.path,'architecture/design-materialization.json','project/architecture-decisions.compiled.json',
      'pipeline.user.yaml','project/pipeline.yaml','project/critical-human-proof.json'])
    record.publicSources.push(continuityMethodPublicRef(repository.primaryRoot,path));
  record.acceptedRef=structuredClone(accepted);record.nextFeaturePlan=`${featureDir}/owned-next-feature.md`;record.manifestPath=manifestPath;
  record.stateRef=continuityMethodPublicRef(repository.primaryRoot,
    relative(repository.primaryRoot,statePathForMethod(repository.primaryRoot)).split(sep).join('/'));
  const provenance={schema:'pipeline.controlled-continuity-artifact-preparation.v1',repository:record.repository,featureId,
    stateRef:record.stateRef,acceptedRef:record.acceptedRef,publicSources:record.publicSources,verifySuite:record.verifySuite,reviewBaseCommit:record.reviewBaseCommit,calls:record.calls,
    assurance:'method-source-producers-synthetic-inputs',modelOrNativeAcceptance:false};
  const provenancePath=join(expectedRoot,'artifact-preparation.json');
  const fd=openSync(provenancePath,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try {writeFileSync(fd,canonicalJson(provenance));fsyncSync(fd);}finally {closeSync(fd);}
  record.provenanceRef=continuityAuthorityPrivateRef(record.repository,provenancePath);record.stage='prepared';
  return {preparationHandle:handle,repository:structuredClone(record.repository),featureId,
    stateRef:structuredClone(record.stateRef),provenanceRef:structuredClone(record.provenanceRef),
    sourceRefs:record.publicSources.map(ref=>({...ref})),verifySuite:structuredClone(record.verifySuite),assurance:'method-source-producers-synthetic-inputs',nativeAcceptance:false};
}

function continuityMethodReadPreparation({repository,preparationHandle,checkInitialState=true}) {
  const record=continuityMethodPreparations.get(preparationHandle);
  if (!record || record.stage!=='prepared' || continuityMethodPreparationRoots.get(repository.primaryRoot)!==record
      || !continuityAuthorityEqual(record.repository,continuityAuthorityRepository(repository)))
    fail('SDC-AUTHORITY-UNAVAILABLE','genuine exact source-owned preparation required');
  const path=join(repository.commonDir,record.provenanceRef.path.slice(5));
  if (!continuityAuthorityEqual(continuityAuthorityPrivateRef(repository,path),record.provenanceRef)
      || (checkInitialState&&!continuityAuthorityEqual(continuityMethodPublicRef(repository.primaryRoot,record.stateRef.path),record.stateRef)))
    fail('SDC-AUTHORITY-CAS','controlled preparation source changed');
  for (const ref of record.publicSources) {
    if (!continuityAuthorityEqual(continuityMethodPublicRef(repository.primaryRoot,ref.path),ref))
      fail('SDC-AUTHORITY-CAS','controlled preparation public source changed');
  }
  if (record.methodDispatchHandle) {
    const method=inspectSourceOwnedControlledMethodDispatchHandle({methodDispatchHandle:record.methodDispatchHandle});
    if (!continuityAuthorityEqual(method.repository,record.repository)) fail('SDC-METHOD-DISPATCH-CAS','METHOD preparation continuation changed');
  }
  return record;
}

// Private preparation ownership is the sole METHOD constructor entry.
export function inspectControlledMethodContinuityDispatchPreparation(input) {
  if (!exactKeys(input,new Set(['repository','preparationHandle'])))
    fail('SDC-METHOD-DISPATCH-INPUT','closed private METHOD preparation input required');
  const {repository,preparationHandle}=input;
  const record=continuityMethodReadPreparation({repository,preparationHandle});
  continuityMethodAssertBeforeAuthority(record.repository);
  if (!record.verifySuite || record.methodDispatchHandle || !/^[a-f0-9]{40}$/.test(record.reviewBaseCommit??''))
    fail('SDC-METHOD-DISPATCH-UNAVAILABLE','unconsumed genuine METHOD preparation required');
  if (continuityMethodGit(repository,['rev-parse','HEAD^'])!==record.reviewBaseCommit)
    fail('SDC-METHOD-DISPATCH-CAS','genuine suite source commit parent changed');
  const accepted=readSanctionedAcceptedContract({dir:repository.primaryRoot,envelopePath:record.acceptedRef.path});
  if (!accepted.ok || accepted.envelopeSha256!==record.acceptedRef.sha256
      || accepted.authorityBasis!=='signature' || accepted.cryptographicallyAuthenticated!==true)
    fail('SDC-METHOD-DISPATCH-UNAVAILABLE','actual accepted signature preparation unavailable');
  return Object.freeze({repository:structuredClone(record.repository),featureId:record.featureId,
    fixtureRoot:record.fixtureRoot,preparationRef:structuredClone(record.provenanceRef),
    reviewBaseCommit:record.reviewBaseCommit,specRef:continuityMethodPublicRef(repository.primaryRoot,record.specPath),
    manifestPath:record.manifestPath,acceptedRef:structuredClone(record.acceptedRef),verifySuite:structuredClone(record.verifySuite)});
}

// One pre-reservation diagnostic registration continuation, never held rebase.
export function completeControlledMethodContinuityDispatchPreparation(input) {
  if (!exactKeys(input,new Set(['preparationHandle','methodDispatchHandle'])))
    fail('SDC-METHOD-DISPATCH-INPUT','closed private METHOD continuation input required');
  const {preparationHandle,methodDispatchHandle}=input;
  const record=continuityMethodPreparations.get(preparationHandle);
  if (!record || record.stage!=='prepared' || record.methodDispatchHandle
      || continuityMethodPreparationRoots.get(record.repository.primaryRoot)!==record)
    fail('SDC-METHOD-DISPATCH-UNAVAILABLE','private unconsumed preparation required');
  const observed=inspectSourceOwnedControlledMethodDispatchHandle({methodDispatchHandle});
  if (!continuityAuthorityEqual(observed.previousRepository,record.repository)
      || observed.featureId!==record.featureId || observed.reviewBaseCommit!==record.reviewBaseCommit
      || !continuityAuthorityEqual(observed.preparationRef,record.provenanceRef)
      || !continuityAuthorityEqual(observed.reviewCandidate,record.repository.candidate))
    fail('SDC-METHOD-DISPATCH-CAS','METHOD continuation does not own original preparation');
  continuityMethodAssertBeforeAuthority(observed.repository);
  const originalManifest=record.publicSources.find(ref=>ref.path===record.manifestPath);
  if (!originalManifest || !continuityAuthorityEqual(originalManifest,observed.manifestBefore)
      || observed.manifestAfter.path!==record.manifestPath
      || !continuityAuthorityEqual(continuityMethodPublicRef(record.repository.primaryRoot,record.stateRef.path),record.stateRef))
    fail('SDC-METHOD-DISPATCH-CAS','pre-reservation METHOD state/manifest preimage changed');
  for (const ref of record.publicSources.filter(ref=>ref.path!==record.manifestPath))
    if (!continuityAuthorityEqual(continuityMethodPublicRef(record.repository.primaryRoot,ref.path),ref))
      fail('SDC-METHOD-DISPATCH-CAS','unrelated preparation source changed');
  const fresh=continuityMethodRoot(record.repository.primaryRoot);
  if (!continuityAuthorityEqual(fresh,observed.repository))
    fail('SDC-METHOD-DISPATCH-CAS','actual diagnostic registration repository changed');
  record.repository=fresh;
  record.publicSources=record.publicSources.map(ref=>ref.path===record.manifestPath?structuredClone(observed.manifestAfter):ref);
  for (const ref of observed.evidenceRefs.filter(ref=>ref.path!==record.manifestPath))record.publicSources.push(structuredClone(ref));
  record.methodDispatchHandle=methodDispatchHandle;
  return Object.freeze({repository:structuredClone(record.repository),featureId:record.featureId,
    methodDispatch:observed,assurance:'controlled-source-method',productionDispatchAuthority:false});
}

// Read-only inter-module bridge. This reads actual private source ownership; it
// cannot construct an operation, grant a caller phase or recover a native actor.
export function inspectControlledMethodContinuityCarrierContext({repository,operationHandle,executionHandle,memberRef}) {
  const port=createOnboardingContinuityAuthorityProducerPort({repository}),data=continuityAuthorityPorts.get(port);
  const operation=continuityAuthorityOperation(data,operationHandle);
  if (operation.legacy || operation.phase!=='armed' || operation.executionHandle!==executionHandle
      || continuityAuthorityExecutions.get(executionHandle)?.operation!==operation
      || !continuityAuthorityEqual(operation.expectedMemberRef,memberRef))
    fail('SDC-AUTHORITY-CAS','controlled carrier original owning operation changed');
  const current=continuityAuthorityCurrent(data,operation.requesterHandle);
  if (current.assurance!=='controlled-unit-method')
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled carrier cannot claim native requester authority');
  continuityAuthorityCheckJournals(operation);
  const memberPath=join(repository.commonDir,memberRef.path.slice(5));
  if (!continuityAuthorityEqual(continuityAuthorityPrivateRef(repository,memberPath),memberRef))
    fail('SDC-AUTHORITY-CAS','controlled carrier member source changed');
  const member=JSON.parse(assertPrivateCleanupFile(memberPath,'controlled carrier member'));
  const observed=port.observeOperation(operationHandle);
  if (member.producerId!=='onboarding-continuity' || member.phase!=='armed'
      || member.bindingSha256!==observed.bindingSha256 || !continuityAuthorityEqual(member.association,observed.association)
      || !continuityAuthorityEqual(member.kinds,observed.kinds) || !continuityAuthorityEqual(member.sourceFacts,observed.sourceFacts))
    fail('SDC-AUTHORITY-CAS','controlled carrier exact source member observation changed');
  const preparation=continuityMethodPreparationRoots.get(repository.primaryRoot);
  if (!preparation) fail('SDC-AUTHORITY-UNAVAILABLE','actual source-owned carrier preparation unavailable');
  const record=continuityMethodReadPreparation({repository,preparationHandle:preparation.handle,checkInitialState:false});
  const state=continuityMethodState(repository.primaryRoot);
  const acceptedRef=state.planApproval?.acceptedContract;
  if (state.activeFeature?.id!==record.featureId || state.activeFeature.planPath!==record.planPath
      || state.planApproved!==true || derivePlanLifecycle(state).status!=='implementing'
      || !acceptedRef?.path || !/^[a-f0-9]{64}$/.test(acceptedRef.sha256)
      || continuityMethodPublicRef(repository.primaryRoot,acceptedRef.path).sha256!==acceptedRef.sha256)
    fail('SDC-AUTHORITY-CAS','controlled carrier source-approved feature changed');
  const accepted=readSanctionedAcceptedContract({dir:repository.primaryRoot,envelopePath:acceptedRef.path});
  if (!accepted.ok || accepted.envelopeSha256!==acceptedRef.sha256
      || accepted.authorityBasis!=='signature' || accepted.cryptographicallyAuthenticated!==true)
    fail('SDC-AUTHORITY-UNAVAILABLE','actual controlled carrier accepted signature envelope unavailable');
  const active=inspectSourceOwnedCurrentAuthorityContext({repository});
  if (active.status!=='bound' || active.requesterHandle!==operation.requesterHandle
      || active.assurance!=='controlled-unit-method' || !active.currentInvocationHandle
      || !/^[a-f0-9]{64}$/.test(active.invocationBindingSha256))
    fail('SDC-AUTHORITY-UNAVAILABLE','actual current carrier invocation unavailable');
  return Object.freeze({repository:structuredClone(repository),featureId:record.featureId,planPath:record.planPath,specPath:record.specPath,
    manifestPath:record.manifestPath,acceptedRef:structuredClone(acceptedRef),preparationRef:structuredClone(record.provenanceRef),
    publicSources:record.publicSources.map(ref=>({...ref})),verifySuite:structuredClone(record.verifySuite),methodDispatch:record.methodDispatchHandle?inspectSourceOwnedControlledMethodDispatchHandle({methodDispatchHandle:record.methodDispatchHandle}):null,operation:observed,memberRef:structuredClone(memberRef),
    currentRequester:structuredClone(current),invocationBindingSha256:active.invocationBindingSha256,assurance:'controlled-unit-method'});
}
