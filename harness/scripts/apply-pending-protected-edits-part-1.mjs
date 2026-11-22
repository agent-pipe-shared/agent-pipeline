// SPDX-License-Identifier: SUL-1.0
// Guard module "apply-pending-protected-edits-part-1" (layer 0), split out of apply-pending-protected-edits.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const VERIFY_PATH = join(REPO_ROOT, "harness", "scripts", "verify.mjs");

export const GATE_STRENGTH_PATH = join(REPO_ROOT, "plugins", "pipeline-core", "hooks", "guard-gate-strength.test.mjs");

export const ENTRYPOINT_PATH = join(REPO_ROOT, "plugins", "pipeline-core", "lib", "entrypoint.test.mjs");

export const GUARD_GIT_TEST_PATH = join(REPO_ROOT, "plugins", "pipeline-core", "hooks", "guard-git.test.mjs");

export const PIPELINE_STATE_TEST_PATH = join(REPO_ROOT, "harness", "scripts", "pipeline-state.test.mjs");

export const PIPELINE_STATE_PLUGIN_TEST_PATH = join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "pipeline-state.test.mjs");

/* ------------------------------------------------------------------ helpers */

export function rel(absolute) {
  return relative(REPO_ROOT, absolute).split("\\").join("/");
}

/** Replace `anchor` with `replacement`, refusing unless the anchor occurs exactly once. */
export function anchoredReplace(source, anchor, replacement, label) {
  const first = source.indexOf(anchor);
  if (first === -1) throw new Error(`anchor not found (${label}): the file does not contain the expected text. Nothing was written.`);
  if (source.indexOf(anchor, first + anchor.length) !== -1) {
    throw new Error(`anchor is ambiguous (${label}): the expected text occurs more than once. Nothing was written.`);
  }
  return source.slice(0, first) + replacement + source.slice(first + anchor.length);
}

/** Replace one uniquely delimited block while retaining its end marker. */
export function anchoredBlockReplace(source, startAnchor, endAnchor, replacement, label) {
  const start = source.indexOf(startAnchor);
  if (start === -1 || source.indexOf(startAnchor, start + startAnchor.length) !== -1) {
    throw new Error(`block start is missing or ambiguous (${label}). Nothing was written.`);
  }
  const end = source.indexOf(endAnchor, start + startAnchor.length);
  if (end === -1 || source.indexOf(endAnchor, end + endAnchor.length) !== -1) {
    throw new Error(`block end is missing or ambiguous (${label}). Nothing was written.`);
  }
  return source.slice(0, start) + replacement + source.slice(end);
}

/**
 * One failing-suite entry, WITH the suite's own output.
 *
 * This used to report only `exited <code>`. That made a refusal correct and
 * unactionable at the same time: the step reverts the protected file (right),
 * and the operator is told a suite failed without being told anything a person
 * could act on (wrong). It cost two live operator rounds on 2026-08-28, where
 * `onboarding-init-tests` failed twice under the applier and passed every time
 * it was run by hand -- a difference nobody could diagnose, because the one run
 * that reproduced it was also the one run that discarded its evidence.
 *
 * The tail rather than the head: node's test reporter prints the failure list
 * and the counts at the end, so the last bytes are the ones that say what broke.
 */
export function suiteFailureEntry(entry, suite) {
  const line = `  - ${entry.name} (${rel(entry.file)}) exited ${suite.code}`;
  const output = String(suite.output ?? "").trimEnd();
  if (output === "") return `${line}\n      (the suite produced no output)`;
  const tail = output.length > SUITE_FAILURE_OUTPUT_MAX
    ? `...\n${output.slice(-SUITE_FAILURE_OUTPUT_MAX)}`
    : output;
  const indented = tail.split("\n").map((row) => `      ${row}`).join("\n");
  return `${line}\n${indented}`;
}

const SUITE_FAILURE_OUTPUT_MAX = 4000;

/**
 * The working tree as one comparable string, untracked files included. Step C uses
 * it to assert that running a suite changes nothing -- the property NVA-VERIFYPOLLUTE-1
 * violated.
 */
export function gitStatus() {
  const result = spawnSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], {
    cwd: REPO_ROOT, encoding: "utf8", shell: false,
  });
  if (result.status !== 0) throw new Error(`git status failed: ${result.stderr ?? ""}`);
  return result.stdout ?? "";
}

/**
 * Write `next` to `path`, run `verifier()`, and restore the original bytes if it
 * fails. The original is held in memory and restored on ANY failure, including
 * an exception thrown by the verifier itself.
 */
export function writeThenVerifyOrRevert(path, original, next, verifier) {
  writeFileSync(path, next, "utf8");
  let verdict;
  try {
    verdict = verifier();
  } catch (error) {
    writeFileSync(path, original, "utf8");
    throw new Error(`verification threw, original restored: ${error.message}`);
  }
  if (!verdict.ok) {
    writeFileSync(path, original, "utf8");
    throw new Error(`verification failed, original restored.\n${verdict.detail}`);
  }
  return verdict.detail;
}

/* ------------------------------------------------------- step A: verify.mjs */

