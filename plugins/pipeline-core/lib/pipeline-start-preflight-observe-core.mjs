// SPDX-License-Identifier: SUL-1.0

/**
 * The pipeline-start preflight observer itself (observePipelineStartPreflight) and its envelope constants.
 * Moved byte-exact out of scripts/pipeline-start-preflight.mjs (candidate 33 layer order: lib imports
 * only lib); the script keeps its command line and re-exports every name it exported before.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { resolveGitCommonDir } from "./guard-dispatch-budget-core.mjs";
import { ensureAgentPipelineRoot } from "./hardened-private-directory.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadManifestSafe, resolveHumanFacingLanguage } from "./manifest.mjs";
import { onboardingConsentQuestion } from "./onboarding-consent-scope.mjs";
import { measureBootstrapPayload } from "./bootstrap-payload-budget.mjs";
import { observeArchitectureAdoptionOrientation } from "./architecture-adoption-orientation.mjs";
import { inspectArchitectureDecisionContinuity } from "./architecture-decision-continuity.mjs";
// NVA-K-DRIVERREACH (backlog: 2026-08-28-the-guided-driver-is-neither-discoverable-nor-
// runnable.md): the same typed readiness check the readiness guard itself uses
// (guard-lifecycle-ready.mjs), reused here read-only to decide whether THIS bootstrap's
// `nextAction` should point a not-yet-onboarded project at the guided driver instead of the
// bare `inspect` -- never to re-implement or duplicate that guard's own logic.
import { ProjectOnboardingReadyError, requireProjectOnboardingReady } from "./project-onboarding-ready-gate.mjs";
import { observeCodexPublicCoreIdentity, observePublicCoreIdentity } from "./public-core-observation.mjs";
import { RULESET_SOURCE_SCHEMA } from "./ruleset-source.mjs";
import { observeGovernanceScope, governanceScopeFailureDiagnostic, governanceScopeDiagnosticAction, governanceScopeStatusText, readGovernanceEnrollmentRetirement } from "./governance-scope.mjs";
import { deps as onboardingDeps, observeUninstalledState } from "./project-onboarding-v3-core.mjs";
import { observeAntigravityLoadedTopologyWithWiring as observeAntigravityLoadedTopology } from "./antigravity-topology-refresh-host.mjs";
import { assessWindowsAuthorityReadiness } from "./windows-authority-readiness.mjs";
import { observeAddressRootBound } from "./session-power-address-repair.mjs";
import { evaluateSelfApplicationAttestation, pluginRootHasSelfApplicationGit } from "./self-application-attestation-gate.mjs";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { applyMandatoryHookGate, assessMandatoryHookReadiness, checkCloneProvisioning } from "./check-clone-provisioning-core.mjs";
// The manifest-version resolver and the bootstrap scratch lifecycle live in a lib core so hooks import them without reaching into scripts/.
// `export ... from` makes no local binding, so the two functions this file calls itself are imported separately.
import { resolvePluginManifestVersion } from "./pipeline-start-preflight-core.mjs";
import {
  DEFAULT_INSTALLED_PLUGIN_PROTECTED_PATHS,
  INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER,
  resolveClaudeRegistryBinding,
  readInstalledPluginAttestationSetup,
  resolveCodexRegistrySource,
  installedPluginAttestationSetupCommand,
  writeClaudeRegistryInstalledPluginReceipt,
  verifyLocalDevelopmentInstalledPluginReceipt,
} from "./installed-plugin-attestation-host-core.mjs";
import { LOCAL_PLUGIN_ID, PLUGIN_ID, describeClaudeRegistryBindingRepair, installedPipelineIdentity, observeCodexRegistryContentBinding, observeDutyNotRuntimeLive, readClaudeKnownMarketplaces, readInstalledPluginList, resolveActiveRunner, resolveCodexAttestationSourceForPreflight } from "./pipeline-start-preflight-plugin-core.mjs";
import { ANTIGRAVITY_HARD_ENFORCEMENT_NOT_OBSERVED_STATUS, observeAntigravityHardEnforcement, observeConcurrentSessionWarning, observeContinuityAuthorityDrift, observePrePushHookInstallation, observeUnseenPushToRemote, planMandatoryHookRefresh, staleMandatoryHookSnapshots } from "./pipeline-start-preflight-hooks-core.mjs";
import { attachModelRoleBootstrap, observeCoordinatorModelDrift, scopePreflightToRole } from "./pipeline-start-preflight-core.mjs";

const PIPELINE_START_PREFLIGHT_SCRIPT_URL = new URL("../scripts/pipeline-start-preflight.mjs", import.meta.url).href;

export const SCHEMA = "pipeline.start-preflight.v1";

/**
 * What `status` ranges over -- declared, not implied (SETUPSTATUS-1). This preflight resolves
 * the loaded plugin distribution's identity and nothing else: it never reads
 * `pipeline.user.yaml`, so `ready` is never a statement that project setup is complete. A
 * greenfield session read it as one, next to the SessionStart setup-check reporting the file
 * missing, and had no basis to choose. Naming the scope makes the two statements reconcilable
 * by construction; `setup-check.mjs`'s `reconcileSetupObservation` refuses an undeclared one.
 */
export const STATUS_SCOPE = "plugin-distribution-identity-and-mandatory-local-hooks";

const NORMAL_BOOTSTRAP_CHECKS = Object.freeze([
  "lifecycle",
  "authority",
  "calibration",
  "handover",
  "verify",
  "continuation",
  "architecture",
]);

export function normalBootstrapPayloadReceipt(payload) {
  const measurement = measureBootstrapPayload(payload, {
    mode: "normal",
    runner: "runner-neutral",
  });
  return {
    schema: "pipeline.bootstrap-payload-receipt.v1",
    mode: "normal",
    retainedChecks: NORMAL_BOOTSTRAP_CHECKS,
    originalMeasurement: measurement,
    emittedMeasurement: measurement,
    overBudget: !measurement.withinBudget,
    truncated: false,
  };
}

// G20-45: the consent question (operator language: the project's human-facing language, English when unknown) and the command that
// records the answer. The record is written right after the first onboarding apply, never before: a `.claude/` file in a fresh root
// makes the onboarding inspection read it as a partial authority.
function onboardingConsentFields({ rootDir, scriptUrl }) {
  let language = "en";
  try {
    const manifest = loadManifestSafe(rootDir);
    const resolved = manifest ? resolveHumanFacingLanguage(manifest) : null;
    if (resolved?.ok) language = resolved.value;
  } catch { /* an unreadable manifest keeps English */ }
  return {
    consentQuestion: onboardingConsentQuestion({ language }),
    consentRecordAction: {
      kind: "command",
      executable: process.execPath,
      argv: [resolve(dirname(fileURLToPath(scriptUrl)), "onboarding-consent-mark.mjs"), "record", "--root", rootDir, "--session-id", "onboarding", "--answer", "yes", "--quote", "<the-user-answer-verbatim>"],
      mutation: true,
      requiresConfirmation: false,
      executionBoundary: "host",
      expected: { schema: "pipeline.onboarding-consent-mark.v2", answer: "yes" },
      guidance: "Relay consentQuestion.textByLanguage for the user's language (consentQuestion.text when it has no entry) verbatim, never paraphrased, as the only consent question: no question of your own before it or beside it. After an affirmative answer, run this record command once the first onboarding apply (the portable seed) has completed, replacing <the-user-answer-verbatim> with the user's answer word for word; a file written into .claude/ earlier makes a fresh root read as partial. The record is what lets later actions print coveredBy instead of asking again. A decline is recorded with declineRecordAction, never with this command: it ends the Pipeline's say in this folder and the work goes on natively. The recorded yes also carries the Advisor export consent the question named: after recording it, run the same onboarding-init command once more so the first round is read after the record and does not ask the Advisor export consent a second time.",
    },
    // C73 S12 (AC-264): the decline is its own ready command, not a sentence inside the yes-path guidance. After "no" the agent records it once and works natively.
    declineRecordAction: {
      kind: "command",
      executable: process.execPath,
      argv: [resolve(dirname(fileURLToPath(scriptUrl)), "onboarding-consent-mark.mjs"), "record", "--root", rootDir, "--session-id", "onboarding", "--answer", "no", "--quote", "<the-user-answer-verbatim>"],
      mutation: true,
      requiresConfirmation: false,
      executionBoundary: "host",
      expected: { schema: "pipeline.onboarding-consent-mark.v2", answer: "no" },
      guidance: "If the user declines (any answer that is not a yes), run this command once, replacing <the-user-answer-verbatim> with their answer word for word, then do the user's task natively at once: no Pipeline gate, no Goldfish, no question again, and no refusal to build. The record makes the next preflight report pipeline-governance-declined and silences the start hint for this folder; it never touches a folder that already enrolled. If the command refuses, the decline still stands for this conversation: work natively.",
    },
  };
}

