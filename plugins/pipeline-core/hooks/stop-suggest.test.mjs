#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * stop-suggest.test.mjs — test suite for the Stop-hook next-step suggester
 * (stop-suggest.mjs, task AP1-P5 "OIN").
 *
 * Coverage contract (briefing DoD case classes):
 *   - no manifest (loadManifestSafe -> null, absent file) -> silent
 *   - manifest invalid (loadManifestSafe -> null, schema/semantic violation) -> silent
 *   - no state file -> silent
 *   - no activeFeature -> silent
 *   - malformed state JSON -> silent
 *   - mid-phase -> correct next suggestion (exact English message asserted)
 *   - disabled phase skipped (never appears as "next")
 *   - condition-false phase (has_ui:false) skipped
 *   - has_ui:true includes ui-design
 *   - last phase -> completion message
 *   - planApproved:false entering implementation -> mentions missing approval
 *   - unknown mode string -> no crash
 *   - subprocess smoke (real script spawn, fixture cwd, exit 0 + JSON shape)
 *
 * Test strategy (mirrors staleness-check.test.mjs): the pure resolver functions
 * (`loadStateSafe`, `resolveSuggestion`, `decideOutput`) are imported directly and exercised
 * with plain constructed manifest/state objects (or, for the file-reading paths, tiny
 * fixture files) - no real repo state is read except in the two "real manifest.mjs
 * integration" cases (absent/invalid manifest via the real `loadManifestSafe`) and the final
 * subprocess smoke. `run()` / the full CLI is additionally verified by spawning the real
 * script as a subprocess with `CLAUDE_PROJECT_DIR` pointed at a fixture repo root (existing
 * repo convention, see guard-git.test.mjs / staleness-check.test.mjs).
 *
 * REMOVED (this task, 2026-09-04, NVA-B-NOCOMPACT-1): the staged context-budget tiering
 * (warn/overdue/block, nag-cap, soft-nudge ladder, usage-staleness warning, re-arm, and the
 * write-then-emit persistence guard around `decision:"block"`) is gone from stop-suggest.mjs;
 * every case that pinned it is deleted below, not left red. What survives from the G-B
 * extension is the suggestion-dedup feature (now scoped to just the phase-suggestion
 * fingerprint) plus a regression sweep proving the hook never again emits anything
 * context-related, at any usage level, even when a legacy statusline usage file is present.
 *
 * Run:   node plugins/pipeline-core/hooks/stop-suggest.test.mjs
 * Exit:  0 = all cases pass · 1 = at least one case failed (failure list on stdout).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";

import { loadManifestSafe } from "../lib/manifest.mjs";
import {
  PHASE_GATE_MAP,
  loadCloseCoordinatorSafe,
  loadStateSafe,
  resolveSuggestion,
  decideOutput,
  resolveSessionIdFromInput,
  markerPath,
  loadMarkerSafe,
  writeMarkerSafe,
  decideDedupedOutput,
  resolveUnwaitedDispatch,
  buildContinuationReason,
  dispatchAttemptKey,
} from "./stop-suggest.mjs";
import { appendEvent } from "../lib/fanout-ledger.mjs";
import { writeNativeGoldfishStopOutcome } from "../lib/native-goldfish-stop-outcome.mjs";
import {
  createCloseCoordinator,
  storeCloseCoordinator,
} from "../scripts/publication-close-journal.mjs";

const SCRIPT = fileURLToPath(new URL("./stop-suggest.mjs", import.meta.url));

let pass = 0;
const failures = [];
function ok(id, condition, detail) {
  if (condition) {
    pass++;
    console.log(`PASS  ${id}`);
  } else {
    failures.push(`${id}${detail !== undefined ? `: ${detail}` : ""}`);
    console.log(`FAIL  ${id}${detail !== undefined ? ` — ${detail}` : ""}`);
  }
}

const WORKDIR = mkdtempSync(join(tmpdir(), "stop-suggest-test-"));
function fixtureDir(name) {
  const dir = join(WORKDIR, name);
  mkdirSync(dir, { recursive: true });
  const init = spawnSync('git', ['init', '-q'], {cwd:dir, encoding:'utf8', shell:false});
  if (init.status !== 0) throw Error(init.stderr);
  const controller = createGovernanceScopeController({hostStateRoot:join(dir, '.git', 'fixture-host-state')});
  const plan = controller.planDecision({rootDir:dir, decision:'enroll', by:'disposable-stop-hook-fixture'});
  if (controller.applyDecision(plan, {activate:true, planSha256:plan.planSha256}).state !== 'active') throw Error('fixture enrollment');
  return dir;
}
function writeJson(path, obj) {
  writeFileSync(path, JSON.stringify(obj, null, 2));
}
function writeRaw(path, text) {
  writeFileSync(path, text);
}

// ---- fixture manifest builder (plain JS objects, bypasses the YAML/schema layer on
// purpose - manifest.mjs's own suite already covers that layer; here we only need
// activePhases()/gateConfig()-shaped input) --------------------------------------------------
function manifestFixture({ uiEnabled = true, hasUi = false, secScanEnabled = true, secMode = "blocking", devPlanMode = "blocking", pushMode = "blocking", profile = "full-sdlc" } = {}) {
  return {
    schema: "pipeline.manifest.v0",
    phases: [
      { name: "design", enabled: true },
      { name: "implementation", enabled: true },
      { name: "security-scan", enabled: secScanEnabled },
      { name: "ui-design", enabled: uiEnabled, condition: "has_ui" },
    ],
    gates: {
      "dev-plan": { mode: devPlanMode, type: "human" },
      push: { mode: pushMode, type: "human" },
      security: { mode: secMode, type: "automated" },
    },
    profiles: {
      active: profile,
      [profile]: { phases: ["design", "implementation", "security-scan", "ui-design"] },
    },
    flags: { has_ui: hasUi },
  };
}

