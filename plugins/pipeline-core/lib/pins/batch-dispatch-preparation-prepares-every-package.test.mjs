// SPDX-License-Identifier: SUL-1.0
// C72 W2-RT1 (intake rows B25, B13, C20, C29, C13; criterion AC-264): a batch of packages is prepared whole even when the registry lock of a
// dead owner is met on the way, the child preflight withholds an orientation block a child cannot act on, the dispatcher loads the
// observer modules only when a call needs them, and the model-role documentation names the route the selector admits.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareGoldfishBatch } from "../../scripts/prepare-dispatch.mjs";
import { scopePreflightToRole } from "../pipeline-start-preflight-core.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const PLUGIN = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const ok = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: "" });
const no = (value) => ({ status: 2, stdout: JSON.stringify(value), stderr: "" });
const BUILT = { ok: true, sha256: "b".repeat(64), warnings: [], dispatchCall: { tool: "Agent", promptPointer: "pointer" } };
const PACKAGES = [1, 2, 3, 4, 5].map((n) => `scratch/p${n}.package.json`);
const held = (owner, repair) => no({ ready: false, warnings: [], findings: [{ code: "DBG-PROBE-REGISTRY-LOCK-HELD", message: `the session-authority registry lock is held by pid 4242 (${owner})`, repair }] });

/** A step runner: the first probe of every package after the first meets the lock until a heal step ran. */
function lockedBatch({ healClears = true, owners = () => "dead" } = {}) {
  const calls = [];
  let healed = false;
  let probes = 0;
  const runCommand = (executable, argv) => {
    const name = basename(argv[0]);
    const verb = argv[1];
    calls.push(`${name} ${verb}`);
    if (name === "session-authority-repair.mjs") { if (healClears) healed = true; return ok({ status: "retired" }); }
    if (name === "dispatch-briefing.mjs" && verb === "probe") {
      probes += 1;
      return !healed && probes > 1 ? held(owners(probes), `repair: run heal number ${probes}`) : ok({ ready: true, findings: [], warnings: [] });
    }
    if (name === "dispatch-briefing.mjs" && verb === "build") return ok(BUILT);
    assert.fail(`unexpected step ${name} ${verb}`);
  };
  return { runCommand, calls };
}

test("B25: a batch of five packages prepares all five when a dead owner's registry lock is met, and prints a progress line per package", () => {
  const steps = lockedBatch();
  const lines = [];
  const result = prepareGoldfishBatch({ root: "/r", packages: PACKAGES }, { readFile: () => JSON.stringify({ runner: "claude" }), runCommand: steps.runCommand, progress: (line) => lines.push(line), pause: () => {} });
  assert.equal(result.status, "ready", JSON.stringify(result).slice(0, 600));
  assert.equal(result.batch.length, 5);
  assert.ok(result.batch.every((entry) => entry.status === "ready"));
  assert.ok(steps.calls.some((call) => call.startsWith("session-authority-repair.mjs")), "the dead owner's lock was retired inside the batch");
  for (const packagePath of PACKAGES) assert.ok(lines.some((line) => line.includes(packagePath)), `a progress line names ${packagePath}`);
});

test("B25: a lock that does not clear stops the packages with ONE consolidated repair, and every package retries a bounded number of times", () => {
  const steps = lockedBatch({ healClears: false, owners: (n) => (n % 2 === 0 ? "dead" : "live") });
  const result = prepareGoldfishBatch({ root: "/r", packages: PACKAGES }, { readFile: () => JSON.stringify({ runner: "claude" }), runCommand: steps.runCommand, progress: () => {}, pause: () => {} });
  assert.equal(result.status, "stopped");
  const lockStops = result.batch.filter((entry) => entry.status === "stopped" && entry.stop.code === "DBG-PROBE-REGISTRY-LOCK-HELD");
  assert.ok(lockStops.length >= 1);
  assert.equal(new Set(lockStops.map((entry) => entry.stop.repair)).size, 1, "one repair for the one lock, never two different ones");
  assert.ok(steps.calls.filter((call) => call.startsWith("dispatch-briefing.mjs probe")).length <= PACKAGES.length * 3, "retries are bounded");
});

test("C29: a Goldfish or Critic child envelope withholds an orientation block that is blocked or unresolved, and keeps a recorded decision", () => {
  const blocked = { status: "unavailable", guidance: "x".repeat(400), findings: [{ code: "ARCH-CONTINUITY-SOURCE-UNRESOLVED" }], nextAction: null };
  const recorded = { status: "decision-recorded", adoption: { decisionRef: "po-1" }, physicalMap: { status: "ready" }, nextAction: null };
  for (const role of ["goldfish", "critic"]) {
    const scoped = scopePreflightToRole({ status: "ready", executionBoundary: "default", architectureOrientation: blocked }, { role });
    assert.equal(scoped.architectureOrientation.withheldForRole, role);
    assert.equal(JSON.stringify(scoped.architectureOrientation).includes("ARCH-CONTINUITY-SOURCE-UNRESOLVED"), false);
    assert.ok(scoped.roleScope.coordinatorActionsWithheld.includes("architectureOrientation"));
    const kept = scopePreflightToRole({ status: "ready", executionBoundary: "default", architectureOrientation: recorded }, { role });
    assert.deepEqual(kept.architectureOrientation, recorded);
  }
});

test("B13: the dispatcher imports the trace and the governance-scope modules lazily, not for every tool call", () => {
  const text = PLUGIN("hooks/pretool-dispatch.mjs");
  assert.doesNotMatch(text, /^import .*authority-trace-hook\.mjs/mu);
  assert.doesNotMatch(text, /^import .*governance-scope\.mjs/mu);
  assert.match(text, /import\("\.\.\/lib\/governance-scope\.mjs"\)/u);
  assert.match(text, /import\("\.\.\/lib\/authority-trace-hook\.mjs"\)/u);
});

test("C13: both model-role references name the route form the selector admits and where a refusal lists the others", () => {
  for (const file of ["model-role-codex-claude.md", "model-role-antigravity.md"]) {
    const text = PLUGIN(`skills/pipeline-start/references/${file}`);
    assert.match(text, /model-role-dispatch-select\.mjs/u, file);
    assert.match(text, /--task-route duty\.implement/u, file);
    assert.match(text, /availableTaskRoutes/u, file);
  }
});

test("pin location", () => { assert.ok(HERE.length > 0); });
