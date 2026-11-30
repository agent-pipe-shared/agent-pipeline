// SPDX-License-Identifier: SUL-1.0
// C70 slice I (criterion AC-264): the Source return keeps the Critic's verdict beside its record, and one collect function reads it back for every runner.
// The hook-path cases drive the real `issueCriticSourceReturn` against a hand-built claimed packet (the same on-disk shape `openAdmittedPackets` reads);
// the split case injects the merge entry because a lib module never imports from scripts/.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync as readdirSyncOf, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { PACKET_SCHEMA, SESSION_PACKET_BINDING_SCHEMA, bindingsFor, canonicalJson, recordBody, sha256 } from "./critic-packet-preflight-read.mjs";
import { issueCriticSourceReturn } from "./critic-source-return.mjs";

const lib = () => import("./critic-round.mjs");
const PACKET_ID = "5".repeat(32);
const SIDECAR = "critic-verdict-sidecar.json";
const verdict = (overrides = {}) => ({ findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "candidate evidence inspected", briefing_violations: [], pass: true, ...overrides });
const returnText = (value = verdict()) => `Report written.\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\n`;
const stop = (text) => ({ hook_event_name: "SubagentStop", session_id: "33333333-aaaa-bbbb-cccc-444444444444", agent_type: "critic", last_assistant_message: text, stop_hook_active: false, cwd: "/work" });

/** A repository with one admitted, claimed packet of runner codex: exactly the files the stop hook reads. */
function fixture(runner = "codex") {
  const root = mkdtempSync(join(tmpdir(), "critic-round-"));
  assert.equal(spawnSync("git", ["-C", root, "init", "-q", "-b", "main"]).status, 0);
  const controlRoot = join(root, ".git", "agent-pipeline", "critic-packets");
  mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
  chmodSync(join(root, ".git", "agent-pipeline"), 0o700);
  chmodSync(controlRoot, 0o700);
  const packetDir = join(controlRoot, PACKET_ID);
  mkdirSync(packetDir, { mode: 0o700 });
  const packet = { schema: PACKET_SCHEMA, packetId: PACKET_ID, diffPaths: [], governance: {}, route: { runner, adapter: "session-functional-equivalent" },
    request: { sessionBinding: { schema: SESSION_PACKET_BINDING_SCHEMA, sessionId: "session-round-1", preflightSha256: "a".repeat(64),
      assurance: "functional-equivalent-read-only; OS isolation not asserted", freshContext: true, historyInherited: false, mayDelegate: false } } };
  packet.bindings = bindingsFor(packet);
  const packetDigest = sha256(canonicalJson(packet));
  const put = (name, value) => writeFileSync(join(packetDir, name), canonicalJson(value), { mode: 0o600 });
  put("packet.json", packet);
  put("state.json", recordBody(packet, 2, "0".repeat(64), "claimed", {}, new Date().toISOString()));
  put("claim.json", { packetDigest, timestamp: new Date().toISOString() });
  put("session-admission.json", { packetId: PACKET_ID, packetDigest, sessionId: "session-round-1" });
  return { root, controlRoot, packetDir, put };
}
const cleanup = (fx) => rmSync(fx.root, { recursive: true, force: true });
const issue = (fx, value = verdict()) => issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stop(returnText(value)) });
const round = (overrides = {}) => ({ schema: "pipeline.critic-round.v1", packetId: PACKET_ID, requestPath: "scratch/session-critic-finalization-request.json",
  briefings: ["scratch/critic-briefing/f1/critic-briefing.md"], runner: "codex", createdAt: "2026-11-28T10:00:00.000Z", ...overrides });

