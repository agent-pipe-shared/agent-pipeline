// SPDX-License-Identifier: SUL-1.0
// Purpose: pin that the post-sitting rows are judged by exit code and failing cases, never by a stored count (finding K1-02).
// Usage:   node --test scripts/post-sitting-checks.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as mod from "./post-sitting-checks.mjs";
import * as stampMod from "./stamp-candidate.mjs";

const { CHECKS } = mod;

const judge = (name) => CHECKS.find((c) => c.name === name).judge;
const tapOut = (pass, fail) => `ℹ tests ${pass + fail}\nℹ pass ${pass}\nℹ fail ${fail}\nℹ skipped 0\nℹ todo 0\n`;

test("no literal count is exported any more", () => {
  assert.equal(mod.EXPECT, undefined);
});

test("suite-registration: any registered count is GREEN at exit 0 and the count is printed", () => {
  const v = judge("suite-registration")({ status: 0, out: "1500 registered suites\n" });
  assert.equal(v.ok, true);
  assert.match(v.line, /1500 registered/);
});

test("suite-registration: a non-zero exit is RED", () => {
  assert.equal(judge("suite-registration")({ status: 1, out: "1093 registered\nunregistered: x\n" }).ok, false);
});

for (const name of ["doc-contracts-test", "consumer-safe-paths-test"]) {
  test(`${name}: a different case count is GREEN at exit 0 with no failing case`, () => {
    const v = judge(name)({ status: 0, out: tapOut(123, 0) });
    assert.equal(v.ok, true);
    assert.match(v.line, /pass 123 of 123, fail 0/);
  });
  test(`${name}: a failing case is RED even at exit 0`, () => {
    assert.equal(judge(name)({ status: 0, out: tapOut(75, 1) }).ok, false);
  });
  test(`${name}: a non-zero exit is RED`, () => {
    assert.equal(judge(name)({ status: 1, out: tapOut(76, 0) }).ok, false);
  });
  test(`${name}: output with no parsable counts is RED`, () => {
    assert.equal(judge(name)({ status: 0, out: "nothing\n" }).ok, false);
  });
}

test("kernel-closure is registered in CHECKS and judged by exit code", () => {
  const entry = CHECKS.find((c) => c.name === "kernel-closure");
  assert.ok(entry, "kernel-closure check must exist in CHECKS");
  assert.deepEqual(entry.args, ["plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs"]);
  assert.equal(entry.judge({ status: 0, out: "guard-maintenance-window-kernel-closure: 11 passed, 0 failed\n" }).ok, true);
  assert.equal(entry.judge({ status: 1, out: "FAIL GMWKC01\n" }).ok, false);
});

test("PRE_STAMP_GATES lists all six required mechanical gates", () => {
  assert.ok(Array.isArray(stampMod.PRE_STAMP_GATES), "PRE_STAMP_GATES must be exported");
  const names = stampMod.PRE_STAMP_GATES.map((g) => g.name);
  for (const required of [
    "kernel-closure",
    "architecture-boundary",
    "sync-spawn-stdin",
    "private-identifiers",
    "reader-inputs",
    "win32-argv-path-lint",
  ]) {
    assert.ok(names.includes(required), `missing required pre-stamp gate: ${required}`);
  }
});

test("lintWin32ArgvPaths flags POSIX-only argv[n].endsWith('/...') in non-test .mjs, ignores *.test.mjs and comments, and passes cross-OS regex", () => {
  assert.equal(typeof stampMod.lintWin32ArgvPaths, "function");
  const tmp = mkdtempSync(join(tmpdir(), "c100-3-lint-"));
  try {
    mkdirSync(join(tmp, "plugins/pipeline-core/scripts"), { recursive: true });
    mkdirSync(join(tmp, "plugins/pipeline-core/lib"), { recursive: true });
    mkdirSync(join(tmp, "plugins/pipeline-core/hooks"), { recursive: true });

    writeFileSync(
      join(tmp, "plugins/pipeline-core/scripts/bad.mjs"),
      'const hit = process.argv[1];\nif (argv[0].endsWith("/foo.mjs")) {\n  console.log(hit);\n}\n',
    );
    writeFileSync(
      join(tmp, "plugins/pipeline-core/scripts/ignored.test.mjs"),
      'if (argv[0].endsWith("/foo.mjs")) {}\n',
    );
    writeFileSync(
      join(tmp, "plugins/pipeline-core/lib/good.mjs"),
      '// argv[0].endsWith("/foo.mjs")\n/* argv[0].endsWith("/bar.mjs") */\nif (/(?:^|[\\\\/])foo\\.mjs$/u.test(argv[0])) {}\n',
    );

    const findings = stampMod.lintWin32ArgvPaths(tmp);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].file, "plugins/pipeline-core/scripts/bad.mjs");
    assert.equal(findings[0].line, 2);
    assert.match(findings[0].text, /argv\[0\]\.endsWith\("\/foo\.mjs"\)/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("lintWin32ArgvPaths returns zero findings on the real repository", () => {
  assert.deepEqual(stampMod.lintWin32ArgvPaths(process.cwd()), []);
});

test("runPreStampGates passes when all gates succeed and fails closed when any gate fails", () => {
  assert.equal(typeof stampMod.runPreStampGates, "function");
  const tmp = mkdtempSync(join(tmpdir(), "c100-3-gates-"));
  try {
    for (const dir of [
      "plugins/pipeline-core/lib",
      "plugins/pipeline-core/scripts",
      "plugins/pipeline-core/hooks",
      "harness/scripts",
      "scripts",
    ]) {
      mkdirSync(join(tmp, dir), { recursive: true });
    }
    const stubFiles = [
      "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
      "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
      "harness/scripts/check-sync-spawn-stdin.mjs",
      "plugins/pipeline-core/scripts/check-private-identifiers.mjs",
      "scripts/sync-reader-inputs.mjs",
    ];
    for (const rel of stubFiles) {
      writeFileSync(join(tmp, rel), "process.exit(0);\n");
    }

    const okResult = stampMod.runPreStampGates(tmp);
    assert.equal(okResult.ok, true);
    assert.equal(okResult.passed.length, stampMod.PRE_STAMP_GATES.length);

    writeFileSync(join(tmp, "harness/scripts/check-sync-spawn-stdin.mjs"), 'console.error("stdin growth");\nprocess.exit(1);\n');
    assert.throws(() => stampMod.runPreStampGates(tmp), /sync-spawn-stdin/);

    writeFileSync(join(tmp, "harness/scripts/check-sync-spawn-stdin.mjs"), "process.exit(0);\n");
    writeFileSync(join(tmp, "plugins/pipeline-core/hooks/bad-hook.mjs"), 'if (argv[1].endsWith("/bar.mjs")) {}\n');
    assert.throws(() => stampMod.runPreStampGates(tmp), /win32-argv-path-lint/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
