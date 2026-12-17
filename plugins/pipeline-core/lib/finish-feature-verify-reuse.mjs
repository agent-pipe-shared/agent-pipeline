// SPDX-License-Identifier: SUL-1.0
// Helpers moved out of scripts/finish-feature.mjs without a behaviour change (C66 FFS): the one-Verify-per-candidate decision of the one-shot close (C66 WP-9), the Critic packet /
// lifecycle receipt lookups it rests on, the Critic report collection and the push-evidence step. Everything the closure of the close used to supply is an explicit parameter.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readCriticVerifyLifecycle } from "./critic-verify-lifecycle.mjs";
import { earliestCommitByAncestry, featureRangeBase, findPreBaseUncoveredProductCommits, isCleanPriorPrMergeCommit } from "./close-commit-split.mjs";
import { resolveRetainedCriticCourseRecords } from "./critic-course-admission.mjs";
import { listUncoveredCriticRecords, walkDispatchRecords } from "./review-admission-read.mjs";
import { criticDisposition } from "./critic-skip-decision.mjs";
import { canonicalJson, readConsumedCandidateResult, sha256 } from "./critic-packet-preflight-read.mjs";

const HEX32 = /^[a-f0-9]{32}$/u;
const HEX40 = /^[a-f0-9]{40}$/u;
const HEX64 = /^[a-f0-9]{64}$/u;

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
  const aside = existsSync(resolve(root, out)) ? ` verify-evidence-producer.mjs overwrites ${out} in place; do not mv or rm it via shell.` : "";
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
export function decideVerifyReuse({ heldVerify, stages, rawGit, candidateHead, verifyPath, packet, root, common, miniLowRiskSkip = false, readLifecycleFn = readCriticVerifyLifecycle }) {
  const no = (reason, detail = null) => ({ reused: false, reason, detail }); const earlier = heldVerify?.evidence; const tree = rawGit(["rev-parse", "HEAD^{tree}"]);
  if (heldVerify === null) return no("no-earlier-verify-evidence"); if (!stages.includes("discard-own-leftovers")) return no("tree-not-rolled-back");
  if (earlier === null || typeof earlier !== "object") return no("earlier-verify-unreadable"); if (earlier.schema !== "pipeline.verify-evidence.v0" || earlier.exitCode !== 0) return no("earlier-verify-not-passing");
  if (tree === null || earlier.candidate?.commit !== candidateHead || earlier.candidate?.tree !== tree) return no("candidate-changed");
  if (miniLowRiskSkip === true && (packet === null || packet === undefined)) {
    return { reused: true, reason: null, detail: "mini-low-risk-same-candidate", lifecycleFile: null };
  }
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

function verifiedRangeGapBackfills({ root, featureId, genesisBase, candidateHead, gitRead, deps = {} }) {
  const commonOut = gitRead(["rev-parse", "--git-common-dir"]);
  if (commonOut?.status !== 0) return [];
  const commonDir = resolve(root, String(commonOut.stdout ?? "").trim());
  const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
  if (!existsSync(controlRoot)) return [];
  let entries = [];
  try { entries = readdirSync(controlRoot).filter((name) => HEX32.test(name)).sort(); } catch { return []; }
  const readConsumed = deps.readConsumedCandidateResultFn ?? readConsumedCandidateResult;
  const verified = [];
  for (const packetId of entries) {
    const markerPath = join(controlRoot, packetId, "range-gap-backfill.json");
    if (!existsSync(markerPath)) continue;
    let marker;
    try { marker = JSON.parse(readFileSync(markerPath, "utf8")); } catch { continue; }
    if (!marker || typeof marker !== "object" || Array.isArray(marker)) continue;
    if (marker.schema !== "pipeline.critic-range-gap-backfill-receipt.v1" || marker.packetId !== packetId
      || marker.featureId !== featureId || marker.genesisBase !== genesisBase || marker.reviewPass !== true
      || !HEX40.test(marker.baseCommit ?? "") || !HEX40.test(marker.candidateCommit ?? "")
      || !HEX64.test(marker.receiptSha256 ?? "") || marker.baseCommit === marker.candidateCommit) continue;
    if (gitRead(["merge-base", "--is-ancestor", marker.baseCommit, marker.candidateCommit])?.status !== 0) continue;
    const candidateOk = marker.candidateCommit === genesisBase
      || (gitRead(["merge-base", "--is-ancestor", genesisBase, marker.candidateCommit])?.status === 0
        && gitRead(["merge-base", "--is-ancestor", marker.candidateCommit, candidateHead])?.status === 0);
    if (!candidateOk) continue;
    let consumed;
    try { consumed = readConsumed({ controlRoot, packetId }); } catch { continue; }
    if (consumed?.packet?.candidate?.base !== marker.baseCommit || consumed?.packet?.candidate?.commit !== marker.candidateCommit
      || consumed?.packet?.diff?.base !== marker.baseCommit || consumed?.receipt?.reviewPass !== true
      || consumed?.result?.verdict?.pass !== true) continue;
    const findings = Array.isArray(consumed?.result?.verdict?.findings) ? consumed.result.verdict.findings : null;
    if (findings === null || findings.some((entry) => entry?.severity === "blocker" || entry?.severity === "major")) continue;
    if (sha256(canonicalJson(consumed.receipt)) !== marker.receiptSha256) continue;
    verified.push({ packetId, baseCommit: marker.baseCommit, candidateCommit: marker.candidateCommit });
  }
  return verified;
}

function inBackfillRange(commit, backfills, gitRead) {
  if (typeof commit !== "string" || !HEX40.test(commit)) return false;
  return backfills.some(({ baseCommit, candidateCommit }) =>
    (commit === candidateCommit || gitRead(["merge-base", "--is-ancestor", commit, candidateCommit])?.status === 0)
    && commit !== baseCommit && gitRead(["merge-base", "--is-ancestor", commit, baseCommit])?.status !== 0);
}

/** P0-2: fail-closed check for uncovered Critic-required records or authored product commits before the registered Critic course's genesisCandidate.base. */
export function criticCourseRangeGap({ root, featureId, candidateHead, deps = {}, rerunCmd, resolvePriorClosedLowerBoundFn = null, stateWriter = null, prepareDispatch = null, specPath = null }) {
  const gitRead = (args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 10000, stdio: ["ignore", "pipe", "pipe"] });
  let resolved;
  try { resolved = (deps.resolveCriticCourseFn ?? resolveRetainedCriticCourseRecords)({ repoRoot: root, featureId, candidateCommit: candidateHead }); }
  catch { return null; }
  const history = Array.isArray(resolved?.history) ? resolved.history : [];
  if (history.length === 0) return null;
  const genesisBase = history[0]?.courseBinding?.genesisCandidate?.base ?? history[0]?.diff?.base ?? null;
  if (!HEX40.test(genesisBase ?? "")) return null;
  const kind = gitRead(["cat-file", "-t", genesisBase]);
  if (kind?.status !== 0 || String(kind.stdout ?? "").trim() !== "commit") return null;
  if (gitRead(["merge-base", "--is-ancestor", genesisBase, candidateHead])?.status !== 0) return null;
  let uncoveredRecords = listUncoveredCriticRecords({ root, range: { base: null, head: genesisBase } })?.records ?? [];
  const uncoveredTaskIds = new Set(uncoveredRecords.map((entry) => entry.taskId));
  const coveredCommits = new Set();
  try {
    for (const { record } of walkDispatchRecords(root).records) {
      if (typeof record?.candidateCommit !== "string" || gitRead(["merge-base", "--is-ancestor", record.candidateCommit, genesisBase])?.status !== 0) continue;
      let disp = null; try { disp = criticDisposition(record); } catch { disp = null; }
      if (disp === "evidenced" || (disp === "required" && !uncoveredTaskIds.has(record.taskId))) {
        coveredCommits.add(record.candidateCommit);
        for (const commit of Array.isArray(record.commits) ? record.commits : []) coveredCommits.add(commit);
      }
    }
  } catch { /* unreadable dispatch records leave coveredCommits empty */ }
  const range = featureRangeBase({ rootDir: root, featureId, head: candidateHead, runGit: gitRead });
  const featureBase = range.status === "found" ? (range.base ?? range.first) : null;
  const rawLowerBound = featureBase === null ? null : ((typeof resolvePriorClosedLowerBoundFn === "function" ? resolvePriorClosedLowerBoundFn({ root, featureId, featureBase, gitRead, deps }) : null) ?? featureBase);
  const lowerBound = (rawLowerBound !== null && featureBase !== null && rawLowerBound !== featureBase
    && isCleanPriorPrMergeCommit({ rootDir: root, featureId, priorCommit: rawLowerBound, mergeCommit: featureBase, coveredCommits, runGit: gitRead }))
    ? featureBase
    : rawLowerBound;
  let uncoveredCommits = [];
  if (range.status === "found" && lowerBound !== null && gitRead(["merge-base", "--is-ancestor", lowerBound, genesisBase])?.status === 0) {
    uncoveredCommits = findPreBaseUncoveredProductCommits({ rootDir: root, featureId, lowerBound, genesisBase, coveredCommits, runGit: gitRead });
  }
  if (uncoveredRecords.length === 0 && uncoveredCommits.length === 0) return null;
  const backfills = verifiedRangeGapBackfills({ root, featureId, genesisBase, candidateHead, gitRead, deps });
  if (backfills.length > 0) {
    uncoveredCommits = uncoveredCommits.filter((entry) => !inBackfillRange(entry.commit, backfills, gitRead));
    uncoveredRecords = uncoveredRecords.filter((entry) => !inBackfillRange(entry.candidateCommit, backfills, gitRead));
    if (uncoveredRecords.length === 0 && uncoveredCommits.length === 0) return null;
  }
  const recordNames = uncoveredRecords.map((entry) => `${entry.taskId}@${String(entry.candidateCommit).slice(0, 12)}`);
  const commitNames = uncoveredCommits.map((entry) => `${entry.commit.slice(0, 12)} (${entry.paths.slice(0, 3).join(", ")}${entry.paths.length > 3 ? ", ..." : ""})`);
  const summary = [...(recordNames.length ? [`uncovered Critic-required record(s): ${recordNames.join(", ")}`] : []), ...(commitNames.length ? [`uncovered authored product commit(s): ${commitNames.join(", ")}`] : [])].join("; ");
  const earliest = earliestCommitByAncestry([...uncoveredCommits.map((entry) => entry.commit), ...uncoveredRecords.map((entry) => entry.candidateCommit)], gitRead);
  const parentOut = earliest ? gitRead(["rev-parse", "--verify", "--quiet", `${earliest}^`]) : null;
  const recommendedBase = parentOut?.status === 0 && HEX40.test(String(parentOut.stdout ?? "").trim()) ? String(parentOut.stdout).trim() : (lowerBound ?? featureBase ?? "<base-before-uncovered-work>");
  const resolvedSpecPath = specPath ?? `specs/${featureId}/spec.md`;
  const addendumScript = stateWriter ? join(dirname(stateWriter), "dispatch-record-write.mjs") : "dispatch-record-write.mjs";
  const backfillCmd = `node ${prepareDispatch ?? "prepare-dispatch.mjs"} critic --root ${root} --spec ${resolvedSpecPath} --base ${recommendedBase} --candidate ${genesisBase} --range-gap-backfill --evidence <existing-head-or-course-verify-evidence-json>`;
  const reason = `The registered Critic course starts at genesisCandidate.base ${genesisBase.slice(0, 12)}, leaving earlier feature work outside the reviewed range: ${summary}.`;
  const repair = `nothing was written; close and acceptance are blocked until the uncovered work before genesisCandidate.base (${genesisBase}) is reviewed (${[...recordNames, ...commitNames].join("; ")}). Run an append-only backfill Critic over the uncovered range: ${backfillCmd} (existing passing Verify/Diagnostic evidence from HEAD or the retained Critic course is accepted directly for --candidate ${genesisBase}; never check out a temporary worktree or widen --candidate to HEAD unless a fix commit was added; for uncovered records already covered by Critic evidence, record --critic-addendum with node ${addendumScript} --repo-root ${root} --critic-addendum <request.json>) before rerunning: ${rerunCmd}`;
  return { reason, repair, detail: { genesisBase, featureBase, lowerBound, recommendedBase, uncoveredRecords, uncoveredCommits } };
}