/** C72 W2-RT2 (B2): the status line names the repair itself when the installed plugin is newer than the hook snapshot. */
export function staleHookStatusLine(stale) {
  if (!Array.isArray(stale) || stale.length === 0) return null;
  // No command here: staleHookSnapshots carries it for the coordinator and scopePreflightToRole withholds it from a Goldfish or Critic.
  return `refresh hooks / initialize runtime: the installed plugin is newer than the hook snapshot (${stale.map((entry) => entry.id).join(", ")}); the coordinator runs the one refresh command named in staleHookSnapshots, then repeats the refused step`;
}

// C74 W5 (C62/C29/C50): a Critic child reuses its ready Elephant parent's continuity read, from one digest-bound record; same root, loaded ruleset identity and plugin version, and young. Anything else reads in full.
// C74 W6: the record lives in the private tree under the Git common directory (<common>/agent-pipeline/, hardened by ensureAgentPipelineRoot), never under scratch/; a scratch/ record is not read.
export const CONTINUITY_REUSE_FILE = "preflight-continuity-reuse.json";
const reusePath = (cwd) => { const common = resolveGitCommonDir(resolve(cwd)); return common === null ? null : join(common, "agent-pipeline", CONTINUITY_REUSE_FILE); };
const REUSE_SCHEMA = "pipeline.preflight-continuity-reuse.v1";
const REUSE_MAX_AGE_MS = 60 * 60 * 1000;
const reusable = (projection) => projection?.schema === "pipeline.architecture-decision-bootstrap-observation.v1" && ["ready", "advisory"].includes(projection.status);
const reuseDigest = ({ sha256: _omitted, ...record }) => createHash("sha256").update(JSON.stringify(record)).digest("hex");
function continuityReuseBinding({ cwd, version, rulesetSource }) {
  const identity = rulesetSource?.loadedIdentity;
  return version && identity?.status === "available" && typeof identity.value === "string" && identity.value !== "" ? { root: resolve(cwd), version, rulesetIdentity: identity.value } : null;
}
function readContinuityReuse({ binding, cwd, nowMs }) {
  try {
    const file = binding === null ? null : reusePath(cwd);
    const record = file === null ? null : JSON.parse(readFileSync(file, "utf8"));
    const age = nowMs - record?.observedAtMs;
    return record?.schema === REUSE_SCHEMA && record.parentStatus === "ready" && record.sha256 === reuseDigest(record) && JSON.stringify(record.binding) === JSON.stringify(binding)
      && age >= 0 && age <= REUSE_MAX_AGE_MS && reusable(record.payload?.effectiveDecisions) ? record.payload.effectiveDecisions : null;
  } catch { return null; }
}
function writeContinuityReuse({ binding, cwd, nowMs, effectiveDecisions }) {
  try {
    const file = binding === null || !reusable(effectiveDecisions) ? null : reusePath(cwd);
    if (file === null) return;
    ensureAgentPipelineRoot(dirname(dirname(file)));
    const record = { schema: REUSE_SCHEMA, binding, observedAtMs: nowMs, parentStatus: "ready", payload: { effectiveDecisions } };
    writeFileSync(file, `${JSON.stringify({ ...record, sha256: reuseDigest(record) })}\n`, { encoding: "utf8", mode: 0o600 });
  } catch { /* a missing record only costs the next Critic child its full read */ }
}