test("C70-I the stop hook writes the Critic's verdict beside the record (mode 0600, exclusive) and its digest is the record's verdictSha256; the record body is unchanged", () => {
  const fx = fixture();
  try {
    assert.equal(issue(fx).status, "issued");
    const record = JSON.parse(readFileSync(join(fx.packetDir, "source-return.json"), "utf8"));
    assert.deepEqual(Object.keys(record).sort(), ["claimant", "expiresAtMs", "issuedAtMs", "issuer", "packetDigest", "packetId", "schema", "sessionId", "verdictSha256"], "the record key set stays closed");
    const sidecarPath = join(fx.packetDir, SIDECAR);
    assert.equal(existsSync(sidecarPath), true, "the sidecar exists beside the record");
    assert.equal(statSync(sidecarPath).mode & 0o777, 0o600);
    const kept = JSON.parse(readFileSync(sidecarPath, "utf8"));
    assert.deepEqual(kept, verdict());
    assert.equal(sha256(canonicalJson(kept)), record.verdictSha256, "the sidecar is the verdict whose digest the record binds");
    const before = readFileSync(sidecarPath, "utf8");
    assert.notEqual(issue(fx, verdict({ pass: false, findings: [] })).status, "issued", "a second stop issues nothing");
    assert.equal(readFileSync(sidecarPath, "utf8"), before, "a second stop never overwrites the sidecar");
  } finally { cleanup(fx); }
});

test("C70-I round state: one validated file per folder under scratch/critic-briefing; reads back what was written; refuses a malformed or foreign state", async () => {
  const { readRoundState, writeRoundState } = await lib();
  const fx = fixture();
  try {
    assert.equal(readRoundState(fx.root, "f1"), null, "no state yet");
    writeRoundState(fx.root, "f1", round());
    assert.deepEqual(readRoundState(fx.root, "f1"), round());
    assert.equal(existsSync(join(fx.root, "scratch", "critic-briefing", "f1", "round.json")), true);
    for (const bad of [{ packetId: "xyz" }, { schema: "other" }, { briefings: "x" }, { runner: "gemini" }, { requestPath: 3 }, { createdAt: "yesterday" }]) {
      assert.throws(() => writeRoundState(fx.root, "f2", round(bad)), (error) => error.code === "CRR-ROUND-INVALID", JSON.stringify(bad));
    }
    for (const folder of ["../x", "a/b", "", ".", "..", "x y"]) assert.throws(() => readRoundState(fx.root, folder), (error) => error.code === "CRR-FOLDER", folder);
    writeFileSync(join(fx.root, "scratch", "critic-briefing", "f1", "round.json"), "{not json");
    assert.throws(() => readRoundState(fx.root, "f1"), (error) => error.code === "CRR-ROUND-INVALID");
  } finally { cleanup(fx); }
});

test("C70-I collect (non-split): the kept verdict is read back and re-checked against the record digest; it is never caller-authored", async () => {
  const { collectRoundVerdict } = await lib();
  const fx = fixture();
  try {
    assert.equal(issue(fx).status, "issued");
    const collected = collectRoundVerdict({ root: fx.root, round: round() });
    assert.equal(collected.ok, true, JSON.stringify(collected));
    assert.deepEqual(collected.verdict, verdict());
    assert.equal(collected.callerAuthored, false);
    assert.equal(collected.origin, "source-return-sidecar");
    assert.equal(collected.verdictSha256, sha256(canonicalJson(verdict())));
  } finally { cleanup(fx); }
});

test("C70-I collect refuses a sidecar whose digest differs from the record, an unreadable one, a missing one, and a record of another packet", async () => {
  const { collectRoundVerdict } = await lib();
  const fx = fixture();
  try {
    assert.equal(issue(fx).status, "issued");
    const sidecarPath = join(fx.packetDir, SIDECAR);
    const original = readFileSync(sidecarPath, "utf8");
    writeFileSync(sidecarPath, canonicalJson(verdict({ pass: false, findings: [], deliberately_not_flagged: ["scope", "added by hand"] })));
    const tampered = collectRoundVerdict({ root: fx.root, round: round(), messageFile: "unused.txt" });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.code, "CRR-VERDICT-DIGEST-MISMATCH");
    assert.equal(tampered.verdict, undefined, "a refusal carries no verdict");
    writeFileSync(sidecarPath, "{not json");
    assert.equal(collectRoundVerdict({ root: fx.root, round: round() }).code, "CRR-SIDECAR-UNREADABLE");
    writeFileSync(sidecarPath, original);
    chmodSync(sidecarPath, 0o644);
    assert.equal(collectRoundVerdict({ root: fx.root, round: round() }).code, "CRR-SIDECAR-UNREADABLE", "a sidecar that is not private is not read");
    rmSync(sidecarPath);
    const missing = collectRoundVerdict({ root: fx.root, round: round(), messageFile: "unused.txt" });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, "CRR-SIDECAR-MISSING", "a record without its sidecar never falls back to a hand-fed verdict");
    writeFileSync(sidecarPath, original, { mode: 0o600 });
    const record = JSON.parse(readFileSync(join(fx.packetDir, "source-return.json"), "utf8"));
    fx.put("source-return.json", { ...record, packetId: "6".repeat(32) });
    assert.equal(collectRoundVerdict({ root: fx.root, round: round() }).code, "CRR-RECORD-PACKET-MISMATCH");
  } finally { cleanup(fx); }
});

