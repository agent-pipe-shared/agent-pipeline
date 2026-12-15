// SPDX-License-Identifier: SUL-1.0
// Guard module "close-coordinator-support" (layer 0), split out of close-coordinator.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { verifyAuditBundleSync } from "../lib/audit-bundle.mjs";
import { spawnSyncClosed } from "../lib/sync-process.mjs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { argumentFindings, argumentRefusalReason, argvProblems, flagValues } from "../lib/argument-findings.mjs";
import { resolveTrustedSystemExecutable } from "../lib/trusted-tool-resolution.mjs";
import { CORE_BASELINE_PACK_ID, resolveNamedOrganizationPolicyPack } from "../lib/organization-policy.mjs";
import { physicalAuditPath, validateFeatureCloseAuditReceipt } from "../lib/feature-close-audit-receipt.mjs";
import { readCriticVerifyLifecycle } from "../lib/critic-verify-lifecycle.mjs";
import { resolvePublicationReviewRequirement } from "../lib/publication-review-requirement.mjs";
import { isTerminalOutcome } from "../lib/dispatch-record.mjs";
import { collectAuditIndex, readAuditIndexEvidence, writeAuditIndexEvidence } from "./audit-index.mjs";
import { criticAddendumBindingFinding, walkDispatchRecords } from "./check-critic-skip-coverage.mjs";
import { CRITIC_DISPOSITION_ADDENDUM_SCHEMA, criticDispositionAddendumPath } from "../lib/critic-disposition-addendum.mjs";
import { CRITIC_EVIDENCE_SCHEMA } from "../lib/critic-skip-decision.mjs";
import { preferOwnRangeCover } from "../lib/review-admission-read.mjs";
import { writeCriticDispositionAddendumObject } from "./dispatch-record-write.mjs";
import { canonicalJson as criticPacketCanonicalJson, readConsumedCandidateReceipt } from "../lib/critic-packet-preflight-read.mjs";
import { criticDispositionOf, findCriticAcknowledgement } from "../lib/critic-acknowledgement.mjs";
import { acceptedCriticDisposition } from "../lib/close-acceptance-record.mjs";
import { sameCriticDisposition } from "../lib/close-critic-disposition.mjs";
import { criticFallbackAckAtClose } from "../lib/design-approval-binding.mjs";
import { CRITIC_PO_EXCEPTION_KIND, criticPoExceptionReportLines, requireCriticPoException } from "../lib/critic-po-exception.mjs";
import { readPrivateApprovals } from "../lib/critical-action-authorization.mjs";
import { describeCriticStopNote, readCriticStopNote } from "../lib/critic-source-return.mjs";
import { assertPrivateRegularFile, ensurePrivateDirectory, writePrivateJsonAtomic } from "../lib/private-boundary.mjs";
import { assessWindowsPrivatePath } from "../lib/windows-private-state.mjs";
import { buildCleanupReceipt, closeCleanupStopText } from "../lib/close-cleanup-receipt.mjs";
import { planOrphanDescriptorArchive } from "../lib/session-cleanup-recovery.mjs";
import { PUSH_THREAT_MODEL_FILE } from "../lib/close-chain-guide.mjs";
import { buildAuditIndex, closeQualityReadback } from "../lib/close-quality-readback.mjs";
import { loadMapBundle } from "./module-inventory.mjs";
import { inspectAdrDraftBindings } from "../lib/architecture-effective-decisions.mjs";
import { pushApprovalActive } from "../lib/push-threat-model-gate.mjs";
import { listActiveSessionDescriptors, inspectSessionOwnerRuntime } from "../lib/worktree-lifecycle.mjs";
import { retireFinishedContinuityOwnerRouteDescriptors } from "../lib/onboarding-continuity.mjs";
import { invokingRunnerFromEnv, resolveOwnSessionDescriptor } from "../lib/own-session-descriptor.mjs";
import { GIT_NULL_DEVICE } from "../lib/git-null-device.mjs";
import { LEGACY_STATE, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "../lib/project-authority.mjs";
import { coordinatorCompletion, coordinatorNextPhases, createCloseCoordinator, lifecycleDigest, publicationClosePaths, readCloseCoordinator, storeCloseCoordinator } from "./publication-close-journal.mjs";

const SCRIPT = fileURLToPath(new URL("./close-coordinator.mjs", import.meta.url));

const STATE_WRITER = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));

export const SHA256 = /^[0-9a-f]{64}$/u;

const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

export const ID = /^[A-Za-z0-9._-]{1,100}$/u;

export const CLOSE_INTENTS = new Set(["durable-stop", "runtime-transfer"]);

export const ARCHITECTURE_IMPACTS = new Set([
  "architecture-conforms",
  "architecture-decision-added",
  "architecture-decision-superseded",
  "architecture-summary-updated",
  "no-architecture-impact",
]);

const SAFE_RELATIVE = /^(?!\/)(?!.*(?:^|\/)\.\.?($|\/))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;

export const CLI_HELP = [
  "Usage: close-coordinator.mjs next <phase>",
  "       close-coordinator.mjs inspect --root <repository-root> --lifecycle <id>",
  "       close-coordinator.mjs plan-start --root <repository-root> --lifecycle <id> --actor <name> --close-intent <durable-stop|runtime-transfer>",
  "       close-coordinator.mjs apply-start <plan-start arguments> --plan-sha256 <sha256> --activate",
  "       close-coordinator.mjs plan-transition --root <repository-root> --lifecycle <id> --actor <name> --phase <phase> [phase evidence options]",
  "       close-coordinator.mjs apply-transition <plan-transition arguments> --plan-sha256 <sha256> --activate",
  "       close-coordinator.mjs write-cleanup-receipt --root <repository-root> --lifecycle <id>",
  "       close-coordinator.mjs drive --root <repository-root> --lifecycle <id> --actor <name> [--phase <phase>] [transition inputs] [--apply | --dry-run]",
  "       close-coordinator.mjs audit-index --root <repository-root> --lifecycle <id>",
  "       close-coordinator.mjs --help",
  "",
  "Plans, applies, and inspects the durable feature-close coordinator lifecycle.",
  "drive is the helper over the plan/apply pairs: it names the phase, the missing inputs and the remaining chain, plans one step (read-only), and with --apply",
  "applies exactly that step. It writes the cleanup receipt itself and stops before every human-gate phase; it replaces none of the commands above.",
  "drive prints a read-only qualityReadback (security scan, ADR decision, fitness run, Critic report file, handover freshness); audit-index prints one read-only JSON index of the change with sha256 per existing file.",
].join("\n");

export const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};

export const sha256 = (value) => createHash("sha256").update(value).digest("hex");

export const planDigest = (value) => sha256(canonical(value));

export function emit(value, code = 0) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
  process.exitCode = code;
}

export function fail(code, message, { criticAddenda } = {}) {
  const error = new Error(message);
  error.code = code;
  if (criticAddenda !== undefined) error.criticAddenda = criticAddenda;
  throw error;
}

export function exactArgs(argv, valueNames, booleanNames = new Set()) {
  const values = {}; const booleans = {};
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index];
    if (typeof raw !== "string" || !raw.startsWith("--")) return null;
    const name = raw.slice(2);
    if (booleanNames.has(name)) {
      if (Object.hasOwn(booleans, name)) return null;
      booleans[name] = true;
      continue;
    }
    if (!valueNames.has(name) || Object.hasOwn(values, name)) return null;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) return null;
    values[name] = value;
    index += 1;
  }
  return { values, booleans };
}

