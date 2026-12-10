// SPDX-License-Identifier: SUL-1.0
/**
 * FANOUT slice S4: the slice-queue CLI.
 *
 * Design: specs/sprint-alfred-epic/design/fanout-enforcement-design.md sections 3.1,
 * 3.2, 3.5, 3.9, 3.10 and 6 (row "S4 CLI").
 *
 *   slice-queue.mjs <verb> [<id> [<dep>]] --queue <path> [flags]
 *   verbs: validate | next | wave | wave-check | add | defer | hold | depend | cancel | pause | reap | finish | report | progress | requalify
 *   progress (C72 W3-R1): read-only readback of each running dispatch's last recorded progress (ledger, dispatch-record log, native item checkpoint).
 *   requalify <id> (C72 W3-R1): re-runs the native Goldfish item qualification (`requalifyNativeGoldfishItemDelivery`) for the slice.
 *   wave [--limit N] [--session <id>] (C33-FAN, AC-108): the parallel wave of the ready slices as ONE prepared, read-only result
 *     (`pipeline.slice-queue-wave.v1`): `wave` = the slices to dispatch now (pairwise disjoint in write scope, at most one
 *     self-commit and one protected slice), each with its write scope, tier, agent type and the `dispatch-briefing.mjs probe`
 *     command; `serialized` = ready slices that must wait, each with the planner's reason code; `waiting` = slices blocked by
 *     a dependency or a live slice; `instruction` = what to do next. Dispatch the whole wave in one turn; serializing a member
 *     is a recorded deviation: `defer <id> --reason "<why>"`. It writes nothing and reuses lib/parallel-dispatch-planner.mjs.
 *     The receipt also names `serialDepth` (the longest dependsOn chain over the slices that are not done or cancelled) and one `criticalPath`.
 *   add ... [--max-serial-depth <n>] (PO Option A): advisory only; emits a non-blocking SQ-SERIAL-DEPTH warning when the queue's serial depth
 *     exceeds the threshold (default 3; --max-serial-depth <1..16> sets the threshold), never refuses and never requires PO confirmation.
 *     Every verb (add, validate, depend, wave, import) only WARNS with SQ-SERIAL-DEPTH when depth exceeds the threshold.
 *   cancel <id> --reason "<why>" --class <budget|wrong-premise|review-defect|integrated-elsewhere|superseded> [--started]
 *     (D75: the class is required; `report` counts cancelled slices per class under queue.cancelClasses)
 *
 * `--queue` is explicit outside an approved course. Within a governed approved
 * course it resolves to the active feature directory, matching authenticated admission. Stdout is ONE JSON document;
 * the exit code is typed: 0 ok, 2 usage (SQ-USAGE), 3 invalid queue or refused
 * mutation (the library's SQ-* codes), 4 queue/slice not found (SQ-NOT-FOUND), 5 I/O or
 * ledger failure (SQ-IO / FANOUT-*).
 *
 * Mutations edit the RAW queue, re-validate the result with `validateSliceQueue`, and
 * only then write it atomically (temp file in the same directory + rename). A refused
 * mutation never creates a temp file and never touches the queue.
 *
 * Ledger access (reap, finish, pause, `next`'s live set, report) needs a session:
 * `--session <id> [--runner claude] [--common-dir <git-common-dir>]` (the common dir
 * defaults to `git rev-parse --git-common-dir`). Reasons are persisted as SHA-256 only.
 *
 * Library gaps handled locally (libraries untouched): the queue library has no
 * mutation or serialisation helper, and nothing loads dispatch records for
 * `readyAndLive`; both are done here. Protected patterns are NOT injected (the
 * library then warns SQ-WARN-PROTECTED-UNCHECKED).
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, lstatSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveGovernedItemQueue, observeGovernedItemIntegrationReadiness, integrationReadinessCliRefusal, cancelUnstartedGovernedItemSlice, importGovernedHandoverQueue, inspectNativeGoldfishItemDelivery, requalifyNativeGoldfishItemDelivery } from "../lib/native-goldfish-host-state.mjs";
import { sliceQueueLocation, readSliceQueueSource, writeWorkingQueue } from "../lib/slice-queue-location.mjs";
import { nativeManagedCurrentOwner } from "../lib/native-managed-authority-support.mjs";
import { inspectSignedDescriptorCustodyRepository } from "../lib/worktree-lifecycle.mjs";
import { withSessionAuthorityBoundary } from "../lib/session-authority-registry.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { enterClaudeHookSessionOwner } from "../lib/claude-hook-session-owner.mjs";
import { resolveModelRoleHostSessionIdentity } from "../lib/model-role-host-identity.mjs";
import { sessionAuthorityRepairCommand } from "./session-authority-repair.mjs";
import { retireDispatchMember } from "../lib/routine-repair.mjs";
import { appendEvent, FANOUT_FINISH_HOWS, FanoutLedgerError, liveSlices, readEvents } from "../lib/fanout-ledger.mjs";
import { CANCEL_CLASS_HELP, CANCEL_CLASSES, checkCancelClass, COMMIT_MODES, DEFAULT_MAX_SERIAL_DEPTH, loadSliceQueue, LOAD_CLASSES, MAX_SERIAL_DEPTH_LIMIT, readyAndLive, recordSerialDepthApproval, scopesOverlap, SLICE_QUEUE_MAX_BYTES, sliceProgress, SLICE_QUEUE_SCHEMA, SLICE_TIERS, sliceSerialDepth, UNCLASSIFIED_CANCEL, validateSliceQueue } from "../lib/slice-queue.mjs";
import { PARALLEL_DISPATCH_BLOCKED_CODES, PARALLEL_DISPATCH_INPUT_SCHEMA, planParallelDispatch } from "../lib/parallel-dispatch-planner.mjs";
import { verticalSliceWaveGate } from "./dispatch-briefing.mjs";

export const CLI_SCHEMA = "pipeline.slice-queue-cli.v1";
export const EXIT = Object.freeze({ OK: 0, USAGE: 2, INVALID: 3, NOT_FOUND: 4, IO: 5 });
const MAX_PAUSE_MS = 4 * 60 * 60_000;
const MAX_RECORD_BYTES = 1024 * 1024;
const sha256 = (text) => createHash("sha256").update(String(text)).digest("hex");

class CliError extends Error {
  constructor(code, exit, message, extra = {}) {
    super(message);
    this.code = code;
    this.exit = exit;
    this.extra = extra;
  }
}
const usage = (message) => new CliError("SQ-USAGE", EXIT.USAGE, message);

// ------------------------------------------------------------------ arguments

const COMMON = ["queue", "now", "root"];

// PF-66: every verb accepts --root <dir>, the repository the queue and its governed course live in. Without it the
// current directory is the root, as before. The value is held for the one invocation (parseArguments sets it).
let invocationRoot = null;
function queueRoot() { return invocationRoot ?? process.cwd(); }
const LEDGER = ["session", "runner", "common-dir"];
const VERBS = {
  validate: { positional: 0, flags: [...COMMON], repeatable: [] },
  import: { positional: 0, flags: [...COMMON, "take-handover"], repeatable: [], booleans: ["take-handover"] },
  next: { positional: 0, flags: [...COMMON, ...LEDGER, "limit", "evidence-dir", "stale-after-minutes"], repeatable: [] },
  wave: { positional: 0, flags: [...COMMON, ...LEDGER, "limit", "evidence-dir", "stale-after-minutes"], repeatable: [] },
  "wave-check": { positional: 0, flags: [...COMMON, ...LEDGER, "limit", "evidence-dir", "stale-after-minutes"], repeatable: [] },
  add: {
    positional: 0,
    flags: [...COMMON, "init-feature", "id", "title", "state", "hold-reason", "tier", "tier-reason", "commit-mode", "load-class", "briefing", "estimated-tool-calls", "write-scope", "read-scope", "depends-on", "releases", "max-serial-depth"],
    repeatable: ["write-scope", "read-scope", "depends-on", "releases"],
  },
  defer: { positional: 1, flags: [...COMMON, ...LEDGER, "reason"], repeatable: [] },
  hold: { positional: 1, flags: [...COMMON, ...LEDGER, "po-question", "external-reason"], repeatable: [] },
  depend: { positional: 2, flags: [...COMMON], repeatable: [] },
  // D51 (3): --started cancels a started slice whose Goldfish no longer runs; the caller asserts that.
  cancel: { positional: 1, flags: [...COMMON, "reason", "class", "started"], repeatable: [], booleans: ["started"] },
  pause: { positional: 0, flags: [...COMMON, ...LEDGER, "by", "reason", "until"], repeatable: [] },
  reap: { positional: 1, flags: [...COMMON, ...LEDGER, "reason"], repeatable: [] },
  finish: { positional: 1, flags: [...COMMON, ...LEDGER, "how"], repeatable: [] },
  report: { positional: 0, flags: [...COMMON, ...LEDGER, "evidence-dir", "stale-after-minutes"], repeatable: [] },
  // C72 W3-R1 (C26/C42, B16): the read-only progress readback, and the item re-qualification the integration fault names.
  progress: { positional: 0, flags: [...COMMON, ...LEDGER, "evidence-dir", "stale-after-minutes"], repeatable: [] },
  requalify: { positional: 1, flags: [...COMMON], repeatable: [] },
  // C75 N1 (T-D1): the PO's chat approval of one serial depth above the cap for one plan digest; needs no queue.
  "approve-serial-depth": { positional: 0, flags: [...COMMON, "plan-sha256", "depth", "by", "po-confirmed-in-chat"], repeatable: [], booleans: ["po-confirmed-in-chat"] },
};

// C70-V (X9): a dispatch step that lacked the slice id was answered with a bare positional count. Every verb that takes slice ids names the missing one
// by its placeholder and prints the working command; the usage line is the one the help text already teaches.
const POSITIONAL_NAMES = {
  defer: ["<id>"], hold: ["<id>"], cancel: ["<id>"], reap: ["<id>"], finish: ["<id>"], requalify: ["<id>"], depend: ["<id>", "<depends-on-id>"],
};
const VERB_USAGE = {
  defer: 'defer <id> --reason "<why>"',
  hold: 'hold <id> (--po-question "<question>" | --external-reason "<why>")',
  depend: "depend <id> <depends-on-id>",
  cancel: 'cancel <id> --reason "<why>" --class <class> [--started]',
  reap: 'reap <id> --session <session> --reason "<why>"',
  finish: "finish <id> --session <session> [--how <how>]",
  requalify: "requalify <id>",
};
function positionalUsage(verb, spec, got) {
  const names = POSITIONAL_NAMES[verb];
  if (names === undefined) return usage(`${verb}: expected ${spec.positional} positional argument(s), got ${got}`);
  const message = got < names.length
    ? `${verb}: the slice id ${names[got]} is missing (expected ${names.length} slice id(s): ${names.join(" ")}; got ${got})`
    : `${verb}: expected ${names.length} slice id(s) (${names.join(" ")}), got ${got}`;
  return new CliError("SQ-USAGE", EXIT.USAGE, message, { repair: `node <plugin-root>/scripts/slice-queue.mjs ${VERB_USAGE[verb]} --queue <path>` });
}

export function parseArguments(argv) {
  const [verb, ...rest] = argv;
  if (typeof verb !== "string" || !Object.hasOwn(VERBS, verb)) throw usage(`verb must be one of ${Object.keys(VERBS).join("|")}`);
  const spec = VERBS[verb];
  const positional = [];
  const flags = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    let name = token.slice(2);
    let value;
    const eq = name.indexOf("=");
    if (eq !== -1) {
      value = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (!spec.flags.includes(name)) throw usage(`${verb}: unknown flag --${name.slice(0, 40)}`);
    if ((spec.booleans ?? []).includes(name)) {
      if (value !== undefined) throw usage(`${verb}: --${name} takes no value`);
      if (Object.hasOwn(flags, name)) throw usage(`${verb}: --${name} given twice`);
      flags[name] = true;
      continue;
    }
    if (value === undefined) {
      value = rest[index + 1];
      if (value === undefined || value.startsWith("--")) throw usage(`${verb}: --${name} needs a value`);
      index += 1;
    }
    if (spec.repeatable.includes(name)) flags[name] = [...(flags[name] ?? []), ...value.split(",").map((part) => part.trim()).filter(Boolean)];
    else if (Object.hasOwn(flags, name)) throw usage(`${verb}: --${name} given twice`);
    else flags[name] = value;
  }
  invocationRoot = null;
  if (flags.root !== undefined) {
    const requested = resolve(flags.root);
    let isDirectory = false;
    try { isDirectory = statSync(requested).isDirectory(); } catch { isDirectory = false; }
    if (!isDirectory) throw usage(`${verb}: --root must name an existing directory`);
    invocationRoot = requested;
    if (flags.queue !== undefined) flags.queue = resolve(requested, flags.queue);
  }
  if (positional.length !== spec.positional) throw positionalUsage(verb, spec, positional.length);
  if(verb!=="pause"&&verb!=="approve-serial-depth"&&flags.queue===undefined){const governed=resolveGovernedItemQueue({root:queueRoot()});if(governed.status==='required')flags.queue=governed.workingPath;else if(governed.status==='refused'&&governed.code==='SQ-AUTHORITY-UNAVAILABLE')throw usage(`${verb}: --queue <path> is required: no governed course is resolvable from this directory (${governed.code}); repair: pass --queue <path>, or run from the repository root`);else if(governed.status==='refused')throw new CliError(governed.code,EXIT.INVALID,governed.repair??'Governed queue unavailable.');else throw usage(`${verb}: --queue <path> is required without an approved governed course`);}
  return { verb, positional, flags };
}

function nowMs(flags) {
  if (flags.now === undefined) return Date.now();
  const parsed = Date.parse(flags.now);
  if (!Number.isFinite(parsed)) throw usage("--now must be an ISO-8601 timestamp");
  return parsed;
}
function requireText(flags, name, verb) {
  const value = flags[name];
  if (typeof value !== "string" || value.trim() === "") throw usage(`${verb}: --${name} is required`);
  return value.trim();
}

// ------------------------------------------------------------------ queue file

const queuePreimages=new Map();
/** AC-108: the governed queue of this invocation when `path` names its working copy (or its tracked handover copy), else null. Such a queue is read
 * through the working-copy/handover read rule and written at the working copy under the Git common directory. */