// Each entry names the suite, the `verify.mjs` directory constant its path is
// built from, and the file itself. The directory constants are the ones
// verify.mjs already declares (repoRoot/hooksDir/libDir/pluginScriptsDir); this
// script does not introduce new ones.
export const VERIFY_REGISTRATIONS = [
  {
    // Guards the tool that wires the dispatch-budget hook. Its post-write
    // predicate was wrong once in a way none of its own nine preconditions
    // could catch (a raw substring search against JSON.stringify output, which
    // escapes the quotes the command contains): it reverted a correct write and
    // would have let a second run insert a duplicate registration.
    name: "wire-dispatch-budget-hook-tests",
    line: '  { name: "wire-dispatch-budget-hook-tests", file: join(repoRoot, "harness", "scripts", "wire-dispatch-budget-hook.test.mjs") },',
    file: join(REPO_ROOT, "harness", "scripts", "wire-dispatch-budget-hook.test.mjs"),
  },
  {
    name: "machine-plane-tests",
    line: '  { name: "machine-plane-tests", file: join(libDir, "machine-plane.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "lib", "machine-plane.test.mjs"),
  },
  {
    name: "consumer-safe-paths-tests",
    line: '  { name: "consumer-safe-paths-tests", file: join(repoRoot, "harness", "scripts", "check-consumer-safe-paths.test.mjs") },',
    file: join(REPO_ROOT, "harness", "scripts", "check-consumer-safe-paths.test.mjs"),
  },
  {
    name: "verify-evidence-producer-tests",
    line: '  { name: "verify-evidence-producer-tests", file: join(pluginScriptsDir, "verify-evidence-producer.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "verify-evidence-producer.test.mjs"),
  },
  {
    name: "lifecycle-recovery-contract-tests",
    line: '  { name: "lifecycle-recovery-contract-tests", file: join(hooksDir, "guard-lifecycle-recovery-contract.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "hooks", "guard-lifecycle-recovery-contract.test.mjs"),
  },
  {
    // NVA-CF-ITEM25EXTRACT: the module verify.mjs's own manual-check step now imports from.
    name: "manual-check-logic-tests",
    line: '  { name: "manual-check-logic-tests", file: join(repoRoot, "harness", "scripts", "manual-check-logic.test.mjs") },',
    file: join(REPO_ROOT, "harness", "scripts", "manual-check-logic.test.mjs"),
  },
  {
    name: "pipeline-state-inspection-contract-tests",
    line: '  { name: "pipeline-state-inspection-contract-tests", file: join(pluginScriptsDir, "pipeline-state-inspection-contract.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "pipeline-state-inspection-contract.test.mjs"),
  },
  {
    name: "project-reset-tests",
    line: '  { name: "project-reset-tests", file: join(pluginScriptsDir, "project-reset.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "project-reset.test.mjs"),
  },
  {
    name: "po-human-approval-tests",
    line: '  { name: "po-human-approval-tests", file: join(pluginScriptsDir, "po-human-approval.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "po-human-approval.test.mjs"),
  },
  // Added 2026-08-09. Both suites were written during GF-057, run green by the
  // Elephant, and listed in docs/pending-verify-registrations.md -- under a banner
  // that by then said nothing was pending. Registering them is the same human step
  // as the seven above, which is why they belong in this list rather than in a
  // second tool.
  {
    name: "repair-map-tests",
    line: '  { name: "repair-map-tests", file: join(pluginScriptsDir, "repair-map.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "repair-map.test.mjs"),
  },
  {
    name: "obligations-contract-tests",
    line: '  { name: "obligations-contract-tests", file: join(scriptDir, "generate-agent-obligations.test.mjs") },',
    file: join(REPO_ROOT, "harness", "scripts", "generate-agent-obligations.test.mjs"),
  },
  {
    name: "resume-hint-tests",
    line: '  { name: "resume-hint-tests", file: join(libDir, "resume-hint.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "lib", "resume-hint.test.mjs"),
  },
  // Added 2026-08-18 (backlog/items/2026-08-17-test-suites-use-host-tmp-instead-of-the-repos-own-scratch-convention.md).
  // Mirrors the already-registered `bootstrap-payload-budget-tests` shape: a
  // `lib/` module's own co-located test file, one entry, nothing else touched.
  // See docs/pending-verify-registrations.md for the full pending table.
  {
    name: "test-tmpdir-tests",
    line: '  { name: "test-tmpdir-tests", file: join(libDir, "test-tmpdir.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "lib", "test-tmpdir.test.mjs"),
  },
  {
    name: "test-tmpdir-budget-tests",
    line: '  { name: "test-tmpdir-budget-tests", file: join(libDir, "test-tmpdir-budget.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "lib", "test-tmpdir-budget.test.mjs"),
  },
  // Added 2026-08-27. The dispatch-budget guard was built and unit-tested this
  // block; `check-verify-suite-registration.mjs` reports it as the ONE remaining
  // unregistered suite in the repository. Registering the suite is independent of
  // wiring the guard itself into hooks.json (TP-4), which stays a separate step.
  {
    name: "guard-dispatch-budget-tests",
    line: '  { name: "guard-dispatch-budget-tests", file: join(hooksDir, "guard-dispatch-budget.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "hooks", "guard-dispatch-budget.test.mjs"),
  },
  // Added 2026-08-27 (NVA-AGYDRIFT-2). The within-v3 pipeline.user.yaml drift
  // detector (pipeline-user-v3-drift.mjs, inspectPipelineUserV3Drift) was
  // built and unit-tested this dispatch (7/7 green). Registering the suite
  // is independent of any other pending step.
  {
    name: "pipeline-user-v3-drift-tests",
    line: '  { name: "pipeline-user-v3-drift-tests", file: join(libDir, "pipeline-user-v3-drift.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "lib", "pipeline-user-v3-drift.test.mjs"),
  },
  // Added 2026-08-27 (NVA-AGYHOOKS-1). Pins the handler shape of all three
  // runner hook manifests (Claude, Codex, Antigravity) and confirms every
  // declared command references a hook script that exists on disk -- the
  // first suite to cover plugins/pipeline-core/hooks.json (the Antigravity
  // manifest) at all, closing the D-2 gap named in
  // scratch/ANALYSIS-agy-retro-2026-08-27.md. 12/12 green.
  {
    name: "hooks-manifest-shape-tests",
    line: '  { name: "hooks-manifest-shape-tests", file: join(hooksDir, "hooks-manifest-shape.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "hooks", "hooks-manifest-shape.test.mjs"),
  },
  // Added 2026-08-27 (NVA-PREPUSH-1). Covers the git-level pre-push hook installer
  // (plugins/pipeline-core/scripts/pre-push-hook-install.mjs) that mirrors guard-
  // push.mjs's evidence/approval gate at the git hook layer, so it still applies when
  // the plugin hook layer itself has failed to load. 25/25 green.
  {
    name: "pre-push-hook-install-tests",
    line: '  { name: "pre-push-hook-install-tests", file: join(pluginScriptsDir, "pre-push-hook-install.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "pre-push-hook-install.test.mjs"),
  },
  // Added 2026-08-30 (NVA-GF-VERIFY-REG-BUNDLE-1). These two green suites
  // cover the first-anchor bootstrap boundary and onboarding from an unborn
  // HEAD. Keeping both in step A makes one attended `--only=verify` action
  // register, run, and roll back the complete pending pair atomically.
  {
    name: "pre-commit-hook-install-trust-anchor-bootstrap-tests",
    line: '  { name: "pre-commit-hook-install-trust-anchor-bootstrap-tests", file: join(pluginScriptsDir, "pre-commit-hook-install.trust-anchor-bootstrap.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "pre-commit-hook-install.trust-anchor-bootstrap.test.mjs"),
  },
  {
    name: "project-onboarding-v3-unborn-head-tests",
    line: '  { name: "project-onboarding-v3-unborn-head-tests", file: join(pluginScriptsDir, "project-onboarding-v3-unborn-head.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "project-onboarding-v3-unborn-head.test.mjs"),
  },
];

