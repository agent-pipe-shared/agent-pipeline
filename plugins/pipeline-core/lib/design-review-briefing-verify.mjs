// SPDX-License-Identifier: SUL-1.0
/**
 * Stdlib-only leaf for generator-stamped readiness-reviewer briefings
 * (`DBG-DESIGN-REVIEW-NOT-GENERATED`), extracted so `dispatch-policy.mjs`
 * does not pull `architecture-effective-decisions.mjs` / `onboarding-continuity.mjs`.
 *
 * Top-level module evaluation performs zero filesystem or process I/O.
 */
import { createHash } from "node:crypto";

export const DESIGN_REVIEW_BRIEFING_MARKER = "pipeline-design-review-briefing:v1";
const MARKER_LINE = /^<!-- pipeline-design-review-briefing:v1 (\{[^\r\n]+\}) -->\n/u;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function normalizeSlotBody(body) {
  return String(body ?? "")
    .replace(/\r\n/gu, "\n")
    .replace(/^Ruleset-SHA:\s*\S+;\s*Model:\s*\S+;\s*effort\s+\S+\.$/gmu, "Ruleset-SHA: <SLOT>; Model: <SLOT>; effort <SLOT>.")
    .trim();
}

export function stampDesignReviewBriefing(bodyText, meta = {}) {
  const cleanBody = String(bodyText ?? "").replace(/\r\n/gu, "\n").replace(MARKER_LINE, "").trim();
  const payload = {
    kind: meta.kind === "delta" ? "delta" : "initial",
    round: Number.isSafeInteger(meta.round) && meta.round >= 1 ? meta.round : 1,
    featureId: typeof meta.featureId === "string" ? meta.featureId : "feature",
    previousReceiptSha256: typeof meta.previousReceiptSha256 === "string" ? meta.previousReceiptSha256 : null,
    bodySha256: sha256(normalizeSlotBody(cleanBody)),
  };
  return `<!-- ${DESIGN_REVIEW_BRIEFING_MARKER} ${JSON.stringify(payload)} -->\n${cleanBody}\n`;
}

export function verifyDesignReviewBriefing(promptText) {
  const normalized = String(promptText ?? "").replace(/\r\n/gu, "\n");
  const match = MARKER_LINE.exec(normalized);
  if (match === null) {
    // C72 C2: the cause in words, so a refusal needs no source reading: the generator's own first line is what is absent.
    return { ok: false, code: "DBG-DESIGN-REVIEW-NOT-GENERATED", reason: `no generator stamp line: the prompt has no \`<!-- ${DESIGN_REVIEW_BRIEFING_MARKER} ... -->\` first line, so it was written by hand or the stamp line was dropped` };
  }
  let meta;
  try { meta = JSON.parse(match[1]); } catch {
    return { ok: false, code: "DBG-DESIGN-REVIEW-NOT-GENERATED", reason: "the generator stamp line is not valid JSON, so it was edited" };
  }
  const rest = normalized.slice(match[0].length);
  const expected = sha256(normalizeSlotBody(rest));
  if (typeof meta?.bodySha256 !== "string" || meta.bodySha256 !== expected) {
    return { ok: false, code: "DBG-DESIGN-REVIEW-NOT-GENERATED", reason: "the briefing body differs from the digest in its stamp line, so it was edited after it was generated; pass the generated text intact" };
  }
  return { ok: true, meta };
}

/** True when a prompt text explicitly claims to be a Round 2/3 delta readiness review. */
export function claimsDeltaDesignReview(promptText) {
  const text = String(promptText ?? "");
  return /\b(?:delta\s+(?:readiness|design)\s+review|design-review-[12]\.receipt\.json|delta-r[23]\.diff)\b/iu.test(text);
}
