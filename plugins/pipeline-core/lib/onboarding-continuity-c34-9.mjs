// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-9" (layer 8), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomUUID } from "node:crypto";
import { derivePatterns, inspectAddedLines } from "./check-private-identifiers-core.mjs";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { applyBoundDesignLineEndings, planBoundDesignLineEndings } from "./bound-design-line-endings.mjs";
import { hasGeneratedCriterionPlaceholder } from "./design-authoring.mjs";
import { PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER, PRD_ACKNOWLEDGEMENT_MARKER, TECHNICAL_SPEC_MARKER } from "./po-gate-authority.mjs";
import { readMachinePlane } from "./machine-plane.mjs";
import { resolveGitCommonDir } from "./guard-dispatch-budget-core.mjs";
import { resolveRepoScopedDirectory } from "./po-key-directory.mjs";
import { KickoffError, SHA256_RE, absoluteProjectPath, acquireLock, assertPhysicalChain, authorityPaths, canonicalJson, canonicalSha256, defaultGitSpawn, fail, fsyncDirectory, isObject, observeOptionalProjectFile, physicalRoot, readPhysicalFile, releaseLock, resolvePrivate, sha256, unlinkOwned, writeExclusiveSynced } from "./onboarding-continuity-support.mjs";
import { BOOTSTRAP_ACKNOWLEDGEMENT_RECEIPT_SCHEMA, BOOTSTRAP_ACKNOWLEDGEMENT_REQUEST_SCHEMA, DEFAULT_ONBOARDING_SCRIPT, DESIGN_INPUT_RECAPTURE_APPLY_SCHEMA, DESIGN_INPUT_RECAPTURE_KIND, DESIGN_INPUT_RECAPTURE_PLAN_SCHEMA, HISTORY_BASENAME, KICKOFF_HISTORY_SCHEMA, observeDetailed, validateHistory } from "./onboarding-continuity-c34-1.mjs";
import { expectedHistoryBytes } from "./onboarding-continuity-c34-5.mjs";
import { INTAKE_CHECKPOINT_LOCK_SCHEMA, buildKickoffPromotionPlan, deriveIntakeFeatureId, intakeDesignDirname, readOnboardingIntakeCheckpoint, resolveBootstrapBindInputs } from "./onboarding-continuity-c34-7.mjs";
import { INTAKE_AUTHORING_COPY_IGNORE_RULE, INTAKE_GENERATE_APPLY_SCHEMA, INTAKE_GENERATE_PLAN_SCHEMA, INTAKE_GENERATE_READY_STATES, SimulatedIntakeGenerateCrash, applyIntakeCheckpointMutation, buildIntakeDesignInputContent, buildIntakePrdContent, buildIntakeSpecContent, ensurePhysicalParent, intakeAuthoringCopyPath, intakeDataSha256, intakeGenerateApplyAction, readIntakeMaterialInputChunks, renderIntakeDesignQuestionsSection, renderIntakeMaterialInputSection } from "./onboarding-continuity-c34-8.mjs";

