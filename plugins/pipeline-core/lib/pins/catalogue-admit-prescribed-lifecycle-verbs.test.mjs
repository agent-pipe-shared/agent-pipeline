// SPDX-License-Identifier: SUL-1.0
// Pin for backlog item pipeline.catalogue-admit-prescribed-lifecycle-verbs (AC-123, ALF-C-P11-04).
// Acceptance: every lifecycle verb the design course prescribes (`present-plan`,
// `design-course-session --run-v2`, `submit-plan`/`reopen-design`/`set-phase`) runs for the
// agent in the state where it is prescribed -- the real guard classifies and admits the exact
// emitted shape -- WITHOUT a broad grammar relaxation (tampered shapes stay refused).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { test } from "node:test";
import { isolateFromStoredOperatorLabel } from "../test-tmpdir.mjs";
isolateFromStoredOperatorLabel();
// Host fact (measured; first-enrollment-enters-retirement-before-consent.test.mjs): the State authority route
// fails WT-GIT-FAILED on a Git root with no HEAD commit. The adjacent fixture() never commits, so on this
// host every case below stops inside fixture() at submit-plan. See the report: a born-HEAD fixture is needed.
// The pin therefore carries a local copy of fixture() plus one hooks-enabled empty base commit.
import { actualGuard, advisorAction } from "../../hooks/design-course-command-admission.test.mjs";
import { execFileSync as runFixtureGit } from "node:child_process";
import { isSanctionedLifecycleCommand } from "../../hooks/guard-lifecycle-ready.mjs";
import { run, statePath } from "../../scripts/pipeline-state.mjs";
import { main as courseMain } from "../../scripts/design-course-session.mjs";
import { createHash } from "node:crypto";
import { writeCurrentDesignReviewReceipt } from "../design-review-receipt-test-support.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pluginRoot = resolve(here, "../..");
const stateScript = join(pluginRoot, "scripts/pipeline-state.mjs");
const courseScript = join(pluginRoot, "scripts/design-course-session.mjs");
const quote = value => `'${value.replaceAll("'", "'\"'\"'")}'`;
const render = action => [action.executable, ...action.argv].map(quote).join(" ");
const digest = value => createHash("sha256").update(value).digest("hex");
const HOST_LIMITATION = "host-limitation: native Windows host cannot create directory symlinks or mode bits; "
  + "owner Coordinator, due 2026-10-19, to run on Linux/WSL (PO decision K7)";

const names = ["input", "prd", "spec", "design", "traceability"];
const candidate = { commit: "a".repeat(40), tree: "b".repeat(40) };
function fixtureCapture(fn) {
  const stdout = []; const stderr = [];
  const beforeLog = console.log; const beforeError = console.error;
  console.log = (...values) => stdout.push(values.join(" "));
  console.error = (...values) => stderr.push(values.join(" "));
  try { return { code: fn(), stdout: stdout.join("\n"), stderr: stderr.join("\n") }; }
  finally { console.log = beforeLog; console.error = beforeError; }
}
// Local copy of fixture() from hooks/design-course-command-admission.test.mjs, plus a born-HEAD base commit.
function fixture(profile = "feature") {
  const scratch = resolve(pluginRoot, "../../scratch");
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, "alf-c-p11-04b-fixture-"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  runFixtureGit("git", ["init", "-q", root], { env });
  // Host fact: the State authority route fails WT-GIT-FAILED on a Git root with no HEAD commit.
  runFixtureGit("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "commit", "-q", "--allow-empty", "-m", "test: fixture base", "-m", "AI-Assisted: true\nDispatch: ALF-C-P11-04B (goldfish)"], { env });
  const featureId = "feature-test"; const authoringDispatchId = "authoring-1";
  const planPath = `specs/${featureId}/prd.md`; const specPath = `specs/${featureId}/spec.md`;
  const now = "2026-10-03T00:00:00.000Z";
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, `specs/${featureId}`), { recursive: true });
  mkdirSync(join(root, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(root, ".agent-pipeline/onboarding-consent.json"), JSON.stringify({
    schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: now,
  }));
  // AC-264 / D85: this root is governed (consent marker), so submit-plan also needs a Spec whose delivery hand-off is ready: one admitted criterion row.
  const spec = "# Technical Spec\nGuard admission regression.\n\n## Acceptance criteria\n\n| # | Criterion |\n| --- | --- |\n| 1 | Guard admission regression. |\n";
  const plan = `<!-- po-language: en -->\n<!-- technical-spec-sha256: ${digest(spec)} -->\n# PRD\n${featureId}\n`;
  const sourcePaths = { input: `specs/${featureId}/design-input.md`, prd: planPath, spec: specPath,
    design: `specs/${featureId}/design.md`, traceability: `specs/${featureId}/traceability.md` };
  for (const name of names) writeFileSync(join(root, sourcePaths[name]), name === "prd" ? plan : name === "spec" ? spec : `${name} fixture bytes\n`);
  const sources = Object.fromEntries(names.map(name => [name, { path: sourcePaths[name], sha256: digest(readFileSync(join(root, sourcePaths[name]))) }]));
  // C75 Q (GW-12): submit-plan of an epic/feature plan needs a design review receipt over the current PRD and Spec bytes; the sources are final here.
  writeCurrentDesignReviewReceipt({ root, featureId, prdPath: planPath, specPath });
  const evidence = { schema: "pipeline.po-gate-authority-evidence.v1", humanFacing: "en",
    sourceSha256: "1".repeat(64), runtimeSha256: "2".repeat(64), receiptSha256: "3".repeat(64), repositoryFingerprint: "4".repeat(64) };
  const continuity = { schema: "pipeline.continuity.v0", featureId, revision: 0,
    runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null },
    authority: { prd: { path: planPath, sha256: sources.prd.sha256 }, spec: { path: specPath, sha256: sources.spec.sha256 }, result: null },
    queueHead: { packageId: "initial-planning", actionId: "review-plan", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null },
    blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null,
    capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" } };
  writeFileSync(statePath(root), JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: featureId, planPath, phase: "design" }, planApproved: false, continuity, updatedAt: now }));
  const deps = { dir: root, now: () => now, gitCandidate: () => ({ ok: true, ...candidate }),
    gitHead: () => ({ ok: true, commit: candidate.commit }),
    gitUserName: () => "Fixture", poGateProfile: () => ({ ok: true, value: evidence }),
    poGateAuthority: () => ({ ok: true, value: { ...evidence, schema: "pipeline.po-gate-authority.v2", planPath, planSha256: sources.prd.sha256, specPath, specSha256: sources.spec.sha256 } }),
    designAdvisoryAdmission: () => ({ ok: true, id: "a".repeat(64) }), runner: "codex",
    // D165-S4: submit-plan consults architecture readiness; this fixture has no architecture map, so it supplies a ready stub.
    architectureEntryReadiness: () => ({ status: "ready", code: null, nextAction: null }) };
  const submitted = fixtureCapture(() => run(["submit-plan", "--by", "coordinator", "--profile", profile], deps));
  assert.equal(submitted.code, 0, submitted.stderr);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  state.continuity.queueHead.dispatch = { dispatchId: authoringDispatchId };
  writeFileSync(statePath(root), JSON.stringify(state));
  return { root, deps, state, sources, featureId, authoringDispatchId, profile,
    cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const node = argv => ({ executable: process.execPath, argv });
const stateAction = (...argv) => node([stateScript, ...argv]);
const admitted = (action, f) => isSanctionedLifecycleCommand(render(action), f.root);
const guardCode = (action, f) => actualGuard(action, f.root).code;
function withFixture(profile, body) {
  const f = fixture(profile);
  let result;
  try { result = body(f); } catch (error) { f.cleanup(); throw error; }
  // A body that returns a promise must finish before the disposable root is removed.
  if (result && typeof result.then === "function") return result.finally(() => f.cleanup());
  f.cleanup();
  return result;
}
function receipt(f, name) {
  mkdirSync(join(f.root, "evidence"), { recursive: true });
  const path = `evidence/${name}.json`;
  writeFileSync(join(f.root, path), `{"receipt":"${name}"}\n`);
  return path;
}
function capture(fn) {
  const out = []; const before = console.log; const beforeErr = console.error;
  console.log = (...v) => out.push(v.join(" ")); console.error = () => {};
  try { return { code: fn(), stdout: out.join("\n") }; } finally { console.log = before; console.error = beforeErr; }
}

// ---- scratch mirror of the production verifier, for RED (never edits production) ----
const guardDir = join(pluginRoot, "lib/guard");
function mirrorSanctionedArgs(patch) {
  let source = readFileSync(join(guardDir, "sanctioned-args-scripts.mjs"), "utf8");
  source = source.replace(/from "(\.{1,2}\/[^"]+)"/gu, (_m, rel) => `from "${pathToFileURL(resolve(guardDir, rel)).href}"`);
  const patched = patch(source);
  assert.notEqual(patched, source, "mutation must change the mirror");
  const scratch = resolve(pluginRoot, "../../scratch");
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, "alf-c-p11-04-mirror-"));
  const file = join(dir, "mirror.mjs");
  writeFileSync(file, patched);
  return { file, dir };
}

