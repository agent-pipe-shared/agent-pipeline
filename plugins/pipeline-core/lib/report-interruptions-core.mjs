// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/report-interruptions.mjs (candidate 33, slice C33-L3PB2); the script re-exports it so that every export name keeps its home.
import * as fs from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { createInterruptionStore } from "./interruption-receipt-store.mjs";
import { aggregateInterruptionReceipts, validateInterruptionReceipt } from "./interruption-receipts.mjs";
import { canonicalInvocationJson } from "./invocation-reliability.mjs";
import registry from "../config/interruption-registry.v1.json" with { type: "json" };

export const LOCAL_REPORT_SCHEMA = "pipeline.interruption-local-report.v1";

export const SNAPSHOT_SCHEMA = "pipeline.interruption-store-snapshot.v1";

export const productionPorts = Object.freeze({
  storeFactory: createInterruptionStore,
  aggregate: aggregateInterruptionReceipts,
  validateReceipt: validateInterruptionReceipt,
  registry,
  io: fs,
});

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function formatDeterministicTextReport({ snapshot, aggregate }) {
  const lines = [
    "=== Interruption Report (local) ===",
    `Schema: ${LOCAL_REPORT_SCHEMA}`,
    `Store ID: ${snapshot.storeId}`,
    `Window: ${snapshot.window.start.value ?? "unknown"} .. ${snapshot.window.end.value ?? "unknown"}`,
    `Scope: feature=${snapshot.scope.featureId ?? "any"}, package=${snapshot.scope.packageId ?? "any"}, dispatch=${snapshot.scope.dispatchId ?? "any"}`,
    `Coverage: receipts=${snapshot.coverage.receipts}, followup=${snapshot.coverage.followup}`,
    "",
    "Totals:",
    `  Events: ${aggregate.totals.eventCount.value} (${aggregate.totals.eventCount.status})`,
    `  Episodes: ${aggregate.totals.episodeCount.value} (${aggregate.totals.episodeCount.status})`,
    `  Resolved: ${aggregate.totals.resolvedCount.value} (${aggregate.totals.resolvedCount.status})`,
    `  Unresolved: ${aggregate.totals.unresolvedCount.value} (${aggregate.totals.unresolvedCount.status})`,
    `  Terminal: ${aggregate.totals.terminalCount.value} (${aggregate.totals.terminalCount.status})`,
    `  Skipped: ${aggregate.totals.skippedCount.value} (${aggregate.totals.skippedCount.status})`,
    `  Unavailable: ${aggregate.totals.unavailableCount.value} (${aggregate.totals.unavailableCount.status})`,
    `  Unknown: ${aggregate.totals.unknownCount.value} (${aggregate.totals.unknownCount.status})`,
    `  Unassessed: ${aggregate.totals.unassessedCount.value} (${aggregate.totals.unassessedCount.status})`,
    "",
    "Categories:",
  ];
  if (!aggregate.categoryRanking || aggregate.categoryRanking.length === 0) {
    lines.push("  (none)");
  } else {
    for (const cat of aggregate.categoryRanking) {
      lines.push(`  - ${cat.category}: ${cat.episodeCount.value} (${cat.episodeCount.status}) episodes, ${cat.repeatCount.value} (${cat.repeatCount.status}) repeats`);
    }
  }
  return lines.join("\n") + "\n";
}