function buildOnboardingIntakeGeneratePlan({
  rootDir, runner, repositoryCapability = "local", spawn = defaultGitSpawn, privateIdentifierPatterns = null,
} = {}) {
  const observed = readOnboardingIntakeCheckpoint({ rootDir, repositoryCapability, spawn });
  if (observed.status !== "present") {
    fail("INTAKE-GENERATE-PRECONDITION", "intake staging generation requires an existing checkpoint");
  }
  const checkpoint = observed.value;
  if (!INTAKE_GENERATE_READY_STATES.has(checkpoint.transactionState)) {
    fail("INTAKE-GENERATE-PRECONDITION", "intake staging generation requires transactionState ready-to-generate or generated");
  }
  // The chunks are read for their evidence-integrity check and their digests only:
  // no tracked target repeats their text. The private source chunks remain
  // untouched and are still returned verbatim by readOnboardingIntakeMaterialInput()
  // across a restart.
  const chunks = readIntakeMaterialInputChunks(observed.paths, checkpoint);
  const featureId = deriveIntakeFeatureId(checkpoint);
  const designInputContent = buildIntakeDesignInputContent(checkpoint, chunks);
  const designInputSha256 = sha256(Buffer.from(designInputContent, "utf8"));
  // NVA-BL-INTAKEBIND-1: spec content (and its sha256) must be computed BEFORE
  // the PRD, because the PRD's own technical-spec-sha256 marker (AC-1) must
  // bind to the real generated spec's bytes -- the same sha256 the spec
  // target below carries, never re-derived independently.
  const specContent = buildIntakeSpecContent(checkpoint, featureId, designInputSha256);
  const specSha256 = sha256(Buffer.from(specContent, "utf8"));
  const prdContent = buildIntakePrdContent(checkpoint, featureId, designInputSha256, specSha256);
  const designDirectory = intakeDesignDirname(featureId);
  const targets = {
    designInput: {
      path: `${designDirectory}/design-input.md`,
      afterSha256: designInputSha256,
      content: designInputContent,
    },
    prd: {
      path: `${designDirectory}/prd_${featureId}.md`,
      afterSha256: sha256(Buffer.from(prdContent, "utf8")),
      content: prdContent,
    },
    spec: {
      path: `${designDirectory}/spec.md`,
      afterSha256: specSha256,
      content: specContent,
    },
  };
  const binding = {
    schema: INTAKE_GENERATE_PLAN_SCHEMA,
    root: observed.paths.root,
    repositoryCapability,
    featureId,
    checkpointDataSha256: intakeDataSha256(checkpoint),
    targets,
  };
  const planSha256 = canonicalSha256(binding);
  // The authoring copy is deliberately OUTSIDE `binding` and `targets`: it is never
  // part of a digest, line-ending preparation, binding or promotion, and the plan
  // carries only this descriptor (never the material).
  const authoringCopy = observeIntakeAuthoringCopyAdmission({
    root: binding.root, featureId, repositoryCapability, spawn,
  });
  const warnings = intakePrivateIdentifierWarnings({ root: binding.root, targets, spawn, patterns: privateIdentifierPatterns });
  return {
    ...binding, planSha256, authoringCopy, nextAction: intakeGenerateApplyAction(binding.root, planSha256, runner),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

// An early, typed hint -- never a gate -- that a generated text holds what the pre-commit hook
// (scripts/check-private-identifiers.mjs) will refuse. It reuses that detector's exports and
// reports category and target names only, never the matched value. Any failure is silent.
export function intakePrivateIdentifierFindings({ root, targets, spawn, patterns }) {
  let active = patterns;
  if (!active) {
    const configured = spawn("git", ["config", "--get", "user.email"], { cwd: root, encoding: "utf8", shell: false });
    const email = configured?.status === 0 ? String(configured.stdout).trim() || null : null;
    // In a Git worktree `.git` is a pointer file: the private state lives under the Git common directory (C68 S1).
    const dotGit = join(root, ".git");
    const gitDir = lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() ? (resolveGitCommonDir(root) ?? dotGit) : dotGit;
    const patternFile = join(gitDir, "agent-pipeline", "private-identity-patterns.json");
    active = derivePatterns({
      email, localPatterns: existsSync(patternFile) ? JSON.parse(readFileSync(patternFile, "utf8")) : [],
    });
  }
  const categories = new Set();
  const matched = [];
  for (const target of Object.values(targets)) {
    const found = inspectAddedLines(target.content.split("\n").map((line) => `+${line}`).join("\n"), active);
    if (found.size === 0) continue;
    for (const category of found.keys()) categories.add(category);
    matched.push(basename(target.path));
  }
  if (matched.length === 0) return [];
  return [{
    code: "INTAKE-PRIVATE-IDENTIFIER",
    categories: [...categories].sort(),
    targets: matched,
    remedy: "Remove the identifier from the answer or from the question text, or record the answer privately, before the apply step; the pre-commit hook refuses the commit otherwise.",
  }];
}

// An advisory reader: an unreadable pattern file costs the warning, never the intake.
function intakePrivateIdentifierWarnings(options) {
  try { return intakePrivateIdentifierFindings(options); } catch { return []; }
}

// Greenfield 2026-11-08 (Codex): a design-input.md generated before the projection removed an address was bound, could not be committed,
// and no route could replace it (the file is immutable evidence, reopen-design records no capture). This is that one route: the new bytes
// are never authored, they are regenerated from the lossless private intake by the current projection, and the capture they replace stays
// in the history. It does not touch the PRD, the Spec or their reviews.
function designInputRecaptureFacts({ rootDir, repositoryCapability, spawn, privateIdentifierPatterns }) {
  const observed = observeDetailed({ rootDir, repositoryCapability, spawn });
  if (observed.error !== undefined) fail("DESIGN-INPUT-RECAPTURE-UNAVAILABLE", `the private onboarding history is not readable (${observed.error.code ?? "unknown"})`);
  const entries = Array.isArray(observed.history?.transactions) ? observed.history.transactions : [];
  const captured = [...entries].reverse().find((entry) => typeof entry.designInputPath === "string" && SHA256_RE.test(entry.designInputSha256 ?? ""));
  if (captured === undefined) fail("DESIGN-INPUT-RECAPTURE-NO-CAPTURE", "no design-input capture is recorded for this project");
  const intake = readOnboardingIntakeCheckpoint({ rootDir: observed.root, repositoryCapability, spawn });
  const generated = intake.status === "present" ? intake.value.generated : null;
  if (!isObject(generated)) fail("DESIGN-INPUT-RECAPTURE-NO-INTAKE", "only a design input generated from the private intake can be regenerated; restore the captured bytes instead");
  const replaced = entries.filter((entry) => entry.kind === DESIGN_INPUT_RECAPTURE_KIND).map((entry) => entry.previousDesignInputSha256);
  if (![captured.designInputSha256, ...replaced].includes(generated.designInputSha256)) {
    fail("DESIGN-INPUT-RECAPTURE-NOT-DERIVED", "the captured design input was not generated from this private intake; restore the captured bytes instead");
  }
  const content = buildIntakeDesignInputContent(intake.value, readIntakeMaterialInputChunks(intake.paths, intake.value));
  // Unlike the advisory intake warning, this writes tracked bytes: a detector that cannot run refuses.
  let warning;
  try {
    [warning] = intakePrivateIdentifierFindings({
      root: observed.root, targets: { designInput: { path: captured.designInputPath, content } }, spawn, patterns: privateIdentifierPatterns,
    });
  } catch {
    fail("DESIGN-INPUT-RECAPTURE-SCAN-UNAVAILABLE", "the private-identifier check could not run, so the regenerated file was not accepted");
  }
  if (warning !== undefined) {
    fail("DESIGN-INPUT-RECAPTURE-STILL-PRIVATE", `the regenerated file still holds a private identifier (${warning.categories.join(", ")}); the projection cannot remove it, so nothing was changed`);
  }
  const bytes = Buffer.from(content, "utf8");
  return { root: observed.root, entries, captured, bytes, designInputSha256: sha256(bytes), current: observeOptionalProjectFile(observed.root, captured.designInputPath, "design input") };
}

function designInputRecapturePlan(facts) {
  const { captured, entries, designInputSha256, current } = facts;
  if (designInputSha256 === captured.designInputSha256) fail("DESIGN-INPUT-RECAPTURE-NOT-NEEDED", "the captured design input already is the current projection of the private intake");
  if (current.status !== "present" || ![captured.designInputSha256, designInputSha256].includes(current.sha256)) {
    fail("DESIGN-INPUT-RECAPTURE-FILE-DRIFT", `${captured.designInputPath} is neither the captured nor the regenerated bytes; restore the captured bytes first`);
  }
  const body = {
    schema: DESIGN_INPUT_RECAPTURE_PLAN_SCHEMA, featureId: captured.featureId, designInputPath: captured.designInputPath,
    previousDesignInputSha256: captured.designInputSha256, designInputSha256, previousTransactionSha256: entries.at(-1).transactionSha256,
  };
  return { ...body, planSha256: canonicalSha256(body) };
}

export function planDesignInputRecapture({ rootDir, repositoryCapability = "local", spawn = defaultGitSpawn, privateIdentifierPatterns = null } = {}) {
  return designInputRecapturePlan(designInputRecaptureFacts({ rootDir, repositoryCapability, spawn, privateIdentifierPatterns }));
}

export function applyDesignInputRecapture({
  rootDir, expectedPlanSha256, repositoryCapability = "local", spawn = defaultGitSpawn, privateIdentifierPatterns = null,
} = {}) {
  if (!SHA256_RE.test(expectedPlanSha256 ?? "")) fail("DESIGN-INPUT-RECAPTURE-PLAN-DIGEST", "the plan digest is malformed");
  const root = physicalRoot(rootDir);
  const privatePaths = resolvePrivate(root, repositoryCapability, { create: false, spawn });
  const statePath = absoluteProjectPath(root, authorityPaths(root).state, "Pipeline machine state");
  const token = `design-input-recapture-${expectedPlanSha256.slice(0, 32)}`;
  const lockOptions = { nowMs: Date.now, lockStaleMs: 30_000 };
  const stateLock = acquireLock(`${statePath}.lock`, "pipeline.continuity-lock.v0", token, lockOptions);
  let privateLock;
  try {
    privateLock = acquireLock(join(privatePaths.directory, ".kickoff-writer.lock"), "pipeline.codex-onboarding-kickoff-lock.v1", token, lockOptions);
    const facts = designInputRecaptureFacts({ rootDir: root, repositoryCapability, spawn, privateIdentifierPatterns });
    const last = facts.entries.at(-1);
    const report = (status, mutated, entry) => ({
      schema: DESIGN_INPUT_RECAPTURE_APPLY_SCHEMA, status, mutated, planSha256: expectedPlanSha256, designInputPath: entry.designInputPath,
      previousDesignInputSha256: entry.previousDesignInputSha256, designInputSha256: entry.designInputSha256,
    });
    if (last?.kind === DESIGN_INPUT_RECAPTURE_KIND && last.transactionSha256 === expectedPlanSha256 && facts.current.sha256 === last.designInputSha256) {
      return report("replayed", false, last);
    }
    const plan = designInputRecapturePlan(facts);
    if (plan.planSha256 !== expectedPlanSha256) fail("DESIGN-INPUT-RECAPTURE-PLAN-STALE", "the project changed after this plan was made; run recapture-design-input again");
    const entry = {
      kind: DESIGN_INPUT_RECAPTURE_KIND, transactionSha256: plan.planSha256, previousTransactionSha256: plan.previousTransactionSha256, featureId: plan.featureId,
      designInputPath: plan.designInputPath, designInputSha256: plan.designInputSha256, previousDesignInputSha256: plan.previousDesignInputSha256,
    };
    const history = { schema: KICKOFF_HISTORY_SCHEMA, transactions: [...facts.entries, entry] };
    validateHistory(history);
    const suffix = randomUUID().replaceAll("-", "");
    // The file first: a stop between the two writes leaves the new bytes with the old capture, which the same plan digest finishes.
    if (facts.current.sha256 !== plan.designInputSha256) {
      const target = absoluteProjectPath(root, plan.designInputPath, "design input");
      assertPhysicalChain(root, target);
      const temporary = join(dirname(target), `.${basename(target)}.recapture-${suffix}.tmp`);
      writeExclusiveSynced(temporary, facts.bytes, 0o644);
      renameSync(temporary, target);
      fsyncDirectory(dirname(target));
    }
    const historyPath = join(privatePaths.directory, HISTORY_BASENAME);
    const historyTemporary = join(dirname(historyPath), `.${HISTORY_BASENAME}.recapture-${suffix}.tmp`);
    writeExclusiveSynced(historyTemporary, expectedHistoryBytes(history), 0o600);
    renameSync(historyTemporary, historyPath);
    fsyncDirectory(dirname(historyPath));
    return report("applied", true, entry);
  } finally {
    if (privateLock) releaseLock(privateLock);
    releaseLock(stateLock);
  }
}

// The private authoring copy is admitted ONLY when its path is git-ignored in the target
// repository. Anything but a positive answer writes no copy and names why, with a typed code.
function observeIntakeAuthoringCopyAdmission({ root, featureId, repositoryCapability, spawn }) {
  const base = { path: intakeAuthoringCopyPath(featureId), requiredIgnoreRule: INTAKE_AUTHORING_COPY_IGNORE_RULE };
  if (repositoryCapability !== "local") {
    return { ...base, status: "will-not-write", code: "INTAKE-AUTHORING-COPY-IGNORE-UNVERIFIABLE" };
  }
  let probe = null;
  try {
    probe = spawn("git", ["check-ignore", "-q", "--", base.path], { cwd: root, encoding: "utf8", shell: false });
  } catch {
    probe = null;
  }
  if (probe?.status === 0) return { ...base, status: "will-write", code: null };
  return {
    ...base,
    status: "will-not-write",
    code: probe?.status === 1 ? "INTAKE-AUTHORING-COPY-NOT-IGNORED" : "INTAKE-AUTHORING-COPY-IGNORE-UNVERIFIABLE",
  };
}

function renderIntakeAuthoringCopy(checkpoint, featureId, chunks) {
  return [
    "<!-- PRIVATE AUTHORING COPY (git-ignored). Never commit, bind, digest or promote this file. -->",
    "",
    `# Private authoring copy -- ${featureId}`,
    "",
    `- Intake data: sha256:${intakeDataSha256(checkpoint)}`,
    "",
    "## Captured material input (verbatim, in capture order)",
    "",
    renderIntakeMaterialInputSection(chunks),
    "## Design questions and answers",
    "",
    renderIntakeDesignQuestionsSection(checkpoint.designQuestions),
    "",
  ].join("\n");
}

// Writes the verbatim material plus the questions and answers to the git-ignored path the
// plan admitted (mode 0600). Write-if-different, so a replay is a no-op. A refusal or a
// failed write never blocks the tracked design package: it is reported with a typed code.
function writeIntakeAuthoringCopy(plan, { rootDir, repositoryCapability, spawn, deps = {} }) {
  const descriptor = plan.authoringCopy;
  if (descriptor.status !== "will-write") return { ...descriptor, status: "not-written" };
  try {
    const observed = readOnboardingIntakeCheckpoint({ rootDir, repositoryCapability, spawn });
    if (observed.status !== "present") return { ...descriptor, status: "not-written", code: "INTAKE-AUTHORING-COPY-WRITE-FAILED" };
    const chunks = readIntakeMaterialInputChunks(observed.paths, observed.value);
    const bytes = Buffer.from(renderIntakeAuthoringCopy(observed.value, plan.featureId, chunks), "utf8");
    const absolute = join(plan.root, ...descriptor.path.split("/"));
    try {
      assertPhysicalChain(plan.root, absolute);
    } catch {
      return { ...descriptor, status: "not-written", code: "INTAKE-AUTHORING-COPY-PATH-UNSAFE" };
    }
    let directory = plan.root;
    for (const part of dirname(descriptor.path).split("/")) {
      const parent = directory;
      directory = join(directory, part);
      if (!existsSync(directory)) {
        mkdirSync(directory, { mode: 0o700 });
        fsyncDirectory(parent);
      }
    }
    if (existsSync(absolute) && sha256(readPhysicalFile(absolute, "intake authoring copy")) === sha256(bytes)) {
      return { ...descriptor, status: "unchanged" };
    }
    const suffix = String((deps.randomUUID ?? randomUUID)()).replaceAll("-", "");
    const temporary = join(directory, `.material.md.staging-${suffix}.tmp`);
    let record = writeExclusiveSynced(temporary, bytes, 0o600);
    try {
      renameSync(temporary, absolute);
      record = null;
      fsyncDirectory(directory);
    } finally {
      if (record) { try { unlinkOwned(record); } catch {} }
    }
    return { ...descriptor, status: "written" };
  } catch {
    return { ...descriptor, status: "not-written", code: "INTAKE-AUTHORING-COPY-WRITE-FAILED" };
  }
}

export function planOnboardingIntakeGenerate(options = {}) {
  return buildOnboardingIntakeGeneratePlan(options);
}

// NVA-INTAKESPECS-1: `specs/` is the repository's own design-package root (ADR-0045) and,
// unlike the former `project/` precondition, is created here when absent rather than demanded
// of the caller -- a greenfield repository legitimately has no specs/ yet, and refusing to
// create it would reintroduce a dead end on the very first onboarding.
function ensureIntakeDesignDirectory(root, featureId) {
  const specsDirectory = join(root, "specs");
  if (!existsSync(specsDirectory)) {
    mkdirSync(specsDirectory, { mode: 0o755 });
    fsyncDirectory(root);
  }
  const designDirectory = join(root, ...intakeDesignDirname(featureId).split("/"));
  if (existsSync(designDirectory)) return designDirectory;
  mkdirSync(designDirectory, { mode: 0o755 });
  fsyncDirectory(specsDirectory);
  return designDirectory;
}

/**
 * Single-target, content-addressed write-if-different for one staging file.
 * Reuses writeExclusiveSynced()/fsyncDirectory()/unlinkOwned() unchanged
 * (SSc.1's building block, applied here to project/.onboarding-staging/
 * instead of the private checkpoint directory). `key` names the fault-hook
 * points ("designInput"/"prd"/"spec") independently of the target's actual
 * basename, which for the PRD varies with the derived featureId.
 */
function writeIntakeStagingTargetIfDifferent(root, stagingDirectory, key, target, deps = {}) {
  const absolute = join(root, target.path);
  const bytes = Buffer.from(target.content, "utf8");
  const fault = (point) => {
    if (deps.crashAt === point) throw new SimulatedIntakeGenerateCrash(point);
    (deps.fault ?? (() => {}))(point);
  };
  if (existsSync(absolute)) {
    const current = readPhysicalFile(absolute, "intake staging target");
    if (sha256(current) === target.afterSha256) return { path: target.path, wrote: false };
  }
  const suffixSource = (deps.randomUUID ?? randomUUID)();
  if (typeof suffixSource !== "string" || !/^[a-f0-9-]{32,64}$/iu.test(suffixSource)) {
    fail("INTAKE-CHECKPOINT-RANDOM-UNAVAILABLE", "intake staging temporary-name source is invalid");
  }
  const temporary = join(stagingDirectory, `.${basename(target.path)}.staging-${suffixSource.replaceAll("-", "")}.tmp`);
  let temporaryRecord;
  let renamed = false;
  try {
    temporaryRecord = writeExclusiveSynced(temporary, bytes, 0o644);
    fault(`${key}-temp-fsync`);
    renameSync(temporary, absolute);
    temporaryRecord = null;
    renamed = true;
    fault(`${key}-rename`);
    fsyncDirectory(stagingDirectory);
    fault(`${key}-directory-fsync`);
    return { path: target.path, wrote: true };
  } catch (error) {
    if (error instanceof SimulatedIntakeGenerateCrash) {
      throw new KickoffError("INTAKE-GENERATE-SIMULATED-CRASH", `simulated crash at ${error.message}`, {
        committed: renamed ? true : (temporaryRecord ? null : false),
      });
    }
    if (temporaryRecord) { try { unlinkOwned(temporaryRecord); } catch {} }
    if (error instanceof KickoffError) throw error;
    fail("INTAKE-GENERATE-WRITE-FAILED", "intake staging target write failed");
  }
}

/**
 * Step 4: reads the checkpoint, deterministically derives staging bytes, and
 * write-if-different's each of the three targets before recording `generated`
 * on the checkpoint (design SSa.5 point 4). Ordered like capture's own
 * evidence-before-entry discipline: staging bytes are written FIRST (harmless
 * if a crash strands the checkpoint update, since the very next call
 * recomputes the identical bytes and finds them already correct), the
 * checkpoint mutation is the sole commit point.
 */
export function applyOnboardingIntakeGenerate(options = {}) {
  // The tracked package (and the checkpoint commit) comes first and is unchanged by the
  // authoring copy; the private authoring copy is then written write-if-different from the
  // same pure plan, so a replay (or a later-added ignore rule) converges on it.
  const result = applyOnboardingIntakeGenerateTracked(options);
  const { rootDir, repositoryCapability = "local", deps = {} } = options;
  const spawn = deps.spawn ?? defaultGitSpawn;
  const plan = buildOnboardingIntakeGeneratePlan({ rootDir, repositoryCapability, spawn });
  return { ...result, authoringCopy: writeIntakeAuthoringCopy(plan, { rootDir, repositoryCapability, spawn, deps }) };
}

function applyOnboardingIntakeGenerateTracked({
  rootDir, repositoryCapability = "local", expectedPlanSha256, activate = false, deps = {},
} = {}) {
  if (activate !== true) fail("INTAKE-GENERATE-ACTIVATION-REQUIRED", "intake staging generation requires explicit activation");
  const spawn = deps.spawn ?? defaultGitSpawn;
  let plan = buildOnboardingIntakeGeneratePlan({ rootDir, repositoryCapability, spawn });
  if (!SHA256_RE.test(expectedPlanSha256 ?? "") || plan.planSha256 !== expectedPlanSha256) {
    fail("INTAKE-GENERATE-PLAN-DIGEST", "intake staging generation plan digest does not match");
  }
  // Normalize the exact target paths before the authoritative plan is
  // re-derived and its generated-document hashes are consumed by the writer.
  // This is deliberately local to an activated apply; read-only planning and
  // inspection never changes repository configuration.
  const lineEndingRequest = {
    projectDir: plan.root,
    filePaths: Object.values(plan.targets).map((target) => target.path),
  };
  // Tests with an injected Git/process dependency may provide the matching
  // preparer seam. The CLI has no flag or environment route to this seam; its
  // default path always plans and applies the real repo-local Git setting.
  // A host-managed root has no writable repository configuration to prepare:
  // the host owns Git and the root's `.git` is an empty read-only directory by
  // design, so the probe would fail closed on a repository that does not
  // exist. The preparation runs only for a local repository capability.
  const lineEndingApplied = plan.repositoryCapability !== "local"
    ? { ok: true, skipped: true }
    : typeof deps.prepareBoundDesignLineEndings === "function"
      ? deps.prepareBoundDesignLineEndings(lineEndingRequest)
      : (() => {
        const lineEndingPlan = planBoundDesignLineEndings(lineEndingRequest);
        if (!lineEndingPlan.ok) return lineEndingPlan;
        return applyBoundDesignLineEndings(lineEndingPlan);
      })();
  if (!lineEndingApplied.ok) fail("INTAKE-GENERATE-LINE-ENDINGS-REFUSED",
    `design document line-ending preparation failed: ${lineEndingApplied.code}`);
  plan = buildOnboardingIntakeGeneratePlan({ rootDir, repositoryCapability, spawn });
  if (plan.planSha256 !== expectedPlanSha256) {
    fail("INTAKE-GENERATE-PLAN-DRIFT", "intake staging plan changed after repository line-ending preparation");
  }
  const stagingDirectory = ensureIntakeDesignDirectory(plan.root, plan.featureId);
  const targets = {
    designInput: writeIntakeStagingTargetIfDifferent(plan.root, stagingDirectory, "designInput", plan.targets.designInput, deps),
    prd: writeIntakeStagingTargetIfDifferent(plan.root, stagingDirectory, "prd", plan.targets.prd, deps),
    spec: writeIntakeStagingTargetIfDifferent(plan.root, stagingDirectory, "spec", plan.targets.spec, deps),
  };
  const nowIso = deps.now ? deps.now() : new Date().toISOString();
  const nextGenerated = {
    designInputSha256: plan.targets.designInput.afterSha256,
    prdSha256: plan.targets.prd.afterSha256,
    specSha256: plan.targets.spec.afterSha256,
    generatedAt: nowIso,
  };
  const result = applyIntakeCheckpointMutation({
    rootDir, repositoryCapability, deps,
    mutate: (observed) => {
      if (observed.status !== "present") fail("INTAKE-GENERATE-PRECONDITION", "intake staging generation requires an existing checkpoint");
      const base = observed.value;
      if (intakeDataSha256(base) !== plan.checkpointDataSha256) {
        fail("INTAKE-GENERATE-CAS-DRIFT", "intake checkpoint changed since the staging plan was built");
      }
      if (!INTAKE_GENERATE_READY_STATES.has(base.transactionState)) {
        fail("INTAKE-GENERATE-PRECONDITION", "intake staging generation requires transactionState ready-to-generate or generated");
      }
      // Compare content hashes only, never generatedAt: a genuine replay call
      // stamps a DIFFERENT wall-clock time than the original (fresh nowIso
      // per call), so comparing the full object would make every true replay
      // look like a change and defeat the "same revision -> true no-op"
      // requirement (design SSc.2).
      const sameGenerated = base.generated !== null
        && base.generated.designInputSha256 === nextGenerated.designInputSha256
        && base.generated.prdSha256 === nextGenerated.prdSha256
        && base.generated.specSha256 === nextGenerated.specSha256;
      if (base.transactionState === "generated" && sameGenerated) return null;
      const { contentSha256: dropSha, ...baseUnsigned } = base;
      void dropSha;
      return {
        ...baseUnsigned,
        revision: base.revision + 1,
        updatedAt: nowIso,
        generated: nextGenerated,
        transactionState: "generated",
      };
    },
  });
  return {
    schema: INTAKE_GENERATE_APPLY_SCHEMA,
    root: result.paths.root,
    mutated: result.mutated,
    featureId: plan.featureId,
    targets,
    checkpoint: result.value,
  };
}

// NVA-R-STAGINGACK: coordinator-sourced binding (bootstrap-bind-apply) is the
function specMarkerFile(root, relativePath) {
  const path = absoluteProjectPath(root, relativePath, "staging marker document");
  assertPhysicalChain(root, path, { leafMayBeAbsent: false });
  const identity = (info) => ({ dev: String(info.dev), ino: String(info.ino), mode: info.mode,
    nlink: info.nlink, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs });
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || before.size > 16 * 1024 * 1024) fail("INTAKE-SPEC-MARKER-FILE", "staging document is not a bounded single-link regular file");
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(fd);
    if (!opened.isFile() || canonicalJson(identity(opened)) !== canonicalJson(identity(before))) {
      fail("INTAKE-SPEC-MARKER-IDENTITY", "staging document changed before read");
    }
    const buffer = Buffer.alloc(before.size + 1);
    let used = 0;
    while (used < buffer.length) {
      const count = readSync(fd, buffer, used, buffer.length - used, used);
      if (count === 0) break;
      used += count;
    }
    const bytes = buffer.subarray(0, used);
    assertPhysicalChain(root, path, { leafMayBeAbsent: false });
    if (bytes.length !== before.size || canonicalJson(identity(fstatSync(fd))) !== canonicalJson(identity(before))
      || canonicalJson(identity(lstatSync(path))) !== canonicalJson(identity(before))) {
      fail("INTAKE-SPEC-MARKER-IDENTITY", "staging document changed during read");
    }
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { fail("INTAKE-SPEC-MARKER-ENCODING", "staging document is not valid UTF-8"); }
    return {path: relativePath, sha256: sha256(bytes), identity: identity(before), bytes, text};
  } finally { if (fd !== undefined) closeSync(fd); }
}

