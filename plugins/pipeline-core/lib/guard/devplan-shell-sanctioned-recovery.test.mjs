// SPDX-License-Identifier: SUL-1.0
// Independent draft-shell regression. Observation and lifecycle verdict are
// injected seams; parsing, closed action matching and shell lane are real.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const { devPlanShellBlocked, devPlanShellRefusalHit } = await import(new URL('./devplan-shell-lane.mjs', import.meta.url));
const { parseGuardCommand } = await import(new URL('../../hooks/guard-command-grammar.mjs', import.meta.url));
const { isExactObservedOnboardingNextAction, isSanctionedLifecycleCommand } = await import(new URL('./command-catalogue.mjs', import.meta.url));
import { registerTestCaseCompletion } from '../test-case-completion.mjs';
const repository = fileURLToPath(new URL('../../../../', import.meta.url));
// No fixture is materialized; these paths only anchor injected observations.
const root = join(repository, 'scratch/.devplan-shell-lane-recovery-fixture');
const script = fileURLToPath(new URL('../../scripts/pipeline-state.mjs', import.meta.url));
const cases = [];
function check(name, run) {
  cases.push({ id: `DLR${String(cases.length + 1).padStart(3, '0')}`, name, run });
}
const action = Object.freeze({ kind: 'command', executable: '/opt/producer-node/bin/node',
  argv: Object.freeze([script, 'po-authority-rebind-plan']), mutation: false, requiresConfirmation: false });
const observed = Object.freeze({ schema: 'pipeline.project-onboarding.v4', status: 'partial', root,
  intent: 'session', diagnostics: [{ code: 'po_authority_rebind_unavailable' }], nextAction: action });
const commandFor = value => [value.executable, ...value.argv].map(word => JSON.stringify(word)).join(' ');
function dependencies(observation = observed) {
  let reads = 0;
  return {
    inspectProjectOnboardingV3Fn(input) {
      assert.equal(input.rootDir, root);
      assert.equal(input.intent, 'session');
      reads += 1;
      if (observation instanceof Error) throw observation;
      return observation;
    },
    devPlanGateVerdictFn(input) {
      assert.equal(input.projectDir, root);
      return { verdict: 'block', reason: 'fixture draft lifecycle', lifecycleStatus: 'draft' };
    },
    reads: () => reads,
  };
}
check('currently offered exact read-only rebind planner crosses draft shell lane', () => {
  const deps = dependencies();
  const command = commandFor(action);
  assert.equal(isSanctionedLifecycleCommand(command, root, deps), false,
    'rebind planner must not become a broad lifecycle allowance');
  assert.equal(isExactObservedOnboardingNextAction(command, root, deps), true);
  assert.equal(deps.reads(), 1, 'matching uses a current inspection, not cached receipt data');
  assert.equal(devPlanShellRefusalHit(command, root, deps), null,
    'the exact read-only recovery action must not be blocked as opaque implementation');
});
const controls = [
  ['changed executable', { ...action, executable: '/opt/other-node/bin/node' }, observed],
  ['changed argv', { ...action, argv: [...action.argv, '--unexpected'] }, observed],
  ['unoffered mutation', { ...action, argv: [script, 'po-authority-rebind-apply', '--activate'], mutation: true, requiresConfirmation: true }, observed],
  ['hostile published script', { ...action, argv: [join(root, 'hostile.mjs'), 'apply'], mutation: true, requiresConfirmation: true }, null],
  ['rejected planner', action, { ...observed, diagnostics: [{ code: 'po_authority_rebind_planner_rejected' }], nextAction: null }],
  ['stale action after ready readback', action, { ...observed, status: 'ready', nextAction: null }],
  ['foreign-root readback', action, { ...observed, root: join(root, 'foreign') }],
  ['wrong-intent readback', action, { ...observed, intent: 'bootstrap' }],
  ['malformed readback', action, { ...observed, schema: 'foreign.schema' }],
  ['inspection fault', action, new Error('fixture inspection unavailable')],
];
for (const [name, attempted, supplied] of controls) check(`draft shell refuses ${name}`, () => {
  const deps = dependencies(supplied ?? { ...observed, nextAction: attempted });
  const command = commandFor(attempted);
  assert.equal(isExactObservedOnboardingNextAction(command, root, deps), false);
  const hit = devPlanShellRefusalHit(command, root, deps);
  assert.equal(hit?.verdict, 'block');
  assert.equal(hit?.lifecycleStatus, 'draft');
  assert.equal(hit?.lane, 'opaque-script-execution');
});
for (const [name, metadata] of [
  ['matching planner marked mutating', { mutation: true, requiresConfirmation: true }],
  ['matching planner requiring confirmation', { mutation: false, requiresConfirmation: true }],
]) check(`draft shell refuses ${name}`, () => {
  const published = { ...action, ...metadata };
  const deps = dependencies({ ...observed, nextAction: published });
  const hit = devPlanShellRefusalHit(commandFor(published), root, deps);
  assert.equal(hit?.verdict, 'block', 'the draft recovery corridor is read-only and confirmation-free');
  assert.equal(hit?.lane, 'opaque-script-execution');
});
// PO 2026-11-09: in draft a usage question passes when the script answers it, and otherwise the refusal says why instead of talking about implementation writes.
check('draft shell admits a help question the script answers and explains the one it cannot', () => {
  const running = fileURLToPath(new URL('../../scripts/runner-design-readiness-bootstrap.mjs', import.meta.url));
  assert.equal(devPlanShellRefusalHit(`node ${script} --help`, root, dependencies()), null);
  const hit = devPlanShellRefusalHit(`node ${running} --help`, root, dependencies());
  assert.equal(hit?.verdict, 'block');
  assert.match(hit?.helpHint ?? '', /runner-design-readiness-bootstrap\.mjs has no usable help: --help would start the script/u);
  const rendered = devPlanShellBlocked(hit, '').stderr;
  assert.match(rendered, /GUARD-DEVPLAN-SHELL: runner-design-readiness-bootstrap\.mjs has no usable help/u);
  assert.doesNotMatch(rendered, /shell write to a dev-plan-gated path/u);
  assert.equal(devPlanShellRefusalHit(`node ${running} --root x`, root, dependencies())?.helpHint, undefined);
  const briefingScript = fileURLToPath(new URL('../../scripts/dispatch-briefing.mjs', import.meta.url));
  const briefingHit = devPlanShellRefusalHit(`node ${briefingScript} binding --root ${root}`, root, dependencies());
  assert.equal(briefingHit?.verdict, 'block');
  assert.equal(briefingHit?.lane, 'opaque-script-execution');
  assert.match(briefingHit?.reason ?? '', /Do NOT request a PO override for `dispatch-briefing\.mjs` in draft/u);
  assert.match(briefingHit?.reason ?? '', /prepare-dispatch\.mjs design-review/u);
});


