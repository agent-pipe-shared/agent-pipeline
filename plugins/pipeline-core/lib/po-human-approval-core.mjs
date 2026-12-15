// SPDX-License-Identifier: SUL-1.0
/**
 * po-human-approval-core.mjs -- the human terminal command builders of the PO approval helper (authorize-critical and the key setup command and readback) and the external-directory helpers they share with the script. Moved here byte-identically from scripts/po-human-approval.mjs (candidate 33, layering slice C33-L3PB1) so that lib files no longer import a script. The script imports from this file, re-exports every name it exported before and keeps its CLI.
 * The three launcher defaults, which named the script itself (import.meta.url), name scripts/po-human-approval.mjs by a URL relative to this file; nothing else of the moved text changed except a leading export on the helpers the script now imports.
 */
import { createHash, createPublicKey } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, posix as posixPath, resolve, win32 as win32Path } from "node:path";
import { fileURLToPath } from "node:url";
import { criticalActionSubjectSha256, GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, VERIFY_REPLACEMENT_KIND } from "./critical-action-approval-request.mjs";
import { SPEC_ADDENDUM_KIND } from "./spec-addendum.mjs";
import { boundedCopySafeCommand, renderPoTerminalCommand } from "./copy-safe-command.mjs";
import { signatureHandoverPurpose } from "./critical-action-approval-card.mjs";
import { boundedCopySafeCommandForBash } from "./human-command-render.mjs";
import { canonical as canonicalIntentJson, createPoApprovalIntent } from "./po-approval-proof.mjs";
import { own, text } from "./po-human-approval-read.mjs";
import { awaitSignatureFields, signingValiditySentence } from "./signed-proof-wait.mjs";

export function resolveRepoSignatureLanguage(repoRoot) {
  if (typeof repoRoot !== "string" || repoRoot === "") return "en";
  for (const rel of ["project/pipeline-state.json", ".agent-pipeline/pipeline-state.json", ".claude/pipeline-state.json"]) {
    try {
      const target = join(resolve(repoRoot), rel);
      if (!existsSync(target)) continue;
      const lang = JSON.parse(readFileSync(target, "utf8"))?.continuity?.runtime?.humanFacingLanguage;
      if (lang === "de" || lang === "en") return lang;
    } catch { /* fall back to English */ }
  }
  return "en";
}

export function signaturePurposeForRepo(repoRoot, kind) {
  return signatureHandoverPurpose({ kind, language: resolveRepoSignatureLanguage(repoRoot) });
}

