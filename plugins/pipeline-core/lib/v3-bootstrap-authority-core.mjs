// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/v3-bootstrap-authority.mjs (candidate 33, slice C33-L3PB2); the script re-exports it so that every export name keeps its home.
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inspectRunnerProfileMigrationV3, planRunnerProfileMigrationV3 } from "./runner-profile-migration-v3.mjs";
import { loadManifest } from "./manifest.mjs";
import { readCurrentRuntimeReadback, readRestartBarrier } from "./codex-onboarding-runtime.mjs";
import { hasCodexRuntimeControlMount, observeCodexHostRepositoryInitAdmission } from "./codex-host-layout.mjs";
import { LEGACY_CALIBRATION, NEUTRAL_CALIBRATION, resolveProjectAuthorityPaths } from "./project-authority.mjs";

const SCHEMA = "pipeline.v3-bootstrap-authority.v1";

/**
 * The restart barrier and its native readback are Codex-specific: the barrier
 * binds a `codexExecutableSha256` and proves a fresh Codex process reloaded the
 * projected runtime. A runner listed here has no comparable contract in this
 * codebase, so requiring that artifact would be a permanently unsatisfiable
 * gate rather than evidence. Such a runner reports the honest
 * `runtimeReadback: "not-applicable"` and never claims `"current"`.
 */
export const RUNNERS_WITHOUT_NATIVE_READBACK = new Set(["claude", "antigravity"]);

export function diagnostic(path, code, message, repair) {
  return { path, code, message, repair };
}

export function rejected(root, diagnostics, extra = {}) {
  return { schema: SCHEMA, status: "rejected", root, diagnostics, ...extra };
}

function hasHostManagedCalibration(root, deps = {}) {
  try {
    const authority = resolveProjectAuthorityPaths({ rootDir: root });
    const relativePath = authority.status === "ready"
      ? authority.calibration
      : (lstatSync(join(root, NEUTRAL_CALIBRATION), { throwIfNoEntry: false })
        ? NEUTRAL_CALIBRATION
        : LEGACY_CALIBRATION);
    const calibration = JSON.parse((deps.readFileSync ?? readFileSync)(
      join(root, relativePath),
      "utf8",
    ));
    return calibration?.repositoryMode === "host-managed";
  } catch { return false; }
}

function isHostManagedCodexProjection(plan, inspection) {
  return inspection.sourceKind === "v3"
    && plan.status === "ready"
    && plan.runtimeMode === "host-managed-codex"
    && plan.sourceSha256 === inspection.sourceSha256
    && (plan.changes?.length ?? 0) > 0
    && plan.changes.every((change) => change?.path?.startsWith(".codex/"));
}

function pluginManagedCodexProjectionState(root, plan, inspection, deps) {
  let admissionStatus = "absent";
  try {
    admissionStatus = observeCodexHostRepositoryInitAdmission(root, {
      lstat: deps.lstatSync,
      readFile: deps.readFileSync,
      platform: deps.process?.platform,
    }).status;
  } catch {
    admissionStatus = "invalid";
  }
  const exactProjection = inspection.sourceKind === "v3"
    && plan.status === "ready"
    && plan.runtimeMode === "host-managed-codex"
    && plan.sourceSha256 === inspection.sourceSha256
    && (plan.changes?.length ?? 0) > 0
    && plan.changes.every((change) => change?.path?.startsWith(".codex/"));
  if (!exactProjection) return null;
  const reservedMount = hasCodexRuntimeControlMount(root, {
    access: deps.accessSync,
    fsConstants: deps.constants,
    lstat: deps.lstatSync,
    readdir: deps.readdirSync,
  });
  if (admissionStatus === "valid") return "receipt-attested";
  if (admissionStatus === "invalid") return reservedMount ? "receipt-invalid" : null;
  return reservedMount ? "reserved-unattested" : null;
}

function repositoryCapability(root, deps) {
  return hasHostManagedCalibration(root, deps) ? "host-managed" : "local";
}

function projectionCurrent(root, inspection, runtimeProjection, extra = {}, deps = {}, runner = "codex") {
  if (RUNNERS_WITHOUT_NATIVE_READBACK.has(runner)) {
    // The private Codex runtime authority is never read for this runner: no
    // restart barrier has to exist on disk, and none is fabricated.
    return {
      schema: SCHEMA,
      status: "ready",
      root,
      source: inspection.source,
      sourceKind: "v3",
      sourceSha256: inspection.sourceSha256,
      runtimeProjection,
      runtimeReadback: "not-applicable",
      diagnostics: [],
      ...extra,
    };
  }
  const repositoryMode = repositoryCapability(root, deps);
  let barrier;
  try {
    barrier = readRestartBarrier({
      rootDir: root,
      repositoryCapability: repositoryMode,
      deps,
    });
  } catch {
    return rejected(root, [diagnostic(
      "$.runtime",
      "v3_runtime_readback_unavailable",
      "the private Codex runtime readback authority could not be observed safely",
      "repair the private runtime state before bootstrap",
    )], {
      source: inspection.source,
      sourceKind: "v3",
      sourceSha256: inspection.sourceSha256,
      runtimeProjection,
      ...extra,
    });
  }
  if (barrier.status === "absent") {
    return {
      schema: SCHEMA,
      status: "projection-current",
      root,
      source: inspection.source,
      sourceKind: "v3",
      sourceSha256: inspection.sourceSha256,
      runtimeProjection,
      runtimeReadback: "absent",
      diagnostics: [],
      ...extra,
    };
  }
  if (barrier.barrier.state === "restart-required") {
    return {
      schema: SCHEMA,
      status: "restart-required",
      root,
      source: inspection.source,
      sourceKind: "v3",
      sourceSha256: inspection.sourceSha256,
      runtimeProjection,
      runtimeReadback: "restart-required",
      diagnostics: [],
      ...extra,
    };
  }
  try {
    const current = readCurrentRuntimeReadback({
      rootDir: root,
      repositoryCapability: repositoryMode,
      deps,
    });
    if (current.status !== "current") throw new Error("runtime readback is absent");
  } catch {
    return rejected(root, [diagnostic(
      "$.runtime",
      "v3_runtime_readback_unavailable",
      "the cleared Codex runtime barrier has no current bound native readback",
      "repeat the authenticated restart/readback workflow",
    )], {
      source: inspection.source,
      sourceKind: "v3",
      sourceSha256: inspection.sourceSha256,
      runtimeProjection,
      ...extra,
    });
  }
  return {
    schema: SCHEMA,
    status: "ready",
    root,
    source: inspection.source,
    sourceKind: "v3",
    sourceSha256: inspection.sourceSha256,
    runtimeProjection,
    runtimeReadback: "current",
    diagnostics: [],
    ...extra,
  };
}

