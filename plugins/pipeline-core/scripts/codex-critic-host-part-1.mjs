// SPDX-License-Identifier: SUL-1.0
// Guard module "codex-critic-host-part-1" (layer 0), split out of codex-critic-host.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { assessWindowsPrivatePath } from "../lib/windows-private-state.mjs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateAgainstSchema } from "../lib/schema-lite.mjs";
import { validateTaskAuthority } from "../lib/ai-assisted-hardening.mjs";
import { loadManifest } from "../lib/manifest.mjs";
import { deriveCriticPacketGovernance } from "../lib/critic-packet-governance.mjs";
import { admitReviewAttempt } from "../lib/review-economy.mjs";
import { GIT_NULL_DEVICE } from "../lib/git-null-device.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

export const DEFAULT_PIPELINE_ROOT = resolve(HERE, "..", "..", "..");

const REQUEST_SCHEMA_PATH = join(HERE, "codex-critic-dispatch.schema.json");

export const RECEIPT_SCHEMA_PATH = join(HERE, "codex-critic-receipt.schema.json");

export const HOST_RETURN_SCHEMA_PATH = join(HERE, "codex-critic-host-return.schema.json");

export const VERDICT_SCHEMA_PATH = join(HERE, "critic-verdict.schema.json");

const VERDICT_SCHEMA_REPO_PATH = "plugins/pipeline-core/scripts/critic-verdict.schema.json";

const EXECUTION_BINDING_PATHS = Object.freeze([
  "plugins/pipeline-core/config/routing-authority.json",
  "plugins/pipeline-core/config/runner-mappings.json",
  "plugins/pipeline-core/config/runner-profiles-v3.json",
  "plugins/pipeline-core/lib/routing-projection.mjs",
  "plugins/pipeline-core/lib/critic-route-v3.mjs",
  "plugins/pipeline-core/lib/runner-profiles-v3.mjs",
  "plugins/pipeline-core/lib/human-role-labels.mjs",
  "plugins/pipeline-core/lib/review-economy.mjs",
  "plugins/pipeline-core/lib/schema-lite.mjs",
  "plugins/pipeline-core/lib/yaml-lite.mjs",
  "plugins/pipeline-core/lib/manifest.mjs",
  "plugins/pipeline-core/lib/critic-packet-governance.mjs",
  "plugins/pipeline-core/scripts/codex-critic-dispatch.schema.json",
  "plugins/pipeline-core/scripts/pipeline-user-v3.schema.json",
  "plugins/pipeline-core/scripts/codex-critic-host-return.schema.json",
  "plugins/pipeline-core/scripts/codex-critic-host.mjs",
  "plugins/pipeline-core/scripts/codex-critic-receipt.schema.json",
  VERDICT_SCHEMA_REPO_PATH,
]);

const ROLE_CONTRACT_PATH = "roles/critic.md";

const PROMPT_CONTRACT_PATH = "templates/prompts/critic-review.md";

export const DIFF_REFERENCE_PATH = "evidence/codex-critic-commit-set.json";

const MAX_JSON_BYTES = 256 * 1024;

export const MAX_INVENTORY_FILES = 100_000;

export const MAX_INVENTORY_BYTES = 2 * 1024 * 1024 * 1024;

const MAX_REVIEW_COMMITS = 256;

export const SHA40 = /^[0-9a-f]{40}$/;

export const SHA256 = /^[0-9a-f]{64}$/;

export const SAFE_ID = /^[a-z0-9][a-z0-9._-]{2,79}$/;

const SELECTED_PREPARATION_CODES = new Set([
  "RDP-ROOT", "RDP-PACKET-SHAPE", "RDP-DISPATCH-ID", "RDP-TRANSPORT", "RDP-ROLE", "RDP-PROMPT",
  "RDP-CANDIDATE-SHAPE", "RDP-CANDIDATE-COMMIT", "RDP-CANDIDATE-TREE", "RDP-REQUIRED-PATHS",
  "RDP-REQUIRED-DIGESTS", "RDP-REQUIRED-PATH", "RDP-REQUIRED-BLOB", "RDP-REQUIRED-PATH-DRIFT",
  "RDP-RESULT-PATH", "RDP-RESULT-DESTINATION", "RDP-RESULT-ROOT", "RDP-RESULT-ALIASES-INPUT",
  "RDP-ROUTE", "RDP-ROUTE-CANDIDATE", "RDP-ROUTE-DRIFT", "RDP-INPUT",
]);

export class SelectedCriticDispatchPreflightError extends Error {
  constructor(preparation) {
    super(`selected Critic role dispatch rejected${preparation?.code ? `: ${preparation.code}` : ""}`);
    this.preparation = preparation;
  }
}

export function classifySelectedPreLaunchFailure(error) {
  if (!(error instanceof SelectedCriticDispatchPreflightError)) return null;
  const code = error.preparation?.code;
  return SELECTED_PREPARATION_CODES.has(code) ? code : null;
}

