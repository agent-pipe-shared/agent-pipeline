// SPDX-License-Identifier: SUL-1.0
//
// D194 / D197: the runner-neutral core of the routine-repair verb. ONE closed list of the repairs the Elephant runs without
// asking the human; each is retained aside (never deleted), recorded in a ledger line, and requires a reason. Everything else is
// refused RR-OUTSIDE-LIST with the original tool's own command, because the human decides it. Runner adapters only translate:
// none carries its own list. The CLI is scripts/routine-repair.mjs.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PENDING_NAME, planSettledPending, short } from "./settled-pending-plan.mjs";
import { finishLostNativeAuthorityReleases } from "./native-goldfish-host-finalizer.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";

export const ROUTINE_REPAIR_RECORD_SCHEMA = "pipeline.routine-repair-record.v1";
export const ROUTINE_REPAIR_LIST_SCHEMA = "pipeline.routine-repair-list.v1";
const SAR = fileURLToPath(new URL("../scripts/session-authority-repair.mjs", import.meta.url));
const SLICE_QUEUE = fileURLToPath(new URL("../scripts/slice-queue.mjs", import.meta.url));
const OWNER_ROUTE = fileURLToPath(new URL("../scripts/continuity-owner-route.mjs", import.meta.url));

/** The closed list (D194). Frozen; nothing registers into it at runtime. */
export const ROUTINE_REPAIRS = Object.freeze([
  Object.freeze({ kind: "heal", usage: "run heal [--no-goldfish-running] --root <root> --reason \"<why>\"", does: "with --no-goldfish-running (you assert that no Goldfish runs; PO 2026-11-06: an agent runs this on its own) a member left armed by a cut-off dispatch no longer defers the retirement for ever: heal moves the registry aside (retained, nothing deleted), retires the settled pending states and heals again (code healed-by-move-aside); without it heal defers and names this exact command. It first releases a session-cleanup binding that an owner-route CLI call (continuity-owner-route.mjs run, D231) left behind when it was killed between bind and release, only when the binding carries an owner-route invocation record and its process is proven dead; then session-authority-repair heal: re-anchors the scratch binding, heals drifted producers with nothing in flight, retires dead locks and stop-failure records aside; when its own retirement of settled pending states leaves the registry refusing with nothing open, unsettled or kept, it finishes with the retained-aside move-aside itself (code healed-by-move-aside)" }),
  Object.freeze({ kind: "slice-cancel", usage: "run slice-cancel <slice id> --class <budget|integrated-elsewhere> [--started] --root <root> --reason \"<why>\"", does: "slice-queue cancel, restricted to the classes budget and integrated-elsewhere", classes: Object.freeze(["budget", "integrated-elsewhere"]) }),
  Object.freeze({ kind: "stop-failure-aside", usage: "run stop-failure-aside --root <root> --reason \"<why>\"", does: "moves each finalizer stop-failure record aside under session-authority-abandoned, unless its dispatch has an unsettled pending state" }),
  Object.freeze({ kind: "move-aside", usage: "run move-aside --no-goldfish-running --root <root> --reason \"<why>\"", does: "session-authority-repair move-aside, only when inspect reports nothing but unknown-registry-entry or native-managed-unknown-native-entry, or only a member left armed (the case heal defers on); an open item reservation does not block it (move-aside does not touch reservations); D203: a producer that is reconcile-refused or drifted (with the registry read refusal naming it) is healed first, and moved aside only when it is still refused after that heal", findings: Object.freeze(["unknown-registry-entry", "native-managed-unknown-native-entry"]) }),
  Object.freeze({ kind: "settled-pending-aside", usage: "run settled-pending-aside --root <root> --reason \"<why>\"", does: "moves aside the pending states (with their authority-terminal and authority-integration siblings) of dispatches that session-authority-repair inspect reports settled (integrated, integrated-by-commit, cancelled), then the stop-failure records that no longer have an unsettled pending state; heal does the same before its delegate, except while a producer reports a bound member armed or running: it then defers the retirement and reports settledPending.deferred (count, reason); run heal again when nothing is armed" }),
  Object.freeze({ kind: "stale-record-aside", usage: "run stale-record-aside --no-goldfish-running --older-than-days <n, at least 7> --root <root> --reason \"<why>\"", does: "with --no-goldfish-running (you assert that no dispatch runs) moves each open dispatch record that has no owner claim, no governed queue row, no generated briefing under scratch/, no pending host-commit state, no reservation, no armed registry member, is not tracked by git (a committed record is kept with the reason tracked) and a last write older than n days into a retained -stale-dispatch-records aside (never deleted, never edited), so the running-scope check (DBG-RUNNING-SCOPE-UNKNOWN) sees only real dispatches again; reports movedRecords and keptRecords with the reason each was kept; a second run moves nothing" }),
]);
export const STALE_RECORD_MIN_DAYS = 7;
const KINDS = new Set(ROUTINE_REPAIRS.map((row) => row.kind));
const SLICE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const STOP_FAILURE_NAME = /^stop-failure-[a-f0-9]{32}\.json$/u;

export const validRoutineReason = (reason) => typeof reason === "string" && reason.trim() !== "" && reason.length <= 500 && !/[\u0000-\u001f\u007f]/u.test(reason);
const stamp = (now) => new Date(now()).toISOString().replace(/[^0-9]/gu, "");

/**
 * The stop-failure rule shared by `heal` (legacy directory) and `stop-failure-aside` (current diagnostics directory): a record moves
 * aside (never deleted) unless it is a symlink, is not a valid pipeline.native-goldfish-host-stop-failure.v1 record, or its dispatch
 * has an unsettled pending state (a pending file with no authority-terminal record for its digest, or one that cannot be read).
 * The pending state of both namespaces lives in `pendingDir` (run/native-goldfish-host-commit).
 */
export function moveStopFailuresAside({ sourceDir, pendingDir, asideDir }) {
  const retired = [], kept = [];
  if (!existsSync(sourceDir)) return { retired, kept };
  const candidates = readdirSync(sourceDir).filter((name) => STOP_FAILURE_NAME.test(name));
  if (!candidates.length) return { retired, kept };
  const pendingNames = existsSync(pendingDir) ? readdirSync(pendingDir) : [];
  const unsettled = new Set(); let pendingProblem = null;
  for (const name of pendingNames.filter((row) => /^pending-(claude|codex)-[a-f0-9]{64}\.json$/u.test(row))) {
    try {
      const bytes = readFileSync(join(pendingDir, name));
      const dispatchId = JSON.parse(bytes.toString("utf8"))?.binding?.dispatchId;
      if (typeof dispatchId !== "string") throw new Error("no binding.dispatchId");
      if (!pendingNames.includes(`authority-terminal-${createHash("sha256").update(bytes).digest("hex")}.json`)) unsettled.add(dispatchId);
    } catch (error) { pendingProblem = `pending state ${name} cannot be read (${short(error)}), so in-flight cannot be decided`; }
  }
  for (const name of candidates) {
    const path = join(sourceDir, name);
    let record;
    try {
      if (lstatSync(path).isSymbolicLink()) { kept.push({ name, reason: "a symlink is never moved" }); continue; }
      record = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) { kept.push({ name, reason: `unreadable or malformed: ${short(error)}` }); continue; }
    if (record === null || typeof record !== "object" || Array.isArray(record) || record.schema !== "pipeline.native-goldfish-host-stop-failure.v1" || typeof record.dispatchId !== "string") { kept.push({ name, reason: "not a native-goldfish-host-stop-failure.v1 record" }); continue; }
    if (pendingProblem !== null) { kept.push({ name, reason: pendingProblem }); continue; }
    if (unsettled.has(record.dispatchId)) { kept.push({ name, reason: `dispatch ${record.dispatchId} has an unsettled pending state` }); continue; }
    mkdirSync(asideDir, { recursive: true, mode: 0o700 });
    renameSync(path, join(asideDir, name));
    retired.push({ name, dispatchId: record.dispatchId, code: record.code ?? null, observedAt: record.observedAt ?? null });
  }
  return { retired, kept };
}

