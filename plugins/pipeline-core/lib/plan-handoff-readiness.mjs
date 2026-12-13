// SPDX-License-Identifier: SUL-1.0
/**
 * Plan-readiness hand-off inspection (AC-264, PO decision D30).
 *
 * WHY. An item is later delivered through a briefing that names (a) the Spec's acceptance criterion by its exact
 * byte span and (b) the test file that proves it. Both are validated only at dispatch time, i.e. after the PO
 * has already approved the plan. A governed project whose Spec cannot be handed off that way would therefore be
 * approved, then fail every dispatch. This module answers the question earlier: "could the delivery briefing be
 * built from this exact Spec?" It is called before the plan is submitted and again before it is presented, never
 * at approval (a refusal there would burn the human's signature).
 *
 * WHAT IT PROVES. Only what the Spec bytes themselves can prove: at least one criterion row the host parser would
 * accept, and the shape and trackability of every test path the Spec names. It does NOT prove the bound
 * requester, approval eligibility, candidate drift or any approval digest; those exist only later.
 *
 * HEURISTIC, NAMED. A Spec has no machine-readable "check" field. Check paths are every token of the Spec text
 * that looks like a repository path ending in `.test.mjs`, `.test.cjs` or `.test.js`. A mention that is not a
 * deliverable test (an example, a URL, a path in another repository) is refused as CHECK-UNADMITTED and the
 * author edits the Spec. The governance gate and the criterion rows are the firm core; this path scan is not.
 *
 * GATE. Same predicate as dispatch time: the project's governance observation `requiresEnforcement`. Only a
 * literal boolean decides. `false` skips (PLR-NO-GOVERNANCE) before the Spec is read at all; anything that is
 * not a boolean, and every unexpected fault, fails closed as PLR-HANDOFF-UNAVAILABLE.
 *
 * Read-only: no file is written, no state is touched. The only subprocess is `git check-ignore`.
 */
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSyncClosed as spawnSync } from './sync-process.mjs';
import { isSandboxExecRestriction, SANDBOX_EXEC_RESTRICTION_DIAGNOSTIC } from './node-sandbox-probe.mjs';
import { observeGovernanceScope } from './governance-scope.mjs';
import { inspectSpecCriterionRows, parseAcceptedCriticCriterion, scanAcceptedCriterionRows } from './critic-accepted-contract.mjs';
import { validateItemDeliveryBriefing } from './native-goldfish-host-return.mjs';
import { readConsumerVerifyConfiguration } from './consumer-verify.mjs';
import { inspectScopePromises, inspectSpecJourneys, JOURNEY_REPAIR } from './spec-journey-coverage.mjs';
import { observeBrowserCapability } from './browser-capability-readback.mjs';
import { resolveActiveRunner } from './pipeline-start-preflight-plugin-core.mjs';
import { inspectUserGuideDuty, userGuideOpenItem } from './spec-user-guide-duty.mjs';

export const PLAN_HANDOFF_CODES = Object.freeze([
  'PLR-NO-GOVERNANCE', 'PLR-HANDOFF-READY', 'PLR-HANDOFF-NO-CRITERION', 'PLR-HANDOFF-NO-JOURNEY', 'PLR-HANDOFF-SPEC-UNREADABLE',
  'PLR-HANDOFF-CRITERION-UNSUPPORTED', 'PLR-HANDOFF-CHECK-UNADMITTED', 'PLR-HANDOFF-CHECK-NOT-TRACKABLE', 'PLR-HANDOFF-CHECK-UNREGISTERED', 'PLR-HANDOFF-PLACEHOLDER', 'PLR-HANDOFF-UNAVAILABLE',
]);

const SHA = /^[a-f0-9]{64}$/u;
const SPEC_PATH = /^specs\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\/[A-Za-z0-9_./-]+$/u;
const MAX_SPEC_BYTES = 1048576;
// The statuses scripts/dispatch-briefing.mjs admits for an item criterion at dispatch time.
const ADMITTED_CRITERION_STATUSES = Object.freeze(['explicit-actual-independent-pass', 'no-explicit-criterion']);
// A path-like token ending in a test-file suffix. The class includes `.` so `tests/../x.test.js` is captured whole
// (and then refused by the shape rule) instead of being truncated to a harmless-looking tail.
const CHECK_TOKEN = /[A-Za-z0-9_./-]+\.test\.(?:mjs|cjs|js)(?![A-Za-z0-9_-]|\.[A-Za-z0-9_])/gu;
// D195: `command:<id>` names a command the project calibration registers under verifyImpact (the additive check form).
const COMMAND_TOKEN = /(?<![A-Za-z0-9_./:-])command:([A-Za-z0-9][A-Za-z0-9._:-]{0,127})/gu;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const refuse = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });
const unavailable = (why) => refuse('PLR-HANDOFF-UNAVAILABLE', `the plan hand-off could not be inspected (${why}); fail closed`);

