// SPDX-License-Identifier: SUL-1.0
// Guard module "runner-profile-migration-v2-support" (layer 0), split out of runner-profile-migration-v2.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { loadRuntimeProjectionV2OwnedKeys } from "./runtime-projection-v2.mjs";

export const SOURCE_FILE = "pipeline.user.yaml";

export const TXN_DIR = ".pipeline-runner-profile-migration-v2";

export const LOCK_DIR = ".pipeline-runner-profile-migration-v2.lock";

export const JOURNAL_FILE = "journal.json";

export const JOURNAL_SCHEMA = "pipeline.runner-profile-migration-journal.v2";

export const PLAN_SCHEMA = "pipeline.runner-profile-migration-plan.v2";

export const INSPECT_SCHEMA = "pipeline.runner-profile-migration-inspect.v2";

// A migration plan is reviewable public data, not an apply capability.  The
// actual staged bytes and their authority stay module-private and are bound to
// the exact object returned by planRunnerProfileMigrationV2.
export const AUTHENTICATED_PLANS = new WeakMap();

export const V0_MODELS = new Map([
  ["fable-5", { kind: "alias", value: "fable" }],
  ["opus-4.8", { kind: "alias", value: "opus" }],
  ["sonnet-5", { kind: "alias", value: "sonnet" }],
  // Historical Public templates used the native Claude aliases directly.
  // They are exact compatibility spellings, not an open alias namespace.
  ["opus", { kind: "alias", value: "opus" }],
  ["sonnet", { kind: "alias", value: "sonnet" }],
  ["haiku", { kind: "alias", value: "haiku" }],
]);

export const PROFILE_IDS = ["design", "feature", "mini"];

const PHASE_IDS = ["design_phase", "execution_phase", "advisory"];

export const V0_DUTY_MAP = { implement: "implement", mechanic: "mechanic", deep: "deep", review: "critic_normal" };

export const V1_DUTY_MAP = {
  implement: "implement",
  mechanic: "mechanic",
  deep: "deep",
  review: "critic_normal",
  codex_design: "design.design_phase",
  codex_independent_critic: "critic_normal",
  codex_implementation: "implement",
  codex_goldfish: "implement",
  codex_mechanic: "mechanic",
  codex_deep: "deep",
};

// Dot-prefixed project paths such as .claude/ are valid; dot and dot-dot
// path components themselves are not.
export const SAFE_RELATIVE = /^(?!\/)(?!.*(?:^|\/)\.\.?($|\/))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

export function same(left, right) {
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
}

export function diagnostic(path, code, message, repair) {
  return { path, code, message, repair };
}

export function result(status, source, diagnostics = [], extra = {}) {
  return { schema: PLAN_SCHEMA, status, source, diagnostics, requiresExplicitActivation: true, ...extra };
}

export function dependencySet(overrides = {}) {
  return {
    closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync,
    realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync,
    process: globalThis.process,
    ...overrides,
  };
}

export class IntentionalMigrationInterruption extends Error {
  constructor(target) {
    super(`test interruption after durable rename of ${target}`);
    this.name = "IntentionalMigrationInterruption";
    this.target = target;
  }
}

export function safeRoot(rootDir, deps) {
  if (typeof rootDir !== "string" || rootDir.length === 0) throw new Error("root must be a non-empty path");
  const requested = resolve(rootDir);
  const stat = deps.lstatSync(requested);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("root must be a real project directory");
  return deps.realpathSync(requested);
}

export function safeProjectPath(root, projectRelative) {
  if (typeof projectRelative !== "string" || !SAFE_RELATIVE.test(projectRelative) || projectRelative.split("/").includes("..")) {
    throw new Error("unsafe project-relative path");
  }
  const target = resolve(root, projectRelative);
  if (target !== root && !target.startsWith(`${root}${sep}`)) throw new Error("project path escapes selected root");
  return target;
}

/**
 * Reject a link at every existing component from the already-real root through
 * a project-relative target.  All callers repeat this immediately before a
 * read or write; Node's synchronous fs API cannot make that entirely race-free
 * without an fd-relative/O_NOFOLLOW interface, so uncertainty fails closed.
 */
export function assertNoSymlinkProjectPath(root, projectRelative, deps) {
  const target = safeProjectPath(root, projectRelative);
  let current = root;
  for (const component of projectRelative.split("/")) {
    current = join(current, component);
    let stat;
    try { stat = deps.lstatSync(current); } catch (error) {
      if (error?.code === "ENOENT") return target;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`project path contains a symbolic link: ${projectRelative}`);
    if (current !== target && !stat.isDirectory()) throw new Error(`project path has a non-directory parent: ${projectRelative}`);
  }
  return target;
}

export function declaredRuntimeTargets() {
  const manifest = loadRuntimeProjectionV2OwnedKeys();
  if (!isObject(manifest) || !Array.isArray(manifest.targets) || manifest.targets.length !== 5) {
    throw new Error("frozen I2 owned-key manifest is unavailable or does not declare exactly five runtime targets");
  }
  const paths = manifest.targets.map((target) => target?.path);
  if (paths.some((path) => typeof path !== "string" || !SAFE_RELATIVE.test(path)) || new Set(paths).size !== paths.length) {
    throw new Error("frozen I2 owned-key manifest has unsafe or duplicate runtime targets");
  }
  return paths;
}

export function preflightRuntimeBaselines(root, deps) {
  for (const projectRelative of declaredRuntimeTargets()) {
    const target = assertNoSymlinkProjectPath(root, projectRelative, deps);
    if (!deps.existsSync(target)) throw new Error(`declared runtime baseline is missing: ${projectRelative}`);
    const stat = deps.lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`declared runtime baseline is not a regular file: ${projectRelative}`);
    if (projectRelative.endsWith(".toml")) validateTomlBaseline(deps.readFileSync(target, "utf8"), projectRelative);
  }
}

