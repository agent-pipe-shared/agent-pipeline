// SPDX-License-Identifier: SUL-1.0
// Guard module "slice-queue-support" (layer 0), split out of slice-queue.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { isSafeTaskId } from "./dispatch-record.mjs";

export const SLICE_QUEUE_SCHEMA = "pipeline.slice-queue.v1";

export const ITEM_QUEUE_SCHEMA = "pipeline.slice-queue.v2";

export const SLICE_STATES = Object.freeze(["ready", "hold-po", "blocked-external", "deferred", "cancelled"]);

export const SLICE_TIERS = Object.freeze(["mechanic", "implementor", "deep", "critic"]);

export const COMMIT_MODES = Object.freeze(["host-commit", "worktree", "diff-only", "self-commit"]);

export const LOAD_CLASSES = Object.freeze(["light", "test-heavy"]);

/** D75: why a slice was cancelled. A later re-dispatch is decided from the class, never from the free-text reason. */
export const CANCEL_CLASSES = Object.freeze(["budget", "wrong-premise", "review-defect", "integrated-elsewhere", "superseded"]);

/** What a cancelled row without a class (cancelled before D75) is reported as; it is never an accepted input value. */
export const UNCLASSIFIED_CANCEL = "unclassified";

/** One line per class: what it asserts and what follows for a re-dispatch. Shown in every refusal so a fresh agent learns the vocabulary from the message alone. */
export const CANCEL_CLASS_HELP = Object.freeze({
  budget: "the Goldfish ran out of tool budget; the work itself is sound, so re-dispatch with a continuation card",
  "wrong-premise": "the briefing rested on a false premise; run recon and rewrite the briefing before any re-dispatch",
  "review-defect": "an independent review found the delivered work defective; re-dispatch with the review findings in the briefing",
  "integrated-elsewhere": "the work already landed through another slice or commit; do not re-dispatch it",
  superseded: "a newer slice or decision replaces it; do not re-dispatch it",
});

/** Validates a cancel class. A missing, empty, unknown or non-string value (including the reserved word `unclassified`) is refused SQ-CANCEL-CLASS with a repair. */
export function checkCancelClass(value) {
  if (typeof value === "string" && CANCEL_CLASSES.includes(value)) return { ok: true, cancelClass: value };
  const shown = value === undefined || value === null ? "none" : JSON.stringify(value)?.slice(0, 40);
  return {
    ok: false,
    code: "SQ-CANCEL-CLASS",
    reason: `a cancel needs a reason class, one of ${CANCEL_CLASSES.join("|")}; got ${shown}`,
    repair: `give the class that says why the slice ends: ${CANCEL_CLASSES.map((name) => `${name} (${CANCEL_CLASS_HELP[name]})`).join("; ")}`,
  };
}

/** ADR-0097: the closed red-before proof of a maintenance delivery: a pre-approval red Verify receipt, or the PO's labelled acknowledgement. */
export function validRedProof(value) {
  if (!isObject(value) || typeof value.ref !== "string" || value.ref === "" || value.ref.length > 200) return false;
  const keys = Object.keys(value).sort().join(",");
  if (value.kind === "verify-receipt") return keys === "kind,ref" && /^[a-f0-9]{64}$/u.test(value.ref);
  if (value.kind === "po-acknowledgement") return keys === "kind,label,mode,ref" && ["signature", "chat-attributed-unattested"].includes(value.mode) && typeof value.label === "string" && value.label !== "";
  return false;
}

export const DEFAULT_MAX_ATTEMPTS = 2;

/** C68 D17: the serial depth a slice plan may reach before a human or the Elephant must say so (`add --max-serial-depth <n>` raises it, 1 to the limit). */
export const DEFAULT_MAX_SERIAL_DEPTH = 3;
export const MAX_SERIAL_DEPTH_LIMIT = 16;

/**
 * C75 G R-23: the ONE definition of serial depth. The queue (`add`, `wave`, the SQ-SERIAL-DEPTH warning) and the module slice proposal both measure it with
 * `sliceSerialDepth` below and both print this text in their refusal, so the architecture side and the queue side can no longer be read as two counts.
 */
export const SERIAL_DEPTH_DEFINITION = "serial depth = the longest dependsOn chain counted in slices, over the slices that are not done or cancelled; slices that write the same file are one bundled slice, and a `releases` edge counts as a dependency";

/**
 * C68 D17: the serial depth of a slice plan = the longest `dependsOn` chain over the non-terminal slices, counted in slices, and one such chain
 * (`criticalPath`, root first). Among equally long chains the lexicographically first list of ids wins (the planner's tie-break), so the answer
 * is deterministic. `slices` are `{ id, dependsOn?, terminal? }`; a terminal slice is neither counted nor a link, an unknown dependency is ignored
 * and a cycle (the validator's SQ-DEP-CYCLE error) only has to terminate. Pure.
 */
