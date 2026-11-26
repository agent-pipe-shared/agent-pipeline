// SPDX-License-Identifier: SUL-1.0
// Helpers moved out of scripts/finish-feature.mjs without a behaviour change (C66 FFS): the one-Verify-per-candidate decision of the one-shot close (C66 WP-9), the Critic packet /
// lifecycle receipt lookups it rests on, the Critic report collection and the push-evidence step. Everything the closure of the close used to supply is an explicit parameter.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { readCriticVerifyLifecycle } from "./critic-verify-lifecycle.mjs";

const HEX32 = /^[a-f0-9]{32}$/u;

export const RERUN_KEEPS_VERIFY = // C66 WP-9 (S7): what the rerun after the acceptance stop really does with the Verify
 "The rerun below discards those uncommitted outputs (stage discard-own-leftovers) and keeps this passing Verify while the candidate commit, the tree, the Critic packet and the private Critic/Verify receipt are unchanged; any change runs the Verify again and names the reason (the producer may also reuse the suite receipts of the same candidate),";

// The Critic packet this close was bound to, read back from its audit request and the Critic/Verify receipt that request names; null when either is unreadable.
export function packetOfAuditRequestIn(root, common, path) {
  try {
    const lifecycle = JSON.parse(readFileSync(resolve(root, path), "utf8")).criticVerifyLifecycleId;
    const receipt = JSON.parse(readFileSync(join(common(), "agent-pipeline", "critic-verify-lifecycle", `${lifecycle}.json`), "utf8"));
    const known = receipt?.critic?.packetId ?? receipt?.receipt?.critic?.packetId;
    return HEX32.test(known ?? "") ? known : null;
  } catch { return null; }
}

// CGF-21: the push gate reads evidence/verify-latest.json bound to the Critic, which the close never writes; the run had to search for the flags. Named at closed-local instead. Never run here: push stays separate.
export function pushEvidenceStepOf({ root, criticPacketId, closedId, packetOfAuditRequest, verifyProducer }) {
  const packet = criticPacketId ?? packetOfAuditRequest(`specs/${closedId}/evidence/audit-request.json`);
  if (packet === null) return {};
  const out = "evidence/verify-latest.json";
  const argv = [verifyProducer, "--root", root, "--mode", "release", "--critic-packet-id", packet, "--critic-evidence-feature-id", closedId, "--out", out];
  const aside = existsSync(resolve(root, out)) ? ` The producer never overwrites, so first move the existing ${out} aside.` : "";
  return { pushEvidence: { executable: "node", argv, command: `node ${argv.join(" ")}`, note: `Before push-init: this produces the Critic-bound Verify the push gate reads, at the current HEAD.${aside}` } };
}

// The newest private Critic/Verify lifecycle receipt file that names this packet, or null.
export function lifecycleFileOf({ common, packet }) {
  try { const dir = join(common(), "agent-pipeline", "critic-verify-lifecycle"); return readdirSync(dir).filter((name) => /^[a-f0-9]{64}\.json$/u.test(name) && readFileSync(join(dir, name), "utf8").includes(packet)).map((name) => ({ name, mtime: statSync(join(dir, name)).mtimeMs })).sort((a, b) => b.mtime - a.mtime)[0]?.name ?? null; } catch { return null; }
}

// The candidate Verify evidence an earlier call left uncommitted, read before the rollback deletes it; null when there is none.
export function readHeldVerify(root, verifyPath) {
  try { const bytes = readFileSync(resolve(root, verifyPath)); let evidence = null; try { evidence = JSON.parse(String(bytes)); } catch { evidence = null; } return { bytes, evidence }; } catch { return null; }
}