function governedTargetOf(path) {
  const governed = resolveGovernedItemQueue({ root: queueRoot() });
  if (governed.status !== "required") return null;
  const target = resolve(path);
  if (target !== resolve(governed.workingPath) && target !== resolve(queueRoot(), governed.path)) return null;
  return { governed, location: sliceQueueLocation({ root: realpathSync(queueRoot()), planDir: dirname(governed.path) }) };
}
function readGovernedSource(target) {
  try { return readSliceQueueSource(target.location, { maxBytes: SLICE_QUEUE_MAX_BYTES }); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
}
const CONFLICT_REPAIR = "the handover copy and the working copy both changed and the working copy wins: run push-prepare to export the working copy, or node <plugin-root>/scripts/slice-queue.mjs import --take-handover to take the handover copy instead";
const ABSENT_QUEUE_REPAIR = "name an existing queue with --queue <path>, or create one with: node <plugin-root>/scripts/slice-queue.mjs add --init-feature <feature> --id <id> --title \"<title>\" --write-scope <path> --queue <path>";
function loadRaw(path, { allowAbsent = false } = {}) {
  const target = governedTargetOf(path);
  const read = target === null ? null : readGovernedSource(target);
  const loaded = loadSliceQueue(path, { platform: process.platform, ...(target === null ? {} : { readFile: () => { if (read === null) throw Object.assign(new Error("absent"), { code: "ENOENT" }); return read.bytes.toString("utf8"); } }) });
  if (loaded.status === "absent") {
    if (allowAbsent){queuePreimages.set(resolve(path),null);return null;}
    throw new CliError("SQ-NOT-FOUND", EXIT.NOT_FOUND, "slice queue file does not exist", { path: displayPath(path), ...(target === null ? { repair: ABSENT_QUEUE_REPAIR } : {}) });
  }
  queuePreimages.set(resolve(path), target === null ? createHash("sha256").update(readFileSync(path)).digest("hex") : read.sha256);
  if (target !== null && read !== null) loaded.queueSource = { source: read.source, handoverConflict: read.handoverConflict };
  return loaded;
}
const sourceReadback = (loaded) => (loaded.queueSource === undefined ? {} : { source: loaded.queueSource.source, handoverConflict: loaded.queueSource.handoverConflict, ...(loaded.queueSource.handoverConflict ? { repair: CONFLICT_REPAIR } : {}) });
const displayPath = (path) => path;

function invalidQueue(loaded) {
  return new CliError(loaded.errors[0]?.code ?? "SQ-SCHEMA", EXIT.INVALID, "slice queue is invalid", { errors: loaded.errors, warnings: loaded.warnings });
}

/** Temp file + rename in the same directory. A failure removes the temp file. */
export function writeQueueAtomic(path,queue) {
  if(queue.schema!=='pipeline.slice-queue.v2')return writeQueueAtomicBytes(path,queue);
  const target=governedTargetOf(path);
  if(target===null)throw new CliError('SQ-ITEM-COURSE-WRITER-REQUIRED',EXIT.INVALID,'Use the authenticated approved-course continuation for item queue writes.');
  const {governed,location}=target,repository=inspectSignedDescriptorCustodyRepository(queueRoot());
  return withSessionAuthorityBoundary({repository},()=>{
    if(nativeManagedCurrentOwner(repository).association.state!=='bound')throw new CliError('SQ-ITEM-OWNER-REQUIRED',EXIT.INVALID,'An actual Source requester is required.');
    const expected=queuePreimages.get(resolve(path)),source=readGovernedSource(target);
    if(expected===undefined||source===null||source.sha256!==expected)throw new CliError('SQ-ITEM-QUEUE-CAS',EXIT.INVALID,'The item queue changed since its read.');
    for(const old of governed.queue.slices){const next=queue.slices.find(row=>row.id===old.id);if(!next||JSON.stringify(next.delivery)!==JSON.stringify(old.delivery)||JSON.stringify(next.writeScope)!==JSON.stringify(old.writeScope))throw new CliError('SQ-ITEM-BINDING-AMENDMENT-REQUIRED',EXIT.INVALID,'Original item binding and scope require the approved continuation.');}
    try{writeWorkingQueue(location,Buffer.from(`${JSON.stringify(queue,null,2)}\n`),source,{maxBytes:SLICE_QUEUE_MAX_BYTES,casError:()=>new CliError('SQ-ITEM-QUEUE-CAS',EXIT.INVALID,'The item queue changed since its read.')});}
    catch(error){if(error instanceof CliError)throw error;throw new CliError('SQ-IO',EXIT.IO,`could not write the slice queue (${error?.code??'error'})`);}
  });
}
function writeQueueAtomicBytes(path, queue) {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true });
  const temp = join(directory, `.${basename(path)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(temp, `${JSON.stringify(queue, null, 2)}\n`, { flag: "wx" });
    renameSync(temp, path);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch { /* already gone */ }
    throw new CliError("SQ-IO", EXIT.IO, `could not write the slice queue (${error?.code ?? "error"})`);
  }
}

/** Validates the mutated raw queue; refuses (exit 3) without writing when it is not valid. Serial depth is advisory only (SQ-SERIAL-DEPTH warning). */
function commit(path, mutated, extra, validateOptions = {}) {
  const validation = validateSliceQueue(mutated, { platform: process.platform, ...validateOptions });
  if (!validation.ok) throw new CliError(validation.errors[0].code, EXIT.INVALID, "the change would make the queue invalid; nothing was written", { errors: validation.errors, warnings: validation.warnings });
  writeQueueAtomic(path, mutated);
  return { warnings: validation.warnings, ...extra };
}

function findSlice(queue, id) {
  const found = queue.slices.find((item) => item?.id === id);
  if (found === undefined) throw new CliError("SQ-NOT-FOUND", EXIT.NOT_FOUND, `no slice ${String(id).slice(0, 60)} in the queue`, {
    sliceId: id,
    knownSliceIds: queue.slices.map((item) => item?.id).filter((known) => typeof known === "string").slice(0, 20),
    repair: "list the slices with: node <plugin-root>/scripts/slice-queue.mjs next --queue <path>",
  });
  return found;
}

// ------------------------------------------------------------------ ledger plumbing

function ledgerTarget(flags, { required, verb }) {
  if (flags.session === undefined) {
    if (required) throw usage(`${verb}: --session <id> is required (the ledger is per session)`);
    return null;
  }
  let commonDir = flags["common-dir"];
  if (commonDir === undefined) {
    const git = spawnSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8", timeout: 30_000 });
    if (git.status !== 0 || typeof git.stdout !== "string" || git.stdout.trim() === "") throw new CliError("SQ-IO", EXIT.IO, "cannot resolve the git common directory; pass --common-dir");
    commonDir = resolve(git.stdout.trim());
  }
  return { commonDir: resolve(commonDir), runner: flags.runner ?? "claude", sessionId: flags.session };
}
function ledgerAppend(target, event, now) {
  try {
    return appendEvent(target.commonDir, target.runner, target.sessionId, event, { now }).event;
  } catch (error) {
    if (error instanceof FanoutLedgerError) throw new CliError(error.code, error.code === "FANOUT-EVENT-INVALID" || error.code === "FANOUT-ARGUMENT" ? EXIT.USAGE : EXIT.IO, error.message);
    throw new CliError("SQ-IO", EXIT.IO, `ledger write failed (${error?.code ?? "error"})`);
  }
}
function ledgerCall(run) {
  try {
    return run();
  } catch (error) {
    if (error instanceof CliError) throw error;
    if (error instanceof FanoutLedgerError) throw new CliError(error.code, error.code === "FANOUT-ARGUMENT" ? EXIT.USAGE : EXIT.IO, error.message);
    throw new CliError("SQ-IO", EXIT.IO, `ledger read failed (${error?.code ?? "error"})`);
  }
}

function loadRecords(evidenceDir, sliceIds) {
  const records = [];
  for (const id of sliceIds) {
    const path = join(evidenceDir, `dispatch-record-${id}.json`);
    try {
      const info = statSync(path);
      if (!info.isFile() || info.size > MAX_RECORD_BYTES) continue;
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      if (parsed?.taskId !== id || typeof parsed.outcome !== "string") continue;
      records.push({ taskId: id, outcome: parsed.outcome, outcomeClassification: parsed.outcomeClassification, mtimeMs: Math.round(info.mtimeMs) });
    } catch { /* an absent or unreadable record is simply no record */ }
  }
  return records;
}

function staleMinutes(flags) {
  if (flags["stale-after-minutes"] === undefined) return undefined;
  const value = Number(flags["stale-after-minutes"]);
  if (!Number.isFinite(value) || value <= 0) throw usage("--stale-after-minutes must be a positive number");
  return value;
}

function deriveStatus(flags, loaded) {
  const now = nowMs(flags);
  const sliceIds = loaded.raw.slices.map((item) => item?.id).filter((id) => typeof id === "string");
  const evidenceDir = resolve(flags["evidence-dir"] ?? "evidence");
  const records = loadRecords(evidenceDir, sliceIds);
  const target = ledgerTarget(flags, { required: false, verb: "next" });
  const stale = staleMinutes(flags);
  const live = target === null
    ? []
    : ledgerCall(() => liveSlices({ ...target, evidenceDir, sliceIds, now, ...(stale === undefined ? {} : { staleAfterMinutes: stale }) }));
  let integrationReadiness,registryFault;
  if(loaded.raw.schema==='pipeline.slice-queue.v2'){const observed=observeGovernedItemIntegrationReadiness({root:queueRoot()});if(observed.status!=='observed'){const refusal=integrationReadinessCliRefusal(observed);
    throw new CliError(refusal?.code??observed.code??'SQ-ITEM-INTEGRATION-READBACK-UNAVAILABLE',EXIT.INVALID,refusal?refusal.reason:'Source integration readiness is unavailable.',refusal?{repair:refusal.repair}:{});}
  integrationReadiness=observed.handle;registryFault=observed.registryFault;}
  const status = readyAndLive({ queue: loaded.raw, records, live, now, integrationReadiness }, { platform: process.platform, ...(stale === undefined ? {} : { staleAfterMinutes: stale }) });
  return { status, target, now, registryFault };
}

/**
 * C75 N1 (T-S7 follow-up): where each done slice's delivery comes from (`delivered (derived from commits)` or `delivered (integration record)`), and, when the
 * registry could not be read and a slice was derived from commits, the registry repair, once. `{}` when no slice is done (nothing to say).
 */
export function deliveryReadback(status, registryFault) {
  const delivered = status.slices.filter((entry) => entry.status === "done").map((entry) => ({ sliceId: entry.id, delivery: entry.delivery }));
  if (delivered.length === 0) return {};
  return { delivered, ...(typeof registryFault?.repair === "string" ? { registryRepair: registryFault.repair } : {}) };
}

// ------------------------------------------------------------------ verbs

function verbValidate({ flags }) {
  const loaded = loadRaw(resolve(flags.queue));
  if (loaded.status !== "valid") throw invalidQueue(loaded);
  return { status: "valid", errors: [], warnings: loaded.warnings, slices: loaded.queue.slices.length, ...sourceReadback(loaded) };
}

// AC-108: the one import there is. The working copy becomes the handover copy (another machine's push); refused with the command that
// releases it when a live reservation would be lost. A refused import leaves everything as it was.
function verbImport({ flags }) {
  if (flags["take-handover"] !== true) throw usage("import: --take-handover is required (it replaces the working copy of the governed queue with the tracked handover copy)");
  const result = importGovernedHandoverQueue({ root: queueRoot() });
  if (result.status === "refused") throw new CliError(result.code, EXIT.INVALID, result.reason ?? "the handover copy was not imported", result.repair ? { repair: result.repair } : {});
  return { status: result.status, code: result.code, ...(result.sha256 ? { sha256: result.sha256 } : {}), ...(result.queuePath ? { queuePath: result.queuePath } : {}) };
}

function parseLimit(flags) {
  if (flags.limit === undefined) return null;
  const limit = Number(flags.limit);
  if (!Number.isSafeInteger(limit) || limit < 1) throw usage("--limit must be a positive integer");
  return limit;
}

function verbNext({ flags }) {
  const loaded = loadRaw(resolve(flags.queue));
  if (loaded.status !== "valid") throw invalidQueue(loaded);
  const limit = parseLimit(flags);
  const { status, registryFault } = deriveStatus(flags, loaded);
  const ready = limit === null ? status.ready : status.ready.slice(0, limit);
  return {
    ...deliveryReadback(status, registryFault),
    next: ready[0] ?? null,
    ready,
    live: status.live,
    silent: status.silent,
    held: status.held,
    blocked: status.blocked,
    foreignLive: status.foreignLive,
    counts: status.counts,
    warnings: status.warnings,
  };
}

// ------------------------------------------------------------------ wave (C33-FAN, AC-108)

export const WAVE_SCHEMA = "pipeline.slice-queue-wave.v1";
const WAVE_MAX_PACKAGES = 32; // the planner's own package limit; further ready slices wait for the next wave
const AGENT_TYPES = Object.freeze({ mechanic: "goldfish-mechanic", implementor: "goldfish-implementor", deep: "goldfish-deep", critic: "critic" });
const WAVE_PROBE = "node <plugin-root>/scripts/dispatch-briefing.mjs probe --package";
const WAVE_CREATE_REPAIR = "create the queue with: node <plugin-root>/scripts/slice-queue.mjs add --init-feature <feature> --id <id> --title \"<title>\" --write-scope <path> --queue <path>";

/**
 * The adapter between the queue and the one scheduler there is (lib/parallel-dispatch-planner.mjs). `rows` are the READY slices in queue
 * order: `{ id, title, writeScope, tier, commitMode, loadClass, protected, briefingRef }`. The queue's own glob-aware overlap rule
 * (`scopesOverlap`) and its commit and protection rules become planner resource claims, so the planner selects the largest conflict-free
 * set and names every serialization. Package ids are zero-padded positions, so the planner's id order IS the queue order. A pure function:
 * `{ wave, serialized }`, no I/O.
 */
export function planWave(rows, { limit = null } = {}) {
  const considered = rows.slice(0, WAVE_MAX_PACKAGES);
  if (considered.length === 0) return { wave: [], serialized: [] };
  const key = (index) => `s${String(index).padStart(2, "0")}`;
  const claims = considered.map(() => []);
  considered.forEach((left, i) => {
    for (let j = i + 1; j < considered.length; j += 1) {
      if (scopesOverlap(left.writeScope, considered[j].writeScope, { platform: process.platform })) { claims[i].push(`scope-${i}-${j}`); claims[j].push(`scope-${i}-${j}`); }
    }
    if (left.commitMode === "self-commit") claims[i].push("self-commit");
    if (left.protected === true) claims[i].push("protected");
  });
  const receipt = planParallelDispatch({
    schema: PARALLEL_DISPATCH_INPUT_SCHEMA,
    maxParallel: Math.min(limit ?? WAVE_MAX_PACKAGES, considered.length),
    reservedSlots: 0,
    completed: [],
    packages: considered.map((row, index) => ({ id: key(index), dependencies: [], writePaths: [], resources: claims[index], kind: "slice" })),
  });
  const indexOf = (id) => Number(id.slice(1));
  const wave = receipt.selected.map(indexOf).sort((a, b) => a - b).map((index) => {
    const row = considered[index];
    return {
      id: row.id,
      title: row.title,
      writeScope: row.writeScope,
      tier: row.tier ?? null,
      agentType: AGENT_TYPES[row.tier] ?? null,
      commitMode: row.commitMode ?? null,
      loadClass: row.loadClass ?? null,
      briefingRef: row.briefingRef ?? null,
      probe: `${WAVE_PROBE} <package.json>`, // the row's briefing ref is a briefing file, not the closed package the probe reads
    };
  });
  const why = (row, blockers) => {
    const names = blockers.map((blocker) => blocker.id).join(", ");
    if (blockers.some((other) => scopesOverlap(row.writeScope, other.writeScope, { platform: process.platform }))) return { cause: "scope-overlap", reason: `its write scope overlaps ${names}` };
    return row.commitMode === "self-commit" ? { cause: "self-commit", reason: `at most one self-commit slice per wave (${names} is in it)` } : { cause: "protected", reason: `at most one protected slice per wave (${names} is in it)` };
  };
  const serialized = receipt.blocked.map((entry) => {
    const row = considered[indexOf(entry.id)];
    const blockers = entry.blockers.map((id) => considered[indexOf(id)]);
    const capacity = entry.code === PARALLEL_DISPATCH_BLOCKED_CODES.CAPACITY;
    return { id: row.id, title: row.title, code: entry.code, blockers: blockers.map((blocker) => blocker.id), ...(capacity ? { cause: "capacity", reason: `the wave is capped at ${receipt.concurrency.maxParallel} slice(s); it goes in the next wave` } : why(row, blockers)) };
  }).sort((a, b) => rows.findIndex((row) => row.id === a.id) - rows.findIndex((row) => row.id === b.id));
  for (const row of rows.slice(WAVE_MAX_PACKAGES)) serialized.push({ id: row.id, title: row.title, code: PARALLEL_DISPATCH_BLOCKED_CODES.CAPACITY, blockers: [], cause: "capacity", reason: `the wave is capped at ${WAVE_MAX_PACKAGES} slices; it goes in the next wave` });
  return { wave, serialized };
}

/**
 * C71 J (ADR-0126 Decision 4): splits the ready rows by the vertical-slice gate (`verticalSliceWaveGate`, the predicate of the dispatch refusal).
 * No gate: every row stays. A gate: the rows of the plan's module cut are held, each as a `serialized` entry with the typed code and the next step.
 * Pure: `{ rows, held }`.
 */
export function holdModulePackages(rows, gate) {
  if (gate === null || gate === undefined) return { rows, held: [] };
  const held = rows.filter((row) => gate.held(row.id)).map((row) => ({ id: row.id, title: row.title, code: gate.code, blockers: [], cause: "vertical-slice-first", reason: gate.message }));
  const heldIds = new Set(held.map((entry) => entry.id));
  return { rows: rows.filter((row) => !heldIds.has(row.id)), held };
}

/**
 * C72 W1-B (B6): what an EMPTY wave says. When ready slices exist but the vertical-slice gate holds every one of them back, "no ready slice" is wrong (they are runnable,
 * the gate names the slice to brief first); the reason then names them and the gate's next step. Pure.
 */
export function emptyWaveAnswer({ counts, held }) {
  if (Array.isArray(held) && held.length > 0) {
    const names = held.map((entry) => entry.id).join(", ");
    return { reason: { code: "SQW-ALL-HELD", text: `${held.length} ready slice(s) are held back, none is dispatched now: ${names}. ${held[0].reason}` },
      instruction: "Every ready slice is held back by the gate named in `serialized[].reason`: dispatch nothing from this wave and take the next step that reason names (the slices are runnable once it is done)." };
  }
  return { reason: { code: "SQW-NO-READY", text: `no ready slice (${counts.live} live, ${counts.blocked} waiting on a dependency or a live scope, ${counts.held} held, ${counts.done} done)` },
    instruction: "Nothing is ready: dispatch nothing now and read `reason` and `waiting` for what the queue waits on." };
}

function readJsonIfExists(path) {
  if (!existsSync(path)) return { exists: false, data: null };
  try { return { exists: true, data: JSON.parse(readFileSync(path, "utf8")) }; }
  catch { return { exists: true, data: null }; }
}

/** C87-W6B (AC-264): read-only pre-spawn gate verifying implementation phase, materialized architecture, and disjoint wave write scopes. */
export function assessWavePreconditions(rootDir, waveResult) {
  const root = resolve(rootDir), blockers = [];
  const stateFile = readJsonIfExists(join(root, "project", "pipeline-state.json"));
  const state = stateFile.data;
  let phase = { status: "no-state", ok: true };
  if (stateFile.exists) {
    if (state === null) {
      phase = { status: "invalid-state", ok: false };
      blockers.push({ code: "WAVE-PHASE-NOT-IMPLEMENTATION", message: "project/pipeline-state.json is unreadable", repair: "node <plugin-root>/scripts/pipeline-state.mjs set-phase --phase implementation" });
    } else if (state.activeFeature && typeof state.activeFeature === "object") {
      const current = typeof state.activeFeature.phase === "string" && state.activeFeature.phase.trim() ? state.activeFeature.phase.trim() : "unknown";
      phase = { status: current, ok: current === "implementation" };
      if (!phase.ok) blockers.push({ code: "WAVE-PHASE-NOT-IMPLEMENTATION", message: `activeFeature phase is '${current}', expected 'implementation'`, repair: "node <plugin-root>/scripts/pipeline-state.mjs set-phase --phase implementation" });
    } else phase = { status: "no-active-feature", ok: true };
  }
  const members = Array.isArray(waveResult?.wave) ? waveResult.wave : [], overlaps = [];
  for (let i = 0; i < members.length; i += 1) {
    for (let j = i + 1; j < members.length; j += 1) {
      if (scopesOverlap(members[i].writeScope ?? [], members[j].writeScope ?? [], { platform: process.platform })) overlaps.push(`${members[i].id} <-> ${members[j].id}`);
    }
  }
  const scopeDisjoint = overlaps.length === 0;
  if (!scopeDisjoint) blockers.push({ code: "WAVE-SCOPE-OVERLAP", message: `wave members have overlapping write scopes: ${overlaps.join(", ")}`, repair: "serialize overlapping slices with slice-queue.mjs defer <id> --reason \"<why>\"" });
  const indexPath = join(root, "architecture", "map", "index.md"), hasIndex = existsSync(indexPath), hasDesignMat = existsSync(join(root, "architecture", "design-materialization.json"));
  const adoption = readJsonIfExists(join(root, "architecture", "adoption-state.json")).data, inventory = readJsonIfExists(join(root, "architecture", "map", "inventory.json")).data;
  let indexPending = false;
  if (hasIndex && !hasDesignMat) { try { indexPending = /\bStatus:\s*design-pending\b/iu.test(readFileSync(indexPath, "utf8")); } catch { indexPending = false; } }
  const statePending = state !== null && (state.architectureMaterialized === false || state.activeFeature?.architectureMaterialized === false || state.architecture?.materialized === false
    || ["materialization-required", "pending"].includes(state.architecture?.status) || state.nextAction?.code === "ARCHITECTURE-MATERIALIZATION-REQUIRED"
    || (Array.isArray(state.nextAction?.argv) && state.nextAction.argv.includes("materialize-architecture")));
  const archRequired = Boolean(state?.activeFeature || state?.planApproved === true || adoption?.state === "adoption-required" || adoption?.state === "approved-scoped" || existsSync(join(root, "architecture")));
  const scaffoldPending = !hasDesignMat && (indexPending || inventory?.status === "design-pending");
  let architecture = { status: "no-state", ok: true };
  if (statePending || scaffoldPending || (archRequired && !hasIndex) || adoption?.state === "adoption-required") {
    architecture = { status: !hasIndex ? "missing-map" : "materialization-required", ok: false };
    blockers.push({ code: "WAVE-ARCHITECTURE-NOT-MATERIALIZED", message: !hasIndex ? "architecture/map/index.md is missing while architecture materialization/adoption is required" : "greenfield architecture materialization is still pending", repair: "node <plugin-root>/scripts/pipeline-state.mjs materialize-architecture" });
  } else if (hasIndex) architecture = { status: "materialized", ok: true };
  return { ready: blockers.length === 0, phase, architecture, scopeDisjoint, blockers };
}

// AC-108 / C33-FAN: read-only. The ready slices of `next`, planned as one parallel wave.
function verbWave({ flags }) {
  let loaded;
  try { loaded = loadRaw(resolve(flags.queue)); }
  catch (error) {
    if (error instanceof CliError && error.code === "SQ-NOT-FOUND") throw new CliError(error.code, error.exit, error.message, { ...error.extra, repair: WAVE_CREATE_REPAIR });
    throw error;
  }
  if (loaded.status !== "valid") throw invalidQueue(loaded);
  const limit = parseLimit(flags);
  const { status, registryFault } = deriveStatus(flags, loaded);
  const summaries = new Map(status.slices.map((entry) => [entry.id, entry]));
  const stored = new Map(loaded.raw.slices.map((entry) => [entry.id, entry]));
  const rows = status.ready.map((id) => ({ ...summaries.get(id), writeScope: stored.get(id).writeScope, protected: summaries.get(id).protected === true, briefingRef: summaries.get(id).briefingRef ?? null }));
  // C71 J (ADR-0126 Decision 4): a module package of a feature or epic is not offered before its journey slice is integrated (the dispatch refuses it too).
  const split = holdModulePackages(rows, verticalSliceWaveGate(queueRoot()));
  const planned = planWave(split.rows, { limit });
  const wave = planned.wave;
  const serialized = [...planned.serialized, ...split.held].sort((a, b) => rows.findIndex((row) => row.id === a.id) - rows.findIndex((row) => row.id === b.id));
  const empty = wave.length === 0;
  const emptyAnswer = empty ? emptyWaveAnswer({ counts: status.counts, held: split.held }) : null;
  // C68 D17: the planner's own receipt sees only the ready rows (no dependencies), so the queue's chain is measured here, over the slices that are not done or cancelled.
  // C72b D1: the normalized queue carries a declared `releases` as the released slice's dependency, so the depth counts it.
  const effective = new Map(loaded.queue.slices.map((entry) => [entry.id, entry]));
  const { depth: serialDepth, criticalPath } = sliceSerialDepth(status.slices.map((entry) => ({ id: entry.id, dependsOn: effective.get(entry.id)?.dependsOn ?? [], terminal: entry.status === "done" || entry.status === "cancelled" })));
  const result = {
    waveSchema: WAVE_SCHEMA,
    ...deliveryReadback(status, registryFault),
    wave,
    serialized,
    serialDepth,
    criticalPath,
    waiting: status.blocked,
    reason: empty ? emptyAnswer.reason : null,
    instruction: empty
      ? emptyAnswer.instruction
      :"Dispatch every slice of `wave` now, one Agent call each (parallel write dispatches with disjoint write scopes in the same turn; serialize overlapping scopes), all in the same turn; after each `finish`, dispatch the slices in its `nowReady` at once, without waiting for the rest of the wave; call `wave` again only to recover the full picture; serializing a member needs `slice-queue.mjs defer <id> --reason \"<why>\"`.",
    counts: status.counts,
    warnings: status.warnings,
  };
  if (existsSync(join(queueRoot(), "project", "pipeline-state.json"))) result.preconditions = assessWavePreconditions(queueRoot(), result);
  return result;
}