const { mkdirSync } = await import('node:fs');
mkdirSync(root, { recursive: true }); // graph-owned repository Scratch only
const onboardingScript = fileURLToPath(new URL('../../scripts/project-onboarding-v3.mjs', import.meta.url));
const recoveryCommandFor = value => [value.executable, ...value.argv].map(word => "'" + word.replaceAll("'", "'\\''") + "'").join(' ');
const digest = 'a'.repeat(64);
const recoveries = [
  ['inspect', onboardingScript, ['inspect', '--root', root, '--intent', 'session', '--runner', 'codex'], false, false],
  ['repair planner', onboardingScript, ['plan-repair', '--root', root, '--intent', 'session', '--runner', 'codex'], false, false],
  ['intake answers', onboardingScript, ['intake-design-questions-apply', '--root', root, '--answers-json', '{"choice":"git push is data"}', '--activate', '--runner', 'codex'], true, true],
  ['marker planner', onboardingScript, ['intake-spec-marker-plan', '--root', root, '--intent', 'session', '--runner', 'codex'], false, false],
  ['marker apply', onboardingScript, ['intake-spec-marker-apply', '--root', root, '--plan-sha256', digest, '--activate', '--runner', 'codex'], true, true],
  ['reopen dry-run preview', script, ['reopen-design', '--by', 'fixture-actor', '--dry-run'], false, false],
  ['recapture plan', script, ['recapture-design-input'], false, false],
  ['recapture apply', script, ['recapture-design-input', '--plan-sha256', digest], true, true],
];
for (const [name, entry, argv, mutation, requiresConfirmation] of recoveries) {
  for (const executable of [process.execPath, '/opt/producer-node/bin/node']) {
    check('offered ' + name + ' with ' + (executable === process.execPath ? 'guard Node' : 'producer Node'), () => {
      const published = { kind: 'command', executable, argv: [entry, ...argv], mutation, requiresConfirmation };
      const observation = { ...observed, nextAction: published };
      const deps = dependencies(observation);
      const command = recoveryCommandFor(published);
      assert.equal(isExactObservedOnboardingNextAction(command, root, deps), true,
        'the actual published argv must pass the existing closed validator');
      assert.equal(isSanctionedLifecycleCommand(command, root, { ...deps, processExecPath: executable }), true,
        'real closed argv validator accepts the producer executable when explicitly bound');
      assert.equal(devPlanShellRefusalHit(command, root, deps), null,
        'route classification must not invent an implementation write; writer still owns confirmation/digest authority');
    });
  }
}
// Candidate 28e (ADR-0095 Decision 10): the reopen itself voids the PO's approval and is the PO's own step. Even when an
// observation offers it, the closed catalogue no longer sanctions it for an agent; only the dry-run preview above is.
for (const executable of [process.execPath, '/opt/producer-node/bin/node']) {
  check('offered reopen (the void) is not sanctioned with ' + (executable === process.execPath ? 'guard Node' : 'producer Node'), () => {
    const published = { kind: 'command', executable, argv: [script, 'reopen-design', '--by', 'fixture-actor'], mutation: true, requiresConfirmation: true };
    const deps = dependencies({ ...observed, nextAction: published });
    assert.equal(isSanctionedLifecycleCommand(recoveryCommandFor(published), root, { ...deps, processExecPath: executable }), false,
      'reopen-design without --dry-run is a PO step, never a sanctioned agent command');
  });
}
const marker = { kind: 'command', executable: '/opt/producer-node/bin/node',
  argv: [onboardingScript, 'intake-spec-marker-apply', '--root', root, '--plan-sha256', digest, '--activate', '--runner', 'codex'],
  mutation: true, requiresConfirmation: true };