/** Detect unsafe unterminated quoted scalars without normalizing unowned TOML. */
function validateTomlBaseline(bytes, projectRelative) {
  for (const rawLine of bytes.split(/\r?\n/u)) {
    let quote = null;
    for (let index = 0; index < rawLine.length; index += 1) {
      const character = rawLine[index];
      if (quote === '"' && character === "\\") {
        index += 1;
        continue;
      }
      if (quote) {
        if (character === quote) quote = null;
        continue;
      }
      if (character === "#") break;
      if (character === '"' || character === "'") quote = character;
    }
    if (quote) throw new Error(`malformed top-level TOML baseline: ${projectRelative}`);
  }
}

function sourcePath(root) {
  return safeProjectPath(root, SOURCE_FILE);
}

export function sourceInfo(root, deps) {
  const path = assertNoSymlinkProjectPath(root, SOURCE_FILE, deps);
  const stat = deps.lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("pipeline.user.yaml must be a regular project-local file");
  return { path, bytes: deps.readFileSync(path, "utf8") };
}

function fsyncFile(path, deps) {
  // Open read-write ("r+"), not read-only ("r"): a Windows file handle opened O_RDONLY has no
  // write-back to flush, so FlushFileBuffers (fsync) fails closed with EPERM even though the
  // handle is only used to sync the data this module itself just wrote. "r+" is the correct,
  // portable mode for "sync a file I own" and behaves identically to "r" for fsync on POSIX.
  const fd = deps.openSync(path, "r+");
  try { deps.fsyncSync(fd); } finally { deps.closeSync(fd); }
}

export function fsyncDirectory(path, deps) {
  const fd = deps.openSync(path, "r");
  try {
    deps.fsyncSync(fd);
  } catch (error) {
    // Windows has no directory-handle fsync semantics: opening a directory read-only and
    // syncing it fails closed with EPERM/EINVAL/etc even though the prior file rename/fsync
    // already durably committed the data. Treat directory sync as best-effort on win32 only;
    // regular-file fsync (fsyncFile above) remains hard on every platform.
    if (process.platform !== "win32" || !["EPERM", "EINVAL", "EISDIR", "EACCES", "ENOTSUP"].includes(error.code)) {
      throw error;
    }
  } finally {
    deps.closeSync(fd);
  }
}

export function writeDurable(path, bytes, deps) {
  deps.writeFileSync(path, bytes, { encoding: "utf8", mode: 0o600 });
  fsyncFile(path, deps);
}

export function removePath(path, deps) {
  if (deps.existsSync(path)) deps.rmSync(path, { recursive: true, force: true });
}

export function readJson(path, deps) {
  return JSON.parse(deps.readFileSync(path, "utf8"));
}

export function pathDigest(path, deps) {
  if (!deps.existsSync(path)) return { status: "absent", sha256: null, byteLength: 0 };
  const stat = deps.lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("target is not a regular file");
  const bytes = deps.readFileSync(path, "utf8");
  return { status: "present", sha256: sha256(bytes), byteLength: Buffer.byteLength(bytes, "utf8") };
}

function limitedString(value) {
  return typeof value === "string" && value.length > 0 && value.length < 4096;
}

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function directRoute(value, path, expectedRunner, diagnostics, { advisory = false } = {}) {
  if (!isObject(value)) {
    diagnostics.push(diagnostic(path, "invalid_direct_route", "direct route must be one complete object", "restore the accepted v0/v1 direct route shape"));
    return null;
  }
  const required = ["runner", "selector", "effort", "unavailability", "evidenceRequirement"];
  const actualKeys = Object.keys(value).sort();
  if (!same(actualKeys, [...required].sort())) {
    diagnostics.push(diagnostic(path, "invalid_direct_route", "direct route has an unsupported or missing field", "use exactly runner, selector, effort, unavailability, evidenceRequirement"));
    return null;
  }
  if (value.runner !== expectedRunner || !isObject(value.selector) || !same(Object.keys(value.selector).sort(), ["kind", "value"])) {
    diagnostics.push(diagnostic(path, "invalid_direct_route", "direct route has a wrong runner or malformed selector", "restore the accepted direct route mapping"));
    return null;
  }
  const allowedSelectors = expectedRunner === "claude"
    ? [["alias", "fable"], ["alias", "opus"], ["alias", "sonnet"], ["alias", "haiku"]]
    : [["model-id", "gpt-5.6-sol"], ["model-id", "gpt-5.6-terra"], ["model-id", "gpt-6-astra"], ["model-id", "gpt-5.6-luna"], ["alias", "terra"]];
  if (!allowedSelectors.some(([kind, selector]) => value.selector.kind === kind && value.selector.value === selector)) {
    diagnostics.push(diagnostic(`${path}.selector`, "unknown_selector", "direct route selector is not registered", "use a supported requested selector"));
    return null;
  }
  const allowedEfforts = expectedRunner === "claude"
    ? (advisory ? ["not-applicable"] : ["low", "medium", "high", "xhigh", "max"])
    : ["xhigh", "max"];
  if (!allowedEfforts.includes(value.effort) || value.unavailability !== "defer" || value.evidenceRequirement !== "dispatch-receipt") {
    diagnostics.push(diagnostic(path, "invalid_direct_route", "direct route effort, unavailability, or evidence requirement is unsupported", "restore a registered direct route"));
    return null;
  }
  return { selector: clone(value.selector), effort: value.effort };
}
