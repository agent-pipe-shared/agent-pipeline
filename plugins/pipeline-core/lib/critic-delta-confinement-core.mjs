// SPDX-License-Identifier: SUL-1.0
/**
 * C37-ENFORCE-SURGICAL-CRITIC-DELTA: Pure, deterministic, idempotent hunk-confinement core for
 * Round >= 2 Delta Critic verdicts (`CRL-DELTA-FINDING-OUTSIDE-HUNKS`).
 *
 * Imports ZERO fs or child_process modules so `critic-source-return.mjs` and `session-critic-finalizer.mjs`
 * share the exact same pure function and seal identical `verdictSha256` digests across Claude, Codex,
 * and Antigravity.
 */

export const CRITIC_DELTA_TARGETS_SCHEMA = "pipeline.critic-delta-targets.v1";
export const DELTA_HUNK_CONTEXT_MARGIN = 15;
export const QUARANTINE_NOTE_PREFIX = "CRL-DELTA-FINDING-OUTSIDE-HUNKS:";

const PARTIAL_REVIEW = /pass\/fail withheld|partial review/iu;
// Matches repo-relative file citations such as `src/foo.ts:42`, `src/foo.ts:42-50`, or `lib/bar.mjs` (requires a slash or known code/doc extension).
const FILE_LINE_CITATION = /(?<![A-Za-z0-9_./-])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+|[A-Za-z0-9_-]+\.(?:mjs|cjs|js|jsx|ts|tsx|py|go|rs|java|kt|cs|rb|php|sh|json|ya?ml|toml|md))(?::(\d+)(?:-(\d+))?)?(?![A-Za-z0-9_/-])/gu;

