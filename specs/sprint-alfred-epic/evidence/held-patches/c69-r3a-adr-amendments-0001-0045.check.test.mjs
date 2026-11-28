// Check for held patch c69-r3a-adr-amendments-0001-0045 (AC-175, closest accepted criterion).
// The patch is a delta on top of held patch c69b; it is NOT applied to the real repository here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c69-r3a-adr-amendments-0001-0045.patch");

const ALLOWED = new Set([
  "docs/adr/README.md",
  "docs/adr/0002-versioning-sha-then-semver.md",
  "docs/adr/0005-quality-gates-dod.md",
  "docs/adr/0006-model-effort-policy.md",
  "docs/adr/0009-session-hygiene-lifecycle.md",
  "docs/adr/0015-self-application.md",
  "docs/adr/0016-git-hosting-github.md",
  "docs/adr/0020-el01-enforcement-goldfish-duty.md",
  "docs/adr/0023-elephant-context-diet.md",
  "docs/adr/0024-critic-staffing-data-based.md",
  "docs/adr/0025-haiku-research-fetcher.md",
  "docs/adr/0026-role-split-elephant-goldfish-critic.md",
  "docs/adr/0027-gate-philosophy.md",
  "docs/adr/0028-manifest-approach.md",
  "docs/adr/0029-file-handoffs-status.md",
  "docs/adr/0035-codex-native-normal-critic.md",
  "docs/adr/0036-runner-honest-profiles-v2.md",
  "docs/adr/0037-batman-bounded-assurance.md",
  "docs/adr/0043-post-go-live-sprint-model.md",
]);

// ADRs that must carry the dated addendum (0016 and 0043 stay unamended: open PO questions).
const AMENDED = ["0002", "0005", "0006", "0009", "0015", "0020", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0035", "0036", "0037"];

function patchText() {
  return readFileSync(patchPath, "utf8");
}

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patchPath), "patch file missing");
  assert.ok(statSync(patchPath).size > 0, "patch file empty");
});

test("the patch touches only the named files", () => {
  const files = [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].map((m) => m[2]);
  assert.ok(files.length > 0, "no files in patch");
  for (const f of files) assert.ok(ALLOWED.has(f), `unexpected file in patch: ${f}`);
});

test("the patch adds the dated addendum to every amended ADR and never touches 0016/0043", () => {
  const text = patchText();
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].map((m) => m[2]);
  for (const n of AMENDED) {
    assert.ok(files.some((f) => f.startsWith(`docs/adr/${n}-`)), `ADR-${n} not in patch`);
  }
  assert.ok(!files.some((f) => f.includes("0016-") || f.includes("0043-")), "0016/0043 must stay unamended");
  const added = (text.match(/^\+## Addendum 2026-11-28 \(0\.7\.0 reconciliation\)$/gm) || []).length;
  assert.equal(added, AMENDED.length, "one addendum heading per amended ADR");
});

test("the patch never deletes original ADR text", () => {
  const removed = patchText().split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---"));
  // only index rows (status column / title) in README and the 0036 status line may change
  for (const l of removed) {
    assert.ok(l.startsWith("-| [") || l.startsWith("-**Status:**"), `unexpected removed line: ${l.slice(0, 80)}`);
  }
});
