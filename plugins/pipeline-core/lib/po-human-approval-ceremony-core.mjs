// SPDX-License-Identifier: SUL-1.0
// Ceremony-owner seam of scripts/po-human-approval.mjs (candidate 33, slice C33-L3CER1).
//
// The registry of source-owned PO ceremony operations and the three members that
// lib/chat-gate-ceremony.mjs reads it through. They moved here from the script,
// byte-identical, so that the library no longer imports the script. Two things are new
// and nothing else: the executor is no longer a direct call of the script's private
// `executeHumanApprovalCore`; the script registers it once through
// `registerPoHumanApprovalCeremonyExecutor`, which hands back the one operation opener, and
// the single place that filled the registry (`executeHumanApproval`) fills it through that
// opener. The registry and the opener stay module-private: no other caller can fill the
// registry, so none can run the ceremony body on arguments the script's parser never saw.
import { canonical as canonicalProofJson } from "./po-approval-proof.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
// The same one-line `fail` as lib/po-human-approval-core.mjs exports. It is repeated here instead of
// imported because that file's import closure reaches chat-gate-ceremony.mjs (through copy-safe-command,
// project-onboarding-v3, onboarding-continuity and session-authority-registry), which would make this
// file part of an import cycle with its only importer.
function fail(message) { throw new Error(message); }

const poCeremonyOperations = new WeakMap();
export function isOwnedPoHumanApprovalCeremonyOperation(handle,{repository}={}) {
  const data=handle&&poCeremonyOperations.get(handle);
  if(!data)return false;
  try{return canonicalProofJson(data.repository)===canonicalProofJson(repository)
    &&canonicalProofJson(inspectSignedDescriptorCustodyRepository(data.repository.primaryRoot))===canonicalProofJson(repository);}catch{return false;}
}
export function observePoHumanApprovalCeremonyOperation(handle) {
  const data=handle&&poCeremonyOperations.get(handle);
  if(!data||!isOwnedPoHumanApprovalCeremonyOperation(handle,{repository:data.repository}))fail("PO ceremony operation unavailable");
  return Object.freeze({entry:"po-human-approval",inputSha256:data.inputSha256});
}
export function executeOwnedPoHumanApprovalCeremonyOperation(handle) {
  const data=handle&&poCeremonyOperations.get(handle);
  if(!data||data.executed||!isOwnedPoHumanApprovalCeremonyOperation(handle,{repository:data.repository}))fail("PO ceremony operation unavailable or replayed");
  if(poCeremonyExecutor===null)throw poCeremonyOwnerRefusal("PO-CEREMONY-EXECUTOR-UNREGISTERED","PO ceremony executor is not registered");
  data.executed=true;
  return poCeremonyExecutor(data.args,data.dependencies);
}

// Set-once registration port. The script registers its ceremony body here; this file
// never imports the script. Registering the same function again returns the same
// operation opener; a second, different function is refused, and so is running an
// operation before any registration. The opener (the only writer of the registry) is NOT
// exported: it is handed back to the registrar alone, so only the holder of the registered
// executor can open an operation on it, exactly as only the script could before the move.
let poCeremonyExecutor=null,poCeremonyOpener=null;
function poCeremonyOwnerRefusal(code,message) {
  const error=new Error(message);
  error.name="PoCeremonyOwnerError";
  error.code=code;
  return error;
}
export function registerPoHumanApprovalCeremonyExecutor(executor) {
  if(typeof executor!=="function")throw poCeremonyOwnerRefusal("PO-CEREMONY-EXECUTOR-INVALID","PO ceremony executor must be a function");
  if(poCeremonyExecutor!==null){
    if(poCeremonyExecutor!==executor)throw poCeremonyOwnerRefusal("PO-CEREMONY-EXECUTOR-CONFLICT","a different PO ceremony executor is already registered");
    return poCeremonyOpener;
  }
  poCeremonyExecutor=executor;
  poCeremonyOpener=withPoHumanApprovalCeremonyOperation;
  return poCeremonyOpener;
}

// The one writer of the registry (it was inline in the script's `executeHumanApproval`):
// create the handle, record the operation, run, and always drop the record again.
function withPoHumanApprovalCeremonyOperation({repository,args,dependencies,inputSha256},run) {
  const handle=Object.freeze({});
  poCeremonyOperations.set(handle,{repository,args,dependencies,executed:false,inputSha256});
  try{return run(handle);}
  finally{poCeremonyOperations.delete(handle);}
}
