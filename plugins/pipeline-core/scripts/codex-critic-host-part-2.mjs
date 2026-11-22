// SPDX-License-Identifier: SUL-1.0
// Guard module "codex-critic-host-part-2" (layer 1), split out of codex-critic-host.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomBytes as nodeRandomBytes } from "node:crypto";
import { chmodSync, closeSync, existsSync, fsyncSync, lstatSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { criticRoundPassed } from "../lib/critic-round-pass.mjs";
import { validateAgainstSchema } from "../lib/schema-lite.mjs";
import { PROGRESS_COMPONENTS, evaluateProgress } from "../lib/review-economy.mjs";
import { HOST_LIMITS, HOST_RETURN_SCHEMA_PATH, MAX_INVENTORY_BYTES, MAX_INVENTORY_FILES, SAFE_ID, SHA256, VERDICT_SCHEMA_PATH, assertGitRepository, assertSchema, assuranceForRequest, canonicalJson, exactKeys, fail, gitText, inventoryPaths, loadSchema, normalizeRepoRelativePath, readJsonBounded, regularGitIndex, resolveRegularFile, runGit, sha256, worktreeDirectoryInventory } from "./codex-critic-host-part-1.mjs";

function adminDirectoryInventory(root, label) {
  const entries = [];
  let bytes = 0;
  const walk = (directory, prefix = "") => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (prefix === "" && entry.name === "index") continue;
      if (entry.name.toLowerCase() === "agents.md") fail(`${label} contains excluded AGENTS.md`);
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const absolute = join(directory, entry.name);
      const info = lstatSync(absolute);
      if (entry.isDirectory()) {
        entries.push({ path, type: "directory", mode: info.mode & 0o777 });
        walk(absolute, path);
      } else if (entry.isSymbolicLink()) {
        const target = Buffer.from(readlinkSync(absolute), "utf8");
        bytes += target.length;
        entries.push({ path, type: "symlink", mode: info.mode & 0o777, bytes: target.length, sha256: sha256(target) });
      } else if (entry.isFile()) {
        const content = readFileSync(absolute);
        bytes += content.length;
        entries.push({ path, type: "file", mode: info.mode & 0o777, bytes: content.length, sha256: sha256(content) });
      } else {
        entries.push({ path, type: "special", mode: info.mode });
      }
      if (entries.length > MAX_INVENTORY_FILES || bytes > MAX_INVENTORY_BYTES) fail(`${label} administrative inventory exceeds its bound`);
    }
  };
  walk(root);
  return { count: entries.length, bytes, sha256: sha256(canonicalJson(entries)), entries };
}

function gitAdministrativeFingerprint(repoRoot) {
  const { gitDir, path: indexPath, info: indexInfo } = regularGitIndex(repoRoot);
  const commonRaw = gitText(repoRoot, ["rev-parse", "--git-common-dir"]);
  const commonDir = realpathSync(isAbsolute(commonRaw) ? commonRaw : resolve(repoRoot, commonRaw));
  const index = readFileSync(indexPath);
  const roots = {
    git: adminDirectoryInventory(gitDir, "git-dir"),
    index: { type: "file", mode: indexInfo.mode & 0o777, bytes: index.length, sha256: sha256(index) },
  };
  if (commonDir !== gitDir) roots.common = adminDirectoryInventory(commonDir, "git-common-dir");
  const dotGit = join(repoRoot, ".git");
  const link = lstatSync(dotGit);
  roots.worktreeLink = link.isFile()
    ? { type: "file", sha256: sha256(readFileSync(dotGit)) }
    : { type: link.isDirectory() ? "directory" : "special", mode: link.mode };
  const inventory = { gitDir, commonDir, git: roots.git.entries, ...(roots.common ? { common: roots.common.entries } : {}) };
  delete roots.git.entries;
  if (roots.common) delete roots.common.entries;
  return { sha256: sha256(canonicalJson(roots)), detail: roots, inventory };
}

