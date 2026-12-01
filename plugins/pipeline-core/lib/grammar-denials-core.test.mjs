// SPDX-License-Identifier: SUL-1.0
// C74 W7b AG1 (AC-264 is the closest existing accepted criterion; PRD and Spec unchanged): on an Antigravity Windows host (PowerShell 5.1, where `a && b` is a parser error) the refusal of an `&&` chain
// used to print the complete admitted-shapes list, which still offered the `&&`-chained form just refused. The list printed in that process leaves the form out; every other host keeps it.
import assert from "node:assert/strict";
import { test } from "node:test";

import { ADMITTED_GRAMMAR_SHAPES, GRAMMAR_DENIAL_REMEDY, grammarDenialRemedy, hostRefusesAndChainShape } from "./grammar-denials-core.mjs";
import { rejectedGrammarElement } from "./guard/shell-grammar.mjs";

const AND_CHAIN_LINE = /^- up to \d+ "&&"-chained segments/u;
const shapeLines = (lines) => lines.filter((line) => line.startsWith("- "));

test("C74 W7b AG1: the admitted-shapes list of a refusal leaves the `&&` chain out when the host refuses it, and only that line", () => {
  const full = grammarDenialRemedy();
  const without = grammarDenialRemedy({ andChain: false });
  assert.ok(shapeLines(full).some((line) => AND_CHAIN_LINE.test(line)), "the default list still names the chain");
  assert.ok(!shapeLines(without).some((line) => /&&/u.test(line)), "no shape line of the refused-host list offers `&&`");
  assert.equal(without.length, full.length - 1, "exactly the one line is gone");
  assert.deepEqual(full.filter((line) => !AND_CHAIN_LINE.test(line)), without, "every other line is unchanged, in order");
  assert.equal(shapeLines(without).length, ADMITTED_GRAMMAR_SHAPES.length - 1);
  assert.ok(without.some((line) => /rg -n needle probe\.txt/u.test(line)), "the working shapes stay");
});

test("C74 W7b AG1: the process-level host test agrees with the one rejectedGrammarElement names, for every platform and runner", () => {
  for (const platform of ["win32", "linux", "darwin"]) {
    for (const runner of ["antigravity", "claude", "codex", undefined]) {
      const argv = ["node", "guard-lifecycle-ready.mjs", ...(runner === undefined ? [] : ["--runner", runner])];
      const named = /PowerShell 5\.1/u.test(rejectedGrammarElement("GUARD-PARSE-UNSUPPORTED", "git status && echo probe", null, process.cwd(), { platform, argv }) ?? "");
      assert.equal(hostRefusesAndChainShape({ platform, argv }), named, `${platform} ${runner}`);
    }
  }
  assert.equal(hostRefusesAndChainShape({ platform: "win32", argv: ["node", "C:\\p\\hooks\\antigravity-pretool-guard.mjs"] }), true, "the in-process adapter entry");
  assert.equal(hostRefusesAndChainShape({ platform: "linux", argv: ["node", "/p/hooks/antigravity-pretool-guard.mjs"] }), false);
});

test("C74 W7b AG1: the exported list of this process is the full one on a host that admits the chain", () => {
  assert.equal(hostRefusesAndChainShape(), false, "this test host is not an Antigravity Windows host");
  assert.deepEqual(GRAMMAR_DENIAL_REMEDY, grammarDenialRemedy());
});
