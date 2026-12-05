#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Produce a `pipeline.release-preflight.v1` record — the fifth and last gate the
 * publication executor demands, and the one that had a builder, a validator, and no
 * way to run either.
 *
 * WHY THIS IS A SEPARATE FILE. `release-preflight.mjs` is imported by the executor.
 * Giving it a CLI entry point would put process/argv/filesystem behaviour inside a
 * module the executor loads; keeping the producer beside it leaves that module the
 * pure builder+validator it already is.
 *
 * WHAT IT DERIVES AND WHAT IT REFUSES TO INVENT. Everything observable is read from
 * the repository: candidate and base commits and trees, working-tree cleanliness, the
 * five version surfaces, the durable documents and their digests. Everything external
 * is an explicit input this tool will not default:
 *
 *   --consent <path>   a PO consent record. `status` must be "approved"; the tool
 *                      never writes that word on the PO's behalf UNLESS the project
 *                      has recorded an explicit release-preflight waiver
 *                      (project/critical-human-proof.json `waivedKinds`,
 *                      ADR-0064 Decision 6) — `declined`/`expired` are always
 *                      accepted as-is.
 *   --proof-request/--proof <external-path>  ADR-0064 Decision 5: the alternative,
 *                      additive input path. A recorded `release-preflight`-kind
 *                      critical-action request and its detached PO proof, both read
 *                      from OUTSIDE the repository. This tool rebuilds the subject
 *                      digest from its OWN observations (never trusts the recorded
 *                      one) and verifies the proof against the project's committed
 *                      trust policy before deriving `consent` from it. Exactly one
 *                      of `--consent` or this pair is required, never both.
 *   --gg03 <path>      a real protected-main fast-forward binding, or omitted, in
 *                      which case GG-03 is recorded as not required.
 *
 * It cannot manufacture a ready verdict. `createReleasePreflight` derives `status`
 * from its own reasons, and this tool passes observations through unchanged: a dirty
 * tree, a version surface that disagrees, an unapproved consent, or a GG-03 binding
 * naming another candidate each yield `blocked`. That mirrors
 * `publication-gate-evidence.mjs`: derive, never attest.
 *
 * Usage:
 *   node release-preflight-cli.mjs --preflight-id <id> --base <commit> \
 *     (--consent <repo-path> | --proof-request <external-path> --proof <external-path>) \
 *     --lifecycle <path> --retention-policy <sha256> \
 *     --out <path> [--gg03 <path>] [--root <repo>]
 *
 * Exit 0: a record was written (its `status` may be `blocked` — that is a real
 * outcome, not a failure of this tool). Exit 2: the inputs could not be observed
 * honestly, and nothing was written.
 */
import { spawnSync } from "node:child_process";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { canonicalJson, createReleasePreflight, validateReleasePreflight } from "./release-preflight.mjs";
import { resolveAuthorityArtifactPath } from "../lib/project-authority.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { prepareAuthorizeCriticalLine } from "./po-human-approval.mjs";
import { criticalActionSubjectSha256, verifyCriticalActionApprovalRequest } from "../lib/critical-action-approval-request.mjs";
import { criticalProofWaiverFor, isWellFormedEd25519PublicKey, readCriticalHumanProofPolicy } from "../lib/critical-human-proof-policy.mjs";
import { canonical as canonicalPoApprovalProof } from "../lib/po-approval-proof.mjs";
import { isConsumerReleaseProject, resolveCriticalApprovalCommonDir, writeCriticalApproval } from "../lib/critical-action-authorization.mjs";
import { prepareAuditProofFollowUp } from "../lib/audit-proof-collection.mjs";
import { rebuildManifestsAfterFollowUp } from "./audit-proof-followup.mjs";
import { releaseReadbackFacts, resolveAuditStore } from "../lib/run-audit-manifest.mjs";
import { armWriterCommitCapability, writerCommitSteps } from "../lib/writer-commit-capability.mjs";
import {
  CONSUMER_RELEASE_PREFLIGHT_ID, CONSUMER_RELEASE_RECORD_PATH, CONSUMER_RETENTION_POLICY_SHA256, CONSUMER_VERSION_INITIAL,
  consumerManifestDocuments, consumerVersionRepair, firstConsumerReleaseBlocker, readConsumerVersion,
} from "../lib/consumer-release.mjs";
import { pushPrepareReport } from "./push-prepare.mjs";

const DOCUMENTS = Object.freeze(["prd", "spec", "acceptance", "result"]);
const FINAL_GATES = Object.freeze(["verify", "security", "critic", "remote", "human"]);
const VERSION_SURFACES = Object.freeze([
  "VERSION",
  "plugins/pipeline-core/.codex-plugin/plugin.json",
  "plugins/pipeline-core/.claude-plugin/plugin.json",
  "plugins/pipeline-core/plugin.json",
]);
// ADR-0064 Decision 2: the exact subject shape a release-preflight-kind critical
// action binds -- every field is one this tool already observes for the record
// itself, so building it costs no new observation, only reuse of the ones below.
const RELEASE_PREFLIGHT_CONSENT_SUBJECT_SCHEMA = "pipeline.release-preflight-consent-subject.v1";
// A generous but bounded cap on the two external proof artifacts (ADR-0064
// Decision 5), matching the discipline every other external-artifact reader in
// this plugin already applies (pipeline-state.mjs's EXTERNAL_PUBLIC_ARTIFACT_MAX_BYTES).
const EXTERNAL_PROOF_ARTIFACT_MAX_BYTES = 65_536;
const GLOBAL_CHAT_CONSENT_SCHEMA = "pipeline.release-preflight-chat-attribution.v1";
const SOURCE_CALIBRATION_PATH = ".claude/pipeline.json";
const SOURCE_READER_CHECKER_PATH = "harness/scripts/check-doc-reader-binding.mjs";
const SOURCE_READER_REQUIRED_PATHS = Object.freeze([
  "harness/scripts/verify.mjs",
  "harness/scripts/check-doc-contracts.mjs",
  "harness/scripts/check-doc-reconciliation.mjs",
  SOURCE_READER_CHECKER_PATH,
  "harness/scripts/doc-reader-terminal-binding.mjs",
  "plugins/pipeline-core/lib/governance-event.mjs",
  "harness/reader-review-protocol.md",
  "governance/observation-doc-governance.json",
  "docs/product-capability-inventory.json",
]);
const SOURCE_READER_CHECK_SCHEMA = "pipeline.doc-reader-binding-check.v1";
const SOURCE_READER_ASSURANCE = "committed-state-and-evidence-presence-only";
const SOURCE_READER_FEATURE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const SOURCE_READER_COMMIT = /^[a-f0-9]{40}$/u;
const SOURCE_READER_DIGEST = /^[a-f0-9]{64}$/u;
const SOURCE_READER_CALIBRATION_MAX_BYTES = 65_536;
const SOURCE_READER_MEMBER_MAX_BYTES = 4 * 1024 * 1024;
const SOURCE_READER_CHILD_MAX_BUFFER = 256 * 1024;
const SOURCE_READER_UTF8 = new TextDecoder("utf-8", { fatal: true });