test("C70-I collect (split): the packet-form merge is called with the packet id; its merged verdict or its typed refusal is passed on; without the merge entry it refuses", async () => {
  const { collectRoundVerdict } = await lib();
  const fx = fixture();
  try {
    const child = verdict({ trajectory_evidence: "scope: e1" });
    const childRecord = { schema: "pipeline.session-critic-source-return-split.v1", verdict: child, verdictSha256: sha256(canonicalJson(child)) };
    fx.put(`source-return-${"b".repeat(64)}.json`, childRecord);
    fx.put("session-admission.json", { packetId: PACKET_ID, packetDigest: "a".repeat(64), sessionId: "session-round-1", splitSha256: "d".repeat(64) });
    const calls = [];
    const merged = verdict({ deliberately_not_flagged: ["scope", "merged"] });
    const mergeFn = (argv) => { calls.push(argv); return { exitCode: 0, stderr: "", stdout: `${JSON.stringify({ schema: "pipeline.critic-split-merge-result.v1", status: "merged", verdict: merged, verdictSha256: "c".repeat(64), verdictPath: null })}\n` }; };
    const collected = collectRoundVerdict({ root: fx.root, round: round(), mergeFn });
    assert.equal(collected.ok, true, JSON.stringify(collected));
    assert.deepEqual(calls, [["--root", fx.root, "--packet", PACKET_ID]]);
    assert.deepEqual(collected.verdict, merged);
    assert.equal(collected.origin, "split-merge");
    assert.equal(collected.callerAuthored, false);
    const refused = collectRoundVerdict({ root: fx.root, round: round(), mergeFn: () => ({ exitCode: 1, stdout: "", stderr: `${JSON.stringify({ schema: "pipeline.critic-split-merge-result.v1", status: "rejected", code: "CSM-CHILD-MISSING", message: "entry e1 has no return" })}\n` }) });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "CSM-CHILD-MISSING");
    assert.match(refused.message, /entry e1/u);
    assert.equal(collectRoundVerdict({ root: fx.root, round: round(), mergeFn: () => ({ exitCode: 0, stdout: "not json", stderr: "" }) }).code, "CRR-MERGE-UNREADABLE");
    assert.equal(collectRoundVerdict({ root: fx.root, round: round() }).code, "CRR-MERGE-UNAVAILABLE");
    // a child return whose verdict does not match the digest it binds never reaches the merge
    fx.put(`source-return-${"b".repeat(64)}.json`, { ...childRecord, verdict: verdict({ pass: false, findings: [] }) });
    calls.length = 0;
    assert.equal(collectRoundVerdict({ root: fx.root, round: round(), mergeFn }).code, "CRR-VERDICT-DIGEST-MISMATCH");
    assert.deepEqual(calls, []);
  } finally { cleanup(fx); }
});

test("C70-I collect: a split packet that holds no return yet reaches the merge's own refusal, never a hand-fed single verdict, even with a message file", async () => {
  const { collectRoundVerdict } = await lib();
  const fx = fixture();
  try {
    fx.put("session-admission.json", { packetId: PACKET_ID, packetDigest: "a".repeat(64), sessionId: "session-round-1", splitSha256: "d".repeat(64) });
    mkdirSync(join(fx.root, "scratch"), { recursive: true });
    writeFileSync(join(fx.root, "scratch", "critic-message.txt"), returnText());
    const refusedByMerge = () => ({ exitCode: 1, stdout: "", stderr: `${JSON.stringify({ status: "rejected", code: "CSM-PACKET-NO-RECORDS", message: "packet holds no Critic Source return" })}\n` });
    const collected = collectRoundVerdict({ root: fx.root, round: round(), messageFile: "scratch/critic-message.txt", mergeFn: refusedByMerge });
    assert.equal(collected.ok, false);
    assert.equal(collected.code, "CSM-PACKET-NO-RECORDS");
  } finally { cleanup(fx); }
});

