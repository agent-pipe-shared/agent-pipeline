#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Cross-runner public transport for the detached PO-proof flow.
 *
 * prepare emits a request only. A human signs its intent digest in a separate
 * trusted terminal/device; this program contains no signer and accepts no
 * private-key material. verify accepts only public proof/trust-policy data.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { createThreatModelApprovalRequest, readPublicRepositoryFile, verifyThreatModelApprovalRequest } from "../lib/threat-model-approval-request.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { cleanTreeRemedy, discardConsumedUntrackedResumeHint } from "../lib/pipeline-owned-files.mjs";

const usage = "Usage: po-approval-request.mjs prepare --feature-id cyb-4 --plan <repo-path> --spec <repo-path> --model <repo-path> [--repo-root <path>] | verify --request <external-public-json> --authority <external-public-json> --proof <external-public-json> [--repo-root <path>]";

export function parseArgs(argv) {
  const [command, ...tokens] = argv;
  const values = { command, repoRoot: process.cwd() };
  const supplied = new Set();
  for (let index = 0; index < tokens.length; index += 1) {
    const key = tokens[index];
    if (!key.startsWith("--")) return { error: usage };
    const value = tokens[index + 1];
    if (typeof value !== "string" || value.startsWith("--")) return { error: usage };
    const normalized = key.slice(2).replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase());
    if (!new Set(["featureId", "plan", "spec", "model", "repoRoot", "request", "authority", "proof"]).has(normalized) || supplied.has(normalized)) return { error: usage };
    supplied.add(normalized);
    values[normalized] = value; index += 1;
  }
  return values;
}

export function observeCleanCandidate(repoRoot, deps = {}) {
  const root = resolve(repoRoot);
  // C70 A: a consumed, untracked resume hint is the Pipeline's own leftover, not the person's work: discard it like the close does.
  if (discardConsumedUntrackedResumeHint(root, deps)) process.stderr.write("discarded the consumed, untracked project/resume-hint.json before the clean-tree check\n");
  const dirty = execFileSync("git", ["-C", root, "status", "--porcelain=v1", "--untracked-files=all"], { encoding: "utf8" });
  // PF-36: when only the Pipeline's own files are dirty, the refusal names the command that commits exactly them.
  if (dirty !== "") {
    const remedy = cleanTreeRemedy(dirty, root);
    throw new Error(`repository must be clean before preparing a PO approval request${remedy ? `; ${remedy}` : ""}`);
  }
  const commit = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const tree = execFileSync("git", ["-C", root, "rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();
  return { commit, tree };
}

function externalJson(repoRoot, path) {
  const root = resolve(repoRoot); const source = resolve(path);
  if (source === root || source.startsWith(`${root}/`)) throw new Error("request, proof and trust policy must be supplied outside the repository");
  return JSON.parse(readFileSync(source, "utf8"));
}

/** Accept the public wrapper emitted by this CLI as well as the bare request. */
export function approvalRequestFromExternalJson(value) {
  if (value && typeof value === "object" && !Array.isArray(value) && value.ok === true && Object.keys(value).length === 2 && Object.hasOwn(value, "value")) return value.value;
  return value;
}

function currentCandidateMatches(request, candidate) {
  return request?.candidate?.commit === candidate.commit && request?.candidate?.tree === candidate.tree;
}

export function run(argv = process.argv.slice(2), dependencies = {}) {
  const args = parseArgs(argv);
  if (args.error) throw new Error(args.error);
  if (args.command === "prepare") {
    if (!args.featureId || !args.plan || !args.spec || !args.model) throw new Error(usage);
    const root = resolve(args.repoRoot);
    const request = createThreatModelApprovalRequest({
      candidate: observeCleanCandidate(root),
      featureId: args.featureId,
      planBytes: readPublicRepositoryFile(root, args.plan),
      specBytes: readPublicRepositoryFile(root, args.spec),
      referenceModel: JSON.parse(readPublicRepositoryFile(root, args.model)),
    });
    return { ok: true, value: request };
  }
  if (args.command === "verify") {
    if (!args.request || !args.authority || !args.proof) throw new Error(usage);
    const request = approvalRequestFromExternalJson(externalJson(args.repoRoot, args.request));
    const candidate = (dependencies.observeCandidate ?? observeCleanCandidate)(args.repoRoot);
    if (!currentCandidateMatches(request, candidate)) throw new Error("proof request is not bound to the current clean candidate");
    // The shared trustPolicy contract (verifyPoApprovalProof et al.) checks an EXACT
    // {keyReference, publicKeySha256} shape; the external authority file may additionally
    // carry `humanName` (SETUP-1: `po-human-approval.mjs setup --human-name` writes it into
    // the same trust-policy.json this command is documented to be pointed at). Only the two
    // key-identity fields travel into verification -- the same narrowing already applied in
    // pipeline-state.mjs's verifyCriticalHumanProof and po-human-approval.mjs's own verify
    // subcommand. This command records no separate attribution from the authority file, so
    // nothing else here needs the full object.
    const authority = externalJson(args.repoRoot, args.authority);
    const trustPolicy = { keyReference: authority?.keyReference, publicKeySha256: authority?.publicKeySha256 };
    return { ok: true, value: verifyThreatModelApprovalRequest({ request, trustPolicy, proof: externalJson(args.repoRoot, args.proof) }) };
  }
  throw new Error(usage);
}

if (isDirectInvocation(import.meta.url)) {
  try { process.stdout.write(`${JSON.stringify(run(), null, 2)}\n`); } catch (error) { process.stderr.write(`PO-APPROVAL-REQUEST-FAILED: ${error.message}\n`); process.exitCode = 2; }
}
