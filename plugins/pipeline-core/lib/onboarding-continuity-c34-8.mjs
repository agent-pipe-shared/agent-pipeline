// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-8" (layer 7), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, renameSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { resolveOnboardingIntakeScope } from "./codex-onboarding-runtime.mjs";
import { observeGovernanceScope } from "./governance-scope.mjs";
import { validateRetirementJournal } from "./enrollment-retirement-coordinator.mjs";
import { renderArchitectureDesignSkeleton, renderDesignTraceabilitySkeleton } from "./design-authoring.mjs";
import { LEGACY_CALIBRATION, LEGACY_STATE, NEUTRAL_MANIFEST, NEUTRAL_STATE } from "./project-authority.mjs";
import { KickoffError, absoluteProjectPath, acquireLock, assertPhysicalChain, canonicalIsoTimestamp, canonicalJson, canonicalSha256, defaultGitSpawn, exactKeys, fail, fsyncDirectory, isObject, physicalRoot, readPhysicalFile, releaseLock, sha256, unlinkOwned, writeExclusiveSynced } from "./onboarding-continuity-support.mjs";
import { DEFAULT_ONBOARDING_SCRIPT } from "./onboarding-continuity-c34-1.mjs";
import { INTAKE_CHECKPOINT_BASENAME, INTAKE_CHECKPOINT_EVIDENCE_DIRNAME } from "./onboarding-continuity-c34-5.mjs";
import { INTAKE_CHECKPOINT_SCHEMA, INTAKE_LANGUAGES, INTAKE_PROFILES, readIntakeCheckpointRaw, validIntakeGitAuthor } from "./onboarding-continuity-c34-6.mjs";
import { INTAKE_CAPTURE_APPLY_SCHEMA, INTAKE_CHECKPOINT_LOCK_SCHEMA, INTAKE_CONSENT_APPLY_SCHEMA, INTAKE_DESIGN_QUESTIONS_APPLY_SCHEMA, intakeDesignDirname, readOnboardingIntakeCheckpoint, resolveIntakeCheckpointPaths, validIntakeDesignQuestionEntry, validateIntakeCheckpoint } from "./onboarding-continuity-c34-7.mjs";

export function ensurePhysicalParent(root, target, createdDirectories = []) {
  const rel = relative(root, dirname(target));
  if (rel === "" || rel === ".") return;
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    fail("KICKOFF-PATH-UNSAFE", "kickoff target parent escaped its root");
  }
  let cursor = root;
  for (const part of rel.split(sep)) {
    cursor = join(cursor, part);
    if (!existsSync(cursor)) {
      mkdirSync(cursor, { mode: 0o755 });
      const created = lstatSync(cursor);
      createdDirectories.push({ path: cursor, dev: String(created.dev), ino: String(created.ino) });
    }
    const info = lstatSync(cursor);
    if (!info.isDirectory() || info.isSymbolicLink()) {
      fail("KICKOFF-PATH-UNSAFE", "kickoff target parent is unsafe");
    }
  }
}

// Generous, not resume-hint's 4 KB cap: the checkpoint is private and never
// git-tracked (SSa.1), but a per-chunk ceiling still exists so a single
// malformed/runaway capture cannot grow the private directory unbounded.
const INTAKE_MAX_MATERIAL_BYTES = 1_000_000;

class SimulatedIntakeCrash extends Error {}

export function defaultIntakeCheckpoint(root, nowIso) {
  const unsigned = {
    schema: INTAKE_CHECKPOINT_SCHEMA,
    root,
    revision: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    consent: null,
    values: { gitAuthor: null, language: null, profile: null },
    materialInput: [],
    designQuestions: null,
    transactionState: "collecting",
    generated: null,
  };
  return { ...unsigned, contentSha256: canonicalSha256(unsigned) };
}

/** Read-only first-enrollment boundary; missing history never creates a retirement generation. */
export function observeOnboardingEnrollmentHistory({rootDir,repositoryCapability="local",spawn=defaultGitSpawn}={}) {
  const root=physicalRoot(rootDir),paths=[];
  for(const path of [NEUTRAL_STATE,LEGACY_STATE,"pipeline.user.yaml",NEUTRAL_MANIFEST,".claude/pipeline.yaml",LEGACY_CALIBRATION,".agent-pipeline/onboarding-consent.json",".agent-pipeline/enrollment-git-creation-barrier.json",".agent-pipeline/enrollment-git-creation.json",".claude/.runtime/agent-pipeline/onboarding"]){
    const full=absoluteProjectPath(root,path,"enrollment history");assertPhysicalChain(root,full);
    if(existsSync(full)){const info=lstatSync(full);if(info.isSymbolicLink()||(!info.isFile()&&!info.isDirectory()))fail("ER-HISTORY-UNSAFE","retained enrollment history is not physical");paths.push(path);}
  }
  // A common Git directory can retain other worktrees' intake. Only this
  // selected physical root's checkpoint/journal counts as its history.
  if(repositoryCapability==="local"&&existsSync(join(root,".git"))){
    const selected=resolveOnboardingIntakeScope(root,"local",{spawn,create:false});
    const intake=readOnboardingIntakeCheckpoint({rootDir:root,spawn});
    if(intake.status==="present")paths.push(intake.paths.checkpoint);
    for(const name of ["enrollment-retirement.json","enrollment-retirement-archives"]){const path=join(selected.directory,name);if(existsSync(path)){const info=lstatSync(path);if(info.isSymbolicLink()||(!info.isFile()&&!info.isDirectory()))fail("ER-HISTORY-UNSAFE","retained retirement history is not physical");paths.push(path);}}
    const scope=observeGovernanceScope({rootDir:root});
    if(["declined","unverifiable-active"].includes(scope.state))paths.push("selected-governance-"+scope.state);
  }
  return {root,retained:paths.length>0,paths};
}