function verbWaveCheck({ flags }) {
  const waveResult = verbWave({ flags });
  const preconditions = waveResult.preconditions ?? assessWavePreconditions(queueRoot(), waveResult);
  if (!preconditions.ready) {
    throw new CliError("SQ-WAVE-PRECONDITION-FAILED", EXIT.INVALID, `wave-check failed: ${preconditions.blockers.map((b) => b.code).join(", ")}`, { ...waveResult, preconditions, repair: preconditions.blockers.map((b) => b.repair).join("; ") });
  }
  return { ...waveResult, preconditions };
}

function verbAdd({ flags }) {
  const path = resolve(flags.queue);
  const loaded = loadRaw(path, { allowAbsent: true });
  let raw;
  if (loaded === null) {
    if (flags["init-feature"] === undefined) throw new CliError("SQ-NOT-FOUND", EXIT.NOT_FOUND, "slice queue file does not exist; pass --init-feature <feature> to create it");
    raw = { schema: SLICE_QUEUE_SCHEMA, feature: flags["init-feature"], slices: [] };
  } else {
    if (loaded.status !== "valid") throw invalidQueue(loaded);
    if (flags["init-feature"] !== undefined) throw usage("add: --init-feature is only for a queue that does not exist yet");
    raw = structuredClone(loaded.raw);
  }
  const absent = [...["id", "title"].filter((name) => typeof flags[name] !== "string" || flags[name].trim() === ""), ...(flags["write-scope"]?.length ? [] : ["write-scope"])];
  if (absent.length > 0) throw usage(`add: ${absent.map((name) => `--${name}`).join(", ")} ${absent.length > 1 ? "are" : "is"} required. Full command: add --id <id> --title "<title>" --write-scope <path> [--write-scope <path> ...] [other flags]`);
  const id = requireText(flags, "id", "add");
  const title = requireText(flags, "title", "add");
  if (!flags["write-scope"]?.length) throw usage("add: at least one --write-scope is required");
  const state = flags.state ?? "ready";
  const entry = {
    id,
    title,
    state,
    ...(flags["hold-reason"] === undefined ? {} : { holdReason: flags["hold-reason"] }),
    ...(flags["depends-on"] === undefined ? {} : { dependsOn: flags["depends-on"] }),
    ...(flags.releases === undefined ? {} : { releases: flags.releases }),
    writeScope: flags["write-scope"],
    ...(flags["read-scope"] === undefined ? {} : { readScope: flags["read-scope"] }),
    tier: flags.tier ?? raw.defaults?.tier ?? "implementor",
    ...(flags["tier-reason"] === undefined ? {} : { tierReason: flags["tier-reason"] }),
    commitMode: flags["commit-mode"] ?? raw.defaults?.commitMode ?? "diff-only",
    loadClass: flags["load-class"] ?? raw.defaults?.loadClass ?? "light",
    ...(flags.briefing === undefined ? {} : { briefing: { ref: flags.briefing } }),
  };
  if (flags["estimated-tool-calls"] !== undefined) {
    const estimate = Number(flags["estimated-tool-calls"]);
    if (!Number.isSafeInteger(estimate)) throw usage("--estimated-tool-calls must be an integer");
    entry.estimatedToolCalls = estimate;
  }
  for (const [name, allowed, value] of [["tier", SLICE_TIERS, entry.tier], ["commit-mode", COMMIT_MODES, entry.commitMode], ["load-class", LOAD_CLASSES, entry.loadClass]]) {
    if (!allowed.includes(value)) throw usage(`add: --${name} must be one of ${allowed.join("|")}`);
  }
  // PO Option A: serial depth is advisory only. --max-serial-depth <1..16> stays validated (exit 2 SQ-USAGE on invalid) and sets the SQ-SERIAL-DEPTH warning threshold.
  const cap = flags["max-serial-depth"] === undefined ? DEFAULT_MAX_SERIAL_DEPTH : Number(flags["max-serial-depth"]);
  if (!Number.isInteger(cap) || cap < 1 || cap > MAX_SERIAL_DEPTH_LIMIT) throw usage(`add: --max-serial-depth must be an integer from 1 to ${MAX_SERIAL_DEPTH_LIMIT}`);
  // C69 I1: open serial depth skips slices already delivered (done in terminal dispatch records).
  const doneIds = loaded !== null && loaded.raw.schema === SLICE_QUEUE_SCHEMA ? new Set(deriveStatus(flags, loaded).status.slices.filter((summary) => summary.status === "done").map((summary) => summary.id)) : new Set();
  raw.slices.push(entry);
  return commit(path, raw, { added: id, created: loaded === null }, { maxSerialDepth: cap, terminalIds: [...doneIds] });
}