// The terminator moves every time a batch is registered, so this constant is
// re-pointed with each batch rather than left to fail as a stale anchor. It failed
// exactly that way after the 2026-08-08 batch: `nova-verify-journal-tests` was no
// longer the last entry, and the next operator run would have aborted on a missing
// anchor -- correctly, but with the tool unusable until someone noticed. Re-pointed
// again 2026-08-18: `reference-path-check` was no longer the last entry either (the
// 2026-08-09 resume-hint batch landed after it, per docs/pending-verify-registrations.md);
// confirmed against the real, current `harness/scripts/verify.mjs` before this edit.
// Re-pointed again 2026-08-27: the 2026-08-18 test-tmpdir batch and the
// `pipeline-start-preflight-antigravity-hard-enforcement-tests` entry (commit
// ab347a74) both landed after `resume-hint-tests`, so the previous anchor was
// stale and the next operator run would have aborted on a missing anchor --
// correctly, but with the tool unusable. Confirmed against the real, current
// `harness/scripts/verify.mjs` (its TEST_SUITES terminator) before this edit.
// Re-pointed for the LAST time 2026-08-27. The four comment paragraphs above
// are the whole argument against a hardcoded anchor: it named whichever suite
// happened to be last, so every successful run of this very script moved the
// terminator and left the anchor stale, and the next run aborted on a missing
// anchor -- correctly, but with the tool unusable until a human re-pointed it.
// It went stale three times. The terminator is now DERIVED from the array's
// own bounds, which no insertion can move: locate the sole `const TEST_SUITES =
// [` and take the first array terminator after it. Same guarantee as before --
// a marker that is missing or ambiguous aborts before a byte is written -- but
// nothing left to maintain.
const TEST_SUITES_MARKER = "const TEST_SUITES = [";

const TEST_SUITES_TERMINATOR = "\n];";

/** Byte offset at which a new registration line must be inserted, or a thrown refusal. */
export function verifyInsertionPoint(source) {
  const start = source.indexOf(TEST_SUITES_MARKER);
  if (start === -1) throw new Error(`marker not found (verify.mjs TEST_SUITES): the file does not contain ${JSON.stringify(TEST_SUITES_MARKER)}. Nothing was written.`);
  if (source.indexOf(TEST_SUITES_MARKER, start + TEST_SUITES_MARKER.length) !== -1) {
    throw new Error(`marker is ambiguous (verify.mjs TEST_SUITES): ${JSON.stringify(TEST_SUITES_MARKER)} occurs more than once. Nothing was written.`);
  }
  const end = source.indexOf(TEST_SUITES_TERMINATOR, start + TEST_SUITES_MARKER.length);
  if (end === -1) throw new Error("terminator not found (verify.mjs TEST_SUITES): the array is not closed by a line containing only `];`. Nothing was written.");
  return end;
}

/* ------------------------------------ step B: guard-gate-strength.test.mjs */

