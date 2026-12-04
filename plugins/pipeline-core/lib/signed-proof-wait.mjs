// SPDX-License-Identifier: SUL-1.0
/**
 * C20 G20-30 (AC-108): after the PO runs the one signing command, the agent waits for the named proof file itself (a bounded poll,
 * the same shape as session-authority-repair.mjs `wait`) and then runs the existing import step; the PO is never asked to report back.
 * The wait only observes that a well-formed proof file exists. It never verifies a signature (the import step does), never prints the
 * file, and reads only the one path the signing step named.
 *
 * A proof reference is exactly one of: `scratch/<name>.json` below the project root (sign-intent --request writes its sibling proof
 * there), or an absolute path whose file name is `proof-<64 hex>.json` (the guard-override signature writes it into the key directory).
 *
 * C20e G20-76: authorize-critical mirrors request, proof, authority and signer into scratch/ under ONE fixed name per repository and
 * kind, so an older signature's mirror can already sit at the proof path. A caller that knows the subject it prepared passes
 * `subjectSha256`; the wait then counts a scratch proof as present only when its sibling request (the `proof-` -> `request-` name)
 * carries exactly that subject (the comparison pipeline-state approve-push makes) AND the proof signs that request's own intent.
 * Still no signature is verified and no key is read: the wait compares two strings the files already carry.
 */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CRITICAL_ACTION_APPROVAL_REQUEST_SCHEMA } from "./critical-action-approval-request.mjs";
import { readState } from "./pipeline-state-core.mjs";
import { sha256CanonicalJson } from "./plan-spec-state-v2.mjs";

export const PROOF_WAIT_SCHEMA = "pipeline.signed-proof-wait.v1";
// Greenfields 2026-11-08: 120 s ended every wait before a human had signed (8 and 39 minutes measured). Below the 600 s cap of a foreground shell call.
export const PROOF_WAIT_DEFAULT_SECONDS = 570;
export const PROOF_WAIT_MAX_SECONDS = 600;
/** C75 D (R-4; was 4 windows since C32: an AGY session timed out four times overnight, a Codex one was told to restart the wait over four windows): the agent waits ONE window, silently, then ends its turn. */
export const PROOF_WAIT_MAX_WINDOWS = 1;
/** The one sentence every wait instruction ends in, so the push driver, the acknowledgement route and the timeout repair cannot disagree. */
export const PROOF_WAIT_GIVE_UP = "Polling ends after this one timeout: the step waits for the PO's signature, so end the turn with one line saying so; the next session or turn checks the proof itself with the same inspect readback (no new wait, no restart loop, no receipt).";
/** C29 (C9): the label every wait result carries; the time waited for a human signature is PO wait, never active agent time. */
export const PROOF_WAIT_CLASS = "po-wait";
/** C73 G2 (CX5): Codex exec_command has no background mode; a wait yielded after 1000 ms and the turn ended (twice) with it. The one Codex route, said once for every printer of the wait. */
export const CODEX_WAIT_ROUTE = (seconds) => `On Codex (exec_command has no background mode) run waitAction as ONE foreground exec_command whose yield_time_ms covers the whole window (at least ${(seconds + 30) * 1000}), or poll its session with write_stdin until the output holds status proof-present or awaiting-signature; a short yield ends the wait (a 1000 ms yield did, when the turn ended), so the turn never ends while a proof is awaited.`;
export const PROOF_SCHEMA = "pipeline.po-approval-proof.v1";
export const PROOF_WAIT_SCRIPT = fileURLToPath(new URL("../scripts/proof-wait.mjs", import.meta.url));
const PO_HUMAN_APPROVAL_SCRIPT = fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url));
const SCRATCH_PROOF = /^scratch\/[A-Za-z0-9._-]*proof[A-Za-z0-9._-]*\.json$/u;
const KEY_DIRECTORY_PROOF = /^proof-([a-f0-9]{64})\.json$/u;

/** C72 W1-E1 (B10, Windows): a backslash is a separator there. Every reference is read through this one normalisation, so `scratch\x-proof-1.json` and `C:\keys\proof-<hex>.json` mean what the forward-slash spelling means. */
export const normalizeProofReference = (reference) => (typeof reference === "string" ? reference.replaceAll("\\", "/") : reference);
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:\//u;
const isAbsoluteReference = (reference) => isAbsolute(reference) || WINDOWS_DRIVE_PATH.test(reference);

