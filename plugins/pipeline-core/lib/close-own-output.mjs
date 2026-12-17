// SPDX-License-Identifier: SUL-1.0
// C72 W3-CL2 (the close runs once on Windows and reconciles every open minor; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged).
// The pieces of `finish-feature --one-shot` that keep one run from needing ten: the identity-drift heal inside the same run (C64a), the close's own output
// that must never turn its Verify red (C64b), the stale Result digest rebound before the commit is offered (C64c), the checks that belong BEFORE the irreversible
// close (B23, B29) and the open minors of every Critic round (C70). Pure functions over injected seams; the close keeps every decision of what a stop says.
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSyncClosed } from "./sync-process.mjs";
import { minorsFromVerdictFindings, reconcileMinors, recordOpenMinors, resolvedMinorIdsOf, writeMinorBacklogItems } from "./open-minors.mjs";
import { resolveRetainedCriticCourseRecords } from "./critic-course-admission.mjs";
import { securityTriageVerdict } from "./security-completeness-gate.mjs";

const HEX32 = /^[a-f0-9]{32}$/u;

// ---- C64a: the session-authority identity drift is healed once inside the same run, bounded ----------------------------------------------------------
export const DRIFT_REPAIR_TIMEOUT_MS = 120000;
const REPAIR_SCRIPT = fileURLToPath(new URL("../scripts/session-authority-repair.mjs", import.meta.url));
const ROUTINE_REPAIR_SCRIPT = fileURLToPath(new URL("../scripts/routine-repair.mjs", import.meta.url));
/** A refused step whose typed refusal is healable authority drift (`windows-native-identity-drift` or `catalogue-source-closure`). */
// The typed refusal the coordinator and the State writer print is one JSON object on stdout ({ code, message }, the message being the reason); the plain-text form
// is read on stderr. A failed Verify whose output merely MENTIONS the code (a test title, a log line) is neither.
export const identityDriftIn = (out) => {
  if (out?.status === 0) return false;
  let refusal = null; try { refusal = JSON.parse(String(out?.stdout ?? "")); } catch { refusal = null; }
  if (refusal !== null && typeof refusal === "object") {
    const detail = `${refusal.message ?? ""} ${refusal.reason ?? ""}`;
    return (refusal.code === "SDC-AUTHORITY-CAS" || refusal.code === "SDC-AUTHORITY-UNAVAILABLE")
      && (detail.includes("windows-native-identity-drift") || detail.includes("catalogue-source-closure"));
  }
  return /^(?:Error: )?(?:SDC-AUTHORITY-CAS|SDC-AUTHORITY-UNAVAILABLE):? (?:windows-native-identity-drift|catalogue-source-closure)\b/mu.test(String(out?.stderr ?? ""));
};

const AUTO_HEAL_BINDING_REASON = "auto-heal held binding during one-shot close";
const AUTO_HEAL_CHAINED_REASON = "auto-heal chained drift during one-shot close";

/** A refused step whose typed refusal is COR-BINDING-HELD or SAR-BINDING-HELD. */
export const bindingHeldIn = (out) => {
  if (out?.status === 0) return false;
  let refusal = null; try { refusal = JSON.parse(String(out?.stdout ?? "")); } catch { refusal = null; }
  if (refusal !== null && typeof refusal === "object") return refusal.code === "COR-BINDING-HELD" || refusal.code === "SAR-BINDING-HELD";
  return /^(?:Error: )?(?:COR-BINDING-HELD|SAR-BINDING-HELD)\b/mu.test(String(out?.stderr ?? ""));
};

const healNeedsChainedDriftRepair = (out) => {
  if (out?.status === 0) return false;
  let parsed = null; try { parsed = JSON.parse(String(out?.stdout ?? "")); } catch { parsed = null; }
  if (parsed !== null && typeof parsed === "object" && parsed.code === "SAR-HEAL-INCOMPLETE") return true;
  const text = `${out?.stdout ?? ""}\n${out?.stderr ?? ""}`;
  return text.includes("SAR-HEAL-INCOMPLETE") || text.includes("windows-native-identity-drift");
};

