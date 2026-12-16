// SPDX-License-Identifier: SUL-1.0
// Guard module "po-human-approval-part-1" (layer 0), split out of po-human-approval.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { constants as fsConstants, fstatSync, fsyncSync, chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, posix as posixPath, resolve, win32 as win32Path } from "node:path";
import { fileURLToPath } from "node:url";
import { signingCeremonyCard } from "../lib/critical-action-approval-card.mjs";
import { PORTABLE_AGY_AUTHORSHIP_REQUEST_SCHEMA, validatePortableAgyAuthorshipRequest } from "../lib/portable-agy-authorship-export.mjs";
import { DESIGN_APPROVAL_REQUEST_SCHEMA } from "../lib/design-approval-binding.mjs";
import { MACHINE_PLANE_SCHEMA, readMachinePlane, validOperatorLabel, writeMachinePlane } from "../lib/machine-plane.mjs";
import { REPO_KEY_DIRECTORY_SCHEMA, readRepoKeyDirectory, repoScopedKeyDirectoryPath } from "../lib/po-key-directory.mjs";
import { derivePoGateRepositoryFingerprint } from "../lib/po-gate-authority.mjs";
import { DESIGN_WORKFLOW_APPROVAL_REQUEST_SCHEMA, validateDesignWorkflowPackageApprovalRequest } from "../lib/design-workflow-approval.mjs";
import { readDesignWorkflowPackageFromRepository } from "../lib/design-workflow-package.mjs";
import { ORGANIZATION_ARCHITECTURE_CONFIG_PATH, organizationArchitectureConfigIntentSha256 } from "../lib/organization-architecture-source-store.mjs";
import { canonical as canonicalProofJson } from "../lib/po-approval-proof.mjs";
import { resolveTrustedSystemExecutable, trustedToolRepairHint } from "../lib/trusted-tool-resolution.mjs";
import { PO_APPROVAL_DIRECTORY_ENV, own, text } from "../lib/po-human-approval-read.mjs";
import { readSignatureWaitMode } from "../lib/signed-proof-wait.mjs";
import { fail, publicKeyPolicy, assertUnlinkedRegularFileOrAbsent } from "../lib/po-human-approval-core.mjs";

// NVA-SIGENTRY-1: the same resolved-plugin-root derivation guard-human-override.mjs
// already uses (`resolve(dirname(fileURLToPath(import.meta.url)), "..")`) -- needed
// here only so `sign-intent` can call describeHumanGuardOverrideSelection(), which
// needs a `pluginRoot` to re-plan/re-prepare a candidate HGO request the same way the
// signature-mode ceremony itself does.
export const SCRIPT = fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url));

const PORTABLE_AGY_AUTHORSHIP_EXPORT_SCRIPT = fileURLToPath(new URL("./portable-agy-authorship-export.mjs", import.meta.url));

const PORTABLE_CRITIC_EXPORT_SCRIPT = fileURLToPath(new URL("./portable-critic-export.mjs", import.meta.url));

export const PLUGIN_ROOT = resolve(dirname(SCRIPT), "..");

export const USAGE = "Usage: po-human-approval.mjs setup --repo-root <repo> --directory <external-dir> [--key-reference <id>] [--existing-key <path-to-an-already-existing-private-key-pem>] | rotate-trust-anchor --repo-root <repo> (--directory <current-key-dir> | --lost-current-key --confirm-recovery) (--new-directory <new-key-dir> | --new-public-key <pem-path> --new-key-reference <id>) --reason <text> | prepare --repo-root <repo> --directory <external-dir> [--feature-id <id> --plan <repo-path> --spec <repo-path> --model <repo-path>] | prepare-all --repo-root <repo> --directory <external-dir> | approve --repo-root <repo> --directory <external-dir> [--feature-id <id>] | approve-all --repo-root <repo> --directory <external-dir> | verify --repo-root <repo> --directory <external-dir> [--feature-id <id>] | verify-all --repo-root <repo> --directory <external-dir> | prepare-critical --repo-root <repo> --directory <external-dir> --feature-id <id> --plan <repo-path> --spec <repo-path> --kind <push|deploy|publication|release-preflight|feature-package-reconcile> --subject-sha256 <sha256> [--subject <repo-path>] --expires-at <ISO-8601> | approve-critical --repo-root <repo> --directory <external-dir> --kind <push|deploy|publication|release-preflight|feature-package-reconcile> | verify-critical --repo-root <repo> --directory <external-dir> --kind <push|deploy|publication|release-preflight|feature-package-reconcile> | sign-intent --repo-root <repo> [--directory <external-dir>] (--intent-sha256 <sha256> | --request <repo-scratch-relative-path> (alias: --proof-request)) | set-po-key-directory --directory <absolute-dir> [--replace <current-value>] | authorize-critical --repo-root <repo> --directory <external-dir> --feature-id <id> --plan <repo-path> --spec <repo-path> --kind <push|deploy|publication|release-preflight|feature-package-reconcile> --subject-sha256 <sha256> [--subject <repo-path>] --expires-at <ISO-8601> | authorize-critical --repo-root <repo> --directory <external-dir> --feature-id <id> --plan <repo-path> --spec <repo-path> --kind accept-residual-critic-findings --critic-packet <32-hex-id> [--reason-class <class>] --expires-at <ISO-8601> (no --subject and no --subject-sha256: both come from the consumed Critic packet; pipeline-state.mjs approve-residual-acceptance then takes the request, trust policy and proof files from --directory as --proof-request, --proof-authority and --proof) | prepare-fork-disposition --repo-root <repo> --directory <external-dir> --repository-fingerprint <sha256> --stream-id <id> --sequence <n> --expires-at <ISO-8601> | approve-fork-disposition --repo-root <repo> --directory <external-dir> --repository-fingerprint <sha256> --stream-id <id> --sequence <n> | verify-fork-disposition --repo-root <repo> --directory <external-dir> --repository-fingerprint <sha256> --stream-id <id> --sequence <n> | Aliases (either spelling is read the same): --feature for --feature-id wherever --feature-id is shown, and --proof-request for --request on sign-intent.";

export const BOOTSTRAP_ACKNOWLEDGEMENT_REQUEST_SCHEMA = "pipeline.bootstrap-plan-acknowledgement-request.v1";
export const MINI_PLAN_APPROVAL_REQUEST_SCHEMA = "pipeline.mini-plan-approval-request.v1";

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

export function describeBootstrapAcknowledgementRequest(record, intentSha256) {
  const action = record?.action;
  const exactKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
  const sha = (value) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
  if (record?.schema !== BOOTSTRAP_ACKNOWLEDGEMENT_REQUEST_SCHEMA || record.intentSha256 !== intentSha256
    || !exactKeys(action, ["kind", "decision", "root", "featureId", "checkpoint", "prd", "spec"])
    || action.kind !== "bootstrap-plan-acknowledgement" || action.decision !== "content-sound-and-spec-consistent"
    || typeof action.root !== "string" || typeof action.featureId !== "string"
    || !exactKeys(action.checkpoint, ["revision", "sha256"]) || !Number.isSafeInteger(action.checkpoint.revision) || !sha(action.checkpoint.sha256)
    || !exactKeys(action.prd, ["path", "sha256"]) || !exactKeys(action.spec, ["path", "sha256"])
    || !sha(action.prd.sha256) || !sha(action.spec.sha256)
    || createHash("sha256").update(canonicalJson(action), "utf8").digest("hex") !== intentSha256) return null;
  return {
    resolved: true,
    lines: [
      "action: acknowledge the reviewed bootstrap staging plan before it can be bound",
      `repository root: ${action.root}`,
      `feature id: ${action.featureId}`,
      `staging PRD: ${action.prd.path} (sha256 ${action.prd.sha256})`,
      `staging specification: ${action.spec.path} (sha256 ${action.spec.sha256})`,
      `intake checkpoint: revision ${action.checkpoint.revision}, sha256 ${action.checkpoint.sha256}`,
      "decision: the PRD is content-sound and consistent with the specification",
    ],
  };
}