function specMarkerObservation(options) {
  const detailed = observeDetailed(options);
  if (detailed.continuity.status !== "absent-pristine") {
    // C75 GW-2 (greenfield 070_15, Claude on Windows): the refusal named no route, so the agent hashed the Spec by hand and read plugin sources.
    fail("INTAKE-SPEC-MARKER-AUTHORITY", `mechanical staging repair requires absent-pristine continuity (found ${detailed.continuity.status}); for a bound draft package, run \`pipeline-state.mjs submit-plan\`: it seals the current Spec digest into the draft PRD itself (commit the PRD, then run submit-plan again); for an approved plan the route is reopen-design`);
  }
  const resolved = resolveBootstrapBindInputs(options);
  const checkpoint = readOnboardingIntakeCheckpoint(options);
  const selected = authorityPaths(resolved.root);
  const calibration = specMarkerFile(resolved.root, selected.calibration);
  const prd = specMarkerFile(resolved.root, resolved.prdPath);
  const spec = specMarkerFile(resolved.root, resolved.specPath);
  if ([...prd.text.matchAll(PRD_ACKNOWLEDGEMENT_MARKER)].length !== 0) {
    fail("INTAKE-SPEC-MARKER-ACKNOWLEDGED", "mechanical repair cannot alter an acknowledged staging PRD");
  }
  const matches = [...prd.text.matchAll(TECHNICAL_SPEC_MARKER)];
  const declarations = [...prd.text.matchAll(/<!--\s*technical-spec-sha256\s*:/gu)];
  if (matches.length !== 1 || declarations.length !== 1) {
    fail("INTAKE-SPEC-MARKER-GRAMMAR", "staging PRD requires exactly one valid technical Spec marker");
  }
  const match = matches[0], offset = match.index + match[0].indexOf(match[1]);
  const next = Buffer.from(prd.text.slice(0, offset) + spec.sha256 + prd.text.slice(offset + 64), "utf8");
  const publicFile = file => ({path: file.path, sha256: file.sha256, identity: file.identity});
  const binding = {schema: "pipeline.onboarding-intake-spec-marker-plan.v1", root: resolved.root,
    repositoryCapability: options.repositoryCapability ?? "local", featureId: resolved.featureId,
    checkpoint: {revision: checkpoint.value.revision, sha256: checkpoint.sha256},
    continuity: detailed.continuity, calibration: publicFile(calibration),
    prd: {...publicFile(prd), postSha256: sha256(next)}, spec: publicFile(spec)};
  return {binding, planSha256: canonicalSha256(binding), next, checkpointPaths: checkpoint.paths};
}

