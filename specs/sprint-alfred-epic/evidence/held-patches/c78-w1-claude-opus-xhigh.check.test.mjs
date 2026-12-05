// SPDX-License-Identifier: SUL-1.0
// C78 W1-2 (AC-264): held-patch check for lowering Claude Code opus/max duties
// (critic_high_risk and advisory consult-advisor fallback) to opus/xhigh while keeping Codex gpt-6-sol/max untouched.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const PATCH = new URL("./c78-w1-claude-opus-xhigh.patch", import.meta.url);
const REQUIRED_FILES = [
  "plugins/pipeline-core/config/runner-profiles-v3.json",
  "plugins/pipeline-core/config/routing-authority.json",
  "plugins/pipeline-core/agents/critic-high-risk.md",
  "plugins/pipeline-core/agents/critic.md",
  "plugins/pipeline-core/agents/consult-advisor.md",
  "policies/model-policy.md",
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

test("C78 W1-2 the held patch exists and is non-empty", () => {
  assert.equal(existsSync(PATCH), true);
  assert.ok(statSync(PATCH).size > 0);
});

test("C78 W1-2 the held patch touches required files and excludes derived mirrors and protected paths", () => {
  const sections = sectionsByFile(readFileSync(PATCH, "utf8"));
  assert.ok(sections.size >= REQUIRED_FILES.length);
  for (const required of REQUIRED_FILES) {
    assert.ok(sections.has(required), `missing required file in patch: ${required}`);
  }
  for (const path of sections.keys()) {
    for (const re of PROTECTED_PATTERNS) {
      assert.equal(re.test(path), false, `forbidden/protected path in patch: ${path}`);
    }
  }
});

test("C78 W1-2 the held patch lowers Claude opus/max duties to xhigh without altering Codex max routes", () => {
  const sections = sectionsByFile(readFileSync(PATCH, "utf8"));

  const highRiskAgent = sections.get("plugins/pipeline-core/agents/critic-high-risk.md") ?? "";
  assert.match(highRiskAgent, /^-effort: max$/mu);
  assert.match(highRiskAgent, /^\+effort: xhigh$/mu);

  const consultAgent = sections.get("plugins/pipeline-core/agents/consult-advisor.md") ?? "";
  assert.match(consultAgent, /^-effort: max$/mu);
  assert.match(consultAgent, /^\+effort: xhigh$/mu);

  const profiles = sections.get("plugins/pipeline-core/config/runner-profiles-v3.json") ?? "";
  assert.match(profiles, /^-\s+"effort": "max",$/mu);
  assert.match(profiles, /^\+\s+"effort": "xhigh",$/mu);
  assert.doesNotMatch(profiles, /"gpt-6-sol"[\s\S]{0,120}"xhigh"/u);

  const authority = sections.get("plugins/pipeline-core/config/routing-authority.json") ?? "";
  assert.match(authority, /consult-advisor\.md": \{ "model": null, "effort": "xhigh" \}/u);
  assert.match(authority, /critic-high-risk\.md": \{ "capability": "design", "effort": "xhigh" \}/u);
});
