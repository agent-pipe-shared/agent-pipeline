#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * goldfish-host-commit-recover.mjs -- the sanctioned way to land a Goldfish result that sits uncommitted after its host
 * commit did not land (AC-164, slice C18-1B). Replaces a hand-built orchestrator commit with a command that writes the
 * task-to-commit link itself.
 *
 *   plan  --root <root> [--dispatch-id <id>] [--allowed-path <p>]... [--path <p>]...        read-only
 *   apply --root <root> [same flags] --expect-sha256 <planSha256 printed by plan>           one ordinary commit
 *
 * Sources: the pending host-commit state while it exists (binding.dispatchId, candidateCommit, allowedPaths); otherwise
 * the explicit flags (--dispatch-id plus at least one --allowed-path); otherwise, for a named --dispatch-id only, the binding kept in
 * the newest `-settled-pending` aside of that dispatch (C67C-S1: apply retires the pending state aside after its landing). An aside
 * binding only confirms a landing (already-recovered, exit 0, nothing written); it never commits (GHCR-SETTLED-NOT-LANDED). --path names the changed paths claimed; without it
 * the changed allowed paths are read from the tree. The newest stop-failure record (if any) is named in the commit body.
 * The commit is `git commit -F scratch/commit-msg/<id>.txt -- <exact paths>`, hooks enabled, never `git add -A`.
 * Exit 0 ready/committed, 2 refused. Output is JSON `pipeline.goldfish-host-commit-recover-plan.v1`.
 *
 * With `--briefing <file> --handback <file>` (repository-relative, under scratch/, evidence/ or specs/; the briefing is the
 * file dispatch-briefing.mjs wrote, the hand-back holds the text the Goldfish returned) the dispatch binding is read from the
 * briefing, the briefed check files must exist, and `apply` also writes the typed `orchestrator-attested` dispatch record of
 * the commit it made (dispatch-record-write.mjs, `--attested-request`). That record is authored by the Goldfish, committed
 * and verified by the orchestrator, and labelled as NOT host-observed evidence (`record.hostObserved: false`); a v4
 * authored-commit record without host observation stays refused by the writer. Plan binds HEAD, the paths and both inputs
 * into `planSha256`, so a moved HEAD or a changed input makes `apply` refuse before any commit.
 * C73 G1: with `--briefing` and no `--handback`, the hand-back the dispatch's own stop recorded (its stop-failure record, or the checkpoint's stop-outcome record) stands in:
 * plan names `handbackSource: "recorded-by-the-stop"` and writes nothing, apply writes it to scratch/handback-<id>.txt (never over a differing file). Nothing recorded keeps GHCR-HANDBACK-REQUIRED.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { clearNativeGoldfishStopFailures, readNativeGoldfishStopFailure, readNativeGoldfishStopHandback } from "../lib/native-goldfish-host-finalizer.mjs";
import { sanitizeHostCommitDrift } from "../lib/agy-host-commit-admission.mjs";
import { runningGoldfishDispatches, scopesTouch } from "../lib/running-goldfish-scope.mjs";
import { hostCommitWaitCommand, readNativeGoldfishStopOutcome, readNativeGoldfishStopOutcomeHandback } from "../lib/native-goldfish-stop-outcome.mjs";
import { attestedInputPath, readAttestedBriefingBlock, runAttestedRequest } from "./dispatch-record-write.mjs";
import { integratedResultCovers } from "./agy-native-integrate.mjs";
import { retireDispatchMember } from "../lib/routine-repair.mjs";
import { denyPrivateAbsolutePaths, validateDurableDispatchReportText } from "../lib/dispatch-record.mjs";

export const PLAN_SCHEMA = "pipeline.goldfish-host-commit-recover-plan.v1";
const DISPATCH_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u;
const OID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;
const SELF = fileURLToPath(import.meta.url);
const WRITER = fileURLToPath(new URL("./dispatch-record-write.mjs", import.meta.url));
const SAR = fileURLToPath(new URL("./session-authority-repair.mjs", import.meta.url));
// C73 S4b (5): the usage leads with the two-step form every landing takes: plan (read-only), then apply with the digest plan printed.
const SYNTAX = "  plan --root <root> [--dispatch-id <id>] [--allowed-path <p>]... [--path <p>]... [--briefing <briefing file> --handback <hand-back file>]\n"
  + "  apply --root <root> [the same flags as plan] --expect-sha256 <planSha256>  (the digest plan printed)";
/** A refused hand-back leaves a stop failure with one of these codes: the host commit never ran, so nothing is wrong with the work in the tree. */
const HANDBACK_REFUSAL_CODE = /^(?:NGHF-RETURN-|NGHR-)/u;
/**
 * C73 S4b (5): the worker's final message as the hand-back file holds it: the fenced JSON block (```json ... ```), bare JSON, or plain text. A fenced block is unwrapped to its
 * bare JSON (apply hands that to the record writer, which reads bare JSON); the other two forms are passed on as they are.
 */
