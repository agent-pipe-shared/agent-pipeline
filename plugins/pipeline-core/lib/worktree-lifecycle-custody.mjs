// SPDX-License-Identifier: SUL-1.0
// Guard module "worktree-lifecycle-custody" (layer 1), split out of worktree-lifecycle.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { CLEANUP_RECEIPT_SCHEMA, SHA256, assertExistingDirectoryPhysical, assertNoSymlinkComponents, assertPrivateRegularFile, cleanupManifestPath, cleanupReceiptPath, discoverRepository, ensureSafeId, fail, gitText, inspectSessionClosure, isInside, loadManifest, loadSessionDescriptor, localRoot, ownerDigest, publishExclusiveFile, rawSha256, runGit, sessionDescriptorPath, validSessionDescriptor } from "./worktree-lifecycle-support.mjs";

/** Read-only descriptor custody observation; raw bytes/nonces stay internal. */
export function inspectSignedDescriptorCustodyInputs(startPath, sessionId, { archivedDescriptorSha256 = null } = {}) {
  const repo = discoverRepository(startPath);
  ensureSafeId(sessionId, "session ID");
  const path = sessionDescriptorPath(repo, sessionId);
  let source = path;
  if (!existsSync(path) && archivedDescriptorSha256 !== null) {
    if (!SHA256.test(archivedDescriptorSha256)) fail("SDC-SHAPE", "invalid archive digest");
    source = join(localRoot(repo.commonDir), "session-descriptors", "signed-custody", "archived", `${sessionId}.${archivedDescriptorSha256}.json`);
  }
  assertNoSymlinkComponents(repo.commonDir, source);
  assertPrivateRegularFile(source, "SDC-PRIVATE-PATH", "custody descriptor");
  const bytes = readFileSync(source);
  if (bytes.length > 256 * 1024) fail("SDC-SHAPE", "descriptor exceeds bounded custody input");
  const value = JSON.parse(bytes);
  if (!validSessionDescriptor(value, repo, sessionId)) fail("SDC-DESCRIPTOR-UNAVAILABLE", "invalid descriptor binding");
  const target = file => {
    assertNoSymlinkComponents(repo.commonDir, file);
    assertPrivateRegularFile(file, "SDC-PRIVATE-PATH", "custody input");
    const before = lstatSync(file), raw = readFileSync(file), after = lstatSync(file);
    if (before.dev !== after.dev || before.ino !== after.ino || before.mode !== after.mode || before.nlink !== after.nlink || rawSha256(raw) !== rawSha256(readFileSync(file))) fail("SDC-DESCRIPTOR-CAS", "custody observation changed");
    return { raw, target: { path: `.git/${relative(repo.commonDir, file).split(sep).join("/")}`, schema: JSON.parse(raw).schema, sha256: rawSha256(raw), size: raw.length,
      identity: { dev: String(after.dev), ino: String(after.ino), mode: after.mode, nlink: after.nlink } } };
  };
  const descriptor = target(source);
  if (rawSha256(descriptor.raw) !== rawSha256(bytes)) fail("SDC-DESCRIPTOR-CAS", "descriptor changed between validation and capture");
  // Archive readback preserves the original signed active path, not an alternate target.
  descriptor.target.path = `.git/${relative(repo.commonDir, path).split(sep).join("/")}`;
  const manifestPath = cleanupManifestPath(repo, sessionId);
  let manifest = { state: "absent", path: `.git/${relative(repo.commonDir, manifestPath).split(sep).join("/")}` };
  if (existsSync(manifestPath)) {
    const checked = loadManifest(repo, sessionId, value.ownerNonce);
    if (!Number.isSafeInteger(checked.manifest.revision) || checked.manifest.revision < 0) fail("SDC-MANIFEST-UNAVAILABLE", "invalid manifest revision");
    const observed = target(manifestPath);
    manifest = { state: "present", target: observed.target, revision: checked.manifest.revision };
  }
  const lockPath = `${manifestPath}.lock`;
  assertNoSymlinkComponents(repo.commonDir, lockPath);
  const manifestLock = existsSync(lockPath)
    ? { status: "held", path: `.git/${relative(repo.commonDir, lockPath).split(sep).join("/")}`, sha256: null }
    : { status: "absent", path: `.git/${relative(repo.commonDir, lockPath).split(sep).join("/")}` };
  return { repository: { primaryRoot: repo.primaryRoot, commonDir: repo.commonDir, candidate: custodyCandidate(repo) },
    sessionId, ownerNonce: value.ownerNonce, descriptor: descriptor.target, bytes: descriptor.raw, manifest, manifestLock,
    activePath: path, activePresent: existsSync(path), ownerRuntime: value.ownerRuntime ?? null };
}