const offeredMarker = { ...observed, nextAction: marker };
const recoveryNegatives = [
  ['unoffered action', marker, { ...offeredMarker, nextAction: action }],
  ['foreign observation', marker, { ...offeredMarker, root: join(root, 'foreign') }],
  ['stale observation', marker, { ...offeredMarker, status: 'ready', nextAction: null }],
  ['malformed observation', marker, { ...offeredMarker, schema: 'invalid' }],
  ['extra argv', { ...marker, argv: [...marker.argv, '--unexpected'] }, offeredMarker],
  ['wrong digest', { ...marker, argv: marker.argv.map(word => word === digest ? 'b'.repeat(64) : word) }, offeredMarker],
  ['invalid digest even when offered', { ...marker, argv: marker.argv.map(word => word === digest ? 'not-a-digest' : word) }, null],
  ['mutation metadata alone', { ...action, mutation: true, requiresConfirmation: true }, null],
  ['arbitrary published script', { ...marker, argv: [join(root, 'arbitrary.mjs'), '--activate'] }, null],
];
for (const [name, attempted, supplied] of recoveryNegatives) check('refuses recovery ' + name, () => {
  const deps = dependencies(supplied ?? { ...observed, nextAction: attempted });
  const command = recoveryCommandFor(attempted);
  assert.equal(isExactObservedOnboardingNextAction(command, root, deps), name === 'mutation metadata alone',
    'metadata does not confer writer permission even where the historical planner matcher recognizes shape');
  assert.equal(devPlanShellRefusalHit(command, root, deps)?.verdict, 'block');
});
for (const [name, suffix] of [
  ['substitution', ' "$(printf injected)"'],
  ['redirect', ' > ' + join(root, 'implementation.mjs')],
]) check('refuses recovery ' + name, () => {
  const deps = dependencies(offeredMarker);
  const command = recoveryCommandFor(marker) + suffix;
  assert.equal(isExactObservedOnboardingNextAction(command, root, deps), false);
  if (name === 'substitution') {
    // DLR035: unsupported executable expansion belongs to the real closed grammar.
    // The string is never evaluated; the top guard consumes this denied parse.
    const parsed = parseGuardCommand(command, root, { platform: 'linux' });
    assert.equal(parsed.parseStatus, 'denied');
    assert.equal(parsed.denialCode, 'GUARD-PARSE-UNSUPPORTED');
    assert.deepEqual(parsed.segments, [], 'unsupported substitution has no authoritative argv');
  } else {
  const hit = devPlanShellRefusalHit(command, root, deps);
  assert.ok(hit?.fault === true || hit?.verdict === 'block', 'actual parser/lane must not admit extra executable syntax');
  }
});

