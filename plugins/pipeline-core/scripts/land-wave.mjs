#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * land-wave.mjs -- one landing command per finished wave of Goldfish slices (C70 G8 / X3).
 *
 *   plan  --root <repo> --wave <manifest file>                              writes nothing: no file, no git write, no record, no lock
 *   apply --root <repo> --wave <manifest file> --expect-sha256 <waveSha256>   lands every finished member serially (C70-J, below)
 *
 * The manifest is a JSON file under scratch/ (`pipeline.land-wave-manifest.v1`): `{ schema, members: [{ dispatchId, briefing, handback?, branch? }] }` in landing
 * order; briefing and hand-back are repository-relative paths under scratch/, evidence/ or specs/. Each member is classified by the readers that already exist:
 * `host-committed` (the stop outcome the host stop wrote: lib/native-goldfish-stop-outcome.mjs, with its commit inside candidate..HEAD), `already-landed` (the
 * `Dispatch: <id> (goldfish)` commit exists after the candidate: findLandedCommit of goldfish-host-commit-recover.mjs), `checkpoint`, `stop-failed`,
 * `still-running` (lib/running-goldfish-scope.mjs), `needs-integrate` (an Antigravity branch: the plan of agy-native-integrate.mjs) and `unknown` (no reader knows it).
 * `evidence` is `host-observed` only when that stop outcome says so, `attested` for an orchestrator-attested dispatch record, else `none`.
 * Preflight refusals: a staged index (LW-STAGED), foreign dirt on a path of a member that needs no result from the tree (LW-FOREIGN-DIRT; the result of a checkpoint,
 * stop-failed or unknown member in the tree is its own), and a running dispatch outside the wave whose scope overlaps a member that still has to land (LW-RUNNING-SCOPE-OVERLAP).
 * `waveSha256` binds HEAD and, in order, each member's dispatch id, branch tip, briefing digest, hand-back digest and allowed paths.
 * Output: one JSON document `pipeline.land-wave-plan.v1`, one line per member. Exit 0 ready, 2 refused or usage.
 * C73 S7: `--dispatch <id>` (repeatable, landing order = argument order, 1..50) stands in for `--wave <manifest file>`, for plan and apply alike: each member's briefing is the one file under
 * scratch/ (briefing-<id>.md or <name>.briefing.md) whose own block names the id and agrees with a pending binding that still exists; a member names no hand-back path (its hand-back is the one its stop or checkpoint recorded).
 * `plan` prints the derived manifest as a `manifest` field; a member that does not resolve is refused per member (LW-BRIEFING-UNRESOLVED / LW-BRIEFING-AMBIGUOUS) with `--wave` as the repair. The digest rules are unchanged.
 *
 * `apply` (C70-J) recomputes the plan and refuses LW-WAVE-DRIFT (nothing written) when its digest differs; HEAD moves with every landing, so a repeat run plans
 * again and passes the new digest. It then walks the members in order in this one process, each on the HEAD the previous landing made: host-committed and
 * already-landed members are only reported (no git write); a checkpoint or stop-failed member goes through the plan and apply of goldfish-host-commit-recover.mjs
 * (the record route when the manifest names a hand-back); a needs-integrate member goes through findLandedCommit, then the plan and apply of agy-native-integrate.mjs
 * (authorship kept when the plan allows it, else the patch route with the record); still-running and unknown members are skipped. A member the plan or its landing
 * refused is reported with the code and skipped; changes outside the member's paths and outside scratch/ and evidence/ that appear after a landing stop the loop
 * (LW-NEW-FOREIGN-DIRT). Evidence: no host-observed record is ever written here; the records the re-used functions write stay orchestrator-attested and the receipt
 * says per member host-observed | attested | none. When the loop was not stopped and this run landed a member, apply runs the routine-repair heal itself (C72 W2-S1, C20: it retires the settled pending states; `heal` in the receipt, its command printed only when it did not run or did not finish); the pipeline-owned commit is printed as a `next` line, never run.
 * Output: `pipeline.land-wave.v1`, one line per member and per next entry. Exit 0 when every member is landed or already landed, else 2.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { readNativeGoldfishStopHandback } from "../lib/native-goldfish-host-finalizer.mjs";
import { hostCommitWaitCommand, readNativeGoldfishStopOutcome, readNativeGoldfishStopOutcomeHandback } from "../lib/native-goldfish-stop-outcome.mjs";
import { runningGoldfishDispatches, scopesTouch } from "../lib/running-goldfish-scope.mjs";
import { runRoutineRepair } from "../lib/routine-repair.mjs";
import { attestedInputPath, readAttestedBriefingBlock, runAttestedRequest } from "./dispatch-record-write.mjs";
import { apply as recoverApply, findLandedCommit, normalizePath, plan as recoverPlan, readPendingBindings } from "./goldfish-host-commit-recover.mjs";
import { apply as integrateApply, plan as integratePlan } from "./agy-native-integrate.mjs";

