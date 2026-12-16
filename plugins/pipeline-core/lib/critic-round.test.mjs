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

// C73 G8 (B17 rest, AC-264): every refusal of the no-Source-return family prints the ONE exact command that resumes the round, built from the round state it read; each journey runs the printed command once.
const PRINTED = /node (\S+prepare-dispatch\.mjs critic-round close --root \S+ --folder [^;\s]+)/u;
const printed = (message) => PRINTED.exec(message)?.[1]?.split(" ") ?? null;
const runPrinted = (fx, tokens) => spawnSync(process.execPath, tokens, { encoding: "utf8", cwd: fx.root });
const withRoundState = async (fx, runner) => { const { writeRoundState } = await lib(); writeRoundState(fx.root, "f1", round({ runner })); };

test("C73-G8 (1) CRR-NO-RECORD names the exact close command of the round state it read, the grant line with its project root, and no command when no round state names the packet", async () => {
  const { collectRoundVerdict } = await lib();
  const fx = fixture("claude");
  try {
    const bare = collectRoundVerdict({ root: fx.root, round: round({ runner: "claude" }) });
    assert.doesNotMatch(bare.message, /prepare-dispatch\.mjs/u, "no round state, no guessed folder");
    assert.match(bare.message, /no round state/u, "it says why no exact command is printed");
    await withRoundState(fx, "claude");
    const refused = collectRoundVerdict({ root: fx.root, round: round({ runner: "claude" }) });
    const tokens = printed(refused.message);
    assert.notEqual(tokens, null, refused.message);
    assert.deepEqual(tokens.slice(1), ["critic-round", "close", "--root", fx.root, "--folder", "f1"]);
    assert.match(refused.message, /dispatch-budget-grant\.mjs[^"]*" --agent-id <agent id of that Critic> .* --root "/u, "the grant line names the project root");
    await withRoundState(fx, "codex");
    const codex = collectRoundVerdict({ root: fx.root, round: round({ runner: "codex" }) });
    assert.match(codex.message, /prepare-dispatch\.mjs critic-round close --root \S+ --folder f1 --message-file <the Critic's saved final message>/u);
  } finally { cleanup(fx); }
});

test("C73-G8 (2) journey CRR-NO-RECORD: the printed close command, run once, replays the captured final message and the packet holds its Source return", async () => {
  const { collectRoundVerdict } = await lib();
  const fx = fixture("claude");
  try {
    await withRoundState(fx, "claude");
    assert.equal((await capture(fx)).status, "captured");
    const refused = collectRoundVerdict({ root: fx.root, round: round({ runner: "claude" }) });
    assert.equal(refused.code, "CRR-NO-RECORD");
    assert.equal(existsSync(join(fx.packetDir, "source-return.json")), false);
    const tokens = printed(refused.message);
    assert.notEqual(tokens, null, refused.message);
    const closed = runPrinted(fx, tokens);
    assert.equal(existsSync(join(fx.packetDir, "source-return.json")), true, `${closed.stdout}${closed.stderr}`);
    assert.doesNotMatch(`${closed.stdout}${closed.stderr}`, /CRR-NO-RECORD/u, "the next state is past the collect refusal");
  } finally { cleanup(fx); }
});

test("C73-G8 (3) journey CSM-PACKET-NO-RECORDS: the merge refusal prints the same exact close command; running it replays the captured child return and the merge then waits for the other entry", async () => {
  const { runCriticSplitMergeCli } = await import("../scripts/critic-split-merge.mjs");
  const { CRITIC_SPLIT_SCHEMA, criticSplitDigest } = await import("./critic-split.mjs");
  const entry = (id) => ({ id, moduleId: id, paths: [`src/${id}/m.mjs`], scopeMarker: `scope:${id}`, reviewerInput: {}, batchScopeLine: `part ${id}` });
  const split = { schema: CRITIC_SPLIT_SCHEMA, base: "a".repeat(40), candidate: "a".repeat(40), maxChangedFiles: 10, changedFileCount: 2, plan: { status: "none", path: null }, entries: [entry("api"), entry("core")] };
  const fx = fixture("claude");
  try {
    fx.put("split.json", split);
    fx.put("session-admission.json", { packetId: PACKET_ID, packetDigest: JSON.parse(readFileSync(join(fx.packetDir, "claim.json"), "utf8")).packetDigest, sessionId: "session-round-1", splitSha256: criticSplitDigest(split) });
    await withRoundState(fx, "claude");
    const merge = () => runCriticSplitMergeCli(["--root", fx.root, "--packet", PACKET_ID]);
    const refused = JSON.parse(merge().stderr);
    assert.equal(refused.code, "CSM-PACKET-NO-RECORDS");
    const tokens = printed(refused.message);
    assert.notEqual(tokens, null, refused.message);
    assert.deepEqual(tokens.slice(1), ["critic-round", "close", "--root", fx.root, "--folder", "f1"]);
    assert.match(refused.message, /identical critic-round close command again/u, "the earlier wording stays");
    const text = returnText(verdict({ trajectory_evidence: "scope:api candidate evidence inspected" }));
    assert.equal((await capture(fx, { text })).status, "captured");
    const closed = runPrinted(fx, tokens);
    assert.match(`${closed.stdout}${closed.stderr}`, /CSM-CHILD-PENDING/u, "the close reaches the merge's own next refusal");
    assert.ok(`${closed.stdout}${closed.stderr}`.includes(`exactly node ${tokens.join(" ")} again`), "the close refusal repeats the exact command as its repair");
    assert.equal(readdirSyncOf(fx.packetDir).filter((name) => /^source-return-[a-f0-9]{64}\.json$/u.test(name)).length, 1, "the child return of entry api is recorded");
    const next = merge();
    assert.deepEqual([next.exitCode, JSON.parse(next.stdout).code], [3, "CSM-CHILD-PENDING"], `${next.stdout}${next.stderr}`);
  } finally { cleanup(fx); }
});

test("C73-G8 (5) journey C41: the cross-cutting entry gets its own Source return through the real issuer, and its finding that cites only a path of another part merges into a failing round", async () => {
  const { runCriticSplitMergeCli } = await import("../scripts/critic-split-merge.mjs");
  const { CRITIC_SPLIT_SCHEMA, criticSplitDigest } = await import("./critic-split.mjs");
  const { salvageCapturedReturn } = await lib();
  const entry = (id, paths) => ({ id, moduleId: id === "seams" ? null : id, paths, scopeMarker: `scope:${id}`, reviewerInput: {}, batchScopeLine: `part ${id}` });
  const split = { schema: CRITIC_SPLIT_SCHEMA, base: "a".repeat(40), candidate: "a".repeat(40), maxChangedFiles: 10, changedFileCount: 2, plan: { status: "none", path: null },
    entries: [entry("api", ["src/api/m.mjs"]), entry("core", ["src/core/m.mjs"]), entry("seams", ["src/api/m.mjs"])] };
  const fx = fixture("claude");
  try {
    fx.put("split.json", split);
    fx.put("session-admission.json", { packetId: PACKET_ID, packetDigest: JSON.parse(readFileSync(join(fx.packetDir, "claim.json"), "utf8")).packetDigest, sessionId: "session-round-1", splitSha256: criticSplitDigest(split) });
    const finding = { gap: "g", risk: "r", severity: "major", evidence: "src/core/m.mjs:3 reads state the api part writes late", spec_ref: "AC-1" };
    for (const [id, over] of [["api", {}], ["core", {}], ["seams", { pass: false, findings: [finding] }]]) {
      assert.equal((await capture(fx, { text: returnText(verdict({ trajectory_evidence: `scope:${id} candidate evidence inspected`, ...over })), agentId: `agent-${id}` })).status, "captured", id);
    }
    assert.equal(salvageCapturedReturn({ root: fx.root, round: round({ runner: "claude" }) }).replayed, 3, "one Source return per entry, the cross-cutting entry included");
    const merged = runCriticSplitMergeCli(["--root", fx.root, "--packet", PACKET_ID]);
    assert.equal(merged.exitCode, 0, `${merged.stdout}${merged.stderr}`);
    const body = JSON.parse(merged.stdout);
    assert.deepEqual([body.status, body.verdict.pass, body.verdict.findings.length], ["merged", false, 1]);
  } finally { cleanup(fx); }
});

test("C73-G8 (4) the budget refusal of a message to a Critic with no recorded grant prints the exact grant line when the hook hands it over, and the prose route only without it", async () => {
  const { criticResumeRefusalText } = await import("./dispatch-budget-notice.mjs");
  const line = 'node "/p/scripts/dispatch-budget-grant.mjs" --agent-id ae4b9c --extra 40 --reason "finish the remaining scope of the continuation card" --root "/r"';
  const exact = criticResumeRefusalText({ agentId: "ae4b9c", expected: null, grantLine: line });
  assert.ok(exact.includes(`run exactly: ${line}`), exact);
  assert.doesNotMatch(exact, /the grant line of its checkpoint notice/u, "no prose route beside the exact line");
  assert.match(exact, /do not resume it: an aborted Critic left no verdict/u, "the other-cause route is unchanged");
  assert.match(criticResumeRefusalText({ agentId: "ae4b9c", expected: null }), /the grant line of its checkpoint notice/u, "without a line the earlier text stays");
});

// ---- C73 G12b (AC-264 closest): two prepares of one round folder at once never read a torn state and never both own it ----------------------------------------------------------------
test("C73-G12b writeRoundState replaces the state atomically: the bytes go to a temp file and are renamed onto round.json, so a reader never sees a half-written file", async () => {
  const { readRoundState, writeRoundState } = await lib();
  const fx = fixture();
  const fsMod = await import("node:fs");
  try {
    const calls = [];
    const spy = { ...fsMod, writeFileSync: (path, ...rest) => { calls.push(["write", String(path)]); return fsMod.writeFileSync(path, ...rest); }, renameSync: (from, to) => { calls.push(["rename", String(from), String(to)]); return fsMod.renameSync(from, to); } };
    writeRoundState(fx.root, "f1", round(), { fs: spy });
    const target = join(fx.root, "scratch", "critic-briefing", "f1", "round.json");
    assert.ok(calls.every(([kind, path]) => kind !== "write" || path !== target), `no direct write onto round.json: ${JSON.stringify(calls)}`);
    assert.ok(calls.some(([kind, , to]) => kind === "rename" && to === target), `a rename onto round.json: ${JSON.stringify(calls)}`);
    assert.deepEqual(readRoundState(fx.root, "f1"), round());
    assert.deepEqual(readdirSyncOf(join(fx.root, "scratch", "critic-briefing", "f1")), ["round.json"], "no temp file is left behind");
  } finally { cleanup(fx); }
});

test("C73-G12b the round lock: a second holder of the same folder waits its bounded time and is refused with CRR-ROUND-BUSY naming the running one; another folder is not blocked; a stale lock is taken over", async () => {
  const mod = await lib();
  assert.equal(typeof mod.acquireRoundLock, "function", "acquireRoundLock is exported");
  const fx = fixture();
  try {
    const first = mod.acquireRoundLock({ root: fx.root, folder: "f1", holder: "prepare label-a", waitMs: 0 });
    assert.throws(() => mod.acquireRoundLock({ root: fx.root, folder: "f1", holder: "prepare label-b", waitMs: 150 }),
      (error) => error.code === "CRR-ROUND-BUSY" && /prepare label-a/u.test(error.message) && new RegExp(`pid ${process.pid}\\b`, "u").test(error.message) && /waited/u.test(error.message) && /repair:/u.test(error.message));
    const other = mod.acquireRoundLock({ root: fx.root, folder: "f2", holder: "prepare label-c", waitMs: 0 });
    other.release();
    first.release();
    mod.acquireRoundLock({ root: fx.root, folder: "f1", holder: "prepare label-b", waitMs: 0 }).release();
    // a live holder is never evicted, however old its lock is
    const old = mod.acquireRoundLock({ root: fx.root, folder: "f3", holder: "old but alive", waitMs: 0, now: () => Date.now() - 10 * 60_000 });
    assert.throws(() => mod.acquireRoundLock({ root: fx.root, folder: "f3", holder: "fresh", waitMs: 0, staleMs: 60_000 }), (error) => error.code === "CRR-ROUND-BUSY" && /old but alive/u.test(error.message));
    old.release();
    // the lock of a process that is gone is taken over
    const gone = spawnSync(process.execPath, ["-e", "0"]);
    assert.equal(gone.status, 0);
    const lockFile = join(fx.root, "scratch", "critic-briefing", "f4", "round.lock");
    mkdirSync(join(fx.root, "scratch", "critic-briefing", "f4"), { recursive: true });
    writeFileSync(lockFile, JSON.stringify({ pid: gone.pid, holder: "dead", since: Date.now() }));
    const taken = mod.acquireRoundLock({ root: fx.root, folder: "f4", holder: "fresh", waitMs: 0 });
    assert.match(readFileSync(lockFile, "utf8"), /"holder":"fresh"/u);
    taken.release();
    assert.equal(existsSync(lockFile), false, "release removes the lock");
    assert.deepEqual(readdirSyncOf(join(fx.root, "scratch", "critic-briefing", "f4")), [], "no claimed copy is left behind");
  } finally { cleanup(fx); }
});

test("C73-G12b a prepare while another prepare of the repository runs is refused CRR-ROUND-BUSY naming it and writes nothing; a close whose shared request another round replaced is refused CRR-REQUEST-REPLACED", async () => {
  const mod = await lib();
  const { prepareCriticRound } = await import("../scripts/critic-round-cli.mjs");
  const fx = fixture();
  try {
    const OTHER = "6".repeat(32);
    mkdirSync(join(fx.root, "scratch"), { recursive: true });
    writeFileSync(join(fx.root, "scratch", "req.json"), JSON.stringify({ packetId: OTHER }));
    const host = { usageRepair: () => "usage", stopped: (_verb, step, info) => ({ status: "stopped", step, code: info.code, reason: info.reason }),
      prepareCriticDispatch: () => ({ status: "ready", candidate: "c", next: { requestPath: "scratch/req.json", briefings: [{ path: "scratch/critic-briefing/f9/briefing.md", entryId: "e1" }] } }) };
    const options = { root: fx.root, modelId: "claude-sonnet-5-5", effort: "high", routeId: "r", adapter: "a", provider: "p", sessionLabel: "label-b" };
    const deps = { env: { CLAUDECODE: "1" }, roundLockWaitMs: 120 };
    const held = mod.acquireRoundLock({ root: fx.root, folder: "prepare-lock", holder: "critic-round prepare --session-label label-a", waitMs: 0 });
    const busy = prepareCriticRound(options, deps, host);
    assert.equal(busy.code, "CRR-ROUND-BUSY");
    assert.match(busy.reason, /label-a/u);
    assert.equal(existsSync(join(fx.root, "scratch", "critic-briefing", "f9")), false, "the refused prepare wrote nothing");
    held.release();
    // the close of a round whose shared request was replaced by a later prepare of another round is refused, not finalized against the other round
    const { closeCriticRound } = await import("../scripts/critic-round-cli.mjs");
    mod.writeRoundState(fx.root, "f9", round({ packetId: PACKET_ID, requestPath: "scratch/req.json" }));
    const replaced = closeCriticRound({ root: fx.root, folder: "f9" }, { recordedOutcome: () => null }, host);
    assert.equal(replaced.code, "CRR-REQUEST-REPLACED");
    assert.match(replaced.reason, new RegExp(OTHER, "u"));
    writeFileSync(join(fx.root, "scratch", "req.json"), JSON.stringify({ packetId: PACKET_ID }));
    assert.notEqual(closeCriticRound({ root: fx.root, folder: "f9" }, { recordedOutcome: () => null }, host).code, "CRR-REQUEST-REPLACED", "the request of the round itself passes this check");
    mod.acquireRoundLock({ root: fx.root, folder: "prepare-lock", holder: "again", waitMs: 0 }).release();
  } finally { cleanup(fx); }
});

test("C73-G12b two processes writing and reading one round state at once: no reader ever meets a torn state", async () => {
  const fx = fixture();
  try {
    const script = join(fx.root, "hammer.mjs");
    const libUrl = new URL("./critic-round.mjs", import.meta.url).href;
    writeFileSync(script, `import { readRoundState, writeRoundState } from ${JSON.stringify(libUrl)};
const [root, mode] = process.argv.slice(2); const end = Date.now() + 1500; let bad = 0, reads = 0;
const state = { schema: "pipeline.critic-round.v1", packetId: "${PACKET_ID}", requestPath: "scratch/r.json", briefings: Array.from({ length: 400 }, (_, i) => "scratch/critic-briefing/f1/briefing-" + i + ".md"), runner: "codex", createdAt: "2026-11-28T10:00:00.000Z" };
while (Date.now() < end) { if (mode === "write") writeRoundState(root, "f1", state); else { try { readRoundState(root, "f1"); reads++; } catch { bad++; } } }
console.log(JSON.stringify({ mode, bad, reads }));
`);
    const { writeRoundState } = await lib();
    writeRoundState(fx.root, "f1", round());
    const { spawn } = await import("node:child_process");
    const start = (mode) => new Promise((resolve) => { let out = ""; const child = spawn(process.execPath, [script, fx.root, mode], { stdio: ["ignore", "pipe", "inherit"] }); child.stdout.on("data", (d) => { out += d; }); child.on("close", () => resolve(JSON.parse(out))); });
    const results = await Promise.all([start("write"), start("read"), start("read"), start("write")]);
    assert.deepEqual(results.filter((r) => r.mode === "read").map((r) => r.bad), [0, 0], JSON.stringify(results));
  } finally { cleanup(fx); }
});

// ---- C73 FE1 (AC-264 closest): the repository-wide prepare lock narrows to the round's own folder; the shared admit request window keeps the repository-wide lock; the round.json rename survives a transient EPERM ----
const HEX_A = "a".repeat(40), HEX_B = "b".repeat(40), HEX_C = "c".repeat(40);
const prepareFixture = (fx) => {
  const options = (base, candidate) => ({ root: fx.root, spec: "docs/x.md", base, candidate, modelId: "claude-sonnet-5-5", effort: "high", routeId: "r", adapter: "a", provider: "p", sessionLabel: "label" });
  // The preflight of the mock runs `during()` first (the slow, folder-private part), then reaches the point just before the shared admit request is written (the packet-id hook), then stops.
  const host = (during, reached) => ({ usageRepair: () => "usage", stopped: (_verb, step, info) => ({ status: "stopped", step, code: info.code, reason: info.reason }),
    prepareCriticDispatch: (_options, deps) => { during?.(); deps.reusePacketId("scratch/critic-briefing/x"); reached?.(); return { status: "stopped", stop: { code: "FE1-STOP" } }; } });
  return { options, host };
};

test("C73-FE1 two prepares of DIFFERENT round folders do not wait on each other while the first is still in its preflight; two prepares of the SAME folder still serialize", async () => {
  const { prepareCriticRound } = await import("../scripts/critic-round-cli.mjs");
  const fx = fixture();
  try {
    const { options, host } = prepareFixture(fx);
    const deps = { env: { CLAUDECODE: "1" }, roundLockWaitMs: 150 };
    // A (folder A-B) is in its preflight; B (folder A-C) runs completely meanwhile: not refused, it reaches its own shared-window point.
    let other = null;
    const outer = prepareCriticRound(options(HEX_A, HEX_B), deps, host(() => { other = prepareCriticRound(options(HEX_A, HEX_C), deps, host()); }));
    assert.equal(other.code ?? other.stop?.code, "FE1-STOP", `a prepare of another folder is not refused while the first runs its preflight: ${JSON.stringify(other)}`);
    assert.equal(outer.stop?.code, "FE1-STOP");
    // the SAME folder at the same time is refused, naming the running prepare
    let same = null;
    prepareCriticRound(options(HEX_A, HEX_B), deps, host(() => { same = prepareCriticRound(options(HEX_A, HEX_B), deps, host()); }));
    assert.equal(same.code, "CRR-ROUND-BUSY", JSON.stringify(same));
    assert.match(same.reason, /label/u);
    assert.deepEqual(readdirSyncOf(join(fx.root, "scratch", "critic-briefing")).filter((name) => existsSync(join(fx.root, "scratch", "critic-briefing", name, "round.lock"))), [], "every lock is released");
  } finally { cleanup(fx); }
});

test("C73-FE1 the repository-wide lock stays around the write of the shared admit request: a second prepare of another folder that reaches that point while the first holds it is refused CRR-ROUND-BUSY", async () => {
  const { prepareCriticRound } = await import("../scripts/critic-round-cli.mjs");
  const fx = fixture();
  try {
    const { options, host } = prepareFixture(fx);
    const deps = { env: { CLAUDECODE: "1" }, roundLockWaitMs: 150 };
    let other = null;
    prepareCriticRound(options(HEX_A, HEX_B), deps, host(undefined, () => { other = prepareCriticRound(options(HEX_A, HEX_C), deps, host()); }));
    assert.equal(other.code, "CRR-ROUND-BUSY", JSON.stringify(other));
    assert.match(other.reason, /label/u);
    // released after the first prepare: the next one passes
    assert.equal(prepareCriticRound(options(HEX_A, HEX_C), deps, host()).stop?.code, "FE1-STOP");
  } finally { cleanup(fx); }
});

test("C73-FE1 writeRoundState retries ONE transient EPERM on the rename onto round.json (the shared retry of the registry), and still fails on a code that is not transient", async () => {
  const { readRoundState, writeRoundState } = await lib();
  const { setSessionAuthorityRegistryTestSeam } = await import("./session-authority-registry-part-1.mjs");
  const { renameSync } = await import("node:fs");
  const fx = fixture();
  try {
    let calls = 0;
    setSessionAuthorityRegistryTestSeam({ rename: (from, to) => { calls += 1; if (calls === 1) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" }); return renameSync(from, to); } });
    writeRoundState(fx.root, "f1", round());
    assert.equal(calls, 2, "one failed and one successful rename");
    assert.deepEqual(readRoundState(fx.root, "f1"), round());
    assert.deepEqual(readdirSyncOf(join(fx.root, "scratch", "critic-briefing", "f1")), ["round.json"], "no temp file is left behind");
    setSessionAuthorityRegistryTestSeam({ rename: () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); } });
    assert.throws(() => writeRoundState(fx.root, "f2", round()), (error) => error.code === "ENOENT");
    assert.deepEqual(readdirSyncOf(join(fx.root, "scratch", "critic-briefing", "f2")), [], "the temp file of a failed rename is removed");
  } finally { setSessionAuthorityRegistryTestSeam(undefined); cleanup(fx); }
});

test("GF16-12 critic-round prepare --auto derives task-id, verify evidence, and delta input shape from active feature package; --help and PREP-ARGUMENT include copyable usage example", async () => {
  const mod = await lib();
  assert.equal(typeof mod.deriveAutoRoundInputs, "function", "deriveAutoRoundInputs helper must be exported from lib/critic-round.mjs");
  const fx = fixture("claude");
  try {
    mkdirSync(join(fx.root, ".claude"), { recursive: true });
    mkdirSync(join(fx.root, "specs", "feat-auto", "evidence"), { recursive: true });
    writeFileSync(join(fx.root, "specs", "feat-auto", "spec.md"), "# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN auto runs, THE SYSTEM SHALL derive inputs. | tests/a.test.mjs |\n");
    writeFileSync(join(fx.root, "specs", "feat-auto", "prd.md"), "# PRD\n\n```pipeline-architecture-design\n" + JSON.stringify({
      schema: "pipeline.architecture-design.v1",
      repositoryKind: "greenfield",
      disposition: { decision: "approved-scoped", scope: ["src/"], rationale: "single slice" },
      modules: [{ id: "core", responsibility: "core logic", nonResponsibilities: [], ownedPaths: ["src/**"], publicContracts: [], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/a.test.mjs"], adrReferences: [] }],
      implementationSurface: ["src/a.mjs"],
      fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "default", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { rejectTrivialFacades: true } },
    }) + "\n```\n");
    mkdirSync(join(fx.root, "src"), { recursive: true });
    writeFileSync(join(fx.root, "src", "a.mjs"), "export const a = 1;\n");
    const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "base").status, 0);
    const base = git("rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(fx.root, "src", "a.mjs"), "export const a = 2;\n");
    assert.equal(git("add", "src/a.mjs").status, 0);
    assert.equal(git("commit", "-m", "candidate").status, 0);
    const candidate = git("rev-parse", "HEAD").stdout.trim();
    const evRel = "specs/feat-auto/evidence/verify-crit.json";
    writeFileSync(join(fx.root, evRel), JSON.stringify({ schema: "pipeline.verify-evidence.v0", mode: "critic", candidate: { commit: candidate } }));
    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "feat-auto", planPath: "specs/feat-auto/prd.md" },
      planSubmission: { featureId: "feat-auto", specPath: "specs/feat-auto/spec.md", planPath: "specs/feat-auto/prd.md" },
    }));
    writeFileSync(join(fx.root, "specs", "feat-auto", "lifecycle.json"), JSON.stringify({
      featureId: "feat-auto",
      artifacts: [{ class: "candidate-evidence", path: "specs/feat-auto/evidence/r1-lineage.json" }],
    }));
    writeFileSync(join(fx.root, "specs", "feat-auto", "evidence", "r1-lineage.json"), JSON.stringify({
      course: { reviewRound: 1 }, candidateCommit: base,
    }));
    const derived = mod.deriveAutoRoundInputs({
      root: fx.root,
      runner: "claude",
      options: { root: fx.root, auto: true, delta: true },
    });
    assert.equal(derived.spec, "specs/feat-auto/spec.md");
    assert.equal(derived.base, base);
    assert.equal(derived.candidate, candidate);
    assert.match(derived.taskId, /^feat-auto-/u);
    assert.ok(derived.evidence.includes(evRel), `expected verify evidence ${evRel}, got ${JSON.stringify(derived.evidence)}`);
    assert.equal(derived.routeId, "session-critic");
    assert.equal(derived.adapter, "session-functional-equivalent");
    assert.equal(derived.provider, "anthropic");
    // PO Decision 1A: Claude R2+ delta rounds default to effort "medium" (R1 full review keeps "high").
    assert.equal(derived.effort, "medium");
    assert.ok(typeof derived.deltaInput === "string" && derived.deltaInput.startsWith("scratch/"), "derived deltaInput path");
    const deltaDoc = JSON.parse(readFileSync(join(fx.root, derived.deltaInput), "utf8"));
    assert.equal(deltaDoc.coordinatorImpactConfirmed, true);
    assert.equal(deltaDoc.impactAmbiguous, false);
    assert.deepEqual(deltaDoc.pathInvariantMap["src/a.mjs"], ["core"]);

    const { runCriticRoundCli, prepareCriticRound, CRITIC_ROUND_HELP } = await import("../scripts/critic-round-cli.mjs");
    assert.match(CRITIC_ROUND_HELP, /--auto/u);
    assert.match(CRITIC_ROUND_HELP, /Example.*:\s+node <plugin-root>\/scripts\/critic-round-cli\.mjs prepare/u);
    const bad = runCriticRoundCli(["prepare", "--root", fx.root], { env: { CLAUDECODE: "1" } });
    assert.equal(bad.exitCode, 2);
    assert.equal(bad.result.stop.code, "PREP-ARGUMENT");
    assert.match(bad.result.stop.repair, /Example:.*critic-round-cli\.mjs prepare --root .*--auto/u);
    // Also verify prepareCriticRound({ auto: true }) passes auto-derived taskId/evidence/route into request without SCF-REQUEST-PLACEHOLDER
    const autoHost = {
      usageRepair: () => "usage",
      stopped: (verb, step, info) => ({ status: "stopped", verb, step, stop: info }),
      outcome: (verb, status, extra = {}) => ({ verb, status, ...extra }),
      criticArgv: () => ["critic"],
      lastJson: () => null,
      SELF: "prepare-dispatch.mjs",
      prepareCriticDispatch: (opts) => {
        mkdirSync(join(fx.root, "scratch", "critic-briefing", "auto-f"), { recursive: true });
        writeFileSync(join(fx.root, "scratch", "req.json"), JSON.stringify({ packetId: PACKET_ID, taskId: "<FILL taskId: missing>", sessionId: "<FILL>", verdictPath: "<FILL>", route: { routeId: "<FILL>", runner: "<FILL>", adapter: "<FILL>", provider: "<FILL>", modelTier: "<FILL>", effortTier: "<FILL>" } }));
        writeFileSync(join(fx.root, "scratch", "critic-briefing", "auto-f", "b.md"), "briefing");
        return { status: "ready", candidate: opts.candidate, next: { requestPath: "scratch/req.json", briefings: [{ path: "scratch/critic-briefing/auto-f/b.md", entryId: "e1" }] } };
      },
      prepareCriticFill: () => ({ status: "ready", next: { subagent_type: "pipeline-core:critic", model: "claude-sonnet-4-6", prompt: "ok" } }),
    };
    const preparedAuto = prepareCriticRound({ root: fx.root, auto: true, delta: false, modelId: "claude-sonnet-4-6" }, { env: { CLAUDECODE: "1" }, admitCli: () => ({ exitCode: 0, output: { status: "admitted" } }) }, autoHost);
    assert.equal(preparedAuto.status, "ready", JSON.stringify(preparedAuto));
    const reqWritten = JSON.parse(readFileSync(join(fx.root, "scratch", "req.json"), "utf8"));
    assert.match(reqWritten.taskId, /^feat-auto-/u, "auto-derived taskId fills request placeholder");
  } finally { cleanup(fx); }
});