test("L3: the guard's review-chain bound is the receipt module's structural bound", async () => {
  const { REVIEW_CHAIN_MAX_RECEIPTS } = await import("../guard/sanctioned-args-scripts.mjs");
  const { DESIGN_REVIEW_MAX_ROUNDS } = await import("../design-review-receipt.mjs");
  assert.equal(REVIEW_CHAIN_MAX_RECEIPTS, DESIGN_REVIEW_MAX_ROUNDS);
});

test("AC-123 present-plan: one, two and (L3, delta rounds until pass) three distinct review receipts are admitted by the real guard in design phase", () => {
  withFixture("feature", f => {
    const r1 = receipt(f, "review-1"); const r2 = receipt(f, "review-2"); const r3 = receipt(f, "review-3");
    const one = stateAction("present-plan", "--by", "Fixture", "--review-receipt", r1);
    const two = stateAction("present-plan", "--by", "Fixture", "--review-receipt", r1, "--review-receipt", r2);
    const three = stateAction("present-plan", "--by", "Fixture", "--review-receipt", r1, "--review-receipt", r2, "--review-receipt", r3);
    for (const action of [one, two, three]) {
      assert.equal(admitted(action, f), true, JSON.stringify(action.argv));
      assert.equal(guardCode(action, f), 0);
    }
    // mini presentation (no receipt) is also a prescribed shape
    assert.equal(admitted(stateAction("present-plan", "--by", "Fixture"), f), true);
  });
});

test("AC-123 present-plan: admission stays narrow (no broad grammar relaxation)", () => {
  withFixture("feature", f => {
    const r1 = receipt(f, "review-1");
    const aboveBound = Array.from({ length: 65 }, (_, index) => receipt(f, `bound-${index}`));
    writeFileSync(join(f.root, "evidence/not-json.txt"), "x");
    const rr = path => ["--review-receipt", path];
    const refusals = [
      ["65 receipts, above the structural bound", ["--by", "F", ...aboveBound.flatMap(rr)]],
      ["duplicate receipt", ["--by", "F", ...rr(r1), ...rr(r1)]],
      ["missing receipt file", ["--by", "F", ...rr("evidence/absent.json")]],
      ["non-json receipt", ["--by", "F", ...rr("evidence/not-json.txt")]],
      ["parent escape", ["--by", "F", ...rr("../outside.json")]],
      ["absolute receipt", ["--by", "F", ...rr(join(f.root, r1))]],
      ["flag-shaped presenter", ["--by", "--review-receipt", r1]],
      ["empty presenter", ["--by", "", ...rr(r1)]],
      ["extra flag", ["--by", "F", ...rr(r1), "--extra", "x"]],
      ["retired package flag", ["--by", "F", "--design-workflow-package", "evidence/design-workflow-package.json"]],
      ["receipt without presenter", [...rr(r1)]],
    ];
    for (const [label, args] of refusals) {
      const action = stateAction("present-plan", ...args);
      assert.equal(admitted(action, f), false, label);
      assert.equal(guardCode(action, f), 2, label);
    }
  });
});

test("AC-123 present-plan RED: a scratch mirror with widened receipt count admits what production refuses", async () => {
  return withFixture("feature", f => {
    const r = Array.from({ length: 65 }, (_, index) => receipt(f, `red-${index}`));
    const argv = ["present-plan", "--by", "F", ...r.flatMap(p => ["--review-receipt", p])];
    const mirror = mirrorSanctionedArgs(s => s.replace("export const REVIEW_CHAIN_MAX_RECEIPTS = 64;", "export const REVIEW_CHAIN_MAX_RECEIPTS = 65;"));
    return import(pathToFileURL(mirror.file).href).then(mod => {
      try {
        assert.equal(mod.sanctionedPipelineStateArgs(argv, f.root), true, "mutant mirror must admit 65 receipts");
        assert.equal(admitted(node([stateScript, ...argv]), f), false, "production must refuse the same argv");
      } finally { rmSync(mirror.dir, { recursive: true, force: true }); }
    });
  });
});

test("AC-123 present-plan RED: a scratch mirror without the duplicate check admits what production refuses", () => {
  return withFixture("feature", f => {
    const r1 = receipt(f, "red-dup");
    const argv = ["present-plan", "--by", "F", "--review-receipt", r1, "--review-receipt", r1];
    // The duplicate check is spelled the same in the `prepare-seal` branch (which precedes `present-plan`), so every occurrence is removed.
    const mirror = mirrorSanctionedArgs(s => s.replaceAll("|| receipts.has(args[index + 1])", ""));
    return import(pathToFileURL(mirror.file).href).then(mod => {
      try {
        assert.equal(mod.sanctionedPipelineStateArgs(argv, f.root), true);
        assert.equal(admitted(node([stateScript, ...argv]), f), false);
      } finally { rmSync(mirror.dir, { recursive: true, force: true }); }
    });
  });
});

test("AC-123 emitted command: the concrete present-plan action inspect emits is admitted by the real guard", () => {
  for (const profile of ["mini", "feature"]) withFixture(profile, f => {
    const observed = capture(() => run(["inspect"], f.deps));
    assert.equal(observed.code, 0);
    const action = JSON.parse(observed.stdout).nextAction;
    if (profile === "feature") {
      assert.equal(action.code, "DAB-REVIEW-RECEIPT-REQUIRED");
      assert.match(action.guidance, /present-plan --review-receipt/u);
      const concrete = stateAction("present-plan", "--by", "Fixture", "--review-receipt", receipt(f, "emitted-1"));
      assert.equal(guardCode(concrete, f), 0);
      return;
    }
    assert.ok(action.kind === "command" || action.kind === "collect-input", JSON.stringify(action));
    // Observed shapes: a derivable presenter yields a ready `command`; otherwise a `collect-input` whose
    // guidance carries the exact present-plan command text (no applyAction) with a presenter placeholder.
    if (action.kind === "collect-input") assert.match(action.guidance, /present-plan --by "<submitter's name>"/u, JSON.stringify(action));
    const concrete = action.kind === "command" ? action : stateAction("present-plan", "--by", "<submitter's name>");
    assert.equal(concrete.argv[1], "present-plan");
    // The emitted shape carries a presenter placeholder; the collected value replaces it.
    const argv = concrete.argv.map((word, i) => (concrete.argv[i - 1] === "--by" ? "Fixture" : word));
    const filled = { executable: concrete.executable, argv };
    assert.equal(admitted(filled, f), true, JSON.stringify(concrete.argv));
    assert.equal(guardCode(filled, f), 0);
  });
});

test("AC-123 emitted command: mini inspect with a local git user.name emits the prescribed present-plan verb as a ready command the guard admits as emitted", () => {
  withFixture("mini", f => {
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
      GIT_CEILING_DIRECTORIES: dirname(f.root) };
    runFixtureGit("git", ["-C", f.root, "config", "--local", "user.name", "Fixture"], { env });
    const observed = capture(() => run(["inspect"], f.deps));
    assert.equal(observed.code, 0);
    const action = JSON.parse(observed.stdout).nextAction;
    // The prescribed verb is the direct next action, not a collect-input asking for a presenter.
    assert.equal(action.kind, "command", JSON.stringify(action));
    assert.equal(action.mutation, true);
    assert.equal(action.requiresConfirmation, false);
    assert.deepEqual(action.argv.slice(1), ["present-plan", "--by", "Fixture"]);
    const emitted = { executable: action.executable, argv: action.argv };
    assert.equal(admitted(emitted, f), true, JSON.stringify(emitted.argv));
    assert.equal(guardCode(emitted, f), 0);
    // No broad relaxation: the same emitted command with an extra flag stays refused.
    const tampered = { executable: action.executable, argv: [...action.argv, "--extra", "x"] };
    assert.equal(admitted(tampered, f), false);
    assert.equal(guardCode(tampered, f), 2);
  });
});

test("AC-123 submit-plan, reopen-design and set-phase prescribed by the course are admitted; wrong shapes are not", () => {
  withFixture("feature", f => {
    for (const profile of ["epic", "feature", "mini"]) {
      assert.equal(admitted(stateAction("submit-plan", "--by", "Fixture", "--profile", profile), f), true, profile);
    }
    // ADR-0095 Decision 10: the agent's reopen form is the dry-run preview; the reopen itself is the PO's step.
    assert.equal(admitted(stateAction("reopen-design", "--by", "Fixture", "--dry-run"), f), true);
    assert.equal(admitted(stateAction("set-phase", "--phase", "implementation"), f), true);
    for (const argv of [["submit-plan", "--by", "Fixture", "--profile", "other"], ["submit-plan", "--profile", "feature"],
      ["reopen-design"], ["reopen-design", "--by", "Fixture"], ["reopen-design", "--by", "Fixture", "--extra"], ["set-phase", "--phase", "release"]]) {
      assert.equal(admitted(stateAction(...argv), f), false, argv.join(" "));
    }
  });
});

