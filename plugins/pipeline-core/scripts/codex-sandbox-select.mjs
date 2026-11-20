#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/**
 * Closed, model-free selector for the documented affected Codex host tuple.
 *
 * This module intentionally has no child-launch capability.  A caller can
 * receive only a selected, fully read-back transport or a typed unavailable
 * record; the generic host bridge owns the later, fixed child transport.
 */
import { readFileSync } from "node:fs";

import { buildCompatibilityProjection, canonicalJson, compatibilityReceiptDigest, loadCompatibilityPolicy } from "../lib/codex-sandbox-compatibility.mjs";
import { validateAgainstSchema } from "../lib/schema-lite.mjs";
import { projectSandboxFailure } from "../lib/sandbox-failure.mjs";
import { FAILURE_CLASSES, SHA256, SANDBOX_ASSURANCE, UNAVAILABLE_ASSURANCE, fail, sha256, exactKeys, checkDigest, selectionId, requestInput, profile, toolchain, host, preflight, buildSandboxRequest, validateSandboxSelection } from "../lib/codex-sandbox-select-core.mjs";
export { SANDBOX_ASSURANCE, UNAVAILABLE_ASSURANCE, buildSandboxRequest, validateSandboxSelection, sandboxSelectionDigest, validateSandboxJournal, createSandboxSelectionStore, createRepositorySandboxSelectionStore } from "../lib/codex-sandbox-select-core.mjs";

/** Preserve an inner native sandbox cause when this selector is an outer adapter. */
export function propagateSandboxFailure(failure, adapterClass = "codex-sandbox-selector") {
  return projectSandboxFailure(failure, adapterClass);
}

const COMPATIBILITY_RECEIPT_SCHEMA = JSON.parse(readFileSync(new URL("./codex-sandbox-compatibility-receipt.schema.json", import.meta.url), "utf8"));
// schema-lite intentionally has no distinct JSON-Schema integer primitive;
// the projection owner enforces a safe integer and this adapter preserves the
// remaining closed schema constraints through the committed schema bytes.
const COMPATIBILITY_RECEIPT_SCHEMA_FOR_RUNTIME = structuredClone(COMPATIBILITY_RECEIPT_SCHEMA);
COMPATIBILITY_RECEIPT_SCHEMA_FOR_RUNTIME.properties.observedAtMs.type = "number";
export const SELECTION_SCHEMA_SHA256 = sha256(readFileSync(new URL("./codex-sandbox-selection.schema.json", import.meta.url)));
function nowIso(now) { return new Date(now()).toISOString(); }
function unavailableRecord(input, observed, observedAt, failureClass, {
  preflightResult = null,
  profileSha256 = null,
  compatibilityReceiptSha256 = null,
  scratchRootSha256 = null,
} = {}) {
  if (!FAILURE_CLASSES.has(failureClass)) fail("unavailable failure class is invalid");
  checkDigest(compatibilityReceiptSha256, "compatibility receipt", true);
  checkDigest(scratchRootSha256, "scratchRootSha256", true);
  const built = buildSandboxRequest(input);
  return {
    schema: "pipeline.codex-sandbox-selection.v1",
    selectionId: selectionId(),
    repoFingerprint: input.repoFingerprint,
    duty: input.duty,
    dispatch: { queueRevision: input.queueRevision, candidateCommit: input.candidateCommit, candidateTree: input.candidateTree, referenceSetSha256: input.referenceSetSha256, requestSha256: built.requestSha256 },
    toolchain: toolchain(observed),
    host: host(observed),
    profile: profile(profileSha256, scratchRootSha256),
    preflight: preflight(preflightResult, observedAt),
    compatibilityReceiptSha256,
    assurance: { ...UNAVAILABLE_ASSURANCE },
    status: "unavailable",
    failureClass,
    observedAt,
  };
}

function defaultCompatibilityProjection(observed) {
  if (!observed?.compatibilityObservation || typeof observed.compatibilityObservation !== "object") {
    throw new Error("current compatibility observation is unavailable");
  }
  const policy = loadCompatibilityPolicy();
  const projection = buildCompatibilityProjection(policy, observed.compatibilityObservation);
  const schemaResult = validateAgainstSchema(projection, COMPATIBILITY_RECEIPT_SCHEMA_FOR_RUNTIME);
  if (!schemaResult.valid) throw new Error(`compatibility projection schema invalid: ${schemaResult.errors.join("; ")}`);
  const entry = policy.value.entries.find((candidate) => candidate.id === projection.entryId);
  if (!entry || entry.permissionProfileId !== "codex-critic-intermediate.v1") {
    throw new Error("current compatibility projection does not select the documented profile");
  }
  const expectedFilesystem = { "native-linux": "linux-native", "wsl-native": "wsl2-native", drvfs: "wsl2-9p" }[entry.filesystemClass];
  const actual = toolchain(observed);
  const actualHost = host(observed);
  const preflightReceipt = observed.compatibilityObservation.preflight?.receipt;
  if (actual.cliVersion !== preflightReceipt?.cli?.version || actual.cliSha256 !== preflightReceipt?.cli?.artifactSha256
    || actual.selectionSchemaSha256 !== SELECTION_SCHEMA_SHA256 || actual.observedHelperSha256 !== preflightReceipt?.observedHelper?.artifactSha256
    || actualHost.platformClass !== "linux-wsl2" || actualHost.filesystemClass !== expectedFilesystem
    || actualHost.bootIdSha256 !== sha256(String(observed.compatibilityObservation.bootId))) {
    throw new Error("current host/toolchain evidence does not bind the selected compatibility entry");
  }
  return { projection, profileSha256: entry.permissionProfileSha256 };
}

