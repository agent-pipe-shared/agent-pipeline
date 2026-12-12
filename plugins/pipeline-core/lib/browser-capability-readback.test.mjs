// SPDX-License-Identifier: SUL-1.0
// C70 T (X2, G9; AC-264 closest accepted criterion): the browser capability is read once per host and shown at bootstrap.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const mod = await import("./browser-capability-readback.mjs").catch(() => ({}));

const PROBE_CODES = Object.freeze({
  "ready": "BEP-BROWSER-E2E-READY",
  "package-missing": "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE",
  "browser-missing": "BEP-CHROMIUM-UNAVAILABLE",
  "host-dependency-missing": "BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE",
  "browser-launch-failed": "BEP-CHROMIUM-LAUNCH-UNAVAILABLE",
});

function fixture(t, { playwright = "1.50.1" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "bcr-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const rootDir = join(base, "project");
  const common = join(base, "common");
  mkdirSync(rootDir, { recursive: true });
  mkdirSync(common, { recursive: true });
  if (playwright !== null) {
    mkdirSync(join(rootDir, "node_modules", "playwright"), { recursive: true });
    writeFileSync(join(rootDir, "node_modules", "playwright", "package.json"), JSON.stringify({ name: "playwright", version: playwright }));
  }
  const calls = [];
  const probeFor = (state) => (args) => {
    calls.push(args);
    return { status: state === "ready" ? "ready" : "unavailable", code: PROBE_CODES[state] ?? "BEP-BROWSER-PROBE-FAILED" };
  };
  const options = (state, extra = {}) => ({
    rootDir, runner: "claude", platform: "linux", release: "6.1.0-generic", nodeVersion: "v22.1.0",
    probe: probeFor(state), now: () => "2026-11-29T10:00:00.000Z", dependencies: { gitCommonDirFn: () => common },
    ...extra,
  });
  return { base, rootDir, common, calls, options };
}

const recordDir = (common) => join(common, "agent-pipeline", "browser-capability");

test("T-1 the readback module exists and exports the observer", () => {
  assert.equal(typeof mod.observeBrowserCapability, "function");
});

test("T-2 a host-dependency-missing probe is read once, shown with its cause and a design-time declaration sentence, and stored privately", (t) => {
  assert.equal(typeof mod.observeBrowserCapability, "function");
  const f = fixture(t);
  const first = mod.observeBrowserCapability(f.options("host-dependency-missing"));
  assert.equal(first.schema, mod.BROWSER_CAPABILITY_READBACK_SCHEMA);
  assert.equal(first.state, "host-dependency-missing");
  assert.equal(first.code, "BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE");
  assert.equal(first.cached, false);
  assert.equal(first.observedAt, "2026-11-29T10:00:00.000Z");
  assert.match(first.hostKey, /^[0-9a-f]{16}$/u);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].rootDir, f.rootDir, "the probe sees the project root");
  assert.equal(typeof first.notice, "string");
  assert.match(first.notice, /host libraries/u, "the notice names the cause");
  assert.match(first.notice, /now, not at Verify/u, "the notice says to declare the route in the design, now");
  assert.match(first.notice, /--required-evidence/u);
  assert.match(first.notice, /--fallback-evidence/u);
  assert.match(first.notice, /browser-smoke/u);
  assert.match(first.notice, /verifyImpact/u, "the existing declaration route is named");
  assert.equal(first.notice.split(/(?<=[.!?])\s/u).length, 1, "one plain sentence");
  assert.deepEqual(readdirSync(recordDir(f.common)), [`${first.hostKey}.json`]);
});

test("T-3 a second run with the same hostKey reads the cache and never calls the probe again", (t) => {
  assert.equal(typeof mod.observeBrowserCapability, "function");
  const f = fixture(t);
  const first = mod.observeBrowserCapability(f.options("host-dependency-missing"));
  const second = mod.observeBrowserCapability(f.options("ready", { now: () => "2026-11-29T11:00:00.000Z" }));
  assert.equal(f.calls.length, 1, "the probe was called exactly once");
  assert.equal(second.cached, true);
  assert.equal(second.state, "host-dependency-missing", "the cached observation, not a new one");
  assert.equal(second.observedAt, first.observedAt, "observedAt is the time of the one real observation");
  assert.equal(second.hostKey, first.hostKey);
  assert.match(second.notice, /now, not at Verify/u);
});

