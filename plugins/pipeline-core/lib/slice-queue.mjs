// SPDX-License-Identifier: SUL-1.0

import { readFileSync, statSync } from "node:fs";
import { DERIVED_DELIVERY_LABEL, readGovernedItemDerivedIntegration, readGovernedItemIntegrationReadiness } from "./native-goldfish-host-state.mjs";
import { readPrivateApprovals, resolveCriticalApprovalCommonDir, writeCriticalApproval } from "./critical-action-authorization.mjs";
import { readMachineOperatorLabel } from "./machine-plane.mjs";
import { spawnSyncClosed } from "./sync-process.mjs";
import { validateItemDeliveryBriefing } from "./native-goldfish-host-return.mjs";
import { isSafeTaskId, isTerminalOutcome } from "./dispatch-record.mjs";
import { SERIAL_DEPTH_DEFINITION, CANCEL_CLASSES, COMMIT_MODES, CONTROL_CHARS, DEFAULT_CRITICAL_PATH_PATTERNS, DEFAULT_KEYS, DEFAULT_MAX_ATTEMPTS, DEFAULT_MAX_SERIAL_DEPTH, DEFAULT_SHARED_SURFACES, DEFAULT_STALE_AFTER_MINUTES, FEATURE, GLOB_CHARS, HANDBACK_CLASSIFICATIONS, HANDBACK_OUTCOMES, ISO_UTC, ITEM_QUEUE_SCHEMA, LIMIT_KEYS, LOAD_CLASSES, MAX_QUEUE_BYTES, MAX_SCOPE_LENGTH, MAX_SERIAL_DEPTH_LIMIT, MINUTE_MS, SLICE_KEYS, SLICE_QUEUE_SCHEMA, SLICE_STATES, SLICE_TIERS, TEST_LOOKING, TOP_KEYS, UNCLASSIFIED_CANCEL, bracketsClosed, checkCancelClass, classEnd, expandBraces, foldsCase, isLine, isObject, isSliceId, parseTime, resolveNow, toIdList, validRedProof, sliceSerialDepth, SERIAL_DEPTH_APPROVAL_KIND, SERIAL_DEPTH_APPROVAL_LABEL, serialDepthApprovalCovering } from "./slice-queue-support.mjs";

export { SERIAL_DEPTH_APPROVAL_KIND, serialDepthApprovalCommand, serialDepthApprovalCovering, serialDepthApprovalOffer, serialDepthPlanSha256 } from "./slice-queue-support.mjs";
export { CANCEL_CLASSES, CANCEL_CLASS_HELP, COMMIT_MODES, DEFAULT_CRITICAL_PATH_PATTERNS, DEFAULT_MAX_ATTEMPTS, DEFAULT_MAX_SERIAL_DEPTH, DEFAULT_SHARED_SURFACES, DEFAULT_STALE_AFTER_MINUTES, HANDBACK_CLASSIFICATIONS, HANDBACK_OUTCOMES, ITEM_QUEUE_SCHEMA, LOAD_CLASSES, MAX_SERIAL_DEPTH_LIMIT, SERIAL_DEPTH_DEFINITION, SLICE_QUEUE_MAX_BYTES, SLICE_QUEUE_SCHEMA, SLICE_STATES, SLICE_TIERS, UNCLASSIFIED_CANCEL, checkCancelClass, sliceSerialDepth, validRedProof } from "./slice-queue-support.mjs";

function normalizeAlternative(alt) {
  if (alt.trim() === "") return { error: "scope has an empty alternative" };
  if (alt.startsWith("/")) return { error: "absolute scopes are refused (scopes are repo-relative)" };
  if (alt.startsWith("~")) return { error: "home-relative scopes are refused" };
  if (alt.includes(":")) return { error: "drive letters, URLs and stream names are refused" };
  const trailing = alt.endsWith("/");
  const segments = alt.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.includes("..")) return { error: "parent-directory segments are refused" };
  if (!segments.every(bracketsClosed)) return { error: "unterminated character class" };
  if (segments.length === 0) return { value: "./" };
  return { value: `${segments.join("/")}${trailing ? "/" : ""}` };
}

/**
 * Canonicalises ONE declared scope. Returns `{ ok: true, alternatives }` (brace
 * expansion can yield several canonical patterns, a directory keeps its trailing
 * slash, the repository root is `./`) or `{ ok: false, code: "SQ-SCOPE", reason }`.
 * Options: `{ platform?, foldCase? }`; case-folds on win32/darwin unless overridden.
 */
export function normalizeScope(raw, options = {}) {
  const failure = (reason) => ({ ok: false, code: "SQ-SCOPE", reason, alternatives: [] });
  const fold = options.foldCase ?? foldsCase(options.platform ?? process.platform);
  if (typeof raw !== "string") return failure("scope must be a string");
  let text = raw.trim();
  if (text === "") return failure("scope is empty");
  if (text.length > MAX_SCOPE_LENGTH) return failure("scope is too long");
  if (CONTROL_CHARS.test(text)) return failure("scope contains control characters");
  text = text.replaceAll("\\", "/");
  if (fold) text = text.normalize("NFC").toLowerCase();
  const expanded = expandBraces(text);
  if (expanded.error) return failure(expanded.error);
  const alternatives = [];
  for (const alt of expanded.values) {
    const normalized = normalizeAlternative(alt);
    if (normalized.error) return failure(normalized.error);
    if (!alternatives.includes(normalized.value)) alternatives.push(normalized.value);
  }
  return { ok: true, alternatives };
}

const isDirLike = (last) => !GLOB_CHARS.test(last) && last.indexOf(".", 1) === -1;

function compileAlternative(canonical) {
  if (canonical === "./") return { canonical, segments: ["**"], literal: false, dir: true };
  const parts = canonical.split("/").filter((segment) => segment !== "");
  const last = parts[parts.length - 1];
  const dir = canonical.endsWith("/") || isDirLike(last);
  return { canonical, segments: dir && last !== "**" ? [...parts, "**"] : parts, literal: !GLOB_CHARS.test(canonical), dir };
}

function compileScopes(input, options) {
  const compiled = [];
  for (const raw of Array.isArray(input) ? input : [input]) {
    const normalized = normalizeScope(raw, options);
    if (!normalized.ok) return null;
    for (const alt of normalized.alternatives) compiled.push(compileAlternative(alt));
  }
  return compiled;
}

function segmentTokens(segment) {
  const chars = Array.from(segment);
  const tokens = [];
  for (let index = 0; index < chars.length; index += 1) {
    const ch = chars[index];
    if (ch === "*") {
      if (tokens[tokens.length - 1] !== "*") tokens.push("*");
    } else if (ch === "?") tokens.push("?");
    else if (ch === "[") {
      const end = classEnd(chars, index);
      if (end < 0) tokens.push("[");
      else {
        tokens.push("?");
        index = end;
      }
    } else tokens.push(ch);
  }
  return tokens;
}

