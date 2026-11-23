// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-c34-2" (layer 1), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomBytes } from "node:crypto";
import { basename, dirname, join, sep } from "node:path";
import { CODEX_HOST_CONTROL_PATHS, hasCodexGitControlMount, hasCodexHostControlLayout } from "./codex-host-layout.mjs";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { CORE_OWNED_V3_SURFACES, RUNNER_PROFILES_V3_REGISTRY_SHA256, loadRunnerProfilesV3Registry, validatePipelineUserV3 } from "./runner-profiles-v3.mjs";
import { parseYaml } from "./yaml-lite.mjs";
import { loadRuntimeProjectionV3OwnedKeys, planRuntimeProjectionV3 } from "./runtime-projection-v3.mjs";
import { pipelineScriptsRunnerAllowlistEntries as registeredPipelineScriptsRunnerAllowlistEntries, planSettingsAllowlistMerge, RUNNER_PERMISSIONS_TARGET_RELATIVE, SETTINGS_ALLOWLIST_MERGE_PLAN_SCHEMA, SETTINGS_ALLOWLIST_MERGE_APPLY_SCHEMA } from "./settings-allowlist-merge-core.mjs";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { readUninstallRetainedMetadata } from "./project-uninstall.mjs";
import { CRITICAL_HUMAN_PROOF_POLICY_PATH, CRITICAL_HUMAN_PROOF_POLICY_V3 } from "./critical-human-proof-policy.mjs";
import { ONBOARDING_SCRIPT, REINSTALL_PLAN_SCHEMA, SOURCE, commandAction, decodeUtf8Strict, deps, describe, diagnostic, directoryIdentity, fileIdentity, freshBaselines, freshCalibrationValue, lifecycleDiagnostic, observeUninstalledState, readBoundPhysicalFile, runtimePaths, safePath, safeRoot, sameIdentity, sha256, stable } from "./project-onboarding-v3-core.mjs";
import { currentRuntimeBaselines } from "./project-onboarding-v3-recovery-core.mjs";
import { REINSTALL_AFTER_UNINSTALL, RUNTIME_CAPABILITY_PROBE_BYTES, SCRIPTS_DIR, SETTINGS_ALLOWLIST_MERGE_SCRIPT, UNINSTALL_RESTORABLE_STATE, USER_RESERVED_PATHS, reinstallProjectionBaselines, renderYaml } from "./project-onboarding-v3-c34-1.mjs";

/**
 * The generator replaces owned values in place; the uninstall removed them. Put the owned anchors back (never a value) so the
 * existing generator can write the values from the source: the human_facing child under `language:`, a `modelRouting:` block
 * before the key that follows it in a fresh manifest, and no emptied `session:` stub (the generator owns that whole block).
 */
