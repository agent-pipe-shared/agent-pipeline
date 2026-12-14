#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/**
 * Read-only browser-evidence capability check.
 *
 * This deliberately probes a locally installed Playwright package and its
 * Chromium launch without running a product test, installing packages, or
 * downloading a browser.  A browser test failure belongs to the consumer's
 * Verify receipt; this preflight reports only whether that class of evidence
 * was available before the test began.  A declared fallback remains a
 * non-zero degraded result: an ordinary CI step must not silently turn it
 * into a successful browser-E2E claim.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readFile, readFileSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { detectSystemBrowser as baseDetectSystemBrowser, playwrightInstallCommand } from "../lib/browser-capability-readback.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { spawnSyncClosed } from "../lib/sync-process.mjs";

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

function systemBrowserCommand(executable, { platform = process.platform, userDataDir = "scratch/browser-profile" } = {}) {
  const quoted = /\s/u.test(executable) ? `"${executable}"` : executable;
  if (platform === "linux" && /^\/mnt\/[a-z]\/.*\.exe$/iu.test(String(executable ?? ""))) return `${quoted} --headless --disable-gpu --dump-dom <url>`;
  const profileArg = /\s/u.test(userDataDir) ? `"--user-data-dir=${userDataDir}"` : `--user-data-dir=${userDataDir}`;
  return `${quoted} --headless --disable-gpu ${profileArg} --dump-dom <url>`;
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

/**
 * Detect an installed system Chromium, Chrome, or Edge binary as a lightweight
 * headless `--dump-dom` fallback when Playwright is absent. Under WSL or sandboxed
 * Linux (unwritable `/run/user/<uid>`), excludes Snap-wrapped Chromium binaries and
 * prefers non-snap Linux or Windows `/mnt/c/...` browsers.
 */
export function detectSystemBrowser({
  env = process.env, platform = process.platform, existsSyncFn = existsSync, findSystemBrowserFn = null,
  readFileSyncFn = readFileSync, realpathSyncFn = realpathSync, procVersion = null, isWsl = null,
  accessSyncFn = accessSync, getuidFn = process.getuid,
} = {}) {
  if (typeof findSystemBrowserFn === "function") {
    const hit = baseDetectSystemBrowser({ env, platform, existsSyncFn, findSystemBrowserFn });
    return hit.available ? Object.freeze({ ...hit, command: systemBrowserCommand(hit.executable, { platform }) }) : hit;
  }
  const wsl = typeof isWsl === "boolean" ? isWsl : isWslHost({ env, platform, readFileSyncFn, procVersion });
  if (platform !== "linux") {
    const hit = baseDetectSystemBrowser({ env, platform, existsSyncFn });
    return hit.available ? Object.freeze({ ...hit, command: systemBrowserCommand(hit.executable, { platform }) }) : hit;
  }

  const pathDirs = String(env?.PATH ?? "").split(":").filter(Boolean);
  const candidates = [];
  for (const [kind, names] of [
    ["chromium", ["chromium", "chromium-browser"]],
    ["chrome", ["google-chrome", "google-chrome-stable", "chrome"]],
    ["edge", ["microsoft-edge", "microsoft-edge-stable", "msedge"]],
  ]) {
    for (const dir of pathDirs) for (const name of names) candidates.push([kind, join(dir, name)]);
  }
  if (env === process.env) candidates.push(["chromium", "/snap/bin/chromium"]);
  if (wsl) candidates.push(...WSL_WINDOWS_BROWSER_CANDIDATES);

  const defaultExists = existsSyncFn === existsSync;
  const skipSnap = wsl || !isLinuxSnapRuntimeWritable({ accessSyncFn, getuidFn });
  const snapNote = wsl ? WSL_SNAP_NOTE : LINUX_SNAP_NOTE;
  const snapSkipped = [];
  for (const [kind, candidate] of candidates) {
    try {
      if (!existsSyncFn(candidate)) continue;
      if (defaultExists && !statSync(candidate).isFile()) continue;
      if (skipSnap && isSnapChromiumBinary(candidate, { readFileSyncFn, realpathSyncFn })) {
        if (!snapSkipped.includes(candidate)) snapSkipped.push(candidate);
        continue;
      }
      return Object.freeze({
        available: true, kind, executable: candidate, command: systemBrowserCommand(candidate, { platform }),
        ...(snapSkipped.length > 0 ? { snapSkipped, note: snapNote } : {}),
      });
    } catch {}
  }
  if (snapSkipped.length > 0) {
    return Object.freeze({ ...SYSTEM_BROWSER_UNAVAILABLE, snapSkipped, note: snapNote });
  }
  return SYSTEM_BROWSER_UNAVAILABLE;
}

export const BROWSER_EVIDENCE_PREFLIGHT_SCHEMA = "pipeline.browser-evidence-preflight.v1";
export const BROWSER_EVIDENCE_CLASSES = Object.freeze(["static", "offline-behaviour", "browser-e2e"]);
const DEFAULT_VIEWPORTS = Object.freeze([{ width: 390, height: 844 }, { width: 1024, height: 768 }]);
const VIEWPORT_RE = /^\d{2,4}x\d{2,4}$/u;
const MAX_VIEWPORTS = 8;

const PLAYWRIGHT_PROBE = String.raw`
const fs = require("node:fs");
void (async () => { try {
  let playwright = null;
  for (const packageName of ["@playwright/test", "playwright"]) {
    try {
      playwright = require(packageName);
      break;
    } catch (error) {
      if (!error || error.code !== "MODULE_NOT_FOUND") throw error;
    }
  }
  if (playwright === null) {
    process.stdout.write(JSON.stringify({ state: "package-missing" }));
  } else {
    const executablePath = playwright.chromium?.executablePath?.();
    if (typeof executablePath !== "string" || executablePath.length === 0 || typeof playwright.chromium.launch !== "function") {
      process.stdout.write(JSON.stringify({ state: "probe-invalid" }));
    } else if (!fs.existsSync(executablePath)) {
      process.stdout.write(JSON.stringify({ state: "browser-missing" }));
    } else {
      try {
        const browser = await playwright.chromium.launch({ headless: true, timeout: 10000 });
        await browser.close();
        process.stdout.write(JSON.stringify({ state: "ready" }));
      } catch (error) {
        const reason = String(error?.message ?? "");
        const state = /error while loading shared libraries|Host system is missing dependencies/u.test(reason)
          ? "host-dependency-missing" : "browser-launch-failed";
        process.stdout.write(JSON.stringify({ state }));
      }
    }
  }
} catch {
  process.stdout.write(JSON.stringify({ state: "probe-error" }));
} })();
`;

function unavailable(code, detail, { requiredEvidence, fallbackEvidence } = {}) {
  return Object.freeze({
    schema: BROWSER_EVIDENCE_PREFLIGHT_SCHEMA,
    status: "unavailable",
    code,
    requiredEvidence,
    fallbackEvidence,
    observedEvidence: "browser-e2e",
    selectedEvidence: null,
    testExecuted: false,
    installAttempted: false,
    detail,
    exitCode: 2,
  });
}

function probePlaywrightBrowser(rootDir, { spawnFn = spawnSyncClosed } = {}) {
  let result;
  try {
    result = spawnFn(process.execPath, ["-e", PLAYWRIGHT_PROBE], {
      cwd: rootDir,
      encoding: "utf8",
      shell: false,
      outputThroughFiles: true,
      timeout: 20_000,
    });
  } catch {
    return { state: "probe-error" };
  }
  if (result?.status !== 0 || result?.error) return { state: "probe-error" };
  try {
    const parsed = JSON.parse(String(result.stdout ?? ""));
    return parsed && typeof parsed === "object" && typeof parsed.state === "string"
      ? parsed
      : { state: "probe-error" };
  } catch {
    return { state: "probe-error" };
  }
}

function validRequiredEvidenceClass(value) {
  return BROWSER_EVIDENCE_CLASSES.includes(value);
}

function validFallbackEvidenceClass(value) {
  return value === null || BROWSER_EVIDENCE_CLASSES.includes(value);
}

/**
 * Evaluate the declared browser-evidence requirement without launching tests.
 * A declared weaker fallback is visible as `degraded`, rather than allowing a
 * caller to represent unavailable browser proof as a successful browser run.
 */
export function preflightBrowserEvidence({ rootDir = process.cwd(), requiredEvidence = "browser-e2e", fallbackEvidence = null } = {}, deps = {}) {
  if (typeof rootDir !== "string" || rootDir.trim() === "" || !validRequiredEvidenceClass(requiredEvidence) || !validFallbackEvidenceClass(fallbackEvidence)) {
    return unavailable("BEP-INPUT-INVALID", "root and evidence classes must be valid", { requiredEvidence, fallbackEvidence });
  }
  if (fallbackEvidence === "browser-e2e") {
    return unavailable("BEP-FALLBACK-INVALID", "a fallback must be weaker than browser-e2e", { requiredEvidence, fallbackEvidence });
  }
  if (requiredEvidence !== "browser-e2e") {
    if (fallbackEvidence !== null) {
      return unavailable("BEP-FALLBACK-UNUSED", `a fallback is valid only when browser-e2e is required: --fallback-evidence ${fallbackEvidence} was given with --required-evidence ${requiredEvidence}, which needs no browser, and a fallback replaces only a browser-e2e run that cannot be produced; repair: drop --fallback-evidence (a ${requiredEvidence} run needs none), or, when the acceptance needs a real browser, rerun with --required-evidence browser-e2e (the default) so the fallback is the declared weaker substitute, recorded as degraded and never as a browser run`, { requiredEvidence, fallbackEvidence });
    }
    return Object.freeze({
      schema: BROWSER_EVIDENCE_PREFLIGHT_SCHEMA,
      status: "ready",
      code: "BEP-DECLARED-NON-BROWSER",
      requiredEvidence,
      fallbackEvidence,
      observedEvidence: null,
      selectedEvidence: requiredEvidence,
      testExecuted: false,
      installAttempted: false,
      detail: "The declared evidence class does not require a browser capability probe.",
      exitCode: 0,
    });
  }

  let uf = {};
  try { const s = detectUndeclaredPlaywrightImports(rootDir); if (!s.declared && s.importingFiles.length > 0) uf = { undeclaredPlaywrightImports: s.importingFiles, undeclaredPlaywrightWarning: `Playwright is imported in ${s.importingFiles.join(", ")} without being declared in package.json.` }; } catch {}
  const observed = probePlaywrightBrowser(resolve(rootDir), deps);
  if (observed.state === "ready") {
    return Object.freeze({
      schema: BROWSER_EVIDENCE_PREFLIGHT_SCHEMA,
      status: "ready",
      code: "BEP-BROWSER-E2E-READY",
      requiredEvidence,
      fallbackEvidence,
      observedEvidence: "browser-e2e",
      selectedEvidence: "browser-e2e",
      testExecuted: false,
      installAttempted: false,
      detail: "Playwright launched and closed its local Chromium browser; no product test was run by this preflight.",
      ...uf,
      exitCode: 0,
    });
  }
  const install = observed.state === "package-missing" ? playwrightInstallCommand(resolve(rootDir)) : null;
  const installFields = install === null ? {} : { installCommand: install.command };
  const installSentence = install === null ? "" : ` Install command${install.pinned ? "" : " (this project pins no Playwright version)"}: ${install.command} (shown, never run).`;
  const systemBrowserFallback = deps.probeSystemBrowser === false
    ? Object.freeze({ available: false, kind: null, executable: null, command: null })
    : detectSystemBrowser({ env: deps.env, platform: deps.platform, existsSyncFn: deps.existsSyncFn, findSystemBrowserFn: deps.findSystemBrowserFn, readFileSyncFn: deps.readFileSyncFn, realpathSyncFn: deps.realpathSyncFn, procVersion: deps.procVersion, isWsl: deps.isWsl });
  const wrapperCommand = "node <plugin-root>/scripts/browser-evidence-preflight.mjs --root <repo> --smoke-dir <dir> --entry index.html --system-browser-smoke specs/<feature>/evidence/browser-smoke-report.md";
  const preflightSystemFallback = systemBrowserFallback.available === true
    ? Object.freeze({ ...systemBrowserFallback, wrapperCommand })
    : systemBrowserFallback;
  const systemFallbackSentence = systemBrowserFallback.available
    ? ` System ${systemBrowserFallback.kind} headless fallback available; preferred shell-free wrapper: ${wrapperCommand} (never run \`& <browser>\` in PowerShell 5; direct fallback command: ${systemBrowserFallback.command}).`
    : systemBrowserFallback.note ? ` ${systemBrowserFallback.note}.` : "";
  if (fallbackEvidence !== null) {
    return Object.freeze({
      ...installFields,
      ...uf,
      schema: BROWSER_EVIDENCE_PREFLIGHT_SCHEMA,
      status: "degraded",
      code: "BEP-BROWSER-E2E-UNAVAILABLE-FALLBACK-DECLARED",
      requiredEvidence,
      fallbackEvidence,
      observedEvidence: null,
      selectedEvidence: fallbackEvidence,
      testExecuted: false,
      installAttempted: false,
      systemBrowserFallback: preflightSystemFallback,
      detail: `Browser E2E is unavailable (${observed.state}); the caller explicitly selected ${fallbackEvidence} evidence instead.${systemFallbackSentence}`,
      evidenceNote: UNAVAILABLE_NOTE,
      exitCode: 2,
    });
  }
  const code = observed.state === "package-missing"
    ? "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE"
    : observed.state === "browser-missing"
      ? "BEP-CHROMIUM-UNAVAILABLE"
      : observed.state === "host-dependency-missing"
        ? "BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE"
        : observed.state === "browser-launch-failed"
          ? "BEP-CHROMIUM-LAUNCH-UNAVAILABLE"
          : "BEP-BROWSER-PROBE-FAILED";
  return Object.freeze({
    ...unavailable(code, `Browser E2E is unavailable before any test ran (${observed.state}).${installSentence}${systemFallbackSentence}`, { requiredEvidence, fallbackEvidence }),
    ...installFields,
    ...uf,
    systemBrowserFallback: preflightSystemFallback,
    fallbackGuidance: fallbackGuidance(resolve(rootDir)),
    exitCode: 1,
  });
}

// C72 W2-RT2 (C12/C19): the sanctioned substitute for a static app is named instead of leaving `fallbackEvidence: null`
// with nothing to do. It is guidance: the caller still declares the fallback, and the result stays degraded and non-zero.
// C73 S5c (Claude greenfield 2026-11-30, 070_15): the way forward is named as FULL commands with the classes a fallback accepts (derived from BROWSER_EVIDENCE_CLASSES, never browser-e2e itself), and the evidence note: a browser
// check that could not run is recorded as UNAVAILABLE in a report under the feature's evidence folder (the browser-verifier report path of templates/prompts/browser-verifier.md), never as passed.
const UNAVAILABLE_NOTE = "record browser-e2e as UNAVAILABLE, never passed, in a report under specs/<feature>/evidence/ (the browser-verifier report path, templates/prompts/browser-verifier.md) and name every acceptance criterion that stays not browser-verified (only unit-tested or static)";
const fallbackGuidance = (rootDir) => {
  const acceptedFallbackClasses = BROWSER_EVIDENCE_CLASSES.filter((evidenceClass) => evidenceClass !== "browser-e2e");
  return Object.freeze({
    evidenceClass: "static",
    declare: "rerun this preflight with --fallback-evidence static (or offline-behaviour for a local-only behaviour run)",
    acceptedFallbackClasses,
    commands: acceptedFallbackClasses.map((evidenceClass) => `node ${fileURLToPath(import.meta.url)} --root ${rootDir} --fallback-evidence ${evidenceClass}`),
    unavailableNote: UNAVAILABLE_NOTE,
    record: "record the evidence class as static (offline-behaviour when scripted without a browser) and that browser-e2e was unavailable; it is not a browser-e2e claim",
    localServer: "startStaticEvidenceServer({ dir }) serves the static app (its index.html at the root) on 127.0.0.1 with a free port and stop() releases it; call it from a scratch/*.mjs file that imports this script, never from inline node; a Chrome extension refuses file://, so open the printed url instead",
  });
};

/** Starts a throwaway static file server on a free 127.0.0.1 port (never a fixed one: a stale server held the port in the field). Serves only files below `dir`. */
export async function startStaticEvidenceServer({ dir } = {}) {
  const base = resolve(dir);
  const server = createServer((request, response) => {
    let target = null;
    try { target = resolve(base, `.${decodeURIComponent(new URL(request.url, "http://localhost").pathname)}`); } catch { /* malformed url stays null */ }
    // a NUL byte in the path would make readFile throw inside the request handler and leave the request unanswered
    if (target === null || target.includes("\0") || (target !== base && !target.startsWith(`${base}${sep}`))) { response.writeHead(404).end(); return; }
    // C73 G4a (C19): the root of the served app is its index.html; any other directory is not listed.
    if (target === base) target = resolve(base, "index.html");
    readFile(target, (error, bytes) => {
      if (error) { response.writeHead(404).end(); return; }
      response.writeHead(200, { "content-type": CONTENT_TYPES[extname(target)] ?? "application/octet-stream" }).end(bytes);
    });
  });
  await new Promise((done, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", done); });
  return { url: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise((done) => { server.close(() => done()); server.closeAllConnections?.(); }) };
}
const CONTENT_TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
const PW_IMPORT_RE = /(?:from\s+["'](?:@playwright\/test|playwright)["']|require\(\s*["'](?:@playwright\/test|playwright)["']\s*\))/u, PW_EXT_RE = /\.(?:[cm]?[jt]sx?)$/u, SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", "scratch"]);

/** GF16-39: Scan project files for playwright imports missing from package.json. */
export function detectUndeclaredPlaywrightImports(rootDir) {
  const root = resolve(rootDir), importingFiles = []; let declared = false;
  try { const p = JSON.parse(readFileSync(join(root, "package.json"), "utf8")); declared = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].some((s) => p?.[s] && (Object.hasOwn(p[s], "playwright") || Object.hasOwn(p[s], "@playwright/test"))); } catch {}
  for (const st = [root]; st.length > 0 && importingFiles.length < 200;) { const dir = st.pop(); try { for (const e of readdirSync(dir, { withFileTypes: true })) { const f = join(dir, e.name); if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) st.push(f); } else if (e.isFile() && PW_EXT_RE.test(e.name)) try { if (PW_IMPORT_RE.test(readFileSync(f, "utf8"))) importingFiles.push(relative(root, f).split(sep).join("/")); } catch {} } } catch {} }
  return { declared, importingFiles: importingFiles.sort() };
}
/** GF16-39: Machine-generated unavailable browser-verifier report. */
export function renderUnavailableBrowserReport({ preflight, feature = null, criteria = [] } = {}) { return ["# Browser Verifier Report (machine-generated)", "", "Status: UNAVAILABLE", "", ...(typeof feature === "string" && feature.trim() ? [`- Feature: ${feature.trim()}`] : []), `- Preflight schema: ${preflight?.schema ?? BROWSER_EVIDENCE_PREFLIGHT_SCHEMA}`, `- Preflight code: ${preflight?.code ?? "BEP-BROWSER-PROBE-FAILED"}`, `- Required evidence: ${preflight?.requiredEvidence ?? "browser-e2e"}`, `- Selected fallback evidence: ${preflight?.selectedEvidence ?? preflight?.fallbackEvidence ?? "none"}`, `- Detail: ${preflight?.detail ?? "Browser E2E capability is unavailable."}`, ...(typeof preflight?.installCommand === "string" ? [`- Install command (not run): \`${preflight.installCommand}\``] : []), ...(preflight?.systemBrowserFallback?.available === true ? [`- System browser fallback (${preflight.systemBrowserFallback.kind}): \`${preflight.systemBrowserFallback.command}\``] : []), ...(typeof preflight?.systemBrowserFallback?.note === "string" ? [`- System browser fallback note: ${preflight.systemBrowserFallback.note}`] : []), ...(Array.isArray(preflight?.undeclaredPlaywrightImports) && preflight.undeclaredPlaywrightImports.length > 0 ? [`- Undeclared Playwright imports (missing from package.json): ${preflight.undeclaredPlaywrightImports.join(", ")}`] : []), "", "## Unverified Criteria", "", ...(Array.isArray(criteria) && criteria.length > 0 ? criteria.map((c) => `- ${String(c)}: not browser-verified (UNAVAILABLE)`) : ["- None listed; check feature acceptance criteria for browser-E2E coverage."]), ""].join("\n"); }