// A repository with no first commit (unborn HEAD) is the normal state of a greenfield project at kickoff, but
// `git rev-parse HEAD` / `HEAD^{tree}` fail on it exactly as on a broken repository. Custody therefore reports
// it as a typed unborn candidate in the representation human-guard-override.mjs already owns
// (HGO_SIGNATURE_UNBORN_COMMIT_SENTINEL / UNBORN_TREE_OID): the all-zero commit id no real commit can carry plus
// git's empty-tree object id. Both ids are SHA-1 values, so any other object format keeps failing closed with
// the original git error. The sentinel is an observation only and is never a revision to hand to git. A born
// repository takes the unchanged pair of rev-parse calls, so its candidate is byte-identical to before.
const CUSTODY_UNBORN_COMMIT = "0".repeat(40);

const CUSTODY_UNBORN_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

// Same exit-code-only signal as human-guard-override.mjs: HEAD is attached to a branch (`symbolic-ref -q HEAD`
// succeeds) that resolves to no object yet. A detached or missing HEAD fails symbolic-ref and stays an error.
function custodyHeadIsUnborn(repo) {
  try {
    if (repo.objectFormat !== "sha1") return false;
    const attached = runGit(repo.primaryRoot, ["symbolic-ref", "-q", "HEAD"], { allowNonzero: true });
    if (attached.status !== 0) return false;
    return runGit(repo.primaryRoot, ["rev-parse", "--verify", "-q", "HEAD"], { allowNonzero: true }).status !== 0;
  } catch { return false; }
}

const CUSTODY_OID_LINE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u;

// HEAD is resolved from the files git itself reads (HEAD, the loose branch ref, packed-refs), so a custody inspection
// starts git only when the commit is one this process has not seen: a commit's tree never changes, hence a per-process
// commit -> tree map. The commit is read from the files on EVERY inspection (a host commit moves HEAD inside a
// boundary), and every uncertain shape returns null so the caller takes the original git call: reftable, a symlinked
// HEAD or ref, a symbolic ref chain, a branch name outside a plain safe set, any read error, and any replace ref
// (loose or packed) because a replacement changes what `HEAD^{tree}` answers for a commit already seen.
const CUSTODY_TREE_BY_COMMIT = new Map();

const CUSTODY_TREE_LIMIT = 512;

const CUSTODY_PACKED_REFS = new Map();

const CUSTODY_LOOSE_OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})\n?$/u;

const CUSTODY_HEAD_REF = /^ref: (refs\/heads\/[A-Za-z0-9_][A-Za-z0-9._\/-]*)\n?$/u;

function custodySafeBranchRef(ref) {
  return ref.split("/").every((segment) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/u.test(segment) && !segment.endsWith(".") && !segment.endsWith(".lock") && !segment.includes(".."));
}

// Small regular file (lstat: a symlink is not one) or null for anything else.
function custodyRegularFileText(path) {
  const info = lstatSync(path);
  return info.isFile() && info.size <= 65536 ? readFileSync(path, "utf8") : null;
}

// packed-refs parsed once per observed file state (inode, size and both timestamps), re-read as soon as any of them moves.
function custodyPackedRefs(path) {
  let before;
  try { before = lstatSync(path, { bigint: true }); } catch (error) {
    if (error?.code === "ENOENT") return { refs: new Map(), replace: false };
    return null;
  }
  if (!before.isFile()) return null;
  const key = `${before.dev}:${before.ino}:${before.size}:${before.mtimeNs}:${before.ctimeNs}`;
  const hit = CUSTODY_PACKED_REFS.get(path);
  if (hit && hit.key === key) return hit;
  const text = readFileSync(path, "utf8");
  const after = lstatSync(path, { bigint: true });
  if (`${after.dev}:${after.ino}:${after.size}:${after.mtimeNs}:${after.ctimeNs}` !== key) return null;
  const refs = new Map();
  let replace = false;
  for (const line of text.split("\n")) {
    if (line === "" || line[0] === "#" || line[0] === "^") continue;
    const space = line.indexOf(" ");
    if (space < 0) return null;
    const name = line.slice(space + 1);
    if (name.startsWith("refs/replace/")) replace = true;
    refs.set(name, line.slice(0, space));
  }
  const parsed = { key, refs, replace };
  CUSTODY_PACKED_REFS.set(path, parsed);
  return parsed;
}

