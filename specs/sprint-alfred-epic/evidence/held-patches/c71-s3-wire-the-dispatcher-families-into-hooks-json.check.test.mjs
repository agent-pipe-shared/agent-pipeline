// SPDX-License-Identifier: SUL-1.0
// C71-S3 (ADR-0127 Decision 2) delivery check: the held patch exists, touches only the briefed files and carries the briefed wiring in its text.
// It does not run git apply: the patch is a delta on candidate 70, every C71 slice through R3a and AA, and the Elephant chores up to c71-int 6ed9a1f5
// (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-s3-wire-the-dispatcher-families-into-hooks-json.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/hooks.json",
  "plugins/pipeline-core/hooks/pretool-guard-table.mjs",
  "plugins/pipeline-core/hooks/hooks-manifest-shape.test.mjs",
  "plugins/pipeline-core/hooks/guard-gate-strength.test.mjs",
  "plugins/pipeline-core/hooks/lifecycle-gate-satisfiability.test.mjs",
  "plugins/pipeline-core/hooks/notebook-write-coverage.test.mjs",
  "plugins/pipeline-core/hooks/hook-governance-scope.test.mjs",
  "plugins/pipeline-core/lib/pins/claude-windows-greenfield-lifecycle-not-walkable.test.mjs",
  "plugins/pipeline-core/lib/pins/powershell-bypasses-onboarding-read-boundary.test.mjs",
  "plugins/pipeline-core/lib/pins/gh-delivery-classifier-is-not-wired.test.mjs",
  "plugins/pipeline-core/lib/pins/pipeline-hooks-act-in-repositories-that-never-opted-in.test.mjs",
  "harness/scripts/wire-dispatch-budget-hook.mjs",
  "harness/scripts/wire-dispatch-budget-hook.test.mjs",
  "harness/scripts/wire-slicing-hook.mjs",
  "harness/scripts/generate-enforcement-doc.mjs",
  "docs/enforcement.md",
  "docs/product-capability-inventory.json",
  "plugins/pipeline-core/lib/installed-plugin-attestation.test.mjs",
]);

const text = () => readFileSync(PATCH, "utf8");

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files (no guard body, dispatcher, adapter or other manifest)", () => {
  const touched = [...text().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
  assert.ok(touched.includes("plugins/pipeline-core/hooks/hooks.json"), "the wiring itself is in the patch");
});

test("hooks.json carries the five dispatcher family entries with --runner claude and leaves the other events and single-guard entries alone", () => {
  const patch = text();
  for (const matcher of ["Edit|Write|NotebookEdit", "Bash|PowerShell", "Read|Grep|Glob", "Task|Agent|Workflow|TodoWrite", "WebFetch|WebSearch|SendMessage"]) {
    // A matcher line may also be diff context (an old entry carried the same string), so the line is looked for added or unchanged.
    assert.ok(patch.includes(`+        "matcher": "${matcher}",`) || patch.includes(`         "matcher": "${matcher}",`), `the family entry ${matcher} is in the new hooks.json`);
  }
  assert.equal([...patch.matchAll(/^\+            "command": "node \\"\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/pretool-dispatch\.mjs\\" --runner claude",$/gmu)].length, 5, "five dispatcher commands, each with --runner claude");
  // The hooks.json part of the patch, without the root `$comment` line (a prose line that names events); every other changed line is a
  // PreToolUse line, so none of them may belong to the advisor or SubagentHandback entries or to another event.
  const section = patch.split(/^diff --git /mu).find((part) => part.startsWith("a/plugins/pipeline-core/hooks/hooks.json ")) ?? "";
  const changed = section.split("\n").filter((line) => /^[-+](?![-+])/u.test(line) && !/^[-+]\s*"\$comment":/u.test(line));
  assert.ok(changed.length > 0, "hooks.json changed lines found");
  // Git may show the advisor and SubagentHandback entries (which move up in the array, text unchanged) as a removed and an added copy:
  // for every line naming one of the unchanged commands the removed lines and the added lines must be the same multiset.
  const kept = changed.filter((line) => /guard-advisor-prohibition|native-goldfish-host|claude-task-output-scope-posttool|stop-suggest|staleness-check|subagent-start-receipt|publication-readback|post-compact|setup-check|codex-session-start|claude-intake/u.test(line));
  const side = (sign) => kept.filter((line) => line.startsWith(sign)).map((line) => line.slice(1)).sort();
  assert.deepEqual(side("-"), side("+"), "advisor, SubagentHandback, PostToolUse, Stop, SessionStart, SubagentStart and SubagentStop are not edited (only moved)");
  assert.ok(kept.length <= 4 && kept.every((line) => /guard-advisor-prohibition|native-goldfish-host --runner claude|native-goldfish-host\.mjs\\" --runner claude/u.test(line)), "only the two single-guard entries move");
  assert.ok(!/^diff --git a\/\S*(?:codex-hooks\.json|antigravity-pretool-guard\S*|codex-pretool-guard\S*|hooks\/guard-[a-z-]+\.mjs|pretool-dispatch\.mjs|guard-run\.mjs) /mu.test(patch), "no guard body, dispatcher, adapter or other manifest");
});

test("the pins are restated on the routing function and the wire scripts patch the table, not an anchored text insert", () => {
  const patch = text();
  // Booleans, not assert.match: a failed match would print the whole patch.
  assert.ok(/^\+export function guardIdsReaching\(/mu.test(patch), "one routing function beside guardsForTool");
  for (const pin of ["hooks-manifest-shape", "guard-gate-strength", "lifecycle-gate-satisfiability", "notebook-write-coverage"]) {
    assert.ok(new RegExp(`^diff --git a/plugins/pipeline-core/hooks/${pin}\\.test\\.mjs `, "mu").test(patch), `${pin} is restated`);
  }
  assert.ok(!/^\+.*HOOKS_ANCHOR = \[/mu.test(patch), "the anchored hooks.json text insert is not added back to the wire script");
});