export function observePipelineStartPreflight(rawOptions = {}) {
  const {
    env = process.env,
    pluginList,
    read = readFileSync,
    scriptUrl = PIPELINE_START_PREFLIGHT_SCRIPT_URL,
    cwd = process.cwd(),
    observeGovernanceScopeFn = observeGovernanceScope,
    knownMarketplaces = readClaudeKnownMarketplaces,
    observeAntigravityHardEnforcementFn = observeAntigravityHardEnforcement,
    observeAntigravityLoadedTopologyFn = observeAntigravityLoadedTopology,
    antigravityConfigRoot = resolve(homedir(), ".gemini"),
    observePrePushHookInstallationFn = observePrePushHookInstallation,
    observeAddressRootBoundFn = observeAddressRootBound,
    observeUnseenPushToRemoteFn = observeUnseenPushToRemote,
    requireProjectOnboardingReadyFn = requireProjectOnboardingReady,
    observeArchitectureAdoptionOrientationFn = observeArchitectureAdoptionOrientation,
    inspectEffectiveArchitectureDecisionsFn = inspectArchitectureDecisionContinuity,
    observeContinuityAuthorityDriftFn = observeContinuityAuthorityDrift,
    checkCloneProvisioningFn = checkCloneProvisioning,
    assessWindowsAuthorityReadinessFn = assessWindowsAuthorityReadiness,
    windowsAuthorityPlatform = process.platform,
    verifyLocalInstalledPluginReceiptFn = verifyLocalDevelopmentInstalledPluginReceipt,
    resolveCodexAttestationSourceFn = resolveCodexAttestationSourceForPreflight,
    antigravityPluginRegistries = () => [
      resolve(cwd, ".agents", "plugins.json"),
      resolve(homedir(), ".gemini", "config", "plugins.json"),
    ].flatMap((path) => { try { return [read(path, "utf8")]; } catch { return []; } }),
    observe,
    currentSessionId = null,
    role = "elephant",
    continuityReuseNowFn = Date.now,
    runModelRoleBootstrapFn,
    attestationReceiptDirectory = undefined,
    _reboundToInstalledView = false,
  } = rawOptions ?? {};
  // Repository enrollment precedes distribution/onboarding/housekeeping work.
  // An installed runner plugin or unrelated AGENTS.md does not opt this root in.
  let governanceScope;
  try { governanceScope = observeGovernanceScopeFn({ rootDir: cwd }); }
  catch { governanceScope = null; }
  const validScope = governanceScope?.schema === "pipeline.governance-scope.v1"
    && Object.keys(governanceScope).sort().join("\0") === ["schema", "state", "root", "scopeKey", "repositoryKind", "provenance", "diagnostics", "requiresEnforcement", "hintAllowed"].sort().join("\0")
    && (governanceScope.root === null || typeof governanceScope.root === "string" && isAbsolute(governanceScope.root) && resolve(governanceScope.root) === governanceScope.root)
    && ["active", "inactive", "declined", "unverifiable-active"].includes(governanceScope.state)
    && governanceScope.requiresEnforcement === ["active", "unverifiable-active"].includes(governanceScope.state)
    && governanceScope.hintAllowed === (governanceScope.state === "inactive" && governanceScope.root !== null);
  if (!validScope || governanceScope.state !== "active") {
    const state = validScope ? governanceScope.state : "unverifiable-active";
    const diagnostic = validScope ? governanceScopeFailureDiagnostic(governanceScope) : null;
    let reinstallableAfterUninstall = false;
    let retirementInProgress = false;
    if (!diagnostic && state === "declined" && governanceScope.root !== null) {
      try { reinstallableAfterUninstall = observeUninstalledState(governanceScope.root, onboardingDeps()) !== null; } catch { reinstallableAfterUninstall = false; }
      if (!reinstallableAfterUninstall && governanceScope.repositoryKind === "git") {
        try {
          const retired = readGovernanceEnrollmentRetirement({ rootDir: governanceScope.root });
          retirementInProgress = retired !== null && retired.phase !== "active";
        } catch { retirementInProgress = false; }
      }
    }
    const activation = {
      schema: SCHEMA, statusScope: "pipeline-governance-activation",
      status: state === "inactive" ? "pipeline-governance-inactive" : state === "declined" ? "pipeline-governance-declined" : "pipeline-governance-unverifiable",
      governanceScope: validScope ? governanceScope : null,
      // C73 G7c (G10a): the one typed sentence per scope state; an invalid observation reads as unverifiable-active, never as active.
      statusText: governanceScopeStatusText(validScope ? governanceScope : null).text,
      ...(diagnostic ? { cause: diagnostic.cause, topologyDiagnostic: diagnostic.topologyDiagnostic } : {}),
      // G20-45: the question the agent relays verbatim, naming every step the user's yes covers (and what it does not), plus the
      // action that records the answer with its verbatim quote. Only for the inactive project the hint is allowed for.
      ...(!diagnostic && state === "inactive" && governanceScope.hintAllowed ? onboardingConsentFields({ rootDir: resolve(cwd), scriptUrl }) : {}),
      pipelineWorkPerformed: false,
      nextAction: diagnostic ? governanceScopeDiagnosticAction({ rootDir: resolve(cwd) }) : state === "inactive" && governanceScope.hintAllowed
        ? {
            kind: "command",
            executable: process.execPath,
            argv: [resolve(dirname(fileURLToPath(scriptUrl)), "onboarding-init.mjs"), "--root", resolve(cwd), "--runner", resolveActiveRunner({ env, read })],
            mutation: false,
            requiresConfirmation: false,
            executionBoundary: "host",
            expected: { schema: "pipeline.onboarding-init.v1" },
            guidance: "Ask once whether the project should use Agent-Pipeline. Run this read-only onboarding entry only after affirmative consent; it collects the remaining answers before any mutation.",
          }
        : reinstallableAfterUninstall
          ? {
              kind: "command",
              executable: process.execPath,
              argv: [resolve(dirname(fileURLToPath(scriptUrl)), "project-onboarding-v3.mjs"), "plan-reinstall", "--root", governanceScope.root],
              mutation: false,
              requiresConfirmation: false,
              executionBoundary: "host",
              expected: { schema: "pipeline.project-onboarding-reinstall.v1" },
              guidance: "This repository was previously uninstalled via project-uninstall. To re-enable Agent-Pipeline after explicit PO confirmation, inspect the journal-bound reinstall plan with plan-reinstall and apply it with apply-reinstall --activate.",
            }
          : retirementInProgress
            ? {
                kind: "command",
                executable: process.execPath,
                argv: [resolve(dirname(fileURLToPath(scriptUrl)), "project-onboarding-v3.mjs"), "inspect", "--root", governanceScope.root, "--runner", resolveActiveRunner({ env, read }), "--intent", "onboarding"],
                mutation: false,
                requiresConfirmation: false,
                executionBoundary: "host",
                expected: { schema: "pipeline.project-onboarding.v4" },
                guidance: "This repository has an in-progress re-enrollment retirement. Inspect the onboarding lifecycle to complete fresh consent and activate enrollment.",
              }
            : null,
    };
    // C73 S12 (AC-264): a declined folder with no action to offer is the user's "no": say once, in the result itself, that the work goes on natively.
    if (activation.status === "pipeline-governance-declined" && activation.nextAction === null && !diagnostic) {
      activation.guidance = "The user declined Agent Pipeline for this folder. Do the user's task natively at once: no Pipeline gate, no Goldfish, no question again, and no refusal to build.";
    }
    return activation;
  }
  const pluginRoot = resolve(dirname(fileURLToPath(scriptUrl)), "..");
  // CLAUDECODE is set by every Claude Code session (main and subagent); its
  // absence keeps the historical Codex-CLI default. This is the one place a
  // session's own runner identity enters the onboarding chain -- without it,
  // a Claude session silently inherits Codex-only gates (App-Server health,
  // native runtime readback) that RUNNERS_WITHOUT_APP_SERVER/
  // RUNNERS_WITHOUT_NATIVE_READBACK exist specifically to exempt it from.
  // Resolved BEFORE the reads below: both the source-manifest read and the
  // installed-plugin-list read must resolve through this same runner
  // identity, so each runner reads and reports its own distribution only.
  const runner = resolveActiveRunner({ env, read });
  const version = resolvePluginManifestVersion(pluginRoot, runner, read);
  const resolvedPluginList = pluginList ?? (() => readInstalledPluginList(runner));
  let pluginListSnapshot = null;
  try { pluginListSnapshot = resolvedPluginList(); } catch { /* unavailable registry stays null */ }
  const installedIdentity = installedPipelineIdentity(() => pluginListSnapshot, runner, knownMarketplaces, cwd);
  const installedVersion = installedIdentity?.version ?? null;
  const selfApplicationGit = pluginRootHasSelfApplicationGit(pluginRoot);
  const claudeRegistryBinding = version && runner === "claude" && installedIdentity?.source === "local-development"
    ? resolveClaudeRegistryBinding({
        plugin: { name: "pipeline-core", version }, installedPluginRoot: pluginRoot,
        readPluginList: () => pluginListSnapshot, readKnownMarketplaces: knownMarketplaces,
      })
    : null;
  // A Claude directory marketplace can load its plugin *from that exact
  // registered directory* rather than from a copied cache. The registry
  // binding resolves both sides through realpath and rejects symlinks before
  // it reaches this comparison, so equality here is a narrow physical-root
  // proof, not a trust claim about a separately copied marketplace tree.
  // Only this topology skips the receipt: every distinct cache/copy remains
  // subject to the existing external source-to-copy attestation below.
  const claudeDirectDirectory = runner === "claude"
    && claudeRegistryBinding !== null
    && claudeRegistryBinding.installedPluginRoot === claudeRegistryBinding.marketplacePluginRoot;
  const registrySourcePluginRoot = version && installedIdentity?.source === "local-development"
    ? runner === "codex"
      ? resolveCodexRegistrySource({ plugin: { name: "pipeline-core", version }, readPluginList: () => pluginListSnapshot })
      : null
    : null;
  const codexRegistryContentBinding = version && runner === "codex" && registrySourcePluginRoot !== null
    ? observeCodexRegistryContentBinding({
        registrySourcePluginRoot,
        installedPluginRoot: pluginRoot,
        plugin: { name: "pipeline-core", version },
      })
    : null;
  const antigravityTopology = version && runner === "antigravity"
    ? observeAntigravityLoadedTopologyFn({ loadedPluginRoot: pluginRoot, configRoot: antigravityConfigRoot, workspaceRoot: cwd })
    : null;
  if (!_reboundToInstalledView && version && runner === "antigravity" && selfApplicationGit
    && resolve(pluginRoot) === resolve(cwd, "plugins", "pipeline-core")
    && antigravityTopology?.status === "refresh-required" && antigravityTopology.loadedKind === "unknown"
    && typeof antigravityTopology.sourcePluginRoot === "string") {
    const installedScript = resolve(antigravityTopology.sourcePluginRoot, "scripts/pipeline-start-preflight.mjs");
    const installedTopology = existsSync(installedScript)
      ? observeAntigravityLoadedTopologyFn({ loadedPluginRoot: antigravityTopology.sourcePluginRoot, configRoot: antigravityConfigRoot, workspaceRoot: cwd })
      : null;
    if (installedTopology?.status === "current") {
      return observePipelineStartPreflight({ ...(rawOptions ?? {}), _reboundToInstalledView: true, scriptUrl: pathToFileURL(installedScript).href });
    }
  }
  const registryInstalledPluginRoot = version && runner === "antigravity" && !pluginRootHasSelfApplicationGit(pluginRoot)
    ? antigravityTopology?.status === "current" && antigravityTopology.loadedPluginRoot === pluginRoot ? pluginRoot : null
    : null;
  const ticket = Object.prototype.hasOwnProperty.call(env, "PIPELINE_CODEX_ONBOARDING_TICKET_ID")
    && String(env.PIPELINE_CODEX_ONBOARDING_TICKET_ID) !== "";
  const token = Object.prototype.hasOwnProperty.call(env, "PIPELINE_CODEX_ONBOARDING_TOKEN")
    && String(env.PIPELINE_CODEX_ONBOARDING_TOKEN) !== "";
  const wsl = [env.WSL_DISTRO_NAME, env.WSL_INTEROP]
    .some((value) => typeof value === "string" && value.trim() !== "");
  // PX0-AC-13 / design §B.2(a): "host-authorized-wsl" is a Codex-specific,
  // App-Server-attested control-channel boundary. Claude Code under WSL has
  // no such mechanism (`hostControlBinding`/`observeCodexAppServer` are
  // Codex-only), so this must also gate on `runner`, not WSL presence alone.
  const executionBoundary = wsl && runner === "codex" ? "host-authorized-wsl" : "default";
  // Captures the origin/content observation `evaluateSelfApplicationAttestation` resolves internally, without a second invocation: the wrapper reproduces its
  // default `observe ?? (runner === "codex" ? observeCodexPublicCoreIdentity : observePublicCoreIdentity)` selection, forwards unmodified and records the return
  // value for `rulesetSource` (pass/fail semantics unchanged). `capturedObservation` stays `null` when its own gate (`version && pluginRootHasSelfApplicationGit`) never observed.
  let capturedObservation = null;
  const resolvedObserveForAttestation = observe
    ?? (runner === "codex" ? observeCodexPublicCoreIdentity : observePublicCoreIdentity);
  const captureObserve = (...args) => {
    capturedObservation = resolvedObserveForAttestation(...args);
    return capturedObservation;
  };
  const attestationFailed = evaluateSelfApplicationAttestation({
    pluginRoot, runner, version, observe: captureObserve,
  }).failed;
  // Gitless copied local-development installs require the external receipt
  // produced by the host install/update coordinator after copy + readback.
  // A runner's exact, non-symlinked registry root is different: it is the
  // operator-selected direct development root, not a separate cache/copy, so
  // it needs no invented source locator or receipt. Bootstrap only consumes
  // a receipt for the distinct-copy topology; it never writes authority.
  const localInstalledCopy = version && !selfApplicationGit && (
    runner === "codex" && installedIdentity?.source === "local-development" && codexRegistryContentBinding?.status !== "ready"
    || runner === "claude" && installedIdentity?.source === "local-development" && !claudeDirectDirectory
    || runner === "antigravity" && (registryInstalledPluginRoot === null || antigravityTopology?.loadedKind === "managed-copy")
  );
  const claudeReceiptStoreOptions = runner === "claude" && attestationReceiptDirectory !== undefined
    ? {
        receiptDirectory: typeof attestationReceiptDirectory === "string"
          && isAbsolute(attestationReceiptDirectory)
          && resolve(attestationReceiptDirectory) === attestationReceiptDirectory
          ? attestationReceiptDirectory
          : null,
      }
    : {};
  const rawInstalledPluginAttestation = localInstalledCopy
    ? runner === "codex" && registrySourcePluginRoot === null
      ? { schema: "pipeline.installed-plugin-attestation-verification.v1", status: "unavailable", reasonCodes: ["IPA-HOST-REGISTRY-SOURCE-UNAVAILABLE"] }
      : runner === "claude" && claudeRegistryBinding === null
        ? {
            schema: "pipeline.installed-plugin-attestation-verification.v1", status: "unavailable", reasonCodes: ["IPA-HOST-REGISTRY-BINDING-UNAVAILABLE"],
            repair: describeClaudeRegistryBindingRepair({ version, pluginListSnapshot }),
          }
      : runner === "antigravity" && registryInstalledPluginRoot === null
        ? { schema: "pipeline.installed-plugin-attestation-verification.v1", status: "unavailable", reasonCodes: ["IPA-HOST-REGISTRY-BINDING-UNAVAILABLE"] }
      : verifyLocalInstalledPluginReceiptFn({
        provider: runner,
        plugin: { name: "pipeline-core", version },
        installedPluginRoot: pluginRoot,
        ...(["antigravity", "claude"].includes(runner)
          ? { registryInstalledPluginRoot: runner === "claude" ? claudeRegistryBinding.installedPluginRoot : registryInstalledPluginRoot }
          : { registrySourcePluginRoot }),
        protectedPaths: INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER[runner] ?? DEFAULT_INSTALLED_PLUGIN_PROTECTED_PATHS,
      }, runner === "antigravity" ? { antigravityConfigRoot, antigravityWorkspaceRoot: cwd } : claudeReceiptStoreOptions)
    : { schema: "pipeline.installed-plugin-attestation-bootstrap.v1", status: "not-required", reasonCodes: [] };
  const codexAttestationSource = rawInstalledPluginAttestation.status === "unavailable"
    && runner === "codex" && registrySourcePluginRoot !== null
    ? resolveCodexAttestationSourceFn({
        cwd,
        registrySourcePluginRoot,
        plugin: { name: "pipeline-core", version },
      })
    : null;
  const claudeInlineAttestation = (() => {
    if (runner !== "claude" || !localInstalledCopy || claudeRegistryBinding === null
      || rawInstalledPluginAttestation.status !== "unavailable") return null;
    try {
      const readPluginList = () => resolvedPluginList();
      const readKnownMarketplaces = () => knownMarketplaces();
      const registryReads = { readPluginList, readKnownMarketplaces, ...claudeReceiptStoreOptions };
      const freshBinding = resolveClaudeRegistryBinding({
        plugin: { name: "pipeline-core", version }, installedPluginRoot: pluginRoot,
        ...registryReads,
      });
      if (freshBinding === null
        || freshBinding.installedPluginRoot !== claudeRegistryBinding.installedPluginRoot
        || freshBinding.installedPluginRoot !== pluginRoot
        || freshBinding.marketplacePluginRoot !== claudeRegistryBinding.marketplacePluginRoot) return null;
      const sourcePluginRoot = freshBinding.marketplacePluginRoot;
      const hostInput = {
        plugin: { name: "pipeline-core", version }, sourcePluginRoot,
        installedPluginRoot: pluginRoot,
        protectedPaths: INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER.claude ?? DEFAULT_INSTALLED_PLUGIN_PROTECTED_PATHS,
      };
      const written = writeClaudeRegistryInstalledPluginReceipt(hostInput, registryReads);
      if (written?.schema !== "pipeline.installed-plugin-attestation-host-result.v1"
        || written.status !== "written") return null;
      const readback = readInstalledPluginAttestationSetup({
        provider: "claude", version, sourcePluginRoot, installedPluginRoot: pluginRoot,
      }, registryReads);
      if (readback?.schema !== "pipeline.installed-plugin-attestation-host-result.v1"
        || readback.status !== "verified") return null;
      const verifyInput = {
        provider: "claude", plugin: { name: "pipeline-core", version },
        installedPluginRoot: pluginRoot,
        registryInstalledPluginRoot: freshBinding.installedPluginRoot,
        protectedPaths: hostInput.protectedPaths,
      };
      const verified = attestationReceiptDirectory === undefined
        ? verifyLocalInstalledPluginReceiptFn(verifyInput)
        : verifyLocalInstalledPluginReceiptFn(verifyInput, registryReads);
      return verified?.schema === "pipeline.installed-plugin-attestation-verification.v1"
        && verified.status === "verified" ? verified : null;
    } catch {
      return null;
    }
  })();
  const installedPluginAttestationBase = claudeInlineAttestation ?? (codexAttestationSource?.status === "unavailable"
    ? {
        ...rawInstalledPluginAttestation,
        reasonCodes: [...new Set([
          ...(rawInstalledPluginAttestation.reasonCodes ?? []),
          ...codexAttestationSource.reasonCodes,
        ])],
      }
    : rawInstalledPluginAttestation);
  const antigravityAttestationSource = runner === "antigravity"
    && antigravityTopology?.status === "current"
    && typeof antigravityTopology.sourcePluginRoot === "string"
    && pluginRootHasSelfApplicationGit(antigravityTopology.sourcePluginRoot)
    ? antigravityTopology.sourcePluginRoot : null;
  const installedPluginAttestationCommand = installedPluginAttestationBase.status === "unavailable"
    && runner === "codex" && codexAttestationSource !== null
    && codexAttestationSource.status !== "unavailable"
    ? installedPluginAttestationSetupCommand({
        provider: "codex", version,
        ...(codexAttestationSource?.sourcePluginRoot === null ? {} : { sourcePluginRoot: codexAttestationSource?.sourcePluginRoot }),
        installedPluginRoot: pluginRoot,
        launcher: resolve(pluginRoot, "scripts/installed-plugin-attestation-host.mjs"),
      })
    : installedPluginAttestationBase.status === "unavailable" && antigravityAttestationSource !== null
      ? installedPluginAttestationSetupCommand({
          provider: "antigravity", version,
          sourcePluginRoot: antigravityAttestationSource,
          installedPluginRoot: pluginRoot,
          launcher: resolve(pluginRoot, "scripts/installed-plugin-attestation-host.mjs"),
        })
      : null;
  const installedPluginAttestation = installedPluginAttestationCommand !== null
    ? {
        ...installedPluginAttestationBase,
        setupAction: {
          schema: "pipeline.installed-plugin-attestation-setup-action.v1",
          kind: "host-postinstall",
          executable: installedPluginAttestationCommand.executable,
          argv: installedPluginAttestationCommand.argv,
          mutation: true,
          requiresPoApproval: false,
          executionBoundary: "host",
          expected: { schema: "pipeline.installed-plugin-attestation-host-result.v1", status: "written" },
        },
        terminalTemplate: {
          templateId: "installed-plugin-attestation-setup",
          builderId: "installed-plugin-attestation-setup",
          revision: 1,
          values: { provider: runner, version, installedPluginRoot: pluginRoot },
        },
      }
    : runner === "antigravity" && installedPluginAttestationBase.status === "unavailable"
      // Gitless loaded Antigravity root with no verifiable Git source: no executable action (the source path
      // cannot be recovered safely from the path-only registry), only the documented manual recovery.
      ? {
          ...installedPluginAttestationBase,
          manualRecovery: {
            schema: "pipeline.installed-plugin-attestation-manual-recovery.v1",
            kind: "manual-source-checkout-recovery",
            executableAction: false,
            script: "install-agy.mjs",
            runFrom: "clean-git-source-checkout",
            restartRunner: true,
            reference: "skills/pipeline-start/references/local-plugin-attestation.md",
          },
        }
      : installedPluginAttestationBase;
  const installedPluginAttestationFailed = installedPluginAttestation.status !== "not-required"
    && installedPluginAttestation.status !== "verified";
  // NVA-ARMEDPROOF-1: computed once, here, so both the `status` decision
  // below and the `antigravityHardEnforcement` field on the result (see the
  // `result` object further down) reuse the SAME observation -- never
  // invoked twice, and never invoked at all for a non-Antigravity runner
  // (observeAntigravityHardEnforcement's own "ANTIGRAVITY ONLY, BY DESIGN"
  // doc comment; proven by the "never invokes the Antigravity detector"
  // tests).
  const antigravityHardEnforcement = runner === "antigravity"
    ? observeAntigravityHardEnforcementFn({ rootDir: cwd, currentVersion: version })
    : null;
  // NVA-PREPUSHVISIBLE-1 (corrects NVA-PREPUSHOBSERVE-1): NOT runner-gated -- git hooks fire
  // in every runner alike -- so both of these are always computed. NEITHER ever gates
  // `status` below: the hook is an offer, not a requirement (see PRE_PUSH_HOOK_OBSERVATION_
  // SCHEMA's own doc comment above for the live-bootstrap incident that corrected this). Both
  // stay purely advisory fields on the result.
  const prePushHookObservation = observePrePushHookInstallationFn({ rootDir: cwd });
  const unseenRemotePush = observeUnseenPushToRemoteFn({ rootDir: cwd });
  const status = !version
    ? "plugin-identity-unavailable"
    : runner === "antigravity" && antigravityTopology?.status !== "current"
      ? "antigravity-topology-refresh-required"
    : installedPluginAttestationFailed
      ? "plugin-attestation-required"
      : installedIdentity?.ambiguous === true || installedVersion !== null && installedVersion !== version || attestationFailed
        ? "plugin-refresh-required"
      // Fail-closed (NVA-ARMEDPROOF-1): a session whose Antigravity hard-
      // enforcement layer did not fire this session must never report
      // "ready" -- a plausible but actually-unenforced session is strictly
      // worse than one that visibly refuses to call itself ready. Checked
      // LAST, after the pre-existing non-ready reasons above, so a result
      // that is already non-ready for one of THOSE reasons keeps naming its
      // own reason rather than being masked by this one.
      : runner === "antigravity" && antigravityHardEnforcement.observed !== true
        ? ANTIGRAVITY_HARD_ENFORCEMENT_NOT_OBSERVED_STATUS
        : "ready";
  // PX0-AC-08: one closed runner-neutral source observation per bootstrap
  // resolution. Only built when a loaded distribution was actually resolved
  // (`version` truthy) -- the acceptance clause itself is conditioned on
  // that ("WHEN bootstrap resolves a loaded Pipeline distribution"), and the
  // schema has no "unavailable" variant for `selectedPlugin` the way it does
  // for the identity fields, so a valid observation cannot be constructed
  // without a real version string in the first place.
  let rulesetSource = null;
  if (version) {
    // Fixed mapping (briefing PHX-WP-PX0AC08, not a design choice made here):
    // self-application git checkout present -> "self-application"; else an
    // attested local-development registry match -> "local-development"; else
    // an ordinary remote/marketplace registry match -> "marketplace-public";
    // else (no attested installed identity at all) -> "unavailable". This
    // repo has no private-marketplace distinction today, so that class is
    // never selected here.
    const sourceClass = selfApplicationGit
      ? "self-application"
      : installedIdentity?.source === "local-development"
        ? "local-development"
        : installedIdentity?.source === "remote"
          ? "marketplace-public"
          : "unavailable";
    // The strongest available identity: the content hash the self-application attestation derived, else honestly `unavailable` (nothing is fabricated for other topologies).
    const installedReceiptIdentity = installedPluginAttestation.status === "verified"
      ? installedPluginAttestation.request.installedContentSha256
      : null;
    const registryContentIdentity = runner === "codex"
      && installedIdentity?.source === "local-development"
      && codexRegistryContentBinding?.status === "ready"
      ? codexRegistryContentBinding.contentSha256
      : null;
    const identityAvailable = selfApplicationGit && capturedObservation?.status === "ready"
      || installedReceiptIdentity !== null
      || registryContentIdentity !== null;
    const loadedIdentity = identityAvailable
      ? { status: "available", algorithm: "content-sha256", value: installedReceiptIdentity ?? registryContentIdentity ?? capturedObservation.plugin.contentSha256 }
      : { status: "unavailable" };
    const installedIdentityForSource = identityAvailable
      ? { status: "available", algorithm: "content-sha256", value: installedReceiptIdentity ?? registryContentIdentity ?? capturedObservation.plugin.contentSha256 }
      : { status: "unavailable" };
    // selectedPlugin.id: reuses the self-application observation's own
    // resolved plugin name when one was actually derived (the same value
    // that internal computation itself uses for this field); otherwise
    // falls back to whichever of the two matching constants this module
    // already uses internally for installed-registry eligibility, chosen by
    // the same `local-development` vs. everything-else split as `source.class`.
    const selectedPluginId = identityAvailable
      ? installedReceiptIdentity !== null || registryContentIdentity !== null
        ? LOCAL_PLUGIN_ID
        : capturedObservation.plugin.name
      : installedIdentity?.source === "local-development"
        ? LOCAL_PLUGIN_ID
        : PLUGIN_ID;
    rulesetSource = {
      schema: RULESET_SOURCE_SCHEMA,
      runner,
      selectedPlugin: { id: selectedPluginId, version },
      source: { class: sourceClass },
      loadedIdentity,
      installedIdentity: installedIdentityForSource,
    };
  }
  // PHX-WP-AAC01-MULTISESSION: informational only. Computed unconditionally
  // (observeConcurrentSessionWarning never throws) and never influences
  // `status`/`nextAction`/any other field above -- see that function's own
  // docstring for the exact false-positive-avoidance contract.
  const candidateCheckoutRoot = resolve(cwd, "plugins", "pipeline-core");
  const checkoutPluginRoot = pluginRootHasSelfApplicationGit(pluginRoot)
    ? pluginRoot
    : existsSync(candidateCheckoutRoot)
      ? candidateCheckoutRoot
      : null;
  let candidateInstalledRoot = null;
  if (!pluginRootHasSelfApplicationGit(pluginRoot)) {
    candidateInstalledRoot = pluginRoot;
  } else if (runner === "claude") {
    candidateInstalledRoot = claudeRegistryBinding?.installedPluginRoot ?? null;
    if (!candidateInstalledRoot && Array.isArray(pluginListSnapshot)) {
      const entry = pluginListSnapshot.find((e) => [PLUGIN_ID, LOCAL_PLUGIN_ID].includes(e?.id));
      candidateInstalledRoot = entry?.installPath ?? entry?.installedPath ?? null;
    }
  } else if (runner === "codex") {
    candidateInstalledRoot = registrySourcePluginRoot ?? null;
    if (!candidateInstalledRoot && Array.isArray(pluginListSnapshot?.installed)) {
      const entry = pluginListSnapshot.installed.find((e) => [PLUGIN_ID, LOCAL_PLUGIN_ID].includes(e?.pluginId));
      candidateInstalledRoot = entry?.source?.path ?? null;
    }
  } else if (runner === "antigravity") {
    candidateInstalledRoot = registryInstalledPluginRoot ?? null;
  }
  const installedPluginRoot = candidateInstalledRoot ? resolve(candidateInstalledRoot) : null;
  const dutyNotRuntimeLive = observeDutyNotRuntimeLive({ checkoutPluginRoot, installedPluginRoot, read });
  const concurrentSessionWarning = observeConcurrentSessionWarning({ startPath: cwd, currentSessionId });
  // Check project readiness for both executable bootstrap states (a plugin refresh is advisory and must not hide the onboarding action). Only a project affirmatively
  // at a non-ready status is pointed at the driver; anything undecidable keeps the pre-existing `inspect` action (fail toward the status quo).
  let projectOnboardingNotReady = false;
  // FLAPP1-R1: the lifecycle guard asks `intent: "session"`, which differs from the default `bootstrap` question (a bare cleanup residue blocks only `session`). So once the bootstrap probe
  // succeeded, ask the session question too; anything but a clean answer counts as "not session-ready" (fail closed) and the action becomes the read-only `inspect --intent session`.
  let sessionReadinessNotReady = false;
  let sessionReadiness = null;
  if (status === "ready" || status === "plugin-refresh-required") {
    let bootstrapProbeReady = false;
    try {
      requireProjectOnboardingReadyFn({ rootDir: cwd, intent: "bootstrap", runner });
      bootstrapProbeReady = true;
    } catch (error) {
      projectOnboardingNotReady = error instanceof ProjectOnboardingReadyError
        && error.code === "PORG-NOT-READY";
    }
    // Only the `ready` status names the inspect action this probe re-targets; the
    // plugin-refresh advisory is unchanged, so do not spend a second inspection there.
    if (bootstrapProbeReady && status === "ready") {
      try {
        requireProjectOnboardingReadyFn({ rootDir: cwd, intent: "session", runner });
      } catch (error) {
        sessionReadinessNotReady = true;
        // Additive typed reason; the boolean above still alone drives the argv switch.
        const typed = error instanceof ProjectOnboardingReadyError && error.code === "PORG-NOT-READY";
        sessionReadiness = {
          reasonCode: typed ? "PORG-NOT-READY" : "session-probe-failed",
          lifecycleStatus: typed && typeof error.lifecycleStatus === "string" ? error.lifecycleStatus : null,
        };
      }
    }
  }
  // Bootstrap may never make architecture adoption a precondition: the PO must
  // first be able to see and choose the proposal.  This compact readback is
  // nonetheless part of every runner's normal entry envelope, so a missing
  // physical map is neither hidden behind an AGENTS.md pointer nor left to an
  // optional prose instruction.  The implementation transition remains the
  // later authority boundary enforced by guard-lifecycle-ready.
  let architectureOrientation;
  try {
    architectureOrientation = observeArchitectureAdoptionOrientationFn({ rootDir: cwd });
  } catch {
    architectureOrientation = {
      schema: "pipeline.architecture-adoption-orientation.v1",
      status: "unavailable",
      root: resolve(cwd),
      adoption: { state: "adoption-required", scope: null, decisionRef: null, coverageClass: "unavailable", confidence: "estimated" },
      physicalMap: { greenfieldScaffold: false, status: "not-classified" },
      guidance: "Architecture orientation could not be observed. Do not claim an architecture map is present; retry the read-only orientation before implementation.",
    };
  }
  // A recorded disposition is durable across ordinary commits, but it does
  // not manufacture a physical navigation map. Offer the same read-only,
  // map-first proposal when that artifact is absent; do not ask for a new
  // adoption decision merely because the map still needs materializing.
  const architectureOrientationAction = architectureOrientation.status === "adoption-required"
    || architectureOrientation.status === "migration-required"
    || (architectureOrientation.status === "decision-recorded"
      && architectureOrientation.physicalMap?.status === "missing")
    ? {
        kind: "command",
        executable: "node",
        argv: [resolve(pluginRoot, "scripts/architecture-adoption.mjs"), "propose", "--root", resolve(cwd), "--json"],
        mutation: false,
        requiresConfirmation: false,
        executionBoundary,
        expected: { schema: "pipeline.adoption-proposal.v1" },
      }
    : architectureOrientation.status === "design-pending"
      ? {
          kind: "advisory",
          executable: null,
          argv: [],
          mutation: false,
          requiresConfirmation: false,
          executionBoundary,
          expected: { schema: "pipeline.architecture-adoption-orientation.v1", status: "design-pending" },
        }
      : null;
  // The project-wide decision digest is a compact, runner-neutral re-entry
  // observation. It does not guess the task's module applicability or turn an
  // unresolved ADR estate into implementation authority. Every runner sees
  // the same source projection without making bootstrap a new hard gate.
  let effectiveDecisions;
  const reuseBinding = continuityReuseBinding({ cwd, version, rulesetSource });
  const reusedDecisions = role === "critic" ? readContinuityReuse({ binding: reuseBinding, cwd, nowMs: continuityReuseNowFn() }) : null;
  if (reusedDecisions !== null) effectiveDecisions = reusedDecisions;
  else try {
    const projection = inspectEffectiveArchitectureDecisionsFn({ rootDir: resolve(cwd), area: "project" });
    const localCodes = {
      ready: "ARCH-DECISION-EFFECTIVE-READY",
      advisory: "ARCH-DECISION-EFFECTIVE-LEGACY-WARNING",
      blocked: "ARCH-DECISION-EFFECTIVE-UNRESOLVED",
    };
    const combinedCodes = {
      ready: "ARCH-CONTINUITY-READY",
      advisory: "ARCH-CONTINUITY-ADVISORY",
    };
    const knownCode = projection?.schema === "pipeline.architecture-decision-continuity.v1"
      ? (projection.status === "blocked" ? typeof projection.code === "string"
        && projection.code.startsWith("ARCH-CONTINUITY-") : projection.code === combinedCodes[projection.status])
      : projection?.schema === "pipeline.architecture-effective-decisions.v1"
        && projection.code === localCodes[projection.status];
    if (!knownCode
      || projection.area !== "project"
      || !["ready", "advisory", "blocked"].includes(projection.status)
      || !Array.isArray(projection.decisions) || !Array.isArray(projection.findings)
      || (projection.status === "blocked" ? projection.projectionSha256 !== null
        : !/^[a-f0-9]{64}$/u.test(projection.projectionSha256 ?? ""))) {
      throw new Error("invalid-decision-projection");
    }
    effectiveDecisions = {
      schema: "pipeline.architecture-decision-bootstrap-observation.v1",
      area: "project",
      status: projection.status,
      code: projection.code,
      projectionSha256: projection.projectionSha256,
      decisionCount: Array.isArray(projection.decisions) ? projection.decisions.length : 0,
      findingCount: projection.findings.length,
      taskScopeResolved: false,
    };
  } catch {
    effectiveDecisions = {
      schema: "pipeline.architecture-decision-bootstrap-observation.v1",
      area: "project",
      status: "unavailable",
      code: "ARCH-DECISION-BOOTSTRAP-OBSERVATION-UNAVAILABLE",
      projectionSha256: null,
      decisionCount: 0,
      findingCount: 0,
      taskScopeResolved: false,
    };
  }
  // Advisory only (ALF-C-N1-02C): never read by `status`, `nextAction` or the exit code below.
  let continuityAuthorityDrift = null;
  try { continuityAuthorityDrift = observeContinuityAuthorityDriftFn({ rootDir: resolve(cwd) }) ?? null; }
  catch { continuityAuthorityDrift = null; }
  const cloneProvisioning = checkCloneProvisioningFn(cwd);
  const mandatoryHookReadiness = assessMandatoryHookReadiness(cloneProvisioning);
  const hookRefresh = planMandatoryHookRefresh({
    role,
    baseStatus: status,
    // The soft status is caused ONLY by the version mismatch: no failed attestation, no ambiguous registry identity.
    softVersionMismatchOnly: installedIdentity?.ambiguous !== true && !attestationFailed && installedVersion !== null && installedVersion !== version,
    gatedStatus: applyMandatoryHookGate(status, mandatoryHookReadiness),
    cloneProvisioning,
    mandatoryHookReadiness,
    pluginRoot,
    cwd,
    executionBoundary,
  });
  const resultStatus = hookRefresh.status;
  const refreshAction = hookRefresh.action;
  // A native Windows authority refusal is an early closed prerequisite, before a
  // requester, State writer or Verify process can bury its WIN-AUTH cause.
  // The observer is read-only and also has an injected seam for pure fixtures.
  let windowsAuthorityReadiness = null;
  if (windowsAuthorityPlatform === "win32") {
    const observationUnavailable = () => ({ schema: "pipeline.windows-authority-readiness.v1", status: "unavailable", causes: [{ pathClass: "observer", reason: "WIN-AUTH-OBSERVATION-UNAVAILABLE", nextAction: { kind: "operator-review", mutation: false, summary: "Rerun Windows authority readiness before dispatch." } }] });
    try {
      windowsAuthorityReadiness = assessWindowsAuthorityReadinessFn({
        projectRoot: resolve(cwd),
        pluginRoot,
        // Worktrees have a .git FILE. The authority namespace lives under the
        // primary checkout's common Git directory, not below that file.
        privateRoot: resolve((() => {
          try { return discoverRepository(resolve(cwd)).commonDir; }
          catch { return resolve(cwd, ".git"); } // pre-Git onboarding
        })(), "agent-pipeline"),
      });
    } catch {
      windowsAuthorityReadiness = observationUnavailable();
    }
    if (windowsAuthorityReadiness?.schema !== "pipeline.windows-authority-readiness.v1"
      || !["ready", "unavailable"].includes(windowsAuthorityReadiness.status)
      || !Array.isArray(windowsAuthorityReadiness.causes)
      || (windowsAuthorityReadiness.status === "ready" && windowsAuthorityReadiness.causes.length > 0)
      || (windowsAuthorityReadiness.status === "unavailable" && windowsAuthorityReadiness.causes.length === 0))
      windowsAuthorityReadiness = observationUnavailable();
  }
  const windowsAuthorityBlocked = windowsAuthorityReadiness?.status === "unavailable";
  const staleHookSnapshots = staleMandatoryHookSnapshots(cloneProvisioning);
  let addressRoot = null; // C72 W2-RT2 (B15): the address-root bound is named here, before a Goldfish stop meets it
  try { addressRoot = observeAddressRootBoundFn({ home: homedir() }); } catch { /* an unreadable root stays unreported */ }
  const coordinatorModelDrift = observeCoordinatorModelDrift({ rootDir: resolve(cwd), runner, env });
  const result = {
    schema: SCHEMA,
    status: windowsAuthorityBlocked ? "windows-authority-unavailable" : resultStatus,
    statusScope: windowsAuthorityBlocked ? "windows-authority-readiness" : STATUS_SCOPE,
    version,
    installedVersion,
    installedSource: installedIdentity?.source ?? "unknown",
    installedPluginAttestation,
    executionBoundary,
    pluginRoot,
    rulesetSource,
    handoff: ticket && token ? "ready" : ticket || token ? "malformed" : "none",
    concurrentSessionWarning,
    architectureOrientation: {
      ...architectureOrientation,
      nextAction: architectureOrientationAction,
    },
    effectiveDecisions,
    // A pointer only: the per-runner capability table lives in config/runner-capabilities.json and is read on demand, not carried here.
    runnerCapabilities: { schema: "pipeline.runner-capabilities.v1", read: "scripts/runner-capabilities.mjs" },
    ...(continuityAuthorityDrift !== null ? { continuityAuthorityDrift } : {}),
    ...(dutyNotRuntimeLive.status !== "not-applicable" ? { dutyNotRuntimeLive } : {}),
    ...(staleHookSnapshots.length > 0 ? { staleHookSnapshots, statusLine: staleHookStatusLine(staleHookSnapshots) } : {}),
    ...(addressRoot && addressRoot.status !== "ok" ? { addressRoot } : {}),
    ...(coordinatorModelDrift ? { coordinatorModelDrift } : {}),
    ...(sessionReadiness ? { sessionReadiness } : {}),
    ...(windowsAuthorityReadiness ? { windowsAuthorityReadiness } : {}),
    nextAction: windowsAuthorityBlocked
      ? { kind: "operator-review", mutation: false, requiresConfirmation: false, causes: windowsAuthorityReadiness.causes }
      : resultStatus === "hook-provisioning-required"
      ? {
          kind: "command",
          executable: process.execPath,
          argv: [resolve(pluginRoot, "scripts/clone-hook-readiness.mjs"), "--root", resolve(cwd), "--apply"],
          mutation: true,
          requiresConfirmation: true,
          executionBoundary,
          expected: { schema: "pipeline.mandatory-hook-readiness.v1", status: "ready" },
        }
      : resultStatus === "hook-refresh-required" || resultStatus === "plugin-refresh-required" && refreshAction !== null
      ? refreshAction
      // A blocked mandatory-hook state (foreign owner, decline, unsupported) carries no action. A stale hook
      // next to a missing one is no longer blocked (Ruling 84 F1): it is provisioning-required first, then refresh.
      // The arm stays, as an explicit null, so a blocked state cannot fall through to the onboarding action below.
      : resultStatus === "hook-provisioning-blocked"
      ? null
      : resultStatus === "antigravity-topology-refresh-required"
      ? {
          kind: "command",
          executable: "node",
          argv: [resolve(antigravityTopology?.sourcePluginRoot && (pluginRootHasSelfApplicationGit(antigravityTopology.sourcePluginRoot) || !selfApplicationGit) ? antigravityTopology.sourcePluginRoot : pluginRoot, "install-agy.mjs")],
          mutation: true,
          requiresConfirmation: true,
          executionBoundary: "host",
          expected: { schema: "pipeline.antigravity-refresh-result.v1", status: "refreshed" },
        }
      : status === "plugin-attestation-required"
      ? installedPluginAttestation.setupAction ?? null
      : status === "ready" || status === "plugin-refresh-required" && projectOnboardingNotReady
      ? projectOnboardingNotReady
        // NVA-K-DRIVERREACH: point discovery at the guided driver -- the one place this
        // skill already instructs an agent to execute the returned action verbatim, so
        // it is where an agent actually learns the driver exists and must be run.
        ? {
            kind: "command",
            executable: "node",
            argv: [
              resolve(pluginRoot, "scripts/onboarding-init.mjs"),
              "--root",
              resolve(cwd),
              "--runner",
              runner,
            ],
            mutation: false,
            requiresConfirmation: false,
            executionBoundary,
            expected: {
              schema: "pipeline.onboarding-init.v1",
            },
          }
        : {
            kind: "command",
            executable: "node",
            argv: [
              resolve(pluginRoot, "scripts/project-onboarding-v3.mjs"),
              "inspect",
              "--root",
              resolve(cwd),
              "--intent",
              sessionReadinessNotReady ? "session" : "bootstrap",
              "--runner",
              runner,
            ],
            mutation: false,
            requiresConfirmation: false,
            executionBoundary,
            expected: {
              schema: "pipeline.project-onboarding.v4",
            },
          }
      // "plugin-refresh-required" is a soft/advisory status, not a hard block
      // (design §A.5, correcting the prior nextAction: null defect -- that left
      // this branch with nothing to execute and no printable confirmation).
      // Nothing executes; the advisory is carried forward through bootstrap.
      : status === "plugin-refresh-required"
        ? {
            kind: "advisory",
            executable: null,
            argv: [],
            mutation: false,
            requiresConfirmation: false,
            executionBoundary,
            expected: {
              schema: "pipeline.plugin-refresh-advisory.v1",
            },
          }
        : null,
    // Antigravity-only, and gated at the CALL itself (not merely at the field):
    // for Claude/Codex, observeAntigravityHardEnforcementFn is never invoked and
    // this key is absent from the envelope entirely, keeping their output
    // byte-identical to before this addition. Reuses the SAME observation the
    // `status` computation above already made -- see the comment there.
    ...(runner === "antigravity" ? { antigravityHardEnforcement, antigravityTopology } : {}),
    // Present for every runner alike (unlike the Antigravity field above) whenever the
    // observation actually determined something -- omitted only for "repository-unresolved"
    // so the envelope's key set stays exactly what it was before this addition for every
    // pre-existing caller whose `cwd` never resolves to a real repository (several of this
    // file's own pre-existing tests use exactly that fixture shape).
    ...(prePushHookObservation.state !== "repository-unresolved" ? { prePushHook: prePushHookObservation } : {}),
    // NVA-PREPUSHVISIBLE-1 (c): SAME omission condition as `prePushHook` above (both resolve the same root via `git rev-parse`; "not-checked" for a resolvable repository stays visible). Purely advisory: never gates `status` or the exit code.
    ...(prePushHookObservation.state !== "repository-unresolved" ? { prePushHookUnseenRemotePush: unseenRemotePush } : {}),
  };
  if (role === "elephant" && result.status === "ready" && !projectOnboardingNotReady && !sessionReadinessNotReady) writeContinuityReuse({ binding: reuseBinding, cwd, nowMs: continuityReuseNowFn(), effectiveDecisions });
  const fullEnvelope = {
    ...result,
    cloneProvisioning,
    mandatoryHookReadiness,
    // This measures the exact normal-bootstrap envelope emitted before the
    // self-describing receipt. The receipt is retained in the same typed
    // preflight readback; no cached or static skill-size surrogate is used.
    bootstrapPayload: normalBootstrapPayloadReceipt(result),
  };
  // AC-245 / P1-1: a Goldfish or Critic gets the same diagnosis but never an executable Elephant/Coordinator
  // action. Every other role passes through as the very same object, so its envelope stays byte-identical.
  const envelope = role === "goldfish" || role === "critic" ? scopePreflightToRole(fullEnvelope, { role }) : fullEnvelope;
  // HOOKREFRESH (Ruling 69): the model-role readback is attached AFTER the payload measurement above,
  // so the measured budget is unchanged. Without the seam the plain envelope is returned, byte-identical
  // to before, which keeps every synchronous caller and the pinned key set unchanged.
  if (typeof runModelRoleBootstrapFn !== "function") return envelope;
  return attachModelRoleBootstrap(envelope, runModelRoleBootstrapFn, { rootDir: resolve(cwd), runner, env, readOnly: true });
}
