// SPDX-License-Identifier: SUL-1.0
/**
 * C37-ENFORCE-DESIGN-AND-READER-DELTA: Generator-stamped readiness-reviewer briefings
 * (`DBG-DESIGN-REVIEW-NOT-GENERATED`) and deterministic diff-only delta artifacts
 * (`scratch/design-review/delta-r<N>.diff`) across Claude Code, Codex, and Antigravity.
 *
 * Top-level module evaluation performs zero filesystem or process I/O.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DESIGN_REVIEW_POLICY_ROUNDS, parseDesignReviewReceipt } from "./design-review-receipt.mjs";

export const DESIGN_REVIEW_BRIEFING_MARKER = "pipeline-design-review-briefing:v1";
const MARKER_LINE = /^<!-- pipeline-design-review-briefing:v1 (\{[^\r\n]+\}) -->\n/u;
const SAFE_REL_PATH = /^(?![/\\])(?!.*\.\.)(?!.*\/\/)[\x21-\x7e]{1,240}$/u;
const FEATURE_ID = /^[a-z][a-z0-9-]{0,63}$/u;
const HEX_SHA = /^[a-f0-9]{7,40}$/iu;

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

/**
 * Inspect `<root>` for an existing design-review receipt of the active feature (or any feature when `.claude/pipeline-state.json` names it).
 * Returns the repo-relative receipt path when found, else `null`.
 */
export function hasPriorDesignReviewReceipt(root) {
  if (typeof root !== "string" || root === "") return null;
  try {
    const stateFile = join(root, ".claude", "pipeline-state.json");
    let activeFeature = null;
    if (existsSync(stateFile)) {
      const state = JSON.parse(readFileSync(stateFile, "utf8"));
      if (typeof state?.activeFeature === "string" && FEATURE_ID.test(state.activeFeature)) activeFeature = state.activeFeature;
      else if (typeof state?.activeFeature?.id === "string" && FEATURE_ID.test(state.activeFeature.id)) activeFeature = state.activeFeature.id;
    }
    const candidates = activeFeature !== null ? [activeFeature] : [];
    for (const feat of candidates) {
      const reviewDir = join(root, "specs", feat, "review");
      if (!existsSync(reviewDir)) continue;
      const receipts = readdirSync(reviewDir).filter((name) => name.endsWith(".receipt.json")).sort();
      if (receipts.length > 0) return `specs/${feat}/review/${receipts[receipts.length - 1]}`;
    }
  } catch { /* ignore unreadable state */ }
  return null;
}