// NVA-WINPATH-1 (backlog/items/2026-08-17-po-human-approval-outside-check-uses-a-posix-only-
// separator-on-windows.md): mirrors guard-human-override.mjs's own externalJson() fix for the
// exact same defect class. node:path's default (host-platform) export makes relative() return
// backslash-separated paths on win32, so a POSIX-only `rel.startsWith("../")` check never
// matches a genuinely external same-drive path there, silently misclassifying it as "inside".
// `platform` is injected (default process.platform) so the win32 answer is provable from
// either host, exactly like the sibling fix's own test seam.
export function outside(repoRoot, path, platform = process.platform) {
  const api = platform === "win32" ? win32Path : posixPath;
  const root = api.resolve(repoRoot); const target = api.resolve(path);
  const raw = api.relative(root, target);
  // NVA-WINPATH-2 (Critic round-1 F1): the backslash-to-forward-slash normalization
  // below is a win32-only concern (path.relative() on win32 returns backslash-
  // separated output). On POSIX a backslash is an ORDINARY filename character, never
  // a path separator -- normalizing it unconditionally rewrote a legal POSIX name
  // like `..\keys` into `../keys`, which then misclassified a directory that is
  // actually INSIDE the repository as "outside": a fail-open regression in the exact
  // check that keeps private Ed25519 signing-key material out of the repository
  // working tree. Scoping the normalization to win32 keeps the same-drive fix intact
  // there while leaving POSIX relative-path strings untouched.
  const rel = platform === "win32" ? raw.split("\\").join("/") : raw;
  return rel === "" ? false : rel === ".." || rel.startsWith("../") || api.isAbsolute(rel);
}
export function fail(message) { throw new Error(message); }
export function publicKeyPolicy(publicKey, keyReference) {
  createPublicKey(publicKey);
  return { keyReference, publicKeySha256: createHash("sha256").update(publicKey).digest("hex") };
}
export function externalDirectory(repository, directory, { create = false, source = "--directory" } = {}) {
  // `source` names where this directory came from (--directory or the environment-variable
  // fallback) so a failure message can say which one was used. It is a fixed label, never the
  // resolved path itself: nothing here prints an absolute path into any string that could end up
  // in a committed artifact.
  if (!outside(repository, directory)) fail(`approval directory (from ${source}) must be outside the repository`);
  let canonicalRepository; let ancestor = directory; const missing = [];
  try { canonicalRepository = realpathSync(repository); }
  catch { fail("approval directory or repository is missing or unreadable"); }
  for (;;) {
    try { lstatSync(ancestor); break; }
    catch (error) {
      if (error?.code !== "ENOENT") fail(`approval directory (from ${source}) is unreadable`);
      const parent = dirname(ancestor); if (parent === ancestor) fail(`approval directory (from ${source}) is missing or unreadable`);
      missing.unshift(basename(ancestor)); ancestor = parent;
    }
  }
  let canonicalAncestor;
  try { canonicalAncestor = realpathSync(ancestor); }
  catch { fail(`approval directory (from ${source}) is missing or unreadable`); }
  if (!outside(canonicalRepository, canonicalAncestor)) fail(`approval directory (from ${source}) must be outside the repository`);
  const target = missing.reduce((path, segment) => join(path, segment), canonicalAncestor);
  if (create) mkdirSync(target, { recursive: true, mode: 0o700 });
  let canonicalDirectory;
  try { canonicalDirectory = realpathSync(target); }
  catch { fail(`approval directory (from ${source}) is missing or unreadable`); }
  if (!outside(canonicalRepository, canonicalDirectory)) fail(`approval directory (from ${source}) must be outside the repository`);
  if (!statSync(canonicalDirectory).isDirectory()) fail(`approval directory (from ${source}) must be a directory`);
  if (create) chmodSync(canonicalDirectory, 0o700);
  return canonicalDirectory;
}
// NVA-SWEEP-F2f-REWORK (Critic finding 1): the symlink/hardlink/non-regular-file guard
// every artifactPath() write target already got, factored out so the sign-intent
// scratch/ mirror targets (below) can apply the identical check immediately before each
// write rather than drifting from it. A path that does not exist yet is fine -- there is
// nothing there to reject; anything already present that is not an unlinked regular file
// fails closed via fail(message).
export function assertUnlinkedRegularFileOrAbsent(path, message) {
  try {
    const metadata = lstatSync(path);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.nlink !== 1) fail(message);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}
export function artifactPath(directory, name) {
  const path = join(directory, name);
  assertUnlinkedRegularFileOrAbsent(path, "approval artifacts must be unlinked regular files outside the repository");
  return path;
}
/**
 * GF-105: the human's one `authorize-critical` command for a push
 * (`references/push-approval.md`, "The human's one command (current shape)")
 * had NO code-level construction at all before this -- that reference stated
 * plainly "The agent constructs the command ... and hands it over", meaning
 * every occurrence of this command was hand-formatted prose. That is exactly
 * the class of bug GF-094 already found and fixed for the unrelated
 * host-boundary retry route in codex-pretool-guard.mjs (Codex's own
 * re-quoting and line-wrapping of a multi-word, non-ASCII value corrupting a
 * human's real terminal) -- and it is if anything MORE consequential here: a
 * signing ceremony, not a kickoff retry.
 *
 * This is a caller of `boundedCopySafeCommand()` (lib/copy-safe-command.mjs,
 * NVA-W12-COPYSAFE), never a re-implementation of it: that shared renderer
 * already turns an `{ executable, argv }` pair into the exact, correctly-quoted
 * shell line (the same `shellWord()` quoting used for every other onboarding
 * action this plugin renders, already proven to single-quote a value
 * containing spaces or non-ASCII characters correctly) AND the bounded,
 * multi-platform (posix/powershell/cmd) copy rendering, in one call -- the
 * bounded-chunking algorithm keeps its one definition in
 * project-onboarding-v3.mjs; this function never duplicates it.
 *
 * `--kind` is always `"push"`: this helper is specific to the push-approval
 * ceremony (`references/push-approval.md`'s worked example). The general
 * `authorize-critical` renderer is `authorizeCriticalActionCommand()` below
 * (N30); this function is its `kind: "push"` case.
 *
 * `launcher` defaults to this script's OWN resolved absolute path
 * (`fileURLToPath(import.meta.url)`) so a caller can never relay a wrong or
 * stale script location -- the one part of this command a hand-formatting
 * caller could get wrong that has nothing to do with the ceremony's actual
 * parameters. Every other value is relayed exactly as given: this function
 * renders, it does not re-validate (`criticalRequestFieldError` and the
 * `featureId`/`kind` checks in `runHumanApproval` above already own that).
 */
