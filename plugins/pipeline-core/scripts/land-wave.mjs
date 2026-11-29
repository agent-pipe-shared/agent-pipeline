#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * land-wave.mjs -- one landing command per finished wave of Goldfish slices (C70 G8 / X3). This is the read-only first stage: `plan` only.
 *
 *   plan --root <repo> --wave <manifest file>       writes nothing: no file, no git write, no record, no lock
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
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { hostCommitWaitCommand, readNativeGoldfishStopOutcome } from "../lib/native-goldfish-stop-outcome.mjs";
import { runningGoldfishDispatches, scopesTouch } from "../lib/running-goldfish-scope.mjs";
import { attestedInputPath, readAttestedBriefingBlock } from "./dispatch-record-write.mjs";
import { findLandedCommit, normalizePath, readPendingBindings } from "./goldfish-host-commit-recover.mjs";
import { plan as integratePlan } from "./agy-native-integrate.mjs";

export const PLAN_SCHEMA = "pipeline.land-wave-plan.v1";
export const MANIFEST_SCHEMA = "pipeline.land-wave-manifest.v1";
const USAGE = "Usage: land-wave.mjs plan --root <repo> --wave <manifest file>\n"
  + "Classifies every member of a finished wave and prints the receipt; it writes nothing. The manifest is a JSON file under scratch/:\n"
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

