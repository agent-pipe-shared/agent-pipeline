// SPDX-License-Identifier: SUL-1.0
// C72 W1-B (AC-264 closest accepted criterion; intake rows B5, B12): the dispatch preparation CLIs explain themselves.
//   1. `--help` alone prints the usage and exits 0 without running anything (the same shape in all four preparation CLIs).
//   2. The Codex preparation says why it chose full-text delivery and names the one switch that changes it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const script = (name) => join(HERE, name);

test("C72 W1-B: --help alone prints the usage on stdout, exits 0 and runs nothing, in every preparation CLI", () => {
  const cwd = mkdtempSync(join(tmpdir(), "cli-help-"));
  try {
    for (const name of ["module-slice-proposal.mjs", "commit-pipeline-owned.mjs", "prepare-dispatch.mjs", "slice-queue.mjs"]) {
      for (const flag of ["--help", "-h"]) {
        const run = spawnSync(process.execPath, [script(name), flag], { cwd, encoding: "utf8" });
        assert.equal(run.status, 0, `${name} ${flag}: ${run.stdout}${run.stderr}`);
        assert.match(run.stdout, /usage/iu, `${name} ${flag} prints the usage`);
        assert.equal(run.stderr, "", `${name} ${flag} prints nothing on stderr`);
        assert.doesNotMatch(run.stdout, /"ok":\s*false|"status":\s*"refused"/u, `${name} ${flag} is help, not a refusal`);
      }
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("C72 W1-B: --help with other arguments is still an ordinary argument refusal (help never swallows a real call)", () => {
  const run = spawnSync(process.execPath, [script("module-slice-proposal.mjs"), "--help", "--prd", "x"], { encoding: "utf8" });
  assert.equal(run.status, 2, run.stdout);
});

test("C72 W1-B: the Codex preparation says why it chose full-text delivery and names the switch, in one line; the default stays full text", () => {
  const root = mkdtempSync(join(tmpdir(), "cli-help-codex-"));
  try {
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, "scratch", "b.md"), "# briefing\n");
    const run = spawnSync(process.execPath, [script("codex-native-dispatch-prepare.mjs"), "prepare", "--root", root, "--briefing", "scratch/b.md"], { cwd: root, encoding: "utf8", env: { ...process.env, PIPELINE_CODEX_BRIEFING_BY_REFERENCE: "" } });
    const out = JSON.parse(run.stdout.trim().split("\n").pop());
    assert.equal(out.status, "not-applicable", run.stdout);
    assert.equal(out.briefingDelivery, "full-text", "the default is unchanged");
    assert.equal(typeof out.briefingDeliveryNote, "string");
    assert.ok(!out.briefingDeliveryNote.includes("\n"), "one line");
    assert.match(out.briefingDeliveryNote, /PIPELINE_CODEX_BRIEFING_BY_REFERENCE=supported/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