function runV2Action(f, runner, { resumed = false } = {}) {
  const base = advisorAction(f);
  return base.then(advisor => {
    const prefix = `evidence/design-course/${f.featureId}/${runner}`;
    const argv = [...advisor.argv];
    argv[argv.indexOf("--runner") + 1] = runner;
    argv[argv.indexOf("--output-prefix") + 1] = prefix;
    argv.splice(argv.indexOf("--stage"), 2); argv.splice(1, 0, "--run-v2"); argv.pop();
    argv.push("--readiness-dispatch-id", "readiness-1", "--queue-revision", String(f.state.continuity.revision),
      "--receipt", `${prefix}.readiness.json`, "--preparation", `${prefix}.preparation.json`, "--package", `${prefix}.package.json`);
    if (runner === "codex") argv.push("--session-id", "session-1", "--descriptor-sha256", "c".repeat(64));
    mkdirSync(join(f.root, `evidence/design-course/${f.featureId}`), { recursive: true });
    const put = (flag, path, value) => {
      const bytes = typeof value === "string" ? value : JSON.stringify(value);
      writeFileSync(join(f.root, path), bytes); argv.push(flag, path, digest(bytes));
    };
    if (runner === "codex") {
      put("--disposition", `${prefix}.disposition.json`, { status: "curated" });
      put("--revisions", `${prefix}.revisions.json`, []);
    } else put("--exception-rationale", `${prefix}.exception-rationale.txt`, "A specific exception is proposed.");
    if (resumed) put("--advisor-result", `${prefix}.advisor-result.json`, { runner, implementationAuthority: false });
    argv.push("--execute");
    return { executable: process.execPath, argv };
  });
}

test("AC-123 design-course-session --run-v2: exact current shape admitted for every runner, retired execution refuses before dependencies", async () => {
  const f = fixture();
  try {
    for (const runner of ["claude", "codex", "antigravity"]) for (const resumed of [false, true]) {
      const action = await runV2Action(f, runner, { resumed });
      assert.equal(admitted(action, f), true, `${runner} resumed=${resumed}`);
      assert.equal(guardCode(action, f), 0, `${runner} resumed=${resumed}`);
      const before = readFileSync(statePath(f.root), "utf8");
      const trap = () => { throw new Error("retired route touched a dependency"); };
      const io = { stdout: { write() {} }, exitCode: 0 };
      const result = await courseMain(action.argv.slice(1), io, { readState: trap, execFileSync: trap, spawnSync: trap, buildPackageV2: trap });
      assert.equal(result.ok, false);
      assert.equal(result.implementationAuthority, false);
      assert.equal(io.exitCode, 2);
      assert.equal(readFileSync(statePath(f.root), "utf8"), before);
    }
  } finally { f.cleanup(); }
});

test("AC-123 design-course-session --run-v2: tampered shapes stay refused (no broad relaxation)", async () => {
  const f = fixture();
  try {
    const action = await runV2Action(f, "codex", { resumed: true });
    const set = (flag, value) => { const argv = [...action.argv]; argv[argv.indexOf(flag) + 1] = value; return { ...action, argv }; };
    for (const bad of [set("--feature-id", "other"), set("--authoring-dispatch-id", "other"), set("--package", "evidence/other.package.json"),
      set("--readiness-dispatch-id", f.authoringDispatchId), set("--queue-revision", "99"), set("--root", `${f.root}/.`),
      { ...action, argv: [...action.argv, "--approve"] }, { ...action, argv: [...action.argv, "--sign-intent"] },
      { ...action, argv: [join(f.root, "design-course-session.mjs"), ...action.argv.slice(1)] }]) {
      assert.equal(admitted(bad, f), false, JSON.stringify(bad.argv));
      assert.equal(guardCode(bad, f), 2, JSON.stringify(bad.argv));
    }
    // changed physical bytes invalidate a previously admitted command
    const disposition = action.argv[action.argv.indexOf("--disposition") + 1];
    writeFileSync(join(f.root, disposition), "{\"status\":\"changed\"}");
    assert.equal(admitted(action, f), false);
  } finally { f.cleanup(); }
});

test("AC-123 receipt aliases (directory/file symlink) never gain present-plan admission", (t) => {
  return withFixture("feature", f => {
    const real = receipt(f, "real-1");
    const fileAlias = "evidence/alias-file.json";
    const dirAlias = "evidence-alias";
    try {
      symlinkSync(join(f.root, real), join(f.root, fileAlias), "file");
      symlinkSync(join(f.root, "evidence"), join(f.root, dirAlias), "dir");
    } catch (error) {
      // Typed conditional skip: only a host that cannot create a link (native Windows without the privilege).
      t.skip(`${HOST_LIMITATION} (${error?.code ?? "unknown"})`);
      return;
    }
    const present = path => stateAction("present-plan", "--by", "Fixture", "--review-receipt", path);
    assert.equal(admitted(present(real), f), true, "control: the physical receipt itself is admitted");
    for (const [label, path] of [["file symlink", fileAlias], ["directory symlink", `${dirAlias}/real-1.json`]]) {
      assert.equal(admitted(present(path), f), false, label);
      assert.equal(guardCode(present(path), f), 2, label);
    }
  });
});

test("AC-123 continuity-* writers are not catalogue-admitted lifecycle verbs of the current course", () => {
  // Boundary pin: the current course text (skills/pipeline-start/references/design-course.md) prescribes
  // no continuity-* verb for the agent, and the guard must not admit them by accident.
  withFixture("feature", f => {
    for (const verb of ["continuity-init", "continuity-cas", "continuity-apply-native", "continuity-select-course"]) {
      assert.equal(admitted(stateAction(verb, "--root", f.root), f), false, verb);
    }
  });
});


// ---- D64 (0.7.0, blocker): every fixed installed entry point the Pipeline prescribes before the first implementation
// dispatch is admitted, in its documented closed argument forms, in the lifecycle state that prescribes it ----
const scriptsDir = join(pluginRoot, "scripts");
const selectScript = join(scriptsDir, "model-role-dispatch-select.mjs");
const receiptScript = join(scriptsDir, "design-review-receipt.mjs");
const registerScript = join(scriptsDir, "register-feature-package.mjs");
const baselineScript = join(scriptsDir, "architecture-baseline.mjs");
const bootstrapScript = join(scriptsDir, "model-role-bootstrap.mjs");
const scriptAction = (script, ...argv) => node([script, ...argv]);
// Both the catalogue verdict and the real guard (no readiness, no override) must agree.
function bothAdmit(action, f, label) {
  assert.equal(admitted(action, f), true, `${label}: catalogue`);
  assert.equal(guardCode(action, f), 0, `${label}: real guard`);
}
function bothRefuse(action, f, label) {
  assert.equal(admitted(action, f), false, `${label}: catalogue`);
  assert.equal(guardCode(action, f), 2, `${label}: real guard`);
}

// ---- C20 G20-31: the transcript reader's page and window flags, in their closed shapes ----
test("C20 G20-31 transcript recovery: list --page-size [--cursor] and read --window-bytes [--cursor] are admitted, every near-miss is not", () => {
  withFixture("feature", f => {
    const script = join(scriptsDir, "runner-transcript-recovery.mjs");
    const base = ["--root", f.root, "--runner", "codex", "--exclude-session", "current-session"];
    bothAdmit(scriptAction(script, "list", ...base), f, "plain list");
    bothAdmit(scriptAction(script, "list", ...base, "--page-size", "50"), f, "paged list");
    bothAdmit(scriptAction(script, "list", ...base, "--page-size", "50", "--cursor", "WzE3MDAsInMxIiwwXQ"), f, "paged list with cursor");
    bothAdmit(scriptAction(script, "read", ...base, "--session-id", "s1"), f, "plain read");
    bothAdmit(scriptAction(script, "read", ...base, "--session-id", "s1", "--window-bytes", "65536"), f, "windowed read");
    bothAdmit(scriptAction(script, "read", ...base, "--session-id", "s1", "--window-bytes", "65536", "--cursor", "1200.0123456789abcdef"), f, "windowed read with cursor");
    for (const [label, argv] of [
      ["list cursor without a page size", ["list", ...base, "--cursor", "abc"]],
      ["list with a window size", ["list", ...base, "--window-bytes", "10"]],
      ["list with a non-numeric page size", ["list", ...base, "--page-size", "ten"]],
      ["list with a negative page size", ["list", ...base, "--page-size", "-1"]],
      ["list with a cursor holding a separator", ["list", ...base, "--page-size", "2", "--cursor", "a/b"]],
      ["list with a repeated page size", ["list", ...base, "--page-size", "2", "--page-size", "3"]],
      ["read cursor without a window size", ["read", ...base, "--session-id", "s1", "--cursor", "abc"]],
      ["read with a page size", ["read", ...base, "--session-id", "s1", "--page-size", "2"]],
      ["read with a non-numeric window size", ["read", ...base, "--session-id", "s1", "--window-bytes", "big"]],
      ["export with a page size", ["export", ...base, "--session-id", "s1", "--page-size", "2"]],
      ["export with a cursor", ["export", ...base, "--session-id", "s1", "--cursor", "abc"]],
    ]) bothRefuse(scriptAction(script, ...argv), f, label);
  });
});