export function authorizeCriticalPushCommand({
  repoRoot, directory = null, featureId, plan, spec, subjectSha256, expiresAt, subjectFile = null,
  launcher = fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url)),
} = {}) {
  return renderAuthorizeCriticalCommand("authorizeCriticalPushCommand", {
    kind: "push", repoRoot, directory, featureId, plan, spec, subjectSha256, expiresAt, subjectFile, launcher,
  });
}

const RESIDUAL_ACCEPTANCE_KIND = "accept-residual-critic-findings";

/**
 * The kinds the `authorize-critical` terminal command renders through the shared builder.
 */
export const AUTHORIZE_CRITICAL_COMMAND_KINDS = Object.freeze(["push", "deploy", "publication", "release-preflight", "feature-package-reconcile", RESIDUAL_ACCEPTANCE_KIND, "acknowledge-caller-authored-critic", SPEC_ADDENDUM_KIND, GATE_CHANGE_ACKNOWLEDGEMENT_KIND, MAINTENANCE_RED_ACKNOWLEDGEMENT_KIND, VERIFY_REPLACEMENT_KIND]);

/**
 * N30 (D210): the kind-parametric sibling of `authorizeCriticalPushCommand`. The push builder is the `kind: "push"`
 * case of this one (same rendering, same argv, same refusal wording under its own name), so a second signing route
 * -- the feature-close reconcile -- prints its exact command from ONE definition instead of a hand-formatted copy.
 * It renders; it never executes, signs or reads a key.
 */
export function authorizeCriticalActionCommand({
  kind, repoRoot, directory = null, featureId, plan, spec, subjectSha256, expiresAt, criticPacket = null, reasonClass = null, addendum = null, subjectFile = null,
  launcher = fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url)),
} = {}) {
  return renderAuthorizeCriticalCommand("authorizeCriticalActionCommand", {
    kind, repoRoot, directory, featureId, plan, spec, subjectSha256, expiresAt, criticPacket, reasonClass, addendum, subjectFile, launcher,
  });
}

/**
 * C19-G1 (AC-140): the deploy, publication and release-preflight cases of `authorizeCriticalActionCommand`, one named
 * builder per kind (the same shape as the push builder), so the agent relays a plugin-built line instead of
 * hand-formatting a quote-sensitive command. They render only; they never sign or read a key.
 */
export function authorizeCriticalDeployCommand(input = {}) {
  return authorizeCriticalActionCommand({ ...input, kind: "deploy" });
}
export function authorizeCriticalPublicationCommand(input = {}) {
  return authorizeCriticalActionCommand({ ...input, kind: "publication" });
}
export function authorizeCriticalReleasePreflightCommand(input = {}) {
  return authorizeCriticalActionCommand({ ...input, kind: "release-preflight" });
}

/**
 * C19-G1: computes the `--subject-sha256` from the prepared candidate and subject (the same
 * `criticalActionSubjectSha256` the verifier recomputes) and renders the exact line, so no agent ever hand-computes
 * the digest. Returns the rendering plus the digest and the subject it binds. Never signs, never executes.
 */
export function prepareAuthorizeCriticalLine({ kind, candidate, subject, ...rest } = {}) {
  const subjectSha256 = criticalActionSubjectSha256({ kind, candidate, subject });
  const signaturePurpose = signaturePurposeForRepo(rest.repoRoot, kind);
  // C75 D (R-4): the card names how long the command stays valid (the --expires-at it carries), local time first, then UTC.
  return { ...authorizeCriticalActionCommand({ kind, subjectSha256, ...rest }), kind, subjectSha256, subject, candidate, signaturePurpose, validity: signingValiditySentence(rest.expiresAt) };
}

