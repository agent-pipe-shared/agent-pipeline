// SPDX-License-Identifier: SUL-1.0
/**
 * C70 T (X2, G9): the browser capability, read once per host and shown at bootstrap, so the evidence route is chosen at design
 * time and not at Verify. Two greenfield runs met `BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE` only when the browser verifier ran.
 *
 * ONE compact, NON-GATING readback `{ schema, state, code, observedAt, hostKey, cached }` (plus one plain `notice` sentence when
 * the state is not `ready`). It never decides a status, a next action or an exit code, installs nothing and downloads nothing.
 *
 * The probe is INJECTED (`probe({ rootDir })` returns the `preflightBrowserEvidence` result shape `{ status, code }`): the one
 * production caller, `scripts/pipeline-start-preflight.mjs`, passes the existing `scripts/browser-evidence-preflight.mjs` probe,
 * so this lib file imports no script (layering) and no second probe exists.
 *
 * CACHE. The probe launches a browser, so it runs at most once per `hostKey`, a 16-hex digest of the runner, the platform, the
 * kernel class (WSL or native), the node version and the resolved Playwright package version. The observation is private state:
 * `<git-common-dir>/agent-pipeline/browser-capability/<hostKey>.json`, written only through `writePrivateFileAtomic` (the writer
 * `lib/host-skill-catalog.mjs` uses). A project with no Playwright package reports `package-missing` before any probe or write.
 * A private store that cannot be resolved or written reports `unknown` (never blocks, never launches on every bootstrap).
 * A malformed or foreign record is not trusted: it is replaced by a fresh observation.
 */
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { release as osRelease } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { assertPrivateRegularFile, ensurePrivateDirectory, writePrivateFileAtomic } from "./private-boundary.mjs";
import { resolveGitCommonDir } from "./po-key-directory.mjs";

export const BROWSER_CAPABILITY_READBACK_SCHEMA = "pipeline.browser-capability-readback.v1";
export const BROWSER_CAPABILITY_CACHE_SCHEMA = "pipeline.browser-capability-cache.v1";

const STORE_DIRECTORY = join("agent-pipeline", "browser-capability");
const PLAYWRIGHT_PACKAGES = Object.freeze(["@playwright/test", "playwright"]);
const MAX_RECORD_BYTES = 4096;
const HOST_KEY = /^[0-9a-f]{16}$/u;
const RECORD_KEYS = ["schema", "hostKey", "state", "code", "observedAt"];

/** The probe's own typed code (`preflightBrowserEvidence`, no fallback declared) to the readback state. Anything else is `unknown`. */
const STATE_OF_PROBE_CODE = Object.freeze({
  "BEP-BROWSER-E2E-READY": "ready",
  "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE": "package-missing",
  "BEP-CHROMIUM-UNAVAILABLE": "browser-missing",
  "BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE": "host-dependency-missing",
  "BEP-CHROMIUM-LAUNCH-UNAVAILABLE": "browser-launch-failed",
});
// `unknown` from a probe that ran is cached too: a persistent probe fault would otherwise launch (up to 20 s) at every bootstrap.
const CACHEABLE_STATES = Object.freeze(["ready", "browser-missing", "host-dependency-missing", "browser-launch-failed", "unknown"]);

const CAUSE = Object.freeze({
  "package-missing": "this project has no Playwright package",
  "browser-missing": "Playwright has no Chromium installed on this host",
  "host-dependency-missing": "host libraries missing for Chromium",
  "browser-launch-failed": "Chromium failed to launch on this host",
  "unknown": "the browser capability of this host could not be read",
});

const exactKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype
  && Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");