test("D64 pipeline-state documented help and readback forms are admitted", () => {
  withFixture("feature", f => {
    for (const word of ["--help", "-h", "help"]) bothAdmit(stateAction(word), f, word);
    bothAdmit(stateAction("inspect"), f, "inspect");
    bothRefuse(stateAction("--help", "--extra"), f, "help with an extra argument");
    bothRefuse(stateAction("help", "inspect"), f, "help with a topic");
  });
});

test("D64 route selection: the documented closed forms are admitted, near-misses are not", () => {
  withFixture("feature", f => {
    const select = (...rest) => scriptAction(selectScript, "--repo-root", f.root, ...rest);
    for (const runner of ["codex", "claude"]) bothAdmit(select("--runner", runner, "--task-route", "profile.critic.review"), f, runner);
    bothAdmit(select("--runner", "codex", "--task-route", "duty.advisory.fallback"), f, "duty route");
    bothAdmit(select("--runner", "antigravity", "--task-route", "profile.critic.review", "--host-session-id", "hook-session-1"), f, "antigravity");
    const refusals = [
      ["foreign root", scriptAction(selectScript, "--repo-root", join(f.root, ".."), "--runner", "codex", "--task-route", "duty.x")],
      ["relative root", scriptAction(selectScript, "--repo-root", ".", "--runner", "codex", "--task-route", "duty.x")],
      ["unknown runner", select("--runner", "other", "--task-route", "duty.x")],
      ["antigravity without a host session id", select("--runner", "antigravity", "--task-route", "duty.x")],
      ["codex with a host session id", select("--runner", "codex", "--task-route", "duty.x", "--host-session-id", "s1")],
      ["route with a path separator", select("--runner", "codex", "--task-route", "../x")],
      ["route starting with a dash", select("--runner", "codex", "--task-route", "--help")],
      ["extra flag", select("--runner", "codex", "--task-route", "duty.x", "--extra", "1")],
      ["swapped flag order", scriptAction(selectScript, "--runner", "codex", "--repo-root", f.root, "--task-route", "duty.x")],
      ["missing route", select("--runner", "codex")],
    ];
    for (const [label, action] of refusals) bothRefuse(action, f, label);
  });
});

function receiptFixture(f) {
  mkdirSync(join(f.root, "specs", f.featureId, "review"), { recursive: true });
  const report = `specs/${f.featureId}/review/design-review-1.md`;
  const report2 = `specs/${f.featureId}/review/design-review-2.md`;
  writeFileSync(join(f.root, report), "# Critic report\n\nVerdict: PASS\n");
  writeFileSync(join(f.root, report2), "# Critic report round 2\n\nVerdict: PASS\n");
  writeFileSync(join(f.root, `specs/${f.featureId}/review/receipt-1.json`), "{}\n");
  return { report, report2, prd: f.sources.prd.path, spec: f.sources.spec.path, out: `specs/${f.featureId}/review/receipt-new.json` };
}
const receiptCreate = (f, r, over = {}) => {
  const flags = { "--repo": f.root, "--feature": f.featureId, "--report": r.report, "--prd": r.prd, "--spec": r.spec, "--out": r.out, ...over };
  return scriptAction(receiptScript, "create", ...Object.entries(flags).flatMap(([flag, value]) => (value === null ? [] : [flag, value])));
};

test("D64 design-review receipt production: the documented forms are admitted, derived-value flags and unsafe paths are not", () => {
  withFixture("feature", f => {
    const r = receiptFixture(f);
    bothAdmit(receiptCreate(f, r), f, "initial round");
    bothAdmit(scriptAction(receiptScript, "create", "--repo", f.root, "--feature", f.featureId, "--report", r.report2, "--prd", r.prd, "--spec", r.spec,
      "--previous", `specs/${f.featureId}/review/receipt-1.json`, "--open-finding", "F-1", "--open-finding", "F-2", "--companion", f.sources.design.path,
      "--requested-route", "claude-sonnet-5-5", "--observed-identity", "claude-sonnet-5-5", "--out", r.out), f, "delta round with companions and findings");
    // K128/D247: the script takes a requested route and an observed identity only on the typed fallback route, which names its reason code.
    bothAdmit(receiptCreate(f, r, { "--requested-route": "duty.critic_normal", "--observed-identity": "unknown", "--fallback-reason-code": "RRP-FALLBACK-SELF-DISPATCH-NO-CARRIER" }), f, "typed fallback round");
    const refusals = [
      ["a fallback reason code that is not a code", receiptCreate(f, r, { "--requested-route": "duty.critic_normal", "--fallback-reason-code": "no carrier" })],
      ["a flag that supplies a derived value", receiptCreate(f, r, { "--reviewed-at": "2026-10-22T00:00:00.000Z" })],
      ["a digest flag", receiptCreate(f, r, { "--sha256": "a".repeat(64) })],
      ["foreign repo", receiptCreate(f, r, { "--repo": join(f.root, "..") })],
      ["missing --out", receiptCreate(f, r, { "--out": null })],
      ["out outside specs, evidence and docs", receiptCreate(f, r, { "--out": "src/receipt.json" })],
      ["out that is not json", receiptCreate(f, r, { "--out": `specs/${f.featureId}/review/receipt-new.js` })],
      ["out traversal", receiptCreate(f, r, { "--out": "specs/../src/receipt.json" })],
      ["absolute report", receiptCreate(f, r, { "--report": join(f.root, r.report) })],
      ["traversal in the report", receiptCreate(f, r, { "--report": "specs/feature-test/../../outside.md" })],
      ["report that does not exist", receiptCreate(f, r, { "--report": `specs/${f.featureId}/review/absent.md` })],
      ["unknown subcommand", scriptAction(receiptScript, "verify", "--repo", f.root)],
      ["a duplicated single flag", scriptAction(receiptScript, "create", "--repo", f.root, "--feature", f.featureId, "--report", r.report, "--report", r.report2, "--prd", r.prd, "--spec", r.spec, "--out", r.out)],
      ["a duplicated companion", scriptAction(receiptScript, "create", "--repo", f.root, "--feature", f.featureId, "--report", r.report, "--prd", r.prd, "--spec", r.spec, "--companion", r.prd, "--companion", r.prd, "--out", r.out)],
      ["an open finding that is a flag", scriptAction(receiptScript, "create", "--repo", f.root, "--feature", f.featureId, "--report", r.report, "--prd", r.prd, "--spec", r.spec, "--open-finding", "--out", "--out", r.out)],
    ];
    for (const [label, action] of refusals) bothRefuse(action, f, label);
  });
});

test("D64 design-review receipt production: a linked input or a linked output directory is never admitted", (t) => {
  return withFixture("feature", f => {
    const r = receiptFixture(f);
    const link = `specs/${f.featureId}/review/linked-report.md`;
    try {
      symlinkSync(join(f.root, r.report), join(f.root, link), "file");
      symlinkSync(join(f.root, "specs", f.featureId, "review"), join(f.root, "specs", "review-alias"), "dir");
    } catch (error) { t.skip(`${HOST_LIMITATION} (${error?.code ?? "unknown"})`); return; }
    bothRefuse(receiptCreate(f, r, { "--report": link }), f, "file link as report");
    bothRefuse(receiptCreate(f, r, { "--out": "specs/review-alias/receipt-new.json" }), f, "output below a linked directory");
  });
});

test("D64 feature-package registration: exactly the documented forms are admitted", () => {
  withFixture("feature", f => {
    bothAdmit(scriptAction(registerScript, "--root", f.root), f, "register");
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-review-unit"), f, "add review unit");
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-diagnostic-evidence", "specs/feature/evidence/diagnostic.json"), f, "add diagnostic evidence");
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-verify-evidence", "specs/feature/verify.json"), f, "add verify evidence");
    // ADR-0095: the Spec addendum form takes the one approval record path, with the same path rules.
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-spec-addendum", `specs/feature/evidence/spec-addendum-approval-${"a".repeat(64)}.json`), f, "add spec addendum");
    for (const [label, argv] of [["addendum without path", ["--root", f.root, "--add-spec-addendum"]], ["addendum absolute path", ["--root", f.root, "--add-spec-addendum", join(f.root, "a.json")]],
      ["addendum parent path", ["--root", f.root, "--add-spec-addendum", "specs/feature/../../a.json"]], ["addendum extra argument", ["--root", f.root, "--add-spec-addendum", "a.json", "--force"]],
      ["verify flag before root", ["--add-verify-evidence", "specs/feature/verify.json", "--root", f.root]],
      ["verify without path", ["--root", f.root, "--add-verify-evidence"]], ["verify absolute path", ["--root", f.root, "--add-verify-evidence", join(f.root, "v.json")]],
      ["verify parent path", ["--root", f.root, "--add-verify-evidence", "specs/feature/../../x.json"]], ["verify dash path", ["--root", f.root, "--add-verify-evidence", "--force"]],
      ["verify extra argument", ["--root", f.root, "--add-verify-evidence", "v.json", "--force"]],
      ["diagnostic flag before root", ["--add-diagnostic-evidence", "specs/feature/evidence/d.json", "--root", f.root]],
      ["diagnostic without path", ["--root", f.root, "--add-diagnostic-evidence"]], ["diagnostic absolute path", ["--root", f.root, "--add-diagnostic-evidence", join(f.root, "d.json")]],
      ["diagnostic parent path", ["--root", f.root, "--add-diagnostic-evidence", "specs/feature/evidence/../../x.json"]], ["diagnostic dash path", ["--root", f.root, "--add-diagnostic-evidence", "--force"]],
      ["diagnostic extra argument", ["--root", f.root, "--add-diagnostic-evidence", "d.json", "--force"]],["foreign root", ["--root", join(f.root, "..")]], ["no root", []], ["extra flag", ["--root", f.root, "--force"]],
      ["review unit before root", ["--add-review-unit", "--root", f.root]], ["double review unit", ["--root", f.root, "--add-review-unit", "--add-review-unit"]]]) {
      bothRefuse(scriptAction(registerScript, ...argv), f, label);
    }
  });
});

