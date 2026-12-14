// SPDX-License-Identifier: SUL-1.0
// Prepared physical diagnostics, never an executing-path attestation.
import {openSync,closeSync,readSync,fstatSync,lstatSync,realpathSync,opendirSync,constants} from 'node:fs';
import {resolve,join,isAbsolute,sep,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {parseStrictJson,canonicalizeJson} from './governance-event.mjs';

export const AGY_TOPOLOGY_SCHEMA='pipeline.antigravity-plugin-topology.v1';
export const AGY_FILE_LIMIT=262144, AGY_TREE_BYTES=67108864, AGY_TREE_FILES=4096;
export const ANTIGRAVITY_CLI_REQUIRED_TO_RETIRE_MANAGED_GUIDANCE='Repair: reinstall the agy CLI (>= 1.2.12) to retire the existing managed copy in ~/.gemini/config/plugins/agent-pipeline-core, or remove that stale managed directory manually (Global Discovery takes precedence over ~/.gemini/config/plugins.json) and rerun the installer.';
const PUBLIC_FILE_LIMIT=2097152;
const snapshots=new WeakMap(), hash=b=>createHash('sha256').update(b).digest('hex');
export function sameAntigravityCanonicalPath(left,right,platform=process.platform){
  if(typeof left!=='string'||typeof right!=='string')return false;
  if(platform==='win32'||platform==='darwin')return left.toLowerCase()===right.toLowerCase();
  return left===right;
}
export function supportsAntigravityPluginCliVersion(version){
  if(typeof version!=='string')return false;
  const match=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(version);
  if(!match)return false;
  const [major,minor,patch]=match.slice(1).map(Number);
  if(![major,minor,patch].every(Number.isSafeInteger))return false;
  // PO decision 2026-10-14: every strict-semver release from 1.2.12 on is admitted; lower versions and non-semver output stay refused.
  return major>1||(major===1&&(minor>2||(minor===2&&patch>=12)));
}
const valueHash=v=>hash(canonicalizeJson(v));
const freeze=v=>{if(v&&typeof v==='object'){for(const x of Object.values(v))freeze(x);Object.freeze(v);}return v;};
function same(a,b){return a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;}
function names(path,max){const dir=opendirSync(path),result=[];try{let entry;while((entry=dir.readSync())!==null){if(result.length>=max)throw Error('AT-DIRECTORY-BOUND');result.push(entry.name);}return result.sort();}finally{dir.closeSync();}}
function physicalDirectory(path){
  if(typeof path!=='string'||!isAbsolute(path)||!sameAntigravityCanonicalPath(resolve(path),path)||!sameAntigravityCanonicalPath(realpathSync(path),path))throw Error('AT-ALIAS');
  const st=lstatSync(path);if(!st.isDirectory()||st.isSymbolicLink())throw Error('AT-DIRECTORY');return path;
}
// Bounded actual FD read, not an unbounded readFile followed by a size check.
// C108: size buffer to opened.size + 1 (still catches mid-read growth via AT-DRIFT without zero-filling 2 MiB per small file)
// and allow tree() to skip redundant per-file parent physicalDirectory() calls when walk() already verified that directory.
function file(path,limit=AGY_FILE_LIMIT,{parentVerified=false}={}){
  if(!parentVerified)physicalDirectory(resolve(path,'..'));let fd;
  try{
    const before=lstatSync(path,{bigint:true});
    if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>BigInt(limit))throw Error('AT-FILE');
    fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));const opened=fstatSync(fd,{bigint:true});
    if(!same(before,opened))throw Error('AT-DRIFT');
    const allocSize=Math.min(limit+1,Number(opened.size)+1);
    const buf=Buffer.allocUnsafe(allocSize);let n=0,r;
    while(n<buf.length&&(r=readSync(fd,buf,n,buf.length-n,null))>0)n+=r;
    if(n>limit||BigInt(n)!==opened.size||!same(opened,fstatSync(fd,{bigint:true}))||!same(opened,lstatSync(path,{bigint:true})))throw Error('AT-DRIFT');
    const bytes=buf.subarray(0,n);return {bytes,sha256:hash(bytes),size:n};
  }finally{if(fd!==undefined)closeSync(fd);}
}
function json(path){const f=file(path);return {...f,value:parseStrictJson(f.bytes)};}
function optional(path){try{return {status:'observed',...json(path)};}catch(e){return {status:e.code==='ENOENT'?'absent':'unavailable'};}}
function tree(root){
  const refs=[];let total=0,dirs=0;physicalDirectory(root);
  function walk(dir,prefix='',depth=0){
    if(depth>16||++dirs>512)throw Error('AT-DIRECTORY-BOUND');
    const before=lstatSync(dir,{bigint:true});if(depth>0)physicalDirectory(dir);
    for(const name of names(dir,AGY_TREE_FILES)){
      // Anchored names: "topology" must never be skipped because it contains "log".
      if(/^(?:\.git|auth|credentials|secrets|logs|sessions|history)$/i.test(name))throw Error('AT-PRIVATE-SURFACE');
      const path=join(dir,name),rel=prefix+name,st=lstatSync(path);
      if(st.isSymbolicLink())throw Error('AT-ALIAS');
      if(st.isDirectory())walk(path,rel+'/',depth+1);
      else if(st.isFile()){
        if(refs.length>=AGY_TREE_FILES)throw Error('AT-TREE-BOUND');
        const f=file(path,PUBLIC_FILE_LIMIT,{parentVerified:true});total+=f.size;if(total>AGY_TREE_BYTES)throw Error('AT-TREE-BOUND');
        refs.push({path:rel,sha256:f.sha256,bytes:f.size});
      }else throw Error('AT-TYPE');
    }
    if(!same(before,lstatSync(dir,{bigint:true})))throw Error('AT-DRIFT');
  }
  walk(root);return {sha256:valueHash(refs),files:refs.length,bytes:total};
}
function candidateCacheKey(root,pluginName){
  const norm=process.platform==='win32'||process.platform==='darwin'?root.toLowerCase():root;
  return `${pluginName}\0${norm}`;
}
function candidate(root,pluginName,cache=null){
  try{
    physicalDirectory(root);
    const key=cache?candidateCacheKey(root,pluginName):null;
    if(key!==null&&cache.has(key))return {...cache.get(key),root};
    const m=json(join(root,'plugin.json'));
    if(typeof m.value?.name!=='string'||m.value.name.length>128||typeof m.value?.version!=='string'||m.value.version.length>128)throw Error('AT-MANIFEST');
    const observed=m.value.name!==pluginName
      ?{root,status:'foreign',name:m.value.name,manifestSha256:m.sha256}
      :{root,status:'observed',name:pluginName,version:m.value.version,manifestSha256:m.sha256,content:tree(root)};
    if(key!==null)cache.set(key,observed);
    return observed;
  }catch{return {root,status:'unavailable'};}
}
// Exactly ENOENT: any other failure (ENOTDIR, EACCES, a dangling symlink that still exists as an object) is not "gone".
function absent(path){try{lstatSync(path);return false;}catch(e){return e?.code==='ENOENT';}}
export const antigravityPathAbsent=absent;
// The Pipeline-owned managed-copy location (global): where `plugin install` puts the plugin. One definition site, shared by the registry
// classification below (dangling-managed) and the refresh host's hook-ownership rule, so the two can never disagree about which path is "ours".
export function antigravityManagedPluginRoot(configRoot,pluginName='agent-pipeline-core'){return join(configRoot,'config','plugins',pluginName);}
// `managedRoot` is the Pipeline-owned managed-copy location (global registry only). An entry on exactly that path whose
// directory no longer exists is what an earlier uninstall leaves behind: a known, removable state, never an unverifiable one.
function registry(path,pluginName,workspaceRoot=null,managedRoot=null,cache=null){
  const f=optional(path);if(f.status!=='observed')return {path,status:f.status,sha256:null,entries:[]};
  if(!Array.isArray(f.value?.entries)||f.value.entries.length>128)return {path,status:'unavailable',sha256:f.sha256,entries:[]};
  const entries=f.value.entries.map((v,index)=>{
    if(typeof v?.path!=='string')return {index,status:'unavailable'};
    const root=isAbsolute(v.path)||workspaceRoot===null?v.path:resolve(workspaceRoot,v.path);
    if(!isAbsolute(v.path)&&(workspaceRoot===null||!root.startsWith(workspaceRoot+sep)))return {index,status:'unavailable'};
    const c=candidate(root,pluginName,cache);
    if(c.status==='unavailable'&&managedRoot!==null&&v.path===managedRoot&&absent(root))return {index,root,status:'dangling-managed'};
    // D79: a raw path that was relative is a tracked, path-free entry. The marker exists ONLY on those, so absolute observations keep their shape.
    return {index,...c,...(isAbsolute(v.path)?{}:{relative:true})};
  });
  return {path,status:entries.some(e=>e.status==='unavailable')?'unavailable':'observed',sha256:f.sha256,entries};
}
// D79: the repair named by every refusal of a workspace registration whose source lies outside the workspace (host `ATR-…`, planner `AT-…`).
export const ANTIGRAVITY_WORKSPACE_SOURCE_OUTSIDE_GUIDANCE='Repair: use the global option (option 2), which registers the plugin outside the work tree, or install the plugin inside the workspace so a repo-relative path can be registered.';
// D79: the tracked workspace registry never carries a machine path. The Pipeline entries of one registry, split by who owns them:
// `tracked` (observed, raw path relative: never rewritten or removed, never a second root), `pipeline` (observed, absolute: owned and
// replaced/removed), `dangling` (the vanished managed-copy entry). Foreign and unavailable entries are in none of the three.
export function antigravityRegistryEntries(registry){
  const entries=registry.entries;
  return {tracked:entries.filter(e=>e.status==='observed'&&e.relative===true),pipeline:entries.filter(e=>e.status==='observed'&&e.relative!==true),dangling:entries.filter(e=>e.status==='dangling-managed')};
}
// The '/'-separated repo-relative path of `root` strictly inside `workspaceRoot`, else null (the source lies outside the workspace).
export function antigravityWorkspaceRelativePath(workspaceRoot,root){
  const rel=relative(workspaceRoot,root);
  if(rel===''||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))return null;
  return rel.split(sep).join('/');
}
function observeAntigravityPluginTopologyInternal({configRoot,workspaceRoot,approvedSourceRoot,pluginName='agent-pipeline-core'},candidateCache){
  if(!/^[a-z0-9][a-z0-9-]{0,79}$/.test(pluginName))throw Error('AT-NAME');
  physicalDirectory(configRoot);physicalDirectory(workspaceRoot);
  const source=candidate(approvedSourceRoot,pluginName,candidateCache), managed=[];let managedStatus='observed';
  try{
    const root=physicalDirectory(join(configRoot,'config','plugins'));
    for(const name of names(root,128)){const c=candidate(join(root,name),pluginName,candidateCache);if(c.status!=='foreign')managed.push(c);}
    if(managed.some(c=>c.status!=='observed'))managedStatus='unavailable';
  }catch(e){managedStatus=e.code==='ENOENT'?'absent':'unavailable';}
  const imported=optional(join(configRoot,'config','import_manifest.json'));
  let importState={status:imported.status,sha256:imported.sha256??null,entries:[]};
  if(imported.status==='observed'){
    // Antigravity writes `"imports": null` when no import remains: observed, with no entries. Any other non-array stays unavailable.
    if(imported.value?.imports===null)importState.entries=[];
    else if(!Array.isArray(imported.value?.imports)||imported.value.imports.length>128)importState.status='unavailable';
    else importState.entries=imported.value.imports.filter(e=>e?.name===pluginName).map(e=>({name:pluginName,source:typeof e.source==='string'?e.source:null}));
  }
  const registries={global:registry(join(configRoot,'config','plugins.json'),pluginName,null,antigravityManagedPluginRoot(configRoot,pluginName),candidateCache),workspace:registry(join(workspaceRoot,'.agents','plugins.json'),pluginName,workspaceRoot,null,candidateCache)};
  const wiring=[join(configRoot,'config','hooks.json'),join(configRoot,'config','external-hooks.json'),join(workspaceRoot,'.agents','hooks.json'),join(workspaceRoot,'.agents','external-hooks.json')].map(path=>{
    const f=optional(path);return {path,status:f.status,sha256:f.sha256??null,ownership:f.status==='observed'?'unclassified':'not-observed'};
  });
  const result=freeze({schema:AGY_TOPOLOGY_SCHEMA,source,managed:{status:managedStatus,candidates:managed},importState,registries,wiring,executingPath:'unknown'});
  snapshots.set(result,{configRoot,workspaceRoot,approvedSourceRoot,pluginName,digest:valueHash(result)});return result;
}
export function observeAntigravityPluginTopology(args){
  return observeAntigravityPluginTopologyInternal(args,new Map());
}
// Metadata plan only. Host admission/CLI invocation/atomic registry application
// and subsequent independent observation remain separate trusted responsibilities.
export function planAntigravityTopologyRefresh({observation,scope,globalChangeApproved=false,cliVersion,allowCliAbsent=false}){
  const binding=snapshots.get(observation);if(!binding)throw Error('AT-NOT-PHYSICAL-OBSERVATION');
  const held=(reason,guidance=null)=>freeze({schema:'pipeline.antigravity-refresh-plan.v1',status:'held',reason,...(guidance===null?{}:{guidance}),observationSha256:binding.digest,actions:[]});
  if(!['workspace','global'].includes(scope))return held('AT-SCOPE');
  const cliAbsent=allowCliAbsent&&(cliVersion===null||cliVersion===undefined);
  if(!cliAbsent&&!supportsAntigravityPluginCliVersion(cliVersion))return held('AT-CLI-CAPABILITY-UNOBSERVED');
  if(observation.source.status!=='observed'||observation.managed.status==='unavailable'||observation.importState.status==='unavailable'||Object.values(observation.registries).some(r=>r.status==='unavailable')||observation.wiring.some(w=>w.status==='unavailable'||w.status==='observed'))return held('AT-UNVERIFIABLE-SURFACE');
  const managed=observation.managed.candidates,imports=observation.importState.entries;
  if(managed.length>1||imports.length>1||(imports.length===1&&managed.length!==1)||(managed.length===1&&imports.length!==1))return held('AT-MANAGED-IMPORT-AMBIGUOUS');
  if(cliAbsent&&managed.length>0)return held('AT-CLI-REQUIRED-TO-RETIRE-MANAGED',ANTIGRAVITY_CLI_REQUIRED_TO_RETIRE_MANAGED_GUIDANCE);
  const desired=observation.source,old=managed[0];
  const other=observation.registries[scope==='global'?'workspace':'global'];
  // A tracked, path-free (relative) entry is never a second root.
  if(other.entries.some(e=>e.status==='observed'&&e.relative!==true&&e.root!==desired.root))return held('AT-OTHER-SCOPE-PIPELINE-CONFLICT');
  const needsManaged=!cliAbsent&&scope==='global'&&(!old||old.content.sha256!==desired.content.sha256);
  // A managed copy is global. Per-project intent never silently retires it.
  if((needsManaged||(scope==='workspace'&&old))&&!globalChangeApproved)return held('AT-GLOBAL-CHANGE-REQUIRES-EXPLICIT-SCOPE');
  // D79: the workspace registry is tracked, so it only ever carries a repo-relative path; a source outside the workspace has none.
  const workspacePath=scope==='workspace'?antigravityWorkspaceRelativePath(binding.workspaceRoot,desired.root):null;
  if(scope==='workspace'&&workspacePath===null)return held('AT-WORKSPACE-SOURCE-OUTSIDE',ANTIGRAVITY_WORKSPACE_SOURCE_OUTSIDE_GUIDANCE);
  const actions=[];
  if(!cliAbsent&&(needsManaged||(scope==='workspace'&&old))){
    // A replaced managed copy is retired only after the source validates, so the plan validates first and again before the install (same order as the host prepare()).
    if(old&&scope==='global')actions.push({kind:'cli',argv:['plugin','validate',desired.root]});
    if(old)actions.push({kind:'cli',argv:['plugin','uninstall',binding.pluginName]});
    if(scope==='global')actions.push({kind:'cli',argv:['plugin','validate',desired.root]},{kind:'cli',argv:['plugin','install',desired.root]});
  }
  const registry=observation.registries[scope];
  const {tracked,pipeline,dangling}=antigravityRegistryEntries(registry);
  if(scope==='global'){
    if(pipeline.length!==1||pipeline[0].root!==desired.root||dangling.length)actions.push({kind:'registry-rebind',scope,path:registry.path,expectedSha256:registry.sha256,removeIndexes:[...pipeline,...dangling].map(e=>e.index).sort((a,b)=>a-b),appendPath:desired.root,preserveOtherEntries:true});
  }else{
    // Machine-path entries are replaced by the repo-relative path; a tracked relative entry that already names the source is kept as it is.
    const bound=tracked.some(e=>e.root===desired.root);
    if(pipeline.length||dangling.length||!bound)actions.push({kind:'registry-rebind',scope,path:registry.path,expectedSha256:registry.sha256,removeIndexes:[...pipeline,...dangling].map(e=>e.index).sort((a,b)=>a-b),...(bound?{}:{appendPath:workspacePath}),preserveOtherEntries:true});
  }
  return freeze({schema:'pipeline.antigravity-refresh-plan.v1',status:actions.length?'prepared':'metadata-current',observationSha256:binding.digest,sourceContentSha256:desired.content.sha256,actions,requiresIndependentReadback:true,executingPath:'unknown'});
}
export function reobserveAntigravityTopology(observation){const args=snapshots.get(observation);if(!args)throw Error('AT-NOT-PHYSICAL-OBSERVATION');return observeAntigravityPluginTopology(args);}
// Internal host adapter reads: never serialize their raw values into diagnostics.
export function readAntigravityPhysicalJson(path){return json(path);}
export function antigravityTopologySha256(value){return valueHash(value);}
export function observeAntigravityLoadedTopology({loadedPluginRoot,configRoot,workspaceRoot}){
  try{
    // C108: per-call candidate memo avoids hashing the same plugin tree 4 times within one synchronous observation while keeping every call (and reobserveAntigravityTopology) 100% fresh.
    const candidateCache=new Map();
    const loaded=candidate(loadedPluginRoot,'agent-pipeline-core',candidateCache);if(loaded.status!=='observed')throw Error('AT-LOADED-UNAVAILABLE');
    const global=registry(join(configRoot,'config','plugins.json'),'agent-pipeline-core',null,null,candidateCache),workspace=registry(join(workspaceRoot,'.agents','plugins.json'),'agent-pipeline-core',workspaceRoot,null,candidateCache);
    if([global,workspace].some(r=>r.status==='unavailable'))throw Error('AT-REGISTRY-UNAVAILABLE');
    // D79: a tracked, path-free workspace entry never competes with an absolute root (the global/loaded root wins); only when every observed entry is path-free do they decide.
    const observed=r=>r.entries.filter(e=>e.status==='observed');
    const absolute=[...new Set([global,workspace].flatMap(r=>observed(r).filter(e=>e.relative!==true).map(e=>e.root)))];
    const roots=absolute.length>0?absolute:[...new Set(observed(workspace).map(e=>e.root))];
    if(roots.length!==1)throw Error('AT-REGISTRY-AMBIGUOUS');
    const observation=observeAntigravityPluginTopologyInternal({configRoot,workspaceRoot,approvedSourceRoot:roots[0]},candidateCache);
    if(observation.source.status!=='observed'||observation.managed.status==='unavailable'||observation.importState.status==='unavailable')throw Error('AT-TOPOLOGY-UNAVAILABLE');
    const copies=observation.managed.candidates,imports=observation.importState.entries;
    if(copies.length>1||imports.length>1||(copies.length===1)!==(imports.length===1))throw Error('AT-MANAGED-IMPORT-AMBIGUOUS');
    const loadedKind=loadedPluginRoot===roots[0]?'direct':copies.some(c=>c.root===loadedPluginRoot)?'managed-copy':'unknown';
    const mismatches=copies.filter(c=>c.content.sha256!==observation.source.content.sha256);
    const current=loadedKind!=='unknown'&&loaded.content.sha256===observation.source.content.sha256&&mismatches.length===0;
    return Object.freeze({schema:'pipeline.antigravity-loaded-topology.v1',status:current?'current':'refresh-required',sourcePluginRoot:roots[0],loadedPluginRoot,loadedKind,sourceContentSha256:observation.source.content.sha256,loadedContentSha256:loaded.content.sha256,managedContentMismatch:mismatches.length>0,executingGuardAssurance:'not-established-by-topology'});
  }catch{return Object.freeze({schema:'pipeline.antigravity-loaded-topology.v1',status:'unavailable',reason:'AT-TOPOLOGY-UNVERIFIABLE',executingGuardAssurance:'not-established-by-topology'});}
}
