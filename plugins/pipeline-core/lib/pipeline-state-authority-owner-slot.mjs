// SPDX-License-Identifier: SUL-1.0
// ADR-0108 (candidate 33, trust-anchor slice 1): the owner slot of the state-authority write seam.
//
// A leaf. This file loads no other module, so its body has run before the body of any module that names it, in every load order.
// That is what lets scripts/pipeline-state.mjs (the facade) claim the slot in one load-time statement while files in lib/ still
// load the facade in a cycle.
//
// What it holds: the facade's `run` and the owner key, each set once by the one admitted caller. A module below the facade cannot
// keep "only the facade may do this" by the language, so the claim checks who calls it: the file of the calling frame has to be the
// facade's module address. The check holds against every ordinary module. It does not stop code that fabricates a call frame or the
// address (node:vm, a replaced Error.captureStackTrace, a replaced URL); such code can also write the State file directly
// (ADR-0108, "What is not proven").
//
// The public surface is closed: the three functions below, no state. scripts/architecture-boundary-check.test.mjs pins it (N1 to
// N6) and reads this file as text, comments included: it may name no other module and may publish nothing but function declarations.

const OWNER_REFUSALS = Object.freeze({
  "PS-AUTHORITY-OWNER-INVALID": "state-authority-owner-shape",
  "PS-AUTHORITY-OWNER-FOREIGN": "state-authority-owner-foreign-caller",
  "PS-AUTHORITY-OWNER-CONFLICT": "state-authority-owner-already-claimed",
  "PS-AUTHORITY-OWNER-UNREGISTERED": "state-authority-owner-unregistered",
});

// The two cells of the slot. Nothing returns the first; the second leaves this file only as the return value of an admitted claim.
let stateAuthorityOwnerRun = null;
let stateAuthorityOwnerKey = null;

/** A typed refusal: an Error named StateAuthorityOwnerError with a `code` and the fixed `reason` of that code. */
function ownerRefusal(code) {
  const error = new Error(OWNER_REFUSALS[code]);
  error.name = "StateAuthorityOwnerError";
  error.code = code;
  error.reason = OWNER_REFUSALS[code];
  return error;
}

/** The function of a plain object whose one own key is the data property `run`, or null. */
function ownerRunOf(candidate) {
  try {
    if (candidate === null || typeof candidate !== "object") return null;
    const prototype = Object.getPrototypeOf(candidate);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const keys = Reflect.ownKeys(candidate);
    if (keys.length !== 1 || keys[0] !== "run") return null;
    const descriptor = Object.getOwnPropertyDescriptor(candidate, "run");
    return typeof descriptor?.value === "function" ? descriptor.value : null;
  } catch {
    return null;
  }
}

/**
 * The file of the first frame above `boundary`, or null when no frame can be read. Error.prepareStackTrace and
 * Error.stackTraceLimit are set locally and are as they were afterwards on every path; a property that cannot be put back is a refusal.
 */
function callingFileAbove(boundary) {
  const saved = [];
  let file = null;
  try {
    for (const name of ["prepareStackTrace", "stackTraceLimit"]) saved.push([name, Object.hasOwn(Error, name), Error[name]]);
    Error.prepareStackTrace = (_error, frames) => frames;
    Error.stackTraceLimit = 1;
    const holder = {};
    Error.captureStackTrace(holder, boundary);
    // Read while the local formatter is installed: read later, the value can be a formatted string.
    const frame = Array.isArray(holder.stack) ? holder.stack[0] : null;
    const name = typeof frame?.getFileName === "function" ? frame.getFileName() : null;
    if (typeof name === "string") file = name;
  } catch {
    file = null;
  } finally {
    for (const [name, had, value] of saved) {
      try {
        if (had) Error[name] = value;
        else delete Error[name];
      } catch {
        file = null;
      }
    }
  }
  return file;
}

/**
 * Claims the slot for the facade and returns the owner key. Checked in this order: the shape of the argument (a plain object with the
 * one key `run` holding a function), the caller (the first frame above this function belongs to the facade's module file), set-once
 * (the same function again returns the same key, another function is a conflict). Every refusal is typed.
 */
export function claimStateAuthorityOwner(candidate) {
  const run = ownerRunOf(candidate);
  if (run === null) throw ownerRefusal("PS-AUTHORITY-OWNER-INVALID");
  let admitted = false;
  try {
    const facade = new URL("../scripts/pipeline-state.mjs", import.meta.url).href;
    admitted = typeof facade === "string" && callingFileAbove(claimStateAuthorityOwner) === facade;
  } catch {
    admitted = false;
  }
  if (!admitted) throw ownerRefusal("PS-AUTHORITY-OWNER-FOREIGN");
  if (stateAuthorityOwnerRun === null) {
    stateAuthorityOwnerRun = run;
    stateAuthorityOwnerKey = Object.freeze({});
  } else if (stateAuthorityOwnerRun !== run) {
    throw ownerRefusal("PS-AUTHORITY-OWNER-CONFLICT");
  }
  return stateAuthorityOwnerKey;
}

/** True for the key an admitted claim returned, and for nothing else. */
export function isStateAuthorityOwnerKey(value) {
  return stateAuthorityOwnerKey !== null && value === stateAuthorityOwnerKey;
}

/**
 * The sanctioned State command run for callers in lib/: it calls the facade's registered `run` with the same arguments and returns
 * what it returns. Before a claim (a process that never loaded the facade) it refuses and runs nothing.
 */
export function runSanctionedPipelineState(argv, deps) {
  if (stateAuthorityOwnerRun === null) throw ownerRefusal("PS-AUTHORITY-OWNER-UNREGISTERED");
  return stateAuthorityOwnerRun(argv, deps);
}
