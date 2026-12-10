// SPDX-License-Identifier: SUL-1.0
// C72 W3-CL2 (AC-264 is the closest existing accepted criterion; PRD and Spec unchanged): lib-level pins of the close that runs once on Windows.
// A module the change has not created yet is loaded dynamically, so a missing behaviour is an assertion failure, never a load error.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { closeSecurityScope, describeCloseSecurityScope } from "../security-close-status.mjs";
import { SECURITY_TRIAGE_RECEIPTS_PATH, SECURITY_TRIAGE_RECEIPT_SCHEMA, dismissalCheckLines, securityFindingId } from "../security-triage-receipt.mjs";

const ownOutput = async () => { try { return await import("../close-own-output.mjs"); } catch { return {}; } };
const scratch = () => mkdtempSync(join(tmpdir(), "w3cl2-pin-"));
const FINDING = { tool: "semgrep", severity: "medium", rule: "pipeline-default-sql-string-build", path: "src/db.js", line: 7, msg: "string-built query" };
const writeEvidence = (root, findings) => { mkdirSync(join(root, "evidence"), { recursive: true }); writeFileSync(join(root, "evidence/security-latest.json"), `${JSON.stringify({ schema: "pipeline.security-evidence.v1", findings, scanners: [] })}\n`); };
const writeReceipts = (root, ids) => { mkdirSync(join(root, "project"), { recursive: true }); writeFileSync(join(root, SECURITY_TRIAGE_RECEIPTS_PATH), `${JSON.stringify({ schema: SECURITY_TRIAGE_RECEIPT_SCHEMA, receipts: ids.map((findingId) => ({ findingId, decision: "accepted-with-reason", reason: "the query binds its parameters", recordedAt: "2026-11-29T00:00:00.000Z" })) })}\n`); };

