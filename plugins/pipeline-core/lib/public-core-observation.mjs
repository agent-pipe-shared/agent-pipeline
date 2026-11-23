// SPDX-License-Identifier: SUL-1.0

/** Read-only observation of one Public source checkout and one installed copy. */
import { execFileSync as nodeExecFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { TextDecoder } from "node:util";
import { observeSelectedCodexPipelinePlugin } from "./codex-host-plugin-list.mjs";
import { transformAgyRunnerAgent } from "./agy-central-snapshot.mjs";

const SCHEMA = "pipeline.public-core-observation.v1";
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const SHA256 = /^[0-9a-f]{64}$/u;
const PLUGIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;
const PLUGIN_VERSION = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,127}$/u;
const MANIFEST_KEYS = Object.freeze(["name", "description", "hooks", "author", "license", "interface"]);
const IDENTITY_FIELDS = Object.freeze(["dev", "ino", "mode", "size", "mtimeNs", "ctimeNs"]);
const MANIFEST_PATH = ".codex-plugin/plugin.json";
const UTF8 = new TextDecoder("utf-8", { fatal: true });

class ObservationError extends Error {
  constructor(code) {
    super(code);
    this.name = "PublicCoreObservationError";
    this.code = code;
  }
}

function fail(code) {
  throw new ObservationError(code);
}

function exactObject(value, keys) {
  return value !== null
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");
}

function resolveDependencies(value) {
  if (!exactObject(value, Object.keys(value ?? {}))) fail("SNT-A2-DEPENDENCY-SCHEMA");
  const keys = Object.keys(value);
  if (keys.some((key) => key !== "execFileSync" && key !== "afterOpen" && key !== "spawnSync" && key !== "resolveExecutable")) fail("SNT-A2-DEPENDENCY-SCHEMA");
  if (Object.hasOwn(value, "execFileSync") && typeof value.execFileSync !== "function") fail("SNT-A2-DEPENDENCY-SCHEMA");
  if (Object.hasOwn(value, "afterOpen") && typeof value.afterOpen !== "function") fail("SNT-A2-DEPENDENCY-SCHEMA");
  if (Object.hasOwn(value, "spawnSync") && typeof value.spawnSync !== "function") fail("SNT-A2-DEPENDENCY-SCHEMA");
  if (Object.hasOwn(value, "resolveExecutable") && typeof value.resolveExecutable !== "function") fail("SNT-A2-DEPENDENCY-SCHEMA");
  return {
    execFileSync: value.execFileSync ?? nodeExecFileSync,
    afterOpen: value.afterOpen,
    spawnSync: value.spawnSync,
    resolveExecutable: value.resolveExecutable,
  };
}

function physicalDirectory(path, code) {
  // On POSIX "\" is an ordinary filename character, never a separator, so any
  // backslash is separator-confusion-shaped input and rejected outright. On
  // native Windows "\" is the platform separator itself (every real absolute
  // path contains it), so the same literal ban would reject every legitimate
  // root; resolve(path) !== path below already enforces host-canonical form
  // (including collapsing "." / "..") without needing a POSIX-only heuristic.
  if (typeof path !== "string"
    || !isAbsolute(path)
    || path.includes("\0")
    || (process.platform !== "win32" && path.includes("\\"))
    || resolve(path) !== path) fail(code);
  let info;
  try { info = lstatSync(path, { bigint: true }); } catch { fail(code); }
  if (!info.isDirectory() || info.isSymbolicLink()) fail(code);
  try { if (realpathSync(path) !== path) fail(code); } catch (error) {
    if (error instanceof ObservationError) throw error;
    fail(code);
  }
  return { path, info };
}