function validatedCompatibility(value) {
  exactKeys(value, ["projection", "profileSha256"], "compatibility selection evidence");
  checkDigest(value.profileSha256, "committed profile sha256");
  if (!value.projection || typeof value.projection !== "object" || value.projection.runnerId !== "codex") {
    throw new Error("compatibility selection is not current Codex evidence");
  }
  if (value.projection.state !== "intermediate-preflight-eligible") {
    const error = new Error("compatibility selection is not current intermediate evidence");
    error.failureClass = value.projection.state === "intermediate-preflight-candidate" ? "evidence-stale" : "profile-drift";
    throw error;
  }
  const compatibilityReceiptSha256 = compatibilityReceiptDigest(value.projection);
  return { ...value, compatibilityReceiptSha256 };
}

function compatibilityFailure(error) {
  if (error?.failureClass && FAILURE_CLASSES.has(error.failureClass)) return error.failureClass;
  if (error?.code === "F4-UNSUPPORTED") return "host-unsupported";
  return "policy-drift";
}
function preflightFailure(flight) {
  if (["profile-unavailable", "network-unavailable"].includes(flight?.terminalCode)) return "host-mode-unavailable";
  return "preflight-failed";
}

async function persistSelection(dependencies, selection, compatibility = null, scratch = null) {
  if (typeof dependencies.persist !== "function") fail("durable sandbox selection persistence is unavailable");
  const persisted = await dependencies.persist(selection, compatibility, scratch);
  return validateSandboxSelection(persisted);
}

/**
 * Runs only model-free preflight, scratch creation and compiled-state readback.
 * `launchChild` is deliberately ignored: selection is the hard prelaunch seam.
 */
export async function selectCodexSandbox(input, dependencies = {}) {
  requestInput(input);
  const now = dependencies.now ?? (() => Date.now());
  const observedAt = nowIso(now);
  let observed;
  try {
    observed = await (dependencies.observeHost?.(input) ?? { registered: false, compatibilityState: "host-unsupported" });
  } catch {
    const record = unavailableRecord(input, {}, observedAt, "host-unsupported");
    return persistSelection(dependencies, record);
  }
  let compatibility;
  try {
    compatibility = validatedCompatibility(defaultCompatibilityProjection(observed));
  } catch (error) {
    const record = unavailableRecord(input, observed, observedAt, compatibilityFailure(error));
    return persistSelection(dependencies, record);
  }
  let flight;
  try {
    flight = await (dependencies.runPreflight?.(input) ?? { eligibility: "none", terminalCode: "host-error" });
  } catch {
    flight = { eligibility: "none", terminalCode: "host-error", receiptSha256: sha256(canonicalJson({ schema: "pipeline.codex-sandbox-preflight-host-error.v1", terminalCode: "host-error" })) };
  }
  const boundFlight = { ...flight, receiptSha256: flight?.receiptSha256 ?? sha256(canonicalJson(flight)) };
  if (flight?.eligibility !== "intermediate" || !["eligible", "ok"].includes(flight?.terminalCode)) {
    const record = unavailableRecord(input, observed, observedAt, preflightFailure(boundFlight), {
      preflightResult: boundFlight,
      profileSha256: compatibility.profileSha256,
      compatibilityReceiptSha256: compatibility.compatibilityReceiptSha256,
    });
    return persistSelection(dependencies, record, compatibility.projection);
  }
  let scratch;
  try { scratch = await (dependencies.createCoordinatorScratch?.(input) ?? null); } catch {
    const record = unavailableRecord(input, observed, observedAt, "host-mode-unavailable", {
      preflightResult: boundFlight,
      profileSha256: compatibility.profileSha256,
      compatibilityReceiptSha256: compatibility.compatibilityReceiptSha256,
    });
    return persistSelection(dependencies, record, compatibility.projection);
  }
  if (!SHA256.test(scratch?.sha256 ?? "")) {
    const record = unavailableRecord(input, observed, observedAt, "host-mode-unavailable", {
      preflightResult: boundFlight,
      profileSha256: compatibility.profileSha256,
      compatibilityReceiptSha256: compatibility.compatibilityReceiptSha256,
    });
    return persistSelection(dependencies, record, compatibility.projection);
  }
  const expectedProfile = profile(compatibility.profileSha256, scratch.sha256);
  let readback;
  try { readback = await (dependencies.readbackProfile?.({ input, profile: expectedProfile }) ?? null); } catch { readback = null; }
  if (canonicalJson(readback) !== canonicalJson(expectedProfile)) {
    const record = unavailableRecord(input, observed, observedAt, "host-mode-unavailable", {
      preflightResult: boundFlight,
      profileSha256: compatibility.profileSha256,
      compatibilityReceiptSha256: compatibility.compatibilityReceiptSha256,
      scratchRootSha256: scratch.sha256,
    });
    return persistSelection(dependencies, record, compatibility.projection, scratch);
  }
  const request = buildSandboxRequest(input);
  const record = {
    schema: "pipeline.codex-sandbox-selection.v1",
    selectionId: selectionId(),
    repoFingerprint: input.repoFingerprint,
    duty: input.duty,
    dispatch: { queueRevision: input.queueRevision, candidateCommit: input.candidateCommit, candidateTree: input.candidateTree, referenceSetSha256: input.referenceSetSha256, requestSha256: request.requestSha256 },
    toolchain: toolchain(observed),
    host: host(observed),
    profile: expectedProfile,
    preflight: preflight(boundFlight, observedAt),
    compatibilityReceiptSha256: compatibility.compatibilityReceiptSha256,
    assurance: { ...SANDBOX_ASSURANCE },
    status: "selected",
    failureClass: null,
    observedAt,
  };
  return persistSelection(dependencies, record, compatibility.projection, scratch);
}