/** Strict argv: the verb `plan`, then --root and --wave once each. Every defect is collected, so one call names them all. */
export function parseArgs(argv) {
  const errors = [], out = { root: null, wave: null };
  const [verb, ...rest] = argv;
  if (verb !== "plan") errors.push(`${verb === undefined ? "missing verb" : `unknown verb ${verb}`}: only plan is available`);
  const flags = rest;
  for (let i = 0; i < flags.length; i += 1) {
    const flag = flags[i], key = flag === "--root" ? "root" : flag === "--wave" ? "wave" : null;
    if (key === null) { errors.push(flag.startsWith("-") ? `unknown flag ${flag}` : `unexpected argument ${flag}`); continue; }
    const value = flags[i + 1];
    if (value === undefined || value === "" || value.startsWith("--") || /[\u0000-\u001f\u007f]/u.test(value)) errors.push(`flag ${flag} needs one value`);
    else if (out[key] !== null) { errors.push(`repeated flag ${flag}`); i += 1; } else { out[key] = value; i += 1; }
  }
  for (const [key, flag] of [["root", "--root"], ["wave", "--wave"]]) if (out[key] === null && !errors.some((e) => e.includes(flag))) errors.push(`${flag} is required`);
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

const attestedRecord = (root, id) => {
  const path = join(root, "evidence", `dispatch-record-${id}.json`);
  if (!existsSync(path)) return { present: false, attested: false };
  try { return { present: true, attested: JSON.parse(readFileSync(path, "utf8"))?.attestation?.assurance === "orchestrator-attested" }; } catch { return { present: true, attested: false }; }
};

/** The stop outcome of the newest attempt: not older than the pending state of this id, and a recorded commit must lie in candidate..HEAD (a reused id never earns host-observed). */
function stopOutcome(root, commonDir, id, candidate) {
  const created = Math.max(0, ...readPendingBindings(commonDir).filter((p) => p.dispatchId === id).map((p) => p.createdAtMs));
  const stop = readNativeGoldfishStopOutcome({ commonDir, dispatchId: id, after: created > 0 ? new Date(created).toISOString() : EPOCH });
  if (stop?.status !== "authored-commit-recorded") return stop;
  return OID.test(stop.commit ?? "") && stop.commit !== candidate && isAncestor(root, candidate, stop.commit) && isAncestor(root, stop.commit, "HEAD") ? stop : null;
}

function classify({ root, commonDir, member, running }) {
  const id = member.dispatchId, common = { dispatchId: id, evidence: "none" };
  const bad = (code, message) => ({ ...common, class: "unknown", next: "repair the input named in the refusal, then plan again", refusals: [refusal(code, id, message)], facts: { dispatchId: id } });
  const briefing = readInside(root, member.briefing, "briefing");
  if (briefing.error) return bad("LW-INPUT-UNREADABLE", briefing.error);
  let block;
  try { block = readAttestedBriefingBlock(briefing.bytes); } catch (error) { return bad("LW-INPUT-UNREADABLE", `briefing ${briefing.rel}: ${String(error?.message ?? error).split("\n")[0].slice(0, 160)}`); }
  const facts = { dispatchId: id, tip: null, briefingSha256: sha(briefing.bytes), handbackSha256: null, allowedPaths: block.allowedPaths };
  if (block.dispatchId !== id) return { ...bad("LW-DISPATCH-MISMATCH", `the manifest names ${id} but the briefing is for ${block.dispatchId}`), facts };
  const refusals = [];
  let handbackRel = null;
  if (member.handback !== undefined) {
    const handback = readInside(root, member.handback, "hand-back");
    if (handback.error) refusals.push(refusal("LW-INPUT-UNREADABLE", id, handback.error)); else { facts.handbackSha256 = sha(handback.bytes); handbackRel = handback.rel; }
  }
  if (member.branch !== undefined && BRANCH.test(member.branch)) { const tip = git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${member.branch}^{commit}`]); facts.tip = tip.ok ? tip.out.trim() : null; }
  const recover = (verb) => command(RECOVER, verb, "--root", root, "--dispatch-id", id, ...(handbackRel === null ? [] : ["--briefing", briefing.rel, "--handback", handbackRel]));
  const stop = stopOutcome(root, commonDir, id, block.candidateCommit);
  const landed = findLandedCommit(root, id, block.candidateCommit);
  const record = attestedRecord(root, id);
  const evidence = stop?.status === "authored-commit-recorded" ? "host-observed" : record.attested ? "attested" : "none";
  const done = (cls, next) => ({ dispatchId: id, class: cls, evidence, next, refusals, facts });
  if (stop?.status === "authored-commit-recorded") return done("host-committed", `none: host commit ${stop.commit.slice(0, 12)} is in`);
  if (landed !== null) return done("already-landed", `none: landed in ${landed.slice(0, 12)}${record.present || handbackRel === null ? "" : `; write the missing record with ${recover("plan")}`}`);
  if (stop?.status === "checkpoint-recorded") return done("checkpoint", `budget checkpoint, nothing committed: continue the child, cancel it, or land its diff with ${recover("plan")}`);
  if (stop !== null) return done("stop-failed", `${stop.code}: ${recover("plan")}`);
  if (running.some((entry) => entry.dispatchId === id)) return done("still-running", hostCommitWaitCommand({ root, dispatchId: id, after: new Date().toISOString() }) ?? `wait for ${id} to stop (wait-host-commit.mjs)`);
  if (member.branch !== undefined) {
    const planned = integratePlan({ root, branch: member.branch, allowed: block.allowedPaths, expect: null });
    const cmd = command(INTEGRATE, "plan", "--root", root, "--branch", member.branch, ...block.allowedPaths.flatMap((p) => ["--allowed-path", p]));
    return done("needs-integrate", planned.status === "ready" ? cmd : `agy plan refused (${planned.code}: ${String(planned.refusals?.[0]?.message ?? "").slice(0, 160)}): ${cmd}`);
  }
  return done("unknown", `no stop outcome, no running dispatch and no branch: inspect the tree, then ${recover("plan")}`);
}

export function plan({ root: rootInput, wave }) {
  const result = (status, extra = {}) => ({ schema: PLAN_SCHEMA, status, waveSha256: null, head: null, members: [], refusals: [], ...extra });
  let root;
  try { root = realpathSync(resolve(rootInput)); } catch { return result("refused", { refusals: [refusal("LW-ROOT", null, "the root is not readable")] }); }
  const commonDir = resolveGitCommonDir(root), head = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (!commonDir || !head.ok) return result("refused", { refusals: [refusal("LW-NOT-A-REPOSITORY", null, "the root is not a git repository with a HEAD")] });
  const headSha = head.out.trim();
  const file = readInside(root, wave, "manifest", "scratch/");
  const manifest = file.error ? { error: file.error } : parseManifest(file.bytes);
  if (manifest.error) return result("refused", { head: headSha, refusals: [refusal("LW-MANIFEST-INVALID", null, manifest.error)] });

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
    members: analysed.map(({ dispatchId, class: cls, evidence, next }) => ({ dispatchId, class: cls, evidence, next })), refusals });
}

/** Valid JSON with one line per member (no per-file lists). */
function render(r) {
  const lead = JSON.stringify({ schema: r.schema, status: r.status, waveSha256: r.waveSha256, head: r.head }).slice(0, -1);
  return `${lead},"members":[\n${r.members.map((m) => `  ${JSON.stringify(m)}`).join(",\n")}\n],"refusals":${JSON.stringify(r.refusals)}}\n`;
}

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) { process.stdout.write(`${USAGE}\n`); process.exit(0); }
  const parsed = parseArgs(argv);
  if (parsed.errors) { process.stdout.write(`${JSON.stringify({ schema: PLAN_SCHEMA, status: "usage", errors: parsed.errors, usage: USAGE })}\n`); process.exit(2); }
  const result = plan({ root: parsed.root, wave: parsed.wave });
  process.stdout.write(render(result));
  process.exit(result.status === "ready" ? 0 : 2);
}
