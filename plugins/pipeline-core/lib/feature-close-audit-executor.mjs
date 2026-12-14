// SPDX-License-Identifier: SUL-1.0
/** Coordinator-owned packaging only: no State mutation, signature or publication. */
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { buildAuditBundle } from "./audit-bundle.mjs";
import { renderAuditBundleQualitySection } from "./close-quality-readback.mjs";
import { featureRangeCommitSplit } from "./close-commit-split.mjs";
import { canonicalizeJson } from "./governance-event.mjs";
import { planFeatureCloseAudit } from "./feature-close-audit-preflight.mjs";
import { publicationClosePaths, syncPublicationCloseDirectory } from "./publication-close-journal-core.mjs";
import { ensurePrivateDirectory } from "./private-boundary.mjs";
import { runSummaryOfAudit } from "./usage-ledger-core.mjs";
import { AUDIT_LIST_CAP } from "./runner-transcript-recovery-cli-support.mjs";
import { auditHash, makeFeatureCloseAuditReceipt, physicalAuditPath, validateFeatureCloseAuditReceipt } from "./feature-close-audit-receipt.mjs";

/**
 * C75 Z (C75 W open item 1): the run facts of the usage ledger for the bundle's run audit manifest, `{ runner, ledger }`, read through the ledger's exported core with no subprocess and
 * no second transcript reader (the call `finish-feature-support.mjs` `telemetryRunFacts` makes). `null` when the ledger is not readable here or holds no session: the manifest then
 * keeps its typed null-with-reason figures, and nothing here ever stops the close. The phase times have no source in the state the executor reads, so none are passed.
 * The transcript audit route lives in scripts/ (a module lib may not import), so the caller passes it as `audit`; without it the reader answers `null`.
 */
const STATE_TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z$/u;
const validStateTime = (value) => (typeof value === "string" && STATE_TIME.test(value) ? value : null);
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * C91-2b1 (AC-264): derive phase start/end timestamps for `runFacts.phases` from `project/pipeline-state.json`
 * (fallback `.claude/pipeline-state.json`). Never throws on missing or malformed state.
 */
export function extractStatePhaseTimings(root, featureId) {
  try {
    if (typeof root !== "string" || root === "") return {};
    let state = null;
    for (const rel of ["project/pipeline-state.json", ".claude/pipeline-state.json"]) {
      const path = join(root, rel);
      if (!existsSync(path)) continue;
      try {
        const parsed = JSON.parse(readFileSync(path, "utf8"));
        if (isPlainObject(parsed)) { state = parsed; break; }
      } catch { /* ignore malformed state and try fallback */ }
    }
    if (!isPlainObject(state)) return {};
    const targetId = typeof featureId === "string" && featureId !== "" ? featureId : null;
    const activeMatches = targetId === null || !isPlainObject(state.activeFeature) || state.activeFeature.id === targetId;
    const closedEntry = targetId !== null && Array.isArray(state.closedFeatures)
      ? state.closedFeatures.find((entry) => isPlainObject(entry) && entry.id === targetId) ?? null
      : null;
    if (!activeMatches && closedEntry === null) return {};

    const submissionMatches = isPlainObject(state.planSubmission)
      && (targetId === null || typeof state.planSubmission.featureId !== "string" || state.planSubmission.featureId === targetId)
      && (activeMatches || typeof state.planSubmission.featureId === "string");
    const approvalFeatureId = state.planApproval?.designApprovalBinding?.featureId ?? state.planApproval?.poGateAuthority?.featureId;
    const approvalMatches = isPlainObject(state.planApproval)
      && (targetId === null || typeof approvalFeatureId !== "string" || approvalFeatureId === targetId)
      && (activeMatches || typeof approvalFeatureId === "string");

    const designHistoryAt = activeMatches && Array.isArray(state.activeFeature?.phaseHistory)
      ? state.activeFeature.phaseHistory.find((entry) => isPlainObject(entry) && entry.phase === "design" && validStateTime(entry.at) !== null)?.at ?? null
      : null;
    const designStart = (submissionMatches ? validStateTime(state.planSubmission.submittedAt) : null) ?? validStateTime(designHistoryAt);
    const designEnd = approvalMatches ? (validStateTime(state.planApproval.approvedAt) ?? validStateTime(state.planApproval.designApproval?.approvedAt)) : null;

    const implStart = designEnd;
    const implEnd = validStateTime(closedEntry?.closedAt)
      ?? (activeMatches ? validStateTime(state.closedAt) ?? validStateTime(state.updatedAt) : null);

    const phases = {};
    if (designStart !== null || designEnd !== null) phases["Design/Plan"] = { start: designStart, end: designEnd };
    if (implStart !== null || implEnd !== null) phases["Implementation"] = { start: implStart, end: implEnd };
    return phases;
  } catch {
    return {};
  }
}