test("T-4 a ready probe is stored and shown compact, with no notice", (t) => {
  assert.equal(typeof mod.observeBrowserCapability, "function");
  const f = fixture(t);
  const first = mod.observeBrowserCapability(f.options("ready"));
  assert.deepEqual(Object.keys(first).sort(), ["cached", "code", "hostKey", "observedAt", "schema", "state"]);
  assert.equal(first.state, "ready");
  const second = mod.observeBrowserCapability(f.options("browser-missing"));
  assert.equal(f.calls.length, 1);
  assert.deepEqual([second.state, second.cached, Object.hasOwn(second, "notice")], ["ready", true, false]);
});

test("T-5 each non-ready probe code maps to its own state, and an unrecognised probe result is unknown", (t) => {
  assert.equal(typeof mod.observeBrowserCapability, "function");
  for (const state of ["browser-missing", "host-dependency-missing", "browser-launch-failed"]) {
    const f = fixture(t);
    const result = mod.observeBrowserCapability(f.options(state));
    assert.equal(result.state, state);
    assert.equal(result.code, PROBE_CODES[state]);
    assert.equal(typeof result.notice, "string");
  }
  const f = fixture(t);
  const odd = mod.observeBrowserCapability(f.options("probe-error"));
  assert.equal(odd.state, "unknown");
  assert.equal(odd.code, "BEP-BROWSER-PROBE-FAILED");
  assert.equal(odd.cached, false);
  // The probe ran, so "at most once per hostKey" holds for its fault too: a persistent fault must not launch (up to 20 s) at every bootstrap.
  const again = mod.observeBrowserCapability(f.options("ready"));
  assert.deepEqual([again.state, again.cached, f.calls.length], ["unknown", true, 1]);
});

test("T-6 a project with no Playwright package reports package-missing without a launch and without a write", (t) => {
  assert.equal(typeof mod.observeBrowserCapability, "function");
  const f = fixture(t, { playwright: null });
  const result = mod.observeBrowserCapability(f.options("ready"));
  assert.equal(result.state, "package-missing");
  assert.equal(result.code, "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE");
  assert.equal(f.calls.length, 0, "no probe, so no launch");
  assert.equal(existsSync(recordDir(f.common)), false, "nothing is written");
  assert.match(result.notice, /now, not at Verify/u);
});

test("T-7 the hostKey follows the runner, platform, kernel class, node version and Playwright version", (t) => {
  assert.equal(typeof mod.observeBrowserCapability, "function");
  const f = fixture(t);
  const keyOf = (extra) => mod.observeBrowserCapability(f.options("ready", extra)).hostKey;
  const base = keyOf({});
  assert.equal(keyOf({}), base, "stable for the same host");
  const variants = [
    { runner: "codex" }, { platform: "win32" }, { release: "5.15.153.1-microsoft-standard-WSL2" }, { nodeVersion: "v24.0.0" },
  ];
  const keys = new Set([base, ...variants.map(keyOf)]);
  assert.equal(keys.size, variants.length + 1, "every input moves the key");
  const g = fixture(t, { playwright: "1.51.0" });
  assert.notEqual(mod.observeBrowserCapability(g.options("ready")).hostKey, base, "the resolved Playwright version moves the key");
});

test("T-8 a changed hostKey probes again; the old record stays", (t) => {
  assert.equal(typeof mod.observeBrowserCapability, "function");
  const f = fixture(t);
  mod.observeBrowserCapability(f.options("browser-missing"));
  const other = mod.observeBrowserCapability(f.options("ready", { nodeVersion: "v24.0.0" }));
  assert.equal(f.calls.length, 2);
  assert.equal(other.state, "ready");
  assert.equal(readdirSync(recordDir(f.common)).length, 2);
});