/** Parse `{ path, lineStart, lineEnd }[]` citations from a finding's `evidence`, `gap`, or `location` strings. */
export function extractFindingCitations(finding) {
  const text = `${String(finding?.evidence ?? "")}\n${String(finding?.gap ?? "")}\n${String(finding?.location ?? "")}`;
  const citations = [];
  for (const match of text.matchAll(FILE_LINE_CITATION)) {
    const path = match[1].replace(/^\.\//u, "");
    if (path.startsWith("http") || path.includes("..")) continue;
    const start = match[2] !== undefined ? Number(match[2]) : null;
    const end = match[3] !== undefined ? Number(match[3]) : start;
    citations.push({
      path,
      lineStart: Number.isSafeInteger(start) && start > 0 ? start : null,
      lineEnd: Number.isSafeInteger(end) && end >= (start ?? 1) ? end : (Number.isSafeInteger(start) ? start : null),
    });
  }
  return citations;
}

function rangesOverlap(aStart, aEnd, bStart, bEnd, margin = DELTA_HUNK_CONTEXT_MARGIN) {
  return aStart <= bEnd + margin && aEnd >= Math.max(1, bStart - margin);
}

/**
 * Decide whether a single finding on a Delta round (`round >= 2`, `impactAmbiguous !== true`) falls inside
 * the changed diff hunks (`±15` lines), a declared `directConsequencePaths` call site, or a prior open target.
 */
export function isFindingWithinDeltaScope(finding, deltaScope) {
  if (!deltaScope || typeof deltaScope !== "object") return true;
  const changedPaths = Array.isArray(deltaScope.changedPaths) ? deltaScope.changedPaths : [];
  if (changedPaths.length === 0) return true;
  const citations = extractFindingCitations(finding);
  if (citations.length === 0) return true;

  const changedSet = new Set(changedPaths);
  const directSet = new Set(Array.isArray(deltaScope.directConsequencePaths) ? deltaScope.directConsequencePaths : []);
  const targets = Array.isArray(deltaScope.targets) ? deltaScope.targets : [];
  const hunksByPath = new Map();
  for (const hunk of Array.isArray(deltaScope.diffHunks) ? deltaScope.diffHunks : []) {
    if (typeof hunk?.path !== "string") continue;
    const list = hunksByPath.get(hunk.path) ?? [];
    list.push(hunk);
    hunksByPath.set(hunk.path, list);
  }

  // 1. Direct consequence call site or prior open target path/line match is always in scope.
  for (const cite of citations) {
    if (directSet.has(cite.path)) return true;
    for (const target of targets) {
      if (target?.path === cite.path) {
        if (cite.lineStart === null || target.lineStart === null || target.lineStart === undefined) return true;
        if (rangesOverlap(cite.lineStart, cite.lineEnd ?? cite.lineStart, target.lineStart, target.lineEnd ?? target.lineStart)) return true;
      }
    }
  }

  // 2. At least one cited path must belong to `changedPaths`.
  const touchedCitations = citations.filter((cite) => changedSet.has(cite.path));
  if (touchedCitations.length === 0) return false;

  // 3. When explicit line numbers AND diff hunks exist for all touched citations, require at least one to overlap a hunk (±15 lines).
  const checkableWithLines = touchedCitations.filter((cite) => cite.lineStart !== null && (hunksByPath.get(cite.path)?.length ?? 0) > 0);
  const touchedWithoutLinesOrHunks = touchedCitations.filter((cite) => cite.lineStart === null || (hunksByPath.get(cite.path)?.length ?? 0) === 0);
  if (touchedWithoutLinesOrHunks.length > 0) return true;

  for (const cite of checkableWithLines) {
    const hunks = hunksByPath.get(cite.path) ?? [];
    for (const hunk of hunks) {
      const newStart = Number.isSafeInteger(hunk.newStart) ? hunk.newStart : 1;
      const newEnd = newStart + Math.max(1, Number.isSafeInteger(hunk.newLines) ? hunk.newLines : 1) - 1;
      const oldStart = Number.isSafeInteger(hunk.oldStart) ? hunk.oldStart : newStart;
      const oldEnd = oldStart + Math.max(1, Number.isSafeInteger(hunk.oldLines) ? hunk.oldLines : 1) - 1;
      if (rangesOverlap(cite.lineStart, cite.lineEnd ?? cite.lineStart, newStart, newEnd)
        || rangesOverlap(cite.lineStart, cite.lineEnd ?? cite.lineStart, oldStart, oldEnd)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Pure, idempotent delta verdict confinement: strips out-of-hunk newly opened findings on Delta rounds,
 * records a single prose-free audit note in `deliberately_not_flagged`, and recomputes `pass` when all
 * remaining blocker/major findings were out-of-hunk noise.
 */
export function constrainDeltaVerdictToDiffHunks(verdict, deltaScope) {
  if (!verdict || typeof verdict !== "object" || !Array.isArray(verdict.findings) || !deltaScope || typeof deltaScope !== "object") {
    return { verdict, quarantinedOutOfScopeCount: 0 };
  }
  const kept = [];
  let newlyQuarantined = 0;
  for (const finding of verdict.findings) {
    if (isFindingWithinDeltaScope(finding, deltaScope)) kept.push(finding);
    else newlyQuarantined += 1;
  }
  const existingNotes = Array.isArray(verdict.deliberately_not_flagged) ? verdict.deliberately_not_flagged : [];
  const priorNoteMatch = existingNotes.map((entry) => /^CRL-DELTA-FINDING-OUTSIDE-HUNKS: (\d+) /u.exec(String(entry))).find(Boolean);
  const priorQuarantined = priorNoteMatch ? Number(priorNoteMatch[1]) : 0;
  const totalQuarantined = priorQuarantined + newlyQuarantined;
  if (newlyQuarantined === 0) {
    return { verdict, quarantinedOutOfScopeCount: totalQuarantined };
  }
  const cleanedNotes = existingNotes.filter((entry) => !String(entry).startsWith(QUARANTINE_NOTE_PREFIX));
  const rangeLabel = `${String(deltaScope.base ?? "").slice(0, 12)}..${String(deltaScope.candidate ?? "").slice(0, 12)}`;
  cleanedNotes.push(`${QUARANTINE_NOTE_PREFIX} ${totalQuarantined} out-of-hunk finding(s) outside diff ${rangeLabel} quarantined by enforcement layer`);

  const hasBlocking = kept.some(({ severity }) => severity === "blocker" || severity === "major");
  const violations = Array.isArray(verdict.briefing_violations) ? verdict.briefing_violations : [];
  const partial = PARTIAL_REVIEW.test(`${verdict.trajectory_evidence ?? ""}\n${cleanedNotes.join("\n")}`);
  const nextPass = verdict.pass === true
    ? true
    : (!hasBlocking && violations.length === 0 && verdict.trajectory_verdict === "consistent" && !partial);

  return {
    verdict: {
      ...verdict,
      findings: kept,
      deliberately_not_flagged: cleanedNotes,
      pass: nextPass,
    },
    quarantinedOutOfScopeCount: totalQuarantined,
  };
}