function stateFixture(phase, extra = {}) {
  return { schema: "pipeline.state.v0", activeFeature: { id: "F1", phase, ...extra } };
}

// ======================================================================================
// PHASE_GATE_MAP sanity
// ======================================================================================
ok("PHASE_GATE_MAP maps implementation -> dev-plan gate, no command", PHASE_GATE_MAP.implementation.gate === "dev-plan" && PHASE_GATE_MAP.implementation.command === null);
ok(
  "PHASE_GATE_MAP maps security-scan -> security gate + scan command",
  PHASE_GATE_MAP["security-scan"].gate === "security" && PHASE_GATE_MAP["security-scan"].command === "node plugins/pipeline-core/scripts/security-scan.mjs",
);

// ======================================================================================
// no manifest / manifest invalid -> silent (real manifest.mjs integration)
// ======================================================================================
{
  const rootDir = fixtureDir("manifest-absent");
  mkdirSync(join(rootDir, ".claude"), { recursive: true });
  // .claude/pipeline.yaml intentionally NOT written.
  const manifest = loadManifestSafe(rootDir);
  ok("loadManifestSafe returns null when the manifest file is absent", manifest === null);
  const { stdout } = decideOutput(manifest, stateFixture("implementation"));
  ok("decideOutput: no manifest -> silent (empty stdout)", stdout === "", stdout);
}

{
  const rootDir = fixtureDir("manifest-invalid");
  mkdirSync(join(rootDir, ".claude"), { recursive: true });
  writeRaw(join(rootDir, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\nphases:\n  - name: design\n    enabled: not-a-boolean\n");
  const manifest = loadManifestSafe(rootDir);
  ok("loadManifestSafe returns null for a schema-invalid manifest", manifest === null);
  const { stdout } = decideOutput(manifest, stateFixture("implementation"));
  ok("decideOutput: invalid manifest -> silent (empty stdout)", stdout === "", stdout);
}

// ======================================================================================
// no state file / malformed state JSON -> silent
// ======================================================================================
{
  const state = loadStateSafe(join(WORKDIR, "does-not-exist", "pipeline-state.json"));
  ok("loadStateSafe returns null when the state file is missing", state === null);
  const { stdout } = decideOutput(manifestFixture(), state);
  ok("decideOutput: no state file -> silent (empty stdout)", stdout === "", stdout);
}

{
  const dir = fixtureDir("state-malformed");
  const statePath = join(dir, "pipeline-state.json");
  writeRaw(statePath, "{ this is not valid JSON ][");
  const state = loadStateSafe(statePath);
  ok("loadStateSafe returns null on malformed JSON", state === null);
  const { stdout } = decideOutput(manifestFixture(), state);
  ok("decideOutput: malformed state -> silent (empty stdout)", stdout === "", stdout);
}

// ======================================================================================
// no activeFeature -> silent
// ======================================================================================
{
  const state = { schema: "pipeline.state.v0" };
  const message = resolveSuggestion(manifestFixture(), state);
  ok("resolveSuggestion: no activeFeature -> null (silent)", message === null, message);
}

{
  const message = resolveSuggestion(manifestFixture(), { schema: "pipeline.state.v0", activeFeature: { id: "F1" } });
  ok("resolveSuggestion: activeFeature without phase -> null (silent)", message === null, message);
}

// ======================================================================================
// unknown / inactive phase -> silent
// ======================================================================================
{
  const message = resolveSuggestion(manifestFixture(), stateFixture("does-not-exist"));
  ok("resolveSuggestion: phase not in active-phase list -> null (silent)", message === null, message);
}

// ======================================================================================
// mid-phase -> correct next suggestion (exact English message)
// ======================================================================================
{
  const manifest = manifestFixture({ secMode: "blocking" });
  const message = resolveSuggestion(manifest, stateFixture("implementation"));
  const expected = 'Pipeline: phase "implementation" active → next step: "security-scan" (Gate: security, mode: blocking). Check: node plugins/pipeline-core/scripts/security-scan.mjs';
  ok("resolveSuggestion: implementation -> security-scan exact English message", message === expected, message);
}

// ======================================================================================
// disabled phase skipped (security-scan disabled -> never the "next" phase)
// ======================================================================================
{
  const manifest = manifestFixture({ secScanEnabled: false, hasUi: false });
  const message = resolveSuggestion(manifest, stateFixture("implementation"));
  ok("resolveSuggestion: disabled security-scan is skipped -> no mention of it", message !== null && !message.includes("security-scan"), message);
  ok("resolveSuggestion: disabled security-scan skipped -> implementation becomes the last active phase (completion message)", message !== null && message.includes("push gate"), message);
}

// ======================================================================================
// condition-false phase (has_ui:false) skipped
// ======================================================================================
{
  const manifest = manifestFixture({ hasUi: false });
  const message = resolveSuggestion(manifest, stateFixture("security-scan"));
  ok("resolveSuggestion: has_ui false -> ui-design skipped, security-scan is the last active phase", message !== null && message.includes("push gate") && !message.includes("ui-design"), message);
}

// ======================================================================================
// has_ui:true includes ui-design
// ======================================================================================
{
  const manifest = manifestFixture({ hasUi: true });
  const message = resolveSuggestion(manifest, stateFixture("security-scan"));
  ok("resolveSuggestion: has_ui true -> next phase after security-scan is ui-design", message === 'Pipeline: phase "security-scan" active → next step: "ui-design".', message);
}

// ======================================================================================
// last phase -> completion message
// ======================================================================================
{
  const manifest = manifestFixture({ hasUi: false, secScanEnabled: true, pushMode: "blocking" });
  const message = resolveSuggestion(manifest, stateFixture("security-scan"));
  const expected = 'Pipeline: all phases of profile "full-sdlc" complete — push gate (mode: blocking) is the last step.';
  ok("resolveSuggestion: last active phase -> exact completion message", message === expected, message);
}

// ======================================================================================
// planApproved:false entering implementation -> mentions missing approval
// ======================================================================================
{
  const manifest = manifestFixture({ devPlanMode: "blocking" });
  const message = resolveSuggestion(manifest, stateFixture("design", { planApproved: false }));
  ok("resolveSuggestion: planApproved false -> message mentions the missing approval", message !== null && message.includes("planApproved") && message.includes("missing"), message);
  ok("resolveSuggestion: planApproved false -> gate clause names dev-plan", message.includes("Gate: dev-plan"), message);
}

{
  const manifest = manifestFixture({ devPlanMode: "blocking" });
  const message = resolveSuggestion(manifest, stateFixture("design", { planApproved: true }));
  ok("resolveSuggestion: planApproved true -> no missing-approval hint", message !== null && !message.includes("missing"), message);
}

{
  // planApproved entirely absent (not just false) must be treated the same as false.
  const manifest = manifestFixture({ devPlanMode: "blocking" });
  const message = resolveSuggestion(manifest, stateFixture("design"));
  ok("resolveSuggestion: planApproved absent -> treated as not approved (mentions missing approval)", message.includes("missing"), message);
}

// ======================================================================================
// unknown mode string -> no crash
// ======================================================================================
{
  const manifest = manifestFixture({ secMode: "supervised" }); // not in the blocking|warn|off enum
  let message = null;
  let threw = false;
  try {
    message = resolveSuggestion(manifest, stateFixture("implementation"));
  } catch {
    threw = true;
  }
  ok("resolveSuggestion: unrecognized gate mode string does not throw", threw === false);
  ok("resolveSuggestion: unrecognized gate mode string is echoed verbatim", message !== null && message.includes("mode: supervised"), message);
}

{
  // Gate referenced by PHASE_GATE_MAP but entirely absent from manifest.gates.
  const manifest = manifestFixture();
  delete manifest.gates.security;
  let threw = false;
  let message = null;
  try {
    message = resolveSuggestion(manifest, stateFixture("implementation"));
  } catch {
    threw = true;
  }
  ok("resolveSuggestion: gate missing from manifest.gates does not throw", threw === false);
  ok("resolveSuggestion: gate missing from manifest.gates falls back to 'unknown' mode", message !== null && message.includes("mode: unknown"), message);
}

// ======================================================================================
// subprocess smoke (real script spawn, fixture repo root, exit 0 + JSON shape)
// ======================================================================================
function runCli(fakeProjectDir) {
  const res = spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: fakeProjectDir },
  });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