/** Why a reference is not a proof reference (after separator normalisation), in words, or null when it is well formed. */
export function proofReferenceProblem(reference) {
  if (typeof reference !== "string" || reference === "") return "it is empty";
  const normal = normalizeProofReference(reference);
  if (normal.length > 400) return "it is longer than 400 characters";
  if (/[\u0000-\u001f\u007f]/u.test(normal)) return "it contains a control character";
  if (normal.split("/").some((part) => part === "." || part === "..")) return "it contains a dot segment (. or ..)";
  if (isAbsoluteReference(normal)) return KEY_DIRECTORY_PROOF.test(basename(normal)) ? null : "an absolute path must end in proof-<64 hex>.json";
  if (!normal.startsWith("scratch/")) return "a relative path is not below scratch/";
  return SCRATCH_PROOF.test(normal) ? null : "a scratch path must be scratch/<name>.json with proof in its name and only letters, digits, dot, dash and underscore";
}

/** `"scratch"` or `"key-directory"` for a well-formed reference, otherwise null. No dot segment is ever admitted; a backslash is read as a separator (C72 W1-E1). */
export function proofReferenceKind(reference) {
  if (proofReferenceProblem(reference) !== null) return null;
  const normal = normalizeProofReference(reference);
  return isAbsoluteReference(normal) ? "key-directory" : "scratch";
}

export const isProofSubjectSha256 = (value) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);

/** The mirrored request that sits beside a scratch proof (the `proof-` -> `request-` mapping sign-intent itself writes under), or null. */
function siblingRequestName(reference) {
  const name = basename(reference);
  return name.includes("proof-") ? name.replace("proof-", "request-") : null;
}

/** True only when the sibling request is a critical-action request for exactly `subjectSha256` and `proof` signs that request's intent. */
function proofBelongsToSubject(root, reference, proof, subjectSha256) {
  const requestName = siblingRequestName(reference);
  if (requestName === null) return false;
  const target = join(root, "scratch", requestName);
  try {
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > 1024 * 1024) return false;
    const request = JSON.parse(readFileSync(target, "utf8"));
    const intentSha256 = request?.approvalIntent?.sha256;
    return request?.schema === CRITICAL_ACTION_APPROVAL_REQUEST_SCHEMA && request?.action?.subjectSha256 === subjectSha256
      && isProofSubjectSha256(intentSha256) && proof.intentSha256 === intentSha256;
  } catch { return false; }
}

/**
 * `present` (a regular, well-formed proof file), `absent`, or `invalid` (something else sits at the path). With a subject (scratch
 * proofs only) a well-formed proof that does not belong to it is `stale`: an older signature's file, not signed yet for this subject.
 */
export function observeProofFile(root, rawReference, subjectSha256 = null) {
  const reference = normalizeProofReference(rawReference);
  const kind = proofReferenceKind(reference);
  if (kind === null) return { state: "invalid", reason: "not a proof reference" };
  const target = kind === "scratch" ? resolve(root, reference) : reference;
  let stat;
  try { stat = lstatSync(target); } catch (error) { return error?.code === "ENOENT" ? { state: "absent" } : { state: "invalid", reason: "unreadable" }; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > 1024 * 1024) return { state: "invalid", reason: "not a plain proof file" };
  if (kind === "scratch") {
    try { if (dirname(realpathSync(target)) !== realpathSync(join(root, "scratch"))) return { state: "invalid", reason: "outside scratch/" }; } catch { return { state: "invalid", reason: "unreadable" }; }
  }
  let proof;
  try { proof = JSON.parse(readFileSync(target, "utf8")); } catch { return { state: "invalid", reason: "not JSON" }; }
  if (proof?.schema !== PROOF_SCHEMA) return { state: "invalid", reason: "not a po-approval proof" };
  if (subjectSha256 === null || subjectSha256 === undefined || kind !== "scratch") return { state: "present" };
  return proofBelongsToSubject(root, reference, proof, subjectSha256) ? { state: "present" } : { state: "stale", reason: "its request does not carry the expected subject" };
}