function resolveSourceLayout(sourcePluginRoot) {
  const source = physicalDirectory(sourcePluginRoot, "SNT-A2-SOURCE-ROOT-UNSAFE");
  const pluginsRoot = dirname(source.path);
  const gitRoot = dirname(pluginsRoot);
  if (basename(source.path) !== "pipeline-core" || basename(pluginsRoot) !== "plugins" || gitRoot === pluginsRoot) {
    fail("SNT-A2-SOURCE-LAYOUT-INVALID");
  }
  physicalDirectory(pluginsRoot, "SNT-A2-SOURCE-ROOT-UNSAFE");
  physicalDirectory(gitRoot, "SNT-A2-SOURCE-ROOT-UNSAFE");
  return { sourcePluginRoot: source.path, gitRoot };
}

function gitLine(execFileSync, gitRoot, args, failureCode) {
  let output;
  try {
    output = execFileSync("git", args, {
      cwd: gitRoot,
      shell: false,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    fail(failureCode);
  }
  if (typeof output !== "string") fail(failureCode);
  let line = output.endsWith("\n") ? output.slice(0, -1) : output;
  if (line.endsWith("\r")) line = line.slice(0, -1);
  if (line.length === 0 || line.includes("\n") || line.includes("\r") || line.includes("\0") || line.trim() !== line) fail(failureCode);
  return line;
}

function validBranch(value) {
  return typeof value === "string"
    && value.length > 0
    && value.length <= 255
    && !value.startsWith("/")
    && !value.endsWith("/")
    && !value.endsWith(".")
    && !value.endsWith(".lock")
    && !value.includes("..")
    && !value.includes("@{")
    && !/[\\\s~^:?*[\]]/u.test(value)
    && value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function validRepository(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.username === ""
      && url.password === ""
      && url.search === ""
      && url.hash === ""
      && url.hostname.length > 0;
  } catch {
    // Git's scp-like SSH form has no URL parser representation.  Admit only
    // the credential-free `git@host:path` subset: no arbitrary user, port,
    // query, fragment, whitespace, or control characters can cross this
    // observer boundary.  The Codex self-application adapter separately
    // restricts its public authority to its reviewed origin identities.
    return /^git@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?:[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/u.test(value);
  }
}

function observeGit(gitRoot, execFileSync) {
  const top = gitLine(execFileSync, gitRoot, ["rev-parse", "--show-toplevel"], "SNT-A2-GIT-UNAVAILABLE");
  const commit = gitLine(execFileSync, gitRoot, ["rev-parse", "HEAD"], "SNT-A2-GIT-UNAVAILABLE");
  const tree = gitLine(execFileSync, gitRoot, ["rev-parse", "HEAD^{tree}"], "SNT-A2-GIT-UNAVAILABLE");
  const branch = gitLine(execFileSync, gitRoot, ["symbolic-ref", "--short", "HEAD"], "SNT-A2-GIT-DETACHED");
  const repository = gitLine(execFileSync, gitRoot, ["remote", "get-url", "origin"], "SNT-A2-GIT-ORIGIN-MISSING");
  let pluginStatus;
  try {
    pluginStatus = execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all", "--", "plugins/pipeline-core"], {
      cwd: gitRoot,
      shell: false,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    fail("SNT-A2-GIT-UNAVAILABLE");
  }
  // git rev-parse --show-toplevel always prints forward slashes, even on
  // native Windows where gitRoot is a native backslash path for the same
  // directory; normalize only the comparison, never the trusted gitRoot value.
  const topComparable = process.platform === "win32" ? top.replaceAll("/", sep) : top;
  if (topComparable !== gitRoot) fail("SNT-A2-GIT-ROOT-MISMATCH");
  if (!OID.test(commit) || !OID.test(tree)) fail("SNT-A2-GIT-OID-INVALID");
  if (!validBranch(branch)) fail("SNT-A2-GIT-BRANCH-INVALID");
  if (!validRepository(repository)) fail("SNT-A2-GIT-ORIGIN-INVALID");
  if (pluginStatus !== "") fail("SNT-A2-SOURCE-DIRTY");
  return { repository, branch, commit, tree };
}

function sameIdentity(left, right) {
  return IDENTITY_FIELDS.every((field) => left[field] === right[field]);
}

function pathInside(root, path) {
  const rel = relative(root, path);
  return rel !== "" && !rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel);
}

function physicalEntry(path, root, code, { parentCanonical = false } = {}) {
  let info;
  try { info = lstatSync(path, { bigint: true }); } catch { fail(code); }
  if (info.isSymbolicLink()) fail("SNT-A2-PLUGIN-SYMLINK");
  if (!pathInside(root, path)) fail("SNT-A2-PLUGIN-PATH-UNSAFE");
  if (!parentCanonical) {
    try {
      if (realpathSync(path) !== path) fail("SNT-A2-PLUGIN-PATH-UNSAFE");
    } catch (error) {
      if (error instanceof ObservationError) throw error;
      fail("SNT-A2-PLUGIN-PATH-UNSAFE");
    }
  }
  return info;
}

function stableFile(root, path, relativePath, afterOpen, preStat = null) {
  const pathBefore = preStat ?? physicalEntry(path, root, "SNT-A2-PLUGIN-CHANGED");
  if (!pathBefore.isFile() || pathBefore.nlink !== 1n) fail("SNT-A2-PLUGIN-NONREGULAR");
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error?.code === "ELOOP") fail("SNT-A2-PLUGIN-SYMLINK");
    fail("SNT-A2-PLUGIN-UNREADABLE");
  }
  try {
    const descriptorBefore = fstatSync(descriptor, { bigint: true });
    if (!descriptorBefore.isFile() || descriptorBefore.nlink !== 1n || !sameIdentity(pathBefore, descriptorBefore)) {
      fail("SNT-A2-PLUGIN-CHANGED");
    }
    if (afterOpen !== undefined) afterOpen({ root, relativePath });
    const bytes = readFileSync(descriptor);
    const descriptorAfter = fstatSync(descriptor, { bigint: true });
    const pathAfter = physicalEntry(path, root, "SNT-A2-PLUGIN-CHANGED", { parentCanonical: preStat !== null });
    if (!sameIdentity(descriptorBefore, descriptorAfter)
      || !sameIdentity(descriptorAfter, pathAfter)
      || descriptorAfter.size !== BigInt(bytes.length)) fail("SNT-A2-PLUGIN-CHANGED");
    return {
      path: relativePath,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      byteLength: bytes.length,
      bytes,
      identity: descriptorAfter,
    };
  } catch (error) {
    if (error instanceof ObservationError) throw error;
    fail("SNT-A2-PLUGIN-UNREADABLE");
  } finally {
    closeSync(descriptor);
  }
}