test("PF-94 feature-package registration: --add-review-lineage --packet <32 lowercase hex> is admitted, malformed shapes are not", () => {
  withFixture("feature", f => {
    const hex = "0123456789abcdef0123456789abcdef";
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-review-lineage", "--packet", hex), f, "add review lineage");
    // C30J-J14: one trailing `--feature <feature id>` (the selector the registrar's refusals name) is admitted, also with `--stage`.
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-review-lineage", "--packet", hex, "--feature", "feature-a"), f, "lineage with the feature selector");
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-review-lineage", "--packet", hex, "--feature", "feature-a", "--stage"), f, "lineage with the feature selector, staged");
    for (const [label, argv] of [["lineage selector uppercase id", ["--root", f.root, "--add-review-lineage", "--packet", hex, "--feature", "Feature-A"]],
      ["lineage selector path-like id", ["--root", f.root, "--add-review-lineage", "--packet", hex, "--feature", "specs/feature-a"]],
      ["lineage selector parent id", ["--root", f.root, "--add-review-lineage", "--packet", hex, "--feature", ".."]],
      ["lineage selector dash id", ["--root", f.root, "--add-review-lineage", "--packet", hex, "--feature", "--force"]],
      ["lineage selector without id", ["--root", f.root, "--add-review-lineage", "--packet", hex, "--feature"]],
      ["lineage repeated selector", ["--root", f.root, "--add-review-lineage", "--packet", hex, "--feature", "a", "--feature", "b"]],
      ["lineage selector before the packet", ["--root", f.root, "--add-review-lineage", "--feature", "feature-a", "--packet", hex]],
      ["lineage selector then unknown flag", ["--root", f.root, "--add-review-lineage", "--packet", hex, "--feature", "feature-a", "--force"]],
      ["selector on the review unit verb", ["--root", f.root, "--add-review-unit", "--feature", "feature-a"]]]) {
      bothRefuse(scriptAction(registerScript, ...argv), f, label);
    }
    for (const [label, argv] of [["lineage without packet flag", ["--root", f.root, "--add-review-lineage"]],
      ["lineage packet without id", ["--root", f.root, "--add-review-lineage", "--packet"]],
      ["lineage dash id", ["--root", f.root, "--add-review-lineage", "--packet", "--force"]],
      ["lineage short id", ["--root", f.root, "--add-review-lineage", "--packet", "0123abcd"]],
      ["lineage uppercase id", ["--root", f.root, "--add-review-lineage", "--packet", hex.toUpperCase()]],
      ["lineage extra argument", ["--root", f.root, "--add-review-lineage", "--packet", hex, "--force"]],
      ["lineage wrong second flag", ["--root", f.root, "--add-review-lineage", "--other", hex]],
      ["lineage before root", ["--add-review-lineage", "--packet", hex, "--root", f.root]]]) {
      bothRefuse(scriptAction(registerScript, ...argv), f, label);
    }
  });
});

test("PF-94 feature-package registration: --add-delta-request <repository-relative path> is admitted, malformed shapes are not", () => {
  withFixture("feature", f => {
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-delta-request", "specs/feature/evidence/delta-input.json"), f, "add delta request");
    // C30d: the Coordinator's explicit yes to a full next round is the one trailing option this verb takes, and no other verb takes it.
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-delta-request", "specs/feature/evidence/delta-input.json", "--confirm-full-round"), f, "add delta request, full round confirmed");
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-delta-request", "specs/feature/evidence/delta-input.json", "--confirm-full-round", "--stage"), f, "add delta request, full round confirmed, staged");
    // C30J-J14: one trailing `--feature <feature id>` after the existing forms.
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-delta-request", "specs/feature/evidence/delta-input.json", "--feature", "feature-a"), f, "delta with the feature selector");
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-delta-request", "specs/feature/evidence/delta-input.json", "--confirm-full-round", "--feature", "feature-a"), f, "delta, full round, feature selector");
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-delta-request", "specs/feature/evidence/delta-input.json", "--confirm-full-round", "--feature", "feature-a", "--stage"), f, "delta, full round, feature selector, staged");
    for (const [label, argv] of [["delta selector uppercase id", ["--root", f.root, "--add-delta-request", "d.json", "--feature", "Feature-A"]],
      ["delta selector path-like id", ["--root", f.root, "--add-delta-request", "d.json", "--feature", "a/b"]],
      ["delta repeated selector", ["--root", f.root, "--add-delta-request", "d.json", "--feature", "a", "--feature", "b"]],
      ["delta selector before the path", ["--root", f.root, "--add-delta-request", "--feature", "a", "d.json"]],
      ["delta selector before the confirm", ["--root", f.root, "--add-delta-request", "d.json", "--feature", "a", "--confirm-full-round"]],
      ["delta selector then unknown flag", ["--root", f.root, "--add-delta-request", "d.json", "--feature", "a", "--force"]],
      ["selector on the diagnostic verb", ["--root", f.root, "--add-diagnostic-evidence", "d.json", "--feature", "a"]]]) {
      bothRefuse(scriptAction(registerScript, ...argv), f, label);
    }
    for (const [label, argv] of [["confirm on the diagnostic verb", ["--root", f.root, "--add-diagnostic-evidence", "specs/feature/evidence/d.json", "--confirm-full-round"]],
      ["confirm without the delta verb", ["--root", f.root, "--add-review-unit", "--confirm-full-round"]],
      ["confirm with a dash path", ["--root", f.root, "--add-delta-request", "--force", "--confirm-full-round"]],
      ["confirm with an absolute path", ["--root", f.root, "--add-delta-request", join(f.root, "d.json"), "--confirm-full-round"]],
      ["confirm before the path", ["--root", f.root, "--add-delta-request", "--confirm-full-round", "d.json"]],
      ["delta without path", ["--root", f.root, "--add-delta-request"]],
      ["delta dash path", ["--root", f.root, "--add-delta-request", "--force"]],
      ["delta absolute path", ["--root", f.root, "--add-delta-request", join(f.root, "d.json")]],
      ["delta parent path", ["--root", f.root, "--add-delta-request", "specs/feature/../../x.json"]],
      ["delta extra argument", ["--root", f.root, "--add-delta-request", "d.json", "--force"]],
      ["delta wrong flag", ["--root", f.root, "--add-delta-requests", "d.json"]],
      ["delta before root", ["--add-delta-request", "d.json", "--root", f.root]]]) {
      bothRefuse(scriptAction(registerScript, ...argv), f, label);
    }
  });
});

test("D64 architecture baseline diagnosis: the read-only assessment forms and --help are admitted; the writing and file-reading forms are not", () => {
  withFixture("feature", f => {
    const base = (...rest) => scriptAction(baselineScript, "--root", f.root, ...rest);
    bothAdmit(base(), f, "assessment");
    bothAdmit(base("--format", "json"), f, "json");
    bothAdmit(base("--diff", "HEAD~1", "--format", "text"), f, "diff");
    bothAdmit(base("--from", "a".repeat(40), "--through", "b".repeat(40)), f, "range");
    bothAdmit(scriptAction(baselineScript, "--help"), f, "--help");
    bothAdmit(scriptAction(baselineScript, "-h"), f, "-h");
    for (const [label, action] of [
      // QG-04 justification (PO decision D115, 2026-10-22): the case "compile-summary writes
      // project/architecture-decisions.compiled.json" was pinned refused as an open product question. D115 admitted exactly
      // `--root <root> --compile-summary` (one fixed output path) and nothing else on the command; that exact form moved to the
      // D115 test below, which also pins every near-miss as refused. Everything else in this list is unchanged.
      ["validate reads an arbitrary path", scriptAction(baselineScript, "--validate", "docs/adr/0001.md")],
      ["foreign root", scriptAction(baselineScript, "--root", join(f.root, ".."))],
      ["unknown format", base("--format", "yaml")],
      ["diff value that is a flag", base("--diff", "--compile-summary")],
      ["diff together with a range", base("--diff", "main", "--from", "a".repeat(40), "--through", "b".repeat(40))],
      ["half a range", base("--from", "a".repeat(40))],
      ["help with a root", base("--help")],
      ["repeated flag", base("--format", "json", "--format", "text")],
    ]) bothRefuse(action, f, label);
  });
});