test("GF17-5 deriveAutoRoundInputs discovers candidate-bound verify, full-test-suite, and security evidence capped at 8 sorted deduplicated entries, and critic/readiness-reviewer define Input-path parity", async () => {
  const mod = await lib();
  const fx = fixture("codex");
  try {
    mkdirSync(join(fx.root, ".claude"), { recursive: true });
    mkdirSync(join(fx.root, "specs", "feat-sec", "evidence"), { recursive: true });
    mkdirSync(join(fx.root, "evidence"), { recursive: true });
    writeFileSync(join(fx.root, "specs", "feat-sec", "spec.md"), "# Spec\n");
    const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "base").status, 0);
    writeFileSync(join(fx.root, "specs", "feat-sec", "spec.md"), "# Spec v2\n");
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "candidate").status, 0);
    const candidate = git("rev-parse", "HEAD").stdout.trim();
    const stale = "0".repeat(40);
    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "feat-sec" },
      planSubmission: { featureId: "feat-sec", specPath: "specs/feat-sec/spec.md" },
    }));

    // Plant >8 candidate-bound evidence files + 1 stale file that must be ignored
    const specEv = [
      "verify-crit.json",
      "full-test-suite.json",
      "security-scan-r1.json",
      "security-triage-r1.json",
      "verify-extra-1.json",
      "verify-extra-2.json",
    ];
    for (const name of specEv) {
      const schema = name.startsWith("security-scan") ? "pipeline.security-evidence.v2"
        : name.startsWith("security-triage") ? "pipeline.security-triage-decisions.v1"
        : name === "full-test-suite.json" ? "pipeline.critic-diagnostic-evidence.v1"
        : "pipeline.verify-evidence.v0";
      const doc = schema === "pipeline.security-evidence.v2"
        ? { schema, input: { commit: candidate } }
        : { schema, candidate: { commit: candidate } };
      writeFileSync(join(fx.root, "specs", "feat-sec", "evidence", name), JSON.stringify(doc));
    }
    writeFileSync(join(fx.root, "specs", "feat-sec", "evidence", "security-scan-stale.json"), JSON.stringify({ schema: "pipeline.security-evidence.v1", commit: stale }));
    writeFileSync(join(fx.root, "evidence", "verify-latest.json"), JSON.stringify({ schema: "pipeline.verify-evidence.v0", commit: candidate }));
    writeFileSync(join(fx.root, "evidence", "full-test-suite.json"), JSON.stringify({ schema: "pipeline.critic-diagnostic-evidence.v1", candidate: { commit: candidate } }));
    writeFileSync(join(fx.root, "evidence", "security-scan-latest.json"), JSON.stringify({ schema: "pipeline.security-evidence.v1", commit: candidate }));
    writeFileSync(join(fx.root, "evidence", "security-triage-latest.json"), JSON.stringify({ schema: "pipeline.security-triage-receipts.v1", candidateCommit: candidate }));

    const derived = mod.deriveAutoRoundInputs({ root: fx.root, runner: "codex", options: { root: fx.root, auto: true } });
    assert.ok(Array.isArray(derived.evidence), "derived.evidence must be an array");
    assert.equal(derived.evidence.length, 8, `capped at 8 files, got ${derived.evidence.length}: ${JSON.stringify(derived.evidence)}`);
    assert.equal(new Set(derived.evidence).size, derived.evidence.length, "deduplicated");
    assert.deepEqual(derived.evidence, [...derived.evidence].sort(), "sorted deterministic order");
    assert.ok(!derived.evidence.some((p) => p.includes("stale")), "stale commit excluded");
    assert.ok(derived.evidence.includes("evidence/full-test-suite.json"), "includes evidence/full-test-suite.json");
    assert.ok(derived.evidence.includes("evidence/security-scan-latest.json"), "includes evidence/security-scan-latest.json");
    assert.ok(derived.evidence.includes("evidence/security-triage-latest.json"), "includes evidence/security-triage-latest.json");
    assert.ok(derived.evidence.includes("evidence/verify-latest.json"), "includes evidence/verify-latest.json");

    const criticAgent = readFileSync(new URL("../agents/critic.md", import.meta.url), "utf8");
    const reviewerAgent = readFileSync(new URL("../agents/readiness-reviewer.md", import.meta.url), "utf8");
    assert.match(criticAgent, /Input-path parity/u);
    assert.match(reviewerAgent, /Input-path parity/u);
  } finally { cleanup(fx); }
});

