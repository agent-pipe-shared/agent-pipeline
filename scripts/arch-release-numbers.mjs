// SPDX-License-Identifier: SUL-1.0
// The architecture numbers a release may state (remediation plan D.6, candidate 33 REL-1, AC-108), as one reproducible output: eight numbers,
// each with the command that produced it, and the honest-wording lines under them. Read-only: it writes no file and changes no policy.
// A number that cannot be produced says so and why; it is never printed as 0.
// usage: node scripts/arch-release-numbers.mjs [<root>] [--json]      (<root> defaults to the current directory; markdown on stdout, --json for the machine form)
// Counting definitions (plan A.1): file set, test predicate, line count and over-line findings are the boundary check's own (rows of its measurement);
// an import edge is a relative specifier found by the check's own extractJsImports, resolved against `git ls-files`; a folder pair is two directories
// (the directory of a file, as A.4 lists them: lib and lib/guard are two folders) that have a file edge each way, counted without test files and then with them.
// An edge between two source files counts, an edge to a non-source file does not.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginScripts = path.join(here, "../plugins/pipeline-core/scripts");
const loadPlugin = (name) => import(pathToFileURL(path.join(pluginScripts, name)).href);
const { checkArchitectureBoundaries, readBoundaryPolicy } = await loadPlugin("architecture-boundary-check.mjs");
const { extractJsImports } = await loadPlugin("architecture-fitness.mjs");

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const root = path.resolve(args.find((arg) => !arg.startsWith("--")) ?? ".");

const PRODUCER = "node scripts/arch-release-numbers.mjs <root>";
const CHECK = "node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root <root> --json";
const LIB = "plugins/pipeline-core/lib";
const LIB_GUARD = "plugins/pipeline-core/lib/guard";
const INVERTED_TARGETS = ["plugins/pipeline-core/scripts/", "plugins/pipeline-core/hooks/"];
const REMAINING_CAP = 20;

const result = checkArchitectureBoundaries({ rootDir: root });
const measured = result.status === "pass" || result.status === "findings";
const unproduced = `the boundary check did not measure this tree (status ${result.status}${result.reason ? `: ${result.reason}` : ""})`;
const rows = measured ? result._measured.rows : [];
const sources = new Map(rows.map((entry) => [entry.file, entry]));
const readText = (file) => { try { return readFileSync(path.join(root, file), "utf8"); } catch { return null; } };

// Relative specifiers of a file resolved to the listed source files (exact path, then each extension, then index.*), one per distinct target.
const listed = new Set(measured ? result._measured.listed : []);
function importTargets(file) {
  const text = readText(file);
  if (text === null) return [];
  const found = new Set();
  for (const spec of new Set(extractJsImports(text))) {
    if (!spec.startsWith("./") && !spec.startsWith("../")) continue;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    const target = [base, ...[...result._measured.extensions].flatMap((ext) => [`${base}${ext}`, `${base}/index${ext}`])].find((candidate) => listed.has(candidate));
    if (target) found.add(target);
  }
  return [...found];
}

function row(id, label, command, source, produce) {
  if (!measured) return { id, label, produced: false, reason: unproduced, command, source };
  const out = produce();
  return out.reason ? { id, label, produced: false, reason: out.reason, command, source } : { id, label, produced: true, values: out.values, text: out.text, note: out.note, command, source };
}

const overObserved = measured ? result._observed.filter((violation) => violation.rule === "over-line-bound") : [];
const policy = measured ? readBoundaryPolicy(root) : null;
const byRule = (rule) => (measured ? result.violations.filter((violation) => violation.rule === rule).length : 0);

const isTestSupportName = (file) => { const name = path.posix.basename(file); return name.includes(".test.") || name.includes("fixture") || name.startsWith("test-"); }; // the name rule of rows 4 and 5

function inversion() {
  const counted = rows.filter((entry) => !entry.test && [LIB, LIB_GUARD].includes(path.posix.dirname(entry.file)))
    .filter((entry) => !isTestSupportName(entry.file));
  const part = (folder) => {
    const edges = counted.filter((entry) => path.posix.dirname(entry.file) === folder).flatMap((entry) => importTargets(entry.file).filter((target) => INVERTED_TARGETS.some((prefix) => target.startsWith(prefix))).map((target) => [entry.file, target]));
    return { edges: edges.length, files: new Set(edges.map(([file]) => file)).size };
  };
  const lib = part(LIB);
  const libGuard = part(LIB_GUARD);
  return { edges: lib.edges + libGuard.edges, files: lib.files + libGuard.files, lib, libGuard };
}

function folderPairs(withTests) {
  const edges = new Map();
  for (const entry of rows) {
    if (!withTests && (entry.test || isTestSupportName(entry.file))) continue;
    for (const target of importTargets(entry.file)) {
      if (!sources.has(target) || (!withTests && (sources.get(target).test || isTestSupportName(target)))) continue;
      const from = path.posix.dirname(entry.file);
      const to = path.posix.dirname(target);
      if (from !== to) edges.set(from, (edges.get(from) ?? new Set()).add(to));
    }
  }
  return [...edges.keys()].flatMap((from) => [...edges.get(from)].filter((to) => from < to && edges.get(to)?.has(from)));
}

function fitnessModules() {
  const text = readText("architecture/fitness-model.json");
  if (text === null) return { reason: "the fitness model (architecture/fitness-model.json) is not readable" };
  try {
    const model = JSON.parse(text);
    return Array.isArray(model.modules) ? { count: model.modules.length } : { reason: "the fitness model has no modules list" };
  } catch { return { reason: "the fitness model is not valid JSON" }; }
}