export function readHandbackForm(text) {
  const trimmed = String(text).trim();
  const fence = /^```[A-Za-z]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/u.exec(trimmed);
  const inner = (fence ? fence[1] : trimmed).trim();
  if (inner.startsWith("{")) {
    try {
      const parsed = JSON.parse(inner);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) return { form: fence ? "fenced-json" : "bare-json", bare: fence ? `${inner}\n` : null };
    } catch { /* plain text that merely starts with a brace */ }
  }
  return { form: "text", bare: null };
}
const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_OUTSIDE_LISTED = 20;

const git = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", shell: false, timeout: 30_000, maxBuffer: 1 << 24 });
  return { ok: r.status === 0, out: String(r.stdout ?? ""), err: String(r.stderr ?? "") };
};
const sha = (value) => createHash("sha256").update(value).digest("hex");
const refuse = (code, message, next) => ({ code, message, next });

/** Strict argv: verb, then flag/value pairs; --dispatch-id and --expect-sha256 once, --allowed-path and --path repeated. */
export function parseArgs(argv) {
  const [verb, ...rest] = argv;
  if (verb !== "plan" && verb !== "apply") return { error: `unknown verb; usage:\n${SYNTAX}` };
  const out = { verb, root: null, dispatchId: null, allowed: [], paths: [], expect: null, briefing: null, handback: null };
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i], value = rest[i + 1];
    if (typeof value !== "string" || value === "" || /[\u0000-\u001f\u007f]/u.test(value)) return { error: `flag ${flag} needs one value; usage:\n${SYNTAX}` };
    if (flag === "--root" && out.root === null) out.root = value;
    else if (flag === "--dispatch-id" && out.dispatchId === null) out.dispatchId = value;
    else if (flag === "--briefing" && out.briefing === null) out.briefing = value;
    else if (flag === "--handback" && out.handback === null) out.handback = value;
    else if (flag === "--expect-sha256" && out.expect === null) out.expect = value;
    else if (flag === "--allowed-path") out.allowed.push(value);
    else if (flag === "--path") out.paths.push(value);
    else return { error: `unknown or repeated flag ${flag}; usage:\n${SYNTAX}` };
  }
  if (out.root === null) return { error: `--root is required; usage:\n${SYNTAX}` };
  return out;
}

/** A repository-relative POSIX path from a relative or absolute spelling, or null when it leaves the root or is unusable. */
export function normalizePath(root, value) {
  const rel = isAbsolute(value) ? relative(root, value).split(sep).join("/") : value.replaceAll("\\", "/");
  const clean = posix.normalize(rel);
  if (clean === "." || clean === "" || clean.startsWith("../") || clean === ".." || isAbsolute(clean) || clean.startsWith("-") || clean.startsWith(".git/")) return null;
  return clean;
}

/** Pending host-commit states carrying a binding, read tolerantly (diagnostic read; nothing is trusted beyond the binding). */
export function readPendingBindings(commonDir, directory = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit")) {
  const found = [];
  let names = [];
  try { names = readdirSync(directory); } catch { return found; }
  for (const name of names.sort()) {
    if (!/^pending-.+\.json$/u.test(name)) continue;
    try {
      const state = JSON.parse(readFileSync(join(directory, name), "utf8"));
      const b = state?.binding;
      if (typeof b?.dispatchId === "string" && DISPATCH_ID.test(b.dispatchId) && OID.test(b.candidateCommit ?? "")
        && Array.isArray(b.allowedPaths) && b.allowedPaths.every((p) => typeof p === "string")) {
        found.push({ file: name, dispatchId: b.dispatchId, candidateCommit: b.candidateCommit, allowedPaths: b.allowedPaths, createdAtMs: Number(state.createdAtMs) || 0 });
      }
    } catch { /* unreadable pending state is not a source */ }
  }
  return found;
}

/**
 * C67C-S1: the binding of a dispatch whose pending state the TN1B retire moved aside (lib/routine-repair.mjs retireSettledPending: one
 * `<stamp>-<hex>-settled-pending` directory under session-authority-abandoned). The newest aside that holds a pending state of exactly this dispatch
 * id wins (the stamp leads the name and has a fixed width). Read-only; null when there is none.
 */
function readAsideBinding(commonDir, dispatchId) {
  const base = join(commonDir, "agent-pipeline", "session-authority-abandoned");
  let asides = [];
  try { asides = readdirSync(base).filter((name) => /^\d+-[a-f0-9]+-settled-pending$/u.test(name)).sort().reverse(); } catch { return null; }
  for (const name of asides) {
    const binding = readPendingBindings(commonDir, join(base, name)).filter((p) => p.dispatchId === dispatchId).sort((a, b) => b.createdAtMs - a.createdAtMs)[0];
    if (binding) return { ...binding, aside: name };
  }
  return null;
}

/**
 * C33-FR1: the dispatch ids, other than `own`, that run now. The reader is the commit guard's (lib/running-goldfish-scope.mjs, a pending state younger than
 * six hours with no stop outcome, stop failure or dispatch record). A child whose latest stop outcome is a budget checkpoint awaits a decision and
 * executes nothing, so it does not count: two checkpointed slices must stay landable one after the other.
 */
function otherRunningDispatches(root, commonDir, pendings, own, ownScope = null) {
  const ids = [];
  for (const entry of runningGoldfishDispatches({ root })) {
    if (entry.dispatchId === own) continue;
    // C68 D5 (R2/X5): a running dispatch whose reserved scope (allowed, check and dependency paths) is disjoint from the landing's own paths does not block
    // it: its own host commit accepts a HEAD advance that touches none of its paths. An unknown own scope keeps the refusal.
    if (ownScope !== null && ownScope.length > 0 && !entry.scope.some((reserved) => ownScope.some((path) => scopesTouch(reserved, path)))) continue;
    const createdAtMs = Math.max(...pendings.filter((p) => p.dispatchId === entry.dispatchId).map((p) => p.createdAtMs), 0);
    const stopped = createdAtMs > 0 ? readNativeGoldfishStopOutcome({ commonDir, dispatchId: entry.dispatchId, after: new Date(createdAtMs).toISOString() }) : null;
    if (stopped?.status !== "checkpoint-recorded") ids.push(entry.dispatchId);
  }
  return [...new Set(ids)].sort();
}

/** The bounded, already scrubbed cause fields of a stop-failure record: the reason (or the detail's own reason), the stage and the detail; absent fields are left out. */
export function stopFailureCause(record) {
  const reason = typeof record?.reason === "string" && record.reason !== "" ? record.reason
    : typeof record?.detail?.reason === "string" && record.detail.reason !== "" ? record.detail.reason : null;
  return {
    ...(reason ? { reason } : {}),
    ...(typeof record?.stage === "string" && record.stage !== "" ? { stage: record.stage } : {}),
    ...(record?.detail && typeof record.detail === "object" && !Array.isArray(record.detail) ? { detail: record.detail } : {}),
    ...(sanitizeHostCommitDrift(record?.drift) ? { drift: sanitizeHostCommitDrift(record.drift) } : {}),
  };
}

/**
 * C75 AM: the cause of a host commit that did not land, from the closed drift record of its stop failure: one line (class, paths, sibling, HEAD pair, attempts) that plan prints FIRST, and for a
 * sibling cause the step to take: wait for that sibling's stop and rerun wait-host-commit before recover apply. Null without a (valid) drift record.
 */
export function driftCauseNote(drift, root) {
  if (!drift) return null;
  const short = (oid) => (typeof oid === "string" ? oid.slice(0, 12) : "unknown");
  const causeLine = `host commit did not land: cause ${drift.cause}${drift.paths.length > 0 ? `, paths ${drift.paths.join(", ")}` : ""}${drift.sibling ? `, sibling dispatch ${drift.sibling}` : ""}, HEAD expected ${short(drift.headExpected)} observed ${short(drift.headObserved)}, attempts ${drift.attempts}`;
  if (!drift.sibling) return { causeLine };
  const wait = hostCommitWaitCommand({ root, dispatchId: drift.sibling, after: new Date().toISOString() }) ?? `wait-host-commit.mjs --root <root> --dispatch ${drift.sibling} --after <ISO time now>`;
  return { causeLine, causeAdvice: `wait for the stop of sibling dispatch ${drift.sibling} and rerun wait-host-commit (${wait}); only then plan and run recover apply again` };
}

/** The newest stop-failure record with its file name (the exported reader gives the content, not the file). */
function newestStopFailure(commonDir) {
  const record = readNativeGoldfishStopFailure({ commonDir });
  if (!record) return null;
  const directory = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-diagnostics");
  for (const name of readdirSync(directory).sort()) {
    if (!/^stop-failure-.+\.json$/u.test(name)) continue;
    try {
      const entry = JSON.parse(readFileSync(join(directory, name), "utf8"));
      if (entry?.code === record.code && entry?.observedAt === record.observedAt) return { file: name, code: record.code, dispatchId: record.dispatchId, ...stopFailureCause(record) };
    } catch { /* skip */ }
  }
  return null;
}

function changedPaths(root) {
  const r = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (!r.ok) return null;
  const changed = new Set();
  const parts = r.out.split("\0");
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    changed.add(entry.slice(3));
    if (entry[0] === "R" || entry[0] === "C") i += 1; // the original path follows; the new path is the claim
  }
  return changed;
}

function untrackedPaths(root) {
  const r = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  return r.ok ? r.out.split("\0").filter(Boolean) : [];
}

/**
 * C28: the newest commit that carries this dispatch's own `Dispatch: <id> (goldfish)` trailer between its candidate and HEAD (the host commit, or an earlier run of this
 * command), or null. The candidate must be an ancestor of HEAD, so an older delivery under a reused id is never mistaken for this one.
 */
export function findLandedCommit(root, dispatchId, startCommit) {
  if (!dispatchId || !OID.test(startCommit ?? "")) return null;
  if (!git(root, ["merge-base", "--is-ancestor", startCommit, "HEAD"]).ok) return null;
  const escaped = dispatchId.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const found = git(root, ["log", "-1", "--format=%H", "-E", `--grep=^Dispatch: ${escaped} \\(goldfish\\)$`, `${startCommit}..HEAD`]);
  const commit = found.ok ? found.out.trim() : "";
  return OID.test(commit) ? commit : null;
}

export function buildMessage({ dispatchId, stopFailure }) {
  const pointer = stopFailure
    ? `Stop failure record: ${stopFailure.file} (code ${stopFailure.code}).`
    : "Stop failure record: none; the stop left no diagnostic.";
  return `chore(dispatch): land ${dispatchId} result as an orchestrator commit\n\n`
    + `The host commit of this dispatch did not land; its result was committed from the working tree by the orchestrator.\n\n`
    + `${pointer}\n\nAI-Assisted: true\nDispatch: ${dispatchId} (goldfish)\nCommit-Act: orchestrator\n`;
}

const shellWord = (value) => (/^[A-Za-z0-9_@%+=:,./-]+$/u.test(value) ? value : JSON.stringify(value));
/** The exact command that repeats this verb with the same inputs: every refusal that can be cured by planning again names it. */
function commandLine(verb, root, options, dispatchId, extra = []) {
  const flags = [...(dispatchId ? ["--dispatch-id", dispatchId] : []), ...(options.briefing ? ["--briefing", options.briefing] : []),
    ...(options.handback ? ["--handback", options.handback] : []), ...options.allowed.flatMap((p) => ["--allowed-path", p]),
    ...options.paths.flatMap((p) => ["--path", p]), ...extra];
  return ["node", SELF, verb, "--root", root, ...flags].map(shellWord).join(" ");
}

/**
 * C73 G1 (CX14c, B1 rest): the hand-back text the dispatch's own latest stop recorded: the checkpoint's stop-outcome record (a checkpoint writes no stop-failure record), else the newest
 * stop-failure record, each bound to the dispatch and to this attempt (not older than the pending state). Null when none was recorded.
 */
function recordedHandback(commonDir, dispatchId) {
  const created = Math.max(0, ...readPendingBindings(commonDir).filter((p) => p.dispatchId === dispatchId).map((p) => p.createdAtMs));
  const after = new Date(created).toISOString();
  return readNativeGoldfishStopOutcomeHandback({ commonDir, dispatchId, after }) ?? readNativeGoldfishStopHandback({ commonDir, dispatchId, after });
}

/** Pre-validate handback text for private absolute paths so apply does not commit and then fail GHCR-RECORD-FAILED. */
function validateHandbackPrivatePaths(handbackText, dispatchId, root, options, refusals) {
  const form = readHandbackForm(handbackText);
  try {
    if (form.form === "fenced-json" || form.form === "bare-json") {
      const parsed = JSON.parse(form.bare ?? handbackText.trim());
      if (typeof parsed.report === "string") validateDurableDispatchReportText(parsed.report);
      else if (!Object.hasOwn(parsed, "report")) validateDurableDispatchReportText(handbackText);
      if (parsed.followUps !== undefined) denyPrivateAbsolutePaths(parsed.followUps, "followUps");
      if (parsed.testFirst !== undefined) denyPrivateAbsolutePaths(parsed.testFirst, "testFirst");
    } else {
      validateDurableDispatchReportText(handbackText);
    }
  } catch (error) {
    if (error?.code === "record-private-path") {
      const target = `scratch/handback-${dispatchId}.txt`;
      refusals.push(refuse("GHCR-HANDBACK-PRIVATE-PATH",
        `the hand-back contains a private absolute host path (${error.message}), so apply would fail after committing`,
        `save the hand-back JSON to ${target} replacing absolute host/plugin paths (/home/..., /Users/..., C:\\Users\\...) with <plugin-root> or repo-relative paths, then re-run plan with --handback ${target}: ${commandLine("plan", root, { ...options, handback: target }, dispatchId)}`));
      return false;
    }
  }
  return true;
}

/**
 * The record route's inputs: the generated briefing (its host-commit block is the dispatch binding) and the Goldfish's returned
 * text. Both are read and digested here so that plan binds them; nothing is written. Returns null when neither flag is given.
 */
function loadRecordInputs(root, options, refusals, commonDir = null) {
  if (!options.briefing && !options.handback) return null;
  const read = (value, label, flag) => {
    let rel;
    try { rel = attestedInputPath(value, label); } catch (error) {
      refusals.push(refuse("GHCR-INPUT-PATH", error.message, `pass ${flag} as a repository-relative path under scratch/, evidence/ or specs/`));
      return null;
    }
    try {
      const absolute = join(root, rel);
      const info = statSync(absolute);
      if (!info.isFile() || info.size === 0 || info.size > MAX_INPUT_BYTES) throw new Error("not a bounded file");
      const bytes = readFileSync(absolute);
      return { rel, sha256: sha(bytes), bytes };
    } catch {
      refusals.push(refuse("GHCR-INPUT-UNREADABLE", `${label} ${rel} is not a readable non-empty file`, `write ${label === "briefing" ? "the briefing file dispatch-briefing.mjs produced" : "the text the Goldfish returned"} to ${rel} (or pass the right path to ${flag}) and plan again`));
      return null;
    }
  };
  if (!options.briefing) {
    refusals.push(refuse("GHCR-BRIEFING-REQUIRED", "a hand-back file belongs to one briefing", "add --briefing <the briefing file dispatch-briefing.mjs wrote for this dispatch>"));
    return null;
  }
  const briefing = read(options.briefing, "briefing", "--briefing");
  if (!briefing) return null;
  let block;
  try { block = readAttestedBriefingBlock(briefing.bytes); } catch (error) {
    refusals.push(refuse("GHCR-BRIEFING-INVALID", `${error.message}`, "pass the briefing file that dispatch-briefing.mjs wrote for this dispatch (--briefing)"));
    return null;
  }
  if (!DISPATCH_ID.test(block.dispatchId)) { refusals.push(refuse("GHCR-DISPATCH-ID", "the briefing's dispatch id is not a safe token", "pass the briefing exactly as generated")); return null; }
  // C73 G1: the command plan prints names the conventional file (`--handback scratch/handback-<id>.txt`) before apply has written it; that one missing name is the recorded route too.
  const conventional = `scratch/handback-${block.dispatchId}.txt`;
  const namesMissingConventional = typeof options.handback === "string" && options.handback.replaceAll("\\", "/") === conventional && !(() => { try { return statSync(join(root, conventional)).isFile(); } catch { return false; } })();
  if (!options.handback || namesMissingConventional) {
    // C73 G1 (CX14c, B1 rest): the hand-back the dispatch's own stop recorded stands in for the file; plan names the source and writes nothing (apply writes the file).
    const rel = conventional, recorded = commonDir ? recordedHandback(commonDir, block.dispatchId) : null;
    if (recorded !== null) {
      let existing = null;
      try { existing = readFileSync(join(root, rel)); } catch { existing = null; }
      if (existing !== null && sha(existing) !== sha(recorded)) {
        refusals.push(refuse("GHCR-HANDBACK-FILE-EXISTS", `${rel} already holds other text than the hand-back the stop recorded, and it is never overwritten`, `pass --handback ${rel} to use that file as it is, or move it away and plan again`));
        return null;
      }
      if (!validateHandbackPrivatePaths(recorded, block.dispatchId, root, options, refusals)) {
        return { block, briefing: { rel: briefing.rel, sha256: briefing.sha256 }, handback: { rel, sha256: sha(recorded), form: readHandbackForm(recorded).form, recorded: true }, privatePathRefused: true };
      }
      return { block, briefing: { rel: briefing.rel, sha256: briefing.sha256 }, handback: { rel, sha256: sha(recorded), form: readHandbackForm(recorded).form, recorded: true } };
    }
    refusals.push(refuse("GHCR-HANDBACK-REQUIRED", "the typed record binds the text the Goldfish returned",
      `write that text to scratch/handback-${block.dispatchId}.txt and add --handback scratch/handback-${block.dispatchId}.txt: ${commandLine("plan", root, { ...options, handback: `scratch/handback-${block.dispatchId}.txt` }, block.dispatchId)}`));
    return null;
  }
  const handback = read(options.handback, "hand-back", "--handback");
  if (!handback) return null;
  const handbackText = handback.bytes.toString("utf8");
  if (!validateHandbackPrivatePaths(handbackText, block.dispatchId, root, options, refusals)) {
    return { block, briefing: { rel: briefing.rel, sha256: briefing.sha256 }, handback: { rel: handback.rel, sha256: handback.sha256, form: readHandbackForm(handbackText).form }, privatePathRefused: true };
  }
  return { block, briefing: { rel: briefing.rel, sha256: briefing.sha256 }, handback: { rel: handback.rel, sha256: handback.sha256, form: readHandbackForm(handbackText).form } };
}

export function plan(options) {
  const refusals = [];
  let root;
  try { root = realpathSync(resolve(options.root)); } catch { return { status: "refused", code: "GHCR-ROOT", refusals: [refuse("GHCR-ROOT", "the root is not readable", `pass an existing repository with --root`)], paths: [] }; }
  const commonDir = resolveGitCommonDir(root);
  const head = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (!commonDir || !head.ok) return { status: "refused", code: "GHCR-NOT-A-REPOSITORY", paths: [], refusals: [refuse("GHCR-NOT-A-REPOSITORY", "the root is not a git repository with a HEAD", "run from the project root")] };
  const headSha = head.out.trim();

  // Source: the briefing (record route), else the pending binding while it exists, else the explicit flags.
  const inputs = loadRecordInputs(root, options, refusals, commonDir);
  const pendings = readPendingBindings(commonDir);
  let candidates = options.dispatchId ? pendings.filter((p) => p.dispatchId === options.dispatchId) : pendings;
  let stop = null;
  try { stop = newestStopFailure(commonDir); } catch { stop = null; }
  if (!options.dispatchId && candidates.length > 1 && stop) candidates = candidates.filter((p) => p.dispatchId === stop.dispatchId);
  let dispatchId = null, candidateCommit = null, allowedRaw = null, source = null, aside = null, landedFrom = null;
  if (inputs && !inputs.privatePathRefused) {
    // The briefing is the binding. Its candidate commit is advisory (other work may have moved HEAD since it was generated);
    // the head that counts is the one this plan binds, and apply refuses when it has moved since.
    dispatchId = inputs.block.dispatchId; allowedRaw = inputs.block.allowedPaths; source = "briefing";
    if (options.dispatchId && options.dispatchId !== dispatchId) {
      refusals.push(refuse("GHCR-BRIEFING-MISMATCH", "--dispatch-id differs from the dispatch id in the briefing", `drop --dispatch-id or pass the briefing of ${options.dispatchId}`));
    }
  } else if (inputs?.privatePathRefused) {
    dispatchId = inputs.block.dispatchId;
  } else if (options.briefing || options.handback) {
    // loadRecordInputs refused; no other source may stand in for the record route the caller asked for.
  } else if (candidates.length === 1) {
    ({ dispatchId, candidateCommit } = candidates[0]);
    allowedRaw = candidates[0].allowedPaths;
    source = "pending-state";
  } else if (candidates.length > 1) {
    refusals.push(refuse("GHCR-PENDING-AMBIGUOUS", `${candidates.length} pending states match`, "pass --dispatch-id <id> to name one"));
  } else if (options.dispatchId && options.allowed.length > 0) {
    dispatchId = options.dispatchId; allowedRaw = options.allowed; source = "explicit-flags";
    // C67C-S1: the explicit binding has no candidate commit; a retained aside of this dispatch supplies only the start the landed check reads from.
    landedFrom = readAsideBinding(commonDir, options.dispatchId)?.candidateCommit ?? null;
  } else if (options.dispatchId && (aside = readAsideBinding(commonDir, options.dispatchId))) {
    // C67C-S1: no live pending state matches the named dispatch, but the retire after its landing kept the binding aside: a repeat stays answerable.
    ({ dispatchId, candidateCommit } = aside);
    allowedRaw = aside.allowedPaths; source = "settled-pending-aside";
  } else {
    refusals.push(refuse("GHCR-NO-SOURCE", "no pending host-commit state and no explicit dispatch binding",
      "pass --dispatch-id <id> and at least one --allowed-path <briefed path> (and --path <changed path>)"));
  }
  if (dispatchId && !DISPATCH_ID.test(dispatchId)) { refusals.push(refuse("GHCR-DISPATCH-ID", "the dispatch id is not a safe token", "pass the dispatch id exactly as briefed")); dispatchId = null; }

  const allowed = [];
  for (const raw of allowedRaw ?? []) {
    const clean = normalizePath(root, raw);
    if (clean) allowed.push(clean);
  }
  const allowedSet = new Set(allowed);
  let paths = [], landed = null;
  if (source) {
    const changed = changedPaths(root);
    if (changed === null) refusals.push(refuse("GHCR-STATUS-UNREADABLE", "git status failed", "re-run in the repository root"));
    else if (options.paths.length > 0) {
      const claimed = options.paths.map((p) => normalizePath(root, p));
      const unique = [...new Set(claimed)];
      if (claimed.includes(null) || !unique.every((p) => allowedSet.has(p))) {
        refusals.push(refuse("GHCR-PATH-OUTSIDE-ALLOWED", "a claimed path is not inside the briefed allowed paths", "claim only paths from the briefed write scope"));
      } else if (!unique.every((p) => changed.has(p))) {
        // C28: the same claim repeated after the recovery landed (nothing in the tree is changed any more) is the dispatch's own commit, not a mistake.
        landed = unique.some((p) => changed.has(p)) ? null : findLandedCommit(root, dispatchId, candidateCommit ?? inputs?.block.candidateCommit ?? landedFrom);
        if (!landed) refusals.push(refuse("GHCR-PATH-UNCHANGED", "a claimed path has no change in the tree", "drop the unchanged path from --path"));
      } else paths = unique.sort();
    } else {
      paths = allowed.filter((p) => changed.has(p));
      paths = [...new Set(paths)].sort();
      // C28: nothing to commit is no refusal when the dispatch's own commit already exists; the lost steps after it are what is left to recover.
      if (paths.length === 0) {
        landed = findLandedCommit(root, dispatchId, candidateCommit ?? inputs?.block.candidateCommit ?? landedFrom);
        if (!landed) refusals.push(refuse("GHCR-NO-CHANGES", "none of the briefed allowed paths has a change in the tree and no commit of this dispatch exists in the history since its candidate", "nothing to land; check whether the result was already committed"));
      }
    }
  }
  // C67C-S1: an aside binding only ever confirms a landing that happened. Its dispatch is settled, so a new commit from it would be wrong.
  if (source === "settled-pending-aside" && landed === null) {
    refusals.unshift(refuse("GHCR-SETTLED-NOT-LANDED", `dispatch ${dispatchId} is settled (its pending state was retired into ${aside.aside}) and its retained binding can only confirm a landing that is already in the history, which it could not: either no commit of it exists since its candidate, or an allowed path holds changes made since. A settled dispatch is never landed again from its retained binding`,
      `if a result of ${dispatchId} still has to land, state the binding yourself: ${commandLine("plan", root, { ...options, allowed: aside.allowedPaths }, dispatchId)}; otherwise there is nothing to recover`));
  }
  // C33-FR1 (T17 (1), T23 (3)): this recovery is a commit, it moves HEAD, and a write Goldfish that still runs then fails its own host commit with
  // native-concurrent-unowned-head. A landing that makes no commit (`landed`: already recovered, or only the record is left) disturbs nobody.
  if (source && dispatchId && landed === null) {
    const running = otherRunningDispatches(root, commonDir, pendings, dispatchId, [...allowed, ...paths]);
    if (running.length > 0) {
      const ids = running.join(", ");
      const waits = running.map((id) => hostCommitWaitCommand({ root, dispatchId: id, after: new Date().toISOString() })
        ?? `wait-host-commit.mjs --root <root> --dispatch ${id} --after <ISO time now>`).join(" ; ");
      refusals.push(refuse("GHCR-OTHER-GOLDFISH-RUNNING", `write dispatch ${ids} still runs (no stop outcome, no stop failure, no dispatch record yet): this recovery commits and moves HEAD, and a running dispatch then fails its own host commit with native-concurrent-unowned-head (rule: no recovery commit while another write Goldfish runs on the same paths)`,
        `wait for it to stop in this same turn: ${waits}; then plan again: ${commandLine("plan", root, options, dispatchId)}. A pending state that no stop ever ends leaves this reading after six hours`));
    }
  }
  // On Antigravity a code-writing child commits on its own branch and agy-native-integrate carries the result here. Without that take-over the
  // tree holds what the session wrote itself, and the record would attest a Goldfish that never ran (AGY greenfield 2026-11-08).
  if (inputs && inputs.block.runner === "antigravity" && paths.length > 0 && !integratedResultCovers({ root, commonDir, paths })) {
    refusals.push(refuse("GHCR-NO-NATIVE-RESULT", "these paths do not hold what a taken-over Antigravity child branch delivered, so no Goldfish result exists to land",
      "run the dispatch and take its branch over with scripts/agy-native-integrate.mjs plan|apply, leaving the result unchanged. If the host refuses the dispatch, follow references/antigravity-native-dispatch.md; the slice is not written in this session"));
  }
  // C28: HEAD that moved FORWARD from the candidate (the Elephant committed while the Goldfish ran, even inside its scope) is what the host commit refuses with
  // native-concurrent-advance-touches-scope; this command is its recovery route, so it plans on that HEAD and names the advance. HEAD anywhere else still refuses.
  let headAdvance = null;
  if (candidateCommit && candidateCommit !== headSha) {
    const descends = git(root, ["merge-base", "--is-ancestor", candidateCommit, headSha]).ok;
    if (!descends) refusals.push(refuse("GHCR-HEAD-MOVED", "HEAD differs from the pending binding's candidateCommit and does not descend from it", `restore HEAD to ${candidateCommit} or land the result by the ordinary commit route`));
    else {
      const advanced = git(root, ["diff", "--name-only", "-z", candidateCommit, headSha]);
      const scopePaths = advanced.ok ? advanced.out.split("\0").filter(Boolean).filter((file) => allowed.some((entry) => scopesTouch(entry, file))).sort() : [];
      headAdvance = { from: candidateCommit, to: headSha, touchesScope: scopePaths.length > 0, scopePaths: scopePaths.slice(0, MAX_OUTSIDE_LISTED) };
    }
  }
  const staged = git(root, ["diff", "--cached", "--name-only"]);
  if (!staged.ok || staged.out.trim() !== "") {
    const names = staged.ok ? staged.out.split("\n").map((name) => name.trim()).filter(Boolean) : [];
    // C75 AM: when the stop's own drift record names a sibling as the owner of the staged paths, they are that sibling's in-flight host commit: never unstaged, waited for.
    const sibling = stop && (!dispatchId || stop.dispatchId === dispatchId) ? stop.drift?.sibling : undefined;
    refusals.push(refuse("GHCR-STAGED", "something is staged", names.length > 0
      ? (sibling ? `the staged paths belong to the in-flight host commit of sibling dispatch ${sibling} (never unstage them): wait for its stop and rerun wait-host-commit, then plan again: ${commandLine("plan", root, options, dispatchId)}`
        : `unstage it with git restore --staged -- ${names.map(shellWord).join(" ")} and plan again: ${commandLine("plan", root, options, dispatchId)}`)
      : "git could not read the index; run git status, then plan again"));
  }
  // The briefed check files are part of the deliverable: a plan whose check is absent would commit work nobody can run.
  const checkFiles = [];
  if (inputs) {
    const checks = Array.isArray(inputs.block.itemDelivery?.checks) ? inputs.block.itemDelivery.checks : [];
    for (const entry of checks) {
      const clean = typeof entry?.path === "string" ? normalizePath(root, entry.path) : null;
      let exists = false;
      try { exists = clean !== null && statSync(join(root, clean)).isFile(); } catch { exists = false; }
      checkFiles.push({ path: clean ?? String(entry?.path), exists });
    }
    const missing = checkFiles.filter((entry) => !entry.exists).map((entry) => entry.path);
    if (missing.length > 0) refusals.push(refuse("GHCR-CHECK-MISSING", `the briefed check file is not in the tree: ${missing.join(", ")}`,
      `the Goldfish must deliver ${missing.join(", ")} (restore or recreate it in the tree), then plan again: ${commandLine("plan", root, options, dispatchId)}`));
  }
  // Informational only: dirt outside the allowed paths never rides along (the commit names exact paths), but it is shown.
  const outsideAllowed = source === null ? [] : [...(changedPaths(root) ?? [])].filter((path) => !allowedSet.has(path) && !path.startsWith("scratch/") && !path.startsWith("evidence/")).sort();
  const recordTarget = dispatchId ? `evidence/dispatch-record-${dispatchId}.json` : null;
  let recordPresent = false;
  if (inputs && recordTarget) {
    try { recordPresent = statSync(join(root, recordTarget)).isFile(); } catch { recordPresent = false; }
    // C28: a record that already exists beside the dispatch's own commit means the recovery was done; it is said, not refused, and nothing is rewritten.
    if (recordPresent && !landed) refusals.push(refuse("GHCR-RECORD-EXISTS", `${recordTarget} already exists and is never overwritten`, "inspect it; if it already records this delivery there is nothing to land, otherwise remove only your own failed attempt and plan again"));
  }

  const stopFailure = stop && (!dispatchId || stop.dispatchId === dispatchId) ? { file: stop.file, code: stop.code, ...stopFailureCause(stop) } : null;
  // C28: the dispatch's own commit exists. With the record route's inputs and no record yet, the only step left is the record (`record-only`); otherwise
  // everything is done and the answer is `already-recovered` (exit 0, nothing written).
  const recordOnly = refusals.length === 0 && landed !== null && inputs !== null && !recordPresent;
  const recovered = refusals.length === 0 && landed !== null && !recordOnly;
  const result = { ...(driftCauseNote(stopFailure?.drift, root) ?? {}), schema: PLAN_SCHEMA, status: refusals.length > 0 ? "refused" : recovered ? "already-recovered" : "ready", code: refusals[0]?.code ?? (recovered ? "GHCR-ALREADY-RECOVERED" : "GHCR-READY"),
    dispatchId, source, candidateCommit, head: headSha, stopFailure, paths: refusals.length === 0 && !landed ? paths : [], refusals,
    ...(stopFailure ? {} : { stopFailureNote: "no stop-failure record for this dispatch; the stop left no diagnostic" }) };
  // K-33 (Glossover, 29c): a host commit refused by git's whitespace check names the files it flagged. Generated files (a framework's
  // SQL migration) are excused in the project's own .gitattributes, so the NEXT host commit of such a file passes without this route.
  if (/HOST-COMMIT-DIFF-CHECK$/u.test(stopFailure?.code ?? "")) {
    const flagged = Array.isArray(stopFailure.detail?.paths) ? stopFailure.detail.paths : [];
    result.diffCheckNote = `the host commit was refused by git diff --cached --check (whitespace)${flagged.length > 0 ? ` in ${flagged.join(", ")}` : ""}. `
      + "If these files are generated by a tool and must keep their bytes, add one line `<path pattern> -whitespace` for them to the project's .gitattributes in its own commit, so the next host commit of such a file passes; otherwise run apply directly (this recovery commit does not run that check — do NOT edit worker product files directly in stage-0, which trips GUARD-EL01-STAGE0-EXCEEDED; clean whitespace in a follow-up Goldfish slice if needed).";
  }
  // C73 S4b (5): a stop whose cause is a refused hand-back (no candidate commit was ever attempted, no paths) is named with its repair, so a later digest mismatch is read as what it is.
  if (stopFailure && HANDBACK_REFUSAL_CODE.test(stopFailure.code ?? "") && dispatchId) {
    const unsafeHint = stopFailure.code === "NGHR-FINAL-REPORT-UNSAFE"
      ? " (replacing any private absolute host/plugin paths like /home/..., /Users/..., C:\\Users\\... with <plugin-root> or repo-relative paths)"
      : "";
    result.handbackRefusal = { code: stopFailure.code, repair: `the host commit never ran: the worker's hand-back was refused (${stopFailure.code}) and the work sits uncommitted in the tree. Save the worker's final message (the fenced or bare JSON block, as returned)${unsafeHint} to scratch/handback-${dispatchId}.txt and plan the record route again: ${commandLine("plan", root, { ...options, briefing: options.briefing ?? "<the briefing file dispatch-briefing.mjs wrote>", handback: `scratch/handback-${dispatchId}.txt` }, dispatchId)}; a hand-back refused again rewrites the stop-failure record, so plan once more right before apply` };
  }
  if (headAdvance && !landed) result.headAdvance = headAdvance;
  if (landed) result.commit = landed;
  if (aside) result.settledAside = aside.aside;
  if (recordOnly) result.mode = "record-only";
  if (outsideAllowed.length > 0) result.outsideAllowed = outsideAllowed.slice(0, MAX_OUTSIDE_LISTED);
  if (inputs) {
    result.checkFiles = checkFiles;
    result.briefing = inputs.briefing.rel; result.handback = inputs.handback.rel; result.handbackForm = inputs.handback.form;
    if (inputs.handback.recorded) result.handbackSource = "recorded-by-the-stop";
    result.briefedCandidate = inputs.block.candidateCommit;
    // hostObserved is the typed statement that no host observation backs this commit; the record carries the same label.
    result.record = { kind: "orchestrator-attested", hostObserved: false, target: recordTarget };
  } else if (result.status === "ready") {
    result.recordNote = "no dispatch record is written; add --briefing <file> --handback <file> to also write the typed orchestrator-attested record (not host-observed evidence)";
  }
  if (result.status === "ready") {
    result.memberRetire = `apply also retires the armed registry member of this dispatch once the commit settled its reservation (session-authority-repair.mjs retire-settled-members --dispatch-id ${dispatchId}); a refusal is reported as memberRetire and never undoes the commit`;
    result.messagePath =`scratch/commit-msg/${dispatchId}.txt`;
    const sealed = recordOnly ? [] : paths;
    result.planSha256 = sha(JSON.stringify({ dispatchId, head: headSha, paths: sealed, stopFailure, message: buildMessage({ dispatchId, stopFailure }),
      ...(recordOnly ? { landed } : {}),
      ...(inputs ? { briefingSha256: inputs.briefing.sha256, handbackSha256: inputs.handback.sha256 } : {}) }));
    result.next = ["node", SELF, "apply", "--root", root, "--dispatch-id", dispatchId,
      ...(inputs ? ["--briefing", inputs.briefing.rel, "--handback", inputs.handback.rel] : []),
      ...sealed.flatMap((p) => ["--path", p]), ...(source === "explicit-flags" ? allowed.flatMap((p) => ["--allowed-path", p]) : []),
      "--expect-sha256", result.planSha256];
  }
  // C72 W4-RT3: the answer "already recovered" is no dead end: the commit is proven, so apply (with this digest, which only has to be well formed here) completes the release
  // of the dispatch's armed member that a lost registry-lock race left behind. The digest binds the proven commit and HEAD for the reader; apply recomputes everything.
  if (recovered) {
    result.memberRetire = `apply with the command in next also completes the lost terminal release of the armed registry member of ${dispatchId}: only that member, only once its reservation is settled by commit ${landed.slice(0, 12)} (session-authority-repair.mjs retire-settled-members --dispatch-id ${dispatchId}); a registry lock that stays held is a typed refusal that names the retry`;
    result.planSha256 = sha(JSON.stringify({ dispatchId, head: headSha, landed }));
    result.next = ["node", SELF, "apply", "--root", root, "--dispatch-id", dispatchId,
      ...(inputs ? ["--briefing", inputs.briefing.rel, "--handback", inputs.handback.rel] : []), ...(source === "explicit-flags" ? allowed.flatMap((p) => ["--allowed-path", p]) : []),
      "--expect-sha256", result.planSha256];
  }
  result.root = root;
  return result;
}

/** C73 G1: writes the recorded hand-back to the path plan named. Returns a refusal, or null when the file now holds exactly the recorded text. */
function writeRecordedHandback(planned) {
  const text = recordedHandback(resolveGitCommonDir(planned.root), planned.dispatchId), file = join(planned.root, planned.handback);
  if (text === null) return refuse("GHCR-HANDBACK-REQUIRED", "the hand-back the stop recorded is gone", "plan again, or pass --handback <file>");
  let existing = null;
  try { existing = readFileSync(file); } catch { existing = null; }
  if (existing !== null) return sha(existing) === sha(text) ? null : refuse("GHCR-HANDBACK-FILE-EXISTS", `${planned.handback} already holds other text than the recorded hand-back`, "plan again");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, "utf8");
  return null;
}

/** `deps.retireMember` (tests only): the one seam of the member retire; the default is the single-dispatch retire route of lib/routine-repair.mjs. */
export function apply(options, deps = {}) {
  if (!options.expect || !/^[a-f0-9]{64}$/u.test(options.expect)) {
    return { schema: PLAN_SCHEMA, status: "refused", code: "GHCR-EXPECT-SHA256-REQUIRED", paths: [],
      refusals: [refuse("GHCR-EXPECT-SHA256-REQUIRED", "apply commits only what plan showed", "run plan and pass its planSha256 as --expect-sha256")] };
  }
  const planned = plan(options);
  // C28: a second run of a recovery that is done says so, changes nothing but the now-stale hint of that dispatch, and exits 0.
  // C72 W4-RT3: its commit is proven here (the dispatch's own trailer between its candidate and HEAD), so the terminal release a lost registry-lock race left undone is completed
  // for exactly that dispatch's member; the retire route itself checks that the reservation is settled and never touches another member.
  if (planned.status === "already-recovered") {
    clearHints(planned);
    const released = memberRelease(planned, planned.commit, deps, "repeat of the recovery of");
    const refused = released.memberRetire.status === "refused" && /LOCK-HELD/u.test(String(released.memberRetire.code ?? ""));
    return refused ? { ...planned, ...released, status: "refused", code: "GHCR-MEMBER-RELEASE-PENDING",
      refusals: [refuse("GHCR-MEMBER-RELEASE-PENDING", `the commit ${planned.commit} of ${planned.dispatchId} is in the history, but the registry lock stayed held, so the release of its member was not completed: ${String(released.memberRetire.reason ?? "").slice(0, 200)}`,
        `repeat the same command once the lock is free: ${commandLine("apply", planned.root, options, planned.dispatchId, ["--expect-sha256", options.expect])} ; or the targeted release alone: ${released.memberRetireNext}`)] }
      : { ...planned, ...released };
  }
  if (planned.status !== "ready") return planned;
  if (planned.planSha256 !== options.expect) {
    if (planned.handbackRefusal) {
      return { ...planned, status: "refused", code: "GHCR-HANDBACK-REFUSED", paths: [],
        refusals: [refuse("GHCR-HANDBACK-REFUSED", `the digest differs from the one plan printed, and the stop record of this dispatch is a refused hand-back (${planned.handbackRefusal.code}), which is sealed into the digest; nothing was committed`,
          `plan again and use its new planSha256: ${commandLine("plan", planned.root, options, planned.dispatchId)}; ${planned.handbackRefusal.repair}`)] };
    }
    return { ...planned, status: "refused", code: "GHCR-PLAN-DIGEST-MISMATCH", paths: [],
      refusals: [refuse("GHCR-PLAN-DIGEST-MISMATCH", "HEAD, the paths, the stop-failure record or a briefing/hand-back input changed since plan",
        `run plan again and use its new planSha256: ${commandLine("plan", planned.root, options, planned.dispatchId)}`)] };
  }
  // C73 G1 (CX14c): the plan read the hand-back from the stop's own record; the file the record route reads is written here, never over a differing file.
  if (planned.handbackSource) {
    const problem = writeRecordedHandback(planned);
    if (problem) return { ...planned, status: "refused", code: problem.code, paths: [], refusals: [problem] };
  }
  // C28: the dispatch's own commit exists and only the record after it was lost: no commit is made, the record is written for exactly that commit.
  if (planned.mode === "record-only") return landRecord(planned, planned.commit, { schema: PLAN_SCHEMA, status: "recorded", code: "GHCR-RECORDED", dispatchId: planned.dispatchId, commit: planned.commit,
    paths: [], stopFailure: planned.stopFailure, messagePath: null, refusals: [] }, deps, options.noRedReason);
  const messageFile = join(planned.root, planned.messagePath);
  mkdirSync(join(planned.root, "scratch", "commit-msg"), { recursive: true });
  writeFileSync(messageFile, buildMessage({ dispatchId: planned.dispatchId, stopFailure: planned.stopFailure }), "utf8");
  // `git commit -- <path>` knows only tracked paths: new files get an intent-to-add entry by exact pathspec first (never `add -A`).
  const fresh = untrackedPaths(planned.root).filter((p) => planned.paths.includes(p));
  // K-32: every pathspec is literal, so `[...slug]` names that folder and never a sibling a glob would match.
  if (fresh.length > 0) git(planned.root, ["--literal-pathspecs", "add", "--intent-to-add", "--", ...fresh]);
  const committed = git(planned.root, ["--literal-pathspecs", "commit", "-F", planned.messagePath, "--", ...planned.paths]);
  if (!committed.ok) {
    if (fresh.length > 0) git(planned.root, ["--literal-pathspecs", "reset", "-q", "--", ...fresh]); // refused leaves no staged state behind
    return { ...planned, status: "refused", code: "GHCR-COMMIT-FAILED", refusals: [refuse("GHCR-COMMIT-FAILED", committed.err.trim().split("\n").slice(-3).join(" | "),
      "fix what the hook reported and run plan again; the message file is left in place")] };
  }
  const commit = git(planned.root, ["rev-parse", "HEAD"]).out.trim();
  return landRecord(planned, commit, { schema: PLAN_SCHEMA, status: "committed", code: "GHCR-COMMITTED", dispatchId: planned.dispatchId, commit,
    paths: planned.paths, stopFailure: planned.stopFailure, messagePath: planned.messagePath, refusals: [] }, deps, options.noRedReason);
}

/** The hint of a dispatch whose recovery is done is cleared (C28); records of other dispatches stay. */
function clearHints(planned) {
  try { clearNativeGoldfishStopFailures({ commonDir: resolveGitCommonDir(planned.root), dispatchId: planned.dispatchId }); } catch { /* a stale hint is never worth failing a recovery */ }
}

/** C67-TN1B (toil T37): the dispatch's own commit exists, so its reservation is settled by commit; the member it left armed is retired for THAT dispatch only
 * (best effort, reported as `memberRetire`; the commit and the record stand whatever it answers). */
function landRecord(planned, commit, committedResult, deps = {}, noRedReason = null) {
  const landed = landRecordOnly(planned, commit, committedResult, noRedReason);
  return { ...landed, ...memberRelease(planned, commit, deps, "landed") };
}

/**
 * C72 W4-RT3: the member retire of THIS dispatch (the TN1B route; a registry lock held by a sibling is waited for within that route's bound). A member the retire did not release
 * is named with the exact targeted command (never the whole-registry repair): `retire-settled-members --dispatch-id` retires only the members of that dispatch and only
 * when its reservation is settled, so it is safe to run again once the cause (a held lock, a reservation not settled yet) is gone.
 */
function memberRelease(planned, commit, deps, what) {
  const retire = typeof deps.retireMember === "function" ? deps.retireMember : retireDispatchMember;
  const memberRetire = retire({ root: planned.root, dispatchId: planned.dispatchId, reason: `goldfish-host-commit-recover apply ${what} ${commit}: its reservation is settled by that commit` });
  const next = `node ${SAR} retire-settled-members --root ${shellWord(planned.root)} --reason "<why>" --dispatch-id ${planned.dispatchId}`;
  return { memberRetire, ...(memberRetire?.status === "retired" ? {} : { memberRetireNext: next }) };
}

function landRecordOnly(planned, commit, committedResult, noRedReason = null) {
  if (!planned.record) { clearHints(planned); return committedResult; }

  // Record route: the commit exists now, so the typed record is written for exactly that commit by the one writer that
  // re-opens the Git objects (trailer, single parent, files equal to the report). A fault here leaves the commit alone.
  const requestPath = `scratch/attested-${planned.dispatchId}.json`;
  try {
    // C73 S4b (5): a fenced hand-back is unwrapped to its bare JSON (a copy beside the request); the bytes plan sealed stay where they are.
    let handbackPath = planned.handback;
    if (planned.handbackForm === "fenced-json") {
      const bare = readHandbackForm(readFileSync(join(planned.root, planned.handback), "utf8")).bare;
      if (bare !== null) { handbackPath = `scratch/handback-${planned.dispatchId}.json`; writeFileSync(join(planned.root, handbackPath), bare, "utf8"); }
    }
    writeFileSync(join(planned.root, requestPath), `${JSON.stringify({ schema: "pipeline.dispatch-attested-request.v1",
      briefingPath: planned.briefing, handbackPath, commits: [commit],
      noRedReason: typeof noRedReason === "string" ? noRedReason : "recovery-landing-red-absent" }, null, 2)}\n`, "utf8");
    const receipt = runAttestedRequest({ repoRoot: planned.root, attestedRequestPath: requestPath });
    clearHints(planned);
    return { ...committedResult, record: { kind: "orchestrator-attested", hostObserved: false, target: receipt.target, sha256: receipt.sha256 },
      ...(receipt.criticCoverageAdvisory ? { criticCoverageAdvisory: receipt.criticCoverageAdvisory } : {}) };
  } catch (error) {
    return { ...committedResult, status: "committed-record-failed", code: "GHCR-RECORD-FAILED", record: { kind: "orchestrator-attested", hostObserved: false, target: planned.record.target },
      refusals: [refuse("GHCR-RECORD-FAILED", `${error?.code ?? "error"}: ${String(error?.message ?? error).split("\n")[0].slice(0, 300)}`,
        `commit ${commit} is already made; do not commit again. After repairing the cause named here, write the record: node ${WRITER} --repo-root ${planned.root} --attested-request ${requestPath}`)] };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  const parsed = parseArgs(process.argv.slice(2));
  const result = parsed.error
    ? { schema: PLAN_SCHEMA, status: "refused", code: "GHCR-ARGUMENTS", paths: [], refusals: [refuse("GHCR-ARGUMENTS", parsed.error, SYNTAX)] }
    : parsed.verb === "plan" ? plan(parsed) : apply(parsed);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = result.status === "refused" || result.status === "committed-record-failed" ? 2 : 0;
}