export const GS_IMPORT_ANCHOR = 'import { dirname, join } from "node:path";';

export const GS_IMPORT_REPLACEMENT = 'import { dirname, join, relative, resolve } from "node:path";';

export const GS_GUARD_IMPORT_ANCHOR = 'import { GATE_STRENGTH_PATHS, LIVE_PLUGIN_RULE, gateStrengthRuleFor, insideLivePlugin, livePluginRoots } from "./guard-gate-strength.mjs";';

export const GS_GUARD_IMPORT_REPLACEMENT = `${GS_GUARD_IMPORT_ANCHOR}
import { GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS } from "./guard-lifecycle-ready.mjs";`;

export const GS14_ANCHOR = 'check("GST14 reading a gate-strength file from the shell is never claimed by this rule", () => {';

export const GS14_REPLACEMENT = 'check("GST14 the cat-shaped reads (cat, sha256sum, git diff, rg, head) of a gate-strength file are never claimed by this rule -- GST34 covers the script-identity exemption shape", () => {';

export const GS_CHECKS_ANCHOR = '  console.log(`\\nguard-gate-strength: ${passed} passed, ${failed} failed`);';

export const GATE_STRENGTH_EXPECTED = /guard-gate-strength: 36 passed, 0 failed/u;

// A sibling of the real suite, so `PLUGIN_ROOT = join(HOOKS, "..")` resolves
// identically -- GST34/GST35 depend on that, and a copy anywhere else would
// silently test a different root. Never a protected path: TP-6 matches
// `guard-gate-strength\.test\.mjs$` and this name does not.
export const GATE_STRENGTH_PREVIEW_PATH = join(dirname(GATE_STRENGTH_PATH), "guard-gate-strength.preview-check.mjs");

export const EP_RUN_ANCHOR = 'function run(scriptPath, argv, { input = "", cwd = REPO_ROOT, env = {} } = {}) {';

export const EP_FIXTURE_REPLACEMENT = `/**
 * A governed root the gate-strength guard will claim, with no relationship to this
 * repository. EP07 used to point CLAUDE_PROJECT_DIR at REPO_ROOT, which made every
 * run of this suite record two REAL guard denials against the checkout and append
 * four governance events to it (NVA-VERIFYPOLLUTE-1). The assertions need a claimed
 * root, not this one.
 */
function governedFixture() {
  const base = mkdtempSync(join(tmpdir(), "entrypoint-governed-"));
  roots.push(base);
  mkdirSync(join(base, "project"), { recursive: true });
  writeFileSync(join(base, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\\ngates:\\n  push_approval: "signature"\\n');
  writeFileSync(join(base, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\\n");
  writeFileSync(join(base, "project", "guard-config.json"), '{"protectedTestPaths":[]}\\n');
  writeFileSync(join(base, "project", "critical-human-proof.json"), '{"schema":"pipeline.critical-human-proof-policy.v1","requiredKinds":["push"]}\\n');
  writeFileSync(join(base, "README.md"), "# fixture\\n");
  return base;
}

${EP_RUN_ANCHOR}`;

export const EP_ENV_ANCHOR = "        env: { CLAUDE_PROJECT_DIR: REPO_ROOT },";

export const EP_ENV_REPLACEMENT = "        env: { CLAUDE_PROJECT_DIR: governedFixture() },";

export const ENTRYPOINT_EXPECTED = /entrypoint: 10 passed, 0 failed/u;

// TP-8 matches `entrypoint\.test\.mjs$`, so this sibling name is not protected.
// A sibling of the real suite keeps `LIB`/`PLUGIN_ROOT`/`REPO_ROOT` resolving
// identically -- EP07/EP08/EP09 all depend on that.
export const ENTRYPOINT_PREVIEW_PATH = join(dirname(ENTRYPOINT_PATH), "entrypoint.preview-check.mjs");

export const GUARD_GIT_22_EXPECTED = /232\/232 cases passed\./u;

// A sibling of the real suite, same reasoning as GUARD_GIT_PREVIEW_PATH above. Never a protected
// path: TP-1 matches `guard-git\.test\.mjs$` and this name does not.
export const GUARD_GIT_22_PREVIEW_PATH = join(dirname(GUARD_GIT_TEST_PATH), "guard-git.gg22.preview-check.mjs");

/* ------------------------------- F2. guard-git.test.mjs (TP-1) GG22 pathspec coverage */

// This is deliberately a separate attended-operator step. The earlier guard-git-22 step
// covers the remediation-order regression; this one covers the later commit-pathspec scoping
// fixes without changing that already-reviewed insertion or its expected count.
export const GG22_PATHSPEC_ANCHOR = `// ---- Summary -------------------------------------------------------------------------------------`;