// C75 GW-14 (greenfield 070_15, Claude on Windows): a JSON double-quoted Windows path doubles every backslash ("D:\\Dev\\x"). PowerShell keeps
// both, so the printed proof wait did not match the exact argv the guard admits and was refused while the Stop hook demanded it. On win32 a part
// that needs quoting is single-quoted instead: PowerShell and Git Bash both read a single-quoted word literally, with each backslash once. A part
// that holds a single quote keeps the JSON form (the two shells escape a single quote differently). Linux and macOS print exactly as before.
const quote = (part, platform) => (/^[A-Za-z0-9_@%+=:,./-]+$/u.test(part) ? part
  : platform === "win32" && !part.includes("'") ? `'${part}'` : JSON.stringify(part));
/** PowerShell runs a quoted executable only behind its call operator (Claude greenfield 2026-11-08: the repair text could not be pasted). */
// C73 S8 (E4): the PRINTED text names `node` (every other step does) where the structured action keeps its absolute interpreter, which a runner spawning without a shell may need.
export const commandText = ({ executable, argv }, platform = process.platform) => {
  const rendered = [executable === process.execPath ? "node" : executable, ...argv].map((part) => quote(part, platform)).join(" ");
  return platform === "win32" && (rendered.startsWith('"') || rendered.startsWith("'")) ? `& ${rendered}` : rendered;
};
const text = commandText;

/** The exact bounded wait for a proof reference; `--subject` (G20-76) follows `--timeout` and appears only when a subject is given. */
export function proofWaitCommand(root, proof, seconds = PROOF_WAIT_DEFAULT_SECONDS, subjectSha256 = null) {
  if (subjectSha256 !== null && !isProofSubjectSha256(subjectSha256)) throw new TypeError("the proof wait subject must be 64 lowercase hex characters");
  return { executable: process.execPath, argv: [PROOF_WAIT_SCRIPT, "--root", root, "--proof", proof, "--timeout", String(seconds), ...(subjectSha256 === null ? [] : ["--subject", subjectSha256])] };
}

/**
 * authorize-critical owns the `critical-*` mirror: its request appears only after that command ran and carries the digest under
 * approvalIntent, so sign-intent can never sign it. The wait has no plan, spec or expiry to rebuild that command from.
 */
const isCriticalMirrorProof = (proof) => basename(proof).startsWith("critical-");
const CRITICAL_SIGNING_STEP = "exactly the authorize-critical command the signing step printed (if it is gone, rerun the step that printed it)";

/** The PO's one signing command for a proof reference, derived by the naming convention sign-intent itself writes under; null when sign-intent cannot sign it. */
export function signCommandForProof(root, proof) {
  const kind = proofReferenceKind(proof);
  if (kind === "scratch") {
    const name = basename(proof);
    if (!name.includes("proof-") || isCriticalMirrorProof(proof)) return null;
    return { executable: process.execPath, argv: [PO_HUMAN_APPROVAL_SCRIPT, "sign-intent", "--repo-root", root, "--request", `scratch/${name.replace("proof-", "request-")}`] };
  }
  if (kind === "key-directory") {
    return { executable: process.execPath, argv: [PO_HUMAN_APPROVAL_SCRIPT, "sign-intent", "--repo-root", root, "--intent-sha256", KEY_DIRECTORY_PROOF.exec(basename(proof))[1]] };
  }
  return null;
}

/**
 * The fields every signing step carries beside its sign command (one builder for all of them): the exact proof path, the bounded
 * wait the agent runs itself, and the explicit statement that the PO reports nothing back.
 */
/**
 * The pasteable form of a signing command in any shape a step carries, in the spelling the PO is shown: the copy-safe rendering for
 * this platform (an object with posix/powershell forms, or a string), else its `command` text, else executable plus argv.
 */