// ---- D115 (PO decision 2026-10-22): `architecture-baseline --compile-summary` in its exact documented form, one fixed output ----
// skills/architecture-decision/SKILL.md step 6 prescribes `architecture-baseline.mjs --root "$PWD" --compile-summary`; the script writes
// exactly project/architecture-decisions.compiled.json (it has no output flag). Only that argv is admitted, and only while that one
// output path is physically sound (no linked `project` directory, no linked or non-file target). Every other flag stays refused.
test("D115 architecture baseline --compile-summary: the exact documented form is admitted, near-misses and unsafe outputs are not", (t) => {
  withFixture("feature", f => {
    const base = (...rest) => scriptAction(baselineScript, ...rest);
    bothAdmit(base("--root", f.root, "--compile-summary"), f, "compile-summary");
    // an already compiled summary (a regular file) is overwritten in place: still the same one output path
    writeFileSync(join(f.root, "project", "architecture-decisions.compiled.json"), "{}\n");
    bothAdmit(base("--root", f.root, "--compile-summary"), f, "compile-summary over an existing regular file");
    // QG-04 (C20 w252, G20-7): "with a format" was pinned refused. An Antigravity greenfield session ran the documented step
    // with `--format json` (stdout only; the output file is the same one fixed path) and was sent into an override ceremony.
    // The trailing format is now admitted for json and text; every other placement or value stays refused below.
    bothAdmit(base("--root", f.root, "--compile-summary", "--format", "json"), f, "compile-summary with a json format");
    bothAdmit(base("--root", f.root, "--compile-summary", "--format", "text"), f, "compile-summary with a text format");
    for (const [label, action] of [
      ["flag before the root", base("--compile-summary", "--root", f.root)],
      ["no root", base("--compile-summary")],
      ["foreign root", base("--root", join(f.root, ".."), "--compile-summary")],
      ["relative root", base("--root", ".", "--compile-summary")],
      ["with an unknown format", base("--root", f.root, "--compile-summary", "--format", "yaml")],
      ["with a format and no value", base("--root", f.root, "--compile-summary", "--format")],
      ["with a repeated format", base("--root", f.root, "--compile-summary", "--format", "json", "--format", "json")],
      ["format before the flag", base("--root", f.root, "--format", "json", "--compile-summary")],
      ["with a diff", base("--root", f.root, "--compile-summary", "--diff", "HEAD")],
      ["with a range", base("--root", f.root, "--compile-summary", "--from", "a".repeat(40), "--through", "b".repeat(40))],
      ["with validate", base("--root", f.root, "--compile-summary", "--validate", "docs/adr/0001.md")],
      ["with an output flag", base("--root", f.root, "--compile-summary", "--out", "docs/x.json")],
      ["with an output path argument", base("--root", f.root, "--compile-summary", "project/other.json")],
      ["repeated flag", base("--root", f.root, "--compile-summary", "--compile-summary")],
      ["with help", base("--root", f.root, "--compile-summary", "--help")],
      ["without the root value", base("--root", "--compile-summary")],
    ]) bothRefuse(action, f, label);
  });
  // (model-role-bootstrap stays refused: pinned by the D64 bootstrap test below, unchanged.)
  return withFixture("feature", f => {
    const out = join(f.root, "project", "architecture-decisions.compiled.json");
    const base = () => scriptAction(baselineScript, "--root", f.root, "--compile-summary");
    mkdirSync(join(f.root, "elsewhere"), { recursive: true });
    try {
      symlinkSync(join(f.root, "elsewhere", "target.json"), out, "file");
    } catch (error) { t.skip(`${HOST_LIMITATION} (${error?.code ?? "unknown"})`); return; }
    bothRefuse(base(), f, "output is a linked file");
    rmSync(out, { force: true });
    mkdirSync(out);
    bothRefuse(base(), f, "output is a directory");
    rmSync(out, { recursive: true, force: true });
    rmSync(join(f.root, "project"), { recursive: true, force: true });
    symlinkSync(join(f.root, "elsewhere"), join(f.root, "project"), "dir");
    bothRefuse(base(), f, "project is a linked directory");
  });
});

// ---- C20 w252 (G20-7): `architecture-baseline --validate <ADR sidecar>` reads one docs/adr/*.json and nothing else ----
test("C20 w252 architecture baseline --validate: one ADR sidecar under docs/adr is admitted, any other read target is not", () => {
  withFixture("feature", f => {
    const base = (...rest) => scriptAction(baselineScript, ...rest);
    bothAdmit(base("--validate", "docs/adr/0001-offline-file-compatible-modular-architecture.json"), f, "relative sidecar");
    bothAdmit(base("--validate", join(f.root, "docs", "adr", "0002-local-persistence.json")), f, "absolute sidecar inside the root");
    for (const [label, action] of [
      ["markdown ADR", base("--validate", "docs/adr/0001.md")],
      ["outside docs/adr", base("--validate", "docs/other/0001.json")],
      ["nested below docs/adr", base("--validate", "docs/adr/sub/0001.json")],
      ["dot segment", base("--validate", "docs/adr/../../x.json")],
      ["absolute outside the root", base("--validate", join(f.root, "..", "docs", "adr", "0001.json"))],
      ["credential-like path", base("--validate", "/etc/passwd")],
      ["no value", base("--validate")],
      ["with a root", base("--root", f.root, "--validate", "docs/adr/0001.json")],
      ["repeated", base("--validate", "docs/adr/0001.json", "--validate", "docs/adr/0002.json")],
      ["extra argument", base("--validate", "docs/adr/0001.json", "extra")],
    ]) bothRefuse(action, f, label);
  });
});

// ---- C20 w253 (G20-26): `create-adr.mjs`, the sanctioned ADR proposal generator, in its two closed shapes ----
test("C20 w253 create-adr: the create and refresh shapes are admitted, every near-miss is not", () => {
  withFixture("feature", f => {
    const script = join(scriptsDir, "create-adr.mjs");
    const make = (...rest) => scriptAction(script, "--root", f.root, ...rest);
    bothAdmit(make("--slug", "storage-adapter", "--title", "Use a storage adapter"), f, "minimal create");
    bothAdmit(make("--slug", "s", "--title", "A title, with: punctuation", "--scope", "global", "--supersedes", "0003-old", "--date", "2026-11-07"), f, "create with scope, supersedes and date");
    bothAdmit(make("--slug", "s", "--title", "T", "--modules", "alpha,beta-2"), f, "create with modules");
    bothAdmit(make("--date", "2026-11-07", "--title", "T", "--slug", "s"), f, "flag order is free");
    bothAdmit(make("--slug", "storage-adapter", "--refresh"), f, "refresh");
    bothAdmit(make("--refresh"), f, "refresh of every draft");
    // AC-112 (candidate 31, L4 stage 3): --from-design is its own closed shape, exactly --root and --from-design.
    bothAdmit(make("--from-design"), f, "create the drafts of the declared design paths");
    for (const [label, action] of [
      ["from-design with a slug", make("--from-design", "--slug", "s")],
      ["from-design with a title", make("--from-design", "--title", "T")],
      ["from-design with refresh", make("--from-design", "--refresh")],
      ["from-design with discard", make("--from-design", "--discard", "--reason", "why")],
      ["from-design with a value", make("--from-design", "x")],
      ["from-design of a foreign root", scriptAction(script, "--root", join(f.root, ".."), "--from-design")],
      ["from-design without a root", scriptAction(script, "--from-design")],
      ["from-design repeated", make("--from-design", "--from-design")],
    ]) bothRefuse(action, f, label);
    // C28 (plan gates): the discard shape is exactly --root, --slug, --discard and one reason line of 1 to 300 characters, in any order.
    bothAdmit(make("--slug", "storage-adapter", "--discard", "--reason", "The PO chose a different storage design"), f, "discard with a reason");
    bothAdmit(make("--reason", "Superseded", "--discard", "--slug", "storage-adapter"), f, "discard, flag order is free");
    for (const [label, action] of [
      ["discard without a reason", make("--slug", "s", "--discard")],
      ["discard with an empty reason", make("--slug", "s", "--discard", "--reason", "")],
      ["discard with a multi-line reason", make("--slug", "s", "--discard", "--reason", "a\nb")],
      ["discard with an overlong reason", make("--slug", "s", "--discard", "--reason", "x".repeat(301))],
      ["discard with a padded reason", make("--slug", "s", "--discard", "--reason", " why")],
      ["discard without a slug", make("--discard", "--reason", "why")],
      ["discard with a title", make("--slug", "s", "--discard", "--reason", "why", "--title", "T")],
      ["discard with refresh", make("--slug", "s", "--discard", "--refresh", "--reason", "why")],
      ["discard of a foreign root", scriptAction(script, "--root", join(f.root, ".."), "--slug", "s", "--discard", "--reason", "why")],
      ["reason without discard", make("--slug", "s", "--title", "T", "--reason", "why")],
      ["refresh of a foreign root", scriptAction(script, "--root", join(f.root, ".."), "--refresh")],
      ["foreign root", scriptAction(script, "--root", join(f.root, ".."), "--slug", "s", "--title", "T")],
      ["relative root", scriptAction(script, "--root", ".", "--slug", "s", "--title", "T")],
      ["no root", scriptAction(script, "--slug", "s", "--title", "T")],
      ["no title", make("--slug", "s")],
      ["no slug", make("--title", "T")],
      ["slug with a separator", make("--slug", "a/b", "--title", "T")],
      ["slug with a dot segment", make("--slug", "..", "--title", "T")],
      ["upper-case slug", make("--slug", "Abc", "--title", "T")],
      ["overlong slug", make("--slug", "a".repeat(65), "--title", "T")],
      ["empty title", make("--slug", "s", "--title", "")],
      ["title with a control character", make("--slug", "s", "--title", "a\u0007b")],
      ["title with leading space", make("--slug", "s", "--title", " T")],
      ["scope module", make("--slug", "s", "--title", "T", "--scope", "module")],
      ["modules with an upper-case id", make("--slug", "s", "--title", "T", "--modules", "Alpha")],
      ["modules with an empty id", make("--slug", "s", "--title", "T", "--modules", "alpha,")],
      ["supersedes with a separator", make("--slug", "s", "--title", "T", "--supersedes", "../x")],
      ["date that is not a date", make("--slug", "s", "--title", "T", "--date", "tomorrow")],
      ["unknown flag", make("--slug", "s", "--title", "T", "--out", "x")],
      ["repeated flag", make("--slug", "s", "--title", "T", "--slug", "t")],
      ["refresh with a title", make("--slug", "s", "--title", "T", "--refresh")],
      ["refresh with a value", make("--slug", "s", "--refresh", "x")],
      ["extra positional", make("--slug", "s", "--title", "T", "extra")],
    ]) bothRefuse(action, f, label);
  });
});