export const GG22_PATHSPEC_REPLACEMENT = `// GG22-9 through GG22-15: a pathspec'd commit is scoped to the paths it names only when
// the invocation is provably pathspec-exclusive. Each fixture builds real history with status-flip
// debt and a deliberately unrelated staged source file: a pass must come from the fixed commit
// pathspec handling, never from an empty index or absent debt.
function gg22PathspecDebtFixture(prefix) {
  const root = gitRepoFixture(prefix);
  commitFile(root, "seed.txt", "seed\\n");
  gg22CommitItem(root, "demo.md", "open", "chore: add demo item (open)");
  gg22CommitLedgerTouch(root);
  gg22CommitItem(root, "demo.md", "in_progress", "chore: flip demo item to in_progress");
  gg22StageFile(root, "backlog/transitions.ndjson", "{\\"seq\\":2}\\n");
  gg22StageFile(root, "src/unrelated.mjs", "export const unrelated = true;\\n");
  return root;
}

const GG22_PATHSPEC_ALLOWED_DIR = gg22PathspecDebtFixture("guard-test-gg22-pathspec-allowed-");
check(
  "GG22-9 allow  pathspec ledger commit ignores unrelated staged source file",
  'git commit -m "chore: reconcile ledger" -- backlog/transitions.ndjson',
  ALLOW,
  { projectDir: GG22_PATHSPEC_ALLOWED_DIR },
);

const GG22_PATHSPEC_DISALLOWED_DIR = gg22PathspecDebtFixture("guard-test-gg22-pathspec-disallowed-");
check(
  "GG22-10 block  pathspec source commit remains blocked while GG22 debt exists",
  'git commit -m "feat: source change" -- src/unrelated.mjs',
  BLOCK,
  { projectDir: GG22_PATHSPEC_DISALLOWED_DIR, stderrIncludes: ["GG-22", "backlog/items/demo.md"] },
);

const GG22_PATHSPEC_BARE_DIR = gg22PathspecDebtFixture("guard-test-gg22-pathspec-bare-");
check(
  "GG22-11 block  bare staged-index commit remains blocked with unrelated source staged",
  'git commit -m "feat: source change"',
  BLOCK,
  { projectDir: GG22_PATHSPEC_BARE_DIR, stderrIncludes: ["GG-22", "backlog/items/demo.md"] },
);

const GG22_PATHSPEC_INCLUDE_SHORT_DIR = gg22PathspecDebtFixture("guard-test-gg22-pathspec-include-short-");
check(
  "GG22-12 block  -i widens a pathspec commit to the staged index",
  'git commit -i -m "chore: reconcile ledger" -- backlog/transitions.ndjson',
  BLOCK,
  { projectDir: GG22_PATHSPEC_INCLUDE_SHORT_DIR, stderrIncludes: ["GG-22", "backlog/items/demo.md"] },
);

const GG22_PATHSPEC_INCLUDE_LONG_DIR = gg22PathspecDebtFixture("guard-test-gg22-pathspec-include-long-");
check(
  "GG22-13 block  --include widens a pathspec commit to the staged index",
  'git commit --include -m "chore: reconcile ledger" -- backlog/transitions.ndjson',
  BLOCK,
  { projectDir: GG22_PATHSPEC_INCLUDE_LONG_DIR, stderrIncludes: ["GG-22", "backlog/items/demo.md"] },
);

const GG22_PATHSPEC_TRAVERSAL_DIR = gg22PathspecDebtFixture("guard-test-gg22-pathspec-traversal-");
check(
  "GG22-14 block  ../ traversal escaping backlog/items is disallowed",
  'git commit -m "feat: source change" -- backlog/items/../../src/unrelated.mjs',
  BLOCK,
  { projectDir: GG22_PATHSPEC_TRAVERSAL_DIR, stderrIncludes: ["GG-22", "backlog/items/demo.md"] },
);

const GG22_PATHSPEC_TRAILING_DIR = gg22PathspecDebtFixture("guard-test-gg22-pathspec-trailing-");
gg22StageFile(GG22_PATHSPEC_TRAILING_DIR, "backlog/items/repair.md", gg22ItemBody("closed"));
check(
  "GG22-15 allow  trailing-slash backlog/items directory pathspec is admitted",
  'git commit -m "chore: close item" -- backlog/items/',
  ALLOW,
  { projectDir: GG22_PATHSPEC_TRAILING_DIR },
);

// ---- Summary -------------------------------------------------------------------------------------`;

export const GUARD_GIT_22_PATHSPEC_BASE_CASES = 232;

export const GUARD_GIT_22_PATHSPEC_ADDED_CASES = 7;

export const GUARD_GIT_22_PATHSPEC_EXPECTED = new RegExp(`^${GUARD_GIT_22_PATHSPEC_BASE_CASES + GUARD_GIT_22_PATHSPEC_ADDED_CASES}/${GUARD_GIT_22_PATHSPEC_BASE_CASES + GUARD_GIT_22_PATHSPEC_ADDED_CASES} cases passed\\.$`, "mu");

export const GUARD_GIT_22_PATHSPEC_PREVIEW_PATH = join(dirname(GUARD_GIT_TEST_PATH), "guard-git.gg22-pathspec.preview-check.mjs");

export const GUARD_GIT_22_PATHSPEC_MARKERS = Object.freeze([
  "GG22-9 allow  pathspec ledger commit ignores unrelated staged source file",
  "GG22-10 block  pathspec source commit remains blocked while GG22 debt exists",
  "GG22-11 block  bare staged-index commit remains blocked with unrelated source staged",
  "GG22-12 block  -i widens a pathspec commit to the staged index",
  "GG22-13 block  --include widens a pathspec commit to the staged index",
  "GG22-14 block  ../ traversal escaping backlog/items is disallowed",
  "GG22-15 allow  trailing-slash backlog/items directory pathspec is admitted",
]);

export function markerOccurrences(source, marker) {
  return source.split(marker).length - 1;
}