function computeDeltaDiffText(root, previousCommit, changedPaths) {
  if (changedPaths.length === 0) return "# No bound source document changed; withdrawal-only delta check.\n";
  if (typeof previousCommit === "string" && HEX_SHA.test(previousCommit)) {
    const res = spawnSync("git", ["-C", root, "diff", "--unified=3", previousCommit, "--", ...changedPaths], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
    if (res.status === 0 && res.stdout.trim() !== "") return res.stdout;
  }
  const fallback = spawnSync("git", ["-C", root, "diff", "--unified=3", "HEAD~1", "--", ...changedPaths], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  if (fallback.status === 0 && fallback.stdout.trim() !== "") return fallback.stdout;
  return changedPaths.map((rel) => {
    const content = readFileSync(resolve(root, rel), "utf8");
    return `--- a/${rel}\n+++ b/${rel}\n@@ changed source (${Buffer.byteLength(content, "utf8")} bytes) @@\n${content}`;
  }).join("\n");
}

export function buildDesignReviewBriefing({
  root,
  featureId,
  prdPath,
  specPath,
  companionPaths = [],
  previousPath = null,
  previousCommit = null,
  rulesetSha = "00000000",
  modelId = "<FILL_MODEL>",
  effort = "high",
  outPath = null,
  runner = null,
} = {}) {
  if (!FEATURE_ID.test(String(featureId ?? ""))) return { ok: false, code: "DRB-FEATURE-INVALID", message: `--feature ${JSON.stringify(featureId)} must match ^[a-z][a-z0-9-]{0,63}$` };
  const allPaths = [prdPath, specPath, ...companionPaths];
  if (allPaths.some((p) => typeof p !== "string" || !SAFE_REL_PATH.test(p) || !existsSync(resolve(root, p)))) {
    return { ok: false, code: "DRB-SOURCE-MISSING", message: "every --prd, --spec, and --companion path must be a safe existing repository-relative file" };
  }
  const sourceDigests = new Map(allPaths.map((p) => [p, sha256(readFileSync(resolve(root, p)))]));

  let kind = "initial";
  let round = 1;
  let previousReceiptSha256 = null;
  let bodyLines;
  let deltaDiffPath = null;
  const codexReadOnlyLines = runner === "codex"
    ? ["CODEX READ-ONLY ACCESS: Codex subagents have no separate native Read/Grep/Glob tool; use read-only shell commands (cat, sed -n, rg, head) solely to inspect the bound files above. Do not write, edit, commit, or delegate."]
    : [];

  if (previousPath !== null) {
    if (typeof previousPath !== "string" || !SAFE_REL_PATH.test(previousPath) || !existsSync(resolve(root, previousPath))) {
      return { ok: false, code: "DRB-PREVIOUS-MISSING", message: `--previous ${JSON.stringify(previousPath)} does not exist` };
    }
    const parsed = parseDesignReviewReceipt(readFileSync(resolve(root, previousPath)));
    if (!parsed.ok) return { ok: false, code: parsed.code, message: `previous receipt invalid (${parsed.code})` };
    const earlier = parsed.receipt;
    if (earlier.round >= DESIGN_REVIEW_POLICY_ROUNDS) {
      return { ok: false, code: "DRR-ROUND-CAP", message: `previous receipt is already round ${earlier.round} (max ${DESIGN_REVIEW_POLICY_ROUNDS})` };
    }
    // C66-DR (PO 2026-11-25): a pass over these very documents completes the course; no briefing for another round is made.
    const sameDocuments = allPaths.length === 2 + earlier.sources.companions.length
      && allPaths.every((p) => [earlier.sources.prd, earlier.sources.spec, ...earlier.sources.companions].some((ref) => ref.path === p && ref.sha256 === sourceDigests.get(p)));
    if (earlier.verdict === "pass" && sameDocuments) {
      return { ok: false, code: "DRR-COURSE-COMPLETE", message: "the previous receipt is a pass over unchanged PRD, Spec and companions: the design review course is complete. Next: submit-plan, then present-plan with every receipt so far (initial first). A round after a pass needs a changed document." };
    }
    kind = "delta";
    round = earlier.round + 1;
    previousReceiptSha256 = parsed.sha256;
    const prevMap = new Map([
      [earlier.sources.prd.path, earlier.sources.prd.sha256],
      [earlier.sources.spec.path, earlier.sources.spec.sha256],
      ...earlier.sources.companions.map((c) => [c.path, c.sha256]),
    ]);
    const changedPaths = allPaths.filter((p) => prevMap.get(p) !== sourceDigests.get(p));
    const unchangedPaths = allPaths.filter((p) => prevMap.get(p) === sourceDigests.get(p));
    deltaDiffPath = `scratch/design-review/delta-r${round}.diff`;
    const diffText = computeDeltaDiffText(root, previousCommit, changedPaths);
    mkdirSync(dirname(resolve(root, deltaDiffPath)), { recursive: true });
    writeFileSync(resolve(root, deltaDiffPath), diffText, "utf8");

    bodyLines = [
      `Independent readiness delta check (round ${round} of ${DESIGN_REVIEW_POLICY_ROUNDS}). Construct findings strictly from the prior open IDs and delta diff below.`,
      "",
      `FEATURE: ${featureId}`,
      `PREVIOUS RECEIPT: ${previousPath} (sha256=${previousReceiptSha256})`,
      `PRIOR OPEN BLOCKING FINDINGS: ${earlier.openFindingIds.length > 0 ? earlier.openFindingIds.join(", ") : "none"}`,
      `CHANGED SOURCES: ${changedPaths.length > 0 ? changedPaths.join(" ") : "none"}`,
      `UNCHANGED SOURCES (DO NOT MINT NEW BLOCKING FINDINGS): ${unchangedPaths.length > 0 ? unchangedPaths.join(" ") : "none"}`,
      `DELTA DIFF: ${deltaDiffPath}`,
      "",
      ...codexReadOnlyLines,
      `TASK FRAME: project design-readiness; round ${round}; mode delta;`,
      `Ruleset-SHA: ${rulesetSha}; Model: ${modelId}; effort ${effort}.`,
      "- **Tool budget (hard cap, first-class field):** ≤20 tool uses.",
    ];
  } else {
    bodyLines = [
      "Independent readiness full check (round 1). Construct findings strictly from the bound design references below.",
      "",
      `FEATURE: ${featureId}`,
      `PRD: ${prdPath}`,
      `SPEC: ${specPath}`,
      ...(companionPaths.length > 0 ? [`COMPANIONS: ${companionPaths.join(" ")}`] : []),
      "",
      ...codexReadOnlyLines,
      "TASK FRAME: project design-readiness; round 1; mode initial;",
      `Ruleset-SHA: ${rulesetSha}; Model: ${modelId}; effort ${effort}.`,
      "- **Tool budget (hard cap, first-class field):** ≤24 tool uses.",
    ];
  }

  const briefingText = stampDesignReviewBriefing(bodyLines.join("\n"), { kind, round, featureId, previousReceiptSha256 });
  const targetRel = outPath ?? `scratch/design-review/readiness-r${round}.briefing.md`;
  if (!SAFE_REL_PATH.test(targetRel) || !targetRel.startsWith("scratch/")) {
    return { ok: false, code: "DRB-OUT-INVALID", message: "--out must be a safe scratch/*.md path" };
  }
  mkdirSync(dirname(resolve(root, targetRel)), { recursive: true });
  writeFileSync(resolve(root, targetRel), briefingText, "utf8");
  return {
    ok: true,
    kind,
    round,
    briefingPath: targetRel,
    deltaDiffPath,
    briefingSha256: sha256(briefingText),
    text: briefingText,
  };
}