export class ReleasePreflightCliError extends Error {
  constructor(code, message) { super(message); this.name = "ReleasePreflightCliError"; this.code = code; }
}
const fail = (code, message) => { throw new ReleasePreflightCliError(code, message); };
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function repoFile(root, relativePath, label) {
  if (typeof relativePath !== "string" || relativePath.length === 0 || isAbsolute(relativePath)) fail("RPC-PATH", `${label} must be repository-relative`);
  const absolute = resolve(root, relativePath);
  if (relative(root, absolute).startsWith(`..${sep}`) || absolute === root) fail("RPC-PATH", `${label} escapes the repository`);
  let info;
  try { info = lstatSync(absolute); } catch { fail("RPC-INPUT", `${label} is unavailable (${relativePath})`); }
  if (!info.isFile() || info.isSymbolicLink()) fail("RPC-INPUT", `${label} is not a regular file (${relativePath})`);
  return absolute;
}
const readJson = (root, relativePath, label) => {
  try { return JSON.parse(readFileSync(repoFile(root, relativePath, label), "utf8")); }
  catch (error) { if (error instanceof ReleasePreflightCliError) throw error; return fail("RPC-INPUT", `${label} is not valid JSON`); }
};

function git(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false, timeout: 10_000 });
  if (!isSuccessfulSpawn(result)) fail("RPC-GIT", `git ${args.join(" ")} failed`);
  return String(result.stdout).trim();
}

/** Read a bounded regular blob without ever consulting its worktree path. */
function committedRegularBlob(root, commit, path, maxBytes) {
  const entry = spawnSync("git", ["ls-tree", "-l", commit, "--", path], {
    cwd: root, encoding: "utf8", shell: false, timeout: 10_000, maxBuffer: 65_536,
  });
  if (!isSuccessfulSpawn(entry)) fail("RPC-DOC-READER-BINDING", "could not inspect committed source reader inputs");
  if (entry.stdout === "") return null;
  const match = /^(\d+)\s+blob\s+([a-f0-9]{40}|[a-f0-9]{64})\s+(\d+)\t(.+)\n?$/u.exec(entry.stdout);
  if (!match || match[4] !== path || match[1] !== "100644") return null;
  const size = Number(match[3]);
  if (!Number.isSafeInteger(size) || size < 0 || size > maxBytes) return null;
  const blob = spawnSync("git", ["cat-file", "blob", match[2]], {
    cwd: root, encoding: "buffer", shell: false, timeout: 10_000, maxBuffer: maxBytes,
  });
  if (!isSuccessfulSpawn(blob) || !Buffer.isBuffer(blob.stdout) || blob.stdout.length !== size) {
    fail("RPC-DOC-READER-BINDING", "could not read committed source reader inputs");
  }
  return blob.stdout;
}

function sourceCalibration(root, commit) {
  const blob = committedRegularBlob(root, commit, SOURCE_CALIBRATION_PATH, SOURCE_READER_CALIBRATION_MAX_BYTES);
  if (blob === null) return { source: false, valid: false };
  try {
    const value = JSON.parse(SOURCE_READER_UTF8.decode(blob));
    return {
      source: value !== null && typeof value === "object" && !Array.isArray(value)
        && value.project === "agent-pipeline" && value.verify === "node harness/scripts/verify.mjs",
      valid: true,
    };
  } catch {
    return { source: false, valid: false };
  }
}

function localSourceReaderChecker(root, candidateBytes, relativePath = SOURCE_READER_CHECKER_PATH) {
  let checkerPath;
  let rootRealPath;
  let checkerRealPath;
  try {
    checkerPath = repoFile(root, relativePath, "source reader checker or dependency");
    rootRealPath = realpathSync(root);
    checkerRealPath = realpathSync(checkerPath);
  } catch {
    fail("RPC-DOC-READER-BINDING", "the local source reader checker is unavailable or unsafe");
  }
  const checkerRelative = relative(rootRealPath, checkerRealPath);
  if (checkerRelative === "" || checkerRelative === ".." || checkerRelative.startsWith(`..${sep}`) || isAbsolute(checkerRelative)) {
    fail("RPC-DOC-READER-BINDING", "the local source reader checker escapes the source checkout");
  }
  let descriptor;
  try {
    descriptor = openSync(checkerRealPath, "r");
    const info = fstatSync(descriptor);
    if (!info.isFile() || info.size < 0 || info.size > SOURCE_READER_MEMBER_MAX_BYTES || info.size !== candidateBytes.length) {
      fail("RPC-DOC-READER-BINDING", "the local source reader checker is not a bounded candidate match");
    }
    const bytes = readFileSync(descriptor);
    if (!bytes.equals(candidateBytes)) fail("RPC-DOC-READER-BINDING", "the local source reader checker does not match the committed candidate");
  } catch (error) {
    if (error instanceof ReleasePreflightCliError) throw error;
    fail("RPC-DOC-READER-BINDING", "the local source reader checker is unavailable or unsafe");
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  return checkerRealPath;
}

function validateSourceReaderResult(value, candidateCommit, featureId) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const expected = ["assurance", "candidateCommit", "docsetSha256", "featureId", "findings", "reviewedCommit", "schema", "status"];
  const keys = Object.keys(value).sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) return false;
  return value.schema === SOURCE_READER_CHECK_SCHEMA
    && value.status === "passed"
    && value.candidateCommit === candidateCommit
    && value.featureId === featureId
    && typeof value.reviewedCommit === "string" && SOURCE_READER_COMMIT.test(value.reviewedCommit)
    && typeof value.docsetSha256 === "string" && SOURCE_READER_DIGEST.test(value.docsetSha256)
    && Array.isArray(value.findings) && value.findings.length === 0
    && value.assurance === SOURCE_READER_ASSURANCE;
}

/**
 * Pipeline-source policy only. This establishes committed-tree membership and
 * delegates record validation to the source checkout's dedicated checker.
 * It proves committed state and evidence presence, not reader provenance or
 * judgment quality, and is not a defense against rewriting trusted source policy.
 */
