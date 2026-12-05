// SPDX-License-Identifier: SUL-1.0
// C78 W2-2 (AC-264): held-patch check for Codex wait_agent timeout_ms guard, route pre-check & loss recovery,
// roleTransport summary, testFirstWarning surface, Critic auto-evidence & Input-path parity check.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const PATCH = new URL("./c78-w2-codex-route-wait-critic.patch", import.meta.url);
const NOTES = new URL("./c78-w2-codex-route-wait-critic.notes.md", import.meta.url);

const REQUIRED_FILES = [
  "plugins/pipeline-core/agents/critic.md",
  "plugins/pipeline-core/agents/readiness-reviewer.md",
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-native-worker.test.mjs",
  "plugins/pipeline-core/lib/critic-briefing-build.mjs",
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/lib/parallel-wave-gate.mjs",
  "plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
];

const PROTECTED_PATTERNS = [
  /^plugins\/pipeline-core\/reader-inputs\//u,
  /^plugins\/pipeline-core\/lib\/doc-reader-documentation-snapshot\.mjs$/u,
  /^plugins\/pipeline-core\/hooks\/guard-(?:git|testpath|testpath-override|gate-strength|push(?:-v2)?)\.test\.mjs$/u,
  /^harness\/scripts\/(?:verify\.mjs|pipeline-state\.test\.mjs)$/u,
  /^harness\/verify-suites\.json$/u,
  /^plugins\/pipeline-core\/hooks\/hooks\.json$/u,
  /^plugins\/pipeline-core\/lib\/(?:entrypoint|critical-human-proof-policy|public-core-origin-allowlist|self-application-attestation-gate)\.test\.mjs$/u,
  /^plugins\/pipeline-core\/hooks\/notebook-write-coverage\.test\.mjs$/u,
];

function sectionsByFile(patchText) {
  const parts = patchText.split(/^diff --git /mu).slice(1);
  const map = new Map();
  for (const part of parts) {
    const m = /^a\/(\S+) b\/(\S+)/u.exec(part);
    assert.ok(m, `malformed diff header: ${part.slice(0, 80)}`);
    assert.equal(m[1], m[2], `rename not expected in held patch: ${m[1]} -> ${m[2]}`);
    map.set(m[1], part);
  }
  return map;
}

test("C78 W2-2 held patch and notes exist and are non-empty", () => {
  assert.equal(existsSync(PATCH), true);
  assert.equal(existsSync(NOTES), true);
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(statSync(NOTES).size > 0);
});

test("C78 W2-2 held patch touches only scoped files and excludes derived mirrors and protected paths", () => {
  const sections = sectionsByFile(readFileSync(PATCH, "utf8"));
  assert.equal(sections.size, REQUIRED_FILES.length);
  for (const required of REQUIRED_FILES) {
    assert.ok(sections.has(required), `missing required file in patch: ${required}`);
  }
  for (const path of sections.keys()) {
    for (const re of PROTECTED_PATTERNS) {
      assert.equal(re.test(path), false, `forbidden/protected path in patch: ${path}`);
    }
  }
});

test("C78 W2-2 held patch implements GF17-2, GF17-4a, GF17-5, GF17-6, and GF17-10", () => {
  const sections = sectionsByFile(readFileSync(PATCH, "utf8"));
  assert.match(sections.get("plugins/pipeline-core/lib/parallel-wave-gate.mjs") ?? "", /\+export function countActiveCodexWorkers/u);
  assert.match(sections.get("plugins/pipeline-core/hooks/codex-pretool-guard.mjs") ?? "", /\+  const activeLiveWorkers = countActiveCodexWorkers/u);
  assert.match(sections.get("plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs") ?? "", /\+  const routeReadiness = \{/u);
  assert.match(sections.get("plugins/pipeline-core/scripts/prepare-dispatch.mjs") ?? "", /roleTransport:/u);
  assert.match(sections.get("plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs") ?? "", /testFirstWarning:/u);
  assert.match(sections.get("plugins/pipeline-core/lib/critic-round.mjs") ?? "", /SECURITY_EVIDENCE_SCHEMAS/u);
  assert.match(sections.get("plugins/pipeline-core/agents/critic.md") ?? "", /Input-path parity/u);
  assert.match(sections.get("plugins/pipeline-core/agents/readiness-reviewer.md") ?? "", /Input-path parity/u);
});
