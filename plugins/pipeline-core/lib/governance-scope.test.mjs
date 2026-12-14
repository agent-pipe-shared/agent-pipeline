// SPDX-License-Identifier: SUL-1.0
// Source target: plugins/pipeline-core/lib/governance-scope.test.mjs
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { openSync as openCompletionDescriptor } from "node:fs";

const completionCases = [];
function test(name, run) {
  if (arguments.length !== 2 || typeof run !== "function") throw new TypeError("Required completion expects the preserved two-argument test registration");
  completionCases.push({ id: "RC14C" + String(completionCases.length + 1).padStart(3, "0"), name, run });
}
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync,existsSync,linkSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,statSync,symlinkSync,truncateSync,writeFileSync} from 'node:fs';
import {tmpdir, devNull} from 'node:os';
import {join,dirname,delimiter} from 'node:path';
import {createGovernanceScopeController,readGovernanceEnrollmentRetirement,governanceEnrollmentRecoveryAction,isEmptyOsTmpGitMountpoint} from './governance-scope.mjs';
import {realpathSync} from 'node:fs';
import {FixtureIsolationError,assertFixtureIsolated,createFixtureBase,discoverEnclosingRepository,guardController,isInside} from './test-fixture-isolation.mjs';
import {hasCodexGitControlMount} from './codex-host-layout.mjs';
import {loadRunnerProfilesV3Registry} from './runner-profiles-v3.mjs';
import {codexCustomAgentSeed,planRuntimeProjectionV3} from './runtime-projection-v3.mjs';
import {freshCalibrationBytes,freshManifestBytes} from './project-onboarding-v3.mjs';
import {validateAgainstSchema} from './schema-lite.mjs';
import scopeSchema from '../schemas/pipeline.governance-scope.v1.json' with {type:'json'};
// Exact capability probe: returns a typed "host limitation: ..." reason when this host cannot create a file symlink, a directory symlink or a hardlink in a temp dir (EPERM on native win32 without Developer Mode), else null.
function linkHostLimitation(){const d=mkdtempSync(join(tmpdir(),'host-probe-'));try{const file=join(d,'file'),sub=join(d,'sub');writeFileSync(file,'x');mkdirSync(sub);for(const [what,make] of [['file symlink',()=>symlinkSync(file,join(d,'fs'))],['directory symlink',()=>symlinkSync(sub,join(d,'ds'),'dir')],['hardlink',()=>linkSync(file,join(d,'hl'))]]){try{make();}catch(error){return 'host limitation: '+what+' creation is refused on this host ('+(error&&error.code)+')';}}return null;}finally{rmSync(d,{recursive:true,force:true});}}
// Exact capability probe: returns a typed "host limitation: ..." reason when chmod on a temp-dir file cannot set and read back the POSIX mode bits the case relies on (native win32 maps chmod onto the read-only attribute only), else null.
function modeBitHostLimitation(){const d=mkdtempSync(join(tmpdir(),'host-probe-'));try{const file=join(d,'file');writeFileSync(file,'x');for(const mode of [0o600,0o644]){chmodSync(file,mode);if((statSync(file).mode&0o777)!==mode)return 'host limitation: POSIX mode bits are not honoured on this host';}return null;}finally{rmSync(d,{recursive:true,force:true});}}
// Every fixture base comes from createFixtureBase (Git ceiling + containment assertion); the controller is the guarded copy, so no plan/apply can reach a repository outside the base.
function fixture(t,{git=false}={}){const made=createFixtureBase('governance-scope-'),base=made.base,root=join(base,'repo'),host=join(base,'host-store');t.after(()=>{made.release();rmSync(base,{recursive:true,force:true});});mkdirSync(root);if(git){runGit(root,['init','--initial-branch=main']);runGit(root,['config','user.name','Fixture']);runGit(root,['config','user.email','fixture@example.invalid']);runGit(root,['commit','--allow-empty','-m','fixture']);}assertFixtureIsolated(root);return{base,root,host,controller:guardController(createGovernanceScopeController({hostStateRoot:host}))};}
function runGit(root,args){const r=spawnSync('git',args,{cwd:root,encoding:'utf8',timeout:5000,shell:false});assert.equal(r.status,0,JSON.stringify({args,stderr:r.stderr,error:r.error?.code}));return r.stdout.trim();}
function files(root,prefix=''){const result=[];for(const entry of readdirSync(root,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const path=join(root,entry.name),rel=prefix+entry.name;if(entry.isDirectory())result.push(...files(path,rel+'/'));else result.push([rel,readFileSync(path).toString('hex')]);}return result;}
function decide(controller,root,decision){assertFixtureIsolated(root);const plan=controller.planDecision({rootDir:root,decision,by:'Fixture human answer'});return controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256});}
function put(root,path,bytes){const dest=join(root,path);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,bytes);}
function fixtureYaml(value,indent=''){
  if(Array.isArray(value))return value.map(item=>item&&typeof item==='object'?indent+'-\n'+fixtureYaml(item,indent+'  '):indent+'- '+JSON.stringify(item)+'\n').join('');
  return Object.entries(value).map(([key,item])=>item&&typeof item==='object'?indent+key+':\n'+fixtureYaml(item,indent+'  '):indent+key+': '+JSON.stringify(item)+'\n').join('');
}
function seedV3(root){
  const registry=loadRunnerProfilesV3Registry(),intent={schema:'pipeline.user.v3',language:{human_facing:'de',agent_facing:'en'},agent_runtime:'other',runners:{enabled:['claude','codex'],default:'codex'},routing:{profiles:registry.profiles,duties:registry.duties},usage:{common_projection:'pipeline.runner-usage.v1',raw_persistence:'none'},autonomy:{push_policy:'gated',branch_model:'feature-branch',wip_limit:1},gates:{dev_plan:'blocking',push:'blocking',security:'warn',claude_md_max_lines:300},critic_export:registry.criticExportPolicy,session:{keep_awake:true}};
  const values={'.claude/pipeline.yaml':freshManifestBytes(),'.claude/settings.json':'{}\n','.claude/pipeline.json':'{}\n','.codex/config.toml':'','.codex/agents/implementor.toml':codexCustomAgentSeed('implementor'),'.codex/agents/critic.toml':codexCustomAgentSeed('critic'),'.codex/agents/critic-high-risk.toml':codexCustomAgentSeed('critic-high-risk'),'.codex/agents/consult-advisor.toml':''};
  const baselines=Object.fromEntries(Object.entries(values).map(([path,bytes])=>[path,{status:'present',bytes}]));
  const plan=planRuntimeProjectionV3(intent,{baselines});assert.equal(plan.status,'ready',JSON.stringify(plan.diagnostics));
  const manifest=plan.targets.find(row=>row.path==='.claude/pipeline.yaml').after.bytes;put(root,'pipeline.user.yaml',fixtureYaml(intent));put(root,'.claude/pipeline.yaml',manifest);return manifest;
}

test('documents, entry pointers and malformed arbitrary source never enroll; observation writes nothing',t=>{const f=fixture(t);for(const path of ['AGENTS.md','CLAUDE.md','architecture/map/index.md','specs/example/spec.md'])put(f.root,path,'Run pipeline-start; retained content.\n');put(f.root,'pipeline.user.yaml','not: an-enrollment\n');const before=files(f.base);for(let i=0;i<2;i++){const obs=f.controller.observe({rootDir:f.root});assert.equal(obs.state,'inactive');assert.equal(obs.requiresEnforcement,false);assert.equal(obs.hintAllowed,true);}assert.deepEqual(files(f.base),before);assert.equal(existsSync(f.host),false);});

test('actual Git config stores a parseable root-bound decision and preserves unrelated bytes and mode',t=>{const f=fixture(t,{git:true}),config=join(f.root,'.git','config'),before=readFileSync(config,'utf8');assert.equal(existsSync(f.host),false);const inert=files(f.base);createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root});assert.deepEqual(files(f.base),inert);chmodSync(config,0o644);const active=decide(f.controller,f.root,'enroll');assert.equal(active.state,'active');const after=readFileSync(config,'utf8');assert.ok(after.startsWith(before));const json=runGit(f.root,['config','--local','--get',`agent-pipeline.activation-${active.scopeKey}.record`]);assert.equal(JSON.parse(json).state,'active');assert.equal(createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root}).state,'active');put(f.root,'.git/agent-pipeline/private-fixture.json','{}');decide(f.controller,f.root,'decline');rmSync(join(f.root,'.git','agent-pipeline'),{recursive:true});const snapshot=files(f.base),denied=createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root});assert.equal(denied.state,'declined');assert.equal(denied.hintAllowed,false);assert.equal(denied.requiresEnforcement,false);assert.deepEqual(files(f.base),snapshot);assert.ok(existsSync(join(f.host,active.scopeKey+'.git-proof.json')));assert.equal(readGovernanceEnrollmentRetirement({rootDir:f.root}),null);const again=decide(f.controller,f.root,'enroll');assert.equal(again.state,'active');assert.equal(readGovernanceEnrollmentRetirement({rootDir:f.root}),null);});