export const GUARD_GIT_EXPECTED = /230\/230 cases passed\./u;

// A sibling of the real suite so `GUARD = fileURLToPath(new URL("./guard-git.mjs", ...))`
// resolves identically to the real, already-fixed guard. Never a protected path: TP-1
// matches `guard-git\.test\.mjs$` and this name does not.
export const GUARD_GIT_PREVIEW_PATH = join(dirname(GUARD_GIT_TEST_PATH), "guard-git.preview-check.mjs");

/* --------------------------------------- E. verify.mjs (TP-3, NVA-C-PROTECTED batch) */

// Four suites written this block, currently unregistered. Kept as its own step (not
// folded into VERIFY_REGISTRATIONS in step A above) because step A's own `--check`
// never runs a suite -- it only lists pending names -- so it cannot stand in for the
// sibling-copy green-preview proof this batch needs before an operator applies it
// sight-unseen, the same reason steps B/C/D above are previewable and step A is not.
export const VERIFY_REGISTRATIONS_NVA_C_PROTECTED = [
  {
    name: "copy-safe-command-tests",
    line: '  { name: "copy-safe-command-tests", file: join(libDir, "copy-safe-command.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "lib", "copy-safe-command.test.mjs"),
  },
  {
    name: "project-onboarding-v3-pre-push-hook-offer-tests",
    line: '  { name: "project-onboarding-v3-pre-push-hook-offer-tests", file: join(pluginScriptsDir, "project-onboarding-v3-pre-push-hook-offer.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "project-onboarding-v3-pre-push-hook-offer.test.mjs"),
  },
  {
    name: "onboarding-init-tests",
    line: '  { name: "onboarding-init-tests", file: join(pluginScriptsDir, "onboarding-init.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "onboarding-init.test.mjs"),
  },
  {
    name: "push-gate-satisfiability-tests",
    line: '  { name: "push-gate-satisfiability-tests", file: join(pluginScriptsDir, "push-gate-satisfiability.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "push-gate-satisfiability.test.mjs"),
  },
  {
    name: "chat-gate-ceremony-tests",
    line: '  { name: "chat-gate-ceremony-tests", file: join(libDir, "chat-gate-ceremony.test.mjs") },',
    file: join(REPO_ROOT, "plugins", "pipeline-core", "lib", "chat-gate-ceremony.test.mjs"),
  },
];

// A sibling of the real verify.mjs, same reasoning as GATE_STRENGTH_PREVIEW_PATH /
// ENTRYPOINT_PREVIEW_PATH / GUARD_GIT_PREVIEW_PATH above. Never a protected path: TP-3
// matches `harness/scripts/verify\.mjs$` and this name does not.
export const VERIFY_NVA_C_PREVIEW_PATH = join(dirname(VERIFY_PATH), "verify.preview-check.mjs");

/* ---------------------------------------- G. verify.mjs (TP-3) manual-check-logic extraction */

// WHY. backlog/items/2026-08-29-mandatory-verify-gate-has-no-path-for-a-project-with-no-tests-yet.md
// -- computeManualVerifyStep() already landed inline in verify.mjs (commit 3cfc7160), but
// verify.mjs is TP-3 protected AND has no isDirectInvocation guard (importing it for its exports
// triggers the entire ~500-suite run as a side effect), so the inline function could never be
// unit-tested directly. harness/scripts/manual-check-logic.mjs (new, unprotected, created
// alongside this step -- NVA-CF-ITEM25EXTRACT) now holds the exact same pure logic (no file I/O,
// no console output) with its own test file (harness/scripts/manual-check-logic.test.mjs, 7/7).
// This step removes the inline copy from verify.mjs and replaces it with an import plus a call
// site that reads+parses the calibration file itself (the exact resolveAuthorityArtifactPath/
// readFileSync pattern verify.mjs already uses elsewhere) and preserves the original
// console.error side effect byte-for-byte for the placeholder-rejected case.

export const MANUAL_CHECK_LOGIC_PATH = join(REPO_ROOT, "harness", "scripts", "manual-check-logic.mjs");

export const MANUAL_CHECK_LOGIC_TEST_PATH = join(REPO_ROOT, "harness", "scripts", "manual-check-logic.test.mjs");

// Anchored by short, unambiguous start/end markers rather than the ~35-line block verbatim (the
// same technique as TEST_SUITES_MARKER/TEST_SUITES_TERMINATOR above) -- safer than hand-
// transcribing a multi-line block that itself contains nested template-literal/backtick/${}
// escaping as one giant literal.
export const MC_START_ANCHOR = "// pipeline.verify-manual-check-placeholder-detection / pipeline.reject-unreplaced-manual-check-placeholder";

export const MC_END_ANCHOR = "const manualVerifyResult = computeManualVerifyStep();";

export const MC_IMPORT_ANCHOR = 'import { duplicateSuiteIds } from "./check-verify-suite-registration.mjs";';

export const MC_IMPORT_REPLACEMENT = `${MC_IMPORT_ANCHOR}
import { UNREPLACED_MANUAL_CHECK_PLACEHOLDER, computeManualVerifyStep } from "./manual-check-logic.mjs";`;

/**
 * Structural check of the transformed source: confirms the wiring (import present, call site
 * passes a non-empty calibration argument rather than the old zero-arg signature, the old inline
 * definition is gone, the console.error message is byte-identical to the pre-refactor original)
 * without executing or importing verify.mjs itself (which has no isDirectInvocation guard).
 */