{
  const rootDir = fixtureDir("smoke-suggestion");
  mkdirSync(join(rootDir, ".claude"), { recursive: true });
  writeRaw(
    join(rootDir, ".claude", "pipeline.yaml"),
    [
      "schema: pipeline.manifest.v0",
      "phases:",
      "  - name: design",
      "    enabled: true",
      "  - name: implementation",
      "    enabled: true",
      "  - name: security-scan",
      "    enabled: true",
      "gates:",
      "  dev-plan:",
      "    mode: blocking",
      "    type: human",
      "  push:",
      "    mode: blocking",
      "    type: human",
      "  security:",
      "    mode: blocking",
      "    type: automated",
      "profiles:",
      "  active: full-sdlc",
      "  full-sdlc:",
      "    phases:",
      "      - design",
      "      - implementation",
      "      - security-scan",
      "",
    ].join("\n"),
  );
  writeJson(join(rootDir, ".claude", "pipeline-state.json"), stateFixture("implementation"));

  const { status, stdout, stderr } = runCli(rootDir);
  ok("CLI smoke (suggestion case): exit 0", status === 0, `status=${status} stderr=${stderr}`);
  let parsed = null;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    /* leave null, asserted below */
  }
  ok("CLI smoke (suggestion case): stdout is valid JSON", parsed !== null, stdout);
  ok("CLI smoke (suggestion case): systemMessage present", typeof parsed?.systemMessage === "string" && parsed.systemMessage.length > 0, stdout);
  ok("CLI smoke (suggestion case): systemMessage names security-scan", parsed?.systemMessage?.includes("security-scan") === true, stdout);
  ok("CLI smoke (suggestion case): hookSpecificOutput.hookEventName is Stop", parsed?.hookSpecificOutput?.hookEventName === "Stop");
  ok(
    "CLI smoke (suggestion case): additionalContext mirrors systemMessage",
    parsed?.hookSpecificOutput?.additionalContext === parsed?.systemMessage,
  );
}

{
  // No manifest at all in this fixture root -> silent CLI, still exit 0.
  const rootDir = fixtureDir("smoke-silent");
  mkdirSync(join(rootDir, ".claude"), { recursive: true });
  const { status, stdout, stderr } = runCli(rootDir);
  ok("CLI smoke (no manifest): exit 0", status === 0, `status=${status} stderr=${stderr}`);
  ok("CLI smoke (no manifest): empty stdout (silent)", stdout === "", stdout);
}

