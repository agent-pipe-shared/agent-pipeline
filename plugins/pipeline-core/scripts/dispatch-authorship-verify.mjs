#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Verify that a commit's authorship trailer BINDS to the dispatch record it names.
 *
 * WHY THIS EXISTS. Authorship of a production diff is supposed to be provable from
 * two artifacts: the `Dispatch: <TASK_ID> (goldfish)` commit trailer and the record
 * under `evidence/`. Three independent Critic rounds against the 0.5.4 candidate found
 * that the pair does not hold, in five shapes (backlog item
 * `2026-08-09-the-dispatch-record-does-not-bind-to-the-commit-it-vouches-for.md`).
 * The check that existed looked for the PRESENCE of a trailer. Every one of those
 * failures is about CORRESPONDENCE, and presence is the one property that carries no
 * information: a trailer costs one line and is written by the party being vouched for.
 *
 * This script checks correspondence. It is a standalone diagnostic — deliberately NOT
 * wired into `harness/scripts/verify.mjs` (TP-3) — so it can be run at close, in CI, or
 * by a Critic against a review set, without changing any gate's strength today.
 *
 * THE THREE DIMENSIONS, in decreasing order of evidential strength:
 *
 *   1. SHA binding (exact). If the record carries a `commit` field, it must prefix-match
 *      the commit under test. This is the only dimension that is proof rather than
 *      inference, and it is what catches a record naming a different commit entirely.
 *   2. Outcome terminality (exact). A record still at `in-progress` vouches for nothing.
 *      Terminality is decided by a DENYLIST, not an allowlist: the observed corpus already
 *      says `completed`, `success`, `done`, `completed-with-open-items`,
 *      `completed-by-elephant-finish` and `stopped-tool-budget`, and an allowlist would
 *      misclassify every new word someone reasonably invents.
 *   3. Path coverage (heuristic, and honestly the weakest). See LIMITS below.
 *   4. Recorded model vs. agent definition (NVA-BL-78, `lib/agent-model-registry.mjs`). Silent
 *      when the record predates the `agentType` convention (see LIMITS); where `agentType` IS
 *      declared, the record's `model`/`effort` are checked against that agent's own definition
 *      file rather than trusted as hand-typed text. A disagreement downgrades a would-be PASS
 *      to FAIL. A record's own `modelOverride` is never authorization: without a separate
 *      trusted receipt it is UNVERIFIABLE, for both historical and v2 records.
 *   5. V3 contract and exact commit binding. V2 remains readable historical evidence, but
 *      it is explicitly nonbinding for a newly verified delivery and cannot mint PASS.
 *
 * A FIFTH, STRONGER FORM (Direction 3 Option B of the same item): `Dispatch:
 * <generator-script-path> (elephant-generated)`, e.g. `Dispatch:
 * harness/scripts/generate-agent-obligations.mjs (elephant-generated)`. Unlike every other
 * form above, this one is MECHANICAL PROOF rather than a self-reported heuristic: the id
 * must be on the closed `ELEPHANT_GENERATOR_ALLOWLIST`, the commit's changed paths must all
 * be covered by that entry's declared output path, and the named script is actually
 * RE-RUN — in an isolated checkout of the commit's PARENT tree, never the live working
 * tree (`runGeneratorInIsolatedParentTree`) — with its stdout asserted byte-identical to
 * what the commit changed the output path to. A mismatch is FAIL, never a silent PASS.
 *
 * THE FOUR VERDICTS.
 *
 *   PASS          the trailer resolves to a terminal record that does not contradict the
 *                 commit, the commit DECLARES itself Elephant-direct in the sanctioned
 *                 `stage-0 (elephant)` or `design (elephant)` form AND stays inside the size bound below, or the
 *                 commit DECLARES `<allowlisted-script> (elephant-generated)` and re-running
 *                 that script against the parent tree reproduces the changed output exactly.
 *   FAIL          the trailer names a record that is absent, unfinished, or contradicts
 *                 the commit.
 *   UNVERIFIABLE  the evidence does not decide. Notably: a commit carrying NO `Dispatch:`
 *                 trailer at all. That is reported as `elephant-direct-undeclared` and it
 *                 is never a PASS — blessing silence would re-bless failure shape 1 of the
 *                 item (absent trailer on the two largest production diffs in the review
 *                 set) and weaken the fail-closed boundary Direction point 4 protects.
 *                 Declaring costs one line and earns a PASS; staying silent does not.
 *
 * LIMITS — what this script does NOT establish, stated plainly rather than implied away:
 *
 *   - PATH COVERAGE IS A HEURISTIC OVER PROSE. Records are heterogeneous. Some carry
 *     `report.changedFiles`; in others `report` is a bare string with no machine-readable
 *     path field at all. Where no structured path list exists the verdict is UNVERIFIABLE,
 *     never PASS — the script does not scrape free prose for path-like tokens and then
 *     call the result evidence.
 *   - IT DOES NOT DETECT A SEMANTIC CONTRADICTION. Failure shape 2 of the item — a record
 *     reading `stopped-tool-budget` and naming work it did not reach, while the commit
 *     performs exactly that work — passes dimension 2 here, because `stopped-tool-budget`
 *     IS terminal. Reading a record's prose against a diff's meaning is a Critic's job.
 *   - THE EVIDENCE REMAINS SELF-REPORTED. Both artifacts are written by the party being
 *     vouched for. This script raises the cost of an inconsistent story; it does not make
 *     the story externally observed.
 *   - ABSENT A `commit` FIELD, A LEGACY RECORD HAS NO SHA BINDING. Most existing records predate
 *     the convention, so dimension 1 is frequently silent rather than satisfied. V2 records
 *     cannot use this compatibility path: terminal v2 evidence requires exact full-SHA binding.
 *   - THE EVIDENCE IS READ FROM THE WORKING TREE, NEVER FROM THE COMMIT'S OWN GIT TREE.
 *     Records are resolved under `DEFAULT_EVIDENCE_DIR` in the CURRENT working tree, and
 *     `evidence/` is gitignored. A PASS is therefore a statement about this checkout at this
 *     moment, not a property of the commit: a second party who checks the same commit out
 *     fresh has no `evidence/` directory and gets `record-missing` for every commit that
 *     passed here. Nothing in this script makes the verdict reproducible by a third party.
 *   - THE ELEPHANT-DIRECT CHECK IS THIN, AND ITS SIZE BOUND IS THIS SCRIPT'S OWN CONVENTION.
 *     A `stage-0 (elephant)` or `design (elephant)` commit has no record to bind, so exactly two things are
 *     checked: that the id IS a sanctioned one, `stage-0` or `design` (any other id under role `elephant`
 *     is UNVERIFIABLE, not a PASS), and that the diff touches at most
 *     `ELEPHANT_STAGE0_MAX_PATHS` files as a coarse stand-in for "small". The stage-0 fast
 *     path is described only qualitatively in the obligations text ("small, disclosed,
 *     judgment-light"); no source names a number, so the bound is chosen here and stated
 *     rather than derived. "Disclosed" and "judgment-light" are not mechanically checked at
 *     all — an in-bounds Elephant PASS asserts the declaration is well-formed and small,
 *     nothing more.
 *
 * EXIT CODES: 0 = every commit PASS. 1 = at least one FAIL. 2 = at least one UNVERIFIABLE
 * and no FAIL (with `--strict`, 2 is folded into 1); an orchestrator-attested delivery (land-wave) is informational and exits 0 unless `--strict`. 3 = usage/environment error.
 *
 * Usage:
 *   node plugins/pipeline-core/scripts/dispatch-authorship-verify.mjs <sha> [<sha> ...]
 *   node plugins/pipeline-core/scripts/dispatch-authorship-verify.mjs --range main..HEAD
 *   node plugins/pipeline-core/scripts/dispatch-authorship-verify.mjs --json <sha>
 *   node plugins/pipeline-core/scripts/dispatch-authorship-verify.mjs --strict <sha>
 */
import { execFileSync } from "node:child_process";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { NON_TERMINAL_OUTCOMES, SAFE_TASK_ID, coveringPath, declaredCommits, declaredOrchestratorPaths, declaredPaths, isNonEmptyValue, isSafeTaskId, isTerminalOutcome, missingBriefingFields } from "../lib/dispatch-record.mjs";
import { VERDICT, verifyCommit, gitDeps } from "../lib/dispatch-authorship-verify-core.mjs";
export {
  NON_TERMINAL_OUTCOMES, SAFE_TASK_ID, coveringPath, declaredCommits, declaredOrchestratorPaths,
  declaredPaths, isNonEmptyValue, isSafeTaskId, isTerminalOutcome, missingBriefingFields,
};
export {
  DEFAULT_EVIDENCE_DIR,
  VERDICT,
  ELEPHANT_STAGE0_ID,
  ELEPHANT_STAGE0_MAX_PATHS,
  CHECKPOINT_ALLOWLIST,
  isCheckpointPath,
  ELEPHANT_GENERATOR_ALLOWLIST,
  runGeneratorInIsolatedParentTree,
  parseTrailerBlock,
  parseDispatchTrailer,
  shasBind,
  verifyCommit,
  gitDeps,
  readRecordFile
} from "../lib/dispatch-authorship-verify-core.mjs";

export function exitCodeFor(results, { strict = false } = {}) {
  if (results.some((entry) => entry.verdict === VERDICT.fail)) return 1;
  // C72 W1-D (C40): an orchestrator-attested delivery (the land-wave route) is informational: it never fails a command unless --strict asks for every unverifiable to count.
  if (results.some((entry) => entry.verdict === VERDICT.unverifiable && (strict || entry.informational !== true))) return strict ? 1 : 2;
  return 0;
}

export function formatLine(entry) {
  return `${entry.verdict.padEnd(12)} ${String(entry.sha).slice(0, 12).padEnd(12)} ${entry.classification}${entry.informational === true ? " (informational)" : ""}: ${entry.reason}`;
}

function main(argv) {
  const strict = argv.includes("--strict");
  const json = argv.includes("--json");
  // The project to check: --root <project>, else the git top level of the working directory.
  // Never the plugin's own install path (REPO_ROOT), which is only where the plugin reads its own files.
  let root = null;
  const rootAt = argv.indexOf("--root");
  if (rootAt !== -1) {
    root = argv[rootAt + 1];
    if (!root || root.startsWith("--")) {
      process.stderr.write("--root needs a project directory, e.g. --root <project>\n");
      return 3;
    }
  } else {
    try {
      root = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      // Outside a repository a call with nothing to check (for example --help) still answers with the usage line, never with the repository refusal.
      const hasRevisionInput = argv.some((arg) => !arg.startsWith("--"));
      process.stderr.write(hasRevisionInput || argv.includes("--range")
        ? "not inside a git repository: run from the project or pass --root <project>\n"
        : "usage: dispatch-authorship-verify.mjs [--strict] [--json] [--root <project>] <sha>... | --range <a>..<b>\n");
      return 3;
    }
  }
  const deps = gitDeps({ repoRoot: root });
  const revisions = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root") {
      i += 1;
      continue;
    }
    if (argv[i] === "--range") {
      const range = argv[i + 1];
      i += 1;
      if (!range) {
        process.stderr.write("--range needs a revision range\n");
        return 3;
      }
      const listed = execFileSync("git", ["rev-list", range], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
      revisions.push(...listed);
      continue;
    }
    if (argv[i].startsWith("--")) continue;
    revisions.push(argv[i]);
  }
  if (revisions.length === 0) {
    process.stderr.write("usage: dispatch-authorship-verify.mjs [--strict] [--json] [--root <project>] <sha>... | --range <a>..<b>\n");
    return 3;
  }
  const results = revisions.map((sha) => verifyCommit(sha, deps));
  if (json) process.stdout.write(`${JSON.stringify({ schema: "pipeline.dispatch-authorship.v1", results }, null, 2)}\n`);
  else for (const entry of results) process.stdout.write(`${formatLine(entry)}\n`);
  return exitCodeFor(results, { strict });
}

if (isDirectInvocation(import.meta.url)) process.exit(main(process.argv.slice(2)));