/**
 * NVA-RESUMEVERBATIM-1: read-side companion to readOnboardingIntakeCheckpoint()
 * above -- resolves each captured material-input entry back to its actual
 * bytes via the checkpoint's own content-addressed evidence store
 * (writeIntakeCheckpointEvidence/readIntakeMaterialInputChunks below,
 * reused unchanged), re-verifying each blob's sha256 against the checkpoint
 * entry that references it. An absent checkpoint is not an error: mirrors
 * readOnboardingIntakeCheckpoint()'s own "status: absent" shape with an
 * empty chunk list, so a caller (scripts/resume-hint.mjs's `inspect`) can
 * call this unconditionally, including before any intake capture has ever
 * happened.
 */
export function readOnboardingIntakeMaterialInput({
  rootDir, repositoryCapability = "local", spawn = defaultGitSpawn,
} = {}) {
  const observed = readOnboardingIntakeCheckpoint({ rootDir, repositoryCapability, spawn });
  if (observed.status !== "present") return { status: observed.status, chunks: [] };
  return { status: "present", chunks: readIntakeMaterialInputChunks(observed.paths, observed.value) };
}

function ensureIntakeEvidenceDirectory(paths) {
  if (existsSync(paths.evidenceDirectory)) return;
  mkdirSync(paths.evidenceDirectory, { mode: 0o700 });
  fsyncDirectory(paths.directory);
}

/**
 * Content-addressed, single-target atomic write for one material-input
 * evidence blob. Idempotent by construction: identical bytes always resolve
 * to the identical path, so a retry after a crash (or a benign race with
 * another writer) converges on the same file rather than writing twice.
 */
export function writeIntakeCheckpointEvidence(paths, bytes, deps = {}) {
  ensureIntakeEvidenceDirectory(paths);
  const digest = sha256(bytes);
  const target = join(paths.evidenceDirectory, `${digest}.txt`);
  const fault = (point) => {
    if (deps.crashAt === point) throw new SimulatedIntakeCrash(point);
    (deps.fault ?? (() => {}))(point);
  };
  if (existsSync(target)) {
    if (sha256(readPhysicalFile(target, "intake checkpoint evidence")) !== digest) {
      fail("INTAKE-EVIDENCE-CONFLICT", "intake checkpoint evidence content changed");
    }
    return { sha256: digest, byteLength: bytes.length, path: target, wrote: false };
  }
  const suffixSource = (deps.randomUUID ?? randomUUID)();
  if (typeof suffixSource !== "string" || !/^[a-f0-9-]{32,64}$/iu.test(suffixSource)) {
    fail("INTAKE-CHECKPOINT-RANDOM-UNAVAILABLE", "intake checkpoint temporary-name source is invalid");
  }
  const temporary = join(paths.evidenceDirectory, `.${digest}.intake-${suffixSource.replaceAll("-", "")}.tmp`);
  let temporaryRecord;
  let renamed = false;
  try {
    temporaryRecord = writeExclusiveSynced(temporary, bytes, 0o600);
    fault("evidence-temp-fsync");
    if (existsSync(target)) {
      try { unlinkOwned(temporaryRecord); } catch {}
      temporaryRecord = null;
      return { sha256: digest, byteLength: bytes.length, path: target, wrote: false };
    }
    renameSync(temporary, target);
    temporaryRecord = null;
    renamed = true;
    fault("evidence-rename");
    fsyncDirectory(paths.evidenceDirectory);
    fault("evidence-directory-fsync");
    return { sha256: digest, byteLength: bytes.length, path: target, wrote: true };
  } catch (error) {
    if (error instanceof SimulatedIntakeCrash) {
      throw new KickoffError("INTAKE-CHECKPOINT-SIMULATED-CRASH", `simulated crash at ${error.message}`, {
        committed: renamed ? true : (temporaryRecord ? null : false),
      });
    }
    if (temporaryRecord) { try { unlinkOwned(temporaryRecord); } catch {} }
    if (error instanceof KickoffError) throw error;
    fail("INTAKE-EVIDENCE-WRITE-FAILED", "intake checkpoint evidence write failed");
  }
}

/**
 * Single-target CAS write shared by every intake-checkpoint mutation. Reuses
 * writeExclusiveSynced()/fsyncDirectory()/acquireLock()/releaseLock()
 * unchanged (SSc.1); the only new thing is the fault-hook granularity
 * (temp-fsync/rename/directory-fsync per write call site) the crash-injection
 * tests assert against.
 *
 * `mutate(observed)` receives the freshest on-disk observation and returns
 * either `null` (nothing to change -- idempotent no-op, never writes) or the
 * next UNSIGNED record (no contentSha256). It is called TWICE: once unlocked
 * (to decide whether a lock is even worth acquiring) and once again under the
 * lock against a fresh re-observation, so a writer that mutates the checkpoint
 * between the two observations is caught as CAS drift rather than silently
 * overwritten.
 */
