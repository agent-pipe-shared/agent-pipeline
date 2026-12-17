// SPDX-License-Identifier: SUL-1.0
// Read-only readback of the quality artefacts a change should have at close, plus the audit index of one change. It is NOT a gate: it never writes,
// never runs a scan, never calls the network, and a row whose signal cannot be read is "unknown", never "present". Every reader is injected.
// Rules (one sentence each):
//   security-scan         present when both evidence/security-latest.v2.json and its .verdict.json exist (the files check-close-security-completeness.mjs reads).
//   adr-decision          the typed architecture impact of the close decides: a decision-added/-superseded impact is present when docs/adr has a record and missing otherwise,
//                         any other typed impact is not-applicable, and no impact signal is unknown.
//                         Before that, every ADR path the design names (promisedAdrPaths) must exist: all there is present, any absent is missing and wins over a not-applicable impact (report-only).
//   architecture-fitness  present when the Pipeline State rigorHistory holds an observation for the feature that carries a fitness projection; missing when history is readable without one.
//   critic-report-file    present when specs/<feature>/evidence/critic/<packetId>/report.md exists for any packet (written by exportSessionCriticEvidence); missing when none does.
//                         When the receipts are readable the row names a PASSING review's report (the last in listing order) and is missing when every report records a fail.
//   handover-freshness    present when the handover file was last updated no more than HANDOVER_FRESHNESS_BOUND_MS before the last commit, missing when it is older.
//   journey-coverage      (G20-27) per user-facing criterion of specs/<feature>/spec.md: covered when it names journeys and an asserted effect, else not covered.
//                         The evidence lists every such criterion as `AC-n: covered` / `AC-n: not covered`; present when none is not covered, not-applicable
//                         when the Spec has no user-facing criterion, unknown when the Spec cannot be read.
//   risk-trace            (AC-112, report-only) per row of the Spec's closed risk table (lib/spec-risk-trace.mjs): present when every row is covered,
//                         residual-stated or not-applicable; missing, with the untraced / stale / malformed ids listed, when any row is not;
//                         not-applicable when the Spec has no such table; unknown when the Spec or a named path cannot be read.
//   readme-filled         (C32, report-only) present when README.md exists without the onboarding skeleton sentence "Not filled yet."; missing when it still carries it;
//                         not-applicable without a README; unknown when it cannot be read.
// Reader contract: exists(rel)->bool, listDir(rel)->string[] (an absent directory is []), architectureImpact()->string|null, rigorHistory()->array|null,
// handoverUpdatedMs()->number|null, headCommitMs()->number|null, readBytes(rel)->Buffer, promisedAdrPaths()->string[]|null. A reader that throws or is not supplied yields "unknown".

import { createHash } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSyncClosed } from "./sync-process.mjs";
import { SCANNER_EXCEPTIONS_PATH, closeSecurityScopeNote, elementsOfCompletedScan, formatSecurityCloseStatus, formatSecurityCoverageLine, isCriticalStakes, parseScannerExceptions } from "./security-close-status.mjs";
import { LEGACY_CALIBRATION, NEUTRAL_CALIBRATION } from "./project-authority-read.mjs";
import { inspectSpecJourneys, JOURNEY_REPAIR } from "./spec-journey-coverage.mjs";
import { inspectUserGuideDuty, userGuideOpenItem } from "./spec-user-guide-duty.mjs";
import { inspectSpecRiskTrace, RISK_TRACE_HEADER } from "./spec-risk-trace.mjs";
import { describeVerdictLabel, fitnessObservationVerdictLabel } from "./architecture-verdict-label.mjs";

export const HANDOVER_FRESHNESS_BOUND_MS = 24 * 60 * 60 * 1000;
export const QUALITY_ROW_IDS = Object.freeze(["security-scan", "adr-decision", "architecture-fitness", "critic-report-file", "handover-freshness", "journey-coverage", "risk-trace", "readme-filled"]);
export const QUALITY_READBACK_SCHEMA = "pipeline.close-quality-readback.v1";
export const AUDIT_INDEX_SCHEMA = "pipeline.close-audit-package-index.v1";

export const SECURITY_ENVELOPE_PATH = "evidence/security-latest.v2.json";
export const SECURITY_VERDICT_PATH = "evidence/security-latest.v2.verdict.json";
const SECURITY_SCAN_PATH = "evidence/security-latest.json";
const ADR_DIR = "docs/adr";
const DECISION_IMPACTS = new Set(["architecture-decision-added", "architecture-decision-superseded"]);
const NO_DECISION_IMPACTS = new Set(["architecture-conforms", "architecture-summary-updated", "no-architecture-impact"]);

const row = (id, status, evidence = null, remedy = null) => ({ id, status, evidence, remedy });
const unknown = (id, remedy = null) => row(id, "unknown", null, remedy);
const call = (fn, ...args) => {
  if (typeof fn !== "function") return { ok: false };
  try { return { ok: true, value: fn(...args) }; } catch { return { ok: false }; }
};

function securityRow(readers) {
  const id = "security-scan";
  const remedy = "node <plugin-root>/scripts/security-scan.mjs";
  const envelope = call(readers.exists, SECURITY_ENVELOPE_PATH);
  const verdict = call(readers.exists, SECURITY_VERDICT_PATH);
  if (!envelope.ok || !verdict.ok) return unknown(id, remedy);
  if (envelope.value !== true || verdict.value !== true) return row(id, "missing", null, remedy);
  // G20-25: "present" only says the evidence files exist, never that every scanner ran. When the scan result is readable the evidence
  // text carries the four-state reading of each element (the closed row shape has no field for it), so a skipped scanner never reads
  // like a passed scan; when it is not readable the evidence stays the bare path (the readback never claims what it cannot read).
  const scan = call(readers.readBytes, SECURITY_SCAN_PATH);
  if (scan.ok) {
    try {
      // Candidate 21h: the same critical reading and named exceptions as the close gate, read through the injected reader (a reader that
      // cannot supply the calibration or the exception file leaves the non-critical reading, which the readback never claims beyond).
      const text = (rel) => { const read = call(readers.readBytes, rel); return read.ok ? Buffer.from(read.value).toString("utf8") : null; };
      const stakesOf = (rel) => { try { const stakes = JSON.parse(text(rel))?.stakes; return typeof stakes === "string" ? stakes : null; } catch { return null; } };
      const critical = isCriticalStakes(stakesOf(NEUTRAL_CALIBRATION) ?? stakesOf(LEGACY_CALIBRATION));
      const exceptions = critical ? parseScannerExceptions(text(SCANNER_EXCEPTIONS_PATH)) : null;
      const states = formatSecurityCloseStatus(elementsOfCompletedScan(JSON.parse(Buffer.from(scan.value).toString("utf8")).scanners, { critical, exceptions })).map((line) => line.split(" -- ")[0]);
      // C29 (Codex run 3, C3): an empty or unreadable v2 capability plan travels beside the scanner states, so "present" never reads like every control passed.
      let verdictDocument = null; try { verdictDocument = JSON.parse(text(SECURITY_VERDICT_PATH)); } catch { verdictDocument = null; }
      const note = closeSecurityScopeNote(verdictDocument);
      // C73 G7d: which scanners passed, were not applicable or are missing (the v2 coverage record), before the scope note; no record, no line.
      const coverage = formatSecurityCoverageLine(verdictDocument);
      return row(id, "present", `${SECURITY_ENVELOPE_PATH} (${[...states, ...(coverage === null ? [] : [coverage]), ...(note === null ? [] : [note])].join("; ")})`);
    } catch { /* unreadable scan result: fall through to the bare path */ }
  }
  return row(id, "present", SECURITY_ENVELOPE_PATH);
}

