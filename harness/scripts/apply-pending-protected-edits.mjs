#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { ENTRYPOINT_EXPECTED, ENTRYPOINT_PATH, ENTRYPOINT_PREVIEW_PATH, EP_ENV_ANCHOR, EP_ENV_REPLACEMENT, EP_FIXTURE_REPLACEMENT, EP_RUN_ANCHOR, GATE_STRENGTH_EXPECTED, GATE_STRENGTH_PATH, GATE_STRENGTH_PREVIEW_PATH, GG22_PATHSPEC_ANCHOR, GG22_PATHSPEC_REPLACEMENT, GS14_ANCHOR, GS14_REPLACEMENT, GS_CHECKS_ANCHOR, GS_GUARD_IMPORT_ANCHOR, GS_GUARD_IMPORT_REPLACEMENT, GS_IMPORT_ANCHOR, GS_IMPORT_REPLACEMENT, GUARD_GIT_22_EXPECTED, GUARD_GIT_22_PATHSPEC_ADDED_CASES, GUARD_GIT_22_PATHSPEC_BASE_CASES, GUARD_GIT_22_PATHSPEC_EXPECTED, GUARD_GIT_22_PATHSPEC_MARKERS, GUARD_GIT_22_PATHSPEC_PREVIEW_PATH, GUARD_GIT_22_PREVIEW_PATH, GUARD_GIT_EXPECTED, GUARD_GIT_PREVIEW_PATH, GUARD_GIT_TEST_PATH, MANUAL_CHECK_EXTRACT_PREVIEW_PATH, MANUAL_CHECK_LOGIC_PATH, MANUAL_CHECK_LOGIC_TEST_PATH, MC_END_ANCHOR, MC_IMPORT_ANCHOR, MC_IMPORT_REPLACEMENT, MC_START_ANCHOR, MC_TEST_EXPECTED, MC_TEST_NO_FAILURES, PIPELINE_STATE_ACKNOWLEDGED_APPLY_ARGS_ANCHOR, PIPELINE_STATE_ACKNOWLEDGED_APPLY_ARGS_REPLACEMENT, PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_COUNT, PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_RE, PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_REPLACEMENT, PIPELINE_STATE_APPROVAL_STOP_END_ANCHOR, PIPELINE_STATE_APPROVAL_STOP_REPLACEMENT, PIPELINE_STATE_APPROVAL_STOP_START_ANCHOR, PIPELINE_STATE_APPROVE_ACTION_END_ANCHOR, PIPELINE_STATE_APPROVE_ACTION_START_ANCHOR, PIPELINE_STATE_APPROVE_REACH_END_ANCHOR, PIPELINE_STATE_APPROVE_REACH_REPLACEMENT, PIPELINE_STATE_APPROVE_REACH_START_ANCHOR, PIPELINE_STATE_DOCUMENT_LANGUAGE_FIXTURE_ANCHOR, PIPELINE_STATE_DOCUMENT_LANGUAGE_FIXTURE_REPLACEMENT, PIPELINE_STATE_EXPLICIT_ROOT_APPLY_ARGS_ANCHOR, PIPELINE_STATE_EXPLICIT_ROOT_APPLY_ARGS_REPLACEMENT, PIPELINE_STATE_INVALID_RUNNER_MUTATOR_ANCHOR, PIPELINE_STATE_INVALID_RUNNER_MUTATOR_REPLACEMENT, PIPELINE_STATE_PLUGIN_PREVIEW_PATH, PIPELINE_STATE_PLUGIN_TEST_PATH, PIPELINE_STATE_PREVIEW_PATH, PIPELINE_STATE_RUNNER_FIXTURE_ANCHOR, PIPELINE_STATE_RUNNER_FIXTURE_REPLACEMENT, PIPELINE_STATE_TEST_PATH, PREVIEWABLE, REPO_ROOT, VERIFY_NVA_C_PREVIEW_PATH, VERIFY_PATH, VERIFY_REGISTRATIONS, VERIFY_REGISTRATIONS_NVA_C_PROTECTED, anchoredBlockReplace, anchoredReplace, gitStatus, markerOccurrences, nakedRunnerEnv, pipelineStateSuiteSummary, rel, suiteFailureEntry, verifyInsertionPoint, verifyManualCheckWiring, writeThenVerifyOrRevert } from "./apply-pending-protected-edits-part-1.mjs";

