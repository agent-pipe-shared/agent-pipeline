// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s7c-the-guard-follow-ups-of-s7b-s8-and-s12-land-and-the-new-suites-are-registered (C73 S7c; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the repository state PLUS the held patch c73-int2 head 26d79f26d (all C73 slices so far incl. S8, S12, S7b and their int fixes), so this check does NOT run
// `git apply` against the repository: it asserts that the patch exists, is non-empty, touches only the briefed files and carries the load-bearing pieces. The behaviour is pinned by the
// cases inside the patch (read-command-diagnosis, guard-lifecycle-ready, onboarding-consent-mark and the registration pins).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s7c-the-guard-follow-ups-of-s7b-s8-and-s12-land-and-the-new-suites-are-registered.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "harness/scripts/generate-agent-obligations.mjs",
  "templates/prompts/agent-obligations.md",
  "plugins/pipeline-core/templates/prompts/agent-obligations.md",
  "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
  "plugins/pipeline-core/lib/guard/write-scope.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/guard-land-wave-catalogue.test.mjs",
  "plugins/pipeline-core/scripts/onboarding-consent-mark.test.mjs",
  "harness/scripts/verify.mjs",
  "harness/verify-suites.json",
  "docs/product-capability-inventory.json",
  "plugins/pipeline-core/skills/pipeline-start/references/transcript-forensics.md",
]);

const patch = () => readFileSync(patchPath, "utf8");
const touchedFiles = () => [...patch().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = touchedFiles();
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  for (const required of [
    "plugins/pipeline-core/lib/grammar-denials-core.mjs", "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs", "plugins/pipeline-core/lib/guard/write-scope.mjs",
    "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs", "plugins/pipeline-core/scripts/onboarding-consent-mark.test.mjs",
  ]) assert.ok(touched.includes(required), `${required} is part of the patch`);
});

test("the patch carries the grammar row, the --root alias admission and the decline text with the quote slot, and never the old retry loop", () => {
  const text = patch();
  assert.match(text, /^\+\s+spelling: "a bounded blob-hash pipeline: \\"git \[--no-pager\] cat-file \(blob\|-p\) <rev> \| sha256sum\\"/mu, "the grammar row");
  assert.match(text, /^\+\s+const repoFlag = args\[1\] === "--repo" \|\| args\[1\] === "--root";/mu, "the --root alias is admitted in the --repo position");
  assert.match(text, /^\+.*--answer no --quote "<the-user-answer-verbatim>"/mu, "the decline command carries the quote slot");
  assert.match(text, /^-\s+\+ "After recording yes or no, retry the identical write action/mu, "the old retry loop is removed");
  assert.doesNotMatch(text, /^\+\s+\+ "After recording yes or no, retry the identical write action/mu, "the old retry loop is not re-added");
});
