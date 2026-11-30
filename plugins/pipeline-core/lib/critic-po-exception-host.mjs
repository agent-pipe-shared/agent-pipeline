// SPDX-License-Identifier: SUL-1.0
/**
 * C33A (AC-108): the host effects of the two PO exception verbs of scripts/session-critic-finalizer.mjs. Kept apart from lib/critic-po-exception.mjs,
 * which stays a read-only leaf (the Critic dispatch preflight imports it through the receipt readers and its closure is pinned read-only).
 *
 * `criticPoExceptionHostPorts({ root, readJson, readMode })` returns the ports `runCriticPoExceptionVerb` takes: the approval mode, the trust anchors,
 * the proof reader, the exclusive request writer under scratch/, and the private approval store's writer and reader for the kind.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CRITIC_PO_EXCEPTION_KIND } from "./critic-po-exception.mjs";
import { renderPoTerminalCommand } from "./copy-safe-command.mjs";
import { signBlockWithWait, signaturePurposeForRepo } from "./po-human-approval-core.mjs";
import { readCriticalHumanProofPolicy, readHumanApprovalMode } from "./critical-human-proof-policy-read.mjs";
import { readPrivateApprovals, resolveCriticalApprovalCommonDir, writeCriticalApproval } from "./critical-action-authorization.mjs";

/** C34-F1b: the PO's signing step for a written request, as the shared copy-safe block for the PO's own terminal (as at the design, push and acceptance gates), never a line the agent assembles. */
export function criticPoExceptionSignBlock({ root, requestPath }) {
  return renderPoTerminalCommand({ label: "PO signs the Critic PO exception", executable: process.execPath,
    argv: [fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url)), "sign-intent", "--repo-root", root, "--request", requestPath] }).text;
}

/** C72 W4-E3 (B10): the signing block (poCommand) and its exact wait as one pair, so the wait cannot be left out. */
export function criticPoExceptionSignFields({ root, requestPath }) {
  return signBlockWithWait({ root, requestPath, signBlock: criticPoExceptionSignBlock({ root, requestPath }) });
}

export function criticPoExceptionSignaturePurpose({ root }) {
  return signaturePurposeForRepo(root, "critic-po-exception");
}

/** The trust anchors of the PO proof policy, or none when the policy does not read. */
function trustAnchorsOf(root) {
  const policy = readCriticalHumanProofPolicy(root);
  if (policy?.ok !== true) return [];
  return policy.trustAnchors ?? (policy.trustAnchor ? [policy.trustAnchor] : []);
}

/** The request file is written exclusively; the same bytes already there (a rerun) stay, other bytes refuse. */
function writeRequestFileUnder(root, path, value) {
  const target = join(root, ...path.split("/"));
  const bytes = `${JSON.stringify(value, null, 2)}\n`;
  mkdirSync(dirname(target), { recursive: true });
  try { writeFileSync(target, bytes, { flag: "wx", mode: 0o600 }); }
  catch (error) { if (error?.code !== "EEXIST" || readFileSync(target, "utf8") !== bytes) throw error; }
}

/**
 * `readJson(path)` is the caller's bounded JSON reader (it throws on a missing or unreadable file); `readMode` defaults to readHumanApprovalMode
 * (unset, invalid or unreadable is signature).
 */
export function criticPoExceptionHostPorts({ root, readJson, readMode = readHumanApprovalMode } = {}) {
  const gitCommonDir = resolveCriticalApprovalCommonDir(root);
  return Object.freeze({
    mode: readMode(root, { legacyKind: "push" }).mode,
    trustAnchors: trustAnchorsOf(root),
    readProof: (path) => { try { return readJson(path); } catch { return undefined; } },
    writeRequestFile: (path, value) => writeRequestFileUnder(root, path, value),
    writeApproval: (approval) => writeCriticalApproval({ gitCommonDir, kind: CRITIC_PO_EXCEPTION_KIND, approval }),
    readEnvelopes: () => readPrivateApprovals(gitCommonDir, CRITIC_PO_EXCEPTION_KIND),
  });
}
