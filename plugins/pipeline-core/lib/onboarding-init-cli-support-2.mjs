// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-init-cli-support-2" (layer 1), split out of onboarding-init.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { readOnboardingIntakeCheckpoint } from "./onboarding-continuity.mjs";
import { resolveInitialAnswersState } from "./onboarding-initial-answers-state.mjs";
import { beginInitialAnswersJournal, completeInitialAnswersJournal } from "./onboarding-initial-answers-transaction.mjs";
import { observeCodexOnboardingCapabilities } from "./codex-onboarding-capabilities.mjs";
import { PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA, intakeGitAuthor } from "./project-onboarding-v3.mjs";
import { validatePipelineUserV3 } from "./runner-profiles-v3.mjs";
import { parseYaml } from "./yaml-lite.mjs";
import { MACHINE_PLANE_SCHEMA, machinePlaneFilePath, readMachinePlane, writeMachinePlane } from "./machine-plane.mjs";
import { ADVISOR_EXPORT_CONSENT_MODES, PUSH_APPROVAL_MODES, RUNNERS, applyTrustAnchorBootstrap, atomicReplaceFile, childEnvironment, fileSnapshot, initialJournalFailure, restoreSnapshots } from "./onboarding-init-cli-support-1.mjs";

export function applyInitialOnboardingAnswersCore({
  rootDir,
  runner,
  gitAuthorName = null,
  gitAuthorEmail = null,
  pushApproval,
  language,
  advisorExportConsent = "declined",
  trustAnchor = null,
  env = null,
  runGit = spawnSync,
  applyTrustAnchor = applyTrustAnchorBootstrap,
  afterInitialPublication = null,
} = {}) {
  const root = resolve(rootDir);
  const effectiveEnv = childEnvironment(env) ?? process.env;
  if (!RUNNERS.has(runner)) return { ok: false, code: "INITIAL-ANSWERS-RUNNER-INVALID" };
  if (!PUSH_APPROVAL_MODES.has(pushApproval)) return { ok: false, code: "INITIAL-ANSWERS-PUSH-APPROVAL-INVALID" };
  if (language !== "de" && language !== "en") return { ok: false, code: "INITIAL-ANSWERS-LANGUAGE-INVALID" };
  if (!ADVISOR_EXPORT_CONSENT_MODES.has(advisorExportConsent)) return { ok: false, code: "INITIAL-ANSWERS-ADVISOR-CONSENT-INVALID" };
  if (trustAnchor !== null) return { ok: false, code: "INITIAL-ANSWERS-TRUST-ANCHOR-CONFLICT" };
  if (afterInitialPublication !== null && typeof afterInitialPublication !== "function") {
    return { ok: false, code: "INITIAL-ANSWERS-PUBLISH-HOOK-INVALID" };
  }
  if ((gitAuthorName === null) !== (gitAuthorEmail === null)) return { ok: false, code: "INITIAL-ANSWERS-GIT-IDENTITY-INCOMPLETE" };
  if (gitAuthorName !== null && (![gitAuthorName, gitAuthorEmail].every((value) => typeof value === "string"
    && value.trim().length > 0 && value.length <= 320 && !/[\r\n\0]/u.test(value)))) {
    return { ok: false, code: "INITIAL-ANSWERS-GIT-IDENTITY-INVALID" };
  }
  const sourcePath = join(root, "pipeline.user.yaml");
  const manifestPath = join(root, "project", "pipeline.yaml");
  let receiptPath;
  let pendingPath = null;
  let hostManaged = false;
  const home = effectiveEnv.PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE
    ?? effectiveEnv.HOME
    ?? effectiveEnv.USERPROFILE
    ?? homedir();
  const machineDependencies = { homedirFn: () => home };
  const machinePath = machinePlaneFilePath(machineDependencies);
  if (machinePath === null || !existsSync(sourcePath) || !existsSync(manifestPath)) return { ok: false, code: "INITIAL-ANSWERS-PREIMAGE-MISSING" };
  let priorIntake;
  try {
    const repository = observeCodexOnboardingCapabilities({ rootDir: root, intent: "onboarding" });
    if (repository.mode !== "local" && repository.mode !== "host-managed") {
      return { ok: false, code: "INITIAL-ANSWERS-REPOSITORY-UNAVAILABLE" };
    }
    hostManaged = repository.mode === "host-managed";
    const answerState = resolveInitialAnswersState(root, repository.mode, {
      requireGit: repository.mode === "local",
    });
    receiptPath = answerState.receipt;
    pendingPath = answerState.pending;
    priorIntake = readOnboardingIntakeCheckpoint({ rootDir: root, repositoryCapability: repository.mode });
  } catch { return { ok: false, code: "INITIAL-ANSWERS-INTAKE-UNAVAILABLE" }; }
  if (gitAuthorName === null && gitAuthorEmail === null) ({ name: gitAuthorName = null, email: gitAuthorEmail = null } = intakeGitAuthor(priorIntake) ?? {}); // D98: flags win, nothing invented
  if (hostManaged && gitAuthorName === null) {
    return { ok: false, code: "INITIAL-ANSWERS-GIT-IDENTITY-REQUIRED" };
  }
  const answerSha256 = createHash("sha256").update(JSON.stringify({
    root, runner, gitAuthorName, gitAuthorEmail, pushApproval, language, advisorExportConsent,
  })).digest("hex");
  const transactionTargets = [
    { role: "source", path: sourcePath },
    { role: "machine", path: machinePath },
    { role: "receipt", path: receiptPath },
    { role: "manifest", path: manifestPath },
  ];
  const publishHostEntry = (role, path, bytes, mode) => {
    if (role === "machine") writeMachinePlane(JSON.parse(bytes.toString("utf8")), machineDependencies);
    else atomicReplaceFile(path, bytes, mode);
    afterInitialPublication?.(role);
  };
  const completeLegacyManifest = () => {
    const before = fileSnapshot(manifestPath, { exists: existsSync, lstat: lstatSync, read: readFileSync });
    if (!before?.present) throw new Error("INITIAL-ANSWERS-JOURNAL-LEGACY-MANIFEST-UNSAFE");
    const source = before.bytes.toString("utf8");
    let observed;
    try { observed = parseYaml(source)?.language?.human_facing; }
    catch { throw new Error("INITIAL-ANSWERS-JOURNAL-LEGACY-MANIFEST-INVALID"); }
    if (observed === language) return;
    if (observed !== "en" || [...source.matchAll(/^language:\r?\n[ ]+human_facing:\s*"?(?:de|en)"?\s*$/gmu)].length !== 1) {
      throw new Error("INITIAL-ANSWERS-JOURNAL-LEGACY-MANIFEST-DRIFT");
    }
    const next = source.replace(/^(language:\r?\n[ ]+human_facing):\s*"?(?:de|en)"?\s*$/mu, `$1: ${language}`);
    atomicReplaceFile(manifestPath, next, before.mode);
    afterInitialPublication?.("manifest");
  };
  if (hostManaged && existsSync(pendingPath)) {
    try {
      completeInitialAnswersJournal({ markerPath: pendingPath, root, runner, answerSha256,
        targets: transactionTargets, publish: publishHostEntry, completeLegacy: completeLegacyManifest });
    } catch (error) { return initialJournalFailure(error); }
  }
  const intakeLanguage = priorIntake.status === "present" ? priorIntake.value.values.language : null;
  if (intakeLanguage !== null && intakeLanguage !== language) {
    return { ok: false, code: "INITIAL-ANSWERS-INTAKE-LANGUAGE-CONFLICT" };
  }
  const snapshots = [sourcePath, machinePath, receiptPath, manifestPath]
    .map((path) => fileSnapshot(path, { exists: existsSync, lstat: lstatSync, read: readFileSync }));
  if (snapshots.some((snapshot) => snapshot === null)) return { ok: false, code: "INITIAL-ANSWERS-PREIMAGE-UNSAFE" };
  const rollback = (code) => {
    const filesRestored = restoreSnapshots(snapshots, existsSync);
    return filesRestored ? { ok: false, code } : { ok: false, code: `${code}-ROLLBACK-FAILED` };
  };

  const currentPlane = readMachinePlane(machineDependencies);
  if (currentPlane.status === "invalid") return { ok: false, code: "INITIAL-ANSWERS-MACHINE-PLANE-INVALID" };
  let sourceBytes;
  try { sourceBytes = readFileSync(sourcePath, "utf8"); }
  catch { return { ok: false, code: "INITIAL-ANSWERS-SOURCE-UNREADABLE" }; }
  let manifestBytes;
  try { manifestBytes = readFileSync(manifestPath, "utf8"); }
  catch { return { ok: false, code: "INITIAL-ANSWERS-MANIFEST-UNREADABLE" }; }
  const manifestLanguageLines = manifestBytes.match(/^language:\r?\n[ ]+human_facing:\s*(?:"?(?:de|en)"?)\s*$/gmu) ?? [];
  if (manifestLanguageLines.length !== 1) return { ok: false, code: "INITIAL-ANSWERS-MANIFEST-SHAPE-INVALID" };
  const pushApprovalLines = sourceBytes.match(/^\s*push_approval:\s*"(?:signature|chat)"\s*$/gmu) ?? [];
  const humanApprovalLines = sourceBytes.match(/^\s*human_approval:\s*"(?:signature|chat)"\s*$/gmu) ?? [];
  const advisorConsentLines = sourceBytes.match(/^advisor_export:\r?\n[ ]+consent:\s*"(?:approved|declined)"\s*$/gmu) ?? [];
  const humanLanguageLines = sourceBytes.match(/^language:\r?\n(?:[ ]+agent_facing:\s*"(?:de|en)"\r?\n)?[ ]+human_facing:\s*"(?:de|en)"\s*$/gmu) ?? [];
  if (pushApprovalLines.length !== 1 || humanApprovalLines.length > 1 || advisorConsentLines.length !== 1
    || humanLanguageLines.length !== 1) {
    return { ok: false, code: "INITIAL-ANSWERS-SOURCE-SHAPE-INVALID" };
  }
  if (snapshots[2].present) {
    let prior;
    try { prior = JSON.parse(snapshots[2].bytes.toString("utf8")); }
    catch { return { ok: false, code: "INITIAL-ANSWERS-RECEIPT-INVALID" }; }
    if (prior?.schema !== PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA
      || prior.root !== root || prior.runner !== runner
      || prior.pushApprovalPreference !== pushApproval
      || prior.advisorExportConsent !== advisorExportConsent
      || prior.gitAuthorName !== gitAuthorName || prior.gitAuthorEmail !== gitAuthorEmail
      || (prior.language !== undefined && prior.language !== language)) {
      return { ok: false, code: "INITIAL-ANSWERS-RECEIPT-CONFLICT" };
    }
    if (prior.language === language) {
      const selected = JSON.stringify(pushApproval);
      if (!pushApprovalLines[0].trim().endsWith(`: ${selected}`)
        || humanApprovalLines.length !== 1
        || !humanApprovalLines[0].trim().endsWith(`: ${selected}`)
        || !advisorConsentLines[0].trim().endsWith(`: ${JSON.stringify(advisorExportConsent)}`)
        || !humanLanguageLines[0].trim().endsWith(`: ${JSON.stringify(language)}`)) {
        return { ok: false, code: "INITIAL-ANSWERS-SOURCE-DRIFT" };
      }
      if (currentPlane.status !== "valid"
        || currentPlane.plane.pushApprovalDefault !== pushApproval
        || currentPlane.plane.language !== language) {
        return { ok: false, code: "INITIAL-ANSWERS-MACHINE-DRIFT" };
      }
      let manifestLanguage;
      try { manifestLanguage = parseYaml(manifestBytes)?.language?.human_facing; }
      catch { return { ok: false, code: "INITIAL-ANSWERS-MANIFEST-DRIFT" }; }
      if (manifestLanguage !== language) {
        return { ok: false, code: "INITIAL-ANSWERS-MANIFEST-DRIFT" };
      }
      return { ok: true, code: "INITIAL-ANSWERS-APPLIED", pushApprovalPreference: pushApproval,
        language, advisorExportConsent, trustAnchor: "not-requested" };
    }
  }
  let nextSource = sourceBytes.replace(
    /^(\s*)push_approval:\s*"(?:signature|chat)"\s*$/mu,
    `$1push_approval: ${JSON.stringify(pushApproval)}`,
  );
  nextSource = humanApprovalLines.length === 1
    ? nextSource.replace(
      /^(\s*)human_approval:\s*"(?:signature|chat)"\s*$/mu,
      `$1human_approval: ${JSON.stringify(pushApproval)}`,
    )
    : nextSource.replace(
      /^(\s*)push_approval:\s*"(?:signature|chat)"\s*$/mu,
      `$1push_approval: ${JSON.stringify(pushApproval)}\n$1human_approval: ${JSON.stringify(pushApproval)}`,
    );
  nextSource = nextSource.replace(
    /^(advisor_export:\r?\n[ ]+consent):\s*"(?:approved|declined)"\s*$/mu,
    `$1: ${JSON.stringify(advisorExportConsent)}`,
  );
  nextSource = nextSource.replace(
    /^(language:\r?\n(?:[ ]+agent_facing:\s*"(?:de|en)"\r?\n)?[ ]+human_facing):\s*"(?:de|en)"\s*$/mu,
    `$1: ${JSON.stringify(language)}`,
  );
  const nextManifest = manifestBytes.replace(
    /^(language:\r?\n[ ]+human_facing):\s*"?(?:de|en)"?\s*$/mu,
    `$1: ${language}`,
  );
  let parsedSource;
  try { parsedSource = parseYaml(nextSource); }
  catch { return { ok: false, code: "INITIAL-ANSWERS-SOURCE-SHAPE-INVALID" }; }
  if (!validatePipelineUserV3(parsedSource).ok) return { ok: false, code: "INITIAL-ANSWERS-SOURCE-VALIDATION-FAILED" };

  const nextPlane = currentPlane.status === "valid"
    ? { ...currentPlane.plane, pushApprovalDefault: pushApproval, language, updatedAt: new Date().toISOString() }
    : {
      schema: MACHINE_PLANE_SCHEMA,
      poKeyDirectory: null,
      pushApprovalDefault: pushApproval,
      routing: null,
      language,
      session: null,
      usage: null,
      updatedAt: new Date().toISOString(),
    };
  const nextReceipt = `${JSON.stringify({
    schema: PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA,
    root,
    runner,
    pushApprovalPreference: pushApproval,
    advisorExportConsent,
    language,
    gitAuthorName,
    gitAuthorEmail,
    updatedAt: new Date().toISOString(),
  }, null, 2)}\n`;
  if (hostManaged) {
    try {
      const state = resolveInitialAnswersState(root, "host-managed", { create: true });
      if (state.receipt !== receiptPath || state.pending !== pendingPath) {
        return { ok: false, code: "INITIAL-ANSWERS-PRIVATE-STATE-DRIFT" };
      }
      const targets = [
        { ...transactionTargets[0], postBytes: Buffer.from(nextSource), postMode: snapshots[0].mode,
          expectedPre: { bytes: snapshots[0].bytes, mode: snapshots[0].mode } },
        { ...transactionTargets[1], postBytes: Buffer.from(`${JSON.stringify(nextPlane, null, 2)}\n`), postMode: 0o600,
          expectedPre: { bytes: snapshots[1].bytes, mode: snapshots[1].mode } },
        { ...transactionTargets[2], postBytes: Buffer.from(nextReceipt), postMode: 0o600,
          expectedPre: { bytes: snapshots[2].bytes, mode: snapshots[2].mode } },
        { ...transactionTargets[3], postBytes: Buffer.from(nextManifest), postMode: snapshots[3].mode,
          expectedPre: { bytes: snapshots[3].bytes, mode: snapshots[3].mode } },
      ];
      beginInitialAnswersJournal({ markerPath: pendingPath, root, runner, answerSha256, targets });
      completeInitialAnswersJournal({ markerPath: pendingPath, root, runner, answerSha256,
        targets, publish: publishHostEntry });
    } catch (error) { return initialJournalFailure(error); }
    return { ok: true, code: "INITIAL-ANSWERS-APPLIED", pushApprovalPreference: pushApproval,
      language, advisorExportConsent, trustAnchor: "not-requested" };
  }
  try { atomicReplaceFile(sourcePath, nextSource, lstatSync(sourcePath).mode & 0o777); }
  catch { return rollback("INITIAL-ANSWERS-SOURCE-WRITE-FAILED"); }
  try { writeMachinePlane(nextPlane, machineDependencies); }
  catch { return rollback("INITIAL-ANSWERS-MACHINE-WRITE-FAILED"); }
  try {
    atomicReplaceFile(receiptPath, nextReceipt);
  } catch {
    return rollback("INITIAL-ANSWERS-RECEIPT-WRITE-FAILED");
  }
  try { atomicReplaceFile(manifestPath, nextManifest, snapshots[3].mode); }
  catch { return rollback("INITIAL-ANSWERS-MANIFEST-WRITE-FAILED"); }

  let bootstrap = null;
  if (trustAnchor !== null) {
    bootstrap = applyTrustAnchor({ rootDir: root, ...trustAnchor, env: effectiveEnv });
    if (!bootstrap.ok) return rollback(bootstrap.code);
  }
  return {
    ok: true,
    code: "INITIAL-ANSWERS-APPLIED",
    pushApprovalPreference: pushApproval,
    language,
    advisorExportConsent,
    trustAnchor: bootstrap?.code ?? "not-requested",
  };
}