function signingLine(signCommand, platform = process.platform) {
  if (typeof signCommand === "string" && signCommand.trim() !== "") return signCommand;
  if (signCommand === null || typeof signCommand !== "object") return null;
  const copy = signCommand.copyCommand;
  if (typeof copy === "string" && copy.trim() !== "") return copy;
  if (copy !== null && typeof copy === "object") {
    const shown = platform === "win32" ? copy.powershell : copy.posix;
    if (typeof shown === "string" && shown.trim() !== "") return shown;
  }
  if (typeof signCommand.command === "string" && signCommand.command.trim() !== "") return signCommand.command;
  return typeof signCommand.executable === "string" && Array.isArray(signCommand.argv) ? text(signCommand, platform) : null;
}

/**
 * C29 P2-6 (Claude greenfield run 3: three waits ran out while the PO asked what was needed): the one fixed text the agent hands the
 * PO, verbatim and once, before it waits. The sentence comes first, the one command last on its own lines (a copy-safe rendering can
 * span several lines); without a known command it names the signing step instead of inventing one.
 */
export function poNowSentence(signCommand, proofPath, platform = process.platform, { expiresAt = null, timeZone = undefined, notice = null } = {}) {
  const line = signingLine(signCommand, platform);
  const tail = `I wait for ${proofPath} myself, so you do not need to report back.`;
  // C75 D (R-4): the card names how long the command stays valid (local time first, then UTC); no known expiry means no sentence, never a guessed one.
  const extra = [signingValiditySentence(expiresAt, timeZone), notice].filter((part) => part !== null && part !== undefined).map((part) => ` ${part}`).join("");
  return line === null
    ? `Now from you: run the one signing command shown above in your own terminal; nothing else is needed. ${tail}${extra}`
    : `Now from you: run this one command in your own terminal; nothing else is needed. ${tail}${extra}\n${line}`;
}

/** C75 D (GW-14 edge): on win32 a command part holding an apostrophe keeps the JSON double-quoted form, which the guard reads with doubled backslashes, so the printed command is refused by its own guard. The typed notice names the cause and the way on. */
export function win32ApostropheNotice(commands, platform = process.platform) {
  if (platform !== "win32") return null;
  const holds = (command) => command !== null && typeof command === "object" && Array.isArray(command.argv) && [command.executable, ...command.argv].some((part) => typeof part === "string" && part.includes("'"));
  return commands.some(holds)
    ? "PROOF-WAIT-APOSTROPHE-PATH: the folder name holds an apostrophe ('), so on Windows the printed command below is in a form its own guard refuses (the guard reads the doubled backslashes literally). Way on: rename or move the project folder to a path without an apostrophe, or run the printed step from a shell opened in that folder."
    : null;
}