const PLAYWRIGHT_SMOKE_PROBE = String.raw`
void (async () => {
  const targetUrl = process.argv[1];
  let viewports = [];
  try { viewports = JSON.parse(process.argv[2] || "[]"); } catch { viewports = []; }
  let playwright = null;
  for (const packageName of ["@playwright/test", "playwright"]) {
    try { playwright = require(packageName); break; }
    catch (error) { if (!error || error.code !== "MODULE_NOT_FOUND") throw error; }
  }
  if (!playwright || typeof playwright.chromium?.launch !== "function") {
    process.stdout.write(JSON.stringify({ ok: false, error: "playwright-unavailable", results: [] }));
    return;
  }
  let browser = null;
  try {
    browser = await playwright.chromium.launch({ headless: true, timeout: 10000 });
    const results = [];
    for (const vp of viewports) {
      const consoleErrors = [];
      const pageErrors = [];
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      try {
        const page = await context.newPage();
        page.on("console", (msg) => {
          if (msg.type() === "error") consoleErrors.push(String(msg.text()).slice(0, 500));
        });
        page.on("pageerror", (err) => {
          pageErrors.push(String(err?.message ?? err).slice(0, 500));
        });
        try {
          const response = await page.goto(targetUrl, { waitUntil: "load", timeout: 15000 });
          if (response && response.status() >= 400 && consoleErrors.length === 0) {
            consoleErrors.push("HTTP " + response.status() + " loading " + targetUrl);
          }
          await page.waitForTimeout(200);
        } catch (navError) {
          pageErrors.push(String(navError?.message ?? navError).slice(0, 500));
        }
        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          const body = document.body;
          const horizontalOverflow = Boolean(doc && doc.scrollWidth > window.innerWidth);
          const title = String(document.title || "");
          const bodyTextLength = body && typeof body.innerText === "string" ? body.innerText.trim().length : 0;
          const selector = 'a, button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])';
          const smallInteractiveTargets = [];
          for (const el of document.querySelectorAll(selector)) {
            const style = window.getComputedStyle(el);
            if (style.display === "none" || style.visibility === "hidden") continue;
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) continue;
            if (rect.width < 44 || rect.height < 44) {
              smallInteractiveTargets.push({
                tag: el.tagName.toLowerCase(),
                text: String(el.innerText || el.getAttribute("aria-label") || el.getAttribute("name") || "").trim().slice(0, 80),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              });
              if (smallInteractiveTargets.length >= 25) break;
            }
          }
          return { horizontalOverflow, smallInteractiveTargets, title, bodyTextLength };
        });
        results.push({
          viewport: vp.width + "x" + vp.height,
          width: vp.width,
          height: vp.height,
          consoleErrors,
          pageErrors,
          horizontalOverflow: metrics.horizontalOverflow,
          smallInteractiveTargets: metrics.smallInteractiveTargets,
          title: metrics.title,
          bodyTextLength: metrics.bodyTextLength,
        });
      } finally {
        await context.close();
      }
    }
    process.stdout.write(JSON.stringify({ ok: true, results }));
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, error: String(error?.message ?? error).slice(0, 500), results: [] }));
  } finally {
    if (browser) { try { await browser.close(); } catch {} }
  }
})();
`;

