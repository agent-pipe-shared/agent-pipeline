// SPDX-License-Identifier: SUL-1.0
//
// C71-P (toil W-T10 / C70 T11): one argument refusal of a Pipeline script names EVERY missing or invalid flag it can determine without running anything,
// each with the expected form, and carries the usage line of the subcommand that was called. A script keeps only its own flag table (rows); this file
// collects the findings and words the refusal. It reads nothing, runs nothing and never decides a code or an exit code: the caller keeps its own.
//
//   argumentFindings(rows, values)       rows: [{ flag: "--lifecycle", form: "<32-hex id>", valid?: (value) => boolean, required?: false }]
//                                        values: the parsed flags keyed with or without the leading dashes. A required flag that is absent, not a string or blank
//                                        is "missing"; a present value the row's `valid` rejects is "invalid" (the value is shown, bounded, never a long text).
//   argvProblems(argv, valueFlags, booleanFlags)
//                                        every token-level fault of an argv at once: a positional token, an unknown flag, a repeated flag, a value flag without value.
//   argumentRefusalReason(findings, usage)   `<finding>; <finding>; usage: <usage line>` (a usage that already starts with `usage:` is not doubled).

const SHOWN = 40;
const shown = (value) => JSON.stringify(String(value).slice(0, SHOWN));
const keyOf = (flag) => flag.replace(/^--/u, "");

export function argumentFindings(rows, values = {}) {
  const findings = [];
  for (const { flag, form = "", valid, required = true } of rows) {
    const value = values[flag] ?? values[keyOf(flag)];
    const absent = value === undefined || value === null || (typeof value === "string" && value.trim() === "");
    const named = form === "" ? flag : `${flag} ${form}`;
    if (absent) { if (required) findings.push(`${named} is missing`); continue; }
    if (valid !== undefined && !valid(value)) findings.push(`${named} is invalid (got ${shown(value)})`);
  }
  return findings;
}

export function argvProblems(argv, valueFlags, booleanFlags = []) {
  const values = new Set(valueFlags), booleans = new Set(booleanFlags), seen = new Set(), problems = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (typeof token !== "string" || !token.startsWith("--")) { problems.push(`unexpected argument ${shown(token)}`); continue; }
    if (!values.has(token) && !booleans.has(token)) {
      problems.push(`unknown flag ${token.slice(0, SHOWN)}`);
      if (typeof argv[index + 1] === "string" && !argv[index + 1].startsWith("--")) index += 1;
      continue;
    }
    if (seen.has(token)) problems.push(`${token} is given twice`);
    seen.add(token);
    if (booleans.has(token)) continue;
    const next = argv[index + 1];
    if (typeof next !== "string" || next.startsWith("--")) problems.push(`${token} needs one value`); else index += 1;
  }
  return problems;
}

/** The values an argv gives its flags, read leniently (a flag followed by a non-flag token has that value; the first one wins), so a malformed argv can still be checked for missing and invalid values. */
export function flagValues(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index], next = argv[index + 1];
    if (typeof token !== "string" || !token.startsWith("--") || typeof next !== "string" || next.startsWith("--")) continue;
    if (!Object.hasOwn(values, token)) values[token] = next;
    index += 1;
  }
  return values;
}

export const argumentRefusalReason = (findings, usage) => `${findings.join("; ")}; ${/^usage:/u.test(usage) ? usage : `usage: ${usage}`}`;
