// SPDX-License-Identifier: SUL-1.0
// Signed-import, local-dispatch and historical-fresh-review target admission, moved byte-identically from
// scripts/check-critic-skip-coverage.mjs (lines 22-247) so that lib files do not import scripts/.
import { sha256Canonical } from "./review-economy.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { criticDisposition } from "./critic-skip-decision.mjs";
import { DISPATCH_RECORD_SCHEMA, PREVIOUS_DISPATCH_RECORD_SCHEMA, validateDispatchRecord, validatePreviousDispatchRecord } from "./dispatch-record.mjs";
import { parseIntegrationTrailerBlock } from "./commit-message-policy.mjs";
import { verifyQualityPackageIntegrationPostCommit } from "./signed-quality-package.mjs";
import { checkRunnerManifestParity } from "./critic-runner-manifest-parity.mjs";
import { OID, SHA256, readGit, terminalAuthoredDelivery, walkDispatchRecordsForReview, evaluateReviewAdmission, evaluateReviewAdmissionCore, historicalAdmission, evaluateRepositoryCriticSkipCoverage, historicalFreshReviewCaptureFacts, historicalFreshReviewPacketBinding } from "./review-admission-read.mjs";

const RUNNER_MANIFESTS = Object.freeze([
  { runner: "codex", path: "plugins/pipeline-core/.codex-plugin/plugin.json" },
  { runner: "claude", path: "plugins/pipeline-core/.claude-plugin/plugin.json" },
  { runner: "antigravity", path: "plugins/pipeline-core/plugin.json" },
]);

function gitBlobBytes(root, commit, path) {
  return execFileSync("git", ["-C", root, "show", `${commit}:${path}`], {
    encoding: "buffer", maxBuffer: 2 * 1024 * 1024,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key))),
  });
}

function signedImportFailure(code, details = null) {
  const error = new Error(code);
  error.code = code;
  error.details = details;
  throw error;
}

function manifestValue(bytes, label) {
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); }
  catch { signedImportFailure("signed-import-manifest-json", { path: label }); }
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.version !== "string") {
    signedImportFailure("signed-import-manifest-shape", { path: label });
  }
  return value;
}

