#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
//
// session-authority-repair.mjs <inspect|inspect-aside|heal|move-aside|retire-orphan|release-lock|wait|take-over> --root <root> [--aside <retained directory name>] [--no-goldfish-running | --no-pipeline-running | --no-other-session-running] [--from <session>] [--reason "<why>"] [--class <budget|wrong-premise|review-defect|integrated-elsewhere|superseded>] [--timeout <seconds>]
//
// D52 (2), PF-55: the general repair every SDC-AUTHORITY-* refusal names. None of the verbs needs a bound
// session, so each runs from the agent's shell and from the PO's terminal alike.
//
//   inspect     Read-only. Per registry producer: whether its live namespace drifted from its stored
//               baseline, whether its records read at all, and how many bound members are in flight. Per
//               native item reservation: its slice, queue state and whether it still blocks. Ends with the
//               exact next command for every finding (`next`), or none when nothing blocks.
//               Also reports the scratch binding of the session it runs in (D54): the session id is
//               PIPELINE_SCRATCH_SESSION_ID, else the session's own CLAUDE_CODE_SESSION_ID; a terminal has none.
//   inspect-aside  C19J-W243, read-only: lists every file of one retained directory under session-authority-abandoned with size, mtime, parsed
//               schema and whether that aside's own catalogue indexes it (the files marked `indexed: false` are what the live registry
//               refuses as unknown-registry-entry). Writes nothing.
//   heal        Binds or re-anchors that scratch binding (D54), then enters the registry boundary once. That
//               heals every drifted producer with no armed or running bound member and migrates a catalogue
//               another plugin version wrote (D51 (1), PF-52), then inspects again.
//   move-aside  Last resort, when a producer's records no longer read or a namespace changed under an in-flight
//               member whose Goldfish no longer runs: the whole registry moves to session-authority-abandoned
//               (retained, never deleted) and the next governed dispatch initializes it fresh (D44). Requires
//               --no-goldfish-running (the caller asserts that no Goldfish or other authority operation runs)
//               and --reason. C33-T22: it refuses (SAR-BINDING-HELD) before it moves while the State still holds a session-cleanup
//               binding, because the rebuilt registry would register that binding as an unbound armed member no operation owns;
//               release the binding first (routine-repair.mjs run heal).
//   retire-orphan C33-T22 (AC-108): the repair for a registry that already holds such an unbound armed onboarding-continuity member
//               while the State holds no binding (every owner-route call then fails with SDC-AUTHORITY-UNAVAILABLE, continuity live
//               operation unavailable or ambiguous). It moves the registry aside once more, now without the binding, rebuilds it and names
//               the retired members; the old records stay retained. Same assertion and --reason as move-aside; nothing to retire changes
//               nothing (nothing-to-retire). `inspect` names it only for that state.
//   release-lock FB3-PF-55: retires a registry lock whose owner cannot be confirmed alive (a lock left by an
//               older version records none), on the caller's word (--no-pipeline-running) and with --reason.
//               It never takes the lock itself, refuses a live owner, and retains the lock aside. A lock whose
//               owner is provably gone needs no command: the next boundary entry retires it.
//   wait        FB3-PF-56: waits up to --timeout seconds (1-600, default 60) until the lock is free or its owner
//               is gone, so a loop waits instead of retrying blind.
//   take-over   Q13 (a), D57: frees every item operation the named session --from started and did not settle, so
//               this session can dispatch those slices again. Whether that session still lives cannot be observed,
//               so this rests on the caller's word (--no-other-session-running), --reason and --class (D75: why
//               the slices end, one class for all of them; the same vocabulary as slice-queue.mjs cancel). Each such slice is
//               cancelled through the ordinary started cancel (its reservation stops blocking, nothing of it is
//               delivered), and the decision is retained under session-authority-abandoned like move-aside. It
//               rewrites no other session's binding and does not transfer the continuity cleanup slot, which
//               keeps its own typed recovery (session-cleanup.mjs plan-recovery).
//   retire-settled-members  C67-TN2 (toil T37): retires exactly the armed or running native-goldfish members whose dispatch is settled (its item reservation
//               integrated, integrated by commit or cancelled, read from the pending states and the queue; a dispatch record judged alive vetoes). Under the
//               registry lock the member is released (its prior record retained in a `-settled-members` aside) after its pending state moved to a retained
//               `-settled-pending` aside; a member the producer still refuses gets its pending state back. Every other member is untouched. Needs --reason.
//               C67-TN1B: `--dispatch-id <id>` limits it to the members of that one dispatch (its reservation rows name them by binding digest); the terminal routes
//               (slice-queue cancel --started, take-over, goldfish-host-commit-recover apply) run exactly that right after they settled the reservation.
//
// Prints one JSON result. Exit 0: inspected | healed | moved-aside | nothing-to-retire | taken-over | nothing-to-take-over | members-retired. Exit 2: refused (typed SAR-* code).
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { moveStopFailuresAside, planSettledMembers, proveNothingInFlight, retireDispatchMember } from "../lib/routine-repair.mjs";
import { planSettledPending } from "../lib/settled-pending-plan.mjs";
import { finishLostNativeAuthorityReleases } from "../lib/native-goldfish-host-finalizer.mjs";
import { readDispatchRecordLiveness } from "../lib/dispatch-record-liveness.mjs";
import { inspectSessionCleanupManifestLocks, inspectSignedDescriptorCustodyRepository, retireDeadSessionCleanupManifestLocks } from "../lib/worktree-lifecycle.mjs";
import { createSessionAuthorityParticipantPorts } from "../lib/session-authority-observers.mjs";
import { retireAbandonedChatGateCeremonies } from "../lib/chat-gate-ceremony.mjs";
import { healSessionAuthorityDrift, initializeSessionAuthorityRegistry, inspectSessionAuthorityLock, inspectSessionAuthorityRegistryRead, moveSessionAuthorityRegistryAside, releaseSessionAuthorityLock, retireSettledSessionAuthorityMembers, withSessionAuthorityBoundary } from "../lib/session-authority-registry.mjs";
import { cancelUnstartedGovernedItemSlice, nativePendingBindingSha256, readOrchestratorCommitIntegratedCommits, readOrchestratorCommitIntegratedSlices, resolveGovernedItemQueue, retryWhileSessionAuthorityLockHeld } from "../lib/native-goldfish-host-state.mjs";
import { bindScratchDescriptor, inspectScratchBinding, resolveRunnerHostPid } from "../lib/session-cleanup-recovery.mjs";
import { CANCEL_CLASS_HELP, CANCEL_CLASSES, checkCancelClass } from "../lib/slice-queue.mjs";
import { observeSessionCleanupState } from "../lib/onboarding-continuity-session-cleanup.mjs";

