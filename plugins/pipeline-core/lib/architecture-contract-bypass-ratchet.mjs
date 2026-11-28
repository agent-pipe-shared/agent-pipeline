// SPDX-License-Identifier: SUL-1.0
/**
 * architecture-contract-bypass-ratchet.mjs -- the per-module contract-bypass ratchet (C68-D10 step B, PO tile 2026-11-27 "A+B in C68", AC-239).
 *
 * The count per importing module is the `contractBypass` report of the boundary check (architecture-boundary-check.mjs) over PRODUCTION files only (C68-D14, ADR-0109: a test file's
 * imports stay in the report-only count, not in this one): how many of its imports of an allowed dependency reach a file outside that dependency's `publicContracts`. The recorded baseline sits in
 * `architecture/baseline.json` under `ratchetMetrics.contractBypassByModule`, beside the existing ratchet numbers, with a digest of the counts in
 * `ratchetMetrics.contractBypassDigest`. It is a ratchet in the sense of the line-bound exceptions of the boundary policy: a count may
 * fall or stay, never grow. It is written only by `recordContractBypassBaseline` (`architecture-boundary-check.mjs --record-contract-bypass-baseline`),
 * which refuses to raise a recorded count; a hand-edited number no longer matches its digest and is reported as invalid, never as a pass.
 * A project that records nothing is not checked (`not-recorded`). Pure functions, plus one guarded read and one write of the baseline file.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const CONTRACT_BYPASS_BASELINE_PATH = "architecture/baseline.json";
const COUNTS_KEY = "contractBypassByModule";
const DIGEST_KEY = "contractBypassDigest";

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const sorted = (counts) => Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));

/** The importing-module counts of a `contractBypass` report, in a fixed order; anything that is not a report counts nothing. */
export function contractBypassCounts(report) {
  const counts = {};
  for (const row of Array.isArray(report?.modules) ? report.modules : []) {
    if (typeof row?.id === "string" && Number.isInteger(row.imports) && row.imports > 0) counts[row.id] = row.imports;
  }
  return sorted(counts);
}

const digestOf = (counts) => createHash("sha256").update(JSON.stringify(Object.entries(sorted(counts)))).digest("hex");

/** The two `ratchetMetrics` keys a recorded baseline consists of. */
export const contractBypassBaselineFields = (counts) => ({ [COUNTS_KEY]: sorted(counts), [DIGEST_KEY]: digestOf(counts) });

function readBaselineFile(rootDir) {
  const file = path.join(rootDir, CONTRACT_BYPASS_BASELINE_PATH);
  if (!existsSync(file)) return { status: "missing" };
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return isRecord(value) ? { status: "read", file, value } : { status: "invalid", errors: [`${CONTRACT_BYPASS_BASELINE_PATH}: must be an object`] };
  } catch (error) { return { status: "invalid", errors: [`${CONTRACT_BYPASS_BASELINE_PATH}: not JSON (${error.message})`] }; }
}

/** `{status: "not-recorded"}`, `{status: "read", counts}` or `{status: "invalid", errors}`; never throws. */
export function readContractBypassBaseline(rootDir) {
  const read = readBaselineFile(rootDir);
  if (read.status === "missing") return { status: "not-recorded" };
  if (read.status === "invalid") return read;
  const metrics = read.value.ratchetMetrics;
  if (!isRecord(metrics) || (metrics[COUNTS_KEY] === undefined && metrics[DIGEST_KEY] === undefined)) return { status: "not-recorded" };
  const counts = metrics[COUNTS_KEY];
  if (!isRecord(counts) || !Object.values(counts).every((count) => Number.isInteger(count) && count > 0)) {
    return { status: "invalid", errors: [`${CONTRACT_BYPASS_BASELINE_PATH}: ratchetMetrics.${COUNTS_KEY} must map module ids to positive whole numbers`] };
  }
  if (metrics[DIGEST_KEY] !== digestOf(counts)) {
    return { status: "invalid", errors: [`${CONTRACT_BYPASS_BASELINE_PATH}: ratchetMetrics.${COUNTS_KEY} does not match its digest; it was edited by hand, record it with architecture-boundary-check.mjs --record-contract-bypass-baseline`] };
  }
  return { status: "read", counts: sorted(counts) };
}

const byModule = (a, b) => a.module.localeCompare(b.module);

/** The ratchet verdict of a report against a read baseline: `pass`, `findings` (growth), `not-recorded` or `invalid`. */
export function evaluateContractBypassRatchet(report, baseline) {
  if (baseline.status === "not-recorded") return { status: "not-recorded", growth: [], shrunk: [] };
  if (baseline.status !== "read") return { status: "invalid", errors: baseline.errors ?? [`${CONTRACT_BYPASS_BASELINE_PATH}: unreadable`], growth: [], shrunk: [] };
  const current = contractBypassCounts(report);
  const growth = [];
  const shrunk = [];
  for (const id of new Set([...Object.keys(baseline.counts), ...Object.keys(current)])) {
    const recorded = baseline.counts[id] ?? 0;
    const now = current[id] ?? 0;
    if (now > recorded) growth.push({ module: id, recorded, current: now });
    else if (now < recorded) shrunk.push({ module: id, recorded, current: now });
  }
  return { status: growth.length ? "findings" : "pass", growth: growth.sort(byModule), shrunk: shrunk.sort(byModule) };
}

const refusal = (reason, refused = []) => ({ ok: false, status: "refused", reason, refused });

/**
 * The one route that writes the baseline. The first record takes the current counts; afterwards a count may only fall (an equal baseline is left
 * byte for byte as it was) and a module the baseline does not list may not appear. A missing or invalid baseline file is refused, nothing is written.
 */
export function recordContractBypassBaseline(rootDir, report) {
  const read = readBaselineFile(rootDir);
  if (read.status === "missing") return refusal(`${CONTRACT_BYPASS_BASELINE_PATH} does not exist; the baseline is recorded into the existing file`);
  if (read.status === "invalid") return refusal(read.errors.join("; "));
  const recorded = readContractBypassBaseline(rootDir);
  if (recorded.status === "invalid") return refusal(recorded.errors.join("; "));
  const counts = contractBypassCounts(report);
  if (recorded.status === "read") {
    const verdict = evaluateContractBypassRatchet(report, recorded);
    if (verdict.growth.length) return refusal(`a recorded count may only fall: ${verdict.growth.map((row) => `${row.module} ${row.recorded} -> ${row.current}`).join(", ")}`, verdict.growth);
    if (verdict.shrunk.length === 0) return { ok: true, status: "unchanged", counts, refused: [] };
  }
  const metrics = isRecord(read.value.ratchetMetrics) ? read.value.ratchetMetrics : {};
  const next = { ...read.value, ratchetMetrics: { ...metrics, ...contractBypassBaselineFields(counts) } };
  writeFileSync(read.file, `${JSON.stringify(next, null, 2)}\n`);
  return { ok: true, status: "written", counts, refused: [] };
}