// ---- C20 w256 (G20-23): `bind-adr-proposals.mjs`, the sanctioned step that binds ADR proposals into the design package ----
test("C20 w256 bind-adr-proposals: the closed shape is admitted, every near-miss is not", () => {
  withFixture("feature", f => {
    const script = join(scriptsDir, "bind-adr-proposals.mjs");
    const bind = (...rest) => scriptAction(script, "--root", f.root, ...rest);
    const core = ["--feature", "e2e", "--carrier", "specs/e2e/design.md", "--selection", "specs/e2e/po-selection.json"];
    bothAdmit(bind(...core, "--draft", "storage-adapter"), f, "one draft");
    bothAdmit(bind("--feature", "e2e", "--carrier", "specs/e2e/design.md", "--draft", "storage-adapter"), f, "without selection");
    bothAdmit(bind("--draft", "a", "--selection", "specs/e2e/po-selection.json", "--draft", "b", "--carrier", "specs/e2e/design.md", "--feature", "e2e"), f, "several drafts, flag order is free");
    for (const [label, action] of [
      ["foreign root", scriptAction(script, "--root", join(f.root, ".."), ...core, "--draft", "s")],
      ["relative root", scriptAction(script, "--root", ".", ...core, "--draft", "s")],
      ["no root", scriptAction(script, ...core, "--draft", "s")],
      ["no draft", bind(...core)],
      ["no feature", bind("--carrier", "specs/e2e/design.md", "--selection", "specs/e2e/po-selection.json", "--draft", "s")],
      ["no carrier", bind("--feature", "e2e", "--selection", "specs/e2e/po-selection.json", "--draft", "s")],
      ["selection without value", bind("--feature", "e2e", "--carrier", "specs/e2e/design.md", "--draft", "s", "--selection")],
      ["duplicate draft", bind(...core, "--draft", "s", "--draft", "s")],
      ["seventeen drafts", bind(...core, ...Array.from({ length: 17 }, (_, index) => ["--draft", `d${index}`]).flat())],
      ["draft with a separator", bind(...core, "--draft", "a/b")],
      ["upper-case draft", bind(...core, "--draft", "Abc")],
      ["carrier that is not Markdown", bind("--feature", "e2e", "--carrier", "specs/e2e/design.json", "--selection", "specs/e2e/po-selection.json", "--draft", "s")],
      ["selection that is not JSON", bind("--feature", "e2e", "--carrier", "specs/e2e/design.md", "--selection", "specs/e2e/po-selection.md", "--draft", "s")],
      ["carrier with a dot segment", bind("--feature", "e2e", "--carrier", "specs/../design.md", "--selection", "specs/e2e/po-selection.json", "--draft", "s")],
      ["absolute carrier", bind("--feature", "e2e", "--carrier", "/etc/design.md", "--selection", "specs/e2e/po-selection.json", "--draft", "s")],
      ["hidden carrier", bind("--feature", "e2e", "--carrier", ".claude/design.md", "--selection", "specs/e2e/po-selection.json", "--draft", "s")],
      ["feature with a separator", bind("--feature", "a/b", "--carrier", "specs/e2e/design.md", "--selection", "specs/e2e/po-selection.json", "--draft", "s")],
      ["repeated carrier", bind(...core, "--carrier", "specs/e2e/other.md", "--draft", "s")],
      ["unknown flag", bind(...core, "--draft", "s", "--out", "x")],
      ["extra positional", bind(...core, "--draft", "s", "extra")],
    ]) bothRefuse(action, f, label);
  });
});

// ---- C20 w257 (G20-25): `security-gate-configure.mjs`, the repair a critical project's refusal names, in its one closed shape ----
test("C20 w257 security-gate-configure: exactly `--root <this root>` is admitted, every near-miss is not", () => {
  withFixture("feature", f => {
    const script = join(scriptsDir, "security-gate-configure.mjs");
    bothAdmit(scriptAction(script, "--root", f.root), f, "exact root");
    for (const [label, action] of [
      ["foreign root", scriptAction(script, "--root", join(f.root, ".."))],
      ["relative root", scriptAction(script, "--root", ".")],
      ["no root", scriptAction(script)],
      ["root flag without a value", scriptAction(script, "--root")],
      ["extra flag", scriptAction(script, "--root", f.root, "--force")],
      ["extra positional", scriptAction(script, "--root", f.root, "extra")],
      ["repeated root", scriptAction(script, "--root", f.root, "--root", f.root)],
      ["flag before root", scriptAction(script, "--force", "--root", f.root)],
    ]) bothRefuse(action, f, label);
  });
});

test("repository-mode-promote: exactly `--root <this root> --to remote-tracked` is admitted, every near-miss is not", () => {
  withFixture("feature", f => {
    const script = join(scriptsDir, "repository-mode-promote.mjs");
    bothAdmit(scriptAction(script, "--root", f.root, "--to", "remote-tracked"), f, "exact shape");
    for (const [label, action] of [
      ["foreign root", scriptAction(script, "--root", join(f.root, ".."), "--to", "remote-tracked")],
      ["relative root", scriptAction(script, "--root", ".", "--to", "remote-tracked")],
      ["another target", scriptAction(script, "--root", f.root, "--to", "local-only")],
      ["no target", scriptAction(script, "--root", f.root)],
      ["extra flag", scriptAction(script, "--root", f.root, "--to", "remote-tracked", "--force")],
      ["target before root", scriptAction(script, "--to", "remote-tracked", "--root", f.root)],
    ]) bothRefuse(action, f, label);
  });
});

test("C20j the three read-only diagnostics are admitted in their closed shapes, every near-miss is not", () => {
  withFixture("feature", f => {
    const capabilities = join(scriptsDir, "runner-capabilities.mjs");
    const detector = join(scriptsDir, "check-private-identifiers.mjs");
    const authority = join(scriptsDir, "check-po-gate-authority.mjs");
    // Zero arguments stays refused: the OBLIGROUTE-1 sweep (guard-lifecycle-ready.test.mjs) keeps that shape to its two named scripts.
    bothRefuse(scriptAction(capabilities), f, "capabilities bare");
    bothAdmit(scriptAction(capabilities, "--runner", "antigravity"), f, "capabilities runner");
    for (const script of [detector, authority]) {
      bothRefuse(scriptAction(script), f, "bare");
      bothAdmit(scriptAction(script, "--root", f.root), f, "exact root");
      bothRefuse(scriptAction(script, "--root", join(f.root, "..")), f, "foreign root");
      bothRefuse(scriptAction(script, "--root", f.root, "extra"), f, "extra positional");
    }
    bothRefuse(scriptAction(detector, "--patterns-file", "x.json"), f, "patterns file");
    bothRefuse(scriptAction(capabilities, "--runner", "other"), f, "unknown runner");
    bothRefuse(scriptAction(capabilities, "--write"), f, "unknown flag");
  });
});

