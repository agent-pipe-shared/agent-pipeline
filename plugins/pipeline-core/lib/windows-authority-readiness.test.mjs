// SPDX-License-Identifier: SUL-1.0
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerTestCaseCompletion } from './test-case-completion.mjs';
import * as readiness from './windows-authority-readiness.mjs';
import { assessWindowsAuthorityReadiness, windowsAuthorityCause } from './windows-authority-readiness.mjs';
import { assessWindowsPrivateRoot } from './windows-private-state.mjs';

const roots = {
  projectRoot: 'D:\\work\\repo',
  pluginRoot: 'C:\\Users\\owner\\plugins\\pipeline-core',
  privateRoot: 'D:\\work\\repo\\.git\\agent-pipeline',
  // The private-state root verdict is an injected seam (D168-S7b); the fixtures never reach a native observer.
  assessPrivateRoot: () => ({ status: 'secure', reason: 'fixture', rootPath: 'D:\\work\\repo\\project' }),
};
const cases = [];
function test(name, run) { cases.push({ id: `WAR${String(cases.length + 1).padStart(3, '0')}`, name, run }); }
function syntheticObservation() {
  const nativeFacts = 'synthetic-observation-for-readiness-seam';
  return { nativeFacts, nativeFactsSha256: createHash('sha256').update(nativeFacts).digest('hex'), helperSha256: 'a'.repeat(64), committed: false };
}

