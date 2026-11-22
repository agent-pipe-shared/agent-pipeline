// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-2" (layer 1), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { validateContinuityState } from "../lib/continuity-state.mjs";
import { canonicalJson as canonicalDecisionJson, validateCourseDecisionBrief, validateCourseDecisionIntent, validateCourseDecisionReceipt } from "../lib/review-economy.mjs";
import { derivePoGateRepositoryFingerprint } from "../lib/po-gate-authority.mjs";
import { dualEvaluateDecisionReference } from "../lib/decision-reference-dual-evaluation.mjs";
import { discoverRepository } from "../lib/worktree-lifecycle.mjs";
import { GOVERNANCE_GATE_SOURCE_SCHEMA, buildGovernanceGateAction, buildGovernanceGateRetry, preflightGovernanceActionOutput, writeGovernanceGateAction } from "../lib/governance-gate-action.mjs";
import { canonicalJson } from "../lib/pipeline-state-core.mjs";
import { sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { SHA256_RE } from "../lib/pipeline-state-plan-approval-core.mjs";
import { parseLockRecord, replaceFdContents, safeUnlink, syncDirectory } from "../lib/pipeline-state-authority-lock-core.mjs";
import { CONTINUITY_REQUEST_MAX_BYTES, CONTINUITY_RESULT_MAX_BYTES, FINAL_ENTRY_KEYS, FINAL_INTEGRATION_MAX_BYTES, GOVERNANCE_GATE_RESULT_SCHEMA, GOVERNANCE_NOT_APPLICABLE, NEXT_TRANSITION_KEYS, POST_RESULT_SENTINEL, RESULT_APPEND_COLLECTIONS, RESULT_BINDING_KEYS, exactObjectKeys } from "./pipeline-state-c34-1.mjs";

export function stateWriteSucceeded(result) {
  if (result.ok) return true;
  if (result.committed) {
    console.error(`Error: state replacement committed, but durability is indeterminate (${result.code}); mutation is NOT reported as zero.`);
  } else if (result.committed === null) {
    console.error(`Error: state replacement disposition is indeterminate (${result.code}); inspect persisted state before retry.`);
  } else if (result.externalMutation === true) {
    console.error(`Error: state replacement did not commit (${result.code}), but a companion mutation may have occurred; inspect persisted files before retrying.`);
  } else {
    console.error(`Error: serialized state write failed before commit (${result.code}); zero mutation.`);
  }
  return false;
}

export function buildRequestedGovernanceGateAction({ dir, state, eventOutPath, action, candidate, approvalSubjectSha256 }) {
  preflightGovernanceActionOutput({ rootDir: dir, eventOutPath });
  return buildGovernanceGateAction({
    schema: GOVERNANCE_GATE_SOURCE_SCHEMA,
    approvalSubjectSha256,
    action,
    candidate,
    featureId: state.activeFeature?.id ?? GOVERNANCE_NOT_APPLICABLE,
    sessionId: GOVERNANCE_NOT_APPLICABLE,
  });
}

export function publishRequestedGovernanceGateAction({ dir, eventOutPath, event }) {
  try {
    const published = writeGovernanceGateAction({ rootDir: dir, eventOutPath, event });
    console.log(JSON.stringify({
      schema: GOVERNANCE_GATE_RESULT_SCHEMA,
      status: "completed",
      source: "approved",
      eventOutPath,
      event: published.event,
    }));
    return 0;
  } catch (error) {
    console.error(JSON.stringify({
      schema: GOVERNANCE_GATE_RESULT_SCHEMA,
      status: "source-complete/event-unavailable",
      source: "approved",
      code: error?.code ?? "GGA-OUTPUT-UNAVAILABLE",
      retry: buildGovernanceGateRetry({ eventOutPath, event }),
    }));
    return 2;
  }
}

/**
 * Fixed, single-line marker embedding the machine's own current lifecycle
 * phase (`project/pipeline-state.json`'s `activeFeature.phase`), mirroring
 * `check-release-state-consistency.mjs`'s pattern: a machine-computed fact
 * rendered as literal text a checker can find verbatim in `docs/state.md`,
 * rather than a checker re-deriving prose from the state file itself.
 *
 * pipeline.state-phase-projection-atomicity
 * (backlog/items/2026-08-29-docs-state-human-summary-diverges-from-machine-next-action.md):
 * this marker is kept in sync by `syncStatePhaseMarker` below, called from
 * `syncNextActionDocs` at every phase-affecting command's existing
 * best-effort docs-resync point -- the same call sites that already resync
 * "## Next action" -- so the marker cannot outlive the state write that
 * produced it.
 */
export function statePhaseProjectionMarker(state) {
  const feature = state?.activeFeature;
  if (feature === null || feature === undefined || typeof feature.id !== "string" || typeof feature.phase !== "string") {
    return "**Lifecycle phase:** no active feature";
  }
  return `**Lifecycle phase:** feature \`${feature.id}\` · phase \`${feature.phase}\``;
}

const STATE_PHASE_MARKER_PREFIX = "**Lifecycle phase:**";

/**
 * Insert-or-replace `markerLine` inside `markdown`. Replaces an existing
 * marker line in place (found by its fixed prefix, wherever it sits); with
 * none present, anchors a first insertion to the "## Next action" heading
 * `syncStateMdNextAction` already maintains (the one section this repo's
 * onboarding template guarantees exists in a project's `docs/state.md`).
 * Returns `null` -- never guesses -- when neither an existing marker line
 * nor that heading is found, so a caller can fail closed exactly like
 * `replaceNextActionSection` does for the section it owns.
 */
function upsertStatePhaseMarkerLine(markdown, markerLine) {
  const lines = markdown.split("\n");
  const existingIndex = lines.findIndex((line) => line.startsWith(STATE_PHASE_MARKER_PREFIX));
  if (existingIndex !== -1) {
    if (lines[existingIndex] === markerLine) return markdown;
    lines[existingIndex] = markerLine;
    return lines.join("\n");
  }
  const headingIndex = lines.findIndex((line) => line.trim() === "## Next action");
  if (headingIndex === -1) return null;
  const insertAt = lines[headingIndex + 1] === "" ? headingIndex + 2 : headingIndex + 1;
  lines.splice(insertAt, 0, markerLine, "");
  return lines.join("\n");
}

/**
 * Best-effort resync of the `statePhaseProjectionMarker` line in
 * `docs/state.md`, called alongside `syncStateMdNextAction` below. Never
 * throws itself (wrapped by its caller, `syncNextActionDocs`); reads the
 * fixed `docs/state.md` path directly rather than resolving a project's
 * configured handover path (see `syncStateMdNextAction`'s calibration
 * lookup) -- a deliberate, disclosed simplification: this sync targets the
 * common case, not every possible handover-path override.
 */
export function syncStatePhaseMarker(dir, state) {
  const path = join(dir, "docs/state.md");
  let markdown;
  try {
    markdown = readFileSync(path, "utf8");
  } catch {
    return;
  }
  const updated = upsertStatePhaseMarkerLine(markdown, statePhaseProjectionMarker(state));
  if (updated === null || updated === markdown) return;
  writeFileSync(path, updated, "utf8");
}

export function assertContinuityLockOwned(lock) {
  const current = parseLockRecord(readFileSync(lock.path, "utf8"));
  return current !== null && current.token === lock.token && current.ownerNonce === lock.ownerNonce;
}

export function safeRequestFile(dir, requestFile) {
  if (typeof requestFile !== "string" || requestFile.length < 1 || requestFile.length > 240
    || isAbsolute(requestFile) || requestFile.includes("\\") || requestFile.includes("\0")) return null;
  const parts = requestFile.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  const candidate = resolve(dir, requestFile);
  const rel = relative(resolve(dir), candidate);
  if (rel === "" || rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) return null;
  try {
    const stat = lstatSync(candidate);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > CONTINUITY_REQUEST_MAX_BYTES) return null;
    const real = realpathSync(candidate);
    const realRel = relative(realpathSync(dir), real);
    return realRel !== "" && !realRel.startsWith(`..${sep}`) && realRel !== ".." && !isAbsolute(realRel) ? real : null;
  } catch {
    return null;
  }
}

