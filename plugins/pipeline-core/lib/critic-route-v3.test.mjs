// SPDX-License-Identifier: SUL-1.0
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { openSync as openCompletionDescriptor } from "node:fs";

const completionCases = [];
function test(name, run) {
  if (arguments.length !== 2 || typeof run !== "function") throw new TypeError("Required completion expects the preserved two-argument test registration");
  completionCases.push({ id: "RC07C" + String(completionCases.length + 1).padStart(3, "0"), name, run });
}
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadRunnerProfilesV3Registry, validatePipelineUserV3 } from './runner-profiles-v3.mjs';
import { resolveV3DutyRoute, resolveCriticHighRiskRoute } from './critic-route-v3.mjs';
import * as routeModule from './critic-route-v3.mjs';
import { parseCriticalZones } from './critic-zone.mjs';
import { parseYaml } from './yaml-lite.mjs';
import { devNull } from 'node:os';
function yaml(value,indent=''){
  if(Array.isArray(value))return value.map(entry=>entry!==null&&typeof entry==='object'?`${indent}-\n${yaml(entry,indent+'  ')}`:`${indent}- ${JSON.stringify(entry)}\n`).join('');
  return Object.entries(value).map(([key,entry])=>entry!==null&&typeof entry==='object'?`${indent}${key}:\n${yaml(entry,indent+'  ')}`:`${indent}${key}: ${JSON.stringify(entry)}\n`).join('');
}
const fixtureRoot=process.env.PIPELINE_SIGNING_FIXTURE_ROOT ?? new URL("../../../../scratch/default-signing/",import.meta.url).pathname;
mkdirSync(fixtureRoot,{recursive:true});
function fixture(t){
  const root=mkdtempSync(join(fixtureRoot,'registered-duty-selector-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const registry=loadRunnerProfilesV3Registry();
  const config={schema:'pipeline.user.v3',language:{human_facing:'en',agent_facing:'en'},agent_runtime:'other',runners:{enabled:['claude','codex'],default:'codex'},routing:{profiles:structuredClone(registry.profiles),duties:structuredClone(registry.duties)},usage:{common_projection:'pipeline.runner-usage.v1',raw_persistence:'none'},autonomy:{push_policy:'gated',branch_model:'feature-branch',wip_limit:1},gates:{dev_plan:'blocking',push:'blocking',security:'warn',claude_md_max_lines:300},session:{keep_awake:true},critic_export:structuredClone(registry.criticExportPolicy)};
  assert.equal(validatePipelineUserV3(config).ok,true);assert.deepEqual(parseYaml(yaml(config)),config);
  const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git(['init','--quiet']);git(['config','user.name','Synthetic route fixture']);git(['config','user.email','fixture@example.invalid']);
  function commit(current=config){writeFileSync(join(root,'pipeline.user.yaml'),yaml(current));git(['add','pipeline.user.yaml']);git(['commit','--quiet','-m','Synthetic isolated duty route']);return git(['rev-parse','HEAD']);}
  const candidateCommit=commit();return {root,registry,config,candidateCommit,commit,git};
}
test('registered Claude alias resolves from exact committed frozen V3 source',t=>{
  const f=fixture(t),cell=f.registry.duties.readiness.claude;
  assert.equal(cell.state,'default');assert.equal(cell.selector.kind,'alias');
  const route=resolveV3DutyRoute({rootDir:f.root,dutyId:'readiness',runner:'claude',candidateCommit:f.candidateCommit});
  assert.equal(route.model,cell.selector.value);assert.equal(route.effort,cell.effort);assert.equal(route.state,cell.state);assert.equal(route.candidateCommit,f.candidateCommit);assert.match(route.sourceSha256,/^[a-f0-9]{64}$/);
});
test('Codex model-id and high-risk Critic resolution retain registered source and effort',t=>{
  const f=fixture(t),readiness=resolveV3DutyRoute({rootDir:f.root,dutyId:'readiness',runner:'codex',candidateCommit:f.candidateCommit}),critic=resolveCriticHighRiskRoute({rootDir:f.root,candidateCommit:f.candidateCommit});
  assert.equal(readiness.model,f.registry.duties.readiness.codex.selector.value);assert.equal(critic.runner,'codex');assert.equal(critic.dutyId,'critic_high_risk');assert.equal(critic.model,f.registry.duties.critic_high_risk.codex.selector.value);assert.equal(critic.effort,f.registry.duties.critic_high_risk.codex.effort);
});
test('unknown kind or substituted registry selector is refused by full default validation',t=>{
  const f=fixture(t);
  // QG-04 restated (PO 2026-11-09, e931a315d): pipeline.user.yaml owns the routing, so any non-empty selector value is the project's choice; the selector KIND stays enumerated.
  const bad=structuredClone(f.config);bad.routing.duties.readiness.claude.selector={kind:'unknown',value:'sonnet'};assert.equal(validatePipelineUserV3(bad).ok,false);
  const candidateCommit=f.commit(bad);assert.throws(()=>resolveV3DutyRoute({rootDir:f.root,dutyId:'readiness',runner:'claude',candidateCommit}),/did not pass V3 validation/);
  for(const change of [{kind:'model-id',value:'sonnet'},{kind:'alias',value:'unregistered-alias'}]){
    const chosen=structuredClone(f.config);chosen.routing.duties.readiness.claude.selector=change;assert.equal(validatePipelineUserV3(chosen).ok,true);
    assert.equal(resolveV3DutyRoute({rootDir:f.root,dutyId:'readiness',runner:'claude',candidateCommit:f.commit(chosen)}).model,change.value);
  }
});
test('Codex cannot gain an alias through a changed committed cell',t=>{
  const f=fixture(t),bad=structuredClone(f.config);bad.routing.duties.critic_high_risk.codex.selector={kind:'alias',value:'opus'};
  // QG-04 restated: the file itself validates since the project owns its routing; the alias on Codex is refused by the route lookup.
  const candidateCommit=f.commit(bad);assert.throws(()=>resolveCriticHighRiskRoute({rootDir:f.root,candidateCommit}),/requested duty route is unavailable/);
});
test('malformed committed source and unavailable duty lookup fail without fallback',t=>{
  const f=fixture(t);assert.throws(()=>resolveV3DutyRoute({rootDir:f.root,dutyId:'absent',runner:'claude',candidateCommit:f.candidateCommit}),/requested duty route is unavailable/);
  writeFileSync(join(f.root,'pipeline.user.yaml'),'schema: broken\n');f.git(['add','pipeline.user.yaml']);f.git(['commit','--quiet','-m','Malformed fixture']);
  assert.throws(()=>resolveV3DutyRoute({rootDir:f.root,dutyId:'readiness',runner:'claude',candidateCommit:f.git(['rev-parse','HEAD'])}),/did not pass V3 validation/);
});
test('uncommitted edits cannot replace exact selected committed route authority',t=>{
  const f=fixture(t);writeFileSync(join(f.root,'pipeline.user.yaml'),'schema: broken\n');
  const route=resolveV3DutyRoute({rootDir:f.root,dutyId:'readiness',runner:'claude',candidateCommit:f.candidateCommit});assert.equal(route.model,f.registry.duties.readiness.claude.selector.value);
});
// C71 F2 (ADR-0024 addendum 2026-11-29; AC-264): the Critic duty follows the SAME zone decision as the dispatch preflight, never the trigger.
const specText='# Spec\n\n## Critical zones\n\n- `plugins/pipeline-core/hooks/**` — the guard hooks decide every admission\n\n## Other\n';
function signedState(text=specText,path='specs/x/spec.md'){return {planApproved:true,planApproval:{designApprovalBinding:{sources:{spec:{path,sha256:createHash('sha256').update(text).digest('hex')}}}}};}
const blobOf=(text=specText)=>()=>Buffer.from(text);
test('C71-F2 the duty is the high-risk Critic only for a signed zone that the reviewed paths touch',()=>{
  assert.equal(typeof routeModule.criticDutyForZones,'function');
  const hit=routeModule.criticDutyForZones({state:signedState(),readBlob:blobOf(),changedPaths:['plugins/pipeline-core/hooks/guard-x.mjs','docs/a.md']});
  assert.equal(hit.dutyId,'critic_high_risk');assert.deepEqual(hit.touched.map(zone=>zone.glob),['plugins/pipeline-core/hooks/**']);
  const miss=routeModule.criticDutyForZones({state:signedState(),readBlob:blobOf(),changedPaths:['docs/a.md']});
  assert.equal(miss.dutyId,'critic_normal');assert.equal(miss.signed.status,'declared');
});
test('C71-F2 no approval, a drifted Spec, no declared zone or an unreadable diff resolve to the normal Critic duty',()=>{
  assert.equal(typeof routeModule.criticDutyForZones,'function');
  const paths=['plugins/pipeline-core/hooks/guard-x.mjs'];
  assert.equal(routeModule.criticDutyForZones({state:null,readBlob:blobOf(),changedPaths:paths}).dutyId,'critic_normal');
  assert.equal(routeModule.criticDutyForZones({state:{...signedState(),planApproved:false},readBlob:blobOf(),changedPaths:paths}).dutyId,'critic_normal');
  const drift=routeModule.criticDutyForZones({state:signedState(),readBlob:blobOf(`${specText}\n- \`**\` — everything\n`),changedPaths:paths});
  assert.equal(drift.dutyId,'critic_normal');assert.equal(drift.signed.status,'drift');
  assert.equal(routeModule.criticDutyForZones({state:signedState('# Spec\n'),readBlob:blobOf('# Spec\n'),changedPaths:paths}).dutyId,'critic_normal');
  assert.equal(routeModule.criticDutyForZones({state:signedState(),readBlob:()=>{throw new Error('unreadable');},changedPaths:paths}).dutyId,'critic_normal');
  assert.equal(routeModule.criticDutyForZones({state:signedState(),readBlob:blobOf(),changedPaths:null}).dutyId,'critic_normal');
});
test('C71-F2 templates/spec.md documents the optional Critical zones section and declares no zone itself',()=>{
  const template=readFileSync(new URL('../../../templates/spec.md',import.meta.url),'utf8');
  assert.match(template,/^## Critical zones$/mu);assert.match(template,/Only a zone declared here[^\n]*selects the high-risk Critic/u);
  const own=parseCriticalZones(template);assert.deepEqual(own,{zones:[],invalid:[]});
  const example=/<!-- OPTIONAL[\s\S]*?\n(- `[^\n]+)\n-->/u.exec(template);assert.notEqual(example,null,'the section carries an example bullet');
  const declared=parseCriticalZones(`## Critical zones\n\n${example[1]}\n`);assert.equal(declared.zones.length,1);assert.deepEqual(declared.invalid,[]);
});

// Each original sibling callback is registered individually; no envelope case.
if (completionCases.length !== 9) throw new Error("Required completion declared case count drift");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openCompletionDescriptor(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: completionCases, fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