export function describeMiniPlanApprovalRequest(record, intentSha256, language = "en") {
  const action = record?.action;
  const exactKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
  const sha = (value) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
  if (record?.schema !== MINI_PLAN_APPROVAL_REQUEST_SCHEMA || record.intentSha256 !== intentSha256
    || !exactKeys(action, ["kind", "decision", "root", "featureId", "submissionSha256", "prd", "spec"])
    || action.kind !== "mini-plan-approval" || action.decision !== "approve-mini-plan"
    || typeof action.root !== "string" || typeof action.featureId !== "string"
    || !sha(action.submissionSha256)
    || !exactKeys(action.prd, ["path", "sha256"]) || !exactKeys(action.spec, ["path", "sha256"])
    || !sha(action.prd.sha256) || !sha(action.spec.sha256)
    || createHash("sha256").update(canonicalJson(action), "utf8").digest("hex") !== intentSha256) return null;
  const de = /^de(?:[-_]|$)/iu.test(String(language ?? ""));
  const t = (english, german) => (de ? german : english);
  return {
    resolved: true,
    lines: [
      t("action: approve the submitted mini-profile plan for implementation", "Aktion: den eingereichten Mini-Profil-Plan für die Umsetzung freigeben"),
      `${t("repository root", "Repository-Verzeichnis")}: ${action.root}`,
      `${t("feature id", "Feature-ID")}: ${action.featureId}`,
      t("profile: mini (no design-review or advisor receipt required)", "Profil: mini (kein Design-Review- oder Advisor-Beleg erforderlich)"),
      `${t("submission sha256", "Einreichungs-SHA256")}: ${action.submissionSha256}`,
      `PRD: ${action.prd.path} (sha256 ${action.prd.sha256})`,
      `${t("specification", "Spezifikation")}: ${action.spec.path} (sha256 ${action.spec.sha256})`,
      t("decision: approve this exact mini-profile PRD and specification for implementation", "Entscheidung: exakt dieses Mini-Profil-PRD und diese Spezifikation für die Umsetzung freigeben"),
    ],
  };
}

export function describePortableAgyAuthorshipRequest(record, intentSha256) {
  if (record?.schema !== PORTABLE_AGY_AUTHORSHIP_REQUEST_SCHEMA
    || record.intentSha256 !== intentSha256
    || !validatePortableAgyAuthorshipRequest(record)) return null;
  return { resolved: true, lines: [
    "action: approve a redacted, portable Agy host-observed authorship export",
    `dispatch id: ${record.subject.taskId}`,
    `authored commit: ${record.subject.authoredCommit}`,
    `authored tree: ${record.subject.authoredTree}`,
    `parent commit: ${record.subject.parentCommit}`,
    `host-observed model: ${record.subject.model} (${record.subject.effort})`,
    `local host receipt sha256: ${record.subject.hostReceiptSha256}`,
    `consent subject sha256: ${record.subject.consentSubjectSha256}`,
    `result sha256: ${record.subject.resultSha256}`,
    `export destination: ${record.exportPath}`,
    "this approves a host observation, NOT cryptographic provider model attestation, a push, or a release",
  ] };
}

export function checkPortableAgyAuthorshipRequestOnHost({ repository, requestPath, taskId, intentSha256 }) {
  const checked = spawnSync(process.execPath, [PORTABLE_AGY_AUTHORSHIP_EXPORT_SCRIPT,
    "check", "--root", repository, "--task-id", taskId], {
    cwd: repository, encoding: "utf8", shell: false, timeout: 20_000, maxBuffer: 8192,
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (checked.error || checked.status !== 0) return false;
  try {
    const value = JSON.parse(checked.stdout);
    return value?.ok === true && value.code === "AGY-EXPORT-LOCAL-PASS-BOUND"
      && value.requestPath === requestPath && value.intentSha256 === intentSha256;
  } catch { return false; }
}

export function describeArchitectureInheritedSourcesRequest(record, intentSha256, repository) {
  if (record?.schema !== "pipeline.organization-architecture-config-request.v1"
    || record.intentSha256 !== intentSha256
    || organizationArchitectureConfigIntentSha256(record.subject) !== intentSha256
    || Object.keys(record).sort().join("\0") !== ["schema", "subject", "intentSha256"].sort().join("\0")) return null;
  if (typeof repository !== "string" || !isAbsolute(repository)) return null;
  const projectPath = join(repository, "project");
  try {
    const projectStat = lstatSync(projectPath);
    if (!projectStat.isDirectory() || projectStat.isSymbolicLink()
      || realpathSync(projectPath) !== projectPath) return null;
  } catch { return null; }
  const configPath = join(repository, ORGANIZATION_ARCHITECTURE_CONFIG_PATH);
  let currentSha256 = null;
  let stat;
  try { stat = lstatSync(configPath); }
  catch (error) { if (error?.code !== "ENOENT") return null; }
  if (stat) {
    try {
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0 || stat.size > 128 * 1024
        || realpathSync(configPath) !== configPath) return null;
      currentSha256 = createHash("sha256").update(readFileSync(configPath)).digest("hex");
    } catch { return null; }
  }
  if (currentSha256 !== record.subject.expectedPriorSha256) return null;
  return { resolved: true, lines: [
    "action: authorize this repository's exact inherited architecture-source registry",
    `previous registry sha256: ${record.subject.expectedPriorSha256 ?? "none (first activation)"}`,
    ...record.subject.sources.map((source) =>
      `source: ${source.sourceId} | ${source.layer} | ${source.required ? "mandatory" : "optional"} | key ${source.trustAnchor.keyReference} | public key sha256 ${source.trustAnchor.publicKeySha256}`),
    "this pins source identities and trust anchors; it does not sign the source contents, approve an ADR waiver, or authorize a release or push",
  ] };
}

export const ADOPTION_APPROVAL_REQUEST_SCHEMA = "pipeline.adoption-approval-request.v1";

/**
 * ADOPT-SIGN-F: the disclosure for an architecture-adoption approval request, derived from the
 * request file ALONE. It deliberately does not call verifyAdoptionAuthority(): that rebinds the
 * repository fingerprint, the candidate and the live adoption snapshot of a checkout, and a PO may
 * legitimately sign a request prepared for another root. What the PO is shown is bound to what is
 * signed, which is all a disclosure must guarantee: intent.sha256 must equal the hash of the
 * intent's own value, and that value must carry the hash of the very subject being displayed (plus
 * its decision and candidate). The deeper derivation of the intent from the subject (plan and
 * spec digests) is not repeated here; verifyAdoptionAuthority() re-derives it in full at apply
 * time, so a request forged to be self-consistent here still cannot be applied. Disclosure, never
 * authority. Returns null when anything does not bind, so the caller refuses before any
 * confirmation or signing.
 */
export function describeAdoptionApprovalRequest(record, intentSha256) {
  if (record?.schema !== ADOPTION_APPROVAL_REQUEST_SCHEMA) return null;
  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const exactKeys = (value, keys) => isObject(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
  const sha = (value) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
  const oid = (value) => typeof value === "string" && /^[a-f0-9]{40,64}$/u.test(value);
  const dateOrNull = (value) => value === null || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value));
  const nonEmptyText = (value) => typeof value === "string" && value.trim() !== "";
  const sha256Of = (value) => createHash("sha256").update(canonicalProofJson(value)).digest("hex");
  try {
    const { intent, subject } = record;
    if (!exactKeys(record, ["schema", "mode", "intent", "subject", "subjectSha256"])
      || !["signature", "chat-attributed-unattested"].includes(record.mode)
      || !exactKeys(intent, ["value", "sha256"]) || !isObject(intent.value)
      || intent.sha256 !== intentSha256 || sha256Of(intent.value) !== intent.sha256
      || !isObject(subject) || !sha(record.subjectSha256) || sha256Of(subject) !== record.subjectSha256
      || intent.value.kind !== "architecture-adoption" || intent.value.policyRevision !== "adoption-authority-v1"
      || intent.value.subjectSha256 !== record.subjectSha256 || intent.value.decision !== subject.decision
      || !["approved-scoped", "deferred", "partial"].includes(subject.decision)
      || !Array.isArray(subject.scope) || subject.scope.length === 0 || !subject.scope.every(nonEmptyText)
      || !nonEmptyText(subject.decisionRef) || !nonEmptyText(subject.rationale)
      || typeof subject.decidedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/u.test(subject.decidedAt)
      || !dateOrNull(subject.expiresAt) || !dateOrNull(subject.reviewDate) || !sha(subject.repositoryFingerprint)
      || !exactKeys(subject.candidate, ["commit", "tree"]) || !oid(subject.candidate.commit) || !oid(subject.candidate.tree)
      || sha256Of(intent.value.candidate) !== sha256Of(subject.candidate)) return null;
    // Free text is rendered through JSON.stringify so a hostile request cannot add a line of its own.
    return { resolved: true, lines: [
      "action: record this architecture adoption decision for the repository identified below",
      `decision: ${subject.decision}`,
      `decision ref: ${JSON.stringify(subject.decisionRef)}`,
      ...subject.scope.map((entry) => `scope: ${JSON.stringify(entry)}`),
      `rationale: ${JSON.stringify(subject.rationale.trim())}`,
      `decided at: ${subject.decidedAt}`,
      `expires at: ${subject.expiresAt ?? "none"}`,
      `review date: ${subject.reviewDate ?? "none"}`,
      `candidate commit: ${subject.candidate.commit}`,
      `repository fingerprint: ${subject.repositoryFingerprint}`,
      `request mode: ${record.mode}`,
      "this signs the decision only; applying it, and any push or release, need their own approval",
    ] };
  } catch { return null; }
}