export function readContinuityRequest(dir, requestFile) {
  const path = safeRequestFile(dir, requestFile);
  if (path === null) return { ok: false, code: "PS-CONTINUITY-REQUEST-FILE" };
  try {
    const value = JSON.parse(readFileSync(path, "utf8"));
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? { ok: true, value }
      : { ok: false, code: "PS-CONTINUITY-REQUEST" };
  } catch {
    return { ok: false, code: "PS-CONTINUITY-REQUEST" };
  }
}

/**
 * H-AC-12's dual-evaluation for the two commands that GRANT human authority from this CLI
 * (`approve-push`, `approve-deploy`). ONE body rather than duplicated per command, mirroring
 * how `hooks/guard-devplan.mjs` keeps a single `resolveHumanDecisionReadback` for its own two
 * callers, and shaped exactly like `lib/change-control.mjs`'s optional `decisionReference`:
 * strictly opt-in, so an invocation that passes no `--decision-reference` never reaches this
 * function and both commands behave byte-for-byte as they did before.
 *
 * `legacyOk` is `true` because every caller invokes this only AFTER all of its pre-existing
 * checks have passed (policy, flags, candidate, proof verification, replay) and BEFORE its
 * first mutation -- the same "this point is only reached once the legacy verdict already
 * holds" contract guard-devplan.mjs's generalized path documents.
 *
 * The second, decision-anchored reader binds the canonical reference to what this process can
 * independently observe about the action actually being recorded: the candidate commit AND
 * tree, plus the repository fingerprint derived from the real Git topology. An unresolvable
 * topology returns `false` (disagreement -> fail closed), never a pass-through.
 */