test("AGY17-1a deriveAutoRoundInputs automatically enables delta mode for R2+ when diff <= 18 files and <= 3000 lines, and respects opt-outs and bounds", async () => {
  const mod = await lib();
  const fx = fixture("antigravity");
  try {
    mkdirSync(join(fx.root, ".claude"), { recursive: true });
    mkdirSync(join(fx.root, "specs", "feat-r2", "evidence"), { recursive: true });
    mkdirSync(join(fx.root, "src"), { recursive: true });
    writeFileSync(join(fx.root, "specs", "feat-r2", "spec.md"), "# Spec\n");
    writeFileSync(join(fx.root, "specs", "feat-r2", "prd.md"), "# PRD\n");
    writeFileSync(join(fx.root, "src", "a.mjs"), "export const a = 1;\n");
    const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
    assert.equal(git("add", "src").status, 0);
    assert.equal(git("commit", "-m", "initial").status, 0);
    const initial = git("rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(fx.root, "src", "a.mjs"), "export const a = 2;\n");
    assert.equal(git("add", "src").status, 0);
    assert.equal(git("commit", "-m", "r1").status, 0);
    const r1 = git("rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(fx.root, "src", "a.mjs"), "export const a = 3;\nexport const b = 4;\n");
    assert.equal(git("add", "src").status, 0);
    assert.equal(git("commit", "-m", "r2 small").status, 0);
    const r2Small = git("rev-parse", "HEAD").stdout.trim();

    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "feat-r2", planPath: "specs/feat-r2/prd.md" },
      planSubmission: { featureId: "feat-r2", specPath: "specs/feat-r2/spec.md", planPath: "specs/feat-r2/prd.md" },
    }));
    writeFileSync(join(fx.root, "specs", "feat-r2", "lifecycle.json"), JSON.stringify({
      featureId: "feat-r2",
      artifacts: [{ class: "candidate-evidence", path: "specs/feat-r2/evidence/r1-lineage.json" }],
    }));
    writeFileSync(join(fx.root, "specs", "feat-r2", "evidence", "r1-lineage.json"), JSON.stringify({
      course: { reviewRound: 1 }, candidateCommit: r1,
    }));

    const autoDelta = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true } });
    assert.equal(autoDelta.base, r1);
    assert.equal(autoDelta.candidate, r2Small);
    assert.equal(autoDelta.delta, true, "R2+ small diff auto-activates delta");
    assert.equal(autoDelta.autoDeltaActivated, true, "autoDeltaActivated flag set");
    assert.ok(typeof autoDelta.deltaInput === "string" && autoDelta.deltaInput.startsWith("scratch/"));
    assert.ok(typeof autoDelta.label === "string" && autoDelta.label.startsWith("critic-delta-"));

    const confirmFull = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, confirmFullRound: true } });
    assert.equal(confirmFull.delta, undefined, "confirmFullRound suppresses auto-delta");
    assert.equal(confirmFull.autoDeltaActivated, undefined);

    const optOut = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, delta: false } });
    assert.equal(optOut.delta, false, "explicit delta:false suppresses auto-delta");
    assert.equal(optOut.autoDeltaActivated, undefined);

    const explicitBase = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, base: initial } });
    assert.equal(explicitBase.delta, undefined, "explicit non-lineage base suppresses auto-delta");
    assert.equal(explicitBase.autoDeltaActivated, undefined);

    // 19 changed files exceeds file bound (18) -> no auto-delta
    assert.equal(git("checkout", "-q", r1).status, 0);
    for (let i = 0; i < 19; i += 1) writeFileSync(join(fx.root, "src", `m${i}.mjs`), `export const m${i} = ${i};\n`);
    assert.equal(git("add", "src").status, 0);
    assert.equal(git("commit", "-m", "r2 many files").status, 0);
    const r2Many = git("rev-parse", "HEAD").stdout.trim();
    const tooManyFiles = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, candidate: r2Many } });
    assert.equal(tooManyFiles.delta, undefined, ">18 changed files does not auto-activate delta");
    assert.equal(tooManyFiles.autoDeltaActivated, undefined);

    // 1 file with > 3000 changed lines exceeds line bound (3000) -> no auto-delta
    assert.equal(git("checkout", "-q", r1).status, 0);
    writeFileSync(join(fx.root, "src", "big.mjs"), Array.from({ length: 3005 }, (_, i) => `export const x${i} = ${i};`).join("\n"));
    assert.equal(git("add", "src").status, 0);
    assert.equal(git("commit", "-m", "r2 many lines").status, 0);
    const r2Heavy = git("rev-parse", "HEAD").stdout.trim();
    const tooManyLines = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, candidate: r2Heavy } });
    assert.equal(tooManyLines.delta, undefined, ">3000 changed lines does not auto-activate delta");
    assert.equal(tooManyLines.autoDeltaActivated, undefined);

    // End-to-end prepareCriticRound({ auto: true }) on R2+ small diff invokes critic-delta-round.mjs automatically
    const { prepareCriticRound } = await import("../scripts/critic-round-cli.mjs");
    const deltaCalls = [];
    const e2eHost = {
      usageRepair: () => "usage",
      stopped: (verb, step, info) => ({ status: "stopped", verb, step, stop: info }),
      outcome: (verb, status, extra = {}) => ({ verb, status, ...extra }),
      criticArgv: () => ["critic"],
      lastJson: (t) => JSON.parse(String(t)),
      SELF: "prepare-dispatch.mjs",
      prepareCriticDispatch: () => ({ status: "stopped", stop: { code: "E2E-REACHED-DISPATCH" } }),
    };
    const e2eDeps = {
      env: { CLAUDECODE: "1" },
      runCommand: (exe, args) => {
        if (args[0] === "-C") return spawnSync(exe, args, { encoding: "utf8" });
        deltaCalls.push(args);
        return {
          status: 0,
          stdout: JSON.stringify({
            status: "complete",
            launch: `node x.mjs critic-round prepare --root ${fx.root} --spec specs/feat-r2/spec.md --base ${r1} --candidate ${r2Small} --model-id claude-sonnet-4-6 --effort high`,
          }),
          stderr: "",
        };
      },
    };
    const e2eRes = prepareCriticRound({ root: fx.root, auto: true, candidate: r2Small, modelId: "claude-sonnet-4-6" }, e2eDeps, e2eHost);
    assert.equal(e2eRes.stop?.code, "E2E-REACHED-DISPATCH", JSON.stringify(e2eRes));
    assert.equal(deltaCalls.length, 1, "prepareCriticRound auto-invoked critic-delta-round.mjs");
    assert.ok(deltaCalls[0][0].endsWith("critic-delta-round.mjs"));
  } finally { cleanup(fx); }
});