/** ALF-C-N1-04B (AC-256): start git only by a trusted ABSOLUTE path (shared trusted-tool resolution, which
 * never consults PATH or the working directory). Fails closed with the typed code PO-SIGN-GIT-UNAVAILABLE
 * as a not-started result when git does not resolve. `dependencies.resolve` is a test seam only. */
export function spawnTrustedGit(args, options = {}, dependencies = {}) {
  const resolved = (dependencies.resolve ?? resolveTrustedSystemExecutable)("git");
  if (!resolved?.ok) {
    // ALF-C-C6G1-CORR-B (F5): the refusal the operator reads carries the typed code AND the repair hint. The shared resolver owns the
    // per-machine trusted-roots file, so the hint text comes from it (a resolver result's own hint wins) and is never restated here.
    const repairable = resolved?.status === "binary_missing" || resolved?.status === "untrusted_path";
    const hint = repairable ? ` ${typeof resolved.hint === "string" ? resolved.hint : trustedToolRepairHint("git")}` : "";
    const status = typeof resolved?.status === "string" ? ` (${resolved.status})` : "";
    return { status: null, signal: null, stdout: "", stderr: "", error: Object.assign(new Error(`PO-SIGN-GIT-UNAVAILABLE: git did not resolve to a trusted executable${status}.${hint}`), { code: "PO-SIGN-GIT-UNAVAILABLE" }) };
  }
  return spawnSync(resolved.path, args, { ...options, shell: false });
}

// A git that never started (unresolved) is a repairable host defect and keeps its typed refusal; a git that started and failed stays generic.
function unresolvedGitError(result) { return result?.error?.code === "PO-SIGN-GIT-UNAVAILABLE" ? result.error : null; }

/** `dependencies.resolve` is the same test seam as spawnTrustedGit's; read-only git, no authority. */
export function currentGitCandidate(repository, dependencies = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const commit = spawnTrustedGit(["-C", repository, "rev-parse", "HEAD"], {
    encoding: "utf8", env, shell: false, stdio: ["ignore", "pipe", "ignore"], timeout: 3000,
  }, dependencies);
  const tree = spawnTrustedGit(["-C", repository, "rev-parse", "HEAD^{tree}"], {
    encoding: "utf8", env, shell: false, stdio: ["ignore", "pipe", "ignore"], timeout: 3000,
  }, dependencies);
  const unresolved = unresolvedGitError(commit) ?? unresolvedGitError(tree);
  if (unresolved !== null) throw unresolved;
  const commitId = String(commit.stdout ?? "").trim();
  const treeId = String(tree.stdout ?? "").trim();
  return commit.status === 0 && tree.status === 0 && /^[a-f0-9]{40,64}$/u.test(commitId)
    && /^[a-f0-9]{40,64}$/u.test(treeId) ? { commit: commitId, tree: treeId } : null;
}

function describeDesignWorkflowApprovalRequest(record, intentSha256, repository) {
  if (record?.schema !== DESIGN_WORKFLOW_APPROVAL_REQUEST_SCHEMA
    || record.approvalIntent?.sha256 !== intentSha256
    || record.approvalIntent?.value?.kind !== "design-workflow-package") return null;
  const intent = record.approvalIntent.value;
  const packageRead = readDesignWorkflowPackageFromRepository({ repoRoot: repository,
    packagePath: record.packagePath, readCandidate: () => currentGitCandidate(repository) });
  if (!packageRead.ok) return null;
  const pkg = packageRead.workflowPackage;
  const rebound = validateDesignWorkflowPackageApprovalRequest({
    repoRoot: repository, request: record,
    featureId: intent.featureId,
    planPath: pkg.sources.prd.path, planSha256: intent.planSha256,
    specPath: pkg.sources.spec.path, specSha256: intent.specSha256,
    readCandidate: () => currentGitCandidate(repository),
  });
  if (!rebound.ok) return null;
  return {
    resolved: true,
    lines: [
      "action: approve the complete design workflow package for the exact submitted feature",
      `feature: ${intent.featureId}`,
      `design package: ${record.packagePath} (sha256 ${record.packageSha256})`,
      `candidate provenance: ${intent.candidate.commit} / ${intent.candidate.tree}`,
      `PRD sha256: ${intent.planSha256}`,
      `Spec sha256: ${intent.specSha256}`,
      "complete bounded review material follows (exact bytes were re-read and validated before signing):",
      JSON.stringify(packageRead.approvalReview, null, 2),
      "this approves only the package-bound design-to-implementation plan decision; it does not approve push, release or publication",
    ],
  };
}

// CLAUDE-P2: source-owned public observations; never a caller authority flag.
const DESIGN_SIGNING_MAX_BYTES = 1024 * 1024;

// Long repository roots and nested request directories can exceed the old 240
// character presentation bound. Keep the complete path identity through readback.
const SIGNING_PATH_MAX_CHARS = 32767;

export function designSigningHash(bytes) { return createHash("sha256").update(bytes).digest("hex"); }