export function evaluateOptInDecisionReference(dir, requestFile, candidate) {
  const path = safeRequestFile(dir, requestFile);
  if (path === null) return { ok: false, code: "DECISION-REFERENCE-FILE" };
  let reference;
  try { reference = JSON.parse(readFileSync(path, "utf8")); } catch { return { ok: false, code: "DECISION-REFERENCE-UNREADABLE" }; }
  // A reference that cannot be read must NEVER degrade into "no reference was supplied": the
  // shared primitive treats null/undefined as "no second reader consulted" and returns the
  // legacy verdict unchanged, so an unreadable or non-object file is refused HERE -- otherwise
  // a broken file would silently buy back the exact single-evaluation path this criterion closes.
  if (reference === null || typeof reference !== "object" || Array.isArray(reference)) {
    return { ok: false, code: "DECISION-REFERENCE-UNREADABLE" };
  }
  const evaluation = dualEvaluateDecisionReference({
    legacyOk: true,
    reference,
    resolveReference: (ref) => {
      let fingerprint;
      try {
        const repository = discoverRepository(dir, { timeout: 5000 });
        fingerprint = derivePoGateRepositoryFingerprint({
          gitCommonDir: repository.commonDir,
          primaryRoot: repository.primaryRoot,
        });
      } catch {
        return false; // topology unresolved -> the second reader cannot confirm -> disagreement
      }
      return ref.candidate.commit === candidate.commit
        && ref.candidate.tree === candidate.tree
        && ref.checkpoint.repositoryFingerprint === fingerprint;
    },
  });
  if (!evaluation.ok) {
    return {
      ok: false,
      code: "DECISION-REFERENCE-DISAGREEMENT",
      // H-AC-12's second sentence: the shared compatibility owner and expiry are carried on
      // the evaluation result and surfaced to the operator, never left implicit in a comment.
      detail: `legacy=${evaluation.legacyOk}, decision-reference=${evaluation.ledgerOk}, `
        + `compatibility owner "${evaluation.compat.owner}", expiry `
        + `${new Date(evaluation.compat.expiresAtEpochMs).toISOString()}`,
    };
  }
  return { ok: true, reference };
}

function hashBoundRepoFile(dir, binding, maxBytes = 1_048_576) {
  if (!exactObjectKeys(binding, ["path", "sha256"])
    || typeof binding.path !== "string"
    || binding.path.length < 1
    || binding.path.length > 240
    || !SHA256_RE.test(binding.sha256)
    || isAbsolute(binding.path)
    || binding.path.includes("\\")
    || binding.path.includes("\0")) return false;
  const parts = binding.path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return false;
  const candidate = resolve(dir, binding.path);
  try {
    const stat = lstatSync(candidate);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maxBytes) return false;
    const real = realpathSync(candidate);
    const realRel = relative(realpathSync(dir), real);
    if (realRel === "" || realRel === ".." || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) return false;
    return createHash("sha256").update(readFileSync(real)).digest("hex") === binding.sha256;
  } catch {
    return false;
  }
}

export function validateContinuityCloseRequest(dir, base, request) {
  const continuity = base.continuity;
  if (!exactObjectKeys(request, ["schema", "featureId", "expectedRevision", "result", "closeEvidence"])
    || request.schema !== "pipeline.continuity-close.v0"
    || request.featureId !== base.activeFeature?.id
    || !Number.isSafeInteger(request.expectedRevision)
    || request.expectedRevision !== continuity?.revision
    || continuity.queueHead?.nextAction !== "close"
    || continuity.queueHead?.dispatch !== null
    || continuity.blocker !== null
    || continuity.decisionTxn !== null
    || continuity.authority.result === null
    || !exactObjectKeys(request.result, ["path", "sha256"])
    || request.result.path !== continuity.authority.result.path
    || request.result.sha256 !== continuity.authority.result.sha256
    || !hashBoundRepoFile(dir, request.result)
    || !hashBoundRepoFile(dir, request.closeEvidence)) return false;
  return validateContinuityState(continuity, base.activeFeature.id).ok;
}

export function parseExpectedRevision(raw, allowAbsent = false) {
  if (allowAbsent && raw === "absent") return { ok: true, value: "absent" };
  if (!/^(0|[1-9][0-9]*)$/.test(raw ?? "")) return { ok: false };
  const value = Number(raw);
  return Number.isSafeInteger(value) ? { ok: true, value } : { ok: false };
}