export function applyIntakeCheckpointMutation({
  rootDir, repositoryCapability = "local", deps = {}, mutate,
} = {}) {
  const spawn = deps.spawn ?? defaultGitSpawn;
  if(deps.retirementOwnerLock!==undefined&&(!RETIREMENT_INTAKE_LOCKS.has(deps.retirementOwnerLock)||deps.retirementOwnerLock.root!==physicalRoot(rootDir)))fail("ER-INTAKE-LOCK","invalid sealed owner lock");
  const initialPaths = resolveIntakeCheckpointPaths({ rootDir, repositoryCapability, spawn, create: false, forceScoped: deps.retirementOwnerLock!==undefined });
  const initial = readIntakeCheckpointRaw(initialPaths.checkpoint);
  if(deps.retirementOwnerLock===undefined){
    const pendingPath=join(resolveOnboardingIntakeScope(rootDir,repositoryCapability,{spawn}).directory,"enrollment-retirement.json");
    if(existsSync(pendingPath)){const pending=JSON.parse(readPhysicalFile(pendingPath,"enrollment retirement coordinator").toString("utf8"));
      if(pending.root!==physicalRoot(rootDir)||!validateRetirementJournal(pending))fail("ER-INTAKE-JOURNAL","invalid retirement coordinator");
      if(!["pending","active"].includes(pending.phase))fail("ER-INTAKE-RETIREMENT-BUSY","retirement must resume before fresh intake");
    }
  }
  const lockOptions = { nowMs: deps.nowMs ?? Date.now, lockStaleMs: deps.lockStaleMs ?? 30_000 };
  const token = `intake-checkpoint-${sha256(Buffer.from(initialPaths.checkpoint, "utf8")).slice(0, 32)}`;
  if (mutate(initial) === null) {
    // A crash after the atomic rename leaves valid checkpoint bytes plus its
    // writer lock.  An identical retry is otherwise a safe no-op, but leaving
    // that stale, deterministic lock behind turns the *next* real intake
    // change into KICKOFF-LOCKED.  Probe only when the lock path already
    // exists: acquireLock() reclaims only this schema/token after its normal
    // stale-age check.  A live, foreign, malformed, or otherwise unrecoverable
    // lock remains untouched and must not make an idempotent read path fail.
    if (deps.retirementOwnerLock===undefined && existsSync(initialPaths.lock)) {
      let recoveredLock = null;
      try {
        recoveredLock = acquireLock(initialPaths.lock, INTAKE_CHECKPOINT_LOCK_SCHEMA, token, lockOptions);
      } catch {
        // No-op replay preserves its established success semantics when this
        // is a live or non-recoverable lock.  acquireLock() has not removed it.
      } finally {
        if (recoveredLock !== null) releaseLock(recoveredLock);
      }
    }
    return { mutated: false, paths: initialPaths, value: initial.value };
  }

  const paths = resolveIntakeCheckpointPaths({ rootDir, repositoryCapability, spawn, create: true, forceScoped: deps.retirementOwnerLock!==undefined });
  const lock = deps.retirementOwnerLock?.lock ?? acquireLock(paths.lock, INTAKE_CHECKPOINT_LOCK_SCHEMA, token, lockOptions);
  const fault = (point) => {
    if (deps.crashAt === point) throw new SimulatedIntakeCrash(point);
    (deps.fault ?? (() => {}))(point);
  };
  let temporaryRecord;
  let committed = false;
  let simulatedCrash = false;
  try {
    fault("cas-recheck");
    const current = readIntakeCheckpointRaw(paths.checkpoint);
    if (current.status !== initial.status
      || (current.status === "present" && current.sha256 !== initial.sha256)) {
      fail("INTAKE-CHECKPOINT-CAS-DRIFT", "intake checkpoint preimage changed");
    }
    const next = mutate(current);
    if (next === null) return { mutated: false, paths, value: current.value };
    const record = { ...next, contentSha256: canonicalSha256(next) };
    if (!validateIntakeCheckpoint(paths.root, record)) {
      fail("INTAKE-CHECKPOINT-INVALID", "intake checkpoint write would be malformed");
    }
    const bytes = Buffer.from(`${JSON.stringify(record, null, 2)}\n`, "utf8");
    const suffixSource = (deps.randomUUID ?? randomUUID)();
    if (typeof suffixSource !== "string" || !/^[a-f0-9-]{32,64}$/iu.test(suffixSource)) {
      fail("INTAKE-CHECKPOINT-RANDOM-UNAVAILABLE", "intake checkpoint temporary-name source is invalid");
    }
    const temporary = join(
      paths.directory,
      `.${INTAKE_CHECKPOINT_BASENAME}.intake-${suffixSource.replaceAll("-", "")}.tmp`,
    );
    temporaryRecord = writeExclusiveSynced(temporary, bytes, 0o600);
    fault("temp-fsync");
    if (current.status === "present"
      ? sha256(readPhysicalFile(paths.checkpoint, "intake checkpoint")) !== current.sha256
      : existsSync(paths.checkpoint)) {
      fail("INTAKE-CHECKPOINT-CAS-DRIFT", "intake checkpoint preimage changed before publish");
    }
    renameSync(temporary, paths.checkpoint);
    temporaryRecord = null;
    committed = true;
    fault("rename");
    fsyncDirectory(paths.directory);
    fault("directory-fsync");
    const readback = readIntakeCheckpointRaw(paths.checkpoint);
    if (readback.status !== "present" || readback.sha256 !== sha256(bytes)
      || canonicalJson(readback.value) !== canonicalJson(record)) {
      fail("INTAKE-CHECKPOINT-READBACK-INVALID", "intake checkpoint readback is invalid", { committed: true });
    }
    return { mutated: true, paths, value: readback.value };
  } catch (error) {
    if (error instanceof SimulatedIntakeCrash) {
      simulatedCrash = true;
      throw new KickoffError(
        "INTAKE-CHECKPOINT-SIMULATED-CRASH",
        `simulated crash at ${error.message}`,
        { committed: committed ? true : (temporaryRecord ? null : false) },
      );
    }
    if (!committed && temporaryRecord) {
      try { unlinkOwned(temporaryRecord); } catch {}
    }
    if (error instanceof KickoffError) throw error;
    fail("INTAKE-CHECKPOINT-WRITE-FAILED", "intake checkpoint write failed before commit", { committed });
  } finally {
    if (deps.retirementOwnerLock===undefined && !simulatedCrash && !releaseLock(lock)) {
      // A retained lock fails the next writer closed, same disposition as
      // every other lock in this file.
    }
  }
}

/**
 * Step 1: captures consent + any still-missing required values (git
 * author/language/profile) in one bundled ask. Idempotent: safe to re-run,
 * only fills fields still null (design SSa.5 point 1).
 *
 * NVA-V10B-INTAKEONEROUND: `text` is an additional, optional parameter -- the same already-
 * resolved material-input string `applyOnboardingIntakeCapture` accepts (resolution of
 * --text vs. --text-file, and the "never both" caller-error check, both stay CLI-side in
 * resolveIntakeCaptureText(), scripts/project-onboarding-v3.mjs; this function only ever sees
 * a single resolved string or nothing). Omitted (`null`/`undefined`), this function's
 * behaviour and returned shape are IDENTICAL to before this change. Supplied, the consent
 * mutation below still runs and commits FIRST -- required, because
 * applyOnboardingIntakeCapture refuses INTAKE-CAPTURE-CONSENT-REQUIRED until consent is
 * durably recorded -- and this function then calls applyOnboardingIntakeCapture itself
 * (reused, never reimplemented: same evidence-before-checkpoint ordering, same
 * content-addressed convergence) to append that first chunk in the same call. If the capture
 * step then throws, consent stays durably recorded (itself idempotent, so a retry re-running
 * consent is a harmless no-op) and nothing about the checkpoint is left inconsistent: a
 * retry -- whether a second call to this function with corrected text, or a plain
 * intake-capture-apply call -- converges exactly as it would have from two separate calls.
 */
