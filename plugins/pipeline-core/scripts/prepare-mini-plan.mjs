#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/** CLI wrapper for 1-command mini-profile express plan preparation (ADR-0130 D3). */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { runPrepareMiniPlan } from "../lib/mini-express-plan.mjs";
import { isBlank, parseExactFlags, projectDir } from "../lib/pipeline-state-core.mjs";
import { run as runPipelineState } from "./pipeline-state.mjs";

const USAGE = "Usage: node prepare-mini-plan.mjs --by <name> --input <scratch/file.json> [--root <dir>]";
const HELP_TEXT = [
  USAGE,
  "",
  "Minimal closed --input JSON skeleton (pipeline.mini-plan-input.v1):",
  JSON.stringify({
    schema: "pipeline.mini-plan-input.v1",
    featureId: "my-mini-feature",
    title: "Short feature title",
    problem: "Concise problem statement.",
    paths: ["src/example.mjs"],
    tests: ["tests/example.test.mjs"],
    criteria: [
      {
        id: "AC-1",
        text: "WHEN action runs, THE SYSTEM SHALL respond. Journeys: primary flow; reload; error retry. Asserts: persisted state and rendered output.",
        evidence: "tests/example.test.mjs",
      },
    ],
  }, null, 2),
  "",
  "Notes:",
  "- Optional architecture block: {\"mode\": \"inherit\" | \"extend\", \"defaultModuleId\": \"<id>\", \"addModules\": [...], \"extendModules\": [{\"id\": \"<id>\", \"addOwnedPaths\": [...], \"addVerificationEntryPoints\": [...]}]}. Do not put architecture/ files in paths[].",
  "- Every tests[] and criteria[].evidence entry must be a .test.(m|c)?js path or command:<id> (never a .browser.mjs script or prose; put browser/helper scripts in paths[] or register a command:<id>).",
  "- User-facing criteria[].text must include 'Journeys: <flow>; Asserts: <effect>.' (required by PLR-HANDOFF-NO-JOURNEY); tag non-user-facing criteria with '[not user-facing: reason]'.",
  "- Replace example strings with real text and avoid angle-bracket placeholders like <value> (or TODO/TBD/REPLACE/{{...}}) in criteria[].text, title, or problem.",
].join("\n");

export function main(argv = process.argv.slice(2)) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP_TEXT);
    return 0;
  }
  const allowed = argv.includes("--root") ? new Set(["by", "input", "root"]) : new Set(["by", "input"]);
  const parsed = parseExactFlags(argv, allowed);
  if (!parsed.ok || isBlank(parsed.value?.by) || isBlank(parsed.value?.input)) {
    console.error(`Error: prepare-mini-plan refused (MINI-PLAN-ARGS-INVALID). ${USAGE}`);
    return 2;
  }
  const dir = (() => {
    if (!parsed.value.root) return projectDir();
    const abs = resolve(parsed.value.root);
    try { return (realpathSync.native ?? realpathSync)(abs); } catch { return abs; }
  })();
  const res = runPrepareMiniPlan({
    dir,
    by: parsed.value.by,
    inputPath: parsed.value.input,
    runSubcommand: runPipelineState,
  });
  if (!res.ok) {
    console.error(`Error: prepare-mini-plan refused (${res.code}): ${res.message}`);
    return 2;
  }
  console.log(JSON.stringify(res.payload, null, 2));
  return 0;
}

if (isDirectInvocation(import.meta.url)) {
  process.exitCode = main();
}
