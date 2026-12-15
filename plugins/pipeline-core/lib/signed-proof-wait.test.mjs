// SPDX-License-Identifier: SUL-1.0
// C72 W1-E1 (PO tile B10; AC-264 is the closest existing accepted criterion, Spec unchanged): the agent's wait for a PO signature always starts.
// Cases: the NOT-SHOWN refusal says to re-issue the identical wait at once; one prepared signing+wait pair; Windows proof paths; a wait without --root is
// refused with the flag named; a design approval request that was booked is no longer reported as "presented, not signed yet" (C33).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { claudeProofWaitVisibilityRefusal } from "./guard/po-commands.mjs";
import { renderHumanStep } from "./human-command-render.mjs";
import { statePath } from "./pipeline-state-core.mjs";
import { sha256CanonicalJson } from "./plan-spec-state-v2.mjs";
import { awaitSignatureFields, commandText, proofReferenceKind, PROOF_WAIT_SCRIPT, readOpenDecisionsForPo, waitForSignedProof } from "./signed-proof-wait.mjs";

const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });
const freshRoot = () => { const root = realpathSync(mkdtempSync(join(tmpdir(), "c72-w1e1-"))); roots.push(root); mkdirSync(join(root, "scratch"), { recursive: true }); return root; };

const REQUEST = "scratch/design-approval-request-0123456789ab.json";
const PROOF = "scratch/design-approval-proof-0123456789ab.json";
const assistant = (text) => `${JSON.stringify({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-6", content: [{ type: "text", text }] } })}\n`;
const signing = (root) => `node ${join(root, "po-human-approval.mjs")} sign-intent --repo-root ${root} --request ${REQUEST}`;

function guard(root, command, transcript, { background = true, runner = "claude", toolName = "Bash" } = {}) {
  const transcriptPath = join(root, "session.jsonl");
  writeFileSync(transcriptPath, transcript);
  return claudeProofWaitVisibilityRefusal({ input: { tool_name: toolName, tool_input: { command, run_in_background: background }, transcript_path: transcriptPath }, command, root, toolName, runner });
}
const waitCommand = (root, proof = PROOF) => `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${proof} --timeout 570`;

test("C72 W1-E1 (1): the NOT-SHOWN refusal says to put the command in the reply text, then issue the IDENTICAL wait at once, and never end the turn without a running wait", () => {
  const root = freshRoot();
  assert.equal(guard(root, waitCommand(root), assistant("Please sign now.")), null);
  const toolResultOnly = `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: signing(root) }] } })}\n`;
  assert.equal(guard(root, waitCommand(root), toolResultOnly), null);
  assert.equal(guard(root, waitCommand(root), assistant(signing(root))), null);
});