function reseedStrippedYaml(stripped, fresh) {
  const eol = stripped.includes("\r\n") ? "\r\n" : "\n";
  const lines = stripped.split(/(?<=\n)/u);
  const isTop = (line) => /^[A-Za-z_][\w-]*:/u.test(line);
  const keyLine = (key) => lines.findIndex((line) => line.replace(/[\r\n]+$/u, "") === `${key}:`);
  const blockEnd = (start) => { let end = start + 1; while (end < lines.length && !(lines[end].replace(/[\r\n]+$/u, "").length > 0 && !/^[ \t#]/u.test(lines[end]))) end += 1; return end; };
  const session = keyLine("session");
  if (session !== -1 && !lines.slice(session + 1, blockEnd(session)).some((line) => line.replace(/[\r\n]+$/u, "").length > 0 && !line.startsWith("#"))) lines.splice(session, 1);
  const language = keyLine("language");
  if (language !== -1 && !lines.slice(language + 1, blockEnd(language)).some((line) => /^ {2}human_facing:\s*(?:de|en)/u.test(line))) lines.splice(language + 1, 0, `  human_facing: en${eol}`);
  if (keyLine("modelRouting") === -1) {
    const order = fresh.split(/\r?\n/u).filter(isTop).map((line) => line.slice(0, line.indexOf(":")));
    const following = order.slice(order.indexOf("modelRouting") + 1).filter((key) => !["criticExport", "runnerRoutes", "session"].includes(key));
    let at = lines.length;
    for (const key of following) { const found = lines.findIndex((line) => isTop(line) && line.startsWith(`${key}:`)); if (found !== -1) { at = found; break; } }
    // An appended block follows the last content line directly: the generator's own trailing separator is what the uninstall cut.
    if (at === lines.length) while (lines.length > 0 && lines.at(-1).trim() === "") lines.pop();
    if (at === lines.length && lines.length > 0 && !lines.at(-1).endsWith("\n")) lines[lines.length - 1] += eol;
    lines.splice(at, 0, `modelRouting:${eol}`);
  }
  return lines.join("");
}

function reseedStrippedToml(stripped, keys) {
  const eol = stripped.includes("\r\n") ? "\r\n" : "\n";
  const lines = stripped.split(/(?<=\n)/u);
  const section = lines.findIndex((line) => /^\s*\[/u.test(line));
  const head = section === -1 ? lines : lines.slice(0, section);
  const present = new Set(head.map((line) => line.match(/^\s*([A-Za-z_][\w-]*)\s*=/u)?.[1]).filter(Boolean));
  const missing = keys.filter((key) => !present.has(key));
  if (missing.length === 0) return stripped;
  const at = section === -1 ? lines.length : section;
  if (at === lines.length && lines.length > 0 && !lines.at(-1).endsWith("\n")) lines[lines.length - 1] += eol;
  lines.splice(at, 0, ...missing.map((key) => `${key} = ""${eol}`));
  return lines.join("");
}

const RETIRED_GEMINI3_ANTIGRAVITY_DEFAULTS = Object.freeze({
  "profiles.epic.design_phase": ["gemini-3.1-pro-high", "high"],
  "profiles.epic.execution_phase": ["gemini-3.8-flash-high", "high"],
  "profiles.feature.design_phase": ["gemini-3.1-pro-high", "high"],
  "profiles.feature.execution_phase": ["gemini-3.8-flash-high", "high"],
  "profiles.mini.design_phase": ["gemini-3.8-flash-high", "high"],
  "profiles.mini.execution_phase": ["gemini-3.8-flash-high", "high"],
  "duties.implement": ["gemini-3.8-flash-medium", "medium"],
  "duties.mechanic": ["gemini-3.8-flash-low", "low"],
  "duties.deep": ["gemini-3.8-flash-high", "high"],
  "duties.test_author": ["gemini-3.8-flash-high", "high"],
  "duties.readiness": ["gemini-3.8-flash-high", "high"],
  "duties.read": ["gemini-3.8-flash-medium", "medium"],
});

function upgradeUninstalledV3Source(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || parsed.schema !== "pipeline.user.v3") return null;
  const registry = loadRunnerProfilesV3Registry();
  const candidate = JSON.parse(JSON.stringify(parsed));
  if (Object.hasOwn(candidate, "core_registry_sha256")) candidate.core_registry_sha256 = RUNNER_PROFILES_V3_REGISTRY_SHA256;
  for (const surface of CORE_OWNED_V3_SURFACES) {
    const present = Object.hasOwn(candidate, surface.path);
    candidate[surface.path] = present && surface.refresh ? surface.refresh(candidate[surface.path], registry) : surface.registryValue(registry);
  }
  if (candidate.routing && typeof candidate.routing === "object") {
    for (const [slotPath, [oldModel, oldEffort]] of Object.entries(RETIRED_GEMINI3_ANTIGRAVITY_DEFAULTS)) {
      const parts = slotPath.split(".");
      const cell = parts.length === 3 ? candidate.routing.profiles?.[parts[1]]?.[parts[2]]?.antigravity : candidate.routing.duties?.[parts[1]]?.antigravity;
      const target = parts.length === 3 ? registry.profiles?.[parts[1]]?.[parts[2]]?.antigravity : registry.duties?.[parts[1]]?.antigravity;
      if (cell && target && cell.selector?.kind === "model-id" && cell.selector.value === oldModel && cell.effort === oldEffort) {
        cell.selector = JSON.parse(JSON.stringify(target.selector));
        cell.effort = target.effort;
      }
    }
  }
  return validatePipelineUserV3(candidate, { source: SOURCE }).ok ? candidate : null;
}

/**
 * Build the typed plan (and the byte-exact writes behind it) for a project the uninstall left behind. Returns null when
 * this root has no recognisable uninstalled state, so every other reinstall disposition stays exactly as it was.
 */
export function buildReinstallAfterUninstall(root, fs) {
  const observed = observeUninstalledState(root, fs);
  if (observed === null) return null;
  const { repository, entry, states } = observed;
  const uninstall = { planSha256: entry.planSha256, journalSha256: entry.journalSha256 };
  const refuse = (status, diagnostics, extra = {}) => ({ plan: { schema: REINSTALL_PLAN_SCHEMA, case: REINSTALL_AFTER_UNINSTALL, root, status, uninstall, diagnostics, ...extra }, writes: [], restores: [] });
  let sourcePath; let sourceBytes; let parsedSource;
  try {
    sourcePath = safePath(root, SOURCE, fs);
    sourceBytes = readBoundPhysicalFile(sourcePath, fs);
    parsedSource = parseYaml(decodeUtf8Strict(sourceBytes, SOURCE));
  } catch (error) {
    return refuse("unrepairable", [diagnostic("$.source", "reinstall_source_unreadable", `the uninstalled project's ${SOURCE} could not be read: ${String(error.message).split("\n")[0]}`, "restore a valid pipeline.user.yaml, then run plan-reinstall again")]);
  }
  let intent = parsedSource;
  let sourceWrite = null;
  if (!validatePipelineUserV3(parsedSource, { source: SOURCE }).ok) {
    const upgraded = upgradeUninstalledV3Source(parsedSource);
    if (upgraded === null) {
      return refuse("unrepairable", [diagnostic("$.source", "reinstall_source_invalid", `${SOURCE} does not match a current or upgradable V3 contract`, "repair pipeline.user.yaml through its owning workflow, then run plan-reinstall again")]);
    }
    intent = upgraded;
    sourceWrite = { path: SOURCE, beforeSha256: sha256(sourceBytes), beforeBytes: sourceBytes, afterBytes: renderYaml(upgraded), mode: fs.lstatSync(sourcePath).mode & 0o777, existed: true };
  }
  const conflicts = states.filter((entryState) => entryState.state !== "match").map((entryState) => ({
    path: entryState.path,
    code: entryState.state === "edited" ? "reinstall_postimage_edited" : "reinstall_postimage_missing",
    expectedSha256: entryState.expectedSha256,
    actualSha256: entryState.actualSha256,
  }));
  if (conflicts.length > 0) {
    return refuse("conflict", conflicts.map((conflict) => diagnostic(`$.targets.${conflict.path}`, conflict.code,
      `${conflict.path} no longer equals the bytes the uninstall left, so the reinstall will not overwrite it`,
      "restore the file to its post-uninstall bytes or move your change aside, then run plan-reinstall again")), { conflicts });
  }
  const retainedState = []; const restores = []; const notes = [];
  for (const [index, action] of entry.journal.actions.entries()) {
    if (action.kind !== "retained-metadata") continue;
    const row = { path: action.path, retainedSha256: action.beforeSha256 };
    if (!UNINSTALL_RESTORABLE_STATE.test(action.path)) {
      retainedState.push({ ...row, disposition: "left-retained" });
      notes.push(diagnostic(`$.retainedState.${action.path}`, "reinstall_retained_marker_left", `${action.path} is a transient onboarding marker and stays in the private retained store`, "onboarding asks for it again when it is needed"));
      continue;
    }
    const retained = readUninstallRetainedMetadata({ controls: entry.controls, index });
    if (retained === null || retained.sha256 !== action.beforeSha256) {
      return refuse("conflict", [diagnostic(`$.retainedState.${action.path}`, "reinstall_retained_state_unavailable", `the retained copy of ${action.path} is missing or changed, so its closed features cannot be restored`, "restore the private retained copy named by the uninstall journal, then run plan-reinstall again")], { conflicts: [{ path: action.path, code: "reinstall_retained_state_unavailable", expectedSha256: action.beforeSha256, actualSha256: retained?.sha256 ?? null }] });
    }
    let current = null;
    try { const path = safePath(root, action.path, fs); if (fs.existsSync(path)) current = readBoundPhysicalFile(path, fs); } catch { current = null; }
    if (current === null) { retainedState.push({ ...row, disposition: "restore" }); restores.push({ path: action.path, bytes: retained.bytes, sha256: retained.sha256, mode: (retained.mode ?? 0o600) & 0o777 }); }
    else if (sha256(current) === action.beforeSha256) retainedState.push({ ...row, disposition: "already-restored" });
    else {
      retainedState.push({ ...row, disposition: "kept-current" });
      notes.push(diagnostic(`$.retainedState.${action.path}`, "reinstall_retained_state_superseded", `${action.path} exists again with different bytes, so the retained copy is not restored over it`, "the retained copy stays in the private store named by the uninstall journal"));
    }
  }
  let projection; let writes;
  try {
    const owned = loadRuntimeProjectionV3OwnedKeys();
    const formats = new Map([...owned.targets.map((target) => [target.path, target]), ...(owned.neutralAuthorityMirrors ?? []).map((mirror) => [mirror.path, { ...owned.targets.find((target) => target.path === mirror.mirrorOf), path: mirror.path, format: mirror.format }])]);
    const fresh = freshBaselines(intent, { rootDir: root, fs })[".claude/pipeline.yaml"].bytes;
    const baselines = reinstallProjectionBaselines(root, intent, fs);
    for (const entryState of states) {
      const target = formats.get(entryState.path);
      const bytes = decodeUtf8Strict(entryState.current, entryState.path);
      baselines[entryState.path] = { status: "present", bytes: target?.format === "yaml" ? reseedStrippedYaml(bytes, fresh) : target?.projection === "codex-custom-agent-v3" ? reseedStrippedToml(bytes, target.ownedKeys) : bytes };
    }
    projection = planRuntimeProjectionV3(intent, { source: SOURCE, baselines });
    if (projection.status !== "ready") throw new Error(`projection ${projection.status}`);
    const statePaths = new Set(states.map((entryState) => entryState.path));
    const stateWrites = states.map((entryState) => {
      const target = projection.targets.find((candidate) => candidate.path === entryState.path);
      if (typeof target?.after?.bytes !== "string") throw new Error(`no regenerated bytes for ${entryState.path}`);
      return { path: entryState.path, beforeSha256: entryState.actualSha256, beforeBytes: entryState.current, afterBytes: target.after.bytes, mode: fs.lstatSync(safePath(root, entryState.path, fs)).mode & 0o777, existed: true };
    });
    const codexEnabled = Array.isArray(intent.runners?.enabled) && intent.runners.enabled.includes("codex");
    const addedWrites = [];
    for (const target of projection.targets) {
      if (statePaths.has(target.path) || (!codexEnabled && target.path.startsWith(".codex/"))) continue;
      if (typeof target.after?.bytes !== "string") continue;
      const targetAbs = safePath(root, target.path, fs);
      if (!fs.existsSync(targetAbs)) {
        addedWrites.push({ path: target.path, beforeSha256: null, beforeBytes: null, afterBytes: target.after.bytes, mode: 0o600, existed: false });
      }
    }
    writes = [...(sourceWrite ? [sourceWrite] : []), ...stateWrites, ...addedWrites];
  } catch (error) {
    return refuse("unrepairable", [diagnostic("$.projection", "reinstall_projection_unavailable", `the current source cannot be regenerated over the stripped files: ${String(error.message).split("\n")[0]}`, "repair the source or the stripped file named above through its owning workflow")]);
  }
  const targets = writes.map((write) => ({ path: write.path, before: write.beforeBytes === null ? { status: "absent", sha256: null, bytes: 0 } : describe(write.beforeBytes), after: describe(write.afterBytes) }));
  const binding = { schema: REINSTALL_PLAN_SCHEMA, case: REINSTALL_AFTER_UNINSTALL, root, commonDir: repository.commonDir, uninstall, source: { path: SOURCE, sha256: sha256(sourceBytes) }, targets, retainedState };
  const planSha256 = sha256(JSON.stringify(stable(binding)));
  return {
    plan: { ...binding, status: "ready", planSha256, mutation: false, diagnostics: notes, applyAction: commandAction([ONBOARDING_SCRIPT, "apply-reinstall", "--root", root, "--plan-sha256", planSha256, "--activate"], true, true, REINSTALL_PLAN_SCHEMA, ["applied"]) },
    writes,
    restores,
    intent,
  };
}

/**
 * Reinstall is deliberately an authority-only transaction.  It never treats
 * legacy calibration, skills, hooks, docs, or runner directories as owned.
 * The one extension is the typed "after-uninstall" case above: a project that
 * `project-uninstall` stripped is regenerated from its source, never quarantined.
 */
export function planProjectOnboardingReinstall({ rootDir = process.cwd(), deps: overrides = {} } = {}) {
  const fs = deps(overrides); let root;
  try { root = safeRoot(rootDir, fs); } catch (error) { return { schema: REINSTALL_PLAN_SCHEMA, status: "unrepairable", diagnostics: [diagnostic("$.root", "unsafe_root", error.message, "supply a physical project root")] }; }
  const sourcePath = safePath(root, SOURCE, fs); const manifestPath = safePath(root, ".claude/pipeline.yaml", fs);
  let source;
  try { source = readBoundPhysicalFile(sourcePath, fs); } catch { return { schema: REINSTALL_PLAN_SCHEMA, status: "not-applicable", root, diagnostics: [diagnostic("$.source", "reinstall_source_unavailable", "a current V3 source is required for a reversible reinstall", "use partial-authority adoption for legacy or absent V3 authority")] }; }
  let intent; let projection;
  try {
    intent = parseYaml(decodeUtf8Strict(source, SOURCE));
    if (!validatePipelineUserV3(intent).ok) throw new Error("invalid V3 source");
    projection = planRuntimeProjectionV3(intent, { source: SOURCE, baselines: currentRuntimeBaselines(root, intent, fs) });
  } catch { return buildReinstallAfterUninstall(root, fs)?.plan ?? { schema: REINSTALL_PLAN_SCHEMA, status: "not-applicable", root, diagnostics: [diagnostic("$.source", "reinstall_source_unowned","the V3 source cannot prove a current owned projection", "use the source-owning recovery route")] }; }
  const expected = projection.targets.find((target) => target.path === ".claude/pipeline.yaml")?.after?.bytes;
  let manifest;
  try { manifest = readBoundPhysicalFile(manifestPath, fs); } catch { return buildReinstallAfterUninstall(root, fs)?.plan ?? { schema: REINSTALL_PLAN_SCHEMA, status: "not-applicable", root, diagnostics: [diagnostic("$.manifest", "reinstall_manifest_unavailable", "the generated manifest is unavailable", "use the manifest repair route")] }; }
  if (typeof expected !== "string" || Buffer.compare(manifest, Buffer.from(expected, "utf8")) !== 0) return buildReinstallAfterUninstall(root, fs)?.plan ?? { schema: REINSTALL_PLAN_SCHEMA, status: "not-applicable", root, diagnostics: [diagnostic("$.manifest", "reinstall_manifest_unowned", "the existing manifest is not the current generated V3 projection", "repair or preserve it through its owning workflow")] };
  let repository;
  try { repository = discoverRepository(root, { spawn: fs.spawnSync }); } catch { return { schema: REINSTALL_PLAN_SCHEMA, status: "private-store-unavailable", root, diagnostics: [diagnostic("$.repository", "reinstall_private_store_unavailable", "the physical Git common directory is unavailable", "restore local Git capability before retrying")] }; }
  const targets = [{ path: SOURCE, before: describe(source) }, { path: ".claude/pipeline.yaml", before: describe(manifest) }];
  const binding = { schema: REINSTALL_PLAN_SCHEMA, root, commonDir: repository.commonDir, targets };
  const planSha256 = sha256(JSON.stringify(stable(binding)));
  return { ...binding, status: "ready", planSha256, mutation: false, applyAction: commandAction([ONBOARDING_SCRIPT, "apply-reinstall", "--root", root, "--plan-sha256", planSha256, "--activate"], true, true, REINSTALL_PLAN_SCHEMA, ["applied"]) };
}

export function fsyncDirectory(path, fs) {
  let fd;
  try {
    fd = fs.openSync(path, "r");
    fs.fsyncSync(fd);
  } catch (error) {
    if (!(process.platform === "win32"
      && ["EPERM", "EINVAL", "EISDIR", "EACCES", "ENOTSUP"].includes(error?.code))) throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export function sameFileObject(expected, path, fs) {
  try {
    const actual = fs.lstatSync(path);
    return !actual.isSymbolicLink()
      && actual.isFile()
      && actual.nlink >= 1
      && String(actual.dev) === expected.dev
      && String(actual.ino) === expected.ino;
  } catch {
    return false;
  }
}

/**
 * Ownership predicate for a rollback that DELETES a file it believes it
 * published. `{dev, ino}` alone is not sufficient for that decision: an inode
 * number freed by a concurrent `unlink` is routinely handed straight back to
 * the next file created in the same directory (ext4 allocates the lowest free
 * inode in the block group; tmpfs draws inode numbers from a monotonic counter
 * and never reuses one -- which is exactly why this is invisible on a tmpfs
 * `/tmp` and reproducible on an ext4-backed one). Under reuse `sameIdentity`
 * cannot tell the output this transaction published from foreign content that
 * replaced it, and the rollback then deletes bytes it never wrote.
 *
 * The published bytes are known exactly, so ownership additionally requires
 * the file's current content to still BE those bytes. Anything else is foreign
 * and is left in place; a rollback that cannot prove ownership must not delete.
 */
export function ownsPublishedOutput(expectedIdentity, expectedSha256, path, fs) {
  if (!sameIdentity(expectedIdentity, path, fs)) return false;
  try {
    return sha256(fs.readFileSync(path, "utf8")) === expectedSha256;
  } catch {
    return false;
  }
}

export function sameDirectoryIdentity(expected, path, fs) {
  try {
    const actual = directoryIdentity(fs.lstatSync(path));
    return actual !== null && actual.dev === expected.dev && actual.ino === expected.ino;
  } catch {
    return false;
  }
}

export function openBoundDirectory(path, fs) {
  const before = directoryIdentity(fs.lstatSync(path));
  if (!before || fs.realpathSync(path) !== path) throw new Error("manifest parent is not a physical directory");
  const fd = fs.openSync(
    path,
    fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0) | (fs.constants.O_NOFOLLOW ?? 0),
  );
  const opened = directoryIdentity(fs.fstatSync(fd));
  if (!opened || opened.dev !== before.dev || opened.ino !== before.ino || !sameDirectoryIdentity(opened, path, fs)) {
    fs.closeSync(fd);
    throw new Error("manifest parent identity changed before publication");
  }
  return { fd, identity: opened, path };
}

export function boundDirectoryEntry(directory, name, fs) {
  if (name !== basename(name) || name === "." || name === "..") throw new Error("manifest entry name is unsafe");
  const candidates = process.platform === "linux"
    ? [`/proc/self/fd/${directory.fd}`]
    : process.platform === "win32" ? [] : [`/dev/fd/${directory.fd}`, `/proc/self/fd/${directory.fd}`];
  const descriptorRoot = candidates.find((candidate) => {
    try { return fs.existsSync(candidate); } catch { return false; }
  });
  if (descriptorRoot) return join(descriptorRoot, name);
  if (process.platform === "win32" && sameDirectoryIdentity(directory.identity, directory.path, fs)) {
    return join(directory.path, name);
  }
  throw new Error("fd-relative manifest publication is unavailable");
}

export function syncBoundDirectory(directory, fs) {
  try {
    fs.fsyncSync(directory.fd);
  } catch (error) {
    if (!(process.platform === "win32"
      && ["EPERM", "EINVAL", "EISDIR", "EACCES", "ENOTSUP"].includes(error?.code))) throw error;
  }
  const after = directoryIdentity(fs.fstatSync(directory.fd));
  if (!after || after.dev !== directory.identity.dev || after.ino !== directory.identity.ino
    || !sameDirectoryIdentity(directory.identity, directory.path, fs)) {
    throw new Error("manifest parent identity changed during publication");
  }
}

export function quarantineManifestPublication(directory, target, expected, planSha256, fs) {
  if (!expected || !sameFileObject(expected, target, fs)) return false;
  const quarantine = boundDirectoryEntry(
    directory,
    `.pipeline-manifest-repair-quarantine-${planSha256.slice(0, 24)}-${randomBytes(8).toString("hex")}`,
    fs,
  );
  try {
    fs.renameSync(target, quarantine);
  } catch {
    return false;
  }
  if (sameFileObject(expected, quarantine, fs)) return true;
  try {
    fs.linkSync(quarantine, target);
  } catch {}
  return false;
}

function recoverProbeIdentity(fd, path, candidate, fs) {
  let descriptor = null;
  try { if (fd !== undefined) descriptor = fileIdentity(fs.fstatSync(fd)); } catch {}
  let current = null;
  try { current = fileIdentity(fs.lstatSync(path)); } catch {}
  if (descriptor && current && descriptor.dev === current.dev && descriptor.ino === current.ino) return current;
  if (candidate && current && candidate.dev === current.dev && candidate.ino === current.ino) return current;
  return null;
}

/**
 * NVA-B-ROUNDL-F4. The identity check below is NOT protection against inode
 * reuse: under reuse the identity is exactly what matches, because the freed
 * number is handed straight back to the file that replaced ours (see
 * `ownsPublishedOutput()`'s docblock for why). The delete therefore has to be
 * authorized by content -- `expectedSha256` is the digest of the bytes this
 * probe itself last wrote at this path (the empty preimage between the
 * exclusive create and the write, the probe bytes after it). Anything else at
 * this path is foreign, and this transaction's contract is explicit that a
 * leaked or foreign probe path is never silently ignored: refuse the delete and
 * surface it, rather than destroying bytes the probe never wrote.
 */
function cleanupRuntimeProbe(path, identity, expectedSha256, fs) {
  if (!fs.existsSync(path)) return;
  if (!identity || !sameIdentity(identity, path, fs)) {
    throw new Error("runtime capability probe changed identity before rollback");
  }
  if (!expectedSha256 || !ownsPublishedOutput(identity, expectedSha256, path, fs)) {
    throw new Error("runtime capability probe content is not this probe's own before rollback");
  }
  fs.unlinkSync(path);
}

function nearestExistingPhysicalParent(root, relative, fs) {
  const target = safePath(root, relative, fs);
  let parent = dirname(target);
  while (!fs.existsSync(parent)) {
    const next = dirname(parent);
    if (next === parent || (next !== root && !next.startsWith(`${root}${sep}`))) {
      throw new Error("runtime target has no safe project-local parent");
    }
    parent = next;
  }
  const info = fs.lstatSync(parent);
  if (!info.isDirectory() || info.isSymbolicLink() || fs.realpathSync(parent) !== parent) {
    throw new Error("runtime target parent is not a physical directory");
  }
  return parent;
}

export function selectedRuntimeTargetParents(root, fs) {
  return [...new Set(runtimePaths()
    .filter((relative) => relative.startsWith(".codex/"))
    .map((relative) => nearestExistingPhysicalParent(root, relative, fs)))].sort();
}

/**
 * Prove each distinct selected Codex target parent can support the migration
 * transaction. Every byte is disposable and identity-bound; cleanup controls
 * over the primary failure so a leaked/foreign path can never be ignored.
 */
export function probeSelectedRuntimeTargets(root, fs) {
  const parents = selectedRuntimeTargetParents(root, fs);
  for (const parent of parents) {
    const suffix = randomBytes(18).toString("hex");
    const source = join(parent, `.pipeline-runtime-capability-${suffix}.tmp`);
    const target = join(parent, `.pipeline-runtime-capability-${suffix}.renamed`);
    let fd;
    let identity = null;
    let createdIdentity = null;
    let primaryError = null;
    // The digest of the bytes THIS probe last wrote at its own path, advanced
    // as the transaction advances: null before the exclusive create, the empty
    // preimage once the file exists, the probe bytes once they are written.
    // `cleanupRuntimeProbe` authorizes its delete against this, never against
    // `{dev, ino}` alone (NVA-B-ROUNDL-F4).
    let probeSha256 = null;
    try {
      fd = fs.openSync(
        source,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0),
        0o600,
      );
      probeSha256 = sha256("");
      createdIdentity = fileIdentity(fs.lstatSync(source));
      const opened = fileIdentity(fs.fstatSync(fd));
      if (!createdIdentity || !opened
        || createdIdentity.dev !== opened.dev
        || createdIdentity.ino !== opened.ino) throw new Error("runtime capability probe identity is unavailable");
      identity = opened;
      fs.writeFileSync(fd, Buffer.from(RUNTIME_CAPABILITY_PROBE_BYTES, "utf8"));
      probeSha256 = sha256(RUNTIME_CAPABILITY_PROBE_BYTES);
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(source, target);
      fsyncDirectory(parent, fs);
    } catch (error) {
      primaryError = error;
    }
    identity ??= recoverProbeIdentity(fd, source, createdIdentity, fs)
      ?? recoverProbeIdentity(fd, target, createdIdentity, fs);
    const cleanupErrors = [];
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (error) { cleanupErrors.push(error); }
    }
    try { cleanupRuntimeProbe(source, identity, probeSha256, fs); } catch (error) { cleanupErrors.push(error); }
    try { cleanupRuntimeProbe(target, identity, probeSha256, fs); } catch (error) { cleanupErrors.push(error); }
    try { fsyncDirectory(parent, fs); } catch (error) { cleanupErrors.push(error); }
    if (cleanupErrors.length > 0) throw cleanupErrors[0];
    if (primaryError) throw primaryError;
  }
}

export function isHostControlLayout(root, entries, fs) {
  return (entries.length === 1 && entries[0].name === ".git" && hasCodexGitControlMount(root, {
    access: fs.accessSync,
    fsConstants: fs.constants,
    lstat: fs.lstatSync,
    readdir: fs.readdirSync,
  })) || (entries.length >= 2 && entries.length <= CODEX_HOST_CONTROL_PATHS.length
    && entries.every((entry) => CODEX_HOST_CONTROL_PATHS.includes(entry.name))
    && [".codex", ".git"].every((name) => entries.some((entry) => entry.name === name))
    && hasCodexHostControlLayout(root, {
      access: fs.accessSync,
      fsConstants: fs.constants,
      lstat: fs.lstatSync,
      readdir: fs.readdirSync,
    }));
}

function isExistingGitMetadata(entry, root, fs) {
  if (entry.name !== ".git" || entry.symlink) return false;
  const path = join(root, ".git");
  if (entry.directory) return fs.existsSync(join(path, "HEAD")) && fs.existsSync(join(path, "objects"));
  if (!entry.file) return false;
  let pointer;
  try { pointer = fs.readFileSync(path, "utf8"); } catch { return false; }
  // A linked worktree keeps a regular `.git` pointer file rather than a
  // directory. Require Git to validate that pointer before treating it as
  // preserved project metadata; malformed user bytes remain fail-closed.
  if (!/^gitdir: [^\r\n\0]+\r?\n?$/u.test(pointer)) return false;
  const probe = fs.spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: root, encoding: "utf8" });
  return isSuccessfulSpawn(probe) && String(probe.stdout ?? "").trim() === "true";
}

export function isUnbornEmptyGit(root, entries, fs) {
  if (entries.length !== 1 || entries[0].name !== ".git" || entries[0].symlink) return false;
  const gitPath = join(root, ".git");
  if (!fs.existsSync(join(gitPath, "HEAD"))) return false;
  const probe = fs.spawnSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: root, encoding: "utf8" });
  return !isSuccessfulSpawn(probe);
}