export function sameJson(left, right) {
  try {
    const leftStack = new Set();
    const rightStack = new Set();
    const compare = (leftValue, rightValue) => {
      if (leftValue === null || rightValue === null) return leftValue === rightValue;
      if (typeof leftValue !== typeof rightValue) return false;
      if (typeof leftValue === "string" || typeof leftValue === "boolean") return leftValue === rightValue;
      if (typeof leftValue === "number") {
        return Number.isFinite(leftValue) && Number.isFinite(rightValue) && leftValue === rightValue;
      }
      if (typeof leftValue !== "object"
        || leftStack.has(leftValue) || rightStack.has(rightValue)) return false;
      const leftArray = Array.isArray(leftValue);
      if (leftArray !== Array.isArray(rightValue)) return false;
      const leftPrototype = Object.getPrototypeOf(leftValue);
      const rightPrototype = Object.getPrototypeOf(rightValue);
      if (!leftArray
        && (leftPrototype !== Object.prototype && leftPrototype !== null)) return false;
      if (!leftArray
        && (rightPrototype !== Object.prototype && rightPrototype !== null)) return false;
      leftStack.add(leftValue);
      rightStack.add(rightValue);
      try {
        if (leftArray) {
          if (leftValue.length !== rightValue.length
            || Reflect.ownKeys(leftValue).length !== leftValue.length + 1
            || Reflect.ownKeys(rightValue).length !== rightValue.length + 1) return false;
          for (let index = 0; index < leftValue.length; index += 1) {
            const leftDescriptor = Object.getOwnPropertyDescriptor(leftValue, String(index));
            const rightDescriptor = Object.getOwnPropertyDescriptor(rightValue, String(index));
            if (leftDescriptor === undefined || rightDescriptor === undefined
              || !Object.hasOwn(leftDescriptor, "value") || !Object.hasOwn(rightDescriptor, "value")
              || !compare(leftDescriptor.value, rightDescriptor.value)) return false;
          }
          return true;
        }
        const leftKeys = Reflect.ownKeys(leftValue);
        const rightKeys = Reflect.ownKeys(rightValue);
        if (leftKeys.some((key) => typeof key !== "string")
          || rightKeys.some((key) => typeof key !== "string")
          || leftKeys.length !== rightKeys.length) return false;
        leftKeys.sort();
        rightKeys.sort();
        for (let index = 0; index < leftKeys.length; index += 1) {
          if (leftKeys[index] !== rightKeys[index]) return false;
          const leftDescriptor = Object.getOwnPropertyDescriptor(leftValue, leftKeys[index]);
          const rightDescriptor = Object.getOwnPropertyDescriptor(rightValue, rightKeys[index]);
          if (leftDescriptor?.enumerable !== true || rightDescriptor?.enumerable !== true
            || !Object.hasOwn(leftDescriptor, "value") || !Object.hasOwn(rightDescriptor, "value")
            || !compare(leftDescriptor.value, rightDescriptor.value)) return false;
        }
        return true;
      } finally {
        leftStack.delete(leftValue);
        rightStack.delete(rightValue);
      }
    };
    return compare(left, right);
  } catch {
    return false;
  }
}

/* JSON parser used for the authority block. JSON.parse silently accepts duplicate
 * keys, so the Result codec owns this small closed parser and records the exact
 * append-only collection token/entry ranges needed for byte-preserving splices. */
function parseResultJsonStrict(source) {
  let i = 0;
  const collectionRanges = Object.create(null);
  const collectionEntryRanges = Object.create(null);
  const ws = () => { while (i < source.length && /[ \t\n]/.test(source[i])) i++; };
  const string = () => {
    if (source[i] !== '"') throw new Error("string expected");
    const start = i++;
    while (i < source.length) {
      const ch = source[i++];
      if (ch === '"') return JSON.parse(source.slice(start, i));
      if (ch === "\\") {
        const esc = source[i++];
        if (esc === "u") {
          if (!/^[a-fA-F0-9]{4}$/.test(source.slice(i, i + 4))) throw new Error("bad escape");
          i += 4;
        } else if (!'"\\/bfnrt'.includes(esc ?? "")) throw new Error("bad escape");
      } else if (ch.charCodeAt(0) < 0x20) throw new Error("control character");
    }
    throw new Error("unterminated string");
  };
  const value = (path = []) => {
    ws();
    if (source[i] === '"') return string();
    if (source[i] === "{") {
      i++;
      const out = {};
      const seen = new Set();
      ws();
      if (source[i] === "}") { i++; return out; }
      while (true) {
        ws();
        const key = string();
        if (seen.has(key)) throw new Error("duplicate key");
        seen.add(key);
        ws();
        if (source[i++] !== ":") throw new Error("colon expected");
        ws();
        const childStart = i;
        out[key] = value([...path, key]);
        const childEnd = i;
        if (path.length === 0 && RESULT_APPEND_COLLECTIONS.has(key)) {
          if (!Array.isArray(out[key])) throw new Error(`${key} must be array`);
          collectionRanges[key] = { start: childStart, end: childEnd };
        }
        ws();
        const separator = source[i++];
        if (separator === "}") return out;
        if (separator !== ",") throw new Error("comma expected");
      }
    }
    if (source[i] === "[") {
      const collection = path.length === 1 && RESULT_APPEND_COLLECTIONS.has(path[0]) ? path[0] : null;
      i++;
      const out = [];
      const ranges = [];
      ws();
      if (source[i] === "]") { i++; if (collection !== null) collectionEntryRanges[collection] = ranges; return out; }
      while (true) {
        ws();
        const start = i;
        out.push(value([...path, String(out.length)]));
        const end = i;
        ranges.push({ start, end });
        ws();
        const separator = source[i++];
        if (separator === "]") { if (collection !== null) collectionEntryRanges[collection] = ranges; return out; }
        if (separator !== ",") throw new Error("comma expected");
      }
    }
    const tail = source.slice(i);
    const literal = /^(true|false|null)/.exec(tail);
    if (literal) {
      i += literal[0].length;
      return literal[0] === "true" ? true : literal[0] === "false" ? false : null;
    }
    const number = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(tail);
    if (!number) throw new Error("value expected");
    i += number[0].length;
    const parsed = Number(number[0]);
    if (!Number.isFinite(parsed) || (Number.isInteger(parsed) && !Number.isSafeInteger(parsed))) throw new Error("unsafe number");
    return parsed;
  };
  const parsed = value();
  ws();
  if (i !== source.length || parsed === null || typeof parsed !== "object" || Array.isArray(parsed)
    || collectionRanges.finalIntegrations === undefined) throw new Error("invalid result root");
  return {
    parsed,
    collectionRanges,
    collectionEntryRanges,
    // Backwards-compatible aliases for final-integration helpers below.
    arrayRange: collectionRanges.finalIntegrations,
    entryRanges: collectionEntryRanges.finalIntegrations ?? [],
  };
}