/** Can some single path segment satisfy BOTH patterns? (`*` = any run, `?`/class = one character.) */
function segmentsIntersect(a, b) {
  if (!GLOB_CHARS.test(a) && !GLOB_CHARS.test(b)) return a === b;
  const x = segmentTokens(a);
  const y = segmentTokens(b);
  const memo = new Map();
  const walk = (i, j) => {
    const key = `${i}:${j}`;
    if (memo.has(key)) return memo.get(key);
    let result;
    if (i === x.length && j === y.length) result = true;
    else if (i < x.length && x[i] === "*") result = walk(i + 1, j) || (j < y.length && walk(i, j + 1));
    else if (j < y.length && y[j] === "*") result = walk(i, j + 1) || (i < x.length && walk(i + 1, j));
    else if (i === x.length || j === y.length) result = false;
    else result = (x[i] === "?" || y[j] === "?" || x[i] === y[j]) && walk(i + 1, j + 1);
    memo.set(key, result);
    return result;
  };
  return walk(0, 0);
}

/** Can some path satisfy BOTH segment sequences? (`**` = zero or more segments.) */
function sequencesIntersect(a, b) {
  const memo = new Map();
  const walk = (i, j) => {
    const key = `${i}:${j}`;
    if (memo.has(key)) return memo.get(key);
    let result;
    if (i === a.length && j === b.length) result = true;
    else if (i < a.length && a[i] === "**") result = walk(i + 1, j) || (j < b.length && walk(i, j + 1));
    else if (j < b.length && b[j] === "**") result = walk(i, j + 1) || (i < a.length && walk(i + 1, j));
    else if (i === a.length || j === b.length) result = false;
    else result = segmentsIntersect(a[i], b[j]) && walk(i + 1, j + 1);
    memo.set(key, result);
    return result;
  };
  return walk(0, 0);
}

function findOverlap(left, right) {
  for (const l of left) for (const r of right) if (sequencesIntersect(l.segments, r.segments)) return { left: l.canonical, right: r.canonical };
  return null;
}

/**
 * Do two scopes (or two lists of scopes) share a path? Both sides are normalised
 * with `options` (`platform`/`foldCase`). An invalid scope cannot be judged, so the
 * answer is `true`: when in doubt, it overlaps.
 */
export function scopesOverlap(a, b, options = {}) {
  const left = compileScopes(a, options);
  const right = compileScopes(b, options);
  if (left === null || right === null) return true;
  return findOverlap(left, right) !== null;
}

// ------------------------------------------------------------------ protected flag