export function isAdoptableUnmanagedRoot(entries, root, fs) {
  return entries.length > 0 && entries.every((entry) => {
    if (entry.name === ".git") return isExistingGitMetadata(entry, root, fs);
    return !USER_RESERVED_PATHS.has(entry.name) && !entry.symlink;
  });
}

// A real new project often starts in a folder that is not empty: the PO's concept
// documents, a .gitignore, a first commit. That root is classified `existing-unmanaged`
// (an adoptable non-empty root), and until PF19 the portable seed then applied WITHOUT the
// greenfield architecture scaffold, so the intake route dead-ended later. The scaffold is
// planned for such a root only when a bounded, read-only walk proves the folder holds no
// code: no architecture/ entry, no AGENTS.md, no package/build manifest, no source file.
// Every uncertainty (a bound, an unreadable path, a link) resolves to the existing-project
// behaviour, and the plan says so out loud.
export const GREENFIELD_WALK_BOUNDS = Object.freeze({ maxEntries: 1000, maxDepth: 12 });

const GREENFIELD_MANIFEST_NAMES = new Set([
  "package.json", "pyproject.toml", "requirements.txt", "go.mod", "cargo.toml", "pom.xml",
  "build.gradle", "build.gradle.kts", "composer.json", "gemfile",
]);