// AC-112 (candidate 31 lane L4, stage 1): the design names `docs/adr/<NNNN>-<slug>.md` before bind-adr-proposals assigns the final number, so a promised
// path is matched by its slug too (an accepted record with the same slug and another number counts present); per absent slug the remedy names the
// runnable create-adr command with a title derived from the slug; an optionally injected reader (adrDraftStates) shows what became of each draft.
const PROMISED_ADR_SLUG = /^docs\/adr\/\d{4}-([a-z0-9][a-z0-9-]{0,63})\.md$/u;
const ADR_DRAFT_STATE_LABELS = new Set(["unbound", "bound", "discarded", "materialized"]);
const titleOfSlug = (slug) => { const words = slug.replace(/-+/gu, " ").trim(); return words.charAt(0).toUpperCase() + words.slice(1); };
function adrDraftStates(readers) {
  const read = call(readers.adrDraftStates);
  if (!read.ok || !Array.isArray(read.value)) return [];
  return read.value.filter((entry) => typeof entry?.slug === "string" && typeof entry.path === "string" && ADR_DRAFT_STATE_LABELS.has(entry.state));
}
const withDraftStates = (entries, text) => (entries.length === 0 ? text : `${text === null ? "" : `${text}; `}drafts: ${entries.map((entry) => `${entry.path}: ${entry.state}`).join("; ")}`);
// The next step for a slug whose draft already exists: create-adr refuses an existing draft, so the remedy names the draft and what to do with its state.
const DRAFT_NEXT_STEP = {
  unbound: "finish it and bind it with node <plugin-root>/scripts/bind-adr-proposals.mjs (architecture-decision skill), or discard it with node <plugin-root>/scripts/create-adr.mjs --root <root> --slug <slug> --discard --reason \"<why>\"",
  bound: "it is bound to the design and becomes accepted through the design approval (materialize-architecture)",
  discarded: "it was discarded: remove the path from the module's adrReferences or promise a new slug",
};
function adrRemedy(absent, drafts) {
  const steps = [];
  for (const path of absent) {
    const slug = PROMISED_ADR_SLUG.exec(path)?.[1];
    const draft = slug === undefined ? undefined : drafts.find((entry) => entry.slug === slug && entry.state !== "materialized");
    if (slug === undefined) continue;
    steps.push(draft === undefined
      ? `node <plugin-root>/scripts/create-adr.mjs --root <root> --slug ${slug} --title "${titleOfSlug(slug)}"`
      : `${draft.path} exists (${draft.state}): ${DRAFT_NEXT_STEP[draft.state].replaceAll("<slug>", slug)}`);
  }
  return `The design names ADRs that do not exist: ${absent.join(", ")}. Write them with the architecture-decision skill${steps.length === 0 ? "." : `; one step per slug: ${steps.join("; ")}.`}`;
}

function adrRow(readers) {
  const id = "adr-decision";
  const drafts = adrDraftStates(readers);
  const promised = call(readers.promisedAdrPaths);
  if (promised.ok && Array.isArray(promised.value) && promised.value.length > 0) {
    const checks = promised.value.map((path) => ({ path, found: call(readers.exists, path) }));
    if (checks.every((c) => c.found.ok)) {
      const accepted = call(readers.listDir, ADR_DIR);
      const sameSlug = (path) => {
        const slug = PROMISED_ADR_SLUG.exec(path)?.[1];
        if (slug === undefined) return null;
        const record = accepted.ok && Array.isArray(accepted.value) ? accepted.value.find((name) => new RegExp(`^\\d{4}-${slug}\\.md$`, "u").test(name)) : undefined;
        if (record !== undefined) return `${ADR_DIR}/${record}`;
        const materialized = drafts.find((entry) => entry.slug === slug && entry.state === "materialized");
        return materialized === undefined ? null : `${ADR_DIR}/${materialized.acceptedId ?? slug}.md`;
      };
      for (const c of checks) if (c.found.value !== true) c.match = sameSlug(c.path);
      const absent = checks.filter((c) => c.found.value !== true && !c.match).map((c) => c.path);
      const listing = checks.map((c) => `${c.path}: ${c.found.value === true ? "exists" : c.match ? `exists as ${c.match}` : "missing"}`).join(", ");
      return absent.length === 0
        ? row(id, "present", withDraftStates(drafts, listing))
        : row(id, "missing", withDraftStates(drafts, listing), adrRemedy(absent, drafts));
    }
  }
  const impact = call(readers.architectureImpact);
  if (!impact.ok || typeof impact.value !== "string") return unknown(id);
  if (NO_DECISION_IMPACTS.has(impact.value)) return row(id, "not-applicable");
  if (!DECISION_IMPACTS.has(impact.value)) return unknown(id);
  const listing = call(readers.listDir, ADR_DIR);
  if (!listing.ok || !Array.isArray(listing.value)) return unknown(id);
  return listing.value.length > 0 ? row(id, "present", withDraftStates(drafts, ADR_DIR)) : row(id, "missing", withDraftStates(drafts, null));
}

function fitnessRow(readers, featureId) {
  const id = "architecture-fitness";
  const remedy = "node <plugin-root>/scripts/architecture-fitness.mjs --root <root> --check";
  const history = call(readers.rigorHistory);
  if (!history.ok || !Array.isArray(history.value)) return unknown(id, remedy);
  const recordedEntries = history.value.filter((entry) => entry?.body?.featureId === featureId && entry.body.fitnessProjection !== null && entry.body.fitnessProjection !== undefined);
  if (recordedEntries.length === 0) return row(id, "missing", null, remedy);
  // CGF-08/CGF-23: the row shape is closed, so the label of the latest recorded observation travels in the free evidence text, with
  // the open report-only classes listed beside "present". A label that cannot be built leaves the bare row (the readback never claims what it cannot read).
  try { return row(id, "present", describeVerdictLabel(fitnessObservationVerdictLabel(recordedEntries[recordedEntries.length - 1].body))); } catch { return row(id, "present"); }
}

function criticRow(readers, featureId, criticStatus = null) {
  const id = "critic-report-file";
  const remedy = "node <plugin-root>/scripts/session-critic-finalizer.mjs export --root <root> --request <request.json>";
  const dir = `specs/${featureId}/evidence/critic`;
  const packets = call(readers.listDir, dir);
  if (!packets.ok || !Array.isArray(packets.value)) return unknown(id, remedy);
  // Codex greenfield F6: with three review rounds the row named the first report in listing order, an old FAIL, although a later round passed.
  // A packet whose receipt records a pass is preferred (the last such one in listing order); reports that all record a fail are "missing" a
  // passing review; a receipt that cannot be read leaves the legacy answer (a report exists) because the readback never claims what it cannot read.
  const reports = [];
  for (const packet of packets.value) {
    const path = `${dir}/${packet}/report.md`;
    const found = call(readers.exists, path);
    if (!found.ok) return unknown(id, remedy);
    if (found.value === true) reports.push({ path, receipt: `${dir}/${packet}/receipt.json` });
  }
  if (reports.length === 0) {
    if (criticStatus === "skipped-mini-low-risk" || criticStatus === "waived-by-po-mini") {
      return row(id, "not-applicable", criticStatus);
    }
    return row(id, "missing", null, remedy);
  }
  const verdicts = reports.map((report) => {
    const bytes = call(readers.readBytes, report.receipt);
    if (!bytes.ok) return null;
    try { const pass = JSON.parse(Buffer.from(bytes.value).toString("utf8"))?.reviewPass; return typeof pass === "boolean" ? pass : null; } catch { return null; }
  });
  const passing = reports.filter((_, index) => verdicts[index] === true);
  if (passing.length > 0) return row(id, "present", passing[passing.length - 1].path);
  if (verdicts.every((verdict) => verdict === false)) {
    return row(id, "missing", null, "the exported Critic reports record no passing review of this feature; run a fresh review of the final candidate and export it: " + remedy);
  }
  return row(id, "present", reports[0].path);
}