// ==========================================================================================
// DEDUP EXTENSION (`.claude/plans/2026-07-07-retro-speed.md` package G-B, kept): a fingerprint
// of the resolved phase-suggestion text is persisted per session so an unchanged suggestion
// does not re-fire chatter on every turn. Everything above this marker is the ORIGINAL
// pre-dedup suite (unmodified) -- the 35 cases must all still pass, proving the phase-
// suggestion contract stayed byte-compatible.
//
// REMOVED (this task, 2026-09-04, NVA-B-NOCOMPACT-1): every case that used to pin the staged
// context-budget tiering (warn/overdue/block), the nag-cap, the window-independent soft-nudge
// ladder, the usage-staleness warning, the re-arm step, or the write-then-emit persistence
// guard around `decision:"block"` -- all of that mechanism is gone from stop-suggest.mjs (see
// its header). What remains below is the surviving dedup feature (now scoped to just the
// phase-suggestion fingerprint; `consecutiveBlocks`/`lastEmittedTotalTokens` dropped from the
// marker shape) plus a regression sweep proving the hook never again emits anything
// context-related, at any usedPct the old ladder used to react to, even when a legacy
// statusline usage file is still present on disk.
// ==========================================================================================

// ---- resolveSessionIdFromInput (pure) ---------------------------------------------------
ok("resolveSessionIdFromInput: valid {session_id} -> the string", resolveSessionIdFromInput({ session_id: "sess-1" }) === "sess-1");
ok("resolveSessionIdFromInput: null input -> null", resolveSessionIdFromInput(null) === null);
ok("resolveSessionIdFromInput: object without session_id -> null", resolveSessionIdFromInput({}) === null);
ok("resolveSessionIdFromInput: empty-string session_id -> null", resolveSessionIdFromInput({ session_id: "" }) === null);
ok("resolveSessionIdFromInput: non-string session_id -> null", resolveSessionIdFromInput({ session_id: 123 }) === null);

// ---- markerPath / loadMarkerSafe / writeMarkerSafe --------------------------------------
{
  const rootDir = fixtureDir("marker-path");
  ok(
    "markerPath: builds .claude/.stop-suggest-<session_id>.json under rootDir",
    markerPath(rootDir, "sess-1") === join(rootDir, ".claude", ".stop-suggest-sess-1.json"),
  );
}
{
  const marker = loadMarkerSafe(join(WORKDIR, "marker-absent", ".claude", ".stop-suggest-none.json"));
  ok("loadMarkerSafe: missing file -> null", marker === null);
}
{
  const dir = fixtureDir("marker-roundtrip");
  const p = join(dir, ".claude", ".stop-suggest-sess-1.json");
  const wrote = writeMarkerSafe(p, { lastFingerprint: "foo" });
  ok("writeMarkerSafe: reports success", wrote === true);
  const readBack = loadMarkerSafe(p);
  ok(
    "writeMarkerSafe + loadMarkerSafe: round-trips the marker shape",
    readBack !== null && readBack.lastFingerprint === "foo",
    JSON.stringify(readBack),
  );
}
{
  // ".claude" exists as a FILE (not a directory) -> writeFileSync must fail (ENOTDIR) ->
  // writeMarkerSafe fails closed (returns false), never throws.
  const dir = fixtureDir("marker-unwritable");
  writeRaw(join(dir, ".claude"), "not a directory");
  const p = join(dir, ".claude", ".stop-suggest-sess-1.json");
  let threw = false;
  let wrote = null;
  try {
    wrote = writeMarkerSafe(p, { lastFingerprint: "x" });
  } catch {
    threw = true;
  }
  ok("writeMarkerSafe: unwritable target never throws", threw === false);
  ok("writeMarkerSafe: unwritable target reports failure", wrote === false);
}

// ---- decideDedupedOutput (pure) -- the dedup decision core ------------------------------
{
  const { stdout, marker } = decideDedupedOutput({ phaseMessage: null, priorMarker: null });
  ok("decideDedupedOutput: nothing to say, no prior marker -> silent, marker null", stdout === "" && marker === null);
}
{
  const { stdout, marker } = decideDedupedOutput({
    phaseMessage: null,
    priorMarker: { lastFingerprint: "Pipeline: Phase X" },
  });
  ok(
    "decideDedupedOutput: nothing to say now, but a prior marker exists -> silent, fingerprint carried over unchanged",
    stdout === "" && marker !== null && marker.lastFingerprint === "Pipeline: Phase X",
    JSON.stringify(marker),
  );
}
{
  // First turn ever (no prior marker): a phase suggestion always emits.
  const { stdout, marker } = decideDedupedOutput({ phaseMessage: "Pipeline: Phase X", priorMarker: null });
  ok("decideDedupedOutput: first turn, phase message -> emits", stdout !== "" && stdout.includes("Pipeline: Phase X"), stdout);
  ok(
    "decideDedupedOutput: first turn -> marker fingerprint is the phase message",
    marker.lastFingerprint === "Pipeline: Phase X",
    JSON.stringify(marker),
  );
}
{
  // Second turn, IDENTICAL phase message as the prior marker -> dedup silences it.
  const priorMarker = { lastFingerprint: "Pipeline: Phase X" };
  const { stdout, marker } = decideDedupedOutput({ phaseMessage: "Pipeline: Phase X", priorMarker });
  ok("decideDedupedOutput: identical phase message as last turn -> silent (dedup)", stdout === "", stdout);
  ok("decideDedupedOutput: dedup case still refreshes the marker (same fingerprint)", marker.lastFingerprint === priorMarker.lastFingerprint);
}
{
  // Phase message CHANGES (pipeline-state changed) -> re-emits despite an existing marker.
  const priorMarker = { lastFingerprint: "Pipeline: Phase X" };
  const { stdout } = decideDedupedOutput({ phaseMessage: "Pipeline: Phase Y", priorMarker });
  ok("decideDedupedOutput: phase message change -> re-emits", stdout !== "" && stdout.includes("Pipeline: Phase Y"), stdout);
}
{
  // Payload shape: systemMessage + hookSpecificOutput mirror, no decision/reason field ever.
  const { stdout } = decideDedupedOutput({ phaseMessage: "Pipeline: Phase X", priorMarker: null });
  const parsed = JSON.parse(stdout);
  ok("decideDedupedOutput: payload has systemMessage", parsed.systemMessage === "Pipeline: Phase X");
  ok(
    "decideDedupedOutput: payload hookSpecificOutput mirrors systemMessage",
    parsed.hookSpecificOutput?.hookEventName === "Stop" && parsed.hookSpecificOutput?.additionalContext === "Pipeline: Phase X",
  );
  ok("decideDedupedOutput: payload NEVER carries a decision field", parsed.decision === undefined, stdout);
}

