#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// Repair route for the session-power address root named by the SP-ADDRESS refusal (D71, D72).
//
//   node <plugin-root>/scripts/session-power-address-repair.mjs plan
//   node <plugin-root>/scripts/session-power-address-repair.mjs apply --plan-sha256 <planSha256 from plan>
//
// `plan` never changes the address root (it writes only its own full-plan file, under the working directory's scratch/ when that exists, else the temp directory). `apply` moves slots of repositories that no longer exist into
// `<home>/.apsp-aside/<UTC stamp>-<8 hex>/` and reads the result back; nothing is removed.
// The home is always the OS account's home (D72: no redirectable authority path), so this CLI has
// no option, environment variable or argument that selects another one.
// Exit 0 on success, 2 on a typed refusal, 1 on an unexpected failure.
import { lstatSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AddressRepairError, applyAddressRootRepair, planAddressRootRepair, summarizeAddressPlan, summarizeAddressRefusal, summarizeAddressResult } from "../lib/session-power-address-repair.mjs";

const USAGE = "usage: session-power-address-repair.mjs plan | session-power-address-repair.mjs apply --plan-sha256 <64 hex from plan>";

export function parseAddressRepairArgs(argv) {
  const [verb, ...rest] = argv;
  if (verb === "plan" && rest.length === 0) return { verb };
  if (verb === "apply" && rest.length === 2 && rest[0] === "--plan-sha256" && /^[a-f0-9]{64}$/.test(rest[1])) {
    return { verb, planSha256: rest[1] };
  }
  throw new AddressRepairError("ARR-USAGE", USAGE);
}

// C72 W2-RT2 (B15): a full plan or result was 1.1 MB on stdout. The full document goes to a private file
// in the temp directory (named by digest); stdout carries the counts, the first entries and the digest.
// C73 G9b (B15): where the directory goes. The working directory's `scratch/` when that is a real directory (an agent in that project may read the file there;
// the temp directory is outside its read scope), else the temp directory as before. A symlinked `scratch/` is never followed. Never created: no `scratch/`, no write there.
export function fullFileBase(cwd = process.cwd(), temp = tmpdir()) {
  const scratch = join(cwd, "scratch");
  try { return lstatSync(scratch).isDirectory() ? scratch : temp; } catch { return temp; } // lstat: a symlink is not a directory here
}

function writeFull(name, value) {
  const file = join(mkdtempSync(join(fullFileBase(), "address-repair-")), name); // a fresh private (0700) directory, never a predictable shared path
  writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`, { mode: 0o600 });
  return file;
}

function printablePlan(plan) {
  const script = fileURLToPath(import.meta.url);
  const summary = summarizeAddressPlan(plan, { planFile: writeFull(`address-repair-plan-${plan.planSha256.slice(0, 16)}.json`, plan) });
  return { ...summary, ...(plan.candidates.length > 0 ? { applyCommand: `node ${script} apply --plan-sha256 ${plan.planSha256}` } : {}) };
}

function printableResult(result) {
  return summarizeAddressResult(result, { resultFile: writeFull(`address-repair-result-${result.planSha256.slice(0, 16)}.json`, result) });
}

function main(argv) {
  let output;
  let exitCode = 0;
  try {
    const args = parseAddressRepairArgs(argv);
    const home = userInfo().homedir;
    output = args.verb === "plan"
      ? printablePlan(planAddressRootRepair({ home }))
      : printableResult(applyAddressRootRepair({ home, expectedPlanSha256: args.planSha256 }));
  } catch (error) {
    if (error instanceof AddressRepairError) {
      output = summarizeAddressRefusal(error); // C73 G9b (B15): a list in the details prints as a count and the first entries
      exitCode = 2;
    } else {
      output = { status: "failed", code: "ARR-UNEXPECTED", message: String(error?.message ?? error).slice(0, 256) };
      exitCode = 1;
    }
  }
  process.stdout.write(`${JSON.stringify(output)}\n`);
  process.exitCode = exitCode;
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) main(process.argv.slice(2));
