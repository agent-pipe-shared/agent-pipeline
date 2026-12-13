#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
//
// proof-wait.mjs --root <project> --proof <scratch/<name>.json | /abs/proof-<64 hex>.json> [--timeout <1-600, default 120>] [--subject <64 hex>]
//
// C20e G20-76: with --subject the wait ends only for a scratch proof whose sibling request carries exactly that subject (an older
// signature's mirror at the same fixed name does not end it); a timeout where such a file existed is PROOF-WAIT-STALE.
//
// C20 G20-30 (AC-108): the agent's own bounded wait for the PO's signature. A signing step names the exact proof path; after the PO
// runs the one signing command the agent runs this, and it returns as soon as that file exists as a well-formed signed proof, so the
// PO is never asked to "tell me when you have signed". Read-only: it observes one file, never verifies a signature (the import step
// does that), never prints the file. Every result carries `openForPo` (C66-TI T10): one summary line, this wait's own deadline in local time first, then (C67-TI2, read-only, no lock, at most 5) a pending push challenge and a presented unsigned design approval request from the State; an unreadable State keeps the one-deadline sentence. Prints one JSON `pipeline.signed-proof-wait.v1`. Exit 0: proof-present, or awaiting-signature (code PROOF-WAIT-TIMEOUT: the PO has not signed yet; C75 D (R-4): polling ends after this one timeout, `repair` says in one sentence that the step waits for the signature and the next session or turn checks the proof itself with the inspect readback, and `signAndWaitPair` keeps the identical wait). Exit 2: refused, with a
// typed code (PROOF-WAIT-ARGS | PROOF-WAIT-ROOT | PROOF-WAIT-INVALID | PROOF-WAIT-STALE) and the one recovery in `repair`.
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { commandText, isProofSubjectSha256, normalizeProofReference, poNowSentence, proofReferenceKind, signCommandForProof, PROOF_WAIT_DEFAULT_SECONDS, PROOF_WAIT_MAX_SECONDS, PROOF_WAIT_SCHEMA, waitForSignedProof, win32ApostropheNotice } from "../lib/signed-proof-wait.mjs";

const REQUEST_MAX_BYTES = 1024 * 1024;

function readSiblingRequestExpiresAt(root, normalizedProof) {
  try {
    if (proofReferenceKind(normalizedProof) !== "scratch") return null;
    const name = basename(normalizedProof);
    if (!name.includes("proof-")) return null;
    const scratchDir = join(root, "scratch");
    const target = join(scratchDir, name.replace("proof-", "request-"));
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > REQUEST_MAX_BYTES) return null;
    if (dirname(realpathSync(target)) !== realpathSync(scratchDir)) return null;
    const req = JSON.parse(readFileSync(target, "utf8"));
    const expiresAt = typeof req?.action?.expiresAt === "string" ? req.action.expiresAt : (typeof req?.expiresAt === "string" ? req.expiresAt : null);
    return typeof expiresAt === "string" && Number.isFinite(Date.parse(expiresAt)) ? expiresAt : null;
  } catch { return null; }
}

function parse(argv) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index]?.startsWith("--") ? argv[index].slice(2) : null;
    const value = argv[index + 1];
    if (!["root", "proof", "timeout", "subject"].includes(name) || typeof value !== "string" || value === "" || value.startsWith("--") || Object.hasOwn(flags, name)) {
      return { error: `unexpected argument ${String(argv[index]).slice(0, 40)}` };
    }
    flags[name] = value;
  }
  if (!flags.root || !flags.proof) return { error: "--root and --proof are required" };
  const timeout = flags.timeout === undefined ? PROOF_WAIT_DEFAULT_SECONDS : Number(flags.timeout);
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > PROOF_WAIT_MAX_SECONDS) return { error: `--timeout needs whole seconds from 1 to ${PROOF_WAIT_MAX_SECONDS}` };
  if (flags.subject !== undefined && !isProofSubjectSha256(flags.subject)) return { error: "--subject needs 64 lowercase hex characters" };
  return { flags: { ...flags, timeout } };
}

const USAGE = "Usage: proof-wait.mjs --root <project> --proof <scratch/<name>.json|/abs/proof-<64-hex>.json> [--timeout <1-600>] [--subject <64-hex>]";

export function runProofWait(argv, out = (line) => process.stdout.write(line), deps = {}) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    out(`${USAGE}\n`);
    return 0;
  }
  const emit = (value, code) => { out(`${JSON.stringify({ schema: PROOF_WAIT_SCHEMA, ...value })}\n`); return code; };
  const parsed = parse(argv);
  if (parsed.error) return emit({ status: "refused", code: "PROOF-WAIT-ARGS", reason: parsed.error, repair: "pass the proofPath the signing step printed as --proof, with the project as --root" }, 2);
  let root;
  try { root = realpathSync(resolve(parsed.flags.root)); if (!statSync(root).isDirectory()) throw new Error("not a directory"); }
  catch { return emit({ status: "refused", code: "PROOF-WAIT-ROOT", reason: "--root is not a directory", repair: "pass the project root the signing step printed" }, 2); }
  // C74 W1 (AG6d): the first output of the wait is the signing command, from the builder the Stop reason uses (hooks/proof-wait-stop-check.mjs), on stderr so stdout stays the one JSON object. A proof sign-intent cannot sign (a critical mirror) prints none.
  const { notice = (line) => process.stderr.write(`${line}\n`), ...waitDeps } = deps;
  try {
    const normalizedProof = normalizeProofReference(parsed.flags.proof);
    const sign = signCommandForProof(root, normalizedProof);
    if (sign !== null) {
      notice(`proof-wait: the PO signs ${parsed.flags.proof} with this one command in their own terminal: ${commandText(sign)}${win32ApostropheNotice([sign]) === null ? "" : ` (${win32ApostropheNotice([sign])})`}`);
      const expiresAt = readSiblingRequestExpiresAt(root, normalizedProof);
      notice(poNowSentence(sign, normalizedProof, process.platform, { expiresAt, signatureWaitMode: "auto" }));
    }
  } catch { /* an unusable reference is refused by the wait itself, with its own repair */ }
  const result = waitForSignedProof({ root, proof: parsed.flags.proof, timeoutSeconds: parsed.flags.timeout, subjectSha256: parsed.flags.subject ?? null, ...waitDeps });
  // C72 W3-E2 (B10): a timeout is no failure, the PO has not signed yet; only a real refusal (stale, invalid, bad arguments, bad root) exits 2.
  return emit(result, result.status === "proof-present" || result.status === "awaiting-signature" ? 0 : 2);
}

if (isDirectInvocation(import.meta.url)) process.exitCode = runProofWait(process.argv.slice(2));