const CRITIC_PARENT_AUTHORITY = Object.freeze({
  operations: Object.freeze(["read"]),
  paths: Object.freeze([".claude/**", "docs/**", "evidence/**", "governance/**", "plugins/**", "policies/**", "roles/**", "specs/**", "templates/**"]),
});

export const ASSURANCE = "normal-contractual-read-only; OS isolation not asserted";

export const T1_ASSURANCE = "functional-equivalent-read-only; OS isolation not asserted";

const NORMAL_TRIGGER_ROWS = new Set(["T2", "T3", "T4", "T6"]);

export const RESIDUAL_RISKS = Object.freeze([
  "private reads are not technically excluded",
  "writes outside observed repositories are not technically excluded",
  "hidden tools and network or external effects are not technically excluded",
  "prompt-injection influence is not technically excluded",
  "provider-side model fallback is not cryptographically excluded",
  "escaped processes are not technically excluded",
  "write-then-restore activity can evade net-state fingerprints",
  "final fingerprints are sequential point-in-time snapshots and can become stale after capture",
]);

export const HOST_LIMITS = Object.freeze({
  firstEvidenceMs: 60_000,
  progressGapMs: 180_000,
  maxElapsedMs: 480_000,
  maxRecoveries: 1,
});

export function assuranceForRequest(request) {
  if (request.trigger_row === "T1") return T1_ASSURANCE;
  if (NORMAL_TRIGGER_ROWS.has(request.trigger_row)) return ASSURANCE;
  fail("request trigger row cannot select an assurance");
}

export function fail(message) {
  throw new Error(message);
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function canonicalJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function decodeUtf8Strict(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    fail("JSON input is not valid UTF-8");
  }
}

/** Lexically parse JSON once to reject duplicate object keys before JSON.parse. */
export function assertNoDuplicateJsonKeys(text) {
  let at = 0;
  const ws = () => { while (/\s/.test(text[at] ?? "")) at += 1; };
  const string = () => {
    if (text[at] !== '"') fail(`invalid JSON string at byte ${at}`);
    const start = at++;
    while (at < text.length) {
      const char = text[at++];
      if (char === "\\") {
        at += 1;
        continue;
      }
      if (char === '"') {
        try { return JSON.parse(text.slice(start, at)); } catch { fail(`invalid JSON string at byte ${start}`); }
      }
    }
    fail(`unterminated JSON string at byte ${start}`);
  };
  const value = () => {
    ws();
    if (text[at] === "{") {
      at += 1;
      ws();
      const keys = new Set();
      if (text[at] === "}") { at += 1; return; }
      while (true) {
        const key = string();
        if (keys.has(key)) fail(`duplicate JSON key: ${key}`);
        keys.add(key);
        ws();
        if (text[at++] !== ":") fail(`expected ':' at byte ${at - 1}`);
        value();
        ws();
        const delimiter = text[at++];
        if (delimiter === "}") return;
        if (delimiter !== ",") fail(`expected ',' or '}' at byte ${at - 1}`);
        ws();
      }
    }
    if (text[at] === "[") {
      at += 1;
      ws();
      if (text[at] === "]") { at += 1; return; }
      while (true) {
        value();
        ws();
        const delimiter = text[at++];
        if (delimiter === "]") return;
        if (delimiter !== ",") fail(`expected ',' or ']' at byte ${at - 1}`);
      }
    }
    if (text[at] === '"') { string(); return; }
    const rest = text.slice(at);
    const token = rest.match(/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/)?.[0];
    if (!token) fail(`invalid JSON value at byte ${at}`);
    at += token.length;
  };
  value();
  ws();
  if (at !== text.length) fail(`unexpected data after JSON at byte ${at}`);
}

export function readJsonBounded(path, maxBytes = MAX_JSON_BYTES) {
  const info = statSync(path);
  if (!info.isFile()) fail(`JSON input is not a regular file: ${path}`);
  if (info.size > maxBytes) fail(`JSON input exceeds ${maxBytes} bytes`);
  const buffer = readFileSync(path);
  const text = decodeUtf8Strict(buffer);
  assertNoDuplicateJsonKeys(text);
  let value;
  try { value = JSON.parse(text); } catch (error) { fail(`invalid JSON: ${error.message}`); }
  return { value, text, sha256: sha256(buffer), bytes: buffer.length };
}

export function loadSchema(path) {
  return readJsonBounded(path).value;
}

export function assertSchema(value, schemaPath, label) {
  const result = validateAgainstSchema(value, loadSchema(schemaPath));
  if (!result.valid) fail(`${label} schema invalid: ${result.errors.join("; ")}`);
}

