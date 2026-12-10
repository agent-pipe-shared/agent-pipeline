#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Regression suite for `resume-hint.mjs capture --consume-card`.
 *
 * The script has no exported functions (CLI-only, no `if (import.meta.url === ...)`
 * guard, and `main()` runs unconditionally at module load against `process.argv`),
 * so every case here invokes it as a real subprocess via `execFileSync` rather than
 * importing it -- importing it would immediately execute a CLI run against this
 * test file's own argv.
 *
 * Run: node --test plugins/pipeline-core/scripts/resume-hint.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
import { persistRestartBarrier, prepareRuntimeRestartBinding } from "../lib/codex-onboarding-runtime.mjs";
import { loadRuntimeProjectionV3OwnedKeys } from "../lib/runtime-projection-v3.mjs";
import { restartAction } from "../lib/project-onboarding-v3-c34-4.mjs";
import { cleanTreeRemedy } from "../lib/pipeline-owned-files.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "resume-hint.mjs");
const REPO_ROOT = join(HERE, "..", "..", "..");
const SESSION_START_HOOK = join(REPO_ROOT, "plugins", "pipeline-core", "hooks", "codex-session-start-hint.mjs");
const SCRATCH = join(REPO_ROOT, "scratch");
mkdirSync(SCRATCH, { recursive: true });
const WORK = mkdtempSync(join(SCRATCH, "resume-hint-cli-"));
after(() => rmSync(WORK, { recursive: true, force: true }));

/**
 * A fresh project root with just enough state for `captureResumeHint` to accept a write.
 *
 * NVA-R4-RESUMERECEIPT: also `git init`s the root. Without this, `resolvePrivateStateDir()`
 * (lib/resume-hint.mjs) would resolve `--git-common-dir` from a `cwd` nested inside THIS
 * repository's own real worktree checkout and happily write real card-digest/receipt files
 * into the outer, shared `.git/agent-pipeline/resume-hint/` -- polluting the actual
 * repository's private state on every test run, not a fixture. `git init -q` here (same
 * idiom as `lib/project-authority.test.mjs`'s own `privateAdoptionArchive` fixtures) gives
 * every test, old and new, its own isolated `.git` so digest/receipt writes stay inside the
 * disposable `WORK` directory the `after()` hook below already removes.
 */
function freshRoot(name) {
  const root = join(WORK, name);
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline.yaml"), "schema: pipeline.project.v1\n", "utf8");
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
  return root;
}

function enrollFixtureGovernance(root) {
  const scope = createGovernanceScopeController({ hostStateRoot: join(root, ".git", "fixture-hoststate") });
  const inactive = scope.observe({ rootDir: root });
  assert.equal(inactive.state, "inactive");
  assert.equal(inactive.requiresEnforcement, false);
  const plan = scope.planDecision({ rootDir: root, decision: "enroll", by: "resume-hint fixture" });
  const active = scope.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  assert.equal(active.state, "active");
  assert.equal(active.requiresEnforcement, true);
}

const VALID_CARD = {
  intent: "regression test for resume hint capture ordering",
  scope: ["unit test"],
  constraints: ["no live git required beyond project/pipeline.yaml"],
  questions: ["does capture consume only after a successful write"],
};

/** Missing the required `questions` key -- fails contextCard()'s REQUIRED_CARD_KEYS check with RH-CARD-SCHEMA. */
const SCHEMA_INVALID_CARD = {
  intent: "regression test for the schema-rejection path",
  scope: ["unit test"],
  constraints: ["missing the required questions key on purpose"],
};

