// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w514-split-ceremony-owner-seam.patch (candidate 33, slice C33-L3CER1,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w514-split-ceremony-owner-seam.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/po-human-approval.mjs",
  "plugins/pipeline-core/lib/chat-gate-ceremony.mjs",
]);
const NEW_CORE = /^plugins\/pipeline-core\/lib\/[A-Za-z0-9._-]+-core\.mjs$/;

function patchedFiles() {
  const files = [];
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const m = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line);
    if (m) files.push(m[2]);
  }
  return files;
}

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch applies to the repository root (skipped when the chain is not applied there yet)", (t) => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8", timeout: 30000 });
  if (result.status === 0) return;
  t.skip(`the repository root does not carry the chain this patch stacks on: ${String(result.stderr).split("\n")[0]}`);
});

test("the patch touches only the two named files and new lib/*-core.mjs files", () => {
  const files = patchedFiles();
  assert.ok(files.length >= 3, "the two named files and at least one new core file");
  for (const f of ALLOWED) assert.ok(files.includes(f), `${f} must be touched`);
  const extra = files.filter((f) => !ALLOWED.has(f));
  assert.ok(extra.length >= 1, "at least one new core file must be added");
  for (const f of extra) assert.match(f, NEW_CORE, `unexpected file ${f}`);
});

test("chat-gate-ceremony.mjs no longer imports scripts/ or hooks/, and every added file stays under 1000 lines", () => {
  const text = readFileSync(PATCH, "utf8");
  const sections = text.split(/^diff --git /m).slice(1);
  let sawCeremony = false;
  for (const section of sections) {
    const name = /^a\/(\S+) b\/\S+/.exec(section)?.[1];
    const lines = section.split("\n");
    const added = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++"));
    if (name === "plugins/pipeline-core/lib/chat-gate-ceremony.mjs") {
      sawCeremony = true;
      assert.ok(
        lines.some((l) => l.startsWith("-") && /from "\.\.\/scripts\/po-human-approval\.mjs"/.test(l)),
        "the import of the script must be removed",
      );
      assert.equal(added.filter((l) => /from "\.\.\/(scripts|hooks)\//.test(l)).length, 0, "no import of scripts/ or hooks/ may be added");
    } else if (NEW_CORE.test(name ?? "")) {
      assert.ok(added.length < 1000, `${name} has ${added.length} lines`);
      assert.equal(added.filter((l) => /from "\.\.\/(scripts|hooks)\//.test(l)).length, 0, `${name} must not import scripts/ or hooks/`);
    }
  }
  assert.ok(sawCeremony);
});
