// SPDX-License-Identifier: SUL-1.0
// AC-264 (fresh bounded attempt): a pin that reads repository-root files only a source checkout has
// must skip, with a stated reason naming the missing path, in an installed plugin copy, and run
// unchanged when the files exist.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { gatedTestFunction, sourceCheckoutGate } from "./source-checkout-gate.mjs";

const root = mkdtempSync(join(tmpdir(), "scg-"));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, "docs"), { recursive: true });
writeFileSync(join(root, "docs", "present.md"), "x");

describe("source-checkout gate", () => {
  test("a root without the file skips and the reason names the missing path", () => {
    const g = sourceCheckoutGate(root, ["docs/present.md", "templates/prompts/goldfish-task.md"]);
    assert.equal(g.ok, false);
    assert.deepEqual(g.missing, ["templates/prompts/goldfish-task.md"]);
    assert.match(g.skip, /templates\/prompts\/goldfish-task\.md/);
    assert.match(g.skip, /source-checkout-only pin; not runnable in an installed plugin copy/);
  });

  test("a root with every file runs: ok, nothing missing, skip is false", () => {
    const g = sourceCheckoutGate(root, ["docs/present.md"]);
    assert.equal(g.ok, true);
    assert.deepEqual(g.missing, []);
    assert.equal(g.skip, false);
  });

  test("gatedTestFunction passes every call through unchanged when the gate is ok", () => {
    const calls = [];
    const wrapped = gatedTestFunction(sourceCheckoutGate(root, ["docs"]), (...a) => calls.push(a));
    const fn = () => {};
    wrapped("n1", fn);
    wrapped("n2", { timeout: 5 }, fn);
    assert.deepEqual(calls, [["n1", fn], ["n2", { timeout: 5 }, fn]]);
  });

  test("gatedTestFunction skips every call with the reason when the gate is not ok, keeping other options", () => {
    const calls = [];
    const gate = sourceCheckoutGate(root, ["templates/x.md"]);
    const wrapped = gatedTestFunction(gate, (...a) => calls.push(a));
    const fn = () => {};
    wrapped("n1", fn);
    wrapped("n2", { timeout: 5 }, fn);
    assert.deepEqual(calls, [["n1", { skip: gate.skip }, fn], ["n2", { timeout: 5, skip: gate.skip }, fn]]);
  });

  test("a directory entry counts as present; every missing path is named", () => {
    const g = sourceCheckoutGate(root, ["docs", "a/b.md", "c.md"]);
    assert.deepEqual(g.missing, ["a/b.md", "c.md"]);
    assert.match(g.skip, /a\/b\.md/);
    assert.match(g.skip, /c\.md/);
  });
});