export function normalizeRepoRelativePath(value, label = "path") {
  if (typeof value !== "string" || value.length === 0 || value.length > 240) fail(`${label} must be a bounded string`);
  if (/[\u0000-\u001f\u007f\\]/.test(value)) fail(`${label} contains a control character or backslash`);
  if (isAbsolute(value) || value.startsWith("/") || value.endsWith("/")) fail(`${label} must be repo-relative`);
  const parts = value.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) fail(`${label} is not normalized`);
  const lower = parts.map((part) => part.toLowerCase());
  if (lower.includes("agents.md")) fail(`${label} references excluded AGENTS.md`);
  if (lower.at(-1) === "state.md" || lower.includes("state-archive") || lower.includes("handover") || lower.includes("memory")) {
    fail(`${label} references prohibited state/history input`);
  }
  return value;
}

export function isInside(root, candidate) {
  const rel = relative(root, candidate);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function assertOutsideRoots(path, roots, label) {
  const absolute = resolve(path);
  for (const root of roots.map((entry) => resolve(entry))) {
    if (absolute === root || isInside(root, absolute)) fail(`${label} must stay outside observed repositories`);
  }
  return absolute;
}

export function assertControlRoot(path, protectedRoots) {
  const lexical = lstatSync(path);
  if (lexical.isSymbolicLink() || !lexical.isDirectory()) fail("control-dir must be a real directory");
  // POSIX mode bits express group/other exclusivity directly; native Windows has no
  // such mode semantics, so the equivalent assurance there is the shared owner-DACL
  // check.
  const posixModeViolation = process.platform !== "win32" && (lexical.mode & 0o077) !== 0;
  const windowsInsecure = process.platform === "win32" && assessWindowsPrivatePath(path).status !== "secure";
  if (posixModeViolation || windowsInsecure) fail("control-dir must not be accessible to group or other users");
  return assertOutsideRoots(realpathSync(path), protectedRoots, "control-dir");
}

export function assertSafeControlPath(path, controlRoot, label) {
  const absolute = resolve(path);
  if (!isInside(controlRoot, absolute)) fail(`${label} must be inside control-dir`);
  try {
    if (lstatSync(absolute).isSymbolicLink()) fail(`${label} must not be a symlink`);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  let cursor = dirname(absolute);
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) fail(`${label} has no existing parent`);
    cursor = parent;
  }
  const realParent = realpathSync(cursor);
  if (realParent !== controlRoot && !isInside(controlRoot, realParent)) fail(`${label} parent escapes control-dir`);
  let component = controlRoot;
  const rel = relative(controlRoot, dirname(absolute));
  if (rel !== "") {
    for (const part of rel.split(sep)) {
      component = join(component, part);
      if (existsSync(component) && lstatSync(component).isSymbolicLink()) fail(`${label} crosses a symlink`);
    }
  }
  return absolute;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    encoding: options.encoding ?? "utf8",
    env: options.env ?? process.env,
    maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
    shell: false,
  });
  if (result.error) fail(`${command} failed to start: ${result.error.message}`);
  if (result.status !== 0 && !options.allowNonzero) {
    fail(`${command} ${args.join(" ")} failed (${result.status}): ${(result.stderr ?? "").trim()}`);
  }
  return result;
}

function gitEnv() {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE,
    GIT_ATTR_NOSYSTEM: "1",
  };
}

function calibratedEnv() {
  return {
    ...gitEnv(),
    HOME: "/nonexistent/pipeline-normal-critic",
    NODE_OPTIONS: "",
    NODE_PATH: "",
    NPM_CONFIG_USERCONFIG: "/dev/null",
  };
}

export function runGit(repoRoot, args, options = {}) {
  // Every repository-scoped Git invocation is preceded by a filesystem-only
  // index check. This happens before Git can dereference a redirected index.
  regularGitIndex(repoRoot, { allowMissing: args[0] === "checkout" });
  return run("git", [
    "-c", `core.hooksPath=${GIT_NULL_DEVICE}`,
    "-c", "core.fsmonitor=false",
    "-c", "core.untrackedCache=false",
    "-c", "core.preloadIndex=false",
    "-c", "credential.helper=",
    ...args,
  ], {
    cwd: repoRoot,
    env: gitEnv(),
    allowNonzero: options.allowNonzero,
    encoding: options.encoding,
    maxBuffer: options.maxBuffer,
  });
}

export function gitText(repoRoot, args) {
  return runGit(repoRoot, args).stdout.trim();
}

export function assertGitRepository(path, label) {
  const root = realpathSync(path);
  // Git always emits --show-toplevel with "/" separators, even on native Windows
  // (Git for Windows convention), while realpathSync returns the host's own
  // separator. Canonicalize only that fixed separator convention before comparing;
  // never relax the equality check itself, and leave POSIX byte-for-byte unchanged.
  const toplevel = gitText(root, ["rev-parse", "--show-toplevel"]);
  const comparable = process.platform === "win32" ? toplevel.replaceAll("/", sep) : toplevel;
  if (comparable !== root) fail(`${label} is not a repository root`);
  return root;
}

/**
 * Read only the exact optional authorization shape emitted before the standing
 * T1 route existed.  This is compatibility metadata, never an authorization
 * input: assuranceForRequest deliberately ignores it.
 */
