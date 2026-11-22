// SPDX-License-Identifier: SUL-1.0
/**
 * Regression pin: pipeline.design-course-run-v2-refuses-its-own-documented-routes (AC-151).
 *
 * Original defect (K5-9, K5-8, K5-11, K3-16 + revision-path dispatch gap): the `--run-v2` design
 * course refused its own documented routes. The behavioural resolution is RETIREMENT, not repair:
 * the course, its mandatory Advisor / exception-rationale / readiness steps and the dispatch
 * supersede step are replaced by the ordinary design route (`present-plan --review-receipt`).
 * This pin maps each original clause to that outcome and never revives a retired step.
 *
 *   Clause                                          Superseding outcome pinned here
 *   K5-9  OUTPUT-COLLISION on prefixed paths        runDesignCourseV2 / CLI return the typed retirement
 *                                                   for exactly the colliding input; no collision refusal
 *   K5-8  agent-authored exception rationale        the rationale input is never read or required
 *   K5-11 preparation left behind, no resume        nothing is ever created, so nothing is left behind and
 *                                                   a pre-existing preparation is not "EXISTS"-refused
 *   K3-16 Advisor host fixture on native Windows    Advisor course retired; the fixture's POSIX gate stays a
 *                                                   typed host limitation (Linux/WSL run, owner Coordinator)
 *   Revision-path / zero-override route (R5-6/R5-8) ordinary route `present-plan --review-receipt` is the
 *                                                   named, accepted route; the retired flags name it
 *   Legacy repair consumers                         the producer/inspection exports are retained
 *
 * Fixtures live under the repository scratch/ directory (not the OS temp dir).
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as designCourse from "../../scripts/design-course-session.mjs";
import { DESIGN_COURSE_RETIRED, RETIRED_DESIGN_ROUTE_HINT } from "../retired-design-codes.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(HERE, "..", "..");
const REPO = resolve(PLUGIN, "..", "..");
const SCRIPT = join(PLUGIN, "scripts", "design-course-session.mjs");
const STATE_SCRIPT = join(PLUGIN, "scripts", "pipeline-state.mjs");
const ORDINARY_ROUTE = "present-plan --review-receipt";
const HOST_LIMITATION = "HOST-LIMITATION-NO-WINDOWS-AUTHORITY-ANCESTOR: owner Coordinator, due 2026-10-19, Linux/WSL run (PO K7)";

const scratchRoot = join(REPO, "scratch");
const work = join(scratchRoot, `design-course-run-v2-pin-${process.pid}`);
mkdirSync(work, { recursive: true });
after(() => { rmSync(work, { recursive: true, force: true }); });

const SHA = "a".repeat(64);
const PREFIX = "specs/feat/evidence/design-course/claude";
/** The K5-9 shape: no --advisor-result, every output path starts with `<output-prefix>.`. */
const collidingInput = (root) => ({
  root, pluginRoot: PLUGIN, runner: "claude", featureId: "feat", authoringDispatchId: "author-1",
  readinessDispatchId: "ready-1", outputPrefix: PREFIX,
  preparationPath: `${PREFIX}.preparation.json`, readinessPath: `${PREFIX}.receipt.json`,
  packagePath: `${PREFIX}.package.json`, confirmProducerExecution: true,
  sources: Object.fromEntries(["input", "prd", "spec", "design", "traceability"].map((n) => [n, { path: `docs/${n}.md`, sha256: SHA }])),
});
const forbidden = (name) => () => { throw new Error(`${name} must never run for a retired course`); };
const trapped = { execFileSync: forbidden("execFileSync"), executeProducer: forbidden("executeProducer"),
  readPreparation: forbidden("readPreparation"), buildPackageV2: forbidden("buildPackageV2") };