// G20-27: per user-facing criterion of the Spec, covered / not covered by a named journey and an asserted effect (never a bare count).
function journeyRow(readers, specPath, prdPath) {
  const id = "journey-coverage";
  const bytes = call(readers.readBytes, specPath);
  if (!bytes.ok) return unknown(id, JOURNEY_REPAIR);
  const specText = Buffer.from(bytes.value).toString("utf8");
  let coverage;
  try { coverage = inspectSpecJourneys(specText); } catch { return unknown(id, JOURNEY_REPAIR); }
  // C71 W-U4 (ADR-0105 addendum): a PRD that names a non-technical audience with the closed marker and a Spec without the matching
  // `[user-guide: <language>]` criterion is an open item of this row, never green. An unreadable PRD adds nothing (the readback never claims what it cannot read).
  let guide = { status: "not-applicable" };
  const prd = call(readers.readBytes, prdPath);
  if (prd.ok) { try { guide = inspectUserGuideDuty(Buffer.from(prd.value).toString("utf8"), specText); } catch { /* no marker read */ } }
  const guideOpen = guide.status === "missing" ? userGuideOpenItem(guide.language) : null;
  const userFacing = coverage.criteria.filter((entry) => entry.status !== "not-user-facing");
  if (userFacing.length === 0 && guideOpen === null) return row(id, "not-applicable");
  const listing = [...userFacing.map((entry) => `${entry.id}: ${entry.status === "covered" ? "covered" : `not covered (no ${entry.missing.join(", no ")})`}`), ...(guideOpen === null ? [] : [guideOpen])].join("; ");
  if (coverage.notCovered.length === 0 && guideOpen === null) return row(id, "present", `${specPath} (${listing})`);
  return row(id, "missing", `${specPath} (${listing})`, [...(coverage.notCovered.length === 0 ? [] : [JOURNEY_REPAIR]), ...(guideOpen === null ? [] : [guide.repair])].join("; "));
}

// AC-112 (candidate 30k K16): per row of the Spec's closed risk table, how the accepted risk is traced (covered / residual-stated /
// not-applicable / untraced / stale / malformed), derived on read from the Spec bytes. Report-only: nothing is stored and nothing refuses.
const RISK_TRACE_REPAIR = (ids) => `in the Spec's risk table (header \`${RISK_TRACE_HEADER}\`) give row ${ids.join(", ")} a trace: a test path, \`command:<id>\`, \`residual: backlog/items/<item>.md\` or \`not-applicable: <reason>\`; on an approved Spec this is a registered Spec addendum, never an edit of approved bytes`;
const RISK_TRACE_READ_REPAIR = "restore the Spec as a readable file at its recorded path (check `git status`), commit it, and run the close readback again";
function riskTraceRow(readers, specPath) {
  const id = "risk-trace";
  const bytes = call(readers.readBytes, specPath);
  if (!bytes.ok) return unknown(id, RISK_TRACE_READ_REPAIR);
  let trace;
  try { trace = inspectSpecRiskTrace(Buffer.from(bytes.value).toString("utf8"), { exists: readers.exists }); } catch { return unknown(id, RISK_TRACE_READ_REPAIR); }
  if (trace.status === "not-applicable") return row(id, "not-applicable");
  const listing = `${specPath} (${trace.rows.map((entry) => `${entry.id}: ${entry.status}`).join("; ")})`;
  return trace.open.length === 0 ? row(id, "present", listing) : row(id, "missing", listing, RISK_TRACE_REPAIR(trace.open));
}

// C32 (second Antigravity greenfield report, ADR-0105 spirit: a hint, never a gate): the README the onboarding scaffold writes says "Not filled yet." until someone states how to start and test the project.
// The report found it still so at the close. Present when a README exists without that sentence, missing (with the remedy) when it is still there, not-applicable without a README, unknown when it cannot be read.
const README_PATH = "README.md";
const README_SKELETON = /\bNot filled yet\./u;
const README_REPAIR = "fill the placeholder sections of README.md: state the exact command that starts the product and the command that runs the tests, then commit it before the freeze (a hint, never a gate)";
function readmeRow(readers) {
  const id = "readme-filled";
  const found = call(readers.exists, README_PATH);
  if (!found.ok) return unknown(id);
  if (found.value !== true) return row(id, "not-applicable");
  const bytes = call(readers.readBytes, README_PATH);
  if (!bytes.ok) return unknown(id);
  return README_SKELETON.test(Buffer.from(bytes.value).toString("utf8")) ? row(id, "missing", README_PATH, README_REPAIR) : row(id, "present", README_PATH);
}

/** C73 S5a: true only while the README still carries the onboarding skeleton; no README, an unreadable one or a filled one is false (an unknown signal is never reported as a gap). */
export const readmeSkeletonOpen = (readers = {}) => readmeRow(readers).status === "missing";

/**
 * C73 S5a (Claude greenfield 2026-11-30, 070_15): the report-only gaps (a dispatch briefed test-first without attested RED evidence, a stage-0 commit without a test, the README skeleton) stay a hint, never a gate,
 * but the human who signs the acceptance must see them where they decide. ONE line, each open gap once: `signing accepts: 2 slices without RED (a, b); README skeleton`. Null when no gap is open.
 */
const formatFitnessGap = (o) => (typeof o === "string" ? o : `${o?.classId ?? "class"}/${o?.propertyId ?? "prop"}: ${o?.outcome ?? "open"}`);
export function acceptanceQualityGaps({ missingRed = [], stageZeroWithoutTest = [], readmeSkeleton = false, browserVerifierUnobserved = false, architectureFitnessGaps = [] } = {}) {
  const named = (list) => `${list.slice(0, 3).join(", ")}${list.length > 3 ? ", ..." : ""}`;
  const items = [];
  if (missingRed.length > 0) items.push(`${missingRed.length} ${missingRed.length === 1 ? "slice" : "slices"} without RED (${named(missingRed)})`);
  if (stageZeroWithoutTest.length > 0) items.push(`${stageZeroWithoutTest.length} stage-0 ${stageZeroWithoutTest.length === 1 ? "commit" : "commits"} without a test (${named(stageZeroWithoutTest)})`);
  if (readmeSkeleton === true) items.push("README skeleton");
  if (browserVerifierUnobserved === true) items.push("browser-verifier not run for web/UI files (BROWSER-VERIFIER-UNOBSERVED; dispatch pipeline-core:browser-verifier from templates/prompts/browser-verifier.md)");
  if (Array.isArray(architectureFitnessGaps) && architectureFitnessGaps.length > 0) items.push(`architecture fitness open (${named(architectureFitnessGaps.map(formatFitnessGap))})`);
  return items.length === 0 ? null : { items, line: `signing accepts: ${items.join("; ")}` };
}

export function mergeQualityGaps(base, extra) {
  if (!base && !extra) return null;
  if (!base) return extra;
  if (!extra) return base;
  const items = [...base.items, ...extra.items];
  return { items, line: `signing accepts: ${items.join("; ")}` };
}

export const CRITIC_MINORS_DISCLOSURE_PREFIX = "Critic minor findings (carried to backlog): ";

export function criticMinorsDisclosureLine({ standing = null, packet = null, residualAccepted = false, totalOpenMinors = null } = {}) {
  const standingMinors = Number(standing?.minors);
  const minors = Number.isFinite(totalOpenMinors) && totalOpenMinors > (Number.isFinite(standingMinors) ? standingMinors : 0) ? totalOpenMinors : standingMinors;
  if (standing?.status !== "passed" || !(minors > 0) || (residualAccepted === true && !(Number.isFinite(totalOpenMinors) && totalOpenMinors > (Number.isFinite(standingMinors) ? standingMinors : 0)))) return null;
  const round = typeof packet === "string" && packet !== "" ? ` from passed Critic round ${packet}` : "";
  const across = Number.isFinite(totalOpenMinors) && totalOpenMinors > (Number.isFinite(standingMinors) ? standingMinors : 0) ? " (accumulated across Critic rounds)" : "";
  return `${CRITIC_MINORS_DISCLOSURE_PREFIX}${minors} open minor(s)${round}${across} (carried to docs/state.md and backlog/items/)`;
}

export function standingAcceptanceChecks({ standing = null, packet = null, residualAccepted = false, totalOpenMinors = null } = {}) {
  const earlierAccepted = (Array.isArray(standing?.settled) ? standing.settled : []).map((finding) => `earlier Critic ${finding.severity} ${finding.findingId}${finding.originPacketId ? ` (round ${finding.originPacketId})` : ""} is not corrected; the PO accepted it as uncorrectable`);
  const minorDisclosure = criticMinorsDisclosureLine({ standing, packet, residualAccepted, totalOpenMinors });
  return { checks: [...earlierAccepted, ...(minorDisclosure === null ? [] : [minorDisclosure])], minorDisclosure };
}