function splitRegexTopLevel(source) {
  const parts = [];
  let depth = 0;
  let inClass = false;
  let start = 0;
  for (let index = 0; index < source.length; index += 1) {
    const ch = source[index];
    if (ch === "\\") index += 1;
    else if (inClass) {
      if (ch === "]") inClass = false;
    } else if (ch === "[") inClass = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "|" && depth === 0) {
      parts.push(source.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(source.slice(start));
  return parts;
}

function matchingParen(source, openIndex) {
  let depth = 0;
  let inClass = false;
  for (let index = openIndex; index < source.length; index += 1) {
    const ch = source[index];
    if (ch === "\\") index += 1;
    else if (inClass) {
      if (ch === "]") inClass = false;
    } else if (ch === "[") inClass = true;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** Literal prefixes every match of the regex must start with (one per top-level alternative). `[""]` = unknown. */
function regexLiteralPrefixes(source) {
  const parts = splitRegexTopLevel(source);
  if (parts.length > 1) return parts.flatMap(regexLiteralPrefixes);
  const body = source.startsWith("^") ? source.slice(1) : source;
  if (body.startsWith("(")) {
    const close = matchingParen(body, 0);
    if (close < 0) return [""];
    let inner = body.slice(1, close);
    if (inner.startsWith("?:")) inner = inner.slice(2);
    else if (inner.startsWith("?")) return [""];
    if (["?", "*", "{"].includes(body[close + 1])) return [""];
    return splitRegexTopLevel(inner).flatMap(regexLiteralPrefixes);
  }
  let out = "";
  for (let index = 0; index < body.length; index += 1) {
    const ch = body[index];
    if (ch === "\\") {
      const next = body[index + 1];
      if (next !== undefined && !/[A-Za-z0-9]/u.test(next)) {
        out += next;
        index += 1;
        continue;
      }
      break;
    }
    if (ch === "?" || ch === "*" || ch === "{") {
      out = out.slice(0, -1);
      break;
    }
    if ("[](){}|.+$^".includes(ch)) break;
    out += ch;
  }
  return [out];
}

function staticPrefix(alt) {
  if (alt.canonical === "./") return "";
  const glob = alt.canonical.search(GLOB_CHARS);
  if (glob !== -1) return alt.canonical.slice(0, glob);
  return alt.canonical.endsWith("/") ? alt.canonical : `${alt.canonical}/`;
}

/** Compiles injected protected patterns / inventory once; `check(compiledAlternatives)` answers per slice. */
function buildProtectedMatcher(options) {
  const platform = options.platform ?? process.platform;
  const fold = options.foldCase ?? foldsCase(platform);
  const patterns = [];
  const inventory = [];
  const invalid = [];
  (Array.isArray(options.protectedPatterns) ? options.protectedPatterns : []).forEach((item, index) => {
    const id = isObject(item) && !(item instanceof RegExp) && typeof item.id === "string" ? item.id : `pattern-${index + 1}`;
    const source = item instanceof RegExp ? item.source : isObject(item) ? item.pattern : item;
    let regex = null;
    if (typeof source === "string") {
      for (const flags of fold ? ["iu", "i"] : ["u", ""]) {
        try {
          regex = new RegExp(source, flags);
          break;
        } catch { /* try the next flag set */ }
      }
    }
    if (regex === null) invalid.push(id);
    else patterns.push({ id, regex, prefixes: regexLiteralPrefixes(source).map((prefix) => (fold ? prefix.toLowerCase() : prefix)) });
  });
  (Array.isArray(options.protectedPaths) ? options.protectedPaths : []).forEach((item, index) => {
    const compiled = compileScopes(item, { platform, foldCase: fold });
    if (compiled === null) invalid.push(`inventory-${index + 1}`);
    else inventory.push(...compiled);
  });
  return {
    invalid,
    checked: patterns.length > 0 || inventory.length > 0,
    check(alternatives) {
      const matches = [];
      for (const alt of alternatives) {
        const exactFile = alt.literal && !alt.dir;
        const prefix = staticPrefix(alt);
        for (const pattern of patterns) {
          const hit = pattern.regex.test(alt.canonical)
            || (!exactFile && pattern.prefixes.some((candidate) => candidate.startsWith(prefix) || prefix.startsWith(candidate)));
          if (hit) matches.push({ scope: alt.canonical, via: "pattern", id: pattern.id });
        }
        for (const entry of inventory) {
          if (sequencesIntersect(alt.segments, entry.segments)) matches.push({ scope: alt.canonical, via: "inventory", id: entry.canonical });
        }
      }
      return { protected: matches.length > 0, matches };
    },
  };
}

/**
 * Is a slice (an object with `writeScope`, or a bare list of scopes) protected?
 * Injected: `protectedPatterns` (regex sources, RegExp, or `{ id, pattern }`) and
 * `protectedPaths` (concrete inventory). A literal file is matched exactly; a glob
 * or directory is flagged when it may contain a path some pattern accepts (literal
 * prefix over-approximation). Returns `{ protected, matches, checked }`.
 */
export function protectedFlag(slice, options = {}) {
  const scopes = Array.isArray(slice) ? slice : isObject(slice) && Array.isArray(slice.writeScope) ? slice.writeScope : [];
  const matcher = buildProtectedMatcher(options);
  const compiled = compileScopes(scopes, options);
  if (compiled === null) return { protected: true, matches: [{ scope: null, via: "unjudgeable", id: null }], checked: matcher.checked };
  return { ...matcher.check(compiled), checked: matcher.checked };
}

// ------------------------------------------------------------------ validation

/**
 * Validates a parsed queue (design 3.5). Options: `platform`, `terminalIds`,
 * `protectedPatterns`, `protectedPaths`, `sharedSurfaces`, `criticalPathPatterns`, `maxSerialDepth` (the SQ-SERIAL-DEPTH warning threshold, default 3).
 * Returns `{ ok, errors, warnings, queue }`; `queue` is the normalized form when `ok`.
 * Every error/warning is `{ code, message, sliceId?, slices?, ... }`.
 */
export function validateSliceQueue(input, options = {}) {
  const errors = [];
  const warnings = [];
  const err = (code, message, extra = {}) => errors.push({ code, message, ...extra });
  const warn = (code, message, extra = {}) => warnings.push({ code, message, ...extra });
  const done = () => ({ ok: errors.length === 0, errors, warnings, queue: errors.length === 0 ? normalizedQueue : null });
  let normalizedQueue = null;
  const platform = options.platform ?? process.platform;
  const scopeOptions = { platform };
  const foldedOptions = { platform, foldCase: true };
  const terminalIds = new Set(toIdList(options.terminalIds));

  if (!isObject(input)) {
    err("SQ-SCHEMA", "queue must be a JSON object");
    return done();
  }
  for (const key of Object.keys(input)) if (!TOP_KEYS.has(key)) err("SQ-SCHEMA", `unknown top-level key ${JSON.stringify(key).slice(0, 40)}`);
  const itemOwned = input.schema === ITEM_QUEUE_SCHEMA;
  if (!itemOwned && input.schema !== SLICE_QUEUE_SCHEMA) err("SQ-SCHEMA", `schema must be ${SLICE_QUEUE_SCHEMA} or ${ITEM_QUEUE_SCHEMA}`);
  if (typeof input.feature !== "string" || !FEATURE.test(input.feature)) err("SQ-SCHEMA", "feature must be a short safe token");

  const defaults = { commitMode: undefined, tier: undefined, loadClass: "light" };
  if (input.defaults !== undefined) {
    if (!isObject(input.defaults)) err("SQ-SCHEMA", "defaults must be an object");
    else {
      for (const key of Object.keys(input.defaults)) if (!DEFAULT_KEYS.has(key)) err("SQ-SCHEMA", `unknown defaults key ${JSON.stringify(key).slice(0, 40)}`);
      for (const [key, allowed] of [["commitMode", COMMIT_MODES], ["tier", SLICE_TIERS], ["loadClass", LOAD_CLASSES]]) {
        const value = input.defaults[key];
        if (value === undefined) continue;
        if (allowed.includes(value)) defaults[key] = value;
        else err("SQ-SCHEMA", `defaults.${key} must be one of ${allowed.join("|")}`);
      }
    }
  }
  const limits = { deadline: null, maxAttemptsPerSlice: null };
  if (input.limits !== undefined) {
    if (!isObject(input.limits)) err("SQ-SCHEMA", "limits must be an object");
    else {
      for (const key of Object.keys(input.limits)) if (!LIMIT_KEYS.has(key)) err("SQ-SCHEMA", `unknown limits key ${JSON.stringify(key).slice(0, 40)}`);
      const { deadline, maxAttemptsPerSlice } = input.limits;
      if (deadline !== undefined && deadline !== null) {
        if (typeof deadline === "string" && ISO_UTC.test(deadline) && Number.isFinite(Date.parse(deadline))) limits.deadline = deadline;
        else err("SQ-SCHEMA", "limits.deadline must be an ISO-8601 UTC timestamp");
      }
      if (maxAttemptsPerSlice !== undefined) {
        if (Number.isSafeInteger(maxAttemptsPerSlice) && maxAttemptsPerSlice >= 1 && maxAttemptsPerSlice <= 10) limits.maxAttemptsPerSlice = maxAttemptsPerSlice;
        else err("SQ-SCHEMA", "limits.maxAttemptsPerSlice must be an integer from 1 to 10");
      }
    }
  }
  const monoliths = [];
  if (input.monoliths !== undefined) {
    if (!Array.isArray(input.monoliths)) err("SQ-SCHEMA", "monoliths must be a list of scopes");
    else {
      for (const raw of input.monoliths) {
        const compiled = compileScopes(raw, scopeOptions);
        if (compiled === null) err("SQ-SCOPE", `monolith ${JSON.stringify(raw)?.slice(0, 60)} is not a usable repo-relative scope`);
        else monoliths.push({ raw, compiled });
      }
    }
  }
  if (!Array.isArray(input.slices)) {
    err("SQ-SCHEMA", "slices must be a list");
    return done();
  }

  // ---- per-slice fields
  const entries = [];
  const byId = new Map();
  input.slices.forEach((raw, index) => {
    if (!isObject(raw)) {
      err("SQ-SCHEMA", `slice #${index} must be an object`);
      return;
    }
    if (!isSliceId(raw.id)) {
      err("SQ-ID", `slice #${index} has no safe id`);
      return;
    }
    const id = raw.id;
    if (byId.has(id)) {
      err("SQ-ID", `duplicate slice id ${id}`, { sliceId: id });
      return;
    }
    for (const key of Object.keys(raw)) if (!SLICE_KEYS.has(key) && !(itemOwned && key === "delivery")) err("SQ-SCHEMA", `slice ${id}: unknown key ${JSON.stringify(key).slice(0, 40)}`, { sliceId: id });
    if(itemOwned) {
      const delivery=raw.delivery,keys=isObject(delivery)?Object.keys(delivery).sort().join(','):'';
      const legacy=keys==='itemId,legacyQueueSha256,status'&&delivery.status==='unbound-legacy'
        &&raw.state==='deferred'&&isSafeTaskId(delivery.itemId)&&/^[a-f0-9]{64}$/u.test(delivery.legacyQueueSha256??'');
      const basic=['baseCommit,criteria,itemId','approvalSha256,baseCommit,checks,criteria,criterionLocator,itemId'].includes(keys)
        &&isSafeTaskId(delivery.itemId)&&/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(delivery.baseCommit??'')
        &&Array.isArray(delivery.criteria)&&delivery.criteria.length>0&&delivery.criteria.length<=64
        &&delivery.criteria.every(isSafeTaskId)&&new Set(delivery.criteria).size===delivery.criteria.length;
      const modern=keys==='approvalSha256,baseCommit,checks,criteria,criterionLocator,itemId';
      const selected=modern&&validateItemDeliveryBriefing({schema:'pipeline.item-delivery-briefing.v1',sliceId:id,itemId:delivery.itemId,criterionLocator:delivery.criterionLocator,checks:delivery.checks}).ok
        &&/^[a-f0-9]{64}$/u.test(delivery.approvalSha256??'')&&delivery.criteria.length===1&&delivery.criteria[0]===delivery.criterionLocator.criterionId;
      // ADR-0097: a maintenance delivery binds one red check and the host-derived proof it was red before the feature; it carries no criterion.
      const maintenance=keys==='approvalSha256,baseCommit,checks,itemId,maintenance,redProof'&&isSafeTaskId(delivery.itemId)
        &&/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(delivery.baseCommit??'')&&/^[a-f0-9]{64}$/u.test(delivery.approvalSha256??'')
        &&validateItemDeliveryBriefing({schema:'pipeline.item-delivery-briefing.v1',sliceId:id,itemId:delivery.itemId,maintenance:delivery.maintenance,checks:delivery.checks}).ok
        &&validRedProof(delivery.redProof);
      if(!legacy&&!maintenance&&(!basic||modern&&!selected))err('SQ-DELIVERY',`slice ${id}: v2 delivery binding is invalid`,{sliceId:id});
    }
    if (!isLine(raw.title)) err("SQ-SCHEMA", `slice ${id}: title must be one non-empty line`, { sliceId: id });
    const state = SLICE_STATES.includes(raw.state) ? raw.state : null;
    if (state === null) err("SQ-SCHEMA", `slice ${id}: state must be one of ${SLICE_STATES.join("|")}`, { sliceId: id });
    const holdReason = typeof raw.holdReason === "string" && raw.holdReason.trim() !== "" ? raw.holdReason : null;
    if (state !== null && state !== "ready" && holdReason === null) err("SQ-HOLD-REASON", `slice ${id}: state ${state} needs a holdReason`, { sliceId: id });
    if (state === "ready" && raw.holdReason !== undefined && raw.holdReason !== null) err("SQ-HOLD-REASON", `slice ${id}: a ready slice must not carry a holdReason`, { sliceId: id });

    // D75: a cancelled slice carries the class of its cancellation. A row cancelled before D75 has none and is
    // reported `unclassified` (never as classified); any other state must not carry a class.
    let cancelClass = null;
    if (raw.cancelClass !== undefined) {
      const verdict = checkCancelClass(raw.cancelClass);
      if (!verdict.ok) err("SQ-CANCEL-CLASS", `slice ${id}: ${verdict.reason}. ${verdict.repair}`, { sliceId: id });
      else if (state !== "cancelled") err("SQ-CANCEL-CLASS", `slice ${id}: cancelClass belongs on a cancelled slice only (its state is ${state}); a class says why a slice was cancelled, one of ${CANCEL_CLASSES.join("|")}. Remove the cancelClass or cancel the slice`, { sliceId: id });
      else cancelClass = verdict.cancelClass;
    } else if (state === "cancelled") cancelClass = UNCLASSIFIED_CANCEL;

    // PF-85 1a: a package may name the stopped slice it continues; a record only, never a dependency.
    let continuationOf;
    if (raw.continuationOf !== undefined) {
      if (isSliceId(raw.continuationOf) && raw.continuationOf !== id) continuationOf = raw.continuationOf;
      else err("SQ-SCHEMA", `slice ${id}: continuationOf must be the id of another slice`, { sliceId: id });
    }

    let dependsOn = [];
    if (raw.dependsOn !== undefined) {
      if (Array.isArray(raw.dependsOn) && raw.dependsOn.every((dep) => typeof dep === "string")) dependsOn = [...new Set(raw.dependsOn)];
      else err("SQ-SCHEMA", `slice ${id}: dependsOn must be a list of slice ids`, { sliceId: id });
    }
    // C72b D1 (B6): the slices this one RELEASES. A declared release is the same order as a dependsOn on this slice (folded below, before the graph checks).
    let releases;
    if (raw.releases !== undefined) {
      if (Array.isArray(raw.releases) && raw.releases.every((released) => typeof released === "string")) {
        releases = [...new Set(raw.releases)];
        if (releases.includes(id)) { err("SQ-SCHEMA", `slice ${id}: a slice cannot release itself`, { sliceId: id }); releases = releases.filter((released) => released !== id); }
      } else err("SQ-SCHEMA", `slice ${id}: releases must be a list of slice ids`, { sliceId: id });
    }
    const readScopes = (field, required) => {
      const value = raw[field];
      if (value === undefined && !required) return [];
      if (!Array.isArray(value)) {
        err("SQ-SCHEMA", `slice ${id}: ${field} must be a list of scopes`, { sliceId: id });
        return [];
      }
      return value;
    };
    const writeScope = readScopes("writeScope", true);
    const readScope = readScopes("readScope", false);
    const compiledOf = (scopes, field, opts, report = true) => {
      const compiled = [];
      for (const scope of scopes) {
        const one = compileScopes(scope, opts);
        if (one === null) {
          if (report) err("SQ-SCOPE", `slice ${id}: ${field} entry ${JSON.stringify(scope)?.slice(0, 60)} is not a usable repo-relative scope`, { sliceId: id });
        } else compiled.push(...one);
      }
      return compiled;
    };
    const compiled = compiledOf(writeScope, "writeScope", scopeOptions);
    const compiledFolded = compiledOf(writeScope, "writeScope", foldedOptions, false);
    const compiledRead = compiledOf(readScope, "readScope", scopeOptions);

    const pick = (field, allowed, code) => {
      const value = raw[field] ?? defaults[field];
      if (value === undefined) {
        err("SQ-SCHEMA", `slice ${id}: ${field} is missing and no default is declared`, { sliceId: id });
        return null;
      }
      if (!allowed.includes(value)) {
        err(code, `slice ${id}: ${field} must be one of ${allowed.join("|")}`, { sliceId: id });
        return null;
      }
      return value;
    };
    const tier = pick("tier", SLICE_TIERS, "SQ-TIER");
    const commitMode = pick("commitMode", COMMIT_MODES, "SQ-SCHEMA");
    const loadClass = pick("loadClass", LOAD_CLASSES, "SQ-SCHEMA");
    const tierReason = typeof raw.tierReason === "string" && raw.tierReason.trim() !== "" ? raw.tierReason : null;
    if ((tier === "deep" || tier === "critic") && tierReason === null) err("SQ-TIER", `slice ${id}: tier ${tier} needs a tierReason`, { sliceId: id });

    let briefingRef = null;
    if (raw.briefing !== undefined) {
      if (!isObject(raw.briefing) || Object.keys(raw.briefing).some((key) => key !== "ref") || typeof raw.briefing.ref !== "string") {
        err("SQ-SCHEMA", `slice ${id}: briefing must be { "ref": "<repo-relative path>" }`, { sliceId: id });
      } else if (!normalizeScope(raw.briefing.ref, scopeOptions).ok) {
        err("SQ-SCOPE", `slice ${id}: briefing.ref is not a usable repo-relative path`, { sliceId: id });
      } else briefingRef = raw.briefing.ref;
    }
    let estimatedToolCalls = null;
    if (raw.estimatedToolCalls !== undefined) {
      if (Number.isSafeInteger(raw.estimatedToolCalls) && raw.estimatedToolCalls >= 1 && raw.estimatedToolCalls <= 10_000) estimatedToolCalls = raw.estimatedToolCalls;
      else err("SQ-SCHEMA", `slice ${id}: estimatedToolCalls must be a positive integer`, { sliceId: id });
    }

    const entry = {
      id,
      ...(itemOwned ? { delivery: raw.delivery } : {}),
      title: typeof raw.title === "string" ? raw.title : "",
      state,
      holdReason,
      cancelClass,
      ...(continuationOf !== undefined ? { continuationOf } : {}),
      dependsOn,
      ...(releases !== undefined && releases.length > 0 ? { releases } : {}),
      writeScope: writeScope.filter((scope) => typeof scope === "string").map((scope) => scope.trim()),
      readScope: readScope.filter((scope) => typeof scope === "string").map((scope) => scope.trim()),
      scopes: [...new Set(compiled.map((alt) => alt.canonical))],
      tier,
      tierReason,
      commitMode,
      loadClass,
      briefingRef,
      estimatedToolCalls,
      terminal: terminalIds.has(id) || state === "cancelled",
      protected: false,
      protectedMatches: [],
      compiled,
      compiledFolded,
      readCanonical: compiledRead.map((alt) => alt.canonical),
    };
    byId.set(id, entry);
    entries.push(entry);
  });

  // ---- releases (C72b D1): `A releases B` orders B after A, so B waits for A in `next`/`wave`, the edge counts in the serial depth and in the cycle and overlap checks below.
  for (const entry of entries) {
    for (const released of entry.releases ?? []) {
      const target = byId.get(released);
      if (target === undefined) err("SQ-RELEASE-UNKNOWN", `slice ${entry.id} releases unknown slice ${released}`, { sliceId: entry.id, release: released });
      else if (!target.dependsOn.includes(entry.id)) target.dependsOn = [...target.dependsOn, entry.id];
    }
  }
  // ---- dependencies: unknown ids, then cycles
  const graph = new Map();
  for (const entry of entries) {
    for (const dep of entry.dependsOn) if (!byId.has(dep)) err("SQ-DEP-UNKNOWN", `slice ${entry.id} depends on unknown slice ${dep}`, { sliceId: entry.id, dependency: dep });
    graph.set(entry.id, entry.dependsOn.filter((dep) => byId.has(dep)));
  }
  const color = new Map();
  const stack = [];
  const visit = (id) => {
    color.set(id, 1);
    stack.push(id);
    for (const dep of graph.get(id)) {
      const state = color.get(dep) ?? 0;
      if (state === 1) {
        const cycle = [...stack.slice(stack.indexOf(dep)), dep];
        err("SQ-DEP-CYCLE", `dependency cycle ${cycle.join(" -> ")}`, { cycle, slices: [...new Set(cycle)] });
      } else if (state === 0) visit(dep);
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const entry of entries) if ((color.get(entry.id) ?? 0) === 0) visit(entry.id);
  const ancestors = new Map();
  for (const entry of entries) {
    const seen = new Set();
    const todo = [...graph.get(entry.id)];
    while (todo.length > 0) {
      const dep = todo.pop();
      if (seen.has(dep)) continue;
      seen.add(dep);
      todo.push(...graph.get(dep));
    }
    ancestors.set(entry.id, seen);
  }
  const ordered = (a, b) => ancestors.get(a).has(b) || ancestors.get(b).has(a);
  const active = entries.filter((entry) => !entry.terminal);
  const unorderedPairs = (candidates) => {
    const pairs = [];
    for (let i = 0; i < candidates.length; i += 1) {
      for (let j = i + 1; j < candidates.length; j += 1) if (!ordered(candidates[i].id, candidates[j].id)) pairs.push([candidates[i], candidates[j]]);
    }
    return pairs;
  };

  // ---- SQ-OVERLAP (+ case-fold warning on case-sensitive platforms)
  for (const [a, b] of unorderedPairs(active)) {
    const hit = findOverlap(a.compiled, b.compiled);
    if (hit !== null) {
      err("SQ-OVERLAP", `un-ordered slices ${a.id} and ${b.id} overlap (${hit.left} / ${hit.right}); bundle them into one slice (they write the same file), or order them with dependsOn when one really has to follow the other`, { slices: [a.id, b.id], scopes: [hit.left, hit.right] });
    } else if (!foldsCase(platform)) {
      const folded = findOverlap(a.compiledFolded, b.compiledFolded);
      if (folded !== null) warn("SQ-WARN-CASEFOLD", `slices ${a.id} and ${b.id} are disjoint here but collide where paths fold case (${folded.left} / ${folded.right})`, { slices: [a.id, b.id], scopes: [folded.left, folded.right] });
    }
  }
  // ---- SQ-MONOLITH
  for (const monolith of monoliths) {
    const holders = active.filter((entry) => entry.compiled.length > 0 && findOverlap(entry.compiled, monolith.compiled) !== null).map((entry) => entry.id);
    if (holders.length > 1) err("SQ-MONOLITH", `monolith ${monolith.raw} is written by more than one non-terminal slice (${holders.join(", ")})`, { monolith: monolith.raw, slices: holders });
  }
  // ---- SQ-SHARED-SURFACE
  const surfaces = [];
  for (const surface of options.sharedSurfaces ?? DEFAULT_SHARED_SURFACES) {
    const compiled = compileScopes(surface, scopeOptions);
    if (compiled === null) warn("SQ-WARN-SHARED-SURFACE", `shared surface ${JSON.stringify(surface)?.slice(0, 60)} is not a usable scope and was skipped`);
    else surfaces.push(...compiled);
  }
  for (const entry of entries) {
    for (const alt of entry.compiled) {
      const hit = findOverlap([alt], surfaces);
      if (hit !== null) err("SQ-SHARED-SURFACE", `slice ${entry.id} writes ${hit.left}, which covers the shared surface ${hit.right}; only the Elephant writes it`, { sliceId: entry.id, scope: hit.left, surface: hit.right });
    }
  }
  // ---- SQ-PROTECTED
  const matcher = buildProtectedMatcher({ ...options, platform });
  for (const entry of entries) {
    const flag = matcher.check(entry.compiled);
    entry.protected = flag.protected;
    entry.protectedMatches = flag.matches;
  }
  for (const [a, b] of unorderedPairs(active.filter((entry) => entry.protected))) {
    err("SQ-PROTECTED", `protected slices ${a.id} and ${b.id} are un-ordered; bundle them into one slice, or sequence them with dependsOn`, { slices: [a.id, b.id] });
  }
  // ---- SQ-COMMIT
  for (const [a, b] of unorderedPairs(active.filter((entry) => entry.commitMode === "self-commit"))) {
    err("SQ-COMMIT", `self-commit slices ${a.id} and ${b.id} are un-ordered; at most one self-committing slice may run at a time`, { slices: [a.id, b.id] });
  }
  // ---- SQ-TIER: critical paths need a critic follow-up (transitively dependent, not cancelled)
  const criticalSources = options.criticalPathPatterns ?? DEFAULT_CRITICAL_PATH_PATTERNS;
  const critical = [];
  for (const source of criticalSources) {
    try {
      critical.push(new RegExp(source, "iu"));
    } catch {
      warn("SQ-WARN-CRITICAL-PATTERN", `critical-path pattern ${JSON.stringify(source)?.slice(0, 60)} is not a valid regular expression and was skipped`);
    }
  }
  const critics = entries.filter((entry) => entry.tier === "critic" && entry.state !== "cancelled");
  for (const entry of entries) {
    if (entry.tier === "critic" || entry.state === "cancelled") continue;
    const touched = entry.compiled.find((alt) => critical.some((regex) => regex.test(alt.canonical)));
    if (touched === undefined) continue;
    if (!critics.some((critic) => ancestors.get(critic.id).has(entry.id))) {
      err("SQ-TIER", `slice ${entry.id} touches ${touched.canonical} (hook/guard/security/architecture) and needs a critic follow-up slice that depends on it`, { sliceId: entry.id, scope: touched.canonical });
    }
  }
  // ---- SQ-SERIAL-DEPTH (C68 D17): a WARNING only, so no live queue strands; `slice-queue.mjs add` is the one place that refuses a deeper queue
  const serialCap = Number.isSafeInteger(options.maxSerialDepth) && options.maxSerialDepth >= 1 ? options.maxSerialDepth : DEFAULT_MAX_SERIAL_DEPTH;
  const serial = sliceSerialDepth(entries);
  if (serial.depth > serialCap) {
    warn("SQ-SERIAL-DEPTH", `the queue runs ${serial.depth} slices one after the other (cap ${serialCap}): ${serial.criticalPath.join(" -> ")}; repair: bundle slices of this chain that write the same file into one slice, or, when the chain is a real provider-before-consumer order, put the chain to the PO (a depth above ${DEFAULT_MAX_SERIAL_DEPTH} is the PO's to approve; add --max-serial-depth above it is refused for an agent)`, { serialDepth: serial.depth, maxSerialDepth: serialCap, criticalPath: serial.criticalPath, serialDepthDefinition: SERIAL_DEPTH_DEFINITION });
  }
  // ---- warnings (non-terminal slices only)
  for (const entry of active) {
    if (entry.estimatedToolCalls !== null && entry.estimatedToolCalls > 40) warn("SQ-WARN-TOOLCALLS", `slice ${entry.id} estimates ${entry.estimatedToolCalls} tool calls (> 40, near the ~50-call cliff)`, { sliceId: entry.id });
    if (entry.writeScope.length > 8) warn("SQ-WARN-SCOPE-SIZE", `slice ${entry.id} declares ${entry.writeScope.length} write-scope entries (> 8)`, { sliceId: entry.id });
    if (entry.briefingRef === null) warn("SQ-WARN-NO-BRIEFING", `slice ${entry.id} has no briefing ref`, { sliceId: entry.id });
    if (entry.loadClass === "test-heavy" && ![...entry.scopes, ...entry.readCanonical].some((path) => TEST_LOOKING.test(path))) {
      warn("SQ-WARN-NO-VERIFY", `test-heavy slice ${entry.id} names no test file in its write or read scope`, { sliceId: entry.id });
    }
  }
  for (const id of matcher.invalid) warn("SQ-WARN-PROTECTED-PATTERN", `protected pattern/inventory entry ${id} is not usable and was skipped`);
  if (!matcher.checked) warn("SQ-WARN-PROTECTED-UNCHECKED", "no protected patterns or inventory were injected; protected slices cannot be flagged");

  normalizedQueue = {
    schema: input.schema,
    feature: input.feature,
    defaults: { commitMode: defaults.commitMode ?? null, tier: defaults.tier ?? null, loadClass: defaults.loadClass },
    limits: { deadline: limits.deadline, maxAttemptsPerSlice: limits.maxAttemptsPerSlice ?? DEFAULT_MAX_ATTEMPTS },
    monoliths: monoliths.map((monolith) => monolith.raw),
    slices: entries.map(({ compiled: _compiled, compiledFolded: _folded, readCanonical: _read, ...rest }) => rest),
  };
  return done();
}

// ------------------------------------------------------------------ loading

/**
 * Reads and validates `<path>`. Never throws. Result:
 * `{ status: "absent"|"invalid"|"valid", path, raw, queue, errors, warnings, mtimeMs }`
 * where `raw` is the parsed JSON (feed it to `readyAndLive`) and `queue` the
 * normalized queue when valid. An absent file is not an error (the governor stays
 * silent); anything else that is not a valid queue is `invalid`.
 * Options: everything `validateSliceQueue` takes, plus injectable `readFile(path)`
 * and `mtimeMs(path)`.
 */
export function loadSliceQueue(path, options = {}) {
  const base = { status: "invalid", path: typeof path === "string" ? path : null, raw: null, queue: null, errors: [], warnings: [], mtimeMs: null };
  const invalid = (message) => ({ ...base, errors: [{ code: "SQ-SCHEMA", message }] });
  if (typeof path !== "string" || path === "") return invalid("queue path must be a non-empty string");
  const reader = options.readFile ?? ((target) => {
    if (statSync(target).size > MAX_QUEUE_BYTES) throw Object.assign(new Error("slice queue too large"), { code: "SQ-TOO-LARGE" });
    return readFileSync(target, "utf8");
  });
  let text;
  try {
    text = reader(path);
  } catch (error) {
    if (error?.code === "ENOENT") return { ...base, status: "absent" };
    return invalid(`slice queue is unreadable (${error?.code ?? "error"})`);
  }
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_QUEUE_BYTES) return invalid("slice queue is not text or exceeds the slice-queue size bound");
  let mtimeMs = null;
  try {
    const value = (options.mtimeMs ?? ((target) => statSync(target).mtimeMs))(path);
    mtimeMs = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
  } catch { /* unknown mtime */ }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ...invalid("slice queue is not valid JSON"), mtimeMs };
  }
  const validation = validateSliceQueue(raw, options);
  return { ...base, status: validation.ok ? "valid" : "invalid", raw, queue: validation.queue, errors: validation.errors, warnings: validation.warnings, mtimeMs };
}

// ------------------------------------------------------------------ ready / live

const normalizeOutcome = (outcome) => outcome.trim().toLowerCase();

function isHandBack(record) {
  return HANDBACK_OUTCOMES.includes(normalizeOutcome(record.outcome))
    || HANDBACK_CLASSIFICATIONS.includes(record.outcomeClassification?.kind);
}

/**
 * C75 N1 (T-D1): the covering serial-depth approval of `{ planSha256, depth }` recorded for the repository at `root`, or null (no approval, another plan, another depth, no store).
 * Reads the one private approval store; never throws.
 */
export function readSerialDepthApproval(root, subject) {
  try {
    const common = resolveCriticalApprovalCommonDir(root);
    return common === null ? null : serialDepthApprovalCovering(readPrivateApprovals(common, SERIAL_DEPTH_APPROVAL_KIND), subject);
  } catch {
    return null;
  }
}

/**
 * C75 N1 (T-D1): records the PO's chat approval of one serial depth for one plan digest in the private approval store, labelled chat-attributed-unattested.
 * `by` is the PO's own name (or the label recorded once for this machine); without one, or with an invalid subject, nothing is written.
 * @returns `{ ok: true, approval }` or `{ ok: false, code, reason, repair }`
 */
export function recordSerialDepthApproval({ root, planSha256, depth, by, now = new Date() }) {
  const refuse = (code, reason, repair) => ({ ok: false, code, reason, repair });
  if (!/^[a-f0-9]{64}$/u.test(String(planSha256))) return refuse("SQ-SERIAL-DEPTH-APPROVAL-INPUT", "--plan-sha256 must be the 64-hex plan digest the refusal printed", "copy the command the refusal printed, unchanged");
  if (!Number.isInteger(depth) || depth <= DEFAULT_MAX_SERIAL_DEPTH || depth > MAX_SERIAL_DEPTH_LIMIT) return refuse("SQ-SERIAL-DEPTH-APPROVAL-INPUT", `--depth must be an integer above ${DEFAULT_MAX_SERIAL_DEPTH} and at most ${MAX_SERIAL_DEPTH_LIMIT} (a depth within the cap needs no approval)`, "copy the command the refusal printed, unchanged");
  const approvedBy = typeof by === "string" && by.trim() !== "" ? by.trim() : readMachineOperatorLabel();
  if (typeof approvedBy !== "string" || approvedBy === "") return refuse("SQ-SERIAL-DEPTH-APPROVAL-BY", "the approval records the PO's own name and none was given or recorded for this machine; nothing was written", "ask the PO for the name to record and pass it as --by");
  const common = resolveCriticalApprovalCommonDir(root);
  const head = common === null ? null : spawnSyncClosed("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", timeout: 5000 });
  const forCommit = head?.status === 0 ? String(head.stdout).trim() : "";
  if (common === null || !/^[a-f0-9]{40,64}$/u.test(forCommit)) return refuse("SQ-SERIAL-DEPTH-APPROVAL-REPO", "no git repository with a commit was found for the approval store; nothing was written", "run the command from the repository root, or pass --root <repository>");
  const approval = { kind: SERIAL_DEPTH_APPROVAL_KIND, mode: "chat-attributed-unattested", label: SERIAL_DEPTH_APPROVAL_LABEL, approvedBy, approvedAt: now.toISOString(), forCommit, planSha256, depth,
    humanApproval: { mode: "chat-attributed-unattested", kind: SERIAL_DEPTH_APPROVAL_KIND, by: approvedBy }, criticalProof: null };
  const stored = writeCriticalApproval({ gitCommonDir: common, kind: SERIAL_DEPTH_APPROVAL_KIND, approval });
  return stored.ok ? { ok: true, approval } : refuse(stored.code, "the approval store did not take the record; nothing was recorded", "rerun the command; when it repeats, run routine-repair.mjs inspect");
}

/** C75 N1 (T-S7 follow-up): where a done slice's delivery comes from: the commit evidence alone (a damaged registry) or the integration record. */
export function deliveryLabel(id, derivedIds) {
  return derivedIds.includes(id) ? DERIVED_DELIVERY_LABEL : "delivered (integration record)";
}

/**
 * Derives per-slice status from a RAW queue plus injected facts. Input:
 *   `queue`      the parsed queue (as `loadSliceQueue(...).raw`)
 *   `records`    dispatch-record-like `{ taskId, sliceId?, outcome, outcomeClassification?, mtimeMs? }`;
 *                a record belongs to `sliceId ?? taskId`
 *   `live`       ledger-live entries (`liveSlices()` shape `{ sliceId, launchedAt?, silentMinutes?, stale?, ... }`) or bare ids
 *   `heartbeats` `{ sliceId, at }` (ISO string or ms; `mtimeMs` is accepted too)
 *   `terminalIds`, `now` (ms or function)
 * Options: everything `validateSliceQueue` takes, plus `staleAfterMinutes` (default 20)
 * and `maxAttemptsPerSlice` (the queue's own `limits.maxAttemptsPerSlice` wins; default 2).
 *
 * Status per slice: `done` | `cancelled` | `live` | `held` (declared hold/defer/external,
 * or attempts exhausted) | `blocked` (dependency, or conflict with a live slice) | `ready`.
 * An invalid queue yields `valid: false` and an empty ready set.
 */
export function readyAndLive(input, options = {}) {
  const source = isObject(input) ? input : {};
  const nowMs = resolveNow(source.now ?? options.now);
  const staleAfter = typeof options.staleAfterMinutes === "number" && Number.isFinite(options.staleAfterMinutes) && options.staleAfterMinutes > 0
    ? options.staleAfterMinutes
    : DEFAULT_STALE_AFTER_MINUTES;
  const staleMs = staleAfter * MINUTE_MS;

  const recordsBySlice = new Map();
  for (const record of Array.isArray(source.records) ? source.records : []) {
    if (!isObject(record) || typeof record.outcome !== "string") continue;
    const key = typeof record.sliceId === "string" ? record.sliceId : record.taskId;
    if (!isSafeTaskId(key)) continue;
    recordsBySlice.set(key, [...(recordsBySlice.get(key) ?? []), record]);
  }
  const itemOwned = source.queue?.schema === ITEM_QUEUE_SCHEMA;
  // Legacy terminal outcomes remain historical facts. They cannot certify a
  // v2 delivery, integration or acceptance, including injected terminalIds.
  const doneIds = new Set(itemOwned ? readGovernedItemIntegrationReadiness(source.integrationReadiness,source.queue) : [...toIdList(options.terminalIds), ...toIdList(source.terminalIds)]);
  // C75 N1 (T-S7 follow-up): the slices of that same readiness that count as done only because they were derived from commits.
  const derivedIds = itemOwned ? readGovernedItemDerivedIntegration(source.integrationReadiness, source.queue) : [];
  for (const [id, records] of recordsBySlice) {
    if (!itemOwned && records.some((record) => isTerminalOutcome(record.outcome) && !isHandBack(record))) doneIds.add(id);
  }

  const validation = validateSliceQueue(source.queue, { ...options, terminalIds: [...doneIds] });
  const counts = { ready: 0, live: 0, done: 0, held: 0, blocked: 0, cancelled: 0 };
  const result = { valid: validation.ok, errors: validation.errors, warnings: validation.warnings, slices: [], ready: [], live: [], silent: [], held: [], blocked: [], foreignLive: [], counts };
  if (!validation.ok) return result;

  const queue = validation.queue;
  const queueDeclaresCap = source.queue.limits?.maxAttemptsPerSlice !== undefined;
  const optionCap = Number.isSafeInteger(options.maxAttemptsPerSlice) && options.maxAttemptsPerSlice >= 1 ? options.maxAttemptsPerSlice : DEFAULT_MAX_ATTEMPTS;
  const maxAttempts = queueDeclaresCap ? queue.limits.maxAttemptsPerSlice : optionCap;
  const ledgerLive = new Map();
  for (const item of Array.isArray(source.live) ? source.live : []) {
    const id = typeof item === "string" ? item : item?.sliceId;
    if (typeof id === "string") ledgerLive.set(id, isObject(item) ? item : {});
  }
  const beats = new Map();
  for (const item of Array.isArray(source.heartbeats) ? source.heartbeats : []) {
    const at = parseTime(item?.at ?? item?.mtimeMs ?? item?.lastActivityAt);
    if (typeof item?.sliceId === "string" && Number.isFinite(at)) beats.set(item.sliceId, Math.max(beats.get(item.sliceId) ?? -Infinity, at));
  }
  const knownIds = new Set(queue.slices.map((entry) => entry.id));
  result.foreignLive = [...ledgerLive.keys()].filter((id) => !knownIds.has(id));

  const summaries = new Map();
  const liveIds = [];
  // pass 1: cancelled, done, live
  for (const entry of queue.slices) {
    const records = recordsBySlice.get(entry.id) ?? [];
    const terminalRecords = records.filter((record) => isTerminalOutcome(record.outcome));
    const openRecords = records.filter((record) => !isTerminalOutcome(record.outcome));
    const attempts = terminalRecords.filter(isHandBack).length;
    const summary = {
      id: entry.id, title: entry.title, status: null, reasons: [], waitsOn: [], attempts, sources: [],
      tier: entry.tier, loadClass: entry.loadClass, commitMode: entry.commitMode, protected: entry.protected, briefingRef: entry.briefingRef,
    };
    summaries.set(entry.id, summary);
    if (entry.state === "cancelled") {
      summary.status = "cancelled";
      summary.cancelClass = entry.cancelClass;
      continue;
    }
    if (doneIds.has(entry.id)) {
      summary.status = "done";
      summary.delivery = deliveryLabel(entry.id, derivedIds);
      continue;
    }
    const terminalMs = terminalRecords.length > 0 && terminalRecords.every((record) => Number.isFinite(record.mtimeMs))
      ? Math.max(...terminalRecords.map((record) => record.mtimeMs))
      : null;
    const ledgerEntry = ledgerLive.get(entry.id);
    const beat = beats.get(entry.id);
    const sources = [];
    let ledgerCounts = ledgerEntry !== undefined;
    if (!itemOwned && ledgerCounts && terminalRecords.length > 0) {
      const launchedMs = parseTime(ledgerEntry.launchedAt);
      ledgerCounts = terminalMs !== null && Number.isFinite(launchedMs) && launchedMs > terminalMs;
    }
    if (ledgerCounts) sources.push("ledger");
    if (itemOwned && terminalRecords.some(record => !isHandBack(record))) sources.push("integration-pending-unqualified");
    if (openRecords.length > 0) sources.push("record");
    if (beat !== undefined && nowMs - beat <= staleMs && (terminalRecords.length === 0 || (terminalMs !== null && beat > terminalMs))) sources.push("heartbeat");
    if (sources.length === 0) continue;
    summary.status = "live";
    summary.sources = sources;
    liveIds.push(entry.id);
    let silentMinutes = null;
    let stale = false;
    if (isObject(ledgerEntry) && Number.isFinite(ledgerEntry.silentMinutes) && typeof ledgerEntry.stale === "boolean") {
      silentMinutes = ledgerEntry.silentMinutes;
      stale = ledgerEntry.stale;
    } else {
      const stamps = [parseTime(ledgerEntry?.lastActivityAt), parseTime(ledgerEntry?.launchedAt), beat ?? Number.NaN, ...openRecords.map((record) => parseTime(record.mtimeMs))].filter(Number.isFinite);
      if (stamps.length > 0) {
        const silentMs = Math.max(0, nowMs - Math.max(...stamps));
        silentMinutes = Math.round(silentMs / MINUTE_MS);
        stale = silentMs > staleMs;
      }
    }
    summary.silentMinutes = silentMinutes;
    summary.stale = stale;
    result.live.push({ sliceId: entry.id, sources, silentMinutes, stale, tier: entry.tier, loadClass: entry.loadClass, commitMode: entry.commitMode, protected: entry.protected });
    if (stale) result.silent.push({ sliceId: entry.id, silentMinutes });
  }

  // pass 2: held, blocked, ready
  const compiledScopes = (entry) => entry.scopes.map(compileAlternative);
  const byId = new Map(queue.slices.map((entry) => [entry.id, entry]));
  for (const entry of queue.slices) {
    const summary = summaries.get(entry.id);
    if (summary.status !== null) continue;
    if (entry.state !== "ready") {
      summary.status = "held";
      summary.reasons.push({ code: entry.state });
    } else if (summary.attempts >= maxAttempts) {
      summary.status = "held";
      summary.reasons.push({ code: "attempts-exhausted", attempts: summary.attempts, maxAttempts });
    } else {
      const unmet = entry.dependsOn.filter((dep) => summaries.get(dep)?.status !== "done");
      const cancelled = unmet.filter((dep) => byId.get(dep)?.state === "cancelled");
      const waiting = unmet.filter((dep) => !cancelled.includes(dep));
      summary.waitsOn = unmet;
      if (waiting.length > 0) summary.reasons.push({ code: "dependency", waitsOn: waiting });
      if (cancelled.length > 0) summary.reasons.push({ code: "dependency-cancelled", waitsOn: cancelled });
      if (unmet.length === 0) {
        const mine = compiledScopes(entry);
        const overlapping = liveIds.filter((id) => id !== entry.id && findOverlap(mine, compiledScopes(byId.get(id))) !== null);
        if (overlapping.length > 0) summary.reasons.push({ code: "scope-overlap", with: overlapping });
        const protectedLive = entry.protected ? liveIds.filter((id) => id !== entry.id && byId.get(id).protected) : [];
        if (protectedLive.length > 0) summary.reasons.push({ code: "protected-live", with: protectedLive });
        const committingLive = entry.commitMode === "self-commit" ? liveIds.filter((id) => id !== entry.id && byId.get(id).commitMode === "self-commit") : [];
        if (committingLive.length > 0) summary.reasons.push({ code: "commit-live", with: committingLive });
      }
      summary.status = summary.reasons.length > 0 ? "blocked" : "ready";
    }
  }
  for (const entry of queue.slices) {
    const summary = summaries.get(entry.id);
    result.slices.push(summary);
    counts[summary.status] += 1;
    if (summary.status === "ready") result.ready.push(entry.id);
    else if (summary.status === "held") result.held.push({ sliceId: entry.id, reasons: summary.reasons });
    else if (summary.status === "blocked") result.blocked.push({ sliceId: entry.id, reasons: summary.reasons });
  }
  return result;
}

/**
 * C75 AF V13 (the PO asked twice "when are you done"): the slices done and open of a status, and a rough remaining time, for the status line. Pure read of two inputs the caller already holds: the
 * `readyAndLive` status (`slices`, `counts`) and the session ledger events. The duration of a finished slice is its last `launch` to its `finish` (a `reap` is not a finish) in the ledger, counted only for a
 * slice the queue holds as `done`; a slice done from commit evidence has no pair and is not counted. The estimate is the median duration times the open slices (ready, live, held, blocked), marked
 * `(estimate)`; it is null with fewer than two measured slices, with nothing open, or when an event is unreadable. It is never a gate and never refuses.
 */
export function sliceProgress({ slices, counts, events }) {
  const open = counts.ready + counts.live + counts.held + counts.blocked;
  const progress = (durations) => {
    const sorted = [...durations.values()].sort((a, b) => a - b);
    const middle = sorted.length >> 1;
    const median = sorted.length === 0 ? 0 : sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    const minutes = Math.max(1, Math.round((median * open) / 60_000));
    const estimate = sorted.length < 2 || open === 0 ? null : minutes >= 120 ? `~${(minutes / 60).toFixed(1)} h (estimate)` : `~${minutes} min (estimate)`;
    return { done: counts.done, open, finishedWithDuration: sorted.length, estimate };
  };
  const done = new Set(slices.filter((entry) => entry.status === "done").map((entry) => entry.id));
  const launched = new Map();
  const durations = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    const at = Date.parse(event?.at);
    if (!done.has(event?.sliceId) || !Number.isFinite(at)) continue;
    if (event.type === "launch") launched.set(event.sliceId, at);
    else if (event.type === "finish" && event.how !== "reap" && launched.has(event.sliceId) && at >= launched.get(event.sliceId)) durations.set(event.sliceId, at - launched.get(event.sliceId));
  }
  return progress(durations);
}