export function captureRepositoryFingerprint(repoRoot, declaredArtifacts = []) {
  // Reject a redirected/special index before any ls-files/diff/status command
  // can dereference it, block on it, or touch an external target.
  regularGitIndex(repoRoot);
  const parts = {
    head: gitText(repoRoot, ["rev-parse", "HEAD"]),
    tree: gitText(repoRoot, ["rev-parse", "HEAD^{tree}"]),
    index: sha256(runGit(repoRoot, ["ls-files", "-s", "-z"], { encoding: "buffer" }).stdout),
    visibility: sha256(runGit(repoRoot, ["ls-files", "-v", "-z"], { encoding: "buffer" }).stdout),
    staged: sha256(runGit(repoRoot, ["diff", "--cached", "--binary", "--no-ext-diff"], { encoding: "buffer" }).stdout),
    tracked: sha256(runGit(repoRoot, ["diff", "--binary", "--no-ext-diff"], { encoding: "buffer" }).stdout),
    status: sha256(runGit(repoRoot, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { encoding: "buffer" }).stdout),
    untracked: inventoryPaths(repoRoot, ["ls-files", "--others", "--exclude-standard", "-z"], "untracked"),
    ignored: inventoryPaths(repoRoot, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"], "ignored"),
    worktreeDirectories: worktreeDirectoryInventory(repoRoot),
    artifacts: Object.fromEntries(declaredArtifacts.map((item) => [item.path, resolveRegularFile(repoRoot, item.path, {
      allowUntracked: item.kind === "evidence" || item.kind === "diff",
    }).sha256])),
  };
  const administrative = gitAdministrativeFingerprint(repoRoot);
  parts.administrative = { sha256: administrative.sha256, detail: administrative.detail };
  return { sha256: sha256(canonicalJson(parts)), detail: parts, administrativeInventory: administrative.inventory };
}

export function parseObserverArgs(values = []) {
  const observers = [];
  for (const raw of values) {
    const at = raw.indexOf("=");
    if (at < 1) fail("--observer must be name=/absolute/repo");
    const name = raw.slice(0, at);
    const path = raw.slice(at + 1);
    if (!SAFE_ID.test(name)) fail(`invalid observer name: ${name}`);
    if (!isAbsolute(path)) fail(`observer path must be absolute: ${name}`);
    observers.push({ name, root: assertGitRepository(path, `observer ${name}`) });
  }
  if (new Set(observers.map(({ name }) => name)).size !== observers.length) fail("observer names must be unique");
  return observers.sort((a, b) => a.name.localeCompare(b.name));
}

function observerFingerprintMap(observers) {
  return Object.fromEntries(observers.map(({ name, root }) => [name, captureRepositoryFingerprint(root).sha256]));
}

export function assertCanonicalObservers(observers) {
  const names = observers.map(({ name }) => name).sort();
  if (JSON.stringify(names) !== JSON.stringify(["private", "shared"])) {
    fail("normal Critic requires exactly the private and shared observers");
  }
}

export function assertObserverSeparation(repoRoot, pipelineRoot, observers) {
  const candidateRoot = realpathSync(repoRoot);
  const rulesetRoot = realpathSync(pipelineRoot);
  if (candidateRoot === rulesetRoot) fail("candidate and ruleset roots must be separate checkouts");
  const protectedRoots = new Set([candidateRoot, rulesetRoot]);
  for (const { name, root } of observers) {
    const canonical = realpathSync(root);
    if (protectedRoots.has(canonical)) fail(`observer ${name} must be distinct from candidate, ruleset, and other observers`);
    protectedRoots.add(canonical);
  }
}

export function protectedFingerprintMap(repoRoot, pipelineRoot, observers) {
  const entries = [["candidate", repoRoot], ["ruleset", pipelineRoot]];
  for (const { name, root } of observers) entries.push([`observer.${name}`, root]);
  const seen = new Map();
  for (const [name, root] of entries) {
    const canonical = realpathSync(root);
    if (!seen.has(canonical)) seen.set(canonical, { names: [name], sha256: captureRepositoryFingerprint(canonical).sha256 });
    else seen.get(canonical).names.push(name);
  }
  return Object.fromEntries([...seen.values()].flatMap(({ names, sha256: hash }) => names.map((name) => [name, hash])));
}

export function protectedRootPathMap(repoRoot, pipelineRoot, observers) {
  return {
    candidate: realpathSync(repoRoot),
    ruleset: realpathSync(pipelineRoot),
    "observer.private": realpathSync(observers.find(({ name }) => name === "private").root),
    "observer.shared": realpathSync(observers.find(({ name }) => name === "shared").root),
  };
}

export function assertFingerprintMapEqual(before, after, label) {
  if (JSON.stringify(before) !== JSON.stringify(after)) fail(`${label} repository mutation observed`);
}

export function familyCustodyPaths(held) {
  return { invocation: `${held.preparedPath}.family-invocation`, consumed: `${held.preparedPath}.family-consumed`, execution: `${held.preparedPath}.family-execution` };
}

export function assertOriginalFamilyCustody(held) {
  if (!held?.protectedSnapshots || !held.invocationSha256 || !held.consumedSha256 || !held.executionSha256) fail('CRITIC-FAMILY-REPREPARE-REQUIRED');
  const paths = familyCustodyPaths(held);
  const execution = readJsonBounded(paths.execution);
  if (['pipeline.critic-family-native-custody.v3', 'pipeline.critic-family-native-custody.v4'].includes(execution.value.schema)) fail('CRITIC-FAMILY-REPREPARE-REQUIRED');
  for (const [name, expected] of [['invocation', held.invocationSha256], ['consumed', held.consumedSha256], ['execution', held.executionSha256]]) {
    if (readJsonBounded(paths[name]).sha256 !== expected) fail('CRITIC-FAMILY-NATIVE-CUSTODY-DRIFT');
  }
}

/** Persisted JSON cannot reconstruct the original publication capture.
 * Qualified construction ports still require a fresh preparation. */
export function createNativeCriticPreparedContextFactory({ familyInvocationEntry, familyRuntimeHost, familyExecutionPorts } = {}) {
  return Object.freeze({ async reconstruct({ preparedPath } = {}) {
    if ((!familyInvocationEntry && !familyRuntimeHost) || !familyExecutionPorts?.readOriginalInvocation
      || !familyExecutionPorts?.readLaunchEvidence || !familyExecutionPorts?.contextForInvocation
      || !familyExecutionPorts?.adapters?.codex?.readActualExecutionIdentity) fail("CRITIC-FAMILY-CUSTODY-RECONSTRUCTION-UNQUALIFIED");
    const preparedRecord = readJsonBounded(preparedPath), original = readJsonBounded(`${preparedPath}.family-invocation`).value;
    exactKeys(original, ["schema", "preparedSha256", "receipt"], "family invocation custody");
    if (original.schema !== "pipeline.critic-family-prepared-custody.v1" || original.preparedSha256 !== preparedRecord.sha256) fail("CRITIC-FAMILY-NATIVE-CUSTODY-DRIFT");
    // Serialized recipes cannot recover original publisher captures or inventories.
    // Reprepare before resolving a route or performing any new Source operation.
    fail('CRITIC-FAMILY-REPREPARE-REQUIRED');
  } });
}

export function atomicWriteExclusive(path, value) {
  if (existsSync(path)) fail(`refusing to overwrite: ${path}`);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${nodeRandomBytes(8).toString("hex")}.tmp`;
  try {
    writeFileSync(temporary, canonicalJson(value), { flag: "wx", mode: 0o600 });
    // "r+", not "r": a Windows handle opened read-only has no write-back to flush, so
    // fsync fails closed with EPERM even though this handle only syncs bytes this
    // process just wrote. "r+" is correct and portable; behaves like "r" on POSIX.
    const file = openSync(temporary, "r+");
    try { fsyncSync(file); } finally { closeSync(file); }
    linkSync(temporary, path);
    chmodSync(path, 0o600);
    unlinkSync(temporary);
    fsyncDirectory(dirname(path));
    return { path, sha256: sha256(readFileSync(path)) };
  } catch (error) {
    try { if (existsSync(temporary)) unlinkSync(temporary); } catch { /* preserve original error */ }
    throw error;
  }
}

function unsupportedDirectoryDurability(error) {
  return process.platform === "win32"
    && (error?.code === "EPERM" || error?.code === "EINVAL"
      || error?.code === "EISDIR" || error?.code === "EACCES"
      || error?.code === "ENOTSUP");
}

function fsyncDirectory(path) {
  // Directory durability is a hard POSIX flush; native Windows raises EPERM/EINVAL
  // on directory handles. Regular-file fsync (above) is the hard guarantee; parent-
  // directory durability is best-effort on Windows and its typed-unavailable outcome
  // is not a failure.
  let fd;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    if (unsupportedDirectoryDurability(error)) return;
    throw error;
  }
  try {
    fsyncSync(fd);
  } catch (error) {
    if (unsupportedDirectoryDurability(error)) return;
    throw error;
  } finally {
    closeSync(fd);
  }
}

function stageExactFile(path, value) {
  const expected = canonicalJson(value);
  if (existsSync(path)) {
    const current = readFileSync(path, "utf8");
    if (current !== expected) fail(`staged transaction artifact differs: ${path}`);
    return { path, sha256: sha256(current) };
  }
  return atomicWriteExclusive(path, value);
}

function assertSafeResultText(value) {
  const strings = [];
  const visit = (item) => {
    if (typeof item === "string") strings.push(item);
    else if (Array.isArray(item)) item.forEach(visit);
    else if (item && typeof item === "object") Object.values(item).forEach(visit);
  };
  visit(value.verdict);
  for (const text of strings) {
    for (const pattern of [
      /(^|[\s"'`])\/(?:[^\s/]+\/)*[^\s/]*/,
      /[A-Za-z]:[\\/]/,
      /\\\\[^\\\s]+\\/,
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
      /\b[a-z][a-z0-9+.-]*:\/\//i,
      /\b(?:token|secret|password|api[_-]?key)\s*[:=]/i,
      /\beyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
    ]) {
      if (pattern.test(text)) fail("critic result contains prohibited path, locator, or secret-like text");
    }
  }
}

