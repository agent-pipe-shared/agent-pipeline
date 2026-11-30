// SPDX-License-Identifier: SUL-1.0
/** Preview-only, exact-path Git commands for legacy non-host Goldfish returns.
 *
 * Single-line rule (toil T29): every step's copyCommand is ONE line. The Bash guard refuses newlines in
 * commands, so a multi-line `CMD=...`/`eval` copy script is never admitted. posix is the step's own argv-exact
 * `command`; powershell is `& git` plus single-quoted argv words. maxColumns stays informational only. */
import { boundedCopySafeCommand } from "./copy-safe-command.mjs";
import { commitTypeFindings, finishedCommitMessageFindings } from "./commit-message-policy.mjs";
import { isSafeTaskId, normalizeDispatchRecordPath } from "./dispatch-record.mjs";

export const GOLDFISH_COMMIT_COMMAND_FLOW_SCHEMA = "pipeline.goldfish-commit-command-flow.v1";
const TYPES = new Set(["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"]);
const SCOPE = /^[a-z][a-z0-9-]{0,39}$/u;
/** AC-185 clause C: machine-readable index.lock contract carried by each rendered step (render-only; never executed here). */
const ON_INDEX_LOCK = Object.freeze({ retries: 1, then: "stop-and-report" });
const fail = (code) => ({ ok: false, code, steps: [] });

function oneLine(value, maxBytes) {
  return typeof value === "string" && value.trim() === value && value.length > 0
    && Buffer.byteLength(value, "utf8") <= maxBytes && !/[\0\r\n]/u.test(value);
}

const psQuote = (word) => `'${word.replaceAll("'", "''")}'`;
function singleLine(step, argv) {
  return { ...step, copyCommand: { ...step.copyCommand, posix: step.command,
    powershell: `& git ${argv.map(psQuote).join(" ")}` } };
}

/** No Git invocation and no authority grant. The caller executes each step separately. */
export function createGoldfishCommitCommandFlow({ taskId, type, scope, summary,
  bodyParagraphs, paths } = {}) {
  if (!isSafeTaskId(taskId) || taskId.length > 96 || !TYPES.has(type)
    || !SCOPE.test(scope ?? "") || !oneLine(summary, 120)
    || !Array.isArray(bodyParagraphs) || bodyParagraphs.length < 1 || bodyParagraphs.length > 4
    || !bodyParagraphs.every((part) => oneLine(part, 1000))
    || !Array.isArray(paths) || paths.length < 1 || paths.length > 64) return fail("GF-COMMAND-INPUT");
  let normalized;
  try { normalized = paths.map((path) => normalizeDispatchRecordPath(path, "commit path")); }
  catch { return fail("GF-COMMAND-PATH"); }
  if (normalized.join("\0") !== [...new Set(normalized)].sort().join("\0")) return fail("GF-COMMAND-PATH-ORDER");
  const subject = `${type}(${scope}): ${summary}`;
  const trailers = `Dispatch: ${taskId} (goldfish)\nAI-Assisted: true`;
  const message = `${subject}\n\n${bodyParagraphs.join("\n\n")}\n\n${trailers}\n`;
  const policy = finishedCommitMessageFindings(message, { requireMarker: true, requireDispatch: true });
  if (commitTypeFindings(subject).findings.length > 0 || policy.findings.length > 0) {
    return fail("GF-COMMAND-MESSAGE");
  }
  // K-32: a path with `[ ]` would be a glob for git; --literal-pathspecs stages and commits exactly the named files.
  const literal = normalized.some((path) => /[[\]]/u.test(path)) ? ["--literal-pathspecs"] : [];
  const stageArgv = [...literal, "add", "--", ...normalized];
  // Ruling 150: the message-file route. After the working cap guard-dispatch-budget admits a closing `git commit` only
  // without a parenthesis, and the Goldfish trailer `Dispatch: <id> (goldfish)` has one (guard-push itself admits a quoted
  // parenthesised trailer in one plain printable-ASCII commit), so the
  // producer names the file (the agent writes it with its Write tool) and the commit step reads it with -F.
  const messagePath = `scratch/commit-msg/${taskId}.txt`;
  const commitArgv = [...literal, "commit", "-F", messagePath, "--", ...normalized];
  const stage = singleLine(boundedCopySafeCommand({ executable: "git", argv: stageArgv, forceCopyCommand: true }), stageArgv);
  const commit = singleLine(boundedCopySafeCommand({ executable: "git", argv: commitArgv, forceCopyCommand: true }), commitArgv);
  return { ok: true, schema: GOLDFISH_COMMIT_COMMAND_FLOW_SCHEMA,
    code: "GF-COMMAND-PREVIEW-ONLY", taskId, paths: normalized,
    message, messagePath,
    // C68 D5 (X8): the trailer set the policy accepted for this message, so the agent sees the checked result instead of meeting GIT-03-DISPATCH-MISSING at the commit.
    messageCheck: { findings: policy.findings, trailers: policy.trailers.map(({ key, value }) => ({ key, value })) },
    steps: [{ kind: "stage-exact-paths", ...stage, onIndexLock: { ...ON_INDEX_LOCK } },
      { kind: "commit-exact-paths", ...commit, onIndexLock: { ...ON_INDEX_LOCK } }],
    disclaimer: "Write `message` to `messagePath` with the Write tool first (this preview never writes it), then use each step's POSIX or PowerShell copyCommand for that shell, separately from the same repository root after reviewing the exact paths. The command field is POSIX only. This preview does not attest dispatch identity, stage files, commit, bypass hooks, or publish a dispatch record. A step refused because .git/index.lock exists gets exactly one retry with the identical step; if it persists, stop and report, and never delete the lock file yourself. When it persists and no git process runs, the report names the lock path and states that no git process holds it." };
}