export function applyOnboardingIntakeConsent({
  rootDir, repositoryCapability = "local", granted, gitAuthor = null, language = null,
  profile = null, text = null, activate = false, deps = {},
} = {}) {
  if (activate !== true) fail("INTAKE-CONSENT-ACTIVATION-REQUIRED", "intake consent apply requires explicit activation");
  if (granted !== true) fail("INTAKE-CONSENT-REQUIRED", "intake consent apply requires explicit affirmative consent");
  if (gitAuthor !== null && !validIntakeGitAuthor(gitAuthor)) fail("INTAKE-CONSENT-INVALID-GIT-AUTHOR", "candidate git author is invalid");
  if (language !== null && !INTAKE_LANGUAGES.has(language)) fail("INTAKE-CONSENT-INVALID-LANGUAGE", "candidate language is invalid");
  if (profile !== null && !INTAKE_PROFILES.has(profile)) fail("INTAKE-CONSENT-INVALID-PROFILE", "candidate profile is invalid");
  const nowIso = deps.now ? deps.now() : new Date().toISOString();
  const result = applyIntakeCheckpointMutation({
    rootDir, repositoryCapability, deps,
    mutate: (observed) => {
      const base = observed.status === "present" ? observed.value : defaultIntakeCheckpoint(physicalRoot(rootDir), nowIso);
      const nextConsent = base.consent ?? { granted: true, at: nowIso };
      const nextValues = {
        gitAuthor: base.values.gitAuthor ?? gitAuthor,
        language: base.values.language ?? language,
        profile: base.values.profile ?? profile,
      };
      if (observed.status === "present"
        && canonicalJson(nextConsent) === canonicalJson(base.consent)
        && canonicalJson(nextValues) === canonicalJson(base.values)) return null;
      const { contentSha256: dropSha, ...baseUnsigned } = base;
      void dropSha;
      return {
        ...baseUnsigned,
        revision: observed.status === "present" ? base.revision + 1 : base.revision,
        updatedAt: nowIso,
        consent: nextConsent,
        values: nextValues,
      };
    },
  });
  const consentOutput = { schema: INTAKE_CONSENT_APPLY_SCHEMA, status: "applied", root: result.paths.root, mutated: result.mutated, checkpoint: result.value };
  if (text === null || text === undefined) return consentOutput;
  const captureResult = applyOnboardingIntakeCapture({ rootDir, repositoryCapability, text, activate, deps });
  return {
    ...consentOutput,
    mutated: consentOutput.mutated || captureResult.mutated,
    checkpoint: captureResult.checkpoint,
    capture: { mutated: captureResult.mutated, evidence: captureResult.evidence },
  };
}

export const INTAKE_CAPTURE_REFERENCE_LIFETIME_MS = 24 * 60 * 60 * 1000;

export const INTAKE_CAPTURE_REFERENCE_SKEW_MS = 5 * 60 * 1000;

/**
 * AC-145 / A1: a host capture reference lives for 24 hours. Closed typed refusals, none of which
 * carries captured content or a path: INTAKE-CAPTURE-EXPIRY-MISSING, INTAKE-CAPTURE-EXPIRED,
 * INTAKE-CAPTURE-REFERENCE-MALFORMED. `now` is a millisecond clock value (injectable, no sleeping).
 * `requireExpiry: false` lets a bytes-only binding check (no host reference lifecycle) pass a
 * reference that carries neither field; a reference carrying either field is always validated.
 */
export function assertIntakeCaptureReferenceLifetime(reference, { now = Date.now(), requireExpiry = true } = {}) {
  const hasIssued = isObject(reference) && Object.hasOwn(reference, "issuedAt");
  const hasExpires = isObject(reference) && Object.hasOwn(reference, "expiresAt");
  if (!hasExpires) {
    if (!requireExpiry && !hasIssued) return;
    fail("INTAKE-CAPTURE-EXPIRY-MISSING", "the chat-turn reference carries no expiry");
  }
  if (!canonicalIsoTimestamp(reference.expiresAt) || !hasIssued || !canonicalIsoTimestamp(reference.issuedAt)) {
    fail("INTAKE-CAPTURE-REFERENCE-MALFORMED", "the chat-turn reference lifetime is malformed");
  }
  const issued = Date.parse(reference.issuedAt);
  const expires = Date.parse(reference.expiresAt);
  if (expires <= issued || expires - issued > INTAKE_CAPTURE_REFERENCE_LIFETIME_MS
    || !Number.isFinite(now) || issued > now + INTAKE_CAPTURE_REFERENCE_SKEW_MS) {
    fail("INTAKE-CAPTURE-REFERENCE-MALFORMED", "the chat-turn reference lifetime is malformed");
  }
  if (now > expires) fail("INTAKE-CAPTURE-EXPIRED", "the chat-turn reference has expired");
}

/**
 * Step 2: appends one material-input chunk as a new evidence file +
 * materialInput entry. Called once per PO message containing requirements;
 * restart-resilient by construction (design SSa.2/SSc.1). The FIRST accepted
 * capture also advances transactionState from "collecting" to
 * "design-questions-pending" (monotonic; never regresses a state that has
 * already moved past that point).
 */