function custodyHeadFromFiles(repo) {
  try {
    const dir = repo.commonDir;
    if (existsSync(join(dir, "reftable")) || existsSync(join(dir, "refs", "replace"))) return null;
    const packed = custodyPackedRefs(join(dir, "packed-refs"));
    if (packed === null || packed.replace) return null;
    const head = custodyRegularFileText(join(dir, "HEAD"));
    if (head === null) return null;
    if (CUSTODY_LOOSE_OID.test(head)) return head.trim();
    const match = CUSTODY_HEAD_REF.exec(head);
    if (match === null || !custodySafeBranchRef(match[1])) return null;
    let loose;
    try { loose = custodyRegularFileText(join(dir, ...match[1].split("/"))); } catch (error) {
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") return null;
    }
    if (loose === undefined) {
      const oid = packed.refs.get(match[1]);
      return typeof oid === "string" && CUSTODY_LOOSE_OID.test(oid) ? oid : null;
    }
    return loose !== null && CUSTODY_LOOSE_OID.test(loose) ? loose.trim() : null;
  } catch { return null; }
}

function custodyTreeKey(repo, commit) { return `${repo.commonDir}\0${commit}`; }

function custodyRememberTree(repo, commit, tree) {
  if (CUSTODY_TREE_BY_COMMIT.size >= CUSTODY_TREE_LIMIT) CUSTODY_TREE_BY_COMMIT.delete(CUSTODY_TREE_BY_COMMIT.keys().next().value);
  CUSTODY_TREE_BY_COMMIT.set(custodyTreeKey(repo, commit), tree);
}

function custodyCandidate(repo) {
  const resolved = custodyHeadFromFiles(repo);
  if (resolved !== null) {
    const known = CUSTODY_TREE_BY_COMMIT.get(custodyTreeKey(repo, resolved));
    if (known !== undefined) return { commit: resolved, tree: known };
  }
  // One `git rev-parse` answers both revisions (one process instead of two), so the commit and the tree it names
  // come from the same read of HEAD. Anything but exactly two object ids -- an unborn HEAD, a failure, an
  // unexpected shape -- takes the original pair of calls below, which keep their exact outcomes and errors.
  try {
    const lines = gitText(repo.primaryRoot, ["rev-parse", "HEAD", "HEAD^{tree}"]).split("\n");
    if (lines.length === 2 && lines.every((line) => CUSTODY_OID_LINE.test(line))) {
      custodyRememberTree(repo, lines[0], lines[1]);
      return { commit: lines[0], tree: lines[1] };
    }
  } catch { /* falls through to the unchanged sequence */ }
  let commit;
  try { commit = gitText(repo.primaryRoot, ["rev-parse", "HEAD"]); } catch (error) {
    if (error?.code === "WT-GIT-FAILED" && custodyHeadIsUnborn(repo)) return { commit: CUSTODY_UNBORN_COMMIT, tree: CUSTODY_UNBORN_TREE };
    throw error;
  }
  return { commit, tree: gitText(repo.primaryRoot, ["rev-parse", "HEAD^{tree}"]) };
}

// The repository's TOPOLOGY (physical start, common directory, primary root, object format and the primary-worktree
// proof) is observed once per process instead of on every custody inspection (it used to live only for one registry
// boundary entry, and the profile of a Windows dispatch still showed hundreds of discovery starts). The part that
// does change -- the HEAD commit and tree, moved by a host commit -- is read from the files git reads on EVERY
// inspection (custodyCandidate), never memoized. A memoized topology is re-validated against the filesystem on each
// use: its common directory and primary root must still be the physical directories observed, and the `.git` / `HEAD`
// entries of every directory from the start up to the primary root must carry the identities observed (a nested
// repository created below a memoized start changes the answer of git's upward search). Anything else drops the memo
// and takes the full rediscovery, which throws as before.
const custodyTopologyMemo = new Map();