export function verifyManualCheckWiring(source) {
  if (!source.includes('import { UNREPLACED_MANUAL_CHECK_PLACEHOLDER, computeManualVerifyStep } from "./manual-check-logic.mjs";')) {
    return { ok: false, detail: "manual-check-logic.mjs import not found in the transformed source" };
  }
  if (!source.includes("computeManualVerifyStep(manualVerifyCalibration)")) {
    return { ok: false, detail: "call site does not pass the parsed calibration object to computeManualVerifyStep()" };
  }
  if (source.includes("function computeManualVerifyStep()")) {
    return { ok: false, detail: "the old inline computeManualVerifyStep() definition is still present -- extraction did not remove it" };
  }
  if (!source.includes("VERIFY-MANUAL-CHECK-PLACEHOLDER: verifyManualStatus is the unreplaced scaffold placeholder ${JSON.stringify(UNREPLACED_MANUAL_CHECK_PLACEHOLDER)} -- replace it with a real result before Verify can pass.")) {
    return { ok: false, detail: "the console.error message text is not byte-identical to the pre-refactor original" };
  }
  return { ok: true, detail: "import present, call site passes calibration, old inline definition removed, console.error message byte-identical" };
}

export const MC_TEST_EXPECTED = /ℹ pass 7\b/u;

export const MC_TEST_NO_FAILURES = /ℹ fail 0\b/u;

// A sibling of the real verify.mjs, same reasoning as the other preview siblings above. Never a
// protected path: TP-3 matches `harness/scripts/verify\.mjs$` and this name does not.
export const MANUAL_CHECK_EXTRACT_PREVIEW_PATH = join(dirname(VERIFY_PATH), "verify.manual-check-extract.preview-check.mjs");

/* ---------------------------- H. pipeline-state.test.mjs (TP-5) runner fixture */

// WHY. The real PO authority writer deliberately refuses to guess "codex" when
// neither --runner nor a runner-owned environment marker exists. This test's
// seedPoAuthorityRebind() fixture invokes that writer in process, but omitted
// deps.env and therefore inherited process.env. It passed under a Codex/Claude
// session and failed in a naked CI/operator shell. The fixture is explicitly a
// Codex fixture; bind that fact locally instead of weakening production or
// teaching the whole suite to impersonate a runner.
export const PIPELINE_STATE_RUNNER_FIXTURE_ANCHOR = `  const deps = {
    dir, now: () => "2026-07-28T10:00:00.000Z", ownerNonce: () => \`rebind-\${String(++nonceSequence).padStart(8, "0")}\`,`;

export const PIPELINE_STATE_RUNNER_FIXTURE_REPLACEMENT = `  const deps = {
    dir,
    // This PO rebind/decision fixture is runner-bound independently of the
    // naked CI/operator shell (or different runner) that launches the suite.
    env: { CODEX_THREAD_ID: "pipeline-state-po-authority-fixture" },
    now: () => "2026-07-28T10:00:00.000Z", ownerNonce: () => \`rebind-\${String(++nonceSequence).padStart(8, "0")}\`,`;

export const PIPELINE_STATE_DOCUMENT_LANGUAGE_FIXTURE_ANCHOR = '  const deps = { dir, now: () => "2026-08-09T10:00:00.000Z", poGateProfile: () => ({ ok: true, value: profile }) };';

export const PIPELINE_STATE_DOCUMENT_LANGUAGE_FIXTURE_REPLACEMENT = `  const deps = {
    dir,
    env: { CODEX_THREAD_ID: "pipeline-state-po-authority-document-language-fixture" },
    now: () => "2026-08-09T10:00:00.000Z",
    poGateProfile: () => ({ ok: true, value: profile }),
  };`;

// The production planner now deliberately requires its selected runner.  Every
// acknowledge-plan fixture in this one test file is the Codex lane, including
// the negative argument-shape probes (which must reach their own asserted
// error rather than failing earlier for an omitted runner).  Match only a call
// that does NOT already carry the exact runner immediately after the command;
// a re-run therefore has zero matches and is idempotent.
// Test the next argument before consuming whitespace.  Putting `\s*` before
// the negative lookahead lets the engine backtrack to zero spaces, which made
// an already runner-bound call match and receive a second `--runner`.
export const PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_RE = /"po-authority-acknowledge-plan",(?!(?:\s*"--runner"))\s*/gu;

export const PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_REPLACEMENT = '"po-authority-acknowledge-plan", "--runner", "codex", ';

export const PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_COUNT = 1;

export const PIPELINE_STATE_ACKNOWLEDGED_APPLY_ARGS_ANCHOR = `function acknowledgedApplyArgs(plan, runner = "codex") {
  return [...plan.applyAction.argv.slice(1), "--runner", runner];
}`;

export const PIPELINE_STATE_ACKNOWLEDGED_APPLY_ARGS_REPLACEMENT = `function acknowledgedApplyArgs(plan) {
  return plan.applyAction.argv.slice(1);
}`;

export const PIPELINE_STATE_EXPLICIT_ROOT_APPLY_ARGS_ANCHOR = '  const applyArgs = [...plan.applyAction.argv.slice(1), "--runner", "codex"];';

