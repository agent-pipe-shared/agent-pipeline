// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { join } from "node:path";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { openSync as openCompletionDescriptor } from "node:fs";

const completionCases = [];
function test(name, run) {
  if (arguments.length !== 2 || typeof run !== "function") throw new TypeError("Required completion expects the preserved two-argument test registration");
  completionCases.push({ id: "RC20C" + String(completionCases.length + 1).padStart(3, "0"), name, run });
}
import { preflightBrowserEvidence } from "./browser-evidence-preflight.mjs";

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
  } finally { for (const [, root] of cases) rmSync(root, { recursive: true, force: true }); }
});

// Each original sibling callback is registered individually; no envelope case.
if (completionCases.length !== 10) throw new Error("Required completion declared case count drift");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openCompletionDescriptor(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: completionCases, fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