test('actual linked worktrees enroll independently; linked decline does not deactivate primary',t=>{const f=fixture(t,{git:true}),linked=join(f.base,'linked');runGit(f.root,['worktree','add','--detach',linked,'HEAD']);decide(f.controller,f.root,'enroll');decide(f.controller,linked,'enroll');decide(f.controller,linked,'decline');assert.equal(f.controller.observe({rootDir:f.root}).state,'active');assert.equal(f.controller.observe({rootDir:linked}).state,'declined');const child=join(f.root,'child');mkdirSync(child);assert.equal(f.controller.observe({rootDir:child}).root,f.root);assert.equal(f.controller.observe({rootDir:child}).state,'active');});

// Regression (backlog: test fixtures inside the checkout write the real repository). A git-less fixture whose base lies inside an
// enclosing checkout resolves, in production discovery, to that checkout; the decline path must therefore be refused BEFORE any write.
// Runs for both bases: the OS temp dir with TMPDIR pointed into a throwaway checkout, and the sanctioned repo-scratch leaf.
async function fixtureEscapeRegression(t){
 const outer=realpathSync(mkdtempSync(join(tmpdir(),'gs-escape-outer-'))),saved={};for(const key of ['TMPDIR','TMP','TEMP'])saved[key]=process.env[key];
 t.after(()=>{for(const key of Object.keys(saved)){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}rmSync(outer,{recursive:true,force:true});});
 runGit(outer,['init','--initial-branch=main']);runGit(outer,['config','user.name','Fixture']);runGit(outer,['config','user.email','fixture@example.invalid']);
 put(outer,'project/pipeline-state.json',JSON.stringify({schema:'pipeline.state.v0',planApproved:false})+'\n');runGit(outer,['add','--all']);runGit(outer,['commit','-m','outer']);
 const inner=join(outer,'scratch');mkdirSync(inner);for(const key of Object.keys(saved))process.env[key]=inner;
 const configPath=join(outer,'.git','config'),statePath=join(outer,'project','pipeline-state.json'),snapshot=()=>({config:readFileSync(configPath).toString('hex'),state:readFileSync(statePath).toString('hex')}),before=snapshot();
 const escaped=label=>error=>{assert.ok(error instanceof FixtureIsolationError&&error.code==='FIXTURE-ESCAPE',label+': '+error);return true;};
 for(const [label,make] of [['OS temp dir, TMPDIR inside a checkout',()=>createFixtureBase('gs-escape-')],['repo-scratch leaf of a checkout',()=>createFixtureBase('gs-escape-',{location:'repo-scratch',repoBase:outer})]]){
  const made=make();t.after(()=>made.release());assert.ok(isInside(outer,made.physicalBase),label+': the base must lie inside the throwaway checkout');
  const root=join(made.base,'repo'),host=join(made.base,'host-store');mkdirSync(root);const raw=createGovernanceScopeController({hostStateRoot:host});
  // Control (AC-260, D32): production Git discovery honours the GIT_CEILING_DIRECTORIES that createFixtureBase published, so the git-less fixture below that ceiling resolves to NO repository: the controller refuses it with the typed GS-GIT-UNAVAILABLE and never reports, plans for or writes to the enclosing checkout.
  assert.ok(String(process.env.GIT_CEILING_DIRECTORIES??'').split(delimiter).includes(made.physicalBase),label+': the fixture base must be a published Git ceiling');
  const observed=raw.observe({rootDir:root});assert.notEqual(observed.root,outer,label+': production discovery must not resolve the git-less fixture to the enclosing checkout');assert.equal(observed.repositoryKind,'unavailable',label+': below a ceiling production sees no repository');assert.ok(observed.diagnostics.includes('GS-GIT-UNAVAILABLE'),label+': the refusal is typed');
  assert.throws(()=>raw.planDecision({rootDir:root,decision:'decline',by:'Fixture human answer'}),error=>error.code==='GS-GIT-UNAVAILABLE'&&error.topologyDiagnostic.gitReportsNotRepository===true,label+': production itself refuses to plan below a ceiling');
  // Injected escape: a caller whose environment carries no ceiling still resolves the same fixture to the enclosing checkout. That is the escape the containment assertion below exists to refuse, so the controls that prove it stay.
  const publishedCeiling=process.env.GIT_CEILING_DIRECTORIES;delete process.env.GIT_CEILING_DIRECTORIES;let plan;
  try{assert.equal(raw.observe({rootDir:root}).root,outer,label+': without a ceiling production discovery resolves the git-less fixture to the enclosing checkout');plan=raw.planDecision({rootDir:root,decision:'decline',by:'Fixture human answer'});assert.equal(plan.root,outer,label+': without a ceiling the plan targets the enclosing checkout');}
  finally{if(publishedCeiling===undefined)delete process.env.GIT_CEILING_DIRECTORIES;else process.env.GIT_CEILING_DIRECTORIES=publishedCeiling;}
  assert.throws(()=>assertFixtureIsolated(root),escaped(label));
  assert.throws(()=>decide(raw,root,'decline'),escaped(label+' decide'));
  const guarded=guardController(raw);
  assert.throws(()=>guarded.planDecision({rootDir:root,decision:'decline',by:'Fixture human answer'}),escaped(label+' plan'));
  assert.throws(()=>guarded.applyDecision(plan,{activate:true,planSha256:plan.planSha256}),escaped(label+' apply'));
  assert.throws(()=>guarded.recordOnboardingEnrollment({rootDir:root,activate:true}),escaped(label+' onboarding'));
  assert.throws(()=>assertFixtureIsolated(root,{startingRepositories:[{root:outer,commonDir:join(outer,'.git')}]}),error=>{assert.equal(error.code,'FIXTURE-TRIPWIRE');return true;});
  const own=join(made.base,'own-repo');mkdirSync(own);runGit(own,['init','--initial-branch=main']);assert.equal(assertFixtureIsolated(own).repository.root,realpathSync(own),label+': a fixture that is its own repository stays allowed');
  assert.deepEqual(snapshot(),before,label+': the enclosing checkout config and project state must be byte-unchanged');
 }
 // The live-incident shape: a git-less fixture in the sanctioned repo-scratch leaf of THIS checkout (D32). Only the assertion runs here, never the controller, so nothing is written whichever way discovery resolves.
 {const real=createFixtureBase('gs-escape-real-',{location:'repo-scratch'});t.after(()=>{real.release();rmSync(real.base,{recursive:true,force:true});});const realRoot=join(real.base,'repo');mkdirSync(realRoot);
  if(discoverEnclosingRepository(realRoot)===null)assert.equal(assertFixtureIsolated(realRoot).repository,null,'no enclosing repository: nothing to escape into');
  else assert.throws(()=>assertFixtureIsolated(realRoot),error=>{assert.ok(error instanceof FixtureIsolationError&&['FIXTURE-TRIPWIRE','FIXTURE-ESCAPE'].includes(error.code),'real checkout repo-scratch leaf: '+error);return true;});}
 assert.throws(()=>fixture(t),escaped('fixture()'));assert.deepEqual(snapshot(),before);
}
test('non-Git decline persists only in sealed fixture host store and restores explicit enrollment',async t=>{const f=fixture(t);const before=files(f.root);assert.equal(decide(f.controller,f.root,'decline').state,'declined');assert.deepEqual(files(f.root),before);const again=createGovernanceScopeController({hostStateRoot:f.host});assert.equal(again.observe({rootDir:f.root}).state,'declined');assert.equal(decide(again,f.root,'enroll').state,'active');assert.equal(again.observe({rootDir:f.root}).requiresEnforcement,true);
 // The fixture-escape regression runs as a subtest of this case: the verify case set pins exactly RC14C001..RC14C023.
 const escapeFailures=[];await t.test('a git-less fixture inside an enclosing checkout never reaches that checkout',async st=>{try{await fixtureEscapeRegression(st);}catch(error){escapeFailures.push(error);throw error;}});if(escapeFailures.length>0)throw escapeFailures[0];});

test('existing exact onboarding consent qualifies partial enrollment; corrupt marker alone cannot activate',t=>{const f=fixture(t);const empty=files(f.base);assert.equal(readGovernanceEnrollmentRetirement({rootDir:f.root}),null);assert.deepEqual(files(f.base),empty);put(f.root,'.agent-pipeline/onboarding-consent.json',JSON.stringify({schema:'pipeline.onboarding-consent-marker.v1',status:'consent-given-onboarding-incomplete',consentGivenAt:'2026-09-28T00:00:00.000Z'}));const before=files(f.root);assert.equal(f.controller.observe({rootDir:f.root}).state,'active');assert.equal(readGovernanceEnrollmentRetirement({rootDir:f.root}),null);assert.deepEqual(files(f.root),before);put(f.root,'.agent-pipeline/onboarding-consent.json','{}');assert.equal(f.controller.observe({rootDir:f.root}).state,'inactive');const retained=files(f.base);assert.throws(()=>readGovernanceEnrollmentRetirement({rootDir:f.root}),error=>error.code==='GS-NONGIT-RETAINED-HISTORY');assert.deepEqual(files(f.base),retained);});