// D56: the Elephant's attested dispatch-record writer argv. Only the exact two-flag shape is admitted;
// the host route spelling (--request) of the same script stays refused.
const { symlinkSync, writeFileSync } = await import('node:fs');
const writerScript = fileURLToPath(new URL('../../scripts/dispatch-record-write.mjs', import.meta.url));
const finalizerScript = fileURLToPath(new URL('../../scripts/session-critic-finalizer.mjs', import.meta.url));
mkdirSync(join(root, 'scratch'), { recursive: true });
writeFileSync(join(root, 'scratch/attested.json'), '{}');
writeFileSync(join(root, 'outside-target.json'), '{}');
const attestedLink = join(root, 'scratch/attested-link.json');
try { symlinkSync(join(root, 'outside-target.json'), attestedLink); } catch (error) { if (error?.code !== 'EEXIST') throw error; }
const attestedCommand = (executable, args) => recoveryCommandFor({ executable, argv: args });
const attestedAdmitted = args => isSanctionedLifecycleCommand(attestedCommand(process.execPath, args), root, { processExecPath: process.execPath });
check('attested writer exact argv is admitted for the Elephant', () => {
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--attested-request', 'scratch/attested.json']), true);
});
check('attested writer admission is order-insensitive and accepts the "." root', () => {
  assert.equal(attestedAdmitted([writerScript, '--attested-request', 'scratch/attested.json', '--repo-root', root]), true);
  assert.equal(attestedAdmitted([writerScript, '--repo-root', '.', '--attested-request', 'scratch/attested.json']), true,
    'the value is the exact root or ".", the same discipline as the finalizer sibling');
  assert.equal(attestedAdmitted([writerScript, '--repo-root', '..', '--attested-request', 'scratch/attested.json']), false);
});
check('attested writer refuses the host route spelling --request', () => {
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--request', 'scratch/attested.json']), false);
});
for (const [name, request] of [
  ['an absolute request path', join(root, 'scratch/attested.json')],
  ['a request path outside scratch/', 'evidence/attested.json'],
  ['a request path with ..', 'scratch/../scratch/attested.json'],
  ['a non-.json request file', 'scratch/attested.txt'],
  ['a symlink escaping scratch/', 'scratch/attested-link.json'],
]) check('attested writer refuses ' + name, () => {
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--attested-request', request]), false);
});
check('attested writer refuses a missing --repo-root', () => {
  assert.equal(attestedAdmitted([writerScript, '--attested-request', 'scratch/attested.json']), false);
});
check('attested writer refuses a missing --attested-request', () => {
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root]), false);
});
check('attested writer refuses a foreign repo root', () => {
  assert.equal(attestedAdmitted([writerScript, '--repo-root', join(root, 'foreign'), '--attested-request', 'scratch/attested.json']), false);
});
check('attested writer refuses an extra flag', () => {
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--attested-request', 'scratch/attested.json', '--unexpected']), false);
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--attested-request', 'scratch/attested.json', '--request', 'scratch/attested.json']), false);
});
check('GF16-8b: attested writer admits optional --no-red-reason, --red-evidence, and --test-first-evidence', () => {
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--attested-request', 'scratch/attested.json', '--no-red-reason', 'docs and config only']), true);
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--attested-request', 'scratch/attested.json', '--red-evidence', 'evidence/T1-red-evidence.txt']), true);
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--attested-request', 'scratch/attested.json', '--test-first-evidence', 'evidence/T1-red-evidence.txt']), true);
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--attested-request', 'scratch/attested.json', '--red-evidence', 'evidence/a.txt', '--test-first-evidence', 'evidence/b.txt']), false);
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--attested-request', 'scratch/attested.json', '--no-red-reason', 'short']), false);
  assert.equal(attestedAdmitted([writerScript, '--repo-root', root, '--attested-request', 'scratch/attested.json', '--red-evidence', '../escape.txt']), false);
});
check('attested writer validator does not admit another script with the same flags', () => {
  assert.equal(attestedAdmitted([join(root, 'other.mjs'), '--repo-root', root, '--attested-request', 'scratch/attested.json']), false);
  assert.equal(attestedAdmitted([onboardingScript, '--repo-root', root, '--attested-request', 'scratch/attested.json']), false);
});
check('attested writer admission leaves the finalizer and reopen-design dry-run admissions unchanged', () => {
  assert.equal(attestedAdmitted([finalizerScript, 'admit', '--root', root, '--request', 'scratch/attested.json']), true);
  assert.equal(attestedAdmitted([finalizerScript, 'admit', '--root', root, '--attested-request', 'scratch/attested.json']), false);
  assert.equal(attestedAdmitted([script, 'reopen-design', '--by', 'fixture-actor', '--dry-run']), true);
  assert.equal(attestedAdmitted([script, 'reopen-design', '--by', 'fixture-actor', '--dry-run', '--attested-request', 'scratch/attested.json']), false);
});