function requireSourceReaderBinding(root, { base, candidate, featureId }) {
  const baseCalibration = sourceCalibration(root, base.commit);
  const candidateCalibration = sourceCalibration(root, candidate.commit);
  if (!baseCalibration.source && !candidateCalibration.source) return;
  if (!candidateCalibration.valid || !candidateCalibration.source || !SOURCE_READER_COMMIT.test(candidate.commit) || typeof featureId !== "string" || !SOURCE_READER_FEATURE_ID.test(featureId)) {
    fail("RPC-DOC-READER-BINDING", "source reader binding requires a committed source calibration and safe candidate inputs");
  }
  const members = new Map();
  for (const path of SOURCE_READER_REQUIRED_PATHS) {
    const blob = committedRegularBlob(root, candidate.commit, path, SOURCE_READER_MEMBER_MAX_BYTES);
    if (blob === null) fail("RPC-DOC-READER-BINDING", "a required committed source reader member is missing or invalid");
    members.set(path, blob);
  }
  for (const path of ["harness/scripts/doc-reader-terminal-binding.mjs", "plugins/pipeline-core/lib/governance-event.mjs"]) {
    localSourceReaderChecker(root, members.get(path), path);
  }
  const checkerPath = localSourceReaderChecker(root, members.get(SOURCE_READER_CHECKER_PATH));
  const child = spawnSync(process.execPath, [checkerPath, "--root", root, "--candidate", candidate.commit, "--feature-id", featureId], {
    cwd: root, encoding: "utf8", shell: false, timeout: 10_000, maxBuffer: SOURCE_READER_CHILD_MAX_BUFFER,
  });
  if (!isSuccessfulSpawn(child)) fail("RPC-DOC-READER-BINDING", "the source reader binding checker did not pass");
  let result;
  try { result = JSON.parse(child.stdout); } catch { fail("RPC-DOC-READER-BINDING", "the source reader binding checker returned malformed output"); }
  if (!validateSourceReaderResult(result, candidate.commit, featureId)) {
    fail("RPC-DOC-READER-BINDING", "the source reader binding checker returned an invalid result");
  }
}

/** Observed, never asserted: HEAD, its tree, and whether anything is uncommitted. */
function observeRepository(root) {
  const headCommit = git(root, ["rev-parse", "HEAD"]);
  const headTree = git(root, ["rev-parse", "HEAD^{tree}"]);
  const status = spawnSync("git", ["status", "--porcelain=v1"], { cwd: root, encoding: "utf8", shell: false, timeout: 10_000 });
  if (!isSuccessfulSpawn(status)) fail("RPC-GIT", "git status failed");
  return { clean: String(status.stdout).length === 0, headCommit, headTree };
}

/**
 * The five version surfaces must already agree, exactly as the executor's own
 * consistency derivation demands. Disagreement is reported as a reason, not repaired.
 *
 * `candidateVersion` is a PARAMETER rather than re-read from `VERSION` here: it must
 * also feed the release-preflight consent subject (ADR-0064 Decision 2), which is
 * resolved BEFORE this function runs (consent construction needs it; this function's
 * own `decisionId`/`decisionSha256` fields need the resolved consent in turn) --
 * reading the file twice would risk the two reads disagreeing on a dirty tree, and
 * would just be a second definition of the same observation.
 */
function observeVersion(root, consent, candidateVersion, consumer = false) {
  // G20-42: a consumer project has one version surface, VERSION; the Pipeline's plugin manifests belong to the Pipeline's own release.
  if (consumer) {
    return { candidateVersion, targetVersion: candidateVersion, decisionId: consent.decisionId, decisionSha256: consent.authoritySha256,
      surfaces: [{ path: "VERSION", version: candidateVersion }], agreed: true };
  }
  const manifests = VERSION_SURFACES.slice(1).map((path) => {
    const value = readJson(root, path, path)?.version;
    if (typeof value !== "string") fail("RPC-VERSION", `${path} carries no string version`);
    return value;
  });
  const agreed = manifests.every((value) => value === candidateVersion);
  return {
    candidateVersion,
    // A surface mismatch must surface as `version-decision-mismatch`, which
    // createReleasePreflight derives when candidateVersion !== targetVersion.
    targetVersion: agreed ? candidateVersion : `${candidateVersion.split(".")[0]}.${candidateVersion.split(".")[1]}.${Number(candidateVersion.split(".")[2]) + 1}`,
    decisionId: consent.decisionId,
    decisionSha256: consent.authoritySha256,
    surfaces: VERSION_SURFACES.map((path, index) => ({ path, version: index === 0 ? candidateVersion : manifests[index - 1] })),
    agreed,
  };
}

function observeDocumentation(root, lifecycle, consumer = false) {
  const documentation = {};
  // G20-42: a consumer's documents are the artifacts of its registered feature package (the lifecycle manifest), by class.
  const consumerDocuments = consumer ? consumerManifestDocuments(lifecycle) : null;
  if (consumerDocuments !== null && !consumerDocuments.ok) fail("RPC-INPUT", `the feature package manifest has no ${consumerDocuments.kind} artifact`);
  for (const kind of DOCUMENTS) {
    const path = consumer ? consumerDocuments.documents[kind] : lifecycle.documents?.[kind];
    if (typeof path !== "string") fail("RPC-INPUT", `lifecycle.documents.${kind} is missing`);
    documentation[kind] = { path, sha256: sha256(readFileSync(repoFile(root, path, `documentation.${kind}`))) };
  }
  return documentation;
}

function retentionRecords(documentation, policySha256) {
  const records = DOCUMENTS.map((kind) => ({
    archiveDigest: null,
    archiveProvenanceSha256: null,
    classification: "public",
    path: documentation[kind].path,
    retentionClass: "active",
  })).sort((left, right) => (left.path < right.path ? -1 : 1));
  return { policySha256, records };
}

/** True when `path` resolves outside `root` -- the ADR-0064 Decision 5 requirement
 * that both proof artifacts live "outside the repository, as every PO artifact is". */
