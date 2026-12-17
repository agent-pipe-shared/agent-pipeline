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
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { boundedCopySafeCommand } from "./copy-safe-command.mjs";
import { DEFAULT_SIGNATURE_WINDOW_MS, signatureRenewalHint } from "./critical-action-authorization.mjs";
import { renderCompactSingleLineCommand } from "./copy-safe-command.mjs";
import { CRITICAL_ACTION_APPROVAL_REQUEST_SCHEMA } from "./critical-action-approval-request.mjs";
import { readState } from "./pipeline-state-core.mjs";
import { sha256CanonicalJson } from "./plan-spec-state-v2.mjs";
import { parseYaml } from "./yaml-lite.mjs";

export { DEFAULT_SIGNATURE_WINDOW_MS, signatureRenewalHint };

export const SIGNATURE_WAIT_MODES = Object.freeze(["auto", "off"]);
export const DEFAULT_SIGNATURE_WAIT_MODE = "auto";
const SIGNATURE_WAIT_YAML_MAX_BYTES = 256 * 1024;

/**
 * Resolve `gates.signature_wait` (`auto` | `off`, default `auto`).
 * Precedence: `env.PIPELINE_SIGNATURE_WAIT` -> physical non-symlink bounded
 * `<root>/pipeline.user.yaml` -> default (`auto`). Never throws.
 */
export function readSignatureWaitMode(root, { env = process.env } = {}) {
  try {
    const rawEnv = env?.PIPELINE_SIGNATURE_WAIT;
    if (typeof rawEnv === "string") {
      const normalized = rawEnv.trim().toLowerCase();
      if (SIGNATURE_WAIT_MODES.includes(normalized)) return { mode: normalized, source: "env" };
    }
    if (typeof root !== "string" || root.trim() === "") return { mode: DEFAULT_SIGNATURE_WAIT_MODE, source: "default" };
    const file = join(root, "pipeline.user.yaml");
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > SIGNATURE_WAIT_YAML_MAX_BYTES) {
      return { mode: DEFAULT_SIGNATURE_WAIT_MODE, source: "default" };
    }
    if (dirname(realpathSync(file)) !== realpathSync(root)) {
      return { mode: DEFAULT_SIGNATURE_WAIT_MODE, source: "default" };
    }
    const parsed = parseYaml(readFileSync(file, "utf8"));
    const rawYaml = parsed?.gates?.signature_wait;
    if (typeof rawYaml === "string") {
      const normalized = rawYaml.trim().toLowerCase();
      if (SIGNATURE_WAIT_MODES.includes(normalized)) return { mode: normalized, source: "pipeline.user.yaml" };
    }
  } catch { /* fail-safe default */ }
  return { mode: DEFAULT_SIGNATURE_WAIT_MODE, source: "default" };
}