// C73 S1 (Claude greenfield 2026-11-30, P1 G-1; AC-264): the verdict seam above blocks every candidate, so each assertion below is about WHICH candidate the lane
// hands to the gate (or that it hands none), never about the gate's own decision.
const OPAQUE_MARKER = '.pipeline-opaque-execution';
const refused = hit => hit?.verdict === 'block' || hit?.fault === true;
check('a scratch script run by another interpreter is an opaque execution, not a scratch write', () => {
  for (const command of [
    'python3 scratch/g8-probe.py', 'python scratch/p.py arg', 'python3 -u scratch/p.py', 'python3 ./scratch/p.py', `python3 ${join(root, 'scratch/p.py')}`, 'python3 scratch/sub/p.py',
    'bash scratch/p.sh', 'sh scratch/p.sh', 'dash scratch/p.sh', 'zsh scratch/p.sh', 'perl scratch/p.pl', 'ruby scratch/p.rb', 'php scratch/p.php', 'lua scratch/p.lua',
    'awk -f scratch/p.awk', 'pwsh -File scratch/p.ps1', 'powershell -File scratch/p.ps1',
    // the same interpreter spelled another way: a version suffix, an `env` prefix, a direct execution, the shell's `.` and `source`, a positional PowerShell file, a Python module
    'python3.12 scratch/p.py', 'python3.12.exe scratch/p.py', 'env python3 scratch/p.py', 'env PYTHONPATH=x python3 scratch/p.py', './scratch/p.sh', 'scratch/p.sh', `${join(root, 'scratch/p.sh')}`,
    '. scratch/p.sh', 'source scratch/p.sh', 'pwsh scratch/p.ps1', 'python3 -m scratch.g8',
  ]) {
    const hit = devPlanShellRefusalHit(command, root, dependencies());
    assert.equal(hit?.verdict, 'block', command);
    assert.equal(hit.candidate, OPAQUE_MARKER, `${command}: the candidate is the opaque-execution marker, never the scratch path the gate exempts`);
    assert.equal(hit.lane, 'opaque-script-execution', command);
    assert.match(hit.reason, /node scratch\/<name>\.mjs/u, `${command}: the refusal names the scanned route`);
    assert.match(hit.reason, /Edit or Write tools inside an active feature/u, `${command}: and the feature route`);
  }
});
check('another interpreter keeps its help and version questions, and a product-path script keeps its own path as the candidate', () => {
  for (const command of ['python3 --version', 'python3 --help', 'bash --version', 'perl --version', 'ruby --version']) {
    assert.equal(devPlanShellRefusalHit(command, root, dependencies()), null, command);
  }
  const product = devPlanShellRefusalHit('python3 src/x.py', root, dependencies());
  assert.equal(product?.candidate, 'src/x.py');
  assert.doesNotMatch(product?.reason ?? '', /node scratch\/<name>\.mjs/u);
});
check('node keeps the scratch-script route: the interpreter change does not widen or narrow node', () => {
  const hit = devPlanShellRefusalHit('node scratch/p.mjs extra', root, dependencies());
  assert.equal(hit?.candidate, 'scratch/p.mjs');
});

const RESTORE_ROUTE = /git checkout -- <paths>.*git restore .*rm .*scratch\//su;
check('restoring committed bytes of a product path needs no feature', () => {
  for (const command of [
    'git checkout -- src/core/pin.js', 'git checkout HEAD -- src/core/pin.js', 'git restore -- src/core/pin.js', 'git restore --staged -- src/core/pin.js',
    'git restore --worktree -- src/core/pin.js', 'git restore --staged --worktree -- src/core/pin.js', 'git checkout -- src/a.js src/b/c.js', `git checkout -- ${join(root, 'src/a.js')}`,
    `git -C ${root} restore -- specs/f/lifecycle.json`, 'git -C . restore -- src/core/pin.js', `git -C ${root} checkout -- src/core/pin.js`,
  ]) assert.equal(devPlanShellRefusalHit(command, root, dependencies()), null, command);
});
check('a restore-shaped command outside the committed-bytes route stays refused', () => {
  for (const command of [
    'git checkout feat/x', 'git checkout -b feat/x origin/main', 'git checkout src/a.js', 'git checkout HEAD~1 -- src/a.js', 'git restore src/a.js', 'git restore --source=HEAD~1 -- src/a.js',
    'git checkout -- .git/config', 'git checkout -- .git', 'git checkout -- sub/.git/HEAD', 'git checkout -- .agent-pipeline/state.json', 'git checkout -- .claude/settings.json', 'git checkout -- project/pipeline.json',
    'git checkout -- pipeline.user.yaml', 'git checkout -- ../outside.js', 'git checkout -- .', 'git restore -- src/*.js', 'git checkout -- :/src/a.js', 'git checkout -- src/a.js ../b.js',
    `git checkout -- ${join(root, '..', 'outside.js')}`, 'git -C sub checkout -- src/a.js', 'git restore --patch -- src/a.js',
    'git -C sub restore -- src/a.js', 'git -C .. restore -- src/a.js', `git -C ${root} restore -- pipeline.user.yaml`, `git -C ${root} restore --source=HEAD~1 -- src/a.js`,
    'git -C scratch/outlink restore -- src/a.js', 'git -C scratch/outlink/.. restore -- src/a.js', `git -C ${root} -C ${root} restore -- src/a.js`,
  ]) assert.ok(refused(devPlanShellRefusalHit(command, root, dependencies())), command);
});
check('the refusal of a product-path write names the restore route and the scratch cleanup', () => {
  const hit = devPlanShellRefusalHit('cp scratch/a.txt src/a.js', root, dependencies());
  assert.equal(hit?.verdict, 'block');
  assert.match(devPlanShellBlocked(hit, '').stderr, RESTORE_ROUTE);
  const noFeature = { ...hit, reason: 'GUARD-DEVPLAN-NO-ACTIVE-FEATURE: nothing active' };
  assert.match(devPlanShellBlocked(noFeature, '').stderr, RESTORE_ROUTE);
});