export function awaitSignatureFields({ root, proofPath, seconds = PROOF_WAIT_DEFAULT_SECONDS, subjectSha256 = null, signCommand = undefined, platform = process.platform, expiresAt = null, timeZone = undefined }) {
  const wait = proofWaitCommand(root, proofPath, seconds, subjectSha256);
  const signCommandValue = signCommand === undefined ? signCommandForProof(root, proofPath) : signCommand;
  const notice = win32ApostropheNotice([wait, signCommandValue], platform);
  // C72 W1-E1 (B10, D1): the signing command and the exact wait for the same proof, printed as ONE pair, so the agent copies both and the wait cannot be left out.
  const signAndWaitPair = [
    "1. Signing command: copy it verbatim into your reply text for the PO:",
    signingLine(signCommandValue, platform) ?? "(the signing step printed it; it cannot be derived here)",
    `2. Then, in the same turn, the exact wait for ${proofPath}, as a background shell call (run_in_background; on Codex one foreground exec_command, see afterSigning):`,
    text(wait, platform),
    ...(notice === null ? [] : [notice]),
  ].join("\n");
  return {
    proofPath,
    poNow: poNowSentence(signCommandValue, proofPath, platform, { expiresAt, timeZone, notice }),
    signAndWaitPair,
    reportBackRequired: false,
    waitAction: {
      kind: "command", ...wait, mutation: false, requiresConfirmation: false,
      expected: { schema: PROOF_WAIT_SCHEMA, statuses: ["proof-present"] },
    },
    // C68 D1 (A17): all three runners saw the PO paste a proof that this wait had already collected. The PO has nothing to paste back: the proof file is the whole hand-over.
    afterSigning: `Hand the PO the poNow sentence once, verbatim, as the last thing before the wait. `
      // C33A (Claude greenfield 2026-11-21, again after P2-6): the agent started the wait first and then wrote "with the command above"; the PO
      // never sees a tool result, so the command never reached them.
      + "The PO sees only the text of your own message, never a tool result, a JSON field or a background task: copy poNow INCLUDING its command lines into your message text, and never refer to a command shown above or elsewhere. "
      + "Order: first that text, then the wait; never start waitAction before the command is in your message. "
      + `Do not ask the PO to report back. After handing over the one signing command once, make the sentence the last text before the wait and start waitAction right after it as a background shell call (run_in_background, a shell-tool timeout above ${seconds} seconds; it returns as soon as ${proofPath} exists, or after ${seconds}s with one recovery). `
      // C67 TS2 (PO 2026-11-27, Claude Code: the signing output was still swallowed): the remote and desktop views fold the text that precedes a tool call together with it and
      // reliably show only the final text of a turn, so the same sentence is written once more after the background call has started. The guard still wants the first copy before the wait.
      + "Once that call has started, write the same poNow sentence, including its command lines, once more as the final text of the message, with no tool call after it, and end the turn: the remote and desktop views fold the text that precedes a tool call, so the PO reliably sees only the final text of a turn. This second copy is the only permitted repeat. "
      + `The exit of the background call wakes you for your next turn, then read the next step from the same inspect readback. A runner without such a wake, or a refused background call, runs waitAction in the same turn directly after the sentence instead. ${CODEX_WAIT_ROUTE(seconds)} Signing is a human step and can take many minutes: PROOF-WAIT-TIMEOUT only means the file is not there yet (status awaiting-signature, exit code 0), so the wait is not started a second time and there is no status message or repeated signing command. ${PROOF_WAIT_GIVE_UP} The waited time (waitedSeconds, waitClass "${PROOF_WAIT_CLASS}") is PO wait, never active agent time. Tell the PO which command to run, never that it happens automatically. Nothing to paste back: the PO pastes no proof, no output and no confirmation; the proof file written at ${proofPath} is the whole hand-over and this wait collects it.`
      + (subjectSha256 === null ? "" : ` The wait ends only for the expected subject ${subjectSha256}: an older signature's file at that path does not end it.`)
      // C72 W1-E1 (B10, D1): the agent that started the wait before its reply text carried the command, met the refusal and then ended its turn without a wait; the PO had to type "done".
      + " signAndWaitPair holds the signing command and its exact wait command as one block to copy. A wait refused because the command is not in your reply text is issued again at once, in the same turn, unchanged, after you put the command in your reply text; the turn never ends without a running wait.",
  };
}

/**
 * C66-TI T10 (PO decision 2026-11-24: expiry in local time first): the one line saying what is open for the PO. The State records no list of pending signing
 * cards a read-only wait could use, so the line names this wait's own deadline only (local wall-clock time and zone first, then the stored UTC value) and says
 * that no other pending decision is read here. A UTC or unknown zone shows UTC alone, never a guessed local time.
 */
const defaultTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
function whenTextIn(ms, timeZone) {
  const iso = new Date(ms).toISOString();
  const utc = `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
  if (typeof timeZone === "string" && /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$/u.test(timeZone)) {
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
      return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} local time (${timeZone}), which is ${utc} (stored as ${iso})`;
    } catch { /* an unknown zone keeps the UTC rendering */ }
  }
  return `${utc} (stored as ${iso})`;
}

/** C75 D (R-4): the one sentence a signing card carries about how long its command stays valid, local time first, then UTC; null when the expiry is absent or unreadable (never guessed, never lengthened). */
export function signingValiditySentence(expiresAt, timeZone = undefined) {
  const ms = typeof expiresAt === "string" && Number.isFinite(Date.parse(expiresAt)) ? Date.parse(expiresAt) : null;
  return ms === null ? null : `The command can be signed until ${whenTextIn(ms, timeZone === undefined ? defaultTimeZone() : timeZone)}; after that it is void and a new request is needed.`;
}

