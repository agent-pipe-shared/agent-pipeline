// SPDX-License-Identifier: SUL-1.0
// C78 W4b-1 (AC-264): held-patch check for PO Decision 1A (revised): Antigravity critic_normal=gemini-4-neon-high/high (R2+ delta medium),
// critic_high_risk=gemini-4-carbon-high/high, and Codex critic_high_risk=gpt-6-sol/xhigh. Stacks on C78 W1-W3 + W4a.

import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c78-w4b-critic-routing-neon-carbon.patch", import.meta.url));
const NOTES = fileURLToPath(new URL("./c78-w4b-critic-routing-neon-carbon.notes.md", import.meta.url));
const ALLOWED = new Set([
  ".codex/agents/critic-high-risk.toml",
  "pipeline.user.yaml",
  "plugins/pipeline-core/config/runner-profiles-v3.json",
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
  "plugins/pipeline-core/lib/model-family-route-source.mjs",
  "plugins/pipeline-core/lib/pins/antigravity-native-goldfish-dispatch-needs-consent-and-has-no-parent-binding.test.mjs",
  "plugins/pipeline-core/lib/runner-profile-migration-v3-support.mjs",
  "plugins/pipeline-core/lib/runner-profiles-v3.test.mjs",
  "plugins/pipeline-core/scripts/check-routing-projections.test.mjs",
  "plugins/pipeline-core/scripts/codex-critic-host.test.mjs",
]);
const FORBIDDEN_PATTERNS = [
  /^plugins\/pipeline-core\/reader-inputs\//u,
  /^plugins\/pipeline-core\/lib\/doc-reader-documentation-snapshot\.mjs$/u,
  /^plugins\/pipeline-core\/scripts\/agy-native-integrate\.mjs$/u,
  /^plugins\/pipeline-core\/scripts\/land-wave\.test\.mjs$/u,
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

test("c78-w4b-critic-routing-neon-carbon patch and notes exist and are non-empty", () => {
  assert.equal(existsSync(PATCH), true);
  assert.equal(existsSync(NOTES), true);
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(statSync(NOTES).size > 0);
});

test("c78-w4b-critic-routing-neon-carbon patch touches only the allowed files and excludes protected/sibling/derived paths", () => {
  const sections = sectionsByFile(readFileSync(PATCH, "utf8"));
  assert.equal(sections.size, ALLOWED.size);
  for (const required of ALLOWED) assert.ok(sections.has(required), `missing expected file in patch: ${required}`);
  for (const path of sections.keys()) {
    assert.ok(ALLOWED.has(path), `unexpected file in patch: ${path}`);
    for (const re of FORBIDDEN_PATTERNS) {
      assert.equal(re.test(path), false, `forbidden/protected path in patch: ${path}`);
    }
  }
});

test("c78-w4b-critic-routing-neon-carbon patch carries PO Decision 1A revised Antigravity neon/carbon, Codex xhigh, migration digest, and critic-round parity", () => {
  const sections = sectionsByFile(readFileSync(PATCH, "utf8"));

  const profiles = sections.get("plugins/pipeline-core/config/runner-profiles-v3.json") ?? "";
  assert.match(profiles, /^\+\s+"value": "gemini-4-neon-high"$/mu);
  assert.match(profiles, /^\+\s+"value": "gemini-4-carbon-high"$/mu);
  assert.match(profiles, /^\+\s+"effort": "xhigh",$/mu);

  const support = sections.get("plugins/pipeline-core/lib/runner-profile-migration-v3-support.mjs") ?? "";
  assert.match(support, /^\+\s+"b5ee09457efb245b2db45e9156b10458d7ef895e6c6f23a40cb0add6f9f16617",$/mu);

  const userYaml = sections.get("plugins/pipeline-core/config/runner-profiles-v3.json") ? sections.get("pipeline.user.yaml") ?? "" : "";
  assert.match(userYaml, /^\+core_registry_sha256: "201ac99295a961954c47dc13683b69d71fae419a9272e164401694ced650f52c"$/mu);

  const toml = sections.get(".codex/agents/critic-high-risk.toml") ?? "";
  assert.match(toml, /^\+model_reasoning_effort = "xhigh"$/mu);

  const round = sections.get("plugins/pipeline-core/lib/critic-round.mjs") ?? "";
  assert.match(round, /^\+\s+out\.effort = runner === "codex" \? "medium" : \(out\.delta === true \? "medium" : "high"\);$/mu);
});