test('a synthetic valid project-root observation advances readiness without losing its boundary', () => {
  const calls = [];
  const result = assessWindowsAuthorityReadiness({ ...roots, exists: () => true,
    probe(input) { calls.push(input); return syntheticObservation(); },
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.causes, []);
  assert.equal(calls.find(row => row.path === roots.projectRoot && row.pathClass === 'project').boundaryRoot, roots.projectRoot);
  assert.equal(calls.find(row => row.path === roots.pluginRoot).boundaryRoot, null,
    'the installed plugin directory is not silently treated as a proven repository root');
  assert.equal(calls.some(row => row.privatePath), true, 'private authority still receives its distinct strict inspection');
});

test('synthetic valid project, plugin and private observations advance readiness without mutation', () => {
  const calls = [];
  const result = assessWindowsAuthorityReadiness({ ...roots, exists: () => true, probe: row => { calls.push(row); return syntheticObservation(); } });
  assert.deepEqual(result, { schema: 'pipeline.windows-authority-readiness.v1', status: 'ready', causes: [] });
  assert.equal(calls.filter(row => row.privatePath).length, 1);
  assert.ok(calls.some(row => row.pathClass === 'project' && row.path === 'D:\\' && row.boundaryRoot === roots.projectRoot));
});

test('ordinary observation faults and private custody failures remain unavailable', () => {
  const failures = new Map([
    [roots.projectRoot, 'WIN-AUTH-OBSERVATION-UNAVAILABLE'],
    [roots.pluginRoot, 'WIN-AUTH-OPEN'],
    [roots.privateRoot, 'WIN-AUTH-DACL'],
  ]);
  const result = assessWindowsAuthorityReadiness({ ...roots, exists: () => true,
    probe({ path }) {
      if (failures.has(path)) throw Object.assign(new Error('closed'), { reason: failures.get(path) });
      return syntheticObservation();
    },
  });
  assert.equal(result.status, 'unavailable');
  for (const [path, reason] of failures)
    assert.ok(result.causes.some(row => row.path === path && row.reason === reason), 'expected mapped refusal at ' + path + ' with ' + reason);
});

test('a synthetic valid plugin-ancestor observation advances readiness without refusing dispatch', () => {
  const ancestor = 'C:\\Users\\owner\\plugins';
  const calls = [];
  const result = assessWindowsAuthorityReadiness({ ...roots, exists: () => true,
    probe(input) { calls.push(input); return syntheticObservation(); },
  });
  assert.equal(result.status, 'ready');
  assert.ok(calls.some(row => row.pathClass === 'plugin' && row.path === ancestor));
  assert.equal(result.causes.some(row => row.pathClass === 'plugin' && row.path === ancestor), false);
});

test('missing private namespace does not manufacture an ACL failure, while its parent is inspected', () => {
  const calls = [];
  const result = assessWindowsAuthorityReadiness({ ...roots,
    exists: path => path !== roots.privateRoot,
    probe: row => { calls.push(row); return syntheticObservation(); },
  });
  assert.equal(result.status, 'ready');
  assert.equal(calls.some(row => row.privatePath), false);
  assert.ok(calls.some(row => row.path === 'D:\\work\\repo\\.git'));
});

test('missing plugin prerequisite remains unavailable', () => {
  const result = assessWindowsAuthorityReadiness({ ...roots,
    exists: path => path !== roots.pluginRoot,
    probe: () => syntheticObservation(),
  });
  assert.equal(result.status, 'unavailable');
  assert.ok(result.causes.some(row => row.pathClass === 'plugin' && row.reason === 'WIN-AUTH-OPEN'));
});

test('unknown native failures close without copying arbitrary exception text', () => {
  const result = assessWindowsAuthorityReadiness({ ...roots, exists: () => true,
    probe() { throw Object.assign(new Error('private machine path'), { reason: 'private machine path' }); },
  });
  assert.equal(result.status, 'unavailable');
  assert.ok(result.causes.every(row => row.reason === 'WIN-AUTH-OBSERVATION-UNAVAILABLE'));
  assert.doesNotMatch(JSON.stringify(result), /private machine path/u);
  for (const probe of [() => undefined, () => ({ nativeFacts: 'forged' })]) {
    const missing = assessWindowsAuthorityReadiness({ ...roots, exists: () => true, probe });
    assert.equal(missing.status, 'unavailable');
    assert.ok(missing.causes.every(row => row.reason === 'WIN-AUTH-OBSERVATION-UNAVAILABLE'));
  }
});

test('a pristine project can inspect existing roots before Git creates its private namespace', () => {
  const result = assessWindowsAuthorityReadiness({ ...roots,
    exists: path => !path.toLowerCase().includes('\\.git'),
    probe: () => syntheticObservation(),
  });
  assert.equal(result.status, 'ready');
});

test('direct consumers receive only closed native causes', () => {
  assert.equal(windowsAuthorityCause({ reason: 'WIN-AUTH-ANCESTOR-MUTATION' }), 'WIN-AUTH-ANCESTOR-MUTATION');
  assert.equal(windowsAuthorityCause({ reason: 'private path and SID' }), 'WIN-AUTH-OBSERVATION-UNAVAILABLE');
});

if (cases.length !== 9) throw new Error('Windows authority readiness case count drift');
const STATE_ROOT = 'D:\\work\\repo\\project';
const okProbe = () => syntheticObservation();
const withVerdict = (verdict, extra = {}) => {
  const seen = [];
  const result = assessWindowsAuthorityReadiness({ ...roots, exists: () => true, probe: okProbe, ...extra,
    assessPrivateRoot: (path) => { seen.push(path); return { ...verdict, rootPath: path }; } });
  return { result, seen };
};

test('D168-S7b a secure private-state root verdict yields ready and the seam is called once with the project\\ path', () => {
  const { result, seen } = withVerdict({ status: 'secure', reason: 'private' });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.causes, []);
  assert.deepEqual(seen, [STATE_ROOT]);
});

test('D168-S7b an insecure private-state root yields one WIN-AUTH-PRIVATE-ROOT cause with the exact icacls instruction', () => {
  const { result } = withVerdict({ status: 'insecure', reason: 'inherited Authenticated Users' });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.causes.length, 1);
  const cause = result.causes[0];
  assert.equal(cause.pathClass, 'private-state');
  assert.equal(cause.reason, 'WIN-AUTH-PRIVATE-ROOT');
  assert.equal(cause.path, STATE_ROOT);
  assert.equal(cause.nextAction.kind, 'operator-review');
  assert.equal(cause.nextAction.mutation, false);
  const preview = cause.nextAction.repairPreview;
  assert.equal(preview.folder, STATE_ROOT);
  assert.equal(preview.commands.length, 2);
  for (const command of preview.commands) {
    assert.ok(command.command.includes('"' + STATE_ROOT + '"'));
    assert.ok(command.command.includes('/inheritance:r'));
    assert.ok(command.command.includes('(OI)(CI)F'));
  }
  assert.deepEqual(preview.commands.map(row => row.shell), ['powershell', 'cmd']);
  assert.ok(preview.commands[0].command.includes('$(whoami)'));
  assert.ok(preview.commands[1].command.includes('%USERNAME%'));
  assert.match(preview.reason, /inherited/u);
  assert.match(preview.afterwards, /next preflight reads the folder back/u);
});