function snapshot(dir) {
  const out = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name); out.push(p.slice(dir.length)); if (e.isDirectory()) walk(p); } };
  walk(dir); return out.sort();
}
function assertRetired(result, label) {
  assert.equal(result?.ok, false, `${label}: ok must be false`);
  assert.equal(result.code, DESIGN_COURSE_RETIRED, `${label}: typed retirement code, got ${result?.code}`);
  assert.ok(String(result.hint).includes(ORDINARY_ROUTE), `${label}: hint names the ordinary route`);
  assert.equal(result.implementationAuthority, false);
}
function fixture(name) {
  const dir = join(work, name);
  mkdirSync(join(dir, ...PREFIX.split("/").slice(0, -1)), { recursive: true });
  return dir;
}

test("A1 K5-9: the documented prefixed-path route returns the typed retirement, not DESIGN-COURSE-OUTPUT-COLLISION", async () => {
  const dir = fixture("a1");
  const result = await designCourse.runDesignCourseV2(collidingInput(dir), trapped);
  assertRetired(result, "prefixed paths, no advisor result");
  assert.notEqual(result.code, "DESIGN-COURSE-OUTPUT-COLLISION");
  // Un-confirmed and resumed (advisor result supplied) variants of the same documented route.
  assertRetired(await designCourse.runDesignCourseV2({ ...collidingInput(dir), confirmProducerExecution: false }, trapped), "unconfirmed");
  assertRetired(await designCourse.runDesignCourseV2({ ...collidingInput(dir), advisorProducerResult: { status: "answered" } }, trapped), "resumed");
  assertRetired(await designCourse.runDesignCourseV2(undefined, trapped), "no input at all");
});

test("A2 K5-8: no exception rationale (or other agent-authored evidence) is required or consumed", async () => {
  const dir = fixture("a2");
  const input = { ...collidingInput(dir), proposedExceptionRationale: "agent rationale", disposition: { x: 1 }, revisions: [{ y: 2 }] };
  assertRetired(await designCourse.runDesignCourseV2(input, trapped), "with rationale");
  assertRetired(await designCourse.runDesignCourseV2({ ...collidingInput(dir), proposedExceptionRationale: undefined }, trapped), "without rationale");
  assert.deepEqual(snapshot(dir).filter((p) => /rationale|evidence[\\/]exception/iu.test(p)), [], "nothing authored");
});

test("A3 K5-11: a retired run leaves nothing behind and a pre-existing preparation does not wedge it (idempotent)", async () => {
  const dir = fixture("a3");
  const before = snapshot(dir);
  assertRetired(await designCourse.runDesignCourseV2(collidingInput(dir), trapped), "first run");
  assert.deepEqual(snapshot(dir), before, "first run created no file");
  const prep = join(dir, ...`${PREFIX}.preparation.json`.split("/"));
  writeFileSync(prep, "stale-preparation");
  const second = await designCourse.runDesignCourseV2(collidingInput(dir), trapped);
  assertRetired(second, "rerun over a leftover preparation");
  assert.notEqual(second.code, "DESIGN-COURSE-PREPARATION-EXISTS");
  assert.equal(readFileSync(prep, "utf8"), "stale-preparation", "leftover untouched");
  assert.deepEqual(await designCourse.runDesignCourseV2(collidingInput(dir), trapped), second, "repeat call is identical");
});

