#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import { existsSync, lstatSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { agyRefreshSentence, observeAgyStartHint } from '../lib/agy-start-hint.mjs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { machinePlaneFilePath } from '../lib/machine-plane.mjs';
import { fileURLToPath } from 'node:url';
import { intakeVerbatimContextLines, sessionStartDecision } from './codex-session-start-hint.mjs';
import { armAntigravityBootstrapSession } from './antigravity-bootstrap-lock.mjs';
import { resolvePluginManifestVersion } from '../lib/pipeline-start-preflight-core.mjs';
import { nativeHookSessionId } from '../lib/native-hook-failure-memory.mjs';
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
import { hardenWindowsPrivateDirectory } from "../lib/windows-private-state.mjs";
import { resolveGitCommonDir } from "../lib/guard-dispatch-budget-core.mjs";


const PLUGIN_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

// Failure-visibility note (backlog item
// 2026-08-23-antigravity-start-hint-fail-open-swallows-bootstrap-lock-write-failures.md,
// QG-06): a failure in this hook must stay VISIBLE to the operator, but
// spec.md sec.3 says a non-zero PreInvocation exit cancels the whole tool
// invocation for the session — so this hook always exits 0 (stdout `{}\n`
// at minimum) and instead reports failure via stderr plus the hook's own
// `injectSteps`/`ephemeralMessage` channel (the same channel the success
// path already uses to reach the agent).
function reportFailure(code, error) {
  const detail = error && (error.code || error.name) ? ` ${error.code || error.name}` : '';
  const message =
    `pipeline-core: antigravity-start-hint failed (${code}${detail}) and could not write the ` +
    'session bootstrap lock. The mandatory-bootstrap hard block in antigravity-pretool-guard.mjs ' +
    'will NOT fire this session as a result — run pipeline-start manually before doing any ' +
    'implementation work. See GEMINI.md Prerequisites for the known daemon/node-resolution cause.';
  try {
    process.stderr.write(message + '\n');
  } catch {
    // stderr unavailable; nothing further we can do here.
  }
  process.stdout.write(JSON.stringify({
    injectSteps: [
      { ephemeralMessage: message }
    ]
  }) + '\n');
}

/**
 * C20 (greenfield Antigravity run, measured 2026-11-07): `invocationNum` restarts at 0/1 on EVERY turn -- each PO reply and
 * each delivered subagent message starts a new execution -- so this hook re-sent the full "run pipeline-start" context 21
 * times in one session and the agent re-bootstrapped repeatedly; in a repository that never opted in, the optional onboarding
 * offer was likewise repeated every turn. The full context is now delivered once per native session; later turns of a
 * governed session get one short line that forbids a re-bootstrap (pipeline-start SKILL.md: a bootstrap is session-bound).
 */
export const AGY_SESSION_CONTINUATION_NOTE = (sessionId) =>
  `Agent Pipeline: this Antigravity session (${sessionId}) was already bootstrapped. Do not re-run pipeline-start for a new `
  + "turn, a PO reply or a delivered subagent message; continue the active work. Re-run it only after a restart, a context "
  + "clear, or a typed recovery that names it. A refusal named Mandatory Session Bootstrap is such a recovery: run the one read it names.";

/**
 * Once-per-session marker for the OPTIONAL onboarding hint of a repository that never opted in. It lives in the machine plane
 * (`<home>/.agent-pipeline/run/agy-start-hint/`), never in that repository. Any failure answers "not yet delivered", so the
 * hint stays visible rather than silently lost.
 */