/** Strict, physical read of the Spec: repository-relative, no symlink component, single regular file, exact digest. */
function readSpec(root, specPath, expectedSha256) {
  try {
    if (typeof specPath !== 'string' || !SPEC_PATH.test(specPath) || typeof expectedSha256 !== 'string' || !SHA.test(expectedSha256)) return null;
    const parts = specPath.split('/');
    if (parts.some((part) => part === '.' || part === '..' || part === '')) return null;
    let target = root;
    for (const part of parts) {
      target = join(target, part);
      if (lstatSync(target).isSymbolicLink()) return null;
    }
    const seen = lstatSync(target);
    if (!seen.isFile() || seen.nlink !== 1 || seen.size < 1 || seen.size > MAX_SPEC_BYTES) return null;
    const bytes = readFileSync(target);
    if (bytes.length < 1 || bytes.length > MAX_SPEC_BYTES || sha256(bytes) !== expectedSha256) return null;
    // Same decoder options as the host parser, so the byte offsets of its rows line up with these bytes.
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { bytes, source };
  } catch { return null; }
}

/**
 * C71 W-U4 (ADR-0105 addendum): the PRD next to the Spec names a non-technical audience with the closed marker, and the Spec has no
 * `[user-guide: <language>]` criterion. An advisory only: the readiness review never blocks on user documentation, and any fault reading the
 * PRD (absent, symlink, oversized, not UTF-8) yields no advisory.
 */
function readSiblingPrd(root, specPath) {
  try {
    const parts = [...specPath.split('/').slice(0, -1), 'prd.md'];
    let target = root;
    for (const part of parts) {
      target = join(target, part);
      if (lstatSync(target).isSymbolicLink()) return null;
    }
    const seen = lstatSync(target);
    if (!seen.isFile() || seen.size < 1 || seen.size > MAX_SPEC_BYTES) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(target));
  } catch { return null; }
}

function userGuideAdvisories(prd, specSource) {
  try {
    if (prd === null) return [];
    const duty = inspectUserGuideDuty(prd, specSource);
    return duty.status === 'missing' ? [{ code: 'PLR-HANDOFF-USER-GUIDE-MISSING', message: `${userGuideOpenItem(duty.language)} (advisory, never a block): ${duty.repair}` }] : [];
  } catch { return []; }
}

const SCOPE_ADVISORY_LINES = 10;
/**
 * C73 G4a (CX10): the PRD scope lines no acceptance criterion maps to (the "four editable display names" promise that shipped no form). An advisory on a ready
 * hand-off, never a refusal and never a PO gate; any fault reading the PRD yields none.
 */
function scopePromiseAdvisories(prd, specSource) {
  try {
    if (prd === null) return [];
    const { unmapped } = inspectScopePromises(prd, specSource);
    if (unmapped.length === 0) return [];
    const named = unmapped.slice(0, SCOPE_ADVISORY_LINES).map((entry) => `"${entry.text.slice(0, 120)}" (PRD line ${entry.line})`).join('; ');
    return [{ code: 'PLR-HANDOFF-SCOPE-UNMAPPED', message: `${unmapped.length} line${unmapped.length === 1 ? '' : 's'} of the PRD scope ${unmapped.length === 1 ? 'has' : 'have'} no acceptance criterion of the Spec mapped to ${unmapped.length === 1 ? 'it' : 'them'} (advisory, never a block): ${named}${unmapped.length > SCOPE_ADVISORY_LINES ? `; and ${unmapped.length - SCOPE_ADVISORY_LINES} more` : ''}. Repair: add a criterion for each promise, name its id on the scope line (for example "(AC-3)"), or mark a line that is deliberately not delivered as [out of scope: <reason>]; a line that is only a file path is no promise` }];
  } catch { return []; }
}

