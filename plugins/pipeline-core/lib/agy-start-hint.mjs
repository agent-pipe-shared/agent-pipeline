// SPDX-License-Identifier: SUL-1.0
// Read-only start hint: reports whether the workspace is Pipeline-governed and what agy has loaded.
// Writes nothing (no lock, no state, no registration).
import { existsSync, lstatSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { observeAntigravityLoadedTopology } from './antigravity-plugin-topology.mjs';
import { resolveGitCommonDir } from './guard-dispatch-budget-core.mjs';

/**
 * C72b O1 (B2): the one refresh that brings an Antigravity runner view that differs from the installed plugin (topology `refresh-required`) up to date, named as data. Only a known loaded kind
 * (the managed copy or the source itself, never `unknown`) and an absolute installed source root; the hint stays read-only: it names the command, it never runs it
 * (`--refresh --yes` replaces the marketplace copy), and the preflight prints it.
 */
function refreshActionFor(loaded) {
  const source = loaded?.sourcePluginRoot;
  if (loaded?.status !== 'refresh-required' || loaded.loadedKind === 'unknown' || typeof loaded.loadedKind !== 'string'
    || typeof source !== 'string' || !isAbsolute(source)) return null;
  return { kind: 'command', executable: process.execPath, argv: [join(source, 'install-agy.mjs'), '--refresh', '--yes'], mutation: true, requiresConfirmation: true };
}

/**
 * C72b R5: the one sentence both start surfaces (the hook message and the preflight stderr line) print for a start hint that names the refresh command; the single text source.
 * Empty for any hint without a well-formed command (never a guess).
 */
export function agyRefreshSentence(hint) {
  const refresh = hint?.refresh;
  if (typeof refresh?.executable !== 'string' || !Array.isArray(refresh.argv) || refresh.argv.length === 0
    || !refresh.argv.every((part) => typeof part === 'string')) return '';
  const word = (part) => (/^[A-Za-z0-9_./:@%+=,-]+$/u.test(part) ? part : `"${part}"`);
  return `Antigravity runner view differs from the installed plugin; run this once, then restart Agy: ${[refresh.executable, ...refresh.argv].map(word).join(' ')}`;
}

export async function observeAgyStartHint({ workspaceRoot, configRoot, loadedPluginRoot, observeLoaded = observeAntigravityLoadedTopology } = {}) {
  // In a Git worktree `.git` is a pointer file: the private state lives under the Git common directory (C68 S1).
  const dotGit = join(workspaceRoot, '.git');
  const gitDir = lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() ? (resolveGitCommonDir(workspaceRoot) ?? dotGit) : dotGit;
  const governed = ['project/pipeline.json', 'pipeline.user.yaml'].some((rel) => existsSync(join(workspaceRoot, rel))) || existsSync(join(gitDir, 'agent-pipeline'));
  const loaded = observeLoaded({ loadedPluginRoot, configRoot, workspaceRoot });
  const refresh = governed ? refreshActionFor(loaded) : null;
  return { governed, loaded, ...(refresh === null ? {} : { refresh }) };
}
