// C75 O2 check: the held patch exists, applies to the repository root and touches only the briefed files.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "c75-o2-every-signing-card-shows-its-validity-and-stale-texts-match-the-code.patch");

const ALLOWED = [
  /^plugins\/pipeline-core\/scripts\/push-prepare(\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/scripts\/finish-feature-support(\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/verify-replacement(\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/scripts\/critical-action-signature-round-trip\.test\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/project-onboarding-v3-c34-4\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/project-onboarding-v3-c34-5\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/project-onboarding-v3-author-identity\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/human-guard-override-c34-6-core\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/human-guard-override\.test\.mjs$/u,
  /^plugins\/pipeline-core\/skills\/pipeline-start\/references\/transcript-forensics\.md$/u,
  /^plugins\/pipeline-core\/scripts\/usage-ledger\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/controlled-method-dispatch-observation(\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/pins\/[^/]+\.test\.mjs$/u,
];

test("C75 O2: the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(statSync(PATCH).size > 0);
});

test("C75 O2: the patch applies to the repository root", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("C75 O2: the patch touches only the briefed files", () => {
  const paths = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(paths.length > 0);
  const outside = paths.filter((path) => !ALLOWED.some((pattern) => pattern.test(path)));
  assert.deepEqual(outside, []);
});