const GREENFIELD_MANIFEST_SUFFIXES = Object.freeze([".csproj", ".sln"]);

const GREENFIELD_SOURCE_EXTENSIONS = new Set(
  "js mjs cjs ts tsx jsx py rb go rs java kt kts cs php swift c h cc cpp hpp m mm scala vue svelte sql sh ps1 dart lua".split(" "),
);

const GREENFIELD_NOT_PLANNED_EXPLANATIONS = Object.freeze({
  "existing-architecture-entry": "an architecture entry already exists at the root",
  "existing-agent-entry": "an AGENTS.md entry already exists at the root",
  "package-or-build-manifest": "it is a package or build manifest, so the project already has code",
  "source-code-file": "it is a source-code file, so the project already has code",
  "unsupported-entry-type": "it is a symbolic link or special file, which the inspection never follows",
  "walk-bound-exceeded": `the tree is larger than the bounded inspection (more than ${GREENFIELD_WALK_BOUNDS.maxEntries} entries or deeper than ${GREENFIELD_WALK_BOUNDS.maxDepth} levels)`,
  "walk-incomplete": "part of the tree could not be read",
});

/**
 * Pure. `walk` is `{ entries: [{ path, kind }], incomplete }` with `/`-separated
 * root-relative paths, `kind` one of file|directory|symlink|other, and `incomplete`
 * null|entries|depth|unreadable. Root-level collisions with the scaffold's own paths are
 * reported first, then the first manifest/source/link in walk order, so the named path is
 * deterministic.
 */
