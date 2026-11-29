// SPDX-License-Identifier: SUL-1.0
// C71-P (W-T10, AC-264): the shared collector of argument findings.
import assert from "node:assert/strict";
import test from "node:test";
import { argumentFindings, argumentRefusalReason, argvProblems, flagValues } from "./argument-findings.mjs";

const ROWS = [{ flag: "--lifecycle", form: "<32-hex id>", valid: (value) => /^[a-f0-9]{32}$/u.test(value) }, { flag: "--actor", form: "<label>" }, { flag: "--phase", form: "<phase>", required: false, valid: (value) => value === "ok" }];

test("argumentFindings names every missing required flag with its form, in table order", () => {
  assert.deepEqual(argumentFindings(ROWS, {}), ["--lifecycle <32-hex id> is missing", "--actor <label> is missing"]);
  assert.deepEqual(argumentFindings(ROWS, { "--lifecycle": "  ", actor: "" }), ["--lifecycle <32-hex id> is missing", "--actor <label> is missing"]);
});

test("argumentFindings names an invalid value with a bounded excerpt and skips an absent optional flag", () => {
  assert.deepEqual(argumentFindings(ROWS, { lifecycle: "xyz", actor: "A" }), ['--lifecycle <32-hex id> is invalid (got "xyz")']);
  assert.deepEqual(argumentFindings(ROWS, { lifecycle: "a".repeat(32), actor: "A", phase: "no" }), ['--phase <phase> is invalid (got "no")']);
  assert.match(argumentFindings(ROWS, { lifecycle: "x".repeat(500), actor: "A" })[0], /^--lifecycle <32-hex id> is invalid \(got "x{40}"\)$/u);
  assert.deepEqual(argumentFindings(ROWS, { lifecycle: "a".repeat(32), actor: "A" }), []);
});

test("argumentFindings reads values keyed with or without the dashes and a flag without a form is named alone", () => {
  assert.deepEqual(argumentFindings([{ flag: "--agent | --human" }], {}), ["--agent | --human is missing"]);
  assert.deepEqual(argumentFindings([{ flag: "--root", form: "<root>" }], { "--root": "r" }), []);
});

test("argvProblems names every token-level fault of one argv", () => {
  assert.deepEqual(argvProblems(["x", "--bogus", "v", "--root", "--root", "r", "--apply", "--apply", "--actor"], ["--root", "--actor"], ["--apply"]),
    ['unexpected argument "x"', "unknown flag --bogus", "--root needs one value", "--root is given twice", "--apply is given twice", "--actor needs one value"]);
  assert.deepEqual(argvProblems(["--root", "r", "--apply"], ["--root"], ["--apply"]), []);
});

test("flagValues reads a malformed argv leniently, the first value of a flag winning", () => {
  assert.deepEqual(flagValues(["--root", "a", "--bogus", "--root", "b", "--actor"]), { "--root": "a" });
});

test("argumentRefusalReason joins the findings and ends in the usage line without doubling the prefix", () => {
  assert.equal(argumentRefusalReason(["a is missing", "b is invalid"], "tool.mjs --a <x> --b <y>"), "a is missing; b is invalid; usage: tool.mjs --a <x> --b <y>");
  assert.equal(argumentRefusalReason(["a is missing"], "usage: tool.mjs --a <x>"), "a is missing; usage: tool.mjs --a <x>");
});