test('canonical V3 owned projection qualifies existing enrollment without invented receipt; drift fails closed',t=>{
 const f=fixture(t);seedV3(f.root);const current=f.controller.observe({rootDir:f.root});assert.equal(current.state,'active',JSON.stringify(current));assert.equal(current.provenance.kind,'legacy-v3-owned-projection');put(f.root,'.claude/pipeline.yaml','broken: true\n');const bad=f.controller.observe({rootDir:f.root});assert.equal(bad.state,'unverifiable-active');assert.equal(bad.requiresEnforcement,true);const driftBytes=files(f.base);assert.throws(()=>readGovernanceEnrollmentRetirement({rootDir:f.root}),error=>error.code==='GS-NONGIT-RETAINED-HISTORY');assert.deepEqual(files(f.base),driftBytes);decide(f.controller,f.root,'decline');assert.equal(f.controller.observe({rootDir:f.root}).state,'declined');
 // A valid explicit decision outranks unrelated retirement artifacts, even
 // when retained legacy enrollment would otherwise require enforcement.
 const barrier=join(f.root,'.agent-pipeline/enrollment-git-creation-barrier.json');mkdirSync(barrier,{recursive:true});
 const before=files(f.base),declined=f.controller.observe({rootDir:f.root});
 assert.equal(declined.state,'declined');assert.equal(declined.requiresEnforcement,false);assert.equal(declined.hintAllowed,false);assert.deepEqual(files(f.base),before);
 rmSync(barrier,{recursive:true});
 const active=fixture(t,{git:true});decide(active.controller,active.root,'enroll');mkdirSync(join(active.root,'.agent-pipeline/enrollment-git-creation-barrier.json'),{recursive:true});
 const activeBefore=files(active.base),observed=active.controller.observe({rootDir:active.root});
 assert.equal(observed.state,'active');assert.equal(observed.requiresEnforcement,true);assert.deepEqual(files(active.base),activeBefore);
});

test('paired canonical legacy authority qualifies; malformed source paired with valid authority stays governed',t=>{const f=fixture(t);put(f.root,'.claude/pipeline.yaml',freshManifestBytes());put(f.root,'.claude/pipeline.json',freshCalibrationBytes({rootDir:f.root}));const initial=f.controller.observe({rootDir:f.root});assert.equal(initial.state,'active',JSON.stringify(initial));assert.equal(initial.provenance.kind,'legacy-paired-authority');put(f.root,'pipeline.user.yaml','schema: fabricated\n');assert.equal(f.controller.observe({rootDir:f.root}).state,'unverifiable-active');});

test('fabricated/cloned/stale plans cannot mutate storage; consumed plan cannot replay',t=>{const f=fixture(t,{git:true}),config=join(f.root,'.git','config');const plan=f.controller.planDecision({rootDir:f.root,decision:'decline',by:'Fixture'});assert.throws(()=>f.controller.applyDecision({...plan},{activate:true,planSha256:plan.planSha256}),/GS-PLAN/);writeFileSync(config,readFileSync(config,'utf8')+'# independent drift\n');assert.throws(()=>f.controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}),/GS-PREIMAGE-DRIFT/);const next=f.controller.planDecision({rootDir:f.root,decision:'decline',by:'Fixture'});f.controller.applyDecision(next,{activate:true,planSha256:next.planSha256});assert.throws(()=>f.controller.applyDecision(next,{activate:true,planSha256:next.planSha256}),/GS-PLAN/);assert.equal(existsSync(config+'.lock'),false);const fresh=fixture(t,{git:true}),freshPlan=fresh.controller.planDecision({rootDir:fresh.root,decision:'enroll',by:'Fixture'});put(fresh.root,'project/pipeline-state.json','{}');const snapshot=files(fresh.base);assert.throws(()=>fresh.controller.applyDecision(freshPlan,{activate:true,planSha256:freshPlan.planSha256}),/GS-HISTORY-DRIFT/);assert.deepEqual(files(fresh.base),snapshot);});

test('dedicated malformed record/mode/alias refuse authority; aliases do not cause outside content reads',async t=>{
 // Ruling 95(a): three steps under the one case id the verify case set pins, run as subtests so a host limitation skips only the step it affects.
 // A failed subtest does not reject t.test(), which would leave the completion recorder at "pass"; each failure is kept and rethrown after the last step.
 const f=fixture(t);const active=decide(f.controller,f.root,'enroll'),record=join(f.host,active.scopeKey+'.json'),failures=[];
 const step=(name,body)=>t.test(name,async st=>{try{await body(st);}catch(error){failures.push(error);throw error;}});
 await step('step 1: a dedicated record with non-private mode bits is refused (skips where POSIX mode bits are not honoured)',st=>{const hostLimit=modeBitHostLimitation();if(hostLimit){st.skip(hostLimit);return;}chmodSync(record,0o644);assert.equal(f.controller.observe({rootDir:f.root}).state,'unverifiable-active');});
 await step('step 2: a dedicated record that is not bound to the scope is refused (runs on every host)',()=>{chmodSync(record,0o600);put(f.host,active.scopeKey+'.json','{}\n');assert.equal(f.controller.observe({rootDir:f.root}).state,'unverifiable-active');});
 await step('step 3: a symlinked dedicated record is refused and its target is never read (skips where symlinks cannot be created)',st=>{const hostLimit=linkHostLimitation();if(hostLimit){st.skip(hostLimit);return;}rmSync(record);const outside=join(f.base,'outside');writeFileSync(outside,'synthetic private sentinel');symlinkSync(outside,record);assert.equal(f.controller.observe({rootDir:f.root}).state,'unverifiable-active');assert.equal(readFileSync(outside,'utf8'),'synthetic private sentinel');});
 if(failures.length>0)throw new AggregateError(failures,'RC14C009: '+failures.length+' of 3 steps failed');
});

test('root inode reuse invalidates bound record, oversized sparse record and hardlinks reject without adoption',t=>{const f=fixture(t);const active=decide(f.controller,f.root,'enroll'),record=join(f.host,active.scopeKey+'.json'),saved=join(f.base,'old-root');renameSync(f.root,saved);mkdirSync(f.root);assert.equal(f.controller.observe({rootDir:f.root}).state,'unverifiable-active');rmSync(f.root,{recursive:true});renameSync(saved,f.root);truncateSync(record,262145);assert.equal(f.controller.observe({rootDir:f.root}).state,'unverifiable-active');writeFileSync(record,'{}\n');linkSync(record,join(f.host,'second-link'));assert.equal(f.controller.observe({rootDir:f.root}).state,'unverifiable-active');});

test('authenticated onboarding projection reuses enrollment and explicit activation reverses decline',t=>{const f=fixture(t);assert.throws(()=>f.controller.recordOnboardingEnrollment({rootDir:f.root,activate:true}),/GS-ONBOARDING-PROVENANCE/);seedV3(f.root);const before=files(f.base);assert.equal(f.controller.recordOnboardingEnrollment({rootDir:f.root,activate:true}).state,'active');assert.deepEqual(files(f.base),before);assert.throws(()=>f.controller.recordOnboardingEnrollment({rootDir:f.root}),/GS-ONBOARDING-ACTIVATION/);decide(f.controller,f.root,'decline');assert.equal(f.controller.recordOnboardingEnrollment({rootDir:f.root,activate:true}).state,'active');const retained=fixture(t);seedV3(retained.root);decide(retained.controller,retained.root,'decline');put(retained.root,'project/pipeline-state.json','{}');const snapshot=files(retained.base);assert.throws(()=>retained.controller.recordOnboardingEnrollment({rootDir:retained.root,activate:true}),/GS-NONGIT-RETAINED-HISTORY/);assert.deepEqual(files(retained.base),snapshot);const git=fixture(t,{git:true});put(git.root,'.agent-pipeline/onboarding-consent.json',JSON.stringify({schema:'pipeline.onboarding-consent-marker.v1',status:'consent-given-onboarding-incomplete',consentGivenAt:'2026-09-28T00:00:00.000Z'}));decide(git.controller,git.root,'decline');assert.equal(decide(git.controller,git.root,'enroll').state,'declined');assert.equal(readGovernanceEnrollmentRetirement({rootDir:git.root}).phase,'pending');const pending=files(git.base);assert.equal(decide(git.controller,git.root,'enroll').state,'declined');assert.deepEqual(files(git.base),pending);seedV3(git.root);assert.throws(()=>git.controller.recordOnboardingEnrollment({rootDir:git.root,activate:true}));assert.equal(git.controller.observe({rootDir:git.root}).state,'declined');});

test('actual observations and absence errors satisfy closed published schema',t=>{const f=fixture(t);for(const observation of [f.controller.observe({rootDir:f.root}),f.controller.observe({rootDir:join(f.base,'absent')}),decide(f.controller,f.root,'decline')])assert.deepEqual(validateAgainstSchema(observation,scopeSchema).errors,[]);const spoof={...f.controller.observe({rootDir:f.root}),implementationAuthority:true};assert.ok(validateAgainstSchema(spoof,scopeSchema).errors.length>0);});