function parseEvidenceCitation(value) {
  if (typeof value !== "string") fail("finding evidence must be a string citation");
  const match = value.match(/^([A-Za-z0-9._/-]+):([1-9]\d{0,6})(?:-([1-9]\d{0,6}))?$/);
  if (!match) fail("finding evidence must be one repo-relative path:line[-line] citation");
  const path = normalizeRepoRelativePath(match[1], "finding evidence");
  const startLine = Number(match[2]);
  const endLine = match[3] ? Number(match[3]) : startLine;
  if (endLine < startLine) fail("finding evidence line range is reversed");
  return { path, startLine, endLine };
}

export function sanitizeVerdictForReceipt(verdict, reviewRoot) {
  const findings = verdict.findings.map((finding) => {
    const evidence = parseEvidenceCitation(finding.evidence);
    const cited = resolveRegularFile(reviewRoot, evidence.path);
    const citedText = readFileSync(resolve(reviewRoot, cited.path), "utf8");
    const lineCount = citedText.length === 0 ? 0 : (citedText.match(/\n/g)?.length ?? 0) + (citedText.endsWith("\n") ? 0 : 1);
    if (evidence.startLine > lineCount || evidence.endLine > lineCount) fail("finding evidence line is outside the cited file");
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(finding.spec_ref)) fail("finding spec_ref is not a closed identifier");
    return {
      severity: finding.severity,
      evidence,
      specRef: finding.spec_ref,
      detailSha256: sha256(canonicalJson({ gap: finding.gap, risk: finding.risk })),
    };
  });
  return {
    findings,
    deliberatelyNotFlaggedSha256: sha256(canonicalJson(verdict.deliberately_not_flagged)),
    trajectoryVerdict: verdict.trajectory_verdict,
    trajectoryEvidenceSha256: sha256(verdict.trajectory_evidence),
    briefingViolationCount: verdict.briefing_violations.length,
    briefingViolationsSha256: sha256(canonicalJson(verdict.briefing_violations)),
    pass: verdict.pass,
  };
}

