// SPDX-License-Identifier: SUL-1.0
// Criterion-bound pin (QG-04) for item
// pipeline.host-crash-during-verify-leaves-a-descriptor-no-recovery-verb-can-clear, governing criterion AC-203
// (specs/sprint-alfred-epic/spec.md, bytes 216884..217056), applying the PO decision of 2026-10-17
// (specs/sprint-alfred-epic/plans/po-decisions-2026-10-12.md, "Windows authority ancestors above the repository"):
// Ordinary host/project/source owner and write ACLs are observed and bound into native facts, not used as hardening gates.
// Pipeline-owned private state keeps its strict owner and protected-DACL checks; path containment and physical alias checks remain.
//
// Commit b554c495c applied the decision to verify-journal only. The requester/controller callers walked the ancestor chain of a
// repository path without the repository root as boundary, so the real controlled-method fixture refused with
// WIN-AUTH-ANCESTOR-MUTATION on any host whose drive root or first-level directory is writable by Authenticated Users.
//
// Cases drive the real requester storage and the real createControlledMethodRuntimeFixture on a real NTFS fixture: a git
// repository below a base directory that deliberately grants a foreign principal write (the human-controlled ancestor).
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const checkoutScratch = resolve(pluginRoot, '..', '..', 'scratch');
const isWindows = process.platform === 'win32';
const HOST_LIMITATION = 'HOST-LIMITATION(windows-only): native Windows DACL, owner and requester-storage fixtures need a win32 host; owner: ALF-C-ANCESTOR-CALLERS Windows qualification; due: 2026-10-31; runs on: any native Windows host';
const FOREIGN = '*S-1-5-11'; // Authenticated Users: a principal that is neither the current user, SYSTEM nor Administrators
const systemExe = (name) => join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, {encoding: 'utf8', windowsHide: true, ...options});
  assert.equal(result.status, 0, `${executable} ${args.join(' ')} -> ${result.status}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}

const fixture = {};
const loaded = {};
const ceilingBefore = {had: false, value: undefined};

async function load() {
  if (loaded.backend) return loaded;
  const modules = (name) => import(pathToFileURL(join(pluginRoot, 'lib', name)).href);
  loaded.backend = await modules('windows-owned-authority-backend.mjs');
  loaded.runtime = await modules('windows-requester-runtime.mjs');
  loaded.bridge = await modules('session-requester-bridge.mjs');
  loaded.lifecycle = await modules('worktree-lifecycle.mjs');
  return loaded;
}

function protect(directory) {
  run(systemExe('icacls.exe'), [directory, '/inheritance:r']);
  run(systemExe('icacls.exe'), [directory, '/grant:r', `*${fixture.sid}:(OI)(CI)F`]);
}
function grantForeignWrite(directory) {
  run(systemExe('icacls.exe'), [directory, '/grant', `${FOREIGN}:(OI)(CI)M`]);
}
// Every git call of the fixture runs under a ceiling at the fixture base so discovery can never reach the checkout.
function git(cwd, args) {
  return run('git', args, {cwd, env: {...process.env, GIT_CEILING_DIRECTORIES: fixture.base}});
}
function makeRepository(name, {rootClean, gitClean}) {
  const root = join(fixture.base, name);
  mkdirSync(root);
  if (rootClean) protect(root); // otherwise the root inherits the foreign write grant from the fixture base above it
  git(root, ['init', '-q']);
  const dotGit = join(root, '.git');
  if (!gitClean) grantForeignWrite(dotGit);
  return {root, dotGit};
}
function refusal(error) {
  return error?.code === 'SDC-AUTHORITY-UNAVAILABLE' && /^WIN-AUTH-(?:OWNER|DACL)$/u.test(error.reason ?? '');
}
function custody(repository) {
  return loaded.lifecycle.inspectSignedDescriptorCustodyRepository(repository.root);
}

test.before(async () => {
  if (!isWindows) return;
  mkdirSync(checkoutScratch, {recursive: true});
  fixture.base = realpathSync(mkdtempSync(join(checkoutScratch, 'alf-req-anc-')));
  fixture.sid = run(systemExe('whoami.exe'), ['/user', '/fo', 'csv', '/nh']).match(/"(S-1-5-[0-9-]+)"/u)?.[1];
  assert.ok(fixture.sid, 'current SID');
  ceilingBefore.had = Object.hasOwn(process.env, 'GIT_CEILING_DIRECTORIES');
  ceilingBefore.value = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = fixture.base; // in-process git calls of the modules under test stay inside the fixture
  // The directory ABOVE every fixture repository grants a foreign principal write: the human-controlled ancestor.
  grantForeignWrite(fixture.base);
  fixture.clean = makeRepository('clean', {rootClean: true, gitClean: true});
  fixture.rootBad = makeRepository('root-bad', {rootClean: false, gitClean: true});
  fixture.belowBad = makeRepository('below-bad', {rootClean: true, gitClean: false});
  await load();
});
test.after(() => {
  if (!isWindows) return;
  if (ceilingBefore.had) process.env.GIT_CEILING_DIRECTORIES = ceilingBefore.value;
  else delete process.env.GIT_CEILING_DIRECTORIES;
  if (fixture.base) rmSync(fixture.base, {recursive: true, force: true});
});

const winTest = (name, fn) => test(name, {skip: isWindows ? false : HOST_LIMITATION, timeout: 240000}, fn);
const fixtureRootFor = (repository, name) => join(repository.dotGit, 'agent-pipeline', 'controlled-method-fixtures', name);
const sessionId = 'ancestor-pin-session';

winTest('control: the fixture base really grants a foreign principal write and ordinary observation accepts it', async () => {
  const {backend} = await load();
  assert.equal(typeof backend.observeWindowsAuthorityAncestor({path: fixture.base}).nativeFactsSha256, 'string');
});

winTest('requester storage walks the ancestors of a repository path with the repository root as boundary and keeps its CAS deterministic', async () => {
  const {runtime} = await load();
  const storage = runtime.createWindowsRequesterStorage({repository: custody(fixture.clean)});
  assert.equal(typeof runtime.ensureWindowsRequesterNamespace(storage).namespaceSha256, 'string');
  const path = '.git/agent-pipeline/run/session-requesters/ancestor-pin.1.json';
  const published = runtime.publishWindowsRequesterPrivateRecord({storage, path, value: {schema: 'ancestor-pin'}, expectedRef: null});
  assert.equal(published.committed, true);
  // The same boundary applies before and after the operation, so the read-back CAS holds.
  const read = runtime.readWindowsRequesterPrivateRef({storage, ref: published.ref});
  assert.deepEqual(read.value, {schema: 'ancestor-pin'});
  assert.equal(read.ref.sha256, published.ref.sha256);
});

winTest('createControlledMethodRuntimeFixture is not refused by a foreign-writable ancestor strictly above the repository root', async () => {
  const {bridge} = await load();
  const repository = custody(fixture.clean);
  const controlled = bridge.createControlledMethodRuntimeFixture({repository, fixtureRoot: fixtureRootFor(fixture.clean, 'fx-ancestor-pin'), sessionId});
  try {
    assert.equal(typeof controlled.run, 'function');
    assert.equal(typeof controlled.requesterHandle, 'object'); // the binding result carries requesterHandle/bindingRef, not a status
    // Re-reading the bound requester inside the controlled context re-walks the private requester records and their ancestors.
    const context = controlled.run(() => bridge.readSourceOwnedAuthorityContext({repository}));
    assert.equal(context.status, 'bound');
    assert.equal(context.requesterHandle, controlled.requesterHandle);
  } finally {
    await controlled.dispose();
  }
});

winTest('a foreign write grant at the repository root does not block requester storage or the controlled fixture', async () => {
  const {runtime, bridge} = await load();
  const repository = custody(fixture.rootBad);
  const storage = runtime.createWindowsRequesterStorage({repository});
  assert.equal(typeof runtime.ensureWindowsRequesterNamespace(storage).namespaceSha256, 'string');
  const controlled = bridge.createControlledMethodRuntimeFixture({repository, fixtureRoot: fixtureRootFor(fixture.rootBad, 'fx-root-acl'), sessionId});
  try { assert.equal(typeof controlled.run, 'function'); } finally { await controlled.dispose(); }
});

winTest('a foreign-writable common directory is accepted but an explicit private-state grant is refused', async () => {
  const {runtime, bridge} = await load();
  const repository = custody(fixture.belowBad);
  const storage = runtime.createWindowsRequesterStorage({repository});
  assert.equal(typeof runtime.ensureWindowsRequesterNamespace(storage).namespaceSha256, 'string');
  const privateRoot = join(repository.commonDir, 'agent-pipeline');
  grantForeignWrite(privateRoot);
  assert.throws(() => runtime.ensureWindowsRequesterNamespace(storage), refusal);
  assert.throws(() => bridge.createControlledMethodRuntimeFixture({repository, fixtureRoot: fixtureRootFor(fixture.belowBad, 'fx-ancestor-pin'), sessionId}), refusal);
});

// ---- ALF-C-ANCESTOR-CALLERS4: the remaining repository-path walkers (domain owner, OSV bridge, host-process journal) ------------
// Each walker derives or receives the repository root and passes it as boundaryRoot to
// observeWindowsAuthorityAncestor so the observed path relation remains explicit. Ordinary ancestor owner/write ACLs do not gate
// regardless of relation; Pipeline-owned private entries are checked separately. Case A drives the real domain-owner namespace
// read on the real fixture. Cases B and C are structural: the bridge and journal readers need a full signed
// session-authority catalogue and a live Codex task origin that no cheap fixture reproduces, so the call graph is pinned instead.
const NAMESPACE_ID = 'domain-ancestor-pin';
const NAMESPACE_RECORD = {schema: 'ancestor-pin-record'};
const ownerModule = () => import(pathToFileURL(join(pluginRoot, 'lib', 'session-authority-domain-owner.mjs')).href);
const readNamespace = (owner, rootPath) => owner.readAuthorityNamespace({namespaceId: NAMESPACE_ID, rootPath, classifyEntry: ({value}) => value});
function seedNamespace(repository) {
  const {backend} = loaded;
  const state = join(repository.dotGit, 'agent-pipeline'), namespace = join(state, NAMESPACE_ID);
  if (!existsSync(state)) backend.createWindowsOwnedAuthorityDirectory({path: state});
  backend.createWindowsOwnedAuthorityDirectory({path: namespace});
  backend.createWindowsOwnedAuthorityExclusiveFile({path: join(namespace, 'record.json'), bytes: Buffer.from(JSON.stringify(NAMESPACE_RECORD))});
  return namespace;
}

winTest('case A: readAuthorityNamespace is not refused by a foreign-writable ancestor strictly above the repository root', async () => {
  const owner = await ownerModule();
  const namespace = seedNamespace(fixture.clean);
  const read = readNamespace(owner, namespace);
  assert.equal(read.membership.entryCount, 1);
  assert.deepEqual(read.entries.map((entry) => ({...entry.value})), [NAMESPACE_RECORD]); // parseStrictJson returns null-prototype objects
});

winTest('case A control: private authority remains strict while paths outside its namespace remain refused', async () => {
  const owner = await ownerModule();
  // The root's foreign grant is ordinary. Inject a separate grant onto an existing private namespace to test strict custody.
  const privateNamespace = seedNamespace(fixture.rootBad);
  grantForeignWrite(privateNamespace);
  assert.throws(() => readNamespace(owner, privateNamespace), refusal);
  const outside = join(fixture.base, 'outside-any-agent-pipeline');
  mkdirSync(outside);
  assert.throws(() => readNamespace(owner, outside), refusal);
});

const libSource = (name) => readFileSync(join(pluginRoot, 'lib', name), 'utf8');
function splitArguments(text) {
  const args = [];
  let depth = 0, quote = null, current = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) { current += ch; if (ch === '\\') current += text[++i] ?? ''; else if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; current += ch; continue; }
    if ('([{'.includes(ch)) depth += 1;
    else if (')]}'.includes(ch)) depth -= 1;
    if (ch === ',' && depth === 0) { args.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) args.push(current.trim());
  return args;
}
// Every call of a top-level function with its top-level enclosing function and its top-level arguments (declaration excluded).
function callsOf(source, name) {
  const headers = [...source.matchAll(/^(?:export )?(?:async )?function (\w+)/gmu)].map((match) => ({name: match[1], index: match.index}));
  const calls = [];
  for (const match of source.matchAll(new RegExp(`(?<![\\w.])${name}\\(`, 'gu'))) {
    if (source.slice(Math.max(0, match.index - 9), match.index) === 'function ') continue;
    const open = match.index + name.length;
    let depth = 0, quote = null, end = -1;
    for (let i = open; i < source.length && end < 0; i += 1) {
      const ch = source[i];
      if (quote) { if (ch === '\\') i += 1; else if (ch === quote) quote = null; continue; }
      if (ch === "'" || ch === '"' || ch === '`') quote = ch;
      else if (ch === '(') depth += 1;
      else if (ch === ')' && --depth === 0) end = i;
    }
    assert.ok(end > open, `unterminated call of ${name}`);
    calls.push({caller: headers.filter((header) => header.index < match.index).at(-1)?.name ?? null, args: splitArguments(source.slice(open + 1, end))});
  }
  return calls;
}