export const PLAN_SCHEMA = "pipeline.land-wave-plan.v1";
export const RECEIPT_SCHEMA = "pipeline.land-wave.v1";
export const MANIFEST_SCHEMA = "pipeline.land-wave-manifest.v1";
const USAGE = "Usage: land-wave.mjs plan --root <repo> --wave <manifest file>\n"
  + "       land-wave.mjs apply --root <repo> --wave <manifest file> --expect-sha256 <waveSha256 that plan printed>\n"
  + "       land-wave.mjs plan|apply --root <repo> --dispatch <dispatch id> [--dispatch <dispatch id> ...] [--expect-sha256 <waveSha256>]  (instead of --wave: landing order = argument order, 1..50 ids; plan prints the derived manifest)\n"
  + "plan classifies every member of a finished wave and prints the receipt, writing nothing; apply lands every finished member serially and prints the receipt. The manifest is a JSON file under scratch/:\n"
  + `{"schema":"${MANIFEST_SCHEMA}","members":[{"dispatchId":"<id>","briefing":"<path>","handback":"<path, optional>","branch":"<subagent-..., optional>"}]} in landing order.`;
const DISPATCH = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u;
const BRANCH = /^subagent-[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/u;
const OID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;
const MAX_BYTES = 2 * 1024 * 1024, MAX_MEMBERS = 50;
const MEMBER_KEYS = new Set(["dispatchId", "briefing", "handback", "branch"]);
const EPOCH = new Date(0).toISOString();
// Classes whose finished result is NOT expected in the working tree (dirt on their paths is foreign), and classes that still have to land (a landing commit moves HEAD).
const NOT_IN_TREE = new Set(["host-committed", "already-landed", "needs-integrate"]);
const TO_LAND = new Set(["checkpoint", "stop-failed", "needs-integrate", "unknown"]);
const RECOVER = fileURLToPath(new URL("./goldfish-host-commit-recover.mjs", import.meta.url));
const INTEGRATE = fileURLToPath(new URL("./agy-native-integrate.mjs", import.meta.url));
const ROUTINE_REPAIR = fileURLToPath(new URL("./routine-repair.mjs", import.meta.url));
const COMMIT_OWNED = fileURLToPath(new URL("./commit-pipeline-owned.mjs", import.meta.url));
const HEX64 = /^[a-f0-9]{64}$/u;
// Where a landing itself writes (commit messages, attested requests, dispatch records): never "new foreign dirt".
const OUTPUT_FOLDERS = ["scratch/", "evidence/"];

const sha = (value) => createHash("sha256").update(value).digest("hex");
const shellWord = (value) => (/^[A-Za-z0-9_@%+=:,./-]+$/u.test(value) ? value : JSON.stringify(value));
const command = (script, ...args) => ["node", script, ...args].map(shellWord).join(" ");
// GIT_OPTIONAL_LOCKS=0: a read never refreshes the index.
const git = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", shell: false, timeout: 30_000, maxBuffer: 1 << 24, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
  return { ok: r.status === 0, out: String(r.stdout ?? "") };
};
const isAncestor = (root, older, newer) => git(root, ["merge-base", "--is-ancestor", older, newer]).ok;
const refusal = (code, dispatchId, message) => ({ code, dispatchId, message });

/** The wave's ordered tuples as one digest (exported so that each input's effect is testable without a briefing in between). */
export function waveDigest({ head, members }) {
  return sha(JSON.stringify({ head, members: members.map((m) => ({ dispatchId: m.dispatchId, tip: m.tip ?? null, briefingSha256: m.briefingSha256 ?? null,
    handbackSha256: m.handbackSha256 ?? null, allowedPaths: m.allowedPaths ?? [] })) }));
}

/** Strict argv: the verb `plan` or `apply`, then --root once and ONE of --wave (once) or --dispatch (once per id, landing order = argument order); apply also --expect-sha256. Every defect is collected, so one call names them all. */
export function parseArgs(argv) {
  const errors = [], out = { verb: null, root: null, wave: null, dispatch: null, expect: null };
  const [verb, ...flags] = argv;
  if (verb !== "plan" && verb !== "apply") errors.push(`${verb === undefined ? "missing verb" : `unknown verb ${verb}`}: only plan and apply are available`); else out.verb = verb;
  const keys = { "--root": "root", "--wave": "wave", ...(verb === "apply" ? { "--expect-sha256": "expect" } : {}) };
  for (let i = 0; i < flags.length; i += 1) {
    const flag = flags[i], key = keys[flag] ?? null;
    // C73 S7: --dispatch <id> is repeatable; the manifest is derived from the ids (see resolveDispatchMembers).
    if (flag === "--dispatch") {
      const id = flags[i + 1];
      if (id === undefined || id === "" || id.startsWith("--") || /[\u0000-\u001f\u007f]/u.test(id)) errors.push("flag --dispatch needs one value");
      else if (!DISPATCH.test(id)) { errors.push(`--dispatch needs a dispatch id (letters, digits, . _ -), not ${JSON.stringify(id.slice(0, 40))}`); i += 1; }
      else if (out.dispatch?.includes(id)) { errors.push(`dispatch id ${id} appears twice`); i += 1; }
      else { out.dispatch = [...(out.dispatch ?? []), id]; i += 1; }
      continue;
    }
    // C72 W1-B (C43): the help calls the file a manifest, so --manifest is the natural wrong guess; name the flag that takes it, and skip its value.
    if (flag === "--manifest") { errors.push("unknown flag --manifest: the manifest file is passed as --wave <manifest file>"); if (flags[i + 1] !== undefined && !flags[i + 1].startsWith("--")) i += 1; continue; }
    if (key === null) { errors.push(flag.startsWith("-") ? `unknown flag ${flag}` : `unexpected argument ${flag}`); continue; }
    const value = flags[i + 1];
    if (value === undefined || value === "" || value.startsWith("--") || /[\u0000-\u001f\u007f]/u.test(value)) errors.push(`flag ${flag} needs one value`);
    else if (out[key] !== null) { errors.push(`repeated flag ${flag}`); i += 1; } else { out[key] = value; i += 1; }
  }
  for (const [key, flag] of [["root", "--root"], ...(verb === "apply" ? [["expect", "--expect-sha256"]] : [])]) if (out[key] === null && !errors.some((e) => e.includes(flag))) errors.push(`${flag} is required`);
  if (out.wave !== null && out.dispatch !== null) errors.push("--wave and --dispatch are alternatives: pass the manifest file or the dispatch ids, not both");
  else if (out.wave === null && out.dispatch === null && !errors.some((e) => e.includes("--wave") || e.includes("--dispatch"))) errors.push("--wave <manifest file> or --dispatch <id> is required");
  if (out.dispatch !== null && out.dispatch.length > MAX_MEMBERS) errors.push(`--dispatch takes 1..${MAX_MEMBERS} dispatch ids`);
  if (out.expect !== null && !HEX64.test(out.expect)) errors.push("--expect-sha256 needs the 64-hex waveSha256 that plan printed");
  return errors.length > 0 ? { errors } : out;
}