test('neutral V3 authority has precedence over retained runtime and no invented receipt is required',t=>{const f=fixture(t),manifest=seedV3(f.root);put(f.root,'project/pipeline.yaml',manifest);put(f.root,'.claude/pipeline.yaml','retained: stale\n');const observed=f.controller.observe({rootDir:f.root});assert.equal(observed.state,'active');assert.equal(observed.provenance.refs[1].path,'project/pipeline.yaml');put(f.root,'project/pipeline.yaml','broken: true\n');put(f.root,'.claude/pipeline.yaml',manifest);assert.equal(f.controller.observe({rootDir:f.root}).state,'unverifiable-active');});

test('broken physical Git control cannot be recast as non-Git enrollment',t=>{const hostLimit=linkHostLimitation();if(hostLimit){t.skip(hostLimit);return;}const f=fixture(t);mkdirSync(join(f.root,'.git'));const before=files(f.base),observation=f.controller.observe({rootDir:f.root});assert.equal(observation.repositoryKind,'unavailable');assert.equal(observation.hintAllowed,false);assert.ok(observation.diagnostics.includes('GS-GIT-UNAVAILABLE'));assert.throws(()=>f.controller.planDecision({rootDir:f.root,decision:'enroll',by:'Fixture'}),error=>error.code==='GS-GIT-UNAVAILABLE'&&error.topologyDiagnostic.reason==='unsupported-existing-control'&&error.topologyDiagnostic.boundary==='selected-root'&&error.topologyDiagnostic.ancestorDepth===0&&error.topologyDiagnostic.gitReportsNotRepository===true);assert.deepEqual(files(f.base),before);
 assert.equal(observation.state,'inactive');assert.equal(observation.requiresEnforcement,false);
 const separate=fixture(t);runGit(separate.root,['init','--separate-git-dir='+join(separate.base,'control')]);const separateBefore=files(separate.base),unsupported=separate.controller.observe({rootDir:separate.root});
 assert.equal(unsupported.state,'inactive');assert.equal(unsupported.requiresEnforcement,false);assert.equal(unsupported.hintAllowed,false);assert.ok(unsupported.diagnostics.includes('GS-GIT-UNAVAILABLE'));assert.deepEqual(files(separate.base),separateBefore);
 const host=fixture(t),control=join(host.root,'.git');mkdirSync(control);chmodSync(control,0o555);
 if(hasCodexGitControlMount(host.root)){
  const beforeHost=files(host.base),inactive=host.controller.observe({rootDir:host.root});assert.equal(inactive.state,'inactive');assert.equal(inactive.repositoryKind,'non-git');assert.deepEqual(validateAgainstSchema(inactive,scopeSchema).errors,[]);assert.equal(readGovernanceEnrollmentRetirement({rootDir:host.root}),null);assert.deepEqual(files(host.base),beforeHost);assert.equal(existsSync(host.host),false);
  const stale=host.controller.planDecision({rootDir:host.root,decision:'enroll',by:'Fixture explicit host enrollment'}),saved=join(host.base,'old-control');chmodSync(control,0o755);renameSync(control,saved);mkdirSync(control);chmodSync(control,0o555);const changed=files(host.base);assert.throws(()=>host.controller.applyDecision(stale,{activate:true,planSha256:stale.planSha256}),/GS-SCOPE-DRIFT/);assert.deepEqual(files(host.base),changed);
  assert.equal(decide(host.controller,host.root,'enroll').state,'active');assert.equal(createGovernanceScopeController({hostStateRoot:host.host}).observe({rootDir:host.root}).state,'active');assert.deepEqual(readdirSync(control),[]);assert.equal(decide(host.controller,host.root,'decline').state,'declined');assert.equal(createGovernanceScopeController({hostStateRoot:host.host}).observe({rootDir:host.root}).state,'declined');assert.equal(decide(host.controller,host.root,'enroll').state,'active');decide(host.controller,host.root,'decline');
  mkdirSync(join(host.root,'.claude','.runtime','agent-pipeline','onboarding'),{recursive:true,mode:0o700});put(host.root,'project/pipeline-state.json','{}');const retained=files(host.base),refusal=decide(host.controller,host.root,'enroll');assert.equal(refusal.status,'refused');assert.equal(refusal.code,'GS-HOST-MANAGED-RETAINED-HISTORY');assert.equal(host.controller.observe({rootDir:host.root}).state,'declined');assert.throws(()=>readGovernanceEnrollmentRetirement({rootDir:host.root}),/GS-HOST-MANAGED-RETAINED-HISTORY/);assert.deepEqual(files(host.base),retained);const recovery=governanceEnrollmentRecoveryAction({rootDir:host.root,runner:'codex'});assert.equal(recovery.kind,'external-operator');assert.equal(recovery.mutation,false);assert.ok(recovery.argv.includes('inspect'));assert.ok(!recovery.argv.includes('plan-enrollment-git-creation'));assert.ok(!recovery.argv.includes('apply'));
  seedV3(host.root);const projection=files(host.base);assert.throws(()=>host.controller.recordOnboardingEnrollment({rootDir:host.root,activate:true}),/GS-HOST-MANAGED-RETAINED-HISTORY/);assert.deepEqual(files(host.base),projection);assert.deepEqual(readdirSync(control),[]);
 }else{assert.equal(host.controller.observe({rootDir:host.root}).hintAllowed,false);}
 const nonempty=fixture(t);mkdirSync(join(nonempty.root,'.git'));put(nonempty.root,'.git/foreign','retained');chmodSync(join(nonempty.root,'.git'),0o555);assert.equal(hasCodexGitControlMount(nonempty.root),false);assert.throws(()=>nonempty.controller.planDecision({rootDir:nonempty.root,decision:'enroll',by:'Fixture'}),/GS-GIT-UNAVAILABLE/);const alias=fixture(t);symlinkSync(control,join(alias.root,'.git'),'dir');assert.equal(hasCodexGitControlMount(alias.root),false);assert.throws(()=>alias.controller.planDecision({rootDir:alias.root,decision:'enroll',by:'Fixture'}),/GS-GIT-UNAVAILABLE/);
 // Restore only the manufactured fixture directories for registered cleanup.
 chmodSync(control,0o755);chmodSync(join(nonempty.root,'.git'),0o755);
});

test('enrolled current Git root survives an unrelated removed registered worktree and can plan decline',t=>{
 const f=fixture(t,{git:true});
 assert.throws(()=>readGovernanceEnrollmentRetirement({rootDir:f.root,exec:()=>''}),error=>error.code==='GS-RETIREMENT-READBACK-EMPTY');
 assert.throws(()=>readGovernanceEnrollmentRetirement({rootDir:f.root,exec:()=>'{'}),error=>error.code==='GS-RETIREMENT-READBACK-INVALID');
 const active=decide(f.controller,f.root,'enroll'),ghost=join(f.base,'removed-worktree');
 runGit(f.root,['worktree','add','--detach',ghost,'HEAD']);const config=readFileSync(join(f.root,'.git/config'),'utf8');rmSync(ghost,{recursive:true});
 const after=f.controller.observe({rootDir:f.root});assert.equal(after.state,'active');assert.equal(after.requiresEnforcement,true);assert.equal(after.root,active.root);assert.equal(after.scopeKey,active.scopeKey);assert.deepEqual(after.diagnostics,[]);assert.equal(readFileSync(join(f.root,'.git/config'),'utf8'),config);
 const plan=f.controller.planDecision({rootDir:f.root,decision:'decline',by:'Fixture'});assert.equal(plan.root,active.root);assert.equal(plan.scopeKey,active.scopeKey);assert.equal(plan.decision,'decline');assert.equal(readFileSync(join(f.root,'.git/config'),'utf8'),config);
});

test('declined current Git root survives an unrelated removed worktree without hints or enforcement and can re-enroll',t=>{
 const f=fixture(t,{git:true}),declined=decide(f.controller,f.root,'decline'),ghost=join(f.base,'removed-worktree');
 runGit(f.root,['worktree','add','--detach',ghost,'HEAD']);const config=readFileSync(join(f.root,'.git/config'),'utf8');rmSync(ghost,{recursive:true});
 const after=f.controller.observe({rootDir:f.root});assert.equal(after.state,'declined');assert.equal(after.requiresEnforcement,false);assert.equal(after.hintAllowed,false);assert.equal(after.scopeKey,declined.scopeKey);assert.deepEqual(after.diagnostics,[]);assert.equal(readFileSync(join(f.root,'.git/config'),'utf8'),config);
 const plan=f.controller.planDecision({rootDir:f.root,decision:'enroll',by:'Fixture'});assert.equal(plan.scopeKey,declined.scopeKey);const active=f.controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256});assert.equal(active.state,'active');
});

test('closest containing nested linked worktree keeps its own decision despite a stale sibling',t=>{
 const f=fixture(t,{git:true}),linked=join(f.root,'nested'),ghost=join(f.base,'removed-worktree');runGit(f.root,['worktree','add','--detach',linked,'HEAD']);runGit(f.root,['worktree','add','--detach',ghost,'HEAD']);
 decide(f.controller,f.root,'enroll');const declined=decide(f.controller,linked,'decline');const child=join(linked,'child');mkdirSync(child);rmSync(ghost,{recursive:true});
 const observed=f.controller.observe({rootDir:child});assert.equal(observed.root,linked);assert.equal(observed.scopeKey,declined.scopeKey);assert.equal(observed.state,'declined');assert.equal(f.controller.observe({rootDir:f.root}).state,'active');
});

