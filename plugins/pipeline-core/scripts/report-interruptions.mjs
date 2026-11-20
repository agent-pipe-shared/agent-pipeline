#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Local interruption reporting CLI script (C1 Slice 2).
 *
 * Reads receipts/snapshots from the local interruption store, aggregates them
 * using aggregateInterruptionReceipts, and prints either structured JSON or a
 * deterministic human summary.
 */
import { join } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { aggregateInterruptionReceipts } from "../lib/interruption-receipts.mjs";
import { checkInterruptionPromotion } from "../lib/interruption-promotion.mjs";
import { productionPorts, generateInterruptionReport } from "../lib/report-interruptions-core.mjs";
export { LOCAL_REPORT_SCHEMA, SNAPSHOT_SCHEMA, productionPorts, formatDeterministicTextReport, generateInterruptionReport } from "../lib/report-interruptions-core.mjs";

export const REPORT_RESULT_SCHEMA = "pipeline.interruption-report-result.v1";

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;
const PRIVATE_ID = /(?:^|[._:+-])(?:sk-|gh[pousr]_|github_pat_|AKIA[0-9A-Z]{16})/u;
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z?$/u;

function isValidIso(str) {
  if (typeof str !== "string" || str.length === 0) return false;
  const parsed = Date.parse(str);
  if (!Number.isFinite(parsed)) return false;
  return ISO_PATTERN.test(str);
}

function normalizeIso(str) {
  return new Date(str).toISOString();
}

function isValidId(str) {
  return typeof str === "string" && ID_PATTERN.test(str) && !PRIVATE_ID.test(str);
}

export function parseReportInterruptionsArgs(argv) {
  let root = null;
  let from = null;
  let through = null;
  let feature = null;
  let packageId = null;
  let dispatchId = null;
  let format = "json";
  let help = false;
  let writeBaseline = false;
  let promotionStatus = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--write-baseline") {
      writeBaseline = true;
    } else if (arg === "--promotion-status") {
      promotionStatus = true;
    } else if (arg === "--root") {
      i++;
      if (i >= argv.length || argv[i].startsWith("--")) {
        return { ok: false, code: "C1S-SHAPE", error: "--root requires a path" };
      }
      root = argv[i];
    } else if (arg === "--from") {
      i++;
      if (i >= argv.length || argv[i].startsWith("--")) {
        return { ok: false, code: "C1S-SHAPE", error: "--from requires an ISO timestamp" };
      }
      from = argv[i];
    } else if (arg === "--through") {
      i++;
      if (i >= argv.length || argv[i].startsWith("--")) {
        return { ok: false, code: "C1S-SHAPE", error: "--through requires an ISO timestamp" };
      }
      through = argv[i];
    } else if (arg === "--feature") {
      i++;
      if (i >= argv.length || argv[i].startsWith("--")) {
        return { ok: false, code: "C1S-SHAPE", error: "--feature requires an ID" };
      }
      feature = argv[i];
    } else if (arg === "--package") {
      i++;
      if (i >= argv.length || argv[i].startsWith("--")) {
        return { ok: false, code: "C1S-SHAPE", error: "--package requires an ID" };
      }
      packageId = argv[i];
    } else if (arg === "--dispatch") {
      i++;
      if (i >= argv.length || argv[i].startsWith("--")) {
        return { ok: false, code: "C1S-SHAPE", error: "--dispatch requires an ID" };
      }
      dispatchId = argv[i];
    } else if (arg === "--format") {
      i++;
      if (i >= argv.length || argv[i].startsWith("--")) {
        return { ok: false, code: "C1S-SHAPE", error: "--format requires a format value" };
      }
      format = argv[i];
    } else {
      return { ok: false, code: "C1S-SHAPE", error: `unrecognized argument: ${arg}` };
    }
  }

  if (help) {
    return { ok: true, help: true };
  }

  if (!root || typeof root !== "string" || root.trim() === "") {
    return { ok: false, code: "C1S-SHAPE", error: "--root is required" };
  }

  if (format !== "json" && format !== "text") {
    return { ok: false, code: "C1S-SHAPE", error: '--format must be "json" or "text"' };
  }

  if (feature !== null && !isValidId(feature)) {
    return { ok: false, code: "C1S-SHAPE", error: "invalid feature ID" };
  }
  if (packageId !== null && !isValidId(packageId)) {
    return { ok: false, code: "C1S-SHAPE", error: "invalid package ID" };
  }
  if (dispatchId !== null && !isValidId(dispatchId)) {
    return { ok: false, code: "C1S-SHAPE", error: "invalid dispatch ID" };
  }

  let fromIso = null;
  if (from !== null) {
    if (!isValidIso(from)) {
      return { ok: false, code: "C1S-SHAPE", error: "invalid --from ISO timestamp" };
    }
    fromIso = normalizeIso(from);
  }

  let throughIso = null;
  if (through !== null) {
    if (!isValidIso(through)) {
      return { ok: false, code: "C1S-SHAPE", error: "invalid --through ISO timestamp" };
    }
    throughIso = normalizeIso(through);
  }

  if (fromIso !== null && throughIso !== null && fromIso > throughIso) {
    return { ok: false, code: "C1S-SHAPE", error: "--from must precede or equal --through" };
  }

  return {
    ok: true,
    help: false,
    options: {
      root,
      from: fromIso,
      through: throughIso,
      feature,
      packageId,
      dispatchId,
      format,
      writeBaseline,
      promotionStatus,
    },
  };
}

