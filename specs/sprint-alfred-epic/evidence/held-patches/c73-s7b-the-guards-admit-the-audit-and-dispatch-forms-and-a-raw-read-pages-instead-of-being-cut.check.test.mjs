// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s7b-the-guards-admit-the-audit-and-dispatch-forms-and-a-raw-read-pages-instead-of-being-cut (C73 S7b; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the repository state PLUS the held patch c73-int2 head 3788f571a (C72b + S1, S1b, S2, S3, S5a, S5c, R2, S4b, S4a, S4c, S5b, S5d, S6, int fixes, S4d, int fix, S7, R1), so this
// check does NOT run `git apply` against the repository: it asserts that the patch exists, is non-empty, touches only the briefed files plus the two suites the split creates, and carries the
// load-bearing pieces. The behaviour is pinned by the cases inside the patch (guard-lifecycle-ready, Codex and Antigravity guard suites, and the split recovery suites).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s7b-the-guards-admit-the-audit-and-dispatch-forms-and-a-raw-read-pages-instead-of-being-cut.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/grammar-denials.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "harness/scripts/generate-agent-obligations.mjs",
  "templates/prompts/agent-obligations.md",
  "plugins/pipeline-core/templates/prompts/agent-obligations.md",
  "plugins/pipeline-core/scripts/land-wave.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery.mjs",
  "plugins/pipeline-core/lib/runner-transcript-recovery-cli-support.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery.test.mjs",
  // The split of the oversized recovery suite (the only two new files allowed).
  "plugins/pipeline-core/scripts/runner-transcript-recovery-export.test.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery-hosts.test.mjs",
]);

const patch = () => readFileSync(patchPath, "utf8");
const touchedFiles = () => [...patch().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files and the two suites of the split", () => {
  const touched = touchedFiles();
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  for (const required of [
    "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs", "plugins/pipeline-core/lib/guard/command-catalogue.mjs", "harness/scripts/generate-agent-obligations.mjs",
    "templates/prompts/agent-obligations.md", "plugins/pipeline-core/templates/prompts/agent-obligations.md", "plugins/pipeline-core/scripts/runner-transcript-recovery-export.test.mjs",
    "plugins/pipeline-core/scripts/runner-transcript-recovery-hosts.test.mjs", "plugins/pipeline-core/scripts/runner-transcript-recovery.mjs",
  ]) assert.ok(touched.includes(required), `${required} is part of the patch`);
});

test("the patch admits the audit verb and --dispatch, names --dispatch in the generated synopsis, and never admits --exclude-session for the audit", () => {
  const text = patch();
  assert.match(text, /^\+\s+if \(args\[0\] === "audit"\) \{/mu, "the audit branch of the transcript recovery argv");
  assert.match(text, /^\+.*flag === "--dispatch" && HOST_COMMIT_RECOVER_DISPATCH_ID\.test/mu, "the --dispatch alternative of land-wave");
  assert.match(text, /^\+- `node <plugin-root>\/scripts\/land-wave\.mjs plan\|apply --root <repo> \(--wave <manifest file> \| --dispatch <id> \[--dispatch <id>\.\.\.\]/mu, "the generated synopsis names --dispatch");
  const audit = /^\+\s+if \(args\[0\] === "audit"\) \{[\s\S]*?\n\+\s+\}\n/mu.exec(text)?.[0] ?? "";
  assert.ok(audit.length > 0 && !audit.includes("--exclude-session"), "the admitted audit branch does not name --exclude-session");
});