// ---- CLI end-to-end (real subprocess, real marker file on disk) ------------------------
function runCliWithStdin(fakeProjectDir, inputObj) {
  const res = spawnSync(process.execPath, [SCRIPT], {
    input: JSON.stringify(inputObj),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: fakeProjectDir },
  });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

function writeGbFixture(rootDir, { phase = "implementation" } = {}) {
  mkdirSync(join(rootDir, ".claude"), { recursive: true });
  writeRaw(
    join(rootDir, ".claude", "pipeline.yaml"),
    [
      "schema: pipeline.manifest.v0",
      "phases:",
      "  - name: design",
      "    enabled: true",
      "  - name: implementation",
      "    enabled: true",
      "  - name: security-scan",
      "    enabled: true",
      "gates:",
      "  dev-plan:",
      "    mode: blocking",
      "    type: human",
      "  push:",
      "    mode: blocking",
      "    type: human",
      "  security:",
      "    mode: blocking",
      "    type: automated",
      "profiles:",
      "  active: full-sdlc",
      "  full-sdlc:",
      "    phases:",
      "      - design",
      "      - implementation",
      "      - security-scan",
      "",
    ].join("\n"),
  );
  writeJson(join(rootDir, ".claude", "pipeline-state.json"), stateFixture(phase));
}

{
  const rootDir = fixtureDir("cli-full-flow");
  writeGbFixture(rootDir);

  const r1 = runCliWithStdin(rootDir, { session_id: "sess-1" });
  ok("CLI: 1st turn exits 0", r1.status === 0, `stderr=${r1.stderr}`);
  ok("CLI: 1st turn emits the phase suggestion", r1.stdout.includes("security-scan"), r1.stdout);
  ok("CLI: 1st turn has no decision field", !r1.stdout.includes('"decision"'), r1.stdout);

  const r2 = runCliWithStdin(rootDir, { session_id: "sess-1" });
  ok("CLI: 2nd turn, unchanged state -> deduped to silence", r2.status === 0 && r2.stdout === "", `status=${r2.status} stdout=${r2.stdout}`);
}

{
  // No session_id resolvable (stdin has no session_id field) -> dedup structurally impossible
  // -> the hook ALWAYS emits (matches every pre-dedup smoke test's behavior).
  const rootDir = fixtureDir("cli-no-session-id");
  writeGbFixture(rootDir);
  const r1 = runCliWithStdin(rootDir, {});
  const r2 = runCliWithStdin(rootDir, {});
  ok("CLI: no session_id -> turn 1 emits", r1.stdout.includes("security-scan"), r1.stdout);
  ok("CLI: no session_id -> turn 2 (identical state) ALSO emits (no dedup possible)", r2.stdout.includes("security-scan"), r2.stdout);
  ok("CLI: no session_id -> both turns byte-identical (no marker to diverge on)", r1.stdout === r2.stdout, `r1=${r1.stdout} r2=${r2.stdout}`);
}

{
  // Malformed stdin entirely (not valid JSON) -> never crashes, degrades to "no session_id".
  const rootDir = fixtureDir("cli-malformed-stdin");
  writeGbFixture(rootDir);
  const res = spawnSync(process.execPath, [SCRIPT], { input: "{ not json at all ][", encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: rootDir } });
  ok("CLI: malformed stdin -> exit 0 (never crashes)", res.status === 0, `stderr=${res.stderr}`);
  ok("CLI: malformed stdin -> phase suggestion still emitted (fail-open)", (res.stdout ?? "").includes("security-scan"), res.stdout);
}

