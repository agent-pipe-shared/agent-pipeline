// SPDX-License-Identifier: SUL-1.0
// C71-GP (ADR-0127 Decision 2) delivery check: the held patch exists, touches only the briefed files and carries the briefed behaviour in its text.
// It does not run git apply: the patch is a delta on candidate 70, every C71 slice through S3 and R4, and the Elephant fixes up to c71-int afc8adeb (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-gp-guard-push-reads-its-context-and-runs-in-process-in-the-adapters.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-push.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-1.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-2.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-3.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.test.mjs",
]);

const text = () => readFileSync(PATCH, "utf8");

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", () => {
  const touched = [...text().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
  for (const path of ALLOWED) assert.ok(touched.includes(path), `the patch must touch ${path}`);
});

test("guard-push is registered in the adapters' in-process table and the adapters themselves are untouched", () => {
  const patch = text();
  assert.match(patch, /^\+\s*"guard-push\.mjs": exportsEvaluator,/mu, "IN_PROCESS carries guard-push.mjs");
  assert.doesNotMatch(patch, /^diff --git a\/\S*(?:hooks\.json|codex-pretool-guard\.mjs|antigravity-pretool-guard[^ ]*|guard-run\.mjs|pretool-guard-table\.mjs|pretool-dispatch\.mjs) /mu, "hooks.json, the table, the dispatcher and the adapters are other steps");
});

test("the push files read env and root through the context and the new cases are in the suite", () => {
  const patch = text();
  assert.match(patch, /^\+const procCtx = \{ env: ctx\?\.env \?\? process\.env, cwd: ctx\?\.cwd \?\? process\.cwd\(\) \};/mu, "guard-push.mjs builds procCtx from ctx with the process as default");
  assert.match(patch, /^\+export function fallbackProjectDir\(procCtx\) \{/mu, "fallbackProjectDir takes the context");
  assert.match(patch, /^\+.*GIT_SSH_COMMAND/mu, "the GIT_SSH_COMMAND case is in the patch");
  for (const id of ["GP-ADMITTED", "GP-REFUSED", "GP-UNENROLLED", "GP-SSH-ENV", "GP-CHILD-ENV", "GP-SPAWN-ENV"]) {
    assert.match(patch, new RegExp(`^\\+.*${id}`, "mu"), `the suite carries ${id}`);
  }
});
