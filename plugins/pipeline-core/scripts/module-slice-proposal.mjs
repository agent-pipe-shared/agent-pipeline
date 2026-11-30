#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Slices follow modules (candidate 19, M1.4): print the slice-queue proposal for the modules of an approved architecture design.
 *
 *   module-slice-proposal.mjs --prd <repository-relative PRD path> [--root <dir>] [--max-serial-depth <1-16>]
 *
 * Read-only: it parses the `pipeline-architecture-design` block of the PRD with the same parser the design approval uses, cuts one
 * slice per module (modules that write the same path are bundled into one slice; lib/module-slice-proposal.mjs) and prints ONE JSON
 * document: `serialDepth` and `criticalPath` first, then the waves, slices and `addCommands`. It never writes a queue and never dispatches.
 * Run the printed `addCommands` as `slice-queue.mjs <argv> --queue <path>` (the first with `--init-feature <feature>` when the queue
 * does not exist yet); the queue library validates every add. Exit 0 proposal, 2 usage, 3 design or proposal refused.
 *
 * C68 D17: a plan deeper than the cap (3 by default) is refused with exit 3 and MSP-SERIAL-DEPTH-EXCEEDED, names the chain and prints no
 * add commands; the repair is first bundling modules of the chain in the PRD design block, second the PO for a real provider-before-consumer
 * order: C72b D1, `--max-serial-depth` above the default is refused (exit 3, MSP-SERIAL-DEPTH-PO-REQUIRED) for a plan deeper than the default,
 * because an agent never raises the depth without a PO record and none can be read yet.
 */
import { resolve } from "node:path";

import { argumentFindings } from "../lib/argument-findings.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { readPrdModules } from "../lib/module-dispatch-scope.mjs";
import { DEFAULT_MAX_SERIAL_DEPTH, MAX_SERIAL_DEPTH_LIMIT, MODULE_SLICE_PROPOSAL_SCHEMA, proposeSlicesFromModules } from "../lib/module-slice-proposal.mjs";

export const EXIT = Object.freeze({ OK: 0, USAGE: 2, REFUSED: 3 });
const USAGE = `usage: module-slice-proposal.mjs --prd <repository-relative path> [--root <dir>] [--max-serial-depth <1-${MAX_SERIAL_DEPTH_LIMIT}>]`;

function usage(reason) { return { exit: EXIT.USAGE, output: { ok: false, schema: MODULE_SLICE_PROPOSAL_SCHEMA, code: "MSP-USAGE", reason, usage: USAGE } }; }

export function run(argv, cwd = process.cwd()) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];
    if (!["--prd", "--root", "--max-serial-depth"].includes(name)) return usage(`unknown argument ${String(name).slice(0, 40)}`);
    if (typeof value !== "string" || value.startsWith("--")) return usage(`${name} needs a value`);
    if (Object.hasOwn(flags, name)) return usage(`${name} given twice`);
    flags[name] = value;
  }
  const cap = flags["--max-serial-depth"] === undefined ? DEFAULT_MAX_SERIAL_DEPTH : Number(flags["--max-serial-depth"]);
  // C71-P: the missing --prd and an invalid --max-serial-depth are named together.
  const findings = argumentFindings([{ flag: "--prd", form: "<repository-relative path>" }, { flag: "--max-serial-depth", form: `<1-${MAX_SERIAL_DEPTH_LIMIT}>`, required: false, valid: (value) => /^\d{1,2}$/u.test(value) && cap >= 1 && cap <= MAX_SERIAL_DEPTH_LIMIT }], flags);
  if (findings.length > 0) return usage(findings.join("; "));
  const root = resolve(cwd, flags["--root"] ?? ".");
  // M1.4: the briefing tool reads the modules through this same function (lib/module-dispatch-scope.mjs), so both tools see one cut.
  const read = readPrdModules(root, flags["--prd"]);
  if (!read.ok) {
    if (read.code === "DBG-MODULE-PLAN-UNREADABLE") return usage(`--prd: ${read.message}`);
    return { exit: EXIT.REFUSED, output: { ok: false, schema: MODULE_SLICE_PROPOSAL_SCHEMA, code: read.code, reason: "the architecture design of the PRD is not valid; the proposal needs the approved design package", ...(typeof read.field === "string" ? { field: read.field } : {}) } };
  }
  const proposal = proposeSlicesFromModules(read.modules);
  const chainOf = () => proposal.criticalPath.join(" -> ");
  // C72b D1 (B6): an agent never raises the serial depth by itself. A plan deeper than the default that leans on `--max-serial-depth` above it needs a PO decision recorded for that depth; none can be read yet.
  if (proposal.ok && proposal.serialDepth > DEFAULT_MAX_SERIAL_DEPTH && cap > DEFAULT_MAX_SERIAL_DEPTH) {
    return { exit: EXIT.REFUSED, output: { ok: false, schema: MODULE_SLICE_PROPOSAL_SCHEMA, code: "MSP-SERIAL-DEPTH-PO-REQUIRED", reason: `the plan runs ${proposal.serialDepth} slices one after the other (${chainOf()}); a depth above ${DEFAULT_MAX_SERIAL_DEPTH} needs a PO decision recorded for that depth, and no such record exists, so --max-serial-depth ${cap} does not lift the cap`, serialDepth: proposal.serialDepth, maxSerialDepth: cap, criticalPath: proposal.criticalPath, repair: `first, bundle modules on this chain in the PRD design block (modules that write the same file are one slice); second, a real provider-before-consumer chain deeper than ${DEFAULT_MAX_SERIAL_DEPTH} is for the PO to approve: put the chain to the PO (an agent does not raise it)` } };
  }
  if (proposal.ok && proposal.serialDepth > cap) {
    return { exit: EXIT.REFUSED, output: { ok: false, schema: MODULE_SLICE_PROPOSAL_SCHEMA, code: "MSP-SERIAL-DEPTH-EXCEEDED", reason: `the plan runs ${proposal.serialDepth} slices one after the other (cap ${cap}): ${chainOf()}`, serialDepth: proposal.serialDepth, maxSerialDepth: cap, criticalPath: proposal.criticalPath, repair: `first, bundle modules on this chain in the PRD design block (modules that write the same file are one slice); second, when the chain is a real provider-before-consumer order, a depth above ${DEFAULT_MAX_SERIAL_DEPTH} is for the PO to approve (--max-serial-depth above ${DEFAULT_MAX_SERIAL_DEPTH} is refused MSP-SERIAL-DEPTH-PO-REQUIRED, not granted): put the chain to the PO` } };
  }
  return { exit: proposal.ok ? EXIT.OK : EXIT.REFUSED, output: proposal };
}

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  // C72 W1-B: `--help` alone prints the usage and runs nothing (the same shape as prepare-dispatch and slice-queue).
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) process.stdout.write(`${USAGE}\nPrints the slice-queue proposal for the modules of the PRD's approved architecture design, read-only. Exit 0 proposal, 2 usage, 3 design or proposal refused.\n`);
  else {
    const { exit, output } = run(argv);
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    process.exitCode = exit;
  }
}