export function sliceSerialDepth(slices) {
  const live = new Map(slices.filter((entry) => entry.terminal !== true).map((entry) => [entry.id, entry]));
  const earlier = (left, right) => {
    for (let index = 0; index < Math.min(left.length, right.length); index += 1) if (left[index] !== right[index]) return left[index] < right[index];
    return false;
  };
  const better = (candidate, best) => candidate.length > best.length || (candidate.length === best.length && earlier(candidate, best));
  const memo = new Map();
  const visiting = new Set();
  const chainTo = (id) => {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return [];
    visiting.add(id);
    let best = [];
    for (const dependency of live.get(id).dependsOn ?? []) {
      if (!live.has(dependency)) continue;
      const candidate = chainTo(dependency);
      if (better(candidate, best)) best = candidate;
    }
    visiting.delete(id);
    const chain = [...best, id];
    memo.set(id, chain);
    return chain;
  };
  let criticalPath = [];
  for (const id of [...live.keys()].sort()) {
    const chain = chainTo(id);
    if (better(chain, criticalPath)) criticalPath = chain;
  }
  return { depth: criticalPath.length, criticalPath };
}

/**
 * C75 N1 (T-D1): the PO's chat approval of ONE serial depth above the cap, kept in the one existing private approval store (lib/critical-action-authorization.mjs) under this kind,
 * labelled chat-attributed-unattested (an attribution record, never a proof). It is bound to the plan (`serialDepthPlanSha256`) and to the exact depth; a changed plan or a greater depth
 * is another subject, so the record no longer covers it and the refusal returns with the command for the new subject. The pure parts live here; reading and writing the store is
 * `readSerialDepthApproval` / `recordSerialDepthApproval` in lib/slice-queue.mjs.
 */
export const SERIAL_DEPTH_APPROVAL_KIND = "approve-serial-depth";
export const SERIAL_DEPTH_APPROVAL_LABEL = "PO approval of a serial depth above the cap (chat, attribution only)";

/**
 * The plan digest both the module slice proposal and the queue compute from `{ id, dependsOn, terminal? }` rows (the same rows `sliceSerialDepth` measures): the slices that are not
 * terminal, each with the dependencies that are themselves live, sorted by id. Delivering a slice that is not on the longest chain changes the digest (a smaller plan is another plan).
 */
