// SPDX-License-Identifier: SUL-1.0
// Read-only start hint: reports whether the workspace is Pipeline-governed and what agy has loaded.
// Writes nothing (no lock, no state, no registration).
import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { observeAntigravityLoadedTopology } from './antigravity-plugin-topology.mjs';
import { resolveGitCommonDir } from './guard-dispatch-budget-core.mjs';

export async function observeAgyStartHint({ workspaceRoot, configRoot, loadedPluginRoot } = {}) {
  // In a Git worktree `.git` is a pointer file: the private state lives under the Git common directory (C68 S1).
  const dotGit = join(workspaceRoot, '.git');
  const gitDir = lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() ? (resolveGitCommonDir(workspaceRoot) ?? dotGit) : dotGit;
  const governed = ['project/pipeline.json', 'pipeline.user.yaml'].some((rel) => existsSync(join(workspaceRoot, rel))) || existsSync(join(gitDir, 'agent-pipeline'));
  const loaded = observeAntigravityLoadedTopology({ loadedPluginRoot, configRoot, workspaceRoot });
  return { governed, loaded };
}