export async function closeRunFacts(root, { audit, env = process.env } = {}) {
  try {
    if (typeof audit !== "function") return null;
    const read = runSummaryOfAudit(audit, { rootDir: root, env }, AUDIT_LIST_CAP);
    if (read.status !== "available" || read.run.sessionsRead === 0) return null;
    return { runner: read.run.runner, ledger: read.run };
  } catch { return null; }
}

/** C75 AJ: the open items of the build receipt are kept privately beside the feature-close receipt (best effort, create-only), so a replay and the one-shot close can name them. */
export const BUNDLE_OPEN_ITEMS_FILE = "bundle-open-items.json";
export const TELEMETRY_RUN_SUMMARY_FILE = "telemetry-run-summary.json";
const TELEMETRY_RUN_CACHE_SCHEMA = "pipeline.close-telemetry-run-cache.v1";
function keepOpenItems(evidenceDirectory, items) {
  if (items.length === 0) return;
  try { const fd = openSync(join(evidenceDirectory, BUNDLE_OPEN_ITEMS_FILE), "wx", 0o600); try { writeFileSync(fd, `${JSON.stringify({ openItems: items })}\n`); fsyncSync(fd); } finally { closeSync(fd); } } catch { /* an open item is never a gate */ }
}
export function readKeptOpenItems(evidenceDirectory) {
  try { const items = JSON.parse(readFileSync(join(evidenceDirectory, BUNDLE_OPEN_ITEMS_FILE), "utf8")).openItems; return Array.isArray(items) ? items.filter((item) => typeof item === "string").slice(0, 20) : []; } catch { return []; }
}
function keepTelemetryRunSummary(evidenceDirectory, lifecycleId, runFacts) {
  if (!isPlainObject(runFacts) || !isPlainObject(runFacts.ledger) || !isPlainObject(runFacts.ledger.total)) return;
  const { runner = runFacts.runner, total, completeness, incompleteReasons, countingRule = null, sessionsRead } = runFacts.ledger;
  if (typeof runner !== "string" || runner === "" || sessionsRead === 0 || !Number.isSafeInteger(total.sessions) || total.sessions <= 0) return;
  const payload = {
    schema: TELEMETRY_RUN_CACHE_SCHEMA, lifecycleId, runner, countingRule,
    sessions: total.sessions, toolCalls: total.toolCalls, guardRefusals: total.guardRefusals, scriptStops: total.scriptStops,
    tokens: total.tokens, activeMs: total.activeMs, completeness,
    incompleteReasons: Array.isArray(incompleteReasons) ? incompleteReasons : [],
  };
  try {
    const fd = openSync(join(evidenceDirectory, TELEMETRY_RUN_SUMMARY_FILE), "wx", 0o600);
    try { writeFileSync(fd, `${JSON.stringify(payload)}\n`); fsyncSync(fd); } finally { closeSync(fd); }
  } catch { /* best-effort cache, never a gate */ }
}
export function readCloseTelemetryRunCache(evidenceDirectory, lifecycleId) {
  try {
    if (typeof evidenceDirectory !== "string" || evidenceDirectory === "" || typeof lifecycleId !== "string" || lifecycleId === "") return null;
    const cachePath = join(evidenceDirectory, TELEMETRY_RUN_SUMMARY_FILE);
    const st = lstatSync(cachePath);
    if (!st.isFile() || st.isSymbolicLink()) return null;
    const parsed = JSON.parse(readFileSync(cachePath, "utf8"));
    if (!isPlainObject(parsed) || parsed.schema !== TELEMETRY_RUN_CACHE_SCHEMA || parsed.lifecycleId !== lifecycleId) return null;
    if (typeof parsed.runner !== "string" || parsed.runner === "" || !Number.isSafeInteger(parsed.sessions) || parsed.sessions <= 0) return null;
    if (typeof parsed.completeness !== "string" || !Array.isArray(parsed.incompleteReasons)) return null;
    return {
      runner: parsed.runner,
      countingRule: parsed.countingRule ?? null,
      sessions: parsed.sessions,
      toolCalls: parsed.toolCalls ?? null,
      guardRefusals: parsed.guardRefusals ?? null,
      scriptStops: parsed.scriptStops ?? null,
      tokens: parsed.tokens ?? null,
      activeMs: parsed.activeMs ?? null,
      completeness: parsed.completeness,
      ...(parsed.incompleteReasons.length === 0 ? {} : { incompleteReasons: parsed.incompleteReasons }),
    };
  } catch {
    return null;
  }
}

