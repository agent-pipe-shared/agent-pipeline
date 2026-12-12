#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * architecture-adoption.mjs -- Architecture Adoption Demand, Proposal Generator, and State Management.
 * (WP-D4, Issue #109, AC-9, AC-17, Spec §7.4, Doctrine §5 & §6)
 *
 * Provides:
 *   - resolveAdoptionState(rootDir): Resolves repository adoption state or evaluates baseline presence.
 *   - generateAdoptionProposal(rootDir): Produces staged, priced 4-stage adoption roadmap.
 *   - applyAdoptionDecision(options): Persists durable PO adoption decisions.
 *   - checkPlanningAdoptionDisposition(rootDir, taskScope): Asserts task scope has resolved architecture disposition (AC-17).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prepareAdoptionAuthority } from "../lib/architecture-adoption-authority.mjs";
import { signaturePurposeForRepo } from "../lib/po-human-approval-core.mjs";
import { readHumanApprovalMode } from "../lib/critical-human-proof-policy.mjs";
import { signingApprovalModeRefusal } from "./po-human-approval-part-1.mjs";
import { STATE_ADOPTION_REQUIRED, STATE_DEFERRED, PIPELINE_STATE_SCRIPT, greenfieldMaterializationPending, resolveAdoptionState, generateAdoptionProposal, applyAdoptionDecision, checkPlanningAdoptionDisposition } from "../lib/architecture-adoption-state.mjs";
export { DEFAULT_ROOT, SCHEMA_ADOPTION_STATE, SCHEMA_ADOPTION_PROPOSAL, STATE_ADOPTION_REQUIRED, STATE_APPROVED_SCOPED, STATE_DEFERRED, STATE_PARTIAL, STATE_MATERIALIZATION_REQUIRED, greenfieldMaterializationPending, adoptionRequiredRationale, resolveAdoptionState, generateAdoptionProposal, applyAdoptionDecision, checkPlanningAdoptionDisposition } from "../lib/architecture-adoption-state.mjs";

const SCRATCH_OUT_REFUSAL = "--out must name a regular file inside this root's own scratch/ directory (never outside scratch/, never through a symlink)";

const CLASS9_REQUIRED_SCOPE_PATHS = Object.freeze(["architecture/map", "project/pipeline.json", "pipeline.user.yaml"]);

function scopeCoversRequiredPath(entries, requiredPath) {
  const req = requiredPath.replace(/\\/gu, "/").replace(/^\.\/+/u, "").replace(/\/+$/u, "");
  return entries.some((raw) => {
    const entry = String(raw ?? "").trim().replace(/\\/gu, "/").replace(/^\.\/+/u, "").replace(/\/+$/u, "");
    if (entry === "" ) return false;
    if (entry === "." || entry === "*" || entry === "**") return true;
    return req === entry || req.startsWith(`${entry}/`);
  });
}

function missingClass9ScopeInputs(scopeValue) {
  const entries = Array.isArray(scopeValue) ? scopeValue : (typeof scopeValue === "string" && scopeValue.trim() !== "" ? [scopeValue] : []);
  return CLASS9_REQUIRED_SCOPE_PATHS.filter((req) => !scopeCoversRequiredPath(entries, req));
}

function outsideScratch(rel) {
  return rel === "" || rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || path.isAbsolute(rel);
}

/**
 * ADOPT-SIGN-F: the lexical half of the `prepare --out` boundary. A relative value resolves
 * against --root, so the check does not depend on the working directory. Returns the absolute
 * target, or null when the target is not strictly inside `<root>/scratch/`. Touches nothing.
 */
function scratchOutTarget(rootDir, out) {
  const target = path.resolve(rootDir, out);
  return outsideScratch(path.relative(path.resolve(rootDir, "scratch"), target)) ? null : target;
}

/**
 * ADOPT-SIGN-F: the filesystem half. Writes `bytes` to `target` only after the real parent
 * directory is confirmed inside the real `<root>/scratch/` and the target is absent or an
 * unlinked regular file, mirroring the guard `sign-intent` applies to its own scratch mirror
 * writes. Returns false (having written nothing) when any of that does not hold.
 */
