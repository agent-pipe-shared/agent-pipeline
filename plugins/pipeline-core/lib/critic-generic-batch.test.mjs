// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import {registerTestCaseCompletion} from "./test-case-completion.mjs";
import {spawn,spawnSync} from "node:child_process";
import {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync,chmodSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {isSuccessfulSpawn} from "./successful-spawn.mjs";
import {produceCriticDiagnostic} from "./critic-diagnostic-producer.mjs";
import {registerGenericCriticBatch,appendGenericCriticBatchCorrection,readGenericCriticBatchAdmission,assertFeatureCriticReviewUnitOwnership,reserveFeatureCriticReviewUnitOwnership,readCriticReviewUnit} from "./critic-generic-batch.mjs";
import {admitSessionCriticReview,finalizeSessionCriticReview,runSessionCriticFinalizerCli} from "../scripts/session-critic-finalizer.mjs";
import {sha256Canonical,CRITIC_DISPATCH_LIMITS} from "./review-economy.mjs";
import {readConsumedSessionAdmission,prepareCandidatePacket,claimCandidatePacket,sha256,canonicalJson} from "../scripts/critic-packet-preflight.mjs";
import {readCriticCourseAdmission} from "./critic-course-admission.mjs";
import {derivePoGateRepositoryFingerprint} from "./po-gate-authority.mjs";
import {inspectGenericCriticBatchRecovery,recoverGenericCriticBatchEmptyStore} from "./critic-generic-batch.mjs";
import {readdirSync,readlinkSync,fsyncSync,renameSync} from "node:fs";
import * as CGB from "./critic-generic-batch.mjs";
import {releaseCriticPacket} from "./critic-packet-release.mjs";

const completionCaseIds = Object.freeze(["CGB001", "CGB002", "CGB003", "CGB004", "CGB005", "CGB006", "CGB007", "CGB008", "CGB009", "CGB010", "CGB011", "CGB012", "CGB013", "CGB014", "CGB015", "CGB016", "CGB017", "CGB018", "CGB019", "CGB020", "CGB021", "CGB022", "CGB023", "CGB024", "CGB025", "CGB026", "CGB027", "CGB028", "CGB029", "CGB030", "CGB031", "CGB032", "CGB033", "CGB034", "CGB035", "CGB036", "CGB037", "CGB038", "CGB039", "CGB040", "CGB041", "CGB042"]);
const completionCases = [];
function test(name,run) { completionCases.push({id:completionCaseIds[completionCases.length],name,run}); }
function unit(overrides = {}) {
  return {schema:"pipeline.critic-review-unit.v1", kind:"related-fixes",
    purpose:"Repair one delivery boundary across the affected consumers", specPath:"specs/spec.md",
    logicalWorkIds:["AC-1","AC-2"], criterionIds:["AC-1","AC-2"],
    deliveryBoundary:{mainRef:"refs/heads/main"}, singletonRationale:null, ...overrides};
}
test("singleton requires explicit substantial or urgent rationale; duplicates cannot game membership",()=>{
  for(const kind of ["related-fixes","independent-delivery","urgent-isolated-risk"]){
    const fx=fixture({unitOverride:{kind,logicalWorkIds:["AC-1"],criterionIds:["AC-1"]}});
    try{rejected(()=>register(fx,declaration(fx,{logicalWorkIds:["AC-1"]})),"CGB-SINGLETON-RATIONALE");}finally{rmSync(fx.root,{recursive:true,force:true});}
  }
  for(const kind of ["independent-delivery","urgent-isolated-risk"]){
    const fx=fixture({unitOverride:{kind,logicalWorkIds:["AC-1"],criterionIds:["AC-1"],singletonRationale:"Independently deployed risk boundary requires isolated review"}});
    try{assert.ok(register(fx,declaration(fx,{logicalWorkIds:["AC-1"]})).batchRef);rejected(()=>register(fx,declaration(fx,{logicalWorkIds:["AC-1","AC-1"]})),"CGB-SHAPE");}finally{rmSync(fx.root,{recursive:true,force:true});}
  }
});
function review(fx,member,round,pass=false){
  const preflight={status:"packet-ready",base:{commit:fx.reviewBase??fx.base},candidate:{commit:fx.candidate,tree:git(fx.root,["rev-parse",`${fx.candidate}^{tree}`])},
    spec:{path:"specs/spec.md"},guardrails:[{path:".claude/pipeline.yaml"}],coordinatorOnly:{courseAdmission:null},
    dispatch:{requiredNextGate:"session-critic-dispatch",reviewerInput:{rulesetSha:fx.base}}};
  const options={preflightInput:{root:fx.root,evidencePaths:["evidence/verify.json"]},taskId:fx.taskId,projectId:"pipeline",sessionId:`session-round-${round}`,packetId:String(round).repeat(32),
    route:{routeId:"session-critic",runner:"codex",adapter:"session-functional-equivalent",provider:"openai",modelTier:"higher-capability",effortTier:"xhigh"},
    genericBatchRef:{...member.batchRef,memberSha256:member.memberSha256},allowCallerAuthoredFallback:true};
  const deps={preflightCriticDispatchFn:()=>preflight,modelRoleEnvironment:{}};
  const admitted=admitSessionCriticReview(options,deps);assert.equal(admitted.status,"admitted");
  const verdict={findings:[],deliberately_not_flagged:["scope"],trajectory_verdict:"consistent",trajectory_evidence:"controlled fixture inspected",briefing_violations:[],pass};
  const final=finalizeSessionCriticReview({...options,verdict},deps);assert.equal(final.status,"completed");
  const consumed=readConsumedSessionAdmission({controlRoot:join(fx.root,".git/agent-pipeline/critic-packets"),packetId:options.packetId});
  assert.deepEqual(consumed.receipt,final.receipt);
  return {packetId:options.packetId,packetDigest:final.receipt.packetDigest,receiptSha256:sha256(canonicalJson(final.receipt))};
}
test("one full and shared-limit changed diff corrections use consumed immediate parent and refuse budget reset",()=>{
  const fx=fixture();try{
    let member=register(fx),parent=review(fx,member,1);const origin=declaration(fx);fx.taskId="correction-owner";
    rejected(()=>register(fx,{...origin,logicalWorkIds:["AC-1","AC-2","AC-3"]}),"CGB-REVIEW-UNIT-BINDING");
    for(let round=2;round<=CRITIC_DISPATCH_LIMITS.criticRounds;round++){
      const prior=fx.candidate;writeFileSync(join(fx.root,"repair.txt"),`correction ${round}\n`);git(fx.root,["add","repair.txt"]);git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm",`repair ${round}`]);fx.candidate=git(fx.root,["rev-parse","HEAD"]);fx.reviewBase=prior;
      writeFileSync(join(fx.root,"evidence/verify.json"),JSON.stringify(produceCriticDiagnostic({root:fx.root,candidate:fx.candidate,specPath:"specs/spec.md",guardrailPaths:[".claude/pipeline.yaml"],command:[process.execPath,"-e","console.log(\"targeted pass\")"],logPath:`evidence/targeted-${round}.log`})));
      const correction={...declaration(fx),baseCommit:prior,changedBehaviorClaims:["repair-boundary"],pathInvariantMap:{"repair.txt":["AC-1"]},coordinatorImpactConfirmed:true,trustBoundaryChanged:false,impactAmbiguous:false,evidencePaths:["evidence/verify.json"]};
      rejected(()=>appendGenericCriticBatchCorrection({repoRoot:fx.root,controlRoot:join(fx.root,".git/agent-pipeline/critic-packets"),batchRef:member.batchRef,parent,correction:{...correction,taskId:origin.taskId}}),"CGB-CORRECTION-OWNER");
      member=appendGenericCriticBatchCorrection({repoRoot:fx.root,controlRoot:join(fx.root,".git/agent-pipeline/critic-packets"),batchRef:member.batchRef,parent,correction});
      parent=review(fx,member,round,false);
      rejected(()=>register(fx,declaration(fx)),"CGB-CONFLICT");
    }
    assert.equal(CRITIC_DISPATCH_LIMITS.criticRounds,4);
    // D190: the cap gates a full request only; diff rounds continue past it until a consumed PASS (Toolbox CGB-BUDGET at round 3).
    for(const round of [5,6]){
      const prior=fx.candidate;writeFileSync(join(fx.root,"repair.txt"),`correction ${round}\n`);git(fx.root,["add","repair.txt"]);git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm",`repair ${round}`]);fx.candidate=git(fx.root,["rev-parse","HEAD"]);fx.reviewBase=prior;
      writeFileSync(join(fx.root,"evidence/verify.json"),JSON.stringify(produceCriticDiagnostic({root:fx.root,candidate:fx.candidate,specPath:"specs/spec.md",guardrailPaths:[".claude/pipeline.yaml"],command:[process.execPath,"-e","console.log(\"targeted pass\")"],logPath:`evidence/targeted-${round}.log`})));
      const correction={...declaration(fx),baseCommit:prior,changedBehaviorClaims:["repair-boundary"],pathInvariantMap:{"repair.txt":["AC-1"]},coordinatorImpactConfirmed:true,trustBoundaryChanged:false,impactAmbiguous:false,evidencePaths:["evidence/verify.json"]};
      member=appendGenericCriticBatchCorrection({repoRoot:fx.root,controlRoot:join(fx.root,".git/agent-pipeline/critic-packets"),batchRef:member.batchRef,parent,correction});
      parent=review(fx,member,round,round===6);
    }
    // Round 6 passed; what a PASS does to later commits is pinned in the next case (D199).
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("a consumed PASS stops a re-review of the same candidate and continues as a diff round on real commits after it (D199)",()=>{
 const fx=fixture();try{const member=register(fx),parent=review(fx,member,1,true);const prior=fx.candidate;
 const same={...declaration(fx),baseCommit:prior,changedBehaviorClaims:["repair-boundary"],pathInvariantMap:{"repair.txt":["AC-1"]},coordinatorImpactConfirmed:true,trustBoundaryChanged:false,impactAmbiguous:false,evidencePaths:["evidence/verify.json"]};
 rejected(()=>appendGenericCriticBatchCorrection({repoRoot:fx.root,controlRoot:join(fx.root,".git/agent-pipeline/critic-packets"),batchRef:member.batchRef,parent,correction:same}),"CGB-PASS-STOPS");
 writeFileSync(join(fx.root,"repair.txt"),"real change after pass\n");git(fx.root,["add","repair.txt"]);git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","after pass"]);fx.candidate=git(fx.root,["rev-parse","HEAD"]);fx.reviewBase=prior;fx.taskId="correction-owner";
 writeFileSync(join(fx.root,"evidence/verify.json"),JSON.stringify(produceCriticDiagnostic({root:fx.root,candidate:fx.candidate,specPath:"specs/spec.md",guardrailPaths:[".claude/pipeline.yaml"],command:[process.execPath,"-e","console.log(\"targeted pass\")"],logPath:"evidence/targeted-after-pass.log"})));
 const correction={...declaration(fx),baseCommit:prior,changedBehaviorClaims:["repair-boundary"],pathInvariantMap:{"repair.txt":["AC-1"]},coordinatorImpactConfirmed:true,trustBoundaryChanged:false,impactAmbiguous:false,evidencePaths:["evidence/verify.json"]};
 const next=appendGenericCriticBatchCorrection({repoRoot:fx.root,controlRoot:join(fx.root,".git/agent-pipeline/critic-packets"),batchRef:member.batchRef,parent,correction});
 const round2=review(fx,next,2,false);
 assert.ok(round2.packetId,"the diff round after a PASS is admitted and finalized");
 ac108CorrectionKeyCase();
 }finally{rmSync(fx.root,{recursive:true,force:true});}
});
// AC-108: a correction request needs no trustBoundaryChanged, a supplied value has no effect, and impactAmbiguous true still refuses a diff round. It runs inside the D199 case above
// (the case-completion id list of this file is closed, so a new case would need a policy edit outside this change).
function ac108CorrectionKeyCase(){
 const fx=fixture();try{let member=register(fx),parent=review(fx,member,1);fx.taskId="correction-owner";
 const correct=(round,tail)=>{const prior=fx.candidate;writeFileSync(join(fx.root,"repair.txt"),`correction ${round}\n`);git(fx.root,["add","repair.txt"]);git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm",`repair ${round}`]);fx.candidate=git(fx.root,["rev-parse","HEAD"]);fx.reviewBase=prior;
  writeFileSync(join(fx.root,"evidence/verify.json"),JSON.stringify(produceCriticDiagnostic({root:fx.root,candidate:fx.candidate,specPath:"specs/spec.md",guardrailPaths:[".claude/pipeline.yaml"],command:[process.execPath,"-e","console.log(\"targeted pass\")"],logPath:`evidence/targeted-${round}.log`})));
  return {...declaration(fx),baseCommit:prior,changedBehaviorClaims:["repair-boundary"],pathInvariantMap:{"repair.txt":["AC-1"]},coordinatorImpactConfirmed:true,...tail,evidencePaths:["evidence/verify.json"]};};
 const append=(correction)=>appendGenericCriticBatchCorrection({repoRoot:fx.root,controlRoot:join(fx.root,".git/agent-pipeline/critic-packets"),batchRef:member.batchRef,parent,correction});
 // Round 2: the key is absent (a new request).
 member=append(correct(2,{impactAmbiguous:false}));parent=review(fx,member,2,false);
 // Round 3: an old-shape request that carries true is a plain diff round.
 member=append(correct(3,{trustBoundaryChanged:true,impactAmbiguous:false}));parent=review(fx,member,3,false);
 // Round 4: impactAmbiguous true is never a diff round, with or without the old key.
 const ambiguous=correct(4,{impactAmbiguous:true});
 rejected(()=>append(ambiguous),"CGB-DELTA");
 rejected(()=>append({...ambiguous,trustBoundaryChanged:false}),"CGB-DELTA");
 }finally{rmSync(fx.root,{recursive:true,force:true});}
}
function declaration(fx, overrides={}) {
  return {taskId:fx.taskId,baseCommit:fx.base,candidateCommit:fx.candidate,
    logicalWorkIds:["AC-1","AC-2"],specPath:"specs/spec.md",guardrailPaths:[".claude/pipeline.yaml"],
    signedQualityImportAnchor:null,reviewUnitPath:"specs/review-unit.json",...overrides};
}
function register(fx,d=declaration(fx)) {
  const controlRoot=join(fx.root,".git/agent-pipeline/critic-packets");
  mkdirSync(controlRoot,{recursive:true,mode:0o700});
  chmodSync(join(fx.root,".git/agent-pipeline"),0o700); chmodSync(controlRoot,0o700);
  return registerGenericCriticBatch({repoRoot:fx.root,controlRoot,declaration:d});
}
function rejected(action,code) {assert.throws(action,e=>e.code===code);}
test("miniitem without committed review purpose is refused; delivered record alone does not launch review",()=>{
  const fx=fixture(); try {
    const d=declaration(fx); delete d.reviewUnitPath;
    rejected(()=>register(fx,d),"CGB-REVIEW-UNIT-REQUIRED");
    assert.equal(existsSync(join(fx.root,".git/agent-pipeline/critic-packets/generic-batches/repository.json")),false);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("predeclared integrated coherent purpose admits and exact replay retains budget identity",()=>{
  const fx=fixture();try{const first=register(fx);const next=register(fx);assert.deepEqual(next.batchRef,first.batchRef);assert.equal(next.replay,true);
    const r=JSON.parse(readFileSync(join(fx.root,".git/agent-pipeline/critic-packets/generic-batches",first.batchRef.batchId,"registration.json")));
    assert.equal(r.schema,"pipeline.critic-generic-batch.v2");assert.equal(r.declaredScope.reviewUnit.declaration.kind,"related-fixes");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("fixed membership and range cannot drift on replay",()=>{
  const fx=fixture();try{register(fx);
    rejected(()=>register(fx,declaration(fx,{logicalWorkIds:["AC-1"]})),"CGB-REVIEW-UNIT-BINDING");
    rejected(()=>register(fx,declaration(fx,{baseCommit:fx.recordCommit})),"CGB-CONFLICT");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("worker branch completion requires Main integration before first full review",()=>{
  const fx=fixture();try{git(fx.root,["branch","worker",fx.candidate]);git(fx.root,["reset","--hard",fx.base]);
    rejected(()=>register(fx),"CGB-MAIN-INTEGRATION");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("purpose declared after work is refused",()=>{
  const fx=fixture();try{writeFileSync(join(fx.root,"specs/review-unit.json"),JSON.stringify(unit({purpose:"new purpose after work"})));fx.candidate=commit(fx.root,"late declaration");
    rejected(()=>register(fx),"CGB-REVIEW-UNIT-BINDING");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("finalizer CLI versioned registration requires bound purpose and exposes no completion auto-trigger",()=>{
 const fx=fixture();try{mkdirSync(join(fx.root,"scratch"));const path=join(fx.root,"scratch/register.json");
 writeFileSync(path,JSON.stringify({schema:"pipeline.critic-generic-batch-registration-request.v1",declaration:declaration(fx)}));
 assert.equal(runSessionCriticFinalizerCli(["register-batch","--root",fx.root,"--request","scratch/register.json"]).output.code,"SCF-REVIEW-UNIT-REQUEST");
 writeFileSync(path,JSON.stringify({schema:"pipeline.critic-generic-batch-registration-request.v2",declaration:declaration(fx)}));
 const result=runSessionCriticFinalizerCli(["register-batch","--root",fx.root,"--request","scratch/register.json"]);assert.equal(result.exitCode,0);assert.ok(result.output.batchRef);
 const dir=join(fx.root,".git/agent-pipeline/critic-packets/generic-batches",result.output.batchRef.batchId);assert.equal(existsSync(join(dir,"full-admission.json")),false);
 }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("legacy sealed accounting remains readable but cannot grant a new method admission",()=>{
 const fx=fixture();try{
  const registered=register(fx),controlRoot=join(fx.root,".git/agent-pipeline/critic-packets"),store=join(controlRoot,"generic-batches"),dir=join(store,registered.batchRef.batchId);
  const registration=JSON.parse(readFileSync(join(dir,"registration.json")));delete registration.registrationSha256;registration.schema="pipeline.critic-generic-batch.v1";delete registration.declaredScope.reviewUnit;
  const batchRef={batchId:registered.batchRef.batchId,registrationSha256:sha256Canonical(registration)};
  writeFileSync(join(dir,"registration.json"),canonicalJson({...registration,registrationSha256:batchRef.registrationSha256}));
  writeFileSync(join(dir,"registration-complete.json"),canonicalJson({schema:"pipeline.critic-generic-registration-complete.v1",batchRef}));
  const member=JSON.parse(readFileSync(join(dir,"members",`${registered.memberSha256}.json`)));delete member.recordSha256;member.registrationSha256=batchRef.registrationSha256;const memberSha256=sha256Canonical(member);
  const put=(path,value)=>{writeFileSync(path,canonicalJson(value));chmodSync(path,0o600);};
  put(join(dir,"members",`${memberSha256}.json`),{...member,recordSha256:memberSha256});put(join(dir,"members",`${memberSha256}.complete.json`),{schema:"pipeline.critic-generic-member-complete.v1",memberSha256});
  for(const id of registration.declaredScope.logicalWorkIds)put(join(store,"logical",`${sha256Canonical(id)}.json`),{schema:"pipeline.critic-generic-index.v1",kind:"logical",identity:id,batchRef});
  const target=registration.originTargets[0];put(join(store,"origins",`${sha256Canonical(target)}.json`),{schema:"pipeline.critic-generic-index.v1",kind:"origins",identity:target,batchRef});
  const packetId="a".repeat(32);prepareCandidatePacket({repoRoot:fx.root,controlRoot,packetId,taskId:fx.taskId,projectId:"pipeline",baseCommit:fx.base,candidateCommit:fx.candidate,rulesetOid:fx.base,trigger:"T1",
    route:{routeId:"legacy-check",runner:"codex",adapter:"session-functional-equivalent",provider:"openai",modelTier:"higher-capability",effortTier:"xhigh",assurance:"functional-equivalent-read-only; OS isolation not asserted",projectionDigest:"a".repeat(64)},references:[{kind:"spec",path:"specs/spec.md"},{kind:"guardrail",path:".claude/pipeline.yaml"}],evidencePaths:["evidence/verify.json"]});
  rejected(()=>readGenericCriticBatchAdmission({controlRoot,packetId,batchRef,memberSha256}),"CGB-REVIEW-UNIT-REQUIRED");
 }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("feature ownership shares sealed generic work IDs; unrelated declared work remains unclaimed",()=>{
 const fx=fixture();try{
  const courseKey="e".repeat(64),logicalWorkIds=["AC-1","AC-2"];
  assert.equal(assertFeatureCriticReviewUnitOwnership({repoRoot:fx.root,courseKey,logicalWorkIds}).claimed,false);
  register(fx);
  rejected(()=>assertFeatureCriticReviewUnitOwnership({repoRoot:fx.root,courseKey,logicalWorkIds}),"CGB-CONFLICT");
  rejected(()=>assertFeatureCriticReviewUnitOwnership({repoRoot:fx.root,courseKey,logicalWorkIds:["AC-1","AC-3"]}),"CGB-CONFLICT");
  assert.equal(assertFeatureCriticReviewUnitOwnership({repoRoot:fx.root,courseKey,logicalWorkIds:["AC-3","AC-4"]}).claimed,false);
 }finally{rmSync(fx.root,{recursive:true,force:true});}
});
function git(root, args, options = {}) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", ...options });
  assert.equal(isSuccessfulSpawn(result), true, result.stderr);
  return String(result.stdout ?? "").trim();
}
function commit(root, message) {
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]);
  return git(root, ["rev-parse", "HEAD"]);
}
// C30F-G4B: featureLate writes the whole feature package (manifest, Spec, review unit) in a commit AFTER the base, like the successor of a discarded feature whose review starts before its manifest exists.
function fixture({ rootCandidate = false, targetedExitCode = 0, taskId = "nova-b-lnd5", unitOverride = {}, feature = false, featureLate = false, featureSupersedes = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), "session-critic-finalizer-"));
  git(root, ["init", "-q", "-b", "main"]);
  mkdirSync(join(root, ".claude"));
  mkdirSync(join(root, "specs"));
  mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  writeFileSync(join(root, "specs", "spec.md"), "# Spec\nAC-1 AC-2\n");
  writeFileSync(join(root, "specs", "review-unit.json"), JSON.stringify(unit(unitOverride)));
  const writeFeature=()=>{
    const directory=join(root,"specs/course-feature");
    mkdirSync(join(directory,"design"),{recursive:true}); mkdirSync(join(directory,"evidence"));
    writeFileSync(join(directory,"spec.md"),"# Feature spec\nAC-1 AC-2\n");
    const reviewUnit=JSON.stringify(unit({...unitOverride,specPath:"specs/course-feature/spec.md"}));
    writeFileSync(join(directory,"design/critic-review-unit.json"),reviewUnit);
    const artifacts=[{class:"spec",path:"specs/course-feature/spec.md",authority:true},
      {class:"design",path:"specs/course-feature/design/critic-review-unit.json",sha256:sha256(reviewUnit),authority:false,mutability:"immutable",retention:"retain"}];
    writeFileSync(join(directory,"lifecycle.json"),`${JSON.stringify({schema:"pipeline.feature-package.v1",feature:{id:"course-feature"},state:"approved",artifacts,...(featureSupersedes===null?{}:{supersedes:featureSupersedes})})}\n`);
    writeFileSync(join(root,".claude/pipeline.json"),JSON.stringify({project:"fixture",verify:"node verify.mjs"}));
    writeFileSync(join(root,".claude/settings.json"),JSON.stringify({fixture:true}));
  };
  if(feature&&!featureLate)writeFeature();
  const emptyTree = git(root, ["hash-object", "-t", "tree", "--stdin"], { input: "" });
  const base = rootCandidate ? emptyTree : commit(root, "base");
  if(feature&&featureLate){writeFeature();commit(root,"introduce the feature package");}
  if (!rootCandidate) writeFileSync(join(root, "specs", "spec.md"), "# Spec\nAC-1 AC-2\nSource candidate.\n");
  if(feature)writeFileSync(join(root,"specs/course-feature/spec.md"),"# Feature spec\nAC-1 AC-2\nSource candidate.\n");
  const historicalCandidate = commit(root, rootCandidate ? "root source candidate" : "source candidate");
  const recordPath = `evidence/dispatch-record-${taskId}.json`;
  const record = {
    schema: "pipeline.dispatch-record.v3",
    taskId,
    agentType: "default",
    model: "gpt-5.6-luna",
    effort: "medium",
    rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0",
    dispatcher: "elephant",
    outcome: "completed",
    commits: [historicalCandidate],
    candidateCommit: historicalCandidate,
    resultSha256: "a".repeat(64),
    log: [{ phase: "verify", toolUseCount: 1 }],
    report: { text: "done", changedFiles: ["specs/spec.md"] },
    criticRequired: {
      schema: "pipeline.critic-required-decision.v1",
      trigger: {
        schema: "pipeline.critic-trigger-input.v1",
        rigorLevel: 2,
        riskClass: "high",
        riskFlag: true,
        diff: { mechanical: false, architecture: false, guardrails: true, security: false },
      },
      appliedRow: "T1",
    },
  };
  const recordBytes = `${JSON.stringify(record, null, 2)}\n`;
  writeFileSync(join(root, recordPath), recordBytes);
  writeFileSync(join(root, "evidence/dispatch-record-correction-owner.json"), JSON.stringify({...record,taskId:"correction-owner"}));
  const recordCommit = commit(root, "persist authored dispatch record");
  writeFileSync(join(root, "specs", "spec.md"), "# Spec\nAC-1 AC-2\nDescendant candidate.\n");
  if(feature)writeFileSync(join(root,"specs/course-feature/spec.md"),"# Feature spec\nAC-1 AC-2\nDescendant candidate.\n");
  const candidate = commit(root, "descendant candidate");
  const tree = git(root, ["rev-parse", `${candidate}^{tree}`]);
  writeFileSync(join(root, "evidence", "verify.json"), `${JSON.stringify(produceCriticDiagnostic({ root, candidate, specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml"], command: [process.execPath, "-e", `console.log('fixture targeted result'); process.exit(${targetedExitCode})`], logPath: "evidence/targeted.log" }))}\n`);
  return { root, base, historicalCandidate, recordCommit, candidate, tree, taskId, recordPath, recordBytes };
}

test("generated pipeline JSON is an exact committed guardrail reference",()=>{
  const fx=fixture();try{
    const calibration=JSON.stringify({project:"fixture",verify:"node verify.mjs"});
    writeFileSync(join(fx.root,".claude/pipeline.json"),calibration);
    fx.candidate=commit(fx.root,"generated manifest");
    const d=declaration(fx,{guardrailPaths:[".claude/pipeline.json"]});
    const result=register(fx,d);
    assert.equal(result.replay,false);
    const saved=JSON.parse(readFileSync(join(fx.root,".git/agent-pipeline/critic-packets/generic-batches",result.batchRef.batchId,"registration.json")));
    assert.deepEqual(saved.declaredScope.guardrails.map(row=>[row.path,row.sha256]),[[".claude/pipeline.json",sha256(calibration)]]);
    rejected(()=>register(fx,{...d,guardrailPaths:[".claude/credentials.json"]}),"CGB-REFERENCE");
    // C20 w252 (G20-10): the refusal names the path, its role and the rule instead of the bare batch text.
    assert.throws(()=>register(fx,{...d,guardrailPaths:[".claude/settings.json"]}),e=>e.code==="CGB-REFERENCE"
      &&e.message.includes("guardrail path \".claude/settings.json\"")&&e.message.includes(".claude/pipeline.yaml and .claude/pipeline.json")
      &&!e.message.includes("Generic Critic batch is unavailable"));
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("rejected guardrail leaves no held transaction and retry can register",()=>{
  const fx=fixture();try{
    const controlRoot=join(fx.root,".git/agent-pipeline/critic-packets");
    rejected(()=>register(fx,declaration(fx,{guardrailPaths:[".claude/missing.json"]})),"CGB-REFERENCE");
    assert.equal(existsSync(join(controlRoot,"generic-batches/transaction.lock")),false);
    // C20 w252 (G20-10): an uncommitted reference names itself and the repair.
    assert.throws(()=>register(fx,declaration(fx,{guardrailPaths:["docs/not-committed.md"]})),e=>e.code==="CGB-REFERENCE"
      &&e.message.includes("\"docs/not-committed.md\" is not a regular committed file")&&e.message.includes("Commit it first"));
    assert.equal(existsSync(join(controlRoot,"generic-batches/transaction.lock")),false);
    assert.ok(register(fx).batchRef);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("live owner and partial effects keep a digest-bound transaction hold",async()=>{
  const fx=fixture();try{
    const controlRoot=join(fx.root,".git/agent-pipeline/critic-packets");
    const store=join(controlRoot,"generic-batches");
    mkdirSync(store,{recursive:true,mode:0o700});
    chmodSync(join(fx.root,".git/agent-pipeline"),0o700);
    chmodSync(controlRoot,0o700); chmodSync(store,0o700);
    for(const name of ["logical","origins"])mkdirSync(join(store,name),{mode:0o700});
    const commonDir=join(fx.root,".git");
    const repository={schema:"pipeline.critic-generic-repository.v1",repoRoot:fx.root,commonDir,
      repositoryFingerprint:derivePoGateRepositoryFingerprint({gitCommonDir:commonDir,primaryRoot:fx.root})};
    const file=join(store,"repository.json");
    writeFileSync(file,canonicalJson(repository),{mode:0o600});
    const lock=join(store,"transaction.lock");
    const child=spawn(process.execPath,["--input-type=module","-e",
      "import {mkdirSync,rmdirSync} from 'node:fs'; mkdirSync(process.argv[1],{mode:0o700}); console.log('held'); process.stdin.once('data',()=>{rmdirSync(process.argv[1]); process.exit(0);});",lock],
      {stdio:["pipe","pipe","pipe"]});
    try {
    await new Promise((resolve,reject)=>{child.stdout.once("data",bytes=>bytes.toString().includes("held")?resolve():reject(new Error("holder not ready")));child.once("error",reject);child.once("exit",()=>reject(new Error("holder exited before inspection")));});
    const inspected=inspectGenericCriticBatchRecovery({controlRoot});
    assert.equal(inspected.status,"empty-store-held");
    rejected(()=>recoverGenericCriticBatchEmptyStore({controlRoot,digestSha256:"0".repeat(64)}),"CGB-RECOVERY-STALE");
    writeFileSync(join(store,"logical/foreign.json"),"{}");
    const partial=inspectGenericCriticBatchRecovery({controlRoot});
    assert.equal(partial.status,"partial-held");
    assert.notEqual(partial.digestSha256,inspected.digestSha256);
    rejected(()=>recoverGenericCriticBatchEmptyStore({controlRoot,digestSha256:inspected.digestSha256}),"CGB-RECOVERY-STALE");
    rejected(()=>recoverGenericCriticBatchEmptyStore({controlRoot,digestSha256:partial.digestSha256}),"CGB-RECOVERY-PARTIAL");
    rmSync(join(store,"logical/foreign.json"));
    rejected(()=>recoverGenericCriticBatchEmptyStore({controlRoot,digestSha256:inspected.digestSha256}),"CGB-RECOVERY-OWNER-UNPROVEN");
    assert.equal(existsSync(lock),true);
    } finally {
      const exit=new Promise(resolve=>child.once("exit",resolve));
      child.stdin.write("release\n");
      assert.equal(await exit,0);
    }
    assert.equal(existsSync(lock),false);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("feature reserve validates packet guardrails before store effects and can retry",()=>{
  const fx=fixture({feature:true});try{
    const featureRoot=join(fx.root,"specs/course-feature");
    const logPath="specs/course-feature/evidence/targeted.log";
    const jsonPath="specs/course-feature/evidence/diagnostic.json";
    const diagnostic=produceCriticDiagnostic({root:fx.root,candidate:fx.candidate,
      specPath:"specs/course-feature/spec.md",command:[process.execPath,"-e","console.log('feature fixture pass')"],
      logPath:"evidence/feature-targeted.log"});
    const log=readFileSync(join(fx.root,"evidence/feature-targeted.log"));
    writeFileSync(join(fx.root,logPath),log);
    diagnostic.targeted.log.path=logPath;
    const bytes=`${JSON.stringify(diagnostic)}\n`;
    writeFileSync(join(fx.root,jsonPath),bytes);
    const manifestPath=join(featureRoot,"lifecycle.json");
    const manifest=JSON.parse(readFileSync(manifestPath));
    for(const [path,content] of [[logPath,log],[jsonPath,bytes]])manifest.artifacts.push({class:"candidate-evidence",path,
      sha256:sha256(content),authority:false,mutability:"immutable",retention:"retain"});
    writeFileSync(manifestPath,`${JSON.stringify(manifest)}\n`);
    // The evidence transport admits exactly the manifest and its declared members. The
    // generic fixture's untracked root captures must not ride into this registration commit.
    git(fx.root,["add","specs/course-feature/lifecycle.json",logPath,jsonPath]);
    git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","register feature diagnostic"]);
    const registrationCommit=git(fx.root,["rev-parse","HEAD"]);
    const courseInput={repoRoot:fx.root,featureId:"course-feature",baseCommit:fx.base,candidateCommit:fx.candidate,
      registrationCommit,requestedMode:"full",acceptedReference:null,criterionLocator:null,deltaRequestPath:null};
    const projection=readCriticCourseAdmission(courseInput);
    assert.equal(projection.decision.status,"admitted",JSON.stringify(projection.decision));
    const {decision,...subject}=projection;
    const controlRoot=join(fx.root,".git/agent-pipeline/critic-packets");
    mkdirSync(controlRoot,{recursive:true,mode:0o700});
    chmodSync(join(fx.root,".git/agent-pipeline"),0o700);chmodSync(controlRoot,0o700);
    const route={routeId:"feature-fixture",runner:"codex",adapter:"session-functional-equivalent",provider:"openai",
      modelTier:"higher-capability",effortTier:"xhigh",assurance:"functional-equivalent-read-only; OS isolation not asserted",projectionDigest:"a".repeat(64)};
    const preflightSha256="b".repeat(64);
    const sessionBinding={schema:"pipeline.session-critic-packet-binding.v1",sessionId:"feature-fixture",preflightSha256,
      assurance:route.assurance,freshContext:true,historyInherited:false,mayDelegate:false};
    const reserveFor=(packetId,guardrail)=>{
      prepareCandidatePacket({repoRoot:fx.root,controlRoot,packetId,taskId:fx.taskId,projectId:"pipeline",
        baseCommit:fx.base,candidateCommit:fx.candidate,rulesetOid:fx.base,route,sessionBinding,
        references:[{kind:"spec",path:"specs/course-feature/spec.md"},{kind:"guardrail",path:guardrail}]});
      claimCandidatePacket({controlRoot,packetId,adapter:route.adapter,claimantNonce:"c".repeat(64)});
      return reserveFeatureCriticReviewUnitOwnership({repoRoot:fx.root,controlRoot,packetId,preflightSha256,courseInput,
        sourceSha256:sha256Canonical(subject),decisionSha256:sha256Canonical(decision)});
    };
    rejected(()=>reserveFor("d".repeat(32),".claude/settings.json"),"CGB-REFERENCE");
    assert.equal(existsSync(join(controlRoot,"generic-batches/transaction.lock")),false);
    assert.ok(reserveFor("e".repeat(32),".claude/pipeline.json").reservation);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
// AC-245 / AGY2-H05: a transaction whose process died must leave a lock that a typed, digest-bound
// recovery can release, but only when the recorded owner is provably gone on this same host and the
// transaction left no partial publication. The holder below is a REAL second process running the real
// registration; it is parked inside the transaction (after the store skeleton exists, before the first
// batch id is drawn) so the test can observe the owner record the code itself wrote and then kill it.
async function abandonedHolder(fx){
  const controlRoot=join(fx.root,".git/agent-pipeline/critic-packets"),store=join(controlRoot,"generic-batches");
  mkdirSync(controlRoot,{recursive:true,mode:0o700});
  chmodSync(join(fx.root,".git/agent-pipeline"),0o700);chmodSync(controlRoot,0o700);
  const lock=join(store,"transaction.lock"),ownerFile=join(lock,"owner.json");
  const payload=JSON.stringify({repoRoot:fx.root,controlRoot,declaration:declaration(fx)});
  const child=spawn(process.execPath,["--input-type=module","-e",
    "import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';import {existsSync,writeSync} from 'node:fs';"
    +"const [,moduleUrl,ownerPath,input]=process.argv.slice(1);const real=crypto.randomBytes;"
    +"crypto.randomBytes=(...a)=>{if(existsSync(ownerPath)){writeSync(1,'held\\n');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);}return real(...a);};"
    +"syncBuiltinESMExports();const m=await import(moduleUrl);m.registerGenericCriticBatch(JSON.parse(input));",
    fx.root,new URL("./critic-generic-batch.mjs",import.meta.url).href,ownerFile,payload],{stdio:["ignore","pipe","pipe"]});
  let errors="";child.stderr.on("data",b=>{errors+=b;});
  await new Promise((resolve,reject)=>{
    child.stdout.on("data",b=>{if(String(b).includes("held"))resolve();});
    child.once("error",reject);
    child.once("exit",code=>reject(new Error(`the transaction owner ended (${code}) without holding a lock owner record: ${errors.slice(0,400)}`)));
  });
  const alive=()=>child.exitCode===null&&child.signalCode===null;
  const kill=async()=>{if(!alive())return;const gone=new Promise(done=>child.once("exit",done));child.kill("SIGKILL");await gone;};
  return {child,alive,kill,controlRoot,store,lock,ownerFile,owner:JSON.parse(readFileSync(ownerFile,"utf8"))};
}
function processStartTicks(pid){const text=readFileSync(`/proc/${pid}/stat`,"utf8");return text.slice(text.lastIndexOf(")")+2).trim().split(/\s+/u)[19];}
test("a transaction records its owner; a live owner keeps the hold and a killed same-host owner without effects is recovered",async()=>{
  const fx=fixture();let holder=null;try{
    holder=await abandonedHolder(fx);
    const {owner,controlRoot}=holder;
    assert.equal(owner.schema,"pipeline.critic-generic-batch-lock-owner.v1");
    assert.equal(owner.pid,holder.child.pid);
    if(process.platform==="linux"){
      assert.equal(owner.processStart,processStartTicks(owner.pid));
      assert.equal(owner.bootId,readFileSync("/proc/sys/kernel/random/boot_id","utf8").trim().toLowerCase());
    }
    const inspected=inspectGenericCriticBatchRecovery({controlRoot});
    assert.equal(inspected.status,"empty-store-held");
    rejected(()=>recoverGenericCriticBatchEmptyStore({controlRoot,digestSha256:inspected.digestSha256}),"CGB-RECOVERY-OWNER-LIVE");
    assert.equal(existsSync(holder.lock),true);
    await holder.kill();
    assert.equal(inspectGenericCriticBatchRecovery({controlRoot}).digestSha256,inspected.digestSha256);
    const released=recoverGenericCriticBatchEmptyStore({controlRoot,digestSha256:inspected.digestSha256});
    assert.equal(released.status,"released");
    assert.equal(existsSync(holder.lock),false);
    assert.deepEqual(readdirSync(holder.store).sort(),["logical","origins","repository.json"]);
    rejected(()=>recoverGenericCriticBatchEmptyStore({controlRoot,digestSha256:inspected.digestSha256}),"CGB-RECOVERY-NOT-HELD");
    assert.ok(register(fx).batchRef);
  }finally{if(holder)await holder.kill();rmSync(fx.root,{recursive:true,force:true});}
});
test("owner identity is judged conservatively: foreign, unreadable or ownerless holds stay refused; a reused pid or an earlier boot is gone; partial effects are preserved",async()=>{
  const fx=fixture();let holder=null;try{
    holder=await abandonedHolder(fx);
    const real=holder.owner,{controlRoot}=holder;
    await holder.kill();
    const hold=owner=>{rmSync(holder.lock,{recursive:true,force:true});mkdirSync(holder.lock,{mode:0o700});chmodSync(holder.lock,0o700);
      if(owner!==null)writeFileSync(holder.ownerFile,canonicalJson(owner),{mode:0o600});};
    const attempt=()=>recoverGenericCriticBatchEmptyStore({controlRoot,digestSha256:inspectGenericCriticBatchRecovery({controlRoot}).digestSha256});
    const refused=(owner,code)=>{hold(owner);rejected(attempt,code);assert.equal(existsSync(holder.lock),true);};
    const released=owner=>{hold(owner);assert.equal(attempt().status,"released");assert.equal(existsSync(holder.lock),false);};
    refused({...real,hostId:"f".repeat(64)},"CGB-RECOVERY-OWNER-FOREIGN");
    refused({...real,machineId:"e".repeat(64)},"CGB-RECOVERY-OWNER-FOREIGN");
    refused({...real,platform:"plan9"},"CGB-RECOVERY-OWNER-FOREIGN");
    refused({...real,extra:true},"CGB-RECOVERY-OWNER-UNPROVEN");
    refused({...real,pid:0},"CGB-RECOVERY-OWNER-UNPROVEN");
    refused({...real,nonce:"short"},"CGB-RECOVERY-OWNER-UNPROVEN");
    refused(null,"CGB-RECOVERY-OWNER-UNPROVEN");
    if(process.platform==="linux"){
      const mine=processStartTicks(process.pid);
      refused({...real,pid:process.pid,processStart:mine},"CGB-RECOVERY-OWNER-LIVE");
      released({...real,pid:process.pid,processStart:String(Number(mine)+1)});
      released({...real,pid:process.pid,processStart:mine,bootId:"00000000-0000-0000-0000-000000000000"});
      let namespace=null;try{namespace=readlinkSync("/proc/self/ns/pid");}catch{}
      if(namespace!==null)refused({...real,pid:process.pid,processStart:mine,pidNamespace:"pid:[1]"},"CGB-RECOVERY-OWNER-FOREIGN");
    }
    hold(real);
    writeFileSync(join(holder.store,"logical/foreign.json"),"{}");
    const partial=inspectGenericCriticBatchRecovery({controlRoot});
    assert.equal(partial.status,"partial-held");
    rejected(()=>recoverGenericCriticBatchEmptyStore({controlRoot,digestSha256:partial.digestSha256}),"CGB-RECOVERY-PARTIAL");
    assert.equal(existsSync(holder.lock),true);
    assert.equal(existsSync(join(holder.store,"logical/foreign.json")),true);
  }finally{if(holder)await holder.kill();rmSync(fx.root,{recursive:true,force:true});}
});
function unitInput(fx,overrides={}){return {repoRoot:fx.root,baseCommit:fx.base,candidateCommit:fx.candidate,specPath:"specs/spec.md",logicalWorkIds:["AC-1","AC-2"],reviewUnitPath:"specs/review-unit.json",...overrides};}
// Builds history where the review unit is absent at `pre`, present from `decl`, with `candidate` after it; main points at candidate.
function lateDeclarationFixture(){
  const fx=fixture();const root=fx.root;
  git(root,["checkout","-q","--orphan","pre"]);git(root,["rm","-rqf","."]);
  mkdirSync(join(root,"specs"),{recursive:true});writeFileSync(join(root,"specs/spec.md"),"# Spec\nAC-1 AC-2\n");
  const pre=commit(root,"pre without unit");
  writeFileSync(join(root,"specs/review-unit.json"),JSON.stringify(unit()));
  const decl=commit(root,"late unit declaration");
  writeFileSync(join(root,"specs/spec.md"),"# Spec\nAC-1 AC-2\nwork\n");
  const candidate=commit(root,"work after declaration");
  git(root,["branch","-f","main",candidate]);git(root,["checkout","-q","main"]);
  return {...fx,pre,decl,lateCandidate:candidate};
}
test("D165-PF75A default declarationCommit equals base: result and reference identical to the absent option",()=>{
  const fx=fixture();try{
    const plain=readCriticReviewUnit(unitInput(fx));
    const explicit=readCriticReviewUnit(unitInput(fx,{declarationCommit:fx.base}));
    assert.deepEqual(explicit,plain);assert.equal(plain.reference.commit,fx.base);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D165-PF75A declarationCommit later than base admits a unit absent at base and binds the blob at declarationCommit",()=>{
  const fx=lateDeclarationFixture();try{
    const input=unitInput(fx,{baseCommit:fx.pre,candidateCommit:fx.lateCandidate});
    assert.throws(()=>readCriticReviewUnit(input));
    const result=readCriticReviewUnit({...input,declarationCommit:fx.decl});
    assert.equal(result.reference.commit,fx.decl);
    assert.equal(result.reference.blobOid,git(fx.root,["rev-parse",`${fx.decl}:specs/review-unit.json`]));
    assert.equal(result.declaration.kind,"related-fixes");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D165-PF75A unit changed between declarationCommit and candidate is refused",()=>{
  const fx=lateDeclarationFixture();try{
    writeFileSync(join(fx.root,"specs/review-unit.json"),JSON.stringify(unit({purpose:"changed after declaration"})));
    const candidate=commit(fx.root,"unit changed");
    rejected(()=>readCriticReviewUnit(unitInput(fx,{baseCommit:fx.pre,candidateCommit:candidate,declarationCommit:fx.decl})),"CGB-REVIEW-UNIT-BINDING");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D165-PF75A declarationCommit that is not an ancestor of the candidate is refused",()=>{
  const fx=fixture();try{
    const side=git(fx.root,["commit-tree",`${fx.base}^{tree}`,"-p",fx.base,"-m","side commit"],{env:{...process.env,GIT_AUTHOR_NAME:"Test",GIT_AUTHOR_EMAIL:"test@example.invalid",GIT_COMMITTER_NAME:"Test",GIT_COMMITTER_EMAIL:"test@example.invalid"}});
    assert.notEqual(side,fx.base);
    rejected(()=>readCriticReviewUnit(unitInput(fx,{declarationCommit:side})),"CGB-REVIEW-UNIT-BINDING");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D165-PF75A malformed declarationCommit fails the review-unit binding",()=>{
  const fx=fixture();try{
    const blob=git(fx.root,["rev-parse",`${fx.base}:specs/review-unit.json`]);
    for(const bad of ["not-an-oid","ABCDEF".repeat(7)+"ABCD",fx.base.slice(0,12),"0".repeat(40),blob,fx.tree])
      rejected(()=>readCriticReviewUnit(unitInput(fx,{declarationCommit:bad})),"CGB-REVIEW-UNIT-BINDING");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
const FEAT_REF="refs/heads/feat/x";
function featFixture(){return fixture({unitOverride:{deliveryBoundary:{mainRef:FEAT_REF}}});}
test("D-W7M feat/ mainRef is accepted when the primary checkout is on main and the candidate is its ancestor",()=>{
  const fx=featFixture();try{
    assert.equal(git(fx.root,["symbolic-ref","HEAD"]),"refs/heads/main");
    const result=readCriticReviewUnit(unitInput(fx));
    assert.equal(result.declaration.deliveryBoundary.mainRef,FEAT_REF);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D-W7M feat/ mainRef is refused when the primary checkout sits on an unrelated branch",()=>{
  const fx=featFixture();try{
    git(fx.root,["checkout","-q","-b","other"]);
    rejected(()=>readCriticReviewUnit(unitInput(fx)),"CGB-MAIN-INTEGRATION");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D-W7M feat/ mainRef is refused when the candidate is not an ancestor of the primary main",()=>{
  const fx=featFixture();try{
    git(fx.root,["reset","-q","--hard",fx.base]);
    rejected(()=>readCriticReviewUnit(unitInput(fx)),"CGB-MAIN-INTEGRATION");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D-W7M a non-feat/ mainRef that differs from the primary checkout stays refused",()=>{
  for(const ref of ["refs/heads/release/x","refs/heads/featx","refs/heads/other","refs/tags/feat/x","refs/heads/feat/"]){
    const fx=fixture({unitOverride:{deliveryBoundary:{mainRef:ref}}});
    try{rejected(()=>readCriticReviewUnit(unitInput(fx)),"CGB-MAIN-INTEGRATION");}finally{rmSync(fx.root,{recursive:true,force:true});}
  }
});
function registeredTargets(fx,result){return JSON.parse(readFileSync(join(fx.root,".git/agent-pipeline/critic-packets/generic-batches",result.batchRef.batchId,"registration.json")));}
test("D56 a host-observed local dispatch binding yields the authored-delivery target kind",()=>{
  const fx=fixture();try{
    const result=registeredTargets(fx,register(fx));
    assert.equal(result.originTargets[0].kind,"authored-delivery");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D56 an orchestrator-attested local dispatch binding yields the orchestrator-attested-delivery target kind",()=>{
  const fx=fixture();try{
    const text="done";
    const record={schema:"pipeline.dispatch-record.v4",taskId:fx.taskId,agentType:"default",model:"gpt-5.6-luna",effort:"medium",
      rulesetSha:"b7797309cf6abe175fd52b0a8749d82b43714ea0",dispatcher:"elephant",outcome:"completed",
      commits:[fx.historicalCandidate],candidateCommit:fx.historicalCandidate,resultSha256:sha256(text),
      log:[{phase:"verify",toolUseCount:1}],report:{text,changedFiles:["specs/spec.md"]},
      criticRequired:{schema:"pipeline.critic-required-decision.v1",trigger:{schema:"pipeline.critic-trigger-input.v1",rigorLevel:2,riskClass:"high",riskFlag:true,diff:{mechanical:false,architecture:false,guardrails:true,security:false}},appliedRow:"T1"},
      outcomeClassification:{schema:"pipeline.dispatch-outcome-classification.v1",kind:"orchestrator-attested"},
      attestation:{schema:"pipeline.dispatch-orchestrator-attestation.v1",assurance:"orchestrator-attested",briefingSha256:"1".repeat(64),handbackSha256:"2".repeat(64)}};
    writeFileSync(join(fx.root,fx.recordPath),`${JSON.stringify(record,null,2)}\n`);
    fx.candidate=commit(fx.root,"attested record rewrite");
    const result=registeredTargets(fx,register(fx));
    assert.equal(result.originTargets[0].kind,"orchestrator-attested-delivery");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
// D58: a Windows directory fsync answers EPERM for every directory; the write itself is already durable.
function withIo(patch,run){
  const io=CGB.genericCriticBatchIo;const saved={...io};
  try{Object.assign(io,patch);return run();}finally{Object.assign(io,saved);}
}
function eperm(code="EPERM"){return ()=>{const e=new Error(`${code} simulated`);e.code=code;throw e;};}
const realFsync=fsyncSync;
test("D58 directory fsync EPERM on win32 completes the write and register succeeds",()=>{
  const fx=fixture();try{
    const result=withIo({platform:"win32",fsyncDirFn:eperm("EPERM")},()=>register(fx));
    assert.ok(result.batchRef);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D58 the same directory fsync EPERM on linux still fails CGB-PHYSICAL and names EPERM and the step",()=>{
  const fx=fixture();try{
    assert.throws(()=>withIo({platform:"linux",fsyncDirFn:eperm("EPERM")},()=>register(fx)),e=>e.code==="CGB-PHYSICAL"&&e.cause==="EPERM"&&e.step==="directory-fsync"&&!/\//u.test(`${e.cause}${e.step}`));
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D58 a non-EPERM directory fsync error still fails even on win32",()=>{
  const fx=fixture();try{
    assert.throws(()=>withIo({platform:"win32",fsyncDirFn:eperm("EIO")},()=>register(fx)),e=>e.code==="CGB-PHYSICAL"&&e.cause==="EIO"&&e.step==="directory-fsync");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D58 a file fsync EPERM stays strict on win32",()=>{
  const fx=fixture();try{
    assert.throws(()=>withIo({platform:"win32",fsyncFileFn:eperm("EPERM"),fsyncDirFn:realFsync},()=>register(fx)),e=>e.code==="CGB-PHYSICAL"&&e.cause==="EPERM"&&e.step==="file-fsync");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("D58 default seams equal today's behaviour: real platform and real fsync",()=>{
  const io=CGB.genericCriticBatchIo;
  assert.equal(io.platform,process.platform);
  assert.equal(io.fsyncDirFn,fsyncSync);
  assert.equal(io.fsyncFileFn,fsyncSync);
});
// PF-94 c19: a feature-course batch built through the real reserve path (claimed, not consumed).
function reservedCourse(fx){return reserveCourseRound(fx,registerCourseDiagnostic(fx),"e".repeat(32));}
function registerCourseDiagnostic(fx,suffix=""){
  const logPath=`specs/course-feature/evidence/targeted${suffix}.log`,jsonPath=`specs/course-feature/evidence/diagnostic${suffix}.json`;
  const diagnostic=produceCriticDiagnostic({root:fx.root,candidate:fx.candidate,specPath:"specs/course-feature/spec.md",
    command:[process.execPath,"-e","console.log('feature fixture pass')"],logPath:`evidence/feature-targeted${suffix}.log`});
  const log=readFileSync(join(fx.root,`evidence/feature-targeted${suffix}.log`));
  writeFileSync(join(fx.root,logPath),log);diagnostic.targeted.log.path=logPath;
  const bytes=`${JSON.stringify(diagnostic)}\n`;writeFileSync(join(fx.root,jsonPath),bytes);
  const manifestPath=join(fx.root,"specs/course-feature/lifecycle.json"),manifest=JSON.parse(readFileSync(manifestPath));
  for(const [path,content] of [[logPath,log],[jsonPath,bytes]])manifest.artifacts.push({class:"candidate-evidence",path,sha256:sha256(content),authority:false,mutability:"immutable",retention:"retain"});
  writeFileSync(manifestPath,`${JSON.stringify(manifest)}\n`);
  git(fx.root,["add","specs/course-feature/lifecycle.json",logPath,jsonPath]);
  git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","register feature diagnostic"]);
  const registrationCommit=git(fx.root,["rev-parse","HEAD"]);
  return {repoRoot:fx.root,featureId:"course-feature",baseCommit:fx.base,candidateCommit:fx.candidate,registrationCommit,requestedMode:"full",acceptedReference:null,criterionLocator:null,deltaRequestPath:null};
}
function reserveCourseRound(fx,courseInput,packetId){
  const projection=readCriticCourseAdmission(courseInput),{decision,...subject}=projection;
  const controlRoot=join(fx.root,".git/agent-pipeline/critic-packets");
  mkdirSync(controlRoot,{recursive:true,mode:0o700});chmodSync(join(fx.root,".git/agent-pipeline"),0o700);chmodSync(controlRoot,0o700);
  const route={routeId:"feature-fixture",runner:"codex",adapter:"session-functional-equivalent",provider:"openai",modelTier:"higher-capability",effortTier:"xhigh",assurance:"functional-equivalent-read-only; OS isolation not asserted",projectionDigest:"a".repeat(64)};
  const preflightSha256="b".repeat(64);
  const sessionBinding={schema:"pipeline.session-critic-packet-binding.v1",sessionId:"feature-fixture",preflightSha256,assurance:route.assurance,freshContext:true,historyInherited:false,mayDelegate:false};
  prepareCandidatePacket({repoRoot:fx.root,controlRoot,packetId,taskId:fx.taskId,projectId:"pipeline",baseCommit:fx.base,candidateCommit:fx.candidate,rulesetOid:fx.base,route,sessionBinding,
    references:[{kind:"spec",path:"specs/course-feature/spec.md"},{kind:"guardrail",path:".claude/pipeline.json"}]});
  claimCandidatePacket({controlRoot,packetId,adapter:route.adapter,claimantNonce:"c".repeat(64)});
  reserveFeatureCriticReviewUnitOwnership({repoRoot:fx.root,controlRoot,packetId,preflightSha256,courseInput,sourceSha256:sha256Canonical(subject),decisionSha256:sha256Canonical(decision)});
  return {controlRoot,courseKey:projection.courseIdentity.courseKey,base:{repoRoot:fx.root,controlRoot,logicalWorkIds:["AC-1","AC-2"]}};
}
test("PF94 c19 takeover refuses only the SAME course key; another key keeps the history/open checks; the conflict text names the earlier key",()=>{
  const fx=fixture({feature:true});try{
    const c=reservedCourse(fx),other="9".repeat(64);
    const thrown=fn=>{try{fn();}catch(e){return e;}return null;};
    const same=CGB.inspectFeatureCourseTakeover({...c.base,courseKey:c.courseKey,courseHistoryRegistered:false});
    assert.equal(same.originKind,"feature-course");
    assert.equal(same.refusalCode,"CGB-TAKEOVER-COURSE");
    assert.ok(same.repair.includes("delta mode")&&!same.repair.includes("--add-review-lineage"),same.repair);
    assert.equal(thrown(()=>CGB.supersedeFeatureCourseTakeover({...c.base,courseKey:c.courseKey,courseHistoryRegistered:false,digestSha256:same.digestSha256,reason:"r"}))?.code,"CGB-TAKEOVER-COURSE");
    assert.equal(CGB.inspectFeatureCourseTakeover({...c.base,courseKey:other,courseHistoryRegistered:true}).refusalCode,"CGB-TAKEOVER-HISTORY");
    assert.equal(CGB.inspectFeatureCourseTakeover({...c.base,courseKey:other,courseHistoryRegistered:false}).refusalCode,"CGB-TAKEOVER-OPEN");
    const conflict=thrown(()=>assertFeatureCriticReviewUnitOwnership({repoRoot:fx.root,courseKey:other,logicalWorkIds:["AC-1","AC-2"]}));
    assert.equal(conflict?.code,"CGB-CONFLICT");
    assert.ok(conflict.message.includes("earlier course key of this feature")&&conflict.message.includes("no registered lineage"),conflict.message);
    // C73 G5 (B21): the text also names the typed release of a round's own stuck packet and the rule that a Critic output is never released (an existing case: this file's case-id list is closed).
    assert.ok(conflict.message.includes("inspect-course-takeover")&&conflict.message.includes("supersede-course-takeover"),"the takeover verbs stay named");
    assert.ok(conflict.message.includes("prepare-dispatch.mjs critic-round close")&&conflict.message.includes("--folder <the folder the prepare step printed> --release"),conflict.message);
    assert.ok(conflict.message.includes("holds no Critic output")&&conflict.message.includes("never released"),conflict.message);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("PF95 CGB035 inspect lists every origins entry of the old batch (feature-course and delivery target) and they enter the digest",()=>{
  const fx=fixture({feature:true});try{
    const c=reservedCourse(fx),other="9".repeat(64);
    const origins=join(fx.root,".git/agent-pipeline/critic-packets/generic-batches/origins");
    const inspect=()=>CGB.inspectFeatureCourseTakeover({...c.base,courseKey:other,courseHistoryRegistered:true});
    const full=inspect();
    assert.deepEqual(full.originEntries.map(e=>e.kind).sort(),["authored-delivery","feature-course"]);
    assert.deepEqual(full.originEntries.map(e=>e.file),[...full.originEntries.map(e=>e.file)].sort());
    assert.ok(full.originEntries.every(e=>e.file===`${e.file.slice(0,64)}.json`&&readdirSync(origins).includes(e.file)));
    const delivery=full.originEntries.find(e=>e.kind==="authored-delivery").file;
    renameSync(join(origins,delivery),join(fx.root,"moved-delivery.json"));
    const without=inspect();
    assert.deepEqual(without.originEntries.map(e=>e.kind),["feature-course"]);
    assert.notEqual(without.digestSha256,full.digestSha256);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("a CGB-BUDGET refusal names its reason: a correction on a batch without an admitted round says the full review comes first",()=>{
 const fx=fixture();try{const member=register(fx),prior=fx.candidate;
 writeFileSync(join(fx.root,"repair.txt"),"change\n");git(fx.root,["add","repair.txt"]);git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","change"]);fx.candidate=git(fx.root,["rev-parse","HEAD"]);fx.reviewBase=prior;fx.taskId="correction-owner";
 writeFileSync(join(fx.root,"evidence/verify.json"),JSON.stringify(produceCriticDiagnostic({root:fx.root,candidate:fx.candidate,specPath:"specs/spec.md",guardrailPaths:[".claude/pipeline.yaml"],command:[process.execPath,"-e","console.log(\"targeted pass\")"],logPath:"evidence/targeted-budget-detail.log"})));
 const correction={...declaration(fx),baseCommit:prior,changedBehaviorClaims:["repair-boundary"],pathInvariantMap:{"repair.txt":["AC-1"]},coordinatorImpactConfirmed:true,trustBoundaryChanged:false,impactAmbiguous:false,evidencePaths:["evidence/verify.json"]};
 assert.throws(()=>appendGenericCriticBatchCorrection({repoRoot:fx.root,controlRoot:join(fx.root,".git/agent-pipeline/critic-packets"),batchRef:member.batchRef,parent:null,correction}),e=>e.code==="CGB-BUDGET"&&/no admitted round yet/u.test(e.message)&&/full review/u.test(e.message));
 }finally{rmSync(fx.root,{recursive:true,force:true});}
});
// W7 course takeover of an unregistrable round: a feature-course batch whose only packet is really admitted and consumed (no stand-ins).
function consumedCourseRound(fx){
  const logPath="specs/course-feature/evidence/targeted.log",jsonPath="specs/course-feature/evidence/diagnostic.json";
  const diagnostic=produceCriticDiagnostic({root:fx.root,candidate:fx.candidate,specPath:"specs/course-feature/spec.md",guardrailPaths:[".claude/pipeline.yaml"],
    command:[process.execPath,"-e","process.exit(0)"],logPath:"evidence/feature-consumed.log"});
  const log=readFileSync(join(fx.root,"evidence/feature-consumed.log"));
  writeFileSync(join(fx.root,logPath),log);diagnostic.targeted.log.path=logPath;
  const bytes=`${JSON.stringify(diagnostic)}\n`;writeFileSync(join(fx.root,jsonPath),bytes);
  const manifestPath=join(fx.root,"specs/course-feature/lifecycle.json"),manifest=JSON.parse(readFileSync(manifestPath));
  for(const [path,content] of [[logPath,log],[jsonPath,bytes]])manifest.artifacts.push({class:"candidate-evidence",path,sha256:sha256(content),authority:false,mutability:"immutable",retention:"retain"});
  writeFileSync(manifestPath,`${JSON.stringify(manifest)}\n`);
  git(fx.root,["add","specs/course-feature/lifecycle.json",logPath,jsonPath]);
  git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","register feature diagnostic"]);
  const registrationCommit=git(fx.root,["rev-parse","HEAD"]);
  const courseContext={featureId:"course-feature",registrationCommit,acceptedReference:null,criterionLocator:null,deltaRequestPath:null};
  const request={preflightInput:{root:fx.root,base:fx.base,candidate:fx.candidate,specPath:"specs/course-feature/spec.md",guardrailPaths:[],evidencePaths:[jsonPath],priorCriticEvidencePath:null,courseContext},
    taskId:fx.taskId,projectId:"pipeline",sessionId:"feature-consumed",packetId:"d".repeat(32),
    route:{routeId:"session-critic",runner:"codex",adapter:"session-functional-equivalent",provider:"openai",modelTier:"higher-capability",effortTier:"xhigh"},allowCallerAuthoredFallback:true};
  assert.equal(admitSessionCriticReview(request).status,"admitted");
  const verdict={findings:[],deliberately_not_flagged:["scope"],trajectory_verdict:"consistent",trajectory_evidence:"controlled fixture inspected",briefing_violations:[],pass:false};
  assert.equal(finalizeSessionCriticReview({...request,verdict,allowCallerAuthoredFallback:true}).status,"completed");
  const controlRoot=join(fx.root,".git/agent-pipeline/critic-packets");
  const courseKey=readCriticCourseAdmission({repoRoot:fx.root,featureId:"course-feature",baseCommit:fx.base,candidateCommit:fx.candidate,registrationCommit,requestedMode:"full",acceptedReference:null,criterionLocator:null,deltaRequestPath:null}).courseIdentity.courseKey;
  return {controlRoot,courseKey,base:{repoRoot:fx.root,controlRoot,logicalWorkIds:["AC-1","AC-2"]}};
}
test("W7 round takeover (1) inspect decides by the tail above the registered lineage: no tail -> COURSE, unconsumed tail -> OPEN, inconsistent input -> SHAPE",()=>{
  const fx=fixture({feature:true});try{
    const c=reservedCourse(fx),thrown=fn=>{try{fn();}catch(e){return e;}return null;};
    const key={...c.base,courseKey:c.courseKey};
    const noTail=CGB.inspectFeatureCourseTakeover({...key,courseHistoryRegistered:true,registeredRounds:1});
    assert.equal(noTail.refusalCode,"CGB-TAKEOVER-COURSE");
    assert.ok(noTail.repair.includes("delta mode")&&noTail.repair.includes("no unregistered round"),noTail.repair);
    assert.equal(noTail.scope,"batch");assert.deepEqual(noTail.tailOrdinals,[]);
    const open=CGB.inspectFeatureCourseTakeover({...key,courseHistoryRegistered:false,registeredRounds:0});
    assert.equal(open.refusalCode,"CGB-TAKEOVER-OPEN");assert.equal(open.scope,"batch");assert.deepEqual(open.tailOrdinals,[]);
    // N21 (D232 batch): the text names the release verb and its request schema, not only "release it".
    assert.ok(open.repair.includes("session-critic-finalizer.mjs release")&&open.repair.includes("pipeline.session-critic-release-request.v1"),open.repair);
    assert.equal(thrown(()=>CGB.inspectFeatureCourseTakeover({...key,courseHistoryRegistered:true,registeredRounds:0}))?.code,"CGB-SHAPE");
    assert.equal(thrown(()=>CGB.inspectFeatureCourseTakeover({...key,courseHistoryRegistered:false,registeredRounds:1}))?.code,"CGB-SHAPE");
    assert.equal(thrown(()=>CGB.inspectFeatureCourseTakeover({...key,courseHistoryRegistered:false,registeredRounds:-1}))?.code,"CGB-SHAPE");
    assert.equal(thrown(()=>CGB.supersedeFeatureCourseTakeover({...key,courseHistoryRegistered:false,registeredRounds:0,digestSha256:open.digestSha256,reason:"r"}))?.code,"CGB-TAKEOVER-OPEN");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("W7 round takeover (2) a consumed tail round is retired alone: lower rounds, registration and indexes stay, replay is idempotent, nothing is deleted",()=>{
  const fx=fixture({feature:true});try{
    const c=consumedCourseRound(fx);
    const input={...c.base,courseKey:c.courseKey,courseHistoryRegistered:false,registeredRounds:0};
    const whole=CGB.inspectFeatureCourseTakeover(input);
    assert.equal(whole.refusalCode,null,JSON.stringify(whole));assert.equal(whole.scope,"round");assert.deepEqual(whole.tailOrdinals,[1]);
    // Shift the really consumed packet to round 2 and put a stand-in (unconsumed) round 1 below it, so round 1 plays the registered lineage.
    const store=join(c.controlRoot,"generic-batches"),batchDir=join(store,whole.batchRef.batchId);
    const write=(name,value)=>{rmSync(join(batchDir,name),{force:true});writeFileSync(join(batchDir,name),canonicalJson(value),{mode:0o600});};
    const real=JSON.parse(readFileSync(join(batchDir,"full-admission.json")));
    write("full-admission.json",{...real,packetId:"f".repeat(32),memberSha256:"7".repeat(64)});
    write("delta-admission.json",{...real,mode:"delta",ordinal:2});
    const one={...input,courseHistoryRegistered:true,registeredRounds:1};
    const round=CGB.inspectFeatureCourseTakeover(one);
    assert.equal(round.refusalCode,null,JSON.stringify(round));assert.equal(round.scope,"round");assert.deepEqual(round.tailOrdinals,[2]);
    const before={logical:readdirSync(join(store,"logical")).sort(),origins:readdirSync(join(store,"origins")).sort()};
    const memberFiles=readdirSync(join(batchDir,"members")).sort();
    const done=CGB.supersedeFeatureCourseTakeover({...one,digestSha256:round.digestSha256,reason:"round 2 can no longer be registered"});
    assert.equal(done.status,"superseded");assert.equal(done.replay,false);
    const moved=join(store,"superseded",round.digestSha256);
    assert.ok(existsSync(join(moved,"audit.json")));
    const audit=JSON.parse(readFileSync(join(moved,"audit.json")));
    assert.equal(audit.scope,"round");assert.deepEqual(audit.tailOrdinals,[2]);
    assert.equal(existsSync(join(batchDir,"delta-admission.json")),false);assert.equal(existsSync(join(batchDir,"full-admission.json")),true);
    assert.equal(existsSync(join(moved,"rounds","delta-admission.json")),true);
    assert.deepEqual(readdirSync(join(moved,"rounds","members")).sort(),memberFiles);
    assert.deepEqual(readdirSync(join(batchDir,"members")),[]);
    assert.ok(existsSync(join(batchDir,"registration.json")));
    assert.deepEqual({logical:readdirSync(join(store,"logical")).sort(),origins:readdirSync(join(store,"origins")).sort()},before);
    // The retired round is gone: asking again finds no unregistered round.
    assert.equal(CGB.inspectFeatureCourseTakeover(one).refusalCode,"CGB-TAKEOVER-COURSE");
    const replay=CGB.supersedeFeatureCourseTakeover({...one,digestSha256:round.digestSha256,reason:"round 2 can no longer be registered"});
    assert.equal(replay.replay,true);
    assert.equal(existsSync(join(batchDir,"full-admission.json")),true);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("a takeover retires an earlier-key feature course whose packets were all released, and a live packet still refuses",()=>{
  const fx=fixture({feature:true});try{
    const c=reservedCourse(fx),other="9".repeat(64),packetId="e".repeat(32);
    const input={...c.base,courseKey:other,courseHistoryRegistered:false};
    const open=CGB.inspectFeatureCourseTakeover(input);
    assert.equal(open.refusalCode,"CGB-TAKEOVER-OPEN");
    assert.ok(/not consumed/u.test(open.repair)&&!open.repair.includes("no reserved packet"),open.repair);
    assert.equal(releaseCriticPacket({controlRoot:c.controlRoot,packetId,reason:"round lost"}).reservationsFreed,1);
    const released=CGB.inspectFeatureCourseTakeover(input);
    assert.equal(released.refusalCode,null,JSON.stringify(released));
    assert.deepEqual(released.packetIds,[]);
    assert.deepEqual(released.releasedPacketIds,[packetId]);
    assert.equal(released.scope,"batch");
    assert.equal(CGB.inspectFeatureCourseTakeover({...input,courseHistoryRegistered:true}).refusalCode,"CGB-TAKEOVER-HISTORY");
    assert.equal(CGB.supersedeFeatureCourseTakeover({...input,digestSha256:released.digestSha256,reason:"released round"}).status,"superseded");
    assert.deepEqual(assertFeatureCriticReviewUnitOwnership({repoRoot:fx.root,courseKey:other,logicalWorkIds:["AC-1","AC-2"]}),{claimed:false,batchRef:null});
    cgr02Inspect();
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("the whole chain after a released round: the corrected candidate is refused with its repair, the two verbs retire the old batch, and the round reserves at the corrected candidate",()=>{
  const fx=fixture({feature:true});try{
    const c=reservedCourse(fx);
    releaseCriticPacket({controlRoot:c.controlRoot,packetId:"e".repeat(32),reason:"round lost"});
    writeFileSync(join(fx.root,"repair.txt"),"correction\n");
    git(fx.root,["add","repair.txt"]);git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","correction"]);
    fx.candidate=git(fx.root,["rev-parse","HEAD"]);
    const courseInput=registerCourseDiagnostic(fx,"-2");
    const refused=readCriticCourseAdmission(courseInput);
    assert.equal(refused.decision.code,"CGB-CONFLICT",JSON.stringify(refused.decision));
    assert.match(refused.decision.reason,/inspect-course-takeover.*supersede-course-takeover/u);
    mkdirSync(join(fx.root,"scratch"),{recursive:true});
    writeFileSync(join(fx.root,"scratch/inspect.json"),JSON.stringify({schema:"pipeline.session-critic-course-takeover-inspect-request.v1",featureId:"course-feature"}));
    const inspected=runSessionCriticFinalizerCli(["inspect-course-takeover","--root",fx.root,"--request","scratch/inspect.json"]);
    assert.equal(inspected.exitCode,0,JSON.stringify(inspected.output));
    assert.equal(inspected.output.refusalCode,null,JSON.stringify(inspected.output));
    writeFileSync(join(fx.root,"scratch/supersede.json"),JSON.stringify({schema:"pipeline.session-critic-course-takeover-supersede-request.v1",featureId:"course-feature",digestSha256:inspected.output.digestSha256,reason:"released round"}));
    const superseded=runSessionCriticFinalizerCli(["supersede-course-takeover","--root",fx.root,"--request","scratch/supersede.json"]);
    assert.equal(superseded.output.status,"superseded",JSON.stringify(superseded.output));
    const again=reserveCourseRound(fx,courseInput,"f".repeat(32));
    assert.equal(assertFeatureCriticReviewUnitOwnership({repoRoot:fx.root,courseKey:again.courseKey,logicalWorkIds:["AC-1","AC-2"]}).claimed,true);
    cgr02Preflight();
    cd1KeptConflict();
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
// C66 CD1 (2, AC-175 existing accepted criterion): a released round whose packet held a usable Source return is not "nothing to lose". The conflict repair names those returns and the explicit
// full-round confirmation instead of inviting the supersede verb, and the read-only inspection lists them. (Run from inside an existing case: the case-id list of this suite is pinned by the harness.)
function cd1KeptConflict(){
  const fx=fixture({feature:true});try{
    const c=reservedCourse(fx),packetId="e".repeat(32);
    releaseCriticPacket({controlRoot:c.controlRoot,packetId,reason:"round lost"});
    const auditPath=join(c.controlRoot,"released","audit.jsonl");
    const audit=JSON.parse(readFileSync(auditPath,"utf8").trim().split("\n")[0]);
    writeFileSync(auditPath,`${JSON.stringify({...audit,keptReturns:[{entryId:"a",verdictSha256:"a".repeat(64),pass:false,findingCount:1,severities:["major"]}]})}\n`);
    writeFileSync(join(fx.root,"repair.txt"),"correction\n");
    git(fx.root,["add","repair.txt"]);git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","correction"]);
    fx.candidate=git(fx.root,["rev-parse","HEAD"]);
    const courseInput=registerCourseDiagnostic(fx,"-2");
    const refused=readCriticCourseAdmission(courseInput);
    assert.equal(refused.decision.code,"CGB-CONFLICT",JSON.stringify(refused.decision));
    assert.doesNotMatch(refused.decision.reason,/supersede-course-takeover/u,"a kept return is never retired by the invited verb");
    assert.match(refused.decision.reason,/usable Critic return/u);
    assert.match(refused.decision.reason,/confirmFullRound/u);
    assert.ok(refused.decision.reason.includes(packetId),refused.decision.reason);
    mkdirSync(join(fx.root,"scratch"),{recursive:true});
    writeFileSync(join(fx.root,"scratch/inspect.json"),JSON.stringify({schema:"pipeline.session-critic-course-takeover-inspect-request.v1",featureId:"course-feature"}));
    const inspected=runSessionCriticFinalizerCli(["inspect-course-takeover","--root",fx.root,"--request","scratch/inspect.json"]);
    assert.equal(inspected.exitCode,0,JSON.stringify(inspected.output));
    assert.deepEqual(inspected.output.keptReturns.map(k=>k.packetId),[packetId]);
    assert.equal(inspected.output.keptReturns[0].entryId,"a");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
}
// CGR-02 (candidate 22): an old round that holds an unconsumed packet refuses the newer candidate, and the refusal hands over the release of each open packet as a ready, exact
// action with its cost, so the stale round is replaced without first being run to its end. (Run from inside two existing cases: the case-id list of this suite is pinned by the harness.)
// The preflight-side refusal of a newer candidate names the release of every open packet of the old round, and running that action lets the takeover verbs go on.
function cgr02Preflight(){
  const fx=fixture({feature:true});try{
    const c=reservedCourse(fx),packetId="e".repeat(32);
    writeFileSync(join(fx.root,"repair.txt"),"correction\n");
    git(fx.root,["add","repair.txt"]);git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","correction"]);
    fx.candidate=git(fx.root,["rev-parse","HEAD"]);
    const courseInput=registerCourseDiagnostic(fx,"-2");
    const refused=readCriticCourseAdmission(courseInput);
    assert.equal(refused.decision.code,"CGB-CONFLICT",JSON.stringify(refused.decision));
    const actions=refused.decision.releaseActions;
    assert.equal(Array.isArray(actions)&&actions.length,1,JSON.stringify(refused.decision));
    const [action]=actions;
    assert.equal(action.packetId,packetId);
    assert.deepEqual(action.request,{schema:"pipeline.session-critic-release-request.v1",packetId,reason:action.request.reason});
    assert.match(action.command,/session-critic-finalizer\.mjs release --root <root> --request scratch\/release-[a-f0-9]{8}\.json$/u);
    assert.equal(action.requestFile,action.command.split(" ").at(-1));
    assert.match(action.cost,/that packet reviewed nothing the course keeps/u);
    assert.ok(refused.decision.reason.includes(action.command)&&refused.decision.reason.includes(packetId),"the repair text carries the same action");
    // The same action, run as printed, releases the packet; nothing had to be finished first.
    mkdirSync(join(fx.root,"scratch"),{recursive:true});
    writeFileSync(join(fx.root,action.requestFile),JSON.stringify(action.request));
    const released=runSessionCriticFinalizerCli(["release","--root",fx.root,"--request",action.requestFile]);
    assert.equal(released.exitCode,0,JSON.stringify(released.output));assert.equal(released.output.status,"released");
    const after=readCriticCourseAdmission(courseInput);
    assert.equal(after.decision.code,"CGB-CONFLICT");
    assert.equal(after.decision.releaseActions,undefined,"no open packet is left to release");
    writeFileSync(join(fx.root,"scratch/inspect.json"),JSON.stringify({schema:"pipeline.session-critic-course-takeover-inspect-request.v1",featureId:"course-feature"}));
    const inspected=runSessionCriticFinalizerCli(["inspect-course-takeover","--root",fx.root,"--request","scratch/inspect.json"]);
    assert.equal(inspected.output.refusalCode,null,JSON.stringify(inspected.output));
  }finally{rmSync(fx.root,{recursive:true,force:true});}
}
// The takeover inspection that refuses with CGB-TAKEOVER-OPEN lists the same ready release for each open packet.
function cgr02Inspect(){
  const fx=fixture({feature:true});try{
    const c=reservedCourse(fx),other="9".repeat(64),packetId="e".repeat(32);
    const open=CGB.inspectFeatureCourseTakeover({...c.base,courseKey:other,courseHistoryRegistered:false});
    assert.equal(open.refusalCode,"CGB-TAKEOVER-OPEN");
    assert.deepEqual(open.openPacketIds,[packetId]);
    assert.equal(open.releaseActions.length,1);assert.equal(open.releaseActions[0].packetId,packetId);
    assert.match(open.releaseActions[0].command,/session-critic-finalizer\.mjs release --root <root> --request scratch\/release-/u);
    assert.ok(open.repair.includes(open.releaseActions[0].command),open.repair);
    const released=CGB.inspectFeatureCourseTakeover({...c.base,courseKey:other,courseHistoryRegistered:false});
    assert.equal(released.releaseActions.length,1,"a read-only inspection does not release anything");
    releaseCriticPacket({controlRoot:c.controlRoot,packetId,reason:"round lost"});
    const cleared=CGB.inspectFeatureCourseTakeover({...c.base,courseKey:other,courseHistoryRegistered:false});
    assert.equal(cleared.refusalCode,null);assert.deepEqual(cleared.releaseActions,[]);
  }finally{rmSync(fx.root,{recursive:true,force:true});}
}
// C30F-G4B (Codex greenfield 2026-11-16): the finalizer read the review unit at the course's genesis base, so a review unit introduced AFTER that base (here the whole feature package of
// the successor of a discarded feature) failed CGB-TARGET at round 1. The admission already resolves the introducing commit; the finalizer now declares from it.
test("C30F-G4B finalizer round 1 of a successor with the inherited base is consumed: the review unit is declared at its introducing commit, not at the genesis base",()=>{
  const fx=fixture({feature:true,featureLate:true,featureSupersedes:"feature-a"});try{
    const logPath="specs/course-feature/evidence/targeted.log",jsonPath="specs/course-feature/evidence/diagnostic.json";
    const diagnostic=produceCriticDiagnostic({root:fx.root,candidate:fx.candidate,specPath:"specs/course-feature/spec.md",command:[process.execPath,"-e","console.log('successor fixture pass')"],logPath:"evidence/successor-targeted.log"});
    const log=readFileSync(join(fx.root,"evidence/successor-targeted.log"));
    writeFileSync(join(fx.root,logPath),log);diagnostic.targeted.log.path=logPath;
    const bytes=`${JSON.stringify(diagnostic)}\n`;writeFileSync(join(fx.root,jsonPath),bytes);
    // The successor declares its discarded predecessor in the manifest (the relation C30F-G4 reads); the courseInput below is exactly the shape the finalizer builds from a request.
    const manifestPath=join(fx.root,"specs/course-feature/lifecycle.json"),manifest=JSON.parse(readFileSync(manifestPath));
    for(const [path,content] of [[logPath,log],[jsonPath,bytes]])manifest.artifacts.push({class:"candidate-evidence",path,sha256:sha256(content),authority:false,mutability:"immutable",retention:"retain"});
    writeFileSync(manifestPath,`${JSON.stringify(manifest)}\n`);
    git(fx.root,["add","specs/course-feature/lifecycle.json",logPath,jsonPath]);
    git(fx.root,["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-qm","register feature diagnostic"]);
    const registrationCommit=git(fx.root,["rev-parse","HEAD"]);
    writeFileSync(join(fx.root,".claude/pipeline-state.json"),JSON.stringify({schema:"pipeline.state.v0",discardedFeatures:[{id:"feature-a",planPath:"specs/feature-a/prd.md",phaseAtDiscard:"implementation",discardedAt:"2026-11-16T10:00:00.000Z",discardedBy:"Operator",reason:"abandoned",forCommit:null}]}));
    const courseInput={repoRoot:fx.root,featureId:"course-feature",baseCommit:fx.base,candidateCommit:fx.candidate,registrationCommit,requestedMode:"full",
      acceptedReference:null,criterionLocator:null,deltaRequestPath:null};
    assert.equal(git(fx.root,["ls-tree","--name-only",fx.base,"--","specs/course-feature"]),"","the manifest and the review unit do not exist at the genesis base");
    const projection=readCriticCourseAdmission(courseInput);
    assert.equal(projection.decision.status,"admitted",JSON.stringify(projection.decision));
    assert.notEqual(projection.source.reviewUnit.commit,fx.base,"the admission resolved the introducing commit of the review unit");
    const {decision,...subject}=projection;
    const controlRoot=join(fx.root,".git/agent-pipeline/critic-packets");
    mkdirSync(controlRoot,{recursive:true,mode:0o700});chmodSync(join(fx.root,".git/agent-pipeline"),0o700);chmodSync(controlRoot,0o700);
    const route={routeId:"feature-fixture",runner:"codex",adapter:"session-functional-equivalent",provider:"openai",modelTier:"higher-capability",effortTier:"xhigh",assurance:"functional-equivalent-read-only; OS isolation not asserted",projectionDigest:"a".repeat(64)};
    const preflightSha256="b".repeat(64);
    const sessionBinding={schema:"pipeline.session-critic-packet-binding.v1",sessionId:"feature-fixture",preflightSha256,assurance:route.assurance,freshContext:true,historyInherited:false,mayDelegate:false};
    const packetId="e".repeat(32);
    prepareCandidatePacket({repoRoot:fx.root,controlRoot,packetId,taskId:fx.taskId,projectId:"pipeline",baseCommit:fx.base,candidateCommit:fx.candidate,rulesetOid:fx.base,route,sessionBinding,
      references:[{kind:"spec",path:"specs/course-feature/spec.md"},{kind:"guardrail",path:".claude/pipeline.json"}]});
    claimCandidatePacket({controlRoot,packetId,adapter:route.adapter,claimantNonce:"c".repeat(64)});
    const reserved=reserveFeatureCriticReviewUnitOwnership({repoRoot:fx.root,controlRoot,packetId,preflightSha256,courseInput,sourceSha256:sha256Canonical(subject),decisionSha256:sha256Canonical(decision)});
    assert.ok(reserved.reservation,"round 1 is reserved, not refused CGB-TARGET");
    const batchId=readdirSync(join(controlRoot,"generic-batches")).find(name=>/^[a-f0-9]{32}$/u.test(name));
    assert.ok(batchId,"one registered batch");
    const registration=JSON.parse(readFileSync(join(controlRoot,"generic-batches",batchId,"registration.json")));
    assert.equal(registration.declaredScope.reviewUnit.reference.commit,projection.source.reviewUnit.commit,"the registered review unit carries the declaration commit");
  }finally{rmSync(fx.root,{recursive:true,force:true});}
});
test("C114 P0-D main/master mainRef is accepted on primary feature/* and feat/* branches when mainRef resolves to a commit, and refused when absent or on an unrelated branch",()=>{
  for(const branch of ["feature/caer-morvan","feat/wave-2"]){
    const fx=fixture();try{
      git(fx.root,["checkout","-q","-b",branch]);
      const result=readCriticReviewUnit(unitInput(fx));
      assert.equal(result.declaration.deliveryBoundary.mainRef,"refs/heads/main");
    }finally{rmSync(fx.root,{recursive:true,force:true});}
  }
  const fxMissing=fixture({unitOverride:{deliveryBoundary:{mainRef:"refs/heads/master"}}});try{
    git(fxMissing.root,["checkout","-q","-b","feature/no-master"]);
    rejected(()=>readCriticReviewUnit(unitInput(fxMissing)),"CGB-MAIN-INTEGRATION");
  }finally{rmSync(fxMissing.root,{recursive:true,force:true});}
  const fxOther=fixture();try{
    git(fxOther.root,["checkout","-q","-b","release/v1"]);
    rejected(()=>readCriticReviewUnit(unitInput(fxOther)),"CGB-MAIN-INTEGRATION");
  }finally{rmSync(fxOther.root,{recursive:true,force:true});}
});
registerTestCaseCompletion({cases:completionCases,fd:3,maxBytes:8192});