/** A bounded regular file inside the root, given as a repository-relative path; `{ error }` otherwise. */
function readInside(root, value, label, prefix = null) {
  try {
    const rel = attestedInputPath(value, label);
    if (prefix !== null && !rel.startsWith(prefix)) throw new Error(`${label} must be under ${prefix}`);
    const absolute = realpathSync(join(root, rel));
    if (!absolute.startsWith(`${root}${sep}`)) throw new Error(`${label} resolves outside the repository`);
    const info = statSync(absolute);
    if (!info.isFile() || info.size === 0 || info.size > MAX_BYTES) throw new Error(`${label} is not a bounded non-empty file`);
    return { rel, bytes: readFileSync(absolute) };
  } catch (error) { return { error: `${label} ${String(value).slice(0, 120)}: ${String(error?.message ?? error).split("\n")[0].slice(0, 160)}` }; }
}

function parseManifest(bytes) {
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); } catch { return { error: "the manifest is not JSON" }; }
  if (value?.schema !== MANIFEST_SCHEMA || !Array.isArray(value.members) || value.members.length < 1 || value.members.length > MAX_MEMBERS) return { error: `the manifest needs schema ${MANIFEST_SCHEMA} and 1..${MAX_MEMBERS} members` };
  const seen = new Set();
  for (const m of value.members) {
    if (!m || typeof m !== "object" || Array.isArray(m) || Object.keys(m).some((key) => !MEMBER_KEYS.has(key)) || !DISPATCH.test(m.dispatchId ?? "") || typeof m.briefing !== "string"
      || (m.handback !== undefined && typeof m.handback !== "string") || (m.branch !== undefined && typeof m.branch !== "string")) return { error: "a member is not { dispatchId, briefing, handback?, branch? }" };
    if (seen.has(m.dispatchId)) return { error: `dispatch id ${m.dispatchId} appears twice` };
    seen.add(m.dispatchId);
  }
  return { members: value.members };
}

// C73 S7: no path to the briefing of a Claude or Antigravity dispatch is recorded anywhere (the pending state keeps only the binding: id, candidate, allowed paths; the Codex by-reference
// record is the one stored path and covers Codex only), so a briefing is IDENTIFIED by its own host-commit block. A candidate is a file directly under scratch/ named briefing-<id>.md
// (the name the recovery sentences use) or <name>.briefing.md (the default of prepare-dispatch), at most MAX_BRIEFING_SCAN of them, whose block names the id and, where a pending state
// still binds the id, carries that binding's candidate commit and allowed paths (a leftover of an earlier attempt of a reused id does not). Exactly one must remain.
const BRIEFING_NAME = /^(?:briefing-.+|.+\.briefing)\.md$/u;
const MAX_BRIEFING_SCAN = 500;
const REPAIR_WITH_WAVE = "name this member in a manifest file under scratch/ and use --wave <manifest file>";