function declare(verb, { positional, flags }, state, holdReason, kind) {
  const path = resolve(flags.queue);
  const loaded = loadRaw(path);
  if (loaded.status !== "valid") throw invalidQueue(loaded);
  const raw = structuredClone(loaded.raw);
  const entry = findSlice(raw, positional[0]);
  entry.state = state;
  entry.holdReason = holdReason;
  const result = commit(path, raw, { sliceId: entry.id, state });
  const target = ledgerTarget(flags, { required: false, verb });
  if (target !== null) result.event = ledgerAppend(target, { type: "declined", sliceId: entry.id, kind, reasonSha256: sha256(holdReason) }, nowMs(flags));
  return result;
}
const verbDefer = (parsed) => declare("defer", parsed, "deferred", requireText(parsed.flags, "reason", "defer"), "defer");
function verbHold(parsed) {
  const { flags } = parsed;
  if ((flags["po-question"] === undefined) === (flags["external-reason"] === undefined)) throw usage("hold: give exactly one of --po-question or --external-reason");
  if (flags["po-question"] !== undefined) return declare("hold", parsed, "hold-po", requireText(flags, "po-question", "hold"), "hold");
  return declare("hold", parsed, "blocked-external", requireText(flags, "external-reason", "hold"), "hold");
}

function verbDepend({ positional, flags }) {
  const [id, dep] = positional;
  const path = resolve(flags.queue);
  const loaded = loadRaw(path);
  if (loaded.status !== "valid") throw invalidQueue(loaded);
  const raw = structuredClone(loaded.raw);
  const entry = findSlice(raw, id);
  findSlice(raw, dep);
  entry.dependsOn = [...new Set([...(entry.dependsOn ?? []), dep])];
  return commit(path, raw, { sliceId: id, dependsOn: entry.dependsOn });
}

