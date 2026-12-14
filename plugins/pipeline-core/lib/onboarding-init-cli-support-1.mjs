// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-init-cli-support-1" (layer 0), split out of onboarding-init.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { accessSync, closeSync, constants, fchmodSync, readSync, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveInitialAnswersState } from "./onboarding-initial-answers-state.mjs";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { CRITICAL_HUMAN_PROOF_POLICY_PATH, CRITICAL_HUMAN_PROOF_POLICY_V3, readCriticalHumanProofPolicy } from "./critical-human-proof-policy.mjs";
import { PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA } from "./project-onboarding-v3.mjs";
import { validatePipelineUserV3 } from "./runner-profiles-v3.mjs";
import { parseYaml } from "./yaml-lite.mjs";
import { MACHINE_PLANE_SCHEMA, machinePlaneFilePath, readMachinePlane, writeMachinePlane } from "./machine-plane.mjs";

export const SCHEMA = "pipeline.onboarding-init.v1";

// "roughly thirty subcommands" (this task's own briefing) is the real chain length a
// fresh repository walks; this cap gives headroom above that without being unbounded, so
// a malformed or non-converging chain (a `nextAction` that keeps pointing back at itself)
// cannot spin forever.
export const DEFAULT_STEP_CAP = 50;

// Leave a margin below the normal 120-second tool timeout. A step cap alone
// cannot bound the time spent in one child process.
export const DEFAULT_RUN_BUDGET_MS = 90_000;

export const ONBOARDING_SCRIPT_PATH = fileURLToPath(new URL("../scripts/project-onboarding-v3.mjs", import.meta.url));
export const ONBOARDING_INIT_SCRIPT_PATH = fileURLToPath(new URL("../scripts/onboarding-init.mjs", import.meta.url));

const PO_HUMAN_APPROVAL_SCRIPT_PATH = fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url));

export const BOOTSTRAP_TRUST_RECOVERY_SCRIPT_PATH = fileURLToPath(new URL("../scripts/bootstrap-trust-recovery.mjs", import.meta.url));

const TRUST_ANCHOR_MODES = new Set(["existing", "new"]);

export const PUSH_APPROVAL_MODES = new Set(["signature", "chat"]);

export const ADVISOR_EXPORT_CONSENT_MODES = new Set(["approved", "declined"]);

const TRUST_ANCHOR_RECOVERY_SCHEMA = "pipeline.first-anchor-bootstrap-recovery.v1";

const INITIAL_JOURNAL_FAILURES = new Map([
  ["INITIAL-ANSWERS-JOURNAL-ANSWER-CONFLICT", "INITIAL-ANSWERS-TRANSACTION-ANSWER-CONFLICT"],
  ["INITIAL-ANSWERS-JOURNAL-DRIFT", "INITIAL-ANSWERS-TRANSACTION-DRIFT"],
  ["INITIAL-ANSWERS-JOURNAL-PREIMAGE-DRIFT", "INITIAL-ANSWERS-TRANSACTION-PREIMAGE-DRIFT"],
]);

export function initialJournalFailure(error) {
  return { ok: false, code: INITIAL_JOURNAL_FAILURES.get(error?.message)
    ?? "INITIAL-ANSWERS-TRANSACTION-RECOVERY-REQUIRED" };
}

export function usage() {
  return "Usage: node plugins/pipeline-core/scripts/onboarding-init.mjs --root <project-dir> [--runner claude|codex|antigravity] [--step-cap <n>] [--git-author-name <name> --git-author-email <email> [--pipeline-actor <label|none>] --human-approval signature|chat --language de|en --advisor-export-consent approved|declined] [--trust-anchor-mode existing|new --trust-anchor-directory <absolute-external-dir> --trust-anchor-human-name <name> --trust-anchor-existing-key <absolute-key-path|none>]";
}

// The runner lane, pinned rather than inherited.
//
// The onboarding CLI resolves its runner from the ENVIRONMENT when `--runner` is absent
// (`resolveActiveRunner`, scripts/project-onboarding-v3.mjs): `CLAUDECODE=1` means claude,
// an Antigravity marker means antigravity, and everything else falls into an else-branch
// that answers `codex` -- including a plain human terminal, which is no runner at all.
//
// That guess reaches this driver as a real behavioural difference, not a label: a fresh
// repository resolved as codex is handed a Codex restart barrier, whose `nextAction.kind`
// is `restart-process`, which this driver correctly refuses to execute. The identical
// invocation therefore reaches a `collect-input` question inside a Claude Code session and
// `unsupported-next-action` in the operator's own shell -- measured 2026-08-28, where this
// file's own suite passed eight times under an agent and failed deterministically under
// `env -u CLAUDECODE`.
//
// So the lane is a caller decision here, threaded into the first `inspect` (every later
// command is constructed BY the CLI, which carries its own resolved runner forward). An
// omitted `--runner` keeps the CLI's existing environment resolution unchanged -- this adds
// a way to be explicit, it does not change the default -- and the resolved-or-null value is
// reported in the result so a caller can see which lane it is on instead of assuming.
export const RUNNERS = new Set(["claude", "codex", "antigravity"]);