export async function executeFeatureCloseAudit({ options, lifecycleId, expectedPlanSha256, activate = false, fault = () => {}, readRunFacts = closeRunFacts, buildBundle = buildAuditBundle } = {}) {
  const blocked = (code, detail) => ({ status: "blocked", code, detail, featureClosed: false });
  if (!activate) return blocked("FCA-ACTIVATION-REQUIRED", "Apply only the existing confirmed coordinator action.");
  if (!/^[A-Za-z0-9._-]{1,100}$/u.test(lifecycleId ?? "") || [".", ".."].includes(lifecycleId)) return blocked("FCA-LIFECYCLE", "Use one exact coordinator lifecycle ID.");
  const plan = await planFeatureCloseAudit(options);
  if (!["build-required", "reuse-verified"].includes(plan.status)) return { ...plan, featureClosed: false };
  if (plan.planSha256 !== expectedPlanSha256) return blocked("FCA-PLAN-DRIFT", "Re-plan the exact candidate, package and policy; nothing was written.");
  let receiptPath; let openItems = []; let runFacts;
  try {
    const root = realpathSync(resolve(options.repositoryRoot));
    const git = spawnSync("git", ["-C", root, "rev-parse", "--git-common-dir"], { encoding: "utf8", timeout: 10000 });
    if (git.status !== 0) return blocked("FCA-GIT-COMMON", "Private coordinator location is unavailable.");
    const common = realpathSync(resolve(root, git.stdout.trim()));
    const directory = publicationClosePaths(common, lifecycleId).directory;
    const evidenceDirectory = join(directory, "evidence");
    receiptPath = join(evidenceDirectory, "feature-close-audit.json");
    // Validate every existing private component before reading or creating it.
    physicalAuditPath(common, relative(common, receiptPath).replaceAll("\\", "/"));
    if (existsSync(receiptPath)) {
      const saved = JSON.parse(readFileSync(receiptPath, "utf8"));
      if (Object.keys(saved).sort().join() !== "plan,receipt") return blocked("FCA-RECEIPT-COLLISION", "Existing private receipt is not this operation; preserve it.");
      const verified = validateFeatureCloseAuditReceipt({ repositoryRoot: root, lifecycleId, expectedPlanSha256, plan: saved.plan, receipt: saved.receipt });
      if (!verified.ok || saved.plan.planSha256 !== plan.planSha256) return blocked("FCA-RECEIPT-COLLISION", "Existing receipt or bundle changed; preserve it and inspect the exact bindings.");
      const kept = readKeptOpenItems(evidenceDirectory);
      return { status: "replayed", featureClosed: false, receiptPath, receipt: saved.receipt, receiptSha256: verified.receiptSha256, ...(kept.length === 0 ? {} : { openItems: kept }) };
    }
    fault("before-build");
    if (plan.status === "build-required") {
      let cursor = root;
      for (const segment of dirname(plan.outputPath).split("/")) {
        if (segment === ".") continue;
        cursor = join(cursor, segment);
        if (!existsSync(cursor)) mkdirSync(cursor, { mode: 0o700 });
        if (!lstatSync(cursor).isDirectory() || lstatSync(cursor).isSymbolicLink()) throw new Error("FCA-UNSAFE-OUTPUT-PARENT");
      }
      // C22B (CGR-13): the README states the product and evidence commits of the feature range apart. It is a read of the history at the candidate, printed in the README only
      // (never in the plan, the manifest or the receipt), and a range that cannot be read is typed unavailable and never stops the build.
      let commitSplit; try { commitSplit = featureRangeCommitSplit({ rootDir: root, featureId: options.featureId, head: plan.candidate.commit }); } catch { commitSplit = undefined; }
      // C75 Z: the run facts of the ledger feed the run audit manifest; an unreadable ledger leaves it null-with-reason and never stops the close.
      try { runFacts = (await readRunFacts(root)) ?? undefined; } catch { runFacts = undefined; }
      const statePhases = extractStatePhaseTimings(root, options.featureId);
      if (Object.keys(statePhases).length > 0) {
        if (runFacts === undefined) runFacts = { phases: statePhases };
        else if (isPlainObject(runFacts) && !runFacts.phases) runFacts = { ...runFacts, phases: statePhases };
      }
      let extraReadmeSection = ""; try { extraReadmeSection = renderAuditBundleQualitySection({ root, featureId: options.featureId, manifest: plan.bundlePlan }); } catch { extraReadmeSection = ""; }
      const built = await buildBundle({ repositoryRoot: root, outputPath: plan.outputPath, plan: plan.bundlePlan, ...(commitSplit === undefined ? {} : { commitSplit }), ...(runFacts === undefined ? {} : { runFacts }), ...(extraReadmeSection ? { extraReadmeSection } : {}) });
      openItems = Array.isArray(built?.openItems) ? built.openItems.filter((item) => typeof item === "string") : []; // C75 AJ: the build receipt's report-only open items, never a gate
    }
    fault("after-build");
    const current = await planFeatureCloseAudit(options);
    if (current.status !== "reuse-verified" || current.planSha256 !== expectedPlanSha256) return blocked("FCA-POSTBUILD-DRIFT", "Bundle remains local; source or candidate drifted and the feature remains unclosed.");
    // A durable receipt must not precede persistence of the bytes it references.
    for (const file of ["manifest.json", "README.md", ...plan.bundlePlan.artifacts.map(a => a.bundlePath), ...(plan.bundlePlan.proofs ?? []).map(p => p.bundlePath)]) {
      syncAuditBundleFile(physicalAuditPath(root, `${plan.outputPath}/${file}`));
    }
    const bundleRoot = physicalAuditPath(root, plan.outputPath);
    syncPublicationCloseDirectory(join(bundleRoot, "artifacts"));
    if (plan.bundlePlan.proofs !== undefined) syncPublicationCloseDirectory(join(bundleRoot, "proofs"));
    syncPublicationCloseDirectory(bundleRoot);
    syncPublicationCloseDirectory(dirname(bundleRoot));
    const receipt = makeFeatureCloseAuditReceipt(plan, lifecycleId, auditHash(readFileSync(physicalAuditPath(root, `${plan.outputPath}/manifest.json`))));
    const verified = validateFeatureCloseAuditReceipt({ repositoryRoot: root, lifecycleId, expectedPlanSha256, plan, receipt });
    if (!verified.ok) return blocked(verified.code, "Bundle verification failed; feature remains unclosed.");
    fault("after-verify");
    ensurePrivateDirectory(evidenceDirectory);
    const fd = openSync(receiptPath, "wx", 0o600);
    try { writeFileSync(fd, `${canonicalizeJson({ plan, receipt })}\n`); fsyncSync(fd); } finally { closeSync(fd); }
    syncPublicationCloseDirectory(evidenceDirectory);
    keepOpenItems(evidenceDirectory, openItems);
    keepTelemetryRunSummary(evidenceDirectory, lifecycleId, runFacts);
    fault("after-receipt");
    return { status: "verified-pending-close", featureClosed: false, receiptPath, receipt, receiptSha256: verified.receiptSha256, ...(openItems.length === 0 ? {} : { openItems }) };
  } catch (error) {
    const known = error.message?.startsWith("FCA-");
    const cause = known ? "" : ` Cause: ${error?.code ? `${error.code} ` : ""}${String(error?.message ?? error).slice(0, 300)}`;
    return blocked(known ? error.message : "FCA-BUILD-OR-RECEIPT-FAILED", `No feature-close mutation occurred. Preserve any existing partial output; retry verifies complete output and refuses incomplete or conflicting output without overwriting it.${cause}`);
  }
}