// PF-45: a never-started slice is cancelled and every slice waiting on it is released. An item queue goes
// through the authenticated course writer; a plain queue is edited like the other declarations.
// D75: --class says why the slice ends (one of CANCEL_CLASSES); a later re-dispatch is decided from it. It is checked
// before any queue read, so a refused call touches nothing, and the refusal teaches every class from its own text.
const CANCEL_USAGE = `Full command: cancel <id> [--started] --reason "<why>" --class <${CANCEL_CLASSES.join("|")}>; add --started only when the slice was already started (it has a native dispatch state or an AGY reservation) and its Goldfish no longer runs.`;
function verbCancel({ positional, flags }) {
  const verdict = checkCancelClass(flags.class);
  const hasReason = typeof flags.reason === "string" && flags.reason.trim() !== "";
  if (!hasReason || !verdict.ok) {
    const missing = [...(hasReason ? [] : ["--reason"]), ...(verdict.ok ? [] : ["--class"])].join(" and ");
    throw new CliError(verdict.ok ? "SQ-USAGE" : verdict.code, EXIT.USAGE, `cancel: ${missing} ${missing.includes("and") ? "are" : "is"} required. ${CANCEL_USAGE}${verdict.ok ? "" : ` ${verdict.reason}`}`, { ...(verdict.ok ? {} : { repair: verdict.repair }), classes: CANCEL_CLASS_HELP });
  }
  const reason = flags.reason.trim();
  const path = resolve(flags.queue);
  const loaded = loadRaw(path);
  if (loaded.status !== "valid") throw invalidQueue(loaded);
  if (loaded.raw.schema === "pipeline.slice-queue.v2") {
    if (governedTargetOf(path) === null) throw new CliError("SQ-ITEM-COURSE-WRITER-REQUIRED", EXIT.INVALID, "an item queue is cancelled only in its governed course");
    const result = cancelUnstartedGovernedItemSlice({ root: queueRoot(), sliceId: positional[0], reason, started: flags.started === true, cancelClass: verdict.cancelClass });
    if (result.status !== "cancelled") throw new CliError(result.code, result.code === "SQ-NOT-FOUND" ? EXIT.NOT_FOUND : EXIT.INVALID, `${result.reason ?? "the slice was not cancelled"}${result.code === "SQ-ITEM-CANCEL-STARTED" ? ` Repair: ${CANCEL_USAGE}` : ""}`, { sliceId: positional[0], ...(result.repair ? { repair: result.repair } : {}) });
    // C67-TN1E (toil T37): the cancel settled the reservation, so the armed member of each settled native dispatch is retired here, for THAT dispatch only (the TN2 settled-member
    // retire in a fresh process, after the cancel's own boundary closed). Best effort: a refusal is reported and the cancel stands; it is never undone.
    const outcomes = (result.settledDispatches ?? []).map((dispatchId) => retireDispatchMember({ root: queueRoot(), dispatchId, reason: `slice-queue cancel --started of ${positional[0]}: ${reason}`.slice(0, 500) }));
    const memberRetire = outcomes.find((outcome) => outcome.status !== "retired") ?? outcomes[0];
    return { sliceId: result.sliceId, state: "cancelled", cancelClass: result.cancelClass, released: result.released, ...(result.started ? { started: true, note: result.note } : {}), ...(memberRetire ? { memberRetire } : {}) };
  }
  const raw = structuredClone(loaded.raw);
  const entry = findSlice(raw, positional[0]);
  if (entry.state === "cancelled") throw new CliError("SQ-ITEM-CANCEL-ALREADY", EXIT.INVALID, `slice ${entry.id} is already cancelled`);
  entry.state = "cancelled";
  entry.holdReason = reason;
  entry.cancelClass = verdict.cancelClass;
  const released = [];
  for (const other of raw.slices) if ((other.dependsOn ?? []).includes(entry.id)) { other.dependsOn = other.dependsOn.filter((id) => id !== entry.id); released.push(other.id); }
  // C72b D1: a cancelled slice releases nothing any more; the slices it declared to release are freed exactly like the slices that depended on it.
  for (const id of entry.releases ?? []) if (!released.includes(id)) released.push(id);
  delete entry.releases;
  return commit(path, raw, { sliceId: entry.id, state: "cancelled", cancelClass: verdict.cancelClass, released });
}