function parseViewports(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const parts = raw.split(",");
  if (parts.length < 1 || parts.length > MAX_VIEWPORTS) return null;
  const parsed = [];
  for (const part of parts) {
    if (!VIEWPORT_RE.test(part)) return null;
    const [wStr, hStr] = part.split("x");
    const width = Number(wStr);
    const height = Number(hStr);
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return null;
    parsed.push({ width, height });
  }
  return parsed;
}

function normalizeViewports(viewports) {
  if (viewports === undefined || viewports === null) return DEFAULT_VIEWPORTS.map((vp) => ({ ...vp }));
  if (typeof viewports === "string") return parseViewports(viewports);
  if (!Array.isArray(viewports) || viewports.length < 1 || viewports.length > MAX_VIEWPORTS) return null;
  const normalized = [];
  for (const item of viewports) {
    if (typeof item === "string") {
      if (!VIEWPORT_RE.test(item)) return null;
      const [wStr, hStr] = item.split("x");
      const width = Number(wStr);
      const height = Number(hStr);
      if (width <= 0 || height <= 0) return null;
      normalized.push({ width, height });
    } else if (item && typeof item === "object" && Number.isInteger(item.width) && Number.isInteger(item.height) && item.width >= 1 && item.width <= 9999 && item.height >= 1 && item.height <= 9999) {
      normalized.push({ width: item.width, height: item.height });
    } else {
      return null;
    }
  }
  return normalized;
}