/** C71-P (W-T10, AC-264): the usage line of ONE subcommand (read from CLI_HELP; else built from its flag rows), never the whole help. */
export function closeUsage(command, rows = []) {
  const line = CLI_HELP.split("\n").map((text) => text.replace(/^(?:Usage: |\s+)/u, "")).find((text) => text.startsWith(`close-coordinator.mjs ${command} `));
  return line ?? `close-coordinator.mjs ${command} ${rows.map(({ flag, form = "" }) => `${flag} ${form}`.trim()).join(" ")}`;
}

/** exactArgs plus ONE refusal that names every missing or invalid flag (rows: lib/argument-findings.mjs) with the usage line of `command`; same code, same exit, nothing run before it. */
export function checkedArgs(command, argv, valueNames, booleanNames, rows, code = "CLOSE-ARGS") {
  const parsed = exactArgs(argv, valueNames, booleanNames);
  const findings = [...(parsed === null ? argvProblems(argv, [...valueNames].map((name) => `--${name}`), [...booleanNames].map((name) => `--${name}`)) : []), ...argumentFindings(rows, parsed?.values ?? flagValues(argv))];
  if (findings.length > 0 || parsed === null) fail(code, argumentRefusalReason(findings.length > 0 ? findings : [`${command} arguments invalid`], closeUsage(command, rows)));
  return parsed;
}

export function physicalRoot(input) {
  const root = resolve(input);
  const info = lstatSync(root);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(root) !== root) fail("CLOSE-ROOT", "root must be one physical directory");
  return root;
}

function safeFile(root, path, label) {
  if (typeof path !== "string" || !SAFE_RELATIVE.test(path)) fail("CLOSE-PATH", `${label} path is unsafe`);
  const absolute = resolve(root, path);
  const rel = relative(root, absolute);
  if (rel === "" || rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) fail("CLOSE-PATH", `${label} escaped root`);
  let cursor = root;
  for (const component of path.split("/")) {
    cursor = join(cursor, component);
    let info;
    try { info = lstatSync(cursor); }
    catch (error) {
      if (error?.code === "ENOENT") fail("CLOSE-PATH-MISSING", `${label} does not exist at ${path}; write it there, or pass the path where it is`);
      throw error;
    }
    if (info.isSymbolicLink()) fail("CLOSE-PATH", `${label} contains a symbolic link`);
  }
  const info = lstatSync(absolute);
  if (!info.isFile() || info.isSymbolicLink()) fail("CLOSE-PATH", `${label} is not a regular file`);
  return { path, absolute, bytes: readFileSync(absolute), sha256: sha256(readFileSync(absolute)) };
}

export function readJsonFile(root, path, label) {
  const file = safeFile(root, path, label);
  let value;
  try { value = JSON.parse(file.bytes); } catch { fail("CLOSE-JSON", `${label} is not valid JSON`); }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("CLOSE-JSON", `${label} is not one JSON object`);
  return { ...file, value };
}

export function stateSnapshot(root) {
  const authority = resolveProjectAuthorityPaths({ rootDir: root });
  const statePath = authority.status === "ready"
    ? authority.state
    : (existsSync(join(root, NEUTRAL_STATE)) ? NEUTRAL_STATE : LEGACY_STATE);
  const file = readJsonFile(root, statePath, "Pipeline State");
  if (file.value.schema !== "pipeline.state.v0") fail("CLOSE-STATE", "Pipeline State schema is invalid");
  return { ...file, state: file.value };
}

function gitExecutable() {
  const resolved = resolveTrustedSystemExecutable("git");
  if (!resolved.ok) fail("CLOSE-GIT", `trusted Git is unavailable (${resolved.status})`);
  return resolved.path;
}

const HOST_ROUTE_CODES = new Set(["EPERM", "EACCES"]);