function verbPause({ flags }) {
  const by = flags.by;
  const absent = ["by", "reason", "until"].filter((name) => typeof flags[name] !== "string" || flags[name].trim() === "");
  if (absent.length > 0) throw usage(`pause: ${absent.map((name) => `--${name}`).join(", ")} ${absent.length > 1 ? "are" : "is"} required. Full command: pause --by <po|elephant> --reason "<why>" --until <ISO-8601 UTC timestamp, at most 4 hours ahead> --session <id>`);
  if (by !== "po" && by !== "elephant") throw usage("pause: --by must be po or elephant");
  const reason = requireText(flags, "reason", "pause");
  const now = nowMs(flags);
  const until = Date.parse(flags.until ?? "");
  if (!Number.isFinite(until) || !/Z$/u.test(flags.until)) throw usage("pause: --until must be an ISO-8601 UTC timestamp");
  if (until <= now) throw usage("pause: --until must be in the future");
  if (until - now > MAX_PAUSE_MS) throw usage("pause: a pause is at most 4 hours");
  const target = ledgerTarget(flags, { required: true, verb: "pause" });
  const event = ledgerAppend(target, { type: "pause", by, untilAt: new Date(until).toISOString(), reasonSha256: sha256(reason) }, now);
  return { event };
}

function knownSlice(flags, id) {
  const loaded = loadRaw(resolve(flags.queue));
  if (loaded.status !== "valid") throw invalidQueue(loaded);
  findSlice(loaded.raw, id);
}