export function readDesignSigningFile(repository, path, { optional = false, request = false, maxBytes = DESIGN_SIGNING_MAX_BYTES } = {}) {
  const root = realpathSync(resolve(repository));
  if (typeof path !== "string" || path.length === 0 || path.length > SIGNING_PATH_MAX_CHARS || /\p{C}/u.test(path) || path.includes("\\")
    || isAbsolute(path) || /^[A-Za-z]:/u.test(path) || path.split("/").some(part => part === "" || part === "." || part === "..")) throw Error("DAB-SIGN-PATH-UNSAFE");
  const inspect = () => {
    let cursor = root;
    for (const part of path.split("/")) {
      cursor = join(cursor, part);
      const metadata = lstatSync(cursor);
      if (metadata.isSymbolicLink() || realpathSync(cursor) !== cursor
        || (cursor !== join(root, path) && !metadata.isDirectory())) throw Error("DAB-SIGN-PATH-UNSAFE");
    }
    const metadata = lstatSync(cursor);
    if (!metadata.isFile() || metadata.size > maxBytes || (request && (metadata.nlink !== 1 || metadata.size === 0))) throw Error("DAB-SIGN-FILE-UNSAFE");
    return { target: cursor, metadata };
  };
  let initial;
  try { initial = inspect(); }
  catch (error) { if (optional && error?.code === "ENOENT") return null; throw error; }
  const fd = openSync(initial.target, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== initial.metadata.dev || opened.ino !== initial.metadata.ino || opened.size > maxBytes) throw Error("DAB-SIGN-FILE-DRIFT");
    const bytes = readFileSync(fd), final = inspect().metadata;
    if (bytes.length !== opened.size || final.dev !== opened.dev || final.ino !== opened.ino || final.size !== opened.size
      || final.mode !== opened.mode || final.nlink !== opened.nlink) throw Error("DAB-SIGN-FILE-DRIFT");
    return { bytes, sha256: designSigningHash(bytes) };
  } finally { closeSync(fd); }
}

/** `dependencies.resolve` is the same test seam as spawnTrustedGit's; read-only git, no authority. */
export function designSigningGit(repository, argv, dependencies = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const result = spawnTrustedGit(["-C", repository, ...argv], { env, shell: false, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000, maxBuffer: DESIGN_SIGNING_MAX_BYTES }, dependencies);
  const unresolved = unresolvedGitError(result);
  if (unresolved !== null) throw unresolved;
  if (result.error || result.signal || result.status !== 0) throw Error("DAB-SIGN-GIT-UNAVAILABLE");
  return result.stdout;
}

// 17 (AGY greenfield): the design signature binds the candidate commit and tree. When `pipeline.user.yaml` (the file that names
// the approval mode) is untracked, edited or deleted against HEAD, the mode reads as "uncommitted", and committing the file
// AFTER the signature moves the candidate, so `approve-plan` refuses the proof (CAC-SOURCE-UNAVAILABLE) and the PO signs twice.
// The refusal therefore comes BEFORE the passphrase prompt and names the repair.
export const DESIGN_SIGNING_APPROVAL_MODE_UNCOMMITTED = "DAB-SIGN-APPROVAL-MODE-UNCOMMITTED";

export function designSigningApprovalModeRefusal(mode) {
  if (mode?.source !== "uncommitted") return null;
  return Object.assign(new Error(`${DESIGN_SIGNING_APPROVAL_MODE_UNCOMMITTED}: pipeline.user.yaml differs from HEAD (untracked, edited or deleted), so the approval mode this signature is read under is not yet part of the candidate it binds; committing it after signing would move the candidate and make approve-plan refuse the proof. Repair: commit pipeline.user.yaml (or restore it to HEAD), rebuild the design approval request with present-plan so it binds the new HEAD, then sign once.`), { code: DESIGN_SIGNING_APPROVAL_MODE_UNCOMMITTED });
}

// A18-M2 (AC-264): the same refusal for every other sign-intent kind (bare digest and each --request schema), before any
// confirmation, passphrase prompt or key-using spawn. Design requests keep their own DAB-coded refusal above.
export const SIGNING_APPROVAL_MODE_UNCOMMITTED = "PO-SIGN-APPROVAL-MODE-UNCOMMITTED";

export function signingApprovalModeRefusal(mode) {
  if (mode?.source !== "uncommitted") return null;
  return Object.assign(new Error(`${SIGNING_APPROVAL_MODE_UNCOMMITTED}: pipeline.user.yaml differs from HEAD (untracked, edited or deleted), so the approval mode this signature is read under is not yet part of the candidate it binds; committing it after signing would move the candidate and the consumer would refuse the proof, so you would have to sign twice. Repair: commit pipeline.user.yaml (or restore it to HEAD), rebuild the request so it binds the new HEAD, then sign once.`), { code: SIGNING_APPROVAL_MODE_UNCOMMITTED });
}

export const SIGNING_REVIEW_MAX_BYTES = 16 * 1024 * 1024;

export function publishSigningReviewMaterial(repository, requestPath, requestSha256, intentSha256, record) {
  const relativeRequest = repoScratchRelativePath(repository, requestPath);
  if (relativeRequest === null || !SHA.test(requestSha256 ?? "") || !SHA.test(intentSha256 ?? "")) fail("PO-SIGN-REVIEW-REQUEST-CUSTODY");
  const request = readDesignSigningFile(repository, relativeRequest, { request: true, maxBytes: SIGNING_REVIEW_MAX_BYTES });
  if (request.sha256 !== requestSha256) fail("PO-SIGN-REVIEW-REQUEST-DRIFT");
  if (record?.resolved !== true || !Array.isArray(record.lines) || !record.lines.every(line => typeof line === "string")) fail("PO-SIGN-REVIEW-DESCRIPTION");
  const value = { schema: "pipeline.po-signing-review-material.v1", intentSha256,
    request: { path: relativeRequest, sha256: requestSha256, record: JSON.parse(request.bytes.toString("utf8")) }, fullDisclosureLines: record.lines,
    ...(record.fullReviewMaterial === undefined ? {} : {fullReviewMaterial: record.fullReviewMaterial}) };
  const bytes = Buffer.from(canonicalJson(value) + "\n", "utf8");
  if (bytes.length > SIGNING_REVIEW_MAX_BYTES) fail("PO-SIGN-REVIEW-BOUND");
  const sha256 = designSigningHash(bytes);
  const path = join(dirname(requestPath), `review-${intentSha256}-${sha256}.json`);
  const relativePath = repoScratchRelativePath(repository, path);
  if (relativePath === null || relativePath.length > SIGNING_PATH_MAX_CHARS || /\p{C}/u.test(relativePath) || realpathSync(dirname(path)) !== dirname(path)) fail("PO-SIGN-REVIEW-PATH");
  assertUnlinkedRegularFileOrAbsent(path, "signing review material must be a single-link regular artifact beside its actual request");
  if (!existsSync(path)) {
    const fd = openSync(path, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0), 0o600);
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.nlink !== 1) fail("PO-SIGN-REVIEW-CUSTODY");
      writeFileSync(fd, bytes); fsyncSync(fd);
      const after = fstatSync(fd), named = lstatSync(path);
      for (const key of ["dev", "ino", "mode", "uid", "gid", "nlink"]) if (after[key] !== opened[key] || named[key] !== opened[key]) fail("PO-SIGN-REVIEW-CUSTODY");
      if (after.size !== bytes.length || named.size !== bytes.length) fail("PO-SIGN-REVIEW-READBACK");
    } finally { closeSync(fd); }
  }
  const actual = readDesignSigningFile(repository, relativePath, { request: true, maxBytes: SIGNING_REVIEW_MAX_BYTES });
  if (actual.sha256 !== sha256 || !actual.bytes.equals(bytes)) fail("PO-SIGN-REVIEW-COLLISION");
  if (readDesignSigningFile(repository, relativeRequest, { request: true, maxBytes: SIGNING_REVIEW_MAX_BYTES }).sha256 !== requestSha256) fail("PO-SIGN-REVIEW-REQUEST-DRIFT");
  return { path: relativePath, sha256, bytes: bytes.length };
}

function signingDisplayLine(value) {
  const flat = value.replace(/\p{C}/gu, " ").replace(/\s+/gu, " ").trim();
  return flat.length <= 240 ? flat : flat.slice(0, 237) + "...";
}

