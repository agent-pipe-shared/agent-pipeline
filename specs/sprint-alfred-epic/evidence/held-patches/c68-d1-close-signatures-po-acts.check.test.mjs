// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d1-close-signatures-po-acts (candidate 68, bundle D1, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the
// held patch c68-s7 + c68-s1 (the clone base commit), so it applies only after those two (see the notes file for the order); the behaviour is pinned by the cases the
// patch adds to the close, finish-feature, approval card, Antigravity hook, finalizer, signature round trip, push, human-approval and machine-plane suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d1-close-signatures-po-acts.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/close-coordinator-support.mjs",
  "plugins/pipeline-core/lib/design-approval-binding.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.mjs",
  "plugins/pipeline-core/lib/critic-acknowledgement.mjs",
  "plugins/pipeline-core/lib/critical-action-approval-card.mjs",
  "plugins/pipeline-core/lib/close-critic-disposition.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/lib/critic-source-return.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer-cli-support.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-1.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-6.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-7.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-11.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-12.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-16.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  "plugins/pipeline-core/scripts/proof-wait.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-1.mjs",
  "plugins/pipeline-core/lib/machine-plane.mjs",
  "plugins/pipeline-core/lib/critic-route-assurance.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/happy-path.md",
  "plugins/pipeline-core/skills/pipeline-start/references/antigravity-feature-close.md",
  "plugins/pipeline-core/skills/pipeline-start/references/push-approval.md",
  "plugins/pipeline-core/scripts/close-coordinator-audit-lifecycle.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/scripts/close-path-e2e.test.mjs",
  "plugins/pipeline-core/lib/design-approval-binding.test.mjs",
  "plugins/pipeline-core/lib/critical-action-approval-card.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/scripts/critical-action-signature-round-trip.test.mjs",
  "plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/scripts/push-prepare.test.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
  "plugins/pipeline-core/lib/machine-plane.test.mjs",
  "plugins/pipeline-core/lib/critic-route-assurance.test.mjs",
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
