// SPDX-License-Identifier: SUL-1.0
// C71-R3A (ADR-0127 Decision 2) delivery check: the held patch exists, touches only the briefed files and carries the briefed behaviour in its text.
// It does not run git apply: the patch is a delta on candidate 70, every C71 slice through C71-Z, AB and R3b (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-r3a-dispatcher-table-uses-every-evaluator-and-a-guard-never-silently-skips.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/pretool-guard-table.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.parity.test.mjs",
  "plugins/pipeline-core/hooks/guard-testpath.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.mjs",
  "plugins/pipeline-core/hooks/guard-onboarding-consent-lock.mjs",
  "plugins/pipeline-core/hooks/guard-el01-tripwire.mjs",
  "plugins/pipeline-core/hooks/guard-gate-strength.mjs",
  "plugins/pipeline-core/hooks/guard-worktree-isolation.mjs",
  "plugins/pipeline-core/hooks/guard-git.mjs",
  "plugins/pipeline-core/hooks/guard-push.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-host-support.mjs",
  "plugins/pipeline-core/hooks/guard-evaluate-equality-launch.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "harness/verify-suites.json",
]);

const text = () => readFileSync(PATCH, "utf8");

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", () => {
  const touched = [...text().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
});

test("the five rows are switched to their modules, every extracted guard decides its launch with import.meta.main and refuses where nothing can tell, hooks.json and the adapters stay untouched", () => {
  const patch = text();
  for (const file of ["guard-gate-strength.mjs", "guard-worktree-isolation.mjs", "guard-git.mjs", "guard-push.mjs", "guard-dispatch.mjs"]) {
    assert.match(patch, new RegExp(`^\\+.*module: "${file.replace(".", "\\.")}"`, "mu"), `the table row names ${file}`);
  }
  assert.equal([...patch.matchAll(/^\+const LAUNCHED_AS_HOOK = import\.meta\.main \?\? /gmu)].length, 10, "the nine extracted guards and the dispatcher decide with import.meta.main");
  assert.ok([...patch.matchAll(/GUARD-LAUNCH-UNDETERMINED/gu)].length >= 10, "the nine guards and the dispatcher refuse a launch nothing can tell");
  assert.match(patch, /^\+  const ctx = \{ raw, env, cwd, runner, cache, onCallExit/mu, "the dispatcher hands a registrar for the exit listeners of the whole call");
  assert.match(patch, /^\+.*liveStreams: true/mu, "the direct entry of guard-dispatch writes its phase marks live again");
  assert.doesNotMatch(patch, /^diff --git a\/\S*(?:hooks\.json|codex-pretool-guard\.mjs|antigravity-pretool-guard[^ ]*|guard-run\.mjs|adapter-guard-evaluate\.mjs) /mu, "the wiring and the adapters are other steps");
});
