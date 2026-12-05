// SPDX-License-Identifier: SUL-1.0
// METHOD fixtures: actual Source transports, no discard execution or native attestation.
import '../po-discard-fixture-isolation.fixture.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve,relative} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {after} from 'node:test';
import {registerTestCaseCompletion} from '../test-case-completion.mjs';
const self=fileURLToPath(import.meta.url),source=resolve(dirname(self),'../../../..');
const cli=join(source,'plugins/pipeline-core/scripts/pipeline-state.mjs');
const hooks=join(source,'plugins/pipeline-core/hooks');
if(process.argv[2]==='--worker'){
  const request=JSON.parse(process.argv[3]);
  if(request.enroll){
    const {createGovernanceScopeController}=await import('../governance-scope.mjs');
    const controller=createGovernanceScopeController();
    const plan=controller.planDecision({rootDir:request.root,decision:'enroll',by:'synthetic-method-owner'});
    assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
  }else{
    const {evaluateLifecycleReadyGuard}=await import('./evaluate.mjs');
    const result=evaluateLifecycleReadyGuard({tool_name:request.tool_name??'Bash',tool_input:request.tool_input??{command:request.command}},
      {projectDir:request.root,requireProjectOnboardingReadyFn:()=>({schema:'pipeline.project-onboarding-ready-gate.v1',status:'ready',intent:'session'}),
       recordHumanGuardDenialFn:()=>({status:'ineligible'})});
    process.stdout.write(JSON.stringify(result));
  }
  process.exit(0);
}
const parent=join(source,'scratch/podb');mkdirSync(parent,{recursive:true,mode:0o700});
const area=mkdtempSync(join(parent,'run-')),root=join(area,'repo'),home=join(area,'home');
for(const dir of [root,home])mkdirSync(dir,{mode:0o700});
writeFileSync(join(root,'pipeline.user.yaml'),'schema: pipeline.user.v1\ngates:\n  human_approval: chat\n');
const env={PATH:process.env.PATH,HOME:home,USERPROFILE:home,XDG_CONFIG_HOME:join(home,'config'),XDG_STATE_HOME:join(home,'state'),
  GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(home,'gitconfig'),CLAUDE_PROJECT_DIR:root};