export function criticMinorsClearingStop({ profile = null, packet, standing, residualAccepted = false, stateWriter, root = null, rerunBase = "", again = null, rerunCommand = null } = {}) {
  const minors = Number(standing?.minors);
  if (profile === "mini" || profile === "feature" || standing?.status !== "passed" || !(minors > 0) || residualAccepted === true) return null;
  const label = typeof profile === "string" && profile !== "" ? profile : "epic";
  const rerunNext = rerunCommand ?? `${rerunBase}${again === null || again === undefined ? "" : ` --resume-lifecycle-id ${again}`}`;
  // C110-B3: strip any existing --critic-packet-id from rerunNext so the repair command never duplicates the flag.
  const rerunClean = String(rerunNext).replace(/\s+--critic-packet-id\s+\S+/gu, "");
  const rootFlag = typeof root === "string" && root !== "" ? ` --root ${root}` : "";
  return {
    stage: "critic-standing",
    code: "ONESHOT-CRITIC-MINORS-CLEARING-REQUIRED",
    reason: `The Critic round ${packet} passed with ${minors} minor finding(s), which cannot be deferred directly to backlog under the ${label} profile without a clearing round or PO residual acceptance.`,
    repair: `nothing was written; clear the minor findings through a dispatch and run a Critic delta round on the new candidate, then run: ${rerunClean} --critic-packet-id <new-packet-id>. Or, if the PO accepts the remaining minor findings as residual: in signature mode run node ${stateWriter} render-signing-request${rootFlag} --kind residual-acceptance --critic-packet ${packet} (it prints the copy-safe signing command, proof-wait action, and mirror-bound approve-residual-acceptance recordCommand); in chat mode run the PO's attended step: node ${stateWriter} approve-residual-acceptance --by <name> --critic-packet ${packet}; then rerun: ${rerunClean} --critic-packet-id ${packet}`,
  };
}

function isHistorylessGreenfieldUnavailable(o) {
  if (o === null || typeof o !== "object" || o.outcome !== "unavailable") return false;
  if (o.classId === 10 && o.propertyId === "calibrated-friction-thresholds" && Array.isArray(o.evidence?.required) && o.evidence.required.includes("measured-calibration")) return true;
  return o.classId === 9 && o.propertyId === "profile-drift" && o.evidence?.source === "approved-design-package";
}

export function readArchitectureFitnessGaps({ state = null, featureId = null, extraRigorEntries = [] } = {}) {
  const base = Array.isArray(state?.rigorHistory) ? state.rigorHistory : [];
  const history = Array.isArray(extraRigorEntries) && extraRigorEntries.length > 0 && !base.some((e) => (e?.body ?? e)?.featureId === featureId && Array.isArray((e?.body ?? e)?.fitnessProjection?.outcomes))
    ? [...base, ...extraRigorEntries] : base;
  const entries = history.filter((entry) => {
    const body = entry?.body ?? entry;
    return body?.featureId === featureId && Array.isArray(body?.fitnessProjection?.outcomes);
  });
  if (entries.length === 0) return { open: [], hasBlockingGap: false };
  const latest = entries[entries.length - 1]?.body ?? entries[entries.length - 1];
  const open = latest.fitnessProjection.outcomes.filter((o) => o !== null && typeof o === "object" && o.outcome !== "pass" && o.outcome !== "not-applicable" && !isHistorylessGreenfieldUnavailable(o));
  return { open, hasBlockingGap: open.some((o) => o.outcome === "finding" || o.outcome === "unverified") };
}

function readSpecRiskClass(root, specPath) {
  if (typeof root !== "string" || root === "" || typeof specPath !== "string" || specPath === "") return null;
  try {
    const text = readFileSync(resolve(root, specPath), "utf8");
    const match = /\|\s*Risk\s+class\s*\|\s*(high|medium|low)\s*\|/iu.exec(text) ?? /^\s*(?:-\s*)?Risk\s+class\s*:\s*(high|medium|low)\b/imu.exec(text);
    return match ? match[1].toLowerCase() : null;
  } catch { return null; }
}

export function architectureFitnessCloseStop({ profile = null, riskClass = null, root = null, specPath = null, featureId = null, fitnessGaps = null, openChecks = null, rerunCommand = "" } = {}) {
  const effectiveRisk = riskClass ?? readSpecRiskClass(root, specPath ?? (featureId ? `specs/${featureId}/spec.md` : null));
  if ((profile !== "epic" && effectiveRisk !== "high") || fitnessGaps?.hasBlockingGap !== true) return null;
  if (Array.isArray(openChecks) && openChecks.some((c) => /\b(?:architecture|fitness|unverified|boundary)\b/iu.test(String(c)))) return null;
  const openList = (fitnessGaps?.open ?? []).filter((o) => o?.outcome === "finding" || o?.outcome === "unverified").map(formatFitnessGap).join(", ");
  return {
    stage: "architecture-fitness",
    code: "ONESHOT-ARCHITECTURE-FITNESS-UNRESOLVED",
    reason: `Under ${profile === "epic" ? "epic" : "high-risk"} close, architecture fitness has unresolved blocking gap(s): ${openList}.`,
    repair: `Either resolve the architecture fitness violations (run node <plugin-root>/scripts/architecture-fitness.mjs --root ${root ?? "<root>"} --check and fix the findings) OR explicitly declare the unresolved fitness check to the PO by rerunning: ${rerunCommand} --open-check "Architecture fitness unresolved (${openList}); manual review required"`,
  };
}

function handoverRow(readers, handoverPath) {
  const id = "handover-freshness";
  const updated = call(readers.handoverUpdatedMs);
  const head = call(readers.headCommitMs);
  if (!updated.ok || !head.ok || !Number.isFinite(updated.value) || !Number.isFinite(head.value)) return unknown(id);
  return head.value - updated.value <= HANDOVER_FRESHNESS_BOUND_MS ? row(id, "present", handoverPath) : row(id, "missing", handoverPath);
}