export function describeOpenForPo({ deadlineMs, timeZone = defaultTimeZone(), others = null }) {
  const whenText = (ms) => whenTextIn(ms, timeZone);
  const deadlineIso = new Date(deadlineMs).toISOString();
  const listed = Array.isArray(others) ? others.slice(0, OPEN_FOR_PO_MAX) : [];
  if (listed.length === 0) return { deadlineIso, otherPendingRead: false, summary: `Open for the PO: the signature this wait watches for, until ${whenText(deadlineMs)}; no other pending decision is read here (the State lists no pending signing cards for a read-only wait).` };
  const items = listed.map((entry) => `${entry.what}${entry.atMs === null ? " (no expiry recorded)" : `, ${entry.atLabel} ${whenText(entry.atMs)}`}`);
  return { deadlineIso, otherPendingRead: true, summary: `Open for the PO: the signature this wait watches for, until ${whenText(deadlineMs)}; also open in the State: ${items.join("; ")}.` };
}

const OPEN_FOR_PO_MAX = 5;
const validMs = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null);

/**
 * C67-TI2 T10: the other decisions open for the PO, read from the State: a pending push challenge (expiry) and a presented design approval request whose approval is not bound
 * yet. Read-only: readState takes no lock and writes nothing. Null when the State cannot be read (the summary then keeps today's sentence); never throws, at most 5 entries.
 */