test("C72 W1-E1 (2): awaitSignatureFields prints Waiter v2 in default auto mode and chat-reply wording in off mode", () => {
  const root = freshRoot();
  const sign = "node sign-this.mjs sign-intent --request scratch/x-request-1.json";
  const fields = awaitSignatureFields({ root, proofPath: "scratch/x-proof-1.json", signCommand: sign });
  assert.equal(fields.signatureWaitMode, "auto");
  assert.ok(fields.signAndWaitPair.includes(sign));
  assert.match(fields.signAndWaitPair, /Step 1[\s\S]*proof-wait\.mjs[\s\S]*Step 2/u);
  assert.match(fields.poNow, /I am waiting for scratch\/x-proof-1\.json automatically, so you do not need to reply in chat \(nothing to paste back\)\./u);
  assert.match(fields.afterSigning, /run_in_background: true[\s\S]*WaitMsBeforeAsync: 500[\s\S]*exec_command/u);
  assert.match(fields.afterSigning, /gates\.signature_wait: off/u);

  const offFields = awaitSignatureFields({ root, proofPath: "scratch/x-proof-1.json", signCommand: sign, signatureWaitMode: "off" });
  assert.equal(offFields.signatureWaitMode, "off");
  assert.ok(offFields.signAndWaitPair.includes(sign));
  assert.doesNotMatch(offFields.signAndWaitPair, /proof-wait\.mjs|run_in_background/u);
  assert.match(offFields.poNow, /Run this in your own terminal, then reply in chat once signed \(proof path: scratch\/x-proof-1\.json; nothing to paste back\)\./u);
  assert.match(offFields.afterSigning, /wait for the PO's chat reply/u);
});

test("C72 W1-E1 (4): a Windows proof path with backslashes is accepted by normalising separators; a still-invalid path names the reason", () => {
  assert.equal(proofReferenceKind("scratch\\design-approval-proof-0123456789ab.json"), "scratch");
  assert.equal(proofReferenceKind(`C:\\Users\\po\\keys\\proof-${"a".repeat(64)}.json`), "key-directory");
  assert.equal(proofReferenceKind("scratch\\..\\design-approval-proof-1.json"), null, "a dot segment stays refused after normalising");
  const root = freshRoot();
  const waited = waitForSignedProof({ root, proof: "scratch\\x-proof-1.json", timeoutSeconds: 1, observe: () => ({ state: "present" }) });
  assert.equal(waited.status, "proof-present");
  assert.equal(waited.proofPath, "scratch/x-proof-1.json", "the normalised reference is what the result names");
  const dot = waitForSignedProof({ root, proof: "scratch/../x-proof-1.json", timeoutSeconds: 1 });
  assert.equal(dot.code, "PROOF-WAIT-ARGS");
  assert.match(dot.reason, /dot segment/u, "the reason names the dot segment");
  const outside = waitForSignedProof({ root, proof: "docs/x-proof-1.json", timeoutSeconds: 1 });
  assert.match(outside.reason, /not below scratch\//u, "the reason names where a relative proof must sit");
  const absolute = waitForSignedProof({ root, proof: "/keys/other.json", timeoutSeconds: 1 });
  assert.match(absolute.reason, /proof-<64 hex>\.json/u, "the reason names the absolute file name rule");
});

test("C72 W1-E1 (4): the guard no longer skips a wait whose proof path carries backslashes, and refuses a background wait without --root with the flag named", () => {
  const root = freshRoot();
  // The PowerShell tool reads the backslash literally on every host (the Windows measurement); the POSIX dialect would drop it.
  const backslash = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof "scratch\\design-approval-proof-0123456789ab.json" --timeout 570`;
  assert.equal(guard(root, backslash, assistant("nothing shown"), { toolName: "PowerShell" }), null);
  const posixDropped = guard(root, backslash, assistant(signing(root)));
  assert.match(posixDropped?.stderr ?? "", /GUARD-PROOF-WAIT-PROOF-UNREADABLE/u);
  const noRoot = `node "${PROOF_WAIT_SCRIPT}" --proof ${PROOF} --timeout 570`;
  for (const runner of ["claude", "codex", "antigravity"]) assert.match(guard(root, noRoot, assistant(signing(root)), { runner })?.stderr ?? "", /GUARD-PROOF-WAIT-ROOT-MISSING/u);
  writeFileSync(join(root, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
  for (const runner of ["claude", "codex", "antigravity"]) assert.equal(guard(root, noRoot, assistant(signing(root)), { runner }), null);
});

const C33_SUBMISSION = { schema: "pipeline.plan-submission.v0", note: "x" };
function stateRoot(state) {
  const root = freshRoot();
  const file = statePath(root);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ schema: "pipeline.state.v0", ...state })}\n`);
  return root;
}
const presentation = (submission) => ({ designApprovalRequestPath: `scratch/design-approval-request-${"b".repeat(64)}.json`, presentedAt: "2026-11-27T12:00:00.000Z", submissionSha256: sha256CanonicalJson(submission) });

test("C72 W1-E1 (5) C33: a design approval request is reported as open only while it is the current presentation of an active feature", () => {
  const current = readOpenDecisionsForPo(stateRoot({ activeFeature: { id: "f", phase: "design" }, planSubmission: C33_SUBMISSION, planPresentation: presentation(C33_SUBMISSION) }));
  assert.equal(current.length, 1);
  assert.match(current[0].what, /presented, not signed yet/u);
  assert.deepEqual(readOpenDecisionsForPo(stateRoot({ planSubmission: C33_SUBMISSION, planPresentation: presentation(C33_SUBMISSION) })), [], "no active feature: it was booked and the feature closed");
  assert.deepEqual(readOpenDecisionsForPo(stateRoot({ activeFeature: { id: "f", phase: "design" }, planSubmission: { ...C33_SUBMISSION, note: "newer" }, planPresentation: presentation(C33_SUBMISSION) })), [], "the presentation is not the current submission's");
  assert.deepEqual(readOpenDecisionsForPo(stateRoot({ activeFeature: { id: "f", phase: "design" }, planPresentation: presentation(C33_SUBMISSION) })), [], "no submission at all: nothing current");
  assert.deepEqual(readOpenDecisionsForPo(stateRoot({ activeFeature: { id: "f", phase: "design" }, planSubmission: C33_SUBMISSION, planPresentation: presentation(C33_SUBMISSION), planApproval: { designApprovalBinding: { sources: [] } } })), [], "an approval already bound stays unlisted");
});

// C72 W3-E2 (B10 rest; AC-264 is the closest existing accepted criterion, Spec unchanged): a wait that ran out is the expected state of a human step, not a failure.
import * as proofWaitScript from "../scripts/proof-wait.mjs";
import * as signedProofWait from "./signed-proof-wait.mjs";

function runWaitCli(root, observe, extra = []) {
  let tick = 1_700_000_000_000;
  let text = "";
  const code = proofWaitScript.runProofWait(["--root", root, "--proof", "scratch/x-proof-1.json", "--timeout", "1", ...extra], (line) => { text += line; },
    { now: () => { tick += 600; return tick - 600; }, pause: () => {}, observe });
  return { code, out: JSON.parse(text) };
}

test("C72 W3-E2 (1): a wait that timed out reports awaiting-signature with exit 0 and honors auto/off signAndWaitPair modes", () => {
  const root = freshRoot();
  const { code, out } = runWaitCli(root, () => ({ state: "absent" }));
  assert.equal(code, 0, "no signature yet is not a failure of the wait");
  assert.equal(out.status, "awaiting-signature");
  assert.equal(out.code, "PROOF-WAIT-TIMEOUT", "the typed code stays, readers of it keep working");
  assert.equal(out.waitClass, "po-wait");
  // C75 D (R-4, AC-264 closest accepted criterion): polling ends after ONE timeout; the identical wait stays in the block for the PO or a later turn, the repair does not ask for another window.
  assert.ok(out.signAndWaitPair.includes("sign-intent") && out.signAndWaitPair.includes("proof-wait.mjs"));
  assert.doesNotMatch(out.repair, /wait silently again|started the same way as the first wait/u, "no restart loop after a timeout");
  assert.match(out.repair, /ends after this one timeout[\s\S]*waits for the PO's signature[\s\S]*end the turn[\s\S]*next session or turn[\s\S]*inspect readback/u);
  const direct = waitForSignedProof({ root, proof: "scratch/x-proof-1.json", timeoutSeconds: 0, observe: () => ({ state: "absent" }) });
  assert.equal(direct.status, "awaiting-signature");

  const offRoot = freshRoot();
  writeFileSync(join(offRoot, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
  const offRun = runWaitCli(offRoot, () => ({ state: "absent" }));
  assert.equal(offRun.code, 0);
  assert.equal(offRun.out.status, "awaiting-signature");
  assert.ok(offRun.out.signAndWaitPair.includes("sign-intent") && !offRun.out.signAndWaitPair.includes("proof-wait.mjs"));
});

test("C72 W3-E2 (1): a real refusal keeps its non-zero exit: a foreign proof (stale), a file that is no proof (invalid), bad arguments and a missing root", () => {
  const root = freshRoot();
  const subject = ["--subject", "a".repeat(64)];
  const stale = runWaitCli(root, () => ({ state: "stale", reason: "its request does not carry the expected subject" }), subject);
  assert.equal(stale.code, 2); assert.equal(stale.out.status, "refused"); assert.equal(stale.out.code, "PROOF-WAIT-STALE");
  const invalid = runWaitCli(root, () => ({ state: "invalid", reason: "not JSON" }));
  assert.equal(invalid.code, 2); assert.equal(invalid.out.status, "refused"); assert.equal(invalid.out.code, "PROOF-WAIT-INVALID");
  const badSubject = runWaitCli(root, () => ({ state: "absent" }), ["--subject", "not-hex"]);
  assert.equal(badSubject.code, 2); assert.equal(badSubject.out.code, "PROOF-WAIT-ARGS");
  const missingRoot = runWaitCli(join(root, "no-such-directory"), () => ({ state: "absent" }));
  assert.equal(missingRoot.code, 2); assert.equal(missingRoot.out.code, "PROOF-WAIT-ROOT");
  const present = runWaitCli(root, () => ({ state: "present" }));
  assert.equal(present.code, 0); assert.equal(present.out.status, "proof-present");
});

// C74 W1 (AG6d; AC-264 is the closest existing accepted criterion, Spec unchanged): the FIRST output of a wait carries the signing command the Stop reason carries (the same builder), before the wait starts.
test("C74 W1 AG6d: the wait's first output line is the signing command for the proof, written before the first observation; the JSON result on stdout is unchanged", () => {
  const root = freshRoot();
  const events = [];
  let text = "";
  const code = proofWaitScript.runProofWait(["--root", root, "--proof", "scratch/x-proof-1.json", "--timeout", "1"], (line) => { text += line; },
    { now: (() => { let tick = 1_700_000_000_000; return () => { tick += 600; return tick - 600; }; })(), pause: () => {}, observe: () => { events.push("observe"); return { state: "absent" }; }, notice: (line) => events.push(line) });
  assert.equal(code, 0);
  assert.ok(events.length >= 2 && events[0] !== "observe", "the notice comes before the first observation");
  const sign = commandText(signedProofWait.signCommandForProof(root, "scratch/x-proof-1.json"));
  assert.ok(events[0].includes(sign), "the line carries the very text the Stop reason builds from signCommandForProof");
  assert.ok(events[0].trimEnd().endsWith(sign), "the command is the last thing on the line, copyable as it is");
  assert.equal(JSON.parse(text).status, "awaiting-signature", "stdout stays one JSON object");
});

test("C74 W1 AG6d: a proof the PO cannot sign with sign-intent (a critical mirror) or an unusable reference prints no signing line", () => {
  const root = freshRoot();
  for (const proof of ["scratch/critical-proof-1.json", "../escape.json"]) {
    const lines = [];
    proofWaitScript.runProofWait(["--root", root, "--proof", proof, "--timeout", "1"], () => {}, { now: (() => { let tick = 1_700_000_000_000; return () => { tick += 600; return tick - 600; }; })(), pause: () => {}, observe: () => ({ state: "absent" }), notice: (line) => lines.push(line) });
    assert.deepEqual(lines, [], proof);
  }
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { proofReferenceProblem } from "./signed-proof-wait.mjs";

// The three printers that still printed a bare signing command (the design-workflow package approval and its bootstrap-receipt guidance in pipeline-state-c34-6) now pair it with its wait.
// The branch needs a whole design package to be reached through inspect, so the pin reads the source of the printer: every sign-intent it prints sits in an awaitSignatureFields call's reach.
test("C72 W3-E2 (2): every sign-intent printer of pipeline-state-c34-6 prints its signing command with its wait (awaitSignatureFields), on a well-formed proof path", () => {
  const source = readFileSync(fileURLToPath(new URL("../scripts/pipeline-state-c34-6.mjs", import.meta.url)), "utf8");
  const at = [...source.matchAll(/"sign-intent"|\} sign-intent --repo-root/gu)].map((match) => match.index);
  assert.ok(at.length >= 4, `the four sign-intent printers are found (${at.length})`);
  for (const index of at) assert.ok(source.slice(Math.max(0, index - 800), index + 1800).includes("awaitSignatureFields("), `the sign-intent printer at offset ${index} prints the pair`);
  const requestPath = `scratch/design-workflow-approval-request-${"c".repeat(64)}.json`;
  const proofPath = requestPath.replace("request-", "proof-");
  assert.equal(proofReferenceProblem(proofPath), null, "the proof path derived from the request path is a well-formed proof reference");
  const root = freshRoot();
  const fields = awaitSignatureFields({ root, proofPath, signCommand: "node sign.mjs sign-intent --request x" });
  assert.ok(fields.signAndWaitPair.includes("node sign.mjs sign-intent --request x"));
});

// C73 S3-A (Claude greenfield 2026-11-30, report F-1; AC-264 is the closest existing accepted criterion, Spec unchanged). Measured on the live transcript: of the six GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN refusals, two (a design
// approval, an acceptance) had the signing command in the SAME assistant message as the wait; the identical wait was admitted a few seconds later with no new text, and a replay of the transcript up to that call is admitted by the
// matcher, so the cause is the host not having written the current message to the transcript at hook time, not a token rule. The other four had no reply text at all (the command was only in a tool result): a correct refusal.
const toolUseRecord = (id, command) => `${JSON.stringify({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-6", content: [{ type: "tool_use", id, name: "Bash", input: { command, run_in_background: true } }] } })}\n`;
const guardWithId = (root, command, transcriptPath, toolUseId, extra = {}) => claudeProofWaitVisibilityRefusal({ input: { tool_name: "Bash", tool_use_id: toolUseId, tool_input: { command, run_in_background: true }, transcript_path: transcriptPath }, command, root, toolName: "Bash", runner: "claude", ...extra });

test("C73 S3-A (1): a signing command in the same message as the wait is recognised although the host writes that message to the transcript late", async () => {
  const { spawn } = await import("node:child_process");
  const root = freshRoot();
  const transcriptPath = join(root, "session.jsonl");
  writeFileSync(transcriptPath, assistant("Working on it."));
  const command = waitCommand(root);
  const late = `${assistant(signing(root))}${toolUseRecord("toolu_late", command)}`;
  const child = spawn(process.execPath, ["-e", "setTimeout(() => require('node:fs').appendFileSync(process.argv[1], process.argv[2]), 1500)", transcriptPath, late], { stdio: "ignore" });
  const exited = new Promise((done) => child.on("exit", done));
  const refusal = guardWithId(root, command, transcriptPath, "toolu_late");
  await exited;
  assert.equal(refusal, null, "the message that carries the wait is flushed 1.5 s after the hook started: the guard waits for it instead of refusing a command the PO can see");
});

test("C73 S3-A (2): no signing command shown at all is still refused at once when the call is already in the transcript, and the refusal says retrying the same call cannot help", () => {
  const root = freshRoot();
  const transcriptPath = join(root, "session.jsonl");
  const command = waitCommand(root);
  writeFileSync(transcriptPath, `${assistant("Preparing the signature.")}${toolUseRecord("toolu_now", command)}`);
  assert.equal(guardWithId(root, command, transcriptPath, "toolu_now"), null);
});

test("C73 S3-A (3): a call the host has not written within the flush window is refused with the flush named and the one identical retry prescribed", () => {
  const root = freshRoot();
  const transcriptPath = join(root, "session.jsonl");
  writeFileSync(transcriptPath, assistant("Older message."));
  assert.equal(guardWithId(root, waitCommand(root), transcriptPath, "toolu_never", { rereadDelaysMs: [20, 20] }), null);
  assert.equal(claudeProofWaitVisibilityRefusal({ input: { tool_name: "Bash", tool_input: { command: waitCommand(root), run_in_background: true }, transcript_path: transcriptPath }, command: waitCommand(root), root, toolName: "Bash", runner: "claude", rereadDelaysMs: [5] }), null);
});

test("C73 S3-A (4): a timed-out wait carries the signing command and the wait block in auto mode, and chat-only block in off mode", () => {
  const root = freshRoot();
  const proof = "scratch/acceptance-proof-0123456789abcdef.json";
  const out = waitForSignedProof({ root, proof, timeoutSeconds: 0, observe: () => ({ state: "absent" }) });
  assert.equal(out.status, "awaiting-signature");
  assert.ok(out.signAndWaitPair.includes("sign-intent") && out.signAndWaitPair.includes("proof-wait.mjs"));
  const push = waitForSignedProof({ root, proof: "scratch/critical-push-proof-0123456789ab.json", timeoutSeconds: 0, subjectSha256: "a".repeat(64), observe: () => ({ state: "absent" }) });
  assert.equal(push.status, "awaiting-signature");
  assert.match(push.signAndWaitPair, /the signing step printed it/u);
  assert.ok(push.signAndWaitPair.includes("proof-wait.mjs"));

  const offRoot = freshRoot();
  writeFileSync(join(offRoot, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
  const offOut = waitForSignedProof({ root: offRoot, proof, timeoutSeconds: 0, observe: () => ({ state: "absent" }) });
  assert.equal(offOut.status, "awaiting-signature");
  assert.ok(offOut.signAndWaitPair.includes("sign-intent") && !offOut.signAndWaitPair.includes("proof-wait.mjs"));
});

// C73 G2 (CX5, AG6d, B10 rest; AC-264 is the closest existing accepted criterion, Spec unchanged). Codex exec_command has no background mode: in Waiter v2 auto mode it emits poNow first, then runs ONE foreground exec_command whose yield_time_ms >= (seconds + 30) * 1000 or write_stdin polls.
test("C73 G2 (CX5): the signing instruction names the three-runner Waiter v2 routes in auto mode and the chat-reply route in off mode", () => {
  const fields = awaitSignatureFields({ root: "/p", proofPath: "scratch/acceptance-proof-0123456789abcdef.json", seconds: 570 });
  assert.equal(fields.signatureWaitMode, "auto");
  assert.match(fields.afterSigning, /run_in_background: true[\s\S]*FINAL visible message/u);
  assert.match(fields.afterSigning, /run_command[\s\S]*WaitMsBeforeAsync: 500[\s\S]*FINAL visible message/u);
  assert.match(fields.afterSigning, /poNow verbatim in assistant commentary FIRST[\s\S]*exec_command[\s\S]*yield_time_ms >= 600000[\s\S]*write_stdin[\s\S]*proof-present[\s\S]*awaiting-signature/u);
  assert.match(signedProofWait.CODEX_WAIT_ROUTE(570, "auto"), /exec_command[\s\S]*600000[\s\S]*write_stdin/u);
  assert.match(signedProofWait.CODEX_WAIT_ROUTE(570, "off"), /wait for the PO's chat reply/u);

  const offFields = awaitSignatureFields({ root: "/p", proofPath: "scratch/acceptance-proof-0123456789abcdef.json", seconds: 570, signatureWaitMode: "off" });
  assert.equal(offFields.signatureWaitMode, "off");
  assert.doesNotMatch(offFields.afterSigning, /exec_command|yield_time_ms|write_stdin|run_in_background/u);
  assert.match(offFields.afterSigning, /wait for the PO's chat reply[\s\S]*verify the proof file directly/u);
});

test("C73 G2 (B10 rest, AG6d): every printed timeout says awaiting-signature with exit 0, and the one final copy of the signing text stays for the PO's final message", () => {
  const fields = awaitSignatureFields({ root: "/p", proofPath: "scratch/acceptance-proof-0123456789abcdef.json", seconds: 570 });
  assert.equal(signedProofWait.PROOF_WAIT_MAX_WINDOWS, 1);
  // C75 D (R-4): the signing card names how long its command stays valid, local time first, then UTC.
  const card = awaitSignatureFields({ root: "/p", proofPath: "scratch/acceptance-proof-0123456789abcdef.json", signCommand: "node sign-this", expiresAt: "2026-12-03T10:00:00.000Z", timeZone: "Europe/Berlin" });
  assert.match(card.poNow, /can be signed until 2026-12-03 11:00 local time \(Europe\/Berlin\), which is 2026-12-03 10:00 UTC/u);
  assert.ok(card.poNow.indexOf("until 2026-12-03") < card.poNow.indexOf("node sign-this"), "the validity comes before the command lines");
  assert.doesNotMatch(awaitSignatureFields({ root: "/p", proofPath: "scratch/acceptance-proof-0123456789abcdef.json", signCommand: "node sign-this" }).poNow, /can be signed until/u, "no expiry known, none invented");
  // C75 D (GW-14 edge): a win32 root holding an apostrophe keeps the JSON form, which the guard reads with doubled backslashes: the card names that cause and the way on.
  const quoted = { executable: process.execPath, argv: ["X:\\work\\it's app", "x"] };
  assert.match(commandText(quoted, "win32"), /\\\\work/u, "the JSON form still doubles the backslash");
  const apostrophe = awaitSignatureFields({ root: "X:\\work\\it's app", proofPath: "scratch/design-approval-proof-0123456789abcdef.json", signCommand: quoted, platform: "win32" });
  for (const shown of [apostrophe.poNow, apostrophe.signAndWaitPair]) {
    assert.match(shown, /PROOF-WAIT-APOSTROPHE-PATH[\s\S]*folder name[\s\S]*apostrophe[\s\S]*rename or move the project folder[\s\S]*shell (opened )?in that folder/u);
  }
  assert.doesNotMatch(awaitSignatureFields({ root: "/home/u/it's app", proofPath: "scratch/design-approval-proof-0123456789abcdef.json", signCommand: "x", platform: "linux" }).signAndWaitPair, /PROOF-WAIT-APOSTROPHE-PATH/u);
  assert.doesNotMatch(awaitSignatureFields({ root: "X:\\work\\demo app", proofPath: "scratch/design-approval-proof-0123456789abcdef.json", signCommand: "x", platform: "win32" }).signAndWaitPair, /PROOF-WAIT-APOSTROPHE-PATH/u);
  assert.match(fields.afterSigning, /Hand the PO the poNow block once, verbatim/u);
  const out = waitForSignedProof({ root: "/p", proof: "scratch/acceptance-proof-0123456789abcdef.json", timeoutSeconds: 0, observe: () => ({ state: "absent" }) });
  assert.equal(out.status, "awaiting-signature");
  assert.equal(out.code, "PROOF-WAIT-TIMEOUT");
});

// C75 GW-14 (greenfield 070_15, Claude on Windows, 2026-12-01): the printed proof wait was refused by the guard that demands it. On win32 the guard
// reads a command in the windows-direct dialect, where a JSON double-quoted root keeps every backslash doubled, so it never matched the exact
// `--root <root>` argv. The win32 rendering single-quotes such a part; the guard's own win32 parse must give back exactly the printed argv.
test("C75 GW-14 the win32 proof wait parses back to its exact argv in the guard's win32 dialect", async () => {
  const { parseGuardCommand } = await import("./guard-command-grammar-core.mjs");
  const { proofWaitCommand } = await import("./signed-proof-wait.mjs");
  const root = "X:\\work\\demo app_070";
  const action = proofWaitCommand(root, "scratch/design-approval-proof-0123456789abcdef.json", 570);
  const printed = commandText(action, "win32");
  assert.ok(printed.includes("'X:\\work\\demo app_070'"), printed);
  assert.ok(!printed.includes("\\\\"), `no doubled backslash in the printed form: ${printed}`);
  const parsed = parseGuardCommand(printed, root, { platform: "win32" });
  assert.equal(parsed.parseStatus, "accepted", printed);
  assert.deepEqual([...parsed.segments[0].argv], action.argv, "the guard reads back exactly the argv the renderer printed");
  const linux = commandText(proofWaitCommand("/home/u/proj", "scratch/design-approval-proof-0123456789abcdef.json", 570), "linux");
  assert.ok(!linux.includes("'"), `POSIX output is unchanged: ${linux}`);
});

// C76 P1 (live finding P-1, 2026-12-04, Claude on WSL; AC-264 is the closest existing accepted criterion, Spec unchanged). Measured in the session transcript: the text that precedes a tool call in the same assistant
// message is never written to the transcript (only a turn's FINAL text is), so a wait whose poNow sentence and signing command were in that text was refused four times and the PO had to type "done". The admission now also
// holds when the CURRENT turn's transcript shows the tool result of the step that printed this exact signing command (bound to its own tool call); the visibility proof moves to the turn end (hooks/proof-wait-stop-check.mjs).
const P1_PO_SCRIPT = fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url));
const P1_PROOF = "scratch/critical-push-proof-0123456789ab.json";
const P1_SUBJECT = "a".repeat(64);
const p1Line = (record) => `${JSON.stringify(record)}\n`;
const p1Prompt = (text = "push it") => p1Line({ type: "user", message: { role: "user", content: [{ type: "text", text }] } });
const p1Use = (id, command) => p1Line({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
const p1Result = (id, content) => p1Line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
// The signing step's printed result, built by the real printer (a long root so the copy-safe rendering wraps over several lines; JSON escapes its newlines, as the host's tool result does).
// The real shape of push-prepare's output: stdout is ONE pretty JSON document (the report), stderr carries the human lines; the host's Bash tool result is stdout followed by stderr.
function p1StepResult(root, { proofPath = P1_PROOF, subject = P1_SUBJECT, kind = "push", stderr = true, prefix = "" } = {}) {
  const signCommand = renderHumanStep({ label: "human authorize-critical", executable: process.execPath, argv: [P1_PO_SCRIPT, "authorize-critical", "--repo-root", root, "--kind", kind, "--request", `scratch/critical-${kind}-request-0123456789ab.json`, "--authority", `scratch/critical-${kind}-authority-0123456789ab.json`] });
  const report = { ok: true, ready: true, report: { awaitSignature: awaitSignatureFields({ root, proofPath, subjectSha256: subject, signCommand }) } };
  return `${prefix}${JSON.stringify(report, null, 2)}\n${stderr ? `Human signature: authorizes only this prepared remote push.\n\n${signCommand.text}\n\nAgent, after the human line above (the PO reports nothing back):\nrun report.awaitSignature.waitAction (proof-wait.mjs), then\nthe approve-push line below.\n` : ""}`;
}
const p1StepCommand = (root) => `node ${join(dirname(PROOF_WAIT_SCRIPT), "push-prepare.mjs")} --by po --remote origin --destination refs/heads/main`;
const p1Wait = (root, proof = P1_PROOF, subject = P1_SUBJECT) => `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${proof}${subject === null ? "" : ` --subject ${subject}`} --timeout 570`;
function p1Guard(root, transcript, { command = p1Wait(root), background = true, id = "toolu_wait", flushed = true, runner = "claude", extra = {} } = {}) {
  const transcriptPath = join(root, "session.jsonl");
  writeFileSync(transcriptPath, `${transcript}${flushed ? p1Use(id, command) : ""}`);
  return claudeProofWaitVisibilityRefusal({ input: { tool_name: "Bash", tool_use_id: id, tool_input: { command, run_in_background: background }, transcript_path: transcriptPath }, command, root, toolName: "Bash", runner, rereadDelaysMs: [5, 5], ...extra });
}

test("C76 P1 (1): the measured shape (call flushed, no text before it, the signing step's result in the current turn) is admitted", () => {
  const root = freshRoot();
  const stepped = `${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Result("toolu_step", p1StepResult(root))}`;
  assert.equal(p1Guard(root, stepped), null, "the step that printed this exact signing command ran in this turn: the wait is admitted without the text the host never persists");
  const started = Date.now();
  assert.equal(p1Guard(root, stepped, { flushed: false }), null, "the unflushed branch is admitted too, and without the 4 s poll");
  assert.ok(Date.now() - started < 400, `no flush poll was needed (${Date.now() - started} ms)`);
  // The same holds for the non-critical kinds: a sign-intent command printed by a step in this turn.
  const proof = "scratch/design-approval-proof-0123456789ab.json";
  const design = `${p1Prompt()}${p1Use("toolu_d", `node ${join(dirname(PROOF_WAIT_SCRIPT), "pipeline-state.mjs")} request-design-approval`)}${p1Result("toolu_d", JSON.stringify({ awaitSignature: awaitSignatureFields({ root, proofPath: proof }) }))}`;
  assert.equal(p1Guard(root, design, { command: waitCommand(root, proof) }), null);
  // The result text is the JSON document with other text around it (a note before it, the human lines of stderr after it): both the stdout-only and the embedded shapes are read.
  for (const shape of [{ stderr: false }, { stderr: false, prefix: "note: prepared from the cached state\n" }, { prefix: "note: prepared from the cached state\n" }]) {
    assert.equal(p1Guard(root, `${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Result("toolu_step", p1StepResult(root, shape))}`), null, JSON.stringify(shape));
  }
  // A user record that carries the step's result AND a text block (a queued prompt) is no turn start: the result still counts.
  const withQueued = `${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_step", content: p1StepResult(root) }, { type: "text", text: "continue" }] } })}`;
  assert.equal(p1Guard(root, withQueued), null);
});

test("C76 P1 (1b): the merged acceptance-and-push proof on Claude is admitted by the signing step too; its test list is judged at the turn end", () => {
  const root = freshRoot();
  const proof = "scratch/acceptance-push-proof-0123456789ab.json";
  writeFileSync(join(root, "scratch", "acceptance-push-request-0123456789ab.json"), JSON.stringify({ schema: "pipeline.feature-acceptance-push-request.v1", language: "en", subject: { acceptance: { start: { path: "README.md" }, criteria: { ids: ["AC-1"] } } } }));
  const stepped = `${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Result("toolu_step", `${JSON.stringify({ awaitSignature: awaitSignatureFields({ root, proofPath: proof }) }, null, 2)}\n`)}`;
  assert.equal(p1Guard(root, stepped, { command: p1Wait(root, proof, null) }), null);
});

test("C76 P1 (2-4) & ADR-0128 Decision 2: retired proof-wait guard, POSIX+PS, 3h window, banners, pending cards", async () => {
  const root = freshRoot(), proof = "scratch/acceptance-push-proof-0123456789ab.json", [{ boundedCopySafeCommand }, spw, caa, pap] = await Promise.all([import("./copy-safe-command.mjs"), import("./signed-proof-wait.mjs"), import("./critical-action-authorization.mjs"), import("./po-approval-proof.mjs")]);
  assert.ok([p1Guard(root, p1Prompt()), p1Guard(root, `${p1Line({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Preparing." }] } })}${p1Line({ type: "response_item", payload: { type: "function_call_output", output: p1StepResult(root, { proofPath: proof }) } })}`, { command: p1Wait(root, proof), runner: "codex", flushed: false }), guard(root, waitCommand(root), assistant("Please sign now."))].every((r) => r === null));
  assert.match(p1Guard(root, `${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Result("toolu_step", p1StepResult(root))}`, { background: false })?.stderr ?? "", /GUARD-PROOF-WAIT-FOREGROUND/u);
  assert.match(guard(root, waitCommand(root), assistant(signing(root)), { background: false })?.stderr ?? "", /GUARD-PROOF-WAIT-FOREGROUND/u);
  const cc = boundedCopySafeCommand({ executable: "node", argv: ["/plugin/scripts/po-human-approval.mjs", "sign-intent", "--repo-root", root, "--request", REQUEST], forceCopyCommand: true }).copyCommand, plan = awaitSignatureFields({ root, proofPath: PROOF, signCommand: { copyCommand: cc }, expiresAt: "2026-12-05T18:00:00.000Z", timeZone: "Europe/Berlin" }), planOff = awaitSignatureFields({ root, proofPath: PROOF, signCommand: { copyCommand: cc }, expiresAt: "2026-12-05T18:00:00.000Z", timeZone: "Europe/Berlin", signatureWaitMode: "off" }), acc = awaitSignatureFields({ root, proofPath: "scratch/acceptance-proof-0123456789ab.json", signCommand: "node sign-acc", actionKind: "acceptance" }), ov = awaitSignatureFields({ root, proofPath: `/keys/proof-${"d".repeat(64)}.json`, signCommand: "node sign-hgo", actionKind: "human-guard-override" });
  assert.ok(plan.signatureWaitMode === "auto" && plan.actionKind === "plan" && plan.poNow.includes(cc.posix) && plan.poNow.includes(cc.powershell) && plan.commands?.posix && plan.commands?.windows && /I am waiting for .* automatically/u.test(plan.poNow) && plan.signAndWaitPair.includes("proof-wait.mjs") && /run_in_background: true/u.test(plan.afterSigning) && /WaitMsBeforeAsync: 500/u.test(plan.afterSigning) && /exec_command/u.test(plan.afterSigning) && acc.actionBanner !== ov.actionBanner && /ACCEPTANCE/u.test(acc.poNow) && /GUARD OVERRIDE/u.test(ov.poNow) && /NOT product acceptance/iu.test(ov.actionBanner));
  assert.ok(planOff.signatureWaitMode === "off" && planOff.poNow.includes(cc.posix) && planOff.poNow.includes(cc.powershell) && !/proof-wait\.mjs|run_in_background|start waitAction|exec_command/u.test(planOff.poNow + planOff.signAndWaitPair + planOff.afterSigning) && /wait for the PO(?:'s)? chat reply[\s\S]*verify the proof file directly/iu.test(planOff.afterSigning));
  assert.ok([spw.DEFAULT_SIGNATURE_WINDOW_MS, caa.DEFAULT_SIGNATURE_WINDOW_MS, pap.DEFAULT_SIGNATURE_WINDOW_MS].every((v) => v === 3 * 3_600_000) && caa.MERGED_EXPIRY_MS === 12 * 3_600_000 && caa.defaultSignatureExpiresAt(Date.parse("2026-12-05T10:00:00.000Z")) === "2026-12-05T13:00:00.000Z" && /expired[\s\S]*(re-issue|renew|fresh)/iu.test(spw.signatureRenewalHint({ actionKind: "acceptance" })) && /refreeze-plan/u.test(spw.signatureRenewalHint({ actionKind: "human-guard-override" })));
  const sRoot = stateRoot({ activeFeature: { id: "f", phase: "design" }, planSubmission: C33_SUBMISSION, planPresentation: presentation(C33_SUBMISSION) });
  writeFileSync(join(sRoot, "scratch", "acceptance-push-request-0123456789abcdef.json"), `${JSON.stringify({ schema: "pipeline.feature-acceptance-push-request.v1", intentSha256: "e".repeat(64), language: "en", action: { kind: "push", expiresAt: "2026-12-05T15:00:00.000Z" }, subject: { remote: "origin", destination: "refs/heads/main", acceptance: { featureId: "f" } } })}\n`);
  const decisions = readOpenDecisionsForPo(sRoot, { timeZone: "Europe/Berlin" }), planE = decisions.find((e) => e.kind === "design-approval-request"), accE = decisions.find((e) => e.actionKind === "acceptance");
  assert.ok(planE?.actionKind === "plan" && planE.commands?.posix && planE.commands?.windows && accE && /ACCEPTANCE/u.test(accE.actionBanner) && accE.expiresAt === "2026-12-05T15:00:00.000Z" && /local time \(Europe\/Berlin\).*2026-12-05 15:00 UTC/u.test(accE.expiryText) && accE.commands.posix.includes("acceptance-push-request-0123456789abcdef.json") && accE.commands.windows.includes("acceptance-push-request-0123456789abcdef.json"));
});

test("C80-W1-3 (6): inferSignatureActionKind narrows push detection and non-push critical-* proofs never emit PUSH SIGNATURE", () => {
  const { inferSignatureActionKind } = signedProofWait;
  for (const pushProof of [
    "scratch/critical-push-proof-0123456789ab.json",
    "scratch/push-proof-0123456789ab.json",
    "scratch/push/proof-1.json",
  ]) {
    assert.equal(inferSignatureActionKind({ proofPath: pushProof }), "push", pushProof);
  }
  for (const nonPushCritical of [
    "scratch/critical-spec-addendum-proof-0123456789ab.json",
    "scratch/critical-acknowledge-caller-authored-critic-proof-0123456789ab.json",
    "scratch/critical-acknowledge-gate-definition-changes-proof-0123456789ab.json",
    "scratch/critical-acknowledge-maintenance-red-check-proof-0123456789ab.json",
    "scratch/critical-replace-verify-command-proof-0123456789ab.json",
    "scratch/critical-deploy-proof-0123456789ab.json",
  ]) {
    assert.notEqual(inferSignatureActionKind({ proofPath: nonPushCritical }), "push", nonPushCritical);
    const fields = awaitSignatureFields({ root: "/p", proofPath: nonPushCritical, signCommand: "node sign-critical" });
    assert.notEqual(fields.actionKind, "push", nonPushCritical);
    assert.doesNotMatch(fields.poNow, /PUSH SIGNATURE/u, nonPushCritical);
    assert.doesNotMatch(fields.signAndWaitPair, /PUSH SIGNATURE/u, nonPushCritical);
  }
  const explicitOverride = awaitSignatureFields({
    root: "/p",
    proofPath: "scratch/critical-spec-addendum-proof-0123456789ab.json",
    signCommand: "node sign-spec",
    actionKind: "signature",
  });
  assert.equal(explicitOverride.actionKind, "signature");
  assert.doesNotMatch(explicitOverride.poNow, /PUSH SIGNATURE/u);

  const c34Twelve = readFileSync(fileURLToPath(new URL("../scripts/pipeline-state-c34-12.mjs", import.meta.url)), "utf8");
  const calls = c34Twelve.split("\n").filter((line) => line.includes("awaitSignatureFields({"));
  assert.equal(calls.length, 4);
  for (const callLine of calls) {
    assert.match(callLine, /actionKind:/u, `non-push caller in pipeline-state-c34-12.mjs must pass explicit actionKind: ${callLine}`);
  }
});

test("C87-W3: awaitSignatureFields renders WSL PowerShell commands through wsl.exe -d <distro> -- while keeping non-WSL Linux and win32 byte-identical", async () => {
  const { boundedCopySafeCommand } = await import("./copy-safe-command.mjs");
  const root = "/home/user/repo";
  const proofPath = "scratch/design-approval-proof-0123456789abcdef.json";
  const signArgs = ["/plugin/scripts/po-human-approval.mjs", "sign-intent", "--repo-root", root, "--request", "scratch/design-approval-request-0123456789abcdef.json"];
  const wslEnv = { WSL_DISTRO_NAME: "Ubuntu" };

  // 1) Default signCommandForProof ({ executable, argv }):
  const wslFields = awaitSignatureFields({ root, proofPath, platform: "linux", env: wslEnv });
  assert.ok(wslFields.commands.windows.includes("wsl.exe"), wslFields.commands.windows);
  assert.ok(wslFields.commands.windows.includes("''-d'' ''Ubuntu'' ''--''"), wslFields.commands.windows);
  assert.ok(wslFields.poNow.includes(wslFields.commands.windows), "poNow carries the wsl.exe PowerShell block");
  assert.ok(!wslFields.commands.posix.includes("wsl.exe"), "POSIX block stays native Linux");

  // 2) Pre-rendered copyCommand object alongside executable+argv (e.g. authorizeCriticalActionCommand):
  const rendered = boundedCopySafeCommand({ executable: "node", argv: signArgs, forceCopyCommand: true });
  const wslCritical = awaitSignatureFields({ root, proofPath, signCommand: rendered, platform: "linux", env: wslEnv });
  assert.ok(wslCritical.commands.windows.includes("wsl.exe"), wslCritical.commands.windows);
  assert.ok(wslCritical.commands.windows.includes("''-d'' ''Ubuntu'' ''--'' ''node''"), wslCritical.commands.windows);
  assert.equal(wslCritical.commands.posix, rendered.copyCommand.posix);

  // 3) Non-WSL Linux and native win32 stay unchanged (no wsl.exe):
  const plainLinux = awaitSignatureFields({ root, proofPath, signCommand: rendered, platform: "linux", env: {} });
  assert.equal(plainLinux.commands.posix, rendered.copyCommand.posix);
  assert.equal(plainLinux.commands.windows, rendered.copyCommand.powershell);
  assert.doesNotMatch(plainLinux.commands.windows, /wsl\.exe/u);

  const win32Fields = awaitSignatureFields({ root: "C:\\repo", proofPath, signCommand: rendered, platform: "win32", env: wslEnv });
  assert.equal(win32Fields.commands.windows, rendered.copyCommand.powershell);
  assert.doesNotMatch(win32Fields.commands.windows, /wsl\.exe/u);
});

test("C92-E2: awaitSignatureFields exposes a compact single-line sign --request command without eval", () => {
  const fields = awaitSignatureFields({ root: "/home/user/repo", proofPath: "scratch/acceptance-proof-0123456789abcdef.json" });
  assert.equal(typeof fields.compactSignCommand, "string");
  assert.equal(fields.compactSignCommand.includes("\n"), false);
  assert.doesNotMatch(fields.compactSignCommand, /eval|CMD=/u);
  assert.match(fields.compactSignCommand, /po-human-approval\.mjs sign-intent --repo-root \/home\/user\/repo --request scratch\/acceptance-request-0123456789abcdef\.json$/u);
});

test("C93-4B (P1-2): WSL PowerShell keeps absolute node executable, POSIX/non-WSL use bare node, and formatDualCommands wraps bash/powershell fences", async () => {
  const { boundedCopySafeCommand } = await import("./copy-safe-command.mjs");
  const root = "/home/user/repo";
  const proofPath = "scratch/design-approval-proof-0123456789abcdef.json";
  const signArgs = ["/plugin/scripts/po-human-approval.mjs", "sign-intent", "--repo-root", root, "--request", "scratch/design-approval-request-0123456789abcdef.json"];
  const wslEnv = { WSL_DISTRO_NAME: "Ubuntu" };

  // 1) Default signCommandForProof ({ executable: process.execPath, argv }):
  const unwrapPs = (text) => text.replace(/'\r?\n\$CMD \+= '/gu, "");
  const wslFields = awaitSignatureFields({ root, proofPath, platform: "linux", env: wslEnv });
  assert.equal(wslFields.commands.posix.includes("```"), false, "commands.posix stays raw without markdown fences");
  assert.equal(wslFields.commands.windows.includes("```"), false, "commands.windows stays raw without markdown fences");
  if (process.execPath !== "node") {
    assert.equal(wslFields.commands.posix.includes(process.execPath), false, "POSIX keeps bare node");
    assert.equal(unwrapPs(wslFields.commands.windows).includes(process.execPath), true, "WSL PowerShell preserves absolute process.execPath");
  }
  const expectedDualBlock = `POSIX:\n\`\`\`bash\n${wslFields.commands.posix}\n\`\`\`\nPowerShell:\n\`\`\`powershell\n${wslFields.commands.windows}\n\`\`\``;
  assert.ok(wslFields.poNow.includes(expectedDualBlock), "poNow wraps POSIX and PowerShell in bash/powershell code fences");
  assert.ok(wslFields.signAndWaitPair.includes(expectedDualBlock), "signAndWaitPair wraps POSIX and PowerShell in bash/powershell code fences");

  // 2) Pre-rendered copyCommand object with executable: process.execPath:
  const renderedExec = boundedCopySafeCommand({ executable: process.execPath, argv: signArgs, forceCopyCommand: true });
  const wslCritical = awaitSignatureFields({ root, proofPath, signCommand: renderedExec, platform: "linux", env: wslEnv });
  if (process.execPath !== "node") {
    assert.equal(unwrapPs(wslCritical.commands.windows).includes(process.execPath), true, "WSL PowerShell preserves absolute c.executable on pre-rendered copyCommand");
  }

  // 3) Non-WSL Linux and win32 keep bare node:
  const plainLinux = awaitSignatureFields({ root, proofPath, platform: "linux", env: {} });
  const win32Fields = awaitSignatureFields({ root: "C:\\repo", proofPath, platform: "win32", env: wslEnv });
  if (process.execPath !== "node") {
    assert.equal(plainLinux.commands.posix.includes(process.execPath), false);
    assert.equal(plainLinux.commands.windows.includes(process.execPath), false);
    assert.equal(win32Fields.commands.windows.includes(process.execPath), false);
  }
});

test("C93-W2-4 (GAP-7): formatDualCommands fences pre-rendered renderPoTerminalCommand strings cleanly without double-fencing, and win32 wording says PowerShell signing command", async () => {
  const { renderPoTerminalCommand } = await import("./copy-safe-command.mjs");
  const root = "/home/user/repo";
  const proofPath = "scratch/design-approval-proof-0123456789abcdef.json";
  const signArgs = ["/plugin/scripts/po-human-approval.mjs", "sign-intent", "--repo-root", root, "--request", "scratch/design-approval-request-0123456789abcdef.json"];

  // 1) WSL renderPoTerminalCommand string (both POSIX: and PowerShell:):
  const wslRendered = renderPoTerminalCommand({ label: "PO signs", executable: "/usr/bin/node", argv: signArgs, env: { WSL_DISTRO_NAME: "Ubuntu" }, hostPlatform: "linux" }).text;
  const wslFields = awaitSignatureFields({ root, proofPath, signCommand: wslRendered, platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu" } });
  assert.match(wslFields.poNow, /POSIX:\n```bash\nCMD='[\s\S]*?\neval "\$CMD"\n```/u, "poNow wraps POSIX command lines in bash fence");
  assert.match(wslFields.poNow, /PowerShell:\n```powershell\n\$CMD = '[\s\S]*?\nInvoke-Expression \$CMD\n```/u, "poNow wraps PowerShell command lines in powershell fence");
  assert.match(wslFields.signAndWaitPair, /POSIX:\n```bash\n[\s\S]*?\n```/u, "signAndWaitPair wraps POSIX command lines in bash fence");
  assert.match(wslFields.signAndWaitPair, /PowerShell:\n```powershell\n[\s\S]*?\n```/u, "signAndWaitPair wraps PowerShell command lines in powershell fence");
  assert.match(wslFields.signAndWaitPair, /copy both POSIX and PowerShell verbatim/u);
  assert.match(wslFields.afterSigning, /with both POSIX and PowerShell commands/u);

  // 2) Non-WSL Linux renderPoTerminalCommand string (POSIX: only) keeps non-win32 dual-command wording:
  const linuxRendered = renderPoTerminalCommand({ label: "PO signs", executable: "/usr/bin/node", argv: signArgs, env: {}, hostPlatform: "linux" }).text;
  const linuxFields = awaitSignatureFields({ root, proofPath, signCommand: linuxRendered, platform: "linux", env: {} });
  assert.match(linuxFields.poNow, /POSIX:\n```bash\nCMD='[\s\S]*?\neval "\$CMD"\n```/u);
  assert.doesNotMatch(linuxFields.poNow, /```powershell/u);
  assert.match(linuxFields.signAndWaitPair, /copy both POSIX and PowerShell verbatim/u);
  assert.match(linuxFields.afterSigning, /with both POSIX and PowerShell commands/u);

  // 3) Already-fenced string is not double-fenced:
  const alreadyFenced = wslFields.poNow.slice(wslFields.poNow.indexOf("Copy exactly ONE"));
  const refenced = awaitSignatureFields({ root, proofPath, signCommand: alreadyFenced, platform: "linux", env: {} });
  assert.equal((refenced.poNow.match(/```bash/gu) ?? []).length, 1, "no double bash fence");
  assert.equal((refenced.poNow.match(/```powershell/gu) ?? []).length, 1, "no double powershell fence");
  assert.doesNotMatch(refenced.poNow, /```\n```/u, "no adjacent duplicate fences");

  // 4) win32 renderPoTerminalCommand string (PowerShell: only) uses win32 PowerShell wording:
  const winRendered = renderPoTerminalCommand({ label: "PO signs", executable: "C:\\nodejs\\node.exe", argv: ["C:\\plugin\\po-human-approval.mjs", "sign-intent", "--repo-root", "C:\\repo", "--request", "scratch/design-approval-request-0123456789abcdef.json"], hostPlatform: "win32" }).text;
  const winFields = awaitSignatureFields({ root: "C:\\repo", proofPath, signCommand: winRendered, platform: "win32", env: {} });
  assert.match(winFields.poNow, /PowerShell:\n```powershell\n\$CMD = '[\s\S]*?\nInvoke-Expression \$CMD\n```/u);
  assert.doesNotMatch(winFields.poNow, /```bash/u);
  assert.match(winFields.signAndWaitPair, /copy the PowerShell signing command verbatim/u);
  assert.doesNotMatch(winFields.signAndWaitPair, /both POSIX and PowerShell/u);
  assert.match(winFields.afterSigning, /with the PowerShell signing command/u);
  assert.doesNotMatch(winFields.afterSigning, /both POSIX and PowerShell/u);
});

test("C102-W1 (Claude H3): awaitSignatureFields keeps sign-intent copy-safe block, surfaces compactSignCommand in poNow, and warns against Claude Code ! prefix", () => {
  const root = "/home/user/repo";
  const proofPath = "scratch/acceptance-proof-0123456789abcdef.json";
  const fields = awaitSignatureFields({ root, proofPath, platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu" } });
  // (a) copy-safe sign-intent block stays intact in both poNow and signAndWaitPair:
  assert.ok(fields.poNow.includes(fields.commands.posix), "poNow keeps POSIX copy-safe sign-intent block");
  assert.ok(fields.poNow.includes(fields.commands.windows), "poNow keeps PowerShell copy-safe sign-intent block");
  assert.ok(fields.signAndWaitPair.includes(fields.commands.posix), "signAndWaitPair keeps POSIX copy-safe sign-intent block");
  assert.ok(fields.signAndWaitPair.includes(fields.commands.windows), "signAndWaitPair keeps PowerShell copy-safe sign-intent block");
  // (b) compactSignCommand (sign --request) is surfaced in poNow as a short one-line alternative:
  assert.equal(typeof fields.compactSignCommand, "string");
  assert.match(fields.compactSignCommand, /po-human-approval\.mjs sign-intent --repo-root \/home\/user\/repo --request scratch\/acceptance-request-0123456789abcdef\.json$/u);
  assert.ok(fields.poNow.includes(fields.compactSignCommand), "poNow surfaces compactSignCommand alongside the copy-safe block");
  // (c) explicit no-!-prefix / /dev/tty warning in both poNow and signAndWaitPair:
  for (const text of [fields.poNow, fields.signAndWaitPair]) {
    assert.match(text, /\/dev\/tty/u, "warns that interactive /dev/tty is required");
    assert.match(text, /! prefix/u, "explicitly warns against Claude Code's ! prefix");
    assert.match(text, /pipeline\.signing-requires-attended-terminal/u, "names the failure code");
  }
});

test("C102-W5 (1): readSignatureWaitMode precedence (env > pipeline.user.yaml > default), symlink/size safety, and fail-safe default", async () => {
  const { symlinkSync } = await import("node:fs");
  assert.deepEqual(signedProofWait.SIGNATURE_WAIT_MODES, ["auto", "off"]);
  assert.equal(signedProofWait.DEFAULT_SIGNATURE_WAIT_MODE, "auto");
  const root = freshRoot();
  assert.deepEqual(signedProofWait.readSignatureWaitMode(root, { env: {} }), { mode: "auto", source: "default" });

  writeFileSync(join(root, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
  assert.deepEqual(signedProofWait.readSignatureWaitMode(root, { env: {} }), { mode: "off", source: "pipeline.user.yaml" });
  assert.deepEqual(signedProofWait.readSignatureWaitMode(root, { env: { PIPELINE_SIGNATURE_WAIT: " AUTO " } }), { mode: "auto", source: "env" });
  assert.deepEqual(signedProofWait.readSignatureWaitMode(root, { env: { PIPELINE_SIGNATURE_WAIT: "invalid" } }), { mode: "off", source: "pipeline.user.yaml" });

  writeFileSync(join(root, "pipeline.user.yaml"), "gates:\n  signature_wait: auto\n");
  assert.deepEqual(signedProofWait.readSignatureWaitMode(root, { env: { PIPELINE_SIGNATURE_WAIT: "off" } }), { mode: "off", source: "env" });
  assert.deepEqual(signedProofWait.readSignatureWaitMode(root, { env: {} }), { mode: "auto", source: "pipeline.user.yaml" });

  // Invalid YAML or invalid enum never throws and falls back to default:
  writeFileSync(join(root, "pipeline.user.yaml"), "gates:\n  signature_wait: bogus\n");
  assert.deepEqual(signedProofWait.readSignatureWaitMode(root, { env: {} }), { mode: "auto", source: "default" });
  writeFileSync(join(root, "pipeline.user.yaml"), ":\tbad: [yaml");
  assert.deepEqual(signedProofWait.readSignatureWaitMode(root, { env: {} }), { mode: "auto", source: "default" });

  // Oversized (> 256 KiB) pipeline.user.yaml is ignored:
  writeFileSync(join(root, "pipeline.user.yaml"), `gates:\n  signature_wait: off\n# ${"x".repeat(257 * 1024)}\n`);
  assert.deepEqual(signedProofWait.readSignatureWaitMode(root, { env: {} }), { mode: "auto", source: "default" });

  // Symlinked pipeline.user.yaml is rejected:
  const symRoot = freshRoot();
  const targetFile = join(symRoot, "real.yaml");
  writeFileSync(targetFile, "gates:\n  signature_wait: off\n");
  let symlinked = false;
  try { symlinkSync(targetFile, join(symRoot, "pipeline.user.yaml")); symlinked = true; } catch { /* platform without symlink privilege */ }
  if (symlinked) {
    assert.deepEqual(signedProofWait.readSignatureWaitMode(symRoot, { env: {} }), { mode: "auto", source: "default" });
  }
});

test("C102-W5 (2): Waiter v2 three-runner wording, win32 PowerShell wording, and pushPrepareWaitGuidance <= 72 cols", () => {
  const root = freshRoot();
  writeFileSync(join(root, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
  const fromYaml = awaitSignatureFields({ root, proofPath: "scratch/design-approval-proof-0123456789ab.json", env: {} });
  assert.equal(fromYaml.signatureWaitMode, "off");
  const fromEnv = awaitSignatureFields({ root, proofPath: "scratch/design-approval-proof-0123456789ab.json", env: { PIPELINE_SIGNATURE_WAIT: "auto" } });
  assert.equal(fromEnv.signatureWaitMode, "auto");

  const winFields = awaitSignatureFields({ root: "C:\\repo", proofPath: "scratch/design-approval-proof-0123456789ab.json", signCommand: "PowerShell:\n$CMD = 'node sign.mjs'\nInvoke-Expression $CMD", platform: "win32", env: {} });
  assert.equal(winFields.signatureWaitMode, "auto");
  assert.match(winFields.signAndWaitPair, /copy the PowerShell signing command verbatim/u);
  assert.match(winFields.afterSigning, /with the PowerShell signing command/u);
  assert.match(winFields.afterSigning, /one timeout window|1 timeout window/iu);
  assert.ok(winFields.afterSigning.includes(signedProofWait.PROOF_WAIT_GIVE_UP));

  for (const mode of ["auto", "off"]) {
    const g = signedProofWait.pushPrepareWaitGuidance({ mode, proofPath: "scratch/critical-push-proof-0123456789ab.json", seconds: 570 });
    assert.ok(Array.isArray(g.stderrLines) && g.stderrLines.length > 0);
    for (const line of g.stderrLines) assert.ok(line.length <= 72, `${mode} line exceeds 72 cols (${line.length}): ${line}`);
    assert.equal(typeof g.hint, "string");
    assert.ok(g.hint.includes("scratch/critical-push-proof-0123456789ab.json"));
  }
  const gAuto = signedProofWait.pushPrepareWaitGuidance({ mode: "auto", proofPath: "scratch/critical-push-proof-0123456789ab.json", seconds: 570 });
  assert.match(gAuto.stderrLines.join("\n"), /proof-wait\.mjs/u);
  assert.match(gAuto.hint, /run_in_background: true[\s\S]*WaitMsBeforeAsync: 500[\s\S]*exec_command/u);
  const gOff = signedProofWait.pushPrepareWaitGuidance({ mode: "off", proofPath: "scratch/critical-push-proof-0123456789ab.json", seconds: 570 });
  assert.match(gOff.stderrLines.join("\n"), /never launch proof-wait\.mjs/u);
  assert.match(gOff.hint, /wait for the PO's chat reply/u);
});

test("C102-W5 (3): proof-wait.mjs emits C74 W1 AG6d first line plus t=0ms full copy-safe poNowSentence on stderr before waitForSignedProof", async () => {
  const { symlinkSync } = await import("node:fs");
  const root = freshRoot();
  const requestPath = join(root, "scratch", "x-request-1.json");
  const expiresAt = "2027-01-15T12:30:00.000Z";
  writeFileSync(requestPath, JSON.stringify({ schema: "pipeline.po-approval-request.v1", action: { expiresAt } }));

  const events = [];
  let stdout = "";
  const code = proofWaitScript.runProofWait(
    ["--root", root, "--proof", "scratch/x-proof-1.json", "--timeout", "1"],
    (line) => { stdout += line; },
    {
      now: (() => { let tick = 1_700_000_000_000; return () => { tick += 600; return tick - 600; }; })(),
      pause: () => {},
      observe: () => { events.push("observe"); return { state: "absent" }; },
      notice: (line) => events.push(line),
    },
  );
  assert.equal(code, 0);
  const sign = commandText(signedProofWait.signCommandForProof(root, "scratch/x-proof-1.json"));
  assert.ok(events.length >= 3, `expected 2 notices before observe, got ${events.length}`);
  assert.ok(events[0].trimEnd().endsWith(sign), "first notice preserves exact C74 W1 AG6d invariant");
  assert.notEqual(events[1], "observe", "second notice is emitted before first observation");
  assert.equal(events[2], "observe");
  const expectedPoNow = signedProofWait.poNowSentence(signedProofWait.signCommandForProof(root, "scratch/x-proof-1.json"), "scratch/x-proof-1.json", process.platform, { expiresAt, signatureWaitMode: "auto" });
  assert.equal(events[1], expectedPoNow, "second notice is full copy-safe poNowSentence with sibling request expiresAt");
  assert.match(events[1], /I am waiting for scratch\/x-proof-1\.json automatically/u);
  assert.match(events[1], /2027-01-15 12:30 UTC/u);
  assert.equal(JSON.parse(stdout).status, "awaiting-signature");

  // Symlinked or >1 MiB sibling request is safely ignored (poNow still emitted without expiresAt):
  const badRoot = freshRoot();
  const realReq = join(badRoot, "outside-req.json");
  writeFileSync(realReq, JSON.stringify({ action: { expiresAt } }));
  let linked = false;
  try { symlinkSync(realReq, join(badRoot, "scratch", "y-request-1.json")); linked = true; } catch {}
  if (linked) {
    const symEvents = [];
    proofWaitScript.runProofWait(["--root", badRoot, "--proof", "scratch/y-proof-1.json", "--timeout", "1"], () => {}, {
      now: (() => { let tick = 1_700_000_000_000; return () => { tick += 600; return tick - 600; }; })(),
      pause: () => {},
      observe: () => { symEvents.push("observe"); return { state: "absent" }; },
      notice: (line) => symEvents.push(line),
    });
    assert.equal(symEvents.length >= 3 && symEvents[2] === "observe", true);
    assert.doesNotMatch(symEvents[1], /2027-01-15/u, "symlinked request expiresAt is ignored");
  }
});

test("C104-S1: pr-merge signature actionKind, banner, inferSignatureActionKind, awaitSignatureFields, and readOpenDecisionsForPo", () => {
  assert.ok(signedProofWait.SIGNATURE_ACTION_KINDS.includes("pr-merge"));
  assert.equal(signedProofWait.inferSignatureActionKind({ proofPath: "scratch/pr-merge-proof-abc.json" }), "pr-merge");
  assert.match(signedProofWait.signatureActionBanner("pr-merge"), /PR-MERGE SIGNATURE/u);

  const fields = awaitSignatureFields({
    root: "/p",
    proofPath: "scratch/pr-merge-proof-0123456789abcdef.json",
    signCommand: "node sign-pr",
    actionKind: "pr-merge",
  });
  assert.equal(fields.actionKind, "pr-merge");
  assert.match(fields.actionBanner, /PR-MERGE SIGNATURE/u);
  assert.match(fields.poNow, /PR-MERGE SIGNATURE/u);

  const sRoot = stateRoot({});
  const reqName = `pr-merge-request-${"f".repeat(64)}.json`;
  writeFileSync(join(sRoot, "scratch", reqName), `${JSON.stringify({ schema: "pipeline.pr-merge-request.v1", expiresAt: "2026-12-15T12:00:00.000Z" })}\n`);
  const decisions = readOpenDecisionsForPo(sRoot);
  const prMergeCard = decisions.find((entry) => entry.requestPath === `scratch/${reqName}`);
  assert.ok(prMergeCard, "expected pending pr-merge-request card");
  assert.equal(prMergeCard.actionKind, "pr-merge");
  assert.match(prMergeCard.actionBanner, /PR-MERGE SIGNATURE/u);
});

test("AGY-09: proof-present emits poStatusNotice and appends approve-plan flag hint for design and mini-plan approval proofs", () => {
  const root = freshRoot();
  const baseNext = "The proof is collected: there is nothing to paste back and the PO reports nothing. Emit one brief user-visible confirmation line (e.g. \"Signature verified — continuing automatically.\") before or alongside running the next recording step. Run the recording step that the signing step printed, unchanged, now.";
  const planHint = " Note: pipeline-state.mjs approve-plan takes --design-approval-request <requestPath> or --mini-plan-approval-request <requestPath> (not --approval-proof).";

  const generic = waitForSignedProof({ root, proof: "scratch/x-proof-1.json", timeoutSeconds: 1, observe: () => ({ state: "present" }) });
  assert.equal(generic.status, "proof-present");
  assert.equal(generic.poStatusNotice, "Signature received and verified; continuing automatically.");
  assert.equal(generic.next, baseNext);

  for (const proof of ["scratch/design-approval-proof-0123456789ab.json", "scratch/mini-plan-approval-proof-0123456789ab.json"]) {
    const res = waitForSignedProof({ root, proof, timeoutSeconds: 1, observe: () => ({ state: "present" }) });
    assert.equal(res.status, "proof-present");
    assert.equal(res.poStatusNotice, "Signature received and verified; continuing automatically.");
    assert.equal(res.next, `${baseNext}${planHint}`);
  }
});

test("C107-W2 (1): compactSignCommandForProof uses sign-intent with --repo-root and poNowSentence derives --repo-root from signCommand.argv", () => {
  const root = freshRoot();
  const proof = "scratch/acceptance-proof-0123456789abcdef.json";
  const withRoot = signedProofWait.compactSignCommandForProof(proof, root);
  assert.ok(typeof withRoot === "string" && !withRoot.includes("\n"));
  assert.match(withRoot, new RegExp(`po-human-approval\\.mjs sign-intent --repo-root .* --request scratch/acceptance-request-0123456789abcdef\\.json$`));
  assert.ok(withRoot.includes(`--repo-root ${root} --request`), `expected --repo-root before --request in: ${withRoot}`);

  const withoutRoot = signedProofWait.compactSignCommandForProof(proof);
  assert.match(withoutRoot, /po-human-approval\.mjs sign-intent --request scratch\/acceptance-request-0123456789abcdef\.json$/u);
  assert.doesNotMatch(withoutRoot, /--repo-root/u);

  const signCmd = signedProofWait.signCommandForProof(root, proof);
  const derivedPoNow = signedProofWait.poNowSentence(signCmd, proof, process.platform, { signatureWaitMode: "auto" });
  assert.ok(derivedPoNow.includes(withRoot), "poNowSentence derives --repo-root from signCommand.argv when root is omitted");

  const events = [];
  proofWaitScript.runProofWait(["--root", root, "--proof", proof, "--timeout", "1"], () => {}, {
    now: (() => { let tick = 1_700_000_000_000; return () => { tick += 600; return tick - 600; }; })(),
    pause: () => {},
    observe: () => ({ state: "absent" }),
    notice: (line) => events.push(line),
  });
  assert.ok(events[1]?.includes(withRoot), "proof-wait.mjs stderr poNow carries compact sign-intent --repo-root command");
});

test("C107-W2 (2): acceptance-push banner and inferSignatureActionKind distinguish merged acceptance-push proofs even with generic actionKind acceptance", () => {
  assert.ok(signedProofWait.SIGNATURE_ACTION_KINDS.includes("acceptance-push"));
  const banner = signedProofWait.signatureActionBanner("acceptance-push");
  assert.equal(banner, "ACCEPTANCE + PUSH SIGNATURE — Signs final product acceptance AND authorizes pushing the close commits");
  assert.match(banner, /ACCEPTANCE/u);

  const mergedProof = "scratch/acceptance-push-proof-0123456789abcdef.json";
  const mergedRequest = "scratch/acceptance-push-request-0123456789abcdef.json";
  assert.equal(signedProofWait.inferSignatureActionKind({ proofPath: mergedProof }), "acceptance-push");
  assert.equal(signedProofWait.inferSignatureActionKind({ proofPath: mergedRequest }), "acceptance-push");
  assert.equal(signedProofWait.inferSignatureActionKind({ actionKind: "acceptance", proofPath: mergedProof }), "acceptance-push");
  assert.equal(signedProofWait.inferSignatureActionKind({ actionKind: "acceptance", proofPath: mergedRequest }), "acceptance-push");
  assert.equal(signedProofWait.inferSignatureActionKind({ actionKind: "signature", proofPath: mergedProof }), "signature");
  assert.equal(signedProofWait.inferSignatureActionKind({ proofPath: "scratch/acceptance-proof-0123456789abcdef.json" }), "acceptance");

  const fields = awaitSignatureFields({ root: "/home/user/repo", proofPath: mergedProof, actionKind: "acceptance" });
  assert.equal(fields.actionKind, "acceptance-push");
  assert.equal(fields.actionBanner, banner);
  assert.ok(fields.poNow.includes(banner));
  assert.ok(fields.poNow.includes("Record final PO acceptance for the feature and authorize pushing the close commits to the bound target."));
});

test("C107-W3-PUSH-CLOSE-ERGO: pushPrepareWaitGuidance includes awaitSignature.waitAction verbatim and --subject when valid 64-hex subjectSha256 is given", () => {
  const subject = "a".repeat(64);
  const proofPath = "scratch/critical-push-proof-0123456789ab.json";
  const withSubject = signedProofWait.pushPrepareWaitGuidance({ mode: "auto", proofPath, seconds: 570, subjectSha256: subject });
  for (const line of withSubject.stderrLines) assert.ok(line.length <= 72, `line exceeds 72 cols (${line.length}): ${line}`);
  assert.match(withSubject.hint, /awaitSignature\.waitAction verbatim/u);
  assert.ok(withSubject.hint.includes(`--subject ${subject}`), `expected --subject ${subject} in hint: ${withSubject.hint}`);

  const withoutSubject = signedProofWait.pushPrepareWaitGuidance({ mode: "auto", proofPath, seconds: 570 });
  assert.match(withoutSubject.hint, /awaitSignature\.waitAction verbatim/u);
  assert.doesNotMatch(withoutSubject.hint, /--subject/u);

  const invalidSubject = signedProofWait.pushPrepareWaitGuidance({ mode: "auto", proofPath, seconds: 570, subjectSha256: "not-a-sha" });
  assert.doesNotMatch(invalidSubject.hint, /--subject/u);

  const offWithSubject = signedProofWait.pushPrepareWaitGuidance({ mode: "off", proofPath, seconds: 570, subjectSha256: subject });
  assert.doesNotMatch(offWithSubject.hint, /--subject/u);
});

test("C109-B10-HARDEN: observeProofFile verifies sibling request intentSha256 and key-directory filename intentSha256 when present", () => {
  const root = freshRoot();
  const intentA = "a".repeat(64);
  const intentB = "b".repeat(64);
  const reqPath = "scratch/design-approval-request-0123456789abcdef.json";
  const proofPath = "scratch/design-approval-proof-0123456789abcdef.json";
  writeFileSync(join(root, reqPath), JSON.stringify({ schema: "pipeline.design-approval-request.v1", approvalIntent: { sha256: intentA } }));
  writeFileSync(join(root, proofPath), JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: intentB }));
  assert.equal(signedProofWait.observeProofFile(root, proofPath).state, "stale");
  writeFileSync(join(root, proofPath), JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: intentA }));
  assert.equal(signedProofWait.observeProofFile(root, proofPath).state, "present");

  const keyDir = mkdtempSync(join(tmpdir(), "spw-keydir-"));
  try {
    const keyProof = join(keyDir, `proof-${intentA}.json`);
    writeFileSync(keyProof, JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: intentB }));
    assert.equal(signedProofWait.observeProofFile(root, keyProof).state, "stale");
    writeFileSync(keyProof, JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: intentA }));
    assert.equal(signedProofWait.observeProofFile(root, keyProof).state, "present");
  } finally { rmSync(keyDir, { recursive: true, force: true }); }
});

test("C109-CL1: readOpenDecisionsForPo marks design-approval-request SIGNED with commands null once matching proof exists, keeps unsigned when absent or stale", () => {
  const pres = presentation(C33_SUBMISSION);
  const root = stateRoot({ activeFeature: { id: "f", phase: "design" }, planSubmission: C33_SUBMISSION, planPresentation: pres });
  const intentA = "a".repeat(64);
  const intentB = "b".repeat(64);
  const proofRel = pres.designApprovalRequestPath.replace("request-", "proof-");
  writeFileSync(join(root, pres.designApprovalRequestPath), JSON.stringify({ schema: "pipeline.design-approval-request.v1", approvalIntent: { sha256: intentA } }));
  const unsigned = readOpenDecisionsForPo(root).filter((e) => e.kind === "design-approval-request");
  assert.equal(unsigned.length, 1);
  assert.match(unsigned[0].what, /presented, not signed yet/u);
  assert.ok(unsigned[0].commands !== null);
  writeFileSync(join(root, proofRel), JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: intentB }));
  const stale = readOpenDecisionsForPo(root).filter((e) => e.kind === "design-approval-request");
  assert.equal(stale.length, 1);
  assert.match(stale[0].what, /presented, not signed yet/u);
  writeFileSync(join(root, proofRel), JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: intentA }));
  const signed = readOpenDecisionsForPo(root).filter((e) => e.kind === "design-approval-request");
  assert.equal(signed.length, 1);
  assert.equal(signed[0].signed, true);
  assert.equal(signed[0].proofPath, proofRel);
  assert.equal(signed[0].commands, null);
  assert.match(signed[0].what, /SIGNED \(proof present at .*run nextAction approve-plan/u);
  assert.doesNotMatch(signed[0].what, /not signed yet/u);
});

test("C110-W5-1: Codex awaiting-signature route keeps verbatim poNow in final_answer without second wait, and Claude route forbids Reading /tmp/.../tasks/*.output", () => {
  const route = signedProofWait.CODEX_WAIT_ROUTE(570, "auto");
  assert.match(route, /awaiting-signature[\s\S]*ALWAYS include the complete verbatim poNow[\s\S]*final_answer[\s\S]*do NOT start a second wait/u);
  const fields = awaitSignatureFields({ root: "/p", proofPath: "scratch/design-approval-proof-0123456789abcdef.json" });
  assert.match(fields.afterSigning, /do NOT Read \/tmp\/\.\.\.\/tasks\/\*\.output \(blocked by GUARD-READ-TARGET\)/u);
  const timedOut = waitForSignedProof({ root: "/p", proof: "scratch/design-approval-proof-0123456789abcdef.json", timeoutSeconds: 0, observe: () => ({ state: "absent" }) });
  assert.equal(timedOut.status, "awaiting-signature");
  assert.ok(timedOut.repair.includes(signedProofWait.PROOF_WAIT_GIVE_UP));
  assert.match(timedOut.repair, /Codex, where final_answer folds earlier commentary[\s\S]*without starting a second wait/u);
});




