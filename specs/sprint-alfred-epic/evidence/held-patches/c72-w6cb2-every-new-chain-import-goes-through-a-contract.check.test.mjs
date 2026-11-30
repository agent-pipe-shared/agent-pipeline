// SPDX-License-Identifier: SUL-1.0
// C72 W6-CB2 (criterion binding AC-264, closest accepted criterion): shape check of the held patch.
// The patch is a delta on top of the full C72 chain through W6-CB, so it is NOT applied here (git apply is not
// run against the repository); this file only proves the patch exists, stays inside the briefed files, never
// promotes a split part or a test file, never removes a public contract and only lowers the ratchet baseline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w6cb2-every-new-chain-import-goes-through-a-contract.patch");

const ALLOWED = new Set([
  "architecture/map/pipeline-core-lib.md",
  "architecture/map/pipeline-core-guard.md",
  "architecture/map/overview.html",
  "architecture/baseline.json",
  "harness/scripts/check-dispatch-provenance.mjs",
  "plugins/pipeline-core/hooks/critic-verdict-stop-check.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.mjs",
  "plugins/pipeline-core/scripts/security-scan-cli-support.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/close-coordinator.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.mjs",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/land-wave.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-14.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer-cli-support.mjs",
  "plugins/pipeline-core/lib/feature-package-registration.mjs",
  "plugins/pipeline-core/lib/po-gate-authority-read.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
]);

// The retarget to a file that already is a public contract. The briefing names a second one (dispatch-briefing-support-2 to
// critic-briefing-build); it is NOT made, because the facade loads the governance scope at import (governance-scope.mjs, a
// module-level homedir read) and the dispatch-briefing `--help` test forbids any identity read: the notes carry the reason, and
// critic-packet-checkout is declared a contract instead (the briefing's own rule (b)).
const RETARGETS = [
  ["plugins/pipeline-core/scripts/security-scan-cli-support.mjs", "../lib/project-authority-read.mjs"],
];
const DECLARED_INSTEAD = "plugins/pipeline-core/lib/critic-packet-checkout.mjs";

// Split parts are never a public contract: the facade is (ADR-0107 permanent facade policy).
const SPLIT_PART = /-(?:support(?:-\d+)?|read-support(?:-\d+)?|c34-\d+|part-\d+|core)\.mjs$/u;

function patchText() {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  return readFileSync(PATCH, "utf8");
}

const sections = (text) => text.split(/^diff --git /mu).slice(1);

function touchedPaths(text) {
  const paths = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) { paths.add(match[1]); paths.add(match[2]); }
  return [...paths].sort();
}

const addedContracts = (text) => [...text.matchAll(/^\+  - (plugins\/\S+)$/gmu)].map((match) => match[1]);

test("the held patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the held patch file is non-empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = touchedPaths(patchText());
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `${path} is outside the briefed scope`);
});

test("the named retarget points at an existing public contract", () => {
  const parts = sections(patchText());
  for (const [file, target] of RETARGETS) {
    const section = parts.find((part) => part.startsWith(`a/${file} `));
    assert.ok(section, `${file} is in the patch`);
    assert.match(section, new RegExp(`^\\+import .*from "${target.replaceAll(".", "\\.")}";$`, "mu"), `${file} imports ${target}`);
  }
});

test("the briefing support script keeps its import and its target is declared a contract instead", () => {
  const text = patchText();
  assert.ok(!sections(text).some((part) => part.startsWith("a/plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs ")), "the support script is not retargeted");
  assert.ok(addedContracts(text).includes(DECLARED_INSTEAD), `${DECLARED_INSTEAD} is declared a public contract`);
});

test("the public contracts only grow, and never by a split part or a test file", () => {
  const parts = sections(patchText());
  for (const name of ["pipeline-core-lib", "pipeline-core-guard"]) {
    const section = parts.find((part) => part.startsWith(`a/architecture/map/${name}.md `));
    if (!section) continue;
    assert.doesNotMatch(section, /^-  - plugins\//mu, `no existing contract or entry point is removed from ${name}`);
    for (const file of addedContracts(section)) {
      assert.doesNotMatch(file, SPLIT_PART, `${file} is a split part, never a contract`);
      assert.doesNotMatch(file, /\.(?:test|spec)\./u, `${file} is a test file, never a contract`);
    }
  }
  assert.ok(addedContracts(patchText()).length > 0, "at least one entry point is declared a public contract");
});

test("the contract-bypass baseline is only lowered, never raised, and only by the record route", () => {
  const section = sections(patchText()).find((part) => part.startsWith("a/architecture/baseline.json "));
  if (!section) return; // an unchanged baseline is allowed: the counts did not fall below the recorded values
  const removed = [...section.matchAll(/^-\s*"([^"]+)":\s*(\d+),?$/gmu)].map((match) => [match[1], Number(match[2])]);
  const added = new Map([...section.matchAll(/^\+\s*"([^"]+)":\s*(\d+),?$/gmu)].map((match) => [match[1], Number(match[2])]));
  assert.ok(removed.length > 0, "the baseline diff names the counts it changed");
  for (const [module, before] of removed) {
    assert.ok(added.has(module), `${module} keeps a recorded count`);
    assert.ok(added.get(module) <= before, `${module} fell, never grew (${before} to ${added.get(module)})`);
  }
});

test("no machine-specific absolute path is in the patch", () => {
  assert.doesNotMatch(patchText(), /^\+.*(?:\/home\/|\/Users\/|[A-Z]:\\Users\\)/mu, "no added line names a home directory");
});
