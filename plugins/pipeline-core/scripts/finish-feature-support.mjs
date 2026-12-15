// SPDX-License-Identifier: SUL-1.0
// Guard module "finish-feature-support" (layer 0), split out of finish-feature.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirtyEntriesOf, readmeSkeletonOpen } from "../lib/close-own-output.mjs";
import { ignoredLockfileWarnings } from "../lib/sbom-close.mjs";
import { durableApprovalReferences } from "../lib/durable-evidence.mjs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { readCloseTelemetryRunCache, readKeptOpenItems } from "../lib/feature-close-audit-executor.mjs";
export { readCloseTelemetryRunCache };
import { publicationClosePaths } from "../lib/publication-close-journal-core.mjs";
// C70: the synchronous git reads and writes here go through the helper, which never gives the child a stdin pipe.
import { spawnSyncClosed as spawnSync } from "../lib/sync-process.mjs";
import { fileURLToPath } from "node:url";
import { renderPoTerminalCommand } from "../lib/copy-safe-command.mjs";
import { awaitSignatureFields, readSignatureWaitMode } from "../lib/signed-proof-wait.mjs";
import { isPipelineTransientRunFile, browserVerifyGapStop, normalizePushDestination, validatePushRemote } from "../lib/finish-feature-close-messages.mjs";
export { autoCommitCloseOutputs, autoCommitCloseOutputsDetailed, normalizePushDestination, validatePushRemote } from "../lib/finish-feature-close-messages.mjs";
import { BROWSER_REPORT_RE, CRITIC_MINORS_DISCLOSURE_PREFIX, architectureFitnessCloseStop, readArchitectureFitnessGaps } from "../lib/close-quality-readback.mjs";
import { featureRangeBase } from "../lib/close-commit-split.mjs";
import { securityTriageVerdict } from "../lib/security-completeness-gate.mjs";
import { LEGACY_STATE, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "../lib/project-authority.mjs";
import { readHumanApprovalMode } from "../lib/critical-human-proof-policy-read.mjs";
import { readCriticalHumanProofPolicy } from "../lib/critical-human-proof-policy.mjs";
import { readConsumerVerifyConfiguration } from "../lib/consumer-verify.mjs";
import { discardConsumedUntrackedResumeHint as discardConsumedResumeHintFromLib } from "../lib/pipeline-owned-files.mjs";
import { FEATURE_ACCEPTANCE_REQUEST_SCHEMA, MERGED_ACCEPTANCE_REQUEST_SCHEMA, MERGED_EXPIRY_MS, STANDING_OPEN_CHECK, STANDING_OPEN_CHECK_DE, acceptanceDecisionDigest, acceptedDecisionDigests, boundedCriterionText, createMergedAcceptanceRequest, fallbackPublicationPushTarget, isValidAcceptanceNote, proposedFindingsSentence, readAcceptanceRecord } from "../lib/close-acceptance-record.mjs";
import { TRIAGE_DISMISSAL_PREFIX, proposedDismissalRows, recordPoAcceptance, standingDismissalRows, undecidedDismissalSentence } from "../lib/security-triage-receipt.mjs";
import { minorsFromOpenChecks, recordOpenMinors, writeMinorBacklogItems } from "../lib/open-minors.mjs";
import { scanAcceptedCriterionRows } from "../lib/critic-accepted-contract-core.mjs";
import { inspectAdrDraftBindings } from "../lib/architecture-effective-decisions.mjs";
import { PUSH_THREAT_MODEL_DEFAULT_PATH } from "./pipeline-state-c34-1.mjs";
import { runSummaryOfAudit } from "../lib/usage-ledger-core.mjs";
import { assessMiniCloseCriticEligibility } from "../lib/publication-review-requirement.mjs";
import { buildMiniCriticChoiceStop, isMiniCriticWaiverDisposition } from "../lib/close-critic-disposition.mjs";
import { auditRunnerTranscripts } from "./runner-transcript-recovery.mjs";
import { AUDIT_LIST_CAP } from "../lib/runner-transcript-recovery-cli-support.mjs";
import { collectRigorJournalEntry } from "../lib/rigor-lifecycle.mjs";

const HERE = new URL(".", import.meta.url);
export const COORDINATOR = fileURLToPath(new URL("./close-coordinator.mjs", HERE));
export const STATE_WRITER = fileURLToPath(new URL("./pipeline-state.mjs", HERE));
export const OWNER_ROUTE = fileURLToPath(new URL("./continuity-owner-route.mjs", HERE));
export const PREPARE_DISPATCH = fileURLToPath(new URL("./prepare-dispatch.mjs", HERE));
export const VERIFY_PRODUCER = fileURLToPath(new URL("./verify-evidence-producer.mjs", HERE));
export const REGISTER_PACKAGE = fileURLToPath(new URL("./register-feature-package.mjs", HERE));
export const SECURITY_SCAN = fileURLToPath(new URL("./security-scan.mjs", HERE));
export const PLUGIN_MANIFEST = fileURLToPath(new URL("../.claude-plugin/plugin.json", HERE));
export const FEATURE = /^[a-z][a-z0-9-]{2,63}$/u;
export const SBOM_OUTPUTS = Object.freeze(["record.json", "cyclonedx.json", "spdx.json", "override-request.json", "override-proof.json"]);
export const PO_HUMAN_APPROVAL = fileURLToPath(new URL("./po-human-approval.mjs", HERE));

// C34-F1: the PO's signing step is the shared copy-safe block for the PO's own terminal, as at the design and push gates, never one raw line a terminal wraps.
export const poSignBlock = (label, root, requestPath) => renderPoTerminalCommand({ label, executable: process.execPath, argv: [PO_HUMAN_APPROVAL, "sign-intent", "--repo-root", root, "--request", requestPath] }).text;

// C35: uniform bounded proof-wait readback for feature acceptance and SBOM override scratch proofs (subjectSha256 null because their proof filenames already bind intentSha256.slice(0, 16) and their request schemas are feature-acceptance / sbom-override rather than critical-action).
// C73 S5a: `gapLine` (the report-only quality gaps the signature accepts, lib/close-quality-readback.mjs) leads the poNow sentence, so the signing command stays its last lines; the details-only copy (signAndWaitPair) is unchanged.
export const closeSignatureWait = (root, proofPath, poCommand, gapLine = null, extraNotice = null) => {
  const wait = awaitSignatureFields({ root, proofPath, subjectSha256: null, signCommand: poCommand });
  const prefix = [typeof extraNotice === "string" && extraNotice.trim() !== "" ? extraNotice.trim() : null, gapLine === null ? null : `Report-only quality gaps, ${gapLine}.`].filter((line) => line !== null);
  return prefix.length === 0 ? wait : { ...wait, poNow: `${prefix.join("\n")}\n${wait.poNow}` };
};

// C102-W5 (Signature Waiter v2): default `auto` vs `off` chat-reply order; never names `proof-wait.mjs --proof` (C80-W4-4B D3) and keeps `with its signing command block(s)` (C93-W2-3B GAP-9b).
export const PROOF_WAIT_ORDER = "Order matters (Signature Waiter v2, gates.signature_wait: auto): on Claude Code/Antigravity, start awaitSignature.waitAction in the background first, then write awaitSignature.poNow, with its signing command block(s), verbatim as your final visible message; on Codex, write awaitSignature.poNow, with its signing command block(s), verbatim in commentary first, then run awaitSignature.waitAction in the foreground (guarded by GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN until shown).";
const PROOF_WAIT_ORDER_OFF = "Order matters: write awaitSignature.poNow, with its signing command block(s), verbatim into your visible message text, then end your turn and wait for the PO's chat reply (never launch any background wait command; starting waitAction before showing the command is refused with GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN).";
export const proofWaitOrder = (root, options) => (readSignatureWaitMode(root, options).mode === "off" ? PROOF_WAIT_ORDER_OFF : PROOF_WAIT_ORDER);

// C75 AB (V2; PO tile 2026-12-03): the findings the agent only proposed, named at the signing stop (empty without one); the acceptance decides them.
export const proposedFindingsStopSentence = (root, language = "en") => {
  const lang = /^de(?:[-_]|$)/iu.test(String(language ?? "")) ? "de" : "en";
  const sentence = proposedFindingsSentence(proposedDismissalRows(root), lang, "signature");
  return sentence === "" ? "" : ` ${sentence}`;
};
/** The accepted acceptance decides every standing dismissal whose line its open checks carry: the po-acceptance claim (basis, decision digest) is written to the feature's decision file under evidence/, which the close commit sweeps. Returns the finding ids decided; never throws. */
export function decideTriageByAcceptance({ root, featureId, accepted }) {
  const basis = accepted?.basis === "signature" ? "signature" : "attribution";
  const digest = acceptanceDecisionDigest({ basis, authority: accepted?.authority ?? null, candidate: accepted?.candidate, answer: accepted?.answer });
  try { return digest === null ? [] : recordPoAcceptance({ root, featureId, acceptanceSha256: digest, basis, coveredLines: accepted.openChecks }); } catch { return []; }
}
/** The close names the dismissals no acceptance of the project decided as an open item (never as accepted): one sentence, or null. */
export const undecidedTriageOpenItem = (root) => undecidedDismissalSentence(proposedDismissalRows(root, { acceptedDigests: acceptedDecisionDigests(root) }));

/**
 * C75 AB (V9): the open items of the recorded acceptance become backlog items in the one close commit: the open checks (device or browser check, an unconfirmed boundary edge: whatever the acceptance names; the standing check and the
 * dismissal lines stay out) as `open-minor-ochk` items and, in the handover, as open entries (C67-TD T29); and every standing security dismissal as an `open-minor-security` item that says who decided it (the kind stays `open-minor`: the
 * accepted-candidate follow-up rule admits exactly `backlog/items/*-open-minor-*.md` among the close's own paths, and one pathspec serves both). Done whenever the project keeps a handover or a backlog/ folder (backlog/items/ is created
 * when missing), no longer only when the handover exists; a project with neither gets no folder.
 */
export function recordAcceptanceOpenItems({ root, featureId, handoverPath, created = new Date().toISOString().slice(0, 10) }) {
  const hasHandover = existsSync(resolve(root, handoverPath));
  if (!hasHandover && !existsSync(resolve(root, "backlog"))) return;
  const checks = (readAcceptanceRecord(root, featureId)?.openChecks ?? []).filter((check) => check !== STANDING_OPEN_CHECK && check !== STANDING_OPEN_CHECK_DE && !check.startsWith(TRIAGE_DISMISSAL_PREFIX) && !check.startsWith(CRITIC_MINORS_DISCLOSURE_PREFIX)); // a dismissal or minor-carry disclosure line is signed content, not a pending manual check (C72 W1-F1, C112 CX111-1)
  const entries = minorsFromOpenChecks({ featureId, checks });
  if (entries.length > 0) { if (hasHandover) recordOpenMinors({ root, handoverPath, entries }); writeMinorBacklogItems({ root, entries, reportPath: null, created }); }
  const rows = standingDismissalRows(root, { acceptedDigests: acceptedDecisionDigests(root) });
  if (rows.length === 0) return;
  const dir = resolve(root, "backlog", "items"); mkdirSync(dir, { recursive: true });
  const existing = readdirSync(dir);
  const openSignatures = new Set();
  for (const name of existing) {
    if (!/-open-minor-security-.*\.md$/u.test(name)) continue;
    try {
      const content = readFileSync(resolve(dir, name), "utf8");
      const statusMatch = /^status:\s*([^\s#]+)/mu.exec(content);
      if (!statusMatch || statusMatch[1].trim().toLowerCase() !== "open") continue;
      const descMatch = /^## Description\s*\r?\n+(?:[ \t]*\r?\n)*([^\r\n]+)/mu.exec(content);
      if (descMatch) openSignatures.add(descMatch[1].replace(/\s+/gu, " ").trim());
    } catch { /* unreadable existing item */ }
  }
  for (const row of rows) {
    if (existing.some((name) => name.endsWith(`-open-minor-security-${row.findingId}.md`))) continue;
    const summaryLine = `${row.rule ?? "unknown rule"} in ${row.path ?? "an unknown file"}: ${row.reason}`;
    const normalizedSig = summaryLine.replace(/\s+/gu, " ").trim();
    if (openSignatures.has(normalizedSig)) continue;
    const decided = row.decidedBy === "po-acceptance" ? "decided by the PO's acceptance" : "proposed by the agent; no acceptance of the PO has decided it (an open item, not accepted)";
    const triageSection = row.decidedBy === "po-acceptance"
      ? `## Follow-up Triage (for future expiry / re-decision)\n\n- **Prior PO acceptance:** accepted-with-reason on ${created} (follow-up triage before expiry)\n- **Decision:**\n- **Rationale:**\n- **Assignment (if accepted):**\n- **Date:**\n`
      : "## Triage (filled in by the Elephant of the next Pipeline session)\n\n- **Decision:**\n- **Rationale:**\n- **Assignment (if accepted):**\n- **Date:**\n";
    const text = `---\nschema: pipeline.backlog-item.v1\nid: pipeline.open-security-${row.findingId}\ntype: defect\nowner: pipeline\nstatus: open\ncreated: ${created}\nsource: "security finding ${row.findingId} dismissed with a reason at the close of ${featureId}; ${decided}"\nsprint: none\ndone_when: manual\n---\n\n`
      + `# Dismissed security finding ${row.findingId}\n\n## Description\n\n${summaryLine}\n\n## Triggering situation\n\nThe finding was dismissed (accepted-with-reason) and is ${decided}. The dismissal expires; the finding stays to be fixed or re-decided.\n\n`
      + `## Affected artifact\n\nThe file named above, in the delivered result of the closed feature.\n\n## Proposal\n\nNone yet.\n\n${triageSection}`;
    writeFileSync(resolve(dir, `${created}-open-minor-security-${row.findingId}.md`), text, { encoding: "utf8", flag: "wx" });
    openSignatures.add(normalizedSig);
  }
}

// P3: the same five dispositions the coordinator accepts (the driver used to know only three and refused the rest before the coordinator spoke).
export const IMPACT = new Set(["architecture-conforms", "architecture-decision-added", "architecture-decision-superseded", "architecture-summary-updated", "no-architecture-impact"]);

export function fail(code, message) { const error = new Error(message); error.code = code; throw error; }

function parseJsonOutput(result, code) {
  if (result?.status !== 0) {
    // P3: the coordinator and the State writer print a typed refusal as JSON on STDOUT with an empty stderr; the old text was a bare "Command failed."
    let refusal = null;
    try { const value = JSON.parse(String(result?.stdout ?? "")); if (value !== null && typeof value === "object" && typeof value.code === "string") refusal = value; } catch { /* plain text */ }
    const text = String(result?.stderr ?? "").trim() || (refusal === null ? String(result?.stdout ?? "").trim() : "");
    const error = new Error(refusal === null ? (text || "Command failed.") : `${refusal.code}: ${refusal.message ?? "refused"}${text === "" ? "" : ` (${text})`}`);
    error.code = code;
    if (refusal !== null) { error.refusalCode = refusal.code; error.refusalMessage = String(refusal.message ?? ""); }
    throw error;
  }
  try { return JSON.parse(String(result.stdout)); } catch { fail(code, "Command did not return one JSON object."); }
}

export function statePathFor(root) {
  try { const authority = resolveProjectAuthorityPaths({ rootDir: root }); if (authority.status === "ready") return authority.state; } catch { /* the conventional paths below */ }
  return existsSync(resolve(root, NEUTRAL_STATE)) ? NEUTRAL_STATE : LEGACY_STATE;
}

export function readFeatureState(root, deps) {
  const read = deps.readFileSyncFn ?? readFileSync;
  let state;
  try { state = JSON.parse(read(resolve(root, statePathFor(root)), "utf8")); } catch { fail("FINISH-STATE", "Pipeline State is unavailable."); }
  if (state === null || typeof state !== "object" || Array.isArray(state)) fail("FINISH-STATE", "Pipeline State is invalid.");
  return state;
}

// C33-GFS4 (AC-108, greenfield blocker 7): every stage runs through a spawnSync with no timeout (a kill would leave a half stage) and the one JSON line comes
// last, so a one-shot close in a background shell was silent for its whole length. One stderr line names the stage (the script and its verb, never a path or a
// digest) and the seconds since this process started, written before the stage runs; the quick git reads are no stage. stdout, exit codes and stages are unchanged.
const PROCESS_STARTED_AT = Date.now();

export function withStageProgress(inner) {
  return (executable, argv) => {
    if (executable !== "git") {
      const script = String(argv?.[0] ?? executable).split(/[\\/]/u).at(-1);
      const verb = /^[a-z][a-z0-9-]*$/u.test(String(argv?.[1] ?? "")) ? ` ${argv[1]}` : "";
      process.stderr.write(`finish-feature: stage ${script}${verb} started, ${Math.round((Date.now() - PROCESS_STARTED_AT) / 1000)} s elapsed\n`);
    }
    return inner(executable, argv);
  };
}

export function command(runner, executable, argv, code) { return parseJsonOutput(runner(executable, argv), code); }

// C30G-D1: a refused owner-route entry ends its stderr with the one-line result envelope, whose `message` is the entry's own refusal text. The plain lines before it stay; the raw JSON does not.
export function withEntryRefusalText(message) {
  const lines = String(message ?? "").trim().split("\n");
  let envelope = null;
  try { envelope = JSON.parse(lines.at(-1)); } catch { envelope = null; }
  if (envelope?.schema !== "pipeline.continuity-owner-route-result.v1") return String(message ?? "");
  const plain = lines.slice(0, -1).join("\n").trim();
  const entry = typeof envelope.message === "string" ? envelope.message.trim() : "";
  return [plain, `${envelope.code ?? "refused"}${entry === "" || plain.includes(entry) ? "" : `: ${entry}`}`].filter(Boolean).join(" ");
}

export function flagPairs(values) {
  const argv = [];
  for (const [name, value] of Object.entries(values)) {
    if (value === null || value === undefined) continue;
    if (name === "activate" || name === "apply" || name === "waive-mini-critic") {
      if (value === true) argv.push(`--${name}`);
      continue;
    }
    argv.push(`--${name}`, value);
  }
  return argv;
}

/** Applies exactly the coordinator-returned action bound to `plan` (never a reconstructed one). */
export function applyBound(runner, plan, values, code, subcommand) {
  if (!/^[a-f0-9]{64}$/u.test(plan?.planSha256 ?? "")) fail("FINISH-PLAN", "Coordinator plan lacks an exact digest.");
  const expectedArgv = [COORDINATOR, subcommand, ...flagPairs({ ...values, "plan-sha256": plan.planSha256, activate: true })];
  if (plan.nextAction?.executable !== process.execPath
    || JSON.stringify(plan.nextAction?.argv) !== JSON.stringify(expectedArgv)) {
    fail("FINISH-PLAN-ACTION", "Coordinator plan did not return the exact bound apply action.");
  }
  const applied = command(runner, plan.nextAction.executable, plan.nextAction.argv, code);
  if (!new Set(["applied", "replayed"]).has(applied?.status)) fail(code, "Coordinator did not durably apply its exact plan.");
  return applied;
}

/**
 * C29 (Codex run 3, C2): the secret check of the close's generated files under specs/<feature>/ and audit-bundles/<feature>/,
 * run before the close's irreversible State transition (security-scan.mjs --close-postimages, exit 2 = must stop). Returns the
 * blocking scan or null. Only an explicit blocking result stops: the full scan on the frozen candidate stays the binding gate.
 */
export function closePostimageScanStop(runner, root, featureId) {
  if (typeof featureId !== "string" || featureId === "") return null;
  const out = runner(process.execPath, [SECURITY_SCAN, "--root", root, "--close-postimages", featureId]);
  let scan = null;
  try { scan = JSON.parse(String(out?.stdout ?? "").trim().split("\n").at(-1)); } catch { scan = null; }
  return out?.status === 2 && scan?.blocking === true ? scan : null;
}

export function closePostimageScanText(scan) {
  const named = (scan.findings ?? []).slice(0, 10).map((finding) => `${finding.path}:${finding.line} (${finding.rule})`).join(", ");
  return scan.status === "error" ? `The secret check of the close outputs could not run: ${scan.reason}.` : `The close outputs hold ${scan.findings.length} blocking secret finding(s): ${named}.`;
}

export const POSTIMAGE_REPAIR = "a real secret: remove it from the source the file was generated from (dispatch briefing, record or evidence) so the regenerated output no longer holds it; a reviewed public value in a generated file: put that exact path and line on the ignore route the close-feature skill names (gitleaks-repair-ignore.mjs --prepare-gate, then --approve-new), and leave the modified .gitleaksignore uncommitted, it travels in the one close commit";

// ---- P3 (C20D-P3-ONE-SHOT-CLOSE, AC-108): one agent command for the whole local close ------------------------------------------------------
// finish-feature.mjs already owns the stage order (start, checkpoint, prepared, State close) and the G20-66 commit capability of each stage, so the
// one-shot mode extends THIS driver instead of the coordinator's `drive`, which walks one phase per call and has no stage before the start.
// It runs only the sanctioned verbs, each through the injectable runner, signs nothing and pushes nothing. Every point that needs a human, or a
// repair, is a typed stop: { code, reason, repair } with the rerun command; it never guesses an input.
export const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");

export const EMPTY_SHA256 = sha256Hex("");

export const HEX32 = /^[a-f0-9]{32}$/u;

export function writeRepoJson(root, path, value) { const target = resolve(root, path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`); return path; }

// ADR-0106 stage 1 (C33-ACC-S3; PO decision E1): in `signature` mode the product acceptance is the PO's signed proof. Only a committed, valid `chat` takes the chat path; a missing, invalid, unreadable or uncommitted
// value, a throwing reader and an answer that is not exactly `chat` all take the signature path (the strongest on anything unproven, as every other consumer of the reader). `deps.readApprovalMode` is the injectable reader.
export function acceptanceBasis(root, deps = {}) {
  try { return (deps.readApprovalMode ?? ((dir) => readHumanApprovalMode(dir, { legacyKind: "push" })))(root)?.mode === "chat" ? "chat" : "signature"; } catch { return "signature"; }
}

export const SIGNATURE_EVIDENCE = Object.freeze({ request: "acceptance-signature-request.json", proof: "acceptance-signature-proof.json" });

/**
 * C70 Z (T1 S3; ADR-0056 addendum 2026-11-28): the facts the merged acceptance-and-push signature is built from, read at the accepted candidate A, or null when the merged signature may not be offered and today's two
 * signatures stay. The addendum's preconditions: signature mode (the caller), the repository mode remote-tracked, the remote and destination settled (the current branch's configured upstream names a remote that exists
 * and a branch ref: nothing else names the push target before the push driver runs, and no flag is invented for it), and the push threat model committed in A. The plan and its sibling spec.md are read from A's tree, byte
 * for byte, the way the closed-feature projection of the push readers reads them; the README at A is the start section; the spec's acceptance rows are the test list. Any unreadable fact is "not offered", never a guess.
 */
const CLOSED_PLAN_PATH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.md$/u;
export function mergedAcceptanceFacts({ root, candidate, planPath, repositoryMode, runGit, readBlob, pushDestination = null, pushRemote = null } = {}) {
  try {
    if (repositoryMode !== "remote-tracked" || typeof planPath !== "string" || !CLOSED_PLAN_PATH.test(planPath) || planPath.split("/").some((part) => part === "." || part === "..")) return null;
    const overrideDest = pushDestination === null ? null : normalizePushDestination(pushDestination);
    const overrideRemote = pushRemote === null ? null : validatePushRemote(pushRemote);
    if ((pushDestination !== null && overrideDest === null) || (pushRemote !== null && overrideRemote === null)) return null;
    const blob = readBlob ?? ((path) => { const shown = spawnSync("git", ["-C", root, "show", `${candidate.commit}:${path}`], { encoding: "buffer", shell: false, timeout: 10_000, maxBuffer: 64 * 1024 * 1024 }); return shown.status === 0 && Buffer.isBuffer(shown.stdout) ? shown.stdout : null; });
    const git = (args) => { const out = runGit(args); return out?.status === 0 ? String(out.stdout ?? "").trim() : null; };
    const ref = git(["symbolic-ref", "-q", "HEAD"]);
    if (ref === null || !ref.startsWith("refs/heads/")) return null;
    const branch = ref.slice("refs/heads/".length); const remotes = (git(["remote"]) ?? "").split(/\r?\n/u).filter(Boolean);
    let remote = overrideRemote ?? git(["config", "--get", `branch.${branch}.remote`]); let destination = overrideDest ?? git(["config", "--get", `branch.${branch}.merge`]);
    let destinationSource = overrideDest !== null ? "flag" : destination !== null ? "upstream" : null;
    if (remote === null || destination === null) { const fb = fallbackPublicationPushTarget(root, runGit); if (fb !== null) { remote = remote ?? fb.remote; if (destination === null) { destination = fb.destination; destinationSource = "fallback"; } } }
    if (remote === null && overrideDest !== null && remotes.length === 1) remote = remotes[0];
    if (remote === null || destination === null || !/^[A-Za-z0-9._][A-Za-z0-9._-]{0,79}$/u.test(remote) || !/^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u.test(destination) || !remotes.includes(remote)) return null;
    const specPath = `${planPath.includes("/") ? planPath.slice(0, planPath.lastIndexOf("/") + 1) : ""}spec.md`;
    const [threatModel, plan, spec, readme] = [PUSH_THREAT_MODEL_DEFAULT_PATH, planPath, specPath, "README.md"].map(blob);
    if ([threatModel, plan, spec, readme].some((bytes) => bytes === null)) return null;
    const seen = new Set(); const rows = [];
    for (const row of scanAcceptedCriterionRows(spec.toString("utf8"))) {
      if (!row.normative || row.valid === false || seen.has(row.id)) continue;
      seen.add(row.id); rows.push({ id: row.id, text: boundedCriterionText(row.text, row.id) });
    }
    if (rows.length === 0 || rows.length > 30) return null;
    return { remote, destination, destinationSource, threatModel: { path: PUSH_THREAT_MODEL_DEFAULT_PATH, sha256: sha256Hex(threatModel) }, planSha256: sha256Hex(plan), specSha256: sha256Hex(spec),
      start: { path: "README.md", sha256: sha256Hex(readme) }, criteria: { specSha256: sha256Hex(spec), ids: rows.map((row) => row.id), rows } };
  } catch { return null; }
}

/** One summarising open check for the dispatch check files the configured verify does not run (the signed list holds at most nine entries of 200 characters); null when none. */
export const uncoveredChecksSummary = (coverage) => (coverage === null || !Array.isArray(coverage.checks) || coverage.checks.length === 0 ? null
  : `${coverage.checks.length} dispatch check file(s) are not run by the configured verify command (for example ${String(coverage.checks[0]).split("/").at(-1)}): run them yourself before you sign`.slice(0, 200));

/**
 * The merged request of this close, or null (the facts, the language or any input is not closed). A rerun that brings a proof reuses the expiry the earlier request carried, so the request (and its digest and proof name)
 * is the same one the PO signed; when that no longer yields the proof's request, a fresh request with a new expiry of 12 hours is built and the proof is stale.
 */
export function buildMergedOffer({ facts, featureId, candidate, language, acceptance, nowIso, readRequest, acceptanceProof }) {
  const build = (expiresAt) => createMergedAcceptanceRequest({ featureId, candidate, planSha256: facts.planSha256, specSha256: facts.specSha256, remote: facts.remote, destination: facts.destination, threatModel: facts.threatModel, expiresAt, language, acceptance });
  const paths = (request) => { const requestPath = `scratch/acceptance-push-request-${request.intentSha256.slice(0, 16)}.json`; return { requestPath, proofPath: requestPath.replace("request", "proof") }; };
  let request = null;
  if (acceptanceProof !== null) { const earlier = readRequest(acceptanceProof.replace("proof", "request"))?.action?.expiresAt; if (typeof earlier === "string") request = build(earlier); }
  if (request === null || (acceptanceProof !== null && paths(request).proofPath !== acceptanceProof)) request = build(new Date(Date.parse(nowIso) + MERGED_EXPIRY_MS).toISOString());
  return request === null ? null : { request, ...paths(request) };
}

export const readJsonFile = (root, path) => { try { return JSON.parse(readFileSync(resolve(root, path), "utf8")); } catch { return null; } };

export function trustAnchorsOf(root) { const policy = readCriticalHumanProofPolicy(root); return policy?.ok === true ? (policy.trustAnchors ?? (policy.trustAnchor ? [policy.trustAnchor] : [])) : []; }

/**
 * Detect tracked `*.check.test.mjs` dispatch check files that are not referenced by the
 * consumer's configured verify command (`verify` or `verifyImpact`). Advisory only: returns
 * null when no dispatch check files exist or all are referenced; never blocks a close.
 */
export function detectUncoveredDispatchChecks(root, deps = {}) {
  const runGit = deps.runGit ?? ((args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 5000 }));
  const listed = runGit(["ls-files"]);
  if (listed?.status !== 0) return null;
  const checkFiles = String(listed.stdout ?? "")
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((file) => file.endsWith(".check.test.mjs") && !file.startsWith("scratch/") && !file.includes("node_modules/"))
    .sort();
  if (checkFiles.length === 0) return null;
  let fullCommand = null;
  let allCommands = [];
  try {
    const config = (deps.readConsumerVerifyConfigurationFn ?? readConsumerVerifyConfiguration)(root);
    fullCommand = config?.fullCommand ?? null;
    allCommands = [
      ...(fullCommand ? [fullCommand] : []),
      ...(config?.baseline ?? []).map((entry) => entry.command),
      ...(config?.areas ?? []).flatMap((area) => area.commands.map((entry) => entry.command)),
    ];
  } catch {
    try {
      const cal = JSON.parse(readFileSync(resolve(root, "project/pipeline.json"), "utf8"));
      if (typeof cal?.verify === "string" && cal.verify.trim() !== "") {
        fullCommand = cal.verify.trim();
        allCommands = [fullCommand];
      }
    } catch { /* no calibration */ }
  }
  const covered = (file) => {
    const base = file.split("/").at(-1);
    const parent = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
    return allCommands.some((cmd) => cmd.includes(file)
      || cmd.includes(base)
      || cmd.includes("check.test.mjs")
      || (parent !== "" && cmd.includes("--test") && cmd.includes(parent)));
  };
  const uncovered = checkFiles.filter((file) => !covered(file));
  if (uncovered.length === 0) return null;
  return {
    code: "dispatch-checks-not-in-verify",
    checks: uncovered,
    verifyCommand: fullCommand,
    notice: `Dispatch check file(s) (${uncovered.join(", ")}) run per item under the host but are not referenced by the configured verify command${fullCommand ? ` (${fullCommand})` : ""}; add them to your verify command or verifyImpact configuration if full verify runs should cover them.`,
  };
}

/**
 * C55: a consumed, untracked `project/resume-hint.json` left over from a prior session restart
 * dirties the candidate worktree and stops `verify-candidate` with `status: "dirty"`. Remove it
 * ONLY when: (1) it exists as a regular non-symlink file, (2) `git status --porcelain=v1` proves
 * it is strictly untracked (`??`), and (3) a consumption receipt matches its current card digest.
 * Tracked or unconsumed cards are never touched. Returns true iff the file was removed.
 */
export function discardConsumedUntrackedResumeHint(root, deps = {}) {
  return discardConsumedResumeHintFromLib(root, deps); // C70: one definition in lib/pipeline-owned-files.mjs serves every clean-tree check
}

/** C80: resolve whether finishFeature can proceed without auditRequest/criticVerifyLifecycle under low-risk or PO-waived `mini`. */
export function resolveMiniLowRiskFinishInputs({ root, state, featureId, auditRequest, criticVerifyLifecycle, waiveMiniCritic = false, deps }) {
  const miniEligibility = assessMiniCloseCriticEligibility({ rootDir: root, state, featureId, criticalZonesTouched: deps.criticalZonesTouched });
  if (!miniEligibility.mini && waiveMiniCritic === true) fail("FINISH-MINI-WAIVER-PROFILE", '--waive-mini-critic is only allowed for active features under profile "mini".');
  if (waiveMiniCritic === true && (auditRequest !== null || criticVerifyLifecycle !== null)) fail("FINISH-MINI-WAIVER-CONFLICT", "--waive-mini-critic cannot be combined with --audit-request or --critic-verify-lifecycle.");
  const miniCriticWaived = waiveMiniCritic === true && auditRequest === null && criticVerifyLifecycle === null && miniEligibility.mini && !miniEligibility.skipDecision?.skip && miniEligibility.waiverDisposition !== null;
  const miniLowRiskSkip = auditRequest === null && criticVerifyLifecycle === null && ((miniEligibility.skipDecision?.skip === true && !miniEligibility.reviewRequirement.required) || miniCriticWaived);
  if (!miniLowRiskSkip) {
    if (auditRequest === null) fail("FINISH-AUDIT-REQUEST", "Feature close requires one safe repository-relative audit request.");
    if (criticVerifyLifecycle === null) fail("FINISH-CRITIC-VERIFY", "Feature close requires the exact private Critic/Verify lifecycle receipt ID.");
  }
  return { miniLowRiskSkip, miniCriticWaived, miniCriticWaiver: miniCriticWaived ? miniEligibility.waiverDisposition : null };
}

/** C84: preserve `skipped-mini-low-risk` across `--resume-lifecycle-id` after `close-feature` clears `state.planSubmission`. */
export function isClosedMiniLowRiskClose({ root, featureId, state, coordinator, miniLowRiskSkip = false } = {}) {
  if (miniLowRiskSkip) return true;
  if (coordinator?.featureCloseAudit) return false;
  if (state?.planSubmission?.profile === "mini") return true;
  if (typeof root !== "string" || root === "" || typeof featureId !== "string" || featureId === "") return false;
  try {
    const manifest = JSON.parse(readFileSync(resolve(root, `specs/${featureId}/lifecycle.json`), "utf8"));
    if (manifest?.feature?.id !== featureId || !Array.isArray(manifest.artifacts)) return false;
    if (manifest.artifacts.some((a) => typeof a?.path === "string" && /accepted-delivery-contract/u.test(a.path))) return false;
    const prefix = `specs/${featureId}/evidence/mini-plan-approval-`;
    const entry = manifest.artifacts.find((a) => a?.class === "candidate-evidence"
      && typeof a?.path === "string" && a.path.startsWith(prefix) && a.path.endsWith(".json")
      && /^[0-9a-f]{64}$/u.test(a.sha256 ?? ""));
    if (!entry) return false;
    const raw = readFileSync(resolve(root, entry.path));
    if (sha256Hex(raw) !== entry.sha256) return false;
    const parsed = JSON.parse(raw.toString("utf8"));
    return parsed?.schema === "pipeline.mini-plan-approval-record.v1"
      && parsed?.featureId === featureId
      && parsed?.submission?.profile === "mini";
  } catch { return false; }
}

/** C94-2: resolve the effective mini criticStatus ('waived-by-po-mini', 'skipped-mini-low-risk', or null). */
export function closedMiniCriticStatus({ root, featureId, state, coordinator, miniLowRiskSkip = false, miniCriticWaived = false } = {}) {
  if (coordinator?.featureCloseAudit) return null;
  if (miniCriticWaived || isMiniCriticWaiverDisposition(readAcceptanceRecord(root, featureId)?.criticDisposition)) return "waived-by-po-mini";
  return isClosedMiniLowRiskClose({ root, featureId, state, coordinator, miniLowRiskSkip }) ? "skipped-mini-low-risk" : null;
}

/** C80: resolve packet-missing in one-shot close (admit low-risk or PO-waived `mini`; offer PO choice on critical surfaces). */
export function resolveOneShotMissingPacket({ root, state, featureId, runner, rerunBase, again, waiveMiniCritic = false, deps, stopResult }) {
  const miniEligibility = assessMiniCloseCriticEligibility({ rootDir: root, state, featureId, runGit: (args) => runner("git", args), criticalZonesTouched: deps.criticalZonesTouched });
  if (!miniEligibility.mini && waiveMiniCritic === true) fail("FINISH-MINI-WAIVER-PROFILE", '--waive-mini-critic is only allowed for active features under profile "mini".');
  if (miniEligibility.skipDecision?.skip === true && !miniEligibility.reviewRequirement.required) return { miniLowRiskSkip: true, miniCriticWaived: false, miniCriticWaiver: null, stop: null };
  if (miniEligibility.mini) {
    if (waiveMiniCritic === true) return { miniLowRiskSkip: true, miniCriticWaived: true, miniCriticWaiver: miniEligibility.waiverDisposition, stop: null };
    const choice = buildMiniCriticChoiceStop({ waiverDisposition: miniEligibility.waiverDisposition, rerunBase, again });
    return { miniLowRiskSkip: false, miniCriticWaived: false, miniCriticWaiver: null, stop: stopResult("critic-packet", "ONESHOT-CRITIC-PACKET-MISSING", choice.reason, choice.repair, { miniCriticChoice: choice.miniCriticChoice }) };
  }
  return {
    miniLowRiskSkip: false, miniCriticWaived: false, miniCriticWaiver: null,
    stop: stopResult("critic-packet", "ONESHOT-CRITIC-PACKET-MISSING", "No consumed Critic packet exists for this repository, so the candidate Verify cannot be bound to a Critic review.",
      `finish the Critic review (it records the packet), then run: ${rerunBase}${again === null ? "" : ` --resume-lifecycle-id ${again}`} --critic-packet-id <packet-id>`),
  };
}

/** C80: register Verify evidence and advance feature package manifest when present (optional for mini low-risk). */
export function registerAndAdvanceOneShotPackage({ runner, root, manifest, verifyPath, miniLowRiskSkip, packageAt, stages, again, stopResult, repairFor }) {
  if (miniLowRiskSkip && !existsSync(resolve(root, manifest))) return { stop: null };
  stages.push("register-verify-evidence");
  let register = runner(process.execPath, [REGISTER_PACKAGE, "--root", root, "--add-verify-evidence", verifyPath]);
  if (register?.status !== 0 && autoReconcileManifestConflict({ runner, root, registerOut: register, manifestPath: manifest })) {
    stages.push("feature-package-auto-reconciled");
    register = runner(process.execPath, [REGISTER_PACKAGE, "--root", root, "--add-verify-evidence", verifyPath]);
  }
  if (register?.status !== 0) {
    const text = String(register?.stderr ?? "").trim() || String(register?.stdout ?? "").trim() || "no output";
    return { stop: stopResult("register-verify-evidence", "ONESHOT-REGISTER-FAILED", text, `register the evidence by hand to see the typed refusal: node ${REGISTER_PACKAGE} --root ${root} --add-verify-evidence ${verifyPath}`) };
  }
  const { state: packageState, moved: packageMoved } = packageAt();
  const packageMoves = packageState === "completed" ? (packageMoved ? ["verifying", "completed"] : [])
    : packageState === "verifying" ? (packageMoved ? ["implementing", "verifying", "completed"] : ["completed"])
      : packageState === "approved" ? ["implementing", "verifying", "completed"]
        : ["verifying", "completed"];
  for (const nextState of packageMoves) {
    stages.push(`feature-package-${nextState}`);
    try {
      const plan = command(runner, process.execPath, [STATE_WRITER, "feature-package-plan", "--root", root, "--manifest", manifest, "--next-state", nextState], "ONESHOT-PACKAGE-PLAN");
      command(runner, process.execPath, [STATE_WRITER, "feature-package-apply", "--root", root, "--manifest", manifest, "--next-state", nextState, "--plan-sha256", plan.planSha256], "ONESHOT-PACKAGE-APPLY");
    } catch (error) {
      return { stop: stopResult(`feature-package-${nextState}`, error.refusalCode ?? error.code, error.message, `nothing was committed; ${repairFor(error, again)}`) };
    }
  }
  return { stop: null };
}

/** C87-W2 (AC-264): capture reused SBOM outputs before ownOutputs rollback so they can be restored if deleted. */
export function preserveReusedSbomFiles(root, evidenceDir, sbom) {
  if (sbom?.status !== "ready" || sbom.reused !== true || !Array.isArray(sbom.files) || sbom.files.length > 0) return sbom;
  const preservedFiles = [];
  for (const name of SBOM_OUTPUTS) {
    const rel = `${evidenceDir}/sbom/${name}`;
    try { preservedFiles.push({ path: rel, bytes: readFileSync(resolve(root, rel)) }); } catch { /* absent */ }
  }
  return { ...sbom, preservedFiles };
}

/** C87-W2 (AC-264): ensure reused SBOM record (and preserved SBOM artifacts) exist on disk after rollback. */
export function ensureSbomFilesPresent({ root, sbom }) {
  for (const file of sbom.files ?? []) { mkdirSync(dirname(resolve(root, file.path)), { recursive: true }); writeFileSync(resolve(root, file.path), file.text); }
  for (const file of sbom.preservedFiles ?? []) {
    const abs = resolve(root, file.path);
    if (!existsSync(abs)) { mkdirSync(dirname(abs), { recursive: true }); writeFileSync(abs, file.bytes); }
  }
  if (sbom.reused === true && (!Array.isArray(sbom.files) || sbom.files.length === 0) && typeof sbom.recordPath === "string" && sbom.record && !existsSync(resolve(root, sbom.recordPath))) {
    writeRepoJson(root, sbom.recordPath, sbom.record);
  }
}

/** C80: write SBOM files and (when Critic is not skipped) audit-request.json for one-shot close. */
export function writeOneShotSbomAndAudit({ root, featureId = null, runner = null, evidenceDir, manifest, coreVersion, sbom, criticVerifyLifecycle, criticReports, releasedRoundsPath, dispatchProjectionPath, gateChangesRecordPath, auditRequestPath, miniLowRiskSkip, stages }) {
  stages.push("sbom");
  ensureSbomFilesPresent({ root, sbom });
  if (!miniLowRiskSkip) {
    stages.push("audit-request");
    const scopedFeature = featureId ?? (/^specs\/([^/]+)\/lifecycle\.json$/u.exec(String(manifest ?? ""))?.[1] ?? null);
    writeRepoJson(root, auditRequestPath, { schema: "pipeline.feature-close-audit-request.v1", manifestPath: manifest, coreVersion, packs: ["pipeline-core-baseline"], criticVerifyLifecycleId: criticVerifyLifecycle, evidence: { criticReports, ...(releasedRoundsPath === null ? {} : { releasedRoundsPath }), ...(dispatchProjectionPath === null ? {} : { dispatchProjectionPath }), sbomRecordPath: sbom.recordPath, ...(gateChangesRecordPath === null ? {} : { gateChangesRecordPath }), securityRecordPath: SECURITY_RECORD_PATH, ...binderEvidenceOf(root, { featureId: scopedFeature, runner }) } });
  }
}

/** C87-W2 (AC-264): reuse bound startedNote and openChecks from the sibling request when --acceptance-proof is passed after compaction without explicit overrides. */
export function reuseSignedAcceptanceInputs({ root, acceptanceProof = null, startedNote = null, openChecks = null, head = null, headTree = null, dismissals = [] } = {}) {
  const callerChecks = Array.isArray(openChecks) ? openChecks : [];
  if (typeof acceptanceProof !== "string" || !/^scratch\/acceptance(?:-push)?-proof-[a-f0-9]{16}\.json$/u.test(acceptanceProof)
    || startedNote !== null || callerChecks.length > 0 || typeof head !== "string" || typeof headTree !== "string") {
    return { reused: false, startedNote, openChecks };
  }
  const request = readJsonFile(root, acceptanceProof.replace(/proof/u, "request"));
  if (request === null || typeof request !== "object" || Array.isArray(request)) return { reused: false, startedNote, openChecks };
  const isMerged = request.schema === MERGED_ACCEPTANCE_REQUEST_SCHEMA;
  if (!isMerged && request.schema !== FEATURE_ACCEPTANCE_REQUEST_SCHEMA) return { reused: false, startedNote, openChecks };
  const recordedChecks = isMerged ? request.subject?.acceptance?.openChecks : request.openChecks;
  const recordedNote = isMerged ? (request.subject?.acceptance?.startedNote ?? null) : (request.startedNote ?? null);
  if (request.candidate?.commit !== head || request.candidate?.tree !== headTree
    || !Array.isArray(recordedChecks) || recordedChecks.length === 0 || recordedChecks.some((check) => typeof check !== "string")
    || (recordedNote !== null && !isValidAcceptanceNote(recordedNote))) {
    return { reused: false, startedNote, openChecks };
  }
  const currentDismissals = Array.isArray(dismissals) ? dismissals : [];
  if (!currentDismissals.every((line) => recordedChecks.includes(line))) return { reused: false, startedNote, openChecks };
  return { reused: true, startedNote: recordedNote, openChecks: recordedChecks };
}

/** C87-W2 (AC-264): generic product-agnostic numbered checklist for open manual checks at acceptance stops. */
export function openCheckChecklistOf(checks) {
  if (!Array.isArray(checks) || checks.length === 0) return {};
  return {
    openCheckChecklist: checks.map((check, index) => `${index + 1}. ${String(check)}`),
    openCheckChecklistHint: "PO may confirm or note each numbered item above (recorded via --po-test-note \"<summary>\").",
  };
}

/**
 * C55 (ADR hygiene): advisory-only check at local feature close. When `docs/adr/` exists in the
 * repository (seeded by onboarding) but holds zero numbered ADR files (`NNNN-*.md`), return a
 * non-blocking notice so missing architectural decision records are surfaced visibly instead of
 * passing silently. Returns null when `docs/adr/` is absent or holds at least one numbered ADR.
 */
export function detectMissingProjectAdrs(root) {
  const adrDir = resolve(root, "docs/adr");
  if (!existsSync(adrDir)) return null;
  let entries;
  try {
    if (!lstatSync(adrDir).isDirectory()) return null;
    entries = readdirSync(adrDir);
  } catch { return null; }
  if (entries.some((name) => /^\d{4}-.+\.md$/u.test(name))) return null;
  return {
    code: "no-project-adrs-recorded",
    count: 0,
    notice: "No project ADRs (docs/adr/NNNN-*.md) are recorded yet; record significant architecture, persistence, security, or contract decisions with create-adr.mjs.",
  };
}

/**
 * C71 A (W15, closest accepted criterion AC-264): the ADR drafts (docs/adr/draft-<slug>.md) that have no accepted ADR record, listed by path as an open check of the close result. A draft that was
 * materialized (an accepted or superseded NNNN-<slug> record exists) or discarded with a recorded reason is not open; a bound or an unbound draft is. Never refuses the close: null when nothing is open
 * or docs/adr cannot be read.
 */
export function detectOpenAdrDrafts(root) {
  let drafts;
  try { drafts = inspectAdrDraftBindings({ rootDir: root }).filter((entry) => entry.state !== "materialized" && entry.state !== "discarded"); } catch { return null; }
  if (drafts.length === 0) return null;
  const listed = drafts.map(({ path, state }) => ({ path, state }));
  return { status: "listed", count: listed.length, drafts: listed, notice: `Open check: ${listed.length === 1 ? "an ADR draft has" : `${listed.length} ADR drafts have`} no accepted ADR record (${listed.map((entry) => entry.path).join(", ")}). Nothing is refused; materialize each (bind-adr-proposals.mjs, then the design approval and materialize-architecture) or discard it with create-adr.mjs --discard --reason.` };
}

/**
 * C72 W2-CL (B29, closest accepted criterion AC-264): the drafts the PO CHOSE an option for (a `prospective-chat-selection-<slug>.json` of schema pipeline.architecture-prospective-chat-selection.v1 with decision
 * `selected` in a feature directory below specs/) that are still drafts (no accepted record, not discarded). The close refuses these (a chosen decision stays unrecorded otherwise); an unchosen draft stays a listing.
 */
export function chosenUnmaterializedAdrDrafts(root) {
  let drafts;
  try { drafts = inspectAdrDraftBindings({ rootDir: root }).filter((entry) => entry.state !== "materialized" && entry.state !== "discarded"); } catch { return []; }
  if (drafts.length === 0) return [];
  const chosen = new Set();
  try {
    for (const feature of readdirSync(resolve(root, "specs"))) {
      let names; try { names = readdirSync(resolve(root, "specs", feature)); } catch { continue; }
      for (const name of names) {
        const slug = /^prospective-chat-selection-(.+)\.json$/u.exec(name)?.[1]; if (slug === undefined) continue;
        let value; try { value = JSON.parse(readFileSync(resolve(root, "specs", feature, name), "utf8")); } catch { continue; }
        if (value?.schema === "pipeline.architecture-prospective-chat-selection.v1" && value.decision === "selected" && value.id === `draft-${slug}`) chosen.add(slug);
      }
    }
  } catch { return []; }
  return drafts.filter((entry) => chosen.has(entry.slug)).map(({ slug, path, state }) => ({ slug, path, state }));
}

// C72 W2-CL (C47): the close's telemetry input is the project's telemetry ledger (telemetry/costs.md); when it is absent the digest is the marked empty one and the result says why and which command fills it.
export function telemetryInputFacts(root) {
  try { return { empty: false, sha256: sha256Hex(readFileSync(resolve(root, "telemetry/costs.md"))), reason: null }; } catch { /* absent */ }
  return { empty: true, sha256: EMPTY_SHA256, reason: "telemetry/costs.md does not exist, so the close hashed no telemetry ledger: run node <plugin-root>/scripts/usage-ledger.mjs <transcripts-root> --latest --row and append the row to telemetry/costs.md, then the next close hashes it." };
}

/**
 * C74 W4b (C47): the run's usage-ledger facts for the close result, read through the ledger's exported core (`runSummaryOfAudit`, no subprocess): the sessions of this project, their tool calls, refusals, tokens and
 * active time, and whether the audit read all of them. `null` when the ledger is not readable here or holds no session: the stated reason of `telemetryInputFacts` then stays the whole answer.
 */
export function telemetryRunFacts(root, { audit = auditRunnerTranscripts, env = process.env } = {}) {
  const read = runSummaryOfAudit(audit, { rootDir: root, env }, AUDIT_LIST_CAP);
  if (read.status !== "available" || read.run.sessionsRead === 0) return null;
  // C75 AG: the same counting rule as `usage-ledger --run` and `--timeline` (named here), a guard refusal and a script stop apart, never one unlabelled refusal sum.
  const { runner, total, completeness, incompleteReasons, countingRule } = read.run;
  return { runner, countingRule, sessions: total.sessions, toolCalls: total.toolCalls, guardRefusals: total.guardRefusals, scriptStops: total.scriptStops, tokens: total.tokens, activeMs: total.activeMs, completeness, ...(incompleteReasons.length === 0 ? {} : { incompleteReasons }) };
}

/**
 * C71 A (W7): the outputs of an earlier call of the close that a reader reads (the Critic exports and released-rounds record under the feature's critic/ directory, gate-changes.json) are untracked
 * leftovers when the call stopped after writing them. The leftover rollback keeps their bytes and puts them back once the candidate Verify has run; it never deletes what the audit request, the bundle and the one
 * close commit read. `isCloseHeldOutput` names them; `holdOutputs` reads, `putBackOutputs` writes the same bytes again.
 */
// C73 S5a: the Pipeline's own transient run files (a proof-wait stop marker, an earlier Verify result; lib/finish-feature-close-messages.mjs names them once) are held and given back the same way, so they never count as foreign dirt.
const isFeatureBrowserReport = (path, evidenceDir) => typeof path === "string" && !path.includes("..") && path.startsWith(`${evidenceDir}/`) && BROWSER_REPORT_RE.test(path.slice(evidenceDir.length + 1)) && /\.(?:md|json|txt)$/iu.test(path);
export const isCloseHeldOutput = (path, evidenceDir) => path === `${evidenceDir}/gate-changes.json` || path.startsWith(`${evidenceDir}/critic/`) || isFeatureBrowserReport(path, evidenceDir) || isPipelineTransientRunFile(path);
export const holdOutputs = (root, paths) => paths.map((path) => ({ path, bytes: readFileSync(resolve(root, path)) }));
export function putBackOutputs(root, held) { for (const { path, bytes } of held) { mkdirSync(dirname(resolve(root, path)), { recursive: true }); writeFileSync(resolve(root, path), bytes); } }
// W5: the Verify security record (the v2 envelope the security completeness gate reads, and its verdict) the audit request names for the bundle.
// C72 W1-F1 (B20/B23): the read-only lockfile warning of the close. A fault in reading never blocks: no repository, no git, no manifest all mean no warning. It runs its own git reads (never the close's injected runner), so the close's stage calls stay exactly what they were.
export function ignoredLockfileWarningsOf(rootDir) {
  try {
    const root = realpathSync(resolve(rootDir));
    const git = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false });
    const tracked = git(["ls-files", "-z"]);
    if (tracked?.status !== 0) return [];
    const read = (path) => { try { return readFileSync(resolve(root, path), "utf8"); } catch { return null; } };
    return ignoredLockfileWarnings({ tracked: String(tracked.stdout ?? "").split("\0").filter((path) => path !== ""), read, isIgnored: (path) => git(["check-ignore", "-q", "--", path])?.status === 0 });
  } catch { return []; }
}

function featurePacketSet(root, featureId) {
  const packets = new Set();
  try { for (const n of readdirSync(resolve(root, `specs/${featureId}/evidence/critic`))) if (/^[a-f0-9]{32}$/u.test(n)) packets.add(n); } catch {}
  try { for (const m of readFileSync(resolve(root, `specs/${featureId}/lifecycle.json`), "utf8").matchAll(/\/critic\/([a-f0-9]{32})(?:\/|"|$)/gu)) packets.add(m[1]); } catch {}
  return packets;
}
function featureCommitSet(root, featureId, runner) {
  if (typeof runner !== "function") return null;
  const git = (args) => runner("git", args);
  const range = featureRangeBase({ rootDir: root, featureId, runGit: git });
  if (range.status !== "found") return new Set();
  const headOut = git(["rev-parse", "HEAD"]); const head = headOut?.status === 0 ? String(headOut.stdout ?? "").trim() : null;
  const prior = /^[a-f0-9]{40}$/u.test(head ?? "") ? resolvePriorClosedLowerBound({ root, featureId, featureBase: head, gitRead: git }) : null;
  let lower = range.base;
  if (prior !== null && (range.base === null || git(["merge-base", "--is-ancestor", range.base, prior])?.status === 0)) lower = prior;
  const rev = git(["rev-list", lower === null ? "HEAD" : `${lower}..HEAD`]);
  return rev?.status === 0 ? new Set(String(rev.stdout ?? "").split(/\r?\n/u).map((s) => s.trim()).filter(Boolean)) : new Set();
}
function addendumBelongsToFeature(root, relPath, featureId, packetSet, commitSet, hasPrior) {
  let parsed = null; try { parsed = JSON.parse(readFileSync(resolve(root, relPath), "utf8")); } catch { return false; }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  if (typeof parsed.featureId === "string" && parsed.featureId !== "") return parsed.featureId === featureId;
  const pkt = typeof parsed.criticPacketId === "string" && /^[a-f0-9]{32}$/u.test(parsed.criticPacketId) ? parsed.criticPacketId : null;
  if (pkt !== null && packetSet.has(pkt)) return true;
  if (pkt !== null && packetSet.size > 0) return false;
  const commit = typeof parsed.candidateCommit === "string" && /^[a-f0-9]{40}$/u.test(parsed.candidateCommit) ? parsed.candidateCommit : null;
  if (commit !== null && commitSet !== null) return commitSet.has(commit);
  return pkt === null && commit === null && !hasPrior;
}
// C72 W1-F1 (B28): the records that bind the acceptance (Critic addenda scoped to featureId when given, push-side Verify, mirrored approvals).
export function binderEvidenceOf(root, opts = {}) {
  let addenda = (() => { try { return readdirSync(resolve(root, "evidence")).filter((name) => /^dispatch-critic-addendum-[A-Za-z0-9._-]+\.json$/u.test(name)).sort().map((name) => `evidence/${name}`); } catch { return []; } })();
  if (typeof opts?.featureId === "string" && opts.featureId !== "" && addenda.length > 0) {
    const packets = featurePacketSet(root, opts.featureId); const commits = featureCommitSet(root, opts.featureId, opts.runner ?? null);
    let hasPrior = false; try { const st = readFeatureState(root); hasPrior = Array.isArray(st?.closedFeatures) && st.closedFeatures.some((e) => e?.id !== opts.featureId); } catch {}
    addenda = addenda.filter((relPath) => addendumBelongsToFeature(root, relPath, opts.featureId, packets, commits, hasPrior));
  }
  const verifyLatest = (() => { try { return lstatSync(resolve(root, "evidence/verify-latest.json")).isFile(); } catch { return false; } })();
  const approvals = durableApprovalReferences(root);
  return { ...(addenda.length === 0 ? {} : { criticAddendumPaths: addenda }), ...(verifyLatest ? { verifyLatestPath: "evidence/verify-latest.json" } : {}), ...(approvals.length === 0 ? {} : { approvalRecordPaths: approvals }) };
}

/**
 * C75 AJ (follow-up of AD): the report-only open items of the audit bundle's build receipt (the README's test-first gaps), kept privately beside the feature-close receipt by the executor.
 * `null` when there are none or they cannot be read; `{ items, notice }` otherwise. An open item, never a gate: nothing here can refuse or stop the close.
 */
export function bundleOpenItemsOf({ root, lifecycleId }) {
  try {
    if (typeof lifecycleId !== "string" || !/^[A-Za-z0-9._-]{1,100}$/u.test(lifecycleId)) return null;
    const git = spawnSync("git", ["-C", root, "rev-parse", "--git-common-dir"], { encoding: "utf8", timeout: 10000 });
    if (git.status !== 0) return null;
    const items = readKeptOpenItems(join(publicationClosePaths(realpathSync(resolve(root, String(git.stdout).trim())), lifecycleId).directory, "evidence"));
    return items.length === 0 ? null : { items, notice: `Open audit bundle items (report-only, nothing is refused): ${items.join("; ")}.` };
  } catch { return null; }
}

// C72 W1-F1 (C36): the default stdout of `--one-shot` is compact: every key a caller reads stays (status, stop, next, commit.paths and message, stages, lifecycle ids, pushEvidence, followUp, message), the report parts that only a
// reader of details needs move to ONE details file, and the commit steps (which repeat every path of commit.paths twice) are printed once, on stderr, where the close already prints them. `--full-output` restores the whole object on stdout.
export const ONE_SHOT_DETAILS_PATH = "scratch/finish-feature-details.json";
const COMPACT_MOVED_KEYS = Object.freeze(["closeStatus", "securityScope", "commits", "dispatchCheckCoverage", "adrCoverage", "adrDrafts", "stageZeroWithoutTest", "testFirstOpen"]);
export function compactOneShotResult(result) {
  const moved = COMPACT_MOVED_KEYS.filter((key) => Object.hasOwn(result, key));
  const out = Object.fromEntries(Object.entries(result).filter(([key]) => !moved.includes(key)));
  const steps = out.commit?.steps;
  if (Array.isArray(steps) && steps.length > 0 && (["commit-required", "declined"].includes(out.status) || (out.status === "stopped" && String(out.stop?.repair ?? "").includes(steps[0])))) {
    const { steps: printed, ...rest } = out.commit; out.commit = { ...rest, stepCount: printed.length, stepsOn: "stderr" };
  }
  // C72 W2-CL (C36): the repair of a stop is printed on stderr by the CLI, and the whole result is in the details file: stdout carries it no third time (a path list in it was printed three times).
  if (out.status === "stopped" && typeof out.stop?.repair === "string") { const { repair: _repair, ...stop } = out.stop; out.stop = { ...stop, repairOn: "stderr" }; }
  // C73 S3-A (Claude greenfield 2026-11-30, measured: the first stdout of the acceptance stop was 10 KB long and the host cut it after poCommand, so awaitSignature.poNow, three keys further down, never reached the agent, which then
  // dug in the details file): the sentence the agent hands the PO is a top-level key right after `stop`, and its two copies inside awaitSignature (poNow, signAndWaitPair) stay in the details file only.
  let shaped = out;
  const hasPoNow = typeof out.awaitSignature?.poNow === "string";
  const hasTestList = Object.hasOwn(out, "testList") && out.testList !== undefined;
  const hasSigPurpose = Object.hasOwn(out, "signaturePurpose") && out.signaturePurpose !== undefined;
  if (hasPoNow || hasTestList || hasSigPurpose) {
    const hoisted = [];
    let entries = Object.entries(out).filter(([key]) => key !== "testList" && key !== "signaturePurpose");
    if (hasPoNow) {
      const { poNow, signAndWaitPair: _pair, ...awaitRest } = out.awaitSignature;
      entries = entries.map(([key, value]) => [key, key === "awaitSignature" ? { ...awaitRest, poNowOn: "the top-level poNow key" } : value]);
      hoisted.push(["poNow", poNow]);
    }
    if (hasTestList) hoisted.push(["testList", out.testList]);
    if (hasSigPurpose) hoisted.push(["signaturePurpose", out.signaturePurpose]);
    entries.splice(Math.max(0, entries.findIndex(([key]) => key === "stop")) + 1, 0, ...hoisted);
    shaped = Object.fromEntries(entries);
  }
  return { ...shaped, details: ONE_SHOT_DETAILS_PATH, ...(moved.length === 0 ? {} : { detailsHold: moved }) };
}

// C73 S3-A: the triage stop comes before the acceptance is offered, and the receipts commit moves the candidate, so the acceptance (and its signing command) can only be printed by the next run. The stop names it now, so one run shows every prerequisite the close can know.
export function unmetPrerequisitesAfterTriage(signatureMode) {
  return Object.freeze([
    Object.freeze({ code: "ONESHOT-SECURITY-TRIAGE-PENDING", what: "record a triage receipt for each open finding and commit only project/security-triage-receipts.json" }),
    Object.freeze(signatureMode
      ? { code: "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", what: "the PO's signature on the acceptance request of the NEW candidate: the receipts commit moves the candidate, so the next run prints that request, its signing command and the poNow sentence" }
      : { code: "ONESHOT-ACCEPTANCE-REQUIRED", what: "the human's answer to the acceptance question for the NEW candidate, asked by the next run" }),
  ]);
}
/** The object the CLI prints: the whole result when asked (or when the details file cannot be written, so nothing is ever lost), otherwise the compact one after the full result is written to the details file. */
export function oneShotStdout(root, result, fullOutput) {
  if (fullOutput) return result;
  try { writeRepoJson(root, ONE_SHOT_DETAILS_PATH, result); return compactOneShotResult(result); } catch { return result; }
}

export const SECURITY_RECORD_PATH = "evidence/security-latest.v2.json";
export const SECURITY_RECORD_FILES = Object.freeze([SECURITY_RECORD_PATH, "evidence/security-latest.v2.verdict.json"]);

/**
 * `--stage` (C28c, PO decision 2026-11-11), the last argument of `--one-shot`: when the result names the commit the close needs (status commit-required, or the commit-pending stop),
 * stage exactly `commit.paths` with the add form its own first step prescribes (`git add -f --` when it says so), and report them in `staged`. It never commits: the commit
 * stays the caller's one step (the pre-commit hook admits exactly these bytes), and nothing else in the tree is staged. A path that cannot be staged stops the staging and is named.
 */
export function stageOneShotCommit(root, result) {
  const paths = result?.commit?.paths;
  if (!Array.isArray(paths) || paths.length === 0 || (result.status !== "commit-required" && result.stop?.code !== "ONESHOT-COMMIT-PENDING")) return result;
  const force = typeof result.commit.steps?.[0] === "string" && result.commit.steps[0].startsWith("git add -f --");
  const staged = [];
  for (const path of paths) {
    if (typeof path !== "string" || path === "" || isAbsolute(path) || path.split("/").includes("..")) return { ...result, staged, stageRefused: String(path) };
    const added = spawnSync("git", ["-C", root, "add", ...(force ? ["-f"] : []), "--", path], { encoding: "utf8", shell: false, timeout: 10000 });
    if (added.status !== 0) return { ...result, staged, stageRefused: path };
    staged.push(path);
  }
  return { ...result, staged };
}

// Candidate 29 (Codex greenfield run 3, T1): `--one-shot` (and `--stage`) had to be the first (last) argument; the same
// flags in another order ended in FINISH-USAGE. No flag value may start with `--`, so neither word can be a value: each
// is taken from any position, at most once, and the remaining words are the flag/value pairs as before.
export function splitOneShotArgv(argv) {
  const count = (word) => argv.filter((entry) => entry === word).length;
  if (count("--one-shot") !== 1) return null;
  if (count("--stage") > 1) fail("FINISH-USAGE", "--stage may be given at most once");
  if (count("--waive-mini-critic") > 1) fail("FINISH-USAGE", "--waive-mini-critic may be given at most once");
  if (count("--no-auto-commit") > 1) fail("FINISH-USAGE", "--no-auto-commit may be given at most once");
  return { stage: count("--stage") === 1, waiveMiniCritic: count("--waive-mini-critic") === 1, noAutoCommit: count("--no-auto-commit") === 1, rest: argv.filter((entry) => !["--one-shot", "--stage", "--waive-mini-critic", "--no-auto-commit"].includes(entry)) };
}

export function parseOneShot(argvWithStage) {
  const split = splitOneShotArgv(["--one-shot", ...argvWithStage.filter((entry) => entry !== "--one-shot")]);
  const { stage, waiveMiniCritic, noAutoCommit, rest: argv } = split;
  const allowed = ["--root", "--by", "--architecture-impact", "--critic-packet-id", "--resume-lifecycle-id", "--human-acceptance", "--human-decline", "--open-checks", "--open-check", "--sbom-override-proof", "--acceptance-proof", "--started-note", "--po-test-note", "--push-destination", "--push-remote"]; const value = {}; const openCheck = [];
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]; const next = argv[i + 1];
    if (flag === "--open-check" && typeof next === "string" && !next.startsWith("--")) { openCheck.push(next); continue; } // C72 W2-CL (C56): repeatable; a semicolon stays inside the one check
    if (!allowed.includes(flag) || next === undefined || next.startsWith("--") || Object.hasOwn(value, flag)) fail("FINISH-USAGE", "Usage: finish-feature.mjs --one-shot --by <name> --architecture-impact <architecture-conforms|architecture-decision-added|architecture-decision-superseded|architecture-summary-updated|no-architecture-impact> [--root <repo>] [--critic-packet-id <32-hex>] [--waive-mini-critic] [--resume-lifecycle-id <id>] [--open-check \"<check>\" ...] [--human-acceptance \"<exactly the fixed yes form>\" | --human-decline \"<the human's literal answer>\"] [--sbom-override-proof scratch/sbom-override-proof-<16 hex>.json] [--acceptance-proof scratch/acceptance-proof-<16 hex>.json] [--started-note \"<one line: how you really started the result>\"] [--po-test-note \"<one line: PO manual test confirmation>\"] [--push-destination <ref>] [--push-remote <name>] [--no-auto-commit] [--stage] (the first call runs the candidate Verify and, only when it passed, stops once with the acceptance question for the human; a SBOM finding that blocks the close is named with its repair, and only the PO's signed override, written by the signing command next to the request the stop prints, passes it; in signature mode, the default unless a committed gates.human_approval (or, without it, gates.push_approval) says chat, the acceptance is the PO's signature too: the stop ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED prints the request and the one signing command, and the rerun carries --acceptance-proof; --no-auto-commit stops at commit-required instead of auto-committing close outputs; --stage, last, stages exactly the paths of the commit the result asks for and never commits)");
    value[flag] = next;
  }
  const pushDestination = value["--push-destination"] === undefined ? null : normalizePushDestination(value["--push-destination"]);
  if (value["--push-destination"] !== undefined && pushDestination === null) fail("FINISH-USAGE", "--push-destination must be a valid branch name or refs/heads/<branch> ref.");
  const pushRemote = value["--push-remote"] === undefined ? null : validatePushRemote(value["--push-remote"]);
  if (value["--push-remote"] !== undefined && pushRemote === null) fail("FINISH-USAGE", "--push-remote must be a valid git remote name.");
  if (openCheck.length > 0 && value["--open-checks"] !== undefined) fail("FINISH-USAGE", "--open-check (repeatable, one check each) and the older --open-checks \"<check; check>\" are exclusive: use --open-check for every check.");
  if (value["--open-checks"] !== undefined) process.stderr.write("finish-feature --one-shot: warning: --open-checks \"<check; check>\" is deprecated and splits every check at a semicolon; give each check as its own --open-check \"<check>\".\n");
  return { rootDir: value["--root"] ?? process.cwd(), by: value["--by"], architectureImpact: value["--architecture-impact"], criticPacketId: value["--critic-packet-id"] ?? null, resumeLifecycleId: value["--resume-lifecycle-id"] ?? null, humanAcceptance: value["--human-acceptance"] ?? null, humanDecline: value["--human-decline"] ?? null, openChecks: openCheck.length > 0 ? openCheck : value["--open-checks"] === undefined ? null : value["--open-checks"].split(";"), sbomOverrideProof: value["--sbom-override-proof"] ?? null, acceptanceProof: value["--acceptance-proof"] ?? null, startedNote: value["--started-note"] ?? null, poTestNote: value["--po-test-note"] ?? null, pushDestination, pushRemote, stage, waiveMiniCritic, autoCommit: !stage && !noAutoCommit };
}

export function parse(argv) {
  const value = {}; let waiveMiniCritic = false;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--waive-mini-critic") { if (waiveMiniCritic) fail("FINISH-USAGE", "--waive-mini-critic may be given at most once"); waiveMiniCritic = true; continue; }
    const next = argv[i + 1]; i += 1;
    if (!["--root", "--by", "--architecture-impact", "--audit-request", "--critic-verify-lifecycle", "--continuity-close-request", "--resume-lifecycle-id"].includes(flag) || next === undefined || next.startsWith("--") || Object.hasOwn(value, flag)) fail("FINISH-USAGE", "Usage: finish-feature.mjs --one-shot --by <name> --architecture-impact <architecture-conforms|architecture-decision-added|architecture-decision-superseded|architecture-summary-updated|no-architecture-impact> [--root <repo>] [--critic-packet-id <32-hex>] [--waive-mini-critic] [--resume-lifecycle-id <id>] (the normal close on every runner; it collects the evidence itself). With every input already at hand: finish-feature.mjs --root <repo> --by <name> --architecture-impact <architecture-conforms|architecture-decision-added|architecture-decision-superseded|architecture-summary-updated|no-architecture-impact> --audit-request <repo-relative-json> --critic-verify-lifecycle <receipt-id> [--continuity-close-request <repo-relative-json>] [--waive-mini-critic] [--resume-lifecycle-id <id>]");
    value[flag] = next;
  }
  return { rootDir: value["--root"] ?? process.cwd(), by: value["--by"], architectureImpact: value["--architecture-impact"], auditRequest: value["--audit-request"] ?? null, criticVerifyLifecycle: value["--critic-verify-lifecycle"] ?? null, continuityCloseRequest: value["--continuity-close-request"] ?? null, resumeLifecycleId: value["--resume-lifecycle-id"] ?? null, waiveMiniCritic };
}

/**
 * C73 G13 (AG4, AGY greenfield 2026-11-30): a stop BEFORE the acceptance is asked leaves no uncommitted tracked change of the close's own writing. The candidate Verify stages move the package manifest to `completed`; a stop
 * after them (the pending triage, a refused register or package move) and the typed overflow stop of a rerun (it comes before the rerun's own discard of an earlier call's leftovers) used to leave
 * that tracked change behind, and the next native Goldfish dispatch refused it as uncommitted. The tracked own outputs are restored to the committed bytes, and only when EVERY tracked dirty path is one of them (a
 * person's tracked change in the tree means the stop cannot tell what is whose, so nothing is touched). Untracked evidence stays: the scan evidence is what a `fixed` receipt is recorded against, and untracked
 * files never block a dispatch. The stops that ask for the acceptance (the question, the signature request and its refusals) keep their evidence on purpose: the rerun with the answer or the proof reuses it.
 */
const STOP_RESTORES = new Set(["security-triage", "register-verify-evidence", "critic-verify-lifecycle", "critic-standing", "critic-acknowledgement", "gate-changes"]);
export function restoreBeforeAcceptanceStop({ runner, featureId, stage, code }) {
  if (!STOP_RESTORES.has(stage) && !String(stage).startsWith("feature-package-") && code !== "ONESHOT-TRIAGE-RECEIPTS-OVERFLOW") return [];
  const own = new Set([`specs/${featureId}/lifecycle.json`, `specs/${featureId}/evidence/verify-candidate.json`, `specs/${featureId}/evidence/audit-request.json`, `specs/${featureId}/evidence/close-request.json`]);
  const status = runner("git", ["status", "--porcelain=v1", "--untracked-files=no"]);
  if (status?.status !== 0) return [];
  const dirty = String(status.stdout ?? "").split("\n").filter((line) => line !== "").map((line) => line.slice(3));
  if (dirty.length === 0 || !dirty.every((path) => own.has(path))) return [];
  for (const path of dirty) runner("git", ["checkout", "--", path]);
  return dirty;
}

// C32 (Codex greenfield report): a lone --help prints the usage and exits zero, like the other scripts of the close.
export const FINISH_HELP = "Usage: finish-feature.mjs --one-shot --by <name> --architecture-impact <architecture-conforms|architecture-decision-added|architecture-decision-superseded|architecture-summary-updated|no-architecture-impact> [--root <repo>] [--critic-packet-id <32-hex>] [--waive-mini-critic] [--resume-lifecycle-id <id>] [--open-check \"<check>\" ...] [--human-acceptance \"<the fixed yes form>\" | --human-decline \"<the human's literal answer>\"] [--sbom-override-proof scratch/sbom-override-proof-<16 hex>.json] [--acceptance-proof scratch/acceptance-proof-<16 hex>.json] [--started-note \"<one line: how you really started the result>\"] [--po-test-note \"<one line: PO manual test confirmation>\"] [--push-destination <ref>] [--push-remote <name>] [--no-auto-commit] [--stage] [--full-output]\n       finish-feature.mjs --root <repo> --by <name> --architecture-impact <architecture-conforms|architecture-decision-added|architecture-decision-superseded|architecture-summary-updated|no-architecture-impact> --audit-request <repo-relative-json> --critic-verify-lifecycle <receipt-id> [--continuity-close-request <repo-relative-json>] [--waive-mini-critic] [--resume-lifecycle-id <id>]\nThe first form is the normal close on every runner: it collects the evidence itself and stops with the next step; the second takes every input already at hand. Each prints one JSON object on stdout; a stop prints its repair on stderr and exits 2. The first form prints a compact object (the report parts a reader of details needs are in scratch/finish-feature-details.json, named by its details key); --full-output prints the whole object.";

/** GF16-16 (ADR-0128 Decision 6): blocks feature/epic close with CLOSE-README-SKELETON when AGENTS.md asks for a current README and README.md still holds onboarding placeholders. */
export function readmeSkeletonCloseGate({ root, state, rerun }) {
  const profile = state?.planSubmission?.profile ?? state?.selectedProfile ?? state?.activeFeature?.profile ?? null;
  if (profile !== "feature" && profile !== "epic") return null;
  let agentsText = null;
  try { agentsText = readFileSync(resolve(root, "AGENTS.md"), "utf8"); } catch { agentsText = null; }
  if (typeof agentsText !== "string" || !/README\.md/u.test(agentsText) || !/\b(?:current|how to start|how to test)\b/iu.test(agentsText)) return null;
  const open = readmeSkeletonOpen({ exists: (path) => existsSync(resolve(root, path)), readBytes: (path) => readFileSync(resolve(root, path)) });
  if (!open) return null;
  return {
    stage: "readme-gate",
    code: "CLOSE-README-SKELETON",
    reason: `README.md still carries onboarding placeholder text while AGENTS.md asks to keep README.md current for this ${profile} close (required sections: How to start, How to test).`,
    repair: `fill the required sections of README.md (How to start, How to test) via a bounded update (for a Goldfish slice, bind a test file or command:<verifyImpact-id> rather than check: "document:README.md" unless a documentation-only module exists), commit README.md, and rerun the identical command: ${rerun}`,
  };
}

/** GF16-3 (ADR-0128 Decision 5): auto-reconciles agent-runnable FPR-MANIFEST-CONFLICT once; refuses when PO signature is required. */
export function autoReconcileManifestConflict({ runner, root, registerOut, manifestPath, stateWriter = STATE_WRITER }) {
  if (!registerOut || registerOut.status === 0) return false;
  let parsed = null;
  try { parsed = JSON.parse(String(registerOut.stdout ?? "")); } catch { parsed = null; }
  const code = parsed?.code ?? (/FPR-MANIFEST-CONFLICT/u.test(String(registerOut.stderr ?? "")) ? "FPR-MANIFEST-CONFLICT" : null);
  if (code !== "FPR-MANIFEST-CONFLICT") return false;
  const detail = `${parsed?.reason ?? ""} ${registerOut.stderr ?? ""} ${registerOut.stdout ?? ""}`;
  const targetManifest = typeof parsed?.manifestPath === "string" ? parsed.manifestPath : manifestPath;
  if (/\bneeds the PO's own signature\b|\brequiresPoApproval\b|"signatureCommand"/iu.test(detail) && !/requiredAuthority["']?\s*[:=]\s*["']?agent/iu.test(detail)) {
    return false;
  }
  if (/feature-package-rebind-mutable/u.test(detail)) {
    return runner(process.execPath, [stateWriter, "feature-package-rebind-mutable", "--root", root, "--manifest", targetManifest])?.status === 0;
  }
  if (/continuity-result-bootstrap-plan|feature-package-reconcile/u.test(detail)) {
    const planOut = runner(process.execPath, [stateWriter, "continuity-result-bootstrap-plan"]);
    let plan = null; try { plan = planOut?.status === 0 ? JSON.parse(String(planOut.stdout ?? "")) : null; } catch { plan = null; }
    const cmd = plan?.reconcileCommand;
    const isAgent = plan?.preview?.requiredAuthority === "agent" || (Array.isArray(cmd?.requiredInputs) && cmd.requiredInputs.length === 0 && !plan?.signatureCommand);
    if (!isAgent || !Array.isArray(cmd?.argv)) return false;
    return runner(cmd.executable ?? process.execPath, cmd.argv)?.status === 0;
  }
  return false;
}

const isSelfProducedUntrackedVerifyArtifact = (path, featureId) => isPipelineTransientRunFile(path) || path.startsWith("evidence/") || (typeof featureId === "string" && path.startsWith(`specs/${featureId}/evidence/`));

/** GF16-3 (ADR-0128 Decision 5): removes stale untracked self-produced artifacts on dirty Verify failure and retries once; preserves foreign files and restores if retry stays dirty. */
export function runVerifyWithStaleCleanup({ runner, root, featureId, verifyArgv, isReused = false, stages = [], verifyReport = null, failedWithTransientFn = null }) {
  let verify = isReused ? { status: 0 } : runner(process.execPath, verifyArgv);
  if (!isReused && typeof failedWithTransientFn === "function" && failedWithTransientFn(verify)) {
    stages.push("verify-candidate-rerun");
    if (verifyReport) verifyReport.rerun = "WIN-AUTH-OPEN";
    verify = runner(process.execPath, verifyArgv);
  }
  if (isReused || verify?.status === 0) return verify;
  let reportedDirty = false;
  try { reportedDirty = JSON.parse(String(verify?.stdout ?? "")).status === "dirty"; } catch { reportedDirty = false; }
  if (!reportedDirty) return verify;
  const dirty = dirtyEntriesOf(runner);
  if (dirty.length === 0 || dirty.some((entry) => entry.tracked || !isSelfProducedUntrackedVerifyArtifact(entry.path, featureId))) return verify;
  const held = holdOutputs(root, dirty.map((entry) => entry.path).filter((path) => existsSync(resolve(root, path))));
  if (held.length === 0) return verify;
  for (const item of held) rmSync(resolve(root, item.path), { force: true });
  const retried = runner(process.execPath, verifyArgv);
  if (retried?.status === 0) {
    stages.push("verify-dirty-self-cleaned");
    return retried;
  }
  let stillDirty = false;
  try { stillDirty = JSON.parse(String(retried?.stdout ?? "")).status === "dirty"; } catch { stillDirty = false; }
  if (stillDirty) putBackOutputs(root, held);
  return retried;
}

export const ALSO_PENDING_ELIGIBLE_CODES = new Set([
  "ONESHOT-CRITIC-PACKET-MISSING",
  "ONESHOT-SECURITY-CAPABILITY-MISSING",
  "ONESHOT-SECURITY-TRIAGE-PENDING",
  "CLOSE-README-SKELETON",
  "ONESHOT-BROWSER-VERIFY-UNACCOUNTED",
  "ONESHOT-ARCHITECTURE-FITNESS-UNRESOLVED",
]);

/** Read-only check of concurrent one-shot close preconditions so early stops surface remaining blockers together. */
export function collectAlsoPendingCloseChecks({ root, state = null, featureId = null, runner = null, openChecks = null, browserOpen = null, planFn = null, headTree = null, excludeCode = null, criticPacketMissing = false } = {}) {
  const pending = [];
  const add = (code, what) => { if (code !== excludeCode && !pending.some((entry) => entry.code === code)) pending.push(Object.freeze({ code, what })); };
  if (criticPacketMissing === true) add("ONESHOT-CRITIC-PACKET-MISSING", "complete the Critic review or pass --critic-packet-id <packet-id>");
  const resolvedHeadTree = typeof headTree === "function" ? headTree() : headTree;
  if (typeof planFn === "function") {
    let plan = null; try { plan = planFn(root); } catch { plan = null; }
    if (plan?.active === true && Array.isArray(plan.missing) && plan.missing.length > 0) add("ONESHOT-SECURITY-CAPABILITY-MISSING", `enable or configure ${plan.missing.length} required security capability scanner(s)`);
  }
  if (typeof root === "string" && root !== "") {
    let candidateTree = null; try { candidateTree = JSON.parse(readFileSync(resolve(root, "evidence/security-latest.json"), "utf8"))?.candidate?.tree ?? null; } catch { candidateTree = null; }
    if (candidateTree !== null && resolvedHeadTree !== null && candidateTree === resolvedHeadTree) {
      try { const verdict = securityTriageVerdict({ projectDir: root }); if (verdict?.verdict === "PASS-PENDING-TRIAGE") add("ONESHOT-SECURITY-TRIAGE-PENDING", `record triage receipt(s) for ${verdict.items?.length ?? "open"} medium/high security finding(s)`); } catch {}
    }
  }
  const readmeGate = readmeSkeletonCloseGate({ root, state, rerun: "" });
  if (readmeGate !== null) add(readmeGate.code, "fill the required sections of README.md (How to start, How to test) and commit README.md");
  if (typeof featureId === "string" && featureId !== "" && typeof runner === "function") {
    const resolvedBrowserOpen = typeof browserOpen === "function" ? browserOpen() : (browserOpen ?? {});
    const browserStop = browserVerifyGapStop({ root, featureId, runner, openChecks, browserOpen: resolvedBrowserOpen, rerunCommand: "" });
    if (browserStop !== null) add(browserStop.code, "provide a browser-verifier report or declare an explicit browser/device --open-check");
  }
  if (state !== null && typeof state === "object" && typeof featureId === "string" && featureId !== "") {
    const fitnessGaps = readArchitectureFitnessGaps({ state, featureId });
    const fitnessStop = architectureFitnessCloseStop({ profile: state.planSubmission?.profile ?? null, root, specPath: state.planSubmission?.specPath ?? null, featureId, fitnessGaps, openChecks, rerunCommand: "" });
    if (fitnessStop !== null) add(fitnessStop.code, "resolve blocking architecture fitness gaps or declare --open-check");
  }
  return Object.freeze(pending);
}

/** Enriches eligible early one-shot stops with `alsoPending` and a concise repair summary while keeping `code` and `reason` unchanged. */
export function withAlsoPendingStop({ stage, code, reason, repair, extra = {} }, checkOpts = {}) {
  if (!ALSO_PENDING_ELIGIBLE_CODES.has(code)) return { stage, code, reason, repair, extra };
  const alsoPending = collectAlsoPendingCloseChecks({ ...checkOpts, excludeCode: code });
  if (alsoPending.length === 0) return { stage, code, reason, repair, extra };
  const summary = `Also pending before close completes: ${alsoPending.map((entry) => `${entry.code} (${entry.what})`).join("; ")}.`;
  return { stage, code, reason, repair: `${repair}\n${summary}`, extra: { ...extra, alsoPending } };
}

export const TELEMETRY_COSTS_SEED = [
  "# Cost telemetry",
  "",
  "| Date | Session/Block | Role | Model/Effort | Task (short) | Tokens per `/usage` | First-Pass (y/n) | Interventions needed (y/n) | Notes |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  "",
].join("\n");

/** GAP-5: resolves an earlier prior closed feature commit that is a strict ancestor of `featureBase` to catch pre-PRD product commits on follow-up features. */
export function resolvePriorClosedLowerBound({ root, featureId, featureBase, gitRead, deps = {} }) {
  if (!/^[a-f0-9]{40}$/u.test(featureBase ?? "")) return null;
  let state;
  try { state = readFeatureState(root, deps); } catch { return null; }
  const closed = Array.isArray(state?.closedFeatures) ? state.closedFeatures : [];
  const read = deps.readFileSyncFn ?? readFileSync;
  for (let index = closed.length - 1; index >= 0; index -= 1) {
    const entry = closed[index];
    const priorId = entry?.id;
    if (typeof priorId !== "string" || priorId === featureId) continue;
    const candidates = [];
    if (FEATURE.test(priorId)) {
      try { const lc = JSON.parse(read(resolve(root, `specs/${priorId}/lifecycle.json`), "utf8")); if (typeof lc?.candidate?.commit === "string") candidates.push(lc.candidate.commit); } catch { /* unreadable prior lifecycle */ }
    }
    for (const value of [entry?.forCommit, entry?.candidate?.commit, entry?.commit]) if (typeof value === "string") candidates.push(value);
    for (const commit of candidates) {
      if (!/^[a-f0-9]{40}$/u.test(commit) || commit === featureBase) continue;
      const kind = gitRead(["cat-file", "-t", commit]);
      if (kind?.status === 0 && String(kind.stdout ?? "").trim() === "commit" && gitRead(["merge-base", "--is-ancestor", commit, featureBase])?.status === 0) return commit;
    }
  }
  return null;
}

/** Create-only seed helper for `telemetry/costs.md` with its standard Markdown table header. */
export function seedTelemetryCostsHeader(root) {
  const target = resolve(root, "telemetry/costs.md");
  if (existsSync(target)) return false;
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, TELEMETRY_COSTS_SEED, { encoding: "utf8", flag: "wx" });
  return true;
}

/** C112 (AGY111-2): read-only pre-close architecture-fitness preview when rigorHistory has no fitness entry for featureId yet. */
export function previewPreCloseRigorEntries(root, state, featureId) {
  try {
    if (typeof root !== "string" || root === "" || typeof featureId !== "string" || featureId === "") return [];
    const history = Array.isArray(state?.rigorHistory) ? state.rigorHistory : [];
    if (history.some((entry) => entry?.body?.featureId === featureId && entry.body.fitnessProjection !== null && entry.body.fitnessProjection !== undefined)) return [];
    const entry = collectRigorJournalEntry({ rootDir: root, state, boundary: "pre-close", selectedProfile: state?.planSubmission?.profile ?? "feature" });
    return entry?.body?.fitnessProjection !== null && entry?.body?.fitnessProjection !== undefined ? [entry] : [];
  } catch { return []; }
}