test("C78-W4-2 / W4b-1 (PO Decision 1A revised): deriveAutoRoundInputs defaults Claude and Antigravity R1/confirmFullRound to high, R2+ delta (explicit or auto-delta) to medium, and Codex auto rounds to medium", async () => {
  const mod = await lib();
  const fx = fixture("claude");
  try {
    mkdirSync(join(fx.root, ".claude"), { recursive: true });
    mkdirSync(join(fx.root, "specs", "feat-1a", "evidence"), { recursive: true });
    mkdirSync(join(fx.root, "src"), { recursive: true });
    writeFileSync(join(fx.root, "specs", "feat-1a", "spec.md"), "# Spec\n");
    writeFileSync(join(fx.root, "specs", "feat-1a", "prd.md"), "# PRD\n");
    writeFileSync(join(fx.root, "src", "a.mjs"), "export const a = 1;\n");
    const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "initial").status, 0);
    writeFileSync(join(fx.root, "src", "a.mjs"), "export const a = 2;\n");
    assert.equal(git("add", "src").status, 0);
    assert.equal(git("commit", "-m", "r1").status, 0);
    const r1 = git("rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(fx.root, "src", "a.mjs"), "export const a = 3;\n");
    assert.equal(git("add", "src").status, 0);
    assert.equal(git("commit", "-m", "r2").status, 0);
    const r2 = git("rev-parse", "HEAD").stdout.trim();

    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "feat-1a", planPath: "specs/feat-1a/prd.md" },
      planSubmission: { featureId: "feat-1a", specPath: "specs/feat-1a/spec.md", planPath: "specs/feat-1a/prd.md" },
    }));

    // R1 (no prior candidate-evidence lineage): Claude and Antigravity default to "high", Codex to "medium"
    assert.equal(mod.deriveAutoRoundInputs({ root: fx.root, runner: "claude", options: { root: fx.root, auto: true, candidate: r1 } }).effort, "high");
    assert.equal(mod.deriveAutoRoundInputs({ root: fx.root, runner: "codex", options: { root: fx.root, auto: true, candidate: r1 } }).effort, "medium");
    assert.equal(mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, candidate: r1 } }).effort, "high", "Antigravity R1 defaults to high");

    // Record R1 lineage -> R2 auto-activates delta on small diff
    writeFileSync(join(fx.root, "specs", "feat-1a", "lifecycle.json"), JSON.stringify({
      featureId: "feat-1a",
      artifacts: [{ class: "candidate-evidence", path: "specs/feat-1a/evidence/r1-lineage.json" }],
    }));
    writeFileSync(join(fx.root, "specs", "feat-1a", "evidence", "r1-lineage.json"), JSON.stringify({
      course: { reviewRound: 1 }, candidateCommit: r1,
    }));

    const claudeAutoDelta = mod.deriveAutoRoundInputs({ root: fx.root, runner: "claude", options: { root: fx.root, auto: true, candidate: r2 } });
    assert.equal(claudeAutoDelta.delta, true);
    assert.equal(claudeAutoDelta.effort, "medium", "Claude R2+ auto-delta defaults to medium");

    const claudeExplicitFull = mod.deriveAutoRoundInputs({ root: fx.root, runner: "claude", options: { root: fx.root, auto: true, candidate: r2, confirmFullRound: true } });
    assert.equal(claudeExplicitFull.delta, undefined);
    assert.equal(claudeExplicitFull.effort, "high", "Claude R2+ confirmFullRound keeps high");

    const agyAutoDelta = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, candidate: r2 } });
    assert.equal(agyAutoDelta.delta, true);
    assert.equal(agyAutoDelta.effort, "medium", "Antigravity R2+ auto-delta defaults to medium");

    const agyExplicitFull = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, candidate: r2, confirmFullRound: true } });
    assert.equal(agyExplicitFull.delta, undefined);
    assert.equal(agyExplicitFull.effort, "high", "Antigravity R2+ confirmFullRound keeps high");

    assert.equal(mod.deriveAutoRoundInputs({ root: fx.root, runner: "codex", options: { root: fx.root, auto: true, candidate: r2 } }).effort, "medium");

    // Explicit effort is never overridden
    assert.equal(mod.deriveAutoRoundInputs({ root: fx.root, runner: "claude", options: { root: fx.root, auto: true, candidate: r2, effort: "high" } }).effort, "high");
    assert.equal(mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, candidate: r2, effort: "high" } }).effort, "high");
    assert.equal(mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, candidate: r1, effort: "low" } }).effort, "low");
    assert.equal(mod.deriveAutoRoundInputs({ root: fx.root, runner: "claude", options: { root: fx.root, auto: true, candidate: r1, effort: "low" } }).effort, "low");
  } finally { cleanup(fx); }
});

test("C95-1 close-commit-split: isCriticRangeProductPath, earliestCommitByAncestry, findPreBaseUncoveredProductCommits, and deriveFeatureRoundOneBase", async () => {
  const ccs = await import("./close-commit-split.mjs");
  assert.equal(typeof ccs.isCriticRangeProductPath, "function");
  assert.equal(typeof ccs.earliestCommitByAncestry, "function");
  assert.equal(typeof ccs.findPreBaseUncoveredProductCommits, "function");
  assert.equal(typeof ccs.deriveFeatureRoundOneBase, "function");

  const fid = "feat-c95";
  for (const setupPath of [
    "docs/adr/0001-init.md",
    "architecture/map/index.md",
    ".claude/pipeline.yaml",
    "project/evidence/x.json",
    "project/design-approval-evidence/a.json",
    "project/architecture-chat-selections/a.json",
    "project/design-decision-selections/a.json",
    "project/.onboarding-staging/a.json",
    "project/pipeline-state.json",
    "project/pipeline.yaml",
    "project/pipeline.json",
    "project/guard-config.json",
    "project/guard-audit.jsonl",
    "project/guard-override.log.jsonl",
    "project/architecture-decisions.compiled.json",
    "project/push-threat-model.md",
    "project/critical-human-proof.json",
    "project/security-triage-receipts.json",
    "project/resume-hint.json",
    "project/.resume-hint-input.json",
    "project/aggregate-design-model-policy-reference.json",
    "project/model-role-approved-policy.v1.json",
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
    "telemetry/costs.md",
    ".codex/config.toml",
    ".codex/agents/implementor.toml",
    ".codex/agents/critic.toml",
    ".codex/agents/critic-high-risk.toml",
    ".codex/agents/browser-verifier.toml",
    ".codex/agents/consult-advisor.toml",
    "pipeline.user.yaml",
    `specs/${fid}/spec.md`,
    `specs/${fid}/lifecycle.json`,
    "evidence/r1.json",
  ]) {
    assert.equal(ccs.isCriticRangeProductPath(setupPath, fid), false, `expected setup/non-product false: ${setupPath}`);
  }
  for (const productPath of [
    "src/app.mjs",
    "app/page.tsx",
    "lib/core.mjs",
    "packages/sdk/index.ts",
    "public/favicon.ico",
    "index.html",
    "package.json",
    "scripts/build.mjs",
    "tests/app.test.mjs",
    "README.md",
    "docs/contracts/api.md",
    "project/consumer-verify.mjs",
  ]) {
    assert.equal(ccs.isCriticRangeProductPath(productPath, fid), true, `expected product true: ${productPath}`);
  }

  const fx = fixture("antigravity");
  try {
    const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
    const put = (rel, content) => { mkdirSync(join(fx.root, rel, ".."), { recursive: true }); writeFileSync(join(fx.root, rel), content); };
    const commitAll = (msg) => {
      assert.equal(git("add", ".").status, 0);
      assert.equal(git("commit", "-m", msg).status, 0);
      return git("rev-parse", "HEAD").stdout.trim();
    };

    put("README.md", "# Init\n");
    const cInit = commitAll("init");
    assert.equal(ccs.deriveFeatureRoundOneBase({ rootDir: fx.root, featureId: fid, candidate: cInit }), null, "null when lifecycle.json absent");

    put(`specs/${fid}/lifecycle.json`, JSON.stringify({ feature: { id: fid, rigor: 1 } }));
    put(`specs/${fid}/spec.md`, "# Spec\n");
    const cIntro = commitAll("add lifecycle");
    assert.equal(ccs.deriveFeatureRoundOneBase({ rootDir: fx.root, featureId: fid, candidate: cIntro }), null, "null when introducing === candidate");

    put("architecture/map/index.md", "# Map\n");
    put("docs/adr/0001-init.md", "# ADR 1\n");
    put("project/pipeline-state.json", "{}\n");
    const cSetup = commitAll("materialize design setup");

    put("src/a.mjs", "export const a = 1;\n");
    const cProd1 = commitAll("feat: first product slice");

    put("src/b.mjs", "export const b = 2;\n");
    const cProd2 = commitAll("feat: second product slice");

    put("tests/a.test.mjs", "import assert from 'node:assert/strict';\n");
    const cProd3 = commitAll("test: add unit test");

    put(`specs/${fid}/evidence/diag.json`, "{}\n");
    const cCand = commitAll("evidence: register diag");

    const gitRead = (args) => git(...args);
    assert.equal(ccs.earliestCommitByAncestry([], gitRead), null);
    assert.equal(ccs.earliestCommitByAncestry([cCand, cProd2, cProd1, cProd3], gitRead), cProd1);

    const uncovered = ccs.findPreBaseUncoveredProductCommits({
      rootDir: fx.root,
      featureId: fid,
      lowerBound: cInit,
      genesisBase: cProd3,
      coveredCommits: new Set([cProd2]),
    });
    assert.deepEqual(uncovered.map((u) => u.commit), [cProd1, cProd3], "oldest-first order skipping setup and coveredCommits");
    assert.equal(ccs.deriveFeatureRoundOneBase({ rootDir: fx.root, featureId: fid, candidate: cCand }), cSetup);

    // Stops before a commit carrying Dispatch: <id> (goldfish) even if it only touches a non-product path
    put("docs/adr/0002-goldfish.md", "# ADR 2\n");
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "docs: goldfish adr", "--trailer", "Dispatch: T-GF (goldfish)").status, 0);
    const cGoldfishAfterSetup = git("rev-parse", "HEAD").stdout.trim();
    assert.equal(ccs.deriveFeatureRoundOneBase({ rootDir: fx.root, featureId: fid, candidate: cGoldfishAfterSetup }), cSetup);

    // Also stops before a Goldfish commit right after cSetup when no product code preceded it
    const fx2 = fixture("claude");
    try {
      const git2 = (...args) => spawnSync("git", ["-C", fx2.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
      const put2 = (rel, content) => { mkdirSync(join(fx2.root, rel, ".."), { recursive: true }); writeFileSync(join(fx2.root, rel), content); };
      put2(`specs/${fid}/lifecycle.json`, "{}\n");
      assert.equal(git2("add", ".").status, 0);
      assert.equal(git2("commit", "-m", "intro").status, 0);
      const intro2 = git2("rev-parse", "HEAD").stdout.trim();
      put2("architecture/map/index.md", "# Map\n");
      assert.equal(git2("add", ".").status, 0);
      assert.equal(git2("commit", "-m", "setup").status, 0);
      const setup2 = git2("rev-parse", "HEAD").stdout.trim();
      put2("docs/adr/0002.md", "# ADR\n");
      assert.equal(git2("add", ".").status, 0);
      assert.equal(git2("commit", "-m", "gf doc", "--trailer", "Dispatch: G-1 (goldfish)").status, 0);
      put2("src/x.mjs", "export const x = 1;\n");
      assert.equal(git2("add", ".").status, 0);
      assert.equal(git2("commit", "-m", "cand").status, 0);
      const cand2 = git2("rev-parse", "HEAD").stdout.trim();
      assert.equal(ccs.deriveFeatureRoundOneBase({ rootDir: fx2.root, featureId: fid, candidate: cand2 }), setup2);
      assert.notEqual(setup2, intro2);
    } finally { cleanup(fx2); }
  } finally { cleanup(fx); }
});