// PENDING_NAME, planSettledPending and short live in ./settled-pending-plan.mjs (candidate 33, kernel-closure S2).
const pendingDirOf = (commonDir) => join(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
const diagnosticsDirOf = (commonDir) => join(commonDir, "agent-pipeline", "run", "native-goldfish-host-diagnostics");

/**
 * Read-only: the authority records whose pendingSha256 names no pending file of the directory, and the Codex agent associations whose
 * pendingFile is gone, the exact conditions under which the host state reader refuses (native-authority-orphan-prefix,
 * native-authority-agent-unresolved). A record that cannot be read or carries no reference is kept, never guessed.
 */
export function planOrphanAuthority({ pendingDir }) {
  const retire = [], kept = [];
  let names = [];
  try { names = readdirSync(pendingDir); } catch { return { retire, kept }; }
  const pendingHashes = new Set();
  for (const name of names.filter((entry) => PENDING_NAME.test(entry))) {
    try { if (!lstatSync(join(pendingDir, name)).isSymbolicLink()) pendingHashes.add(createHash("sha256").update(readFileSync(join(pendingDir, name))).digest("hex")); }
    catch { return { retire: [], kept: [{ name, reason: "a pending file cannot be read, so no authority record is classified as orphaned" }] }; }
  }
  for (const name of names.filter((entry) => entry.startsWith("authority-")).sort()) {
    try {
      if (lstatSync(join(pendingDir, name)).isSymbolicLink()) { kept.push({ name, reason: "a symlink is never moved" }); continue; }
      const sha = JSON.parse(readFileSync(join(pendingDir, name), "utf8"))?.pendingSha256;
      if (typeof sha !== "string" || !/^[a-f0-9]{64}$/u.test(sha)) { kept.push({ name, reason: "no pendingSha256" }); continue; }
      if (!pendingHashes.has(sha)) retire.push({ name, pendingSha256: sha });
    } catch (error) { kept.push({ name, reason: `cannot be checked: ${short(error)}` }); }
  }
  // A Codex agent association names its pending file, and the reader refuses one whose file is gone (native-authority-agent-unresolved).
  // Live 2026-11-08: heal retired the pending file of an integrated worker, left this record, and no later dispatch could start.
  for (const name of names.filter((entry) => /^agent-codex-[a-f0-9]{64}\.json$/u.test(entry)).sort()) {
    try {
      if (lstatSync(join(pendingDir, name)).isSymbolicLink()) { kept.push({ name, reason: "a symlink is never moved" }); continue; }
      const association = JSON.parse(readFileSync(join(pendingDir, name), "utf8"));
      const pendingFile = association?.pendingFile;
      if (typeof pendingFile !== "string" || !PENDING_NAME.test(pendingFile)) { kept.push({ name, reason: "no pendingFile" }); continue; }
      if (!names.includes(pendingFile)) retire.push({ name, pendingFile });
    } catch (error) { kept.push({ name, reason: `cannot be checked: ${short(error)}` }); }
  }
  return { retire, kept };
}

/**
 * W7 (read-only, for dispatch-briefing build): how many pending states a settled-pending-aside run would retire, and the dispatch ids of
 * the current stop-failure records that would then leave (same rule as moveStopFailuresAside). null when inspect does not report.
 * `deps.spawn` (tests only).
 */
export function readSettledPendingPreview(root, deps = {}) {
  try {
    const resolved = resolve(root);
    const commonDir = commonDirOf(resolved);
    if (commonDir === null) return null;
    const run = (deps.spawn ?? defaultSpawn)(SAR, ["inspect", "--root", resolved], resolved);
    const inspect = run.status === 0 ? parseJson(run.stdout) : null;
    if (inspect === null) return null;
    return previewSettledPending(commonDir, inspect);
  } catch { return null; }
}

/** The read-only computation shared by the briefing preview and the deferral report of heal. */
function previewSettledPending(commonDir, inspect) {
  {
    const pendingDir = pendingDirOf(commonDir);
    const { retire } = planSettledPending({ pendingDir, reservations: inspect.reservations });
    const retiring = new Set(retire.flatMap((row) => [row.name]));
    const sourceDir = diagnosticsDirOf(commonDir);
    const records = existsSync(sourceDir) ? readdirSync(sourceDir).filter((name) => STOP_FAILURE_NAME.test(name)) : [];
    const leaving = new Set();
    if (records.length) {
      const names = existsSync(pendingDir) ? readdirSync(pendingDir) : [];
      const unsettled = new Set(); let problem = false;
      for (const name of names.filter((row) => PENDING_NAME.test(row) && !retiring.has(row))) {
        try {
          const bytes = readFileSync(join(pendingDir, name));
          const dispatchId = JSON.parse(bytes.toString("utf8"))?.binding?.dispatchId;
          if (typeof dispatchId !== "string") throw new Error("no binding.dispatchId");
          if (!names.includes(`authority-terminal-${createHash("sha256").update(bytes).digest("hex")}.json`)) unsettled.add(dispatchId);
        } catch { problem = true; }
      }
      if (!problem) {
        for (const name of records) {
          try {
            const path = join(sourceDir, name);
            if (lstatSync(path).isSymbolicLink()) continue;
            const record = JSON.parse(readFileSync(path, "utf8"));
            if (record?.schema === "pipeline.native-goldfish-host-stop-failure.v1" && typeof record.dispatchId === "string" && !unsettled.has(record.dispatchId)) leaving.add(record.dispatchId);
          } catch { /* an unreadable record is kept, so it does not leave */ }
        }
      }
    }
    // C67-TN2: the preview line of the two new steps (armed members of settled dispatches, owner-less records of settled reservations), counted from the same snapshot.
    const settledMemberCount = planSettledMembers({ members: nativeInFlightMembers(inspect), reservations: inspect.reservations, liveness: inspect.liveness }).retire.length;
    const ownerlessRecordCount = planOwnerlessRecords({ liveness: inspect.liveness, reservations: inspect.reservations }).retire.length;
    return { settledCount: retire.length, leavingDispatchIds: [...leaving].sort(), ...(settledMemberCount ? { settledMemberCount } : {}), ...(ownerlessRecordCount ? { ownerlessRecordCount } : {}) };
  }
}

const refuse = (code, reason, next) => ({ ok: false, status: "refused", code, reason, ...(next ? { next } : {}) });

/** The typed next step of an outside-list refusal: the human decides, with the original tool's own command. */
function humanStep(kind, args = {}) {
  const sar = (verb) => `node ${SAR} ${verb} --root <root>`;
  if (kind === "release-lock") return `${sar("release-lock")} --no-pipeline-running --reason "<why>"`;
  if (kind === "take-over") return `${sar("take-over")} --from <session> --no-other-session-running --reason "<why>" --class <class>`;
  if (kind === "slice-cancel" || kind === "cancel") return `node ${SLICE_QUEUE} cancel <slice id> --reason "<why>" --class <class>${args.started ? " --started" : ""}`;
  return `${sar("inspect")} (it names the exact repair command for each finding)`;
}
const outside = (what, kind, args) => refuse("RR-OUTSIDE-LIST", `${what} is not on the closed routine-repair list (${ROUTINE_REPAIRS.map((row) => row.kind).join(", ")})`, `this repair is decided by the human; the original tool's own command: ${humanStep(kind, args)}`);

/** Validates a request and returns the plan; mutates nothing. */
export function planRoutineRepair({ kind, reason, root, sliceId, cancelClass, started, noGoldfishRunning, olderThanDays } = {}) {
  if (typeof kind !== "string" || !KINDS.has(kind)) return outside(`repair kind ${JSON.stringify(String(kind).slice(0, 40))}`, kind);
  // C70-B: every missing or invalid argument of one call is collected in today's order; one problem keeps its own refusal, several carry the first code plus `missing`.
  const problems = [];
  const problem = (flag, expected, code, text) => problems.push({ flag, expected, code, text });
  if (!validRoutineReason(reason)) problem("--reason", "\"<one line, at most 500 characters>\"", "RR-REASON-REQUIRED", "a routine repair is recorded with its reason: pass --reason \"<one line, at most 500 characters>\"");
  if (typeof root !== "string" || root === "") problem("--root", "<root>", "RR-ARGS", "--root <root> is required");
  if (kind === "slice-cancel" && (typeof sliceId !== "string" || !SLICE_ID.test(sliceId))) problem("<slice id>", "one slice id", "RR-ARGS", "slice-cancel needs one <slice id>");
  let days;
  if (kind === "stale-record-aside") {
    if (noGoldfishRunning !== true) problem("--no-goldfish-running", "no value (you assert that no dispatch runs)", "RR-NO-GOLDFISH-RUNNING", "stale-record-aside needs --no-goldfish-running (you assert that no dispatch runs)");
    days = typeof olderThanDays === "number" ? olderThanDays : /^[0-9]{1,5}$/u.test(String(olderThanDays)) ? Number(olderThanDays) : Number.NaN;
    if (!Number.isInteger(days) || days < STALE_RECORD_MIN_DAYS) problem("--older-than-days", `<n>, a whole number of at least ${STALE_RECORD_MIN_DAYS}`, "RR-OLDER-THAN-DAYS", `stale-record-aside needs --older-than-days <n>, a whole number of at least ${STALE_RECORD_MIN_DAYS}`);
  }
  if (problems.length === 1) return refuse(problems[0].code, problems[0].text);
  if (problems.length > 1) return { ...refuse(problems[0].code, `${problems.length} arguments are missing or invalid: ${problems.map((row) => `${row.flag} ${row.expected}`).join("; ")}`), missing: problems.map(({ flag, expected }) => ({ flag, expected })) };
  if (kind === "slice-cancel" && !ROUTINE_REPAIRS.find((row) => row.kind === kind).classes.includes(cancelClass)) return outside(`cancel class ${JSON.stringify(String(cancelClass).slice(0, 40))}`, kind, { started });
  return { ok: true, kind, reason: reason.trim(), root, ...(kind === "slice-cancel" ? { sliceId, cancelClass, started: started === true } : {}), ...(kind === "heal" && noGoldfishRunning === true ? { noGoldfishRunning: true } : {}), ...(kind === "stale-record-aside" ? { olderThanDays: days } : {}) };
}

/** Sorted finding names of one inspect result, each classified; used only by move-aside. */
export function classifyInspectFindings(inspect) {
  const rows = [];
  const text = (...parts) => parts.filter((part) => typeof part === "string" && part !== "").join(" ");
  const add = (source, haystack) => {
    const found = ROUTINE_REPAIRS.find((row) => row.kind === "move-aside").findings.find((name) => haystack.includes(name));
    rows.push({ source, finding: found ?? (haystack.slice(0, 120) || source), allowed: found !== undefined });
  };
  if (inspect?.lock?.status === "held") add("lock", text("registry-lock-held", inspect.lock.owner));
  for (const row of inspect?.reservations ?? []) if (row?.sliceId && row.settled === null) add("reservation", `open-item-reservation:${row.sliceId}`);
  // C67-TN2: an armed member whose dispatch is settled is a finding of its own, retired by heal's member step; it is no move-aside finding (see `execute`).
  for (const row of planSettledMembers({ members: nativeInFlightMembers(inspect), reservations: inspect?.reservations, liveness: inspect?.liveness }).retire) rows.push({ source: "settled-member", finding: `settled-armed-member:${row.memberId}`, allowed: false, settledMember: true });
  if (inspect?.registry?.status === "unreadable") add("registry", text("registry-unreadable", inspect.registry.reason));
  // D203 (live 2026-10-30): a producer that heal leaves `drifted` (namespace drift) is the same case as one left
  // reconcile-refused, and the registry read refusal it causes names that producer; both go heal first, then move aside.
  const healFirstProducers = new Set();
  for (const row of inspect?.registry?.producers ?? []) {
    if (row?.status === "ok") continue;
    add(`producer:${row?.producerId}`, text(row?.status, row?.code, row?.reason, ...(row?.drifted ?? [])));
    if (row?.status === "reconcile-refused" || row?.status === "drifted") {
      rows.at(-1).reconcileRefused = true;
      healFirstProducers.add(row.producerId);
    }
  }
  if (inspect?.registry?.read?.status === "refused") {
    add("registry-read", text(inspect.registry.read.code, inspect.registry.read.reason));
    const named = /^([a-z0-9-]+):/u.exec(String(inspect.registry.read.reason ?? ""))?.[1];
    // C30I-S6: a producer names its refusals by the module's short prefix (`chat:member-source-drift` for producer chat-gate), so the prefix
    // matches the producer id or its first segment; the exact-name match alone left that refusal outside the list (RR-OUTSIDE-LIST).
    if (named !== undefined && [...healFirstProducers].some((producerId) => producerId === named || producerId.startsWith(`${named}-`))) rows.at(-1).reconcileRefused = true;
  }
  return rows;
}

const SETTLED_RESERVATION = new Set(["integrated", "integrated-by-commit", "cancelled"]);
const nativeInFlightMembers = (inspect) => (inspect?.registry?.producers ?? []).filter((row) => row?.producerId === "native-goldfish").flatMap((row) => Array.isArray(row.inFlightMembers) ? row.inFlightMembers : []);
const livenessRecords = (liveness) => (Array.isArray(liveness) ? liveness : Array.isArray(liveness?.records) ? liveness.records : []);

/**
 * C67-TN2 (toil T37), pure: which armed or running native-goldfish members belong to a SETTLED dispatch. A member maps by its binding digest to exactly one
 * reservation row (the way `proveNothingInFlight` maps it); it is retired only when that reservation is integrated, integrated by commit or cancelled (the rule
 * of `planSettledPending`) and its dispatch record is not judged alive. Everything else is kept, with the reason. Reads the inspect rows only.
 * C72 W4-RT3: a reservation settled by a commit that is present (`integrated-by-commit` with its `commit` read from the history) is no longer in flight, so a record
 * judged alive no longer vetoes it (the record of a Goldfish whose host commit landed stays open, owned by a live session, until its own lost steps are completed).
 * The veto stays for every other settled kind: a native integration or a cancellation proves no commit, and a cancelled Goldfish may still run.
 */
export function planSettledMembers({ members, reservations, liveness } = {}) {
  const retire = [], kept = [];
  const rows = Array.isArray(reservations) ? reservations : [];
  const alive = new Set(livenessRecords(liveness).filter((row) => row?.verdict === "alive").map((row) => row.taskId));
  for (const member of Array.isArray(members) ? members : []) {
    const matching = rows.filter((row) => typeof row?.bindingSha256 === "string" && row.bindingSha256 === member?.bindingSha256);
    const row = matching.length === 1 ? matching[0] : null;
    const why = row === null ? "it maps to no single pending reservation" : row.status === "unreadable" ? "its reservation cannot be read" : !SETTLED_RESERVATION.has(row.settled) ? "its reservation is open" : alive.has(row.dispatchId) && !(row.settled === "integrated-by-commit" && /^[0-9a-f]{40}$/u.test(String(row.commit ?? ""))) ? "its dispatch record is judged alive" : null;
    if (why !== null) { kept.push({ memberId: member?.memberId ?? null, reason: why }); continue; }
    retire.push({ memberId: member.memberId, phase: member.phase, bindingSha256: member.bindingSha256, dispatchId: row.dispatchId ?? null, sliceId: row.sliceId ?? null, settled: row.settled, pending: row.pending, terminal: row.settled === "cancelled" ? "cancelled" : "completed" });
  }
  return { retire, kept };
}

/**
 * C67-TN1B (toil T37): the single-dispatch entry the terminal routes of a native Goldfish dispatch (cancel --started, take-over, the recovery commit) call right
 * after they settled its reservation: it runs the TN2 settled-member retire for THAT dispatch only (`retire-settled-members --dispatch-id`), in a fresh process
 * (this process's native authority owner remembers the pending states it scanned and would refuse the registry once one moved aside) and after the route's own
 * registry boundary closed. Best effort, never throws and never undoes the route: the result is `{status: retired | nothing-to-retire | kept | refused, reason?}`.
 * A repeat finds nothing armed and is `nothing-to-retire`. `spawn(script, args, cwd)` is the one test seam.
 */
export function retireDispatchMember({ root, dispatchId, reason, spawn = boundedSpawn } = {}) {
  try {
    if (typeof root !== "string" || typeof dispatchId !== "string" || !validRoutineReason(reason)) return { status: "refused", reason: "the member retire needs a root, a dispatch id and one line of reason" };
    const run = spawn(SAR, ["retire-settled-members", "--root", root, "--reason", reason.trim(), "--dispatch-id", dispatchId], root);
    const json = parseJson(run.stdout);
    const kept = Array.isArray(json?.keptMembers) ? json.keptMembers : [];
    if (json?.status === "members-retired") return { status: "retired", retired: (Array.isArray(json.retired) ? json.retired : []).map((row) => row.memberId) };
    // C72 W4-RT3: why no member was found (a count the retire read, never a guess) travels with the answer, so a silent empty answer can be told from a clean one.
    if (json?.status === "nothing-to-retire") return kept.length ? { status: "kept", reason: String(kept[0].reason).slice(0, 240) } : { status: "nothing-to-retire", ...(typeof json.note === "string" ? { note: json.note.slice(0, 300) } : {}) };
    // The registry-lock refusal carries its own repair (wait for the holder): it is kept with the code, so the caller can tell a held lock from any other refusal.
    return { status: "refused", reason: short(json?.reason ?? (run.stderr || "the retire reported nothing readable")), ...(typeof json?.code === "string" ? { code: json.code } : {}), ...(typeof json?.repair === "string" ? { repair: json.repair.slice(0, 400) } : {}) };
  } catch (error) { return { status: "refused", reason: short(error) }; }
}
/**
 * C72 W6-RC (kernel closure): the ONE spawn of this module. It only starts one of the three scripts named by the constants above (anything else is refused), and
 * `script` starts as the session-authority-repair constant so the kernel-closure scan can trace the site to a `fileURLToPath(new URL(...))` constant. The scan
 * follows one constant per site: the slice-queue and continuity-owner-route scripts are NOT in the kernel closure (slice-queue.mjs reaches dispatch-briefing.mjs).
 */
function spawnClosedScript(target, args, options) {
  if (target !== SAR && target !== SLICE_QUEUE && target !== OWNER_ROUTE) throw new Error("routine-repair spawns only session-authority-repair, slice-queue and continuity-owner-route");
  let script = SAR;
  if (target !== SAR) script = target;
  const r = spawnSync(process.execPath, [script, ...args], { ...options, encoding: "utf8", shell: false, maxBuffer: 1 << 26 });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
function boundedSpawn(target, args, cwd) {
  return spawnClosedScript(target, args, { cwd, timeout: 120_000 });
}

/**
 * C67-TN2 (toil T37), pure: the dispatch records with NO owner claim (`no-owner-claim`, judged unjudgeable for ever, counted as running by
 * `proveNothingInFlight`) whose reservation is settled. A record of an open, unreadable or unknown reservation is kept.
 */
export function planOwnerlessRecords({ liveness, reservations } = {}) {
  const retire = [], kept = [];
  const rows = Array.isArray(reservations) ? reservations : [];
  for (const record of livenessRecords(liveness)) {
    if (record?.reason !== "no-owner-claim" || record?.verdict !== "unjudgeable" || typeof record.taskId !== "string") continue;
    const mine = rows.filter((row) => row?.dispatchId === record.taskId);
    const why = mine.length === 0 ? "no reservation names this dispatch" : mine.some((row) => !SETTLED_RESERVATION.has(row.settled) || row.status === "unreadable") ? "a reservation of this dispatch is open" : null;
    if (why !== null) kept.push({ taskId: record.taskId, reason: why }); else retire.push({ taskId: record.taskId, settled: mine[0].settled });
  }
  return { retire, kept };
}

// D203: the only findings move-aside admits after an unsuccessful heal are reconcile-refused producers.
const onlyReconcileRefused = (rows) => rows.length > 0 && rows.every((row) => row.allowed || row.reconcileRefused === true);
const healIncomplete = (healed) => healed?.ok === false && healed?.code === "SAR-HEAL-INCOMPLETE";
/**
 * Interim (PO 2026-11-01): null when heal may finish with move-aside itself, otherwise the reason it may not. "No Goldfish runs" is
 * decided from state, not asserted: heal kept no pending state (an unsettled or unreadable pending file would be kept), kept no authority
 * record, the retirement step actually ran, and the only findings left are reconcile-refused or drifted producers (an open item
 * reservation, a held lock or any other finding is a finding of its own and keeps the human in the loop).
 */
function autoMoveAsideAdmitted({ settledPending, findings }) {
  if (settledPending?.skipped !== undefined) return "the settled pending states were not classified, so an in-flight dispatch cannot be ruled out";
  if ((settledPending?.keptPending?.length ?? 0) > 0) return "a pending state was kept (unsettled or unreadable), so its Goldfish may still run";
  if ((settledPending?.keptOrphanAuthority?.length ?? 0) > 0) return "an authority record was kept, so heal cannot rule out a live dispatch";
  if (!onlyReconcileRefused(findings)) return "inspect reports a finding other than a reconcile-refused or drifted producer";
  if (settledPending?.deferred !== undefined) return "the retirement of settled pending states was deferred because a member is armed or running, so a Goldfish is in flight";
  return null;
}
const autoMoveAsideReason = (reason) => `heal retired settled pending states and the registry still refuses (namespace drift under an unreleased member); nothing is open or unsettled: ${reason}`.slice(0, 500);
const healNoGoldfishNext = () => `node ${fileURLToPath(new URL("../scripts/routine-repair.mjs", import.meta.url))} run heal --no-goldfish-running --root <root> --reason "<why>" (only when no Goldfish runs; the registry is retained aside, nothing is deleted)`;
const moveAsideNext = () => `node ${fileURLToPath(new URL("../scripts/routine-repair.mjs", import.meta.url))} run move-aside --no-goldfish-running --root <root> --reason "<why>" (D203: only when no Goldfish runs; the registry is retained aside, nothing is deleted)`;

const parseJson = (stdout) => { try { return JSON.parse(String(stdout).trim().split("\n").filter(Boolean).pop()); } catch { return null; } };

function defaultSpawn(target, args, cwd) {
  return spawnClosedScript(target, args, { cwd });
}

function commonDirOf(root) {
  const r = spawnSync("git", ["-C", root, "rev-parse", "--git-common-dir"], { encoding: "utf8", shell: false });
  if (r.status !== 0) return null;
  const dir = r.stdout.trim();
  return isAbsolute(dir) ? dir : resolve(root, dir);
}

// C73 G7e: the finisher of the durable release-pending marker (lib/native-goldfish-host-finalizer.mjs, G12a), run on this root's repository.
function finishLostReleasesOf({ root }) {
  return finishLostNativeAuthorityReleases({ repository: inspectSignedDescriptorCustodyRepository(root) });
}

const abandonedRel = (name) => `agent-pipeline/session-authority-abandoned/${name}`;

/**
 * Runs one routine repair and records it. Returns { exit, result }: exit 0 done, 2 refused. `deps` (tests only): spawn(script, args, cwd),
 * now(). The ledger line is appended for every run whose repository resolves, refusals included.
 */
export function runRoutineRepair(request, deps = {}) {
  const now = deps.now ?? Date.now;
  const spawn = deps.spawn ?? defaultSpawn;
  const plan = planRoutineRepair(request);
  const reasonText = validRoutineReason(request?.reason) ? request.reason.trim() : null;
  let root = null, commonDir = null;
  if (typeof request?.root === "string" && request.root !== "") {
    try { root = resolve(request.root); commonDir = commonDirOf(root); } catch { commonDir = null; }
  }
  const moved = [], retained = [], pointers = [];
  let result;
  if (!plan.ok) result = plan;
  else if (commonDir === null) result = refuse("RR-ROOT", "--root is not a git repository");
  else {
    // ownerRouteSpawn (tests only): the owner-route orphan release is its own delegate, separate from the session-authority-repair stub.
    try { result = execute(plan, { root, commonDir, spawn, finishLostReleases: deps.finishLostReleases ?? finishLostReleasesOf, ownerSpawn: deps.ownerRouteSpawn ?? defaultSpawn, livenessFn: deps.livenessFn, queueFn: deps.queueFn, parseBriefing: deps.parseBriefing, now, moved, retained, pointers }); }
    catch (error) { result = refuse("RR-FAILED", short(error)); }
  }
  const code = result.ok ? (result.code ?? "done") : result.code;
  let ledgerError = null;
  if (commonDir !== null) {
    const record = { schema: ROUTINE_REPAIR_RECORD_SCHEMA, kind: typeof request?.kind === "string" ? request.kind.slice(0, 40) : null, reason: reasonText, at: new Date(now()).toISOString(), result: code, moved, retained, ...(pointers.length ? { retiredPending: pointers } : {}) };
    try {
      const path = join(commonDir, "agent-pipeline", "routine-repair-ledger.jsonl");
      mkdirSync(join(commonDir, "agent-pipeline"), { recursive: true, mode: 0o700 });
      appendFileSync(path, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    } catch (error) { ledgerError = short(error); }
  }
  if (ledgerError !== null) return { exit: 2, result: { schema: ROUTINE_REPAIR_RECORD_SCHEMA, status: "refused", code: "RR-LEDGER-FAILED", reason: `the repair ran (${code}) but its ledger line could not be written: ${ledgerError}`, moved, retained } };
  const { ok, ...rest } = result;
  return { exit: ok ? 0 : 2, result: { schema: ROUTINE_REPAIR_RECORD_SCHEMA, status: ok ? "done" : "refused", code, ...rest, moved, retained, ledger: "agent-pipeline/routine-repair-ledger.jsonl" } };
}

function delegated(label, run, ctx) {
  const json = parseJson(run.stdout);
  for (const name of json?.retained ?? []) if (typeof name === "string") ctx.retained.push(abandonedRel(name));
  const ok = run.status === 0;
  return { ok, code: ok ? (json?.status ?? "done") : (json?.code ?? `RR-DELEGATE-EXIT-${run.status}`), delegate: label, ...(ok ? {} : { reason: json?.reason ?? String(run.stderr).slice(0, 240) }), ...(ok || !json?.repair ? {} : { next: json.repair }) };
}

/**
 * W7: moves the settled pending states aside (never deleted) under one `-settled-pending` directory, then the stop-failure records of the
 * current diagnostics directory that no longer have an unsettled pending state into the same directory. `inspect` is a parsed
 * session-authority-repair inspect result; its reservation rows decide what is settled.
 */
function retireSettledPending(ctx, inspect) {
  const { commonDir, now } = ctx;
  const pendingDir = pendingDirOf(commonDir), sourceDir = diagnosticsDirOf(commonDir);
  const asideName = `${stamp(now)}-${randomBytes(4).toString("hex")}-settled-pending`;
  const asideDir = join(commonDir, "agent-pipeline", "session-authority-abandoned", asideName);
  const rel = (path) => relative(commonDir, path).split("\\").join("/");
  const { retire, kept } = planSettledPending({ pendingDir, reservations: inspect?.reservations });
  const retiredPending = [];
  for (const row of retire) {
    mkdirSync(asideDir, { recursive: true, mode: 0o700 });
    for (const file of [row.name, ...row.siblings]) {
      renameSync(join(pendingDir, file), join(asideDir, file));
      ctx.moved.push({ from: rel(join(pendingDir, file)), to: `${abandonedRel(asideName)}/${file}` });
    }
    retiredPending.push(row);
    // The pointer from the moved record to its dispatch, slice and integrating commit survives in the ledger line.
    ctx.pointers?.push({ name: row.name, settled: row.settled, dispatchId: row.dispatchId, sliceId: row.sliceId, commit: row.commit });
  }
  for (const row of kept) ctx.retained.push(rel(join(pendingDir, row.name)));
  // Authority records left without their pending file (by an earlier heal that moved only two kinds, or any other cause) make the host
  // state reader refuse every dispatch; they leave too, into the same retained directory.
  const orphans = planOrphanAuthority({ pendingDir });
  for (const row of orphans.retire) {
    mkdirSync(asideDir, { recursive: true, mode: 0o700 });
    renameSync(join(pendingDir, row.name), join(asideDir, row.name));
    ctx.moved.push({ from: rel(join(pendingDir, row.name)), to: `${abandonedRel(asideName)}/${row.name}` });
  }
  for (const row of orphans.kept) ctx.retained.push(rel(join(pendingDir, row.name)));
  const stop = moveStopFailuresAside({ sourceDir, pendingDir, asideDir });
  for (const row of stop.retired) ctx.moved.push({ from: rel(join(sourceDir, row.name)), to: `${abandonedRel(asideName)}/${row.name}` });
  for (const row of stop.kept) ctx.retained.push(rel(join(sourceDir, row.name)));
  return { retiredPending, keptPending: kept, retiredOrphanAuthority: orphans.retire, keptOrphanAuthority: orphans.kept, retiredStopFailures: stop.retired, keptStopFailures: stop.kept };
}

/** C19: the in-flight predicate is inspect's own (producer.inFlight counts bound members that are armed or running); it is consumed, not re-defined. */
const anyMemberInFlight = (inspect) => (inspect?.registry?.producers ?? []).some((row) => Number(row?.inFlight) > 0);

/**
 * C30J-J4 (SM-9, PO tile E1-5): "nothing is in flight" derived from what inspect reports, never assumed from age and never stored. Proven only when no
 * open dispatch record is judged `alive` and every bound member armed or running is a native-goldfish member that maps, by its binding digest, to exactly
 * one pending reservation whose dispatch record is judged `gone` (its owner process is dead). A record judged `alive` beats any reservation (a Goldfish that
 * committed by itself may still run); `unjudgeable`, an absent record, a cancelled reservation, a member of another producer and a producer that lists
 * fewer members than it counts leave the proof open: heal keeps its deferral and the hand-given --no-goldfish-running remains the fallback.
 */
export function proveNothingInFlight(inspect) {
  const open = (reason) => ({ proven: false, reason });
  const records = inspect?.liveness?.records;
  if (!Array.isArray(records)) return open("the dispatch-record liveness was not reported");
  // Any open record not judged `gone` leaves the proof open: `alive` runs, and an `unjudgeable` one counts as running too (finding A7-1).
  const notGone = records.filter((row) => row?.verdict !== "gone");
  if (notGone.length) return open(`the dispatch record of ${notGone.map((row) => String(row?.taskId)).join(", ")} is judged ${[...new Set(notGone.map((row) => String(row?.verdict)))].join("/")}, not gone`);
  const reservations = Array.isArray(inspect?.reservations) ? inspect.reservations : [];
  const members = [];
  for (const row of Array.isArray(inspect?.registry?.producers) ? inspect.registry.producers : []) {
    const count = Number(row?.inFlight) || 0;
    if (count === 0) continue;
    const listed = Array.isArray(row?.inFlightMembers) ? row.inFlightMembers : [];
    if (row.producerId !== "native-goldfish" || listed.length !== count) return open(`producer ${row.producerId} holds ${count} member(s) in flight that no dispatch record can judge`);
    members.push(...listed);
  }
  const proof = [];
  for (const member of members) {
    const rows = reservations.filter((row) => typeof row?.bindingSha256 === "string" && row.bindingSha256 === member?.bindingSha256);
    const dispatchId = rows.length === 1 ? rows[0].dispatchId : null;
    if (typeof dispatchId !== "string") return open(`member ${member?.memberId} (${member?.phase}) maps to no single pending reservation`);
    const record = records.filter((row) => row?.taskId === dispatchId);
    if (record.length !== 1 || record[0].verdict !== "gone") return open(`the dispatch record of ${dispatchId} is ${record.length === 1 ? `judged ${record[0].verdict}` : "not an open record"}, so its owner process is not proven dead`);
    proof.push({ memberId: member.memberId, dispatchId, verdict: "gone" });
  }
  // Every reservation must be accounted for: settled by a native integration (its member is released) or tied to a member proven dead above.
  // An unsettled, unreadable, cancelled or integrated-by-commit reservation with no listed member proves nothing (a cancelled or self-committing Goldfish may still run).
  const proven = new Set(proof.map((row) => row.dispatchId));
  for (const row of reservations) {
    if (row?.settled === "integrated" && row.status !== "unreadable") continue;
    if (row?.status === "unreadable" || typeof row?.dispatchId !== "string" || !proven.has(row.dispatchId)) return open(`reservation ${row?.sliceId ?? row?.pending} is not settled by a native integration and is not tied to a member whose dispatch is judged gone`);
  }
  return { proven: true, proof };
}

/** C19: nothing moves; reports how many settled pending states, orphaned authority records and stop-failure records a heal with nothing armed would retire. */
function deferredSettledPending(commonDir, inspect, notProven = null) {
  const pendingDir = pendingDirOf(commonDir);
  const preview = previewSettledPending(commonDir, inspect);
  const count = preview.settledCount + planOrphanAuthority({ pendingDir }).retire.length + preview.leavingDispatchIds.length;
  // A member whose dispatch ended without releasing it (the hook that admitted it was ended by the host, or the child never reported) stays
  // armed for ever, and heal never un-arms a member: "run heal again when nothing is armed" would then never come true. The text therefore
  // also names the one way out for the case that no Goldfish runs, so a refusal always carries a repair that can really be run.
  return { deferred: { count, reason: "a producer reports a bound member armed or running (a Goldfish dispatch is in flight), so the settled pending states and stop-failure records of other dispatches are not retired now (retiring them drifted the registry namespace under it); run heal again when nothing is armed. Not proven that nothing is in flight" + (notProven === null ? "" : ` (${notProven})`) + ". If no Goldfish runs (a dispatch that was cut off or ended without a report leaves its member armed for ever, and heal never un-arms it), run this, an agent step needing no human: " + healNoGoldfishNext(), next: healNoGoldfishNext() } };
}

/**
 * C67-TN2 (toil T37): moves each planned owner-less dispatch record (evidence/dispatch-record-<id>.json) of a settled reservation into the retained
 * `-settled-dispatch-records` aside; never deleted, and it is no longer an open record, so it no longer counts as running. A record that is not a
 * regular file or cannot be moved is kept with the reason.
 */
function retireOwnerlessRecords(ctx, plan) {
  const { root, commonDir, now } = ctx;
  const asideName = `${stamp(now)}-${randomBytes(4).toString("hex")}-settled-dispatch-records`;
  const asideDir = join(commonDir, "agent-pipeline", "session-authority-abandoned", asideName);
  const retired = [], kept = [...plan.kept];
  for (const row of plan.retire) {
    try {
      if (!/^[A-Za-z0-9._-]+$/u.test(row.taskId)) throw new Error("not a safe task id");
      const file = `dispatch-record-${row.taskId}.json`, path = join(root, "evidence", file);
      const info = lstatSync(path);
      if (!info.isFile() || info.isSymbolicLink()) { kept.push({ taskId: row.taskId, reason: "not a regular file" }); continue; }
      mkdirSync(asideDir, { recursive: true, mode: 0o700 });
      renameSync(path, join(asideDir, file));
      ctx.moved.push({ from: `evidence/${file}`, to: `${abandonedRel(asideName)}/${file}` });
      retired.push(row);
    } catch (error) { kept.push({ taskId: row.taskId, reason: short(error) }); }
  }
  return { retired, kept };
}

/**
 * C67-TN2 (toil T37): heal's own steps for a registry that is deferred only because a settled dispatch left its member armed or its owner-less record open.
 * Both read the SAME inspect snapshot (a pending state that moves aside takes its reservation row with it): the owner-less records of settled reservations move
 * aside, and the armed members of settled dispatches are retired by session-authority-repair `retire-settled-members` (one delegate, under the registry lock).
 * Returns null when neither has anything to do, so a heal without such a state is exactly what it was.
 */
function retireSettledStep(ctx, inspect, reason) {
  const members = planSettledMembers({ members: nativeInFlightMembers(inspect), reservations: inspect?.reservations, liveness: inspect?.liveness });
  const records = planOwnerlessRecords({ liveness: inspect?.liveness, reservations: inspect?.reservations });
  if (!members.retire.length && !records.retire.length) return null;
  const step = { changed: false };
  if (records.retire.length) { step.records = retireOwnerlessRecords(ctx, records); step.changed = step.records.retired.length > 0; }
  if (members.retire.length) {
    const run = ctx.spawn(SAR, ["retire-settled-members", "--root", ctx.root, "--reason", `heal: a member of a settled dispatch was left armed; ${reason}`.slice(0, 500)], ctx.root);
    const json = parseJson(run.stdout);
    const delegate = delegated("session-authority-repair retire-settled-members", run, ctx);
    const retired = Array.isArray(json?.retired) ? json.retired : [];
    step.members = { ok: delegate.ok, code: delegate.code, retired, kept: [...members.kept, ...(Array.isArray(json?.keptMembers) ? json.keptMembers : [])], ...(delegate.ok ? {} : { reason: delegate.reason, ...(delegate.next ? { next: delegate.next } : {}) }) };
    step.changed = step.changed || retired.length > 0;
  }
  return step;
}

/** D231 (E): the owner-route orphan release, delegated to the closed script (the same release `continuity-owner-route.mjs release-orphan` runs). */
function releaseOwnerRouteOrphan(spawn, root) {
  try {
    const json = parseJson(spawn(OWNER_ROUTE, ["release-orphan", "--root", root], root).stdout);
    if (json === null || typeof json.status !== "string") return { status: "unverifiable", reason: "continuity-owner-route release-orphan did not report, so no owner-route binding was classified" };
    const { schema, ...rest } = json;
    return rest;
  } catch (error) { return { status: "unverifiable", reason: short(error) }; }
}

const DAY_MS = 86_400_000;
const BRIEFING_MARKER = "<!-- pipeline-native-goldfish-host-commit:v";
const RECORD_FILE_LIMIT = 1 << 20;
const RECORD_TIMESTAMP_FIELDS = ["updatedAt", "createdAt"];

/** The dispatch ids that a pending host-commit state names (any state, settled or not); `problem` when one cannot be read. */
function pendingDispatchIds(commonDir) {
  const dir = pendingDirOf(commonDir), ids = new Set();
  if (!existsSync(dir)) return { ids, problem: null };
  for (const name of readdirSync(dir).filter((entry) => PENDING_NAME.test(entry))) {
    try {
      const id = JSON.parse(readFileSync(join(dir, name), "utf8"))?.binding?.dispatchId;
      if (typeof id !== "string") throw new Error("no binding.dispatchId");
      ids.add(id);
    } catch (error) { return { ids, problem: `pending host-commit state ${name} cannot be read (${short(error)}), so it cannot be ruled out that it names this dispatch` }; }
  }
  return { ids, problem: null };
}

/**
 * The dispatch ids of the generated briefings under scratch/ (every `.md` file with the host-commit marker, no cap). A block that does not parse still counts
 * for every candidate id its text contains; a file that cannot be read keeps everything (`problem`).
 */
function briefedDispatchIds(root, parseBriefing, candidates) {
  const ids = new Set(), dir = join(root, "scratch");
  if (!existsSync(dir)) return { ids, problem: null };
  for (const name of readdirSync(dir).filter((entry) => entry.endsWith(".md"))) {
    try {
      const info = lstatSync(join(dir, name));
      if (!info.isFile() || info.isSymbolicLink() || info.size > RECORD_FILE_LIMIT) continue;
      const text = readFileSync(join(dir, name), "utf8");
      if (!text.includes(BRIEFING_MARKER)) continue;
      let parsed = null;
      try { parsed = parseBriefing(text); } catch { parsed = null; }
      if (parsed?.ok && typeof parsed.binding?.dispatchId === "string") ids.add(parsed.binding.dispatchId);
      else for (const id of candidates) if (text.includes(id)) ids.add(id);
    } catch (error) { return { ids, problem: `scratch/${name} cannot be read (${short(error)}), so a briefing for this record cannot be ruled out` }; }
  }
  return { ids, problem: null };
}

/**
 * The armed or running members of every producer, attributed to dispatches by the binding digest of their reservation row (the way `proveNothingInFlight`
 * maps them). A member that maps to no reservation, or a producer that lists fewer members than it counts, is `unattributed`: no record is moved then.
 */
function armedDispatchIds(inspect) {
  const ids = new Set(), rows = Array.isArray(inspect?.reservations) ? inspect.reservations : [];
  let unattributed = null;
  for (const producer of Array.isArray(inspect?.registry?.producers) ? inspect.registry.producers : []) {
    const count = Number(producer?.inFlight) || 0;
    if (count === 0) continue;
    const listed = Array.isArray(producer.inFlightMembers) ? producer.inFlightMembers : [];
    if (listed.length !== count) unattributed = `producer ${producer.producerId} holds ${count} member(s) armed or running that are not listed`;
    for (const member of listed) {
      const mine = rows.filter((row) => typeof row?.bindingSha256 === "string" && row.bindingSha256 === member?.bindingSha256 && typeof row.dispatchId === "string");
      if (mine.length === 0) unattributed = `armed registry member ${member?.memberId ?? "?"} maps to no reservation`;
      for (const row of mine) ids.add(row.dispatchId);
    }
  }
  return { ids, unattributed };
}

/** Age of a record in whole days from its OWN timestamp field (the latest of RECORD_TIMESTAMP_FIELDS), else the file mtime; `source` says which. */
function recordAge(record, info, nowMs) {
  const own = RECORD_TIMESTAMP_FIELDS.map((field) => [field, typeof record?.[field] === "string" ? Date.parse(record[field]) : Number.NaN]).filter(([, at]) => Number.isFinite(at)).sort((a, b) => b[1] - a[1])[0];
  const at = own ? own[1] : info.mtimeMs;
  return { ageMs: nowMs - at, ageDays: Math.floor((nowMs - at) / DAY_MS), source: own ? `record-timestamp:${own[0]}` : "file-mtime" };
}

/**
 * C69-I3: moves each open dispatch record with no owner claim, no reservation, no pending state, no armed member, no governed queue row and no generated briefing
 * whose last write is older than `days` into a retained `-stale-dispatch-records` aside (renamed, never deleted, never edited). `inspect` is one parsed
 * session-authority-repair inspect (reservations, armed members); the liveness, queue and briefing readers are injected (`ctx.livenessFn`, `ctx.queueFn`,
 * `ctx.parseBriefing`; the CLI wires the real ones). Inspect reports its own liveness only while a member is armed, so the records are read here, with their claim kind.
 */
function retireStaleRecords(ctx, inspect, days) {
  const { root, commonDir, now } = ctx;
  const nowMs = now();
  let records;
  try {
    records = ctx.livenessFn(root)?.records;
    if (!Array.isArray(records)) throw new Error("the liveness reader returned no records");
  } catch (error) { return refuse("RR-LIVENESS-UNREADABLE", `the open dispatch records cannot be read (${short(error)}), so no record can be classified`); }
  records = records.filter((row) => typeof row?.taskId === "string");
  let queueIds;
  try {
    queueIds = ctx.queueFn(root)?.ids;
    if (!(queueIds instanceof Set)) throw new Error("the queue reader returned no id set");
  } catch (error) { return refuse("RR-QUEUE-UNREADABLE", `the governed queue cannot be read (${short(error)}), so no record can be proven to have no queue row`); }
  const pending = pendingDispatchIds(commonDir), briefed = briefedDispatchIds(root, ctx.parseBriefing, records.map((row) => row.taskId)), armed = armedDispatchIds(inspect);
  const asideName = `${stamp(now)}-${randomBytes(4).toString("hex")}-stale-dispatch-records`;
  const asideDir = join(commonDir, "agent-pipeline", "session-authority-abandoned", asideName);
  // C70-B: ONE git call over the candidate records names the tracked ones; a committed record is never moved (the move would be a deletion in the tree). A git failure refuses the run before any move.
  const tracked = new Set();
  const candidatePaths = records.filter((row) => /^[A-Za-z0-9._-]+$/u.test(row.taskId)).map((row) => `evidence/dispatch-record-${row.taskId}.json`);
  if (candidatePaths.length) {
    const listed = spawnSync("git", ["ls-files", "-z", "--", ...candidatePaths], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (listed.error || listed.status !== 0) return refuse("RR-GIT-UNREADABLE", `git ls-files could not read which records are tracked (${short(listed.error ?? listed.stderr ?? `exit ${listed.status}`)}), so no record is moved`);
    for (const name of listed.stdout.split("\0")) if (name !== "") tracked.add(name);
  }
  const movedRecords = [], keptRecords = [];
  for (const row of records) {
    const id = row.taskId, file = `dispatch-record-${id}.json`, path = join(root, "evidence", file);
    const keep = (reason) => { keptRecords.push({ taskId: id, reason }); ctx.retained.push(`evidence/${file}`); };
    if (row.claimKind !== "none" || row.verdict !== "unjudgeable" || row.reason !== "no-owner-claim") { keep(`it has an owner claim or cannot be read (claim ${row.claimKind}, ${row.reason}); only a record with no owner claim is moved`); continue; }
    if (!/^[A-Za-z0-9._-]+$/u.test(id)) { keep("not a safe task id"); continue; }
    if (armed.unattributed !== null) { keep(`${armed.unattributed}, so an armed registry member cannot be ruled out for this record`); continue; }
    if (armed.ids.has(id)) { keep("an armed registry member belongs to this dispatch"); continue; }
    if ((Array.isArray(inspect.reservations) ? inspect.reservations : []).some((entry) => entry?.dispatchId === id)) { keep("a reservation names this dispatch"); continue; }
    if (pending.problem !== null) { keep(pending.problem); continue; }
    if (pending.ids.has(id)) { keep("a pending host-commit state names this dispatch"); continue; }
    if (queueIds.has(id)) { keep("the governed queue has a row for this dispatch"); continue; }
    if (briefed.problem !== null) { keep(briefed.problem); continue; }
    if (briefed.ids.has(id)) { keep("a generated briefing under scratch/ names this dispatch"); continue; }
    if (tracked.has(`evidence/${file}`)) { keep("tracked"); continue; }
    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > RECORD_FILE_LIMIT) { keep("not a regular file of a readable size"); continue; }
      let record;
      try { record = JSON.parse(readFileSync(path, "utf8")); } catch (error) { keep(`the record cannot be read (${short(error)}), so its age is unknown`); continue; }
      const age = recordAge(record, info, nowMs);
      if (age.ageMs < 0) { keep(`its last write (${age.source}) is in the future`); continue; }
      if (age.ageMs <= days * DAY_MS) { keep(`its last write (${age.source}) is ${age.ageDays} days ago, not older than ${days} days`); continue; }
      mkdirSync(asideDir, { recursive: true, mode: 0o700 });
      renameSync(path, join(asideDir, file));
      ctx.moved.push({ from: `evidence/${file}`, to: `${abandonedRel(asideName)}/${file}` });
      movedRecords.push({ taskId: id, ageDays: age.ageDays, ageSource: age.source });
    } catch (error) { keep(short(error)); }
  }
  return { ok: true, code: movedRecords.length ? "moved-aside" : "nothing-to-move", olderThanDays: days, movedRecords, keptRecords };
}

function execute(plan, ctx) {
  const { root, commonDir, spawn, now } = ctx;
  if (plan.kind === "heal") {
    // D231 (E): an owner-route CLI call killed between bind and release leaves a held binding and an armed member that would block the
    // next call and the close. The release runs FIRST, in its own process, so the delegate below heals a consistent namespace. Only a
    // binding with an owner-route invocation record whose process is proven dead is released; a live or unverifiable owner is reported.
    const ownerRoute = releaseOwnerRouteOrphan(ctx.ownerSpawn, root);
    if (ownerRoute.status === "refused" && /^COR-ORPHAN-RELEASE/u.test(ownerRoute.code ?? "")) return refuse(ownerRoute.code ?? "RR-OWNER-ROUTE-RELEASE", ownerRoute.message ?? "the owner-route orphan release was refused", `node ${OWNER_ROUTE} release-orphan --root ${root}`);
    // C73 G7e (G12a follow-up): a stop that landed its host commit and lost its registry release is finished FIRST (the same finisher as terminal prepare, the settle loop and launch admission), so the
    // inspect below judges the namespace after that release, not a drift it would have cleared. Never throws; what it cannot finish stays for the next reader.
    let finishedLost = [];
    try { finishedLost = ctx.finishLostReleases({ root }) ?? []; } catch { finishedLost = []; }
    // W7: the settled pending states leave BEFORE the delegate runs, so heal re-anchors the registry on the namespace as it stays.
    let settledPending;
    try {
      const run = spawn(SAR, ["inspect", "--root", root], root);
      let inspect = run.status === 0 ? parseJson(run.stdout) : null;
      // C19 (AC-127): while any producer reports a bound member armed or running, the retirement is deferred (it drifted the registry
      // namespace under a sibling dispatch on 2026-11-02); a later heal with nothing armed retires the same states.
      // C30J-J4: without the hand-given assertion, heal proceeds only on a derived proof that nothing is in flight (a dead owner process per member).
      const proofOf = (rows) => (rows !== null && anyMemberInFlight(rows) && plan.noGoldfishRunning !== true ? proveNothingInFlight(rows) : null);
      let proof = proofOf(inspect), settledStep = null;
      // C67-TN2 (toil T37): where the deferral would stand, a settled dispatch's armed member and owner-less record are retired first, from this snapshot; the
      // registry is then read again, so the proof and the retirement below see what is left.
      if (proof !== null && !proof.proven) {
        settledStep = retireSettledStep(ctx, inspect, plan.reason);
        if (settledStep?.changed) { const again = parseJson(spawn(SAR, ["inspect", "--root", root], root).stdout); if (again !== null) { inspect = again; proof = proofOf(inspect); } }
      }
      if (inspect === null) settledPending = { skipped: "session-authority-repair inspect did not report, so no pending state was classified" };
      else if (proof !== null && !proof.proven) settledPending = deferredSettledPending(commonDir, inspect, proof.reason);
      else if (anyMemberInFlight(inspect)) {
        // PO 2026-11-06: the caller asserts that no Goldfish runs, so an armed member is one a cut-off dispatch left behind. The registry
        // (with that member) is moved aside first, retained, then the settled pending states are retired on the fresh namespace.
        // C30J-J4: the same branch when the proof above found every armed member's dispatch dead; it is recorded with the result.
        const why = proof === null ? "heal --no-goldfish-running" : "heal (nothing in flight is proven: every armed member's dispatch record is judged gone)";
        const moved = delegated("session-authority-repair move-aside", spawn(SAR, ["move-aside", "--root", root, "--no-goldfish-running", "--reason", `${why}: a member left armed deferred the retirement; ${plan.reason}`.slice(0, 500)], root), ctx);
        if (!moved.ok) return { ...moved, ownerRoute, staleMemberMoveAside: { attempted: true, code: moved.code } };
        const fresh = parseJson(spawn(SAR, ["inspect", "--root", root], root).stdout);
        settledPending = fresh === null ? { skipped: "session-authority-repair inspect did not report after the move-aside" } : { ...retireSettledPending(ctx, fresh), staleMemberMoveAside: { attempted: true, code: "moved-aside", ...(proof === null ? {} : { proof: proof.proof }) } };
      }
      else settledPending = retireSettledPending(ctx, inspect);
      if (settledStep !== null) settledPending = { ...settledPending, ...(settledStep.members ? { settledMembers: settledStep.members } : {}), ...(settledStep.records ? { ownerlessRecords: settledStep.records } : {}) };
    } catch (error) { settledPending = { skipped: short(error) }; }
    const healed = delegated("session-authority-repair heal", spawn(SAR, ["heal", "--root", root], root), ctx);
    // D203: a producer still reconcile-refused after heal names the move-aside routine as the next step.
    const after = parseJson(spawn(SAR, ["inspect", "--root", root], root).stdout);
    const stillRefused = after === null ? [] : classifyInspectFindings(after).filter((row) => row.reconcileRefused === true);
    const base = { ...healed, ownerRoute, settledPending, ...(finishedLost.length ? { finishedLostReleases: finishedLost } : {}), ...(stillRefused.length ? { stillReconcileRefused: stillRefused.map((row) => row.source), next: moveAsideNext() } : {}) };
    // Interim (PO 2026-11-01): heal's own retirement of the settled pending states drifts the namespace under a registry member that a
    // dispatch ended without releasing (no host commit), and the registry then refuses strictly. When that is ALL that is left and nothing
    // can be running, heal finishes the job itself with the same retained-aside move-aside, instead of handing the human a second command.
    if (!healIncomplete(healed) || after === null || !stillRefused.length) return base;
    const clear = autoMoveAsideAdmitted({ settledPending, findings: classifyInspectFindings(after) });
    if (clear !== null) return { ...base, autoMoveAside: { attempted: false, why: clear } };
    const moved = delegated("session-authority-repair move-aside", spawn(SAR, ["move-aside", "--root", root, "--no-goldfish-running", "--reason", autoMoveAsideReason(plan.reason)], root), ctx);
    if (!moved.ok) return { ...base, autoMoveAside: { attempted: true, code: moved.code, ...(moved.reason ? { reason: moved.reason } : {}) } };
    const verified = parseJson(spawn(SAR, ["inspect", "--root", root], root).stdout);
    const left = verified === null ? null : classifyInspectFindings(verified);
    if (left === null || left.length) return { ...base, autoMoveAside: { attempted: true, code: "RR-STILL-REFUSED", reason: "the registry still reports findings after the move-aside; inspect names the repair" } };
    const { ok: ignoredOk, code: ignoredCode, next: ignoredNext, stillReconcileRefused: ignoredRefused, ...kept } = base;
    return { ok: true, code: "healed-by-move-aside", ...kept, delegate: "session-authority-repair heal + move-aside", autoMoveAside: { attempted: true, code: "moved-aside" } };
  }
  if (plan.kind === "settled-pending-aside") {
    const run = spawn(SAR, ["inspect", "--root", root], root);
    const inspect = run.status === 0 ? parseJson(run.stdout) : null;
    if (inspect === null) return refuse("RR-INSPECT-FAILED", "session-authority-repair inspect did not report, so no pending state can be classified as settled", `node ${SAR} inspect --root <root>`);
    const step = retireSettledPending(ctx, inspect);
    return { ok: true, code: step.retiredPending.length || step.retiredOrphanAuthority.length || step.retiredStopFailures.length ? "moved-aside" : "nothing-to-move", ...step };
  }
  if (plan.kind === "slice-cancel") {
    const args = ["cancel", plan.sliceId, "--reason", plan.reason, "--class", plan.cancelClass, "--root", root, ...(plan.started ? ["--started"] : [])];
    return delegated("slice-queue cancel", spawn(SLICE_QUEUE, args, root), ctx);
  }
  if (plan.kind === "stop-failure-aside") {
    const asideName = `${stamp(now)}-${randomBytes(4).toString("hex")}-stop-failure`;
    const sourceDir = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-diagnostics");
    const asideDir = join(commonDir, "agent-pipeline", "session-authority-abandoned", asideName);
    const { retired, kept } = moveStopFailuresAside({ sourceDir, pendingDir: join(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit"), asideDir });
    for (const row of retired) ctx.moved.push({ from: relative(commonDir, join(sourceDir, row.name)).split("\\").join("/"), to: `${abandonedRel(asideName)}/${row.name}` });
    for (const row of kept) ctx.retained.push(relative(commonDir, join(sourceDir, row.name)).split("\\").join("/"));
    return { ok: true, code: retired.length ? "moved-aside" : "nothing-to-move", retiredStopFailures: retired, keptStopFailures: kept };
  }
  if (plan.kind === "stale-record-aside") {
    const run = spawn(SAR, ["inspect", "--root", root], root);
    const inspect = run.status === 0 ? parseJson(run.stdout) : null;
    if (inspect === null) return refuse("RR-INSPECT-FAILED", "session-authority-repair inspect did not report, so no reservation or armed member can be ruled out", `node ${SAR} inspect --root <root>`);
    if (typeof ctx.livenessFn !== "function" || typeof ctx.queueFn !== "function" || typeof ctx.parseBriefing !== "function") return refuse("RR-READERS-UNAVAILABLE", "the dispatch-record, governed-queue and briefing readers are not wired into this call (the CLI wires them for a direct run), so no record can be proven stale");
    return retireStaleRecords(ctx, inspect, plan.olderThanDays);
  }
  // move-aside: only for a registry that holds nothing but the two named findings.
  const inspectRun = spawn(SAR, ["inspect", "--root", root], root);
  const inspect = parseJson(inspectRun.stdout);
  if (inspectRun.status !== 0 || inspect === null) return refuse("RR-INSPECT-FAILED", "session-authority-repair inspect did not report, so no finding can be classified", `node ${SAR} inspect --root <root>`);
  // PO 2026-11-06: an open item reservation is no registry finding (move-aside never touches reservations; the caller asserted that no
  // Goldfish runs), and a member left armed with nothing else wrong is exactly the case heal defers on, so it is admitted here too.
  let findings = classifyInspectFindings(inspect).filter((row) => row.source !== "reservation" && row.source !== "settled-member");
  if (!findings.length && anyMemberInFlight(inspect)) return delegated("session-authority-repair move-aside", spawn(SAR, ["move-aside", "--root", root, "--no-goldfish-running", "--reason", plan.reason], root), ctx);
  if (!findings.length) return refuse("RR-OUTSIDE-LIST", "inspect reports no blocking finding, so there is nothing for move-aside to repair", humanStep("move-aside"));
  if (findings.some((row) => !row.allowed) && onlyReconcileRefused(findings)) {
    // D203: heal first; only a producer that heal did not resolve is moved aside.
    const healed = delegated("session-authority-repair heal", spawn(SAR, ["heal", "--root", root], root), ctx);
    // An incomplete heal (the registry still does not read) is exactly the state this branch exists for; any other failed heal still stops here.
    if (!healed.ok && !healIncomplete(healed)) return { ...healed, healedFirst: true };
    const again = parseJson(spawn(SAR, ["inspect", "--root", root], root).stdout);
    if (again === null) return refuse("RR-INSPECT-FAILED", "session-authority-repair inspect did not report after heal, so no finding can be classified", `node ${SAR} inspect --root <root>`);
    findings = classifyInspectFindings(again);
    if (!findings.length) return { ...healed, healedFirst: true };
    if (onlyReconcileRefused(findings)) return { ...delegated("session-authority-repair move-aside", spawn(SAR, ["move-aside", "--root", root, "--no-goldfish-running", "--reason", plan.reason], root), ctx), healedFirst: true };
  }
  const other = findings.find((row) => !row.allowed);
  if (other) return refuse("RR-OUTSIDE-LIST", `finding ${other.finding} (${other.source}) is not on the closed list for move-aside (${ROUTINE_REPAIRS.find((row) => row.kind === "move-aside").findings.join(", ")})`, `this repair is decided by the human; the original tool's own command: ${humanStep("inspect")}`);
  return delegated("session-authority-repair move-aside", spawn(SAR, ["move-aside", "--root", root, "--no-goldfish-running", "--reason", plan.reason], root), ctx);
}