export function classifyGreenfieldWalk({ entries = [], incomplete = null } = {}) {
  const blocked = (reason, path = null) => ({ status: "not-planned", reason, path });
  const rootLevel = (lowerName) => entries.find((entry) => !entry.path.includes("/") && entry.path.toLowerCase() === lowerName);
  const architecture = rootLevel("architecture");
  if (architecture) return blocked("existing-architecture-entry", architecture.path);
  const agents = rootLevel("agents.md");
  if (agents) return blocked("existing-agent-entry", agents.path);
  for (const entry of entries) {
    if (entry.kind === "symlink" || entry.kind === "other") return blocked("unsupported-entry-type", entry.path);
    if (entry.kind !== "file") continue;
    const base = entry.path.slice(entry.path.lastIndexOf("/") + 1).toLowerCase();
    if (GREENFIELD_MANIFEST_NAMES.has(base) || GREENFIELD_MANIFEST_SUFFIXES.some((suffix) => base.endsWith(suffix))) {
      return blocked("package-or-build-manifest", entry.path);
    }
    const dot = base.lastIndexOf(".");
    if (dot > 0 && GREENFIELD_SOURCE_EXTENSIONS.has(base.slice(dot + 1))) return blocked("source-code-file", entry.path);
  }
  if (incomplete === "unreadable") return blocked("walk-incomplete");
  if (incomplete) return blocked("walk-bound-exceeded");
  return { status: "planned", reason: "greenfield-equivalent-existing-root", path: null };
}