const POST_RESULT_SENTINEL_PATHS = new Set([
  "queueHead.dispatch.authorityDigests.resultSha256",
]);

function sentinelPositionsAreClosed(value, path = []) {
  if (value === POST_RESULT_SENTINEL) return POST_RESULT_SENTINEL_PATHS.has(path.join("."));
  if (Array.isArray(value)) {
    return value.every((child, index) => sentinelPositionsAreClosed(child, [...path, String(index)]));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).every(([key, child]) => sentinelPositionsAreClosed(child, [...path, key]));
  }
  return true;
}

/* A historical Result entry is authority, not an opaque checksum tuple. Rebuild a
 * complete continuity state at the integrated revision and pass it through the
 * canonical closed-schema validator. The synthetic Result path is recoverable from
 * a decision brief when present; all other synthetic fields are fixed and inert. */
function validHistoricalFinalSemantics(entry) {
  const nextDispatch = entry.nextTransition?.queueHead?.dispatch ?? null;
  if (entry.integratedRevision !== entry.identity?.queueRevision + 1
    || entry.identity?.authorityDigests?.resultSha256 !== entry.preResultSha256
    || !sentinelPositionsAreClosed(entry.nextTransition)
    || (nextDispatch !== null
      && nextDispatch.authorityDigests?.resultSha256 !== POST_RESULT_SENTINEL)
    || (entry.finalOutcome === "failed" && entry.nextTransition?.blocker === null)) return false;
  const materialized = replaceSentinel(entry.nextTransition, "0".repeat(64));
  const resultPath = materialized.blocker?.decisionBrief?.resultPath ?? "Result.md";
  const synthetic = {
    schema: "pipeline.continuity.v0",
    featureId: entry.identity.featureId,
    revision: entry.integratedRevision,
    runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator" },
    authority: {
      prd: { path: "PRD.md", sha256: entry.identity.authorityDigests.prdSha256 },
      spec: { path: "Spec.md", sha256: entry.identity.authorityDigests.specSha256 },
      result: { path: resultPath, sha256: "0".repeat(64) },
    },
    queueHead: materialized.queueHead,
    blocker: materialized.blocker,
    acknowledgedFinal: {
      identity: entry.identity,
      resultDigest: entry.finalDigest,
      finalOutcome: entry.finalOutcome,
      integratedRevision: entry.integratedRevision,
    },
    resume: materialized.resume,
    recovery: materialized.recovery,
    decisionTxn: materialized.decisionTxn,
    capacity: materialized.capacity,
  };
  return validateContinuityState(synthetic, entry.identity.featureId).ok;
}

function validateFinalEntry(entry, raw) {
  try {
    if (!exactObjectKeys(entry, [...FINAL_ENTRY_KEYS])
      || !entry.integrationId?.startsWith("fi-")
      || entry.integrationId.length !== 67
      || !SHA256_RE.test(entry.integrationId.slice(3))
      || !SHA256_RE.test(entry.finalDigest)
      || !SHA256_RE.test(entry.preResultSha256)
      || !SHA256_RE.test(entry.nextTransitionSha256)
      || !new Set(["succeeded", "failed"]).has(entry.finalOutcome)
      || !Number.isSafeInteger(entry.integratedRevision)
      || !exactObjectKeys(entry.nextTransition, [...NEXT_TRANSITION_KEYS])
      || Buffer.byteLength(raw, "utf8") > FINAL_INTEGRATION_MAX_BYTES
      || canonicalJson(entry) !== raw
      || sha256Bytes(canonicalJson(entry.nextTransition)) !== entry.nextTransitionSha256
      || !validHistoricalFinalSemantics(entry)) return false;
    const tuple = {
      identity: entry.identity,
      finalDigest: entry.finalDigest,
      finalOutcome: entry.finalOutcome,
      preResultSha256: entry.preResultSha256,
      nextTransitionSha256: entry.nextTransitionSha256,
    };
    return entry.integrationId === `fi-${sha256Bytes(canonicalJson(tuple))}`;
  } catch {
    return false;
  }
}

function collectionFormattingIsCanonical(strict, json, name) {
  const range = strict.collectionRanges[name];
  if (range === undefined) return true;
  const entries = strict.parsed[name];
  const ranges = strict.collectionEntryRanges[name] ?? [];
  if (!Array.isArray(entries) || entries.length !== ranges.length) return false;
  const arrayRaw = json.slice(range.start, range.end);
  return (entries.length === 0 && arrayRaw === "[]")
    || (entries.length > 0
      && arrayRaw === `[\n    ${ranges.map((entryRange) => json.slice(entryRange.start, entryRange.end)).join(",\n    ")}\n  ]`);
}

/* Course artifacts are Result-owned append-only evidence.  Validate the exact
 * canonical bytes first, then their semantic and cross-entry bindings; a State
 * pointer is checked by the transaction that consumes it. */