function assertDirectoryStable(path, root, expected) {
  const observed = path === root
    ? physicalDirectory(path, "SNT-A2-PLUGIN-CHANGED").info
    : physicalEntry(path, root, "SNT-A2-PLUGIN-CHANGED");
  if (!observed.isDirectory() || !sameIdentity(expected, observed)) fail("SNT-A2-PLUGIN-CHANGED");
}

function lexical(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function snapshotPluginRoot(pluginRoot, afterOpen, rootCode) {
  const { path: root, info: rootIdentity } = physicalDirectory(pluginRoot, rootCode);
  const directories = [];
  const directoryIdentities = [];
  const files = [];
  function visit(directory, parts, expectedIdentity) {
    const relativeDirectory = parts.join("/");
    if (relativeDirectory !== "") directories.push(relativeDirectory);
    directoryIdentities.push({ path: relativeDirectory, identity: expectedIdentity });
    assertDirectoryStable(directory, root, expectedIdentity);
    let names;
    try { names = readdirSync(directory).sort(lexical); } catch { fail("SNT-A2-PLUGIN-UNREADABLE"); }
    assertDirectoryStable(directory, root, expectedIdentity);
    for (const name of names) {
      if (name === "" || name === "." || name === ".." || name.includes("/") || name.includes("\\") || name.includes("\0")) {
        fail("SNT-A2-PLUGIN-PATH-UNSAFE");
      }
      const child = join(directory, name);
      const relativePath = [...parts, name].join("/");
      const info = physicalEntry(child, root, "SNT-A2-PLUGIN-CHANGED", { parentCanonical: true });
      if (info.isDirectory()) visit(child, [...parts, name], physicalEntry(child, root, "SNT-A2-PLUGIN-CHANGED"));
      else if (info.isFile()) files.push(stableFile(root, child, relativePath, afterOpen, info));
      else fail("SNT-A2-PLUGIN-NONREGULAR");
    }
    assertDirectoryStable(directory, root, expectedIdentity);
  }
  visit(root, [], rootIdentity);
  files.sort((left, right) => lexical(left.path, right.path));
  directories.sort(lexical);
  const content = files.map(({ path, sha256, byteLength }) => ({ path, sha256, byteLength }));
  const contentSha256 = createHash("sha256")
    .update(JSON.stringify(content))
    .digest("hex");
  directoryIdentities.sort((left, right) => lexical(left.path, right.path));
  return { root, rootIdentity, files, directories, directoryIdentities, content, contentSha256 };
}

/**
 * Stable, complete physical-tree snapshot primitive shared by trust-boundary
 * verifiers. It opens every file with O_NOFOLLOW, rejects non-regular and
 * multiply-linked files, and detects identity changes during traversal.
 * Callers receive bytes and captured identities; this function grants no
 * authority by itself.
 */
export function snapshotPhysicalPluginRoot(pluginRoot, { afterOpen, rootCode = "SNT-A2-INSTALLED-ROOT-UNSAFE" } = {}) {
  return snapshotPluginRoot(pluginRoot, afterOpen, rootCode);
}

const RUNNER_MANIFEST_PROFILES = Object.freeze({
  codex: Object.freeze({ path: MANIFEST_PATH, name: "pipeline-core" }),
  claude: Object.freeze({ path: ".claude-plugin/plugin.json", name: "pipeline-core" }),
  // `viewTransform`: an Antigravity install may be the generated runner view (agents/*.md model lines mapped through one closed
  // table) OR the per-user central snapshot (same transform, excluding .git/tests/fixtures/*.test.mjs, plus deterministic snapshot.json).
  // Such a copy is accepted ONLY as the exact deterministic transform of the approved source; see observe().
  antigravity: Object.freeze({
    path: "plugin.json",
    name: "agent-pipeline-core",
    normalizedName: "pipeline-core",
    viewTransform: transformAgyRunnerAgent,
    centralSnapshot: true,
  }),
});

function parseManifest(snapshot, side, hostPluginVersion, profile = RUNNER_MANIFEST_PROFILES.codex) {
  const entry = snapshot.files.find(({ path }) => path === profile.path);
  if (entry === undefined) fail(`SNT-A2-${side}-MANIFEST-MISSING`);
  let manifest;
  try { manifest = JSON.parse(UTF8.decode(entry.bytes)); } catch { fail(`SNT-A2-${side}-MANIFEST-MALFORMED`); }
  const hasDeclaredVersion = Object.hasOwn(manifest, "version");
  const validShape = profile === RUNNER_MANIFEST_PROFILES.codex
    ? exactObject(manifest, hasDeclaredVersion ? [...MANIFEST_KEYS, "version"] : MANIFEST_KEYS)
      && manifest.hooks === "./hooks/codex-hooks.json"
    : profile === RUNNER_MANIFEST_PROFILES.claude
      ? exactObject(manifest, ["name", "version", "description", "author", "license"])
      : exactObject(manifest, ["name", "version", "description"]);
  if (!validShape
    || manifest.name !== profile.name
    || !PLUGIN_NAME.test(manifest.name)
    || (profile !== RUNNER_MANIFEST_PROFILES.antigravity && manifest.license !== "SUL-1.0")
    || (hasDeclaredVersion && !PLUGIN_VERSION.test(manifest.version))
    || (!hasDeclaredVersion && hostPluginVersion === undefined)
    || (hasDeclaredVersion && hostPluginVersion !== undefined && manifest.version !== hostPluginVersion)) fail(`SNT-A2-${side}-MANIFEST-SCHEMA`);
  return {
    name: profile.normalizedName ?? manifest.name,
    version: hasDeclaredVersion ? manifest.version : hostPluginVersion,
    manifestSha256: entry.sha256,
  };
}

function sameSnapshot(source, installed) {
  if (source.directories.join("\0") !== installed.directories.join("\0")) return false;
  if (source.content.length !== installed.content.length) return false;
  return source.content.every((entry, index) => {
    const other = installed.content[index];
    return entry.path === other.path
      && entry.sha256 === other.sha256
      && entry.byteLength === other.byteLength
      && SHA256.test(entry.sha256);
  });
}

/**
 * The snapshot the source must have after `transform` (relative path, bytes -> bytes) and nothing else: same directories, same
 * files, each file's digest and length recomputed from its transformed bytes. Null when the transform refuses the source (an
 * unmapped value has no view, so there is nothing to compare an installed copy with).
 */
function transformedSnapshot(source, transform) {
  try {
    const content = source.files.map(({ path, sha256, byteLength, bytes }) => {
      const next = transform(path, bytes);
      if (next === bytes) return { path, sha256, byteLength };
      return { path, sha256: createHash("sha256").update(next).digest("hex"), byteLength: next.length };
    });
    return { directories: source.directories, content, contentSha256: createHash("sha256").update(JSON.stringify(content)).digest("hex") };
  } catch { return null; }
}

function centralSnapshotOf(source, transform) {
  try {
    const excludedDirs = new Set([".git", "tests", "fixtures"]);
    const isExcluded = (relPath) => {
      const segments = relPath.split("/");
      if (segments.some((segment) => excludedDirs.has(segment))) return true;
      return segments[segments.length - 1].endsWith(".test.mjs");
    };
    const items = [];
    for (const { path, sha256, byteLength, bytes } of source.files) {
      if (isExcluded(path)) continue;
      const next = transform(path, bytes);
      if (next === bytes) items.push({ path, sha256, byteLength });
      else items.push({ path, sha256: createHash("sha256").update(next).digest("hex"), byteLength: next.length });
    }
    items.sort((a, b) => lexical(a.path, b.path));
    const manifestBytes = Buffer.from(`${JSON.stringify({
      schema: "pipeline.agy-snapshot.v1",
      owner: "pipeline-core",
      inventory: items.map(({ path, sha256 }) => ({ path, sha256 })),
    })}\n`);
    const content = [
      ...items,
      {
        path: "snapshot.json",
        sha256: createHash("sha256").update(manifestBytes).digest("hex"),
        byteLength: manifestBytes.length,
      },
    ].sort((a, b) => lexical(a.path, b.path));
    const dirSet = new Set();
    for (const { path } of content) {
      const parts = path.split("/");
      for (let i = 1; i < parts.length; i++) dirSet.add(parts.slice(0, i).join("/"));
    }
    const directories = [...dirSet].sort(lexical);
    return {
      directories,
      content,
      contentSha256: createHash("sha256").update(JSON.stringify(content)).digest("hex"),
    };
  } catch { return null; }
}

function rejected(code) {
  return { schema: SCHEMA, status: "rejected", reasonCodes: [code] };
}

function observe(input = {}, deps = {}, hostPlugin = undefined, profile = RUNNER_MANIFEST_PROFILES.codex) {
  try {
    if (!exactObject(input, ["sourcePluginRoot", "installedPluginRoot"])) fail("SNT-A2-INPUT-SCHEMA");
    const dependencies = resolveDependencies(deps);
    if (hostPlugin !== undefined && (hostPlugin.path !== input.sourcePluginRoot || !PLUGIN_VERSION.test(hostPlugin.version))) {
      fail("SNT-A2-CODEX-HOST-MISMATCH");
    }
    const layout = resolveSourceLayout(input.sourcePluginRoot);
    physicalDirectory(input.installedPluginRoot, "SNT-A2-INSTALLED-ROOT-UNSAFE");
    const candidate = observeGit(layout.gitRoot, dependencies.execFileSync);
    const source = snapshotPluginRoot(layout.sourcePluginRoot, dependencies.afterOpen, "SNT-A2-SOURCE-ROOT-UNSAFE");
    const installed = input.installedPluginRoot === layout.sourcePluginRoot
      ? source
      : snapshotPluginRoot(input.installedPluginRoot, dependencies.afterOpen, "SNT-A2-INSTALLED-ROOT-UNSAFE");
    const sourceManifest = parseManifest(source, "SOURCE", hostPlugin?.version, profile);
    const installedManifest = parseManifest(installed, "INSTALLED", hostPlugin?.version, profile);
    if (sourceManifest.name !== installedManifest.name
      || sourceManifest.version !== installedManifest.version
      || sourceManifest.manifestSha256 !== installedManifest.manifestSha256) fail("SNT-A2-MANIFEST-MISMATCH");
    // Raw equality first (a registered copy of the source itself). Only a profile that declares a view transform gets a second,
    // equally exact comparison: against the deterministic transform of the source. It never replaces the comparison, and a copy
    // that differs from that transform in any other byte, file or directory matches neither and is a mismatch.
    const matches = (expected) => sameSnapshot(expected, installed) && expected.contentSha256 === installed.contentSha256;
    if (!matches(source)) {
      const viewOfSource = typeof profile.viewTransform === "function" ? transformedSnapshot(source, profile.viewTransform) : null;
      const snapshotOfSource = profile.centralSnapshot === true && typeof profile.viewTransform === "function"
        ? centralSnapshotOf(source, profile.viewTransform)
        : null;
      if ((viewOfSource === null || !matches(viewOfSource)) && (snapshotOfSource === null || !matches(snapshotOfSource))) {
        fail("SNT-A2-CONTENT-MISMATCH");
      }
    }
    return {
      schema: SCHEMA,
      status: "ready",
      candidate,
      plugin: {
        name: installedManifest.name,
        version: installedManifest.version,
        manifestSha256: installedManifest.manifestSha256,
        contentSha256: installed.contentSha256,
      },
    };
  } catch (error) {
    return rejected(error instanceof ObservationError ? error.code : "SNT-A2-INTERNAL-ERROR");
  }
}

/** Generic runners require a version declared by each manifest. */
export function observePublicCoreIdentity(input = {}, deps = {}) {
  return observe(input, deps);
}

/** Runner-specific local-install observation using the same physical/Git checks. */
export function observeRunnerPublicCoreIdentity(runner, input = {}, deps = {}) {
  if (!Object.hasOwn(RUNNER_MANIFEST_PROFILES, runner)) return rejected("SNT-A2-RUNNER-UNSUPPORTED");
  return observe(input, deps, undefined, RUNNER_MANIFEST_PROFILES[runner]);
}

/**
 * Codex-only path: the selected host record is observed here, never accepted
 * as caller data. Its source root must exactly match the requested source.
 */
export function observeCodexPublicCoreIdentity(input = {}, deps = {}) {
  try {
    const dependencies = resolveDependencies(deps);
    const hostPlugin = observeSelectedCodexPipelinePlugin({ spawnSync: dependencies.spawnSync, resolveExecutable: dependencies.resolveExecutable });
    if (hostPlugin === null) return rejected("SNT-A2-CODEX-HOST-UNAVAILABLE");
    return observe(input, deps, hostPlugin);
  } catch (error) {
    return rejected(error instanceof ObservationError ? error.code : "SNT-A2-INTERNAL-ERROR");
  }
}
