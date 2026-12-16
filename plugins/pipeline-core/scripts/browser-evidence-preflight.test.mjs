// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { isAbsolute, join } from "node:path";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { openSync as openCompletionDescriptor } from "node:fs";

const completionCases = [];
function test(name, run) {
  if (arguments.length !== 2 || typeof run !== "function") throw new TypeError("Required completion expects the preserved two-argument test registration");
  completionCases.push({ id: "RC20C" + String(completionCases.length + 1).padStart(3, "0"), name, run });
}
import * as bepModule from "./browser-evidence-preflight.mjs";
import { detectSystemBrowser, parseBrowserEvidencePreflightArgs, preflightBrowserEvidence, runBrowserSmokeProbe, startStaticEvidenceServer } from "./browser-evidence-preflight.mjs";
import { isExecutedBrowserReport } from "../lib/close-quality-readback.mjs";

function fixture(launchBody) {
  const root = mkdtempSync(join(tmpdir(), "browser-host-probe-"));
  const dir = join(root, "node_modules", "playwright");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "chromium"), "fixture executable");
  writeFileSync(join(dir, "index.js"), `const { join } = require("node:path"); module.exports = {
    chromium: { executablePath: () => join(__dirname, "chromium"), launch: async () => { ${launchBody} } }
  };`);
  return root;
}

