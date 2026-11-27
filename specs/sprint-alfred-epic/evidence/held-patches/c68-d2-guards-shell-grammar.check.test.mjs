// SPDX-License-Identifier: SUL-1.0
// C68 D2 (guards and shell grammar): plain node:test check for the held patch. No producer or product run.
// The patch is a delta on top of c68-s7+c68-s1, so it is NOT applied to the repository here: it applies to the real HEAD
// only after those two held patches (see the notes file for the required order).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const PATCH = new URL("./c68-d2-guards-shell-grammar.patch", import.meta.url);

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/commit-message-policy.mjs",
  "plugins/pipeline-core/lib/commit-msg-hook-install-core.mjs",
  "plugins/pipeline-core/scripts/commit-msg-hook-install.mjs",
  "plugins/pipeline-core/lib/stage0-commit-footprint.mjs",
  "plugins/pipeline-core/hooks/guard-el01-tripwire.mjs",
  "plugins/pipeline-core/lib/guard-devplan-policy.mjs",
  "plugins/pipeline-core/lib/guard/control-plane-script-scan.mjs",
  "plugins/pipeline-core/hooks/git-dangerous-policy.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.mjs",
  "plugins/pipeline-core/scripts/verify-journal.mjs",
  "plugins/pipeline-core/lib/guard/denial-route.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/hooks/guard-gate-strength.mjs",
  "plugins/pipeline-core/hooks/guard-testpath.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-2-core.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/passive-read-policy.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-1.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/lib/commit-message-policy.test.mjs",
  "plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs",
  "plugins/pipeline-core/hooks/guard-el01-tripwire.test.mjs",
  "plugins/pipeline-core/lib/guard/control-plane-script-scan.test.mjs",
  "plugins/pipeline-core/hooks/guard-git.test.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.test.mjs",
  "plugins/pipeline-core/scripts/verify-journal.test.mjs",
  "plugins/pipeline-core/lib/guard/denial-telemetry.test.mjs",
  "plugins/pipeline-core/hooks/guard-gate-strength.test.mjs",
  "plugins/pipeline-core/hooks/guard-testpath.test.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane-recovery.test.mjs",
  "plugins/pipeline-core/lib/passive-read-policy.test.mjs",
  "plugins/pipeline-core/hooks/guard-push.test.mjs",
  "plugins/pipeline-core/lib/pins/read-blocks-and-misleading-denial-texts-across-runners.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
]);

test("the C68 D2 held patch exists and is non-empty", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.ok(text.length > 0, "the patch file is empty");
  assert.match(text, /^diff --git /mu);
});

test("the C68 D2 held patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "no file header found in the patch");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed write list: ${outside.join(", ")}`);
});

test("the C68 D2 held patch adds the stage-0 footprint module and wires the commit-msg hook", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.match(text, /^diff --git a\/plugins\/pipeline-core\/lib\/stage0-commit-footprint\.mjs /mu);
  assert.match(text, /stage0CommitFindings/u);
  assert.match(text, /GIT-03-STAGE0-EXCEEDS-BOUND/u);
});