const UNSUPPORTED_FILE_DURABILITY = new Set(["EPERM", "EACCES", "EBUSY", "EINVAL", "ENOTSUP"]);

/**
 * Flush one already-written bundle file. POSIX flushes through a read-only descriptor.
 * Native Windows needs a write-capable handle for FlushFileBuffers: try one, and when the file
 * is read-only (a copied source artifact) or the host refuses the flush, report the file as
 * unsupported instead of failing the whole close. The bytes are verified by the bundle verifier
 * and the receipt check right after, so a skipped flush never skips verification.
 */
export function syncAuditBundleFile(path, { platform = process.platform, open = openSync, fsync = fsyncSync, close = closeSync } = {}) {
  let fd;
  try {
    fd = open(path, platform === "win32" ? "r+" : "r");
  } catch (error) {
    if (platform === "win32" && UNSUPPORTED_FILE_DURABILITY.has(error?.code)) return { status: "unsupported", stage: "open", code: error.code };
    throw error;
  }
  try {
    fsync(fd);
    return { status: "synced" };
  } catch (error) {
    if (platform === "win32" && UNSUPPORTED_FILE_DURABILITY.has(error?.code)) return { status: "unsupported", stage: "fsync", code: error.code };
    throw error;
  } finally {
    close(fd);
  }
}