function validateStampOnlyRange(root, integrationCommit, candidateCommit) {
  const objectFormat = readGit(root, ["rev-parse", "--show-object-format"]);
  const oidLength = objectFormat === "sha1" ? 40 : objectFormat === "sha256" ? 64 : 0;
  if (![integrationCommit, candidateCommit].every((oid) => oid.length === oidLength && OID.test(oid))) {
    signedImportFailure("signed-import-oid");
  }
  if (readGit(root, ["cat-file", "-t", integrationCommit]) !== "commit"
    || readGit(root, ["cat-file", "-t", candidateCommit]) !== "commit") signedImportFailure("signed-import-commit");
  const ancestor = spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", integrationCommit, candidateCommit], {
    encoding: "utf8", env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key))),
  });
  if (ancestor.status !== 0) signedImportFailure("signed-import-candidate-ancestry");

  const integrationParents = readGit(root, ["rev-list", "--parents", "-n", "1", integrationCommit]).split(/\s+/u);
  if (integrationParents.length !== 2) signedImportFailure("signed-import-parent");
  const baseCommit = integrationParents[1];
  const candidateParentLine = readGit(root, ["rev-list", "--parents", "-n", "1", candidateCommit]).split(/\s+/u);
  const rangeCommits = readGit(root, ["rev-list", "--reverse", `${integrationCommit}..${candidateCommit}`]).split("\n").filter(Boolean);
  if (rangeCommits.length > 32 || rangeCommits.some((oid) => !OID.test(oid))) signedImportFailure("signed-import-range-bound");
  const allowedPaths = new Set(RUNNER_MANIFESTS.map(({ path }) => path));
  const changedPaths = readGit(root, ["diff", "--name-only", "-z", integrationCommit, candidateCommit, "--"])
    .split("\0").filter(Boolean).sort();
  if (changedPaths.some((path) => !allowedPaths.has(path))) signedImportFailure("signed-import-nonversion-path", { changedPaths });

  let priorCommit = integrationCommit;
  for (const commit of rangeCommits) {
    const parents = readGit(root, ["rev-list", "--parents", "-n", "1", commit]).split(/\s+/u);
    if (parents.length !== 2 || parents[1] !== priorCommit) signedImportFailure("signed-import-linear-range");
    const changedAtCommit = readGit(root, ["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", commit])
      .split("\0").filter(Boolean).sort();
    if (changedAtCommit.length === 0 || changedAtCommit.some((path) => !allowedPaths.has(path))) {
      signedImportFailure("signed-import-nonversion-commit", { commit, changedPaths: changedAtCommit });
    }
    for (const path of changedAtCommit) {
      const beforeRaw = gitBlobBytes(root, priorCommit, path);
      const afterRaw = gitBlobBytes(root, commit, path);
      const before = manifestValue(beforeRaw, path);
      const after = manifestValue(afterRaw, path);
      const token = JSON.stringify(before.version);
      const first = beforeRaw.indexOf(token);
      if (first < 0 || beforeRaw.indexOf(token, first + token.length) >= 0
        || !Buffer.from(beforeRaw.toString("utf8").replace(token, JSON.stringify(after.version))).equals(afterRaw)) {
        signedImportFailure("signed-import-nonversion-manifest-change", { commit, path });
      }
      const entry = RUNNER_MANIFESTS.find((item) => item.path === path);
      const version = new RegExp(`^0\\.7\\.0\\+${entry.runner}\\.([0-9]{14})\\.${integrationCommit.slice(0, 8)}$`, "u").exec(after.version);
      if (!version) signedImportFailure("signed-import-version-binding", { commit, path });
    }
    priorCommit = commit;
  }
  if (candidateParentLine.length !== 2 && candidateCommit !== integrationCommit) signedImportFailure("signed-import-candidate-parent");

  const candidateManifests = RUNNER_MANIFESTS.map(({ runner, path }) => {
    const bytes = gitBlobBytes(root, candidateCommit, path);
    const value = manifestValue(bytes, path);
    return { runner, path, bytes, value };
  });
  const tempRoot = mkdtempSync(join(tmpdir(), "pipeline-critic-runner-parity-"));
  try {
    if (realpathSync(tempRoot) !== tempRoot || lstatSync(tempRoot).isSymbolicLink()) signedImportFailure("signed-import-parity-temp");
    for (const { path, bytes } of candidateManifests) {
      const relativePath = path.slice("plugins/pipeline-core/".length);
      const target = join(tempRoot, relativePath);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, bytes, { mode: 0o600, flag: "wx" });
    }
    const parity = checkRunnerManifestParity(tempRoot);
    if (!parity.ok || parity.baseVersion !== "0.7.0") signedImportFailure("signed-import-manifest-parity", parity);
  } finally {
    const info = lstatSync(tempRoot);
    if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(tempRoot) !== tempRoot) signedImportFailure("signed-import-parity-temp");
    rmSync(tempRoot, { recursive: true, force: true });
  }

  if (rangeCommits.length > 0) {
    const stampedVersions = candidateManifests.map(({ runner, value, path }) => {
      const match = new RegExp(`^0\\.7\\.0\\+${runner}\\.([0-9]{14})\\.${integrationCommit.slice(0, 8)}$`, "u").exec(value.version);
      if (!match) signedImportFailure("signed-import-version-binding", { path });
      return { timestamp: match[1], version: value.version };
    });
    if (new Set(stampedVersions.map(({ timestamp }) => timestamp)).size !== 1) signedImportFailure("signed-import-version-timestamp");
  }
  return { baseCommit, integrationCommit, candidateCommit, rangeCommits, changedPaths, candidateManifests };
}