/**
 * C115 (F-06): true ONLY when the Verify run that just completed on `verifyPath` executed a non-reused
 * passing `baseline-security` step at exact `headCommit`/`headTree`, AND all four `evidence/security-latest*`
 * artifacts exist on disk with `exitCode === 0`, non-blocking v2 verdict (`planFault !== true`), and exact
 * `headCommit`/`headTree` bindings. Allows skipping a redundant back-to-back `security-scan.mjs` snapshot
 * without weakening any check or altering warn-mode / ungated / mock-runner behavior.
 */
export function hasFreshGreenBaselineSecurity({ root, verifyPath, headCommit, headTree } = {}) {
  if (typeof root !== "string" || typeof verifyPath !== "string" || !HEX40.test(headCommit ?? "") || !HEX40.test(headTree ?? "")) return false;
  try {
    const verify = JSON.parse(readFileSync(resolve(root, verifyPath), "utf8"));
    if (verify?.schema !== "pipeline.verify-evidence.v0" || verify.exitCode !== 0 || verify.commit !== headCommit || verify.tree !== headTree) return false;
    const secStep = Array.isArray(verify.steps) ? verify.steps.find((step) => step?.name === "baseline-security") : null;
    if (!secStep || secStep.exitCode !== 0 || secStep.reused === true) return false;
    for (const rel of ["evidence/security-latest.json", "evidence/security-latest.v2.json", "evidence/security-latest.v2.verdict.json", "evidence/security-latest.diagnostics.json"]) {
      if (!existsSync(resolve(root, rel))) return false;
    }
    const latest = JSON.parse(readFileSync(resolve(root, "evidence/security-latest.json"), "utf8"));
    if (latest?.exitCode !== 0 || latest?.candidate?.commit !== headCommit || latest?.candidate?.tree !== headTree) return false;
    const verdict = JSON.parse(readFileSync(resolve(root, "evidence/security-latest.v2.verdict.json"), "utf8"));
    if (verdict?.input?.commit !== headCommit || verdict?.input?.tree !== headTree || verdict?.verdict?.blocking !== false || verdict?.planFault === true) return false;
    return true;
  } catch { return false; }
}

