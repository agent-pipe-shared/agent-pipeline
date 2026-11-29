#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
//
// routine-repair.mjs list
// routine-repair.mjs run <kind> --root <root> --reason "<one line>" [kind-specific flags]
//
// D194 / D197: the closed list of repairs the Elephant runs without asking the human. Two verbs only.
//   list  Read-only. Prints the closed list as JSON.
//   run   heal [--no-goldfish-running] | slice-cancel <slice id> --class <budget|integrated-elsewhere> [--started] | stop-failure-aside | move-aside --no-goldfish-running | settled-pending-aside
//         | stale-record-aside --no-goldfish-running --older-than-days <n, at least 7>
//         C69-I3: stale-record-aside moves the open dispatch records that have no owner claim, no governed queue row, no generated briefing, no pending
//         host-commit state, no reservation, no armed member and a last write older than n days into a retained `-stale-dispatch-records` aside (never
//         deleted or edited), so the running-scope check sees only real dispatches again; the result lists movedRecords and keptRecords with the reason.
//         settled-pending-aside moves aside the pending states of settled dispatches (plus their terminal and integration records and the
//         stop-failure records that then have no unsettled pending state); heal does the same first.
//         C67-TN2: where heal would defer because a member is armed, it first retires (a) the armed member of a SETTLED dispatch (reservation integrated or
//         cancelled, not judged alive) through session-authority-repair retire-settled-members, its pending state and prior record retained aside, and (b) an
//         owner-less dispatch record (no owner claim) of a settled reservation, moved into a retained `-settled-dispatch-records` aside so it no longer counts as
//         running; both are reported in settledPending (settledMembers, ownerlessRecords) and every other member and record is left alone.
//         Each run is retained aside (never deleted) and appended to <git-common-dir>/agent-pipeline/routine-repair-ledger.jsonl.
//         A kind outside the list is refused RR-OUTSIDE-LIST with the original tool's own command; the human decides it.
// Prints one JSON result. Exit 0: done. Exit 2: refused (typed RR-* code).
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { ROUTINE_REPAIRS, ROUTINE_REPAIR_LIST_SCHEMA, ROUTINE_REPAIR_RECORD_SCHEMA, runRoutineRepair } from "../lib/routine-repair.mjs";

const VALUE_FLAGS = new Set(["root", "reason", "class", "older-than-days"]);
const BOOLEAN_FLAGS = new Set(["started", "no-goldfish-running"]);

function parseRun(argv) {
  const [kind, ...rest] = argv;
  if (typeof kind !== "string" || kind.startsWith("--")) return { error: "usage: routine-repair.mjs run <kind> --root <root> --reason \"<one line>\"" };
  // C71-P: every fault of the call is collected and refused together (RR-ARGS), with the usage line of the called kind.
  const flags = {}, positional = [], problems = [];
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith("--")) { positional.push(token); continue; }
    const name = token.slice(2);
    if (BOOLEAN_FLAGS.has(name)) { if (flags[name]) problems.push(`--${name} given twice`); flags[name] = true; continue; }
    if (!VALUE_FLAGS.has(name)) { problems.push(`unknown argument ${token.slice(0, 40)}`); continue; }
    const value = rest[index + 1];
    if (typeof value !== "string" || value.startsWith("--") || Object.hasOwn(flags, name)) { problems.push(`--${name} needs one value`); if (typeof value === "string" && !value.startsWith("--")) index += 1; continue; }
    flags[name] = value; index += 1;
  }
  if (kind === "move-aside" && flags["no-goldfish-running"] !== true) problems.push("move-aside needs --no-goldfish-running (you assert that no Goldfish or other authority operation runs)");
  if (kind !== "move-aside" && kind !== "heal" && kind !== "stale-record-aside" && flags["no-goldfish-running"]) problems.push("--no-goldfish-running belongs to move-aside and heal only, besides stale-record-aside");
  if (kind !== "stale-record-aside" && flags["older-than-days"] !== undefined) problems.push("--older-than-days belongs to stale-record-aside only");
  if (kind !== "slice-cancel" && (flags.started || flags.class !== undefined)) problems.push("--class and --started belong to slice-cancel only");
  if (kind !== "slice-cancel" && positional.length) problems.push(`unexpected argument ${positional[0].slice(0, 40)}`);
  if (kind === "slice-cancel" && positional.length !== 1) problems.push("slice-cancel needs exactly one <slice id>");
  if (problems.length > 0) return { error: problems.join("; ") };
  return { request: { kind, root: flags.root, reason: flags.reason, sliceId: positional[0], cancelClass: flags.class, started: flags.started === true, noGoldfishRunning: flags["no-goldfish-running"] === true, olderThanDays: flags["older-than-days"] } };
}