test("C70-I collect (no record, the Codex default route): refused without a saved message; with one the verdict is parsed by the shared extractor and labelled caller-authored", async () => {
  const { collectRoundVerdict } = await lib();
  const fx = fixture();
  try {
    assert.equal(collectRoundVerdict({ root: fx.root, round: round() }).code, "CRR-NO-RECORD");
    mkdirSync(join(fx.root, "scratch"), { recursive: true });
    writeFileSync(join(fx.root, "scratch", "critic-message.txt"), returnText());
    const collected = collectRoundVerdict({ root: fx.root, round: round(), messageFile: "scratch/critic-message.txt" });
    assert.equal(collected.ok, true, JSON.stringify(collected));
    assert.deepEqual(collected.verdict, verdict());
    assert.equal(collected.callerAuthored, true);
    assert.equal(collected.origin, "message-file");
    assert.equal(collected.verdictSha256, sha256(canonicalJson(verdict())));
    writeFileSync(join(fx.root, "scratch", "no-verdict.txt"), "The review is finished, no machine-readable verdict.");
    assert.equal(collectRoundVerdict({ root: fx.root, round: round(), messageFile: "scratch/no-verdict.txt" }).code, "CRR-MESSAGE-NO-VERDICT");
    assert.equal(collectRoundVerdict({ root: fx.root, round: round(), messageFile: "scratch/absent.txt" }).code, "CRR-MESSAGE-UNREADABLE");
    assert.equal(collectRoundVerdict({ root: fx.root, round: round(), messageFile: "../outside.txt" }).code, "CRR-MESSAGE-UNREADABLE", "a message file outside the repository is not read");
  } finally { cleanup(fx); }
});

test("C70-I admitOutcome: SCF-RANGE-ALREADY-ADMITTED for the round's own packet is already-admitted with the finalize step; every other outcome is unchanged", async () => {
  const { admitOutcome } = await lib();
  const own = { code: "SCF-RANGE-ALREADY-ADMITTED", message: `packet ${PACKET_ID} already reviewed this exact range; one full round per range: continue that packet` };
  assert.deepEqual(admitOutcome(own, round()), { status: "already-admitted", packetId: PACKET_ID, next: { step: "finalize", requestPath: round().requestPath } });
  const foreign = { code: "SCF-RANGE-ALREADY-ADMITTED", message: `packet ${"7".repeat(32)} already reviewed this exact range; one full round per range: continue that packet` };
  assert.deepEqual(admitOutcome(foreign, round()), { status: "refused", code: "SCF-RANGE-ALREADY-ADMITTED", message: foreign.message }, "another packet's range is not this round");
  const released = { code: "SCF-RANGE-ALREADY-ADMITTED", message: `packet ${PACKET_ID} (released) already reviewed this exact range; one full round per range: request the next round` };
  assert.equal(admitOutcome(released, round()).status, "refused", "a released round is not continued");
  assert.equal(admitOutcome("SCF-RANGE-ALREADY-ADMITTED", round()).status, "refused", "a bare code names no packet");
  assert.deepEqual(admitOutcome({ code: "SCF-OTHER", message: "x" }, round()), { status: "refused", code: "SCF-OTHER", message: "x" });
  assert.deepEqual(admitOutcome("SCF-OTHER", round()), { status: "refused", code: "SCF-OTHER", message: "" });
});

// C72 W2-K1 (B17, AC-264): the runner-captured hand-back of the Critic's own stop is the one recovery input.
const claudeStop = (text, agentId = "agent-critic-1") => ({ ...stop(text), agent_id: agentId });
const capture = (fx, { text = returnText(), nowMs = Date.now(), agentId = "agent-critic-1" } = {}) => import("./critic-round.mjs")
  .then(({ captureCriticReturn }) => captureCriticReturn({ commonDir: join(fx.root, ".git"), runner: "claude", input: claudeStop(text, agentId), text, nowMs }));