export function planOnboardingIntakeSpecMarker(options = {}) {
  const observed = specMarkerObservation(options);
  const repair = observed.binding.prd.sha256 !== observed.binding.prd.postSha256;
  const argv = [DEFAULT_ONBOARDING_SCRIPT, "intake-spec-marker-apply", "--root", observed.binding.root,
    "--plan-sha256", observed.planSha256, "--activate"];
  if (options.runner !== undefined) {
    if (!["codex", "claude", "antigravity"].includes(options.runner)) fail("INTAKE-SPEC-MARKER-RUNNER", "marker action runner is invalid");
    argv.push("--runner", options.runner);
  }
  if (options.intent !== undefined && options.intent !== "onboarding") {
    if (!["bootstrap", "session", "dispatch"].includes(options.intent)) fail("INTAKE-SPEC-MARKER-INTENT", "marker action intent is invalid");
    argv.push("--intent", options.intent);
  }
  return {...observed.binding, planSha256: observed.planSha256,
    status: repair ? "repair-required" : "already-current",
    nextAction: repair ? {kind: "command", executable: process.execPath, argv, mutation: true,
      requiresConfirmation: false, executionBoundary: "local-process", invocation: "agent-tool-call",
      expected: {schema: "pipeline.onboarding-intake-spec-marker-apply.v1", statuses: ["applied", "already-current"]}} : null};
}