test("C95-1 deriveAutoRoundInputs uses deriveFeatureRoundOneBase for Round 1 instead of HEAD~1 when lifecycle.json precedes multi-commit product history", async () => {
  const mod = await lib();
  const fx = fixture("antigravity");
  try {
    mkdirSync(join(fx.root, ".claude"), { recursive: true });
    mkdirSync(join(fx.root, "specs", "feat-r1-auto", "evidence"), { recursive: true });
    mkdirSync(join(fx.root, "architecture", "map"), { recursive: true });
    mkdirSync(join(fx.root, "src"), { recursive: true });
    const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
    writeFileSync(join(fx.root, "specs", "feat-r1-auto", "spec.md"), "# Spec\n");
    writeFileSync(join(fx.root, "specs", "feat-r1-auto", "prd.md"), "# PRD\n");
    writeFileSync(join(fx.root, "specs", "feat-r1-auto", "lifecycle.json"), JSON.stringify({ featureId: "feat-r1-auto", artifacts: [] }));
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "intro").status, 0);

    writeFileSync(join(fx.root, "architecture", "map", "index.md"), "# Map\n");
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "setup").status, 0);
    const setupCommit = git("rev-parse", "HEAD").stdout.trim();

    writeFileSync(join(fx.root, "src", "one.mjs"), "export const one = 1;\n");
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "impl 1").status, 0);

    writeFileSync(join(fx.root, "src", "two.mjs"), "export const two = 2;\n");
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "impl 2").status, 0);
    const head = git("rev-parse", "HEAD").stdout.trim();
    const headParent = git("rev-parse", "HEAD~1").stdout.trim();

    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "feat-r1-auto", planPath: "specs/feat-r1-auto/prd.md" },
      planSubmission: { featureId: "feat-r1-auto", specPath: "specs/feat-r1-auto/spec.md", planPath: "specs/feat-r1-auto/prd.md" },
    }));

    const derived = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true } });
    assert.equal(derived.candidate, head);
    assert.equal(derived.base, setupCommit, "Round 1 auto base uses pre-product setup commit, not HEAD~1");
    assert.notEqual(derived.base, headParent);
  } finally { cleanup(fx); }
});

test("C95-4 close-commit-split: governance/security-controls/, .codex/, and pipeline.user.yaml are setup paths while product paths stay flagged", async () => {
  const ccs = await import("./close-commit-split.mjs");
  const fid = "feat-a";
  for (const setupPath of [
    "governance/security-controls/catalog.json",
    "pipeline.user.yaml",
    ".codex/agents/implementor.toml",
    ".codex/agents/custom.toml",
  ]) {
    assert.equal(ccs.isCriticRangeProductPath(setupPath, fid), false, `expected setup false: ${setupPath}`);
  }
  assert.equal(ccs.isCriticRangeProductPath("src/app.mjs", fid), true, "expected product true: src/app.mjs");
});

test("C96-1 close-commit-split: non-executable project/ metadata, backlog/README.md, and .gitleaksignore are setup paths while executable project/ scripts stay product paths", async () => {
  const ccs = await import("./close-commit-split.mjs");
  const fid = "feat-c96";
  for (const setupPath of [
    "project/aggregate-design-architecture-references/abc.json",
    "project/architecture-inherited-sources.json",
    "project/security-scanner-exceptions.json",
    "project/custom/nested/metadata.yaml",
    "backlog/README.md",
    ".gitleaksignore",
  ]) {
    assert.equal(ccs.isCriticRangeProductPath(setupPath, fid), false, `expected setup/non-product false: ${setupPath}`);
  }
  for (const productPath of [
    "project/consumer-verify.mjs",
    "project/custom.ts",
    "project/helper.cjs",
    "project/component.tsx",
    "project/widget.jsx",
    "project/tool.js",
  ]) {
    assert.equal(ccs.isCriticRangeProductPath(productPath, fid), true, `expected executable project script true: ${productPath}`);
  }
});

function createPrMergeWorkflowRepo({ sneakyOnPr = false, gitignoreOnPr = false, evilOnMerge = false, sideMergeAfter = false } = {}) {
  const fx = fixture("antigravity");
  const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
  const put = (rel, content) => { mkdirSync(join(fx.root, rel, ".."), { recursive: true }); writeFileSync(join(fx.root, rel), content); };
  const commitAll = (msg) => {
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", msg).status, 0);
    return git("rev-parse", "HEAD").stdout.trim();
  };

  put("README.md", "# Init\n");
  const mainBase = commitAll("init main");

  assert.equal(git("checkout", "-b", "pr-feat-alpha").status, 0);
  put("specs/feat-alpha/spec.md", "# Alpha Spec\n");
  put("specs/feat-alpha/lifecycle.json", JSON.stringify({ feature: { id: "feat-alpha", rigor: 1 } }));
  put("src/alpha.py", "def alpha():\n    return 1\n");
  const priorForCommit = commitAll("feat(feat-alpha): implement alpha");

  put("audit-bundles/feat-alpha/README.md", "# Alpha Audit Bundle\n");
  commitAll("chore(feat-alpha): post-close audit bundle");

  let sneakyCommit = null;
  if (gitignoreOnPr || sneakyOnPr) {
    if (gitignoreOnPr) put(".gitignore", "/evidence/\n/scratch/\n");
    if (sneakyOnPr) put("src/sneaky.py", "def sneaky():\n    return 99\n");
    sneakyCommit = commitAll(sneakyOnPr ? "feat(feat-alpha): sneaky post-close product edit" : "chore(feat-alpha): add /evidence/ to .gitignore");
  }

  assert.equal(git("checkout", "main").status, 0);
  let mergeCommit;
  if (evilOnMerge) {
    assert.equal(git("merge", "--no-ff", "--no-commit", "pr-feat-alpha").status, 0);
    put("src/evil.py", "def evil():\n    return 666\n");
    assert.equal(git("add", "--", "src/evil.py").status, 0);
    assert.equal(git("commit", "-m", "Merge pull request #17 from org/pr-feat-alpha").status, 0);
    mergeCommit = git("rev-parse", "HEAD").stdout.trim();
  } else {
    assert.equal(git("merge", "--no-ff", "pr-feat-alpha", "-m", "Merge pull request #17 from org/pr-feat-alpha").status, 0);
    mergeCommit = git("rev-parse", "HEAD").stdout.trim();
  }

  let sideMergeCommit = null;
  if (sideMergeAfter) {
    assert.equal(git("checkout", "-b", "side-unreviewed").status, 0);
    put("src/side.py", "def side():\n    return 42\n");
    commitAll("feat: unreviewed side-branch change");
    assert.equal(git("checkout", "main").status, 0);
    assert.equal(git("merge", "--no-ff", "side-unreviewed", "-m", "Merge side-unreviewed into main").status, 0);
    sideMergeCommit = git("rev-parse", "HEAD").stdout.trim();
  }

  put("specs/feat-beta/spec.md", "# Beta Spec\n");
  put("specs/feat-beta/prd.md", "# Beta PRD\n");
  put("specs/feat-beta/lifecycle.json", JSON.stringify({ feature: { id: "feat-beta", rigor: 1 } }));
  const designCommit = commitAll("docs(feat-beta): design and spec");

  put("src/beta.py", "def beta():\n    return 2\n");
  const betaImpl = commitAll("feat(feat-beta): implement beta");

  return { fx, mainBase, priorForCommit, sneakyCommit, mergeCommit, sideMergeCommit, designCommit, betaImpl };
}

test("C97-6 clean PR merge: findPreBaseUncoveredProductCommits skips prior PR merge commit, isCleanPriorPrMergeCommit returns true, and criticCourseRangeGap returns null", async () => {
  const ccs = await import("./close-commit-split.mjs");
  const { criticCourseRangeGap } = await import("./finish-feature-verify-reuse.mjs");
  assert.equal(typeof ccs.inspectPriorPrMergeUncovered, "function");
  assert.equal(typeof ccs.isCleanPriorPrMergeCommit, "function");
  const repo = createPrMergeWorkflowRepo();
  try {
    const uncovered = ccs.findPreBaseUncoveredProductCommits({
      rootDir: repo.fx.root,
      featureId: "feat-beta",
      lowerBound: repo.priorForCommit,
      genesisBase: repo.designCommit,
    });
    assert.deepEqual(uncovered, []);
    assert.equal(ccs.isCleanPriorPrMergeCommit({
      rootDir: repo.fx.root,
      featureId: "feat-beta",
      priorCommit: repo.priorForCommit,
      mergeCommit: repo.mergeCommit,
    }), true);
    const gap = criticCourseRangeGap({
      root: repo.fx.root,
      featureId: "feat-beta",
      candidateHead: repo.betaImpl,
      deps: { resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: repo.designCommit, commit: repo.betaImpl } }, diff: { base: repo.designCommit } }] }) },
      rerunCmd: "node finish-feature.mjs --one-shot",
      resolvePriorClosedLowerBoundFn: () => repo.priorForCommit,
    });
    assert.equal(gap, null);
  } finally { cleanup(repo.fx); }
});