// ==========================================================================================
// NO-CONTEXT-BUDGET REGRESSION SWEEP (this task, 2026-09-04, NVA-B-NOCOMPACT-1, AC-1/AC-2):
// a legacy `.claude/.usage-<session_id>.json` statusline snapshot -- the exact file the old
// tiering used to read -- is written at every usedPct the old ladder used to react to
// (including well above the old 85% "block" floor). The hook must never read it: no
// `decision` field, and no message substring that ever named context usage, a compaction
// demand, or the removed tiers, at ANY of these usage levels. Established by RUNNING the real
// CLI subprocess, not by reading the source.
// ==========================================================================================
{
  const forbiddenSubstrings = ["/compact", "compact", "EMERGENCY", "mandatory", "Mandatory", "OVERDUE", "overdue", "Context "];
  const usagePoints = [25, 50, 60, 75, 85, 90, 100];
  for (const [i, usedPct] of usagePoints.entries()) {
    const rootDir = fixtureDir(`sweep-no-context-${i}`);
    writeGbFixture(rootDir);
    mkdirSync(join(rootDir, ".claude"), { recursive: true });
    const sessionId = `sess-sweep-${i}`;
    writeJson(join(rootDir, ".claude", `.usage-${sessionId}.json`), {
      usedPct,
      totalTokens: usedPct * 10000,
      updatedAt: new Date().toISOString(),
    });
    const r = runCliWithStdin(rootDir, { session_id: sessionId });
    ok(`sweep no-context (usedPct ${usedPct}): exits 0`, r.status === 0, `stderr=${r.stderr}`);
    ok(`sweep no-context (usedPct ${usedPct}): NO decision field`, !r.stdout.includes('"decision"'), r.stdout);
    for (const needle of forbiddenSubstrings) {
      ok(`sweep no-context (usedPct ${usedPct}): stdout never contains "${needle}"`, !r.stdout.includes(needle), r.stdout);
    }
    ok(`sweep no-context (usedPct ${usedPct}): phase suggestion still present (surviving feature untouched)`, r.stdout.includes("security-scan"), r.stdout);
  }
}
{
  // Same sweep with NO phase suggestion available (unknown phase) -- isolates the case where
  // the hook would previously have emitted a STANDALONE context clause with nothing else to
  // say. Must now be fully silent at every usage level, including the old block floor.
  const forbiddenSubstrings = ["/compact", "EMERGENCY", "mandatory", "OVERDUE", "overdue", "Context "];
  const usagePoints = [85, 100];
  for (const [i, usedPct] of usagePoints.entries()) {
    const rootDir = fixtureDir(`sweep-no-context-standalone-${i}`);
    writeGbFixture(rootDir, { phase: "does-not-exist" });
    const sessionId = `sess-sweep-standalone-${i}`;
    writeJson(join(rootDir, ".claude", `.usage-${sessionId}.json`), {
      usedPct,
      totalTokens: usedPct * 10000,
      updatedAt: new Date().toISOString(),
    });
    const r = runCliWithStdin(rootDir, { session_id: sessionId });
    ok(`sweep standalone (usedPct ${usedPct}): exits 0`, r.status === 0, `stderr=${r.stderr}`);
    ok(`sweep standalone (usedPct ${usedPct}): fully silent (no phase, no context, tier gone)`, r.stdout === "", r.stdout);
    for (const needle of forbiddenSubstrings) {
      ok(`sweep standalone (usedPct ${usedPct}): stdout never contains "${needle}"`, !r.stdout.includes(needle), r.stdout);
    }
  }
}
{
  // A stale usage file (the old staleness feature's exact trigger) is also inert now.
  const rootDir = fixtureDir("sweep-stale-usage-inert");
  writeGbFixture(rootDir);
  const sessionId = "sess-stale-inert";
  const staleUpdatedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString(); // 1h old
  writeJson(join(rootDir, ".claude", `.usage-${sessionId}.json`), { usedPct: 90, totalTokens: 900000, updatedAt: staleUpdatedAt });
  const r = runCliWithStdin(rootDir, { session_id: sessionId });
  ok("sweep stale usage: exits 0", r.status === 0, `stderr=${r.stderr}`);
  ok("sweep stale usage: no 'stale' wording at all (feature removed)", !r.stdout.includes("stale"), r.stdout);
  ok("sweep stale usage: phase suggestion still present", r.stdout.includes("security-scan"), r.stdout);
}
{
  // Malformed usage file -> was already fail-open before; still fail-open (harmlessly unread) now.
  const rootDir = fixtureDir("sweep-usage-malformed");
  writeGbFixture(rootDir);
  mkdirSync(join(rootDir, ".claude"), { recursive: true });
  writeRaw(join(rootDir, ".claude", ".usage-sess-malformed.json"), "{ not json ][");
  const r = runCliWithStdin(rootDir, { session_id: "sess-malformed" });
  ok("sweep usage malformed: exits 0", r.status === 0, `stderr=${r.stderr}`);
  ok("sweep usage malformed: no decision field", !r.stdout.includes('"decision"'), r.stdout);
  ok("sweep usage malformed: phase suggestion still present", r.stdout.includes("security-scan"), r.stdout);
}

