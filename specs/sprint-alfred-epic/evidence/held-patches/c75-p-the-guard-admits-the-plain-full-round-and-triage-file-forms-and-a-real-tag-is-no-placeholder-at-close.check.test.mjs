// SPDX-License-Identifier: SUL-1.0
// C75 P check: the held patch of the same name exists, applies (git apply --check, exit 0) and touches only the files the briefing allows.
// The patch is written against the C75 chain (it edits cases and code of C75 B and C75 L1, which the repository HEAD does not carry yet), so it is applied to the chain clone scratch/clones/c75b
// when that exists; where it does not (a checkout that already carries the chain), the repository root is the target.
// Plain node:test, no producer or product run. Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..", "..");
const CHAIN_CLONE = join(ROOT, "scratch", "clones", "c75b");
const TARGET = existsSync(join(CHAIN_CLONE, ".git")) ? CHAIN_CLONE : ROOT;
const PATCH = join(HERE, "c75-p-the-guard-admits-the-plain-full-round-and-triage-file-forms-and-a-real-tag-is-no-placeholder-at-close.patch");
const P = "plugins/pipeline-core/";
// The briefing names three Critic summary files under scripts/; the real modules sit under lib/ (critic-source-return needs no change at all), so the lib/ spelling of the two that changed is the one admitted.
const ALLOWED = new Set([
  `${P}lib/guard/command-catalogue-core.mjs`, `${P}lib/guard/command-catalogue.mjs`, `${P}lib/guard/c73-guard-follow-ups.test.mjs`,
  `${P}scripts/session-critic-finalizer-cli-support.mjs`, `${P}lib/runner-switch.mjs`, `${P}lib/critic-packet-release.mjs`,
  `${P}scripts/session-critic-finalizer.test.mjs`, `${P}lib/critic-packet-release.test.mjs`,
  `${P}lib/spec-journey-coverage.mjs`, `${P}lib/plan-handoff-readiness.mjs`,
  `${P}lib/pins/acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs`, `${P}lib/guard-maintenance-window-kernel-closure.test.mjs`,
]);

test("the patch exists and is non-empty", () => {
  assert.equal(existsSync(PATCH), true, "the held patch is missing");
  assert.ok(statSync(PATCH).size > 0, "the held patch is empty");
});

test("the patch applies to the chain clone or, without it, to the repository root (git apply --check, exit 0)", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: TARGET, encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
});

test("the patch touches only the files the briefing allows", () => {
  const result = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter((line) => line !== "").map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0, "the patch lists no file");
  const outside = touched.filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed scope: ${outside.join(", ")}`);
});