function zeroProgress() {
  return Object.fromEntries(PROGRESS_COMPONENTS.map((key) => [key, 0]));
}

function assertProgressEvidence(prepared, result, events) {
  const verifiedOutputBytes = prepared.verify.stdoutBytes + prepared.verify.stderrBytes;
  const base = {
    boundTreeChanges: prepared.review.commits.length,
    verifiedOutputBytes,
    traceBytes: 0,
    completedTestSteps: prepared.verify.completedTestSteps,
    deliveredResultBytes: 0,
  };
  let expected = zeroProgress();
  let previous = zeroProgress();
  let lastProgressAtMs = 0;
  for (const event of events) {
    if (event.kind === "evidence-inspected") expected = { ...base };
    if (event.kind === "analysis-progress") {
      expected = { ...expected, traceBytes: expected.traceBytes + Buffer.byteLength(event.evidence_text, "utf8") };
    }
    if (event.kind === "review-completed") {
      expected = { ...base, traceBytes: expected.traceBytes, deliveredResultBytes: Buffer.byteLength(canonicalJson(result), "utf8") };
    }
    if (JSON.stringify(event.progress) !== JSON.stringify(expected)) {
      fail("host progress vector is not bound to prepared evidence and event kind");
    }
    const progress = evaluateProgress(previous, event.progress, {
      nowMs: event.elapsed_ms,
      lastProgressAtMs,
      stagnationIntervalMs: HOST_LIMITS.progressGapMs,
    });
    if (!progress.ok) fail("host progress vector is invalid");
    if (progress.stagnant) fail("host progress stagnation lease exceeded");
    previous = event.progress;
    lastProgressAtMs = progress.lastProgressAtMs;
  }
}

