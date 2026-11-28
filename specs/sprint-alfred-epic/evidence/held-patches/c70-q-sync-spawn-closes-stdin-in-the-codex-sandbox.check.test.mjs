// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c70-q-sync-spawn-closes-stdin-in-the-codex-sandbox (candidate 70, slice Q, intake X3, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the
// held patch C70 waves 1 to 6 + the ADR-0056 T1 addendum (the clone base commit), so it applies only after those (see the notes file for the order); the behaviour is pinned by
// plugins/pipeline-core/lib/sync-process.test.mjs and by scripts/codex-sandbox-replay.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c70-q-sync-spawn-closes-stdin-in-the-codex-sandbox.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/sync-process.mjs",
  "plugins/pipeline-core/lib/sync-process.test.mjs",
  "scripts/codex-sandbox-replay.mjs",
  "docs/operating-tools.md",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-plugin-core.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-hooks-core.mjs",
  "plugins/pipeline-core/lib/node-sandbox-probe.mjs",
  "plugins/pipeline-core/scripts/toolchain-preflight.mjs",
  "plugins/pipeline-core/lib/tool-identity-core.mjs",
  "plugins/pipeline-core/scripts/security-readiness/probe-retry.mjs",
  "plugins/pipeline-core/lib/gitleaks-core.mjs",
  "plugins/pipeline-core/scripts/security-adapters/semgrep.mjs",
  "plugins/pipeline-core/scripts/security-adapters/osv-scanner.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-b.mjs",
  "docs/guard-maintenance-window-threat-model.md",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
