// SPDX-License-Identifier: SUL-1.0
// Owning-course task-source reader and its shared input helpers (moved out of scripts/owning-verification-controller.mjs so lib/guard needs no scripts/ import).
// Nonarming observations only; the script stays the fixed consumer entry point and re-exports inspectOwningVerificationControllerTaskSource.
import {realpathSync,lstatSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {isAbsolute,relative,resolve,sep,dirname} from 'node:path';
import {parseStrictJson} from './governance-event.mjs';
import {inspectSignedDescriptorCustodyRepository} from './worktree-lifecycle.mjs';
import {readOwnedVerificationPhysicalFile,recheckOwnedVerificationPhysicalRefs,readOwnedVerificationRegistration,collectOwnedVerificationSourceModules} from './owned-continuity-verification.mjs';

// The source closure of the observation starts at the installed entry script, as it did while this code lived in it.
const SCRIPT_PATH=fileURLToPath(new URL('../scripts/owning-verification-controller.mjs',import.meta.url));

export const MAX_INPUT=1048576;
const CHECK_CASES=Object.freeze({
  OSV001:Object.freeze(['standard']),OSV002:Object.freeze(['standard']),OSV003:Object.freeze(['standard']),
  OSV004:Object.freeze(['complete','missing','malformed','duplicate-declaration','incomplete','real-failure']),
  OSV005:Object.freeze(['replay','deadline','disconnect']),OSV006:Object.freeze(['standard']),
  OSV007:Object.freeze(['standard']),OSV008:Object.freeze(['standard'])
});
export const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).sort().join(',')===[...keys].sort().join(',');
export function refuse(code){const error=new Error(code);error.name='OwningVerificationControllerError';error.code=code;throw error;}
export function selectors(argv){
  if(argv.length!==6||argv[0]!=='--root'||argv[2]!=='--suite'||argv[4]!=='--task-source')refuse('OVC-INPUT');
  const root=argv[1],suiteId=argv[3],taskSource=argv[5];
  if(!isAbsolute(root)||resolve(root)!==root||realpathSync(root)!==root||process.cwd()!==root
    ||!isAbsolute(taskSource)||resolve(taskSource)!==taskSource||realpathSync(taskSource)!==taskSource
    ||typeof suiteId!=='string'||! /^[a-z0-9][a-z0-9._-]{0,119}$/u.test(suiteId))refuse('OVC-INPUT');
  const tail=relative(root,taskSource);
  if(!tail||tail==='..'||tail.startsWith('..'+sep)||isAbsolute(tail))refuse('OVC-INPUT');
  return {root,suiteId,taskSource};
}
export function taskInput(selected){
  const input=readOwnedVerificationPhysicalFile(selected.taskSource,{root:selected.root,maxBytes:MAX_INPUT});
  const value=parseStrictJson(input.bytes);
  if(value?.schema==='pipeline.owning-verification-controller-check.v1'){
    if(!exact(value,['schema','suiteId','caseId','variant'])||value.suiteId!==selected.suiteId
      ||!Object.hasOwn(CHECK_CASES,value.caseId)||!CHECK_CASES[value.caseId].includes(value.variant)
      ||value.suiteId!==value.caseId.toLowerCase()+'-'+value.variant)refuse('OVC-CHECK-INPUT');
    return {value,ref:input.ref,check:true};
  }
  if(!exact(value,['schema','suiteId','files'])||value.schema!=='pipeline.owning-verification-task-source.v1'
    ||value.suiteId!==selected.suiteId||!Array.isArray(value.files)||value.files.length<1||value.files.length>128
    ||value.files.some(file=>!exact(file,['path','source'])||typeof file.path!=='string'||typeof file.source!=='string'))refuse('OVC-TASK-SOURCE');
  return {value,ref:input.ref};
}
// Nonarming observations only. The constructor independently authenticates the
// actual fixed kernel invocation and approval; this reader creates no brands.
export function inspectOwningVerificationControllerTaskSource(input){
  if(!exact(input,['rootDir','suiteId','taskSource']))refuse('OVC-INPUT');
  const selected=selectors(['--root',input.rootDir,'--suite',input.suiteId,'--task-source',input.taskSource]);
  const image=taskInput(selected),repository=inspectSignedDescriptorCustodyRepository(selected.root);
  if(repository.primaryRoot!==selected.root)refuse('OVC-INPUT');
  const registration=readOwnedVerificationRegistration(repository,selected.suiteId);
  try{lstatSync(registration.selectedSuite.file);refuse('OVC-CHECK-TARGET-EXISTS');}
  catch(error){if(error.code!=='ENOENT')throw error;}
  if(image.check&&image.value.caseId==='OSV002')readOwnedVerificationRegistration(repository,'osv002-missing');
  // Infrastructure root derives only from this installed Source location,
  // separately from the actual owning repository/course/registration.
  const sourceRoot=resolve(dirname(fileURLToPath(import.meta.url)),'..','..','..');
  const sourceClosure=collectOwnedVerificationSourceModules({primaryRoot:sourceRoot},[SCRIPT_PATH]);
  recheckOwnedVerificationPhysicalRefs([...sourceClosure,image.ref]);
  return Object.freeze({kind:image.check?'check':'task',taskSourceRef:image.ref,sourceClosure,registration});
}
