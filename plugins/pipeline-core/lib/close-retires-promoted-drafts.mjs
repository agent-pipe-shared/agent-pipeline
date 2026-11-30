// SPDX-License-Identifier: SUL-1.0
// C72 W4-P3 (C68, Coordinator decision 2026-11-30): the feature close retires the ADR drafts its approved design promoted.
// A promoted draft pair (docs/adr/draft-<name>.md/.json) is a SIGNED SOURCE of the approved design while the design is active
// (lib/architecture-prospective-materialization.mjs binds its path and digest; a missing or changed draft is INPUT-DRIFT), so approve-plan keeps it.
// At the close the design ends, and the pair is removed, but only after the accepted ADR that replaced it exists with the same decision:
//   - the drafts come from the signed manifest rows of the approved design, never from a `draft-*` glob;
//   - "the same decision" is: the accepted Markdown and sidecar hash to the digests the row's `outputs` bind, the accepted Markdown carries the
//     draft Markdown verbatim (the shape deriveAcceptedRecords writes) and the accepted sidecar is `accepted` and binds those Markdown bytes;
//   - a draft whose accepted ADR is missing or different stops the whole retirement with a typed refusal naming it, and nothing is removed;
//   - a draft that is not the signed bytes any more is never deleted (its content would be lost): typed refusal as well.
// planPromotedDraftRetirement reads only; retirePromotedDrafts removes exactly the paths of a plan. The close writer calls the plan before its State
// write (refusing the close on a refusal), and the removal after that write succeeded, then records `retired` in the closed-feature entry.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import { inspectApprovedDesignDecisionBindings, readApprovedDesignDecisionBindingsHandle } from "./design-decision-bindings.mjs";

export const CLOSE_DRAFT_REFUSALS = Object.freeze({
  designUnreadable: "CLOSE-DRAFT-DESIGN-UNREADABLE",
  acceptedMissing: "CLOSE-DRAFT-ACCEPTED-ADR-MISSING",
  acceptedDiffers: "CLOSE-DRAFT-ACCEPTED-ADR-DIFFERS",
  draftChanged: "CLOSE-DRAFT-CHANGED",
  rowInvalid: "CLOSE-DRAFT-ROW-INVALID",
});
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const SHA256 = /^[a-f0-9]{64}$/u;
const DRAFT_PATH = /^docs\/adr\/draft-[a-z0-9][a-z0-9-]*\.(?:md|json)$/u;
const ACCEPTED_PATH = /^docs\/adr\/\d{4}-[a-z0-9][a-z0-9-]*\.(?:md|json)$/u;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const refuse = (code, detail, extra = {}) => ({ ok: false, code, detail, ...extra });

function fileAt(root, relative) {
  const target = path.resolve(root, relative);
  if (!target.startsWith(`${root}${path.sep}`)) return null;
  return existsSync(target) ? { target, bytes: readFileSync(target) } : null;
}

/** The manifest rows of the approved design of `rootDir` (the design still active), `{ ok: true, rows }` (empty when it promotes nothing) or a typed refusal. `readRows` is injectable. */
export function promotedDraftRows(rootDir, readRows = null) {
  if (readRows !== null) return readRows(rootDir);
  const root = path.resolve(rootDir);
  const subset = inspectApprovedDesignDecisionBindings({ rootDir: root, area: "architecture" });
  if (!subset.ok) return refuse(CLOSE_DRAFT_REFUSALS.designUnreadable, `the approved design's decision bindings could not be read (${subset.code ?? "unknown"}), so the promoted drafts cannot be listed`);
  if (!subset.required) return { ok: true, rows: [] };
  const read = readApprovedDesignDecisionBindingsHandle(subset.handle);
  if (!read.ok) return refuse(CLOSE_DRAFT_REFUSALS.designUnreadable, `the approved design's decision bindings could not be read (${read.code ?? "unknown"})`);
  const reference = read.binding?.prospectiveArchitecture;
  if (!object(reference)) return { ok: true, rows: [] };
  const manifest = fileAt(root, reference.path);
  if (manifest === null || sha256(manifest.bytes) !== reference.sha256) return refuse(CLOSE_DRAFT_REFUSALS.designUnreadable, `the signed prospective manifest ${reference.path} is missing or changed`);
  try { return { ok: true, rows: JSON.parse(manifest.bytes.toString("utf8")).decisions }; }
  catch { return refuse(CLOSE_DRAFT_REFUSALS.designUnreadable, `the signed prospective manifest ${reference.path} is not JSON`); }
}

const refOk = (ref, pattern) => object(ref) && typeof ref.path === "string" && pattern.test(ref.path) && SHA256.test(ref.sha256 ?? "");

/**
 * Read-only. `{ ok: true, drafts: [{ id, draft: [paths], accepted: [paths] }], remove: [paths still present] }` or `{ ok: false, code, detail, path? }`.
 * Verifies EVERY row before it answers, so one missing accepted ADR stops the whole retirement.
 */