function verbReap({ positional, flags }) {
  const reason = requireText(flags, "reason", "reap");
  const target = ledgerTarget(flags, { required: true, verb: "reap" });
  knownSlice(flags, positional[0]);
  return { sliceId: positional[0], event: ledgerAppend(target, { type: "finish", sliceId: positional[0], how: "reap", reasonSha256: sha256(reason) }, nowMs(flags)) };
}

function verbFinish({ positional, flags }) {
  const how = flags.how ?? "elephant";
  if (!FANOUT_FINISH_HOWS.includes(how) || how === "reap") throw usage(`finish: --how must be one of ${FANOUT_FINISH_HOWS.filter((item) => item !== "reap").join("|")} (use the reap verb for reap)`);
  const target = ledgerTarget(flags, { required: true, verb: "finish" });
  knownSlice(flags, positional[0]);
  const event = ledgerAppend(target, { type: "finish", sliceId: positional[0], how }, nowMs(flags));
  return { sliceId: positional[0], event, nowReady: nowReadyAfter(flags, positional[0]) };
}

// C67-T27: the slices that are ready now AND wait on the finished slice -- the ones its finish released.
function nowReadyAfter(flags, finishedId) {
  const loaded = loadRaw(resolve(flags.queue));
  if (loaded.status !== "valid") throw invalidQueue(loaded);
  const { status } = deriveStatus(flags, loaded);
  const summaries = new Map(status.slices.map((entry) => [entry.id, entry]));
  const stored = new Map(loaded.raw.slices.map((entry) => [entry.id, entry]));
  const effective = new Map(loaded.queue.slices.map((entry) => [entry.id, entry]));
  const rows = status.ready.filter((id) => effective.get(id)?.dependsOn?.includes(finishedId))
    .map((id) => ({ ...summaries.get(id), writeScope: stored.get(id).writeScope, protected: summaries.get(id).protected === true, briefingRef: summaries.get(id).briefingRef ?? null }));
  return rows.length === 0 ? [] : planWave(rows, {}).wave;
}

const MINUTE_MS = 60_000;
function summariseLedger(events, now) {
  const counts = Object.fromEntries(["launch", "finish", "stop-eval", "block", "declined", "pause", "defied"].map((type) => [type, 0]));
  for (const event of events) counts[event.type] += 1;
  const evals = events.filter((event) => event.type === "stop-eval");
  let idleSlotMs = 0;
  let readyMs = 0;
  let ratioMs = 0;
  for (let index = 0; index < evals.length - 1; index += 1) {
    const current = evals[index];
    const span = Math.max(0, Date.parse(evals[index + 1].at) - Date.parse(current.at));
    if (current.ready > 0) {
      idleSlotMs += Math.max(0, current.target - current.live) * span;
      if (current.target > 0) {
        readyMs += span;
        ratioMs += (current.live / current.target) * span;
      }
    }
  }
  const pauseMinutes = { po: 0, elephant: 0 };
  for (const event of events) if (event.type === "pause") pauseMinutes[event.by] += Math.max(0, Math.min(Date.parse(event.untilAt), Math.max(now, Date.parse(event.at))) - Date.parse(event.at)) / MINUTE_MS;
  return {
    events: counts,
    slotIdleMinutesWithReady: Math.round(idleSlotMs / MINUTE_MS),
    meanLiveOverTargetWhileReady: readyMs === 0 ? null : Math.round((ratioMs / readyMs) * 1000) / 1000,
    blocks: counts.block,
    defied: counts.defied,
    declaredDefers: events.filter((event) => event.type === "declined").length,
    pauseMinutes: { po: Math.round(pauseMinutes.po), elephant: Math.round(pauseMinutes.elephant) },
    slicesLaunched: new Set(events.filter((event) => event.type === "launch").map((event) => event.sliceId)).size,
  };
}

function verbReport({ flags }) {
  const loaded = loadRaw(resolve(flags.queue));
  if (loaded.status !== "valid") throw invalidQueue(loaded);
  const { status, target, now, registryFault } = deriveStatus(flags, loaded);
  let ledgerEvents = [];
  const ledger = target === null ? null : ledgerCall(() => {
    const read = readEvents(target.commonDir, target.runner, target.sessionId);
    ledgerEvents = read.events;
    return { skippedLines: read.skipped, ...summariseLedger(read.events, now) };
  });
  // D75: how many slices ended for which reason; a slice cancelled before classes existed is counted `unclassified`.
  const cancelClasses = Object.fromEntries([...CANCEL_CLASSES, UNCLASSIFIED_CANCEL].map((name) => [name, loaded.queue.slices.filter((entry) => entry.state === "cancelled" && entry.cancelClass === name).length]));
  // C75 AF V13: the status line's slices done/open and rough remaining time (`estimate`); a pure read of the status and the events above, no new state, null estimate on any fault.
  let progress;
  try { progress = sliceProgress({ slices: status.slices, counts: status.counts, events: ledgerEvents }); } catch { progress = { done: status.counts.done, open: null, finishedWithDuration: 0, estimate: null }; }
  return { queue: { feature: loaded.queue.feature, size: loaded.queue.slices.length, counts: status.counts, progress, ready: status.ready.length, cancelClasses, ...deliveryReadback(status, registryFault), ...sourceReadback(loaded) }, ledger };
}

/** C72 W3-R1: the last `log` entry of a dispatch record (phase, tool-use count, optional note), or null when there is no record or no entry. */
function lastRecordLog(evidenceDir, id) {
  try {
    const path = join(evidenceDir, `dispatch-record-${id}.json`);
    const info = statSync(path);
    if (!info.isFile() || info.size > MAX_RECORD_BYTES) return null;
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    const last = parsed?.taskId === id && Array.isArray(parsed.log) ? parsed.log.at(-1) : null;
    if (last === null || typeof last !== "object" || typeof last.phase !== "string") return null;
    return { phase: last.phase.slice(0, 80), toolUseCount: Number.isFinite(last.toolUseCount) ? last.toolUseCount : null, ...(typeof last.note === "string" ? { note: last.note.slice(0, 200) } : {}) };
  } catch { return null; }
}

/** C72 W3-R1 (C26/C42): read-only. Per running dispatch the launch and last activity the ledger records, the last log entry of its dispatch record,
 * and the checkpoint of each active native item the registry records. It reads only what those already hold and writes nothing. */
function verbProgress({ flags }) {
  const loaded = loadRaw(resolve(flags.queue));
  if (loaded.status !== "valid") throw invalidQueue(loaded);
  const now = nowMs(flags);
  const sliceIds = loaded.raw.slices.map((item) => item?.id).filter((id) => typeof id === "string");
  const evidenceDir = resolve(flags["evidence-dir"] ?? "evidence");
  const target = ledgerTarget(flags, { required: false, verb: "progress" });
  const stale = staleMinutes(flags);
  const live = target === null ? [] : ledgerCall(() => liveSlices({ ...target, evidenceDir, sliceIds, now, ...(stale === undefined ? {} : { staleAfterMinutes: stale }) }));
  // C72 W4-RT3: the readback never takes the registry lock (a sibling's lost lock race must not stall it); a read that races a write is a typed note.
  const registry = progressRegistry(inspectNativeGoldfishItemDelivery({ root: queueRoot(), lockFree: true }));
  return {
    running: live.map(({ sliceId, agentType, sources, launchedAt, lastActivityAt, silentMinutes, stale: isStale }) => ({ sliceId, agentType, sources, launchedAt, lastActivityAt, silentMinutes, stale: isStale, lastLog: lastRecordLog(evidenceDir, sliceId) })),
    registry,
  };
}