export function closeQualityReadback({ featureId, handoverPath = "docs/state.md", specPath = `specs/${featureId}/spec.md`, prdPath = `specs/${featureId}/prd.md`, readers = {}, criticStatus = null } = {}) {
  return [
    securityRow(readers),
    adrRow(readers),
    fitnessRow(readers, featureId),
    criticRow(readers, featureId, criticStatus),
    handoverRow(readers, handoverPath),
    journeyRow(readers, specPath, prdPath),
    riskTraceRow(readers, specPath),
    readmeRow(readers),
  ];
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

// One JSON index of the change: each path with the sha256 of the file when it exists. Read-only; nothing is written.
export function buildAuditIndex({ featureId, prdPath = null, specPath = null, rows = [], readers = {} } = {}) {
  const fileEntry = (id, path) => {
    if (typeof path !== "string") return { id, path: null, sha256: null };
    const found = call(readers.exists, path);
    if (!found.ok || found.value !== true) return { id, path, sha256: null };
    const bytes = call(readers.readBytes, path);
    return { id, path, sha256: bytes.ok ? sha256(bytes.value) : null };
  };
  const criticDir = `specs/${featureId}/evidence/critic`;
  const reports = [];
  const packets = call(readers.listDir, criticDir);
  if (packets.ok && Array.isArray(packets.value)) {
    for (const packet of packets.value) {
      const entry = fileEntry("critic-report", `${criticDir}/${packet}/report.md`);
      if (entry.sha256 !== null) reports.push(entry);
    }
  }
  return {
    schema: AUDIT_INDEX_SCHEMA,
    featureId,
    entries: [
      fileEntry("prd", prdPath),
      fileEntry("spec", specPath),
      fileEntry("plan", `specs/${featureId}/plan.md`),
      fileEntry("verify-evidence", "evidence/verify-latest.json"),
      { id: "critic-reports", path: criticDir, files: reports },
      fileEntry("security-scan-evidence", SECURITY_ENVELOPE_PATH),
      fileEntry("fitness-evidence", "architecture/baseline.json"),
      fileEntry("push-threat-model", "project/push-threat-model.md"),
    ],
    qualityRows: rows,
  };
}

export const BROWSER_REPORT_RE = /browser[-_ ]?(?:verif|check|report|smoke)/iu;
const BROWSER_REPORT_MAX_BYTES = 64 * 1024;
const BROWSER_REPORT_UNEXECUTED = /^\s*(?:status|browser check|result)\s*:\s*(?:unavailable|not\s+executed)\b|\bNOT\s+EXECUTED\b/imu;
const BROWSER_JSON_UNEXECUTED_STATUS = /^(?:unavailable|not[-_ ]?executed|failed)$/iu;
export function isExecutedBrowserReportBytes(bytes, filePath = "") {
  try {
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) return false;
    const text = bytes.subarray(0, BROWSER_REPORT_MAX_BYTES).toString("utf8");
    if (text.trim() === "" || BROWSER_REPORT_UNEXECUTED.test(text)) return false;
    if (String(filePath).toLowerCase().endsWith(".json")) {
      try {
        const parsed = JSON.parse(text);
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) && typeof parsed.status === "string" && BROWSER_JSON_UNEXECUTED_STATUS.test(parsed.status.trim())) {
          return false;
        }
      } catch { /* ignore truncated or non-JSON */ }
    }
    return true;
  } catch { return false; }
}
export function isExecutedBrowserReport(filePath) {
  let fd;
  try {
    fd = openSync(filePath, "r");
    const buffer = Buffer.allocUnsafe(BROWSER_REPORT_MAX_BYTES);
    const bytesRead = readSync(fd, buffer, 0, BROWSER_REPORT_MAX_BYTES, 0);
    return bytesRead > 0 && isExecutedBrowserReportBytes(buffer.subarray(0, bytesRead), filePath);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* ignore */ } }
  }
}
function collectBrowserReports(dir, out = []) {
  try {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    const preferred = ["browser-verifier-report.md", "browser-verification.md"];
    for (const name of preferred) {
      if (entries.some((e) => e.isFile() && e.name === name)) out.push(join(dir, name));
    }
    for (const entry of entries) {
      if (entry.isFile() && !preferred.includes(entry.name) && BROWSER_REPORT_RE.test(entry.name)) out.push(join(dir, entry.name));
    }
    for (const entry of entries) {
      if (entry.isDirectory()) collectBrowserReports(join(dir, entry.name), out);
    }
  } catch { /* directory missing or unreadable */ }
  return out;
}
function selectBrowserReport(dir) {
  const candidates = collectBrowserReports(dir);
  if (candidates.length === 0) return null;
  const executed = candidates.find((candidate) => isExecutedBrowserReport(candidate));
  return executed === undefined ? { path: candidates[0], executed: false } : { path: executed, executed: true };
}

function reportMentionsFeature(filePath, featureId) {
  if (typeof featureId !== "string" || featureId === "") return false;
  try {
    const text = readFileSync(filePath, "utf8").slice(0, 65536);
    const escaped = featureId.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    return new RegExp(`(?<![A-Za-z0-9-])${escaped}(?![A-Za-z0-9-])`, "u").test(text);
  } catch { return false; }
}

export function writeTrackedCloseEvidenceSnapshot({ root, featureId, state = null, handoverPath = "docs/state.md", specPath = null, prdPath = null, evidenceDir = null, architectureImpact = null, criticStatus = null, extraRigorEntries = [] } = {}) {
  try {
    let effectiveState = state;
    if (effectiveState === null || effectiveState === undefined) {
      for (const rel of ["project/pipeline-state.json", ".claude/pipeline-state.json"]) {
        try { effectiveState = JSON.parse(readFileSync(resolve(root, rel), "utf8")); break; } catch { /* next */ }
      }
    }
    const resolvedSpec = specPath ?? effectiveState?.planSubmission?.specPath ?? `specs/${featureId}/spec.md`;
    const resolvedPrd = prdPath ?? effectiveState?.planSubmission?.planPath ?? `specs/${featureId}/prd.md`;
    const resolvedEvidenceDir = evidenceDir ?? `specs/${featureId}/evidence`;
    const abs = (rel) => resolve(root, rel);
    const readers = {
      exists: (rel) => existsSync(abs(rel)),
      listDir: (rel) => { try { return readdirSync(abs(rel)); } catch (e) { if (e?.code === "ENOENT") return []; throw e; } },
      readBytes: (rel) => readFileSync(abs(rel)),
      rigorHistory: () => {
        const base = Array.isArray(effectiveState?.rigorHistory) ? effectiveState.rigorHistory : [];
        if (base.some((entry) => entry?.body?.featureId === featureId && entry.body.fitnessProjection !== null && entry.body.fitnessProjection !== undefined)) return base;
        return Array.isArray(extraRigorEntries) && extraRigorEntries.length > 0 ? [...base, ...extraRigorEntries] : base;
      },
      architectureImpact: () => architectureImpact ?? null,
      handoverUpdatedMs: () => (existsSync(abs(handoverPath)) ? lstatSync(abs(handoverPath)).mtimeMs : null),
      headCommitMs: () => {
        const r = spawnSyncClosed("git", ["-C", root, "log", "-1", "--format=%ct"], { encoding: "utf8", timeout: 5000 });
        const raw = r?.status === 0 ? String(r.stdout ?? "").trim() : "";
        const sec = raw === "" ? NaN : Number(raw);
        return Number.isFinite(sec) ? sec * 1000 : Date.now();
      },
    };
    const rows = closeQualityReadback({ featureId, handoverPath, specPath: resolvedSpec, prdPath: resolvedPrd, readers, criticStatus });
    const effectiveHistory = readers.rigorHistory();
    const architectureFitnessGaps = readArchitectureFitnessGaps({ state: effectiveState ? { ...effectiveState, rigorHistory: effectiveHistory } : { rigorHistory: effectiveHistory }, featureId });
    const hasPriorClosed = Array.isArray(effectiveState?.closedFeatures) && effectiveState.closedFeatures.some((entry) => entry?.id !== featureId);
    let browserReportPath = null;
    const trackedChoice = selectBrowserReport(abs(resolvedEvidenceDir));
    const rootChoice = selectBrowserReport(abs("evidence"));
    const rootBound = rootChoice !== null && (!hasPriorClosed || reportMentionsFeature(rootChoice.path, featureId));
    mkdirSync(abs(resolvedEvidenceDir), { recursive: true });
    if (!trackedChoice?.executed && rootBound && (trackedChoice === null || rootChoice.executed)) {
      const targetName = rootChoice.path.toLowerCase().endsWith(".json") ? basename(rootChoice.path) : "browser-verifier-report.md";
      browserReportPath = `${resolvedEvidenceDir}/${targetName}`;
      writeFileSync(abs(browserReportPath), readFileSync(rootChoice.path));
    }
    const verifierState = inspectBrowserVerifierState({ root, featureId, evidenceDir: resolvedEvidenceDir, allowRootFallback: !hasPriorClosed || rootBound });
    const profile = effectiveState?.planSubmission?.profile ?? null;
    const snapshotPath = `${resolvedEvidenceDir}/close-quality-snapshot.json`;
    writeFileSync(abs(snapshotPath), `${JSON.stringify({
      schema: "pipeline.close-quality-snapshot.v1",
      featureId,
      generatedAt: new Date().toISOString(),
      profile,
      ...(profile === "mini" ? { profileNote: "mini profile permits direct implementation; test-first is advisory" } : {}),
      rows,
      architectureFitnessGaps,
      ...(verifierState.sandboxVerifierStatus !== null ? { sandboxVerifierStatus: verifierState.sandboxVerifierStatus } : {}),
      ...(verifierState.sandboxVerifierReason !== null ? { sandboxVerifierReason: verifierState.sandboxVerifierReason } : {}),
      ...(verifierState.browserVerificationDepth !== null ? { browserVerificationDepth: verifierState.browserVerificationDepth } : {}),
      ...(verifierState.supplementaryHostNote !== null ? { supplementaryHostNote: verifierState.supplementaryHostNote } : {}),
    }, null, 2)}\n`);
    return { snapshotPath, browserReportPath };
  } catch { return null; }
}