export function generateInterruptionReport(options, ports = productionPorts) {
  const { root, from, through, feature, packageId, dispatchId, format } = options;

  let store;
  try {
    store = ports.storeFactory({ root });
  } catch {
    return { ok: false, code: "C1S-SHAPE" };
  }

  const window = {
    start: { value: from ?? null, status: from ? "measured" : "unknown" },
    end: { value: through ?? null, status: through ? "measured" : "unknown" },
  };
  const scope = {
    featureId: feature ?? null,
    packageId: packageId ?? null,
    dispatchId: dispatchId ?? null,
  };

  let snapResult;
  try {
    snapResult = store.readSnapshot({ window, scope });
  } catch {
    return { ok: false, code: "C1S-IO" };
  }

  let snapshot;
  if (snapResult?.ok === true && snapResult.snapshot) {
    const rawReceipts = snapResult.snapshot.receipts;
    const filteredReceipts = rawReceipts.filter((receipt) => {
      if (feature !== null && receipt.scope?.featureId !== feature) return false;
      if (packageId !== null && receipt.scope?.packageId !== packageId) return false;
      if (dispatchId !== null && receipt.scope?.dispatchId !== dispatchId) return false;
      if (from !== null && receipt.observedThroughAt?.value !== null && receipt.observedThroughAt.value < from) return false;
      if (through !== null && receipt.observedThroughAt?.value !== null && receipt.observedThroughAt.value > through) return false;
      return true;
    });
    filteredReceipts.sort((a, b) => a.eventId.localeCompare(b.eventId));
    snapshot = {
      ...snapResult.snapshot,
      window,
      scope,
      receipts: filteredReceipts,
    };
    snapshot.snapshotSha256 = sha256(Buffer.from(canonicalInvocationJson(snapshot), "utf8"));
  } else {
    if (snapResult?.code && ["C1S-NOT-FOUND", "C1S-ROOT", "C1S-LOCKED", "C1S-PLATFORM", "C1S-IO"].includes(snapResult.code)) {
      return { ok: false, code: snapResult.code };
    }

    const storeCommitPath = join(root, "evidence/interruption-collection/store/commit.json");
    const storeMetaPath = join(root, "evidence/interruption-collection/store/metadata.json");
    const lockPath = join(root, "evidence/interruption-collection/.writer-lock");

    let lockExists = false;
    try {
      lockExists = ports.io.existsSync(lockPath);
    } catch {
      return { ok: false, code: "C1S-IO" };
    }
    if (lockExists) {
      return { ok: false, code: "C1S-LOCKED" };
    }

    let hasStoreCommit = false;
    try {
      hasStoreCommit = ports.io.existsSync(storeCommitPath);
    } catch {
      return { ok: false, code: "C1S-IO" };
    }
    if (!hasStoreCommit) {
      return { ok: false, code: snapResult?.code || "C1S-NOT-FOUND" };
    }

    let storeMeta;
    let storeCommitBytes;
    try {
      storeMeta = JSON.parse(ports.io.readFileSync(storeMetaPath, "utf8"));
      storeCommitBytes = ports.io.readFileSync(storeCommitPath);
    } catch {
      return { ok: false, code: "C1S-CORRUPT" };
    }
    if (!storeMeta || storeMeta.schema !== "pipeline.interruption-store.v1" || !storeMeta.storeId) {
      return { ok: false, code: "C1S-CORRUPT" };
    }

    const sourceEntries = [
      {
        kind: "store",
        id: "store-definition",
        entrySha256: sha256(storeCommitBytes),
      },
    ];

    const entriesDir = join(root, "evidence/interruption-collection/entries");
    if (ports.io.existsSync(entriesDir)) {
      let entryDirs;
      try {
        entryDirs = ports.io.readdirSync(entriesDir);
      } catch {
        return { ok: false, code: "C1S-IO" };
      }
      for (const dirName of entryDirs) {
        const dirPath = join(entriesDir, dirName);
        const metaPath = join(dirPath, "metadata.json");
        const commitPath = join(dirPath, "commit.json");
        if (ports.io.existsSync(commitPath) && ports.io.existsSync(metaPath)) {
          try {
            const meta = JSON.parse(ports.io.readFileSync(metaPath, "utf8"));
            const commitBytes = ports.io.readFileSync(commitPath);
            if (meta && meta.operationId) {
              sourceEntries.push({
                kind: "operation",
                id: meta.operationId,
                entrySha256: sha256(commitBytes),
              });
            }
          } catch {
            return { ok: false, code: "C1S-CORRUPT" };
          }
        }
      }
    }

    const receiptsDir = join(root, "evidence/interruption-receipts");
    const allReceipts = [];
    const diagnostics = [];
    if (ports.io.existsSync(receiptsDir)) {
      let receiptDirs;
      try {
        receiptDirs = ports.io.readdirSync(receiptsDir);
      } catch {
        return { ok: false, code: "C1S-IO" };
      }
      for (const dirName of receiptDirs) {
        const dirPath = join(receiptsDir, dirName);
        const commitPath = join(dirPath, "commit.json");
        const receiptPath = join(dirPath, "receipt.json");
        if (!ports.io.existsSync(commitPath)) {
          if (!diagnostics.includes("C1S-INCOMPLETE")) diagnostics.push("C1S-INCOMPLETE");
          continue;
        }
        if (!ports.io.existsSync(receiptPath)) {
          return { ok: false, code: "C1S-CORRUPT" };
        }
        let receipt;
        let commitBytes;
        try {
          receipt = JSON.parse(ports.io.readFileSync(receiptPath, "utf8"));
          commitBytes = ports.io.readFileSync(commitPath);
        } catch {
          return { ok: false, code: "C1S-CORRUPT" };
        }
        const val = ports.validateReceipt(receipt, ports.registry);
        if (!val.ok) {
          return { ok: false, code: "C1S-CORRUPT" };
        }
        allReceipts.push(receipt);
        sourceEntries.push({
          kind: "receipt",
          id: receipt.eventId,
          entrySha256: sha256(commitBytes),
        });
      }
    }

    sourceEntries.sort((a, b) => {
      const k = a.kind.localeCompare(b.kind);
      return k !== 0 ? k : a.id.localeCompare(b.id);
    });
    const entrySetSha256 = sha256(Buffer.from(canonicalInvocationJson(sourceEntries), "utf8"));

    const filteredReceipts = allReceipts.filter((receipt) => {
      if (feature !== null && receipt.scope?.featureId !== feature) return false;
      if (packageId !== null && receipt.scope?.packageId !== packageId) return false;
      if (dispatchId !== null && receipt.scope?.dispatchId !== dispatchId) return false;
      if (from !== null && receipt.observedThroughAt?.value !== null && receipt.observedThroughAt.value < from) return false;
      if (through !== null && receipt.observedThroughAt?.value !== null && receipt.observedThroughAt.value > through) return false;
      return true;
    });
    filteredReceipts.sort((a, b) => a.eventId.localeCompare(b.eventId));

    snapshot = {
      schema: SNAPSHOT_SCHEMA,
      storeId: storeMeta.storeId,
      window,
      scope,
      receipts: filteredReceipts,
      coverage: { receipts: "unknown", followup: "unknown" },
      collection: {
        qualification: "unestablished",
        supportedSources: ["critic-dispatch-preflight"],
        unsupportedSourceKinds: [
          "authority-wait",
          "dispatch-observer",
          "guard-observation",
          "lifecycle-boundary",
          "readiness-observer",
          "terminal-decision",
        ],
        diagnostics: diagnostics.sort(),
        entrySetSha256,
      },
      sourceEntries,
    };
    snapshot.snapshotSha256 = sha256(Buffer.from(canonicalInvocationJson(snapshot), "utf8"));
  }

  let aggResult;
  try {
    aggResult = ports.aggregate({
      receipts: snapshot.receipts,
      window: snapshot.window,
      coverage: snapshot.coverage,
    }, ports.registry);
  } catch {
    return { ok: false, code: "C1S-AGGREGATE" };
  }

  if (!aggResult.ok) {
    return { ok: false, code: "C1S-AGGREGATE" };
  }

  const aggregate = aggResult.aggregate;
  const report = {
    schema: LOCAL_REPORT_SCHEMA,
    snapshot,
    aggregate,
  };

  const output = format === "text"
    ? formatDeterministicTextReport({ snapshot, aggregate })
    : `${JSON.stringify(report, null, 2)}\n`;

  return { ok: true, format, output, report };
}