export const PIPELINE_STATE_EXPLICIT_ROOT_APPLY_ARGS_REPLACEMENT = '  const applyArgs = plan.applyAction.argv.slice(1);';

export const PIPELINE_STATE_INVALID_RUNNER_MUTATOR_ANCHOR = '    [(argv) => [...argv, "--runner", "unknown"], "--runner requires claude, codex, or antigravity"],';

export const PIPELINE_STATE_INVALID_RUNNER_MUTATOR_REPLACEMENT = '    [(argv) => argv.map((value) => value === "codex" ? "unknown" : value), "--runner requires claude, codex, or antigravity"],';

export const PIPELINE_STATE_APPROVAL_STOP_START_ANCHOR = "// This is the test that matters most in this package: no `nextAction` the";

export const PIPELINE_STATE_APPROVAL_STOP_END_ANCHOR = "// The command may PREPARE and PRESENT the artifacts (name them by path and";

export const PIPELINE_STATE_APPROVAL_STOP_REPLACEMENT = `// Awaiting approval must never publish a direct runnable command: an agent
// cannot approve the PO's plan. It may publish the PO's one typed attribution
// field plus a nested command which remains explicitly human-confirmed.
{
  const { root, deps } = awaitingApprovalFixture();
  const inspected = capturedStdout(() => run(["inspect"], deps));
  assert.equal(inspected.result, 0, inspected.lines.join(" "));
  const payload = JSON.parse(inspected.lines.join("\\n"));
  assert.equal(payload.status, "awaiting-approval");
  assert.equal(payload.nextAction.kind, "collect-input",
    "awaiting-approval must never publish a direct kind:\\"command\\" -- that would let a machine approve the PO's plan");
  assert.equal(payload.nextAction.executable, undefined,
    "the awaiting-approval gate must never carry a top-level executable");
  assert.equal(payload.nextAction.argv, undefined,
    "the awaiting-approval gate must never carry a top-level argv");
  assert.deepEqual(payload.nextAction.input, {
    name: "by", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128,
    singleLine: true, rejectNul: true,
  });
  assert.equal(payload.nextAction.inputs, undefined);
  assert.equal(payload.nextAction.applyAction?.kind, "command");
  assert.equal(payload.nextAction.applyAction?.mutation, true);
  assert.equal(payload.nextAction.applyAction?.requiresConfirmation, true,
    "the nested approve action remains explicitly human-confirmed");
  void root;
}

`;

export const PIPELINE_STATE_APPROVE_ACTION_START_ANCHOR = "// NVA-V2B-APPROVERENDER:";

export const PIPELINE_STATE_APPROVE_ACTION_END_ANCHOR = "// NVA-V2-APPROVEREACH (PO's mandatory addendum, 2026-08-28): spelling a";

export const PIPELINE_STATE_APPROVE_REACH_START_ANCHOR = "// NVA-V2-APPROVEREACH (PO's mandatory addendum, 2026-08-28): spelling a";

export const PIPELINE_STATE_APPROVE_REACH_END_ANCHOR = "// NVA-R31-STATEPHASEDRIFT";

export const PIPELINE_STATE_APPROVE_REACH_REPLACEMENT = `// NVA-V2-APPROVEREACH: the exact nested approve action must also be admitted by the
// readiness guard after substituting its one typed input.
{
  const { root, deps } = awaitingApprovalFixture();
  const inspected = capturedStdout(() => run(["inspect"], deps));
  const action = JSON.parse(inspected.lines.join("\\n")).nextAction;
  assert.equal(action.input?.name, "by");
  assert.deepEqual(action.applyAction?.argv.slice(1), [
    "approve-plan", "--by", "<PO_PLAN_APPROVER_NAME>",
  ]);

  const command = action.applyAction.command.replace("<PO_PLAN_APPROVER_NAME>", "'Probe Person'");
  assert.equal(isSanctionedLifecycleCommand(command, root), true,
    "the exact returned approve-plan command must be admitted by the readiness guard: " + command);

  const blankBy = "'" + process.execPath + "' '"
    + fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url))
    + "' approve-plan --by ''";
  assert.equal(isSanctionedLifecycleCommand(blankBy, root), false,
    "an unattributed approve-plan must stay refused by the same guard");
}

`;

export const PIPELINE_STATE_PREVIEW_PATH = join(dirname(PIPELINE_STATE_TEST_PATH), "pipeline-state.runner-fixture.preview-check.mjs");

export const PIPELINE_STATE_PLUGIN_PREVIEW_PATH = join(dirname(PIPELINE_STATE_PLUGIN_TEST_PATH), "pipeline-state.ack-plan-runner.preview-check.mjs");

const RUNNER_ENV_KEYS = ["CLAUDECODE", "ANTIGRAVITY_AGENT", "AI_AGENT", "CODEX_SESSION_ID", "CODEX_THREAD_ID"];

export function nakedRunnerEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const key of RUNNER_ENV_KEYS) delete env[key];
  return env;
}

export function pipelineStateSuiteSummary(output) {
  return output.split("\n")
    .filter((line) => /^(FAIL|Failures:|  - |\d+\/\d+ cases passed\.)/u.test(line))
    .join("\n");
}

export const PREVIEWABLE = new Set(["gate-strength", "entrypoint", "guard-git-cwd", "verify-nva-c-protected", "guard-git-22", "guard-git-22-pathspec", "verify-manual-check-extract", "pipeline-state-runner-fixture"]);