// Read-only and bounded: sorted names, `.git` skipped, nothing followed or opened.
function observeGreenfieldWalk(root, fs) {
  const { maxEntries, maxDepth } = GREENFIELD_WALK_BOUNDS;
  const entries = [];
  let incomplete = null;
  const visit = (absolute, relative, depth) => {
    let names;
    try { names = fs.readdirSync(absolute).sort(); } catch { incomplete = "unreadable"; return; }
    if (names.length > 0 && depth > maxDepth) { incomplete = "depth"; return; }
    for (const name of names) {
      if (name === ".git") continue;
      if (entries.length >= maxEntries) { incomplete = "entries"; return; }
      const path = relative === "" ? name : `${relative}/${name}`;
      let info;
      try { info = fs.lstatSync(join(absolute, name)); } catch { incomplete = "unreadable"; return; }
      const kind = info.isSymbolicLink() ? "symlink" : info.isDirectory() ? "directory" : info.isFile() ? "file" : "other";
      entries.push({ path, kind });
      if (kind === "directory") {
        visit(join(absolute, name), path, depth + 1);
        if (incomplete) return;
      }
    }
  };
  visit(root, "", 1);
  return { entries, incomplete };
}

// The closed `greenfieldScaffold` decision of a seed plan: { status, reason, path }.
export function greenfieldScaffoldDecision(status, root, fs) {
  if (status === "fresh") return { status: "planned", reason: "fresh-root", path: null };
  if (status === "fresh-host-managed") return { status: "planned", reason: "fresh-host-managed-root", path: null };
  if (status === "existing-unmanaged") return classifyGreenfieldWalk(observeGreenfieldWalk(root, fs));
  return { status: "not-planned", reason: "root-not-seedable", path: null };
}

export function greenfieldScaffoldDiagnostics(decision) {
  const explanation = GREENFIELD_NOT_PLANNED_EXPLANATIONS[decision.reason];
  if (decision.status !== "not-planned" || explanation === undefined) return [];
  return [diagnostic(
    "$.greenfieldScaffold",
    "greenfield_scaffold_not_planned",
    `no greenfield architecture scaffold (architecture/map, AGENTS.md) will be written: ${decision.path === null ? "" : `${decision.path}: `}${explanation}`,
    "this root is treated as an existing project; if it is actually a new project, move what is named here out of the root and run plan again",
  )];
}

export function freshCalibrationBytes({ rootDir, deps: overrides = {} } = {}) {
  return `${JSON.stringify(freshCalibrationValue(rootDir, overrides), null, 2)}\n`;
}

// Computes the `permissions.allow` entries a freshly onboarded consumer needs
// to invoke the pipeline scripts onboarding itself hands the project, on
// every runner lane (Bash, PowerShell) and every path spelling the same
// absolute directory can be written with (backslash- and forward-slash-
// separated) -- backlog:
// 2026-08-28-a-consumer-project-must-allowlist-every-runner-lane-itself.md.
// The gap this closes was measured live: a consumer's settings.json covered
// exactly ONE spelling on ONE lane (a Windows backslash path, Bash only),
// so the SAME invocation nondeterministically ran or was refused depending
// on which lane and which path spelling the runner's own classifier saw --
// turning an ordinary guard refusal into a total stop with no lane left to
// retry on.
//
// `scriptsDirAbsolute` is this machine's own OS-native absolute path to the
// installed plugin's `scripts/` directory (see `SCRIPTS_DIR` above) -- never
// a project-relative path, because a marketplace install is reached from
// outside the project root. Both separator spellings are emitted whenever
// their bytes differ, including for an absolute POSIX path. The second
// spelling is primarily needed when the same installed Windows path is
// rendered by different runner lanes, but the permission seed stays
// platform-independent and deterministic. Only a separator-free input
// collapses to one spelling.
export function pipelineScriptsRunnerAllowlistEntries(scriptsDirAbsolute) {
  return registeredPipelineScriptsRunnerAllowlistEntries(scriptsDirAbsolute);
}

