#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateScopedVerifyRegistration } from "./scoped-verify-registration.mjs";

let passed = 0;
let failed = 0;

function check(name, condition) {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL ${name}`);
  }
}

const TASK_ID = "pipeline.verify-gate-scoped-registration";
const PRD_PATH = "specs/2026-07-19-sprint-sentinel-epic/prd_sentinel-epic.md";
const PRD_SHA256 = "d341affed12a7894bb70c86b3e229c8f78c12b013383ed41253cb084690a3d0f";
const WINDOWS_ASSURANCE_MATRIX_PATH = "specs/2026-07-19-sprint-sentinel-epic/windows-trusted-tool-resolution-ac-matrix.md";
const WINDOWS_ASSURANCE_SUITES = Object.freeze([
  "plugins/pipeline-core/lib/trusted-tool-resolution.test.mjs",
  "plugins/pipeline-core/lib/advisory-receipt-assurance.test.mjs",
  "plugins/pipeline-core/scripts/toolchain-preflight.test.mjs",
]);
const SUITES = Object.freeze([
  Object.freeze({
    name: "scoped-verify-registration-tests",
    file: "plugins/pipeline-core/lib/scoped-verify-registration.test.mjs",
  }),
  Object.freeze({
    name: "workflow-preflight-tests",
    file: "plugins/pipeline-core/lib/workflow-preflight.test.mjs",
  }),
  Object.freeze({
    name: "interaction-continuity-tests",
    file: "plugins/pipeline-core/lib/interaction-continuity.test.mjs",
  }),
]);
const [SCOPED_SUITE, WORKFLOW_PREFLIGHT_SUITE, INTERACTION_CONTINUITY_SUITE] = SUITES;

function entry(overrides = {}) {
  return {
    schema: "pipeline.scoped-verify-registration.v1",
    taskId: TASK_ID,
    authority: { prd: { path: PRD_PATH, sha256: PRD_SHA256 } },
    suites: SUITES.map((suite) => ({ ...suite })),
    ...overrides,
  };
}

/** Mirrors harness/scripts/verify-evidence-root.test.mjs's own minimal git wrapper. */
function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", shell: false });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return (r.stdout || "").trim();
}

function accepts(value) {
  try {
    return validateScopedVerifyRegistration(value)?.ok === true;
  } catch {
    return false;
  }
}

function rejects(value) {
  try {
    return validateScopedVerifyRegistration(value)?.ok === false;
  } catch {
    return false;
  }
}

check("SVR01 accepts only the canonical three-suite SNT-7 registration bound to its PRD authority", accepts(entry()));

for (const field of ["schema", "taskId", "authority", "suites"]) {
  const { [field]: omitted, ...withoutField } = entry();
  check(`SVR02 missing top-level ${field} fails closed`, rejects(withoutField));
}
check("SVR03 extra top-level keys fail closed", rejects({ ...entry(), mutableRegistration: true }));
check("SVR04 wrong schema fails closed", rejects(entry({ schema: "pipeline.scoped-verify-registration.v0" })));

for (const field of ["prd"]) {
  const { [field]: omitted, ...withoutField } = entry().authority;
  check(`SVR05 missing authority ${field} fails closed`, rejects(entry({ authority: withoutField })));
}
check("SVR06 extra authority keys fail closed", rejects(entry({
  authority: { ...entry().authority, spec: { path: "specs/other.md", sha256: "a".repeat(64) } },
})));

for (const field of ["path", "sha256"]) {
  const { [field]: omitted, ...withoutField } = entry().authority.prd;
  check(`SVR07 missing PRD authority ${field} fails closed`, rejects(entry({
    authority: { prd: withoutField },
  })));
}
check("SVR08 extra PRD authority keys fail closed", rejects(entry({
  authority: { prd: { ...entry().authority.prd, mutable: false } },
})));
check("SVR09 wrong task binding fails closed", rejects(entry({ taskId: "pipeline.other-task" })));
check("SVR10 wrong PRD path binding fails closed", rejects(entry({
  authority: { prd: { ...entry().authority.prd, path: "specs/other-prd.md" } },
})));
check("SVR11 malformed PRD digest fails closed", rejects(entry({
  authority: { prd: { ...entry().authority.prd, sha256: "A".repeat(64) } },
})));

check("SVR12 absolute PRD paths fail closed", rejects(entry({
  authority: { prd: { ...entry().authority.prd, path: `/${PRD_PATH}` } },
})));
check("SVR13 traversal PRD paths fail closed", rejects(entry({
  authority: { prd: { ...entry().authority.prd, path: "specs/../prd_sentinel-epic.md" } },
})));
check("SVR14 absolute suite paths fail closed", rejects(entry({
  suites: [{ ...SCOPED_SUITE, file: `/${SCOPED_SUITE.file}` }, { ...WORKFLOW_PREFLIGHT_SUITE }, { ...INTERACTION_CONTINUITY_SUITE }],
})));
check("SVR15 traversal suite paths fail closed", rejects(entry({
  suites: [{ ...SCOPED_SUITE, file: "plugins/pipeline-core/lib/../scoped-verify-registration.test.mjs" }, { ...WORKFLOW_PREFLIGHT_SUITE }, { ...INTERACTION_CONTINUITY_SUITE }],
})));
check("SVR16 non-test suite targets fail closed", rejects(entry({
  suites: [{ ...SCOPED_SUITE, file: "plugins/pipeline-core/lib/scoped-verify-registration.mjs" }, { ...WORKFLOW_PREFLIGHT_SUITE }, { ...INTERACTION_CONTINUITY_SUITE }],
})));
check("SVR17 missing .test.mjs targets relative to the repository root fail closed", rejects(entry({
  suites: [{ ...SCOPED_SUITE, file: "plugins/pipeline-core/lib/missing-scoped-verify-target.test.mjs" }, { ...WORKFLOW_PREFLIGHT_SUITE }, { ...INTERACTION_CONTINUITY_SUITE }],
})));
check("SVR18 an arbitrary existing test path cannot replace an authorized SNT-7 suite", rejects(entry({
  suites: [
    { name: "runner-profile-migration-v2-tests", file: "plugins/pipeline-core/lib/runner-profile-migration-v2.test.mjs" },
    { ...WORKFLOW_PREFLIGHT_SUITE },
    { ...INTERACTION_CONTINUITY_SUITE },
  ],
})));

for (const omittedSuite of SUITES) {
  check(`SVR19 omitting authorized suite ${omittedSuite.name} fails closed`, rejects(entry({
    suites: SUITES.filter((suite) => suite !== omittedSuite).map((suite) => ({ ...suite })),
  })));
}
check("SVR20 adding a fourth otherwise-valid suite fails closed", rejects(entry({
  suites: [...SUITES.map((suite) => ({ ...suite })), {
    name: "runner-profile-migration-v2-tests",
    file: "plugins/pipeline-core/lib/runner-profile-migration-v2.test.mjs",
  }],
})));
check("SVR21 reordering the canonical allowlist fails closed", rejects(entry({
  suites: [{ ...WORKFLOW_PREFLIGHT_SUITE }, { ...SCOPED_SUITE }, { ...INTERACTION_CONTINUITY_SUITE }],
})));

const { name: suiteName, ...suiteWithoutName } = SCOPED_SUITE;
const { file: suiteFile, ...suiteWithoutFile } = SCOPED_SUITE;
check("SVR22 missing suite name fails closed", rejects(entry({
  suites: [suiteWithoutName, { ...WORKFLOW_PREFLIGHT_SUITE }, { ...INTERACTION_CONTINUITY_SUITE }],
})));
check("SVR23 missing suite file target fails closed", rejects(entry({
  suites: [suiteWithoutFile, { ...WORKFLOW_PREFLIGHT_SUITE }, { ...INTERACTION_CONTINUITY_SUITE }],
})));
check("SVR24 extra suite keys fail closed", rejects(entry({
  suites: [{ ...SCOPED_SUITE, enabled: true }, { ...WORKFLOW_PREFLIGHT_SUITE }, { ...INTERACTION_CONTINUITY_SUITE }],
})));
check("SVR25 an empty suite list fails closed", rejects(entry({ suites: [] })));
check("SVR26 a duplicate suite name fails closed", rejects(entry({
  suites: [{ ...SCOPED_SUITE }, { ...WORKFLOW_PREFLIGHT_SUITE, name: SCOPED_SUITE.name }, { ...INTERACTION_CONTINUITY_SUITE }],
})));
check("SVR27 a duplicate suite file fails closed", rejects(entry({
  suites: [{ ...SCOPED_SUITE }, { ...WORKFLOW_PREFLIGHT_SUITE, file: SCOPED_SUITE.file }, { ...INTERACTION_CONTINUITY_SUITE }],
})));

function scopedRegistrationFailureFixture() {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const fixtureRoot = mkdtempSync(join(tmpdir(), "scoped-verify-registration-"));
  const writer = join(fixtureRoot, "harness", "scripts", "verify.mjs");
  const registration = join(fixtureRoot, "plugins", "pipeline-core", "lib", "scoped-verify-registration.mjs");
  const windowsRegistration = join(fixtureRoot, "plugins", "pipeline-core", "lib", "windows-assurance-verify-registration.mjs");
  const prd = join(fixtureRoot, PRD_PATH);
  const windowsAssuranceMatrix = join(fixtureRoot, WINDOWS_ASSURANCE_MATRIX_PATH);
  const evidencePath = join(fixtureRoot, "evidence", "verify-latest.json");

  try {
    // Real git topology, not a bare tmpdir: the copied verify.mjs's own
    // gitCommonDirectory() call must resolve, or it throws
    // VERIFY-GIT-COMMON-DIR-UNAVAILABLE before writing any evidence at all
    // (backlog 2026-08-19-verify-registration-check-fixtures-lack-real-git-topology.md).
    // Deliberately a fresh, UNCOMMITTED `git init` (never `git worktree add` off this
    // checkout): candidateIdentity()'s `git rev-parse HEAD` then fails (unborn HEAD),
    // so startedCandidate.status is "unavailable", not "dirty" -- verify.mjs only
    // takes its fast candidate-preflight exit on "dirty", so this keeps the fixture
    // reaching the scoped registration check under test (SVR28). It also keeps this
    // fixture root as its own primary root (gitCommonDirectory()'s parent), so
    // evidence still lands at THIS root's evidence/verify-latest.json, never at the
    // real checkout's shared evidence file.
    git(fixtureRoot, ["init", "--quiet"]);
    mkdirSync(dirname(writer), { recursive: true });
    mkdirSync(dirname(registration), { recursive: true });
    mkdirSync(dirname(prd), { recursive: true });
    mkdirSync(dirname(windowsAssuranceMatrix), { recursive: true });
    copyFileSync(join(repoRoot, "harness", "scripts", "verify.mjs"), writer);
    // Close the passive completion-augmentation imports with their real validator.
    copyFileSync(join(repoRoot, "harness", "scripts", "verify-case-completion-augmentation.mjs"), join(fixtureRoot, "harness", "scripts", "verify-case-completion-augmentation.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "verify-case-completion-receipt.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "verify-case-completion-receipt.mjs"));
    // verify.mjs imports duplicateSuiteIds from this sibling (harness/scripts/); the
    // fixture root must carry it too or the copied verify.mjs fails to even load.
    copyFileSync(
      join(repoRoot, "harness", "scripts", "check-verify-suite-registration.mjs"),
      join(fixtureRoot, "harness", "scripts", "check-verify-suite-registration.mjs"),
    );
    // verify.mjs also imports from this sibling (harness/scripts/) for the manual-check
    // step; the fixture root must carry it too or the copied verify.mjs fails to even load.
    copyFileSync(
      join(repoRoot, "harness", "scripts", "manual-check-logic.mjs"),
      join(fixtureRoot, "harness", "scripts", "manual-check-logic.mjs"),
    );
    // verify.mjs also imports writeEvidenceAtomic from this sibling (harness/scripts/);
    // the fixture root must carry it too or the copied verify.mjs fails to even load
    // (NVA-B-EVSLOTFIXTURE-1, restoring what NVA-B-EVSLOTFIX-1's own new import broke here).
    copyFileSync(
      join(repoRoot, "harness", "scripts", "verify-evidence-writer.mjs"),
      join(fixtureRoot, "harness", "scripts", "verify-evidence-writer.mjs"),
    );
    copyFileSync(join(repoRoot, "harness", "scripts", "self-verify-selection.mjs"), join(fixtureRoot, "harness", "scripts", "self-verify-selection.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "verify-selection.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "verify-selection.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "governance-action-events.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "governance-action-events.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "governance-action-artifact.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "governance-action-artifact.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "governance-event.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "governance-event.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "governance-verification-action.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "governance-verification-action.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "scoped-verify-registration.mjs"), registration);
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "windows-assurance-verify-registration.mjs"), windowsRegistration);
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "verify-resume.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "verify-resume.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "windows-private-state.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "windows-private-state.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "successful-spawn.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "successful-spawn.mjs"));
    // worktree-lifecycle.mjs (via project-authority.mjs) imports git-null-device.mjs, and governance-action-artifact.mjs imports fs-durability.mjs.
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "git-null-device.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "git-null-device.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "fs-durability.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "fs-durability.mjs"));
    // verify.mjs imports repairAddressRootQuietly directly from this module (node: imports only); the fixture root must carry it.
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "session-power-address-repair.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "session-power-address-repair.mjs"));
    // verify.mjs delegates its candidate classification to the freeze library (ADR-0061
    // Change 3), which in turn needs review-economy's canonical hashing. Both must exist in
    // the fixture root or verify.mjs fails to LOAD -- which looks like this case failing for
    // its own reason instead of for a missing dependency.
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "nova-candidate-freeze.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "nova-candidate-freeze.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "review-economy.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "review-economy.mjs"));
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "review-economy-support.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "review-economy-support.mjs"));
    // verify.mjs resolves the manifest tier through the authority resolver (ADR-0054);
    // the fixture root must carry it and its one local dependency.
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "project-authority.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "project-authority.mjs"));
    // D216-A: project-authority.mjs re-exports its read half (node: imports only).
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "project-authority-read.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "project-authority-read.mjs"));
    // Candidate 33 splits: project-authority.mjs imports its vendored-sync part, worktree-lifecycle.mjs its three parts; C72 added the write-free discovery read and the verdict receipt (+ its write guard) that windows-private-state.mjs records through.
    for (const part of ["project-authority-vendor.mjs", "worktree-lifecycle-support.mjs", "worktree-discovery-read.mjs", "verdict-receipt.mjs", "private-state-write-guard.mjs", "worktree-lifecycle-custody.mjs", "worktree-lifecycle-cleanup.mjs"]) {
      copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", part), join(fixtureRoot, "plugins", "pipeline-core", "lib", part));
    }
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "worktree-lifecycle.mjs"), join(fixtureRoot, "plugins", "pipeline-core", "lib", "worktree-lifecycle.mjs"));
    mkdirSync(join(fixtureRoot, "plugins", "pipeline-core", "scripts"), { recursive: true });
    writeFileSync(
      join(fixtureRoot, "plugins", "pipeline-core", "scripts", "verify-journal.mjs"),
      'export function runVerifyJournal() { throw new Error("journal must not run after scoped-registration failure"); }\n',
    );
    copyFileSync(join(repoRoot, PRD_PATH), prd);
    copyFileSync(join(repoRoot, WINDOWS_ASSURANCE_MATRIX_PATH), windowsAssuranceMatrix);
    for (const suite of WINDOWS_ASSURANCE_SUITES) {
      const target = join(fixtureRoot, suite);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, "// fixture target\n");
    }

    const result = spawnSync(process.execPath, [writer, "--mode", "candidate"], { cwd: fixtureRoot, encoding: "utf8" });
    if (result.status === 0 || !existsSync(evidencePath)) return false;
    const evidence = JSON.parse(readFileSync(evidencePath, "utf8"));
    return evidence.exitCode !== 0
      && evidence.steps.length === 1
      && evidence.steps[0].name === "scoped-verify-registration"
      && evidence.steps[0].exitCode === 1;
  } catch {
    return false;
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

check("SVR28 Verify writes only the failed scoped-registration evidence when its registered target is absent", scopedRegistrationFailureFixture());

function prdDriftFixture() {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const fixtureRoot = mkdtempSync(join(tmpdir(), "scoped-verify-registration-prd-drift-"));
  const registration = join(fixtureRoot, "plugins", "pipeline-core", "lib", "scoped-verify-registration.mjs");
  const suiteTarget = join(fixtureRoot, SCOPED_SUITE.file);
  const prd = join(fixtureRoot, PRD_PATH);
  const child = join(fixtureRoot, "validate-prd-drift.mjs");

  try {
    mkdirSync(dirname(registration), { recursive: true });
    mkdirSync(dirname(suiteTarget), { recursive: true });
    mkdirSync(dirname(prd), { recursive: true });
    copyFileSync(join(repoRoot, "plugins", "pipeline-core", "lib", "scoped-verify-registration.mjs"), registration);
    copyFileSync(join(repoRoot, SCOPED_SUITE.file), suiteTarget);
    copyFileSync(join(repoRoot, PRD_PATH), prd);
    writeFileSync(prd, `${readFileSync(prd, "utf8")}\nfixture tamper\n`);
    writeFileSync(child, `
import assert from "node:assert/strict";
import { validateScopedVerifyRegistration } from "./plugins/pipeline-core/lib/scoped-verify-registration.mjs";
const result = validateScopedVerifyRegistration({
  schema: "pipeline.scoped-verify-registration.v1",
  taskId: "pipeline.verify-gate-scoped-registration",
  authority: { prd: { path: "specs/2026-07-19-sprint-sentinel-epic/prd_sentinel-epic.md", sha256: "d341affed12a7894bb70c86b3e229c8f78c12b013383ed41253cb084690a3d0f" } },
  suites: [
    { name: "scoped-verify-registration-tests", file: "plugins/pipeline-core/lib/scoped-verify-registration.test.mjs" },
    { name: "workflow-preflight-tests", file: "plugins/pipeline-core/lib/workflow-preflight.test.mjs" },
    { name: "interaction-continuity-tests", file: "plugins/pipeline-core/lib/interaction-continuity.test.mjs" },
  ],
});
assert.deepEqual(result, { ok: false, code: "SVR-PRD-DRIFT" });
`);

    const result = spawnSync(process.execPath, [child], { cwd: fixtureRoot, encoding: "utf8" });
    return result.status === 0 && result.stderr === "";
  } catch {
    return false;
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

check("SVR29 detects a tampered canonical PRD from the validator fixture root", prdDriftFixture());

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