function validateLegacyDispatchAuthorization(authorization, candidateCommit) {
  if (authorization === undefined) return;
  if (authorization.kind !== "named-po-waiver" || authorization.authority !== "PO"
    || !SAFE_ID.test(authorization.risk_id) || !SAFE_ID.test(authorization.scope)
    || !SHA256.test(authorization.evidence_sha256)
    || authorization.candidate_commit !== candidateCommit) {
    fail("legacy normal lane authorization is invalid or stale");
  }
}

function validateLegacyReceiptAuthorization(receipt) {
  const authorization = receipt.normalLaneAuthorization;
  if (authorization === undefined) return;
  if (authorization.kind !== "named-po-waiver" || authorization.authority !== "PO"
    || !SAFE_ID.test(authorization.riskId) || !SAFE_ID.test(authorization.scope)
    || !SHA256.test(authorization.evidenceSha256)
    || authorization.candidateCommit !== receipt.candidate.commit) {
    fail("legacy receipt normal lane authorization is invalid or stale");
  }
}

export function validateCriticRequest(request) {
  assertSchema(request, REQUEST_SCHEMA_PATH, "request");
  if (!SAFE_ID.test(request.task_id)) fail("task_id is not a safe stable identifier");
  if (!SAFE_ID.test(request.project)) fail("project is not a safe stable identifier");
  for (const field of ["ruleset_sha", "review_base", "candidate_commit"]) {
    if (!SHA40.test(request[field])) fail(`${field} must be a full lowercase commit SHA`);
  }
  if (!SHA40.test(request.candidate_tree)) fail("candidate_tree must be a full lowercase tree SHA");
  validateLegacyDispatchAuthorization(request.normal_lane_authorization, request.candidate_commit);
  request.calibration_path = normalizeRepoRelativePath(request.calibration_path, "calibration_path");
  request.spec_path = normalizeRepoRelativePath(request.spec_path, "spec_path");
  if (request.guardrail_paths.length === 0) fail("guardrail_paths must not be empty");
  if (request.evidence_paths.length === 0) fail("evidence_paths must not be empty");
  for (const key of ["guardrail_paths", "evidence_paths"]) {
    request[key] = request[key].map((path, index) => normalizeRepoRelativePath(path, `${key}[${index}]`));
    if (new Set(request[key]).size !== request[key].length) fail(`${key} contains duplicates`);
  }
  const allPaths = [request.calibration_path, request.spec_path, ...request.guardrail_paths, ...request.evidence_paths];
  if (new Set(allPaths).size !== allPaths.length) fail("request reference paths must be unique");
  if (allPaths.includes(DIFF_REFERENCE_PATH)) {
    fail("request must not claim the coordinator-reserved diff reference path");
  }
  const authority = validateTaskAuthority({
    manifest: request.task_authority.manifest,
    request: request.task_authority.request,
    parentManifest: CRITIC_PARENT_AUTHORITY,
  });
  if (!authority.allowed || request.task_authority.request.operations.length !== 1 || request.task_authority.request.operations[0] !== "read") {
    fail("Critic task authority is not bounded to the host read-only parent manifest");
  }
  const requestedPaths = [...request.task_authority.request.paths].sort();
  if (JSON.stringify(requestedPaths) !== JSON.stringify([...allPaths].sort())) {
    fail("Critic task authority must bind exactly the declared reference paths");
  }
  admitCriticReview(request);
  return request;
}

/** Bind the host contract to the closed full/delta admission decision. */
function loadAcceptedPriorReceipt(controlRoot, priorReceipt, reviewBase) {
  const receiptPath = assertSafeControlPath(join(controlRoot, "accepted-critic-receipts", `${priorReceipt.id}.json`), controlRoot, "accepted prior receipt");
  const record = readJsonBounded(receiptPath);
  if (record.sha256 !== priorReceipt.sha256) fail("accepted prior receipt digest mismatch");
  assertSchema(record.value, RECEIPT_SCHEMA_PATH, "accepted prior receipt");
  validateLegacyReceiptAuthorization(record.value);
  if (record.value.dispatchId !== priorReceipt.id || record.value.reviewPass !== true
    || record.value.candidate.commit !== reviewBase) {
    fail("accepted prior receipt is not a passed receipt for the delta base");
  }
  return record;
}