/** The version of the Playwright package node would resolve from `rootDir` (nearest `node_modules`, `@playwright/test` first), or `null`. */
function resolvePlaywrightVersion(rootDir) {
  for (let directory = resolve(rootDir); ; directory = dirname(directory)) {
    for (const name of PLAYWRIGHT_PACKAGES) {
      const manifest = join(directory, "node_modules", name, "package.json");
      if (!existsSync(manifest)) continue;
      try {
        const version = JSON.parse(readFileSync(manifest, "utf8"))?.version;
        return typeof version === "string" && version !== "" ? version.slice(0, 40) : "unversioned";
      } catch { return "unversioned"; }
    }
    if (dirname(directory) === directory) return null;
  }
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const SAFE_VERSION = /^[0-9A-Za-z.^~+-]{1,40}$/u;
const readText = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };

/** The exact version a lock file resolves for `name`, or `null` (npm JSON, pnpm importers block, yarn classic/berry block). */
function lockedVersion(rootDir, manager, name) {
  const n = escapeRegExp(name);
  if (manager === "npm") {
    const text = readText(join(rootDir, "package-lock.json")) ?? readText(join(rootDir, "npm-shrinkwrap.json"));
    try { return JSON.parse(text)?.packages?.[`node_modules/${name}`]?.version ?? null; } catch { return null; }
  }
  const text = readText(join(rootDir, manager === "pnpm" ? "pnpm-lock.yaml" : "yarn.lock"));
  if (text === null) return null;
  const match = manager === "pnpm"
    ? new RegExp(`^\\s+'?${n}'?:\\s*\\n\\s+specifier:[^\\n]*\\n\\s+version:\\s*'?([0-9][^\\s'()]*)`, "mu").exec(text)
    : new RegExp(`^"?${n}@[^\\n]*:\\n\\s+version:?\\s*"?([0-9][^\\s"]*)`, "mu").exec(text);
  return match?.[1] ?? null;
}

/**
 * The command that installs the Playwright package the project itself pins, plus the browser download step; shown, never run.
 * The package manager follows the lock file; the lock file's exact version wins over the manifest range; with no pin (or a
 * version string that is not plain version text) the unpinned command is returned and `pinned` is false.
 */
export function playwrightInstallCommand(rootDir) {
  const manager = existsSync(join(rootDir, "pnpm-lock.yaml")) ? "pnpm" : existsSync(join(rootDir, "yarn.lock")) ? "yarn" : "npm";
  let manifest = null;
  try { manifest = JSON.parse(readText(join(rootDir, "package.json"))); } catch { manifest = null; }
  let name = "@playwright/test";
  let dev = true;
  let version = null;
  for (const candidate of PLAYWRIGHT_PACKAGES) {
    for (const section of ["devDependencies", "dependencies"]) {
      const spec = manifest?.[section]?.[candidate];
      if (version === null && typeof spec === "string") { name = candidate; dev = section === "devDependencies"; version = spec; }
    }
  }
  if (version !== null) version = lockedVersion(rootDir, manager, name) ?? version;
  if (version !== null && !SAFE_VERSION.test(version)) version = null;
  if (version === null) { name = "@playwright/test"; dev = true; }
  const target = version === null ? name : `${name}@${version}`;
  const add = manager === "npm" ? `npm install${dev ? " --save-dev" : ""}` : manager === "pnpm" ? `pnpm add${dev ? " --save-dev" : ""}` : `yarn add${dev ? " --dev" : ""}`;
  const download = manager === "npm" ? "npx playwright install chromium" : manager === "pnpm" ? "pnpm exec playwright install chromium" : "yarn playwright install chromium";
  return { command: `${add} ${target} && ${download}`, pinned: version !== null };
}

const SYSTEM_BROWSER_UNAVAILABLE = Object.freeze({ available: false, kind: null, executable: null, command: null });
const WSL_SNAP_NOTE = "WSL Snap Chromium cannot run headlessly without systemd/snapd; install non-snap Linux Chrome/Chromium or Windows Chrome/Edge under /mnt/c/...";
const LINUX_SNAP_NOTE = "Linux Snap Chromium skipped because /run/user/<uid> is missing or unwritable in this sandbox; install non-snap Chrome/Chromium or run with writable XDG runtime dir";
const WSL_WINDOWS_BROWSER_CANDIDATES = Object.freeze([
  ["chrome", "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe"],
  ["chrome", "/mnt/c/Program Files (x86)/Google/Chrome/Application/chrome.exe"],
  ["edge", "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"],
  ["edge", "/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe"],
]);