export const SIGNATURE_ACTION_KINDS = Object.freeze(["acceptance", "acceptance-push", "human-guard-override", "push", "pr-merge", "plan", "sbom-override", "signature"]);
const ACTION_COPY = Object.freeze({ acceptance: ["ACCEPTANCE SIGNATURE — Signs final product acceptance for the feature", "Record final PO acceptance for the feature and authorize the prepared action."], "acceptance-push": ["ACCEPTANCE + PUSH SIGNATURE — Signs final product acceptance AND authorizes pushing the close commits", "Record final PO acceptance for the feature and authorize pushing the close commits to the bound target."], "human-guard-override": ["GUARD OVERRIDE SIGNATURE — Authorizes a guard override ONLY (this is NOT product acceptance)", "Authorize the scoped guard override only (does NOT accept the feature)."], push: ["PUSH SIGNATURE — Authorizes git push to the target remote", "Authorize pushing the verified branch/commit to the target remote."], "pr-merge": ["PR-MERGE SIGNATURE — Authorizes merging the verified pull request", "Authorize merging the verified pull request into the target base branch."], plan: ["PLAN APPROVAL SIGNATURE — Approves the feature design/plan", "Approve the presented feature design/plan so implementation can begin."], "sbom-override": ["SBOM OVERRIDE SIGNATURE — Authorizes an SBOM override", "Authorize the scoped SBOM gate override."], signature: ["PO SIGNATURE — Authorizes the requested pipeline action", "Sign the pending pipeline request."] });
export function inferSignatureActionKind({ actionKind = null, proofPath = "" } = {}) {
  const n = typeof proofPath === "string" ? proofPath.replaceAll("\\", "/") : "";
  const isMergedAcceptancePush = /(?:^|\/)acceptance-push-(?:proof|request)-/u.test(n);
  if (isMergedAcceptancePush && (actionKind == null || actionKind === "acceptance")) return "acceptance-push";
  if (typeof actionKind === "string" && SIGNATURE_ACTION_KINDS.includes(actionKind)) return actionKind;
  return isMergedAcceptancePush ? "acceptance-push" : n.includes("acceptance") ? "acceptance" : n.includes("pr-merge-proof") ? "pr-merge" : (n.includes("critical-push-") || n.includes("push-proof") || n.includes("/push")) ? "push" : (n.includes("design-") || n.includes("plan-")) ? "plan" : n.includes("sbom") ? "sbom-override" : KEY_DIRECTORY_PROOF.test(basename(n)) ? "human-guard-override" : "signature";
}
export const signatureActionBanner = (k = "signature") => (ACTION_COPY[k] ?? ACTION_COPY.signature)[0];
const defaultPurposeForKind = (k) => (ACTION_COPY[k] ?? ACTION_COPY.signature)[1];
function wslDistro(platform = process.platform, env = process.env) {
  if (platform === "win32") return null;
  const name = env?.WSL_DISTRO_NAME;
  return typeof name === "string" && /^[A-Za-z0-9._-]{1,64}$/u.test(name) ? name : null;
}
function signingCommandForms(c, { platform = process.platform, env = process.env } = {}) {
  if (typeof c === "string" && c.trim()) return { posix: c, windows: c };
  if (!c || typeof c !== "object") return null;
  const distro = wslDistro(platform, env);
  const hasArgv = typeof c.executable === "string" && Array.isArray(c.argv);
  if (c.copyCommand?.posix && c.copyCommand?.powershell) {
    if (distro !== null && hasArgv && c.executable !== "wsl.exe") {
      const wsl = boundedCopySafeCommand({ executable: "wsl.exe", argv: ["-d", distro, "--", c.executable, ...c.argv], forceCopyCommand: true }).copyCommand;
      return { posix: c.copyCommand.posix, windows: wsl.powershell };
    }
    return { posix: c.copyCommand.posix, windows: c.copyCommand.powershell };
  }
  if (hasArgv) {
    const exec = c.executable === process.execPath ? "node" : c.executable;
    const cc = boundedCopySafeCommand({ executable: exec, argv: c.argv, forceCopyCommand: true }).copyCommand;
    if (distro !== null && c.executable !== "wsl.exe") {
      const wsl = boundedCopySafeCommand({ executable: "wsl.exe", argv: ["-d", distro, "--", c.executable, ...c.argv], forceCopyCommand: true }).copyCommand;
      return { posix: cc.posix, windows: wsl.powershell };
    }
    return { posix: cc.posix, windows: cc.powershell };
  }
  const s = typeof c.copyCommand === "string" && c.copyCommand.trim() ? c.copyCommand : (typeof c.command === "string" && c.command.trim() ? c.command : null);
  return s ? { posix: s, windows: s } : null;
}
function fencePreRenderedBlock(text) {
  if (!/(?:^|\n)(?:POSIX:|PowerShell:)\r?(?:\n|$)/u.test(text)) return text;
  const lines = text.split(/\r?\n/u);
  const out = [];
  let inFence = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      out.push(line);
      i += 1;
      continue;
    }
    const lang = !inFence && line.trimEnd() === "POSIX:" ? "bash"
      : !inFence && line.trimEnd() === "PowerShell:" ? "powershell"
      : null;
    out.push(line);
    i += 1;
    if (lang === null) continue;
    if (i < lines.length && lines[i].trimStart().startsWith("```")) continue;
    const block = [];
    while (
      i < lines.length
      && lines[i].trim() !== ""
      && !lines[i].trimStart().startsWith("```")
      && !/^(?:Step:|POSIX:|PowerShell:|cmd\.exe:|Copy exactly ONE )/u.test(lines[i])
    ) {
      block.push(lines[i]);
      i += 1;
    }
    if (block.length > 0) {
      out.push(`\`\`\`${lang}`, ...block, "```");
    }
  }
  return out.join("\n");
}
const formatDualCommands = (f) => (!f ? null : f.posix === f.windows ? fencePreRenderedBlock(f.posix) : `POSIX:\n\`\`\`bash\n${f.posix}\n\`\`\`\nPowerShell:\n\`\`\`powershell\n${f.windows}\n\`\`\``);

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
/** C102-W5 (Signature Waiter v2): per-mode Codex wait instruction (`auto` runs ONE foreground exec_command after emitting poNow; `off` uses chat reply). */
export const CODEX_WAIT_ROUTE = (seconds = PROOF_WAIT_DEFAULT_SECONDS, mode = DEFAULT_SIGNATURE_WAIT_MODE) => {
  if (mode === "off") {
    return "On Codex (as on every runner), hand poNow verbatim with both POSIX and PowerShell commands in your final visible message, then end your turn and wait for the PO's chat reply; never launch any background or blocking foreground proof-wait command.";
  }
  const yieldMs = (Number(seconds) + 30) * 1000;
  return `On Codex (exec_command has no background mode), emit poNow verbatim in assistant commentary FIRST so the PO sees the signing command before the wait blocks, then run waitAction as ONE foreground exec_command with yield_time_ms >= ${yieldMs} (or poll its session with write_stdin until the output holds status proof-present or awaiting-signature); when status is "proof-present", emit one short visible status line to the PO (e.g. "Signature detected — verifying proof and continuing.") before starting the next tool call. If waitAction ends with status "awaiting-signature", ALWAYS include the complete verbatim poNow signing command block in your final_answer (Codex folds earlier commentary once final_answer is emitted) and do NOT start a second wait. The turn never ends while a proof is awaited.`;
};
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