function outsideRepository(root, path) {
  if (typeof path !== "string" || !isAbsolute(path)) return false;
  const rel = relative(root, resolve(path));
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/** Reads an unlinked, non-symlinked regular JSON file from OUTSIDE the repository --
 * the transport ADR-0064 Decision 5 requires for the recorded critical-action request
 * and its detached proof, mirroring `artifactPath`/`externalPublicJson`'s existing
 * unsafe-file discipline elsewhere in this plugin (po-human-approval.mjs,
 * pipeline-state.mjs) rather than inventing a third one. */
function readExternalJson(root, path, label) {
  if (!outsideRepository(root, path)) fail("RPC-PATH", `${label} must be an absolute path outside the repository`);
  let info;
  try { info = lstatSync(path); } catch { fail("RPC-INPUT", `${label} is unavailable`); }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > EXTERNAL_PROOF_ARTIFACT_MAX_BYTES) {
    fail("RPC-INPUT", `${label} must be an unlinked regular file within the size cap`);
  }
  // As in pipeline-state's externalPublicJson, externality applies to the
  // physical file, not just its spelling: an outside ancestor may point inward.
  let physicalPath;
  let physicalRoot;
  try { physicalPath = realpathSync(path); physicalRoot = realpathSync(root); }
  catch { fail("RPC-INPUT", `${label} is unavailable`); }
  if (!outsideRepository(physicalRoot, physicalPath)) fail("RPC-PATH", `${label} must resolve outside the repository`);
  try { return JSON.parse(readFileSync(physicalPath, "utf8")); }
  catch { fail("RPC-INPUT", `${label} is not valid JSON`); }
}

/** Public evidence keeps ordinary file/directory modes. The private-boundary
 * writer's mode-0600/DACL contract is therefore not appropriate here; retain its
 * physical-parent and exclusive-temporary/rename discipline without that policy. */