export function validateHostReturn(prepared, preparedSha256, hostReturn, verdictSchema = loadSchema(VERDICT_SCHEMA_PATH)) {
  assertSchema(hostReturn, HOST_RETURN_SCHEMA_PATH, "host return");
  exactKeys(hostReturn, ["schema", "host_execution", "critic_result"], "host return");
  if (hostReturn.schema !== "pipeline.codex-native-host-return.v1") fail("host return schema mismatch");
  const execution = hostReturn.host_execution;
  exactKeys(execution, [
    "agent_id", "task_name", "dispatch_id", "requested_alias", "requested_effort", "resolved_model",
    "resolved_effort", "route_source", "may_delegate", "terminal_status", "completed_elapsed_ms", "recovery_count", "evidence_events",
  ], "host_execution");
  if (execution.dispatch_id !== prepared.dispatchId) fail("host dispatch_id mismatch");
  if (execution.task_name !== prepared.expectedTaskName || typeof execution.agent_id !== "string" || execution.agent_id.length < 3) fail("invalid host task/agent identity");
  if (execution.requested_alias !== prepared.route.alias || execution.requested_effort !== prepared.route.effort) fail("host requested route mismatch");
  if (execution.resolved_model !== prepared.route.model || execution.resolved_effort !== prepared.route.effort) fail("host confirmed route mismatch");
  if (execution.route_source !== "v3-candidate-duty+coordinator") fail("host route source mismatch");
  if (execution.may_delegate !== false) fail("host delegation contract mismatch");
  if (execution.terminal_status !== "completed") fail("host task did not complete");
  if (!Number.isInteger(execution.completed_elapsed_ms) || execution.completed_elapsed_ms < 0 || execution.completed_elapsed_ms > HOST_LIMITS.maxElapsedMs) {
    fail("host completion exceeded the bounded lease");
  }
  if (!Number.isInteger(execution.recovery_count) || execution.recovery_count < 0 || execution.recovery_count > HOST_LIMITS.maxRecoveries) {
    fail("host recovery count exceeded the contract");
  }
  if (!Array.isArray(execution.evidence_events) || execution.evidence_events.length === 0) fail("host liveness evidence is missing");
  let prior = 0;
  const hashes = new Set();
  const kinds = [];
  for (const [index, event] of execution.evidence_events.entries()) {
    exactKeys(event, ["sequence", "kind", "elapsed_ms", "evidence_text", "evidence_sha256", "progress"], `evidence_events[${index}]`);
    if (event.sequence !== index + 1) fail("host liveness sequence is not contiguous");
    if (!new Set(["review-started", "evidence-inspected", "analysis-progress", "recovery-started", "review-completed"]).has(event.kind)) {
      fail("host liveness event kind is invalid");
    }
    if (!Number.isInteger(event.elapsed_ms) || event.elapsed_ms < prior) fail("host liveness events are not monotonic");
    if (index === 0 && event.elapsed_ms > HOST_LIMITS.firstEvidenceMs) fail("first host evidence arrived too late");
    if (typeof event.evidence_text !== "string" || event.evidence_text.length < 16 || event.evidence_text.length > 2048) fail("host liveness evidence text is invalid");
    if (/^(?:running|alive|waiting|still working)\b/i.test(event.evidence_text)) fail("generic liveness text is not concrete evidence");
    if (sha256(event.evidence_text) !== event.evidence_sha256) fail("host liveness evidence hash mismatch");
    if (!SHA256.test(event.evidence_sha256) || hashes.has(event.evidence_sha256)) fail("host liveness evidence is invalid or repeated");
    prior = event.elapsed_ms;
    hashes.add(event.evidence_sha256);
    kinds.push(event.kind);
  }
  if (execution.completed_elapsed_ms < prior) fail("host completion precedes its final event");

  const result = hostReturn.critic_result;
  exactKeys(result, [
    "schema", "dispatch_id", "prepared_sha256", "nonce", "candidate_commit", "candidate_tree",
    "review_mode", "affected_invariant_ids", "context_disclosure", "achieved_assurance", "verdict",
  ], "critic_result");
  if (result.schema !== "pipeline.codex-critic-host-result.v1") fail("critic result schema mismatch");
  if (result.dispatch_id !== prepared.dispatchId || result.prepared_sha256 !== preparedSha256 || result.nonce !== prepared.nonce) fail("critic result replay/binding mismatch");
  if (result.candidate_commit !== prepared.review.commit || result.candidate_tree !== prepared.review.tree) fail("critic candidate binding mismatch");
  if (result.review_mode !== prepared.reviewPlan.mode
    || JSON.stringify(result.affected_invariant_ids) !== JSON.stringify(prepared.reviewPlan.affectedInvariantIds)) {
    fail("critic review-plan binding mismatch");
  }
  if (prepared.assurance !== assuranceForRequest(prepared.request)) fail("prepared assurance boundary drift");
  if (result.achieved_assurance !== prepared.assurance) fail("critic assurance claim mismatch");
  if (kinds[0] !== "review-started" || !kinds.includes("evidence-inspected") || kinds.at(-1) !== "review-completed") {
    fail("host liveness lifecycle is incomplete");
  }
  if (kinds.filter((kind) => kind === "recovery-started").length !== execution.recovery_count) fail("host recovery evidence mismatch");
  const expectedStarted = `prepared:${preparedSha256}`;
  const expectedInspected = `reference-set:${prepared.bindings.referenceSetSha256}`;
  const expectedCompleted = `result:${sha256(canonicalJson(result))}`;
  for (const event of execution.evidence_events) {
    if (event.kind === "review-started" && event.evidence_text !== expectedStarted) fail("review-started evidence is not prepared-bound");
    if (event.kind === "evidence-inspected" && event.evidence_text !== expectedInspected) fail("evidence-inspected event is not reference-bound");
    if (event.kind === "review-completed" && event.evidence_text !== expectedCompleted) fail("review-completed evidence is not result-bound");
    if (event.kind === "analysis-progress") {
      const match = /^analysis-progress:([^:]+):([1-9][0-9]*):([A-Za-z0-9._-]{3,80})$/.exec(event.evidence_text);
      if (!match) fail("analysis-progress evidence is not path/line/control-bound");
      const [, path, rawLine] = match;
      const reference = prepared.references.find((item) => item.path === path);
      if (!reference) fail("analysis-progress path is outside the prepared reference set");
      const sourceRoot = reference.source === "review" ? prepared.sources.reviewRoot
        : reference.source === "ruleset" ? prepared.sources.rulesetRoot : null;
      if (!sourceRoot) fail("analysis-progress reference source is invalid");
      const content = readFileSync(resolve(sourceRoot, path), "utf8");
      const lineCount = content.length === 0 ? 0 : (content.match(/\n/g)?.length ?? 0) + (content.endsWith("\n") ? 0 : 1);
      if (Number(rawLine) > lineCount) fail("analysis-progress line is outside the prepared reference");
    }
  }
  if (kinds.filter((kind) => kind === "review-started").length !== 1
    || kinds.filter((kind) => kind === "evidence-inspected").length !== 1
    || kinds.filter((kind) => kind === "review-completed").length !== 1) {
    fail("host liveness evidence is not uniquely bound to prepared, references, and result");
  }
  assertProgressEvidence(prepared, result, execution.evidence_events);
  const allowedDisclosure = new Set(["project-instructions", "git-status", "user-settings", "host-runtime", "none"]);
  if (!Array.isArray(result.context_disclosure) || result.context_disclosure.length === 0
    || result.context_disclosure.some((item) => !allowedDisclosure.has(item))
    || new Set(result.context_disclosure).size !== result.context_disclosure.length
    || (result.context_disclosure.includes("none") && result.context_disclosure.length !== 1)) {
    fail("critic context disclosure is invalid");
  }
  const verdictValidation = validateAgainstSchema(result.verdict, verdictSchema);
  if (!verdictValidation.valid) fail(`critic verdict invalid: ${verdictValidation.errors.join("; ")}`);
  assertSafeResultText(result);
  const reviewPass = criticRoundPassed(result.verdict);
  if (result.verdict.pass === true && !reviewPass) fail("critic pass contradicts findings, briefing, or trajectory evidence");
  return { execution, result, reviewPass };
}