export function expectedPipelineScriptsRunnerAllowlistEntries() {
  return pipelineScriptsRunnerAllowlistEntries(SCRIPTS_DIR);
}

export const RUNNER_PERMISSIONS_TARGET = RUNNER_PERMISSIONS_TARGET_RELATIVE;

const LEGACY_RUNNER_PERMISSIONS_TARGET = ".claude/settings.json";

const RUNNER_PERMISSION_LANES = Object.freeze(["Bash", "PowerShell"]);

export function runnerPermissionsReadback({ root = null, runner = null, repository = null, fs = null } = {}) {
  // These runners do not consume Claude Code's project settings layer through
  // a Pipeline-owned bridge.  Their host permission prompts remain effective;
  // this readback simply must not turn a foreign settings file into a false
  // Pipeline readiness prerequisite.
  if (runner === "codex" || runner === "antigravity") {
    return {
      target: RUNNER_PERMISSIONS_TARGET,
      status: "not-applicable",
      lanes: [],
      exactEntries: [],
    };
  }
  const exactEntries = expectedPipelineScriptsRunnerAllowlistEntries();
  const base = {
    target: RUNNER_PERMISSIONS_TARGET,
    status: "not-observed",
    lanes: [...RUNNER_PERMISSION_LANES],
    exactEntries,
  };
  if (root === null || fs === null) return base;
  try {
    const target = safePath(root, RUNNER_PERMISSIONS_TARGET, fs);
    if (!fs.existsSync(target)) {
      // Compatibility is read-only: an older project may already hold the
      // complete exact runner set in committed settings.json. It remains
      // usable, but never becomes a write target again. Any missing/new cache
      // path is repaired through settings.local.json only.
      const legacyTarget = safePath(root, LEGACY_RUNNER_PERMISSIONS_TARGET, fs);
      if (fs.existsSync(legacyTarget)) {
        const legacyBytes = decodeUtf8Strict(readBoundPhysicalFile(legacyTarget, fs), "legacy runner permissions target");
        const legacyAllow = JSON.parse(legacyBytes)?.permissions?.allow;
        if (Array.isArray(legacyAllow) && exactEntries.every((entry) => legacyAllow.includes(entry))) {
          return { ...base, target: LEGACY_RUNNER_PERMISSIONS_TARGET, status: "current" };
        }
      }
      return { ...base, status: "pending-runtime-initialization" };
    }
    const bytes = decodeUtf8Strict(readBoundPhysicalFile(target, fs), "runner permissions target");
    const parsed = JSON.parse(bytes);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)
      || (Object.hasOwn(parsed, "permissions")
        && (parsed.permissions === null || typeof parsed.permissions !== "object" || Array.isArray(parsed.permissions)))
      || (parsed.permissions && Object.hasOwn(parsed.permissions, "allow") && !Array.isArray(parsed.permissions.allow))) {
      return { ...base, status: "unavailable" };
    }
    const allow = parsed.permissions?.allow;
    if (!Array.isArray(allow)) return { ...base, status: "drifted" };
    return { ...base, status: exactEntries.every((entry) => allow.includes(entry)) ? "current" : "drifted" };
  } catch {
    return { ...base, status: "unavailable" };
  }
}

export function withRunnerPermissionsReadback(result, fs) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return result;
  const runnerPermissions = runnerPermissionsReadback({
    root: result.root ?? null,
    runner: result.runner ?? null,
    repository: result.repository ?? null,
    fs,
  });
  const observed = {
    ...result,
    runnerPermissions,
  };
  // A PO-authority *decision* is deliberately transactional: its apply path
  // verifies bootstrap, session, and dispatch all reach `ready` before it
  // persists the selected authority.  Surfacing that decision while the
  // runner's own command allowlist is stale therefore creates an impossible
  // order: the decision cannot commit until the allowlist is repaired, while
  // the only observation shown to the caller offers the decision first.
  //
  // This is intentionally narrower than "all partial states".  Only the
  // neutral authority-selection branch has that ready-readback invariant;
  // every other partial lifecycle state retains its original precedence and
  // diagnostics.  The repair action remains the existing digest-bound
  // settings merge, never an inferred write or a bypass of the PO decision.
  const runnerPermissionsPrecedeAuthorityDecision = result.status === "partial"
    && Array.isArray(result.diagnostics)
    && result.diagnostics.some((entry) => entry?.code === "po_authority_decision_required");
  const optionalPreauthorization = ["drifted", "pending-runtime-initialization"].includes(runnerPermissions.status);
  if ((result.status !== "ready" && !runnerPermissionsPrecedeAuthorityDecision)
    || runnerPermissions.status === "current"
    || runnerPermissions.status === "not-applicable") return observed;
  // Optional host preauthorization never displaces a lifecycle transition.
  // Only ready results carry the offer; partial authority decisions retain
  // their own action and closed non-ready envelope unchanged.
  if (optionalPreauthorization) {
    if (result.status !== "ready") return observed;
    const plan = planSettingsAllowlistMerge({
      rootDir: result.root,
      candidateSet: "runner-permissions",
      deps: fs,
    });
    const carryforwardAction = runnerPermissionCarryforwardAction(plan, result.root);
    if (carryforwardAction !== null) {
      const nonReadyObserved = { ...observed };
      for (const key of PROJECT_ONBOARDING_READY_ONLY_RESULT_KEYS) delete nonReadyObserved[key];
      return {
        ...nonReadyObserved,
        status: "projection-drift",
        runnerPermissions: { ...runnerPermissions, installedReadback: plan.installedReadback, canonicalizedFamilies: plan.canonicalizedFamilies },
        nextAction: carryforwardAction,
        diagnostics: [lifecycleDiagnostic(
          "$.runnerPermissions",
          "runner_permissions_version_carryforward",
          "one complete prior Pipeline permission family can be replaced by this installed version's exact, read-back family",
          "execute the digest-bound action and re-inspect; incomplete or foreign families are never carried forward",
        )],
      };
    }
    return { ...observed, runnerPermissions: { ...runnerPermissions, optionalPlan: commandAction(
      [SETTINGS_ALLOWLIST_MERGE_SCRIPT, "plan-runner-permissions", "--root", result.root],
      false,
      false,
      SETTINGS_ALLOWLIST_MERGE_PLAN_SCHEMA,
      ["ready", "no-op", "unrepairable"],
    ) } };
  }
  const plan = planSettingsAllowlistMerge({
    rootDir: result.root,
    candidateSet: "runner-permissions",
    deps: fs,
  });
  const nextAction = plan.status === "ready"
    ? commandAction(
      [SETTINGS_ALLOWLIST_MERGE_SCRIPT, "apply-runner-permissions", "--root", result.root, "--plan-sha256", plan.planSha256, "--activate"],
      true,
      true,
      SETTINGS_ALLOWLIST_MERGE_APPLY_SCHEMA,
      ["ready", "no-op"],
    )
    : commandAction(
      [SETTINGS_ALLOWLIST_MERGE_SCRIPT, "plan-runner-permissions", "--root", result.root],
      false,
      false,
      "pipeline.settings-allowlist-merge-plan.v1",
      ["ready", "no-op", "unrepairable"],
    );
  // Ready-only fields describe capabilities that have been authenticated only
  // by a ready observation. Once this readback downgrades that observation to
  // projection-drift, remove them from the envelope before the ready gate
  // validates the non-ready shape; otherwise they leak across the status
  // transition and are rejected as an invalid observation instead of reaching
  // the typed PORG-NOT-READY lifecycle result.
  const nonReadyObserved = { ...observed };
  for (const key of PROJECT_ONBOARDING_READY_ONLY_RESULT_KEYS) delete nonReadyObserved[key];
  return {
    ...nonReadyObserved,
    status: "projection-drift",
    nextAction,
    diagnostics: [lifecycleDiagnostic(
      "$.runnerPermissions",
      "runner_permissions_drift",
      "the runner command-permission layer does not contain every exact Pipeline entry",
      plan.status === "ready"
        ? "apply the digest-bound settings merge and re-run lifecycle inspection"
        : "inspect the typed settings merge disposition and repair invalid project-owned settings",
    )],
  };
}