function writeOutput(rootDir, outPath, record) {
  const root = realpathSync(resolve(rootDir));
  if (isAbsolute(outPath)) fail("RPC-PATH", "out path must be repository-relative");
  const target = resolve(root, outPath);
  const rel = relative(root, target);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail("RPC-PATH", "out path escapes the repository");
  const assertTarget = () => {
    let info;
    try { info = lstatSync(target); }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) fail("RPC-PATH", "out path must be a single-link regular file or absent");
  };
  assertTarget();
  let parent = root;
  for (const segment of relative(root, dirname(target)).split(sep).filter(Boolean)) {
    parent = join(parent, segment);
    try { mkdirSync(parent); } catch (error) { if (error.code !== "EEXIST") throw error; }
    const info = lstatSync(parent);
    if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(parent) !== parent) fail("RPC-PATH", "out path parent must be a physical repository directory");
  }
  assertTarget();
  const temporary = `${target}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  const descriptor = openSync(temporary, "wx");
  try {
    try { writeFileSync(descriptor, `${JSON.stringify(record, null, 2)}\n`); }
    finally { closeSync(descriptor); }
    assertTarget();
    renameSync(temporary, target);
  } finally {
    try { unlinkSync(temporary); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

/**
 * ADR-0064 Decision 6: a hand-supplied `--consent` file claiming `status: "approved"`
 * is honoured only when the project has recorded an explicit, committed
 * `waivedKinds` entry for `release-preflight` -- `criticalProofWaiverFor` is the
 * existing, generic waiver route (reused unmodified, never re-derived). `declined`
 * and `expired` pass through exactly as before: the tightening only narrows what
 * counts as "approved", so the sealed evidence run's `declined` consent input is
 * unaffected.
 */
function resolveHandSuppliedConsent(root, consentPath) {
  const consent = readJson(root, consentPath, "consent");
  if (consent?.status === "approved") {
    const waiver = criticalProofWaiverFor(root, "release-preflight");
    if (!waiver.waived) {
      fail("RPC-CONSENT-UNWAIVED", "a hand-supplied --consent claiming status \"approved\" requires an explicit, committed release-preflight waiver in project/critical-human-proof.json (criticalProofWaiverFor); supply --proof-request/--proof instead, or record the waiver.");
    }
  }
  return consent;
}

function globalChatAttribution(root) {
  const waiver = criticalProofWaiverFor(root, "release-preflight");
  return waiver.waived === true
    && waiver.waiver?.mode === "chat-attributed-unattested"
    && waiver.waiver?.kind === "release-preflight"
    ? { mode: "chat-attributed-unattested", kind: "release-preflight" }
    : null;
}

/**
 * The weak global route still records a candidate- and subject-bound durable
 * decision; it simply makes no claim that a key, terminal, host, or human
 * presence technically attested it.  The explicit record marker is the
 * authority basis, while the two digests bind that marker to this preflight's
 * exact observed candidate and subject.
 */
function resolveConsentFromGlobalChat({ candidate, subject, now }) {
  const attribution = { mode: "chat-attributed-unattested", kind: "release-preflight" };
  const binding = {
    schema: GLOBAL_CHAT_CONSENT_SCHEMA,
    attribution,
    candidate,
    subject,
  };
  const digest = sha256(canonicalJson(binding));
  return {
    authoritySha256: digest,
    decisionId: digest,
    evaluatedAt: now,
    expiresAt: now,
    status: "approved",
  };
}

/**
 * ADR-0064 Decision 5: resolves the trust-anchor SET from the project's OWN
 * committed policy (never the external directory), then tries `verifyCriticalActionApprovalRequest`
 * against each candidate trustPolicy in turn. An empty set (v3 default posture, or no
 * policy at all) means "any well-formed key may sign": the trustPolicy is then derived
 * from the proof's own claimed key, exactly as `verifyAgainstTrustAnchors`
 * (critical-human-proof-policy.mjs) already does for the same posture -- duplicated
 * here in miniature because that function verifies an `{intent, proof}` pair, not a
 * full `{request, expectedCandidate, expectedAction}` critical-action request.
 *
 * Every check besides the final signature match (shape, candidate, kind, expiry) is
 * trustPolicy-independent, so the first non-"EXTERNAL-AUTHORITY-REQUIRED" result is
 * decisive and short-circuits the loop; only a real per-anchor signature mismatch
 * continues to the next candidate.
 */
function verifyReleasePreflightProof({ root, request, proof, expectedCandidate, expectedAction, now }) {
  const policy = readCriticalHumanProofPolicy(root);
  if (!policy.ok) return { verified: false, code: policy.code };
  const anchors = policy.trustAnchors !== null ? policy.trustAnchors : (policy.trustAnchor === null ? [] : [policy.trustAnchor]);
  const candidates = anchors.length > 0
    ? anchors
    : (isWellFormedEd25519PublicKey(proof?.publicKey)
      ? [{ keyReference: proof.keyReference, publicKeySha256: createHash("sha256").update(proof.publicKey).digest("hex") }]
      : []);
  if (candidates.length === 0) return { verified: false, code: "CRITICAL-ACTION-REQUEST-INVALID" };
  let result;
  for (const trustPolicy of candidates) {
    result = verifyCriticalActionApprovalRequest({ request, trustPolicy, proof, expectedCandidate, expectedAction, now });
    if (result.verified || result.code !== "CRITICAL-ACTION-EXTERNAL-AUTHORITY-REQUIRED") return result;
  }
  return result;
}

/**
 * ADR-0064 Decision 5: the new, additive input path. Reads the recorded
 * `release-preflight`-kind critical-action request and its detached proof from
 * OUTSIDE the repository, rebuilds the subject digest from this tool's OWN
 * observations (never trusts the recorded one), and verifies with
 * `verifyCriticalActionApprovalRequest`. On `CRITICAL-ACTION-PROOF-VERIFIED`, builds
 * the five-field consent object per the ADR's field-mapping table. On
 * `CRITICAL-ACTION-PROOF-EXPIRED`, status is `"expired"` regardless of what follows --
 * that outcome, and the `consent-not-approved` blocker it reaches, never changes.
 *
 * Record-fidelity fix (Critic finding F3, this dispatch): `authoritySha256` must never
 * imply a verification guarantee this path did not actually check.
 * `verifyCriticalActionApprovalRequest` short-circuits on expiry (its own
 * `expiresAt < now` check) *before* ever calling `verifyPoApprovalProof`, so naively
 * hashing the raw, external `proof` object here would carry the exact same field shape
 * as the verified branch's `authoritySha256` while never having checked the signature
 * at all -- a stale PASS-shaped record would be indistinguishable from a real one. The
 * fix re-runs the *exact same*, unmodified `verifyReleasePreflightProof` path a second
 * time, evaluated `now: request.action.expiresAt` -- the latest instant this proof
 * could truthfully claim to still be valid (the same "as-of" instant `evaluatedAt`
 * below already uses, for the identical invariant reason). This calls
 * `verifyCriticalActionApprovalRequest` again rather than rebuilding its rebuild/verify
 * logic a second time in this file (the exact duplication class this file's neighbours
 * already warn against) and does not alter that shared function's control flow or
 * short-circuit order at all -- push/deploy/publication observe zero behaviour change.
 * If that second, honest check verifies, `authoritySha256` is the real
 * `proofSha256` -- by construction the same value `sha256(canonical(proof))` always
 * produced here, now because it was actually checked rather than merely assumed to
 * agree. If it does not verify (bad signature, wrong key), `authoritySha256` is instead
 * the digest of an explicitly-labelled unverified-claim wrapper around the proof --
 * mathematically distinct from a real `proofSha256`, so the two cases are no longer
 * silently identical in shape. Any other code from the FIRST verification exits by
 * throwing: this function never writes a consent object for a proof that failed for a
 * reason other than expiry.
 */
function resolveConsentFromVerifiedProof({ root, candidate, proofRequestPath, proofPath, subject, now }) {
  const request = readExternalJson(root, proofRequestPath, "--proof-request");
  const proof = readExternalJson(root, proofPath, "--proof");
  let subjectSha256;
  try { subjectSha256 = criticalActionSubjectSha256({ kind: "release-preflight", candidate, subject }); }
  catch { fail("RPC-CONSENT-SUBJECT", "the release-preflight consent subject could not be hashed"); }
  const expectedAction = { kind: "release-preflight", subjectSha256, expiresAt: request?.action?.expiresAt };
  const verified = verifyReleasePreflightProof({ root, request, proof, expectedCandidate: candidate, expectedAction, now });
  if (verified.code === "CRITICAL-ACTION-PROOF-VERIFIED") {
    return {
      authoritySha256: verified.proofSha256,
      decisionId: request.approvalIntent.sha256,
      evaluatedAt: now,
      expiresAt: request.action.expiresAt,
      status: "approved",
    };
  }
  if (verified.code === "CRITICAL-ACTION-PROOF-EXPIRED") {
    const asOfExpiry = verifyReleasePreflightProof({ root, request, proof, expectedCandidate: candidate, expectedAction, now: request.action.expiresAt });
    const authoritySha256 = asOfExpiry.code === "CRITICAL-ACTION-PROOF-VERIFIED"
      ? asOfExpiry.proofSha256
      : sha256(canonicalPoApprovalProof({ schema: "pipeline.release-preflight-consent-authority-unverified.v1", proof }));
    return {
      authoritySha256,
      decisionId: request.approvalIntent.sha256,
      // NOT `now`: this branch is only reached when `expiresAt < now` (the check
      // inside `verifyCriticalActionApprovalRequest`), so `evaluatedAt: now` would
      // ALWAYS violate validateConsent's `expiry >= evaluatedAt` invariant
      // (release-preflight.mjs:111) here specifically -- turning every genuinely
      // expired proof into an uncaught RPF-CONSENT throw instead of the clean
      // "expired" record that reaches the ordinary consent-not-approved blocker
      // (ADR-0064 Decision 5). The recorded expiry is the latest instant this
      // consent could truthfully claim to have still been evaluated as valid, so
      // it is used here -- satisfying the invariant by equality, never by
      // claiming an evaluation later than the proof's own limit allows.
      evaluatedAt: request.action.expiresAt,
      expiresAt: request.action.expiresAt,
      status: "expired",
    };
  }
  fail("RPC-CONSENT-UNVERIFIED", `the release-preflight consent proof was not verified (${verified.code})`);
}

function observeReleasePreflightSubject(root, { baseCommit, lifecyclePath, retentionPolicySha256 }) {
  const lifecycleInput = readJson(root, lifecyclePath, "lifecycle");
  const repository = observeRepository(root);
  const candidate = { commit: repository.headCommit, tree: repository.headTree };
  const baseTree = git(root, ["rev-parse", `${baseCommit}^{tree}`]);
  const base = { commit: git(root, ["rev-parse", `${baseCommit}^{commit}`]), tree: baseTree };
  const consumer = isConsumerReleaseProject(root);
  let consumerVersion = null;
  // The registered feature package names its feature as manifest.feature.id (the Pipeline's own lifecycle input carries featureId directly).
  if (consumer && lifecycleInput.featureId === undefined) lifecycleInput.featureId = lifecycleInput.feature?.id;
  if (consumer) {
    // G20-42: the consumer route refuses at the FIRST missing step, naming the command that supplies it; nothing is written by a refusal.
    const read = readConsumerVersion(root);
    if (!read.ok) fail(read.code, `${read.message}; repair: ${read.repair}`);
    consumerVersion = read.version;
    const pushReport = pushPrepareReport(["--by", "release", "--remote", "origin", "--destination", "refs/heads/main"], { dir: root }, { foldPendingApprovalWrite: false });
    const blocker = firstConsumerReleaseBlocker({ root, featureId: lifecycleInput.featureId, version: read.version, candidate, pushReport: pushReport.report });
    if (blocker !== null) fail(blocker.code, `${blocker.message}; repair: ${blocker.repair}`);
  } else {
    requireSourceReaderBinding(root, { base, candidate, featureId: lifecycleInput.featureId });
  }
  const manifestAbsolute = repoFile(root, lifecyclePath, "lifecycle manifest");
  const manifestSha256 = sha256(readFileSync(manifestAbsolute));
  const candidateVersion = consumer ? consumerVersion : readFileSync(repoFile(root, "VERSION", "VERSION"), "utf8").trim();
  const subject = {
    schema: RELEASE_PREFLIGHT_CONSENT_SUBJECT_SCHEMA,
    version: candidateVersion,
    base,
    lifecycle: { featureId: lifecycleInput.featureId, manifestPath: lifecyclePath, manifestSha256 },
    retentionPolicySha256,
  };
  return { lifecycleInput, repository, candidate, base, manifestSha256, candidateVersion, subject, consumer };
}

/**
 * C19-G1 (AC-140): the exact `authorize-critical` line for the release-preflight consent, built by the plugin. The
 * `--subject-sha256` is computed from the SAME subject `buildReleasePreflight` verifies the proof against, so it can
 * never disagree with it. Renders only; never signs, never writes.
 */
export function prepareReleasePreflightAuthorizeLine({
  rootDir = process.cwd(), baseCommit, lifecyclePath, retentionPolicySha256, plan, spec, expiresAt,
  now = new Date().toISOString(),
}) {
  const root = resolve(rootDir);
  const observed = observeReleasePreflightSubject(root, { baseCommit, lifecyclePath, retentionPolicySha256 });
  const resolvedExpiry = expiresAt ?? new Date((Date.parse(now) || Date.now()) + 3 * 3_600_000).toISOString();
  const prepared = prepareAuthorizeCriticalLine({
    kind: "release-preflight", candidate: observed.candidate, subject: observed.subject,
    repoRoot: root, featureId: observed.lifecycleInput.featureId, plan, spec, expiresAt: resolvedExpiry,
  });
  return { command: prepared.command, argv: prepared.argv, subjectSha256: prepared.subjectSha256, expiresAt: resolvedExpiry, candidate: observed.candidate, signaturePurpose: prepared.signaturePurpose };
}

export function buildReleasePreflight({
  rootDir = process.cwd(), preflightId, baseCommit, consentPath = null,
  proofRequestPath = null, proofPath = null, lifecyclePath, retentionPolicySha256,
  gg03Path = null, now = new Date().toISOString(),
}) {
  const root = resolve(rootDir);
  if ((proofRequestPath === null) !== (proofPath === null)) fail("RPC-USAGE", "--proof-request and --proof must be supplied together");
  if (consentPath !== null && proofRequestPath !== null) fail("RPC-USAGE", "--consent and --proof-request/--proof are mutually exclusive");
  // Preserve the public usage contract before inspecting any other repository
  // input.  The sole exception is the committed global selector; its resolver
  // compares the source to HEAD and therefore cannot be activated by a working
  // tree edit.
  const humanApproval = globalChatAttribution(root);
  const consumerProject = isConsumerReleaseProject(root);
  // A consumer project learns what is missing in step order first; the PO's approval step is printed once everything before it holds.
  if (consentPath === null && proofRequestPath === null && humanApproval === null && !consumerProject) {
    fail("RPC-USAGE", "either --consent or --proof-request/--proof is required unless committed gates.human_approval is chat");
  }
  if (consumerProject) retentionPolicySha256 ??= CONSUMER_RETENTION_POLICY_SHA256;
  preflightId ??= CONSUMER_RELEASE_PREFLIGHT_ID;

  const {
    lifecycleInput, repository, candidate, base, manifestSha256, candidateVersion, subject, consumer,
  } = observeReleasePreflightSubject(root, { baseCommit, lifecyclePath, retentionPolicySha256 });
  if (consumer && consentPath === null && proofRequestPath === null && humanApproval === null) {
    // G20-42 (4): signature mode. Every prerequisite holds; the PO approves this one subject, and the exact signing command is printed.
    const documents = consumerManifestDocuments(lifecycleInput);
    if (!documents.ok) fail("RPC-INPUT", `the feature package manifest has no ${documents.kind} artifact`);
    const prepared = prepareReleasePreflightAuthorizeLine({ rootDir: root, baseCommit, lifecyclePath, retentionPolicySha256, plan: documents.documents.prd, spec: documents.documents.spec, now });
    fail("RPC-CONSUMER-PO-APPROVAL", `all release prerequisites hold; the release needs the PO's one approval of exactly subject ${prepared.subjectSha256} (version ${candidateVersion}, candidate ${candidate.commit.slice(0, 12)}). `
      + `PO step, in the PO's own terminal: ${prepared.command} -- then run this command again with --proof-request <request file> --proof <proof file> (both outside the repository).`);
  }
  const consent = consentPath !== null
    ? resolveHandSuppliedConsent(root, consentPath)
    : proofRequestPath !== null
      ? resolveConsentFromVerifiedProof({
      root, candidate, proofRequestPath, proofPath, now,
      subject,
    })
      : resolveConsentFromGlobalChat({ candidate, subject, now });

  const version = observeVersion(root, consent, candidateVersion, consumer);
  const documentation = observeDocumentation(root, lifecycleInput, consumer);

  const input = {
    preflightId,
    base,
    candidate,
    repository,
    version: { candidateVersion: version.candidateVersion, targetVersion: version.targetVersion, decisionId: version.decisionId, decisionSha256: version.decisionSha256 },
    documentation,
    lifecycle: {
      featureId: lifecycleInput.featureId,
      manifestPath: lifecyclePath,
      manifestSha256,
      status: "prepared",
    },
    retention: retentionRecords(documentation, retentionPolicySha256),
    consent: {
      authoritySha256: consent.authoritySha256,
      decisionId: consent.decisionId,
      evaluatedAt: consent.evaluatedAt,
      expiresAt: consent.expiresAt,
      // Passed through verbatim (hand-supplied) or built from one verified branch of
      // one returned code (derived, ADR-0064 Decision 5). This tool never writes
      // "approved" of its own accord either way.
      status: consent.status,
    },
    humanApproval: humanApproval !== null && proofRequestPath === null ? humanApproval : null,
    gates: {
      gg03: gg03Path === null ? { required: false, binding: null } : { required: true, binding: readJson(root, gg03Path, "gates.gg03.binding") },
      inventory: FINAL_GATES.map((id) => ({ id, kind: ["remote", "human"].includes(id) ? "external" : "local-final", status: "pending" })),
    },
    extensions: { schema: "pipeline.release-preflight-extension-input.v1", status: "none", registrySha256: null, requirements: [] },
  };

  const record = createReleasePreflight(input);
  validateReleasePreflight(record);
  return { record, versionSurfaces: version.surfaces, versionAgreed: version.agreed, consumer, consent, proofBacked: proofRequestPath !== null, humanApproval, now };
}