test("T-9 a cache that cannot be written reports unknown and never throws; an unresolvable private store reports unknown without a launch", (t) => {
  assert.equal(typeof mod.observeBrowserCapability, "function");
  const f = fixture(t);
  writeFileSync(join(f.common, "agent-pipeline"), "a file where the private directory must go");
  const writeFail = mod.observeBrowserCapability(f.options("host-dependency-missing"));
  assert.equal(writeFail.state, "unknown");
  assert.equal(writeFail.code, "BCR-CACHE-WRITE-FAILED");
  assert.equal(writeFail.cached, false);
  assert.equal(typeof writeFail.notice, "string");
  assert.equal(f.calls.length, 0, "a result that cannot be kept is never launched for: the store is checked before the probe");
  mod.observeBrowserCapability(f.options("host-dependency-missing"));
  assert.equal(f.calls.length, 0, "and the next bootstrap does not launch either");
  const g = fixture(t);
  const noStore = mod.observeBrowserCapability(g.options("ready", { dependencies: { gitCommonDirFn: () => null } }));
  assert.equal(noStore.state, "unknown");
  assert.equal(noStore.code, "BCR-NO-PRIVATE-STORE");
  assert.equal(g.calls.length, 0, "without a store nothing is launched on every bootstrap");
  const h = fixture(t);
  const throwing = mod.observeBrowserCapability(h.options("ready", { dependencies: { gitCommonDirFn: () => { throw new Error("boom"); } } }));
  assert.equal(throwing.state, "unknown");
});

test("T-10 a throwing probe is unknown, and a malformed or foreign cache record is replaced by a fresh observation", (t) => {
  assert.equal(typeof mod.observeBrowserCapability, "function");
  const f = fixture(t);
  const thrown = mod.observeBrowserCapability(f.options("ready", { probe: () => { throw new Error("spawn EPERM"); } }));
  assert.deepEqual([thrown.state, thrown.cached], ["unknown", false]);
  const first = mod.observeBrowserCapability(f.options("ready"));
  const path = join(recordDir(f.common), `${first.hostKey}.json`);
  const record = JSON.parse(readFileSync(path, "utf8"));
  assert.deepEqual(Object.keys(record).sort(), ["code", "hostKey", "observedAt", "schema", "state"]);
  writeFileSync(path, "{ not json", { mode: 0o600 });
  const healed = mod.observeBrowserCapability(f.options("browser-missing"));
  assert.equal(healed.state, "browser-missing", "the malformed record is not trusted");
  assert.equal(healed.cached, false);
  assert.equal(mod.observeBrowserCapability(f.options("ready")).cached, true, "and the replacement is cached again");
  writeFileSync(path, JSON.stringify({ ...record, hostKey: "0000000000000000" }), { mode: 0o600 });
  assert.equal(mod.observeBrowserCapability(f.options("host-dependency-missing")).state, "host-dependency-missing", "a record naming another hostKey is not trusted");
});

// C71 M (W-T7, AC-264 closest accepted criterion): a missing Playwright package names the exact install command of the pinned version.
function pinnedProject(t, { manifest, files = {} }) {
  const f = fixture(t, { playwright: null });
  writeFileSync(join(f.rootDir, "package.json"), JSON.stringify(manifest));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(f.rootDir, name), body);
  return f;
}

test("T-11 package-missing with a pin and an npm lock file names the exact locked version, the browser download and never launches", (t) => {
  const f = pinnedProject(t, {
    manifest: { devDependencies: { "@playwright/test": "^1.50.0" } },
    files: { "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/@playwright/test": { version: "1.50.1" } } }) },
  });
  const r = mod.observeBrowserCapability(f.options("ready"));
  assert.equal(r.state, "package-missing");
  assert.equal(r.installCommand, "npm install --save-dev @playwright/test@1.50.1 && npx playwright install chromium");
  assert.ok(r.notice.includes(r.installCommand), "the refusal message prints the command");
  assert.equal(f.calls.length, 0);
});