/** Aggregate-only AC-6 baseline (ruling 15): never receipt content. Atomic temp-file + rename. */
export function writeBaseline(root, aggregate, ports = productionPorts, snapshot = null) {
  const limitations = Array.isArray(aggregate.limitations) ? [...aggregate.limitations] : [];
  const collection = snapshot?.collection;
  if (collection && collection.qualification !== "established") {
    limitations.push(`collection qualification ${collection.qualification ?? "unestablished"}: fallback collection, not a qualified source`);
  }
  if (collection && Array.isArray(collection.unsupportedSourceKinds) && collection.unsupportedSourceKinds.length > 0) {
    limitations.push(`unsupported source kinds: ${collection.unsupportedSourceKinds.join(", ")}`);
  }
  const requested = snapshot?.window;
  if (requested && (requested.start?.status === "measured" || requested.end?.status === "measured") && aggregate.coverage?.receipts !== "measured") {
    limitations.push("requested window was not observed");
  }
  const requestedWindow = requested && (requested.start?.value != null || requested.end?.value != null)
    ? {
      start: { value: requested.start?.value ?? null, status: "requested" },
      end: { value: requested.end?.value ?? null, status: "requested" },
    }
    : null;
  // Observed window: min firstObservedAt / max observedThroughAt over the receipts actually read.
  let observedStart = null;
  let observedEnd = null;
  if (aggregate.coverage?.receipts === "measured") {
    for (const receipt of snapshot?.receipts ?? []) {
      const first = receipt.firstObservedAt?.value;
      const through = receipt.observedThroughAt?.value;
      if (typeof first === "string" && (observedStart === null || first < observedStart)) observedStart = first;
      if (typeof through === "string" && (observedEnd === null || through > observedEnd)) observedEnd = through;
    }
  }
  const observedWindow = {
    start: observedStart === null ? { value: null, status: "unknown" } : { value: observedStart, status: "measured" },
    end: observedEnd === null ? { value: null, status: "unknown" } : { value: observedEnd, status: "measured" },
  };
  const baseline = {
    requestedWindow,
    window: observedWindow,
    coverage: aggregate.coverage,
    registrySha256: aggregate.registrySha256,
    scope: { featureId: null, packageId: null, dispatchId: null },
    limitations,
    generatedAt: new Date().toISOString(),
  };
  const dir = join(root, "telemetry");
  const target = join(dir, "interruption-baseline.json");
  const temp = join(dir, `.interruption-baseline.${process.pid}.tmp`);
  ports.io.mkdirSync(dir, { recursive: true });
  ports.io.writeFileSync(temp, `${JSON.stringify(baseline, null, 2)}\n`);
  ports.io.renameSync(temp, target);
  return target;
}

export function main(argv = process.argv.slice(2), ports = productionPorts) {
  try {
    const parsed = parseReportInterruptionsArgs(argv);
    if (!parsed.ok) {
      process.stderr.write(`${JSON.stringify({ schema: REPORT_RESULT_SCHEMA, status: "rejected", code: parsed.code })}\n`);
      process.exitCode = 2;
      return 2;
    }

    if (parsed.help) {
      process.stdout.write("Usage: report-interruptions.mjs --root ROOT [--from ISO] [--through ISO] [--feature ID] [--package ID] [--dispatch ID] [--format json|text] [--write-baseline] [--promotion-status]\n");
      process.exitCode = 0;
      return 0;
    }

    const o = parsed.options;
    if (o.promotionStatus) {
      if (o.writeBaseline || o.from != null || o.through != null || o.feature != null || o.packageId != null || o.dispatchId != null || o.format !== "json") {
        process.stderr.write(`${JSON.stringify({ schema: REPORT_RESULT_SCHEMA, status: "rejected", code: "APR-CLI-SHAPE" })}\n`);
        process.exitCode = 2;
        return 2;
      }
      const promotion = checkInterruptionPromotion({ root: o.root });
      process.stdout.write(`${JSON.stringify({ schema: REPORT_RESULT_SCHEMA, promotion })}\n`);
      process.exitCode = 0;
      return 0;
    }
    if (o.writeBaseline && (o.feature != null || o.packageId != null || o.dispatchId != null)) {
      process.stderr.write(`${JSON.stringify({ schema: REPORT_RESULT_SCHEMA, status: "rejected", code: "RI-BASELINE-SCOPED" })}\n`);
      process.exitCode = 2;
      return 2;
    }

    const result = generateInterruptionReport(parsed.options, ports);
    if (!result.ok) {
      process.stderr.write(`${JSON.stringify({ schema: REPORT_RESULT_SCHEMA, status: "rejected", code: result.code })}\n`);
      process.exitCode = 2;
      return 2;
    }

    if (parsed.options.writeBaseline) writeBaseline(parsed.options.root, result.report.aggregate, ports, result.report.snapshot);

    process.stdout.write(result.output);
    process.exitCode = 0;
    return 0;
  } catch {
    process.stderr.write(`${JSON.stringify({ schema: REPORT_RESULT_SCHEMA, status: "rejected", code: "C1S-IO" })}\n`);
    process.exitCode = 2;
    return 2;
  }
}

if (isDirectInvocation(import.meta.url)) main(process.argv.slice(2));
