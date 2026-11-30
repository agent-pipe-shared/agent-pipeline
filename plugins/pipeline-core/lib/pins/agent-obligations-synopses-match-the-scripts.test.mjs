// SPDX-License-Identifier: SUL-1.0
// C70-S2 (G6): every line of "Script synopses" in templates/prompts/agent-obligations.md names a script that exists and
// only flags and verbs that the script (read together with its relative imports) accepts. A line that drifts from its
// script fails here, so the one-line synopses an agent reads cannot be a hand-written second copy that rots.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import rawTest from "node:test";
import { gatedTestFunction, sourceCheckoutGate } from "./source-checkout-gate.mjs";

const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const gatedTest = gatedTestFunction(sourceCheckoutGate(ROOT, ["templates/prompts/agent-obligations.md"]), rawTest);
const NEEDS_CHECKOUT = /^(the obligations file carries|every synopsis names)/u;
const test = (name, ...rest) => (NEEDS_CHECKOUT.test(name) ? gatedTest : rawTest)(name, ...rest);
const SCRIPTS = join(ROOT, "plugins", "pipeline-core", "scripts");
const OBLIGATIONS = join(ROOT, "templates", "prompts", "agent-obligations.md");
const SECTION = "## 10. Script synopses";
const COVERED = ["pipeline-start-preflight", "onboarding-init", "prepare-dispatch", "dispatch-briefing", "wait-host-commit", "slice-queue", "land-wave", "agy-native-integrate",
  "dispatch-record-write", "routine-repair", "finish-feature", "push-prepare", "pipeline-state"];

/** The script's text together with the text of every relative import, transitively (a usage text or parser often sits in a support file). */
export function sourceClosure(file, seen = new Set()) {
  if (seen.has(file) || !existsSync(file)) return "";
  seen.add(file);
  const text = readFileSync(file, "utf8");
  let all = text;
  for (const match of text.matchAll(/(?:from|import\()\s*["'](\.{1,2}\/[^"']+\.mjs)["']/gu)) all += `\n${sourceClosure(resolve(dirname(file), match[1]), seen)}`;
  return all;
}

/** Synopsis lines of the generated file: `- \`node <plugin-root>/scripts/NAME.mjs ARGS\`` inside the section. */
export function synopsisLines(markdown) {
  const start = markdown.indexOf(SECTION);
  assert.ok(start >= 0, `${SECTION} is missing from agent-obligations.md`);
  const rest = markdown.slice(start + SECTION.length);
  const end = rest.search(/\n## /u);
  const body = end < 0 ? rest : rest.slice(0, end);
  return body.split("\n").filter((line) => line.startsWith("- `node <plugin-root>/scripts/")).map((line) => {
    const match = /^- `node <plugin-root>\/scripts\/([a-z0-9-]+\.mjs)( [^`]*)?`/u.exec(line);
    assert.ok(match, `unreadable synopsis line: ${line}`);
    return { script: match[1], args: (match[2] ?? "").trim(), line };
  });
}

/** Problems of one synopsis against the script text; an empty list means every flag and verb is accepted. */
export function synopsisProblems({ args }, scriptText) {
  const problems = [];
  const accepts = (flag) => scriptText.includes(`--${flag}`) || scriptText.includes(`"${flag}"`) || scriptText.includes(`'${flag}'`);
  for (const flag of new Set(args.match(/(?<![\w-])--[a-z][a-z0-9-]*/gu) ?? [])) if (!accepts(flag.slice(2))) problems.push(`flag ${flag} is not accepted by the script`);
  const words = [];
  for (const segment of args.split(" | ")) {
    for (const token of segment.split(/\s+/u)) {
      if (token === "" || /^[-<[(]/u.test(token)) break;
      for (const word of token.split("|")) if (/^[a-z][a-z0-9-]*$/u.test(word)) words.push(word);
    }
  }
  const verbs = /verbs: ([a-z -]+)/u.exec(args);
  if (verbs) words.push(...verbs[1].trim().split(/\s+/u));
  for (const word of words) if (!scriptText.includes(word)) problems.push(`verb ${word} does not occur in the script`);
  return problems;
}

test("the obligations file carries a synopsis for every covered script", () => {
  const lines = synopsisLines(readFileSync(OBLIGATIONS, "utf8"));
  for (const name of COVERED) assert.ok(lines.some((entry) => entry.script === `${name}.mjs`), `no synopsis line for ${name}.mjs`);
  assert.equal(lines.length, COVERED.length, "one line per covered script, no other script");
  for (const entry of lines) assert.ok(entry.line.length <= 400, `synopsis stays compact: ${entry.script}`);
});

test("every synopsis names an existing script and only flags and verbs that script accepts", () => {
  for (const entry of synopsisLines(readFileSync(OBLIGATIONS, "utf8"))) {
    const file = join(SCRIPTS, entry.script);
    assert.ok(existsSync(file), `${entry.script} does not exist`);
    assert.deepEqual(synopsisProblems(entry, sourceClosure(file)), [], `${entry.script}: ${entry.line}`);
  }
});

test("a synopsis that drifts from its script fails", () => {
  const script = sourceClosure(join(SCRIPTS, "dispatch-record-write.mjs"));
  assert.deepEqual(synopsisProblems({ args: "--root <path> --request <file>" }, script), []);
  assert.deepEqual(synopsisProblems({ args: "--rooot <path> --request <file>" }, script), ["flag --rooot is not accepted by the script"]);
  assert.deepEqual(synopsisProblems({ args: "frobnicate --root <path>" }, script), ["verb frobnicate does not occur in the script"]);
  assert.deepEqual(synopsisProblems({ args: "--root <path> | --nope <x>" }, script), ["flag --nope is not accepted by the script"]);
});

test("a flag whose parser declares it without dashes is read from the script (slice-queue VERBS table)", () => {
  const script = sourceClosure(join(SCRIPTS, "slice-queue.mjs"));
  assert.deepEqual(synopsisProblems({ args: "wave --queue <path> --session <id> --limit <n>" }, script), []);
  // A misspelling that occurs nowhere in the script closure: `--sessions` is not a flag of the script, yet the pin reported no problem for it (observed on the
  // C72 chain: its quoted-name rule accepts a quoted "sessions" string, or a `--sessions` text, somewhere in the import closure), so it no longer proves a rejection.
  assert.deepEqual(synopsisProblems({ args: "wave --queue <path> --sessionz <id>" }, script).length, 1);
});