export function git(root, args, { accept = [0], spawn = spawnSyncClosed } = {}) {
  const executable = gitExecutable();
  const result = spawn(executable, args, {
    cwd: root,
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    timeout: 10_000,
    maxBuffer: 1024 * 1024,
    env: {
      PATH: dirname(executable),
      LANG: "C",
      LC_ALL: "C",
      GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE,
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
  if (result.error || !accept.includes(result.status)) {
    const code = result.error?.code;
    const hint = HOST_ROUTE_CODES.has(code) ? ` (${code}: sandbox refused git spawn; retry from the host boundary outside the sandbox)` : "";
    fail("CLOSE-GIT", `git ${args[0]} failed${hint}`);
  }
  return String(result.stdout ?? "").trim();
}

/**
 * C72b C1 (B28): the raw request files the PO signed, as the audit bundle's `approvalRequestPaths`: the design approval request the State names (its one fixed scratch name) and the push request of this
 * repository (`scratch/critical-push-request-<fingerprint>.json`). Only regular files that exist; nothing is read here and no symlink is followed.
 */
const DESIGN_REQUEST_PATH = /^scratch\/design-approval-request-[a-f0-9]{64}\.json$/u;
const PUSH_REQUEST_NAME = /^critical-push-request-[a-f0-9]{8,64}\.json$/u;
export function approvalRequestPathsOf(root, state) {
  const regular = (path) => { try { return lstatSync(resolve(root, path)).isFile(); } catch { return false; } };
  const found = [];
  const design = state?.planPresentation?.designApprovalRequestPath;
  if (typeof design === "string" && DESIGN_REQUEST_PATH.test(design) && regular(design)) found.push({ kind: "design", path: design });
  let names = [];
  try { names = readdirSync(resolve(root, "scratch")).filter((name) => PUSH_REQUEST_NAME.test(name)).sort().slice(0, 3); } catch { names = []; }
  for (const name of names) if (regular(`scratch/${name}`)) found.push({ kind: "push", path: `scratch/${name}` });
  return found;
}

function freshGit(args, cwd, label) {
  const executable = gitExecutable();
  const result = spawnSyncClosed(executable, args, {
    cwd,
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 120_000,
    maxBuffer: 1024 * 1024,
    env: {
      PATH: dirname(executable),
      LANG: "C",
      LC_ALL: "C",
      GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE,
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
  if (result.error || result.status !== 0) {
    const code = result.error?.code;
    const hint = HOST_ROUTE_CODES.has(code) ? ` (${code}: sandbox refused git spawn; retry from the host boundary outside the sandbox)` : "";
    fail("CLOSE-AUDIT-FRESH-CLONE", `the fresh clone that verifies the audit bundle could not be made (git ${label} failed${hint}); the bundle was not verified outside the working tree`);
  }
}

/**
 * C72b C1 (B28): the bundle verified outside the working tree it was built in. A shared, sparse clone of the repository (the bundle directory only) is checked out at `commit` under the private
 * state of the Git common directory, `verifyAuditBundleSync` reads the bundle there, and the clone is removed again. A bundle the commit does not hold (ignored, never staged, changed by a
 * checkout filter) is the typed CLOSE-AUDIT-FRESH-CHECKOUT naming the findings; a clone that cannot be made is CLOSE-AUDIT-FRESH-CLONE. Never writes into the repository.
 */
export function verifyBundleInFreshClone({ root, common, commit, bundleDir, verify = verifyAuditBundleSync } = {}) {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(commit ?? "") || !/^audit-bundles\/[a-z][a-z0-9-]{2,63}\/(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(bundleDir ?? "")) fail("CLOSE-AUDIT-FRESH-CLONE", "the fresh clone check needs the bundled commit and the bundle directory audit-bundles/<feature>/<commit>");
  const parent = join(common, "agent-pipeline", "fresh-clone-verify");
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const work = mkdtempSync(join(parent, "v-"));
  const clone = join(work, "clone");
  try {
    freshGit(["clone", "--shared", "--no-checkout", "--quiet", root, clone], work, "clone");
    freshGit(["-C", clone, "sparse-checkout", "set", "--no-cone", `/${bundleDir}/`], work, "sparse-checkout");
    freshGit(["-C", clone, "checkout", "--quiet", "--detach", commit], work, "checkout");
    const verified = verify({ bundleRoot: join(clone, bundleDir) });
    if (verified.status !== "verified") fail("CLOSE-AUDIT-FRESH-CHECKOUT", `the audit bundle ${bundleDir} does not verify in a fresh clone of ${commit.slice(0, 12)}: ${[...(verified.findings ?? [])].slice(0, 8).join(", ")}. The commit does not hold the bundle as built (ignored, not staged, or changed by a checkout filter): stage the whole bundle directory in the close commit, then plan again.`);
    return { status: "verified", findings: [] };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

export function gitCommonDir(root) {
  const observed = git(root, ["rev-parse", "--git-common-dir"]);
  const common = realpathSync(resolve(root, observed));
  const info = lstatSync(common);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("CLOSE-GIT", "Git common directory is unsafe");
  return common;
}

export function gitCandidate(root) {
  const oid = git(root, ["rev-parse", "HEAD"]);
  const tree = git(root, ["rev-parse", "HEAD^{tree}"]);
  if (!OID.test(oid) || !OID.test(tree)) fail("CLOSE-GIT", "candidate OID/tree are invalid");
  const status = git(root, ["status", "--porcelain=v1", "--untracked-files=all"]);
  if (status !== "") fail("CLOSE-CANDIDATE-DRIFT", "tracked or untracked worktree drift blocks candidate freeze/readback");
  return { oid, tree };
}

export function activeFeature(state) {
  const value = state.activeFeature;
  if (!value || typeof value !== "object" || Array.isArray(value)
    || !ID.test(value.id ?? "") || typeof value.planPath !== "string"
    || typeof value.phase !== "string" || value.phase === "") {
    fail("CLOSE-FEATURE", "active feature identity is unavailable");
  }
  return { id: value.id, planPath: value.planPath, phase: value.phase };
}

export function authorityFromState(root, snapshot, { requireResult = false } = {}) {
  const feature = activeFeature(snapshot.state);
  const prd = safeFile(root, feature.planPath, "PRD/Plan");
  const approval = snapshot.state.planApproval?.poGateAuthority;
  const specPath = approval?.specPath ?? snapshot.state.continuity?.authority?.spec?.path;
  const spec = safeFile(root, specPath, "Spec");
  if (approval?.planSha256 !== prd.sha256 || approval?.specSha256 !== spec.sha256) {
    fail("CLOSE-AUTHORITY", "current PRD/Spec bytes are not the approved authority");
  }
  const resultPath = snapshot.state.continuity?.authority?.result?.path ?? null;
  const result = resultPath === null ? null : safeFile(root, resultPath, "Implementation Result");
  if (requireResult && result === null) {
    fail("CLOSE-RESULT", `feature close requires a bound Implementation Result: Continuity authority.result is null. Bind it first with the Result bootstrap: run \`node ${STATE_WRITER} continuity-result-bootstrap-plan\` in the project root ${root} (working directory or CLAUDE_PROJECT_DIR; that verb takes no --root flag), apply the action it returns and, when its completion names a feature-package-reconcile plan, apply that too; then run this feature-close-prepared transition again on the same lifecycle (plan-start is not restarted)`);
  }
  return {
    feature,
    authority: {
      implementationResultSha256: result?.sha256 ?? null,
      pipelineStateSha256: snapshot.sha256,
      planSha256: approval.planSha256,
      prdSha256: prd.sha256,
      specSha256: spec.sha256,
    },
  };
}

export function action(command, values, planSha256) {
  const argv = [
    SCRIPT, command,
    "--root", values.root,
    "--lifecycle", values.lifecycle,
    "--actor", values.actor,
  ];
  if (values.closeIntent) argv.push("--close-intent", values.closeIntent);
  if (values.phase) argv.push("--phase", values.phase);
  if (values.architectureImpact) argv.push("--architecture-impact", values.architectureImpact);
  if (values.auditRequest) argv.push("--audit-request", values.auditRequest);
  if (values.criticVerifyLifecycle) argv.push("--critic-verify-lifecycle", values.criticVerifyLifecycle);
  if (values.evidence) argv.push("--evidence", values.evidence);
  if (values.publication) argv.push("--publication", values.publication);
  if (values.continuityCloseRequest) {
    argv.push("--continuity-close-request", values.continuityCloseRequest);
  }
  if (values.authorized) argv.push("--authorized");
  argv.push("--plan-sha256", planSha256, "--activate");
  return {
    executable: process.execPath,
    argv,
    mutation: true,
    requiresConfirmation: true,
    expected: { schema: "pipeline.close-coordinator.apply.v1", statuses: ["applied", "replayed"] },
  };
}

export function auditRequest(root, path) {
  const request = readJsonFile(root, path, "feature-close audit request");
  // Q3: `evidence` is optional -- the approval trace report, detached proofs, release Verify record and security scan the audit bundle carries.
  const keys = ["schema", "manifestPath", "coreVersion", "packs", "criticVerifyLifecycleId"];
  const expected = (Object.hasOwn(request.value, "evidence") ? [...keys, "evidence"] : keys).sort().join("\0");
  if (request.value.schema !== "pipeline.feature-close-audit-request.v1"
    || Object.keys(request.value).sort().join("\0") !== expected
    || !SAFE_RELATIVE.test(request.value.manifestPath ?? "")
    || typeof request.value.coreVersion !== "string" || request.value.coreVersion.length === 0
    || !Array.isArray(request.value.packs) || !SHA256.test(request.value.criticVerifyLifecycleId ?? "")) {
    fail("CLOSE-AUDIT-REQUEST", "feature-close audit request has an invalid exact shape");
  }
  // D229: an element of `packs` is a full organization policy pack object (passed on unchanged) or the NAME of the
  // pack the pipeline ships. The name is resolved here, once, so the plan, its stored options and the apply path see
  // only objects; the request file keeps the name and its digest (request.sha256) is the digest of those bytes.
  const packs = request.value.packs.map((entry) => {
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) return entry;
    if (entry === CORE_BASELINE_PACK_ID) return resolveNamedOrganizationPolicyPack(entry);
    fail("CLOSE-AUDIT-REQUEST", `feature-close audit request packs must each be a full organization policy pack object or the shipped pack name "${CORE_BASELINE_PACK_ID}"`);
  });
  return { ...request, value: { ...request.value, packs } };
}

export function auditLifecycleReadback({ root, common, request, auditPlan }) {
  const evidence = readJsonFile(root, auditPlan.qualification.path, "candidate Verify evidence");
  let lifecycle;
  try {
    lifecycle = readCriticVerifyLifecycle({
      repoRoot: root,
      gitCommonDir: common,
      id: request.value.criticVerifyLifecycleId,
      candidate: auditPlan.candidate,
      evidencePath: auditPlan.qualification.path,
      evidence: evidence.value,
    });
  } catch (error) {
    fail(error?.code ?? "CLOSE-CRITIC-VERIFY-UNAVAILABLE", `feature close requires the exact private Critic/Verify lifecycle receipt (${error?.message ?? "unavailable"})`);
  }
  const criticIndependence = assertCriticIndependenceForClose({ root, common, lifecycle });
  return { evidence, lifecycle, criticIndependence };
}

/**
 * C19-D2b (PO 2026-11-03): a Critic verdict the calling agent authored itself (finalizer fallback) satisfies the close gate only at
 * rigor 0 and low risk. The label is read from the consumed session-critic receipt; a receipt without the key is legacy, not caller-authored.
 * Rigor: the publication review requirement (REVIEW-LOW-RIGOR is rigor 0), else the feature package's rigor; unreadable refuses.
 * Risk is high when any authored dispatch record says riskClass "high" or riskFlag true; no record counts as low.
 */
export function assertCriticIndependenceForClose({ root, common, lifecycle }) {
  const packetId = lifecycle.receipt?.critic?.packetId;
  let independence;
  let receipt;
  let packet;
  try { ({ receipt, packet } = readConsumedCandidateReceipt({ controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId })); independence = receipt?.independence; }
  catch (error) { fail("CLOSE-CRITIC-CALLER-AUTHORED", `the consumed Critic receipt of packet ${packetId} could not be read to classify its independence (${error?.code ?? "unreadable"}); repair: restore the consumed receipt or run the Critic review as a fresh native session and finalize without the fallback`); }
  // C33A: a Critic skipped by a PO exception is reported as such (never as a Critic pass); its bound approval must still verify at the close.
  if (receipt?.poException !== undefined) {
    try { requireCriticPoException({ receipt, packetId, envelopes: readPrivateApprovals(common, CRITIC_PO_EXCEPTION_KIND) }); }
    catch (error) { fail("CLOSE-CRITIC-PO-EXCEPTION", `the PO exception behind the Critic receipt of packet ${packetId} does not verify (${error?.code ?? "unreadable"}); repair: the PO clears a new exception request for this packet (session-critic-finalizer.mjs po-exception-request), or a Critic round runs`); }
    return Object.freeze({ independence, acknowledgement: null, poException: criticPoExceptionReportLines(receipt.poException) });
  }
  if (independence !== "caller-authored-fallback") return Object.freeze({ independence: independence ?? null, acknowledgement: null });
  let rigor = null;
  let featureId = null;
  try {
    const state = stateSnapshot(root).state;
    featureId = state.activeFeature?.id ?? state.closedFeatures?.at(-1)?.id ?? null;
    if (resolvePublicationReviewRequirement(state, { rootDir: root }).code === "REVIEW-LOW-RIGOR") rigor = 0;
    else {
      const value = readJsonFile(root, `specs/${featureId}/lifecycle.json`, "feature package").value?.feature?.rigor;
      if (Number.isInteger(value) && value >= 0) rigor = value;
    }
  } catch { /* unreadable rigor refuses below */ }
  const highRisk = walkDispatchRecords(root).records.some(({ record }) => record?.criticRequired?.trigger?.riskClass === "high" || record?.criticRequired?.trigger?.riskFlag === true);
  if (rigor === 0 && !highRisk) return Object.freeze({ independence, acknowledgement: null });
  // An acknowledgement an older run recorded (G20-39: a PO acknowledgement of exactly this packet, receipt and candidate) stays readable and still admits the identical close;
  // the label stays caller-authored-fallback and travels with the acknowledgement reference. No new one is asked (C68 D1).
  const acknowledgement = findCriticAcknowledgement({ gitCommonDir: common, packetId, receipt });
  if (acknowledgement !== null) return Object.freeze({ independence, acknowledgement });
  // TF2 (ADR-0123 Decision 2, retired by C68 D1 and no longer produced): a design signature of an older run may still carry that acknowledgement; it counts only for the route observed now.
  let planApproval = null;
  try { planApproval = stateSnapshot(root).state.planApproval ?? null; } catch { /* no readable approval: the acceptance must name the disposition */ }
  const designAcknowledgement = criticFallbackAckAtClose({ planApproval, packetId, runner: packet?.route?.runner, independence });
  if (designAcknowledgement !== null) return Object.freeze({ independence, acknowledgement: designAcknowledgement });
  // C68 D1 (PO decision 2026-11-27, docs/adr/draft-two-signatures-at-the-end.md Decision 3 and 4): the PO's product acceptance names the Critic disposition; the close admits it only when the
  // VERIFIED acceptance (a signature checked against the trust anchors, or an attribution record in a chat project) names exactly the disposition derived from the consumed round.
  const disposition = criticDispositionOf({ packetId, receipt });
  const accepted = featureId === null ? null : acceptedCriticDisposition({ root, featureId });
  if (disposition !== null && accepted !== null && sameCriticDisposition(accepted.disposition, disposition)) return Object.freeze({ independence, acknowledgement: null, disposition, dispositionAcceptedBy: accepted.source });
  const onRecord = accepted === null ? "no usable acceptance is on record yet" : accepted.disposition === null ? `the ${accepted.source === "signature" ? "signed" : "recorded"} acceptance names no Critic disposition` : `the ${accepted.source === "signature" ? "signed" : "recorded"} acceptance names a different Critic disposition (round ${accepted.disposition.packetId})`;
  fail("CLOSE-CRITIC-DISPOSITION-NOT-ACCEPTED", `the Critic verdict of packet ${packetId} was authored by the calling agent (caller-authored fallback), which the feature close admits at rigor >= 1 or high risk only when the product acceptance names exactly this disposition (round, route, reason, open findings); found rigor ${rigor ?? "unreadable"} and ${highRisk ? "high" : "low"} risk; ${onRecord};${describeCriticStopNote(readCriticStopNote({ controlRoot: join(common, "agent-pipeline", "critic-packets") }))} repair: re-render the acceptance request, so that the signing card and the signed binding name this Critic disposition: run the identical finish-feature.mjs --one-shot close command again (a chat project records the disposition with the human's answer), have the PO sign the one request it prints, and run the identical close command once more; no separate acknowledgement is asked`);
}

export function startPlan(values) {
  const root = physicalRoot(values.root);
  if (!ID.test(values.lifecycle ?? "") || typeof values.actor !== "string" || values.actor.trim() === "") fail("CLOSE-ARGS", "start identity is invalid");
  if (!CLOSE_INTENTS.has(values.closeIntent)) {
    fail("CLOSE-INTENT", "close coordinator requires --close-intent durable-stop or runtime-transfer; normal same-topic restarts are handover-only");
  }
  const snapshot = stateSnapshot(root);
  const observed = authorityFromState(root, snapshot);
  const coordinator = createCloseCoordinator({
    lifecycleId: values.lifecycle,
    featureId: observed.feature.id,
    activeFeature: observed.feature,
    authority: observed.authority,
  });
  const payload = {
    schema: "pipeline.close-coordinator.start-plan.v1",
    root,
    lifecycleId: values.lifecycle,
    actor: values.actor.trim(),
    closeIntent: values.closeIntent,
    stateSha256: snapshot.sha256,
    coordinator,
  };
  const digest = planDigest(payload);
  return { ...payload, planSha256: digest, nextAction: action("apply-start", { ...values, root }, digest) };
}

function privateEvidence(common, lifecycle, path, label) {
  if (typeof path !== "string" || !isAbsolute(path)) {
    fail("CLOSE-EVIDENCE-PATH", `${label} must use the coordinator-private evidence directory`);
  }
  const directory = join(publicationClosePaths(common, lifecycle).directory, "evidence");
  const requested = resolve(path);
  if (dirname(requested) !== directory
    || !/^[A-Za-z0-9._-]{1,160}\.json$/u.test(requested.slice(directory.length + 1))) {
    fail("CLOSE-EVIDENCE-PATH", `${label} escaped the coordinator-private evidence directory`);
  }
  const directoryInfo = lstatSync(directory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()
    || realpathSync(directory) !== directory
    || (process.platform !== "win32" && (directoryInfo.mode & 0o077) !== 0)) {
    fail("CLOSE-EVIDENCE-PATH", `${label} private directory is unsafe`);
  }
  if (process.platform === "win32"
    && assessWindowsPrivatePath(directory).status !== "secure") {
    fail("CLOSE-EVIDENCE-PATH", `${label} Windows directory assurance is unavailable`);
  }
  assertPrivateRegularFile(requested, label);
  const info = lstatSync(requested);
  if (info.size < 2 || info.size > 1024 * 1024) {
    fail("CLOSE-EVIDENCE-PATH", `${label} size is invalid`);
  }
  return {
    path: requested,
    absolute: requested,
    bytes: readFileSync(requested),
    sha256: sha256(readFileSync(requested)),
  };
}

export const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export function evidence(root, common, lifecycle, path, schema, keys, { privateOnly = false, optionalKeys = [] } = {}) {
  if (!path) fail("CLOSE-EVIDENCE", `${schema} evidence is required`);
  const file = privateOnly
    ? privateEvidence(common, lifecycle, path, schema)
    : safeFile(root, path, schema);
  let value;
  try { value = JSON.parse(file.bytes); } catch { fail("CLOSE-JSON", `${schema} is not valid JSON`); }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail("CLOSE-JSON", `${schema} is not one JSON object`);
  }
  const observed = { ...file, value };
  if (observed.value.schema !== schema || Object.keys(observed.value).filter((key) => !optionalKeys.includes(key)).sort().join("\0") !== [...keys].sort().join("\0")) {
    fail("CLOSE-EVIDENCE", `${schema} evidence shape is invalid`);
  }
  return observed;
}

export function continuityCloseRequest(root, snapshot, path) {
  if (snapshot.state.continuity === undefined) {
    if (path !== undefined) fail("CLOSE-CONTINUITY", "continuity close request is unexpected");
    return null;
  }
  if (!path) fail("CLOSE-CONTINUITY", "active Continuity requires an exact close request (--continuity-close-request <repo-relative-json>; its keys, the closeEvidence rules and the whole order are in the close-feature skill, section \"Closing a feature with active Continuity: the ordered route\")");
  const request = readJsonFile(root, path, "Continuity close request");
  const value = request.value;
  const continuity = snapshot.state.continuity;
  const result = continuity?.authority?.result;
  if (Object.keys(value).sort().join("\0") !== [
    "closeEvidence", "expectedRevision", "featureId", "result", "schema",
  ].sort().join("\0")
    || value.schema !== "pipeline.continuity-close.v0"
    || value.featureId !== snapshot.state.activeFeature?.id
    || value.expectedRevision !== continuity?.revision
    || continuity?.queueHead?.nextAction !== "close"
    || continuity?.queueHead?.dispatch !== null
    || continuity?.blocker !== null
    || continuity?.decisionTxn !== null
    || result === null
    || canonical(value.result) !== canonical(result)
    || canonical(value.closeEvidence) === canonical(value.result)) {
    fail("CLOSE-CONTINUITY", "Continuity close request is not bound to the exact close-ready State: the request keys are schema (pipeline.continuity-close.v0), featureId, expectedRevision, result and closeEvidence; "
      + "result must equal the State's Result binding; closeEvidence is a { path, sha256 } binding of a regular repository-relative file, different from `result`, whose path is unique across closed features "
      + "(the combined Verify/Critic receipt is the usual choice); and the State must be close-ready (queue head nextAction close, no dispatch, blocker or decision transaction). "
      + "The whole order is in the close-feature skill, section \"Closing a feature with active Continuity: the ordered route\"");
  }
  for (const [label, binding] of [["Result", value.result], ["close evidence", value.closeEvidence]]) {
    if (!binding || Object.keys(binding).sort().join("\0") !== "path\0sha256"
      || !SHA256.test(binding.sha256 ?? "")) {
      fail("CLOSE-CONTINUITY", `${label} binding is invalid`);
    }
    const observed = safeFile(root, binding.path, label);
    if (observed.sha256 !== binding.sha256) fail("CLOSE-CONTINUITY", `${label} bytes drifted`);
  }
  return request;
}

/**
 * A feature cannot reach `feature-close-prepared` while one of ITS OWN delivery-course dispatch records
 * requires a Critic and has no matching Critic evidence (the evaluator's own decision, not a second one).
 * Scope is the slice ids of the course beside the approved plan, the file resolveGovernedItemQueue reads;
 * records of other or earlier features never block. No course file means nothing to scope in
 * this per-slice check; the whole-candidate qualification below still applies.
 * An unreadable, oversized, invalid or foreign course fails closed.
 * D27/D55 (Q1): a slice recorded only by its orchestrator commit (no dispatch record) is accepted as
 * authored, but only on the audit route, whose candidate-bound Verify and Critic receipt stand in for
 * the record's Critic decision (lib/close-authorship-record.mjs).
 */
export function hasTerminalRecord(root, taskId) {
  let value;
  try { value = readJsonFile(root, `evidence/dispatch-record-${taskId}.json`, "dispatch record").value; }
  catch { return false; }
  return isTerminalOutcome(value.outcome);
}

export const ADDENDA_COMMIT_SUBJECT = "chore(evidence): bind the Critic course to the delivery records";

const CRITIC_PACKET_ID = /^[a-f0-9]{32}$/u;

export const criticDispositionEvidencePath = (taskId) => `evidence/critic-disposition-evidence-${taskId}.md`;

/** The evidence file the derived addendum points at: a pointer to the consumed receipt that binds the record, never a second verdict. */
export const criticDispositionEvidenceText = ({ taskId, recordPath, recordSha256, candidateCommit, criticPacketId, reviewCandidateCommit, criticReceiptSha256 }) => [
  `Critic disposition evidence for ${taskId} (derived by the close coordinator, D223)`,
  "",
  `Record: ${recordPath} (sha256 ${recordSha256})`,
  `Record commit: ${candidateCommit}`,
  `Critic packet: ${criticPacketId}`,
  `Review candidate: ${reviewCandidateCommit}`,
  `Critic receipt sha256: ${criticReceiptSha256}`,
  "",
  "Exactly one passed (or PO-residual-accepted), consumed Critic receipt or registered Critic course binds this record under the coverage rules",
  "of check-critic-skip-coverage. This file only points at that receipt; the review itself is the consumed receipt, which every read of the",
  `addendum (${criticDispositionAddendumPath(taskId)}) proves again.`,
  "",
].join("\n");

/** Every consumed Critic receipt of the repository's private packet store, as the facts an addendum names; an unreadable packet covers nothing. */
export function consumedCriticReceipts(root) {
  const controlRoot = join(gitCommonDir(root), "agent-pipeline", "critic-packets");
  let names;
  try { names = readdirSync(controlRoot); } catch { return []; }
  const receipts = [];
  for (const packetId of names.filter((name) => CRITIC_PACKET_ID.test(name)).sort()) {
    try {
      const { receipt } = readConsumedCandidateReceipt({ controlRoot, packetId });
      const reviewCandidateCommit = receipt?.candidate?.commit;
      if (typeof reviewCandidateCommit === "string" && OID.test(reviewCandidateCommit)) {
        receipts.push({ packetId, reviewCandidateCommit, criticReceiptSha256: sha256(criticPacketCanonicalJson(receipt)) });
      }
    } catch { /* not a consumed packet: it covers nothing */ }
  }
  return receipts;
}

/**
 * C73 S8 (E1): the CLOSE-CLEANUP stop text with the exact ordered commands. The descriptors are read in process with the same read-only plan the archive verb prints
 * (planOrphanDescriptorArchive); nothing is archived, retired or written, and an unreadable listing degrades to the status command.
 */
export function cleanupStopText({ root, lifecycle, status, lead, then }, { env = process.env, plan = planOrphanDescriptorArchive } = {}) {
  const own = resolveOwnSessionDescriptor({ runner: invokingRunnerFromEnv(env), env, commonDir: gitCommonDir(root) });
  let listing = null;
  try { const read = plan({ rootDir: root, requesterSessionId: own.descriptorSessionId }); if (read.observationCode === undefined) listing = read; } catch { listing = null; }
  return closeCleanupStopText({ scripts: dirname(fileURLToPath(import.meta.url)), root, lifecycle, status, runner: own.runner, ownSessionId: own.descriptorSessionId, listing, ...(lead === undefined ? {} : { lead }), ...(then === undefined ? {} : { then }) });
}

// Candidate 16d: the producer for `pipeline.close-cleanup-receipt.v1`. Read-only toward the repository and the descriptors; it writes
// exactly two private files into the lifecycle's own evidence directory. The closing session's own descriptor (derived from the runtime
// environment, never typed) is excluded and named; every other active descriptor counts (lib/close-cleanup-receipt.mjs).
export function writeCleanupReceipt(values, { env = process.env, listDescriptors = listActiveSessionDescriptors, inspectOwner = inspectSessionOwnerRuntime, retireFinishedOwnerRoute = retireFinishedContinuityOwnerRouteDescriptors } = {}) {
  const root = physicalRoot(values.root);
  const common = gitCommonDir(root);
  const stored = readCloseCoordinator(common, values.lifecycle);
  const coordinator = stored.coordinator;
  const canRetryUncertainCleanup = coordinator.phase === "cleanup-complete" && coordinator.cleanup?.status === "uncertain";
  if (!coordinatorNextPhases(coordinator.phase).includes("cleanup-complete") && !canRetryUncertainCleanup) {
    const behind = ["closed-local", "release-eligible", "promoted", "delivered"].includes(coordinator.phase);
    fail("CLOSE-CLEANUP-PHASE", `the cleanup receipt is written from a phase that can move to cleanup-complete (final-verify-green, or readback-confirmed after a publication); this lifecycle is at ${coordinator.phase}`
      + (behind ? ". Cleanup is already behind this lifecycle and the coordinator has no way back from it: the receipt recorded at cleanup-complete stays the close evidence (nothing was written). Use the producer at the next close, before cleanup-complete." : ""));
  }
  if (!OID.test(coordinator.candidateOid ?? "") || !OID.test(coordinator.candidateTree ?? "")) fail("CLOSE-CLEANUP-PHASE", "the lifecycle has no frozen candidate");
  // 17: the closing session's own descriptor is derived for the runner that is actually closing (it used to be hard-coded to claude, so
  // on Codex the own `codex-<id>` descriptor counted as foreign and the receipt could never be complete).
  const ownSession = resolveOwnSessionDescriptor({ runner: invokingRunnerFromEnv(env), env, commonDir: common });
  const ownSessionId = ownSession.descriptorSessionId;
  // C23 (F25): an owner-route call of an earlier version, or one that was killed, left its finished per-call descriptor behind. It is no session, so it does not count here.
  retireFinishedOwnerRoute({ rootDir: root });
  const descriptors = listDescriptors(root).map((descriptor) => {
    const observed = inspectOwner(root, descriptor.sessionId, { expectedDescriptorSha256: descriptor.descriptorSha256 });
    if (!observed || observed.schema !== "pipeline.session-owner-status.v1" || observed.sessionId !== descriptor.sessionId
      || observed.descriptorSha256 !== descriptor.descriptorSha256) fail("CLOSE-CLEANUP-RECEIPT", "session owner status readback is invalid");
    return { sessionId: observed.sessionId, descriptorSha256: observed.descriptorSha256, status: observed.status };
  });
  const built = buildCleanupReceipt({
    descriptors, ownSessionId, candidateOid: coordinator.candidateOid, candidateTree: coordinator.candidateTree, ownSession,
  });
  const directory = ensurePrivateDirectory(join(publicationClosePaths(common, values.lifecycle).directory, "evidence"));
  const receiptPath = join(directory, "cleanup-receipt.json");
  const observationPath = join(directory, "cleanup-observation.json");
  writePrivateJsonAtomic(observationPath, built.observation);
  writePrivateJsonAtomic(receiptPath, built.receipt);
  return {
    schema: "pipeline.close-coordinator.cleanup-receipt.v1",
    status: built.receipt.status,
    receiptPath,
    observationPath,
    evidenceDigest: built.receipt.evidenceDigest,
    excludedOwnSession: built.observation.excludedOwnSession,
    ownSessionDerived: built.observation.ownSessionDerived,
    otherActiveDescriptors: built.observation.otherActiveDescriptors,
    runner: built.ownSession.runner,
    ownSessionDerivation: built.ownSession.derivation,
    ownSessionReason: built.ownSession.reason,
    ...(built.ownSessionCandidates === undefined ? {} : { ownSessionCandidates: built.ownSessionCandidates }),
    ...(built.ownSessionCode === null ? {} : { code: built.ownSessionCode }),
    next: built.receipt.status === "complete"
      ? `close-coordinator.mjs plan-transition --root ${root} --lifecycle ${values.lifecycle} --actor <name> --phase cleanup-complete --evidence ${receiptPath}`
      : built.ownSessionHint !== undefined
        ? `${built.ownSessionCode}: ${built.ownSessionHint} An uncertain receipt passes cleanup-complete but closed-local refuses it (CLOSE-CLEANUP).`
      : built.ownSessionCode !== null
        ? `${built.ownSessionCode}: this ${built.ownSession.runner} process could not tell which active session descriptor is its own (${built.ownSession.reason}), so it cannot exclude it and the receipt stays uncertain. Look at the listed descriptors (session-cleanup.mjs status): if the only remaining one is this closing session's own, the close needs the PO-accepted empty-input receipt convention (skills/close-feature, labelled operator-asserted); if another session is listed, end or clear it and write the receipt again. An uncertain receipt passes cleanup-complete but closed-local refuses it (CLOSE-CLEANUP).`
        : `${cleanupStopText({ root, lifecycle: values.lifecycle, status: built.receipt.status, lead: `other active session descriptors remain, so this receipt is "${built.receipt.status}"`, then: `node ${dirname(fileURLToPath(import.meta.url))}/close-coordinator.mjs plan-transition --root ${root} --lifecycle ${values.lifecycle} --actor <name> --phase cleanup-complete --evidence ${receiptPath}` }, { env })}\nAn uncertain receipt passes cleanup-complete but closed-local refuses it (CLOSE-CLEANUP).`,
  };
}

export function applyStart(values, suppliedDigest) {
  const plan = startPlan(values);
  if (plan.planSha256 !== suppliedDigest) fail("CLOSE-PLAN", "start plan digest drifted");
  const common = gitCommonDir(plan.root);
  if (existsSync(join(common, "agent-pipeline", "publication-close", plan.lifecycleId, "coordinator.json"))) {
    const prior = readCloseCoordinator(common, plan.lifecycleId);
    if (lifecycleDigest(prior.coordinator) === lifecycleDigest(plan.coordinator)) {
      const evidenceDirectory = ensurePrivateDirectory(join(publicationClosePaths(common, plan.lifecycleId).directory, "evidence"));
      const completion = coordinatorCompletion(prior.coordinator.phase);
      return {
        schema: "pipeline.close-coordinator.apply.v1",
        status: "replayed",
        phase: prior.coordinator.phase,
        completion,
        identity: { lifecycleId: prior.coordinator.lifecycleId, featureId: prior.coordinator.featureId },
        integrity: { coordinatorStateSha256: lifecycleDigest(prior.coordinator), persistedRecordSha256: prior.rawDigest },
        stateSha256: lifecycleDigest(prior.coordinator),
        rawSha256: prior.rawDigest,
        evidenceDirectory,
      };
    }
    fail("CLOSE-EXISTS", "a different coordinator already owns this lifecycle");
  }
  const stored = storeCloseCoordinator({ gitCommonDir: common, coordinator: plan.coordinator, expectedRawSha256: null });
  const evidenceDirectory = ensurePrivateDirectory(join(publicationClosePaths(common, plan.lifecycleId).directory, "evidence"));
  const completion = coordinatorCompletion(plan.coordinator.phase);
  return {
    schema: "pipeline.close-coordinator.apply.v1",
    status: "applied",
    phase: plan.coordinator.phase,
    completion,
    identity: { lifecycleId: plan.coordinator.lifecycleId, featureId: plan.coordinator.featureId },
    integrity: { coordinatorStateSha256: lifecycleDigest(plan.coordinator), persistedRecordSha256: stored.rawDigest },
    stateSha256: lifecycleDigest(plan.coordinator),
    rawSha256: stored.rawDigest,
    evidenceDirectory,
  };
}

export function featureCloseAction(values, coordinator) {
  const audit = coordinator.featureCloseAudit;
  const argv = [
    STATE_WRITER, "close-feature", "--by", values.actor,
    "--architecture-impact", coordinator.architectureImpact,
    "--coordinator-lifecycle", coordinator.lifecycleId,
    "--coordinator-sha256", lifecycleDigest(coordinator),
  ];
  if (audit !== null && audit !== undefined) {
    argv.push("--critic-verify-lifecycle", audit.criticVerifyLifecycleId);
  }
  if (values.continuityCloseRequest !== undefined) argv.push("--continuity-close-request", values.continuityCloseRequest);
  return { executable: process.execPath, argv, mutation: true, requiresConfirmation: true,
    expected: { exitCode: 0, coordinatorPhase: "feature-close-prepared" } };
}

export function preparedAuditReadback(root, common, coordinator, continuityRequest) {
  const audit = coordinator.featureCloseAudit;
  if (audit === null || audit === undefined) return null;
  try {
    const receiptPath = physicalAuditPath(common, `agent-pipeline/publication-close/${coordinator.lifecycleId}/evidence/feature-close-audit.json`);
    assertPrivateRegularFile(receiptPath);
    const saved = JSON.parse(readFileSync(receiptPath, "utf8"));
    if (Object.keys(saved).sort().join("\0") !== "plan\0receipt") throw new Error("receipt shape");
    const checked = validateFeatureCloseAuditReceipt({ repositoryRoot: root, lifecycleId: coordinator.lifecycleId,
      expectedPlanSha256: audit.auditPlanSha256, plan: saved.plan, receipt: saved.receipt });
    if (!checked.ok || checked.receiptSha256 !== audit.auditReceiptSha256) throw new Error(checked.code ?? "receipt binding");
    const verify = readJsonFile(root, saved.plan.qualification.path, "candidate Verify evidence");
    const lifecycle = readCriticVerifyLifecycle({ repoRoot: root, gitCommonDir: common, id: audit.criticVerifyLifecycleId,
      candidate: saved.plan.candidate, evidencePath: saved.plan.qualification.path, evidence: verify.value });
    if (lifecycle.receiptSha256 !== audit.criticVerifyLifecycleReceiptSha256) throw new Error("lifecycle receipt drift");
    const expectedInput = sha256(canonical({
      pipelineStateSha256: stateSnapshot(root).sha256,
      continuityCloseRequestSha256: continuityRequest?.sha256 ?? null,
      auditPlanSha256: audit.auditPlanSha256,
      criticVerifyLifecycleId: audit.criticVerifyLifecycleId,
      criticVerifyLifecycleReceiptSha256: audit.criticVerifyLifecycleReceiptSha256,
      verifyEvidenceSha256: saved.plan.qualification.sha256,
    }));
    if (coordinator.effects.at(-1)?.inputDigest !== expectedInput) throw new Error("coordinator input drift");
    return { saved, checked, lifecycle };
  } catch (error) {
    fail(error?.code ?? "CLOSE-AUDIT-READBACK", "prepared feature close audit or Critic/Verify lifecycle changed; zero State mutation");
  }
}

/**
 * AC-175 part A (D209/D210): the generated audit index is written next to the close evidence on the feature-close-prepared
 * transition and named in the close result. It is evidence only: a missing source is a missing step INSIDE the index, and any
 * fault here becomes `{ status: "unavailable" }` in the result. It can never refuse, delay or change the close.
 */
export function closeAuditIndex(root, common, coordinator, { replay = false } = {}) {
  try {
    const directory = join(publicationClosePaths(common, coordinator.lifecycleId).directory, "evidence");
    // A replay reports the index the first apply wrote; it never overwrites earlier evidence from a later State.
    if (replay) {
      const existing = readAuditIndexEvidence({ directory });
      if (existing !== null) return existing;
    }
    let commit;
    try { commit = git(root, ["rev-parse", "HEAD"]); } catch { commit = undefined; }
    const index = collectAuditIndex({ rootDir: root, featureId: coordinator.featureId, state: stateSnapshot(root).state, commit });
    return writeAuditIndexEvidence({ directory, index });
  } catch {
    return { status: "unavailable", code: "CLOSE-AUDIT-INDEX-UNAVAILABLE" };
  }
}

// Read-only: does the push gate require approval (the same manifest reader push-prepare uses) and is the threat model file there? Currency is not checked.
export function readPushThreatModelState(root) {
  const required = pushApprovalActive(root);
  return { required, present: existsSync(join(root, PUSH_THREAT_MODEL_FILE)) };
}

// The real readers behind closeQualityReadback and buildAuditIndex: filesystem and git reads only, nothing is written or run.
function qualityReaders(root) {
  const abs = (rel) => join(root, rel);
  const handoverPath = (() => {
    try {
      const configured = JSON.parse(readFileSync(abs("project/pipeline.json"), "utf8")).handover;
      return typeof configured === "string" && SAFE_RELATIVE.test(configured) ? configured : "docs/state.md";
    } catch { return "docs/state.md"; }
  })();
  const readers = {
    exists: (rel) => existsSync(abs(rel)),
    listDir: (rel) => {
      try { return readdirSync(abs(rel)); } catch (error) { if (error?.code === "ENOENT") return []; throw error; }
    },
    readBytes: (rel) => readFileSync(abs(rel)),
    rigorHistory: () => { const history = stateSnapshot(root).state.rigorHistory; return history === undefined ? [] : history; },
    handoverUpdatedMs: () => {
      if (!existsSync(abs(handoverPath))) return null;
      if (git(root, ["status", "--porcelain", "--", handoverPath]) !== "") return lstatSync(abs(handoverPath)).mtimeMs;
      const seconds = Number(git(root, ["log", "-1", "--format=%ct", "--", handoverPath]));
      return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
    },
    headCommitMs: () => { const seconds = Number(git(root, ["log", "-1", "--format=%ct", "HEAD"])); return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null; },
  };
  return { readers, handoverPath };
}

export function readQualityRows(root, coordinator) {
  const { readers, handoverPath } = qualityReaders(root);
  const impact = coordinator.architectureImpact ?? null;
  // The ADR paths the design records in the module map's adrReferences (architecture/map/*.md); null when the map cannot be read.
  const promisedAdrPaths = () => {
    const bundle = loadMapBundle(root);
    if (!bundle.ok) return null;
    return [...new Set(bundle.modules.flatMap((mod) => (Array.isArray(mod.adrReferences) ? mod.adrReferences : [])).filter((p) => typeof p === "string" && SAFE_RELATIVE.test(p)))].sort();
  };
  // G20-27: the journey row reads the Spec the plan was bound to (the same path the audit index records), else the conventional one.
  let specPath, planPath;
  try {
    const submission = stateSnapshot(root).state?.planSubmission;
    if (typeof submission?.specPath === "string" && SAFE_RELATIVE.test(submission.specPath)) specPath = submission.specPath;
    if (typeof submission?.planPath === "string" && SAFE_RELATIVE.test(submission.planPath)) planPath = submission.planPath;
  } catch { /* the conventional spec path applies */ }
  // AC-112 (candidate 31 L4 stage 1): what became of each ADR draft, read from the files alone (the same reader and feature folders submit-plan uses); report-only.
  const adrDraftStates = () => inspectAdrDraftBindings({ rootDir: resolve(root), featureDirs: [...new Set([planPath, specPath].filter((value) => typeof value === "string").map((value) => dirname(value.replace(/\\/gu, "/"))))] });
  // C71 S: the readback reads the PRD the plan was submitted as (an undefined path falls back to the conventional specs/<feature>/prd.md).
  return closeQualityReadback({ featureId: coordinator.featureId, handoverPath, specPath, prdPath: planPath, readers: { ...readers, architectureImpact: () => impact, promisedAdrPaths, adrDraftStates } });
}

export function auditPackageIndex(root, coordinator) {
  const { readers } = qualityReaders(root);
  let state = null;
  try { state = stateSnapshot(root).state; } catch { /* paths fall back to the conventional spec directory */ }
  const prdPath = state?.planSubmission?.planPath ?? state?.activeFeature?.planPath ?? `specs/${coordinator.featureId}/prd.md`;
  const specPath = state?.planSubmission?.specPath ?? `specs/${coordinator.featureId}/spec.md`;
  return buildAuditIndex({ featureId: coordinator.featureId, prdPath, specPath, rows: readQualityRows(root, coordinator), readers });
}

export function deriveCriticAddenda(root, uncoveredIds, { failOnWriteError = true, preferredPacketId = null, onlyPacketId = null, ownRangeOnly = false } = {}) {
  const plans = [];
  try {
    const allReceipts = consumedCriticReceipts(root);
    const receipts = typeof onlyPacketId === "string" && onlyPacketId !== ""
      ? allReceipts.filter((receipt) => receipt.packetId === onlyPacketId)
      : allReceipts;
    if (receipts.length === 0) return { written: [], commitPaths: [] };
    const entries = walkDispatchRecords(root).records;
    const bindingOptions = ownRangeOnly === true ? { readCourseHistory: () => null } : undefined;
    for (const taskId of [...uncoveredIds].sort()) {
      try {
        const recordPath = `evidence/dispatch-record-${taskId}.json`;
        const entry = entries.find(({ path }) => path === recordPath);
        const addendumPath = criticDispositionAddendumPath(taskId);
        if (entry === undefined || entry.record?.taskId !== taskId) continue;
        const stale = existsSync(join(root, addendumPath));
        const draft = (receipt, path, digest) => ({ schema: CRITIC_DISPOSITION_ADDENDUM_SCHEMA, recordPath, recordSha256: entry.sha256, taskId,
          candidateCommit: entry.record.candidateCommit, reviewCandidateCommit: receipt.reviewCandidateCommit, criticPacketId: receipt.packetId,
          criticReceiptSha256: receipt.criticReceiptSha256,
          criticEvidence: { schema: CRITIC_EVIDENCE_SCHEMA, taskId, candidateCommit: entry.record.candidateCommit, path, sha256: digest } });
        const covers = receipts.filter((receipt) => {
          try { return criticAddendumBindingFinding({ root, addendum: draft(receipt, recordPath, entry.sha256), record: entry.record, recordBytes: entry.bytes, ...(bindingOptions ? { options: bindingOptions } : {}) }) === null; }
          catch { return false; }
        });
        const cover = preferOwnRangeCover(covers, (receipt) => criticAddendumBindingFinding({ root, addendum: draft(receipt, recordPath, entry.sha256), record: entry.record, recordBytes: entry.bytes, options: { readCourseHistory: () => null } }) === null, { preferredPacketId });
        if (cover === null) continue;
        const evidencePath = criticDispositionEvidencePath(taskId);
        const evidenceBytes = Buffer.from(criticDispositionEvidenceText({ taskId, recordPath, recordSha256: entry.sha256, candidateCommit: entry.record.candidateCommit,
          criticPacketId: cover.packetId, reviewCandidateCommit: cover.reviewCandidateCommit, criticReceiptSha256: cover.criticReceiptSha256 }), "utf8");
        if (!stale && existsSync(join(root, evidencePath)) && !readFileSync(join(root, evidencePath)).equals(evidenceBytes)) continue;
        plans.push({ taskId, addendumPath, evidencePath, evidenceBytes, cover, stale, addendum: draft(cover, evidencePath, sha256(evidenceBytes)) });
      } catch { /* this record is not derivable */ }
    }
  } catch { return { written: [], commitPaths: [] }; }
  const created = [], written = [], replaced = [];
  let current = null;
  try {
    for (const plan of plans) {
      current = plan.taskId;
      if (plan.stale) {
        for (const target of [join(root, plan.addendumPath), join(root, plan.evidencePath)]) {
          if (existsSync(target)) { replaced.push({ target, bytes: readFileSync(target) }); unlinkSync(target); }
        }
      }
      if (!existsSync(join(root, plan.evidencePath))) {
        writeFileSync(join(root, plan.evidencePath), plan.evidenceBytes, { flag: "wx" });
        created.push(join(root, plan.evidencePath));
      }
      const receipt = writeCriticDispositionAddendumObject({ repoRoot: root, addendum: plan.addendum }, { verifyBinding: criticAddendumBindingFinding });
      created.push(join(root, receipt.target));
      written.push({ taskId: plan.taskId, addendumPath: plan.addendumPath, evidencePath: plan.evidencePath, addendumSha256: receipt.sha256,
        criticPacketId: plan.cover.packetId, reviewCandidateCommit: plan.cover.reviewCandidateCommit, criticReceiptSha256: plan.cover.criticReceiptSha256 });
    }
  } catch (error) {
    for (const path of created.reverse()) { try { unlinkSync(path); } catch { /* already gone */ } }
    for (const { target, bytes } of replaced) { try { writeFileSync(target, bytes); } catch { /* repository history still holds it */ } }
    if (!failOnWriteError) return { written: [], commitPaths: [] };
    fail("CLOSE-CRITIC-ADDENDA-WRITE-FAILED", `feature close preparation could not write the Critic addendum for ${current} (${error?.code ?? "write-failed"}); every file this attempt created was removed again and nothing was staged or committed; repair: remove what blocks the path or write the addendum by hand with node <plugin-root>/scripts/dispatch-record-write.mjs --repo-root <repo-root> --critic-addendum <request.json>, then plan the transition again`);
  }
  return { written, commitPaths: written.flatMap((entry) => [entry.addendumPath, entry.evidencePath]).sort() };
}
