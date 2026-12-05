// SPDX-License-Identifier: SUL-1.0

/**
 * C75 X (PO tile 2026-12-03; Codex greenfield: two tool results carried EPERM and the sealing step had to run again over the host).
 *
 * Before the onboarding presents its first form to the PO, one probe checks that the folders the installation will write are writable: the
 * project's `.git` (index, objects, refs), the Pipeline's private state folder under `.git/agent-pipeline` (the registry lives there),
 * the state folder `project/` and `scratch/`. The probe creates one file named `.pipeline-write-probe-*` in each folder and removes it at
 * once; it writes nothing else. A refusal with EPERM, EACCES or EROFS is a typed stop that names the cause per path and the repair for
 * the runner, so no answer the PO gives afterwards is lost to a later EPERM. Every other error (a missing folder, a full disk) adds
 * nothing: the probe only reports what it can judge. An all-writable probe returns no cause and prints nothing.
 *
 * Two deliberate limits. The registry folder `.git/agent-pipeline/session-authority` is not probed itself: the registry rejects an unknown
 * entry there and a concurrent reader could see the probe file; its parent `.git/agent-pipeline` is the Pipeline's own state folder. And a
 * host-managed repository keeps `.git` reserved for the host by design (it is read-only on purpose), so only `project/` and `scratch/` are probed there.
 */
import { randomBytes } from "node:crypto";
import { statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const WRITE_PROBE_PREFIX = ".pipeline-write-probe-";
export const WRITABILITY_OUTCOME = "writability-required";
const REFUSED_CODES = new Set(["EPERM", "EACCES", "EROFS"]);
const MEANING = Object.freeze({
  EROFS: "the file system is read-only here (a read-only mount, or the runner's read-only view of this folder)",
  EACCES: "permission denied (the folder's mode or ownership, or the runner's own write permission)",
  EPERM: "the write is not permitted (the runner's sandbox or a file-system protection)",
});

function defaultWriteProbe(directory) {
  const file = join(directory, `${WRITE_PROBE_PREFIX}${process.pid}-${randomBytes(4).toString("hex")}`);
  try { writeFileSync(file, "", { flag: "wx", mode: 0o600 }); } finally { try { unlinkSync(file); } catch {} }
}

function directoryExists(path) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

function pathExists(path) {
  try { statSync(path); return true; } catch { return false; }
}

/** The folders to probe, in a fixed order, each once: `{ target, dir }`. A folder that does not exist yet is covered by the nearest one the run creates it in. */
export function writabilityTargets(root, { hostManaged = false, isDir = directoryExists, present = pathExists } = {}) {
  const list = [];
  const add = (target, dir) => { if (!list.some((entry) => entry.dir === dir)) list.push({ target, dir }); };
  const git = join(root, ".git");
  if (!hostManaged) {
    if (isDir(git)) {
      add("git", git);
      for (const part of ["objects", "refs"]) if (isDir(join(git, part))) add(`git-${part}`, join(git, part));
      if (isDir(join(git, "agent-pipeline"))) add("registry", join(git, "agent-pipeline"));
    } else if (!present(git)) {
      add("git", root);
    }
  }
  if (isDir(join(root, "project"))) add("state", join(root, "project"));
  add("scratch", isDir(join(root, "scratch")) ? join(root, "scratch") : root);
  return list;
}

/** The refusals the probe finds: `[{ target, path (repository-relative), cause, meaning }]`, empty when everything is writable. Never throws. */
export function probeOnboardingWritability({ root, hostManaged = false, writeProbe = defaultWriteProbe, isDir, present } = {}) {
  const causes = [];
  for (const { target, dir } of writabilityTargets(root, { hostManaged, isDir, present })) {
    try { writeProbe(dir); } catch (error) {
      const cause = error?.code;
      if (REFUSED_CODES.has(cause)) causes.push({ target, path: relative(root, dir).split(sep).join("/") || ".", cause, meaning: MEANING[cause] });
    }
  }
  return causes;
}

const REPAIR = Object.freeze({
  codex: "Rerun this same command escalated, outside the Codex sandbox, from its first call (the onboarding consent covers the Pipeline's own scripts); a read-only view of these folders is the sandbox's, and the escalated run repairs it. Do not retry inside the sandbox.",
  claude: "Give Claude Code write permission for the listed paths (add the project folder to the session's permitted write locations, or fix the folder's file mode or ownership), then rerun the same command.",
  antigravity: "Give the Antigravity workspace write permission for the listed paths (the workspace permission, or fix the folder's file mode or ownership), then rerun the same command.",
});
const REPAIR_GENERIC = "Make the listed paths writable for the user that runs the onboarding (file mode, ownership or the runner's permission), then rerun the same command.";

/**
 * The one typed stop, shaped like the driver's other stops. It takes the place of the first question: `core` is the driver result that would have
 * presented the form (its steps are kept, its asks are not), and `retryArgv` is the exact command to run again (Codex gets it as the host-boundary action).
 */
export function writabilityStop({ core, causes, root, runner = null, schema, retryArgv = null }) {
  return {
    schema, runner, root, outcome: WRITABILITY_OUTCOME, stepCap: core.stepCap, stepsExecuted: core.stepsExecuted, steps: core.steps,
    writability: {
      causes,
      repair: REPAIR[runner] ?? REPAIR_GENERIC,
      guidance: "No question has been asked yet: repair the listed paths first, then rerun the same command. The answers the PO gives after this are not lost to a later EPERM.",
      ...(runner === "codex" && Array.isArray(retryArgv)
        ? { retryAction: { kind: "command", executable: process.execPath, argv: retryArgv, mutation: false, requiresConfirmation: false, executionBoundary: "host", expected: { schema } } }
        : {}),
    },
    final: null,
  };
}
