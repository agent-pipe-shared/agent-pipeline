// SPDX-License-Identifier: SUL-1.0
// Domain-specific physical source adapters. No handles or authority callbacks are minted here.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { canonical } from './po-approval-proof.mjs';
import { inspectSignedDescriptorCustodyRepository } from './worktree-lifecycle.mjs';
import { readAuthorityNamespace, readAuthoritySourceFile } from './session-authority-domain-owner.mjs';
import { readSourceOwnedAuthorityContext, inspectSourceOwnedCurrentAuthorityContext } from './session-requester-bridge.mjs';
import { validateNativeGoldfishHostObservation } from './native-goldfish-host-observation.mjs';
import { readClaudeHookSessionOwner } from './claude-hook-session-owner.mjs';

export const nativeManagedDigest = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : canonical(value)).digest('hex');
export function nativeManagedFault(reason) {
  const error = new Error(reason); error.name = 'SessionAuthorityError';
  error.code = 'SDC-AUTHORITY-UNAVAILABLE'; error.reason = reason; return error;
}
export function nativeManagedRepository(repository) {
  const observed = inspectSignedDescriptorCustodyRepository(repository?.primaryRoot);
  if (canonical(observed) !== canonical(repository)) throw nativeManagedFault('native-managed-repository-drift');
  return observed;
}
export function nativeManagedCurrentOwner(repository) {
  const context = readSourceOwnedAuthorityContext({ repository });
  if (context.status !== 'bound') {
    // T6-A fallback: a Claude hook process that entered its own hook-observed session scope.
    const hook = readClaudeHookSessionOwner({ repository });
    if (hook) return { association: { state: 'bound', target: { sessionId: hook.sessionId, descriptorSha256: hook.descriptorSha256, ownerNonceSha256: hook.ownerNonceSha256 } },
      descriptorHandle: null, assurance: 'physical-readback', ownerSource: hook.ownerSource };
    return { association: { state: 'unbound', target: null }, descriptorHandle: null, assurance: 'physical-readback' };
  }
  const observed = inspectSourceOwnedCurrentAuthorityContext({ repository });
  const requester = observed.currentRequester;
  return { association: { state: 'bound', target: { sessionId: requester.sessionId, descriptorSha256: requester.descriptorSha256, ownerNonceSha256: requester.ownerNonceSha256 } },
    descriptorHandle: observed.descriptorHandle, assurance: observed.assurance === 'controlled-unit-method' ? 'controlled-unit-method' : 'physical-readback' };
}
export function nativeManagedSourceRef(repository, path, sourceFact) {
  const suffix = relative(repository.commonDir, path);
  if (!suffix || suffix.startsWith(`..${sep}`) || suffix === '..' || suffix.includes('\\')) throw nativeManagedFault('native-managed-source-outside-common');
  return Object.freeze({ path: `.git/${suffix.split(sep).join('/')}`, sha256: sourceFact.sha256, size: sourceFact.size });
}
export function readNativeManagedSource(namespaceId, filePath) {
  return readAuthoritySourceFile({ namespaceId, filePath, semantic: ({ value }) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw nativeManagedFault('native-managed-json-required');
    return value;
  } });
}
/** True for a post-terminal custody record: published after the operation was released, so it is not part of the authority fact set once the terminal journal is closed. */
export const nativeManagedPostTerminalRecord = relativePath => /\/(advisor|readiness)-finalization\.json$/.test(relativePath);
/** The readiness host store publishes its private receipt next to processes/ after every complete run: <fingerprint>/receipts/<receipt id>.json. */
const readinessReceiptPath = /^([a-f0-9]{64})\/receipts\/(drh_[a-f0-9]{32})\.json$/;
const readinessNamespaceId = 'design-readiness-processes';
// One dispatch admission re-reads the native-goldfish namespace once per registry boundary and per operation (hundreds of times for
// the same unchanged files, ~35 ms each). A read is reused only while ALL of these hold: POSIX; the namespace's every directory and
// file still has the identical (dev, ino, mode, nlink, size, mtime, ctime) as when it was read; the newest mtime/ctime is older than
// the racy window (so a same-tick rewrite can never hide behind an equal stamp, as git's "racily clean" rule); and the read is younger
// than the max age (a bounded staleness for the repository check, never a standing cache). Anything else re-reads in full.
const inventoryReads = new Map();
const INVENTORY_REUSE_MAX_AGE_MS = 1000;
const INVENTORY_REUSE_RACY_MS = 2000;
function inventoryFileSignature(rootPath, racyMs) {
  if (process.platform === 'win32') return null;
  const rows = []; let newest = 0n; let count = 0;
  const visit = (path, depth) => {
    if (depth > 6 || ++count > 4096) throw new Error('inventory-signature-bound');
    const stat = lstatSync(path, { bigint: true });
    if (stat.mtimeNs > newest) newest = stat.mtimeNs;
    if (stat.ctimeNs > newest) newest = stat.ctimeNs;
    rows.push(`${relative(rootPath, path)}|${stat.dev}|${stat.ino}|${stat.mode}|${stat.nlink}|${stat.size}|${stat.mtimeNs}|${stat.ctimeNs}`);
    if (stat.isDirectory()) for (const name of readdirSync(path).sort()) visit(join(path, name), depth + 1);
  };
  try { visit(rootPath, 0); } catch { return null; }
  return Date.now() - Number(newest / 1000000n) < racyMs ? null : rows.join('\n');
}
// C73 G12a / C74 N1: a sibling stop publishes a record into the native namespace by an exclusive create (a temp file `.name.tmp`, then a hard link under the final name, then the temp is
// removed). Between those steps a scan sees the temp (an unknown entry, or ENOENT when it meets the unlink) and, for an instant, the record with two links (domain-private-ownership,
// the nlink check of the owner primitive, which stays as strict as ever). The write is not under the registry lock, so no reader can avoid the instant; the read changes nothing, so it is
// read again a few times (about 0.2 s in all) before the refusal is reported. This is the one home of that retry: every reader of the native namespace comes through here.
const SIBLING_PUBLICATION_REASONS = Object.freeze(['native-managed-unknown-native-entry', 'domain-private-ownership']);
function readWhileSiblingPublishes(read) {
  for (let attempt = 1; ; attempt += 1) {
    try { return read(); }
    catch (error) { if (!(error?.code === 'ENOENT' || SIBLING_PUBLICATION_REASONS.includes(error?.reason)) || attempt >= 6) throw error; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * attempt); }
  }
}
export function readNativeManagedInventory(repository, domain, { reuseMaxAgeMs = INVENTORY_REUSE_MAX_AGE_MS, reuseRacyMs = INVENTORY_REUSE_RACY_MS } = {}) {
  nativeManagedRepository(repository);
  const roots = domain === 'native-goldfish' ? [['native-goldfish-host-commit', join(repository.commonDir, 'agent-pipeline/run/native-goldfish-host-commit')]]
    : [[readinessNamespaceId, join(repository.commonDir, 'agent-pipeline/design-readiness-codex')], ['advisor-processes', join(repository.commonDir, 'agent-pipeline/advisor-codex')]];
  const signature = domain === 'native-goldfish' ? inventoryFileSignature(roots[0][1], reuseRacyMs) : null;
  const reusable = signature ? inventoryReads.get(roots[0][1]) : null;
  if (reusable && reusable.signature === signature && Date.now() - reusable.at < reuseMaxAgeMs) return reusable.result;
  const result = domain === 'native-goldfish' ? readWhileSiblingPublishes(() => readNativeManagedInventoryFresh(repository, domain, roots)) : readNativeManagedInventoryFresh(repository, domain, roots);
  if (signature) inventoryReads.set(roots[0][1], { signature, at: Date.now(), result });
  else if (domain === 'native-goldfish') inventoryReads.delete(roots[0][1]);
  return result;
}
export const NATIVE_GOLDFISH_ALLOWED_ENTRY_RE = /^(pending-(claude|codex)-[a-f0-9]{64}|agent-codex-[a-f0-9]{64}|observation-(claude|codex)-[a-f0-9]{64}|authority-owner-[a-f0-9]{64}|authority-terminal-[a-f0-9]{64}|authority-check-[a-f0-9]{64}|authority-scope-[a-f0-9]{64}-[1-9][0-9]{0,3}|authority-recheck-[a-f0-9]{64}-[1-9][0-9]{0,3}|authority-integration-[a-f0-9]{64}|authority-checkpoint-[a-f0-9]{64}-[1-9][0-9]{0,3})\.json$/;
function readNativeManagedInventoryFresh(repository, domain, roots) {
  // A readiness receipt is classified below and stays in the namespace membership, but it is not an operation journal entry:
  // the journal scan groups entries by directory and requires every group to hold an intent, which receipts/ never does.
  const withoutReceiptEntries = (namespaceId, scan) => namespaceId === readinessNamespaceId ? { ...scan, entries: scan.entries.filter(entry => !readinessReceiptPath.test(entry.relativePath)) } : scan;
  return roots.map(([namespaceId, rootPath]) => withoutReceiptEntries(namespaceId, readAuthorityNamespace({ namespaceId, rootPath, classifyEntry: ({ relativePath, value }) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw nativeManagedFault('native-managed-invalid-record');
    if (domain === 'native-goldfish') {
      if (!NATIVE_GOLDFISH_ALLOWED_ENTRY_RE.test(relativePath)) throw nativeManagedFault('native-managed-unknown-native-entry');
      if (relativePath.startsWith('pending-') && !['pipeline.native-goldfish-host-state.v1','pipeline.native-goldfish-host-state.v2','pipeline.native-goldfish-host-state.v3'].includes(value.schema)
        || relativePath.startsWith('agent-') && value.schema !== 'pipeline.native-goldfish-host-agent-binding.v1'
        || relativePath.startsWith('observation-') && !['pipeline.native-goldfish-host-observation.v1','pipeline.native-goldfish-host-observation.v2','pipeline.native-goldfish-host-observation.v3'].includes(value.schema)
        || relativePath.startsWith('authority-terminal-') && value.schema !== 'pipeline.native-goldfish-authority-terminal.v1'
        || relativePath.startsWith('authority-check-') && value.schema !== 'pipeline.native-goldfish-item-check.v1'
        || relativePath.startsWith('authority-scope-') && value.schema !== 'pipeline.native-goldfish-item-scope.v1'
        || relativePath.startsWith('authority-recheck-') && value.schema !== 'pipeline.native-goldfish-item-recheck.v1'
        || relativePath.startsWith('authority-integration-') && value.schema !== 'pipeline.native-goldfish-item-integration.v1'
        || relativePath.startsWith('authority-checkpoint-') && value.schema !== 'pipeline.native-goldfish-item-checkpoint.v1') throw nativeManagedFault('native-managed-native-schema');
      if(relativePath.startsWith('authority-owner-')&&value.schema!=='pipeline.native-goldfish-authority-owner.v1')throw nativeManagedFault('native-managed-native-owner-schema');
      if(relativePath.startsWith('observation-')&&!validateNativeGoldfishHostObservation(value))throw nativeManagedFault('native-managed-native-observation-shape');
    } else if (namespaceId === readinessNamespaceId && readinessReceiptPath.test(relativePath)) {
      // Exact shape only: the path pattern above, this schema, and an identity that matches the path it was found at.
      const [, fingerprint, receiptId] = readinessReceiptPath.exec(relativePath);
      if (value.schema !== 'pipeline.codex-readiness-host-receipt.v2' || value.receiptId !== receiptId || value.repoFingerprint !== fingerprint) throw nativeManagedFault('native-managed-managed-schema');
    } else {
      // The two finalization names are the controller's post-terminal records: the host publishes them into
      // the journal directory after finish() has released the operation (codex-isolated-structured-host.mjs).
      const names = '(intent|launcher|admission|child-intent|worker|child|exec-admission|execution|terminal|recovered-child|recovery|authority|advisor-finalization|readiness-finalization)';
      if (!(new RegExp(`^[a-f0-9]{64}/processes/codex-host-drh_[a-f0-9]{32}/${names}\\.json$`)).test(relativePath)) throw nativeManagedFault('native-managed-unknown-managed-entry');
      const name=relativePath.split('/').at(-1).slice(0,-5);
      const schemas={intent:'pipeline.codex-host-process-intent.v1',launcher:'pipeline.codex-host-launcher.v1',admission:'pipeline.codex-host-admission.v1',
        'child-intent':'pipeline.codex-host-child-intent.v1',worker:'pipeline.codex-host-worker.v1',child:'pipeline.codex-host-child.v1',
        'exec-admission':'pipeline.codex-host-exec-admission.v1',execution:'pipeline.codex-host-execution.v1',terminal:'pipeline.codex-host-terminal.v1',
        recovery:'pipeline.codex-host-recovery.v1',authority:'pipeline.codex-host-authority.v1',
        'advisor-finalization':['pipeline.codex-advisor-finalization.v1','pipeline.codex-advisor-failed-finalization.v1'],
        'readiness-finalization':'pipeline.codex-readiness-finalization.v1'};
      if(![].concat(schemas[name]??[]).includes(value.schema))throw nativeManagedFault('native-managed-managed-schema');
    }
    return value;
  } })));
}
export function nativeManagedAssociation(value){
  if(!value||Object.keys(value).sort().join(',')!=='state,target')throw nativeManagedFault('native-managed-association-shape');
  if(value.state==='unbound'&&value.target===null)return value;
  if(value.state!=='bound'||!value.target||Object.keys(value.target).sort().join(',')!=='descriptorSha256,ownerNonceSha256,sessionId'
    ||!/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/.test(value.target.sessionId)
    ||![value.target.descriptorSha256,value.target.ownerNonceSha256].every(v=>/^[a-f0-9]{64}$/.test(v)))throw nativeManagedFault('native-managed-association-binding');
  return value;
}
export function nativeManagedRegistryPresent(repository) {
  nativeManagedRepository(repository);
  const path = join(repository.commonDir, 'agent-pipeline/session-authority/catalogue.json');
  if (!existsSync(path)) return false;
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || realpathSync(path) !== path) throw nativeManagedFault('native-managed-catalogue-unsafe');
  return true;
}