export function applyOnboardingIntakeCapture({
  rootDir, repositoryCapability = "local", text, activate = false, deps = {}, captureReference = null,
} = {}) {
  if (activate !== true) fail("INTAKE-CAPTURE-ACTIVATION-REQUIRED", "intake capture apply requires explicit activation");
  if (typeof text !== "string" || text.length === 0) fail("INTAKE-CAPTURE-EMPTY", "intake capture requires non-empty material text");
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length > INTAKE_MAX_MATERIAL_BYTES) fail("INTAKE-CAPTURE-TOO-LARGE", "intake capture chunk exceeds the per-chunk byte limit");
  // ALF-C-P19-09B: when the text came from a host chat-turn reference, bind that reference into the
  // entry and verify it against the resolved bytes (the reference must describe exactly these bytes).
  let referenceBinding = null;
  if (captureReference !== null && captureReference !== undefined) {
    const ref = captureReference;
    if (typeof ref !== "object" || Array.isArray(ref) || typeof ref.schema !== "string"
      || (ref.promptSha256 !== undefined && ref.promptSha256 !== createHash("sha256").update(bytes).digest("hex"))
      || (ref.byteLength !== undefined && ref.byteLength !== bytes.length)
      || (ref.captureId !== undefined && !/^[a-f0-9]{48}$/u.test(String(ref.captureId)))) {
      fail("INTAKE-CAPTURE-REFERENCE-MISMATCH", "the chat-turn reference does not describe the captured bytes");
    }
    assertIntakeCaptureReferenceLifetime(ref, {
      now: deps.now ? Date.parse(deps.now()) : Date.now(), requireExpiry: false,
    });
    referenceBinding = {
      referenceSchema: ref.schema,
      referenceSha256: canonicalSha256(ref),
      captureId: ref.captureId ?? null,
    };
  }
  const nowIso = deps.now ? deps.now() : new Date().toISOString();

  // Evidence is written BEFORE the checkpoint entry that references it: a
  // crash between the two leaves an orphaned-but-harmless evidence file,
  // never a checkpoint entry pointing at a missing one. Content-addressed, so
  // a retry converges rather than duplicating.
  const spawn = deps.spawn ?? defaultGitSpawn;
  const paths = resolveIntakeCheckpointPaths({ rootDir, repositoryCapability, spawn, create: true });
  const evidence = writeIntakeCheckpointEvidence(paths, bytes, deps);

  const result = applyIntakeCheckpointMutation({
    rootDir, repositoryCapability, deps,
    mutate: (observed) => {
      const base = observed.status === "present" ? observed.value : defaultIntakeCheckpoint(physicalRoot(rootDir), nowIso);
      if (base.consent === null) fail("INTAKE-CAPTURE-CONSENT-REQUIRED", "material input capture requires consent to already be recorded");
      if (base.materialInput.some((entry) => entry.sha256 === evidence.sha256)) return null;
      const entry = {
        sha256: evidence.sha256,
        evidencePath: `${INTAKE_CHECKPOINT_EVIDENCE_DIRNAME}/${evidence.sha256}.txt`,
        byteLength: evidence.byteLength,
        receivedAt: nowIso,
        ...(referenceBinding === null ? {} : { captureReference: referenceBinding }),
      };
      const { contentSha256: dropSha, ...baseUnsigned } = base;
      void dropSha;
      return {
        ...baseUnsigned,
        revision: observed.status === "present" ? base.revision + 1 : base.revision,
        updatedAt: nowIso,
        materialInput: [...base.materialInput, entry],
        transactionState: base.transactionState === "collecting" ? "design-questions-pending" : base.transactionState,
      };
    },
  });
  return {
    schema: INTAKE_CAPTURE_APPLY_SCHEMA,
    root: result.paths.root,
    mutated: result.mutated,
    evidence: { sha256: evidence.sha256, byteLength: evidence.byteLength, wrote: evidence.wrote },
    checkpoint: result.value,
  };
}

/**
 * Step 3: writes the ONE bundled design-question round's answers, or the
 * PO's explicit no-open-questions disposition, into
 * designQuestions, flips transactionState to "ready-to-generate" (design
 * SSa.5 point 3). Requires at least one captured material-input chunk
 * (transactionState already "design-questions-pending") and existing
 * consent. Idempotent for an exact replay. A different answer set requires
 * the explicit replacement command and is accepted only while the checkpoint
 * is still "ready-to-generate". Once staging has been generated or bound,
 * this writer stays closed and the normal document amendment path owns
 * corrections.
 */
export function applyOnboardingIntakeDesignQuestions({
  rootDir, repositoryCapability = "local", answers, replace = false, activate = false, deps = {},
} = {}) {
  if (activate !== true) fail("INTAKE-DESIGN-QUESTIONS-ACTIVATION-REQUIRED", "intake design-questions apply requires explicit activation");
  const noneOpen = exactKeys(answers, new Set(["disposition"]))
    && answers.disposition === "no-open-questions";
  if (!noneOpen && (!Array.isArray(answers) || answers.length === 0)) {
    fail("INTAKE-DESIGN-QUESTIONS-EMPTY", "intake design-questions apply requires answered questions or an explicit no-open-questions disposition");
  }
  const nowIso = deps.now ? deps.now() : new Date().toISOString();
  const candidateEntries = (noneOpen ? [] : answers).map((entry) => ({
    question: entry?.question,
    answer: entry?.answer,
    answeredAt: nowIso,
  }));
  if (!candidateEntries.every(validIntakeDesignQuestionEntry)) {
    fail("INTAKE-DESIGN-QUESTIONS-INVALID", "intake design-question entries are invalid");
  }
  const result = applyIntakeCheckpointMutation({
    rootDir, repositoryCapability, deps,
    mutate: (observed) => {
      if (observed.status !== "present") fail("INTAKE-DESIGN-QUESTIONS-PRECONDITION", "intake design questions require an existing checkpoint");
      const base = observed.value;
      if (base.consent === null) fail("INTAKE-DESIGN-QUESTIONS-CONSENT-REQUIRED", "intake design questions require consent to already be recorded");
      if (["ready-to-generate", "generated", "bound"].includes(base.transactionState)) {
        // Compare question/answer content only, never `answeredAt`: a genuine
        // replay call is issued at a DIFFERENT wall-clock time than the
        // original (a fresh `nowIso` per call, by construction), so comparing
        // the full entry -- timestamp included -- would make every real
        // replay look like a content change and wrongly refuse it.
        const sameContent = (a, b) => a.length === b.length
          && a.every((entry, index) => entry.question === b[index].question && entry.answer === b[index].answer);
        if (base.designQuestions !== null && sameContent(base.designQuestions, candidateEntries)) return null;
        if (base.transactionState === "ready-to-generate" && replace === true) {
          const { contentSha256: dropSha, ...baseUnsigned } = base;
          void dropSha;
          return {
            ...baseUnsigned,
            revision: base.revision + 1,
            updatedAt: nowIso,
            designQuestions: candidateEntries,
          };
        }
        fail("INTAKE-DESIGN-QUESTIONS-ALREADY-ANSWERED", "the one bundled design-question round was already answered with different content");
      }
      if (base.transactionState !== "design-questions-pending") {
        fail("INTAKE-DESIGN-QUESTIONS-PRECONDITION", "intake design questions require at least one captured material-input chunk first");
      }
      const { contentSha256: dropSha, ...baseUnsigned } = base;
      void dropSha;
      return {
        ...baseUnsigned,
        revision: base.revision + 1,
        updatedAt: nowIso,
        designQuestions: candidateEntries,
        transactionState: "ready-to-generate",
      };
    },
  });
  return { schema: INTAKE_DESIGN_QUESTIONS_APPLY_SCHEMA, root: result.paths.root, mutated: result.mutated, checkpoint: result.value };
}