export function readOpenDecisionsForPo(root) {
  try {
    const read = readState(root);
    if (read?.status !== "ok" || read.state === null || typeof read.state !== "object") return null;
    const { pendingPushChallenge: push, planPresentation: presentation, planApproval: approval, planSubmission: submission, activeFeature } = read.state;
    const found = [];
    if (push && typeof push === "object" && /^PO-[A-F0-9]{4}$/u.test(push.code ?? "") && validMs(push.expiresAt) !== null) {
      found.push({ kind: "push-challenge", what: `push challenge ${push.code} for ${String(push.remote).slice(0, 80)} ${String(push.destination).slice(0, 200)}`, atMs: validMs(push.expiresAt), atLabel: "expires" });
    }
    const requestPath = presentation?.designApprovalRequestPath;
    // C72 W1-E1 (C33): a request that was booked (the feature closed, or a newer submission replaced the presented one) is history, not an open decision; the State keeps `planPresentation` after the booking.
    let presentationIsCurrent = false;
    try { presentationIsCurrent = activeFeature !== null && typeof activeFeature === "object" && submission !== null && typeof submission === "object" && presentation?.submissionSha256 === sha256CanonicalJson(submission); } catch { /* an unreadable submission is not a current presentation */ }
    if (typeof requestPath === "string" && /^scratch\/design-approval-request-[a-f0-9]{64}\.json$/u.test(requestPath) && !approval?.designApprovalBinding && presentationIsCurrent) {
      found.push({ kind: "design-approval-request", what: `design approval request ${requestPath} presented, not signed yet`, atMs: validMs(presentation.presentedAt), atLabel: "presented" });
    }
    return found.slice(0, OPEN_FOR_PO_MAX);
  } catch { return null; }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** The mirror files of one signing kind (request, proof, authority, signer share one fixed name per repository), derived from the proof's own name. */
function staleMirrorNames(proof) {
  const name = basename(proof);
  const at = name.indexOf("proof-");
  if (at < 0) return [proof];
  const roles = name.startsWith("critical-") ? ["request", "proof", "authority", "signer"] : ["request", "proof"];
  return roles.map((role) => `scratch/${name.slice(0, at)}${role}-${name.slice(at + "proof-".length)}`);
}

/** A bounded poll. Result: `{ status: "proof-present" }` or a typed `refused` whose single `repair` is the recovery. */
export function waitForSignedProof({ root, proof: rawProof, timeoutSeconds = PROOF_WAIT_DEFAULT_SECONDS, subjectSha256 = null, now = Date.now, pause = sleep, observe = observeProofFile, timeZone = undefined }) {
  const proof = normalizeProofReference(rawProof);
  const problem = proofReferenceProblem(proof);
  if (problem !== null) {
    return { status: "refused", code: "PROOF-WAIT-ARGS", reason: `--proof must be scratch/<name>.json below the project, or an absolute proof-<64 hex>.json written by sign-intent; this one is refused because ${problem}`, repair: "pass the proofPath the signing step printed, unchanged" };
  }
  if (subjectSha256 !== null && !isProofSubjectSha256(subjectSha256)) {
    return { status: "refused", code: "PROOF-WAIT-ARGS", reason: "--subject must be 64 lowercase hex characters", repair: "pass the subject sha256 the signing step printed, unchanged, or leave --subject out" };
  }
  const started = now();
  const deadline = started + timeoutSeconds * 1000;
  // C29 (Codex run 3, C9; PO tile 2026-11-13 "bounded wait, silent"): every result labels the time it waited as PO wait, so a timeline or
  // report nets it out of agent time instead of counting it as active work.
  const openForPo = describeOpenForPo({ deadlineMs: deadline, others: readOpenDecisionsForPo(root), ...(timeZone === undefined ? {} : { timeZone }) });
  const waited = () => ({ waitedSeconds: Math.max(0, Math.round((now() - started) / 1000)), waitClass: PROOF_WAIT_CLASS, openForPo });
  let last;
  for (;;) {
    last = observe(root, proof, subjectSha256);
    if (last.state === "present") return { status: "proof-present", proofPath: proof, ...waited(), pasteBack: false, next: "The proof is collected: there is nothing to paste back and the PO reports nothing. Run the recording step that the signing step printed, unchanged, now." };
    if (now() >= deadline) break;
    pause(Math.min(500, Math.max(1, deadline - now())));
  }
  const sign = signCommandForProof(root, proof);
  const again = text(proofWaitCommand(root, proof, timeoutSeconds, subjectSha256));
  const critical = isCriticalMirrorProof(proof) ? `ask the PO once to run ${CRITICAL_SIGNING_STEP}` : null;
  if (last.state !== "stale" && last.state !== "invalid") {
    // C29 (C9): a timeout is not news. The signing command was handed over once before the wait; repeating it or posting a status
    // message on every timeout is the toil the run showed (570 s of active waiting with repeated messages).
    const handed = isCriticalMirrorProof(proof) ? CRITICAL_SIGNING_STEP : (sign === null ? "the signing step" : text(sign));
    // C72 W3-E2 (B10): a timed-out wait is the expected state of a human step, not a refusal: status awaiting-signature (the script exits 0), the typed code stays.
    // C73 S3-A (Claude greenfield 2026-11-30): the default wait is 570 s (cap 600) and ended while the PO was still signing; every printed wait command carries its seconds explicitly, so the default is not what a run uses and is left as it is.
    // The result instead carries the signing command and this identical wait as ONE block, for the agent whose PO asks where the command is (AGY: it was collapsed above a background wait) or who must show it again; the silent default stays.
    const pair = awaitSignatureFields({ root, proofPath: proof, seconds: timeoutSeconds, subjectSha256 }).signAndWaitPair;
    return { status: "awaiting-signature", code: "PROOF-WAIT-TIMEOUT", proofPath: proof, ...waited(), reason: `no signed proof appeared at ${proof} within ${timeoutSeconds}s; signing is a human step and the time waited is PO wait`, signAndWaitPair: pair,
      repair: `the PO already has the one signing command (${handed}); do not repeat it and post no status message. ${PROOF_WAIT_GIVE_UP} Only when the PO asks where the command is, or the command is no longer in view, show signAndWaitPair: the signing command and this identical wait as one block.` };
  }
  if (last.state === "stale") {
    return { status: "refused", code: "PROOF-WAIT-STALE", proofPath: proof, ...waited(), reason: `a signed proof sits at ${proof} but it is an older signature's mirror, not one for the expected subject (${last.reason})`,
      repair: `rename (do not remove) the older mirror files ${staleMirrorNames(proof).join(", ")}; ${critical ?? (sign === null ? "sign again" : `then ask the PO once to run exactly this signing command: ${text(sign)}`)}; then run ${again}` };
  }
  return { status: "refused", code: "PROOF-WAIT-INVALID", proofPath: proof, ...waited(), reason: `a file sits at ${proof} but it is not a signed proof (${last.reason})`,
    repair: `${critical ?? (sign === null ? "sign again" : `have the PO run the one signing command again: ${text(sign)}`)}; then run ${again}` };
}
