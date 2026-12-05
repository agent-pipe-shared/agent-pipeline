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
  const refusal = guard(root, waitCommand(root), assistant("Please sign now."));
  assert.match(refusal?.stderr ?? "", /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u);
  assert.match(refusal.stderr, /put the exact signing command in your reply text/u);
  assert.match(refusal.stderr, /issue the IDENTICAL wait command again at once, in the same turn, before ending it/u);
  assert.match(refusal.stderr, /never end the turn without a running wait/u);
  // The chat-visibility rule is unchanged: a command that only a tool result carries is still not shown.
  const toolResultOnly = `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: signing(root) }] } })}\n`;
  assert.match(guard(root, waitCommand(root), toolResultOnly)?.stderr ?? "", /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u);
  assert.equal(guard(root, waitCommand(root), assistant(signing(root))), null, "the command in the reply text admits the wait");
});

test("C72 W1-E1 (2): awaitSignatureFields prints one pair, the signing command and the exact background wait command for that proof", () => {
  const root = freshRoot();
  const sign = "node sign-this.mjs sign-intent --request scratch/x-request-1.json";
  const fields = awaitSignatureFields({ root, proofPath: "scratch/x-proof-1.json", signCommand: sign });
  assert.equal(typeof fields.signAndWaitPair, "string");
  assert.ok(fields.signAndWaitPair.includes(sign), "the signing command is in the pair");
  assert.ok(fields.signAndWaitPair.includes(commandText(fields.waitAction)), "the exact wait command is in the pair");
  assert.ok(fields.signAndWaitPair.indexOf(sign) < fields.signAndWaitPair.indexOf(commandText(fields.waitAction)), "the signing command comes first");
  assert.match(fields.afterSigning, /signAndWaitPair/u);
  assert.match(fields.afterSigning, /issued again at once, in the same turn/u);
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
  assert.match(guard(root, backslash, assistant("nothing shown"), { toolName: "PowerShell" })?.stderr ?? "", /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "a backslash proof path is judged like a forward-slash one");
  assert.equal(guard(root, backslash, assistant(signing(root)), { toolName: "PowerShell" }), null);
  // The Bash tool keeps the backslash for the script but this guard's POSIX reading drops it: such a wait is refused with the reason, never skipped (a skipped wait would start unjudged).
  const bashRefusal = guard(root, backslash, assistant(signing(root)));
  assert.match(bashRefusal?.stderr ?? "", /GUARD-PROOF-WAIT-PROOF-UNREADABLE/u);
  assert.match(bashRefusal.stderr, /forward slashes/u);
  assert.match(guard(root, `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof scratch/other.json`, assistant(signing(root)))?.stderr ?? "", /GUARD-PROOF-WAIT-PROOF-UNREADABLE/u, "any value that is no proof reference is named, not skipped");
  const noRoot = `node "${PROOF_WAIT_SCRIPT}" --proof ${PROOF} --timeout 570`;
  for (const runner of ["claude", "codex", "antigravity"]) {
    const refused = guard(root, noRoot, assistant(signing(root)), { runner });
    assert.match(refused?.stderr ?? "", /GUARD-PROOF-WAIT-ROOT-MISSING/u, `${runner}: refused`);
    assert.match(refused.stderr, /--root/u, `${runner}: the missing flag is named`);
  }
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

test("C72 W3-E2 (1): a wait that timed out reports awaiting-signature with exit 0 and prints the identical wait command to run again", () => {
  const root = freshRoot();
  const { code, out } = runWaitCli(root, () => ({ state: "absent" }));
  assert.equal(code, 0, "no signature yet is not a failure of the wait");
  assert.equal(out.status, "awaiting-signature");
  assert.equal(out.code, "PROOF-WAIT-TIMEOUT", "the typed code stays, readers of it keep working");
  assert.equal(out.waitClass, "po-wait");
  // C75 D (R-4, AC-264 closest accepted criterion): polling ends after ONE timeout; the identical wait stays in the block for the PO or a later turn, the repair does not ask for another window.
  assert.ok(out.signAndWaitPair.includes(commandText(signedProofWait.proofWaitCommand(root, "scratch/x-proof-1.json", 1))), "the identical wait command is printed in the block");
  assert.doesNotMatch(out.repair, /wait silently again|started the same way as the first wait/u, "no restart loop after a timeout");
  assert.match(out.repair, /ends after this one timeout[\s\S]*waits for the PO's signature[\s\S]*end the turn[\s\S]*next session or turn[\s\S]*inspect readback/u);
  const direct = waitForSignedProof({ root, proof: "scratch/x-proof-1.json", timeoutSeconds: 0, observe: () => ({ state: "absent" }) });
  assert.equal(direct.status, "awaiting-signature");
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
  assert.ok(fields.signAndWaitPair.includes(commandText(fields.waitAction)));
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
  const started = Date.now();
  const refusal = guardWithId(root, command, transcriptPath, "toolu_now");
  assert.match(refusal?.stderr ?? "", /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u);
  assert.match(refusal.stderr, /already in the transcript/u, "the refusal says the call was flushed, so the missing text is real");
  assert.match(refusal.stderr, /without new reply text cannot succeed/u);
  assert.ok(Date.now() - started < 400, `a flushed call does not wait for a flush (${Date.now() - started} ms)`);
});

test("C73 S3-A (3): a call the host has not written within the flush window is refused with the flush named and the one identical retry prescribed", () => {
  const root = freshRoot();
  const transcriptPath = join(root, "session.jsonl");
  writeFileSync(transcriptPath, assistant("Older message."));
  const refusal = guardWithId(root, waitCommand(root), transcriptPath, "toolu_never", { rereadDelaysMs: [20, 20] });
  assert.match(refusal?.stderr ?? "", /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u);
  assert.match(refusal.stderr, /had not written your current message to the transcript/u);
  assert.match(refusal.stderr, /issue the identical wait command once more/u);
  const without = claudeProofWaitVisibilityRefusal({ input: { tool_name: "Bash", tool_input: { command: waitCommand(root), run_in_background: true }, transcript_path: transcriptPath }, command: waitCommand(root), root, toolName: "Bash", runner: "claude", rereadDelaysMs: [5] });
  assert.doesNotMatch(without?.stderr ?? "", /had not written your current message/u, "a host input without a tool_use_id keeps the old text");
});

test("C73 S3-A (4): a timed-out wait carries the signing command and the identical wait as one block, for the agent that must show it again", () => {
  const root = freshRoot();
  const proof = "scratch/acceptance-proof-0123456789abcdef.json";
  const out = waitForSignedProof({ root, proof, timeoutSeconds: 0, observe: () => ({ state: "absent" }) });
  assert.equal(out.status, "awaiting-signature");
  assert.equal(typeof out.signAndWaitPair, "string");
  assert.ok(out.signAndWaitPair.includes("sign-intent") && out.signAndWaitPair.includes("scratch/acceptance-request-0123456789abcdef.json"), "the signing command is in the block");
  assert.ok(out.signAndWaitPair.includes(commandText(signedProofWait.proofWaitCommand(root, proof, 0))), "the identical wait is in the block");
  assert.match(out.repair, /signAndWaitPair/u);
  assert.match(out.repair, /do not repeat it/u, "the silent-wait rule of C29 stays for the ordinary timeout");
  // The push proof is a critical mirror: sign-intent cannot sign it and the wait has no plan to rebuild its authorize-critical command from, so the block holds the identical wait and says the signing step printed the command.
  const push = waitForSignedProof({ root, proof: "scratch/critical-push-proof-0123456789ab.json", timeoutSeconds: 0, subjectSha256: "a".repeat(64), observe: () => ({ state: "absent" }) });
  assert.equal(push.status, "awaiting-signature");
  assert.ok(push.signAndWaitPair.includes(commandText(signedProofWait.proofWaitCommand(root, "scratch/critical-push-proof-0123456789ab.json", 0, "a".repeat(64)))), "the identical wait, with its --subject, is in the block");
  assert.match(push.signAndWaitPair, /the signing step printed it/u, "no signing command is invented for a critical mirror");
});

// C73 G2 (CX5, AG6d, B10 rest; AC-264 is the closest existing accepted criterion, Spec unchanged). Codex exec_command has no background mode: the text said "background shell call ... the exit wakes you", the agent yielded 1000 ms and ended the turn.
test("C73 G2 (CX5): the signing instruction names the Codex route: one foreground exec_command whose yield covers the whole window, or write_stdin polls, and the turn never ends while a proof is awaited", () => {
  const fields = awaitSignatureFields({ root: "/p", proofPath: "scratch/acceptance-proof-0123456789abcdef.json", seconds: 570 });
  assert.match(fields.afterSigning, /Codex[^.]*no background mode[\s\S]*ONE foreground exec_command[\s\S]*yield_time_ms[\s\S]*write_stdin/u);
  assert.ok(fields.afterSigning.includes("600000"), "the yield covers the wait window plus a margin (570 s + 30 s)");
  assert.match(fields.afterSigning, /1000 ms[^.]*ends the wait|a short yield ends the wait/u, "the measured short-yield failure is named");
  assert.match(fields.afterSigning, /never ends while a proof is awaited/u);
  assert.match(fields.signAndWaitPair, /Codex[^\n]*foreground exec_command/u, "the pair names the Codex form on the wait line");
  // Claude keeps its own route and the C67 TS2 final repeat.
  assert.match(fields.afterSigning, /as a background shell call \(run_in_background[\s\S]*once more as the final text of the message/u);
});

test("C73 G2 (B10 rest, AG6d): every printed timeout says awaiting-signature with exit 0, and the one final copy of the signing text stays for the PO's final message", () => {
  const fields = awaitSignatureFields({ root: "/p", proofPath: "scratch/acceptance-proof-0123456789abcdef.json", seconds: 570 });
  assert.match(fields.afterSigning, /PROOF-WAIT-TIMEOUT only means the file is not there yet \(status awaiting-signature, exit code 0\)/u);
  // C75 D (R-4): one timeout ends the polling, in one sentence, on every printer of the wait.
  assert.doesNotMatch(fields.afterSigning, /run waitAction again|windows in all/u, "no instruction to restart the wait after a timeout");
  assert.match(fields.afterSigning, /ends after this one timeout[\s\S]*waits for the PO's signature[\s\S]*end the turn[\s\S]*next session or turn[\s\S]*inspect readback/u);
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
  assert.match(fields.afterSigning, /write the same poNow sentence, including its command lines, once more as the final text of the message, with no tool call after it/u, "AG6d: the final-text copy (C67 TS2) is the delivered half; the wait's own first output is a follow-up");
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

test("C76 P1 (2): no signing step in the turn at all is still refused: no result, a result of an earlier turn, a result without its own tool call, another proof, another subject, a forged echo", () => {
  const root = freshRoot();
  const result = p1StepResult(root);
  const refusedWith = (transcript, options) => p1Guard(root, transcript, options)?.stderr ?? "";
  assert.match(refusedWith(p1Prompt()), /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "nothing printed in the turn");
  assert.match(refusedWith(`${p1Prompt("first")}${p1Use("toolu_step", p1StepCommand(root))}${p1Result("toolu_step", result)}${p1Prompt("a later turn")}`), /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "the step ran in an earlier turn");
  assert.match(refusedWith(`${p1Prompt()}${p1Result("toolu_orphan", result)}`), /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "a result bound to no tool call of the turn");
  assert.match(refusedWith(`${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Result("toolu_step", p1StepResult(root, { proofPath: "scratch/critical-push-proof-ffffffffffff.json" }))}`), /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "the step printed another proof's command");
  assert.match(refusedWith(`${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Result("toolu_step", p1StepResult(root, { subject: "b".repeat(64) }))}`), /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "the step printed the command for another subject");
  assert.match(refusedWith(`${p1Prompt()}${p1Use("toolu_echo", `echo ${JSON.stringify(result)}`)}${p1Result("toolu_echo", result)}`), /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "an echo of the text is no signing step (a model's own claim)");
  assert.match(refusedWith(`${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Result("toolu_step", JSON.stringify({ proofPath: P1_PROOF, note: "po-human-approval.mjs authorize-critical push" }))}`), /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "a result that is not a signing step's awaitSignature block");
  for (const forged of [`node ${join(root, "scratch", "scripts", "x.mjs")} --go`, `node -e "console.log(1)"`, `node ${join(root, "scratch", "push-prepare.mjs")}`, `node ${join(dirname(PROOF_WAIT_SCRIPT), "po-human-approval.mjs")} sign-intent`, `echo node ${join(dirname(PROOF_WAIT_SCRIPT), "push-prepare.mjs")}`]) {
    assert.match(refusedWith(`${p1Prompt()}${p1Use("toolu_f", forged)}${p1Result("toolu_f", result)}`), /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, `a call that does not run a script of the plugin's own scripts directory is no signing step: ${forged}`);
  }
  assert.match(refusedWith(`${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Line({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_step", content: result, is_error: true }] } })}`), /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "a failed step printed nothing to rely on");
  const closed = `${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Result("toolu_step", result)}${p1Use("toolu_w1", p1Wait(root))}${p1Result("toolu_w1", JSON.stringify({ status: "proof-present", proofPath: P1_PROOF }))}`;
  assert.match(refusedWith(closed), /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "a collected proof-present closes the ceremony: a later wait is a new one");
});

test("C76 P1 (3): the foreground refusal and the merged-signature rule of the other runners stay, with the signing step in the turn", () => {
  const root = freshRoot();
  const stepped = `${p1Prompt()}${p1Use("toolu_step", p1StepCommand(root))}${p1Result("toolu_step", p1StepResult(root))}`;
  assert.match(p1Guard(root, stepped, { background: false })?.stderr ?? "", /GUARD-PROOF-WAIT-FOREGROUND/u, "admission by the signing step never lifts the foreground refusal");
  // Codex and Antigravity are held to the text rule for the merged acceptance-and-push signature; their transcripts have no such route.
  const proof = "scratch/acceptance-push-proof-0123456789ab.json";
  writeFileSync(join(root, "scratch", "acceptance-push-request-0123456789ab.json"), JSON.stringify({ schema: "pipeline.feature-acceptance-push-request.v1", language: "en", subject: { acceptance: { start: { path: "README.md" }, criteria: { ids: ["AC-1"] } } } }));
  const codex = `${p1Line({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Preparing." }] } })}${p1Line({ type: "response_item", payload: { type: "function_call_output", output: p1StepResult(root, { proofPath: proof }) } })}`;
  const refusal = p1Guard(root, codex, { command: p1Wait(root, proof), runner: "codex", flushed: false });
  assert.match(refusal?.stderr ?? "", /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, "a Codex result of a signing step does not admit the merged wait");
});

test("C76 P1 (4): the refusal for a missing signing step no longer says the host merely had not written the message, and names the route that works", () => {
  const root = freshRoot();
  for (const flushed of [true, false]) {
    const stderr = p1Guard(root, p1Prompt(), { flushed })?.stderr ?? "";
    assert.match(stderr, /GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN/u, `flushed=${flushed}`);
    assert.match(stderr, /text printed before a tool call in the same message is not always written to the transcript/u, `flushed=${flushed}: the real cause is named`);
    assert.match(stderr, /run the step that prints the signing command[^\n]*in this same turn/u, `flushed=${flushed}: the step's result in this turn admits the wait`);
  }
});