export function applyOnboardingIntakeSpecMarker({rootDir, expectedPlanSha256, activate = false,
  repositoryCapability = "local", spawn = defaultGitSpawn, deps = {}} = {}) {
  if (activate !== true) fail("INTAKE-SPEC-MARKER-ACTIVATION", "mechanical repair requires explicit activation");
  if (!SHA256_RE.test(expectedPlanSha256 ?? "")) fail("INTAKE-SPEC-MARKER-PLAN", "mechanical repair requires a valid plan digest");
  const options = {rootDir, repositoryCapability, spawn};
  const initial = specMarkerObservation(options);
  if (initial.planSha256 !== expectedPlanSha256) fail("INTAKE-SPEC-MARKER-PLAN-DRIFT", "the marker repair plan is stale");
  const root = initial.binding.root, selected = authorityPaths(root);
  const state = absoluteProjectPath(root, selected.state, "Pipeline State");
  assertPhysicalChain(root, state);
  const lockOptions = {nowMs: deps.nowMs ?? Date.now, lockStaleMs: deps.lockStaleMs ?? 30000};
  const token = "intake-spec-marker-" + expectedPlanSha256.slice(0,32);
  const locks = [];
  let temporaryRecord, committed = false;
  try {
    locks.push(acquireLock(state + ".lock", "pipeline.continuity-lock.v0", token, lockOptions));
    locks.push(acquireLock(join(initial.checkpointPaths.directory, ".kickoff-writer.lock"),
      "pipeline.codex-onboarding-kickoff-lock.v1", token, lockOptions));
    locks.push(acquireLock(initial.checkpointPaths.lock, INTAKE_CHECKPOINT_LOCK_SCHEMA, token, lockOptions));
    const current = specMarkerObservation(options);
    if (current.planSha256 !== expectedPlanSha256) fail("INTAKE-SPEC-MARKER-PLAN-DRIFT", "the marker repair plan changed under writer locks");
    if (current.binding.prd.sha256 !== current.binding.prd.postSha256) {
      const target = absoluteProjectPath(root, current.binding.prd.path, "staging PRD");
      const temporary = join(dirname(target), "." + basename(target) + ".spec-marker-" + randomUUID() + ".tmp");
      temporaryRecord = writeExclusiveSynced(temporary, current.next, current.binding.prd.identity.mode & 0o777);
      (deps.fault ?? (() => {}))("before-publish");
      if (specMarkerObservation(options).planSha256 !== expectedPlanSha256) {
        fail("INTAKE-SPEC-MARKER-PLAN-DRIFT", "the marker repair preimage changed before publication");
      }
      renameSync(temporary, target); temporaryRecord = null; committed = true;
      fsyncDirectory(dirname(target));
    }
    (deps.fault ?? (() => {}))("before-readback");
    const after = specMarkerObservation(options);
    const expected = {...current.binding, prd: after.binding.prd};
    if (after.binding.prd.sha256 !== current.binding.prd.postSha256
      || after.binding.prd.postSha256 !== current.binding.prd.postSha256
      || canonicalJson(after.binding) !== canonicalJson(expected)) {
      fail("INTAKE-SPEC-MARKER-READBACK", "marker repair readback changed", {committed});
    }
    return {schema: "pipeline.onboarding-intake-spec-marker-apply.v1",
      status: committed ? "applied" : "already-current", mutated: committed,
      root, featureId: current.binding.featureId, planSha256: expectedPlanSha256,
      prd: {path: after.binding.prd.path, sha256: after.binding.prd.sha256},
      spec: {path: after.binding.spec.path, sha256: after.binding.spec.sha256}};
  } catch (error) {
    if (committed) error.committed = true;
    throw error;
  } finally {
    if (temporaryRecord) { try { unlinkOwned(temporaryRecord); } catch {} }
    for (const lock of locks.reverse()) releaseLock(lock);
  }
}