const CUSTODY_TOPOLOGY_LIMIT = 64;

// Kept as the boundary entry point of the registry: the memo no longer ends with the scope, so it is a pass-through.
export function withCustodyTopologyScope(operation) { return operation(); }

function custodyEntryIdentity(path) {
  try {
    const info = lstatSync(path, { bigint: true });
    return `${info.dev}:${info.ino}:${info.isDirectory() ? "d" : info.isFile() ? "f" : info.isSymbolicLink() ? "l" : "o"}`;
  } catch { return "-"; }
}

function custodyTopologyWitness(start, primaryRoot) {
  if (!isInside(primaryRoot, start)) return null;
  const rows = [];
  for (let directory = start; ; directory = dirname(directory)) {
    rows.push(`${custodyEntryIdentity(directory)}|${custodyEntryIdentity(join(directory, ".git"))}|${custodyEntryIdentity(join(directory, "HEAD"))}`);
    if (directory === primaryRoot || dirname(directory) === directory) break;
  }
  return rows.join("\n");
}

function custodyTopology(startPath) {
  const start = assertExistingDirectoryPhysical(startPath, "repository path");
  const key = `${start}\0${process.env.GIT_CEILING_DIRECTORIES ?? ""}`;
  const memo = custodyTopologyMemo.get(key);
  if (memo) {
    try {
      assertExistingDirectoryPhysical(memo.repo.commonDir, "git common directory");
      assertExistingDirectoryPhysical(memo.repo.primaryRoot, "primary checkout");
      if (custodyTopologyWitness(start, memo.repo.primaryRoot) === memo.witness) return memo.repo;
    } catch { /* dropped below; the rediscovery decides */ }
    custodyTopologyMemo.delete(key);
  }
  const repo = discoverRepository(start);
  const witness = custodyTopologyWitness(start, repo.primaryRoot);
  if (witness !== null) {
    if (custodyTopologyMemo.size >= CUSTODY_TOPOLOGY_LIMIT) custodyTopologyMemo.delete(custodyTopologyMemo.keys().next().value);
    custodyTopologyMemo.set(key, { repo, witness });
  }
  return repo;
}

// Opt-in authority trace (diagnostics only): plain module-level counters, never printed from here.
const custodyInspectionCounters = { count: 0, ms: 0, maxMs: 0 };

export function custodyInspectionStats() { return { ...custodyInspectionCounters }; }

export function inspectSignedDescriptorCustodyRepository(startPath) {
  const startedAt = Date.now();
  try {
    const repo = custodyTopology(startPath);
    return { primaryRoot: repo.primaryRoot, commonDir: repo.commonDir, candidate: custodyCandidate(repo) };
  } finally {
    const elapsed = Date.now() - startedAt;
    custodyInspectionCounters.count += 1;
    custodyInspectionCounters.ms += elapsed;
    if (elapsed > custodyInspectionCounters.maxMs) custodyInspectionCounters.maxMs = elapsed;
  }
}

// A physical archive is not a current invocation credential. Only an actual
// owner retirement in this module creates a current-process closure brand.
export const ownedDescriptorClosures = new Map();

const OWNED_DESCRIPTOR_CLOSURE_SCHEMA = 'pipeline.owned-descriptor-closure.v1';

export function ownedClosureKey(repository,target) {
  return rawSha256(Buffer.from(JSON.stringify({primaryRoot:repository.primaryRoot,
    commonDir:repository.commonDir,sessionId:target.sessionId,descriptorSha256:target.descriptorSha256,
    ownerNonceSha256:target.ownerNonceSha256})));
}

export function ownedClosureRead(repo,path) {
  assertNoSymlinkComponents(repo.commonDir,path);
  assertPrivateRegularFile(path,'WT-OWNED-CLOSURE','owned descriptor closure source');
  const before=lstatSync(path),bytes=readFileSync(path),after=lstatSync(path);
  if(before.dev!==after.dev||before.ino!==after.ino||before.mode!==after.mode
      ||before.nlink!==after.nlink||bytes.length!==after.size
      ||rawSha256(bytes)!==rawSha256(readFileSync(path)))
    fail('WT-OWNED-CLOSURE-CAS','owned closure source changed');
  return {bytes,ref:{path:`.git/${relative(repo.commonDir,path).split(sep).join('/')}`,
    sha256:rawSha256(bytes),size:bytes.length}};
}

