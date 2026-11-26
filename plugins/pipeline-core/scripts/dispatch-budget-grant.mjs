#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * dispatch-budget-grant.mjs -- the ORCHESTRATOR's sanctioned way to grant extra
 * working calls to ONE dispatched agent that handed back at its budget
 * checkpoint (PO decision 2026-10-05, ALFRED-BUDGET-20261005).
 *
 *   node dispatch-budget-grant.mjs --agent-id <id> --extra <1..80> --reason <text> [--root <repo>]
 *
 * The grant is a closed-shape, digest-chained, append-only record under the
 * git common dir of the repository it runs in:
 *   <git-common-dir>/agent-pipeline/dispatch-budget/grants/<agentId>.json
 * `guard-dispatch-budget.mjs` adds the granted calls to that agent's working cap,
 * bounded so working + closing calls stay at least one below the agent
 * definition's `maxTurns`. A dispatched agent can never reach this script or the
 * grant store: the same guard refuses any non-orchestrator call that names them.
 * The script only grants for an agent whose counter already exists (a typo'd id
 * grants nothing), refuses past the agent's headroom, and refuses a second
 * grant for the same agent only when the existing record does not verify. Grants are repeatable without a count limit (D191); the same agent is resumed with SendMessage after each grant.
 *
 * The success result carries `continuationMessage`: the budget-only sentence the orchestrator sends the child, which tells it to make
 * one read-only tool call first and to continue only after the hook's DISPATCH-BUDGET-GRANT notice (PF-64).
 *
 * Exit 0 + one JSON object on stdout when granted; exit 2 + one
 * `DISPATCH-BUDGET-GRANT-REFUSED: <code>: <message>` line on stderr otherwise.
 * One orchestrator at a time is the contract: there is no cross-process lock, a
 * lost concurrent update fails the digest chain and is refused on the next read.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import {
  MAX_GRANT_EXTRA_PER_CALL,
  REPAIR_RESERVE_CALLS,
  appendGrant,
  dispatchGrantHeadroom,
  dispatchWorkingCap,
  effectiveDispatchWorkingCap,
  isValidGrantAgentId,
  validateGrantRecord,
} from "../lib/dispatch-budget-core.mjs";
import { REPAIR_GRANT_EXTRA, criticRepairCode, criticRepairText, criticResumeText } from "../lib/dispatch-budget-notice.mjs";

// C33-CRR1: a repair resume is an ordinary grant whose recorded reason is exactly one code of the closed set of the notice library. The repair grant adds the fixed small number of calls
// only, goes to a Critic only, and is recorded at most once per agent; any other reason that starts with the code family prefix is refused rather than taken as free text.
const REPAIR_FAMILY_PREFIX = "CSM-CHILD-";
const CRITIC_COUNTER_TYPE = /^(?:pipeline-core:)?critic(?:-high-risk)?$/u;

const REFUSAL_PREFIX = "DISPATCH-BUDGET-GRANT-REFUSED";
const MAX_FILE_BYTES = 32768;
const KNOWN_FLAGS = new Set(["--agent-id", "--extra", "--reason", "--root"]);

class Refusal extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function parseArgs(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    if (!KNOWN_FLAGS.has(flag)) throw new Refusal("unknown-argument", `unknown argument ${JSON.stringify(flag)}`);
    if (values.has(flag)) throw new Refusal("duplicate-argument", `${flag} given twice`);
    const value = argv[index + 1];
    if (typeof value !== "string") throw new Refusal("missing-value", `${flag} needs a value`);
    values.set(flag, value);
  }
  for (const required of ["--agent-id", "--extra", "--reason"]) {
    if (!values.has(required)) throw new Refusal("missing-argument", `${required} is required`);
  }
  const agentId = values.get("--agent-id");
  if (!isValidGrantAgentId(agentId)) throw new Refusal("agent-id-invalid", "--agent-id must be one exact agent id ([A-Za-z0-9_-], up to 128 characters)");
  const extraText = values.get("--extra");
  const extra = /^[0-9]{1,3}$/u.test(extraText) ? Number(extraText) : NaN;
  if (!Number.isSafeInteger(extra) || extra < 1 || extra > MAX_GRANT_EXTRA_PER_CALL) {
    throw new Refusal("extra-out-of-range", `--extra must be an integer from 1 to ${MAX_GRANT_EXTRA_PER_CALL}`);
  }
  return { agentId, extra, reason: values.get("--reason"), root: values.get("--root") ?? null };
}