/** Extract the bound 64-hex intent digest from a scratch proof's sibling request file when present; null otherwise. */
function siblingRequestIntentSha256(root, reference) {
  const requestName = siblingRequestName(reference);
  if (requestName === null) return null;
  const target = join(root, "scratch", requestName);
  try {
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > 1024 * 1024) return null;
    if (dirname(realpathSync(target)) !== realpathSync(join(root, "scratch"))) return null;
    const request = JSON.parse(readFileSync(target, "utf8"));
    for (const candidate of [request?.intentSha256, request?.approvalIntent?.sha256, request?.intent?.sha256]) {
      if (isProofSubjectSha256(candidate)) return candidate;
    }
    return null;
  } catch { return null; }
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
  if (kind === "key-directory") {
    const expectedIntent = KEY_DIRECTORY_PROOF.exec(basename(reference))?.[1] ?? null;
    if (expectedIntent !== null && typeof proof.intentSha256 === "string" && proof.intentSha256 !== expectedIntent) {
      return { state: "stale", reason: "its intentSha256 does not match the proof filename" };
    }
    return { state: "present" };
  }
  if (subjectSha256 === null || subjectSha256 === undefined) {
    const expectedIntent = siblingRequestIntentSha256(root, reference);
    if (expectedIntent !== null && proof.intentSha256 !== expectedIntent) {
      return { state: "stale", reason: "its intentSha256 does not match the sibling request" };
    }
    return { state: "present" };
  }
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

const INTERACTIVE_TERMINAL_WARNING = "Run this in a separate external or integrated terminal (never via Claude Code's ! prefix, which has no /dev/tty and fails with pipeline.signing-requires-attended-terminal).";