test('PO 2026-11-09: the driver narrows its own new folder by SID, grant first, without a shell', () => {
  const calls = [];
  const spawn = (path, args, options) => {
    calls.push({ path, args, shell: options.shell });
    return path === 'whoami' ? { status: 0, stdout: '"host\\owner","S-1-5-21-1-2-3-1001"\r\n' } : { status: 0, stdout: '' };
  };
  const resolveExecutable = (name) => ({ ok: true, path: name.replace('.exe', '') });
  const result = readiness.narrowOwnNewPrivateState({ projectRoot: 'D:\\work\\repo', spawn, resolveExecutable });
  assert.deepEqual(result, { status: 'narrowed' });
  assert.deepEqual(calls.slice(1).map((call) => call.args), [
    ['D:\\work\\repo\\project', '/grant:r', '*S-1-5-21-1-2-3-1001:(OI)(CI)F'],
    ['D:\\work\\repo\\project', '/inheritance:r'],
  ]);
  assert.ok(calls.every((call) => call.shell === false));
});

test('PO 2026-11-09: a failed grant never removes the inherited rights, and a missing tool reports unavailable', () => {
  const calls = [];
  const spawn = (path, args) => {
    calls.push(args);
    return path === 'whoami' ? { status: 0, stdout: '"host\\owner","S-1-5-21-1-2-3-1001"' } : { status: 5, stdout: '' };
  };
  const resolveExecutable = (name) => ({ ok: true, path: name.replace('.exe', '') });
  assert.deepEqual(readiness.narrowOwnNewPrivateState({ projectRoot: 'D:\\work\\repo', spawn, resolveExecutable }), { status: 'failed', step: 'grant' });
  assert.equal(calls.some((args) => args.includes('/inheritance:r')), false);
  assert.deepEqual(readiness.narrowOwnNewPrivateState({ projectRoot: 'D:\\work\\repo', spawn, resolveExecutable: () => ({ ok: false }) }), { status: 'unavailable' });
  assert.deepEqual(readiness.narrowOwnNewPrivateState({ projectRoot: 'D:\\work\\repo', spawn: () => { throw new Error('boom'); }, resolveExecutable }), { status: 'failed', step: 'internal' });
});

test('D168-S7b an unobservable private-state root fails closed without offering an icacls command', () => {
  const { result } = withVerdict({ status: 'unavailable', reason: 'no observation' });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.causes.length, 1);
  assert.equal(result.causes[0].reason, 'WIN-AUTH-OBSERVATION-UNAVAILABLE');
  assert.equal(result.causes[0].pathClass, 'private-state');
  assert.equal(result.causes[0].nextAction.repairPreview, null);
});

test('D168-S7b an absent project\\ folder is skipped silently and a quote in the folder yields no command', () => {
  const seen = [];
  const absent = assessWindowsAuthorityReadiness({ ...roots, exists: path => path !== STATE_ROOT, probe: okProbe,
    assessPrivateRoot: path => { seen.push(path); return { status: 'insecure', reason: 'x', rootPath: path }; } });
  assert.equal(absent.status, 'ready');
  assert.deepEqual(seen, []);
  const quoted = assessWindowsAuthorityReadiness({ ...roots, projectRoot: 'D:\\wo"rk\\repo', privateRoot: 'D:\\wo"rk\\repo\\.git\\agent-pipeline',
    exists: () => true, probe: okProbe,
    assessPrivateRoot: path => ({ status: 'insecure', reason: 'x', rootPath: path }) });
  const cause = quoted.causes.find(row => row.reason === 'WIN-AUTH-PRIVATE-ROOT');
  assert.ok(cause);
  assert.deepEqual(cause.nextAction.repairPreview.commands, []);
  assert.ok(cause.nextAction.repairPreview.reason.length > 0);
});

