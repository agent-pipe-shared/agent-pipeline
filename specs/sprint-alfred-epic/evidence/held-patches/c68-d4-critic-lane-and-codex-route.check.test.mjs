// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d4-critic-lane-and-codex-route (candidate 68, bundle D4, AC-142 is the closest existing accepted criterion).
// It proves the patch exists and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on the
// landed held patches c68-s7+c68-s1+c68-d1+c68-d2+c68-d3 and applies only after them (see the notes). The behaviour is pinned by the cases the patch
// adds to the sandbox preflight, sandbox runtime, route assurance, start preflight, registration, course admission, dispatch preflight, briefing build,
// split and finalizer suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d4-critic-lane-and-codex-route.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/codex-sandbox-preflight.mjs",
  "plugins/pipeline-core/scripts/fixtures/codex-sandbox-preflight-payload.mjs",
  "plugins/pipeline-core/profiles/codex-critic-strong.v1.json",
  "plugins/pipeline-core/config/codex-sandbox-compatibility.v1.json",
  "plugins/pipeline-core/config/codex-sandbox-compatibility.v2.json",
  "plugins/pipeline-core/scripts/codex-sandbox-select.mjs",
  "plugins/pipeline-core/scripts/codex-critic-selected-host.mjs",
  "plugins/pipeline-core/lib/codex-sandbox-compatibility.mjs",
  "plugins/pipeline-core/scripts/codex-sandbox-select.test.mjs",
  "plugins/pipeline-core/lib/codex-sandbox-compatibility.test.mjs",
  "plugins/pipeline-core/lib/pins/codex-wsl-required-advisor-has-no-completable-route.test.mjs",
  "plugins/pipeline-core/scripts/codex-sandbox-runtime.mjs",
  "plugins/pipeline-core/scripts/codex-critic-app-server.mjs",
  "plugins/pipeline-core/scripts/codex-readiness-app-server.mjs",
  "plugins/pipeline-core/scripts/codex-advisory-app-server.mjs",
  "plugins/pipeline-core/scripts/codex-critic-isolation.mjs",
  "plugins/pipeline-core/scripts/codex-isolation-control-decomposition.mjs",
  "plugins/pipeline-core/lib/critic-route-assurance.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.mjs",
  "plugins/pipeline-core/lib/feature-package-registration.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-producer.mjs",
  "plugins/pipeline-core/scripts/register-feature-package.mjs",
  "plugins/pipeline-core/lib/critic-course-admission-support.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
  "plugins/pipeline-core/lib/critic-dispatch-preflight-cli-support.mjs",
  "plugins/pipeline-core/lib/critic-briefing-build.mjs",
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/role-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md",
  "plugins/pipeline-core/scripts/codex-sandbox-preflight.test.mjs",
  "plugins/pipeline-core/scripts/codex-sandbox-runtime.test.mjs",
  "plugins/pipeline-core/lib/critic-route-assurance.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/scripts/register-feature-package-readback.test.mjs",
  "plugins/pipeline-core/lib/critic-course-admission.test.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.test.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "plugins/pipeline-core/lib/critic-briefing-build.test.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/lib/pins/critic-course-consumer-chain-walk.test.mjs",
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