export function planPromotedDraftRetirement({ rootDir, readRows = null } = {}) {
  const root = path.resolve(rootDir);
  const listed = promotedDraftRows(root, readRows);
  if (!listed.ok) return listed;
  if (!Array.isArray(listed.rows)) return refuse(CLOSE_DRAFT_REFUSALS.rowInvalid, "the signed prospective manifest holds no decisions list");
  const drafts = []; const remove = [];
  for (const row of listed.rows) {
    const valid = object(row) && typeof row.id === "string" && refOk(row.proposedMarkdown, DRAFT_PATH) && refOk(row.proposedSidecar, DRAFT_PATH)
      && object(row.outputs) && refOk(row.outputs.markdown, ACCEPTED_PATH) && refOk(row.outputs.sidecar, ACCEPTED_PATH)
      && row.proposedMarkdown.path.endsWith(".md") && row.proposedSidecar.path === `${row.proposedMarkdown.path.slice(0, -3)}.json`
      && row.outputs.markdown.path === `docs/adr/${row.id}.md` && row.outputs.sidecar.path === `docs/adr/${row.id}.json`;
    if (!valid) return refuse(CLOSE_DRAFT_REFUSALS.rowInvalid, `a decision row of the signed prospective manifest is malformed${typeof row?.id === "string" ? ` (${row.id})` : ""}`);
    const draftMarkdown = fileAt(root, row.proposedMarkdown.path); const draftSidecar = fileAt(root, row.proposedSidecar.path);
    const acceptedMarkdown = fileAt(root, row.outputs.markdown.path); const acceptedSidecar = fileAt(root, row.outputs.sidecar.path);
    // Nothing of this row to retire (a repeated close finds the pair already gone): the accepted ADR is not a precondition of nothing.
    if (draftMarkdown === null && draftSidecar === null) { drafts.push({ id: row.id, draft: [], accepted: [row.outputs.markdown.path, row.outputs.sidecar.path] }); continue; }
    if (acceptedMarkdown === null || acceptedSidecar === null) {
      const missing = acceptedMarkdown === null ? row.outputs.markdown.path : row.outputs.sidecar.path;
      return refuse(CLOSE_DRAFT_REFUSALS.acceptedMissing, `the draft ${row.proposedMarkdown.path} is not retired: its accepted ADR ${missing} does not exist; nothing was removed. Repair: run materialize-architecture (or restore ${missing}) before the close`, { path: row.proposedMarkdown.path, accepted: missing });
    }
    // The pair is removed only if it is still the signed bytes; edited content would be lost with the file.
    for (const [ref, file] of [[row.proposedMarkdown, draftMarkdown], [row.proposedSidecar, draftSidecar]]) {
      if (file !== null && sha256(file.bytes) !== ref.sha256) return refuse(CLOSE_DRAFT_REFUSALS.draftChanged, `the draft ${ref.path} no longer holds the signed bytes, so it is not removed; nothing was removed`, { path: ref.path });
    }
    let sidecar = null; try { sidecar = JSON.parse(acceptedSidecar.bytes.toString("utf8")); } catch { sidecar = null; }
    const draftText = draftMarkdown === null ? null : draftMarkdown.bytes.toString("utf8");
    const same = sha256(acceptedMarkdown.bytes) === row.outputs.markdown.sha256 && sha256(acceptedSidecar.bytes) === row.outputs.sidecar.sha256
      && object(sidecar) && sidecar.status === "accepted" && sidecar.id === row.id && sidecar.digest === sha256(acceptedMarkdown.bytes)
      && (draftText === null || acceptedMarkdown.bytes.toString("utf8").endsWith(draftText));
    if (!same) {
      return refuse(CLOSE_DRAFT_REFUSALS.acceptedDiffers, `the draft ${row.proposedMarkdown.path} is not retired: ${row.outputs.markdown.path} / ${row.outputs.sidecar.path} are not the accepted ADR the signed design bound (digest, status or the verbatim proposal differs); nothing was removed`, { path: row.proposedMarkdown.path, accepted: row.outputs.markdown.path });
    }
    for (const [ref, file] of [[row.proposedMarkdown, draftMarkdown], [row.proposedSidecar, draftSidecar]]) if (file !== null) remove.push(ref.path);
    drafts.push({ id: row.id, draft: [row.proposedMarkdown.path, row.proposedSidecar.path], accepted: [row.outputs.markdown.path, row.outputs.sidecar.path] });
  }
  return { ok: true, drafts, remove: [...new Set(remove)].sort() };
}

/** Removes exactly `plan.remove` (a plan from planPromotedDraftRetirement, `ok: true`); returns the sorted paths removed. A path that vanished meanwhile is skipped, any other fault throws. */
export function retirePromotedDrafts({ rootDir, plan } = {}) {
  if (!object(plan) || plan.ok !== true || !Array.isArray(plan.remove)) throw new Error("retirePromotedDrafts needs an ok plan");
  const root = path.resolve(rootDir); const removed = [];
  for (const relative of plan.remove) {
    if (!DRAFT_PATH.test(relative)) throw new Error(`refusing to remove ${relative}: not a promoted draft path`);
    const target = path.resolve(root, relative);
    if (!target.startsWith(`${root}${path.sep}`)) throw new Error(`refusing to remove ${relative}: outside the project`);
    try { unlinkSync(target); removed.push(relative); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  return removed.sort();
}