export function runRoutineRepairCli(argv, out = (text) => process.stdout.write(text), deps = {}) {
  const emit = (value, code) => { out(`${JSON.stringify(value)}\n`); return code; };
  const [verb, ...rest] = argv;
  if (verb === "list" && rest.length === 0) return emit({ schema: ROUTINE_REPAIR_LIST_SCHEMA, repairs: ROUTINE_REPAIRS }, 0);
  if (verb !== "run") return emit({ schema: ROUTINE_REPAIR_RECORD_SCHEMA, status: "refused", code: "RR-ARGS", reason: "usage: routine-repair.mjs list | run <kind> --root <root> --reason \"<one line>\"" }, 2);
  const parsed = parseRun(rest);
  if (parsed.error) {
    // A kind the list does not know gets the typed outside-list answer, not a usage error.
    if (typeof rest[0] === "string" && !rest[0].startsWith("--") && !ROUTINE_REPAIRS.some((row) => row.kind === rest[0])) {
      const { result, exit } = runRoutineRepair({ kind: rest[0] }, deps);
      return emit(result, exit);
    }
    return emit(withUsage({ schema: ROUTINE_REPAIR_RECORD_SCHEMA, status: "refused", code: "RR-ARGS", reason: parsed.error }, rest[0]), 2);
  }
  const { result, exit } = runRoutineRepair(parsed.request, deps);
  return emit(withUsage(parsed.request.kind === "stale-record-aside" ? compactMoved(result) : result, parsed.request.kind), exit);
}

// C71-P: an argument refusal carries the usage line of the kind that was called (the ledger line of the run is unchanged).
const ARGUMENT_CODES = new Set(["RR-ARGS", "RR-REASON-REQUIRED", "RR-NO-GOLDFISH-RUNNING", "RR-OLDER-THAN-DAYS"]);
function withUsage(result, kind) {
  const usage = ROUTINE_REPAIRS.find((row) => row.kind === kind)?.usage;
  return ARGUMENT_CODES.has(result?.code) && usage !== undefined ? { ...result, usage } : result;
}

// C70-B: the per-file `moved` list of stale-record-aside (one line per record, twice with movedRecords) is printed as the aside directory and a count when every entry lies
// in that one directory; the full list stays in the ledger line of the run.
function compactMoved(result) {
  const moved = result?.moved;
  if (!Array.isArray(moved) || moved.length === 0) return result;
  const dirs = new Set(moved.map((row) => String(row?.to ?? "").split("/").slice(0, -1).join("/")));
  if (dirs.size !== 1 || [...dirs][0] === "") return result;
  const { moved: ignored, ...rest } = result;
  return { ...rest, asideDir: [...dirs][0], movedCount: moved.length };
}

// C69-I3: the real dispatch-record, governed-queue and briefing readers pull in the native-goldfish host state, so only a direct run of stale-record-aside loads them; a library
// call of the kind injects its own (`deps.queueFn`, `deps.parseBriefing`) or is refused RR-READERS-UNAVAILABLE.
async function loadStaleRecordReaders() {
  try {
    const [{ resolveGovernedItemQueue }, { parseNativeGoldfishBriefing }, { readDispatchRecordLiveness }] = await Promise.all([import("../lib/native-goldfish-host-state.mjs"), import("../lib/native-goldfish-host-return.mjs"), import("../lib/dispatch-record-liveness.mjs")]);
    const queueFn = (root) => {
      const governed = resolveGovernedItemQueue({ root });
      if (governed.status === "required") return { ids: new Set(governed.normalized.slices.map((row) => row.id)) };
      if (governed.status === "not-applicable") return { ids: new Set() };
      throw new Error(`governed queue ${governed.status}${governed.code ? ` ${governed.code}` : ""}`);
    };
    return { livenessFn: (root) => readDispatchRecordLiveness(root), queueFn, parseBriefing: parseNativeGoldfishBriefing };
  } catch { return {}; }
}

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  (argv[0] === "run" && argv[1] === "stale-record-aside" ? loadStaleRecordReaders() : Promise.resolve({})).then((readers) => { process.exitCode = runRoutineRepairCli(argv, undefined, readers); });
}
