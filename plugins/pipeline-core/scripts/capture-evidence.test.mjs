// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { existsSync } from "node:fs";
import {
  captureEvidence,
  DEFAULT_CAPTURE_TIMEOUT_MS,
  resolveCliTimeoutMs,
  spawnEvidenceCommand,
  formatJsonArtifact,
  findRepoRoot,
  findResidualHostPath,
  formatArtifact,
  HOME_PLACEHOLDER,
  HOST_PATH_PLACEHOLDER,
  parseArgs,
  redactResidualHostPaths,
  redactText,
  REPO_ROOT_PLACEHOLDER,
} from "./capture-evidence.mjs";

// The actual CLI entry point, invoked as a subprocess (F2/F6): the CLI is the documented
// consumption path, and F2's stdout/stderr redaction can only be pinned end-to-end this way.
const CLI_PATH = fileURLToPath(new URL("./capture-evidence.mjs", import.meta.url));

// Synthetic, never-real absolute-looking paths, constructed at runtime -- never a hard-coded
// machine path (this is the easiest place in the repository to leak the exact string a redactor
// is meant to remove).
function syntheticRoot(name) {
  return `/synthetic-${name}-${process.pid}-${Date.now()}`;
}

// The `/home/`, `/Users/`, and `C:\`/`C:/` PREFIXES below are literal on purpose -- they are the
// exact shapes findResidualHostPath is contracted to catch, so the prefix itself cannot be
// synthesized away. Only the user-segment after the prefix is built at runtime, the same
// discipline syntheticRoot() applies to the repo-root/home-dir fixtures above.
function syntheticHostPath(prefix) {
  return `${prefix}synthetic-user-${process.pid}-${Date.now()}/project/file.mjs`;
}

test("redactText strips a plain-path occurrence and a file:// occurrence of the repo root, and a separate home-dir occurrence", () => {
  const repoRoot = syntheticRoot("repo");
  const homeDir = syntheticRoot("home");
  const text = `at file://${repoRoot}/lib/x.mjs:12:3\nplain path ${repoRoot}/lib/x.mjs also appears\nunder home ${homeDir}/tmp/probe.mjs\n`;
  const redacted = redactText(text, repoRoot, homeDir);
  assert.ok(!redacted.includes(repoRoot), "repo root must not survive redaction");
  assert.ok(!redacted.includes(homeDir), "home dir must not survive redaction");
  assert.ok(redacted.includes(`file://${REPO_ROOT_PLACEHOLDER}/lib/x.mjs:12:3`));
  assert.ok(redacted.includes(`${REPO_ROOT_PLACEHOLDER}/lib/x.mjs`));
  assert.ok(redacted.includes(`${HOME_PLACEHOLDER}/tmp/probe.mjs`));
});

test("formatArtifact matches the de facto backlog/evidence/ shape", () => {
  const text = formatArtifact({ command: "node x.mjs", label: "before", exitCode: 1, stdout: "out\n", stderr: "err\n" });
  assert.match(text, /^command: node x\.mjs\nlabel: before\nexitCode: 1\n--- stdout ---\nout\n\n--- stderr ---\nerr\n$/);
});

test("formatJsonArtifact produces candidate-bound machine-readable focused evidence", () => {
  const candidate = { commit: "a".repeat(40), tree: "b".repeat(40) };
  const artifact = JSON.parse(formatJsonArtifact({ command: "node focused.test.mjs", label: "focused", exitCode: 0, stdout: "ok", stderr: "", candidate }));
  assert.deepEqual(artifact, {
    schema: "pipeline.command-evidence.v1",
    label: "focused",
    command: "node focused.test.mjs",
    exitCode: 0,
    stdout: "ok",
    stderr: "",
    candidate,
  });
});

test("parseArgs accepts the explicit JSON evidence format and rejects lookalikes", () => {
  assert.deepEqual(parseArgs(["--out", "scratch/evidence.json", "--label", "focused", "--format", "json", "--", "node", "test.mjs"]), {
    out: "scratch/evidence.json", label: "focused", format: "json", command: ["node", "test.mjs"],
  });
  assert.throws(() => parseArgs(["--out", "x", "--label", "y", "--format", "yaml", "--", "node", "test.mjs"]), /format must be text or json/u);
});