export function claimOptionalHintDelivery(sessionId, dependencies = {}) {
  if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(sessionId)) return false;
  try {
    const plane = (dependencies.machinePlaneFilePathFn ?? machinePlaneFilePath)();
    if (typeof plane !== 'string') return false;
    const dir = join(dirname(plane), 'run', 'agy-start-hint');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${sessionId}.delivered`), '1\n', { flag: 'wx' });
    return false;
  } catch (error) {
    return error?.code === 'EEXIST';
  }
}

/**
 * C72b R3: the first start's message plus the one refresh line when the start hint names the refresh command
 * (`observeAgyStartHint().refresh`, O1). Any hint without a well-formed command adds nothing; the hook never runs it.
 */
export function agyStartHookMessage(base, agyStartHint) {
  const sentence = agyRefreshSentence(agyStartHint);
  return sentence === '' ? base : `${base}\n${sentence}`;
}

export function antigravityRepositoryRoot(input) {
  const candidate = Array.isArray(input?.workspacePaths) ? input.workspacePaths[0] : null;
  return typeof candidate === 'string' && isAbsolute(candidate) ? resolve(candidate) : null;
}

async function main() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch (e) {
    const scope = observeGovernanceScope({ rootDir: process.cwd() });
    if (!scope.requiresEnforcement) {
      const decision = sessionStartDecision(process.cwd());
      process.stdout.write(JSON.stringify(decision.context ? { injectSteps: [{ ephemeralMessage: decision.context }] } : {}) + '\n');
      return;
    }
    reportFailure('input-parse-failed', e);
    return;
  }

  if (input.invocationNum !== 1 && input.invocationNum !== 0) {
    process.stdout.write('{}\n');
    return;
  }

  let decision;
  let sessionId;
  try {
    const rootDir = antigravityRepositoryRoot(input);
    if (!rootDir) {
      // Missing native workspace context is visible only in an already governed
      // host scope. An optional folder still acquires no bootstrap obligation.
      if (observeGovernanceScope({ rootDir: process.cwd() }).requiresEnforcement) {
        reportFailure('AGY-REPOSITORY-CONTEXT-UNAVAILABLE');
        return;
      }
      process.stdout.write('{}\n');
      return;
    }
    sessionId = nativeHookSessionId(input, {});
    decision = sessionStartDecision(rootDir, undefined, sessionId, 'antigravity');

    // Workspace-local installation does not itself activate governance in an
    // arbitrary Git repository. An optional onboarding hint must not arm a
    // mandatory implementation block before the repository opts in.
    if (!decision.governed) {
      if (!decision.context || claimOptionalHintDelivery(sessionId)) { process.stdout.write('{}\n'); return; }
      process.stdout.write(JSON.stringify({
        injectSteps: [{ ephemeralMessage: decision.context }],
      }) + '\n');
      return;
    }

    // A first-run directory is not yet a Git repository.  Never manufacture
    // `.git/agent-pipeline/...` there: creating `.git` before `git init`
    // turns Git's future control directory into a malformed repository and
    // strands onboarding in repository-control-path-invalid.  A real local
    // checkout has `.git/HEAD`; only then does this hook own its private lock.
    // Use the exact validated identity the pretool guard uses to locate this
    // lock. An unchecked conversationId can contain separators and escape the
    // private run directory; a missing/invalid identity cannot be armed.
    if (!sessionId) {
      reportFailure('AGY-SESSION-IDENTITY-UNAVAILABLE');
      return;
    }
    // In a Git worktree `.git` is a pointer file: the control files and the private state live under the Git common directory (C68 S1).
    const dotGit = join(rootDir, '.git');
    const gitDir = lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() ? (resolveGitCommonDir(rootDir) ?? dotGit) : dotGit;
    const gitHead = join(gitDir, 'HEAD');
    if (!existsSync(gitHead)) {
      process.stdout.write(JSON.stringify({
        injectSteps: [
          {
            ephemeralMessage: `${decision.context}\nPipeline note: this directory has no initialized Git control path yet; no session bootstrap lock was created. Run pipeline-start after onboarding initializes Git.`,
          },
        ],
      }) + '\n');
      return;
    }
    const privateRoot = join(gitDir, 'agent-pipeline');
    if (!existsSync(privateRoot)) {
      mkdirSync(privateRoot, { mode: 0o700 });
      if (process.platform === 'win32') {
        const hardened = hardenWindowsPrivateDirectory(privateRoot);
        if (hardened.status !== 'secure') {
          reportFailure('windows-private-root-insecure', new Error(hardened.reason ?? 'ACL hardening failed'));
          return;
        }
      }
    }
    const sessionDir = join(privateRoot, 'run', `session-${sessionId}`);
    mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
    // NVA-ARMEDPROOF-1: bind the lock to the exact plugin build that wrote
    // it, using the SAME manifest-version resolution
    // pipeline-start-preflight.mjs already uses for this runner (Antigravity
    // owns `plugin.json` -- see resolvePluginManifestVersion's own runner
    // branch) rather than a second, independently-derived one. A
    // version this hook cannot resolve (manifest missing/unreadable) is
    // written as `null`, which the observer treats exactly like a lock with
    // no version field at all.
    const version = resolvePluginManifestVersion(PLUGIN_ROOT, 'antigravity');
    // Keep the hook-authored proof lock for preflight and a separate one-shot
    // barrier for the guard. An allowed bootstrap read consumes only the
    // barrier; repeated ready inference hooks do not re-arm the session.
    const armed = armAntigravityBootstrapSession(sessionDir, version);
    if (armed?.status === 'already-armed') {
      if (existsSync(armed.pendingBarrier)) {
        const skillPath = join(PLUGIN_ROOT, 'skills', 'pipeline-start', 'SKILL.md');
        const pendingNote = [
          `Agent Pipeline: session (${sessionId}) bootstrap is STILL PENDING (mandatory bootstrap barrier not yet consumed). Before any shell command or edit, consume the barrier with: read_file ${skillPath}`,
          ...intakeVerbatimContextLines(rootDir),
        ].join(' ');
        process.stdout.write(JSON.stringify({ injectSteps: [{ ephemeralMessage: pendingNote }] }) + '\n');
        return;
      }
      // The answered intake values and the verbatim material input stay on every turn (whether Antigravity keeps an
      // ephemeral step of an earlier turn in context is not measured; dropping them would turn into re-asking, G20-30).
      // Only the bootstrap instruction is replaced.
      const continuation = [AGY_SESSION_CONTINUATION_NOTE(sessionId), ...intakeVerbatimContextLines(rootDir)].join(' ');
      process.stdout.write(JSON.stringify({ injectSteps: [{ ephemeralMessage: continuation }] }) + '\n');
      return;
    }
  } catch (e) {
    reportFailure('bootstrap-lock-not-written', e);
    return;
  }

  // Read-only and fail-open: an unreadable topology adds no line and never blocks the start.
  const workspaceRoot = antigravityRepositoryRoot(input);
  let agyStartHint = null;
  try {
    agyStartHint = await observeAgyStartHint({ workspaceRoot, configRoot: resolve(homedir(), '.gemini'), loadedPluginRoot: PLUGIN_ROOT });
  } catch {
    agyStartHint = null;
  }
  const skillPath = join(PLUGIN_ROOT, 'skills', 'pipeline-start', 'SKILL.md');
  process.stdout.write(JSON.stringify({
    injectSteps: [
      {
        ephemeralMessage: agyStartHookMessage(`${decision.context}\nModel-role bootstrap: use this session's native hook ID ${sessionId} with the installed model-role-bootstrap.mjs --repo-root ${workspaceRoot} --runner antigravity --host-session-id ${sessionId} option. This ID is an ephemeral session locator, not approval or provider attestation.\nBootstrap skill read target: read_file ${skillPath}`, agyStartHint)
      }
    ]
  }) + '\n');
}

if (isGovernanceHookEntry(import.meta.url)) await main();