export function parseArgs(argv) {
  const output = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--root") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) return { error: "--root requires a project directory" };
      output.root = value;
      index += 1;
    } else if (arg === "--runner") {
      const value = argv[index + 1];
      if (!RUNNERS.has(value)) return { error: `--runner requires one of: ${[...RUNNERS].join(", ")}` };
      output.runner = value;
      index += 1;
    } else if (arg === "--step-cap") {
      const raw = argv[index + 1];
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 1) return { error: "--step-cap requires a positive integer" };
      output.stepCap = value;
      index += 1;
    } else if (arg === "--trust-anchor-mode") {
      const value = argv[index + 1];
      if (!TRUST_ANCHOR_MODES.has(value)) return { error: "--trust-anchor-mode requires existing or new" };
      output.trustAnchorMode = value;
      index += 1;
    } else if (arg === "--trust-anchor-directory") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--") || !isAbsolute(value)) return { error: "--trust-anchor-directory requires an absolute path" };
      output.trustAnchorDirectory = value;
      index += 1;
    } else if (arg === "--trust-anchor-human-name") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--") || value.trim().length === 0) return { error: "--trust-anchor-human-name requires a non-empty attribution" };
      output.trustAnchorHumanName = value;
      index += 1;
    } else if (arg === "--trust-anchor-existing-key") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) return { error: "--trust-anchor-existing-key requires an absolute path or the literal none" };
      output.trustAnchorExistingKey = value;
      index += 1;
    } else if (arg === "--git-author-name") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--") || value.trim().length === 0) return { error: "--git-author-name requires a non-empty value" };
      output.gitAuthorName = value;
      index += 1;
    } else if (arg === "--git-author-email") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--") || value.trim().length === 0) return { error: "--git-author-email requires a non-empty value" };
      output.gitAuthorEmail = value;
      index += 1;
    } else if (arg === "--pipeline-actor") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--") || value.trim().length === 0) return { error: "--pipeline-actor requires a label or the literal none" };
      output.pipelineActor = value;
      index += 1;
    } else if (arg === "--human-approval" || arg === "--push-approval") {
      const value = argv[index + 1];
      if (!PUSH_APPROVAL_MODES.has(value)) return { error: "--human-approval requires signature or chat" };
      output.pushApproval = value;
      index += 1;
    } else if (arg === "--language") {
      const value = argv[index + 1];
      if (value !== "de" && value !== "en") return { error: "--language requires de or en" };
      output.language = value;
      index += 1;
    } else if (arg === "--advisor-export-consent") {
      const value = argv[index + 1];
      if (!ADVISOR_EXPORT_CONSENT_MODES.has(value)) return { error: "--advisor-export-consent requires approved or declined" };
      output.advisorExportConsent = value;
      index += 1;
    } else if (arg === "--delivery-target") {
      const value = argv[++index]; if (!value || value.startsWith("--") || !value.trim()) return { error: "--delivery-target requires a non-empty value" }; output.deliveryTarget = value.trim();
    } else if (arg === "--risk-thresholds") {
      const value = argv[++index]; if (!value || value.startsWith("--")) return { error: "--risk-thresholds requires a JSON object string" }; try { output.riskThresholds = JSON.parse(value); } catch { return { error: "--risk-thresholds must be valid JSON" }; }
    } else if (arg === "--help" || arg === "-h") {
      output.help = true;
    } else {
      return { error: `unknown argument: ${arg}` };
    }
  }
  if (!output.help && !output.root) return { error: "--root is required" };
  const setupValues = [output.trustAnchorMode, output.trustAnchorDirectory, output.trustAnchorHumanName, output.trustAnchorExistingKey];
  const identityValues = [output.gitAuthorName, output.gitAuthorEmail];
  if (identityValues.some((value) => value !== undefined) && identityValues.some((value) => value === undefined)) {
    return { error: "initial answers require both --git-author-name and --git-author-email" };
  }
  if ((identityValues.some((value) => value !== undefined) || output.pushApproval !== undefined) && !output.pushApproval) {
    return { error: "initial answers require --human-approval" };
  }
  if (output.pipelineActor !== undefined && output.pushApproval === undefined) return { error: "--pipeline-actor requires --human-approval" };
  if (output.pushApproval !== undefined && output.language === undefined) return { error: "initial answers require --language" };
  if (output.language !== undefined && output.pushApproval === undefined) return { error: "--language requires --human-approval" };
  if (output.advisorExportConsent !== undefined && output.pushApproval === undefined) return { error: "--advisor-export-consent requires --human-approval" };
  if (output.pushApproval !== undefined && output.advisorExportConsent === undefined) return { error: "initial answers require --advisor-export-consent" };
  if (output.pushApproval !== undefined && !output.runner) return { error: "initial answers require an explicit --runner" };
  if (output.pushApproval !== undefined && output.stepCap !== undefined) return { error: "initial answers do not accept --step-cap" };
  if (output.pushApproval !== undefined && setupValues.some((value) => value !== undefined)) {
    return { error: "initial answers do not accept trust-anchor bootstrap flags" };
  }
  if (setupValues.some((value) => value !== undefined)) {
    if (setupValues.some((value) => value === undefined)) return { error: "trust-anchor bootstrap requires all four --trust-anchor-* flags" };
    if (!output.runner) return { error: "trust-anchor bootstrap requires an explicit --runner" };
    if (output.stepCap !== undefined) return { error: "trust-anchor bootstrap does not accept --step-cap" };
    if (output.trustAnchorMode === "existing" && !isAbsolute(output.trustAnchorExistingKey)) {
      return { error: "existing trust-anchor bootstrap requires an absolute --trust-anchor-existing-key path" };
    }
    if (output.trustAnchorMode === "new" && output.trustAnchorExistingKey !== "none") {
      return { error: "new trust-anchor bootstrap requires --trust-anchor-existing-key none" };
    }
  }
  return output;
}

export function childEnvironment(env) {
  if (!env) return null;
  const override = env.PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE;
  return typeof override === "string" && override.length > 0
    ? { ...env, HOME: override, USERPROFILE: override }
    : env;
}

export function parseJsonFile(path, read) {
  try { return JSON.parse(read(path, "utf8")); } catch { return null; }
}

function repositoryAnchors(policy) {
  if (policy?.schema === CRITICAL_HUMAN_PROOF_POLICY_V3 && Array.isArray(policy.trustAnchors)) return policy.trustAnchors;
  return policy?.trustAnchor && typeof policy.trustAnchor === "object" ? [policy.trustAnchor] : [];
}

function validAuthority(authority, humanName) {
  return typeof authority?.keyReference === "string"
    && typeof authority?.publicKeySha256 === "string"
    && /^[a-f0-9]{64}$/u.test(authority.publicKeySha256)
    && authority.humanName === humanName;
}

function recoveryReceiptMatches(receipt, { root, directory, authority, humanName }) {
  return receipt?.schema === TRUST_ANCHOR_RECOVERY_SCHEMA
    && receipt.root === root
    && receipt.directory === directory
    && receipt.humanName === humanName
    && receipt.keyReference === authority?.keyReference
    && receipt.publicKeySha256 === authority?.publicKeySha256;
}