function renderAuthorizeCriticalCommand(name, {
  kind, repoRoot, directory, featureId, plan, spec, subjectSha256, expiresAt, criticPacket = null, reasonClass = null, addendum = null, subjectFile = null, launcher,
}) {
  if ((addendum !== null) !== (kind === SPEC_ADDENDUM_KIND)) throw new TypeError(`${name} takes an addendum exactly for kind ${SPEC_ADDENDUM_KIND}`);
  if (reasonClass !== null && kind !== RESIDUAL_ACCEPTANCE_KIND) throw new TypeError(`${name} takes reasonClass only for kind ${RESIDUAL_ACCEPTANCE_KIND}`);
  if (!AUTHORIZE_CRITICAL_COMMAND_KINDS.includes(kind)) {
    throw new TypeError(`${name} requires a known kind (${AUTHORIZE_CRITICAL_COMMAND_KINDS.join(", ")})`);
  }
  if (kind === RESIDUAL_ACCEPTANCE_KIND && (typeof criticPacket !== "string" || criticPacket.length === 0)) {
    throw new TypeError(`${name} requires a non-empty criticPacket for kind ${RESIDUAL_ACCEPTANCE_KIND}`);
  }
  if (reasonClass !== null && (typeof reasonClass !== "string" || reasonClass.length === 0)) {
    throw new TypeError(`${name} requires reasonClass to be null or a non-empty string`);
  }
  for (const [field, value] of Object.entries({ launcher, repoRoot, featureId, plan, spec, subjectSha256, expiresAt })) {
    if (typeof value !== "string" || value.length === 0) throw new TypeError(`${name} requires a non-empty ${field}`);
  }
  if (directory !== null && (typeof directory !== "string" || directory.length === 0)) {
    throw new TypeError(`${name} requires directory to be null or a non-empty string`);
  }
  if (subjectFile !== null && (typeof subjectFile !== "string" || subjectFile.length === 0)) {
    throw new TypeError(`${name} requires subjectFile to be null or a non-empty string`);
  }
  const argv = [
    launcher, "authorize-critical",
    "--repo-root", repoRoot,
  ];
  if (directory !== null) argv.push("--directory", directory);
  argv.push(
    "--feature-id", featureId,
    "--plan", plan,
    "--spec", spec,
    "--kind", kind,
    ...(criticPacket === null ? [] : ["--critic-packet", criticPacket]),
    ...(reasonClass === null ? [] : ["--reason-class", reasonClass]),
    ...(addendum === null ? [] : ["--addendum", addendum]),
    ...(subjectFile === null ? [] : ["--subject", subjectFile]),
    "--subject-sha256", subjectSha256,
    "--expires-at", expiresAt,
  );
  return boundedCopySafeCommandForBash({ executable: "node", argv });
}

export const PO_HUMAN_APPROVAL_SETUP_BOUNDARY = Object.freeze({
  executionBoundary: "attended-external-terminal",
  invocation: "user-copy-only",
  codexToolCallPermitted: false,
});

/**
 * Closed, copy-safe producer for first-machine PO key setup. This only renders
 * the existing `setup` command; `runHumanApproval` remains the sole authority
 * that validates and performs the operation.
 */
export function poHumanApprovalSetupCommand({
  repoRoot, directory, humanName = null, keyReference = null,
  existingKey = null, launcher = fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url)),
} = {}) {
  for (const [name, value] of Object.entries({ launcher, repoRoot, directory })) {
    if (typeof value !== "string" || value.length === 0) throw new TypeError(`poHumanApprovalSetupCommand requires a non-empty ${name}`);
  }
  for (const [name, value] of Object.entries({ humanName, keyReference, existingKey })) {
    if (value !== null && (typeof value !== "string" || value.length === 0)) throw new TypeError(`poHumanApprovalSetupCommand requires ${name} to be null or a non-empty string`);
  }
  const argv = [launcher, "setup", "--repo-root", repoRoot, "--directory", directory];
  if (humanName !== null) argv.push("--human-name", humanName);
  if (keyReference !== null) argv.push("--key-reference", keyReference);
  if (existingKey !== null) argv.push("--existing-key", existingKey);
  return boundedCopySafeCommand({ executable: "node", argv });
}