export function admitCriticReview(request, bindings = {}) {
  const economy = request.review_economy;
  if (!economy || !Array.isArray(economy.changed_paths) || !Array.isArray(economy.changed_behavior_claims)
    || new Set(economy.changed_paths).size !== economy.changed_paths.length
    || new Set(economy.changed_behavior_claims).size !== economy.changed_behavior_claims.length) {
    fail("review economy has duplicate or missing declared inputs");
  }
  const admission = admitReviewAttempt({
    round: economy.round,
    correctionCommits: economy.correction_commits,
    requestedMode: economy.requested_mode,
    base: request.review_base,
    head: request.candidate_commit,
    tree: request.candidate_tree,
    changedPaths: economy.changed_paths,
    changedBehaviorClaims: economy.changed_behavior_claims,
    priorReceipt: economy.prior_receipt,
    pathInvariantMap: economy.path_invariant_map,
    pathInvariantMapSha256: economy.path_invariant_map_sha256,
    coordinatorImpactConfirmed: economy.coordinator_impact_confirmed,
    trustBoundaryChanged: economy.trust_boundary_changed,
    impactAmbiguous: economy.impact_ambiguous,
  });
  if (!admission.ok) fail(`review economy admission rejected: ${admission.code}`);
  // A later full review can be requested deliberately or selected as a safe
  // delta fallback.  Neither case may turn its correction range into an
  // unmetered range: reconcile it before the admission mode is considered.
  if (economy.round > 1 && bindings.controlRoot) {
    if (!Number.isSafeInteger(bindings.correctionCommitCount)
      || bindings.correctionCommitCount !== economy.correction_commits) {
      fail("declared correction commits do not match the exact later-review commit range");
    }
  }
  if (admission.mode === "delta" && bindings.controlRoot) {
    loadAcceptedPriorReceipt(bindings.controlRoot, economy.prior_receipt, request.review_base);
  }
  return {
    mode: admission.mode,
    admissionCode: admission.code,
    affectedInvariantIds: admission.affectedInvariantIds,
  };
}

export function resolveRegularFile(root, path, { allowUntracked = false } = {}) {
  const normalized = normalizeRepoRelativePath(path);
  const joined = resolve(root, normalized);
  if (!isInside(root, joined)) fail(`reference escapes repository: ${normalized}`);
  const lexical = lstatSync(joined);
  if (lexical.isSymbolicLink()) fail(`reference must not be a symlink: ${normalized}`);
  const real = realpathSync(joined);
  if (!isInside(root, real) || !statSync(real).isFile()) fail(`reference is not a regular in-repo file: ${normalized}`);
  if (!allowUntracked) {
    const tracked = runGit(root, ["ls-files", "--error-unmatch", "--", normalized], { allowNonzero: true });
    if (tracked.status !== 0) fail(`reference is not tracked by the candidate: ${normalized}`);
  }
  const buffer = readFileSync(real);
  return { path: normalized, sha256: sha256(buffer), bytes: buffer.length };
}

function normalizeCandidateTreePath(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 240
    || value.includes("\\") || value.startsWith("/") || value.startsWith("./") || value.endsWith("/")) {
    fail("candidate tree contains an invalid path");
  }
  const parts = value.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) fail("candidate tree contains an invalid path");
  return value;
}

/** Candidate blob OIDs are observed from the fixed candidate tree, never guessed from bytes. */
function candidateFileInventory(reviewRoot, candidateCommit) {
  const records = runGit(reviewRoot, ["ls-tree", "-r", "-z", candidateCommit], { encoding: "buffer" }).stdout
    .toString("utf8").split("\0").filter(Boolean);
  return records.map((record) => {
    const match = /^(100644|100755) blob ([0-9a-f]{40,64})\t(.+)$/.exec(record);
    if (!match) fail("candidate tree contains a non-regular or malformed file entry");
    const path = normalizeCandidateTreePath(match[3]);
    const absolute = resolve(reviewRoot, path);
    let readable = false;
    try {
      const info = lstatSync(absolute);
      if (isInside(reviewRoot, absolute) && info.isFile() && !info.isSymbolicLink()) {
        const file = openSync(absolute, "r");
        closeSync(file);
        readable = true;
      }
    } catch {
      // The pure preflight turns unreadability into a deterministic hard failure
      // only when this candidate file is required in the Critic packet.
    }
    return { path, blobOid: match[2], readable };
  });
}

function candidateChangedPaths(reviewRoot, request) {
  return runGit(reviewRoot, ["diff", "--name-only", "-z", request.review_base, request.candidate_commit], { encoding: "buffer" }).stdout
    .toString("utf8").split("\0").filter(Boolean).map(normalizeCandidateTreePath);
}

export function criticPacketGovernanceInput(reviewRoot, request) {
  const loadedManifest = loadManifest(reviewRoot);
  if (loadedManifest.status === "invalid") fail("candidate pipeline manifest is unreadable or invalid for Critic governance preflight");
  return {
    schema: "pipeline.critic-packet-governance-input.v1",
    manifest: loadedManifest.status === "absent" ? null : loadedManifest.manifest,
    candidateFiles: candidateFileInventory(reviewRoot, request.candidate_commit),
    changedPaths: candidateChangedPaths(reviewRoot, request),
  };
}

export function deriveBoundCriticGovernancePacket(reviewRoot, request) {
  return deriveCriticPacketGovernance(criticPacketGovernanceInput(reviewRoot, request));
}

