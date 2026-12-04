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

// C75 AF V4 (AC-264 is the closest existing accepted criterion; PRD and Spec unchanged): the admitted grammar was printed only after the first refusal (about 13 read-guard refusals in
// one main thread, 47 errors across the Critics). ONE compact card, generated from the same table as the full text, goes out at the start and in every briefing. A namespace import: a
// missing export fails one case with an assertion, never the whole file at load.
const FULL_SHAPE_EXAMPLE = /^- .* \(e\.g\. "(.+)"\)\.$/u;
const examplesOfFullText = (lines) => lines.filter((line) => FULL_SHAPE_EXAMPLE.test(line)).map((line) => FULL_SHAPE_EXAMPLE.exec(line)[1]);
const cardExamples = (card) => card.filter((line) => line.startsWith("- ")).map((line) => line.slice(2).replace(/ \(a test run, as its own tool call\)$/u, ""));

test("C75 AF V4 the grammar card is at most 12 lines and every example on it is read from the same table the full refusal text prints", async () => {
  const core = await import("./grammar-denials-core.mjs");
  assert.equal(typeof core.grammarCard, "function", "the card generator is exported");
  const card = core.grammarCard();
  assert.ok(Array.isArray(card) && card.length >= 2 && card.length <= 12, `the card has ${card?.length} lines`);
  const full = grammarDenialRemedy();
  const fromFullText = [...examplesOfFullText(full), /e\.g\. "([^"]+)"\.$/u.exec(full[1])[1]];
  assert.deepEqual(cardExamples(card), fromFullText, "the card's examples are the full text's examples, in order, plus the test-run alternative");
  assert.ok(card.every((line) => !/\{\{|<FILL/u.test(line)), "no placeholder");
  assert.ok(/no inline Node code/u.test(card.join("\n")), "the card says that inline Node code is not admitted");
});

test("C75 AF V4 on a host that refuses `&&` the card leaves the chain example out, and only that line", async () => {
  const core = await import("./grammar-denials-core.mjs");
  assert.equal(typeof core.grammarCard, "function", "the card generator is exported");
  const withChain = core.grammarCard();
  const without = core.grammarCard({ andChain: false });
  assert.equal(without.length, withChain.length - 1, "exactly one line is gone");
  assert.ok(!without.some((line) => /&&/u.test(line)), "no line offers `&&`");
  assert.ok(withChain.some((line) => /&&/u.test(line)), "the default card names the chain");
  assert.deepEqual(core.GRAMMAR_CARD, core.grammarCard(), "the exported card of this process is the default one on a host that admits the chain");
});
