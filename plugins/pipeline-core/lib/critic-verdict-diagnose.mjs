// SPDX-License-Identifier: SUL-1.0
/**
 * Leaf Critic verdict extraction and diagnosis (`extractCriticVerdict`, `diagnoseCriticVerdict`, `lastJsonFenceBody`).
 *
 * Kept dependency-minimal (imports ONLY `node:fs` and `./schema-lite.mjs`) so `hooks/guard-dispatch-budget.mjs` can
 * validate Critic verdict writes without pulling `critic-split.mjs` / `critic-packet-preflight-read.mjs` /
 * `onboarding-continuity.mjs` into light PreToolUse calls (LAT-4).
 */
import { readFileSync } from "node:fs";
import { validateAgainstSchema } from "./schema-lite.mjs";

const VERDICT_SCHEMA = JSON.parse(readFileSync(new URL("../scripts/critic-verdict.schema.json", import.meta.url), "utf8"));

const FENCE_LINE = /^[ \t]*`{3,}([A-Za-z0-9_-]*)[ \t]*$/u;
/**
 * C27 (Claude greenfield 2026-11-09, F26): the body of the last JSON or plain fenced block of a message, or null. Fence lines are paired from the END. Pairing from the start, as a
 * single regular expression, let the closing line of an earlier ```js snippet in the report open a block that ran up to the verdict's own ```json line, so the verdict was never seen and
 * every re-issue of the same report failed alike. A fence line cannot occur inside a JSON verdict, because JSON has no raw newline inside a string, so the last two fence lines delimit it.
 */
function lastJsonFenceWithLang(text) {
  const lines = text.split(/\r?\n/u);
  const fences = lines.flatMap((line, index) => { const match = FENCE_LINE.exec(line); return match === null ? [] : [{ index, language: match[1] }]; });
  for (let close = fences.length - 1; close >= 1; close -= 2) {
    if (fences[close].language === "" && (fences[close - 1].language === "" || fences[close - 1].language.toLowerCase() === "json")) {
      return { body: lines.slice(fences[close - 1].index + 1, fences[close].index).join("\n"), language: fences[close - 1].language };
    }
  }
  return null;
}

export function lastJsonFenceBody(text) {
  return lastJsonFenceWithLang(text)?.body ?? null;
}

const VERDICT_HEADING = /^[ \t]*#{1,6}[ \t]*Verdict JSON[ \t]*:?[ \t]*$/gimu;
/**
 * C33A (consumer round 2b, 2026-11-21: a complete review was lost and a third 80-call run loomed because its verdict stood under the heading
 * "## Verdict JSON" without a code fence and with text after it): the one balanced JSON object that starts at the first "{" after the LAST
 * such heading, or null. The scan honours JSON strings and escapes, so a brace inside a string never ends the object; the text after the
 * object is ignored. The object still has to validate against the verdict schema like any other candidate.
 */
function headedVerdictBody(text) {
  let start = -1;
  for (const match of text.matchAll(VERDICT_HEADING)) start = match.index + match[0].length;
  if (start < 0) return null;
  const open = text.indexOf("{", start);
  if (open < 0) return null;
  let depth = 0;
  let inString = false;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (char === "\\") index += 1;
      else if (char === "\"") inString = false;
    } else if (char === "\"") inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && (depth -= 1) === 0) return text.slice(open, index + 1);
  }
  return null;
}

function unclosedVerdictCandidate(text) {
  const lines = text.split(/\r?\n/u);
  const fences = lines.flatMap((line, index) => { const match = FENCE_LINE.exec(line); return match === null ? [] : [{ index, language: match[1] }]; });
  if (fences.length > 0) {
    const last = fences[fences.length - 1];
    const tail = lines.slice(last.index + 1).join("\n");
    if (last.language.toLowerCase() === "json" || (last.language === "" && /"(?:findings|pass|verdict)"/u.test(tail))) return tail;
  }
  let start = -1;
  for (const match of text.matchAll(VERDICT_HEADING)) start = match.index + match[0].length;
  if (start >= 0) {
    const open = text.indexOf("{", start);
    if (open >= 0) return text.slice(open);
  }
  return null;
}