export function validateCandidate(repoRoot, request) {
  const head = gitText(repoRoot, ["rev-parse", "HEAD"]);
  const tree = gitText(repoRoot, ["rev-parse", "HEAD^{tree}"]);
  if (head !== request.candidate_commit) fail("candidate_commit does not match source HEAD");
  if (tree !== request.candidate_tree) fail("candidate_tree does not match source HEAD tree");
  if (gitText(repoRoot, ["cat-file", "-t", request.review_base]) !== "commit") fail("review_base is not a commit");
  const ancestor = runGit(repoRoot, ["merge-base", "--is-ancestor", request.review_base, request.candidate_commit], { allowNonzero: true });
  if (ancestor.status !== 0) fail("review_base is not an ancestor of candidate_commit");
  if (runGit(repoRoot, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { encoding: "buffer" }).stdout.length !== 0) {
    fail("candidate source repository is not clean");
  }
}

export function assertRepositoryClean(repoRoot, label) {
  const visibility = runGit(repoRoot, ["ls-files", "-v", "-z"], { encoding: "buffer" }).stdout.toString("utf8").split("\0").filter(Boolean);
  const hidden = visibility.find((entry) => entry[0] !== "H");
  if (hidden) fail(`${label} repository contains a skip-worktree, assume-unchanged, or non-canonical index entry`);
  if (runGit(repoRoot, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { encoding: "buffer" }).stdout.length !== 0) {
    fail(`${label} repository is not clean`);
  }
}

export function executionBindings(pipelineRoot) {
  const bindings = EXECUTION_BINDING_PATHS.map((path) => {
    const executing = resolveRegularFile(DEFAULT_PIPELINE_ROOT, path);
    const pinned = resolveRegularFile(pipelineRoot, path);
    if (executing.sha256 !== pinned.sha256 || executing.bytes !== pinned.bytes) fail(`executing component differs from pinned ruleset: ${path}`);
    return { path, sha256: pinned.sha256, bytes: pinned.bytes };
  });
  return { bindings, sha256: sha256(canonicalJson(bindings)) };
}

function parseVerifyCommand(reviewRoot, calibrationPath) {
  const calibration = readJsonBounded(join(reviewRoot, calibrationPath)).value;
  const match = typeof calibration.verify === "string" && calibration.verify.match(/^node ([A-Za-z0-9._/-]+\.mjs)$/);
  if (!match) fail("calibrated verify command is not the supported node <relative.mjs> form");
  const script = normalizeRepoRelativePath(match[1], "verify script");
  resolveRegularFile(reviewRoot, script);
  return { command: calibration.verify, script };
}

export function enumerateReviewCommits(reviewRoot, base, candidate) {
  const commits = gitText(reviewRoot, ["rev-list", "--reverse", "--topo-order", `${base}..${candidate}`])
    .split("\n")
    .filter(Boolean);
  if (commits.length === 0 || commits.length > MAX_REVIEW_COMMITS) {
    fail(`review commit set must contain 1..${MAX_REVIEW_COMMITS} commits`);
  }
  if (commits.some((commit) => !SHA40.test(commit)) || new Set(commits).size !== commits.length
    || commits.at(-1) !== candidate) {
    fail("review commit set is invalid or does not terminate at the candidate");
  }
  return commits;
}

export function assertDeltaPathBinding(reviewRoot, request, reviewPlan) {
  if (reviewPlan.mode !== "delta") return;
  const actual = gitText(reviewRoot, ["diff", "--name-only", request.review_base, request.candidate_commit])
    .split("\n").filter(Boolean).sort();
  const declared = [...request.review_economy.changed_paths].sort();
  if (JSON.stringify(actual) !== JSON.stringify(declared)) {
    fail("delta changed paths do not match the bound candidate diff");
  }
}

export function reviewCommitSet(base, candidate, tree, commits) {
  return {
    schema: "pipeline.codex-critic-commit-set.v1",
    base,
    commits,
    candidateCommit: candidate,
    candidateTree: tree,
  };
}

export function validateReviewCommitSet(reviewRoot, review) {
  if (review.diffReferencePath !== DIFF_REFERENCE_PATH || !Array.isArray(review.commits)) {
    fail("prepared review commit-set binding is invalid");
  }
  const expectedCommits = enumerateReviewCommits(reviewRoot, review.base, review.commit);
  if (JSON.stringify(review.commits) !== JSON.stringify(expectedCommits)) fail("prepared review commit set drift");
  const record = readJsonBounded(join(reviewRoot, review.diffReferencePath)).value;
  exactKeys(record, ["schema", "base", "commits", "candidateCommit", "candidateTree"], "review commit-set reference");
  if (JSON.stringify(record) !== JSON.stringify(reviewCommitSet(review.base, review.commit, review.tree, expectedCommits))) {
    fail("review commit-set reference drift");
  }
  return expectedCommits;
}