export function compactSigningDisclosure({ intentSha256, record, materialArtifact = null }) {
  if (!SHA.test(intentSha256 ?? "")) fail("PO-SIGN-DISCLOSURE-DIGEST");
  const source = record?.resolved === true && Array.isArray(record.lines)
    ? record.lines.filter(line => typeof line === "string" && !/[\r\n]/u.test(line))
    : ["purpose unavailable: no recorded request resolves for this digest; this signs exactly this digest and may be a guard-lift/guard-override authorization."];
  // C70 Z: the merged acceptance card shows its whole test list (the record names its own bound, at most 60 lines); every other record keeps 15.
  const limit = Number.isInteger(record?.displayLimit) && record.displayLimit > 15 && record.displayLimit <= 60 ? record.displayLimit : 15;
  const facts = source.slice(0, limit).map(signingDisplayLine);
  if (materialArtifact !== null && (typeof materialArtifact.path !== "string" || materialArtifact.path.length === 0 || materialArtifact.path.length > SIGNING_PATH_MAX_CHARS || /\p{C}/u.test(materialArtifact.path) || !SHA.test(materialArtifact.sha256 ?? ""))) fail("PO-SIGN-DISCLOSURE-MATERIAL");
  const materialLines = [];
  if (materialArtifact !== null) {
    const exactPathLine = "full review material: " + JSON.stringify(materialArtifact.path);
    if (exactPathLine.length <= 300) materialLines.push(exactPathLine);
    else {
      // The canonical material reference remains intact for readback. Present a
      // bounded filename locator so deeply nested valid paths do not swamp the
      // terminal disclosure or silently lose their authoritative identity.
      const name = JSON.stringify(posixPath.basename(materialArtifact.path));
      materialLines.push("full review material: locate this exact filename under scratch/; full path is retained in the canonical request/material record:");
      for (let offset = 0; offset < name.length; offset += 180) materialLines.push(`filename part ${Math.floor(offset / 180) + 1}: ${name.slice(offset, offset + 180)}`);
    }
    materialLines.push("full review material sha256: " + materialArtifact.sha256);
  }
  return [
    `intent sha256: ${intentSha256}`, ...facts,
    ...materialLines,
    ...(source.length > facts.length || (record?.lines?.length ?? 0) > source.length ? [materialArtifact === null ? "additional review details omitted: full review material is unavailable" : "additional validated review material is retained at the bound artifact"] : []),
    "this approval covers exactly this digest; changed scope, expiry, reason or candidate requires another approval.",
  ];
}

/**
 * C30J-J12 (queue C30-20 gap): the plain-language card that opens the `sign-intent` confirmation for the two ceremonies that are not
 * `authorize-critical`: the guard-override signature digest and the design approval. Pure and read-only: the facts come ONLY from values
 * the ceremony already holds (the structured plan the signature request resolved to, or the validated request binding); it reads nothing,
 * changes no request, digest or proof, and the evidence lines printed after the card are not its business. Any other request gets no card
 * rather than facts parsed out of display text. The bare `--intent-sha256` route gets the guard-override card only from the structured
 * `cardFacts` of the resolved description (C30J-J28).
 */
export function signingConfirmationCard({ requestSchema, request, record, language } = {}) {
  if (requestSchema === "pipeline.human-guard-override-signature-digest.v1") {
    if (record?.resolved !== true) return [];
    const planned = record.fullReviewMaterial;
    return signingCeremonyCard({ kind: "guard-override", language,
      facts: { toolName: planned?.toolName, commandClass: planned?.commandClass, expiresAt: planned?.expiresAt, pathCount: Array.isArray(planned?.eligiblePaths) ? planned.eligiblePaths.length : undefined } });
  }
  if (requestSchema === DESIGN_APPROVAL_REQUEST_SCHEMA) {
    const binding = request?.binding;
    return signingCeremonyCard({ kind: "design-approval", language,
      facts: { featureId: binding?.featureId, prdPath: binding?.sources?.prd?.path, specPath: binding?.sources?.spec?.path,
        companionCount: Array.isArray(binding?.sources?.companions) ? binding.sources.companions.length : undefined,
        receiptCount: Array.isArray(binding?.reviewReceipts) ? binding.reviewReceipts.length : undefined,
        verdict: binding?.verdict, openFindingCount: Array.isArray(binding?.openFindingIds) ? binding.openFindingIds.length : undefined,
        candidateCommit: request?.approvalIntent?.value?.candidate?.commit } });
  }
  // C30J-J28: the digest-only route (no request file). Only a description that carries the guard-override describer's own structured `cardFacts` gets a
  // card (a maintenance-window description or an unresolved digest has none); the facts are read key by key, never parsed from the display lines, and a
  // malformed one is left out by the card itself.
  if (requestSchema === undefined && record?.resolved === true && record.cardFacts !== null && typeof record.cardFacts === "object" && !Array.isArray(record.cardFacts)) {
    const { toolName, commandClass, expiresAt, pathCount } = record.cardFacts;
    return signingCeremonyCard({ kind: "guard-override", language, facts: { toolName, commandClass, expiresAt, pathCount }, requestFile: false });
  }
  return [];
}

function nonPushCriticalHandoff(result) {
  return { proofPath: result.externalPaths?.proof ?? null,
    requestPath: result.externalPaths?.request ?? null, authorityPath: result.externalPaths?.authority ?? null,
    scratchMirror: result.paths ?? null };
}

export function formatHumanApprovalCliResult(result, { humanFacing = process.stdout.isTTY === true } = {}) {
  if (humanFacing && result?.ok === true && ["PO-HUMAN-SIGN-INTENT-READY", "PO-HUMAN-PROOF-READY", "PO-HUMAN-CRITICAL-AUTHORIZATION-READY"].includes(result.code)) {
    const proofPath = result.code === "PO-HUMAN-CRITICAL-AUTHORIZATION-READY"
      ? result.externalPaths?.proof ?? null
      : result.paths?.proof ?? null;
    // N31r (D212): a non-push critical kind keeps its request and authority in the PO
    // key directory, which an agent cannot list; the follow-on command needs all three.
    // C18-11: it also names the scratch mirror the agent can read.
    if (result.code === "PO-HUMAN-CRITICAL-AUTHORIZATION-READY" && result.action?.kind !== undefined && result.action.kind !== "push") {
      return JSON.stringify({ ok: true, code: result.code, ...nonPushCriticalHandoff(result) }) + "\n";
    }
    // C66-CM F15: the key-directory proof is not the file the close waits for; the scratch copy next to the request is. Named when the result carries it.
    const scratchProofPath = result.code === "PO-HUMAN-CRITICAL-AUTHORIZATION-READY" ? undefined : result.paths?.scratchProofPath;
    return JSON.stringify({ ok: true, code: result.code, proofPath, ...(typeof scratchProofPath === "string" && scratchProofPath !== "" ? { scratchProofPath } : {}) }) + "\n";
  }
  // C18-11 (AC-262): a non-TTY (agent-run) non-push critical result carries the same path
  // keys as the TTY shape, on top of the full result. Paths only, never key material.
  if (result?.ok === true && result.code === "PO-HUMAN-CRITICAL-AUTHORIZATION-READY" && result.action?.kind !== undefined && result.action.kind !== "push") {
    return JSON.stringify({ ...result, ...nonPushCriticalHandoff(result) }, null, 2) + "\n";
  }
  return JSON.stringify(result, null, 2) + "\n";
}