function validateCourseArtifacts(strict, json) {
  const names = ["decisionBriefs", "courseDecisionIntents", "courseDecisionReceipts"];
  if (names.some((name) => !collectionFormattingIsCanonical(strict, json, name))) return false;
  const briefs = strict.parsed.decisionBriefs ?? [];
  const intents = strict.parsed.courseDecisionIntents ?? [];
  const receipts = strict.parsed.courseDecisionReceipts ?? [];
  const briefById = new Map();
  const intentByDigest = new Map();
  const intentKeys = new Set();
  const receiptKeys = new Set();
  for (let index = 0; index < briefs.length; index++) {
    const raw = json.slice(strict.collectionEntryRanges.decisionBriefs[index].start, strict.collectionEntryRanges.decisionBriefs[index].end);
    const brief = briefs[index];
    let verdict;
    try { verdict = validateCourseDecisionBrief(brief); } catch { return false; }
    if (!verdict.ok || canonicalDecisionJson(brief) !== raw || briefById.has(brief.briefId)) return false;
    briefById.set(brief.briefId, { brief, sha256: verdict.sha256, raw });
  }
  for (let index = 0; index < intents.length; index++) {
    const raw = json.slice(strict.collectionEntryRanges.courseDecisionIntents[index].start, strict.collectionEntryRanges.courseDecisionIntents[index].end);
    const intent = intents[index];
    const brief = briefById.get(intent?.briefId);
    if (!brief || intent.briefSha256 !== brief.sha256 || intentKeys.has(intent.idempotencyKey)) return false;
    let verdict;
    try {
      verdict = validateCourseDecisionIntent(intent, {
        briefId: brief.brief.briefId,
        briefSha256: brief.sha256,
        blockerSignature: intent.blockerSignature,
        optionIds: brief.brief.alternatives.map(({ optionId }) => optionId),
      });
    } catch { return false; }
    if (!verdict.ok || canonicalDecisionJson(intent) !== raw) return false;
    intentKeys.add(intent.idempotencyKey);
    intentByDigest.set(verdict.sha256, { intent, sha256: verdict.sha256, raw });
  }
  for (let index = 0; index < receipts.length; index++) {
    const raw = json.slice(strict.collectionEntryRanges.courseDecisionReceipts[index].start, strict.collectionEntryRanges.courseDecisionReceipts[index].end);
    const receipt = receipts[index];
    const intent = intentByDigest.get(receipt?.intentSha256);
    if (!intent || receiptKeys.has(receipt.idempotencyKey)) return false;
    let verdict;
    try { verdict = validateCourseDecisionReceipt(receipt, intent.intent); } catch { return false; }
    if (!verdict.ok || canonicalDecisionJson(receipt) !== raw) return false;
    receiptKeys.add(receipt.idempotencyKey);
  }
  return true;
}

function resolveResultPathWithoutSymlinks(dir, relativePath) {
  const root = realpathSync(dir);
  let current = root;
  const parts = relativePath.split("/");
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]);
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()
      || (index < parts.length - 1 && !stat.isDirectory())
      || (index === parts.length - 1 && !stat.isFile())) return null;
    const real = realpathSync(current);
    const rel = relative(root, real);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)
      || real !== current) return null;
  }
  return { root, path: current, parent: dirname(current), relativePath };
}

export function readResultAuthority(dir, binding) {
  if (!exactObjectKeys(binding, [...RESULT_BINDING_KEYS])
    || !SHA256_RE.test(binding.preResultSha256 ?? "")
    || typeof binding.path !== "string" || binding.path.length < 1 || binding.path.length > 240
    || isAbsolute(binding.path) || binding.path.includes("\\") || binding.path.includes("\0")
    || binding.path.split("/").some((part) => part === "" || part === "." || part === "..")) {
    return { ok: false, code: "PS-CONTINUITY-RESULT-BINDING" };
  }
  try {
    const resolved = resolveResultPathWithoutSymlinks(dir, binding.path);
    if (resolved === null) return { ok: false, code: "PS-CONTINUITY-RESULT-PATH" };
    const stat = lstatSync(resolved.path);
    if (stat.size < 1 || stat.size > CONTINUITY_RESULT_MAX_BYTES) {
      return { ok: false, code: "PS-CONTINUITY-RESULT-PATH" };
    }
    const bytes = readFileSync(resolved.path);
    const text = bytes.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(bytes) || text.startsWith("\uFEFF") || text.includes("\r")) {
      return { ok: false, code: "PS-CONTINUITY-RESULT-CODEC" };
    }
    const matches = [...text.matchAll(/^```pipeline-result\n([\s\S]*?)\n```$/gm)];
    if (matches.length !== 1) return { ok: false, code: "PS-CONTINUITY-RESULT-FENCE" };
    const json = matches[0][1];
    const jsonStart = matches[0].index + "```pipeline-result\n".length;
    const strict = parseResultJsonStrict(json);
    const integrations = strict.parsed.finalIntegrations;
    const integrationIds = new Set();
    const identities = new Set();
    for (let index = 0; index < integrations.length; index++) {
      const range = strict.entryRanges[index];
      const raw = json.slice(range.start, range.end);
      const entry = integrations[index];
      if (!validateFinalEntry(entry, raw)) return { ok: false, code: "PS-CONTINUITY-RESULT-NONCANONICAL" };
      const identityKey = canonicalJson(entry.identity);
      if (integrationIds.has(entry.integrationId) || identities.has(identityKey)) {
        return { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT" };
      }
      integrationIds.add(entry.integrationId);
      identities.add(identityKey);
    }
    if (!collectionFormattingIsCanonical(strict, json, "finalIntegrations")) {
      return { ok: false, code: "PS-CONTINUITY-RESULT-NONCANONICAL" };
    }
    if (!validateCourseArtifacts(strict, json)) return { ok: false, code: "PS-CONTINUITY-RESULT-NONCANONICAL" };
    return {
      ok: true, code: "PS-CONTINUITY-RESULT-VALID", path: resolved.path, bytes, text,
      sha256: sha256Bytes(bytes), json, jsonStart, strict, repoRoot: resolved.root,
      relativePath: resolved.relativePath,
      decisionBriefs: strict.parsed.decisionBriefs ?? [],
      courseDecisionIntents: strict.parsed.courseDecisionIntents ?? [],
      courseDecisionReceipts: strict.parsed.courseDecisionReceipts ?? [],
    };
  } catch {
    return { ok: false, code: "PS-CONTINUITY-RESULT-INVALID" };
  }
}