const SCHEMA = "pipeline.session-authority-repair.v1";
const SELF = fileURLToPath(import.meta.url);
const SLICE_QUEUE = fileURLToPath(new URL("./slice-queue.mjs", import.meta.url));
const ROUTINE_REPAIR = fileURLToPath(new URL("./routine-repair.mjs", import.meta.url));
const SESSION_CLEANUP = fileURLToPath(new URL("./session-cleanup.mjs", import.meta.url));
const IN_FLIGHT = new Set(["armed", "running"]);
// D75: the class every cancel names, and one teaching line per class, read from the queue library's vocabulary.
const CLASS_ARGUMENT = `--class <${CANCEL_CLASSES.join("|")}>`;
const CLASS_TEACHING = `Pick the class that says why it ends: ${CANCEL_CLASSES.map((name) => `${name} = ${CANCEL_CLASS_HELP[name]}`).join("; ")}`;

const sorted = (value) => Array.isArray(value) ? value.map(sorted)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value;
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const short = (error) => String(error?.reason ?? error?.message ?? error).replace(/[\u0000-\u001f\u007f]+/gu, " ").slice(0, 240);

/** The repair command for a root, as every refusal names it. */
export function sessionAuthorityRepairCommand(root, verb = "inspect", { platform = process.platform } = {}) {
  return `node ${shellWord(SELF, platform)} ${verb} --root ${shellWord(root, platform)}`;
}

// C72 W1-I (B11): a path with a backslash, a space or a quote survives the runner's shell only inside single quotes (PowerShell doubles an inner quote, a POSIX shell closes and reopens
// it); a plain path stays byte-identical so every pinned command text is unchanged. `<` and `>` count as plain: no path holds them, and a `<root>` placeholder is printed as written.
const PLAIN_WORD = /^[A-Za-z0-9_@%+=:,./<>-]+$/u;
function shellWord(value, platform) {
  if (PLAIN_WORD.test(value)) return value;
  return platform === "win32" ? `'${value.replaceAll("'", "''")}'` : `'${value.replaceAll("'", "'\\''")}'`;
}

// Each verb's own assertion flag and value flags (FB3-PF-55: release-lock, wait).
const ASSERTION = { "move-aside": "no-goldfish-running", "retire-orphan": "no-goldfish-running", "release-lock": "no-pipeline-running", "take-over": "no-other-session-running" };
const VALUES = { inspect: ["root"], "inspect-aside": ["root", "aside"], heal: ["root"], "move-aside": ["root", "reason"], "retire-orphan": ["root", "reason"], "release-lock": ["root", "reason"], wait: ["root", "timeout"], "take-over": ["root", "from", "reason", "class"], "retire-settled-members": ["root", "reason", "dispatch-id"] };
const validReason = (reason) => typeof reason === "string" && reason.trim() !== "" && reason.length <= 500 && !/[\u0000-\u001f\u007f]/u.test(reason);
const validAside = (name) => typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(name) && !name.includes("..");
const validSession = (session) => typeof session === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(session);

// C72 W1-I (B15): a SAR-ARGS refusal names the arguments it still needs and, for an unknown one, the ones the verb accepts.
const acceptedArguments = (verb) => [...VALUES[verb].map((name) => `--${name}`), ...(ASSERTION[verb] ? [`--${ASSERTION[verb]}`] : [])].join(", ");
function withMissing(text, verb, flags) {
  const missing = [];
  if (!flags.root) missing.push("--root <root>");
  if (verb === "take-over" && !validSession(flags.from)) missing.push("--from <session id>");
  if (ASSERTION[verb] && flags[ASSERTION[verb]] !== true) missing.push(`--${ASSERTION[verb]}`);
  if (VALUES[verb].includes("reason") && !validReason(flags.reason)) missing.push('--reason "<one line>"');
  if (verb === "take-over" && flags.class === undefined) missing.push(CLASS_ARGUMENT);
  if (verb === "inspect-aside" && !validAside(flags.aside)) missing.push("--aside <name>");
  return missing.length ? `${text} (missing: ${missing.join(", ")})` : text;
}

function parse(argv) {
  const [verb, ...rest] = argv;
  if (!Object.hasOwn(VALUES, verb)) return { error: "usage: session-authority-repair.mjs <inspect|inspect-aside|heal|move-aside|retire-orphan|release-lock|wait|take-over|retire-settled-members> --root <root>" };
  const flags = {};
  for (let index = 0; index < rest.length; index += 1) {
    const name = rest[index]?.startsWith("--") ? rest[index].slice(2) : null;
    if (name !== null && name === ASSERTION[verb]) { if (flags[name]) return { error: `--${name} given twice` }; flags[name] = true; continue; }
    if (!VALUES[verb].includes(name)) return { error: `unknown argument ${String(rest[index]).slice(0, 40)}; ${verb} accepts: ${acceptedArguments(verb)}` };
    const value = rest[index + 1];
    if (typeof value !== "string" || value === "" || value.startsWith("--") || Object.hasOwn(flags, name)) return { error: `--${name} needs one value` };
    flags[name] = value; index += 1;
  }
  if (!flags.root) return { error: withMissing("--root <root> is required", verb, flags) };
  if (verb === "inspect-aside" && !validAside(flags.aside)) return { error: withMissing("inspect-aside needs --aside <the name of one retained directory under session-authority-abandoned> (a single name, no path separators); `inspect` and a move-aside print the names", verb, flags) };
  if (verb === "move-aside" && (flags["no-goldfish-running"] !== true || !validReason(flags.reason)))
    return { error: withMissing("move-aside needs --no-goldfish-running (you assert that no Goldfish or other authority operation runs) and --reason \"<one line>\"; move-aside does not clear a finalizer stop-failure record (heal clears it); the registry is retained aside and restarts fresh", verb, flags) };
  if (verb === "retire-orphan" && (flags["no-goldfish-running"] !== true || !validReason(flags.reason)))
    return { error: withMissing("retire-orphan needs --no-goldfish-running (you assert that no Goldfish or other authority operation runs: the whole registry moves aside once more, retained) and --reason \"<one line>\"", verb, flags) };
  if (verb === "retire-settled-members" && !validReason(flags.reason)) return { error: withMissing("retire-settled-members needs --reason \"<one line>\" (it retires only members whose dispatch is settled, read from state; nothing is deleted)", verb, flags) };
  if (verb === "retire-settled-members" && flags["dispatch-id"] !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u.test(flags["dispatch-id"])) return { error: "--dispatch-id needs one dispatch id (a safe token: letters, digits, . _ -)" };
  if (verb === "release-lock" && (flags["no-pipeline-running"] !== true || !validReason(flags.reason)))
    return { error: withMissing("release-lock needs --no-pipeline-running (you assert that no Pipeline process runs for this repository) and --reason \"<one line>\"", verb, flags) };
  if (verb === "take-over" && (flags["no-other-session-running"] !== true || !validSession(flags.from) || !validReason(flags.reason)))
    return { error: withMissing(`take-over needs --from <session id>, --no-other-session-running (you assert that the named session and its Goldfish no longer run), --reason "<one line>" and ${CLASS_ARGUMENT}`, verb, flags) };
  // D75: every cancel names why the slice ends; take-over cancels each slice it frees, so it carries one class for all of them.
  if (verb === "take-over") { const verdict = checkCancelClass(flags.class); if (!verdict.ok) return { error: `take-over needs ${CLASS_ARGUMENT}: ${verdict.reason}. ${verdict.repair}` }; }
  if (verb === "wait") {
    const timeout = flags.timeout === undefined ? 60 : Number(flags.timeout);
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 600) return { error: "--timeout needs whole seconds from 1 to 600" };
    flags.timeout = timeout;
  }
  return { verb, flags };
}