test("C72-K1 CRR-NO-RECORD on Claude prints the generated resume route and the recovery close, never the message file the runner refuses", async () => {
  const { collectRoundVerdict } = await lib();
  const fx = fixture("claude");
  try {
    const refused = collectRoundVerdict({ root: fx.root, round: round({ runner: "claude" }) });
    assert.equal(refused.code, "CRR-NO-RECORD");
    assert.match(refused.message, /dispatch-budget-grant\.mjs/u, "the grant that generates the resume text");
    assert.match(refused.message, /Grant digest .* is recorded as a repair resume/u, "the shape of the generated resume text");
    assert.match(refused.message, /critic-round close/u, "the recovery mode of the close");
    assert.match(refused.message, /last resort/u);
    assert.doesNotMatch(refused.message, /message file/u, "no route the runner refuses");
    const codex = collectRoundVerdict({ root: fx.root, round: round({ runner: "codex" }) });
    assert.match(codex.message, /message file/u, "the Codex route keeps its message file");
  } finally { cleanup(fx); }
});

test("C72-K1 the captured hand-back is replayed through the Source-return issuer: the record is source-issued, never caller-authored", async () => {
  const { collectRoundVerdict, salvageCapturedReturn } = await lib();
  assert.equal(typeof salvageCapturedReturn, "function");
  const fx = fixture("claude");
  try {
    assert.equal((await capture(fx)).status, "captured");
    assert.equal(collectRoundVerdict({ root: fx.root, round: round({ runner: "claude" }) }).code, "CRR-NO-RECORD", "no record before the replay");
    const salvaged = salvageCapturedReturn({ root: fx.root, round: round({ runner: "claude" }) });
    assert.equal(salvaged.ok, true, JSON.stringify(salvaged));
    assert.equal(salvaged.replayed, 1);
    const collected = collectRoundVerdict({ root: fx.root, round: round({ runner: "claude" }) });
    assert.equal(collected.ok, true, JSON.stringify(collected));
    assert.deepEqual(collected.verdict, verdict());
    assert.equal(collected.callerAuthored, false);
    assert.equal(collected.origin, "source-return-sidecar");
    assert.equal(salvageCapturedReturn({ root: fx.root, round: round({ runner: "claude" }) }).replayed, 0, "a second salvage replays nothing");
  } finally { cleanup(fx); }
});

test("C72-K1 no hand-written file is recovery input: a planted verdict.json, a saved message, a tampered or foreign capture are all refused, and no capture means a new dispatch as last resort", async () => {
  const { collectRoundVerdict, salvageCapturedReturn } = await lib();
  const fx = fixture("claude");
  try {
    mkdirSync(join(fx.root, "scratch", "critic-briefing", "f1"), { recursive: true });
    writeFileSync(join(fx.root, "scratch", "critic-briefing", "f1", "verdict.json"), JSON.stringify(verdict()));
    writeFileSync(join(fx.root, "scratch", "critic-message.txt"), returnText());
    assert.equal(typeof salvageCapturedReturn, "function");
    const none = salvageCapturedReturn({ root: fx.root, round: round({ runner: "claude" }) });
    assert.equal(none.ok, false);
    assert.equal(none.code, "CRR-NO-CAPTURE");
    assert.match(none.message, /new dispatch is the last resort/u);
    assert.equal((await capture(fx)).status, "captured");
    const file = readdirSyncOf(fx.packetDir).find((name) => name.startsWith("critic-return-capture-"));
    const original = readFileSync(join(fx.packetDir, file), "utf8");
    writeFileSync(join(fx.packetDir, file), original.replace("consistent", "inconsistent"), { mode: 0o600 });
    assert.equal(salvageCapturedReturn({ root: fx.root, round: round({ runner: "claude" }) }).replayed, 0, "a capture whose text digest differs is not replayed");
    writeFileSync(join(fx.packetDir, file), original);
    chmodSync(join(fx.packetDir, file), 0o644);
    assert.equal(salvageCapturedReturn({ root: fx.root, round: round({ runner: "claude" }) }).replayed, 0, "a capture that is not private is not replayed");
  } finally { cleanup(fx); }
});