function isPathWithin(baseDir, targetDir) {
  const rel = relative(baseDir, targetDir);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function resolveSmokeDirectory(rootDir, smokeDir) {
  if (typeof rootDir !== "string" || rootDir.trim() === "" || typeof smokeDir !== "string" || smokeDir.trim() === "" || smokeDir.includes("\0")) {
    return { ok: false, error: unavailable("BEP-INPUT-INVALID", "rootDir and smokeDir must be non-empty paths", { requiredEvidence: "browser-e2e", fallbackEvidence: null }) };
  }
  const resolvedRoot = resolve(rootDir);
  if (!existsSync(resolvedRoot)) {
    return { ok: false, error: unavailable("BEP-INPUT-INVALID", "root directory does not exist", { requiredEvidence: "browser-e2e", fallbackEvidence: null }) };
  }
  const physicalRoot = realpathSync(resolvedRoot);
  const candidateSmoke = resolve(resolvedRoot, smokeDir);
  if (!isPathWithin(resolvedRoot, candidateSmoke)) {
    return { ok: false, error: unavailable("BEP-SMOKE-DIR-OUTSIDE-ROOT", "smoke-dir must resolve inside --root", { requiredEvidence: "browser-e2e", fallbackEvidence: null }) };
  }
  let statEntry = null;
  try { statEntry = lstatSync(candidateSmoke); } catch { statEntry = null; }
  if (statEntry === null) {
    return { ok: false, error: unavailable("BEP-INPUT-INVALID", "smoke-dir does not exist", { requiredEvidence: "browser-e2e", fallbackEvidence: null }) };
  }
  let physicalSmoke;
  try {
    physicalSmoke = realpathSync(candidateSmoke);
  } catch {
    return { ok: false, error: unavailable(statEntry.isSymbolicLink() ? "BEP-SMOKE-DIR-OUTSIDE-ROOT" : "BEP-INPUT-INVALID", "smoke-dir cannot be resolved inside --root", { requiredEvidence: "browser-e2e", fallbackEvidence: null }) };
  }
  if (!isPathWithin(physicalRoot, physicalSmoke)) {
    return { ok: false, error: unavailable("BEP-SMOKE-DIR-OUTSIDE-ROOT", "smoke-dir resolves physically outside --root", { requiredEvidence: "browser-e2e", fallbackEvidence: null }) };
  }
  if (!statSync(physicalSmoke).isDirectory()) {
    return { ok: false, error: unavailable("BEP-INPUT-INVALID", "smoke-dir must be a directory", { requiredEvidence: "browser-e2e", fallbackEvidence: null }) };
  }
  return { ok: true, physicalRoot, physicalSmoke };
}

function normalizeEntryPath(physicalSmoke, entry) {
  const raw = entry === undefined || entry === null ? "index.html" : entry;
  if (typeof raw !== "string" || raw.trim() === "" || raw.includes("\0")) return null;
  const clean = raw.replace(/^\/+/u, "");
  if (clean === "" || !isPathWithin(physicalSmoke, resolve(physicalSmoke, clean))) return null;
  return clean;
}

function spawnAsync(command, args, options = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = options.timeout > 0
      ? setTimeout(() => { timedOut = true; try { child.kill("SIGKILL"); } catch {} }, options.timeout)
      : null;
    child.stdout?.on("data", (chunk) => { if (stdout.length < 1_048_576) stdout += chunk; });
    child.stderr?.on("data", (chunk) => { if (stderr.length < 65_536) stderr += chunk; });
    child.once("error", (error) => {
      if (timer) clearTimeout(timer);
      resolvePromise({ status: null, error, stdout, stderr });
    });
    child.once("close", (status) => {
      if (timer) clearTimeout(timer);
      resolvePromise({
        status,
        error: timedOut ? Object.assign(new Error("smoke probe timed out"), { code: "ETIMEDOUT" }) : null,
        stdout,
        stderr,
      });
    });
  });
}