export function planOnboardingBootstrapBind({
  rootDir, runner = "codex", repositoryCapability = "local",
  onboardingScript = DEFAULT_ONBOARDING_SCRIPT, spawn = defaultGitSpawn,
} = {}) {
  const resolved = resolveBootstrapBindInputs({ rootDir, repositoryCapability, spawn });
  return buildKickoffPromotionPlan({
    rootDir: resolved.root, profile: resolved.profile, featureId: resolved.featureId,
    planPath: resolved.planPath, prdPath: resolved.prdPath, specPath: resolved.specPath,
    designInputPath: resolved.designInputPath, runner, repositoryCapability, onboardingScript, spawn,
    coordinatorSourced: true,
  });
}

export function bootstrapAcknowledgementPlan({ rootDir, repositoryCapability = "local", spawn = defaultGitSpawn } = {}) {
  let resolved;
  try {
    resolved = resolveBootstrapBindInputs({ rootDir, repositoryCapability, spawn });
  } catch (error) {
    if (error?.code === "BOOTSTRAP-BIND-PRECONDITION") {
      fail("BOOTSTRAP-ACK-PRECONDITION", "signature acknowledgement requires an existing generated intake checkpoint");
    }
    throw error;
  }
  const checkpoint = readOnboardingIntakeCheckpoint({ rootDir: resolved.root, repositoryCapability, spawn });
  if (checkpoint.status !== "present" || checkpoint.value.transactionState !== "generated") {
    fail("BOOTSTRAP-ACK-PRECONDITION", "signature acknowledgement requires a generated intake checkpoint");
  }
  const prd = observeOptionalProjectFile(resolved.root, resolved.prdPath, "staging PRD");
  const spec = observeOptionalProjectFile(resolved.root, resolved.specPath, "staging specification");
  if (prd.status !== "present" || spec.status !== "present") {
    fail("BOOTSTRAP-ACK-PRECONDITION", "signature acknowledgement requires the generated staging PRD and specification");
  }
  const prdText = decodeBootstrapAcknowledgementPrd(prd.raw);
  if (prdText === null) fail("BOOTSTRAP-ACK-PRD-ENCODING", "the staging PRD is not valid UTF-8");
  const specText = decodeBootstrapAcknowledgementPrd(spec.raw);
  if (specText === null) fail("BOOTSTRAP-ACK-SPEC-ENCODING", "the staging specification is not valid UTF-8");
  const unfinished = (text) => text.includes("<!-- DRAFT TEMPLATE: replace every REPLACE value and all example paths.")
    || /^\s*[-|].*REPLACE: (?:input reference|requirement|test path and case)/mu.test(text)
    || /"(?:responsibility|rationale|profileId)"\s*:\s*"REPLACE: /u.test(text)
    || hasGeneratedCriterionPlaceholder(text);
  if (unfinished(prdText) || unfinished(specText)) {
    fail("BOOTSTRAP-ACK-PLACEHOLDER-CONTENT", "complete the generated PRD and specification before acknowledgement");
  }
  const markers = [...prdText.matchAll(PRD_ACKNOWLEDGEMENT_MARKER)];
  if (markers.length !== 0) fail("BOOTSTRAP-ACK-ALREADY-ACKNOWLEDGED", "the staging PRD already carries an acknowledgement marker");
  const action = {
    kind: "bootstrap-plan-acknowledgement",
    decision: "content-sound-and-spec-consistent",
    root: resolved.root,
    featureId: resolved.featureId,
    checkpoint: { revision: checkpoint.value.revision, sha256: checkpoint.sha256 },
    prd: { path: resolved.prdPath, sha256: prd.sha256 },
    spec: { path: resolved.specPath, sha256: spec.sha256 },
  };
  const intentSha256 = canonicalSha256(action);
  const requestPath = `scratch/bootstrap-plan-acknowledgement-request-${intentSha256}.json`;
  const proofPath = `scratch/bootstrap-plan-acknowledgement-proof-${intentSha256}.json`;
  const receiptPath = `scratch/bootstrap-plan-acknowledgement-receipt-${intentSha256}.json`;
  const request = { schema: BOOTSTRAP_ACKNOWLEDGEMENT_REQUEST_SCHEMA, intentSha256, action };
  return { root: resolved.root, action, intentSha256, requestPath, proofPath, receiptPath, request };
}