// C70-W (X11, AC-264) & C102-W5 (Waiter v2): one plain line after the JSON on the PO's terminal. Only the two outputs whose proof the agent's own wait
// (lib/signed-proof-wait.mjs, scripts/proof-wait.mjs) observes carry it; PO-HUMAN-PROOF-READY (the key-directory sign route) has no agent wait and says nothing.
const SIGNATURE_RECORDED_LINE = Object.freeze({
  auto: Object.freeze({
    en: "Your signature is saved. The agent is waiting for it automatically (nothing to paste back; only reply in chat if the wait timed out).",
    de: "Ihre Signatur ist gespeichert. Der Agent wartet automatisch darauf (nichts zurückkopieren; nur im Chat antworten, falls das Zeitfenster abgelaufen ist).",
  }),
  off: Object.freeze({
    en: "Your signature is saved. Type \"signed\" in the chat so the agent continues.",
    de: "Ihre Signatur ist gespeichert. Schreiben Sie jetzt „signiert“ in den Chat, damit der Agent weitermacht.",
  }),
});
export function signatureRecordedLine(result, { humanFacing = process.stdout.isTTY === true, language = "en", root = null, signatureWaitMode = null, env = process.env } = {}) {
  if (!humanFacing || result?.ok !== true || !["PO-HUMAN-SIGN-INTENT-READY", "PO-HUMAN-CRITICAL-AUTHORIZATION-READY"].includes(result.code)) return "";
  const mode = signatureWaitMode === "auto" || signatureWaitMode === "off"
    ? signatureWaitMode
    : (typeof root === "string" && root !== "" ? readSignatureWaitMode(root, { env }).mode : "auto");
  const table = SIGNATURE_RECORDED_LINE[mode] ?? SIGNATURE_RECORDED_LINE.auto;
  return `${table[language] ?? table.en}\n`;
}