/** Run one command, returning its combined output and exit code. Never throws. */
function run(argv, cwd = REPO_ROOT, env = process.env) {
  const result = spawnSync(process.execPath, argv, { cwd, encoding: "utf8", env, shell: false, timeout: 600_000 });
  return {
    code: result.status,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

/** Same contract as writeThenVerifyOrRevert(), atomically across several files. */
function writeManyThenVerifyOrRevert(files, verifier) {
  const restore = () => {
    const failures = [];
    for (const file of files) {
      try { writeFileSync(file.path, file.original, "utf8"); }
      catch (error) { failures.push(`${rel(file.path)}: ${error.message}`); }
    }
    if (failures.length > 0) throw new Error(`rollback failed:\n${failures.join("\n")}`);
  };
  try {
    for (const file of files) writeFileSync(file.path, file.next, "utf8");
    const verdict = verifier();
    if (!verdict.ok) throw new Error(`verification failed.\n${verdict.detail}`);
    return verdict.detail;
  } catch (error) {
    try { restore(); }
    catch (restoreError) {
      throw new Error(`${error.message}\n${restoreError.message}`);
    }
    throw new Error(`${error.message}\nall originals restored`);
  }
}

function stepVerify({ dryRun }) {
  const original = readFileSync(VERIFY_PATH, "utf8");

  const pending = VERIFY_REGISTRATIONS.filter((entry) => !original.includes(`name: "${entry.name}"`));
  if (pending.length === 0) return { status: "already-applied", detail: `all ${VERIFY_REGISTRATIONS.length} suites are already registered` };

  // A registration pointing at a file that is not there would break Verify for
  // everyone; refuse before writing rather than after.
  const missing = pending.filter((entry) => !existsSync(entry.file));
  if (missing.length > 0) {
    throw new Error(`these suite files do not exist, refusing to register them:\n${missing.map((entry) => `  - ${rel(entry.file)}`).join("\n")}`);
  }

  const at = verifyInsertionPoint(original);
  const next = `${original.slice(0, at)}\n${pending.map((entry) => entry.line).join("\n")}${original.slice(at)}`;

  if (dryRun) {
    return { status: "would-apply", detail: `${pending.length} registration(s):\n${pending.map((entry) => `  + ${entry.name}`).join("\n")}` };
  }

  const detail = writeThenVerifyOrRevert(VERIFY_PATH, original, next, () => {
    // 1. verify.mjs must still parse. `--check` is syntax-only: it never runs
    //    the gate, which would need approvals this script has no business
    //    touching.
    const parsed = run(["--check", VERIFY_PATH]);
    if (parsed.code !== 0) return { ok: false, detail: `verify.mjs no longer parses:\n${parsed.output}` };

    // 2. Every newly registered suite must actually pass. A registration that
    //    turns Verify red is worse than the gap it closes.
    const failures = [];
    for (const entry of pending) {
      const suite = run([entry.file]);
      if (suite.code !== 0) failures.push(suiteFailureEntry(entry, suite));
    }
    if (failures.length > 0) return { ok: false, detail: `newly registered suites did not pass:\n${failures.join("\n")}` };

    return { ok: true, detail: `${pending.length} suite(s) registered and each run green:\n${pending.map((entry) => `  + ${entry.name}`).join("\n")}` };
  });

  return { status: "applied", detail };
}

// GST33-GST36, with the helper block they need. This script carries the only
// surviving copy of the payload: the paste-ready draft it was transcribed from
// was retired on 2026-08-09 once its content had been applied and committed.
// The helpers live here, immediately before their only callers, rather than
// beside LIFECYCLE_GUARD:
// one insertion point instead of two, and nothing defined far from its use.
const GS_CHECKS_BLOCK = `  // Self-application (ADR-0015): this repo's own checkout is a real governed root
  // (has project/pipeline.json, GOVERNANCE_MARKERS), and its own
  // plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs is a real file at the
  // path the exemption's PLUGIN_ROOT resolves to when THIS test file's own sibling
  // guard-lifecycle-ready.mjs is loaded in-process. That is exactly the shape AC-5
  // needs: the same real command, not a synthetic tmpdir fixture the exempt script
  // cannot physically live inside.
  const PROJECT_ROOT = join(PLUGIN_ROOT, "..", "..");

  const FORBIDDEN_WRITE_APIS = [
    "writeFileSync", "appendFileSync", "mkdirSync", "rmSync", "renameSync", "unlinkSync",
    "openSync", "createWriteStream", "cpSync", "copyFileSync", "symlinkSync", "truncateSync",
    "chmodSync", "utimesSync",
  ];
  const FORBIDDEN_PROMISE_WRITE_APIS = FORBIDDEN_WRITE_APIS
    .filter((name) => name !== "createWriteStream")
    .map((name) => name.replace(/Sync$/u, ""));

  function importsFsPromises(source) {
    return /from\\s+["']node:fs\\/promises["']/u.test(source) || /from\\s+["']fs\\/promises["']/u.test(source);
  }

  function relativeImportSpecifiers(source) {
    const specifiers = new Set();
    const staticRe = /\\bfrom\\s+["'](\\.\\.?\\/[^"']+)["']/gu;
    const dynamicRe = /\\bimport\\(\\s*["'](\\.\\.?\\/[^"']+)["']\\s*\\)/gu;
    for (const re of [staticRe, dynamicRe]) {
      let match;
      while ((match = re.exec(source)) !== null) specifiers.add(match[1]);
    }
    return [...specifiers];
  }

  // Walks a script's source and its transitive PLUGIN-LOCAL relative imports only (bare
  // specifiers like "node:fs" are never followed). AC-3's honesty check: this is what
  // turns "provably write-free" in guard-lifecycle-ready.mjs's comment from a claim into
  // something verified on every run.
  function walkPluginLocalSource(entryAbsolutePath, pluginRoot, visited = new Set()) {
    if (visited.has(entryAbsolutePath)) return [];
    visited.add(entryAbsolutePath);
    const source = readFileSync(entryAbsolutePath, "utf8");
    const files = [{ path: entryAbsolutePath, source }];
    for (const specifier of relativeImportSpecifiers(source)) {
      const resolved = resolve(dirname(entryAbsolutePath), specifier);
      const relPath = relative(pluginRoot, resolved);
      if (relPath === "" || relPath.startsWith("..")) continue; // plugin-local only
      files.push(...walkPluginLocalSource(resolved, pluginRoot, visited));
    }
    return files;
  }

  check("GST33 every GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS entry, and its transitive plugin-local imports, carry no filesystem-write API", () => {
    assert.ok(GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS.length > 0, "the exempt set must not be empty for this test to mean anything");
    for (const entry of GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS) {
      const entryPath = join(PLUGIN_ROOT, entry.path);
      const visited = walkPluginLocalSource(entryPath, PLUGIN_ROOT);
      assert.ok(visited.length > 0, \`no source found for \${entry.path}\`);
      for (const { path: filePath, source } of visited) {
        for (const api of FORBIDDEN_WRITE_APIS) {
          assert.doesNotMatch(source, new RegExp(\`\\\\b\${api}\\\\b\`, "u"), \`\${filePath} calls forbidden write API \${api}\`);
        }
        if (importsFsPromises(source)) {
          for (const api of FORBIDDEN_PROMISE_WRITE_APIS) {
            assert.doesNotMatch(source, new RegExp(\`\\\\b\${api}\\\\s*\\\\(\`, "u"), \`\${filePath} calls forbidden fs/promises write API \${api}() (imports node:fs/promises)\`);
          }
        }
      }
    }
  });

  check("GST34 the exact preflight command is admitted for every declared gate-strength path", () => {
    for (const rule of GATE_STRENGTH_PATHS) {
      const command = \`node plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs --root . --base HEAD~1 --candidate HEAD --spec specs/x/spec.md --guardrail \${rule.path} --evidence evidence/e.json\`;
      const { stderr } = shell(PROJECT_ROOT, command);
      assert.doesNotMatch(stderr, /GUARD-GATE-STRENGTH-SHELL/u, \`\${rule.id} (\${rule.path}) still refused by the shell lane: \${stderr}\`);
    }
  });

  check("GST35 a lookalike script, a same-basename script elsewhere, and the same relative path under a DIFFERENT root are never exempt", () => {
    const guardrail = "--guardrail pipeline.user.yaml --evidence evidence/e.json";
    // (a) same basename, wrong directory under the real project root.
    {
      const command = \`node scripts/critic-dispatch-preflight.mjs --root . --base HEAD~1 --candidate HEAD --spec specs/x/spec.md \${guardrail}\`;
      const { stderr } = shell(PROJECT_ROOT, command);
      assert.match(stderr, /GUARD-GATE-STRENGTH-SHELL/u, "a same-basename script outside the exact declared relative path must stay refused");
    }
    // (b) outside the plugin root entirely.
    {
      const command = \`node /tmp/evil/critic-dispatch-preflight.mjs --root . --base HEAD~1 --candidate HEAD --spec specs/x/spec.md \${guardrail}\`;
      const { stderr } = shell(PROJECT_ROOT, command);
      assert.match(stderr, /GUARD-GATE-STRENGTH-SHELL/u, "a lookalike path outside the plugin root must stay refused");
    }
    // (c) the identical relative path, but resolved against a DIFFERENT root than this
    // module's own PLUGIN_ROOT. The exemption trusts only the copy actually enforcing
    // (this module's own resolved location), never a vendored copy some other governed
    // project happens to keep at the same relative path.
    {
      const otherRoot = governed();
      mkdirSync(join(otherRoot, "plugins", "pipeline-core", "scripts"), { recursive: true });
      writeFileSync(
        join(otherRoot, "plugins", "pipeline-core", "scripts", "critic-dispatch-preflight.mjs"),
        readFileSync(join(PLUGIN_ROOT, "scripts", "critic-dispatch-preflight.mjs"), "utf8"),
      );
      const command = \`node plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs --root . --base HEAD~1 --candidate HEAD --spec specs/x/spec.md \${guardrail}\`;
      const { stderr } = shell(otherRoot, command);
      assert.match(stderr, /GUARD-GATE-STRENGTH-SHELL/u, "the identical relative path under a different (non-enforcing) root must stay refused");
    }
  });

  check("GST36 naming the exempt script inside a write command does not exempt the write", () => {
    const root = governed();
    const command = "node -e 'require(\\"fs\\").writeFileSync(\\"pipeline.user.yaml\\", \\"gates:\\\\n  push_approval: chat\\\\n\\"); require(\\"./plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs\\")'";
    const { blocked, stderr } = shell(root, command);
    assert.equal(blocked, true, "a write smuggled alongside a mention of the exempt script must still be refused");
    assert.match(stderr, /GUARD-GATE-STRENGTH-SHELL/u);
  });

${GS_CHECKS_ANCHOR}`;

function stepGateStrength({ dryRun, preview }) {
  const original = readFileSync(GATE_STRENGTH_PATH, "utf8");
  if (original.includes("GST33 every GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS entry")) {
    return { status: "already-applied", detail: "GST33-GST36 are already present" };
  }

  let next = anchoredReplace(original, GS_IMPORT_ANCHOR, GS_IMPORT_REPLACEMENT, "node:path import");
  next = anchoredReplace(next, GS_GUARD_IMPORT_ANCHOR, GS_GUARD_IMPORT_REPLACEMENT, "guard-gate-strength.mjs import");
  next = anchoredReplace(next, GS14_ANCHOR, GS14_REPLACEMENT, "GST14 title");
  next = anchoredReplace(next, GS_CHECKS_ANCHOR, GS_CHECKS_BLOCK, "final console.log summary line");

  // `--preview` proves the transformed suite passes WITHOUT touching the
  // protected file: the result is run from a sibling that is removed again in
  // every exit path. This is what an agent session can legitimately do, and it
  // is why the operator is not the first to find out whether the paste works.
  if (preview) {
    try {
      writeFileSync(GATE_STRENGTH_PREVIEW_PATH, next, "utf8");
      const suite = run([GATE_STRENGTH_PREVIEW_PATH]);
      const summary = suite.output.split("\n").filter((line) => /^(FAIL|guard-gate-strength:)/u.test(line)).join("\n");
      if (suite.code !== 0 || !GATE_STRENGTH_EXPECTED.test(suite.output)) {
        throw new Error(`preview run did not reach "36 passed, 0 failed" (exit ${suite.code}):\n${summary || suite.output.slice(-2000)}`);
      }
      return { status: "preview-green", detail: `${summary} -- run from a removed sibling; ${rel(GATE_STRENGTH_PATH)} was not touched` };
    } finally {
      rmSync(GATE_STRENGTH_PREVIEW_PATH, { force: true });
    }
  }

  if (dryRun) {
    return { status: "would-apply", detail: "4 anchored edits: node:path import, guard import, GST14 rename, GST33-GST36 block" };
  }

  const detail = writeThenVerifyOrRevert(GATE_STRENGTH_PATH, original, next, () => {
    const suite = run([GATE_STRENGTH_PATH]);
    if (suite.code !== 0 || !GATE_STRENGTH_EXPECTED.test(suite.output)) {
      const summary = suite.output.split("\n").filter((line) => /^(FAIL|guard-gate-strength:)/u.test(line)).join("\n");
      return { ok: false, detail: `expected "36 passed, 0 failed", got exit ${suite.code}:\n${summary || suite.output.slice(-2000)}` };
    }
    return { ok: true, detail: "guard-gate-strength: 36 passed, 0 failed" };
  });

  return { status: "applied", detail };
}

/* ------------------------------------------- C. entrypoint.test.mjs (TP-8) */

// WHY. Measured 2026-08-27 with a temporary probe inside
// `appendOverrideDeniedLedgerEvent` (hooks/guard-gate-strength.mjs, the ONLY
// writer of governance/events/human/**): EP07's gate-strength case spawned the
// guard twice -- direct and through the symlinked plugin root -- with
// `CLAUDE_PROJECT_DIR: REPO_ROOT` and a real gate-strength target. The guard
// therefore took THIS repository as the governed root of two REAL denials and
// appended four governance events plus an advanced heads.json on every run.
//
// That is the whole of NVA-VERIFYPOLLUTE-1: Verify dirtied its own working tree
// mid-flight, `security-scan.mjs`'s observeCandidate() typed the result as
// `working-tree-not-clean` (all four adapters ERROR, exit 2), and
// candidate-binding saw the same change as drift. Both were artifacts, not
// product failures -- the identical scan run standalone was CLEAN, exit 0.
//
// EP07 asserts only that the guard is REACHABLE (observable output) and that the
// direct and symlinked invocations agree on the exit code. Neither half needs the
// denial to be recorded against the real repository; it only needs a root the
// guard will claim as governed. This uses the same minimal governed shape
// guard-gate-strength.test.mjs's own `governed()` fixture already uses.

const EP_IMPORT_ANCHOR = 'import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";';

const EP_IMPORT_REPLACEMENT = 'import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";';

function stepEntrypoint({ dryRun, preview }) {
  const original = readFileSync(ENTRYPOINT_PATH, "utf8");
  if (original.includes("function governedFixture()")) {
    return { status: "already-applied", detail: "EP07 already uses a governed fixture root" };
  }

  let next = anchoredReplace(original, EP_IMPORT_ANCHOR, EP_IMPORT_REPLACEMENT, "node:fs import");
  next = anchoredReplace(next, EP_RUN_ANCHOR, EP_FIXTURE_REPLACEMENT, "run() helper");
  next = anchoredReplace(next, EP_ENV_ANCHOR, EP_ENV_REPLACEMENT, "EP07 gate-strength CLAUDE_PROJECT_DIR");

  // The point of this step is that the suite stops writing to the repository, so
  // both lanes below assert BOTH halves: the suite still passes, and running it
  // left the working tree byte-identical.
  if (preview) {
    // Both snapshots are taken with the preview sibling ABSENT, so the only thing
    // a difference can mean is that the suite itself wrote something.
    const before = gitStatus();
    let summary;
    try {
      writeFileSync(ENTRYPOINT_PREVIEW_PATH, next, "utf8");
      const suite = run([ENTRYPOINT_PREVIEW_PATH]);
      summary = suite.output.split("\n").filter((line) => /^(FAIL|entrypoint:)/u.test(line)).join("\n");
      if (suite.code !== 0 || !ENTRYPOINT_EXPECTED.test(suite.output)) {
        throw new Error(`preview run did not reach "10 passed, 0 failed" (exit ${suite.code}):\n${summary || suite.output.slice(-2000)}`);
      }
    } finally {
      rmSync(ENTRYPOINT_PREVIEW_PATH, { force: true });
    }
    const after = gitStatus();
    if (after !== before) {
      throw new Error(`the transformed suite still dirtied the working tree -- that is the defect this step exists to fix:\n${after}`);
    }
    return { status: "preview-green", detail: `${summary}; working tree unchanged by the run -- ${rel(ENTRYPOINT_PATH)} was not touched` };
  }

  if (dryRun) {
    return { status: "would-apply", detail: "3 anchored edits: node:fs import, governedFixture() helper, EP07 CLAUDE_PROJECT_DIR" };
  }

  const detail = writeThenVerifyOrRevert(ENTRYPOINT_PATH, original, next, () => {
    const before = gitStatus();
    const suite = run([ENTRYPOINT_PATH]);
    if (suite.code !== 0 || !ENTRYPOINT_EXPECTED.test(suite.output)) {
      const summary = suite.output.split("\n").filter((line) => /^(FAIL|entrypoint:)/u.test(line)).join("\n");
      return { ok: false, detail: `expected "10 passed, 0 failed", got exit ${suite.code}:\n${summary || suite.output.slice(-2000)}` };
    }
    // `before` already contains this step's own edit to the protected file, so a
    // difference here is the suite writing, not the step writing.
    const after = gitStatus();
    if (after !== before) return { ok: false, detail: `the suite still dirtied the working tree:\n${after}` };
    return { ok: true, detail: "entrypoint: 10 passed, 0 failed; working tree unchanged by the run" };
  });

  return { status: "applied", detail };
}

/* ---------------------------------- F. guard-git.test.mjs (TP-1) GG22-7/GG22-8 fixtures */

// WHY. backlog/items/2026-08-29-gg-22s-own-remediation-order-creates-unclearable-ledger-debt.md
// -- the source fix (corrected remediation text, commit 01c02971) already landed. The two
// fixture tests it also requires (GG22-7: the corrected item-edits-first/reconcile-once/
// ledger-last order drains debt cleanly; GG22-8: the printed remediation text names that
// corrected order, not the inverted one that trapped an agent following it literally) could
// not be committed by that dispatch or by a follow-up Elephant attempt -- guard-git.test.mjs
// is TP-1 protected with no override route (`author-repair-required`, structural, not
// role-dependent). This step is the sanctioned operator route, mirroring stepGuardGitCwd.

const GG22_ANCHOR = `// GG22-6: fail-open -- a spawnSync git failure (PATH broken for the guard's own child process)
// must never block, even against the exact same debt state that GG22-3 proves DOES block.
check(
  "GG22-6 allow  fail-open: a spawnSync git failure never blocks (same debt state as GG22-3)",
  'git commit -m "feat: add app"',
  ALLOW,
  { projectDir: GG22_DEBT_DIR, env: { PATH: "/nonexistent-guard-test-bin" } },
);

// ---- Summary -------------------------------------------------------------------------------------`;

const GG22_REPLACEMENT = `// GG22-6: fail-open -- a spawnSync git failure (PATH broken for the guard's own child process)
// must never block, even against the exact same debt state that GG22-3 proves DOES block.
check(
  "GG22-6 allow  fail-open: a spawnSync git failure never blocks (same debt state as GG22-3)",
  'git commit -m "feat: add app"',
  ALLOW,
  { projectDir: GG22_DEBT_DIR, env: { PATH: "/nonexistent-guard-test-bin" } },
);

// GG22-7: the corrected remediation order (item edits committed FIRST, reconciler run ONCE, ledger
// commit LAST) drains debt cleanly -- this is the exact sequence that trapped an agent following the
// OLD (reconcile-first) printed order live on 2026-08-29
// (backlog/items/2026-08-29-gg-22s-own-remediation-order-creates-unclearable-ledger-debt.md). Batches
// two item closures into one commit (the guard's own code comment: "batched multi-item closures ...
// before one shared reconciliation commit are an established, legitimate pattern").
const GG22_FIXED_ORDER_DIR = gitRepoFixture("guard-test-gg22-fixed-order-");
commitFile(GG22_FIXED_ORDER_DIR, "seed.txt", "seed\\n");
gg22CommitItem(GG22_FIXED_ORDER_DIR, "one.md", "open", "chore: add item one (open)");
gg22CommitItem(GG22_FIXED_ORDER_DIR, "two.md", "open", "chore: add item two (open)");
gg22CommitLedgerTouch(GG22_FIXED_ORDER_DIR, "chore: reconcile backlog ledger", 1);
// Batch-close both items in one commit -- item edits committed FIRST, per the corrected order.
mkdirSync(join(GG22_FIXED_ORDER_DIR, "backlog", "items"), { recursive: true });
writeFileSync(join(GG22_FIXED_ORDER_DIR, "backlog", "items", "one.md"), gg22ItemBody("closed"));
writeFileSync(join(GG22_FIXED_ORDER_DIR, "backlog", "items", "two.md"), gg22ItemBody("closed"));
gitIn(GG22_FIXED_ORDER_DIR)("add", "--", "backlog/items/one.md", "backlog/items/two.md");
gitIn(GG22_FIXED_ORDER_DIR)("commit", "--quiet", "-m", "chore: close items one and two");
// Reconcile ONCE, ledger commit LAST -- after the item commit, not before it.
gg22CommitLedgerTouch(GG22_FIXED_ORDER_DIR, "chore: reconcile backlog ledger", 2);
gg22StageFile(GG22_FIXED_ORDER_DIR, "src/app.mjs", "export const x = 1;\\n");
check(
  "GG22-7 allow  fixed order: item edits committed first, reconciler run once, ledger commit last -- no debt",
  'git commit -m "feat: add app"',
  ALLOW,
  { projectDir: GG22_FIXED_ORDER_DIR },
);

// GG22-8: the remediation guidance TEXT itself states the corrected order -- item edits first,
// reconciler once, ledger commit last -- and reuses GG22-3's own debt fixture (same BLOCK case) to
// prove the printed message no longer tells an agent to commit the ledger "before any other commit"
// (the phrasing that forced the inverted, debt-trapping order) and instead names the item-edits-first,
// ledger-last sequence.
check(
  "GG22-8 block  remediation text states the corrected reconcile-last order, not reconcile-first",
  'git commit -m "feat: add app"',
  BLOCK,
  {
    projectDir: GG22_DEBT_DIR,
    stderrIncludes: [
      "GG-22",
      "Commit any pending backlog/items/ status edits first",
      "then commit the resulting backlog/STATUS.md / backlog/index.json / backlog/transitions.ndjson changes last.",
    ],
  },
);

// ---- Summary -------------------------------------------------------------------------------------`;

function stepGuardGit22({ dryRun, preview }) {
  const original = readFileSync(GUARD_GIT_TEST_PATH, "utf8");
  if (original.includes("GG22-7 allow")) {
    return { status: "already-applied", detail: "GG22-7/GG22-8 fixture tests are already present" };
  }

  const next = anchoredReplace(original, GG22_ANCHOR, GG22_REPLACEMENT, "GG22-6 block through Summary marker");

  if (preview) {
    try {
      writeFileSync(GUARD_GIT_22_PREVIEW_PATH, next, "utf8");
      const suite = run([GUARD_GIT_22_PREVIEW_PATH]);
      const summary = suite.output.split("\n").filter((line) => /^(FAIL|\d+\/\d+ cases passed\.)/u.test(line)).join("\n");
      if (suite.code !== 0 || !GUARD_GIT_22_EXPECTED.test(suite.output)) {
        throw new Error(`preview run did not reach "232/232 cases passed." (exit ${suite.code}):\n${summary || suite.output.slice(-2000)}`);
      }
      return { status: "preview-green", detail: `${summary} -- run from a removed sibling; ${rel(GUARD_GIT_TEST_PATH)} was not touched` };
    } finally {
      rmSync(GUARD_GIT_22_PREVIEW_PATH, { force: true });
    }
  }

  if (dryRun) {
    return { status: "would-apply", detail: "1 anchored edit: insert GG22-7/GG22-8 fixture tests before the Summary marker" };
  }

  const detail = writeThenVerifyOrRevert(GUARD_GIT_TEST_PATH, original, next, () => {
    const suite = run([GUARD_GIT_TEST_PATH]);
    if (suite.code !== 0 || !GUARD_GIT_22_EXPECTED.test(suite.output)) {
      const summary = suite.output.split("\n").filter((line) => /^(FAIL|\d+\/\d+ cases passed\.)/u.test(line)).join("\n");
      return { ok: false, detail: `expected "232/232 cases passed.", got exit ${suite.code}:\n${summary || suite.output.slice(-2000)}` };
    }
    return { ok: true, detail: "guard-git: 232/232 cases passed." };
  });

  return { status: "applied", detail };
}

function stepGuardGit22Pathspec({ dryRun, preview }) {
  const original = readFileSync(GUARD_GIT_TEST_PATH, "utf8");
  const markerCounts = GUARD_GIT_22_PATHSPEC_MARKERS.map((marker) => markerOccurrences(original, marker));
  const present = markerCounts.filter((count) => count > 0).length;
  const replacementOccurrences = markerOccurrences(original, GG22_PATHSPEC_REPLACEMENT);
  if (replacementOccurrences === 1 && markerCounts.every((count) => count === 1)) {
    return { status: "already-applied", detail: "GG22-9 through GG22-15 pathspec fixture tests are already present" };
  }
  if (present > 0 || replacementOccurrences > 0) {
    throw new Error(`GG22 pathspec tests are partially applied, changed, or duplicated (replacement occurrences: ${replacementOccurrences}; marker counts: ${markerCounts.join(", ")}). Nothing was written.`);
  }

  const next = anchoredReplace(original, GG22_PATHSPEC_ANCHOR, GG22_PATHSPEC_REPLACEMENT, "GG22 pathspec tests before Summary marker");

  if (preview) {
    let createdPreviewSibling = false;
    try {
      writeFileSync(GUARD_GIT_22_PATHSPEC_PREVIEW_PATH, next, { encoding: "utf8", flag: "wx" });
      createdPreviewSibling = true;
      const suite = run([GUARD_GIT_22_PATHSPEC_PREVIEW_PATH]);
      const summary = suite.output.split("\n").filter((line) => /^(FAIL|\d+\/\d+ cases passed\.)/u.test(line)).join("\n");
      if (suite.code !== 0 || !GUARD_GIT_22_PATHSPEC_EXPECTED.test(suite.output)) {
        throw new Error(`preview run did not reach ${GUARD_GIT_22_PATHSPEC_BASE_CASES + GUARD_GIT_22_PATHSPEC_ADDED_CASES}/${GUARD_GIT_22_PATHSPEC_BASE_CASES + GUARD_GIT_22_PATHSPEC_ADDED_CASES} cases passed. (exit ${suite.code}):\\n${summary || suite.output.slice(-2000)}`);
      }

      return { status: "preview-green", detail: `${summary}; ${GUARD_GIT_22_PATHSPEC_ADDED_CASES} new cases (${GUARD_GIT_22_PATHSPEC_BASE_CASES} -> ${GUARD_GIT_22_PATHSPEC_BASE_CASES + GUARD_GIT_22_PATHSPEC_ADDED_CASES}); this invocation's preview sibling was removed and ${rel(GUARD_GIT_TEST_PATH)} was not touched` };
    } finally {
      if (createdPreviewSibling) rmSync(GUARD_GIT_22_PATHSPEC_PREVIEW_PATH, { force: true });
    }
  }

  if (dryRun) {
    return { status: "would-apply", detail: `1 anchored edit: insert ${GUARD_GIT_22_PATHSPEC_ADDED_CASES} GG22 pathspec fixture tests before the Summary marker (${GUARD_GIT_22_PATHSPEC_BASE_CASES} -> ${GUARD_GIT_22_PATHSPEC_BASE_CASES + GUARD_GIT_22_PATHSPEC_ADDED_CASES} cases)` };
  }

  const detail = writeThenVerifyOrRevert(GUARD_GIT_TEST_PATH, original, next, () => {
    const suite = run([GUARD_GIT_TEST_PATH]);
    if (suite.code !== 0 || !GUARD_GIT_22_PATHSPEC_EXPECTED.test(suite.output)) {
      const summary = suite.output.split("\n").filter((line) => /^(FAIL|\d+\/\d+ cases passed\.)/u.test(line)).join("\n");
      return { ok: false, detail: `expected ${GUARD_GIT_22_PATHSPEC_BASE_CASES + GUARD_GIT_22_PATHSPEC_ADDED_CASES}/${GUARD_GIT_22_PATHSPEC_BASE_CASES + GUARD_GIT_22_PATHSPEC_ADDED_CASES} cases passed., got exit ${suite.code}:\\n${summary || suite.output.slice(-2000)}` };
    }
    return { ok: true, detail: `guard-git: ${GUARD_GIT_22_PATHSPEC_BASE_CASES + GUARD_GIT_22_PATHSPEC_ADDED_CASES}/${GUARD_GIT_22_PATHSPEC_BASE_CASES + GUARD_GIT_22_PATHSPEC_ADDED_CASES} cases passed.` };
  });

  return { status: "applied", detail };
}

/* ---------------------------------------- D. guard-git.test.mjs (TP-1) fixture cwd */

// WHY. guard-git.mjs's GIT-03 message-file check now resolves a `-F <path>` against
// the invoking process cwd instead of CLAUDE_PROJECT_DIR (see this file's own edit to
// plugins/pipeline-core/hooks/guard-git.mjs, 2026-08-28) -- a worktree-isolated
// subagent has CLAUDE_PROJECT_DIR pointed at the MAIN checkout while its process cwd
// IS the worktree, so a relative `-F` path written inside the worktree used to be
// looked for in the main checkout and refused as GIT-03-UNREADABLE-MESSAGE-FILE even
// though the file existed. `runGuard()` (the suite's own spawn helper) sets
// CLAUDE_PROJECT_DIR to a temp fixture directory but never sets the spawned guard's
// cwd, so GIT03-1/GIT03-2/GIT03-5 (all of which pass a RELATIVE `-F` path) went from
// passing to failing the moment the fix above landed -- they were passing only
// because the guard used to ignore cwd entirely, which is fixture blindness, not a
// fix regression. GIT03-7 (an ABSOLUTE `-F` path outside the project root) is
// unaffected either way and keeps passing. Setting `cwd: projectDir` mirrors the real
// harness contract, where a hook runs with cwd set to the session's execution
// directory (the same directory Claude Code/Codex/Antigravity set CLAUDE_PROJECT_DIR
// to for an in-repo session).

const GG_CWD_ANCHOR = `  const res = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_input: { command } }),
    encoding: "utf8",
    env: { ...baseEnv, CLAUDE_PROJECT_DIR: projectDir, ...envOverride },
  });`;

const GG_CWD_REPLACEMENT = `  const res = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_input: { command } }),
    encoding: "utf8",
    cwd: projectDir,
    env: { ...baseEnv, CLAUDE_PROJECT_DIR: projectDir, ...envOverride },
  });`;

function stepGuardGitCwd({ dryRun, preview }) {
  const original = readFileSync(GUARD_GIT_TEST_PATH, "utf8");
  if (original.includes("cwd: projectDir,")) {
    return { status: "already-applied", detail: "runGuard() already sets the spawned guard's cwd to projectDir" };
  }

  const next = anchoredReplace(original, GG_CWD_ANCHOR, GG_CWD_REPLACEMENT, "runGuard() spawnSync options");

  if (preview) {
    try {
      writeFileSync(GUARD_GIT_PREVIEW_PATH, next, "utf8");
      const suite = run([GUARD_GIT_PREVIEW_PATH]);
      const summary = suite.output.split("\n").filter((line) => /^(FAIL|\d+\/\d+ cases passed\.)/u.test(line)).join("\n");
      if (suite.code !== 0 || !GUARD_GIT_EXPECTED.test(suite.output)) {
        throw new Error(`preview run did not reach "230/230 cases passed." (exit ${suite.code}):\n${summary || suite.output.slice(-2000)}`);
      }
      return { status: "preview-green", detail: `${summary} -- run from a removed sibling; ${rel(GUARD_GIT_TEST_PATH)} was not touched` };
    } finally {
      rmSync(GUARD_GIT_PREVIEW_PATH, { force: true });
    }
  }

  if (dryRun) {
    return { status: "would-apply", detail: "1 anchored edit: runGuard() spawnSync cwd" };
  }

  const detail = writeThenVerifyOrRevert(GUARD_GIT_TEST_PATH, original, next, () => {
    const suite = run([GUARD_GIT_TEST_PATH]);
    if (suite.code !== 0 || !GUARD_GIT_EXPECTED.test(suite.output)) {
      const summary = suite.output.split("\n").filter((line) => /^(FAIL|\d+\/\d+ cases passed\.)/u.test(line)).join("\n");
      return { ok: false, detail: `expected "230/230 cases passed.", got exit ${suite.code}:\n${summary || suite.output.slice(-2000)}` };
    }
    return { ok: true, detail: "guard-git: 230/230 cases passed." };
  });

  return { status: "applied", detail };
}

function stepVerifyNvaCProtected({ dryRun, preview }) {
  const original = readFileSync(VERIFY_PATH, "utf8");

  const pending = VERIFY_REGISTRATIONS_NVA_C_PROTECTED.filter((entry) => !original.includes(`name: "${entry.name}"`));
  if (pending.length === 0) return { status: "already-applied", detail: `all ${VERIFY_REGISTRATIONS_NVA_C_PROTECTED.length} suites are already registered` };

  const missing = pending.filter((entry) => !existsSync(entry.file));
  if (missing.length > 0) {
    throw new Error(`these suite files do not exist, refusing to register them:\n${missing.map((entry) => `  - ${rel(entry.file)}`).join("\n")}`);
  }

  const at = verifyInsertionPoint(original);
  const next = `${original.slice(0, at)}\n${pending.map((entry) => entry.line).join("\n")}${original.slice(at)}`;

  if (preview) {
    try {
      writeFileSync(VERIFY_NVA_C_PREVIEW_PATH, next, "utf8");
      // Syntax-only, same reasoning as step A's own `--check` call: it never runs the
      // gate, which would need approvals this script has no business touching.
      const parsed = run(["--check", VERIFY_NVA_C_PREVIEW_PATH]);
      if (parsed.code !== 0) {
        throw new Error(`verify.mjs (preview copy) no longer parses:\n${parsed.output}`);
      }
      const failures = [];
      for (const entry of pending) {
        const suite = run([entry.file]);
        if (suite.code !== 0) failures.push(suiteFailureEntry(entry, suite));
      }
      if (failures.length > 0) {
        throw new Error(`newly registered suites did not pass:\n${failures.join("\n")}`);
      }
      return {
        status: "preview-green",
        detail: `${pending.length} suite(s) would register and each run green:\n${pending.map((entry) => `  + ${entry.name}`).join("\n")} -- run from a removed sibling; ${rel(VERIFY_PATH)} was not touched`,
      };
    } finally {
      rmSync(VERIFY_NVA_C_PREVIEW_PATH, { force: true });
    }
  }

  if (dryRun) {
    return { status: "would-apply", detail: `${pending.length} registration(s):\n${pending.map((entry) => `  + ${entry.name}`).join("\n")}` };
  }

  const detail = writeThenVerifyOrRevert(VERIFY_PATH, original, next, () => {
    const parsed = run(["--check", VERIFY_PATH]);
    if (parsed.code !== 0) return { ok: false, detail: `verify.mjs no longer parses:\n${parsed.output}` };

    const failures = [];
    for (const entry of pending) {
      const suite = run([entry.file]);
      if (suite.code !== 0) failures.push(suiteFailureEntry(entry, suite));
    }
    if (failures.length > 0) return { ok: false, detail: `newly registered suites did not pass:\n${failures.join("\n")}` };

    return { ok: true, detail: `${pending.length} suite(s) registered and each run green:\n${pending.map((entry) => `  + ${entry.name}`).join("\n")}` };
  });

  return { status: "applied", detail };
}

const MC_CALL_SITE = `// pipeline.verify-manual-check-placeholder-detection / pipeline.reject-unreplaced-manual-check-placeholder
// (NVA-R26-VERIFYPREP, backlog 2026-08-29-mandatory-verify-gate-has-no-path-for-a-project-with-no-tests-yet.md
// and 2026-08-29-verify-placeholder-manual-check-required-accepted-by-gate.md; pure logic
// extracted to ./manual-check-logic.mjs by NVA-CF-ITEM25EXTRACT so it is independently unit-
// testable -- this file has no isDirectInvocation guard, so importing verify.mjs itself for its
// exports would trigger the entire suite run as a side effect): a project's calibration
// (\`project/pipeline.json\`, or legacy \`.claude/pipeline.json\` -- ADR-0054) may declare an
// optional \`verifyManualStatus\` string field distinguishing three cases that would otherwise
// collapse into one indistinguishable "nothing to report" result: genuinely nothing configured
// yet (honestly declared, never a silent pass and never an indefinite block), a real filled-in
// manual-check note, or an unfilled scaffold placeholder that was never replaced (rejected as a
// FAILURE, never accepted as a pass). Absent field: no step is added and behavior is unchanged --
// this repo's own calibration carries no such field.
let manualVerifyCalibration = null;
try {
  const manualVerifyCalibrationPath = resolveAuthorityArtifactPath("calibration", { rootDir: repoRoot }).path;
  manualVerifyCalibration = JSON.parse(readFileSync(manualVerifyCalibrationPath, "utf8"));
} catch {
  // absent/unreadable calibration: no manual-verify field to read, no step added.
}
const manualVerifyResult = computeManualVerifyStep(manualVerifyCalibration);
if (manualVerifyResult.step && manualVerifyResult.step.name === "verify-manual-check-placeholder-rejected") {
  console.error(\`VERIFY-MANUAL-CHECK-PLACEHOLDER: verifyManualStatus is the unreplaced scaffold placeholder \${JSON.stringify(UNREPLACED_MANUAL_CHECK_PLACEHOLDER)} -- replace it with a real result before Verify can pass.\`);
}`;

/** Byte offset span computation, thrown refusal on missing/ambiguous anchors. */
function computeManualCheckExtractionNext(original) {
  const startIdx = original.indexOf(MC_START_ANCHOR);
  if (startIdx === -1) throw new Error("anchor not found (manual-check-logic start marker): the file does not contain the expected text. Nothing was written.");
  if (original.indexOf(MC_START_ANCHOR, startIdx + MC_START_ANCHOR.length) !== -1) {
    throw new Error("anchor is ambiguous (manual-check-logic start marker): occurs more than once. Nothing was written.");
  }
  const endMarkerIdx = original.indexOf(MC_END_ANCHOR, startIdx);
  if (endMarkerIdx === -1) throw new Error("anchor not found (manual-check-logic end marker): the file does not contain the expected text after the start marker. Nothing was written.");
  if (original.indexOf(MC_END_ANCHOR, endMarkerIdx + MC_END_ANCHOR.length) !== -1) {
    throw new Error("anchor is ambiguous (manual-check-logic end marker): occurs more than once. Nothing was written.");
  }
  const blockEnd = endMarkerIdx + MC_END_ANCHOR.length;
  const withCallSite = original.slice(0, startIdx) + MC_CALL_SITE + original.slice(blockEnd);
  return anchoredReplace(withCallSite, MC_IMPORT_ANCHOR, MC_IMPORT_REPLACEMENT, "check-verify-suite-registration.mjs import");
}

function stepVerifyManualCheckExtract({ dryRun, preview }) {
  const original = readFileSync(VERIFY_PATH, "utf8");
  if (original.includes('from "./manual-check-logic.mjs"')) {
    return { status: "already-applied", detail: "verify.mjs already imports computeManualVerifyStep from manual-check-logic.mjs" };
  }
  if (!existsSync(MANUAL_CHECK_LOGIC_PATH) || !existsSync(MANUAL_CHECK_LOGIC_TEST_PATH)) {
    throw new Error(`${rel(MANUAL_CHECK_LOGIC_PATH)} and ${rel(MANUAL_CHECK_LOGIC_TEST_PATH)} must exist before this step runs (this step never creates them). Nothing was written.`);
  }

  const next = computeManualCheckExtractionNext(original);

  function checkWiringAndTests(source) {
    const wiring = verifyManualCheckWiring(source);
    if (!wiring.ok) return wiring;
    const testSuite = run([MANUAL_CHECK_LOGIC_TEST_PATH]);
    if (testSuite.code !== 0 || !MC_TEST_EXPECTED.test(testSuite.output) || !MC_TEST_NO_FAILURES.test(testSuite.output)) {
      return { ok: false, detail: `manual-check-logic.test.mjs did not report 7 passed, 0 failed (exit ${testSuite.code}):\n${testSuite.output.slice(-2000)}` };
    }
    return { ok: true, detail: `${wiring.detail}; manual-check-logic.test.mjs: 7 passed, 0 failed` };
  }

  if (preview) {
    try {
      writeFileSync(MANUAL_CHECK_EXTRACT_PREVIEW_PATH, next, "utf8");
      // Syntax-only, same reasoning as steps A/E's own `--check` calls: it never runs the gate,
      // which would need approvals this script has no business touching.
      const parsed = run(["--check", MANUAL_CHECK_EXTRACT_PREVIEW_PATH]);
      if (parsed.code !== 0) {
        throw new Error(`verify.mjs (preview copy) no longer parses:\n${parsed.output}`);
      }
      const verdict = checkWiringAndTests(next);
      if (!verdict.ok) throw new Error(verdict.detail);
      return { status: "preview-green", detail: `${verdict.detail} -- run from a removed sibling; ${rel(VERIFY_PATH)} was not touched` };
    } finally {
      rmSync(MANUAL_CHECK_EXTRACT_PREVIEW_PATH, { force: true });
    }
  }

  if (dryRun) {
    return { status: "would-apply", detail: "2 anchored edits: check-verify-suite-registration.mjs sibling import, inline block replaced by calibration-read + import call site (console.error preserved byte-identical)" };
  }

  const detail = writeThenVerifyOrRevert(VERIFY_PATH, original, next, () => {
    const parsed = run(["--check", VERIFY_PATH]);
    if (parsed.code !== 0) return { ok: false, detail: `verify.mjs no longer parses:\n${parsed.output}` };
    return checkWiringAndTests(readFileSync(VERIFY_PATH, "utf8"));
  });

  return { status: "applied", detail };
}

const PIPELINE_STATE_APPROVE_ACTION_REPLACEMENT = `// NVA-V2B-APPROVERENDER: approval remains a typed collect-input with one exact nested argv.
// Execute that returned argv after substituting its one PO-supplied value; never recover a
// command from guidance prose.
{
  const { root, deps } = awaitingApprovalFixture();
  const inspected = capturedStdout(() => run(["inspect"], deps));
  const action = JSON.parse(inspected.lines.join("\\n")).nextAction;
  const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));

  assert.equal(action.kind, "collect-input");
  assert.equal(action.input?.name, "by");
  assert.equal(action.applyAction?.kind, "command");
  assert.equal(action.applyAction?.executable, process.execPath);
  assert.deepEqual(action.applyAction?.argv, [
    scriptPath, "approve-plan", "--by", "<PO_PLAN_APPROVER_NAME>",
  ]);
  assert.equal(action.applyAction?.mutation, true);
  assert.equal(action.applyAction?.requiresConfirmation, true);

  const argv = action.applyAction.argv.map((part) => (
    part === "<PO_PLAN_APPROVER_NAME>" ? "Probe Person" : part
  ));
  const executed = spawnSync(action.applyAction.executable, [...argv, "--dir", root], { encoding: "utf8" });
  const stderr = executed.stderr ?? "";
  assert.ok(!/unknown subcommand|Usage:|requires --by/i.test(stderr),
    "the returned approve-plan argv must reach its own gate logic: " + stderr);
  assert.ok(executed.status === 0 || /approve-plan (requires|blocked by)/.test(stderr),
    "the returned approve-plan argv must reach its own gate logic; status=" + executed.status + ", stderr=" + stderr);
}

`;

function stepPipelineStateRunnerFixture({ dryRun, preview }) {
  const original = readFileSync(PIPELINE_STATE_TEST_PATH, "utf8");
  const pluginOriginal = readFileSync(PIPELINE_STATE_PLUGIN_TEST_PATH, "utf8");
  const seedApplied = original.includes('CODEX_THREAD_ID: "pipeline-state-po-authority-fixture"');
  const documentLanguageApplied = original.includes('CODEX_THREAD_ID: "pipeline-state-po-authority-document-language-fixture"');
  const rawAcknowledgePlanCalls = pluginOriginal.match(PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_RE) ?? [];
  const acknowledgePlanRunnerApplied = rawAcknowledgePlanCalls.length === 0;
  const acknowledgeApplyHelperApplied = pluginOriginal.includes(PIPELINE_STATE_ACKNOWLEDGED_APPLY_ARGS_REPLACEMENT);
  const explicitRootApplyArgsApplied = pluginOriginal.includes(PIPELINE_STATE_EXPLICIT_ROOT_APPLY_ARGS_REPLACEMENT);
  const invalidRunnerMutatorApplied = pluginOriginal.includes(PIPELINE_STATE_INVALID_RUNNER_MUTATOR_REPLACEMENT);
  const approvalStopApplied = pluginOriginal.includes("the nested approve action remains explicitly human-confirmed");
  const approveActionApplied = pluginOriginal.includes("approval remains a typed collect-input with one exact nested argv");
  const approveReachApplied = pluginOriginal.includes("the exact nested approve action must also be admitted by the");
  if (seedApplied && documentLanguageApplied && acknowledgePlanRunnerApplied && acknowledgeApplyHelperApplied && explicitRootApplyArgsApplied && invalidRunnerMutatorApplied && approvalStopApplied && approveActionApplied && approveReachApplied) {
    return { status: "already-applied", detail: "all eight pipeline-state fixture repairs are already applied" };
  }

  let next = original;
  if (!seedApplied) {
    next = anchoredReplace(
      next,
      PIPELINE_STATE_RUNNER_FIXTURE_ANCHOR,
      PIPELINE_STATE_RUNNER_FIXTURE_REPLACEMENT,
      "seedPoAuthorityRebind() deps environment",
    );
  }
  if (!documentLanguageApplied) {
    next = anchoredReplace(
      next,
      PIPELINE_STATE_DOCUMENT_LANGUAGE_FIXTURE_ANCHOR,
      PIPELINE_STATE_DOCUMENT_LANGUAGE_FIXTURE_REPLACEMENT,
      "non-de/en document-language PO-authority deps environment",
    );
  }
  let pluginNext = pluginOriginal;
  if (!acknowledgePlanRunnerApplied) {
    if (rawAcknowledgePlanCalls.length !== PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_COUNT) {
      throw new Error(`acknowledge-plan fixture runner calls: expected ${PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_COUNT} unbound calls, found ${rawAcknowledgePlanCalls.length}. Nothing was written.`);
    }
    pluginNext = pluginNext.replace(PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_RE, PIPELINE_STATE_ACKNOWLEDGE_PLAN_CALL_REPLACEMENT);
  }
  if (!acknowledgeApplyHelperApplied) {
    pluginNext = anchoredReplace(
      pluginNext,
      PIPELINE_STATE_ACKNOWLEDGED_APPLY_ARGS_ANCHOR,
      PIPELINE_STATE_ACKNOWLEDGED_APPLY_ARGS_REPLACEMENT,
      "acknowledge apply helper must consume the returned runner-bound action unchanged",
    );
  }
  if (!explicitRootApplyArgsApplied) {
    pluginNext = anchoredReplace(
      pluginNext,
      PIPELINE_STATE_EXPLICIT_ROOT_APPLY_ARGS_ANCHOR,
      PIPELINE_STATE_EXPLICIT_ROOT_APPLY_ARGS_REPLACEMENT,
      "explicit-root acknowledge apply must consume the returned runner-bound action unchanged",
    );
  }
  if (!invalidRunnerMutatorApplied) {
    pluginNext = anchoredReplace(
      pluginNext,
      PIPELINE_STATE_INVALID_RUNNER_MUTATOR_ANCHOR,
      PIPELINE_STATE_INVALID_RUNNER_MUTATOR_REPLACEMENT,
      "invalid runner probe must replace the returned runner instead of duplicating it",
    );
  }
  if (!approvalStopApplied) {
    pluginNext = anchoredBlockReplace(
      pluginNext,
      PIPELINE_STATE_APPROVAL_STOP_START_ANCHOR,
      PIPELINE_STATE_APPROVAL_STOP_END_ANCHOR,
      PIPELINE_STATE_APPROVAL_STOP_REPLACEMENT,
      "awaiting-approval typed nested action contract",
    );
  }
  if (!approveActionApplied) {
    pluginNext = anchoredBlockReplace(
      pluginNext,
      PIPELINE_STATE_APPROVE_ACTION_START_ANCHOR,
      PIPELINE_STATE_APPROVE_ACTION_END_ANCHOR,
      PIPELINE_STATE_APPROVE_ACTION_REPLACEMENT,
      "typed approve-plan applyAction contract",
    );
  }
  if (!approveReachApplied) {
    pluginNext = anchoredBlockReplace(
      pluginNext,
      PIPELINE_STATE_APPROVE_REACH_START_ANCHOR,
      PIPELINE_STATE_APPROVE_REACH_END_ANCHOR,
      PIPELINE_STATE_APPROVE_REACH_REPLACEMENT,
      "typed approve-plan guard reachability contract",
    );
  }

  if (preview) {
    try {
      writeFileSync(PIPELINE_STATE_PREVIEW_PATH, next, "utf8");
      writeFileSync(PIPELINE_STATE_PLUGIN_PREVIEW_PATH, pluginNext, "utf8");
      const parsed = run(["--check", PIPELINE_STATE_PREVIEW_PATH]);
      if (parsed.code !== 0) throw new Error(`pipeline-state.test.mjs (preview copy) no longer parses:\n${parsed.output}`);
      const pluginParsed = run(["--check", PIPELINE_STATE_PLUGIN_PREVIEW_PATH]);
      if (pluginParsed.code !== 0) throw new Error(`plugin pipeline-state.test.mjs (preview copy) no longer parses:\n${pluginParsed.output}`);
      const suite = run(
        [PIPELINE_STATE_PREVIEW_PATH],
        REPO_ROOT,
        nakedRunnerEnv({ PIPELINE_STATE_PS53_ONLY: "1" }),
      );
      const summary = pipelineStateSuiteSummary(suite.output);
      if (suite.code !== 0) {
        throw new Error(`pipeline-state PO-authority preview failed in a runner-marker-free shell (exit ${suite.code}):\n${summary || suite.output.slice(-4000)}`);
      }
      return {
        status: "preview-green",
        detail: `${summary || "pipeline-state PO-authority PS53 slice: exit 0"}; both transformed siblings parse and the PS53 slice ran with no ambient runner marker. The policy-bearing plugin suite is deliberately reserved for the attended real apply: Codex sandbox child Git reports status 0 together with EPERM, which its fail-closed committed-policy reader must reject. Real apply runs both full markerless suites and atomically rolls both protected files back on any failure; protected targets were not touched by this preview`,
      };
    } finally {
      rmSync(PIPELINE_STATE_PREVIEW_PATH, { force: true });
      rmSync(PIPELINE_STATE_PLUGIN_PREVIEW_PATH, { force: true });
    }
  }

  if (dryRun) {
    return { status: "would-apply", detail: "8 unique anchored fixture repairs across 2 protected suites: two runner env markers, 16 explicit --runner codex plan calls, two runner-bound apply consumers, one invalid-runner replacement, and three typed approve-plan action expectations" };
  }

  const detail = writeManyThenVerifyOrRevert([
    { path: PIPELINE_STATE_TEST_PATH, original, next },
    { path: PIPELINE_STATE_PLUGIN_TEST_PATH, original: pluginOriginal, next: pluginNext },
  ], () => {
    const parsed = run(["--check", PIPELINE_STATE_TEST_PATH]);
    if (parsed.code !== 0) return { ok: false, detail: `pipeline-state.test.mjs no longer parses:\n${parsed.output}` };
    const pluginParsed = run(["--check", PIPELINE_STATE_PLUGIN_TEST_PATH]);
    if (pluginParsed.code !== 0) return { ok: false, detail: `plugin pipeline-state.test.mjs no longer parses:\n${pluginParsed.output}` };
    const suite = run([PIPELINE_STATE_TEST_PATH], REPO_ROOT, nakedRunnerEnv());
    const summary = pipelineStateSuiteSummary(suite.output);
    if (suite.code !== 0) {
      return { ok: false, detail: `pipeline-state.test.mjs did not pass completely in a runner-marker-free shell (exit ${suite.code}):\n${summary || suite.output.slice(-4000)}` };
    }
    const pluginSuite = run([PIPELINE_STATE_PLUGIN_TEST_PATH], REPO_ROOT, nakedRunnerEnv());
    const pluginSummary = pipelineStateSuiteSummary(pluginSuite.output);
    if (pluginSuite.code !== 0) {
      return { ok: false, detail: `plugin pipeline-state.test.mjs did not pass completely in a runner-marker-free shell (exit ${pluginSuite.code}):\n${pluginSummary || pluginSuite.output.slice(-4000)}` };
    }
    return { ok: true, detail: `${summary || "pipeline-state.test.mjs: exit 0"}; ${pluginSummary || "plugin pipeline-state.test.mjs: exit 0"}; both full suites passed with no ambient runner marker` };
  });

  return { status: "applied", detail };
}

/* ---------------------------------------------------------------- driver */

const argv = process.argv.slice(2);

const dryRun = argv.includes("--check");

const preview = argv.includes("--preview");

const onlyFlag = argv.find((value) => value.startsWith("--only="));

const only = onlyFlag ? onlyFlag.slice("--only=".length) : null;

const STEPS = [
  { key: "verify", label: `A. register pending suites in ${rel(VERIFY_PATH)} (TP-3)`, fn: stepVerify },
  { key: "gate-strength", label: `B. apply GST33-GST36 + GST14 rename to ${rel(GATE_STRENGTH_PATH)} (TP-6)`, fn: stepGateStrength },
  { key: "entrypoint", label: `C. stop EP07 recording real guard denials against this repo in ${rel(ENTRYPOINT_PATH)} (TP-8)`, fn: stepEntrypoint },
  { key: "guard-git-cwd", label: `D. set runGuard()'s spawned guard cwd to its own fixture dir in ${rel(GUARD_GIT_TEST_PATH)} (TP-1)`, fn: stepGuardGitCwd },
  { key: "verify-nva-c-protected", label: `E. register ${VERIFY_REGISTRATIONS_NVA_C_PROTECTED.length} more pending suites (NVA-C-PROTECTED) in ${rel(VERIFY_PATH)} (TP-3)`, fn: stepVerifyNvaCProtected },
  { key: "guard-git-22", label: `F. add GG22-7/GG22-8 fixture tests to ${rel(GUARD_GIT_TEST_PATH)} (TP-1)`, fn: stepGuardGit22 },
  { key: "guard-git-22-pathspec", label: `F2. add GG22-9 through GG22-15 pathspec fixture tests to ${rel(GUARD_GIT_TEST_PATH)} (TP-1)`, fn: stepGuardGit22Pathspec },
  { key: "verify-manual-check-extract", label: `G. extract the manual-check logic out of ${rel(VERIFY_PATH)} into a testable module (TP-3)`, fn: stepVerifyManualCheckExtract },
  { key: "pipeline-state-runner-fixture", label: `H. bind the PO-authority fixtures to their Codex runner in ${rel(PIPELINE_STATE_TEST_PATH)} and ${rel(PIPELINE_STATE_PLUGIN_TEST_PATH)} (TP-5)`, fn: stepPipelineStateRunnerFixture },
];

if (only !== null && !STEPS.some((step) => step.key === only)) {
  process.stderr.write(`unknown --only value: ${only}\nExpected one of: ${STEPS.map((step) => step.key).join(", ")}\n`);
  process.exit(2);
}

if (preview) process.stdout.write("Preview -- the protected files are not touched.\n\n");

else process.stdout.write(dryRun ? "Dry run -- nothing will be written.\n\n" : "Applying pending protected-path edits.\n\n");

let failures = 0;

for (const step of STEPS) {
  if (only !== null && step.key !== only) continue;
  if (preview && !PREVIEWABLE.has(step.key)) continue; // steps B and C have a previewable form
  process.stdout.write(`${step.label}\n`);
  try {
    const { status, detail } = step.fn({ dryRun, preview });
    process.stdout.write(`  ${status}: ${detail.split("\n").join("\n  ")}\n\n`);
  } catch (error) {
    failures += 1;
    process.stdout.write(`  REFUSED: ${error.message.split("\n").join("\n  ")}\n\n`);
  }
}

if (failures > 0) {
  process.stderr.write(`${failures} step(s) failed. Nothing was left changed by a failing step -- review with: git diff\n`);
  process.exit(1);
}
if (preview) process.stdout.write("Preview complete -- nothing was changed. Run without --preview to apply.\n");

else process.stdout.write(dryRun ? "Dry run complete.\n" : "Done. Review with `git diff`, then commit.\n");