function readSafeRegularFile(physicalRoot, relPath) {
  if (typeof relPath !== "string" || relPath === "" || relPath.startsWith("/")
    || relPath.split("/").some((part) => part === "" || part === "." || part === "..")
    || /[\\:\x00-\x1f]/u.test(relPath)) return null;
  try {
    const abs = resolve(physicalRoot, relPath);
    const rel = relative(physicalRoot, abs);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`)) return null;
    let cursor = physicalRoot;
    for (const part of relPath.split("/")) {
      cursor = join(cursor, part);
      if (!existsSync(cursor)) return null;
      if (lstatSync(cursor).isSymbolicLink()) return null;
    }
    const info = lstatSync(abs);
    if (!info.isFile() || info.isSymbolicLink()) return null;
    const realRel = relative(physicalRoot, realpathSync(abs));
    if (realRel === "" || realRel === ".." || realRel.startsWith(`..${sep}`)) return null;
    return readFileSync(abs);
  } catch { return null; }
}

/** Resolve an authenticated mini-direct-build anchor from state + lifecycle.json + mini-plan-approval record, or null. */
export function resolveAuthenticatedMiniDirectAnchor(root) {
  if (typeof root !== "string" || root === "") return null;
  let physicalRoot;
  try { physicalRoot = realpathSync(resolve(root)); } catch { return null; }
  let state = null;
  for (const rel of ["project/pipeline-state.json", ".claude/pipeline-state.json"]) {
    if (!existsSync(resolve(physicalRoot, rel))) continue;
    const raw = readSafeRegularFile(physicalRoot, rel);
    if (raw === null) return null;
    try { state = JSON.parse(raw.toString("utf8")); } catch { return null; }
    break;
  }
  if (state?.planApproved !== true || state?.planSubmission?.profile !== "mini") return null;
  const featureId = state?.activeFeature?.id;
  if (typeof featureId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(featureId)) return null;
  if (state.planSubmission.featureId !== undefined && state.planSubmission.featureId !== featureId) return null;
  const lifecycleRaw = readSafeRegularFile(physicalRoot, `specs/${featureId}/lifecycle.json`);
  if (lifecycleRaw === null) return null;
  let lifecycle;
  try { lifecycle = JSON.parse(lifecycleRaw.toString("utf8")); } catch { return null; }
  if (lifecycle?.feature?.id !== featureId || !Array.isArray(lifecycle?.artifacts)) return null;
  const prefix = `specs/${featureId}/evidence/mini-plan-approval-`;
  const matchingArtifacts = lifecycle.artifacts.filter((artifact) =>
    typeof artifact?.path === "string"
    && artifact.path.startsWith(prefix)
    && /^[a-f0-9]{64}\.json$/u.test(artifact.path.slice(prefix.length))
    && /^[a-f0-9]{64}$/u.test(artifact.sha256 ?? ""));
  if (matchingArtifacts.length !== 1) return null;
  const artifact = matchingArtifacts[0];
  const recordBytes = readSafeRegularFile(physicalRoot, artifact.path);
  if (recordBytes === null) return null;
  const recordSha256 = createHash("sha256").update(recordBytes).digest("hex");
  if (recordSha256 !== artifact.sha256) return null;
  let record;
  try { record = JSON.parse(recordBytes.toString("utf8")); } catch { return null; }
  if (record?.schema !== "pipeline.mini-plan-approval-record.v1") return null;
  if (record.featureId !== undefined && record.featureId !== featureId) return null;
  if (record.submission?.profile !== undefined && record.submission.profile !== "mini") return null;
  return { featureId, taskId: `mini-direct-${featureId}`, recordPath: artifact.path, recordSha256 };
}

/** Auto-resolve taskId `mini-direct-<featureId>` only for an authenticated mini feature with 0 dispatch records. */
export function resolveMiniDirectTaskId(root) {
  const anchor = resolveAuthenticatedMiniDirectAnchor(root);
  if (anchor === null) return null;
  try {
    const scan = walkDispatchRecordsForReview(root, []);
    if (scan.findings.length > 0 || scan.records.length !== 0) return null;
    return anchor.taskId;
  } catch { return null; }
}

/** Create a private, content-bound reference from the trusted local dispatch reader. */
export function createLocalDispatchEvidenceBinding({ root, taskId, reviewCandidateCommit, baseCommit } = {}) {
  if (typeof root !== "string" || typeof taskId !== "string" || typeof reviewCandidateCommit !== "string"
    || !/^[a-f0-9]{40}$/u.test(reviewCandidateCommit)) throw Object.assign(new TypeError("local dispatch evidence input is invalid"), { code: "LDE-INPUT" });
  const historical = historicalAdmission(root,{kind:"admitted-dispatch",taskId,baseCommit,candidateCommit:reviewCandidateCommit});
  const scan = walkDispatchRecordsForReview(root,historical?.entries ?? []);
  if (scan.findings.length > 0) throw Object.assign(new Error("local dispatch evidence source is unreadable"), { code: "LDE-SOURCE-UNREADABLE" });
  const matches = scan.records.filter(({ record }) => record?.taskId === taskId);
  if (matches.length !== 1) {
    if (matches.length === 0 && scan.records.length === 0) {
      const anchor = resolveAuthenticatedMiniDirectAnchor(root);
      if (anchor !== null && taskId === anchor.taskId) {
        const binding = {
          schema: "pipeline.local-dispatch-evidence.v1",
          taskId: anchor.taskId,
          recordPath: anchor.recordPath,
          recordSha256: anchor.recordSha256,
          sourceCandidateCommit: reviewCandidateCommit,
          reviewCandidateCommit,
          assurance: "orchestrator-attested",
        };
        return Object.freeze({ ...binding, snapshotId: sha256Canonical(binding) });
      }
    }
    throw Object.assign(new Error("local dispatch evidence requires one exact source record"), { code: "LDE-SOURCE-RECORD-MISSING" });
  }
  const entry = matches[0];
  const record = entry.record;
  const v3 = record?.schema === PREVIOUS_DISPATCH_RECORD_SCHEMA;
  const v4 = record?.schema === DISPATCH_RECORD_SCHEMA;
  if (!v3 && !v4) throw Object.assign(new Error("local dispatch evidence source is not a required authored delivery"), { code: "LDE-SCHEMA" });
  try { (v3 ? validatePreviousDispatchRecord : validateDispatchRecord)(record); }
  catch { throw Object.assign(new Error("local dispatch evidence source is not a required authored delivery"), { code: "LDE-RECORD-INVALID" }); }
  if (criticDisposition(record) !== "required"
    || !/^[a-f0-9]{40}$/u.test(record.candidateCommit ?? "")) {
    throw Object.assign(new Error("local dispatch evidence source is not a required authored delivery"), { code: "LDE-CRITIC-NOT-REQUIRED" });
  }
  const admission = evaluateReviewAdmission({ root, taskId, baseCommit, candidateCommit: reviewCandidateCommit });
  if (!admission.ok || admission.targetRecordCandidateCommit !== record.candidateCommit) {
    throw Object.assign(new Error("local dispatch evidence candidate is not admitted for this task"), { code: "LDE-CANDIDATE-BINDING" });
  }
  const binding = {
    schema: "pipeline.local-dispatch-evidence.v1",
    taskId,
    recordPath: entry.path,
    recordSha256: entry.sha256,
    sourceCandidateCommit: record.candidateCommit,
    reviewCandidateCommit,
    assurance: admission.assurance === "orchestrator-attested" ? "orchestrator-attested" : null,
  };
  return Object.freeze({ ...binding, snapshotId: sha256Canonical(binding) });
}

/** Admit a signed source import as its own review target without fabricating a dispatch row. */
export function evaluateSignedQualityImportReviewAdmission({ root, anchor } = {}) {
  const historical = historicalAdmission(root, {kind:"signed-quality-import",taskId:anchor?.taskId,baseCommit:anchor?.baseCommit,candidateCommit:anchor?.candidateCommit});
  return evaluateSignedQualityImportReviewAdmissionCore({root,anchor}, historical?.entries ?? [], historical);
}
function evaluateSignedQualityImportReviewAdmissionCore({ root, anchor } = {}, historicalEntries = [], historical = null) {
  try {
    const anchorKeys = ["schema", "intentSha256", "integrationCommit", "baseCommit", "candidateCommit", "taskId"];
    if (typeof root !== "string" || !anchor || typeof anchor !== "object" || Array.isArray(anchor)
      || Object.keys(anchor).length !== anchorKeys.length || anchorKeys.some((key) => !Object.hasOwn(anchor, key))
      || anchor.schema !== "pipeline.signed-quality-import-review-anchor.v1"
      || !SHA256.test(anchor.intentSha256 ?? "") || !OID.test(anchor.integrationCommit ?? "")
      || !OID.test(anchor.baseCommit ?? "") || !OID.test(anchor.candidateCommit ?? "")
      || anchor.taskId !== `signed-import-${anchor.intentSha256}`) {
      signedImportFailure("signed-import-anchor-shape");
    }
    const range = validateStampOnlyRange(root, anchor.integrationCommit, anchor.candidateCommit);
    if (range.baseCommit !== anchor.baseCommit) signedImportFailure("signed-import-base-mismatch");
    const signed = verifyQualityPackageIntegrationPostCommit({ repoRoot: root,
      commitSha: anchor.integrationCommit, intentSha256: anchor.intentSha256 });
    if (!signed?.ok || signed.code !== "QUALITY-PACKAGE-INTEGRATION-POSTCOMMIT-VERIFIED"
      || signed.intentSha256 !== anchor.intentSha256) signedImportFailure("signed-import-not-authorized");
    const coverage = historical !== null || historicalEntries.length > 0
      ? evaluateReviewAdmissionCore({root,taskId:anchor.taskId,candidateCommit:anchor.candidateCommit},historicalEntries,anchor)
      : evaluateRepositoryCriticSkipCoverage({ root });
    if (!coverage.ok) return { ok: false, code: "signed-import-ordinary-coverage-pending",
      authorityKind: "signed-quality-import", anchor, ordinaryCoverage: coverage,
      findings: coverage.readFindings };
    const tree = readGit(root, ["rev-parse", `${anchor.candidateCommit}^{tree}`]);
    return {
      ok: true,
      code: "signed-quality-import-review-admitted",
      authorityKind: "signed-quality-import",
      anchor,
      reviewCandidate: { commit: anchor.candidateCommit, tree },
      candidateRange: { baseCommit: range.baseCommit, integrationCommit: range.integrationCommit,
        candidateCommit: range.candidateCommit, commits: range.rangeCommits, changedPaths: range.changedPaths },
      ordinaryCoverage: { ok: coverage.ok, applicableRecordCount: coverage.applicableRecordCount,
        requiredRecordCount: coverage.requiredRecordCount, criticEvidenceRecordCount: coverage.criticEvidenceRecordCount,
        skipRecordCount: coverage.skipRecordCount, legacyRecordCount: coverage.legacyRecordCount,
        administrativelyRetiredRecordCount: coverage.administrativelyRetiredRecordCount },
      targetRecordCount: 0,
      historicalQualification: historical ? "unknown" : null,
      historicalDebtCount: historical?.entries.length ?? 0,
      ...(historical ? { historicalFreshReview: historicalFreshReviewPacketBinding({repository:root,currentTarget:{kind:"signed-quality-import",taskId:anchor.taskId,baseCommit:anchor.baseCommit,candidateCommit:anchor.candidateCommit}}) } : {}),
    };
  } catch (error) {
    return { ok: false, code: error?.code ?? "signed-import-invalid", details: error?.details ?? null,
      authorityKind: "signed-quality-import", findings: [error?.code ?? "signed-import-invalid"] };
  }
}

/** Diagnostic source capture only: not a public review-admission grant. */
export function observeHistoricalFreshReviewTargetAuthority({repository,inventoryHandle} = {}) {
  try {
    const facts=historicalFreshReviewCaptureFacts({repository,inventoryHandle});
    const historical=facts.entries.filter(entry=>entry.historical);
    let result;
    if(facts.target.kind === "signed-quality-import") {
      const intent=facts.target.taskId.replace(/^signed-import-/u, "");
      const commits=readGit(repository,["rev-list","--reverse",`${facts.target.baseCommit}..${facts.target.candidateCommit}`]).split("\n").filter(Boolean);
      const matches=commits.filter(commit=>{const trailer=parseIntegrationTrailerBlock(readGit(repository,["show","-s","--format=%B",commit]));return trailer.ok&&trailer.intentSha256===intent;});
      if(matches.length!==1) return {targetValid:false,code:"HFR-IMPORT-ANCHOR-UNAVAILABLE"};
      const anchor={schema:"pipeline.signed-quality-import-review-anchor.v1",intentSha256:intent,integrationCommit:matches[0],baseCommit:facts.target.baseCommit,candidateCommit:facts.target.candidateCommit,taskId:facts.target.taskId};
      // The private helper verifies real signed integration/range before the view.
      result=evaluateSignedQualityImportReviewAdmissionCore({root:repository,anchor},historical,{entries:historical});
    } else {
      const scan=walkDispatchRecordsForReview(repository,historical);
      const targets=scan.records.filter(entry=>entry.record?.taskId===facts.target.taskId);
      if(targets.length!==1 || !terminalAuthoredDelivery(targets[0].record))return {targetValid:false,code:"HFR-TARGET-NOT-AUTHORED-DELIVERY"};
      result=evaluateReviewAdmissionCore({root:repository,taskId:facts.target.taskId,candidateCommit:facts.target.candidateCommit},historical);
    }
    return {targetValid:result.ok===true,code:result.ok?"HFR-TARGET-OBSERVED":"HFR-TARGET-BLOCKED",findings:result.readFindings??result.findings??[]};
  } catch {return {targetValid:false,code:"HFR-TARGET-UNAVAILABLE"};}
}