function cleanupReviewRoot(prepared, dispatchState) {
  if (realpathSync(prepared.review.root) !== realpathSync(dispatchState.reviewRoot)) fail("review cleanup root mismatch");
  const markerPath = join(prepared.review.root, ".git", "pipeline-codex-review.json");
  const marker = readJsonBounded(markerPath).value;
  if (marker.schema !== "pipeline.codex-review-marker.v1" || marker.dispatchId !== prepared.dispatchId
    || marker.cleanupCapabilitySha256 !== sha256(dispatchState.cleanupCapability)) fail("review cleanup marker mismatch");
  rmSync(prepared.review.root, { recursive: true, force: false });
  return !existsSync(prepared.review.root);
}

export function validateDispatchState(state, preparedRecord, controlRoot, expectedProtectedRoots) {
  exactKeys(state, ["schema", "status", "dispatchId", "preparedSha256", "controlRoot", "reviewRoot", "cleanupCapability", "protectedRoots"], "dispatch state");
  if (state.schema !== "pipeline.codex-critic-dispatch-state.v1" || state.status !== "pending") fail("dispatch state is not pending");
  if (state.dispatchId !== preparedRecord.value.dispatchId || state.preparedSha256 !== preparedRecord.sha256) fail("dispatch state binding mismatch");
  if (realpathSync(state.controlRoot) !== controlRoot || !isAbsolute(state.reviewRoot) || !SHA256.test(state.cleanupCapability)) fail("dispatch state control binding invalid");
  if (JSON.stringify(state.protectedRoots) !== JSON.stringify(expectedProtectedRoots)) fail("dispatch protected-root identity mismatch");
}