mkdirSync(join(root, 'real-outside'), { recursive: true });
mkdirSync(join(root, 'scratch/b'), { recursive: true });
try { symlinkSync(join(root, 'real-outside'), join(root, 'scratch/outlink')); } catch (error) { if (error?.code !== 'EEXIST') throw error; }
check('removing a path inside scratch/ is admitted in every lifecycle state', () => {
  for (const command of [
    'rm scratch/a.txt', 'rm -f scratch/a.txt', 'rm -r scratch/out', 'rm -rf scratch/out', 'rm -fr scratch/out', 'rm -R scratch/out', 'rm -f scratch/a scratch/b/c.py',
    'rm -f -- scratch/a.txt', `rm -f ${join(root, 'scratch/a.txt')}`, 'rm -f ./scratch/a.txt', 'rm -f scratch/outlink',
  ]) assert.equal(devPlanShellRefusalHit(command, root, dependencies()), null, command);
});
check('removal outside scratch/ stays as before', () => {
  for (const command of [
    'rm -f src/a.js', 'rm -f scratch', 'rm -rf scratch', 'rm -rf scratch/', 'rm -f scratch/../src/a.js', 'rm -f scratch/a src/b', 'rm -f scratch/*', 'rm -f scratch/a?', 'rm -rf .',
    'rm -f scratch/outlink/x', `rm -f ${join(root, 'src/a.js')}`, 'rm --recursive scratch/out', 'rm -i scratch/a', 'rm -f $HOME/scratch/a', 'rm -f ~/scratch/a', 'rm -f scratch/{a,b}',
    'rm -f scratch/a/../../src/a.js',
    // the kernel walks a symlink before it reads a `..` segment, and a trailing slash follows a symlinked directory: neither is a path inside scratch/
    'rm -rf scratch/outlink/../src', 'rm -rf scratch/outlink/', 'rm -rf scratch/b/', 'rm -f scratch/b/../a.txt',
  ]) assert.ok(refused(devPlanShellRefusalHit(command, root, dependencies())), command);
});

// C73 S1b (Claude greenfield 2026-11-30, P1 G-1; AC-264): the sibling spellings of the same hole. With no feature the forced lifecycle decision ADMITS an opaque run and the
// unresolved-product-path placeholder is what refuses it; in draft the marker refuses first. Each case blocks ONE of the two candidates and asserts the lane hands it over.
const { UNRESOLVED_WRITE_PLACEHOLDER } = await import(new URL('./scratch-script-write-scan.mjs', import.meta.url));
const blocking = (...candidates) => ({ ...dependencies(), devPlanGateVerdictFn: input => candidates.includes(input.filePath)
  ? { verdict: 'block', reason: 'fixture lifecycle decision', lifecycleStatus: 'draft' } : { verdict: 'allow' } });