export function replaceSentinel(value, digest) {
  if (value === POST_RESULT_SENTINEL) return digest;
  if (Array.isArray(value)) return value.map((child) => replaceSentinel(child, digest));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, replaceSentinel(child, digest)]));
  }
  return value;
}

export function buildFinalEntry(identity, finalDigest, finalOutcome, preResultSha256, nextTransition, integratedRevision) {
  if (!exactObjectKeys(nextTransition, [...NEXT_TRANSITION_KEYS])) return { ok: false, code: "PS-CONTINUITY-NEXT-TRANSITION" };
  try {
    const nextTransitionSha256 = sha256Bytes(canonicalJson(nextTransition));
    const tuple = { identity, finalDigest, finalOutcome, preResultSha256, nextTransitionSha256 };
    const entry = {
      integrationId: `fi-${sha256Bytes(canonicalJson(tuple))}`,
      identity: structuredClone(identity), finalDigest, finalOutcome, preResultSha256,
      nextTransition: structuredClone(nextTransition), nextTransitionSha256, integratedRevision,
    };
    const raw = canonicalJson(entry);
    return validateFinalEntry(entry, raw)
      ? { ok: true, entry, raw }
      : { ok: false, code: "PS-CONTINUITY-FINAL-ENTRY" };
  } catch {
    return { ok: false, code: "PS-CONTINUITY-FINAL-ENTRY" };
  }
}