test("C97-6 post-close PR branch commit: findPreBaseUncoveredProductCommits catches sneaky product commit on priorForCommit..mergeCommit^2 and isCleanPriorPrMergeCommit returns false", async () => {
  const ccs = await import("./close-commit-split.mjs");
  const { criticCourseRangeGap } = await import("./finish-feature-verify-reuse.mjs");
  const repo = createPrMergeWorkflowRepo({ sneakyOnPr: true });
  try {
    const uncovered = ccs.findPreBaseUncoveredProductCommits({
      rootDir: repo.fx.root,
      featureId: "feat-beta",
      lowerBound: repo.priorForCommit,
      genesisBase: repo.designCommit,
    });
    assert.deepEqual(uncovered, [{ commit: repo.sneakyCommit, paths: ["src/sneaky.py"] }]);
    assert.equal(ccs.isCleanPriorPrMergeCommit({
      rootDir: repo.fx.root,
      featureId: "feat-beta",
      priorCommit: repo.priorForCommit,
      mergeCommit: repo.mergeCommit,
    }), false);
    const gap = criticCourseRangeGap({
      root: repo.fx.root,
      featureId: "feat-beta",
      candidateHead: repo.betaImpl,
      deps: { resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: repo.designCommit, commit: repo.betaImpl } }, diff: { base: repo.designCommit } }] }) },
      rerunCmd: "node finish-feature.mjs --one-shot",
      resolvePriorClosedLowerBoundFn: () => repo.priorForCommit,
    });
    assert.notEqual(gap, null);
    assert.deepEqual(gap.detail.uncoveredCommits, [{ commit: repo.sneakyCommit, paths: ["src/sneaky.py"] }]);
  } finally { cleanup(repo.fx); }
});

test("C97-6 evil merge: findPreBaseUncoveredProductCommits catches product edit inside mergeCommit itself via diff-tree --cc and isCleanPriorPrMergeCommit returns false", async () => {
  const ccs = await import("./close-commit-split.mjs");
  const { criticCourseRangeGap } = await import("./finish-feature-verify-reuse.mjs");
  const repo = createPrMergeWorkflowRepo({ evilOnMerge: true });
  try {
    const uncovered = ccs.findPreBaseUncoveredProductCommits({
      rootDir: repo.fx.root,
      featureId: "feat-beta",
      lowerBound: repo.priorForCommit,
      genesisBase: repo.designCommit,
    });
    assert.deepEqual(uncovered, [{ commit: repo.mergeCommit, paths: ["src/evil.py"] }]);
    assert.equal(ccs.isCleanPriorPrMergeCommit({
      rootDir: repo.fx.root,
      featureId: "feat-beta",
      priorCommit: repo.priorForCommit,
      mergeCommit: repo.mergeCommit,
    }), false);
    const gap = criticCourseRangeGap({
      root: repo.fx.root,
      featureId: "feat-beta",
      candidateHead: repo.betaImpl,
      deps: { resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: repo.designCommit, commit: repo.betaImpl } }, diff: { base: repo.designCommit } }] }) },
      rerunCmd: "node finish-feature.mjs --one-shot",
      resolvePriorClosedLowerBoundFn: () => repo.priorForCommit,
    });
    assert.notEqual(gap, null);
    assert.deepEqual(gap.detail.uncoveredCommits, [{ commit: repo.mergeCommit, paths: ["src/evil.py"] }]);
  } finally { cleanup(repo.fx); }
});

test("C97-6 unrelated side-branch merge M2: when lowerBound is already an ancestor of M2^1, findPreBaseUncoveredProductCommits still catches M2 and its merged product file", async () => {
  const ccs = await import("./close-commit-split.mjs");
  const { criticCourseRangeGap } = await import("./finish-feature-verify-reuse.mjs");
  const repo = createPrMergeWorkflowRepo({ sideMergeAfter: true });
  try {
    const uncovered = ccs.findPreBaseUncoveredProductCommits({
      rootDir: repo.fx.root,
      featureId: "feat-beta",
      lowerBound: repo.priorForCommit,
      genesisBase: repo.designCommit,
    });
    assert.deepEqual(uncovered, [{ commit: repo.sideMergeCommit, paths: ["src/side.py"] }]);
    assert.equal(ccs.isCleanPriorPrMergeCommit({
      rootDir: repo.fx.root,
      featureId: "feat-beta",
      priorCommit: repo.priorForCommit,
      mergeCommit: repo.sideMergeCommit,
    }), false);
    const gap = criticCourseRangeGap({
      root: repo.fx.root,
      featureId: "feat-beta",
      candidateHead: repo.betaImpl,
      deps: { resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: repo.designCommit, commit: repo.betaImpl } }, diff: { base: repo.designCommit } }] }) },
      rerunCmd: "node finish-feature.mjs --one-shot",
      resolvePriorClosedLowerBoundFn: () => repo.priorForCommit,
    });
    assert.notEqual(gap, null);
    assert.deepEqual(gap.detail.uncoveredCommits, [{ commit: repo.sideMergeCommit, paths: ["src/side.py"] }]);
  } finally { cleanup(repo.fx); }
});

test("C98-1: .gitignore is a setup path (not product); post-close PR branch .gitignore-only commit yields clean PR merge while .gitignore + src/sneaky.py still catches src/sneaky.py", async () => {
  const ccs = await import("./close-commit-split.mjs");
  const { criticCourseRangeGap } = await import("./finish-feature-verify-reuse.mjs");
  assert.equal(ccs.isCriticRangeProductPath(".gitignore", "feat-c98"), false, ".gitignore is a pre-course setup path");

  const cleanRepo = createPrMergeWorkflowRepo({ gitignoreOnPr: true });
  try {
    const uncovered = ccs.findPreBaseUncoveredProductCommits({
      rootDir: cleanRepo.fx.root,
      featureId: "feat-beta",
      lowerBound: cleanRepo.priorForCommit,
      genesisBase: cleanRepo.designCommit,
    });
    assert.deepEqual(uncovered, []);
    assert.equal(ccs.isCleanPriorPrMergeCommit({
      rootDir: cleanRepo.fx.root,
      featureId: "feat-beta",
      priorCommit: cleanRepo.priorForCommit,
      mergeCommit: cleanRepo.mergeCommit,
    }), true);
    const gap = criticCourseRangeGap({
      root: cleanRepo.fx.root,
      featureId: "feat-beta",
      candidateHead: cleanRepo.betaImpl,
      deps: { resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: cleanRepo.designCommit, commit: cleanRepo.betaImpl } }, diff: { base: cleanRepo.designCommit } }] }) },
      rerunCmd: "node finish-feature.mjs --one-shot",
      resolvePriorClosedLowerBoundFn: () => cleanRepo.priorForCommit,
    });
    assert.equal(gap, null);
  } finally { cleanup(cleanRepo.fx); }

  const mixedRepo = createPrMergeWorkflowRepo({ gitignoreOnPr: true, sneakyOnPr: true });
  try {
    const uncovered = ccs.findPreBaseUncoveredProductCommits({
      rootDir: mixedRepo.fx.root,
      featureId: "feat-beta",
      lowerBound: mixedRepo.priorForCommit,
      genesisBase: mixedRepo.designCommit,
    });
    assert.deepEqual(uncovered, [{ commit: mixedRepo.sneakyCommit, paths: ["src/sneaky.py"] }]);
    assert.equal(ccs.isCleanPriorPrMergeCommit({
      rootDir: mixedRepo.fx.root,
      featureId: "feat-beta",
      priorCommit: mixedRepo.priorForCommit,
      mergeCommit: mixedRepo.mergeCommit,
    }), false);
    const gap = criticCourseRangeGap({
      root: mixedRepo.fx.root,
      featureId: "feat-beta",
      candidateHead: mixedRepo.betaImpl,
      deps: { resolveCriticCourseFn: () => ({ history: [{ courseBinding: { genesisCandidate: { base: mixedRepo.designCommit, commit: mixedRepo.betaImpl } }, diff: { base: mixedRepo.designCommit } }] }) },
      rerunCmd: "node finish-feature.mjs --one-shot",
      resolvePriorClosedLowerBoundFn: () => mixedRepo.priorForCommit,
    });
    assert.notEqual(gap, null);
    assert.deepEqual(gap.detail.uncoveredCommits, [{ commit: mixedRepo.sneakyCommit, paths: ["src/sneaky.py"] }]);
  } finally { cleanup(mixedRepo.fx); }
});

test("C99-B2 deriveFeatureRoundOneBase returns prdCommit before pre-lifecycle.json docs/contracts/mod.md commit", async () => {
  const ccs = await import("./close-commit-split.mjs");
  const fx = fixture("antigravity");
  const fid = "feat-c99-b2";
  try {
    const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
    const put = (rel, content) => { mkdirSync(join(fx.root, rel, ".."), { recursive: true }); writeFileSync(join(fx.root, rel), content); };
    const commitAll = (msg) => {
      assert.equal(git("add", ".").status, 0);
      assert.equal(git("commit", "-m", msg).status, 0);
      return git("rev-parse", "HEAD").stdout.trim();
    };

    put("README.md", "# Init\n");
    commitAll("init");

    put(`specs/${fid}/prd.md`, "# PRD\n");
    put(`specs/${fid}/spec.md`, "# Spec\n");
    const prdCommit = commitAll("add prd and spec");

    put("docs/contracts/mod.md", "# Contract\n");
    commitAll("add contract before lifecycle.json");

    put(`specs/${fid}/lifecycle.json`, JSON.stringify({ feature: { id: fid, rigor: 1 } }));
    commitAll("add lifecycle.json");

    put("architecture/map/index.md", "# Map\n");
    commitAll("setup");

    put("src/impl.mjs", "export const impl = 1;\n");
    const candCommit = commitAll("deliver impl");

    assert.equal(ccs.deriveFeatureRoundOneBase({ rootDir: fx.root, featureId: fid, candidate: candCommit }), prdCommit);
  } finally { cleanup(fx); }
});

test("C102-W3-CRITIC-VERIFY-GATE: critic-round-cli parses --allow-missing-verify and forwards it to prepareCriticDispatch", async () => {
  const { runCriticRoundCli, CRITIC_ROUND_HELP } = await import("../scripts/critic-round-cli.mjs");
  assert.match(CRITIC_ROUND_HELP, /--allow-missing-verify/u);
  const seen = [];
  const res = runCriticRoundCli(
    ["prepare", "--root", ".", "--spec", "specs/f/spec.md", "--base", "1".repeat(40), "--candidate", "2".repeat(40), "--model-id", "claude-sonnet-4-6", "--effort", "high", "--route-id", "session-critic", "--adapter", "session-functional-equivalent", "--provider", "anthropic", "--allow-missing-verify"],
    { env: { CLAUDECODE: "1" } },
    {
      usageRepair: () => "usage",
      stopped: (verb, step, stop, code) => ({ status: "stopped", verb, step, stop: { code, ...stop } }),
      outcome: (verb, status, extra = {}) => ({ verb, status, ...extra }),
      lastJson: () => null,
      criticArgv: () => ["critic"],
      prepareCriticDispatch: (options) => {
        seen.push(options);
        return { status: "stopped", stop: { code: "E2E-CAPTURED-ALLOW-MISSING" } };
      },
      prepareCriticFill: () => ({ status: "stopped", stop: { code: "UNUSED" } }),
      SELF: "critic-round-cli.mjs",
    },
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0].allowMissingVerify, true);
  assert.equal(res.result.stop.code, "E2E-CAPTURED-ALLOW-MISSING");
});

