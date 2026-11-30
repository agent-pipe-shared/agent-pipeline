// SPDX-License-Identifier: SUL-1.0
// Regression pin: pipeline.capability-inventory-checker-is-red-at-head (AC-121, ALF-C-P11-01).
//
// Original requirement: the product-capability inventory checker must not be red at HEAD;
// the inventory is re-baselined (not accepted ad hoc) so the checker passes against the
// committed sourceBaseline. These cases drive the REAL checker module and CLI against the
// REAL committed inventory. No behavior under test is mocked.
//
// Each acceptance case also has a "detector" twin that feeds a deliberately broken copy of
// the inventory through the same real function (documented `document` seam) and proves the
// case's predicate can fail, so a GREEN pin is meaningful.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import rawTest from "node:test";
import { fileURLToPath } from "node:url";
import { gatedTestFunction, sourceCheckoutGate } from "./source-checkout-gate.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const CLI = join(ROOT, "harness", "scripts", "check-product-capability-inventory.mjs");
const gate = sourceCheckoutGate(ROOT, ["harness/scripts/check-product-capability-inventory.mjs", "docs/product-capability-inventory.json"]);
const test = gatedTestFunction(gate, rawTest);
// Source-checkout-only inputs: load lazily so an installed copy skips instead of failing at import/read.
const { committedSource, validateInventory } = gate.ok ? await import("../../../../harness/scripts/check-product-capability-inventory.mjs") : {};
const INVENTORY = gate.ok ? JSON.parse(readFileSync(join(ROOT, "docs", "product-capability-inventory.json"), "utf8")) : null;

const live = gate.ok ? validateInventory({ root: ROOT }) : null;
const clone = () => structuredClone(INVENTORY);
const matching = (result, re) => result.findings.filter((f) => re.test(f));

// Group 2 (ALF-C-P11-01E, PO decision 2026-10-17: REGISTER): inventory verify-phase references
// whose suite is registered in neither harness/scripts/verify.mjs nor harness/verify-suites.json.
// The 25 registrable suites are registered by the protected patch ALF-C-AC121-REG
// (harness/verify-suites.json); the 26th (install-agy-inline-candidate-tests, no test file)
// is dropped from the inventory. Cases tagged "[needs protected patch ALF-C-AC121-REG]" are RED
// until that patch is committed and the inventory sourceBaseline is re-bound to it.
const GROUP2 = /references missing surface verify-phase:harness\/scripts\/verify\.mjs:/;
const nonGroup2 = (live?.findings ?? []).filter((f) => !GROUP2.test(f));

test("AC-121 apart from the PO-pending verify-suite references, the checker reports no findings", () => {
  assert.deepEqual(nonGroup2, [], `non-Group-2 findings: ${nonGroup2.length}`);
});

test("AC-121 the checker passes on the committed inventory at HEAD (no findings) [needs protected patch ALF-C-AC121-REG]", () => {
  assert.deepEqual(live.findings.slice(0, 5), [], `checker is red: ${live.findings.length} findings`);
  assert.equal(live.ok, true);
  assert.equal(live.findings.length, 0);
});

test("AC-121 the CLI exits 0 and prints PASS for the inventory phase [needs protected patch ALF-C-AC121-REG]", () => {
  const run = spawnSync(process.execPath, [CLI, "--root", ROOT], { encoding: "utf8" });
  assert.equal(run.status, 0, `CLI exit ${run.status}; first stderr line: ${(run.stderr || "").split("\n")[0]}`);
  assert.match(run.stdout, /^PASS: product capability inventory \(inventory\)/);
});

test("AC-121 the CLI reports only the PO-pending verify-suite references as findings", () => {
  const run = spawnSync(process.execPath, [CLI, "--root", ROOT], { encoding: "utf8" });
  const lines = (run.stderr || "").split("\n").filter((l) => l.startsWith("FAIL: "));
  assert.deepEqual(lines.filter((l) => !GROUP2.test(l)), []);
});

test("AC-121 the sourceBaseline is re-baselined: commit and tree resolve and the commit is an ancestor of HEAD", () => {
  assert.deepEqual(matching(live, /^sourceBaseline /), []);
  assert.deepEqual(matching(live, /surface discovery requires a readable exact sourceBaseline/), []);
});