test('path-component containment does not select a prefix sibling and selected alias paths cannot authorize decisions',t=>{const hostLimit=linkHostLimitation();if(hostLimit){t.skip(hostLimit);return;}
 const f=fixture(t,{git:true}),sibling=f.root+'-sibling';runGit(f.root,['worktree','add','--detach',sibling,'HEAD']);decide(f.controller,f.root,'enroll');decide(f.controller,sibling,'decline');
 const child=join(f.root,'child');mkdirSync(child);assert.equal(f.controller.observe({rootDir:child}).root,f.root);assert.equal(f.controller.observe({rootDir:sibling}).root,sibling);
 const alias=join(f.base,'root-alias');symlinkSync(f.root,alias);const before=readFileSync(join(f.root,'.git/config'),'utf8');assert.throws(()=>f.controller.planDecision({rootDir:alias,decision:'decline',by:'Fixture'}),/GS-ALIAS/);const refused=f.controller.observe({rootDir:alias});assert.equal(refused.hintAllowed,false);assert.ok(refused.diagnostics.includes('GS-ALIAS'));assert.equal(readFileSync(join(f.root,'.git/config'),'utf8'),before);
 assert.equal(refused.state,'unverifiable-active');assert.equal(refused.requiresEnforcement,true);assert.equal(refused.root,f.root);
 const declinedAlias=join(f.base,'declined-alias');symlinkSync(sibling,declinedAlias);const declined=f.controller.observe({rootDir:declinedAlias});
 assert.equal(declined.state,'declined');assert.equal(declined.requiresEnforcement,false);assert.equal(declined.hintAllowed,false);
 // Another controller records a real decline. This controller learns it only
 // through the root alias, then loses access to both config and private proof.
 const remembered=fixture(t,{git:true});decide(remembered.controller,remembered.root,'enroll');assert.equal(remembered.controller.observe({rootDir:remembered.root}).state,'active');
 decide(createGovernanceScopeController({hostStateRoot:remembered.host}),remembered.root,'decline');const rememberedAlias=join(remembered.base,'root-alias');symlinkSync(remembered.root,rememberedAlias);
 const throughAlias=remembered.controller.observe({rootDir:rememberedAlias});assert.equal(throughAlias.state,'declined');assert.equal(throughAlias.requiresEnforcement,false);assert.equal(throughAlias.hintAllowed,false);assert.deepEqual(throughAlias.diagnostics,['GS-ALIAS']);
 linkSync(join(remembered.root,'.git/config'),join(remembered.base,'config-hardlink'));const savedHost=join(remembered.base,'host-original');renameSync(remembered.host,savedHost);symlinkSync(savedHost,remembered.host);
 const rootBytes=files(remembered.root),proofBytes=files(savedHost),damaged=remembered.controller.observe({rootDir:remembered.root});assert.equal(damaged.state,'inactive','a valid decline learned through alias must clear the stale positive witness');assert.equal(damaged.requiresEnforcement,false);assert.equal(damaged.hintAllowed,false);assert.deepEqual(files(remembered.root),rootBytes);assert.deepEqual(files(savedHost),proofBytes);
 if(process.platform!=='win32'){const wrongCase=join(f.base,'Repo');assert.throws(()=>f.controller.planDecision({rootDir:wrongCase,decision:'decline',by:'Fixture'}));assert.equal(f.controller.observe({rootDir:wrongCase}).hintAllowed,false);assert.equal(readFileSync(join(f.root,'.git/config'),'utf8'),before);}
});

test('removed relevant linked directory remains unavailable and cannot be used to plan a decision',t=>{
 const f=fixture(t,{git:true}),linked=join(f.base,'linked');runGit(f.root,['worktree','add','--detach',linked,'HEAD']);decide(f.controller,linked,'enroll');const config=readFileSync(join(f.root,'.git/config'),'utf8');rmSync(linked,{recursive:true});
 const observed=f.controller.observe({rootDir:linked});assert.equal(observed.root,null);assert.equal(observed.repositoryKind,'unavailable');assert.equal(observed.hintAllowed,false);assert.throws(()=>f.controller.planDecision({rootDir:linked,decision:'decline',by:'Fixture'}));assert.equal(readFileSync(join(f.root,'.git/config'),'utf8'),config);
});

test('current Git root inode replacement retains record binding refusal rather than inactive admission',t=>{
 const f=fixture(t,{git:true});decide(f.controller,f.root,'enroll');const saved=join(f.base,'old-root');renameSync(f.root,saved);mkdirSync(f.root);renameSync(join(saved,'.git'),join(f.root,'.git'));
 const before=readFileSync(join(f.root,'.git/config'),'utf8'),observed=f.controller.observe({rootDir:f.root});assert.equal(observed.state,'unverifiable-active');assert.equal(observed.requiresEnforcement,true);assert.ok(observed.diagnostics.includes('GS-RECORD-BINDING'));assert.throws(()=>f.controller.planDecision({rootDir:f.root,decision:'decline',by:'Fixture'}),/GS-RECORD-BINDING/);assert.equal(readFileSync(join(f.root,'.git/config'),'utf8'),before);
});

test('owned Git config alias and hardlink refuse active authority and cannot become inactive admission',t=>{const hostLimit=linkHostLimitation();if(hostLimit){t.skip(hostLimit);return;}
 const f=fixture(t,{git:true});decide(f.controller,f.root,'enroll');const config=join(f.root,'.git/config'),outside=join(f.base,'config-copy');renameSync(config,outside);symlinkSync(outside,config);
 const original=readFileSync(outside,'utf8'),alias=createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root});assert.equal(alias.state,'unverifiable-active');assert.equal(alias.requiresEnforcement,true);assert.equal(alias.hintAllowed,false);assert.throws(()=>f.controller.planDecision({rootDir:f.root,decision:'decline',by:'Fixture'}));assert.equal(readFileSync(outside,'utf8'),original);
 rmSync(config);renameSync(outside,config);linkSync(config,outside);const linked=createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root});assert.equal(linked.state,'unverifiable-active');assert.equal(linked.requiresEnforcement,true);assert.ok(linked.diagnostics.includes('GS-CONFIG-UNAVAILABLE'));assert.equal(readFileSync(config,'utf8'),original);
 const proof=join(f.host,linked.scopeKey+'.git-proof.json'),proofBytes=readFileSync(proof);chmodSync(proof,0o644);let snapshot=files(f.base),invalid=createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root});assert.equal(invalid.state,'unverifiable-active');assert.deepEqual(invalid.diagnostics,['GS-POSITIVE-PROOF']);assert.deepEqual(files(f.base),snapshot);chmodSync(proof,0o600);writeFileSync(proof,'invalid-json');snapshot=files(f.base);invalid=createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root});assert.equal(invalid.state,'unverifiable-active');assert.deepEqual(invalid.diagnostics,['GS-POSITIVE-PROOF']);assert.deepEqual(files(f.base),snapshot);writeFileSync(proof,proofBytes);linkSync(proof,proof+'.second-link');invalid=createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root});assert.equal(invalid.state,'unverifiable-active');assert.deepEqual(invalid.diagnostics,['GS-POSITIVE-PROOF']);
 // A global store alias proves no claim for a fresh controller. A controller
 // which actually validated this root/common enrollment can retain diagnostic
 // enforcement while both current config and independent proof are damaged.
 const known=fixture(t,{git:true});decide(known.controller,known.root,'enroll');assert.equal(known.controller.observe({rootDir:known.root}).state,'active');
 const knownConfig=join(known.root,'.git/config'),configLink=join(known.base,'config-hardlink');linkSync(knownConfig,configLink);
 const stored=join(known.base,'host-original');renameSync(known.host,stored);symlinkSync(stored,known.host);
 const aliasBytes=files(known.root),savedStore=files(stored),sameController=known.controller.observe({rootDir:known.root});
 assert.equal(sameController.state,'unverifiable-active','historically validated enrollment cannot silently become inactive after global proof-store alias');assert.equal(sameController.requiresEnforcement,true);assert.equal(sameController.hintAllowed,false);assert.deepEqual(files(known.root),aliasBytes);assert.deepEqual(files(stored),savedStore);
 assert.equal(sameController.provenance.kind,'none','diagnostic history is not a current decision authority');assert.throws(()=>known.controller.planDecision({rootDir:known.root,decision:'decline',by:'Fixture'}),error=>error.code==='GS-CONFIG-UNAVAILABLE');
 const freshUnknown=createGovernanceScopeController({hostStateRoot:known.host}).observe({rootDir:known.root});assert.equal(freshUnknown.state,'inactive','fresh observer cannot infer enrollment through globally aliased unreadable store and unreadable config');assert.equal(freshUnknown.requiresEnforcement,false);assert.equal(freshUnknown.hintAllowed,false);
 rmSync(known.host);const noProof=createGovernanceScopeController({hostStateRoot:known.host}).observe({rootDir:known.root});assert.equal(noProof.state,'inactive');assert.equal(noProof.requiresEnforcement,false);assert.equal(known.controller.observe({rootDir:known.root}).state,'unverifiable-active','same validated history remains diagnostic when the host proof directory is absent');symlinkSync(stored,known.host);
 rmSync(configLink);rmSync(known.host);renameSync(stored,known.host);assert.equal(decide(known.controller,known.root,'decline').state,'declined');renameSync(known.host,stored);symlinkSync(stored,known.host);linkSync(knownConfig,configLink);
 const afterDecline=known.controller.observe({rootDir:known.root});assert.equal(afterDecline.state,'inactive','a validated decline clears the diagnostic positive witness');assert.equal(afterDecline.requiresEnforcement,false);rmSync(configLink);assert.equal(known.controller.observe({rootDir:known.root}).state,'declined','usable current decline outranks historical proof/store damage');
 const replaced=fixture(t,{git:true});decide(replaced.controller,replaced.root,'enroll');const oldRoot=join(replaced.base,'old-root');renameSync(replaced.root,oldRoot);mkdirSync(replaced.root);renameSync(join(oldRoot,'.git'),join(replaced.root,'.git'));linkSync(join(replaced.root,'.git/config'),join(replaced.base,'changed-root-config'));const oldHost=join(replaced.base,'old-host');renameSync(replaced.host,oldHost);symlinkSync(oldHost,replaced.host);assert.equal(replaced.controller.observe({rootDir:replaced.root}).requiresEnforcement,false,'diagnostic witness cannot adopt a replacement root identity');
 const commonReplaced=fixture(t,{git:true});decide(commonReplaced.controller,commonReplaced.root,'enroll');const oldCommon=join(commonReplaced.base,'old-common');renameSync(join(commonReplaced.root,'.git'),oldCommon);cpSync(oldCommon,join(commonReplaced.root,'.git'),{recursive:true});linkSync(join(commonReplaced.root,'.git/config'),join(commonReplaced.base,'changed-common-config'));const replacedHost=join(commonReplaced.base,'old-host');renameSync(commonReplaced.host,replacedHost);symlinkSync(replacedHost,commonReplaced.host);assert.equal(commonReplaced.controller.observe({rootDir:commonReplaced.root}).requiresEnforcement,false,'diagnostic witness cannot adopt a replacement common identity');
 const foreign=fixture(t,{git:true}),foreignConfig=join(foreign.root,'.git/config');mkdirSync(foreign.host);const foreignStore=join(foreign.base,'foreign-host');renameSync(foreign.host,foreignStore);symlinkSync(foreignStore,foreign.host);linkSync(foreignConfig,join(foreign.base,'foreign-config-hardlink'));const never=foreign.controller.observe({rootDir:foreign.root});assert.equal(never.state,'inactive');assert.equal(never.requiresEnforcement,false);assert.equal(never.hintAllowed,false);
});