function runBoundedAuthorityRepair(runRepair, { root, repairScript, timeoutMs }) {
  const repaired = runRepair(process.execPath, [repairScript, "heal", "--root", root], { timeout: timeoutMs });
  if (repaired?.error?.code === "ETIMEDOUT" || (repaired?.status === null && repaired?.signal)) {
    const error = new Error(`The session-authority repair did not finish within ${Math.round(timeoutMs / 1000)} s (the registry did not settle), so the close stops here instead of waiting on: run node ${repairScript} heal --root ${root} yourself once no Goldfish or other authority operation runs, then rerun the identical command.`);
    error.code = "ONESHOT-AUTHORITY-REPAIR-TIMEOUT";
    throw error;
  }
  return repaired;
}

/**
 * Wraps a command runner: the first step of the run that stops on healable authority drift runs `session-authority-repair.mjs heal` once (killed past `timeoutMs`, so a hang is a typed
 * refusal naming the repair, never a 300-450 s wait) and the step is retried once. A second drift, a refused repair and every other refusal come back as they are, so they stop as today.
 */
export function withIdentityDriftHeal(runner, { root, repairScript = REPAIR_SCRIPT, repairRun = null, timeoutMs = DRIFT_REPAIR_TIMEOUT_MS, onHeal = null } = {}) {
  let healed = false;
  const run = repairRun ?? ((executable, argv, options) => spawnSyncClosed(executable, argv, { cwd: root, encoding: "utf8", shell: false, outputThroughFiles: true, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, ...options }));
  return (executable, argv) => {
    const out = runner(executable, argv);
    if (healed || !identityDriftIn(out)) return out;
    healed = true;
    const repaired = runBoundedAuthorityRepair(run, { root, repairScript, timeoutMs });
    if (repaired?.status !== 0) return out;
    if (typeof onHeal === "function") onHeal("authority-drift-healed");
    return runner(executable, argv);
  };
}

/**
 * Wraps a command runner: the first step that stops with COR-BINDING-HELD or SAR-BINDING-HELD runs `routine-repair.mjs run heal --root <root>` once
 * (chaining one bounded `session-authority-repair.mjs heal` + one `routine-repair.mjs run heal` retry on `SAR-HEAL-INCOMPLETE` / identity drift) and retries the step.
 */
export function withBindingHeldHeal(runner, { root, routineRepairScript = ROUTINE_REPAIR_SCRIPT, repairScript = REPAIR_SCRIPT, healRun = null, repairRun = null, timeoutMs = DRIFT_REPAIR_TIMEOUT_MS, onHeal = null } = {}) {
  let healed = false;
  const runHeal = healRun ?? runner;
  const runRepair = repairRun ?? ((executable, argv, options) => spawnSyncClosed(executable, argv, { cwd: root, encoding: "utf8", shell: false, outputThroughFiles: true, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, ...options }));
  return (executable, argv) => {
    const out = runner(executable, argv);
    if (healed || !bindingHeldIn(out)) return out;
    healed = true;
    let repaired = runHeal(process.execPath, [routineRepairScript, "run", "heal", "--root", root, "--reason", AUTO_HEAL_BINDING_REASON], { timeout: timeoutMs });
    if (healNeedsChainedDriftRepair(repaired)) {
      const driftRepaired = runBoundedAuthorityRepair(runRepair, { root, repairScript, timeoutMs });
      if (driftRepaired?.status !== 0) return out;
      repaired = runHeal(process.execPath, [routineRepairScript, "run", "heal", "--root", root, "--reason", AUTO_HEAL_CHAINED_REASON], { timeout: timeoutMs });
    }
    if (repaired?.status !== 0) return out;
    if (typeof onHeal === "function") onHeal("binding-held-healed");
    return runner(executable, argv);
  };
}

