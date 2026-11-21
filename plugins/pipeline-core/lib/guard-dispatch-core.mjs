// SPDX-License-Identifier: SUL-1.0
/**
 * Candidate 33 (L2-dispatch): the briefing route binding of the dispatch guard, moved byte for byte out of hooks/guard-dispatch.mjs so that lib/ files no longer import a hook.
 * hooks/guard-dispatch.mjs imports this file and re-exports the names it exported before; its residue also imports the two constants it still uses.
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDispatchSlice } from "./dispatch-policy.mjs";

// ---------------------------------------------------------------------------------------------
// Briefing route binding (see the header). ONE canonical form and ONE digest function, shared by the
// route record producer (`buildBriefingRoute`) and the guard (`evaluateBriefingRoute`): both sides call
// `briefingSha256`, so they cannot drift. Exported without side effects: importing this module never
// runs the hook body (isDirectInvocation gate below).
export const BRIEFING_ROUTE_SCHEMA = "pipeline.dispatch-briefing-route.v1";
export const BRIEFING_ROUTE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const BRIEFING_ROUTE_DIGEST = /^[a-f0-9]{64}$/u;
export const BRIEFING_ROUTE_MAX_BYTES = 4096;

/** The canonical briefing text: CRLF normalised to LF, nothing else stripped or altered. */
export function canonicalBriefing(prompt) {
  return typeof prompt === "string" ? prompt.replace(/\r\n/gu, "\n") : "";
}

/** sha256 (lowercase hex) over the UTF-8 bytes of the canonical briefing: the one digest definition. */
export function briefingSha256(prompt) {
  return createHash("sha256").update(canonicalBriefing(prompt), "utf8").digest("hex");
}

/** Repo-relative location of the route record of a slice, under the project root. */
export function briefingRoutePath(root, sliceId) {
  return join(root, "evidence", `dispatch-route-${sliceId}.json`);
}

/**
 * Provenance of a record the guard itself wrote when it admitted a Goldfish briefing (V-10, PO decision
 * 2026-10-17: latest admission wins). A record written by a route producer (role-dispatch-preflight) carries
 * no `origin` and stays authoritative: only a record with this origin may be superseded by a later admission.
 */
export const BRIEFING_ROUTE_ORIGIN_ADMISSION = "admission";

/**
 * The route record a producer writes for a dispatch: it binds `sliceId` to the digest of the briefing
 * text that will actually be sent inline. Throws on an unusable slice id or an empty briefing. The default
 * record has exactly three keys; the guard's own admission record adds one more, `origin: "admission"`.
 */
export function buildBriefingRoute({ sliceId, briefing, origin } = {}) {
  if (typeof sliceId !== "string" || !BRIEFING_ROUTE_ID.test(sliceId)) throw new TypeError("buildBriefingRoute: sliceId must be a safe slice id");
  if (typeof briefing !== "string" || briefing === "") throw new TypeError("buildBriefingRoute: briefing must be the non-empty text actually sent");
  if (origin !== undefined && origin !== BRIEFING_ROUTE_ORIGIN_ADMISSION) throw new TypeError("buildBriefingRoute: origin, when given, must be \"admission\"");
  const record = { schema: BRIEFING_ROUTE_SCHEMA, sliceId, briefingSha256: briefingSha256(briefing) };
  return origin === undefined ? record : { ...record, origin };
}

/**
 * Judges ONE inline briefing against the route record of the slice it names. Pure apart from reading
 * that one bounded file; never throws.
 *   none      no `Slice:` line, no usable root, or no route record for the slice: nothing to enforce
 *   match     the canonical inline briefing hashes to the digest the route record carries
 *   mismatch  it does not; `expected` and `observed` are both digests
 *   invalid   a route record exists but cannot be verified (unreadable, oversized, not a regular file,
 *             not an exact v1 record of this slice): refused rather than treated as "no route"
 */
export function evaluateBriefingRoute({ prompt, root } = {}) {
  try {
    const sliceId = parseDispatchSlice(prompt).sliceId;
    if (sliceId === null || typeof root !== "string" || root === "") return { status: "none" };
    const path = briefingRoutePath(root, sliceId);
    const shown = `evidence/dispatch-route-${sliceId}.json`;
    const invalid = (reason) => ({ status: "invalid", sliceId, path: shown, reason });
    let info;
    try {
      info = lstatSync(path);
    } catch (error) {
      return error?.code === "ENOENT" || error?.code === "ENOTDIR" ? { status: "none" } : invalid("the route record cannot be inspected");
    }
    if (!info.isFile() || info.size > BRIEFING_ROUTE_MAX_BYTES) return invalid("the route record is not a regular file of bounded size");
    let record;
    try {
      record = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return invalid("the route record is not readable JSON");
    }
    const keys = record !== null && typeof record === "object" && !Array.isArray(record) ? Object.keys(record).sort().join(",") : null;
    const admission = keys === "briefingSha256,origin,schema,sliceId"; // the one optional extra key
    const exact = keys === "briefingSha256,schema,sliceId" || admission;
    if (!exact || record.schema !== BRIEFING_ROUTE_SCHEMA || record.sliceId !== sliceId
      || (admission && record.origin !== BRIEFING_ROUTE_ORIGIN_ADMISSION)
      || typeof record.briefingSha256 !== "string" || !BRIEFING_ROUTE_DIGEST.test(record.briefingSha256)) {
      return invalid(`the route record is not an exact ${BRIEFING_ROUTE_SCHEMA} record of this slice`);
    }
    const observed = briefingSha256(prompt);
    const provenance = admission ? { origin: BRIEFING_ROUTE_ORIGIN_ADMISSION } : {};
    // C23 (Antigravity greenfield, F15): a native tool call drops the final newline of a long retyped text. Same single tolerance as verifyGeneratedBriefing; an ADDED newline stays a different briefing.
    const canonical = canonicalBriefing(prompt);
    const lostFinalNewline = !canonical.endsWith("\n") && briefingSha256(`${canonical}\n`) === record.briefingSha256;
    return observed === record.briefingSha256 || lostFinalNewline
      ? { status: "match", sliceId, digest: record.briefingSha256, ...provenance }
      : { status: "mismatch", sliceId, path: shown, expected: record.briefingSha256, observed, ...provenance };
  } catch {
    return { status: "invalid", sliceId: null, path: "evidence/dispatch-route-*.json", reason: "the route check itself faulted" };
  }
}