/**
 * G20-42 (4): the consumer release approval. A `ready` record whose consent is approved is the one PO release approval; it is stored privately
 * (the same store as the push approval) bound to the tag, the version and exactly this commit, which is what the push guard admits the tag by.
 * A signature-backed record carries the consumed proof's digest; replay of the same proof is refused by the store.
 */
function recordConsumerReleaseApproval(root, built) {
  const { record } = built;
  if (!built.consumer || record.status !== "ready" || record.consent.status !== "approved") return null;
  const common = resolveCriticalApprovalCommonDir(root);
  if (common === null) fail("RPC-APPROVAL-STORE", "the git common directory could not be resolved, so no release approval can be recorded");
  const mode = built.proofBacked ? "signature" : (built.humanApproval !== null ? built.humanApproval.mode : "waiver");
  const approval = {
    schema: "pipeline.consumer-release-approval.v1", forCommit: record.candidate.commit, tree: record.candidate.tree, version: record.version.targetVersion,
    tag: `v${record.version.targetVersion}`, preflightId: record.preflightId, recordSha256: record.recordSha256, mode,
    criticalProof: built.proofBacked ? { proofSha256: record.consent.authoritySha256 } : null, approvedAt: built.now,
  };
  const stored = writeCriticalApproval({ gitCommonDir: common, kind: "release-preflight", approval, consumedAt: built.now });
  if (!stored.ok) fail("RPC-APPROVAL-STORE", `the release approval was not recorded (${stored.code}); no release record was written`);
  return approval;
}

