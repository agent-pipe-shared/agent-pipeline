// SPDX-License-Identifier: SUL-1.0
/**
 * CLI entry test for gitleaks-repair-ignore.mjs: invoked as a process (including on native
 * Windows), the entry check must run main() instead of exiting 0 silently.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, openSync as openCompletionDescriptor, rmSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";

const completionCases = [];
function test(name, run) {
  if (typeof name !== "string" || typeof run !== "function") throw new TypeError("invalid callback registration");
  completionCases.push({ id: "GLCLI" + String(completionCases.length + 1).padStart(3, "0"), name, run });
}

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "gitleaks-repair-ignore.mjs");

test("CLI with no arguments runs main and reports the missing flags", () => {
  const cwd = mkdtempSync(join(tmpdir(), "glcli-"));
  try {
    const result = spawnSync(process.execPath, [SCRIPT], { cwd, encoding: "utf8" });
    assert.equal(result.status, 1, `stdout=${result.stdout} stderr=${result.stderr}`);
    assert.match(result.stderr, /missing required flag\(s\)/u);
    for (const flag of ["--help", "-h"]) {
      const help = spawnSync(process.execPath, [SCRIPT, flag], { cwd, encoding: "utf8" });
      assert.equal(help.status, 0, `${flag}: stdout=${help.stdout} stderr=${help.stderr}`);
      assert.match(help.stdout, /^usage: node gitleaks-repair-ignore\.mjs --prepare-gate/u);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

// C68 D6 (R11): "unknown or duplicate selector" named neither the flag nor what is accepted, and the `--name=value` spelling was refused as unknown.
// The selector forms the diagnostic prints (`--path`, `--rule`, `--column`, `--old-line`, `--line`, the two files) are all accepted, in either spelling.
const cliRun = (args) => {
  const cwd = mkdtempSync(join(tmpdir(), "glcli-sel-"));
  try { return spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" }); } finally { rmSync(cwd, { recursive: true, force: true }); }
};

test("C68 D6 an unknown selector is named with the accepted selectors, and a repeated one is named as a duplicate", () => {
  const unknown = cliRun(["--selector", "x"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown selector --selector/u);
  assert.match(unknown.stderr, /accepted: .*--path.*--rule.*--column.*--old-line.*--line/u);
  const duplicate = cliRun(["--path", "a.js", "--path", "b.js"]);
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /duplicate selector --path/u);
});

test("C68 D6 the --name=value spelling of every selector is accepted and means the same as the two-token spelling", () => {
  const spaced = cliRun(["--path", "src/game.js", "--rule", "generic-api-key", "--column", "8", "--old-line", "2"]);
  const equals = cliRun(["--path=src/game.js", "--rule=generic-api-key", "--column=8", "--old-line=2"]);
  assert.equal(equals.status, 1);
  assert.equal(equals.stderr, spaced.stderr, "same missing-flag report in both spellings");
  assert.match(equals.stderr, /missing required flag\(s\): --gate-file, --reviewed-value-file/u);
  assert.match(cliRun(["--column=eight"]).stderr, /invalid positive integer selector/u);
  assert.match(cliRun(["--path="]).stderr, /missing or invalid selector value/u);
  assert.match(cliRun(["--recompute=yes"]).stderr, /unknown selector --recompute/u, "a boolean action takes no value");
});

if (completionCases.length !== 3) throw new Error("case completion count drift: expected 3, got " + completionCases.length);
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openCompletionDescriptor(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: completionCases, fd: completionFd, maxBytes: 65536 });