const QUALITY_FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const QUALITY_PRIVATE_PATH = /(?<![A-Za-z0-9_%])(?:\/(?:home|Users|mnt\/[A-Za-z]|tmp|var\/tmp|var\/folders|root|private\/var)(?:\/[^\s"'`<>|]*)?(?=$|[\s"'`<>,;:)\]|])|[A-Za-z]:[\\/][^\s"'`<>|]+|\\\\[^\s"'`<>|]+)/giu;

function sanitizeQualityCell(value, fallback = "-") {
  if (value === null || value === undefined) return fallback;
  const text = String(value).replace(QUALITY_PRIVATE_PATH, "[redacted-path]").replace(/[\r\n\t|`]+/gu, " ").replace(/\s+/gu, " ").trim();
  return text === "" ? fallback : text;
}

function readRegularFileBytes(root, rel) {
  if (typeof root !== "string" || root === "") return null;
  try {
    const base = resolve(root);
    const target = resolve(base, rel);
    const check = relative(base, target);
    if (check === "" || check === ".." || check.startsWith(`..${sep}`) || isAbsolute(check)) return null;
    let cursor = base;
    for (const part of rel.split("/")) {
      cursor = join(cursor, part);
      if (lstatSync(cursor).isSymbolicLink()) return null;
    }
    return lstatSync(target).isFile() ? readFileSync(target) : null;
  } catch { return null; }
}

const SUPPLEMENTARY_HOST_LABEL = "supplementary-host-smoke (not independent sandbox verifier; real-device checks stay open)";
const BROWSER_REPORT_UNAVAILABLE = /^\s*(?:status|browser check|result)\s*:\s*unavailable\b/imu;
const BROWSER_STATIC_FALLBACK_RE = /system-browser(?:\s+headless)?\s+fallback|static\s+rendered\s+DOM\s+inspection\s+only|--dump-dom\s+fallback|"status"\s*:\s*"system-browser-fallback"/iu;
const BROWSER_PARTIAL_RE = /\bunexercised\b|\bnot\s+exercised\b|\bpartial\s+coverage\b/iu;
const CRITIC_HOST_CAVEAT_RE = /Host context caveat:\s*(.+)$/imu;

function extractBrowserUnavailableReason(text, isJson = false) {
  if (isJson) {
    try {
      const parsed = JSON.parse(text);
      const raw = parsed?.reason ?? parsed?.detail ?? parsed?.message ?? parsed?.error ?? null;
      if (typeof raw === "string" && raw.trim() !== "") return sanitizeQualityCell(raw, "Status: UNAVAILABLE").slice(0, 200);
    } catch { /* fall back */ }
  }
  const labeled = /^\s*(?:-\s*)?(?:Detail|Reason|Error|Cause|Stderr\s+excerpt|NOT\s+EXECUTED)\s*:\s*(.+)$/imu.exec(text)?.[1]
    ?? /^\s*(?:-\s*)?(Exit\s+status\s*:\s*.+)$/imu.exec(text)?.[1]
    ?? /^\s*(?:-\s*)?Browser\s+check\s*:\s*(not\s+executed\b.*)$/imu.exec(text)?.[1];
  if (typeof labeled === "string" && labeled.trim() !== "") return sanitizeQualityCell(labeled, "Status: UNAVAILABLE").slice(0, 200);
  const firstLine = String(text).split(/\r?\n/u).map((l) => l.trim()).find((l) => l !== "" && !l.startsWith("#") && !/^(?:-\s*)?(?:status|browser\s+check|result|feature|preflight\s+schema|preflight\s+code|required\s+evidence|selected\s+fallback\s+evidence|browser\s+kind|smoke\s+dir|entry|dom\s+bytes|title|report\s+path)\s*:/iu.test(l));
  return sanitizeQualityCell(firstLine ?? "Status: UNAVAILABLE", "Status: UNAVAILABLE").slice(0, 200);
}

function readStartedNote(root, featureId) {
  if (typeof root !== "string" || root === "" || typeof featureId !== "string" || !QUALITY_FEATURE_ID.test(featureId)) return null;
  const reqBytes = readRegularFileBytes(root, `specs/${featureId}/evidence/acceptance-signature-request.json`);
  if (reqBytes !== null) {
    try {
      const parsed = JSON.parse(reqBytes.toString("utf8"));
      const note = parsed?.startedNote ?? parsed?.subject?.acceptance?.startedNote ?? null;
      if (typeof note === "string" && note.trim() !== "") return note.trim();
    } catch { /* ignore malformed request */ }
  }
  for (const rel of [`specs/${featureId}/acceptance.md`, `specs/${featureId}/evidence/human-acceptance.md`]) {
    const bytes = readRegularFileBytes(root, rel);
    if (bytes === null) continue;
    const text = bytes.toString("utf8");
    const m = /^\s*(?:[-*]\s*)?(?:\*\*)?(?:started\s*note|startedNote)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+)$/imu.exec(text)
      ?? /^\s*(?:[-*]\s*)?how it was really started(?:\s*\([^)]*\))?\s*:\s*(.+)$/imu.exec(text);
    if (m === null) continue;
    let raw = m[1].trim();
    if (/^no note was given\b/iu.test(raw)) continue;
    if (raw.startsWith("\"") && raw.endsWith("\"")) { try { raw = JSON.parse(raw); } catch { raw = raw.slice(1, -1); } }
    else if (raw.startsWith("`") && raw.endsWith("`")) raw = raw.slice(1, -1);
    if (typeof raw === "string" && raw.trim() !== "") return raw.trim();
  }
  return null;
}

function formatSupplementaryHostNote(rawNote) {
  if (typeof rawNote !== "string" || rawNote.trim() === "") return null;
  const clean = sanitizeQualityCell(rawNote, "");
  if (clean === "") return null;
  const excerpt = clean.length > 200 ? `${clean.slice(0, 197)}...` : clean;
  return `${SUPPLEMENTARY_HOST_LABEL}: ${excerpt}`;
}

function inspectBrowserVerifierState({ root = null, featureId = null, evidenceDir = null, snapshot = null, allowRootFallback = true } = {}) {
  const safeFeature = typeof featureId === "string" && QUALITY_FEATURE_ID.test(featureId) && !featureId.includes("..") ? featureId : null;
  let browserReport = null, sandboxVerifierStatus = null, sandboxVerifierReason = null, supplementaryHostNote = null, browserVerificationDepth = null;
  if (typeof root === "string" && root !== "") {
    const trackedDir = evidenceDir ?? (safeFeature !== null ? `specs/${safeFeature}/evidence` : null);
    const trackedChoice = trackedDir !== null ? selectBrowserReport(resolve(root, trackedDir)) : null;
    const rootChoice = allowRootFallback ? selectBrowserReport(resolve(root, "evidence")) : null;
    const selected = trackedChoice?.executed ? trackedChoice : rootChoice?.executed ? rootChoice : (trackedChoice ?? rootChoice ?? null);
    if (selected !== null) {
      const rel = relative(resolve(root), selected.path).split(sep).join("/");
      const bytes = readRegularFileBytes(root, rel);
      if (bytes !== null) {
        browserReport = { path: rel, sha256: sha256(bytes), executed: selected.executed };
        const text = bytes.toString("utf8");
        if (!selected.executed) {
          const isJson = rel.toLowerCase().endsWith(".json");
          let jsonStatus = null;
          if (isJson) { try { jsonStatus = JSON.parse(text)?.status; } catch { jsonStatus = null; } }
          const isUnavailable = isJson
            ? typeof jsonStatus === "string" && jsonStatus.trim().toLowerCase() === "unavailable"
            : BROWSER_REPORT_UNAVAILABLE.test(text);
          sandboxVerifierStatus = isUnavailable ? "unavailable" : "not-executed";
          sandboxVerifierReason = extractBrowserUnavailableReason(text, isJson);
          if (safeFeature !== null) supplementaryHostNote = formatSupplementaryHostNote(readStartedNote(root, safeFeature));
        } else {
          browserVerificationDepth = BROWSER_STATIC_FALLBACK_RE.test(text) ? "static-fallback" : BROWSER_PARTIAL_RE.test(text) ? "partial" : null;
        }
      }
    }
  }
  if (browserVerificationDepth === null && (snapshot?.browserVerificationDepth === "static-fallback" || snapshot?.browserVerificationDepth === "partial")) {
    browserVerificationDepth = snapshot.browserVerificationDepth;
  }
  if (sandboxVerifierStatus === null && typeof snapshot?.sandboxVerifierStatus === "string" && snapshot.sandboxVerifierStatus.trim() !== "") {
    sandboxVerifierStatus = sanitizeQualityCell(snapshot.sandboxVerifierStatus, "unavailable");
    sandboxVerifierReason = typeof snapshot.sandboxVerifierReason === "string" ? sanitizeQualityCell(snapshot.sandboxVerifierReason, "unavailable") : null;
  }
  if (supplementaryHostNote === null && typeof snapshot?.supplementaryHostNote === "string" && snapshot.supplementaryHostNote.trim() !== "") {
    supplementaryHostNote = sanitizeQualityCell(snapshot.supplementaryHostNote, null);
  }
  return { browserReport, sandboxVerifierStatus, sandboxVerifierReason, supplementaryHostNote, browserVerificationDepth };
}

export function renderAuditBundleQualitySection({ root = null, featureId = null, manifest = null } = {}) {
  try {
    const rawFeature = typeof featureId === "string" && featureId !== "" ? featureId : (typeof manifest?.bundleId === "string" ? manifest.bundleId : null);
    const safeFeatureId = rawFeature !== null && QUALITY_FEATURE_ID.test(rawFeature) && !rawFeature.includes("..") ? rawFeature : null;
    let snapshot = null;
    if (safeFeatureId !== null) {
      const bytes = readRegularFileBytes(root, `specs/${safeFeatureId}/evidence/close-quality-snapshot.json`);
      if (bytes !== null) {
        try {
          const parsed = JSON.parse(bytes.toString("utf8"));
          if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) && parsed.schema === "pipeline.close-quality-snapshot.v1") snapshot = parsed;
        } catch { snapshot = null; }
      }
    }
    const verifierState = inspectBrowserVerifierState({ root, featureId: safeFeatureId, snapshot });
    const browserReport = verifierState.browserReport;
    const criticReceipts = [];
    if (safeFeatureId !== null && Array.isArray(manifest?.evidence?.items)) {
      const seenPackets = new Set();
      for (const entry of manifest.evidence.items) {
        if (entry === null || typeof entry !== "object" || typeof entry.item !== "string" || (entry.status !== "carried" && entry.status !== "gap")) continue;
        const match = /^critic-report:([a-f0-9]{32})$/u.exec(entry.item);
        if (!match || seenPackets.has(match[1])) continue;
        seenPackets.add(match[1]);
        const packetId = match[1];
        const bytes = readRegularFileBytes(root, `specs/${safeFeatureId}/evidence/critic/${packetId}/receipt.json`);
        if (bytes === null) continue;
        try {
          const receipt = JSON.parse(bytes.toString("utf8"));
          if (receipt === null || typeof receipt !== "object" || Array.isArray(receipt)) continue;
          const freshVal = typeof receipt.session?.freshContext === "boolean" ? receipt.session.freshContext : receipt.freshContext;
          const histVal = typeof receipt.session?.historyInherited === "boolean" ? receipt.session.historyInherited : receipt.historyInherited;
          const reportBytes = readRegularFileBytes(root, `specs/${safeFeatureId}/evidence/critic/${packetId}/report.md`);
          const hostCaveat = reportBytes === null ? null : (CRITIC_HOST_CAVEAT_RE.exec(reportBytes.toString("utf8"))?.[1]?.trim() ?? null);
          criticReceipts.push({
            packetId,
            independence: typeof receipt.independence === "string" ? receipt.independence : "unknown",
            freshContext: typeof freshVal === "boolean" ? String(freshVal) : "unknown",
            historyInherited: typeof histVal === "boolean" ? String(histVal) : "unknown",
            hostCaveat,
          });
        } catch { /* ignore malformed receipt */ }
      }
    }
    const manifestGaps = Array.isArray(manifest?.evidence?.items)
      ? manifest.evidence.items.filter((entry) => entry !== null && typeof entry === "object" && entry.status === "gap" && typeof entry.item === "string")
      : [];
    if (snapshot === null && browserReport === null && manifestGaps.length === 0 && criticReceipts.length === 0 && verifierState.sandboxVerifierStatus === null && verifierState.supplementaryHostNote === null) return "";
    const snapshotRows = Array.isArray(snapshot?.rows)
      ? snapshot.rows.filter((entry) => entry !== null && typeof entry === "object" && typeof entry.id === "string")
      : [];
    const openGaps = [];
    for (const entry of snapshotRows) {
      if (entry.status === "missing" || entry.status === "unknown") {
        openGaps.push({ source: "quality-row", item: sanitizeQualityCell(entry.id), status: sanitizeQualityCell(entry.status), detail: sanitizeQualityCell(entry.remedy ?? entry.evidence, "-") });
      }
    }
    const fitnessOpen = Array.isArray(snapshot?.architectureFitnessGaps?.open) ? snapshot.architectureFitnessGaps.open : [];
    for (const entry of fitnessOpen) {
      if (typeof entry === "string") { openGaps.push({ source: "architecture-fitness", item: sanitizeQualityCell(entry), status: "open", detail: "-" }); continue; }
      if (entry !== null && typeof entry === "object" && entry.outcome !== "pass" && entry.outcome !== "not-applicable") {
        const label = `${entry.classId ?? "class"}/${entry.propertyId ?? "prop"}`;
        openGaps.push({ source: "architecture-fitness", item: sanitizeQualityCell(label), status: sanitizeQualityCell(entry.outcome, "open"), detail: sanitizeQualityCell(entry.detail ?? entry.message ?? `class ${label}`, "-") });
      }
    }
    if (verifierState.sandboxVerifierStatus !== null) {
      openGaps.push({ source: "browser-verifier", item: "sandbox-browser-verifier", status: sanitizeQualityCell(verifierState.sandboxVerifierStatus), detail: sanitizeQualityCell(verifierState.sandboxVerifierReason, "unavailable") });
    } else if (verifierState.browserVerificationDepth !== null) {
      openGaps.push({ source: "browser-verifier", item: "browser-verification-depth", status: verifierState.browserVerificationDepth, detail: verifierState.browserVerificationDepth === "static-fallback" ? "static rendered DOM fallback only; interactive user journeys unexercised" : "partial browser verification; unexercised journeys reported" });
    }
    for (const entry of criticReceipts) {
      if (entry.hostCaveat) openGaps.push({ source: "critic-host-context", item: `critic-round:${sanitizeQualityCell(entry.packetId)}`, status: "degraded", detail: sanitizeQualityCell(entry.hostCaveat) });
    }
    for (const entry of manifestGaps) {
      openGaps.push({ source: "manifest-evidence", item: sanitizeQualityCell(entry.item), status: "gap", detail: sanitizeQualityCell(entry.code, "gap") });
    }
    const parts = ["\n## Close quality & browser evidence\n"];
    if (snapshot?.profile === "mini") {
      parts.push(`\n- Profile: \`mini\` (${sanitizeQualityCell(snapshot.profileNote ?? "mini profile permits direct implementation; test-first is advisory")})\n`);
    }
    if (snapshotRows.length > 0) {
      parts.push("\n| Quality row | Status | Evidence |\n| --- | --- | --- |\n");
      parts.push(snapshotRows.map((entry) => `| ${sanitizeQualityCell(entry.id)} | ${sanitizeQualityCell(entry.status, "unknown")} | ${sanitizeQualityCell(entry.evidence, "-")} |`).join("\n"));
      parts.push("\n");
    } else if (snapshot !== null) {
      parts.push("\nClose quality snapshot recorded with no quality rows.\n");
    } else {
      parts.push("\nClose quality snapshot: not recorded.\n");
    }
    if (browserReport !== null) {
      parts.push("\n| Browser evidence | Path | SHA-256 |\n| --- | --- | --- |\n");
      parts.push(`| Browser verifier report | \`${browserReport.path}\` | \`${browserReport.sha256}\` |\n`);
    } else {
      parts.push("\nBrowser verifier report: not recorded.\n");
    }
    if (verifierState.sandboxVerifierStatus !== null) {
      parts.push(`\n- Sandbox browser-verifier status: \`${sanitizeQualityCell(verifierState.sandboxVerifierStatus)}\`${verifierState.sandboxVerifierReason ? ` (${sanitizeQualityCell(verifierState.sandboxVerifierReason)})` : ""}\n`);
    } else if (verifierState.browserVerificationDepth !== null) {
      parts.push(`\n- Browser verification depth: \`${verifierState.browserVerificationDepth}\` (interactive user journeys remain unexercised)\n`);
    }
    if (verifierState.supplementaryHostNote !== null) {
      parts.push(`${verifierState.sandboxVerifierStatus !== null ? "" : "\n"}- Supplementary host note: ${sanitizeQualityCell(verifierState.supplementaryHostNote)}\n`);
    }
    if (criticReceipts.length > 0) {
      parts.push("\n### Critic round independence\n\n| Packet | Independence | Fresh context | History inherited |\n| --- | --- | --- | --- |\n");
      parts.push(criticReceipts.map((entry) => `| ${sanitizeQualityCell(entry.packetId)} | ${sanitizeQualityCell(entry.independence)} | ${sanitizeQualityCell(entry.freshContext)} | ${sanitizeQualityCell(entry.historyInherited)} |`).join("\n"));
      parts.push("\n");
    }
    if (openGaps.length > 0) {
      parts.push("\n## Open gaps\n\n| Source | Item | Status | Detail |\n| --- | --- | --- | --- |\n");
      parts.push(openGaps.map((gap) => `| ${gap.source} | ${gap.item} | ${gap.status} | ${gap.detail} |`).join("\n"));
      parts.push("\n");
    }
    return parts.join("");
  } catch { return ""; }
}

