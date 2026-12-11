#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * C68 D18 (AC-191): the design size budget, read-only and advisory (lib/design-size-budget.mjs holds the formula and the provisional constants).
 *
 * Usage:
 *   node design-size-budget.mjs --profile <feature|epic> --modules <n> --criteria <n> [--adrs <n>]
 *       prints the word budget before any document exists (write the PRD and Spec to it);
 *   node design-size-budget.mjs --root <dir> --prd <path> --spec <path> [--adr <path> ...] [--profile <feature|epic>]
 *       measures the documents against the budget their own module and criterion counts give (profile defaults to feature).
 * Output: one JSON line, schema pipeline.design-size-budget.v1. Exit 0 for every advisory result (over budget and "not measured" included), 2 for a usage error.
 * Writes nothing and never refuses: the budget is a size to write to, not a gate.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { DESIGN_SIZE_BUDGET_SCHEMA, designSizeBudget, lintDesignPackage, measureDesignSize, renderPrestructuredSpecScaffold } from "../lib/design-size-budget.mjs";

const usage = (message) => ({ exitCode: 2, report: { schema: DESIGN_SIZE_BUDGET_SCHEMA, ok: false, code: "DSB-USAGE", message } });
const COUNT = /^(?:0|[1-9][0-9]{0,6})$/u;

export function runDesignSizeBudget(argv = process.argv.slice(2)) {
  const single = new Map(), adrPaths = [];
  let lintMode = false;
  let scaffoldMode = false;
  const allowed = new Set(["--root", "--prd", "--spec", "--adr", "--profile", "--modules", "--criteria", "--adrs", "--task-id", "--title"]);
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === "--lint") { lintMode = true; continue; }
    if (key === "--scaffold") { scaffoldMode = true; continue; }
    const value = argv[index + 1];
    if (!allowed.has(key) || typeof value !== "string" || value === "" || value.startsWith("--")) return usage("expected --flag <value> pairs: --root --prd --spec --adr --profile --modules --criteria --adrs [--lint|--scaffold]");
    if (key === "--adr") adrPaths.push(value);
    else if (single.has(key)) return usage(`${key} given twice`);
    else single.set(key, value);
    index += 1;
  }
  if (lintMode && scaffoldMode) return usage("--lint and --scaffold cannot be combined");
  if (scaffoldMode) {
    const profile = single.get("--profile") ?? "feature";
    if (!["feature", "epic"].includes(profile)) return usage("--profile must be feature or epic");
    const criteriaCount = single.has("--criteria") ? Number(single.get("--criteria")) : 1;
    const adrCount = single.has("--adrs") ? Number(single.get("--adrs")) : 0;
    const scaffold = renderPrestructuredSpecScaffold({ taskId: single.get("--task-id") ?? "<TASK_ID>", title: single.get("--title") ?? "<TITLE>", profile, criteriaCount, adrCount });
    return { exitCode: 0, report: { schema: "pipeline.spec-scaffold.v1", ok: true, profile, scaffold } };
  }
  if (lintMode) {
    if (!single.has("--prd") || !single.has("--spec")) return usage("lint: --lint --root <dir> --prd <path> --spec <path> [--adr <path> ...] [--profile <mini|feature|epic>]");
    const profile = single.get("--profile") ?? "feature";
    if (!["mini", "feature", "epic"].includes(profile)) return usage("--profile must be mini, feature or epic");
    const result = lintDesignPackage({ root: resolve(single.get("--root") ?? process.cwd()), prdPath: single.get("--prd"), specPath: single.get("--spec"), adrPaths, profile });
    return { exitCode: result.ok ? 0 : 1, report: result };
  }
  const measuring = single.has("--prd") || single.has("--spec") || adrPaths.length > 0;
  if (measuring) {
    if (!single.has("--prd") || !single.has("--spec") || single.has("--modules") || single.has("--criteria") || single.has("--adrs")) return usage("measure: --root <dir> --prd <path> --spec <path> [--adr <path> ...] [--profile <feature|epic>]");
    const profile = single.get("--profile") ?? "feature";
    if (!["feature", "epic"].includes(profile)) return usage("--profile must be feature or epic");
    return { exitCode: 0, report: measureDesignSize({ root: resolve(single.get("--root") ?? process.cwd()), prdPath: single.get("--prd"), specPath: single.get("--spec"), adrPaths, profile }) };
  }
  const counts = ["--modules", "--criteria", "--adrs"].map((key) => single.get(key) ?? (key === "--adrs" ? "0" : undefined));
  if (single.has("--root") || !single.has("--profile") || counts.some((value) => value === undefined || !COUNT.test(value))) return usage("budget: --profile <feature|epic> --modules <n> --criteria <n> [--adrs <n>] (counts are whole numbers)");
  try {
    const [modules, criteria, adrs] = counts.map(Number);
    const budget = designSizeBudget({ profile: single.get("--profile"), modules, criteria, adrs });
    return { exitCode: 0, report: { schema: DESIGN_SIZE_BUDGET_SCHEMA, ok: true, inputs: { profile: budget.profile, modules, criteria, adrs }, budget: { prd: budget.prd, spec: budget.spec, adr: budget.adr } } };
  } catch { return usage("--profile must be feature or epic"); }
}

const HELP = "usage: design-size-budget.mjs --profile <feature|epic> --modules <n> --criteria <n> [--adrs <n>] | --root <dir> --prd <path> --spec <path> [--adr <path> ...] [--profile <feature|epic>] (read-only and advisory: prints one JSON line, schema pipeline.design-size-budget.v1; exit 0 for every advisory result, 2 for a usage error)";

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv.length === 3 && (process.argv[2] === "--help" || process.argv[2] === "-h")) {
  // `--help` or `-h` as the only argument: print the usage and measure nothing.
  process.stdout.write(`${HELP}\n`);
} else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = runDesignSizeBudget();
  process.stdout.write(`${JSON.stringify(result.report)}\n`);
  process.exitCode = result.exitCode;
}