/**
 * C20E-AP (AC-108): after a ready release approval, the push approval's and the release approval's public proofs (a chat or waiver approval: an attribution record)
 * are added to the feature's audit bundle as NEW files only, the commit of exactly those files is armed (G20-66) and the commit step is returned. The step never
 * blocks the release: no bundle, nothing to carry or a fault is a typed status and the release output is unchanged.
 */
export function recordAuditProofFollowUp(root, built, options, approval) {
  try {
    const common = resolveCriticalApprovalCommonDir(root);
    if (common === null) return { status: "unavailable" };
    let releaseProof = null;
    if (built.proofBacked && options.proofPath) { try { releaseProof = readExternalJson(root, options.proofPath, "--proof"); } catch { releaseProof = null; } }
    const prepared = prepareAuditProofFollowUp({ root, featureId: built.record.lifecycle.featureId, approvedCommit: approval.forCommit, common, releaseProof, releaseApproval: approval });
    if (prepared.status !== "written") return { status: prepared.status };
    const paths = prepared.files.map((file) => file.path);
    let armed = null;
    try { armed = armWriterCommitCapability({ rootDir: root, writer: "release-preflight-cli.mjs", rerun: "release-preflight-cli.mjs (the same command again)", files: prepared.files }); } catch { armed = null; }
    const message = armed?.message ?? "evidence: approval proofs of the approved commit";
    return { status: "written", bundleDir: prepared.bundleDir, paths, commit: { message, steps: armed?.steps ?? writerCommitSteps(paths, message) }, ...rebuildManifestsAfterFollowUp({ root, head: approval.forCommit, store: options.auditStorePath ?? null }) }; // C75 AJ: the run manifest revision lists the proof; a failure is an open item here, never a status or an exit code
  } catch (error) {
    return { status: "failed", code: error?.code ?? "AB-FOLLOWUP", message: String(error?.message ?? error).slice(0, 200) };
  }
}

/** Is the approved commit already on origin's main? Absent or unreadable reads as no: the included push is then named. */
function commitIsOnPublishedMain(root, commit) {
  return spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", commit, "refs/remotes/origin/main"], { timeout: 10_000 }).status === 0;
}

const USAGE = "Usage: release-preflight-cli.mjs --preflight-id <id> --base <commit> (--consent <repo-path> | --proof-request <external-path> --proof <external-path>) --lifecycle <path> --retention-policy <sha256> --out <path> [--gg03 <path>] [--audit-store <absolute evidence store directory outside the repository>] [--root <repo>]";

function parseArgs(argv) {
  const value = {};
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const next = argv[index + 1];
    if (!flag?.startsWith("--") || next === undefined || next.startsWith("--")) {
      fail("RPC-USAGE", USAGE);
    }
    value[flag] = next;
  }
  // G20-42: a consumer project (decided from its shape) needs only the base and the feature package; the id, the retention digest and the
  // record path have fixed consumer values, which the push guard's release approval and the docs name.
  const consumerRoot = isConsumerReleaseProject(resolve(value["--root"] ?? process.cwd()));
  for (const required of consumerRoot ? ["--base", "--lifecycle"] : ["--preflight-id", "--base", "--lifecycle", "--retention-policy", "--out"]) {
    if (!value[required]) fail("RPC-USAGE", `${required} is required`);
  }
  // ADR-0064 Decision 5: --consent (hand-supplied) and --proof-request/--proof
  // (derived from a verified critical-action proof) are two DIFFERENT input paths
  // into the same `consent` field -- exactly one of them, never both, never neither.
  // buildReleasePreflight() re-checks this identically for its own direct callers
  // (tests), so this is the CLI-argv-specific half of that same rule.
  if (Boolean(value["--proof-request"]) !== Boolean(value["--proof"])) fail("RPC-USAGE", "--proof-request and --proof must be supplied together");
  if (value["--consent"] && value["--proof-request"]) fail("RPC-USAGE", "--consent and --proof-request/--proof are mutually exclusive");
  const rootDir = value["--root"] ?? process.cwd();
  if (!consumerRoot && !value["--consent"] && !value["--proof-request"] && globalChatAttribution(resolve(rootDir)) === null) {
    fail("RPC-USAGE", "either --consent or --proof-request/--proof is required unless committed gates.human_approval is chat");
  }
  return {
    rootDir,
    preflightId: value["--preflight-id"],
    baseCommit: value["--base"],
    consentPath: value["--consent"] ?? null,
    proofRequestPath: value["--proof-request"] ?? null,
    proofPath: value["--proof"] ?? null,
    lifecyclePath: value["--lifecycle"],
    retentionPolicySha256: value["--retention-policy"],
    gg03Path: value["--gg03"] ?? null,
    outPath: value["--out"] ?? CONSUMER_RELEASE_RECORD_PATH,
    auditStorePath: value["--audit-store"] ?? null, // C75 AK2: resolved where it is used (resolveAuditStore): the flag, else the machine-plane store, else PIPELINE_AUDIT_STORE
  };
}