test("AGY-02: isReusableRoundPacket and prepareCriticRound do not reuse consumed or released packets while keeping claimed and uncreated packets reusable", async () => {
  const mod = await lib();
  const { prepareCriticRound } = await import("../scripts/critic-round-cli.mjs");
  assert.equal(typeof mod.isReusableRoundPacket, "function");
  const fx = fixture("antigravity");
  try {
    const uncreatedId = "7".repeat(32);
    assert.equal(mod.isReusableRoundPacket({ root: fx.root, packetId: uncreatedId }), true);
    assert.equal(mod.isReusableRoundPacket({ root: fx.root, packetId: PACKET_ID }), true);

    const seenReused = [];
    const probeHost = {
      usageRepair: () => "usage",
      stopped: (_v, _s, info) => ({ status: "stopped", stop: info }),
      outcome: (v, s, extra = {}) => ({ verb: v, status: s, ...extra }),
      criticArgv: () => ["critic"],
      prepareCriticDispatch: (_opts, deps) => {
        seenReused.push(deps.reusePacketId("scratch/critic-briefing/f-agy02"));
        return { status: "stopped", stop: { code: "AGY02-PROBE" } };
      },
    };
    const options = { root: fx.root, spec: "specs/f/spec.md", base: "1".repeat(40), candidate: "2".repeat(40), modelId: "flash", effort: "high", routeId: "session-critic", adapter: "session-functional-equivalent", provider: "google" };
    const deps = { env: { ANTIGRAVITY_AGENT: "1" } };

    mod.writeRoundState(fx.root, "f-agy02", round({ packetId: PACKET_ID, runner: "antigravity" }));
    prepareCriticRound(options, deps, probeHost);
    assert.equal(seenReused.at(-1), PACKET_ID, "claimed packet in round.json is reused");

    // Released packet must NOT be reused
    mkdirSync(join(fx.controlRoot, "released", PACKET_ID), { recursive: true });
    assert.equal(mod.isReusableRoundPacket({ root: fx.root, packetId: PACKET_ID }), false);
    prepareCriticRound(options, deps, probeHost);
    assert.equal(seenReused.at(-1), null, "released packet in round.json is NOT reused");

    // Consumed packet (not in released/) must NOT be reused
    rmSync(join(fx.controlRoot, "released", PACKET_ID), { recursive: true, force: true });
    const packet = JSON.parse(readFileSync(join(fx.packetDir, "packet.json"), "utf8"));
    fx.put("state.json", recordBody(packet, 3, "0".repeat(64), "consumed", {}, new Date().toISOString()));
    assert.equal(mod.isReusableRoundPacket({ root: fx.root, packetId: PACKET_ID }), false);
    prepareCriticRound(options, deps, probeHost);
    assert.equal(seenReused.at(-1), null, "consumed packet in round.json is NOT reused");
  } finally { cleanup(fx); }
});

test("AGY-03b: closeCriticRound exposes verdictPass and findingsCount in finished outcome", async () => {
  const mod = await lib();
  const { closeCriticRound } = await import("../scripts/critic-round-cli.mjs");
  const host = {
    usageRepair: () => "usage",
    stopped: (_verb, step, info) => ({ status: "stopped", step, code: info.code, reason: info.reason }),
    outcome: (verb, status, extra = {}) => ({ verb, status, ...extra }),
  };

  for (const [label, v, expectedPass, expectedCount] of [
    ["pass", verdict({ pass: true, findings: [] }), true, 0],
    ["fail", verdict({ pass: false, findings: [{ gap: "g", risk: "r", severity: "major", evidence: "a.mjs:1", spec_ref: "AC-1" }, { gap: "g2", risk: "r2", severity: "minor", evidence: "b.mjs:2", spec_ref: "AC-2" }] }), false, 2],
  ]) {
    const fx = fixture("codex");
    try {
      assert.equal(issue(fx, v).status, "issued");
      mkdirSync(join(fx.root, "scratch"), { recursive: true });
      writeFileSync(join(fx.root, "scratch", "req.json"), JSON.stringify({ packetId: PACKET_ID, verdictPath: "scratch/out-verdict.json" }));
      mod.writeRoundState(fx.root, "f-agy03b", round({ packetId: PACKET_ID, requestPath: "scratch/req.json" }));
      const res = closeCriticRound(
        { root: fx.root, folder: "f-agy03b" },
        {
          recordedOutcome: () => null,
          finalizeCli: () => ({ exitCode: 0, output: { status: "completed", paths: ["evidence/critic-lineage.json"] } }),
        },
        host,
      );
      assert.equal(res.finalized, true, `${label}: ${JSON.stringify(res)}`);
      assert.equal(res.verdictPass, expectedPass, label);
      assert.equal(res.findingsCount, expectedCount, label);
    } finally { cleanup(fx); }
  }
});

test("C107-B1: deriveAutoRoundInputs reads neutral project/pipeline-state.json first, resolves taskId across base..candidate preferring critic-required records, and prepareCriticRound resolves <FILL taskId> on multi-slice features", async () => {
  const mod = await lib();
  const { prepareCriticRound } = await import("../scripts/critic-round-cli.mjs");
  const fx = fixture("antigravity");
  try {
    const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
    const put = (rel, content) => { mkdirSync(join(fx.root, rel, ".."), { recursive: true }); writeFileSync(join(fx.root, rel), content); };
    const commitAll = (msg) => {
      assert.equal(git("add", ".").status, 0);
      assert.equal(git("commit", "-m", msg).status, 0);
      return git("rev-parse", "HEAD").stdout.trim();
    };
    const fid = "feat-neutral";
    put(`specs/${fid}/spec.md`, "# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN auto runs, THE SYSTEM SHALL resolve state. | tests/a.test.mjs |\n");
    put(`specs/${fid}/prd.md`, "# PRD\n");
    put(`specs/${fid}/lifecycle.json`, JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: fid, rigor: 1 }, state: "approved", artifacts: [] }));
    const base = commitAll("genesis");

    put("src/s1.mjs", "export const s1 = 1;\n");
    const c1 = commitAll("slice 1");
    put("architecture/mod.md", "# Arch\n");
    const c2 = commitAll("slice 2");
    put("package-lock.json", "{}\n");
    const c3 = commitAll("followup lockfile after slice 2");

    // Neutral project/pipeline-state.json ONLY (no .claude/pipeline-state.json)
    put("project/pipeline-state.json", JSON.stringify({
      schema: "pipeline.state.v0",
      planApproved: true,
      activeFeature: { id: fid, planPath: `specs/${fid}/prd.md` },
      planSubmission: { featureId: fid, profile: "feature", specPath: `specs/${fid}/spec.md`, planPath: `specs/${fid}/prd.md` },
    }));
    const reqDecision = (row = "T1") => ({
      schema: "pipeline.critic-required-decision.v1",
      trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: row === "T1", guardrails: false, security: false } },
      appliedRow: row,
    });
    const skipDecision = () => ({
      schema: "pipeline.critic-skip-decision.v1",
      trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 0, riskClass: "low", riskFlag: false, diff: { mechanical: true, architecture: false, guardrails: false, security: false } },
      appliedRow: "T0",
    });
    const makeRecord = (taskId, commitSha, changedFiles, disposition) => JSON.stringify({
      schema: "pipeline.dispatch-record.v4",
      taskId,
      agentType: "goldfish-implementor",
      model: "flash",
      effort: "high",
      rulesetSha: "0.7.0",
      dispatcher: "Elephant",
      runner: "antigravity",
      candidateCommit: commitSha,
      resultSha256: sha256(`${taskId} done`),
      outcome: "completed",
      outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" },
      commits: [commitSha],
      log: [{ phase: "implement", toolUseCount: 1 }],
      report: { text: `${taskId} done`, changedFiles },
      ...disposition,
    });
    put("evidence/dispatch-record-slice-1.json", makeRecord("slice-1", c1, ["src/s1.mjs"], { criticRequired: reqDecision("T4") }));
    put("evidence/dispatch-record-slice-2.json", makeRecord("slice-2", c2, ["architecture/mod.md"], { criticRequired: reqDecision("T1") }));
    put("evidence/dispatch-record-slice-3.json", makeRecord("slice-3", c3, ["package-lock.json"], { criticSkip: skipDecision() }));

    const derived = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true } });
    assert.equal(derived.spec, `specs/${fid}/spec.md`, "reads neutral project/pipeline-state.json without .claude/pipeline-state.json");
    assert.equal(derived.candidate, c3);
    assert.equal(derived.base, base);
    assert.equal(derived.taskId, "slice-2", "prefers newest critic-required dispatch record in base..candidate over skipped HEAD record or placeholder");

    // mini-direct fallback when no dispatch record matches in base..candidate
    const fxMini = fixture("claude");
    try {
      const mGit = (...args) => spawnSync("git", ["-C", fxMini.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
      mkdirSync(join(fxMini.root, "specs/feat-mini/evidence"), { recursive: true });
      mkdirSync(join(fxMini.root, "project"), { recursive: true });
      mkdirSync(join(fxMini.root, "evidence"), { recursive: true });
      writeFileSync(join(fxMini.root, "specs/feat-mini/spec.md"), "# Mini Spec\n");
      const miniApprovalBody = `${JSON.stringify({ schema: "pipeline.mini-plan-approval-record.v1", featureId: "feat-mini", submission: { profile: "mini" } })}\n`;
      const miniApprovalSha = sha256(miniApprovalBody);
      const miniApprovalRel = `specs/feat-mini/evidence/mini-plan-approval-${miniApprovalSha}.json`;
      writeFileSync(join(fxMini.root, miniApprovalRel), miniApprovalBody);
      writeFileSync(join(fxMini.root, "specs/feat-mini/lifecycle.json"), JSON.stringify({
        schema: "pipeline.feature-package.v1", feature: { id: "feat-mini", rigor: 0 }, state: "approved",
        artifacts: [{ class: "candidate-evidence", path: miniApprovalRel, sha256: miniApprovalSha }],
      }));
      mGit("add", "."); mGit("commit", "-m", "init");
      const mBase = mGit("rev-parse", "HEAD").stdout.trim();
      writeFileSync(join(fxMini.root, "specs/feat-mini/spec.md"), "# Mini Spec v2\n");
      mGit("add", "."); mGit("commit", "-m", "edit");
      const mCand = mGit("rev-parse", "HEAD").stdout.trim();
      writeFileSync(join(fxMini.root, "project/pipeline-state.json"), JSON.stringify({
        schema: "pipeline.state.v0", planApproved: true,
        activeFeature: { id: "feat-mini" },
        planSubmission: { featureId: "feat-mini", profile: "mini", specPath: "specs/feat-mini/spec.md" },
      }));
      const miniDerived = mod.deriveAutoRoundInputs({ root: fxMini.root, runner: "claude", options: { root: fxMini.root, auto: true, base: mBase, candidate: mCand } });
      assert.equal(miniDerived.taskId, "mini-direct-feat-mini", "falls back to mini-direct when no dispatch record matches");
    } finally { cleanup(fxMini); }

    // prepareCriticRound resolves <FILL taskId> from reviewAdmissionTaskIds.matching on multi-slice features before critic-r-<8hex>
    const multiHost = {
      usageRepair: () => "usage",
      stopped: (verb, step, info) => ({ status: "stopped", verb, step, stop: info }),
      outcome: (verb, status, extra = {}) => ({ verb, status, ...extra }),
      criticArgv: () => ["critic"],
      lastJson: () => null,
      prepareCriticDispatch: (opts) => {
        mkdirSync(join(fx.root, "scratch", "critic-briefing", "multi-f"), { recursive: true });
        writeFileSync(join(fx.root, "scratch", "req-multi.json"), JSON.stringify({
          packetId: PACKET_ID,
          taskId: "<FILL taskId: several dispatch records match>",
          sessionId: "<FILL sessionId: s>",
          verdictPath: "<FILL verdictPath: v>",
          review: { base, candidate: c3 },
          route: { routeId: "<FILL>", runner: "<FILL>", adapter: "<FILL>", provider: "<FILL>", modelTier: "<FILL>", effortTier: "<FILL>" },
        }));
        writeFileSync(join(fx.root, "scratch", "critic-briefing", "multi-f", "critic.briefing.md"), "briefing");
        return {
          status: "ready", candidate: opts.candidate,
          next: {
            requestPath: "scratch/req-multi.json",
            briefings: [{ path: "scratch/critic-briefing/multi-f/critic.briefing.md", entryId: null }],
            taskIdResolution: { status: "unresolved", candidateTaskIds: ["slice-1", "slice-2"] },
            agyNativeRequests: [{ suggestedRequestPath: "scratch/critic-briefing/multi-f/critic.agy-request.json", request: { packets: [{ prompt: "p" }] } }],
          },
        };
      },
    };
    const multiPrepared = prepareCriticRound(
      { root: fx.root, spec: `specs/${fid}/spec.md`, base, candidate: c3, modelId: "flash", effort: "high", routeId: "session-critic", adapter: "session-functional-equivalent", provider: "google" },
      { env: { ANTIGRAVITY_AGENT: "1" }, admitCli: () => ({ exitCode: 0, output: { status: "admitted" } }) },
      multiHost,
    );
    assert.equal(multiPrepared.status, "ready", JSON.stringify(multiPrepared));
    const writtenReq = JSON.parse(readFileSync(join(fx.root, "scratch", "req-multi.json"), "utf8"));
    assert.equal(writtenReq.taskId, "slice-2", "resolves <FILL taskId> from matching dispatch records before falling back to critic-r-<8hex>");
  } finally { cleanup(fx); }
});