export function fileSnapshot(path, { exists, lstat, read }) {
  if (!exists(path)) return { path, present: false, bytes: null, mode: null };
  const stat = lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return null;
  return { path, present: true, bytes: read(path), mode: stat.mode & 0o777 };
}

export function atomicReplaceFile(path, bytes, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.trust-anchor-bootstrap-${randomBytes(12).toString("hex")}`;
  let fd;
  let created;
  try {
    fd = openSync(temporary, "wx", mode);
    created = fstatSync(fd);
    writeFileSync(fd, bytes);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, path);
  } catch (error) {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* preserve first failure */ } }
    try {
      const current = lstatSync(temporary);
      if (created && current.dev === created.dev && current.ino === created.ino) unlinkSync(temporary);
    } catch { /* unknown replacement is not ours to remove */ }
    throw error;
  }
}

export function restoreSnapshots(snapshots, exists = existsSync) {
  try {
    for (const snapshot of [...snapshots].reverse()) {
      if (snapshot.present) atomicReplaceFile(snapshot.path, snapshot.bytes, snapshot.mode);
      else if (exists(snapshot.path)) unlinkSync(snapshot.path);
    }
    return true;
  } catch {
    return false;
  }
}

function removeOwnedPemImportDirectory(directory, { exists, lstat }) {
  if (!exists(directory)) return true;
  const allowed = new Set(["po-private.pem", "po-public.pem", "trust-policy.json"]);
  try {
    const names = readdirSync(directory);
    if (names.some((name) => !allowed.has(name))) return false;
    for (const name of names) {
      const path = join(directory, name);
      const stat = lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return false;
    }
    for (const name of names) unlinkSync(join(directory, name));
    rmdirSync(directory);
    return true;
  } catch {
    return false;
  }
}

// A key already located at the canonical authority path is a reuse request, not
// an import. Resolve physical identities so Windows drive-letter case and slash
// spelling, as well as an alias to the same file, do not change this decision.
function isCanonicalExistingKey(existingKey, targetDirectory) {
  try {
    const actual = realpathSync.native(existingKey);
    const canonical = realpathSync.native(join(targetDirectory, "po-private.pem"));
    return process.platform === "win32"
      ? actual.toLowerCase() === canonical.toLowerCase()
      : actual === canonical;
  } catch {
    return false;
  }
}

/**
 * One attended first-anchor transaction owned by the public onboarding driver. The
 * underlying setup command is deliberately not published as a raw shell command: this
 * function supplies its exact argv, suppresses its JSON stdout (which contains filesystem
 * paths), verifies both durable directory pointers, and materializes only the public
 * key-reference/digest pair into the repository policy. The parent driver never reads or
 * returns private-key bytes; the attended po-human-approval child exclusively owns key
 * generation/import, and that child's ordinary stdout is suppressed from the driver JSON.
 */
export function applyTrustAnchorBootstrap({
  rootDir,
  mode,
  directory,
  humanName,
  existingKey,
  env = null,
  runSetup = spawnSync,
  runGit = spawnSync,
  read = readFileSync,
  exists = existsSync,
  lstat = lstatSync,
  writeMachine = writeMachinePlane,
  writePolicy = atomicReplaceFile,
} = {}) {
  const root = resolve(rootDir);
  const targetDirectory = resolve(directory);
  const targetDirectoryExisted = exists(targetDirectory);
  const effectiveEnv = childEnvironment(env) ?? process.env;
  const policyPath = join(root, CRITICAL_HUMAN_PROOF_POLICY_PATH);
  const existingPolicy = exists(policyPath) ? parseJsonFile(policyPath, read) : null;
  if (exists(policyPath) && existingPolicy === null) return { ok: false, code: "TRUST-ANCHOR-REPOSITORY-POLICY-INVALID" };

  const home = effectiveEnv.PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE
    ?? effectiveEnv.HOME
    ?? effectiveEnv.USERPROFILE
    ?? homedir();
  const machineDependencies = { homedirFn: () => home };
  const machinePath = machinePlaneFilePath(machineDependencies);
  if (machinePath === null) {
    return {
      ok: false,
      code: "TRUST-ANCHOR-MACHINE-PLANE-UNAVAILABLE",
      reason: `the machine-plane file path cannot be derived from the home directory ${typeof home === "string" && home !== "" ? `"${home}"` : "(none: HOME, USERPROFILE and PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE are all unset)"}; `
        + "name an existing absolute home directory in HOME (or USERPROFILE on Windows) and run the command again",
    };
  }
  const common = runGit("git", ["-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
    encoding: "utf8", shell: false, env: effectiveEnv,
  });
  if (!isSuccessfulSpawn(common)) return { ok: false, code: "TRUST-ANCHOR-REPOSITORY-POINTER-READBACK-FAILED" };
  const commonDir = resolve(root, String(common.stdout ?? "").trim());
  const repositoryPointerPath = join(commonDir, "agent-pipeline", "po-key-directory.json");
  const recoveryPath = join(commonDir, "agent-pipeline", "first-anchor-bootstrap-recovery.json");
  const snapshots = [policyPath, machinePath, repositoryPointerPath]
    .map((path) => fileSnapshot(path, { exists, lstat, read }));
  if (snapshots.some((snapshot) => snapshot === null)) return { ok: false, code: "TRUST-ANCHOR-TRANSACTION-PREIMAGE-UNSAFE" };
  let setupStarted = false;
  const fail = (code) => {
    if (!setupStarted) return { ok: false, code };
    const stateRestored = restoreSnapshots(snapshots, exists);
    const importedCopyRestored = mode !== "existing" || targetDirectoryExisted
      || removeOwnedPemImportDirectory(targetDirectory, { exists, lstat });
    return stateRestored && importedCopyRestored
      ? { ok: false, code }
      : { ok: false, code: `${code}-ROLLBACK-FAILED` };
  };

  const observedPlane = readMachinePlane(machineDependencies);
  if (observedPlane.status === "invalid") return fail("TRUST-ANCHOR-MACHINE-PLANE-INVALID");
  if (observedPlane.status === "valid"
    && typeof observedPlane.plane.poKeyDirectory === "string"
    && observedPlane.plane.poKeyDirectory.length > 0
    && resolve(observedPlane.plane.poKeyDirectory) !== targetDirectory) {
    return fail("TRUST-ANCHOR-MACHINE-CONFLICT");
  }
  const beforeRepositoryPointer = parseJsonFile(repositoryPointerPath, read);
  if (beforeRepositoryPointer !== null
    && resolve(beforeRepositoryPointer.poKeyDirectory ?? ".") !== targetDirectory) {
    return fail("TRUST-ANCHOR-REPOSITORY-POINTER-CONFLICT");
  }
  const beforeAuthority = parseJsonFile(join(targetDirectory, "trust-policy.json"), read);
  const recoveryReceipt = parseJsonFile(recoveryPath, read);
  if (exists(recoveryPath)
    && (mode !== "new" || !validAuthority(beforeAuthority, humanName)
      || !recoveryReceiptMatches(recoveryReceipt, {
        root, directory: targetDirectory, authority: beforeAuthority, humanName,
      }))) {
    return fail("TRUST-ANCHOR-RECOVERY-RECEIPT-CONFLICT");
  }
  const recoveringNewAuthority = mode === "new" && recoveryReceipt !== null
    && validAuthority(beforeAuthority, humanName)
    && recoveryReceiptMatches(recoveryReceipt, {
      root, directory: targetDirectory, authority: beforeAuthority, humanName,
    });
  const currentAnchors = repositoryAnchors(existingPolicy);
  if (currentAnchors.length > 0) {
    const same = currentAnchors.length === 1
      && beforeAuthority !== null
      && currentAnchors[0].keyReference === beforeAuthority.keyReference
      && currentAnchors[0].publicKeySha256 === beforeAuthority.publicKeySha256;
    if (!same) return fail("TRUST-ANCHOR-REPOSITORY-CONFLICT");
    const pointersMatch = observedPlane.status === "valid"
      && resolve(observedPlane.plane.poKeyDirectory ?? ".") === targetDirectory
      && resolve(beforeRepositoryPointer?.poKeyDirectory ?? ".") === targetDirectory;
    if (pointersMatch) {
      if (recoveringNewAuthority) {
        try { unlinkSync(recoveryPath); } catch { return fail("TRUST-ANCHOR-RECOVERY-RECEIPT-CLEANUP-FAILED"); }
      }
      return { ok: true, code: "TRUST-ANCHOR-BOOTSTRAP-COMPLETE", mode, alreadyComplete: true };
    }
    return fail("TRUST-ANCHOR-PARTIAL-STATE-REQUIRES-NOVA-B");
  }

  const setupArgs = [
    PO_HUMAN_APPROVAL_SCRIPT_PATH,
    "setup",
    "--repo-root", root,
    "--directory", targetDirectory,
    "--human-name", humanName,
  ];
  if (mode === "existing" && !isCanonicalExistingKey(existingKey, targetDirectory)) {
    setupArgs.push("--existing-key", resolve(existingKey));
  }
  setupStarted = true;
  if (!recoveringNewAuthority) {
    const setup = runSetup(process.execPath, setupArgs, {
      shell: false,
      stdio: ["inherit", "ignore", "inherit"],
      env: effectiveEnv,
    });
    if (!isSuccessfulSpawn(setup)) return fail("TRUST-ANCHOR-SETUP-FAILED");
  }

  const authority = parseJsonFile(join(targetDirectory, "trust-policy.json"), read);
  if (!validAuthority(authority, humanName)) {
    return fail("TRUST-ANCHOR-AUTHORITY-READBACK-FAILED");
  }
  if (mode === "new" && !recoveringNewAuthority) {
    try {
      atomicReplaceFile(recoveryPath, `${JSON.stringify({
        schema: TRUST_ANCHOR_RECOVERY_SCHEMA,
        root,
        directory: targetDirectory,
        humanName,
        keyReference: authority.keyReference,
        publicKeySha256: authority.publicKeySha256,
      }, null, 2)}\n`);
    } catch {
      return fail("TRUST-ANCHOR-RECOVERY-RECEIPT-WRITE-FAILED");
    }
  }

  const anchoredAlready = currentAnchors.length === 1
    && currentAnchors[0].keyReference === authority.keyReference
    && currentAnchors[0].publicKeySha256 === authority.publicKeySha256;
  if (currentAnchors.length > 0 && !anchoredAlready) return fail("TRUST-ANCHOR-REPOSITORY-CONFLICT");

  // Bootstrap owns the repository pointer on every path that reaches here: the setup child writes the machine
  // plane only (decision AC), so the pointer binding this repository to its key directory is written here.
  try {
    atomicReplaceFile(repositoryPointerPath, `${JSON.stringify({
      schema: "pipeline.po-key-directory.v1",
      poKeyDirectory: targetDirectory,
      updatedAt: new Date().toISOString(),
    }, null, 2)}\n`);
  } catch {
    return fail("TRUST-ANCHOR-REPOSITORY-POINTER-WRITE-FAILED");
  }
  const repositoryPointer = parseJsonFile(repositoryPointerPath, read);
  if (resolve(repositoryPointer?.poKeyDirectory ?? ".") !== targetDirectory) {
    return fail("TRUST-ANCHOR-REPOSITORY-POINTER-READBACK-FAILED");
  }
  const nextPlane = observedPlane.status === "valid"
    ? { ...observedPlane.plane, poKeyDirectory: targetDirectory, updatedAt: new Date().toISOString() }
    : {
      schema: MACHINE_PLANE_SCHEMA,
      poKeyDirectory: targetDirectory,
      pushApprovalDefault: "signature",
      routing: null,
      language: null,
      session: null,
      usage: null,
      updatedAt: new Date().toISOString(),
    };
  try { writeMachine(nextPlane, machineDependencies); }
  catch { return fail("TRUST-ANCHOR-MACHINE-POINTER-WRITE-FAILED"); }
  const machinePlane = readMachinePlane(machineDependencies);
  if (machinePlane.status !== "valid" || resolve(machinePlane.plane.poKeyDirectory ?? ".") !== targetDirectory) {
    return fail("TRUST-ANCHOR-MACHINE-POINTER-READBACK-FAILED");
  }

  if (!exists(policyPath)) return fail("TRUST-ANCHOR-REPOSITORY-POLICY-MISSING");
  const stat = lstat(policyPath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) {
    return fail("TRUST-ANCHOR-REPOSITORY-POLICY-UNSAFE");
  }
  if (!anchoredAlready) {
    const waivedKinds = Array.isArray(existingPolicy.waivedKinds) ? [...existingPolicy.waivedKinds] : [];
    const nextPolicy = {
      ...existingPolicy,
      schema: CRITICAL_HUMAN_PROOF_POLICY_V3,
      waivedKinds,
      trustAnchors: [{ keyReference: authority.keyReference, publicKeySha256: authority.publicKeySha256 }],
    };
    delete nextPolicy.trustAnchor;
    try { writePolicy(policyPath, `${JSON.stringify(nextPolicy, null, 2)}\n`, stat.mode & 0o777); }
    catch { return fail("TRUST-ANCHOR-REPOSITORY-MATERIALIZATION-WRITE-FAILED"); }
  }
  const readback = parseJsonFile(policyPath, read);
  const anchors = repositoryAnchors(readback);
  if (anchors.length !== 1
    || anchors[0].keyReference !== authority.keyReference
    || anchors[0].publicKeySha256 !== authority.publicKeySha256) {
    return fail("TRUST-ANCHOR-REPOSITORY-MATERIALIZATION-READBACK-FAILED");
  }
  if (mode === "new" && exists(recoveryPath)) {
    try { unlinkSync(recoveryPath); }
    catch { return fail("TRUST-ANCHOR-RECOVERY-RECEIPT-CLEANUP-FAILED"); }
  }
  return { ok: true, code: "TRUST-ANCHOR-BOOTSTRAP-COMPLETE", mode };
}

// Existing-public-authority reuse is a fixed first-anchor operation. The public
// digest selects current observations; only this module's fresh private plan
// authorizes its fixed writer. No setup, key import or pointer write is involved.
export const EXISTING_PUBLIC_TRUST_ANCHOR_SCHEMA = "pipeline.existing-public-trust-anchor-materialization.v1";

const existingPublicTrustAnchorPlans = new WeakMap();

const EXISTING_ANCHOR_MAX_BYTES = 262144;

function existingAnchorRefusal(code, stateDisposition = "unchanged") {
  return { schema: EXISTING_PUBLIC_TRUST_ANCHOR_SCHEMA, status: "refused", ok: false, code, stateDisposition, nextAction: null };
}

function existingAnchorFailure(code) { throw Object.assign(new Error(code), { existingAnchorCode: code }); }

function existingAnchorIdentity(stat) {
  return ["dev", "ino", "mode", "nlink", "uid", "gid", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key]));
}

function existingAnchorSame(left, right) { return JSON.stringify(left) === JSON.stringify(right); }

function existingAnchorParents(path) {
  const records = [];
  let cursor = dirname(path);
  while (true) {
    const stat = lstatSync(cursor, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(cursor) !== cursor) existingAnchorFailure("TRUST-ANCHOR-TRANSACTION-PREIMAGE-UNSAFE");
    if (process.platform !== "win32" && (Number(stat.mode) & 0o022) !== 0
      && (Number(stat.mode) & 0o1000) === 0) existingAnchorFailure("TRUST-ANCHOR-TRANSACTION-PREIMAGE-UNSAFE");
    records.push({ path: cursor, identity: [stat.dev, stat.ino, stat.mode, stat.uid, stat.gid].map(String) });
    const parent = dirname(cursor);
    if (parent === cursor) return records;
    cursor = parent;
  }
}

function existingAnchorRead(path) {
  const parents = existingAnchorParents(path);
  const before = lstatSync(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n
    || before.size < 1n || before.size > BigInt(EXISTING_ANCHOR_MAX_BYTES)
    || realpathSync(path) !== path
    || (process.platform !== "win32" && ((Number(before.mode) & 0o022) !== 0
      || (typeof process.getuid === "function" && before.uid !== BigInt(process.getuid()))))) {
    existingAnchorFailure("TRUST-ANCHOR-TRANSACTION-PREIMAGE-UNSAFE");
  }
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const identity = existingAnchorIdentity(before);
    if (!existingAnchorSame(identity, existingAnchorIdentity(fstatSync(fd, { bigint: true })))) existingAnchorFailure("TRUST-ANCHOR-PLAN-DRIFT");
    const bytes = Buffer.alloc(Number(before.size));
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (count < 1) existingAnchorFailure("TRUST-ANCHOR-PLAN-DRIFT");
      offset += count;
    }
    if (readSync(fd, Buffer.alloc(1), 0, 1, offset) !== 0
      || !existingAnchorSame(identity, existingAnchorIdentity(fstatSync(fd, { bigint: true })))
      || !existingAnchorSame(identity, existingAnchorIdentity(lstatSync(path, { bigint: true })))
      || !existingAnchorSame(parents, existingAnchorParents(path))) existingAnchorFailure("TRUST-ANCHOR-PLAN-DRIFT");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { path, parents, identity, bytes, text, sha256: createHash("sha256").update(bytes).digest("hex"), mode: Number(before.mode) & 0o777 };
  } finally { closeSync(fd); }
}

function existingAnchorAssertInputs(inputs) {
  for (const input of inputs) {
    const current = existingAnchorRead(input.path);
    if (current.sha256 !== input.sha256 || !existingAnchorSame(current.identity, input.identity)
      || !existingAnchorSame(current.parents, input.parents)) existingAnchorFailure("TRUST-ANCHOR-PLAN-DRIFT");
  }
}

// Locate top-level value spans without reformatting requiredKinds or waivers.
// JSON.parse supplies syntax validation; this scanner additionally rejects
// duplicate top-level keys rather than normalizing an ambiguous policy.
function existingAnchorFields(text) {
  JSON.parse(text);
  let cursor = 0;
  const fields = new Map();
  const space = () => { while (/\s/u.test(text[cursor] ?? "") && cursor < text.length) cursor += 1; };
  const stringEnd = () => {
    const start = cursor++;
    while (cursor < text.length) {
      if (text[cursor] === "\\") cursor += 2;
      else if (text[cursor++] === '"') return { start, end: cursor };
    }
    existingAnchorFailure("TRUST-ANCHOR-REPOSITORY-POLICY-INVALID");
  };
  space();
  if (text[cursor++] !== "{") existingAnchorFailure("TRUST-ANCHOR-REPOSITORY-POLICY-INVALID");
  space();
  while (text[cursor] !== "}") {
    const key = stringEnd();
    const name = JSON.parse(text.slice(key.start, key.end));
    if (fields.has(name)) existingAnchorFailure("TRUST-ANCHOR-REPOSITORY-POLICY-INVALID");
    space(); cursor += 1; space();
    const start = cursor;
    let depth = 0;
    while (cursor < text.length) {
      const char = text[cursor];
      if (char === '"') stringEnd();
      else if (char === "{" || char === "[") { depth += 1; cursor += 1; }
      else if (char === "}" || char === "]") { if (depth === 0) break; depth -= 1; cursor += 1; }
      else if (char === "," && depth === 0) break;
      else cursor += 1;
    }
    let end = cursor;
    while (end > start && /\s/u.test(text[end - 1])) end -= 1;
    fields.set(name, { start, end });
    space();
    if (text[cursor] === ",") { cursor += 1; space(); } else break;
  }
  return { fields, close: cursor };
}

function existingAnchorPostimage(policyInput, authority) {
  const located = existingAnchorFields(policyInput.text);
  const value = JSON.parse(policyInput.text);
  const schema = located.fields.get("schema");
  const additions = [];
  const edits = [{ ...schema, bytes: JSON.stringify(CRITICAL_HUMAN_PROOF_POLICY_V3) }];
  const anchorBytes = JSON.stringify([{ keyReference: authority.keyReference, publicKeySha256: authority.publicKeySha256 }]);
  if (located.fields.has("trustAnchors")) edits.push({ ...located.fields.get("trustAnchors"), bytes: anchorBytes });
  else additions.push(`"trustAnchors": ${anchorBytes}`);
  if (!Object.hasOwn(value, "waivedKinds")) additions.push('"waivedKinds": []');
  if (additions.length) edits.push({ start: located.close, end: located.close, bytes: `, ${additions.join(", ")}` });
  let text = policyInput.text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, edit.start) + edit.bytes + text.slice(edit.end);
  const post = JSON.parse(text);
  if (JSON.stringify(post.requiredKinds) !== JSON.stringify(value.requiredKinds)
    || JSON.stringify(post.waivedKinds) !== JSON.stringify(value.waivedKinds ?? [])) existingAnchorFailure("TRUST-ANCHOR-REPOSITORY-POLICY-INVALID");
  return Buffer.from(text, "utf8");
}

export function planExistingPublicTrustAnchorMaterialization({ rootDir, runner } = {}) {
  try {
    if (!RUNNERS.has(runner) || typeof rootDir !== "string") return existingAnchorRefusal("TRUST-ANCHOR-EXISTING-AUTHORITY-UNAVAILABLE");
    const root = resolve(rootDir);
    if (realpathSync(root) !== root || !lstatSync(root).isDirectory()) return existingAnchorRefusal("TRUST-ANCHOR-TRANSACTION-PREIMAGE-UNSAFE");
    const commonObservation = spawnSync("git", ["-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"], timeout: 5000, maxBuffer: 65536,
    });
    if (!isSuccessfulSpawn(commonObservation) || !isAbsolute(String(commonObservation.stdout ?? "").trim())) return existingAnchorRefusal("TRUST-ANCHOR-EXISTING-AUTHORITY-UNAVAILABLE");
    const common = String(commonObservation.stdout).trim();
    if (realpathSync(common) !== common) return existingAnchorRefusal("TRUST-ANCHOR-TRANSACTION-PREIMAGE-UNSAFE");
    const receiptPath = resolveInitialAnswersState(root, "local", { requireGit: true }).receipt;
    const receiptInput = existingAnchorRead(receiptPath);
    const sourceInput = existingAnchorRead(join(root, "pipeline.user.yaml"));
    const manifestInput = existingAnchorRead(join(root, "project", "pipeline.yaml"));
    const receipt = JSON.parse(receiptInput.text);
    existingAnchorFields(receiptInput.text);
    const source = parseYaml(sourceInput.text);
    const manifest = parseYaml(manifestInput.text);
    if (receipt.schema !== PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA || receipt.root !== root || receipt.runner !== runner
      || !["signature", "chat"].includes(receipt.pushApprovalPreference) || !["de", "en"].includes(receipt.language)
      || !ADVISOR_EXPORT_CONSENT_MODES.has(receipt.advisorExportConsent) || !validatePipelineUserV3(source).ok
      || source.gates?.human_approval !== receipt.pushApprovalPreference || source.gates?.push_approval !== receipt.pushApprovalPreference
      || source.advisor_export?.consent !== receipt.advisorExportConsent || source.language?.human_facing !== receipt.language
      || manifest.language?.human_facing !== receipt.language) return existingAnchorRefusal("TRUST-ANCHOR-INITIAL-ANSWERS-CONFLICT");
    if (receipt.pushApprovalPreference === "chat") {
      existingAnchorAssertInputs([receiptInput, sourceInput, manifestInput]);
      return { schema: EXISTING_PUBLIC_TRUST_ANCHOR_SCHEMA, status: "not-required", ok: true, nextAction: null };
    }
    const home = process.env.PIPELINE_ONBOARDING_HOMEDIR_OVERRIDE ?? homedir();
    const machineDependencies = { homedirFn: () => home };
    const machinePath = machinePlaneFilePath(machineDependencies);
    if (machinePath === null) return existingAnchorRefusal("TRUST-ANCHOR-EXISTING-AUTHORITY-UNAVAILABLE");
    const machineInput = existingAnchorRead(machinePath);
    const plane = readMachinePlane(machineDependencies);
    existingAnchorFields(machineInput.text);
    if (plane.status !== "valid" || plane.plane.pushApprovalDefault !== "signature" || plane.plane.language !== receipt.language
      || typeof plane.plane.poKeyDirectory !== "string" || !isAbsolute(plane.plane.poKeyDirectory)) return existingAnchorRefusal("TRUST-ANCHOR-EXISTING-AUTHORITY-UNAVAILABLE");
    const directory = resolve(plane.plane.poKeyDirectory);
    if (directory === root || directory.startsWith(`${root}${sep}`) || realpathSync(directory) !== directory) return existingAnchorRefusal("TRUST-ANCHOR-TRANSACTION-PREIMAGE-UNSAFE");
    const authorityInput = existingAnchorRead(join(directory, "trust-policy.json"));
    const pointerInput = existingAnchorRead(join(common, "agent-pipeline", "po-key-directory.json"));
    const policyInput = existingAnchorRead(join(root, CRITICAL_HUMAN_PROOF_POLICY_PATH));
    const authority = JSON.parse(authorityInput.text);
    const pointer = JSON.parse(pointerInput.text);
    existingAnchorFields(authorityInput.text); existingAnchorFields(pointerInput.text); existingAnchorFields(policyInput.text);
    const authorityKeys = Object.keys(authority).sort();
    if (!existingAnchorSame(authorityKeys, ["keyReference", "publicKeySha256"])
      && !existingAnchorSame(authorityKeys, ["humanName", "keyReference", "publicKeySha256"])) return existingAnchorRefusal("TRUST-ANCHOR-EXISTING-AUTHORITY-UNAVAILABLE");
    if (typeof authority.keyReference !== "string" || !authority.keyReference.trim()
      || !/^[a-f0-9]{64}$/u.test(authority.publicKeySha256 ?? "")
      || (Object.hasOwn(authority, "humanName") && (typeof authority.humanName !== "string" || !authority.humanName.trim()))) return existingAnchorRefusal("TRUST-ANCHOR-EXISTING-AUTHORITY-UNAVAILABLE");
    if (pointer.schema !== "pipeline.po-key-directory.v1" || pointer.poKeyDirectory !== plane.plane.poKeyDirectory
      || resolve(pointer.poKeyDirectory) !== directory) return existingAnchorRefusal("TRUST-ANCHOR-REPOSITORY-CONFLICT");
    const policy = readCriticalHumanProofPolicy(root);
    if (!policy.ok) return existingAnchorRefusal("TRUST-ANCHOR-REPOSITORY-POLICY-INVALID");
    const anchors = policy.trustAnchors ?? (policy.trustAnchor === null ? [] : [policy.trustAnchor]);
    const alreadyComplete = anchors.length === 1 && anchors[0].keyReference === authority.keyReference && anchors[0].publicKeySha256 === authority.publicKeySha256;
    if (anchors.length > 0 && !alreadyComplete) return existingAnchorRefusal("TRUST-ANCHOR-REPOSITORY-CONFLICT");
    const inputs = [receiptInput, sourceInput, manifestInput, machineInput, authorityInput, pointerInput, policyInput];
    const postBytes = alreadyComplete ? policyInput.bytes : existingAnchorPostimage(policyInput, authority);
    existingAnchorAssertInputs(inputs);
    const planSha256 = createHash("sha256").update(canonicalJson({ root, runner,
      inputs: inputs.map(input => ({ pathSha256: createHash("sha256").update(input.path).digest("hex"), identity: input.identity, sha256: input.sha256, parents: input.parents })),
      postSha256: createHash("sha256").update(postBytes).digest("hex"), alreadyComplete,
    })).digest("hex");
    const action = Object.freeze({ kind: "command", executable: process.execPath,
      argv: Object.freeze([ONBOARDING_SCRIPT_PATH, "materialize-existing-trust-anchor", "--root", root, "--runner", runner, "--plan-sha256", planSha256, "--activate"]),
      mutation: true, requiresConfirmation: false,
      expected: Object.freeze({ schema: EXISTING_PUBLIC_TRUST_ANCHOR_SCHEMA, statuses: Object.freeze(["materialized", "no-op"]) }) });
    const plan = Object.freeze({ schema: EXISTING_PUBLIC_TRUST_ANCHOR_SCHEMA, status: "planned", ok: true, root, runner, planSha256, nextAction: action });
    existingPublicTrustAnchorPlans.set(plan, { signature: canonicalJson(plan), inputs, policyInput, postBytes, alreadyComplete });
    return plan;
  } catch (error) { return existingAnchorRefusal(error?.existingAnchorCode ?? "TRUST-ANCHOR-EXISTING-AUTHORITY-UNAVAILABLE"); }
}

export function applyExistingPublicTrustAnchorMaterialization(plan) {
  const state = plan && existingPublicTrustAnchorPlans.get(plan);
  if (!state || canonicalJson(plan) !== state.signature) return existingAnchorRefusal("TRUST-ANCHOR-INVALID-PRIVATE-PLAN");
  existingPublicTrustAnchorPlans.delete(plan);
  let temporary = null; let temporaryIdentity = null; let fd; let renamed = false;
  try {
    existingAnchorAssertInputs(state.inputs);
    if (state.alreadyComplete) return { schema: EXISTING_PUBLIC_TRUST_ANCHOR_SCHEMA, status: "no-op", ok: true, planSha256: plan.planSha256, alreadyComplete: true, nextAction: null };
    const policyPath = state.policyInput.path;
    temporary = `${policyPath}.existing-public-anchor-${randomBytes(12).toString("hex")}`;
    fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), state.policyInput.mode);
    temporaryIdentity = existingAnchorIdentity(fstatSync(fd, { bigint: true }));
    fchmodSync(fd, state.policyInput.mode);
    writeFileSync(fd, state.postBytes); fsyncSync(fd);
    const writtenIdentity = existingAnchorIdentity(fstatSync(fd, { bigint: true }));
    closeSync(fd); fd = undefined;
    const temporaryReadback = existingAnchorRead(temporary);
    if (!existingAnchorSame(temporaryReadback.identity, writtenIdentity)
      || temporaryReadback.identity[0] !== temporaryIdentity[0] || temporaryReadback.identity[1] !== temporaryIdentity[1]
      || temporaryReadback.sha256 !== createHash("sha256").update(state.postBytes).digest("hex")) existingAnchorFailure("TRUST-ANCHOR-REPOSITORY-MATERIALIZATION-READBACK-FAILED");
    existingAnchorAssertInputs(state.inputs);
    renameSync(temporary, policyPath); renamed = true;
    const directoryFd = openSync(dirname(policyPath), constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0));
    try {
      const directoryStat = fstatSync(directoryFd, { bigint: true });
      if (!existingAnchorSame([directoryStat.dev, directoryStat.ino, directoryStat.mode, directoryStat.uid, directoryStat.gid].map(String), state.policyInput.parents[0].identity)) existingAnchorFailure("TRUST-ANCHOR-PLAN-DRIFT");
      fsyncSync(directoryFd);
    } finally { closeSync(directoryFd); }
    const post = existingAnchorRead(policyPath);
    if (post.sha256 !== temporaryReadback.sha256 || post.mode !== state.policyInput.mode
      || post.identity[0] !== temporaryReadback.identity[0] || post.identity[1] !== temporaryReadback.identity[1]) existingAnchorFailure("TRUST-ANCHOR-REPOSITORY-MATERIALIZATION-READBACK-FAILED");
    existingAnchorAssertInputs(state.inputs.filter(input => input !== state.policyInput));
    const validated = readCriticalHumanProofPolicy(plan.root);
    const finalReadback = existingAnchorRead(policyPath);
    if (!validated.ok || finalReadback.sha256 !== post.sha256
      || !existingAnchorSame(finalReadback.identity, post.identity) || !existingAnchorSame(finalReadback.parents, post.parents)) existingAnchorFailure("TRUST-ANCHOR-REPOSITORY-MATERIALIZATION-READBACK-FAILED");
    return { schema: EXISTING_PUBLIC_TRUST_ANCHOR_SCHEMA, status: "materialized", ok: true, planSha256: plan.planSha256, alreadyComplete: false, nextAction: null };
  } catch (error) {
    return existingAnchorRefusal(renamed ? "TRUST-ANCHOR-DURABILITY-UNKNOWN" : error?.existingAnchorCode ?? "TRUST-ANCHOR-REPOSITORY-MATERIALIZATION-WRITE-FAILED", renamed ? "durability-unknown" : "unchanged");
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* preserve first failure */ } }
    if (!renamed && temporary !== null && temporaryIdentity !== null) {
      try {
        const current = existingAnchorRead(temporary);
        if (current.identity[0] === temporaryIdentity[0] && current.identity[1] === temporaryIdentity[1]
          && current.sha256 === createHash("sha256").update(state.postBytes).digest("hex")) unlinkSync(temporary);
      } catch { /* retain unknown/foreign temporary state */ }
    }
  }
}

/**
 * Deterministic, key-sorted JSON serialization used only to compare two `inspect`
 * responses for equivalence (the re-anchor progress check in `driveOnboardingInit`). Plain
 * `JSON.stringify` equality would already hold for two same-shaped objects produced by the
 * same code path, but sorting keys first removes any dependence on insertion order, which
 * is not part of the onboarding CLI's contract -- so this cannot flag a false "no progress"
 * over a harmless key-ordering difference.
 */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function hostRouteReadback({
  root,
  runner,
  cause,
  mutationsExecuted,
  scriptPath = ONBOARDING_INIT_SCRIPT_PATH,
  guidance = null,
}) {
  return {
    executionBoundary: "host",
    cause,
    mutationsExecuted,
    guidance: guidance ?? `This execution context refuses to start child processes (${cause}), so the onboarding cannot run here. ${mutationsExecuted === 0 ? "Nothing was changed. " : "Earlier steps are on disk; the run resumes from them. "}Run retryAction at the host boundary (outside the sandbox, with the host route this runner offers) from its first call; do not retry it inside the sandbox.`,
    retryAction: {
      kind: "command", executable: process.execPath,
      argv: [scriptPath, "--root", root, ...(runner ? ["--runner", runner] : [])],
      mutation: false, requiresConfirmation: false, executionBoundary: "host",
      expected: { schema: SCHEMA },
    },
  };
}

function isReadOnlyGitDirectory(root) {
  try {
    const gitPath = join(root, ".git");
    if (!existsSync(gitPath)) return false;
    accessSync(gitPath, constants.W_OK);
    return false;
  } catch {
    return true;
  }
}

export function codexReadOnlyGitHostRoute({
  root,
  runner,
  output,
  scriptPath = ONBOARDING_INIT_SCRIPT_PATH,
  mutationsExecuted = 0,
}) {
  if (runner !== "codex" || !output || typeof output !== "object") return null;
  const diagnostics = Array.isArray(output.diagnostics) ? output.diagnostics : [];
  const hasCode = (code) => diagnostics.some((entry) => entry?.code === code);
  const isMountReadOnly = output.status === "repository-mount-read-only"
    && (hasCode("repository_control_path_read_only") || output.repository?.status === "control-path-read-only");
  const isPartialAuthority = output.status === "partial"
    && hasCode("partial_authority")
    && output.repository?.status === "host-managed"
    && (output.repository?.gitVersion === null || isReadOnlyGitDirectory(root));
  if (!isMountReadOnly && !isPartialAuthority) return null;
  const cause = isMountReadOnly ? "repository_control_path_read_only" : "partial_authority";
  return hostRouteReadback({
    root,
    runner,
    cause,
    mutationsExecuted,
    scriptPath,
    guidance: `Codex's workspace sandbox mounts .git read-only (${cause}), so onboarding inspection cannot verify or write Git control state here. ${mutationsExecuted === 0 ? "Nothing was changed. " : "Earlier steps are on disk; the run resumes from them. "}Re-run retryAction at the host boundary with sandbox_permissions: "require_escalated" from its first call; do not retry it inside the sandbox.`,
  });
}