function resolveCommonDir(root, dependencies) {
  const execFileSyncFn = dependencies.execFileSyncFn ?? execFileSync;
  try {
    const out = String(execFileSyncFn("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    })).trim();
    return out === "" ? null : out;
  } catch {
    return null;
  }
}

function readJson(path, what) {
  let text;
  try { text = readFileSync(path, "utf8"); } catch { throw new Refusal(`${what}-unreadable`, `${what} file could not be read`); }
  if (Buffer.byteLength(text, "utf8") > MAX_FILE_BYTES) throw new Refusal(`${what}-oversized`, `${what} file is oversized`);
  try { return JSON.parse(text); } catch { throw new Refusal(`${what}-malformed`, `${what} file is not valid JSON`); }
}

/**
 * Grants `extra` calls to `agentId`. Returns the result object; throws nothing
 * for policy refusals (they come back as `{ status: "refused", code, message }`).
 */
export function grantDispatchBudget(argv, dependencies = {}) {
  try {
    const args = parseArgs(argv);
    const repairCode = criticRepairCode(args.reason);
    if (repairCode === null && args.reason.startsWith(REPAIR_FAMILY_PREFIX)) {
      throw new Refusal("repair-code-unknown", `the reason ${JSON.stringify(args.reason.slice(0, 60))} starts with ${REPAIR_FAMILY_PREFIX} but is not exactly one code of the repair set; a repair resume uses the code that critic-split-merge printed, unchanged`);
    }
    if (repairCode !== null && args.extra !== REPAIR_GRANT_EXTRA) {
      throw new Refusal("repair-extra-not-fixed", `a repair resume (${repairCode}) is granted with exactly --extra ${REPAIR_GRANT_EXTRA}; a larger grant is an ordinary budget grant with its own reason`);
    }
    const root = args.root ?? dependencies.cwd ?? process.cwd();
    const commonDir = resolveCommonDir(root, dependencies);
    if (commonDir === null) throw new Refusal("git-common-dir-unresolved", "no git common directory resolves from the working directory");
    const budgetDir = join(commonDir, "agent-pipeline", "dispatch-budget");
    const counterFile = join(budgetDir, `${args.agentId}.json`);
    if (!existsSync(counterFile)) throw new Refusal("agent-counter-missing", "no budget counter exists for that agent id; the agent never ran under the budget guard here. Only a Claude dispatch has a per-agent counter. On Codex and Antigravity nothing counts the budget (the briefing says so), so there is nothing to grant: let the child finish or stop with its interim report, commit the verified partial state, and dispatch the remainder as a new task. Check the agent id against the Agent call's result when the runner is Claude");
    const counter = readJson(counterFile, "counter");
    if (counter?.agentId !== args.agentId || !Number.isSafeInteger(counter.maxTurns) || !Number.isSafeInteger(counter.baseCalls) || !Number.isSafeInteger(counter.workingCap)) {
      throw new Refusal("counter-unbound", "the agent's counter is not bound to this agent id");
    }
    if (repairCode !== null && !CRITIC_COUNTER_TYPE.test(String(counter.agentType ?? ""))) {
      throw new Refusal("repair-not-critic", "a repair resume is granted only to a Critic; this agent's counter is not a Critic's, so use an ordinary budget grant with its own reason");
    }
    // The small-role lane already spends maxTurns - closing allowance; nothing is left to grant.
    const tierCap = dispatchWorkingCap(counter.maxTurns);
    const headroom = tierCap === null || counter.workingCap > tierCap ? 0 : dispatchGrantHeadroom(counter.baseCalls, counter.maxTurns);
    const grantFile = join(budgetDir, "grants", `${args.agentId}.json`);
    // D191: grants are repeatable. A record that does not verify is still refused as unverifiable (and left untouched);
    // a verified record is extended, and the single ceiling maxTurns - 6 bounds the total granted.
    let existingRecord = null;
    let alreadyGranted = 0;
    let alreadyRepair = 0;
    if (existsSync(grantFile)) {
      existingRecord = readJson(grantFile, "grant-record");
      const checked = validateGrantRecord(existingRecord, args.agentId);
      if (!checked.ok) throw new Refusal(checked.code, "the existing grant record does not verify; it is left untouched");
      alreadyGranted = checked.totalExtra;
      alreadyRepair = checked.repairExtra ?? 0;
      if (repairCode !== null && Array.isArray(existingRecord.grants) && existingRecord.grants.some((entry) => criticRepairCode(entry?.reason) !== null)) {
        throw new Refusal("repair-already-granted", "this Critic already had its one repair resume; dispatch the same entry again from the Critic template as a fresh Critic");
      }
    }
    const remainingHeadroom = Math.max(0, headroom - alreadyGranted);
    // C33A (PO tile 2026-11-21): the one repair resume of a Critic is paid from the fixed reserve above the grant ceiling, so a Critic that
    // spent its whole headroom can still re-issue its final message; an ordinary grant keeps the headroom bound.
    const limit = repairCode === null || tierCap === null || counter.workingCap > tierCap ? remainingHeadroom : remainingHeadroom + REPAIR_RESERVE_CALLS;
    if (args.extra > limit) {
      throw new Refusal("grant-exceeds-headroom", `${args.extra} more call(s) would exceed this agent's headroom (remaining headroom ${remainingHeadroom}${repairCode === null ? "" : `, repair reserve ${REPAIR_RESERVE_CALLS}`}; working cap plus closing allowance must stay below maxTurns ${counter.maxTurns})`);
    }
    const grantedAt = (dependencies.nowFn ?? (() => new Date().toISOString()))();
    const appended = appendGrant({ record: existingRecord, agentId: args.agentId, extra: args.extra, reason: args.reason, grantedAt });
    if (!appended.ok) throw new Refusal(appended.code, "the grant arguments or existing record were refused by policy");
    mkdirSync(dirname(grantFile), { recursive: true, mode: 0o700 });
    const temporary = `${grantFile}.${process.pid}-${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, `${JSON.stringify(appended.record, null, 2)}\n`, { flag: "wx", mode: 0o600 });
      renameSync(temporary, grantFile);
    } catch {
      try { unlinkSync(temporary); } catch { /* best effort */ }
      throw new Refusal("grant-write-failed", "the grant record could not be written");
    }
    const readBack = validateGrantRecord(readJson(grantFile, "grant-record"), args.agentId);
    if (!readBack.ok || readBack.totalExtra !== appended.record.totalExtra) throw new Refusal("grant-readback-mismatch", "the written grant record does not verify on read-back");
    return {
      status: "granted",
      result: {
        schema: "pipeline.dispatch-budget-grant-result.v1",
        status: "granted",
        agentId: args.agentId,
        extra: args.extra,
        totalExtra: appended.record.totalExtra,
        workingCapBefore: effectiveDispatchWorkingCap(counter.baseCalls, counter.maxTurns, alreadyGranted, alreadyRepair),
        workingCapAfter: effectiveDispatchWorkingCap(counter.baseCalls, counter.maxTurns, appended.record.totalExtra, alreadyRepair + (repairCode === null ? 0 : args.extra)),
        digest: appended.record.digest,
        // The one text the budget hook admits to a Critic: the repair text for a repair reason, the ordinary resume text (byte-identical to before) otherwise.
        continuationMessage: repairCode !== null ? criticRepairText({ digest: appended.record.digest, code: repairCode }) : criticResumeText({ digest: appended.record.digest }),
      },
    };
  } catch (error) {
    if (error instanceof Refusal) return { status: "refused", code: error.code, message: error.message };
    return { status: "refused", code: "grant-internal-error", message: "unexpected failure; no grant was recorded" };
  }
}

// G20-73: a dispatcher's first reflex is --help; answer it instead of refusing it as an unknown argument.
export const GRANT_USAGE = "usage: node dispatch-budget-grant.mjs --agent-id <id> --extra <1..80> --reason <text> [--root <repo>]\n"
  + "Grants extra working calls to one dispatched Claude agent that handed back at its budget checkpoint; resume the same agent with SendMessage afterwards.\n"
  + "The checkpoint notice gives the child the exact GRANT-COMMAND line (agent id and the remaining headroom); run that line verbatim. "
  + "--extra above the remaining headroom (working cap plus closing allowance stay below the agent's maxTurns) is refused.\n";

export function isHelpRequest(argv) {
  return argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h");
}

if (isDirectInvocation(import.meta.url)) {
  if (isHelpRequest(process.argv.slice(2))) {
    process.stdout.write(GRANT_USAGE);
    process.exit(0);
  }
  const outcome = grantDispatchBudget(process.argv.slice(2));
  if (outcome.status === "granted") {
    process.stdout.write(`${JSON.stringify(outcome.result)}\n`);
    process.exit(0);
  }
  process.stderr.write(`${REFUSAL_PREFIX}: ${outcome.code}: ${outcome.message}\n`);
  process.exit(2);
}
