// SPDX-License-Identifier: SUL-1.0
// Test support (C75 Q, GW-12 follow-up). `submit-plan` of an epic or feature plan refuses (PLAN-SUBMIT-REVIEW-MISSING / -STALE) unless a design review
// receipt of the feature exists over the CURRENT PRD and Spec bytes. A test fixture that reaches a real submit-plan writes one with this helper, after
// the final PRD and Spec bytes are on disk: the receipt is the library's own bytes (createDesignReviewReceipt), written next to the PRD where the
// review course puts it. The refusal is never stubbed; a fixture whose PRD or Spec changes afterwards writes a new receipt for the new bytes.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDesignReviewReceipt } from "./design-review-receipt.mjs";

const sha256Of = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * @param {{ root: string, featureId: string, prdPath: string, specPath: string, round?: number, previous?: { path: string, bytes: Uint8Array } | null }} input
 *   `root` is the project directory, `prdPath` / `specPath` are repository-relative with forward slashes (the fixture's own plan and spec paths).
 * @returns {{ path: string, bytes: Uint8Array }} the receipt written (repository-relative path), `previous`-shaped for a later round
 */
export function writeCurrentDesignReviewReceipt({ root, featureId, prdPath, specPath, round = 1, previous = null }) {
  const directory = prdPath.includes("/") ? prdPath.slice(0, prdPath.lastIndexOf("/")) : ".";
  const sourceOf = (path) => ({ path, sha256: sha256Of(readFileSync(join(root, path))) });
  const created = createDesignReviewReceipt({
    featureId, previous, reviewedAt: "2026-08-27T09:00:00.000Z", reviewer: { runner: "codex", model: "gpt-6-luna" },
    sources: { prd: sourceOf(prdPath), spec: sourceOf(specPath), companions: [] },
    report: { path: `${directory}/design-review-${round}.md`, sha256: sha256Of(Buffer.from(`report ${featureId} ${round}\n`)) },
    openFindingIds: [],
  });
  if (!created.ok) throw new Error(`fixture design review receipt refused: ${JSON.stringify(created)}`);
  const path = `${directory}/design-review-${round}.receipt.json`;
  writeFileSync(join(root, path), created.bytes);
  return { path, bytes: created.bytes };
}