const BROWSER_EVIDENCE_REQUIRED = /\bbrowser-e2e\b/u;
const BROWSER_SMOKE_COMMAND = /(?<![A-Za-z0-9_./:-])command:browser-smoke(?![A-Za-z0-9_-])/u;
const FALLBACK_DECLARED = /\bfallback\b/iu;
const UNATTAINABLE_STATES = Object.freeze(['package-missing', 'browser-missing', 'host-dependency-missing', 'browser-launch-failed']);
// The cached readback only (no browser is launched from a plan hand-off): the probe is run once per host at bootstrap and this reads its record.
const cachedBrowserCapability = ({ rootDir }) => observeBrowserCapability({ rootDir, runner: resolveActiveRunner({ env: process.env, rootDir, read: readFileSync }) });

/**
 * C73 G4a (S5c, Claude greenfield 070_15): the Spec requires browser-e2e evidence (it names the class, or the reserved `command:browser-smoke` check) while this
 * host cannot produce it and the Spec names no fallback. An advisory only: the declared route is chosen now, not at Verify. A capability that is ready, unknown or
 * unreadable, and a Spec that requires no browser evidence (the capability is then never asked for), yield none.
 */
function evidenceAdvisories(root, specSource, deps) {
  try {
    if (!BROWSER_EVIDENCE_REQUIRED.test(specSource) && !BROWSER_SMOKE_COMMAND.test(specSource)) return [];
    if (FALLBACK_DECLARED.test(specSource)) return [];
    const readback = (deps?.browserCapability ?? cachedBrowserCapability)({ rootDir: root });
    if (!UNATTAINABLE_STATES.includes(readback?.state)) return [];
    return [{ code: 'PLR-HANDOFF-EVIDENCE-UNATTAINABLE', message: `the Spec requires browser-e2e evidence, but this host cannot produce it (${readback.state}, ${String(readback.code ?? '').slice(0, 64)}) and the Spec names no fallback (advisory, never a block). Declare the route now, not at Verify: name a fallback class in the Spec (static or offline-behaviour) and record browser-e2e as UNAVAILABLE, never passed, or install the browser runner; \`browser-evidence-preflight.mjs --required-evidence browser-e2e --fallback-evidence static\` prints the commands${typeof readback.installCommand === 'string' ? ` (install command: ${readback.installCommand.slice(0, 200)}, shown, never run)` : ''}` }];
  } catch { return []; }
}

// The shipped spec template's own marker form: two opening braces, upper-case identifier, two closing braces.
const TEMPLATE_MARKER = /\{\{[A-Z0-9_]+\}\}/gu;

/** Markers in prose, outside fenced blocks and single-line inline code spans, as {text, line} in source order. */
function unfilledTemplateMarkers(source) {
  const found = [];
  let fence = null;
  source.split(/\r?\n/u).forEach((line, index) => {
    const opening = /^ {0,3}(`{3,}|~{3,})/u.exec(line);
    if (fence !== null) {
      if (opening && opening[1][0] === fence[0] && opening[1].length >= fence.length && /^ {0,3}[`~]+\s*$/u.test(line)) fence = null;
      return;
    }
    if (opening) { fence = opening[1]; return; }
    const prose = line.replace(/(`+)[^`]*?\1/gu, '');
    for (const match of prose.matchAll(TEMPLATE_MARKER)) found.push({ text: match[0], line: index + 1 });
  });
  return found;
}

// C75 P (R-7 root fix): the tag masking (a real HTML tag is no placeholder) moved to spec-journey-coverage.mjs, which now applies it itself, so the hand-off, the close readback and the briefing share ONE rule.

/** 'present' | 'absent' for a deliverable path; null when the path can never be a delivered test file. */
function checkState(root, path) {
  const parts = path.split('/');
  let target = root;
  for (let index = 0; index < parts.length; index++) {
    target = join(target, parts[index]);
    let seen;
    try { seen = lstatSync(target); } catch (error) {
      if (error?.code === 'ENOENT') return 'absent';
      throw error;
    }
    if (seen.isSymbolicLink()) return null;
    if (index === parts.length - 1 ? !seen.isFile() : !seen.isDirectory()) return null;
  }
  return 'present';
}