test("C110-B4c: prepareCriticLabelEvidence stops early with CCA-REQUESTED-MODE before running tests when a prior Critic round is registered", async () => {
  const { prepareCriticLabelEvidence } = await import("../scripts/critic-round-cli.mjs");
  let stepCalls = 0;
  const manifest = JSON.stringify({
    schema: "pipeline.feature-package.v1",
    artifacts: [{ class: "candidate-evidence", path: "specs/f/evidence/critic-lineage-r1.json" }],
  });
  const lineage = JSON.stringify({ schema: "pipeline.critic-review-lineage.v2", course: { reviewRound: 1 }, candidateCommit: "a".repeat(40) });
  const files = new Map([
    [join("/repo", "specs/f/lifecycle.json"), manifest],
    [join("/repo", "specs/f/evidence/critic-lineage-r1.json"), lineage],
  ]);
  const res = prepareCriticLabelEvidence({
    root: "/repo", spec: "specs/f/spec.md", base: "a".repeat(40), candidate: "b".repeat(40),
    guardrails: [], evidencePaths: [], allowMissingVerify: false,
    priorCritic: undefined, deltaRequest: undefined, label: "full-test-suite-r2", command: ["node", "--test"], verb: "critic-round",
    exists: (p) => files.has(p),
    readFile: (p) => files.get(p),
    run: () => { throw new Error("git should not run"); },
    step: () => { stepCalls += 1; return { exit: 0 }; },
    stopCritic: () => { throw new Error("stopCritic should not run"); },
    stopped: (verb, step, stop) => ({ status: "stopped", verb, step, stop }),
    outcome: () => ({ status: "ready" }),
    commitStepFor: () => ({}), criticArgv: () => [], input: {}, selfPath: "prepare-dispatch.mjs", shellWord: String, asReason: String, gitOutput: () => "",
  });
  assert.equal(res.status, "stopped");
  assert.equal(res.stop.code, "CCA-REQUESTED-MODE");
  assert.equal(stepCalls, 0, "must NOT execute verify or diagnostic commands before rejecting plain round 2+ label");
  assert.match(res.stop.repair, /--auto|--delta|critic-delta-round\.mjs/u);
});

test("C110-B2: deriveCriticAddenda with onlyPacketId+ownRangeOnly returns empty fail-safely when no packet matches and closeCriticRound wires both options", async () => {
  const { deriveCriticAddenda } = await import("../scripts/close-coordinator-support.mjs");
  const fx = fixture("claude");
  try {
    const res = deriveCriticAddenda(fx.root, ["slice-r1"], { failOnWriteError: false, onlyPacketId: "a".repeat(32), ownRangeOnly: true });
    assert.deepEqual(res, { written: [], commitPaths: [] });
    const cliSource = readFileSync(new URL("../scripts/critic-round-cli.mjs", import.meta.url), "utf8");
    assert.match(cliSource, /deriveCriticAddenda\(root,\s*coverage\.requiredTaskIds,\s*\{\s*failOnWriteError:\s*false,\s*onlyPacketId:\s*state\.packetId,\s*ownRangeOnly:\s*true\s*\}\)/u);
  } finally { cleanup(fx); }
});

test("C110-CX109-6: prepareCriticLabelEvidence fails fast with CBB-EVIDENCE-UNTRACKED before running tests when explicit --evidence exists only untracked on disk", async () => {
  const { prepareCriticLabelEvidence } = await import("../scripts/critic-round-cli.mjs");
  const fx = fixture("claude");
  try {
    const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
    mkdirSync(join(fx.root, "specs/f"), { recursive: true });
    writeFileSync(join(fx.root, "specs/f/spec.md"), "# Spec\n");
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "init").status, 0);
    const candidate = git("rev-parse", "HEAD").stdout.trim();
    mkdirSync(join(fx.root, "scratch"), { recursive: true });
    writeFileSync(join(fx.root, "scratch/untracked-verify.json"), "{}\n");
    let stepCalls = 0;
    const res = prepareCriticLabelEvidence({
      root: fx.root, spec: "specs/f/spec.md", base: candidate, candidate, guardrails: [], evidencePaths: ["scratch/untracked-verify.json"], allowMissingVerify: false,
      priorCritic: undefined, deltaRequest: undefined, label: "r1-check", command: ["node", "--test"], verb: "critic-round",
      exists: existsSync, readFile: readFileSync, run: () => { throw new Error("git mock should not run"); },
      step: () => { stepCalls += 1; return { exit: 0 }; }, stopCritic: () => { throw new Error("stopCritic should not run"); },
      stopped: (verb, step, stop) => ({ status: "stopped", verb, step, stop }), outcome: () => ({ status: "ready" }),
      commitStepFor: () => ({}), criticArgv: () => [], input: {}, selfPath: "prepare-dispatch.mjs", shellWord: String, asReason: String, gitOutput: () => "",
    });
    assert.equal(res.status, "stopped");
    assert.equal(res.stop.code, "CBB-EVIDENCE-UNTRACKED");
    assert.equal(stepCalls, 0, "must fail fast BEFORE running verify or diagnostic checks");
    assert.match(res.stop.reason, /scratch\/untracked-verify\.json/u);
  } finally { cleanup(fx); }
});

test("C110-OPT-1: closeCriticRound writes a unique per-packet GIT-03 commit message file under scratch/commit-msg/lineage-<8hex>.txt and references -F in lineage.commitInstruction", async () => {
  const mod = await lib();
  const { closeCriticRound } = await import("../scripts/critic-round-cli.mjs");
  const fx = fixture("codex");
  try {
    assert.equal(issue(fx, verdict({ pass: true, findings: [] })).status, "issued");
    mkdirSync(join(fx.root, "scratch"), { recursive: true });
    writeFileSync(join(fx.root, "scratch", "req.json"), JSON.stringify({ packetId: PACKET_ID, verdictPath: "scratch/out-verdict.json" }));
    mod.writeRoundState(fx.root, "f-opt1", round({ packetId: PACKET_ID, requestPath: "scratch/req.json" }));
    const host = { usageRepair: () => "usage", stopped: (verb, step, stop, code) => ({ status: "stopped", verb, step, stop: { code, ...stop } }), outcome: (verb, status, extra = {}) => ({ verb, status, ...extra }) };
    const closed = closeCriticRound({ root: fx.root, folder: "f-opt1" }, {
      recordedOutcome: () => null,
      finalizeCli: () => ({ exitCode: 0, output: { status: "completed", packetId: PACKET_ID, paths: [], lineage: { status: "written", commitPaths: ["specs/f/lifecycle.json", "specs/f/evidence/critic-lineage-x.json"], commitMessageHint: "chore(evidence): register Critic lineage review-1 of f", commitInstruction: "Commit these paths." } } }),
    }, host);
    const shortId = PACKET_ID.slice(0, 8);
    assert.equal(closed.status, "ready", JSON.stringify(closed));
    assert.equal(closed.commitMessageFile, `scratch/commit-msg/lineage-${shortId}.txt`);
    assert.equal(closed.lineage.commitMessageFile, `scratch/commit-msg/lineage-${shortId}.txt`);
    assert.match(closed.lineage.commitInstruction, new RegExp(`-F scratch/commit-msg/lineage-${shortId}\\.txt`, "u"));
    assert.match(readFileSync(join(fx.root, closed.commitMessageFile), "utf8"), /^chore\(evidence\): register Critic lineage review-1 of f\n\nAI-Assisted: true\nDispatch: stage-0 \(elephant\)\n$/u);
  } finally { cleanup(fx); }
});

test("C110-AGY109-1: deriveAutoRoundInputs reads v2 candidate.commit lineage, prunes stale R2 paths on R3, resolves delta candidate, and prepareCriticDispatch stops early with null flags", async () => {
  const mod = await lib();
  const { prepareCriticDispatch } = await import("../scripts/prepare-dispatch.mjs");
  const fx = fixture("antigravity");
  try {
    for (const d of ["project", "specs/feat-v2/evidence", "src"]) mkdirSync(join(fx.root, d), { recursive: true });
    writeFileSync(join(fx.root, "specs/feat-v2/spec.md"), "# Spec\n");
    writeFileSync(join(fx.root, "specs/feat-v2/prd.md"), "# PRD\n");
    writeFileSync(join(fx.root, "src/a.mjs"), "export const a = 1;\n");
    writeFileSync(join(fx.root, "src/b.mjs"), "export const b = 1;\n");
    const git = (...args) => spawnSync("git", ["-C", fx.root, "-c", "user.name=T", "-c", "user.email=t@x.invalid", ...args], { encoding: "utf8" });
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-m", "r1").status, 0);
    const r1 = git("rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(fx.root, "src/a.mjs"), "export const a = 2;\n");
    assert.equal(git("add", "src/a.mjs").status, 0);
    assert.equal(git("commit", "-m", "r2").status, 0);
    const r2 = git("rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(fx.root, "src/b.mjs"), "export const b = 2;\n");
    assert.equal(git("add", "src/b.mjs").status, 0);
    assert.equal(git("commit", "-m", "r3").status, 0);
    const r3 = git("rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(fx.root, "project/pipeline-state.json"), JSON.stringify({ activeFeature: { id: "feat-v2", planPath: "specs/feat-v2/prd.md" }, planSubmission: { featureId: "feat-v2", specPath: "specs/feat-v2/spec.md", planPath: "specs/feat-v2/prd.md" } }));
    const writeManifest = (arts) => writeFileSync(join(fx.root, "specs/feat-v2/lifecycle.json"), JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "feat-v2" }, artifacts: arts }));
    const writeLin = (n, commit) => writeFileSync(join(fx.root, `specs/feat-v2/evidence/critic-lineage-r${n}.json`), JSON.stringify({ schema: "pipeline.critic-review-lineage.v2", candidate: { commit, tree: "0".repeat(40) }, course: { reviewRound: n } }));
    writeManifest([{ class: "candidate-evidence", path: "specs/feat-v2/evidence/critic-lineage-r1.json" }]);
    writeLin(1, r1);
    const r2Derived = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, candidate: r2 } });
    assert.equal(r2Derived.base, r1);
    assert.equal(r2Derived.delta, true);
    assert.equal(r2Derived.effort, "medium");
    assert.equal(r2Derived.modelId, "gemini-4-neon-high", "C114 P1-B: Antigravity --auto derives default critic_normal modelId when omitted");
    assert.equal(mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true, candidate: r2, modelId: "gemini-4-carbon-high" } }).modelId, "gemini-4-carbon-high", "explicit --model-id wins on Antigravity");
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(fx.root, r2Derived.deltaInput), "utf8")).pathInvariantMap), ["src/a.mjs"]);
    writeManifest([{ class: "candidate-evidence", path: "specs/feat-v2/evidence/critic-lineage-r1.json" }, { class: "candidate-evidence", path: "specs/feat-v2/evidence/critic-lineage-r2.json" }]);
    writeLin(2, r2);
    const r3Derived = mod.deriveAutoRoundInputs({ root: fx.root, runner: "antigravity", options: { root: fx.root, auto: true }, resolveDeltaCandidate: () => r3 });
    assert.equal(r3Derived.base, r2);
    assert.equal(r3Derived.candidate, r3);
    assert.equal(r3Derived.delta, true);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(fx.root, r3Derived.deltaInput), "utf8")).pathInvariantMap), ["src/b.mjs"]);
    let ranCommands = 0;
    const earlyStop = prepareCriticDispatch({ root: fx.root, spec: "specs/feat-v2/spec.md", base: r2, candidate: r3, label: "full-test-suite-r3", command: ["node", "--test"] }, { runCommand: () => { ranCommands += 1; return { status: 0, stdout: "", stderr: "" }; } });
    assert.equal(earlyStop.status, "stopped");
    assert.equal(earlyStop.stop.code, "CCA-REQUESTED-MODE");
    assert.equal(ranCommands, 0);
  } finally { cleanup(fx); }
});