// D181b: a finalizer stop-failure record written before the diagnostic moved out of the native Goldfish namespace sits in the old
// directory and makes the native inventory refuse. Heal moves it aside (never deletes) unless its dispatch may still be in flight.
// The rule itself lives in lib/routine-repair.mjs (moveStopFailuresAside), shared with the routine-repair stop-failure-aside kind (D194).
function retireLegacyStopFailures(repository, asideDir) {
  const directory = join(repository.commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
  return moveStopFailuresAside({ sourceDir: directory, pendingDir: directory, asideDir });
}

function producerReport(repository) {
  const base = join(repository.commonDir, "agent-pipeline", "session-authority");
  if (!existsSync(join(base, "catalogue.json"))) return { status: "absent", producers: [] };
  const readRef = (ref) => JSON.parse(readFileSync(join(repository.commonDir, String(ref.path).replace(/^\.git\//u, "")), "utf8"));
  const producers = [];
  let ports;
  try { ports = createSessionAuthorityParticipantPorts({ repository }); }
  catch (error) { return { status: "unreadable", reason: short(error), producers: [] }; }
  for (const { producerId, port } of ports) {
    const file = join(base, "producers", `${producerId}.json`);
    if (!existsSync(file)) { producers.push({ producerId, status: "missing" }); continue; }
    let record, members, releases;
    try {
      record = JSON.parse(readFileSync(file, "utf8"));
      members = record.members.map((entry) => readRef(entry.memberRef));
      releases = members.filter((member) => member.releaseRef).map((member) => readRef(member.releaseRef));
    } catch (error) { producers.push({ producerId, status: "unreadable", reason: short(error) }); continue; }
    const inFlightMembers = members.filter((member) => member.association?.state === "bound" && IN_FLIGHT.has(member.phase));
    const inFlight = inFlightMembers.length;
    // C30J-J4: the in-flight members are named (id, phase, binding digest) so heal can derive "nothing in flight" per member; nothing is stored.
    const inFlightList = inFlightMembers.map((member) => ({ memberId: member.memberId, phase: member.phase, bindingSha256: member.bindingSha256 }));
    let live;
    try { live = port.reconcile({ producerRecord: Object.freeze(record), memberRecords: Object.freeze(members), releaseRecords: Object.freeze(releases) }); }
    catch (error) { producers.push({ producerId, status: "reconcile-refused", code: error?.code ?? null, reason: short(error), inFlight, inFlightMembers: inFlightList }); continue; }
    const byId = (rows) => new Map((rows ?? []).map((row) => [row.namespaceId, row]));
    const stored = byId(record.baseline), current = byId(live);
    const drifted = [...new Set([...stored.keys(), ...current.keys()])].filter((id) => !same(stored.get(id), current.get(id))).sort();
    producers.push({ producerId, status: drifted.length ? "drifted" : "ok", drifted, inFlight, inFlightMembers: inFlightList });
  }
  return { status: "present", producers };
}

function reservationReport(repository, root) {
  const dir = join(repository.commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).sort();
  const governed = resolveGovernedItemQueue({ root });
  const slices = governed.status === "required" ? governed.normalized.slices : [];
  const integrated = new Set(slices.length ? readOrchestratorCommitIntegratedSlices({ root: repository.primaryRoot, candidateCommit: repository.candidate.commit, slices }) : []);
  const commits = slices.length ? readOrchestratorCommitIntegratedCommits({ root: repository.primaryRoot, candidateCommit: repository.candidate.commit, slices }) : new Map();
  const rows = [];
  for (const name of names.filter((entry) => entry.startsWith("pending-"))) {
    let bytes, state;
    try { bytes = readFileSync(join(dir, name)); state = JSON.parse(bytes); } catch (error) { rows.push({ pending: name, status: "unreadable", reason: short(error) }); continue; }
    const sha = createHash("sha256").update(bytes).digest("hex");
    const sliceId = state?.delivery?.sliceId ?? null;
    const queueState = slices.find((row) => row.id === sliceId)?.state ?? null;
    const nativeIntegrated = names.includes(`authority-integration-${sha}.json`);
    const byCommit = sliceId !== null && integrated.has(sliceId);
    // C30J-J4: the registry binding digest of this pending state, so a member left armed maps to its reservation (derived on read, never stored).
    let bindingSha256 = null;
    try {
      const retained = names.includes(`authority-owner-${sha}.json`) ? JSON.parse(readFileSync(join(dir, `authority-owner-${sha}.json`), "utf8")) : null;
      bindingSha256 = nativePendingBindingSha256({ repository, state, retainedOwner: retained });
    } catch { bindingSha256 = null; }
    rows.push({ pending: name, bindingSha256, sliceId, itemId: state?.delivery?.itemId ?? null, dispatchId: state?.binding?.dispatchId ?? null, sessionId: typeof state?.sessionId === "string" ? state.sessionId : null, queueState,
      settled: nativeIntegrated ? "integrated" : byCommit ? "integrated-by-commit" : queueState === "cancelled" ? "cancelled" : null,
      commit: !nativeIntegrated && byCommit ? commits.get(sliceId) ?? null : null });
  }
  return rows;
}

const scratchSessionId = (env) => [env.PIPELINE_SCRATCH_SESSION_ID, env.CLAUDE_CODE_SESSION_ID]
  .find((value) => typeof value === "string" && value !== "") ?? null;
const SCRATCH_REPAIRABLE = new Set(["unbound", "dead-anchor", "directory-missing"]);

// D54: the same binding the bootstrap makes. Without scratch/ there is nothing to bind, and creating it could
// dirty a consumer tree whose .gitignore does not cover it, so both verbs skip, as the bootstrap does.
function scratchReport(root, scratch) {
  const sessionId = scratchSessionId(scratch.env);
  if (sessionId === null) return { status: "no-session-identity" };
  if (!existsSync(join(root, "scratch"))) return { status: "skipped-no-scratch-directory" };
  try { return inspectScratchBinding({ rootDir: root, sessionId, deps: scratch.deps }); }
  catch (error) { return { status: "unavailable", code: error?.code ?? null }; }
}

function bindScratch(root, scratch) {
  const sessionId = scratchSessionId(scratch.env);
  if (sessionId === null) return "no-session-identity";
  if (!existsSync(join(root, "scratch"))) return "skipped-no-scratch-directory";
  try { return bindScratchDescriptor({ rootDir: root, sessionId, deps: { pidFn: () => resolveRunnerHostPid(), ...scratch.deps } }).status; }
  catch (error) { return `unavailable:${error?.code ?? "unknown"}`; }
}

// `afterHeal`: heal just ran, so whatever it did not clear needs the next narrower command, not heal again.
/** FB3-PF-55: the registry lock, read without taking it, and the one repair that does not need it. */
function lockReport(repository) {
  try { return inspectSessionAuthorityLock({ repository }); }
  catch (error) { return { status: "unreadable", reason: short(error) }; }
}
/** P0 2026-10-26: session-cleanup manifest locks, read without taking them; a dead writer's lock is retired by heal. */
function cleanupLockReport(root) {
  try { return inspectSessionCleanupManifestLocks(root); }
  catch (error) { return [{ status: "unreadable", reason: short(error) }]; }
}
function lockStep(root, lock) {
  if (lock.status !== "held") return null;
  const who = lock.pid === null ? "an owner it does not record" : `pid ${lock.pid}`;
  if (lock.owner === "live") return { why: `the registry lock is held by a running Pipeline process (${who}, for ${lock.ageSeconds}s); wait for it to finish`, command: `${sessionAuthorityRepairCommand(root, "wait")} --timeout 120` };
  if (lock.owner === "dead") return { why: `the registry lock's owner (${who}) is gone; the next boundary entry retires it`, command: sessionAuthorityRepairCommand(root, "heal") };
  return { why: `the registry lock is held by ${who} for ${lock.ageSeconds}s and that owner cannot be confirmed alive or gone; release it once no Pipeline process runs for this repository`, command: `${sessionAuthorityRepairCommand(root, "release-lock")} --no-pipeline-running --reason "<why>"` };
}

// C19J-W243: the repository binding is a snapshot of HEAD; a host commit (the expected case during a wait or a long verb) moves it, and every read
// through the old binding refuses repository-binding-changed. A report binds afresh once; a binding that cannot be made keeps the given one.
function rebind(root, fallback) {
  try { return inspectSignedDescriptorCustodyRepository(root); }
  catch { return fallback; }
}

const ASIDE_ENTRY_BOUND = 4096;
const ASIDE_DEPTH_BOUND = 6;
const ASIDE_READ_BOUND = 1048576;
const REGISTRY_REF_PREFIX = ".git/agent-pipeline/session-authority/";
// Files the repair tools write at the top of an aside to say why it exists; they are not registry records.
const ASIDE_MARKERS = new Set(["repair.json", "migration.json", "heal.json", "prune.json", "retire.json", "take-over.json", "leftover.json"]);
const printable = (value) => String(value).replace(/[^\x20-\x7e]/gu, "?").slice(0, 100);

/**
 * C19J-W243: read-only listing of one retained aside (session-authority-abandoned/<name>). Per file: size, mtime, parsed schema and whether the
 * aside's own catalogue indexes it (catalogue -> producer records -> member, release and certificate refs, the way the closure walk indexes a live
 * registry). A file the aside's catalogue does not name is what the live registry refuses as unknown-registry-entry. Nothing is written or read
 * through the registry; an aside without a catalogue (a prune, a heal) reports `indexed: null`.
 */
function inspectAside(repository, name) {
  const dir = join(repository.commonDir, "agent-pipeline", "session-authority-abandoned", name);
  let stat;
  try { stat = lstatSync(dir); }
  catch (error) { return { status: "refused", code: "SAR-ASIDE", reason: `no retained aside named ${name}: ${short(error)}` }; }
  if (stat.isSymbolicLink() || !stat.isDirectory()) return { status: "refused", code: "SAR-ASIDE", reason: `${name} is not a retained directory` };
  const entries = [];
  let truncated = false;
  const walk = (current, prefix, depth) => {
    for (const entry of readdirSync(current).sort()) {
      const path = join(current, entry), relative = prefix ? `${prefix}/${entry}` : entry, info = lstatSync(path);
      if (info.isDirectory() && !info.isSymbolicLink()) { if (depth < ASIDE_DEPTH_BOUND) walk(path, relative, depth + 1); else truncated = true; continue; }
      if (entries.length >= ASIDE_ENTRY_BOUND) { truncated = true; return; }
      let schema = null;
      if (info.isFile() && info.size <= ASIDE_READ_BOUND) { try { const value = JSON.parse(readFileSync(path, "utf8")); if (typeof value?.schema === "string") schema = printable(value.schema); } catch { schema = null; } }
      entries.push({ path: relative, size: info.size, mtime: new Date(info.mtimeMs).toISOString(), schema, ...(info.isSymbolicLink() ? { symlink: true } : {}) });
    }
  };
  try { walk(dir, "", 0); }
  catch (error) { return { status: "refused", code: "SAR-ASIDE", reason: `the aside could not be listed: ${short(error)}` }; }
  const read = (relative) => { try { return JSON.parse(readFileSync(join(dir, relative), "utf8")); } catch { return null; } };
  const local = (ref) => {
    const path = typeof ref?.path === "string" && ref.path.startsWith(REGISTRY_REF_PREFIX) ? ref.path.slice(REGISTRY_REF_PREFIX.length) : null;
    return path !== null && !path.split("/").some((part) => part === "" || part === "." || part === "..") ? path : null;
  };
  const known = new Set();
  let catalogueState = "absent";
  if (entries.some((entry) => entry.path === "catalogue.json")) {
    const catalogue = read("catalogue.json");
    catalogueState = catalogue && typeof catalogue === "object" ? "present" : "unreadable";
    if (catalogueState === "present") {
      known.add("catalogue.json");
      for (const entry of Array.isArray(catalogue.producers) ? catalogue.producers : []) {
        const producerPath = local(entry?.producerRef);
        if (producerPath === null) continue;
        known.add(producerPath);
        const producer = read(producerPath);
        for (const member of Array.isArray(producer?.members) ? producer.members : []) {
          const memberPath = local(member?.memberRef);
          if (memberPath === null) continue;
          known.add(memberPath);
          const releasePath = local(read(memberPath)?.releaseRef);
          if (releasePath !== null) known.add(releasePath);
        }
        for (const certificate of Array.isArray(producer?.targetCertificates) ? producer.targetCertificates : []) { const certificatePath = local(certificate?.certificateRef); if (certificatePath !== null) known.add(certificatePath); }
      }
    }
  }
  const listed = entries.map((entry) => {
    if (!entry.path.includes("/") && ASIDE_MARKERS.has(entry.path)) return { ...entry, marker: true, indexed: null };
    return { ...entry, indexed: catalogueState === "present" ? known.has(entry.path) : null };
  });
  return { status: "aside-inspected", aside: name, catalogue: catalogueState, entries: listed, unindexed: listed.filter((entry) => entry.indexed === false).map((entry) => entry.path), ...(truncated ? { truncated: true } : {}) };
}

function inspect(repository, root, { afterHeal = false, scratch } = {}) {
  repository = rebind(root, repository);
  // The strict read is what every boundary operation performs; the per-producer report explains it.
  const lock = lockReport(repository);
  const cleanupLocks = cleanupLockReport(root);
  const registry = { ...producerReport(repository), read: inspectSessionAuthorityRegistryRead({ repository }) };
  const reservations = reservationReport(repository, root);
  const scratchBinding = scratchReport(root, scratch);
  const next = [];
  // A held lock comes first: every other repair needs the lock (FB3-PF-55).
  const held = lockStep(root, lock);
  if (held) next.push(held);
  const open = reservations.filter((row) => row.sliceId && row.settled === null);
  const cancelCommand = (sliceId) => `node ${SLICE_QUEUE} cancel ${sliceId} --started --reason "<why>" ${CLASS_ARGUMENT}`;
  for (const row of open) next.push({ why: `slice ${row.sliceId} still holds its item reservation; if it delivered, commit its work with the trailer "Dispatch: ${row.sliceId} (goldfish)"; if its Goldfish no longer runs, cancel it. ${CLASS_TEACHING}`, command: cancelCommand(row.sliceId) });
  // Q13 (a): every slice of a session other than this one is freed at once with take-over.
  const here = scratchSessionId(scratch?.env ?? {});
  for (const from of [...new Set(open.map((row) => row.sessionId).filter((id) => validSession(id) && id !== here))].sort())
    next.push({ why: `session ${from} started ${open.filter((row) => row.sessionId === from).map((row) => row.sliceId).join(", ")}; if that session and its Goldfish no longer run, free them all for this session. ${CLASS_TEACHING}`, command: `${sessionAuthorityRepairCommand(root, "take-over")} --from ${from} --no-other-session-running --reason "<why>" ${CLASS_ARGUMENT}` });
  const drifted = registry.producers.filter((row) => row.status === "drifted");
  const broken = registry.producers.filter((row) => ["unreadable", "reconcile-refused", "missing"].includes(row.status));
  // A catalogue another plugin version wrote is migrated on the next boundary entry (PF-52), which heal performs.
  const migrates = !afterHeal && registry.read.status === "refused" && registry.read.reason === "catalogue-source-closure";
  const healReasons = [
    ...(!afterHeal && drifted.some((row) => row.inFlight === 0) ? [`drifted with nothing in flight: ${drifted.filter((row) => row.inFlight === 0).map((row) => `${row.producerId} (${row.drifted.join(", ")})`).join("; ")}`] : []),
    ...(migrates ? ["the catalogue was written by another plugin version and is migrated on heal"] : []),
    ...(!afterHeal && SCRATCH_REPAIRABLE.has(scratchBinding.status) ? [`this session's scratch binding is ${scratchBinding.status}`] : []),
    ...(cleanupLocks.some((row) => row.owner === "dead") ? [`a session-cleanup lock whose writer is gone blocks custody for ${cleanupLocks.filter((row) => row.owner === "dead").map((row) => row.sessionId).join(", ")}`] : []),
  ];
  if (healReasons.length) next.push({ why: healReasons.join("; "), command: sessionAuthorityRepairCommand(root, "heal") });
  const stuck = [...drifted.filter((row) => afterHeal || row.inFlight > 0), ...broken];
  // A strict-read refusal that heal does not explain has no narrower repair.
  const healable = (reason) => !afterHeal && (reason === "catalogue-source-closure" || drifted.some((row) => row.inFlight === 0 && reason === `${row.producerId}:namespace-drift`));
  // A read refused only because the lock is held is explained by the lock step, not by move-aside.
  const unexplained = registry.read.status === "refused" && !healable(registry.read.reason) && !(held && registry.read.code === "SDC-LOCK-HELD");
  if (registry.status === "unreadable" || stuck.length || unexplained) next.push({ why: `${[...stuck.map((row) => `${row.producerId} ${row.status}${row.drifted?.length ? ` (${row.drifted.join(", ")})` : ""}${row.reason ? `: ${row.reason}` : ""}`), ...(unexplained ? [`the registry read refuses: ${registry.read.code} ${registry.read.reason}`] : [])].join("; ") || `the registry does not read: ${registry.reason}`}. Last resort once no Goldfish runs: move-aside does not clear a finalizer stop-failure record (heal clears it); the registry is retained aside and restarts fresh`, command: `${sessionAuthorityRepairCommand(root, "move-aside")} --no-goldfish-running --reason "<why>"` });
  // C33-T22: an unbound armed continuity member with no binding held is the dead end a move-aside made while a binding was held; named only then.
  const orphans = heldBinding(root) === null ? orphanedContinuityMembers(repository) : [];
  if (orphans.length) next.push({ why: `the registry holds ${orphans.length === 1 ? "an unbound armed onboarding-continuity member" : `${orphans.length} unbound armed onboarding-continuity members`} (${orphans.map((row) => `${printable(row.memberId)} ${row.phase}`).join(", ")}) that no operation owns and the State holds no binding for, so every owner-route call fails with SDC-AUTHORITY-UNAVAILABLE (continuity live operation unavailable or ambiguous); once no Goldfish runs, move the registry aside once more without it (retained, rebuilt)`, command: `${sessionAuthorityRepairCommand(root, "retire-orphan")} --no-goldfish-running --reason "<why>"` });
  // C30J-J4: only while a bound member is armed or running, the open dispatch records are judged (read-only) and the derived proof "nothing is in flight"
  // is printed next to them; heal consumes the same pure function. Nothing is stored; an unreadable judgement proves nothing.
  if (registry.producers.some((row) => Number(row.inFlight) > 0)) {
    let liveness;
    try { liveness = { records: readDispatchRecordLiveness(root).records.map((row) => ({ taskId: row.taskId, verdict: row.verdict, reason: row.reason })) }; }
    catch (error) { liveness = { status: "unavailable", reason: short(error) }; }
    return { lock, cleanupLocks, registry, reservations, scratchBinding, next, liveness, nothingInFlight: proveNothingInFlight({ registry, reservations, liveness }) };
  }
  return { lock, cleanupLocks, registry, reservations, scratchBinding, next };
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** FB3-PF-56: a bounded wait for the registry lock, so a goal loop waits instead of retrying blind. */
function waitForLock(repository, root, timeoutSeconds, { now = Date.now, pause = sleep } = {}) {
  const deadline = now() + timeoutSeconds * 1000;
  for (;;) {
    // C19J-W243: a host commit during the wait moves HEAD, which makes every read through the first binding refuse; each iteration binds afresh.
    repository = rebind(root, repository);
    const lock = lockReport(repository);
    if (lock.status === "absent") return { status: "lock-free" };
    if (lock.status === "held" && lock.owner === "dead") return { status: "lock-owner-gone", next: [lockStep(root, lock)] };
    if (now() >= deadline) return { status: "refused", code: "SAR-WAIT-TIMEOUT", reason: `the registry lock is still held after ${timeoutSeconds}s`, lock, next: [lockStep(root, lock)].filter(Boolean) };
    pause(Math.min(500, Math.max(1, deadline - now())));
  }
}

function lockRefusal(error, root) {
  const lock = error?.lock ?? null;
  const reason = lock ? `the registry lock is held (${lock.pid === null ? "owner not recorded" : `pid ${lock.pid}`}, ${lock.owner}, ${lock.ageSeconds}s)` : "another Pipeline operation holds the registry lock";
  return { status: "refused", code: "SAR-LOCK-HELD", reason, ...(lock ? { lock } : {}),
    repair: typeof error?.repair === "string" ? error.repair : `${sessionAuthorityRepairCommand(root, "wait")} --timeout 120` };
}

/** Q13 (a): cancels, on the caller's word, every unsettled item slice the named session started, and retains the decision. */
function takeOver(repository, root, from, reason, cancelClass) {
  const owned = reservationReport(repository, root).filter((row) => row.sessionId === from && row.sliceId && row.settled === null);
  const slices = [...new Set(owned.map((row) => row.sliceId))].sort();
  if (!slices.length) return { status: "nothing-to-take-over", from, reason: `no unsettled item operation of session ${from} is recorded` };
  const cancelled = [], refused = [], settled = [];
  for (const sliceId of slices) {
    const result = cancelUnstartedGovernedItemSlice({ root, sliceId, reason: `take-over from session ${from}: ${reason}`, started: true, cancelClass });
    const row = { sliceId, code: result.code, ...(result.reason ? { reason: result.reason } : {}), ...(result.status === "cancelled" ? { cancelClass: result.cancelClass } : {}) };
    (result.status === "cancelled" ? cancelled : refused).push(row);
    if (result.status === "cancelled" && result.settledDispatches?.length) settled.push({ row, dispatchIds: result.settledDispatches });
  }
  // C67-TN1E (toil T37): every cancel runs first, then each cancelled slice's settled native dispatches have their armed member retired (the TN2 settled-member retire in a fresh
  // process, THAT dispatch only), so no retire moves a pending state aside while a later cancel of this process still has to scan them. Best effort: the cancel stands whatever it answers.
  for (const { row, dispatchIds } of settled) {
    const outcomes = dispatchIds.map((dispatchId) => retireDispatchMember({ root, dispatchId, reason: `take-over from session ${from} cancelled ${row.sliceId}: ${reason}`.slice(0, 500) }));
    row.memberRetire = outcomes.find((outcome) => outcome.status !== "retired") ?? outcomes[0];
  }
  const dir = join(repository.commonDir, "agent-pipeline", "session-authority-abandoned", `${new Date().toISOString().replace(/[^0-9]/gu, "")}-${randomBytes(4).toString("hex")}-take-over`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "take-over.json"), `${JSON.stringify({ schema: "pipeline.session-authority-take-over.v1", from, reason, cancelClass, at: new Date().toISOString(), assertion: "no-other-session-running", cancelled, refused }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  return { status: refused.length ? "refused" : "taken-over", ...(refused.length ? { code: "SAR-TAKE-OVER-INCOMPLETE" } : {}), from, cancelled, refused,
    note: "the cancelled slices no longer hold their item reservations; queue new slices for those items from this session" };
}

// C67-TN2: the bound armed or running native-goldfish members, read like orphanedContinuityMembers reads (raw records, no producer scan): a scan remembers the
// pending states of this process, and the registry then refuses the namespace after the retirement moved one of them aside (native-authority-missing-pending).
function nativeInFlightMembers(repository) {
  try {
    const record = JSON.parse(readFileSync(join(repository.commonDir, "agent-pipeline", "session-authority", "producers", "native-goldfish.json"), "utf8"));
    return record.members.map((entry) => JSON.parse(readFileSync(join(repository.commonDir, String(entry.memberRef.path).replace(/^\.git\//u, "")), "utf8")))
      .filter((member) => member.association?.state === "bound" && IN_FLIGHT.has(member.phase)).map((member) => ({ memberId: member.memberId, phase: member.phase, bindingSha256: member.bindingSha256 }));
  } catch { return []; }
}

/**
 * C67-TN2 (toil T37): retires the armed or running members of settled dispatches. Settledness is read from state (planSettledMembers over the reservation rows,
 * which map a member by its binding digest); a dispatch record judged alive vetoes. The pending state of each such member moves to a retained `-settled-pending`
 * aside (the producer's own reconcile closes over the smaller namespace only without it), then the member is released under the registry lock; a member the
 * producer refuses to release gets its pending state back. Nothing is deleted.
 */
function retireSettledMembers(repository, root, reason, dispatchId = null) {
  const before = new Set(markers(repository));
  let liveness = null;
  try { liveness = readDispatchRecordLiveness(root).records; } catch { liveness = null; }
  const reservations = reservationReport(repository, root);
  // C67-TN1B: with --dispatch-id only the members of THAT dispatch are considered (selected by their binding digest through its reservation rows), before anything moves.
  const named = (member) => reservations.some((row) => row.bindingSha256 === member.bindingSha256 && (row.dispatchId === dispatchId || row.sliceId === dispatchId));
  const members = nativeInFlightMembers(repository).filter((member) => dispatchId === null || named(member));
  const plan = planSettledMembers({ members, reservations, liveness });
  // C72 W4-RT3: an empty answer for a NAMED dispatch says what was read (armed members, rows naming the dispatch, rows with no binding digest), so it is never silent.
  if (!plan.retire.length) {
    const named = dispatchId === null ? [] : reservations.filter((row) => row.dispatchId === dispatchId || row.sliceId === dispatchId);
    return { status: "nothing-to-retire", retired: [], keptMembers: plan.kept,
      ...(dispatchId !== null && members.length === 0 ? { note: `no armed or running native-goldfish member maps to ${dispatchId}: the registry lists ${nativeInFlightMembers(repository).length} armed or running member(s); ${named.length} reservation row(s) name it, ${named.filter((row) => row.bindingSha256 === null).length} of them without a binding digest` } : {}) };
  }
  const pendingDir = join(repository.commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
  const aside = join(repository.commonDir, "agent-pipeline", "session-authority-abandoned", `${new Date().toISOString().replace(/[^0-9]/gu, "")}-${randomBytes(4).toString("hex")}-settled-pending`);
  // The pending states move BEFORE the registry boundary is entered (as heal's retirement of settled pending states does): the boundary's own entry scans the namespace
  // and remembers what it finds, so a pending state moved after that scan makes the producer refuse the release (native-authority-missing-pending).
  const moved = new Map();
  const putBack = (name) => { for (const [from, to] of (moved.get(name) ?? []).reverse()) renameSync(to, from); moved.delete(name); };
  let outcome;
  try {
    const { retire: movable } = planSettledPending({ pendingDir, reservations: reservations.filter((row) => plan.retire.some((member) => member.pending === row.pending)) });
    for (const row of movable) {
      mkdirSync(aside, { recursive: true, mode: 0o700 });
      moved.set(row.name, []);
      for (const file of [row.name, ...row.siblings]) { renameSync(join(pendingDir, file), join(aside, file)); moved.get(row.name).push([join(pendingDir, file), join(aside, file)]); }
    }
    outcome = retryWhileSessionAuthorityLockHeld((entered) => withSessionAuthorityBoundary({ repository }, (boundary) => {
      entered.value = true;
      return retireSettledSessionAuthorityMembers({ boundary, producerId: "native-goldfish", reason, members: plan.retire.map((row) => ({ memberId: row.memberId, bindingSha256: row.bindingSha256, terminal: row.terminal })) });
    }));
    const done = new Set(outcome.retired.map((row) => row.memberId));
    for (const row of plan.retire) if (!done.has(row.memberId)) putBack(row.pending);
  } catch (error) { for (const name of [...moved.keys()]) putBack(name); throw error; }
  const released = new Set(outcome.retired.map((row) => row.memberId));
  return { status: released.size ? "members-retired" : "nothing-to-retire", retired: plan.retire.filter((row) => released.has(row.memberId)).map(({ memberId, phase, dispatchId, sliceId, settled, pending }) => ({ memberId, phase, dispatchId, sliceId, settled, pending })),
    keptMembers: [...plan.kept, ...outcome.kept], retained: markers(repository).filter((name) => !before.has(name)) };
}

// C33-T22 (AC-108): the session-cleanup binding the State holds (an orphan binding counts), or null when none is held or the State cannot be observed.
// `observe` is the one test seam (runSessionAuthorityRepair's bindingDeps).
function heldBinding(root, observe = observeSessionCleanupState) {
  try { const observed = observe(root); return observed?.orphanBinding?.sessionCleanup ?? observed?.sessionCleanup ?? null; }
  catch { return null; }
}

// C33-T22 (AC-108): a registry (re)initialized while the State held a session-cleanup binding registers that binding as an UNBOUND armed onboarding-continuity
// member (onboarding-continuity.mjs readBaseline, legacy operation). No operation of a later process matches it and no writer releases it once the binding is
// gone, so every owner-route call fails with SDC-AUTHORITY-UNAVAILABLE (continuity live operation unavailable or ambiguous). Read like producerReport reads:
// the raw records, nothing through the registry boundary; anything unreadable names nothing.
function orphanedContinuityMembers(repository) {
  const base = join(repository.commonDir, "agent-pipeline", "session-authority");
  try {
    const record = JSON.parse(readFileSync(join(base, "producers", "onboarding-continuity.json"), "utf8"));
    return record.members
      .map((entry) => JSON.parse(readFileSync(join(repository.commonDir, String(entry.memberRef.path).replace(/^\.git\//u, "")), "utf8")))
      .filter((member) => member.association?.state === "unbound" && member.phase !== "released")
      .map((member) => ({ memberId: member.memberId, phase: member.phase }));
  } catch { return []; }
}

function bindingHeldRefusal(root, binding, verb) {
  const who = printable(binding?.sessionId ?? "unknown");
  return { status: "refused", code: "SAR-BINDING-HELD",
    reason: `the State still holds a session-cleanup binding (session ${who}); ${verb} would rebuild the registry with that binding registered as an unbound armed member that no operation owns, and every later owner-route call would fail with SDC-AUTHORITY-UNAVAILABLE (continuity live operation unavailable or ambiguous). Nothing was moved. Release the binding first with the repair named here (it releases an owner-route binding whose recorded process is gone, member first and binding second); if it reports live, unverifiable or none, the binding belongs to another recovery: node ${SESSION_CLEANUP} plan-recovery --repo ${root}, run the action it names, then repeat ${verb}. The digest those steps need (the --expected-descriptor-sha256 value; this binding's: ${/^[a-f0-9]{64}$/u.test(String(binding?.descriptorSha256)) ? binding.descriptorSha256 : "not recorded"}) is printed by the read-only command: node ${SESSION_CLEANUP} plan-recovery --repo ${root} (the candidates it lists carry the descriptorSha256 and the exact command with it filled in)`,
    repair: `node ${ROUTINE_REPAIR} run heal --root ${root} --reason "<why the owner-route call was interrupted>"` };
}

function markers(repository) {
  const dir = join(repository.commonDir, "agent-pipeline", "session-authority-abandoned");
  return existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir).sort() : [];
}

const USAGE = `Usage:
  node <plugin-root>/scripts/session-authority-repair.mjs <verb> --root <root> [options]

Verbs:
  inspect                 Read-only inspection of registry drift, bindings, and slice locks
  inspect-aside           List retained files under session-authority-abandoned (--aside <name>)
  heal                    Bind/re-anchor scratch descriptor and heal safe registry drift
  move-aside              Retain registry aside for fresh initialization (--no-goldfish-running --reason "<why>")
  retire-orphan           Retire unbound armed continuity members (--no-goldfish-running --reason "<why>")
  release-lock            Retire stale registry lock (--no-pipeline-running --reason "<why>")
  wait                    Wait until registry lock is free or owner gone ([--timeout <1..600>])
  take-over               Cancel unfinished slices of a dead session (--from <session> --no-other-session-running --reason "<why>" --class <class>)
  retire-settled-members  Retire settled native-goldfish members (--reason "<why>" [--dispatch-id <id>])

Flags:
  --root <root>  --aside <name>  --from <session>  --reason "<why>"  --timeout <seconds>  --dispatch-id <id>
  --no-goldfish-running  --no-pipeline-running  --no-other-session-running
  --class <budget|wrong-premise|review-defect|integrated-elsewhere|superseded>`;

// `env` carries the session identity for the scratch binding; only the command line passes the process's own.
export function runSessionAuthorityRepair(argv, out = (text) => process.stdout.write(text), { env = {}, scratchDeps = {}, waitDeps = {}, releaseDeps = {}, bindingDeps = {} } = {}) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    out(`${USAGE}\n`);
    return 0;
  }
  const emit = (value, code) => { out(`${JSON.stringify({ schema: SCHEMA, ...value })}\n`); return code; };
  const scratch = { env, deps: scratchDeps };
  const parsed = parse(argv);
  if (parsed.error) return emit({ status: "refused", code: "SAR-ARGS", reason: parsed.error }, 2);
  let root, repository;
  try { root = realpathSync(resolve(parsed.flags.root)); if (!statSync(root).isDirectory()) throw new Error("not a directory"); repository = inspectSignedDescriptorCustodyRepository(root); }
  catch (error) { return emit({ status: "refused", code: "SAR-ROOT", reason: `--root is not a Pipeline repository: ${short(error)}` }, 2); }
  if (parsed.verb === "inspect") return emit({ status: "inspected", ...inspect(repository, root, { scratch }) }, 0);
  if (parsed.verb === "inspect-aside") { const listing = inspectAside(repository, parsed.flags.aside); return emit(listing, listing.status === "refused" ? 2 : 0); }
  if (parsed.verb === "wait") { const waited = waitForLock(repository, root, parsed.flags.timeout, waitDeps); return emit(waited, waited.status === "refused" ? 2 : 0); }
  if (parsed.verb === "release-lock") {
    // Never takes the lock it releases (FB3-PF-55); a live owner is refused with the wait command.
    try {
      const released = releaseSessionAuthorityLock({ repository, reason: parsed.flags.reason.trim(), ...releaseDeps });
      return emit({ ...released, ...inspect(repository, root, { scratch }) }, released.status === "retained" ? 2 : 0);
    } catch (error) {
      return emit(error?.code === "SDC-LOCK-HELD" ? lockRefusal(error, root) : { status: "refused", code: "SAR-UNAVAILABLE", reason: short(error) }, 2);
    }
  }
  if (parsed.verb === "take-over") {
    const before = new Set(markers(repository));
    let taken;
    try { taken = takeOver(repository, root, parsed.flags.from, parsed.flags.reason.trim(), parsed.flags.class); }
    catch (error) { return emit({ status: "refused", code: "SAR-UNAVAILABLE", reason: short(error) }, 2); }
    return emit({ ...taken, retained: markers(repository).filter((name) => !before.has(name)), ...inspect(repository, root, { scratch }) }, taken.status === "refused" ? 2 : 0);
  }
  if (parsed.verb === "retire-settled-members") {
    try { return emit(retireSettledMembers(repository, root, parsed.flags.reason.trim(), parsed.flags["dispatch-id"] ?? null), 0); }
    catch (error) { return emit(error?.code === "SDC-LOCK-HELD" ? lockRefusal(error, root) : { status: "refused", code: "SAR-UNAVAILABLE", reason: short(error) }, 2); }
  }
  // C33-T22: both verbs that move the registry aside look BEFORE they move. A held binding refuses (nothing moves); retire-orphan with no orphan changes nothing.
  let retiredOrphans = null;
  if (parsed.verb === "move-aside" || parsed.verb === "retire-orphan") {
    const binding = existsSync(join(repository.commonDir, "agent-pipeline", "session-authority", "catalogue.json")) ? heldBinding(root, bindingDeps.observe) : null;
    if (binding !== null) return emit(bindingHeldRefusal(root, binding, parsed.verb), 2);
    if (parsed.verb === "retire-orphan") {
      retiredOrphans = orphanedContinuityMembers(repository);
      if (!retiredOrphans.length) return emit({ status: "nothing-to-retire", reason: "the registry holds no unbound armed onboarding-continuity member (or there is no registry); nothing was moved", ...inspect(repository, root, { scratch }) }, 0);
    }
  }
  const before = new Set(markers(repository));
  // Independent of the registry, so a registry refusal below never leaves it unrepaired.
  const scratchBound = parsed.verb === "heal" ? bindScratch(root, scratch) : null;
  // C73 G7e (G12a follow-up): a stop that landed its host commit and lost its registry release is finished before heal judges drift (the same finisher as terminal prepare and launch admission; never throws).
  if (parsed.verb === "heal") finishLostNativeAuthorityReleases({ repository });
  let healed = null;
  // Outside the registry boundary: custody never reclaims these locks itself, and no boundary entry is needed to retire them.
  let retiredCleanupLocks = null;
  let stopFailures = null;
  if (parsed.verb === "heal") {
    try { retiredCleanupLocks = retireDeadSessionCleanupManifestLocks(root, { asideDir: join(repository.commonDir, "agent-pipeline", "session-authority-abandoned", `${new Date().toISOString().replace(/[^0-9]/gu, "")}-${randomBytes(4).toString("hex")}-session-cleanup-lock`) }); }
    catch (error) { return emit({ status: "refused", code: "SAR-UNAVAILABLE", reason: `a dead session-cleanup lock could not be retired: ${short(error)}`, ...(scratchBound === null ? {} : { scratchBound }) }, 2); }
    try { stopFailures = retireLegacyStopFailures(repository, join(repository.commonDir, "agent-pipeline", "session-authority-abandoned", `${new Date().toISOString().replace(/[^0-9]/gu, "")}-${randomBytes(4).toString("hex")}-stop-failure`)); }
    catch (error) { return emit({ status: "refused", code: "SAR-UNAVAILABLE", reason: `a legacy stop-failure record could not be retired: ${short(error)}`, ...(scratchBound === null ? {} : { scratchBound }) }, 2); }
  }
  const stopFields = { ...(stopFailures?.retired.length ? { retiredStopFailures: stopFailures.retired } : {}), ...(stopFailures?.kept.length ? { keptStopFailures: stopFailures.kept } : {}) };
  // C30I-S6: heal retires a PO ceremony that a process which has since ended left half-way (the registry's own owner judge; a live or unrecorded owner is
  // kept and named); move-aside rebuilds the catalogue it moved away while a Close lifecycle exists, because the one-shot close decides its owner-route
  // mode from that catalogue and would silently switch to the direct route without it; with no Close lifecycle the registry stays absent until the next
  // governed dispatch initializes it (D44), as before. `registryRebuilt` says what happened; the status is never silent.
  let ceremonies = null, registryRebuilt = null;
  const closeLifecycleExists = (() => { try { return readdirSync(join(repository.commonDir, "agent-pipeline", "publication-close")).length > 0; } catch { return false; } })();
  const hadCatalogue = (closeLifecycleExists || retiredOrphans !== null) && existsSync(join(repository.commonDir, "agent-pipeline", "session-authority", "catalogue.json"));
  try {
    if (parsed.verb === "heal") healed = retryWhileSessionAuthorityLockHeld((entered) => withSessionAuthorityBoundary({ repository }, (boundary) => {
      entered.value = true;
      try { ceremonies = retireAbandonedChatGateCeremonies({ repository, boundary }); }
      catch (error) { ceremonies = { retired: [], kept: [], refused: short(error) }; }
      return healSessionAuthorityDrift({ boundary });
    }));
    else {
      const moved = retryWhileSessionAuthorityLockHeld((entered) => moveSessionAuthorityRegistryAside({ repository, reason: parsed.flags.reason.trim(), onEntered: () => { entered.value = true; } }));
      if (hadCatalogue && moved?.status === "moved-aside") {
        const rebuilt = initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository }));
        registryRebuilt = { status: rebuilt.status, ...(rebuilt.status === "initialized" ? {} : { reason: rebuilt.reason ?? rebuilt.code ?? null, note: "the registry stays without a catalogue until the next governed dispatch initializes it fresh" }) };
      }
    }
  } catch (error) {
    const heal = typeof error?.repair === "string" ? { repair: error.repair } : parsed.verb === "heal" ? { repair: sessionAuthorityRepairCommand(root, "inspect") } : {};
    return emit({ ...(error?.code === "SDC-LOCK-HELD" ? lockRefusal(error, root) : { status: "refused", code: "SAR-UNAVAILABLE", reason: short(error), ...heal, ...stopFields }), ...(scratchBound === null ? {} : { scratchBound }) }, 2);
  }
  const retained = markers(repository).filter((name) => !before.has(name));
  // Critic F8: a registry that still does not read (a member in flight, or a heal that could not retain its marker)
  // is not reported healed; inspect names what holds it.
  if (healed?.status === "refused") return emit({ status: "refused", code: "SAR-HEAL-INCOMPLETE", reason: `the registry still does not read after heal: ${healed.reason}`, retained, ...stopFields,
    ...(scratchBound === null ? {} : { scratchBound }), ...inspect(repository, root, { scratch }) }, 2);
  return emit({ status: parsed.verb === "heal" ? "healed" : "moved-aside", retained, ...(retiredOrphans === null ? {} : { retiredOrphans }), ...(registryRebuilt === null ? {} : { registryRebuilt }), ...(ceremonies === null || (!ceremonies.retired.length && !ceremonies.kept.length && ceremonies.refused === undefined) ? {} : { chatGateCeremonies: ceremonies }), ...(retiredCleanupLocks === null ? {} : { retiredCleanupLocks }), ...stopFields, ...(scratchBound === null ? {} : { scratchBound }), ...inspect(repository, root, { afterHeal: parsed.verb === "heal", scratch }) }, 0);
}

if (isDirectInvocation(import.meta.url)) process.exitCode = runSessionAuthorityRepair(process.argv.slice(2), undefined, { env: process.env });
