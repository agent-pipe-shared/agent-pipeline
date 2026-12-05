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
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFile, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { playwrightInstallCommand } from "../lib/browser-capability-readback.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";

export const BROWSER_EVIDENCE_PREFLIGHT_SCHEMA = "pipeline.browser-evidence-preflight.v1";
export const BROWSER_EVIDENCE_CLASSES = Object.freeze(["static", "offline-behaviour", "browser-e2e"]);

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

function probePlaywrightBrowser(rootDir, { spawnFn = spawnSync } = {}) {
  let result;
  try {
    result = spawnFn(process.execPath, ["-e", PLAYWRIGHT_PROBE], {
      cwd: rootDir,
      encoding: "utf8",
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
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
      detail: `Browser E2E is unavailable (${observed.state}); the caller explicitly selected ${fallbackEvidence} evidence instead.`,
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
    ...unavailable(code, `Browser E2E is unavailable before any test ran (${observed.state}).${installSentence}`, { requiredEvidence, fallbackEvidence }),
    ...installFields,
    ...uf,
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
export function renderUnavailableBrowserReport({ preflight, feature = null, criteria = [] } = {}) { return ["# Browser Verifier Report (machine-generated)", "", "Status: UNAVAILABLE", "", ...(typeof feature === "string" && feature.trim() ? [`- Feature: ${feature.trim()}`] : []), `- Preflight schema: ${preflight?.schema ?? BROWSER_EVIDENCE_PREFLIGHT_SCHEMA}`, `- Preflight code: ${preflight?.code ?? "BEP-BROWSER-PROBE-FAILED"}`, `- Required evidence: ${preflight?.requiredEvidence ?? "browser-e2e"}`, `- Selected fallback evidence: ${preflight?.selectedEvidence ?? preflight?.fallbackEvidence ?? "none"}`, `- Detail: ${preflight?.detail ?? "Browser E2E capability is unavailable."}`, ...(typeof preflight?.installCommand === "string" ? [`- Install command (not run): \`${preflight.installCommand}\``] : []), ...(Array.isArray(preflight?.undeclaredPlaywrightImports) && preflight.undeclaredPlaywrightImports.length > 0 ? [`- Undeclared Playwright imports (missing from package.json): ${preflight.undeclaredPlaywrightImports.join(", ")}`] : []), "", "## Unverified Criteria", "", ...(Array.isArray(criteria) && criteria.length > 0 ? criteria.map((c) => `- ${String(c)}: not browser-verified (UNAVAILABLE)`) : ["- None listed; check feature acceptance criteria for browser-E2E coverage."]), ""].join("\n"); }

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
    else return null;
  }
  return values;
}

const USAGE = "usage: browser-evidence-preflight.mjs [--root <project-dir>] [--required-evidence static|offline-behaviour|browser-e2e] [--fallback-evidence static|offline-behaviour] [--emit-unavailable <report-path>] (flag/value pairs; reads only, probes a local Playwright Chromium, runs no product test and installs nothing; prints one JSON line, exit 0 ready, 1 browser evidence unavailable, 2 degraded or invalid input)";
export function main(argv = process.argv.slice(2)) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) { process.stdout.write(`${USAGE}\n`); return 0; }
  const parsed = parseBrowserEvidencePreflightArgs(argv);
  const result = parsed === null ? unavailable("BEP-INPUT-INVALID", "arguments must be complete, unique flag/value pairs") : preflightBrowserEvidence(parsed);
  if (parsed?.emitUnavailable && result.status !== "ready") { const out = resolve(parsed.rootDir, parsed.emitUnavailable); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, `${renderUnavailableBrowserReport({ preflight: result })}\n`, "utf8"); }
  process.stdout.write(`${JSON.stringify(result)}\n`);
  return result.exitCode;
}

if (isDirectInvocation(import.meta.url)) process.exitCode = main();