function repoRootFromSignCommand(signCommand) {
  const argv = signCommand && typeof signCommand === "object" && Array.isArray(signCommand.argv) ? signCommand.argv : null;
  if (!argv) return null;
  const idx = argv.indexOf("--repo-root");
  if (idx === -1 || idx + 1 >= argv.length) return null;
  const value = argv[idx + 1];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/**
 * C29 P2-6 (Claude greenfield run 3: three waits ran out while the PO asked what was needed): the one fixed text the agent hands the
 * PO, verbatim and once, before it waits. The sentence comes first, the one command last on its own lines (a copy-safe rendering can
 * span several lines); without a known command it names the signing step instead of inventing one.
 */
export function poNowSentence(signCommand, proofPath, platform = process.platform, { expiresAt = null, timeZone = undefined, notice = null, actionKind = null, purpose = null, env = process.env, compactSignCommand = undefined, signatureWaitMode = DEFAULT_SIGNATURE_WAIT_MODE, root = null } = {}) {
  const kind = inferSignatureActionKind({ actionKind, proofPath }), line = signingLine(signCommand, platform), forms = signingCommandForms(signCommand, { platform, env }) ?? (line ? { posix: line, windows: line } : null), cmdBlock = formatDualCommands(forms), validity = signingValiditySentence(expiresAt, timeZone), hdr = `[${signatureActionBanner(kind)}]\n${purpose ? `Purpose: ${purpose}\n` : ""}`;
  const resolvedRoot = typeof root === "string" && root.trim() !== "" ? root : repoRootFromSignCommand(signCommand);
  const compact = compactSignCommand === undefined ? compactSignCommandForProof(proofPath, resolvedRoot) : compactSignCommand;
  const waitMode = signatureWaitMode === "off" ? "off" : DEFAULT_SIGNATURE_WAIT_MODE;
  const waitTail = waitMode === "off"
    ? `Run this in your own terminal, then reply in chat once signed (proof path: ${proofPath}; nothing to paste back).`
    : `I am waiting for ${proofPath} automatically, so you do not need to reply in chat (nothing to paste back).`;
  const extra = [validity, validity === null ? null : signatureRenewalHint({ actionKind: kind }), notice].filter((p) => p != null).map((p) => ` ${p}`).join(""), tail = `${waitTail} ${INTERACTIVE_TERMINAL_WARNING}${extra}`;
  const compactLine = compact === null ? "" : `\nShort one-line form (when your terminal does not wrap lines): ${compact}`;
  return cmdBlock === null ? `${hdr}Now from you: run the one signing command shown above in your own terminal; nothing else is needed. ${tail}${compactLine}` : `${hdr}Now from you: run the signing command for your shell in your own terminal; nothing else is needed. ${tail}\n${cmdBlock}${compactLine}`;
}

/** C75 D (GW-14 edge): on win32 a command part holding an apostrophe keeps the JSON double-quoted form, which the guard reads with doubled backslashes, so the printed command is refused by its own guard. The typed notice names the cause and the way on. */
export function win32ApostropheNotice(commands, platform = process.platform) {
  if (platform !== "win32") return null;
  const holds = (command) => command !== null && typeof command === "object" && Array.isArray(command.argv) && [command.executable, ...command.argv].some((part) => typeof part === "string" && part.includes("'"));
  return commands.some(holds)
    ? "PROOF-WAIT-APOSTROPHE-PATH: the folder name holds an apostrophe ('), so on Windows the printed command below is in a form its own guard refuses (the guard reads the doubled backslashes literally). Way on: rename or move the project folder to a path without an apostrophe, or run the printed step from a shell opened in that folder."
    : null;
}

export function compactSignCommandForProof(proof, root = null) {
  const kind = proofReferenceKind(proof);
  if (kind !== "scratch") return null;
  const name = basename(proof);
  if (!name.includes("proof-") || isCriticalMirrorProof(proof)) return null;
  const repoRootArgs = typeof root === "string" && root.trim() !== "" ? ["--repo-root", root] : [];
  return renderCompactSingleLineCommand({
    executable: "node",
    argv: [PO_HUMAN_APPROVAL_SCRIPT, "sign-intent", ...repoRootArgs, "--request", `scratch/${name.replace("proof-", "request-")}`],
  });
}

export function awaitSignatureFields({ root, proofPath, seconds = PROOF_WAIT_DEFAULT_SECONDS, subjectSha256 = null, signCommand = undefined, platform = process.platform, env = process.env, expiresAt = null, timeZone = undefined, actionKind = null, purpose = null, signatureWaitMode = undefined }) {
  const explicitMode = typeof signatureWaitMode === "string" && SIGNATURE_WAIT_MODES.includes(signatureWaitMode.trim().toLowerCase()) ? signatureWaitMode.trim().toLowerCase() : null;
  const waitMode = explicitMode ?? readSignatureWaitMode(root, { env }).mode;
  const resolvedKind = inferSignatureActionKind({ actionKind, proofPath }), actionBanner = signatureActionBanner(resolvedKind), resolvedPurpose = typeof purpose === "string" && purpose.trim() ? purpose : defaultPurposeForKind(resolvedKind), wait = proofWaitCommand(root, proofPath, seconds, subjectSha256), signCmd = signCommand === undefined ? signCommandForProof(root, proofPath) : signCommand, commands = signingCommandForms(signCmd, { platform, env }), notice = win32ApostropheNotice([signCmd], platform), compactSignCommand = compactSignCommandForProof(proofPath, root);
  const renderedBlock = formatDualCommands(commands);
  const powershellOnly = platform === "win32" && typeof renderedBlock === "string" && /^PowerShell:/mu.test(renderedBlock) && !/^POSIX:/mu.test(renderedBlock);
  const signAndWaitPair = waitMode === "off"
    ? [`[${actionBanner}]`, powershellOnly ? "Signing command (copy the PowerShell signing command verbatim into your reply text for the PO):" : "Signing command (copy both POSIX and PowerShell verbatim into your reply text for the PO):", INTERACTIVE_TERMINAL_WARNING, renderedBlock ?? "(the signing step printed it; it cannot be derived here)", ...(notice === null ? [] : [notice])].join("\n")
    : [
        `[${actionBanner}]`,
        `Step 1 — Agent proof-wait command (run this background/foreground proof-wait.mjs command first on Claude Code/Antigravity, or after showing poNow on Codex): ${text(wait, platform)}`,
        powershellOnly ? "Step 2 — Signing command (copy the PowerShell signing command verbatim into your reply text for the PO):" : "Step 2 — Signing command (copy both POSIX and PowerShell verbatim into your reply text for the PO):",
        INTERACTIVE_TERMINAL_WARNING,
        renderedBlock ?? "(the signing step printed it; it cannot be derived here)",
        ...(notice === null ? [] : [notice]),
      ].join("\n");
  const cmdInstruction = powershellOnly ? "with the PowerShell signing command" : "with both POSIX and PowerShell commands";
  const subjectNote = subjectSha256 === null ? "" : ` The proof must match expected subject ${subjectSha256}.`;
  const afterSigning = waitMode === "off"
    ? `Hand the PO the poNow block once, verbatim, ${cmdInstruction} in your final visible message, then stop your turn and wait for the PO's chat reply. Never launch any background wait command or ask the PO to paste back the proof file. Once the PO replies in chat, verify the proof file directly at ${proofPath} (then read the next step from the same inspect readback).${subjectNote}`
    : [
        `Signature Waiter v2 (gates.signature_wait: auto; set gates.signature_wait: off in pipeline.user.yaml or PIPELINE_SIGNATURE_WAIT=off to opt out):`,
        `On Claude Code, start waitAction (${text(wait, platform)}) with run_in_background: true FIRST. Hand the PO the poNow block once, verbatim, ${cmdInstruction} as your FINAL visible message with no tool call after it. When the background proof-wait completes, do NOT Read /tmp/.../tasks/*.output (blocked by GUARD-READ-TARGET); run the recording step or pipeline-state.mjs inspect directly.`,
        `On Antigravity, start waitAction via run_command with WaitMsBeforeAsync: 500 FIRST, then hand the PO the poNow block once, verbatim, ${cmdInstruction} as your FINAL visible message with no tool call after it.`,
        `${CODEX_WAIT_ROUTE(seconds, "auto")} Hand poNow ${cmdInstruction}.`,
        `One timeout window (${PROOF_WAIT_MAX_WINDOWS} window of ${seconds}s): ${PROOF_WAIT_GIVE_UP}`,
        `Never ask the PO to paste back the proof file (nothing to paste back); once proof-present arrives at ${proofPath}, emit one short visible status line to the PO ("Signature detected — verifying proof and continuing.") before starting the next tool call, then read the next step from the same inspect readback.${subjectNote}`,
      ].join(" ");
  return { proofPath, signatureWaitMode: waitMode, actionKind: resolvedKind, actionBanner, purpose: resolvedPurpose, commands, ...(compactSignCommand === null ? {} : { compactSignCommand }), reportBackRequired: false, signAndWaitPair, poNow: poNowSentence(signCmd, proofPath, platform, { expiresAt, timeZone, notice, actionKind: resolvedKind, purpose: resolvedPurpose, env, compactSignCommand, signatureWaitMode: waitMode }), waitAction: { kind: "command", ...wait, mutation: false, requiresConfirmation: false, expected: { schema: PROOF_WAIT_SCHEMA, statuses: ["proof-present"] } }, afterSigning };
}

/** Compact wait guidance shared by `push-prepare.mjs` (<= 72 col stderr lines) and `push-init.mjs` (`humanGate` hint). */
export function pushPrepareWaitGuidance({ mode = DEFAULT_SIGNATURE_WAIT_MODE, proofPath = null, seconds = PROOF_WAIT_DEFAULT_SECONDS, subjectSha256 = null } = {}) {
  const waitMode = mode === "off" ? "off" : DEFAULT_SIGNATURE_WAIT_MODE;
  const targetProof = typeof proofPath === "string" && proofPath.trim() !== "" ? proofPath.trim() : "report.awaitSignature.proofPath";
  const yieldMs = (Number(seconds) + 30) * 1000;
  const waitActionText = isProofSubjectSha256(subjectSha256) ? `awaitSignature.waitAction verbatim (including --subject ${subjectSha256})` : "awaitSignature.waitAction verbatim";
  if (waitMode === "off") {
    return {
      stderrLines: [
        "Agent, after handing the human signing command above verbatim:",
        "stop your turn and wait for the PO's chat reply (nothing to",
        "paste back; never launch proof-wait.mjs), then run approve-push.",
      ],
      hint: `Write awaitSignature.poNow (both POSIX and PowerShell commands) verbatim into your final visible message, then end your turn and wait for the PO's chat reply. Never launch any background or blocking foreground proof-wait command, and never ask the PO to paste back the proof file (nothing to paste back). Once the PO replies in chat, verify the proof directly at ${targetProof} and continue with approve-push. ${PROOF_WAIT_GIVE_UP}`,
    };
  }
  return {
    stderrLines: [
      "Agent, start waitAction (proof-wait.mjs) first on Claude Code",
      "(run_in_background: true) or Antigravity (WaitMsBeforeAsync: 500),",
      "then hand the PO poNow verbatim as your final visible message.",
      "On Codex, emit poNow verbatim first, then run waitAction as one",
      `foreground exec_command (${seconds}s window). Nothing to paste back;`,
      "once proof-present arrives, emit one short visible status line",
      '("Signature detected — verifying proof and continuing.") and',
      "run approve-push.",
    ],
    hint: `Write awaitSignature.poNow (both POSIX and PowerShell commands) verbatim as your final visible message after starting ${waitActionText} (Claude Code run_in_background: true; Antigravity run_command with WaitMsBeforeAsync: 500), or on Codex emit awaitSignature.poNow verbatim in assistant commentary first then run awaitSignature.waitAction verbatim as one foreground exec_command (yield_time_ms >= ${yieldMs}; ${seconds}s window). Never ask the PO to paste back the proof file (nothing to paste back). Once proof-present arrives at ${targetProof}, emit one short visible status line to the PO ("Signature detected — verifying proof and continuing.") before running approve-push. ${PROOF_WAIT_GIVE_UP}`,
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

const signCmds = (r, args) => signingCommandForms({ executable: "node", argv: [PO_HUMAN_APPROVAL_SCRIPT, "sign-intent", "--repo-root", r, ...args] });
const readJsonSafe = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
const expiryOf = (o) => (typeof o?.action?.expiresAt === "string" ? o.action.expiresAt : (typeof o?.expiresAt === "string" ? o.expiresAt : null));
const listSorted = (d) => { try { return existsSync(d) ? readdirSync(d).sort() : []; } catch { return []; } };
const card = (kind, actionKind, extra, expiresAt, tz, purpose) => { const atMs = validMs(expiresAt); return { kind, actionKind, actionBanner: signatureActionBanner(actionKind), ...extra, purpose: typeof purpose === "string" && purpose.trim() ? purpose : defaultPurposeForKind(actionKind), expiresAt, expiryText: atMs === null ? null : whenTextIn(atMs, tz), atMs: extra.atMs ?? atMs, atLabel: extra.atLabel ?? "expires" }; };

function readDirPendingCards(root, tz, seen) {
  const cards = [], scratchDir = join(root, "scratch"), overrideDir = join(root, ".git", "agent-pipeline", "human-guard-overrides");
  for (const name of listSorted(scratchDir)) {
    const reqPath = `scratch/${name}`, proofName = name.replace("request-", "proof-"), req = /^[A-Za-z0-9._-]*request-[A-Za-z0-9._-]+\.json$/u.test(name) && !name.startsWith("design-approval-request-") && !seen.has(reqPath) && !existsSync(join(scratchDir, proofName)) ? readJsonSafe(join(scratchDir, name)) : null;
    if (!req || typeof req !== "object") continue;
    const hasAcc = Boolean(req.subject?.acceptance) || name.includes("acceptance"), ak = hasAcc ? "acceptance" : inferSignatureActionKind({ proofPath: `scratch/${proofName}` }), fid = req.subject?.acceptance?.featureId;
    cards.push(card(hasAcc ? "acceptance-push-request" : "signature-request", ak, { requestPath: reqPath, proofPath: `scratch/${proofName}`, what: `${ak} request ${reqPath}`, commands: signCmds(root, ["--request", reqPath]) }, expiryOf(req), tz, req.purpose || (hasAcc ? `Accept feature ${typeof fid === "string" ? fid : ""} and authorize the prepared push.`.replace("  ", " ") : "")));
  }
  for (const name of listSorted(overrideDir)) {
    const raw = name.endsWith(".json") ? readJsonSafe(join(overrideDir, name)) : null, sha = /^[a-f0-9]{64}$/u.test(raw?.intentSha256 ?? "") ? raw.intentSha256 : (/^([a-f0-9]{64})\.json$/u.exec(name)?.[1] ?? null), exp = expiryOf(raw);
    if (sha !== null && validMs(exp) !== null) cards.push(card("human-guard-override-request", "human-guard-override", { intentSha256: sha, what: `guard-override request ${sha.slice(0, 12)}`, commands: signCmds(root, ["--intent-sha256", sha]) }, exp, tz, raw?.purpose));
  }
  return cards;
}

/** C67-TI2 T10 + ADR-0128 GF16-32: pending decisions and signature cards open for the PO across restarts. Read-only; null when State unreadable. */
export function readOpenDecisionsForPo(root, { timeZone = undefined } = {}) {
  try {
    const read = readState(root);
    if (read?.status !== "ok" || read.state === null || typeof read.state !== "object") return null;
    const tz = timeZone === undefined ? defaultTimeZone() : timeZone, { pendingPushChallenge: push, planPresentation: pres, planApproval: appr, planSubmission: sub, activeFeature } = read.state, found = [], seen = new Set(), reqPath = pres?.designApprovalRequestPath;
    if (push && typeof push === "object" && /^PO-[A-F0-9]{4}$/u.test(push.code ?? "") && validMs(push.expiresAt) !== null) found.push(card("push-challenge", "push", { what: `push challenge ${push.code} for ${String(push.remote).slice(0, 80)} ${String(push.destination).slice(0, 200)}`, commands: null }, push.expiresAt, tz));
    let cur = false; try { cur = activeFeature !== null && typeof activeFeature === "object" && sub !== null && typeof sub === "object" && pres?.submissionSha256 === sha256CanonicalJson(sub); } catch {}
    if (typeof reqPath === "string" && /^scratch\/design-approval-request-[a-f0-9]{64}\.json$/u.test(reqPath) && !appr?.designApprovalBinding && cur) {
      seen.add(reqPath);
      const proofPath = reqPath.replace("request-", "proof-");
      const signed = observeProofFile(root, proofPath).state === "present";
      found.push(card("design-approval-request", "plan", {
        requestPath: reqPath,
        ...(signed ? { signed: true, proofPath } : {}),
        what: signed
          ? `design approval request ${reqPath} SIGNED (proof present at ${proofPath}; run nextAction approve-plan — do NOT ask the PO to sign again)`
          : `design approval request ${reqPath} presented, not signed yet`,
        commands: signed ? null : signCmds(root, ["--request", reqPath]),
        atMs: validMs(pres.presentedAt),
        atLabel: "presented",
      }, expiryOf(readJsonSafe(join(root, reqPath))), tz));
    }
    return [...found, ...readDirPendingCards(root, tz, seen)].slice(0, OPEN_FOR_PO_MAX);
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
    if (last.state === "present") {
      const baseNext = "The proof is collected: there is nothing to paste back and the PO reports nothing. Emit one brief user-visible confirmation line (e.g. \"Signature verified — continuing automatically.\") before or alongside running the next recording step. Run the recording step that the signing step printed, unchanged, now.";
      const planHint = /^(?:design|mini-plan)-approval-proof-/u.test(basename(proof))
        ? " Note: pipeline-state.mjs approve-plan takes --design-approval-request <requestPath> or --mini-plan-approval-request <requestPath> (not --approval-proof)."
        : "";
      return { status: "proof-present", signed: true, proofPresent: true, proofPath: proof, ...waited(), pasteBack: false, poStatusNotice: "Signature received and verified; continuing automatically.", next: `${baseNext}${planHint}` };
    }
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
    return { status: "awaiting-signature", signed: false, proofPresent: false, code: "PROOF-WAIT-TIMEOUT", proofPath: proof, ...waited(), reason: `no signed proof appeared at ${proof} within ${timeoutSeconds}s; signing is a human step and the time waited is PO wait — NOT signed yet`, signAndWaitPair: pair,
      repair: `NOT SIGNED YET (signed=false, proofPresent=false): do NOT proceed as signed and do NOT rerun the recording step until the proof exists. The PO already has the one signing command (${handed}); do not repeat it and post no status message. ${PROOF_WAIT_GIVE_UP} Only when the PO asks where the command is, or the command is no longer in view (for example on Codex, where final_answer folds earlier commentary), show the verbatim signing command from signAndWaitPair in your final visible message without starting a second wait.` };
  }
  if (last.state === "stale") {
    return { status: "refused", code: "PROOF-WAIT-STALE", proofPath: proof, ...waited(), reason: `a signed proof sits at ${proof} but it is an older signature's mirror, not one for the expected subject (${last.reason})`,
      repair: `rename (do not remove) the older mirror files ${staleMirrorNames(proof).join(", ")}; ${critical ?? (sign === null ? "sign again" : `then ask the PO once to run exactly this signing command: ${text(sign)}`)}; then run ${again}` };
  }
  return { status: "refused", code: "PROOF-WAIT-INVALID", proofPath: proof, ...waited(), reason: `a file sits at ${proof} but it is not a signed proof (${last.reason})`,
    repair: `${critical ?? (sign === null ? "sign again" : `have the PO run the one signing command again: ${text(sign)}`)}; then run ${again}` };
}