export function checkPortableCriticExportRequestOnHost({ repository, requestPath, packetId, intentSha256 }) {
  const checked = spawnSync(process.execPath, [PORTABLE_CRITIC_EXPORT_SCRIPT,
    "check", "--root", repository, "--packet-id", packetId], {
    cwd: repository, encoding: "utf8", shell: false, timeout: 20_000, maxBuffer: 8192,
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (checked.error || checked.status !== 0) return false;
  try {
    const value = JSON.parse(checked.stdout);
    return value?.ok === true && value.code === "CRITIC-EXPORT-CONSUMED-REVIEW-BOUND"
      && value.requestPath === requestPath && value.intentSha256 === intentSha256;
  } catch { return false; }
}

// SETUP-2b/AC-13: a third source, ordered between --directory and the environment
// fallback (SETUP-2b/AC-11) -- the machine-scoped configuration plane's own
// poKeyDirectory field (specs/sprint-nova-epic/plans/nova-setup-bootstrap.md SS2/SS6a).
export function directorySourceLabel(source) {
  if (source === "environment") return `the ${PO_APPROVAL_DIRECTORY_ENV} environment variable`;
  if (source === "machine-plane") return "the machine-scoped configuration plane (poKeyDirectory)";
  if (source === "repo-scope") return "this repository's own remembered PO key directory";
  return "--directory";
}

// GF-080 Gap A: the read side above (values.directory = plane.plane.poKeyDirectory) was
// wired in from day one, but nothing ever WROTE poKeyDirectory back into the plane -- so
// that fallback could never fire on a machine where nobody had hand-authored
// ~/.agent-pipeline/machine.json outside this tool entirely. `setup` is the one point a
// human/agent first establishes a directory on purpose; an explicit --directory there is
// persisted so a LATER command, on the same machine, in a DIFFERENT project, does not
// need to repeat it. This is best-effort and additive only: it never blocks or fails
// `setup` itself (a write failure here is swallowed, not surfaced), it does nothing for a
// plane- or environment-sourced directory (there is nothing new to persist in either
// case -- the value already came from a source that already has it), it never touches a
// plane that already fails its own validation (a corrupt plane is reported by AC-12 the
// next time something reads it, not silently repaired here), and it never overwrites a
// DIFFERENT already-valid poKeyDirectory a human previously chose without them knowing --
// only an absent/null value, or the identical one, is ever written.
// NVA-V1-KEYDIRPTR (backlog: 2026-08-28-a-dead-key-directory-pointer-is-
// permanent-and-silent.md): the "already-valid poKeyDirectory" this function
// must never overwrite means a directory that still RESOLVES on disk, not
// merely a non-empty string. The predicate below narrows exactly that one
// branch (`poKeyDirectoryStillExists`); every other property documented
// above it -- best-effort, additive-only, never touches an invalid plane,
// never fires for a non-flag source -- is unchanged.
export function persistExplicitDirectoryIntoMachinePlane(args, directory, dependencies) {
  if (args.directorySource !== "flag") return;
  const readPlane = dependencies.readMachinePlaneFn ?? readMachinePlane;
  const writePlane = dependencies.writeMachinePlaneFn ?? writeMachinePlane;
  const plane = readPlane(dependencies);
  if (plane.status === "invalid") return;
  const current = plane.status === "valid" ? plane.plane : null;
  if (current?.poKeyDirectory === directory) return;
  if (current && text(current.poKeyDirectory) && poKeyDirectoryStillExists(current.poKeyDirectory, dependencies)) return;
  const next = current
    ? { ...current, poKeyDirectory: directory, updatedAt: new Date().toISOString() }
    : {
      schema: MACHINE_PLANE_SCHEMA,
      poKeyDirectory: directory,
      pushApprovalDefault: "signature",
      routing: null,
      language: null,
      session: null,
      usage: null,
      updatedAt: new Date().toISOString(),
    };
  try { writePlane(next, dependencies); } catch (error) {
    // best-effort: never fails setup itself -- but a silent swallow left an
    // operator with no way to notice a real writeMachinePlane() failure
    // short of independently inspecting the resulting state (backlog:
    // 2026-08-30-po-human-approval-setup-silently-swallows-writemachineplane-error.md).
    const writeStderr = dependencies.stderrWriteFn ?? ((text) => process.stderr.write(text));
    writeStderr(`PO-HUMAN-APPROVAL-WARN: failed to persist poKeyDirectory into the machine plane: ${error.message}\n`);
  }
}

/** Existence check only -- never opens or inspects anything INSIDE the
 * directory (mirrors machine-plane.mjs's own `validPoKeyDirectory`
 * discipline). A non-directory at the path, or any read error, is treated as
 * "does not resolve" -- the conservative direction for a predicate deciding
 * whether a recorded pointer is still worth protecting from replacement. */
function poKeyDirectoryStillExists(directory, dependencies) {
  const exists = dependencies.existsSyncFn ?? existsSync;
  try {
    if (!exists(directory)) return false;
    const stat = dependencies.statSyncFn ?? statSync;
    return stat(directory).isDirectory();
  } catch { return false; }
}

// PO-KEYDIR-01(A), 2026-08-11 PO decision, SUPERSEDED by R7-6-T11 (decision AC, 2026-10-07):
// `setup`'s auto-persist (persistExplicitDirectoryPointers, below) now writes the MACHINE
// plane through persistExplicitDirectoryIntoMachinePlane above and no longer calls this
// repo-scoped writer; the per-repository store is read-only (a legacy fallback in
// parseHumanArgs). The writer is kept defined, unused by setup, with its original
// best-effort, additive-only, never-clobber-a-different-value discipline.
/** The directory is created owner-private (0700, mirroring lib/human-guard-
 * override.mjs's secureDirectory() convention this script cannot import -- see
 * resolveGitCommonDir's own doc comment) and the file itself owner-private
 * (0600), matching every other artifact this script writes. */
function writeRepoKeyDirectory(gitCommonDir, value, dependencies) {
  const dir = join(gitCommonDir, "agent-pipeline");
  const mkdir = dependencies.mkdirSyncFn ?? mkdirSync;
  mkdir(dir, { recursive: true, mode: 0o700 });
  const chmod = dependencies.chmodSyncFn ?? chmodSync;
  try { chmod(dir, 0o700); } catch { /* best-effort hardening only */ }
  const write = dependencies.writeFileSyncFn ?? writeFileSync;
  write(repoScopedKeyDirectoryPath(gitCommonDir), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

function persistExplicitDirectoryIntoRepoScope(args, directory, gitCommonDir, dependencies) {
  if (args.directorySource !== "flag") return;
  if (gitCommonDir === null) return; // best-effort: no git-common-dir resolved, nothing to persist into
  const read = dependencies.readRepoKeyDirectoryFn ?? readRepoKeyDirectory;
  const write = dependencies.writeRepoKeyDirectoryFn ?? writeRepoKeyDirectory;
  const current = read(gitCommonDir, dependencies);
  if (current.status === "invalid") return; // never silently repair a corrupt store here (mirrors AC-12's discipline)
  if (current.status === "valid" && current.directory === directory) return;
  if (current.status === "valid" && text(current.directory)) return; // never overwrite a different already-valid value
  try {
    write(gitCommonDir, { schema: REPO_KEY_DIRECTORY_SCHEMA, poKeyDirectory: directory, updatedAt: new Date().toISOString() }, dependencies);
  } catch { /* best-effort: never fails setup itself */ }
}

// R7-6-T11 (decision AC, 2026-10-07): `setup --directory` writes the MACHINE-WIDE default, and only
// when the plane records no live directory (absent plane, null value, or a recorded directory that no
// longer exists -- NVA-V1-KEYDIRPTR). The legacy per-repository store is read-only: the repo-scope
// writer above is no longer called from here. A different LIVE default is left byte-identical, setup
// still succeeds, and the repair command is reported on stderr.
export function persistExplicitDirectoryPointers(args, directory, gitCommonDir, dependencies) {
  if (args.directorySource !== "flag") return;
  const readPlane = dependencies.readMachinePlaneFn ?? readMachinePlane;
  const plane = readPlane(dependencies);
  if (plane.status === "invalid") return;
  const recorded = plane.status === "valid" && text(plane.plane.poKeyDirectory) ? plane.plane.poKeyDirectory : null;
  if (recorded !== null && recorded !== directory && poKeyDirectoryStillExists(recorded, dependencies)) {
    let sameDirectory = false;
    try { sameDirectory = realpathSync(recorded) === realpathSync(directory); } catch { /* compare raw values only */ }
    if (sameDirectory) return;
    const writeStderr = dependencies.stderrWriteFn ?? ((chunk) => process.stderr.write(chunk));
    writeStderr(`PO-HUMAN-APPROVAL-NOTE: the machine-wide PO key directory stays ${recorded}; this setup used ${directory} and did not change it. To make it the default run: po-human-approval.mjs set-po-key-directory --directory ${directory} --replace ${recorded}\n`);
    return;
  }
  persistExplicitDirectoryIntoMachinePlane(args, directory, dependencies);
}

export const SET_PO_KEY_DIRECTORY_COMMAND = "set-po-key-directory";

function setPoKeyDirectoryParse(argv) {
  const values = {};
  const rest = argv.slice(1);
  if (rest.length % 2 !== 0) fail(`${SET_PO_KEY_DIRECTORY_COMMAND}: expected --directory <absolute-dir> [--replace <current-value>]`);
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index]; const value = rest[index + 1];
    const name = key === "--directory" ? "directory" : key === "--replace" ? "replace" : null;
    if (name === null || typeof value !== "string" || value === "" || value.startsWith("--") || Object.hasOwn(values, name)) {
      fail(`${SET_PO_KEY_DIRECTORY_COMMAND}: expected --directory <absolute-dir> [--replace <current-value>]`);
    }
    values[name] = value;
  }
  if (!Object.hasOwn(values, "directory")) fail(`${SET_PO_KEY_DIRECTORY_COMMAND}: --directory <absolute-dir> is required`);
  return values;
}

/** Existence/ancestry check only, no git spawn: a `.git` path segment, or an ancestor holding a `.git`
 * entry (file or directory), puts the path inside a repository. */
function insideRepository(realDirectory, dependencies) {
  const exists = dependencies.existsSyncFn ?? existsSync;
  for (let current = realDirectory; ; current = dirname(current)) {
    if (basename(current) === ".git" || exists(join(current, ".git"))) return true;
    if (dirname(current) === current) return false;
  }
}

/** R7-6-T11 (decision AC): the writer of the machine-wide default. Touches only poKeyDirectory and
 * updatedAt of the machine plane; never the key directory, never trust anchors. */
export function runSetPoKeyDirectory(argv, dependencies) {
  const { directory, replace } = setPoKeyDirectoryParse(argv);
  if (!isAbsolute(directory)) fail(`${SET_PO_KEY_DIRECTORY_COMMAND}: --directory must be an absolute path`);
  let realDirectory;
  try {
    const stat = (dependencies.statSyncFn ?? statSync)(directory);
    if (!stat.isDirectory()) throw new Error("not a directory");
    realDirectory = realpathSync(directory);
  } catch { fail(`${SET_PO_KEY_DIRECTORY_COMMAND}: --directory must name an existing directory`); }
  if (insideRepository(realDirectory, dependencies)) fail(`${SET_PO_KEY_DIRECTORY_COMMAND}: --directory must not be inside a repository or a .git directory`);
  const readPlane = dependencies.readMachinePlaneFn ?? readMachinePlane;
  const writePlane = dependencies.writeMachinePlaneFn ?? writeMachinePlane;
  const plane = readPlane(dependencies);
  if (plane.status === "invalid") {
    fail(`${SET_PO_KEY_DIRECTORY_COMMAND}: the machine plane is invalid (${plane.code}); it was not changed -- repair or remove it first`);
  }
  const current = plane.status === "valid" ? plane.plane : null;
  const stored = current !== null && text(current.poKeyDirectory) ? current.poKeyDirectory : null;
  if (stored === directory) return { ok: true, code: "PO-HUMAN-SET-PO-KEY-DIRECTORY-READY", directory, changed: false };
  if (stored !== null && replace !== stored) {
    fail(`${SET_PO_KEY_DIRECTORY_COMMAND}: the machine plane already records ${stored}; to replace it pass --replace ${stored}`);
  }
  const updatedAt = new Date().toISOString();
  const next = current !== null
    ? { ...current, poKeyDirectory: directory, updatedAt }
    : {
      schema: MACHINE_PLANE_SCHEMA, poKeyDirectory: directory, pushApprovalDefault: "signature",
      routing: null, language: null, session: null, usage: null, updatedAt,
    };
  writePlane(next, dependencies);
  return { ok: true, code: "PO-HUMAN-SET-PO-KEY-DIRECTORY-READY", directory, changed: true, replaced: stored };
}

// C27 (PO decision 2026-11-10, EL-36 amended): records the `--by` name once for this machine and user, in the machine plane, never in a tracked file.
// It takes a value the PO states in chat. Attribution only: it grants no trust and is no signature.
export const SET_OPERATOR_LABEL_COMMAND = "set-operator-label";

export function runSetOperatorLabel(argv, dependencies) {
  const usage = `${SET_OPERATOR_LABEL_COMMAND}: expected --label <name> [--replace <current-value>]`;
  const values = {};
  const rest = argv.slice(1);
  if (rest.length % 2 !== 0) fail(usage);
  for (let index = 0; index < rest.length; index += 2) {
    const name = rest[index] === "--label" ? "label" : rest[index] === "--replace" ? "replace" : null;
    if (name === null || Object.hasOwn(values, name)) fail(usage);
    values[name] = rest[index + 1];
  }
  if (!validOperatorLabel(values.label)) fail(`${SET_OPERATOR_LABEL_COMMAND}: --label must be one short line (at most 64 characters, no leading dash)`);
  const plane = (dependencies.readMachinePlaneFn ?? readMachinePlane)(dependencies);
  if (plane.status === "invalid") {
    fail(`${SET_OPERATOR_LABEL_COMMAND}: the machine plane is invalid (${plane.code}); it was not changed -- repair or remove it first`);
  }
  const current = plane.status === "valid" ? plane.plane : null;
  const stored = typeof current?.operatorLabel === "string" ? current.operatorLabel : null;
  if (stored === values.label) return { ok: true, code: "PO-HUMAN-SET-OPERATOR-LABEL-READY", label: stored, changed: false };
  if (stored !== null && values.replace !== stored) {
    fail(`${SET_OPERATOR_LABEL_COMMAND}: the machine plane already records ${stored}; to replace it pass --replace ${stored}`);
  }
  const updatedAt = new Date().toISOString();
  (dependencies.writeMachinePlaneFn ?? writeMachinePlane)(current !== null
    ? { ...current, operatorLabel: values.label, updatedAt }
    : {
      schema: MACHINE_PLANE_SCHEMA, poKeyDirectory: null, pushApprovalDefault: "signature",
      routing: null, language: null, session: null, usage: null, operatorLabel: values.label, updatedAt,
    }, dependencies);
  return { ok: true, code: "PO-HUMAN-SET-OPERATOR-LABEL-READY", label: values.label, changed: true, replaced: stored };
}

// Recorded as non-enumerable: pre-existing exact-shape assertions elsewhere
// (lib/threat-model-approval-request.test.mjs) compare the whole parseHumanArgs()/
// parseGateArgs() return value with assert.deepStrictEqual, which considers only own
// enumerable properties. A plain `values.directorySource = ...` would fail every one of
// those unrelated, pre-existing checks; this keeps the value fully readable by this
// file's own code (args.directorySource) without joining the object's public shape.
export function setDirectorySource(values, source) { Object.defineProperty(values, "directorySource", { value: source, enumerable: false, configurable: true }); }

/**
 * `trustPolicy`/`authority` specifically may also carry `humanName` — the
 * SETUP-1 human-readable label some operators' external `trust-policy.json`
 * already carries (mirrors `po-approval-proof.mjs`'s `ownTrustPolicy`). It is
 * never part of what is cryptographically checked here, so its presence must
 * not fail-close a genuinely valid trust policy; any OTHER unrecognised extra
 * key still must.
 */
const ownTrustPolicy = (value) => own(value, ["keyReference", "publicKeySha256"]) || own(value, ["keyReference", "publicKeySha256", "humanName"]);

export const SHA = /^[a-f0-9]{64}$/u;

/**
 * NVA-SWEEP-F2: `sign-intent --request` is deliberately scoped to this repository's
 * OWN `scratch/` tree, not "anywhere inside the repository" -- the one hand-off
 * location an agent session may write to directly (templates/prompts/agent-
 * obligations.md SS3: guard-devplan's exempt prefixes) and the PO's own unguarded
 * shell already reaches alongside the external `--directory`, with no guard-boundary
 * change. Returns the repo-relative path (posix-separated, always starting
 * `scratch/` or exactly `scratch`) on success, `null` on anything else -- outside the
 * repository, equal to the repository root itself, or inside the repository but
 * outside `scratch/`. Mirrors outside()'s own win32/posix relative-path handling
 * (same drive-letter/backslash care) rather than a second, naive comparison.
 */
export function repoScratchRelativePath(repoRoot, path, platform = process.platform) {
  const api = platform === "win32" ? win32Path : posixPath;
  const root = api.resolve(repoRoot); const target = api.resolve(path);
  const raw = api.relative(root, target);
  const rel = platform === "win32" ? raw.split("\\").join("/") : raw;
  if (rel === "" || rel === ".." || rel.startsWith("../") || api.isAbsolute(rel)) return null;
  return rel === "scratch" || rel.startsWith("scratch/") ? rel : null;
}

/**
 * NVA-SWEEP-F2: derives the sibling proof/signer path next to a `--request` file by
 * substituting the FIRST occurrence of "request" in its basename (never its
 * directory, so a `scratch/reconcile-request/` directory segment is left alone) --
 * `scratch/reconcile-request-42.json` yields `scratch/reconcile-proof-42.json` for
 * `replacement === "proof"`. Returns `null` when the basename carries no such
 * literal (nothing to substitute), so the caller fails closed instead of silently
 * writing back to the request's own path.
 */
export function scratchSiblingPath(requestPath, replacement) {
  const dir = dirname(requestPath); const base = basename(requestPath);
  if (!base.includes("request")) return null;
  return join(dir, base.replace("request", replacement));
}

export function json(path) { return JSON.parse(readFileSync(path, "utf8")); }

// SETUP-1: the human types their name ONCE, at key creation, rather than on every
// approval -- approvals happen every push/deploy while a key is created rarely, so
// re-prompting for a name that never changes would be repeated friction for no benefit.
// It becomes a field of the key's OWN local authority record (never the proof itself,
// whose exact 5-key shape is a contract shared by every verifier -- see signIntentIntoProof).
export function localAuthority(publicKey, keyReference, humanName) {
  return { ...publicKeyPolicy(publicKey, keyReference), humanName };
}

// FIXTURE-2: shared by every branch of `setup` that is about to WRITE a brand-new
// authority record (no record exists yet, so there is nothing to read a name from) --
// the fresh-generation branch and the branch that recovers an authority for keys that
// already exist on disk without one. A branch that already has an authority record on
// disk reads its stored name instead; see runHumanApproval's "setup" handling.
export const SETUP_NEW_AUTHORITY_NEEDS_NAME = 'setup requires --human-name "<the human this key\'s approvals will be attributed to>": no PO authority record exists yet to read a name from.';

/**
 * The agent-side half of a push approval must never need to name the human's
 * external key directory. `authorize-critical` mirrors the public request,
 * proof, and authority it has just produced into the repository's scratch
 * directory; push preparation consumes these exact names.
 */
export function criticalPushScratchArtifactPaths(repository, gitCommonDir = repository) {
  return criticalScratchArtifactPaths(repository, gitCommonDir, "push");
}

/**
 * C18-11 (AC-262): the same mirror for every critical signing kind, so the agent reads
 * the request, proof, authority and signer from scratch/ instead of the PO pasting them
 * into the chat. The push names stay byte-identical (`critical-push-<name>-<fp>.json`).
 */
export function criticalScratchArtifactPaths(repository, gitCommonDir = repository, kind = "push") {
  if (!/^[a-z][a-z0-9-]*$/u.test(String(kind))) fail("critical scratch artifacts require a plain lowercase kind name");
  const root = resolve(repository);
  const fingerprint = derivePoGateRepositoryFingerprint({
    gitCommonDir: gitCommonDir ?? root,
    primaryRoot: root,
  }).slice(0, 12);
  const scratch = join(root, "scratch");
  return {
    request: join(scratch, `critical-${kind}-request-${fingerprint}.json`),
    proof: join(scratch, `critical-${kind}-proof-${fingerprint}.json`),
    authority: join(scratch, `critical-${kind}-authority-${fingerprint}.json`),
    signer: join(scratch, `critical-${kind}-signer-${fingerprint}.json`),
  };
}

/**
 * The three fork-disposition commands (ADR-0072). They are a sibling of the
 * `-critical` trio, not a fourth `--kind` for it: a fork disposition's subject
 * is DERIVED from the fork that actually exists, so the parameters that locate
 * that fork replace the ones `prepare-critical` accepts verbatim.
 */
export const FORK_DISPOSITION_COMMANDS = new Set(["prepare-fork-disposition", "approve-fork-disposition", "verify-fork-disposition"]);

export const HUMAN_SIGNING_COMMANDS = Object.freeze([
  "setup",
  "approve",
  "approve-all",
  "approve-critical",
  "authorize-critical",
  "sign-intent",
  "approve-fork-disposition",
]);
