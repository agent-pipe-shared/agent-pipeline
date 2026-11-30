#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { findReusableProductReceipt } from "./verify-evidence-producer.mjs";
import { diagnosticEvidenceLocation, diagnosticPath, newDiagnosticPath } from "../lib/critic-diagnostic-evidence.mjs";
import { produceCriticDiagnostic } from "../lib/critic-diagnostic-producer.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";

/**
 * C66 TF3B (ADR-0122 Decision 3): before the suite is captured, ask the Verify producer for a receipt of this exact commit, tree and command (`findReusableProductReceipt`, the one finder; it never throws and
 * writes nothing). A found receipt is handed to the lib producer as `derivedReceipt`, which re-checks it and then labels the result verify-receipt-derived; null leaves the capture exactly as it was.
 */
function findDerivedReceipt({ root, candidate = "HEAD", command }) {
  const rev = (ref) => { const result = spawnSync("git", ["-C", root, "rev-parse", "--verify", ref], { encoding: "utf8", timeout: 10000 }); return result.status === 0 ? result.stdout.trim() : null; };
  const commit = rev(`${candidate}^{commit}`), tree = rev(`${candidate}^{tree}`);
  // C72 W1-C (B26): HEAD may be past the candidate by evidence-only commits (a delta round); the lib producer re-checks that before it trusts the receipt, and the receipt stays bound to the candidate's commit and tree.
  return commit === null || tree === null ? null : findReusableProductReceipt({ root, commit, tree, command, allowFollowers: true });
}

export function runCriticDiagnosticCli(argv) {
  const split = argv.indexOf("--");
  if (split < 0) throw new Error("Usage: critic-diagnostic-evidence --root ROOT --spec PATH --log specs/<feature>/evidence/NAME.log --out specs/<feature>/evidence/NAME.json [--candidate REF] [--base REF] [--guardrail PATH] [--full-verify PATH] [--pending ID] -- COMMAND ARGS (registration, FPR-DIAG-PATH, checks specs/<feature>/evidence/, not a bare evidence/)");
  const options = { guardrailPaths: [], pending: [], command: argv.slice(split + 1) };
  let out;
  for (let i = 0; i < split; i += 2) {
    const flag = argv[i], value = argv[i + 1];
    if (value === undefined || i + 1 === split) throw new Error("Missing argument value");
    if (flag === "--guardrail") options.guardrailPaths.push(value);
    else if (flag === "--pending") options.pending.push(value);
    else if (flag === "--out") out = value;
    else {
      const key = { "--root": "root", "--spec": "specPath", "--log": "logPath", "--candidate": "candidate", "--base": "baseRef","--full-verify": "fullVerifyPath", "--label": "label" }[flag];
      if (!key || Object.hasOwn(options, key)) throw new Error("Unknown or duplicate argument");
      options[key] = value;
    }
  }
  diagnosticPath(out);
  if (diagnosticEvidenceLocation(out) === null || out === options.logPath) throw new Error("Diagnostic output must be a separate evidence path");
  const target = newDiagnosticPath(options.root, out);
  // C73 S4c: without --base nothing is derived, so the required guardrails of the accepted earlier diagnostic of this round (same candidate, registered, valid) are carried instead; add-only.
  const evidence = produceCriticDiagnostic({ ...options, derivedReceipt: findDerivedReceipt(options), inheritEarlierGuardrails: options.baseRef === undefined });
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(evidence, null, 2) + "\n", { flag: "wx" });
  return { schema: "pipeline.critic-diagnostic-production.v1", path: out, fullVerify: evidence.fullVerify.status, targeted: evidence.targeted.status, releaseQualified: false };
}
export const CRITIC_DIAGNOSTIC_EVIDENCE_HELP = [
  "critic-diagnostic-evidence.mjs --root ROOT --spec PATH --log specs/<feature>/evidence/NAME.log --out specs/<feature>/evidence/NAME.json [--candidate REF] [--guardrail PATH] [--full-verify PATH] [--pending ID] -- COMMAND ARGS",
  "",
  "Paths: registration (FPR-DIAG-PATH) checks that the artifact lives under specs/<feature>/evidence/ for the active feature; a bare evidence/ path is produced but then refused at registration.",
  "Evidence route (run in this order):",
  "  1. Produce the diagnostic with scripts/critic-diagnostic-evidence.mjs (this script).",
  "  2. Register it WITHOUT committing first (registration reads the working tree): register-feature-package.mjs --root <root> --add-diagnostic-evidence <path>",
  "  3. Commit the artifact, its log and the manifest the registration names in ONE evidence-only commit (the only form the admission accepts).",
  "  4. Rerun critic-dispatch-preflight.mjs with --registration-commit <that commit>.",
  "  5. If the range contains the handover file or a retained Critic result, first run critic-correction-input-bindings.mjs derive --root <root> --base <base> --head <candidate> --out <file under scratch/> and pass that file as --correction-input-bindings <file> (admit and finalize: review.correctionInputBindings, same value). Optional: the preflight derives the same bindings itself when the flag is omitted (echoed with derived: true); a history-named file in the range is refused early with CDP-HISTORY-IN-RANGE.",
  "",
].join("\n");
if (isDirectInvocation(import.meta.url)) {
  if (process.argv.length === 3 && process.argv[2] === "--help") { process.stdout.write(CRITIC_DIAGNOSTIC_EVIDENCE_HELP); process.exit(0); }
  try { console.log(JSON.stringify(runCriticDiagnosticCli(process.argv.slice(2)))); }
  catch (error) { console.error(error.message || error.code); process.exitCode = 1; } // N40: a coded refusal prints "CODE: cause and repair" when it has one, the bare code otherwise
}