export function assertDisposableCheckout(reviewRoot, commit, allowedGenerated = []) {
  if (gitText(reviewRoot, ["rev-parse", "HEAD"]) !== commit) fail("disposable checkout HEAD mismatch");
  if (gitText(reviewRoot, ["remote"]) !== "") fail("disposable checkout retains a remote");
  const alternates = join(reviewRoot, ".git", "objects", "info", "alternates");
  if (existsSync(alternates)) fail("disposable checkout uses Git alternates");
  if (existsSync(join(reviewRoot, ".gitmodules"))) fail("submodules are forbidden in the disposable checkout");
  const tracked = runGit(reviewRoot, ["ls-files", "-s", "-z"], { encoding: "buffer" }).stdout.toString("utf8");
  if (tracked.split("\0").some((line) => line.startsWith("120000 "))) fail("tracked symlinks are forbidden in the disposable checkout");
  if (runGit(reviewRoot, ["diff", "--quiet"], { allowNonzero: true }).status !== 0
    || runGit(reviewRoot, ["diff", "--cached", "--quiet"], { allowNonzero: true }).status !== 0) {
    fail("disposable checkout is not clean");
  }
  const allowed = new Set(allowedGenerated);
  const untracked = runGit(reviewRoot, ["ls-files", "--others", "--exclude-standard", "-z"], { encoding: "buffer" }).stdout.toString("utf8").split("\0").filter(Boolean);
  const ignored = runGit(reviewRoot, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"], { encoding: "buffer" }).stdout.toString("utf8").split("\0").filter(Boolean);
  for (const path of [...untracked, ...ignored]) {
    if (!allowed.has(path)) fail(`disposable checkout contains undeclared generated content: ${path}`);
  }
  for (const path of allowed) resolveRegularFile(reviewRoot, path, { allowUntracked: true });
}

export function createDisposableCheckout(sourceRoot, reviewDir, commit, dispatchId, cleanupCapability) {
  if (existsSync(reviewDir)) fail("review-dir already exists");
  mkdirSync(dirname(reviewDir), { recursive: true });
  run("git", ["clone", "--quiet", "--no-hardlinks", "--no-local", "--no-checkout", "--single-branch", sourceRoot, reviewDir], {
    env: gitEnv(),
  });
  runGit(reviewDir, ["checkout", "--quiet", "--detach", commit]);
  runGit(reviewDir, ["remote", "remove", "origin"]);
  runGit(reviewDir, ["config", "--local", "core.hooksPath", GIT_NULL_DEVICE]);
  assertDisposableCheckout(reviewDir, commit);
  const marker = join(reviewDir, ".git", "pipeline-codex-review.json");
  writeFileSync(marker, canonicalJson({
    schema: "pipeline.codex-review-marker.v1",
    dispatchId,
    cleanupCapabilitySha256: sha256(cleanupCapability),
  }), { flag: "wx", mode: 0o600 });
  return reviewDir;
}

export function runCalibratedVerify(reviewRoot, calibrationPath, { mode = "critic", base = null } = {}) {
  const verify = parseVerifyCommand(reviewRoot, calibrationPath);
  const argumentsForVerify = [join(reviewRoot, verify.script), "--mode", mode, ...(base === null ? [] : ["--base", base])];
  const result = run(process.execPath, argumentsForVerify, {
    cwd: reviewRoot,
    env: calibratedEnv(),
    maxBuffer: 64 * 1024 * 1024,
    allowNonzero: true,
  });
  if (result.status !== 0) fail(`calibrated verify failed with exit ${result.status}`);
  return {
    command: `${verify.command} --mode ${mode}${base === null ? "" : ` --base ${base}`}`,
    stdoutSha256: sha256(result.stdout ?? ""),
    stderrSha256: sha256(result.stderr ?? ""),
    stdoutBytes: Buffer.byteLength(result.stdout ?? "", "utf8"),
    stderrBytes: Buffer.byteLength(result.stderr ?? "", "utf8"),
    completedTestSteps: 1,
  };
}

export function validateVerifyEvidence(verify) {
  exactKeys(verify, ["command", "stdoutSha256", "stderrSha256", "stdoutBytes", "stderrBytes", "completedTestSteps"], "calibrated verify evidence");
  if (typeof verify.command !== "string" || verify.command.length < 1 || verify.command.length > 512
    || !SHA256.test(verify.stdoutSha256) || !SHA256.test(verify.stderrSha256)
    || !Number.isSafeInteger(verify.stdoutBytes) || verify.stdoutBytes < 0
    || !Number.isSafeInteger(verify.stderrBytes) || verify.stderrBytes < 0
    || !Number.isSafeInteger(verify.completedTestSteps) || verify.completedTestSteps < 1) {
    fail("calibrated verify evidence is invalid");
  }
}

export function artifactBindings(reviewRoot, pipelineRoot, request, governancePacket) {
  const result = [
    { source: "review", kind: "calibration", ...resolveRegularFile(reviewRoot, request.calibration_path) },
    { source: "review", kind: "spec", ...resolveRegularFile(reviewRoot, request.spec_path) },
    { source: "review", kind: "diff", ...resolveRegularFile(reviewRoot, DIFF_REFERENCE_PATH, { allowUntracked: true }) },
    ...request.guardrail_paths.map((path) => ({ source: "review", kind: "guardrail", ...resolveRegularFile(reviewRoot, path) })),
    ...request.evidence_paths.map((path) => ({ source: "review", kind: "evidence", ...resolveRegularFile(reviewRoot, path, { allowUntracked: true }) })),
    ...governancePacket.required.map(({ path }) => ({ source: "review", kind: "governance", ...resolveRegularFile(reviewRoot, path) })),
    { source: "ruleset", kind: "role-contract", ...resolveRegularFile(pipelineRoot, ROLE_CONTRACT_PATH) },
    { source: "ruleset", kind: "prompt-contract", ...resolveRegularFile(pipelineRoot, PROMPT_CONTRACT_PATH) },
    { source: "ruleset", kind: "verdict-schema", ...resolveRegularFile(pipelineRoot, VERDICT_SCHEMA_REPO_PATH) },
    { source: "ruleset", kind: "host-return-schema", ...resolveRegularFile(pipelineRoot, "plugins/pipeline-core/scripts/codex-critic-host-return.schema.json") },
  ];
  const identities = result.map(({ source, kind, path }) => `${source}:${kind}:${path}`);
  if (new Set(identities).size !== identities.length) fail("reference set contains duplicate kind/path bindings");
  return result;
}

export function inventoryPaths(repoRoot, args, label) {
  const output = runGit(repoRoot, args, { encoding: "buffer", maxBuffer: 512 * 1024 * 1024 }).stdout;
  const paths = output.toString("utf8").split("\0").filter(Boolean).sort();
  if (paths.length > MAX_INVENTORY_FILES) fail(`${label} inventory exceeds ${MAX_INVENTORY_FILES} files`);
  let bytes = 0;
  const entries = paths.map((path) => {
    const normalized = normalizeRepoRelativePath(path, `${label} inventory path`);
    const absolute = resolve(repoRoot, normalized);
    if (!isInside(repoRoot, absolute)) fail(`${label} inventory escapes repository`);
    const info = lstatSync(absolute);
    if (info.isSymbolicLink()) {
      const target = Buffer.from(readlinkSync(absolute), "utf8");
      bytes += target.length;
      return { path: normalized, type: "symlink", bytes: target.length, sha256: sha256(target) };
    }
    if (!info.isFile()) return { path: normalized, type: "special", bytes: 0, sha256: sha256(String(info.mode)) };
    const content = readFileSync(absolute);
    bytes += content.length;
    if (bytes > MAX_INVENTORY_BYTES) fail(`${label} inventory exceeds ${MAX_INVENTORY_BYTES} bytes`);
    return { path: normalized, type: "file", bytes: content.length, sha256: sha256(content) };
  });
  return { count: entries.length, bytes, sha256: sha256(canonicalJson(entries)) };
}

export function worktreeDirectoryInventory(repoRoot) {
  const entries = [];
  const walk = (directory, prefix = "") => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (prefix === "" && entry.name === ".git") continue;
      // The excluded instruction file is never opened or fingerprinted. A
      // directory with this reserved name is a distinct persistent-write
      // surface: reject it from Dirent metadata without entering or opening it.
      if (entry.name.toLowerCase() === "agents.md") {
        if (entry.isDirectory() && !entry.isSymbolicLink()) fail("worktree contains reserved AGENTS.md directory");
        continue;
      }
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const absolute = join(directory, entry.name);
      const info = lstatSync(absolute);
      if (info.isDirectory() && !info.isSymbolicLink()) {
        entries.push({ path, type: "directory", mode: info.mode & 0o777 });
        walk(absolute, path);
      }
      if (entries.length > MAX_INVENTORY_FILES) fail("worktree directory inventory exceeds its bound");
    }
  };
  walk(repoRoot);
  return { count: entries.length, sha256: sha256(canonicalJson(entries)) };
}

export function regularGitIndex(repoRoot, { allowMissing = false } = {}) {
  const dotGit = join(repoRoot, ".git");
  const dotGitInfo = lstatSync(dotGit);
  if (dotGitInfo.isSymbolicLink()) fail(".git must not be a symlink");
  let gitDir;
  if (dotGitInfo.isDirectory()) {
    gitDir = realpathSync(dotGit);
  } else if (dotGitInfo.isFile()) {
    const pointer = readFileSync(dotGit, "utf8");
    const match = /^gitdir: ([^\r\n]+)\r?\n?$/.exec(pointer);
    if (!match) fail(".git file is not a strict gitdir pointer");
    gitDir = realpathSync(isAbsolute(match[1]) ? match[1] : resolve(repoRoot, match[1]));
  } else {
    fail(".git must be a directory or gitdir file");
  }
  const path = join(gitDir, "index");
  let info;
  try {
    info = lstatSync(path);
  } catch (error) {
    if (allowMissing && error.code === "ENOENT") return { gitDir, path, info: null };
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink()) fail("Git index must be a regular non-symlink file");
  return { gitDir, path, info };
}

export function exactKeys(value, keys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label} must be an object`);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) fail(`${label} has missing or unknown fields`);
}