test("captureEvidence: a failing command with the repo root in both plain and file:// form is fully redacted, and the exit code is recorded and preserved", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-test-"));
  try {
    const repoRoot = syntheticRoot("repo");
    const homeDir = syntheticRoot("home");
    const outPath = join(workDir, "evidence.txt");
    const script =
      `console.error("boom at file://${repoRoot}/lib/x.mjs:12:3");` +
      `console.log("plain ${repoRoot}/lib/x.mjs also appears");` +
      `process.exit(3);`;
    const { exitCode, out } = captureEvidence({
      command: ["node", "-e", script],
      label: "red",
      out: outPath,
      repoRoot,
      homeDir,
    });
    assert.equal(exitCode, 3, "wrapped command's exit code must be recorded and preserved, never masked");
    assert.equal(out, outPath);
    const written = readFileSync(outPath, "utf8");
    assert.ok(!written.includes(repoRoot), "no absolute repo-root path may survive in the artifact");
    assert.ok(written.includes(`file://${REPO_ROOT_PLACEHOLDER}`), "file:// form must be redacted");
    assert.ok(written.includes(`plain ${REPO_ROOT_PLACEHOLDER}/lib/x.mjs`), "plain-path form must be redacted");
    assert.match(written, /^command: node -e/m);
    assert.match(written, /^label: red$/m);
    assert.match(written, /^exitCode: 3$/m);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("captureEvidence: a passing command is captured with exit code 0", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-test-"));
  try {
    const repoRoot = syntheticRoot("repo");
    const outPath = join(workDir, "evidence.txt");
    const { exitCode } = captureEvidence({
      command: ["node", "-e", "console.log('all good'); process.exit(0);"],
      label: "green",
      out: outPath,
      repoRoot,
      homeDir: syntheticRoot("home"),
    });
    assert.equal(exitCode, 0);
    const written = readFileSync(outPath, "utf8");
    assert.match(written, /^exitCode: 0$/m);
    assert.ok(written.includes("all good"));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("captureEvidence preserves valid foreign JSON and malformed prior output", () => {
  const dir = mkdtempSync(join(tmpdir(), "capture-collision-"));
  try {
    const out = join(dir, "browser-check.json");
    for (const prior of [
      '{"schema":"voxel-scene.browser-check.v1","ok":true}\n',
      '{"schema":"voxel-scene.browser-check.v1",',
    ]) {
      writeFileSync(out, prior);
      assert.throws(() => captureEvidence({ command: [process.execPath, "-e", "process.exit(0)"], label: "focused", out, repoRoot: syntheticRoot("repo") }), /EVIDENCE-OUTPUT-OWNERSHIP/u);
      assert.equal(readFileSync(out, "utf8"), prior);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("captureEvidence preserves same-writer reruns and refuses target symlinks", () => {
  const dir = mkdtempSync(join(tmpdir(), "capture-rerun-"));
  try {
    const out = join(dir, "evidence.txt");
    const options = { command: [process.execPath, "-e", "console.log('new')"], label: "focused", out, repoRoot: syntheticRoot("repo") };
    captureEvidence(options);
    const first = readFileSync(out, "utf8");
    captureEvidence({ ...options, command: [process.execPath, "-e", "console.log('rerun')"] });
    assert.match(readFileSync(out, "utf8"), /rerun/u);
    assert.notEqual(readFileSync(out, "utf8"), first);
    const link = join(dir, "link.txt");
    symlinkSync(out, link);
    assert.throws(() => captureEvidence({ ...options, out: link }), /EVIDENCE-OUTPUT-OWNERSHIP/u);
    assert.match(readFileSync(out, "utf8"), /rerun/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("captureEvidence refuses an existing publication lock and preserves prior bytes", () => {
  const dir = mkdtempSync(join(tmpdir(), "capture-lock-"));
  try {
    const out = join(dir, "evidence.txt");
    const options = { command: [process.execPath, "-e", "console.log('first')"], label: "focused", out, repoRoot: syntheticRoot("repo") };
    captureEvidence(options);
    const prior = readFileSync(out, "utf8");
    writeFileSync(`${out}.capture-evidence.lock`, "other writer\n");
    assert.throws(() => captureEvidence(options), /EVIDENCE-OUTPUT-LOCKED:.*fresh --out path/u);
    assert.equal(readFileSync(out, "utf8"), prior);
    const fresh = join(dir, "runs", "new-run.txt");
    captureEvidence({ ...options, out: fresh });
    assert.match(readFileSync(fresh, "utf8"), /first/u);
    assert.equal(readFileSync(out, "utf8"), prior);
    assert.equal(readFileSync(`${out}.capture-evidence.lock`, "utf8"), "other writer\n");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("captureEvidence refuses a symlinked parent before creating nested output", () => {
  const dir = mkdtempSync(join(tmpdir(), "capture-parent-"));
  try {
    const external = join(dir, "external");
    const alias = join(dir, "alias");
    mkdirSync(external);
    symlinkSync(external, alias, "dir");
    assert.throws(() => captureEvidence({
      command: [process.execPath, "-e", "process.exit(0)"], label: "focused",
      out: join(alias, "new", "evidence.txt"), repoRoot: syntheticRoot("repo"),
    }), /EVIDENCE-OUTPUT-OWNERSHIP/u);
    assert.equal(existsSync(join(external, "new")), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("captureEvidence: a command that writes nothing still produces a well-formed artifact with the recorded exit code", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-test-"));
  try {
    const repoRoot = syntheticRoot("repo");
    const outPath = join(workDir, "evidence.txt");
    const { exitCode } = captureEvidence({
      command: ["node", "-e", "process.exit(0);"],
      label: "silent",
      out: outPath,
      repoRoot,
      homeDir: syntheticRoot("home"),
    });
    assert.equal(exitCode, 0);
    const written = readFileSync(outPath, "utf8");
    assert.match(
      written,
      /^command: node -e process\.exit\(0\);\nlabel: silent\nexitCode: 0\nhead: (?:[0-9a-f]{40}|unavailable)\ntree: (?:[0-9a-f]{40}|unavailable)\ndirty: (?:true|false|unavailable)\n--- stdout ---\n\n--- stderr ---\n$/,
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("captureEvidence: a spawn failure (command not found) throws and writes no artifact -- never collapsed into a fabricated exit code", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-test-"));
  try {
    const outPath = join(workDir, "evidence.txt");
    const nonExistentCommand = `capture-evidence-test-nonexistent-command-${process.pid}-${Date.now()}`;
    assert.throws(
      () =>
        captureEvidence({
          command: [nonExistentCommand],
          label: "spawn-failure",
          out: outPath,
          repoRoot: syntheticRoot("repo"),
          homeDir: syntheticRoot("home"),
        }),
      /did not run to completion/,
    );
    assert.throws(() => readFileSync(outPath, "utf8"), "a spawn failure must not write any artifact");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("captureEvidence: a maxBuffer overflow throws (fails loudly) instead of writing a silently truncated artifact", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-test-"));
  try {
    const outPath = join(workDir, "evidence.txt");
    // Print far more than a deliberately tiny maxBuffer can hold.
    const script = "process.stdout.write('x'.repeat(4096));";
    assert.throws(
      () =>
        captureEvidence({
          command: ["node", "-e", script],
          label: "overflow",
          out: outPath,
          repoRoot: syntheticRoot("repo"),
          homeDir: syntheticRoot("home"),
          maxBuffer: 16,
        }),
      /did not run to completion/,
    );
    assert.throws(() => readFileSync(outPath, "utf8"), "a maxBuffer overflow must not write a silently truncated artifact");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

// --- NVA-B-REDRESIDUAL-1: fail-closed residual-host-path refusal (AC-1 .. AC-4). ---

test("findResidualHostPath: returns null when no covered shape is present", () => {
  assert.equal(findResidualHostPath("clean text with only <repo-root>/lib/x.mjs and <home>/y"), null);
});

test("findResidualHostPath: catches a POSIX user-home path", () => {
  const path = syntheticHostPath("/home/");
  const hit = findResidualHostPath(`stack trace mentions ${path} here`);
  assert.ok(hit, "must detect a surviving /home/ path");
  assert.equal(hit.name, "posix-home");
});

test("findResidualHostPath: catches a macOS user-home path", () => {
  const path = syntheticHostPath("/Users/");
  const hit = findResidualHostPath(`stack trace mentions ${path} here`);
  assert.ok(hit, "must detect a surviving /Users/ path");
  assert.equal(hit.name, "macos-home");
});

test("findResidualHostPath: catches a Windows drive-letter path, backslash spelling", () => {
  const path = `C:\\Users\\synthetic-user-${process.pid}-${Date.now()}\\project\\file.mjs`;
  const hit = findResidualHostPath(`stack trace mentions ${path} here`);
  assert.ok(hit, "must detect a surviving C:\\ path");
  assert.equal(hit.name, "windows-drive-letter");
});

test("findResidualHostPath: catches a Windows drive-letter path, forward-slash spelling", () => {
  const path = `C:/Users/synthetic-user-${process.pid}-${Date.now()}/project/file.mjs`;
  const hit = findResidualHostPath(`stack trace mentions ${path} here`);
  assert.ok(hit, "must detect a surviving C:/ path");
  assert.equal(hit.name, "windows-drive-letter");
});

test("findResidualHostPath: does NOT false-positive on an ordinary URL scheme like file:// or https://", () => {
  const repoRoot = syntheticRoot("repo");
  const text = `at file://${repoRoot}/lib/x.mjs:12:3 (see https://example.invalid/docs)`;
  assert.equal(findResidualHostPath(text), null);
});

test("findResidualHostPath: catches a percent-encoded POSIX user-home path (AC-3, the mandatory half) when the literal /home/ separator never appears", () => {
  const user = `synthetic-user-${process.pid}-${Date.now()}`;
  // Built with encoded separators throughout -- no literal "/home/" substring anywhere in this
  // text, so only the percent-encoded pattern can fire, not the literal posix-home pattern.
  const encoded = `file://%2Fhome%2F${user}%2Fproject%2Ffile.mjs`;
  assert.ok(!encoded.includes("/home/"), "fixture must contain no literal /home/ substring");
  const hit = findResidualHostPath(`boom at ${encoded}`);
  assert.ok(hit, "must detect the percent-encoded /home/ path");
  assert.equal(hit.name, "posix-home-percent-encoded");
});

test("captureEvidence: redacts a residual /home/ path and writes complete evidence", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-test-"));
  try {
    const nestedDir = join(workDir, "nested");
    const outPath = join(nestedDir, "evidence.txt");
    const stray = syntheticHostPath("/home/");
    const script = `console.log("leaked path: ${stray}");process.exit(0);`;
    const result = captureEvidence({
      command: ["node", "-e", script],
      label: "residual",
      out: outPath,
      repoRoot: syntheticRoot("repo"),
      homeDir: syntheticRoot("home"),
    });
    assert.equal(result.exitCode, 0);
    const written = readFileSync(outPath, "utf8");
    assert.ok(!written.includes(stray));
    assert.ok(written.includes(HOST_PATH_PLACEHOLDER));
    assert.equal(findResidualHostPath(written), null);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("captureEvidence: redacts a residual Windows drive-letter path without losing the command result", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-test-"));
  try {
    const outPath = join(workDir, "evidence.txt");
    const stray = `C:\\Users\\synthetic-user-${process.pid}-${Date.now()}\\project\\file.mjs`;
    const script = `console.error("leaked path: ${stray}");process.exit(1);`;
    const result = captureEvidence({
      command: ["node", "-e", script],
      label: "residual-windows",
      out: outPath,
      repoRoot: syntheticRoot("repo"),
      homeDir: syntheticRoot("home"),
    });
    assert.equal(result.exitCode, 1);
    const written = readFileSync(outPath, "utf8");
    assert.ok(!written.includes(stray));
    assert.ok(written.includes(HOST_PATH_PLACEHOLDER));
    assert.match(written, /^exitCode: 1$/m);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("redactResidualHostPaths removes multiple literal and encoded shapes in one pass", () => {
  const posix = syntheticHostPath("/Users/");
  const windows = `C:\\Users\\Foo\\repo`;
  const encoded = `file://%2Fhome%2Ffixture-user%2Frepo%2Fx.mjs`;
  const result = redactResidualHostPaths(`a ${posix}\nb ${windows}\nc ${encoded}`);
  assert.ok(!result.includes(posix));
  assert.ok(!result.includes(windows));
  assert.ok(!result.includes(encoded));
  assert.equal(findResidualHostPath(result), null);
  assert.equal(result.match(/<host-path>/gu)?.length, 3);
});

test("redactResidualHostPaths removes complete WSL mount and UNC paths without leaving host prefixes", () => {
  const cases = [
    "/mnt/c/Users/Foo/repo/file.txt",
    "%2Fmnt%2Fc%2FUsers%2FFoo%2Frepo%2Ffile.txt",
    String.raw`\\wsl.localhost\Ubuntu\home\Foo\repo\file.txt`,
    String.raw`\\wsl$\Ubuntu\home\Foo\repo\file.txt`,
    String.raw`\\wsl.localhost\Ubuntu`,
    "%5C%5Cwsl%2Elocalhost%5CUbuntu%5Chome%5CFoo%5Crepo%5Cfile.txt",
    "%5C%5Cwsl%24%5CUbuntu",
    String.raw`\\fileserver\team-share\Foo\repo\file.txt`,
    String.raw`\\fileserver\team-share`,
    "%5C%5Cfileserver%5Cteam-share%5CFoo%5Crepo%5Cfile.txt",
    "%5C%5Cfileserver%5Cteam-share",
  ];
  for (const value of cases) {
    const result = redactResidualHostPaths(`before ${value} after`);
    assert.equal(result, `before ${HOST_PATH_PLACEHOLDER} after`, value);
    assert.equal(findResidualHostPath(result), null, value);
  }
});

test("captureEvidence accepts a reporter line containing the Greenfield Windows fixture literal", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-test-"));
  try {
    const outPath = join(workDir, "evidence.txt");
    const script = String.raw`console.log("ok 1 - normalizes C:\\Users\\Foo\\repo and /mnt/c/Users/Foo/repo");`;
    const result = captureEvidence({ command: ["node", "-e", script], label: "fixture", out: outPath, repoRoot: syntheticRoot("repo"), homeDir: syntheticRoot("home") });
    assert.equal(result.exitCode, 0);
    const written = readFileSync(outPath, "utf8");
    assert.ok(written.includes("ok 1 - normalizes"));
    assert.ok(!written.includes(String.raw`C:\Users\Foo\repo`));
    assert.ok(!written.includes("/mnt/c"));
    assert.ok(written.includes(HOST_PATH_PLACEHOLDER));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

// --- NVA-B-REDFIX-1 F4: the percent-encoded drive-letter pattern's word-boundary lookbehind made
// a real shape unreachable (a drive letter right after an encoded path separator). ---

test("findResidualHostPath: catches a percent-encoded Windows drive-letter path immediately after an encoded path separator (F4 false-negative repro)", () => {
  const user = `synthetic-user-${process.pid}-${Date.now()}`;
  const encoded = `file://%2FC%3A%2F${user}%2Fproject%2Ffile.mjs`;
  const hit = findResidualHostPath(`boom at ${encoded}`);
  assert.ok(hit, "must detect the percent-encoded drive-letter path even right after an encoded separator");
  assert.equal(hit.name, "windows-drive-letter-percent-encoded");
});

test("findResidualHostPath: catches a percent-encoded macOS user-home path (AC-3, previously untested)", () => {
  const user = `synthetic-user-${process.pid}-${Date.now()}`;
  const encoded = `file://%2FUsers%2F${user}%2Fproject%2Ffile.mjs`;
  assert.ok(!encoded.includes("/Users/"), "fixture must contain no literal /Users/ substring");
  const hit = findResidualHostPath(`boom at ${encoded}`);
  assert.ok(hit, "must detect the percent-encoded /Users/ path");
  assert.equal(hit.name, "macos-home-percent-encoded");
});

test("findResidualHostPath: the F4 fix does not reopen a false positive on a fully percent-encoded URL scheme", () => {
  const text = "at file%3A%2F%2Fexample.invalid%2Fdocs (fully percent-encoded scheme, no real host path)";
  assert.equal(findResidualHostPath(text), null);
});

// --- NVA-B-REDFIX-1 F6: direct coverage for findRepoRoot and parseArgs (previously untested). ---

test("findRepoRoot: resolves the actual repository root for a cwd inside this checkout", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = findRepoRoot(here);
  assert.ok(existsSync(join(root, "CLAUDE.md")), "resolved root must contain this repository's own CLAUDE.md");
});

test("findRepoRoot: throws a hard stop (never guesses) for a cwd outside any Git working tree", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-test-"));
  try {
    assert.throws(() => findRepoRoot(workDir), /could not determine the repository root/);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("parseArgs: throws when the -- separator is absent", () => {
  assert.throws(() => parseArgs(["--out", "x", "--label", "y"]), /usage: capture-evidence\.mjs/);
});

test("parseArgs: throws when no command follows --", () => {
  assert.throws(() => parseArgs(["--out", "x", "--label", "y", "--"]), /usage: capture-evidence\.mjs/);
});

test("parseArgs: throws when --out is missing", () => {
  assert.throws(() => parseArgs(["--label", "y", "--", "node", "-v"]), /requires --out/);
});

test("parseArgs: throws when --label is missing", () => {
  assert.throws(() => parseArgs(["--out", "x", "--", "node", "-v"]), /requires --label/);
});

test("parseArgs: throws on an unrecognized flag", () => {
  assert.throws(() => parseArgs(["--out", "x", "--label", "y", "--weird", "z", "--", "node", "-v"]), /unrecognized flag --weird/);
});

test("parseArgs: parses a valid invocation, and everything after -- is the command verbatim (including tokens that look like flags)", () => {
  const parsed = parseArgs(["--out", "evidence.txt", "--label", "green", "--", "node", "-e", "console.log('--out')"]);
  assert.deepEqual(parsed, { out: "evidence.txt", label: "green", format: "text", command: ["node", "-e", "console.log('--out')"] });
});

// --- NVA-B-REDFIX-1 F2 + F6: runCli, exercised as the actual CLI process (the documented
// consumption path) -- pins that the success line and the error line both redact the resolved
// absolute host path before it reaches stdout/stderr. ---

test("runCli (CLI process): the success line names the artifact path with the repo root redacted, never the absolute host path (F2)", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-cli-test-"));
  try {
    spawnSync("git", ["init"], { cwd: workDir, encoding: "utf8" });
    const root = findRepoRoot(workDir);
    const result = spawnSync(
      process.execPath,
      [CLI_PATH, "--out", "evidence.txt", "--label", "cli-green", "--", "node", "-e", "console.log('ok'); process.exit(0);"],
      { cwd: workDir, encoding: "utf8" },
    );
    assert.equal(result.status, 0);
    assert.ok(!result.stdout.includes(root), "stdout must not leak the absolute repo-root path");
    assert.ok(result.stdout.includes(REPO_ROOT_PLACEHOLDER), "stdout must render the redacted placeholder instead");
    assert.match(result.stdout, /wrapped exit code 0/);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("runCli (CLI process): an fs error on the write path is redacted on stderr too, never the absolute host path (F2)", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-cli-test-"));
  try {
    spawnSync("git", ["init"], { cwd: workDir, encoding: "utf8" });
    const root = findRepoRoot(workDir);
    const blockerPath = join(workDir, "blocker");
    writeFileSync(blockerPath, "");
    const result = spawnSync(
      process.execPath,
      [CLI_PATH, "--out", "blocker/nested/evidence.txt", "--label", "cli-error", "--", "node", "-e", "process.exit(0);"],
      { cwd: workDir, encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.ok(!result.stderr.includes(root), "stderr must not leak the absolute repo-root path");
    assert.ok(result.stderr.includes(REPO_ROOT_PLACEHOLDER), "stderr must render the redacted placeholder instead");
    assert.match(result.stderr, /ENOTDIR/);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

// --- NVA-B-REDFIX-2 F-A: the argument-error channel (parseArgs' own catch in runCli) used to
// write error.message raw, with no redaction and no backstop -- an unsupported flag spelling such
// as `--out=<path>` interpolates the whole offending argv token into that message. ---

test("runCli (CLI process): an unrecognized-flag error carrying a covered-shape absolute path is never printed raw on stderr (F-A)", () => {
  const stray = syntheticHostPath("/home/");
  const result = spawnSync(process.execPath, [CLI_PATH, `--out=${stray}`, "--label", "probe", "--", "node", "-v"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.ok(!result.stderr.includes(stray), "stderr must not leak the raw absolute host path from argv");
  assert.match(result.stderr, /refused to print the argument error/);
});

test("runCli (CLI process): an ordinary unrecognized-flag error with no embedded host path still surfaces its usual diagnostic detail (F-A, no-overreach guard)", () => {
  const result = spawnSync(process.execPath, [CLI_PATH, "--weird", "z", "--label", "probe", "--", "node", "-v"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unrecognized flag --weird/, "an ordinary (non-leaking) parse error must still be shown, not swallowed by the new redaction path");
});

test("runCli (CLI process): a generic UNC share root in an argument error is refused on stderr", () => {
  const stray = String.raw`\\fileserver\team-share`;
  const result = spawnSync(process.execPath, [CLI_PATH, `--out=${stray}`, "--label", "probe", "--", "node", "-v"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.ok(!result.stderr.includes(stray), "stderr must not leak the generic UNC path from argv");
  assert.match(result.stderr, /refused to print the argument error/);
});

// --- NVA-B-REDFIX-2 F-B: the fail-closed backstop (findResidualHostPath) used to cover only the
// artifact BODY written by captureEvidence -- every message runCli() prints on its own (the
// success line and all three error paths) bypassed it, so an --out resolving outside both
// repoRoot and homeDir (and matching a covered shape) rendered unredacted on the CLI channel. ---

test("runCli (CLI process): the success line refuses to print an --out path that resolves outside repoRoot/homeDir and matches a covered shape, but preserves the wrapped exit code (F-B)", () => {
  const repoDir = mkdtempSync(join(tmpdir(), "capture-evidence-fb-repo-"));
  const outsideDir = mkdtempSync(join(tmpdir(), "capture-evidence-fb-outside-"));
  try {
    spawnSync("git", ["init"], { cwd: repoDir, encoding: "utf8" });
    // Embeds a literal "/home/" segment inside an otherwise ordinary tmp path -- entirely
    // synthetic, never a real host path, but shaped to match the posix-home backstop pattern
    // while staying outside both repoRoot (repoDir) and the real process homeDir.
    const outPath = join(outsideDir, "home", "nested", "evidence.txt");
    const result = spawnSync(
      process.execPath,
      [CLI_PATH, "--out", outPath, "--label", "probe-fb-success", "--", "node", "-e", "console.log('ok'); process.exit(0);"],
      { cwd: repoDir, encoding: "utf8" },
    );
    assert.equal(result.status, 0, "the wrapped command's own exit code must survive even when its path cannot be safely printed");
    assert.ok(!result.stdout.includes(outPath), "stdout must not leak the raw out-of-root absolute path");
    assert.match(result.stdout, /cannot be safely printed/);
    assert.match(result.stdout, /wrapped exit code 0/);
    assert.ok(existsSync(outPath), "the artifact must still have been written to disk -- only the PRINTED line is refused, not the write");
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test("runCli (CLI process): a filesystem error naming an out-of-root path matching a covered shape is never printed raw on stderr (F-B, error-channel backstop)", () => {
  const repoDir = mkdtempSync(join(tmpdir(), "capture-evidence-fb-repo-"));
  const outsideDir = mkdtempSync(join(tmpdir(), "capture-evidence-fb-outside-"));
  try {
    spawnSync("git", ["init"], { cwd: repoDir, encoding: "utf8" });
    // A FILE (not a directory) sitting where captureEvidence needs to mkdir a directory forces an
    // ENOTDIR whose message names the failing absolute path -- again shaped with a literal
    // "/home/" segment, outside both repoRoot and the real process homeDir.
    const blockerPath = join(outsideDir, "home");
    writeFileSync(blockerPath, "");
    const outPath = join(blockerPath, "nested", "evidence.txt");
    const result = spawnSync(
      process.execPath,
      [CLI_PATH, "--out", outPath, "--label", "probe-fb-error", "--", "node", "-e", "process.exit(0);"],
      { cwd: repoDir, encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.ok(!result.stderr.includes(outPath), "stderr must not leak the raw out-of-root absolute path");
    assert.match(result.stderr, /refused to print the error/);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

// --- NVA-B-REDFIX-2 F-E: captureEvidence() resolved `out` against the implicit process.cwd(),
// ignoring its own `cwd` parameter -- a caller whose `cwd` differs from the running process's own
// directory got a relative `out` silently placed in the wrong location. ---

test("captureEvidence: a relative `out` resolves against the given `cwd`, not the implicit process.cwd() (F-E)", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-fe-cwd-"));
  try {
    const { out } = captureEvidence({
      command: ["node", "-e", "console.log('ok'); process.exit(0);"],
      label: "fe-relative-out",
      out: "evidence.txt",
      cwd: workDir,
      repoRoot: syntheticRoot("repo"),
      homeDir: syntheticRoot("home"),
    });
    assert.equal(out, join(workDir, "evidence.txt"), "a relative out must resolve against the caller's cwd, not process.cwd()");
    assert.ok(existsSync(join(workDir, "evidence.txt")), "the artifact must land inside the caller's cwd");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

// --- EVID-T: the evidence header pins the commit/tree identity the command ran against
// (backlog 2026-10-08-evidence-artifacts-carry-no-commit-identity, dispatcher ruling 36). ---

function gitIn(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function makeTempRepo() {
  const dir = mkdtempSync(join(tmpdir(), "capture-evidence-evidt-"));
  gitIn(dir, ["init"]);
  writeFileSync(join(dir, "tracked.txt"), "one\n");
  gitIn(dir, ["add", "tracked.txt"]);
  gitIn(dir, ["-c", "user.name=EvidT", "-c", "user.email=evidt@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "init"]);
  return dir;
}

function runCliIn(cwd, childScript) {
  const result = spawnSync(
    process.execPath,
    [CLI_PATH, "--out", "evidence.txt", "--label", "evid-t", "--", "node", "-e", childScript],
    { cwd, encoding: "utf8" },
  );
  return { result, artifact: existsSync(join(cwd, "evidence.txt")) ? readFileSync(join(cwd, "evidence.txt"), "utf8") : null };
}

test("EVID-T: header carries head equal to git rev-parse HEAD", () => {
  const dir = makeTempRepo();
  try {
    const { result, artifact } = runCliIn(dir, "process.exit(0)");
    assert.equal(result.status, 0, result.stderr);
    assert.ok(artifact, "artifact must be written");
    assert.ok(artifact.split("\n").includes(`head: ${gitIn(dir, ["rev-parse", "HEAD"])}`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EVID-T: header carries tree equal to git rev-parse HEAD^{tree}", () => {
  const dir = makeTempRepo();
  try {
    const { result, artifact } = runCliIn(dir, "process.exit(0)");
    assert.equal(result.status, 0, result.stderr);
    assert.ok(artifact, "artifact must be written");
    assert.ok(artifact.split("\n").includes(`tree: ${gitIn(dir, ["rev-parse", "HEAD^{tree}"])}`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EVID-T: dirty is false on a clean repository", () => {
  const dir = makeTempRepo();
  try {
    const { artifact } = runCliIn(dir, "process.exit(0)");
    assert.ok(artifact, "artifact must be written");
    assert.ok(artifact.split("\n").includes("dirty: false"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EVID-T: dirty is true after a tracked file is modified", () => {
  const dir = makeTempRepo();
  try {
    writeFileSync(join(dir, "tracked.txt"), "two\n");
    const { artifact } = runCliIn(dir, "process.exit(0)");
    assert.ok(artifact, "artifact must be written");
    assert.ok(artifact.split("\n").includes("dirty: true"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EVID-T: outside a Git repository the three identity lines read unavailable", () => {
  const dir = mkdtempSync(join(tmpdir(), "capture-evidence-evidt-nogit-"));
  try {
    // The CLI refuses a non-Git cwd (findRepoRoot), so the contract is pinned on the function
    // with an explicit repoRoot, exactly as the existing redaction tests do.
    captureEvidence({
      command: ["node", "-e", "process.exit(0)"],
      label: "evid-t",
      out: "evidence.txt",
      cwd: dir,
      repoRoot: syntheticRoot("repo"),
      homeDir: syntheticRoot("home"),
    });
    const lines = readFileSync(join(dir, "evidence.txt"), "utf8").split("\n");
    assert.ok(lines.includes("head: unavailable"));
    assert.ok(lines.includes("tree: unavailable"));
    assert.ok(lines.includes("dirty: unavailable"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EVID-T: a child exiting 3 still records exitCode 3 and the CLI exits 3", () => {
  const dir = makeTempRepo();
  try {
    const { result, artifact } = runCliIn(dir, "process.exit(3)");
    assert.equal(result.status, 3);
    assert.ok(artifact, "artifact must be written");
    assert.ok(artifact.split("\n").includes("exitCode: 3"));
    assert.match(artifact, /^head: [0-9a-f]{40}$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EVID-T / T60 characterisation pin (TR-I-T, GREEN today): one artifact header carries head, tree and dirty together, in order", () => {
  // TOILRES row T60 reported "captures carry no commit identity". The identity lines landed first
  // (the EVID-T cases above and the header regex near the top of this file), so this case is a
  // characterisation pin, not a RED one. The overlap with the single-field cases is intentional:
  // it asserts all three on ONE artifact, from a dirty fixture, so a later change that drops or
  // reorders any of the three fails here with the whole header in the diff.
  const dir = makeTempRepo();
  try {
    writeFileSync(join(dir, "tracked.txt"), "two\n");
    const { result, artifact } = runCliIn(dir, "process.exit(0)");
    assert.equal(result.status, 0, result.stderr);
    assert.ok(artifact, "artifact must be written");
    const lines = artifact.split("\n");
    const header = lines.slice(0, lines.indexOf("--- stdout ---"));
    assert.deepEqual(header.map((entry) => entry.slice(0, entry.indexOf(":"))), ["command", "label", "exitCode", "head", "tree", "dirty"]);
    assert.deepEqual(header.slice(3), [
      `head: ${gitIn(dir, ["rev-parse", "HEAD"])}`,
      `tree: ${gitIn(dir, ["rev-parse", "HEAD^{tree}"])}`,
      "dirty: true",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// C66 WP-2 (PO 2026-11-25): the CORE has no default bound; only the Goldfish-facing CLI applies 600 s.
// A timed-out run is no longer "throw, write nothing": the artifact is written with the partial
// output and the caller is told it timed out (AC-175: a fresh bounded attempt leaves evidence).
test("C66 WP-2: captureEvidence on timeout writes the partial output and reports timedOut", () => {
  const workDir = mkdtempSync(join(tmpdir(), "capture-evidence-timeout-"));
  try {
    const outPath = join(workDir, "timed-out.txt");
    const result = captureEvidence({
      command: ["node", "-e", "process.stdout.write('partial-line\\n'); setTimeout(() => {}, 10000);"],
      label: "timeout-hang",
      out: outPath,
      repoRoot: syntheticRoot("repo"),
      homeDir: syntheticRoot("home"),
      timeoutMs: 1000,
    });
    assert.equal(result.timedOut, true);
    assert.notEqual(result.exitCode, 0);
    const artifact = readFileSync(outPath, "utf8");
    assert.match(artifact, /partial-line/u);
    assert.match(artifact, /CAPTURE-TIMEOUT/u);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("C66 WP-2: the core passes no timeout to the spawn when the caller gives none", () => {
  let seen = null;
  spawnEvidenceCommand(["node", "--version"], {
    spawnSyncFn: (_exe, _args, options) => { seen = options; return { status: 0, stdout: "", stderr: "" }; },
  });
  assert.equal(seen.timeout, undefined, "no default bound in the core");
});

test("C66 WP-2: the CLI default is 600 s, an explicit --timeout wins, the accepted maximum is 14400 s", () => {
  assert.equal(DEFAULT_CAPTURE_TIMEOUT_MS, 600_000);
  assert.equal(resolveCliTimeoutMs(parseArgs(["--out", "e.txt", "--label", "r", "--", "node", "--version"])), 600_000);
  assert.equal(resolveCliTimeoutMs(parseArgs(["--out", "e.txt", "--label", "r", "--timeout", "45", "--", "node", "--version"])), 45_000);
  assert.equal(parseArgs(["--out", "e.txt", "--label", "r", "--timeout", "14400", "--", "node", "--version"]).timeoutMs, 14_400_000);
  assert.throws(() => parseArgs(["--out", "e.txt", "--label", "r", "--timeout", "14401", "--", "node", "--version"]), /--timeout must be an integer/u);
});

test("C66 WP-2: the CLI exits non-zero with one CAPTURE-TIMEOUT line and keeps the partial artifact", () => {
  const dir = makeTempRepo();
  try {
    const result = spawnSync(
      process.execPath,
      [CLI_PATH, "--out", "evidence.txt", "--label", "to", "--timeout", "1", "--", "node", "-e", "process.stdout.write('before-hang\\n'); setTimeout(() => {}, 20000);"],
      { cwd: dir, encoding: "utf8" },
    );
    assert.notEqual(result.status, 0);
    const lines = result.stderr.split("\n").filter((line) => line !== "");
    assert.equal(lines.length, 1, result.stderr);
    assert.match(lines[0], /^CAPTURE-TIMEOUT/u);
    assert.match(lines[0], /node/u);
    assert.match(lines[0], /\b1s\b/u);
    assert.match(readFileSync(join(dir, "evidence.txt"), "utf8"), /before-hang/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C66 WP-2: a timeout ends the whole process tree, not only the direct child", { skip: process.platform === "win32" }, async () => {
  const dir = makeTempRepo();
  try {
    const grandchild = "require('fs').writeFileSync('gc.pid', String(process.pid)); setTimeout(() => {}, 60000);";
    const parent = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore' }); setTimeout(() => {}, 60000);`;
    const result = spawnSync(
      process.execPath,
      [CLI_PATH, "--out", "evidence.txt", "--label", "tree", "--timeout", "2", "--", "node", "-e", parent],
      { cwd: dir, encoding: "utf8" },
    );
    assert.notEqual(result.status, 0, result.stderr);
    const pid = Number.parseInt(readFileSync(join(dir, "gc.pid"), "utf8"), 10);
    let alive = true;
    for (let i = 0; i < 20 && alive; i += 1) {
      try { process.kill(pid, 0); await new Promise((r) => setTimeout(r, 100)); }
      catch { alive = false; }
    }
    if (alive) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
    assert.equal(alive, false, "the grandchild must be gone after the timeout");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C55: parseArgs accepts --timeout <seconds> (1..14400) and rejects out-of-range values", () => {
  const parsed = parseArgs(["--out", "scratch/ev.txt", "--label", "run", "--timeout", "45", "--", "node", "--version"]);
  assert.equal(parsed.timeoutMs, 45_000);
  const defaultParsed = parseArgs(["--out", "scratch/ev.txt", "--label", "run", "--", "node", "--version"]);
  assert.equal(defaultParsed.timeoutMs, undefined);
  for (const bad of ["0", "-5", "abc", "14401", "12.5"]) {
    assert.throws(
      () => parseArgs(["--out", "scratch/ev.txt", "--label", "run", "--timeout", bad, "--", "node", "--version"]),
      /--timeout must be an integer/u,
      bad,
    );
  }
});

// C72 W1-B (C39): a long run says it is alive: one `still running after N s` line on stderr per heartbeat period (60 s by default; the test shortens it).
test("C72 W1-B: the CLI prints a still-running line on stderr while the child runs, and none for a run shorter than the period", () => {
  const dir = makeTempRepo();
  try {
    const env = { ...process.env, PIPELINE_CAPTURE_HEARTBEAT_SECONDS: "1" };
    const slow = spawnSync(process.execPath, [CLI_PATH, "--out", "evidence.txt", "--label", "hb", "--", "node", "-e", "setTimeout(() => {}, 2600);"], { cwd: dir, encoding: "utf8", env });
    assert.equal(slow.status, 0, slow.stderr);
    const lines = slow.stderr.split("\n").filter((line) => /still running after/u.test(line));
    assert.ok(lines.length >= 2, slow.stderr);
    assert.match(lines[0], /still running after 1 s/u);
    const quick = spawnSync(process.execPath, [CLI_PATH, "--out", "evidence2.txt", "--label", "hb", "--", "node", "-e", "process.exit(0)"], { cwd: dir, encoding: "utf8", env: { ...env, PIPELINE_CAPTURE_HEARTBEAT_SECONDS: "30" } });
    assert.equal(quick.stderr, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