export function completeReceiptTransaction({
  controlRoot,
  consumePath,
  completePath,
  pendingPath,
  receiptPath,
  receipt,
  prepared,
  dispatchState,
  cleanup,
}) {
  const receiptSha256 = sha256(canonicalJson(receipt));
  const marker = {
    schema: "pipeline.codex-critic-dispatch-finalizing.v1",
    dispatchId: prepared.dispatchId,
    preparedSha256: dispatchState.preparedSha256,
    receiptRelativePath: relative(controlRoot, receiptPath).split(sep).join("/"),
    receiptSha256,
    cleanupRequested: cleanup === true,
  };
  stageExactFile(pendingPath, receipt);
  stageExactFile(consumePath, marker);
  linkSync(pendingPath, receiptPath);
  chmodSync(receiptPath, 0o600);
  fsyncDirectory(dirname(receiptPath));
  if (existsSync(pendingPath)) unlinkSync(pendingPath);
  fsyncDirectory(dirname(pendingPath));
  atomicWriteExclusive(completePath, {
    schema: "pipeline.codex-critic-dispatch-consumed.v1",
    dispatchId: prepared.dispatchId,
    preparedSha256: dispatchState.preparedSha256,
    receiptSha256,
    cleanupRequested: cleanup === true,
  });
  let cleanupComplete = false;
  if (cleanup) {
    try { cleanupComplete = existsSync(prepared.review.root) ? cleanupReviewRoot(prepared, dispatchState) : true; } catch { cleanupComplete = false; }
  }
  return { receiptSha256, cleanupComplete };
}