const MINI_README_FEATURE_ID = /^[a-z][a-z0-9-]{2,63}$/u;
const MINI_README_COMMIT = /^[0-9a-f]{40,64}$/u;
const MINI_README_STATUSES = new Set(["skipped-mini-low-risk", "waived-by-po-mini"]);

function safeMiniRepoRelPath(value) {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\\/gu, "/").trim().replace(/\/+$/u, "");
  if (normalized === "" || normalized.startsWith("/") || /^[A-Za-z]:/u.test(normalized)) return null;
  if (normalized.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return normalized;
}

export function writeMiniAuditBundleReadme({
  root,
  featureId,
  candidateCommit,
  criticStatus,
  handoverPath = "docs/state.md",
  specPath = null,
  prdPath = null,
  architectureImpact = null,
  evidenceDir = null,
} = {}) {
  try {
    if (typeof root !== "string" || root === "") return null;
    if (typeof featureId !== "string" || !MINI_README_FEATURE_ID.test(featureId)) return null;
    if (typeof candidateCommit !== "string" || !MINI_README_COMMIT.test(candidateCommit)) return null;
    if (!MINI_README_STATUSES.has(criticStatus)) return null;

    const relDir = `audit-bundles/${featureId}/${candidateCommit}`;
    const relReadmePath = `${relDir}/README.md`;
    const absDir = resolve(root, relDir);
    if (existsSync(resolve(absDir, "manifest.json"))) return null;

    const resolvedEvidenceDir = safeMiniRepoRelPath(evidenceDir) ?? `specs/${featureId}/evidence`;
    const resolvedHandover = safeMiniRepoRelPath(handoverPath) ?? "docs/state.md";
    const firstExisting = (candidates) => candidates.map(safeMiniRepoRelPath).find((p) => p !== null && existsSync(resolve(root, p))) ?? null;

    const refRows = [
      ["PRD", firstExisting([prdPath, `specs/${featureId}/prd_${featureId}.md`, `specs/${featureId}/prd.md`])],
      ["Spec", firstExisting([specPath, `specs/${featureId}/spec.md`])],
      ["Acceptance", firstExisting([`specs/${featureId}/acceptance.md`])],
      ["Result", firstExisting([`specs/${featureId}/result.md`])],
      ["Close quality snapshot", firstExisting([`${resolvedEvidenceDir}/close-quality-snapshot.json`])],
      ["Candidate Verify", firstExisting(["evidence/verify-candidate.json"])],
      ["Security verdict", firstExisting(["evidence/security-latest.v2.verdict.json"])],
      ["Handover", firstExisting([resolvedHandover])],
    ];

    let miniPlanApprovals = [];
    try {
      miniPlanApprovals = readdirSync(resolve(root, resolvedEvidenceDir), { withFileTypes: true })
        .filter((entry) => entry.isFile() && /^mini-plan-approval-.*\.json$/u.test(entry.name))
        .map((entry) => `${resolvedEvidenceDir}/${entry.name}`)
        .sort((a, b) => a.localeCompare(b));
    } catch { miniPlanApprovals = []; }

    const safeImpact = typeof architectureImpact === "string" && architectureImpact.trim() !== ""
      ? sanitizeQualityCell(architectureImpact, "not-recorded")
      : "not-recorded";

    let miniSnap = null;
    try {
      const snapBytes = readRegularFileBytes(root, `${resolvedEvidenceDir}/close-quality-snapshot.json`);
      if (snapBytes !== null) miniSnap = JSON.parse(snapBytes.toString("utf8"));
    } catch { miniSnap = null; }
    const miniVerifier = inspectBrowserVerifierState({ root, featureId, evidenceDir: resolvedEvidenceDir, snapshot: miniSnap });

    const lines = [
      `# Mini Close Summary: ${featureId}`,
      "",
      `- Feature ID: \`${featureId}\``,
      "- Profile: `mini`",
      `- Candidate commit: \`${candidateCommit}\``,
      `- Critic disposition: \`${criticStatus}\``,
      `- Architecture impact: \`${safeImpact}\``,
      "",
      "## Tracked Evidence & References",
      "",
      ...refRows.map(([label, found]) => (found !== null ? `- ${label}: \`${found}\`` : `- ${label}: not present`)),
      ...(miniPlanApprovals.length > 0
        ? miniPlanApprovals.map((p) => `- Mini plan approval: \`${p}\``)
        : ["- Mini plan approvals: none"]),
      ...(miniVerifier.sandboxVerifierStatus !== null
        ? [`- Sandbox browser-verifier: \`${sanitizeQualityCell(miniVerifier.sandboxVerifierStatus)}\`${miniVerifier.sandboxVerifierReason ? ` (${sanitizeQualityCell(miniVerifier.sandboxVerifierReason)})` : ""}`]
        : miniVerifier.browserVerificationDepth !== null
          ? [`- Browser verification depth: \`${miniVerifier.browserVerificationDepth}\` (interactive user journeys remain unexercised)`]
          : []),
      ...(miniVerifier.supplementaryHostNote !== null
        ? [`- Supplementary host note: ${sanitizeQualityCell(miniVerifier.supplementaryHostNote)}`]
        : []),
      "",
      "## Scope Note",
      "",
      "This is a lightweight `mini`-profile close summary. No cryptographic `manifest.json` or `run-audit-manifest.json` bundle was generated because the Critic was skipped or waived under `mini` rules; full Critic-reviewed closes produce a verifiable `manifest.json` bundle.",
      "",
    ];

    mkdirSync(absDir, { recursive: true });
    writeFileSync(resolve(absDir, "README.md"), lines.join("\n"));
    return { path: relReadmePath };
  } catch { return null; }
}