function ownedClosureReceipt(repo,sessionId) {
  const path=cleanupReceiptPath(repo,sessionId);
  if(!existsSync(path))return null;
  const read=ownedClosureRead(repo,path),value=JSON.parse(read.bytes.toString('utf8'));
  if(!value||typeof value!=='object'||Array.isArray(value)
      ||JSON.stringify(Object.keys(value).sort())!==JSON.stringify(['schema','sessionSha256','status','counts','outcomes','completedAt'].sort())
      ||value.schema!==CLEANUP_RECEIPT_SCHEMA||value.sessionSha256!==rawSha256(Buffer.from(sessionId))
      ||value.status!=='complete'||typeof value.completedAt!=='string'||Number.isNaN(Date.parse(value.completedAt)))
    fail('WT-OWNED-CLOSURE','owner cleanup receipt is not complete');
  return {...read,value,path};
}

export function prepareOwnedDescriptorClosure(loaded) {
  const receipt=ownedClosureReceipt(loaded.repo,loaded.sessionId);
  if(receipt===null)return null; // Preserve legacy retirement; it cannot mint an owned closure.
  const witnessRepository=inspectSignedDescriptorCustodyRepository(loaded.repo.primaryRoot);
  const witnessTarget={sessionId:loaded.sessionId,descriptorSha256:loaded.descriptorSha256,ownerNonceSha256:ownerDigest(loaded.ownerNonce)};
  const owner=sourceCreatedDescriptorOwners.get(ownedClosureKey(witnessRepository,witnessTarget));
  const witness=ownedSessionCleanupWitnesses.get(ownedClosureKey(witnessRepository,witnessTarget));
  if(!owner||!witness)return null; // Ordinary legacy retirement preserves its original API; no closure brand.
  if(JSON.stringify(witness.repository)!==JSON.stringify(witnessRepository)
      ||witness.descriptorRef.sha256!==loaded.descriptorSha256
      ||JSON.stringify(witness.closureRef)!==JSON.stringify(receipt.ref))
    fail('WT-OWNED-CLOSURE-UNAVAILABLE','actual owning cleanup completion witness unavailable');
  const original=ownedClosureRead(loaded.repo,loaded.path);
  if(original.ref.sha256!==loaded.descriptorSha256)
    fail('WT-OWNED-CLOSURE-CAS','owner descriptor changed before archival');
  const descriptor=JSON.parse(original.bytes.toString('utf8'));
  if(!validSessionDescriptor(descriptor,loaded.repo,loaded.sessionId)||descriptor.ownerNonce!==loaded.ownerNonce)
    fail('WT-OWNED-CLOSURE','owner descriptor provenance changed');
  const repository=inspectSignedDescriptorCustodyRepository(loaded.repo.primaryRoot);
  const target={sessionId:loaded.sessionId,descriptorSha256:loaded.descriptorSha256,
    ownerNonceSha256:ownerDigest(loaded.ownerNonce)};
  const directory=join(localRoot(loaded.repo.commonDir),'session-descriptors','owned-retirement');
  const stem=`${target.sessionId}.${target.descriptorSha256}`;
  const archivePath=join(directory,`${stem}.descriptor.json`),proofPath=join(directory,`${stem}.proof.json`);
  // Exclusive publication never overwrites interrupted or historical archives.
  publishExclusiveFile(archivePath,original.bytes);
  const archive=ownedClosureRead(loaded.repo,archivePath);
  const proof={schema:OWNED_DESCRIPTOR_CLOSURE_SCHEMA,repository,target,
    descriptorRef:original.ref,archiveRef:archive.ref,closureRef:receipt.ref,
    closureCompletedAt:receipt.value.completedAt};
  publishExclusiveFile(proofPath,Buffer.from(JSON.stringify(proof,null,2)+'\n'));
  const proofRead=ownedClosureRead(loaded.repo,proofPath);
  const current=ownedClosureRead(loaded.repo,loaded.path);
  const currentReceipt=ownedClosureRead(loaded.repo,receipt.path);
  if(current.ref.sha256!==original.ref.sha256||currentReceipt.ref.sha256!==receipt.ref.sha256
      ||JSON.stringify(inspectSignedDescriptorCustodyRepository(loaded.repo.primaryRoot))!==JSON.stringify(repository)
      ||existsSync(cleanupManifestPath(loaded.repo,loaded.sessionId)))
    fail('WT-OWNED-CLOSURE-CAS','owner retirement preimage changed after archival');
  return {repo:loaded.repo,repository,target,descriptorRef:original.ref,archivePath,archiveRef:archive.ref,
    proofPath,proofRef:proofRead.ref,closurePath:receipt.path,closureRef:receipt.ref};
}