// ---- C64b: the close's own uncommitted output never turns its Verify red ---------------------------------------------------------------------------------
/** The dirty paths of the work tree, tracked or not (empty when git cannot answer). */
export function dirtyEntriesOf(runner) {
  const out = runner("git", ["status", "--porcelain=v1", "--untracked-files=all"]);
  return out?.status === 0 ? String(out.stdout ?? "").split("\n").filter((line) => line !== "").map((line) => ({ tracked: !line.startsWith("??"), path: line.slice(3) })) : [];
}
/** What THIS run wrote: a path dirty now and not at the start, under evidence/, project/ or the feature's result.md. `allOwn` is false while any other path is dirty (nothing is then touched). */
export function closeOwnOutputPaths({ featureId, atStart, now }) {
  const before = new Set(atStart.map(({ path }) => path));
  const isOwnClass = (path) => path.startsWith("evidence/") || path.startsWith("project/") || path === `specs/${featureId}/result.md`;
  // C73 G3 (item 6): review evidence an EARLIER step left untracked under the feature's own evidence directory is exactly what the close commit's `specs/<feature>` pathspec carries; it is held out of the Verify's tree
  // like the close's own output (bytes kept, given back after the Verify) instead of reading as foreign dirt and sending a person into a hand batch commit. A modified TRACKED file is a person's work and stays foreign.
  const isEarlierReviewEvidence = ({ tracked, path }) => !tracked && path.startsWith(`specs/${featureId}/evidence/`);
  const paths = now.filter((entry) => (!before.has(entry.path) && isOwnClass(entry.path)) || isEarlierReviewEvidence(entry)).map(({ path }) => path).sort();
  return { paths, allOwn: now.every(({ path }) => paths.includes(path)) };
}
/** Holds exactly the close's own output out of the tree for the Verify (bytes kept, the tracked ones restored to HEAD); `[]` when anything else is dirty. Give them back with putBackOutputs. */
export function holdCloseOwnOutputs({ runner, root, featureId, atStart }) {
  const now = dirtyEntriesOf(runner);
  const { paths, allOwn } = closeOwnOutputPaths({ featureId, atStart, now });
  if (paths.length === 0 || !allOwn || paths.some((path) => !existsSync(resolve(root, path)))) return [];
  const held = paths.map((path) => ({ path, bytes: readFileSync(resolve(root, path)) }));
  for (const { path } of held) { if (now.find((entry) => entry.path === path)?.tracked) runner("git", ["checkout", "--", path]); else rmSync(resolve(root, path), { force: true }); }
  return held;
}

// ---- C64c: a stale result.md digest is rebound before the commit is offered -----------------------------------------------------------------------------
const RECONCILE_PENDING_SCHEMA = "pipeline.continuity-result-reconcile-pending.v1";
/**
 * The Result bootstrap's commit. When `commit-pipeline-owned` refuses it (a foreign change is never this), the digest the reconcile was planned against may be stale: the bootstrap plan answers read-only with
 * `pipeline.continuity-result-reconcile-pending.v1` and the CURRENT reconcile command (pipeline-state-c34-8.mjs, N31r: "its digest and commands can be taken again after a commit"). A different command that
 * needs no proof input is run once and the commit is tried again; nothing pending, an unreadable answer or the same command leaves the refusal as it is.
 */
export function commitWithRebind({ runner, root, commitOwned, reconcile, stages, planArgv }) {
  const attempt = () => { const committed = runner(process.execPath, [commitOwned, "--root", root, "--agent"]); let receipt = null; try { receipt = JSON.parse(String(committed?.stdout ?? "")); } catch { receipt = null; } return { committed, receipt }; };
  const first = attempt();
  if (first.committed?.status === 0 || first.receipt?.status !== "refused" || first.receipt.code === "CPO-FOREIGN-CHANGES") return first;
  let pending = null; try { const read = runner(process.execPath, planArgv); pending = read?.status === 0 ? JSON.parse(String(read.stdout ?? "")) : null; } catch { pending = null; }
  const fresh = pending?.schema === RECONCILE_PENDING_SCHEMA ? pending.reconcileCommand : null;
  if (typeof fresh?.executable !== "string" || !Array.isArray(fresh.argv) || (Array.isArray(fresh.requiredInputs) && fresh.requiredInputs.length > 0) || JSON.stringify(fresh.argv) === JSON.stringify(reconcile?.argv ?? null)) return first;
  stages.push("result-rebind");
  const rebound = runner(fresh.executable, fresh.argv);
  return rebound?.status === 0 ? attempt() : first;
}