// ==========================================================================================
// C66 WP-4 (S1 change C): an unreturned, unwaited Goldfish dispatch of this session holds the turn ONCE with the wait command.
// The pure decision first, then the real CLI against a real fan-out ledger. Every case above stays as it was: no ledger -> no decision.
// ==========================================================================================
const liveEntry = (sliceId, over = {}) => ({ sliceId, sources: ["launch"], agentType: "pipeline-core:goldfish-deep", launchedAt: "2026-11-25T10:00:00.000Z", lastActivityAt: "2026-11-25T10:00:00.000Z", silentMinutes: 1, stale: false, ...over });
{
  const a = liveEntry("wd-a"), b = liveEntry("wd-b", { launchedAt: "2026-11-25T10:05:00.000Z" });
  ok("C66 watch: a live Goldfish launched by this session qualifies", resolveUnwaitedDispatch({ live: [a, b] })?.sliceId === "wd-a");
  ok("C66 watch: the dispatch already continued is skipped, the next one qualifies", resolveUnwaitedDispatch({ live: [a, b], continued: [dispatchAttemptKey(a)] })?.sliceId === "wd-b");
  ok("C66 watch: every live dispatch continued -> nothing, never twice", resolveUnwaitedDispatch({ live: [a, b], continued: [dispatchAttemptKey(a), dispatchAttemptKey(b)] }) === null);
  ok("C66 watch: a relaunch of the same id (new launch time) is a new attempt", resolveUnwaitedDispatch({ live: [liveEntry("wd-a", { launchedAt: "2026-11-25T11:00:00.000Z" })], continued: [dispatchAttemptKey(a)] })?.sliceId === "wd-a");
  ok("C66 watch: stop_hook_active never continues again", resolveUnwaitedDispatch({ live: [a], stopHookActive: true }) === null);
  ok("C66 watch: a Critic dispatch has no host-commit wait", resolveUnwaitedDispatch({ live: [liveEntry("wd-c", { agentType: "pipeline-core:critic" })] }) === null);
  ok("C66 watch: a record-only slice (no launch by this session) does not qualify", resolveUnwaitedDispatch({ live: [liveEntry("wd-r", { sources: ["record"], launchedAt: null })] }) === null);
  ok("C66 watch: no live dispatch, or garbage, is silent", resolveUnwaitedDispatch({ live: [] }) === null && resolveUnwaitedDispatch({ live: null }) === null);
  const reason = buildContinuationReason(a, "/proj/root");
  ok("C66 watch: the reason names the dispatch and the exact bounded wait command", reason.includes("wd-a") && /wait-host-commit\.mjs' --root '\/proj\/root' --dispatch wd-a --after 2026-11-25T10:00:00\.000Z/u.test(reason), reason);
  ok("C66 watch: the reason says why the turn must not end and that it is said once", reason.includes("starts no turn") && reason.includes("said once"), reason);
  ok("C66 watch: a root that cannot be quoted yields no continuation", buildContinuationReason(a, "/pro'j") === null);
}

// The shape hooks/guard-dispatch.mjs (launchEvents) really writes: no agentId; the agent type is the dispatched subagent type, with or without the plugin prefix.
function launchInLedger(rootDir, runner, sessionId, sliceId, atIso = "2026-11-25T10:00:00.000Z", agentType = "pipeline-core:goldfish-implementor") {
  appendEvent(join(rootDir, ".git"), runner, sessionId, { type: "launch", at: atIso, sliceId, agentType, model: "m1", writeScopeHash: "a".repeat(64), commitMode: "host-commit" });
}
const runCliRunner = (rootDir, inputObj, runner) => {
  const res = spawnSync(process.execPath, [SCRIPT], { input: JSON.stringify(inputObj), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: rootDir, ...(runner === undefined ? {} : { PIPELINE_STOP_RUNNER: runner }) } });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
};
{
  const rootDir = fixtureDir("watch-cli");
  writeGbFixture(rootDir);
  launchInLedger(rootDir, "claude", "sess-w", "wd-a");
  const r1 = runCliRunner(rootDir, { session_id: "sess-w" });
  const decided = r1.stdout.trim() === "" ? null : JSON.parse(r1.stdout);
  ok("C66 watch CLI: the turn is held once with a block naming the wait command", r1.status === 0 && decided?.decision === "block" && /wait-host-commit\.mjs' --root '.+' --dispatch wd-a --after 2026-11-25T10:00:00\.000Z/u.test(decided.reason), r1.stdout + r1.stderr);
  ok("C66 watch CLI: the continuation is the only output (the phase suggestion waits)", !r1.stdout.includes("security-scan"), r1.stdout);
  const marker = loadMarkerSafe(markerPath(rootDir, "sess-w"));
  ok("C66 watch CLI: the attempt is recorded before the next stop", Array.isArray(marker?.continuedDispatches) && marker.continuedDispatches.includes("wd-a@2026-11-25T10:00:00.000Z"), JSON.stringify(marker));
  const r2 = runCliRunner(rootDir, { session_id: "sess-w" });
  ok("C66 watch CLI: the next stop never continues again for the same dispatch", r2.status === 0 && !r2.stdout.includes('"decision"'), r2.stdout);
  ok("C66 watch CLI: the phase suggestion is emitted then, and the continuation record survives the dedup write", r2.stdout.includes("security-scan") && loadMarkerSafe(markerPath(rootDir, "sess-w"))?.continuedDispatches?.length === 1, r2.stdout);
  const r3 = runCliRunner(rootDir, { session_id: "sess-w" });
  ok("C66 watch CLI: a third stop is silent (dedup) and still never continues", r3.status === 0 && r3.stdout === "", r3.stdout);
  launchInLedger(rootDir, "claude", "sess-w", "wd-b", "2026-11-25T10:30:00.000Z");
  const r4 = runCliRunner(rootDir, { session_id: "sess-w" });
  ok("C66 watch CLI: a second dispatch gets its own single continuation", r4.stdout.includes('"decision":"block"') && r4.stdout.includes("--dispatch wd-b"), r4.stdout);
}
{
  const rootDir = fixtureDir("watch-cli-edges");
  writeGbFixture(rootDir);
  launchInLedger(rootDir, "claude", "sess-e", "wd-a");
  ok("C66 watch CLI: another session's ledger holds no dispatch of this session", !runCliRunner(rootDir, { session_id: "sess-other" }).stdout.includes('"decision"'));
  ok("C66 watch CLI: no session id -> silent about dispatches (no marker, no once-guarantee, so no continuation)", !runCliRunner(rootDir, {}).stdout.includes('"decision"'));
  const active = runCliRunner(rootDir, { session_id: "sess-e", stop_hook_active: true });
  ok("C66 watch CLI: stop_hook_active -> no continuation, and the attempt stays unspent", !active.stdout.includes('"decision"') && loadMarkerSafe(markerPath(rootDir, "sess-e"))?.continuedDispatches === undefined, active.stdout);
  ok("C66 watch CLI: after that the continuation still comes once", runCliRunner(rootDir, { session_id: "sess-e" }).stdout.includes('"decision":"block"'));
  appendEvent(join(rootDir, ".git"), "claude", "sess-e", { type: "finish", at: "2026-11-25T10:10:00.000Z", sliceId: "wd-a", how: "subagent-stop" });
  launchInLedger(rootDir, "claude", "sess-f", "wd-z");
  appendEvent(join(rootDir, ".git"), "claude", "sess-f", { type: "finish", at: "2026-11-25T10:10:00.000Z", sliceId: "wd-z", how: "subagent-stop" });
  ok("C66 watch CLI: a dispatch that has returned (finish) is not continued", !runCliRunner(rootDir, { session_id: "sess-f" }).stdout.includes('"decision"'));
  // A child that has already stopped without a commit (stop-failed or checkpoint; no terminal dispatch record) is still live in the ledger and
  // still unheard by the coordinator: its one continuation names the wait, which then answers with the recovery at once.
  const stopped = fixtureDir("watch-cli-stopped");
  writeGbFixture(stopped);
  launchInLedger(stopped, "claude", "sess-s", "wd-a");
  writeNativeGoldfishStopOutcome({ commonDir: join(stopped, ".git"), dispatchId: "wd-a", result: { status: "recovery-required", code: "AGY-HOST-COMMIT-PATH-MISMATCH", commit: null }, message: "differ", now: () => new Date("2026-11-25T10:05:00.000Z") });
  ok("C66 watch CLI: a child that stopped without a commit still gets its single continuation", runCliRunner(stopped, { session_id: "sess-s" }).stdout.includes("--dispatch wd-a"));
  // Unwritable marker -> no once-guarantee -> no continuation (a loop would be worse than silence).
  const blocked = fixtureDir("watch-cli-unwritable");
  writeGbFixture(blocked);
  launchInLedger(blocked, "claude", "sess-u", "wd-a");
  mkdirSync(markerPath(blocked, "sess-u"), { recursive: true }); // a directory where the marker file must go
  ok("C66 watch CLI: a marker that cannot be written emits no continuation", !runCliRunner(blocked, { session_id: "sess-u" }).stdout.includes('"decision"'));
}
{
  // The Antigravity adapter names its runner: the ledger of that runner is the one read, and a Claude run never reads it.
  const rootDir = fixtureDir("watch-cli-agy");
  writeGbFixture(rootDir);
  launchInLedger(rootDir, "antigravity", "sess-a", "wd-a", undefined, "goldfish-implementor"); // Antigravity's TypeName carries no plugin prefix
  ok("C66 watch CLI: the claude runner does not see an antigravity ledger", !runCliRunner(rootDir, { session_id: "sess-a" }).stdout.includes('"decision"'));
  ok("C66 watch CLI: PIPELINE_STOP_RUNNER=antigravity reads the antigravity ledger", runCliRunner(rootDir, { session_id: "sess-a" }, "antigravity").stdout.includes('"decision":"block"'));
  ok("C66 watch CLI: a malformed runner name falls back to claude", !runCliRunner(rootDir, { session_id: "sess-a2" }, "../x").stdout.includes('"decision"'));
}
{
  // The Antigravity adapter: stdout stays `{}` (the one output every runner reads as "no decision"); the notice is stderr text.
  const rootDir = fixtureDir("watch-agy-adapter");
  writeGbFixture(rootDir);
  launchInLedger(rootDir, "antigravity", "sess-b", "wd-a");
  const hook = fileURLToPath(new URL("./antigravity-stop-hook.mjs", import.meta.url));
  const res = spawnSync(process.execPath, [hook], { input: JSON.stringify({ session_id: "sess-b", workspacePaths: [rootDir] }), encoding: "utf8" });
  ok("C66 watch AGY adapter: stdout is {} and the continuation reaches the agent as stderr text", res.status === 0 && res.stdout.trim() === "{}" && res.stderr.includes("wait-host-commit.mjs") && res.stderr.includes("--dispatch wd-a"), `${res.stdout} | ${res.stderr}`);
  const again = spawnSync(process.execPath, [hook], { input: JSON.stringify({ session_id: "sess-b", workspacePaths: [rootDir] }), encoding: "utf8" });
  ok("C66 watch AGY adapter: said once", !again.stderr.includes("wait-host-commit.mjs"), again.stderr);
}

// ---- cleanup + summary -----------------------------------------------------------------
try {
  rmSync(WORKDIR, { recursive: true, force: true });
} catch {
  // best-effort cleanup; leftover temp dirs never fail the suite
}

{
  const root = fixtureDir("h5-private-coordinator");
  mkdirSync(join(root, ".git"), { recursive: true });
  const coordinator = createCloseCoordinator({
    lifecycleId: "close-f1",
    featureId: "F1",
    activeFeature: { id: "F1", planPath: "specs/f1/prd.md", phase: "implementation" },
    authority: {
      implementationResultSha256: null,
      pipelineStateSha256: "1".repeat(64),
      planSha256: "2".repeat(64),
      prdSha256: "3".repeat(64),
      specSha256: "4".repeat(64),
    },
  });
  storeCloseCoordinator({
    gitCommonDir: join(root, ".git"),
    coordinator,
    expectedRawSha256: null,
  });
  const discovered = loadCloseCoordinatorSafe(root, stateFixture("implementation"));
  ok("H5 Stop discovery reads the exact private coordinator", discovered?.lifecycleId === "close-f1");
  const message = resolveSuggestion(manifestFixture(), stateFixture("implementation"), discovered);
  ok("H5 Stop discovery names the durable next transition", message?.includes("checkpointed"), message);
  const forgedProjection = resolveSuggestion(
    manifestFixture(),
    stateFixture("implementation", { coordinatorPhase: "closed-local" }),
  );
  ok("H5 project State cannot forge a terminal coordinator phase", forgedProjection?.includes("security-scan"), forgedProjection);
}

{
  const coordinatorSuggestion = resolveSuggestion(
    manifestFixture(),
    stateFixture("implementation"),
    { phase: "candidate-frozen" },
  );
  ok("coordinator phase names exact next transition", coordinatorSuggestion.includes("final-verify-green"));
  const terminalSuggestion = resolveSuggestion(
    manifestFixture(),
    stateFixture("implementation"),
    { phase: "closed-local" },
  );
  ok("coordinator terminal is silent", terminalSuggestion === null);
}

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length > 0) {
  console.log("Failures:");
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
