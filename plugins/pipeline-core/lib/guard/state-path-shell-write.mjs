// SPDX-License-Identifier: SUL-1.0
// C75 AA (AC-264, Claude 070_15 V1): a shell command that writes, creates, truncates, moves onto, copies onto, links onto or deletes a lifecycle State path is refused like the write tool's.
// The write tool was always refused (evaluate.mjs, protectedStateWriterOnly); a `touch .claude/pipeline-state.json` was admitted, left an empty legacy State beside the neutral one, and locked the
// project. The write targets come from the ONE shared extraction the test-path and dev-plan shell lanes use (extractShellWriteTargets, plus the PowerShell cmdlet classifier), so every
// shape those lanes know (redirects, touch, cp, mv, ln, tee, rm, truncate, sed -i, git verbs that rewrite the tree, PowerShell write cmdlets) is covered here too. One exception: the repair of an
// EMPTY legacy State file, `rm .claude/pipeline-state.json`, which is the only new admission.
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { classifyPowerShellCmdlets, powerShellPathWord } from "../guard-command-grammar-core.mjs";
import { extractShellWriteTargets } from "../protected-test-paths.mjs";
import { LEGACY_STATE, NEUTRAL_STATE, LEGACY_STATE_BLANK_REPAIR_COMMAND, isBlankLegacyState } from "../project-authority-read.mjs";
import { simpleWords } from "./shell-grammar.mjs";

export { LEGACY_STATE_BLANK_REPAIR_COMMAND, isBlankLegacyState };

// The physical form of a path that may not exist yet: the nearest existing ancestor resolved through the file system, the rest appended. A symlink in the way cannot hide the State file.
function canonical(path, depth = 0) {
  try { return realpathSync(path); } catch {
    const parent = dirname(path);
    if (parent === path || depth > 64) return path;
    return join(canonical(parent, depth + 1), basename(path));
  }
}
const fold = (path) => (process.platform === "win32" ? path.toLowerCase() : path);

function statePathNamed(candidate, root, windowsSpelling) {
  if (typeof candidate !== "string" || candidate === "" || candidate.includes("\0")) return null;
  const spelled = windowsSpelling ? powerShellPathWord(candidate, root) : resolve(root, candidate);
  if (spelled === null) return null;
  const physical = fold(canonical(spelled));
  for (const state of [LEGACY_STATE, NEUTRAL_STATE]) {
    const target = join(root, state);
    if (fold(resolve(target)) === fold(resolve(spelled)) || fold(canonical(target)) === physical) return state;
  }
  return null;
}

/** True for exactly `rm .claude/pipeline-state.json` or `rm -f .claude/pipeline-state.json` while that file is 0 bytes or only whitespace. Nothing else, and never the neutral State. */
export function isEmptyLegacyStateRemoval(command, root) {
  try {
    const words = simpleWords(command, root);
    if (!words || words[0] !== "rm" || !(words.length === 2 || (words.length === 3 && words[1] === "-f"))) return false;
    return resolve(root, words.at(-1)) === join(root, LEGACY_STATE) && isBlankLegacyState(root);
  } catch { return false; }
}

/** `{ path, candidate }` for the first write target of the command that is a lifecycle State path, else null. */
export function stateShellWriteHit(command, root, toolName = "Bash") {
  if (typeof command !== "string" || command.trim() === "") return null;
  if (isEmptyLegacyStateRemoval(command, root)) return null;
  const windows = toolName === "PowerShell";
  let targets = [];
  try { targets = extractShellWriteTargets({ command, root, toolName }); } catch { targets = []; }
  const cmdlets = classifyPowerShellCmdlets(command, root).filter((hit) => hit.kind === "write");
  for (const target of targets) {
    // The classifier below names the exact destination of a cmdlet (Copy-Item: its destination only), so a read of the State through one is not a write.
    if (target.lane === "powershell-write-cmdlet" && cmdlets.length > 0) continue;
    const state = statePathNamed(target.candidate, root, windows && target.lane !== "unparsed-command");
    if (state !== null) return { path: state, candidate: target.candidate };
  }
  for (const cmdlet of cmdlets) {
    for (const candidate of cmdlet.targets) {
      const state = statePathNamed(candidate, root, true);
      if (state !== null) return { path: state, candidate };
    }
  }
  return null;
}