export function decodeBootstrapAcknowledgementPrd(bytes) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
}

export function appendBootstrapAcknowledgementMarker(bytes) {
  const current = decodeBootstrapAcknowledgementPrd(bytes);
  if (current === null || [...current.matchAll(PRD_ACKNOWLEDGEMENT_MARKER)].length !== 0) return null;
  // The signed preimage is the exact staging PRD, including every terminal
  // newline. Preserve it verbatim so receipt readback can reconstruct its
  // digest after binding; normalizing `\n+` here made valid acknowledgements
  // with two or more final newlines permanently unrecoverable.
  return Buffer.from(`${current}\n\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n`, "utf8");
}

function safeBootstrapAcknowledgementScratch(root, relativePath) {
  const target = absoluteProjectPath(root, relativePath, "signature acknowledgement request");
  const parent = dirname(target);
  ensurePhysicalParent(root, target);
  assertPhysicalChain(root, parent, { leafMayBeAbsent: false });
  return target;
}

export function readExactBootstrapAcknowledgementRequest(root, plan) {
  const observed = readBootstrapAcknowledgementRequestByIntent(root, plan.intentSha256);
  if (observed.status !== "present") return observed;
  return canonicalJson(observed.value) === canonicalJson(plan.request)
    ? observed
    : { status: "invalid", path: observed.path };
}

export function readBootstrapAcknowledgementRequestByIntent(root, intentSha256) {
  const requestPath = `scratch/bootstrap-plan-acknowledgement-request-${intentSha256}.json`;
  const path = absoluteProjectPath(root, requestPath, "signature acknowledgement request");
  if (!existsSync(path)) return { status: "absent", path };
  assertPhysicalChain(root, path, { leafMayBeAbsent: false });
  const raw = readPhysicalFile(path, "signature acknowledgement request");
  let value;
  try { value = JSON.parse(raw.toString("utf8")); } catch { return { status: "invalid", path }; }
  if (value?.schema !== BOOTSTRAP_ACKNOWLEDGEMENT_REQUEST_SCHEMA || value?.intentSha256 !== intentSha256
    || value?.action === null || typeof value?.action !== "object" || Array.isArray(value.action)
    || canonicalSha256(value.action) !== intentSha256) return { status: "invalid", path };
  return { status: "present", path, value };
}