test('D168-S7b preflight and runtime judge the private-state root with the same function', () => {
  const me = 'DESKTOP\\agent';
  const obs = (principals, inheritedFlags) => ({ currentOwner: me, owner: me, reparsePoint: false, principals, inheritedFlags });
  const judge = (suffix, observation) => assessWindowsAuthorityReadiness({ ...roots, exists: () => true, probe: okProbe,
    assessPrivateRoot: path => assessWindowsPrivateRoot(path, { observe: () => ({ status: null, reason: null, observation }), identity: () => 'id-' + suffix }) });
  const broad = judge('broad', obs([me, 'NT AUTHORITY\\Authenticated Users'], [false, true]));
  assert.equal(broad.status, 'unavailable');
  assert.equal(broad.causes[0].reason, 'WIN-AUTH-PRIVATE-ROOT');
  const hardened = judge('hardened', obs([me], [false]));
  assert.equal(hardened.status, 'ready');
});

const windowsAuthorityDetail = (error) => readiness.windowsAuthorityDetail(error);
const DETAILS = ['WIN-AUTH-DACL-EMPTY', 'WIN-AUTH-DACL-UNPROTECTED', 'WIN-AUTH-DACL-ACE', 'WIN-AUTH-DACL-FOREIGN'];
const privateFailure = (error) => assessWindowsAuthorityReadiness({ ...roots, exists: () => true,
  probe({ path }) { if (path === roots.privateRoot) throw error; return syntheticObservation(); } });

test('D50 each private DACL detail code surfaces as detail while the reason stays the WIN-AUTH-DACL family', () => {
  for (const detail of DETAILS) {
    const result = privateFailure(Object.assign(new Error('closed'), { reason: 'WIN-AUTH-DACL', detail }));
    const cause = result.causes.find(row => row.path === roots.privateRoot);
    assert.equal(cause.reason, 'WIN-AUTH-DACL', detail);
    assert.equal(cause.detail, detail);
  }
});

test('D50 a bare WIN-AUTH-DACL refusal stays a family-only cause without a detail key', () => {
  const result = privateFailure(Object.assign(new Error('closed'), { reason: 'WIN-AUTH-DACL' }));
  const cause = result.causes.find(row => row.path === roots.privateRoot);
  assert.equal(cause.reason, 'WIN-AUTH-DACL');
  assert.equal('detail' in cause, false);
});

test('D50 a detail outside the closed set is dropped, never copied through', () => {
  const result = privateFailure(Object.assign(new Error('closed'), { reason: 'WIN-AUTH-DACL', detail: 'WIN-AUTH-DACL-C-USERS-OWNER' }));
  const cause = result.causes.find(row => row.path === roots.privateRoot);
  assert.equal(cause.reason, 'WIN-AUTH-DACL');
  assert.equal('detail' in cause, false);
});

test('D50 windowsAuthorityDetail returns only a closed DACL detail', () => {
  assert.equal(windowsAuthorityDetail({ reason: 'WIN-AUTH-DACL', detail: 'WIN-AUTH-DACL-FOREIGN' }), 'WIN-AUTH-DACL-FOREIGN');
  assert.equal(windowsAuthorityDetail({ reason: 'WIN-AUTH-DACL', detail: 'anything else' }), null);
  assert.equal(windowsAuthorityDetail({ reason: 'WIN-AUTH-OWNER', detail: 'WIN-AUTH-DACL-EMPTY' }), null);
  assert.equal(windowsAuthorityDetail(undefined), null);
});