// One runnable repair per not-ready code. Every repair is an edit the author can make plus the command to re-run.
const HANDOFF_REPAIRS = Object.freeze({
  'PLR-HANDOFF-NO-CRITERION': 'add a normative acceptance-criterion table to the Spec (header row, then rows such as `| AC-1 | WHEN <trigger>, THE system <behaviour> | <test file> |`, or numbered `1` / `R-2` rows under an acceptance-criteria heading), commit it',
  'PLR-HANDOFF-CRITERION-UNSUPPORTED': 're-render every named criterion row in one of the supported shapes listed above (the criterion text need not change); a re-rendered user-facing row needs its `Journeys:` and `Asserts:` clause in the same edit, because a row the parser cannot locate is not checked for it yet; add the clause to every criterion the refusal also names as without a journey, commit it',
  // A getter: spec-journey-coverage.mjs and this module sit in one import cycle through the host parser, so the constant is read at call time.
  get 'PLR-HANDOFF-NO-JOURNEY'() { return JOURNEY_REPAIR; },
  'PLR-HANDOFF-SPEC-UNREADABLE': 'restore the Spec as a regular, non-symlink UTF-8 file at its recorded path under specs/<feature>/ with the bytes the plan was bound to (check `git status` for an uncommitted edit), commit it',
  'PLR-HANDOFF-CHECK-UNADMITTED': 'correct the named test path in the Spec to a normalized repository-relative .test.mjs/.test.cjs/.test.js path, or remove the mention if it is not a deliverable test of this project, commit it',
  'PLR-HANDOFF-CHECK-NOT-TRACKABLE': 'move the named test path to a location git does not ignore (`git check-ignore -v <path>` names the rule), or edit the Spec to name a trackable path, commit it',
  'PLR-HANDOFF-CHECK-UNREGISTERED': 'register the named command id in the project calibration under verifyImpact.baseline (or an area) as {"id": "<id>", "command": "<the real verify command>"} and commit it, or edit the Spec to name a registered command id or a .test file, commit it',
  'PLR-HANDOFF-PLACEHOLDER': 'fill or delete each marker named above in the Spec (a marker meant as documentation goes inside a code span or fenced block), commit it',
  'PLR-HANDOFF-UNAVAILABLE': 'confirm `git --version` and `git status` succeed in the project root and the governance observation is readable, then retry; this check fails closed on any fault',
});

/**
 * Self-describing refusal text for a not-ready hand-off verdict at submit-plan / present-plan, or null when the plan may proceed
 * (ready, or skipped because the project is not governed). Names the verb, typed code and cause, then one runnable repair.
 * After submission the Spec bytes are bound to the submission, so the repair also withdraws it (`cancel-submitted-plan`).
 * @param {'submit-plan'|'present-plan'} verb
 * @param {ReturnType<typeof inspectPlanDeliveryHandoff>} verdict
 * @returns {string|null}
 */
export function planHandoffRefusal(verb, verdict) {
  if (verdict?.ok === true) return null;
  const code = typeof verdict?.code === 'string' ? verdict.code : 'PLR-HANDOFF-UNAVAILABLE';
  const cause = typeof verdict?.message === 'string' ? verdict.message : 'the plan hand-off could not be inspected; fail closed';
  const where = typeof verdict?.path === 'string' ? ` (${verdict.path})` : '';
  const repair = HANDOFF_REPAIRS[code] ?? HANDOFF_REPAIRS['PLR-HANDOFF-UNAVAILABLE'];
  const rerun = verb === 'present-plan' && code !== 'PLR-HANDOFF-UNAVAILABLE'
    ? 'then withdraw the bound submission with `cancel-submitted-plan` and run `submit-plan` and `present-plan` again'
    : `then run ${verb === 'present-plan' ? 'present-plan' : 'submit-plan'} again`;
  return `Error: ${verb} refused (${code}); ${cause}${where}. No state was written and no signature was requested. Repair: ${repair}, ${rerun}. (submit-plan, present-plan and the delivery briefing read the same hand-off; approve-plan never re-checks it.)`;
}

/**
 * @param {{rootDir: string, specPath: string, expectedSpecSha256: string}} input
 * @param {{observeScope?: (options: {rootDir: string}) => {requiresEnforcement: boolean}, readConsumerVerify?: (rootDir: string) => {baseline: {id: string}[], areas: {commands: {id: string}[]}[]}}} [deps]
 * @returns {{ok: true, skipped: true, code: 'PLR-NO-GOVERNANCE'}
 *   | {ok: true, code: 'PLR-HANDOFF-READY', admittedCriteria: string[], checks: {path: string, state: 'present'|'absent'}[]}
 *   | {ok: false, code: string, message: string, path?: string}}
 */