test('case B (structural): the OSV bridge bounds only osvWindowsPrivate with the repository root, after a lexical containment check', () => {
  // Candidate 33: the bridge is a facade over four part files; the structural pin reads the facade and its parts.
  const source = ['session-requester-bridge.mjs', 'session-requester-bridge-core.mjs', 'session-requester-bridge-child.mjs', 'session-requester-bridge-continuity.mjs', 'session-requester-bridge-owner-route.mjs'].map(libSource).join('\n');
  assert.match(source, /function osvWindowsBoundary\(path,root\)\{/u); // lexical, case-insensitive containment inside the root, else no bound root
  assert.match(source, /function osvWindowsAncestors\(path,boundaryRoot=null\)\{/u);
  assert.match(source, /function osvWindowsRead\(path,maxBytes,privateFile=false,boundaryRoot=null\)\{/u);
  // osvWindowsRead forwards the identical boundary to the before and the after ancestor read, so its CAS stays deterministic.
  assert.deepEqual(callsOf(source, 'osvWindowsAncestors').map(({caller, args}) => [caller, args.join('|')]), [['osvWindowsRead', 'path|boundaryRoot'], ['osvWindowsRead', 'path|boundaryRoot']]);
  const reads = callsOf(source, 'osvWindowsRead');
  const bounded = reads.filter(({args}) => args.length > 3);
  // QG-04 restated (candidate 23, owner route): the owner-route invocation reads a private file under the same repository bound, so there are exactly two bounded readers.
  assert.equal(bounded.length, 2, 'exactly the two private-file readers pass a boundary');
  assert.deepEqual(bounded.map(({caller, args}) => [caller, args[3]]), [['osvWindowsPrivate', 'osvWindowsBoundary(file,r.primaryRoot)'], ['inspectSourceOwnedContinuityOwnerRouteInvocation', 'osvWindowsBoundary(path,r.primaryRoot)']]);
  assert.deepEqual(reads.filter((call) => !bounded.includes(call)).map(({caller}) => caller).sort(), ['osvWindowsEvidence', 'osvWindowsPhysical', 'osvWindowsPhysicalRef']);
});

test('case C (structural): the host-process journal bounds only the three repository-bearing verification readers', () => {
  const source = libSource('codex-host-process-journal.mjs');
  assert.match(source, /function verificationWindowsBoundary\(path,repository\)\{/u); // contained in repository.primaryRoot, else no bound root
  assert.match(source, /function verificationWindowsRead\(path,maxBytes,repository=null\)\{/u);
  assert.equal(callsOf(source, 'verificationWindowsBoundary').length, 1);
  // The boundary is computed once per read and reused by the before and the after ancestry, so the CAS stays deterministic.
  // rootIdentity observes a single path; repository-bearing reads additionally bind their proven boundary into ancestry facts.
  assert.deepEqual(callsOf(source, 'observeWindowsAuthorityAncestor').map(({caller, args}) => [caller, args.join('|')]), [['rootIdentity', '{path}'], ['verificationWindowsRead', 'boundaryRoot?{path:cursor,boundaryRoot}:{path:cursor}']]);
  const reads = callsOf(source, 'verificationWindowsRead').map(({caller, args}) => [caller, args.length === 3 ? args[2] : args.length === 2 ? 'no-boundary' : `${args.length} arguments`]);
  assert.deepEqual(reads.sort((a, b) => a[0].localeCompare(b[0])), [
    ['managedWindowsRegistryRecord', 'repository'],
    ['readHostJournal', 'no-boundary'],
    ['verificationReadTask', 'no-boundary'],
    ['verificationWindowsCatalogueRef', 'repository'],
    ['verificationWindowsRecord', 'repository'],
    ['writeHostJournal', 'no-boundary'],
  ]);
});

// ---- ALF-C-ANCESTOR-CALLERS5: the plugin-module walk of the domain owner (readModuleContext) ---------------------------------
// readModuleContext walks the ancestors of a plugin SOURCE MODULE, not of a repository path, so the repository-root boundary of
// cases A-C does not apply. The plugin root is still derived from this module's own location and consumed by readModuleContext
// alone as provenance input. Ordinary owner/write ACLs at or above that root are observations, not gates; physical containment,
// directory type, reparse rejection and POSIX checks remain. Case D pins the call graph, while D2 exercises source observation
// beneath an ordinary foreign-writable ancestor.

test('case D (structural): readModuleContext bounds its ancestor walk only with the plugin root derived from the module location, after a lexical containment check', () => {
  const source = libSource('session-authority-domain-owner.mjs');
  assert.match(source, /^const PLUGIN_ROOT=resolve\(dirname\(fileURLToPath\(import\.meta\.url\)\),'\.\.'\);$/mu); // derived from this file only
  assert.match(source, /^function pluginRootBoundary\(filePath\)\{$/mu); // the module path is the only input
  assert.match(source, /^function readModuleContext\(filePath\)\{$/mu); // one parameter: nothing a caller can use to widen the boundary
  // The containment check is the only producer of the boundary and readModuleContext is its only consumer.
  assert.deepEqual(callsOf(source, 'pluginRootBoundary').map(({caller, args}) => [caller, args.join('|')]), [['readModuleContext', 'filePath']]);
  const body = source.match(/^function pluginRootBoundary\(filePath\)\{$[\s\S]*?^\}$/mu)?.[0] ?? '';
  assert.match(body, /process\.platform!=='win32'\|\|typeof filePath!=='string'\)return null;/u); // POSIX never produces a boundary
  assert.match(body, /filePath\.toLowerCase\(\)\.startsWith\(base\.toLowerCase\(\)\+sep\)\?PLUGIN_ROOT:null/u); // lexical, case-insensitive, separator-delimited, else no plugin-root binding
  // The win32 module walk passes the boundary; the POSIX module walk and every other walker keep their call shape unchanged.
  assert.deepEqual(callsOf(source, 'chain').filter(({caller}) => caller === 'readModuleContext').map(({args}) => args.join('|')), ['dirname(filePath)|pluginRootBoundary(filePath)', 'dirname(filePath)']);
  assert.deepEqual(callsOf(source, 'chain').filter(({caller}) => caller !== 'readModuleContext').map(({caller, args}) => `${caller}:${args.join('|')}`).sort(), [
    'publishSourceOwnedAuthorityRoot:dirname(file)',
    'publishSourceOwnedAuthorityRoot:rootPath',
    'readAuthorityNamespace:rootPath|boundaryRoot',
    'readAuthoritySourceFile:dirname(filePath)|windowsAuthorityBoundary(filePath)',
    'readPowerEndpoint:dirname(filePath)',
  ]);
  // Nothing else, and no export, can reach the plugin-root boundary.
  const rest = source.replace(body, '').replace(/^const PLUGIN_ROOT=.*$/mu, '').split('\n').filter((line) => !line.trimStart().startsWith('//')).join('\n');
  assert.doesNotMatch(rest, /PLUGIN_ROOT/u);
});

winTest('case D2: the session power record is written although a path above the plugin root grants a foreign principal write', async () => {
  const power = await import(pathToFileURL(join(pluginRoot, 'lib', 'session-power.mjs')).href);
  const {lifecycle} = await load();
  // The fixture repository lives in the pin's protected fixture area, not under os.tmpdir(), so this case controls the exact
  // ordinary foreign-writable ancestor independently of incidental host temp policy.
  const root = realpathSync(mkdtempSync(join(fixture.base, 'power-')));
  protect(root);
  const ceiling = {had: Object.hasOwn(process.env, 'GIT_CEILING_DIRECTORIES'), value: process.env.GIT_CEILING_DIRECTORIES};
  // Containment: the fixture repository initialises its own root first and every git call runs under a ceiling at its parent.
  const gitHere = (args) => run('git', args, {cwd: root, env: {...process.env, GIT_CEILING_DIRECTORIES: dirname(root)}});
  process.env.GIT_CEILING_DIRECTORIES = dirname(root); // the in-process git calls of the modules under test stay inside this fixture
  try {
    gitHere(['init', '-q']);
    gitHere(['config', 'user.email', 'ancestor-pin@example.invalid']);
    gitHere(['config', 'user.name', 'Ancestor Pin']);
    gitHere(['config', 'commit.gpgsign', 'false']);
    writeFileSync(join(root, 'README.md'), 'x\n');
    gitHere(['add', 'README.md']);
    gitHere(['commit', '-q', '-m', 'fixture']);
    const session = lifecycle.startSessionDescriptor(root, {sessionId: 'session-hawkeye-01'});
    const context = power.resolveSessionPowerContext(root, session.sessionId, session.descriptorSha256);
    assert.equal(typeof context.repoFingerprint, 'string');
    // The first power authority owner of the repository reads the plugin source modules: their ancestors lie above the plugin root.
    power.writeSessionPowerRecord(context, power.createUnavailableSessionPowerRecord({repoFingerprint: context.repoFingerprint, sessionId: session.sessionId, descriptorSha256: session.descriptorSha256}, 'tool-missing', {observed: {platform: 'linux'}}));
  } finally {
    if (ceiling.had) process.env.GIT_CEILING_DIRECTORIES = ceiling.value;
    else delete process.env.GIT_CEILING_DIRECTORIES;
    rmSync(root, {recursive: true, force: true});
  }
});

test('case D3 (structural): readRaw on win32 lstat()s the safe path before the strict native read, so an absent record is a plain ENOENT as on POSIX', () => {
  const source = `${libSource('session-authority-registry.mjs')}\n${libSource('session-authority-registry-part-1.mjs')}`;
  const line = source.split('\n').find((candidate) => candidate.includes('function readRaw(repo,path){')) ?? '';
  // The win32 branch performs the lstat on the safe path first and only then the unchanged strict native read.
  // The platform test goes through the module's isWin() seam, which reads process.platform unless a test seam overrides it.
  assert.ok(line.replace(/^export /u, '').startsWith("function readRaw(repo,path){if(isWin()){lstatSync(safePath(repo,path));return nativePrivateRead(repo,path);}"), line.slice(0, 200));
  assert.match(source, /^(?:export )?const isWin=\(\)=>\(testSeam\.platform\?\?process\.platform\)==='win32';$/mu, "isWin() still reads process.platform when no test seam is set");
  // The POSIX branch keeps its own lstat-first shape.
  assert.match(line, /const abs=safePath\(repo,path\);let fd;try\{const before=lstatSync\(abs\);/u);
});

winTest('case D2: a source module outside the plugin root is not rejected solely for an ordinary foreign write grant', async () => {
  const owner = await ownerModule();
  // fixture.base grants a foreign principal write; source integrity is established by stable physical identity and content digest.
  const outside = join(fixture.base, 'outside-plugin-module.mjs');
  writeFileSync(outside, '// ancestor pin control module\n');
  const unreachable = () => { throw new Error('not called by source context observation'); };
  assert.doesNotThrow(() => owner.createDomainAuthorityOwner({repository: custody(fixture.clean), producerId: 'ancestor-pin', kinds: [], namespaceIds: [NAMESPACE_ID], scan: unreachable, terminalObservation: unreachable, transitionScope: unreachable, sourceModulePaths: [outside]}));
});