function verdictPassContradiction(verdict) {
  if (verdict?.pass !== true) return null;
  const reasons = [];
  if (verdict.findings.some(({ severity }) => severity === "blocker" || severity === "major")) reasons.push("blocker or major finding");
  if (verdict.briefing_violations.length > 0) reasons.push("briefing violation");
  if (verdict.trajectory_verdict !== "consistent") reasons.push(`trajectory_verdict ${JSON.stringify(verdict.trajectory_verdict)}`);
  return reasons.length === 0 ? null : reasons.join(" and ");
}

/**
 * The verdict a Critic returned: its whole message, else the content of the LAST JSON or plain fenced block, else (C33A) the one JSON object
 * under the last "## Verdict JSON" heading, as a schema-shaped object; otherwise null.
 */
export function extractCriticVerdict(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > 4 * 1024 * 1024) return null;
  const candidates = [text.trim()];
  const body = lastJsonFenceBody(text);
  if (body !== null) candidates.push(body);
  const headed = headedVerdictBody(text);
  if (headed !== null) candidates.push(headed);
  for (const candidate of candidates) {
    let value;
    try { value = JSON.parse(candidate); } catch { continue; }
    if (value !== null && typeof value === "object" && !Array.isArray(value) && validateAgainstSchema(value, VERDICT_SCHEMA).valid) return value;
  }
  return null;
}

/**
 * PO 4A: diagnose why a Critic verdict text succeeded or failed validation (schema field errors, pass contradiction, JSON parse error, or missing).
 * Uses the same candidate extraction order as `extractCriticVerdict`.
 */
export function diagnoseCriticVerdict(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > 4 * 1024 * 1024) {
    return { ok: false, code: "CSM-CHILD-MISSING", errors: [] };
  }
  const candidates = [{ raw: text.trim(), isJsonCandidate: false }];
  const fence = lastJsonFenceWithLang(text);
  if (fence !== null) {
    candidates.push({ raw: fence.body, isJsonCandidate: fence.language.toLowerCase() === "json" || /"(?:findings|pass|verdict)"/u.test(fence.body) });
  }
  const headed = headedVerdictBody(text);
  if (headed !== null) candidates.push({ raw: headed, isJsonCandidate: true });
  let contradictionError = null;
  let schemaErrors = null;
  let parseError = null;
  for (const { raw, isJsonCandidate } of candidates) {
    let value;
    try { value = JSON.parse(raw); } catch (err) {
      if (isJsonCandidate && parseError === null) parseError = err.message;
      continue;
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      const schemaResult = validateAgainstSchema(value, VERDICT_SCHEMA);
      if (schemaResult.valid) {
        const contradiction = verdictPassContradiction(value);
        if (contradiction === null) return { ok: true, verdict: value };
        if (contradictionError === null) contradictionError = String(contradiction);
      } else if (schemaErrors === null) {
        schemaErrors = schemaResult.errors.slice(0, 6);
      }
    }
  }
  if (contradictionError !== null) return { ok: false, code: "CSM-CHILD-INVALID", errors: [contradictionError] };
  if (schemaErrors !== null) return { ok: false, code: "CSM-CHILD-INVALID", errors: schemaErrors };
  if (parseError !== null) return { ok: false, code: "CSM-CHILD-INVALID", errors: [`JSON parse error: ${parseError}`] };
  const unclosed = unclosedVerdictCandidate(text);
  if (unclosed !== null) {
    try { JSON.parse(unclosed); } catch (err) {
      return { ok: false, code: "CSM-CHILD-INVALID", errors: [`JSON parse error: ${err.message}`] };
    }
  }
  return { ok: false, code: "CSM-CHILD-MISSING", errors: [] };
}