test("T-12 the package manager follows the lock file: pnpm and yarn", (t) => {
  const pnpm = pinnedProject(t, { manifest: { dependencies: { playwright: "1.49.0" } }, files: { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" } });
  assert.equal(mod.observeBrowserCapability(pnpm.options("ready")).installCommand, "pnpm add playwright@1.49.0 && pnpm exec playwright install chromium");
  const yarn = pinnedProject(t, {
    manifest: { devDependencies: { "@playwright/test": "^1.48.0" } },
    files: { "yarn.lock": '"@playwright/test@^1.48.0":\n  version "1.48.2"\n  resolved "x"\n' },
  });
  assert.equal(mod.observeBrowserCapability(yarn.options("ready")).installCommand, "yarn add --dev @playwright/test@1.48.2 && yarn playwright install chromium");
});

test("T-13 no lock version uses the manifest pin; no pin names the unpinned command and says so", (t) => {
  const f = pinnedProject(t, { manifest: { devDependencies: { "@playwright/test": "1.47.0" } } });
  assert.equal(mod.observeBrowserCapability(f.options("ready")).installCommand, "npm install --save-dev @playwright/test@1.47.0 && npx playwright install chromium");
  const none = pinnedProject(t, { manifest: { name: "x" } });
  const r = mod.observeBrowserCapability(none.options("ready"));
  assert.equal(r.installCommand, "npm install --save-dev @playwright/test && npx playwright install chromium");
  assert.match(r.notice, /pins no Playwright version/u);
  const bare = fixture(t, { playwright: null });
  assert.equal(mod.observeBrowserCapability(bare.options("ready")).installCommand, "npm install --save-dev @playwright/test && npx playwright install chromium", "no manifest at all is also unpinned");
});

test("T-14 a malformed manifest or a hostile version string yields the unpinned command, and other states carry no install command", (t) => {
  const bad = fixture(t, { playwright: null });
  writeFileSync(join(bad.rootDir, "package.json"), "{ nope");
  assert.equal(mod.observeBrowserCapability(bad.options("ready")).installCommand, "npm install --save-dev @playwright/test && npx playwright install chromium");
  const evil = pinnedProject(t, { manifest: { devDependencies: { "@playwright/test": "1.0.0; rm -rf /" } } });
  assert.equal(mod.observeBrowserCapability(evil.options("ready")).installCommand, "npm install --save-dev @playwright/test && npx playwright install chromium");
  const installed = fixture(t);
  assert.equal("installCommand" in mod.observeBrowserCapability(installed.options("browser-missing")), false);
});

test("C91-6a observeBrowserCapability and detectSystemBrowser surface systemBrowserFallback when Playwright is absent without launching", (t) => {
  assert.equal(typeof mod.detectSystemBrowser, "function");
  const missing = mod.detectSystemBrowser({ env: { PATH: "" }, platform: "linux", existsSyncFn: () => false });
  assert.deepEqual(missing, { available: false, kind: null, executable: null, command: null });

  const edge = mod.detectSystemBrowser({
    env: { PATH: "/opt/bin" },
    platform: "linux",
    existsSyncFn: (candidate) => candidate === "/opt/bin/microsoft-edge",
  });
  assert.equal(edge.available, true);
  assert.equal(edge.kind, "edge");
  assert.equal(edge.executable, "/opt/bin/microsoft-edge");
  assert.match(edge.command, /--headless.*--dump-dom/u);

  const f = fixture(t, { playwright: null });
  const withSys = mod.observeBrowserCapability(f.options("ready", {
    dependencies: {
      gitCommonDirFn: () => f.common,
      findSystemBrowserFn: () => ({ kind: "chromium", executable: "/usr/bin/chromium" }),
    },
  }));
  assert.equal(withSys.state, "package-missing");
  assert.equal(withSys.code, "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE");
  assert.equal(withSys.systemBrowserFallback.available, true);
  assert.equal(withSys.systemBrowserFallback.kind, "chromium");
  assert.equal(withSys.systemBrowserFallback.executable, "/usr/bin/chromium");
  assert.match(withSys.systemBrowserFallback.command, /--headless.*--dump-dom/u);
  assert.equal(f.calls.length, 0);

  const disabled = mod.observeBrowserCapability(f.options("ready", {
    dependencies: { gitCommonDirFn: () => f.common, probeSystemBrowser: false },
  }));
  assert.equal(disabled.code, "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE");
  assert.equal(disabled.systemBrowserFallback.available, false);
  assert.equal(disabled.systemBrowserFallback.kind, null);
  assert.equal(disabled.systemBrowserFallback.executable, null);
});

test("C93-W2-4 (GAP-4): under WSL, detectSystemBrowser excludes Snap Chromium paths and falls back to /mnt/c Chrome/Edge without breaking non-WSL hosts", (t) => {
  const snapOnly = mod.detectSystemBrowser({
    env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/usr/bin:/snap/bin" },
    platform: "linux",
    existsSyncFn: (candidate) => candidate === "/usr/bin/chromium-browser" || candidate === "/snap/bin/chromium",
    readFileSyncFn: (candidate) => (candidate === "/usr/bin/chromium-browser" ? "#!/bin/sh\nexec /snap/bin/chromium \"$@\"\n" : ""),
  });
  assert.equal(snapOnly.available, false);
  assert.equal(snapOnly.executable, null);
  assert.equal(snapOnly.command, null);
  assert.ok(Array.isArray(snapOnly.snapSkipped) && snapOnly.snapSkipped.includes("/usr/bin/chromium-browser"));
  assert.match(snapOnly.note ?? "", /WSL.*Snap.*systemd|snapd/iu);

  const realpathSnap = mod.detectSystemBrowser({
    env: { WSL_INTEROP: "/run/WSL/1_interop", PATH: "/usr/bin" },
    platform: "linux",
    existsSyncFn: (candidate) => candidate === "/usr/bin/chromium",
    realpathSyncFn: (candidate) => (candidate === "/usr/bin/chromium" ? "/snap/chromium/1234/usr/lib/chromium/chrome" : candidate),
  });
  assert.equal(realpathSnap.available, false);
  assert.ok(Array.isArray(realpathSnap.snapSkipped) && realpathSnap.snapSkipped.includes("/usr/bin/chromium"));

  const winChrome = mod.detectSystemBrowser({
    env: { PATH: "/usr/bin:/snap/bin" },
    platform: "linux",
    procVersion: "Linux version 5.15.153.1-microsoft-standard-WSL2",
    existsSyncFn: (candidate) =>
      candidate === "/usr/bin/chromium-browser"
      || candidate === "/snap/bin/chromium"
      || candidate === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    readFileSyncFn: (candidate) => (candidate === "/usr/bin/chromium-browser" ? "#!/bin/sh\nexec snap run chromium \"$@\"\n" : ""),
  });
  assert.equal(winChrome.available, true);
  assert.equal(winChrome.kind, "chrome");
  assert.equal(winChrome.executable, "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe");
  assert.equal(winChrome.command, '"/mnt/c/Program Files/Google/Chrome/Application/chrome.exe" --headless --disable-gpu --dump-dom <url>');
  assert.ok(Array.isArray(winChrome.snapSkipped) && winChrome.snapSkipped.includes("/usr/bin/chromium-browser"));
  assert.match(winChrome.note ?? "", /WSL.*Snap/iu);

  const winEdge = mod.detectSystemBrowser({
    env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/snap/bin" },
    platform: "linux",
    existsSyncFn: (candidate) =>
      candidate === "/snap/bin/chromium"
      || candidate === "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  });
  assert.equal(winEdge.available, true);
  assert.equal(winEdge.kind, "edge");
  assert.equal(winEdge.executable, "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe");

  const nonWslLinux = mod.detectSystemBrowser({
    env: { PATH: "/usr/bin" },
    platform: "linux",
    isWsl: false,
    existsSyncFn: (candidate) =>
      candidate === "/usr/bin/chromium-browser"
      || candidate === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    readFileSyncFn: (candidate) => (candidate === "/usr/bin/chromium-browser" ? "#!/bin/sh\nexec /snap/bin/chromium \"$@\"\n" : ""),
  });
  assert.equal(nonWslLinux.available, true);
  assert.equal(nonWslLinux.kind, "chromium");
  assert.equal(nonWslLinux.executable, "/usr/bin/chromium-browser");

  const f = fixture(t, { playwright: null });
  const wslReadback = mod.observeBrowserCapability(f.options("ready", {
    release: "5.15.153.1-microsoft-standard-WSL2",
    dependencies: {
      gitCommonDirFn: () => f.common,
      env: { PATH: "/usr/bin:/snap/bin" },
      existsSyncFn: (candidate) =>
        candidate === "/snap/bin/chromium"
        || candidate === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    },
  }));
  assert.equal(wslReadback.state, "package-missing");
  assert.equal(wslReadback.systemBrowserFallback.available, true);
  assert.equal(wslReadback.systemBrowserFallback.kind, "chrome");
  assert.equal(wslReadback.systemBrowserFallback.executable, "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe");
});

test("C101-G: shaped() strips snapSkipped and note from browserCapability.systemBrowserFallback on WSL so bootstrap line stays under 700 bytes while detectSystemBrowser keeps them", (t) => {
  const snapAndChrome = {
    env: { PATH: "/usr/bin:/snap/bin" },
    existsSyncFn: (candidate) =>
      candidate === "/snap/bin/chromium"
      || candidate === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
  };
  const detected = mod.detectSystemBrowser({
    platform: "linux",
    procVersion: "Linux version 5.15.153.1-microsoft-standard-WSL2",
    ...snapAndChrome,
  });
  assert.ok(Array.isArray(detected.snapSkipped) && detected.snapSkipped.includes("/snap/bin/chromium"));
  assert.equal(typeof detected.note, "string");

  const f = fixture(t);
  const first = mod.observeBrowserCapability(f.options("host-dependency-missing", {
    release: "5.15.153.1-microsoft-standard-WSL2",
    dependencies: { gitCommonDirFn: () => f.common, ...snapAndChrome },
  }));
  const second = mod.observeBrowserCapability(f.options("host-dependency-missing", {
    release: "5.15.153.1-microsoft-standard-WSL2",
    dependencies: { gitCommonDirFn: () => f.common, ...snapAndChrome },
  }));
  assert.equal(second.cached, true);
  assert.equal(second.systemBrowserFallback.available, true);
  assert.equal(second.systemBrowserFallback.kind, "chrome");
  assert.equal(second.systemBrowserFallback.executable, "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe");
  assert.equal(Object.hasOwn(second.systemBrowserFallback, "snapSkipped"), false);
  assert.equal(Object.hasOwn(second.systemBrowserFallback, "note"), false);
  assert.ok(Buffer.byteLength(JSON.stringify(second)) < 700, `expected < 700 bytes, got ${Buffer.byteLength(JSON.stringify(second))}`);

  const fSnapOnly = fixture(t);
  const snapOnly = mod.observeBrowserCapability(fSnapOnly.options("host-dependency-missing", {
    release: "5.15.153.1-microsoft-standard-WSL2",
    dependencies: {
      gitCommonDirFn: () => fSnapOnly.common,
      env: { PATH: "/snap/bin" },
      existsSyncFn: (candidate) => candidate === "/snap/bin/chromium",
    },
  }));
  assert.equal(snapOnly.systemBrowserFallback.available, false);
  assert.equal(Object.hasOwn(snapOnly.systemBrowserFallback, "snapSkipped"), false);
  assert.equal(Object.hasOwn(snapOnly.systemBrowserFallback, "note"), false);
  assert.ok(Buffer.byteLength(JSON.stringify(snapOnly)) < 700, `expected < 700 bytes, got ${Buffer.byteLength(JSON.stringify(snapOnly))}`);
});