export function publishOwnedDescriptorClosure(loaded,prepared) {
  if(prepared===null)return;
  if(existsSync(loaded.path)||inspectSessionClosure(loaded.repo.primaryRoot,loaded.sessionId).status!=='closed')
    fail('WT-OWNED-CLOSURE-CAS','owner retirement did not reach completed physical closure');
  ownedDescriptorClosures.set(ownedClosureKey(prepared.repository,prepared.target),prepared);
}

export function inspectOwnedSessionDescriptorClosure({repository,target}) {
  try {
    if(!target||JSON.stringify(Object.keys(target).sort())!==JSON.stringify(['sessionId','descriptorSha256','ownerNonceSha256'].sort()))
      fail('WT-OWNED-CLOSURE','invalid closure target');
    ensureSafeId(target.sessionId,'session ID');
    if(!SHA256.test(target.descriptorSha256)||!SHA256.test(target.ownerNonceSha256))
      fail('WT-OWNED-CLOSURE','invalid closure target digest');
    const actual=inspectSignedDescriptorCustodyRepository(repository.primaryRoot);
    if(JSON.stringify(actual)!==JSON.stringify(repository))fail('WT-OWNED-CLOSURE-CAS','closure candidate changed');
    const prepared=ownedDescriptorClosures.get(ownedClosureKey(actual,target));
    if(!prepared||JSON.stringify(prepared.repository)!==JSON.stringify(actual))
      fail('WT-OWNED-CLOSURE','no source-owned retirement brand');
    const archive=ownedClosureRead(prepared.repo,prepared.archivePath);
    const proof=ownedClosureRead(prepared.repo,prepared.proofPath);
    const receipt=ownedClosureReceipt(prepared.repo,target.sessionId);
    if(!receipt||JSON.stringify(archive.ref)!==JSON.stringify(prepared.archiveRef)
        ||JSON.stringify(proof.ref)!==JSON.stringify(prepared.proofRef)
        ||JSON.stringify(receipt.ref)!==JSON.stringify(prepared.closureRef)
        ||existsSync(sessionDescriptorPath(prepared.repo,target.sessionId))
        ||existsSync(cleanupManifestPath(prepared.repo,target.sessionId)))
      fail('WT-OWNED-CLOSURE-CAS','owner closure physical prefix changed');
    const descriptor=JSON.parse(archive.bytes.toString('utf8'));
    if(!validSessionDescriptor(descriptor,prepared.repo,target.sessionId)
        ||rawSha256(archive.bytes)!==target.descriptorSha256
        ||ownerDigest(descriptor.ownerNonce)!==target.ownerNonceSha256)
      fail('WT-OWNED-CLOSURE-CAS','owner closure archive binding changed');
    return Object.freeze({status:'closed',target:Object.freeze({...target}),
      descriptorRef:Object.freeze({...prepared.descriptorRef}),archiveRef:Object.freeze({...prepared.archiveRef}),
      proofRef:Object.freeze({...prepared.proofRef}),closureRef:Object.freeze({...prepared.closureRef}),
      repository:Object.freeze({...actual,candidate:Object.freeze({...actual.candidate})}),assurance:'physical-owner-retirement'});
  } catch(error) { return Object.freeze({status:'unavailable',code:error.code??'WT-OWNED-CLOSURE',reason:'owned-retirement-readback-unavailable'}); }
}

// Read-only preimage and private completion witness around the unchanged owner
// cleanup writer. Historical or caller-authored receipt JSON cannot create it.
const ownedSessionCleanupWitnesses = new Map();