/**
 * C95-3: best-effort push-ready Verify (and Security snapshot when followUp committed) at closed-local when autoCommit=true.
 * Never throws and never fails closed-local.
 */
export function refreshPushEvidenceAtClosedLocal({ runner, root, closedFeatureId, criticPacketId, packetOfAuditRequest, verifyProducer, securityScan, closedCriticStatus, followUpStatus, stages } = {}) {
  try {
    const packet = criticPacketId ?? packetOfAuditRequest(`specs/${closedFeatureId}/evidence/audit-request.json`);
    let mode;
    let argv;
    if (packet !== null) {
      mode = "release";
      argv = [verifyProducer, "--root", root, "--mode", "release", "--critic-packet-id", packet, "--critic-evidence-feature-id", closedFeatureId, "--out", "evidence/verify-latest.json", "--reuse-product"];
    } else if (closedCriticStatus !== null) {
      mode = "push";
      argv = [verifyProducer, "--root", root, "--mode", "push", "--out", "evidence/verify-latest.json", "--reuse-product"];
    } else {
      return { status: "skipped", reason: "no-push-evidence-route" };
    }
    const verify = runner(process.execPath, argv);
    if (verify?.status !== 0) {
      const reason = String(verify?.stderr ?? "").trim() || String(verify?.stdout ?? "").trim() || `exit ${verify?.status ?? "unknown"}`;
      return { status: "unavailable", reason: reason.slice(0, 300) };
    }
    if (followUpStatus === "committed") {
      const headCommit = String(spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", shell: false, timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).stdout ?? "").trim();
      const headTree = String(spawnSync("git", ["-C", root, "rev-parse", "HEAD^{tree}"], { encoding: "utf8", shell: false, timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).stdout ?? "").trim();
      if (!hasFreshGreenBaselineSecurity({ root, verifyPath: "evidence/verify-latest.json", headCommit, headTree })) {
        try { runner(process.execPath, [securityScan, "--root", root, "--scan-mode", "snapshot"]); } catch { /* best-effort snapshot refresh */ }
      }
    }
    if (Array.isArray(stages)) stages.push("push-evidence-auto-refreshed");
    return { status: "ready", mode, out: "evidence/verify-latest.json" };
  } catch (error) {
    return { status: "unavailable", reason: String(error?.message ?? error).slice(0, 300) };
  }
}

/** C100-2: filter on-disk Critic packet IDs to the active feature while keeping unreadable/synthetic packets conservatively. */
export function filterCriticPacketsForActiveFeature({ commonDir, packetIds, featureId, state, readFile = readFileSync } = {}) {
  if (!Array.isArray(packetIds) || packetIds.length === 0 || typeof commonDir !== "string" || commonDir === "") {
    return Array.isArray(packetIds) ? packetIds : [];
  }
  const activeSpecPaths = new Set(
    [state?.planSubmission?.specPath, state?.planApproval?.poGateAuthority?.specPath, state?.continuity?.authority?.spec?.path]
      .filter((p) => typeof p === "string" && p !== ""),
  );
  const hasFeature = typeof featureId === "string" && featureId !== "";
  return packetIds.filter((packetId) => {
    let packet;
    try {
      packet = JSON.parse(readFile(join(commonDir, "agent-pipeline", "critic-packets", packetId, "packet.json"), "utf8"));
    } catch {
      return true;
    }
    if (!packet || typeof packet !== "object" || Array.isArray(packet)) return true;
    const courseFeatureId = typeof packet.coordinatorOnly?.courseContext?.featureId === "string" && packet.coordinatorOnly.courseContext.featureId !== ""
      ? packet.coordinatorOnly.courseContext.featureId : null;
    if (courseFeatureId !== null) return courseFeatureId === featureId;
    const specPaths = Array.isArray(packet.references)
      ? packet.references.filter((r) => r?.kind === "spec" && typeof r?.path === "string" && r.path !== "").map((r) => r.path) : [];
    if (specPaths.length > 0) {
      return specPaths.some((p) => activeSpecPaths.has(p) || (hasFeature && p.startsWith(`specs/${featureId}/`)));
    }
    const taskId = typeof packet.request?.taskId === "string" ? packet.request.taskId : null;
    if (taskId !== null && taskId.startsWith("mini-direct-")) return taskId === `mini-direct-${featureId}`;
    return true;
  });
}

const LINEAGE_EVIDENCE_PATH = /^specs\/[^/]+\/evidence\/critic-lineage-[a-f0-9]{64}\.json$/u;

/** C110-OPT-2: when multiple active-feature Critic packets exist (e.g. R1 FAIL + R2 PASS), resolve the unique latest passing registered lineage packet; return null on any ambiguity or unregistered passing round. */
export function resolveLatestPassingLineagePacket({ root, commonDir, featureId, packetIds, readFile = readFileSync, readConsumed = readConsumedCandidateResult } = {}) {
  if (!Array.isArray(packetIds) || packetIds.length < 2 || typeof featureId !== "string" || featureId === "" || typeof commonDir !== "string" || commonDir === "") return null;
  let manifest;
  try { manifest = JSON.parse(readFile(resolve(root, `specs/${featureId}/lifecycle.json`), "utf8")); } catch { return null; }
  const artifacts = Array.isArray(manifest?.artifacts) ? manifest.artifacts : [];
  const rows = [];
  for (const entry of artifacts) {
    if (entry?.class !== "candidate-evidence" || typeof entry.path !== "string" || !LINEAGE_EVIDENCE_PATH.test(entry.path)) continue;
    let rec;
    try { rec = JSON.parse(readFile(resolve(root, entry.path), "utf8")); } catch { continue; }
    const round = rec?.course?.reviewRound;
    const packetId = rec?.consumedResult?.packetId ?? rec?.request?.packetId ?? null;
    if (Number.isSafeInteger(round) && round >= 1 && HEX32.test(packetId ?? "")) rows.push({ round, packetId });
  }
  if (rows.length === 0) return null;
  const maxRound = Math.max(...rows.map((row) => row.round));
  const winners = [...new Set(rows.filter((row) => row.round === maxRound).map((row) => row.packetId))];
  if (winners.length !== 1 || !packetIds.includes(winners[0])) return null;
  const winner = winners[0];
  const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
  let winnerConsumed;
  try { winnerConsumed = readConsumed({ controlRoot, packetId: winner }); } catch { return null; }
  if (winnerConsumed?.receipt?.reviewPass !== true) return null;
  const registered = new Set(rows.map((row) => row.packetId));
  for (const pid of packetIds) {
    if (registered.has(pid)) continue;
    try {
      const extra = readConsumed({ controlRoot, packetId: pid });
      if (extra?.receipt?.reviewPass === true) return null;
    } catch { /* unreadable/unconsumed packet does not create a competing passing round */ }
  }
  return winner;
}

/** C110-CX109-2: consume a committed merged acceptance+push proof into the private push-approval store at closed-local so push-init immediately returns merged-ready without a second PO signature. Best-effort; never throws or fails closed-local. */
export function consumeMergedPushAtClosedLocal({ runner, root, closedFeatureId, actor, stateWriter, signatureEvidenceRequest, mergedRequestSchema, stages, readFile = readFileSync } = {}) {
  try {
    const reqPath = resolve(root, `specs/${closedFeatureId}/evidence/${signatureEvidenceRequest}`);
    if (!existsSync(reqPath)) return null;
    const req = JSON.parse(readFile(reqPath, "utf8"));
    if (req?.schema !== mergedRequestSchema || typeof req?.subject?.remote !== "string" || req.subject.remote === "" || typeof req?.subject?.destination !== "string" || req.subject.destination === "") return null;
    const res = runner(process.execPath, [stateWriter, "approve-push", "--by", actor, "--remote", req.subject.remote, "--destination", req.subject.destination, "--merged-feature", closedFeatureId]);
    if (res?.status === 0) {
      if (Array.isArray(stages)) stages.push("merged-push-approved");
      return { status: "approved", remote: req.subject.remote, destination: req.subject.destination };
    }
    const reason = String(res?.stderr ?? "").trim() || String(res?.stdout ?? "").trim() || `exit ${res?.status ?? "unknown"}`;
    return { status: "unavailable", remote: req.subject.remote, destination: req.subject.destination, reason: reason.slice(0, 300) };
  } catch (error) {
    return { status: "unavailable", reason: String(error?.message ?? error).slice(0, 300) };
  }
}