test("AC-121 no capability references a non-verify-phase surface absent from the committed sourceBaseline", () => {
  assert.deepEqual(matching(live, /references missing surface/).filter((f) => !GROUP2.test(f)), []);
});

test("AC-121 no capability references a verify-phase surface absent from the committed sourceBaseline [needs protected patch ALF-C-AC121-REG]", () => {
  assert.deepEqual(matching(live, GROUP2), []);
});

test("AC-121 every discovered surface belongs to a capability and no capability maps an unknown surface", () => {
  assert.deepEqual(matching(live, /discovered surface is absent from every capability|capability maps unknown surface/), []);
});

test("AC-121 inventory arrays are sorted and duplicate-free", () => {
  assert.deepEqual(matching(live, /sorted, duplicate-free/), []);
  const cmp = (a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
  for (const [i, c] of INVENTORY.capabilities.entries()) {
    for (const key of ["surfaceIds", "productionEvidence", "testEvidence"]) {
      assert.ok(c[key].every((v, j) => j === 0 || cmp(c[key][j - 1], v) < 0), `capabilities[${i}].${key} is not strictly UTF-8 ascending`);
    }
  }
});

test("AC-121 the committed-source reader lists a HEAD tree larger than the 1 MiB default buffer", () => {
  const listingBytes = spawnSync("git", ["ls-tree", "-r", "-z", "HEAD"], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 }).stdout.length;
  assert.ok(listingBytes > 1024 * 1024, `HEAD listing is ${listingBytes} bytes; the case needs it above 1 MiB`);
  const source = committedSource(ROOT, "HEAD");
  assert.equal(source.exists("docs/product-capability-inventory.json"), true);
  assert.match(source.read("docs/product-capability-inventory.json"), /"sourceBaseline"/);
});

// ---- detector twins: prove each predicate above can fail (RED against a broken mirror) ----

test("detector: a surface dropped from every capability is reported as absent", () => {
  const doc = clone();
  doc.capabilities[0].surfaceIds = doc.capabilities[0].surfaceIds.slice(1);
  const result = validateInventory({ root: ROOT, document: doc });
  assert.ok(matching(result, /discovered surface is absent from every capability/).length >= 1);
});

test("detector: a non-existent surface id is reported as a missing surface", () => {
  const doc = clone();
  doc.capabilities[0].surfaceIds = [...doc.capabilities[0].surfaceIds, "hook:zzz-not-a-real-surface"].sort();
  const result = validateInventory({ root: ROOT, document: doc });
  assert.ok(matching(result, /references missing surface hook:zzz-not-a-real-surface/).length >= 1);
});

test("detector: an unsorted array is reported", () => {
  const doc = clone();
  doc.capabilities[0].surfaceIds = [...doc.capabilities[0].surfaceIds].reverse();
  const result = validateInventory({ root: ROOT, document: doc });
  assert.ok(matching(result, /sorted, duplicate-free/).length >= 1);
});

test("detector: a duplicated array entry is reported", () => {
  const doc = clone();
  doc.capabilities[2].testEvidence = [doc.capabilities[2].testEvidence[0], ...doc.capabilities[2].testEvidence];
  const result = validateInventory({ root: ROOT, document: doc });
  assert.ok(matching(result, /capabilities\[2\]\.testEvidence must be a sorted, duplicate-free/).length >= 1);
});

test("detector: a verify-phase reference to an unregistered suite is reported", () => {
  const doc = clone();
  doc.capabilities[0].surfaceIds = [...doc.capabilities[0].surfaceIds, "verify-phase:harness/scripts/verify.mjs:zzz-unregistered-tests"].sort();
  const result = validateInventory({ root: ROOT, document: doc });
  assert.ok(matching(result, GROUP2).length >= 1);
});

test("detector: a sourceBaseline that does not resolve is reported", () => {
  const doc = clone();
  doc.sourceBaseline = { commit: "0".repeat(40), tree: "0".repeat(40) };
  const result = validateInventory({ root: ROOT, document: doc });
  assert.ok(matching(result, /sourceBaseline commit does not resolve/).length >= 1);
});

test("detector: the CLI exits non-zero for a nonexistent inventory", () => {
  const run = spawnSync(process.execPath, [CLI, "--root", ROOT, "--inventory", "docs/does-not-exist.json"], { encoding: "utf8" });
  assert.notEqual(run.status, 0);
});