/** Independent, path-redacted readback for the setup producer. */
export function readPoHumanApprovalAuthority({ repoRoot, directory } = {}) {
  try {
    const repository = realpathSync(resolve(repoRoot));
    const external = externalDirectory(repository, resolve(directory), { create: false, source: "terminal action" });
    const privateKey = artifactPath(external, "po-private.pem");
    const publicKey = artifactPath(external, "po-public.pem");
    const authorityPath = artifactPath(external, "trust-policy.json");
    if (![privateKey, publicKey, authorityPath].every((path) => existsSync(path))) throw new Error("authority material incomplete");
    const publicKeyPem = readFileSync(publicKey, "utf8");
    const authority = JSON.parse(readFileSync(authorityPath, "utf8"));
    if (!own(authority, ["keyReference", "publicKeySha256", "humanName"])
      || !text(authority.humanName)
      || authority.publicKeySha256 !== publicKeyPolicy(publicKeyPem, authority.keyReference).publicKeySha256) {
      throw new Error("authority mismatch");
    }
    return {
      status: "verified",
      schema: "pipeline.po-human-authority-readback.v1",
      code: "PO-HUMAN-AUTHORITY-READY",
      digest: createHash("sha256").update(JSON.stringify(authority)).digest("hex"),
    };
  } catch {
    return { status: "failed", schema: "pipeline.po-human-authority-readback.v1", code: "PO-HUMAN-AUTHORITY-UNAVAILABLE" };
  }
}

export const RUNNER_SWITCH_REBIND_KIND = "runner-switch-packet-rebind";
export const RUNNER_SWITCH_REBIND_REQUEST_SCHEMA = "pipeline.runner-switch-rebind-request.v1";
const RSW_RUNNERS = new Set(["claude", "codex", "antigravity"]);
const RSW_ROUTE_KEYS = ["routeId", "runner", "adapter", "provider", "modelTier", "effortTier"];
const RSW_OID = /^[a-f0-9]{40,64}$/u;
const RSW_SHA = /^[a-f0-9]{64}$/u;
const RSW_PACKET = /^[a-f0-9]{32}$/u;
const RSW_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/u;
const rswExact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const rswRouteOk = (r) => rswExact(r, RSW_ROUTE_KEYS) && RSW_RUNNERS.has(r.runner) && RSW_ROUTE_KEYS.every((k) => typeof r[k] === "string" && r[k].trim() === r[k] && r[k].length > 0 && r[k].length <= 128);