function resolveDispatchMembers(root, commonDir, ids) {
  let names = [];
  try { names = readdirSync(join(root, "scratch")).filter((name) => BRIEFING_NAME.test(name)).sort(); } catch { /* no scratch/ folder: nothing resolves */ }
  const capped = names.length > MAX_BRIEFING_SCAN;
  const blocks = [];
  for (const name of names.slice(0, MAX_BRIEFING_SCAN)) {
    const file = readInside(root, `scratch/${name}`, "briefing");
    if (file.error) continue;
    try { blocks.push({ rel: file.rel, block: readAttestedBriefingBlock(file.bytes) }); } catch { /* not a generated Goldfish briefing */ }
  }
  const bindings = readPendingBindings(commonDir);
  const same = (left, right) => JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
  return ids.map((dispatchId) => {
    const bound = bindings.filter((p) => p.dispatchId === dispatchId).sort((a, b) => b.createdAtMs - a.createdAtMs)[0] ?? null;
    const found = blocks.filter(({ block }) => block.dispatchId === dispatchId && (bound === null || (block.candidateCommit === bound.candidateCommit && same(block.allowedPaths, bound.allowedPaths))));
    if (found.length !== 1) {
      const why = found.length === 0 ? `no briefing under scratch/ names ${dispatchId}${bound === null ? "" : " with the candidate and allowed paths its pending state binds"}${capped ? ` (only the first ${MAX_BRIEFING_SCAN} briefing files were read)` : ""}`
        : `${found.length} briefings under scratch/ name ${dispatchId} (${found.map((entry) => entry.rel).slice(0, 4).join(", ")})`;
      return { dispatchId, unresolved: { code: found.length === 0 ? "LW-BRIEFING-UNRESOLVED" : "LW-BRIEFING-AMBIGUOUS", message: `${why}; ${REPAIR_WITH_WAVE}` } };
    }
    // No hand-back path: exactly the member of a manifest that names none. Its hand-back is the one its stop or checkpoint recorded (classify), so a leftover file of an earlier attempt can never replace it.
    return { dispatchId, briefing: found[0].rel };
  });
}

const attestedRecord = (root, id) => {
  const path = join(root, "evidence", `dispatch-record-${id}.json`);
  if (!existsSync(path)) return { present: false, attested: false };
  try { return { present: true, attested: JSON.parse(readFileSync(path, "utf8"))?.attestation?.assurance === "orchestrator-attested" }; } catch { return { present: true, attested: false }; }
};

/** The stop outcome of the newest attempt: not older than the pending state of this id, and a recorded commit must lie in candidate..HEAD (a reused id never earns host-observed). */
function pendingAfter(commonDir, id) {
  const created = Math.max(0, ...readPendingBindings(commonDir).filter((p) => p.dispatchId === id).map((p) => p.createdAtMs));
  return created > 0 ? new Date(created).toISOString() : EPOCH;
}
function stopOutcome(root, commonDir, id, candidate) {
  const stop = readNativeGoldfishStopOutcome({ commonDir, dispatchId: id, after: pendingAfter(commonDir, id) });
  if (stop?.status !== "authored-commit-recorded") return stop;
  return OID.test(stop.commit ?? "") && stop.commit !== candidate && isAncestor(root, candidate, stop.commit) && isAncestor(root, stop.commit, "HEAD") ? stop : null;
}