export function onlyBootstrapAcknowledgementPrdDrift(expectedAction, currentAction) {
  if (expectedAction?.prd?.sha256 === currentAction?.prd?.sha256) return false;
  const withoutPrdSha = (action) => ({ ...action, prd: { ...action.prd, sha256: "<PRD_SHA256>" } });
  return canonicalJson(withoutPrdSha(expectedAction)) === canonicalJson(withoutPrdSha(currentAction));
}

export function writeBootstrapAcknowledgementRequest(root, plan) {
  const target = safeBootstrapAcknowledgementScratch(root, plan.requestPath);
  const bytes = Buffer.from(`${JSON.stringify(plan.request, null, 2)}\n`, "utf8");
  if (existsSync(target)) {
    const existing = readExactBootstrapAcknowledgementRequest(root, plan);
    if (existing.status !== "present") fail("BOOTSTRAP-ACK-REQUEST-DRIFT", "an existing signature acknowledgement request differs from the current plan");
    return { path: target, written: false };
  }
  try {
    writeExclusiveSynced(target, bytes, 0o600);
    fsyncDirectory(dirname(target));
    return { path: target, written: true };
  } catch {
    fail("BOOTSTRAP-ACK-REQUEST-WRITE", "the signature acknowledgement request could not be written safely");
  }
}

export function bootstrapAcknowledgementReceipt(plan, verified, attendedChat) {
  return {
    schema: BOOTSTRAP_ACKNOWLEDGEMENT_RECEIPT_SCHEMA,
    intentSha256: plan.intentSha256,
    action: plan.action,
    acknowledgementMode: attendedChat ? "chat" : "signature",
    proofSha256: attendedChat ? null : verified?.proofSha256 ?? null,
    signer: attendedChat ? null : verified?.signer ?? null,
  };
}

function readExactBootstrapAcknowledgementReceipt(root, plan, receipt) {
  const path = safeBootstrapAcknowledgementScratch(root, plan.receiptPath);
  if (!existsSync(path)) return { status: "absent", path };
  let value;
  try { value = JSON.parse(readPhysicalFile(path, "bootstrap acknowledgement receipt").toString("utf8")); } catch { return { status: "invalid", path }; }
  if (canonicalJson(value) !== canonicalJson(receipt)) return { status: "invalid", path };
  return { status: "present", path, value };
}

export function writeBootstrapAcknowledgementReceipt(root, plan, receipt) {
  const target = safeBootstrapAcknowledgementScratch(root, plan.receiptPath);
  if (existsSync(target)) {
    const existing = readExactBootstrapAcknowledgementReceipt(root, plan, receipt);
    if (existing.status !== "present") fail("BOOTSTRAP-ACK-RECEIPT-DRIFT", "an existing acknowledgement receipt differs from the signed plan");
    return { path: target, written: false };
  }
  try {
    writeExclusiveSynced(target, Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, "utf8"), 0o600);
    fsyncDirectory(dirname(target));
    return { path: target, written: true };
  } catch {
    fail("BOOTSTRAP-ACK-RECEIPT-WRITE", "the acknowledgement receipt could not be written safely");
  }
}

export function configuredPoKeyDirectory(root, deps = {}) {
  // Match po-human-approval.mjs's resolution order. `setup --directory`
  // intentionally persists its pointer in this repository's Git-common-dir,
  // not in the machine plane, so consulting only the latter would deadlock the
  // ordinary successful setup path.
  const repoScope = resolveRepoScopedDirectory(root, deps);
  if (repoScope.status === "invalid") return { status: "invalid-repo-scope", directory: null };
  if (repoScope.status === "valid" && typeof repoScope.directory === "string" && repoScope.directory.length > 0) {
    return { status: "present", directory: repoScope.directory, source: "repo-scope" };
  }
  const plane = (deps.readMachinePlane ?? readMachinePlane)();
  if (plane.status === "invalid") return { status: "invalid-machine-plane", directory: null };
  const machineDirectory = plane.status === "valid" ? plane.plane?.poKeyDirectory : null;
  if (typeof machineDirectory === "string" && machineDirectory.length > 0) {
    return { status: "present", directory: machineDirectory, source: "machine-plane" };
  }
  const environmentDirectory = deps.poApprovalDirectory ?? process.env.PIPELINE_PO_APPROVAL_DIRECTORY;
  if (typeof environmentDirectory === "string" && environmentDirectory.length > 0) {
    return { status: "present", directory: environmentDirectory, source: "environment" };
  }
  return { status: "absent", directory: null };
}

// An external key directory may offer a signing action only when its public
// identity is already declared by this project's trust policy. This avoids
// sending a PO through a signature ceremony which apply would deterministically
// reject. Apply remains the fail-closed authority boundary if the directory
// changes after this availability read.
export function observeConfiguredPoTrustAnchor(directory, deps = {}) {
  if (typeof deps.readConfiguredPoTrustAnchor === "function") return deps.readConfiguredPoTrustAnchor(directory);
  const path = join(directory, "trust-policy.json");
  let before; let raw; let after;
  try {
    before = lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > 65_536) return { status: "unsafe" };
    raw = readFileSync(path, "utf8");
    after = lstatSync(path);
    if (!after.isFile() || after.isSymbolicLink() || after.nlink !== 1 || after.dev !== before.dev || after.ino !== before.ino) return { status: "unsafe" };
  } catch { return { status: "unavailable" }; }
  let value;
  try { value = JSON.parse(raw); } catch { return { status: "invalid" }; }
  if (typeof value?.keyReference !== "string" || value.keyReference.length === 0
    || typeof value?.publicKeySha256 !== "string" || !SHA256_RE.test(value.publicKeySha256)) {
    return { status: "invalid" };
  }
  return { status: "present", anchor: { keyReference: value.keyReference, publicKeySha256: value.publicKeySha256 } };
}

export function projectTrustAnchors(policy) {
  return Array.isArray(policy?.trustAnchors)
    ? policy.trustAnchors
    : (policy?.trustAnchor === null || policy?.trustAnchor === undefined ? [] : [policy.trustAnchor]);
}