export function inspectPlanDeliveryHandoff(input, deps = {}) {
  try {
    const rootDir = input?.rootDir;
    if (typeof rootDir !== 'string' || rootDir === '') return unavailable('no project root');
    const observe = deps?.observeScope ?? ((options) => observeGovernanceScope(options));
    const scope = observe({ rootDir });
    if (typeof scope?.requiresEnforcement !== 'boolean') return unavailable('governance observation is not decisive');
    if (scope.requiresEnforcement === false) return { ok: true, skipped: true, code: 'PLR-NO-GOVERNANCE' };

    const root = realpathSync(resolve(rootDir));
    const specPath = input.specPath;
    const spec = readSpec(root, specPath, input.expectedSpecSha256);
    if (spec === null) return refuse('PLR-HANDOFF-SPEC-UNREADABLE', 'the Spec is not a readable, unchanged, regular UTF-8 file at its recorded path and digest');
    const { bytes, source } = spec;

    // C66 TE2 (T26): an unfilled template marker in prose reaches the PO as a plan. Fenced blocks and inline code spans are documentation.
    const markers = unfilledTemplateMarkers(source);
    if (markers.length > 0) {
      const named = markers.slice(0, 20).map((marker) => `${marker.text} (line ${marker.line})`).join(', ');
      return refuse('PLR-HANDOFF-PLACEHOLDER', `the Spec still carries ${markers.length} unfilled template marker${markers.length === 1 ? '' : 's'}: ${named}${markers.length > 20 ? `, and ${markers.length - 20} more` : ''}`);
    }

    // Criterion rows: the host parser's own scan, each confirmed through the parser the delivery briefing will use.
    const featureId = specPath.split('/')[1];
    const sourceBindings = [{ path: specPath, sha256: input.expectedSpecSha256, role: 'spec' }];
    const admitted = [];
    for (const row of scanAcceptedCriterionRows(source)) {
      if (row.normative !== true || !Number.isSafeInteger(row.startByte) || !Number.isSafeInteger(row.endByte)) continue;
      const locator = { schema: 'pipeline.critic-criterion-locator.v1', sourcePath: specPath, sourceSha256: input.expectedSpecSha256, criterionId: row.id,
        startByte: row.startByte, endByte: row.endByte, excerptSha256: sha256(bytes.subarray(row.startByte, row.endByte)) };
      const parsed = parseAcceptedCriticCriterion({ sourceBytes: new Uint8Array(bytes), locator, packageContext: { featureId, sourceBindings } });
      if (ADMITTED_CRITERION_STATUSES.includes(parsed.status)) admitted.push({ id: row.id, locator });
    }
    if (admitted.length === 0) return refuse('PLR-HANDOFF-NO-CRITERION', 'the Spec has no normative acceptance criterion row the host parser admits for a delivery briefing');

    // G20-27: a user-facing criterion is examined as whole journeys and state transitions. One that names no journey, or no asserted
    // effect, is not ready (the Spec text decides; same reading as the close readback).
    const unjourneyed = inspectSpecJourneys(source).criteria.filter((entry) => entry.status === 'not-covered');
    const journeyText = unjourneyed.length === 0 ? null
      : `${unjourneyed.length} user-facing acceptance criteri${unjourneyed.length === 1 ? 'on' : 'a'} of the Spec ${unjourneyed.length === 1 ? 'is' : 'are'} not examined as a whole journey: ${unjourneyed.slice(0, 20).map((entry) => `${entry.id} (no ${entry.missing.map((part) => (part === 'journeys' ? 'journey named' : 'asserted effect')).join(', no ')}${entry.placeholder === undefined ? '' : `; ${JSON.stringify(entry.placeholder)} reads as an unfilled placeholder, write a literal like it inside a \`code span\``})`).join('; ')}${unjourneyed.length > 20 ? '; ...' : ''}`;
    // C29 G6 (Glossover): one admitted row was enough here, so a row the registration cannot locate (`- **AC-1 (part 1):** ...`) passed this
    // check and was refused by submit-plan's registration afterwards, and the journey gaps only surfaced on the next attempt. The registration's
    // own row check runs here too, and both classes it can see are named in ONE refusal. A row the parser cannot locate is not
    // checked for its journeys yet, so the repair tells the author to give a re-rendered user-facing row its journeys in the same edit.
    const rows = inspectSpecCriterionRows(source);
    if (!rows.ok) return refuse('PLR-HANDOFF-CRITERION-UNSUPPORTED', `${rows.message} (The registration refuses the same rows as ${rows.code}.)${journeyText === null ? '' : ` Also: ${journeyText}`}`);
    if (journeyText !== null) return refuse('PLR-HANDOFF-NO-JOURNEY', journeyText);

    // Check paths: shape (the briefing validator's own rule) first for every path, then trackability and presence.
    const paths = [...new Set([...source.matchAll(CHECK_TOKEN)].map((match) => match[0]))].sort();
    const deliveryFor = (path) => ({ schema: 'pipeline.item-delivery-briefing.v1', sliceId: 'plan-readiness', itemId: 'plan-readiness-check',
      criterionLocator: admitted[0].locator, checks: [{ id: 'handoff-check', path, dependencies: [path] }] });
    for (const path of paths) {
      if (!validateItemDeliveryBriefing(deliveryFor(path)).ok) {
        return refuse('PLR-HANDOFF-CHECK-UNADMITTED', 'a test path named in the Spec cannot be a delivery check (not a normalized repository-relative .test.mjs/.test.cjs/.test.js path)', { path: path.slice(0, 240) });
      }
    }
    const checks = [];
    const runSpawn = typeof deps?.spawnSync === 'function' ? deps.spawnSync : spawnSync;
    for (const path of paths) {
      const ignored = runSpawn('git', ['check-ignore', '-q', '--', path], { cwd: root, encoding: 'utf8', timeout: 30000 });
      if (ignored.error || ignored.signal || typeof ignored.status !== 'number') {
        if (isSandboxExecRestriction(ignored)) return unavailable(SANDBOX_EXEC_RESTRICTION_DIAGNOSTIC);
        throw new Error('git check-ignore unavailable');
      }
      if (ignored.status === 0) return refuse('PLR-HANDOFF-CHECK-NOT-TRACKABLE', 'a test path named in the Spec is git-ignored, so a delivery commit could never contain it', { path });
      if (ignored.status !== 1) {
        if (isSandboxExecRestriction(ignored)) return unavailable(SANDBOX_EXEC_RESTRICTION_DIAGNOSTIC);
        throw new Error('git check-ignore refused');
      }
      const state = checkState(root, path);
      if (state === null) return refuse('PLR-HANDOFF-CHECK-UNADMITTED', 'a test path named in the Spec is a symlink or has a non-file or non-directory component', { path });
      checks.push({ path, state });
    }
    const commandIds = [...new Set([...source.matchAll(COMMAND_TOKEN)].map((match) => match[1].replace(/[.:]+$/u, '')).filter((id) => id !== ''))].sort();
    if (commandIds.length > 0) {
      let registered;
      try {
        const configuration = (deps?.readConsumerVerify ?? readConsumerVerifyConfiguration)(root);
        registered = new Set([...configuration.baseline, ...configuration.areas.flatMap((area) => area.commands)].map((entry) => entry.id));
      } catch { return refuse('PLR-HANDOFF-CHECK-UNREGISTERED', 'the Spec names a command:<id> check but the project calibration verifyImpact cannot be read', { path: `command:${commandIds[0]}` }); }
      for (const id of commandIds) {
        if (!registered.has(id)) return refuse('PLR-HANDOFF-CHECK-UNREGISTERED', 'a command:<id> check named in the Spec is not registered in the project calibration verifyImpact', { path: `command:${id}` });
      }
      for (const id of commandIds) checks.push({ command: id, state: 'registered' });
    }
    const prd = readSiblingPrd(root, specPath);
    const advisories = [...userGuideAdvisories(prd, source), ...scopePromiseAdvisories(prd, source), ...evidenceAdvisories(root, source, deps)];
    return { ok: true, code: 'PLR-HANDOFF-READY', admittedCriteria: admitted.map((entry) => entry.id), checks, ...(advisories.length === 0 ? {} : { advisories }) };
  } catch { return unavailable('unexpected fault'); }
}