function classify({ root, commonDir, member, running }) {
  const id = member.dispatchId, common = { dispatchId: id, evidence: "none" };
  const bad = (code, message) => ({ ...common, class: "unknown", next: "repair the input named in the refusal, then plan again", refusals: [refusal(code, id, message)], facts: { dispatchId: id } });
  if (member.unresolved) return bad(member.unresolved.code, member.unresolved.message);
  const briefing = readInside(root, member.briefing, "briefing");
  if (briefing.error) return bad("LW-INPUT-UNREADABLE", briefing.error);
  let block;
  try { block = readAttestedBriefingBlock(briefing.bytes); } catch (error) { return bad("LW-INPUT-UNREADABLE", `briefing ${briefing.rel}: ${String(error?.message ?? error).split("\n")[0].slice(0, 160)}`); }
  // The digest reads only dispatchId, tip, the two digests and allowedPaths; the rest is what `apply` needs to land the member (never hashed, never printed).
  const facts = { dispatchId: id, tip: null, briefingSha256: sha(briefing.bytes), handbackSha256: null, allowedPaths: block.allowedPaths,
    candidate: block.candidateCommit, briefing: briefing.rel, handback: null, branch: member.branch ?? null };
  if (block.dispatchId !== id) return { ...bad("LW-DISPATCH-MISMATCH", `the manifest names ${id} but the briefing is for ${block.dispatchId}`), facts };
  const refusals = [];
  let handbackRel = null;
  if (member.handback !== undefined) {
    const handback = readInside(root, member.handback, "hand-back");
    if (handback.error) refusals.push(refusal("LW-INPUT-UNREADABLE", id, handback.error)); else { facts.handbackSha256 = sha(handback.bytes); handbackRel = handback.rel; facts.handback = handback.rel; }
  }
  if (member.branch !== undefined && BRANCH.test(member.branch)) { const tip = git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${member.branch}^{commit}`]); facts.tip = tip.ok ? tip.out.trim() : null; }
  const recover = (verb) => command(RECOVER, verb, "--root", root, "--dispatch-id", id, ...(handbackRel === null ? [] : ["--briefing", briefing.rel, "--handback", handbackRel]));
  const stop = stopOutcome(root, commonDir, id, block.candidateCommit);
  // C72 W4-S3 (item 7a): no hand-back path in the manifest, and the stop did not commit: the hand-back text the stop kept in its own stop-failure record stands in for the file (apply writes it; plan writes nothing).
  // C72 W5-B: a checkpoint writes no stop-failure record; its hand-back rides in the stop-outcome record itself (the same digest binding, the same file at apply).
  const recorded = member.handback !== undefined || stop === null || stop.status === "authored-commit-recorded" ? null
    : stop.status === "checkpoint-recorded" ? readNativeGoldfishStopOutcomeHandback({ commonDir, dispatchId: id, after: pendingAfter(commonDir, id) })
      : readNativeGoldfishStopHandback({ commonDir, dispatchId: id, after: pendingAfter(commonDir, id) });
  if (recorded !== null) { handbackRel = `scratch/handback-${id}.txt`; Object.assign(facts, { handbackSha256: sha(recorded), handback: handbackRel, handbackText: recorded }); }
  const landed = findLandedCommit(root, id, block.candidateCommit);
  const record = attestedRecord(root, id);
  const evidence = stop?.status === "authored-commit-recorded" ? "host-observed" : record.attested ? "attested" : "none";
  const done = (cls, next) => ({ dispatchId: id, class: cls, evidence, next, refusals, facts });
  if (stop?.status === "authored-commit-recorded") return done("host-committed", `none: host commit ${stop.commit.slice(0, 12)} is in`);
  if (landed !== null) return done("already-landed", `none: landed in ${landed.slice(0, 12)}${record.present || handbackRel === null ? "" : `; write the missing record with ${recover("plan")}`}`);
  if (stop?.status === "checkpoint-recorded") return done("checkpoint", `budget checkpoint, nothing committed: continue the child, cancel it, or land its diff with ${recorded === null ? "" : `(apply writes the hand-back the checkpoint recorded to ${handbackRel}) `}${recover("plan")}`);
  if (stop !== null) return done("stop-failed", `${stop.code}: ${recorded === null ? "" : `apply writes the hand-back the stop recorded to ${handbackRel}, then `}${recover("plan")}`);
  if (running.some((entry) => entry.dispatchId === id)) return done("still-running", hostCommitWaitCommand({ root, dispatchId: id, after: new Date().toISOString() }) ?? `wait for ${id} to stop (wait-host-commit.mjs)`);
  if (member.branch !== undefined) {
    const planned = integratePlan({ root, branch: member.branch, allowed: block.allowedPaths, expect: null });
    const cmd = command(INTEGRATE, "plan", "--root", root, "--branch", member.branch, ...block.allowedPaths.flatMap((p) => ["--allowed-path", p]));
    return done("needs-integrate", planned.status === "ready" ? cmd : `agy plan refused (${planned.code}: ${String(planned.refusals?.[0]?.message ?? "").slice(0, 160)}): ${cmd}`);
  }
  return done("unknown", `no stop outcome, no running dispatch and no branch: inspect the tree, then ${recover("plan")}`);
}

const MANIFEST_SCHEMA_EXAMPLE = `{"schema":"${MANIFEST_SCHEMA}","members":[{"dispatchId":"<id>","briefing":"scratch/<briefing>.md","branch":"<branch>"}]}`;

export function plan({ root: rootInput, wave, dispatch = null }) {
  // `root` and `details` (each member's classification and facts) are for `apply`; the printed plan (render) names neither.
  const result = (status, extra = {}) => ({ schema: PLAN_SCHEMA, status, waveSha256: null, head: null, members: [], refusals: [], root: null, details: [], ...extra });
  let root;
  try { root = realpathSync(resolve(rootInput)); } catch { return result("refused", { refusals: [refusal("LW-ROOT", null, "the root is not readable")] }); }
  const commonDir = resolveGitCommonDir(root), head = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (!commonDir || !head.ok) return result("refused", { refusals: [refusal("LW-NOT-A-REPOSITORY", null, "the root is not a git repository with a HEAD")] });
  const headSha = head.out.trim();
  // C73 S7: `--dispatch` derives the members from the ids instead of reading a manifest file; nothing is written for it.
  const derived = Array.isArray(dispatch) && dispatch.length > 0;
  const file = derived ? null : readInside(root, wave, "manifest", "scratch/");
  const manifest = derived ? { members: resolveDispatchMembers(root, commonDir, dispatch) } : file.error ? { error: file.error } : parseManifest(file.bytes);
  if (manifest.error) {
    return result("refused", {
      head: headSha,
      refusals: [refusal("LW-MANIFEST-INVALID", null, `${manifest.error}. Expected JSON schema: ${MANIFEST_SCHEMA_EXAMPLE} — or pass --dispatch <id> (repeatable) instead of --wave`)],
    });
  }

  const ids = new Set(manifest.members.map((m) => m.dispatchId));
  // Running dispatches outside the wave whose latest stop is not a budget checkpoint (a checkpointed child awaits a decision and executes nothing).
  const running = runningGoldfishDispatches({ root });
  const outside = running.filter((entry) => !ids.has(entry.dispatchId) && readNativeGoldfishStopOutcome({ commonDir, dispatchId: entry.dispatchId, after: EPOCH })?.status !== "checkpoint-recorded");
  const analysed = manifest.members.map((member) => classify({ root, commonDir, member, running }));
  const refusals = analysed.flatMap((m) => m.refusals);
  const staged = git(root, ["diff", "--cached", "--name-only"]);
  if (!staged.ok || staged.out.trim() !== "") refusals.unshift(refusal("LW-STAGED", null, staged.ok ? `something is staged: ${staged.out.trim().split("\n").slice(0, 5).join(", ")}` : "git could not read the index"));
  for (const m of analysed) {
    const paths = (m.facts.allowedPaths ?? []).map((p) => normalizePath(root, p)).filter((p) => p !== null);
    if (paths.length === 0) continue;
    if (NOT_IN_TREE.has(m.class)) {
      const dirt = git(root, ["--literal-pathspecs", "status", "--porcelain", "-z", "--untracked-files=all", "--", ...paths]);
      if (!dirt.ok) refusals.push(refusal("LW-STATUS-UNREADABLE", m.dispatchId, "git status failed on the member's paths"));
      else if (dirt.out !== "") refusals.push(refusal("LW-FOREIGN-DIRT", m.dispatchId, `changes on a path of ${m.dispatchId}, which needs nothing from the tree: ${dirt.out.split("\0").filter(Boolean).map((e) => e.slice(3)).slice(0, 5).join(", ")}`));
    }
    const clash = TO_LAND.has(m.class) ? outside.filter((entry) => entry.scope.some((reserved) => paths.some((path) => scopesTouch(reserved, path)))).map((entry) => entry.dispatchId).sort() : [];
    if (clash.length > 0) refusals.push(refusal("LW-RUNNING-SCOPE-OVERLAP", m.dispatchId, `running dispatch ${clash.join(", ")} reserves a path of ${m.dispatchId}; a landing moves HEAD under it`));
  }
  return result(refusals.length > 0 ? "refused" : "ready", { head: headSha, waveSha256: waveDigest({ head: headSha, members: analysed.map((m) => m.facts) }),
    members: analysed.map(({ dispatchId, class: cls, evidence, next }) => ({ dispatchId, class: cls, evidence, next })), refusals, root, details: analysed,
    ...(derived ? { manifest: { schema: MANIFEST_SCHEMA, members: manifest.members.filter((m) => !m.unresolved) } } : {}) });
}

/** The member's paths as the plan reads them (repository-relative; an unusable one is dropped). */
const ownPaths = (root, facts) => (facts.allowedPaths ?? []).map((p) => normalizePath(root, p)).filter((p) => p !== null);

/** The tree's changed paths (a rename counts by its new path), or null when git cannot say. */
function dirtyPaths(root) {
  const r = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (!r.ok) return null;
  const found = new Set(), parts = r.out.split("\0");
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i].length < 4) continue;
    found.add(parts[i].slice(3));
    if (parts[i][0] === "R" || parts[i][0] === "C") i += 1;
  }
  return found;
}

const failed = (code, message, note = {}) => ({ result: "refused", code: code ?? "LW-UNTYPED-REFUSAL", message: String(message ?? "").slice(0, 200), ...note });
const attestedIn = (value) => value?.record?.kind === "orchestrator-attested" && typeof value.record.sha256 === "string";

/** checkpoint / stop-failed with a diff: the recovery route's own plan, then its apply with the digest that plan printed (the record route when a hand-back is named). */
function landByRecover(root, d) {
  const f = d.facts;
  if (typeof f.handbackText === "string") {
    // The hand-back came from the stop's own record: the recovery route reads a file, so write exactly those bytes once; a file already there with other bytes is never overwritten.
    try {
      const target = join(root, f.handback);
      if (!existsSync(target)) { mkdirSync(join(root, "scratch"), { recursive: true }); writeFileSync(target, f.handbackText, "utf8"); }
      else if (readFileSync(target, "utf8") !== f.handbackText) return failed("LW-HANDBACK-FILE-DIFFERS", `${f.handback} holds other bytes than the hand-back the stop recorded; move it away or name it in the manifest`);
    } catch (error) { return failed("LW-INPUT-UNREADABLE", `${f.handback}: ${String(error?.message ?? error).split("\n")[0].slice(0, 160)}`); }
  }
  const options = { root, dispatchId: d.dispatchId, allowed: f.handback === null ? f.allowedPaths : [], paths: [], expect: null,
    briefing: f.handback === null ? null : f.briefing, handback: f.handback };
  const planned = recoverPlan(options);
  if (planned.status === "already-recovered") return { result: "already-landed", commit: planned.commit };
  if (planned.status !== "ready") return failed(planned.code, planned.refusals?.[0]?.message);
  const applied = recoverApply({ ...options, expect: planned.planSha256 });
  if (applied.status === "committed" || applied.status === "recorded") return { result: "landed", commit: applied.commit, attested: attestedIn(applied) };
  if (applied.status === "committed-record-failed") return { result: "landed", commit: applied.commit, code: applied.code, message: String(applied.refusals?.[0]?.message ?? "").slice(0, 200) };
  return failed(applied.code, applied.refusals?.[0]?.message);
}

/** The typed attested record over commits that the keep-authorship route landed (that route writes none itself): the same request the recovery route writes. */
function attestLanded(root, d, commits, noRedReason = null) {
  const request = `scratch/attested-${d.dispatchId}.json`;
  try {
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, request), `${JSON.stringify({ schema: "pipeline.dispatch-attested-request.v1", briefingPath: d.facts.briefing, handbackPath: d.facts.handback, commits, noRedReason: typeof noRedReason === "string" ? noRedReason : "recovery-landing-red-absent" }, null, 2)}\n`, "utf8");
    runAttestedRequest({ repoRoot: root, attestedRequestPath: request });
    return null;
  } catch (error) { return `${error?.code ?? "error"}: ${String(error?.message ?? error).split("\n")[0].slice(0, 160)}`; }
}

/** needs-integrate: findLandedCommit first (idempotence), then the integrate script's plan and apply back to back; authorship is kept whenever the plan says it can be. */
function landByIntegrate(root, d) {
  const f = d.facts, landed = findLandedCommit(root, d.dispatchId, f.candidate);
  if (landed !== null) return { result: "already-landed", commit: landed };
  const options = { root, branch: f.branch, allowed: f.allowedPaths, expect: null };
  const planned = integratePlan(options);
  if (planned.status !== "ready") return failed(planned.code, planned.refusals?.[0]?.message);
  const keep = planned.replayAuthorship?.eligible === true || planned.fastForward?.eligible === true;
  const applied = integrateApply({ ...options, expect: planned.planSha256, ...(keep ? { keepAuthorship: d.dispatchId } : { commitDispatchId: d.dispatchId, ...(f.handback === null ? {} : { briefing: f.briefing, handback: f.handback }) }) });
  if (keep) {
    if (applied.status !== "landed") return failed(applied.code, applied.refusals?.[0]?.message);
    const commits = applied.landed.commits, commit = commits.at(-1);
    const problem = f.handback === null ? null : attestLanded(root, d, commits);
    return { result: "landed", commit, attested: f.handback !== null && problem === null, ...(problem === null ? {} : { code: "LW-RECORD-FAILED", message: problem }) };
  }
  if (applied.status === "applied" && applied.commit?.status === "committed") return { result: "landed", commit: applied.commit.commit, attested: applied.commit.record !== undefined };
  // The patch route reports `refused` for anything but a clean commit, including a commit that was made and whose record then failed: the history decides.
  const commit = applied.status === "applied" ? findLandedCommit(root, d.dispatchId, f.candidate) : null;
  if (commit !== null) return { result: "landed", commit, code: applied.commit?.code, message: String(applied.commit?.refusals?.[0]?.message ?? "").slice(0, 200) };
  const left = applied.status === "applied" ? "; the take-over change stays in the working tree, uncommitted" : "";
  return failed(applied.commit?.code ?? applied.code, `${applied.commit?.refusals?.[0]?.message ?? applied.refusals?.[0]?.message ?? ""}${left}`);
}

/**
 * Lands every finished member of the planned wave, one process, in manifest order, each on the HEAD the previous landing made. The digest must equal a fresh plan
 * (LW-WAVE-DRIFT otherwise, nothing written). The landing itself is the existing recover / integrate plan+apply pairs; this file runs no raw git write and writes
 * no host-observed record. A member the plan refused is reported and skipped (scopes are disjoint); changes outside the member's paths and the scratch/ and
 * evidence/ output folders that appear after a landing stop the loop.
 */
export function apply({ root: rootInput, wave, dispatch = null, expect }) {
  const planned = plan({ root: rootInput, wave, dispatch });
  const receipt = (status, extra = {}) => ({ schema: RECEIPT_SCHEMA, status, waveSha256: planned.waveSha256, head: planned.head, headAfter: planned.head, members: [], stop: null, refusals: [], next: [], kill: [], ...extra });
  if (!HEX64.test(expect ?? "")) return receipt("refused", { refusals: [refusal("LW-EXPECT-SHA256-REQUIRED", null, "apply lands only what plan showed: pass its waveSha256 as --expect-sha256")] });
  if (planned.waveSha256 === null) return receipt("refused", { refusals: planned.refusals });
  if (planned.waveSha256 !== expect) {
    return receipt("refused", { refusals: [refusal("LW-WAVE-DRIFT", null, `HEAD or a member input changed since plan (now ${planned.waveSha256}); plan again and pass its new waveSha256`)] });
  }
  const wide = planned.refusals.filter((r) => r.dispatchId === null);
  if (wide.length > 0) return receipt("refused", { refusals: wide });
  const root = planned.root;
  let baseline = dirtyPaths(root);
  if (baseline === null) return receipt("refused", { refusals: [refusal("LW-STATUS-UNREADABLE", null, "git status failed")] });
  const members = [], kill = [];
  let stop = null;
  for (const d of planned.details) {
    const line = { dispatchId: d.dispatchId, class: d.class };
    const own = planned.refusals.find((r) => r.dispatchId === d.dispatchId);
    let step, wrote = false;
    if (stop !== null) step = { result: "skipped", code: "LW-STOPPED", message: `the loop stopped at ${stop.dispatchId}` };
    else if (own) step = { result: "refused", code: own.code, message: own.message.slice(0, 200) };
    else if (d.class === "host-committed" || d.class === "already-landed") step = { result: "already-landed" };
    else if (d.class === "still-running") step = { result: "skipped", code: "LW-STILL-RUNNING", message: d.next.slice(0, 200) };
    else if (d.class === "unknown") step = { result: "skipped", code: "LW-UNKNOWN", message: "no stop outcome, no running dispatch and no branch: land it by hand" };
    else { wrote = true; step = d.class === "needs-integrate" ? landByIntegrate(root, d) : landByRecover(root, d); }
    members.push({ ...line, result: step.result, ...(step.commit ? { commit: step.commit } : {}), evidence: step.attested === true ? "attested" : d.evidence,
      ...(step.code ? { code: step.code, message: step.message } : {}), ...(step.result === "refused" || step.result === "skipped" ? { next: d.next } : {}) });
    if (d.facts.branch !== null && (step.result === "landed" || step.result === "already-landed")) kill.push({ dispatchId: d.dispatchId, branch: d.facts.branch });
    if (!wrote) continue;
    const now = dirtyPaths(root), mine = ownPaths(root, d.facts);
    const fresh = now === null ? null : [...now].filter((p) => !baseline.has(p) && !OUTPUT_FOLDERS.some((folder) => p.startsWith(folder)) && !mine.some((m) => scopesTouch(m, p)));
    if (fresh === null) stop = { code: "LW-STATUS-UNREADABLE", dispatchId: d.dispatchId, message: "git status failed after a landing" };
    else if (fresh.length > 0) stop = { code: "LW-NEW-FOREIGN-DIRT", dispatchId: d.dispatchId, message: `after the landing of ${d.dispatchId}: ${fresh.sort().slice(0, 5).join(", ")}` };
    if (now !== null) baseline = now;
  }
  // A landed member that carries a code (its record failed) is open work, so the run is `partial`.
  const done = members.every((m) => (m.result === "landed" || m.result === "already-landed") && m.code === undefined);
  const headAfter = git(root, ["rev-parse", "HEAD"]).out.trim();
  const next = [];
  let heal = null;
  if (stop !== null) next.push(`inspect the new changes (git status), clear them, then plan and apply again: ${stop.message}`);
  else {
    // C72 W2-S1 (C20): the routine repair runs here, in this process, so the pending states of the dispatches this wave settled are retired by the landing itself and the
    // agent no longer runs `heal` after every land. `--no-goldfish-running` is an operator's own assertion that nothing runs, so it is never passed: the repair keeps
    // its own check and defers on a live member. When it does not finish, the command is printed as before. The pipeline-owned commit stays the Elephant's own command.
    const reason = `land-wave ${planned.waveSha256.slice(0, 12)} landed`;
    // Only when this run landed something: a repeat run that landed nothing still writes nothing and prints the command as before.
    if (members.some((m) => m.result === "landed")) {
      try {
        const { result, exit } = runRoutineRepair({ kind: "heal", root, reason, noGoldfishRunning: false });
        heal = { status: String(result?.status ?? "unknown").slice(0, 40), ...(typeof result?.code === "string" ? { code: result.code.slice(0, 60) } : {}), exit };
      } catch (error) { heal = { status: "failed", code: String(error?.code ?? "RR-EXCEPTION").slice(0, 60), exit: 2 }; }
    }
    if (heal === null || heal.exit !== 0) next.push(command(ROUTINE_REPAIR, "run", "heal", "--root", root, "--reason", reason));
    next.push(command(COMMIT_OWNED, "--root", root, "--agent"));
  }
  if (kill.length > 0) next.push(`Antigravity: after the landing, call manage_subagents(Action: "kill", ConversationIds: [<the child id of each branch>]) for ${kill.map((k) => k.branch).join(", ")}`);
  return receipt(stop !== null ? "stopped" : done ? "landed" : "partial", { members, stop, headAfter, next, kill, heal });
}

/** Valid JSON with one line per member (no per-file lists). */
function render(r) {
  const lead = JSON.stringify({ schema: r.schema, status: r.status, waveSha256: r.waveSha256, head: r.head, ...(r.manifest ? { manifest: r.manifest } : {}) }).slice(0, -1);
  return `${lead},"members":[\n${r.members.map((m) => `  ${JSON.stringify(m)}`).join(",\n")}\n],"refusals":${JSON.stringify(r.refusals)}}\n`;
}

/** The apply receipt: valid JSON, one line per member and one per `next` entry, no per-file lists. */
function renderReceipt(r) {
  const lead = JSON.stringify({ schema: r.schema, status: r.status, waveSha256: r.waveSha256, head: r.head, headAfter: r.headAfter }).slice(0, -1);
  const lines = (items) => `[\n${items.map((item) => `  ${JSON.stringify(item)}`).join(",\n")}\n]`;
  return `${lead},"members":${lines(r.members)},"stop":${JSON.stringify(r.stop)},"refusals":${JSON.stringify(r.refusals)},"kill":${JSON.stringify(r.kill)},"heal":${JSON.stringify(r.heal ?? null)},"next":${lines(r.next)}}\n`;
}

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) { process.stdout.write(`${USAGE}\n`); process.exit(0); }
  const parsed = parseArgs(argv);
  if (parsed.errors) { process.stdout.write(`${JSON.stringify({ schema: PLAN_SCHEMA, status: "usage", errors: parsed.errors, usage: USAGE })}\n`); process.exit(2); }
  if (parsed.verb === "apply") {
    const landed = apply({ root: parsed.root, wave: parsed.wave, dispatch: parsed.dispatch, expect: parsed.expect });
    process.stdout.write(renderReceipt(landed));
    process.exit(landed.status === "landed" ? 0 : 2);
  }
  const result = plan({ root: parsed.root, wave: parsed.wave, dispatch: parsed.dispatch });
  process.stdout.write(render(result));
  process.exit(result.status === "ready" ? 0 : 2);
}