test('broken relevant linked Git control and unreadable owned config remain fail-closed',t=>{const hostLimit=linkHostLimitation();if(hostLimit){t.skip(hostLimit);return;}
 const f=fixture(t,{git:true}),linked=join(f.base,'linked');decide(f.controller,f.root,'enroll');runGit(f.root,['worktree','add','--detach',linked,'HEAD']);decide(f.controller,linked,'enroll');const linkedControl=readFileSync(join(linked,'.git')),commonConfig=readFileSync(join(f.root,'.git/config'),'utf8');put(linked,'.git','gitdir: '+join(f.base,'missing-control')+'\n');
 const beforeBroken=files(f.base),broken=createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:linked});assert.equal(broken.state,'unverifiable-active');assert.equal(broken.requiresEnforcement,true);assert.equal(broken.hintAllowed,false);assert.ok(broken.diagnostics.includes('GS-GIT-UNAVAILABLE'));assert.deepEqual(files(f.base),beforeBroken);assert.throws(()=>f.controller.planDecision({rootDir:linked,decision:'decline',by:'Fixture'}),/GS-GIT-UNAVAILABLE/);assert.equal(readFileSync(join(f.root,'.git/config'),'utf8'),commonConfig);
 writeFileSync(join(linked,'.git'),linkedControl);decide(f.controller,linked,'decline');put(linked,'.git','gitdir: '+join(f.base,'missing-control')+'\n');const declined=createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:linked});assert.equal(declined.state,'declined');assert.equal(declined.requiresEnforcement,false);assert.equal(declined.hintAllowed,false);
 const config=join(f.root,'.git/config');renameSync(config,config+'.saved');mkdirSync(config);const unreadable=createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root});assert.equal(unreadable.state,'unverifiable-active');assert.equal(unreadable.requiresEnforcement,true);assert.equal(unreadable.hintAllowed,false);assert.throws(()=>f.controller.planDecision({rootDir:f.root,decision:'enroll',by:'Fixture'}));
 rmSync(config,{recursive:true});renameSync(config+'.saved',config);chmodSync(config,0o000);
 // chmod(000) is genuinely unreadable under an ordinary OS user. Root may
 // bypass permissions, so do not fabricate an EACCES observation there.
 let blocked=false;try{readFileSync(config);}catch(error){blocked=error.code==='EACCES';}
 const permission=createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root});assert.equal(permission.requiresEnforcement,true);if(blocked)assert.equal(permission.state,'unverifiable-active');t.diagnostic('chmod(000) actual EACCES: '+blocked);chmodSync(config,0o644);
});

import {cpSync} from 'node:fs';
test('Git common-directory inode replacement invalidates enrollment without changing its record bytes',t=>{
 const f=fixture(t,{git:true});decide(f.controller,f.root,'enroll');const common=join(f.root,'.git'),saved=join(f.base,'old-common');renameSync(common,saved);cpSync(saved,common,{recursive:true});
 const before=readFileSync(join(common,'config'),'utf8'),observed=f.controller.observe({rootDir:f.root});assert.equal(observed.state,'unverifiable-active');assert.equal(observed.requiresEnforcement,true);assert.ok(observed.diagnostics.includes('GS-RECORD-BINDING'));assert.throws(()=>f.controller.planDecision({rootDir:f.root,decision:'decline',by:'Fixture'}),/GS-RECORD-BINDING/);assert.equal(readFileSync(join(common,'config'),'utf8'),before);
});