// ---------------------------------------------------------------------------
// Intake staging generation (Wave 4 onboarding coordinator, step 4 --
// specs/wave4-onboarding-coordinator/design.md SSa.5 point 4 / SSc.2 --
// NVA-W4-COORD-2). Deterministically derives design-input.md/prd_<id>.md/
// spec.md staging bytes as a PURE function of the intake checkpoint's own
// already-durable content -- no enumerated fault-stage list is needed (SSc.2):
// a crash at any point still leaves a state from which the NEXT
// intake-generate-apply call safely re-derives the identical bytes and either
// no-ops (already matching) or converges (write-if-different corrects them).
// Staging is never authoritative; binding (step 5, bootstrap-bind-*) is a
// separate, later dispatch this module does not implement or call into.

export const INTAKE_GENERATE_PLAN_SCHEMA = "pipeline.onboarding-intake-generate-plan.v1";

export const INTAKE_GENERATE_APPLY_SCHEMA = "pipeline.onboarding-intake-generate-apply.v1";

// NVA-INTAKESPECS-1: nothing GENERATES here any more -- new projects get `specs/<featureId>/`
// from intakeDesignDirname() above. This constant is retained for projects onboarded BEFORE
// that change, which still carry their PRD/Spec at this path and may have it bound as project
// authority. GS-15 keeps protecting it and onboarding-staging-authoring.mjs keeps admitting the
// authoring write for it, so an existing project stays both defended and workable.
//
// It is therefore NOT dead code awaiting a sweep. Removing it, GS-15, and the legacy branch in
// onboarding-staging-authoring.mjs would leave every already-onboarded project's design package
// simultaneously unprotected and unwritable. Retire them only once no supported project can
// still carry the old layout -- which is a migration decision, not a cleanup.
export const INTAKE_STAGING_DIRNAME = "project/.onboarding-staging";

// Exported so guard-lifecycle-ready.mjs's narrow bootstrap-binding-required
// staging-authoring admission (NVA-BL-INTAKEBIND-1) can recognize a real
// `prd_<featureId>.md` target by the exact shape deriveIntakeFeatureId()
// below produces, without re-deriving or independently guessing it -- single
// source of truth for the shape, mirroring how INTAKE_STAGING_DIRNAME above
// is already shared the same way.
export const INTAKE_FEATURE_ID_PATTERN = /^onboarding-[a-f0-9]{12}$/u;

export const INTAKE_GENERATE_READY_STATES = new Set(["ready-to-generate", "generated"]);

export class SimulatedIntakeGenerateCrash extends Error {}

// The staging plan/content must be a pure function of the fields that
// actually determine what gets rendered (consent/values/materialInput/
// designQuestions) -- NEVER checkpoint.contentSha256, .revision, or
// .updatedAt directly. Those three change as a side effect of recording
// `generated` on the checkpoint itself (applyOnboardingIntakeGenerate's own
// mutation bumps revision/updatedAt, which changes contentSha256), so basing
// the plan digest or the rendered banner on them would make the very act of
// applying a generate change what the next plan/apply computes -- an
// observer-effect bug that defeats "two calls against the same intake data
// always produce the identical plan" (this file's own stated invariant just
// above buildOnboardingIntakeGeneratePlan). This digest intentionally
// excludes revision/updatedAt/generated/transactionState for exactly that
// reason; transactionState is gated separately (INTAKE_GENERATE_READY_STATES)
// and does not affect rendered content.
export function intakeDataSha256(checkpoint) {
  return canonicalSha256({
    consent: checkpoint.consent,
    values: checkpoint.values,
    materialInput: checkpoint.materialInput,
    designQuestions: checkpoint.designQuestions,
  });
}

export function readIntakeMaterialInputChunks(paths, checkpoint) {
  return checkpoint.materialInput.map((entry) => {
    const absolute = join(paths.directory, entry.evidencePath);
    const bytes = readPhysicalFile(absolute, "intake checkpoint evidence");
    if (sha256(bytes) !== entry.sha256) {
      fail("INTAKE-GENERATE-EVIDENCE-MISMATCH", "intake checkpoint evidence content changed since capture");
    }
    return { sha256: entry.sha256, byteLength: entry.byteLength, receivedAt: entry.receivedAt, text: bytes.toString("utf8") };
  });
}