export function serialDepthPlanSha256(slices) {
  const live = slices.filter((entry) => entry.terminal !== true);
  const ids = new Set(live.map((entry) => entry.id));
  const rows = live.map((entry) => [entry.id, [...new Set(entry.dependsOn ?? [])].filter((dependency) => ids.has(dependency)).sort()]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

/** The one command a refusal names; the PO's name is the PO's to give (never invented), the stored operator label stands in when `--by` is left out. */
export function serialDepthApprovalCommand({ planSha256, depth }) {
  return `node <plugin-root>/scripts/slice-queue.mjs approve-serial-depth --plan-sha256 ${planSha256} --depth ${depth} --po-confirmed-in-chat --by "<the name the PO gives>"`;
}

/** The fields every serial-depth refusal adds (queue and proposal alike): the subject (plan digest, depth, chain) and the single command, with the order to follow. */
export function serialDepthApprovalOffer({ planSha256, depth, criticalPath }) {
  const approveCommand = serialDepthApprovalCommand({ planSha256, depth });
  return {
    planSha256,
    approveCommand,
    repair: `first bundle the slices of this chain that write the same file into one slice (--max-serial-depth alone never raises the cap); when the chain is a real provider-before-consumer order, put the chain (${criticalPath.join(" -> ")}) and its depth ${depth} to the PO in chat, and only after the PO confirmed it there run exactly this one command (it records the chat approval bound to this plan and this depth): ${approveCommand} -- then repeat the refused command. A changed plan or a greater depth needs a new approval, with a new command`,
  };
}

/** The newest approval of `envelopes` (private-store records of the kind) that covers exactly this plan digest and this depth, or null. Pure. */
export function serialDepthApprovalCovering(envelopes, { planSha256, depth }) {
  for (const envelope of [...(Array.isArray(envelopes) ? envelopes : [])].reverse()) {
    const approval = envelope?.approval;
    if (isObject(approval) && approval.kind === SERIAL_DEPTH_APPROVAL_KIND && approval.mode === "chat-attributed-unattested" && approval.planSha256 === planSha256 && approval.depth === depth) return approval;
  }
  return null;
}

/** Same value as fanout-ledger.mjs `DEFAULT_STALE_AFTER_MINUTES` (pinned by a test). */
export const DEFAULT_STALE_AFTER_MINUTES = 20;

/** Outcomes (normalised) of a terminal record that did NOT deliver: the slice returns to ready with attempts+1. */
export const HANDBACK_OUTCOMES = Object.freeze(["partial", "completed-no-delivery", "stopped-without-commit", "failed", "aborted", "error"]);

export const HANDBACK_CLASSIFICATIONS = Object.freeze(["completed-undelivered", "stopped-without-commit"]);

/** Files only the Elephant writes after slices land (ADR-0080 PSP-1 denylist, made concrete). */
export const DEFAULT_SHARED_SURFACES = Object.freeze([
  "docs/state.md",
  "docs/state-archive/",
  "docs/adr/README.md",
  "backlog/index.json",
  "backlog/STATUS.md",
  "backlog/transitions*.ndjson",
  "docs/*handover*",
  "specs/*/*handover*",
  "specs/*/*acceptance-matrix*",
  "specs/*/*tracking-matrix*",
]);

/** Paths whose slice needs a critic follow-up slice (hook / guard / security / architecture). */
export const DEFAULT_CRITICAL_PATH_PATTERNS = Object.freeze([
  "(^|/)hooks?/",
  "(^|/)guard[^/]*",
  "(^|/)security[^/]*",
  "(^|/)architecture[^/]*",
]);

export const MINUTE_MS = 60_000;

// One bound for every reader and writer of a delivery course. Each admitted item adds a slice and the
// queue only grows during a feature, so 1 MiB was reached in practice (583 slices).
export const SLICE_QUEUE_MAX_BYTES = 16 * 1024 * 1024;

export const MAX_QUEUE_BYTES = SLICE_QUEUE_MAX_BYTES;

export const MAX_SCOPE_LENGTH = 512;

const MAX_ALTERNATIVES = 64;

export const GLOB_CHARS = /[*?[]/u;

export const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u;

export const FEATURE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

export const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;

export const TEST_LOOKING = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[a-z0-9]+$/iu;

export const TOP_KEYS = new Set(["schema", "feature", "defaults", "limits", "monoliths", "slices"]);

export const DEFAULT_KEYS = new Set(["commitMode", "tier", "loadClass"]);

export const LIMIT_KEYS = new Set(["deadline", "maxAttemptsPerSlice"]);

export const SLICE_KEYS = new Set(["id", "title", "state", "holdReason", "dependsOn", "releases", "writeScope", "readScope", "tier", "tierReason", "commitMode", "loadClass", "briefing", "estimatedToolCalls", "cancelClass", "continuationOf"]);

export const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export const isSliceId = (value) => isSafeTaskId(value) && value.length <= 128 && !value.includes("..");

export const isLine = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 300 && !CONTROL_CHARS.test(value);

export const foldsCase = (platform) => platform === "win32" || platform === "darwin";

export const parseTime = (value) => (typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : Number.NaN);

export function resolveNow(now) {
  const value = now === undefined ? Date.now() : typeof now === "function" ? now() : now;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError("now must be a finite millisecond timestamp or a function returning one");
  return value;
}

export function toIdList(value) {
  if (typeof value === "string") return [value];
  if (value === null || value === undefined || typeof value[Symbol.iterator] !== "function") return [];
  return [...value].filter((item) => typeof item === "string");
}

// ------------------------------------------------------------------ scopes

export function classEnd(chars, index) {
  let cursor = index + 1;
  if (chars[cursor] === "!" || chars[cursor] === "^") cursor += 1;
  if (chars[cursor] === "]") cursor += 1;
  for (; cursor < chars.length; cursor += 1) if (chars[cursor] === "]") return cursor;
  return -1;
}

export function bracketsClosed(segment) {
  const chars = Array.from(segment);
  for (let index = 0; index < chars.length; index += 1) {
    if (chars[index] !== "[") continue;
    const end = classEnd(chars, index);
    if (end < 0) return false;
    index = end;
  }
  return true;
}

function splitBraceTopLevel(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** `{a,b}` expands, nests, and a group without a top-level comma stays literal. Bounded. */
export function expandBraces(text) {
  let depth = 0;
  let open = -1;
  let close = -1;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === "{") {
      if (depth === 0) open = index;
      depth += 1;
    } else if (ch === "}") {
      if (depth === 0) return { error: "unbalanced closing brace" };
      depth -= 1;
      if (depth === 0) {
        close = index;
        break;
      }
    }
  }
  if (open === -1) return { values: [text] };
  if (close === -1) return { error: "unterminated brace group" };
  const rest = expandBraces(text.slice(close + 1));
  if (rest.error) return rest;
  const inner = text.slice(open + 1, close);
  const parts = splitBraceTopLevel(inner);
  const middle = [];
  if (parts.length === 1) {
    const nested = expandBraces(inner);
    if (nested.error) return nested;
    for (const value of nested.values) middle.push(`{${value}}`);
  } else {
    for (const part of parts) {
      const expanded = expandBraces(part);
      if (expanded.error) return expanded;
      middle.push(...expanded.values);
    }
  }
  if (middle.length * rest.values.length > MAX_ALTERNATIVES) return { error: `scope expands to more than ${MAX_ALTERNATIVES} alternatives` };
  const prefix = text.slice(0, open);
  const values = [];
  for (const head of middle) for (const tail of rest.values) values.push(`${prefix}${head}${tail}`);
  return { values };
}