export function recordOwnedSessionCleanupCompletion(repo,fields,receiptPath,preimage) {
  if(preimage===null)return; // No current original descriptor, no closure authority.
  try {
    const loaded=loadSessionDescriptor(repo.primaryRoot,fields.sessionId,{expectedDescriptorSha256:preimage.target.descriptorSha256});
    const receipt=ownedClosureReceipt(repo,fields.sessionId);
    const repository=inspectSignedDescriptorCustodyRepository(repo.primaryRoot);
    if(loaded.ownerNonce!==fields.ownerNonce||!receipt||receipt.path!==receiptPath
        ||existsSync(cleanupManifestPath(repo,fields.sessionId))
        ||JSON.stringify(repository)!==JSON.stringify(preimage.repository))return;
    ownedSessionCleanupWitnesses.set(ownedClosureKey(repository,preimage.target),
      {repository,target:preimage.target,descriptorRef:preimage.descriptorRef,closureRef:receipt.ref});
  } catch { /* Cleanup result is preserved; retirement will refuse missing provenance. */ }
}

// These capabilities exist only after this module's actual creation and
// cleanup/retirement effects. Neither archived JSON nor a caller's tuple mints
// an owning handle. There is deliberately no cross-process reconstruction.
export const sourceCreatedDescriptorOwners = new Map();

const sourceCreatedDescriptorOwnerHandles = new WeakMap();

const sourceCreatedDescriptorClosureHandles = new WeakMap();

const OWNED_DESCRIPTOR_LIFETIME_LIMIT = 4096;

export function assertOwnedDescriptorLifetimeCapacity() {
  if (sourceCreatedDescriptorOwners.size >= OWNED_DESCRIPTOR_LIFETIME_LIMIT)
    fail('WT-OWNED-CLOSURE-UNAVAILABLE', 'source-owned descriptor lifetime bound');
}

export function retainSourceCreatedDescriptorOwner(repo, path, descriptor) {
  const bytes = readFileSync(path);
  const target = Object.freeze({sessionId:descriptor.sessionId,
    descriptorSha256:rawSha256(bytes),ownerNonceSha256:ownerDigest(descriptor.ownerNonce)});
  const key = ownedClosureKey(repo,target);
  if (sourceCreatedDescriptorOwners.has(key))
    fail('WT-OWNED-CLOSURE-CAS', 'source-created owner already retained');
  const handle = Object.freeze({});
  const value = {handle,target,primaryRoot:repo.primaryRoot,commonDir:repo.commonDir,
    ownerNonce:descriptor.ownerNonce,ownerRuntime:descriptor.ownerRuntime,closureHandle:null};
  sourceCreatedDescriptorOwnerHandles.set(handle,value);
  sourceCreatedDescriptorOwners.set(key,value);
}

export function observeOwnedSessionDescriptorClosureHandle({repository,target,ownerHandle}) {
  const owner = sourceCreatedDescriptorOwnerHandles.get(ownerHandle);
  if (!owner || JSON.stringify(owner.target) !== JSON.stringify(target)
      || owner.primaryRoot !== repository?.primaryRoot || owner.commonDir !== repository?.commonDir)
    fail('WT-OWNED-CLOSURE-UNAVAILABLE', 'actual source-created owner capability required');
  const observed = inspectOwnedSessionDescriptorClosure({repository,target});
  if (observed.status !== 'closed')
    fail('WT-OWNED-CLOSURE-UNAVAILABLE', 'actual owning cleanup and retirement required');
  if (!owner.closureHandle) {
    const handle = Object.freeze({});
    sourceCreatedDescriptorClosureHandles.set(handle,{owner,repository:structuredClone(repository),target:structuredClone(target)});
    owner.closureHandle=handle;
  }
  return owner.closureHandle;
}

export function inspectOwnedSessionDescriptorClosureHandle(closureHandle,{repository,target}) {
  const value=sourceCreatedDescriptorClosureHandles.get(closureHandle);
  if (!value || JSON.stringify(value.repository)!==JSON.stringify(repository)
      || JSON.stringify(value.target)!==JSON.stringify(target))
    fail('WT-OWNED-CLOSURE-UNAVAILABLE','unowned descriptor closure handle');
  const observed=inspectOwnedSessionDescriptorClosure({repository,target});
  if (observed.status!=='closed')
    fail('WT-OWNED-CLOSURE-CAS','owning descriptor closure changed');
  return observed;
}