function writeScratchOut(rootDir, target, bytes) {
  const scratchRoot = path.resolve(rootDir, "scratch");
  try {
    if (fs.existsSync(scratchRoot) && fs.lstatSync(scratchRoot).isSymbolicLink()) return false;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (outsideScratch(path.relative(fs.realpathSync(scratchRoot), fs.realpathSync(path.dirname(target)))) && fs.realpathSync(path.dirname(target)) !== fs.realpathSync(scratchRoot)) return false;
    try {
      const existing = fs.lstatSync(target);
      if (!existing.isFile() || existing.isSymbolicLink() || existing.nlink > 1) return false;
    } catch (error) {
      if (error?.code !== "ENOENT") return false;
    }
    fs.writeFileSync(target, bytes);
    return true;
  } catch {
    return false;
  }
}

// CLI handler
function runCli() {
  const args = process.argv.slice(2);
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    console.log("Usage: node architecture-adoption.mjs <status|propose|check|prepare|apply> --root <repo> [--json] [--decision <approved-scoped|partial>] [--scope <path>]... [--rationale <text>] [--decided-at <now|ISO>] [--out <scratch/file.json>] [--request <scratch/req.json>] [--proof <scratch/proof.json>]");
    process.exit(0);
  }
  let rootDir = process.cwd();
  let command = "status";
  let decision = null;
  let scope = null;
  let expires = null;
  let reviewDate = null;
  let decisionRef = null;
  let decidedAt = null;
  let approvalRequest = null;
  let proof = null;
  let chatApproval = null;
  let by = "PO";
  let rationale = "Architecture adoption decision applied via CLI";
  let rationaleGiven = false;
  let json = false;
  let taskScope = null;
  let out = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--root" && args[i + 1]) {
      rootDir = path.resolve(args[++i]);
    } else if (arg === "--decision" && args[i + 1]) {
      decision = args[++i];
    } else if (arg === "--scope" && args[i + 1]) {
      const suppliedScope = args[++i];
      scope = scope === null ? suppliedScope : [...(Array.isArray(scope) ? scope : [scope]), suppliedScope];
      taskScope = suppliedScope;
    } else if (arg === "--expires" && args[i + 1]) {
      expires = args[++i];
    } else if (arg === "--review-date" && args[i + 1]) {
      reviewDate = args[++i];
    } else if (arg === "--decision-ref" && args[i + 1]) {
      decisionRef = args[++i];
    } else if (arg === "--decided-at" && args[i + 1]) {
      decidedAt = args[++i];
    } else if (arg === "--request" && args[i + 1]) {
      approvalRequest = JSON.parse(fs.readFileSync(args[++i], "utf8"));
    } else if (arg === "--proof" && args[i + 1]) {
      proof = JSON.parse(fs.readFileSync(args[++i], "utf8"));
    } else if (arg === "--chat-approval" && args[i + 1]) {
      chatApproval = JSON.parse(fs.readFileSync(args[++i], "utf8"));
    } else if (arg === "--by" && args[i + 1]) {
      by = args[++i];
    } else if (arg === "--rationale" && args[i + 1]) {
      rationale = args[++i];
      rationaleGiven = true;
    } else if (arg === "--out" && args[i + 1]) {
      out = args[++i];
    } else if (arg === "--json") {
      json = true;
    } else if (!arg.startsWith("--")) {
      command = arg;
    } else {
      throw new Error(`Unknown or incomplete option: ${arg}`);
    }
  }

  // D162 S2: no new deferral; refused before anything is built or written (also not the --out file).
  if ((command === "prepare" || command === "apply") && decision === STATE_DEFERRED) {
    console.error("ADOPTION-DEFERRAL-RETIRED: a new deferred adoption can no longer be created (D162). Migrate to the measured baseline instead: run architecture-measure.mjs --apply, then prepare and apply --decision approved-scoped.");
    process.exit(1);
  }

  // C20 w252 (G20-5): an approved greenfield design package resolves its disposition through materialization.
  if ((command === "prepare" || command === "apply") && greenfieldMaterializationPending(rootDir)) {
    console.error(`ADOPTION-GREENFIELD-MATERIALIZE: this repository has an approved design package awaiting materialization; it carries the scoped architecture disposition. Run: node "${PIPELINE_STATE_SCRIPT}" materialize-architecture (an agent step, no PO signature). The adoption route (prepare/apply) is for existing repositories only. Nothing was written.`);
    process.exit(1);
  }

  // C20 w252 (G20-5): apply reads the decision fields from the signed request when they are not given again.
  // The subject digest comparison in applyAdoptionDecision still binds every value to the signature.
  if (command === "apply" && approvalRequest?.subject && typeof approvalRequest.subject === "object") {
    const subject = approvalRequest.subject;
    if (decision === null || decision === undefined) decision = subject.decision;
    if (scope === null) scope = subject.scope;
    if (!rationaleGiven && typeof subject.rationale === "string") rationale = subject.rationale;
    if (decisionRef === null) decisionRef = subject.decisionRef ?? null;
    if (expires === null) expires = subject.expiresAt ?? null;
    if (reviewDate === null) reviewDate = subject.reviewDate ?? null;
  }

  if (out !== null && command !== "prepare") {
    console.error("Error: --out is only valid with the 'prepare' command");
    process.exit(1);
  }

  switch (command) {
    case "prepare": {
      // ADOPT-SIGN-F: the closed shell grammar admits no redirect, so the request file the PO signs is
      // written by `prepare` itself. The boundary is checked BEFORE the request is built and before
      // anything is written, so a refused --out leaves no file behind.
      let outTarget = null;
      if (out !== null) {
        outTarget = scratchOutTarget(rootDir, out);
        if (outTarget === null) {
          console.error(`Error: ${SCRATCH_OUT_REFUSAL}`);
          process.exit(1);
        }
      }
      // Toolbox D10: the missing or malformed instant used to end in a TypeError from the authority module. It is part of the signed request,
      // so name the flag and the exact form here, before anything is built or written.
      // G20-18: the agent has no admitted way to read the clock (node -e is refused), so `now` is resolved here, once, into the signed instant.
      if (decidedAt === "now") decidedAt = new Date().toISOString();
      if (typeof decidedAt !== "string" || !Number.isFinite(Date.parse(decidedAt)) || new Date(decidedAt).toISOString() !== decidedAt) {
        console.error("Error: prepare needs --decided-at now (recommended) or a UTC instant in the form new Date().toISOString() prints, for example 2026-11-01T10:00:00.000Z. It is part of the request the PO signs; apply reads it back from that request file, so it is given once, here.");
        process.exit(1);
      }
      // C41: refuse an uncommitted pipeline.user.yaml BEFORE building or writing the adoption request,
      // so the PO is not asked to sign a request that sign-intent would immediately reject.
      const approvalModeRefusal = signingApprovalModeRefusal(readHumanApprovalMode(rootDir));
      if (approvalModeRefusal !== null) {
        console.error(approvalModeRefusal.message);
        process.exit(1);
      }
      const request = prepareAdoptionAuthority({ rootDir, decision, scope, rationale, expiresAt: expires, reviewDate, decidedAt, decisionRef });
      // C43 (Antigravity Windows finding): warn BEFORE PO signature when approved-scoped omits Class 9 (profile-drift) inputs.
      if (decision === "approved-scoped") {
        const missingClass9 = missingClass9ScopeInputs(scope);
        if (missingClass9.length > 0) {
          console.error(`WARNING (ADOPTION-CLASS9-SCOPE-GAP): --decision approved-scoped is missing architecture-fitness Class 9 (profile-drift) scope input(s): ${missingClass9.join(", ")}. submit-plan will refuse Class 9 after signing unless your --scope list covers architecture/map, project/pipeline.json, and pipeline.user.yaml.`);
        }
      }
      // One byte string feeds both sinks, so the file is byte-identical to the stdout form by construction.
      const bytes = `${JSON.stringify(request, null, 2)}\n`;
      if (outTarget !== null) {
        if (!writeScratchOut(rootDir, outTarget, bytes)) {
          console.error(`Error: ${SCRATCH_OUT_REFUSAL}`);
          process.exit(1);
        }
        const relOut = path.relative(rootDir, outTarget).split(path.sep).join("/");
        const proofRel = /request/u.test(path.basename(relOut))
          ? relOut.replace(/request(?=[^/]*$)/u, "proof")
          : relOut.replace(/(\.[^.]+)?$/u, "-proof$1");
        console.error(`adoption request written: ${relOut}`);
        console.error(`Next (after PO signs): node ${fileURLToPath(import.meta.url)} apply --root ${rootDir} --decision ${decision} --request ${relOut} --proof ${proofRel}`);
      }
      console.error(`Purpose: ${signaturePurposeForRepo(rootDir, "architecture-adoption").text}`);
      process.stdout.write(bytes);
      break;
    }
    case "status": {
      const state = resolveAdoptionState(rootDir);
      if (json) {
        console.log(JSON.stringify(state, null, 2));
      } else {
        console.log(`Adoption State: ${state.state}`);
        console.log(`Scope: ${state.scope || "(unconfigured)"}`);
        console.log(`CoverageClass: ${state.coverageClass} (confidence: ${state.confidence})`);
        if (state.rationale) console.log(`Rationale: ${state.rationale}`);
        if (state.expiresAt) console.log(`ExpiresAt: ${state.expiresAt}`);
      }
      process.exit(state.state === STATE_ADOPTION_REQUIRED ? 1 : 0);
      break;
    }
    case "propose": {
      const proposal = generateAdoptionProposal(rootDir);
      if (json) {
        console.log(JSON.stringify(proposal, null, 2));
      } else {
        console.log("=== Architecture Adoption Staged Proposal ===");
        console.log(`GeneratedAt: ${proposal.generatedAt}`);
        console.log(`CoverageClass: ${proposal.coverageClass} (confidence: ${proposal.confidence})`);
        console.log(`Total Estimated Units: ${proposal.estimatedTotalEffort.units} (${proposal.estimatedTotalEffort.status})`);
        console.log("\nStages:");
        for (const st of proposal.stages) {
          console.log(`  Stage ${st.stage}: ${st.name} [${st.effort.units} units, ${st.effort.status}]`);
          console.log(`    ${st.description}`);
        }
        console.log("\nWhat is NOT proposed:");
        for (const item of proposal.whatIsNotProposed) {
          console.log(`  - ${item}`);
        }
        if (proposal.additiveDesignBlockTemplate !== null && proposal.additiveDesignBlockTemplate !== undefined) {
          console.log("\nAdditive design starter (0-override module additions in adopted repos):");
          console.log(`  ${proposal.additiveDesignBlockTemplate.instructions}`);
        }
      }
      process.exit(0);
      break;
    }
    case "apply": {
      if (!decision) {
        console.error("Error: --decision is required for 'apply' (approved-scoped | partial)");
        process.exit(1);
      }
      const applied = applyAdoptionDecision({
        rootDir,
        decision,
        scope,
        rationale,
        expiresAt: expires,
        reviewDate,
        decisionRef,
        by,
        approvalRequest,
        proof,
        chatApproval
      });
      if (json) {
        console.log(JSON.stringify(applied, null, 2));
      } else {
        console.log(`Applied adoption decision: ${applied.state}`);
        console.log(`Scope: ${applied.scope}`);
        console.log(`DecisionRef: ${applied.decisionRef}`);
        console.log(`Rationale: ${applied.rationale}`);
      }
      process.exit(0);
      break;
    }
    case "check": {
      const check = checkPlanningAdoptionDisposition(rootDir, taskScope);
      if (json) {
        console.log(JSON.stringify(check, null, 2));
      } else {
        if (check.ok) {
          console.log(`Planning disposition check PASSED: ${check.disposition}`);
          if (check.scope) console.log(`Scope: ${check.scope}`);
          if (check.expiresAt) console.log(`ExpiresAt: ${check.expiresAt}`);
        } else {
          console.error(`Planning disposition check FAILED: ${check.error}`);
        }
      }
      process.exit(check.ok ? 0 : 1);
      break;
    }
    default: {
      console.error(`Unknown command "${command}". Valid commands: status | propose | prepare | apply | check`);
      process.exit(1);
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runCli();
}