// NVA-GF-GREENFIELD-INTAKEPROJ-1: the checkpoint/evidence store above is the
// lossless private source. Git-tracked design artifacts receive a derived
// projection instead. Keep this deliberately path-shaped and narrow: it is
// not a credential scanner, capture gate, quarantine state, or reason to
// discard the rest of a material-input chunk.
const INTAKE_TRACKED_LOCAL_PATH_MARKER = "[REDACTED LOCAL PATH]";

const INTAKE_TRACKED_LOCAL_PATH_PATTERNS = [
  // WSL and ordinary UNC host/share paths.
  /\\\\(?:wsl(?:\.localhost|\$)?|[A-Za-z0-9._-]+)\\[^\s"'<>|]+/giu,
  // Windows drive-rooted paths, accepting either native or POSIX separators.
  /\b[A-Za-z]:[\\/][^\s"'<>|]+/gu,
  // POSIX home roots (including WSL-mounted Windows homes) and shell home.
  /(?:~|\/(?:home|Users)\/[A-Za-z0-9._~-]+|\/root|\/mnt\/[A-Za-z])\/[^\s"'<>|]+/gu,
  // Other local POSIX system roots.  Limit this to host-specific roots so
  // ordinary absolute-looking prose such as an HTTP route (`/v1/items`) is
  // not projected as a private host path.
  /(?<![A-Za-z0-9._:/\\-])\/(?:private\/)?(?:var|tmp)\/[^\s"'<>|]+/gu,
];

const INTAKE_TRACKED_PATH_TRAILING_PUNCTUATION = /[),.;:!?\]}]+$/u;

// An e-mail address in a design question (the git author identity, for example) would reach the tracked
// design-input.md, where the pre-commit identifier check refuses it AFTER the file is bound as provenance.
const INTAKE_TRACKED_EMAIL_MARKER = "[REDACTED EMAIL]";

const INTAKE_TRACKED_EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gu;

function trackedIntakeProjectionText(text) {
  return INTAKE_TRACKED_LOCAL_PATH_PATTERNS.reduce((projected, pattern) => (
    projected.replace(pattern, (matched) => {
      const trailing = matched.match(INTAKE_TRACKED_PATH_TRAILING_PUNCTUATION)?.[0] ?? "";
      return INTAKE_TRACKED_LOCAL_PATH_MARKER + trailing;
    })
  ), text).replace(INTAKE_TRACKED_EMAIL_PATTERN, INTAKE_TRACKED_EMAIL_MARKER);
}

// PO decision 2026-10-18 (ALF-H4-PF14-DESIGN-INPUT-PROVENANCE): no tracked design artifact
// repeats the captured material or the recorded answers any more. The private intake store
// stays the lossless source; the verbatim text is rendered ONLY into the git-ignored
// authoring copy below (renderIntakeMaterialInputSection, raw chunks, never projected).
// What remains of the tracked projection is the QUESTION text listed in design-input.md,
// which still passes through the local-path and e-mail projection above.
function renderIntakeDesignQuestionList(designQuestions) {
  if (designQuestions === null) return "(design questions not yet answered)\n";
  if (designQuestions.length === 0) return "No open design questions were affirmed at intake.\n";
  return designQuestions.map((entry, index) => `### Q${index + 1}: ${trackedIntakeProjectionText(entry.question)}`).join("\n\n");
}

export function renderIntakeMaterialInputSection(chunks) {
  if (chunks.length === 0) return "(no material input captured)\n";
  return chunks.map((chunk, index) => [
    `### Chunk ${index + 1} -- sha256:${chunk.sha256}, ${chunk.byteLength} bytes, received ${chunk.receivedAt}`,
    "",
    chunk.text.endsWith("\n") ? chunk.text : `${chunk.text}\n`,
  ].join("\n")).join("\n");
}

export function renderIntakeDesignQuestionsSection(designQuestions) {
  if (designQuestions === null) return "(design questions not yet answered)\n";
  if (designQuestions.length === 0) return "No open design questions were affirmed at intake.\n";
  return designQuestions.map((entry, index) => [
    `### Q${index + 1}: ${entry.question}`,
    "",
    `A: ${entry.answer}`,
  ].join("\n")).join("\n\n");
}

// The generated-artifact banner and section headers below reference only the STABLE intake-data
// digest (intakeDataSha256) -- NEVER checkpoint.revision/.updatedAt directly,
// and never the apply call's own wall-clock time. Both would make every
// call's content differ from the last (revision/updatedAt shift as a side
// effect of the generate-apply's own checkpoint write; a fresh timestamp
// shifts on every call by construction), defeating write-if-different and
// turning a true no-op replay into a write every time.
function intakeStagingGeneratedBanner(checkpoint) {
  return [
    "<!-- GENERATED by intake-generate-apply from the onboarding intake checkpoint.",
    `     Pure function of intake data sha256:${intakeDataSha256(checkpoint)}.`,
    "     Regenerate via intake-generate-apply if the checkpoint changes. Elaborate",
    "     this draft as the design flow requires; it is staging, not project",
    "     authority, until canonical authority binding is recorded separately by",
    "     bootstrap-bind-apply after the elaborated draft is reviewed.",
    "     (specs/wave4-onboarding-coordinator/design.md SSa.4). -->",
  ].join("\n");
}

// design-input.md is a PROVENANCE record: it names the private source by digest and lists the
// design QUESTIONS (text only). It carries no chunk text and no answer text.
function renderIntakeProvenanceChunks(chunks) {
  if (chunks.length === 0) return "(no material input captured)\n";
  return `${chunks.map((chunk, index) => (
    `- Chunk ${index + 1} -- sha256:${chunk.sha256}, ${chunk.byteLength} bytes, received ${chunk.receivedAt}`
  )).join("\n")}\n`;
}

function intakeCaptureDates(chunks) {
  const dates = [...new Set(chunks.map((chunk) => String(chunk.receivedAt).slice(0, 10)))].sort();
  return dates.length === 0 ? "(no material input captured)" : dates.join(", ");
}

export function buildIntakeDesignInputContent(checkpoint, chunks) {
  return [
    intakeStagingGeneratedBanner(checkpoint),
    "",
    "# Design input (provenance record)",
    "",
    `- Intake data: sha256:${intakeDataSha256(checkpoint)}`,
    `- Captured: ${intakeCaptureDates(chunks)}`,
    "",
    "## Private source",
    "",
    "The verbatim captured material and the recorded answers stay in the private intake",
    "store and are not part of the repository. This file records only where they came",
    "from, so the PRD and Spec can reference them without repeating them:",
    "",
    renderIntakeProvenanceChunks(chunks),
    "## Design questions (question text only)",
    "",
    renderIntakeDesignQuestionList(checkpoint.designQuestions),
    "",
  ].join("\n");
}

export const INTAKE_AUTHORING_COPY_IGNORE_RULE = "scratch/";

export function intakeAuthoringCopyPath(featureId) {
  return `scratch/intake/${featureId}/material.md`;
}

function intakeDesignInputSourceLine(featureId, designInputSha256) {
  return `\`${intakeDesignDirname(featureId)}/design-input.md\` (sha256:${designInputSha256}) -- provenance record only; the captured material and the answers stay private.`;
}

// NVA-BL-INTAKEBIND-1: the two mechanical PO-gate markers (po-language,
// technical-spec-sha256) are written on this content's first two lines,
// mirroring initialPrdContent()'s exact marker-line format/position, so a
// freshly-generated staging PRD -- no hand edit at all -- already carries
// valid values for both. `specSha256` must be the ALREADY-COMPUTED sha256 of
// the neighboring generated spec.md content (see
// buildOnboardingIntakeGeneratePlan, which computes spec content/sha256
// before calling this so the two never drift apart). The one marker that
// remains a genuine judgment call -- po-plan-acknowledged -- is deliberately
// NOT written here. The policy-selected acknowledgement writer (attended chat
// or detached signature) adds it; ordinary staging authoring is explicitly
// forbidden from adding it by guard-lifecycle-ready.mjs.
export function buildIntakePrdContent(checkpoint, featureId, designInputSha256, specSha256) {
  return [
    `<!-- po-language: ${checkpoint.values.language} -->`,
    `<!-- technical-spec-sha256: ${specSha256} -->`,
    "",
    intakeStagingGeneratedBanner(checkpoint),
    "",
    `# PRD -- ${featureId} (staging draft)`,
    "",
    `- Intake data: sha256:${intakeDataSha256(checkpoint)}`,
    `- Source: ${intakeDesignInputSourceLine(featureId, designInputSha256)}`,
    `- Profile: ${checkpoint.values.profile ?? "(not yet set)"}`,
    `- Language: ${checkpoint.values.language ?? "(not yet set)"}`,
    "",
    "## Sanitised input summary (agent-authored)",
    "",
    "<!-- AUTHORING REQUIRED: this section is deliberately empty. The agent reads the",
    `     private authoring copy (${intakeAuthoringCopyPath(featureId)}, when it was written)`,
    "     and authors the sanitised summary here. Rule: no names of private persons, URLs,",
    "     identifiers or raw quotes. -->",
    "",
    "- Context:",
    "- Goals / non-goals:",
    "- Requested behaviour:",
    "- Constraints:",
    "- Risks:",
    "- Open questions:",
    "- Stated decisions:",
    "",
    "## Notes",
    "",
    "This is a deterministic staging draft: product framing (What/Why/Scope/",
    "Non-goals/Risks/Alternatives/DoD) has not been synthesized. Binding",
    "(bootstrap-bind-apply, step 5) does not require this framing to exist",
    "yet -- it must be authored and reviewed before the plan is submitted for",
    "PO approval (pipeline-state submit-plan).",
    "",
    renderArchitectureDesignSkeleton().trimEnd(),
    "",
  ].join("\n");
}

export function buildIntakeSpecContent(checkpoint, featureId, designInputSha256) {
  return [
    intakeStagingGeneratedBanner(checkpoint),
    "",
    `# Spec -- ${featureId} (staging draft)`,
    "",
    `- Intake data: sha256:${intakeDataSha256(checkpoint)}`,
    `- Source: ${intakeDesignInputSourceLine(featureId, designInputSha256)}`,
    "",
    "## Notes",
    "",
    "This is a deterministic staging draft: acceptance criteria (EARS),",
    "detailed implementation, and alternatives have not been synthesized.",
    "Binding (bootstrap-bind-apply, step 5) does not require this to exist",
    "yet -- it must be authored and reviewed before the plan is submitted for",
    "PO approval (pipeline-state submit-plan).",
    "",
    renderDesignTraceabilitySkeleton().trimEnd(),
    "",
  ].join("\n");
}

/**
 * Pure, deterministic reconstruction -- no mkdir, lock, temporary file, or
 * write of any kind. Two calls against the SAME checkpoint content always
 * produce the identical plan (and therefore the identical planSha256),
 * whether across a plan/apply pair or a full regeneration replay.
 */
// NVA-D-PLANACTION: the generic guided driver (onboarding-init.mjs) is
// deliberately generic over the `nextAction` protocol and holds no domain
// knowledge -- it reads ONLY `nextAction`, never `applyAction` (the field
// name most other builders in this file already use). Without this, a plan
// carrying a real `planSha256` and a real apply command still stalled the
// driver dead, because nothing published it under the name the driver reads.
// Same shape as the existing `plan` -> `apply-portable-seed` convention
// (`commandAction()` in project-onboarding-v3.mjs): `kind: "command"` with a
// ready-to-run `{ executable, argv }`, the `--plan-sha256` already filled in
// from the SAME value the caller would otherwise have copied by hand.
export function intakeGenerateApplyAction(root, planSha256, runner) {
  return {
    kind: "command",
    executable: "node",
    argv: [DEFAULT_ONBOARDING_SCRIPT, "intake-generate-apply", "--root", root, "--plan-sha256", planSha256, "--activate", ...(runner === undefined ? [] : ["--runner", runner])],
    mutation: true,
    requiresConfirmation: true,
  };
}

export const RETIREMENT_INTAKE_LOCKS=new WeakSet();