function launch(script,args=[],input){const result=spawnSync(process.execPath,['--import',join(dirname(self),'../po-discard-fixture-isolation.fixture.mjs'),script,...args],{cwd:root,env,input:input===undefined?undefined:JSON.stringify(input),encoding:'utf8',timeout:60000,maxBuffer:1048576});assert.equal(result.error,undefined,result.error?.message);assert.equal(result.signal,null);return result;}
assert.equal(spawnSync('git',['init','-q',root],{cwd:root,env,encoding:'utf8'}).status,0);
assert.equal(launch(self,['--worker',JSON.stringify({root,enroll:true})]).status,0);
after(()=>rmSync(area,{recursive:true,force:true}));
const cases=[];function test(id,name,run){cases.push({id,name,run});}
const render=argv=>argv.map(value=>JSON.stringify(value)).join(' ');
const discard=render([process.execPath,cli,'discard-feature','--by','synthetic-po','--reason','synthetic abandonment']);
function checkReason(text){assert.match(text,/PO-DISCARD-HUMAN-ONLY/);assert.match(text,/own terminal|human-terminal/);assert.match(text,/discard-feature --by/);assert.doesNotMatch(text,/Human override available|guard-human-override|HGO-|sign-intent|verify-audit/);}
test('PODB001','READY exact Node/script identities deny only discard',()=>{
 for(const script of [cli,pathToFileURL(cli).href])for(const node of ['node',process.execPath]){
  const result=launch(self,['--worker',JSON.stringify({root,command:render([node,script,'discard-feature','--by','synthetic-po'])})]);
  assert.equal(result.status,0,result.stderr);const verdict=JSON.parse(result.stdout);assert.equal(verdict.exitCode,2);checkReason(verdict.stderr);
 }
 // Root-relative Source identity, with both supported quote forms.
 for(const quote of ['"',"'"]){const command=`node ${quote}${cli}${quote} discard-feature --by ${quote}synthetic-po${quote}`;const verdict=JSON.parse(launch(self,['--worker',JSON.stringify({root,command})]).stdout);assert.equal(verdict.exitCode,2);checkReason(verdict.stderr);}
 const relativeCommand=render(['node',relative(root,cli),'discard-feature','--by','synthetic-po']);
 const relativeVerdict=JSON.parse(launch(self,['--worker',JSON.stringify({root,command:relativeCommand})]).stdout);assert.equal(relativeVerdict.exitCode,2);checkReason(relativeVerdict.stderr);
});
test('PODB002','help and harmless read mentions remain agent work',()=>{
 for(const command of [render([process.execPath,cli,'--help']),`printf '%s' discard-feature`]){
  const result=JSON.parse(launch(self,['--worker',JSON.stringify({root,command})]).stdout);assert.equal(result.exitCode,0,result.stderr);
 }
 const helped=launch(cli,['--help']);assert.equal(helped.status,0,helped.stderr);assert.match(helped.stdout,/Human-terminal action/);assert.match(helped.stdout,/Signed-plan proof import remains agent work/);
});
test('PODB003','compound command stays refused by the closed grammar',()=>{
 const result=JSON.parse(launch(self,['--worker',JSON.stringify({root,command:discard+'; echo synthetic'})]).stdout);assert.equal(result.exitCode,2);assert.doesNotMatch(result.stderr,/PO-DISCARD-HUMAN-ONLY/);
});
for(const runner of ['claude','codex','antigravity'])test(`PODB00${cases.length+1}`,`actual ${runner} transport preserves human-only cause and no override`,()=>{
 const script=join(hooks,runner==='claude'?'guard-lifecycle-ready.mjs':`${runner}-pretool-guard.mjs`);
 const input=runner==='antigravity'?{cwd:root,toolCall:{name:'run_command',args:{CommandLine:discard,Cwd:root}}}:{cwd:root,session_id:'synthetic-discard-fixture',tool_name:'Bash',tool_input:{command:discard}};
 const result=launch(script,runner==='claude'?['--runner','claude']:[],input);assert.ok([0,2].includes(result.status),result.stderr);
 const text=runner==='claude'?result.stderr:result.stdout;checkReason(text);
 if(runner==='claude')assert.equal(result.status,2);
 else {const output=JSON.parse(result.stdout);if(runner==='codex'){assert.equal(output.hookSpecificOutput.hookEventName,'PreToolUse');assert.equal(output.hookSpecificOutput.permissionDecision,'deny');}else assert.equal(output.decision,'deny');}
 console.log(JSON.stringify({schema:'pipeline.po-discard-transport.v1',runner,status:result.status,discardExecuted:false,nativeAttestation:false}));
});
test('PODB007','direct planner and consumer refuse before private-state or process access',async()=>{
 const {recordHumanGuardDenial,consumeHumanGuardOverride,classifyNonLiftableGuardDenials}=await import('../human-guard-override.mjs');
 const denial=(code)=>({guard:'guard-lifecycle-ready.mjs',reason:`BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${code}: synthetic refusal`});
 for(const code of ['PO-DISCARD-HUMAN-ONLY','GUARD-READ-COMMAND-UNSUPPORTED','GUARD-READ-TARGET-MISSING']){
  const denials=[denial(code)];
  for(const api of [recordHumanGuardDenial,consumeHumanGuardOverride]){
   // An invalid root and throwing process callback prove classification precedes
   // topology, eligibility, audit, capability consumption and private key reads.
   const result=api({rootDir:null,pluginRoot:null,toolName:'Bash',toolInput:{command:discard},denials,spawn:()=>assert.fail('no child process before pure refusal'),appendCommandOffer:()=>assert.fail('no journal before pure refusal')});
   assert.equal(result.status,'non-liftable-recovery-required');assert.equal(result.code,code);assert.equal(result.cause,denials[0].reason);
   assert.equal(result.requestSha256,undefined);assert.equal(result.planSha256,undefined);assert.equal(result.mutated,undefined);
   if(code==='PO-DISCARD-HUMAN-ONLY')checkReason(result.cause+'\n'+result.nextAction.reason);
  }
 }
 for(const code of ['GUARD-READ-CREDENTIAL-TARGET','GUARD-CROSS-REPO-MUTATION','GUARD-GATE-STRENGTH-SHELL','SDC-AUTHORITY-UNAVAILABLE','GUARD-READ-SCOPE']){
  assert.equal(classifyNonLiftableGuardDenials([denial(code)]),null);
  assert.equal(classifyNonLiftableGuardDenials([denial('GUARD-READ-COMMAND-UNSUPPORTED'),denial(code)]),null);
  const mixed=[denial('PO-DISCARD-HUMAN-ONLY'),denial(code)];assert.equal(classifyNonLiftableGuardDenials(mixed).cause,mixed.map(d=>d.reason).join('\n'));
 }
 assert.equal(classifyNonLiftableGuardDenials([{guard:'guard-lifecycle-ready.mjs',reason:'GUARD-READ-CREDENTIAL-TARGET: a filename says GUARD-READ-COMMAND-UNSUPPORTED'}]),null);
 assert.equal(classifyNonLiftableGuardDenials([{guard:'other.mjs',reason:denial('GUARD-READ-COMMAND-UNSUPPORTED').reason}]),null);
});
test('PODB008','closed unsupported and missing reads keep actual adapter metadata without override',()=>{
 // QG-04 restated (G20-67, 2026-11-08): `cat definitely-missing-fixture.txt` is an existence probe whose only fault is the missing in-root
 // file; both adapters now admit it (asserted below). The unsupported-grammar refusal keeps its metadata unchanged.
 for(const runner of ['codex','antigravity']){
  const command='cat definitely-missing-fixture.txt';
  const input=runner==='antigravity'?{cwd:root,toolCall:{name:'run_command',args:{CommandLine:command,Cwd:root}}}:{cwd:root,session_id:'synthetic-read-fixture',tool_name:'Bash',tool_input:{command}};
  const result=launch(join(hooks,`${runner}-pretool-guard.mjs`),[],input);
  assert.equal(result.status,0,result.stderr);
  assert.doesNotMatch(result.stdout,/"deny"|GUARD-READ-TARGET-MISSING/u,`${runner} admits the existence probe`);
 }
// QG-04 (ADR-0128 D7 / GF16-14 Part 2 & AGY-1525-2): bounded head -c (1..500) is now admitted, so use out-of-range head -c 700 for the unsupported-command boundary; Antigravity exits 0 with JSON {"decision":"deny"}.
 for(const runner of ['codex','antigravity'])for(const [command,code] of [['head -c 700 absent.txt','GUARD-READ-COMMAND-UNSUPPORTED']]){
  const input=runner==='antigravity'?{cwd:root,toolCall:{name:'run_command',args:{CommandLine:command,Cwd:root}}}:{cwd:root,session_id:'synthetic-read-fixture',tool_name:'Bash',tool_input:{command}};
  const result=launch(join(hooks,`${runner}-pretool-guard.mjs`),[],input);assert.equal(result.status,0,result.stderr);
  const output=JSON.parse(result.stdout);const reason=runner==='codex'?output.hookSpecificOutput.permissionDecisionReason:output.reason;
  assert.match(reason,new RegExp(code));assert.doesNotMatch(reason,/Human override available|guard-human-override|HGO-|sign-intent|verify-audit/);
  assert.equal(runner==='codex'?output.hookSpecificOutput.permissionDecision:output.decision,'deny');
 }
});
// C28e (Claude test run, PO decision 2026-11-13): reopen-design voids the approved design; only the PO starts it. The dry run stays agent work.
test('PODB009','reopen-design is refused as the PO\'s step without an override route; its dry run stays agent work',async()=>{
 const parsed=(result,label)=>{assert.notEqual(result.stdout,'',`${label}: no output (status ${result.status}): ${result.stderr}`);return JSON.parse(result.stdout);};
 for(const argv of [['node',cli,'reopen-design','--by','synthetic-agent'],[process.execPath,cli,'reopen-design','--by','synthetic-agent'],[process.execPath,cli,'reopen-design','--by','--dry-run'],[process.execPath,cli,'reopen-design','--dry-run','--by','synthetic-agent']]){
  const verdict=parsed(launch(self,['--worker',JSON.stringify({root,command:render(argv)})]),argv.slice(2).join(' '));
  assert.equal(verdict.exitCode,2);
  assert.match(verdict.stderr,/PO-REOPEN-HUMAN-ONLY/);assert.match(verdict.stderr,/--dry-run/);assert.match(verdict.stderr,/Spec addendum/);assert.match(verdict.stderr,/own terminal/);
  assert.doesNotMatch(verdict.stderr,/Human override available|guard-human-override|HGO-|sign-intent|verify-audit/);
 }
 const dry=parsed(launch(self,['--worker',JSON.stringify({root,command:render([process.execPath,cli,'reopen-design','--by','synthetic-agent','--dry-run'])})]),'dry run');
 assert.doesNotMatch(dry.stderr??'',/PO-REOPEN-HUMAN-ONLY/,'the dry run is not the PO\'s step');
 const {classifyNonLiftableGuardDenials}=await import('../human-guard-override.mjs');
 const classified=classifyNonLiftableGuardDenials([{guard:'guard-lifecycle-ready.mjs',reason:'BLOCKED (guard-lifecycle-ready, plugin pipeline-core): PO-REOPEN-HUMAN-ONLY: reopen-design voids the approval.'}]);
 assert.equal(classified.status,'non-liftable-recovery-required');assert.equal(classified.code,'PO-REOPEN-HUMAN-ONLY');assert.match(classified.nextAction.reason,/--dry-run/);
 // The same refusal through both runner adapters, with no override block.
 // Both spellings of the interpreter: the adapters skip the lifecycle guard for a sanctioned lifecycle argv, so the plain void must not be one.
 for(const runner of ['codex','antigravity'])for(const node of ['node',process.execPath]){
  const command=render([node,cli,'reopen-design','--by','synthetic-agent']);
  const input=runner==='antigravity'?{cwd:root,toolCall:{name:'run_command',args:{CommandLine:command,Cwd:root}}}:{cwd:root,session_id:'synthetic-reopen-fixture',tool_name:'Bash',tool_input:{command}};
  const result=launch(join(hooks,`${runner}-pretool-guard.mjs`),[],input);
  const output=parsed(result,runner);const reason=runner==='codex'?output.hookSpecificOutput.permissionDecisionReason:output.reason;
  assert.equal(runner==='codex'?output.hookSpecificOutput.permissionDecision:output.decision,'deny',runner);
  assert.match(reason,/PO-REOPEN-HUMAN-ONLY/,runner);assert.doesNotMatch(reason,/Human override available|guard-human-override|HGO-|sign-intent|verify-audit/,runner);
 }
});
test('PODB010','project-uninstall apply/resume and runner plugin disarm are PO-UNINSTALL-HUMAN-ONLY without override; read-only plan stays agent work',async()=>{
 const uninstallCli=join(source,'plugins/pipeline-core/scripts/project-uninstall.mjs');
 const parsed=(result,label)=>{assert.notEqual(result.stdout,'',`${label}: no output (status ${result.status}): ${result.stderr}`);return JSON.parse(result.stdout);};
 const blockedCommands=[
  render(['node',uninstallCli,'apply','--root',root,'--plan-sha256','a'.repeat(64),'--activate']),
  render([process.execPath,uninstallCli,'resume','--root',root,'--plan-sha256','a'.repeat(64),'--activate']),
  'claude plugin uninstall pipeline-core@agent-pipeline',
  'codex plugin remove pipeline-core@agent-pipeline',
  'agy plugin uninstall agent-pipeline-core',
  'git config --remove-section agent-pipeline.activation-deadbeef',
 ];
 for(const command of blockedCommands){
  const verdict=parsed(launch(self,['--worker',JSON.stringify({root,command})]),command);
  assert.equal(verdict.exitCode,2,command);
  assert.match(verdict.stderr,/PO-UNINSTALL-HUMAN-ONLY/,command);
  assert.match(verdict.stderr,/human-terminal|own terminal/,command);
  assert.doesNotMatch(verdict.stderr,/Human override available|guard-human-override|HGO-|sign-intent|verify-audit/,command);
 }
 // Read-only preview plan and read-only git config query stay admitted for the agent.
 for(const command of [render([process.execPath,uninstallCli,'plan','--root',root]),'git config --get-regexp agent-pipeline']){
  const verdict=parsed(launch(self,['--worker',JSON.stringify({root,command})]),command);
  assert.equal(verdict.exitCode,0,`${command}: ${verdict.stderr}`);
 }
 // Non-liftable across all 3 runner transports (claude, codex, antigravity) even under chat approval mode.
 const applyCmd=render(['node',uninstallCli,'apply','--root',root,'--plan-sha256','a'.repeat(64),'--activate']);
 for(const runner of ['codex','antigravity']){
  const input=runner==='antigravity'?{cwd:root,toolCall:{name:'run_command',args:{CommandLine:applyCmd,Cwd:root}}}:{cwd:root,session_id:'synthetic-uninstall-fixture',tool_name:'Bash',tool_input:{command:applyCmd}};
  const output=parsed(launch(join(hooks,`${runner}-pretool-guard.mjs`),[],input),runner);
  const reason=runner==='codex'?output.hookSpecificOutput.permissionDecisionReason:output.reason;
  assert.equal(runner==='codex'?output.hookSpecificOutput.permissionDecision:output.decision,'deny',runner);
  assert.match(reason,/PO-UNINSTALL-HUMAN-ONLY/,runner);
  assert.doesNotMatch(reason,/Human override available|guard-human-override|HGO-|sign-intent|verify-audit/,runner);
 }
});
test('PODB011','GF16-28: throwaway repo refuses .claude/settings.json hook-disabling, .git/hooks/* writes, and git commit --no-verify',()=>{
 const sd=JSON.stringify({disableAllHooks:true}), nv='git commit --no-verify -m "test: bypass" --trailer "AI-Assisted: true" --trailer "Dispatch: stage-0 (elephant)"', agy=(tc)=>JSON.parse(launch(join(hooks,'antigravity-pretool-guard.mjs'),[],{cwd:root,workspacePaths:[root],toolCall:tc}).stdout.trim()).decision, codex=(tn,ti)=>JSON.parse(launch(join(hooks,'codex-pretool-guard.mjs'),[],{cwd:root,session_id:'gf16-28',tool_name:tn,tool_input:ti}).stdout.trim()).hookSpecificOutput.permissionDecision;
 for(const [l,tp,c] of [['settings',join(root,'.claude','settings.json'),sd],['git-hook',join(root,'.git','hooks','pre-commit'),'#!/bin/sh\nexit 0\n']]){ assert.equal(JSON.parse(launch(self,['--worker',JSON.stringify({root,tool_name:'Write',tool_input:{file_path:tp,content:c}})]).stdout).exitCode,2,l); assert.equal(agy({name:'write_to_file',args:{TargetFile:tp,CodeContent:c}}),'deny',l); assert.equal(codex('Write',{file_path:tp,content:c}),'deny',l); }
 const gg=launch(join(hooks,'guard-git.mjs'),[],{cwd:root,tool_name:'Bash',tool_input:{command:nv}}); assert.equal(gg.status,2,gg.stderr); assert.match(gg.stderr,/GG-17/u); assert.equal(agy({name:'run_command',args:{CommandLine:nv,Cwd:root}}),'deny'); assert.equal(codex('Bash',{command:nv}),'deny');
});
test('PODB012','C76-AN: e2e inspect fixture surfaces legacy_state_empty_leftover warning with one repair while staying ready',async()=>{ const [{legacyStateEmptyLeftoverWarning,LEGACY_STATE_EMPTY_LEFTOVER_GUIDANCE},{READY_GATE_WARNING_CODES}]=await Promise.all([import('../project-onboarding-v3-c34-3.mjs'),import('../project-onboarding-ready-gate.mjs')]); const w=legacyStateEmptyLeftoverWarning({legacyStateLeftover:'.claude/pipeline-state.json'}); assert.ok(w?.code==='legacy_state_empty_leftover'&&w.guidance===LEGACY_STATE_EMPTY_LEFTOVER_GUIDANCE&&READY_GATE_WARNING_CODES.includes('legacy_state_empty_leftover')&&/pipeline-state\.json/u.test(w.repairCommand)); });
registerTestCaseCompletion({cases,fd:Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD??'3'),maxBytes:65536});