const PRINT_FLAG = "--print-authorize-critical";
const PRINT_USAGE = `Usage: release-preflight-cli.mjs ${PRINT_FLAG} --base <commit> --lifecycle <path> --retention-policy <sha256> --plan <path> --spec <path> [--expires-at <iso>] [--root <repo>]`;

/**
 * C19-G1 (AC-140): `--print-authorize-critical` prints the exact `authorize-critical` line the human runs for the
 * release-preflight consent. It reads and renders only; it writes nothing and never signs.
 */
function runPrintAuthorizeCritical(argv) {
  const value = {};
  const rest = argv.filter((entry) => entry !== PRINT_FLAG);
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    const next = rest[index + 1];
    if (!flag?.startsWith("--") || next === undefined || next.startsWith("--")) fail("RPC-USAGE", PRINT_USAGE);
    value[flag] = next;
  }
  for (const required of ["--base", "--lifecycle", "--retention-policy", "--plan", "--spec"]) {
    if (!value[required]) fail("RPC-USAGE", `${required} is required with ${PRINT_FLAG}`);
  }
  const prepared = prepareReleasePreflightAuthorizeLine({
    rootDir: value["--root"] ?? process.cwd(),
    baseCommit: value["--base"],
    lifecyclePath: value["--lifecycle"],
    retentionPolicySha256: value["--retention-policy"],
    plan: value["--plan"],
    spec: value["--spec"],
    expiresAt: value["--expires-at"],
  });
  process.stdout.write(`${JSON.stringify({ command: prepared.command, argv: prepared.argv, subjectSha256: prepared.subjectSha256, expiresAt: prepared.expiresAt }, null, 2)}\n`);
}

/**
 * G20-42 (1): the named repair for an already-onboarded project without a VERSION file. Create-only: an existing file is never touched, and
 * the Pipeline's own source checkout is refused (its VERSION is its release decision). The agent commits the new file.
 */
function runInitVersion(argv) {
  const index = argv.indexOf("--root");
  const root = resolve(index >= 0 && argv[index + 1] ? argv[index + 1] : process.cwd());
  if (!isConsumerReleaseProject(root)) fail("RPC-USAGE", "--init-version applies to a consumer project; the Pipeline's own VERSION is its release decision");
  const path = join(root, "VERSION");
  let created = true;
  try { writeFileSync(path, `${CONSUMER_VERSION_INITIAL}\n`, { flag: "wx" }); } catch (error) { if (error.code !== "EEXIST") throw error; created = false; }
  process.stdout.write(`${JSON.stringify({ status: created ? "version-created" : "version-exists", path: "VERSION", version: readFileSync(path, "utf8").trim(),
    next: created ? "commit VERSION, then continue with the release preflight" : null }, null, 2)}\n`);
}

if (isDirectInvocation(import.meta.url)) {
  try {
    if (process.argv.slice(2).includes(PRINT_FLAG)) {
      runPrintAuthorizeCritical(process.argv.slice(2));
      process.exit(0);
    }
    const rawArgs = process.argv.slice(2);
    if (rawArgs.includes("--init-version")) {
      runInitVersion(rawArgs);
      process.exit(0);
    }
    const options = parseArgs(rawArgs);
    const built = buildReleasePreflight(options);
    const approval = recordConsumerReleaseApproval(resolve(options.rootDir), built);
    writeOutput(options.rootDir, options.outPath, built.record);
    const followUp = approval === null ? null : recordAuditProofFollowUp(resolve(options.rootDir), built, options, approval);
    // C75 W: the run audit manifest's readback against the independent evidence store, shown as a check next to the record's status; it never changes the record (a closed, hash-bound shape). A mismatch or a missing entry is a named open item, never a silent pass.
    const resolvedStore = resolveAuditStore({ flag: options.auditStorePath }); const shown = releaseReadbackFacts({ root: resolve(options.rootDir), store: resolvedStore.store });
    const auditReadback = resolvedStore.openItem === undefined ? shown : { ...shown, openItems: [resolvedStore.openItem, ...shown.openItems] };
    process.stdout.write(`${JSON.stringify({
      status: built.record.status,
      reasons: built.record.reasons,
      recordSha256: built.record.recordSha256,
      auditManifestReadback: auditReadback,
      ...(auditReadback.openItems.length === 0 ? {} : { openItems: auditReadback.openItems }),
      versionSurfacesAgree: built.versionAgreed,
      writtenTo: options.outPath,
      ...(approval === null ? {} : {
        tag: approval.tag,
        // The agent's last steps; the push guard admits exactly this annotated tag at exactly this commit. PO tile 2026-11-10: the release includes the push of the approved commit
        // when it is not on main yet. With an audit bundle (C20E-AP) the proofs and final records reach the remote next, in the ONE evidence-only follow-up commit the guard admits without a further approval; the tag still names the approved commit.
        nextActions: [`git tag -a ${approval.tag} -m "version tag" ${approval.forCommit}`,
          // Only a signed release approval stands in for the push approval; in chat mode the push keeps its own attributed human act.
          ...(commitIsOnPublishedMain(resolve(options.rootDir), approval.forCommit) ? [] : [...(approval.mode === "signature" ? [] : [`node ${JSON.stringify(fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)))} approve-push --by <name> --remote origin --destination refs/heads/main`]), "git push origin HEAD:refs/heads/main"]),
          ...(followUp.status === "written" ? [...followUp.commit.steps, "git push origin HEAD:refs/heads/main"] : []),
          `git push origin refs/tags/${approval.tag}`],
        auditProofFollowUp: followUp,
      }),
    }, null, 2)}\n`);
  } catch (error) {
    const code = error instanceof ReleasePreflightCliError ? error.code : (error?.code ?? "RPC-ERROR");
    process.stderr.write(`release-preflight-cli: ${code}: ${error.message}\n`);
    process.exitCode = 2;
  }
}
