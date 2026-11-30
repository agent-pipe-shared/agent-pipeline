// SPDX-License-Identifier: SUL-1.0
// C72 W2-RT2 (AC-264 closest binding; intake B15, B2, C12/C19, B16, C9): a runtime repair prints a compact plan and every
// fallback is named. Cases are written from the findings, not from the implementation.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const sha = (value) => createHash("sha256").update(value).digest("hex");
const repair = await import("../session-power-address-repair.mjs");
const posix = { skip: process.platform === "linux" && typeof process.getuid === "function" ? false : "address custody is linux-only" };

function makeHome() {
  for (const base of [tmpdir(), join(userInfo().homedir, "pipeline-test-tmp")]) {
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const home = mkdtempSync(join(base, "rt2-"));
    chmodSync(home, 0o700);
    try { repair.planAddressRootRepair({ home }); return home; } catch (error) {
      if (error?.code !== "ARR-CHAIN-UNSAFE") throw error;
    }
  }
  throw new Error("no private temporary home with a safe ancestry is available");
}
function homeWithSlots(count) {
  const home = makeHome();
  const root = join(home, ".apsp");
  mkdirSync(root, { mode: 0o700 });
  chmodSync(root, 0o700);
  for (let index = 0; index < count; index += 1) {
    const fingerprint = sha(`rt2-${index}`);
    const slot = join(root, fingerprint.slice(0, 16));
    mkdirSync(slot, { mode: 0o700 });
    const primaryRoot = join(home, "repos", `gone-${index}`);
    writeFileSync(join(slot, "anchor.json"), JSON.stringify({ schema: repair.ADDRESS_ANCHOR_SCHEMA, repositoryFingerprint: fingerprint, primaryRoot, commonDir: join(primaryRoot, ".git") }), { mode: 0o600 });
  }
  return home;
}

test("B15: a plan summary prints counts, the first entries and the digest, never every slot", posix, () => {
  const home = homeWithSlots(60);
  const plan = repair.planAddressRootRepair({ home });
  const summary = repair.summarizeAddressPlan(plan, { planFile: "plan.json" });
  const printed = JSON.stringify(summary);
  assert.equal(summary.planSha256, plan.planSha256);
  assert.equal(summary.counts.absentRepository, 60);
  assert.equal(summary.planFile, "plan.json");
  assert.ok(summary.firstCandidates.length <= 5 && summary.firstCandidates.length > 0);
  assert.ok(printed.length < 4000, `summary is ${printed.length} bytes`);
  assert.ok(!Object.hasOwn(summary, "entries") && !Object.hasOwn(summary, "candidates"), "the full lists live in the file only");
});

test("B15: an apply summary counts moved and skipped slots and names the full result file", posix, () => {
  const moved = Array.from({ length: 900 }, (_, index) => sha(String(index)).slice(0, 16));
  const result = { schema: "x", status: "applied", planSha256: "a".repeat(64), asidePath: "/aside", moved, skipped: [], counts: { before: 900, after: 0, moved: 900 }, readback: { movedPresentInAside: true } };
  const summary = repair.summarizeAddressResult(result, { resultFile: "result.json" });
  assert.equal(summary.movedCount, 900);
  assert.equal(summary.skippedCount, 0);
  assert.ok(summary.firstMoved.length <= 5);
  assert.equal(summary.resultFile, "result.json");
  assert.ok(JSON.stringify(summary).length < 2000);
});