const SCANNED_ROUTE = /node scratch\/<name>\.mjs/u;
const bothDecisions = (command, route = true) => {
  const noFeature = devPlanShellRefusalHit(command, root, blocking(UNRESOLVED_WRITE_PLACEHOLDER));
  assert.equal(noFeature?.candidate, UNRESOLVED_WRITE_PLACEHOLDER, `${command}: with no feature the placeholder is what refuses`);
  if (route) assert.match(noFeature.reason, SCANNED_ROUTE, `${command}: the refusal names the scanned route`);
  const draft = devPlanShellRefusalHit(command, root, blocking(OPAQUE_MARKER));
  assert.equal(draft?.candidate, OPAQUE_MARKER, `${command}: in draft the opaque-execution marker refuses`);
};
check('a scratch script run inside a wrapper or an inline program meets the same decision as the direct form', () => {
  for (const command of [
    "bash -c 'python3 scratch/p.py'", 'sh -c "python3 scratch/p.py"', "bash -lc 'python3 scratch/p.py'", "bash -c 'echo hi && python3 scratch/p.py'", "bash -c 'bash scratch/p.sh'",
    "sh -c 'cd src; python3 scratch/p.py | head'", 'timeout 5 python3 scratch/p.py', 'timeout -s KILL 5 python3 scratch/p.py', 'timeout --preserve-status 5s python3 scratch/p.py', 'nice python3 scratch/p.py',
    'nice -n 5 python3 scratch/p.py', 'nohup python3 scratch/p.py', 'xargs python3 scratch/p.py', 'xargs -n 1 python3 scratch/p.py', 'env -i python3 scratch/p.py', 'env -u HOME python3 scratch/p.py',
    'timeout 5 bash scratch/p.sh', "timeout 5 bash -c 'python3 scratch/p.py'", 'sh -c "timeout 5 python3 scratch/p.py"', 'stdbuf -oL python3 scratch/p.py', 'nice -n 5 timeout 5 python3 scratch/p.py',
    'sudo -u nobody python3 scratch/p.py', 'timeout 5 ./scratch/p.sh', "bash -c 'python3 -m scratch.g8'",
  ]) bothDecisions(command);
});
check('an interpreter run of a script outside scratch/ whose own path the gate exempts meets the same decision', () => {
  for (const command of [
    'python3 docs/x.py', 'python3 specs/x.py', 'python3 backlog/x.py', 'bash docs/x.sh', 'sh specs/x.sh', 'perl specs/x.pl', 'ruby docs/x.rb', 'node docs/x.mjs', 'node specs/x.mjs', 'node .claude/x.mjs',
    'timeout 5 node docs/x.mjs', "bash -c 'python3 docs/x.py'", `python3 ${join(root, 'docs/x.py')}`, 'pwsh -File docs/x.ps1',
    // the other spellings S1 closed for a scratch script: direct execution, `.`/`source`, `python -m`
    './docs/x.sh', 'docs/x.sh', `${join(root, 'docs/x.sh')}`, '. docs/x.sh', 'source specs/x.sh', 'python3 -m docs.x', 'timeout 5 ./docs/x.sh', "bash -c './docs/x.sh'",
  ]) bothDecisions(command);
});
check('a script at a PRODUCT path keeps its own refusal and gains no second look (Decision 4, F23-g)', () => {
  const productOnly = blocking('tools/x.sh', './tools/x.sh', 'tools/x.py', OPAQUE_MARKER, UNRESOLVED_WRITE_PLACEHOLDER);
  assert.equal(devPlanShellRefusalHit('./tools/x.sh', root, productOnly), null);
  assert.equal(devPlanShellRefusalHit('. tools/x.sh', root, productOnly), null);
  assert.equal(devPlanShellRefusalHit('python3 -m tools.x', root, productOnly)?.candidate, OPAQUE_MARKER, 'a module run has the marker it always had');
  assert.equal(devPlanShellRefusalHit('python3 tools/x.py', root, productOnly)?.candidate, 'tools/x.py');
  assert.doesNotMatch(devPlanShellRefusalHit('python3 tools/x.py', root, productOnly).reason, SCANNED_ROUTE);
});
check('in warn mode a product-path script is not given the exempt-path advisory', () => {
  const warn = { ...dependencies(), devPlanGateVerdictFn: input => input.filePath === 'tools/x.py' ? { verdict: 'allow', advisory: 'warning: product path' } : { verdict: 'allow', advisory: 'warning: placeholder' } };
  assert.equal(devPlanShellRefusalHit('python3 tools/x.py', root, warn)?.candidate, 'tools/x.py', 'only its own path (and its own advisory) is seen');
  assert.equal(devPlanShellRefusalHit('python3 docs/x.py', root, { ...dependencies(), devPlanGateVerdictFn: () => ({ verdict: 'allow' }) }), null);
});
check('a wrapper or inline program that runs no script, a version question and a registered test run stay as before', () => {
  for (const command of ['timeout 5 git status', 'nice true', "bash -c 'echo hi'", "bash -c 'cat scratch/data.txt'", 'timeout 5 python3 --version', 'bash -c "python3 --version"', 'xargs echo scratch/a.txt',
    'node --version', 'node --test docs/x.test.mjs', 'python3 --version']) {
    assert.equal(devPlanShellRefusalHit(command, root, blocking(UNRESOLVED_WRITE_PLACEHOLDER)), null, command);
  }
});

// GF17-4b (AC-264): read-only usage-ledger.mjs --timeline and --row --codex-rollout / --antigravity-transcript admissions.
const usageLedgerScript = fileURLToPath(new URL('../../scripts/usage-ledger.mjs', import.meta.url));
check('GF17-4b: read-only usage-ledger --timeline and --row transcript analysis forms are admitted when path-safe', () => {
  const admitted = [
    `node ${usageLedgerScript} --timeline scratch/t.jsonl`,
    `node ${usageLedgerScript} --timeline scratch/t.jsonl --json`,
    `node ${usageLedgerScript} --json --timeline ${join(root, 'scratch/t.jsonl')}`,
    `node ${usageLedgerScript} --row --codex-rollout scratch/rollout.jsonl`,
    `node ${usageLedgerScript} --row C78-W2 --codex-rollout scratch/rollout.jsonl`,
    `node ${usageLedgerScript} --row "S1/B2" --antigravity-transcript scratch/brain.jsonl`,
    `node ${usageLedgerScript} --row "C78 W2" --antigravity-transcript ${join(root, 'evidence/brain.jsonl')} --model gemini-4-neon-high`,
    `node ${usageLedgerScript} --antigravity-transcript scratch/brain.jsonl --row`,
  ];
  for (const command of admitted) {
    assert.equal(isSanctionedLifecycleCommand(command, root), true, command);
    assert.equal(isSanctionedLifecycleCommand(command, root, { notReady: true }), true, `notReady: ${command}`);
  }
  const refusedCommands = [
    `node ${usageLedgerScript} --timeline ../secret.jsonl`,
    `node ${usageLedgerScript} --timeline scratch/../secret.jsonl`,
    `node ${usageLedgerScript} --timeline /etc/passwd`,
    `node ${usageLedgerScript} --timeline ${root}-other/t.jsonl`,
    `node ${usageLedgerScript} --timeline scratch/t.jsonl --extra`,
    `node ${usageLedgerScript} --timeline scratch/t.jsonl --row`,
    `node ${usageLedgerScript} --row --codex-rollout ../rollout.jsonl`,
    `node ${usageLedgerScript} --row --codex-rollout scratch/rollout.jsonl --model gemini-4-neon-high`,
    `node ${usageLedgerScript} --row --codex-rollout scratch/a.jsonl --antigravity-transcript scratch/b.jsonl`,
    `node ${usageLedgerScript} --row "bad;cmd" --codex-rollout scratch/a.jsonl`,
    `node ${usageLedgerScript} --row "../bad" --codex-rollout scratch/a.jsonl`,
    `node ${usageLedgerScript} --row --model gemini-4-neon-high`,
    `node ${usageLedgerScript} --run --root ${root} --timeline scratch/t.jsonl`,
  ];
  for (const command of refusedCommands) {
    assert.equal(isSanctionedLifecycleCommand(command, root), false, command);
  }
});