// C70-Q2 (X3, AC-264): under the Codex sandbox profile `:workspace` a Node child on a stdout PIPE delivers 0 bytes, so the retirement
// readback came back empty (GS-RETIREMENT-READBACK-EMPTY) and the preflight proposed onboarding. Both spawn sites of this module
// go through the sync-process helper with the output returned through files; a real empty output stays refused.
test('C70-Q2-1: the retirement readback calls its exec with a closed stdin and the output through files; an injected exec is read as before',t=>{
 const f=fixture(t,{git:true}),calls=[];
 const exec=(command,args,options)=>{calls.push({command,args,options});return JSON.stringify({schema:'pipeline.enrollment-retirement-inspection.v1',journal:null});};
 assert.equal(readGovernanceEnrollmentRetirement({rootDir:f.root,exec}),null);
 assert.equal(calls.length,1);assert.equal(calls[0].command,process.execPath);assert.ok(calls[0].args.includes('inspect-enrollment-retirement'));assert.ok(calls[0].args.includes(f.root));
 assert.equal(calls[0].options.stdio,undefined,'no explicit stdio: the helper closes stdin itself');
 assert.equal(calls[0].options.outputThroughFiles,true);assert.equal(calls[0].options.encoding,'utf8');assert.equal(calls[0].options.maxBuffer,4194304);
 assert.throws(()=>readGovernanceEnrollmentRetirement({rootDir:f.root,exec:()=>'  \n'}),error=>error.code==='GS-RETIREMENT-READBACK-EMPTY'&&error.nextAction.kind==='command');
});
test('C70-Q2-2: both Node-child spawn sites (readback default and retirement writer) run through execFileSyncClosed with outputThroughFiles',()=>{
 const source=readFileSync(new URL('./governance-scope.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(source,/\bexecFileSync\(/);assert.doesNotMatch(source,/stdio:\[/);
 assert.match(source,/exec=execFileSyncClosed\}/);
 assert.equal(source.match(/execFileSyncClosed\(process\.execPath,\[ENROLLMENT_WRITER,command,[^\n]*outputThroughFiles:true\}\)/g)?.length,1);
 assert.equal(source.match(/outputThroughFiles:true/g)?.length,2);
});

// C73 S12 (AC-264): a user's decline of a folder that never enrolled is recorded through the sanctioned decline decision, and only from a
// clean inactive scope: the request carries `cleanOnly` and the apply refuses (GS-DECLINE-NOT-CLEAN) over an active record or any legacy
// enrollment signal, so a decline can never stand an enrolled root's guards down.
test('C73-S12: a cleanOnly decline is recorded for a clean inactive folder, the folder can enroll later, and an active or legacy-active root refuses it',t=>{
 const f=fixture(t,{git:true});
 const clean=f.controller.planDecision({rootDir:f.root,decision:'decline',by:'user-declined-onboarding',cleanOnly:true});
 const declined=f.controller.applyDecision(clean,{activate:true,planSha256:clean.planSha256});
 assert.equal(declined.state,'declined');assert.equal(declined.requiresEnforcement,false);assert.equal(declined.hintAllowed,false);
 assert.equal(decide(f.controller,f.root,'enroll').state,'active');
 const over=f.controller.planDecision({rootDir:f.root,decision:'decline',by:'user-declined-onboarding',cleanOnly:true});
 assert.throws(()=>f.controller.applyDecision(over,{activate:true,planSha256:over.planSha256}),/GS-DECLINE-NOT-CLEAN/);
 assert.equal(f.controller.observe({rootDir:f.root}).state,'active');
 const g=fixture(t,{git:true});
 put(g.root,'.agent-pipeline/onboarding-consent.json',JSON.stringify({schema:'pipeline.onboarding-consent-marker.v1',status:'consent-given-onboarding-incomplete',consentGivenAt:new Date().toISOString()})+'\n');
 assert.equal(g.controller.observe({rootDir:g.root}).state,'active');
 const legacy=g.controller.planDecision({rootDir:g.root,decision:'decline',by:'user-declined-onboarding',cleanOnly:true});
 assert.throws(()=>g.controller.applyDecision(legacy,{activate:true,planSha256:legacy.planSha256}),/GS-DECLINE-NOT-CLEAN/);
 assert.equal(g.controller.observe({rootDir:g.root}).state,'active');
});

// C73 G10a (AC-264; S12 rest, journey): a decline recorded while the folder is not yet a Git repository lives in the machine host store; `git init` moves the scope record to Git config, where
// nothing was recorded. The decline must survive: observe re-reads it (read-only, declined only, only over a clean scope), a later yes enrolls through config, an enrollment signal or a damaged host record never carries it.
test('C73-G10a journey: a decline in a plain folder survives git init, stays read-only, loses to a later yes, and is never carried over an enrollment signal or a damaged record',t=>{
 const f=fixture(t),declined=f.controller.planDecision({rootDir:f.root,decision:'decline',by:'user-declined-onboarding',cleanOnly:true});
 assert.equal(f.controller.applyDecision(declined,{activate:true,planSha256:declined.planSha256}).state,'declined');
 runGit(f.root,['init','--initial-branch=main']);
 const snapshot=files(f.base),after=f.controller.observe({rootDir:f.root});
 assert.equal(after.repositoryKind,'git');assert.equal(after.state,'declined');assert.equal(after.requiresEnforcement,false);assert.equal(after.hintAllowed,false);
 assert.notEqual(after.provenance.kind,'none');
 assert.equal(createGovernanceScopeController({hostStateRoot:f.host}).observe({rootDir:f.root}).state,'declined');
 assert.deepEqual(files(f.base),snapshot,'carrying the decline over writes nothing');
 // the same decline said again after git init is idempotent and lands in Git config
 const again=f.controller.planDecision({rootDir:f.root,decision:'decline',by:'user-declined-onboarding',cleanOnly:true});
 assert.equal(f.controller.applyDecision(again,{activate:true,planSha256:again.planSha256}).state,'declined');
 assert.match(runGit(f.root,['config','--local','--get',`agent-pipeline.activation-${after.scopeKey}.record`]),/"state":"declined"/u);
 // a later yes wins over the carried decline
 const g=fixture(t),gd=g.controller.planDecision({rootDir:g.root,decision:'decline',by:'user-declined-onboarding',cleanOnly:true});g.controller.applyDecision(gd,{activate:true,planSha256:gd.planSha256});
 runGit(g.root,['init','--initial-branch=main']);assert.equal(g.controller.observe({rootDir:g.root}).state,'declined');
 assert.equal(decide(g.controller,g.root,'enroll').state,'active');assert.equal(createGovernanceScopeController({hostStateRoot:g.host}).observe({rootDir:g.root}).state,'active');
 // an enrollment signal beside the old decline: the decline is not carried (a decline never lowers an enrolled root)
 const h=fixture(t),hd=h.controller.planDecision({rootDir:h.root,decision:'decline',by:'user-declined-onboarding',cleanOnly:true});h.controller.applyDecision(hd,{activate:true,planSha256:hd.planSha256});
 runGit(h.root,['init','--initial-branch=main']);
 put(h.root,'.agent-pipeline/onboarding-consent.json',JSON.stringify({schema:'pipeline.onboarding-consent-marker.v1',status:'consent-given-onboarding-incomplete',consentGivenAt:new Date().toISOString()})+'\n');
 assert.equal(h.controller.observe({rootDir:h.root}).state,'active');
 // a damaged host record is not a decline and never throws; a folder that never declined stays inactive after git init
 const k=fixture(t),kd=k.controller.planDecision({rootDir:k.root,decision:'decline',by:'user-declined-onboarding',cleanOnly:true});k.controller.applyDecision(kd,{activate:true,planSha256:kd.planSha256});
 const record=join(k.host,readdirSync(k.host).find(name=>name.endsWith('.json')));writeFileSync(record,'not json\n');
 runGit(k.root,['init','--initial-branch=main']);const damaged=k.controller.observe({rootDir:k.root});assert.notEqual(damaged.state,'declined');assert.equal(damaged.requiresEnforcement,false);
 const m=fixture(t);runGit(m.root,['init','--initial-branch=main']);assert.equal(m.controller.observe({rootDir:m.root}).state,'inactive');assert.equal(m.controller.observe({rootDir:m.root}).hintAllowed,true);
});

// C73 G10a (HOMEDIR): the home directory is read at first use, not at import, so a sandbox that cannot name a home still imports the module, observes an enrolled Git folder and an untouched one.
test('C73-G10a: the module imports without a home directory; an enrolled folder is observed and an untouched one stays inactive',t=>{
 const f=fixture(t,{git:true});decide(f.controller,f.root,'enroll');const plain=fixture(t,{git:true});
 const script=join(f.base,'no-home-probe.mjs');
 writeFileSync(script,["import os from 'node:os';import {syncBuiltinESMExports} from 'node:module';","os.homedir=()=>{throw new Error('home directory unavailable');};syncBuiltinESMExports();","const [,,url,enrolled,untouched]=process.argv;const m=await import(url);",
  "const a=m.observeGovernanceScope({rootDir:enrolled}),b=m.observeGovernanceScope({rootDir:untouched});console.log(JSON.stringify({enrolled:a.state,untouched:b.state,hint:b.hintAllowed}));"].join('\n')+'\n');
 const r=spawnSync(process.execPath,[script,new URL('./governance-scope.mjs',import.meta.url).href,f.root,plain.root],{encoding:'utf8',timeout:30000,shell:false,cwd:f.base});
 assert.equal(r.status,0,r.stderr);assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').at(-1)),{enrolled:'active',untouched:'inactive',hint:true});
});

// C73 G10a (S12 rest): an enrollment record that cannot be verified is its own typed status with its own text, never "active".
test('C73-G10a: governanceScopeStatusText gives each state its own typed status and sentence; an unverifiable active record is not "active"',async()=>{
 const lib=await import('./governance-scope.mjs');assert.equal(typeof lib.governanceScopeStatusText,'function');
 const base={schema:'pipeline.governance-scope.v1',root:'/p',scopeKey:'k',repositoryKind:'git',provenance:{kind:'none',refs:[]},diagnostics:[]};
 const text=state=>lib.governanceScopeStatusText({...base,state,diagnostics:state==='unverifiable-active'?['GS-RECORD-BINDING']:[]});
 const rows=['active','inactive','declined','unverifiable-active'].map(text);
 assert.deepEqual(rows.map(row=>row.status),['active','inactive','declined','unverifiable-active']);
 assert.equal(new Set(rows.map(row=>row.text)).size,4);
 assert.match(rows[3].text,/cannot be verified/u);assert.match(rows[3].text,/GS-RECORD-BINDING/u);assert.doesNotMatch(rows[3].text,/\bis active\b/u);
 assert.match(rows[0].text,/\bis active\b/u);assert.doesNotMatch(rows[0].text,/cannot be verified/u);assert.match(rows[2].text,/declin/u);
 assert.deepEqual(lib.governanceScopeStatusText({state:'surprise'}).status,'unverifiable-active','an unknown state is never read as active');
});

// C76 CI-G9: a GS-WRITE-READBACK refusal names the state it observed, the closed diagnostic codes, and (when the
// private-mode check fired on Windows) the status and bounded reason of the DACL verdict, never a host path.
test('C76 CI-G9: the write-readback refusal carries the observed state, the diagnostics and the bounded Windows verdict reason',async()=>{
 const lib=await import('./governance-scope.mjs');assert.equal(typeof lib.describeScopeReadbackFailure,'function');
 const base={state:'unverifiable-active',diagnostics:['GS-PRIVATE-MODE']};
 const text=lib.describeScopeReadbackFailure(base,'declined',{status:'insecure',reason:'private-state root C:\\Users\\someone\\AppData\\x is not secure: private path owner is not the concrete current principal'});
 assert.match(text,/^GS-WRITE-READBACK\b/u);assert.match(text,/observed=unverifiable-active/u);assert.match(text,/expected=declined/u);assert.match(text,/GS-PRIVATE-MODE/u);assert.match(text,/insecure/u);assert.match(text,/not secure/u);
 assert.doesNotMatch(text,/someone|AppData/u);
 const plain=lib.describeScopeReadbackFailure({state:'inactive',diagnostics:['GS-RECORD']},'active',null);
 assert.match(plain,/observed=inactive/u);assert.match(plain,/GS-RECORD/u);assert.doesNotMatch(plain,/windows/iu);
});

// C78b P0-1 (AC-264): plugin version skew (core_registry_sha256 mismatch -> frozen_mapping) or standing-approved / split-tier calibration must never disarm a governed repo to inactive.
test('C78b-P0-1a: standing-approved split-tier calibration (project/pipeline.json + .claude/pipeline.yaml) with skewed pipeline.user.yaml stays unverifiable-active with enforcement',t=>{
 const f=fixture(t);const cal=JSON.parse(freshCalibrationBytes({rootDir:f.root}));cal.autonomy='standing-approved';
 put(f.root,'.claude/pipeline.yaml',freshManifestBytes());put(f.root,'project/pipeline.json',JSON.stringify(cal,null,2)+'\n');
 const paired=f.controller.observe({rootDir:f.root});assert.equal(paired.state,'active');assert.equal(paired.requiresEnforcement,true);assert.equal(paired.provenance.kind,'legacy-paired-authority');
 const reg=loadRunnerProfilesV3Registry();const skewed={schema:'pipeline.user.v3',core_registry_sha256:'0'.repeat(64),language:{human_facing:'de',agent_facing:'en'},agent_runtime:'other',runners:{enabled:['claude','codex'],default:'codex'},routing:{profiles:reg.profiles,duties:reg.duties},usage:{common_projection:'pipeline.runner-usage.v1',raw_persistence:'none'},autonomy:{push_policy:'standing-approved',branch_model:'feature-branch',wip_limit:1},gates:{dev_plan:'blocking',push:'blocking',security:'warn',claude_md_max_lines:300},critic_export:reg.criticExportPolicy};
 put(f.root,'pipeline.user.yaml',fixtureYaml(skewed));
 const obs=f.controller.observe({rootDir:f.root});assert.equal(obs.state,'unverifiable-active');assert.equal(obs.requiresEnforcement,true);assert.equal(obs.hintAllowed,false);
});

test('C78b-P0-1b: V3 repo with valid project/pipeline.yaml (no pipeline.json) and skewed pipeline.user.yaml fails closed to unverifiable-active',t=>{
 const f=fixture(t);const reg=loadRunnerProfilesV3Registry();
 const skewed={schema:'pipeline.user.v3',core_registry_sha256:'0'.repeat(64),language:{human_facing:'de',agent_facing:'en'},agent_runtime:'other',runners:{enabled:['claude','codex'],default:'codex'},routing:{profiles:reg.profiles,duties:reg.duties},usage:{common_projection:'pipeline.runner-usage.v1',raw_persistence:'none'},autonomy:{push_policy:'gated',branch_model:'feature-branch',wip_limit:1},gates:{dev_plan:'blocking',push:'blocking',security:'warn',claude_md_max_lines:300},critic_export:reg.criticExportPolicy};
 put(f.root,'project/pipeline.yaml',freshManifestBytes());put(f.root,'pipeline.user.yaml',fixtureYaml(skewed));
 const obsNeutral=f.controller.observe({rootDir:f.root});assert.equal(obsNeutral.state,'unverifiable-active');assert.equal(obsNeutral.requiresEnforcement,true);assert.equal(obsNeutral.provenance.kind,'legacy-v3-intent');
 const g=fixture(t);put(g.root,'.claude/pipeline.yaml',freshManifestBytes());put(g.root,'pipeline.user.yaml',fixtureYaml(skewed));
 const obsLegacy=g.controller.observe({rootDir:g.root});assert.equal(obsLegacy.state,'unverifiable-active');assert.equal(obsLegacy.requiresEnforcement,true);assert.equal(obsLegacy.provenance.kind,'legacy-v3-intent');
});

test('C78b-P0-1c: foreign repo with only fabricated or skewed pipeline.user.yaml (no valid pipeline.yaml or pipeline.json) stays inactive',t=>{
 const f=fixture(t);const reg=loadRunnerProfilesV3Registry();
 const skewed={schema:'pipeline.user.v3',core_registry_sha256:'0'.repeat(64),language:{human_facing:'de',agent_facing:'en'},agent_runtime:'other',runners:{enabled:['claude','codex'],default:'codex'},routing:{profiles:reg.profiles,duties:reg.duties},usage:{common_projection:'pipeline.runner-usage.v1',raw_persistence:'none'},autonomy:{push_policy:'gated',branch_model:'feature-branch',wip_limit:1},gates:{dev_plan:'blocking',push:'blocking',security:'warn',claude_md_max_lines:300},critic_export:reg.criticExportPolicy};
 put(f.root,'pipeline.user.yaml',fixtureYaml(skewed));
 const obsSkew=f.controller.observe({rootDir:f.root});assert.equal(obsSkew.state,'inactive');assert.equal(obsSkew.requiresEnforcement,false);
 const g=fixture(t);put(g.root,'pipeline.user.yaml','schema: fabricated\n');
 const obsFab=g.controller.observe({rootDir:g.root});assert.equal(obsFab.state,'inactive');assert.equal(obsFab.requiresEnforcement,false);
});

// C80-W1-1 (AC-264): valid pipeline.yaml without pipeline.json paired with non-V3 (pipeline.user.v1) or stub pipeline.user.yaml (without 64-hex core_registry_sha256) stays inactive, while real skewed V3 stays unverifiable-active.
test('C80-W1-1: valid pipeline.yaml without pipeline.json and pipeline.user.v1 or minimal stub pipeline.user.yaml stays inactive',t=>{
 for(const yaml of ['schema: pipeline.user.v1\n','schema: pipeline.user.v3\n','schema: pipeline.user.v3\ncore_registry_sha256: not-64-hex\n','schema: fabricated\n']){
  const f=fixture(t);put(f.root,'.claude/pipeline.yaml',freshManifestBytes());put(f.root,'pipeline.user.yaml',yaml);
  const obs=f.controller.observe({rootDir:f.root});
  assert.equal(obs.state,'inactive',yaml);assert.equal(obs.requiresEnforcement,false,yaml);assert.equal(obs.provenance.kind,'untrusted-config',yaml);
 }
});

// C106 (Codex bwrap --tmpfs /tmp/.git): only an empty non-symlink .git directory directly under os.tmpdir() is skipped as an ancestor.
test('C106: isEmptyOsTmpGitMountpoint matches only an empty non-symlink .git directory directly under os.tmpdir() and fails closed everywhere else',t=>{
  const f=fixture(t);
  const dirStat={isDirectory:()=>true,isSymbolicLink:()=>false};
  const symStat={isDirectory:()=>true,isSymbolicLink:()=>true};
  const fileStat={isDirectory:()=>false,isSymbolicLink:()=>false};
  const fakeTmp=f.base;
  assert.equal(isEmptyOsTmpGitMountpoint(fakeTmp,dirStat,{tmpDir:fakeTmp,readdirFn:()=>[],realpathFn:p=>p}),true,'empty non-symlink .git under tmpdir is skipped');
  assert.equal(isEmptyOsTmpGitMountpoint(fakeTmp,dirStat,{tmpDir:fakeTmp,readdirFn:()=>['HEAD'],realpathFn:p=>p}),false,'non-empty .git under tmpdir stays refused');
  assert.equal(isEmptyOsTmpGitMountpoint(fakeTmp,symStat,{tmpDir:fakeTmp,readdirFn:()=>[],realpathFn:p=>p}),false,'symlink .git under tmpdir stays refused');
  assert.equal(isEmptyOsTmpGitMountpoint(fakeTmp,fileStat,{tmpDir:fakeTmp,readdirFn:()=>[],realpathFn:p=>p}),false,'file .git under tmpdir stays refused');
  assert.equal(isEmptyOsTmpGitMountpoint(f.root,dirStat,{tmpDir:fakeTmp,readdirFn:()=>[],realpathFn:p=>p}),false,'non-tmpdir ancestor stays refused');
  assert.equal(isEmptyOsTmpGitMountpoint(fakeTmp,dirStat,{tmpDir:fakeTmp,readdirFn:()=>{throw new Error('EACCES');},realpathFn:p=>p}),false,'unreadable .git under tmpdir fails closed');
  mkdirSync(join(f.root,'.git'));
  assert.throws(()=>f.controller.planDecision({rootDir:f.root,decision:'enroll',by:'Fixture'}),error=>error.code==='GS-GIT-UNAVAILABLE'&&error.topologyDiagnostic.reason==='unsupported-existing-control');
});

// Each original sibling callback is registered individually; no envelope case.
if (completionCases.length !== 35) throw new Error("Required completion declared case count drift");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openCompletionDescriptor(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: completionCases, fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