test("W3-CL2 5: a triage receipt whose finding left the current scan is retired, so the dismissal list (and its bound of 8) counts this close only", () => {
  const root = scratch();
  try {
    const kept = securityFindingId(FINDING); const gone = `sf-${"1".repeat(16)}`;
    writeReceipts(root, [kept, gone]);
    assert.equal(dismissalCheckLines(root).length, 2, "no scan evidence to compare with: nothing is retired");
    writeEvidence(root, [FINDING]);
    const lines = dismissalCheckLines(root);
    assert.equal(lines.length, 1, "the receipt of the finding that left the scan is retired");
    assert.ok(lines[0].includes(kept) && !lines.some((line) => line.includes(gone)));
    writeEvidence(root, []);
    assert.deepEqual(dismissalCheckLines(root), [], "a scan with no finding at all retires every receipt");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("W3-CL2 4d: the close reads the v2 exit authority 'v2-security-verdict' as deciding the exit, and only the v1 string as reporting only", () => {
  const verdict = (exitAuthority) => ({ schema: "pipeline.security-verdict.v2", exitAuthority, controls: [], capabilityOutcomes: { "cap.secrets": "pass" }, plan: { required: ["cap.secrets"], optional: [] }, verdict: { blocking: false } });
  const v2 = closeSecurityScope(verdict("v2-security-verdict"));
  assert.equal(v2.v2VerdictReportingOnly, false);
  assert.match(describeCloseSecurityScope(v2), /the exit is decided by v2-security-verdict(?!, the v2 policy verdict is reporting only)/u);
  const v1 = closeSecurityScope(verdict("v1-blocking-logic"));
  assert.equal(v1.v2VerdictReportingOnly, true);
  assert.match(describeCloseSecurityScope(v1), /reporting only/u);
});

test("W3-CL2 C64a: the identity-drift heal wraps the runner: one bounded repair, one retry of the step, a second drift stops as today, a repair past its bound is a typed refusal", async () => {
  const lib = await ownOutput();
  assert.equal(typeof lib.withIdentityDriftHeal, "function", "close-own-output.mjs exports withIdentityDriftHeal");
  const drift = { status: 2, stdout: JSON.stringify({ code: "SDC-AUTHORITY-CAS", message: "windows-native-identity-drift" }), stderr: "" };
  const ok = { status: 0, stdout: "{}", stderr: "" };
  const make = (steps, repairRun) => lib.withIdentityDriftHeal(() => steps.shift() ?? ok, { root: "/project", repairScript: "/plugin/session-authority-repair.mjs", repairRun, timeoutMs: 5000 });
  const repairs = [];
  const healed = make([drift, ok], (exe, argv, options) => { repairs.push({ argv, timeout: options.timeout }); return ok; });
  assert.equal(healed("node", ["x.mjs"]).status, 0, "the step is retried once after the repair");
  assert.deepEqual(repairs, [{ argv: ["/plugin/session-authority-repair.mjs", "heal", "--root", "/project"], timeout: 5000 }]);
  healed("node", ["y.mjs"]);
  const twice = make([drift, drift, drift], () => ok);
  assert.equal(twice("node", ["x.mjs"]).status, 2, "a second drift in the same step stops as today");
  assert.equal(twice("node", ["z.mjs"]).status, 2, "the repair runs once per close, not once per step");
  const timedOut = make([drift], () => ({ status: null, stdout: "", stderr: "", error: Object.assign(new Error("spawnSync ETIMEDOUT"), { code: "ETIMEDOUT" }) }));
  assert.throws(() => timedOut("node", ["x.mjs"]), (error) => error.code === "ONESHOT-AUTHORITY-REPAIR-TIMEOUT" && /session-authority-repair\.mjs heal --root \/project/u.test(error.message));
  const other = lib.withIdentityDriftHeal(() => ({ status: 2, stdout: JSON.stringify({ code: "SDC-AUTHORITY-HELD", message: "legacy-partial-registry" }), stderr: "" }), { root: "/project", repairScript: "/plugin/r.mjs", repairRun: () => { throw new Error("no repair for another cause"); }, timeoutMs: 5000 });
  assert.equal(other("node", ["x.mjs"]).status, 2, "only the identity drift is healed");
  const mention = lib.withIdentityDriftHeal(() => ({ status: 1, stdout: "✖ C30G-D3 A: SDC-AUTHORITY-CAS windows-native-identity-drift names heal in the script's own spelling", stderr: "" }), { root: "/project", repairScript: "/plugin/r.mjs", repairRun: () => { throw new Error("a red Verify that prints the code is no drift"); }, timeoutMs: 5000 });
  assert.equal(mention("node", ["verify.mjs"]).status, 1, "a failed step that only mentions the code is not an identity drift");
});

test("W3-CL2 C70: the open minors of every Critic round of the feature are read, one entry per finding id, none twice", async () => {
  const lib = await ownOutput();
  assert.equal(typeof lib.openMinorEntriesOfEveryRound, "function", "close-own-output.mjs exports openMinorEntriesOfEveryRound");
  const root = scratch();
  try {
    const round2 = "b".repeat(32); const round3 = "c".repeat(32);
    mkdirSync(join(root, "specs/feature-abc/evidence/critic", round2), { recursive: true });
    writeFileSync(join(root, "specs/feature-abc/evidence/critic-lineage-" + "1".repeat(64) + ".json"), `${JSON.stringify({ rounds: [{ packetId: round2 }, { packetId: round3 }] })}\n`);
    const verdicts = { [round2]: [{ severity: "minor", gap: "round two gap" }, { severity: "major", gap: "not a minor" }], [round3]: [{ severity: "minor", gap: "round three gap" }] };
    const entries = lib.openMinorEntriesOfEveryRound({ root, evidenceDir: "specs/feature-abc/evidence", featureId: "feature-abc", bound: round3, readResult: ({ packetId }) => ({ result: { verdict: { findings: verdicts[packetId] } } }) });
    assert.deepEqual(entries.map((entry) => entry.id), [`CRF-${round2}-1`, `CRF-${round3}-1`]);
    assert.deepEqual(entries.map((entry) => entry.reportPath), [`specs/feature-abc/evidence/critic/${round2}/report.md`, `specs/feature-abc/evidence/critic/${round3}/report.md`]);
    assert.deepEqual(readdirSync(join(root, "specs/feature-abc/evidence")).length, 2, "reading writes nothing");
    const lonely = lib.openMinorEntriesOfEveryRound({ root, evidenceDir: "specs/feature-abc/evidence", featureId: "feature-abc", bound: round3, readResult: ({ packetId }) => { if (packetId === round2) throw new Error("packet cleaned up"); return { result: { verdict: { findings: verdicts[packetId] } } }; } });
    assert.deepEqual(lonely.map((entry) => entry.id), [`CRF-${round3}-1`], "an unreadable round is skipped, never a stop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("W3-CL2 C64b: only a path this run wrote under evidence/, project/ or the feature's result.md counts as the close's own output; a path dirty at the start or elsewhere never does", async () => {
  const lib = await ownOutput();
  assert.equal(typeof lib.closeOwnOutputPaths, "function", "close-own-output.mjs exports closeOwnOutputPaths");
  const entry = (path, tracked = false) => ({ path, tracked });
  const own = lib.closeOwnOutputPaths({ featureId: "feature-abc", atStart: [entry("notes.txt"), entry("evidence/old.json")], now: [entry("notes.txt"), entry("evidence/old.json"), entry("evidence/scan.json"), entry("project/receipt.json"), entry("specs/feature-abc/result.md", true), entry("src/app.js", true), entry("specs/other-feature/result.md", true)] });
  assert.deepEqual(own.paths, ["evidence/scan.json", "project/receipt.json", "specs/feature-abc/result.md"]);
  assert.equal(own.allOwn, false, "a foreign dirty path (src/app.js, notes.txt) means the close does not hold anything");
  const clean = lib.closeOwnOutputPaths({ featureId: "feature-abc", atStart: [], now: [entry("evidence/scan.json"), entry("project/receipt.json")] });
  assert.deepEqual({ paths: clean.paths, allOwn: clean.allOwn }, { paths: ["evidence/scan.json", "project/receipt.json"], allOwn: true });
});

test("AC-264 C87-W5: bindingHeldIn recognizes COR-BINDING-HELD and SAR-BINDING-HELD, and withBindingHeldHeal chains one bounded drift repair on SAR-HEAL-INCOMPLETE", async () => {
  const lib = await ownOutput();
  assert.equal(typeof lib.bindingHeldIn, "function", "close-own-output.mjs exports bindingHeldIn");
  assert.equal(typeof lib.withBindingHeldHeal, "function", "close-own-output.mjs exports withBindingHeldHeal");

  for (const code of ["COR-BINDING-HELD", "SAR-BINDING-HELD"]) {
    assert.equal(lib.bindingHeldIn({ status: 2, stdout: JSON.stringify({ code }), stderr: "" }), true, `stdout ${code}`);
    assert.equal(lib.bindingHeldIn({ status: 2, stdout: "", stderr: `${code}: binding held` }), true, `stderr ${code}`);
    assert.equal(lib.bindingHeldIn({ status: 0, stdout: JSON.stringify({ code }), stderr: "" }), false, `status 0 ${code}`);
  }
  assert.equal(lib.bindingHeldIn({ status: 2, stdout: JSON.stringify({ code: "SDC-AUTHORITY-HELD" }), stderr: "" }), false);

  const ok = { status: 0, stdout: "{}", stderr: "" };
  const sarHeld = { status: 2, stdout: JSON.stringify({ code: "SAR-BINDING-HELD", reason: "held" }), stderr: "" };
  const healIncomplete = { status: 2, stdout: JSON.stringify({ status: "refused", code: "SAR-HEAL-INCOMPLETE", reason: "windows-native-identity-drift" }), stderr: "" };

  // Chained heal succeeds: routine-repair -> SAR-HEAL-INCOMPLETE -> session-authority-repair heal -> routine-repair retry -> step retry.
  const steps = [sarHeld, ok];
  const healCalls = [];
  const repairCalls = [];
  const events = [];
  const wrapped = lib.withBindingHeldHeal(() => steps.shift() ?? ok, {
    root: "/project",
    routineRepairScript: "/plugin/routine-repair.mjs",
    repairScript: "/plugin/session-authority-repair.mjs",
    timeoutMs: 5000,
    onHeal: (e) => events.push(e),
    healRun: (_exe, argv, opts) => {
      healCalls.push({ argv, timeout: opts?.timeout });
      return healCalls.length === 1 ? healIncomplete : ok;
    },
    repairRun: (_exe, argv, opts) => {
      repairCalls.push({ argv, timeout: opts?.timeout });
      return ok;
    },
  });
  assert.equal(wrapped("node", ["close-step.mjs"]).status, 0);
  assert.deepEqual(events, ["binding-held-healed"]);
  assert.equal(repairCalls.length, 1);
  assert.deepEqual(repairCalls[0], { argv: ["/plugin/session-authority-repair.mjs", "heal", "--root", "/project"], timeout: 5000 });
  assert.equal(healCalls.length, 2);
  assert.deepEqual(healCalls[1].argv, ["/plugin/routine-repair.mjs", "run", "heal", "--root", "/project", "--reason", "auto-heal chained drift during one-shot close"]);

  // Also triggers on stderr mention of windows-native-identity-drift when status != 0, and caps at 1 chained retry (no infinite loop).
  const loopHealCalls = [];
  const loopRepairCalls = [];
  const bounded = lib.withBindingHeldHeal(() => sarHeld, {
    root: "/project",
    routineRepairScript: "/plugin/routine-repair.mjs",
    repairScript: "/plugin/session-authority-repair.mjs",
    timeoutMs: 5000,
    healRun: (_exe, argv) => {
      loopHealCalls.push(argv);
      return { status: 2, stdout: "", stderr: "windows-native-identity-drift" };
    },
    repairRun: (_exe, argv) => { loopRepairCalls.push(argv); return ok; },
  });
  assert.equal(bounded("node", ["close-step.mjs"]).status, 2);
  assert.equal(loopRepairCalls.length, 1, "chained drift repair runs at most once");
  assert.equal(loopHealCalls.length, 2, "routine-repair runs at most twice (initial + 1 chained retry)");

  // Non-healable refusal does not trigger session-authority-repair.
  const nonHealable = lib.withBindingHeldHeal(() => sarHeld, {
    root: "/project",
    routineRepairScript: "/plugin/routine-repair.mjs",
    repairScript: "/plugin/session-authority-repair.mjs",
    healRun: () => ({ status: 2, stdout: JSON.stringify({ code: "RR-OUTSIDE-LIST", reason: "outside list" }), stderr: "" }),
    repairRun: () => { throw new Error("must not run drift repair for RR-OUTSIDE-LIST"); },
  });
  assert.equal(nonHealable("node", ["close-step.mjs"]).status, 2);

  // Timeout on chained session-authority-repair throws typed timeout error.
  const timedOut = lib.withBindingHeldHeal(() => sarHeld, {
    root: "/project",
    routineRepairScript: "/plugin/routine-repair.mjs",
    repairScript: "/plugin/session-authority-repair.mjs",
    timeoutMs: 5000,
    healRun: () => healIncomplete,
    repairRun: () => ({ status: null, stdout: "", stderr: "", error: Object.assign(new Error("ETIMEDOUT"), { code: "ETIMEDOUT" }) }),
  });
  assert.throws(() => timedOut("node", ["close-step.mjs"]), (error) => error.code === "ONESHOT-AUTHORITY-REPAIR-TIMEOUT");
});