/** C72 W4-RT3: the `registry` part of the progress readback from a lock-free item delivery observation; a read that raced a write keeps its typed note (fail-open). */
export function progressRegistry(delivery) {
  if (delivery?.status === "observed") return { status: "observed", active: delivery.items.filter((item) => item.phase === "active").map(({ itemId, dispatchId, phase, checkpoint }) => ({ itemId, dispatchId, phase, checkpoint })) };
  return { status: String(delivery?.status ?? "refused"), code: delivery?.code ?? null, ...(typeof delivery?.note === "string" ? { note: delivery.note } : {}) };
}

/** C72 W3-R1 (B16): the native item delivery of a slice, found by its dispatch id and then by its item id; null when there is none. */
export function findDeliveryItem(items, id) {
  const list = Array.isArray(items) ? items : [];
  return list.find((item) => item?.dispatchId === id) ?? list.find((item) => item?.itemId === id) ?? null;
}

/** C72 W3-R1 (B16): re-runs the native Goldfish item qualification for one slice (the verb the integration fault names). The item's reservation is retained. */
function verbRequalify({ positional }) {
  const [id] = positional;
  const delivery = inspectNativeGoldfishItemDelivery({ root: queueRoot() });
  if (delivery.status !== "observed") {
    throw new CliError(delivery.code ?? "SQ-ITEM-OWNER-READBACK-UNAVAILABLE", EXIT.INVALID, "the native item registry cannot be read here, so no item can be requalified", { repair: "run from the repository root of the governed course, in the session that owns the registry" });
  }
  const item = findDeliveryItem(delivery.items, id);
  if (item === null) throw new CliError("SQ-NOT-FOUND", EXIT.NOT_FOUND, `no native item delivery is recorded for ${id.slice(0, 80)}`);
  const result = requalifyNativeGoldfishItemDelivery({ root: queueRoot(), pendingSha256: item.pendingSha256 });
  if (result.status === "requalified" || result.status === "unchanged") return { sliceId: id, requalification: result };
  throw new CliError(result.code ?? "NGHS-ITEM-REQUALIFICATION-UNAVAILABLE", EXIT.INVALID, String(result.reason ?? result.status).slice(0, 240), { requalification: result, ...(typeof result.repair === "string" ? { repair: result.repair } : {}) });
}

/**
 * C75 N1 (T-D1): records the PO's chat approval of one serial depth for one plan digest (the command every serial-depth refusal names). It writes nothing but the one record in the private
 * approval store, labelled chat-attributed-unattested; `--po-confirmed-in-chat` states that the PO confirmed this chain and depth in chat, and without it, a name or a valid subject nothing is written.
 */
function verbApproveSerialDepth({ flags }) {
  if (flags["po-confirmed-in-chat"] !== true) throw new CliError("SQ-SERIAL-DEPTH-APPROVAL-UNCONFIRMED", EXIT.USAGE, "approve-serial-depth records the PO's own chat approval; --po-confirmed-in-chat was not given, so nothing was written", { repair: "put the chain and its depth to the PO in chat first; run this command only after the PO confirmed there" });
  if (typeof flags["plan-sha256"] !== "string" || typeof flags.depth !== "string") throw usage("approve-serial-depth: --plan-sha256 <digest> and --depth <n> are required (copy the command the refusal printed)");
  const result = recordSerialDepthApproval({ root: queueRoot(), planSha256: flags["plan-sha256"], depth: /^\d{1,2}$/u.test(flags.depth) ? Number(flags.depth) : Number.NaN, by: flags.by });
  if (!result.ok) throw new CliError(result.code, EXIT.INVALID, result.reason, { repair: result.repair });
  const { approval } = result;
  return { approved: true, kind: approval.kind, mode: approval.mode, approvedBy: approval.approvedBy, approvedAt: approval.approvedAt, planSha256: approval.planSha256, depth: approval.depth, forCommit: approval.forCommit,
    next: "repeat the command that was refused; the approval covers exactly this plan and this depth, and a changed plan or a greater depth needs a new one" };
}

const HANDLERS = { "approve-serial-depth": verbApproveSerialDepth, validate: verbValidate, import: verbImport, next: verbNext, wave: verbWave, "wave-check": verbWaveCheck, add: verbAdd, defer: verbDefer, hold: verbHold, depend: verbDepend, cancel: verbCancel, pause: verbPause, reap: verbReap, finish: verbFinish, report: verbReport, progress: verbProgress, requalify: verbRequalify };

/** Runs the CLI; returns `{ exit, output }` (never throws, never writes). */
export function runCli(argv) {
  let verb = Object.hasOwn(VERBS, argv?.[0]) ? argv[0] : null;
  try {
    const parsed = parseArguments(argv);
    verb = parsed.verb;
    return { exit: EXIT.OK, output: { schema: CLI_SCHEMA, verb, ok: true, ...HANDLERS[verb](parsed) } };
  } catch (error) {
    // D52 (2): a session-authority refusal names its typed code and the general repair, never only SQ-IO.
    const authority = typeof error?.code === "string" && error.code.startsWith("SDC-");
    const repair = authority && !(error instanceof CliError && error.extra?.repair) ? { repair: `${sessionAuthorityRepairCommand(queueRoot())} names the cause and the command that clears it. When no Goldfish runs (an agent step, no human needed): node ${fileURLToPath(new URL("./routine-repair.mjs", import.meta.url))} run heal --no-goldfish-running --root ${queueRoot()} --reason "<why>" (the registry is retained aside, nothing is deleted)` } : {};
    if (error instanceof CliError) return { exit: error.exit, output: { schema: CLI_SCHEMA, verb, ok: false, code: error.code, message: error.message, ...error.extra, ...repair } };
    if (authority) return { exit: EXIT.INVALID, output: { schema: CLI_SCHEMA, verb, ok: false, code: error.code, message: String(error.reason ?? error.message).slice(0, 240), ...repair } };
    return { exit: EXIT.IO, output: { schema: CLI_SCHEMA, verb, ok: false, code: "SQ-IO", message: `unexpected failure (${error?.code ?? error?.name ?? "error"})` } };
  }
}

/** D52 (1): the agent session's own shell carries its Claude session id. It enters the same hook-observed
 * owner the session's hooks enter (the same descriptor, so the same association), so a governed queue write
 * from a running session needs no new session start. A terminal without that id stays unbound. */
export function enterSessionOwnerFromEnvironment(env = process.env, root = process.cwd()) {
  const identity = resolveModelRoleHostSessionIdentity({ runner: "claude", env });
  return identity.ok ? enterClaudeHookSessionOwner({ root, input: { session_id: identity.sessionId } }) : false;
}

const SLICE_QUEUE_HELP = `Usage: slice-queue.mjs <verb> [<id> [<dep>]] [--queue <path>] [--root <dir>] [flags]
       slice-queue.mjs --help | -h

Verbs: validate | import | next | wave | wave-check | add | defer | hold | depend | cancel | pause | reap | finish | report | progress | requalify | approve-serial-depth
  approve-serial-depth --plan-sha256 <digest> --depth <n> --po-confirmed-in-chat [--by "<the PO's name>"]   Backward-compatible attribution recorder (no longer required; serial depth above 3 is advisory only).
  progress [--session <id>]            Read-only: each running dispatch's launch, last activity and last dispatch-record log entry, and each active native item's checkpoint.
  requalify <id>                       Re-run the native Goldfish item qualification for a slice whose integration is refused for a missing or failed check record.
  wave [--limit N] [--session <id>]    Print the read-only parallel wave of ready slices (pipeline.slice-queue-wave.v1).
  wave-check [--limit N] [--session <id>]  Read-only pre-spawn gate: validates phase=implementation, materialized architecture, and disjoint scopes (exits 3 on blocker).
  add ... [--max-serial-depth <n>]     Advisory only; emits a non-blocking SQ-SERIAL-DEPTH warning when serial depth exceeds the threshold (default 3; --max-serial-depth <1..16> sets the threshold), never blocks or requires PO approval.
  defer <id> --reason "<why>"          Record a serial deviation for a ready slice.
  cancel <id> --reason "<why>" --class <budget|wrong-premise|review-defect|integrated-elsewhere|superseded> [--started]
`;

if (isDirectInvocation(import.meta.url)) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.length === 1 && (cliArgs[0] === "--help" || cliArgs[0] === "-h")) {
    process.stdout.write(SLICE_QUEUE_HELP);
    process.exitCode = 0;
  } else {
    const rootFlag = process.argv.findIndex((token) => token === "--root" || token.startsWith("--root="));
    const rootValue = rootFlag === -1 ? undefined : (process.argv[rootFlag].split("=")[1] ?? process.argv[rootFlag + 1]);
    enterSessionOwnerFromEnvironment(process.env, rootValue !== undefined && !rootValue.startsWith("--") ? resolve(rootValue) : process.cwd());
    const { exit, output } = runCli(cliArgs);
    process.stdout.write(`${JSON.stringify(output)}\n`);
    process.exitCode = exit;
  }
}