export function recoverReceiptTransaction({ controlRoot, consumePath, completePath, pendingPath, receiptPath, prepared, dispatchState, cleanup }) {
  if (existsSync(completePath)) fail("dispatch was already consumed");
  if (!existsSync(consumePath)) return null;
  const marker = readJsonBounded(consumePath).value;
  exactKeys(marker, ["schema", "dispatchId", "preparedSha256", "receiptRelativePath", "receiptSha256", "cleanupRequested"], "receipt transaction marker");
  if (marker.schema !== "pipeline.codex-critic-dispatch-finalizing.v1" || marker.dispatchId !== prepared.dispatchId
    || marker.preparedSha256 !== dispatchState.preparedSha256
    || marker.receiptRelativePath !== relative(controlRoot, receiptPath).split(sep).join("/")
    || marker.cleanupRequested !== (cleanup === true) || !SHA256.test(marker.receiptSha256)) fail("receipt recovery binding mismatch");
  if (!existsSync(receiptPath)) {
    if (!existsSync(pendingPath) || sha256(readFileSync(pendingPath)) !== marker.receiptSha256) fail("receipt recovery payload is missing or invalid");
    linkSync(pendingPath, receiptPath);
    chmodSync(receiptPath, 0o600);
  }
  if (sha256(readFileSync(receiptPath)) !== marker.receiptSha256) fail("receipt recovery target differs");
  const recoveredReceipt = readJsonBounded(receiptPath).value;
  fsyncDirectory(dirname(receiptPath));
  if (existsSync(pendingPath)) unlinkSync(pendingPath);
  fsyncDirectory(dirname(pendingPath));
  atomicWriteExclusive(completePath, {
    schema: "pipeline.codex-critic-dispatch-consumed.v1",
    dispatchId: prepared.dispatchId,
    preparedSha256: dispatchState.preparedSha256,
    receiptSha256: marker.receiptSha256,
    cleanupRequested: cleanup === true,
  });
  let cleanupComplete = false;
  if (cleanup) {
    try { cleanupComplete = existsSync(prepared.review.root) ? cleanupReviewRoot(prepared, dispatchState) : true; } catch { cleanupComplete = false; }
  }
  return { ok: true, receiptPath, receiptSha256: marker.receiptSha256, reviewPass: recoveredReceipt.reviewPass, recovered: true, cleanupComplete };
}