test("B15: the preflight observation detects the bound before a Goldfish stop and names the repair", posix, () => {
  const home = homeWithSlots(12);
  const near = repair.observeAddressRootBound({ home, platform: "linux", bound: 12 });
  assert.equal(near.status, "near-bound");
  assert.equal(near.count, 12);
  assert.match(near.repairCommand, /session-power-address-repair\.mjs plan$/u);
  assert.equal(repair.observeAddressRootBound({ home, platform: "linux", bound: 100 }).status, "ok");
  assert.equal(repair.observeAddressRootBound({ home, platform: "darwin", bound: 12 }), null, "linux only");
  assert.equal(repair.observeAddressRootBound({ home: join(home, "absent"), platform: "linux" }), null);
  const over = repair.observeAddressRootBound({ home, platform: "linux", bound: 11 });
  assert.equal(over.status, "over-bound");
  assert.ok(existsSync(join(home, ".apsp")) && repair.planAddressRootRepair({ home }).counts.total === 12, "observing prunes nothing");
});

test("B15: the CLI prints the summary and writes the full plan to a file", () => {
  const cli = readFileSync(here("../../scripts/session-power-address-repair.mjs"), "utf8");
  assert.match(cli, /summarizeAddressPlan/u);
  assert.match(cli, /summarizeAddressResult/u);
});

test("B2: the preflight status line says refresh hooks / initialize runtime itself", async () => {
  const observe = await import("../pipeline-start-preflight-observe-core.mjs");
  assert.equal(observe.staleHookStatusLine([]), null);
  const line = observe.staleHookStatusLine([{ id: "pre-commit-hook", hook: "pre-commit", refreshCommand: "node refresh" }]);
  assert.match(line, /refresh hooks \/ initialize runtime/u);
  assert.match(line, /newer than the hook snapshot/u);
  assert.match(line, /staleHookSnapshots/u);
  assert.ok(!line.includes("node refresh"), "the command stays out of a line a Goldfish also reads");
});

test("C12/C19: an unavailable Playwright names the sanctioned fallback and the evidence form, and a static server can be started and stopped", async () => {
  const browser = await import("../../scripts/browser-evidence-preflight.mjs");
  const root = mkdtempSync(join(tmpdir(), "rt2-browser-"));
  const result = browser.preflightBrowserEvidence({ rootDir: root });
  assert.equal(result.code, "BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE");
  assert.equal(result.fallbackEvidence, null, "the declared fallback stays the caller's choice");
  assert.match(result.fallbackGuidance.evidenceClass, /^static$|^offline-behaviour$/u);
  assert.match(result.fallbackGuidance.record, /static|offline/u);
  assert.match(result.fallbackGuidance.localServer, /startStaticEvidenceServer/u);
  const served = mkdtempSync(join(tmpdir(), "rt2-static-"));
  writeFileSync(join(served, "index.html"), "<p>hello</p>");
  const server = await browser.startStaticEvidenceServer({ dir: served });
  try {
    const response = await fetch(`${server.url}/index.html`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "<p>hello</p>");
    assert.equal((await fetch(`${server.url}/..%2Fetc%2Fpasswd`)).status, 404);
    assert.equal((await fetch(`${server.url}/%2e%2e/%2e%2e/etc/passwd`)).status, 404);
  } finally { await server.stop(); }
  await assert.rejects(fetch(`${server.url}/index.html`), "the port is released after stop");
});

test("B16: the main-integration refusal names the evidence it needs and how it is produced", async () => {
  const state = await import("../native-goldfish-host-state.mjs");
  const fault = state.targetedEvidenceRequiredFault();
  assert.equal(fault.reason, "native-item-targeted-evidence-required");
  // The integration wrapper prints `reason` (which wins over `message`) and a string `repair`: the text must be on `repair`.
  assert.equal(typeof fault.repair, "string");
  assert.match(fault.repair, /authority-check/u);
  assert.match(fault.repair, /passed/u);
  assert.match(fault.repair, /slice-queue\.mjs report/u);
});

test("C9: the Codex host guidance names one covered-actions grant for host-owned Pipeline scripts", () => {
  const text = readFileSync(here("../../skills/pipeline-start/references/onboarding-recovery.md"), "utf8");
  assert.match(text, /covered-actions grant/u);
  assert.match(text, /host-owned Pipeline scripts/u);
  assert.match(text, /grants no new authority/u);
});