// ---- C20 w260 (G20-29): `durable-evidence.mjs`, the repair every AUDIT-* finding names, in its two closed shapes ----
test("C20 w260 durable-evidence: exactly `sync|check --root <this root>` is admitted, every near-miss is not", () => {
  withFixture("feature", f => {
    const script = join(scriptsDir, "durable-evidence.mjs");
    for (const verb of ["sync", "check"]) bothAdmit(scriptAction(script, verb, "--root", f.root), f, `${verb} exact root`);
    for (const [label, action] of [
      ["foreign root", scriptAction(script, "sync", "--root", join(f.root, ".."))],
      ["relative root", scriptAction(script, "sync", "--root", ".")],
      ["no verb", scriptAction(script, "--root", f.root)],
      ["unknown verb", scriptAction(script, "publish", "--root", f.root)],
      ["verb without a root", scriptAction(script, "check")],
      ["extra flag", scriptAction(script, "sync", "--root", f.root, "--force")],
      ["extra positional", scriptAction(script, "check", "--root", f.root, "extra")],
      ["root before verb", scriptAction(script, "--root", f.root, "sync")],
    ]) bothRefuse(action, f, label);
  });
});

test("D64 model-role bootstrap admits a host session: admitted by its exact argv (K152/G7, e9e866fec); any other shape stays refused", () => {
  withFixture("feature", f => {
    // QG-04 justification: the D64 pin held the bootstrap refused as a pending product decision. That decision was made
    // afterwards: K152 part 3 (greenfield finding G7, commit e9e866fec) admits model-role-bootstrap.mjs by exactly
    // `--repo-root <this root> --runner <codex|claude|antigravity>` (sanctionedModelRoleBootstrapArgs) and pins it in
    // antigravity-design-phase-scripts-refused-in-draft.test.mjs. Every refusal the old case implied still holds below.
    bothAdmit(scriptAction(bootstrapScript, "--repo-root", f.root, "--runner", "codex"), f, "bootstrap");
    bothRefuse(scriptAction(bootstrapScript, "--repo-root", f.root, "--runner", "unknown"), f, "foreign runner");
    bothRefuse(scriptAction(bootstrapScript, "--repo-root", join(f.root, "other"), "--runner", "codex"), f, "foreign root");
    bothRefuse(scriptAction(bootstrapScript, "--repo-root", f.root), f, "no runner");
    bothRefuse(scriptAction(bootstrapScript, "--repo-root", f.root, "--runner", "codex", "--extra"), f, "extra flag");
  });
});

// ---- D41 follow-up: a sole `--help` lets an agent read the feature package registrar's evidence route ----
test("D41 feature-package registrar: a sole --help is admitted by the catalogue and the real guard", () => {
  withFixture("feature", f => {
    bothAdmit(scriptAction(registerScript, "--help"), f, "sole --help");
  });
});

test("D41 feature-package registrar: --help combined with anything else stays refused", () => {
  withFixture("feature", f => {
    for (const [label, argv] of [["help with a second argument", ["--help", "--add-review-unit"]],
      ["help with a root value", ["--help", f.root]], ["help after the root flag", ["--root", "--help"]],
      ["help after the root", ["--root", f.root, "--help"]], ["help twice", ["--help", "--help"]],
      ["short help", ["-h"]], ["bare help word", ["help"]], ["another flag alone", ["--add-review-unit"]],
      ["help with a diagnostic path", ["--help", "--add-diagnostic-evidence", "specs/feature/evidence/d.json"]]]) {
      bothRefuse(scriptAction(registerScript, ...argv), f, label);
    }
  });
});

test("D41 feature-package registrar: the existing admitted shapes and path refusals are unchanged", () => {
  withFixture("feature", f => {
    bothAdmit(scriptAction(registerScript, "--root", f.root), f, "register");
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-review-unit"), f, "add review unit");
    bothAdmit(scriptAction(registerScript, "--root", f.root, "--add-diagnostic-evidence", "specs/feature/evidence/diagnostic.json"), f, "clean relative path");
    for (const [label, path] of [["dash", "--force"], ["absolute", join(f.root, "d.json")], ["drive letter", "C:x.json"],
      ["backslash", "specs\\d.json"], ["dot-dot", "specs/../x.json"]]) {
      bothRefuse(scriptAction(registerScript, "--root", f.root, "--add-diagnostic-evidence", path), f, path === "--force" ? label : label);
    }
  });
});

// ---- C72 W6-FL (C57 rest): the alias flag spellings W5-A added get the same guard verdict as the printed spelling, and nothing is newly admitted ----
const prepareScript = join(scriptsDir, "prepare-dispatch.mjs");
const approvalScript = join(scriptsDir, "po-human-approval.mjs");
const designReview = (f, featureFlag, ...extra) => scriptAction(prepareScript, "design-review", "--root", f.root, featureFlag, f.featureId, "--prd", f.sources.prd.path, "--spec", f.sources.spec.path, ...extra);

test("C72 W6-FL prepare-dispatch design-review: --feature-id is admitted exactly like --feature; both together, a bad id and every other verb stay refused", () => {
  withFixture("feature", f => {
    bothAdmit(designReview(f, "--feature"), f, "the printed spelling");
    bothAdmit(designReview(f, "--feature-id"), f, "the alias spelling");
    bothAdmit(designReview(f, "--feature-id", "--out", "scratch/briefing.md", "--ruleset-sha", "abcdef1"), f, "the alias with the optional flags");
    bothRefuse(designReview(f, "--feature-id", "--feature", f.featureId), f, "both spellings are one flag: a duplicate");
    bothRefuse(scriptAction(prepareScript, "design-review", "--root", f.root, "--feature-id", "--bad id", "--prd", f.sources.prd.path, "--spec", f.sources.spec.path), f, "an id outside the id shape");
    bothRefuse(scriptAction(prepareScript, "design-review", "--root", f.root, "--feature-id", f.featureId, "--prd", f.sources.prd.path, "--spec", f.sources.spec.path, "--extra", "x"), f, "an unknown flag next to the alias");
    bothRefuse(scriptAction(prepareScript, "goldfish", "--root", f.root, "--feature-id", f.featureId, "--prd", f.sources.prd.path, "--spec", f.sources.spec.path), f, "the alias on another verb");
    bothRefuse(scriptAction(prepareScript, "critic", "--root", f.root, "--feature-id", f.featureId, "--prd", f.sources.prd.path, "--spec", f.sources.spec.path), f, "the alias on the critic verb");
  });
});

test("C72 W6-FL reader-review, sign-intent, approve, prepare and verify: the alias spelling gets the SAME verdict as the printed one (no new admission, no new refusal)", async () => {
  const { isHumanPoSigningCommand } = await import("../guard/po-commands.mjs");
  const { USAGE } = await import("../../scripts/po-human-approval-part-1.mjs");
  assert.match(USAGE, /--request <repo-scratch-relative-path> \(alias: --proof-request\)/u, "the usage names both spellings of the sign-intent request flag");
  assert.match(USAGE, /--feature for --feature-id wherever --feature-id is shown/u, "the usage names both spellings of the feature flag");
  withFixture("feature", f => {
    const same = (label, printed, alias) => {
      assert.equal(admitted(alias, f), admitted(printed, f), `${label}: catalogue verdict`);
      assert.equal(guardCode(alias, f), guardCode(printed, f), `${label}: real guard verdict`);
    };
    const reader = (flag) => scriptAction(prepareScript, "reader-review", "--root", f.root, flag, f.featureId, "--candidate", "a".repeat(40));
    same("reader-review --feature-id", reader("--feature"), reader("--feature-id"));
    const directory = join(f.root, "..", "external-approval-dir");
    const approval = (verb, ...rest) => scriptAction(approvalScript, verb, "--repo-root", f.root, "--directory", directory, ...rest);
    for (const verb of ["prepare", "approve", "verify"]) same(`${verb} --feature`, approval(verb, "--feature-id", f.featureId), approval(verb, "--feature", f.featureId));
    same("sign-intent --proof-request", scriptAction(approvalScript, "sign-intent", "--repo-root", f.root, "--request", "scratch/x-request.json"), scriptAction(approvalScript, "sign-intent", "--repo-root", f.root, "--proof-request", "scratch/x-request.json"));
    // The signing verbs stay the person's own whichever spelling names the request or the feature.
    for (const [verb, rest] of [["sign-intent", ["--request", "scratch/x-request.json"]], ["sign-intent", ["--proof-request", "scratch/x-request.json"]],
      ["approve", ["--feature-id", f.featureId]], ["approve", ["--feature", f.featureId]]]) {
      assert.equal(isHumanPoSigningCommand(render(scriptAction(approvalScript, verb, "--repo-root", f.root, "--directory", directory, ...rest)), f.root), true, `${verb} ${rest[0]}`);
    }
    for (const verb of ["prepare", "verify"]) {
      assert.equal(admitted(approval(verb, "--feature", f.featureId), f), false, `${verb} --feature is not newly admitted`);
    }
  });
});
