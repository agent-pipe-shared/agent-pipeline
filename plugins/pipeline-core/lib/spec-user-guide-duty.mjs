// SPDX-License-Identifier: SUL-1.0
/**
 * User-guide duty of a non-technical audience (C71 W-U4, ADR-0105 addendum 2026-11-29).
 *
 * WHY. A greenfield app was built for a family (non-technical users) and shipped only a developer README. ADR-0105 lets a PRD name its user
 * documentation but nothing tied a named non-technical audience to a criterion. This reader makes that tie visible, as advice only.
 *
 * WHAT IT READS. Only the PRD bytes and the Spec bytes. Pure; nothing is written, run or fetched. Never infers an audience: the closed marker is the
 * only signal.
 *
 * THE CLOSED MARKERS (the same words the templates teach):
 *   PRD  `Audience: non-technical (<language>)` on a line of its own (an optional list bullet in front), outside HTML comments.
 *   Spec `[user-guide: <language>]` inside the text of a normative acceptance criterion row (outside HTML comments).
 *
 * @returns {{status: 'not-applicable'} | {status: 'covered', language: string, criterionId: string} | {status: 'missing', language: string, repair: string}}
 */
import { scanAcceptedCriterionRows } from './critic-accepted-contract.mjs';

const HTML_COMMENT = /<!--[\s\S]*?-->/gu;
const AUDIENCE_MARKER = /^[ \t]*(?:[-*][ \t]+)?Audience:[ \t]*non-technical[ \t]*\(([^()<>{}\n]+)\)/imu;
const GUIDE_MARKER = /\[user-guide:\s*([^\][<>{}]+?)\s*\]/iu;

const normalize = (language) => language.replace(/\s+/gu, ' ').trim().toLowerCase();

export const userGuideRepair = (language) => `add to the Spec an acceptance criterion tagged \`[user-guide: ${language}]\` that requires a plain-language user guide in ${language} (what the app does, how to start it, the daily tasks step by step, what to do when something goes wrong), with a \`Journeys:\` clause like any user-facing criterion, and commit it`;

/** The audience language the PRD names with the closed marker, else null. */
export function userGuideAudience(prdSource) {
  const found = AUDIENCE_MARKER.exec(String(prdSource ?? '').replace(HTML_COMMENT, ''));
  return found === null || normalize(found[1]) === '' ? null : found[1].replace(/\s+/gu, ' ').trim();
}

/** One-line open-item text of the close readback and of the readiness advisory. */
export const userGuideOpenItem = (language) => `user guide for non-technical readers in ${language}: no criterion`;

export function inspectUserGuideDuty(prdSource, specSource) {
  const language = userGuideAudience(prdSource);
  if (language === null) return { status: 'not-applicable' };
  const spec = String(specSource ?? '').replace(HTML_COMMENT, (comment) => ' '.repeat(comment.length));
  const wanted = normalize(language);
  for (const row of scanAcceptedCriterionRows(spec)) {
    if (row.normative !== true || row.valid === false || typeof row.text !== 'string') continue;
    const tag = GUIDE_MARKER.exec(row.text);
    if (tag !== null && normalize(tag[1]) === wanted) return { status: 'covered', language, criterionId: row.id };
  }
  return { status: 'missing', language, repair: userGuideRepair(language) };
}