// ---- B23 / B29: what belongs BEFORE the irreversible close --------------------------------------------------------------------------------------------------
/** B29: the chosen ADR targets of the approved design that are still not materialized (`pendingFn` is pendingChosenAdrMaterialization); an unreadable answer never stops the close. */
export function adrMaterializationStop({ root, pendingFn, rerun }) {
  let answer = null; try { answer = pendingFn(root); } catch { answer = null; }
  if (answer?.ok !== true || !Array.isArray(answer.pending) || answer.pending.length === 0) return null;
  return { code: "ONESHOT-ADR-CHOSEN-NOT-MATERIALIZED", reason: `${answer.pending.length} ADR${answer.pending.length === 1 ? "" : "s"} the PO chose in the approved design ${answer.pending.length === 1 ? "is" : "are"} not materialized yet: ${answer.pending.join(", ")}.`,
    repair: `nothing was written; materialize them first${typeof answer.command === "string" ? `: ${answer.command}` : ""}, then rerun the identical command: ${rerun}` };
}
/**
 * B23: the stops that used to appear as the ninth one. A required security capability that cannot run (`planFn` is security-scan's capability plan facts) and a pending triage of the scan
 * evidence of THIS candidate (the evidence names HEAD's tree; evidence of another candidate says nothing) are named before the Verify, with nothing written. The later checks stay.
 */
export function earlyCloseStop({ root, planFn, headTree, rerun }) {
  let plan = null; try { plan = planFn(root); } catch { plan = null; }
  if (plan?.active === true && Array.isArray(plan.missing) && plan.missing.length > 0) {
    const named = plan.missing.map((item) => `${item.capabilityId} (${item.tool ?? "no scanner"}): ${item.reason ?? "it cannot run"}`).join("; ");
    return { stage: "security-capabilities", code: "ONESHOT-SECURITY-CAPABILITY-MISSING", reason: `${plan.missing.length} required security capabilit${plan.missing.length === 1 ? "y" : "ies"} cannot run, so the security scan of this close would stop: ${named}.`,
      // C75 GW-17: "not installed or not trusted" read as "install it" for a scanner already installed at an untrusted location; the readiness report holds this machine's exact fix.
      repair: `nothing was written; install, configure or enable the scanner of each capability named (the security control catalogue requires it); the exact fix for this machine is in the scanner-<tool> finding of \`node <plugin-root>/scripts/toolchain-preflight.mjs --environment-readiness --root <project-root>\` (a scanner already installed at an untrusted location needs its directory added to the trusted tool roots, not a new install); then rerun the identical command: ${rerun}`, extra: { securityCapabilitiesMissing: plan.missing } };
  }
  let candidateTree = null; try { candidateTree = JSON.parse(readFileSync(join(root, "evidence/security-latest.json"), "utf8"))?.candidate?.tree ?? null; } catch { candidateTree = null; }
  if (candidateTree === null || headTree === null || candidateTree !== headTree) return null;
  let triage = null; try { const verdict = securityTriageVerdict({ projectDir: root }); if (verdict.verdict === "PASS-PENDING-TRIAGE") triage = verdict; } catch { triage = null; }
  if (triage === null) return null;
  return { stage: "security-triage", code: "ONESHOT-SECURITY-TRIAGE-PENDING", reason: triage.message.split("\n")[0],
    repair: `nothing is signed or recorded and no Verify ran: the scan evidence of this very candidate already lists findings without a receipt. Record a receipt for each open finding (it never unblocks a blocking finding), commit only project/security-triage-receipts.json, and leave everything else uncommitted:\n${triage.items.join("\n")}\nthen rerun the identical command: ${rerun}`, extra: { securityTriageOpen: triage.items } };
}