// AGY17-8 (AC-264): Antigravity brain transcript paths admitted for read-only --timeline and --row --antigravity-transcript.
check('AGY17-8: read-only usage-ledger --timeline and --row --antigravity-transcript admit exact Antigravity brain paths and refuse traversal, control chars, and credential roots', async () => {
  const { sanctionedUsageLedgerRunArgs } = await import(new URL('./command-catalogue-core.mjs', import.meta.url));
  const convId = '11111111-1111-4111-8111-111111111111';
  const posixCli = `/home/alice/.gemini/antigravity-cli/brain/${convId}/.system_generated/logs/transcript.jsonl`;
  const macBrain = `/Users/alice/.gemini/antigravity/brain/${convId}/.system_generated/logs/transcript.jsonl`;
  const winSlash = `C:/Users/alice/.gemini/antigravity-cli/brain/${convId}/.system_generated/logs/transcript.jsonl`;
  const winBackslash = `C:\\Users\\alice\\.gemini\\antigravity\\brain\\${convId}\\.system_generated\\logs\\transcript.jsonl`;

  for (const command of [
    `node ${usageLedgerScript} --timeline ${posixCli}`,
    `node ${usageLedgerScript} --timeline ${macBrain} --json`,
    `node ${usageLedgerScript} --timeline ${winSlash} --json`,
    `node ${usageLedgerScript} --timeline '${winBackslash}'`,
    `node ${usageLedgerScript} --row C78 --antigravity-transcript ${posixCli}`,
    `node ${usageLedgerScript} --row "C78 W3" --antigravity-transcript ${winSlash} --model gemini-4-neon-high`,
    `node ${usageLedgerScript} --row --antigravity-transcript '${winBackslash}'`,
  ]) {
    assert.equal(isSanctionedLifecycleCommand(command, root), true, command);
    assert.equal(isSanctionedLifecycleCommand(command, root, { notReady: true }), true, `notReady: ${command}`);
  }
  assert.equal(sanctionedUsageLedgerRunArgs(['--timeline', winBackslash, '--json'], root), true);
  assert.equal(sanctionedUsageLedgerRunArgs(['--row', '--antigravity-transcript', winBackslash], root), true);

  for (const badPath of [
    `/home/alice/.gemini/antigravity-cli/brain/${convId}/../oauth_creds.json`,
    `/home/alice/.gemini/antigravity-cli/brain/not-a-uuid/.system_generated/logs/transcript.jsonl`,
    `/home/alice/.gemini/antigravity-cli/brain/${convId}/.system_generated/logs/other.jsonl`,
    `/home/alice/.gemini/oauth_creds.json`,
    `/etc/shadow/.gemini/antigravity/brain/${convId}/.system_generated/logs/transcript.jsonl`,
    `/home/alice/.ssh/.gemini/antigravity/brain/${convId}/.system_generated/logs/transcript.jsonl`,
    `/home/alice/.config/gcloud/.gemini/antigravity/brain/${convId}/.system_generated/logs/transcript.jsonl`,
    `C:\\Users\\alice\\.aws\\.gemini\\antigravity\\brain\\${convId}\\.system_generated\\logs\\transcript.jsonl`,
    `C:\\Users\\alice\\AppData\\Roaming\\.gemini\\antigravity\\brain\\${convId}\\.system_generated\\logs\\transcript.jsonl`,
    `/home/alice/.gemini/antigravity/brain/${convId}/.system_generated/logs/transcript.jsonl\x07`,
  ]) {
    assert.equal(sanctionedUsageLedgerRunArgs(['--timeline', badPath], root), false, `timeline reject: ${badPath}`);
    assert.equal(sanctionedUsageLedgerRunArgs(['--row', '--antigravity-transcript', badPath], root), false, `row reject: ${badPath}`);
  }
  assert.equal(isSanctionedLifecycleCommand(`node ${usageLedgerScript} --row --codex-rollout ${posixCli}`, root), false);
});

registerTestCaseCompletion({ cases, fd: 3, maxBytes: 16384 });
