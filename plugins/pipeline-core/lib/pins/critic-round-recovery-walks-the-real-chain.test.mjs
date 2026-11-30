// SPDX-License-Identifier: SUL-1.0
// C72 W2-K1 (criterion AC-264) pin: the recovery of a Critic round is wired, and no refusal of the "no Source return" family offers a route its own runner refuses.
// The whole chain (failure, recovery, finalized receipt) runs in scripts/session-critic-finalizer.test.mjs against the real finalizer; this pin holds the wiring and the texts.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { PACKET_SCHEMA, SESSION_PACKET_BINDING_SCHEMA, bindingsFor, canonicalJson, recordBody, sha256 } from "../critic-packet-preflight-read.mjs";
import { collectRoundVerdict } from "../critic-round.mjs";
import { criticNoRecordRoute, criticVerdictStopText } from "../dispatch-budget-notice.mjs";
import { runCriticSplitMergeCli } from "../../scripts/critic-split-merge.mjs";

const PLUGIN = fileURLToPath(new URL("../..", import.meta.url));
const PACKET_ID = "7".repeat(32);

const PLAIN_PACKET_ID = "8".repeat(32);

function packetFixture() {
  const root = mkdtempSync(join(tmpdir(), "critic-recovery-pin-"));
  assert.equal(spawnSync("git", ["-C", root, "init", "-q", "-b", "main"]).status, 0);
  const controlRoot = join(root, ".git", "agent-pipeline", "critic-packets");
  mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
  chmodSync(join(root, ".git", "agent-pipeline"), 0o700);
  chmodSync(controlRoot, 0o700);
  const packetDir = join(controlRoot, PACKET_ID);
  mkdirSync(packetDir, { mode: 0o700 });
  const packet = { schema: PACKET_SCHEMA, packetId: PACKET_ID, diffPaths: [], governance: {}, route: { runner: "claude", adapter: "session-functional-equivalent" },
    request: { sessionBinding: { schema: SESSION_PACKET_BINDING_SCHEMA, sessionId: "session-pin-1", preflightSha256: "a".repeat(64), assurance: "functional-equivalent-read-only; OS isolation not asserted", freshContext: true, historyInherited: false, mayDelegate: false } } };
  packet.bindings = bindingsFor(packet);
  const packetDigest = sha256(canonicalJson(packet));
  const put = (name, value) => writeFileSync(join(packetDir, name), canonicalJson(value), { mode: 0o600 });
  put("packet.json", packet);
  put("state.json", recordBody(packet, 2, "0".repeat(64), "claimed", {}, new Date().toISOString()));
  put("claim.json", { packetDigest, timestamp: new Date().toISOString() });
  put("session-admission.json", { packetId: PACKET_ID, packetDigest, sessionId: "session-pin-1", splitSha256: "d".repeat(64) });
  // a second, non-split packet: the one a Claude round without a Source return refuses with CRR-NO-RECORD
  mkdirSync(join(controlRoot, PLAIN_PACKET_ID), { mode: 0o700 });
  return { root };
}

test("C72-K1 pin: the Critic stop check is its own SubagentStop entry and the Source return stays with the host entry", () => {
  const groups = JSON.parse(readFileSync(join(PLUGIN, "hooks", "hooks.json"), "utf8")).hooks.SubagentStop;
  const commands = groups.flatMap((group) => group.hooks.map((hook) => hook.command));
  assert.ok(commands.some((command) => command.includes("hooks/critic-verdict-stop-check.mjs") && !command.includes("--runner")), "the stop check is registered, for Claude only");
  assert.ok(commands.some((command) => command.includes("hooks/native-goldfish-host.mjs") && command.includes("--runner claude")), "the entry that issues the Source return is still registered");
});