export function runnerPermissionCarryforwardAction(plan, root) {
  if (plan?.status !== "ready" || plan.autoCarryforward !== true
    || plan.installedReadback?.status !== "verified"
    || !Array.isArray(plan.canonicalizedFamilies) || plan.canonicalizedFamilies.length === 0
    || typeof plan.planSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(plan.planSha256)
    || typeof root !== "string" || root.length === 0 || plan.root !== root) return null;
  return commandAction(
    [SETTINGS_ALLOWLIST_MERGE_SCRIPT, "apply-runner-permissions", "--root", root, "--plan-sha256", plan.planSha256, "--activate"],
    true,
    false,
    SETTINGS_ALLOWLIST_MERGE_APPLY_SCHEMA,
    ["ready", "no-op"],
  );
}

export const CLEANUP_RECOVERY_DEFERRED_MESSAGE = "the session-cleanup binding is created at the next session-power-controlled invocation; a governed dispatch does not need it";

// pipeline.ready-gate-keys-derived-from-producer: {name -> builder(root, fs)}
// for every field readyLifecycleResult() above attaches ONLY to a ready
// result. PROJECT_ONBOARDING_READY_ONLY_RESULT_KEYS is Object.keys() of this
// exact map, so a field added here (the only place this ever happens) is
// reflected there automatically -- never a second hand-typed list.
export const READY_ONLY_RESULT_FIELD_BUILDERS = {
  pushApprovalMode: activePushApprovalMode,
  trustAnchorAvailability,
};

export const PROJECT_ONBOARDING_READY_ONLY_RESULT_KEYS = Object.freeze(
  Object.keys(READY_ONLY_RESULT_FIELD_BUILDERS),
);

/**
 * The LIVE value of THIS repository's own `gates.push_approval`, read
 * straight from its committed `pipeline.user.yaml` -- distinct from
 * `machinePushApprovalPreference()` above, which is only the MACHINE's
 * remembered default, not necessarily what this particular repository has
 * on record today (a human may edit it, or override the pre-fill, at any
 * point after onboarding). Surfaced on the "ready" envelope (backlog:
 * 2026-08-28-push-approval-mode-is-not-chosen-at-onboarding.md, "make the
 * active mode visible in the bootstrap confirmation") so a runner that
 * believes it switched modes has a record to be contradicted by, rather
 * than a belief nothing else in the session can check. Absent, unreadable
 * or malformed resolves to `"signature"` -- ADR-0056's own fail-closed
 * default, never a silent downgrade to the weaker mode.
 */
export function activePushApprovalMode(root, fs) {
  try {
    const path = safePath(root, SOURCE, fs);
    if (!fs.existsSync(path)) return "signature";
    const parsed = parseYaml(fs.readFileSync(path, "utf8"));
    const value = parsed?.gates?.push_approval;
    return value === "chat" || value === "signature" ? value : "signature";
  } catch {
    return "signature";
  }
}

/**
 * Named, typed surfacing of whether THIS repository's own
 * `project/critical-human-proof.json` currently carries a usable trust
 * anchor -- `"present"` or `"absent"`, never a boolean the caller has to
 * reinterpret. Closes the second half of backlog 2026-08-28-onboarding-
 * must-bootstrap-the-trust-anchor-once.md's acceptance criteria: when a
 * human declines the key-creation walkthrough (or none has run yet), the
 * absence is now a state visible at every "ready" inspection, not something
 * only discovered later as the human-override ceremony's own unexplained
 * `HGO-TRUST-ANCHOR-MISSING` circularity (human-guard-override.mjs).
 * Read-only; never writes or repairs the policy file itself -- GS-2
 * (guard-gate-strength.mjs) reserves that to the PO or the signed HGO Edit
 * ceremony, same boundary `detectExistingLocalTrustAnchor()` /
 * `repositoryAlreadyHasTrustAnchor()` above already respect.
 */
function trustAnchorAvailability(root, fs) {
  try {
    const path = safePath(root, CRITICAL_HUMAN_PROOF_POLICY_PATH, fs);
    if (!fs.existsSync(path)) return "absent";
    const parsed = JSON.parse(fs.readFileSync(path, "utf8"));
    if (parsed?.schema === CRITICAL_HUMAN_PROOF_POLICY_V3 && Array.isArray(parsed.trustAnchors) && parsed.trustAnchors.length > 0) return "present";
    if (parsed?.trustAnchor && typeof parsed.trustAnchor === "object" && typeof parsed.trustAnchor.publicKeySha256 === "string") return "present";
    return "absent";
  } catch {
    return "absent";
  }
}