export function spliceFinalEntry(result, built) {
  const { strict, json, jsonStart, text } = result;
  const integrations = strict.parsed.finalIntegrations;
  const identityKey = canonicalJson(built.entry.identity);
  const sameIdentityEntry = integrations.find((entry) => canonicalJson(entry.identity) === identityKey);
  if (sameIdentityEntry) {
    return sameIdentityEntry.integrationId === built.entry.integrationId && canonicalJson(sameIdentityEntry) === built.raw
      ? { ok: true, code: "PS-CONTINUITY-RESULT-ENTRY-EXISTS", bytes: result.bytes, duplicate: true }
      : { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT" };
  }
  const arrayRaw = json.slice(strict.arrayRange.start, strict.arrayRange.end);
  const nextArray = integrations.length === 0
    ? `[\n    ${built.raw}\n  ]`
    : `${arrayRaw.slice(0, -4)},\n    ${built.raw}\n  ]`;
  const absoluteStart = jsonStart + strict.arrayRange.start;
  const absoluteEnd = jsonStart + strict.arrayRange.end;
  const nextText = text.slice(0, absoluteStart) + nextArray + text.slice(absoluteEnd);
  const bytes = Buffer.from(nextText, "utf8");
  return bytes.length <= CONTINUITY_RESULT_MAX_BYTES
    ? { ok: true, code: "PS-CONTINUITY-RESULT-PREPARED", bytes, duplicate: false }
    : { ok: false, code: "PS-CONTINUITY-RESULT-SIZE" };
}

export function spliceCourseArtifact(result, collection, artifact) {
  if (!new Set(["decisionBriefs", "courseDecisionIntents", "courseDecisionReceipts"]).has(collection)
    || result.strict.collectionRanges[collection] === undefined) {
    return { ok: false, code: "PS-CONTINUITY-DECISION-COLLECTION" };
  }
  let raw;
  try { raw = canonicalDecisionJson(artifact); } catch { return { ok: false, code: "PS-CONTINUITY-DECISION-ENTRY" }; }
  const entries = result.strict.parsed[collection];
  const key = collection === "decisionBriefs" ? artifact?.briefId : artifact?.idempotencyKey;
  if (typeof key !== "string") return { ok: false, code: "PS-CONTINUITY-DECISION-ENTRY" };
  const matching = entries.find((entry) => (collection === "decisionBriefs" ? entry.briefId : entry.idempotencyKey) === key);
  if (matching) {
    try {
      return canonicalDecisionJson(matching) === raw
        ? { ok: true, code: "PS-CONTINUITY-DECISION-ENTRY-EXISTS", bytes: result.bytes, duplicate: true, raw }
        : { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT" };
    } catch { return { ok: false, code: "PS-CONTINUITY-RESULT-CONFLICT" }; }
  }
  const range = result.strict.collectionRanges[collection];
  const arrayRaw = result.json.slice(range.start, range.end);
  const nextArray = entries.length === 0
    ? `[\n    ${raw}\n  ]`
    : `${arrayRaw.slice(0, -4)},\n    ${raw}\n  ]`;
  const absoluteStart = result.jsonStart + range.start;
  const absoluteEnd = result.jsonStart + range.end;
  const bytes = Buffer.from(result.text.slice(0, absoluteStart) + nextArray + result.text.slice(absoluteEnd), "utf8");
  return bytes.length <= CONTINUITY_RESULT_MAX_BYTES
    ? { ok: true, code: "PS-CONTINUITY-RESULT-PREPARED", bytes, duplicate: false, raw }
    : { ok: false, code: "PS-CONTINUITY-RESULT-SIZE" };
}

export function priorResultBytes(result) {
  const { strict, json, jsonStart, text } = result;
  const count = strict.parsed.finalIntegrations.length;
  if (count === 0) return null;
  const arrayRaw = json.slice(strict.arrayRange.start, strict.arrayRange.end);
  const nextArray = count === 1
    ? "[]"
    : `${arrayRaw.slice(0, strict.entryRanges.at(-1).start - strict.arrayRange.start - 6)}\n  ]`;
  const absoluteStart = jsonStart + strict.arrayRange.start;
  const absoluteEnd = jsonStart + strict.arrayRange.end;
  return Buffer.from(text.slice(0, absoluteStart) + nextArray + text.slice(absoluteEnd), "utf8");
}

export function priorCourseArtifactBytes(result, collection, raw) {
  const range = result.strict.collectionRanges[collection];
  const ranges = result.strict.collectionEntryRanges[collection] ?? [];
  const entries = result.strict.parsed[collection] ?? [];
  if (range === undefined || entries.length === 0) return null;
  const lastRange = ranges.at(-1);
  if (!lastRange || result.json.slice(lastRange.start, lastRange.end) !== raw) return null;
  const arrayRaw = result.json.slice(range.start, range.end);
  const nextArray = entries.length === 1
    ? "[]"
    : `${arrayRaw.slice(0, lastRange.start - range.start - 6)}\n  ]`;
  const absoluteStart = result.jsonStart + range.start;
  const absoluteEnd = result.jsonStart + range.end;
  return Buffer.from(result.text.slice(0, absoluteStart) + nextArray + result.text.slice(absoluteEnd), "utf8");
}

export function atomicWriteResult(result, bytes, lock, deps = {}) {
  const tmp = `${result.path}.tmp.${lock.ownerNonce}`;
  let fd;
  let renamed = false;
  try {
    if (!assertContinuityLockOwned(lock)) return { ok: false, committed: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP" };
    let resolved = resolveResultPathWithoutSymlinks(result.repoRoot, result.relativePath);
    if (resolved === null || resolved.path !== result.path || resolved.parent !== dirname(tmp)) {
      return { ok: false, committed: false, code: "PS-CONTINUITY-RESULT-PATH" };
    }
    fd = openSync(tmp, "wx", 0o600);
    (deps.replaceResultFdContents ?? replaceFdContents)(fd, bytes);
    closeSync(fd);
    fd = undefined;
    if (!assertContinuityLockOwned(lock)) return { ok: false, committed: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP" };
    resolved = resolveResultPathWithoutSymlinks(result.repoRoot, result.relativePath);
    if (resolved === null || resolved.path !== result.path || resolved.parent !== dirname(tmp)) {
      return { ok: false, committed: false, code: "PS-CONTINUITY-RESULT-PATH" };
    }
    (deps.renameResultSync ?? renameSync)(tmp, result.path);
    renamed = true;
    const synced = deps.syncResultDirectory?.(dirname(result.path)) ?? syncDirectory(dirname(result.path));
    return synced.ok
      ? { ok: true, committed: true, code: "PS-CONTINUITY-RESULT-WRITTEN" }
      : { ok: false, committed: true, code: "PS-CONTINUITY-RESULT-DURABILITY-UNKNOWN" };
  } catch {
    try {
      if (readFileSync(result.path).equals(bytes)) {
        return { ok: false, committed: true, code: "PS-CONTINUITY-RESULT-DURABILITY-UNKNOWN" };
      }
    } catch { /* disposition remains unknown */ }
    return renamed
      ? { ok: false, committed: null, code: "PS-CONTINUITY-RESULT-COMMIT-INDETERMINATE" }
      : { ok: false, committed: false, code: "PS-CONTINUITY-RESULT-WRITE-IO" };
  } finally {
    if (fd !== undefined) closeSync(fd);
    if (!renamed) safeUnlink(tmp);
  }
}

export function continuityResultMatchesState(dir, continuity) {
  if (continuity.authority.result === null) return { ok: true };
  const result = readResultAuthority(dir, {
    path: continuity.authority.result.path,
    preResultSha256: continuity.authority.result.sha256,
  });
  return result.ok && result.sha256 === continuity.authority.result.sha256
    ? { ok: true, result }
    : { ok: false, code: result.ok ? "PS-CONTINUITY-RESULT-DIGEST" : result.code };
}

export function resultEntryById(entries, key, value) {
  return entries.find((entry) => entry?.[key] === value) ?? null;
}