function run(args) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    return { status: error.status ?? 1, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

// The "without --session-id" cases must not inherit the ambient session of the runner this suite runs in.
const SESSION_ENV_NAMES = ["CLAUDE_CODE_SESSION_ID", "CODEX_SESSION_ID", "CODEX_THREAD_ID"];
function runWithoutAmbientSession(args) {
  const env = { ...process.env };
  for (const name of SESSION_ENV_NAMES) delete env[name];
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    return { status: error.status ?? 1, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

function runSessionStart(root, input) {
  try {
    const stdout = execFileSync(process.execPath, [SESSION_START_HOOK], {
      cwd: root, input: JSON.stringify(input), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    return { status: error.status ?? 1, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

test("capture --consume-card leaves a schema-invalid card on disk and reports the schema error (RED before the fix)", () => {
  const root = freshRoot("schema-invalid");
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(SCHEMA_INVALID_CARD), "utf8");

  const result = run(["capture", "--root", root, "--card-file", cardFile, "--consume-card"]);

  assert.notEqual(result.status, 0, "a schema-invalid card must not exit 0");
  assert.match(result.stderr, /RH-CARD-SCHEMA/, "the process must report the schema error on stderr");
  assert.equal(existsSync(cardFile), true, "the input card must still exist after a rejected capture");
  assert.deepEqual(JSON.parse(readFileSync(cardFile, "utf8")), SCHEMA_INVALID_CARD, "the surviving card must be byte-identical to what was written, not partially consumed");
});

test("capture --consume-card deletes the card only after a successful capture is observable via inspect", () => {
  const root = freshRoot("schema-valid");
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");

  const result = run(["capture", "--root", root, "--card-file", cardFile, "--consume-card"]);

  assert.equal(result.status, 0, `capture of a schema-valid card must exit 0; stderr: ${result.stderr}`);
  const captured = JSON.parse(result.stdout);
  assert.equal(captured.context.intent, VALID_CARD.intent);
  assert.equal(existsSync(cardFile), false, "the card must be consumed only after a successful capture");

  const inspected = JSON.parse(run(["inspect", "--root", root]).stdout);
  assert.equal(inspected.status, "available", "the captured hint must be readable back via inspect");
});

test("a card that fails validation AFTER contextCard() (invalid materialInput) also survives --consume-card", () => {
  const root = freshRoot("post-schema-invalid");
  const cardFile = join(root, "card.json");
  // Passes contextCard()'s top-level key-shape check (materialInput is an admitted
  // VERBATIM_CARD_KEYS key) but fails validMaterialInput() one step later --
  // exercising the same validate-before-consume ordering past the first check.
  writeFileSync(cardFile, JSON.stringify({ ...VALID_CARD, materialInput: [] }), "utf8");

  const result = run(["capture", "--root", root, "--card-file", cardFile, "--consume-card"]);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /RH-CARD-SCHEMA/);
  assert.equal(existsSync(cardFile), true, "a card rejected past the first validation step must also survive");
});

/**
 * NVA-R4-RESUMERECEIPT regression suite: makes resume-card consumption observable.
 * `freshRoot()` now `git init`s (see its own doc above), so every case below resolves
 * its own isolated `.git/agent-pipeline/resume-hint/` -- never the outer repository's.
 * These cases are RED against the pre-dispatch code: `capture`/`inspect` carried no
 * `cardDigest` field, and the `consume`/`query` subcommands did not exist at all (the
 * usage error above names only inspect/capture/discard) -- every assertion below on
 * `cardDigest`, `outcome`, or the `consume`/`query` commands fails against that baseline.
 */
function receiptsDir(root) {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim();
  return join(common, "agent-pipeline", "resume-hint");
}

test("capture records a cardDigest, and inspect exposes the SAME value back", () => {
  const root = freshRoot("digest-basic");
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");

  const captured = JSON.parse(run(["capture", "--root", root, "--card-file", cardFile]).stdout);
  assert.equal(typeof captured.cardDigest, "string");
  assert.match(captured.cardDigest, /^[a-f0-9]{64}$/);

  const inspected = JSON.parse(run(["inspect", "--root", root]).stdout);
  assert.equal(inspected.cardDigest, captured.cardDigest, "inspect must expose the exact digest capture recorded, not a recomputation");
});

// --- NVA-B-RHMSG AC-1/AC-5: capture's success output states the gate coupling and names
// both exact command names; AC-4: exit code and existing fields stay unchanged.

test("capture output states the verify-gate coupling and names both consume and discard", () => {
  const root = freshRoot("gate-note");
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");

  const result = run(["capture", "--root", root, "--card-file", cardFile]);
  assert.equal(result.status, 0, `capture must still exit 0 (AC-4); stderr: ${result.stderr}`);
  const captured = JSON.parse(result.stdout);

  // AC-4: pre-existing fields and exit behaviour are unchanged.
  assert.equal(captured.context.intent, VALID_CARD.intent);
  assert.equal(typeof captured.cardDigest, "string");

  // AC-1: the gate coupling is stated, naming both exact command names.
  assert.equal(typeof captured.verifyGateNote, "string");
  assert.match(captured.verifyGateNote, /resume-consumption-check/u);
  assert.match(captured.verifyGateNote, /`resume-hint\.mjs consume`/u);
  assert.match(captured.verifyGateNote, /`resume-hint\.mjs discard`/u);
});

test("a materialInput chunk change alters the recorded cardDigest", () => {
  const rootA = freshRoot("digest-material-a");
  const cardFileA = join(rootA, "card.json");
  writeFileSync(cardFileA, JSON.stringify({ ...VALID_CARD, materialInput: ["first verbatim design chunk"] }), "utf8");
  const capturedA = JSON.parse(run(["capture", "--root", rootA, "--card-file", cardFileA]).stdout);

  const rootB = freshRoot("digest-material-b");
  const cardFileB = join(rootB, "card.json");
  writeFileSync(cardFileB, JSON.stringify({ ...VALID_CARD, materialInput: ["a completely different verbatim chunk"] }), "utf8");
  const capturedB = JSON.parse(run(["capture", "--root", rootB, "--card-file", cardFileB]).stdout);

  assert.notEqual(capturedA.cardDigest, capturedB.cardDigest, "differing materialInput must yield a differing cardDigest");
});

test("capture preserves a complete disposable Greenfield fixture in the private intake checkpoint for inspect and the next identified SessionStart", () => {
  const root = freshRoot("greenfield-material-input-e2e");
  enrollFixtureGovernance(root);
  const cardFile = join(root, "greenfield-card.json");
  const materialInput = [
    "Vollständige externe Greenfield-Eingabe",
    "",
    "## Leitidee",
    "Diese neutrale Testeingabe stellt nur die Wiederaufnahme einer ersten Sitzung nach.",
    "",
    "## Spätere Abschnittszeile",
    "Ihr vollständiger Wortlaut muss in der Folgesitzung unverändert lesbar bleiben.",
    "",
    "## Vollständiger Erstinput",
    "Anforderungssatz ".repeat(800),
  ].join("\n");
  assert.ok(Buffer.byteLength(materialInput, "utf8") >= 10 * 1024, "fixture must exercise a material input larger than 10 KiB");
  const card = {
    ...VALID_CARD,
    intent: "Die externe Greenfield-Eingabe in der nächsten Session fortsetzen.",
    materialInput: [materialInput],
  };
  writeFileSync(cardFile, JSON.stringify(card), "utf8");

  const captured = run(["capture", "--root", root, "--card-file", cardFile]);
  assert.equal(captured.status, 0, captured.stderr);
  const inspected = JSON.parse(run(["inspect", "--root", root]).stdout);
  assert.equal(inspected.status, "available");
  assert.equal(inspected.intakeCheckpoint.status, "present");
  assert.equal(inspected.intakeCheckpoint.materialInput.length, 1);
  assert.equal(inspected.intakeCheckpoint.materialInput[0].text, materialInput, "inspect must return the checkpoint material byte-for-byte");

  const hook = runSessionStart(root, { session_id: "greenfield-next-session" });
  assert.equal(hook.status, 0, hook.stderr);
  const context = JSON.parse(hook.stdout).hookSpecificOutput.additionalContext;
  assert.match(context, /Resume-hint intent: Die externe Greenfield-Eingabe in der nächsten Session fortsetzen\./u);
  const materialBytes = Buffer.from(materialInput, "utf8");
  assert.equal(Buffer.from(context, "utf8").includes(materialBytes), true, "the full original input must be surfaced byte-identically");
  assert.equal(context.indexOf(materialInput), context.lastIndexOf(materialInput), "the material input must not be duplicated when the Resume-Hint card is available");
});

test("query before any capture reports the no-card outcome", () => {
  const root = freshRoot("query-no-card");
  const queried = JSON.parse(run(["query", "--root", root, "--session-id", "session-a"]).stdout);
  assert.equal(queried.outcome, "no-card");
});

test("consume and query without --session-id say what the id is and that both verbs take the same value (C32 F19)", () => {
  const root = freshRoot("no-session-id");
  for (const verb of ["consume", "query"]) {
    const refused = runWithoutAmbientSession([verb, "--root", root]);
    assert.equal(refused.status, 2, verb);
    assert.match(refused.stderr, new RegExp(`${verb} requires --session-id <id>: any non-empty id of this session that you choose once and reuse, the same value for consume and query`, "u"));
  }
});

test("query after capture but before consume reports not-consumed with an absent-receipt code", () => {
  const root = freshRoot("query-not-consumed");
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");
  run(["capture", "--root", root, "--card-file", cardFile]);

  const queried = JSON.parse(run(["query", "--root", root, "--session-id", "session-a"]).stdout);
  assert.equal(queried.outcome, "not-consumed");
  assert.equal(queried.code, "RH-RECEIPT-ABSENT");
});

test("consume then query reports consumed with a matching digest -- never from a caller-supplied assertion", () => {
  const root = freshRoot("query-consumed");
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");
  const captured = JSON.parse(run(["capture", "--root", root, "--card-file", cardFile]).stdout);

  const consumed = JSON.parse(run(["consume", "--root", root, "--session-id", "session-a"]).stdout);
  assert.equal(consumed.status, "recorded");
  assert.equal(consumed.cardDigest, captured.cardDigest, "the receipt's digest must be the one the tool itself read back, matching capture's");

  const queried = JSON.parse(run(["query", "--root", root, "--session-id", "session-a"]).stdout);
  assert.equal(queried.outcome, "consumed");
  assert.equal(queried.cardDigest, captured.cardDigest);

  // A DIFFERENT session, never having consumed, must not ride along on session-a's receipt.
  const otherQueried = JSON.parse(run(["query", "--root", root, "--session-id", "session-b"]).stdout);
  assert.equal(otherQueried.outcome, "not-consumed");
});

test("a corrupt receipt is reported via the query outcome, never fatal", () => {
  const root = freshRoot("query-corrupt-receipt");
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");
  run(["capture", "--root", root, "--card-file", cardFile]);
  run(["consume", "--root", root, "--session-id", "session-a"]);

  const dir = join(receiptsDir(root), "consumption-receipts");
  const [receiptFile] = readdirSync(dir);
  writeFileSync(join(dir, receiptFile), "{ not valid json", "utf8");

  const result = run(["query", "--root", root, "--session-id", "session-a"]);
  assert.equal(result.status, 0, "a corrupt receipt must not fail the process");
  const queried = JSON.parse(result.stdout);
  assert.equal(queried.outcome, "not-consumed");
  assert.equal(queried.code, "RH-RECEIPT-CORRUPT");
});

test("a receipt bound to a stale digest (the card changed after it was read) reports a digest mismatch, never fatal", () => {
  const root = freshRoot("query-digest-mismatch");
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");
  run(["capture", "--root", root, "--card-file", cardFile]);
  run(["consume", "--root", root, "--session-id", "session-a"]);

  const digestRecordPath = join(receiptsDir(root), "card-digest.json");
  const record = JSON.parse(readFileSync(digestRecordPath, "utf8"));
  writeFileSync(digestRecordPath, JSON.stringify({ ...record, cardDigest: "f".repeat(64) }), "utf8");

  const result = run(["query", "--root", root, "--session-id", "session-a"]);
  assert.equal(result.status, 0, "a digest mismatch must not fail the process");
  const queried = JSON.parse(result.stdout);
  assert.equal(queried.outcome, "not-consumed");
  assert.equal(queried.code, "RH-RECEIPT-DIGEST-MISMATCH");
  assert.equal(queried.cardDigest, "f".repeat(64));
  assert.notEqual(queried.receiptDigest, queried.cardDigest);
});

test("an unreadable card-digest record is reported via inspect/query, never fatal", () => {
  const root = freshRoot("digest-record-corrupt");
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");
  run(["capture", "--root", root, "--card-file", cardFile]);

  writeFileSync(join(receiptsDir(root), "card-digest.json"), "{ not valid json", "utf8");

  const inspected = run(["inspect", "--root", root]);
  assert.equal(inspected.status, 0, "a corrupt digest record must not fail inspect");
  assert.equal(JSON.parse(inspected.stdout).cardDigest, null);

  const queried = run(["query", "--root", root, "--session-id", "session-a"]);
  assert.equal(queried.status, 0, "a corrupt digest record must not fail query");
  assert.equal(JSON.parse(queried.stdout).outcome, "no-card");
});

test("C33b S1: usage leads consume and query with the required --session-id <id>", () => {
  const missing = run([]);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /consume --session-id <id> --root <project>/u);
  assert.match(missing.stderr, /query --session-id <id> --root <project>/u);
});

// C73 S5b (AC-264; AGY greenfield 2026-11-29): an agent cannot know a session id the caller must choose, so every place that asks for one prints a concrete value to use.
test("C73 S5b: the usage, the refusal and the clean-tree pointer name a concrete session id and say consume and query reuse it", () => {
  const usage = run([]).stderr;
  assert.match(usage, /for example --session-id onboarding/u);
  assert.match(usage, /consume and query must use the same id/u);
  const root = freshRoot("suggested-session-id");
  for (const verb of ["consume", "query"]) {
    const refused = runWithoutAmbientSession([verb, "--root", root]).stderr;
    assert.match(refused, /for example --session-id onboarding/u, verb);
    assert.match(refused, /consume and query must use the same id/u, verb);
  }
  const pointer = cleanTreeRemedy("?? project/resume-hint.json\n", "/project");
  assert.match(pointer, /resume-hint\.mjs consume --session-id onboarding --root \/project/u);
  assert.match(pointer, /query with the same --session-id onboarding/u);
  // The suggested id is accepted: consume with it records, and query with the same id reads that record.
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");
  run(["capture", "--root", root, "--card-file", cardFile]);
  assert.equal(JSON.parse(run(["consume", "--root", root, "--session-id", "onboarding"]).stdout).status, "recorded");
  assert.equal(JSON.parse(run(["query", "--root", root, "--session-id", "onboarding"]).stdout).outcome, "consumed");
});

// C66 TA1 (T9, Codex greenfield): after an ordinary resume the context was restored but the restart barrier stayed open. inspect is admitted
// in every lifecycle state, so it reports the open barrier and the one exact launcher command, read-only, and fails open.
function openRestartBarrier(root) {
  const runtimeTargets = loadRuntimeProjectionV3OwnedKeys().targets.filter((target) => target.path.startsWith(".codex/")).map((target) => target.path).sort()
    .map((path) => ({ path, beforeSha256: null, afterSha256: "a".repeat(64) }));
  const binding = prepareRuntimeRestartBinding({ rootDir: root, sourceSha256: "b".repeat(64), runtimeTargets, codexExecutable: process.execPath });
  return persistRestartBarrier({ rootDir: root, binding });
}
const captureCard = (root) => {
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");
  assert.equal(run(["capture", "--root", root, "--card-file", cardFile]).status, 0);
};

test("C66 TA1 T9: inspect reports an open restart barrier with its digest and the exact launcher command", () => {
  const root = freshRoot("barrier-open");
  captureCard(root);
  const persisted = openRestartBarrier(root);
  const inspected = run(["inspect", "--root", root]);
  assert.equal(inspected.status, 0, inspected.stderr);
  const out = JSON.parse(inspected.stdout);
  assert.equal(out.status, "available", "the resume card is still reported");
  assert.equal(out.runtime.status, "restart-required");
  assert.equal(out.runtime.barrierSha256, persisted.rawSha256);
  assert.deepEqual(out.runtime.copyCommand, restartAction(root, persisted.rawSha256, "codex").launch.copyCommand);
});

test("C66 TA1 T9: inspect adds no runtime field without a barrier, with a corrupt barrier, and keeps its exit code", () => {
  const none = freshRoot("barrier-none");
  captureCard(none);
  const clean = run(["inspect", "--root", none]);
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(Object.hasOwn(JSON.parse(clean.stdout), "runtime"), false);
  const bad = freshRoot("barrier-corrupt");
  captureCard(bad);
  writeFileSync(openRestartBarrier(bad).paths.barrier, "{ not json", "utf8");
  const broken = run(["inspect", "--root", bad]);
  assert.equal(broken.status, 0, "an unreadable barrier never fails inspect");
  assert.equal(Object.hasOwn(JSON.parse(broken.stdout), "runtime"), false);
});

test("C35 P1-4: pre-git capture stages cardDigest under scratch and Codex SessionStart falls back to CODEX_THREAD_ID after git init", () => {
  const root = mkdtempSync(join(tmpdir(), "resume-hint-pre-git-"));
  const checkScript = join(HERE, "check-resume-consumption.mjs");
  try {
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project", "pipeline.yaml"), "schema: pipeline.project.v1\n", "utf8");
    const cardFile = join(root, "pre-git-card.json");
    writeFileSync(cardFile, JSON.stringify({
      ...VALID_CARD,
      intent: "Carry pre-git greenfield context across repository initialization and Codex restart.",
    }), "utf8");

    const capturedRes = run(["capture", "--root", root, "--card-file", cardFile, "--consume-card"]);
    assert.equal(capturedRes.status, 0, capturedRes.stderr);
    const captured = JSON.parse(capturedRes.stdout);
    assert.match(captured.cardDigest, /^[a-f0-9]{64}$/u);
    assert.equal(existsSync(join(root, "scratch", ".resume-hint-card-digest.json")), true);

    const preGitInspect = JSON.parse(run(["inspect", "--root", root]).stdout);
    assert.equal(preGitInspect.status, "available");
    assert.equal(preGitInspect.cardDigest, captured.cardDigest, "inspect before git init reads the staged cardDigest");

    execFileSync("git", ["init", "-q"], { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
    enrollFixtureGovernance(root);

    // Signal-less or Claude invocations never adopt CODEX_THREAD_ID from env.
    const claudeOut = execFileSync(process.execPath, [SESSION_START_HOOK, "--runner", "claude"], {
      cwd: root,
      input: "{}",
      env: { ...process.env, CODEX_THREAD_ID: "codex-live-thread-ignored", CODEX_SESSION_ID: "" },
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    assert.match(JSON.parse(claudeOut).hookSpecificOutput.additionalContext, /no usable session identity/u);

    // Explicit --runner codex with empty stdin session_id adopts CODEX_THREAD_ID, promotes card-digest.json and records consumption.
    const codexEnv = { ...process.env, CODEX_THREAD_ID: "codex-live-thread-1" };
    delete codexEnv.CODEX_SESSION_ID;
    const codexOut = execFileSync(process.execPath, [SESSION_START_HOOK, "--runner", "codex"], {
      cwd: root,
      input: "{}",
      env: codexEnv,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    const context = JSON.parse(codexOut).hookSpecificOutput.additionalContext;
    assert.match(context, /Resume-hint intent: Carry pre-git greenfield context across repository initialization and Codex restart\./u);
    assert.equal(existsSync(join(root, "scratch", ".resume-hint-card-digest.json")), false, "staged pre-git digest is promoted and cleaned up");
    assert.equal(existsSync(join(receiptsDir(root), "card-digest.json")), true);

    const queried = JSON.parse(run(["query", "--root", root, "--session-id", "codex-live-thread-1"]).stdout);
    assert.equal(queried.outcome, "consumed");
    assert.equal(queried.cardDigest, captured.cardDigest);

    const verifyCheck = execFileSync(process.execPath, [checkScript, "--root", root, "--any-session", "--json"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    assert.equal(JSON.parse(verifyCheck).code, "RH-CHECK-CONSUMED-ANY");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C91-4b: capture verifyGateNote includes --session-id in consume guidance and git-dangerous-policy.mjs strips <PROJECT_*> placeholders", () => {
  const root = freshRoot("c91-4b-session-id-hint");
  const cardFile = join(root, "card.json");
  writeFileSync(cardFile, JSON.stringify(VALID_CARD), "utf8");
  const result = run(["capture", "--root", root, "--card-file", cardFile]);
  assert.equal(result.status, 0, result.stderr);
  const captured = JSON.parse(result.stdout);
  assert.match(captured.verifyGateNote, /--session-id/u, "printed consume guidance must name --session-id");

  const policyText = readFileSync(join(REPO_ROOT, "plugins", "pipeline-core", "hooks", "git-dangerous-policy.mjs"), "utf8");
  assert.doesNotMatch(policyText, /<PROJECT_|AssetPack[AB]/u, "git-dangerous-policy.mjs must contain zero <PROJECT_*> or AssetPack placeholders");
});