test('C68-A4 an inherited-rights private-state folder prints ONE bundled step: cause, exact icacls command, consent, restart, in that order', () => {
  const { result } = withVerdict({ status: 'insecure', reason: 'inherited grants' });
  const cause = result.causes.find(row => row.reason === 'WIN-AUTH-PRIVATE-ROOT');
  assert.ok(cause);
  const step = cause.nextAction.bundledStep;
  assert.equal(typeof step, 'string', 'one bundled operator step is carried next to the repair preview');
  const at = pattern => step.search(pattern);
  const order = [at(/inherited/iu), at(/icacls "D:\\work\\repo\\project" \/inheritance:r/u), at(/consent|agree|confirm/iu), at(/restart/iu)];
  assert.ok(order.every(index => index >= 0), `every part is named: ${JSON.stringify(order)}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'cause, command, consent, restart: in that order');
  assert.equal(cause.nextAction.mutation, false, 'the Pipeline still never runs the repair itself');
});

test('C68-A4 a quote in the folder yields no bundled command and no bundled step text with a command', () => {
  const quoted = assessWindowsAuthorityReadiness({ ...roots, projectRoot: 'D:\\wo"rk\\repo', privateRoot: 'D:\\wo"rk\\repo\\.git\\agent-pipeline',
    exists: () => true, probe: okProbe, assessPrivateRoot: path => ({ status: 'insecure', reason: 'x', rootPath: path }) });
  const cause = quoted.causes.find(row => row.reason === 'WIN-AUTH-PRIVATE-ROOT');
  assert.doesNotMatch(cause.nextAction.bundledStep ?? '', /icacls/u);
});

test('C68-S1b the private root of a Git worktree lies in the primary checkout: it is judged against that repository, not the worktree', () => {
  const calls = [];
  const privateRoot = 'D:\\work\\repo\\.git\\agent-pipeline';
  const result = assessWindowsAuthorityReadiness({ projectRoot: 'D:\\agy\\wt\\subagent-1', pluginRoot: roots.pluginRoot, privateRoot,
    assessPrivateRoot: () => ({ status: 'secure', reason: 'fixture' }),
    exists: path => path.toLowerCase() !== privateRoot.toLowerCase(),
    probe(input) { calls.push(input); return syntheticObservation(); } });
  assert.equal(result.status, 'ready', JSON.stringify(result.causes));
  const ancestor = calls.find(row => row.pathClass === 'private' && row.path === 'D:\\work\\repo\\.git');
  assert.equal(ancestor.boundaryRoot, 'D:\\work\\repo', 'the boundary of a private ancestor is the repository that owns the private root');
});

test('C68-S1b a worktree whose primary checkout is gone is still reported: only entries strictly below the .git folder may be absent', () => {
  const privateRoot = 'D:\\work\\repo\\.git\\agent-pipeline';
  const result = assessWindowsAuthorityReadiness({ projectRoot: 'D:\\agy\\wt\\subagent-1', pluginRoot: roots.pluginRoot, privateRoot,
    assessPrivateRoot: () => ({ status: 'secure', reason: 'fixture' }),
    exists: path => !path.toLowerCase().startsWith('d:\\work\\repo'),
    probe: okProbe });
  assert.equal(result.status, 'unavailable');
  assert.ok(result.causes.some(row => row.reason === 'WIN-AUTH-OPEN' && row.path === 'D:\\work\\repo'), JSON.stringify(result.causes));
  const dotGitGone = assessWindowsAuthorityReadiness({ projectRoot: 'D:\\agy\\wt\\subagent-1', pluginRoot: roots.pluginRoot, privateRoot,
    assessPrivateRoot: () => ({ status: 'secure', reason: 'fixture' }),
    exists: path => !path.toLowerCase().startsWith('d:\\work\\repo\\.git'),
    probe: okProbe });
  assert.ok(dotGitGone.causes.some(row => row.reason === 'WIN-AUTH-OPEN' && row.path === 'D:\\work\\repo\\.git'), 'the .git folder itself is never skipped');
});

test('C68-S1b an absent private root that is not under the project root and not under a .git folder is still reported', () => {
  const result = assessWindowsAuthorityReadiness({ projectRoot: 'D:\\agy\\wt\\subagent-1', pluginRoot: roots.pluginRoot, privateRoot: 'D:\\elsewhere\\state',
    assessPrivateRoot: () => ({ status: 'secure', reason: 'fixture' }),
    exists: path => path.toLowerCase() !== 'd:\\elsewhere\\state',
    probe: okProbe });
  assert.ok(result.causes.some(row => row.reason === 'WIN-AUTH-OPEN' && row.path === 'D:\\elsewhere\\state'));
});

registerTestCaseCompletion({ cases, fd: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD ?? '3'), maxBytes: 65536 });