test("A4 the CLI --run-v2 route (with every documented flag) exits 2 with the typed retirement and writes nothing", () => {
  const dir = fixture("a4");
  const before = snapshot(dir);
  const argv = [SCRIPT, "--run-v2", "--execute", "--root", dir, "--plugin-root", PLUGIN, "--runner", "claude",
    "--feature-id", "feat", "--authoring-dispatch-id", "author-1", "--readiness-dispatch-id", "ready-1",
    "--output-prefix", PREFIX, "--preparation", `${PREFIX}.preparation.json`, "--receipt", `${PREFIX}.receipt.json`,
    "--package", `${PREFIX}.package.json`,
    "--exception-rationale", "evidence/never-read.md", SHA, "--advisor-result", "evidence/never-read.json", SHA];
  const run = spawnSync(process.execPath, argv, { cwd: dir, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 2, `exit code; stderr: ${run.stderr}`);
  const parsed = JSON.parse(run.stdout.trim());
  assertRetired(parsed, "CLI");
  assert.equal(parsed.hint, RETIRED_DESIGN_ROUTE_HINT);
  assert.deepEqual(snapshot(dir), before, "CLI wrote nothing");
  const bare = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8", timeout: 60_000 });
  assert.equal(bare.status, 2);
  assertRetired(JSON.parse(bare.stdout.trim()), "CLI without flags");
});

test("A5 ordinary route: the superseding present-plan --review-receipt route is the named, live route; the old flags are retired onto it", async () => {
  const { readdirSync } = await import("node:fs");
  const scriptsDir = join(PLUGIN, "scripts");
  assert.ok(RETIRED_DESIGN_ROUTE_HINT.includes(ORDINARY_ROUTE));
  const source = readdirSync(scriptsDir).filter((n) => /^pipeline-state(?:-c34-\d+)?\.mjs$/u.test(n)).sort().map((n) => readFileSync(join(scriptsDir, n), "utf8")).join("\n");
  assert.match(source, /--review-receipt/u, "present-plan consumes --review-receipt");
  assert.match(source, /DWP-PRESENT-RETIRED: use present-plan --review-receipt/u, "design-workflow-package flag retires onto it");
  assert.match(source, /DWP-APPROVAL-REQUEST-RETIRED: use present-plan --review-receipt/u);
  // The retired flag is refused by the real CLI before any state access.
  const run = spawnSync(process.execPath, [STATE_SCRIPT, "present-plan", "--by", "coordinator",
    "--design-workflow-package", "specs/x/design-workflow-package.json"], { cwd: fixture("a5"), encoding: "utf8", timeout: 60_000,
    env: { ...process.env, CLAUDE_PROJECT_DIR: fixture("a5") } });
  assert.notEqual(run.status, 0);
  assert.match(`${run.stdout}\n${run.stderr}`, /DWP-PRESENT-RETIRED/u);
  assert.ok(`${run.stdout}\n${run.stderr}`.includes(ORDINARY_ROUTE));
});

test("A6 ordinary route end to end (zero override, no authoring-dispatch supersede): full e2e run", { skip: process.platform === "win32" ? HOST_LIMITATION : false }, () => {
  // Runs the existing route-1/route-4 examiners of design-approval-route.e2e.test.mjs unchanged.
  const run = spawnSync(process.execPath, ["--test", "--test-name-pattern=route 1|route 4",
    join(PLUGIN, "scripts", "design-approval-route.e2e.test.mjs")], { encoding: "utf8", timeout: 600_000 });
  assert.equal(run.status, 0, run.stdout.slice(-2000));
});

test("A7 K3-16 / R4-8: the Advisor host fixture's native-Windows run is a typed host limitation on Linux/WSL, not a revived Advisor step", { skip: process.platform === "win32" ? "HOST-LIMITATION-NO-POSIX-DIRECTORY-MODES: owner Coordinator, due 2026-10-19, Linux/WSL run (PO K7)" : false }, () => {
  // On Linux/WSL: the sibling pin proves the real readinessFixture builds a host store.
  const run = spawnSync(process.execPath, ["--test", join(HERE, "design-workflow-package-v2-readiness-fixture-fails-on-windows.test.mjs")],
    { encoding: "utf8", timeout: 300_000 });
  assert.equal(run.status, 0, run.stdout.slice(-2000));
});

test("A8 legacy repair consumers stay exported and callable (nothing deleted, nothing revived)", () => {
  for (const name of ["buildDesignCourseProducerAction", "executeDesignCourseProducer", "inspectDesignCourseSession",
    "inspectDesignCourseSubmission", "writeVerifiedReadinessPreparation", "buildFinalDesignReviewRequest", "runDesignCourseV2", "main"]) {
    assert.equal(typeof designCourse[name], "function", `${name} export retained`);
  }
  assert.equal(existsSync(join(REPO, "scratch")), true);
});

// A10 (D125 / ADR-0085, K111): the revision path under the restated single-review acceptance. The library contract of a
// revision (delta receipt, rebind, one request) is pinned by revised-native-design-cannot-reach-a-new-advisor-course (v);
// command admission of the initial and delta receipt spellings by the D64 walk (lifecycle-coordination-commands-refused-as-
// implementation-writes). What neither runs is the whole revision chain through the real guards: reopen-design, submit-plan,
// the delta receipt producer, and the present-plan that carries BOTH receipts (the CLI accepts the whole chain, L3).
// Real lifecycle-ready guard plus real dev-plan shell lane; the recording seam answers `ineligible`, so a refusal is a refusal.
async function revisionChainSteps(f, hooks, { receiptCount }) {
  const { PIPELINE_STATE_SCRIPT, DESIGN_REVIEW_RECEIPT_SCRIPT } = await import("../guard/constants.mjs");
  const { devPlanShellRefusalHit } = await import("../guard/devplan-shell-lane.mjs");
  const lane = { inspectProjectOnboardingV3Fn() { throw new Error("fixture: no onboarding observation"); } };
  const quote = (word) => `'${word.replaceAll("'", "'\"'\"'")}'`;
  const render = (action) => [action.executable, ...action.argv].map(quote).join(" ");
  const action = (script, ...argv) => ({ executable: process.execPath, argv: [script, ...argv] });
  const review = `specs/${f.featureId}/review`;
  const first = `${review}/design-review-receipt-1.json`;
  const delta = `${review}/design-review-receipt-2.json`;
  const third = `${review}/design-review-receipt-3.json`;
  const receipts = [first, delta, third].slice(0, receiptCount).flatMap((path) => ["--review-receipt", path]);
  // The producer runs for real, as in the D64 walk: round 1 is on disk before the revision, round 2 is its delta.
  mkdirSync(join(f.root, review), { recursive: true });
  writeFileSync(join(f.root, `${review}/design-review-1.md`), "# Critic report\n\nVerdict: FINDINGS\n");
  writeFileSync(join(f.root, `${review}/design-review-2.md`), "# Critic report\n\nVerdict: PASS\n");
  const produce = (...argv) => spawnSync(process.execPath, [join(PLUGIN, "scripts", "design-review-receipt.mjs"), "create", "--repo", f.root,
    "--feature", f.featureId, "--prd", f.sources.prd.path, "--spec", f.sources.spec.path, ...argv],
  { cwd: f.root, encoding: "utf8", env: { ...process.env, CLAUDECODE: "1" }, timeout: 60_000 });
  const round1 = produce("--report", `${review}/design-review-1.md`, "--open-finding", "F-1", "--out", first);
  assert.equal(round1.status, 0, `round 1 receipt producer: ${round1.stderr}`);
  const steps = [
    // C28e (PO decision 2026-11-13), restated in place (QG-04): the agent's step is the preview; the void itself is the PO's own step in
    // their terminal (PO-REOPEN-HUMAN-ONLY, po-only-discard-boundary.test.mjs PODB009), so no agent guard admits it.
    ["reopen-design preview", action(PIPELINE_STATE_SCRIPT, "reopen-design", "--by", "Fixture PO", "--dry-run")],
    ["submit-plan", action(PIPELINE_STATE_SCRIPT, "submit-plan", "--by", "Fixture", "--profile", "feature")],
    ["delta receipt", action(DESIGN_REVIEW_RECEIPT_SCRIPT, "create", "--repo", f.root, "--feature", f.featureId, "--report", `${review}/design-review-2.md`,
      "--prd", f.sources.prd.path, "--spec", f.sources.spec.path, "--previous", first, "--out", delta)],
    ["present-plan with the receipt chain", action(PIPELINE_STATE_SCRIPT, "present-plan", "--by", "Fixture", ...receipts)],
  ];
  return steps.map(([label, a]) => {
    if (label === "present-plan with the receipt chain") {
      // The revision itself: the finding is fixed in the Spec, so the delta receipt has a changed source to review.
      writeFileSync(join(f.root, f.sources.spec.path), `${readFileSync(join(f.root, f.sources.spec.path), "utf8")}\nF-1 fixed.\n`);
      const made = produce("--report", `${review}/design-review-2.md`, "--previous", first, "--out", delta);
      assert.equal(made.status, 0, `round 2 delta receipt producer: ${made.stderr}`);
      writeFileSync(join(f.root, third), readFileSync(join(f.root, delta)));
    }
    const guard = hooks.actualGuard(a, f.root);
    const hit = devPlanShellRefusalHit(render(a), f.root, lane);
    return { label, code: guard.code, lane: hit?.lane ?? null, stderr: String(guard.stderr).split("\n")[0] };
  });
}

test("A10 revision path (single-review route): the reopen-design preview, submit-plan, the delta receipt and present-plan over both receipts are admitted by the real guards with zero overrides", async () => {
  const hooks = await import("../../hooks/design-course-command-admission.test.mjs");
  const f = hooks.fixture("feature");
  try {
    const admitted = await revisionChainSteps(f, hooks, { receiptCount: 2 });
    assert.deepEqual(admitted.filter((s) => s.code !== 0 || s.lane !== null).map((s) => `${s.label}: guard exit ${s.code}${s.lane ? `, lane ${s.lane}` : ""}; ${s.stderr}`), [],
      "a revision-path command is refused by a real guard");
    assert.equal(admitted.length, 4);
    // L3 (PO decision 2026-11-13, delta rounds until pass): a third receipt is part of the route, so the guards admit the argv
    // shape; whether the three files form a chain is the writer's check (DCC-REVIEW-DELTA-CHAIN, design-consistency-check.test.mjs).
    const g = hooks.fixture("feature");
    try {
      const three = await revisionChainSteps(g, hooks, { receiptCount: 3 });
      assert.deepEqual([three.at(-1).code, three.at(-1).lane], [0, null], `present-plan with a third receipt is admitted by the guards: ${three.at(-1).stderr}`);
    } finally { g.cleanup(); }
  } finally { f.cleanup(); }
});

test("A9 RED mirror: with the retirement line removed from a scratch mirror, the same K5-9 input is NOT retired, so A1 can fail", async () => {
  const source = readFileSync(SCRIPT, "utf8");
  const marker = "  return retiredDesignResult(DESIGN_COURSE_RETIRED);\n  if (input.confirmProducerExecution";
  assert.equal(source.split(marker).length, 2, "exactly one retirement short-circuit in runDesignCourseV2");
  const libUrl = pathToFileURL(join(PLUGIN, "lib")).href;
  const mirror = source.replace(marker, "  if (input.confirmProducerExecution")
    .replaceAll('"../lib/', `"${libUrl}/`)
    .replaceAll('from "./', `from "${pathToFileURL(join(PLUGIN, "scripts")).href}/`)
    .replaceAll('import("./', `import("${pathToFileURL(join(PLUGIN, "scripts")).href}/`);
  const mirrorPath = join(work, "design-course-session.mirror.mjs");
  writeFileSync(mirrorPath, mirror);
  const mod = await import(pathToFileURL(mirrorPath).href);
  const dir = fixture("a9");
  const result = await mod.runDesignCourseV2(collidingInput(dir), trapped);
  assert.throws(() => assertRetired(result, "mirror"), "assertRetired rejects the un-retired mirror result");
  // The mirror reproduces the original K5-9 symptom class (a non-retirement refusal for the documented route).
  assert.notEqual(result.code, DESIGN_COURSE_RETIRED);
});