export function createRunnerSwitchRebindRequest(spec = {}) {
  const { featureId, packetId, priorPacketDigest, candidate, fromRunner, toRoute, targetSessionId, settledEntries, reason, expiresAt } = spec ?? {};
  const fid = typeof featureId === "string" && /^[a-z0-9][a-z0-9._-]{1,63}$/iu.test(featureId) ? featureId : "unscoped-review";
  if (!RSW_PACKET.test(packetId ?? "") || !RSW_SHA.test(priorPacketDigest ?? "") || !rswExact(candidate, ["commit", "tree"])
    || !RSW_OID.test(candidate.commit ?? "") || !RSW_OID.test(candidate.tree ?? "") || candidate.commit === candidate.tree
    || !RSW_RUNNERS.has(fromRunner) || !rswRouteOk(toRoute) || fromRunner === toRoute.runner || !RSW_ID.test(targetSessionId ?? "")
    || !Array.isArray(settledEntries) || !settledEntries.every((e) => rswExact(e, ["entryId", "verdictSha256"]) && typeof e.entryId === "string" && e.entryId.length > 0 && RSW_SHA.test(e.verdictSha256))
    || typeof reason !== "string" || reason.trim().length < 3 || reason.length > 500 || /[\u0000-\u001f\u007f]/u.test(reason)
    || typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)) || new Date(Date.parse(expiresAt)).toISOString() !== expiresAt) {
    return Object.freeze({ ok: false, code: "RSW-REBIND-INPUT", message: "runner-switch packet rebind request fields are incomplete or invalid" });
  }
  const normalizedEntries = [...settledEntries].map((e) => ({ entryId: e.entryId, verdictSha256: e.verdictSha256 })).sort((a, b) => a.entryId.localeCompare(b.entryId));
  const subject = { schema: RUNNER_SWITCH_REBIND_REQUEST_SCHEMA, featureId: fid, packetId, priorPacketDigest, fromRunner, toRoute: { ...toRoute }, targetSessionId, settledEntries: normalizedEntries, reason: reason.trim(), expiresAt };
  const subjectSha256 = createHash("sha256").update(canonicalIntentJson(subject)).digest("hex");
  const approvalIntent = createPoApprovalIntent({ kind: RUNNER_SWITCH_REBIND_KIND, featureId: fid, planSha256: subjectSha256, specSha256: subjectSha256, candidate: { commit: candidate.commit, tree: candidate.tree }, policyRevision: "runner-switch-rebind-1", subjectSha256, decision: "rebind-critic-packet" });
  return Object.freeze({ ok: true, request: { schema: RUNNER_SWITCH_REBIND_REQUEST_SCHEMA, intentSha256: approvalIntent.sha256, approvalIntent, featureId: fid, packetId, priorPacketDigest, candidate: { commit: candidate.commit, tree: candidate.tree }, fromRunner, toRoute: { ...toRoute }, targetSessionId, settledEntries: normalizedEntries, reason: reason.trim(), expiresAt } });
}

export function describeRunnerSwitchRebindRequest(record, intentSha256) {
  const keys = ["schema", "intentSha256", "approvalIntent", "featureId", "packetId", "priorPacketDigest", "candidate", "fromRunner", "toRoute", "targetSessionId", "settledEntries", "reason", "expiresAt"];
  if (!rswExact(record, keys) || record.schema !== RUNNER_SWITCH_REBIND_REQUEST_SCHEMA) return null;
  const built = createRunnerSwitchRebindRequest(record);
  if (!built.ok || canonicalIntentJson(built.request) !== canonicalIntentJson(record) || built.request.intentSha256 !== intentSha256) return null;
  const req = built.request;
  return {
    resolved: true,
    lines: [
      "action: rebind an open Critic packet across a mid-flight runner switch",
      `feature: ${req.featureId}`,
      `Critic packet: ${req.packetId} (prior digest ${req.priorPacketDigest})`,
      `candidate commit: ${req.candidate.commit}`,
      `candidate tree: ${req.candidate.tree}`,
      `runner transition: ${req.fromRunner} -> ${req.toRoute.runner} (${req.toRoute.adapter}, model ${req.toRoute.modelTier} at ${req.toRoute.effortTier})`,
      `target session id: ${req.targetSessionId}`,
      `settled child returns preserved: ${req.settledEntries.length === 0 ? "none" : req.settledEntries.map((e) => `${e.entryId}:${e.verdictSha256.slice(0, 12)}`).join(", ")}`,
      `reason: ${req.reason}`,
      `expires at: ${req.expiresAt}`,
    ],
  };
}

export function runnerSwitchRebindSignBlock({ root, requestPath }) {
  return renderPoTerminalCommand({ label: "PO signs packet rebind", executable: process.execPath,
    argv: [fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url)), "sign-intent", "--repo-root", root, "--request", requestPath] }).text;
}

/**
 * C72 W4-E3 (B10): a sign-intent request's signing block and its exact wait as ONE pair (awaitSignatureFields, the helper every other signing step prints through).
 * The proof sit beside the request under the name sign-intent itself writes: `request-` read as `proof-`. `poCommand` stays the bare block the PO's terminal shows.
 */
export function signBlockWithWait({ root, requestPath, signBlock, expiresAt = null }) {
  return { poCommand: signBlock, ...awaitSignatureFields({ root, proofPath: requestPath.replace("request-", "proof-"), signCommand: signBlock, expiresAt }) };
}

export function runnerSwitchRebindSignFields({ root, requestPath }) {
  return signBlockWithWait({ root, requestPath, signBlock: runnerSwitchRebindSignBlock({ root, requestPath }) });
}