/**
 * `runner` is the runner the caller already derived from the project's own V3
 * source. It defaults to `"codex"`, so every existing caller keeps today's
 * exact native-readback requirement; a `null`/unknown value also stays on that
 * fail-closed Codex path.
 */
export function validateV3BootstrapAuthority({ rootDir = process.cwd(), deps = {}, runner = "codex" } = {}) {
  const inspection = inspectRunnerProfileMigrationV3({ rootDir, deps });
  if (inspection.status !== "ready") {
    return rejected(inspection.root, [diagnostic(
      "$.source",
      "v3_inspection_not_ready",
      "the project does not have one readable V3 migration source",
      "repair the reported source or recovery condition through the explicit V3 migration workflow",
    ), ...(inspection.diagnostics ?? [])], { inspectionStatus: inspection.status });
  }
  if (inspection.sourceKind !== "v3") {
    return rejected(inspection.root, [diagnostic(
      "$.sourceKind",
      "v3_source_not_current",
      "pipeline.user.yaml is not a current pipeline.user.v3 authority",
      "run the explicit V3 migration/apply workflow, then rerun bootstrap",
    )], { source: inspection.source, sourceKind: inspection.sourceKind });
  }
  const manifest = loadManifest(inspection.root);
  if (manifest.status !== "ok") {
    return rejected(inspection.root, [diagnostic(
      "$.manifest",
      "manifest_invalid",
      "the canonical .claude/pipeline.yaml manifest is absent or invalid",
      "regenerate the manifest only through the explicit V3 lifecycle writer",
    )], { source: inspection.source, sourceKind: inspection.sourceKind, manifestStatus: manifest.status });
  }

  const plan = planRunnerProfileMigrationV3({ rootDir, deps });
  const hostManagedCalibration = hasHostManagedCalibration(inspection.root, deps);
  const pluginManagedState = pluginManagedCodexProjectionState(
    inspection.root,
    plan,
    inspection,
    deps,
  );
  if (pluginManagedState) {
    const invalidAdmission = pluginManagedState === "receipt-invalid";
    return {
      schema: SCHEMA,
      status: pluginManagedState === "receipt-attested"
        ? "ready"
        : invalidAdmission
          ? "projection-drift"
          : "host-init-required",
      root: inspection.root,
      source: inspection.source,
      sourceKind: "v3",
      sourceSha256: inspection.sourceSha256,
      runtimeProjection: invalidAdmission
        ? "plugin-managed-invalid"
        : pluginManagedState === "receipt-attested"
          ? "plugin-managed"
          : "plugin-managed-unattested",
      runtimeReadback: invalidAdmission
        ? "invalid"
        : pluginManagedState === "receipt-attested"
          ? "plugin-provided"
          : "absent",
      diagnostics: invalidAdmission
        ? [diagnostic(
          "$.runtime",
          "host_init_admission_invalid",
          "the existing host initialization admission is invalid or stale",
          "repair the host initialization receipt and control layout before retrying",
        )]
        : [],
    };
  }
  if (hostManagedCalibration && isHostManagedCodexProjection(plan, inspection)) {
    return rejected(plan.root, [diagnostic(
      "$.runtime",
      "v3_runtime_projection_missing",
      "the host-managed root has no materialized selected Codex runtime projection",
      "use the lifecycle capability result; a read-only host target cannot claim bootstrap readiness",
    )], {
      source: inspection.source,
      sourceKind: "v3",
      sourceSha256: inspection.sourceSha256,
      runtimeProjection: "host-managed-codex",
      hostManagedCalibration: true,
    });
  }
  if (plan.status !== "noop" || plan.sourceKind !== "v3" || plan.sourceSha256 !== inspection.sourceSha256
    || (plan.changes?.length ?? 0) !== 0 || (plan.decisionConflicts?.length ?? 0) !== 0) {
    const code = plan.status === "ready" ? "v3_runtime_drift"
      : plan.sourceSha256 !== inspection.sourceSha256 ? "v3_source_changed_during_readback"
        : "v3_plan_not_noop";
    return rejected(plan.root ?? inspection.root, [diagnostic(
      "$.runtime",
      code,
      "the current V3 source and runtime projections do not produce an empty migration plan",
      "repair only through the explicit V3 migration/apply workflow, then rerun bootstrap",
    ), ...(plan.diagnostics ?? [])], {
      source: inspection.source,
      sourceKind: plan.sourceKind ?? inspection.sourceKind,
      planStatus: plan.status,
      runtimeMode: plan.runtimeMode ?? "standard",
      hostManagedCalibration,
      changes: (plan.changes ?? []).map((change) => change.path),
    });
  }

  return projectionCurrent(plan.root, inspection, "noop", {}, deps, runner);
}