function isWslHost({ env = process.env, platform = process.platform, readFileSyncFn = readFileSync, procVersion = null } = {}) {
  if (platform !== "linux") return false;
  if (typeof env?.WSL_DISTRO_NAME === "string" && env.WSL_DISTRO_NAME.trim() !== "") return true;
  if (typeof env?.WSL_INTEROP === "string" && env.WSL_INTEROP.trim() !== "") return true;
  if (typeof procVersion === "string") return /microsoft|wsl/iu.test(procVersion);
  try { return /microsoft|wsl/iu.test(String(readFileSyncFn("/proc/version", "utf8"))); } catch { return false; }
}

function isSnapChromiumBinary(candidate, { readFileSyncFn = readFileSync, realpathSyncFn = realpathSync } = {}) {
  if (typeof candidate !== "string" || candidate === "") return false;
  if (candidate.startsWith("/snap/")) return true;
  if (realpathSyncFn === realpathSync && existsSync(candidate)) {
    try {
      const resolved = realpathSyncFn(candidate);
      if (resolved.startsWith("/snap/") || resolved === "/usr/bin/snap") return true;
    } catch {}
  } else if (realpathSyncFn !== realpathSync) {
    try {
      const resolved = realpathSyncFn(candidate);
      if (typeof resolved === "string" && (resolved.startsWith("/snap/") || resolved === "/usr/bin/snap")) return true;
    } catch {}
  }
  if (/chromium/iu.test(candidate)) {
    try {
      const text = String(readFileSyncFn(candidate, "utf8")).slice(0, 4096);
      if (!text.includes("\0") && /(?:\/snap\/|\bsnap\s+run\b|\bexec\s+.*snap\b)/u.test(text)) return true;
    } catch {}
  }
  return false;
}