const table = [
  row(1, "non-test files over the line bound / lines held by them", PRODUCER, `${CHECK}: every over-line-bound observation, excepted or not (_observed)`, () => ({
    values: { files: overObserved.length, lines: overObserved.reduce((sum, violation) => sum + violation.lines, 0), bound: result.policy.lineBound },
    get text() { return `${this.values.files} files / ${this.values.lines} lines (bound ${this.values.bound})`; },
  })),
  row(2, "files past their accepted ratchet", PRODUCER, `${CHECK}: over-line files whose lines exceed the maxLines of their boundary-policy exception`, () => {
    if (!policy.ok) return { reason: `the boundary policy is not readable: ${policy.errors.join("; ")}` };
    const accepted = new Map(policy.policy.exceptions.filter((entry) => entry.rule === "over-line-bound").map((entry) => [entry.path, entry.maxLines]));
    const files = overObserved.filter((violation) => accepted.has(violation.file) && violation.lines > accepted.get(violation.file)).length;
    return { values: { files }, text: `${files} files` };
  }),
  row(3, "exception count (all / over-line)", PRODUCER, "architecture/boundary-policy.json exceptions (readBoundaryPolicy)", () => {
    if (!policy.ok) return { reason: `the boundary policy is not readable: ${policy.errors.join("; ")}` };
    const all = policy.policy.exceptions.length;
    const overLine = policy.policy.exceptions.filter((entry) => entry.rule === "over-line-bound").length;
    return { values: { all, overLine }, text: `${all} / ${overLine}` };
  }),
  row(4, "lib and lib/guard imports of scripts/ and hooks/ (edges / importing files)", PRODUCER, `non-test files directly in ${LIB} and ${LIB_GUARD} (the layer graph of the map enforces the same order through case T2-01 of plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs); fixture and test-helper names are left out`, () => {
    const values = inversion();
    return { values, text: `${values.edges} edges from ${values.files} files (lib ${values.lib.edges} / ${values.lib.files}, lib/guard ${values.libGuard.edges} / ${values.libGuard.files})` };
  }),
  row(5, "mutually importing folder pairs (without / with test files)", PRODUCER, "plan A.4 (folder pairs that import each other): the directory of each source file, edges as defined in the header of this script (A.1); a pair counts once when each folder has a file edge to the other; without test files, test-support names (fixture and test-helper names, as in row 4) are left out too", () => {
    const values = { pairs: folderPairs(false).length, pairsWithTests: folderPairs(true).length };
    return { values, text: `${values.pairs} (${values.pairsWithTests} with test files)` };
  }),
  row(6, "unowned paths", PRODUCER, `${CHECK}: violations with rule unowned-path (findings, accepted exceptions are not counted)`, () => ({ values: { paths: byRule("unowned-path") }, text: String(byRule("unowned-path")) })),
  row(7, "forbidden-dependency findings", PRODUCER, `${CHECK}: violations with rule forbidden-dependency (findings)`, () => ({ values: { findings: byRule("forbidden-dependency") }, text: String(byRule("forbidden-dependency")) })),
  row(8, "modules in the map / in the fitness model", PRODUCER, `${CHECK}: counts.modules; architecture/fitness-model.json: modules list length`, () => {
    const fitness = fitnessModules();
    if (fitness.reason) return { reason: fitness.reason };
    const values = { map: result.counts.modules, fitnessModel: fitness.count, equal: result.counts.modules === fitness.count };
    return { values, text: `${values.map} / ${values.fitnessModel}`, note: "no check compares them (remediation plan D.6, stated there and not re-verified by this script)" };
  }),
];

const byId = (id) => table.find((entry) => entry.id === id);
const edgeRow = byId(4);
const overRow = byId(1);
const wording = {
  layeringRestored: edgeRow.produced && edgeRow.values.edges === 0
    ? { supported: true, reason: "0 lib and lib/guard imports of scripts/ and hooks/" }
    : { supported: false, reason: edgeRow.produced ? `${edgeRow.values.edges} such imports remain` : "the edge count was not produced" },
  modular: { supported: false, reason: "no module-layer check exists" },
  exampleOfRequiredArchitecture: overRow.produced && overRow.values.files === 0
    ? { supported: true, reason: "no non-test file is over the line bound" }
    : { supported: false, reason: overRow.produced ? `${overRow.values.files} non-test files are over the line bound` : "the over-bound count was not produced" },
};
const remainingAll = overObserved.map((violation) => ({ file: violation.file, lines: violation.lines })).sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file));
const remaining = remainingAll.slice(0, REMAINING_CAP);

if (asJson) {
  console.log(JSON.stringify({ rows: table, wording, remaining, remainingTotal: remainingAll.length }, null, 2));
} else {
  const out = ["| # | Number | Value | Produced by | Counted as |", "|---|---|---|---|---|"];
  for (const entry of table) out.push(`| ${entry.id} | ${entry.label} | ${entry.produced ? entry.text : `not produced: ${entry.reason}`} | \`${entry.command}\` | ${entry.source}${entry.note ? ` (${entry.note})` : ""} |`);
  const verdict = (claim) => (claim.supported ? `supported (${claim.reason})` : `not supported (${claim.reason})`);
  out.push("", "Wording the release notes may use:",
    `- layering restored: ${verdict(wording.layeringRestored)}`,
    `- modular: ${verdict(wording.modular)}`,
    `- the Pipeline as an example of the architecture it requires: ${verdict(wording.exampleOfRequiredArchitecture)}`,
    "", `What remains by file and size (non-test files over the bound, largest first, at most ${REMAINING_CAP}):`);
  for (const entry of remaining) out.push(`- ${entry.lines} ${entry.file}`);
  if (remainingAll.length > remaining.length) out.push(`- ... ${remainingAll.length - remaining.length} more`);
  if (remainingAll.length === 0) out.push("- none");
  console.log(out.join("\n"));
}