const winPathToWslMount = (winPath) => {
  const m = /^([a-z]):[/\\](.*)$/iu.exec(String(winPath ?? "").trim());
  if (!m) return null;
  const rest = m[2].replaceAll("\\", "/").replace(/\/+$/u, "");
  return rest ? `/mnt/${m[1].toLowerCase()}/${rest}` : `/mnt/${m[1].toLowerCase()}`;
};
const wslMountToWinPath = (mountPath) => {
  const m = /^\/mnt\/([a-z])\/(.+)$/iu.exec(String(mountPath ?? ""));
  return m ? `${m[1].toUpperCase()}:\\${m[2].replaceAll("/", "\\")}` : null;
};

function resolveWslWinTempMount(driveLetter, deps = {}) {
  if (deps.wslWinTempMount === null) return null;
  const { env = process.env, spawnSyncFn = spawnSync, existsSyncFn = existsSync, accessSyncFn = accessSync } = deps;
  const candidates = [];
  if (typeof deps.wslWinTempMount === "string" && deps.wslWinTempMount.trim() !== "") candidates.push(deps.wslWinTempMount.trim());
  for (const key of ["TEMP", "TMP"]) { const p = winPathToWslMount(env?.[key]); if (p) candidates.push(p); }
  const localAppData = winPathToWslMount(env?.LOCALAPPDATA);
  if (localAppData) candidates.push(`${localAppData}/Temp`);
  try {
    const spawnOpts = { encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"], timeout: 3000 };
    const winTempRes = spawnSyncFn("cmd.exe", ["/c", "echo", "%TEMP%"], spawnOpts);
    const rawWin = winTempRes?.status === 0 ? String(winTempRes.stdout ?? "").trim() : "";
    if (/^[a-z]:[/\\]/iu.test(rawWin)) {
      const wslOut = String(spawnSyncFn("wslpath", ["-u", rawWin], spawnOpts)?.stdout ?? "").trim();
      const resolved = /^\/mnt\/[a-z]\//iu.test(wslOut) ? wslOut : winPathToWslMount(rawWin);
      if (resolved) candidates.push(resolved);
    }
  } catch {}
  const drive = driveLetter.toLowerCase();
  candidates.push(`/mnt/${drive}/Windows/Temp`, `/mnt/${drive}/Temp`);
  for (const c of candidates) {
    if (!/^\/mnt\/[a-z]\/.+$/iu.test(c)) continue;
    try { if (existsSyncFn(c)) { accessSyncFn(c, constants.W_OK | constants.X_OK); return c; } } catch {}
  }
  return null;
}

function createIsolatedScratchProfile(physicalRoot, executable = null, deps = {}) {
  const platform = deps.platform ?? process.platform;
  const winExeMatch = platform === "linux" ? /^\/mnt\/([a-z])\/.*\.exe$/iu.exec(String(executable ?? "")) : null;
  if (winExeMatch) {
    const tempMount = resolveWslWinTempMount(winExeMatch[1], deps);
    const hex = typeof deps.randomHexFn === "function" ? deps.randomHexFn() : randomBytes(4).toString("hex");
    const abs = tempMount ? `${tempMount.replace(/\/+$/u, "")}/pipeline-browser-profile-${process.pid}-${hex}` : null;
    const userDataDir = abs ? wslMountToWinPath(abs) : null;
    if (!abs || !userDataDir) return { rel: null, abs: null, userDataDir: null, cleanup: () => {} };
    try {
      (deps.mkdirSyncFn ?? mkdirSync)(abs, { recursive: true });
      const rmSyncFn = deps.rmSyncFn ?? rmSync;
      return { rel: null, abs, userDataDir, cleanup: () => { try { rmSyncFn(abs, { recursive: true, force: true }); } catch {} } };
    } catch { return { rel: null, abs: null, userDataDir: null, cleanup: () => {} }; }
  }
  const scratchDir = join(physicalRoot, "scratch");
  const scratchExisted = existsSync(scratchDir);
  const isWin32 = platform === "win32";
  const hex = isWin32 ? (typeof deps.randomHexFn === "function" ? deps.randomHexFn() : randomBytes(4).toString("hex")) : "";
  const rel = isWin32 ? `scratch/browser-profile-${process.pid}-${hex}` : `scratch/browser-profile-${process.pid}`;
  const abs = join(physicalRoot, rel);
  mkdirSync(abs, { recursive: true });
  return {
    rel, abs, userDataDir: isWin32 ? abs : rel,
    cleanup: () => { try { rmSync(abs, { recursive: true, force: true }); } catch {} if (!scratchExisted) { try { rmdirSync(scratchDir); } catch {} } },
  };
}

function verifySmokeEntryExists(dirCheck, cleanEntry, smokeRel, deps = {}, exitCode = 2) {
  if (typeof deps.startServerFn === "function") return null;
  let entryIsFile = false;
  try { entryIsFile = statSync(resolve(dirCheck.physicalSmoke, cleanEntry)).isFile(); } catch {}
  if (entryIsFile) return null;
  const rootHint = existsSync(resolve(dirCheck.physicalRoot, cleanEntry)) ? ` Found ${cleanEntry} at --root; pass --smoke-dir . (the directory containing the built entry, not scratch/).` : "";
  return Object.freeze({ ...unavailable("BEP-ENTRY-NOT-FOUND", `Entry file "${cleanEntry}" was not found inside smoke-dir "${smokeRel}".${rootHint}`, { requiredEvidence: "browser-e2e", fallbackEvidence: null }), status: "failed", smokeDir: smokeRel, entry: cleanEntry, exitCode });
}

/**
 * Run a bounded read-only headless Chromium smoke probe over a local static
 * directory inside `rootDir` without writing scratch scripts or inline node.
 */
export async function runBrowserSmokeProbe({ rootDir = process.cwd(), smokeDir, entry = "index.html", viewports } = {}, deps = {}) {
  const dirCheck = resolveSmokeDirectory(rootDir, smokeDir);
  if (!dirCheck.ok) return dirCheck.error;
  const cleanEntry = normalizeEntryPath(dirCheck.physicalSmoke, entry);
  if (cleanEntry === null) {
    return unavailable("BEP-INPUT-INVALID", "entry must be a non-empty relative path inside smoke-dir", { requiredEvidence: "browser-e2e", fallbackEvidence: null });
  }
  const smokeRel = relative(dirCheck.physicalRoot, dirCheck.physicalSmoke).split(sep).join("/") || ".";
  const missingEntry = verifySmokeEntryExists(dirCheck, cleanEntry, smokeRel, deps, 2);
  if (missingEntry !== null) return missingEntry;
  const normalizedViewports = normalizeViewports(viewports);
  if (normalizedViewports === null) {
    return unavailable("BEP-INPUT-INVALID", "viewports must be 1..8 entries matching WxH (e.g. 390x844,1024x768)", { requiredEvidence: "browser-e2e", fallbackEvidence: null });
  }
  const preflightFn = typeof deps.preflightFn === "function" ? deps.preflightFn : preflightBrowserEvidence;
  const preflightDeps = typeof deps.spawnFn === "function" ? { spawnFn: deps.spawnFn } : {};
  const preflight = preflightFn({ rootDir: dirCheck.physicalRoot, requiredEvidence: "browser-e2e" }, preflightDeps);
  const startServerFn = typeof deps.startServerFn === "function" ? deps.startServerFn : startStaticEvidenceServer;
  const spawnRunner = typeof deps.spawnFn === "function" ? deps.spawnFn : spawnAsync;
  if (preflight.status !== "ready") {
    const allowFallback = (deps.allowSystemBrowserFallback === true || typeof deps.detectSystemBrowserFn === "function") && deps.probeSystemBrowser !== false;
    const sys = allowFallback
      ? (typeof deps.detectSystemBrowserFn === "function" ? deps.detectSystemBrowserFn(deps.systemBrowserDeps) : preflight.systemBrowserFallback)
      : null;
    if (!sys?.available) return preflight;
    const server = await startServerFn({ dir: dirCheck.physicalSmoke });
    const profile = createIsolatedScratchProfile(dirCheck.physicalRoot, sys.executable, deps);
    try {
      const targetUrl = `${server.url}/${cleanEntry.split(sep).join("/")}`;
      const browserArgs = ["--headless", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--virtual-time-budget=5000", ...(profile.userDataDir ? [`--user-data-dir=${profile.userDataDir}`] : []), "--dump-dom", targetUrl];
      let res;
      try {
        res = await Promise.resolve(spawnRunner(
          sys.executable,
          browserArgs,
          { cwd: dirCheck.physicalRoot, encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 },
        ));
      } catch (error) {
        res = { status: null, error, stdout: "", stderr: String(error?.message ?? error) };
      }
      const stdout = String(res?.stdout ?? "");
      const passed = res?.status === 0 && !res?.error && /<html\b|<body\b/iu.test(stdout);
      const renderedDomBytes = Buffer.byteLength(stdout, "utf8");
      const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/iu.exec(stdout);
      const title = titleMatch ? titleMatch[1].replace(/\s+/gu, " ").trim() : null;
      const caveat = "static rendered DOM inspection only; Playwright interactivity unavailable";
      return Object.freeze({
        schema: BROWSER_EVIDENCE_PREFLIGHT_SCHEMA,
        status: passed ? "system-browser-fallback" : "failed",
        code: passed ? "BEP-SYSTEM-BROWSER-FALLBACK-PASSED" : "BEP-SYSTEM-SMOKE-FAILED",
        requiredEvidence: "browser-e2e",
        fallbackEvidence: null,
        observedEvidence: "system-browser-smoke",
        selectedEvidence: "system-browser-smoke",
        fallbackUsed: true,
        testExecuted: true,
        installAttempted: false,
        browserKind: sys.kind,
        smokeDir: smokeRel,
        entry: cleanEntry,
        renderedDomBytes,
        title,
        caveat,
        detail: passed
          ? `Playwright unavailable (${preflight.code}); system ${sys.kind} headless DOM fallback rendered ${renderedDomBytes} bytes.`
          : `Playwright unavailable (${preflight.code}); system ${sys.kind} headless DOM fallback failed (status=${res?.status ?? "error"}).${res?.status === 21 ? " Chromium Exit 21 (RESULT_CODE_PROFILE_IN_USE): profile lock / SingletonLock conflict." : ""}`,
        exitCode: passed ? 0 : 1,
      });
    } finally {
      profile.cleanup();
      await server.stop();
    }
  }

  const server = await startServerFn({ dir: dirCheck.physicalSmoke });
  try {
    const targetUrl = `${server.url}/${cleanEntry.split(sep).join("/")}`;
    let probeResult;
    try {
      probeResult = await Promise.resolve(spawnRunner(process.execPath, ["-e", PLAYWRIGHT_SMOKE_PROBE, targetUrl, JSON.stringify(normalizedViewports)], {
        cwd: dirCheck.physicalRoot,
        encoding: "utf8",
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 60_000,
      }));
    } catch (error) {
      probeResult = { status: null, error, stdout: "" };
    }
    let parsed = null;
    if (probeResult?.status === 0 && !probeResult?.error) {
      try { parsed = JSON.parse(String(probeResult.stdout ?? "")); } catch { parsed = null; }
    }
    if (!parsed || parsed.ok !== true || !Array.isArray(parsed.results)) {
      const reason = parsed?.error ?? probeResult?.error?.code ?? probeResult?.error?.message ?? "probe-failed";
      return Object.freeze({
        schema: BROWSER_EVIDENCE_PREFLIGHT_SCHEMA,
        status: "failed",
        code: "BEP-SMOKE-PROBE-ERROR",
        requiredEvidence: "browser-e2e",
        fallbackEvidence: null,
        observedEvidence: "browser-e2e",
        selectedEvidence: "browser-e2e",
        testExecuted: false,
        installAttempted: false,
        smokeDir: smokeRel,
        entry: cleanEntry,
        viewports: normalizedViewports,
        results: [],
        detail: `Playwright Chromium smoke probe failed to complete (${reason}).`,
        exitCode: 1,
      });
    }
    const allClean = parsed.results.every((vp) => Array.isArray(vp.consoleErrors) && vp.consoleErrors.length === 0 && Array.isArray(vp.pageErrors) && vp.pageErrors.length === 0);
    return Object.freeze({
      schema: BROWSER_EVIDENCE_PREFLIGHT_SCHEMA,
      status: allClean ? "passed" : "failed",
      code: allClean ? "BEP-SMOKE-PROBE-PASSED" : "BEP-SMOKE-PROBE-FAILED",
      requiredEvidence: "browser-e2e",
      fallbackEvidence: null,
      observedEvidence: "browser-e2e",
      selectedEvidence: "browser-e2e",
      testExecuted: true,
      installAttempted: false,
      smokeDir: smokeRel,
      entry: cleanEntry,
      viewports: normalizedViewports,
      results: parsed.results,
      detail: allClean
        ? `Playwright Chromium smoke probe passed across ${parsed.results.length} viewport(s) with 0 console/page errors.`
        : `Playwright Chromium smoke probe detected console/page errors across ${parsed.results.length} viewport(s).`,
      exitCode: allClean ? 0 : 1,
    });
  } finally {
    await server.stop();
  }
}

function resolveReportPath(physicalRoot, reportPath) {
  if (typeof reportPath !== "string" || reportPath.trim() === "" || reportPath.includes("\0")) return null;
  if (reportPath.split(/[/\\]/u).includes("..")) return null;
  const candidate = resolve(physicalRoot, reportPath);
  if (candidate === physicalRoot || !isPathWithin(physicalRoot, candidate)) return null;
  const rel = relative(physicalRoot, candidate);
  let cursor = physicalRoot;
  const parts = rel.split(sep);
  for (let i = 0; i < parts.length; i += 1) {
    cursor = join(cursor, parts[i]);
    try {
      const info = lstatSync(cursor);
      if (info.isSymbolicLink()) return null;
      if (i < parts.length - 1 && !info.isDirectory()) return null;
      if (i === parts.length - 1 && !info.isFile()) return null;
    } catch (err) {
      if (err?.code !== "ENOENT") return null;
      break;
    }
  }
  return { absolute: candidate, rel: rel.split(sep).join("/") };
}

/**
 * Shell-free headless system browser DOM smoke wrapper against a loopback static
 * server over `smokeDir`, writing a bounded markdown report to `reportPath`.
 */
export async function runSystemBrowserSmoke({ rootDir = process.cwd(), smokeDir, entry = "index.html", reportPath } = {}, deps = {}) {
  const dirCheck = resolveSmokeDirectory(rootDir, smokeDir);
  if (!dirCheck.ok) return dirCheck.error;
  const cleanEntry = normalizeEntryPath(dirCheck.physicalSmoke, entry);
  if (cleanEntry === null) {
    return unavailable("BEP-INPUT-INVALID", "entry must be a non-empty relative path inside smoke-dir", { requiredEvidence: "browser-e2e", fallbackEvidence: null });
  }
  const reportCheck = resolveReportPath(dirCheck.physicalRoot, reportPath);
  if (reportCheck === null) {
    return unavailable("BEP-INPUT-INVALID", "report-path must resolve strictly inside --root without .. or symlink escape", { requiredEvidence: "browser-e2e", fallbackEvidence: null });
  }
  const smokeRel = relative(dirCheck.physicalRoot, dirCheck.physicalSmoke).split(sep).join("/") || ".";
  const missingEntry = verifySmokeEntryExists(dirCheck, cleanEntry, smokeRel, deps, 1);
  if (missingEntry !== null) return missingEntry;
  const sys = (typeof deps.detectSystemBrowserFn === "function" ? deps.detectSystemBrowserFn : detectSystemBrowser)(deps.systemBrowserDeps);
  if (!sys?.available) {
    return Object.freeze({
      schema: BROWSER_EVIDENCE_PREFLIGHT_SCHEMA,
      status: "unavailable",
      code: "BEP-SYSTEM-BROWSER-UNAVAILABLE",
      requiredEvidence: "browser-e2e",
      fallbackEvidence: null,
      observedEvidence: "system-browser-smoke",
      selectedEvidence: null,
      testExecuted: false,
      installAttempted: false,
      browserKind: null,
      smokeDir: smokeRel,
      entry: cleanEntry,
      reportPath: reportCheck.rel,
      detail: sys?.note ? `No system browser available for headless DOM smoke. ${sys.note}` : "No system Chromium, Chrome, or Edge binary was found for headless DOM smoke.",
      exitCode: 1,
    });
  }
  const startServerFn = typeof deps.startServerFn === "function" ? deps.startServerFn : startStaticEvidenceServer;
  const server = await startServerFn({ dir: dirCheck.physicalSmoke });
  const profile = createIsolatedScratchProfile(dirCheck.physicalRoot, sys.executable, deps);
  try {
    const targetUrl = `${server.url}/${cleanEntry.split(sep).join("/")}`;
    const browserArgs = ["--headless", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--virtual-time-budget=5000", ...(profile.userDataDir ? [`--user-data-dir=${profile.userDataDir}`] : []), "--dump-dom", targetUrl];
    const spawnRunner = typeof deps.spawnFn === "function" ? deps.spawnFn : spawnAsync;
    let res;
    try {
      res = await Promise.resolve(spawnRunner(
        sys.executable,
        browserArgs,
        { cwd: dirCheck.physicalRoot, encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 },
      ));
    } catch (error) {
      res = { status: null, error, stdout: "", stderr: String(error?.message ?? error) };
    }
    const stdout = String(res?.stdout ?? "");
    const stderr = String(res?.stderr ?? "");
    const passed = res?.status === 0 && !res?.error && /<html\b|<body\b/iu.test(stdout);
    const domBytes = Buffer.byteLength(stdout, "utf8");
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/iu.exec(stdout);
    const title = titleMatch ? titleMatch[1].replace(/\s+/gu, " ").trim() : null;
    const stderrExcerpt = stderr.replace(/\s+/gu, " ").trim().slice(0, 400);
    mkdirSync(dirname(reportCheck.absolute), { recursive: true });
    if (!isPathWithin(dirCheck.physicalRoot, realpathSync(dirname(reportCheck.absolute)))) {
      return unavailable("BEP-INPUT-INVALID", "report-path parent resolves outside --root", { requiredEvidence: "browser-e2e", fallbackEvidence: null });
    }
    const lines = [
      "# System Browser Smoke Report",
      "",
      passed ? "Status: PASSED (system-browser-dump-dom)" : "Status: FAILED",
      "",
      `- Browser kind: ${sys.kind}`,
      `- Smoke dir: ${smokeRel}`,
      `- Entry: ${cleanEntry}`,
      `- DOM bytes: ${domBytes}`,
      `- Title: ${title ?? "(none)"}`,
      ...(!passed ? [`- Exit status: ${res?.status ?? "error"}${res?.error?.code ? ` (${res.error.code})` : ""}`] : []),
      ...(!passed && res?.status === 21 ? ["- Diagnostic: Chromium Exit 21 (RESULT_CODE_PROFILE_IN_USE): profile lock / SingletonLock conflict (on WSL with Windows browsers, use a writable /mnt/<drive> NTFS temp profile)."] : []),
      ...(!passed && stderrExcerpt ? [`- Stderr excerpt: ${stderrExcerpt}`] : []),
      "",
      passed
        ? "Static DOM render smoke verified via system browser (Playwright interactive E2E unavailable on this host)."
        : "Browser check: not executed (system-browser smoke failed).",
      "",
    ];
    writeFileSync(reportCheck.absolute, lines.join("\n"), "utf8");
    const detail = passed
      ? `System ${sys.kind} headless DOM smoke passed (${domBytes} bytes rendered) and wrote report to ${reportCheck.rel}.`
      : `System ${sys.kind} headless DOM smoke failed (status=${res?.status ?? "error"}, domBytes=${domBytes}); report written to ${reportCheck.rel}.${res?.status === 21 ? " Chromium Exit 21 (RESULT_CODE_PROFILE_IN_USE): profile lock / SingletonLock conflict." : ""}`;
    return Object.freeze({
      schema: BROWSER_EVIDENCE_PREFLIGHT_SCHEMA,
      status: passed ? "passed" : "failed",
      code: passed ? "BEP-SYSTEM-SMOKE-PASSED" : "BEP-SYSTEM-SMOKE-FAILED",
      requiredEvidence: "browser-e2e",
      fallbackEvidence: null,
      observedEvidence: "system-browser-smoke",
      selectedEvidence: "system-browser-smoke",
      testExecuted: true,
      installAttempted: false,
      browserKind: sys.kind,
      smokeDir: smokeRel,
      entry: cleanEntry,
      reportPath: reportCheck.rel,
      domBytes,
      title,
      detail,
      exitCode: passed ? 0 : 1,
    });
  } finally {
    profile.cleanup();
    await server.stop();
  }
}

export function parseBrowserEvidencePreflightArgs(argv) {
  const values = { rootDir: process.cwd(), requiredEvidence: "browser-e2e", fallbackEvidence: null, emitUnavailable: null };
  if (argv.length % 2 !== 0) return null;
  const seen = new Set();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (typeof value !== "string" || value === "" || seen.has(flag)) return null;
    seen.add(flag);
    if (flag === "--root") values.rootDir = value;
    else if (flag === "--required-evidence") values.requiredEvidence = value;
    else if (flag === "--fallback-evidence") values.fallbackEvidence = value;
    else if (flag === "--emit-unavailable") values.emitUnavailable = value;
    else if (flag === "--smoke-dir") values.smokeDir = value;
    else if (flag === "--entry") values.entry = value;
    else if (flag === "--system-browser-smoke") values.systemBrowserSmoke = value;
    else if (flag === "--viewports") {
      const parsedViewports = parseViewports(value);
      if (parsedViewports === null) return null;
      values.viewports = parsedViewports;
    } else return null;
  }
  if (values.systemBrowserSmoke !== undefined && (typeof values.smokeDir !== "string" || values.systemBrowserSmoke.trim() === "" || values.systemBrowserSmoke.includes("\0"))) {
    return null;
  }
  return values;
}

const USAGE = "usage: browser-evidence-preflight.mjs [--root <project-dir>] [--required-evidence static|offline-behaviour|browser-e2e] [--fallback-evidence static|offline-behaviour] [--emit-unavailable <report-path>] [--smoke-dir <dir>] [--entry <file>] [--viewports <W1xH1,W2xH2>] [--system-browser-smoke <report-path>] (flag/value pairs; reads only, probes a local Playwright Chromium and optional loopback static smoke dir, installs nothing; prints one JSON line, exit 0 ready/passed, 1 unavailable/failed, 2 degraded or invalid input)";
export function main(argv = process.argv.slice(2)) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) { process.stdout.write(`${USAGE}\n`); return 0; }
  const parsed = parseBrowserEvidencePreflightArgs(argv);
  if (parsed !== null && typeof parsed.smokeDir === "string") {
    const runner = typeof parsed.systemBrowserSmoke === "string"
      ? runSystemBrowserSmoke({ rootDir: parsed.rootDir, smokeDir: parsed.smokeDir, entry: parsed.entry, reportPath: parsed.systemBrowserSmoke })
      : runBrowserSmokeProbe({ rootDir: parsed.rootDir, smokeDir: parsed.smokeDir, entry: parsed.entry, viewports: parsed.viewports }, { allowSystemBrowserFallback: true });
    return runner.then((result) => {
      if (parsed.emitUnavailable && !["ready", "passed", "system-browser-fallback"].includes(result.status)) {
        const out = resolve(parsed.rootDir, parsed.emitUnavailable);
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, `${renderUnavailableBrowserReport({ preflight: result })}\n`, "utf8");
      }
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return result.exitCode;
    });
  }
  const result = parsed === null ? unavailable("BEP-INPUT-INVALID", "arguments must be complete, unique flag/value pairs") : preflightBrowserEvidence(parsed);
  if (parsed?.emitUnavailable && result.status !== "ready") { const out = resolve(parsed.rootDir, parsed.emitUnavailable); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, `${renderUnavailableBrowserReport({ preflight: result })}\n`, "utf8"); }
  process.stdout.write(`${JSON.stringify(result)}\n`);
  return result.exitCode;
}

if (isDirectInvocation(import.meta.url)) {
  const out = main();
  if (out && typeof out.then === "function") out.then((code) => { process.exitCode = code; });
  else process.exitCode = out;
}