// C66 WP-9 (S7 A/B, S6 B): ONE candidate Verify per candidate inside a close. The private Critic/Verify receipt of the packet is the anchor, never the file in the work tree; the earlier evidence is kept only when every check below holds,
// and any difference runs the producer as before and names the reason.
export function decideVerifyReuse({ heldVerify, stages, rawGit, candidateHead, verifyPath, packet, root, common, readLifecycleFn = readCriticVerifyLifecycle }) {
  const no = (reason, detail = null) => ({ reused: false, reason, detail }); const earlier = heldVerify?.evidence; const tree = rawGit(["rev-parse", "HEAD^{tree}"]);
  if (heldVerify === null) return no("no-earlier-verify-evidence"); if (!stages.includes("discard-own-leftovers")) return no("tree-not-rolled-back");
  if (earlier === null || typeof earlier !== "object") return no("earlier-verify-unreadable"); if (earlier.schema !== "pipeline.verify-evidence.v0" || earlier.exitCode !== 0) return no("earlier-verify-not-passing");
  if (tree === null || earlier.candidate?.commit !== candidateHead || earlier.candidate?.tree !== tree) return no("candidate-changed");
  const lifecycleFile = lifecycleFileOf({ common, packet }); if (lifecycleFile === null) return no("private-receipt-missing");
  try {
    const read = readLifecycleFn({ repoRoot: root, gitCommonDir: common(), id: lifecycleFile.slice(0, -5), candidate: { commit: candidateHead, tree }, evidencePath: verifyPath, evidence: earlier });
    if (read?.receipt?.critic?.packetId !== packet) return no("private-receipt-mismatch", "the receipt names another Critic packet");
  } catch (error) { return no("private-receipt-mismatch", String(error?.code ?? error?.message ?? error).slice(0, 120)); }
  return { reused: true, reason: null, detail: null, lifecycleFile };
}

export function verifyStatementOf(verifyReuse) {
  return verifyReuse.reused ? "The candidate Verify of the earlier call was reused: same candidate commit and tree, same Critic packet, passing, and the private Critic/Verify receipt still matches these bytes; no suite ran again."
    : `The candidate Verify ran${verifyReuse.reason === "no-earlier-verify-evidence" ? "" : " again"}: ${verifyReuse.reason}${verifyReuse.detail === null ? "" : ` (${verifyReuse.detail})`}.`;
}

// C22 (CGR-12): every Critic round of the feature: the tracked exports (specs/<feature>/evidence/critic/<packet>/report.md), the rounds of the registered lineage files and the packet this close is bound to.
// A round whose report was never exported (it lived only in a scratch directory) is named with a null path, so the bundle README states what is missing instead of omitting it.
export function collectCriticReports({ root, evidenceDir, packet, exportCriticRoundFn }) {
  const rounds = new Map();
  const listed = (relative) => { try { return readdirSync(resolve(root, relative)); } catch { return []; } };
  for (const name of listed(`${evidenceDir}/critic`).filter((entry) => HEX32.test(entry))) rounds.set(name, existsSync(resolve(root, `${evidenceDir}/critic/${name}/report.md`)) ? `${evidenceDir}/critic/${name}/report.md` : null);
  for (const name of listed(evidenceDir).filter((entry) => /^critic-lineage-[a-f0-9]{64}\.json$/u.test(entry))) {
    let text = ""; try { text = readFileSync(resolve(root, `${evidenceDir}/${name}`), "utf8"); } catch { text = ""; }
    for (const match of text.matchAll(/"packetId"\s*:\s*"([a-f0-9]{32})"/gu)) if (!rounds.has(match[1])) rounds.set(match[1], null);
  }
  if (!rounds.has(packet)) rounds.set(packet, null);
  // PO tile 2026-11-10: the close fetches what is missing from the private journal itself, inside the one close commit. A round that cannot be exported stays named with a null path; this never stops the close.
  for (const [packetId, reportPath] of [...rounds]) {
    if (reportPath !== null) continue;
    const outDir = `${evidenceDir}/critic/${packetId}`;
    try { exportCriticRoundFn({ root, packetId, outDir }); rounds.set(packetId, `${outDir}/report.md`); } catch { /* named in the bundle README as not exported */ }
  }
  return [...rounds].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([packetId, path]) => ({ packetId, path }));
}