// ---- C70: the open minors of every Critic round of the feature ------------------------------------------------------------------------------------------
/** One entry per minor finding of every round of the feature (the round folders, the lineage files and the bound round); an unreadable round is skipped, never a stop. */
export function openMinorEntriesOfEveryRound({ root, evidenceDir, featureId, bound = null, readResult, controlRoot }) {
  const listed = (relative) => { try { return readdirSync(resolve(root, relative)); } catch { return []; } };
  const rounds = new Set(listed(`${evidenceDir}/critic`).filter((name) => HEX32.test(name)));
  for (const name of listed(evidenceDir).filter((entry) => /^critic-lineage-[a-f0-9]{64}\.json$/u.test(entry))) {
    let text = ""; try { text = readFileSync(resolve(root, `${evidenceDir}/${name}`), "utf8"); } catch { text = ""; }
    for (const match of text.matchAll(/"packetId"\s*:\s*"([a-f0-9]{32})"/gu)) rounds.add(match[1]);
  }
  if (typeof bound === "string" && HEX32.test(bound)) rounds.add(bound);
  return [...rounds].sort().flatMap((packetId) => {
    try {
      const consumed = readResult({ controlRoot, packetId });
      return minorsFromVerdictFindings({ featureId, packetId, findings: consumed.result.verdict.findings }).map((entry) => ({ ...entry, reportPath: `${evidenceDir}/critic/${packetId}/report.md` }));
    } catch { return []; }
  });
}
/**
 * C73 G3 (AG3): the minors of every round, split by the retained Critic course (the validated lineage of the feature at the candidate): a minor a later REVIEWED round marked fixed is `resolved` and never exported as open
 * (a later passing delta Critic fixed it; C70's "every round" over-reached). A course that cannot be read, a minor no passing round resolved or a missing candidate keeps every entry open: nothing is dropped on a guess.
 */
export function reconciledMinorsOfEveryRound({ candidateCommit, resolveFn = resolveRetainedCriticCourseRecords, ...round }) {
  let history = []; try { history = resolveFn({ repoRoot: round.root, featureId: round.featureId, candidateCommit }).history; } catch { history = []; }
  const entries = openMinorEntriesOfEveryRound(round);
  return reconcileMinors(entries, resolvedMinorIdsOf(history, entries));
}
/** The handover entries and one backlog item per finding id (idempotent: an existing item is skipped by writeMinorBacklogItems). */
export function recordEveryRoundMinors({ root, handoverPath, entries }) {
  recordOpenMinors({ root, handoverPath, entries: entries.map(({ reportPath, ...entry }) => entry) });
  for (const reportPath of [...new Set(entries.map((entry) => entry.reportPath))]) writeMinorBacklogItems({ root, entries: entries.filter((entry) => entry.reportPath === reportPath).map(({ reportPath: ignored, ...entry }) => entry), reportPath });
}
export function accumulatedOpenMinorsCount({ root, evidenceDir, featureId, packet, readResult, controlRoot, candidateCommit, resolveFn }) {
  try {
    const acc = reconciledMinorsOfEveryRound({ root, evidenceDir, featureId, bound: packet, readResult, controlRoot, candidateCommit, ...(resolveFn === undefined ? {} : { resolveFn }) });
    return acc.open.length > 0 ? acc.open.length : null;
  } catch { return null; }
}
export function clearUntrackedClosedResumeHint(root, runner, stages) {
  try {
    const hintAbs = resolve(root, "project/resume-hint.json");
    if (!existsSync(hintAbs)) return false;
    const hintStatus = runner("git", ["status", "--porcelain=v1", "--untracked-files=all", "--", "project/resume-hint.json"]);
    if (hintStatus?.status !== 0 || !String(hintStatus.stdout ?? "").trim().startsWith("??")) return false;
    rmSync(hintAbs, { force: true }); stages.push("clear-closed-resume-hint"); return true;
  } catch { return false; }
}
export { readmeSkeletonOpen } from "./close-quality-readback.mjs";