test("launchable browser is ready after real local probe", () => {
  const root = fixture("return { close: async () => {} };");
  try {
    const result = preflightBrowserEvidence({ rootDir: root });
    assert.equal(result.code, "BEP-BROWSER-E2E-READY");
    assert.equal(result.testExecuted, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("missing shared library fails before product test", () => {
  const root = fixture('throw new Error("error while loading shared libraries: libnspr4.so");');
  try {
    const result = preflightBrowserEvidence({ rootDir: root });
    assert.equal(result.code, "BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE");
    assert.equal(result.status, "unavailable");
    assert.equal(result.exitCode, 1);
    assert.equal(result.testExecuted, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("generic launch failure cannot claim browser readiness", () => {
  const root = fixture('throw new Error("browser process exited");');
  try {
    const result = preflightBrowserEvidence({ rootDir: root });
    assert.equal(result.code, "BEP-CHROMIUM-LAUNCH-UNAVAILABLE");
    assert.equal(result.selectedEvidence, null);
    assert.equal(result.testExecuted, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("failed browser close cannot claim completed capability probe", () => {
  const root = fixture('return { close: async () => { throw new Error("close failed"); } };');
  try {
    assert.equal(preflightBrowserEvidence({ rootDir: root }).status, "unavailable");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("explicit weaker fallback remains degraded and nonzero", () => {
  const root = fixture('throw new Error("Host system is missing dependencies");');
  try {
    const result = preflightBrowserEvidence({ rootDir: root, fallbackEvidence: "static" });
    assert.equal(result.status, "degraded");
    assert.equal(result.selectedEvidence, "static");
    assert.equal(result.observedEvidence, null);
    assert.notEqual(result.exitCode, 0);
    assert.equal(result.testExecuted, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("outer probe timeout is bounded and fails closed", () => {
  let options;
  const result = preflightBrowserEvidence({ rootDir: process.cwd() }, {
    spawnFn: (_file, _args, received) => {
      options = received;
      return {status: null, error: {code: "ETIMEDOUT"}, stdout: ""};
    },
  });
  assert.equal(options.timeout, 20000);
  assert.equal(options.shell, false);
  assert.equal(result.code, "BEP-BROWSER-PROBE-FAILED");
  assert.equal(result.status, "unavailable");
});

test("static evidence does not launch the browser", () => {
  const result = preflightBrowserEvidence({ requiredEvidence: "static" }, {
    spawnFn: () => { throw new Error("must not run"); },
  });
  assert.equal(result.code, "BEP-DECLARED-NON-BROWSER");
  assert.equal(result.observedEvidence, null);
  assert.equal(result.testExecuted, false);
});

test("a missing Playwright package names the exact install command of the pinned version, in the result and in the detail", () => {
  const root = mkdtempSync(join(tmpdir(), "browser-pin-"));
  try {
    writeFileSync(join(root, "package.json"), JSON.stringify({ devDependencies: { "@playwright/test": "^1.50.0" } }));
    writeFileSync(join(root, "pnpm-lock.yaml"), "importers:\n  .:\n    devDependencies:\n      '@playwright/test':\n        specifier: ^1.50.0\n        version: 1.50.1\n");
    const result = preflightBrowserEvidence({ rootDir: root });
    assert.equal(result.code, "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE");
    assert.equal(result.installCommand, "pnpm add --save-dev @playwright/test@1.50.1 && pnpm exec playwright install chromium");
    assert.ok(result.detail.includes(result.installCommand));
    assert.equal(result.installAttempted, false);
    const degraded = preflightBrowserEvidence({ rootDir: root, fallbackEvidence: "static" });
    assert.equal(degraded.status, "degraded");
    assert.equal(degraded.installCommand, result.installCommand);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("an unpinned project gets the unpinned command and says it pins no version; other failures carry no install command", () => {
  const root = mkdtempSync(join(tmpdir(), "browser-nopin-"));
  try {
    const result = preflightBrowserEvidence({ rootDir: root });
    assert.equal(result.installCommand, "npm install --save-dev @playwright/test && npx playwright install chromium");
    assert.match(result.detail, /pins no Playwright version/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
  const launch = fixture('throw new Error("browser process exited");');
  try {
    assert.equal("installCommand" in preflightBrowserEvidence({ rootDir: launch }), false);
  } finally { rmSync(launch, { recursive: true, force: true }); }
});

// C73 S5c (Claude greenfield 2026-11-30, 070_15; AC-264 closest accepted criterion, PRD and Spec unchanged): AC-22/AC-23 ended unit-tested only and no note said what was not browser-verified.
test("C73 S5c (2): every unavailable answer without a fallback names the rerun commands with the classes it accepts and the UNAVAILABLE note path; a declared fallback names the note too", () => {
  const cases = [
    ["BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE", mkdtempSync(join(tmpdir(), "browser-guide-"))],
    ["BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE", fixture('throw new Error("error while loading shared libraries: libnspr4.so");')],
    ["BEP-CHROMIUM-LAUNCH-UNAVAILABLE", fixture('throw new Error("browser process exited");')],
  ];
  try {
    for (const [code, root] of cases) {
      const result = preflightBrowserEvidence({ rootDir: root });
      assert.equal(result.code, code);
      const guide = result.fallbackGuidance;
      assert.deepEqual(guide.acceptedFallbackClasses, ["static", "offline-behaviour"], `${code}: the classes a fallback accepts, never browser-e2e itself`);
      assert.equal(guide.commands.length, 2, code);
      for (const [index, evidenceClass] of ["static", "offline-behaviour"].entries()) {
        assert.match(guide.commands[index], new RegExp(`^node \\S+browser-evidence-preflight\\.mjs --root ${root.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")} --fallback-evidence ${evidenceClass}$`, "u"), `${code}: ${guide.commands[index]}`);
      }
      assert.match(guide.unavailableNote, /UNAVAILABLE, never passed/u);
      assert.match(guide.unavailableNote, /specs\/<feature>\/evidence\//u, "the one admitted evidence location");
      assert.match(guide.unavailableNote, /not browser-verified/u, "every criterion that was only unit-tested is named");
      assert.equal(guide.evidenceClass, "static", "the keys the earlier pin reads are kept");
      const degraded = preflightBrowserEvidence({ rootDir: root, fallbackEvidence: "static" });
      assert.equal(degraded.status, "degraded", code);
      assert.match(degraded.evidenceNote, /UNAVAILABLE, never passed/u, `${code}: the note is named when the fallback is declared too`);
    }
    // C75 L1 (R-11): an unused fallback names what was given, what it means and both repairs (drop the fallback, or require the browser class).
    const unused = preflightBrowserEvidence({ rootDir: cases[0][1], requiredEvidence: "static", fallbackEvidence: "offline-behaviour" });
    assert.equal(unused.code, "BEP-FALLBACK-UNUSED");
    assert.match(unused.detail, /--fallback-evidence offline-behaviour was given with --required-evidence static/u);
    assert.match(unused.detail, /replaces only a browser-e2e run/u);
    assert.match(unused.detail, /drop --fallback-evidence/u);
    assert.match(unused.detail, /--required-evidence browser-e2e/u);
  } finally { for (const [, root] of cases) rmSync(root, { recursive: true, force: true }); }
});

// C73 G4a (C19: a stale or orphaned throwaway server held the port, about 1 min and 7 calls; AC-264 is the closest accepted criterion, PRD and Spec unchanged):
// the helper starts and stops its own static server, serves a directory's index.html at its root, serves nothing outside the directory, and releases its port.
async function fetchOf(url, path) {
  const response = await fetch(`${url}${path}`);
  return { status: response.status, type: response.headers.get("content-type"), text: await response.text() };
}
test("C73 G4a: the static evidence server serves the app root and its files, refuses anything outside the directory, and stop() releases the port", async () => {
  const root = mkdtempSync(join(tmpdir(), "browser-serve-"));
  const app = join(root, "app");
  mkdirSync(join(app, "assets"), { recursive: true });
  writeFileSync(join(app, "index.html"), "<h1>app</h1>");
  writeFileSync(join(app, "assets", "main.js"), "export const x = 1;");
  writeFileSync(join(root, "secret.txt"), "outside the served directory");
  let server = null;
  try {
    server = await startStaticEvidenceServer({ dir: app });
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/u, "loopback only, a free port chosen by the system");
    const index = await fetchOf(server.url, "/");
    assert.equal(index.status, 200, "the root of the app is its index.html");
    assert.equal(index.text, "<h1>app</h1>");
    assert.match(index.type, /^text\/html/u);
    assert.equal((await fetchOf(server.url, "/index.html")).text, "<h1>app</h1>");
    const script = await fetchOf(server.url, "/assets/main.js");
    assert.equal(script.status, 200);
    assert.match(script.type, /^text\/javascript/u);
    assert.equal((await fetchOf(server.url, "/assets/")).status, 404, "a directory without an index is not listed");
    for (const outside of ["/../secret.txt", "/%2e%2e/secret.txt", "/assets/%2e%2e/%2e%2e/secret.txt", "/%00", "/%zz"]) {
      const answer = await fetchOf(server.url, outside);
      assert.notEqual(answer.status, 200, outside);
      assert.doesNotMatch(answer.text, /outside the served directory/u, outside);
    }
    await server.stop();
    await assert.rejects(fetchOf(server.url, "/"), "after stop() nothing answers on the port");
    await server.stop();
    const second = await startStaticEvidenceServer({ dir: app });
    try { assert.notEqual(second.url, server.url, "a second server takes its own free port, never a fixed one"); } finally { await second.stop(); }
    server = null;
  } finally {
    if (server !== null) await server.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("GF16-39: machine-generated unavailable browser-verifier report helper emits structured markdown report", async () => {
  const mod = await import("./browser-evidence-preflight.mjs"), { readFileSync } = await import("node:fs"), root = mkdtempSync(join(tmpdir(), "browser-unavail-report-"));
  try {
    assert.match(mod.renderUnavailableBrowserReport({ preflight: mod.preflightBrowserEvidence({ rootDir: root }), feature: "demo", criteria: ["AC-1", "AC-2"] }), /Status:\s*UNAVAILABLE[\s\S]*BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE[\s\S]*AC-1[\s\S]*AC-2/u);
    const outPath = join(root, "specs", "demo", "evidence", "browser-verifier-report.md");
    assert.ok(mod.main(["--root", root, "--emit-unavailable", outPath]) === 1 && /Status:\s*UNAVAILABLE/u.test(readFileSync(outPath, "utf8")));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test("GF16-39: undeclared Playwright imports in tests/scripts are detected and flagged when missing from package.json", async () => {
  const mod = await import("./browser-evidence-preflight.mjs"), root = mkdtempSync(join(tmpdir(), "browser-undeclared-pw-"));
  try {
    mkdirSync(join(root, "tests"), { recursive: true }); writeFileSync(join(root, "package.json"), JSON.stringify({ name: "app", devDependencies: {} })); writeFileSync(join(root, "tests", "e2e.test.mjs"), 'import { chromium } from "playwright";\n');
    assert.deepEqual(mod.detectUndeclaredPlaywrightImports(root), { declared: false, importingFiles: ["tests/e2e.test.mjs"] });
    assert.match(mod.preflightBrowserEvidence({ rootDir: root }).undeclaredPlaywrightWarning ?? "", /package\.json/u);
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "app", devDependencies: { playwright: "^1.50.0" } }));
    assert.ok(mod.detectUndeclaredPlaywrightImports(root).declared === true && mod.preflightBrowserEvidence({ rootDir: root }).undeclaredPlaywrightWarning === undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C89-5A: parseBrowserEvidencePreflightArgs parses --smoke-dir, --entry, and --viewports and rejects invalid viewport formats", () => {
  const parsed = parseBrowserEvidencePreflightArgs([
    "--root", "/repo",
    "--smoke-dir", "dist",
    "--entry", "app.html",
    "--viewports", "390x844,1024x768",
  ]);
  assert.deepEqual(parsed, {
    rootDir: "/repo",
    requiredEvidence: "browser-e2e",
    fallbackEvidence: null,
    emitUnavailable: null,
    smokeDir: "dist",
    entry: "app.html",
    viewports: [{ width: 390, height: 844 }, { width: 1024, height: 768 }],
  });
  for (const bad of ["abc", "390x844px", "390", "00x844", "390x00", "1x2", Array(9).fill("390x844").join(",")]) {
    assert.equal(parseBrowserEvidencePreflightArgs(["--smoke-dir", "dist", "--viewports", bad]), null, bad);
  }
});

test("C89-5A: runBrowserSmokeProbe refuses escaping --smoke-dir outside --root (BEP-SMOKE-DIR-OUTSIDE-ROOT)", async () => {
  const base = mkdtempSync(join(tmpdir(), "browser-smoke-escape-"));
  const root = join(base, "repo");
  const outside = join(base, "outside");
  mkdirSync(root, { recursive: true });
  mkdirSync(outside, { recursive: true });
  symlinkSync(outside, join(root, "linked-outside"));
  try {
    for (const candidate of ["../outside", outside, "linked-outside"]) {
      const result = await runBrowserSmokeProbe({ rootDir: root, smokeDir: candidate });
      assert.equal(result.code, "BEP-SMOKE-DIR-OUTSIDE-ROOT", candidate);
      assert.equal(result.status, "unavailable", candidate);
      assert.notEqual(result.exitCode, 0, candidate);
      assert.equal(result.testExecuted, false, candidate);
    }
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("C89-5A: runBrowserSmokeProbe returns typed unavailable preflight JSON when Playwright/Chromium preflight is not ready", async () => {
  const root = mkdtempSync(join(tmpdir(), "browser-smoke-unavail-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<h1>hello</h1>");
  try {
    const result = await runBrowserSmokeProbe({ rootDir: root, smokeDir: "dist" });
    assert.equal(result.status, "unavailable");
    assert.equal(result.code, "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE");
    assert.equal(result.testExecuted, false);
    assert.equal(result.exitCode, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C89-5A: runBrowserSmokeProbe starts static server, passes URL and viewports to smoke probe, returns per-viewport results, and stops the server", async () => {
  const root = mkdtempSync(join(tmpdir(), "browser-smoke-ok-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<title>Demo App</title><main>Hello</main>");
  let capturedUrl = null;
  let capturedViewports = null;
  try {
    const okResult = await runBrowserSmokeProbe({ rootDir: root, smokeDir: "dist" }, {
      spawnFn: (_file, args) => {
        if (args.length === 2) return { status: 0, stdout: JSON.stringify({ state: "ready" }) };
        return (async () => {
          capturedUrl = args[2];
          capturedViewports = JSON.parse(args[3]);
          const response = await fetch(capturedUrl);
          assert.equal(response.status, 200);
          return {
            status: 0,
            stdout: JSON.stringify({
              ok: true,
              results: capturedViewports.map((vp) => ({
                viewport: `${vp.width}x${vp.height}`,
                width: vp.width,
                height: vp.height,
                consoleErrors: [],
                pageErrors: [],
                horizontalOverflow: false,
                smallInteractiveTargets: [],
                title: "Demo App",
                bodyTextLength: 5,
              })),
            }),
          };
        })();
      },
    });
    assert.match(capturedUrl, /^http:\/\/127\.0\.0\.1:\d+\/index\.html$/u);
    assert.deepEqual(capturedViewports, [{ width: 390, height: 844 }, { width: 1024, height: 768 }]);
    assert.equal(okResult.exitCode, 0);
    assert.equal(okResult.results.length, 2);
    for (const vp of okResult.results) {
      assert.deepEqual(vp.consoleErrors, []);
      assert.deepEqual(vp.pageErrors, []);
      assert.equal(vp.horizontalOverflow, false);
      assert.deepEqual(vp.smallInteractiveTargets, []);
      assert.equal(vp.title, "Demo App");
      assert.equal(vp.bodyTextLength, 5);
    }
    await assert.rejects(fetch(capturedUrl), "server must be stopped after probe");

    const errResult = await runBrowserSmokeProbe({ rootDir: root, smokeDir: "dist", viewports: "390x844" }, {
      spawnFn: (_file, args) => {
        if (args.length === 2) return { status: 0, stdout: JSON.stringify({ state: "ready" }) };
        return {
          status: 0,
          stdout: JSON.stringify({
            ok: true,
            results: [{
              viewport: "390x844",
              width: 390,
              height: 844,
              consoleErrors: ["Uncaught ReferenceError: x is not defined"],
              pageErrors: [],
              horizontalOverflow: true,
              smallInteractiveTargets: [{ tag: "button", text: "Go", width: 20, height: 20 }],
              title: "Demo App",
              bodyTextLength: 5,
            }],
          }),
        };
      },
    });
    assert.equal(errResult.exitCode, 1);
    assert.equal(errResult.results[0].consoleErrors.length, 1);
    assert.equal(errResult.results[0].horizontalOverflow, true);
    assert.equal(errResult.results[0].smallInteractiveTargets.length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C91-6a: detectSystemBrowser and preflightBrowserEvidence surface systemBrowserFallback when Playwright is absent while preserving BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE", () => {
  const missing = detectSystemBrowser({ env: { PATH: "" }, platform: "linux", existsSyncFn: () => false });
  assert.deepEqual(missing, { available: false, kind: null, executable: null, command: null });

  const found = detectSystemBrowser({
    env: { PATH: "/custom/bin" },
    platform: "linux",
    existsSyncFn: (candidate) => candidate === "/custom/bin/chromium",
  });
  assert.equal(found.available, true);
  assert.equal(found.kind, "chromium");
  assert.equal(found.executable, "/custom/bin/chromium");
  assert.match(found.command, /--headless/u);
  assert.match(found.command, /--dump-dom/u);

  const root = mkdtempSync(join(tmpdir(), "browser-sys-fallback-"));
  try {
    const withSys = preflightBrowserEvidence({ rootDir: root }, {
      findSystemBrowserFn: () => ({ kind: "chromium", executable: "/usr/bin/chromium" }),
    });
    assert.equal(withSys.code, "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE");
    assert.equal(withSys.status, "unavailable");
    assert.equal(withSys.systemBrowserFallback.available, true);
    assert.equal(withSys.systemBrowserFallback.kind, "chromium");
    assert.equal(withSys.systemBrowserFallback.executable, "/usr/bin/chromium");
    assert.match(withSys.systemBrowserFallback.command, /--headless.*--dump-dom/u);

    const disabled = preflightBrowserEvidence({ rootDir: root }, { probeSystemBrowser: false });
    assert.equal(disabled.code, "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE");
    assert.equal(disabled.systemBrowserFallback.available, false);
    assert.equal(disabled.systemBrowserFallback.kind, null);
    assert.equal(disabled.systemBrowserFallback.executable, null);
    assert.equal(disabled.systemBrowserFallback.command, null);

    const degraded = preflightBrowserEvidence({ rootDir: root, fallbackEvidence: "static" }, {
      findSystemBrowserFn: () => ({ kind: "chrome", executable: "/usr/bin/google-chrome" }),
    });
    assert.equal(degraded.status, "degraded");
    assert.equal(degraded.systemBrowserFallback.available, true);
    assert.equal(degraded.systemBrowserFallback.kind, "chrome");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C93-5 P2-2a: under WSL, Snap Chromium and /usr/bin/chromium-browser snap shims are excluded from systemBrowserFallback with clear note", () => {
  const snapOnly = detectSystemBrowser({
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

  const procWslOnly = detectSystemBrowser({
    env: { PATH: "/snap/bin" },
    platform: "linux",
    procVersion: "Linux version 5.15.153.1-microsoft-standard-WSL2",
    existsSyncFn: (candidate) => candidate === "/snap/bin/chromium",
  });
  assert.equal(procWslOnly.available, false);
  assert.ok(Array.isArray(procWslOnly.snapSkipped) && procWslOnly.snapSkipped.includes("/snap/bin/chromium"));

  const root = mkdtempSync(join(tmpdir(), "browser-wsl-snap-"));
  try {
    const preflight = preflightBrowserEvidence({ rootDir: root }, {
      env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/usr/bin:/snap/bin" },
      platform: "linux",
      existsSyncFn: (candidate) => candidate === "/snap/bin/chromium",
    });
    assert.equal(preflight.systemBrowserFallback.available, false);
    assert.ok(Array.isArray(preflight.systemBrowserFallback.snapSkipped));
    assert.match(preflight.detail, /Snap/iu);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C93-5 P2-2a: under WSL, Snap Chromium is skipped in favor of non-snap Linux Chrome or Windows Chrome/Edge under /mnt/c/...", () => {
  const winChrome = detectSystemBrowser({
    env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/usr/bin:/snap/bin" },
    platform: "linux",
    existsSyncFn: (candidate) =>
      candidate === "/usr/bin/chromium-browser"
      || candidate === "/snap/bin/chromium"
      || candidate === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    readFileSyncFn: (candidate) => (candidate === "/usr/bin/chromium-browser" ? "#!/bin/sh\nexec snap run chromium \"$@\"\n" : ""),
  });
  assert.equal(winChrome.available, true);
  assert.equal(winChrome.kind, "chrome");
  assert.equal(winChrome.executable, "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe");
  assert.ok(Array.isArray(winChrome.snapSkipped) && winChrome.snapSkipped.length >= 1);

  const linuxChrome = detectSystemBrowser({
    env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/usr/bin:/snap/bin" },
    platform: "linux",
    existsSyncFn: (candidate) =>
      candidate === "/snap/bin/chromium" || candidate === "/usr/bin/google-chrome",
  });
  assert.equal(linuxChrome.available, true);
  assert.equal(linuxChrome.kind, "chrome");
  assert.equal(linuxChrome.executable, "/usr/bin/google-chrome");
});

test("C101-G: parseBrowserEvidencePreflightArgs validates --system-browser-smoke requires --smoke-dir and rejects empty/invalid values", () => {
  const valid = parseBrowserEvidencePreflightArgs([
    "--root", "/repo",
    "--smoke-dir", "dist",
    "--entry", "index.html",
    "--system-browser-smoke", "evidence/browser-smoke-report.md",
  ]);
  assert.deepEqual(valid, {
    rootDir: "/repo",
    requiredEvidence: "browser-e2e",
    fallbackEvidence: null,
    emitUnavailable: null,
    smokeDir: "dist",
    entry: "index.html",
    systemBrowserSmoke: "evidence/browser-smoke-report.md",
  });
  assert.equal(parseBrowserEvidencePreflightArgs(["--root", "/repo", "--system-browser-smoke", "evidence/smoke.md"]), null);
  assert.equal(parseBrowserEvidencePreflightArgs(["--smoke-dir", "dist", "--system-browser-smoke", ""]), null);
  assert.equal(parseBrowserEvidencePreflightArgs(["--smoke-dir", "dist", "--system-browser-smoke", "   "]), null);
});

test("C101-G: runSystemBrowserSmoke validates reportPath, handles unavailable system browser, and runs shell:false dump-dom smoke with markdown report", async () => {
  assert.equal(typeof bepModule.runSystemBrowserSmoke, "function", "runSystemBrowserSmoke must be exported");
  const base = mkdtempSync(join(tmpdir(), "bep-sys-smoke-"));
  const root = join(base, "repo");
  const outside = join(base, "outside");
  mkdirSync(join(root, "dist"), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<html><head><title>Smoke App</title></head><body><h1>OK</h1></body></html>");
  symlinkSync(outside, join(root, "linked-outside"));
  try {
    for (const badReport of ["../outside/report.md", outside + "/report.md", "linked-outside/report.md", ""]) {
      const bad = await bepModule.runSystemBrowserSmoke({ rootDir: root, smokeDir: "dist", reportPath: badReport });
      assert.equal(bad.status, "unavailable", badReport);
      assert.notEqual(bad.exitCode, 0, badReport);
      assert.equal(bad.testExecuted, false, badReport);
    }

    const unavail = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "dist", reportPath: "evidence/smoke.md" },
      { detectSystemBrowserFn: () => ({ available: false, kind: null, executable: null, command: null }) },
    );
    assert.equal(unavail.status, "unavailable");
    assert.equal(unavail.code, "BEP-SYSTEM-BROWSER-UNAVAILABLE");
    assert.equal(unavail.testExecuted, false);
    assert.equal(unavail.exitCode, 1);

    let capturedCmd = null;
    let capturedArgs = null;
    let capturedOpts = null;
    let servedUrl = null;
    const passed = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "dist", entry: "index.html", reportPath: "evidence/browser-smoke-report.md" },
      {
        detectSystemBrowserFn: () => ({ available: true, kind: "chrome", executable: "/fake/chrome", command: "/fake/chrome --headless --disable-gpu --dump-dom <url>" }),
        spawnFn: async (cmd, args, opts) => {
          capturedCmd = cmd;
          capturedArgs = args;
          capturedOpts = opts;
          servedUrl = args.at(-1);
          const res = await fetch(servedUrl);
          assert.equal(res.status, 200);
          return { status: 0, error: null, stdout: await res.text(), stderr: "" };
        },
      },
    );
    assert.equal(capturedCmd, "/fake/chrome");
    assert.equal(capturedOpts.shell, false);
    assert.deepEqual(capturedOpts.stdio, ["ignore", "pipe", "pipe"]);
    assert.equal(capturedOpts.timeout, 30_000);
    assert.ok(capturedArgs.includes("--headless") && capturedArgs.includes("--dump-dom"));
    assert.match(servedUrl, /^http:\/\/127\.0\.0\.1:\d+\/index\.html$/u);
    await assert.rejects(fetch(servedUrl), "loopback server must stop after smoke");
    assert.equal(passed.status, "passed");
    assert.equal(passed.code, "BEP-SYSTEM-SMOKE-PASSED");
    assert.equal(passed.observedEvidence, "system-browser-smoke");
    assert.equal(passed.selectedEvidence, "system-browser-smoke");
    assert.equal(passed.testExecuted, true);
    assert.equal(passed.browserKind, "chrome");
    assert.equal(passed.title, "Smoke App");
    assert.equal(passed.exitCode, 0);
    const passedReportPath = join(root, "evidence/browser-smoke-report.md");
    const mdPassed = readFileSync(passedReportPath, "utf8");
    assert.match(mdPassed, /Status:\s*PASSED \(system-browser-dump-dom\)/u);
    assert.match(mdPassed, /Static DOM render smoke verified via system browser \(Playwright interactive E2E unavailable on this host\)\./u);
    assert.equal(isExecutedBrowserReport(passedReportPath), true);

    const failed = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "dist", reportPath: "evidence/browser-smoke-fail.md" },
      {
        detectSystemBrowserFn: () => ({ available: true, kind: "edge", executable: "/fake/msedge", command: "/fake/msedge --headless --disable-gpu --dump-dom <url>" }),
        spawnFn: async () => ({ status: 1, error: null, stdout: "", stderr: "browser crashed on startup" }),
      },
    );
    assert.equal(failed.status, "failed");
    assert.equal(failed.code, "BEP-SYSTEM-SMOKE-FAILED");
    assert.equal(failed.testExecuted, true);
    assert.equal(failed.exitCode, 1);
    const failedReportPath = join(root, "evidence/browser-smoke-fail.md");
    const mdFailed = readFileSync(failedReportPath, "utf8");
    assert.match(mdFailed, /Status:\s*FAILED/u);
    assert.match(mdFailed, /browser crashed on startup/u);
    assert.match(mdFailed, /Browser check:\s*not executed \(system-browser smoke failed\)\./u);
    assert.equal(isExecutedBrowserReport(failedReportPath), false);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("C101-G: preflightBrowserEvidence adds wrapperCommand when systemBrowserFallback is available and main() routes --system-browser-smoke", async () => {
  const root = mkdtempSync(join(tmpdir(), "bep-wrapper-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<html><body>ok</body></html>");
  try {
    const preflight = preflightBrowserEvidence({ rootDir: root }, {
      findSystemBrowserFn: () => ({ kind: "chrome", executable: "/usr/bin/google-chrome" }),
    });
    assert.equal(typeof preflight.systemBrowserFallback.wrapperCommand, "string");
    assert.match(preflight.systemBrowserFallback.wrapperCommand, /--smoke-dir/u);
    assert.match(preflight.systemBrowserFallback.wrapperCommand, /--system-browser-smoke/u);

    const exitCode = await bepModule.main(["--root", root, "--smoke-dir", "dist", "--system-browser-smoke", "../escape.md"]);
    assert.equal(exitCode, 2, "main() must route --system-browser-smoke to runSystemBrowserSmoke");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C102-W2: systemBrowserCommand and runSystemBrowserSmoke isolate profiles in scratch/browser-profile-* (no /tmp)", async () => {
  const found = detectSystemBrowser({
    env: { PATH: "/custom/bin" },
    platform: "linux",
    existsSyncFn: (candidate) => candidate === "/custom/bin/chromium",
  });
  assert.match(found.command, /--user-data-dir=scratch\/browser-profile/u);

  const root = mkdtempSync(join(tmpdir(), "bep-scratch-profile-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<html><body>ok</body></html>");
  try {
    let capturedArgs = null;
    let profileSeenDuringRun = false;
    const res = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "dist", reportPath: "evidence/smoke.md" },
      {
        detectSystemBrowserFn: () => ({ available: true, kind: "chrome", executable: "/fake/chrome", command: "/fake/chrome --headless --disable-gpu --user-data-dir=scratch/browser-profile --dump-dom <url>" }),
        spawnFn: async (_cmd, args) => {
          capturedArgs = args;
          const dirFlag = args.find((a) => a.startsWith("--user-data-dir="));
          if (dirFlag) {
            const rel = dirFlag.slice("--user-data-dir=".length);
            profileSeenDuringRun = rel.startsWith("scratch/browser-profile-") && existsSync(join(root, rel));
          }
          return { status: 0, error: null, stdout: "<html><body>ok</body></html>", stderr: "" };
        },
      },
    );
    assert.equal(res.status, "passed");
    assert.ok(capturedArgs.some((a) => /^--user-data-dir=scratch\/browser-profile-\d+$/u.test(a)), JSON.stringify(capturedArgs));
    assert.equal(profileSeenDuringRun, true, "scratch/browser-profile-<pid> must exist during run");
    const dirFlag = capturedArgs.find((a) => a.startsWith("--user-data-dir="));
    const rel = dirFlag.slice("--user-data-dir=".length);
    assert.equal(existsSync(join(root, rel)), false, "scratch/browser-profile-<pid> must be cleaned up after run");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C102-W2: on non-WSL Linux, Snap Chromium is skipped when /run/user/<uid> is unwritable or missing", () => {
  const skipped = detectSystemBrowser({
    env: { PATH: "/snap/bin:/usr/bin" },
    platform: "linux",
    isWsl: false,
    existsSyncFn: (c) => c === "/snap/bin/chromium" || c === "/usr/bin/google-chrome",
    accessSyncFn: () => { throw new Error("EROFS"); },
    getuidFn: () => 1000,
  });
  assert.equal(skipped.available, true);
  assert.equal(skipped.executable, "/usr/bin/google-chrome");
  assert.ok(Array.isArray(skipped.snapSkipped) && skipped.snapSkipped.includes("/snap/bin/chromium"));
  assert.match(skipped.note ?? "", /\/run\/user/u);

  const snapOnlyUnwritable = detectSystemBrowser({
    env: { PATH: "/snap/bin" },
    platform: "linux",
    isWsl: false,
    existsSyncFn: (c) => c === "/snap/bin/chromium",
    accessSyncFn: () => { throw new Error("ENOENT"); },
    getuidFn: () => 1000,
  });
  assert.equal(snapOnlyUnwritable.available, false);
  assert.ok(Array.isArray(snapOnlyUnwritable.snapSkipped) && snapOnlyUnwritable.snapSkipped.includes("/snap/bin/chromium"));

  const writableAllowed = detectSystemBrowser({
    env: { PATH: "/snap/bin" },
    platform: "linux",
    isWsl: false,
    existsSyncFn: (c) => c === "/snap/bin/chromium",
    accessSyncFn: () => {},
    getuidFn: () => 1000,
  });
  assert.equal(writableAllowed.available, true);
  assert.equal(writableAllowed.executable, "/snap/bin/chromium");
});

test("C102-W2: --smoke-dir falls back to headless system browser in one call when Playwright is unavailable", async () => {
  const root = mkdtempSync(join(tmpdir(), "bep-smoke-fallback-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<html><head><title>Fallback App</title></head><body><h1>Hello</h1></body></html>");
  try {
    let capturedProfileArg = null;
    const res = await runBrowserSmokeProbe(
      { rootDir: root, smokeDir: "dist", entry: "index.html" },
      {
        allowSystemBrowserFallback: true,
        detectSystemBrowserFn: () => ({ available: true, kind: "chrome", executable: "/fake/chrome", command: "/fake/chrome --headless --disable-gpu --user-data-dir=scratch/browser-profile --dump-dom <url>" }),
        spawnFn: async (cmd, args) => {
          if (cmd === process.execPath) return { status: 0, stdout: JSON.stringify({ state: "package-missing" }) };
          capturedProfileArg = args.find((a) => a.startsWith("--user-data-dir="));
          const url = args.at(-1);
          const fetched = await fetch(url);
          assert.equal(fetched.status, 200);
          return { status: 0, error: null, stdout: await fetched.text(), stderr: "" };
        },
      },
    );
    assert.equal(res.status, "system-browser-fallback");
    assert.equal(res.fallbackUsed, true);
    assert.ok(typeof res.renderedDomBytes === "number" && res.renderedDomBytes > 0);
    assert.equal(res.caveat, "static rendered DOM inspection only; Playwright interactivity unavailable");
    assert.equal(res.exitCode, 0);
    assert.match(capturedProfileArg ?? "", /^--user-data-dir=scratch\/browser-profile-\d+$/u);
    assert.equal(existsSync(join(root, capturedProfileArg.slice("--user-data-dir=".length))), false);

    const preflightWithSys = preflightBrowserEvidence({ rootDir: root }, {
      findSystemBrowserFn: () => ({ kind: "chrome", executable: "/usr/bin/google-chrome" }),
    });
    assert.match(
      preflightWithSys.systemBrowserFallback.wrapperCommand,
      /--system-browser-smoke specs\/<feature>\/evidence\/browser-smoke-report\.md/u,
    );
    assert.ok(
      preflightWithSys.detail.includes(preflightWithSys.systemBrowserFallback.wrapperCommand),
      `detail must include wrapperCommand: ${preflightWithSys.detail}`,
    );
    assert.ok(
      preflightWithSys.detail.indexOf(preflightWithSys.systemBrowserFallback.wrapperCommand)
        < preflightWithSys.detail.indexOf(preflightWithSys.systemBrowserFallback.command),
      `wrapperCommand must lead systemFallbackSentence before raw binary command: ${preflightWithSys.detail}`,
    );
    assert.match(preflightWithSys.detail, /& <browser>.*PowerShell 5|PowerShell 5.*& <browser>/u);
    assert.match(preflightWithSys.systemBrowserFallback.command, /\/usr\/bin\/google-chrome --headless/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Each original sibling callback is registered individually; no envelope case.
test("C105-S2: WSL Windows browser /mnt/<drive>/*.exe uses writable Windows NTFS temp profile and cleans up", async () => {
  const root = mkdtempSync(join(tmpdir(), "bep-wsl-profile-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<html><title>WSL</title><body>ok</body></html>");
  try {
    const created = [];
    const removed = [];
    let capturedArgs = null;
    const res = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "dist", reportPath: "evidence/smoke.md" },
      {
        platform: "linux",
        wslWinTempMount: "/mnt/c/Users/Test/AppData/Local/Temp",
        existsSyncFn: (p) => p === "/mnt/c/Users/Test/AppData/Local/Temp",
        accessSyncFn: () => {},
        mkdirSyncFn: (p) => { created.push(p); },
        rmSyncFn: (p) => { removed.push(p); },
        randomHexFn: () => "a1b2c3d4",
        detectSystemBrowserFn: () => ({
          available: true,
          kind: "chrome",
          executable: "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
          command: "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe --headless --disable-gpu --dump-dom <url>",
        }),
        spawnFn: async (_cmd, args) => {
          capturedArgs = args;
          return { status: 0, error: null, stdout: "<html><title>WSL</title><body>ok</body></html>", stderr: "" };
        },
      },
    );
    assert.equal(res.status, "passed");
    const expectedMount = `/mnt/c/Users/Test/AppData/Local/Temp/pipeline-browser-profile-${process.pid}-a1b2c3d4`;
    const expectedWin = `C:\\Users\\Test\\AppData\\Local\\Temp\\pipeline-browser-profile-${process.pid}-a1b2c3d4`;
    assert.ok(created.includes(expectedMount), `expected mkdir on ${expectedMount}, got ${JSON.stringify(created)}`);
    assert.ok(capturedArgs.includes(`--user-data-dir=${expectedWin}`), `expected Windows --user-data-dir=${expectedWin}, got ${JSON.stringify(capturedArgs)}`);
    assert.ok(removed.includes(expectedMount), `expected cleanup of ${expectedMount}, got ${JSON.stringify(removed)}`);

    const spawnCalls = [];
    let fallbackArgs = null;
    const probeRes = await runBrowserSmokeProbe(
      { rootDir: root, smokeDir: "dist", entry: "index.html" },
      {
        platform: "linux",
        env: {},
        allowSystemBrowserFallback: true,
        existsSyncFn: (p) => p === "/mnt/d/Users/Win/AppData/Local/Temp",
        accessSyncFn: () => {},
        mkdirSyncFn: (p) => { created.push(p); },
        rmSyncFn: (p) => { removed.push(p); },
        randomHexFn: () => "beef0001",
        spawnSyncFn: (cmd, args, opts) => {
          spawnCalls.push({ cmd, args, opts });
          if (cmd === "cmd.exe") return { status: 0, stdout: "D:\\Users\\Win\\AppData\\Local\\Temp\r\n", stderr: "" };
          if (cmd === "wslpath") return { status: 0, stdout: "/mnt/d/Users/Win/AppData/Local/Temp\n", stderr: "" };
          return { status: 1, stdout: "", stderr: "" };
        },
        detectSystemBrowserFn: () => ({
          available: true,
          kind: "edge",
          executable: "/mnt/d/Program Files/Microsoft/Edge/Application/msedge.exe",
          command: "msedge.exe",
        }),
        spawnFn: async (cmd, args) => {
          if (cmd === process.execPath) return { status: 0, stdout: JSON.stringify({ state: "package-missing" }) };
          fallbackArgs = args;
          return { status: 0, error: null, stdout: "<html><body>ok</body></html>", stderr: "" };
        },
      },
    );
    assert.equal(probeRes.status, "system-browser-fallback");
    assert.ok(spawnCalls.some((c) => c.cmd === "wslpath" && c.opts?.stdio?.[0] === "ignore"), JSON.stringify(spawnCalls));
    assert.ok(fallbackArgs.includes(`--user-data-dir=D:\\Users\\Win\\AppData\\Local\\Temp\\pipeline-browser-profile-${process.pid}-beef0001`), JSON.stringify(fallbackArgs));
    assert.ok(removed.includes(`/mnt/d/Users/Win/AppData/Local/Temp/pipeline-browser-profile-${process.pid}-beef0001`));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C105-S2: WSL Windows browser omits --user-data-dir when no writable /mnt/<drive> temp exists, preserving Linux scratch behavior", async () => {
  const root = mkdtempSync(join(tmpdir(), "bep-wsl-nowrite-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<html><body>ok</body></html>");
  try {
    let wslArgs = null;
    const res = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "dist", reportPath: "evidence/smoke.md" },
      {
        platform: "linux",
        env: {},
        wslWinTempMount: null,
        detectSystemBrowserFn: () => ({
          available: true,
          kind: "chrome",
          executable: "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
          command: "chrome.exe",
        }),
        spawnFn: async (_cmd, args) => {
          wslArgs = args;
          return { status: 0, error: null, stdout: "<html><body>ok</body></html>", stderr: "" };
        },
      },
    );
    assert.equal(res.status, "passed");
    assert.equal(wslArgs.some((a) => a.startsWith("--user-data-dir")), false, `must omit --user-data-dir when no writable mount exists: ${JSON.stringify(wslArgs)}`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C105-S2: Chromium Exit 21 (RESULT_CODE_PROFILE_IN_USE) adds explicit diagnostic note to report and detail", async () => {
  const root = mkdtempSync(join(tmpdir(), "bep-exit21-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<html><body>ok</body></html>");
  try {
    const sysRes = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "dist", reportPath: "evidence/smoke-21.md" },
      {
        detectSystemBrowserFn: () => ({ available: true, kind: "chrome", executable: "/fake/chrome", command: "/fake/chrome" }),
        spawnFn: async () => ({ status: 21, error: null, stdout: "", stderr: "" }),
      },
    );
    assert.equal(sysRes.status, "failed");
    assert.equal(sysRes.exitCode, 1);
    assert.match(sysRes.detail, /RESULT_CODE_PROFILE_IN_USE|profile lock/iu);
    const md = readFileSync(join(root, "evidence/smoke-21.md"), "utf8");
    assert.match(md, /Exit status:\s*21/u);
    assert.match(md, /RESULT_CODE_PROFILE_IN_USE/u);

    const probeRes = await runBrowserSmokeProbe(
      { rootDir: root, smokeDir: "dist", entry: "index.html" },
      {
        allowSystemBrowserFallback: true,
        detectSystemBrowserFn: () => ({ available: true, kind: "chrome", executable: "/fake/chrome", command: "/fake/chrome" }),
        spawnFn: async (cmd) => {
          if (cmd === process.execPath) return { status: 0, stdout: JSON.stringify({ state: "package-missing" }) };
          return { status: 21, error: null, stdout: "", stderr: "" };
        },
      },
    );
    assert.equal(probeRes.status, "failed");
    assert.match(probeRes.detail, /RESULT_CODE_PROFILE_IN_USE|profile lock/iu);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("CX-11: WSL Snap Chromium skip selects Windows /mnt/c/... Chrome and browser-verifier prompt/template prohibit command -v chains, /snap/bin/chromium, and enforce journey depth", () => {
  const wslSnapSkip = detectSystemBrowser({
    env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/snap/bin:/usr/bin" },
    platform: "linux",
    existsSyncFn: (c) => c === "/snap/bin/chromium" || c === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
  });
  assert.equal(wslSnapSkip.available, true);
  assert.equal(wslSnapSkip.kind, "chrome");
  assert.equal(wslSnapSkip.executable, "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe");
  assert.ok(wslSnapSkip.snapSkipped.includes("/snap/bin/chromium"));

  const preflightRoot = mkdtempSync(join(tmpdir(), "bep-wsl-win-chrome-"));
  try {
    const res = preflightBrowserEvidence({ rootDir: preflightRoot }, {
      env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/snap/bin:/usr/bin" },
      platform: "linux",
      existsSyncFn: (c) => c === "/snap/bin/chromium" || c === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    });
    assert.equal(res.systemBrowserFallback.available, true);
    assert.equal(res.systemBrowserFallback.executable, "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe");
  } finally { rmSync(preflightRoot, { recursive: true, force: true }); }

  const agentText = readFileSync(new URL("../agents/browser-verifier.md", import.meta.url), "utf8");
  const tplText = readFileSync(new URL("../templates/prompts/browser-verifier.md", import.meta.url), "utf8");
  for (const [label, text] of [["agents/browser-verifier.md", agentText], ["templates/prompts/browser-verifier.md", tplText]]) {
    assert.match(text, /command -v/u, `${label}: prohibits command -v ... || ... probe chains`);
    assert.match(text, /\/snap\/bin\/chromium/u, `${label}: prohibits direct execution of /snap/bin/chromium on WSL`);
    assert.match(text, /--smoke-dir/u, `${label}: directs starting with browser-evidence-preflight.mjs --smoke-dir`);
    assert.match(text, /synthetic test data/iu, `${label}: requires exercising vertical journeys with synthetic test data`);
    assert.match(text, /--dump-dom/u, `${label}: requires listing unexercised interactive journeys when only --dump-dom fallback ran`);
  }
});

test("CX-11: probePlaywrightBrowser defaults to closed-stdin spawnSyncClosed with outputThroughFiles: true while keeping spawnFn injectable", () => {
  let receivedOpts = null;
  const injected = preflightBrowserEvidence({ rootDir: process.cwd() }, {
    spawnFn: (_file, _args, opts) => {
      receivedOpts = opts;
      return { status: 0, stdout: JSON.stringify({ state: "package-missing" }) };
    },
  });
  assert.equal(injected.code, "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE");
  assert.equal(receivedOpts.outputThroughFiles, true, "default probe options must pass outputThroughFiles: true for Codex sandbox stdout reliability");
  assert.equal(receivedOpts.stdio, undefined, "must not pass stdio so spawnSyncClosed does not bypass outputThroughFiles");
  assert.equal(receivedOpts.shell, false);

  const readyRoot = fixture("return { close: async () => {} };");
  try {
    const realClosedSpawn = preflightBrowserEvidence({ rootDir: readyRoot });
    assert.equal(realClosedSpawn.code, "BEP-BROWSER-E2E-READY");
  } finally { rmSync(readyRoot, { recursive: true, force: true }); }

  const scriptLines = readFileSync(new URL("./browser-evidence-preflight.mjs", import.meta.url), "utf8").split("\n").length;
  assert.ok(scriptLines <= 1000, `browser-evidence-preflight.mjs must stay <= 1000 lines (got ${scriptLines})`);
});

test("AGY-04: on native win32, isolated scratch profile uses absolute path with random suffix and cleans up", async () => {
  const root = mkdtempSync(join(tmpdir(), "bep-win32-profile-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<html><body>ok</body></html>");
  try {
    let capturedArgs = null;
    let profileSeenDuringRun = false;
    const expectedTail = `browser-profile-${process.pid}-cafe1234`;
    const res = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "dist", reportPath: "evidence/smoke.md" },
      {
        platform: "win32",
        randomHexFn: () => "cafe1234",
        detectSystemBrowserFn: () => ({ available: true, kind: "chrome", executable: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", command: "chrome --headless --dump-dom <url>" }),
        spawnFn: async (_cmd, args) => {
          capturedArgs = args;
          const dirFlag = args.find((a) => a.startsWith("--user-data-dir="));
          if (dirFlag) {
            const dirVal = dirFlag.slice("--user-data-dir=".length);
            profileSeenDuringRun = isAbsolute(dirVal) && dirVal.endsWith(expectedTail) && existsSync(dirVal);
          }
          return { status: 0, error: null, stdout: "<html><body>ok</body></html>", stderr: "" };
        },
      },
    );
    assert.equal(res.status, "passed");
    const dirFlag = capturedArgs.find((a) => a.startsWith("--user-data-dir="));
    assert.ok(dirFlag, `expected --user-data-dir= in ${JSON.stringify(capturedArgs)}`);
    const dirVal = dirFlag.slice("--user-data-dir=".length);
    assert.equal(isAbsolute(dirVal), true, `expected absolute userDataDir on win32, got ${dirVal}`);
    assert.equal(dirVal.endsWith(expectedTail), true, `expected suffix ${expectedTail}, got ${dirVal}`);
    assert.equal(profileSeenDuringRun, true, "win32 profile dir must exist during run");
    assert.equal(existsSync(dirVal), false, "win32 profile dir must be removed on cleanup");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C107-M3: runBrowserSmokeProbe returns BEP-ENTRY-NOT-FOUND before server or Chrome launch when entry is missing in smoke-dir", async () => {
  const root = mkdtempSync(join(tmpdir(), "bep-entry-missing-"));
  mkdirSync(join(root, "scratch"), { recursive: true });
  mkdirSync(join(root, "dist", "sub"), { recursive: true });
  writeFileSync(join(root, "index.html"), "<html><body>root</body></html>");
  try {
    let spawnCalled = false;
    const atRootHint = await runBrowserSmokeProbe(
      { rootDir: root, smokeDir: "scratch", entry: "index.html" },
      { spawnFn: () => { spawnCalled = true; return { status: 0, stdout: JSON.stringify({ state: "ready" }) }; } },
    );
    assert.equal(spawnCalled, false, "must refuse BEP-ENTRY-NOT-FOUND before probing Chrome");
    assert.equal(atRootHint.status, "failed");
    assert.equal(atRootHint.code, "BEP-ENTRY-NOT-FOUND");
    assert.equal(atRootHint.exitCode, 2);
    assert.equal(atRootHint.smokeDir, "scratch");
    assert.equal(atRootHint.entry, "index.html");
    assert.match(atRootHint.detail, /--smoke-dir \./u);
    assert.match(atRootHint.detail, /scratch\//u);

    const dirEntry = await runBrowserSmokeProbe(
      { rootDir: root, smokeDir: "dist", entry: "sub" },
      { spawnFn: () => { spawnCalled = true; return { status: 0, stdout: JSON.stringify({ state: "ready" }) }; } },
    );
    assert.equal(spawnCalled, false, "a directory entry is not a regular file");
    assert.equal(dirEntry.status, "failed");
    assert.equal(dirEntry.code, "BEP-ENTRY-NOT-FOUND");
    assert.equal(dirEntry.exitCode, 2);

    let mockedServerUsed = false;
    const mocked = await runBrowserSmokeProbe(
      { rootDir: root, smokeDir: "scratch", entry: "missing.html" },
      {
        startServerFn: async () => { mockedServerUsed = true; return { url: "http://127.0.0.1:1", stop: async () => {} }; },
        spawnFn: () => ({ status: 0, stdout: JSON.stringify({ state: "package-missing" }) }),
      },
    );
    assert.equal(mockedServerUsed, false, "unavailable Playwright without fallback still short-circuits");
    assert.equal(mocked.code, "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE");

    let browserChecked = false;
    let browserSpawned = false;
    const sysReportPath = "evidence/sys-missing-entry.md";
    const sysMissing = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "scratch", entry: "index.html", reportPath: sysReportPath },
      {
        detectSystemBrowserFn: () => { browserChecked = true; return { available: true, kind: "chrome", executable: "/fake/chrome" }; },
        spawnFn: async () => { browserSpawned = true; return { status: 0, stdout: "", stderr: "" }; },
      },
    );
    assert.equal(browserChecked, false, "runSystemBrowserSmoke must refuse BEP-ENTRY-NOT-FOUND before detecting browser");
    assert.equal(browserSpawned, false, "runSystemBrowserSmoke must not spawn browser when entry is absent");
    assert.equal(existsSync(join(root, sysReportPath)), false, "runSystemBrowserSmoke must not write report on BEP-ENTRY-NOT-FOUND");
    assert.equal(sysMissing.status, "failed");
    assert.equal(sysMissing.code, "BEP-ENTRY-NOT-FOUND");
    assert.equal(sysMissing.exitCode, 1);
    assert.equal(sysMissing.smokeDir, "scratch");
    assert.equal(sysMissing.entry, "index.html");
    assert.match(sysMissing.detail, /Found index\.html at --root; pass --smoke-dir \./u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C107-M3: WSL /mnt/<drive>/*.exe direct fallback command omits broken relative --user-data-dir and prefers wrapperCommand", () => {
  const wslWin = detectSystemBrowser({
    env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/usr/bin" },
    platform: "linux",
    existsSyncFn: (c) => c === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
  });
  assert.equal(wslWin.available, true);
  assert.doesNotMatch(wslWin.command, /--user-data-dir/u);
  assert.match(wslWin.command, /^"\/mnt\/c\/Program Files\/Google\/Chrome\/Application\/chrome\.exe" --headless --disable-gpu --dump-dom <url>$/u);

  const root = mkdtempSync(join(tmpdir(), "bep-wsl-cmd-"));
  try {
    const preflight = preflightBrowserEvidence({ rootDir: root }, {
      env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/usr/bin" },
      platform: "linux",
      existsSyncFn: (c) => c === "/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe",
    });
    assert.equal(preflight.systemBrowserFallback.available, true);
    assert.doesNotMatch(preflight.systemBrowserFallback.command, /--user-data-dir/u);
    assert.match(preflight.detail, /preferred/iu);
    assert.ok(preflight.detail.indexOf(preflight.systemBrowserFallback.wrapperCommand) < preflight.detail.indexOf(preflight.systemBrowserFallback.command));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C107-M3: browser-verifier.md clarifies --smoke-dir, --entry, --system-browser-smoke, host-path prohibition, and runner-neutral tools", () => {
  const tplText = readFileSync(new URL("../templates/prompts/browser-verifier.md", import.meta.url), "utf8");
  assert.match(tplText, /`--smoke-dir <dir>` MUST be the directory containing `\{\{PRODUCT_ENTRY\}\}`/u);
  assert.match(tplText, /NEVER `scratch\/` or `\/tmp\/`/u);
  assert.match(tplText, /--entry/u);
  assert.match(tplText, /--system-browser-smoke/u);
  assert.match(tplText, /GUARD-EVIDENCE-HOST-PATH/u);
  assert.match(tplText, /Read.*read_file/u);
  assert.match(tplText, /Write.*write_file/u);
  assert.match(tplText, /Plugin root.*\{\{PLUGIN_ROOT\}\}/u);
  assert.match(tplText, /find \//u);
  const agentText = readFileSync(new URL("../agents/browser-verifier.md", import.meta.url), "utf8");
  assert.match(agentText, /find \//u);
  assert.match(tplText, /apply_patch/u);
  assert.match(tplText, /codex-subagent-sandbox-loopback-blocked/u);
  assert.match(tplText, /commit-pipeline-owned\.mjs --agent/u);
  assert.match(agentText, /apply_patch/u);
  assert.match(agentText, /codex-subagent-sandbox-loopback-blocked/u);
  assert.doesNotMatch(tplText, /^## Antigravity \/ runner tool rules/mu);
});

test("C107-W2: on WSL2 with snapd socket and writable runtime dir, detectSystemBrowser admits Snap Chromium while still skipping when /run/user/<uid> is unwritable", () => {
  const wslSnapdAllowed = detectSystemBrowser({
    env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/usr/bin:/snap/bin" },
    platform: "linux",
    existsSyncFn: (c) => c === "/run/snapd.socket" || c === "/snap/bin/chromium" || c === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    accessSyncFn: () => {},
    getuidFn: () => 1000,
  });
  assert.equal(wslSnapdAllowed.available, true);
  assert.equal(wslSnapdAllowed.kind, "chromium");
  assert.equal(wslSnapdAllowed.executable, "/snap/bin/chromium");

  const wslSnapdUnwritable = detectSystemBrowser({
    env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/usr/bin:/snap/bin" },
    platform: "linux",
    hasSnapd: true,
    existsSyncFn: (c) => c === "/snap/bin/chromium" || c === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    accessSyncFn: () => { throw new Error("EACCES"); },
    getuidFn: () => 1000,
  });
  assert.equal(wslSnapdUnwritable.available, true);
  assert.equal(wslSnapdUnwritable.kind, "chrome");
  assert.equal(wslSnapdUnwritable.executable, "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe");
  assert.ok(wslSnapdUnwritable.snapSkipped.includes("/snap/bin/chromium"));
  assert.match(wslSnapdUnwritable.note ?? "", /\/run\/user/u);
});

test("C107-W2: detectSystemBrowserCandidates orders candidates and smoke wrappers fall back to next candidate when earlier candidate returns empty DOM", async () => {
  assert.equal(typeof bepModule.detectSystemBrowserCandidates, "function");
  const sysDeps = {
    env: { WSL_DISTRO_NAME: "Ubuntu", PATH: "/snap/bin:/usr/bin" },
    platform: "linux",
    hasSnapd: true,
    existsSyncFn: (c) => c === "/snap/bin/chromium" || c === "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    accessSyncFn: () => {},
    getuidFn: () => 1000,
  };
  const collected = bepModule.detectSystemBrowserCandidates(sysDeps);
  assert.deepEqual(
    collected.candidates.map((c) => c.executable),
    ["/snap/bin/chromium", "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe"],
  );

  const root = mkdtempSync(join(tmpdir(), "bep-multi-fallback-"));
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "index.html"), "<html><title>Multi</title><body>ok</body></html>");
  try {
    const triedSmoke = [];
    const smokeRes = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "dist", reportPath: "evidence/multi-smoke.md" },
      {
        systemBrowserDeps: sysDeps,
        wslWinTempMount: null,
        spawnFn: async (exe) => {
          triedSmoke.push(exe);
          if (exe === "/snap/bin/chromium") return { status: 0, error: null, stdout: "", stderr: "snap failed" };
          return { status: 0, error: null, stdout: "<html><title>Multi</title><body>ok</body></html>", stderr: "" };
        },
      },
    );
    assert.deepEqual(triedSmoke, ["/snap/bin/chromium", "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe"]);
    assert.equal(smokeRes.status, "passed");
    assert.equal(smokeRes.code, "BEP-SYSTEM-SMOKE-PASSED");
    assert.equal(smokeRes.browserKind, "chrome");
    assert.ok(smokeRes.domBytes > 0);

    const triedProbe = [];
    const probeRes = await runBrowserSmokeProbe(
      { rootDir: root, smokeDir: "dist", entry: "index.html" },
      {
        allowSystemBrowserFallback: true,
        systemBrowserDeps: sysDeps,
        wslWinTempMount: null,
        spawnFn: async (exe) => {
          if (exe === process.execPath) return { status: 0, stdout: JSON.stringify({ state: "package-missing" }) };
          triedProbe.push(exe);
          if (exe === "/snap/bin/chromium") return { status: 1, error: null, stdout: "", stderr: "crash" };
          return { status: 0, error: null, stdout: "<html><body>fallback-ok</body></html>", stderr: "" };
        },
      },
    );
    assert.deepEqual(triedProbe, ["/snap/bin/chromium", "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe"]);
    assert.equal(probeRes.status, "system-browser-fallback");
    assert.equal(probeRes.code, "BEP-SYSTEM-BROWSER-FALLBACK-PASSED");
    assert.equal(probeRes.browserKind, "chrome");
    assert.ok(probeRes.renderedDomBytes > 0);

    // CL-17: Sandbox setsockopt/EPERM failure surfaces explicit host-boundary escalation hint.
    const sandboxFail = await bepModule.runSystemBrowserSmoke(
      { rootDir: root, smokeDir: "dist", reportPath: "evidence/sandbox-smoke.md" },
      {
        systemBrowserDeps: sysDeps,
        wslWinTempMount: null,
        spawnFn: async () => ({ status: 133, error: null, stdout: "", stderr: "ERROR:third_party/crashpad/util/linux/socket.cc:45 setsockopt: Operation not permitted (1)" }),
      },
    );
    assert.equal(sandboxFail.status, "failed");
    assert.match(sandboxFail.detail, /require_escalated/u);
    assert.match(readFileSync(join(root, "evidence/sandbox-smoke.md"), "utf8"), /require_escalated/u);

    // C114 P0-E: actionable --smoke-dir hints on missing smoke-dir and missing entry with child build dir detection.
    const missingDir = await bepModule.runSystemBrowserSmoke({ rootDir: root, smokeDir: "scratch/tmp", reportPath: "evidence/scratch-smoke.md" });
    assert.equal(missingDir.status, "unavailable");
    assert.equal(missingDir.code, "BEP-INPUT-INVALID");
    assert.match(missingDir.detail, /never scratch\//u);
    assert.match(missingDir.detail, /--smoke-dir dist --entry index\.html/u);

    const missingEntry = await bepModule.runSystemBrowserSmoke({ rootDir: root, smokeDir: ".", entry: "index.html", reportPath: "evidence/root-smoke.md" });
    assert.equal(missingEntry.status, "failed");
    assert.equal(missingEntry.code, "BEP-ENTRY-NOT-FOUND");
    assert.match(missingEntry.detail, /--smoke-dir dist --entry index\.html/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

if (completionCases.length !== 37) throw new Error("Required completion declared case count drift");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openCompletionDescriptor(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: completionCases, fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