test("C72-K1 pin: every refusal of the no-record family names the recovery close, the generated resume and the last resort, and none names a route Claude refuses", () => {
  const fx = packetFixture();
  try {
    const merge = runCriticSplitMergeCli(["--root", fx.root, "--packet", PACKET_ID]);
    const body = JSON.parse(merge.stderr);
    assert.equal(body.code, "CSM-PACKET-NO-RECORDS");
    const noRecord = collectRoundVerdict({ root: fx.root, round: { schema: "pipeline.critic-round.v1", packetId: PLAIN_PACKET_ID, requestPath: "scratch/r.json", briefings: ["scratch/b.md"], runner: "claude", createdAt: "2026-11-30T10:00:00.000Z" } });
    assert.equal(noRecord.code, "CRR-NO-RECORD");
    for (const [code, message] of [[body.code, body.message], [noRecord.code, noRecord.message]]) {
      assert.match(message, /identical critic-round close command again/u, code);
      assert.match(message, /dispatch-budget-grant\.mjs/u, code);
      assert.match(message, /Grant digest .* is recorded as a repair resume/u, `${code}: the shape of the generated text`);
      assert.match(message, /last resort/u, code);
      assert.doesNotMatch(message, /--message-file|pass it as the message file/u, `${code}: Claude refuses --message-file`);
    }
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C72-K1 pin: CLOSE-CRITIC-EVIDENCE-MISSING names the consumed receipts (packet, reviewed candidate, receipt digest) an addendum binds to", () => {
  const source = readFileSync(join(PLUGIN, "scripts", "close-coordinator.mjs"), "utf8");
  assert.match(source, /function receiptDigestNote\(root\)/u);
  assert.match(source, /write one by hand only for a record the close left in this list\$\{receiptDigestNote\(root\)\}/u, "the digest note is part of the refusal message");
  assert.match(source, /criticReceiptSha256\}/u);
});

// C73 G8 (B8 residual, AC-264), MEASURED: the refreeze hint of a lapsed override window is built from the plan's own request (script, root, request digest) and nothing a feature owns, so a second
// feature's plan names its own command and never the earlier one; no caller of the core check leaves the hint out. Nothing needed repairing, so this pin holds the measurement.
test("C73-G8 (B8) the refreeze hint of an expired plan is the exact command of that plan's own request, for a second feature too, and every caller of the check hands it over", async () => {
  const { assertPlanNotExpired } = await import("../human-guard-override-c34-4-core.mjs");
  const { refreezeInstruction } = await import("../human-guard-override-c34-3-core.mjs");
  const expired = { expiresAt: "2020-01-01T00:00:00.000Z" };
  const refused = (sha, root) => { try { assertPlanNotExpired(expired, Date.now(), refreezeInstruction({ scriptPath: "/p/scripts/guard-human-override.mjs", root, requestSha256: sha })); } catch (error) { return error; } return null; };
  const first = refused("a".repeat(64), "/work/feature-one");
  const second = refused("b".repeat(64), "/work/feature-two");
  for (const [error, sha, root] of [[first, "a", "/work/feature-one"], [second, "b", "/work/feature-two"]]) {
    assert.equal(error?.code, "HGO-EXPIRED");
    assert.match(error.message, new RegExp(`refreeze-plan --repo ${root} --request-sha256 ${sha.repeat(64)}`, "u"), "the exact refreeze command of this request");
  }
  assert.doesNotMatch(second.message, /feature-one|a{64}/u, "nothing of the earlier feature's plan carries over");
  const callers = ["human-guard-override-c34-7-core.mjs", "human-guard-override-c34-6-core.mjs"].map((name) => readFileSync(join(PLUGIN, "lib", name), "utf8"));
  assert.equal([...callers[0].matchAll(/assertPlanNotExpired\(planned, nowMs, refreezeInstruction\(/gu)].length, 2, "both arming routes pass the hint");
  assert.match(callers[1], /assertPlanNotExpired\(persisted,nowMs\); \} catch \(error\) \{ if \(error\?\.code === "HGO-EXPIRED"\) fail\("HGO-EXPIRED", `\$\{error\.message\}\$\{refreezeInstruction\(refreeze\)\}`\)/u, "the refreeze route appends it");
});

test("C72-K1 pin: the text the stop check re-prompts with and the text of the grant route ask for the same final message", () => {
  for (const code of ["CSM-CHILD-MISSING", "CSM-CHILD-INVALID"]) {
    const text = criticVerdictStopText({ code });
    assert.match(text, /reply with the same review conclusion as ONE final message that ends in the fenced JSON verdict object of the required verdict schema and nothing after it/u, code);
    assert.doesNotMatch(text, /findings|PASS|FAIL|pass true/iu, "the generated text says nothing about the review");
  }
  assert.equal(criticVerdictStopText({ code: "CSM-UNKNOWN" }), null, "a code outside the closed set has no text");
});