function isLinuxSnapRuntimeWritable({ accessSyncFn = accessSync, getuidFn = process.getuid } = {}) {
  const uid = typeof getuidFn === "function" ? getuidFn() : null;
  if (uid === null || uid === undefined || uid === "") return false;
  try {
    accessSyncFn(`/run/user/${uid}`, constants.W_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function inferBrowserKind(executable) {
  const name = basename(String(executable));
  if (/edge|msedge/iu.test(name)) return "edge";
  if (/chrome/iu.test(name)) return "chrome";
  return "chromium";
}

function systemBrowserFallbackCommand(executable, { platform = process.platform, userDataDir = "scratch/browser-profile", includeUserDataDir = false } = {}) {
  const quoted = /\s/u.test(executable) ? `"${executable}"` : executable;
  if (!includeUserDataDir || (platform === "linux" && /^\/mnt\/[a-z]\/.*\.exe$/iu.test(String(executable ?? "")))) {
    return `${quoted} --headless --disable-gpu --dump-dom <url>`;
  }
  const profileArg = /\s/u.test(userDataDir) ? `"--user-data-dir=${userDataDir}"` : `--user-data-dir=${userDataDir}`;
  return `${quoted} --headless --disable-gpu ${profileArg} --dump-dom <url>`;
}

function normalizeSystemBrowserHit(hit, { platform = process.platform, includeUserDataDir = false } = {}) {
  if (!hit || hit.available === false) return SYSTEM_BROWSER_UNAVAILABLE;
  const executable = typeof hit === "string" ? hit : hit.executable;
  if (typeof executable !== "string" || executable.trim() === "") return SYSTEM_BROWSER_UNAVAILABLE;
  const kind = typeof hit === "object" && ["chromium", "chrome", "edge"].includes(hit.kind) ? hit.kind : inferBrowserKind(executable);
  const command = typeof hit === "object" && typeof hit.command === "string" && hit.command.trim() !== ""
    ? hit.command
    : systemBrowserFallbackCommand(executable, { platform, includeUserDataDir });
  return Object.freeze({ available: true, kind, executable, command });
}

/**
 * Collect ordered installed system Chromium, Chrome, or Edge candidates for
 * headless `--dump-dom` fallback. On WSL, Snap Chromium is admitted when
 * systemd/snapd (`/run/snapd.socket` or `hasSnapd`) is active and, when
 * `checkSnapRuntimeWritable` is set, `/run/user/<uid>` is writable.
 */
export function detectSystemBrowserCandidates({
  env = process.env, platform = process.platform, existsSyncFn = existsSync, findSystemBrowserFn = null,
  readFileSyncFn = readFileSync, realpathSyncFn = realpathSync, procVersion = null, isWsl = null,
  accessSyncFn = accessSync, getuidFn = process.getuid, hasSnapd = null,
  checkSnapRuntimeWritable = false, includeUserDataDir = false,
} = {}) {
  if (typeof findSystemBrowserFn === "function") {
    try {
      const hit = normalizeSystemBrowserHit(findSystemBrowserFn(), { platform, includeUserDataDir });
      return Object.freeze({ candidates: Object.freeze(hit.available ? [hit] : []), snapSkipped: Object.freeze([]), note: null });
    } catch {
      return Object.freeze({ candidates: Object.freeze([]), snapSkipped: Object.freeze([]), note: null });
    }
  }
  const wsl = typeof isWsl === "boolean" ? isWsl : isWslHost({ env, platform, readFileSyncFn, procVersion });
  const pathDirs = String(env?.PATH ?? "").split(platform === "win32" ? ";" : ":").filter(Boolean);
  const rawCandidates = [];
  const pushFromPath = (kind, names) => {
    for (const dir of pathDirs) {
      for (const name of names) rawCandidates.push([kind, join(dir, name)]);
    }
  };
  if (platform === "win32") {
    pushFromPath("chromium", ["chromium.exe"]);
    if (env?.LOCALAPPDATA) rawCandidates.push(["chromium", join(env.LOCALAPPDATA, "Chromium", "Application", "chrome.exe")]);
    pushFromPath("chrome", ["chrome.exe"]);
    for (const base of [env?.PROGRAMFILES, env?.["PROGRAMFILES(X86)"], env?.LOCALAPPDATA].filter(Boolean)) {
      rawCandidates.push(["chrome", join(base, "Google", "Chrome", "Application", "chrome.exe")]);
    }
    pushFromPath("edge", ["msedge.exe"]);
    for (const base of [env?.["PROGRAMFILES(X86)"], env?.PROGRAMFILES].filter(Boolean)) {
      rawCandidates.push(["edge", join(base, "Microsoft", "Edge", "Application", "msedge.exe")]);
    }
  } else {
    pushFromPath("chromium", ["chromium", "chromium-browser"]);
    if (platform === "darwin") rawCandidates.push(["chromium", "/Applications/Chromium.app/Contents/MacOS/Chromium"]);
    pushFromPath("chrome", ["google-chrome", "google-chrome-stable", "chrome"]);
    if (platform === "darwin") rawCandidates.push(["chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]);
    pushFromPath("edge", ["microsoft-edge", "microsoft-edge-stable", "msedge"]);
    if (platform === "darwin") rawCandidates.push(["edge", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]);
    if (platform === "linux" && env === process.env) rawCandidates.push(["chromium", "/snap/bin/chromium"]);
    if (wsl) rawCandidates.push(...WSL_WINDOWS_BROWSER_CANDIDATES);
  }
  const defaultExists = existsSyncFn === existsSync;
  const snapdAvailable = typeof hasSnapd === "boolean" ? hasSnapd : existsSyncFn("/run/snapd.socket");
  const skipSnap = platform === "linux" && ((wsl && !snapdAvailable) || (checkSnapRuntimeWritable && !isLinuxSnapRuntimeWritable({ accessSyncFn, getuidFn })));
  const snapNote = (wsl && !snapdAvailable) ? WSL_SNAP_NOTE : LINUX_SNAP_NOTE;
  const snapSkipped = [];
  const found = [];
  const seen = new Set();
  for (const [kind, candidate] of rawCandidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      if (!existsSyncFn(candidate)) continue;
      if (defaultExists && !statSync(candidate).isFile()) continue;
      if (skipSnap && isSnapChromiumBinary(candidate, { readFileSyncFn, realpathSyncFn })) {
        if (!snapSkipped.includes(candidate)) snapSkipped.push(candidate);
        continue;
      }
      found.push(Object.freeze({
        available: true,
        kind,
        executable: candidate,
        command: systemBrowserFallbackCommand(candidate, { platform, includeUserDataDir }),
      }));
    } catch { /* ignore unreadable candidate */ }
  }
  return Object.freeze({
    candidates: Object.freeze(found),
    snapSkipped: Object.freeze(snapSkipped),
    note: snapSkipped.length > 0 ? snapNote : null,
  });
}

/**
 * Detect an installed system Chromium, Chrome, or Edge binary as a lightweight
 * headless `--dump-dom` fallback when Playwright is absent. Read-only, never launches.
 */
export function detectSystemBrowser(deps = {}) {
  const { candidates, snapSkipped, note } = detectSystemBrowserCandidates(deps);
  if (candidates.length > 0) {
    return Object.freeze({
      ...candidates[0],
      ...(snapSkipped.length > 0 ? { snapSkipped, note } : {}),
    });
  }
  if (snapSkipped.length > 0) {
    return Object.freeze({ ...SYSTEM_BROWSER_UNAVAILABLE, snapSkipped, note });
  }
  return SYSTEM_BROWSER_UNAVAILABLE;
}

const hostKeyOf = (parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);

/** One plain sentence for a state that is not ready: the cause, and the existing design-time declaration route. */
function noticeFor(state, install = null, systemBrowserFallback = null) {
  const hasSys = systemBrowserFallback?.available === true;
  const route = hasSys
    ? `No Playwright (${CAUSE[state] ?? CAUSE.unknown}); ${systemBrowserFallback.kind} --system-browser-smoke; fallback now, not at Verify: verifyImpact (browser-smoke), browser-evidence-preflight.mjs (--required-evidence/--fallback-evidence)`
    : `No browser (${CAUSE[state] ?? CAUSE.unknown}); declare fallback now, not at Verify: verifyImpact (browser-smoke), browser-evidence-preflight.mjs (--required-evidence/--fallback-evidence)`;
  if (install === null) return `${route}.`;
  return `${route}, or install via ${install.command} (${install.pinned ? "pinned" : "this project pins no Playwright version"}; shown, never run).`;
}

function shaped({ state, code, observedAt, hostKey, cached, install = null, systemBrowserFallback = null }) {
  const compactFallback = state !== "ready" && systemBrowserFallback !== null
    ? (systemBrowserFallback.available === true
      ? { available: true, kind: systemBrowserFallback.kind, executable: systemBrowserFallback.executable, command: systemBrowserFallback.command }
      : { available: false, kind: null, executable: null, command: null })
    : null;
  return {
    schema: BROWSER_CAPABILITY_READBACK_SCHEMA, state, code, observedAt, hostKey, cached,
    ...(state === "ready" ? {} : { notice: noticeFor(state, install, compactFallback) }),
    ...(install === null ? {} : { installCommand: install.command }),
    ...(compactFallback !== null ? { systemBrowserFallback: compactFallback } : {}),
  };
}

/** The cached record for `hostKey`, or `null` when absent or not trustworthy (replaced by the next observation). */
function readCached(path, hostKey) {
  if (!existsSync(path)) return null;
  try {
    const info = assertPrivateRegularFile(path, "browser capability record");
    if (info.size < 1 || info.size > MAX_RECORD_BYTES) return null;
    const record = JSON.parse(readFileSync(path, "utf8"));
    if (!exactKeys(record, RECORD_KEYS) || record.schema !== BROWSER_CAPABILITY_CACHE_SCHEMA || record.hostKey !== hostKey
      || !CACHEABLE_STATES.includes(record.state) || typeof record.code !== "string" || record.code === "" || record.code.length > 64
      || typeof record.observedAt !== "string" || record.observedAt === "" || record.observedAt.length > 40) return null;
    return record;
  } catch { return null; }
}

/**
 * Observe the browser capability of this host for the project at `rootDir`. Never throws; any fault reads `unknown`.
 * `probe`, `now`, `platform`, `release`, `nodeVersion` and `dependencies.gitCommonDirFn` are injectable for tests.
 */
export function observeBrowserCapability({
  rootDir, runner, probe, now = () => new Date().toISOString(), platform = process.platform, release = osRelease(),
  nodeVersion = process.version, dependencies = {},
} = {}) {
  let hostKey = "0000000000000000";
  const unknown = (code) => shaped({ state: "unknown", code, observedAt: now(), hostKey, cached: false });
  const systemFallback = () => (dependencies?.probeSystemBrowser === false
    ? SYSTEM_BROWSER_UNAVAILABLE
    : detectSystemBrowser({
      env: dependencies?.env,
      platform,
      existsSyncFn: dependencies?.existsSyncFn,
      findSystemBrowserFn: dependencies?.findSystemBrowserFn,
      readFileSyncFn: dependencies?.readFileSyncFn,
      realpathSyncFn: dependencies?.realpathSyncFn,
      procVersion: dependencies?.procVersion ?? (/microsoft|wsl/iu.test(String(release)) ? String(release) : null),
      isWsl: dependencies?.isWsl,
    }));
  try {
    if (typeof rootDir !== "string" || !isAbsolute(rootDir)) return unknown("BCR-ROOT");
    const playwright = resolvePlaywrightVersion(rootDir);
    const kernelClass = /microsoft/iu.test(String(release)) ? "wsl" : "native";
    hostKey = hostKeyOf([String(runner), String(platform), kernelClass, String(nodeVersion), playwright ?? "none"]);
    if (playwright === null) {
      return shaped({
        state: "package-missing", code: "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE", observedAt: now(), hostKey, cached: false,
        install: playwrightInstallCommand(resolve(rootDir)), systemBrowserFallback: systemFallback(),
      });
    }
    let common = null;
    try { common = resolveGitCommonDir(rootDir, dependencies); } catch { common = null; }
    if (typeof common !== "string" || common === "") return unknown("BCR-NO-PRIVATE-STORE");
    const path = join(common, STORE_DIRECTORY, `${hostKey}.json`);
    const cached = readCached(path, hostKey);
    if (cached !== null) {
      return shaped({
        state: cached.state, code: cached.code, observedAt: cached.observedAt, hostKey, cached: true,
        ...(cached.state === "ready" ? {} : { systemBrowserFallback: systemFallback() }),
      });
    }
    if (typeof probe !== "function") return unknown("BCR-NO-PROBE");
    // The store must be writable BEFORE the browser launches: a result that cannot be kept would launch again at every bootstrap.
    try { ensurePrivateDirectory(dirname(path)); } catch { return unknown("BCR-CACHE-WRITE-FAILED"); }
    const observed = probe({ rootDir });
    const code = typeof observed?.code === "string" && observed.code !== "" ? observed.code.slice(0, 64) : "BCR-PROBE-UNRECOGNISED";
    const state = STATE_OF_PROBE_CODE[code] ?? "unknown";
    const observedAt = now();
    try {
      writePrivateFileAtomic(path, `${JSON.stringify({ schema: BROWSER_CAPABILITY_CACHE_SCHEMA, hostKey, state, code, observedAt })}\n`);
    } catch { return shaped({ state: "unknown", code: "BCR-CACHE-WRITE-FAILED", observedAt, hostKey, cached: false }); }
    return shaped({
      state, code, observedAt, hostKey, cached: false,
      ...(state === "ready" ? {} : { systemBrowserFallback: systemFallback() }),
    });
  } catch { return unknown("BCR-READBACK-FAILED"); }
}
